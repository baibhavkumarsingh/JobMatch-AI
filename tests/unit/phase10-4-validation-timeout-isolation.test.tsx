import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { JobResultsDashboard } from '../../src/components/dashboard/JobResultsDashboard';
import { ScanOrchestrator } from '../../src/core/background/scan-orchestrator';
import { detectAtsPortal } from '../../src/core/crawler/detection/ats-detector';
import { extractPageDomSnapshot } from '../../src/core/crawler/dom/dom-job-discovery';
import { runGenericPortalScan } from '../../src/core/crawler/generic/generic-discovery';
import {
  cleanMarketingBoilerplate,
  validateJobCandidate,
} from '../../src/core/crawler/generic/job-vacancy-validator';
import { normalizeDiscoveredJob } from '../../src/core/crawler/normalization/normalize-job';
import type { DiscoveredJobRecord } from '../../src/core/crawler/types/job';
import type { ScanSessionRecord } from '../../src/core/crawler/types/scan';
import { DEFAULT_SCAN_FILTERS } from '../../src/core/crawler/types/scan';
import type { ResultsBuckets, ResultsFilterCriteria } from '../../src/core/results/types';

function buildTestSession(scanId: string, portalUrl: string, jobsRetained = 0): ScanSessionRecord {
  const now = new Date().toISOString();
  return {
    scanId,
    portalOrigin: new URL(portalUrl).origin,
    portalUrl,
    atsDetection: detectAtsPortal({ url: portalUrl }),
    filters: DEFAULT_SCAN_FILTERS,
    startedAt: now,
    finishedAt: now,
    updatedAt: now,
    state: 'completed',
    statusMessage: 'Completed',
    jobsDiscovered: jobsRetained,
    jobsRetained,
    duplicateCount: 0,
    failedRequestCount: 0,
    sourcesAttempted: ['Generic (dom_listings)'],
    sourcesCompleted: ['Generic (dom_listings)'],
    robotsStatus: 'allowed',
    stopReason: null,
    completenessStatus: 'complete',
    cursorState: { nextOffset: 0, pageIndex: 0, knownTotal: null },
  };
}

function buildTestJob(id: string, scanId: string, title: string, companyName: string): DiscoveredJobRecord {
  return normalizeDiscoveredJob({
    scanId,
    companyName,
    title,
    originalUrl: `https://example.com/jobs/${id}`,
    location: 'Remote',
    employmentType: 'full-time',
    department: null,
    descriptionHtmlOrText: 'Build production TypeScript services.',
    publishedAt: null,
    sourceAts: 'generic',
    sourceRecordId: id,
    sourceMetadata: {},
    nowIso: new Date().toISOString(),
  });
}

describe('Phase 10.4: Job validation, timeout/persistence, scan isolation & rejection samples', () => {
  it('1. Rejects Wellfound category/editorial pages while accepting genuine individual vacancies', () => {
    const editorialTitles = [
      'Blockchain Startups That Are Hiring',
      'Companies Hiring Amidst Layoffs',
      'Crypto Startups To Watch Out For',
      'Data analyst jobs at startups',
      'Jobs in India',
      'Junior Software Engineer Jobs',
    ];

    for (const title of editorialTitles) {
      const res = validateJobCandidate({
        title,
        url: `https://wellfound.com/jobs/${title.toLowerCase().replace(/\s+/g, '-')}`,
        urlKind: 'job_detail',
      });
      expect(res.classification).toBe('category_or_editorial');
    }

    const validRes = validateJobCandidate({
      title: 'Software Engineer',
      url: 'https://wellfound.com/jobs/2984512-software-engineer',
      urlKind: 'job_detail',
      companyHint: 'Acme AI',
      locationHint: 'Bengaluru, India',
      experienceHint: '1 - 3 Years',
    });
    expect(validRes.classification).toBe('confirmed_vacancy');

    document.body.innerHTML = `
      <main>
        <a href="https://wellfound.com/discover/blog/blockchain-startups-that-are-hiring">Blockchain Startups That Are Hiring</a>
        <a href="https://wellfound.com/jobs/in/india">Jobs in India</a>
        <a href="https://wellfound.com/jobs/data-analyst-jobs-at-startups">Data analyst jobs at startups</a>
        <div class="job-card" data-job-id="WF-2984512">
          <a href="https://wellfound.com/jobs/2984512-software-engineer">Software Engineer</a>
          <div class="company">Acme AI</div>
          <div class="location">Bengaluru, India</div>
          <div class="work-experience">1 - 3 Years</div>
        </div>
      </main>
    `;

    const snap = extractPageDomSnapshot(document, 'https://wellfound.com/jobs');
    expect(snap.candidates).toHaveLength(1);
    expect(snap.candidates[0]?.title).toBe('Software Engineer');
    expect(snap.diagnostics?.rejectedByReason.category_or_editorial).toBeGreaterThanOrEqual(2);

    const cleaned = cleanMarketingBoilerplate(
      'Sign up to apply. Build scalable APIs with TypeScript and Node.js. Create a job alert.',
    );
    expect(cleaned).toBe('Build scalable APIs with TypeScript and Node.js.');
  });

  it('2. StartScan with waitForCompletion=false returns immediately without 30s UI timeout', async () => {
    let resolveFetch!: (res: Response) => void;
    const slowFetch = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const orchestrator = new ScanOrchestrator({ fetchFn: slowFetch });
    const startMs = performance.now();
    const res = await orchestrator.startScan({
      portalUrl: 'https://www.amazon.jobs/en/search',
      filters: DEFAULT_SCAN_FILTERS,
      hasPermission: true,
      allowGeneric: true,
      waitForCompletion: false,
    });
    const elapsed = performance.now() - startMs;

    expect(res.ok).toBe(true);
    expect(elapsed).toBeLessThan(1000);

    // Resolve slow fetch cleanly so background promise settles
    resolveFetch?.(new Response('', { status: 404 }));
  });

  it('3. Incremental persistence saves discovered jobs before detail-page interruption', async () => {
    const upsertedBatches: number[] = [];
    const session = buildTestSession('scan-amz-1', 'https://www.amazon.jobs/en/search');
    session.state = 'discovering';
    session.finishedAt = null;

    const persistence = {
      saveSession: vi.fn(async () => {}),
      loadSession: vi.fn(async () => {
        // Pause during detail extraction right after incremental upsert has already run
        return upsertedBatches.length > 0 ? { ...session, state: 'paused' as const } : session;
      }),
      upsertJobsBatch: vi.fn(async (jobs: readonly DiscoveredJobRecord[]) => {
        upsertedBatches.push(jobs.length);
      }),
      loadJobsForScan: vi.fn(async () => []),
    };

    const result = await runGenericPortalScan({
      initialSession: session,
      fetchFn: vi.fn(async () => new Response('', { status: 404 })),
      persistence,
      tabDomBridge: {
        extractCurrentPage: vi.fn(async () => ({
          snapshot: {
            pageUrl: 'https://www.amazon.jobs/en/search',
            canonicalPageUrl: null,
            pageTitle: 'Amazon Jobs',
            jsonLdScripts: [],
            lowConfidenceCount: 0,
            blockedByWall: null,
            candidates: [
              {
                url: 'https://www.amazon.jobs/en/jobs/2849101/software-dev',
                canonicalUrl: 'https://www.amazon.jobs/en/jobs/2849101/software-dev',
                urlKind: 'job_detail' as const,
                verifiedJobId: '2849101',
                title: 'Software Development Engineer',
                companyHint: 'Amazon',
                locationHint: 'Bengaluru, India',
                confidence: 0.9,
                evidence: ['Verified job ID'],
              },
            ],
          },
          pagination: {
            kind: 'none' as const,
            label: null,
            nextPageUrl: null,
            confidence: 0,
            evidence: [],
          },
        })),
        advancePagination: vi.fn(async () => ({
          outcome: {
            action: 'none' as const,
            nextPageUrl: null,
            newCandidateCount: 0,
            controlUsed: null,
            stopReason: null,
          },
          snapshot: {
            pageUrl: 'https://www.amazon.jobs/en/search',
            canonicalPageUrl: null,
            pageTitle: 'Amazon Jobs',
            jsonLdScripts: [],
            lowConfidenceCount: 0,
            blockedByWall: null,
            candidates: [],
          },
          pagination: {
            kind: 'none' as const,
            label: null,
            nextPageUrl: null,
            confidence: 0,
            evidence: [],
          },
        })),
      },
    });

    expect(result.state).toBe('paused');
    expect(upsertedBatches[0]).toBe(1);
  });

  it('4. Scan isolation in JobResultsDashboard clearly distinguishes selected scan vs all stored jobs', () => {
    const wellfoundScan = buildTestSession('scan-wf', 'https://wellfound.com/jobs', 2);
    const amazonScan = buildTestSession('scan-amz', 'https://www.amazon.jobs/en/search', 0);

    const wfJobs = [
      buildTestJob('wf-1', 'scan-wf', 'Frontend Engineer', 'Startup A'),
      buildTestJob('wf-2', 'scan-wf', 'Backend Engineer', 'Startup B'),
    ].map((job) => ({
      job,
      extractedDetails: null,
      evaluation: null,
      preferenceAlignment: null,
      isStale: false,
      savedRecord: null,
      applicationRecord: null,
      matchedSkills: [],
      missingSkills: [],
      relevantProjects: [],
      experienceRequirementText: null,
    }));

    const emptyBuckets: ResultsBuckets = {
      strongMatches: [],
      potentialMatches: [],
      notEligibleOrPoor: [],
      insufficientData: [],
      unscored: [],
    };
    const scanFilters: ResultsFilterCriteria = {
      searchQuery: '',
      country: 'all',
      employmentType: 'all',
      workArrangement: 'all',
      experienceFilter: 'all',
      eligibilityFilter: 'all',
      minMatchScore: 0,
      scanIdFilter: 'scan-amz',
    };

    render(
      <JobResultsDashboard
        allJobs={wfJobs}
        filteredJobs={[]}
        buckets={emptyBuckets}
        scans={[amazonScan, wellfoundScan]}
        filters={scanFilters}
        compareIds={[]}
        compareNotice={null}
        onChangeFilters={() => {}}
        onResetFilters={() => {}}
        onToggleSave={() => {}}
        onStartTracking={() => {}}
        onOpenDetail={() => {}}
        onToggleCompare={() => {}}
      />,
    );

    const scopeSummary = screen.getByTestId('scan-scope-summary');
    expect(scopeSummary.textContent).toContain('Selected Scan:');
    expect(scopeSummary.textContent).toContain('https://www.amazon.jobs');
    expect(scopeSummary.textContent).toContain('0 job(s) in scan');
    expect(scopeSummary.textContent).toContain('2 total stored');
    expect(screen.queryByText('Frontend Engineer')).toBeNull();
  });

  it('5. Captures bounded, email-redacted rejectionSamples in domDiagnostics', () => {
    document.body.innerHTML = `
      <main>
        <div class="job-card">
          <div class="location">Contact hr@example.com for Bengaluru role</div>
          <button>Apply</button>
        </div>
      </main>
    `;

    const snap = extractPageDomSnapshot(document, 'https://career.infosys.com/jobs?countrycode=IN');
    const samples = snap.diagnostics?.rejectionSamples ?? [];

    expect(samples.length).toBeGreaterThanOrEqual(1);
    expect(samples.length).toBeLessThanOrEqual(5);
    expect(samples[0]?.reason).toBe('missing_title');
    expect(samples[0]?.tag).toBe('div');
    expect(samples[0]?.classes).toContain('job-card');
    expect(samples[0]?.textPreview).toContain('[redacted-email]');
    expect(samples[0]?.textPreview).not.toContain('hr@example.com');
  });
});
