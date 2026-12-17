import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { deduplicateDiscoveredJobs } from '../../src/core/crawler/deduplication/deduplicate-jobs';
import { applyJobFilters } from '../../src/core/crawler/filtering/job-filters';
import { normalizeDiscoveredJob } from '../../src/core/crawler/normalization/normalize-job';
import { DEFAULT_SCAN_FILTERS } from '../../src/core/crawler/types/scan';
import { JobMatchDatabase } from '../../src/storage/database';
import {
  loadJobsForScan,
  recoverInterruptedScans,
  saveScanSession,
  upsertDiscoveredJobsBatch,
} from '../../src/storage/scan-repository';
import { detectAtsPortal } from '../../src/core/crawler/detection/ats-detector';

describe('Crawler Performance Benchmark (500+ listings)', () => {
  it('normalizes, deduplicates, filters, batch-persists 550 listings and recovers scan state cleanly', async () => {
    const db = new JobMatchDatabase({ indexedDB, IDBKeyRange }, `test-crawler-perf-${Date.now()}`);
    await db.open();

    const now = '2026-12-17T12:00:00.000Z';
    const scanId = 'perf-scan-550';
    const detection = detectAtsPortal({ url: 'https://boards.greenhouse.io/perftest' });

    const start = performance.now();

    // 550 raw records including 50 duplicates
    const rawNormalized = Array.from({ length: 550 }, (_, i) => {
      const uniqueIdx = i < 500 ? i : i - 500;
      return normalizeDiscoveredJob({
        scanId,
        companyName: 'PerfTest',
        title: `Software Engineer ${uniqueIdx}`,
        originalUrl: `https://boards.greenhouse.io/perftest/jobs/${uniqueIdx}?utm_source=test`,
        location: uniqueIdx % 2 === 0 ? 'Bengaluru, India' : 'Remote',
        employmentType: uniqueIdx % 4 === 0 ? 'Internship' : 'Full-time',
        department: 'Engineering',
        descriptionHtmlOrText: '<p>Build backend systems</p>',
        publishedAt: now,
        sourceAts: 'greenhouse',
        sourceRecordId: String(uniqueIdx),
        sourceMetadata: {},
        nowIso: now,
      });
    });

    const deduped = deduplicateDiscoveredJobs(rawNormalized);
    const filtered = applyJobFilters(deduped.uniqueJobs, DEFAULT_SCAN_FILTERS);
    await upsertDiscoveredJobsBatch(filtered.jobs, db);

    await saveScanSession(
      {
        scanId,
        portalOrigin: 'https://boards.greenhouse.io',
        portalUrl: 'https://boards.greenhouse.io/perftest',
        atsDetection: detection,
        filters: DEFAULT_SCAN_FILTERS,
        startedAt: now,
        finishedAt: null,
        updatedAt: now,
        state: 'enumerating',
        statusMessage: 'Running',
        jobsDiscovered: deduped.uniqueJobs.length,
        jobsRetained: filtered.retainedCount,
        duplicateCount: deduped.duplicateCount,
        failedRequestCount: 0,
        sourcesAttempted: ['Greenhouse'],
        sourcesCompleted: [],
        robotsStatus: 'allowed',
        stopReason: null,
        completenessStatus: 'partial',
        cursorState: { nextOffset: 500, pageIndex: 5, knownTotal: 500 },
      },
      db,
    );

    const recovered = await recoverInterruptedScans(db);
    const loaded = await loadJobsForScan(scanId, db);
    const elapsedMs = performance.now() - start;

    console.info(
      `[Crawler Benchmark] 550 raw -> ${deduped.uniqueJobs.length} unique, ${deduped.duplicateCount} duplicates, persisted & recovered in ${elapsedMs.toFixed(2)} ms`,
    );

    expect(deduped.uniqueJobs).toHaveLength(500);
    expect(deduped.duplicateCount).toBe(50);
    expect(filtered.retainedCount).toBe(500);
    expect(loaded).toHaveLength(500);
    expect(recovered).toBe(1);

    db.close();
  });
});
