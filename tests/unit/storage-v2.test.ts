import Dexie from 'dexie';
import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { extractCandidateProfileAndLedger } from '../../src/core/resume/profile-extractor';
import type { ParsedDocument } from '../../src/core/types/resume';
import { JobMatchDatabase, readSystemMetadata } from '../../src/storage/database';
import {
  deleteSavedProfileBundle,
  loadSavedProfileBundle,
  saveParsedProfileBundle,
  updateSavedProfileBundle,
} from '../../src/storage/resume-repository';
import { DATABASE_VERSION, SCHEMA_V1_STORES } from '../../src/storage/schema';

describe('Dexie v1 -> v2 migration and Resume Repository', () => {
  it('migrates an existing v1 database to v2 while preserving Phase 1 systemMetadata', async () => {
    const dbName = `test-migration-${Date.now()}`;

    // 1. Seed a genuine Phase 1 (v1) database
    const v1Db = new Dexie(dbName, { indexedDB, IDBKeyRange });
    v1Db.version(1).stores(SCHEMA_V1_STORES);
    await v1Db.open();
    await v1Db.table('systemMetadata').put({
      key: 'schema_initialized_at',
      value: '2026-12-17T08:00:00.000Z',
      updatedAt: '2026-12-17T08:00:00.000Z',
      schemaVersion: 1,
    });
    v1Db.close();

    // 2. Open with Phase 2 JobMatchDatabase (v2)
    const v2Db = new JobMatchDatabase({ indexedDB, IDBKeyRange }, dbName);
    await v2Db.open();

    expect(v2Db.verno).toBe(DATABASE_VERSION);

    const preserved = await readSystemMetadata('schema_initialized_at', v2Db);
    expect(preserved?.value).toBe('2026-12-17T08:00:00.000Z');

    const migrationMarker = await readSystemMetadata('schema_v2_migrated_at', v2Db);
    expect(migrationMarker).toBeDefined();
    expect(migrationMarker?.schemaVersion).toBe(2);

    v2Db.close();
  });

  it('saves, loads, edits, and deletes resume profile without touching systemMetadata', async () => {
    const db = new JobMatchDatabase({ indexedDB, IDBKeyRange }, `test-repo-${Date.now()}`);
    await db.open();
    await db.systemMetadata.put({
      key: 'schema_initialized_at',
      value: '2026-12-17T09:00:00.000Z',
      updatedAt: '2026-12-17T09:00:00.000Z',
      schemaVersion: 2,
    });

    const parsedDoc: ParsedDocument = {
      fileType: 'docx',
      parserEngine: 'mammoth',
      pageCount: 1,
      extractedCharCount: 250,
      isLikelyScanned: false,
      warnings: [],
      lines: [
        { text: 'Kiran Patel', pageNumber: null, location: 'DOCX · Heading (H1)' },
        { text: 'Education', pageNumber: null, location: 'DOCX · Heading (H2)' },
        { text: 'B.Tech CSE, IIT Madras 2026 CGPA: 9.1/10', pageNumber: null, location: 'DOCX · Paragraph' },
        { text: 'Skills', pageNumber: null, location: 'DOCX · Heading (H2)' },
        { text: 'Docker, Python', pageNumber: null, location: 'DOCX · Paragraph' },
      ],
    };

    const payload = extractCandidateProfileAndLedger(parsedDoc);
    payload.documentMeta.fileName = 'kiran_resume.docx';
    payload.documentMeta.fileSizeBytes = 12345;

    const saved = await saveParsedProfileBundle(payload, db);
    expect(saved.document.fileName).toBe('kiran_resume.docx');
    expect(saved.skillEvidence.length).toBeGreaterThanOrEqual(2);

    const reloaded = await loadSavedProfileBundle(db);
    expect(reloaded?.profile.fields.name.value).toBe('Kiran Patel');

    // Edit profile and reclassify a skill
    const editedFields = {
      ...reloaded!.profile.fields,
      country: {
        status: 'found' as const,
        value: 'India',
        provenance: {
          excerpt: 'Added manually',
          pageNumber: null,
          location: 'Manual Edit',
          confidence: 'high' as const,
          reviewStatus: 'user_edited' as const,
        },
      },
    };
    const editedEvidence = reloaded!.skillEvidence.map((s) =>
      s.normalizedSkill === 'Docker'
        ? { ...s, category: 'projectDemonstrated' as const, verificationStatus: 'user_reclassified' as const }
        : s,
    );

    await updateSavedProfileBundle({ fields: editedFields, skillEvidence: editedEvidence }, db);
    const afterEdit = await loadSavedProfileBundle(db);
    expect(afterEdit?.profile.fields.country.value).toBe('India');
    expect(
      afterEdit?.skillEvidence.find((s) => s.normalizedSkill === 'Docker')?.verificationStatus,
    ).toBe('user_reclassified');

    // Delete stored profile -> Phase 1 systemMetadata must survive
    await deleteSavedProfileBundle(db);
    expect(await loadSavedProfileBundle(db)).toBeNull();
    expect(await db.skillEvidence.count()).toBe(0);
    expect(await db.resumeDocuments.count()).toBe(0);

    const phase1Meta = await readSystemMetadata('schema_initialized_at', db);
    expect(phase1Meta?.value).toBe('2026-12-17T09:00:00.000Z');

    db.close();
  });
});
