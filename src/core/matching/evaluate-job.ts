import type { CandidateProfileBundle } from '../types/resume';
import { evaluateEligibility } from './eligibility/eligibility-engine';
import { extractJobRequirements } from './extraction/job-requirements';
import {
  computeTechnicalMatch,
  prepareCandidateMatchContext,
  type PreparedCandidateMatchContext,
} from './scoring/technical-match';
import type {
  CandidateMatchPreferences,
  JobDescriptionInput,
  JobMatchEvaluation,
  OverallEligibilityStatus,
  ResultCategory,
  TechnicalMatchResult,
} from './types/matching';

export function assignResultCategory(
  eligibilityStatus: OverallEligibilityStatus,
  technicalMatch: TechnicalMatchResult,
): ResultCategory {
  if (technicalMatch.status === 'insufficient_data' || technicalMatch.score === null) {
    return 'Insufficient Data';
  }

  if (eligibilityStatus === 'Not Eligible' || technicalMatch.score < 45) {
    return 'Not Eligible / Poor Match';
  }

  if (eligibilityStatus === 'Eligible' && technicalMatch.score >= 70) {
    return 'Strong Match';
  }

  if (
    (eligibilityStatus === 'Eligible' && technicalMatch.score >= 45 && technicalMatch.score < 70) ||
    (eligibilityStatus === 'Needs Review' && technicalMatch.score >= 55)
  ) {
    return 'Potential Match';
  }

  return 'Not Eligible / Poor Match';
}

function computeEvidenceQualityScore(technicalMatch: TechnicalMatchResult): number {
  const expls = technicalMatch.requirementExplanations;
  if (expls.length === 0) return 0;
  const totalWeight = expls.reduce((sum, item) => sum + item.evidenceWeight, 0);
  return Number((totalWeight / expls.length).toFixed(4));
}

function computeDataCompletenessScore(
  evaluationChecks: JobMatchEvaluation['eligibility']['checks'],
  requirementsCount: number,
): number {
  const resolvedChecks = evaluationChecks.filter((c) => c.status !== 'needs_review').length;
  const checkRatio = evaluationChecks.length > 0 ? resolvedChecks / evaluationChecks.length : 0;
  const reqFactor = Math.min(1, requirementsCount / 6);
  return Number((0.6 * checkRatio + 0.4 * reqFactor).toFixed(4));
}

export function evaluateJobMatchWithContext(
  context: PreparedCandidateMatchContext,
  jd: JobDescriptionInput,
  preferences?: CandidateMatchPreferences,
): JobMatchEvaluation {
  const requirements = extractJobRequirements(jd);
  const technicalMatch = computeTechnicalMatch(context, requirements);
  const eligibility = evaluateEligibility(context.bundle, jd, requirements, preferences);
  const category = assignResultCategory(eligibility.status, technicalMatch);

  return {
    jobId: jd.id ?? `${jd.company ?? 'company'}-${jd.title}`.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    jobTitle: jd.title.trim() || 'Untitled Role',
    company: jd.company?.trim() || 'Unspecified Company',
    jobUrl: jd.url?.trim() || '',
    technicalMatch,
    eligibility,
    category,
    extractedRequirements: requirements,
    evidenceQualityScore: computeEvidenceQualityScore(technicalMatch),
    dataCompletenessScore: computeDataCompletenessScore(eligibility.checks, requirements.length),
    evaluatedAt: new Date().toISOString(),
  };
}

export function evaluateJobMatch(
  bundle: CandidateProfileBundle,
  jd: JobDescriptionInput,
  preferences?: CandidateMatchPreferences,
): JobMatchEvaluation {
  const context = prepareCandidateMatchContext(bundle);
  return evaluateJobMatchWithContext(context, jd, preferences);
}
