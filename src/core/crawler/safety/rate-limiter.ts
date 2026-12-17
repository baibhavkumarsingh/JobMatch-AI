import type { FetchLike } from '../types/adapter';

export interface RateLimiterConfig {
  minDelayMs: number;
  maxRetries: number;
  baseBackoffMs: number;
  maxBackoffMs: number;
  jitterMs: number;
}

export const DEFAULT_RATE_LIMITER_CONFIG: RateLimiterConfig = {
  minDelayMs: 650,
  maxRetries: 2,
  baseBackoffMs: 1200,
  maxBackoffMs: 15000,
  jitterMs: 250,
};

export function parseRetryAfterMs(headerValue: string | null): number | null {
  if (!headerValue || !headerValue.trim()) {
    return null;
  }

  const trimmed = headerValue.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000);
  }

  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }

  return null;
}

export class RateLimitExhaustedError extends Error {
  readonly statusCode: number;
  readonly retryAfterMs: number | null;

  constructor(message: string, statusCode: number, retryAfterMs: number | null) {
    super(message);
    this.name = 'RateLimitExhaustedError';
    this.statusCode = statusCode;
    this.retryAfterMs = retryAfterMs;
  }
}

export interface RateLimitedFetchOptions {
  fetchFn: FetchLike;
  url: string;
  init?: RequestInit;
  config?: Partial<RateLimiterConfig>;
  sleepFn?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Executes a conservative public HTTP request with bounded retries on HTTP 429/503,
 * respecting Retry-After headers and never sending credentials/resume data.
 */
export async function fetchWithRateLimit(
  options: RateLimitedFetchOptions,
): Promise<Response> {
  const cfg: RateLimiterConfig = { ...DEFAULT_RATE_LIMITER_CONFIG, ...options.config };
  const sleep = options.sleepFn ?? defaultSleep;

  if (cfg.minDelayMs > 0) {
    await sleep(cfg.minDelayMs);
  }

  const safeInit: RequestInit = {
    ...options.init,
    credentials: options.init?.credentials ?? 'omit',
  };

  let attempt = 0;

  while (true) {
    const response = await options.fetchFn(options.url, safeInit);

    if (response.status !== 429 && response.status !== 503) {
      return response;
    }

    const retryAfter = parseRetryAfterMs(response.headers.get('retry-after'));
    if (attempt >= cfg.maxRetries) {
      throw new RateLimitExhaustedError(
        `Access rate-limited (HTTP ${response.status}) after ${attempt} retries.`,
        response.status,
        retryAfter,
      );
    }

    const expDelay = Math.min(cfg.maxBackoffMs, cfg.baseBackoffMs * Math.pow(2, attempt));
    const jitter = cfg.jitterMs > 0 ? Math.floor(Math.random() * cfg.jitterMs) : 0;
    const waitMs = Math.min(cfg.maxBackoffMs, Math.max(retryAfter ?? 0, expDelay) + jitter);

    attempt++;
    await sleep(waitMs);
  }
}
