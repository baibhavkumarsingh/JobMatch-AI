import type {
  ExtensionContextName,
  ExtensionMessage,
  MessageErrorCode,
  MessageResult,
} from '../types/messages';

const MAX_META_STRING_CHARS = 2_048;
export const MAX_OFFSCREEN_DOCUMENT_PAYLOAD_CHARS = 5_000_000;
export const MAX_RESUME_MESSAGE_BYTES = 10 * 1024 * 1024;

export const OFFSCREEN_MESSAGE_TYPES = new Set<string>([
  'PING_OFFSCREEN',
  'PARSE_RESUME',
  'PARSE_SITEMAP_XML',
  'EXTRACT_JOB_DETAIL_HTML',
  'PARSE_LISTING_HTML',
]);

export const CONTENT_SCRIPT_MESSAGE_TYPES = new Set<string>([
  'EXTRACT_PAGE_LISTINGS',
  'ADVANCE_PORTAL_PAGINATION',
]);

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown, maxLength: number = MAX_META_STRING_CHARS): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength;
}

function isOptionalBoundedString(
  value: unknown,
  maxLength: number = MAX_META_STRING_CHARS,
): boolean {
  return value === undefined || value === null || (typeof value === 'string' && value.length <= maxLength);
}

/**
 * Runtime type guard for all incoming extension messages.
 * Rejects malformed or unknown payloads before routing.
 */
export function isExtensionMessage(value: unknown): value is ExtensionMessage {
  if (!isRecord(value) || !isNonEmptyString(value.type)) {
    return false;
  }

  switch (value.type) {
    case 'PING_BACKGROUND':
    case 'PING_OFFSCREEN':
    case 'HEALTH_CHECK':
    case 'ENSURE_OFFSCREEN':
      return isNonEmptyString(value.requestId) && isNonEmptyString(value.sentAt);
    case 'OFFSCREEN_READY':
      return isNonEmptyString(value.readyAt);
    case 'PARSE_RESUME':
      return (
        isNonEmptyString(value.requestId) &&
        isNonEmptyString(value.sentAt) &&
        isNonEmptyString(value.stagingId) &&
        isNonEmptyString(value.fileName, 512) &&
        (value.fileType === 'pdf' || value.fileType === 'docx') &&
        typeof value.mimeType === 'string' &&
        value.mimeType.length <= 256 &&
        typeof value.fileSizeBytes === 'number' &&
        Number.isFinite(value.fileSizeBytes) &&
        value.fileSizeBytes > 0 &&
        value.fileSizeBytes <= MAX_RESUME_MESSAGE_BYTES
      );
    case 'DETECT_PORTAL':
      return (
        isNonEmptyString(value.requestId) &&
        isNonEmptyString(value.sentAt) &&
        isNonEmptyString(value.url)
      );
    case 'START_SCAN':
      return (
        isNonEmptyString(value.requestId) &&
        isNonEmptyString(value.sentAt) &&
        isNonEmptyString(value.portalUrl) &&
        isRecord(value.filters) &&
        typeof value.hasPermission === 'boolean' &&
        (value.tabId === undefined ||
          (typeof value.tabId === 'number' && Number.isInteger(value.tabId) && value.tabId >= 0)) &&
        (value.allowGeneric === undefined || typeof value.allowGeneric === 'boolean')
      );
    case 'PAUSE_SCAN':
    case 'RESUME_SCAN':
    case 'CANCEL_SCAN':
      return (
        isNonEmptyString(value.requestId) &&
        isNonEmptyString(value.sentAt) &&
        isNonEmptyString(value.scanId)
      );
    case 'GET_SCAN_STATUS':
      return (
        isNonEmptyString(value.requestId) &&
        isNonEmptyString(value.sentAt) &&
        (value.scanId === undefined || isNonEmptyString(value.scanId)) &&
        (value.portalOrigin === undefined || isNonEmptyString(value.portalOrigin))
      );
    case 'EXTRACT_PAGE_LISTINGS':
    case 'ADVANCE_PORTAL_PAGINATION':
      return isNonEmptyString(value.requestId) && isNonEmptyString(value.sentAt);
    case 'PARSE_SITEMAP_XML':
      return (
        isNonEmptyString(value.requestId) &&
        isNonEmptyString(value.sentAt) &&
        typeof value.xmlText === 'string' &&
        value.xmlText.length <= MAX_OFFSCREEN_DOCUMENT_PAYLOAD_CHARS &&
        isNonEmptyString(value.portalOrigin)
      );
    case 'EXTRACT_JOB_DETAIL_HTML':
      return (
        isNonEmptyString(value.requestId) &&
        isNonEmptyString(value.sentAt) &&
        typeof value.rawHtml === 'string' &&
        value.rawHtml.length <= MAX_OFFSCREEN_DOCUMENT_PAYLOAD_CHARS &&
        isNonEmptyString(value.targetUrl) &&
        isOptionalBoundedString(value.fallbackTitle, 512) &&
        isOptionalBoundedString(value.fallbackCompany, 512)
      );
    case 'PARSE_LISTING_HTML':
      return (
        isNonEmptyString(value.requestId) &&
        isNonEmptyString(value.sentAt) &&
        typeof value.rawHtml === 'string' &&
        value.rawHtml.length <= MAX_OFFSCREEN_DOCUMENT_PAYLOAD_CHARS &&
        isNonEmptyString(value.pageUrl)
      );
    default:
      return false;
  }
}

const ALLOWED_EXTENSION_PROTOCOLS = new Set([
  'chrome-extension:',
  'extension:',
  'moz-extension:',
]);

function isMatchingExtensionUrl(rawUrl: string | undefined, expectedExtensionId: string): boolean {
  if (!rawUrl) {
    return false;
  }
  try {
    const parsed = new URL(rawUrl);
    return (
      ALLOWED_EXTENSION_PROTOCOLS.has(parsed.protocol) &&
      parsed.host === expectedExtensionId
    );
  } catch {
    return false;
  }
}

/**
 * Verifies that an incoming runtime message originates from an internal extension context
 * (Side Panel drawer or extension tab, Background SW, or Offscreen Document) matching our
 * own extension ID, rejecting external origins and web-page content scripts.
 */
export function isTrustedInternalExtensionSender(
  sender: { id?: string; tab?: unknown; url?: string; origin?: string } | undefined,
  expectedExtensionId: string | undefined,
): boolean {
  if (!sender || !expectedExtensionId || sender.id !== expectedExtensionId) {
    return false;
  }

  if (sender.origin && !isMatchingExtensionUrl(sender.origin, expectedExtensionId)) {
    return false;
  }

  // If the sender lives in a tab, require an internal extension-page URL (e.g. Wide View),
  // rejecting injected content scripts executing inside http(s) career portal tabs.
  if (sender.tab !== undefined) {
    return isMatchingExtensionUrl(sender.url ?? sender.origin, expectedExtensionId);
  }

  return true;
}

/**
 * Stricter guard for content script and offscreen-ready listeners: only non-tab internal
 * extension contexts (Background SW, Side Panel drawer, or Offscreen Document) matching
 * our own extension ID are permitted.
 */
export function isTrustedNonTabExtensionSender(
  sender: { id?: string; tab?: unknown; url?: string; origin?: string } | undefined,
  expectedExtensionId: string | undefined,
): boolean {
  if (!sender || !expectedExtensionId || sender.id !== expectedExtensionId) {
    return false;
  }
  if (sender.tab !== undefined) {
    return false;
  }
  if (sender.origin && !isMatchingExtensionUrl(sender.origin, expectedExtensionId)) {
    return false;
  }
  if (sender.url && !isMatchingExtensionUrl(sender.url, expectedExtensionId)) {
    return false;
  }
  return true;
}

export function isMessageResult<T>(value: unknown): value is MessageResult<T> {
  if (!isRecord(value) || typeof value.ok !== 'boolean' || !isNonEmptyString(value.respondedAt)) {
    return false;
  }

  if (value.ok) {
    return 'data' in value;
  }

  if (!isRecord(value.error)) {
    return false;
  }

  return (
    isNonEmptyString(value.error.code) &&
    isNonEmptyString(value.error.message) &&
    isNonEmptyString(value.error.context)
  );
}

export function createSuccessResult<T>(data: T): MessageResult<T> {
  return {
    ok: true,
    data,
    respondedAt: new Date().toISOString(),
  };
}

export function createErrorResult<T = never>(
  code: MessageErrorCode,
  message: string,
  context: ExtensionContextName,
): MessageResult<T> {
  return {
    ok: false,
    error: { code, message, context },
    respondedAt: new Date().toISOString(),
  };
}

export function createRequestId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}
