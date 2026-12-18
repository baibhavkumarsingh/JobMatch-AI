import { deduplicateDiscoveredJobs } from '../deduplication/deduplicate-jobs';
import { applyJobFilters } from '../filtering/job-filters';
import { RateLimitExhaustedError } from '../safety/rate-limiter';
import { checkRobotsPolicy } from '../safety/robots-policy';
import { PortalBlockedError } from '../safety/stop-conditions';
import type { AtsAdapter, FetchLike } from '../types/adapter';
import type { DiscoveredJobRecord } from '../types/job';
import type { ScanSessionRecord } from '../types/scan';
import { selectAtsAdapter } from './source-selector';

export interface CoordinatorPersistenceDeps {
  saveSession: (session: ScanSessionRecord) => Promise<void>;
  loadSession: (scanId: string) => Promise<ScanSessionRecord | undefined>;
  upsertJobsBatch: (jobs: readonly DiscoveredJobRecord[]) => Promise<void>;
  loadJobsForScan: (scanId: string) => Promise<DiscoveredJobRecord[]>;
}

export interface RunDiscoveryOptions {
  initialSession: ScanSessionRecord;
  fetchFn: FetchLike;
  persistence: CoordinatorPersistenceDeps;
  adapterOverride?: AtsAdapter;
  onProgress?: (session: ScanSessionRecord) => void;
}

const MAX_SAFETY_PAGES = 100;

/**
 * Executes a resumable, persisted structured discovery scan against a verified ATS adapter.
 * Re-reads session state from IndexedDB between batches so pause/cancel work cleanly even
 * across service-worker boundaries.
 */
export async function runStructuredDiscoveryScan(
  options: RunDiscoveryOptions,
): Promise<ScanSessionRecord> {
  let session: ScanSessionRecord = { ...options.initialSession };
  const emit = (next: ScanSessionRecord) => {
    session = next;
    options.onProgress?.(next);
  };

  const adapter = options.adapterOverride ?? selectAtsAdapter(session.atsDetection);
  if (!adapter) {
    const unsupportedSession: ScanSessionRecord = {
      ...session,
      state: 'error',
      statusMessage:
        session.atsDetection.status === 'ambiguous'
          ? 'Portal ATS detection is ambiguous; no verified public adapter selected.'
          : 'This career portal does not match a verified Phase 4 ATS adapter.',
      stopReason: 'No supported structured ATS adapter available (generic DOM discovery is Phase 5).',
      completenessStatus: 'none',
      finishedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await options.persistence.saveSession(unsupportedSession);
    emit(unsupportedSession);
    return unsupportedSession;
  }

  // 1. Check robots.txt policy conservatively
  emit({
    ...session,
    state: 'discovering',
    statusMessage: `Checking access policy for ${session.portalOrigin}...`,
    sourcesAttempted: Array.from(new Set([...session.sourcesAttempted, adapter.displayName])),
  });
  await options.persistence.saveSession(session);

  let portalPath = '/';
  try {
    portalPath = new URL(session.portalUrl).pathname || '/';
  } catch {
    portalPath = '/';
  }

  const robots = await checkRobotsPolicy(session.portalOrigin, portalPath, options.fetchFn);
  if (robots.status === 'disallowed') {
    const blockedSession: ScanSessionRecord = {
      ...session,
      state: 'blocked',
      robotsStatus: 'disallowed',
      statusMessage: robots.note,
      stopReason: robots.note,
      completenessStatus: 'blocked',
      finishedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await options.persistence.saveSession(blockedSession);
    emit(blockedSession);
    return blockedSession;
  }

  session = {
    ...session,
    robotsStatus: robots.status,
    state: 'enumerating',
    statusMessage: `${adapter.displayName} detected. Scanning public job listings...`,
  };
  await options.persistence.saveSession(session);
  emit(session);

  // Hydrate existing jobs in case we are resuming a paused scan
  const accumulatedJobs: DiscoveredJobRecord[] = await options.persistence.loadJobsForScan(
    session.scanId,
  );

  let hasMore = true;
  let pagesFetchedThisRun = 0;

  while (hasMore && pagesFetchedThisRun < MAX_SAFETY_PAGES) {
    // Re-read persistent state to honor external Pause / Cancel
    const persisted = await options.persistence.loadSession(session.scanId);
    if (persisted && (persisted.state === 'paused' || persisted.state === 'cancelled')) {
      emit(persisted);
      return persisted;
    }

    try {
      const pageRes = await adapter.fetchPage(
        {
          detection: session.atsDetection,
          portalUrl: session.portalUrl,
          cursor: session.cursorState,
          fetchFn: options.fetchFn,
        },
        session.scanId,
        new Date().toISOString(),
      );

      pagesFetchedThisRun++;
      accumulatedJobs.push(...pageRes.jobs);

      const deduped = deduplicateDiscoveredJobs(accumulatedJobs);
      const filtered = applyJobFilters(deduped.uniqueJobs, session.filters);

      await options.persistence.upsertJobsBatch(filtered.jobs);

      hasMore = pageRes.hasMore;
      session = {
        ...session,
        state: hasMore ? 'enumerating' : 'filtering',
        cursorState: pageRes.nextCursor,
        jobsDiscovered: deduped.uniqueJobs.length,
        jobsRetained: filtered.retainedCount,
        duplicateCount: deduped.duplicateCount,
        statusMessage: hasMore
          ? `Enumerated ${deduped.uniqueJobs.length} listing(s) from ${pageRes.sourceLabel}...`
          : `Finalizing ${filtered.retainedCount} retained listing(s)...`,
        updatedAt: new Date().toISOString(),
      };
      await options.persistence.saveSession(session);
      emit(session);
    } catch (err) {
      const nowIso = new Date().toISOString();
      const failedCount = session.failedRequestCount + 1;
      const hasPartial = accumulatedJobs.length > 0;

      if (err instanceof PortalBlockedError) {
        const nextState = err.category === 'blocked' ? 'blocked' : 'incomplete';
        const stopped: ScanSessionRecord = {
          ...session,
          state: nextState,
          failedRequestCount: failedCount,
          statusMessage: err.message,
          stopReason: err.message,
          completenessStatus: hasPartial ? 'partial' : 'blocked',
          finishedAt: nowIso,
          updatedAt: nowIso,
        };
        await options.persistence.saveSession(stopped);
        emit(stopped);
        return stopped;
      }

      if (err instanceof RateLimitExhaustedError) {
        const rateStopped: ScanSessionRecord = {
          ...session,
          state: 'incomplete',
          failedRequestCount: failedCount,
          statusMessage: 'Access temporarily rate-limited. Partial listings saved.',
          stopReason: err.message,
          completenessStatus: hasPartial ? 'partial' : 'none',
          finishedAt: nowIso,
          updatedAt: nowIso,
        };
        await options.persistence.saveSession(rateStopped);
        emit(rateStopped);
        return rateStopped;
      }

      const msg = err instanceof Error ? err.message : String(err);
      const errorSession: ScanSessionRecord = {
        ...session,
        state: hasPartial ? 'incomplete' : 'error',
        failedRequestCount: failedCount,
        statusMessage: hasPartial
          ? `Some listings could not be retrieved: ${msg}`
          : `Scan failed: ${msg}`,
        stopReason: msg,
        completenessStatus: hasPartial ? 'partial' : 'none',
        finishedAt: nowIso,
        updatedAt: nowIso,
      };
      await options.persistence.saveSession(errorSession);
      emit(errorSession);
      return errorSession;
    }
  }

  const finishedNow = new Date().toISOString();
  const capped = hasMore && pagesFetchedThisRun >= MAX_SAFETY_PAGES;

  const finalSession: ScanSessionRecord = {
    ...session,
    state: capped ? 'incomplete' : 'completed',
    sourcesCompleted: capped
      ? session.sourcesCompleted
      : Array.from(new Set([...session.sourcesCompleted, adapter.displayName])),
    statusMessage: capped
      ? `Reached page checkpoint (${MAX_SAFETY_PAGES} pages). Resume to fetch remaining listings.`
      : `Scan completed for the accessible listing source (${session.jobsDiscovered} unique, ${session.jobsRetained} retained).`,
    stopReason: capped ? `Reached ${MAX_SAFETY_PAGES}-page safety checkpoint.` : null,
    completenessStatus: capped ? 'partial' : session.jobsDiscovered > 0 ? 'complete' : 'none',
    completionOutcome: capped
      ? 'incomplete'
      : session.jobsDiscovered > 0
        ? 'completed_with_results'
        : 'completed_zero_results',
    finishedAt: finishedNow,
    updatedAt: finishedNow,
  };

  await options.persistence.saveSession(finalSession);
  emit(finalSession);
  return finalSession;
}
