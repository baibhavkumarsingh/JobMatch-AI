import Dexie from 'dexie';
import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import { normalizeDiscoveredJob } from '../../src/core/crawler/normalization/normalize-job';
import { evaluateAndRankDiscoveredJobs } from '../../src/core/matching/job-evaluation-service';
import { upsertApplicationRecord } from '../../src/storage/applications-repository';
import { JobMatchDatabase, readSystemMetadata } from '../../src/storage/database';
import {
  computePreferencesRevision,
  computeProfileRevision,
  loadAllStoredEvaluations,
  markAllEvaluationsStale,
  recalculateStoredEvaluationsLocally,
  saveEvaluationsBatch,
} from '../../src/storage/evaluations-repository';
import {
  clearCandidatePreferences,
  loadCandidatePreferences,
  saveCandidatePreferences,
} from '../../src/storage/preferences-repository';
import {
  loadAllSavedJobs,
  saveJobBookmark,
} from '../../src/storage/saved-jobs-repository';
import { upsertDiscoveredJobsBatch } from '../../src/storage/scan-repository';
import { DATABASE_VERSION, SCHEMA_V6_STORES } from '../../src/storage/schema';
import { buildJuniorCandidateBundle } from '../fixtures/matching-fixtures';

describe('Phase 7 Dexie v6 -> v7 Migration, Preferences & Stale Evaluation Freshness', () => {
  const createdDbs: JobMatchDatabase[] = [];

  afterEach(async () => {
    for (const db of createdDbs.splice(0)) {
      db.close();
      await db.delete().catch(() => {});
    }
  });

  it('migrates cleanly from v6 to v7, persists candidate preferences, and detects/recalculates stale evaluations without touching bookmarks or applications', async () => {
    const dbName = `test-v7-migration-${Date.now()}`;
    const v6Db = new Dexie(dbName, { indexedDB, IDBKeyRange });
    v6Db.version(6).stores(SCHEMA_V6_STORES);
    await v6Db.open();

    const job1 = normalizeDiscoveredJob({
      scanId: 'scan-v6-1',
      companyName: 'DataPulse',
      title: 'Junior Python Engineer',
      originalUrl: 'https://datapulse.example/jobs/1',
      location: 'Bengaluru, India',
      country: 'India',
      workArrangement: 'remote',
      employmentType: 'full-time',
      department: 'Backend',
      descriptionHtmlOrText:
        '<h2>Requirements</h2><p>Required: Python, SQL. 0-1 years experience.</p><h2>Preferred</h2><p>FastAPI</p>',
      publishedAt: null,
      sourceAts: 'greenhouse',
      sourceRecordId: 'DP-1',
      sourceMetadata: { discovery: 'unit_seed' },
      nowIso: '2026-12-17T08:00:00.000Z',
    });
    const job2 = normalizeDiscoveredJob({
      scanId: 'scan-v6-1',
      companyName: 'DataPulse',
      title: 'Senior Architect',
      originalUrl: 'https://datapulse.example/jobs/2',
      location: 'Berlin, Germany',
      country: 'Germany',
      workArrangement: 'onsite',
      employmentType: 'full-time',
      department: 'Platform',
      descriptionHtmlOrText:
        '<h2>Requirements</h2><p>Required: Kubernetes, Rust. 6+ years experience.</p>',
      publishedAt: null,
      sourceAts: 'greenhouse',
      sourceRecordId: 'DP-2',
      sourceMetadata: { discovery: 'unit_seed' },
      nowIso: '2026-12-17T08:00:00.000Z',
    });
    await upsertDiscoveredJobsBatch([job1, job2], v6Db as unknown as JobMatchDatabase);
    await saveJobBookmark({ job: job1 }, v6Db as unknown as JobMatchDatabase);
    await upsertApplicationRecord(
      { job: job1, status: 'applied', notes: 'Preserve across recalculation' },
      v6Db as unknown as JobMatchDatabase,
    );
    v6Db.close();

    const v7Db = new JobMatchDatabase({ indexedDB, IDBKeyRange }, dbName);
    createdDbs.push(v7Db);
    await v7Db.open();

    expect(v7Db.verno).toBe(DATABASE_VERSION);
    expect(DATABASE_VERSION).toBe(8);
    expect((await readSystemMetadata('schema_v7_migrated_at', v7Db))?.value).toBeTruthy();

    // Save preferences & verify persistence
    const savedPrefs = await saveCandidatePreferences(
      {
        preferredCountries: ['India'],
        preferredCitiesOrRegions: ['Bengaluru'],
        workArrangements: ['remote'],
        employmentTypes: ['full-time'],
        preferredDepartmentsOrCategories: ['Backend'],
        preferredSkills: ['Python', 'FastAPI'],
        avoidedSkills: ['Kubernetes'],
        preferredExperienceMinYears: 0,
        preferredExperienceMaxYears: 2,
        minimumCompensation: null,
        compensationCurrency: null,
      },
      v7Db,
    );
    expect((await loadCandidatePreferences(v7Db))?.preferredCountries).toEqual(['India']);

    const profileV1 = buildJuniorCandidateBundle();
    const revV1 = computeProfileRevision(profileV1);
    const prefsRev = computePreferencesRevision(savedPrefs);

    // Run initial Phase 3 recalculation & verify persisted records
    const firstRecalc = await recalculateStoredEvaluationsLocally(
      {
        jobs: [job1, job2],
        profile: profileV1,
        preferences: savedPrefs,
      },
      v7Db,
    );
    expect(firstRecalc.recalculatedCount).toBe(2);
    expect(firstRecalc.preservedCurrentCount).toBe(0);

    // Running again when profile & preferences haven't changed skips unnecessary recalculation
    const secondRun = await recalculateStoredEvaluationsLocally(
      {
        jobs: [job1, job2],
        profile: profileV1,
        preferences: savedPrefs,
      },
      v7Db,
    );
    expect(secondRun.recalculatedCount).toBe(0);
    expect(secondRun.preservedCurrentCount).toBe(2);

    // Update candidate profile revision (e.g., adding 24 months experience) -> marks evaluations stale
    const profileV2 = buildJuniorCandidateBundle();
    profileV2.profile.updatedAt = '2026-12-18T00:00:00.000Z';
    profileV2.profile.fields.totalProfessionalExperience.value = {
      months: 24,
      formatted: '2 years',
      excludesInternships: true,
    };
    const revV2 = computeProfileRevision(profileV2);
    expect(revV2).not.toBe(revV1);

    const staleUpdated = await markAllEvaluationsStale('Profile updated to v2', v7Db);
    expect(staleUpdated).toBe(2);

    const storedAfterStale = await loadAllStoredEvaluations(v7Db);
    expect(storedAfterStale.every((e) => e.stale)).toBe(true);

    // evaluateAndRankDiscoveredJobs refuses to hide stale state
    const viewedWhileStale = evaluateAndRankDiscoveredJobs(
      [job1, job2],
      profileV2,
      await loadAllSavedJobs(v7Db),
      [],
      savedPrefs,
      storedAfterStale,
      { profileRevision: revV2, preferencesRevision: prefsRev },
    );
    expect(viewedWhileStale.every((i) => i.isStale)).toBe(true);

    // Local recalculation updates to revV2 & preserves bookmarks, applications & original discovery metadata!
    const thirdRecalc = await recalculateStoredEvaluationsLocally(
      {
        jobs: [job1, job2],
        profile: profileV2,
        preferences: savedPrefs,
      },
      v7Db,
    );
    expect(thirdRecalc.recalculatedCount).toBe(2);

    const refreshed = await loadAllStoredEvaluations(v7Db);
    expect(refreshed.every((e) => !e.stale && e.profileRevision === revV2)).toBe(true);

    // Confirm bookmarks, application tracking, and original discovery metadata remain untouched
    expect(await loadAllSavedJobs(v7Db)).toHaveLength(1);
    const appRec = await v7Db.applicationRecords.get(job1.id);
    expect(appRec?.notes).toBe('Preserve across recalculation');
    const dbJob = await v7Db.discoveredJobs.get(job1.id);
    expect(dbJob?.firstDiscoveredAt).toBe('2026-12-17T08:00:00.000Z');
    expect(dbJob?.sourceMetadata).toEqual({ discovery: 'unit_seed' });

    await saveEvaluationsBatch(refreshed, v7Db);
    await clearCandidatePreferences(v7Db);
    expect(await loadCandidatePreferences(v7Db)).toBeNull();
  });
});
