import type { DiscoveredJobRecord } from '../core/crawler/types/job';
import type { JobMatchEvaluation } from '../core/matching/types/matching';
import type { SavedJobRecord } from '../core/results/types';
import { emitDataChange } from './data-events';
import { getDatabase, type JobMatchDatabase } from './database';

async function ensureOpen(db: JobMatchDatabase): Promise<JobMatchDatabase> {
  if (!db.isOpen()) {
    await db.open();
  }
  return db;
}

/**
 * Bookmarks a job strictly inside `savedJobs` without creating or mutating
 * any Application Tracking record. Deduplicates by `jobId` and `canonicalUrl`.
 */
export async function saveJobBookmark(
  input: {
    job: DiscoveredJobRecord;
    evaluation?: JobMatchEvaluation | null;
  },
  db: JobMatchDatabase = getDatabase(),
): Promise<SavedJobRecord> {
  await ensureOpen(db);
  const existing =
    (await db.savedJobs.get(input.job.id)) ??
    (await db.savedJobs.where('canonicalUrl').equals(input.job.canonicalUrl).first());

  const now = new Date().toISOString();
  const targetJobId = existing?.jobId ?? input.job.id;

  const record: SavedJobRecord = {
    ...(existing ?? {}),
    jobId: targetJobId,
    canonicalUrl: input.job.canonicalUrl,
    originalUrl: input.job.originalUrl,
    scanId: input.job.scanId,
    title: input.job.title,
    companyName: input.job.companyName,
    location: input.job.location,
    country: input.job.country,
    workArrangement: input.job.workArrangement,
    employmentType: input.job.employmentType,
    sourceAts: input.job.sourceAts,
    savedAt: existing?.savedAt ?? now,
    updatedAt: now,
    snapshotMatchScore:
      input.evaluation?.technicalMatch.score ??
      input.job.matchSummary?.score ??
      existing?.snapshotMatchScore ??
      null,
    snapshotEligibilityStatus:
      input.evaluation?.eligibility.status ??
      input.job.matchSummary?.eligibilityStatus ??
      existing?.snapshotEligibilityStatus ??
      null,
    snapshotCategory:
      input.evaluation?.category ??
      input.job.matchSummary?.category ??
      existing?.snapshotCategory ??
      null,
  };

  await db.savedJobs.put(record);
  emitDataChange('saved_jobs');
  return record;
}

/**
 * Removes ONLY the specified bookmark from `savedJobs`.
 * Never deletes discoveredJobs, scanSessions, or applicationRecords.
 */
export async function unsaveJobBookmark(
  jobId: string,
  db: JobMatchDatabase = getDatabase(),
): Promise<void> {
  await ensureOpen(db);
  await db.savedJobs.delete(jobId);
  emitDataChange('saved_jobs');
}

export async function loadAllSavedJobs(
  db: JobMatchDatabase = getDatabase(),
): Promise<SavedJobRecord[]> {
  await ensureOpen(db);
  const list = await db.savedJobs.toArray();
  list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return list;
}

export async function getSavedJobById(
  jobId: string,
  db: JobMatchDatabase = getDatabase(),
): Promise<SavedJobRecord | undefined> {
  await ensureOpen(db);
  return db.savedJobs.get(jobId);
}
