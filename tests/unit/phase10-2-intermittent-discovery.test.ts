import { describe, expect, it, vi } from 'vitest';
import { detectAtsPortal } from '../../src/core/crawler/detection/ats-detector';
import { extractPageDomSnapshot } from '../../src/core/crawler/dom/dom-job-discovery';
import { extractSnapshotWithReadinessWait } from '../../src/core/crawler/dom/dom-readiness';
import { detectPaginationControl } from '../../src/core/crawler/dom/pagination-driver';
import { runGenericPortalScan } from '../../src/core/crawler/generic/generic-discovery';
import type { DiscoveredJobRecord } from '../../src/core/crawler/types/job';
import type { ScanSessionRecord } from '../../src/core/crawler/types/scan';
import { DEFAULT_SCAN_FILTERS } from '../../src/core/crawler/types/scan';

function buildSession(portalUrl = 'https://career.infosys.com/jobs?countrycode=IN'): ScanSessionRecord {
  const now = new Date().toISOString();
  return {
    scanId: 'scan-10-2-test',
    portalOrigin: 'https://career.infosys.com',
    portalUrl,
    atsDetection: detectAtsPortal({ url: portalUrl }),
    filters: DEFAULT_SCAN_FILTERS,
    startedAt: now,
    finishedAt: null,
    updatedAt: now,
    state: 'discovering',
    statusMessage: 'Starting...',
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
}

function createMemoryPersistence(initialSession: ScanSessionRecord) {
  let session = initialSession;
  let jobs: DiscoveredJobRecord[] = [];
  return {
    saveSession: vi.fn(async (s: ScanSessionRecord) => {
      session = s;
    }),
    loadSession: vi.fn(async () => session),
    upsertJobsBatch: vi.fn(async (incoming: readonly DiscoveredJobRecord[]) => {
      jobs = [...incoming];
    }),
    loadJobsForScan: vi.fn(async () => jobs),
  };
}

const INFOSYS_CARD_HTML = `
  <mat-card class="job-card" data-job-id="INFY-101">
    <h3 class="job-title">QlikSense Developer</h3>
    <div class="company-name">Infosys Limited</div>
    <div class="job-location">Bengaluru, India</div>
    <div class="experience">Work Experience of 3 Years to 5 Years</div>
    <div class="skills">Skills: QlikSense, SQL, Data Modeling</div>
    <button type="button">Apply</button>
  </mat-card>
  <mat-card class="job-card" data-job-id="INFY-102">
    <h3 class="job-title">Astronomer (CI/CD, Terraform)</h3>
    <div class="company-name">Infosys Limited</div>
    <div class="job-location">Pune, India</div>
    <div class="experience">Work Experience of 2 Years to 4 Years</div>
    <div class="skills">Skills: Terraform, CI/CD, Python</div>
    <button type="button">Apply</button>
  </mat-card>
`;

describe('Phase 10.2: Infosys intermittent zero-results & SPA readiness', () => {
  it('1. Immediate cards rendered: extracts immediately with 0 wait and clean diagnostics', async () => {
    document.body.innerHTML = `<main>${INFOSYS_CARD_HTML}</main>`;

    const result = await extractSnapshotWithReadinessWait(
      document,
      'https://career.infosys.com/jobs?countrycode=IN',
      { maxWaitMs: 500, pollIntervalMs: 25 },
    );

    expect(result.snapshot.candidates).toHaveLength(2);
    expect(result.snapshot.candidates[0]?.title).toBe('QlikSense Developer');
    expect(result.snapshot.diagnostics?.acceptedCount).toBe(2);
    expect(result.snapshot.diagnostics?.waitCyclesMs).toBe(0);
    expect(result.snapshot.diagnostics?.pageAppearsLoading).toBe(false);
    expect(result.snapshot.diagnostics?.pageAppearsEmpty).toBe(false);
  });

  it('2. Delayed SPA/Angular rendering: waits boundedly until cards hydrate and records DOM changes', async () => {
    document.body.innerHTML = `<app-root><mat-spinner></mat-spinner></app-root>`;

    setTimeout(() => {
      document.body.innerHTML = `<app-root><main>${INFOSYS_CARD_HTML}</main></app-root>`;
    }, 60);

    const result = await extractSnapshotWithReadinessWait(
      document,
      'https://career.infosys.com/jobs?countrycode=IN',
      { maxWaitMs: 600, pollIntervalMs: 25 },
    );

    expect(result.snapshot.candidates).toHaveLength(2);
    expect(result.snapshot.diagnostics?.waitCyclesMs).toBeGreaterThan(0);
    expect(result.snapshot.diagnostics?.domChangesObserved).toBeGreaterThanOrEqual(1);
    expect(result.snapshot.diagnostics?.pageAppearsLoading).toBe(false);
  });

  it('3. Cards rendered after pagination: discovers Page 1 + Page 2 and merges diagnostics', async () => {
    document.body.innerHTML = `
      <main>
        ${INFOSYS_CARD_HTML}
        <nav class="pagination"><button type="button" aria-label="Next page">Next</button></nav>
      </main>
    `;
    const page1Snap = extractPageDomSnapshot(document, 'https://career.infosys.com/jobs?countrycode=IN');
    const page1Pag = detectPaginationControl(document, 'https://career.infosys.com/jobs?countrycode=IN');

    const page2Doc = new DOMParser().parseFromString(
      `<main>
        <mat-card class="job-card" data-job-id="INFY-103">
          <h3 class="job-title">Cloud Data Engineer</h3>
          <div class="company-name">Infosys Limited</div>
          <div class="job-location">Hyderabad, India</div>
          <div class="experience">Work Experience of 1 Year to 3 Years</div>
          <button type="button">Apply</button>
        </mat-card>
      </main>`,
      'text/html',
    );
    const page2Snap = extractPageDomSnapshot(page2Doc, 'https://career.infosys.com/jobs?countrycode=IN');
    const page2Pag = detectPaginationControl(page2Doc, 'https://career.infosys.com/jobs?countrycode=IN');

    const session = buildSession();
    const persistence = createMemoryPersistence(session);

    const completed = await runGenericPortalScan({
      initialSession: session,
      fetchFn: vi.fn(async () => new Response('', { status: 404 })),
      persistence,
      tabDomBridge: {
        extractCurrentPage: vi.fn(async () => ({ snapshot: page1Snap, pagination: page1Pag })),
        advancePagination: vi.fn(async () => ({
          outcome: {
            action: 'dom_updated' as const,
            nextPageUrl: null,
            newCandidateCount: 1,
            controlUsed: 'Next',
            stopReason: null,
          },
          snapshot: page2Snap,
          pagination: page2Pag,
        })),
      },
    });

    expect(completed.completionOutcome).toBe('completed_with_results');
    expect(completed.jobsDiscovered).toBe(3);
    expect(completed.domDiagnostics?.acceptedCount).toBe(3);
    expect(completed.domDiagnostics?.pagesActuallyInspected).toBe(2);
  });

  it('4. Truly empty page: reports completed_zero_results with pageAppearsEmpty=true', async () => {
    document.body.innerHTML = `
      <main>
        <h1>Careers</h1>
        <p>No jobs found matching your current filter criteria.</p>
      </main>
    `;
    const emptySnap = extractPageDomSnapshot(document, 'https://career.infosys.com/jobs?countrycode=IN');
    const emptyPag = detectPaginationControl(document, 'https://career.infosys.com/jobs?countrycode=IN');

    expect(emptySnap.diagnostics?.pageAppearsEmpty).toBe(true);
    expect(emptySnap.diagnostics?.pageAppearsLoading).toBe(false);

    const session = buildSession();
    const persistence = createMemoryPersistence(session);

    const completed = await runGenericPortalScan({
      initialSession: session,
      fetchFn: vi.fn(async () => new Response('', { status: 404 })),
      persistence,
      tabDomBridge: {
        extractCurrentPage: vi.fn(async () => ({ snapshot: emptySnap, pagination: emptyPag })),
        advancePagination: vi.fn(async () => ({
          outcome: {
            action: 'none' as const,
            nextPageUrl: null,
            newCandidateCount: 0,
            controlUsed: null,
            stopReason: null,
          },
          snapshot: emptySnap,
          pagination: emptyPag,
        })),
      },
    });

    expect(completed.completionOutcome).toBe('completed_zero_results');
    expect(completed.domDiagnostics?.pageAppearsEmpty).toBe(true);
  });

  it('5. Unready/loading page past timeout: refuses to report completed and sets page_not_ready', async () => {
    document.body.innerHTML = `<app-root><mat-spinner></mat-spinner></app-root>`;

    const readiness = await extractSnapshotWithReadinessWait(
      document,
      'https://career.infosys.com/jobs?countrycode=IN',
      { maxWaitMs: 60, pollIntervalMs: 25 },
    );

    expect(readiness.snapshot.diagnostics?.pageAppearsLoading).toBe(true);

    const session = buildSession();
    const persistence = createMemoryPersistence(session);

    const outcome = await runGenericPortalScan({
      initialSession: session,
      fetchFn: vi.fn(async () => new Response('', { status: 404 })),
      persistence,
      tabDomBridge: {
        extractCurrentPage: vi.fn(async () => readiness),
        advancePagination: vi.fn(async () => ({
          outcome: {
            action: 'none' as const,
            nextPageUrl: null,
            newCandidateCount: 0,
            controlUsed: null,
            stopReason: null,
          },
          snapshot: readiness.snapshot,
          pagination: readiness.pagination,
        })),
      },
    });

    expect(outcome.state).toBe('incomplete');
    expect(outcome.completionOutcome).toBe('incomplete');
    expect(outcome.stopReason).toBe('page_not_ready');
    expect(outcome.domDiagnostics?.pageAppearsLoading).toBe(true);
  });

  it('6. Changed card markup & repeated pagination guard: rejects nav/footer noise and stops on repeated page', async () => {
    document.body.innerHTML = `
      <header><nav><ul><li>Home</li><li>Careers</li></ul></nav></header>
      <main>
        <div class="position-card" data-job-id="INFY-201">
          <h2>Platform Reliability Engineer</h2>
          <div class="company">Infosys Limited</div>
          <div class="location">Bengaluru, India</div>
          <div class="experience">2 - 4 Years</div>
          <button>View Job</button>
        </div>
        <ul><li class="chip"><h3>Tiny</h3></li><li class="chip">No heading</li></ul>
        <nav class="pagination"><button type="button" aria-label="Next page">Next</button></nav>
      </main>
    `;

    const snap = extractPageDomSnapshot(document, 'https://career.infosys.com/jobs?countrycode=IN');
    const pag = detectPaginationControl(document, 'https://career.infosys.com/jobs?countrycode=IN');

    expect(snap.candidates).toHaveLength(1);
    expect(snap.candidates[0]?.title).toBe('Platform Reliability Engineer');
    expect(snap.diagnostics?.rejectedByReason.in_nav_or_footer).toBeGreaterThanOrEqual(2);
    expect(snap.diagnostics?.rejectedByReason.missing_title).toBeGreaterThanOrEqual(1);
    expect(snap.diagnostics?.rejectedByReason.insufficient_text).toBeGreaterThanOrEqual(1);

    const session = buildSession();
    const persistence = createMemoryPersistence(session);
    const advanceFn = vi.fn(async () => ({
      outcome: {
        action: 'dom_updated' as const,
        nextPageUrl: null,
        newCandidateCount: 0,
        controlUsed: 'Next',
        stopReason: null,
      },
      snapshot: snap,
      pagination: pag,
    }));

    const completed = await runGenericPortalScan({
      initialSession: session,
      fetchFn: vi.fn(async () => new Response('', { status: 404 })),
      persistence,
      tabDomBridge: {
        extractCurrentPage: vi.fn(async () => ({ snapshot: snap, pagination: pag })),
        advancePagination: advanceFn,
      },
    });

    expect(advanceFn).toHaveBeenCalledTimes(1);
    expect(completed.jobsDiscovered).toBe(1);
    expect(completed.completionOutcome).toBe('completed_with_results');
  });
});
