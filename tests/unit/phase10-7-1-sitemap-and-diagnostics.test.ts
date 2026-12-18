import { describe, expect, it, vi } from 'vitest';
import { detectAtsPortal } from '../../src/core/crawler/detection/ats-detector';
import { extractPageDomSnapshot } from '../../src/core/crawler/dom/dom-job-discovery';
import { runGenericPortalScan } from '../../src/core/crawler/generic/generic-discovery';
import {
  isSitemapResourceUrl,
  validateJobCandidate,
} from '../../src/core/crawler/generic/job-vacancy-validator';
import {
  discoverJobUrlsFromSitemaps,
  parseSitemapXml,
} from '../../src/core/crawler/generic/sitemap-parser';
import type { DiscoveredJobRecord } from '../../src/core/crawler/types/job';
import type { ScanSessionRecord } from '../../src/core/crawler/types/scan';
import { DEFAULT_SCAN_FILTERS } from '../../src/core/crawler/types/scan';

function buildYcSession(scanId: string): ScanSessionRecord {
  const now = new Date().toISOString();
  return {
    scanId,
    portalOrigin: 'https://www.ycombinator.com',
    portalUrl: 'https://www.ycombinator.com/jobs/',
    atsDetection: detectAtsPortal({ url: 'https://www.ycombinator.com/jobs/' }),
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

describe('Phase 10.7.1: Sitemap routing, XML parsing & repeated-page diagnostic accuracy', () => {
  it('1 & 2 & 12. Classifies /jobs/sitemap and /jobs/sitemap.xml as sitemap resources and never fetches them as job details', async () => {
    expect(isSitemapResourceUrl('https://www.ycombinator.com/jobs/sitemap')).toBe(true);
    expect(isSitemapResourceUrl('https://www.ycombinator.com/jobs/sitemap.xml')).toBe(true);
    expect(isSitemapResourceUrl('https://www.ycombinator.com/sitemap.xml')).toBe(true);
    expect(isSitemapResourceUrl('https://www.ycombinator.com/companies/coris/jobs/105-backend-engineer')).toBe(false);

    expect(
      validateJobCandidate({
        title: 'Sitemap',
        url: 'https://www.ycombinator.com/jobs/sitemap',
        urlKind: 'job_detail',
      }).classification,
    ).toBe('category_or_editorial');

    document.body.innerHTML = `
      <main>
        <a href="https://www.ycombinator.com/jobs/sitemap">Sitemap</a>
        <a href="https://www.ycombinator.com/jobs/sitemap.xml">XML Sitemap</a>
        <div class="job-card" data-job-id="105">
          <a href="https://www.ycombinator.com/companies/coris/jobs/105-backend-engineer">Backend Engineer</a>
          <div class="company">Coris</div>
          <div class="location">Remote</div>
        </div>
      </main>
    `;

    const snap = extractPageDomSnapshot(document, 'https://www.ycombinator.com/jobs/');
    expect(snap.candidates.map((c) => c.title)).toEqual(['Backend Engineer']);

    const session = buildYcSession('scan-sitemap-exclude');
    const fetchedUrls: string[] = [];
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      fetchedUrls.push(url);
      if (url.endsWith('/robots.txt')) return new Response('', { status: 404 });
      if (url.endsWith('/105-backend-engineer')) {
        return new Response(
          '<html><body><main><h1>Backend Engineer</h1><h2>Responsibilities</h2><ul><li>Build APIs.</li></ul><h2>Requirements</h2><ul><li>2+ years experience.</li></ul></main></body></html>',
          { status: 200, headers: { 'content-type': 'text/html' } },
        );
      }
      return new Response('', { status: 404 });
    });

    let persisted: readonly DiscoveredJobRecord[] = [];
    const completed = await runGenericPortalScan({
      initialSession: session,
      fetchFn,
      persistence: {
        saveSession: vi.fn(async () => {}),
        loadSession: vi.fn(async () => session),
        upsertJobsBatch: vi.fn(async (jobs) => {
          persisted = jobs;
        }),
        loadJobsForScan: vi.fn(async () => []),
      },
      tabDomBridge: {
        extractCurrentPage: vi.fn(async () => ({
          snapshot: snap,
          pagination: { kind: 'none' as const, label: null, nextPageUrl: null, confidence: 0, evidence: [] },
        })),
        advancePagination: vi.fn(async () => ({
          outcome: { action: 'none' as const, nextPageUrl: null, newCandidateCount: 0, controlUsed: null, stopReason: null },
          snapshot: snap,
          pagination: { kind: 'none' as const, label: null, nextPageUrl: null, confidence: 0, evidence: [] },
        })),
      },
    });

    expect(fetchedUrls).not.toContain('https://www.ycombinator.com/jobs/sitemap');
    expect(completed.jobsRetained).toBe(1);
    expect(persisted.every((j) => !isSitemapResourceUrl(j.originalUrl))).toBe(true);
  });

  it('3 & 4 & 5 & 8 & 11. Parses portal-relative /jobs/sitemap.xml, indexes, urlsets, namespaces, deduplicates & drops out-of-scope URLs', async () => {
    const namespacedIndex = `
      <?xml version="1.0" encoding="UTF-8"?>
      <sm:sitemapindex xmlns:sm="http://www.sitemaps.org/schemas/sitemap/0.9">
        <sm:sitemap><sm:loc>https://www.ycombinator.com/jobs/sitemap-part-1.xml</sm:loc></sm:sitemap>
        <sm:sitemap><sm:loc>https://evil.example.com/other.xml</sm:loc></sm:sitemap>
      </sm:sitemapindex>
    `.trim();
    const parsedIndex = parseSitemapXml(namespacedIndex, 'https://www.ycombinator.com');
    expect(parsedIndex.kind).toBe('sitemapindex');
    expect(parsedIndex.childSitemaps).toEqual(['https://www.ycombinator.com/jobs/sitemap-part-1.xml']);

    const urlsetXml = `
      <?xml version="1.0" encoding="UTF-8"?>
      <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        <url><loc>https://www.ycombinator.com/companies/coris/jobs/105-backend-engineer</loc></url>
        <url><loc>https://www.ycombinator.com/companies/coris/jobs/105-backend-engineer?utm_source=test</loc></url>
        <url><loc>https://external.example.com/jobs/999-remote-engineer</loc></url>
        <url><loc>https://www.ycombinator.com/jobs/sitemap.xml</loc></url>
      </urlset>
    `.trim();

    const res = await discoverJobUrlsFromSitemaps({
      portalOrigin: 'https://www.ycombinator.com',
      portalUrl: 'https://www.ycombinator.com/jobs/',
      fetchFn: vi.fn(async (input: RequestInfo | URL) => {
        const u = String(input);
        if (u === 'https://www.ycombinator.com/jobs/sitemap.xml') {
          return new Response(namespacedIndex, { status: 200, headers: { 'content-type': 'application/xml' } });
        }
        if (u === 'https://www.ycombinator.com/jobs/sitemap-part-1.xml') {
          return new Response(urlsetXml, { status: 200, headers: { 'content-type': 'application/xml' } });
        }
        return new Response('', { status: 404 });
      }),
    });

    expect(res.sitemapsInspected).toBe(2);
    expect(res.jobUrls).toHaveLength(1);
    expect(res.jobUrls[0]?.canonicalUrl).toBe(
      'https://www.ycombinator.com/companies/coris/jobs/105-backend-engineer',
    );
  });

  it('6 & 7 & 9. Rejects HTML responses, malformed XML, and robots.txt-disallowed sitemaps safely', async () => {
    const htmlRes = await discoverJobUrlsFromSitemaps({
      portalOrigin: 'https://www.ycombinator.com',
      portalUrl: 'https://www.ycombinator.com/jobs/',
      fetchFn: vi.fn(async () =>
        new Response('<!DOCTYPE html><html><body>Not XML</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        }),
      ),
    });
    expect(htmlRes.jobUrls).toHaveLength(0);
    expect(htmlRes.warnings.some((w) => w.includes('HTML'))).toBe(true);

    const malformedRes = await discoverJobUrlsFromSitemaps({
      portalOrigin: 'https://www.ycombinator.com',
      portalUrl: 'https://www.ycombinator.com/jobs/',
      fetchFn: vi.fn(async () =>
        new Response('<urlset><broken>', {
          status: 200,
          headers: { 'content-type': 'application/xml' },
        }),
      ),
    });
    expect(malformedRes.jobUrls).toHaveLength(0);
    expect(malformedRes.warnings.some((w) => w.includes('malformed'))).toBe(true);

    const fetchSpy = vi.fn(async () => new Response('<urlset></urlset>', { status: 200 }));
    const robotsBlocked = await discoverJobUrlsFromSitemaps({
      portalOrigin: 'https://www.ycombinator.com',
      portalUrl: 'https://www.ycombinator.com/jobs/',
      robotsTxt: 'User-agent: *\nDisallow: /jobs/sitemap.xml\nSitemap: https://www.ycombinator.com/jobs/sitemap.xml\n',
      fetchFn: fetchSpy,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(robotsBlocked.warnings.some((w) => w.includes('robots.txt'))).toBe(true);
  });

  it('10. Repeated pagination step does NOT double-count domDiagnostics.acceptedCount or rejectedByReason', async () => {
    document.body.innerHTML = `
      <main>
        <div class="job-card" data-job-id="105">
          <a href="https://www.ycombinator.com/companies/coris/jobs/105-backend-engineer">Backend Engineer</a>
          <div class="company">Coris</div>
          <div class="location">Remote</div>
        </div>
        <a href="https://www.ycombinator.com/companies/aviator">Aviator: Code review</a>
        <nav class="pagination"><button type="button" aria-label="Next page">Next</button></nav>
      </main>
    `;

    const snap = extractPageDomSnapshot(document, 'https://www.ycombinator.com/jobs/');
    const session = buildYcSession('scan-repeat-diag');
    const completed = await runGenericPortalScan({
      initialSession: session,
      fetchFn: vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).endsWith('/105-backend-engineer')) {
          return new Response(
            '<html><body><main><h1>Backend Engineer</h1><h2>Responsibilities</h2><ul><li>Build APIs.</li></ul><h2>Requirements</h2><ul><li>2+ years experience.</li></ul></main></body></html>',
            { status: 200, headers: { 'content-type': 'text/html' } },
          );
        }
        return new Response('', { status: 404 });
      }),
      persistence: {
        saveSession: vi.fn(async () => {}),
        loadSession: vi.fn(async () => session),
        upsertJobsBatch: vi.fn(async () => {}),
        loadJobsForScan: vi.fn(async () => []),
      },
      tabDomBridge: {
        extractCurrentPage: vi.fn(async () => ({
          snapshot: snap,
          pagination: { kind: 'next_link' as const, label: 'Next', nextPageUrl: null, confidence: 0.9, evidence: [] },
        })),
        advancePagination: vi.fn(async () => ({
          outcome: { action: 'dom_updated' as const, nextPageUrl: null, newCandidateCount: 0, controlUsed: 'Next', stopReason: null },
          snapshot: snap,
          pagination: { kind: 'next_link' as const, label: 'Next', nextPageUrl: null, confidence: 0.9, evidence: [] },
        })),
      },
    });

    expect(completed.domDiagnostics?.acceptedCount).toBe(1);
    expect(completed.domDiagnostics?.rejectedByReason.company_profile).toBe(
      snap.diagnostics?.rejectedByReason.company_profile,
    );
  });
});
