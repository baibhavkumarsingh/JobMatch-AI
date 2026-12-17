import { useState } from 'react';
import type { ScanSessionRecord } from '../../core/crawler/types/scan';
import { computeScanHistorySummary } from '../../core/results/results-filter';
import type { EvaluatedJobItem } from '../../core/results/types';

function scanStateLabel(state: ScanSessionRecord['state']): {
  label: string;
  pillClass: string;
} {
  switch (state) {
    case 'completed':
      return { label: 'Completed', pillClass: 'pill-found' };
    case 'incomplete':
      return { label: 'Incomplete', pillClass: 'pill-unknown' };
    case 'blocked':
      return { label: 'Blocked', pillClass: 'pill-fail' };
    case 'cancelled':
      return { label: 'Cancelled', pillClass: 'pill-review' };
    case 'paused':
      return { label: 'Paused', pillClass: 'pill-unknown' };
    case 'error':
      return { label: 'Failed', pillClass: 'pill-fail' };
    default:
      return { label: state, pillClass: 'pill-review' };
  }
}

interface ScanHistorySectionProps {
  scans: ScanSessionRecord[];
  allEvaluatedJobs: EvaluatedJobItem[];
  onFilterResultsByScan: (scanId: string) => void;
  onDeleteScanRecord: (scanId: string) => Promise<void>;
}

export function ScanHistorySection({
  scans,
  allEvaluatedJobs,
  onFilterResultsByScan,
  onDeleteScanRecord,
}: ScanHistorySectionProps) {
  const [selectedScanId, setSelectedScanId] = useState<string | null>(null);
  const [confirmDeleteScanId, setConfirmDeleteScanId] = useState<string | null>(null);

  const selectedScan = scans.find((s) => s.scanId === selectedScanId) ?? null;

  return (
    <section
      className="resume-card"
      aria-label="Scan History"
      data-testid="scan-history-section"
    >
      <div>
        <h2 className="section-title">Scan History ({scans.length})</h2>
        <p className="section-subtitle">
          Persistent local scan logs. Removing a scan record preserves all discovered jobs and saved
          bookmarks.
        </p>
      </div>

      {scans.length === 0 ? (
        <p className="muted-note">No portal scans recorded yet.</p>
      ) : (
        <div className="match-results-box">
          {scans.map((scan) => {
            const summary = computeScanHistorySummary(scan, allEvaluatedJobs);
            const badge = scanStateLabel(scan.state);
            const confirming = confirmDeleteScanId === scan.scanId;

            return (
              <div
                key={scan.scanId}
                className="sub-card"
                data-testid={`scan-history-item-${scan.scanId}`}
              >
                <div className="field-top-row">
                  <div>
                    <strong className="ledger-skill-name">{summary.hostname}</strong>
                    <div className="muted-inline">
                      {scan.portalUrl} • {summary.platformLabel}
                    </div>
                  </div>
                  <span className={`pill ${badge.pillClass}`} data-testid="scan-history-status">
                    {badge.label}
                  </span>
                </div>

                <div className="muted-inline">
                  <strong>Started:</strong> {new Date(scan.startedAt).toLocaleString()} |{' '}
                  <strong>Completed:</strong>{' '}
                  {scan.finishedAt ? new Date(scan.finishedAt).toLocaleString() : 'In progress / paused'}
                </div>

                <div className="chip-row">
                  <span className="chip">Discovered: {summary.jobsDiscovered}</span>
                  <span className="chip">Unique: {summary.uniqueJobs}</span>
                  <span className="chip">Duplicates: {summary.duplicateCount}</span>
                  <span className="chip">Filtered Out: {summary.filteredOutCount}</span>
                  <span className="chip">Complete Desc: {summary.completeDescriptions}</span>
                  <span className="chip">Incomplete Desc: {summary.incompleteDescriptions}</span>
                  <span className="chip">Evaluated Matches: {summary.evaluatedMatchesCount}</span>
                </div>

                {(scan.stopReason || scan.failedRequestCount > 0) && (
                  <div className="muted-inline">
                    {scan.failedRequestCount > 0
                      ? `Failed requests: ${scan.failedRequestCount}. `
                      : ''}
                    {scan.stopReason ? `Stop reason: ${scan.stopReason}` : ''}
                  </div>
                )}

                <div className="dropzone-actions">
                  <button
                    type="button"
                    className="mini-button"
                    onClick={() =>
                      setSelectedScanId((prev) => (prev === scan.scanId ? null : scan.scanId))
                    }
                  >
                    {selectedScanId === scan.scanId ? 'Hide Scan Details' : 'Open Scan Details'}
                  </button>
                  <button
                    type="button"
                    className="mini-button"
                    onClick={() => onFilterResultsByScan(scan.scanId)}
                  >
                    View Jobs in Results
                  </button>
                  {!confirming ? (
                    <button
                      type="button"
                      className="danger-button"
                      onClick={() => setConfirmDeleteScanId(scan.scanId)}
                    >
                      Remove Scan Record
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="danger-button"
                        onClick={() => {
                          setConfirmDeleteScanId(null);
                          if (selectedScanId === scan.scanId) setSelectedScanId(null);
                          void onDeleteScanRecord(scan.scanId);
                        }}
                      >
                        Confirm Remove
                      </button>
                      <button
                        type="button"
                        className="mini-button"
                        onClick={() => setConfirmDeleteScanId(null)}
                      >
                        Cancel
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {selectedScan && (
        <div className="ledger-group" data-testid="scan-detail-panel">
          <strong className="ledger-group-title">
            Scan Detail: {selectedScan.portalUrl}
          </strong>
          <div className="muted-inline">
            Scan ID: {selectedScan.scanId} | Robots: {selectedScan.robotsStatus} | Completeness:{' '}
            {selectedScan.completenessStatus}
          </div>
          <div className="muted-inline">
            Sources Attempted: {selectedScan.sourcesAttempted.join(', ') || 'None'} | Completed:{' '}
            {selectedScan.sourcesCompleted.join(', ') || 'None'}
          </div>
          <div className="muted-inline">
            Status Message: {selectedScan.statusMessage}
          </div>
        </div>
      )}
    </section>
  );
}
