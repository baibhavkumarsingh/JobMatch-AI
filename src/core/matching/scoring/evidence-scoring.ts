import type { CandidateProfileBundle, SkillEvidenceEntry } from '../../types/resume';
import { getSupportedParentSkills } from '../taxonomy/aliases';
import { extractCanonicalSkillsFromText, normalizeSkillName } from '../taxonomy/normalizer';
import type { MatchEvidenceTier } from '../types/matching';

export const EVIDENCE_WEIGHTS: Readonly<Record<MatchEvidenceTier, number>> = {
  professional_experience: 1.0,
  internship_experience: 1.0,
  project_demonstrated: 0.9,
  certification: 0.55,
  claimed_only: 0.35,
  unverified: 0.0,
  missing: 0.0,
};

export interface CandidateSkillEvidenceCandidate {
  canonicalSkill: string;
  originalWording: string;
  viaParentSkill: string | null;
  tier: MatchEvidenceTier;
  weight: number;
  supportingExcerpt: string;
  sourceSection: string;
  pageNumber: number | null;
}

function classifyLedgerEntryTier(entry: SkillEvidenceEntry): MatchEvidenceTier {
  switch (entry.category) {
    case 'experienceDemonstrated':
      return entry.sourceSection.toLowerCase().includes('internship')
        ? 'internship_experience'
        : 'professional_experience';
    case 'projectDemonstrated':
      return 'project_demonstrated';
    case 'claimed':
      return 'claimed_only';
    case 'unverified':
      // Unverified awards 0.00 unless user explicitly verified it with supporting evidence.
      return entry.verificationStatus === 'user_verified' &&
        entry.supportingExcerpt.trim().length > 0
        ? 'claimed_only'
        : 'unverified';
  }
}

/**
 * Indexes all valid candidate skill evidence by canonical skill name (keeping the highest-weight evidence).
 * Respects strict boundaries:
 * - Unverified entries give 0.00 unless verified with supporting text.
 * - Certifications give 0.55 when no stronger work/project evidence exists.
 * - Explicit one-way parent skills (e.g., PostgreSQL/SQLite -> SQL) are recorded transparently
 *   without ever allowing reverse inference (SQL -> SQLite).
 */
export function buildCandidateEvidenceIndex(
  bundle: CandidateProfileBundle,
): Map<string, CandidateSkillEvidenceCandidate> {
  const index = new Map<string, CandidateSkillEvidenceCandidate>();

  const upsert = (candidate: CandidateSkillEvidenceCandidate) => {
    const key = candidate.canonicalSkill.toLowerCase();
    const existing = index.get(key);
    if (!existing || candidate.weight > existing.weight) {
      index.set(key, candidate);
    }
  };

  // 1. Direct entries from Skill Evidence Ledger
  for (const entry of bundle.skillEvidence) {
    const canonical = normalizeSkillName(entry.normalizedSkill);
    if (!canonical) continue;

    const tier = classifyLedgerEntryTier(entry);
    const weight = EVIDENCE_WEIGHTS[tier];

    upsert({
      canonicalSkill: canonical,
      originalWording: entry.originalWording || canonical,
      viaParentSkill: null,
      tier,
      weight,
      supportingExcerpt: entry.supportingExcerpt,
      sourceSection: entry.sourceSection,
      pageNumber: entry.pageNumber,
    });

    // Propagate strictly one-way documented parent skills only when positive evidence exists
    if (weight > 0) {
      for (const parentSkill of getSupportedParentSkills(canonical)) {
        upsert({
          canonicalSkill: parentSkill,
          originalWording: entry.originalWording || canonical,
          viaParentSkill: canonical,
          tier,
          weight,
          supportingExcerpt: entry.supportingExcerpt,
          sourceSection: entry.sourceSection,
          pageNumber: entry.pageNumber,
        });
      }
    }
  }

  // 2. Supplement directly from Project Technologies & Descriptions (in case user manually edited projects)
  for (const projTech of bundle.profile.fields.projectTechnologies.value ?? []) {
    const matchingDesc = (bundle.profile.fields.projectDescriptions.value ?? []).find(
      (d) => d.projectId === projTech.projectId,
    );
    const excerpt = matchingDesc?.excerpt || matchingDesc?.description || projTech.title;
    const pageNumber = matchingDesc?.pageNumber ?? null;

    for (const rawTech of projTech.technologies) {
      const canonical = normalizeSkillName(rawTech);
      if (!canonical) continue;

      upsert({
        canonicalSkill: canonical,
        originalWording: rawTech,
        viaParentSkill: null,
        tier: 'project_demonstrated',
        weight: EVIDENCE_WEIGHTS.project_demonstrated,
        supportingExcerpt: excerpt,
        sourceSection: `Projects · ${projTech.title}`,
        pageNumber,
      });

      for (const parentSkill of getSupportedParentSkills(canonical)) {
        upsert({
          canonicalSkill: parentSkill,
          originalWording: rawTech,
          viaParentSkill: canonical,
          tier: 'project_demonstrated',
          weight: EVIDENCE_WEIGHTS.project_demonstrated,
          supportingExcerpt: excerpt,
          sourceSection: `Projects · ${projTech.title}`,
          pageNumber,
        });
      }
    }
  }

  // 3. Supplement from Certifications (weight 0.55)
  const certList = bundle.profile.fields.certifications.value ?? [];
  const certPage = bundle.profile.fields.certifications.provenance.pageNumber;
  for (const certText of certList) {
    for (const match of extractCanonicalSkillsFromText(certText)) {
      upsert({
        canonicalSkill: match.canonical,
        originalWording: match.originalText,
        viaParentSkill: null,
        tier: 'certification',
        weight: EVIDENCE_WEIGHTS.certification,
        supportingExcerpt: certText,
        sourceSection: 'Certifications',
        pageNumber: certPage,
      });
    }
  }

  // 4. Supplement manually edited skill fields ONLY as claimed_only (0.35) if absent from ledger
  const skillBuckets = [
    bundle.profile.fields.programmingLanguages.value,
    bundle.profile.fields.frameworks.value,
    bundle.profile.fields.libraries.value,
    bundle.profile.fields.databases.value,
    bundle.profile.fields.developmentTools.value,
    bundle.profile.fields.cloudTechnologies.value,
    bundle.profile.fields.technicalSkills.value,
  ];
  for (const list of skillBuckets) {
    for (const raw of list ?? []) {
      const canonical = normalizeSkillName(raw);
      if (!canonical) continue;
      if (!index.has(canonical.toLowerCase())) {
        upsert({
          canonicalSkill: canonical,
          originalWording: raw,
          viaParentSkill: null,
          tier: 'claimed_only',
          weight: EVIDENCE_WEIGHTS.claimed_only,
          supportingExcerpt: raw,
          sourceSection: 'Skills (Profile Field)',
          pageNumber: null,
        });
      }
    }
  }

  return index;
}
