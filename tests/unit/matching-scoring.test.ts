import { describe, expect, it } from 'vitest';
import { evaluateJobMatch } from '../../src/core/matching/evaluate-job';
import {
  buildCandidateProjectBm25Index,
  scoreProjectsWithBm25,
} from '../../src/core/matching/scoring/bm25';
import { EVIDENCE_WEIGHTS } from '../../src/core/matching/scoring/evidence-scoring';
import { buildJuniorCandidateBundle } from '../fixtures/matching-fixtures';

describe('Technical Match Scoring, Evidence Weights & BM25 (Scenarios A, E, G, H)', () => {
  it('enforces exact evidence weights including certification (0.55) and unverified (0.00)', () => {
    expect(EVIDENCE_WEIGHTS.professional_experience).toBe(1.0);
    expect(EVIDENCE_WEIGHTS.internship_experience).toBe(1.0);
    expect(EVIDENCE_WEIGHTS.project_demonstrated).toBe(0.9);
    expect(EVIDENCE_WEIGHTS.certification).toBe(0.55);
    expect(EVIDENCE_WEIGHTS.claimed_only).toBe(0.35);
    expect(EVIDENCE_WEIGHTS.unverified).toBe(0.0);
    expect(EVIDENCE_WEIGHTS.missing).toBe(0.0);

    const bundle = buildJuniorCandidateBundle();
    const res = evaluateJobMatch(bundle, {
      title: 'Cloud & Rust Test',
      requiredSkills: ['AWS', 'Rust'],
    });

    const awsExpl = res.technicalMatch.requirementExplanations.find(
      (e) => e.normalizedSkill === 'AWS',
    );
    const rustExpl = res.technicalMatch.requirementExplanations.find(
      (e) => e.normalizedSkill === 'Rust',
    );

    expect(awsExpl?.evidenceCategory).toBe('certification');
    expect(awsExpl?.evidenceWeight).toBe(0.55);
    expect(rustExpl?.evidenceCategory).toBe('unverified');
    expect(rustExpl?.evidenceWeight).toBe(0.0);
  });

  it('Scenario A: produces Strong Match & Eligible for Junior Backend Developer with project excerpts', () => {
    const bundle = buildJuniorCandidateBundle();
    const result = evaluateJobMatch(bundle, {
      title: 'Junior Backend Developer',
      company: 'Acme Backend',
      country: 'India',
      employmentType: 'full-time',
      requiredSkills: ['Python', 'SQL', 'Database Fundamentals'],
      preferredSkills: ['FastAPI', 'Docker'],
      requiredExperienceText: 'Accepts fresh graduates (0-1 years)',
      educationText: 'B.Tech in Computer Science',
      graduationYearText: '2026',
      cgpaText: '7.5/10',
      responsibilities: [
        'Build database optimization services using SQLite composite indexes and Python',
        'Improve SQL query performance',
      ],
    });

    expect(result.eligibility.status).toBe('Eligible');
    expect(result.category).toBe('Strong Match');
    expect(result.technicalMatch.status).toBe('computed');
    expect(result.technicalMatch.score).toBeGreaterThanOrEqual(70);

    const pythonExpl = result.technicalMatch.requirementExplanations.find(
      (e) => e.normalizedSkill === 'Python',
    );
    expect(pythonExpl?.evidenceCategory).toBe('project_demonstrated');
    expect(pythonExpl?.evidenceWeight).toBe(0.9);
    expect(pythonExpl?.supportingExcerpt).toContain('SQLite and composite indexes');

    const dockerExpl = result.technicalMatch.requirementExplanations.find(
      (e) => e.normalizedSkill === 'Docker',
    );
    expect(dockerExpl?.evidenceCategory).toBe('claimed_only');
    expect(dockerExpl?.evidenceWeight).toBe(0.35);

    const fastApiExpl = result.technicalMatch.requirementExplanations.find(
      (e) => e.normalizedSkill === 'FastAPI',
    );
    expect(fastApiExpl?.evidenceCategory).toBe('internship_experience');
    expect(fastApiExpl?.evidenceWeight).toBe(1.0);
  });

  it('Scenario E: missing required skill Kubernetes receives weight 0.00 and is reported missing', () => {
    const bundle = buildJuniorCandidateBundle();
    const result = evaluateJobMatch(bundle, {
      title: 'Backend Platform Engineer',
      requiredSkills: ['Python', 'Kubernetes'],
    });

    const k8s = result.technicalMatch.requirementExplanations.find(
      (e) => e.normalizedSkill === 'Kubernetes',
    );
    expect(k8s?.matched).toBe(false);
    expect(k8s?.evidenceCategory).toBe('missing');
    expect(k8s?.evidenceWeight).toBe(0);
  });

  it('Scenario G: uses the 65/35 formula when no preferred skills exist', () => {
    const bundle = buildJuniorCandidateBundle();
    const result = evaluateJobMatch(bundle, {
      title: 'Python SQLite Developer',
      requiredSkills: ['Python', 'SQLite'],
      responsibilities: ['Optimize SQLite composite indexes and query performance'],
    });

    expect(result.technicalMatch.status).toBe('computed');
    expect(result.technicalMatch.usedNoPreferredFormula).toBe(true);
    expect(result.technicalMatch.sPref).toBe(50);

    const expected = Math.round(
      0.65 * (result.technicalMatch.sReq ?? 0) +
        0.35 * (result.technicalMatch.projectScore ?? 0),
    );
    expect(result.technicalMatch.score).toBe(expected);
  });

  it('Scenario H: returns insufficient_data when JD lacks extractable technical requirements', () => {
    const bundle = buildJuniorCandidateBundle();
    const result = evaluateJobMatch(bundle, {
      title: 'General Coordinator',
      rawText: 'Join our dynamic team to collaborate across stakeholders.',
    });

    expect(result.technicalMatch.status).toBe('insufficient_data');
    expect(result.technicalMatch.score).toBeNull();
    expect(result.technicalMatch.insufficientDataReason).toBeTruthy();
    expect(result.category).toBe('Insufficient Data');
  });

  it('BM25 saturates keyword repetition and differentiates relevant vs unrelated queries', () => {
    const bundle = buildJuniorCandidateBundle();
    const index = buildCandidateProjectBm25Index(bundle);

    const relevant = scoreProjectsWithBm25(
      index,
      'Python SQLite composite indexes database optimization query performance',
    );
    const stuffed = scoreProjectsWithBm25(
      index,
      'Python Python Python Python Python Python Python Python Python',
    );
    const unrelated = scoreProjectsWithBm25(
      index,
      'Supply chain logistics procurement forklift inventory warehouse',
    );

    expect(relevant.normalizedScore).toBeGreaterThan(stuffed.normalizedScore);
    expect(unrelated.normalizedScore).toBe(0);
  });

  it('produces identical outputs on repeated deterministic runs', () => {
    const bundle = buildJuniorCandidateBundle();
    const jd = {
      title: 'Backend Developer',
      requiredSkills: ['Python', 'SQL'],
      preferredSkills: ['FastAPI'],
      responsibilities: ['Optimize SQLite queries'],
    };

    const first = evaluateJobMatch(bundle, jd);
    const second = evaluateJobMatch(bundle, jd);

    expect({ ...first, evaluatedAt: '' }).toEqual({ ...second, evaluatedAt: '' });
  });
});
