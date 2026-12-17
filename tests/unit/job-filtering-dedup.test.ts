import { describe, expect, it } from 'vitest';
import { deduplicateDiscoveredJobs } from '../../src/core/crawler/deduplication/deduplicate-jobs';
import { applyJobFilters } from '../../src/core/crawler/filtering/job-filters';
import { normalizeDiscoveredJob } from '../../src/core/crawler/normalization/normalize-job';

const NOW = '2026-12-17T00:00:00.000Z';

describe('Job Filtering & Deduplication', () => {
  it('applies Worldwide + Full-time & Internship filters without filtering by job title', () => {
    const jobs = [
      normalizeDiscoveredJob({
        scanId: 's1',
        companyName: 'Acme',
        title: 'Senior Staff Distributed Systems Engineer', // senior title MUST be retained for later eligibility
        originalUrl: 'https://boards.greenhouse.io/acme/jobs/1',
        location: 'Berlin, Germany',
        employmentType: 'Full-time',
        department: 'Core',
        descriptionHtmlOrText: null,
        publishedAt: null,
        sourceAts: 'greenhouse',
        sourceRecordId: '1',
        sourceMetadata: {},
        nowIso: NOW,
      }),
      normalizeDiscoveredJob({
        scanId: 's1',
        companyName: 'Acme',
        title: 'Software Engineering Intern',
        originalUrl: 'https://boards.greenhouse.io/acme/jobs/2',
        location: 'Bengaluru, India',
        employmentType: 'Internship',
        department: 'Backend',
        descriptionHtmlOrText: null,
        publishedAt: null,
        sourceAts: 'greenhouse',
        sourceRecordId: '2',
        sourceMetadata: {},
        nowIso: NOW,
      }),
      normalizeDiscoveredJob({
        scanId: 's1',
        companyName: 'Acme',
        title: 'Short-term Contractor',
        originalUrl: 'https://boards.greenhouse.io/acme/jobs/3',
        location: 'Toronto, Canada',
        employmentType: 'Contract',
        department: 'Ops',
        descriptionHtmlOrText: null,
        publishedAt: null,
        sourceAts: 'greenhouse',
        sourceRecordId: '3',
        sourceMetadata: {},
        nowIso: NOW,
      }),
      normalizeDiscoveredJob({
        scanId: 's1',
        companyName: 'Acme',
        title: 'Graduate Engineer',
        originalUrl: 'https://boards.greenhouse.io/acme/jobs/4',
        location: 'London, United Kingdom',
        employmentType: null, // unknown employment type MUST be preserved
        department: 'Platform',
        descriptionHtmlOrText: null,
        publishedAt: null,
        sourceAts: 'greenhouse',
        sourceRecordId: '4',
        sourceMetadata: {},
        nowIso: NOW,
      }),
    ];

    const both = applyJobFilters(jobs, {
      country: 'Worldwide',
      employmentTypes: ['full-time', 'internship'],
      scopeMode: 'current_filters',
    });
    expect(both.retainedCount).toBe(3);
    expect(both.excludedCount).toBe(1);
    expect(both.jobs[0]?.retainedAfterFilter).toBe(true); // senior title retained!
    expect(both.jobs[2]?.retainedAfterFilter).toBe(false);
    expect(both.jobs[2]?.filterExclusionReasons[0]).toMatch(/employment type/i);
    expect(both.jobs[3]?.retainedAfterFilter).toBe(true); // unknown preserved!

    const internsOnly = applyJobFilters(jobs, {
      country: 'Worldwide',
      employmentTypes: ['internship'],
      scopeMode: 'current_filters',
    });
    expect(internsOnly.retainedCount).toBe(2); // internship + unknown

    const fullPortal = applyJobFilters(jobs, {
      country: 'India',
      employmentTypes: ['internship'],
      scopeMode: 'entire_accessible_portal',
    });
    expect(fullPortal.retainedCount).toBe(4);
  });

  it('deduplicates by sourceRecordId and canonicalUrl without merging distinct jobs with similar titles', () => {
    const j1 = normalizeDiscoveredJob({
      scanId: 's1',
      companyName: 'Acme',
      title: 'Software Engineer',
      originalUrl: 'https://boards.greenhouse.io/acme/jobs/10?utm_source=linkedin',
      location: 'San Francisco, USA',
      employmentType: 'Full-time',
      department: 'Core',
      descriptionHtmlOrText: null,
      publishedAt: null,
      sourceAts: 'greenhouse',
      sourceRecordId: '10',
      sourceMetadata: {},
      nowIso: NOW,
    });
    // Same sourceRecordId via different tracking URL -> duplicate
    const j1DupId = normalizeDiscoveredJob({
      scanId: 's1',
      companyName: 'Acme',
      title: 'Software Engineer',
      originalUrl: 'https://boards.greenhouse.io/acme/jobs/10?gh_src=x',
      location: 'San Francisco, USA',
      employmentType: 'Full-time',
      department: 'Core',
      descriptionHtmlOrText: null,
      publishedAt: null,
      sourceAts: 'greenhouse',
      sourceRecordId: '10',
      sourceMetadata: {},
      nowIso: NOW,
    });
    // Distinct job with identical title in different location & ID -> MUST NOT merge
    const j2Distinct = normalizeDiscoveredJob({
      scanId: 's1',
      companyName: 'Acme',
      title: 'Software Engineer',
      originalUrl: 'https://boards.greenhouse.io/acme/jobs/11',
      location: 'Bengaluru, India',
      employmentType: 'Full-time',
      department: 'Core',
      descriptionHtmlOrText: null,
      publishedAt: null,
      sourceAts: 'greenhouse',
      sourceRecordId: '11',
      sourceMetadata: {},
      nowIso: NOW,
    });
    // Missing sourceRecordId, exact same canonical URL -> duplicate
    const j3NoId = normalizeDiscoveredJob({
      scanId: 's1',
      companyName: 'Acme',
      title: 'Data Engineer',
      originalUrl: 'https://boards.greenhouse.io/acme/jobs/12/',
      location: 'Remote',
      employmentType: 'Full-time',
      department: 'Data',
      descriptionHtmlOrText: null,
      publishedAt: null,
      sourceAts: 'greenhouse',
      sourceRecordId: null,
      sourceMetadata: {},
      nowIso: NOW,
    });
    const j3NoIdDupUrl = normalizeDiscoveredJob({
      scanId: 's1',
      companyName: 'Acme',
      title: 'Data Engineer',
      originalUrl: 'https://boards.greenhouse.io/acme/jobs/12?utm_medium=web',
      location: 'Remote',
      employmentType: 'Full-time',
      department: 'Data',
      descriptionHtmlOrText: null,
      publishedAt: null,
      sourceAts: 'greenhouse',
      sourceRecordId: null,
      sourceMetadata: {},
      nowIso: NOW,
    });

    const dedup = deduplicateDiscoveredJobs([j1, j1DupId, j2Distinct, j3NoId, j3NoIdDupUrl]);
    expect(dedup.uniqueJobs).toHaveLength(3);
    expect(dedup.duplicateCount).toBe(2);
    expect(dedup.duplicateDetails.map((d) => d.reason)).toEqual([
      'source_record_id',
      'canonical_url',
    ]);
  });
});
