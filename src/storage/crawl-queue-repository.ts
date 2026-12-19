import type { DiscoveredJobRecord } from '../core/crawler/types/job';
import type {
  CrawlRejectionRecord,
  CrawlSourceChannel,
  CrawlTaskKind,
  CrawlTaskRecord,
  CrawlTaskStatus,
} from '../core/crawler/types/scan';
import { getDatabase, type JobMatchDatabase } from './database';
import { emitDataChange } from './data-events';
import { deleteDiscoveredJobsInTx, upsertDiscoveredJobsInTx } from './scan-repository';

export const MAX_REJECTION_SAMPLES_PER_SCAN = 200;
export const DEFAULT_LEASE_DURATION_MS = 45_000;

function fnv1aHash(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

export function buildDeterministicTaskId(
  scanId: string,
  kind: CrawlTaskKind,
  canonicalUrl: string,
): string {
  return `task_${kind}_${fnv1aHash(`${scanId}:${kind}:${canonicalUrl}`)}`;
}

export interface EnqueueCrawlTaskInput {
  scanId: string;
  kind: CrawlTaskKind;
  sourceChannel: CrawlSourceChannel;
  targetUrl: string;
  canonicalUrl: string;
  jobId?: string | null;
  pageIndex?: number | null;
  cursorPayload?: Record<string, unknown> | null;
  maxAttempts?: number;
  maxRetries?: number;
  nextAttemptAt?: number;
}

/**
 * Idempotently enqueues discovery or detail tasks by (scanId, kind, canonicalUrl).
 * If a task already exists (including terminal states like rejected or failed_permanent),
 * merges source provenance without resetting status, attemptCount, or leaseEpoch.
 */
export async function enqueueCrawlTasks(
  inputs: readonly EnqueueCrawlTaskInput[],
  db: JobMatchDatabase = getDatabase(),
): Promise<{ insertedCount: number; mergedCount: number; tasks: CrawlTaskRecord[] }> {
  if (inputs.length === 0) {
    return { insertedCount: 0, mergedCount: 0, tasks: [] };
  }
  if (!db.isOpen()) {
    await db.open();
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  let insertedCount = 0;
  let mergedCount = 0;
  const resultTasks: CrawlTaskRecord[] = [];

  await db.transaction('rw', db.crawlQueue, async () => {
    for (const input of inputs) {
      const taskId = buildDeterministicTaskId(input.scanId, input.kind, input.canonicalUrl);
      const existing =
        (await db.crawlQueue.get(taskId)) ??
        (await db.crawlQueue
          .where('[scanId+kind+canonicalUrl]')
          .equals([input.scanId, input.kind, input.canonicalUrl])
          .first());

      if (existing) {
        const mergedChannels = Array.from(
          new Set<CrawlSourceChannel>([...existing.sourceChannels, input.sourceChannel]),
        );
        const updated: CrawlTaskRecord = {
          ...existing,
          sourceChannels: mergedChannels,
          jobId: existing.jobId ?? input.jobId ?? null,
          updatedAt: nowIso,
        };
        await db.crawlQueue.put(updated);
        resultTasks.push(updated);
        mergedCount++;
      } else {
        const resolvedMaxRetries = input.maxRetries ?? input.maxAttempts ?? 2;
        const created: CrawlTaskRecord = {
          taskId,
          scanId: input.scanId,
          kind: input.kind,
          status: 'pending',
          sourceChannels: [input.sourceChannel],
          targetUrl: input.targetUrl,
          canonicalUrl: input.canonicalUrl,
          jobId: input.jobId ?? null,
          pageIndex: input.pageIndex ?? null,
          cursorPayload: input.cursorPayload ?? null,
          attemptCount: 0,
          maxAttempts: resolvedMaxRetries,
          maxRetries: resolvedMaxRetries,
          nextAttemptAt: input.nextAttemptAt ?? nowMs,
          leaseOwner: null,
          leaseEpoch: 0,
          leaseExpiresAt: null,
          lastHttpStatus: null,
          lastError: null,
          updatedAt: nowIso,
        };
        await db.crawlQueue.put(created);
        resultTasks.push(created);
        insertedCount++;
      }
    }
  });

  return { insertedCount, mergedCount, tasks: resultTasks };
}

/**
 * Atomically claims up to `limit` pending tasks ready at `nowMs`,
 * incrementing `leaseEpoch` and setting `leaseOwner` + `leaseExpiresAt`.
 */
export async function claimCrawlTasksBatch(
  options: {
    scanId: string;
    kind?: CrawlTaskKind;
    limit: number;
    leaseOwner: string;
    leaseDurationMs?: number;
    nowMs?: number;
  },
  db: JobMatchDatabase = getDatabase(),
): Promise<CrawlTaskRecord[]> {
  if (!db.isOpen()) {
    await db.open();
  }
  const nowMs = options.nowMs ?? Date.now();
  const leaseDurationMs = options.leaseDurationMs ?? DEFAULT_LEASE_DURATION_MS;
  const nowIso = new Date(nowMs).toISOString();
  const claimed: CrawlTaskRecord[] = [];

  await db.transaction('rw', db.crawlQueue, async () => {
    const candidates = await db.crawlQueue
      .where('[scanId+status+nextAttemptAt]')
      .between([options.scanId, 'pending', 0], [options.scanId, 'pending', nowMs], true, true)
      .toArray();

    for (const task of candidates) {
      if (claimed.length >= options.limit) break;
      if (options.kind && task.kind !== options.kind) continue;
      const leased: CrawlTaskRecord = {
        ...task,
        status: 'leased',
        leaseOwner: options.leaseOwner,
        leaseEpoch: task.leaseEpoch + 1,
        leaseExpiresAt: nowMs + leaseDurationMs,
        updatedAt: nowIso,
      };
      await db.crawlQueue.put(leased);
      claimed.push(leased);
    }
  });

  return claimed;
}

/**
 * Atomically claims a specific pending task by `taskId` when ready at `nowMs`.
 * Never leases an unrelated task, preventing orphaned leases.
 */
export async function claimCrawlTaskById(
  options: {
    taskId: string;
    leaseOwner: string;
    leaseDurationMs?: number;
    nowMs?: number;
  },
  db: JobMatchDatabase = getDatabase(),
): Promise<CrawlTaskRecord | null> {
  if (!db.isOpen()) {
    await db.open();
  }
  const nowMs = options.nowMs ?? Date.now();
  const leaseDurationMs = options.leaseDurationMs ?? DEFAULT_LEASE_DURATION_MS;
  const nowIso = new Date(nowMs).toISOString();

  return db.transaction('rw', db.crawlQueue, async () => {
    const existing = await db.crawlQueue.get(options.taskId);
    if (!existing || existing.status !== 'pending' || existing.nextAttemptAt > nowMs) {
      return null;
    }
    const leased: CrawlTaskRecord = {
      ...existing,
      status: 'leased',
      leaseOwner: options.leaseOwner,
      leaseEpoch: existing.leaseEpoch + 1,
      leaseExpiresAt: nowMs + leaseDurationMs,
      updatedAt: nowIso,
    };
    await db.crawlQueue.put(leased);
    return leased;
  });
}

export type LeasedTaskOutcome =
  | 'completed'
  | 'rejected'
  | 'failed_permanent'
  | 'skipped_blocked'
  | 'retry';

/**
 * Commits a leased task's outcome using lease fencing (`leaseOwner`, `leaseEpoch`, and non-expired lease).
 * Stale workers whose lease was reclaimed or expired are rejected atomically.
 */
export async function completeLeasedTask(
  options: {
    taskId: string;
    leaseOwner: string;
    leaseEpoch: number;
    outcome: LeasedTaskOutcome;
    lastHttpStatus?: number | null;
    lastError?: string | null;
    nextAttemptAt?: number;
    nowMs?: number;
    persistJobs?: readonly DiscoveredJobRecord[];
    deleteJobIds?: readonly string[];
  },
  db: JobMatchDatabase = getDatabase(),
): Promise<{ committed: boolean; reason?: 'not_found' | 'stale_or_expired_lease'; task?: CrawlTaskRecord }> {
  if (!db.isOpen()) {
    await db.open();
  }
  const nowMs = options.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  let jobsMutated = false;

  const result = await db.transaction(
    'rw',
    [db.crawlQueue, db.discoveredJobs, db.savedJobs, db.applicationRecords],
    async () => {
      const existing = await db.crawlQueue.get(options.taskId);
      if (!existing) {
        return { committed: false, reason: 'not_found' as const };
      }

      const leaseValid =
        existing.status === 'leased' &&
        existing.leaseOwner === options.leaseOwner &&
        existing.leaseEpoch === options.leaseEpoch &&
        (existing.leaseExpiresAt === null || existing.leaseExpiresAt >= nowMs);

      if (!leaseValid) {
        return { committed: false, reason: 'stale_or_expired_lease' as const };
      }

      if (options.persistJobs && options.persistJobs.length > 0) {
        await upsertDiscoveredJobsInTx(options.persistJobs, db);
        jobsMutated = true;
      }

      if (options.deleteJobIds && options.deleteJobIds.length > 0) {
        const deletedCount = await deleteDiscoveredJobsInTx(options.deleteJobIds, db);
        if (deletedCount > 0) {
          jobsMutated = true;
        }
      }

      let nextStatus: CrawlTaskStatus;
      let nextAttemptCount = existing.attemptCount;
      let nextAttemptAt = existing.nextAttemptAt;

      if (options.outcome === 'retry') {
        const allowedRetries = existing.maxRetries ?? existing.maxAttempts;
        nextAttemptCount = existing.attemptCount + 1;
        if (nextAttemptCount > allowedRetries) {
          nextStatus = 'failed_permanent';
        } else {
          nextStatus = 'pending';
          nextAttemptAt = options.nextAttemptAt ?? nowMs + 2000 * nextAttemptCount;
        }
      } else {
        nextStatus = options.outcome;
      }

      const updated: CrawlTaskRecord = {
        ...existing,
        status: nextStatus,
        attemptCount: nextAttemptCount,
        nextAttemptAt,
        leaseOwner: null,
        leaseExpiresAt: null,
        lastHttpStatus: options.lastHttpStatus ?? existing.lastHttpStatus,
        lastError: options.lastError ?? existing.lastError,
        updatedAt: nowIso,
      };

      await db.crawlQueue.put(updated);
      return { committed: true, task: updated };
    },
  );

  if (result.committed && jobsMutated) {
    emitDataChange('jobs');
  }
  return result;
}

/**
 * Reclaims expired leases back to `'pending'` (without incrementing `attemptCount`) and
 * atomically records cumulative `reclaimedLeaseCount` on affected `ScanSessionRecord`s.
 */
export async function reclaimExpiredLeases(
  scanId?: string,
  nowMs: number = Date.now(),
  db: JobMatchDatabase = getDatabase(),
): Promise<number> {
  if (!db.isOpen()) {
    await db.open();
  }
  const nowIso = new Date(nowMs).toISOString();
  let reclaimed = 0;

  await db.transaction('rw', [db.crawlQueue, db.scanSessions], async () => {
    const expired = await db.crawlQueue
      .where('leaseExpiresAt')
      .below(nowMs)
      .toArray();

    const reclaimedByScan = new Map<string, number>();

    for (const task of expired) {
      if (task.status !== 'leased') continue;
      if (scanId && task.scanId !== scanId) continue;
      await db.crawlQueue.put({
        ...task,
        status: 'pending',
        leaseOwner: null,
        leaseExpiresAt: null,
        updatedAt: nowIso,
      });
      reclaimed++;
      reclaimedByScan.set(task.scanId, (reclaimedByScan.get(task.scanId) ?? 0) + 1);
    }

    for (const [affectedScanId, count] of reclaimedByScan.entries()) {
      const session = await db.scanSessions.get(affectedScanId);
      if (session) {
        await db.scanSessions.put({
          ...session,
          reclaimedLeaseCount: (session.reclaimedLeaseCount ?? 0) + count,
          updatedAt: nowIso,
        });
      }
    }
  });

  return reclaimed;
}

export interface ScanQueueCounts {
  pendingDiscoveryCount: number;
  leasedDiscoveryCount: number;
  pendingDetailCount: number;
  leasedDetailCount: number;
  completedCount: number;
  failedPermanentCount: number;
  rejectedCount: number;
  skippedBlockedCount: number;
  remainingQueueCount: number;
}

export async function getQueueCountsForScan(
  scanId: string,
  db: JobMatchDatabase = getDatabase(),
): Promise<ScanQueueCounts> {
  if (!db.isOpen()) {
    await db.open();
  }
  const all = await db.crawlQueue
    .where('[scanId+status+nextAttemptAt]')
    .between([scanId, '', 0], [scanId, '\uffff', Number.MAX_SAFE_INTEGER], true, true)
    .toArray();

  const counts: ScanQueueCounts = {
    pendingDiscoveryCount: 0,
    leasedDiscoveryCount: 0,
    pendingDetailCount: 0,
    leasedDetailCount: 0,
    completedCount: 0,
    failedPermanentCount: 0,
    rejectedCount: 0,
    skippedBlockedCount: 0,
    remainingQueueCount: 0,
  };

  for (const t of all) {
    if (t.status === 'pending') {
      if (t.kind === 'discovery') counts.pendingDiscoveryCount++;
      else counts.pendingDetailCount++;
    } else if (t.status === 'leased') {
      if (t.kind === 'discovery') counts.leasedDiscoveryCount++;
      else counts.leasedDetailCount++;
    } else if (t.status === 'completed') {
      counts.completedCount++;
    } else if (t.status === 'failed_permanent') {
      counts.failedPermanentCount++;
    } else if (t.status === 'rejected') {
      counts.rejectedCount++;
    } else if (t.status === 'skipped_blocked') {
      counts.skippedBlockedCount++;
    }
  }

  counts.remainingQueueCount =
    counts.pendingDiscoveryCount +
    counts.leasedDiscoveryCount +
    counts.pendingDetailCount +
    counts.leasedDetailCount;

  return counts;
}

export function incrementRejectionCounter(
  counters: Record<string, Record<string, number>>,
  sourceChannel: CrawlSourceChannel,
  reason: string,
): Record<string, Record<string, number>> {
  const next: Record<string, Record<string, number>> = { ...counters };
  const byReason = { ...(next[sourceChannel] ?? {}) };
  byReason[reason] = (byReason[reason] ?? 0) + 1;
  next[sourceChannel] = byReason;
  return next;
}

/**
 * Persists a bounded rejection sample (max 200 per scan).
 * Aggregate counters in `ScanSessionRecord.rejectionCounters` remain uncapped.
 */
export async function recordRejectionSample(
  record: CrawlRejectionRecord,
  db: JobMatchDatabase = getDatabase(),
): Promise<boolean> {
  if (!db.isOpen()) {
    await db.open();
  }
  const existingCount = await db.rejectionRecords.where('scanId').equals(record.scanId).count();
  if (existingCount >= MAX_REJECTION_SAMPLES_PER_SCAN) {
    return false;
  }
  await db.rejectionRecords.put(record);
  return true;
}

export async function loadRejectionSamples(
  scanId: string,
  db: JobMatchDatabase = getDatabase(),
): Promise<CrawlRejectionRecord[]> {
  if (!db.isOpen()) {
    await db.open();
  }
  return db.rejectionRecords.where('scanId').equals(scanId).toArray();
}
