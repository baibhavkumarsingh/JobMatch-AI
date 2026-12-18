import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { JobResultsDashboard } from '../../src/components/dashboard/JobResultsDashboard';
import { detectAtsPortal } from '../../src/core/crawler/detection/ats-detector';
import { extractPageDomSnapshot } from '../../src/core/crawler/dom/dom-job-discovery';
import { runGenericPortalScan } from '../../src/core/crawler/generic/generic-discovery';
import {
  normalizeTitleForClassification,
  validateJobCandidate,
} from '../../src/core/crawler/generic/job-vacancy-validator';
import { normalizeDiscoveredJob } from '../../src/core/crawler/normalization/normalize-job';
import type { DiscoveredJobRecord } from '../../src/core/crawler/types/job';
import type { ScanSessionRecord } from '../../src/core/crawler/types/scan';
import { DEFAULT_SCAN_FILTERS } from '../../src/core/crawler/types/scan';
import { evaluateAndRankDiscoveredJobs } from '../../src/core/matching/job-evaluation-service';
import type { ResultsBuckets, ResultsFilterCriteria } from '../../src/core/results/types';
import { upsertApplicationRecord } from '../../src/storage/applications-repository';
import { JobMatchDatabase } from '../../src/storage/database';
import { saveJobBookmark } from '../../src/storage/saved-jobs-repository';
import {
  deleteDiscoveredJobsByIds,
  loadAllDiscoveredJobs,
  loadJobsForScan,
  loadScanSession,
  saveScanSession,
  upsertDiscoveredJobsBatch,
} from '../../src/storage/scan-repository';
import { buildJuniorCandidateBundle } from '../fixtures/matching-fixtures';

function buildYcSession(scanId: string): ScanSessionRecord {
  const now = new Date().toISOString();
  return {
    scanId,
    portalOrigin: 'https://www.ycombinator.com',
    portalUrl: 'https://www.ycombinator.com/jobs/',
    atsDetection: detectAtsPortal({ url: 'https://www.ycombinator.com/jobs/' }),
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

describe('Phase 10.4.4: YC directory validation, bucket separation & failed request diagnostics', () => {
  it('1 & 2 & 3. Rejects YC category and informational titles with |, -, and — suffixes', () => {
    const cases = [
      'Software Engineer jobs at Y Combinator startups | Y Combinator',
      'Software Engineer jobs at Y Combinator startups - Y Combinator',
      'Software Engineer jobs at Y Combinator startups — Y Combinator',
      'About Y Combinator Jobs ATS | Y Combinator',
    ];

    for (const title of cases) {
      const res = validateJobCandidate({
        title,
        url: 'https://www.ycombinator.com/jobs/software-engineer-directory',
        urlKind: 'job_detail',
        descriptionHint:
          'Many YC startups are seeing breakout growth and are actively hiring for software engineers across the world.',
      });
      expect(res.classification).toBe('category_or_editorial');
    }

    expect(normalizeTitleForClassification('Backend Engineer | Y Combinator')).toBe('Backend Engineer');
  });

  it('4. Long marketing descriptions cannot independently produce an accepted vacancy', () => {
    const res = validateJobCandidate({
      title: 'Explore Startup Opportunities',
      url: 'https://www.ycombinator.com/opportunities',
      urlKind: 'job_detail',
      descriptionHint:
        'Join thousands of founders building the future of technology, climate, healthcare, and enterprise software with world-class teams around the globe today and tomorrow.',
    });
    expect(res.classification).toBe('unverified_link');
  });

  it('5 & 6 & 7. Accepts genuine YC vacancies, About Us JDs, and generic-URL jobs with JD evidence', () => {
    const ycRes = validateJobCandidate({
      title: 'Backend Engineer',
      companyHint: 'Pump.co',
      locationHint: 'San Francisco, CA',
      url: 'https://www.ycombinator.com/companies/pump/jobs/777-backend-engineer',
      urlKind: 'job_detail',
    });
    expect(ycRes.classification).toBe('confirmed_vacancy');

    const genericUrlRes = validateJobCandidate({
      title: 'Platform Engineer',
      url: 'https://example.com/careers/open-position',
      urlKind: 'job_detail',
      descriptionHint:
        'About Us: We build developer tools. Responsibilities: Build scalable cloud services. Requirements: 2+ years of experience with TypeScript.',
    });
    expect(genericUrlRes.classification).toBe('probable_vacancy');
  });

  it('8 & 9 & 10. Enforces final validation across sitemap/DOM/fallback, avoids persisting rejected records, and preserves saved/applications', async () => {
    const db = new JobMatchDatabase(undefined, `yc-10-4-4-${Date.now()}`);
    const session = buildYcSession('scan-yc-10-4-4');
    await saveScanSession(session, db);

    const savedJob = normalizeDiscoveredJob({
      scanId: 'older-scan',
      companyName: 'Coris',
      title: 'Backend Engineer',
      originalUrl: 'https://www.ycombinator.com/companies/coris/jobs/105-backend-engineer',
      location: 'Remote',
      employmentType: 'full-time',
      department: null,
      descriptionHtmlOrText: 'Responsibilities: Build APIs.',
      publishedAt: null,
      sourceAts: 'generic',
      sourceRecordId: '105',
      sourceMetadata: {},
      nowIso: new Date().toISOString(),
    });
    const trackedJob = normalizeDiscoveredJob({
      scanId: 'older-scan',
      companyName: 'Vouch',
      title: 'Senior Software Engineer',
      originalUrl: 'https://www.ycombinator.com/companies/vouch/jobs/104-senior-software-engineer',
      location: 'Remote',
      employmentType: 'full-time',
      department: null,
      descriptionHtmlOrText: 'Responsibilities: Build systems.',
      publishedAt: null,
      sourceAts: 'generic',
      sourceRecordId: '104',
      sourceMetadata: {},
      nowIso: new Date().toISOString(),
    });
    await upsertDiscoveredJobsBatch([savedJob, trackedJob], db);
    await saveJobBookmark({ job: savedJob }, db);
    await upsertApplicationRecord({ job: trackedJob, status: 'interview' }, db);

    const dirHtml = `
      <html>
        <head><title>Software Engineer jobs at Y Combinator startups | Y Combinator</title></head>
        <body><main>
          <h1>Software Engineer jobs at Y Combinator startups</h1>
          <p>Many YC startups are seeing breakout growth and are actively hiring for software engineers. Find top YC companies.</p>
        </main></body>
      </html>
    `;

    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/robots.txt')) {
        return new Response('Sitemap: https://www.ycombinator.com/sitemap.xml\n', { status: 200 });
      }
      if (url.endsWith('/sitemap.xml')) {
        return new Response(
          `<urlset>
             <url><loc>https://www.ycombinator.com/jobs/software-engineer-directory</loc></url>
           </urlset>`,
          { status: 200, headers: { 'content-type': 'application/xml' } },
        );
      }
      return new Response(dirHtml, { status: 200, headers: { 'content-type': 'text/html' } });
    });

    const completed = await runGenericPortalScan({
      initialSession: session,
      fetchFn,
      persistence: {
        saveSession: (s) => saveScanSession(s, db),
        loadSession: (id) => loadScanSession(id, db),
        upsertJobsBatch: (jobs) => upsertDiscoveredJobsBatch(jobs, db),
        loadJobsForScan: (id) => loadJobsForScan(id, db),
        deleteJobsByIds: (ids) => deleteDiscoveredJobsByIds(ids, db),
      },
    });

    expect(completed.jobsDiscovered).toBe(0);
    const allStored = await loadAllDiscoveredJobs(db);
    expect(allStored.map((j) => j.id).sort()).toEqual([savedJob.id, trackedJob.id].sort());

    document.body.innerHTML = `
      <main>
        <div class="job-card">
          <a href="https://www.ycombinator.com/jobs/software-engineer-directory">Software Engineer jobs at Y Combinator startups | Y Combinator</a>
        </div>
      </main>
    `;
    expect(extractPageDomSnapshot(document, 'https://www.ycombinator.com/jobs/').candidates).toHaveLength(0);
    await db.delete();
  });

  it('11 & 12. Keeps fetch completeness independent from evaluation sufficiency and separates Awaiting Profile vs Insufficient JD Data', () => {
    const profile = buildJuniorCandidateBundle();
    const nonTechJob = normalizeDiscoveredJob({
      scanId: 'scan-1',
      companyName: 'Acme',
      title: 'Office Coordinator',
      originalUrl: 'https://www.ycombinator.com/companies/acme/jobs/1-office-coordinator',
      location: 'Remote',
      employmentType: 'full-time',
      department: null,
      descriptionHtmlOrText:
        'Responsibilities: Coordinate office supplies and travel logistics. Requirements: 1+ years of administrative experience and strong communication skills.',
      publishedAt: null,
      sourceAts: 'generic',
      sourceRecordId: '1',
      sourceMetadata: {},
      nowIso: new Date().toISOString(),
    });

    // With profile -> evaluation runs, status is insufficient_data (Insufficient JD Data), even though description is complete
    const withProfileEval = evaluateAndRankDiscoveredJobs([nonTechJob], profile, [], [], null)[0]!;
    expect(nonTechJob.completenessStatus).toBe('complete');
    expect(withProfileEval.evaluation?.technicalMatch.status).toBe('insufficient_data');

    const filters: ResultsFilterCriteria = {
      searchQuery: '',
      country: 'all',
      employmentType: 'all',
      workArrangement: 'all',
      experienceFilter: 'all',
      eligibilityFilter: 'all',
      minMatchScore: 0,
      scanIdFilter: 'all',
    };

    const { unmount } = render(
      <JobResultsDashboard
        allJobs={[withProfileEval]}
        filteredJobs={[withProfileEval]}
        buckets={{
          strongMatches: [],
          potentialMatches: [],
          notEligibleOrPoor: [],
          insufficientData: [withProfileEval],
          unscored: [],
        }}
        scans={[]}
        filters={filters}
        compareIds={[]}
        compareNotice={null}
        hasProfile={true}
        onChangeFilters={() => {}}
        onResetFilters={() => {}}
        onToggleSave={() => {}}
        onStartTracking={() => {}}
        onOpenDetail={() => {}}
        onToggleCompare={() => {}}
      />,
    );
    expect(screen.getByText(/Insufficient JD Data/)).toBeInTheDocument();
    expect(screen.getByTestId('card-insufficient-reason')).toBeInTheDocument();
    unmount();

    // Without profile -> Awaiting Profile bucket
    const withoutProfileItem = evaluateAndRankDiscoveredJobs([nonTechJob], null, [], [], null)[0]!;
    render(
      <JobResultsDashboard
        allJobs={[withoutProfileItem]}
        filteredJobs={[withoutProfileItem]}
        buckets={{
          strongMatches: [],
          potentialMatches: [],
          notEligibleOrPoor: [],
          insufficientData: [],
          unscored: [withoutProfileItem],
        }}
        scans={[]}
        filters={filters}
        compareIds={[]}
        compareNotice={null}
        hasProfile={false}
        onChangeFilters={() => {}}
        onResetFilters={() => {}}
        onToggleSave={() => {}}
        onStartTracking={() => {}}
        onOpenDetail={() => {}}
        onToggleCompare={() => {}}
      />,
    );
    expect(screen.getByText(/Awaiting Profile/)).toBeInTheDocument();
  });

  it('13. Caps failedRequestSamples at 15 and strips query strings/tokens', async () => {
    const session = buildYcSession('scan-yc-fail-samples');
    const candidates = Array.from({ length: 18 }, (_, i) => ({
      url: `https://www.ycombinator.com/companies/co-${i}/jobs/${100 + i}-engineer?token=secret-${i}#frag`,
      canonicalUrl: `https://www.ycombinator.com/companies/co-${i}/jobs/${100 + i}-engineer`,
      urlKind: 'job_detail' as const,
      verifiedJobId: String(100 + i),
      title: `Software Engineer ${i}`,
      companyHint: `Company ${i}`,
      locationHint: 'Remote',
      confidence: 0.9,
      evidence: ['Verified job ID'],
    }));

    const completed = await runGenericPortalScan({
      initialSession: session,
      fetchFn: vi.fn(async () => new Response('Server Error', { status: 500 })),
      persistence: {
        saveSession: vi.fn(async () => {}),
        loadSession: vi.fn(async () => session),
        upsertJobsBatch: vi.fn(async () => {}),
        loadJobsForScan: vi.fn(async () => []),
      },
      tabDomBridge: {
        extractCurrentPage: vi.fn(async () => ({
          snapshot: {
            pageUrl: 'https://www.ycombinator.com/jobs/',
            canonicalPageUrl: null,
            pageTitle: 'YC Jobs',
            jsonLdScripts: [],
            lowConfidenceCount: 0,
            blockedByWall: null,
            candidates,
          },
          pagination: { kind: 'none' as const, label: null, nextPageUrl: null, confidence: 0, evidence: [] },
        })),
        advancePagination: vi.fn(async () => ({
          outcome: { action: 'none' as const, nextPageUrl: null, newCandidateCount: 0, controlUsed: null, stopReason: null },
          snapshot: {
            pageUrl: 'https://www.ycombinator.com/jobs/',
            canonicalPageUrl: null,
            pageTitle: 'YC Jobs',
            jsonLdScripts: [],
            lowConfidenceCount: 0,
            blockedByWall: null,
            candidates: [],
          },
          pagination: { kind: 'none' as const, label: null, nextPageUrl: null, confidence: 0, evidence: [] },
        })),
      },
    });

    expect(completed.failedRequestCount).toBe(18);
    expect(completed.failedRequestSamples).toHaveLength(15);
    expect(completed.failedRequestSamples?.[0]?.status).toBe(500);
    expect(completed.failedRequestSamples?.[0]?.url).not.toContain('token=secret');
    expect(completed.failedRequestSamples?.[0]?.url).not.toContain('#frag');
  }, 20000);
});
