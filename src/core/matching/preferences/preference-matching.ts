import type { ExtractedJobDetails } from '../../crawler/types/generic';
import type { DiscoveredJobRecord } from '../../crawler/types/job';
import { extractCanonicalSkillsFromText, normalizeSkillName } from '../taxonomy/normalizer';
import type {
  CandidatePreferencesRecord,
  PreferenceAlignmentResult,
  PreferenceCheckDetail,
} from '../types/matching';

export function hasAnyConfiguredPreference(
  prefs: CandidatePreferencesRecord | null | undefined,
): boolean {
  if (!prefs) return false;
  return (
    prefs.preferredCountries.length > 0 ||
    prefs.preferredCitiesOrRegions.length > 0 ||
    prefs.workArrangements.length > 0 ||
    prefs.employmentTypes.length > 0 ||
    prefs.preferredDepartmentsOrCategories.length > 0 ||
    prefs.preferredSkills.length > 0 ||
    prefs.avoidedSkills.length > 0 ||
    prefs.preferredExperienceMinYears !== null ||
    prefs.preferredExperienceMaxYears !== null ||
    prefs.minimumCompensation !== null
  );
}

/**
 * Parses an explicit numeric annualized compensation minimum when present.
 * Returns null for ambiguous text like "competitive salary" or non-numeric strings.
 */
export function parseNumericCompensationAmount(rawSalary: string | null | undefined): {
  minAnnual: number;
  maxAnnual: number;
  currency: string | null;
} | null {
  if (!rawSalary || !rawSalary.trim()) return null;
  const text = rawSalary.trim();

  // Detect LPA / Lakhs per annum
  const lpaMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:[-–to]+\s*(\d+(?:\.\d+)?))?\s*lpa/i);
  if (lpaMatch?.[1]) {
    const min = Number(lpaMatch[1]) * 100_000;
    const max = lpaMatch[2] ? Number(lpaMatch[2]) * 100_000 : min;
    return { minAnnual: min, maxAnnual: max, currency: 'INR' };
  }

  let currency: string | null = null;
  if (/₹|INR/i.test(text)) currency = 'INR';
  else if (/\$|USD/i.test(text)) currency = 'USD';
  else if (/€|EUR/i.test(text)) currency = 'EUR';
  else if (/£|GBP/i.test(text)) currency = 'GBP';

  const nums = Array.from(text.matchAll(/(\d[\d,]{3,}(?:\.\d+)?|\d+(?:\.\d+)?\s*[kK])\b/g))
    .map((m) => {
      const raw = m[1]!.replace(/,/g, '').toLowerCase();
      if (raw.endsWith('k')) return Number(raw.slice(0, -1)) * 1000;
      return Number(raw);
    })
    .filter((n) => Number.isFinite(n) && n >= 1000);

  if (nums.length === 0) return null;
  const minAnnual = Math.min(...nums);
  const maxAnnual = Math.max(...nums);
  return { minAnnual, maxAnnual, currency };
}

/**
 * Evaluates candidate preferences completely independently from Technical Match & Mandatory Eligibility.
 * Unknown job fields remain 'unknown' and never count as a preference match or mismatch.
 */
export function evaluateCandidatePreferences(
  job: DiscoveredJobRecord,
  details: ExtractedJobDetails | null,
  preferences: CandidatePreferencesRecord | null | undefined,
): PreferenceAlignmentResult {
  const formulaNote =
    'Preference Alignment evaluates only configured user preferences against explicitly known job fields: aligned = +1.0, partial = +0.5, mismatch/avoided-skill = 0.0; unknown job fields are excluded from the denominator.';

  if (!preferences || !hasAnyConfiguredPreference(preferences)) {
    return {
      status: 'no_preferences_configured',
      score: null,
      alignedCount: 0,
      mismatchCount: 0,
      unknownCount: 0,
      avoidedSkillConflicts: [],
      checks: [],
      formulaNote,
    };
  }

  const checks: PreferenceCheckDetail[] = [];

  // 1. Preferred Countries
  if (preferences.preferredCountries.length > 0) {
    const jobCountry = job.country ?? details?.country.value ?? null;
    if (!jobCountry) {
      checks.push({
        dimension: 'countries',
        label: 'Preferred Country',
        status: 'unknown',
        preferenceValue: preferences.preferredCountries.join(', '),
        jobValue: 'Unknown',
        reason: 'Job country is unknown; cannot determine country preference match.',
      });
    } else {
      const matched = preferences.preferredCountries.some(
        (c) => c.trim().toLowerCase() === jobCountry.trim().toLowerCase(),
      );
      checks.push({
        dimension: 'countries',
        label: 'Preferred Country',
        status: matched ? 'aligned' : 'mismatch',
        preferenceValue: preferences.preferredCountries.join(', '),
        jobValue: jobCountry,
        reason: matched
          ? `Job country "${jobCountry}" matches your preferred countries.`
          : `Job country "${jobCountry}" is outside your preferred countries.`,
      });
    }
  }

  // 2. Preferred Cities / Regions
  if (preferences.preferredCitiesOrRegions.length > 0) {
    const jobLoc = job.location ?? details?.jobLocation.value ?? null;
    if (!jobLoc) {
      checks.push({
        dimension: 'cities',
        label: 'Preferred City / Region',
        status: 'unknown',
        preferenceValue: preferences.preferredCitiesOrRegions.join(', '),
        jobValue: 'Unknown',
        reason: 'Job city/region is unknown.',
      });
    } else {
      const matched = preferences.preferredCitiesOrRegions.some((city) =>
        jobLoc.toLowerCase().includes(city.trim().toLowerCase()),
      );
      checks.push({
        dimension: 'cities',
        label: 'Preferred City / Region',
        status: matched ? 'aligned' : 'mismatch',
        preferenceValue: preferences.preferredCitiesOrRegions.join(', '),
        jobValue: jobLoc,
        reason: matched
          ? `Location "${jobLoc}" matches preferred city/region.`
          : `Location "${jobLoc}" does not match preferred cities/regions.`,
      });
    }
  }

  // 3. Work Arrangement
  if (preferences.workArrangements.length > 0) {
    const arr = job.workArrangement;
    if (arr === 'unknown') {
      checks.push({
        dimension: 'work_arrangement',
        label: 'Work Arrangement',
        status: 'unknown',
        preferenceValue: preferences.workArrangements.join(', '),
        jobValue: 'Unknown',
        reason: 'Work arrangement (remote/hybrid/onsite) is not stated in this job.',
      });
    } else {
      const matched =
        preferences.workArrangements.includes('flexible') ||
        preferences.workArrangements.includes(arr);
      checks.push({
        dimension: 'work_arrangement',
        label: 'Work Arrangement',
        status: matched ? 'aligned' : 'mismatch',
        preferenceValue: preferences.workArrangements.join(', '),
        jobValue: arr,
        reason: matched
          ? `Work arrangement "${arr}" aligns with your preferences.`
          : `Work arrangement "${arr}" differs from your preferred arrangements.`,
      });
    }
  }

  // 4. Employment Type
  if (preferences.employmentTypes.length > 0) {
    const emp = job.employmentType;
    if (emp === 'unknown') {
      checks.push({
        dimension: 'employment_type',
        label: 'Employment Type',
        status: 'unknown',
        preferenceValue: preferences.employmentTypes.join(', '),
        jobValue: 'Unknown',
        reason: 'Employment type is not specified in this job.',
      });
    } else {
      const matched = preferences.employmentTypes.includes(emp);
      checks.push({
        dimension: 'employment_type',
        label: 'Employment Type',
        status: matched ? 'aligned' : 'mismatch',
        preferenceValue: preferences.employmentTypes.join(', '),
        jobValue: emp,
        reason: matched
          ? `Employment type "${emp}" aligns with your preferences.`
          : `Employment type "${emp}" differs from your preferred types.`,
      });
    }
  }

  // 5. Preferred Departments / Categories
  if (preferences.preferredDepartmentsOrCategories.length > 0) {
    const dept = job.department ?? details?.department.value ?? null;
    if (!dept) {
      checks.push({
        dimension: 'department',
        label: 'Preferred Department',
        status: 'unknown',
        preferenceValue: preferences.preferredDepartmentsOrCategories.join(', '),
        jobValue: 'Unknown',
        reason: 'Department / team category is not stated in this job.',
      });
    } else {
      const matched = preferences.preferredDepartmentsOrCategories.some((d) =>
        dept.toLowerCase().includes(d.trim().toLowerCase()),
      );
      checks.push({
        dimension: 'department',
        label: 'Preferred Department',
        status: matched ? 'aligned' : 'mismatch',
        preferenceValue: preferences.preferredDepartmentsOrCategories.join(', '),
        jobValue: dept,
        reason: matched
          ? `Department "${dept}" matches your preferred focus areas.`
          : `Department "${dept}" is outside your preferred categories.`,
      });
    }
  }

  // Gather requirement-scoped skills & raw requirement text (NEVER company marketing text)
  const reqTextCombined = [
    ...(details?.qualifications.value ?? []),
    ...(details?.responsibilities.value ?? []),
    ...(details?.requiredTechnicalSkills.value ?? []),
    ...(details?.preferredTechnicalSkills.value ?? []),
  ].join('\n');

  const reqSkillSet = new Set<string>([
    ...(details?.requiredTechnicalSkills.value ?? []),
    ...(details?.preferredTechnicalSkills.value ?? []),
    ...((details?.responsibilities.value ?? []).flatMap((line) =>
      extractCanonicalSkillsFromText(line).map((m) => m.canonical),
    )),
  ]);
  const reqSkillsLower = new Set(Array.from(reqSkillSet).map((s) => s.toLowerCase()));

  const hasSkillOrToken = (skill: string): boolean => {
    const norm = normalizeSkillName(skill);
    if (reqSkillsLower.has(norm.toLowerCase()) || reqSkillsLower.has(skill.toLowerCase())) {
      return true;
    }
    if (!reqTextCombined.trim()) return false;
    const escaped = skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![A-Za-z0-9_+#.])${escaped}(?![A-Za-z0-9_+#])`, 'i').test(
      reqTextCombined,
    );
  };

  // 6. Preferred Technical Skills
  if (preferences.preferredSkills.length > 0) {
    if (reqSkillSet.size === 0 && !reqTextCombined.trim()) {
      checks.push({
        dimension: 'preferred_skills',
        label: 'Preferred Technical Skills',
        status: 'unknown',
        preferenceValue: preferences.preferredSkills.join(', '),
        jobValue: 'None extracted',
        reason: 'No structured job skills could be extracted to check preferred skills.',
      });
    } else {
      const normPref = preferences.preferredSkills
        .map((s) => normalizeSkillName(s) || s.trim())
        .filter(Boolean);
      const hits = normPref.filter((s) => hasSkillOrToken(s));
      const status =
        hits.length === normPref.length
          ? 'aligned'
          : hits.length > 0
            ? 'partial'
            : 'mismatch';
      checks.push({
        dimension: 'preferred_skills',
        label: 'Preferred Technical Skills',
        status,
        preferenceValue: normPref.join(', '),
        jobValue: Array.from(reqSkillSet).join(', ') || 'Requirements text',
        reason:
          hits.length > 0
            ? `Includes preferred skill(s): ${hits.join(', ')}.`
            : 'None of your preferred technical skills appeared in this job’s requirements.',
      });
    }
  }

  // 7. Avoided Skills
  const avoidedSkillConflicts: string[] = [];
  if (preferences.avoidedSkills.length > 0) {
    if (reqSkillSet.size === 0 && !reqTextCombined.trim()) {
      checks.push({
        dimension: 'avoided_skills',
        label: 'Skills to Avoid',
        status: 'unknown',
        preferenceValue: preferences.avoidedSkills.join(', '),
        jobValue: 'None extracted',
        reason: 'No job skill requirements were extracted to check avoided skills.',
      });
    } else {
      const normAvoid = preferences.avoidedSkills
        .map((s) => normalizeSkillName(s) || s.trim())
        .filter(Boolean);
      for (const skill of normAvoid) {
        if (hasSkillOrToken(skill)) {
          avoidedSkillConflicts.push(skill);
        }
      }
      checks.push({
        dimension: 'avoided_skills',
        label: 'Skills to Avoid',
        status: avoidedSkillConflicts.length === 0 ? 'aligned' : 'mismatch',
        preferenceValue: `Avoid: ${normAvoid.join(', ')}`,
        jobValue:
          avoidedSkillConflicts.length > 0
            ? `Contains avoided: ${avoidedSkillConflicts.join(', ')}`
            : 'No avoided skills present',
        reason:
          avoidedSkillConflicts.length === 0
            ? 'Does not require or prefer any avoided skills.'
            : `Job requirements mention skill(s) you prefer to avoid: ${avoidedSkillConflicts.join(', ')}.`,
      });
    }
  }

  // 8. Preferred Experience Range
  if (
    preferences.preferredExperienceMinYears !== null ||
    preferences.preferredExperienceMaxYears !== null
  ) {
    const jobMin = details?.minimumExperienceYears.value ?? null;
    const jobMax = details?.maximumExperienceYears.value ?? jobMin;
    if (jobMin === null) {
      checks.push({
        dimension: 'experience_range',
        label: 'Preferred Experience Range',
        status: 'unknown',
        preferenceValue: `${preferences.preferredExperienceMinYears ?? 0}–${preferences.preferredExperienceMaxYears ?? 'any'} yrs`,
        jobValue: 'Unknown',
        reason: 'Job experience range is not explicitly stated.',
      });
    } else {
      const prefMin = preferences.preferredExperienceMinYears ?? 0;
      const prefMax = preferences.preferredExperienceMaxYears ?? 99;
      const effectiveJobMax = jobMax ?? jobMin;
      const overlaps = jobMin <= prefMax && effectiveJobMax >= prefMin;
      checks.push({
        dimension: 'experience_range',
        label: 'Preferred Experience Range',
        status: overlaps ? 'aligned' : 'mismatch',
        preferenceValue: `${prefMin}–${preferences.preferredExperienceMaxYears ?? '+'} yrs`,
        jobValue: jobMax !== null && jobMax !== jobMin ? `${jobMin}–${jobMax} yrs` : `${jobMin}+ yrs`,
        reason: overlaps
          ? 'Job experience requirement overlaps your preferred experience range.'
          : 'Job experience requirement sits outside your preferred experience range.',
      });
    }
  }

  // 9. Compensation Minimum (only when usable numeric data exists)
  if (preferences.minimumCompensation !== null && preferences.minimumCompensation > 0) {
    const parsedSalary = parseNumericCompensationAmount(details?.salary.value);
    if (!parsedSalary) {
      checks.push({
        dimension: 'compensation',
        label: 'Minimum Compensation',
        status: 'unknown',
        preferenceValue: `${preferences.compensationCurrency ?? ''} ${preferences.minimumCompensation}`.trim(),
        jobValue: details?.salary.value ?? 'Not specified',
        reason: 'Job does not specify usable numeric compensation figures.',
      });
    } else if (
      preferences.compensationCurrency &&
      parsedSalary.currency &&
      preferences.compensationCurrency.toUpperCase() !== parsedSalary.currency.toUpperCase()
    ) {
      checks.push({
        dimension: 'compensation',
        label: 'Minimum Compensation',
        status: 'unknown',
        preferenceValue: `${preferences.compensationCurrency} ${preferences.minimumCompensation}`,
        jobValue: `${parsedSalary.currency} ${parsedSalary.maxAnnual}`,
        reason: `Incompatible currencies (${parsedSalary.currency} vs ${preferences.compensationCurrency}); cannot compare without an assumed exchange rate.`,
      });
    } else {
      const meets = parsedSalary.maxAnnual >= preferences.minimumCompensation;
      checks.push({
        dimension: 'compensation',
        label: 'Minimum Compensation',
        status: meets ? 'aligned' : 'mismatch',
        preferenceValue: `${preferences.compensationCurrency ?? ''} ${preferences.minimumCompensation}`.trim(),
        jobValue: details?.salary.value ?? `${parsedSalary.minAnnual}-${parsedSalary.maxAnnual}`,
        reason: meets
          ? 'Explicitly stated compensation range meets or exceeds your preferred minimum.'
          : 'Stated compensation ceiling is below your preferred minimum.',
      });
    }
  }

  const knownChecks = checks.filter((c) => c.status !== 'unknown');
  const unknownCount = checks.length - knownChecks.length;
  const alignedCount = knownChecks.filter((c) => c.status === 'aligned').length;
  const mismatchCount = knownChecks.filter((c) => c.status === 'mismatch').length;

  if (knownChecks.length === 0) {
    return {
      status: 'insufficient_job_data',
      score: null,
      alignedCount: 0,
      mismatchCount: 0,
      unknownCount,
      avoidedSkillConflicts,
      checks,
      formulaNote,
    };
  }

  const points = knownChecks.reduce((sum, c) => {
    if (c.status === 'aligned') return sum + 1;
    if (c.status === 'partial') return sum + 0.5;
    return sum;
  }, 0);

  return {
    status: 'computed',
    score: Math.round((points / knownChecks.length) * 100),
    alignedCount,
    mismatchCount,
    unknownCount,
    avoidedSkillConflicts,
    checks,
    formulaNote,
  };
}
