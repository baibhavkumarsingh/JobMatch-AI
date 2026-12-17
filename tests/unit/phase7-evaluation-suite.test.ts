import { describe, expect, it } from 'vitest';
import { extractedDetailsToPhase3Input, extractStructuredJobDetails } from '../../src/core/crawler/generic/jd-extractor';
import { normalizeDiscoveredJob } from '../../src/core/crawler/normalization/normalize-job';
import { evaluateJobMatchWithContext } from '../../src/core/matching/evaluate-job';
import { evaluateCandidatePreferences } from '../../src/core/matching/preferences/preference-matching';
import { prepareCandidateMatchContext } from '../../src/core/matching/scoring/technical-match';
import type { CandidatePreferencesRecord } from '../../src/core/matching/types/matching';
import { buildJuniorCandidateBundle } from '../fixtures/matching-fixtures';
import { buildPhase7EvaluationCorpus } from '../fixtures/phase7-evaluation-corpus';

describe('Phase 7 Matching Quality Evaluation Suite (105 Varied JD Fixtures) & Preferences', () => {
  it('evaluates 105 diverse JDs and measures extraction, classification, skill match, eligibility, evidence & unknown accuracy honestly', () => {
    const corpus = buildPhase7EvaluationCorpus();
    expect(corpus.length).toBeGreaterThanOrEqual(100);

    const candidate = buildJuniorCandidateBundle();
    const ctx = prepareCandidateMatchContext(candidate);

    let totalExtractChecks = 0;
    let passedExtractChecks = 0;
    let totalClassChecks = 0;
    let passedClassChecks = 0;
    let totalSkillMatchChecks = 0;
    let passedSkillMatchChecks = 0;
    let totalEligChecks = 0;
    let passedEligChecks = 0;
    let totalEvidenceChecks = 0;
    let passedEvidenceChecks = 0;
    let totalAmbigChecks = 0;
    let passedAmbigChecks = 0;

    const falsePositives: string[] = [];
    const falseNegatives: string[] = [];

    for (const tc of corpus) {
      const details = extractStructuredJobDetails({
        pageTitle: tc.job.title,
        companyName: tc.job.companyName,
        rawHtmlOrText: tc.job.description,
        jsonLd: null,
      });
      const jdInput = extractedDetailsToPhase3Input(tc.job, details);
      const evalRes = evaluateJobMatchWithContext(ctx, jdInput);

      // 1. Extraction correctness (expected required skills present & noise excluded)
      const extractedReq = new Set(details.requiredTechnicalSkills.value ?? []);
      const extractedPref = new Set(details.preferredTechnicalSkills.value ?? []);
      const allExtracted = new Set([...extractedReq, ...extractedPref]);

      for (const reqSkill of tc.expected.expectedRequiredSkills) {
        totalExtractChecks++;
        if (extractedReq.has(reqSkill)) passedExtractChecks++;
        else falseNegatives.push(`${tc.id}: missed required extraction "${reqSkill}"`);
      }
      for (const noiseSkill of tc.expected.excludedNoiseSkills) {
        totalExtractChecks++;
        if (!allExtracted.has(noiseSkill)) passedExtractChecks++;
        else falsePositives.push(`${tc.id}: extracted marketing noise skill "${noiseSkill}"`);
      }

      // 2. Required vs Preferred classification correctness
      for (const reqSkill of tc.expected.expectedRequiredSkills) {
        totalClassChecks++;
        const expl = evalRes.technicalMatch.requirementExplanations.find(
          (e) => e.normalizedSkill === reqSkill,
        );
        if (expl && expl.classification === 'required') passedClassChecks++;
        else falseNegatives.push(`${tc.id}: wrong required classification for "${reqSkill}"`);
      }
      for (const prefSkill of tc.expected.expectedPreferredSkills) {
        totalClassChecks++;
        const expl = evalRes.technicalMatch.requirementExplanations.find(
          (e) => e.normalizedSkill === prefSkill,
        );
        if (expl && expl.classification === 'preferred') passedClassChecks++;
        else falseNegatives.push(`${tc.id}: wrong preferred classification for "${prefSkill}"`);
      }

      // 3. Skill matching correctness + 5. Evidence attribution correctness
      for (const tierExpect of tc.expected.expectedEvidenceTiers ?? []) {
        totalSkillMatchChecks++;
        totalEvidenceChecks++;
        const expl = evalRes.technicalMatch.requirementExplanations.find(
          (e) => e.normalizedSkill === tierExpect.skill,
        );
        const expectedMatched = tierExpect.tier !== 'missing' && tierExpect.tier !== 'unverified';
        if (expl && expl.matched === expectedMatched) {
          passedSkillMatchChecks++;
        } else if (expectedMatched) {
          falseNegatives.push(`${tc.id}: missed skill match "${tierExpect.skill}"`);
        } else {
          falsePositives.push(`${tc.id}: false-positive match on distinct skill "${tierExpect.skill}"`);
        }

        if (expl && expl.evidenceCategory === tierExpect.tier) {
          passedEvidenceChecks++;
        }
      }

      // 4. Eligibility correctness
      totalEligChecks++;
      if (evalRes.eligibility.status === tc.expected.expectedEligibility) {
        passedEligChecks++;
      } else {
        falsePositives.push(
          `${tc.id}: eligibility got "${evalRes.eligibility.status}", expected "${tc.expected.expectedEligibility}"`,
        );
      }

      // 6. Unknown / ambiguous classification correctness
      if (tc.expected.expectedInsufficientData) {
        totalAmbigChecks++;
        if (evalRes.technicalMatch.status === 'insufficient_data') passedAmbigChecks++;
        else falsePositives.push(`${tc.id}: expected insufficient_data`);
      }
      if (tc.expected.expectedUnknownEmploymentType) {
        totalAmbigChecks++;
        if (!details.employmentType.value || details.employmentType.needsReview) {
          passedAmbigChecks++;
        } else {
          falsePositives.push(`${tc.id}: wrongly guessed employmentType=${details.employmentType.value}`);
        }
      }
      if (tc.expected.expectedNeedsReviewRequirement) {
        totalAmbigChecks++;
        const hasReview =
          evalRes.extractedRequirements.some((r) => r.reviewStatus === 'needs_review') ||
          details.degreeRequirement.needsReview ||
          details.graduationYearRequirement.needsReview;
        if (hasReview) passedAmbigChecks++;
        else falseNegatives.push(`${tc.id}: missed ambiguous needs_review flag`);
      }
    }

    const pct = (p: number, t: number) => (t > 0 ? ((p / t) * 100).toFixed(1) : '100.0');
    console.info(
      [
        `[Phase 7 Corpus Evaluation — ${corpus.length} JDs]`,
        `Extraction: ${passedExtractChecks}/${totalExtractChecks} (${pct(passedExtractChecks, totalExtractChecks)}%)`,
        `Req/Pref Classification: ${passedClassChecks}/${totalClassChecks} (${pct(passedClassChecks, totalClassChecks)}%)`,
        `Skill Matching: ${passedSkillMatchChecks}/${totalSkillMatchChecks} (${pct(passedSkillMatchChecks, totalSkillMatchChecks)}%)`,
        `Eligibility: ${passedEligChecks}/${totalEligChecks} (${pct(passedEligChecks, totalEligChecks)}%)`,
        `Evidence Attribution: ${passedEvidenceChecks}/${totalEvidenceChecks} (${pct(passedEvidenceChecks, totalEvidenceChecks)}%)`,
        `Unknown/Ambiguous: ${passedAmbigChecks}/${totalAmbigChecks} (${pct(passedAmbigChecks, totalAmbigChecks)}%)`,
        `False Positives: ${falsePositives.length} | False Negatives: ${falseNegatives.length}`,
      ].join(' | '),
    );
    if (falsePositives.length > 0) {
      console.info('[Sample False Positives]', falsePositives.slice(0, 10));
    }
    if (falseNegatives.length > 0) {
      console.info('[Sample False Negatives]', falseNegatives.slice(0, 10));
    }

    expect(passedExtractChecks / totalExtractChecks).toBeGreaterThanOrEqual(0.95);
    expect(passedClassChecks / totalClassChecks).toBeGreaterThanOrEqual(0.95);
    expect(passedSkillMatchChecks / totalSkillMatchChecks).toBeGreaterThanOrEqual(0.95);
    expect(passedEligChecks / totalEligChecks).toBeGreaterThanOrEqual(0.95);
    expect(passedEvidenceChecks / totalEvidenceChecks).toBeGreaterThanOrEqual(0.95);
    expect(passedAmbigChecks / totalAmbigChecks).toBeGreaterThanOrEqual(0.95);
  });

  it('distinguishes exact, alias, conservative one-way parent inference, unverified, and missing mechanisms cleanly', () => {
    const candidate = buildJuniorCandidateBundle();
    const ctx = prepareCandidateMatchContext(candidate);

    const res = evaluateJobMatchWithContext(ctx, {
      title: 'Backend Engineer',
      // 'Python' -> exact match
      // 'Postgres' -> taxonomy alias match to PostgreSQL
      // 'Database Fundamentals' -> conservative one-way parent inference from PostgreSQL/SQLite/SQL
      // 'Rust' -> unverified claim (weight 0.00)
      // 'Kubernetes' -> missing (weight 0.00)
      // 'DBA' -> missing (never inferred from PostgreSQL/SQLite!)
      requiredSkills: [
        'Python',
        'Postgres',
        'Database Fundamentals',
        'Rust',
        'Kubernetes',
        'DBA',
      ],
    });

    const findExpl = (skill: string) =>
      res.technicalMatch.requirementExplanations.find(
        (e) => e.normalizedSkill === skill || e.originalRequirement === skill,
      )!;

    expect(findExpl('Python').matchMechanism).toBe('exact');
    expect(findExpl('PostgreSQL').matchMechanism).toBe('alias');
    expect(findExpl('Database Fundamentals').matchMechanism).toBe('parent_inference');
    expect(findExpl('Rust').matchMechanism).toBe('unverified');
    expect(findExpl('Kubernetes').matchMechanism).toBe('missing');
    expect(findExpl('Database Administration').matchMechanism).toBe('missing');
    expect(res.technicalMatch.scoreFormulaSummary).toContain('Deterministic lexical + BM25 formula');
  });

  it('evaluates candidate preferences independently and treats unknown job fields as unknown (never match or mismatch)', () => {
    const prefs: CandidatePreferencesRecord = {
      id: 'primary-candidate-preferences',
      preferredCountries: ['India'],
      preferredCitiesOrRegions: ['Bengaluru'],
      workArrangements: ['remote', 'hybrid'],
      employmentTypes: ['full-time'],
      preferredDepartmentsOrCategories: ['Backend'],
      preferredSkills: ['Python', 'FastAPI'],
      avoidedSkills: ['PHP'],
      preferredExperienceMinYears: 0,
      preferredExperienceMaxYears: 2,
      minimumCompensation: 800000,
      compensationCurrency: 'INR',
      updatedAt: '2026-12-17T00:00:00.000Z',
    };

    // Job with mostly unknown fields -> only known checks affect denominator, unknowns stay 'unknown'
    const sparseJob = normalizeDiscoveredJob({
      scanId: 's1',
      companyName: 'UnknownLocCo',
      title: 'Software Engineer',
      originalUrl: 'https://unknown.example/jobs/1',
      location: null,
      country: null,
      workArrangement: 'unknown',
      employmentType: 'unknown',
      department: null,
      descriptionHtmlOrText: '<p>Competitive salary and great culture.</p>',
      publishedAt: null,
      sourceAts: 'generic',
      sourceRecordId: '1',
      sourceMetadata: {},
      nowIso: '2026-12-17T00:00:00.000Z',
    });

    const sparsePrefRes = evaluateCandidatePreferences(sparseJob, null, prefs);
    expect(sparsePrefRes.status).toBe('insufficient_job_data');
    expect(sparsePrefRes.score).toBeNull();
    expect(sparsePrefRes.unknownCount).toBe(prefs.preferredCountries.length + 8); // All 9 dims unknown
    expect(sparsePrefRes.alignedCount).toBe(0);
    expect(sparsePrefRes.mismatchCount).toBe(0);

    // Rich aligned job mentioning avoided skill PHP -> flags avoidedSkillConflicts cleanly
    const phpJob = normalizeDiscoveredJob({
      scanId: 's1',
      companyName: 'FinStack',
      title: 'Backend Engineer',
      originalUrl: 'https://finstack.example/jobs/2',
      location: 'Bengaluru, India',
      country: 'India',
      workArrangement: 'hybrid',
      employmentType: 'full-time',
      department: 'Backend Engineering',
      descriptionHtmlOrText:
        '<h2>Compensation</h2><p>Salary: ₹12 LPA - ₹15 LPA</p><h2>Requirements</h2><p>Required: Python, PHP. 0-1 years experience.</p>',
      publishedAt: null,
      sourceAts: 'generic',
      sourceRecordId: '2',
      sourceMetadata: {},
      nowIso: '2026-12-17T00:00:00.000Z',
    });
    const details = extractStructuredJobDetails({
      pageTitle: phpJob.title,
      companyName: phpJob.companyName,
      rawHtmlOrText: phpJob.description,
      jsonLd: null,
    });

    const richPrefRes = evaluateCandidatePreferences(phpJob, details, prefs);
    expect(richPrefRes.status).toBe('computed');
    expect(richPrefRes.avoidedSkillConflicts).toEqual(['PHP']);
    expect(richPrefRes.checks.find((c) => c.dimension === 'compensation')?.status).toBe('aligned');
  });

  it('documents honest false-negative and boundary false-positive behavior on non-standard phrasing', () => {
    const candidate = buildJuniorCandidateBundle();
    const ctx = prepareCandidateMatchContext(candidate);

    // False-negative example: paraphrased conceptual skill wording ("relational storage schemas" instead of "SQL"/"SQLite")
    // is NOT treated as an explicit SQL skill match because Phase 3/7 uses conservative lexical + taxonomy matching, not embeddings.
    const paraphraseRes = evaluateJobMatchWithContext(ctx, {
      title: 'Backend Engineer',
      requiredSkills: ['relational storage schemas'],
      responsibilities: ['Design relational storage schemas for analytical workloads'],
    });
    expect(paraphraseRes.technicalMatch.matchedRequiredCount).toBe(0);

    // Boundary false-positive guard: lowercase English verb "go" in prose must NOT falsely trigger Go language
    const goProseDetails = extractStructuredJobDetails({
      pageTitle: 'Junior Python Developer',
      companyName: 'SafeCo',
      rawHtmlOrText:
        '<h2>Requirements</h2><p>Required: Python. Must be ready to go fast on deliverables.</p>',
      jsonLd: null,
    });
    expect(goProseDetails.requiredTechnicalSkills.value).toEqual(['Python']);
  });
});
