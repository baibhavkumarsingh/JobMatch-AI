import { useCallback, useEffect, useMemo, useState } from 'react';
import { ErrorBoundary } from '../../src/components/common/ErrorBoundary';
import { ApplicationsSection } from '../../src/components/dashboard/ApplicationsSection';
import { JobComparisonSection } from '../../src/components/dashboard/JobComparisonSection';
import { JobDetailView } from '../../src/components/dashboard/JobDetailView';
import { JobResultsDashboard } from '../../src/components/dashboard/JobResultsDashboard';
import { MainDashboardSummary } from '../../src/components/dashboard/MainDashboardSummary';
import { PreferencesSection } from '../../src/components/dashboard/PreferencesSection';
import { SavedJobsSection } from '../../src/components/dashboard/SavedJobsSection';
import { ScanHistorySection } from '../../src/components/dashboard/ScanHistorySection';
import { useWorkspaceData } from '../../src/components/dashboard/useWorkspaceData';
import { ResumeDashboard } from '../../src/components/resume/ResumeDashboard';
import { CareerScannerSection } from '../../src/components/scanner/CareerScannerSection';
import { SettingsHealthSection } from '../../src/components/settings/SettingsHealthSection';
import { sendExtensionMessage } from '../../src/core/messaging/transport';
import { createRequestId } from '../../src/core/messaging/validator';
import type {
  ComponentHealth,
  ContextStatus,
  HealthCheckReport,
} from '../../src/core/types/health';
import { initializeDatabase } from '../../src/storage/database';

function makeInitialHealth(message: string): ComponentHealth {
  return {
    ok: false,
    status: 'idle',
    message,
    timestamp: new Date().toISOString(),
  };
}

export type WorkspaceSectionId =
  | 'overview'
  | 'find-jobs'
  | 'saved'
  | 'applications'
  | 'compare'
  | 'scans'
  | 'preferences'
  | 'resume'
  | 'settings';

function NavIcon({ id }: { id: WorkspaceSectionId }) {
  switch (id) {
    case 'overview':
      return (
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <rect x="2.5" y="2.5" width="6" height="6" rx="1.5" />
          <rect x="11.5" y="2.5" width="6" height="6" rx="1.5" />
          <rect x="2.5" y="11.5" width="6" height="6" rx="1.5" />
          <rect x="11.5" y="11.5" width="6" height="6" rx="1.5" />
        </svg>
      );
    case 'find-jobs':
      return (
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <circle cx="9" cy="9" r="5.5" />
          <path d="M13.5 13.5L17.5 17.5" strokeLinecap="round" />
        </svg>
      );
    case 'saved':
      return (
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <path d="M5 3.5h10a1 1 0 0 1 1 1V17l-6-3.5L4 17V4.5a1 1 0 0 1 1-1Z" />
        </svg>
      );
    case 'applications':
      return (
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <rect x="3" y="4.5" width="14" height="12" rx="2" />
          <path d="M7 4.5V3.5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v1" />
          <path d="M3 9h14" />
        </svg>
      );
    case 'compare':
      return (
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <path d="M4 5h5v10H4zM11 5h5v10h-5z" />
        </svg>
      );
    case 'scans':
      return (
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <circle cx="10" cy="10" r="6.5" />
          <path d="M10 6.5V10l2.5 2" strokeLinecap="round" />
        </svg>
      );
    case 'preferences':
      return (
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <path d="M3 6h14M3 10h14M3 14h14" strokeLinecap="round" />
          <circle cx="7" cy="6" r="1.5" fill="currentColor" />
          <circle cx="13" cy="10" r="1.5" fill="currentColor" />
          <circle cx="8" cy="14" r="1.5" fill="currentColor" />
        </svg>
      );
    case 'resume':
      return (
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <path d="M5 2.5h7l3 3V17a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1Z" />
          <path d="M7.5 9h5M7.5 12.5h5" strokeLinecap="round" />
        </svg>
      );
    case 'settings':
      return (
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <circle cx="10" cy="10" r="2.5" />
          <path d="M10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M15.3 4.7l-1.4 1.4M6.1 13.9l-1.4 1.4" strokeLinecap="round" />
        </svg>
      );
  }
}

interface WorkspaceShellProps {
  overallStatus: ContextStatus;
  overallLabel: string;
  isRunningHealth: boolean;
  browserTarget: string | null;
  healthBannerMessage: { type: 'ok' | 'error'; text: string } | null;
  backgroundHealth: ComponentHealth;
  offscreenHealth: ComponentHealth;
  indexedDbHealth: ComponentHealth;
  onRunHealthCheck: () => void;
}

function WorkspaceShell({
  overallStatus,
  overallLabel,
  isRunningHealth,
  browserTarget,
  healthBannerMessage,
  backgroundHealth,
  offscreenHealth,
  indexedDbHealth,
  onRunHealthCheck,
}: WorkspaceShellProps) {
  const [activeSection, setActiveSection] = useState<WorkspaceSectionId>('overview');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const workspace = useWorkspaceData();

  const detailItem = workspace.selectedDetailJobId
    ? workspace.allEvaluatedJobs.find((i) => i.job.id === workspace.selectedDetailJobId) ?? null
    : null;

  const navigateTo = useCallback(
    (section: WorkspaceSectionId) => {
      workspace.setSelectedDetailJobId(null);
      setActiveSection(section);
    },
    [workspace],
  );

  const upcomingApplications = useMemo(() => {
    const jobById = new Map(workspace.allEvaluatedJobs.map((item) => [item.job.id, item.job]));
    return workspace.applicationRecords
      .filter((r) => Boolean(r.nextActionDate))
      .sort((a, b) => (a.nextActionDate ?? '').localeCompare(b.nextActionDate ?? ''))
      .slice(0, 3)
      .map((record) => {
        const job = jobById.get(record.jobId);
        return {
          record,
          title: job?.title ?? 'Tracked Opportunity',
          company: job?.companyName ?? 'Unknown company',
        };
      });
  }, [workspace.applicationRecords, workspace.allEvaluatedJobs]);

  const primaryNav: Array<{ id: WorkspaceSectionId; label: string; count?: number }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'find-jobs', label: 'Find Jobs', count: workspace.allEvaluatedJobs.length },
    { id: 'saved', label: 'Saved Jobs', count: workspace.savedJobs.length },
    { id: 'applications', label: 'Applications', count: workspace.applicationRecords.length },
    { id: 'compare', label: 'Compare Jobs', count: workspace.compareIds.length },
  ];

  const secondaryNav: Array<{ id: WorkspaceSectionId; label: string; count?: number }> = [
    { id: 'scans', label: 'Scan History', count: workspace.scans.length },
    { id: 'preferences', label: 'Preferences' },
    { id: 'resume', label: 'My Resume' },
  ];

  const renderNavButton = (item: { id: WorkspaceSectionId; label: string; count?: number }) => {
    const isActive = activeSection === item.id && !detailItem;
    return (
      <button
        key={item.id}
        type="button"
        className={`sidebar-nav-item ${isActive ? 'sidebar-nav-item-active' : ''}`}
        aria-current={isActive ? 'page' : undefined}
        aria-label={item.count !== undefined ? `${item.label} (${item.count})` : item.label}
        title={item.label}
        onClick={() => navigateTo(item.id)}
      >
        <span className="sidebar-nav-icon">
          <NavIcon id={item.id} />
        </span>
        {!sidebarCollapsed && <span className="sidebar-nav-label">{item.label}</span>}
        {!sidebarCollapsed && item.count !== undefined && (
          <span className="sidebar-count-pill">{item.count}</span>
        )}
      </button>
    );
  };

  return (
    <div className={`workspace-shell ${sidebarCollapsed ? 'workspace-shell-compact' : ''}`}>
      <aside className="workspace-sidebar" aria-label="Primary Sidebar">
        <div className="sidebar-brand">
          <div className="sidebar-brand-row">
            <div className="brand-mark" aria-hidden="true">
              JM
            </div>
            {!sidebarCollapsed && (
              <div className="brand-text-group">
                <h1 className="brand-title">JobMatch AI</h1>
                <p className="brand-subtitle">Local Career Workspace</p>
              </div>
            )}
          </div>
          <button
            type="button"
            className="mini-button sidebar-collapse-btn"
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={() => setSidebarCollapsed((prev) => !prev)}
          >
            {sidebarCollapsed ? '»' : '«'}
          </button>
        </div>

        <nav className="sidebar-nav" aria-label="Workspace Sections">
          <div className="sidebar-nav-group" role="group" aria-label="Primary Navigation">
            {!sidebarCollapsed && <span className="sidebar-group-heading">Workspace</span>}
            {primaryNav.map(renderNavButton)}
          </div>

          <div className="sidebar-nav-group" role="group" aria-label="Secondary Navigation">
            {!sidebarCollapsed && <span className="sidebar-group-heading">Configuration</span>}
            {secondaryNav.map(renderNavButton)}
          </div>
        </nav>

        <div className="sidebar-bottom">
          {renderNavButton({ id: 'settings', label: 'Settings & System Health' })}
          <div className="sidebar-health-row">
            <span
              className={`badge badge-${overallStatus} sidebar-health-badge`}
              data-testid="overall-status"
            >
              {overallLabel}
            </span>
          </div>
        </div>
      </aside>

      <section className="workspace-main" aria-label="Workspace Content">
        {detailItem ? (
          <JobDetailView
            item={detailItem}
            isCompared={workspace.compareIds.includes(detailItem.job.id)}
            onBack={() => workspace.setSelectedDetailJobId(null)}
            onRecalculate={() => void workspace.recalculateStaleJobs()}
            onToggleSave={(item) => void workspace.toggleSaveJob(item)}
            onStartTracking={(item) => {
              void workspace.upsertApplication({
                job: item.job,
                status: item.applicationRecord?.status ?? 'preparing',
              });
            }}
            onToggleCompare={workspace.toggleCompareJob}
          />
        ) : (
          <>
            {activeSection === 'overview' && (
              <MainDashboardSummary
                metrics={workspace.metrics}
                hasProfile={workspace.profile !== null}
                staleCount={workspace.staleCount}
                isLoading={workspace.isLoading}
                isRecalculating={workspace.isRecalculating}
                loadError={workspace.loadError}
                recentScans={workspace.scans}
                recentJobs={workspace.allEvaluatedJobs}
                upcomingApplications={upcomingApplications}
                onRefresh={() => void workspace.refreshAll()}
                onRecalculate={() => void workspace.recalculateStaleJobs()}
                onGoToFindJobs={() => navigateTo('find-jobs')}
                onGoToResume={() => navigateTo('resume')}
                onGoToSaved={() => navigateTo('saved')}
                onGoToApplications={() => navigateTo('applications')}
                onOpenJobDetail={(jobId) => workspace.setSelectedDetailJobId(jobId)}
              />
            )}

            {activeSection === 'find-jobs' && (
              <div className="section-stack" data-testid="find-jobs-page">
                <header className="page-header-card">
                  <h2 className="page-heading">Find Jobs</h2>
                  <p className="page-subheading">
                    Discover opportunities from company career portals.
                  </p>
                </header>
                <CareerScannerSection />
                <JobResultsDashboard
                  allJobs={workspace.allEvaluatedJobs}
                  filteredJobs={workspace.filteredJobs}
                  buckets={workspace.buckets}
                  scans={workspace.scans}
                  filters={workspace.filters}
                  compareIds={workspace.compareIds}
                  compareNotice={workspace.compareNotice}
                  hasProfile={workspace.profile !== null}
                  staleCount={workspace.staleCount}
                  isRecalculating={workspace.isRecalculating}
                  onRecalculateStale={() => void workspace.recalculateStaleJobs()}
                  onChangeFilters={workspace.setFilters}
                  onResetFilters={workspace.resetFilters}
                  onToggleSave={(item) => void workspace.toggleSaveJob(item)}
                  onStartTracking={(item) => {
                    void workspace
                      .upsertApplication({
                        job: item.job,
                        status: item.applicationRecord?.status ?? 'preparing',
                      })
                      .then(() => {
                        navigateTo('applications');
                      });
                  }}
                  onOpenDetail={(jobId) => workspace.setSelectedDetailJobId(jobId)}
                  onToggleCompare={workspace.toggleCompareJob}
                  onOpenCompareView={() => navigateTo('compare')}
                  onOpenResume={() => navigateTo('resume')}
                />
              </div>
            )}

            {activeSection === 'saved' && (
              <SavedJobsSection
                savedJobs={workspace.savedJobs}
                evaluatedJobs={workspace.allEvaluatedJobs}
                applicationRecords={workspace.applicationRecords}
                compareIds={workspace.compareIds}
                onStartTracking={workspace.upsertApplication}
                onOpenDetail={(jobId) => workspace.setSelectedDetailJobId(jobId)}
                onToggleCompare={workspace.toggleCompareJob}
              />
            )}

            {activeSection === 'applications' && (
              <ApplicationsSection
                applicationRecords={workspace.applicationRecords}
                evaluatedJobs={workspace.allEvaluatedJobs}
                onUpsertApplication={workspace.upsertApplication}
                onOpenDetail={(jobId) => workspace.setSelectedDetailJobId(jobId)}
              />
            )}

            {activeSection === 'compare' && (
              <JobComparisonSection
                allEvaluatedJobs={workspace.allEvaluatedJobs}
                compareIds={workspace.compareIds}
                onRemoveCompare={workspace.removeCompareJob}
                onClearCompare={workspace.clearCompare}
              />
            )}

            {activeSection === 'scans' && (
              <ScanHistorySection
                scans={workspace.scans}
                allEvaluatedJobs={workspace.allEvaluatedJobs}
                onFilterResultsByScan={(scanId) => {
                  workspace.setFilters({ ...workspace.filters, scanIdFilter: scanId });
                  navigateTo('find-jobs');
                }}
                onDeleteScanRecord={workspace.deleteScanSession}
              />
            )}

            {activeSection === 'preferences' && (
              <PreferencesSection
                preferences={workspace.preferences}
                onSavePreferences={workspace.savePreferences}
                onClearPreferences={workspace.clearPreferences}
              />
            )}

            {activeSection === 'resume' && (
              <div className="section-stack" data-testid="my-resume-page">
                {workspace.staleCount > 0 && workspace.profile && (
                  <div
                    className="banner banner-warn field-top-row"
                    role="note"
                    data-testid="stale-evaluations-banner"
                  >
                    <span>
                      {workspace.staleCount} discovered job evaluation(s) are outdated after your latest profile update.
                    </span>
                    <button
                      type="button"
                      className="mini-button"
                      disabled={workspace.isRecalculating}
                      onClick={() => void workspace.recalculateStaleJobs()}
                    >
                      {workspace.isRecalculating ? 'Recalculating...' : 'Recalculate Local Matches'}
                    </button>
                  </div>
                )}
                <ResumeDashboard />
              </div>
            )}

            {activeSection === 'settings' && (
              <SettingsHealthSection
                overallStatus={overallStatus}
                overallLabel={overallLabel}
                isRunning={isRunningHealth}
                browserTarget={browserTarget}
                bannerMessage={healthBannerMessage}
                backgroundHealth={backgroundHealth}
                offscreenHealth={offscreenHealth}
                indexedDbHealth={indexedDbHealth}
                totalJobs={workspace.allEvaluatedJobs.length}
                savedJobsCount={workspace.savedJobs.length}
                scansCount={workspace.scans.length}
                hasProfile={workspace.profile !== null}
                onRunHealthCheck={onRunHealthCheck}
                onNavigateResume={() => navigateTo('resume')}
                onNavigateScans={() => navigateTo('scans')}
              />
            )}
          </>
        )}
      </section>
    </div>
  );
}

export function App() {
  const [workspaceResetKey, setWorkspaceResetKey] = useState(0);
  const [isRunning, setIsRunning] = useState(false);
  const [overallStatus, setOverallStatus] = useState<ContextStatus>('idle');
  const [browserTarget, setBrowserTarget] = useState<string | null>(null);
  const [bannerMessage, setBannerMessage] = useState<{
    type: 'ok' | 'error';
    text: string;
  } | null>(null);

  const [backgroundHealth, setBackgroundHealth] = useState<ComponentHealth>(() =>
    makeInitialHealth('Waiting for service worker health check.'),
  );
  const [offscreenHealth, setOffscreenHealth] = useState<ComponentHealth>(() =>
    makeInitialHealth('Waiting for offscreen document health check.'),
  );
  const [indexedDbHealth, setIndexedDbHealth] = useState<ComponentHealth>(() =>
    makeInitialHealth('Waiting for local IndexedDB initialization.'),
  );

  const runHealthCheck = useCallback(async () => {
    setIsRunning(true);
    setOverallStatus('checking');
    setBannerMessage(null);

    const checkingNow = new Date().toISOString();
    setBackgroundHealth({
      ok: false,
      status: 'checking',
      message: 'Pinging background service worker...',
      timestamp: checkingNow,
    });
    setOffscreenHealth({
      ok: false,
      status: 'checking',
      message: 'Checking offscreen document...',
      timestamp: checkingNow,
    });
    setIndexedDbHealth({
      ok: false,
      status: 'checking',
      message: 'Initializing Dexie.js IndexedDB...',
      timestamp: checkingNow,
    });

    const [bgResult, dbResult] = await Promise.all([
      sendExtensionMessage<HealthCheckReport>(
        {
          type: 'HEALTH_CHECK',
          requestId: createRequestId(),
          sentAt: new Date().toISOString(),
        },
        {
          timeoutMs: 5000,
          targetContext: 'background',
        },
      ),
      initializeDatabase(),
    ]);

    setIndexedDbHealth(dbResult.health);

    if (!bgResult.ok) {
      const failTimestamp = bgResult.respondedAt;
      const errDetail = `[${bgResult.error.code}] ${bgResult.error.message}`;

      setBackgroundHealth({
        ok: false,
        status: 'unavailable',
        message: errDetail,
        timestamp: failTimestamp,
      });
      setOffscreenHealth({
        ok: false,
        status: 'unavailable',
        message: 'Skipped because the background service worker did not respond.',
        timestamp: failTimestamp,
      });
      setOverallStatus('unavailable');
      setBannerMessage({
        type: 'error',
        text: `Health check failed: ${errDetail}`,
      });
      setIsRunning(false);
      return;
    }

    const report = bgResult.data;
    setBrowserTarget(report.browserTarget);
    setBackgroundHealth(report.background);
    setOffscreenHealth(report.offscreen);

    const allHealthy = report.overallOk && dbResult.health.ok;
    setOverallStatus(allHealthy ? 'healthy' : 'unavailable');

    if (allHealthy) {
      setBannerMessage({
        type: 'ok',
        text: `All local contexts healthy (${report.browserTarget} target).`,
      });
    } else {
      const failures: string[] = [];
      if (!report.background.ok) failures.push(`Background: ${report.background.message}`);
      if (!report.offscreen.ok) failures.push(`Offscreen: ${report.offscreen.message}`);
      if (!report.extensionStorage.ok) {
        failures.push(`Extension Storage: ${report.extensionStorage.message}`);
      }
      if (!dbResult.health.ok) failures.push(`IndexedDB: ${dbResult.health.message}`);

      setBannerMessage({
        type: 'error',
        text: failures.join(' | '),
      });
    }

    setIsRunning(false);
  }, []);

  useEffect(() => {
    void runHealthCheck();
  }, [runHealthCheck]);

  const overallLabelMap: Record<ContextStatus, string> = {
    idle: 'Idle',
    checking: 'Checking...',
    healthy: 'System Ready',
    degraded: 'Degraded',
    unavailable: 'Error Detected',
  };

  return (
    <main className="panel-shell-root">
      <ErrorBoundary
        onReset={() => {
          setWorkspaceResetKey((prev) => prev + 1);
        }}
      >
        <WorkspaceShell
          key={workspaceResetKey}
          overallStatus={overallStatus}
          overallLabel={overallLabelMap[overallStatus]}
          isRunningHealth={isRunning}
          browserTarget={browserTarget}
          healthBannerMessage={bannerMessage}
          backgroundHealth={backgroundHealth}
          offscreenHealth={offscreenHealth}
          indexedDbHealth={indexedDbHealth}
          onRunHealthCheck={() => void runHealthCheck()}
        />
      </ErrorBoundary>
    </main>
  );
}
