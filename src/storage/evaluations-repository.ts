import type { DiscoveredJobRecord } from '../core/crawler/types/job';
import {
  evaluateSingleJobWithContext,
  resolveJobDetailsAndInput,
} from '../core/matching/job-evaluation-service';
import { evaluateCandidatePreferences } from '../core/matching/preferences/preference-matching';
import { prepareCandidateMatchContext } from '../core/matching/scoring/technical-match';
import type { CandidatePreferencesRecord } from '../core/matching/types/matching';
import type { StoredJobEvaluationRecord } from '../core/results/types';
import type { CandidateProfileBundle } from '../core/types/resume';
import { emitDataChange } from './data-events';
import { getDatabase, type JobMatchDatabase } from './database';

async function ensureOpen(db: JobMatchDatabase): Promise<JobMatchDatabase> {
  if (!db.isOpen()) {
    await db.open();
  }
  return db;
}

/**
 * Deterministic revision signature representing the candidate's current profile + Skill Evidence Ledger.
 */
export function computeProfileRevision(
  bundle: CandidateProfileBundle | null,
): string {
  if (!bundle) return 'no-profile';
  const f = bundle.profile.fields;
  const skillSig = bundle.skillEvidence
    .map((s) => `${s.normalizedSkill.toLowerCase()}:${s.category}:${s.verificationStatus}`)
    .sort()
    .join('|');
  const fieldSig = [
    f.degree.value ?? '',
    f.branchOrSpecialization.value ?? '',
    String(f.graduationYear.value ?? ''),
    f.cgpaOrPercentage.value?.raw ?? '',
    String(f.totalProfessionalExperience.value?.months ?? ''),
    f.fresherOrExperiencedStatus.value ?? '',
    f.country.value ?? '',
    (f.projectDescriptions.value ?? []).map((p) => p.description).join(';'),
  ].join('::');

  const raw = `${bundle.profile.updatedAt}#${fieldSig}#${skillSig}`;
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `prof_${bundle.profile.schemaVersion}_${(hash >>> 0).toString(16)}`;
}

export function computePreferencesRevision(
  prefs: CandidatePreferencesRecord | null,
): string {
  if (!prefs) return 'no-prefs';
  return `pref_${prefs.updatedAt}`;
}

export async function loadAllStoredEvaluations(
  db: JobMatchDatabase = getDatabase(),
): Promise<StoredJobEvaluationRecord[]> {
  await ensureOpen(db);
  return db.jobEvaluations.toArray();
}

export async function saveEvaluationsBatch(
  records: readonly StoredJobEvaluationRecord[],
  db: JobMatchDatabase = getDatabase(),
): Promise<void> {
  if (records.length === 0) return;
  await ensureOpen(db);
  await db.jobEvaluations.bulkPut([...records]);
  emitDataChange('evaluations');
}

/**
 * Marks existing stored job evaluations as stale without re-downloading job descriptions
 * and without altering savedJobs, applicationRecords, or discoveredJobs metadata.
 */
export async function markAllEvaluationsStale(
  reason: string,
  db: JobMatchDatabase = getDatabase(),
): Promise<number> {
  await ensureOpen(db);
  if (!db.tables.some((t) => t.name === 'jobEvaluations')) {
    return 0;
  }
  const existing = await db.jobEvaluations.toArray();
  const toUpdate = existing
    .filter((rec) => !rec.stale || rec.staleReason !== reason)
    .map((rec) => ({
      ...rec,
      stale: true,
      staleReason: reason,
    }));

  if (toUpdate.length > 0) {
    await db.jobEvaluations.bulkPut(toUpdate);
    emitDataChange('evaluations');
  }
  return toUpdate.length;
}

/**
 * Locally recalculates stored evaluations using the existing Phase 3 engine.
 * Only targets stale or missing evaluations unless `forceAll` is requested,
 * avoiding unnecessary work and zero network traffic.
 */
export async function recalculateStoredEvaluationsLocally(
  input: {
    jobs: readonly DiscoveredJobRecord[];
    profile: CandidateProfileBundle;
    preferences: CandidatePreferencesRecord | null;
    forceAll?: boolean;
  },
  db: JobMatchDatabase = getDatabase(),
): Promise<{ recalculatedCount: number; preservedCurrentCount: number }> {
  await ensureOpen(db);

  const profileRev = computeProfileRevision(input.profile);
  const prefsRev = computePreferencesRevision(input.preferences);
  const existingList = await db.jobEvaluations.toArray();
  const existingById = new Map(existingList.map((e) => [e.jobId, e]));

  const context = prepareCandidateMatchContext(input.profile);
  const toPersist: StoredJobEvaluationRecord[] = [];
  let preservedCurrentCount = 0;

  for (const job of input.jobs) {
    const existing = existingById.get(job.id);
    const isCurrent =
      existing &&
      !existing.stale &&
      existing.profileRevision === profileRev &&
      existing.preferencesRevision === prefsRev;

    if (!input.forceAll && isCurrent) {
      preservedCurrentCount++;
      continue;
    }

    const { extractedDetails, jdInput } = resolveJobDetailsAndInput(job);
    const item = evaluateSingleJobWithContext(context, job, extractedDetails, jdInput, input.profile);
    const preferenceAlignment = evaluateCandidatePreferences(
      job,
      extractedDetails,
      input.preferences,
    );

    toPersist.push({
      jobId: job.id,
      scanId: job.scanId,
      canonicalUrl: job.canonicalUrl,
      profileRevision: profileRev,
      preferencesRevision: prefsRev,
      stale: false,
      staleReason: null,
      evaluation: item.evaluation!,
      preferenceAlignment,
      matchedSkills: item.matchedSkills,
      missingSkills: item.missingSkills,
      relevantProjects: item.relevantProjects,
      experienceRequirementText: item.experienceRequirementText,
      evaluatedAt: item.evaluation!.evaluatedAt,
    });
  }

  if (toPersist.length > 0) {
    await db.jobEvaluations.bulkPut(toPersist);
    emitDataChange('evaluations');
  }

  return {
    recalculatedCount: toPersist.length,
    preservedCurrentCount,
  };
}
