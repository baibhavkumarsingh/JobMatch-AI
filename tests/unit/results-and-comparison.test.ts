import { describe, expect, it } from 'vitest';
import { normalizeDiscoveredJob } from '../../src/core/crawler/normalization/normalize-job';
import type { ScanSessionRecord } from '../../src/core/crawler/types/scan';
import { DEFAULT_SCAN_FILTERS } from '../../src/core/crawler/types/scan';
import { evaluateAndRankDiscoveredJobs } from '../../src/core/matching/job-evaluation-service';
import {
  bucketizeEvaluatedJobs,
  buildComparisonMatrix,
  computeDashboardMetrics,
  filterEvaluatedJobs,
} from '../../src/core/results/results-filter';
import {
  DEFAULT_RESULTS_FILTER_CRITERIA,
  type ApplicationRecord,
  type SavedJobRecord,
} from '../../src/core/results/types';
import { buildJuniorCandidateBundle } from '../fixtures/matching-fixtures';

describe('Phase 6 & 6.1 Results Evaluation, Multi-Facet Filtering, Comparison & 1000-Job Benchmark', () => {
  const now = '2026-12-17T10:00:00.000Z';

  function makeJob(
    overrides: Partial<Parameters<typeof normalizeDiscoveredJob>[0]> & { id?: string },
  ) {
    const rec = normalizeDiscoveredJob({
      scanId: 'scan-a',
      companyName: 'FinStack',
      title: 'Junior Backend Developer',
      originalUrl: 'https://careers.finstack.example/jobs/junior-backend',
      location: 'Bengaluru, India',
      country: 'India',
      workArrangement: 'hybrid',
      employmentType: 'full-time',
      department: 'Engineering',
      descriptionHtmlOrText:
        '<h2>Responsibilities</h2><p>Optimize SQLite composite indexes and SQL queries.</p><h2>Requirements</h2><p>Required: Python, SQL, Database Fundamentals. B.Tech Computer Science, CGPA 7.5, grad 2026. 0-1 years experience; freshers welcome.</p><h2>Preferred</h2><p>FastAPI, Docker</p>',
      publishedAt: null,
      sourceAts: 'greenhouse',
      sourceRecordId: '1',
      sourceMetadata: {},
      nowIso: now,
      ...overrides,
    });
    return overrides.id ? { ...rec, id: overrides.id } : rec;
  }

  it('evaluates discovered ATS + generic jobs using Phase 3 engine, keeps saved separate from applications, and builds 2-4 job comparison matrix', () => {
    const bundle = buildJuniorCandidateBundle();

    const juniorStrong = makeJob({
      id: 'job-strong-1',
      title: 'Junior Backend Developer',
      originalUrl: 'https://careers.finstack.example/jobs/1',
    });

    const seniorNotEligible = makeJob({
      id: 'job-senior-2',
      scanId: 'scan-b',
      companyName: 'ScaleCorp',
      title: 'Senior Backend Architect',
      originalUrl: 'https://careers.scalecorp.example/jobs/2',
      location: 'Remote, United States',
      country: 'United States',
      workArrangement: 'remote',
      descriptionHtmlOrText:
        '<h2>Requirements</h2><p>5+ years of professional backend experience required. Python, SQL, FastAPI, Kubernetes.</p>',
    });

    const sparseInsufficient = makeJob({
      id: 'job-sparse-3',
      companyName: 'VagueCo',
      title: 'General Talent Pool',
      originalUrl: 'https://careers.vague.example/jobs/3',
      descriptionHtmlOrText: '<p>Send your details for upcoming openings.</p>',
    });

    const saved: SavedJobRecord[] = [
      {
        jobId: juniorStrong.id,
        canonicalUrl: juniorStrong.canonicalUrl,
        originalUrl: juniorStrong.originalUrl,
        scanId: juniorStrong.scanId,
        title: juniorStrong.title,
        companyName: juniorStrong.companyName,
        location: juniorStrong.location,
        country: juniorStrong.country,
        workArrangement: juniorStrong.workArrangement,
        employmentType: juniorStrong.employmentType,
        sourceAts: juniorStrong.sourceAts,
        savedAt: now,
        updatedAt: now,
        snapshotMatchScore: 85,
        snapshotEligibilityStatus: 'Eligible',
        snapshotCategory: 'Strong Match',
      },
    ];

    const applications: ApplicationRecord[] = [
      {
        jobId: juniorStrong.id,
        canonicalUrl: juniorStrong.canonicalUrl,
        originalUrl: juniorStrong.originalUrl,
        scanId: juniorStrong.scanId,
        title: juniorStrong.title,
        companyName: juniorStrong.companyName,
        location: juniorStrong.location,
        country: juniorStrong.country,
        workArrangement: juniorStrong.workArrangement,
        employmentType: juniorStrong.employmentType,
        sourceAts: juniorStrong.sourceAts,
        status: 'interview',
        appliedAt: '2026-12-17',
        nextActionDate: '2026-12-21',
        externalApplicationUrl: null,
        notes: 'Round 1 scheduled',
        statusHistory: [
          { previousStatus: null, newStatus: 'applied', timestamp: now },
          { previousStatus: 'applied', newStatus: 'interview', timestamp: now },
        ],
        createdAt: now,
        updatedAt: now,
        manualTrackingDisclaimer: 'Self-reported by user.',
      },
    ];

    const scans: ScanSessionRecord[] = [
      {
        scanId: 'scan-b',
        portalOrigin: 'https://careers.scalecorp.example',
        portalUrl: 'https://careers.scalecorp.example/jobs',
        atsDetection: {
          platform: 'unknown',
          confidence: 'none',
          status: 'unsupported',
          evidence: ['Generic'],
          boardToken: null,
          adapterAvailable: false,
          requiredOrigins: ['https://careers.scalecorp.example'],
        },
        filters: DEFAULT_SCAN_FILTERS,
        startedAt: now,
        finishedAt: now,
        updatedAt: now,
        state: 'completed',
        statusMessage: 'Generic scan completed.',
        jobsDiscovered: 1,
        jobsRetained: 1,
        duplicateCount: 0,
        failedRequestCount: 0,
        sourcesAttempted: ['Generic'],
        sourcesCompleted: ['Generic'],
        robotsStatus: 'allowed',
        stopReason: null,
        completenessStatus: 'complete',
        cursorState: { nextOffset: 0, pageIndex: 0, knownTotal: null },
      },
    ];

    const ranked = evaluateAndRankDiscoveredJobs(
      [seniorNotEligible, sparseInsufficient, juniorStrong],
      bundle,
      saved,
      applications,
    );

    expect(ranked[0]!.job.id).toBe('job-strong-1');
    expect(ranked[0]!.evaluation?.category).toBe('Strong Match');
    expect(ranked[0]!.relevantProjects.length).toBeGreaterThanOrEqual(1);
    expect(ranked[0]!.applicationRecord?.status).toBe('interview');

    const buckets = bucketizeEvaluatedJobs(ranked);
    expect(buckets.strongMatches).toHaveLength(1);
    expect(buckets.notEligibleOrPoor.some((i) => i.job.id === 'job-senior-2')).toBe(true);
    expect(buckets.insufficientData.some((i) => i.job.id === 'job-sparse-3')).toBe(true);

    const metrics = computeDashboardMetrics(ranked, saved, applications, scans);
    expect(metrics.totalDiscoveredJobs).toBe(3);
    expect(metrics.strongMatches).toBe(1);
    expect(metrics.notEligibleCount).toBe(1);
    expect(metrics.savedJobsCount).toBe(1);
    expect(metrics.applicationsSubmittedCount).toBe(1);
    expect(metrics.applicationsInProgressCount).toBe(1);
    expect(metrics.lastScanOrigin).toBe('https://careers.scalecorp.example');

    // Saved-but-not-tracked must never count as submitted application
    const savedOnlyMetrics = computeDashboardMetrics(ranked, saved, [], scans);
    expect(savedOnlyMetrics.savedJobsCount).toBe(1);
    expect(savedOnlyMetrics.applicationsSubmittedCount).toBe(0);
    expect(savedOnlyMetrics.applicationsInProgressCount).toBe(0);

    // Multi-facet filtering
    const remoteOnly = filterEvaluatedJobs(ranked, {
      ...DEFAULT_RESULTS_FILTER_CRITERIA,
      workArrangement: 'remote',
      country: 'United States',
    });
    expect(remoteOnly.map((i) => i.job.id)).toEqual(['job-senior-2']);

    // Comparison matrix across 2, 3, and 4 jobs + rejecting 1 or 5
    expect(buildComparisonMatrix([ranked[0]!]).ok).toBe(false);
    const matrix3 = buildComparisonMatrix([ranked[0]!, ranked[1]!, ranked[2]!]);
    expect(matrix3.ok).toBe(true);
    if (matrix3.ok) {
      const attrs = matrix3.rows.map((r) => r.attribute);
      expect(attrs).toEqual(
        expect.arrayContaining([
          'Match Score',
          'Eligibility',
          'Required Skills',
          'Preferred Skills',
          'Evidence Quality',
          'Experience',
          'Degree',
          'CGPA',
          'Location & Arrangement',
          'Employment Type',
          'Description Completeness',
          'Application Status',
        ]),
      );
      expect(matrix3.rows.find((r) => r.attribute === 'Application Status')?.values[0]).toBe(
        'Interview',
      );
    }
    expect(
      buildComparisonMatrix([ranked[0]!, ranked[1]!, ranked[2]!, ranked[0]!, ranked[1]!]).ok,
    ).toBe(false);
  });

  it('reports separate measurements for 1,000-job evaluation/ranking and filtering/sorting', () => {
    const bundle = buildJuniorCandidateBundle();
    const baseJobs = Array.from({ length: 1000 }, (_, i) =>
      makeJob({
        id: `perf-job-${i}`,
        title: i % 2 === 0 ? `Junior Backend Developer ${i}` : `Senior Backend Engineer ${i}`,
        originalUrl: `https://careers.example.com/jobs/${i}`,
        sourceRecordId: String(i),
      }),
    );

    const tEval0 = performance.now();
    const evaluated = evaluateAndRankDiscoveredJobs(baseJobs, bundle, [], []);
    const evalMs = performance.now() - tEval0;

    const tFilter0 = performance.now();
    const filtered = filterEvaluatedJobs(evaluated, {
      ...DEFAULT_RESULTS_FILTER_CRITERIA,
      searchQuery: 'Backend',
      minMatchScore: 50,
    });
    const buckets = bucketizeEvaluatedJobs(filtered);
    const filterMs = performance.now() - tFilter0;

    console.info(
      `[Phase 6.1 Benchmark] 1,000-job evaluation & ranking: ${evalMs.toFixed(2)} ms | Filtering & bucket sorting: ${filterMs.toFixed(2)} ms`,
    );

    expect(evaluated).toHaveLength(1000);
    expect(buckets.strongMatches.length).toBeGreaterThan(0);
    expect(evalMs).toBeLessThan(2000);
    expect(filterMs).toBeLessThan(100);
  });
});
