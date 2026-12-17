import Dexie from 'dexie';
import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { extractCandidateProfileAndLedger } from '../../src/core/resume/profile-extractor';
import type { ParsedDocument } from '../../src/core/types/resume';
import { JobMatchDatabase, readSystemMetadata } from '../../src/storage/database';
import { loadSavedProfileBundle, saveParsedProfileBundle } from '../../src/storage/resume-repository';
import {
  listRecentScans,
  loadJobsForScan,
  saveScanSession,
  upsertDiscoveredJobsBatch,
} from '../../src/storage/scan-repository';
import { DATABASE_VERSION, SCHEMA_V2_STORES } from '../../src/storage/schema';
import { detectAtsPortal } from '../../src/core/crawler/detection/ats-detector';
import { normalizeDiscoveredJob } from '../../src/core/crawler/normalization/normalize-job';
import { DEFAULT_SCAN_FILTERS } from '../../src/core/crawler/types/scan';

describe('Dexie v2 -> v3 migration and Job/Scan Repository', () => {
  it('migrates an existing v2 database to v3 without losing Phase 1 metadata or Phase 2 profiles', async () => {
    const dbName = `test-v3-migration-${Date.now()}`;

    // 1. Seed a genuine v2 database with Phase 1 + Phase 2 records
    const v2Db = new Dexie(dbName, { indexedDB, IDBKeyRange });
    v2Db.version(2).stores(SCHEMA_V2_STORES);
    await v2Db.open();
    await v2Db.table('systemMetadata').put({
      key: 'schema_initialized_at',
      value: '2026-12-17T08:00:00.000Z',
      updatedAt: '2026-12-17T08:00:00.000Z',
      schemaVersion: 2,
    });

    const parsedDoc: ParsedDocument = {
      fileType: 'pdf',
      parserEngine: 'pdfjs-dist',
      pageCount: 1,
      extractedCharCount: 200,
      isLikelyScanned: false,
      warnings: [],
      lines: [
        { text: 'Ananya Verma', pageNumber: 1, location: 'PDF · Page 1' },
        { text: 'Skills', pageNumber: 1, location: 'PDF · Page 1' },
        { text: 'Python, SQL', pageNumber: 1, location: 'PDF · Page 1' },
      ],
    };
    const payload = extractCandidateProfileAndLedger(parsedDoc);
    await saveParsedProfileBundle(payload, v2Db as unknown as JobMatchDatabase);
    v2Db.close();

    // 2. Reopen as v3
    const v3Db = new JobMatchDatabase({ indexedDB, IDBKeyRange }, dbName);
    await v3Db.open();

    expect(v3Db.verno).toBe(DATABASE_VERSION);
    expect((await readSystemMetadata('schema_initialized_at', v3Db))?.value).toBe(
      '2026-12-17T08:00:00.000Z',
    );
    expect(await readSystemMetadata('schema_v3_migrated_at', v3Db)).toBeDefined();
    expect((await loadSavedProfileBundle(v3Db))?.profile.fields.name.value).toBe('Ananya Verma');

    // 3. Batch upsert + preserve firstDiscoveredAt across rescans + scan history
    const detection = detectAtsPortal({ url: 'https://boards.greenhouse.io/vaulttec' });
    await saveScanSession(
      {
        scanId: 'scan-hist-1',
        portalOrigin: 'https://boards.greenhouse.io',
        portalUrl: 'https://boards.greenhouse.io/vaulttec',
        atsDetection: detection,
        filters: DEFAULT_SCAN_FILTERS,
        startedAt: '2026-12-17T10:00:00.000Z',
        finishedAt: '2026-12-17T10:00:05.000Z',
        updatedAt: '2026-12-17T10:00:05.000Z',
        state: 'completed',
        statusMessage: 'Completed',
        jobsDiscovered: 1,
        jobsRetained: 1,
        duplicateCount: 0,
        failedRequestCount: 0,
        sourcesAttempted: ['Greenhouse'],
        sourcesCompleted: ['Greenhouse'],
        robotsStatus: 'allowed',
        stopReason: null,
        completenessStatus: 'complete',
        cursorState: { nextOffset: 1, pageIndex: 1, knownTotal: 1 },
      },
      v3Db,
    );

    const jobFirst = normalizeDiscoveredJob({
      scanId: 'scan-hist-1',
      companyName: 'vaulttec',
      title: 'Backend Engineer',
      originalUrl: 'https://boards.greenhouse.io/vaulttec/jobs/1',
      location: 'Remote',
      employmentType: 'Full-time',
      department: 'Eng',
      descriptionHtmlOrText: 'Python',
      publishedAt: null,
      sourceAts: 'greenhouse',
      sourceRecordId: '1',
      sourceMetadata: {},
      nowIso: '2026-12-17T10:00:01.000Z',
    });

    await upsertDiscoveredJobsBatch([jobFirst], v3Db);

    // Rescan upsert -> firstDiscoveredAt must stay 10:00:01, lastSeenAt updates
    await upsertDiscoveredJobsBatch(
      [{ ...jobFirst, lastSeenAt: '2026-12-17T12:00:00.000Z', firstDiscoveredAt: '2026-12-17T12:00:00.000Z' }],
      v3Db,
    );

    const storedJobs = await loadJobsForScan('scan-hist-1', v3Db);
    expect(storedJobs).toHaveLength(1);
    expect(storedJobs[0]?.firstDiscoveredAt).toBe('2026-12-17T10:00:01.000Z');
    expect(storedJobs[0]?.lastSeenAt).toBe('2026-12-17T12:00:00.000Z');
    expect(await listRecentScans(10, v3Db)).toHaveLength(1);

    v3Db.close();
  });
});
