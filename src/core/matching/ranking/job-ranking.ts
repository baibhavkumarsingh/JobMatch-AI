import type { JobMatchEvaluation, OverallEligibilityStatus } from '../types/matching';

const ELIGIBILITY_RANK_ORDER: Readonly<Record<OverallEligibilityStatus, number>> = {
  Eligible: 3,
  'Needs Review': 2,
  'Not Eligible': 1,
};

/**
 * Deterministic job ranking:
 * 1. Eligibility status (Eligible > Needs Review > Not Eligible)
 * 2. Data sufficiency (computed > insufficient_data)
 * 3. Technical match score (descending)
 * 4. Evidence quality score (descending)
 * 5. Data completeness score (descending)
 * 6. Stable lexicographical tie-breakers (jobTitle, company, jobId)
 */
export function rankJobEvaluations(
  evaluations: readonly JobMatchEvaluation[],
): JobMatchEvaluation[] {
  return [...evaluations].sort((a, b) => {
    const eligDiff =
      ELIGIBILITY_RANK_ORDER[b.eligibility.status] -
      ELIGIBILITY_RANK_ORDER[a.eligibility.status];
    if (eligDiff !== 0) return eligDiff;

    const aComputed = a.technicalMatch.status === 'computed' ? 1 : 0;
    const bComputed = b.technicalMatch.status === 'computed' ? 1 : 0;
    if (bComputed !== aComputed) return bComputed - aComputed;

    const scoreDiff = (b.technicalMatch.score ?? -1) - (a.technicalMatch.score ?? -1);
    if (scoreDiff !== 0) return scoreDiff;

    const evidenceDiff = b.evidenceQualityScore - a.evidenceQualityScore;
    if (Math.abs(evidenceDiff) > 1e-6) return evidenceDiff;

    const completenessDiff = b.dataCompletenessScore - a.dataCompletenessScore;
    if (Math.abs(completenessDiff) > 1e-6) return completenessDiff;

    const titleDiff = a.jobTitle.localeCompare(b.jobTitle);
    if (titleDiff !== 0) return titleDiff;

    const companyDiff = a.company.localeCompare(b.company);
    if (companyDiff !== 0) return companyDiff;

    return a.jobId.localeCompare(b.jobId);
  });
}
