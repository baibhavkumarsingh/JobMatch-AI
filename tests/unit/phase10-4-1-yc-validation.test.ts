import { describe, expect, it, vi } from 'vitest';
import { detectAtsPortal } from '../../src/core/crawler/detection/ats-detector';
import { extractPageDomSnapshot } from '../../src/core/crawler/dom/dom-job-discovery';
import { fetchAndExtractJobDetail } from '../../src/core/crawler/generic/detail-fetcher';
import { runGenericPortalScan } from '../../src/core/crawler/generic/generic-discovery';
import { validateJobCandidate } from '../../src/core/crawler/generic/job-vacancy-validator';
import { scoreJobUrlCandidate } from '../../src/core/crawler/generic/sitemap-parser';
import { normalizeDiscoveredJob } from '../../src/core/crawler/normalization/normalize-job';
import type { DiscoveredJobRecord } from '../../src/core/crawler/types/job';
import type { ScanSessionRecord } from '../../src/core/crawler/types/scan';
import { DEFAULT_SCAN_FILTERS } from '../../src/core/crawler/types/scan';

function buildYcSession(portalUrl = 'https://www.ycombinator.com/jobs/'): ScanSessionRecord {
  const now = new Date().toISOString();
  return {
    scanId: 'scan-yc-test',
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

describe('Phase 10.4.1: Y Combinator vacancy validation & description integrity', () => {
  it('1 & 2 & 3 & 4. Accepts individual YC jobs & multi-job company listings while rejecting company profiles and editorial pages', () => {
    document.body.innerHTML = `
      <main>
        <div class="job-card" data-job-id="yc-1">
          <a href="https://www.ycombinator.com/companies/polymath-robotics/jobs/abc-applications-engineer">Applications Engineer</a>
          <div class="company">Polymath Robotics</div>
          <div class="location">San Francisco, CA</div>
        </div>
        <div class="job-card" data-job-id="yc-2">
          <a href="https://www.ycombinator.com/companies/coris/jobs/xyz-backend-engineer">Backend Engineer (AI-Native)</a>
          <div class="company">Coris</div>
          <div class="location">Remote</div>
        </div>
        <a href="https://www.ycombinator.com/companies/aviator">Aviator: Code review, merge queue and releases for fast teams</a>
        <a href="https://www.ycombinator.com/companies/dripos">Dripos: The only piece of software a coffee shop needs to run</a>
        <a href="https://www.ycombinator.com/companies/vouch">Vouch: Insurance and risk management tools for startups</a>
        <a href="https://www.ycombinator.com/blog/how-to-hire-first-engineer">How to hire your first engineer</a>
      </main>
    `;

    const snap = extractPageDomSnapshot(document, 'https://www.ycombinator.com/jobs/');
    expect(snap.candidates).toHaveLength(2);
    expect(snap.candidates.map((c) => c.title)).toEqual([
      'Applications Engineer',
      'Backend Engineer (AI-Native)',
    ]);
    expect(
      validateJobCandidate({
        title: 'Aviator: Code review, merge queue and releases for fast teams',
        url: 'https://www.ycombinator.com/companies/aviator',
      }).classification,
    ).toBe('company_profile');
    expect(
      validateJobCandidate({
        title: 'How to hire your first engineer',
        url: 'https://www.ycombinator.com/blog/how-to-hire-first-engineer',
      }).classification,
    ).toBe('category_or_editorial');
    expect(scoreJobUrlCandidate('https://www.ycombinator.com/companies/dripos')).toBeLessThan(0);
    expect(scoreJobUrlCandidate('https://www.ycombinator.com/companies/coris/jobs/xyz-backend-engineer')).toBeGreaterThan(0);
  });

  it('5. Does not expose unresolved "Job Opening (From Sitemap)" placeholders in results', async () => {
    const session = buildYcSession();
    let persistedJobs: readonly DiscoveredJobRecord[] = [];
    const persistence = {
      saveSession: vi.fn(async () => {}),
      loadSession: vi.fn(async () => session),
      upsertJobsBatch: vi.fn(async (jobs: readonly DiscoveredJobRecord[]) => {
        persistedJobs = jobs;
      }),
      loadJobsForScan: vi.fn(async () => []),
    };

    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/robots.txt')) {
        return new Response('Sitemap: https://www.ycombinator.com/sitemap.xml\n', { status: 200 });
      }
      if (url.endsWith('/sitemap.xml')) {
        return new Response(
          `<?xml version="1.0" encoding="UTF-8"?>
           <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
             <url><loc>https://www.ycombinator.com/companies/acme/jobs/12345-software-engineer</loc></url>
           </urlset>`,
          { status: 200, headers: { 'content-type': 'application/xml' } },
        );
      }
      // Detail fetch fails (404) so sitemap stub remains unresolved
      return new Response('Not Found', { status: 404 });
    });

    const completed = await runGenericPortalScan({
      initialSession: session,
      fetchFn,
      persistence,
    });

    expect(persistedJobs).toHaveLength(0);
    expect(completed.jobsDiscovered).toBe(0);
    expect(completed.domDiagnostics?.rejectedByReason.unresolved_sitemap_placeholder).toBe(1);
  });

  it('6. Genuine job page with missing optional fields (no salary/experience) is extracted cleanly', async () => {
    const candidate = normalizeDiscoveredJob({
      scanId: 'scan-yc-test',
      companyName: 'Pump.co',
      title: 'Backend Engineer',
      originalUrl: 'https://www.ycombinator.com/companies/pump/jobs/999-backend-engineer',
      location: 'Remote',
      employmentType: 'full-time',
      department: null,
      descriptionHtmlOrText: null,
      publishedAt: null,
      sourceAts: 'generic',
      sourceRecordId: '999',
      sourceMetadata: {},
      nowIso: new Date().toISOString(),
    });

    const html = `
      <html>
        <head><title>Backend Engineer at Pump.co</title></head>
        <body>
          <main>
            <h1>Backend Engineer</h1>
            <h2>Responsibilities</h2>
            <ul><li>Build reliable cloud cost optimization APIs in Go and TypeScript.</li></ul>
            <h2>Requirements</h2>
            <ul><li>Strong experience with PostgreSQL and distributed systems.</li></ul>
          </main>
        </body>
      </html>
    `;

    const res = await fetchAndExtractJobDetail({
      candidateJob: candidate,
      approvedOrigin: 'https://www.ycombinator.com',
      fetchFn: vi.fn(async () => new Response(html, { status: 200, headers: { 'content-type': 'text/html' } })),
      nowIso: new Date().toISOString(),
    });

    expect(res.ok).toBe(true);
    expect(res.job.completenessStatus).toBe('complete');
    expect(res.details?.salary.value).toBeNull();
    expect(res.details?.minimumExperienceYears.value).toBeNull();
  });

  it('7. Company profile pitch text (>250 chars, zero JD signals) is NEVER marked completenessStatus=complete', async () => {
    const candidate = normalizeDiscoveredJob({
      scanId: 'scan-yc-test',
      companyName: 'Dripos',
      title: 'Dripos Profile',
      originalUrl: 'https://www.ycombinator.com/companies/dripos',
      location: null,
      employmentType: null,
      department: null,
      descriptionHtmlOrText: null,
      publishedAt: null,
      sourceAts: 'generic',
      sourceRecordId: null,
      sourceMetadata: {},
      nowIso: new Date().toISOString(),
    });

    const companyPitchHtml = `
      <html>
        <head><title>Dripos | Y Combinator</title></head>
        <body>
          <main>
            <h1>Dripos</h1>
            <p>Dripos is the all-in-one operating system for modern coffee shops, uniting point-of-sale, mobile ordering, payroll, and loyalty tools into one seamless platform trusted by independent cafes across the country every single day.</p>
          </main>
        </body>
      </html>
    `;

    const res = await fetchAndExtractJobDetail({
      candidateJob: candidate,
      approvedOrigin: 'https://www.ycombinator.com',
      fetchFn: vi.fn(async () => new Response(companyPitchHtml, { status: 200, headers: { 'content-type': 'text/html' } })),
      nowIso: new Date().toISOString(),
    });

    expect(res.ok).toBe(true);
    expect(res.job.completenessStatus).not.toBe('complete');
    expect(res.job.completenessStatus).toBe('partial');
    expect(res.job.sourceMetadata.descriptionIntegrity).toBe('non_jd_company_or_marketing_copy');
  });
});
