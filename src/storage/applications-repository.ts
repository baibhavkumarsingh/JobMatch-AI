import type { DiscoveredJobRecord } from '../core/crawler/types/job';
import {
  SUBMITTED_APPLICATION_STATUSES,
  type ApplicationRecord,
  type ApplicationStatus,
  type ApplicationStatusTransition,
} from '../core/results/types';
import { emitDataChange } from './data-events';
import { getDatabase, type JobMatchDatabase } from './database';

export const MANUAL_TRACKING_DISCLAIMER =
  'Self-reported by user. JobMatch AI never submits job applications automatically.';

async function ensureOpen(db: JobMatchDatabase): Promise<JobMatchDatabase> {
  if (!db.isOpen()) {
    await db.open();
  }
  return db;
}

export interface UpsertApplicationInput {
  job: Pick<
    DiscoveredJobRecord,
    | 'id'
    | 'canonicalUrl'
    | 'originalUrl'
    | 'scanId'
    | 'title'
    | 'companyName'
    | 'location'
    | 'country'
    | 'workArrangement'
    | 'employmentType'
    | 'sourceAts'
  >;
  status?: ApplicationStatus;
  appliedAt?: string | null;
  nextActionDate?: string | null;
  externalApplicationUrl?: string | null;
  notes?: string;
}

function sanitizeOptionalHttpUrl(raw: string | null | undefined): string | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Creates or updates a local ApplicationRecord with full 8-status transition history,
 * independent of saved-job bookmarks or later portal rescans.
 */
export async function upsertApplicationRecord(
  input: UpsertApplicationInput,
  db: JobMatchDatabase = getDatabase(),
): Promise<ApplicationRecord> {
  await ensureOpen(db);

  const existing =
    (await db.applicationRecords.get(input.job.id)) ??
    (await db.applicationRecords.where('canonicalUrl').equals(input.job.canonicalUrl).first());

  const now = new Date().toISOString();
  const nextStatus: ApplicationStatus = input.status ?? existing?.status ?? 'not_applied';

  const statusHistory: ApplicationStatusTransition[] = [...(existing?.statusHistory ?? [])];
  if (!existing || existing.status !== nextStatus) {
    statusHistory.push({
      previousStatus: existing ? existing.status : null,
      newStatus: nextStatus,
      timestamp: now,
    });
  }

  let nextAppliedAt =
    input.appliedAt !== undefined ? input.appliedAt : existing?.appliedAt ?? null;
  if (
    input.appliedAt === undefined &&
    !nextAppliedAt &&
    SUBMITTED_APPLICATION_STATUSES.has(nextStatus) &&
    nextStatus !== 'withdrawn' &&
    nextStatus !== 'rejected'
  ) {
    nextAppliedAt = now.slice(0, 10);
  }

  const record: ApplicationRecord = {
    jobId: existing?.jobId ?? input.job.id,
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
    status: nextStatus,
    appliedAt: nextAppliedAt,
    nextActionDate:
      input.nextActionDate !== undefined
        ? input.nextActionDate || null
        : existing?.nextActionDate ?? null,
    externalApplicationUrl:
      input.externalApplicationUrl !== undefined
        ? sanitizeOptionalHttpUrl(input.externalApplicationUrl)
        : existing?.externalApplicationUrl ?? null,
    notes: input.notes !== undefined ? input.notes : existing?.notes ?? '',
    statusHistory,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    manualTrackingDisclaimer: MANUAL_TRACKING_DISCLAIMER,
  };

  await db.applicationRecords.put(record);
  emitDataChange('applications');
  return record;
}

export async function loadAllApplicationRecords(
  db: JobMatchDatabase = getDatabase(),
): Promise<ApplicationRecord[]> {
  await ensureOpen(db);
  const rows = await db.applicationRecords.toArray();
  rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return rows;
}

export async function getApplicationRecordById(
  jobId: string,
  db: JobMatchDatabase = getDatabase(),
): Promise<ApplicationRecord | undefined> {
  await ensureOpen(db);
  return db.applicationRecords.get(jobId);
}

export async function deleteApplicationRecord(
  jobId: string,
  db: JobMatchDatabase = getDatabase(),
): Promise<void> {
  await ensureOpen(db);
  await db.applicationRecords.delete(jobId);
  emitDataChange('applications');
}
