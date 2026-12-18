import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../entrypoints/sidepanel/App';
import { normalizeDiscoveredJob } from '../../src/core/crawler/normalization/normalize-job';
import { DEFAULT_SCAN_FILTERS } from '../../src/core/crawler/types/scan';
import * as transport from '../../src/core/messaging/transport';
import { getDatabase } from '../../src/storage/database';
import { saveParsedProfileBundle } from '../../src/storage/resume-repository';
import { saveScanSession, upsertDiscoveredJobsBatch } from '../../src/storage/scan-repository';
import { buildJuniorCandidateBundle } from '../fixtures/matching-fixtures';

describe('Phase 6 Main Dashboard, Ranked Results, Bookmarks, Applications & Comparison UI', () => {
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

  it('displays live IndexedDB KPIs keeping bookmarks separate from submitted applications, compares jobs, and filters results', async () => {
    const now = '2026-12-17T11:00:00.000Z';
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

    await saveScanSession({
      scanId: 'scan-ui-p6',
      portalOrigin: 'https://careers.acme.example',
      portalUrl: 'https://careers.acme.example/jobs',
      atsDetection: {
        platform: 'greenhouse',
        confidence: 'high',
        status: 'detected',
        evidence: ['Greenhouse'],
        boardToken: 'acme',
        adapterAvailable: true,
        requiredOrigins: ['https://careers.acme.example'],
      },
      filters: DEFAULT_SCAN_FILTERS,
      startedAt: now,
      finishedAt: now,
      updatedAt: now,
      state: 'completed',
      statusMessage: 'Completed 2 jobs',
      jobsDiscovered: 2,
      jobsRetained: 2,
      duplicateCount: 0,
      failedRequestCount: 0,
      sourcesAttempted: ['Greenhouse'],
      sourcesCompleted: ['Greenhouse'],
      robotsStatus: 'allowed',
      stopReason: null,
      completenessStatus: 'complete',
      cursorState: { nextOffset: 0, pageIndex: 0, knownTotal: 2 },
    });

    const jobJunior = normalizeDiscoveredJob({
      scanId: 'scan-ui-p6',
      companyName: 'Acme Corp',
      title: 'Junior Backend Developer',
      originalUrl: 'https://careers.acme.example/jobs/junior-dev',
      location: 'Bengaluru, India',
      country: 'India',
      workArrangement: 'hybrid',
      employmentType: 'full-time',
      department: 'Engineering',
      descriptionHtmlOrText:
        '<h2>Responsibilities</h2><p>Optimize SQLite composite indexes and SQL queries.</p><h2>Requirements</h2><p>Required: Python, SQL, Database Fundamentals. B.Tech Computer Science, CGPA 7.5, grad 2026. 0-1 years experience; freshers welcome.</p><h2>Preferred</h2><p>FastAPI, Docker</p>',
      publishedAt: null,
      sourceAts: 'greenhouse',
      sourceRecordId: 'J1',
      sourceMetadata: {},
      nowIso: now,
    });

    const jobSenior = normalizeDiscoveredJob({
      scanId: 'scan-ui-p6',
      companyName: 'Acme Corp',
      title: 'Principal Systems Architect',
      originalUrl: 'https://careers.acme.example/jobs/principal-arch',
      location: 'Remote, Germany',
      country: 'Germany',
      workArrangement: 'remote',
      employmentType: 'full-time',
      department: 'Platform',
      descriptionHtmlOrText:
        '<h2>Requirements</h2><p>8+ years professional experience required. Kubernetes, Terraform, Go.</p>',
      publishedAt: null,
      sourceAts: 'greenhouse',
      sourceRecordId: 'S2',
      sourceMetadata: {},
      nowIso: now,
    });

    await upsertDiscoveredJobsBatch([jobJunior, jobSenior]);

    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('kpi-total-jobs')).toHaveTextContent('2');
    });
    expect(screen.getByTestId('kpi-strong-matches')).toHaveTextContent('1');
    expect(screen.getByTestId('kpi-not-eligible')).toHaveTextContent('1');
    expect(screen.getByTestId('kpi-saved-jobs')).toHaveTextContent('0');

    // Navigate to Find Jobs to interact with job cards
    fireEvent.click(screen.getByRole('button', { name: /Find Jobs \(2\)/ }));

    // Saving a bookmark increments Saved Jobs WITHOUT creating a submitted application!
    const juniorCard = screen.getByTestId(`job-card-${jobJunior.id}`);
    fireEvent.click(within(juniorCard).getByRole('button', { name: 'Save Job' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Saved Jobs \(1\)/ })).toBeInTheDocument();
    });

    // Verify Saved Jobs section displays the bookmark while Applications stays 0
    fireEvent.click(screen.getByRole('button', { name: /Saved Jobs \(1\)/ }));
    expect(screen.getByTestId(`saved-job-${jobJunior.id}`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Applications \(0\)/ })).toBeInTheDocument();

    // Start Application Tracking from Find Jobs -> transitions to Applications section -> update status to 'applied'
    fireEvent.click(screen.getByRole('button', { name: /Find Jobs \(2\)/ }));
    fireEvent.click(
      within(screen.getByTestId(`job-card-${jobJunior.id}`)).getByRole('button', {
        name: 'Track Application',
      }),
    );
    await waitFor(() => {
      expect(screen.getByTestId(`application-card-${jobJunior.id}`)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Application Status'), {
      target: { value: 'applied' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Overview' }));
    await waitFor(() => {
      expect(screen.getByTestId('kpi-in-progress')).toHaveTextContent('1');
      expect(screen.getByTestId('kpi-submitted-apps')).toHaveTextContent('1');
    });

    // Compare 2 jobs from Find Jobs -> open Compare Jobs section
    fireEvent.click(screen.getByRole('button', { name: /Find Jobs \(2\)/ }));
    fireEvent.click(
      within(screen.getByTestId(`job-card-${jobJunior.id}`)).getByRole('button', {
        name: 'Compare',
      }),
    );
    const seniorCard = screen.getByTestId(`job-card-${jobSenior.id}`);
    fireEvent.click(within(seniorCard).getByRole('button', { name: 'Compare' }));

    fireEvent.click(screen.getByRole('button', { name: /Compare Jobs \(2\)/ }));
    await waitFor(() => {
      expect(screen.getByTestId('comparison-table-wrap')).toBeInTheDocument();
    });
    expect(
      within(screen.getByTestId('comparison-table-wrap')).getAllByText(
        'Principal Systems Architect',
      ).length,
    ).toBeGreaterThanOrEqual(2);

    // Filter Results by Country = Germany on Find Jobs
    fireEvent.click(screen.getByRole('button', { name: /Find Jobs \(2\)/ }));
    const resultsRegion = screen.getByRole('region', { name: 'Ranked Job Results' });
    fireEvent.change(within(resultsRegion).getByLabelText('Country'), {
      target: { value: 'Germany' },
    });
    await waitFor(() => {
      expect(screen.getByTestId('bucket-strong')).toHaveTextContent('Strong Matches (0)');
      expect(screen.getByTestId('bucket-not-eligible')).toHaveTextContent(
        'Not Eligible or Poor Matches (1)',
      );
    });
  });
});
