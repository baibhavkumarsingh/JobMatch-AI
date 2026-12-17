import type { ScanFilters } from '../crawler/types/scan';
import type { SupportedResumeFileType } from './resume';

export type MessageErrorCode =
  | 'INVALID_MESSAGE'
  | 'NO_RECEIVER'
  | 'TIMEOUT'
  | 'OFFSCREEN_UNAVAILABLE'
  | 'OFFSCREEN_CREATE_FAILED'
  | 'STORAGE_ERROR'
  | 'VALIDATION_ERROR'
  | 'PARSE_ERROR'
  | 'DUPLICATE_SCAN'
  | 'SCAN_ERROR'
  | 'UNKNOWN_ERROR';

export type ExtensionContextName = 'ui' | 'background' | 'offscreen' | 'storage';

export interface MessageErrorPayload {
  code: MessageErrorCode;
  message: string;
  context: ExtensionContextName;
}

export type MessageResult<T> =
  | {
      ok: true;
      data: T;
      respondedAt: string;
    }
  | {
      ok: false;
      error: MessageErrorPayload;
      respondedAt: string;
    };

export interface PingBackgroundMessage {
  type: 'PING_BACKGROUND';
  requestId: string;
  sentAt: string;
}

export interface PingOffscreenMessage {
  type: 'PING_OFFSCREEN';
  requestId: string;
  sentAt: string;
}

export interface OffscreenReadyMessage {
  type: 'OFFSCREEN_READY';
  readyAt: string;
}

export interface HealthCheckMessage {
  type: 'HEALTH_CHECK';
  requestId: string;
  sentAt: string;
}

export interface EnsureOffscreenMessage {
  type: 'ENSURE_OFFSCREEN';
  requestId: string;
  sentAt: string;
}

export interface ParseResumeMessage {
  type: 'PARSE_RESUME';
  requestId: string;
  sentAt: string;
  stagingId: string;
  fileName: string;
  fileType: SupportedResumeFileType;
  mimeType: string;
  fileSizeBytes: number;
}

export interface DetectPortalMessage {
  type: 'DETECT_PORTAL';
  requestId: string;
  sentAt: string;
  url: string;
}

export interface StartScanMessage {
  type: 'START_SCAN';
  requestId: string;
  sentAt: string;
  portalUrl: string;
  filters: ScanFilters;
  hasPermission: boolean;
  tabId?: number;
  allowGeneric?: boolean;
}

export interface PauseScanMessage {
  type: 'PAUSE_SCAN';
  requestId: string;
  sentAt: string;
  scanId: string;
}

export interface ResumeScanMessage {
  type: 'RESUME_SCAN';
  requestId: string;
  sentAt: string;
  scanId: string;
}

export interface CancelScanMessage {
  type: 'CANCEL_SCAN';
  requestId: string;
  sentAt: string;
  scanId: string;
}

export interface GetScanStatusMessage {
  type: 'GET_SCAN_STATUS';
  requestId: string;
  sentAt: string;
  scanId?: string;
  portalOrigin?: string;
}

export interface ExtractPageListingsMessage {
  type: 'EXTRACT_PAGE_LISTINGS';
  requestId: string;
  sentAt: string;
}

export interface AdvancePortalPaginationMessage {
  type: 'ADVANCE_PORTAL_PAGINATION';
  requestId: string;
  sentAt: string;
}

export interface ParseSitemapXmlMessage {
  type: 'PARSE_SITEMAP_XML';
  requestId: string;
  sentAt: string;
  xmlText: string;
  portalOrigin: string;
}

export interface ExtractJobDetailHtmlMessage {
  type: 'EXTRACT_JOB_DETAIL_HTML';
  requestId: string;
  sentAt: string;
  rawHtml: string;
  targetUrl: string;
  fallbackTitle: string | null;
  fallbackCompany: string | null;
}

export interface ParseListingHtmlMessage {
  type: 'PARSE_LISTING_HTML';
  requestId: string;
  sentAt: string;
  rawHtml: string;
  pageUrl: string;
}

export type ExtensionMessage =
  | PingBackgroundMessage
  | PingOffscreenMessage
  | OffscreenReadyMessage
  | HealthCheckMessage
  | EnsureOffscreenMessage
  | ParseResumeMessage
  | DetectPortalMessage
  | StartScanMessage
  | PauseScanMessage
  | ResumeScanMessage
  | CancelScanMessage
  | GetScanStatusMessage
  | ExtractPageListingsMessage
  | AdvancePortalPaginationMessage
  | ParseSitemapXmlMessage
  | ExtractJobDetailHtmlMessage
  | ParseListingHtmlMessage;

export type ExtensionMessageType = ExtensionMessage['type'];
