import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../entrypoints/sidepanel/App';
import { normalizeDiscoveredJob } from '../../src/core/crawler/normalization/normalize-job';
import * as transport from '../../src/core/messaging/transport';
import { getDatabase } from '../../src/storage/database';
import { upsertDiscoveredJobsBatch } from '../../src/storage/scan-repository';

describe('Phase 10 Workspace UI Redesign: Persistent Sidebar, Section Views & State Preservation', () => {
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

  it('renders persistent 9-section sidebar, switches cleanly with aria-current, and keeps Overview concise', async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('overall-status')).toHaveTextContent('System Ready');
    });

    // Overview is active by default & hides Settings/Preferences/Resume/Scanner clutter
    expect(screen.getByRole('button', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByTestId('overview-page')).toBeInTheDocument();
    expect(screen.getByTestId('overview-quick-actions')).toBeInTheDocument();
    expect(screen.getByTestId('overview-recent-activity')).toBeInTheDocument();
    expect(screen.queryByTestId('settings-health-section')).toBeNull();
    expect(screen.queryByTestId('find-jobs-page')).toBeNull();

    // Collapse & expand sidebar cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }));

    // Verify every primary, secondary, and bottom nav item opens cleanly
    const sectionChecks: Array<{ btn: RegExp; assertOpen: () => void }> = [
      {
        btn: /Find Jobs/,
        assertOpen: () => expect(screen.getByTestId('find-jobs-page')).toBeInTheDocument(),
      },
      {
        btn: /Saved Jobs/,
        assertOpen: () =>
          expect(screen.getByRole('region', { name: 'Saved Jobs' })).toBeInTheDocument(),
      },
      {
        btn: /Applications/,
        assertOpen: () => expect(screen.getByTestId('applications-section')).toBeInTheDocument(),
      },
      {
        btn: /Compare Jobs/,
        assertOpen: () =>
          expect(
            screen.getByRole('region', { name: 'Side-by-Side Job Comparison' }),
          ).toBeInTheDocument(),
      },
      {
        btn: /Scan History/,
        assertOpen: () => expect(screen.getByTestId('scan-history-section')).toBeInTheDocument(),
      },
      {
        btn: /^Preferences$/,
        assertOpen: () => expect(screen.getByTestId('preferences-section')).toBeInTheDocument(),
      },
      {
        btn: /^My Resume$/,
        assertOpen: () => expect(screen.getByTestId('my-resume-page')).toBeInTheDocument(),
      },
      {
        btn: /Settings & System Health/,
        assertOpen: () =>
          expect(screen.getByTestId('settings-health-section')).toBeInTheDocument(),
      },
    ];

    const sidebar = screen.getByRole('complementary', { name: 'Primary Sidebar' });
    for (const check of sectionChecks) {
      const navBtn = within(sidebar).getByRole('button', { name: check.btn });
      fireEvent.click(navBtn);
      expect(navBtn).toHaveAttribute('aria-current', 'page');
      check.assertOpen();
    }

    // Verify Advanced / Developer Tools hosts Matching Test Workbench inside Settings
    const settingsSection = screen.getByTestId('settings-health-section');
    expect(within(settingsSection).getByTestId('advanced-developer-tools')).toBeInTheDocument();
    expect(within(settingsSection).getByTestId('settings-app-version')).toHaveTextContent(
      '0.9.0 (0.9.0-rc.1)',
    );
  });

  it('shows discovered jobs without a resume, displays optional resume banner, and preserves filters across navigation', async () => {
    const now = new Date().toISOString();
    const job1 = normalizeDiscoveredJob({
      scanId: 'scan-p10-ui',
      companyName: 'Infosys',
      title: 'QlikSense Developer',
      originalUrl: 'https://career.infosys.com/jobs?countrycode=IN',
      location: 'Bengaluru, India',
      country: 'India',
      workArrangement: 'hybrid',
      employmentType: 'full-time',
      department: 'Analytics',
      descriptionHtmlOrText: '<p>2-4 years experience in QlikSense and SQL optimization.</p>',
      publishedAt: null,
      sourceAts: 'generic',
      sourceRecordId: 'INF-1',
      sourceMetadata: { discovery: 'dom_listings' },
      nowIso: now,
    });
    const job2 = normalizeDiscoveredJob({
      scanId: 'scan-p10-ui',
      companyName: 'Infosys',
      title: 'Astronomer (CI/CD, Terraform)',
      originalUrl: 'https://career.infosys.com/jobs?countrycode=IN',
      location: 'Pune, India',
      country: 'India',
      workArrangement: 'onsite',
      employmentType: 'full-time',
      department: 'Cloud',
      descriptionHtmlOrText: '<p>1-3 years experience with Terraform, Python, and Docker.</p>',
      publishedAt: null,
      sourceAts: 'generic',
      sourceRecordId: 'INF-2',
      sourceMetadata: { discovery: 'dom_listings' },
      nowIso: now,
    });
    await upsertDiscoveredJobsBatch([job1, job2]);

    render(<App />);
    await waitFor(() => {
      expect(screen.getByTestId('kpi-total-jobs')).toHaveTextContent('2');
    });

    // Quick Action from Overview jumps to Find Jobs
    fireEvent.click(screen.getByRole('button', { name: 'Find Jobs / Start Scan' }));
    expect(screen.getByTestId('find-jobs-page')).toBeInTheDocument();
    expect(screen.getByTestId('no-resume-discovery-banner')).toHaveTextContent(
      "Upload your resume whenever you're ready to see personalized match scores. Job discovery works without a resume.",
    );

    // Filter by 'QlikSense' and select Compare on job1
    const searchInput = screen.getByLabelText('Role, Company, or Skill') as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: 'QlikSense' } });
    expect(screen.getByTestId(`job-card-${job1.id}`)).toBeInTheDocument();
    expect(screen.queryByTestId(`job-card-${job2.id}`)).toBeNull();

    fireEvent.click(
      within(screen.getByTestId(`job-card-${job1.id}`)).getByRole('button', { name: 'Compare' }),
    );
    expect(screen.getByRole('button', { name: /Compare Jobs \(1\)/ })).toBeInTheDocument();

    // Navigate away to Saved Jobs and back to Find Jobs -> filter search & compare selection remain intact!
    fireEvent.click(screen.getByRole('button', { name: /Saved Jobs \(0\)/ }));
    fireEvent.click(screen.getByRole('button', { name: /Find Jobs \(2\)/ }));
    expect((screen.getByLabelText('Role, Company, or Skill') as HTMLInputElement).value).toBe(
      'QlikSense',
    );
    expect(screen.getByRole('button', { name: /Compare Jobs \(1\)/ })).toBeInTheDocument();
  });
});
