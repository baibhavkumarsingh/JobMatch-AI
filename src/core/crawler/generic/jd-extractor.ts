import {
  extractStructuredExperience,
} from '../../matching/extraction/experience-intelligence';
import { extractCanonicalSkillsFromText } from '../../matching/taxonomy/normalizer';
import { TAXONOMY_BY_CANONICAL } from '../../matching/taxonomy/skills';
import type { JobDescriptionInput } from '../../matching/types/matching';
import {
  inferCountryFromLocation,
  normalizeEmploymentType,
  normalizeWorkArrangement,
  stripHtmlToPlainText,
} from '../normalization/normalize-job';
import type {
  ExtractedFieldConfidence,
  ExtractedJdField,
  ExtractedJobDetails,
  JsonLdJobPosting,
} from '../types/generic';
import type { DiscoveredJobRecord } from '../types/job';

function emptyField<T>(): ExtractedJdField<T> {
  return {
    value: null,
    provenance: null,
    confidence: 'none',
    explicit: false,
    needsReview: false,
  };
}

function makeField<T>(
  value: T,
  provenance: string,
  confidence: ExtractedFieldConfidence,
  explicit: boolean,
  needsReview: boolean = false,
): ExtractedJdField<T> {
  return { value, provenance, confidence, explicit, needsReview };
}

const CHROME_LINE_REGEX =
  /^(skip\s+to\s+(?:main\s+)?content|accept\s+(?:all\s+)?cookies?|manage\s+cookies?|cookie\s+(?:settings|preferences|policy)|sign\s+in|log\s+in|create\s+account|privacy\s+policy|terms\s+of\s+(?:use|service))$/i;

/**
 * Sanitizes untrusted HTML using DOMParser (or regex fallback if DOMParser unavailable)
 * and strips scripts/styles/boilerplate chrome nodes without ever mounting HTML into the UI.
 */
export function sanitizeJobHtmlToLines(rawHtml: string | null | undefined): string[] {
  if (!rawHtml || !rawHtml.trim()) {
    return [];
  }

  if (typeof DOMParser !== 'undefined') {
    const parser = new DOMParser();
    const doc = parser.parseFromString(rawHtml, 'text/html');
    for (const el of Array.from(doc.querySelectorAll('script, style, noscript, iframe, svg'))) {
      el.remove();
    }

    // Remove navigation, header, footer, and cookie banners only when main job body remains intact
    const chromeNodes = Array.from(
      doc.querySelectorAll(
        'nav, header, footer, [role="navigation"], [role="banner"], [role="contentinfo"], [class*="cookie" i], [id*="cookie" i]',
      ),
    );
    if (chromeNodes.length > 0) {
      const clone = doc.body.cloneNode(true) as HTMLElement;
      for (const node of Array.from(
        clone.querySelectorAll(
          'nav, header, footer, [role="navigation"], [role="banner"], [role="contentinfo"], [class*="cookie" i], [id*="cookie" i]',
        ),
      )) {
        node.remove();
      }
      if ((clone.textContent ?? '').replace(/\s+/g, ' ').trim().length >= 40) {
        for (const node of chromeNodes) {
          node.remove();
        }
      }
    }

    const blocks = Array.from(
      doc.body.querySelectorAll('h1, h2, h3, h4, h5, h6, p, li, tr'),
    );
    if (blocks.length > 0) {
      const seen = new Set<string>();
      const out: string[] = [];
      for (const block of blocks) {
        const text = (block.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (text && !CHROME_LINE_REGEX.test(text) && !seen.has(text)) {
          seen.add(text);
          out.push(text);
        }
      }
      if (out.length > 0) return out;
    }

    const fallbackText = (doc.body.textContent ?? '').trim();
    return fallbackText
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, ' ').trim())
      .filter((l) => Boolean(l) && !CHROME_LINE_REGEX.test(l));
  }

  const plain = stripHtmlToPlainText(rawHtml);
  return plain
    ? plain
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => Boolean(l) && !CHROME_LINE_REGEX.test(l))
    : [];
}

type DetailSection =
  | 'general'
  | 'company_about'
  | 'responsibilities'
  | 'required'
  | 'preferred';

function classifyDetailHeading(line: string): DetailSection | null {
  const cleaned = line.replace(/[:\-–—]+$/g, '').trim().toLowerCase();
  if (!cleaned || cleaned.length > 65) return null;

  if (/^(about\s+(us|the\s+company|our\s+company)|who\s+we\s+are|company\s+overview|benefits|perks(\s+and\s+benefits)?|what\s+we\s+offer|why\s+join\s+us|culture(\s+&\s+values)?|equal\s+opportunity(\s+employer)?|eeo(\s+statement)?)$/.test(cleaned)) {
    return 'company_about';
  }
  if (/^(responsibilities|key\s+responsibilities|what\s+you('ll|\s+will)\s+do|your\s+role)$/.test(cleaned)) {
    return 'responsibilities';
  }
  if (/^(preferred|nice\s+to\s+have|bonus|good\s+to\s+have|desired)(\s+qualifications|\s+skills)?$/.test(cleaned)) {
    return 'preferred';
  }
  if (/^(requirements?|required(\s+skills|\s+qualifications)?|minimum\s+qualifications|qualifications|what\s+we('re|\s+are)\s+looking\s+for|must\s+have)$/.test(cleaned)) {
    return 'required';
  }
  return null;
}

function parseExperienceBounds(text: string): {
  minYears: number | null;
  maxYears: number | null;
  ambiguous: boolean;
} {
  const rangeMatch = text.match(
    /(\d+(?:\.\d+)?)\s*(?:years?|yrs?)?\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?)\s*(?:years?|yrs?)/i,
  );
  if (rangeMatch?.[1] && rangeMatch[2]) {
    return { minYears: Number(rangeMatch[1]), maxYears: Number(rangeMatch[2]), ambiguous: false };
  }
  const plusMatch = text.match(
    /(?:at\s+least|minimum(?:\s+of)?|min\.?|work\s+experience\s+of|experience\s*(?:of|:)?)\s*(\d+(?:\.\d+)?)\s*\+?\s*(?:years?|yrs?)/i,
  );
  if (plusMatch?.[1]) {
    return { minYears: Number(plusMatch[1]), maxYears: null, ambiguous: false };
  }
  if (/\b(fresher|fresh\s+graduates?|entry[\s-]level|new\s+grad)\b/i.test(text)) {
    return { minYears: 0, maxYears: 1, ambiguous: false };
  }
  return { minYears: null, maxYears: null, ambiguous: true };
}

export interface ExtractJobDetailsInput {
  pageTitle?: string | null;
  companyName?: string | null;
  rawHtmlOrText?: string | null;
  jsonLd?: JsonLdJobPosting | null;
}

/**
 * Extracts all 26 structured job-description fields with provenance and non-fabrication guards.
 * Never infers minimum experience from titles, never guesses worldwide remote, and separates
 * company-overview boilerplate from actual job requirements.
 */
export function extractStructuredJobDetails(
  input: ExtractJobDetailsInput,
): ExtractedJobDetails {
  const ld = input.jsonLd ?? null;
  const combinedSourceHtml = [
    ld?.descriptionHtmlOrText,
    ld?.responsibilities,
    ld?.qualifications,
    ld?.skills,
    input.rawHtmlOrText,
  ]
    .filter(Boolean)
    .join('\n');

  const lines = sanitizeJobHtmlToLines(combinedSourceHtml);
  const fullPlainText = lines.join('\n');

  const requiredLines: string[] = [];
  const preferredLines: string[] = [];
  const responsibilityLines: string[] = [];
  const qualificationLines: string[] = [];

  let currentSection: DetailSection = 'general';
  for (const line of lines) {
    const heading = classifyDetailHeading(line);
    if (heading) {
      currentSection = heading;
      continue;
    }

    // Ignore "About the Company" marketing boilerplate when extracting requirements
    if (currentSection === 'company_about') {
      continue;
    }

    if (currentSection === 'responsibilities') {
      responsibilityLines.push(line);
      continue;
    }

    if (currentSection === 'preferred' || /\b(preferred|nice\s+to\s+have|bonus|plus)\b/i.test(line)) {
      preferredLines.push(line);
      continue;
    }

    if (currentSection === 'required' || /\b(required|must\s+have|minimum|essential)\b/i.test(line)) {
      requiredLines.push(line);
      qualificationLines.push(line);
      continue;
    }

    // Unheaded skill/qualification lines kept separately for cautious classification
    if (/\b(b\.?\s?tech|bachelor|master|degree|cgpa|years?\s+of\s+experience|proficient|experience\s+with)\b/i.test(line)) {
      qualificationLines.push(line);
      requiredLines.push(line);
    }
  }

  // Fallback: if JSON-LD supplied explicit fields, include them directly
  if (ld?.responsibilities) {
    responsibilityLines.push(
      ...sanitizeJobHtmlToLines(ld.responsibilities),
    );
  }
  if (ld?.qualifications) {
    qualificationLines.push(...sanitizeJobHtmlToLines(ld.qualifications));
    requiredLines.push(...sanitizeJobHtmlToLines(ld.qualifications));
  }
  if (ld?.skills) {
    requiredLines.push(...sanitizeJobHtmlToLines(ld.skills));
  }

  const reqSkillsSet = new Set<string>();
  const prefSkillsSet = new Set<string>();
  const langSet = new Set<string>();
  const fwLibSet = new Set<string>();
  const dbSet = new Set<string>();
  const cloudSet = new Set<string>();

  const categorizeSkill = (canonical: string) => {
    const def = TAXONOMY_BY_CANONICAL.get(canonical);
    if (!def) return;
    if (def.category === 'programmingLanguages') langSet.add(canonical);
    else if (def.category === 'frameworks' || def.category === 'libraries') fwLibSet.add(canonical);
    else if (def.category === 'databases') dbSet.add(canonical);
    else if (def.category === 'cloudTechnologies') cloudSet.add(canonical);
  };

  for (const line of requiredLines) {
    for (const hit of extractCanonicalSkillsFromText(line)) {
      reqSkillsSet.add(hit.canonical);
      categorizeSkill(hit.canonical);
    }
  }
  for (const line of preferredLines) {
    for (const hit of extractCanonicalSkillsFromText(line)) {
      if (!reqSkillsSet.has(hit.canonical)) {
        prefSkillsSet.add(hit.canonical);
      }
      categorizeSkill(hit.canonical);
    }
  }

  // Extract structured experience intelligence (NEVER inferred from job title!)
  const companyAboutLineSet = new Set<string>();
  let expSectionScan: DetailSection = 'general';
  for (const l of lines) {
    const h = classifyDetailHeading(l);
    if (h) {
      expSectionScan = h;
      continue;
    }
    if (expSectionScan === 'company_about') {
      companyAboutLineSet.add(l);
    }
  }
  const experienceIntelligence = extractStructuredExperience(
    lines,
    ld?.experienceRequirements,
    { isSectionIgnored: (l) => companyAboutLineSet.has(l) },
  );
  const expText = experienceIntelligence.displayText;
  const resolvedMinYears = experienceIntelligence.overallMinYears;
  const resolvedMaxYears = experienceIntelligence.overallMaxYears;
  const expBounds =
    expText !== null
      ? {
          minYears: resolvedMinYears,
          maxYears: resolvedMaxYears,
          ambiguous:
            resolvedMinYears === null &&
            !experienceIntelligence.acceptsFresherOrGraduate &&
            experienceIntelligence.skillSpecificExperience.length === 0 &&
            experienceIntelligence.relevantDomainExperience === null &&
            experienceIntelligence.classification !== 'preferred',
        }
      : null;

  const eduLine =
    ld?.educationRequirements ??
    qualificationLines.find((l) =>
      /\b(b\.?\s?tech|b\.?\s?e\.?|bachelor|master|m\.?\s?tech|m\.?\s?s\.?|phd|degree)\b/i.test(l),
    ) ??
    null;
  const degMatch = eduLine?.match(
    /\b(B\.?\s?Tech|B\.?\s?E\.?|Bachelor(?:'s)?(?:\s+degree)?|M\.?\s?Tech|M\.?\s?S\.?|Master(?:'s)?(?:\s+degree)?|Ph\.?\s?D)\b/i,
  );

  const gradLine =
    qualificationLines.find((l) => /\b(graduat(?:e|ion|ing)|batch|class\s+of)\s*.*20\d{2}\b/i.test(l)) ??
    null;

  const cgpaLine =
    qualificationLines.find((l) => /\b(cgpa|gpa|percentage)\b/i.test(l)) ?? null;

  const certLines = qualificationLines.filter((l) =>
    /\b(certified|certification|aws\s+certified|azure\s+certified)\b/i.test(l),
  );

  const salaryLine =
    ld?.baseSalary ??
    lines.find((l) => /\d/.test(l) && (/\b(salary|compensation|ctc|lpa|annum)\b|[$€£₹]/i.test(l))) ??
    null;

  const rawLocation = ld?.location ?? null;
  const rawCountry = inferCountryFromLocation(ld?.country, rawLocation);
  const workArrangement = normalizeWorkArrangement(
    ld?.jobLocationType === 'TELECOMMUTE' ? 'remote' : null,
    rawLocation ?? fullPlainText.slice(0, 400),
    ld?.jobLocationType === 'TELECOMMUTE' ? true : null,
  );

  const empTypeFromText = (() => {
    const reqAndGeneral = lines
      .filter((l) => !/^(about|benefits|perks|what\s+we\s+offer)/i.test(l))
      .join(' ');
    const explicitTypeLine = lines.find((l) =>
      /\b(employment\s+type|job\s+type|position\s+type|work\s+type)\s*:/i.test(l),
    );
    if (explicitTypeLine) {
      const normalized = normalizeEmploymentType(explicitTypeLine);
      if (normalized !== 'unknown') {
        return { value: normalized, provenance: 'Explicit employment type field', needsReview: false };
      }
    }
    const mentionsFullTime = /\b(full[\s-]?time)\b/i.test(reqAndGeneral);
    const mentionsIntern = /\b(internship|summer\s+intern|software\s+intern)\b/i.test(reqAndGeneral);
    if (mentionsFullTime && mentionsIntern) {
      return { value: 'unknown' as const, provenance: 'Conflicting employment type terms', needsReview: true };
    }
    if (mentionsIntern) {
      return { value: 'internship' as const, provenance: 'Text indicator', needsReview: false };
    }
    if (mentionsFullTime) {
      return { value: 'full-time' as const, provenance: 'Text indicator', needsReview: false };
    }
    return { value: 'unknown' as const, provenance: null, needsReview: false };
  })();

  const empType = ld?.employmentType ? normalizeEmploymentType(ld.employmentType) : empTypeFromText.value;
  const empNeedsReview = ld?.employmentType ? false : empTypeFromText.needsReview;
  const empProvenance = ld?.employmentType ? 'JSON-LD employmentType' : empTypeFromText.provenance;

  const resolvedTitle = ld?.title ?? input.pageTitle?.trim() ?? null;
  const resolvedCompany = ld?.hiringOrganizationName ?? input.companyName?.trim() ?? null;
  const degreeAmbiguous = eduLine ? /\b(or\s+equivalent|relevant\s+degree|related\s+field)\b/i.test(eduLine) : false;
  const gradAmbiguous = !gradLine && qualificationLines.some((l) => /\brecent\s+graduate\b/i.test(l));

  return {
    jobTitle: resolvedTitle
      ? makeField(resolvedTitle, ld?.title ? 'JSON-LD title' : 'Page title', 'high', true)
      : emptyField(),
    companyName: resolvedCompany
      ? makeField(
          resolvedCompany,
          ld?.hiringOrganizationName ? 'JSON-LD hiringOrganization' : 'Portal metadata',
          ld?.hiringOrganizationName ? 'high' : 'medium',
          Boolean(ld?.hiringOrganizationName),
        )
      : emptyField(),
    department: ld?.department
      ? makeField(ld.department, 'JSON-LD occupationalCategory', 'medium', true)
      : emptyField(),
    employmentType:
      empType !== 'unknown'
        ? makeField(empType, empProvenance ?? 'Job text', ld?.employmentType ? 'high' : 'medium', true, empNeedsReview)
        : empNeedsReview
          ? { value: null, provenance: empProvenance, confidence: 'low', explicit: false, needsReview: true }
          : emptyField(),
    workArrangement:
      workArrangement !== 'unknown'
        ? makeField(
            workArrangement,
            ld?.jobLocationType ? 'JSON-LD jobLocationType' : 'Text indicator',
            ld?.jobLocationType ? 'high' : 'medium',
            Boolean(ld?.jobLocationType),
            workArrangement === 'remote' && !ld?.applicantLocationRequirements,
          )
        : emptyField(),
    jobLocation: rawLocation
      ? makeField(rawLocation, 'JSON-LD jobLocation', 'high', true)
      : emptyField(),
    country: rawCountry
      ? makeField(rawCountry, 'Location / JSON-LD country', 'high', Boolean(ld?.country))
      : emptyField(),
    salary: salaryLine
      ? makeField(salaryLine, ld?.baseSalary ? 'JSON-LD baseSalary' : 'Description text', 'medium', true)
      : emptyField(),
    experienceRequirement: expText
      ? makeField(expText, 'Experience clause', expBounds?.ambiguous ? 'low' : 'high', true, Boolean(expBounds?.ambiguous))
      : emptyField(),
    minimumExperienceYears:
      expBounds && expBounds.minYears !== null
        ? makeField(expBounds.minYears, expText ?? 'Experience clause', 'high', true)
        : emptyField(),
    maximumExperienceYears:
      expBounds && expBounds.maxYears !== null
        ? makeField(expBounds.maxYears, expText ?? 'Experience clause', 'high', true)
        : emptyField(),
    educationRequirement: eduLine
      ? makeField(eduLine, 'Education clause', degreeAmbiguous ? 'low' : 'high', true, degreeAmbiguous)
      : emptyField(),
    degreeRequirement: degMatch?.[0]
      ? makeField(degMatch[0], eduLine ?? 'Education clause', degreeAmbiguous ? 'low' : 'high', true, degreeAmbiguous)
      : emptyField(),
    graduationYearRequirement: gradLine
      ? makeField(gradLine, gradLine, 'medium', true)
      : gradAmbiguous
        ? { value: null, provenance: 'Ambiguous "recent graduate" phrase without explicit year', confidence: 'low', explicit: false, needsReview: true }
        : emptyField(),
    cgpaOrPercentageRequirement: cgpaLine
      ? makeField(cgpaLine, cgpaLine, 'medium', true)
      : emptyField(),
    requiredTechnicalSkills:
      reqSkillsSet.size > 0
        ? makeField(Array.from(reqSkillsSet), 'Required/Qualifications section', 'high', true)
        : emptyField(),
    preferredTechnicalSkills:
      prefSkillsSet.size > 0
        ? makeField(Array.from(prefSkillsSet), 'Preferred/Bonus section', 'high', true)
        : emptyField(),
    programmingLanguages:
      langSet.size > 0
        ? makeField(Array.from(langSet), 'Extracted skill taxonomy', 'high', true)
        : emptyField(),
    frameworksAndLibraries:
      fwLibSet.size > 0
        ? makeField(Array.from(fwLibSet), 'Extracted skill taxonomy', 'high', true)
        : emptyField(),
    databasesAndDataTech:
      dbSet.size > 0
        ? makeField(Array.from(dbSet), 'Extracted skill taxonomy', 'high', true)
        : emptyField(),
    cloudAndInfraTech:
      cloudSet.size > 0
        ? makeField(Array.from(cloudSet), 'Extracted skill taxonomy', 'high', true)
        : emptyField(),
    responsibilities:
      responsibilityLines.length > 0
        ? makeField(responsibilityLines, 'Responsibilities section', 'high', true)
        : emptyField(),
    qualifications:
      qualificationLines.length > 0
        ? makeField(qualificationLines, 'Qualifications section', 'high', true)
        : emptyField(),
    certifications:
      certLines.length > 0
        ? makeField(certLines, 'Certification clause', 'medium', true)
        : emptyField(),
    descriptionText: fullPlainText
      ? makeField(fullPlainText, 'Sanitized job description', 'high', true)
      : emptyField(),
    applicationDeadline: ld?.validThrough
      ? makeField(ld.validThrough, 'JSON-LD validThrough', 'high', true)
      : emptyField(),
    experienceIntelligence,
  };
}

/**
 * Maps extracted 26-field job details cleanly into Phase 3's JobDescriptionInput
 * without duplicating or altering Phase 3 scoring/eligibility logic.
 */
export function extractedDetailsToPhase3Input(
  job: DiscoveredJobRecord,
  details: ExtractedJobDetails,
): JobDescriptionInput {
  return {
    id: job.id,
    title: details.jobTitle.value ?? job.title,
    company: details.companyName.value ?? job.companyName ?? undefined,
    url: job.originalUrl,
    location: details.jobLocation.value ?? job.location ?? undefined,
    country: details.country.value ?? job.country ?? undefined,
    isRemote: (details.workArrangement.value ?? job.workArrangement) === 'remote',
    remoteScope:
      details.workArrangement.value === 'remote' &&
      /worldwide|anywhere|global/i.test(details.descriptionText.value ?? '')
        ? 'worldwide'
        : 'unknown',
    employmentType: details.employmentType.value ?? job.employmentType,
    requiredSkills: details.requiredTechnicalSkills.value ?? [],
    preferredSkills: details.preferredTechnicalSkills.value ?? [],
    requiredExperienceText: details.experienceRequirement.value ?? undefined,
    educationText: details.educationRequirement.value ?? undefined,
    graduationYearText: details.graduationYearRequirement.value ?? undefined,
    cgpaText: details.cgpaOrPercentageRequirement.value ?? undefined,
    responsibilities: details.responsibilities.value ?? [],
    rawText: details.descriptionText.value ?? job.description ?? undefined,
  };
}
