import Dexie from 'dexie';
import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DomPageSnapshot } from '../../src/core/crawler/dom/dom-job-discovery';
import type { PaginationAdvanceOutcome } from '../../src/core/crawler/dom/pagination-driver';
import { fetchAndExtractJobDetail } from '../../src/core/crawler/generic/detail-fetcher';
import { runGenericPortalScan } from '../../src/core/crawler/generic/generic-discovery';
import { normalizeDiscoveredJob } from '../../src/core/crawler/normalization/normalize-job';
import { PerOriginRateLimiter } from '../../src/core/crawler/safety/rate-limiter';
import type { DomJobCandidate, PaginationDetection } from '../../src/core/crawler/types/generic';
import type { ScanSessionRecord } from '../../src/core/crawler/types/scan';
import { DEFAULT_SCAN_FILTERS } from '../../src/core/crawler/types/scan';
import { buildJuniorCandidateBundle } from '../fixtures/matching-fixtures';
import {
  claimCrawlTasksBatch,
  completeLeasedTask,
  enqueueCrawlTasks,
  getQueueCountsForScan,
  reclaimExpiredLeases,
  recordRejectionSample,
} from '../../src/storage/crawl-queue-repository';
import { JobMatchDatabase } from '../../src/storage/database';
import {
  deleteDiscoveredJobsByIds,
  loadJobsForScan,
  loadScanSession,
  saveScanSession,
  upsertDiscoveredJobsBatch,
} from '../../src/storage/scan-repository';

Dexie.dependencies.indexedDB = indexedDB;
Dexie.dependencies.IDBKeyRange = IDBKeyRange;

const createdDbs: JobMatchDatabase[] = [];

afterEach(async () => {
  while (createdDbs.length > 0) {
    const db = createdDbs.pop();
    if (db) await db.delete();
  }
});

function createTestDb(prefix: string): JobMatchDatabase {
  const db = new JobMatchDatabase(undefined, `${prefix}-${Date.now()}-${Math.random()}`);
  createdDbs.push(db);
  return db;
}

function buildSession(scanId: string, portalUrl = 'https://careers.example.com/jobs'): ScanSessionRecord {
  const now = new Date().toISOString();
  return {
    scanId,
    portalOrigin: new URL(portalUrl).origin,
    portalUrl,
    atsDetection: {
      platform: 'generic',
      confidence: 'low',
      status: 'unsupported',
      evidence: [],
      boardToken: null,
      adapterAvailable: false,
      requiredOrigins: [new URL(portalUrl).origin],
    },
    discoveryMethod: 'dom_listings',
    state: 'idle',
    robotsStatus: 'not_checked',
    filters: DEFAULT_SCAN_FILTERS,
    cursorState: { pageIndex: 0, nextOffset: 0, knownTotal: null, nextPageUrl: null, paginationResumability: 'none' },
    jobsDiscovered: 0,
    jobsRetained: 0,
    duplicateCount: 0,
    failedRequestCount: 0,
    sourcesAttempted: [],
    sourcesCompleted: [],
    statusMessage: 'Idle',
    stopReason: null,
    completenessStatus: 'none',
    startedAt: now,
    updatedAt: now,
    finishedAt: null,
  };
}

function makeCandidate(index: number, origin = 'https://careers.example.com'): DomJobCandidate {
  const url = `${origin}/jobs/${index}`;
  return {
    title: `Senior TypeScript Engineer ${index}`,
    url,
    canonicalUrl: url,
    urlKind: 'job_detail',
    locationHint: 'Bengaluru, India',
    companyHint: 'Example Corp',
    descriptionHint: `Build scalable TypeScript & React services for role #${index}.`,
    skillsHint: [],
    confidence: 0.9,
    evidence: ['dom_card'],
    cardKey: `job-${index}`,
  };
}

function makeSnapshot(pageUrl: string, candidates: DomJobCandidate[]): DomPageSnapshot {
  return {
    pageUrl,
    canonicalPageUrl: pageUrl,
    pageTitle: 'Example Careers',
    candidates,
    jsonLdScripts: [],
    lowConfidenceCount: 0,
    blockedByWall: null,
    diagnostics: {
      readyState: 'complete',
      pageUrl,
      snapshotTimestamp: new Date().toISOString(),
      visibleCardCandidates: candidates.length,
      selectorMatches: candidates.length,
      acceptedCount: candidates.length,
      rejectedByReason: {},
      paginationControlCount: 1,
      pagesActuallyInspected: 1,
      domChangesObserved: 0,
      waitCyclesMs: 0,
      pageAppearsLoading: false,
      pageAppearsEmpty: candidates.length === 0,
    },
  };
}

function makeListingHtml(origin: string, startIdx: number, count: number, nextUrl: string | null): string {
  const cards = Array.from({ length: count }, (_, offset) => {
    const idx = startIdx + offset;
    return `
      <article class="job-card">
        <h2><a href="${origin}/jobs/${idx}">Senior TypeScript Engineer ${idx}</a></h2>
        <span class="company">Example Corp</span>
        <span class="location">Bengaluru, India</span>
      </article>`;
  }).join('\n');
  const nextLink = nextUrl ? `<a rel="next" href="${nextUrl}">Next</a>` : '';
  return `<!doctype html><html><body><main>${cards}</main>${nextLink}</body></html>`;
}

function makeNoopAdvance(): {
  snapshot: DomPageSnapshot;
  pagination: PaginationDetection;
  outcome: PaginationAdvanceOutcome;
} {
  return {
    snapshot: makeSnapshot('https://careers.example.com/jobs', []),
    pagination: { kind: 'none', label: null, nextPageUrl: null, confidence: 0, evidence: [] },
    outcome: {
      action: 'none',
      nextPageUrl: null,
      newCandidateCount: 0,
      controlUsed: null,
      stopReason: null,
    },
  };
}

function makeDetailHtml(idx: number): string {
  return `<!doctype html><html><head><title>Senior TypeScript Engineer ${idx}</title></head><body>
    <main>
      <h1>Senior TypeScript Engineer ${idx}</h1>
      <div>Example Corp - Bengaluru, India</div>
      <section>
        <h2>Responsibilities</h2>
        <ul>
          <li>Design and ship TypeScript and React applications.</li>
          <li>Collaborate across distributed engineering teams.</li>
        </ul>
        <h2>Requirements</h2>
        <ul>
          <li>3+ years of TypeScript, Node.js, and React experience.</li>
          <li>Experience with IndexedDB and automated testing.</li>
        </ul>
      </section>
    </main>
  </body></html>`;
}

const TEST_PROFILE = buildJuniorCandidateBundle();

function buildQueuePersistence(db: JobMatchDatabase) {
  return {
    saveSession: (s: ScanSessionRecord) => saveScanSession(s, db),
    loadSession: (id: string) => loadScanSession(id, db),
    upsertJobsBatch: (jobs: Parameters<typeof upsertDiscoveredJobsBatch>[0]) =>
      upsertDiscoveredJobsBatch(jobs, db),
    loadJobsForScan: (id: string) => loadJobsForScan(id, db),
    deleteJobsByIds: (ids: readonly string[]) => deleteDiscoveredJobsByIds([...ids], db),
    queueDeps: {
      enqueueTasks: (tasks: Parameters<typeof enqueueCrawlTasks>[0]) => enqueueCrawlTasks(tasks, db),
      claimBatch: (opts: Parameters<typeof claimCrawlTasksBatch>[0]) => claimCrawlTasksBatch(opts, db),
      completeTask: (opts: Parameters<typeof completeLeasedTask>[0]) => completeLeasedTask(opts, db),
      getQueueCounts: (scanId: string) => getQueueCountsForScan(scanId, db),
      recordRejectionSample: (sample: Parameters<typeof recordRejectionSample>[0]) =>
        recordRejectionSample(sample, db),
    },
  };
}

describe('Phase 10.10A: Generic Portal Progressive Discovery & Processing', () => {
  it('1. Persists first-page stubs and enqueues detail tasks immediately before Page 2 and checkpoint save', async () => {
    const db = createTestDb('p10-10a-immediate');
    const session = buildSession('scan-immediate');
    await saveScanSession(session, db);

    const events: string[] = [];
    const basePersistence = buildQueuePersistence(db);

    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /\n', { status: 200 });
      if (url.includes('page=2')) {
        events.push('fetch_page_2');
        return new Response(makeListingHtml(session.portalOrigin, 6, 5, null), {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      const match = url.match(/\/jobs\/(\d+)/);
      if (match) {
        events.push(`detail_${match[1]}`);
        return new Response(makeDetailHtml(Number(match[1])), {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      return new Response('', { status: 404 });
    });

    const page1Candidates = Array.from({ length: 5 }, (_, i) => makeCandidate(i + 1));

    const completed = await runGenericPortalScan({
      initialSession: session,
      fetchFn,
      candidateProfile: TEST_PROFILE,
      tabDomBridge: {
        extractCurrentPage: async () => {
          events.push('extract_page_1');
          return {
            snapshot: makeSnapshot(session.portalUrl, page1Candidates),
            pagination: {
              kind: 'rel_next',
              label: 'Next',
              nextPageUrl: `${session.portalOrigin}/jobs?page=2`,
              confidence: 1,
              evidence: ['rel=next'],
            },
          };
        },
        advancePagination: async () => makeNoopAdvance(),
      },
      persistence: {
        ...basePersistence,
        upsertJobsBatch: async (jobs) => {
          events.push(`upsert:${jobs.length}`);
          return basePersistence.upsertJobsBatch(jobs);
        },
        saveSession: async (s) => {
          if (s.cursorState.nextPageUrl) {
            events.push(`checkpoint:${s.cursorState.nextPageUrl}`);
          }
          return basePersistence.saveSession(s);
        },
        queueDeps: {
          ...basePersistence.queueDeps,
          enqueueTasks: async (tasks) => {
            events.push(`enqueue:${tasks.length}`);
            return basePersistence.queueDeps.enqueueTasks(tasks);
          },
        },
      },
    });

    expect(completed.stopReason).toBeNull();
    expect(completed.state).toBe('completed');
    expect(completed.jobsDiscovered).toBe(10);
    expect(completed.descriptionsExtracted).toBe(10);

    const firstUpsertIdx = events.indexOf('upsert:5');
    const firstEnqueueIdx = events.indexOf('enqueue:5');
    const page2FetchIdx = events.indexOf('fetch_page_2');
    expect(firstUpsertIdx).toBeGreaterThan(-1);
    expect(firstEnqueueIdx).toBeGreaterThan(firstUpsertIdx);
    expect(page2FetchIdx).toBeGreaterThan(firstEnqueueIdx);
  }, 15_000);

  it('2. Triggers detail extraction & Phase 10.9A evaluation at ~30 unique jobs BEFORE remaining pagination finishes (and does not cap at 30)', async () => {
    const db = createTestDb('p10-10a-threshold30');
    const session = buildSession('scan-threshold-30');
    await saveScanSession(session, db);

    const events: string[] = [];

    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /\n', { status: 200 });
      if (url.includes('page=2')) {
        events.push('discover_page_2');
        return new Response(
          makeListingHtml(session.portalOrigin, 11, 10, `${session.portalOrigin}/jobs?page=3`),
          { status: 200, headers: { 'content-type': 'text/html' } },
        );
      }
      if (url.includes('page=3')) {
        events.push('discover_page_3');
        return new Response(
          makeListingHtml(session.portalOrigin, 21, 10, `${session.portalOrigin}/jobs?page=4`),
          { status: 200, headers: { 'content-type': 'text/html' } },
        );
      }
      if (url.includes('page=4')) {
        events.push('discover_page_4');
        return new Response(makeListingHtml(session.portalOrigin, 31, 10, null), {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      const match = url.match(/\/jobs\/(\d+)/);
      if (match) {
        events.push(`detail_fetch_${match[1]}`);
        return new Response(makeDetailHtml(Number(match[1])), {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      return new Response('', { status: 404 });
    });

    const page1Candidates = Array.from({ length: 10 }, (_, i) => makeCandidate(i + 1));

    const completed = await runGenericPortalScan({
      initialSession: session,
      fetchFn,
      candidateProfile: TEST_PROFILE,
      limits: {
        initialDetailBatchSize: 30,
        consumerSliceSize: 10,
      },
      tabDomBridge: {
        extractCurrentPage: async () => {
          events.push('discover_page_1');
          return {
            snapshot: makeSnapshot(session.portalUrl, page1Candidates),
            pagination: {
              kind: 'rel_next',
              label: 'Next',
              nextPageUrl: `${session.portalOrigin}/jobs?page=2`,
              confidence: 1,
              evidence: ['rel=next'],
            },
          };
        },
        advancePagination: async () => makeNoopAdvance(),
      },
      persistence: buildQueuePersistence(db),
    });

    expect(completed.stopReason).toBeNull();
    expect(completed.state).toBe('completed');
    expect(completed.jobsDiscovered).toBe(40);
    expect(completed.descriptionsExtracted).toBe(40);
    expect(completed.matchedJobsCount).toBe(40);

    const page1Idx = events.indexOf('discover_page_1');
    const page2Idx = events.indexOf('discover_page_2');
    const firstDetailIdx = events.findIndex((e) => e.startsWith('detail_fetch_'));
    expect(page1Idx).toBeGreaterThan(-1);
    expect(firstDetailIdx).toBeGreaterThan(page1Idx);
    expect(firstDetailIdx).toBeLessThan(page2Idx);
  }, 45_000);

  it('3. Preserves progressive stubs and extracted details on interactive load_more cancellation', async () => {
    const db = createTestDb('p10-10a-loadmore-cancel');
    const session = buildSession('scan-loadmore-cancel');
    await saveScanSession(session, db);

    let advCalls = 0;
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /\n', { status: 200 });
      const match = url.match(/\/jobs\/(\d+)/);
      if (match) {
        return new Response(makeDetailHtml(Number(match[1])), {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      return new Response('', { status: 404 });
    });

    const initialCandidates = Array.from({ length: 15 }, (_, i) => makeCandidate(i + 1));
    const step1Candidates = Array.from({ length: 15 }, (_, i) => makeCandidate(i + 16));

    const result = await runGenericPortalScan({
      initialSession: session,
      fetchFn,
      candidateProfile: TEST_PROFILE,
      limits: {
        initialDetailBatchSize: 30,
        consumerSliceSize: 10,
      },
      tabDomBridge: {
        extractCurrentPage: async () => ({
          snapshot: makeSnapshot(session.portalUrl, initialCandidates),
          pagination: {
            kind: 'load_more',
            label: 'Load More',
            nextPageUrl: null,
            confidence: 0.9,
            evidence: ['button'],
          },
        }),
        advancePagination: async () => {
          advCalls++;
          if (advCalls === 1) {
            return {
              snapshot: makeSnapshot(session.portalUrl, step1Candidates),
              pagination: {
                kind: 'load_more',
                label: 'Load More',
                nextPageUrl: null,
                confidence: 0.9,
                evidence: ['button'],
              },
              outcome: {
                action: 'dom_updated',
                nextPageUrl: null,
                newCandidateCount: step1Candidates.length,
                controlUsed: 'Load More',
                stopReason: null,
              },
            };
          }
          // Simulate user clicking Cancel while step 2 is about to run
          const current = await loadScanSession(session.scanId, db);
          if (current) {
            await saveScanSession({ ...current, state: 'cancelled' }, db);
          }
          return {
            snapshot: makeSnapshot(session.portalUrl, []),
            pagination: { kind: 'none', label: null, nextPageUrl: null, confidence: 0, evidence: [] },
            outcome: {
              action: 'no_new_results',
              nextPageUrl: null,
              newCandidateCount: 0,
              controlUsed: null,
              stopReason: null,
            },
          };
        },
      },
      persistence: buildQueuePersistence(db),
    });

    expect(result.state).toBe('cancelled');
    const persistedJobs = await loadJobsForScan(session.scanId, db);
    expect(persistedJobs.length).toBe(30);
    const completedDetails = persistedJobs.filter((j) => j.descriptionCompleteness === 'complete');
    expect(completedDetails.length).toBeGreaterThanOrEqual(10);
  }, 30_000);

  it('4. Applies backpressure when pending detail queue hits high watermark before continuing pagination', async () => {
    const db = createTestDb('p10-10a-backpressure');
    const session = buildSession('scan-backpressure');
    await saveScanSession(session, db);

    const events: string[] = [];
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /\n', { status: 200 });
      if (url.includes('page=2')) {
        events.push('discover_page_2');
        return new Response(makeListingHtml(session.portalOrigin, 26, 2, null), {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      const match = url.match(/\/jobs\/(\d+)/);
      if (match) {
        events.push(`detail_${match[1]}`);
        return new Response(makeDetailHtml(Number(match[1])), {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      return new Response('', { status: 404 });
    });

    const page1Candidates = Array.from({ length: 25 }, (_, i) => makeCandidate(i + 1));

    const completed = await runGenericPortalScan({
      initialSession: session,
      fetchFn,
      limits: {
        initialDetailBatchSize: 30,
        maxPendingDetailBacklog: 20,
        lowPendingDetailWatermark: 5,
        consumerSliceSize: 5,
      },
      tabDomBridge: {
        extractCurrentPage: async () => ({
          snapshot: makeSnapshot(session.portalUrl, page1Candidates),
          pagination: {
            kind: 'rel_next',
            label: 'Next',
            nextPageUrl: `${session.portalOrigin}/jobs?page=2`,
            confidence: 1,
            evidence: ['rel=next'],
          },
        }),
        advancePagination: async () => makeNoopAdvance(),
      },
      persistence: buildQueuePersistence(db),
    });

    expect(completed.stopReason).toBeNull();
    expect(completed.state).toBe('completed');
    expect(completed.jobsDiscovered).toBe(27);
    const page2Idx = events.indexOf('discover_page_2');
    const detailBeforePage2 = events.slice(0, page2Idx).filter((e) => e.startsWith('detail_'));
    // 25 pending >= maxPendingDetailBacklog(20), so consumer must drain down to <= 5 (at least 20 details) before page 2
    expect(detailBeforePage2.length).toBeGreaterThanOrEqual(20);
  }, 30_000);

  it('5. Preserves 650ms minimum per-origin fetch start spacing across interleaved producer-consumer ticks', async () => {
    const db = createTestDb('p10-10a-ratelimit');
    const session = buildSession('scan-ratelimit');
    await saveScanSession(session, db);

    let fakeClockMs = 0;
    const limiter = new PerOriginRateLimiter();

    const detailStartTimestamps: number[] = [];
    const baseFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /\n', { status: 200 });
      const match = url.match(/\/jobs\/(\d+)/);
      if (match) {
        detailStartTimestamps.push(fakeClockMs);
        return new Response(makeDetailHtml(Number(match[1])), {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      return new Response('', { status: 404 });
    });

    const rateLimitedFetch: typeof fetch = (input, init) =>
      limiter.scheduleFetch({
        fetchFn: baseFetch,
        url: String(input),
        init,
        minDelayMs: 650,
        nowFn: () => fakeClockMs,
        sleepFn: async (ms) => {
          fakeClockMs += ms;
        },
      });

    const candidates = Array.from({ length: 4 }, (_, i) => makeCandidate(i + 1));

    const completed = await runGenericPortalScan({
      initialSession: session,
      fetchFn: rateLimitedFetch,
      tabDomBridge: {
        extractCurrentPage: async () => ({
          snapshot: makeSnapshot(session.portalUrl, candidates),
          pagination: { kind: 'none', label: null, nextPageUrl: null, confidence: 0, evidence: [] },
        }),
        advancePagination: async () => makeNoopAdvance(),
      },
      persistence: buildQueuePersistence(db),
    });

    expect(completed.stopReason).toBeNull();
    expect(completed.state).toBe('completed');
    expect(detailStartTimestamps).toHaveLength(4);
    for (let i = 1; i < detailStartTimestamps.length; i++) {
      expect(detailStartTimestamps[i]! - detailStartTimestamps[i - 1]!).toBeGreaterThanOrEqual(650);
    }
  }, 15_000);

  it('6. On interactive infinite_scroll, persists and extracts first unique candidate BEFORE second discovery step, interleaves consumer ticks, and preserves state on cancel', async () => {
    const db = createTestDb('p10-10a-infscroll-immediate');
    const session = buildSession('scan-infscroll-immediate');
    await saveScanSession(session, db);

    const events: string[] = [];
    const basePersistence = buildQueuePersistence(db);
    let advCalls = 0;

    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /\n', { status: 200 });
      const match = url.match(/\/jobs\/(\d+)/);
      if (match) {
        events.push(`detail_fetch_${match[1]}`);
        return new Response(makeDetailHtml(Number(match[1])), {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      return new Response('', { status: 404 });
    });

    const initialCandidate = [makeCandidate(1)];
    const step1Candidates = [makeCandidate(2), makeCandidate(3)];
    const step2Candidates = [makeCandidate(4), makeCandidate(5)];

    const result = await runGenericPortalScan({
      initialSession: session,
      fetchFn,
      candidateProfile: TEST_PROFILE,
      limits: {
        initialDetailBatchSize: 30,
        consumerSliceSize: 10,
      },
      tabDomBridge: {
        extractCurrentPage: async () => {
          events.push('discover_initial');
          return {
            snapshot: makeSnapshot(session.portalUrl, initialCandidate),
            pagination: {
              kind: 'infinite_scroll',
              label: 'Infinite Scroll',
              nextPageUrl: null,
              confidence: 0.9,
              evidence: ['scroll'],
            },
          };
        },
        advancePagination: async () => {
          advCalls++;
          if (advCalls === 1) {
            events.push('advance_step_1');
            return {
              snapshot: makeSnapshot(session.portalUrl, step1Candidates),
              pagination: {
                kind: 'infinite_scroll',
                label: 'Infinite Scroll',
                nextPageUrl: null,
                confidence: 0.9,
                evidence: ['scroll'],
              },
              outcome: {
                action: 'dom_updated',
                nextPageUrl: null,
                newCandidateCount: step1Candidates.length,
                controlUsed: 'infinite_scroll',
                stopReason: null,
              },
            };
          }
          events.push('advance_step_2_cancel');
          const current = await loadScanSession(session.scanId, db);
          if (current) {
            await saveScanSession({ ...current, state: 'cancelled' }, db);
          }
          return {
            snapshot: makeSnapshot(session.portalUrl, step2Candidates),
            pagination: {
              kind: 'infinite_scroll',
              label: 'Infinite Scroll',
              nextPageUrl: null,
              confidence: 0.9,
              evidence: ['scroll'],
            },
            outcome: {
              action: 'dom_updated',
              nextPageUrl: null,
              newCandidateCount: step2Candidates.length,
              controlUsed: 'infinite_scroll',
              stopReason: null,
            },
          };
        },
      },
      persistence: {
        ...basePersistence,
        upsertJobsBatch: async (jobs) => {
          events.push(`upsert:${jobs.length}`);
          return basePersistence.upsertJobsBatch(jobs);
        },
        queueDeps: {
          ...basePersistence.queueDeps,
          enqueueTasks: async (tasks) => {
            events.push(`enqueue:${tasks.length}`);
            return basePersistence.queueDeps.enqueueTasks(tasks);
          },
        },
      },
    });

    expect(result.state).toBe('cancelled');

    const initIdx = events.indexOf('discover_initial');
    const upsert1Idx = events.indexOf('upsert:1');
    const enqueue1Idx = events.indexOf('enqueue:1');
    const detail1Idx = events.indexOf('detail_fetch_1');
    const step1Idx = events.indexOf('advance_step_1');
    const detail2Idx = events.indexOf('detail_fetch_2');
    const step2Idx = events.indexOf('advance_step_2_cancel');

    // First candidate persisted, queued, and detail-fetched BEFORE step 1 runs (30 is not a gate)
    expect(initIdx).toBeGreaterThan(-1);
    expect(upsert1Idx).toBeGreaterThan(initIdx);
    expect(enqueue1Idx).toBeGreaterThan(upsert1Idx);
    expect(detail1Idx).toBeGreaterThan(enqueue1Idx);
    expect(detail1Idx).toBeLessThan(step1Idx);

    // Consumer interleaves step 1 candidates BEFORE step 2 runs
    expect(detail2Idx).toBeGreaterThan(step1Idx);
    expect(detail2Idx).toBeLessThan(step2Idx);

    // Cancellation preserves all persisted candidates and queue state
    const persistedJobs = await loadJobsForScan(session.scanId, db);
    expect(persistedJobs.length).toBe(5);
    const queueCounts = await getQueueCountsForScan(session.scanId, db);
    expect(queueCounts.pendingDetailCount).toBe(2);
  }, 15_000);

  it('7. When completeTask returns committed: false (stale/expired lease), does not update counters, persist detail, or overwrite newer worker task state', async () => {
    const db = createTestDb('p10-10a-stale-commit');
    const session = buildSession('scan-stale-commit');
    await saveScanSession(session, db);

    const basePersistence = buildQueuePersistence(db);
    let detailUpsertCalls = 0;
    let deleteCalls = 0;

    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /\n', { status: 200 });
      if (url.includes('/jobs/1')) {
        // Simulate another worker reclaiming the lease & advancing leaseEpoch while fetch was in flight
        const tasks = (await db.crawlQueue.toArray()).filter((t) => t.scanId === session.scanId);
        for (const t of tasks) {
          await db.crawlQueue.put({
            ...t,
            status: 'leased',
            leaseOwner: 'newer_worker',
            leaseEpoch: t.leaseEpoch + 1,
            leaseExpiresAt: Date.now() + 45_000,
          });
        }
        return new Response(makeDetailHtml(1), {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      return new Response('', { status: 404 });
    });

    const completed = await runGenericPortalScan({
      initialSession: session,
      fetchFn,
      candidateProfile: TEST_PROFILE,
      tabDomBridge: {
        extractCurrentPage: async () => ({
          snapshot: makeSnapshot(session.portalUrl, [makeCandidate(1)]),
          pagination: { kind: 'none', label: null, nextPageUrl: null, confidence: 0, evidence: [] },
        }),
        advancePagination: async () => makeNoopAdvance(),
      },
      persistence: {
        ...basePersistence,
        upsertJobsBatch: async (jobs) => {
          if (jobs.some((j) => j.completenessStatus === 'complete')) {
            detailUpsertCalls++;
          }
          return basePersistence.upsertJobsBatch(jobs);
        },
        deleteJobsByIds: async (ids) => {
          deleteCalls++;
          return basePersistence.deleteJobsByIds(ids);
        },
        queueDeps: {
          ...basePersistence.queueDeps,
          completeTask: async (opts) => {
            const res = await basePersistence.queueDeps.completeTask(opts);
            expect(res.committed).toBe(false);
            expect(res.reason).toBe('stale_or_expired_lease');
            return res;
          },
        },
      },
    });

    expect(detailUpsertCalls).toBe(0);
    expect(deleteCalls).toBe(0);
    expect(completed.descriptionsExtracted).toBe(0);
    expect(completed.failedRequestCount).toBe(0);
    expect(completed.matchedJobsCount).toBe(0);

    // Stale worker did NOT write extracted description into discoveredJobs
    const persistedJobs = await loadJobsForScan(session.scanId, db);
    expect(persistedJobs.every((j) => j.completenessStatus !== 'complete')).toBe(true);

    // Newer worker's task lease in IndexedDB remains intact
    const queueTasks = (await db.crawlQueue.toArray()).filter((t) => t.scanId === session.scanId);
    expect(queueTasks).toHaveLength(1);
    expect(queueTasks[0]?.status).toBe('leased');
    expect(queueTasks[0]?.leaseOwner).toBe('newer_worker');
    expect(queueTasks[0]?.leaseEpoch).toBe(2);
  }, 15_000);

  it('8. Aborts a hanging detail request via bounded timeoutMs so a single task cannot exceed the 45s lease', async () => {
    const hangingFetch: typeof fetch = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (signal?.aborted) {
          const err = new Error('Aborted');
          err.name = 'AbortError';
          reject(err);
          return;
        }
        signal?.addEventListener(
          'abort',
          () => {
            const err = new Error('Aborted by timeout');
            err.name = 'AbortError';
            reject(err);
          },
          { once: true },
        );
      });

    const res = await fetchAndExtractJobDetail({
      candidateJob: normalizeDiscoveredJob({
        scanId: 'scan-hang',
        companyName: 'Example Corp',
        title: 'Senior Engineer',
        originalUrl: 'https://careers.example.com/jobs/999',
        location: null,
        employmentType: null,
        department: null,
        descriptionHtmlOrText: null,
        publishedAt: null,
        sourceAts: 'generic',
        sourceRecordId: null,
        sourceMetadata: {},
        nowIso: new Date().toISOString(),
      }),
      approvedOrigin: 'https://careers.example.com',
      fetchFn: hangingFetch,
      timeoutMs: 80,
      nowIso: new Date().toISOString(),
    });

    expect(res.ok).toBe(false);
    expect(res.detailOutcome).toBe('temporarily_failed');
    expect(res.errorCode).toBe('network_timeout');
  }, 5_000);

  it('9. Atomic queue completion + job persistence prevents lost results on SW interruption and deduplicates on resume', async () => {
    const db = createTestDb('p10-10a-atomic-recovery');
    const session = buildSession('scan-atomic-recovery');
    await saveScanSession(session, db);

    const basePersistence = buildQueuePersistence(db);
    let failOnJob2 = true;

    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /\n', { status: 200 });
      if (url.includes('/jobs/1')) {
        return new Response(makeDetailHtml(1), {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      if (url.includes('/jobs/2')) {
        if (failOnJob2) {
          // Simulate SW termination while job 2 task is leased (before completion)
          throw new Error('Simulated SW termination');
        }
        return new Response(makeDetailHtml(2), {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      return new Response('', { status: 404 });
    });

    // Run 1: Job 1 completes atomically; Job 2 fails/interrupts
    const run1 = await runGenericPortalScan({
      initialSession: session,
      fetchFn,
      candidateProfile: TEST_PROFILE,
      tabDomBridge: {
        extractCurrentPage: async () => ({
          snapshot: makeSnapshot(session.portalUrl, [makeCandidate(1), makeCandidate(2)]),
          pagination: { kind: 'none', label: null, nextPageUrl: null, confidence: 0, evidence: [] },
        }),
        advancePagination: async () => makeNoopAdvance(),
      },
      persistence: basePersistence,
    });

    expect(run1.descriptionsExtracted).toBe(1);
    const afterRun1Jobs = await loadJobsForScan(session.scanId, db);
    expect(afterRun1Jobs).toHaveLength(2);
    const job1AfterRun1 = afterRun1Jobs.find((j) => j.canonicalUrl.endsWith('/jobs/1'));
    expect(job1AfterRun1?.completenessStatus).toBe('complete');

    // Simulate task 2 being left in 'leased' with expired lease after SW crash and reclaimed
    const tasksBeforeReclaim = (await db.crawlQueue.toArray()).filter((t) => t.scanId === session.scanId);
    const task2 = tasksBeforeReclaim.find((t) => t.canonicalUrl.endsWith('/jobs/2'))!;
    await db.crawlQueue.put({
      ...task2,
      status: 'leased',
      leaseOwner: 'crashed_worker',
      leaseExpiresAt: Date.now() - 1000,
    });
    const reclaimedCount = await reclaimExpiredLeases(session.scanId, Date.now(), db);
    expect(reclaimedCount).toBe(1);

    // Run 2 (resume): Job 2 now succeeds, Job 1 is not duplicated or re-fetched
    failOnJob2 = false;
    const resumedSession = (await loadScanSession(session.scanId, db)) ?? run1;
    const run2 = await runGenericPortalScan({
      initialSession: { ...resumedSession, state: 'enumerating', failedRequestCount: 0 },
      fetchFn,
      candidateProfile: TEST_PROFILE,
      tabDomBridge: {
        extractCurrentPage: async () => ({
          snapshot: makeSnapshot(session.portalUrl, [makeCandidate(1), makeCandidate(2)]),
          pagination: { kind: 'none', label: null, nextPageUrl: null, confidence: 0, evidence: [] },
        }),
        advancePagination: async () => makeNoopAdvance(),
      },
      persistence: basePersistence,
    });

    expect(run2.state).toBe('completed');
    const finalJobs = await loadJobsForScan(session.scanId, db);
    expect(finalJobs).toHaveLength(2);
    expect(finalJobs.every((j) => j.completenessStatus === 'complete')).toBe(true);
    const counts = await getQueueCountsForScan(session.scanId, db);
    expect(counts.remainingQueueCount).toBe(0);
  }, 15_000);

  it('10. completeLeasedTask commits discoveredJobs and crawlQueue atomically and rejects stale lease writes', async () => {
    const db = createTestDb('p10-10a-tx-atomicity');
    const session = buildSession('scan-tx-atomicity');
    await saveScanSession(session, db);

    const stub = normalizeDiscoveredJob({
      scanId: session.scanId,
      companyName: 'Example Corp',
      title: 'Staff Engineer',
      originalUrl: 'https://careers.example.com/jobs/77',
      location: 'Remote',
      employmentType: 'full_time',
      department: null,
      descriptionHtmlOrText: null,
      publishedAt: null,
      sourceAts: 'generic',
      sourceRecordId: null,
      sourceMetadata: {},
      nowIso: new Date().toISOString(),
    });
    await upsertDiscoveredJobsBatch([stub], db);

    await enqueueCrawlTasks(
      [
        {
          scanId: session.scanId,
          kind: 'detail',
          sourceChannel: 'dom_listing',
          targetUrl: stub.originalUrl,
          canonicalUrl: stub.canonicalUrl,
          jobId: stub.id,
        },
      ],
      db,
    );

    const [leased] = await claimCrawlTasksBatch(
      { scanId: session.scanId, kind: 'detail', limit: 1, leaseOwner: 'worker_a' },
      db,
    );
    expect(leased).toBeDefined();

    const enriched = {
      ...stub,
      description: 'Full description with requirements and responsibilities.',
      completenessStatus: 'complete' as const,
      descriptionCompleteness: 'complete' as const,
    };

    // Stale epoch must fail without mutating discoveredJobs
    const staleRes = await completeLeasedTask(
      {
        taskId: leased!.taskId,
        leaseOwner: 'worker_a',
        leaseEpoch: leased!.leaseEpoch - 1,
        outcome: 'completed',
        persistJobs: [enriched],
      },
      db,
    );
    expect(staleRes.committed).toBe(false);
    const jobsAfterStale = await loadJobsForScan(session.scanId, db);
    expect(jobsAfterStale[0]?.completenessStatus).toBe('partial');

    // Valid lease commits both crawlQueue and discoveredJobs atomically
    const validRes = await completeLeasedTask(
      {
        taskId: leased!.taskId,
        leaseOwner: 'worker_a',
        leaseEpoch: leased!.leaseEpoch,
        outcome: 'completed',
        persistJobs: [enriched],
      },
      db,
    );
    expect(validRes.committed).toBe(true);
    expect(validRes.task?.status).toBe('completed');
    const jobsAfterValid = await loadJobsForScan(session.scanId, db);
    expect(jobsAfterValid[0]?.completenessStatus).toBe('complete');
  });

  it('11. Reconstructs descriptionsExtracted, matchedJobsCount, and failedRequestCount from durable data if SW crashes before saveSession', async () => {
    const db = createTestDb('p10-10a-counter-recovery');
    const session = buildSession('scan-counter-recovery');
    await saveScanSession(session, db);

    const basePersistence = buildQueuePersistence(db);
    let pauseAfterJob2 = true;

    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /\n', { status: 200 });
      if (url.includes('/jobs/1')) {
        return new Response(makeDetailHtml(1), {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      if (url.includes('/jobs/2')) {
        return new Response('Not found', { status: 404 });
      }
      if (url.includes('/jobs/3')) {
        return new Response(makeDetailHtml(3), {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      return new Response('', { status: 404 });
    });

    const cand1 = makeCandidate(1);
    const cand2 = { ...makeCandidate(2), descriptionHint: undefined };
    const cand3 = makeCandidate(3);

    // Run 1: Job 1 completes + matches, Job 2 fails 404, then simulate SW crash before saveSession writes counters
    let completedCountRun1 = 0;
    await runGenericPortalScan({
      initialSession: session,
      fetchFn,
      candidateProfile: TEST_PROFILE,
      tabDomBridge: {
        extractCurrentPage: async () => ({
          snapshot: makeSnapshot(session.portalUrl, [cand1, cand2, cand3]),
          pagination: { kind: 'none', label: null, nextPageUrl: null, confidence: 0, evidence: [] },
        }),
        advancePagination: async () => makeNoopAdvance(),
      },
      persistence: {
        ...basePersistence,
        queueDeps: {
          ...basePersistence.queueDeps,
          completeTask: async (opts) => {
            const res = await basePersistence.queueDeps.completeTask(opts);
            completedCountRun1++;
            if (pauseAfterJob2 && completedCountRun1 === 2) {
              await saveScanSession({ ...session, state: 'paused' }, db);
            }
            return res;
          },
        },
      },
    });

    // Simulate SW crash before saveSession wrote the updated counters for Jobs 1 & 2
    const afterRun1 = await loadScanSession(session.scanId, db);
    await saveScanSession(
      {
        ...afterRun1!,
        descriptionsExtracted: 0,
        matchedJobsCount: 0,
        failedRequestCount: 0,
      },
      db,
    );

    // Confirm durable state has Job 1 (complete + matched) and Job 2 (failed 404), while session has stale 0 counters
    const staleSession = await loadScanSession(session.scanId, db);
    expect(staleSession?.descriptionsExtracted).toBe(0);
    expect(staleSession?.matchedJobsCount).toBe(0);
    expect(staleSession?.failedRequestCount).toBe(0);

    // Run 2: Resume from stale session; Job 3 runs, Jobs 1 & 2 are hydrated from durable discoveredJobs without double-counting
    pauseAfterJob2 = false;
    const resumed = await runGenericPortalScan({
      initialSession: { ...staleSession!, state: 'enumerating' },
      fetchFn,
      candidateProfile: TEST_PROFILE,
      tabDomBridge: {
        extractCurrentPage: async () => ({
          snapshot: makeSnapshot(session.portalUrl, [cand1, cand2, cand3]),
          pagination: { kind: 'none', label: null, nextPageUrl: null, confidence: 0, evidence: [] },
        }),
        advancePagination: async () => makeNoopAdvance(),
      },
      persistence: basePersistence,
    });

    expect(resumed.descriptionsExtracted).toBe(2);
    expect(resumed.matchedJobsCount).toBe(2);
    expect(resumed.failedRequestCount).toBe(1);
    expect(resumed.jobsDiscovered).toBe(3);
  }, 15_000);
});
