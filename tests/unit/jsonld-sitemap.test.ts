import { describe, expect, it } from 'vitest';
import { parseJobPostingJsonLd } from '../../src/core/crawler/generic/jsonld-parser';
import {
  discoverJobUrlsFromSitemaps,
  extractSitemapsFromRobotsTxt,
  parseSitemapXml,
  scoreJobUrlCandidate,
} from '../../src/core/crawler/generic/sitemap-parser';

describe('JSON-LD JobPosting Parser (Phase 5)', () => {
  const pageUrl = 'https://careers.example.com/jobs';

  it('parses a single JobPosting with relative URL and structured salary/location', () => {
    const raw = JSON.stringify({
      '@context': 'https://schema.org/',
      '@type': 'JobPosting',
      title: 'Associate Software Engineer',
      url: '/jobs/associate-se-101',
      datePosted: '2026-11-01',
      validThrough: '2026-12-31',
      employmentType: 'FULL_TIME',
      hiringOrganization: { '@type': 'Organization', name: 'ExampleTech' },
      jobLocation: {
        '@type': 'Place',
        address: {
          '@type': 'PostalAddress',
          addressLocality: 'Bengaluru',
          addressRegion: 'KA',
          addressCountry: 'IN',
        },
      },
      baseSalary: {
        '@type': 'MonetaryAmount',
        currency: 'INR',
        value: { '@type': 'QuantitativeValue', minValue: 800000, maxValue: 1200000, unitText: 'YEAR' },
      },
      identifier: { '@type': 'PropertyValue', value: 'REQ-101' },
      description: '<p>Required: Python and PostgreSQL.</p>',
    });

    const res = parseJobPostingJsonLd([raw], pageUrl);
    expect(res.malformedBlocks).toBe(0);
    expect(res.nonJobBlocks).toBe(0);
    expect(res.postings).toHaveLength(1);
    expect(res.postings[0]!.url).toBe('https://careers.example.com/jobs/associate-se-101');
    expect(res.postings[0]!.hiringOrganizationName).toBe('ExampleTech');
    expect(res.postings[0]!.country).toBe('IN');
    expect(res.postings[0]!.baseSalary).toContain('800000-1200000');
    expect(res.postings[0]!.identifier).toBe('REQ-101');
  });

  it('supports multiple JobPosting objects in arrays and @graph while ignoring non-job & malformed blocks', () => {
    const arrayBlock = JSON.stringify([
      { '@type': 'Organization', name: 'ExampleTech' },
      { '@type': 'JobPosting', title: 'Backend Intern', url: '/openings/intern-1' },
      { '@type': 'JobPosting', title: 'Platform Engineer' }, // missing optional url/salary/location
    ]);
    const graphBlock = JSON.stringify({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'WebSite', name: 'Careers' },
        { '@type': 'JobPosting', title: 'Cloud Developer', url: 'https://careers.example.com/jobs/cloud-2' },
      ],
    });
    const nonJobOnlyBlock = JSON.stringify({ '@type': 'Organization', name: 'ExampleTech' });
    const malformed = '{ invalid json: [}';

    const res = parseJobPostingJsonLd([arrayBlock, graphBlock, nonJobOnlyBlock, malformed], pageUrl);
    expect(res.malformedBlocks).toBe(1);
    expect(res.nonJobBlocks).toBe(1);
    expect(res.postings.map((p) => p.title)).toEqual([
      'Backend Intern',
      'Platform Engineer',
      'Cloud Developer',
    ]);
    expect(res.postings[1]!.url).toBeNull();
    expect(res.postings[1]!.hiringOrganizationName).toBeNull();
  });
});

describe('Bounded Sitemap Discovery (Phase 5)', () => {
  const origin = 'https://careers.example.com';

  it('extracts same-origin Sitemap declarations from robots.txt and ignores cross-origin sitemaps', () => {
    const robots = [
      'User-agent: *',
      'Disallow: /admin',
      'Sitemap: /jobs-sitemap.xml',
      'Sitemap: https://careers.example.com/engineering-sitemap.xml',
      'Sitemap: https://evil-other.example.org/sitemap.xml',
    ].join('\n');

    const extracted = extractSitemapsFromRobotsTxt(robots, origin);
    expect(extracted).toEqual([
      'https://careers.example.com/jobs-sitemap.xml',
      'https://careers.example.com/engineering-sitemap.xml',
    ]);
  });

  it('traverses sitemapindex and multi-file urlset while filtering non-job URLs', async () => {
    const mockFetch = async (input: RequestInfo | URL): Promise<Response> => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === `${origin}/sitemap_index.xml`) {
        return new Response(
          `<?xml version="1.0" encoding="UTF-8"?>
           <sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
             <sitemap><loc>${origin}/sitemap-jobs.xml</loc></sitemap>
             <sitemap><loc>https://unrelated.example.net/sitemap-other.xml</loc></sitemap>
           </sitemapindex>`,
          { status: 200 },
        );
      }
      if (url === `${origin}/sitemap-jobs.xml`) {
        return new Response(
          `<?xml version="1.0" encoding="UTF-8"?>
           <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
             <url><loc>${origin}/jobs/software-engineer-1</loc></url>
             <url><loc>${origin}/jobs/software-engineer-1?utm_source=feed</loc></url>
             <url><loc>${origin}/blog/company-picnic</loc></url>
             <url><loc>${origin}/careers/backend-intern-2026</loc></url>
           </urlset>`,
          { status: 200 },
        );
      }
      return new Response('Not found', { status: 404 });
    };

    const result = await discoverJobUrlsFromSitemaps({
      portalOrigin: origin,
      robotsTxt: `Sitemap: ${origin}/sitemap_index.xml`,
      fetchFn: mockFetch,
    });

    expect(result.sitemapsInspected).toBe(2);
    expect(result.jobUrls.map((j) => j.canonicalUrl)).toEqual([
      `${origin}/jobs/software-engineer-1`,
      `${origin}/careers/backend-intern-2026`,
    ]);
    expect(scoreJobUrlCandidate(`${origin}/blog/engineering-culture`)).toBeLessThan(0);
  });

  it('handles malformed XML, oversized sitemap headers, and strict file/URL limits', async () => {
    expect(() => parseSitemapXml('<urlset><broken>', origin)).toThrow(/Malformed XML/);

    const mockFetch = async (input: RequestInfo | URL): Promise<Response> => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('oversized')) {
        return new Response('<urlset/>', {
          status: 200,
          headers: { 'content-length': String(10 * 1024 * 1024) },
        });
      }
      if (url.includes('malformed')) {
        return new Response('<not-valid-xml>', { status: 200 });
      }
      return new Response(
        `<urlset>
           <url><loc>${origin}/jobs/role-1</loc></url>
           <url><loc>${origin}/jobs/role-2</loc></url>
           <url><loc>${origin}/jobs/role-3</loc></url>
         </urlset>`,
        { status: 200 },
      );
    };

    const limited = await discoverJobUrlsFromSitemaps({
      portalOrigin: origin,
      robotsTxt: [
        `Sitemap: ${origin}/jobs-oversized.xml`,
        `Sitemap: ${origin}/jobs-malformed.xml`,
        `Sitemap: ${origin}/jobs-good.xml`,
      ].join('\n'),
      fetchFn: mockFetch,
      limits: { maxUrlsInspected: 2, maxSitemapFiles: 5 },
    });

    expect(limited.truncatedByLimits).toBe(true);
    expect(limited.urlsInspected).toBe(2);
    expect(limited.jobUrls).toHaveLength(2);
    expect(limited.warnings.length).toBeGreaterThanOrEqual(2);
  });
});
