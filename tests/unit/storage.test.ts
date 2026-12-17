import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import {
  initializeDatabase,
  JobMatchDatabase,
  readSystemMetadata,
} from '../../src/storage/database';
import {
  patchLifecycleState,
  probeExtensionStorage,
  readLifecycleState,
  type LocalStorageAdapter,
} from '../../src/storage/extension-state';
import { DATABASE_VERSION } from '../../src/storage/schema';

describe('Dexie IndexedDB storage & lifecycle state', () => {
  it('initializes JobMatchDatabase v1 and writes/reads metadata probes', async () => {
    const db = new JobMatchDatabase({ indexedDB, IDBKeyRange }, 'test-jobmatch-init-db');

    const firstInit = await initializeDatabase(db);
    expect(firstInit.health.ok).toBe(true);
    expect(firstInit.health.status).toBe('healthy');
    expect(firstInit.schemaVersion).toBe(DATABASE_VERSION);
    expect(firstInit.metadataCount).toBe(2);

    const initRecord = await readSystemMetadata('schema_initialized_at', db);
    expect(initRecord).toBeDefined();

    const secondInit = await initializeDatabase(db);
    expect(secondInit.health.ok).toBe(true);

    const initRecordAfter = await readSystemMetadata('schema_initialized_at', db);
    expect(initRecordAfter?.value).toBe(initRecord?.value);

    db.close();
  });

  it('handles IndexedDB initialization failure cleanly without throwing', async () => {
    const brokenDb = {
      name: 'broken-db',
      isOpen: () => false,
      open: async () => {
        throw new Error('QuotaExceededError: IndexedDB access denied');
      },
    } as unknown as JobMatchDatabase;

    const result = await initializeDatabase(brokenDb);
    expect(result.health.ok).toBe(false);
    expect(result.health.status).toBe('unavailable');
    expect(result.health.message).toContain('IndexedDB initialization failed');
  });

  it('persists lifecycle timestamps in extension storage adapter', async () => {
    const store = new Map<string, unknown>();
    const adapter: LocalStorageAdapter = {
      get: async (keys) => {
        const out: Record<string, unknown> = {};
        for (const k of keys) {
          out[k] = store.get(k);
        }
        return out;
      },
      set: async (items) => {
        for (const [k, v] of Object.entries(items)) {
          store.set(k, v);
        }
      },
    };

    await patchLifecycleState({ lastStartupAt: '2026-12-17T10:00:00.000Z' }, adapter);
    const probe = await probeExtensionStorage(adapter);
    expect(probe.ok).toBe(true);

    const finalState = await readLifecycleState(adapter);
    expect(finalState.lastStartupAt).toBe('2026-12-17T10:00:00.000Z');
    expect(finalState.lastHealthCheckAt).not.toBeNull();
  });
});
