import { describe, expect, it } from 'vitest';
import { evaluateJobMatch } from '../../src/core/matching/evaluate-job';
import { rankJobEvaluations } from '../../src/core/matching/ranking/job-ranking';
import { buildJuniorCandidateBundle } from '../fixtures/matching-fixtures';

describe('Independent Eligibility Engine & Deterministic Ranking (Scenarios B, C, D, I)', () => {
  it('Scenario B & I: keeps technical match visible but fails eligibility on 5+ yrs full-time experience', () => {
    const bundle = buildJuniorCandidateBundle();
    const result = evaluateJobMatch(bundle, {
      title: 'Senior Backend Developer',
      company: 'Enterprise Co',
      requiredSkills: ['Python', 'SQL', 'FastAPI', 'PostgreSQL'],
      requiredExperienceText: '5+ years of professional backend engineering experience',
      responsibilities: ['Optimize database queries and build REST APIs'],
    });

    // Internship demonstrated FastAPI/PostgreSQL technically (high tech score),
    // but 2-month internship does NOT satisfy 5+ years full-time experience.
    expect(result.technicalMatch.score).toBeGreaterThanOrEqual(70);
    expect(result.eligibility.status).toBe('Not Eligible');
    expect(result.category).toBe('Not Eligible / Poor Match');

    const expGate = result.eligibility.checks.find((c) => c.gate === 'experience');
    expect(expGate?.status).toBe('fail');
    expect(expGate?.reason).toMatch(/does not count as mandatory full-time/i);
  });

  it('Scenario C: marks CGPA check as needs_review when candidate CGPA is missing', () => {
    const bundleNoCgpa = buildJuniorCandidateBundle({ omitCgpa: true });
    const result = evaluateJobMatch(bundleNoCgpa, {
      title: 'Graduate Software Engineer',
      requiredSkills: ['Python', 'SQL'],
      cgpaText: '7.5/10',
    });

    const cgpaGate = result.eligibility.checks.find((c) => c.gate === 'cgpa');
    expect(cgpaGate?.status).toBe('needs_review');
    expect(result.eligibility.status).toBe('Needs Review');
  });

  it('Scenario D: marks work authorization as needs_review and never assumes from resume country', () => {
    const bundle = buildJuniorCandidateBundle();
    const result = evaluateJobMatch(bundle, {
      title: 'Backend Engineer',
      country: 'India',
      requiredSkills: ['Python', 'SQL'],
      workAuthorizationText: 'Must be legally authorized to work in India without visa sponsorship',
    });

    const locGate = result.eligibility.checks.find((c) => c.gate === 'location_work_auth');
    expect(locGate?.status).toBe('needs_review');
    expect(result.eligibility.status).toBe('Needs Review');
  });

  it('marks unmentioned JD conditions as not_applicable and checks graduation year / employment type when present', () => {
    const bundle = buildJuniorCandidateBundle();
    const result = evaluateJobMatch(
      bundle,
      {
        title: 'Graduate Engineer',
        requiredSkills: ['Python'],
        graduationYearText: '2024 graduates only',
        employmentType: 'full-time',
      },
      { preferredEmploymentTypes: ['internship'] },
    );

    const gradGate = result.eligibility.checks.find((c) => c.gate === 'graduation_year');
    const empGate = result.eligibility.checks.find((c) => c.gate === 'employment_type');
    const cgpaGate = result.eligibility.checks.find((c) => c.gate === 'cgpa');

    expect(gradGate?.status).toBe('fail');
    expect(empGate?.status).toBe('fail');
    expect(cgpaGate?.status).toBe('not_applicable');
    expect(result.eligibility.status).toBe('Not Eligible');
  });

  it('ranks Eligible jobs above Not Eligible jobs even when Not Eligible has a higher technical score', () => {
    const bundle = buildJuniorCandidateBundle();

    const seniorHighTech = evaluateJobMatch(bundle, {
      id: 'job-senior',
      title: 'Senior Backend Engineer',
      company: 'Alpha',
      requiredSkills: ['Python', 'SQL', 'FastAPI', 'PostgreSQL'],
      requiredExperienceText: '5+ years',
      responsibilities: ['Optimize SQLite composite indexes and query performance'],
    });

    const juniorEligible = evaluateJobMatch(bundle, {
      id: 'job-junior',
      title: 'Junior Backend Engineer',
      company: 'Beta',
      requiredSkills: ['Python', 'Docker'],
      requiredExperienceText: '0-1 years',
      responsibilities: ['Build Python scripts'],
    });

    const needsReviewJob = evaluateJobMatch(bundle, {
      id: 'job-review',
      title: 'Backend Engineer',
      company: 'Gamma',
      requiredSkills: ['Python', 'SQL'],
      workAuthorizationText: 'Valid work authorization required',
    });

    expect(seniorHighTech.technicalMatch.score!).toBeGreaterThan(
      juniorEligible.technicalMatch.score!,
    );

    const ranked = rankJobEvaluations([seniorHighTech, needsReviewJob, juniorEligible]);
    expect(ranked.map((r) => r.jobId)).toEqual(['job-junior', 'job-review', 'job-senior']);
  });
});
