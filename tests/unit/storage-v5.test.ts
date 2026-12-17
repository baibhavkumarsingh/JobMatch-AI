import Dexie from 'dexie';
import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import { normalizeDiscoveredJob } from '../../src/core/crawler/normalization/normalize-job';
import { JobMatchDatabase, readSystemMetadata } from '../../src/storage/database';
import {
  loadAllSavedJobs,
  saveJobBookmark,
  unsaveJobBookmark,
} from '../../src/storage/saved-jobs-repository';
import { loadJobsForScan, upsertDiscoveredJobsBatch } from '../../src/storage/scan-repository';
import { DATABASE_VERSION, SCHEMA_V4_STORES } from '../../src/storage/schema';

describe('Dexie v4 -> current Migration & Saved Jobs Bookmarks (Phase 6)', () => {
  const createdDbs: JobMatchDatabase[] = [];

  afterEach(async () => {
    for (const db of createdDbs.splice(0)) {
      db.close();
      await db.delete().catch(() => {});
    }
  });

  it('migrates cleanly from v4 without losing discovered jobs and keeps savedJobs duplicate-free', async () => {
    const dbName = `test-v5-migration-${Date.now()}`;

    const v4Db = new Dexie(dbName, { indexedDB, IDBKeyRange });
    v4Db.version(4).stores(SCHEMA_V4_STORES);
    await v4Db.open();
    await v4Db.table('systemMetadata').put({
      key: 'schema_initialized_at',
      value: '2026-12-17T08:00:00.000Z',
      updatedAt: '2026-12-17T08:00:00.000Z',
      schemaVersion: 4,
    });

    const job = normalizeDiscoveredJob({
      scanId: 'scan-pre-v5',
      companyName: 'CloudScale',
      title: 'Associate Backend Engineer',
      originalUrl: 'https://careers.cloudscale.example/jobs/101',
      location: 'Hyderabad, India',
      country: 'India',
      employmentType: 'full-time',
      department: 'Backend',
      descriptionHtmlOrText: '<p>Required: Python, SQL, FastAPI. 0-1 years experience.</p>',
      publishedAt: null,
      sourceAts: 'generic',
      sourceRecordId: 'CS-101',
      sourceMetadata: {},
      nowIso: '2026-12-17T09:00:00.000Z',
    });
    await upsertDiscoveredJobsBatch([job], v4Db as unknown as JobMatchDatabase);
    v4Db.close();

    const upgradedDb = new JobMatchDatabase({ indexedDB, IDBKeyRange }, dbName);
    createdDbs.push(upgradedDb);
    await upgradedDb.open();

    expect(upgradedDb.verno).toBe(DATABASE_VERSION);
    expect((await readSystemMetadata('schema_initialized_at', upgradedDb))?.value).toBe(
      '2026-12-17T08:00:00.000Z',
    );
    expect((await readSystemMetadata('schema_v5_migrated_at', upgradedDb))?.value).toBeTruthy();

    const preservedJobs = await loadJobsForScan('scan-pre-v5', upgradedDb);
    expect(preservedJobs).toHaveLength(1);

    await saveJobBookmark({ job }, upgradedDb);
    await saveJobBookmark({ job }, upgradedDb); // Duplicate save does not duplicate
    expect(await loadAllSavedJobs(upgradedDb)).toHaveLength(1);

    await unsaveJobBookmark(job.id, upgradedDb);
    expect(await loadAllSavedJobs(upgradedDb)).toHaveLength(0);
    // Unsaving never deletes discovered job
    expect(await loadJobsForScan('scan-pre-v5', upgradedDb)).toHaveLength(1);
  });
});
