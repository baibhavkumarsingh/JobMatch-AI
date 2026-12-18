import Dexie from 'dexie';
import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { afterEach, describe, expect, it } from 'vitest';
import { ScanOrchestrator } from '../../src/core/background/scan-orchestrator';
import { runGenericPortalScan, type TabDomBridge } from '../../src/core/crawler/generic/generic-discovery';
import { normalizeDiscoveredJob } from '../../src/core/crawler/normalization/normalize-job';
import { DEFAULT_SCAN_FILTERS, type ScanSessionRecord } from '../../src/core/crawler/types/scan';
import {
  JobMatchDatabase,
  readSystemMetadata,
} from '../../src/storage/database';
import {
  loadJobsForScan,
  loadScanSession,
  saveScanSession,
  upsertDiscoveredJobsBatch,
} from '../../src/storage/scan-repository';
import { DATABASE_VERSION, SCHEMA_V3_STORES } from '../../src/storage/schema';

describe('Phase 5 Generic Scan Lifecycle, Storage Migration v4 & Security', () => {
  const createdDbs: JobMatchDatabase[] = [];

  afterEach(async () => {
    for (const db of createdDbs.splice(0)) {
      db.close();
      await db.delete().catch(() => {});
    }
  });

  it('migrates cleanly from v3 to Dexie v4 and never overwrites a complete description with an empty/partial one', async () => {
    const dbName = `test-v4-migration-${Date.now()}`;

    const v3Db = new Dexie(dbName, { indexedDB, IDBKeyRange });
    v3Db.version(3).stores(SCHEMA_V3_STORES);
    await v3Db.open();
    await v3Db.table('systemMetadata').put({
      key: 'schema_initialized_at',
      value: '2026-12-17T08:00:00.000Z',
      updatedAt: '2026-12-17T08:00:00.000Z',
      schemaVersion: 3,
    });
    v3Db.close();

    const db = new JobMatchDatabase({ indexedDB, IDBKeyRange }, dbName);
    createdDbs.push(db);
    await db.open();
    expect(db.verno).toBe(DATABASE_VERSION);
    expect(DATABASE_VERSION).toBe(8);
    expect((await readSystemMetadata('schema_initialized_at', db))?.value).toBe(
      '2026-12-17T08:00:00.000Z',
    );
    expect((await readSystemMetadata('schema_v4_migrated_at', db))?.value).toBeTruthy();

    const completeJob = normalizeDiscoveredJob({
      scanId: 'scan-v4-1',
      companyName: 'Acme',
      title: 'Backend Engineer',
      originalUrl: 'https://careers.example.com/jobs/101?utm_source=web',
      location: 'Bengaluru, India',
      department: 'Engineering',
      descriptionHtmlOrText:
        'Full detailed description covering Python, SQL, FastAPI, PostgreSQL and composite index tuning for high-throughput analytics pipelines.',
      publishedAt: null,
      sourceAts: 'generic',
      sourceRecordId: null,
      sourceMetadata: {},
      nowIso: '2026-12-01T00:00:00.000Z',
    });
    expect(completeJob.completenessStatus).toBe('complete');

    await upsertDiscoveredJobsBatch([completeJob], db);

    const emptyStub = normalizeDiscoveredJob({
      scanId: 'scan-v4-1',
      companyName: 'Acme',
      title: 'Job Opening (From Sitemap)',
      originalUrl: 'https://careers.example.com/jobs/101',
      location: null,
      department: null,
      descriptionHtmlOrText: null,
      publishedAt: null,
      sourceAts: 'generic',
      sourceRecordId: null,
      sourceMetadata: {},
      nowIso: '2026-12-02T00:00:00.000Z',
    });

    await upsertDiscoveredJobsBatch([{ ...emptyStub, id: 'different-stub-id' }], db);

    const saved = await loadJobsForScan('scan-v4-1', db);
    expect(saved).toHaveLength(1);
    expect(saved[0]!.completenessStatus).toBe('complete');
    expect(saved[0]!.description).toContain('composite index tuning');
    expect(saved[0]!.firstDiscoveredAt).toBe('2026-12-01T00:00:00.000Z');
  });

  it('requires host permission before fetching generic portal and never leaks resume data in requests', async () => {
    const requestedUrls: Array<{ url: string; headers?: HeadersInit; body?: unknown }> = [];
    const portalOrigin = 'https://careers.example.com';

    const mockFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push({ url, headers: init?.headers, body: init?.body });
      if (url.endsWith('/robots.txt')) {
        return new Response('User-agent: *\nAllow: /', { status: 200 });
      }
      if (url.endsWith('/jobs/backend-1')) {
        return new Response(
          `<html><body>
             <h1>Software Engineer</h1>
             <h2>Required</h2>
             <p>Python and SQL experience with PostgreSQL databases. Fresher welcome.</p>
           </body></html>`,
          { status: 200, headers: { 'content-type': 'text/html' } },
        );
      }
      return new Response('', { status: 404 });
    };

    const tabDomBridge: TabDomBridge = {
      extractCurrentPage: async () => ({
        snapshot: {
          pageUrl: `${portalOrigin}/careers`,
          canonicalPageUrl: `${portalOrigin}/careers`,
          pageTitle: 'Careers',
          jsonLdScripts: [],
          candidates: [
            {
              url: `${portalOrigin}/jobs/backend-1`,
              canonicalUrl: `${portalOrigin}/jobs/backend-1`,
              title: 'Software Engineer',
              locationHint: 'Remote',
              confidence: 0.9,
              evidence: ['Matched /jobs/ link in list'],
            },
          ],
          lowConfidenceCount: 0,
          blockedByWall: null,
        },
        pagination: {
          kind: 'none',
          label: null,
          nextPageUrl: null,
          confidence: 0,
          evidence: [],
        },
      }),
      advancePagination: async () => {
        throw new Error('Should not advance when kind is none');
      },
    };

    const orchestrator = new ScanOrchestrator({
      fetchFn: mockFetch,
      tabDomBridge,
      loadCandidateProfile: async () => null,
    });

    const permRes = await orchestrator.startScan({
      portalUrl: `${portalOrigin}/careers`,
      filters: DEFAULT_SCAN_FILTERS,
      hasPermission: false,
      allowGeneric: true,
    });
    expect(permRes.ok).toBe(true);
    if (permRes.ok) {
      expect(permRes.session.state).toBe('permission_required');
    }
    expect(requestedUrls).toHaveLength(0);

    const scanRes = await orchestrator.startScan({
      portalUrl: `${portalOrigin}/careers`,
      filters: DEFAULT_SCAN_FILTERS,
      hasPermission: true,
      allowGeneric: true,
    });
    expect(scanRes.ok).toBe(true);
    if (scanRes.ok) {
      expect(scanRes.session.state).toBe('completed');
      expect(scanRes.session.descriptionsExtracted).toBe(1);
    }

    for (const req of requestedUrls) {
      expect(req.body).toBeUndefined();
      expect(JSON.stringify(req)).not.toContain('Ananya');
    }
  });

  it('honestly marks incomplete when listing URLs exist but zero descriptions could be extracted', async () => {
    const db = new JobMatchDatabase({ indexedDB, IDBKeyRange }, `pause-generic-${Date.now()}`);
    createdDbs.push(db);
    await db.open();
    const origin = 'https://careers.example.org';

    const initial: ScanSessionRecord = {
      scanId: 'scan-generic-incomplete-1',
      portalOrigin: origin,
      portalUrl: `${origin}/jobs`,
      atsDetection: {
        platform: 'unknown',
        confidence: 'none',
        status: 'unsupported',
        evidence: ['Generic portal'],
        boardToken: null,
        adapterAvailable: false,
        requiredOrigins: [origin],
      },
      filters: DEFAULT_SCAN_FILTERS,
      startedAt: '2026-12-01T00:00:00.000Z',
      finishedAt: null,
      updatedAt: '2026-12-01T00:00:00.000Z',
      state: 'detecting',
      statusMessage: 'Starting generic scan...',
      jobsDiscovered: 0,
      jobsRetained: 0,
      duplicateCount: 0,
      failedRequestCount: 0,
      sourcesAttempted: [],
      sourcesCompleted: [],
      robotsStatus: 'not_checked',
      stopReason: null,
      completenessStatus: 'none',
      cursorState: { nextOffset: 0, pageIndex: 0, knownTotal: null },
    };

    const result = await runGenericPortalScan({
      initialSession: initial,
      fetchFn: async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.endsWith('/robots.txt')) return new Response('Allow: /', { status: 200 });
        if (url.endsWith('/jobs/1')) return new Response('Not found', { status: 404 });
        return new Response(
          `<html><body><a href="${origin}/jobs/1">Graduate Engineer</a></body></html>`,
          { status: 200 },
        );
      },
      persistence: {
        saveSession: (s) => saveScanSession(s, db),
        loadSession: (id) => loadScanSession(id, db),
        upsertJobsBatch: (j) => upsertDiscoveredJobsBatch(j, db),
        loadJobsForScan: (id) => loadJobsForScan(id, db),
      },
    });

    expect(result.state).toBe('incomplete');
    expect(result.listingUrlsDiscovered).toBe(1);
    expect(result.descriptionsExtracted).toBe(0);
    expect(result.statusMessage).toContain('descriptions could not be extracted');
  });
});
