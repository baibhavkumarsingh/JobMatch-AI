import { browser } from 'wxt/browser';
import { getDatabase, type JobMatchDatabase } from '../../storage/database';
import { reclaimExpiredLeases } from '../../storage/crawl-queue-repository';

export const JOBMATCH_CRAWL_ALARM_NAME = 'jobmatch-crawl-tick';
export const CRAWL_ALARM_PERIOD_MINUTES = 1; // Chrome 114+ & Edge compatible baseline

export interface AlarmsApiLike {
  get: (name: string) => Promise<unknown>;
  create: (name: string, info: { periodInMinutes: number }) => Promise<void> | void;
  clear: (name: string) => Promise<boolean>;
}

export interface TabsApiLike {
  get: (tabId: number) => Promise<{ id?: number; url?: string } | undefined>;
  query: (queryInfo: { active: boolean; currentWindow: boolean }) => Promise<Array<{ id?: number; url?: string }>>;
}

export interface PermissionsApiLike {
  contains: (perms: { origins: string[] }) => Promise<boolean>;
}

/**
 * Ensures the cross-browser 1-minute wake-up alarm exists without relying on
 * Chrome-150-only `persistAcrossSessions`. Idempotent across SW restarts.
 */
export async function ensureCrawlWakeupAlarm(
  alarmsApi: AlarmsApiLike | undefined = browser.alarms as unknown as AlarmsApiLike | undefined,
): Promise<boolean> {
  if (!alarmsApi?.get || !alarmsApi?.create) {
    return false;
  }
  const existing = await alarmsApi.get(JOBMATCH_CRAWL_ALARM_NAME);
  if (existing) {
    return false;
  }
  await alarmsApi.create(JOBMATCH_CRAWL_ALARM_NAME, {
    periodInMinutes: CRAWL_ALARM_PERIOD_MINUTES,
  });
  return true;
}

export async function clearCrawlWakeupAlarmIfIdle(
  alarmsApi: AlarmsApiLike | undefined = browser.alarms as unknown as AlarmsApiLike | undefined,
  db: JobMatchDatabase = getDatabase(),
): Promise<boolean> {
  if (!alarmsApi?.clear) return false;
  if (!db.isOpen()) {
    await db.open();
  }
  const activeCount = await db.scanSessions
    .where('state')
    .anyOf(['detecting', 'discovering', 'enumerating', 'filtering'])
    .count();
  if (activeCount > 0) {
    return false;
  }
  return alarmsApi.clear(JOBMATCH_CRAWL_ALARM_NAME);
}

/**
 * Reconciles expired crawlQueue leases and ensures the wake-up alarm is present
 * whenever active scans exist in IndexedDB.
 */
export async function reconcileCrawlStateOnWakeup(
  options?: {
    db?: JobMatchDatabase;
    alarmsApi?: AlarmsApiLike;
    nowMs?: number;
  },
): Promise<{ reclaimedLeases: number; activeScans: number; alarmCreated: boolean }> {
  const db = options?.db ?? getDatabase();
  if (!db.isOpen()) {
    await db.open();
  }
  const reclaimedLeases = await reclaimExpiredLeases(undefined, options?.nowMs ?? Date.now(), db);
  const activeScans = await db.scanSessions
    .where('state')
    .anyOf(['detecting', 'discovering', 'enumerating', 'filtering'])
    .count();

  let alarmCreated = false;
  if (activeScans > 0) {
    alarmCreated = await ensureCrawlWakeupAlarm(options?.alarmsApi);
  }
  return { reclaimedLeases, activeScans, alarmCreated };
}

/**
 * Verifies the original portal tab (or matching active tab) still belongs to
 * `portalOrigin` and retains host permission. Never attaches to an unrelated tab.
 */
export async function verifyAndRecoverPortalTab(
  originTabId: number | null | undefined,
  portalOrigin: string,
  deps?: {
    tabsApi?: TabsApiLike;
    permissionsApi?: PermissionsApiLike;
  },
): Promise<{ tabId: number | null; reason: string | null }> {
  const tabsApi = deps?.tabsApi ?? (browser.tabs as unknown as TabsApiLike | undefined);
  const permissionsApi =
    deps?.permissionsApi ?? (browser.permissions as unknown as PermissionsApiLike | undefined);

  if (permissionsApi?.contains) {
    const hasPerm = await permissionsApi
      .contains({ origins: [`${portalOrigin}/*`] })
      .catch(() => false);
    if (!hasPerm) {
      return { tabId: null, reason: 'portal_permission_missing' };
    }
  }

  if (!tabsApi) {
    return { tabId: null, reason: 'tabs_api_unavailable' };
  }

  if (typeof originTabId === 'number') {
    try {
      const tab = await tabsApi.get(originTabId);
      if (tab?.url && new URL(tab.url).origin === portalOrigin) {
        return { tabId: originTabId, reason: null };
      }
    } catch {
      // Original tab closed; fall through to active tab check
    }
  }

  try {
    const activeTabs = await tabsApi.query({ active: true, currentWindow: true });
    const active = activeTabs[0];
    if (typeof active?.id === 'number' && active.url) {
      if (new URL(active.url).origin === portalOrigin) {
        return { tabId: active.id, reason: null };
      }
    }
  } catch {
    // Ignore query errors
  }

  return { tabId: null, reason: 'tab_unavailable_for_dom_pagination' };
}
