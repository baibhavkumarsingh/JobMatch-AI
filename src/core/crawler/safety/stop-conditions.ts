import type { DetailOutcome } from '../types/job';

export type StopCategory = 'blocked' | 'incomplete' | 'error';

export interface StopEvaluation {
  shouldStop: boolean;
  category: StopCategory;
  reason: string;
  detailOutcome?: DetailOutcome;
  errorCode?: string;
}

const ANTI_BOT_OR_LOGIN_MARKERS = [
  /cf-turnstile|cloudflare/i,
  /g-recaptcha|hcaptcha/i,
  /please\s+verify\s+you\s+are\s+human/i,
  /access\s+denied/i,
  /sign\s+in\s+to\s+continue|login\s+required/i,
];

function hasPositiveAccessChallengeMarker(bodySnippet?: string): boolean {
  if (!bodySnippet) return false;
  return ANTI_BOT_OR_LOGIN_MARKERS.some((marker) => marker.test(bodySnippet));
}

export function evaluateHttpStopCondition(
  status: number,
  bodySnippet?: string,
): StopEvaluation | null {
  const hasBodyMarker = hasPositiveAccessChallengeMarker(bodySnippet);

  if (status === 401) {
    return {
      shouldStop: true,
      category: 'blocked',
      detailOutcome: 'access_limited',
      errorCode: 'http_401',
      reason: hasBodyMarker
        ? 'Portal requires login or authentication (HTTP 401); scanning stopped.'
        : 'Portal returned HTTP 401 (authorization required); scanning stopped.',
    };
  }

  if (status === 403) {
    return {
      shouldStop: true,
      category: 'blocked',
      detailOutcome: 'access_limited',
      errorCode: 'http_403',
      reason: hasBodyMarker
        ? 'Access blocked by portal or anti-bot challenge (HTTP 403); scanning stopped.'
        : 'Portal returned HTTP 403 (access forbidden); scanning stopped.',
    };
  }

  if (status === 404) {
    return {
      shouldStop: true,
      category: 'error',
      detailOutcome: 'permanently_unavailable',
      errorCode: 'http_404',
      reason: 'Detail page returned HTTP 404 (listing not found / expired).',
    };
  }

  if (status === 410) {
    return {
      shouldStop: true,
      category: 'error',
      detailOutcome: 'permanently_unavailable',
      errorCode: 'http_410',
      reason: 'Detail page returned HTTP 410 (listing permanently removed).',
    };
  }

  if (status === 400) {
    return {
      shouldStop: true,
      category: 'error',
      detailOutcome: 'request_rejected',
      errorCode: 'http_400',
      reason: 'Server rejected request (HTTP 400).',
    };
  }

  if (status === 406) {
    return {
      shouldStop: true,
      category: 'error',
      detailOutcome: 'request_rejected',
      errorCode: 'http_406',
      reason: 'Server rejected request headers/content negotiation (HTTP 406).',
    };
  }

  if (status === 429) {
    return {
      shouldStop: true,
      category: 'incomplete',
      detailOutcome: 'temporarily_failed',
      errorCode: 'http_429',
      reason: 'Access temporarily rate-limited (HTTP 429); partial results preserved.',
    };
  }

  if (status >= 500) {
    return {
      shouldStop: true,
      category: 'incomplete',
      detailOutcome: 'temporarily_failed',
      errorCode: `http_${status}`,
      reason: `Portal returned server error (HTTP ${status}); some listings could not be retrieved.`,
    };
  }

  if (status >= 400) {
    return {
      shouldStop: true,
      category: 'error',
      detailOutcome: 'request_rejected',
      errorCode: `http_${status}`,
      reason: `Structured job endpoint rejected request (HTTP ${status}).`,
    };
  }

  if (hasBodyMarker) {
    return {
      shouldStop: true,
      category: 'blocked',
      detailOutcome: 'access_limited',
      errorCode: 'body_access_challenge',
      reason: 'Portal presented a CAPTCHA, WAF, or login challenge; scanning stopped.',
    };
  }

  return null;
}

export class PortalBlockedError extends Error {
  readonly category: StopCategory;

  constructor(reason: string, category: StopCategory = 'blocked') {
    super(reason);
    this.name = 'PortalBlockedError';
    this.category = category;
  }
}
