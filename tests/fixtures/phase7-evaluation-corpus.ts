import { normalizeDiscoveredJob } from '../../src/core/crawler/normalization/normalize-job';
import type { DiscoveredJobRecord } from '../../src/core/crawler/types/job';
import type {
  MatchEvidenceTier,
  OverallEligibilityStatus,
} from '../../src/core/matching/types/matching';

export type CorpusFixtureCategory =
  | 'entry_level'
  | 'graduate_program'
  | 'internship'
  | 'strict_experience'
  | 'preferred_skills'
  | 'ambiguous_degree'
  | 'missing_location'
  | 'unknown_employment_type'
  | 'misleading_title'
  | 'company_marketing_noise'
  | 'confusable_technologies'
  | 'insufficient_data';

export interface EvaluationCorpusCase {
  id: string;
  category: CorpusFixtureCategory;
  job: DiscoveredJobRecord;
  expected: {
    expectedRequiredSkills: string[];
    expectedPreferredSkills: string[];
    excludedNoiseSkills: string[];
    expectedEligibility: OverallEligibilityStatus;
    expectedInsufficientData?: boolean;
    expectedUnknownEmploymentType?: boolean;
    expectedNeedsReviewRequirement?: boolean;
    expectedEvidenceTiers?: Array<{ skill: string; tier: MatchEvidenceTier }>;
  };
}

function makeCorpusJob(input: {
  id: string;
  title: string;
  company?: string;
  location?: string | null;
  country?: string | null;
  workArrangement?: string | null;
  employmentType?: string | null;
  department?: string | null;
  html: string;
}): DiscoveredJobRecord {
  const rec = normalizeDiscoveredJob({
    scanId: 'eval-corpus-scan',
    companyName: input.company ?? 'EvalCorp',
    title: input.title,
    originalUrl: `https://evalcorp.example/jobs/${input.id}`,
    location: input.location === undefined ? 'Bengaluru, India' : input.location,
    country: input.country === undefined ? 'India' : input.country,
    workArrangement: input.workArrangement ?? 'hybrid',
    employmentType: input.employmentType ?? 'full-time',
    department: input.department ?? 'Engineering',
    descriptionHtmlOrText: input.html,
    publishedAt: '2026-12-01',
    sourceAts: 'generic',
    sourceRecordId: input.id,
    sourceMetadata: { fixture: input.id },
    nowIso: '2026-12-17T00:00:00.000Z',
  });
  return { ...rec, id: input.id };
}

/**
 * Generates 105 deterministic, varied job-description fixtures spanning all
 * Phase 7 matching, extraction, edge-case, and ambiguity categories.
 */
export function buildPhase7EvaluationCorpus(): EvaluationCorpusCase[] {
  const cases: EvaluationCorpusCase[] = [];

  // 1. Entry-level roles (12 cases)
  for (let i = 1; i <= 12; i++) {
    const useAlias = i % 2 === 0;
    const reqSkills = useAlias
      ? ['Py', 'Postgres']
      : ['Python', 'SQL'];
    const canonicalReq = useAlias ? ['Python', 'PostgreSQL'] : ['Python', 'SQL'];
    const expectedPref = i % 3 === 0 ? ['Docker', 'FastAPI'] : ['Git'];

    cases.push({
      id: `entry-${i}`,
      category: 'entry_level',
      job: makeCorpusJob({
        id: `entry-${i}`,
        title: `Software Engineer ${i}`,
        html: `
          <h2>Responsibilities</h2>
          <p>Build reliable backend services and optimize relational database queries.</p>
          <h2>Requirements</h2>
          <p>Required: ${reqSkills.join(', ')}. B.Tech in Computer Science. 0-1 years experience.</p>
          <h2>Preferred Qualifications</h2>
          <p>Preferred: ${expectedPref.join(', ')}</p>
        `,
      }),
      expected: {
        expectedRequiredSkills: canonicalReq,
        expectedPreferredSkills: expectedPref,
        excludedNoiseSkills: [],
        expectedEligibility: 'Eligible',
        expectedEvidenceTiers: useAlias
          ? [
              { skill: 'Python', tier: 'project_demonstrated' },
              { skill: 'PostgreSQL', tier: 'internship_experience' },
            ]
          : [
              { skill: 'Python', tier: 'project_demonstrated' },
              // Highest valid evidence wins: Internship PostgreSQL (1.00) outranks Project SQLite (0.90)
              { skill: 'SQL', tier: 'internship_experience' },
            ],
      },
    });
  }

  // 2. Graduate programmes (10 cases)
  for (let i = 1; i <= 10; i++) {
    const yearPass = i <= 8 ? '2026' : '2023';
    const minCgpa = i % 2 === 0 ? '7.5' : '9.5';
    const expectElig: OverallEligibilityStatus =
      yearPass === '2023' || minCgpa === '9.5' ? 'Not Eligible' : 'Eligible';

    cases.push({
      id: `grad-${i}`,
      category: 'graduate_program',
      job: makeCorpusJob({
        id: `grad-${i}`,
        title: `Graduate Engineer Trainee ${i}`,
        html: `
          <h2>Qualifications</h2>
          <p>Required: Python, SQLite. B.Tech Computer Science, Batch ${yearPass}, Minimum CGPA ${minCgpa}/10. Fresh graduates eligible.</p>
        `,
      }),
      expected: {
        expectedRequiredSkills: ['Python', 'SQLite'],
        expectedPreferredSkills: [],
        excludedNoiseSkills: [],
        expectedEligibility: expectElig,
        expectedEvidenceTiers: [{ skill: 'SQLite', tier: 'project_demonstrated' }],
      },
    });
  }

  // 3. Internships (10 cases)
  for (let i = 1; i <= 10; i++) {
    const hasMissingSkill = i > 7;
    cases.push({
      id: `intern-${i}`,
      category: 'internship',
      job: makeCorpusJob({
        id: `intern-${i}`,
        title: `Backend Engineering Intern ${i}`,
        employmentType: 'internship',
        html: `
          <h2>Responsibilities</h2>
          <p>Assist engineering team with FastAPI APIs and PostgreSQL migrations.</p>
          <h2>Required Qualifications</h2>
          <p>Required: FastAPI, PostgreSQL${hasMissingSkill ? ', Kubernetes' : ''}. 0 years experience; fresher welcome.</p>
        `,
      }),
      expected: {
        expectedRequiredSkills: hasMissingSkill
          ? ['FastAPI', 'PostgreSQL', 'Kubernetes']
          : ['FastAPI', 'PostgreSQL'],
        expectedPreferredSkills: [],
        excludedNoiseSkills: [],
        // Candidate preference is not set to exclude internship so Eligible when criteria match
        expectedEligibility: 'Eligible',
        expectedEvidenceTiers: [
          { skill: 'FastAPI', tier: 'internship_experience' },
          ...(hasMissingSkill ? [{ skill: 'Kubernetes', tier: 'missing' as const }] : []),
        ],
      },
    });
  }

  // 4. Strict experience requirements + preferred vs mandatory experience (10 cases)
  for (let i = 1; i <= 10; i++) {
    const isPrefOnly = i <= 3;
    cases.push({
      id: `strict-exp-${i}`,
      category: 'strict_experience',
      job: makeCorpusJob({
        id: `strict-exp-${i}`,
        title: isPrefOnly ? `Junior Engineer ${i}` : `Senior Backend Developer ${i}`,
        html: isPrefOnly
          ? `
            <h2>Required Qualifications</h2>
            <p>Required: Python, SQL. Freshers welcome (0-1 years experience).</p>
            <h2>Preferred Qualifications</h2>
            <p>Preferred: 2+ years experience with FastAPI.</p>
          `
          : `
            <h2>Required Qualifications</h2>
            <p>Required: Python, SQL, PostgreSQL. Minimum ${i + 1}+ years of full-time backend experience.</p>
          `,
      }),
      expected: {
        expectedRequiredSkills: isPrefOnly ? ['Python', 'SQL'] : ['Python', 'SQL', 'PostgreSQL'],
        expectedPreferredSkills: isPrefOnly ? ['FastAPI'] : [],
        excludedNoiseSkills: [],
        expectedEligibility: isPrefOnly ? 'Eligible' : 'Not Eligible',
      },
    });
  }

  // 5. Preferred-only & mixed required/preferred skills + preferred higher degree (8 cases)
  for (let i = 1; i <= 8; i++) {
    cases.push({
      id: `pref-${i}`,
      category: 'preferred_skills',
      job: makeCorpusJob({
        id: `pref-${i}`,
        title: `Application Developer ${i}`,
        html: `
          <h2>Requirements</h2>
          <p>Required: Python, SQL. B.Tech Computer Science required.</p>
          <h2>Preferred Qualifications</h2>
          <p>Nice to have: AWS, Docker, FastAPI. Master's degree preferred.</p>
        `,
      }),
      expected: {
        expectedRequiredSkills: ['Python', 'SQL'],
        expectedPreferredSkills: ['AWS', 'Docker', 'FastAPI'],
        excludedNoiseSkills: [],
        expectedEligibility: 'Eligible',
        expectedEvidenceTiers: [
          { skill: 'AWS', tier: 'certification' },
          { skill: 'Docker', tier: 'claimed_only' },
        ],
      },
    });
  }

  // 6. Ambiguous degree / graduation requirements (8 cases)
  for (let i = 1; i <= 8; i++) {
    const type = i % 2 === 0 ? 'equiv' : 'grad';
    cases.push({
      id: `ambig-${i}`,
      category: 'ambiguous_degree',
      job: makeCorpusJob({
        id: `ambig-${i}`,
        title: `Associate Developer ${i}`,
        html:
          type === 'equiv'
            ? `
              <h2>Qualifications</h2>
              <p>PhD degree or equivalent practical experience in Computer Science.</p>
              <p>Required: Python, SQL. 0-1 years experience.</p>
            `
            : `
              <h2>Qualifications</h2>
              <p>Must be a recent graduate with strong Python and SQLite foundations.</p>
            `,
      }),
      expected: {
        expectedRequiredSkills: type === 'equiv' ? ['Python', 'SQL'] : ['Python', 'SQLite'],
        expectedPreferredSkills: [],
        excludedNoiseSkills: [],
        expectedEligibility: 'Needs Review',
        expectedNeedsReviewRequirement: true,
      },
    });
  }

  // 7. Missing location information (8 cases)
  for (let i = 1; i <= 8; i++) {
    cases.push({
      id: `noloc-${i}`,
      category: 'missing_location',
      job: makeCorpusJob({
        id: `noloc-${i}`,
        title: `Backend Engineer Remote/Unspecified ${i}`,
        location: null,
        country: null,
        workArrangement: 'unknown',
        html: `
          <h2>Requirements</h2>
          <p>Required: Python, PostgreSQL. 0-2 years experience. B.Tech Computer Science.</p>
        `,
      }),
      expected: {
        expectedRequiredSkills: ['Python', 'PostgreSQL'],
        expectedPreferredSkills: [],
        excludedNoiseSkills: [],
        expectedEligibility: 'Eligible',
      },
    });
  }

  // 8. Unknown or conflicting employment type (8 cases)
  for (let i = 1; i <= 8; i++) {
    cases.push({
      id: `unkemp-${i}`,
      category: 'unknown_employment_type',
      job: makeCorpusJob({
        id: `unkemp-${i}`,
        title: `Early Career Software Developer ${i}`,
        employmentType: 'unknown',
        html:
          i % 2 === 0
            ? `<h2>Requirements</h2><p>Full-time mentorship during internship track.</p><p>Required: Python, SQL.</p>`
            : `<h2>Requirements</h2><p>Required: Python, SQL. B.Tech in Computer Science.</p>`,
      }),
      expected: {
        expectedRequiredSkills: ['Python', 'SQL'],
        expectedPreferredSkills: [],
        excludedNoiseSkills: [],
        expectedEligibility: 'Eligible',
        expectedUnknownEmploymentType: i % 2 === 0 || true,
      },
    });
  }

  // 9. Misleading title wording (9 cases)
  for (let i = 1; i <= 9; i++) {
    const seniorTitleEntryExp = i % 2 === 1;
    cases.push({
      id: `mislead-title-${i}`,
      category: 'misleading_title',
      job: makeCorpusJob({
        id: `mislead-title-${i}`,
        title: seniorTitleEntryExp
          ? `Senior Backend Associate ${i}`
          : `Junior Platform Architect ${i}`,
        html: seniorTitleEntryExp
          ? `<h2>Requirements</h2><p>Required: Python, SQL. 0-1 years experience; freshers eligible. B.Tech Computer Science.</p>`
          : `<h2>Requirements</h2><p>Required: Python, SQL, Kubernetes. 6+ years of professional software experience.</p>`,
      }),
      expected: {
        expectedRequiredSkills: seniorTitleEntryExp
          ? ['Python', 'SQL']
          : ['Python', 'SQL', 'Kubernetes'],
        expectedPreferredSkills: [],
        excludedNoiseSkills: [],
        expectedEligibility: seniorTitleEntryExp ? 'Eligible' : 'Not Eligible',
      },
    });
  }

  // 10. Irrelevant company marketing, benefits & EEO noise (8 cases)
  for (let i = 1; i <= 8; i++) {
    cases.push({
      id: `mkt-noise-${i}`,
      category: 'company_marketing_noise',
      job: makeCorpusJob({
        id: `mkt-noise-${i}`,
        title: `Python Software Developer ${i}`,
        html: `
          <h2>About the Company</h2>
          <p>Our cloud platform orchestrates Kubernetes, Terraform, Spark, Kafka, and GraphQL globally.</p>
          <h2>Benefits</h2>
          <p>Competitive package. Work with Ruby and Scala enthusiasts at annual summits.</p>
          <h2>Equal Opportunity Employer</h2>
          <p>We welcome all backgrounds regardless of degree or experience history.</p>
          <h2>Required Qualifications</h2>
          <p>Required: Python, SQL, FastAPI. 0-1 years experience.</p>
        `,
      }),
      expected: {
        expectedRequiredSkills: ['Python', 'SQL', 'FastAPI'],
        expectedPreferredSkills: [],
        excludedNoiseSkills: ['Kubernetes', 'Terraform', 'GraphQL', 'Ruby', 'Scala'],
        expectedEligibility: 'Eligible',
      },
    });
  }

  // 11. Confusable distinct technologies (8 cases)
  const confusableDefs: Array<{
    req: string[];
    expectedTier: MatchEvidenceTier;
    notMatch: string;
  }> = [
    { req: ['Java'], expectedTier: 'missing', notMatch: 'JavaScript' },
    { req: ['React Native'], expectedTier: 'missing', notMatch: 'React' },
    { req: ['MongoDB'], expectedTier: 'missing', notMatch: 'SQL' },
    { req: ['Database Administration'], expectedTier: 'missing', notMatch: 'SQLite' },
    { req: ['Django'], expectedTier: 'missing', notMatch: 'Python' },
    { req: ['Flask'], expectedTier: 'missing', notMatch: 'Python' },
    { req: ['HTML', 'CSS'], expectedTier: 'missing', notMatch: 'JavaScript' },
    { req: ['Database Fundamentals'], expectedTier: 'internship_experience', notMatch: 'MongoDB' },
  ];
  confusableDefs.forEach((def, idx) => {
    cases.push({
      id: `confusable-${idx + 1}`,
      category: 'confusable_technologies',
      job: makeCorpusJob({
        id: `confusable-${idx + 1}`,
        title: `Specialist Engineer ${idx + 1}`,
        html: `<h2>Required Qualifications</h2><p>Required: ${def.req.join(', ')}.</p>`,
      }),
      expected: {
        expectedRequiredSkills: def.req,
        expectedPreferredSkills: [],
        excludedNoiseSkills: [],
        expectedEligibility: 'Eligible',
        expectedEvidenceTiers: [{ skill: def.req[0]!, tier: def.expectedTier }],
      },
    });
  });

  // 12. Insufficient data postings (6 cases)
  for (let i = 1; i <= 6; i++) {
    cases.push({
      id: `insuff-${i}`,
      category: 'insufficient_data',
      job: makeCorpusJob({
        id: `insuff-${i}`,
        title: `General Application ${i}`,
        location: null,
        country: null,
        employmentType: 'unknown',
        html: `<h2>About Us</h2><p>Join our mission-driven team! Apply to stay connected for upcoming roles.</p>`,
      }),
      expected: {
        expectedRequiredSkills: [],
        expectedPreferredSkills: [],
        excludedNoiseSkills: [],
        expectedEligibility: 'Eligible',
        expectedInsufficientData: true,
      },
    });
  }

  return cases; // 12 + 10 + 10 + 10 + 8 + 8 + 8 + 8 + 9 + 8 + 8 + 6 = 105 cases
}
