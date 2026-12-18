import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { extractPageDomSnapshot } from '../../src/core/crawler/dom/dom-job-discovery';
import {
  advancePaginationSafely,
  detectPaginationControl,
} from '../../src/core/crawler/dom/pagination-driver';
import { runGenericPortalScan } from '../../src/core/crawler/generic/generic-discovery';
import { JobMatchDatabase } from '../../src/storage/database';
import { buildJuniorCandidateBundle } from '../fixtures/matching-fixtures';

describe('Phase 10 Generic Discovery Fix: SPA Cards, Icon Pagination & Completeness Semantics', () => {
  it('extracts SPA job cards without <a href> links, including title, location, experience, skills, and inline description', () => {
    const html = `
      <!doctype html>
      <html>
        <body>
          <header><nav><a href="/about">About Us</a></nav></header>
          <main>
            <div class="results-summary">1 - 10 of 1016</div>
            <div class="job-list">
              <div class="job-card" data-job-id="INF-1001">
                <div class="job-title">QlikSense Developer</div>
                <span class="job-location">Bengaluru, India</span>
                <span class="exp">Experience: 2-4 Years</span>
                <div class="skills">Skills: QlikSense, SQL, Data Modeling</div>
                <p>Responsibilities: Build BI dashboards and optimize SQL queries.</p>
                <button type="button">Apply</button>
              </div>
              <div class="job-card" data-job-id="INF-1002">
                <div class="job-title">Astronomer (CI/CD, Terraform)</div>
                <span class="job-location">Pune, India</span>
                <span class="exp">Experience: 1-3 Years</span>
                <div class="skills">Skills: Terraform, Python, CI/CD, Docker</div>
                <p>Responsibilities: Automate Apache Airflow pipelines with Terraform.</p>
                <button type="button">View Details</button>
              </div>
            </div>
          </main>
        </body>
      </html>
    `;

    const doc = new DOMParser().parseFromString(html, 'text/html');
    const snap = extractPageDomSnapshot(doc, 'https://career.infosys.com/jobs?countrycode=IN');

    expect(snap.candidates).toHaveLength(2);
    const first = snap.candidates[0]!;
    const second = snap.candidates[1]!;
    expect(first.title).toBe('QlikSense Developer');
    expect(first.locationHint).toBe('Bengaluru, India');
    expect(first.experienceHint).toMatch(/2-4\s*Years/i);
    expect(first.skillsHint).toEqual(['QlikSense', 'SQL', 'Data Modeling']);
    expect(first.descriptionHint).toContain('Build BI dashboards');
    expect(first.cardKey).toBeTruthy();

    expect(second.title).toBe('Astronomer (CI/CD, Terraform)');
    expect(second.cardKey).not.toBe(first.cardKey);
  });

  it('detects Material/aria-label Next buttons inside <nav> and advances SPA pages cleanly without misclassifying as infinite_scroll', async () => {
    const html = `
      <!doctype html>
      <html>
        <body>
          <div class="job-list">
            <article class="job-card" data-job-id="J1">
              <div class="job-title">Python Developer</div>
              <span class="job-location">Hyderabad, India</span>
              <span>Experience: 0-2 Years</span>
              <button type="button">Apply</button>
            </article>
            <article class="job-card" data-job-id="J2">
              <div class="job-title">Backend Engineer</div>
              <span class="job-location">Bengaluru, India</span>
              <span>Experience: 1-2 Years</span>
              <button type="button">Apply</button>
            </article>
          </div>
          <nav aria-label="Pagination Navigation">
            <span>1 - 10 of 1016</span>
            <button type="button" class="mat-paginator-navigation-next" aria-label="Next page">chevron_right</button>
          </nav>
        </body>
      </html>
    `;

    const doc = new DOMParser().parseFromString(html, 'text/html');
    const pag = detectPaginationControl(doc, 'https://career.example.com/jobs?countrycode=IN');
    expect(pag.kind).toBe('next_link');
    expect(pag.label).toBe('Next page');

    const nextBtn = doc.querySelector('.mat-paginator-navigation-next')!;
    nextBtn.addEventListener('click', () => {
      doc.querySelector('.job-list')!.innerHTML = `
        <article class="job-card" data-job-id="J3">
          <div class="job-title">SQL Data Analyst</div>
          <span class="job-location">Chennai, India</span>
          <span>Experience: 0-1 Years</span>
          <button type="button">Apply</button>
        </article>
      `;
    });

    const outcome = await advancePaginationSafely({
      doc,
      pageUrl: 'https://career.example.com/jobs?countrycode=IN',
      waitFn: async () => {},
      waitMs: 0,
    });

    expect(outcome.action).toBe('dom_updated');
    expect(outcome.newCandidateCount).toBe(1);
  });

  it('marks 0-listing scans as completed_zero_results (completenessStatus="none") with diagnosticSummary', async () => {
    const db = new JobMatchDatabase({ indexedDB, IDBKeyRange }, `p10-zero-${Date.now()}`);
    await db.open();

    const session = await runGenericPortalScan({
      initialSession: {
        scanId: 'scan-zero-1',
        portalOrigin: 'https://empty.example.com',
        portalUrl: 'https://empty.example.com/careers',
        atsDetection: {
          platform: 'unknown',
          confidence: 'none',
          status: 'unsupported',
          evidence: [],
          boardToken: null,
          adapterAvailable: false,
          requiredOrigins: ['https://empty.example.com'],
        },
        filters: {
          country: 'Worldwide',
          employmentTypes: ['full-time', 'internship'],
          scopeMode: 'current_filters',
        },
        startedAt: '2026-12-18T00:00:00.000Z',
        finishedAt: null,
        updatedAt: '2026-12-18T00:00:00.000Z',
        state: 'detecting',
        statusMessage: 'Starting',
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
      },
      fetchFn: async () => new Response('<html><body><p>Welcome to our company</p></body></html>', { status: 200 }),
      persistence: {
        saveSession: async (s) => {
          await db.scanSessions.put(s);
        },
        loadSession: async (id) => db.scanSessions.get(id),
        upsertJobsBatch: async (jobs) => {
          await db.discoveredJobs.bulkPut([...jobs]);
        },
        loadJobsForScan: async (id) => db.discoveredJobs.where('scanId').equals(id).toArray(),
      },
    });

    expect(session.jobsDiscovered).toBe(0);
    expect(session.completenessStatus).toBe('none');
    expect(session.completionOutcome).toBe('completed_zero_results');
    expect(session.diagnosticSummary).toContain('0 accessible job cards');

    db.close();
  });

  it('paginates multi-page SPA cards, stops on repeated page loops, and preserves inline descriptions for matching', async () => {
    const db = new JobMatchDatabase({ indexedDB, IDBKeyRange }, `p10-spa-multi-${Date.now()}`);
    await db.open();

    const page1Snap = extractPageDomSnapshot(
      new DOMParser().parseFromString(
        `<div class="job-list">
          <div class="job-card" data-job-id="INF-1">
            <div class="job-title">Backend Python Engineer</div>
            <span class="job-location">Bengaluru, India</span>
            <span>0-2 Years</span>
            <div class="skills">Skills: Python, SQL, FastAPI</div>
            <p>Responsibilities: Build REST APIs and optimize SQLite queries.</p>
            <button>Apply</button>
          </div>
        </div>`,
        'text/html',
      ),
      'https://career.example.com/jobs?countrycode=IN',
    );

    const page2Snap = extractPageDomSnapshot(
      new DOMParser().parseFromString(
        `<div class="job-list">
          <div class="job-card" data-job-id="INF-2">
            <div class="job-title">Full Stack TypeScript Developer</div>
            <span class="job-location">Pune, India</span>
            <span>0-1 Years</span>
            <div class="skills">Skills: TypeScript, React, PostgreSQL</div>
            <p>Responsibilities: Build accessible React web interfaces.</p>
            <button>Apply</button>
          </div>
        </div>`,
        'text/html',
      ),
      'https://career.example.com/jobs?countrycode=IN',
    );

    let step = 0;
    const session = await runGenericPortalScan({
      initialSession: {
        scanId: 'scan-spa-multi-1',
        portalOrigin: 'https://career.example.com',
        portalUrl: 'https://career.example.com/jobs?countrycode=IN',
        atsDetection: {
          platform: 'unknown',
          confidence: 'none',
          status: 'unsupported',
          evidence: [],
          boardToken: null,
          adapterAvailable: false,
          requiredOrigins: ['https://career.example.com'],
        },
        filters: {
          country: 'Worldwide',
          employmentTypes: ['full-time', 'internship'],
          scopeMode: 'current_filters',
        },
        startedAt: '2026-12-18T00:00:00.000Z',
        finishedAt: null,
        updatedAt: '2026-12-18T00:00:00.000Z',
        state: 'detecting',
        statusMessage: 'Starting',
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
      },
      fetchFn: async (url) => {
        if (String(url).endsWith('/robots.txt')) {
          return new Response('User-agent: *\nAllow: /', { status: 200 });
        }
        return new Response('', { status: 404 });
      },
      candidateProfile: buildJuniorCandidateBundle(),
      tabDomBridge: {
        extractCurrentPage: async () => ({
          snapshot: page1Snap,
          pagination: {
            kind: 'next_link',
            label: 'Next page',
            nextPageUrl: null,
            confidence: 0.85,
            evidence: ['Test Next button'],
          },
        }),
        advancePagination: async () => {
          step++;
          if (step === 1) {
            return {
              outcome: {
                action: 'dom_updated',
                nextPageUrl: null,
                newCandidateCount: 1,
                controlUsed: 'Next page',
                stopReason: null,
              },
              snapshot: page2Snap,
              pagination: {
                kind: 'next_link',
                label: 'Next page',
                nextPageUrl: null,
                confidence: 0.85,
                evidence: ['Test Next button'],
              },
            };
          }
          // Step 2 returns repeated page2 listings -> loop guard must stop cleanly
          return {
            outcome: {
              action: 'no_new_results',
              nextPageUrl: null,
              newCandidateCount: 0,
              controlUsed: 'Next page',
              stopReason: 'Repeated page',
            },
            snapshot: page2Snap,
            pagination: {
              kind: 'none',
              label: null,
              nextPageUrl: null,
              confidence: 0,
              evidence: [],
            },
          };
        },
      },
      persistence: {
        saveSession: async (s) => {
          await db.scanSessions.put(s);
        },
        loadSession: async (id) => db.scanSessions.get(id),
        upsertJobsBatch: async (jobs) => {
          await db.discoveredJobs.bulkPut([...jobs]);
        },
        loadJobsForScan: async (id) => db.discoveredJobs.where('scanId').equals(id).toArray(),
      },
    });

    expect(session.jobsDiscovered).toBe(2);
    expect(session.descriptionsExtracted).toBe(0);
    expect(session.listingSummariesExtracted).toBe(2);
    expect(session.incompleteDescriptions).toBe(2);
    expect(session.matchedJobsCount).toBe(2);
    expect(session.completenessStatus).toBe('partial');
    expect(session.completionOutcome).toBe('completed_with_results');

    const stored = await db.discoveredJobs.where('scanId').equals('scan-spa-multi-1').toArray();
    expect(stored).toHaveLength(2);
    expect(stored.map((j) => j.title).sort()).toEqual([
      'Backend Python Engineer',
      'Full Stack TypeScript Developer',
    ]);

    db.close();
  });
});
