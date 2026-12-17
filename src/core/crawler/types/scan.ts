import type { AtsDetectionResult } from './adapter';
import type { DiscoveryMethod } from './generic';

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

export interface ScanCursorState {
  nextOffset: number;
  pageIndex: number;
  knownTotal: number | null;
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
  cursorState: ScanCursorState;
  discoveryMethod?: DiscoveryMethod;
  listingUrlsDiscovered?: number;
  descriptionsExtracted?: number;
  incompleteDescriptions?: number;
  pagesOrSitemapsInspected?: number;
  paginationProgress?: string | null;
  matchedJobsCount?: number;
  lastActivityAt?: string;
}
