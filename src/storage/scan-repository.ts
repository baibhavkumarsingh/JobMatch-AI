import type { DiscoveredJobRecord } from '../core/crawler/types/job';
import type { ScanSessionRecord, ScanState } from '../core/crawler/types/scan';
import { reclaimExpiredLeases } from './crawl-queue-repository';
import { emitDataChange } from './data-events';
import { getDatabase, type JobMatchDatabase } from './database';

const ACTIVE_SCAN_STATES: readonly ScanState[] = [
  'detecting',
  'discovering',
  'enumerating',
  'filtering',
];

async function ensureOpen(db: JobMatchDatabase): Promise<JobMatchDatabase> {
  if (!db.isOpen()) {
    await db.open();
  }
  return db;
}

export async function saveScanSession(
  session: ScanSessionRecord,
  db: JobMatchDatabase = getDatabase(),
): Promise<void> {
  await ensureOpen(db);
  await db.scanSessions.put({
    ...session,
    updatedAt: new Date().toISOString(),
  });
  emitDataChange('scans');
}

export async function loadScanSession(
  scanId: string,
  db: JobMatchDatabase = getDatabase(),
): Promise<ScanSessionRecord | undefined> {
  await ensureOpen(db);
  return db.scanSessions.get(scanId);
}

export async function findActiveScanForOrigin(
  portalOrigin: string,
  db: JobMatchDatabase = getDatabase(),
): Promise<ScanSessionRecord | undefined> {
  await ensureOpen(db);
  const matching = await db.scanSessions.where('portalOrigin').equals(portalOrigin).toArray();
  return matching.find((s) => ACTIVE_SCAN_STATES.includes(s.state));
}

export async function loadLatestScanForOrigin(
  portalOrigin: string,
  db: JobMatchDatabase = getDatabase(),
): Promise<ScanSessionRecord | undefined> {
  await ensureOpen(db);
  const matching = await db.scanSessions.where('portalOrigin').equals(portalOrigin).toArray();
  matching.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  return matching[0];
}

export async function listRecentScans(
  limit: number = 15,
  db: JobMatchDatabase = getDatabase(),
): Promise<ScanSessionRecord[]> {
  await ensureOpen(db);
  return db.scanSessions.orderBy('startedAt').reverse().limit(limit).toArray();
}

/**
 * Performs discovered-job deduplication & merge upserts inside an active Dexie rw transaction
 * on `db.discoveredJobs`. Callers are responsible for opening `db` and emitting `emitDataChange('jobs')`.
 */
export async function upsertDiscoveredJobsInTx(
  jobs: readonly DiscoveredJobRecord[],
  db: JobMatchDatabase,
): Promise<void> {
  if (jobs.length === 0) return;
  const ids = jobs.map((j) => j.id);
  const existingById = await db.discoveredJobs.bulkGet(ids);

  const canonicalUrls = jobs.map((j) => j.canonicalUrl).filter(Boolean);
  const existingByUrlList =
    canonicalUrls.length > 0
      ? await db.discoveredJobs.where('canonicalUrl').anyOf(canonicalUrls).toArray()
      : [];
  const existingByUrl = new Map(existingByUrlList.map((item) => [item.canonicalUrl, item]));

  const merged = jobs.map((job, idx) => {
    const prev = existingById[idx] ?? existingByUrl.get(job.canonicalUrl);
    if (!prev) return job;

    const preserveCompleteDescription =
      prev.completenessStatus === 'complete' &&
      (job.completenessStatus !== 'complete' || !job.description);

    return {
      ...job,
      id: prev.id,
      firstDiscoveredAt: prev.firstDiscoveredAt,
      ...(preserveCompleteDescription
        ? {
            description: prev.description,
            completenessStatus: prev.completenessStatus,
            extractedDetails: prev.extractedDetails ?? job.extractedDetails,
          }
        : {}),
      matchSummary: job.matchSummary ?? prev.matchSummary,
    };
  });

  await db.discoveredJobs.bulkPut(merged);
}

/**
 * Batch-upserts discovered jobs into IndexedDB while preserving:
 * 1. Original `firstDiscoveredAt` timestamp across rescans.
 * 2. Previously complete descriptions (never overwritten by an empty/partial extraction).
 * 3. Canonical URL deduplication across structured ATS and generic discovery.
 */
export async function upsertDiscoveredJobsBatch(
  jobs: readonly DiscoveredJobRecord[],
  db: JobMatchDatabase = getDatabase(),
): Promise<void> {
  if (jobs.length === 0) return;
  await ensureOpen(db);

  await db.transaction('rw', db.discoveredJobs, async () => {
    await upsertDiscoveredJobsInTx(jobs, db);
  });
  emitDataChange('jobs');
}

export async function loadAllDiscoveredJobs(
  db: JobMatchDatabase = getDatabase(),
): Promise<DiscoveredJobRecord[]> {
  await ensureOpen(db);
  const all = await db.discoveredJobs.toArray();
  all.sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
  return all;
}

/**
 * Deletes ONLY a scan session record from Scan History.
 * Never removes discovered jobs, saved bookmarks, or application tracking records.
 */
export async function deleteScanSessionRecord(
  scanId: string,
  db: JobMatchDatabase = getDatabase(),
): Promise<void> {
  await ensureOpen(db);
  await db.scanSessions.delete(scanId);
  emitDataChange('scans');
}

export async function loadJobsForScan(
  scanId: string,
  db: JobMatchDatabase = getDatabase(),
): Promise<DiscoveredJobRecord[]> {
  await ensureOpen(db);
  return db.discoveredJobs.where('scanId').equals(scanId).toArray();
}

/**
 * Deletes discovered job IDs inside an active Dexie rw transaction while preserving
 * any job that has a saved bookmark or application tracking record.
 */
export async function deleteDiscoveredJobsInTx(
  jobIds: readonly string[],
  db: JobMatchDatabase,
): Promise<number> {
  if (jobIds.length === 0) return 0;
  const [saved, apps] = await Promise.all([
    db.savedJobs.toArray(),
    db.applicationRecords.toArray(),
  ]);
  const protectedIds = new Set<string>([
    ...saved.map((s) => s.jobId),
    ...apps.map((a) => a.jobId),
  ]);
  const deletable = jobIds.filter((id) => !protectedIds.has(id));
  if (deletable.length === 0) return 0;
  await db.discoveredJobs.bulkDelete(deletable);
  return deletable.length;
}

/**
 * Deletes discovered job records that were rejected post-detail validation,
 * preserving any job that has a saved bookmark or application tracking record.
 */
export async function deleteDiscoveredJobsByIds(
  jobIds: readonly string[],
  db: JobMatchDatabase = getDatabase(),
): Promise<void> {
  if (jobIds.length === 0) return;
  await ensureOpen(db);
  const deleted = await deleteDiscoveredJobsInTx(jobIds, db);
  if (deleted > 0) {
    emitDataChange('jobs');
  }
}

/**
 * Recovers scans interrupted by Manifest V3 service-worker termination by moving
 * orphaned active states into 'paused' so the user can resume from persisted cursorState.
 */
export async function recoverInterruptedScans(
  db: JobMatchDatabase = getDatabase(),
): Promise<number> {
  await ensureOpen(db);
  await reclaimExpiredLeases(undefined, Date.now(), db);
  const now = new Date().toISOString();
  let recoveredCount = 0;

  await db.transaction('rw', db.scanSessions, async () => {
    const all = await db.scanSessions.toArray();
    for (const session of all) {
      if (ACTIVE_SCAN_STATES.includes(session.state)) {
        await db.scanSessions.put({
          ...session,
          state: 'paused',
          statusMessage:
            'Scan paused automatically after service worker restart. Click Resume to continue.',
          stopReason: 'Service worker terminated mid-scan; progress preserved.',
          updatedAt: now,
        });
        recoveredCount++;
      }
    }
  });

  return recoveredCount;
}
