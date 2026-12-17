import { browser } from 'wxt/browser';
import type { ComponentHealth } from '../core/types/health';

export const LIFECYCLE_STORAGE_KEY = 'jobmatch_lifecycle_state_v1';

export interface ExtensionLifecycleState {
  lastStartupAt: string | null;
  lastHealthCheckAt: string | null;
  offscreenLastReadyAt: string | null;
}

export const DEFAULT_LIFECYCLE_STATE: ExtensionLifecycleState = {
  lastStartupAt: null,
  lastHealthCheckAt: null,
  offscreenLastReadyAt: null,
};

export interface LocalStorageAdapter {
  get(keys: string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

function getDefaultStorageAdapter(): LocalStorageAdapter | null {
  if (browser?.storage?.local) {
    return {
      get: (keys) => browser.storage.local.get(keys),
      set: (items) => browser.storage.local.set(items),
    };
  }
  return null;
}

function sanitizeLifecycleState(raw: unknown): ExtensionLifecycleState {
  if (typeof raw !== 'object' || raw === null) {
    return { ...DEFAULT_LIFECYCLE_STATE };
  }
  const obj = raw as Record<string, unknown>;
  return {
    lastStartupAt: typeof obj.lastStartupAt === 'string' ? obj.lastStartupAt : null,
    lastHealthCheckAt: typeof obj.lastHealthCheckAt === 'string' ? obj.lastHealthCheckAt : null,
    offscreenLastReadyAt:
      typeof obj.offscreenLastReadyAt === 'string' ? obj.offscreenLastReadyAt : null,
  };
}

export async function readLifecycleState(
  adapter: LocalStorageAdapter | null = getDefaultStorageAdapter(),
): Promise<ExtensionLifecycleState> {
  if (!adapter) {
    return { ...DEFAULT_LIFECYCLE_STATE };
  }
  const result = await adapter.get([LIFECYCLE_STORAGE_KEY]);
  return sanitizeLifecycleState(result[LIFECYCLE_STORAGE_KEY]);
}

export async function patchLifecycleState(
  patch: Partial<ExtensionLifecycleState>,
  adapter: LocalStorageAdapter | null = getDefaultStorageAdapter(),
): Promise<ExtensionLifecycleState> {
  const current = await readLifecycleState(adapter);
  const next: ExtensionLifecycleState = {
    ...current,
    ...patch,
  };
  if (adapter) {
    await adapter.set({ [LIFECYCLE_STORAGE_KEY]: next });
  }
  return next;
}

export async function probeExtensionStorage(
  adapter: LocalStorageAdapter | null = getDefaultStorageAdapter(),
): Promise<ComponentHealth> {
  const startedAt = performance.now();
  const checkedAt = new Date().toISOString();

  if (!adapter) {
    return {
      ok: false,
      status: 'unavailable',
      message: 'chrome.storage.local API is unavailable.',
      latencyMs: Math.round(performance.now() - startedAt),
      timestamp: checkedAt,
    };
  }

  try {
    const next = await patchLifecycleState({ lastHealthCheckAt: checkedAt }, adapter);
    const verified = await readLifecycleState(adapter);
    const verifiedMatch = verified.lastHealthCheckAt === next.lastHealthCheckAt;

    return {
      ok: verifiedMatch,
      status: verifiedMatch ? 'healthy' : 'degraded',
      message: verifiedMatch
        ? 'chrome.storage.local state persisted across service worker lifecycle.'
        : 'chrome.storage.local write could not be verified.',
      latencyMs: Math.round(performance.now() - startedAt),
      timestamp: checkedAt,
    };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      status: 'unavailable',
      message: `chrome.storage.local check failed: ${errorMessage}`,
      latencyMs: Math.round(performance.now() - startedAt),
      timestamp: checkedAt,
    };
  }
}
