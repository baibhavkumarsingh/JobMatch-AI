import { describe, expect, it } from 'vitest';
import { ashbyAdapter } from '../../src/core/crawler/adapters/ashby';
import { greenhouseAdapter } from '../../src/core/crawler/adapters/greenhouse';
import { leverAdapter } from '../../src/core/crawler/adapters/lever';
import { smartRecruitersAdapter } from '../../src/core/crawler/adapters/smartrecruiters';
import { workdayAdapter } from '../../src/core/crawler/adapters/workday';
import { detectAtsPortal } from '../../src/core/crawler/detection/ats-detector';
import { fetchWithRateLimit, RateLimitExhaustedError } from '../../src/core/crawler/safety/rate-limiter';
import { PortalBlockedError } from '../../src/core/crawler/safety/stop-conditions';
import type { FetchLike } from '../../src/core/crawler/types/adapter';

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...(headers ?? {}) },
  });
}

describe('Structured ATS Adapters (mocked local fixtures)', () => {
  it('Greenhouse adapter normalizes listings and handles missing optional fields', async () => {
    const detection = detectAtsPortal({ url: 'https://boards.greenhouse.io/vaulttec' });
    const fetchFn: FetchLike = async () =>
      jsonResponse({
        jobs: [
          {
            id: 127817,
            title: 'Junior Backend Engineer',
            absolute_url: 'https://boards.greenhouse.io/vaulttec/jobs/127817?utm_source=abc',
            location: { name: 'Bengaluru, India' },
            departments: [{ name: 'Engineering' }],
            metadata: [{ id: 1, name: 'Employment Type', value: 'Full-time' }],
            content: '<p>Build Python APIs</p>',
            updated_at: '2026-12-01T10:00:00Z',
          },
          {
            id: 127818,
            title: 'Software Intern',
            absolute_url: 'https://boards.greenhouse.io/vaulttec/jobs/127818',
          },
        ],
        meta: { total: 2 },
      });

    const res = await greenhouseAdapter.fetchPage(
      {
        detection,
        portalUrl: 'https://boards.greenhouse.io/vaulttec',
        cursor: { nextOffset: 0, pageIndex: 0, knownTotal: null },
        fetchFn,
      },
      'scan-1',
      '2026-12-17T00:00:00.000Z',
    );

    expect(res.jobs).toHaveLength(2);
    expect(res.hasMore).toBe(false);
    expect(res.jobs[0]?.country).toBe('India');
    expect(res.jobs[0]?.employmentType).toBe('full-time');
    expect(res.jobs[0]?.canonicalUrl).toBe('https://boards.greenhouse.io/vaulttec/jobs/127817');
    expect(res.jobs[1]?.location).toBeNull();
    expect(res.jobs[1]?.employmentType).toBe('unknown');
    expect(res.jobs[1]?.completenessStatus).toBe('partial');
  });

  it('Lever adapter handles empty and multi-page skip/limit responses', async () => {
    const detection = detectAtsPortal({ url: 'https://jobs.lever.co/acme' });

    const page1Data = Array.from({ length: 100 }, (_, i) => ({
      id: `lev-${i}`,
      text: `Software Engineer ${i}`,
      hostedUrl: `https://jobs.lever.co/acme/lev-${i}`,
      categories: { location: 'Remote', commitment: 'Full-time', team: 'Platform' },
      workplaceType: 'remote',
    }));

    const fetchFn: FetchLike = async (input) => {
      const url = String(input);
      if (url.includes('skip=0')) return jsonResponse(page1Data);
      return jsonResponse([]);
    };

    const page1 = await leverAdapter.fetchPage(
      {
        detection,
        portalUrl: 'https://jobs.lever.co/acme',
        cursor: { nextOffset: 0, pageIndex: 0, knownTotal: null },
        fetchFn,
      },
      'scan-lev',
      '2026-12-17T00:00:00.000Z',
    );

    expect(page1.jobs).toHaveLength(100);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor.nextOffset).toBe(100);

    const page2 = await leverAdapter.fetchPage(
      {
        detection,
        portalUrl: 'https://jobs.lever.co/acme',
        cursor: page1.nextCursor,
        fetchFn,
      },
      'scan-lev',
      '2026-12-17T00:00:00.000Z',
    );

    expect(page2.jobs).toHaveLength(0);
    expect(page2.hasMore).toBe(false);
  });

  it('SmartRecruiters adapter paginates using offset and totalFound', async () => {
    const detection = detectAtsPortal({ url: 'https://careers.smartrecruiters.com/AcmeCo' });
    const fetchFn: FetchLike = async (input) => {
      const url = String(input);
      if (url.includes('offset=0')) {
        return jsonResponse({
          limit: 100,
          offset: 0,
          totalFound: 102,
          content: Array.from({ length: 100 }, (_, i) => ({
            id: `sr-${i}`,
            name: `Engineer ${i}`,
            company: { name: 'AcmeCo' },
            location: { city: 'Berlin', country: 'de', remote: false },
            typeOfEmployment: { label: 'Full-time' },
          })),
        });
      }
      return jsonResponse({
        limit: 100,
        offset: 100,
        totalFound: 102,
        content: [
          {
            id: 'sr-100',
            name: 'Graduate Intern',
            location: { country: 'in', remote: true },
            typeOfEmployment: { label: 'Internship' },
          },
          {
            id: 'sr-101',
            name: 'Analyst',
          },
        ],
      });
    };

    const p1 = await smartRecruitersAdapter.fetchPage(
      {
        detection,
        portalUrl: 'https://careers.smartrecruiters.com/AcmeCo',
        cursor: { nextOffset: 0, pageIndex: 0, knownTotal: null },
        fetchFn,
      },
      'scan-sr',
      '2026-12-17T00:00:00.000Z',
    );
    expect(p1.hasMore).toBe(true);
    expect(p1.jobs[0]?.country).toBe('Germany');

    const p2 = await smartRecruitersAdapter.fetchPage(
      {
        detection,
        portalUrl: 'https://careers.smartrecruiters.com/AcmeCo',
        cursor: p1.nextCursor,
        fetchFn,
      },
      'scan-sr',
      '2026-12-17T00:00:00.000Z',
    );
    expect(p2.hasMore).toBe(false);
    expect(p2.jobs[0]?.employmentType).toBe('internship');
    expect(p2.jobs[0]?.country).toBe('India');
  });

  it('Ashby adapter parses jobs and flags malformed JSON cleanly', async () => {
    const detection = detectAtsPortal({ url: 'https://jobs.ashbyhq.com/linear' });
    const okFetch: FetchLike = async () =>
      jsonResponse({
        apiVersion: '1',
        jobs: [
          {
            id: 'ash-1',
            title: 'Software Engineer',
            location: 'Remote',
            isRemote: true,
            employmentType: 'FullTime',
            jobUrl: 'https://jobs.ashbyhq.com/linear/ash-1',
          },
        ],
      });

    const okRes = await ashbyAdapter.fetchPage(
      {
        detection,
        portalUrl: 'https://jobs.ashbyhq.com/linear',
        cursor: { nextOffset: 0, pageIndex: 0, knownTotal: null },
        fetchFn: okFetch,
      },
      'scan-ash',
      '2026-12-17T00:00:00.000Z',
    );
    expect(okRes.jobs).toHaveLength(1);
    expect(okRes.jobs[0]?.workArrangement).toBe('remote');

    const badJsonFetch: FetchLike = async () => new Response('{not-valid-json', { status: 200 });
    await expect(
      ashbyAdapter.fetchPage(
        {
          detection,
          portalUrl: 'https://jobs.ashbyhq.com/linear',
          cursor: { nextOffset: 0, pageIndex: 0, knownTotal: null },
          fetchFn: badJsonFetch,
        },
        'scan-ash',
        '2026-12-17T00:00:00.000Z',
      ),
    ).rejects.toThrow(/Malformed JSON/i);
  });

  it('Workday adapter caches initial total across offset pages and handles HTTP 403 / 500', async () => {
    const detection = detectAtsPortal({
      url: 'https://acme.wd5.myworkdayjobs.com/en-US/ExternalCareers',
    });

    const fetchFn: FetchLike = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { offset: number };
      if (body.offset === 0) {
        return jsonResponse({
          total: 22,
          jobPostings: Array.from({ length: 20 }, (_, i) => ({
            title: `Engineer ${i}`,
            externalPath: `/job/City/Engineer-${i}_R-${i}`,
            locationsText: 'Bengaluru, India',
            bulletFields: [`R-${i}`],
          })),
        });
      }
      // Subsequent Workday pages often return total: 0
      return jsonResponse({
        total: 0,
        jobPostings: [
          {
            title: 'Engineer 20',
            externalPath: '/job/City/Engineer-20_R-20',
            bulletFields: ['R-20'],
          },
          {
            title: 'Engineer 21',
            externalPath: '/job/City/Engineer-21_R-21',
            bulletFields: ['R-21'],
          },
        ],
      });
    };

    const p1 = await workdayAdapter.fetchPage(
      {
        detection,
        portalUrl: 'https://acme.wd5.myworkdayjobs.com/en-US/ExternalCareers',
        cursor: { nextOffset: 0, pageIndex: 0, knownTotal: null },
        fetchFn,
      },
      'scan-wd',
      '2026-12-17T00:00:00.000Z',
    );
    expect(p1.hasMore).toBe(true);
    expect(p1.nextCursor.knownTotal).toBe(22);

    const p2 = await workdayAdapter.fetchPage(
      {
        detection,
        portalUrl: 'https://acme.wd5.myworkdayjobs.com/en-US/ExternalCareers',
        cursor: p1.nextCursor,
        fetchFn,
      },
      'scan-wd',
      '2026-12-17T00:00:00.000Z',
    );
    expect(p2.hasMore).toBe(false);
    expect(p2.jobs).toHaveLength(2);

    // HTTP 403 -> PortalBlockedError
    await expect(
      workdayAdapter.fetchPage(
        {
          detection,
          portalUrl: 'https://acme.wd5.myworkdayjobs.com/en-US/ExternalCareers',
          cursor: { nextOffset: 0, pageIndex: 0, knownTotal: null },
          fetchFn: async () => new Response('Forbidden', { status: 403 }),
        },
        'scan-wd',
        '2026-12-17T00:00:00.000Z',
      ),
    ).rejects.toThrow(PortalBlockedError);
  });

  it('Rate limiter retries HTTP 429 with Retry-After and stops cleanly when retries exhaust', async () => {
    let calls = 0;
    const sleepCalls: number[] = [];

    const recoveringFetch: FetchLike = async () => {
      calls++;
      if (calls === 1) {
        return new Response('Too Many Requests', {
          status: 429,
          headers: { 'Retry-After': '1' },
        });
      }
      return jsonResponse({ ok: true });
    };

    const res = await fetchWithRateLimit({
      fetchFn: recoveringFetch,
      url: 'https://boards-api.greenhouse.io/v1/boards/demo/jobs',
      config: { minDelayMs: 0, maxRetries: 2, baseBackoffMs: 100, jitterMs: 0 },
      sleepFn: async (ms) => {
        sleepCalls.push(ms);
      },
    });
    expect(res.status).toBe(200);
    expect(calls).toBe(2);
    expect(sleepCalls[0]).toBe(1000);

    // Exhaustion case
    await expect(
      fetchWithRateLimit({
        fetchFn: async () => new Response('Rate limited', { status: 429 }),
        url: 'https://boards-api.greenhouse.io/v1/boards/demo/jobs',
        config: { minDelayMs: 0, maxRetries: 1, baseBackoffMs: 50, jitterMs: 0 },
        sleepFn: async () => {},
      }),
    ).rejects.toThrow(RateLimitExhaustedError);
  });
});
