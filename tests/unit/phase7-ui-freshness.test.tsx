import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../entrypoints/sidepanel/App';
import { normalizeDiscoveredJob } from '../../src/core/crawler/normalization/normalize-job';
import * as transport from '../../src/core/messaging/transport';
import { upsertApplicationRecord } from '../../src/storage/applications-repository';
import { getDatabase } from '../../src/storage/database';
import { saveParsedProfileBundle } from '../../src/storage/resume-repository';
import { saveJobBookmark } from '../../src/storage/saved-jobs-repository';
import { upsertDiscoveredJobsBatch } from '../../src/storage/scan-repository';
import { buildJuniorCandidateBundle } from '../fixtures/matching-fixtures';

describe('Phase 7 Preferences UI, Stale Evaluation Detection, Recalculation & Privacy', () => {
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
      db.candidatePreferences.clear(),
      db.jobEvaluations.clear(),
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

  it('saves preferences, marks evaluations stale, recalculates locally with zero network requests, and shows enhanced explanations', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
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

    const job1 = normalizeDiscoveredJob({
      scanId: 'scan-p7',
      companyName: 'FinStack',
      title: 'Junior Backend Developer',
      originalUrl: 'https://finstack.example/jobs/1',
      location: 'Bengaluru, India',
      country: 'India',
      workArrangement: 'remote',
      employmentType: 'full-time',
      department: 'Backend',
      descriptionHtmlOrText:
        '<h2>Responsibilities</h2><p>Optimize SQLite composite indexes.</p><h2>Requirements</h2><p>Required: Python, Postgres, Database Fundamentals. 0-1 years experience.</p>',
      publishedAt: null,
      sourceAts: 'greenhouse',
      sourceRecordId: 'P7-1',
      sourceMetadata: { discovery: 'unit_seed' },
      nowIso: '2026-12-17T09:00:00.000Z',
    });
    await upsertDiscoveredJobsBatch([job1]);
    await saveJobBookmark({ job: job1 });
    await upsertApplicationRecord({ job: job1, status: 'applied', notes: 'Initial tracking' });

    render(<App />);

    // Wait for initial evaluation to be persisted automatically
    await waitFor(async () => {
      expect(screen.getByTestId('kpi-total-jobs')).toHaveTextContent('1');
      const db = getDatabase();
      expect(await db.jobEvaluations.count()).toBe(1);
    });

    // Save Candidate Preferences -> marks existing evaluation stale!
    fireEvent.click(screen.getByRole('button', { name: 'Preferences' }));
    fireEvent.change(screen.getByLabelText('Preferred Countries'), {
      target: { value: 'India' },
    });
    fireEvent.change(screen.getByLabelText('Skills to Avoid'), {
      target: { value: 'Kubernetes' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Preferences' }));

    await waitFor(() => {
      expect(screen.getByTestId('preferences-feedback')).toBeInTheDocument();
    });

    // Switch to My Resume / Overview -> Stale banner is shown, and Find Jobs shows card Stale badge
    fireEvent.click(screen.getByRole('button', { name: 'Overview' }));
    await waitFor(() => {
      expect(screen.getByTestId('stale-evaluations-banner')).toHaveTextContent('1 stored job evaluation(s) are stale');
    });

    // Click Recalculate Local Matches -> updates locally with zero network requests!
    fireEvent.click(screen.getByRole('button', { name: 'Recalculate Local Matches' }));
    await waitFor(() => {
      expect(screen.queryByTestId('stale-evaluations-banner')).toBeNull();
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    // Saved bookmark & application tracking stayed completely intact
    expect(screen.getByTestId('kpi-saved-jobs')).toHaveTextContent('1');
    expect(screen.getByTestId('kpi-submitted-apps')).toHaveTextContent('1');

    // Open Find Jobs -> verify Preference Alignment pill, then open Job Detail View
    fireEvent.click(screen.getByRole('button', { name: /Find Jobs \(1\)/ }));
    await waitFor(() => {
      expect(screen.getByTestId('card-preference-alignment')).toHaveTextContent('Pref: 100%');
    });
    fireEvent.click(within(screen.getByTestId(`job-card-${job1.id}`)).getByRole('button', { name: 'View Details' }));
    const detail = screen.getByTestId('job-detail-view');
    expect(within(detail).getByTestId('detail-formula-summary')).toHaveTextContent('Deterministic lexical + BM25 formula');
    expect(within(detail).getByTestId('detail-evidence-excerpts')).toHaveTextContent('Exact Match');
    expect(within(detail).getByTestId('detail-evidence-excerpts')).toHaveTextContent('Taxonomy Alias');
    expect(within(detail).getByTestId('detail-evidence-excerpts')).toHaveTextContent('Parent Inference');
    expect(within(detail).getByTestId('detail-preference-alignment')).toHaveTextContent('100% aligned');
  });
});
