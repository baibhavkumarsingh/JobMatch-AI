import type { DiscoveredJobRecord, AtsPlatformId } from './job';
import type { ScanCursorState } from './scan';

export type { AtsPlatformId };

export type DetectionConfidence = 'high' | 'medium' | 'low' | 'none';
export type DetectionStatus = 'detected' | 'ambiguous' | 'unsupported';

export interface WorkdayTenantMeta {
  tenant: string;
  instance: string;
  site: string;
}

export interface AtsDetectionResult {
  platform: AtsPlatformId;
  confidence: DetectionConfidence;
  status: DetectionStatus;
  evidence: string[];
  boardToken: string | null;
  adapterAvailable: boolean;
  requiredOrigins: string[];
  workdayMeta?: WorkdayTenantMeta;
}

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface AdapterPageRequest {
  detection: AtsDetectionResult;
  portalUrl: string;
  cursor: ScanCursorState;
  fetchFn: FetchLike;
}

export interface AdapterPageResponse {
  jobs: DiscoveredJobRecord[];
  hasMore: boolean;
  nextCursor: ScanCursorState;
  sourceLabel: string;
  warnings: string[];
}

export interface AtsAdapter {
  readonly id: AtsPlatformId;
  readonly displayName: string;
  readonly verificationTier: 'documented_public_api' | 'site_cxs_endpoint';
  supports(detection: AtsDetectionResult): boolean;
  fetchPage(
    request: AdapterPageRequest,
    scanId: string,
    nowIso: string,
  ): Promise<AdapterPageResponse>;
}
