import { useMemo, useState } from 'react';
import {
  APPLICATION_STATUSES,
  APPLICATION_STATUS_LABELS,
  type ApplicationRecord,
  type ApplicationStatus,
  type EvaluatedJobItem,
} from '../../core/results/types';
import {
  deleteApplicationRecord,
  type UpsertApplicationInput,
} from '../../storage/applications-repository';

import { sanitizeExternalHttpUrl } from '../../core/utils/url-safety';

type SortOption = 'updated_desc' | 'updated_asc' | 'next_action_asc';

interface ApplicationsSectionProps {
  applicationRecords: ApplicationRecord[];
  evaluatedJobs: EvaluatedJobItem[];
  onUpsertApplication: (input: UpsertApplicationInput) => Promise<ApplicationRecord>;
  onOpenDetail: (jobId: string) => void;
}

export function ApplicationsSection({
  applicationRecords,
  evaluatedJobs,
  onUpsertApplication,
  onOpenDetail,
}: ApplicationsSectionProps) {
  const [statusFilter, setStatusFilter] = useState<'all' | ApplicationStatus>('all');
  const [sortBy, setSortBy] = useState<SortOption>('updated_desc');

  const [draftNotes, setDraftNotes] = useState<Record<string, string>>({});
  const [draftDates, setDraftDates] = useState<Record<string, string>>({});
  const [draftNextDates, setDraftNextDates] = useState<Record<string, string>>({});
  const [draftUrls, setDraftUrls] = useState<Record<string, string>>({});

  const filteredAndSorted = useMemo(() => {
    const list =
      statusFilter === 'all'
        ? [...applicationRecords]
        : applicationRecords.filter((app) => app.status === statusFilter);

    list.sort((a, b) => {
      if (sortBy === 'updated_asc') {
        return a.updatedAt.localeCompare(b.updatedAt);
      }
      if (sortBy === 'next_action_asc') {
        const aDate = a.nextActionDate ?? '9999-12-31';
        const bDate = b.nextActionDate ?? '9999-12-31';
        const diff = aDate.localeCompare(bDate);
        return diff !== 0 ? diff : b.updatedAt.localeCompare(a.updatedAt);
      }
      return b.updatedAt.localeCompare(a.updatedAt);
    });

    return list;
  }, [applicationRecords, statusFilter, sortBy]);

  return (
    <section
      className="resume-card"
      aria-label="Job Applications"
      data-testid="applications-section"
    >
      <div>
        <h2 className="section-title">
          Applications ({filteredAndSorted.length} / {applicationRecords.length})
        </h2>
        <p className="section-subtitle">
          Manual 8-stage application lifecycle with status transition history. Saved bookmarks are
          never counted as submitted applications.
        </p>
      </div>

      <div className="two-col-inputs">
        <div className="field-group">
          <label className="field-label" htmlFor="applications-status-filter">
            Filter by Status
          </label>
          <select
            id="applications-status-filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | ApplicationStatus)}
          >
            <option value="all">All Statuses ({applicationRecords.length})</option>
            {APPLICATION_STATUSES.map((st) => (
              <option key={st} value={st}>
                {APPLICATION_STATUS_LABELS[st]} (
                {applicationRecords.filter((a) => a.status === st).length})
              </option>
            ))}
          </select>
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="applications-sort">
            Sort By
          </label>
          <select
            id="applications-sort"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortOption)}
          >
            <option value="updated_desc">Last Updated (Newest First)</option>
            <option value="updated_asc">Last Updated (Oldest First)</option>
            <option value="next_action_asc">Next-Action Date (Soonest First)</option>
          </select>
        </div>
      </div>

      {filteredAndSorted.length === 0 ? (
        <p className="muted-note" data-testid="applications-empty">
          No tracked applications match this filter. Click &ldquo;Track Application&rdquo; on any
          job card to start tracking its application progress.
        </p>
      ) : (
        <div className="match-results-box">
          {filteredAndSorted.map((app) => {
            const hasDiscovered = evaluatedJobs.some((e) => e.job.id === app.jobId);
            const originalHref = sanitizeExternalHttpUrl(app.originalUrl);
            const externalHref = sanitizeExternalHttpUrl(app.externalApplicationUrl);

            const notesVal = draftNotes[app.jobId] ?? app.notes;
            const appliedDateVal = draftDates[app.jobId] ?? app.appliedAt ?? '';
            const nextActionVal = draftNextDates[app.jobId] ?? app.nextActionDate ?? '';
            const extUrlVal = draftUrls[app.jobId] ?? app.externalApplicationUrl ?? '';

            return (
              <div
                key={app.jobId}
                className="sub-card"
                data-testid={`application-card-${app.jobId}`}
              >
                <div className="field-top-row">
                  <div>
                    <strong className="ledger-skill-name">{app.title}</strong>
                    <div className="muted-inline">
                      {app.companyName ?? 'Unknown company'} •{' '}
                      {app.location ?? app.country ?? 'Location unknown'}
                    </div>
                  </div>
                  <div className="badge-stack">
                    <span className="pill pill-found">
                      {APPLICATION_STATUS_LABELS[app.status]}
                    </span>
                    {app.notes.trim().length > 0 && (
                      <span className="pill pill-review" data-testid={`notes-indicator-${app.jobId}`}>
                        Has Notes
                      </span>
                    )}
                  </div>
                </div>

                <div className="muted-inline">
                  <strong>Applied Date:</strong> {app.appliedAt ?? 'Not set'} |{' '}
                  <strong>Last Updated:</strong> {new Date(app.updatedAt).toLocaleString()}
                  {app.nextActionDate ? ` | Next Action: ${app.nextActionDate}` : ''}
                </div>

                <div className="two-col-inputs">
                  <div className="field-group">
                    <label className="field-label" htmlFor={`track-status-${app.jobId}`}>
                      Application Status
                    </label>
                    <select
                      id={`track-status-${app.jobId}`}
                      value={app.status}
                      onChange={(e) =>
                        void onUpsertApplication({
                          job: {
                            id: app.jobId,
                            canonicalUrl: app.canonicalUrl,
                            originalUrl: app.originalUrl,
                            scanId: app.scanId,
                            title: app.title,
                            companyName: app.companyName,
                            location: app.location,
                            country: app.country,
                            workArrangement: app.workArrangement,
                            employmentType: app.employmentType,
                            sourceAts: app.sourceAts,
                          },
                          status: e.target.value as ApplicationStatus,
                          appliedAt: appliedDateVal || undefined,
                          nextActionDate: nextActionVal || null,
                          externalApplicationUrl: extUrlVal || null,
                          notes: notesVal,
                        })
                      }
                    >
                      {APPLICATION_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {APPLICATION_STATUS_LABELS[st]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="field-group">
                    <label className="field-label" htmlFor={`track-applied-date-${app.jobId}`}>
                      Application Date
                    </label>
                    <input
                      id={`track-applied-date-${app.jobId}`}
                      type="date"
                      value={appliedDateVal}
                      onChange={(e) =>
                        setDraftDates((prev) => ({ ...prev, [app.jobId]: e.target.value }))
                      }
                    />
                  </div>

                  <div className="field-group">
                    <label className="field-label" htmlFor={`track-next-date-${app.jobId}`}>
                      Next-Action Date
                    </label>
                    <input
                      id={`track-next-date-${app.jobId}`}
                      type="date"
                      value={nextActionVal}
                      onChange={(e) =>
                        setDraftNextDates((prev) => ({ ...prev, [app.jobId]: e.target.value }))
                      }
                    />
                  </div>

                  <div className="field-group">
                    <label className="field-label" htmlFor={`track-ext-url-${app.jobId}`}>
                      External Application URL (Optional)
                    </label>
                    <input
                      id={`track-ext-url-${app.jobId}`}
                      type="url"
                      placeholder="https://portal.example.com/my-application"
                      value={extUrlVal}
                      onChange={(e) =>
                        setDraftUrls((prev) => ({ ...prev, [app.jobId]: e.target.value }))
                      }
                    />
                  </div>
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor={`track-notes-${app.jobId}`}>
                    Personal Notes
                  </label>
                  <textarea
                    id={`track-notes-${app.jobId}`}
                    rows={2}
                    value={notesVal}
                    onChange={(e) =>
                      setDraftNotes((prev) => ({ ...prev, [app.jobId]: e.target.value }))
                    }
                  />
                </div>

                <details className="evidence-details">
                  <summary className="muted-inline">
                    Status Transition History ({app.statusHistory.length})
                  </summary>
                  <div className="evidence-body">
                    {app.statusHistory.map((tr, i) => (
                      <div key={`${tr.timestamp}-${i}`} className="muted-inline">
                        {tr.previousStatus
                          ? APPLICATION_STATUS_LABELS[tr.previousStatus]
                          : 'Created'}{' '}
                        → <strong>{APPLICATION_STATUS_LABELS[tr.newStatus]}</strong> (
                        {new Date(tr.timestamp).toLocaleString()})
                      </div>
                    ))}
                  </div>
                </details>

                <div className="dropzone-actions">
                  <button
                    type="button"
                    className="mini-button"
                    onClick={() =>
                      void onUpsertApplication({
                        job: {
                          id: app.jobId,
                          canonicalUrl: app.canonicalUrl,
                          originalUrl: app.originalUrl,
                          scanId: app.scanId,
                          title: app.title,
                          companyName: app.companyName,
                          location: app.location,
                          country: app.country,
                          workArrangement: app.workArrangement,
                          employmentType: app.employmentType,
                          sourceAts: app.sourceAts,
                        },
                        status: app.status,
                        appliedAt: appliedDateVal || null,
                        nextActionDate: nextActionVal || null,
                        externalApplicationUrl: extUrlVal || null,
                        notes: notesVal,
                      })
                    }
                  >
                    Save Tracking Details
                  </button>
                  {hasDiscovered && (
                    <button
                      type="button"
                      className="mini-button"
                      onClick={() => onOpenDetail(app.jobId)}
                    >
                      View Job Details
                    </button>
                  )}
                  {originalHref && (
                    <a
                      href={originalHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mini-button link-button"
                    >
                      Original Posting
                    </a>
                  )}
                  {externalHref && (
                    <a
                      href={externalHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mini-button link-button"
                    >
                      External App URL
                    </a>
                  )}
                  <button
                    type="button"
                    className="danger-button"
                    onClick={() => void deleteApplicationRecord(app.jobId)}
                  >
                    Remove Tracking
                  </button>
                </div>
                <div className="muted-inline">{app.manualTrackingDisclaimer}</div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
