import type { CandidateProfileBundle } from '../../types/resume';
import type {
  JobRequirement,
  RequirementMatchExplanation,
  TechnicalMatchResult,
} from '../types/matching';
import {
  buildCandidateProjectBm25Index,
  scoreProjectsWithBm25,
  tokenizeForBm25,
  type ProjectBm25Index,
} from './bm25';
import {
  buildCandidateEvidenceIndex,
  type CandidateSkillEvidenceCandidate,
} from './evidence-scoring';
import { buildRequirementExplanation } from './match-explanation';

export interface PreparedCandidateMatchContext {
  bundle: CandidateProfileBundle;
  evidenceIndex: Map<string, CandidateSkillEvidenceCandidate>;
  projectBm25Index: ProjectBm25Index;
}

export function prepareCandidateMatchContext(
  bundle: CandidateProfileBundle,
): PreparedCandidateMatchContext {
  return {
    bundle,
    evidenceIndex: buildCandidateEvidenceIndex(bundle),
    projectBm25Index: buildCandidateProjectBm25Index(bundle),
  };
}

export function computeTechnicalMatch(
  context: PreparedCandidateMatchContext,
  requirements: JobRequirement[],
): TechnicalMatchResult {
  const skillRequirements = requirements.filter((r) => r.requirementType === 'skill');
  const requiredSkills = skillRequirements.filter((r) => r.classification === 'required');
  const preferredSkills = skillRequirements.filter((r) => r.classification === 'preferred');
  const uncertainSkills = skillRequirements.filter((r) => r.classification === 'uncertain');

  // If skills exist without clear section cue (uncertain), evaluate them in explanations without faking mandatory status,
  // and guard against empty JDs returning artificial high scores.
  const responsibilityTexts = requirements
    .filter((r) => r.requirementType === 'responsibility')
    .map((r) => r.originalText);

  const bm25QueryText = [
    ...responsibilityTexts,
    ...skillRequirements.map((s) => s.normalizedValue ?? s.originalText),
  ].join(' ');

  const queryTokens = tokenizeForBm25(bm25QueryText);

  if (skillRequirements.length === 0 && queryTokens.length < 3) {
    return {
      status: 'insufficient_data',
      insufficientDataReason:
        'Job description does not contain enough extractable technical skills or technical responsibilities to compute a reliable match score.',
      score: null,
      sReq: null,
      sPref: null,
      usedNoPreferredFormula: false,
      projectScore: null,
      bm25Raw: 0,
      matchedRequiredCount: 0,
      requiredCount: 0,
      matchedPreferredCount: 0,
      preferredCount: 0,
      requirementExplanations: [],
    };
  }

  const explanations: RequirementMatchExplanation[] = [];

  const evalSkillGroup = (group: JobRequirement[]) => {
    let weightSum = 0;
    let matchedCount = 0;
    for (const req of group) {
      const key = (req.normalizedValue ?? req.originalText).toLowerCase();
      const evidence = context.evidenceIndex.get(key);
      const expl = buildRequirementExplanation(req, evidence);
      explanations.push(expl);
      weightSum += expl.evidenceWeight;
      if (expl.matched) matchedCount++;
    }
    return { weightSum, matchedCount };
  };

  // Treat uncertain-classification skill requirements as fallback required skills ONLY if no explicit requiredSkills exist
  const effectiveRequired =
    requiredSkills.length > 0 ? requiredSkills : uncertainSkills;
  const reqEval = evalSkillGroup(effectiveRequired);
  const prefEval = evalSkillGroup(preferredSkills);

  if (requiredSkills.length > 0 && uncertainSkills.length > 0) {
    const alreadyClassified = new Set(
      [...effectiveRequired, ...preferredSkills].map((r) =>
        (r.normalizedValue ?? r.originalText).toLowerCase(),
      ),
    );
    const remainingUncertain = uncertainSkills.filter(
      (r) => !alreadyClassified.has((r.normalizedValue ?? r.originalText).toLowerCase()),
    );
    if (remainingUncertain.length > 0) {
      evalSkillGroup(remainingUncertain);
    }
  }

  if (effectiveRequired.length === 0 && preferredSkills.length === 0 && queryTokens.length < 3) {
    return {
      status: 'insufficient_data',
      insufficientDataReason:
        'No technical skill requirements or substantive technical responsibilities were extracted.',
      score: null,
      sReq: null,
      sPref: null,
      usedNoPreferredFormula: false,
      projectScore: null,
      bm25Raw: 0,
      matchedRequiredCount: 0,
      requiredCount: 0,
      matchedPreferredCount: 0,
      preferredCount: 0,
      requirementExplanations: explanations,
    };
  }

  const sReq =
    effectiveRequired.length > 0
      ? (reqEval.weightSum / effectiveRequired.length) * 100
      : 0;

  const hasPreferred = preferredSkills.length > 0;
  const sPref = hasPreferred
    ? (prefEval.weightSum / preferredSkills.length) * 100
    : 50;

  const bm25 = scoreProjectsWithBm25(context.projectBm25Index, bm25QueryText);
  const projectScore = bm25.normalizedScore;

  let rawFinal: number;
  if (hasPreferred) {
    rawFinal = 0.55 * sReq + 0.15 * sPref + 0.3 * projectScore;
  } else {
    rawFinal = 0.65 * sReq + 0.35 * projectScore;
  }

  const clampedScore = Math.min(100, Math.max(0, Math.round(rawFinal)));
  const scoreFormulaSummary = hasPreferred
    ? `Deterministic lexical + BM25 formula: 0.55×${sReq.toFixed(1)} (Sreq) + 0.15×${sPref.toFixed(1)} (Spref) + 0.30×${projectScore.toFixed(1)} (Project BM25) = ${clampedScore}%`
    : `Deterministic lexical + BM25 formula (no preferred skills): 0.65×${sReq.toFixed(1)} (Sreq) + 0.35×${projectScore.toFixed(1)} (Project BM25) = ${clampedScore}%`;

  return {
    status: 'computed',
    insufficientDataReason: null,
    score: clampedScore,
    sReq: Number(sReq.toFixed(2)),
    sPref: Number(sPref.toFixed(2)),
    usedNoPreferredFormula: !hasPreferred,
    projectScore,
    bm25Raw: bm25.rawScore,
    matchedRequiredCount: reqEval.matchedCount,
    requiredCount: effectiveRequired.length,
    matchedPreferredCount: prefEval.matchedCount,
    preferredCount: preferredSkills.length,
    requirementExplanations: explanations,
    scoreFormulaSummary,
  };
}
