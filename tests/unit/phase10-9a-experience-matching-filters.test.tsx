import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { JobResultsDashboard } from '../../src/components/dashboard/JobResultsDashboard';
import { extractStructuredJobDetails, sanitizeJobHtmlToLines } from '../../src/core/crawler/generic/jd-extractor';
import type { DiscoveredJobRecord } from '../../src/core/crawler/types/job';
import { evaluateJobMatch } from '../../src/core/matching/evaluate-job';
import {
  extractStructuredExperience,
  hasExperienceRequirementSignal,
} from '../../src/core/matching/extraction/experience-intelligence';
import { evaluateAndRankDiscoveredJobs } from '../../src/core/matching/job-evaluation-service';
import { extractCanonicalSkillsFromText } from '../../src/core/matching/taxonomy/normalizer';
import { bucketizeEvaluatedJobs, filterEvaluatedJobs } from '../../src/core/results/results-filter';
import {
  DEFAULT_RESULTS_FILTER_CRITERIA,
  type ResultsFilterCriteria,
} from '../../src/core/results/types';
import type { CandidateProfileBundle, ParsedDocument } from '../../src/core/types/resume';
import { extractCandidateProfileAndLedger } from '../../src/core/resume/profile-extractor';
import { JobMatchDatabase } from '../../src/storage/database';
import {
  loadCandidatePreferences,
  saveSearchExperienceBands,
} from '../../src/storage/preferences-repository';

function makeFresherFullStackCandidate(): CandidateProfileBundle {
  const now = '2026-12-19T00:00:00.000Z';
  const lines = [
    { text: 'Aarav Sharma', pageNumber: 1, location: 'PDF · Page 1' },
    { text: 'Bengaluru, India', pageNumber: 1, location: 'PDF · Page 1' },
    { text: 'Education', pageNumber: 1, location: 'PDF · Page 1' },
    { text: 'B.Tech Computer Science, Graduation 2025, CGPA: 8.4/10', pageNumber: 1, location: 'PDF · Page 1' },
    { text: 'Technical Skills', pageNumber: 1, location: 'PDF · Page 1' },
    { text: 'Python, JavaScript, TypeScript, SQL, React, Express.js, Node.js, FastAPI, PostgreSQL, Docker, REST APIs', pageNumber: 1, location: 'PDF · Page 1' },
    { text: 'Projects', pageNumber: 1, location: 'PDF · Page 1' },
    { text: 'Food-Share', pageNumber: 1, location: 'PDF · Page 1' },
    {
      text: '• Built a full-stack web application using React, Express.js, Node.js, and MongoDB to coordinate food donations and alert notifications.',
      pageNumber: 1,
      location: 'PDF · Page 1',
    },
    { text: 'API-Monitor', pageNumber: 1, location: 'PDF · Page 1' },
    {
      text: '• Developed Python and FastAPI backend service with PostgreSQL and Docker for endpoint health checks and alert monitoring.',
      pageNumber: 1,
      location: 'PDF · Page 1',
    },
  ];
  const doc: ParsedDocument = {
    fileType: 'pdf',
    parserEngine: 'pdfjs-dist',
    pageCount: 1,
    extractedCharCount: lines.map((l) => l.text).join(' ').length,
    isLikelyScanned: false,
    warnings: [],
    lines,
  };
  const payload = extractCandidateProfileAndLedger(doc);
  const profileId = 'cand-fresher-10-9a';
  const documentId = 'doc-fresher-10-9a';
  return {
    profile: {
      id: profileId,
      documentId,
      schemaVersion: 1,
      createdAt: now,
      updatedAt: now,
      fields: payload.fields,
    },
    document: {
      id: documentId,
      fileName: 'fresher_swe.pdf',
      fileType: 'pdf',
      mimeType: 'application/pdf',
      fileSizeBytes: 24576,
      pageCount: 1,
      extractedCharCount: doc.extractedCharCount,
      isLikelyScanned: false,
      uploadedAt: now,
    },
    extraction: {
      id: 'ext-fresher-10-9a',
      profileId,
      documentId,
      parserEngine: 'pdfjs-dist',
      warnings: [],
      extractedAt: now,
      lastReviewedAt: now,
      profileSchemaVersion: 1,
    },
    skillEvidence: payload.skillEvidence.map((s) => ({
      ...s,
      profileId,
      updatedAt: now,
    })),
  };
}

function makeDiscoveredJob(
  id: string,
  title: string,
  description: string,
  overrides: Partial<DiscoveredJobRecord> = {},
): DiscoveredJobRecord {
  const now = '2026-12-19T00:00:00.000Z';
  const details = extractStructuredJobDetails({
    pageTitle: title,
    companyName: overrides.companyName ?? 'Example Corp',
    rawHtmlOrText: description,
  });

  return {
    id,
    scanId: 'scan-10-9a',
    sourceAts: 'unknown',
    sourceRecordId: id,
    canonicalUrl: `https://careers.example.com/jobs/${id}`,
    originalUrl: `https://careers.example.com/jobs/${id}`,
    title,
    companyName: overrides.companyName ?? 'Example Corp',
    location: overrides.location ?? 'Bengaluru, India',
    country: overrides.country ?? 'India',
    workArrangement: overrides.workArrangement ?? 'onsite',
    department: null,
    employmentType: overrides.employmentType ?? 'full-time',
    publishedAt: now,
    description,
    completenessStatus: 'complete',
    urlKind: 'job_detail',
    sourceMetadata: {},
    firstDiscoveredAt: now,
    lastSeenAt: now,
    retainedAfterFilter: true,
    filterExclusionReasons: [],
    extractedDetails: details,
    ...overrides,
  };
}

describe('Phase 10.9A: Skill Extraction, JD Chrome Filtering, Structured Experience & Search Filters', () => {
  it('Part 2: eliminates English-word false positives while preserving legitimate technical aliases', () => {
    // False positives must NOT be extracted
    expect(extractCanonicalSkillsFromText('React quickly to alarms during power events.')).toEqual([]);
    expect(extractCanonicalSkillsFromText('Express ideas clearly to stakeholders.')).toEqual([]);
    expect(extractCanonicalSkillsFromText('Take adequate rest between shifts.')).toEqual([]);
    expect(extractCanonicalSkillsFromText('Go to the security desk and inspect for rust on metal racks.')).toEqual([]);
    expect(extractCanonicalSkillsFromText('Monitor cluster node failures in the data center.')).toEqual([]);

    // Legitimate technical references (including lowercase) MUST still match
    expect(extractCanonicalSkillsFromText('Experience with react and express.').map((m) => m.canonical)).toEqual(
      expect.arrayContaining(['React', 'Express']),
    );
    expect(extractCanonicalSkillsFromText('Develop applications using react.js.').map((m) => m.canonical)).toContain(
      'React',
    );
    expect(extractCanonicalSkillsFromText('Build REST APIs and microservices.').map((m) => m.canonical)).toContain(
      'REST APIs',
    );
    expect(
      extractCanonicalSkillsFromText('Experience with express.js and node.js.').map((m) => m.canonical),
    ).toEqual(expect.arrayContaining(['Express', 'Node.js']));
    expect(extractCanonicalSkillsFromText('Build mobile apps with React Native.').map((m) => m.canonical)).toEqual([
      'React Native',
    ]);
    expect(
      extractCanonicalSkillsFromText('Proficient in C, Go, Python, JavaScript, TypeScript, and Node.js.').map(
        (m) => m.canonical,
      ),
    ).toEqual(expect.arrayContaining(['C', 'Go', 'Python', 'JavaScript', 'TypeScript', 'Node.js']));
  });

  it('Part 3: strips navigation, headers, footers, and cookie notices while retaining JD content', () => {
    const html = `
      <header><nav><a href="/">Home</a><p>Skip to main content</p></nav></header>
      <div class="cookie-banner"><p>Accept all cookies</p></div>
      <main>
        <h1>Backend Software Engineer</h1>
        <h2>Requirements</h2>
        <ul>
          <li>3+ years of Python experience</li>
          <li>Experience with FastAPI and PostgreSQL</li>
        </ul>
      </main>
      <footer><p>Built with React and Express</p></footer>
    `;
    const lines = sanitizeJobHtmlToLines(html);
    expect(lines.join(' ')).toContain('Backend Software Engineer');
    expect(lines.join(' ')).toContain('3+ years of Python experience');
    expect(lines.join(' ')).not.toContain('Accept all cookies');
    expect(lines.join(' ')).not.toContain('Built with React and Express');
  });

  it('Part 4 & 7: 30+ experience statements regression corpus distinguishes overall, domain, tech-specific, fresher, preferred, conflicts, and non-requirements', () => {
    const overallCases = [
      { text: '7+ years of experience', min: 7 },
      { text: 'Minimum 2 years of experience', min: 2 },
      { text: 'At least 3 years of professional experience', min: 3 },
      { text: '0–2 years of experience', min: 0, max: 2 },
      { text: '3–5 years of relevant experience', min: 3, max: 5 },
      { text: '4+ years of industry experience', min: 4 },
      { text: '2 to 4 years of work experience', min: 2, max: 4 },
      { text: 'Minimum of 1 year of professional experience', min: 1 },
    ];
    for (const c of overallCases) {
      const res = extractStructuredExperience([c.text]);
      expect(res.overallMinYears, c.text).toBe(c.min);
      if (c.max !== undefined) expect(res.overallMaxYears, c.text).toBe(c.max);
    }

    // Tech-specific must NOT overwrite overall industry years
    const pyOnly = extractStructuredExperience(['3+ years of Python experience']);
    expect(pyOnly.overallMinYears).toBeNull();
    expect(pyOnly.skillSpecificExperience[0]).toMatchObject({ skill: 'Python', minYears: 3 });

    const py5Only = extractStructuredExperience(['5+ years of Python experience']);
    expect(py5Only.overallMinYears).toBeNull();
    expect(py5Only.skillSpecificExperience[0]).toMatchObject({ skill: 'Python', minYears: 5 });

    // Professional + tech combined sets BOTH
    const profPy = extractStructuredExperience(['3+ years of professional Python development']);
    expect(profPy.overallMinYears).toBe(3);
    expect(profPy.skillSpecificExperience[0]).toMatchObject({ skill: 'Python', minYears: 3 });

    // Overall + separate tech clause
    const mlCombo = extractStructuredExperience(['7+ years of experience, including 3+ years in ML']);
    expect(mlCombo.overallMinYears).toBe(7);
    expect(mlCombo.relevantDomainExperience).toMatchObject({ domain: 'Machine Learning', minYears: 3 });

    // Industry overall with unmeasured skill mention
    const indWithPy = extractStructuredExperience(['5+ years in the industry with Python experience']);
    expect(indWithPy.overallMinYears).toBe(5);
    expect(indWithPy.skillSpecificExperience).toHaveLength(0);

    // Relevant domain experience without overall years
    const dsExp = extractStructuredExperience(['7+ years of experience in data science']);
    expect(dsExp.overallMinYears).toBeNull();
    expect(dsExp.relevantDomainExperience).toMatchObject({ domain: 'data science', minYears: 7 });

    const backendExp = extractStructuredExperience(['3+ years building backend systems']);
    expect(backendExp.overallMinYears).toBeNull();
    expect(backendExp.relevantDomainExperience).toMatchObject({ domain: 'Backend development', minYears: 3 });

    const swe1Plus = extractStructuredExperience(['1+ years of software development']);
    expect(swe1Plus.overallMinYears).toBeNull();
    expect(swe1Plus.relevantDomainExperience?.minYears).toBe(1);

    // Fresher / graduate acceptance (6 phrases)
    const fresherPhrases = [
      'Fresh graduates welcome',
      'Recent graduates encouraged to apply',
      'No prior experience required',
      'Graduate engineer trainee',
      'Entry-level candidates',
      'Campus hiring for 2025 graduates',
    ];
    for (const phrase of fresherPhrases) {
      const res = extractStructuredExperience([phrase]);
      expect(res.acceptsFresherOrGraduate, phrase).toBe(true);
    }

    // Preferred vs mandatory (2 phrases)
    const pref1 = extractStructuredExperience(['Experience preferred but not mandatory']);
    expect(pref1.classification).toBe('preferred');
    const pref2 = extractStructuredExperience(['2+ years of Docker preferred']);
    expect(pref2.classification).toBe('preferred');

    // Conflicting statements (2 phrases)
    const conflict = extractStructuredExperience([
      '0–2 years of experience',
      '5+ years of professional experience required',
    ]);
    expect(conflict.hasConflictingStatements).toBe(true);

    // False-positive company-history numbers (5 phrases)
    const nonReqs = [
      'Founded 10 years ago',
      '10 years of company history',
      '5-year warranty on hardware',
      '24/7 operations support',
      '100+ years of company experience',
    ];
    for (const nr of nonReqs) {
      expect(hasExperienceRequirementSignal(nr), nr).toBe(false);
      const res = extractStructuredExperience([nr]);
      expect(res.isUnspecified, nr).toBe(true);
    }
  });

  it('Part 5 & 7: 8-role forensic evaluation corpus eliminates the 77% DCO false positive and preserves accurate matching', () => {
    const candidate = makeFresherFullStackCandidate();

    // 1. Graduate Software Engineer
    const gradSwe = evaluateJobMatch(candidate, {
      title: 'Graduate Software Engineer',
      responsibilities: ['Build web APIs and database services using Python, React, and FastAPI'],
      rawText: [
        'Requirements:',
        'Fresh graduates welcome (0-2 years of experience)',
        'Proficient in Python, React, and FastAPI',
      ].join('\n'),
    });
    expect(gradSwe.eligibility.status).toBe('Eligible');
    expect(gradSwe.technicalMatch.score).toBeGreaterThanOrEqual(65);

    // 2. Senior SDE (7+ years)
    const seniorSde = evaluateJobMatch(candidate, {
      title: 'Senior Software Development Engineer',
      rawText: [
        'Requirements:',
        '7+ years of experience',
        'Python and PostgreSQL required',
      ].join('\n'),
    });
    expect(seniorSde.eligibility.status).toBe('Not Eligible');
    expect(seniorSde.category).toBe('Not Eligible / Poor Match');

    // 3. Senior Data Center Operations Technician (exact Phase 10.8 reproduction)
    const dco = evaluateJobMatch(candidate, {
      title: 'Senior Data Center Operations Technician, Data Center Operations (DCO)',
      company: 'ADSIPL - Maharashtra',
      rawText: [
        'Responsibilities:',
        'React quickly to alarms and electrical incidents in the data center.',
        'Express ideas clearly with facility engineers and take adequate rest between shifts.',
        'Requirements:',
        '5+ years of experience in critical facility HVAC, UPS, and generator maintenance.',
      ].join('\n'),
    });
    expect(dco.technicalMatch.requirementExplanations.some((e) => e.normalizedSkill === 'React')).toBe(
      false,
    );
    expect(dco.technicalMatch.status).toBe('insufficient_data');
    expect(dco.technicalMatch.score).toBeNull();
    expect(dco.eligibility.status).toBe('Not Eligible');

    // 4. Python Backend Developer (1+ years of software development)
    const pyDetails = extractStructuredJobDetails({
      pageTitle: 'Python Backend Developer',
      rawHtmlOrText: '<p>Requirements</p><ul><li>1+ years of software development</li><li>Python and FastAPI</li></ul>',
    });
    expect(pyDetails.experienceRequirement.value).toContain('1+ years of software development');

    // 5. Full Stack Developer (Minimum 2 years of experience)
    const fsDetails = extractStructuredJobDetails({
      pageTitle: 'Full Stack Developer',
      rawHtmlOrText: '<p>Requirements</p><ul><li>Minimum 2 years of experience</li><li>React and Express.js</li></ul>',
    });
    expect(fsDetails.minimumExperienceYears.value).toBe(2);

    // 6. Non-Tech Project Manager
    const pm = evaluateJobMatch(candidate, {
      title: 'Technical Project Manager (Non-Coding)',
      rawText: [
        'Requirements:',
        '3-5 years of relevant experience in budgeting, vendor coordination, and stakeholder management.',
      ].join('\n'),
    });
    expect(pm.technicalMatch.status).toBe('insufficient_data');
    expect(pm.technicalMatch.score).toBeNull();

    // 7. ML Platform Engineer (5+ years of Python experience kept separate from overall)
    const mlDetails = extractStructuredJobDetails({
      pageTitle: 'ML Platform Engineer',
      rawHtmlOrText: '<p>Requirements</p><ul><li>5+ years of Python experience</li><li>Kubernetes and Docker</li></ul>',
    });
    expect(mlDetails.experienceIntelligence?.overallMinYears).toBeNull();
    expect(mlDetails.experienceIntelligence?.skillSpecificExperience[0]).toMatchObject({
      skill: 'Python',
      minYears: 5,
    });

    // 8. Junior SWE with no stated experience & "Founded 10 years ago"
    const juniorNoExp = evaluateJobMatch(candidate, {
      title: 'Junior Software Engineer',
      rawText: [
        'About Us',
        'Founded 10 years ago, we build cloud tools.',
        'Requirements:',
        'TypeScript and React',
      ].join('\n'),
    });
    expect(juniorNoExp.eligibility.status).toBe('Eligible');
    expect(juniorNoExp.eligibility.checks.find((c) => c.gate === 'experience')?.status).toBe(
      'not_applicable',
    );
  });

  it('Part 6 & 7: supports separate Graduate/Fresher, 0-2 Years, and 2+ Years search filters with exact 2-year boundary and persistence', async () => {
    const candidate = makeFresherFullStackCandidate();
    const jobs: DiscoveredJobRecord[] = [
      makeDiscoveredJob(
        'j-grad',
        'Graduate Engineer Trainee',
        'Requirements:\nFresh graduates welcome.\nPython and SQL',
      ),
      makeDiscoveredJob(
        'j-0-2',
        'Junior Backend Developer',
        'Requirements:\n0–2 years of experience.\nPython and FastAPI',
      ),
      makeDiscoveredJob(
        'j-exact-2',
        'Software Engineer',
        'Requirements:\nMinimum 2 years of experience.\nReact and TypeScript',
      ),
      makeDiscoveredJob(
        'j-7-plus',
        'Principal Engineer',
        'Requirements:\n7+ years of experience. Bachelor or graduate degree in CS.\nPython and Docker',
      ),
    ];

    const evaluated = evaluateAndRankDiscoveredJobs(jobs, candidate);

    // Graduate / Fresher must include j-grad and MUST NOT include j-7-plus despite "graduate degree"
    const gradOnly = filterEvaluatedJobs(evaluated, {
      ...DEFAULT_RESULTS_FILTER_CRITERIA,
      experienceBands: ['graduate_fresher'],
    });
    expect(gradOnly.map((j) => j.job.id)).toEqual(['j-grad']);

    // 0-2 Years includes j-grad (0 yrs), j-0-2 (0-2), AND j-exact-2 (exactly 2 years)
    const zeroToTwo = filterEvaluatedJobs(evaluated, {
      ...DEFAULT_RESULTS_FILTER_CRITERIA,
      experienceBands: ['zero_to_two'],
    });
    expect(zeroToTwo.map((j) => j.job.id)).toEqual(
      expect.arrayContaining(['j-grad', 'j-0-2', 'j-exact-2']),
    );
    expect(zeroToTwo.map((j) => j.job.id)).not.toContain('j-7-plus');

    // 2+ Years includes BOTH j-exact-2 (exactly 2 years boundary) and j-7-plus
    const twoPlus = filterEvaluatedJobs(evaluated, {
      ...DEFAULT_RESULTS_FILTER_CRITERIA,
      experienceBands: ['two_plus'],
    });
    expect(twoPlus.map((j) => j.job.id)).toEqual(
      expect.arrayContaining(['j-exact-2', 'j-7-plus']),
    );
    expect(twoPlus.map((j) => j.job.id)).not.toContain('j-grad');

    // Persistence via preferences repository without marking evaluations stale
    const db = new JobMatchDatabase();
    await saveSearchExperienceBands(['graduate_fresher', 'zero_to_two'], db);
    const loadedPrefs = await loadCandidatePreferences(db);
    expect(loadedPrefs?.searchExperienceBands).toEqual(['graduate_fresher', 'zero_to_two']);
    await db.delete();

    // UI multi-select + Clear Experience interaction
    function Harness() {
      const [filters, setFilters] = useState<ResultsFilterCriteria>(DEFAULT_RESULTS_FILTER_CRITERIA);
      const filtered = filterEvaluatedJobs(evaluated, filters);
      return (
        <JobResultsDashboard
          allJobs={evaluated}
          filteredJobs={filtered}
          buckets={bucketizeEvaluatedJobs(filtered)}
          scans={[]}
          filters={filters}
          compareIds={[]}
          compareNotice={null}
          onChangeFilters={setFilters}
          onResetFilters={() => setFilters(DEFAULT_RESULTS_FILTER_CRITERIA)}
          onToggleSave={() => {}}
          onStartTracking={() => {}}
          onOpenDetail={() => {}}
          onToggleCompare={() => {}}
        />
      );
    }

    render(<Harness />);
    expect(screen.getByTestId('results-experience-bands')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Graduate / Fresher'));
    expect(screen.getByText('Graduate Engineer Trainee')).toBeInTheDocument();
    expect(screen.queryByText('Principal Engineer')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear Experience' }));
    expect(screen.getByText('Principal Engineer')).toBeInTheDocument();
  });
});
