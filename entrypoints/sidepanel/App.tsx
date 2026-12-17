import { useCallback, useEffect, useState } from 'react';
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
import { MatchingTestSection } from '../../src/components/matching/MatchingTestSection';
import { ResumeDashboard } from '../../src/components/resume/ResumeDashboard';
import { CareerScannerSection } from '../../src/components/scanner/CareerScannerSection';
import { StatusRow } from '../../src/components/StatusRow';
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

type WorkspaceView =
  | 'all'
  | 'results'
  | 'saved'
  | 'applications'
  | 'compare'
  | 'scans'
  | 'preferences'
  | 'scanner'
  | 'resume'
  | 'matching';

function WorkspaceContent() {
  const [activeView, setActiveView] = useState<WorkspaceView>('all');
  const workspace = useWorkspaceData();

  const detailItem = workspace.selectedDetailJobId
    ? workspace.allEvaluatedJobs.find((i) => i.job.id === workspace.selectedDetailJobId) ?? null
    : null;

  const showSection = (section: Exclude<WorkspaceView, 'all'>) =>
    activeView === 'all' || activeView === section;

  return (
    <>
      <nav className="nav-filter-bar" aria-label="Workspace Sections">
        {(
          [
            ['all', 'All'],
            ['results', `Results (${workspace.allEvaluatedJobs.length})`],
            ['saved', `Saved (${workspace.savedJobs.length})`],
            ['applications', `Applications (${workspace.applicationRecords.length})`],
            ['compare', `Compare (${workspace.compareIds.length})`],
            ['scans', `Scan History (${workspace.scans.length})`],
            ['preferences', 'Preferences'],
            ['scanner', 'Scanner'],
            ['resume', 'Resume'],
            ['matching', 'Match Test'],
          ] as Array<[WorkspaceView, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={`mini-button ${activeView === key && !detailItem ? 'nav-pill-active' : ''}`}
            aria-current={activeView === key && !detailItem ? 'page' : undefined}
            onClick={() => {
              workspace.setSelectedDetailJobId(null);
              setActiveView(key);
            }}
          >
            {label}
          </button>
        ))}
      </nav>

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
          {activeView === 'all' && (
            <MainDashboardSummary
              metrics={workspace.metrics}
              hasProfile={workspace.profile !== null}
              staleCount={workspace.staleCount}
              isLoading={workspace.isLoading}
              isRecalculating={workspace.isRecalculating}
              loadError={workspace.loadError}
              onRefresh={() => void workspace.refreshAll()}
              onRecalculate={() => void workspace.recalculateStaleJobs()}
            />
          )}

          {showSection('results') && (
            <JobResultsDashboard
              allJobs={workspace.allEvaluatedJobs}
              filteredJobs={workspace.filteredJobs}
              buckets={workspace.buckets}
              scans={workspace.scans}
              filters={workspace.filters}
              compareIds={workspace.compareIds}
              compareNotice={workspace.compareNotice}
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
                    if (activeView === 'results') {
                      setActiveView('applications');
                    }
                  });
              }}
              onOpenDetail={(jobId) => workspace.setSelectedDetailJobId(jobId)}
              onToggleCompare={workspace.toggleCompareJob}
              onOpenCompareView={() => setActiveView('compare')}
            />
          )}

          {showSection('saved') && (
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

          {showSection('applications') && (
            <ApplicationsSection
              applicationRecords={workspace.applicationRecords}
              evaluatedJobs={workspace.allEvaluatedJobs}
              onUpsertApplication={workspace.upsertApplication}
              onOpenDetail={(jobId) => workspace.setSelectedDetailJobId(jobId)}
            />
          )}

          {showSection('compare') && (
            <JobComparisonSection
              allEvaluatedJobs={workspace.allEvaluatedJobs}
              compareIds={workspace.compareIds}
              onRemoveCompare={workspace.removeCompareJob}
              onClearCompare={workspace.clearCompare}
            />
          )}

          {showSection('scans') && (
            <ScanHistorySection
              scans={workspace.scans}
              allEvaluatedJobs={workspace.allEvaluatedJobs}
              onFilterResultsByScan={(scanId) => {
                workspace.setFilters({ ...workspace.filters, scanIdFilter: scanId });
                setActiveView('results');
              }}
              onDeleteScanRecord={workspace.deleteScanSession}
            />
          )}

          {showSection('preferences') && (
            <PreferencesSection
              preferences={workspace.preferences}
              onSavePreferences={workspace.savePreferences}
              onClearPreferences={workspace.clearPreferences}
            />
          )}

          {showSection('resume') && <ResumeDashboard />}

          {showSection('scanner') && <CareerScannerSection />}

          {showSection('matching') && <MatchingTestSection />}
        </>
      )}
    </>
  );
}

export function App() {
  const [wideMode, setWideMode] = useState(false);
  const [workspaceResetKey, setWorkspaceResetKey] = useState(0);

  const [isRunning, setIsRunning] = useState(false);
  const [overallStatus, setOverallStatus] = useState<ContextStatus>('idle');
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
    setBackgroundHealth(report.background);
    setOffscreenHealth(report.offscreen);

    const allHealthy = report.overallOk && dbResult.health.ok;
    setOverallStatus(allHealthy ? 'healthy' : 'unavailable');

    if (allHealthy) {
      setBannerMessage({
        type: 'ok',
        text: `All local contexts healthy (${report.browserTarget} target). Ready for Phase 2.`,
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

  const overallLabel: Record<ContextStatus, string> = {
    idle: 'Idle',
    checking: 'Checking...',
    healthy: 'System Ready',
    degraded: 'Degraded',
    unavailable: 'Error Detected',
  };

  return (
    <main className={`panel-shell ${wideMode ? 'panel-shell-wide' : ''}`}>
      <header className="panel-header">
        <div>
          <h1 className="brand-title">JobMatch AI</h1>
          <p className="brand-subtitle">
            Local-first career portal scanner and resume matcher
          </p>
        </div>
        <div className="badge-stack">
          <span className={`badge badge-${overallStatus}`} data-testid="overall-status">
            {overallLabel[overallStatus]}
          </span>
          <button
            type="button"
            className="mini-button"
            onClick={() => setWideMode((prev) => !prev)}
          >
            {wideMode ? 'Compact View' : 'Wide View'}
          </button>
        </div>
      </header>

      <div className="action-bar">
        <button
          type="button"
          className="primary-button"
          onClick={() => void runHealthCheck()}
          disabled={isRunning}
        >
          {isRunning ? 'Running Health Check...' : 'Run Health Check'}
        </button>
      </div>

      {bannerMessage && (
        <div
          role="status"
          className={`banner ${bannerMessage.type === 'ok' ? 'banner-ok' : 'banner-error'}`}
        >
          {bannerMessage.text}
        </div>
      )}

      <div className="status-list">
        <StatusRow title="Background Service Worker" health={backgroundHealth} />
        <StatusRow title="Offscreen Document" health={offscreenHealth} />
        <StatusRow title="Local IndexedDB (Dexie.js)" health={indexedDbHealth} />
      </div>

      <ErrorBoundary
        onReset={() => {
          setWorkspaceResetKey((prev) => prev + 1);
        }}
      >
        <WorkspaceContent key={workspaceResetKey} />
      </ErrorBoundary>

      <footer className="panel-footer">
        JobMatch AI — 100% local resume intelligence, portal discovery, matching &amp; tracking.
      </footer>
    </main>
  );
}
