import { useCallback, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { detectAtsPortal } from '../../core/crawler/detection/ats-detector';
import {
  checkRequiredOriginPermissions,
  requestPortalPermissions,
} from '../../core/crawler/permissions';
import type { AtsDetectionResult } from '../../core/crawler/types/adapter';
import {
  DEFAULT_SCAN_FILTERS,
  type ScanEmploymentFilter,
  type ScanFilters,
  type ScanScopeMode,
  type ScanSessionRecord,
} from '../../core/crawler/types/scan';
import { emitDataChange } from '../../storage/data-events';
import { sendExtensionMessage } from '../../core/messaging/transport';
import { createRequestId } from '../../core/messaging/validator';

const ACTIVE_STATES = new Set(['detecting', 'discovering', 'enumerating', 'filtering']);

function formatHumanScanStage(session: ScanSessionRecord): string {
  switch (session.state) {
    case 'permission_required':
      return 'Requesting permission';
    case 'detecting':
      return 'Detecting portal';
    case 'discovering':
      return session.paginationProgress ? 'Processing pagination' : 'Discovering listings';
    case 'enumerating':
      return 'Extracting descriptions';
    case 'filtering':
      return 'Saving jobs';
    case 'completed':
      return session.jobsDiscovered > 0 ? 'Completed with results' : 'Completed with zero results';
    case 'incomplete':
      return 'Incomplete';
    case 'blocked':
      return 'Blocked';
    case 'paused':
      return 'Paused';
    case 'cancelled':
      return 'Cancelled';
    case 'error':
      return 'Error';
    default:
      return session.state;
  }
}

export function CareerScannerSection() {
  const [portalUrl, setPortalUrl] = useState('');
  const [activeTabInfo, setActiveTabInfo] = useState<{ id: number; origin: string } | null>(null);
  const [detection, setDetection] = useState<AtsDetectionResult | null>(null);
  const [permissionGranted, setPermissionGranted] = useState<boolean>(false);
  const [permissionNote, setPermissionNote] = useState<string | null>(null);

  const [filters, setFilters] = useState<ScanFilters>(DEFAULT_SCAN_FILTERS);
  const [session, setSession] = useState<ScanSessionRecord | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [uiError, setUiError] = useState<string | null>(null);

  const applySessionUpdate = useCallback((next: ScanSessionRecord | null) => {
    setSession(next);
    if (next) {
      emitDataChange('scans');
      emitDataChange('jobs');
    }
  }, []);

  const refreshDetectionAndPerms = useCallback(async (targetUrl: string) => {
    if (!targetUrl.trim()) {
      setDetection(null);
      setPermissionGranted(false);
      return;
    }

    const det = detectAtsPortal({ url: targetUrl.trim() });
    setDetection(det);

    if (det.requiredOrigins.length > 0) {
      const permCheck = await checkRequiredOriginPermissions(det.requiredOrigins);
      setPermissionGranted(permCheck.allGranted);
      setPermissionNote(
        permCheck.allGranted
          ? 'Host permission already granted for this portal.'
          : `Permission required for ${permCheck.missingPatterns.join(', ')} to read public job listings.`,
      );
    } else {
      setPermissionGranted(false);
      setPermissionNote(null);
    }

    try {
      const origin = new URL(targetUrl.trim()).origin;
      const statusRes = await sendExtensionMessage<ScanSessionRecord | null>(
        {
          type: 'GET_SCAN_STATUS',
          requestId: createRequestId(),
          sentAt: new Date().toISOString(),
          portalOrigin: origin,
        },
        { timeoutMs: 3000, targetContext: 'background' },
      );
      if (statusRes.ok && statusRes.data) {
        setSession(statusRes.data);
      }
    } catch {
      // Ignore status lookup failures when inactive
    }
  }, []);

  const loadActiveTabUrl = useCallback(async () => {
    try {
      if (browser?.tabs?.query) {
        const tabs = await browser.tabs.query({ active: true, currentWindow: true });
        const tab = tabs[0];
        const tabUrl = tab?.url ?? '';
        if (tabUrl.startsWith('http://') || tabUrl.startsWith('https://')) {
          if (typeof tab?.id === 'number') {
            setActiveTabInfo({ id: tab.id, origin: new URL(tabUrl).origin });
          }
          setPortalUrl(tabUrl);
          await refreshDetectionAndPerms(tabUrl);
        }
      }
    } catch {
      // Safe fallback in environments without tabs API
    }
  }, [refreshDetectionAndPerms]);

  useEffect(() => {
    void loadActiveTabUrl();
  }, [loadActiveTabUrl]);

  useEffect(() => {
    if (!session || !ACTIVE_STATES.has(session.state)) {
      return;
    }
    const timer = setInterval(() => {
      void sendExtensionMessage<ScanSessionRecord | null>(
        {
          type: 'GET_SCAN_STATUS',
          requestId: createRequestId(),
          sentAt: new Date().toISOString(),
          scanId: session.scanId,
        },
        { timeoutMs: 2500, targetContext: 'background' },
      ).then((res) => {
        if (res.ok && res.data) {
          applySessionUpdate(res.data);
        }
      });
    }, 600);
    return () => clearInterval(timer);
  }, [session]);

  const toggleEmploymentType = (type: ScanEmploymentFilter) => {
    setFilters((prev) => {
      const exists = prev.employmentTypes.includes(type);
      const nextTypes = exists
        ? prev.employmentTypes.filter((t) => t !== type)
        : [...prev.employmentTypes, type];
      return { ...prev, employmentTypes: nextTypes };
    });
  };

  const handleRequestPermission = async (): Promise<boolean> => {
    if (!detection || detection.requiredOrigins.length === 0) return false;
    setUiError(null);
    const permOutcome = await requestPortalPermissions(detection.requiredOrigins);
    setPermissionGranted(permOutcome.granted);
    if (!permOutcome.granted) {
      setPermissionNote(
        permOutcome.errorMessage ?? 'Permission required for this portal.',
      );
      return false;
    }
    setPermissionNote('Host permission granted for this portal.');
    return true;
  };

  const handleStartScan = async () => {
    setUiError(null);
    if (!portalUrl.trim()) {
      setUiError('Enter or open an active HTTP(S) career portal URL first.');
      return;
    }

    const det = detectAtsPortal({ url: portalUrl.trim() });
    setDetection(det);

    if (det.status === 'ambiguous') {
      setUiError(
        'Portal ATS detection is ambiguous. Verify the board URL before scanning.',
      );
      return;
    }

    if (det.requiredOrigins.length === 0) {
      setUiError('Unsupported or invalid career portal URL. Enter a valid HTTP(S) career page.');
      return;
    }

    let granted = permissionGranted;
    if (!granted) {
      granted = await handleRequestPermission();
      if (!granted) {
        return;
      }
    }

    let matchingTabId: number | undefined;
    try {
      const targetOrigin = new URL(portalUrl.trim()).origin;
      if (activeTabInfo && activeTabInfo.origin === targetOrigin) {
        matchingTabId = activeTabInfo.id;
      } else if (browser.tabs?.query) {
        const tabs = await browser.tabs.query({ active: true, currentWindow: true });
        const tab = tabs[0];
        if (typeof tab?.id === 'number' && tab.url && new URL(tab.url).origin === targetOrigin) {
          matchingTabId = tab.id;
          setActiveTabInfo({ id: tab.id, origin: targetOrigin });
        }
      }
    } catch {
      matchingTabId = undefined;
    }

    setIsBusy(true);
    try {
      const res = await sendExtensionMessage<ScanSessionRecord>(
        {
          type: 'START_SCAN',
          requestId: createRequestId(),
          sentAt: new Date().toISOString(),
          portalUrl: portalUrl.trim(),
          filters,
          hasPermission: granted,
          tabId: matchingTabId,
          allowGeneric: !det.adapterAvailable,
        },
        { timeoutMs: 30000, targetContext: 'background' },
      );

      if (!res.ok) {
        setUiError(`[${res.error.code}] ${res.error.message}`);
      } else {
        applySessionUpdate(res.data);
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handlePause = async () => {
    if (!session) return;
    const res = await sendExtensionMessage<ScanSessionRecord>(
      {
        type: 'PAUSE_SCAN',
        requestId: createRequestId(),
        sentAt: new Date().toISOString(),
        scanId: session.scanId,
      },
      { timeoutMs: 4000, targetContext: 'background' },
    );
    if (res.ok) applySessionUpdate(res.data);
  };

  const handleResume = async () => {
    if (!session) return;
    setIsBusy(true);
    setUiError(null);
    try {
      const res = await sendExtensionMessage<ScanSessionRecord>(
        {
          type: 'RESUME_SCAN',
          requestId: createRequestId(),
          sentAt: new Date().toISOString(),
          scanId: session.scanId,
        },
        { timeoutMs: 30000, targetContext: 'background' },
      );
      if (!res.ok) {
        setUiError(`[${res.error.code}] ${res.error.message}`);
      } else {
        applySessionUpdate(res.data);
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleCancel = async () => {
    if (!session) return;
    const res = await sendExtensionMessage<ScanSessionRecord>(
      {
        type: 'CANCEL_SCAN',
        requestId: createRequestId(),
        sentAt: new Date().toISOString(),
        scanId: session.scanId,
      },
      { timeoutMs: 4000, targetContext: 'background' },
    );
    if (res.ok) applySessionUpdate(res.data);
  };

  const portalOriginDisplay = (() => {
    try {
      return new URL(portalUrl).origin;
    } catch {
      return 'Not set';
    }
  })();

  const isRunningState = isBusy || (session !== null && ACTIVE_STATES.has(session.state));
  const canResume = session?.state === 'paused' || session?.state === 'incomplete';

  return (
    <section className="resume-card" aria-label="Career Portal Scanner">
      <div className="field-top-row">
        <div>
          <h2 className="section-title">Career Portal Scanner</h2>
          <p className="section-subtitle">
            Detects verified public ATS job boards and discovers accessible listings locally.
          </p>
        </div>
        <button type="button" className="mini-button" onClick={() => void loadActiveTabUrl()}>
          Detect Active Tab
        </button>
      </div>

      <div className="field-group">
        <label className="field-label" htmlFor="scanner-portal-url">
          Career Portal URL
        </label>
        <input
          id="scanner-portal-url"
          type="url"
          placeholder="https://boards.greenhouse.io/company"
          value={portalUrl}
          onChange={(e) => {
            setPortalUrl(e.target.value);
            void refreshDetectionAndPerms(e.target.value);
          }}
        />
      </div>

      <div className="sub-card">
        <div className="field-top-row">
          <span className="field-label">Portal Origin</span>
          <span className="muted-inline">{portalOriginDisplay}</span>
        </div>
        <div className="field-top-row">
          <span className="field-label">Detected Portal / ATS</span>
          <span
            className={`pill ${
              detection?.adapterAvailable ? 'pill-found' : 'pill-unknown'
            }`}
            data-testid="detected-ats"
          >
            {detection
              ? `${detection.platform} (${detection.status})`
              : 'Not detected'}
          </span>
        </div>
        {detection && (
          <div className="field-top-row">
            <span className="field-label">Detection Confidence</span>
            <span className="muted-inline" data-testid="detection-confidence">
              {detection.confidence}
            </span>
          </div>
        )}
        <div className="field-top-row">
          <span className="field-label">Permission Status</span>
          <span
            className={`pill ${permissionGranted ? 'pill-found' : 'pill-unknown'}`}
            data-testid="permission-status"
          >
            {permissionGranted ? 'Granted' : 'Permission Required'}
          </span>
        </div>
        {permissionNote && <p className="muted-note">{permissionNote}</p>}
        {detection && detection.evidence.length > 0 && (
          <p className="muted-inline">{detection.evidence[0]}</p>
        )}
      </div>

      <div className="sub-card">
        <strong className="subsection-title">Scan Filters</strong>
        <div className="two-col-inputs">
          <div className="field-group">
            <label className="field-label" htmlFor="scanner-country">
              Country
            </label>
            <input
              id="scanner-country"
              type="text"
              value={filters.country}
              onChange={(e) => setFilters({ ...filters, country: e.target.value })}
            />
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="scanner-scope">
              Scan Mode
            </label>
            <select
              id="scanner-scope"
              value={filters.scopeMode}
              onChange={(e) =>
                setFilters({ ...filters, scopeMode: e.target.value as ScanScopeMode })
              }
            >
              <option value="current_filters">Current Filters</option>
              <option value="entire_accessible_portal">Entire Accessible Portal</option>
            </select>
          </div>
        </div>
        <div className="dropzone-actions">
          <label className="muted-inline">
            <input
              type="checkbox"
              checked={filters.employmentTypes.includes('full-time')}
              onChange={() => toggleEmploymentType('full-time')}
            />{' '}
            Full-time
          </label>
          <label className="muted-inline">
            <input
              type="checkbox"
              checked={filters.employmentTypes.includes('internship')}
              onChange={() => toggleEmploymentType('internship')}
            />{' '}
            Internships
          </label>
        </div>
        <p className="muted-note">
          Note: When a portal does not support native pre-crawl filters, Country and Experience filters are applied locally after discovery.
        </p>
      </div>

      <div className="dropzone-actions">
        <button
          type="button"
          className="primary-button"
          onClick={() => void handleStartScan()}
          disabled={isRunningState}
        >
          {isRunningState ? 'Scanning...' : 'Start Scan'}
        </button>

        {isRunningState && (
          <button type="button" className="secondary-button" onClick={() => void handlePause()}>
            Pause Scan
          </button>
        )}

        {canResume && !isRunningState && (
          <button type="button" className="secondary-button" onClick={() => void handleResume()}>
            Resume Scan
          </button>
        )}

        {session && (isRunningState || canResume) && (
          <button type="button" className="danger-button" onClick={() => void handleCancel()}>
            Cancel Scan
          </button>
        )}
      </div>

      {uiError && (
        <div className="banner banner-error" role="alert">
          {uiError}
        </div>
      )}

      {session && (
        <div className="sub-card" data-testid="scan-session-summary">
          <div className="field-top-row">
            <span className="field-label">Scan Progress</span>
            <span
              className={`pill ${
                session.state === 'completed' && session.jobsDiscovered > 0
                  ? 'pill-found'
                  : session.state === 'blocked' || session.state === 'error'
                    ? 'pill-fail'
                    : 'pill-unknown'
              }`}
              data-testid="scan-state"
            >
              {formatHumanScanStage(session)}
            </span>
          </div>
          <p className="muted-note" data-testid="scan-status-message">
            {session.statusMessage}
          </p>
          <div className="two-col-inputs">
            <span className="muted-inline" data-testid="jobs-discovered">
              Jobs Discovered: <strong>{session.jobsDiscovered}</strong>
            </span>
            <span className="muted-inline" data-testid="jobs-retained">
              Jobs Retained: <strong>{session.jobsRetained}</strong>
            </span>
            <span className="muted-inline" data-testid="descriptions-extracted">
              Complete Descriptions: <strong>{session.descriptionsExtracted ?? 0}</strong>
            </span>
            <span className="muted-inline" data-testid="listing-summaries-extracted">
              Listing Summaries: <strong>{session.listingSummariesExtracted ?? 0}</strong>
            </span>
            <span className="muted-inline" data-testid="duplicates-count">
              Duplicates Removed: <strong>{session.duplicateCount}</strong>
            </span>
          </div>

          {session.stopReason && (
            <p className="banner banner-warn" role="status">
              {session.stopReason}
            </p>
          )}

          <details className="evidence-details" data-testid="scanner-diagnostics">
            <summary>Diagnostic details</summary>
            <div className="two-col-inputs">
              <span className="muted-inline" data-testid="listing-urls-discovered">
                Listing URLs: <strong>{session.listingUrlsDiscovered ?? session.jobsDiscovered}</strong>
              </span>
              <span className="muted-inline" data-testid="incomplete-descriptions">
                Incomplete Descriptions: <strong>{session.incompleteDescriptions ?? 0}</strong>
              </span>
              <span className="muted-inline" data-testid="failed-requests">
                Failed Requests: <strong>{session.failedRequestCount}</strong>
              </span>
              <span className="muted-inline" data-testid="pages-inspected">
                Pages / Sitemaps: <strong>{session.pagesOrSitemapsInspected ?? 0}</strong>
              </span>
            </div>
            {session.discoveryMethod && (
              <p className="muted-inline" data-testid="discovery-method">
                Discovery Method: <strong>{session.discoveryMethod}</strong>
                {session.paginationProgress ? ` | Pagination: ${session.paginationProgress}` : ''}
                {typeof session.matchedJobsCount === 'number'
                  ? ` | Phase 3 Matches: ${session.matchedJobsCount}`
                  : ''}
              </p>
            )}
            <p className="muted-inline" data-testid="last-activity">
              Completeness: <strong>{session.completenessStatus}</strong>
              {session.completionOutcome ? ` (${session.completionOutcome})` : ''} | Last Activity:{' '}
              {session.lastActivityAt ?? session.updatedAt}
            </p>
            {session.sourcesAttempted.length > 0 && (
              <p className="muted-inline">
                Source: {session.sourcesAttempted.join(', ')} (robots: {session.robotsStatus})
              </p>
            )}
            {session.diagnosticSummary && (
              <p className="muted-inline">{session.diagnosticSummary}</p>
            )}
            {session.domDiagnostics && (
              <div className="muted-inline" data-testid="dom-diagnostics-details">
                <p>
                  DOM Ready: <strong>{session.domDiagnostics.readyState}</strong> | Cards:{' '}
                  <strong>{session.domDiagnostics.visibleCardCandidates}</strong> | Selectors:{' '}
                  <strong>{session.domDiagnostics.selectorMatches}</strong> | Accepted:{' '}
                  <strong>{session.domDiagnostics.acceptedCount}</strong> | Wait:{' '}
                  <strong>{session.domDiagnostics.waitCyclesMs}ms</strong> (DOM changes:{' '}
                  <strong>{session.domDiagnostics.domChangesObserved}</strong>)
                </p>
                <p>
                  Pagination Controls: <strong>{session.domDiagnostics.paginationControlCount}</strong> | Loading:{' '}
                  <strong>{session.domDiagnostics.pageAppearsLoading ? 'yes' : 'no'}</strong> | Empty:{' '}
                  <strong>{session.domDiagnostics.pageAppearsEmpty ? 'yes' : 'no'}</strong>
                  {Object.keys(session.domDiagnostics.rejectedByReason).length > 0
                    ? ` | Rejected: ${Object.entries(session.domDiagnostics.rejectedByReason)
                        .map(([k, v]) => `${k}=${v}`)
                        .join(', ')}`
                    : ''}
                </p>
                {session.domDiagnostics.rejectionSamples &&
                  session.domDiagnostics.rejectionSamples.length > 0 && (
                    <p data-testid="dom-rejection-samples">
                      Samples:{' '}
                      {session.domDiagnostics.rejectionSamples
                        .map((s) => `[${s.reason}] <${s.tag}${s.classes ? `.${s.classes.split(' ').join('.')}` : ''}> "${s.textPreview}"`)
                        .join(' ; ')}
                    </p>
                  )}
              </div>
            )}
            {session.failedRequestSamples && session.failedRequestSamples.length > 0 && (
              <p className="muted-inline" data-testid="failed-request-samples">
                Failed Request Samples:{' '}
                {session.failedRequestSamples
                  .map((f) => `${f.url} (${f.status ?? 'network'}: ${f.errorMessage})`)
                  .join(' ; ')}
              </p>
            )}
          </details>
        </div>
      )}
    </section>
  );
}
