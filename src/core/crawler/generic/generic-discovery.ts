import { evaluateJobMatchWithContext } from '../../matching/evaluate-job';
import {
  prepareCandidateMatchContext,
  type PreparedCandidateMatchContext,
} from '../../matching/scoring/technical-match';
import type { CandidateProfileBundle } from '../../types/resume';
import { deduplicateDiscoveredJobs } from '../deduplication/deduplicate-jobs';
import type { DomPageSnapshot } from '../dom/dom-job-discovery';
import type { PaginationAdvanceOutcome } from '../dom/pagination-driver';
import { applyJobFilters } from '../filtering/job-filters';
import { canonicalizeJobUrl, normalizeDiscoveredJob } from '../normalization/normalize-job';
import { parseRobotsTxtForPath } from '../safety/robots-policy';
import { evaluateHttpStopCondition } from '../safety/stop-conditions';
import type { FetchLike } from '../types/adapter';
import type { DomJobCandidate } from '../types/generic';
import {
  DEFAULT_GENERIC_LIMITS,
  type DiscoveryMethod,
  type DomDiscoveryDiagnostics,
  type ExtractedJobDetails,
  type GenericInteractionLimits,
  type JsonLdJobPosting,
  type PaginationDetection,
} from '../types/generic';
import type { DiscoveredJobRecord } from '../types/job';
import type {
  CrawlRejectionRecord,
  CrawlSourceChannel,
  DetailCompletionStatus,
  FailedRequestSample,
  InventoryCompletionStatus,
  ScanSessionRecord,
} from '../types/scan';
import {
  buildDeterministicTaskId,
  incrementRejectionCounter,
  type EnqueueCrawlTaskInput,
  type ScanQueueCounts,
} from '../../../storage/crawl-queue-repository';
import { fetchAndExtractJobDetail, type DetailFetchResult } from './detail-fetcher';
import { extractedDetailsToPhase3Input, extractStructuredJobDetails } from './jd-extractor';
import {
  hasVacancyDescriptionSignals,
  isSitemapResourceUrl,
  validateJobCandidate,
} from './job-vacancy-validator';
import { parseJobPostingJsonLd } from './jsonld-parser';
import { discoverJobUrlsFromSitemaps, type ParsedSitemapXml } from './sitemap-parser';

export interface TabDomBridge {
  extractCurrentPage: () => Promise<{ snapshot: DomPageSnapshot; pagination: PaginationDetection }>;
  advancePagination: () => Promise<{
    outcome: PaginationAdvanceOutcome;
    snapshot: DomPageSnapshot;
    pagination: PaginationDetection;
  }>;
}

export interface GenericOffscreenBridge {
  parseSitemapXml: (xmlText: string, portalOrigin: string) => Promise<ParsedSitemapXml>;
  extractDetailFromHtml: (input: {
    candidateJob: DiscoveredJobRecord;
    rawHtml: string;
    targetUrl: string;
  }) => Promise<{
    pageTitle: string | null;
    details: ExtractedJobDetails;
    primaryLd: JsonLdJobPosting | null;
  }>;
  parseListingHtml?: (
    rawHtml: string,
    pageUrl: string,
  ) => Promise<{ snapshot: DomPageSnapshot; pagination: PaginationDetection }>;
}

export interface GenericQueueDeps {
  enqueueTasks: (inputs: readonly EnqueueCrawlTaskInput[]) => Promise<unknown>;
  claimBatch: (opts: {
    scanId: string;
    kind?: 'discovery' | 'detail';
    limit: number;
    leaseOwner: string;
  }) => Promise<
    Array<{
      taskId: string;
      leaseEpoch: number;
      canonicalUrl: string;
      targetUrl?: string;
      sourceChannels?: CrawlSourceChannel[];
      jobId?: string | null;
      attemptCount?: number;
    }>
  >;
  claimTaskById?: (opts: {
    taskId: string;
    leaseOwner: string;
  }) => Promise<{
    taskId: string;
    leaseEpoch: number;
    canonicalUrl: string;
    targetUrl?: string;
    sourceChannels?: CrawlSourceChannel[];
    jobId?: string | null;
    attemptCount?: number;
  } | null>;
  completeTask: (opts: {
    taskId: string;
    leaseOwner: string;
    leaseEpoch: number;
    outcome: 'completed' | 'rejected' | 'failed_permanent' | 'skipped_blocked' | 'retry';
    lastHttpStatus?: number | null;
    lastError?: string | null;
    persistJobs?: readonly DiscoveredJobRecord[];
    deleteJobIds?: readonly string[];
  }) => Promise<{ committed: boolean }>;
  getQueueCounts: (scanId: string) => Promise<ScanQueueCounts>;
  recordRejectionSample: (record: CrawlRejectionRecord) => Promise<boolean>;
}

export interface GenericPersistenceDeps {
  saveSession: (session: ScanSessionRecord) => Promise<void>;
  loadSession: (scanId: string) => Promise<ScanSessionRecord | undefined>;
  upsertJobsBatch: (jobs: readonly DiscoveredJobRecord[]) => Promise<void>;
  loadJobsForScan: (scanId: string) => Promise<DiscoveredJobRecord[]>;
  deleteJobsByIds?: (ids: readonly string[]) => Promise<void>;
  queueDeps?: GenericQueueDeps;
}

export interface RunGenericScanOptions {
  initialSession: ScanSessionRecord;
  fetchFn: FetchLike;
  persistence: GenericPersistenceDeps;
  tabDomBridge?: TabDomBridge | null;
  offscreenBridge?: GenericOffscreenBridge | null;
  candidateProfile?: CandidateProfileBundle | null;
  limits?: Partial<GenericInteractionLimits>;
  onProgress?: (session: ScanSessionRecord) => void;
}

function domCandidateToRecord(
  cand: DomJobCandidate,
  scanId: string,
  nowIso: string,
): DiscoveredJobRecord {
  const summaryParts: string[] = [];
  if (cand.experienceHint) {
    summaryParts.push(`Work Experience: ${cand.experienceHint}`);
  }
  if (cand.skillsHint && cand.skillsHint.length > 0) {
    summaryParts.push(`Required Skills: ${cand.skillsHint.join(', ')}`);
  }
  if (cand.descriptionHint && cand.descriptionHint.trim().length > 0) {
    summaryParts.push(cand.descriptionHint.trim());
  }
  const rawSummary = summaryParts.join('\n').trim();
  const inlineDescription = rawSummary.length >= 25 ? rawSummary : null;

  const baseRecord = normalizeDiscoveredJob({
    scanId,
    companyName: cand.companyHint ?? null,
    title: cand.title ?? 'Job Opening',
    originalUrl: cand.url,
    location: cand.locationHint,
    employmentType: null,
    department: null,
    descriptionHtmlOrText: inlineDescription,
    publishedAt: null,
    sourceAts: 'generic',
    sourceRecordId: cand.verifiedJobId ?? cand.cardKey ?? null,
    sourceMetadata: {
      discovery: 'dom_listings',
      confidence: cand.confidence,
      evidence: cand.evidence.join('; '),
      urlKind: cand.urlKind ?? 'job_detail',
      ...(cand.experienceHint ? { experienceHint: cand.experienceHint } : {}),
      ...(cand.skillsHint && cand.skillsHint.length > 0
        ? { skillsHint: cand.skillsHint.join(', ') }
        : {}),
    },
    nowIso,
  });

  return {
    ...baseRecord,
    canonicalUrl: cand.canonicalUrl || baseRecord.canonicalUrl,
    discoveryMethod: 'dom_listings',
    urlKind: cand.urlKind ?? 'job_detail',
    completenessStatus: 'partial',
    descriptionCompleteness: inlineDescription ? 'listing_summary' : 'unavailable',
  };
}

function buildSnapshotSignature(candidates: readonly DomJobCandidate[]): string {
  return candidates.map((c) => `${c.cardKey ?? c.canonicalUrl}:${c.title ?? ''}`).join('|');
}

const MAX_FAILED_REQUEST_SAMPLES = 15;

function sanitizeUrlForDiagnostics(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return rawUrl.split(/[?#]/)[0] ?? rawUrl;
  }
}

function isInitiallyPersistable(j: DiscoveredJobRecord): boolean {
  if (j.title === 'Job Opening (From Sitemap)') return false;
  const initialValidation = validateJobCandidate({
    title: j.title,
    url: j.originalUrl,
    urlKind: j.urlKind,
    verifiedJobId: j.sourceRecordId,
    companyHint: j.companyName,
    locationHint: j.location,
    descriptionHint: j.description,
    hasJsonLdJobPosting: j.sourceMetadata?.discovery === 'json_ld',
  });
  return (
    initialValidation.classification === 'confirmed_vacancy' ||
    initialValidation.classification === 'probable_vacancy'
  );
}

/**
 * Runs Phase 5/10.10A generic discovery (JSON-LD -> Sitemap -> Bounded DOM + Pagination ->
 * Progressive Detail Extraction -> Phase 3/10.9A Matching) within the approved `portalOrigin`.
 */
export async function runGenericPortalScan(
  options: RunGenericScanOptions,
): Promise<ScanSessionRecord> {
  const limits: GenericInteractionLimits = { ...DEFAULT_GENERIC_LIMITS, ...options.limits };
  let session: ScanSessionRecord = { ...options.initialSession };

  const emit = (next: ScanSessionRecord) => {
    session = next;
    options.onProgress?.(next);
  };

  const approvedOrigin = session.portalOrigin;
  let portalPath = '/';
  try {
    portalPath = new URL(session.portalUrl).pathname || '/';
  } catch {
    portalPath = '/';
  }

  // 1. Check robots.txt + capture raw text for Sitemap directives
  emit({
    ...session,
    state: 'discovering',
    statusMessage: `Checking robots policy & discovery signals for ${approvedOrigin}...`,
    lastActivityAt: new Date().toISOString(),
  });
  await options.persistence.saveSession(session);

  let robotsTxt: string | null = null;
  try {
    const robotsRes = await options.fetchFn(`${approvedOrigin}/robots.txt`, { credentials: 'omit' });
    if (robotsRes.ok) {
      robotsTxt = await robotsRes.text();
      const robotsPolicy = parseRobotsTxtForPath(robotsTxt, portalPath);
      session.robotsStatus = robotsPolicy.status;
      if (robotsPolicy.status === 'disallowed') {
        const blocked: ScanSessionRecord = {
          ...session,
          state: 'blocked',
          statusMessage: robotsPolicy.note,
          stopReason: robotsPolicy.note,
          completenessStatus: 'blocked',
          finishedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          lastActivityAt: new Date().toISOString(),
        };
        await options.persistence.saveSession(blocked);
        emit(blocked);
        return blocked;
      }
    } else {
      session.robotsStatus = 'unavailable';
    }
  } catch {
    session.robotsStatus = 'unavailable';
  }

  const initialLoadedStubs: DiscoveredJobRecord[] = await options.persistence.loadJobsForScan(
    session.scanId,
  );
  const usedMethods = new Set<DiscoveryMethod>();
  let pagesOrSitemapsInspected = session.pagesOrSitemapsInspected ?? 0;
  let paginationProgress: string | null = session.paginationProgress ?? null;
  let blockedReason: string | null = null;
  let latestDomDiagnostics: DomDiscoveryDiagnostics | null = session.domDiagnostics ?? null;

  const queueDeps = options.persistence.queueDeps;
  const leaseOwner = `sw_${session.scanId}_${Date.now()}`;
  const uniqueStubsByCanonical = new Map<string, DiscoveredJobRecord>();
  const candidateByTaskId = new Map<string, DiscoveredJobRecord>();
  const pendingFallbackQueue: DiscoveredJobRecord[] = [];
  let rawObservationsCount = session.rawObservationsCount ?? initialLoadedStubs.length;
  let duplicateCount = session.duplicateCount ?? 0;

  if (initialLoadedStubs.length > 0) {
    const initialDedup = deduplicateDiscoveredJobs(initialLoadedStubs);
    for (const rec of initialDedup.uniqueJobs) {
      uniqueStubsByCanonical.set(rec.canonicalUrl, rec);
      const tid = buildDeterministicTaskId(session.scanId, 'detail', rec.canonicalUrl);
      candidateByTaskId.set(tid, rec);
      if (!queueDeps) {
        const isAlreadyResolvedOnPriorRun =
          rec.completenessStatus === 'complete' ||
          rec.detailStatus === 'completed' ||
          rec.detailStatus === 'summary_only' ||
          Boolean(rec.detailOutcome);
        if (!isAlreadyResolvedOnPriorRun) {
          pendingFallbackQueue.push(rec);
        }
      }
    }
  }

  const getCurrentDiscoveryMethod = (): DiscoveryMethod =>
    usedMethods.size > 1
      ? 'hybrid_generic'
      : usedMethods.values().next().value ?? session.discoveryMethod ?? 'dom_listings';

  const getRetainedStubCount = (): number => {
    const persistable = Array.from(uniqueStubsByCanonical.values()).filter(isInitiallyPersistable);
    return applyJobFilters(persistable, session.filters).retainedCount;
  };

  const getPendingDetailCount = async (): Promise<number> => {
    if (queueDeps) {
      const counts = await queueDeps.getQueueCounts(session.scanId);
      return counts.pendingDetailCount;
    }
    return pendingFallbackQueue.length;
  };

  const matchContext: PreparedCandidateMatchContext | null = options.candidateProfile
    ? prepareCandidateMatchContext(options.candidateProfile)
    : null;

  const finalJobsByCanonical = new Map<string, DiscoveredJobRecord>();
  const processedTaskIds = new Set<string>();
  const unresolvedSitemapUrls: string[] = [];
  const rejectedJobIds: string[] = [];
  const failedRequestSamples: FailedRequestSample[] = [
    ...(session.failedRequestSamples ?? []),
  ].slice(0, MAX_FAILED_REQUEST_SAMPLES);
  let rejectedNonVacancyCount = 0;
  let descriptionsExtracted = 0;
  let listingSummariesExtracted = 0;
  let incompleteDescriptions = 0;
  let failedRequests = session.failedRequestCount;
  let matchedCount = 0;
  let detailFetchedCount = 0;
  let detailRequestsAttemptedCount = session.detailRequestsAttemptedCount ?? 0;
  let detailHttpSuccessCount = session.detailHttpSuccessCount ?? 0;
  let detailPermanentlyUnavailableCount = session.detailPermanentlyUnavailableCount ?? 0;
  let detailTemporarilyFailedCount = session.detailTemporarilyFailedCount ?? 0;
  let detailAccessLimitedCount = session.detailAccessLimitedCount ?? 0;
  let detailRequestRejectedCount = session.detailRequestRejectedCount ?? 0;
  let detailParserFailedCount = session.detailParserFailedCount ?? 0;
  let rejectionCounters: Record<string, Record<string, number>> = {
    ...(session.rejectionCounters ?? {}),
  };

  const ingestDiscoveredBatch = async (batch: readonly DiscoveredJobRecord[]): Promise<number> => {
    if (batch.length === 0) return 0;
    const newlyUnique: DiscoveredJobRecord[] = [];
    for (const rec of batch) {
      rawObservationsCount++;
      const existing = uniqueStubsByCanonical.get(rec.canonicalUrl);
      if (existing) {
        duplicateCount++;
        const merged = deduplicateDiscoveredJobs([existing, rec]).uniqueJobs[0] ?? existing;
        uniqueStubsByCanonical.set(rec.canonicalUrl, merged);
        const tid = buildDeterministicTaskId(session.scanId, 'detail', merged.canonicalUrl);
        candidateByTaskId.set(tid, merged);
        continue;
      }
      uniqueStubsByCanonical.set(rec.canonicalUrl, rec);
      const tid = buildDeterministicTaskId(session.scanId, 'detail', rec.canonicalUrl);
      candidateByTaskId.set(tid, rec);
      newlyUnique.push(rec);
    }

    if (newlyUnique.length === 0) return 0;

    const persistable = newlyUnique.filter(isInitiallyPersistable);
    const filteredBatch = applyJobFilters(persistable, session.filters);
    if (filteredBatch.jobs.length > 0) {
      await options.persistence.upsertJobsBatch(filteredBatch.jobs);
    }

    const methodNow = getCurrentDiscoveryMethod();
    if (queueDeps) {
      await queueDeps.enqueueTasks(
        newlyUnique.map((j) => {
          const rawSource = String(j.sourceMetadata?.discovery ?? methodNow);
          const channel: CrawlSourceChannel =
            rawSource === 'sitemap'
              ? 'sitemap'
              : rawSource === 'json_ld'
                ? 'json_ld'
                : rawSource === 'ats_api'
                  ? 'ats_api'
                  : 'dom_listing';
          return {
            scanId: session.scanId,
            kind: 'detail' as const,
            sourceChannel: channel,
            targetUrl: j.originalUrl,
            canonicalUrl: j.canonicalUrl,
            jobId: j.id,
          };
        }),
      );
    } else {
      pendingFallbackQueue.push(...newlyUnique);
    }

    return newlyUnique.length;
  };

  const mergeDomDiagnostics = (incoming: DomDiscoveryDiagnostics | undefined, pagesInspected: number) => {
    if (!incoming) return;
    if (!latestDomDiagnostics) {
      latestDomDiagnostics = {
        ...incoming,
        pagesActuallyInspected: pagesInspected,
      };
      return;
    }
    const mergedRejected: Record<string, number> = { ...latestDomDiagnostics.rejectedByReason };
    for (const [reason, count] of Object.entries(incoming.rejectedByReason)) {
      mergedRejected[reason] = (mergedRejected[reason] ?? 0) + count;
    }
    latestDomDiagnostics = {
      ...incoming,
      visibleCardCandidates: Math.max(latestDomDiagnostics.visibleCardCandidates, incoming.visibleCardCandidates),
      selectorMatches: Math.max(latestDomDiagnostics.selectorMatches, incoming.selectorMatches),
      acceptedCount: latestDomDiagnostics.acceptedCount + incoming.acceptedCount,
      rejectedByReason: mergedRejected,
      paginationControlCount: Math.max(latestDomDiagnostics.paginationControlCount, incoming.paginationControlCount),
      pagesActuallyInspected: pagesInspected,
      domChangesObserved: latestDomDiagnostics.domChangesObserved + incoming.domChangesObserved,
      waitCyclesMs: latestDomDiagnostics.waitCyclesMs + incoming.waitCyclesMs,
    };
  };

  const addJsonLdPostings = (rawScripts: string[], sourceUrl: string): DiscoveredJobRecord[] => {
    const ldRes = parseJobPostingJsonLd(rawScripts, sourceUrl);
    if (ldRes.postings.length === 0) return [];

    usedMethods.add('json_ld');
    const nowIso = new Date().toISOString();
    const collected: DiscoveredJobRecord[] = [];

    for (const posting of ldRes.postings) {
      const targetUrl = posting.url ?? sourceUrl;
      try {
        if (new URL(targetUrl).origin !== approvedOrigin) continue;
      } catch {
        continue;
      }

      const details = extractStructuredJobDetails({
        pageTitle: posting.title,
        companyName: posting.hiringOrganizationName,
        rawHtmlOrText: posting.descriptionHtmlOrText,
        jsonLd: posting,
      });

      const normalized = normalizeDiscoveredJob({
        scanId: session.scanId,
        companyName: details.companyName.value,
        title: details.jobTitle.value ?? 'Untitled Opening',
        originalUrl: targetUrl,
        location: details.jobLocation.value,
        country: details.country.value,
        workArrangement: details.workArrangement.value,
        employmentType: details.employmentType.value,
        department: details.department.value,
        descriptionHtmlOrText: details.descriptionText.value,
        publishedAt: posting.datePosted,
        sourceAts: 'generic',
        sourceRecordId: posting.identifier,
        sourceMetadata: { discovery: 'json_ld', sourcePage: sourceUrl },
        nowIso,
      });

      collected.push({
        ...normalized,
        discoveryMethod: 'json_ld',
        extractedDetails: details,
      });
    }
    return collected;
  };

  const processCandidate = async (
    candidate: DiscoveredJobRecord,
    detailTaskId: string,
    claimedEpoch: number | null,
  ): Promise<ScanSessionRecord | null> => {
    const persisted = await options.persistence.loadSession(session.scanId);
    if (persisted && (persisted.state === 'paused' || persisted.state === 'cancelled')) {
      emit(persisted);
      return persisted;
    }

    let resolvedJob = candidate;
    let details: ExtractedJobDetails | null = candidate.extractedDetails ?? null;
    let detailFetchFailed = false;
    let lastOutcome: DiscoveredJobRecord['detailOutcome'] =
      candidate.completenessStatus === 'complete' ? 'success' : undefined;
    let lastErrorCode: string | null = null;
    let lastErrorMessage: string | null = null;
    let lastHttpStatus: number | null = null;
    let finalResolvedUrl: string | null = null;
    let redirectClassification: DiscoveredJobRecord['redirectClassification'];
    let lastAttemptAt: string | null = candidate.lastDetailAttemptAt ?? null;
    let attemptCount = candidate.detailAttemptCount ?? 0;

    const pointsToListingRoot =
      canonicalizeJobUrl(candidate.originalUrl) === canonicalizeJobUrl(session.portalUrl);
    if (isSitemapResourceUrl(candidate.originalUrl)) {
      if (queueDeps && claimedEpoch !== null) {
        const completion = await queueDeps.completeTask({
          taskId: detailTaskId,
          leaseOwner,
          leaseEpoch: claimedEpoch,
          outcome: 'rejected',
          lastError: 'Excluded sitemap resource URL from detail fetching',
          deleteJobIds: options.persistence.deleteJobsByIds ? [candidate.id] : undefined,
        });
        if (!completion.committed) {
          return null;
        }
      } else if (options.persistence.deleteJobsByIds) {
        await options.persistence.deleteJobsByIds([candidate.id]);
      }
      rejectedJobIds.push(candidate.id);
      rejectionCounters = incrementRejectionCounter(
        rejectionCounters,
        'dom_listing',
        'sitemap_resource_excluded',
      );
      return null;
    }

    const needsDetailFetch =
      (!candidate.description || candidate.completenessStatus !== 'complete') &&
      !pointsToListingRoot &&
      detailFetchedCount < limits.maxDetailPagesPerScan &&
      !blockedReason;

    let localAttemptDelta = 0;
    let localHttpSuccessDelta = 0;
    let localFailedDelta = 0;
    let localOutcomeBucket: DetailFetchResult['detailOutcome'] | null = null;
    let localFailedSample: FailedRequestSample | null = null;
    let localBlockedReason: string | null = null;

    if (needsDetailFetch) {
      detailFetchedCount++;
      localAttemptDelta = 1;
      attemptCount++;
      lastAttemptAt = new Date().toISOString();
      const detailRes: DetailFetchResult = await fetchAndExtractJobDetail({
        candidateJob: candidate,
        approvedOrigin,
        fetchFn: options.fetchFn,
        maxResponseBytes: limits.maxDetailResponseBytes,
        nowIso: lastAttemptAt,
        parseDetailHtmlFn: options.offscreenBridge
          ? (input) => options.offscreenBridge!.extractDetailFromHtml(input)
          : undefined,
      });

      lastHttpStatus = detailRes.httpStatus ?? null;
      finalResolvedUrl = detailRes.finalUrl ?? null;
      redirectClassification = detailRes.redirectClassification;
      lastOutcome = detailRes.detailOutcome;
      lastErrorCode = detailRes.errorCode ?? null;
      lastErrorMessage = detailRes.errorMessage ?? null;

      if (detailRes.ok) {
        localHttpSuccessDelta = 1;
        const hasJsonLd = detailRes.job.sourceMetadata?.detailExtractedFrom === 'json_ld+dom';
        const hasJdSignals =
          hasJsonLd || hasVacancyDescriptionSignals(detailRes.details, detailRes.job.description);
        resolvedJob = {
          ...detailRes.job,
          urlKind: 'job_detail',
          descriptionCompleteness:
            detailRes.job.completenessStatus === 'complete' && hasJdSignals ? 'complete' : 'partial',
        };
        details = detailRes.details;
      } else {
        detailFetchFailed = true;
        localFailedDelta = 1;
        localOutcomeBucket = detailRes.detailOutcome;
        localFailedSample = {
          url: sanitizeUrlForDiagnostics(candidate.originalUrl),
          status: detailRes.httpStatus ?? null,
          errorMessage: detailRes.errorMessage ?? 'Detail fetch failed',
          retryCount: detailRes.retryCount ?? 0,
          timestamp: lastAttemptAt,
        };
        if (detailRes.blockedCategory === 'blocked') {
          localBlockedReason = detailRes.errorMessage;
        }
      }
    }

    const commitFetchAccounting = () => {
      detailRequestsAttemptedCount += localAttemptDelta;
      detailHttpSuccessCount += localHttpSuccessDelta;
      failedRequests += localFailedDelta;
      if (localFailedDelta > 0) {
        switch (localOutcomeBucket) {
          case 'permanently_unavailable':
            detailPermanentlyUnavailableCount++;
            break;
          case 'temporarily_failed':
            detailTemporarilyFailedCount++;
            break;
          case 'access_limited':
            detailAccessLimitedCount++;
            break;
          case 'parser_failed':
          case 'unsupported_response':
          case 'empty_response':
            detailParserFailedCount++;
            break;
          default:
            detailRequestRejectedCount++;
            break;
        }
        if (localFailedSample && failedRequestSamples.length < MAX_FAILED_REQUEST_SAMPLES) {
          failedRequestSamples.push(localFailedSample);
        }
        if (localBlockedReason) {
          blockedReason = localBlockedReason;
        }
      }
    };

    const isSitemapPlaceholder =
      candidate.title === 'Job Opening (From Sitemap)' &&
      resolvedJob.title === 'Job Opening (From Sitemap)';
    if (isSitemapPlaceholder) {
      if (queueDeps && claimedEpoch !== null) {
        const completion = await queueDeps.completeTask({
          taskId: detailTaskId,
          leaseOwner,
          leaseEpoch: claimedEpoch,
          outcome: 'rejected',
          lastError: 'Unresolved sitemap placeholder',
          deleteJobIds: options.persistence.deleteJobsByIds ? [candidate.id] : undefined,
        });
        if (!completion.committed) {
          return null;
        }
      } else if (options.persistence.deleteJobsByIds) {
        await options.persistence.deleteJobsByIds([candidate.id]);
      }
      commitFetchAccounting();
      unresolvedSitemapUrls.push(candidate.originalUrl);
      rejectedJobIds.push(candidate.id);
      rejectionCounters = incrementRejectionCounter(
        rejectionCounters,
        'sitemap',
        'unresolved_sitemap_placeholder',
      );
      if (queueDeps) {
        await queueDeps.recordRejectionSample({
          id: `${session.scanId}_rej_${rejectedJobIds.length}`,
          scanId: session.scanId,
          sanitizedUrl: sanitizeUrlForDiagnostics(candidate.originalUrl),
          canonicalUrl: candidate.canonicalUrl,
          sourceChannel: 'sitemap',
          stage: 'post_detail',
          classification: 'unverified_link',
          reason: 'Unresolved sitemap placeholder',
          rejectedAt: new Date().toISOString(),
        });
      }
      return null;
    }

    const hasJsonLd =
      resolvedJob.sourceMetadata?.detailExtractedFrom === 'json_ld+dom' ||
      resolvedJob.sourceMetadata?.discovery === 'json_ld';
    const postValidation = validateJobCandidate({
      title: resolvedJob.title,
      url: resolvedJob.originalUrl,
      urlKind: resolvedJob.urlKind,
      verifiedJobId: resolvedJob.sourceRecordId,
      companyHint: resolvedJob.companyName,
      locationHint: resolvedJob.location,
      experienceHint: details?.experienceRequirement.value ?? null,
      descriptionHint: resolvedJob.description,
      hasJsonLdJobPosting: hasJsonLd,
    });

    const hasJdEvidence = hasVacancyDescriptionSignals(details, resolvedJob.description);
    const hasConfirmedEvidence =
      hasJsonLd || Boolean(resolvedJob.sourceRecordId) || hasJdEvidence;

    if (
      postValidation.classification === 'company_profile' ||
      postValidation.classification === 'category_or_editorial' ||
      postValidation.classification === 'unverified_link' ||
      (postValidation.classification === 'probable_vacancy' &&
        !detailFetchFailed &&
        !hasConfirmedEvidence)
    ) {
      if (queueDeps && claimedEpoch !== null) {
        const completion = await queueDeps.completeTask({
          taskId: detailTaskId,
          leaseOwner,
          leaseEpoch: claimedEpoch,
          outcome: 'rejected',
          lastError: postValidation.reason,
          deleteJobIds: options.persistence.deleteJobsByIds ? [candidate.id] : undefined,
        });
        if (!completion.committed) {
          return null;
        }
      } else if (options.persistence.deleteJobsByIds) {
        await options.persistence.deleteJobsByIds([candidate.id]);
      }
      commitFetchAccounting();
      rejectedNonVacancyCount++;
      rejectedJobIds.push(candidate.id);
      const sourceChannel: CrawlSourceChannel =
        candidate.sourceMetadata?.discovery === 'sitemap' ? 'sitemap' : 'dom_listing';
      rejectionCounters = incrementRejectionCounter(
        rejectionCounters,
        sourceChannel,
        postValidation.classification,
      );
      if (queueDeps) {
        await queueDeps.recordRejectionSample({
          id: `${session.scanId}_rej_${rejectedJobIds.length}`,
          scanId: session.scanId,
          sanitizedUrl: sanitizeUrlForDiagnostics(resolvedJob.originalUrl),
          canonicalUrl: resolvedJob.canonicalUrl,
          sourceChannel,
          stage: 'post_detail',
          classification: postValidation.classification,
          reason: postValidation.reason,
          rejectedAt: new Date().toISOString(),
        });
      }
      return null;
    }

    const descKind =
      resolvedJob.descriptionCompleteness ??
      (resolvedJob.completenessStatus === 'complete'
        ? 'complete'
        : resolvedJob.description && resolvedJob.description.trim().length >= 40
          ? 'partial'
          : 'unavailable');

    resolvedJob = {
      ...resolvedJob,
      descriptionCompleteness: descKind,
      detailStatus:
        descKind === 'complete'
          ? 'completed'
          : descKind === 'listing_summary'
            ? 'summary_only'
            : needsDetailFetch
              ? 'attempted'
              : 'pending',
      detailOutcome: lastOutcome,
      detailAttemptCount: attemptCount,
      lastDetailAttemptAt: lastAttemptAt,
      lastDetailErrorCode: lastErrorCode,
      lastDetailErrorMessage: lastErrorMessage,
      finalResolvedUrl,
      lastHttpStatus,
      redirectClassification,
    };

    let localMatchedDelta = 0;
    if (matchContext && resolvedJob.description && resolvedJob.description.trim().length >= 40) {
      const jdInput = details
        ? extractedDetailsToPhase3Input(resolvedJob, details)
        : {
            id: resolvedJob.id,
            title: resolvedJob.title,
            company: resolvedJob.companyName ?? undefined,
            url: resolvedJob.originalUrl,
            location: resolvedJob.location ?? undefined,
            country: resolvedJob.country ?? undefined,
            employmentType: resolvedJob.employmentType,
            rawText: resolvedJob.description,
          };

      const matchEval = evaluateJobMatchWithContext(matchContext, jdInput);
      resolvedJob = {
        ...resolvedJob,
        matchSummary: {
          status: matchEval.technicalMatch.status,
          score: matchEval.technicalMatch.score,
          eligibilityStatus: matchEval.eligibility.status,
          category: matchEval.category,
          matchedSkillCount:
            matchEval.technicalMatch.matchedRequiredCount +
            matchEval.technicalMatch.matchedPreferredCount,
          missingSkillCount:
            matchEval.technicalMatch.requirementExplanations.filter((e) => !e.matched).length,
        },
      };
      localMatchedDelta = 1;
    }

    const singleFiltered = applyJobFilters([resolvedJob], session.filters);

    if (queueDeps && claimedEpoch !== null) {
      const queueOutcome = !detailFetchFailed
        ? 'completed'
        : lastOutcome === 'access_limited' || localBlockedReason || blockedReason
          ? 'skipped_blocked'
          : 'failed_permanent';
      const completion = await queueDeps.completeTask({
        taskId: detailTaskId,
        leaseOwner,
        leaseEpoch: claimedEpoch,
        outcome: queueOutcome,
        lastHttpStatus,
        lastError: lastErrorMessage,
        persistJobs: singleFiltered.jobs,
      });
      if (!completion.committed) {
        return null;
      }
    } else if (singleFiltered.jobs.length > 0) {
      await options.persistence.upsertJobsBatch(singleFiltered.jobs);
    }

    commitFetchAccounting();
    if (descKind === 'complete') {
      descriptionsExtracted++;
    } else {
      incompleteDescriptions++;
      if (descKind === 'listing_summary') {
        listingSummariesExtracted++;
      }
    }
    matchedCount += localMatchedDelta;

    finalJobsByCanonical.set(resolvedJob.canonicalUrl, resolvedJob);
    uniqueStubsByCanonical.set(resolvedJob.canonicalUrl, resolvedJob);

    const tickNow = new Date().toISOString();
    emit({
      ...session,
      state: 'enumerating',
      discoveryMethod: getCurrentDiscoveryMethod(),
      jobsDiscovered: uniqueStubsByCanonical.size,
      listingUrlsDiscovered: uniqueStubsByCanonical.size,
      jobsRetained: getRetainedStubCount(),
      duplicateCount,
      rawObservationsCount,
      descriptionsExtracted,
      listingSummariesExtracted,
      incompleteDescriptions,
      failedRequestCount: failedRequests,
      statusMessage: `Extracting details (${finalJobsByCanonical.size}/${uniqueStubsByCanonical.size})...`,
      lastActivityAt: tickNow,
    });
    await options.persistence.saveSession(session);

    return null;
  };

  const drainConsumerTick = async (maxTasks: number): Promise<ScanSessionRecord | null> => {
    let processedThisTick = 0;
    while (processedThisTick < maxTasks) {
      if (queueDeps) {
        const leased = await queueDeps.claimBatch({
          scanId: session.scanId,
          kind: 'detail',
          limit: 1,
          leaseOwner,
        });
        const task = leased[0];
        if (!task) break;
        processedTaskIds.add(task.taskId);
        const candidate =
          candidateByTaskId.get(task.taskId) ??
          normalizeDiscoveredJob({
            scanId: session.scanId,
            companyName: null,
            title: task.sourceChannels?.includes('sitemap')
              ? 'Job Opening (From Sitemap)'
              : 'Discovered Job Listing',
            originalUrl: task.targetUrl ?? task.canonicalUrl,
            location: null,
            employmentType: null,
            department: null,
            descriptionHtmlOrText: null,
            publishedAt: null,
            sourceAts: 'generic',
            sourceRecordId: null,
            sourceMetadata: {
              discovery: task.sourceChannels?.includes('sitemap') ? 'sitemap' : 'dom_listing',
            },
            nowIso: new Date().toISOString(),
          });
        const earlyReturn = await processCandidate(candidate, task.taskId, task.leaseEpoch);
        if (earlyReturn) return earlyReturn;
        processedThisTick++;
      } else {
        const candidate = pendingFallbackQueue.shift();
        if (!candidate) break;
        const tid = buildDeterministicTaskId(session.scanId, 'detail', candidate.canonicalUrl);
        processedTaskIds.add(tid);
        const earlyReturn = await processCandidate(candidate, tid, null);
        if (earlyReturn) return earlyReturn;
        processedThisTick++;
      }
    }
    return null;
  };

  const runCoordinatedConsumerTickIfReady = async (): Promise<ScanSessionRecord | null> => {
    let pendingCount = await getPendingDetailCount();
    if (pendingCount === 0) return null;

    if (pendingCount >= limits.maxPendingDetailBacklog) {
      while (pendingCount > limits.lowPendingDetailWatermark) {
        const early = await drainConsumerTick(limits.consumerSliceSize);
        if (early) return early;
        const nextPending = await getPendingDetailCount();
        if (nextPending === 0 || nextPending >= pendingCount) break;
        pendingCount = nextPending;
      }
      return null;
    }

    return await drainConsumerTick(limits.consumerSliceSize);
  };

  // 2A + 2C + 2D. Active Tab DOM + JSON-LD + Bounded Pagination (if user tab bridge is attached)
  if (options.tabDomBridge) {
    try {
      const resumedFromUrlCheckpoint =
        session.cursorState.paginationResumability === 'url_checkpoint' &&
        Boolean(session.cursorState.nextPageUrl);

      let initialDom: { snapshot: DomPageSnapshot; pagination: PaginationDetection } | null = null;
      if (!resumedFromUrlCheckpoint) {
        initialDom = await options.tabDomBridge.extractCurrentPage();
        pagesOrSitemapsInspected++;
        mergeDomDiagnostics(initialDom.snapshot.diagnostics, pagesOrSitemapsInspected);
      }

      if (initialDom?.snapshot.blockedByWall) {
        blockedReason = initialDom.snapshot.blockedByWall;
      } else {
        const initialBatch: DiscoveredJobRecord[] = [];
        if (initialDom && initialDom.snapshot.jsonLdScripts.length > 0) {
          initialBatch.push(
            ...addJsonLdPostings(initialDom.snapshot.jsonLdScripts, initialDom.snapshot.pageUrl),
          );
        }

        if (initialDom && initialDom.snapshot.candidates.length > 0) {
          usedMethods.add('dom_listings');
          const nowIso = new Date().toISOString();
          for (const cand of initialDom.snapshot.candidates) {
            initialBatch.push(domCandidateToRecord(cand, session.scanId, nowIso));
          }
        }

        if (initialBatch.length > 0) {
          await ingestDiscoveredBatch(initialBatch);
          const initNow = new Date().toISOString();
          emit({
            ...session,
            state: 'discovering',
            discoveryMethod: getCurrentDiscoveryMethod(),
            jobsDiscovered: uniqueStubsByCanonical.size,
            listingUrlsDiscovered: uniqueStubsByCanonical.size,
            jobsRetained: getRetainedStubCount(),
            duplicateCount,
            rawObservationsCount,
            pagesOrSitemapsInspected,
            statusMessage: `Discovered ${uniqueStubsByCanonical.size} unique listing(s); processing...`,
            lastActivityAt: initNow,
          });
          await options.persistence.saveSession(session);
        }

        // Bounded pagination / Load More / Infinite Scroll with durable URL checkpoints
        let pagStep = resumedFromUrlCheckpoint ? (session.cursorState.pageIndex ?? 0) : 0;
        let scrollCount = 0;
        let loadMoreClicks = 0;
        let noGrowthStreak = 0;
        let currentPag: PaginationDetection = resumedFromUrlCheckpoint
          ? {
              kind: 'rel_next',
              label: 'Resumed URL checkpoint',
              nextPageUrl: session.cursorState.nextPageUrl ?? null,
              confidence: 1,
              evidence: ['Resumed from persisted URL pagination checkpoint.'],
            }
          : initialDom!.pagination;

        if (initialBatch.length > 0) {
          const earlyInitial = await runCoordinatedConsumerTickIfReady();
          if (earlyInitial) return earlyInitial;
        }

        const visitedUrls = new Set<string>(
          session.cursorState.visitedPageUrls ??
            (initialDom ? [canonicalizeJobUrl(initialDom.snapshot.pageUrl)] : []),
        );
        const seenPageSignatures = new Set<string>(session.cursorState.seenPageSignatures ?? []);
        const initialSig = initialDom ? buildSnapshotSignature(initialDom.snapshot.candidates) : '';
        if (initialSig) {
          seenPageSignatures.add(initialSig);
        }

        while (currentPag.kind !== 'none' && pagStep < limits.maxPaginationPages) {
          const persisted = await options.persistence.loadSession(session.scanId);
          if (persisted && (persisted.state === 'paused' || persisted.state === 'cancelled')) {
            emit(persisted);
            return persisted;
          }

          if (currentPag.kind === 'load_more' && loadMoreClicks >= limits.maxLoadMoreClicks) {
            break;
          }
          if (currentPag.kind === 'infinite_scroll' && scrollCount >= limits.maxScrollAttempts) {
            break;
          }

          pagStep++;
          paginationProgress = `Page/Step ${pagStep} (${currentPag.kind})`;

          if (currentPag.nextPageUrl) {
            const nextCanonical = canonicalizeJobUrl(currentPag.nextPageUrl);
            if (visitedUrls.has(nextCanonical)) break;

            const pageRes = await options.fetchFn(currentPag.nextPageUrl, { credentials: 'omit' });
            if (!pageRes.ok) {
              const stop = evaluateHttpStopCondition(pageRes.status);
              if (stop?.category === 'blocked') {
                blockedReason = stop.reason;
              }
              break;
            }
            const html = await pageRes.text();
            pagesOrSitemapsInspected++;
            let parsedPage: { snapshot: DomPageSnapshot; pagination: PaginationDetection } | null =
              null;
            if (typeof DOMParser !== 'undefined') {
              const doc = new DOMParser().parseFromString(html, 'text/html');
              const { extractPageDomSnapshot } = await import('../dom/dom-job-discovery');
              const { detectPaginationControl } = await import('../dom/pagination-driver');
              parsedPage = {
                snapshot: extractPageDomSnapshot(doc, currentPag.nextPageUrl),
                pagination: detectPaginationControl(doc, currentPag.nextPageUrl),
              };
            } else if (options.offscreenBridge?.parseListingHtml) {
              parsedPage = await options.offscreenBridge.parseListingHtml(
                html,
                currentPag.nextPageUrl,
              );
            }

            if (parsedPage) {
              const snap = parsedPage.snapshot;
              if (snap.blockedByWall) {
                blockedReason = snap.blockedByWall;
                break;
              }
              const pageSig = buildSnapshotSignature(snap.candidates);
              if (pageSig && seenPageSignatures.has(pageSig)) {
                break;
              }

              const pageDiscovered: DiscoveredJobRecord[] = [];
              if (snap.jsonLdScripts.length > 0) {
                pageDiscovered.push(...addJsonLdPostings(snap.jsonLdScripts, currentPag.nextPageUrl));
              }
              if (snap.candidates.length > 0) {
                usedMethods.add('dom_listings');
                const nowIso = new Date().toISOString();
                for (const cand of snap.candidates) {
                  pageDiscovered.push(domCandidateToRecord(cand, session.scanId, nowIso));
                }
              }

              // Persist newly discovered page candidates AND enqueue detail tasks BEFORE advancing checkpoint
              if (pageDiscovered.length > 0) {
                await ingestDiscoveredBatch(pageDiscovered);
              }

              visitedUrls.add(nextCanonical);
              if (pageSig) {
                seenPageSignatures.add(pageSig);
              }
              currentPag = parsedPage.pagination;

              const checkpointNow = new Date().toISOString();
              session = {
                ...session,
                state: 'discovering',
                discoveryMethod: getCurrentDiscoveryMethod(),
                pagesOrSitemapsInspected,
                paginationProgress,
                jobsDiscovered: uniqueStubsByCanonical.size,
                listingUrlsDiscovered: uniqueStubsByCanonical.size,
                jobsRetained: getRetainedStubCount(),
                duplicateCount,
                rawObservationsCount,
                cursorState: {
                  ...session.cursorState,
                  pageIndex: pagStep,
                  paginationResumability: currentPag.nextPageUrl ? 'url_checkpoint' : 'none',
                  nextPageUrl: currentPag.nextPageUrl ?? null,
                  visitedPageUrls: Array.from(visitedUrls),
                  seenPageSignatures: Array.from(seenPageSignatures),
                },
                lastCheckpointAt: checkpointNow,
                statusMessage: `Processing pagination (${paginationProgress})...`,
                lastActivityAt: checkpointNow,
              };
              emit(session);
              await options.persistence.saveSession(session);

              const earlyTick = await runCoordinatedConsumerTickIfReady();
              if (earlyTick) return earlyTick;
            } else {
              break;
            }
          } else {
            if (currentPag.kind === 'load_more') loadMoreClicks++;
            if (currentPag.kind === 'infinite_scroll') scrollCount++;

            const adv = await options.tabDomBridge.advancePagination();
            pagesOrSitemapsInspected++;

            if (adv.outcome.action === 'stopped_wall') {
              blockedReason = adv.outcome.stopReason;
              break;
            }

            const pageSig = buildSnapshotSignature(adv.snapshot.candidates);
            const repeatedPage = Boolean(pageSig && seenPageSignatures.has(pageSig));
            if (pageSig) {
              seenPageSignatures.add(pageSig);
            }

            if (
              repeatedPage ||
              adv.outcome.action === 'no_new_results' ||
              adv.outcome.action === 'none'
            ) {
              noGrowthStreak++;
              if (repeatedPage || noGrowthStreak >= limits.maxScrollNoGrowthStreak) {
                break;
              }
              continue;
            } else {
              noGrowthStreak = 0;
            }

            mergeDomDiagnostics(adv.snapshot.diagnostics, pagesOrSitemapsInspected);

            const stepDiscovered: DiscoveredJobRecord[] = [];
            if (adv.snapshot.jsonLdScripts.length > 0) {
              stepDiscovered.push(
                ...addJsonLdPostings(adv.snapshot.jsonLdScripts, adv.snapshot.pageUrl),
              );
            }
            if (adv.snapshot.candidates.length > 0) {
              usedMethods.add('dom_listings');
              const nowIso = new Date().toISOString();
              for (const cand of adv.snapshot.candidates) {
                stepDiscovered.push(domCandidateToRecord(cand, session.scanId, nowIso));
              }
            }

            // Persist newly discovered stubs AND enqueue detail tasks BEFORE saving step checkpoint
            if (stepDiscovered.length > 0) {
              await ingestDiscoveredBatch(stepDiscovered);
            }

            const persistedAfterStep = await options.persistence.loadSession(session.scanId);
            if (
              persistedAfterStep &&
              (persistedAfterStep.state === 'paused' || persistedAfterStep.state === 'cancelled')
            ) {
              emit(persistedAfterStep);
              return persistedAfterStep;
            }

            currentPag = adv.pagination;
            const checkpointNow = new Date().toISOString();
            session = {
              ...session,
              state: 'discovering',
              discoveryMethod: getCurrentDiscoveryMethod(),
              pagesOrSitemapsInspected,
              paginationProgress,
              jobsDiscovered: uniqueStubsByCanonical.size,
              listingUrlsDiscovered: uniqueStubsByCanonical.size,
              jobsRetained: getRetainedStubCount(),
              duplicateCount,
              rawObservationsCount,
              cursorState: {
                ...session.cursorState,
                pageIndex: pagStep,
                paginationResumability: 'ephemeral_dom',
                nextPageUrl: null,
                visitedPageUrls: Array.from(visitedUrls),
                seenPageSignatures: Array.from(seenPageSignatures),
              },
              lastCheckpointAt: checkpointNow,
              statusMessage: `Processing pagination (${paginationProgress})...`,
              lastActivityAt: checkpointNow,
            };
            emit(session);
            await options.persistence.saveSession(session);

            const earlyTick = await runCoordinatedConsumerTickIfReady();
            if (earlyTick) return earlyTick;
          }
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      blockedReason = blockedReason ?? msg;
    }
  } else if (!blockedReason) {
    // Fallback when no active tab DOM bridge is attached: fetch landing page directly for JSON-LD/DOM
    try {
      const landingRes = await options.fetchFn(session.portalUrl, { credentials: 'omit' });
      pagesOrSitemapsInspected++;
      if (!landingRes.ok) {
        const stop = evaluateHttpStopCondition(landingRes.status);
        if (stop?.category === 'blocked') {
          blockedReason = stop.reason;
        }
      } else {
        const html = await landingRes.text();
        let snap: DomPageSnapshot | null = null;
        if (typeof DOMParser !== 'undefined') {
          const doc = new DOMParser().parseFromString(html, 'text/html');
          const { extractPageDomSnapshot } = await import('../dom/dom-job-discovery');
          snap = extractPageDomSnapshot(doc, session.portalUrl);
        } else if (options.offscreenBridge?.parseListingHtml) {
          const parsedLanding = await options.offscreenBridge.parseListingHtml(
            html,
            session.portalUrl,
          );
          snap = parsedLanding.snapshot;
        }
        if (snap) {
          if (snap.blockedByWall) {
            blockedReason = snap.blockedByWall;
          } else {
            const landingBatch: DiscoveredJobRecord[] = [];
            if (snap.jsonLdScripts.length > 0) {
              landingBatch.push(...addJsonLdPostings(snap.jsonLdScripts, session.portalUrl));
            }
            if (snap.candidates.length > 0) {
              usedMethods.add('dom_listings');
              const nowIso = new Date().toISOString();
              for (const cand of snap.candidates) {
                landingBatch.push(domCandidateToRecord(cand, session.scanId, nowIso));
              }
            }
            if (landingBatch.length > 0) {
              await ingestDiscoveredBatch(landingBatch);
              const earlyLanding = await runCoordinatedConsumerTickIfReady();
              if (earlyLanding) return earlyLanding;
            }
          }
        }
      }
    } catch {
      // Proceed to sitemap check if landing fetch failed
    }
  }

  // 2B. Bounded Sitemap Discovery if not blocked and either DOMParser or Offscreen bridge is available
  if (!blockedReason && (typeof DOMParser !== 'undefined' || options.offscreenBridge)) {
    try {
      const sitemapRes = await discoverJobUrlsFromSitemaps({
        portalOrigin: approvedOrigin,
        portalUrl: session.portalUrl,
        robotsTxt,
        fetchFn: options.fetchFn,
        parseSitemapXmlFn: options.offscreenBridge
          ? (xmlText, origin) => options.offscreenBridge!.parseSitemapXml(xmlText, origin)
          : undefined,
      });
      pagesOrSitemapsInspected += sitemapRes.sitemapsInspected;
      if (sitemapRes.jobUrls.length > 0) {
        usedMethods.add('sitemap');
        const nowIso = new Date().toISOString();
        const sitemapBatch = sitemapRes.jobUrls.map((item) =>
          normalizeDiscoveredJob({
            scanId: session.scanId,
            companyName: null,
            title: 'Job Opening (From Sitemap)',
            originalUrl: item.url,
            location: null,
            employmentType: null,
            department: null,
            descriptionHtmlOrText: null,
            publishedAt: null,
            sourceAts: 'generic',
            sourceRecordId: null,
            sourceMetadata: { discovery: 'sitemap', urlScore: item.score },
            nowIso,
          }),
        );
        await ingestDiscoveredBatch(sitemapBatch);
        const earlySitemap = await runCoordinatedConsumerTickIfReady();
        if (earlySitemap) return earlySitemap;
      }
    } catch {
      // Non-fatal sitemap error
    }
  }

  if (blockedReason && uniqueStubsByCanonical.size === 0) {
    const blocked: ScanSessionRecord = {
      ...session,
      state: 'blocked',
      statusMessage: blockedReason,
      stopReason: blockedReason,
      completenessStatus: 'blocked',
      pagesOrSitemapsInspected,
      paginationProgress,
      finishedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastActivityAt: new Date().toISOString(),
    };
    await options.persistence.saveSession(blocked);
    emit(blocked);
    return blocked;
  }

  const discoveryMethod: DiscoveryMethod = getCurrentDiscoveryMethod();

  // Final consumer drain: finish any remaining queued detail tasks
  while (true) {
    const beforeCount = finalJobsByCanonical.size + rejectedJobIds.length;
    const early = await drainConsumerTick(limits.consumerSliceSize);
    if (early) return early;
    const pendingNow = await getPendingDetailCount();
    const afterCount = finalJobsByCanonical.size + rejectedJobIds.length;
    if (pendingNow === 0 || afterCount === beforeCount) break;
  }

  // Hydrate any jobs that were already resolved on a prior resumed run
  for (const [tid, cand] of candidateByTaskId.entries()) {
    const isAlreadyResolvedOnPriorRun =
      cand.completenessStatus === 'complete' ||
      cand.detailStatus === 'completed' ||
      cand.detailStatus === 'summary_only' ||
      Boolean(cand.detailOutcome);
    if (!processedTaskIds.has(tid) && isAlreadyResolvedOnPriorRun && !finalJobsByCanonical.has(cand.canonicalUrl)) {
      finalJobsByCanonical.set(cand.canonicalUrl, cand);
      if (cand.descriptionCompleteness === 'complete' || cand.completenessStatus === 'complete') {
        descriptionsExtracted++;
      } else {
        incompleteDescriptions++;
        if (cand.descriptionCompleteness === 'listing_summary' || cand.detailStatus === 'summary_only') {
          listingSummariesExtracted++;
        }
      }
      if (cand.matchSummary) {
        matchedCount++;
      }
    }
  }

  const finalJobs = Array.from(finalJobsByCanonical.values());
  const durableFailedCount = finalJobs.filter(
    (j) => Boolean(j.detailOutcome) && j.detailOutcome !== 'success',
  ).length;
  failedRequests = Math.max(failedRequests, durableFailedCount);

  if (unresolvedSitemapUrls.length > 0 || rejectedNonVacancyCount > 0) {
    if (!latestDomDiagnostics) {
      latestDomDiagnostics = {
        readyState: 'complete',
        pageUrl: session.portalUrl,
        snapshotTimestamp: new Date().toISOString(),
        visibleCardCandidates: 0,
        selectorMatches: 0,
        acceptedCount: finalJobs.length,
        rejectedByReason: {},
        paginationControlCount: 0,
        pagesActuallyInspected: pagesOrSitemapsInspected,
        domChangesObserved: 0,
        waitCyclesMs: 0,
        pageAppearsLoading: false,
        pageAppearsEmpty: finalJobs.length === 0,
      };
    }
    if (unresolvedSitemapUrls.length > 0) {
      latestDomDiagnostics.rejectedByReason.unresolved_sitemap_placeholder =
        (latestDomDiagnostics.rejectedByReason.unresolved_sitemap_placeholder ?? 0) +
        unresolvedSitemapUrls.length;
    }
    if (rejectedNonVacancyCount > 0) {
      latestDomDiagnostics.rejectedByReason.non_vacancy_detail_page =
        (latestDomDiagnostics.rejectedByReason.non_vacancy_detail_page ?? 0) +
        rejectedNonVacancyCount;
    }
  }

  if (rejectedJobIds.length > 0 && options.persistence.deleteJobsByIds) {
    await options.persistence.deleteJobsByIds(rejectedJobIds);
  }

  const filtered = applyJobFilters(finalJobs, session.filters);
  await options.persistence.upsertJobsBatch(filtered.jobs);

  const nowIso = new Date().toISOString();
  const hasAnyListings = finalJobs.length > 0;
  const zeroUsableDescriptions =
    hasAnyListings && descriptionsExtracted === 0 && listingSummariesExtracted === 0;
  const summaryOnlyRun =
    hasAnyListings && descriptionsExtracted === 0 && listingSummariesExtracted > 0;
  const pageNotReady = !hasAnyListings && Boolean(latestDomDiagnostics?.pageAppearsLoading);
  const queueCounts = queueDeps ? await queueDeps.getQueueCounts(session.scanId) : null;
  const remainingQueue = queueCounts?.remainingQueueCount ?? 0;
  const inventoryStatus: InventoryCompletionStatus =
    blockedReason && !hasAnyListings
      ? 'blocked'
      : blockedReason || pageNotReady
        ? 'incomplete'
        : 'complete';
  const detailStatus: DetailCompletionStatus =
    hasAnyListings && failedRequests === 0 && !zeroUsableDescriptions && remainingQueue === 0
      ? 'complete'
      : hasAnyListings
        ? 'partial'
        : 'none';

  const partialOrBlocked =
    Boolean(blockedReason) ||
    failedRequests > 0 ||
    zeroUsableDescriptions ||
    pageNotReady ||
    remainingQueue > 0;

  const finalState =
    blockedReason && !hasAnyListings
      ? 'blocked'
      : partialOrBlocked
        ? 'incomplete'
        : 'completed';

  const completionOutcome =
    finalState === 'blocked'
      ? 'blocked'
      : finalState === 'incomplete'
        ? 'incomplete'
        : hasAnyListings
          ? 'completed_with_results'
          : 'completed_zero_results';

  const diagnosticSummary = !hasAnyListings
    ? pageNotReady
      ? `Page readiness was not established within ${latestDomDiagnostics?.waitCyclesMs ?? 0}ms (readyState=${latestDomDiagnostics?.readyState ?? 'unknown'}, pageAppearsLoading=true); ${pagesOrSitemapsInspected} page(s)/sitemap(s) inspected with 0 confirmed job cards.`
      : `Inspected ${pagesOrSitemapsInspected} page(s)/sitemap(s) on ${approvedOrigin} via ${discoveryMethod}; 0 accessible job cards, JobPosting JSON-LD records, or sitemap job URLs were found.`
    : zeroUsableDescriptions
      ? `Discovered ${uniqueStubsByCanonical.size} listing(s), but descriptions could not be extracted.`
      : summaryOnlyRun
        ? `Discovered ${uniqueStubsByCanonical.size} listing(s) with ${listingSummariesExtracted} inline card summary/summaries; full detail-page descriptions were not available from static card links.`
        : blockedReason
          ? `Stopped early after ${descriptionsExtracted} complete description(s) due to portal access restriction: ${blockedReason}`
          : null;

  const statusMessage = zeroUsableDescriptions
    ? `Discovered ${uniqueStubsByCanonical.size} listing URL(s), but descriptions could not be extracted.`
    : pageNotReady
      ? `Scan incomplete: target page did not finish rendering job listings (readyState=${latestDomDiagnostics?.readyState ?? 'unknown'}).`
      : blockedReason
      ? `Partial generic scan: ${descriptionsExtracted} complete description(s) extracted before access stopped (${blockedReason}).`
      : partialOrBlocked
        ? `Generic scan partially completed: ${descriptionsExtracted} complete, ${listingSummariesExtracted} listing summaries, ${failedRequests} failed.`
        : summaryOnlyRun
          ? `Generic scan completed with ${listingSummariesExtracted} listing summary/summaries (${filtered.retainedCount} retained; full descriptions unavailable).`
          : hasAnyListings
            ? `Generic scan completed (${descriptionsExtracted} complete descriptions extracted, ${filtered.retainedCount} retained).`
            : `Scan finished with 0 accessible job listings found across ${pagesOrSitemapsInspected} inspected page(s)/sitemap(s).`;

  const completedSession: ScanSessionRecord = {
    ...session,
    state: finalState,
    discoveryMethod,
    jobsDiscovered: finalJobs.length,
    jobsRetained: filtered.retainedCount,
    duplicateCount,
    failedRequestCount: failedRequests,
    listingUrlsDiscovered: uniqueStubsByCanonical.size,
    descriptionsExtracted,
    listingSummariesExtracted,
    incompleteDescriptions,
    pagesOrSitemapsInspected,
    paginationProgress,
    matchedJobsCount: matchedCount,
    rawObservationsCount,
    uniqueListingUrlsCount: uniqueStubsByCanonical.size,
    detailTasksScheduledCount: queueDeps ? uniqueStubsByCanonical.size : 0,
    detailRequestsAttemptedCount,
    detailHttpSuccessCount,
    detailPermanentlyUnavailableCount,
    detailTemporarilyFailedCount,
    detailAccessLimitedCount,
    detailRequestRejectedCount,
    detailParserFailedCount,
    sourcesAttempted: Array.from(
      new Set([...session.sourcesAttempted, `Generic (${discoveryMethod})`]),
    ),
    sourcesCompleted:
      finalState === 'completed'
        ? Array.from(new Set([...session.sourcesCompleted, `Generic (${discoveryMethod})`]))
        : session.sourcesCompleted,
    stopReason:
      blockedReason ??
      (pageNotReady
        ? 'page_not_ready'
        : zeroUsableDescriptions
          ? 'No job descriptions could be extracted.'
          : !hasAnyListings
            ? 'No accessible job listings found on inspected portal pages.'
            : null),
    completenessStatus:
      finalState === 'completed' && hasAnyListings && !summaryOnlyRun && incompleteDescriptions === 0
        ? 'complete'
        : hasAnyListings
          ? 'partial'
          : 'none',
    completionOutcome,
    diagnosticSummary,
    domDiagnostics: latestDomDiagnostics,
    ...(failedRequestSamples.length > 0 ? { failedRequestSamples } : {}),
    inventoryStatus,
    detailStatus,
    ...(queueCounts
      ? {
          pendingDiscoveryCount: queueCounts.pendingDiscoveryCount,
          leasedDiscoveryCount: queueCounts.leasedDiscoveryCount,
          pendingDetailCount: queueCounts.pendingDetailCount,
          leasedDetailCount: queueCounts.leasedDetailCount,
          remainingQueueCount: queueCounts.remainingQueueCount,
        }
      : {}),
    ...(Object.keys(rejectionCounters).length > 0 ? { rejectionCounters } : {}),
    lastCheckpointAt: nowIso,
    statusMessage,
    finishedAt: nowIso,
    updatedAt: nowIso,
    lastActivityAt: nowIso,
  };

  await options.persistence.saveSession(completedSession);
  emit(completedSession);
  return completedSession;
}
