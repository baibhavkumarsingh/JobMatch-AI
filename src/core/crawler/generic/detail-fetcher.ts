import { canonicalizeJobUrl, normalizeDiscoveredJob } from '../normalization/normalize-job';
import { fetchWithRateLimit, type RateLimiterConfig } from '../safety/rate-limiter';
import { evaluateHttpStopCondition, PortalBlockedError } from '../safety/stop-conditions';
import type { FetchLike } from '../types/adapter';
import {
  DEFAULT_GENERIC_LIMITS,
  type ExtractedJobDetails,
  type JsonLdJobPosting,
} from '../types/generic';
import type { DiscoveredJobRecord } from '../types/job';
import { extractStructuredJobDetails } from './jd-extractor';
import { hasVacancyDescriptionSignals } from './job-vacancy-validator';
import { parseJobPostingJsonLd } from './jsonld-parser';

export interface DetailFetchResult {
  ok: boolean;
  job: DiscoveredJobRecord;
  details: ExtractedJobDetails | null;
  errorMessage: string | null;
  blockedCategory?: 'blocked' | 'incomplete';
  httpStatus?: number | null;
  retryCount?: number;
}

function extractRawJsonLdAndTitleFromHtml(html: string): {
  title: string | null;
  jsonLdScripts: string[];
} {
  if (typeof DOMParser !== 'undefined') {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    const scripts = Array.from(doc.querySelectorAll('script[type="application/ld+json"]'))
      .map((s) => s.textContent ?? '')
      .filter((t) => t.trim().length > 0);
    return {
      title: doc.title?.trim() || null,
      jsonLdScripts: scripts,
    };
  }

  const scripts: string[] = [];
  const rx = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = rx.exec(html)) !== null) {
    if (match[1]?.trim()) scripts.push(match[1].trim());
  }
  const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  return {
    title: titleMatch?.[1]?.trim() || null,
    jsonLdScripts: scripts,
  };
}

export type ParseDetailHtmlFn = (input: {
  candidateJob: DiscoveredJobRecord;
  rawHtml: string;
  targetUrl: string;
}) => Promise<{
  pageTitle: string | null;
  details: ExtractedJobDetails;
  primaryLd: JsonLdJobPosting | null;
}>;

/**
 * Fetches and extracts a single publicly accessible detail page within `approvedOrigin`.
 * Rejects cross-origin redirects, oversized responses, unsupported MIME types,
 * and preserves the discovered listing record if extraction fails.
 */
export async function fetchAndExtractJobDetail(options: {
  candidateJob: DiscoveredJobRecord;
  approvedOrigin: string;
  fetchFn: FetchLike;
  rateConfig?: Partial<RateLimiterConfig>;
  maxResponseBytes?: number;
  nowIso: string;
  parseDetailHtmlFn?: ParseDetailHtmlFn;
}): Promise<DetailFetchResult> {
  const maxBytes = options.maxResponseBytes ?? DEFAULT_GENERIC_LIMITS.maxDetailResponseBytes;
  const targetUrl = options.candidateJob.canonicalUrl || options.candidateJob.originalUrl;

  let parsedTarget: URL;
  try {
    parsedTarget = new URL(targetUrl);
  } catch {
    return {
      ok: false,
      job: options.candidateJob,
      details: null,
      errorMessage: 'Invalid job detail URL.',
    };
  }

  if (parsedTarget.origin !== options.approvedOrigin) {
    return {
      ok: false,
      job: options.candidateJob,
      details: null,
      errorMessage: `Skipped cross-origin job detail URL (${parsedTarget.origin} != ${options.approvedOrigin}).`,
    };
  }

  let response: Response;
  try {
    response = await fetchWithRateLimit({
      fetchFn: options.fetchFn,
      url: targetUrl,
      init: { credentials: 'omit' },
      config: options.rateConfig,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      job: options.candidateJob,
      details: null,
      errorMessage: msg,
      blockedCategory: 'incomplete',
    };
  }

  if (response.url) {
    try {
      const redirectedOrigin = new URL(response.url).origin;
      if (redirectedOrigin !== options.approvedOrigin) {
        return {
          ok: false,
          job: options.candidateJob,
          details: null,
          errorMessage: `Blocked cross-origin redirect to ${redirectedOrigin}.`,
          blockedCategory: 'blocked',
        };
      }
    } catch {
      return {
        ok: false,
        job: options.candidateJob,
        details: null,
        errorMessage: 'Invalid redirect URL.',
      };
    }
  }

  if (!response.ok) {
    const snippet = await response.text().catch(() => '');
    const stop = evaluateHttpStopCondition(response.status, snippet);
    if (stop) {
      if (response.status === 404) {
        return {
          ok: false,
          job: options.candidateJob,
          details: null,
          errorMessage: 'Detail page returned HTTP 404 (listing may have expired).',
          httpStatus: response.status,
          retryCount: 0,
        };
      }
      return {
        ok: false,
        job: options.candidateJob,
        details: null,
        errorMessage: stop.reason,
        blockedCategory: stop.category === 'blocked' ? 'blocked' : 'incomplete',
        httpStatus: response.status,
        retryCount: 0,
      };
    }
    return {
      ok: false,
      job: options.candidateJob,
      details: null,
      errorMessage: `HTTP ${response.status} while fetching job detail page.`,
      httpStatus: response.status,
      retryCount: 0,
    };
  }

  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
  if (
    contentType &&
    !contentType.includes('text/html') &&
    !contentType.includes('application/xhtml+xml') &&
    !contentType.includes('text/plain')
  ) {
    return {
      ok: false,
      job: options.candidateJob,
      details: null,
      errorMessage: `Unsupported detail response Content-Type "${contentType}".`,
    };
  }

  const lenHeader = response.headers.get('content-length');
  if (lenHeader && Number(lenHeader) > maxBytes) {
    return {
      ok: false,
      job: options.candidateJob,
      details: null,
      errorMessage: `Skipped oversized detail response (${lenHeader} bytes > ${maxBytes}).`,
    };
  }

  const rawBody = await response.text();
  if (new TextEncoder().encode(rawBody).byteLength > maxBytes) {
    return {
      ok: false,
      job: options.candidateJob,
      details: null,
      errorMessage: `Skipped oversized detail response body (> ${maxBytes} bytes).`,
    };
  }

  const bodyStop = evaluateHttpStopCondition(200, rawBody.slice(0, 2500));
  if (bodyStop) {
    return {
      ok: false,
      job: options.candidateJob,
      details: null,
      errorMessage: bodyStop.reason,
      blockedCategory: 'blocked',
    };
  }

  if (!rawBody.trim()) {
    return {
      ok: false,
      job: options.candidateJob,
      details: null,
      errorMessage: 'Detail page returned an empty response.',
    };
  }

  let pageTitle: string | null;
  let primaryLd: JsonLdJobPosting | null;
  let details: ExtractedJobDetails;

  if (options.parseDetailHtmlFn && typeof DOMParser === 'undefined') {
    const offscreenParsed = await options.parseDetailHtmlFn({
      candidateJob: options.candidateJob,
      rawHtml: rawBody,
      targetUrl,
    });
    pageTitle = offscreenParsed.pageTitle;
    primaryLd = offscreenParsed.primaryLd;
    details = offscreenParsed.details;
  } else {
    const extracted = extractRawJsonLdAndTitleFromHtml(rawBody);
    pageTitle = extracted.title;
    const ldParsed = parseJobPostingJsonLd(extracted.jsonLdScripts, targetUrl);
    primaryLd = ldParsed.postings[0] ?? null;

    details = extractStructuredJobDetails({
      pageTitle: pageTitle ?? options.candidateJob.title,
      companyName: options.candidateJob.companyName,
      rawHtmlOrText: rawBody,
      jsonLd: primaryLd,
    });
  }

  const updatedJob = normalizeDiscoveredJob({
    scanId: options.candidateJob.scanId,
    companyName: details.companyName.value ?? options.candidateJob.companyName,
    title: details.jobTitle.value ?? options.candidateJob.title,
    originalUrl: options.candidateJob.originalUrl,
    location: details.jobLocation.value ?? options.candidateJob.location,
    country: details.country.value ?? options.candidateJob.country,
    workArrangement: details.workArrangement.value ?? options.candidateJob.workArrangement,
    employmentType: details.employmentType.value ?? options.candidateJob.employmentType,
    department: details.department.value ?? options.candidateJob.department,
    descriptionHtmlOrText: details.descriptionText.value ?? options.candidateJob.description,
    publishedAt: primaryLd?.datePosted ?? options.candidateJob.publishedAt,
    sourceAts: options.candidateJob.sourceAts,
    sourceRecordId: primaryLd?.identifier ?? options.candidateJob.sourceRecordId,
    sourceMetadata: {
      ...options.candidateJob.sourceMetadata,
      detailExtractedFrom: primaryLd ? 'json_ld+dom' : 'dom',
      canonicalDetailUrl: canonicalizeJobUrl(targetUrl),
    },
    nowIso: options.nowIso,
  });

  const hasJdSignals =
    Boolean(primaryLd) || hasVacancyDescriptionSignals(details, updatedJob.description);

  const computedCompleteness =
    !hasJdSignals && updatedJob.completenessStatus === 'complete'
      ? 'partial'
      : updatedJob.completenessStatus;

  // Never overwrite a previously complete description with an empty/incomplete one
  const finalJob: DiscoveredJobRecord = {
    ...updatedJob,
    id: options.candidateJob.id,
    firstDiscoveredAt: options.candidateJob.firstDiscoveredAt,
    description:
      updatedJob.description ?? options.candidateJob.description,
    completenessStatus:
      options.candidateJob.completenessStatus === 'complete' && computedCompleteness === 'partial'
        ? 'complete'
        : computedCompleteness,
    sourceMetadata: {
      ...updatedJob.sourceMetadata,
      ...(!hasJdSignals ? { descriptionIntegrity: 'non_jd_company_or_marketing_copy' } : {}),
    },
    extractedDetails: details,
  };

  return {
    ok: true,
    job: finalJob,
    details,
    errorMessage: null,
  };
}

export { PortalBlockedError };
