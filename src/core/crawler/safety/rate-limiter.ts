import type { FetchLike } from '../types/adapter';

export interface RateLimiterConfig {
  minDelayMs: number;
  maxRetries: number;
  baseBackoffMs: number;
  maxBackoffMs: number;
  jitterMs: number;
  maxWaitersPerOrigin?: number;
}

export const DEFAULT_RATE_LIMITER_CONFIG: RateLimiterConfig = {
  minDelayMs: 650,
  maxRetries: 2,
  baseBackoffMs: 1200,
  maxBackoffMs: 15000,
  jitterMs: 250,
  maxWaitersPerOrigin: 32,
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

export class RateLimitQueueFullError extends Error {
  readonly origin: string;
  readonly maxWaiters: number;

  constructor(origin: string, maxWaiters: number) {
    super(`Rate-limiter queue full for ${origin} (max ${maxWaiters} pending waiters).`);
    this.name = 'RateLimitQueueFullError';
    this.origin = origin;
    this.maxWaiters = maxWaiters;
  }
}

function createAbortError(message: string = 'Request aborted'): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

const defaultMonotonicNow = (): number => {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  throw new Error('Monotonic clock (performance.now) is unavailable in this environment.');
};

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function sleepWithAbort(
  ms: number,
  signal: AbortSignal | undefined,
  sleepFn: (ms: number) => Promise<void>,
): Promise<void> {
  if (ms <= 0) {
    if (signal?.aborted) throw createAbortError();
    return;
  }
  if (!signal) {
    await sleepFn(ms);
    return;
  }
  if (signal.aborted) {
    throw createAbortError();
  }

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      reject(createAbortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    void sleepFn(ms).then(
      () => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        resolve();
      },
      (err) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

interface OriginGateState {
  tail: Promise<void>;
  nextAllowedAtMs: number;
  waiters: number;
}

/**
 * Serializes ONLY per-origin start-gate acquisition so actual `fetchFn` invocations
 * for the same origin are guaranteed >= `minDelayMs` apart (using a monotonic clock),
 * while network I/O overlaps and different origins remain independent.
 *
 * Scoped to the active service-worker execution context (not durable across SW termination).
 */
export class PerOriginRateLimiter {
  private readonly origins = new Map<string, OriginGateState>();

  private getOrCreateState(origin: string): OriginGateState {
    let state = this.origins.get(origin);
    if (!state) {
      state = {
        tail: Promise.resolve(),
        nextAllowedAtMs: Number.NEGATIVE_INFINITY,
        waiters: 0,
      };
      this.origins.set(origin, state);
    }
    return state;
  }

  async scheduleFetch(options: {
    fetchFn: FetchLike;
    url: string;
    init?: RequestInit;
    minDelayMs: number;
    maxWaitersPerOrigin?: number;
    signal?: AbortSignal;
    nowFn?: () => number;
    sleepFn?: (ms: number) => Promise<void>;
  }): Promise<Response> {
    // 1. Validate URL and prepare RequestInit BEFORE entering the serialized gate
    const parsedUrl = new URL(options.url);
    const origin = parsedUrl.origin;
    const validatedUrl = parsedUrl.toString();
    const safeInit: RequestInit = {
      ...options.init,
      credentials: options.init?.credentials ?? 'omit',
      ...(options.signal ? { signal: options.signal } : {}),
    };

    const nowFn = options.nowFn ?? defaultMonotonicNow;
    const sleepFn = options.sleepFn ?? defaultSleep;
    const maxWaiters = options.maxWaitersPerOrigin ?? 32;

    if (options.signal?.aborted) {
      throw createAbortError();
    }

    const state = this.getOrCreateState(origin);
    if (state.waiters >= maxWaiters) {
      throw new RateLimitQueueFullError(origin, maxWaiters);
    }
    state.waiters++;

    const prevTail = state.tail;
    let releaseGate!: () => void;
    const currentGate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    // Never propagate rejections into state.tail so failed/cancelled waiters never poison the chain
    state.tail = prevTail.then(
      () => currentGate,
      () => currentGate,
    );

    let responsePromise: Promise<Response>;
    try {
      await prevTail;
      if (options.signal?.aborted) {
        throw createAbortError();
      }

      while (true) {
        const remaining = state.nextAllowedAtMs - nowFn();
        if (remaining <= 0) break;
        await sleepWithAbort(remaining, options.signal, sleepFn);
        if (options.signal?.aborted) {
          throw createAbortError();
        }
      }

      // 2. Direct fetchFn() invocation with zero await/callback after scheduling check;
      //    sample monotonic clock immediately after invocation while still holding the gate.
      try {
        responsePromise = options.fetchFn(validatedUrl, safeInit);
      } finally {
        if (options.minDelayMs > 0) {
          state.nextAllowedAtMs = nowFn() + options.minDelayMs;
        }
      }
    } finally {
      // 3. Release gate immediately after obtaining responsePromise (or on abort / sync throw)
      state.waiters--;
      releaseGate();
    }

    // 4. Await network completion OUTSIDE the gate so network requests can overlap
    return await responsePromise;
  }
}

export const sharedPerOriginRateLimiter = new PerOriginRateLimiter();

export interface RateLimitedFetchOptions {
  fetchFn: FetchLike;
  url: string;
  init?: RequestInit;
  config?: Partial<RateLimiterConfig>;
  sleepFn?: (ms: number) => Promise<void>;
  nowFn?: () => number;
  signal?: AbortSignal;
  rateLimiter?: PerOriginRateLimiter;
}

/**
 * Executes a conservative public HTTP request with per-origin start spacing and bounded retries
 * on HTTP 429/503, respecting Retry-After headers and never sending credentials/resume data.
 */
export async function fetchWithRateLimit(
  options: RateLimitedFetchOptions,
): Promise<Response> {
  const cfg: RateLimiterConfig = { ...DEFAULT_RATE_LIMITER_CONFIG, ...options.config };
  const sleep = options.sleepFn ?? defaultSleep;
  const limiter = options.rateLimiter ?? sharedPerOriginRateLimiter;

  let attempt = 0;

  while (true) {
    const response = await limiter.scheduleFetch({
      fetchFn: options.fetchFn,
      url: options.url,
      init: options.init,
      minDelayMs: cfg.minDelayMs,
      maxWaitersPerOrigin: cfg.maxWaitersPerOrigin,
      signal: options.signal,
      nowFn: options.nowFn,
      sleepFn: sleep,
    });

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
    await sleepWithAbort(waitMs, options.signal, sleep);
  }
}
