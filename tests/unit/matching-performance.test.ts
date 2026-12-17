import { describe, expect, it } from 'vitest';
import { evaluateJobMatchWithContext } from '../../src/core/matching/evaluate-job';
import { rankJobEvaluations } from '../../src/core/matching/ranking/job-ranking';
import { prepareCandidateMatchContext } from '../../src/core/matching/scoring/technical-match';
import type { JobDescriptionInput } from '../../src/core/matching/types/matching';
import { buildJuniorCandidateBundle } from '../fixtures/matching-fixtures';

describe('Matching Engine Performance Benchmark (500 jobs)', () => {
  it('evaluates and ranks 500 job descriptions in under 500 ms', () => {
    const bundle = buildJuniorCandidateBundle();
    const skillPools = [
      ['Python', 'SQL', 'FastAPI'],
      ['Python', 'SQLite', 'Database Optimization'],
      ['TypeScript', 'React', 'PostgreSQL'],
      ['Java', 'Spring Boot', 'Kubernetes'],
      ['Python', 'Docker', 'AWS'],
    ];

    const jobs: JobDescriptionInput[] = Array.from({ length: 500 }, (_, i) => ({
      id: `bench-job-${i}`,
      title: `Software Engineer ${i}`,
      company: `Company ${i % 25}`,
      country: 'India',
      employmentType: i % 3 === 0 ? 'internship' : 'full-time',
      requiredSkills: skillPools[i % skillPools.length],
      preferredSkills: i % 2 === 0 ? ['Docker', 'FastAPI'] : undefined,
      requiredExperienceText: i % 5 === 0 ? '5+ years' : '0-2 years',
      educationText: 'B.Tech Computer Science',
      responsibilities: [
        'Build scalable REST APIs and optimize database queries using indexing',
      ],
    }));

    const start = performance.now();
    const context = prepareCandidateMatchContext(bundle);
    const evaluations = jobs.map((jd) => evaluateJobMatchWithContext(context, jd));
    const ranked = rankJobEvaluations(evaluations);
    const elapsedMs = performance.now() - start;

    console.info(`[Benchmark] 500 jobs evaluated & ranked in ${elapsedMs.toFixed(2)} ms`);

    expect(ranked).toHaveLength(500);
    expect(elapsedMs).toBeLessThan(500);
  });
});
