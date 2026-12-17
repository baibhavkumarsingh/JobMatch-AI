export type StopCategory = 'blocked' | 'incomplete' | 'error';

export interface StopEvaluation {
  shouldStop: boolean;
  category: StopCategory;
  reason: string;
}

const ANTI_BOT_OR_LOGIN_MARKERS = [
  /cf-turnstile|cloudflare/i,
  /g-recaptcha|hcaptcha/i,
  /please\s+verify\s+you\s+are\s+human/i,
  /access\s+denied/i,
  /sign\s+in\s+to\s+continue|login\s+required/i,
];

export function evaluateHttpStopCondition(
  status: number,
  bodySnippet?: string,
): StopEvaluation | null {
  if (status === 401) {
    return {
      shouldStop: true,
      category: 'blocked',
      reason: 'Portal requires login or authentication (HTTP 401); scanning stopped.',
    };
  }

  if (status === 403) {
    return {
      shouldStop: true,
      category: 'blocked',
      reason: 'Access blocked by portal or anti-bot policy (HTTP 403); scanning stopped.',
    };
  }

  if (status === 429) {
    return {
      shouldStop: true,
      category: 'incomplete',
      reason: 'Access temporarily rate-limited (HTTP 429); partial results preserved.',
    };
  }

  if (status >= 500) {
    return {
      shouldStop: true,
      category: 'incomplete',
      reason: `Portal returned server error (HTTP ${status}); some listings could not be retrieved.`,
    };
  }

  if (status >= 400) {
    return {
      shouldStop: true,
      category: 'error',
      reason: `Structured job endpoint rejected request (HTTP ${status}).`,
    };
  }

  if (bodySnippet) {
    for (const marker of ANTI_BOT_OR_LOGIN_MARKERS) {
      if (marker.test(bodySnippet)) {
        return {
          shouldStop: true,
          category: 'blocked',
          reason: 'Portal presented a CAPTCHA, WAF, or login challenge; scanning stopped.',
        };
      }
    }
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
