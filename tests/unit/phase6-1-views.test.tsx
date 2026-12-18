import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../entrypoints/sidepanel/App';
import { JobResultsDashboard } from '../../src/components/dashboard/JobResultsDashboard';
import { normalizeDiscoveredJob } from '../../src/core/crawler/normalization/normalize-job';
import type { ScanSessionRecord } from '../../src/core/crawler/types/scan';
import { DEFAULT_SCAN_FILTERS } from '../../src/core/crawler/types/scan';
import { evaluateAndRankDiscoveredJobs } from '../../src/core/matching/job-evaluation-service';
import * as transport from '../../src/core/messaging/transport';
import { bucketizeEvaluatedJobs } from '../../src/core/results/results-filter';
import {
  APPLICATION_STATUSES,
  DEFAULT_RESULTS_FILTER_CRITERIA,
} from '../../src/core/results/types';
import { upsertApplicationRecord } from '../../src/storage/applications-repository';
import { getDatabase } from '../../src/storage/database';
import { saveParsedProfileBundle } from '../../src/storage/resume-repository';
import { saveJobBookmark } from '../../src/storage/saved-jobs-repository';
import { saveScanSession, upsertDiscoveredJobsBatch } from '../../src/storage/scan-repository';
import { buildJuniorCandidateBundle } from '../fixtures/matching-fixtures';

describe('Phase 6.1 Dedicated Views: Applications, Scan History, Detail View, Comparison & 1000-Job Render Benchmark', () => {
  beforeEach(async () => {
    vi.restoreAllMocks();
    const db = getDatabase();
    if (!db.isOpen()) await db.open();
    await Promise.all([
      db.candidateProfiles.clear(),
      db.resumeDocuments.clear(),
      db.skillEvidence.clear(),
      db.extractionMetadata.clear(),
      db.discoveredJobs.clear(),
      db.scanSessions.clear(),
      db.savedJobs.clear(),
      db.applicationRecords.clear(),
    ]);

    const now = new Date().toISOString();
    vi.spyOn(transport, 'sendExtensionMessage').mockResolvedValue({
      ok: true,
      respondedAt: now,
      data: {
        overallOk: true,
        checkedAt: now,
        browserTarget: 'chrome',
        background: { ok: true, status: 'healthy', message: 'SW OK', timestamp: now },
        offscreen: { ok: true, status: 'healthy', message: 'Offscreen OK', timestamp: now },
        extensionStorage: { ok: true, status: 'healthy', message: 'Storage OK', timestamp: now },
      },
    });
  });

  function makeJob(id: string, title: string, url: string, scanId: string, desc: string) {
    const rec = normalizeDiscoveredJob({
      scanId,
      companyName: 'Orion Labs',
      title,
      originalUrl: url,
      location: 'Bengaluru, India',
      country: 'India',
      workArrangement: 'hybrid',
      employmentType: 'full-time',
      department: 'Engineering',
      descriptionHtmlOrText: desc,
      publishedAt: null,
      sourceAts: 'greenhouse',
      sourceRecordId: id,
      sourceMetadata: {},
      nowIso: '2026-12-17T10:00:00.000Z',
    });
    return { ...rec, id };
  }

  function makeScan(scanId: string, state: ScanSessionRecord['state'], origin: string): ScanSessionRecord {
    const now = '2026-12-17T10:00:00.000Z';
    return {
      scanId,
      portalOrigin: origin,
      portalUrl: `${origin}/jobs`,
      atsDetection: {
        platform: 'greenhouse',
        confidence: 'high',
        status: 'detected',
        evidence: [],
        boardToken: 'orion',
        adapterAvailable: true,
        requiredOrigins: [origin],
      },
      filters: DEFAULT_SCAN_FILTERS,
      startedAt: now,
      finishedAt: state === 'paused' ? null : now,
      updatedAt: now,
      state,
      statusMessage: `Scan is ${state}`,
      jobsDiscovered: 5,
      jobsRetained: 3,
      duplicateCount: 1,
      failedRequestCount: state === 'error' ? 2 : 0,
      descriptionsExtracted: 2,
      incompleteDescriptions: 1,
      matchedJobsCount: 2,
      sourcesAttempted: ['Greenhouse'],
      sourcesCompleted: state === 'completed' ? ['Greenhouse'] : [],
      robotsStatus: state === 'blocked' ? 'disallowed' : 'allowed',
      stopReason: state === 'blocked' ? 'HTTP 403 Blocked' : state === 'error' ? 'Network timeout' : null,
      completenessStatus: state === 'completed' ? 'complete' : 'partial',
      cursorState: { nextOffset: 0, pageIndex: 0, knownTotal: 5 },
    };
  }

  it('exercises Dedicated Applications View (8 statuses, filtering, sorting, notes) and prevents saved-only bookmarks appearing there', async () => {
    const job1 = makeJob(
      'app-j1',
      'Backend Developer A',
      'https://orion.example/jobs/1',
      'scan-1',
      '<p>Python and SQL required.</p>',
    );
    const job2 = makeJob(
      'app-j2',
      'Backend Developer B',
      'https://orion.example/jobs/2',
      'scan-1',
      '<p>FastAPI required.</p>',
    );
    const savedOnly = makeJob(
      'saved-only-3',
      'Saved Not Applied Role',
      'https://orion.example/jobs/3',
      'scan-1',
      '<p>TypeScript required.</p>',
    );

    await upsertDiscoveredJobsBatch([job1, job2, savedOnly]);
    await saveJobBookmark({ job: savedOnly }); // Only bookmarked, NOT tracked as application

    await upsertApplicationRecord({
      job: job1,
      status: 'preparing',
      nextActionDate: '2026-12-28',
      notes: 'Tailoring project bullets',
    });
    await upsertApplicationRecord({
      job: job2,
      status: 'interview',
      appliedAt: '2026-12-15',
      nextActionDate: '2026-12-19',
      notes: 'System design round',
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('kpi-saved-jobs')).toHaveTextContent('1');
      expect(screen.getByTestId('kpi-submitted-apps')).toHaveTextContent('1');
    });

    // Navigate to Dedicated Applications view
    fireEvent.click(screen.getByRole('button', { name: /Applications \(2\)/ }));
    const appsSection = screen.getByTestId('applications-section');
    expect(within(appsSection).getByTestId('application-card-app-j1')).toBeInTheDocument();
    expect(within(appsSection).getByTestId('application-card-app-j2')).toBeInTheDocument();
    // Saved-but-not-applied bookmark does NOT show up as an application
    expect(within(appsSection).queryByTestId('application-card-saved-only-3')).toBeNull();
    expect(within(appsSection).getByTestId('notes-indicator-app-j1')).toHaveTextContent('Has Notes');

    // Filter dropdown offers all 8 statuses
    const statusFilter = within(appsSection).getByLabelText('Filter by Status');
    expect(within(statusFilter).getAllByRole('option')).toHaveLength(1 + APPLICATION_STATUSES.length);
    fireEvent.change(statusFilter, { target: { value: 'interview' } });
    expect(within(appsSection).queryByTestId('application-card-app-j1')).toBeNull();
    expect(within(appsSection).getByTestId('application-card-app-j2')).toBeInTheDocument();

    // Reset filter and test Next-Action Date sorting (2026-12-19 comes before 2026-12-28)
    fireEvent.change(statusFilter, { target: { value: 'all' } });
    fireEvent.change(within(appsSection).getByLabelText('Sort By'), {
      target: { value: 'next_action_asc' },
    });
    const renderedIds = Array.from(appsSection.querySelectorAll('[data-testid^="application-card-"]')).map(
      (el) => el.getAttribute('data-testid'),
    );
    expect(renderedIds).toEqual(['application-card-app-j2', 'application-card-app-j1']);
  });

  it('exercises Dedicated Scan History View (all statuses, inspect details, delete with confirmation without losing jobs/bookmarks)', async () => {
    const job1 = makeJob('scan-j1', 'Backend Role', 'https://orion.example/jobs/10', 'scan-completed', '<p>Python required</p>');
    await upsertDiscoveredJobsBatch([job1]);
    await saveJobBookmark({ job: job1 });

    await saveScanSession(makeScan('scan-completed', 'completed', 'https://orion.example'));
    await saveScanSession(makeScan('scan-incomplete', 'incomplete', 'https://beta.example'));
    await saveScanSession(makeScan('scan-blocked', 'blocked', 'https://gamma.example'));
    await saveScanSession(makeScan('scan-cancelled', 'cancelled', 'https://delta.example'));
    await saveScanSession(makeScan('scan-paused', 'paused', 'https://epsilon.example'));
    await saveScanSession(makeScan('scan-error', 'error', 'https://zeta.example'));

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Scan History \(6\)/ })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Scan History \(6\)/ }));

    const historySection = screen.getByTestId('scan-history-section');
    const statuses = within(historySection)
      .getAllByTestId('scan-history-status')
      .map((s) => s.textContent?.trim());
    expect(statuses).toEqual(
      expect.arrayContaining(['Completed', 'Incomplete', 'Blocked', 'Cancelled', 'Paused', 'Failed']),
    );

    // Open Scan Details
    const completedItem = within(historySection).getByTestId('scan-history-item-scan-completed');
    fireEvent.click(within(completedItem).getByRole('button', { name: 'Open Scan Details' }));
    expect(within(historySection).getByTestId('scan-detail-panel')).toHaveTextContent(
      'Scan Detail: https://orion.example/jobs',
    );

    // Remove Scan Record with confirmation -> must NOT delete discovered job or saved bookmark
    fireEvent.click(within(completedItem).getByRole('button', { name: 'Remove Scan Record' }));
    fireEvent.click(within(completedItem).getByRole('button', { name: 'Confirm Remove' }));

    await waitFor(() => {
      expect(within(historySection).queryByTestId('scan-history-item-scan-completed')).toBeNull();
    });
    // KPI Total Jobs (1) and Saved Jobs (1) remain completely intact!
    fireEvent.click(screen.getByRole('button', { name: 'Overview' }));
    await waitFor(() => {
      expect(screen.getByTestId('kpi-total-jobs')).toHaveTextContent('1');
      expect(screen.getByTestId('kpi-saved-jobs')).toHaveTextContent('1');
    });
  });

  it('exercises Detailed Job View and Real 4-Job + >4 Rejection Comparison Workflow', async () => {
    const bundle = buildJuniorCandidateBundle();
    await saveParsedProfileBundle({
      documentMeta: {
        fileName: bundle.document.fileName,
        fileType: bundle.document.fileType,
        mimeType: bundle.document.mimeType,
        fileSizeBytes: bundle.document.fileSizeBytes,
        pageCount: bundle.document.pageCount,
        extractedCharCount: bundle.document.extractedCharCount,
        isLikelyScanned: false,
      },
      fields: bundle.profile.fields,
      skillEvidence: bundle.skillEvidence.map(({ profileId: _p, updatedAt: _u, ...rest }) => rest),
      warnings: [],
      parserEngine: 'pdfjs-dist',
    });

    const jobs = [1, 2, 3, 4, 5].map((n) =>
      makeJob(
        `cmp-j${n}`,
        `Backend Engineer ${n}`,
        `https://orion.example/jobs/cmp-${n}`,
        'scan-cmp',
        `<h2>Responsibilities</h2><p>Optimize SQLite composite indexes and Python services.</p><h2>Requirements</h2><p>Required: Python, SQL, B.Tech Computer Science, CGPA 7.5. 0-1 years experience.</p><h2>Preferred</h2><p>FastAPI</p>`,
      ),
    );
    await upsertDiscoveredJobsBatch(jobs);

    render(<App />);
    await waitFor(() => {
      expect(screen.getByTestId('kpi-total-jobs')).toHaveTextContent('5');
    });
    fireEvent.click(screen.getByRole('button', { name: /Find Jobs \(5\)/ }));

    // Open Detailed Job View from Job 1
    fireEvent.click(
      within(screen.getByTestId('job-card-cmp-j1')).getByRole('button', { name: 'View Details' }),
    );
    const detail = screen.getByTestId('job-detail-view');
    expect(within(detail).getByTestId('detail-technical-match')).toHaveTextContent('Required Skills');
    expect(within(detail).getByTestId('detail-technical-match')).toHaveTextContent('Preferred Skills');
    expect(within(detail).getByTestId('detail-evidence-excerpts')).toHaveTextContent('QueryPulse');
    expect(within(detail).getByTestId('detail-eligibility-gates')).toHaveTextContent('Eligible');
    expect(within(detail).getByTestId('detail-full-description')).toHaveTextContent(
      'SQLite composite indexes',
    );
    expect(within(detail).getByTestId('detail-completeness')).toHaveTextContent('Missing / Unknown Fields');

    // Return back to Workspace
    fireEvent.click(within(detail).getByRole('button', { name: '← Back' }));

    // Select 4 jobs for comparison, then attempt a 5th -> blocked with notice
    for (const id of ['cmp-j1', 'cmp-j2', 'cmp-j3', 'cmp-j4']) {
      fireEvent.click(
        within(screen.getByTestId(`job-card-${id}`)).getByRole('button', { name: 'Compare' }),
      );
    }
    fireEvent.click(
      within(screen.getByTestId('job-card-cmp-j5')).getByRole('button', { name: 'Compare' }),
    );
    expect(screen.getByText(/Maximum of 4 jobs can be compared side by side/i)).toBeInTheDocument();

    // Open Comparison View directly via shortcut
    fireEvent.click(screen.getByRole('button', { name: 'Open Compare (4)' }));
    const cmpWrap = screen.getByTestId('comparison-table-wrap');
    expect(cmpWrap).toHaveTextContent('Description Completeness');
    expect(cmpWrap).toHaveTextContent('Evidence Quality');
    expect(cmpWrap).toHaveTextContent('CGPA');

    // Remove 3 jobs -> reverts cleanly to placeholder when < 2 left
    for (const n of [1, 2, 3]) {
      fireEvent.click(
        within(cmpWrap).getByRole('button', {
          name: `Remove Backend Engineer ${n} from comparison`,
        }),
      );
    }
    expect(screen.getByTestId('comparison-placeholder')).toBeInTheDocument();
  });

  it('renders actual JobResultsDashboard cleanly with 1,000 evaluated jobs and measures render time', () => {
    const bundle = buildJuniorCandidateBundle();
    const rawJobs = Array.from({ length: 1000 }, (_, i) =>
      makeJob(
        `ui-perf-${i}`,
        `Backend Engineer ${i}`,
        `https://orion.example/jobs/uip-${i}`,
        'scan-uip',
        '<h2>Requirements</h2><p>Python, SQL. 0-1 years experience.</p>',
      ),
    );
    const evaluated = evaluateAndRankDiscoveredJobs(rawJobs, bundle, [], []);
    const buckets = bucketizeEvaluatedJobs(evaluated);

    const t0 = performance.now();
    render(
      <JobResultsDashboard
        allJobs={evaluated}
        filteredJobs={evaluated}
        buckets={buckets}
        scans={[]}
        filters={DEFAULT_RESULTS_FILTER_CRITERIA}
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
    const renderMs = performance.now() - t0;

    console.info(
      `[Phase 6.1 UI Render Benchmark] Actual JobResultsDashboard render with 1,000 jobs: ${renderMs.toFixed(2)} ms`,
    );

    expect(screen.getByText('Ranked Job Results (1000 / 1000)')).toBeInTheDocument();
    expect(renderMs).toBeLessThan(1500);
  });
});
