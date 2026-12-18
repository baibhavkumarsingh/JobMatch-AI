import Dexie, { type DexieOptions, type EntityTable } from 'dexie';
import type { DiscoveredJobRecord } from '../core/crawler/types/job';
import type {
  CrawlRejectionRecord,
  CrawlTaskRecord,
  ScanSessionRecord,
} from '../core/crawler/types/scan';
import type { CandidatePreferencesRecord } from '../core/matching/types/matching';
import type {
  ApplicationRecord,
  SavedJobRecord,
  StoredJobEvaluationRecord,
} from '../core/results/types';
import type { ComponentHealth } from '../core/types/health';
import type {
  CandidateProfileRecord,
  ExtractionMetadata,
  ResumeDocumentMetadata,
  SkillEvidenceEntry,
  StagedUploadRecord,
} from '../core/types/resume';
import {
  DATABASE_NAME,
  DATABASE_VERSION,
  SCHEMA_V1_STORES,
  SCHEMA_V2_STORES,
  SCHEMA_V3_STORES,
  SCHEMA_V4_STORES,
  SCHEMA_V5_STORES,
  SCHEMA_V6_STORES,
  SCHEMA_V7_STORES,
  SCHEMA_V8_STORES,
  type SystemMetadataRecord,
} from './schema';

export class JobMatchDatabase extends Dexie {
  systemMetadata!: EntityTable<SystemMetadataRecord, 'key'>;
  candidateProfiles!: EntityTable<CandidateProfileRecord, 'id'>;
  resumeDocuments!: EntityTable<ResumeDocumentMetadata, 'id'>;
  skillEvidence!: EntityTable<SkillEvidenceEntry, 'id'>;
  extractionMetadata!: EntityTable<ExtractionMetadata, 'id'>;
  stagingUploads!: EntityTable<StagedUploadRecord, 'id'>;
  discoveredJobs!: EntityTable<DiscoveredJobRecord, 'id'>;
  scanSessions!: EntityTable<ScanSessionRecord, 'scanId'>;
  savedJobs!: EntityTable<SavedJobRecord, 'jobId'>;
  applicationRecords!: EntityTable<ApplicationRecord, 'jobId'>;
  candidatePreferences!: EntityTable<CandidatePreferencesRecord, 'id'>;
  jobEvaluations!: EntityTable<StoredJobEvaluationRecord, 'jobId'>;
  crawlQueue!: EntityTable<CrawlTaskRecord, 'taskId'>;
  rejectionRecords!: EntityTable<CrawlRejectionRecord, 'id'>;

  constructor(options?: DexieOptions, dbName: string = DATABASE_NAME) {
    super(dbName, options);

    this.version(1).stores(SCHEMA_V1_STORES);

    this.version(2)
      .stores(SCHEMA_V2_STORES)
      .upgrade(async (tx) => {
        const now = new Date().toISOString();
        await tx.table('systemMetadata').put({
          key: 'schema_v2_migrated_at',
          value: now,
          updatedAt: now,
          schemaVersion: 2,
        });
      });

    this.version(3)
      .stores(SCHEMA_V3_STORES)
      .upgrade(async (tx) => {
        const now = new Date().toISOString();
        await tx.table('systemMetadata').put({
          key: 'schema_v3_migrated_at',
          value: now,
          updatedAt: now,
          schemaVersion: 3,
        });
      });

    this.version(4)
      .stores(SCHEMA_V4_STORES)
      .upgrade(async (tx) => {
        const now = new Date().toISOString();
        await tx.table('systemMetadata').put({
          key: 'schema_v4_migrated_at',
          value: now,
          updatedAt: now,
          schemaVersion: 4,
        });
      });

    this.version(5)
      .stores(SCHEMA_V5_STORES)
      .upgrade(async (tx) => {
        const now = new Date().toISOString();
        await tx.table('systemMetadata').put({
          key: 'schema_v5_migrated_at',
          value: now,
          updatedAt: now,
          schemaVersion: 5,
        });
      });

    this.version(6)
      .stores(SCHEMA_V6_STORES)
      .upgrade(async (tx) => {
        const now = new Date().toISOString();
        await tx.table('systemMetadata').put({
          key: 'schema_v6_migrated_at',
          value: now,
          updatedAt: now,
          schemaVersion: 6,
        });
      });

    this.version(7)
      .stores(SCHEMA_V7_STORES)
      .upgrade(async (tx) => {
        const now = new Date().toISOString();
        await tx.table('systemMetadata').put({
          key: 'schema_v7_migrated_at',
          value: now,
          updatedAt: now,
          schemaVersion: 7,
        });
      });

    this.version(DATABASE_VERSION)
      .stores(SCHEMA_V8_STORES)
      .upgrade(async (tx) => {
        const now = new Date().toISOString();
        await tx.table('systemMetadata').put({
          key: 'schema_v8_migrated_at',
          value: now,
          updatedAt: now,
          schemaVersion: DATABASE_VERSION,
        });
      });
  }
}

let defaultDb: JobMatchDatabase | null = null;

export function getDatabase(): JobMatchDatabase {
  if (!defaultDb) {
    defaultDb = new JobMatchDatabase();
  }
  return defaultDb;
}

export interface DatabaseInitResult {
  health: ComponentHealth;
  databaseName: string;
  schemaVersion: number;
  metadataCount: number;
}

/**
 * Opens IndexedDB (running v1 -> v2 -> v3 migrations if needed), verifies schema readiness
 * with a transactional read/write probe, and returns a structured health report.
 */
export async function initializeDatabase(
  db: JobMatchDatabase = getDatabase(),
): Promise<DatabaseInitResult> {
  const startedAt = performance.now();
  const checkedAt = new Date().toISOString();

  try {
    if (!db.isOpen()) {
      await db.open();
    }

    const now = new Date().toISOString();

    await db.transaction('rw', db.systemMetadata, async () => {
      const existingInit = await db.systemMetadata.get('schema_initialized_at');
      if (!existingInit) {
        await db.systemMetadata.put({
          key: 'schema_initialized_at',
          value: now,
          updatedAt: now,
          schemaVersion: DATABASE_VERSION,
        });
      }

      await db.systemMetadata.put({
        key: 'last_health_probe_at',
        value: now,
        updatedAt: now,
        schemaVersion: DATABASE_VERSION,
      });
    });

    const probeRecord = await db.systemMetadata.get('last_health_probe_at');
    if (!probeRecord) {
      return {
        health: {
          ok: false,
          status: 'degraded',
          message: 'IndexedDB opened, but the health probe record could not be verified.',
          latencyMs: Math.round(performance.now() - startedAt),
          timestamp: checkedAt,
        },
        databaseName: db.name,
        schemaVersion: DATABASE_VERSION,
        metadataCount: 0,
      };
    }

    const metadataCount = await db.systemMetadata.count();
    const latencyMs = Math.round(performance.now() - startedAt);

    return {
      health: {
        ok: true,
        status: 'healthy',
        message: `IndexedDB ready (${db.name}, schema v${DATABASE_VERSION}).`,
        latencyMs,
        timestamp: checkedAt,
        details: {
          databaseName: db.name,
          schemaVersion: DATABASE_VERSION,
          metadataCount,
        },
      },
      databaseName: db.name,
      schemaVersion: DATABASE_VERSION,
      metadataCount,
    };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    return {
      health: {
        ok: false,
        status: 'unavailable',
        message: `IndexedDB initialization failed: ${errorMessage}`,
        latencyMs: Math.round(performance.now() - startedAt),
        timestamp: checkedAt,
      },
      databaseName: db.name,
      schemaVersion: DATABASE_VERSION,
      metadataCount: 0,
    };
  }
}

export async function readSystemMetadata(
  key: string,
  db: JobMatchDatabase = getDatabase(),
): Promise<SystemMetadataRecord | undefined> {
  if (!db.isOpen()) {
    await db.open();
  }
  return db.systemMetadata.get(key);
}
