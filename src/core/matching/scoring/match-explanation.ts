import type {
  JobRequirement,
  MatchMechanism,
  RequirementMatchExplanation,
} from '../types/matching';
import type { CandidateSkillEvidenceCandidate } from './evidence-scoring';

export function buildRequirementExplanation(
  req: JobRequirement,
  evidence: CandidateSkillEvidenceCandidate | undefined,
): RequirementMatchExplanation {
  const canonical = req.normalizedValue;

  if (!evidence || evidence.weight === 0) {
    const isUnverified = evidence?.tier === 'unverified';
    return {
      requirementId: req.id,
      originalRequirement: req.originalText,
      normalizedSkill: canonical,
      classification: req.classification,
      matched: false,
      matchMechanism: isUnverified ? 'unverified' : 'missing',
      viaChildSkill: null,
      evidenceCategory: isUnverified ? 'unverified' : 'missing',
      evidenceWeight: 0,
      supportingExcerpt: evidence?.supportingExcerpt ?? null,
      sourceSection: evidence?.sourceSection ?? null,
      pageNumber: evidence?.pageNumber ?? null,
      requirementConfidence: req.confidence,
      requirementReviewStatus: req.reviewStatus,
      requirementSourceExcerpt: req.sourceExcerpt,
      explanation: isUnverified
        ? `${canonical ?? req.originalText}: Listed as unverified in resume without verified supporting evidence (weight 0.00).`
        : `${canonical ?? req.originalText}: Missing — no supporting evidence found in stored candidate profile (weight 0.00).`,
    };
  }

  let matchMechanism: MatchMechanism = 'exact';
  if (evidence.viaParentSkill) {
    matchMechanism = 'parent_inference';
  } else {
    const jdExact =
      canonical !== null &&
      req.originalText.trim().toLowerCase() === canonical.toLowerCase();
    const resumeExact =
      canonical !== null &&
      evidence.originalWording.trim().toLowerCase() === canonical.toLowerCase();
    matchMechanism = jdExact && resumeExact ? 'exact' : 'alias';
  }

  const mechanismNote =
    matchMechanism === 'parent_inference'
      ? ` (one-way parent inference from ${evidence.viaParentSkill})`
      : matchMechanism === 'alias'
        ? ` (taxonomy alias match: JD "${req.originalText}" ↔ Resume "${evidence.originalWording}")`
        : ' (exact canonical skill match)';

  const pageNote = evidence.pageNumber !== null ? `, Page ${evidence.pageNumber}` : '';

  return {
    requirementId: req.id,
    originalRequirement: req.originalText,
    normalizedSkill: canonical,
    classification: req.classification,
    matched: true,
    matchMechanism,
    viaChildSkill: evidence.viaParentSkill,
    evidenceCategory: evidence.tier,
    evidenceWeight: evidence.weight,
    supportingExcerpt: evidence.supportingExcerpt,
    sourceSection: evidence.sourceSection,
    pageNumber: evidence.pageNumber,
    requirementConfidence: req.confidence,
    requirementReviewStatus: req.reviewStatus,
    requirementSourceExcerpt: req.sourceExcerpt,
    explanation: `${canonical ?? req.originalText}: Matched${mechanismNote} — ${evidence.tier.replace(/_/g, ' ')} (weight ${evidence.weight.toFixed(2)}) from ${evidence.sourceSection}${pageNote}.`,
  };
}
