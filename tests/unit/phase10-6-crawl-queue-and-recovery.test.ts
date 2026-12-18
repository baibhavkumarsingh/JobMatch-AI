import Dexie from 'dexie';
import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CRAWL_ALARM_PERIOD_MINUTES,
  ensureCrawlWakeupAlarm,
  JOBMATCH_CRAWL_ALARM_NAME,
  reconcileCrawlStateOnWakeup,
  verifyAndRecoverPortalTab,
} from '../../src/core/background/crawl-alarm-coordinator';
import { detectAtsPortal } from '../../src/core/crawler/detection/ats-detector';
import { runGenericPortalScan } from '../../src/core/crawler/generic/generic-discovery';
import { normalizeDiscoveredJob } from '../../src/core/crawler/normalization/normalize-job';
import type { ScanSessionRecord } from '../../src/core/crawler/types/scan';
import { DEFAULT_SCAN_FILTERS } from '../../src/core/crawler/types/scan';
import { upsertApplicationRecord } from '../../src/storage/applications-repository';
import {
  claimCrawlTasksBatch,
  completeLeasedTask,
  enqueueCrawlTasks,
  getQueueCountsForScan,
  incrementRejectionCounter,
  loadRejectionSamples,
  MAX_REJECTION_SAMPLES_PER_SCAN,
  reclaimExpiredLeases,
  recordRejectionSample,
} from '../../src/storage/crawl-queue-repository';
import { JobMatchDatabase, readSystemMetadata } from '../../src/storage/database';
import { loadAllSavedJobs, saveJobBookmark } from '../../src/storage/saved-jobs-repository';
import {
  deleteDiscoveredJobsByIds,
  loadAllDiscoveredJobs,
  loadJobsForScan,
  loadScanSession,
  saveScanSession,
  upsertDiscoveredJobsBatch,
} from '../../src/storage/scan-repository';
import { DATABASE_VERSION, SCHEMA_V7_STORES } from '../../src/storage/schema';

function buildSession(scanId: string, portalUrl = 'https://example.com/careers'): ScanSessionRecord {
  const now = new Date().toISOString();
  return {
    scanId,
    portalOrigin: new URL(portalUrl).origin,
    portalUrl,
    atsDetection: detectAtsPortal({ url: portalUrl }),
    filters: DEFAULT_SCAN_FILTERS,
    startedAt: now,
    finishedAt: null,
    updatedAt: now,
    state: 'discovering',
    statusMessage: 'Starting...',
    jobsDiscovered: 0,
    jobsRetained: 0,
    duplicateCount: 0,
    failedRequestCount: 0,
    sourcesAttempted: [],
    sourcesCompleted: [],
    robotsStatus: 'not_checked',
    stopReason: null,
    completenessStatus: 'none',
    cursorState: { nextOffset: 0, pageIndex: 0, knownTotal: null },
  };
}

describe('Phase 10.6: Persistent Crawl Queue, Lease Fencing & MV3 Recovery', () => {
  const dbsToDelete: JobMatchDatabase[] = [];

  afterEach(async () => {
    for (const db of dbsToDelete) {
      await db.delete().catch(() => {});
    }
    dbsToDelete.length = 0;
  });

  it('1. Migrates Dexie v7 -> v8 while preserving existing saved jobs, applications, and scans', async () => {
    const dbName = `phase10-6-mig-${Date.now()}`;
    const v7Db = new Dexie(dbName, { indexedDB, IDBKeyRange });
    v7Db.version(7).stores(SCHEMA_V7_STORES);
    await v7Db.open();

    const now = new Date().toISOString();
    const job = normalizeDiscoveredJob({
      scanId: 'scan-v7',
      companyName: 'Acme',
      title: 'Backend Engineer',
      originalUrl: 'https://example.com/jobs/1',
      location: 'Remote',
      employmentType: 'full-time',
      department: null,
      descriptionHtmlOrText: 'Responsibilities: Build TypeScript APIs.',
      publishedAt: null,
      sourceAts: 'generic',
      sourceRecordId: '1',
      sourceMetadata: {},
      nowIso: now,
    });
    await v7Db.table('discoveredJobs').put(job);
    await v7Db.table('savedJobs').put({
      jobId: job.id,
      canonicalUrl: job.canonicalUrl,
      scanId: job.scanId,
      title: job.title,
      companyName: job.companyName,
      savedAt: now,
      updatedAt: now,
    });
    await v7Db.table('applicationRecords').put({
      jobId: job.id,
      canonicalUrl: job.canonicalUrl,
      scanId: job.scanId,
      jobTitle: job.title,
      companyName: job.companyName,
      originalUrl: job.originalUrl,
      status: 'applied',
      appliedAt: now,
      updatedAt: now,
      statusHistory: [],
    });
    v7Db.close();

    const v8Db = new JobMatchDatabase({ indexedDB, IDBKeyRange }, dbName);
    dbsToDelete.push(v8Db);
    await v8Db.open();

    expect(v8Db.verno).toBe(DATABASE_VERSION);
    expect(await loadAllDiscoveredJobs(v8Db)).toHaveLength(1);
    expect(await loadAllSavedJobs(v8Db)).toHaveLength(1);
    expect(await v8Db.applicationRecords.toArray()).toHaveLength(1);
    const meta = await readSystemMetadata('schema_v8_migrated_at', v8Db);
    expect(meta?.schemaVersion).toBe(8);
  });

  it('2 & 3. Enforces unique task identity, separates discovery vs detail, and merges provenance without resetting status', async () => {
    const db = new JobMatchDatabase({ indexedDB, IDBKeyRange }, `phase10-6-dedup-${Date.now()}`);
    dbsToDelete.push(db);

    const url = 'https://example.com/jobs/101';
    const first = await enqueueCrawlTasks(
      [
        { scanId: 's1', kind: 'discovery', sourceChannel: 'dom_listing', targetUrl: url, canonicalUrl: url },
        { scanId: 's1', kind: 'detail', sourceChannel: 'sitemap', targetUrl: url, canonicalUrl: url },
      ],
      db,
    );
    expect(first.insertedCount).toBe(2);

    // Claim and mark detail task rejected
    const leased = await claimCrawlTasksBatch({ scanId: 's1', kind: 'detail', limit: 5, leaseOwner: 'w1' }, db);
    expect(leased).toHaveLength(1);
    await completeLeasedTask(
      {
        taskId: leased[0]!.taskId,
        leaseOwner: 'w1',
        leaseEpoch: leased[0]!.leaseEpoch,
        outcome: 'rejected',
      },
      db,
    );

    // Re-discovering same detail URL from json_ld merges provenance WITHOUT resetting 'rejected'
    const second = await enqueueCrawlTasks(
      [{ scanId: 's1', kind: 'detail', sourceChannel: 'json_ld', targetUrl: url, canonicalUrl: url }],
      db,
    );
    expect(second.insertedCount).toBe(0);
    expect(second.mergedCount).toBe(1);
    expect(second.tasks[0]?.status).toBe('rejected');
    expect(second.tasks[0]?.sourceChannels).toEqual(['sitemap', 'json_ld']);
  });

  it('4 & 5 & 6. Preserves retry identity, rejects stale worker commits, and recovers expired leases after SW restart', async () => {
    const db = new JobMatchDatabase({ indexedDB, IDBKeyRange }, `phase10-6-lease-${Date.now()}`);
    dbsToDelete.push(db);

    const baseNow = 1_700_000_000_000;
    await enqueueCrawlTasks(
      [
        {
          scanId: 's2',
          kind: 'detail',
          sourceChannel: 'dom_listing',
          targetUrl: 'https://example.com/jobs/202',
          canonicalUrl: 'https://example.com/jobs/202',
          maxAttempts: 2,
          nextAttemptAt: baseNow,
        },
      ],
      db,
    );

    // Concurrency: two workers attempt to claim at the same time
    const [claimA, claimB] = await Promise.all([
      claimCrawlTasksBatch({ scanId: 's2', limit: 1, leaseOwner: 'worker-A', leaseDurationMs: 5000, nowMs: baseNow }, db),
      claimCrawlTasksBatch({ scanId: 's2', limit: 1, leaseOwner: 'worker-B', leaseDurationMs: 5000, nowMs: baseNow }, db),
    ]);
    expect(claimA.length + claimB.length).toBe(1);
    const winner = claimA.length === 1 ? claimA[0]! : claimB[0]!;
    const winnerOwner = winner.leaseOwner!;

    // Retry preserves taskId & sets epoch ms nextAttemptAt
    const retryRes = await completeLeasedTask(
      {
        taskId: winner.taskId,
        leaseOwner: winnerOwner,
        leaseEpoch: winner.leaseEpoch,
        outcome: 'retry',
        nextAttemptAt: baseNow + 1000,
        nowMs: baseNow + 100,
      },
      db,
    );
    expect(retryRes.committed).toBe(true);
    expect(retryRes.task?.taskId).toBe(winner.taskId);
    expect(retryRes.task?.status).toBe('pending');
    expect(retryRes.task?.attemptCount).toBe(1);

    // Claim again (epoch 2), simulate lease expiry & SW restart reclamation
    const claim2 = await claimCrawlTasksBatch(
      { scanId: 's2', limit: 1, leaseOwner: 'worker-old', leaseDurationMs: 1000, nowMs: baseNow + 2000 },
      db,
    );
    expect(claim2).toHaveLength(1);
    expect(claim2[0]?.leaseEpoch).toBe(2);

    const reclaimed = await reclaimExpiredLeases('s2', baseNow + 5000, db);
    expect(reclaimed).toBe(1);

    // Worker-new claims (epoch 3); worker-old tries to commit stale epoch 2 -> rejected!
    const claim3 = await claimCrawlTasksBatch(
      { scanId: 's2', limit: 1, leaseOwner: 'worker-new', leaseDurationMs: 5000, nowMs: baseNow + 5000 },
      db,
    );
    expect(claim3[0]?.leaseEpoch).toBe(3);

    const staleCommit = await completeLeasedTask(
      {
        taskId: claim2[0]!.taskId,
        leaseOwner: 'worker-old',
        leaseEpoch: 2,
        outcome: 'completed',
        nowMs: baseNow + 5100,
      },
      db,
    );
    expect(staleCommit.committed).toBe(false);
    expect(staleCommit.reason).toBe('stale_or_expired_lease');

    const freshCommit = await completeLeasedTask(
      {
        taskId: claim3[0]!.taskId,
        leaseOwner: 'worker-new',
        leaseEpoch: 3,
        outcome: 'completed',
        nowMs: baseNow + 5200,
      },
      db,
    );
    expect(freshCommit.committed).toBe(true);
    expect(freshCommit.task?.status).toBe('completed');
  });

  it('7. Alarm recreation is idempotent and uses Chrome 114-compatible 1-minute baseline', async () => {
    const alarmsStore = new Map<string, { periodInMinutes: number }>();
    const alarmsApi = {
      get: vi.fn(async (name: string) => alarmsStore.get(name)),
      create: vi.fn(async (name: string, info: { periodInMinutes: number }) => {
        alarmsStore.set(name, info);
      }),
      clear: vi.fn(async (name: string) => alarmsStore.delete(name)),
    };

    const createdFirst = await ensureCrawlWakeupAlarm(alarmsApi);
    expect(createdFirst).toBe(true);
    expect(alarmsStore.get(JOBMATCH_CRAWL_ALARM_NAME)?.periodInMinutes).toBe(CRAWL_ALARM_PERIOD_MINUTES);
    expect(CRAWL_ALARM_PERIOD_MINUTES).toBe(1);

    const createdSecond = await ensureCrawlWakeupAlarm(alarmsApi);
    expect(createdSecond).toBe(false);
    expect(alarmsApi.create).toHaveBeenCalledTimes(1);

    const db = new JobMatchDatabase({ indexedDB, IDBKeyRange }, `phase10-6-wake-${Date.now()}`);
    dbsToDelete.push(db);
    await saveScanSession(buildSession('s-wake'), db);
    alarmsStore.clear();
    const wake = await reconcileCrawlStateOnWakeup({ db, alarmsApi });
    expect(wake.activeScans).toBe(1);
    expect(wake.alarmCreated).toBe(true);
  });

  it('8. Tab recovery verifies portal origin/permission and never attaches to unrelated active tab', async () => {
    const unrelated = await verifyAndRecoverPortalTab(10, 'https://example.com', {
      tabsApi: {
        get: vi.fn(async () => ({ id: 10, url: 'https://other-site.com/home' })),
        query: vi.fn(async () => [{ id: 20, url: 'https://another-site.com' }]),
      },
      permissionsApi: { contains: vi.fn(async () => true) },
    });
    expect(unrelated.tabId).toBeNull();
    expect(unrelated.reason).toBe('tab_unavailable_for_dom_pagination');

    const recovered = await verifyAndRecoverPortalTab(10, 'https://example.com', {
      tabsApi: {
        get: vi.fn(async () => {
          throw new Error('Tab closed');
        }),
        query: vi.fn(async () => [{ id: 25, url: 'https://example.com/jobs?page=2' }]),
      },
      permissionsApi: { contains: vi.fn(async () => true) },
    });
    expect(recovered.tabId).toBe(25);
    expect(recovered.reason).toBeNull();
  });

  it('9. Discovery continues when detail fails, preserves partial inventory on 403 block, and tracks split statuses', async () => {
    const db = new JobMatchDatabase({ indexedDB, IDBKeyRange }, `phase10-6-partial-${Date.now()}`);
    dbsToDelete.push(db);
    const session = buildSession('scan-partial');
    await saveScanSession(session, db);

    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/robots.txt')) return new Response('', { status: 404 });
      if (url.includes('job-1')) return new Response('Server error', { status: 500 });
      if (url.includes('job-2')) return new Response('Forbidden', { status: 403 });
      return new Response('', { status: 404 });
    });

    const result = await runGenericPortalScan({
      initialSession: session,
      fetchFn,
      persistence: {
        saveSession: (s) => saveScanSession(s, db),
        loadSession: (id) => loadScanSession(id, db),
        upsertJobsBatch: (jobs) => upsertDiscoveredJobsBatch(jobs, db),
        loadJobsForScan: (id) => loadJobsForScan(id, db),
        deleteJobsByIds: (ids) => deleteDiscoveredJobsByIds(ids, db),
        queueDeps: {
          enqueueTasks: (tasks) => enqueueCrawlTasks(tasks, db),
          claimBatch: (opts) => claimCrawlTasksBatch(opts, db),
          completeTask: (opts) => completeLeasedTask(opts, db),
          getQueueCounts: (id) => getQueueCountsForScan(id, db),
          recordRejectionSample: (rec) => recordRejectionSample(rec, db),
        },
      },
      tabDomBridge: {
        extractCurrentPage: vi.fn(async () => ({
          snapshot: {
            pageUrl: 'https://example.com/careers',
            canonicalPageUrl: null,
            pageTitle: 'Careers',
            jsonLdScripts: [],
            lowConfidenceCount: 0,
            blockedByWall: null,
            candidates: [
              {
                url: 'https://example.com/jobs/job-1',
                canonicalUrl: 'https://example.com/jobs/job-1',
                urlKind: 'job_detail' as const,
                verifiedJobId: 'job-1',
                title: 'Backend Engineer',
                companyHint: 'Example',
                locationHint: 'Remote',
                confidence: 0.9,
                evidence: ['Verified job ID'],
              },
              {
                url: 'https://example.com/jobs/job-2',
                canonicalUrl: 'https://example.com/jobs/job-2',
                urlKind: 'job_detail' as const,
                verifiedJobId: 'job-2',
                title: 'Frontend Engineer',
                companyHint: 'Example',
                locationHint: 'Remote',
                confidence: 0.9,
                evidence: ['Verified job ID'],
              },
            ],
          },
          pagination: { kind: 'none' as const, label: null, nextPageUrl: null, confidence: 0, evidence: [] },
        })),
        advancePagination: vi.fn(async () => ({
          outcome: { action: 'none' as const, nextPageUrl: null, newCandidateCount: 0, controlUsed: null, stopReason: null },
          snapshot: {
            pageUrl: 'https://example.com/careers',
            canonicalPageUrl: null,
            pageTitle: 'Careers',
            jsonLdScripts: [],
            lowConfidenceCount: 0,
            blockedByWall: null,
            candidates: [],
          },
          pagination: { kind: 'none' as const, label: null, nextPageUrl: null, confidence: 0, evidence: [] },
        })),
      },
    });

    expect(result.jobsDiscovered).toBe(2);
    expect(result.inventoryStatus).toBe('incomplete');
    expect(result.detailStatus).toBe('partial');
    expect(result.state).toBe('incomplete');
    expect(result.remainingQueueCount).toBe(0);
    expect(await loadAllDiscoveredJobs(db)).toHaveLength(2);
  });

  it('10. Caps rejection samples at 200 while retaining uncapped aggregate counters and protecting bookmarks', async () => {
    const db = new JobMatchDatabase({ indexedDB, IDBKeyRange }, `phase10-6-rej-${Date.now()}`);
    dbsToDelete.push(db);

    let counters: Record<string, Record<string, number>> = {};
    for (let i = 0; i < MAX_REJECTION_SAMPLES_PER_SCAN + 15; i++) {
      counters = incrementRejectionCounter(counters, 'dom_listing', 'company_profile');
      await recordRejectionSample(
        {
          id: `rej-${i}`,
          scanId: 's-rej',
          sanitizedUrl: `https://example.com/companies/c-${i}`,
          canonicalUrl: `https://example.com/companies/c-${i}`,
          sourceChannel: 'dom_listing',
          stage: 'post_detail',
          classification: 'company_profile',
          reason: 'Company profile',
          rejectedAt: new Date().toISOString(),
        },
        db,
      );
    }

    expect(counters.dom_listing?.company_profile).toBe(MAX_REJECTION_SAMPLES_PER_SCAN + 15);
    expect(await loadRejectionSamples('s-rej', db)).toHaveLength(MAX_REJECTION_SAMPLES_PER_SCAN);

    const savedJob = normalizeDiscoveredJob({
      scanId: 's-rej',
      companyName: 'Example',
      title: 'Saved Engineer',
      originalUrl: 'https://example.com/jobs/saved-1',
      location: 'Remote',
      employmentType: 'full-time',
      department: null,
      descriptionHtmlOrText: 'Build APIs.',
      publishedAt: null,
      sourceAts: 'generic',
      sourceRecordId: 'saved-1',
      sourceMetadata: {},
      nowIso: new Date().toISOString(),
    });
    await upsertDiscoveredJobsBatch([savedJob], db);
    await saveJobBookmark({ job: savedJob }, db);
    await upsertApplicationRecord({ job: savedJob, status: 'preparing' }, db);

    await deleteDiscoveredJobsByIds([savedJob.id], db);
    expect(await loadAllDiscoveredJobs(db)).toHaveLength(1);
    expect(await loadAllSavedJobs(db)).toHaveLength(1);
  });
});
