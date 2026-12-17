import type { CandidateProfileBundle } from '../../types/resume';
import type {
  CandidateMatchPreferences,
  EligibilityCheckResult,
  JobDescriptionInput,
  JobRequirement,
  OverallEligibilityStatus,
} from '../types/matching';
import {
  checkCgpaGate,
  checkDegreeGate,
  checkEmploymentTypeGate,
  checkExperienceGate,
  checkGraduationYearGate,
  checkLocationAndWorkAuthGate,
} from './eligibility-rules';

export interface EligibilityEvaluationResult {
  status: OverallEligibilityStatus;
  checks: EligibilityCheckResult[];
}

/**
 * Evaluates all six independent eligibility gates and aggregates overall status:
 * - Any mandatory fail -> Not Eligible
 * - Zero fails and >= 1 needs_review -> Needs Review
 * - All applicable checks pass (or not_applicable) -> Eligible
 */
export function evaluateEligibility(
  bundle: CandidateProfileBundle,
  jd: JobDescriptionInput,
  requirements: JobRequirement[],
  preferences?: CandidateMatchPreferences,
): EligibilityEvaluationResult {
  const checks: EligibilityCheckResult[] = [
    checkExperienceGate(bundle, jd, requirements),
    checkDegreeGate(bundle, jd, requirements),
    checkGraduationYearGate(bundle, jd, requirements),
    checkCgpaGate(bundle, jd, requirements),
    checkLocationAndWorkAuthGate(bundle, jd, requirements, preferences),
    checkEmploymentTypeGate(jd, preferences),
  ];

  const hasFailure = checks.some((c) => c.mandatory && c.status === 'fail');
  if (hasFailure) {
    return { status: 'Not Eligible', checks };
  }

  const hasNeedsReview = checks.some((c) => c.status === 'needs_review');
  if (hasNeedsReview) {
    return { status: 'Needs Review', checks };
  }

  return { status: 'Eligible', checks };
}
