import Dexie from 'dexie';
import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import { normalizeDiscoveredJob } from '../../src/core/crawler/normalization/normalize-job';
import { DEFAULT_SCAN_FILTERS } from '../../src/core/crawler/types/scan';
import { APPLICATION_STATUSES } from '../../src/core/results/types';
import {
  deleteApplicationRecord,
  getApplicationRecordById,
  loadAllApplicationRecords,
  upsertApplicationRecord,
} from '../../src/storage/applications-repository';
import { JobMatchDatabase, readSystemMetadata } from '../../src/storage/database';
import {
  loadAllSavedJobs,
  saveJobBookmark,
  unsaveJobBookmark,
} from '../../src/storage/saved-jobs-repository';
import {
  deleteScanSessionRecord,
  listRecentScans,
  loadJobsForScan,
  saveScanSession,
  upsertDiscoveredJobsBatch,
} from '../../src/storage/scan-repository';
import { DATABASE_VERSION, SCHEMA_V5_STORES } from '../../src/storage/schema';

describe('Phase 6.1 Dexie v5 -> v6 Migration, 8-Status Lifecycle, Saved Integrity & Isolation', () => {
  const createdDbs: JobMatchDatabase[] = [];

  afterEach(async () => {
    for (const db of createdDbs.splice(0)) {
      db.close();
      await db.delete().catch(() => {});
    }
  });

  function makeJob(id: string, url: string, scanId: string) {
    const rec = normalizeDiscoveredJob({
      scanId,
      companyName: 'Vortex Systems',
      title: `Software Engineer ${id}`,
      originalUrl: url,
      location: 'Remote',
      country: 'India',
      workArrangement: 'remote',
      employmentType: 'full-time',
      department: 'Core',
      descriptionHtmlOrText: '<p>Python, SQL, FastAPI, PostgreSQL. 0-1 years experience.</p>',
      publishedAt: null,
      sourceAts: 'greenhouse',
      sourceRecordId: id,
      sourceMetadata: {},
      nowIso: '2026-12-17T10:00:00.000Z',
    });
    return { ...rec, id };
  }

  it('migrates populated v5 DB to v6 without silently converting existing savedJobs records', async () => {
    const dbName = `test-v6-migration-${Date.now()}`;
    const v5Db = new Dexie(dbName, { indexedDB, IDBKeyRange });
    v5Db.version(5).stores(SCHEMA_V5_STORES);
    await v5Db.open();

    // Seed v5 savedJobs record containing legacy v5 fields
    await v5Db.table('savedJobs').put({
      jobId: 'legacy-job-1',
      canonicalUrl: 'https://careers.vortex.example/jobs/legacy-1',
      originalUrl: 'https://careers.vortex.example/jobs/legacy-1',
      scanId: 'scan-v5-1',
      title: 'Legacy Saved Role',
      companyName: 'Vortex Systems',
      location: 'Bengaluru',
      country: 'India',
      workArrangement: 'hybrid',
      employmentType: 'full-time',
      sourceAts: 'greenhouse',
      applicationStatus: 'interviewing',
      notes: 'Legacy v5 note preserved intact',
      savedAt: '2026-12-16T10:00:00.000Z',
      appliedAt: '2026-12-16T11:00:00.000Z',
      updatedAt: '2026-12-16T12:00:00.000Z',
      snapshotMatchScore: 84,
      snapshotEligibilityStatus: 'Eligible',
      snapshotCategory: 'Strong Match',
    });
    v5Db.close();

    const v6Db = new JobMatchDatabase({ indexedDB, IDBKeyRange }, dbName);
    createdDbs.push(v6Db);
    await v6Db.open();

    expect(v6Db.verno).toBe(DATABASE_VERSION);
    expect(DATABASE_VERSION).toBe(8);
    expect((await readSystemMetadata('schema_v6_migrated_at', v6Db))?.value).toBeTruthy();
    expect((await readSystemMetadata('schema_v7_migrated_at', v6Db))?.value).toBeTruthy();

    // Verify existing v5 record was NOT mutated or silently moved/converted
    const saved = await loadAllSavedJobs(v6Db);
    expect(saved).toHaveLength(1);
    expect(saved[0]!.applicationStatus).toBe('interviewing');
    expect(saved[0]!.notes).toBe('Legacy v5 note preserved intact');
    expect(await loadAllApplicationRecords(v6Db)).toHaveLength(0);
  });

  it('tracks all 8 application statuses, transition history, dates, notes, and URLs cleanly', async () => {
    const db = new JobMatchDatabase({ indexedDB, IDBKeyRange }, `app-8stat-${Date.now()}`);
    createdDbs.push(db);
    await db.open();

    const job = makeJob('job-8stat', 'https://careers.vortex.example/jobs/8stat', 'scan-1');

    for (const status of APPLICATION_STATUSES) {
      await upsertApplicationRecord(
        {
          job,
          status,
          appliedAt: status === 'applied' ? '2026-12-17' : undefined,
          nextActionDate: status === 'interview' ? '2026-12-22' : undefined,
          externalApplicationUrl: 'https://portal.vortex.example/app/999',
          notes: `Stage is ${status}`,
        },
        db,
      );
    }

    const tracked = await getApplicationRecordById(job.id, db);
    expect(tracked).toBeDefined();
    expect(tracked!.status).toBe('withdrawn');
    expect(tracked!.statusHistory).toHaveLength(8);
    expect(tracked!.statusHistory[0]!.previousStatus).toBeNull();
    expect(tracked!.statusHistory[0]!.newStatus).toBe('not_applied');
    expect(tracked!.statusHistory[2]!.previousStatus).toBe('preparing');
    expect(tracked!.statusHistory[2]!.newStatus).toBe('applied');
    expect(tracked!.appliedAt).toBe('2026-12-17');
    expect(tracked!.nextActionDate).toBe('2026-12-22');
    expect(tracked!.externalApplicationUrl).toBe('https://portal.vortex.example/app/999');
    expect(tracked!.notes).toBe('Stage is withdrawn');
    expect(tracked!.manualTrackingDisclaimer).toContain('never submits');

    await deleteApplicationRecord(job.id, db);
    expect(await loadAllApplicationRecords(db)).toHaveLength(0);
  });

  it('proves saved jobs & application tracking survive rescans, disappearing jobs, and scan-history deletion', async () => {
    const db = new JobMatchDatabase({ indexedDB, IDBKeyRange }, `integrity-${Date.now()}`);
    createdDbs.push(db);
    await db.open();

    const now = '2026-12-17T10:00:00.000Z';
    await saveScanSession(
      {
        scanId: 'scan-1',
        portalOrigin: 'https://careers.vortex.example',
        portalUrl: 'https://careers.vortex.example/jobs',
        atsDetection: {
          platform: 'greenhouse',
          confidence: 'high',
          status: 'detected',
          evidence: [],
          boardToken: 'vortex',
          adapterAvailable: true,
          requiredOrigins: ['https://careers.vortex.example'],
        },
        filters: DEFAULT_SCAN_FILTERS,
        startedAt: now,
        finishedAt: now,
        updatedAt: now,
        state: 'completed',
        statusMessage: 'Completed',
        jobsDiscovered: 2,
        jobsRetained: 2,
        duplicateCount: 0,
        failedRequestCount: 0,
        sourcesAttempted: ['Greenhouse'],
        sourcesCompleted: ['Greenhouse'],
        robotsStatus: 'allowed',
        stopReason: null,
        completenessStatus: 'complete',
        cursorState: { nextOffset: 0, pageIndex: 0, knownTotal: 2 },
      },
      db,
    );

    const jobA = makeJob('job-A', 'https://careers.vortex.example/jobs/a', 'scan-1');
    const jobB = makeJob('job-B', 'https://careers.vortex.example/jobs/b', 'scan-1');
    await upsertDiscoveredJobsBatch([jobA, jobB], db);

    // Save jobA & track jobA
    await saveJobBookmark({ job: jobA }, db);
    await saveJobBookmark({ job: { ...jobA, scanId: 'scan-2' } }, db); // Duplicate URL save
    await upsertApplicationRecord({ job: jobA, status: 'applied', notes: 'Submitted manually' }, db);

    expect(await loadAllSavedJobs(db)).toHaveLength(1);

    // Simulate jobA disappearing from later discoveredJobs scan-2 (only jobB remains in scan-2)
    await db.discoveredJobs.delete(jobA.id);
    await upsertDiscoveredJobsBatch([{ ...jobB, scanId: 'scan-2' }], db);

    expect(await loadAllSavedJobs(db)).toHaveLength(1);
    expect((await getApplicationRecordById(jobA.id, db))?.status).toBe('applied');

    // Removing scan-1 history record must NOT delete discovered jobs, saved jobs, or application tracking
    await deleteScanSessionRecord('scan-1', db);
    expect(await listRecentScans(10, db)).toHaveLength(0);
    expect(await loadJobsForScan('scan-2', db)).toHaveLength(1);
    expect(await loadAllSavedJobs(db)).toHaveLength(1);
    expect((await getApplicationRecordById(jobA.id, db))?.notes).toBe('Submitted manually');

    // Unsaving jobA bookmark must NOT delete jobB or jobA's application tracking!
    await unsaveJobBookmark(jobA.id, db);
    expect(await loadAllSavedJobs(db)).toHaveLength(0);
    expect((await getApplicationRecordById(jobA.id, db))?.status).toBe('applied');
    expect(await loadJobsForScan('scan-2', db)).toHaveLength(1);
  });
});
