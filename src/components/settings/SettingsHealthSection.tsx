import type { ComponentHealth, ContextStatus } from '../../core/types/health';
import { MatchingTestSection } from '../matching/MatchingTestSection';
import { StatusRow } from '../StatusRow';

interface SettingsHealthSectionProps {
  overallStatus: ContextStatus;
  overallLabel: string;
  isRunning: boolean;
  browserTarget: string | null;
  bannerMessage: { type: 'ok' | 'error'; text: string } | null;
  backgroundHealth: ComponentHealth;
  offscreenHealth: ComponentHealth;
  indexedDbHealth: ComponentHealth;
  totalJobs: number;
  savedJobsCount: number;
  scansCount: number;
  hasProfile: boolean;
  onRunHealthCheck: () => void;
  onNavigateResume: () => void;
  onNavigateScans: () => void;
}

export function SettingsHealthSection({
  overallStatus,
  overallLabel,
  isRunning,
  browserTarget,
  bannerMessage,
  backgroundHealth,
  offscreenHealth,
  indexedDbHealth,
  totalJobs,
  savedJobsCount,
  scansCount,
  hasProfile,
  onRunHealthCheck,
  onNavigateResume,
  onNavigateScans,
}: SettingsHealthSectionProps) {
  return (
    <div className="section-stack" data-testid="settings-health-section">
      <section className="resume-card" aria-label="System Health">
        <div className="field-top-row">
          <div>
            <h2 className="section-title">Settings &amp; System Health</h2>
            <p className="section-subtitle">
              Extension context diagnostics, local storage status, privacy guarantees, and developer tools.
            </p>
          </div>
          <span className={`badge badge-${overallStatus}`} data-testid="settings-overall-status">
            {overallLabel}
          </span>
        </div>

        <div className="action-bar">
          <button
            type="button"
            className="primary-button"
            onClick={onRunHealthCheck}
            disabled={isRunning}
          >
            {isRunning ? 'Running Health Check...' : 'Run Health Check'}
          </button>
          {browserTarget && (
            <span className="chip" data-testid="settings-browser-target">
              Target: {browserTarget}
            </span>
          )}
          <span className="chip" data-testid="settings-app-version">
            Version: 0.9.0 (0.9.0-rc.1)
          </span>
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
      </section>

      <section className="resume-card" aria-label="Local Data Management and Privacy">
        <h3 className="section-title">Local Data Management &amp; Privacy</h3>
        <p className="section-subtitle">
          All resume parsing, matching, preferences, bookmarks, and application tracking stay locally inside IndexedDB on this device.
        </p>

        <div className="kpi-grid">
          <div className="kpi-tile">
            <span className="kpi-label">Stored Resume</span>
            <strong className="kpi-value">{hasProfile ? 'Saved' : 'None'}</strong>
          </div>
          <div className="kpi-tile">
            <span className="kpi-label">Discovered Jobs</span>
            <strong className="kpi-value">{totalJobs}</strong>
          </div>
          <div className="kpi-tile">
            <span className="kpi-label">Saved Bookmarks</span>
            <strong className="kpi-value">{savedJobsCount}</strong>
          </div>
          <div className="kpi-tile">
            <span className="kpi-label">Scan Logs</span>
            <strong className="kpi-value">{scansCount}</strong>
          </div>
        </div>

        <div className="action-bar">
          <button type="button" className="secondary-button" onClick={onNavigateResume}>
            Manage Resume Data
          </button>
          <button type="button" className="secondary-button" onClick={onNavigateScans}>
            Manage Scan History
          </button>
        </div>

        <div className="sub-card">
          <strong className="ledger-skill-name">Privacy Guarantee</strong>
          <p className="muted-note">
            JobMatch AI has zero paid APIs, zero external AI calls, zero cloud sync, and zero telemetry. Career portal requests use <code>credentials: &apos;omit&apos;</code> and never transmit resume contents, preferences, or notes.
          </p>
        </div>
      </section>

      <details className="resume-card" data-testid="advanced-developer-tools">
        <summary className="details-summary-title">
          Advanced / Developer Tools — Matching Test Workbench
        </summary>
        <div className="details-body-pad">
          <MatchingTestSection />
        </div>
      </details>
    </div>
  );
}
