import type {
  CandidatePreferencesRecord,
  SearchExperienceBand,
} from '../core/matching/types/matching';
import { emitDataChange } from './data-events';
import { getDatabase, type JobMatchDatabase } from './database';
import { markAllEvaluationsStale } from './evaluations-repository';

export const DEFAULT_PREFERENCES_ID = 'primary-candidate-preferences';

export function createEmptyCandidatePreferences(): CandidatePreferencesRecord {
  return {
    id: DEFAULT_PREFERENCES_ID,
    preferredCountries: [],
    preferredCitiesOrRegions: [],
    workArrangements: [],
    employmentTypes: [],
    preferredDepartmentsOrCategories: [],
    preferredSkills: [],
    avoidedSkills: [],
    preferredExperienceMinYears: null,
    preferredExperienceMaxYears: null,
    minimumCompensation: null,
    compensationCurrency: null,
    searchExperienceBands: [],
    updatedAt: new Date(0).toISOString(),
  };
}

async function ensureOpen(db: JobMatchDatabase): Promise<JobMatchDatabase> {
  if (!db.isOpen()) {
    await db.open();
  }
  return db;
}

export async function loadCandidatePreferences(
  db: JobMatchDatabase = getDatabase(),
): Promise<CandidatePreferencesRecord | null> {
  await ensureOpen(db);
  return (await db.candidatePreferences.get(DEFAULT_PREFERENCES_ID)) ?? null;
}

export async function saveCandidatePreferences(
  prefs: Omit<CandidatePreferencesRecord, 'id' | 'updatedAt'>,
  db: JobMatchDatabase = getDatabase(),
): Promise<CandidatePreferencesRecord> {
  await ensureOpen(db);
  const record: CandidatePreferencesRecord = {
    ...prefs,
    id: DEFAULT_PREFERENCES_ID,
    updatedAt: new Date().toISOString(),
  };
  await db.candidatePreferences.put(record);
  await markAllEvaluationsStale(
    'Candidate preferences changed since last evaluation.',
    db,
  );
  emitDataChange('preferences');
  return record;
}

export async function clearCandidatePreferences(
  db: JobMatchDatabase = getDatabase(),
): Promise<void> {
  await ensureOpen(db);
  await db.candidatePreferences.delete(DEFAULT_PREFERENCES_ID);
  await markAllEvaluationsStale(
    'Candidate preferences cleared since last evaluation.',
    db,
  );
  emitDataChange('preferences');
}

/**
 * Persists job-search experience bands without invalidating scored evaluations.
 */
export async function saveSearchExperienceBands(
  bands: SearchExperienceBand[],
  db: JobMatchDatabase = getDatabase(),
): Promise<CandidatePreferencesRecord> {
  await ensureOpen(db);
  const existing =
    (await db.candidatePreferences.get(DEFAULT_PREFERENCES_ID)) ??
    createEmptyCandidatePreferences();
  const record: CandidatePreferencesRecord = {
    ...existing,
    id: DEFAULT_PREFERENCES_ID,
    searchExperienceBands: [...bands],
    updatedAt: new Date().toISOString(),
  };
  await db.candidatePreferences.put(record);
  emitDataChange('preferences');
  return record;
}
