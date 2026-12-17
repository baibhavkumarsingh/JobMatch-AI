import type { RequirementClassification, RequirementType } from '../types/matching';

export type JdSectionContext =
  | 'required'
  | 'preferred'
  | 'responsibilities'
  | 'general'
  | 'company_about';

export interface ClassificationResult {
  classification: RequirementClassification;
  isMandatory: boolean;
  confidence: 'high' | 'medium' | 'low';
  reviewStatus: 'auto_classified' | 'needs_review';
}

const PREFERRED_CUE_REGEX =
  /\b(preferred|nice\s+to\s+have|plus|bonus|desirable|advantageous|good\s+to\s+have|optional)\b/i;

const MANDATORY_CUE_REGEX =
  /\b(required|must\s+have|mandatory|minimum|essential|strong\s+proficiency|required\s+qualifications|accepts\s+fresh)\b/i;

export function detectJdSectionHeading(line: string): JdSectionContext | null {
  const cleaned = line.replace(/[:\-–—]+$/g, '').trim().toLowerCase();
  if (!cleaned || cleaned.length > 55) {
    return null;
  }

  if (
    /^(about\s+(us|the\s+company|our\s+company)|who\s+we\s+are|company\s+overview|benefits|perks(\s+and\s+benefits)?|what\s+we\s+offer|why\s+join\s+us|culture(\s+&\s+values)?|equal\s+opportunity(\s+employer)?|eeo(\s+statement)?)$/.test(
      cleaned,
    )
  ) {
    return 'company_about';
  }
  if (/^(preferred|nice\s+to\s+have|bonus|good\s+to\s+have|optional)(\s+qualifications|\s+skills)?$/.test(cleaned)) {
    return 'preferred';
  }
  if (/^(requirements?|required(\s+skills|\s+qualifications)?|minimum\s+qualifications|must\s+have|qualifications|eligibility)$/.test(cleaned)) {
    return 'required';
  }
  if (/^(responsibilities|key\s+responsibilities|what\s+you('ll|\s+will)\s+do|role\s+overview)$/.test(cleaned)) {
    return 'responsibilities';
  }

  return null;
}

export function classifyRequirementLine(
  line: string,
  section: JdSectionContext,
): ClassificationResult {
  if (/\b(or\s+equivalent|relevant\s+degree|recent\s+graduate|familiarity\s+with)\b/i.test(line) && !PREFERRED_CUE_REGEX.test(line) && !/\b(required|must\s+have|mandatory)\b/i.test(line)) {
    return {
      classification: 'uncertain',
      isMandatory: false,
      confidence: 'low',
      reviewStatus: 'needs_review',
    };
  }

  if (PREFERRED_CUE_REGEX.test(line)) {
    return {
      classification: 'preferred',
      isMandatory: false,
      confidence: 'high',
      reviewStatus: 'auto_classified',
    };
  }

  if (MANDATORY_CUE_REGEX.test(line)) {
    return {
      classification: 'required',
      isMandatory: true,
      confidence: 'high',
      reviewStatus: 'auto_classified',
    };
  }

  if (section === 'preferred') {
    return {
      classification: 'preferred',
      isMandatory: false,
      confidence: 'medium',
      reviewStatus: 'auto_classified',
    };
  }

  if (section === 'required') {
    return {
      classification: 'required',
      isMandatory: true,
      confidence: 'medium',
      reviewStatus: 'auto_classified',
    };
  }

  // Cannot confidently determine mandatory vs preferred -> mark for review
  return {
    classification: 'uncertain',
    isMandatory: false,
    confidence: 'low',
    reviewStatus: 'needs_review',
  };
}

export function detectRequirementTypeFromLine(line: string): RequirementType {
  if (/\b(cgpa|gpa|percentage|aggregate)\b/i.test(line)) {
    return 'cgpa';
  }
  if (/\b(graduat(e|ion|ing)|batch|class\s+of\s+20\d{2})\b/i.test(line)) {
    return 'graduation_year';
  }
  if (/\b(b\.?\s?tech|b\.?\s?e\.?|bachelor|master|m\.?\s?tech|m\.?\s?s\.?|phd|degree|diploma)\b/i.test(line)) {
    return 'education';
  }
  if (/\b(\d+\s*\+?\s*(?:years?|yrs?|months?)\s+(?:of\s+)?experience|fresher|fresh\s+graduate|entry[\s-]level)\b/i.test(line)) {
    return 'experience';
  }
  if (/\b(work\s+authoriz|visa|citizenship|eligible\s+to\s+work|relocation|sponsorship)\b/i.test(line)) {
    return 'location_work_auth';
  }
  if (/\b(full[\s-]time|internship|part[\s-]time|contract)\b/i.test(line)) {
    return 'employment_type';
  }
  return 'other_condition';
}
