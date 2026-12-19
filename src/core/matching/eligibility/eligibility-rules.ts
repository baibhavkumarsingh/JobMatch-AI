import type { CandidateProfileBundle } from '../../types/resume';
import {
  extractStructuredExperience,
  isNonRequirementNumberContext,
} from '../extraction/experience-intelligence';
import type {
  CandidateMatchPreferences,
  EligibilityCheckResult,
  JobDescriptionInput,
  JobRequirement,
} from '../types/matching';

function parseMinimumExperienceYears(text: string): {
  status: 'parsed' | 'ambiguous' | 'preferred_only' | 'domain_or_skill_only';
  minYears: number;
  detailLabel?: string;
} {
  if (isNonRequirementNumberContext(text)) {
    return { status: 'ambiguous', minYears: 0 };
  }

  const structured = extractStructuredExperience([text], null, { allowBareDuration: true });
  if (structured.classification === 'preferred') {
    return { status: 'preferred_only', minYears: 0 };
  }
  if (structured.overallMinYears !== null) {
    return { status: 'parsed', minYears: structured.overallMinYears };
  }
  if (structured.acceptsFresherOrGraduate) {
    return { status: 'parsed', minYears: 0 };
  }
  const first = structured.skillSpecificExperience[0];
  if (first) {
    return {
      status: 'domain_or_skill_only',
      minYears: first.minYears,
      detailLabel: `${first.minYears}+ year(s) of ${first.skill} experience`,
    };
  }
  if (structured.relevantDomainExperience) {
    const dom = structured.relevantDomainExperience;
    return {
      status: 'domain_or_skill_only',
      minYears: dom.minYears,
      detailLabel: `${dom.minYears}+ year(s) of ${dom.domain}`,
    };
  }

  return { status: 'ambiguous', minYears: 0 };
}

export function checkExperienceGate(
  bundle: CandidateProfileBundle,
  jd: JobDescriptionInput,
  requirements: JobRequirement[],
): EligibilityCheckResult {
  const mandatoryExpReqs = requirements.filter(
    (r) => r.requirementType === 'experience' && r.isMandatory && r.classification !== 'preferred',
  );
  const rawText =
    jd.requiredExperienceText?.trim() || mandatoryExpReqs.map((r) => r.originalText).join(' ').trim();

  if (!rawText) {
    return {
      gate: 'experience',
      label: 'Experience',
      status: 'not_applicable',
      mandatory: false,
      reason: 'No experience requirement specified in job description.',
      jdExcerpt: null,
      candidateExcerpt: null,
    };
  }

  const parsed = parseMinimumExperienceYears(rawText);
  if (parsed.status === 'preferred_only') {
    return {
      gate: 'experience',
      label: 'Experience',
      status: 'not_applicable',
      mandatory: false,
      reason: `Experience stated as preferred rather than mandatory ("${rawText}").`,
      jdExcerpt: rawText,
      candidateExcerpt: bundle.profile.fields.totalProfessionalExperience.provenance.excerpt,
    };
  }
  if (parsed.status === 'domain_or_skill_only') {
    return {
      gate: 'experience',
      label: 'Experience',
      status: 'needs_review',
      mandatory: true,
      reason: `Job specifies ${parsed.detailLabel} (overall professional industry years unspecified); verify candidate's relevant background.`,
      jdExcerpt: rawText,
      candidateExcerpt: bundle.profile.fields.totalProfessionalExperience.provenance.excerpt,
    };
  }
  if (parsed.status === 'ambiguous') {
    return {
      gate: 'experience',
      label: 'Experience',
      status: 'needs_review',
      mandatory: true,
      reason: `Experience requirement ("${rawText}") could not be mapped cleanly to a numeric minimum.`,
      jdExcerpt: rawText,
      candidateExcerpt: bundle.profile.fields.totalProfessionalExperience.provenance.excerpt,
    };
  }

  const profField = bundle.profile.fields.totalProfessionalExperience;
  const fresherField = bundle.profile.fields.fresherOrExperiencedStatus;
  const internCount = bundle.profile.fields.internshipExperience.value?.length ?? 0;

  if (parsed.minYears === 0) {
    if (profField.status === 'found' || fresherField.status === 'found') {
      return {
        gate: 'experience',
        label: 'Experience',
        status: 'pass',
        mandatory: true,
        reason: 'Entry-level / fresh graduate requirement satisfied.',
        jdExcerpt: rawText,
        candidateExcerpt:
          profField.value?.formatted ?? fresherField.provenance.excerpt ?? 'Fresher profile',
      };
    }
    return {
      gate: 'experience',
      label: 'Experience',
      status: 'needs_review',
      mandatory: true,
      reason: 'Job accepts freshers/entry-level, but candidate experience status is unknown.',
      jdExcerpt: rawText,
      candidateExcerpt: null,
    };
  }

  if (profField.status === 'unknown' || profField.value === null) {
    if (fresherField.status === 'found' && fresherField.value === 'fresher' && parsed.minYears >= 2) {
      return {
        gate: 'experience',
        label: 'Experience',
        status: 'fail',
        mandatory: true,
        reason: `Requires ${parsed.minYears}+ year(s) of full-time professional experience; candidate profile indicates fresher status (0 full-time years).`,
        jdExcerpt: rawText,
        candidateExcerpt: fresherField.provenance.excerpt ?? 'Fresher',
      };
    }
    return {
      gate: 'experience',
      label: 'Experience',
      status: 'needs_review',
      mandatory: true,
      reason: `Job requires ${parsed.minYears}+ year(s) of professional experience, but candidate full-time duration is unknown.`,
      jdExcerpt: rawText,
      candidateExcerpt: null,
    };
  }

  const candidateYears = profField.value.months / 12;
  if (candidateYears >= parsed.minYears) {
    return {
      gate: 'experience',
      label: 'Experience',
      status: 'pass',
      mandatory: true,
      reason: `Candidate has ${profField.value.formatted} full-time experience (meets ${parsed.minYears}+ yr requirement).`,
      jdExcerpt: rawText,
      candidateExcerpt: profField.provenance.excerpt ?? profField.value.formatted,
    };
  }

  const internNote =
    internCount > 0
      ? ' Internship experience demonstrates technical skills but does not count as mandatory full-time professional experience.'
      : '';

  return {
    gate: 'experience',
    label: 'Experience',
    status: 'fail',
    mandatory: true,
    reason: `Requires ${parsed.minYears}+ year(s) of full-time professional experience; candidate profile shows ${profField.value.formatted}.${internNote}`,
    jdExcerpt: rawText,
    candidateExcerpt: profField.provenance.excerpt ?? profField.value.formatted,
  };
}

type DegreeLevel = 0 | 1 | 2 | 3;

function parseDegreeLevel(text: string): DegreeLevel | null {
  if (/\b(ph\.?\s?d|doctorate)\b/i.test(text)) return 3;
  if (/\b(m\.?\s?tech|m\.?\s?e\.?|m\.?\s?s\.?|mca|m\.?\s?sc|master(?:'s)?)\b/i.test(text)) return 2;
  if (/\b(b\.?\s?tech|b\.?\s?e\.?|b\.?\s?s\.?|bca|b\.?\s?sc|bachelor(?:'s)?|undergraduate)\b/i.test(text)) {
    return 1;
  }
  if (/\b(diploma|associate)\b/i.test(text)) return 0;
  return null;
}

const CS_BRANCH_KEYWORDS = [
  'computer science',
  'cse',
  'information technology',
  'software engineering',
  'data science',
  'artificial intelligence',
  'computer engineering',
];

export function checkDegreeGate(
  bundle: CandidateProfileBundle,
  jd: JobDescriptionInput,
  requirements: JobRequirement[],
): EligibilityCheckResult {
  const mandatoryEduReqs = requirements.filter(
    (r) => r.requirementType === 'education' && r.classification !== 'preferred' && (r.isMandatory || r.classification === 'uncertain'),
  );
  const rawText = jd.educationText?.trim() || mandatoryEduReqs.map((r) => r.originalText).join(' ').trim();

  if (!rawText) {
    return {
      gate: 'degree',
      label: 'Education / Degree',
      status: 'not_applicable',
      mandatory: false,
      reason: 'No degree requirement specified in job description.',
      jdExcerpt: null,
      candidateExcerpt: null,
    };
  }

  const requiredLevel = parseDegreeLevel(rawText);
  if (requiredLevel === null) {
    return {
      gate: 'degree',
      label: 'Education / Degree',
      status: 'needs_review',
      mandatory: true,
      reason: `Degree requirement ("${rawText}") could not be matched to a standard qualification level.`,
      jdExcerpt: rawText,
      candidateExcerpt: bundle.profile.fields.degree.value,
    };
  }

  const candDegree = bundle.profile.fields.degree;
  const candBranch = bundle.profile.fields.branchOrSpecialization;

  const allowsEquivalent = /\bor\s+equivalent(\s+practical)?\s+experience\b/i.test(rawText);

  if (candDegree.status === 'unknown' || !candDegree.value) {
    return {
      gate: 'degree',
      label: 'Education / Degree',
      status: 'needs_review',
      mandatory: !allowsEquivalent,
      reason: allowsEquivalent
        ? `Job accepts "${rawText}"; candidate degree is unknown — review equivalent experience.`
        : 'Job specifies an education requirement, but candidate degree is unknown.',
      jdExcerpt: rawText,
      candidateExcerpt: null,
    };
  }

  const candidateLevel = parseDegreeLevel(candDegree.value);
  if (candidateLevel === null) {
    return {
      gate: 'degree',
      label: 'Education / Degree',
      status: 'needs_review',
      mandatory: !allowsEquivalent,
      reason: `Candidate degree ("${candDegree.value}") could not be compared unambiguously against "${rawText}".`,
      jdExcerpt: rawText,
      candidateExcerpt: candDegree.value,
    };
  }

  if (candidateLevel < requiredLevel) {
    if (allowsEquivalent) {
      return {
        gate: 'degree',
        label: 'Education / Degree',
        status: 'needs_review',
        mandatory: false,
        reason: `Job lists "${rawText}" allowing equivalent practical experience; candidate holds "${candDegree.value}".`,
        jdExcerpt: rawText,
        candidateExcerpt: candDegree.value,
      };
    }
    return {
      gate: 'degree',
      label: 'Education / Degree',
      status: 'fail',
      mandatory: true,
      reason: `Job requires a higher degree level ("${rawText}") than candidate holds ("${candDegree.value}").`,
      jdExcerpt: rawText,
      candidateExcerpt: candDegree.value,
    };
  }

  const requiresCsBranch = /\b(computer\s+science|cs\b|information\s+technology|software\s+engineering)\b/i.test(
    rawText,
  );
  if (requiresCsBranch) {
    const branchText = `${candDegree.value} ${candBranch.value ?? ''}`.toLowerCase();
    const matchesCs = CS_BRANCH_KEYWORDS.some((kw) => branchText.includes(kw));
    if (!matchesCs) {
      return {
        gate: 'degree',
        label: 'Education / Degree',
        status: 'needs_review',
        mandatory: true,
        reason: `Job prefers/requires Computer Science or equivalent ("${rawText}"); verify candidate branch ("${candBranch.value ?? 'unknown'}").`,
        jdExcerpt: rawText,
        candidateExcerpt: `${candDegree.value}${candBranch.value ? ` · ${candBranch.value}` : ''}`,
      };
    }
  }

  return {
    gate: 'degree',
    label: 'Education / Degree',
    status: 'pass',
    mandatory: true,
    reason: `Candidate qualification ("${candDegree.value}${candBranch.value ? ` in ${candBranch.value}` : ''}") meets requirement.`,
    jdExcerpt: rawText,
    candidateExcerpt: candDegree.provenance.excerpt ?? candDegree.value,
  };
}

export function checkGraduationYearGate(
  bundle: CandidateProfileBundle,
  jd: JobDescriptionInput,
  requirements: JobRequirement[],
): EligibilityCheckResult {
  const gradReqs = requirements.filter((r) => r.requirementType === 'graduation_year');
  const rawText =
    jd.graduationYearText?.trim() || gradReqs.map((r) => r.originalText).join(' ').trim();

  if (!rawText) {
    return {
      gate: 'graduation_year',
      label: 'Graduation Year',
      status: 'not_applicable',
      mandatory: false,
      reason: 'No graduation-year restriction specified in job description.',
      jdExcerpt: null,
      candidateExcerpt: null,
    };
  }

  const years = Array.from(rawText.matchAll(/\b(20\d{2})\b/g)).map((m) => Number(m[1]));
  if (years.length === 0) {
    return {
      gate: 'graduation_year',
      label: 'Graduation Year',
      status: 'needs_review',
      mandatory: true,
      reason: `Graduation restriction ("${rawText}") does not state clear numeric year(s).`,
      jdExcerpt: rawText,
      candidateExcerpt:
        bundle.profile.fields.graduationYear.value !== null
          ? String(bundle.profile.fields.graduationYear.value)
          : null,
    };
  }

  const candYearField = bundle.profile.fields.graduationYear;
  if (candYearField.status === 'unknown' || candYearField.value === null) {
    return {
      gate: 'graduation_year',
      label: 'Graduation Year',
      status: 'needs_review',
      mandatory: true,
      reason: `Job specifies graduation year(s) (${years.join(', ')}), but candidate graduation year is unknown.`,
      jdExcerpt: rawText,
      candidateExcerpt: null,
    };
  }

  const candYear = candYearField.value;
  const isRange = /\b20\d{2}\s*(?:-|–|to)\s*20\d{2}\b/i.test(rawText) && years.length >= 2;
  const minY = Math.min(...years);
  const maxY = Math.max(...years);

  const passes = isRange ? candYear >= minY && candYear <= maxY : years.includes(candYear);

  if (passes) {
    return {
      gate: 'graduation_year',
      label: 'Graduation Year',
      status: 'pass',
      mandatory: true,
      reason: `Candidate graduation year (${candYear}) satisfies "${rawText}".`,
      jdExcerpt: rawText,
      candidateExcerpt: String(candYear),
    };
  }

  return {
    gate: 'graduation_year',
    label: 'Graduation Year',
    status: 'fail',
    mandatory: true,
    reason: `Candidate graduation year (${candYear}) does not match restricted batch (${years.join(', ')}).`,
    jdExcerpt: rawText,
    candidateExcerpt: String(candYear),
  };
}

function parseCgpaRequirement(text: string): {
  value: number;
  scale: 'cgpa10' | 'cgpa4' | 'percentage';
} | null {
  const pctMatch = text.match(/(\d+(?:\.\d+)?)\s*%/);
  if (pctMatch?.[1]) {
    return { value: Number(pctMatch[1]), scale: 'percentage' };
  }

  // Prefer number anchored near CGPA/GPA keywords so years like "Batch 2026" are never misread as CGPA 2026
  const anchoredCgpa = text.match(
    /(?:c\.?g\.?p\.?a\.?|g\.?p\.?a\.?)\s*(?:of|:|>=|minimum|min\.?)?\s*(\d+(?:\.\d+)?)(?:\s*\/\s*(10(?:\.0)?|4(?:\.0)?))?/i,
  );
  const slashScore = text.match(/(\d+(?:\.\d+)?)\s*\/\s*(10(?:\.0)?|4(?:\.0)?)/);
  const fallbackMatch = text.match(/\b([0-9](?:\.\d+)?|10(?:\.0)?)(?:\s*\/\s*(10(?:\.0)?|4(?:\.0)?))?\b/);
  const chosen = anchoredCgpa ?? slashScore ?? fallbackMatch;

  if (chosen?.[1]) {
    const val = Number(chosen[1]);
    const rawScale = chosen[2];
    const scale =
      rawScale?.startsWith('4') || (!rawScale && val <= 4.0) ? 'cgpa4' : 'cgpa10';
    return { value: val, scale };
  }

  return null;
}

export function checkCgpaGate(
  bundle: CandidateProfileBundle,
  jd: JobDescriptionInput,
  requirements: JobRequirement[],
): EligibilityCheckResult {
  const cgpaReqs = requirements.filter((r) => r.requirementType === 'cgpa');
  const rawText = jd.cgpaText?.trim() || cgpaReqs.map((r) => r.originalText).join(' ').trim();

  if (!rawText) {
    return {
      gate: 'cgpa',
      label: 'CGPA / Academic Score',
      status: 'not_applicable',
      mandatory: false,
      reason: 'No minimum CGPA or percentage requirement specified.',
      jdExcerpt: null,
      candidateExcerpt: null,
    };
  }

  const parsedReq = parseCgpaRequirement(rawText);
  if (!parsedReq) {
    return {
      gate: 'cgpa',
      label: 'CGPA / Academic Score',
      status: 'needs_review',
      mandatory: true,
      reason: `Academic score requirement ("${rawText}") could not be parsed cleanly.`,
      jdExcerpt: rawText,
      candidateExcerpt: bundle.profile.fields.cgpaOrPercentage.value?.raw ?? null,
    };
  }

  const candField = bundle.profile.fields.cgpaOrPercentage;
  if (candField.status === 'unknown' || !candField.value) {
    return {
      gate: 'cgpa',
      label: 'CGPA / Academic Score',
      status: 'needs_review',
      mandatory: true,
      reason: `Job requires minimum ${rawText}, but candidate CGPA/percentage is unknown.`,
      jdExcerpt: rawText,
      candidateExcerpt: null,
    };
  }

  if (candField.value.scale === 'unknown' || candField.value.scale !== parsedReq.scale) {
    return {
      gate: 'cgpa',
      label: 'CGPA / Academic Score',
      status: 'needs_review',
      mandatory: true,
      reason: `Incompatible grading scales (${candField.value.raw} vs ${rawText}); no automatic scale conversion applied.`,
      jdExcerpt: rawText,
      candidateExcerpt: candField.value.raw,
    };
  }

  if (candField.value.numericValue >= parsedReq.value) {
    return {
      gate: 'cgpa',
      label: 'CGPA / Academic Score',
      status: 'pass',
      mandatory: true,
      reason: `Candidate score (${candField.value.raw}) meets minimum requirement (${rawText}).`,
      jdExcerpt: rawText,
      candidateExcerpt: candField.value.raw,
    };
  }

  return {
    gate: 'cgpa',
    label: 'CGPA / Academic Score',
    status: 'fail',
    mandatory: true,
    reason: `Candidate score (${candField.value.raw}) is below required minimum (${rawText}).`,
    jdExcerpt: rawText,
    candidateExcerpt: candField.value.raw,
  };
}

export function checkLocationAndWorkAuthGate(
  bundle: CandidateProfileBundle,
  jd: JobDescriptionInput,
  requirements: JobRequirement[],
  preferences?: CandidateMatchPreferences,
): EligibilityCheckResult {
  const locReqs = requirements.filter((r) => r.requirementType === 'location_work_auth');
  const authText = jd.workAuthorizationText?.trim() || '';
  const locCountry = jd.country?.trim() || '';
  const locDisplay = jd.location?.trim() || '';
  const combinedText = [authText, locCountry, locDisplay, ...locReqs.map((r) => r.originalText)]
    .filter(Boolean)
    .join(' · ');

  if (!combinedText && !jd.isRemote) {
    return {
      gate: 'location_work_auth',
      label: 'Location & Work Authorization',
      status: 'not_applicable',
      mandatory: false,
      reason: 'No location or work authorization restriction specified.',
      jdExcerpt: null,
      candidateExcerpt: null,
    };
  }

  const requiresWorkAuth =
    Boolean(authText) ||
    /\b(work\s+authoriz|authorized\s+to\s+work|citizenship|citizen|no\s+sponsorship|without\s+sponsorship|valid\s+work\s+visa|must\s+be\s+eligible\s+to\s+work)\b/i.test(
      combinedText,
    );

  const candCountry = bundle.profile.fields.country.value?.trim() ?? null;

  if (requiresWorkAuth) {
    const targetCountry = locCountry || locDisplay;
    const explicitAuthorized = preferences?.authorizedCountries ?? [];
    const matchesExplicitAuth =
      targetCountry.length > 0 &&
      explicitAuthorized.some((c) => c.toLowerCase() === targetCountry.toLowerCase());

    if (matchesExplicitAuth) {
      return {
        gate: 'location_work_auth',
        label: 'Location & Work Authorization',
        status: 'pass',
        mandatory: true,
        reason: `User explicitly confirmed work authorization for ${targetCountry}.`,
        jdExcerpt: combinedText,
        candidateExcerpt: `Authorized: ${explicitAuthorized.join(', ')}`,
      };
    }

    // Never assume work authorization from candidate's resume country alone.
    return {
      gate: 'location_work_auth',
      label: 'Location & Work Authorization',
      status: 'needs_review',
      mandatory: true,
      reason:
        'Job specifies work authorization requirements, which are not verified on the resume. Confirm your work authorization manually.',
      jdExcerpt: combinedText,
      candidateExcerpt: candCountry ? `Resume location: ${candCountry} (does not prove authorization)` : null,
    };
  }

  if (jd.isRemote) {
    if (jd.remoteScope === 'worldwide') {
      return {
        gate: 'location_work_auth',
        label: 'Location & Work Authorization',
        status: 'pass',
        mandatory: true,
        reason: 'Remote worldwide role.',
        jdExcerpt: combinedText || 'Remote (Worldwide)',
        candidateExcerpt: candCountry,
      };
    }

    if (
      jd.remoteScope === 'country_specific' &&
      locCountry &&
      candCountry &&
      locCountry.toLowerCase() === candCountry.toLowerCase()
    ) {
      return {
        gate: 'location_work_auth',
        label: 'Location & Work Authorization',
        status: 'pass',
        mandatory: true,
        reason: `Remote within ${locCountry} aligns with candidate location (${candCountry}).`,
        jdExcerpt: combinedText,
        candidateExcerpt: candCountry,
      };
    }

    return {
      gate: 'location_work_auth',
      label: 'Location & Work Authorization',
      status: 'needs_review',
      mandatory: true,
      reason: 'Remote role does not explicitly confirm worldwide eligibility; verify regional restrictions.',
      jdExcerpt: combinedText || 'Remote (scope unspecified)',
      candidateExcerpt: candCountry,
    };
  }

  if (!candCountry) {
    return {
      gate: 'location_work_auth',
      label: 'Location & Work Authorization',
      status: 'needs_review',
      mandatory: true,
      reason: `Job location (${locCountry || locDisplay}) specified, but candidate country is unknown.`,
      jdExcerpt: combinedText,
      candidateExcerpt: null,
    };
  }

  if (locCountry && candCountry.toLowerCase() === locCountry.toLowerCase()) {
    return {
      gate: 'location_work_auth',
      label: 'Location & Work Authorization',
      status: 'pass',
      mandatory: true,
      reason: `Candidate country (${candCountry}) matches job country (${locCountry}).`,
      jdExcerpt: combinedText,
      candidateExcerpt: candCountry,
    };
  }

  return {
    gate: 'location_work_auth',
    label: 'Location & Work Authorization',
    status: 'needs_review',
    mandatory: true,
    reason: `Job location (${locCountry || locDisplay}) differs from candidate country (${candCountry}); confirm relocation/remote eligibility.`,
    jdExcerpt: combinedText,
    candidateExcerpt: candCountry,
  };
}

export function checkEmploymentTypeGate(
  jd: JobDescriptionInput,
  preferences?: CandidateMatchPreferences,
): EligibilityCheckResult {
  const empType = jd.employmentType;
  if (!empType || empType === 'unknown') {
    return {
      gate: 'employment_type',
      label: 'Employment Type',
      status: 'not_applicable',
      mandatory: false,
      reason: 'Employment type is not specified in the job description.',
      jdExcerpt: null,
      candidateExcerpt: null,
    };
  }

  const preferredTypes = preferences?.preferredEmploymentTypes;
  if (!preferredTypes || preferredTypes.length === 0) {
    return {
      gate: 'employment_type',
      label: 'Employment Type',
      status: 'not_applicable',
      mandatory: false,
      reason: `Job is ${empType}; no candidate employment-type restriction was specified.`,
      jdExcerpt: empType,
      candidateExcerpt: null,
    };
  }

  if (preferredTypes.includes(empType)) {
    return {
      gate: 'employment_type',
      label: 'Employment Type',
      status: 'pass',
      mandatory: true,
      reason: `Employment type (${empType}) matches candidate preference.`,
      jdExcerpt: empType,
      candidateExcerpt: preferredTypes.join(', '),
    };
  }

  return {
    gate: 'employment_type',
    label: 'Employment Type',
    status: 'fail',
    mandatory: true,
    reason: `Job is ${empType}, which does not match preferred types (${preferredTypes.join(', ')}).`,
    jdExcerpt: empType,
    candidateExcerpt: preferredTypes.join(', '),
  };
}
