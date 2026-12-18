import { describe, expect, it, vi } from 'vitest';
import { detectAtsPortal } from '../../src/core/crawler/detection/ats-detector';
import { extractPageDomSnapshot } from '../../src/core/crawler/dom/dom-job-discovery';
import { fetchAndExtractJobDetail } from '../../src/core/crawler/generic/detail-fetcher';
import { runGenericPortalScan } from '../../src/core/crawler/generic/generic-discovery';
import {
  hasVacancyDescriptionSignals,
  validateJobCandidate,
} from '../../src/core/crawler/generic/job-vacancy-validator';
import { scoreJobUrlCandidate } from '../../src/core/crawler/generic/sitemap-parser';
import { normalizeDiscoveredJob } from '../../src/core/crawler/normalization/normalize-job';
import type { DiscoveredJobRecord } from '../../src/core/crawler/types/job';
import type { ScanSessionRecord } from '../../src/core/crawler/types/scan';
import { DEFAULT_SCAN_FILTERS } from '../../src/core/crawler/types/scan';
import { JobMatchDatabase } from '../../src/storage/database';
import {
  deleteDiscoveredJobsByIds,
  loadAllDiscoveredJobs,
  loadJobsForScan,
  loadScanSession,
  saveScanSession,
  upsertDiscoveredJobsBatch,
} from '../../src/storage/scan-repository';

function buildYcSession(scanId: string, portalUrl = 'https://www.ycombinator.com/jobs/'): ScanSessionRecord {
  const now = new Date().toISOString();
  return {
    scanId,
    portalOrigin: 'https://www.ycombinator.com',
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

describe('Phase 10.4.2: Live YC false-positive pipeline regression suite', () => {
  it('1. Company profile without vacancies (card fallback) is rejected as company_profile', () => {
    document.body.innerHTML = `
      <main>
        <ul>
          <li class="job-listing">
            <h3>Polymath Robotics: General Autonomy for Industrial Vehicles</h3>
            <div class="location">San Francisco, CA</div>
            <a href="https://www.ycombinator.com/companies/polymath-robotics">View Company</a>
          </li>
          <li class="job-listing">
            <h3>Strac: Data Discovery, DLP, DSPM for SaaS, Cloud, Gen AI & Endpoints</h3>
            <div class="location">Remote</div>
            <a href="https://www.ycombinator.com/companies/strac">View Company</a>
          </li>
        </ul>
      </main>
    `;

    const snap = extractPageDomSnapshot(document, 'https://www.ycombinator.com/jobs/');
    expect(snap.candidates).toHaveLength(0);
    expect(snap.diagnostics?.rejectedByReason.company_profile).toBeGreaterThanOrEqual(2);
  });

  it('2. Company profile with individual job links rejects profile link and accepts job links', () => {
    document.body.innerHTML = `
      <main>
        <a href="https://www.ycombinator.com/companies/coris">Coris: AI-Native Risk Operations</a>
        <div class="job-card" data-job-id="coris-1">
          <a href="https://www.ycombinator.com/companies/coris/jobs/881-backend-engineer">Backend Engineer (AI-Native)</a>
          <div class="company">Coris</div>
          <div class="location">Remote</div>
        </div>
      </main>
    `;

    const snap = extractPageDomSnapshot(document, 'https://www.ycombinator.com/companies/coris');
    expect(snap.candidates).toHaveLength(1);
    expect(snap.candidates[0]?.title).toBe('Backend Engineer (AI-Native)');
  });

  it('3. Individual job detail page is accepted with complete description', async () => {
    const candidate = normalizeDiscoveredJob({
      scanId: 'scan-yc-3',
      companyName: 'Pump.co',
      title: 'Backend Engineer',
      originalUrl: 'https://www.ycombinator.com/companies/pump/jobs/777-backend-engineer',
      location: 'San Francisco, CA',
      employmentType: 'full-time',
      department: null,
      descriptionHtmlOrText: null,
      publishedAt: null,
      sourceAts: 'generic',
      sourceRecordId: '777',
      sourceMetadata: {},
      nowIso: new Date().toISOString(),
    });

    const html = `
      <html><body><main>
        <h1>Backend Engineer</h1>
        <h2>Responsibilities</h2>
        <ul><li>Architect distributed cloud billing pipelines.</li></ul>
        <h2>Requirements</h2>
        <ul><li>2+ years of experience with TypeScript or Go.</li></ul>
      </main></body></html>
    `;

    const res = await fetchAndExtractJobDetail({
      candidateJob: candidate,
      approvedOrigin: 'https://www.ycombinator.com',
      fetchFn: vi.fn(async () => new Response(html, { status: 200, headers: { 'content-type': 'text/html' } })),
      nowIso: new Date().toISOString(),
    });

    expect(res.ok).toBe(true);
    expect(res.job.completenessStatus).toBe('complete');
  });

  it('4. Job detail page beginning with About Us preserves vacancy and marks complete', async () => {
    const candidate = normalizeDiscoveredJob({
      scanId: 'scan-yc-4',
      companyName: 'Infer',
      title: 'Applied AI Engineer',
      originalUrl: 'https://www.ycombinator.com/companies/infer/jobs/555-applied-ai-engineer',
      location: 'New York, NY',
      employmentType: 'full-time',
      department: null,
      descriptionHtmlOrText: null,
      publishedAt: null,
      sourceAts: 'generic',
      sourceRecordId: '555',
      sourceMetadata: {},
      nowIso: new Date().toISOString(),
    });

    const html = `
      <html><body><main>
        <h1>Applied AI Engineer</h1>
        <h2>About Us</h2>
        <p>Infer is building the operating system for modern insurance agencies.</p>
        <h2>Responsibilities</h2>
        <ul><li>Build LLM evaluation and document extraction pipelines in Python and TypeScript.</li></ul>
        <h2>Qualifications</h2>
        <ul><li>2+ years of experience shipping production ML or backend systems.</li></ul>
      </main></body></html>
    `;

    const res = await fetchAndExtractJobDetail({
      candidateJob: candidate,
      approvedOrigin: 'https://www.ycombinator.com',
      fetchFn: vi.fn(async () => new Response(html, { status: 200, headers: { 'content-type': 'text/html' } })),
      nowIso: new Date().toISOString(),
    });

    expect(res.ok).toBe(true);
    expect(res.job.completenessStatus).toBe('complete');
    expect(hasVacancyDescriptionSignals(res.details, res.job.description)).toBe(true);
  });

  it('5. Company pitch with no vacancy (even containing generic words like role/full-time) is not complete JD', () => {
    const pitch =
      'Omnistrate: Build your control plane in minutes. Full-time reliability for SaaS teams playing a key role in cloud infrastructure.';
    expect(hasVacancyDescriptionSignals(null, pitch)).toBe(false);
    expect(
      validateJobCandidate({
        title: 'Omnistrate: Build your control plane in minutes',
        url: 'https://www.ycombinator.com/jobs/',
        urlKind: 'listing_page_fallback',
        descriptionHint: pitch,
      }).classification,
    ).toBe('company_profile');
  });

  it('6. YC editorial/category page ("Software Engineer jobs at Y Combinator startups") is rejected', () => {
    document.body.innerHTML = `
      <main>
        <div class="job-card">
          <a href="https://www.ycombinator.com/jobs/role/software-engineer">Software Engineer jobs at Y Combinator startups</a>
        </div>
      </main>
    `;

    const snap = extractPageDomSnapshot(document, 'https://www.ycombinator.com/jobs/');
    expect(snap.candidates).toHaveLength(0);
    expect(scoreJobUrlCandidate('https://www.ycombinator.com/jobs/role/software-engineer')).toBeLessThan(0);
  });

  it('7. Sitemap URL resolving to a company profile is rejected', () => {
    expect(scoreJobUrlCandidate('https://www.ycombinator.com/companies/omnistrate')).toBeLessThan(0);
    expect(scoreJobUrlCandidate('https://www.ycombinator.com/companies/omnistrate/jobs')).toBeLessThan(0);
  });

  it('8. Sitemap URL resolving to a valid job is retained with real title', async () => {
    const session = buildYcSession('scan-yc-8');
    let persisted: readonly DiscoveredJobRecord[] = [];
    const persistence = {
      saveSession: vi.fn(async () => {}),
      loadSession: vi.fn(async () => session),
      upsertJobsBatch: vi.fn(async (jobs: readonly DiscoveredJobRecord[]) => {
        persisted = jobs;
      }),
      loadJobsForScan: vi.fn(async () => []),
    };

    const jobHtml = `
      <html><head><title>Applied AI Engineer at Infer</title></head><body><main>
        <h1>Applied AI Engineer</h1>
        <h2>Responsibilities</h2>
        <ul><li>Build AI workflows in Python and TypeScript.</li></ul>
        <h2>Requirements</h2>
        <ul><li>2+ years of experience with distributed systems.</li></ul>
      </main></body></html>
    `;

    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/robots.txt')) {
        return new Response('Sitemap: https://www.ycombinator.com/sitemap.xml\n', { status: 200 });
      }
      if (url.endsWith('/sitemap.xml')) {
        return new Response(
          `<?xml version="1.0" encoding="UTF-8"?>
           <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
             <url><loc>https://www.ycombinator.com/companies/infer/jobs/555-applied-ai-engineer</loc></url>
           </urlset>`,
          { status: 200, headers: { 'content-type': 'application/xml' } },
        );
      }
      return new Response(jobHtml, { status: 200, headers: { 'content-type': 'text/html' } });
    });

    const completed = await runGenericPortalScan({
      initialSession: session,
      fetchFn,
      persistence,
    });

    expect(completed.jobsDiscovered).toBe(1);
    expect(persisted[0]?.title).toContain('Applied AI Engineer');
  });

  it('9. Failed detail request marks scan incomplete with failedRequestCount=1', async () => {
    const session = buildYcSession('scan-yc-9');
    const persistence = {
      saveSession: vi.fn(async () => {}),
      loadSession: vi.fn(async () => session),
      upsertJobsBatch: vi.fn(async () => {}),
      loadJobsForScan: vi.fn(async () => []),
    };

    const completed = await runGenericPortalScan({
      initialSession: session,
      fetchFn: vi.fn(async () => new Response('Server Error', { status: 500 })),
      persistence,
      tabDomBridge: {
        extractCurrentPage: vi.fn(async () => ({
          snapshot: {
            pageUrl: 'https://www.ycombinator.com/jobs/',
            canonicalPageUrl: null,
            pageTitle: 'YC Jobs',
            jsonLdScripts: [],
            lowConfidenceCount: 0,
            blockedByWall: null,
            candidates: [
              {
                url: 'https://www.ycombinator.com/companies/infer/jobs/555-applied-ai-engineer',
                canonicalUrl: 'https://www.ycombinator.com/companies/infer/jobs/555-applied-ai-engineer',
                urlKind: 'job_detail' as const,
                verifiedJobId: '555',
                title: 'Applied AI Engineer',
                companyHint: 'Infer',
                locationHint: 'Remote',
                confidence: 0.9,
                evidence: ['Verified job ID'],
              },
            ],
          },
          pagination: { kind: 'none' as const, label: null, nextPageUrl: null, confidence: 0, evidence: [] },
        })),
        advancePagination: vi.fn(async () => ({
          outcome: { action: 'none' as const, nextPageUrl: null, newCandidateCount: 0, controlUsed: null, stopReason: null },
          snapshot: {
            pageUrl: 'https://www.ycombinator.com/jobs/',
            canonicalPageUrl: null,
            pageTitle: 'YC Jobs',
            jsonLdScripts: [],
            lowConfidenceCount: 0,
            blockedByWall: null,
            candidates: [],
          },
          pagination: { kind: 'none' as const, label: null, nextPageUrl: null, confidence: 0, evidence: [] },
        })),
      },
    });

    expect(completed.failedRequestCount).toBe(1);
    expect(completed.state).toBe('incomplete');
  });

  it('10. Incremental persistence followed by post-detail rejection deletes rejected record from IndexedDB', async () => {
    const db = new JobMatchDatabase(undefined, `yc-isolation-${Date.now()}`);
    const session = buildYcSession('scan-yc-10');
    await saveScanSession(session, db);

    const companyProfileStub: DiscoveredJobRecord = {
      ...normalizeDiscoveredJob({
        scanId: session.scanId,
        companyName: null,
        title: 'Dripos: The only piece of software a coffee shop needs',
        originalUrl: 'https://www.ycombinator.com/jobs/',
        location: null,
        employmentType: null,
        department: null,
        descriptionHtmlOrText: null,
        publishedAt: null,
        sourceAts: 'generic',
        sourceRecordId: null,
        sourceMetadata: {},
        nowIso: new Date().toISOString(),
      }),
      urlKind: 'listing_page_fallback',
    };

    // Simulate pre-existing persisted record from an earlier batch
    await upsertDiscoveredJobsBatch([companyProfileStub], db);
    expect(await loadAllDiscoveredJobs(db)).toHaveLength(1);

    const completed = await runGenericPortalScan({
      initialSession: session,
      fetchFn: vi.fn(async () => new Response('', { status: 404 })),
      persistence: {
        saveSession: (s) => saveScanSession(s, db),
        loadSession: (id) => loadScanSession(id, db),
        upsertJobsBatch: (jobs) => upsertDiscoveredJobsBatch(jobs, db),
        loadJobsForScan: (id) => loadJobsForScan(id, db),
        deleteJobsByIds: (ids) => deleteDiscoveredJobsByIds(ids, db),
      },
    });

    expect(completed.jobsDiscovered).toBe(0);
    expect(await loadAllDiscoveredJobs(db)).toHaveLength(0);
    await db.delete();
  });
});
