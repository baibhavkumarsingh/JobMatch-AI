import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import { deduplicateDiscoveredJobs } from '../../src/core/crawler/deduplication/deduplicate-jobs';
import { extractPageDomSnapshot } from '../../src/core/crawler/dom/dom-job-discovery';
import { applyJobFilters } from '../../src/core/crawler/filtering/job-filters';
import { sanitizeJobHtmlToLines } from '../../src/core/crawler/generic/jd-extractor';
import { normalizeDiscoveredJob } from '../../src/core/crawler/normalization/normalize-job';
import { DEFAULT_SCAN_FILTERS } from '../../src/core/crawler/types/scan';
import { JobMatchDatabase } from '../../src/storage/database';
import { loadJobsForScan, upsertDiscoveredJobsBatch } from '../../src/storage/scan-repository';

describe('Phase 5 Generic Performance Benchmark (500+ listings)', () => {
  const createdDbs: JobMatchDatabase[] = [];

  afterEach(async () => {
    for (const db of createdDbs.splice(0)) {
      db.close();
      await db.delete().catch(() => {});
    }
  });

  it('extracts DOM candidates, normalizes, deduplicates, sanitizes HTML, and persists 550 listings efficiently', async () => {
    const itemsHtml = Array.from({ length: 550 }, (_, idx) => {
      const id = idx % 500;
      return `<li class="job-card"><a href="/jobs/swe-${id}">Software Engineer ${id}</a><span class="location">Remote</span></li>`;
    }).join('\n');

    const doc = new DOMParser().parseFromString(
      `<html><body><ul class="jobs">${itemsHtml}</ul></body></html>`,
      'text/html',
    );
    const db = new JobMatchDatabase({ indexedDB, IDBKeyRange }, `perf-generic-${Date.now()}`);
    createdDbs.push(db);
    await db.open();

    const sampleHtml = '<h2>Requirements</h2><ul><li>Python, SQL, FastAPI, PostgreSQL.</li></ul>';
    const startMs = performance.now();

    const snapshot = extractPageDomSnapshot(doc, 'https://careers.example.com/jobs');
    const nowIso = new Date().toISOString();
    const stubs = snapshot.candidates.map((cand) => {
      const cleanLines = sanitizeJobHtmlToLines(sampleHtml);
      return normalizeDiscoveredJob({
        scanId: 'perf-generic-550',
        companyName: 'ExampleCorp',
        title: cand.title ?? 'Engineer',
        originalUrl: cand.url,
        location: cand.locationHint,
        department: null,
        descriptionHtmlOrText: cleanLines.join('\n'),
        publishedAt: null,
        sourceAts: 'generic',
        sourceRecordId: null,
        sourceMetadata: { confidence: cand.confidence },
        nowIso,
      });
    });

    // Add 50 duplicate candidates (e.g. overlapping sitemap/JSON-LD discoveries) to benchmark deduplicateDiscoveredJobs
    const extraDupes = stubs.slice(0, 50).map((s) => ({
      ...s,
      originalUrl: `${s.originalUrl}?utm_source=sitemap`,
    }));

    const deduped = deduplicateDiscoveredJobs([...stubs, ...extraDupes]);
    const filtered = applyJobFilters(deduped.uniqueJobs, DEFAULT_SCAN_FILTERS);
    await upsertDiscoveredJobsBatch(filtered.jobs, db);
    const persisted = await loadJobsForScan('perf-generic-550', db);

    const elapsedMs = performance.now() - startMs;
    console.info(
      `[Phase 5 Generic Benchmark] 550 DOM links + 50 overlapping sitemap stubs -> ${deduped.uniqueJobs.length} unique, ${persisted.length} persisted in ${elapsedMs.toFixed(2)} ms`,
    );

    expect(snapshot.candidates.length).toBe(500);
    expect(deduped.uniqueJobs.length).toBe(500);
    expect(deduped.duplicateCount).toBe(50);
    expect(persisted.length).toBe(500);
    expect(elapsedMs).toBeLessThan(3000);
  });
});
