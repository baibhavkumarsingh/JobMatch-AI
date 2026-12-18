import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { extractPageDomSnapshot } from '../../src/core/crawler/dom/dom-job-discovery';
import { runGenericPortalScan } from '../../src/core/crawler/generic/generic-discovery';
import { extractStructuredJobDetails } from '../../src/core/crawler/generic/jd-extractor';
import { JobMatchDatabase } from '../../src/storage/database';

describe('Phase 10.1 Infosys-Structure Extraction Accuracy, URL Provenance & Completeness', () => {
  it('extracts clean titles independently of nested location, company (Infosys Limited), and experience', () => {
    const html = `
      <!doctype html>
      <html>
        <body>
          <div class="job-list">
            <div class="job-card" data-job-id="Infy1001">
              <div class="job-title">
                QlikSense Developer
                <span class="job-location">Bengaluru, India</span>
                <span class="exp">Work Experience of 3 Years to 5 Years</span>
              </div>
              <span>Infosys Limited</span>
              <p>Skills: QlikSense, SQL, Data Modeling. Build enterprise BI dashboards.</p>
              <button type="button">Apply</button>
            </div>
            <div class="job-card" data-job-id="Infy1002">
              <div class="job-title">
                Astronomer (CI/CD, Terraform)
                <span class="job-location">Pune, India</span>
              </div>
              <span>Infosys Limited</span>
              <span class="exp">Work Experience of 2 Years to 4 Years</span>
              <p>Skills: Terraform, CI/CD, Python. Automate cloud pipelines across 200 nodes.</p>
              <button type="button">Apply</button>
            </div>
          </div>
        </body>
      </html>
    `;

    const doc = new DOMParser().parseFromString(html, 'text/html');
    const snap = extractPageDomSnapshot(doc, 'https://career.infosys.com/jobs?countrycode=IN');

    expect(snap.candidates).toHaveLength(2);
    expect(snap.candidates[0]!.title).toBe('QlikSense Developer');
    expect(snap.candidates[0]!.companyHint).toBe('Infosys Limited');
    expect(snap.candidates[0]!.locationHint).toBe('Bengaluru, India');
    expect(snap.candidates[0]!.experienceHint).toMatch(/Work Experience of 3 Years to 5 Years/i);
    expect(snap.candidates[0]!.verifiedJobId).toBe('Infy1001');
    expect(snap.candidates[0]!.urlKind).toBe('listing_page_fallback');
    expect(snap.candidates[0]!.url).toBe('https://career.infosys.com/jobs?countrycode=IN');

    expect(snap.candidates[1]!.title).toBe('Astronomer (CI/CD, Terraform)');
    expect(snap.candidates[1]!.companyHint).toBe('Infosys Limited');
    expect(snap.candidates[1]!.verifiedJobId).toBe('Infy1002');
  });

  it('extracts common experience ranges accurately and avoids mistaking bare numbers for experience', () => {
    const cases: Array<{ text: string; min: number | null; max: number | null }> = [
      { text: 'Work Experience of 3 Years to 5 Years', min: 3, max: 5 },
      { text: 'Experience: 0–2 years required', min: 0, max: 2 },
      { text: '2-4 years experience in React', min: 2, max: 4 },
      { text: '5-8 years in distributed systems', min: 5, max: 8 },
      { text: '7-10 yrs experience leading teams', min: 7, max: 10 },
      { text: 'Build 200 microservices using Java 17 and support 1016 active users.', min: null, max: null },
    ];

    for (const c of cases) {
      const details = extractStructuredJobDetails({
        pageTitle: 'Software Engineer',
        rawHtmlOrText: c.text,
      });
      expect(details.minimumExperienceYears.value).toBe(c.min);
      expect(details.maximumExperienceYears.value).toBe(c.max);
    }
  });

  it('preserves real same-origin detail URLs / routerlinks when present and leaves unknown company null when absent', () => {
    const html = `
      <div class="job-list">
        <div class="job-card" data-job-id="REQ-42" routerlink="/jobs/details/REQ-42">
          <div class="job-title">Cloud Security Engineer</div>
          <span class="job-location">Hyderabad, India</span>
          <span>Work Experience of 3 Years to 5 Years</span>
          <button type="button">View Details</button>
        </div>
        <div class="job-card" data-job-id="REQ-43">
          <div class="job-title">Backend Developer</div>
          <span class="job-location">Remote</span>
          <span>0-2 years experience</span>
          <button type="button">Apply</button>
        </div>
      </div>
    `;

    const doc = new DOMParser().parseFromString(html, 'text/html');
    const snap = extractPageDomSnapshot(doc, 'https://careers.unknown-example.com/jobs');

    expect(snap.candidates).toHaveLength(2);
    expect(snap.candidates[0]!.urlKind).toBe('job_detail');
    expect(snap.candidates[0]!.url).toBe('https://careers.unknown-example.com/jobs/details/REQ-42');
    expect(snap.candidates[0]!.companyHint).toBeNull();

    expect(snap.candidates[1]!.urlKind).toBe('listing_page_fallback');
    expect(snap.candidates[1]!.url).toBe('https://careers.unknown-example.com/jobs');
    expect(snap.candidates[1]!.companyHint).toBeNull();
  });

  it('keeps scan diagnostics (descriptionsExtracted vs listingSummariesExtracted vs incompleteDescriptions) consistent with job cards', async () => {
    const db = new JobMatchDatabase({ indexedDB, IDBKeyRange }, `p101-consistency-${Date.now()}`);
    await db.open();

    const snap = extractPageDomSnapshot(
      new DOMParser().parseFromString(
        `<div class="job-list">
          <div class="job-card" data-job-id="INF-1">
            <div class="job-title">QlikSense Developer</div>
            <span class="job-location">Bengaluru, India</span>
            <span>Infosys Limited</span>
            <span>Work Experience of 3 Years to 5 Years</span>
            <p>Skills: QlikSense, SQL. Build dashboards.</p>
            <button>Apply</button>
          </div>
          <div class="job-card" data-job-id="INF-2">
            <div class="job-title">Astronomer (CI/CD, Terraform)</div>
            <span class="job-location">Pune, India</span>
            <span>Infosys Limited</span>
            <span>Work Experience of 2 Years to 4 Years</span>
            <p>Skills: Terraform, Python. Automate Airflow.</p>
            <button>Apply</button>
          </div>
        </div>`,
        'text/html',
      ),
      'https://career.infosys.com/jobs?countrycode=IN',
    );

    const session = await runGenericPortalScan({
      initialSession: {
        scanId: 'scan-p101-1',
        portalOrigin: 'https://career.infosys.com',
        portalUrl: 'https://career.infosys.com/jobs?countrycode=IN',
        atsDetection: {
          platform: 'unknown',
          confidence: 'none',
          status: 'unsupported',
          evidence: [],
          boardToken: null,
          adapterAvailable: false,
          requiredOrigins: ['https://career.infosys.com'],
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
      fetchFn: async () => new Response('User-agent: *\nAllow: /', { status: 200 }),
      tabDomBridge: {
        extractCurrentPage: async () => ({
          snapshot: snap,
          pagination: {
            kind: 'none',
            label: null,
            nextPageUrl: null,
            confidence: 0,
            evidence: [],
          },
        }),
        advancePagination: async () => ({
          outcome: {
            action: 'none',
            nextPageUrl: null,
            newCandidateCount: 0,
            controlUsed: null,
            stopReason: null,
          },
          snapshot: snap,
          pagination: {
            kind: 'none',
            label: null,
            nextPageUrl: null,
            confidence: 0,
            evidence: [],
          },
        }),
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
    expect(session.completenessStatus).toBe('partial');

    const stored = await db.discoveredJobs.where('scanId').equals('scan-p101-1').toArray();
    expect(stored).toHaveLength(2);
    for (const job of stored) {
      expect(job.companyName).toBe('Infosys Limited');
      expect(job.descriptionCompleteness).toBe('listing_summary');
      expect(job.urlKind).toBe('listing_page_fallback');
    }

    db.close();
  });
});
