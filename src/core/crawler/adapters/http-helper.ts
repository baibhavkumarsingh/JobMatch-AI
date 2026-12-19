import {
  fetchWithRateLimit,
  type PerOriginRateLimiter,
  type RateLimiterConfig,
} from '../safety/rate-limiter';
import { evaluateHttpStopCondition, PortalBlockedError } from '../safety/stop-conditions';
import type { FetchLike } from '../types/adapter';

export async function fetchJsonWithSafety<T>(
  url: string,
  fetchFn: FetchLike,
  options?: {
    init?: RequestInit;
    rateConfig?: Partial<RateLimiterConfig>;
    rateLimiter?: PerOriginRateLimiter;
    signal?: AbortSignal;
  },
): Promise<T> {
  const response = await fetchWithRateLimit({
    fetchFn,
    url,
    init: options?.init,
    config: options?.rateConfig,
    rateLimiter: options?.rateLimiter,
    signal: options?.signal,
  });

  if (!response.ok) {
    const snippet = await response.text().catch(() => '');
    const stop = evaluateHttpStopCondition(response.status, snippet);
    if (stop) {
      throw new PortalBlockedError(stop.reason, stop.category);
    }
    throw new Error(`HTTP ${response.status} from ${url}`);
  }

  const rawText = await response.text();
  const stopFromBody = evaluateHttpStopCondition(response.status, rawText.slice(0, 2000));
  if (stopFromBody) {
    throw new PortalBlockedError(stopFromBody.reason, stopFromBody.category);
  }

  try {
    return JSON.parse(rawText) as T;
  } catch {
    throw new Error(`Malformed JSON response received from ${url}.`);
  }
}
