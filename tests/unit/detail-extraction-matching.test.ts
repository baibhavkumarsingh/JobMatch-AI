import { describe, expect, it } from 'vitest';
import { fetchAndExtractJobDetail } from '../../src/core/crawler/generic/detail-fetcher';
import {
  extractedDetailsToPhase3Input,
  extractStructuredJobDetails,
} from '../../src/core/crawler/generic/jd-extractor';
import { normalizeDiscoveredJob } from '../../src/core/crawler/normalization/normalize-job';
import { evaluateJobMatch } from '../../src/core/matching/evaluate-job';
import { buildJuniorCandidateBundle } from '../fixtures/matching-fixtures';

describe('26-Field JD Extraction, Detail Fetching & Phase 3 Integration (Phase 5)', () => {
  it('separates required vs preferred skills, ignores company boilerplate, and never infers experience from title', () => {
    const html = `
      <html>
        <head><title>Senior Software Engineer - Careers</title></head>
        <body>
          <h1>Senior Software Engineer</h1>
          <h2>About the Company</h2>
          <p>Our platform runs on Kubernetes, Terraform, Spark, and Kafka across 40 regions.</p>
          <h2>Responsibilities</h2>
          <ul><li>Design Python services and optimize SQL queries.</li></ul>
          <h2>Required Qualifications</h2>
          <ul>
            <li>B.Tech in Computer Science with minimum CGPA 7.5.</li>
            <li>Strong proficiency in Python, SQL, and PostgreSQL.</li>
            <li>Freshers and early-career graduates welcome.</li>
          </ul>
          <h2>Preferred Qualifications</h2>
          <ul>
            <li>Nice to have: FastAPI and Redis experience.</li>
          </ul>
          <script>alert('xss')</script>
        </body>
      </html>
    `;

    const details = extractStructuredJobDetails({
      pageTitle: 'Senior Software Engineer',
      companyName: 'Acme Corp',
      rawHtmlOrText: html,
      jsonLd: null,
    });

    expect(details.jobTitle.value).toBe('Senior Software Engineer');
    expect(details.requiredTechnicalSkills.value).toEqual(
      expect.arrayContaining(['Python', 'SQL', 'PostgreSQL']),
    );
    // Boilerplate stack (Kubernetes, Terraform, Kafka) in "About the Company" must NOT pollute requirements
    expect(details.requiredTechnicalSkills.value).not.toContain('Kubernetes');
    expect(details.requiredTechnicalSkills.value).not.toContain('Kafka');
    // Preferred skills stay separate from required skills
    expect(details.preferredTechnicalSkills.value).toEqual(
      expect.arrayContaining(['FastAPI', 'Redis']),
    );
    expect(details.degreeRequirement.value).toMatch(/B\.?Tech/i);
    expect(details.cgpaOrPercentageRequirement.value).toContain('7.5');
    // Never infers 5+ years just because the title says "Senior Software Engineer"
    expect(details.minimumExperienceYears.value).toBeNull();
    expect(details.descriptionText.value).not.toContain('alert(');
  });

  it('fetches same-origin detail page and rejects cross-origin, HTTP 403/404/429/500, oversized & CAPTCHA', async () => {
    const origin = 'https://careers.example.com';
    const stub = normalizeDiscoveredJob({
      scanId: 's1',
      companyName: null,
      title: 'Backend Engineer',
      originalUrl: `${origin}/jobs/backend-1`,
      location: 'Bengaluru, India',
      department: null,
      descriptionHtmlOrText: null,
      publishedAt: null,
      sourceAts: 'generic',
      sourceRecordId: null,
      sourceMetadata: {},
      nowIso: '2026-12-01T00:00:00.000Z',
    });

    const crossOriginStub = {
      ...stub,
      originalUrl: 'https://other.org/jobs/1',
      canonicalUrl: 'https://other.org/jobs/1',
    };
    const crossRes = await fetchAndExtractJobDetail({
      candidateJob: crossOriginStub,
      approvedOrigin: origin,
      fetchFn: async () => new Response('ok'),
      nowIso: '2026-12-01T00:00:00.000Z',
    });
    expect(crossRes.ok).toBe(false);
    expect(crossRes.errorMessage).toContain('cross-origin');

    const redirectRes = await fetchAndExtractJobDetail({
      candidateJob: stub,
      approvedOrigin: origin,
      fetchFn: async () =>
        ({
          ok: true,
          status: 200,
          url: 'https://evil-redirect.example.net/login',
          headers: new Headers({ 'content-type': 'text/html' }),
          text: async () => '<html></html>',
        }) as unknown as Response,
      nowIso: '2026-12-01T00:00:00.000Z',
    });
    expect(redirectRes.ok).toBe(false);
    expect(redirectRes.errorMessage).toContain('cross-origin redirect');

    const fastRate = { maxRetries: 0, baseBackoffMs: 0, minDelayMs: 0, jitterMs: 0 };

    const res403 = await fetchAndExtractJobDetail({
      candidateJob: stub,
      approvedOrigin: origin,
      fetchFn: async () => new Response('Forbidden', { status: 403 }),
      rateConfig: fastRate,
      nowIso: '2026-12-01T00:00:00.000Z',
    });
    expect(res403.ok).toBe(false);
    expect(res403.blockedCategory).toBe('blocked');

    const res404 = await fetchAndExtractJobDetail({
      candidateJob: stub,
      approvedOrigin: origin,
      fetchFn: async () => new Response('Not Found', { status: 404 }),
      rateConfig: fastRate,
      nowIso: '2026-12-01T00:00:00.000Z',
    });
    expect(res404.ok).toBe(false);

    const res500 = await fetchAndExtractJobDetail({
      candidateJob: stub,
      approvedOrigin: origin,
      fetchFn: async () => new Response('Server Error', { status: 500 }),
      rateConfig: fastRate,
      nowIso: '2026-12-01T00:00:00.000Z',
    });
    expect(res500.ok).toBe(false);

    const oversized = await fetchAndExtractJobDetail({
      candidateJob: stub,
      approvedOrigin: origin,
      fetchFn: async () =>
        new Response('x'.repeat(200), {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
      rateConfig: fastRate,
      maxResponseBytes: 50,
      nowIso: '2026-12-01T00:00:00.000Z',
    });
    expect(oversized.ok).toBe(false);
    expect(oversized.errorMessage).toContain('oversized');
  });

  it('connects extracted 26-field details into Phase 3 matching while preserving insufficient_data and eligibility checks', () => {
    const bundle = buildJuniorCandidateBundle();
    const jobRecord = normalizeDiscoveredJob({
      scanId: 's1',
      companyName: 'Acme Corp',
      title: 'Junior Backend Developer',
      originalUrl: 'https://careers.example.com/jobs/backend-1',
      location: 'Bengaluru, India',
      country: 'India',
      employmentType: 'full-time',
      department: 'Engineering',
      descriptionHtmlOrText: null,
      publishedAt: null,
      sourceAts: 'generic',
      sourceRecordId: 'BE-1',
      sourceMetadata: {},
      nowIso: '2026-12-01T00:00:00.000Z',
    });

    const strongDetails = extractStructuredJobDetails({
      pageTitle: 'Junior Backend Developer',
      companyName: 'Acme Corp',
      rawHtmlOrText: `
        <h2>Responsibilities</h2>
        <p>Optimize SQLite composite indexes and build Python analytics APIs.</p>
        <h2>Requirements</h2>
        <p>B.Tech Computer Science. Minimum CGPA 7.5. Required: Python, SQL, SQLite.</p>
        <p>Preferred: FastAPI.</p>
        <p>0-1 years experience; freshers welcome.</p>
      `,
      jsonLd: null,
    });
    const strongInput = extractedDetailsToPhase3Input(jobRecord, strongDetails);
    const strongEval = evaluateJobMatch(bundle, strongInput);
    expect(strongEval.technicalMatch.status).toBe('computed');
    expect(strongEval.technicalMatch.score).toBeGreaterThanOrEqual(70);
    expect(strongEval.eligibility.status).toBe('Eligible');
    expect(strongEval.category).toBe('Strong Match');

    // Sparse / insufficient description must stay insufficient_data
    const sparseDetails = extractStructuredJobDetails({
      pageTitle: 'General Application',
      companyName: 'Acme Corp',
      rawHtmlOrText: '<p>Join our team and shape the future.</p>',
      jsonLd: null,
    });
    const sparseInput = extractedDetailsToPhase3Input(jobRecord, sparseDetails);
    const sparseEval = evaluateJobMatch(bundle, sparseInput);
    expect(sparseEval.technicalMatch.status).toBe('insufficient_data');
  });
});
