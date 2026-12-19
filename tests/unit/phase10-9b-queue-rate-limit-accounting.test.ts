import { describe, expect, it } from 'vitest';
import { fetchAndExtractJobDetail } from '../../src/core/crawler/generic/detail-fetcher';
import { runGenericPortalScan } from '../../src/core/crawler/generic/generic-discovery';
import { normalizeDiscoveredJob } from '../../src/core/crawler/normalization/normalize-job';
import {
  fetchWithRateLimit,
  PerOriginRateLimiter,
  RateLimitQueueFullError,
} from '../../src/core/crawler/safety/rate-limiter';
import { DEFAULT_SCAN_FILTERS, type ScanSessionRecord } from '../../src/core/crawler/types/scan';
import {
  buildDeterministicTaskId,
  claimCrawlTaskById,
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

function makeCandidate(url: string, title: string = 'Software Engineer') {
  return normalizeDiscoveredJob({
    scanId: 'scan-10-9b',
    companyName: 'Example Co',
    title,
    originalUrl: url,
    location: 'Bengaluru, India',
    employmentType: 'full-time',
    department: null,
    descriptionHtmlOrText: null,
    publishedAt: null,
    sourceAts: 'generic',
    sourceRecordId: null,
    sourceMetadata: { discovery: 'dom_listing' },
    nowIso: '2026-12-19T12:00:00.000Z',
  });
}

describe('Phase 10.9B: Queue Correctness, Per-Origin Rate Limiting & Canonical Accounting', () => {
  it('enforces >= 650ms actual fetchFn start spacing under delayed wake-up, overlapping network I/O, errors, aborts, and multi-origin concurrency', async () => {
    const limiter = new PerOriginRateLimiter();
    let clockMs = 0;
    const nowFn = () => clockMs;
    const sleepFn = async (ms: number) => {
      clockMs += ms;
    };

    const fetchStarts: Array<{ url: string; t: number }> = [];
    const fetchFn = async (url: RequestInfo | URL) => {
      const s = String(url);
      fetchStarts.push({ url: s, t: clockMs });
      if (s.includes('/sync-throw')) {
        throw new Error('sync boom');
      }
      if (s.includes('/async-reject')) {
        return Promise.reject(new Error('async boom'));
      }
      return new Response('ok', { status: 200 });
    };

    // Caller A starts at t=1000 (simulating delayed wake-up before fetch); B must wait until >= 1650
    clockMs = 1000;
    await Promise.all([
      limiter.scheduleFetch({
        fetchFn,
        url: 'https://portal-a.example.com/job/1',
        minDelayMs: 650,
        nowFn,
        sleepFn,
      }),
      limiter.scheduleFetch({
        fetchFn,
        url: 'https://portal-a.example.com/job/2',
        minDelayMs: 650,
        nowFn,
        sleepFn,
      }),
      // Independent origin runs immediately without waiting for portal-a
      limiter.scheduleFetch({
        fetchFn,
        url: 'https://portal-b.example.com/job/1',
        minDelayMs: 650,
        nowFn,
        sleepFn,
      }),
    ]);

    const portalAStarts = fetchStarts.filter((x) => x.url.includes('portal-a'));
    const portalBStarts = fetchStarts.filter((x) => x.url.includes('portal-b'));
    expect(portalAStarts[1]!.t - portalAStarts[0]!.t).toBeGreaterThanOrEqual(650);
    expect(portalBStarts[0]!.t).toBe(1000);

    // Sync throw + async rejection + abort never poison subsequent callers
    const ac = new AbortController();
    ac.abort();
    await expect(
      limiter.scheduleFetch({
        fetchFn,
        url: 'https://portal-a.example.com/sync-throw',
        minDelayMs: 650,
        nowFn,
        sleepFn,
      }),
    ).rejects.toThrow('sync boom');
    await expect(
      limiter.scheduleFetch({
        fetchFn,
        url: 'https://portal-a.example.com/async-reject',
        minDelayMs: 650,
        nowFn,
        sleepFn,
      }),
    ).rejects.toThrow('async boom');
    await expect(
      limiter.scheduleFetch({
        fetchFn,
        url: 'https://portal-a.example.com/aborted',
        minDelayMs: 650,
        signal: ac.signal,
        nowFn,
        sleepFn,
      }),
    ).rejects.toThrow();

    const afterErrors = await limiter.scheduleFetch({
      fetchFn,
      url: 'https://portal-a.example.com/job/3',
      minDelayMs: 650,
      nowFn,
      sleepFn,
    });
    expect(afterErrors.status).toBe(200);

    // Bounded maxWaitersPerOrigin rejects overflow cleanly
    let releaseBlocker!: () => void;
    const blockerSleep = () => new Promise<void>((r) => { releaseBlocker = r; });
    const p1 = limiter.scheduleFetch({
      fetchFn,
      url: 'https://bounded.example.com/1',
      minDelayMs: 650,
      maxWaitersPerOrigin: 1,
      nowFn: () => 0,
      sleepFn: blockerSleep,
    });
    await expect(
      limiter.scheduleFetch({
        fetchFn,
        url: 'https://bounded.example.com/2',
        minDelayMs: 650,
        maxWaitersPerOrigin: 1,
        nowFn: () => 0,
        sleepFn: blockerSleep,
      }),
    ).rejects.toBeInstanceOf(RateLimitQueueFullError);
    releaseBlocker?.();
    await p1;
  });

  it('supports Retry-After on HTTP 429 and 503', async () => {
    const limiter = new PerOriginRateLimiter();
    let calls = 0;
    const sleeps: number[] = [];
    const res = await fetchWithRateLimit({
      url: 'https://rate.example.com/job/1',
      rateLimiter: limiter,
      config: { minDelayMs: 0, maxRetries: 2, baseBackoffMs: 100, jitterMs: 0, maxBackoffMs: 15000 },
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
      fetchFn: async () => {
        calls++;
        if (calls === 1) return new Response('slow down', { status: 429, headers: { 'retry-after': '2' } });
        if (calls === 2) return new Response('busy', { status: 503, headers: { 'retry-after': '3' } });
        return new Response('ok', { status: 200 });
      },
    });
    expect(res.status).toBe(200);
    expect(calls).toBe(3);
    expect(sleeps).toEqual([2000, 3000]);
  });

  it('classifies HTTP 400/401/403/404/406/410, redirects, MIME types, empty 200, and network errors accurately', async () => {
    const limiter = new PerOriginRateLimiter();
    const cand = makeCandidate('https://careers.example.com/jobs/1');

    const runCase = async (mockFn: () => Promise<Response>) =>
      fetchAndExtractJobDetail({
        candidateJob: cand,
        approvedOrigin: 'https://careers.example.com',
        rateLimiter: limiter,
        rateConfig: { minDelayMs: 0, maxRetries: 0, baseBackoffMs: 0, jitterMs: 0 },
        nowIso: '2026-12-19T12:00:00.000Z',
        fetchFn: mockFn,
      });

    expect((await runCase(async () => new Response('', { status: 404 }))).detailOutcome).toBe(
      'permanently_unavailable',
    );
    expect((await runCase(async () => new Response('', { status: 410 }))).detailOutcome).toBe(
      'permanently_unavailable',
    );
    const r406 = await runCase(async () => new Response('', { status: 406 }));
    expect(r406.detailOutcome).toBe('request_rejected');
    expect(r406.detailOutcome).not.toBe('permanently_unavailable');

    const r401 = await runCase(async () => new Response('Unauthorized', { status: 401 }));
    expect(r401.detailOutcome).toBe('access_limited');
    expect(r401.errorMessage).not.toMatch(/captcha|waf/i);

    const r403 = await runCase(async () => new Response('Forbidden', { status: 403 }));
    expect(r403.detailOutcome).toBe('access_limited');

    const rJson = await runCase(
      async () => new Response('{"title":"SWE"}', { status: 200, headers: { 'content-type': 'application/json' } }),
    );
    expect(rJson.detailOutcome).toBe('unsupported_response');
    expect(rJson.errorCode).toBe('unexpected_json_on_html_detail_path');

    const rGzip = await runCase(
      async () => new Response('bin', { status: 200, headers: { 'content-type': 'application/x-gzip' } }),
    );
    expect(rGzip.detailOutcome).toBe('unsupported_response');
    expect(rGzip.errorCode).toBe('compressed_response_unsupported');

    const rEmpty = await runCase(
      async () => new Response('   ', { status: 200, headers: { 'content-type': 'text/html' } }),
    );
    expect(rEmpty.detailOutcome).toBe('empty_response');

    const rCrossOrigin = await runCase(async () => {
      const resp = new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } });
      Object.defineProperty(resp, 'url', { value: 'https://other.example.net/jobs/1' });
      return resp;
    });
    expect(rCrossOrigin.detailOutcome).toBe('cross_origin_redirect');
    expect(rCrossOrigin.redirectClassification).toBe('cross_origin_redirect');

    const rNetwork = await runCase(async () => {
      throw new TypeError('Failed to fetch');
    });
    expect(rNetwork.detailOutcome).toBe('temporarily_failed');
    expect(rNetwork.errorCode).toBe('network_error');

    const rTimeout = await runCase(async () => {
      const err = new Error('Timed out');
      err.name = 'AbortError';
      throw err;
    });
    expect(rTimeout.detailOutcome).toBe('temporarily_failed');
    expect(rTimeout.errorCode).toBe('network_timeout');
  });

  it('enforces maxRetries boundary (0, 1, legacy maxAttempts=2), atomic reclaimedLeaseCount, and task-specific claiming', async () => {
    const db = new JobMatchDatabase();
    await db.open();
    const scanId = `scan-boundary-${Date.now()}`;
    const session: ScanSessionRecord = {
      scanId,
      portalOrigin: 'https://portal.example.com',
      portalUrl: 'https://portal.example.com/jobs',
      atsDetection: {
        platform: 'unknown',
        confidence: 'none',
        status: 'unsupported',
        adapterAvailable: false,
        boardToken: null,
        requiredOrigins: ['https://portal.example.com/*'],
        evidence: [],
      },
      filters: DEFAULT_SCAN_FILTERS,
      startedAt: '2026-12-19T12:00:00.000Z',
      finishedAt: null,
      updatedAt: '2026-12-19T12:00:00.000Z',
      state: 'enumerating',
      statusMessage: 'Testing queue',
      jobsDiscovered: 0,
      jobsRetained: 0,
      duplicateCount: 0,
      failedRequestCount: 0,
      sourcesAttempted: [],
      sourcesCompleted: [],
      robotsStatus: 'allowed',
      stopReason: null,
      completenessStatus: 'none',
      cursorState: { nextOffset: 0, pageIndex: 0, knownTotal: null },
    };
    await saveScanSession(session, db);

    await enqueueCrawlTasks(
      [
        {
          scanId,
          kind: 'detail',
          sourceChannel: 'dom_listing',
          targetUrl: 'https://portal.example.com/jobs/r0',
          canonicalUrl: 'https://portal.example.com/jobs/r0',
          maxRetries: 0,
          nextAttemptAt: 0,
        },
        {
          scanId,
          kind: 'detail',
          sourceChannel: 'dom_listing',
          targetUrl: 'https://portal.example.com/jobs/r1',
          canonicalUrl: 'https://portal.example.com/jobs/r1',
          maxRetries: 1,
          nextAttemptAt: 0,
        },
        {
          scanId,
          kind: 'detail',
          sourceChannel: 'dom_listing',
          targetUrl: 'https://portal.example.com/jobs/legacy',
          canonicalUrl: 'https://portal.example.com/jobs/legacy',
          maxAttempts: 2,
          nextAttemptAt: 0,
        },
      ],
      db,
    );

    const t0Id = buildDeterministicTaskId(scanId, 'detail', 'https://portal.example.com/jobs/r0');
    const t1Id = buildDeterministicTaskId(scanId, 'detail', 'https://portal.example.com/jobs/r1');

    // claimCrawlTaskById claims exact target and never leases unrelated tasks
    const claimed0 = await claimCrawlTaskById({ taskId: t0Id, leaseOwner: 'w1', nowMs: 1000 }, db);
    expect(claimed0?.taskId).toBe(t0Id);
    const res0 = await completeLeasedTask(
      { taskId: t0Id, leaseOwner: 'w1', leaseEpoch: claimed0!.leaseEpoch, outcome: 'retry', nowMs: 1001 },
      db,
    );
    expect(res0.task?.status).toBe('failed_permanent'); // 0 retries -> 1 total attempt

    // maxRetries = 1 -> 1 retry -> 2 total attempts
    const c1a = await claimCrawlTaskById({ taskId: t1Id, leaseOwner: 'w1', nowMs: 1000 }, db);
    const r1a = await completeLeasedTask(
      { taskId: t1Id, leaseOwner: 'w1', leaseEpoch: c1a!.leaseEpoch, outcome: 'retry', nextAttemptAt: 2000, nowMs: 1001 },
      db,
    );
    expect(r1a.task?.status).toBe('pending');
    expect(r1a.task?.attemptCount).toBe(1);

    // Lease expiration reclaims without incrementing attemptCount & increments session.reclaimedLeaseCount once
    const c1b = await claimCrawlTaskById({ taskId: t1Id, leaseOwner: 'w2', leaseDurationMs: 1000, nowMs: 2500 }, db);
    expect(c1b).not.toBeNull();
    const reclaimedCount = await reclaimExpiredLeases(scanId, 5000, db);
    expect(reclaimedCount).toBe(1);
    const secondReclaim = await reclaimExpiredLeases(scanId, 6000, db);
    expect(secondReclaim).toBe(0);

    const updatedSession = await loadScanSession(scanId, db);
    expect(updatedSession?.reclaimedLeaseCount).toBe(1);
    const t1AfterReclaim = await db.crawlQueue.get(t1Id);
    expect(t1AfterReclaim?.attemptCount).toBe(1);

    await db.delete();
  });

  it('skips completed tasks on resume, reconstructs unpersisted sitemap stubs, and resumes URL-based pagination checkpoints', async () => {
    const db = new JobMatchDatabase();
    await db.open();
    const scanId = `scan-resume-${Date.now()}`;

    const baseSession: ScanSessionRecord = {
      scanId,
      portalOrigin: 'https://careers.example.com',
      portalUrl: 'https://careers.example.com/jobs',
      atsDetection: {
        platform: 'unknown',
        confidence: 'none',
        status: 'unsupported',
        adapterAvailable: false,
        boardToken: null,
        requiredOrigins: ['https://careers.example.com/*'],
        evidence: [],
      },
      filters: DEFAULT_SCAN_FILTERS,
      startedAt: '2026-12-19T12:00:00.000Z',
      finishedAt: null,
      updatedAt: '2026-12-19T12:00:00.000Z',
      state: 'discovering',
      statusMessage: 'Starting',
      jobsDiscovered: 0,
      jobsRetained: 0,
      duplicateCount: 0,
      failedRequestCount: 0,
      sourcesAttempted: [],
      sourcesCompleted: [],
      robotsStatus: 'allowed',
      stopReason: null,
      completenessStatus: 'none',
      cursorState: {
        nextOffset: 0,
        pageIndex: 1,
        knownTotal: null,
        paginationResumability: 'url_checkpoint',
        nextPageUrl: 'https://careers.example.com/jobs?page=2',
        visitedPageUrls: ['https://careers.example.com/jobs'],
        seenPageSignatures: [],
      },
    };
    await saveScanSession(baseSession, db);

    // Pre-seed one completed detail task and one pending unpersisted sitemap task
    const doneUrl = 'https://careers.example.com/jobs/already-done';
    const smUrl = 'https://careers.example.com/jobs/from-sitemap-42';
    await enqueueCrawlTasks(
      [
        { scanId, kind: 'detail', sourceChannel: 'dom_listing', targetUrl: doneUrl, canonicalUrl: doneUrl },
        { scanId, kind: 'detail', sourceChannel: 'sitemap', targetUrl: smUrl, canonicalUrl: smUrl },
      ],
      db,
    );
    const doneTaskId = buildDeterministicTaskId(scanId, 'detail', doneUrl);
    const cDone = await claimCrawlTaskById({ taskId: doneTaskId, leaseOwner: 'prev' }, db);
    await completeLeasedTask(
      { taskId: doneTaskId, leaseOwner: 'prev', leaseEpoch: cDone!.leaseEpoch, outcome: 'completed' },
      db,
    );

    const fetchedUrls: string[] = [];
    const finalSession = await runGenericPortalScan({
      initialSession: baseSession,
      persistence: {
        saveSession: (s) => saveScanSession(s, db),
        loadSession: (id) => loadScanSession(id, db),
        upsertJobsBatch: (jobs) => upsertDiscoveredJobsBatch(jobs, db),
        loadJobsForScan: (id) => loadJobsForScan(id, db),
        deleteJobsByIds: (ids) => deleteDiscoveredJobsByIds(ids, db),
        queueDeps: {
          enqueueTasks: (tasks) => enqueueCrawlTasks(tasks, db),
          claimBatch: (opts) => claimCrawlTasksBatch(opts, db),
          claimTaskById: (opts) => claimCrawlTaskById(opts, db),
          completeTask: (opts) => completeLeasedTask(opts, db),
          getQueueCounts: (id) => getQueueCountsForScan(id, db),
          recordRejectionSample: (rec) => recordRejectionSample(rec, db),
        },
      },
      tabDomBridge: {
        extractCurrentPage: async () => {
          throw new Error('Should not re-extract Page 1 when resuming from url_checkpoint');
        },
        advancePagination: async () => {
          throw new Error('Not used for URL pagination');
        },
      },
      fetchFn: async (input) => {
        const u = String(input);
        fetchedUrls.push(u);
        if (u.endsWith('/robots.txt')) {
          return new Response('User-agent: *\nAllow: /', { status: 200 });
        }
        if (u.includes('page=2')) {
          return new Response(
            '<html><body><a href="/jobs/page2-role">Backend Engineer</a></body></html>',
            { status: 200, headers: { 'content-type': 'text/html' } },
          );
        }
        if (u.includes('from-sitemap-42') || u.includes('page2-role')) {
          return new Response(
            `<html><head><title>Platform Engineer</title><script type="application/ld+json">{"@context":"https://schema.org","@type":"JobPosting","title":"Platform Engineer","hiringOrganization":{"@type":"Organization","name":"Example Co"},"jobLocation":{"@type":"Place","address":{"addressLocality":"Bengaluru","addressCountry":"India"}}}</script></head><body><h1>Platform Engineer</h1><h2>Requirements</h2><ul><li>Experience with Python, TypeScript, and PostgreSQL in production distributed systems.</li><li>Strong foundation in REST APIs, Docker, and automated testing.</li></ul><h2>Responsibilities</h2><ul><li>Design, build, and operate scalable backend services and APIs for enterprise customers.</li><li>Collaborate with product and infrastructure teams to improve reliability and latency.</li></ul></body></html>`,
            { status: 200, headers: { 'content-type': 'text/html' } },
          );
        }
        return new Response('', { status: 404 });
      },
    });

    expect(fetchedUrls.some((u) => u.includes('page=2'))).toBe(true);
    expect(fetchedUrls.some((u) => u.includes('already-done'))).toBe(false);
    expect(fetchedUrls.some((u) => u.includes('from-sitemap-42'))).toBe(true);
    expect(finalSession.stopReason).toBeNull();
    expect(finalSession.failedRequestCount).toBe(0);
    expect(finalSession.remainingQueueCount ?? 0).toBe(0);
    expect(finalSession.state).toBe('completed');
    expect(finalSession.descriptionsExtracted).toBeGreaterThanOrEqual(2);

    await db.delete();
  });

  it('Phase 10.9B.1: enforces monotonic clock (throws when unavailable), mid-sleep AbortSignal, overlapping slow fetches, and HTTP 400/5xx/same-origin-redirect/parser-failure', async () => {
    const limiter = new PerOriginRateLimiter();
    // 1. Missing monotonic clock fails explicitly rather than falling back to Date.now()
    const origPerf = globalThis.performance;
    Object.defineProperty(globalThis, 'performance', { value: undefined, configurable: true });
    try {
      await expect(
        limiter.scheduleFetch({
          fetchFn: async () => new Response('ok', { status: 200 }),
          url: 'https://nomono.example.com/1',
          minDelayMs: 650,
        }),
      ).rejects.toThrow(/Monotonic clock/i);
    } finally {
      Object.defineProperty(globalThis, 'performance', { value: origPerf, configurable: true });
    }

    // 2. Overlapping slow fetches + mid-sleep abort + delayed wake-up maintain >= 650ms actual fetchFn starts
    let clockMs = 0;
    const nowFn = () => clockMs;
    const actualFetchStarts: number[] = [];
    const acMid = new AbortController();
    let releaseFirstNetwork!: () => void;

    const pA = limiter.scheduleFetch({
      fetchFn: async () => {
        actualFetchStarts.push(nowFn()); // Recorded at first instruction inside fetchFn
        await new Promise<void>((r) => { releaseFirstNetwork = r; });
        return new Response('A', { status: 200 });
      },
      url: 'https://slow.example.com/a',
      minDelayMs: 650,
      nowFn,
      sleepFn: async (ms) => { clockMs += ms; },
    });

    const pMidAbort = limiter.scheduleFetch({
      fetchFn: async () => {
        actualFetchStarts.push(nowFn());
        return new Response('ABORTED', { status: 200 });
      },
      url: 'https://slow.example.com/mid-abort',
      minDelayMs: 650,
      signal: acMid.signal,
      nowFn,
      sleepFn: async (ms) => {
        clockMs += Math.min(ms, 100);
        acMid.abort();
      },
    });

    const pC = limiter.scheduleFetch({
      fetchFn: async () => {
        actualFetchStarts.push(nowFn());
        return new Response('C', { status: 200 });
      },
      url: 'https://slow.example.com/c',
      minDelayMs: 650,
      nowFn,
      sleepFn: async (ms) => { clockMs += ms + 120; }, // Delayed waiter wake-up
    });

    await expect(pMidAbort).rejects.toThrow();
    releaseFirstNetwork?.();
    await Promise.all([pA, pC]);
    expect(actualFetchStarts).toHaveLength(2);
    expect(actualFetchStarts[1]! - actualFetchStarts[0]!).toBeGreaterThanOrEqual(650);

    // 3. HTTP 400, 5xx, same_origin_redirect, and parser_failed classification
    const cand = makeCandidate('https://careers.example.com/jobs/10');
    const r400 = await fetchAndExtractJobDetail({
      candidateJob: cand,
      approvedOrigin: 'https://careers.example.com',
      rateLimiter: limiter,
      rateConfig: { minDelayMs: 0, maxRetries: 0, baseBackoffMs: 0, jitterMs: 0 },
      nowIso: '2026-12-19T13:00:00.000Z',
      fetchFn: async () => new Response('bad request', { status: 400 }),
    });
    expect(r400.detailOutcome).toBe('request_rejected');
    expect(r400.errorCode).toBe('http_400');

    const r500 = await fetchAndExtractJobDetail({
      candidateJob: cand,
      approvedOrigin: 'https://careers.example.com',
      rateLimiter: limiter,
      rateConfig: { minDelayMs: 0, maxRetries: 0, baseBackoffMs: 0, jitterMs: 0 },
      nowIso: '2026-12-19T13:00:00.000Z',
      fetchFn: async () => new Response('server error', { status: 500 }),
    });
    expect(r500.detailOutcome).toBe('temporarily_failed');
    expect(r500.errorCode).toBe('http_500');

    const rSameOrigin = await fetchAndExtractJobDetail({
      candidateJob: cand,
      approvedOrigin: 'https://careers.example.com',
      rateLimiter: limiter,
      rateConfig: { minDelayMs: 0, maxRetries: 0, baseBackoffMs: 0, jitterMs: 0 },
      nowIso: '2026-12-19T13:00:00.000Z',
      fetchFn: async () => {
        const resp = new Response(
          '<html><head><title>SWE</title></head><body><h1>SWE</h1><p>Remote</p><h2>Requirements</h2><ul><li>Python and TypeScript</li></ul></body></html>',
          { status: 200, headers: { 'content-type': 'text/html' } },
        );
        Object.defineProperty(resp, 'url', { value: 'https://careers.example.com/jobs/10-canonical' });
        return resp;
      },
    });
    expect(rSameOrigin.ok).toBe(true);
    expect(rSameOrigin.redirectClassification).toBe('same_origin_redirect');
    expect(rSameOrigin.finalUrl).toBe('https://careers.example.com/jobs/10-canonical');

    const origDomParser = globalThis.DOMParser;
    // Trigger parser_failed path via parseDetailHtmlFn throwing when DOMParser is absent
    Object.defineProperty(globalThis, 'DOMParser', { value: undefined, configurable: true });
    try {
      const rParseFail = await fetchAndExtractJobDetail({
        candidateJob: cand,
        approvedOrigin: 'https://careers.example.com',
        rateLimiter: limiter,
        rateConfig: { minDelayMs: 0, maxRetries: 0, baseBackoffMs: 0, jitterMs: 0 },
        nowIso: '2026-12-19T13:00:00.000Z',
        fetchFn: async () => new Response('<html><body>broken</body></html>', { status: 200, headers: { 'content-type': 'text/html' } }),
        parseDetailHtmlFn: async () => {
          throw new Error('Malformed DOM structure');
        },
      });
      expect(rParseFail.detailOutcome).toBe('parser_failed');
      expect(rParseFail.errorCode).toBe('detail_parser_error');
    } finally {
      Object.defineProperty(globalThis, 'DOMParser', { value: origDomParser, configurable: true });
    }
  });

  it('Phase 10.9B.1: exercises legacy maxAttempts=2 full 3-attempt exhaustion, checkpoint interruption safety, cumulative counters, and summary-only resume', async () => {
    const db = new JobMatchDatabase();
    await db.open();
    const scanId = `scan-10-9b1-${Date.now()}`;

    // 1. Legacy maxAttempts = 2 (maxRetries absent): initial + 2 retries -> failed_permanent on 3rd failure
    await enqueueCrawlTasks(
      [
        {
          scanId,
          kind: 'detail',
          sourceChannel: 'dom_listing',
          targetUrl: 'https://legacy.example.com/jobs/1',
          canonicalUrl: 'https://legacy.example.com/jobs/1',
          maxAttempts: 2,
          nextAttemptAt: 0,
        },
      ],
      db,
    );
    const legacyTaskId = buildDeterministicTaskId(scanId, 'detail', 'https://legacy.example.com/jobs/1');
    const c1 = await claimCrawlTaskById({ taskId: legacyTaskId, leaseOwner: 'w', nowMs: 100 }, db);
    const r1 = await completeLeasedTask({ taskId: legacyTaskId, leaseOwner: 'w', leaseEpoch: c1!.leaseEpoch, outcome: 'retry', nextAttemptAt: 200, nowMs: 101 }, db);
    expect(r1.task?.status).toBe('pending');
    expect(r1.task?.attemptCount).toBe(1);

    const c2 = await claimCrawlTaskById({ taskId: legacyTaskId, leaseOwner: 'w', nowMs: 300 }, db);
    const r2 = await completeLeasedTask({ taskId: legacyTaskId, leaseOwner: 'w', leaseEpoch: c2!.leaseEpoch, outcome: 'retry', nextAttemptAt: 400, nowMs: 301 }, db);
    expect(r2.task?.status).toBe('pending');
    expect(r2.task?.attemptCount).toBe(2);

    const c3 = await claimCrawlTaskById({ taskId: legacyTaskId, leaseOwner: 'w', nowMs: 500 }, db);
    const r3 = await completeLeasedTask({ taskId: legacyTaskId, leaseOwner: 'w', leaseEpoch: c3!.leaseEpoch, outcome: 'retry', nowMs: 501 }, db);
    expect(r3.task?.status).toBe('failed_permanent');
    expect(await claimCrawlTaskById({ taskId: legacyTaskId, leaseOwner: 'w', nowMs: 600 }, db)).toBeNull();

    // 2. Interruption during upsertJobsBatch on Page 2 does NOT advance checkpoint, preserving Page 2 candidates on resume
    const scanPagId = `scan-pag-10-9b1-${Date.now()}`;
    const pagSession: ScanSessionRecord = {
      scanId: scanPagId,
      portalOrigin: 'https://pag.example.com',
      portalUrl: 'https://pag.example.com/jobs',
      atsDetection: { platform: 'unknown', confidence: 'none', status: 'unsupported', adapterAvailable: false, boardToken: null, requiredOrigins: ['https://pag.example.com/*'], evidence: [] },
      filters: DEFAULT_SCAN_FILTERS,
      startedAt: '2026-12-19T13:00:00.000Z',
      finishedAt: null,
      updatedAt: '2026-12-19T13:00:00.000Z',
      state: 'discovering',
      statusMessage: 'Starting',
      jobsDiscovered: 0,
      jobsRetained: 0,
      duplicateCount: 0,
      failedRequestCount: 0,
      sourcesAttempted: [],
      sourcesCompleted: [],
      robotsStatus: 'allowed',
      stopReason: null,
      completenessStatus: 'none',
      cursorState: {
        nextOffset: 0,
        pageIndex: 1,
        knownTotal: null,
        paginationResumability: 'url_checkpoint',
        nextPageUrl: 'https://pag.example.com/jobs?page=2',
        visitedPageUrls: ['https://pag.example.com/jobs'],
        seenPageSignatures: [],
      },
    };
    await saveScanSession(pagSession, db);

    let failFirstPage2Persist = true;
    const crashSession = await runGenericPortalScan({
      initialSession: pagSession,
      persistence: {
        saveSession: (s) => saveScanSession(s, db),
        loadSession: (id) => loadScanSession(id, db),
        upsertJobsBatch: async (jobs) => {
          if (failFirstPage2Persist && jobs.some((j) => j.originalUrl.includes('page2-job'))) {
            failFirstPage2Persist = false;
            throw new Error('Simulated crash during candidate persistence');
          }
          await upsertDiscoveredJobsBatch(jobs, db);
        },
        loadJobsForScan: (id) => loadJobsForScan(id, db),
        deleteJobsByIds: (ids) => deleteDiscoveredJobsByIds(ids, db),
      },
      tabDomBridge: {
        extractCurrentPage: async () => {
          throw new Error('Should resume from url_checkpoint');
        },
        advancePagination: async () => {
          throw new Error('Not used');
        },
      },
      fetchFn: async (input) => {
        const u = String(input);
        if (u.endsWith('/robots.txt')) return new Response('Allow: /', { status: 200 });
        if (u.includes('page=2')) {
          return new Response(
            '<html><body><a href="/jobs/page2-job">Software Engineer</a></body></html>',
            { status: 200, headers: { 'content-type': 'text/html' } },
          );
        }
        return new Response('', { status: 404 });
      },
    });
    expect(crashSession.stopReason).toBe('Simulated crash during candidate persistence');

    const afterCrashSession = await loadScanSession(scanPagId, db);
    // Checkpoint must NOT have advanced past page=2 because persistence threw
    expect(afterCrashSession?.cursorState.nextPageUrl).toBe('https://pag.example.com/jobs?page=2');

    // Resume after crash: page2-job is discovered, persisted, and not duplicated
    const resumedPag = await runGenericPortalScan({
      initialSession: afterCrashSession!,
      persistence: {
        saveSession: (s) => saveScanSession(s, db),
        loadSession: (id) => loadScanSession(id, db),
        upsertJobsBatch: (jobs) => upsertDiscoveredJobsBatch(jobs, db),
        loadJobsForScan: (id) => loadJobsForScan(id, db),
        deleteJobsByIds: (ids) => deleteDiscoveredJobsByIds(ids, db),
      },
      tabDomBridge: {
        extractCurrentPage: async () => {
          throw new Error('Should resume from url_checkpoint');
        },
        advancePagination: async () => {
          throw new Error('Not used');
        },
      },
      fetchFn: async (input) => {
        const u = String(input);
        if (u.endsWith('/robots.txt')) return new Response('Allow: /', { status: 200 });
        if (u.includes('page=2')) {
          return new Response(
            '<html><body><a href="/jobs/page2-job">Software Engineer</a></body></html>',
            { status: 200, headers: { 'content-type': 'text/html' } },
          );
        }
        if (u.includes('page2-job')) {
          return new Response(
            '<html><head><title>Software Engineer</title><script type="application/ld+json">{"@context":"https://schema.org","@type":"JobPosting","title":"Software Engineer","hiringOrganization":{"@type":"Organization","name":"Pag Co"},"jobLocation":{"@type":"Place","address":{"addressLocality":"Bengaluru","addressCountry":"India"}}}</script></head><body><h1>Software Engineer</h1><h2>Requirements</h2><ul><li>Python, TypeScript, and PostgreSQL experience for backend services.</li></ul><h2>Responsibilities</h2><ul><li>Build and scale distributed APIs for enterprise workloads reliably.</li></ul></body></html>',
            { status: 200, headers: { 'content-type': 'text/html' } },
          );
        }
        return new Response('', { status: 404 });
      },
    });
    expect(resumedPag.state).toBe('completed');
    expect((await loadJobsForScan(scanPagId, db)).filter((j) => j.originalUrl.includes('page2-job'))).toHaveLength(1);

    // 3. Cumulative counters + completed listing_summary preservation across multiple resumes (no double counting)
    const scanSumId = `scan-sum-10-9b1-${Date.now()}`;
    const fullJob = {
      ...makeCandidate('https://sum.example.com/jobs/full-done', 'Full Engineer'),
      scanId: scanSumId,
      completenessStatus: 'complete' as const,
      descriptionCompleteness: 'complete' as const,
      description: 'Full description with requirements: Python and SQL for production backend services.',
      detailStatus: 'completed' as const,
      detailOutcome: 'success' as const,
    };
    const summaryJob = {
      ...makeCandidate('https://sum.example.com/jobs/summary-done', 'Summary Engineer'),
      scanId: scanSumId,
      completenessStatus: 'partial' as const,
      descriptionCompleteness: 'listing_summary' as const,
      description: 'Inline card summary: Python backend engineer in Bengaluru.',
      detailStatus: 'summary_only' as const,
      detailOutcome: 'success' as const,
    };
    const pendingJob = {
      ...makeCandidate('https://sum.example.com/jobs/pending-one', 'Pending Engineer'),
      scanId: scanSumId,
    };
    const fail404Job = {
      ...makeCandidate('https://sum.example.com/jobs/gone-404', 'Expired Engineer'),
      scanId: scanSumId,
    };
    await upsertDiscoveredJobsBatch([fullJob, summaryJob, pendingJob, fail404Job], db);

    const sumSession: ScanSessionRecord = {
      ...pagSession,
      scanId: scanSumId,
      portalOrigin: 'https://sum.example.com',
      portalUrl: 'https://sum.example.com/jobs',
      detailRequestsAttemptedCount: 2,
      detailHttpSuccessCount: 2,
      detailPermanentlyUnavailableCount: 0,
      cursorState: { nextOffset: 0, pageIndex: 0, knownTotal: null },
    };
    await saveScanSession(sumSession, db);

    await enqueueCrawlTasks(
      [
        { scanId: scanSumId, kind: 'detail', sourceChannel: 'dom_listing', targetUrl: fullJob.originalUrl, canonicalUrl: fullJob.canonicalUrl, jobId: fullJob.id, nextAttemptAt: 0 },
        { scanId: scanSumId, kind: 'detail', sourceChannel: 'dom_listing', targetUrl: summaryJob.originalUrl, canonicalUrl: summaryJob.canonicalUrl, jobId: summaryJob.id, nextAttemptAt: 0 },
        { scanId: scanSumId, kind: 'detail', sourceChannel: 'dom_listing', targetUrl: pendingJob.originalUrl, canonicalUrl: pendingJob.canonicalUrl, jobId: pendingJob.id, nextAttemptAt: 0 },
        { scanId: scanSumId, kind: 'detail', sourceChannel: 'dom_listing', targetUrl: fail404Job.originalUrl, canonicalUrl: fail404Job.canonicalUrl, jobId: fail404Job.id, nextAttemptAt: 0 },
      ],
      db,
    );
    for (const u of [fullJob.canonicalUrl, summaryJob.canonicalUrl]) {
      const tid = buildDeterministicTaskId(scanSumId, 'detail', u);
      const c = await claimCrawlTaskById({ taskId: tid, leaseOwner: 'prev', nowMs: 100 }, db);
      await completeLeasedTask({ taskId: tid, leaseOwner: 'prev', leaseEpoch: c!.leaseEpoch, outcome: 'completed', nowMs: 101 }, db);
    }

    const sumRun1 = await runGenericPortalScan({
      initialSession: sumSession,
      persistence: {
        saveSession: (s) => saveScanSession(s, db),
        loadSession: (id) => loadScanSession(id, db),
        upsertJobsBatch: (jobs) => upsertDiscoveredJobsBatch(jobs, db),
        loadJobsForScan: (id) => loadJobsForScan(id, db),
        deleteJobsByIds: (ids) => deleteDiscoveredJobsByIds(ids, db),
        queueDeps: {
          enqueueTasks: (tasks) => enqueueCrawlTasks(tasks, db),
          claimBatch: (opts) => claimCrawlTasksBatch(opts, db),
          claimTaskById: (opts) => claimCrawlTaskById(opts, db),
          completeTask: (opts) => completeLeasedTask(opts, db),
          getQueueCounts: (id) => getQueueCountsForScan(id, db),
          recordRejectionSample: (rec) => recordRejectionSample(rec, db),
        },
      },
      fetchFn: async (input) => {
        const u = String(input);
        if (u.includes('pending-one')) {
          return new Response(
            '<html><head><title>Pending Engineer</title><script type="application/ld+json">{"@context":"https://schema.org","@type":"JobPosting","title":"Pending Engineer","hiringOrganization":{"@type":"Organization","name":"Sum Co"},"jobLocation":{"@type":"Place","address":{"addressLocality":"Bengaluru","addressCountry":"India"}}}</script></head><body><h1>Pending Engineer</h1><h2>Requirements</h2><ul><li>Python and SQL experience for scalable backend services.</li></ul><h2>Responsibilities</h2><ul><li>Build reliable APIs and data pipelines for customers.</li></ul></body></html>',
            { status: 200, headers: { 'content-type': 'text/html' } },
          );
        }
        return new Response('', { status: 404 });
      },
    });

    // Completed summary_only job is preserved without promotion to complete
    expect(sumRun1.listingSummariesExtracted).toBe(1);
    expect(sumRun1.descriptionsExtracted).toBe(2); // fullJob + pendingJob
    expect(sumRun1.detailRequestsAttemptedCount).toBe(4); // 2 prior + 2 new (pendingJob + fail404Job)
    expect(sumRun1.detailHttpSuccessCount).toBe(3); // 2 prior + pendingJob
    expect(sumRun1.detailPermanentlyUnavailableCount).toBe(1); // fail404Job

    const persistedSumJobs = await loadJobsForScan(scanSumId, db);
    const reloadedSummary = persistedSumJobs.find((j) => j.id === summaryJob.id);
    expect(reloadedSummary?.descriptionCompleteness).toBe('listing_summary');
    expect(reloadedSummary?.completenessStatus).toBe('partial');

    // Second resume must NOT double count cumulative counters or re-fetch completed tasks
    const sumRun2 = await runGenericPortalScan({
      initialSession: sumRun1,
      persistence: {
        saveSession: (s) => saveScanSession(s, db),
        loadSession: (id) => loadScanSession(id, db),
        upsertJobsBatch: (jobs) => upsertDiscoveredJobsBatch(jobs, db),
        loadJobsForScan: (id) => loadJobsForScan(id, db),
        deleteJobsByIds: (ids) => deleteDiscoveredJobsByIds(ids, db),
        queueDeps: {
          enqueueTasks: (tasks) => enqueueCrawlTasks(tasks, db),
          claimBatch: (opts) => claimCrawlTasksBatch(opts, db),
          claimTaskById: (opts) => claimCrawlTaskById(opts, db),
          completeTask: (opts) => completeLeasedTask(opts, db),
          getQueueCounts: (id) => getQueueCountsForScan(id, db),
          recordRejectionSample: (rec) => recordRejectionSample(rec, db),
        },
      },
      fetchFn: async () => new Response('', { status: 404 }),
    });
    expect(sumRun2.detailRequestsAttemptedCount).toBe(4);
    expect(sumRun2.detailHttpSuccessCount).toBe(3);
    expect(sumRun2.detailPermanentlyUnavailableCount).toBe(1);

    await db.delete();
  });
});
