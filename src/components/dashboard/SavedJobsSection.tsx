import {
  APPLICATION_STATUS_LABELS,
  type ApplicationRecord,
  type EvaluatedJobItem,
  type SavedJobRecord,
} from '../../core/results/types';
import type { UpsertApplicationInput } from '../../storage/applications-repository';
import { unsaveJobBookmark } from '../../storage/saved-jobs-repository';

import { sanitizeExternalHttpUrl } from '../../core/utils/url-safety';

interface SavedJobsSectionProps {
  savedJobs: SavedJobRecord[];
  evaluatedJobs: EvaluatedJobItem[];
  applicationRecords: ApplicationRecord[];
  compareIds: string[];
  onStartTracking: (input: UpsertApplicationInput) => Promise<ApplicationRecord>;
  onOpenDetail: (jobId: string) => void;
  onToggleCompare: (jobId: string) => void;
}

export function SavedJobsSection({
  savedJobs,
  evaluatedJobs,
  applicationRecords,
  compareIds,
  onStartTracking,
  onOpenDetail,
  onToggleCompare,
}: SavedJobsSectionProps) {
  return (
    <section className="resume-card" aria-label="Saved Jobs">
      <div>
        <h2 className="section-title">Saved Jobs ({savedJobs.length})</h2>
        <p className="section-subtitle">
          Bookmarked roles preserved independently of rescans, scan-history cleanup, or application
          status.
        </p>
      </div>

      {savedJobs.length === 0 ? (
        <p className="muted-note">
          No jobs saved yet. Click &ldquo;Save Job&rdquo; on any job card to bookmark it here.
        </p>
      ) : (
        <div className="match-results-box" data-testid="saved-jobs-list">
          {savedJobs.map((saved) => {
            const matchedItem = evaluatedJobs.find(
              (e) => e.job.id === saved.jobId || e.job.canonicalUrl === saved.canonicalUrl,
            );
            const liveEval = matchedItem?.evaluation;
            const appRec = applicationRecords.find(
              (a) => a.jobId === saved.jobId || a.canonicalUrl === saved.canonicalUrl,
            );
            const displayScore =
              liveEval?.technicalMatch.score ?? saved.snapshotMatchScore;
            const displayElig =
              liveEval?.eligibility.status ?? saved.snapshotEligibilityStatus;
            const href = sanitizeExternalHttpUrl(saved.originalUrl);

            return (
              <div
                key={saved.jobId}
                className="sub-card"
                data-testid={`saved-job-${saved.jobId}`}
              >
                <div className="field-top-row">
                  <div>
                    <strong className="ledger-skill-name">{saved.title}</strong>
                    <div className="muted-inline">
                      {saved.companyName ?? 'Unknown company'} •{' '}
                      {saved.location ?? saved.country ?? 'Location unknown'}
                    </div>
                  </div>
                  <div className="badge-stack">
                    {displayScore !== null && (
                      <span className="pill pill-review">{displayScore}% match</span>
                    )}
                    {displayElig && (
                      <span
                        className={`pill ${
                          displayElig === 'Eligible'
                            ? 'pill-found'
                            : displayElig === 'Not Eligible'
                              ? 'pill-fail'
                              : 'pill-unknown'
                        }`}
                      >
                        {displayElig}
                      </span>
                    )}
                  </div>
                </div>

                <div className="muted-inline">
                  Saved: {new Date(saved.savedAt).toLocaleDateString()}
                  {!matchedItem && ' • Preserved locally (not in current scan list)'}
                  {appRec && ` • Application: ${APPLICATION_STATUS_LABELS[appRec.status]}`}
                  {!appRec &&
                    saved.applicationStatus &&
                    ` • Legacy note (${saved.applicationStatus})`}
                </div>

                <div className="dropzone-actions">
                  {matchedItem && (
                    <button
                      type="button"
                      className="mini-button"
                      onClick={() => onOpenDetail(matchedItem.job.id)}
                    >
                      View Details
                    </button>
                  )}
                  <button
                    type="button"
                    className="mini-button"
                    onClick={() =>
                      void onStartTracking({
                        job: {
                          id: saved.jobId,
                          canonicalUrl: saved.canonicalUrl,
                          originalUrl: saved.originalUrl,
                          scanId: saved.scanId,
                          title: saved.title,
                          companyName: saved.companyName,
                          location: saved.location,
                          country: saved.country,
                          workArrangement: saved.workArrangement,
                          employmentType: saved.employmentType,
                          sourceAts: saved.sourceAts,
                        },
                        status: appRec?.status ?? 'not_applied',
                      })
                    }
                  >
                    {appRec ? `App: ${APPLICATION_STATUS_LABELS[appRec.status]}` : 'Track Application'}
                  </button>
                  {matchedItem && (
                    <button
                      type="button"
                      className="mini-button"
                      onClick={() => onToggleCompare(matchedItem.job.id)}
                    >
                      {compareIds.includes(matchedItem.job.id)
                        ? 'Selected for Compare'
                        : 'Compare'}
                    </button>
                  )}
                  {href && (
                    <a
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mini-button link-button"
                    >
                      Open Original Link
                    </a>
                  )}
                  <button
                    type="button"
                    className="danger-button"
                    onClick={() => void unsaveJobBookmark(saved.jobId)}
                  >
                    Remove Bookmark
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
