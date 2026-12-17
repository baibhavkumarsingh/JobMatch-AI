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
import {
  DEFAULT_GENERIC_LIMITS,
  type DiscoveryMethod,
  type ExtractedJobDetails,
  type GenericInteractionLimits,
  type JsonLdJobPosting,
  type PaginationDetection,
} from '../types/generic';
import type { DiscoveredJobRecord } from '../types/job';
import type { ScanSessionRecord } from '../types/scan';
import { fetchAndExtractJobDetail, type DetailFetchResult } from './detail-fetcher';
import { extractedDetailsToPhase3Input, extractStructuredJobDetails } from './jd-extractor';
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

export interface GenericPersistenceDeps {
  saveSession: (session: ScanSessionRecord) => Promise<void>;
  loadSession: (scanId: string) => Promise<ScanSessionRecord | undefined>;
  upsertJobsBatch: (jobs: readonly DiscoveredJobRecord[]) => Promise<void>;
  loadJobsForScan: (scanId: string) => Promise<DiscoveredJobRecord[]>;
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

/**
 * Runs Phase 5 generic discovery (JSON-LD -> Sitemap -> Bounded DOM + Pagination -> Detail Extraction -> Phase 3 Matching)
 * within the approved `portalOrigin`.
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

  const discoveredStubs: DiscoveredJobRecord[] = await options.persistence.loadJobsForScan(
    session.scanId,
  );
  const usedMethods = new Set<DiscoveryMethod>();
  let pagesOrSitemapsInspected = session.pagesOrSitemapsInspected ?? 0;
  let paginationProgress: string | null = session.paginationProgress ?? null;
  let blockedReason: string | null = null;

  const addJsonLdPostings = (rawScripts: string[], sourceUrl: string) => {
    const ldRes = parseJobPostingJsonLd(rawScripts, sourceUrl);
    if (ldRes.postings.length === 0) return;

    usedMethods.add('json_ld');
    const nowIso = new Date().toISOString();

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

      discoveredStubs.push({
        ...normalized,
        discoveryMethod: 'json_ld',
        extractedDetails: details,
      });
    }
  };

  // 2A + 2C + 2D. Active Tab DOM + JSON-LD + Bounded Pagination (if user tab bridge is attached)
  if (options.tabDomBridge) {
    try {
      const initialDom = await options.tabDomBridge.extractCurrentPage();
      pagesOrSitemapsInspected++;

      if (initialDom.snapshot.blockedByWall) {
        blockedReason = initialDom.snapshot.blockedByWall;
      } else {
        if (initialDom.snapshot.jsonLdScripts.length > 0) {
          addJsonLdPostings(initialDom.snapshot.jsonLdScripts, initialDom.snapshot.pageUrl);
        }

        if (initialDom.snapshot.candidates.length > 0) {
          usedMethods.add('dom_listings');
          const nowIso = new Date().toISOString();
          for (const cand of initialDom.snapshot.candidates) {
            discoveredStubs.push(
              normalizeDiscoveredJob({
                scanId: session.scanId,
                companyName: null,
                title: cand.title ?? 'Job Opening',
                originalUrl: cand.url,
                location: cand.locationHint,
                employmentType: null,
                department: null,
                descriptionHtmlOrText: null,
                publishedAt: null,
                sourceAts: 'generic',
                sourceRecordId: null,
                sourceMetadata: {
                  discovery: 'dom_listings',
                  confidence: cand.confidence,
                  evidence: cand.evidence.join('; '),
                },
                nowIso,
              }),
            );
          }
        }

        // Bounded pagination / Load More / Infinite Scroll
        let pagStep = 0;
        let scrollCount = 0;
        let loadMoreClicks = 0;
        let noGrowthStreak = 0;
        let currentPag = initialDom.pagination;
        const visitedUrls = new Set<string>([canonicalizeJobUrl(initialDom.snapshot.pageUrl)]);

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
            visitedUrls.add(nextCanonical);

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
              if (snap.jsonLdScripts.length > 0) {
                addJsonLdPostings(snap.jsonLdScripts, currentPag.nextPageUrl);
              }
              const nowIso = new Date().toISOString();
              for (const cand of snap.candidates) {
                discoveredStubs.push(
                  normalizeDiscoveredJob({
                    scanId: session.scanId,
                    companyName: null,
                    title: cand.title ?? 'Job Opening',
                    originalUrl: cand.url,
                    location: cand.locationHint,
                    employmentType: null,
                    department: null,
                    descriptionHtmlOrText: null,
                    publishedAt: null,
                    sourceAts: 'generic',
                    sourceRecordId: null,
                    sourceMetadata: { discovery: 'dom_listings', confidence: cand.confidence },
                    nowIso,
                  }),
                );
              }
              currentPag = parsedPage.pagination;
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
            if (adv.outcome.action === 'no_new_results' || adv.outcome.action === 'none') {
              noGrowthStreak++;
              if (noGrowthStreak >= limits.maxScrollNoGrowthStreak) {
                break;
              }
            } else {
              noGrowthStreak = 0;
            }

            if (adv.snapshot.jsonLdScripts.length > 0) {
              addJsonLdPostings(adv.snapshot.jsonLdScripts, adv.snapshot.pageUrl);
            }
            const nowIso = new Date().toISOString();
            for (const cand of adv.snapshot.candidates) {
              discoveredStubs.push(
                normalizeDiscoveredJob({
                  scanId: session.scanId,
                  companyName: null,
                  title: cand.title ?? 'Job Opening',
                  originalUrl: cand.url,
                  location: cand.locationHint,
                  employmentType: null,
                  department: null,
                  descriptionHtmlOrText: null,
                  publishedAt: null,
                  sourceAts: 'generic',
                  sourceRecordId: null,
                  sourceMetadata: { discovery: 'dom_listings', confidence: cand.confidence },
                  nowIso,
                }),
              );
            }
            currentPag = adv.pagination;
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
            if (snap.jsonLdScripts.length > 0) {
              addJsonLdPostings(snap.jsonLdScripts, session.portalUrl);
            }
            if (snap.candidates.length > 0) {
              usedMethods.add('dom_listings');
              const nowIso = new Date().toISOString();
              for (const cand of snap.candidates) {
                discoveredStubs.push(
                  normalizeDiscoveredJob({
                    scanId: session.scanId,
                    companyName: null,
                    title: cand.title ?? 'Job Opening',
                    originalUrl: cand.url,
                    location: cand.locationHint,
                    employmentType: null,
                    department: null,
                    descriptionHtmlOrText: null,
                    publishedAt: null,
                    sourceAts: 'generic',
                    sourceRecordId: null,
                    sourceMetadata: { discovery: 'dom_listings', confidence: cand.confidence },
                    nowIso,
                  }),
                );
              }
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
        for (const item of sitemapRes.jobUrls) {
          discoveredStubs.push(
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
        }
      }
    } catch {
      // Non-fatal sitemap error
    }
  }

  if (blockedReason && discoveredStubs.length === 0) {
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

  const dedupedListings = deduplicateDiscoveredJobs(discoveredStubs);
  const discoveryMethod: DiscoveryMethod =
    usedMethods.size > 1
      ? 'hybrid_generic'
      : usedMethods.values().next().value ?? 'dom_listings';

  emit({
    ...session,
    state: 'enumerating',
    discoveryMethod,
    listingUrlsDiscovered: dedupedListings.uniqueJobs.length,
    duplicateCount: dedupedListings.duplicateCount,
    pagesOrSitemapsInspected,
    paginationProgress,
    statusMessage: `Discovered ${dedupedListings.uniqueJobs.length} unique listing URL(s); extracting descriptions...`,
    lastActivityAt: new Date().toISOString(),
  });
  await options.persistence.saveSession(session);

  // 3. Detail Page Extraction + Phase 3 Matching
  const matchContext: PreparedCandidateMatchContext | null = options.candidateProfile
    ? prepareCandidateMatchContext(options.candidateProfile)
    : null;

  const finalJobs: DiscoveredJobRecord[] = [];
  let descriptionsExtracted = 0;
  let incompleteDescriptions = 0;
  let failedRequests = session.failedRequestCount;
  let matchedCount = 0;
  let detailFetchedCount = 0;

  for (const candidate of dedupedListings.uniqueJobs) {
    const persisted = await options.persistence.loadSession(session.scanId);
    if (persisted && (persisted.state === 'paused' || persisted.state === 'cancelled')) {
      emit(persisted);
      return persisted;
    }

    let resolvedJob = candidate;
    let details: ExtractedJobDetails | null = candidate.extractedDetails ?? null;

    // Skip detail fetch if JSON-LD already supplied a complete description
    const needsDetailFetch =
      (!candidate.description || candidate.completenessStatus !== 'complete') &&
      detailFetchedCount < limits.maxDetailPagesPerScan &&
      !blockedReason;

    if (needsDetailFetch) {
      detailFetchedCount++;
      const detailRes: DetailFetchResult = await fetchAndExtractJobDetail({
        candidateJob: candidate,
        approvedOrigin,
        fetchFn: options.fetchFn,
        maxResponseBytes: limits.maxDetailResponseBytes,
        nowIso: new Date().toISOString(),
        parseDetailHtmlFn: options.offscreenBridge
          ? (input) => options.offscreenBridge!.extractDetailFromHtml(input)
          : undefined,
      });

      if (detailRes.ok) {
        resolvedJob = detailRes.job;
        details = detailRes.details;
      } else {
        failedRequests++;
        if (detailRes.blockedCategory === 'blocked') {
          blockedReason = detailRes.errorMessage;
        }
      }
    }

    if (resolvedJob.description && resolvedJob.description.trim().length >= 40) {
      descriptionsExtracted++;
    } else {
      incompleteDescriptions++;
    }

    // Run Phase 3 deterministic matching when profile exists and description is present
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
      matchedCount++;
    }

    finalJobs.push(resolvedJob);
  }

  const filtered = applyJobFilters(finalJobs, session.filters);
  await options.persistence.upsertJobsBatch(filtered.jobs);

  const nowIso = new Date().toISOString();
  const hasAnyListings = dedupedListings.uniqueJobs.length > 0;
  const zeroDescriptionsFromListings = hasAnyListings && descriptionsExtracted === 0;
  const partialOrBlocked =
    Boolean(blockedReason) || failedRequests > 0 || zeroDescriptionsFromListings;

  const finalState = blockedReason && !hasAnyListings
    ? 'blocked'
    : partialOrBlocked
      ? 'incomplete'
      : 'completed';

  const statusMessage = zeroDescriptionsFromListings
    ? `Discovered ${dedupedListings.uniqueJobs.length} listing URL(s), but descriptions could not be extracted.`
    : blockedReason
      ? `Partial generic scan: ${descriptionsExtracted} description(s) extracted before access stopped (${blockedReason}).`
      : partialOrBlocked
        ? `Generic scan partially completed: ${descriptionsExtracted} extracted, ${failedRequests} failed.`
        : `Generic scan completed (${descriptionsExtracted} descriptions extracted, ${filtered.retainedCount} retained).`;

  const completedSession: ScanSessionRecord = {
    ...session,
    state: finalState,
    discoveryMethod,
    jobsDiscovered: dedupedListings.uniqueJobs.length,
    jobsRetained: filtered.retainedCount,
    duplicateCount: dedupedListings.duplicateCount,
    failedRequestCount: failedRequests,
    listingUrlsDiscovered: dedupedListings.uniqueJobs.length,
    descriptionsExtracted,
    incompleteDescriptions,
    pagesOrSitemapsInspected,
    paginationProgress,
    matchedJobsCount: matchedCount,
    sourcesAttempted: Array.from(new Set([...session.sourcesAttempted, `Generic (${discoveryMethod})`])),
    sourcesCompleted:
      finalState === 'completed'
        ? Array.from(new Set([...session.sourcesCompleted, `Generic (${discoveryMethod})`]))
        : session.sourcesCompleted,
    stopReason: blockedReason ?? (zeroDescriptionsFromListings ? 'No job descriptions could be extracted.' : null),
    completenessStatus:
      finalState === 'completed' ? 'complete' : hasAnyListings ? 'partial' : 'none',
    statusMessage,
    finishedAt: nowIso,
    updatedAt: nowIso,
    lastActivityAt: nowIso,
  };

  await options.persistence.saveSession(completedSession);
  emit(completedSession);
  return completedSession;
}
