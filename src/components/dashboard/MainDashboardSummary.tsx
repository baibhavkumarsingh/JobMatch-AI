import type { DashboardMetrics } from '../../core/results/types';

interface MainDashboardSummaryProps {
  metrics: DashboardMetrics;
  hasProfile: boolean;
  staleCount?: number;
  isLoading: boolean;
  isRecalculating?: boolean;
  loadError: string | null;
  onRefresh: () => void;
  onRecalculate?: () => void;
}

export function MainDashboardSummary({
  metrics,
  hasProfile,
  staleCount = 0,
  isLoading,
  isRecalculating = false,
  loadError,
  onRefresh,
  onRecalculate,
}: MainDashboardSummaryProps) {
  return (
    <section className="resume-card" aria-label="JobMatch AI Dashboard">
      <div className="field-top-row">
        <div>
          <h2 className="section-title">Overview Dashboard</h2>
          <p className="section-subtitle">
            Live local counts across discovered portals, eligibility gates, and applications.
          </p>
        </div>
        <button
          type="button"
          className="mini-button"
          onClick={onRefresh}
          disabled={isLoading}
        >
          {isLoading ? 'Loading...' : 'Refresh Dashboard'}
        </button>
      </div>

      {loadError && (
        <div className="banner banner-error" role="alert">
          {loadError}
        </div>
      )}

      {!hasProfile && (
        <div className="banner banner-warn" role="note">
          Save a candidate resume profile to compute match scores and eligibility across discovered
          jobs.
        </div>
      )}

      {staleCount > 0 && hasProfile && (
        <div
          className="banner banner-warn field-top-row"
          role="note"
          data-testid="stale-evaluations-banner"
        >
          <span>
            {staleCount} stored job evaluation(s) are stale after a profile or preference update.
          </span>
          {onRecalculate && (
            <button
              type="button"
              className="mini-button"
              disabled={isRecalculating}
              onClick={onRecalculate}
            >
              {isRecalculating ? 'Recalculating...' : 'Recalculate Local Matches'}
            </button>
          )}
        </div>
      )}

      <div className="kpi-grid" data-testid="dashboard-kpi-grid">
        <div className="kpi-tile" data-testid="kpi-total-jobs">
          <span className="kpi-label">Total Jobs</span>
          <strong className="kpi-value">{metrics.totalDiscoveredJobs}</strong>
        </div>
        <div className="kpi-tile kpi-ok" data-testid="kpi-strong-matches">
          <span className="kpi-label">Strong Matches</span>
          <strong className="kpi-value">{metrics.strongMatches}</strong>
        </div>
        <div className="kpi-tile kpi-warn" data-testid="kpi-potential-matches">
          <span className="kpi-label">Potential Matches</span>
          <strong className="kpi-value">{metrics.potentialMatches}</strong>
        </div>
        <div className="kpi-tile kpi-warn" data-testid="kpi-needs-review">
          <span className="kpi-label">Eligibility Review</span>
          <strong className="kpi-value">{metrics.needsReviewCount}</strong>
        </div>
        <div className="kpi-tile kpi-fail" data-testid="kpi-not-eligible">
          <span className="kpi-label">Not Eligible</span>
          <strong className="kpi-value">{metrics.notEligibleCount}</strong>
        </div>
        <div className="kpi-tile" data-testid="kpi-saved-jobs">
          <span className="kpi-label">Saved Jobs</span>
          <strong className="kpi-value">{metrics.savedJobsCount}</strong>
        </div>
        <div className="kpi-tile kpi-ok" data-testid="kpi-in-progress">
          <span className="kpi-label">Applications In Progress</span>
          <strong className="kpi-value">{metrics.applicationsInProgressCount}</strong>
        </div>
        <div className="kpi-tile" data-testid="kpi-submitted-apps">
          <span className="kpi-label">Applications Submitted</span>
          <strong className="kpi-value">{metrics.applicationsSubmittedCount}</strong>
        </div>
      </div>

      <div className="sub-card" data-testid="kpi-last-scan">
        <div className="field-top-row">
          <span className="field-label">Last Scan</span>
          <span className="muted-inline">
            {metrics.lastScanTimestamp
              ? new Date(metrics.lastScanTimestamp).toLocaleString()
              : 'No scans yet'}
          </span>
        </div>
        <p className="muted-inline">
          {metrics.lastScanOrigin ? `${metrics.lastScanOrigin}: ` : ''}
          {metrics.lastScanStatus ?? 'Run a Career Portal scan below to populate ranked results.'}
        </p>
      </div>

      <p className="muted-inline">
        Disclaimer: Match percentages reflect deterministic resume-to-JD requirement alignment and
        do not predict hiring probability.
      </p>
    </section>
  );
}
