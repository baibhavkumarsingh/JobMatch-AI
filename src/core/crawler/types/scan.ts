import type { AtsDetectionResult } from './adapter';
import type { DiscoveryMethod, DomDiscoveryDiagnostics } from './generic';

export type ScanState =
  | 'idle'
  | 'permission_required'
  | 'detecting'
  | 'discovering'
  | 'enumerating'
  | 'filtering'
  | 'paused'
  | 'completed'
  | 'incomplete'
  | 'blocked'
  | 'error'
  | 'cancelled';

export type ScanScopeMode = 'current_filters' | 'entire_accessible_portal';

export type ScanEmploymentFilter = 'full-time' | 'internship';

export interface ScanFilters {
  country: string;
  employmentTypes: ScanEmploymentFilter[];
  scopeMode: ScanScopeMode;
}

export const DEFAULT_SCAN_FILTERS: ScanFilters = {
  country: 'Worldwide',
  employmentTypes: ['full-time', 'internship'],
  scopeMode: 'current_filters',
};

export type ScanCompletenessStatus = 'complete' | 'partial' | 'blocked' | 'none';

export type ScanCompletionOutcome =
  | 'completed_with_results'
  | 'completed_zero_results'
  | 'incomplete'
  | 'blocked'
  | 'unsupported'
  | 'error'
  | 'cancelled';

export interface FailedRequestSample {
  url: string;
  status: number | null;
  errorMessage: string;
  retryCount: number;
  timestamp: string;
}

export type CrawlTaskKind = 'discovery' | 'detail';

export type CrawlTaskStatus =
  | 'pending'
  | 'leased'
  | 'completed'
  | 'failed_permanent'
  | 'rejected'
  | 'skipped_blocked';

export type CrawlSourceChannel = 'ats_api' | 'sitemap' | 'json_ld' | 'dom_listing';

export interface CrawlTaskRecord {
  taskId: string;
  scanId: string;
  kind: CrawlTaskKind;
  status: CrawlTaskStatus;
  sourceChannels: CrawlSourceChannel[];
  targetUrl: string;
  canonicalUrl: string;
  jobId: string | null;
  pageIndex: number | null;
  cursorPayload: Record<string, unknown> | null;
  attemptCount: number;
  maxAttempts: number;
  /** Canonical retry budget after initial attempt; falls back to `maxAttempts` on legacy records. */
  maxRetries?: number;
  nextAttemptAt: number;
  leaseOwner: string | null;
  leaseEpoch: number;
  leaseExpiresAt: number | null;
  lastHttpStatus: number | null;
  lastError: string | null;
  updatedAt: string;
}

export interface CrawlRejectionRecord {
  id: string;
  scanId: string;
  sanitizedUrl: string;
  canonicalUrl: string;
  sourceChannel: CrawlSourceChannel;
  stage: 'dom_discovery' | 'sitemap' | 'post_detail';
  classification: string;
  reason: string;
  rejectedAt: string;
}

export type InventoryCompletionStatus = 'complete' | 'incomplete' | 'blocked' | 'failed';
export type DetailCompletionStatus = 'complete' | 'partial' | 'none';

export interface ScanCursorState {
  nextOffset: number;
  pageIndex: number;
  knownTotal: number | null;
  paginationResumability?: 'url_checkpoint' | 'ephemeral_dom' | 'none';
  nextPageUrl?: string | null;
  visitedPageUrls?: string[];
  seenPageSignatures?: string[];
}

export interface ScanSessionRecord {
  scanId: string;
  portalOrigin: string;
  portalUrl: string;
  atsDetection: AtsDetectionResult;
  filters: ScanFilters;
  startedAt: string;
  finishedAt: string | null;
  updatedAt: string;
  state: ScanState;
  statusMessage: string;
  jobsDiscovered: number;
  jobsRetained: number;
  duplicateCount: number;
  failedRequestCount: number;
  sourcesAttempted: string[];
  sourcesCompleted: string[];
  robotsStatus: 'allowed' | 'disallowed' | 'unavailable' | 'not_checked';
  stopReason: string | null;
  completenessStatus: ScanCompletenessStatus;
  completionOutcome?: ScanCompletionOutcome;
  diagnosticSummary?: string | null;
  cursorState: ScanCursorState;
  discoveryMethod?: DiscoveryMethod;
  listingUrlsDiscovered?: number;
  descriptionsExtracted?: number;
  listingSummariesExtracted?: number;
  incompleteDescriptions?: number;
  pagesOrSitemapsInspected?: number;
  paginationProgress?: string | null;
  matchedJobsCount?: number;
  lastActivityAt?: string;
  domDiagnostics?: DomDiscoveryDiagnostics | null;
  failedRequestSamples?: FailedRequestSample[];
  originTabId?: number | null;
  inventoryStatus?: InventoryCompletionStatus;
  detailStatus?: DetailCompletionStatus;
  pendingDiscoveryCount?: number;
  leasedDiscoveryCount?: number;
  pendingDetailCount?: number;
  leasedDetailCount?: number;
  remainingQueueCount?: number;
  rejectionCounters?: Record<string, Record<string, number>>;
  lastCheckpointAt?: string | null;
  reclaimedLeaseCount?: number;
  rawObservationsCount?: number;
  uniqueListingUrlsCount?: number;
  detailTasksScheduledCount?: number;
  detailRequestsAttemptedCount?: number;
  detailHttpSuccessCount?: number;
  detailPermanentlyUnavailableCount?: number;
  detailTemporarilyFailedCount?: number;
  detailAccessLimitedCount?: number;
  detailRequestRejectedCount?: number;
  detailParserFailedCount?: number;
}
