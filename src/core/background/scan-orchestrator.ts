import { browser } from 'wxt/browser';
import { loadSavedProfileBundle } from '../../storage/resume-repository';
import {
  clearCrawlWakeupAlarmIfIdle,
  ensureCrawlWakeupAlarm,
  verifyAndRecoverPortalTab,
} from './crawl-alarm-coordinator';
import {
  claimCrawlTaskById,
  claimCrawlTasksBatch,
  completeLeasedTask,
  enqueueCrawlTasks,
  getQueueCountsForScan,
  recordRejectionSample,
} from '../../storage/crawl-queue-repository';
import {
  deleteDiscoveredJobsByIds,
  findActiveScanForOrigin,
  loadJobsForScan,
  loadLatestScanForOrigin,
  loadScanSession,
  saveScanSession,
  upsertDiscoveredJobsBatch,
} from '../../storage/scan-repository';
import { detectAtsPortal } from '../crawler/detection/ats-detector';
import { runStructuredDiscoveryScan } from '../crawler/discovery/discovery-coordinator';
import type { DomPageSnapshot } from '../crawler/dom/dom-job-discovery';
import type { PaginationAdvanceOutcome } from '../crawler/dom/pagination-driver';
import {
  runGenericPortalScan,
  type GenericOffscreenBridge,
  type TabDomBridge,
} from '../crawler/generic/generic-discovery';
import type { ParsedSitemapXml } from '../crawler/generic/sitemap-parser';
import type { AtsDetectionResult, FetchLike } from '../crawler/types/adapter';
import type { PaginationDetection } from '../crawler/types/generic';
import type { ScanFilters, ScanSessionRecord } from '../crawler/types/scan';
import { sendExtensionMessage } from '../messaging/transport';
import { createRequestId, isMessageResult } from '../messaging/validator';
import type {
  OffscreenDetailHtmlResult,
  OffscreenListingHtmlResult,
} from '../offscreen/handler';
import type { CandidateProfileBundle } from '../types/resume';
import { ensureOffscreenDocument, type OffscreenApiDeps } from './offscreen-manager';

export interface ScanOrchestratorDeps {
  fetchFn?: FetchLike;
  onProgress?: (session: ScanSessionRecord) => void;
  tabDomBridge?: TabDomBridge | null;
  offscreenBridge?: GenericOffscreenBridge | null;
  createTabDomBridge?: (tabId: number) => Promise<TabDomBridge | null>;
  createOffscreenBridge?: () => Promise<GenericOffscreenBridge | null>;
  loadCandidateProfile?: () => Promise<CandidateProfileBundle | null>;
  offscreenDeps?: OffscreenApiDeps | null;
}

const activeRuns = new Map<string, Promise<ScanSessionRecord>>();

function defaultFetch(): FetchLike {
  return (input, init) => globalThis.fetch(input, init);
}

async function defaultCreateTabDomBridge(tabId: number): Promise<TabDomBridge | null> {
  if (!browser?.scripting?.executeScript || !browser?.tabs?.sendMessage || tabId < 0) {
    return null;
  }

  try {
    await browser.scripting.executeScript({
      target: { tabId },
      files: ['/content-scripts/content.js'],
    });
  } catch {
    return null;
  }

  return {
    extractCurrentPage: async () => {
      const raw: unknown = await browser.tabs.sendMessage(tabId, {
        type: 'EXTRACT_PAGE_LISTINGS',
        requestId: createRequestId(),
        sentAt: new Date().toISOString(),
      });
      if (!isMessageResult<{ snapshot: DomPageSnapshot; pagination: PaginationDetection }>(raw)) {
        throw new Error('Malformed content script listing response.');
      }
      if (!raw.ok) {
        throw new Error(raw.error.message);
      }
      return raw.data;
    },
    advancePagination: async () => {
      const raw: unknown = await browser.tabs.sendMessage(tabId, {
        type: 'ADVANCE_PORTAL_PAGINATION',
        requestId: createRequestId(),
        sentAt: new Date().toISOString(),
      });
      if (
        !isMessageResult<{
          outcome: PaginationAdvanceOutcome;
          snapshot: DomPageSnapshot;
          pagination: PaginationDetection;
        }>(raw)
      ) {
        throw new Error('Malformed content script pagination response.');
      }
      if (!raw.ok) {
        throw new Error(raw.error.message);
      }
      return raw.data;
    },
  };
}

async function defaultCreateOffscreenBridge(
  offscreenDeps?: OffscreenApiDeps | null,
): Promise<GenericOffscreenBridge | null> {
  const ensured = await ensureOffscreenDocument(offscreenDeps);
  if (!ensured.ok) {
    return null;
  }
  if (ensured.created) {
    await new Promise((resolve) => setTimeout(resolve, 60));
  }

  return {
    parseSitemapXml: async (xmlText: string, portalOrigin: string) => {
      const res = await sendExtensionMessage<ParsedSitemapXml>(
        {
          type: 'PARSE_SITEMAP_XML',
          requestId: createRequestId(),
          sentAt: new Date().toISOString(),
          xmlText,
          portalOrigin,
        },
        { timeoutMs: 10000, targetContext: 'offscreen' },
      );
      if (!res.ok) {
        throw new Error(res.error.message);
      }
      return res.data;
    },
    extractDetailFromHtml: async ({ candidateJob, rawHtml, targetUrl }) => {
      const res = await sendExtensionMessage<OffscreenDetailHtmlResult>(
        {
          type: 'EXTRACT_JOB_DETAIL_HTML',
          requestId: createRequestId(),
          sentAt: new Date().toISOString(),
          rawHtml,
          targetUrl,
          fallbackTitle: candidateJob.title,
          fallbackCompany: candidateJob.companyName,
        },
        { timeoutMs: 10000, targetContext: 'offscreen' },
      );
      if (!res.ok) {
        throw new Error(res.error.message);
      }
      return res.data;
    },
    parseListingHtml: async (rawHtml: string, pageUrl: string) => {
      const res = await sendExtensionMessage<OffscreenListingHtmlResult>(
        {
          type: 'PARSE_LISTING_HTML',
          requestId: createRequestId(),
          sentAt: new Date().toISOString(),
          rawHtml,
          pageUrl,
        },
        { timeoutMs: 10000, targetContext: 'offscreen' },
      );
      if (!res.ok) {
        throw new Error(res.error.message);
      }
      return res.data;
    },
  };
}

export class ScanOrchestrator {
  private readonly fetchFn: FetchLike;
  private readonly onProgress?: (session: ScanSessionRecord) => void;
  private readonly deps: ScanOrchestratorDeps;

  constructor(deps?: ScanOrchestratorDeps) {
    this.deps = deps ?? {};
    this.fetchFn = deps?.fetchFn ?? defaultFetch();
    this.onProgress = deps?.onProgress;
  }

  detectPortal(url: string): AtsDetectionResult {
    return detectAtsPortal({ url });
  }

  async startScan(input: {
    portalUrl: string;
    filters: ScanFilters;
    hasPermission: boolean;
    tabId?: number;
    allowGeneric?: boolean;
    waitForCompletion?: boolean;
  }): Promise<{ ok: true; session: ScanSessionRecord } | { ok: false; code: string; message: string }> {
    let portalOrigin: string;
    try {
      portalOrigin = new URL(input.portalUrl).origin;
    } catch {
      return { ok: false, code: 'VALIDATION_ERROR', message: 'Invalid career portal URL.' };
    }

    // Prevent duplicate concurrent scans for the same portal
    const existingActive = await findActiveScanForOrigin(portalOrigin);
    if (existingActive || activeRuns.has(portalOrigin)) {
      return {
        ok: false,
        code: 'DUPLICATE_SCAN',
        message: `A scan is already active for ${portalOrigin}.`,
      };
    }

    const detection = detectAtsPortal({ url: input.portalUrl });
    const isGenericPortal =
      !detection.adapterAvailable && detection.status !== 'ambiguous' && input.allowGeneric !== false;
    const now = new Date().toISOString();
    const scanId = `scan_${createRequestId()}`;

    if (!input.hasPermission && (detection.adapterAvailable || isGenericPortal)) {
      const permSession: ScanSessionRecord = {
        scanId,
        portalOrigin,
        portalUrl: input.portalUrl,
        atsDetection: detection,
        filters: input.filters,
        startedAt: now,
        finishedAt: now,
        updatedAt: now,
        state: 'permission_required',
        statusMessage: 'Permission required for this portal before scanning public listings.',
        jobsDiscovered: 0,
        jobsRetained: 0,
        duplicateCount: 0,
        failedRequestCount: 0,
        sourcesAttempted: [],
        sourcesCompleted: [],
        robotsStatus: 'not_checked',
        stopReason: 'Host permission not yet granted.',
        completenessStatus: 'none',
        cursorState: { nextOffset: 0, pageIndex: 0, knownTotal: null },
      };
      await saveScanSession(permSession);
      return { ok: true, session: permSession };
    }

    const initialSession: ScanSessionRecord = {
      scanId,
      portalOrigin,
      portalUrl: input.portalUrl,
      atsDetection: detection,
      filters: input.filters,
      startedAt: now,
      finishedAt: null,
      updatedAt: now,
      state: 'detecting',
      statusMessage: detection.adapterAvailable
        ? `${detection.platform} source detected. Starting scan...`
        : isGenericPortal
          ? `Generic career portal detected (${portalOrigin}). Starting evidence-based discovery...`
          : 'Portal ATS detection is ambiguous or disabled.',
      jobsDiscovered: 0,
      jobsRetained: 0,
      duplicateCount: 0,
      failedRequestCount: 0,
      sourcesAttempted: [],
      sourcesCompleted: [],
      robotsStatus: 'not_checked',
      stopReason: null,
      completenessStatus: 'none',
      cursorState: { nextOffset: 0, pageIndex: 0, knownTotal: null },
      originTabId: input.tabId ?? null,
      ...(detection.adapterAvailable ? { discoveryMethod: 'ats_api' as const } : {}),
    };

    await saveScanSession(initialSession);
    void ensureCrawlWakeupAlarm().catch(() => {});

    const runPromise = (
      isGenericPortal
        ? this.runGenericWorkflow(initialSession, input.tabId)
        : runStructuredDiscoveryScan({
            initialSession,
            fetchFn: this.fetchFn,
            onProgress: this.onProgress,
            persistence: {
              saveSession: (s) => saveScanSession(s),
              loadSession: (id) => loadScanSession(id),
              upsertJobsBatch: (jobs) => upsertDiscoveredJobsBatch(jobs),
              loadJobsForScan: (id) => loadJobsForScan(id),
            },
          })
    ).catch(async (err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      const latest = (await loadScanSession(initialSession.scanId)) ?? initialSession;
      const failed: ScanSessionRecord = {
        ...latest,
        state: 'error',
        completionOutcome: 'error',
        stopReason: msg,
        statusMessage: `Scan failed: ${msg}`,
        finishedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      await saveScanSession(failed);
      this.onProgress?.(failed);
      return failed;
    }).finally(() => {
      activeRuns.delete(portalOrigin);
      void clearCrawlWakeupAlarmIfIdle().catch(() => {});
    });

    activeRuns.set(portalOrigin, runPromise);
    if (input.waitForCompletion === false) {
      return { ok: true, session: initialSession };
    }
    const completedOrStopped = await runPromise;
    return { ok: true, session: completedOrStopped };
  }

  private async runGenericWorkflow(
    initialSession: ScanSessionRecord,
    tabId?: number,
  ): Promise<ScanSessionRecord> {
    const tabDomBridge =
      this.deps.tabDomBridge !== undefined
        ? this.deps.tabDomBridge
        : tabId !== undefined
          ? await (this.deps.createTabDomBridge ?? defaultCreateTabDomBridge)(tabId)
          : null;

    const offscreenBridge =
      this.deps.offscreenBridge !== undefined
        ? this.deps.offscreenBridge
        : typeof DOMParser === 'undefined'
          ? await (
              this.deps.createOffscreenBridge ??
              (() => defaultCreateOffscreenBridge(this.deps.offscreenDeps))
            )()
          : null;

    const candidateProfile = this.deps.loadCandidateProfile
      ? await this.deps.loadCandidateProfile()
      : await loadSavedProfileBundle().catch(() => null);

    return runGenericPortalScan({
      initialSession,
      fetchFn: this.fetchFn,
      tabDomBridge,
      offscreenBridge,
      candidateProfile,
      onProgress: this.onProgress,
      persistence: {
        saveSession: (s) => saveScanSession(s),
        loadSession: (id) => loadScanSession(id),
        upsertJobsBatch: (jobs) => upsertDiscoveredJobsBatch(jobs),
        loadJobsForScan: (id) => loadJobsForScan(id),
        deleteJobsByIds: (ids) => deleteDiscoveredJobsByIds(ids),
        queueDeps: {
          enqueueTasks: (tasks) => enqueueCrawlTasks(tasks),
          claimBatch: (opts) => claimCrawlTasksBatch(opts),
          claimTaskById: (opts) => claimCrawlTaskById(opts),
          completeTask: (opts) => completeLeasedTask(opts),
          getQueueCounts: (id) => getQueueCountsForScan(id),
          recordRejectionSample: (rec) => recordRejectionSample(rec),
        },
      },
    });
  }

  async pauseScan(scanId: string): Promise<ScanSessionRecord | null> {
    const current = await loadScanSession(scanId);
    if (!current) return null;
    const paused: ScanSessionRecord = {
      ...current,
      state: 'paused',
      statusMessage: 'Scan paused by user.',
      stopReason: 'Paused by user.',
      updatedAt: new Date().toISOString(),
    };
    await saveScanSession(paused);
    this.onProgress?.(paused);
    return paused;
  }

  async resumeScan(
    scanId: string,
    options?: { waitForCompletion?: boolean },
  ): Promise<{ ok: true; session: ScanSessionRecord } | { ok: false; message: string }> {
    const current = await loadScanSession(scanId);
    if (!current) {
      return { ok: false, message: 'Scan session not found.' };
    }
    if (current.state !== 'paused' && current.state !== 'incomplete') {
      return { ok: false, message: `Scan in state "${current.state}" cannot be resumed.` };
    }
    if (activeRuns.has(current.portalOrigin)) {
      return { ok: false, message: `A scan is already running for ${current.portalOrigin}.` };
    }

    const resumedSession: ScanSessionRecord = {
      ...current,
      state: 'enumerating',
      finishedAt: null,
      stopReason: null,
      statusMessage: 'Resuming scan from last persisted batch...',
      updatedAt: new Date().toISOString(),
    };
    await saveScanSession(resumedSession);

    const isGenericPortal =
      !resumedSession.atsDetection.adapterAvailable &&
      resumedSession.atsDetection.status !== 'ambiguous';

    const recoveredTab = isGenericPortal
      ? await verifyAndRecoverPortalTab(current.originTabId ?? null, current.portalOrigin)
      : { tabId: null, reason: null };

    void ensureCrawlWakeupAlarm().catch(() => {});

    const runPromise = (
      isGenericPortal
        ? this.runGenericWorkflow(resumedSession, recoveredTab.tabId ?? undefined)
        : runStructuredDiscoveryScan({
            initialSession: resumedSession,
            fetchFn: this.fetchFn,
            onProgress: this.onProgress,
            persistence: {
              saveSession: (s) => saveScanSession(s),
              loadSession: (id) => loadScanSession(id),
              upsertJobsBatch: (jobs) => upsertDiscoveredJobsBatch(jobs),
              loadJobsForScan: (id) => loadJobsForScan(id),
            },
          })
    ).catch(async (err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      const latest = (await loadScanSession(resumedSession.scanId)) ?? resumedSession;
      const failed: ScanSessionRecord = {
        ...latest,
        state: 'error',
        completionOutcome: 'error',
        stopReason: msg,
        statusMessage: `Scan failed: ${msg}`,
        finishedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      await saveScanSession(failed);
      this.onProgress?.(failed);
      return failed;
    }).finally(() => {
      activeRuns.delete(current.portalOrigin);
      void clearCrawlWakeupAlarmIfIdle().catch(() => {});
    });

    activeRuns.set(current.portalOrigin, runPromise);
    if (options?.waitForCompletion === false) {
      return { ok: true, session: resumedSession };
    }
    const result = await runPromise;
    return { ok: true, session: result };
  }

  async cancelScan(scanId: string): Promise<ScanSessionRecord | null> {
    const current = await loadScanSession(scanId);
    if (!current) return null;
    const now = new Date().toISOString();
    const cancelled: ScanSessionRecord = {
      ...current,
      state: 'cancelled',
      statusMessage: 'Scan cancelled by user.',
      stopReason: 'Cancelled by user.',
      completenessStatus: current.jobsDiscovered > 0 ? 'partial' : 'none',
      finishedAt: now,
      updatedAt: now,
    };
    await saveScanSession(cancelled);
    this.onProgress?.(cancelled);
    return cancelled;
  }

  async getStatus(query: {
    scanId?: string;
    portalOrigin?: string;
  }): Promise<ScanSessionRecord | null> {
    if (query.scanId) {
      return (await loadScanSession(query.scanId)) ?? null;
    }
    if (query.portalOrigin) {
      return (await loadLatestScanForOrigin(query.portalOrigin)) ?? null;
    }
    return null;
  }
}
