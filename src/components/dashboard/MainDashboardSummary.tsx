import type { ScanSessionRecord } from '../../core/crawler/types/scan';
import type { ApplicationRecord, DashboardMetrics, EvaluatedJobItem } from '../../core/results/types';
import { APPLICATION_STATUS_LABELS } from '../../core/results/types';

interface MainDashboardSummaryProps {
  metrics: DashboardMetrics;
  hasProfile: boolean;
  staleCount?: number;
  isLoading: boolean;
  isRecalculating?: boolean;
  loadError: string | null;
  recentScans?: ScanSessionRecord[];
  recentJobs?: EvaluatedJobItem[];
  upcomingApplications?: Array<{
    record: ApplicationRecord;
    title: string;
    company: string;
  }>;
  onRefresh: () => void;
  onRecalculate?: () => void;
  onGoToFindJobs?: () => void;
  onGoToResume?: () => void;
  onGoToSaved?: () => void;
  onGoToApplications?: () => void;
  onOpenJobDetail?: (jobId: string) => void;
}

export function MainDashboardSummary({
  metrics,
  hasProfile,
  staleCount = 0,
  isLoading,
  isRecalculating = false,
  loadError,
  recentScans = [],
  recentJobs = [],
  upcomingApplications = [],
  onRefresh,
  onRecalculate,
  onGoToFindJobs,
  onGoToResume,
  onGoToSaved,
  onGoToApplications,
  onOpenJobDetail,
}: MainDashboardSummaryProps) {
  return (
    <div className="section-stack" data-testid="overview-page">
      <section className="resume-card" aria-label="JobMatch AI Dashboard">
        <div className="field-top-row">
          <div>
            <h2 className="section-title">Overview</h2>
            <p className="section-subtitle">
              Your local job-search summary across discovered portals, match quality, and applications.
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

        {(onGoToFindJobs || onGoToResume || onGoToSaved) && (
          <div className="quick-actions-row" data-testid="overview-quick-actions">
            {onGoToFindJobs && (
              <button type="button" className="primary-button" onClick={onGoToFindJobs}>
                Find Jobs / Start Scan
              </button>
            )}
            {onGoToResume && (
              <button type="button" className="secondary-button" onClick={onGoToResume}>
                {hasProfile ? 'Update Resume' : 'Upload Resume'}
              </button>
            )}
            {onGoToSaved && (
              <button type="button" className="secondary-button" onClick={onGoToSaved}>
                View Saved Jobs ({metrics.savedJobsCount})
              </button>
            )}
          </div>
        )}

        {loadError && (
          <div className="banner banner-error" role="alert">
            {loadError}
          </div>
        )}

        {!hasProfile && (
          <div className="banner banner-warn" role="note">
            Upload your resume whenever you&apos;re ready to see personalized match scores. Job discovery works without a resume.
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
            <span className="kpi-label">Total Discovered</span>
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
            <span className="kpi-label">In Progress</span>
            <strong className="kpi-value">{metrics.applicationsInProgressCount}</strong>
          </div>
          <div className="kpi-tile" data-testid="kpi-submitted-apps">
            <span className="kpi-label">Submitted</span>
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
            {metrics.lastScanStatus ?? 'Start a scan from Find Jobs to discover career portal openings.'}
          </p>
        </div>

        <p className="muted-inline">
          Disclaimer: Match percentages reflect deterministic resume-to-JD requirement alignment and
          do not predict hiring probability.
        </p>
      </section>

      <section className="resume-card" aria-label="Recent Activity" data-testid="overview-recent-activity">
        <h3 className="section-title">Recent Activity</h3>

        <div className="activity-grid">
          <div className="sub-card">
            <span className="field-label">Recent Scans</span>
            {recentScans.length === 0 ? (
              <p className="muted-inline">No portal scans recorded yet.</p>
            ) : (
              <ul className="compact-activity-list">
                {recentScans.slice(0, 3).map((scan) => (
                  <li key={scan.scanId} className="compact-activity-item">
                    <span>{new URL(scan.portalOrigin).hostname}</span>
                    <span className="muted-inline">
                      {scan.jobsDiscovered} jobs • {scan.state}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="sub-card">
            <span className="field-label">Recently Discovered Jobs</span>
            {recentJobs.length === 0 ? (
              <p className="muted-inline">No jobs discovered yet.</p>
            ) : (
              <ul className="compact-activity-list">
                {recentJobs.slice(0, 3).map((item) => (
                  <li key={item.job.id} className="compact-activity-item">
                    {onOpenJobDetail ? (
                      <button
                        type="button"
                        className="text-link-button"
                        onClick={() => onOpenJobDetail(item.job.id)}
                      >
                        {item.job.title}
                      </button>
                    ) : (
                      <span>{item.job.title}</span>
                    )}
                    <span className="muted-inline">{item.job.companyName ?? 'Company unknown'}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="sub-card">
            <span className="field-label">Upcoming Application Actions</span>
            {upcomingApplications.length === 0 ? (
              <p className="muted-inline">No upcoming next-action dates scheduled.</p>
            ) : (
              <ul className="compact-activity-list">
                {upcomingApplications.slice(0, 3).map(({ record, title, company }) => (
                  <li key={record.jobId} className="compact-activity-item">
                    {onGoToApplications ? (
                      <button
                        type="button"
                        className="text-link-button"
                        onClick={onGoToApplications}
                      >
                        {title} ({APPLICATION_STATUS_LABELS[record.status]})
                      </button>
                    ) : (
                      <span>{title}</span>
                    )}
                    <span className="muted-inline">
                      {company} • Due {record.nextActionDate}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
