import { deleteStagedResume, readStagedResume } from '../../storage/resume-repository';
import {
  extractPageDomSnapshot,
  type DomPageSnapshot,
} from '../crawler/dom/dom-job-discovery';
import { detectPaginationControl } from '../crawler/dom/pagination-driver';
import { extractStructuredJobDetails } from '../crawler/generic/jd-extractor';
import { parseJobPostingJsonLd } from '../crawler/generic/jsonld-parser';
import {
  parseSitemapXml,
  type ParsedSitemapXml,
} from '../crawler/generic/sitemap-parser';
import type {
  ExtractedJobDetails,
  JsonLdJobPosting,
  PaginationDetection,
} from '../crawler/types/generic';
import {
  createErrorResult,
  createSuccessResult,
  isExtensionMessage,
  isRecord,
  OFFSCREEN_MESSAGE_TYPES,
} from '../messaging/validator';
import { parseDocxBuffer } from '../resume/docx-extractor';
import { parsePdfBuffer } from '../resume/pdf-extractor';
import { extractCandidateProfileAndLedger } from '../resume/profile-extractor';
import type { OffscreenPingData } from '../types/health';
import type { MessageResult, ParseResumeMessage } from '../types/messages';
import type { ResumeParsePayload } from '../types/resume';

export interface OffscreenDetailHtmlResult {
  pageTitle: string | null;
  details: ExtractedJobDetails;
  primaryLd: JsonLdJobPosting | null;
}

export interface OffscreenListingHtmlResult {
  snapshot: DomPageSnapshot;
  pagination: PaginationDetection;
}

export type OffscreenHandlerResult =
  | MessageResult<OffscreenPingData>
  | MessageResult<ResumeParsePayload>
  | MessageResult<ParsedSitemapXml>
  | MessageResult<OffscreenDetailHtmlResult>
  | MessageResult<OffscreenListingHtmlResult>;

export interface OffscreenResumeDeps {
  readStaged: typeof readStagedResume;
  deleteStaged: typeof deleteStagedResume;
  parsePdf: typeof parsePdfBuffer;
  parseDocx: typeof parseDocxBuffer;
}

const DEFAULT_OFFSCREEN_DEPS: OffscreenResumeDeps = {
  readStaged: readStagedResume,
  deleteStaged: deleteStagedResume,
  parsePdf: parsePdfBuffer,
  parseDocx: parseDocxBuffer,
};

async function handleParseResume(
  msg: ParseResumeMessage,
  deps: OffscreenResumeDeps,
): Promise<MessageResult<ResumeParsePayload>> {
  try {
    const staged = await deps.readStaged(msg.stagingId);
    if (!staged) {
      return createErrorResult<never>(
        'STORAGE_ERROR',
        'Staged resume upload could not be found in local storage.',
        'offscreen',
      );
    }

    const parsedDoc =
      msg.fileType === 'pdf'
        ? await deps.parsePdf(staged.buffer)
        : await deps.parseDocx(staged.buffer);

    const extracted = extractCandidateProfileAndLedger(parsedDoc);
    extracted.documentMeta = {
      ...extracted.documentMeta,
      fileName: msg.fileName,
      mimeType: msg.mimeType,
      fileSizeBytes: msg.fileSizeBytes,
    };

    return createSuccessResult<ResumeParsePayload>(extracted);
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    return createErrorResult<never>('PARSE_ERROR', errorMessage, 'offscreen');
  } finally {
    await deps.deleteStaged(msg.stagingId).catch(() => {});
  }
}

export function createOffscreenMessageHandler(
  readyAt: string,
  resumeDeps: OffscreenResumeDeps = DEFAULT_OFFSCREEN_DEPS,
) {
  return (rawMessage: unknown): Promise<OffscreenHandlerResult> | OffscreenHandlerResult | undefined => {
    if (!isExtensionMessage(rawMessage)) {
      if (isRecord(rawMessage) && typeof rawMessage.type === 'string' && OFFSCREEN_MESSAGE_TYPES.has(rawMessage.type)) {
        return createErrorResult<never>(
          'INVALID_MESSAGE',
          'Rejected malformed or oversized offscreen message payload.',
          'offscreen',
        );
      }
      return undefined;
    }

    if (rawMessage.type === 'PING_OFFSCREEN') {
      try {
        const domParserReady = typeof DOMParser !== 'undefined';
        return createSuccessResult<OffscreenPingData>({
          context: 'offscreen',
          domParserReady,
          readyAt,
          checkedAt: new Date().toISOString(),
        });
      } catch (err) {
        const errorMessage = err instanceof Error ? err.message : String(err);
        return createErrorResult<OffscreenPingData>(
          'OFFSCREEN_UNAVAILABLE',
          `Offscreen handler error: ${errorMessage}`,
          'offscreen',
        );
      }
    }

    if (rawMessage.type === 'PARSE_RESUME') {
      return handleParseResume(rawMessage, resumeDeps);
    }

    if (rawMessage.type === 'PARSE_SITEMAP_XML') {
      try {
        const parsed = parseSitemapXml(rawMessage.xmlText, rawMessage.portalOrigin);
        return createSuccessResult<ParsedSitemapXml>(parsed);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return createErrorResult<never>('PARSE_ERROR', msg, 'offscreen');
      }
    }

    if (rawMessage.type === 'EXTRACT_JOB_DETAIL_HTML') {
      try {
        const doc = new DOMParser().parseFromString(rawMessage.rawHtml, 'text/html');
        const scripts = Array.from(doc.querySelectorAll('script[type="application/ld+json"]'))
          .map((s) => s.textContent ?? '')
          .filter((t) => t.trim().length > 0);
        const pageTitle = doc.title?.trim() || null;
        const ldParsed = parseJobPostingJsonLd(scripts, rawMessage.targetUrl);
        const primaryLd: JsonLdJobPosting | null = ldParsed.postings[0] ?? null;
        const details = extractStructuredJobDetails({
          pageTitle: pageTitle ?? rawMessage.fallbackTitle,
          companyName: rawMessage.fallbackCompany,
          rawHtmlOrText: rawMessage.rawHtml,
          jsonLd: primaryLd,
        });
        return createSuccessResult<OffscreenDetailHtmlResult>({
          pageTitle,
          details,
          primaryLd,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return createErrorResult<never>('PARSE_ERROR', msg, 'offscreen');
      }
    }

    if (rawMessage.type === 'PARSE_LISTING_HTML') {
      try {
        const doc = new DOMParser().parseFromString(rawMessage.rawHtml, 'text/html');
        const snapshot = extractPageDomSnapshot(doc, rawMessage.pageUrl);
        const pagination = detectPaginationControl(doc, rawMessage.pageUrl);
        return createSuccessResult<OffscreenListingHtmlResult>({
          snapshot,
          pagination,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return createErrorResult<never>('PARSE_ERROR', msg, 'offscreen');
      }
    }

    return undefined;
  };
}
