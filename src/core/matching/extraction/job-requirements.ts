import { extractCanonicalSkillsFromText, normalizeSkillName } from '../taxonomy/normalizer';
import type {
  JobDescriptionInput,
  JobRequirement,
  RequirementClassification,
} from '../types/matching';
import {
  classifyRequirementLine,
  detectJdSectionHeading,
  detectRequirementTypeFromLine,
  type JdSectionContext,
} from './requirement-classifier';

function splitSkillInputItem(rawItem: string): Array<{ canonical: string; original: string }> {
  const matchedCatalog = extractCanonicalSkillsFromText(rawItem);
  if (matchedCatalog.length > 0) {
    return matchedCatalog.map((m) => ({ canonical: m.canonical, original: m.originalText }));
  }

  // Fallback for valid non-catalog skill names (e.g. "Elixir", "Snowflake") split by commas
  const segments = rawItem
    .split(/\s*,\s*|\s+\band\b\s+/i)
    .map((s) => s.trim())
    .filter(Boolean);

  return segments.map((seg) => ({
    canonical: normalizeSkillName(seg),
    original: seg,
  }));
}

export function extractJobRequirements(jd: JobDescriptionInput): JobRequirement[] {
  const requirements: JobRequirement[] = [];
  const seenSkillKeys = new Set<string>();
  let seq = 1;

  const nextId = (prefix: string) => `${prefix}_${seq++}`;

  const addSkillList = (
    items: readonly string[] | undefined,
    classification: RequirementClassification,
    isMandatory: boolean,
    confidence: 'high' | 'medium' | 'low',
    reviewStatus: 'auto_classified' | 'needs_review',
  ) => {
    if (!items) return;
    for (const rawItem of items) {
      const extracted = splitSkillInputItem(rawItem);
      for (const skill of extracted) {
        if (!skill.canonical) continue;
        const dedupKey = `${classification}:${skill.canonical.toLowerCase()}`;
        if (seenSkillKeys.has(dedupKey)) continue;
        seenSkillKeys.add(dedupKey);

        requirements.push({
          id: nextId('skill'),
          originalText: skill.original,
          normalizedValue: skill.canonical,
          requirementType: 'skill',
          classification,
          isMandatory,
          sourceExcerpt: rawItem.trim(),
          confidence,
          reviewStatus,
        });
      }
    }
  };

  addSkillList(jd.requiredSkills, 'required', true, 'high', 'auto_classified');
  addSkillList(jd.preferredSkills, 'preferred', false, 'high', 'auto_classified');

  if (jd.requiredExperienceText?.trim()) {
    requirements.push({
      id: nextId('exp'),
      originalText: jd.requiredExperienceText.trim(),
      normalizedValue: jd.requiredExperienceText.trim(),
      requirementType: 'experience',
      classification: 'required',
      isMandatory: true,
      sourceExcerpt: jd.requiredExperienceText.trim(),
      confidence: 'high',
      reviewStatus: 'auto_classified',
    });
  }

  if (jd.educationText?.trim()) {
    const cls = classifyRequirementLine(jd.educationText, 'required');
    requirements.push({
      id: nextId('edu'),
      originalText: jd.educationText.trim(),
      normalizedValue: jd.educationText.trim(),
      requirementType: 'education',
      classification: cls.classification,
      isMandatory: cls.isMandatory,
      sourceExcerpt: jd.educationText.trim(),
      confidence: cls.confidence,
      reviewStatus: cls.reviewStatus,
    });
  }

  if (jd.graduationYearText?.trim()) {
    requirements.push({
      id: nextId('grad'),
      originalText: jd.graduationYearText.trim(),
      normalizedValue: jd.graduationYearText.trim(),
      requirementType: 'graduation_year',
      classification: 'required',
      isMandatory: true,
      sourceExcerpt: jd.graduationYearText.trim(),
      confidence: 'high',
      reviewStatus: 'auto_classified',
    });
  }

  if (jd.cgpaText?.trim()) {
    requirements.push({
      id: nextId('cgpa'),
      originalText: jd.cgpaText.trim(),
      normalizedValue: jd.cgpaText.trim(),
      requirementType: 'cgpa',
      classification: 'required',
      isMandatory: true,
      sourceExcerpt: jd.cgpaText.trim(),
      confidence: 'high',
      reviewStatus: 'auto_classified',
    });
  }

  if (jd.workAuthorizationText?.trim() || jd.country?.trim() || jd.location?.trim()) {
    const excerpt = [jd.workAuthorizationText, jd.country, jd.location]
      .filter((v): v is string => Boolean(v?.trim()))
      .join(' · ');
    requirements.push({
      id: nextId('loc'),
      originalText: excerpt,
      normalizedValue: jd.country?.trim() || jd.location?.trim() || excerpt,
      requirementType: 'location_work_auth',
      classification: jd.workAuthorizationText?.trim() ? 'required' : 'uncertain',
      isMandatory: Boolean(jd.workAuthorizationText?.trim()),
      sourceExcerpt: excerpt,
      confidence: jd.workAuthorizationText?.trim() ? 'high' : 'medium',
      reviewStatus: jd.workAuthorizationText?.trim() ? 'auto_classified' : 'needs_review',
    });
  }

  if (jd.employmentType && jd.employmentType !== 'unknown') {
    requirements.push({
      id: nextId('type'),
      originalText: jd.employmentType,
      normalizedValue: jd.employmentType,
      requirementType: 'employment_type',
      classification: 'required',
      isMandatory: true,
      sourceExcerpt: jd.employmentType,
      confidence: 'high',
      reviewStatus: 'auto_classified',
    });
  }

  for (const resp of jd.responsibilities ?? []) {
    const trimmed = resp.trim();
    if (!trimmed) continue;
    requirements.push({
      id: nextId('resp'),
      originalText: trimmed,
      normalizedValue: null,
      requirementType: 'responsibility',
      classification: 'required',
      isMandatory: false,
      sourceExcerpt: trimmed,
      confidence: 'high',
      reviewStatus: 'auto_classified',
    });
  }

  for (const cond of jd.otherMandatoryConditions ?? []) {
    const trimmed = cond.trim();
    if (!trimmed) continue;
    requirements.push({
      id: nextId('cond'),
      originalText: trimmed,
      normalizedValue: trimmed,
      requirementType: 'other_condition',
      classification: 'required',
      isMandatory: true,
      sourceExcerpt: trimmed,
      confidence: 'high',
      reviewStatus: 'auto_classified',
    });
  }

  // Parse rawText deterministically if supplied
  if (jd.rawText?.trim()) {
    let section: JdSectionContext = 'general';
    const rawLines = jd.rawText
      .split(/\r?\n/)
      .map((l) => l.replace(/^[•\-*▪]\s*/, '').trim())
      .filter(Boolean);

    for (const line of rawLines) {
      const heading = detectJdSectionHeading(line);
      if (heading) {
        section = heading;
        continue;
      }

      // Skip company overview, marketing, benefits, and EEO sections so tech mentions aren't turned into requirements
      if (section === 'company_about') {
        continue;
      }

      const cls = classifyRequirementLine(line, section);
      const matchedSkills = extractCanonicalSkillsFromText(line);

      for (const skill of matchedSkills) {
        const dedupKey = `${cls.classification}:${skill.canonical.toLowerCase()}`;
        if (seenSkillKeys.has(dedupKey)) {
          // Preserve raw alias wording (e.g. "Postgres" instead of pre-canonicalized "PostgreSQL")
          const existing = requirements.find(
            (r) =>
              r.requirementType === 'skill' &&
              r.classification === cls.classification &&
              (r.normalizedValue ?? '').toLowerCase() === skill.canonical.toLowerCase(),
          );
          if (existing && skill.originalText.toLowerCase() !== skill.canonical.toLowerCase()) {
            existing.originalText = skill.originalText;
            existing.sourceExcerpt = line;
          }
          continue;
        }
        seenSkillKeys.add(dedupKey);

        requirements.push({
          id: nextId('skill'),
          originalText: skill.originalText,
          normalizedValue: skill.canonical,
          requirementType: 'skill',
          classification: cls.classification,
          isMandatory: cls.isMandatory,
          sourceExcerpt: line,
          confidence: cls.confidence,
          reviewStatus: cls.reviewStatus,
        });
      }

      if (section === 'responsibilities') {
        requirements.push({
          id: nextId('resp'),
          originalText: line,
          normalizedValue: null,
          requirementType: 'responsibility',
          classification: 'required',
          isMandatory: false,
          sourceExcerpt: line,
          confidence: 'medium',
          reviewStatus: 'auto_classified',
        });
      } else {
        const detectedType = detectRequirementTypeFromLine(line);
        if (detectedType !== 'other_condition') {
          requirements.push({
            id: nextId('cond'),
            originalText: line,
            normalizedValue: line,
            requirementType: detectedType,
            classification: cls.classification,
            isMandatory: cls.isMandatory,
            sourceExcerpt: line,
            confidence: cls.confidence,
            reviewStatus: cls.reviewStatus,
          });
        }
      }
    }
  }

  return requirements;
}
