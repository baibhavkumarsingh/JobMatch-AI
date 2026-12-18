import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { JobResultsDashboard } from '../../src/components/dashboard/JobResultsDashboard';
import { detectAtsPortal } from '../../src/core/crawler/detection/ats-detector';
import { extractPageDomSnapshot } from '../../src/core/crawler/dom/dom-job-discovery';
import { runGenericPortalScan } from '../../src/core/crawler/generic/generic-discovery';
import {
  hasVacancyDescriptionSignals,
  validateJobCandidate,
} from '../../src/core/crawler/generic/job-vacancy-validator';
import { scoreJobUrlCandidate } from '../../src/core/crawler/generic/sitemap-parser';
import { normalizeDiscoveredJob } from '../../src/core/crawler/normalization/normalize-job';
import type { DiscoveredJobRecord } from '../../src/core/crawler/types/job';
import type { ScanSessionRecord } from '../../src/core/crawler/types/scan';
import { DEFAULT_SCAN_FILTERS } from '../../src/core/crawler/types/scan';
import { evaluateAndRankDiscoveredJobs } from '../../src/core/matching/job-evaluation-service';
import type { ResultsBuckets, ResultsFilterCriteria } from '../../src/core/results/types';
import { buildJuniorCandidateBundle } from '../fixtures/matching-fixtures';
import { upsertApplicationRecord } from '../../src/storage/applications-repository';
import { JobMatchDatabase } from '../../src/storage/database';
import {
  computePreferencesRevision,
  computeProfileRevision,
  recalculateStoredEvaluationsLocally,
  saveEvaluationsBatch,
} from '../../src/storage/evaluations-repository';
import { saveJobBookmark } from '../../src/storage/saved-jobs-repository';
import {
  deleteDiscoveredJobsByIds,
  loadAllDiscoveredJobs,
  loadJobsForScan,
  loadScanSession,
  saveScanSession,
  upsertDiscoveredJobsBatch,
} from '../../src/storage/scan-repository';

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

describe('Phase 10.4.3: YC residual false positives, named vacancies & stale evaluation freshness', () => {
  it('1 & 2. Rejects YC category/editorial and informational ATS pages in validator, DOM, and sitemap', () => {
    expect(
      validateJobCandidate({
        title: 'Software Engineer jobs at Y Combinator startups',
        url: 'https://www.ycombinator.com/jobs/role/software-engineer',
      }).classification,
    ).toBe('category_or_editorial');

    expect(
      validateJobCandidate({
        title: 'About Y Combinator Jobs ATS',
        url: 'https://www.ycombinator.com/jobs/ats',
      }).classification,
    ).toBe('category_or_editorial');

    expect(scoreJobUrlCandidate('https://www.ycombinator.com/jobs/ats')).toBeLessThan(0);
    expect(
      scoreJobUrlCandidate('https://www.ycombinator.com/jobs/software-engineer-jobs-at-y-combinator-startups'),
    ).toBeLessThan(0);

    document.body.innerHTML = `
      <main>
        <div class="job-card">
          <a href="https://www.ycombinator.com/jobs/role/software-engineer">Software Engineer jobs at Y Combinator startups</a>
        </div>
        <div class="job-card">
          <a href="https://www.ycombinator.com/jobs/ats">About Y Combinator Jobs ATS</a>
        </div>
      </main>
    `;

    const snap = extractPageDomSnapshot(document, 'https://www.ycombinator.com/jobs/');
    expect(snap.candidates).toHaveLength(0);
  });

  it('3. Protects the 5 genuine named YC vacancies and jobs beginning with About Us', () => {
    const namedVacancies = [
      {
        title: 'Applications Engineer',
        company: 'Polymath Robotics',
        url: 'https://www.ycombinator.com/companies/polymath-robotics/jobs/101-applications-engineer',
      },
      {
        title: 'Senior Platform Engineer',
        company: 'Omnistrate',
        url: 'https://www.ycombinator.com/companies/omnistrate/jobs/102-senior-platform-engineer',
      },
      {
        title: 'Head of Engineering',
        company: 'Dripos',
        url: 'https://www.ycombinator.com/companies/dripos/jobs/103-head-of-engineering',
      },
      {
        title: 'Senior Software Engineer',
        company: 'Vouch',
        url: 'https://www.ycombinator.com/companies/vouch/jobs/104-senior-software-engineer',
      },
      {
        title: 'Backend Engineer',
        company: 'Coris',
        url: 'https://www.ycombinator.com/companies/coris/jobs/105-backend-engineer',
      },
    ];

    for (const v of namedVacancies) {
      const res = validateJobCandidate({
        title: v.title,
        companyHint: v.company,
        locationHint: 'San Francisco, CA',
        url: v.url,
        urlKind: 'job_detail',
      });
      expect(res.classification).toBe('confirmed_vacancy');
    }

    const jdWithAboutUs =
      'About Us: Dripos builds software for coffee shops. Responsibilities: Lead backend engineering and mentor teams. Requirements: 5+ years of experience with TypeScript and PostgreSQL.';
    expect(hasVacancyDescriptionSignals(null, jdWithAboutUs)).toBe(true);
  });

  it('4 & 5. Rejects company profile without vacancy while accepting individual job links on company page', () => {
    document.body.innerHTML = `
      <main>
        <a href="https://www.ycombinator.com/companies/vouch">Vouch: Insurance and risk management tools</a>
        <div class="job-card" data-job-id="vouch-104">
          <a href="https://www.ycombinator.com/companies/vouch/jobs/104-senior-software-engineer">Senior Software Engineer</a>
          <div class="company">Vouch</div>
          <div class="location">San Francisco, CA</div>
        </div>
      </main>
    `;

    const snap = extractPageDomSnapshot(document, 'https://www.ycombinator.com/companies/vouch');
    expect(snap.candidates).toHaveLength(1);
    expect(snap.candidates[0]?.title).toBe('Senior Software Engineer');
  });

  it('6. Preserves saved bookmarks and application records during rejection cleanup', async () => {
    const db = new JobMatchDatabase(undefined, `yc-cleanup-preserve-${Date.now()}`);
    const now = new Date().toISOString();

    const savedJob = normalizeDiscoveredJob({
      scanId: 'scan-1',
      companyName: 'Vouch',
      title: 'Saved Role',
      originalUrl: 'https://www.ycombinator.com/companies/vouch/jobs/1',
      location: 'Remote',
      employmentType: 'full-time',
      department: null,
      descriptionHtmlOrText: 'Build APIs.',
      publishedAt: null,
      sourceAts: 'generic',
      sourceRecordId: '1',
      sourceMetadata: {},
      nowIso: now,
    });
    const trackedJob = normalizeDiscoveredJob({
      scanId: 'scan-1',
      companyName: 'Coris',
      title: 'Tracked Role',
      originalUrl: 'https://www.ycombinator.com/companies/coris/jobs/2',
      location: 'Remote',
      employmentType: 'full-time',
      department: null,
      descriptionHtmlOrText: 'Build APIs.',
      publishedAt: null,
      sourceAts: 'generic',
      sourceRecordId: '2',
      sourceMetadata: {},
      nowIso: now,
    });
    const unbookmarkedRejected = normalizeDiscoveredJob({
      scanId: 'scan-1',
      companyName: null,
      title: 'About Y Combinator Jobs ATS',
      originalUrl: 'https://www.ycombinator.com/jobs/ats',
      location: null,
      employmentType: null,
      department: null,
      descriptionHtmlOrText: null,
      publishedAt: null,
      sourceAts: 'generic',
      sourceRecordId: null,
      sourceMetadata: {},
      nowIso: now,
    });

    await upsertDiscoveredJobsBatch([savedJob, trackedJob, unbookmarkedRejected], db);
    await saveJobBookmark({ job: savedJob }, db);
    await upsertApplicationRecord({ job: trackedJob, status: 'applied' }, db);

    await deleteDiscoveredJobsByIds([savedJob.id, trackedJob.id, unbookmarkedRejected.id], db);

    const remaining = await loadAllDiscoveredJobs(db);
    expect(remaining.map((j) => j.id).sort()).toEqual([savedJob.id, trackedJob.id].sort());
    await db.delete();
  });

  it('7. Clearly labels Evaluation Stale in UI and refreshes revisions on recalculation', async () => {
    const db = new JobMatchDatabase(undefined, `yc-stale-recalc-${Date.now()}`);
    const profile = buildJuniorCandidateBundle();
    const job = normalizeDiscoveredJob({
      scanId: 'scan-yc',
      companyName: 'Coris',
      title: 'Backend Engineer',
      originalUrl: 'https://www.ycombinator.com/companies/coris/jobs/105-backend-engineer',
      location: 'Remote',
      employmentType: 'full-time',
      department: null,
      descriptionHtmlOrText: 'Responsibilities: Build TypeScript backend services. Requirements: 1+ years experience.',
      publishedAt: null,
      sourceAts: 'generic',
      sourceRecordId: '105',
      sourceMetadata: {},
      nowIso: new Date().toISOString(),
    });
    await upsertDiscoveredJobsBatch([job], db);

    const initialEval = evaluateAndRankDiscoveredJobs([job], profile, [], [], null)[0]!;
    await saveEvaluationsBatch(
      [
        {
          jobId: job.id,
          scanId: job.scanId,
          canonicalUrl: job.canonicalUrl,
          profileRevision: 'old-profile-rev',
          preferencesRevision: computePreferencesRevision(null),
          stale: true,
          staleReason: 'Candidate profile updated.',
          evaluation: initialEval.evaluation!,
          preferenceAlignment: initialEval.preferenceAlignment!,
          matchedSkills: initialEval.matchedSkills,
          missingSkills: initialEval.missingSkills,
          relevantProjects: initialEval.relevantProjects,
          experienceRequirementText: initialEval.experienceRequirementText,
          evaluatedAt: new Date().toISOString(),
        },
      ],
      db,
    );

    const emptyBuckets: ResultsBuckets = {
      strongMatches: [],
      potentialMatches: [
        {
          ...initialEval,
          isStale: true,
          staleReason: 'Candidate profile updated.',
        },
      ],
      notEligibleOrPoor: [],
      insufficientData: [],
      unscored: [],
    };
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

    const onRecalc = vi.fn();
    render(
      <JobResultsDashboard
        allJobs={[{ ...initialEval, isStale: true, staleReason: 'Candidate profile updated.' }]}
        filteredJobs={[{ ...initialEval, isStale: true, staleReason: 'Candidate profile updated.' }]}
        buckets={emptyBuckets}
        scans={[]}
        filters={filters}
        compareIds={[]}
        compareNotice={null}
        staleCount={1}
        onRecalculateStale={onRecalc}
        onChangeFilters={() => {}}
        onResetFilters={() => {}}
        onToggleSave={() => {}}
        onStartTracking={() => {}}
        onOpenDetail={() => {}}
        onToggleCompare={() => {}}
      />,
    );

    expect(screen.getByTestId('card-stale-badge').textContent).toBe('Evaluation Stale');
    expect(screen.getByTestId('results-stale-banner').textContent).toContain(
      'the job listings themselves are unchanged',
    );

    const recalcResult = await recalculateStoredEvaluationsLocally(
      { jobs: [job], profile, preferences: null },
      db,
    );
    expect(recalcResult.recalculatedCount).toBe(1);
    const refreshed = await db.jobEvaluations.get(job.id);
    expect(refreshed?.stale).toBe(false);
    expect(refreshed?.profileRevision).toBe(computeProfileRevision(profile));
    await db.delete();
  });

  it('8. Resuming an interrupted scan deduplicates existing jobs without losing persisted results', async () => {
    const db = new JobMatchDatabase(undefined, `yc-resume-dedup-${Date.now()}`);
    const session = buildYcSession('scan-yc-resume');
    await saveScanSession(session, db);

    const existingJob = normalizeDiscoveredJob({
      scanId: session.scanId,
      companyName: 'Coris',
      title: 'Backend Engineer',
      originalUrl: 'https://www.ycombinator.com/companies/coris/jobs/105-backend-engineer',
      location: 'Remote',
      employmentType: 'full-time',
      department: null,
      descriptionHtmlOrText: 'Responsibilities: Build TypeScript APIs. Requirements: 1+ years experience.',
      publishedAt: null,
      sourceAts: 'generic',
      sourceRecordId: '105',
      sourceMetadata: {},
      nowIso: new Date().toISOString(),
    });
    await upsertDiscoveredJobsBatch([existingJob], db);

    const resumed = await runGenericPortalScan({
      initialSession: { ...session, state: 'enumerating' },
      fetchFn: vi.fn(async () => new Response('', { status: 404 })),
      persistence: {
        saveSession: (s) => saveScanSession(s, db),
        loadSession: (id) => loadScanSession(id, db),
        upsertJobsBatch: (jobs) => upsertDiscoveredJobsBatch(jobs, db),
        loadJobsForScan: (id) => loadJobsForScan(id, db),
        deleteJobsByIds: (ids) => deleteDiscoveredJobsByIds(ids, db),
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
            candidates: [
              {
                url: 'https://www.ycombinator.com/companies/coris/jobs/105-backend-engineer',
                canonicalUrl: 'https://www.ycombinator.com/companies/coris/jobs/105-backend-engineer',
                urlKind: 'job_detail' as const,
                verifiedJobId: '105',
                title: 'Backend Engineer',
                companyHint: 'Coris',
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

    expect(resumed.duplicateCount).toBe(1);
    expect(await loadAllDiscoveredJobs(db)).toHaveLength(1);
    await db.delete();
  });
});
