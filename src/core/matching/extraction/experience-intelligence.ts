import { extractCanonicalSkillsFromText } from '../taxonomy/normalizer';

export interface SkillSpecificExperience {
  skill: string;
  minYears: number;
  maxYears: number | null;
  isMandatory: boolean;
  sourceText: string;
}

export interface DomainExperienceRequirement {
  domain: string;
  minYears: number;
  maxYears: number | null;
  isMandatory: boolean;
  sourceText: string;
}

export interface ExperienceSpanEvidence {
  sourceText: string;
  kind:
    | 'overall_professional'
    | 'relevant_domain'
    | 'technology_specific'
    | 'fresher_graduate';
  minYears: number | null;
  maxYears: number | null;
  isMandatory: boolean;
  confidence: 'high' | 'medium' | 'low';
}

export interface StructuredExperienceIntelligence {
  overallMinYears: number | null;
  overallMaxYears: number | null;
  relevantDomainExperience: DomainExperienceRequirement | null;
  skillSpecificExperience: SkillSpecificExperience[];
  classification: 'required' | 'preferred' | 'unspecified';
  acceptsFresherOrGraduate: boolean;
  fresherSignals: string[];
  isUnspecified: boolean;
  hasConflictingStatements: boolean;
  evidenceSpans: ExperienceSpanEvidence[];
  displayText: string | null;
}

const NON_REQUIREMENT_NUMBER_REGEX =
  /\b(founded\s+\d+\s+years?\s+ago|\d+\s+years?\s+(?:ago|of\s+(?:company\s+)?history|in\s+business|of\s+innovation|of\s+excellence|of\s+company\s+experience)|celebrating\s+\d+\s+years?|\d+[\s-]year\s+(?:warranty|guarantee|plan|lease|contract)|24\s*\/\s*7|100\+\s*years?)\b/i;

const FRESHER_GRADUATE_REGEX =
  /\b(fresh\s+graduates?(?:\s+welcome)?|freshers?(?:\s+welcome)?|recent\s+graduates?(?:\s+encouraged\s+to\s+apply)?|new\s+grad(?:uate)?s?|no\s+prior\s+experience(?:\s+required)?|zero\s+experience|graduate\s+engineer\s+trainee|entry[\s-]level(?:\s+candidates?)?|campus\s+hiring|graduate\s+programme?)\b/i;

const PREFERRED_EXP_REGEX =
  /\b(preferred\s+but\s+not\s+mandatory|preferred|nice\s+to\s+have|bonus|optional|plus|not\s+mandatory)\b/i;

const OVERALL_PROFESSIONAL_CUE_REGEX =
  /\b(professional(?:\s+experience|\s+[a-z0-9.+#/-]+\s+(?:development|engineering|experience))?|industry\s+experience|in\s+the\s+industry|work\s+experience|commercial\s+experience|full[\s-]time\s+experience)\b/i;

const DOMAIN_PHRASE_REGEX =
  /\b(?:years?|yrs?)\s+(?:\+\s*)?(?:of\s+)?(?:experience\s+(?:in|with)\s+|in\s+|with\s+|building\s+|developing\s+|working\s+(?:in|on)\s+)?(software\s+development|software\s+engineering|backend\s+(?:development|engineering|systems)|frontend\s+(?:development|engineering)|full[\s-]?stack\s+(?:development|engineering)|data\s+science|machine\s+learning|ml|ai|devops|cloud\s+(?:engineering|infrastructure)|web\s+development|mobile\s+development|relevant\s+experience)\b/i;

const EXPERIENCE_LINE_SIGNAL_REGEX = new RegExp(
  [
    // "experience of 3-5 years", "work experience: 2+ years"
    String.raw`(?:work\s+|professional\s+|industry\s+|relevant\s+)?experience\s*(?:of|:|-)?\s*\d+(?:\.\d+)?(?:\s*(?:years?|yrs?))?\s*(?:(?:-|–|—|to)\s*\d+(?:\.\d+)?\s*(?:years?|yrs?)|\+?\s*(?:years?|yrs?))`,
    // "0-2 years", "3-5 years of relevant experience"
    String.raw`\d+(?:\.\d+)?\s*(?:years?|yrs?)?\s*(?:-|–|—|to)\s*\d+(?:\.\d+)?\s*(?:years?|yrs?)`,
    // "Minimum 2 years of experience", "At least 3 years of professional experience", "7+ years of experience", "5+ years of Python experience", "1+ years of software development", "2+ years of Docker preferred"
    String.raw`(?:(?:minimum(?:\s+of)?|min\.?|at\s+least)\s*)?\d+(?:\.\d+)?\s*\+?\s*(?:years?|yrs?)(?:\s+(?:of|in|with|building|developing|[a-z0-9.+#/-]+)){0,4}\s+(?:experience|software\s+development|software\s+engineering|backend\s+systems|development|engineering|preferred|nice\s+to\s+have|in\s+the\s+industry|in\s+[a-z0-9.+#/-]+)`,
    // "experience preferred but not mandatory"
    String.raw`experience\s+preferred\b`,
    // Fresher / graduate acceptance
    FRESHER_GRADUATE_REGEX.source,
  ].join('|'),
  'i',
);

export function isNonRequirementNumberContext(line: string): boolean {
  return NON_REQUIREMENT_NUMBER_REGEX.test(line);
}

export function hasExperienceRequirementSignal(line: string): boolean {
  if (!line || !line.trim()) return false;
  if (isNonRequirementNumberContext(line) && !FRESHER_GRADUATE_REGEX.test(line)) {
    return false;
  }
  return EXPERIENCE_LINE_SIGNAL_REGEX.test(line);
}

interface ParsedDuration {
  minYears: number | null;
  maxYears: number | null;
  rawMatch: string;
}

function parseFirstDuration(clause: string): ParsedDuration | null {
  const rangeMatch = clause.match(
    /(\d+(?:\.\d+)?)\s*(?:years?|yrs?)?\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?)\s*(?:years?|yrs?)/i,
  );
  if (rangeMatch?.[1] && rangeMatch[2]) {
    const min = Number(rangeMatch[1]);
    const max = Number(rangeMatch[2]);
    if (min <= 35 && max <= 40 && min <= max) {
      return { minYears: min, maxYears: max, rawMatch: rangeMatch[0] };
    }
  }

  const singleMatch = clause.match(
    /(?:at\s+least|minimum(?:\s+of)?|min\.?|work\s+experience\s+of|experience\s*(?:of|:)?\s*)?(\d+(?:\.\d+)?)\s*(\+)?\s*(?:years?|yrs?)/i,
  );
  if (singleMatch?.[1]) {
    const min = Number(singleMatch[1]);
    if (min <= 35) {
      const hasPlus = Boolean(singleMatch[2]);
      const isAtLeast = /\b(?:at\s+least|minimum|min\.?)\b/i.test(clause);
      return {
        minYears: min,
        maxYears: hasPlus || isAtLeast ? null : null,
        rawMatch: singleMatch[0],
      };
    }
  }

  const monthsMatch = clause.match(/(\d+)\s*\+?\s*(?:months?|mos?)/i);
  if (monthsMatch?.[1]) {
    const months = Number(monthsMatch[1]);
    if (months <= 120) {
      return {
        minYears: Number((months / 12).toFixed(2)),
        maxYears: null,
        rawMatch: monthsMatch[0],
      };
    }
  }

  return null;
}

function splitExperienceClauses(line: string): string[] {
  // Split on sentence boundaries and compound clauses like "7+ years of experience, including 3+ years in ML"
  return line
    .split(/(?:\.\s+(?=[A-Z0-9])|,\s*including\b|;\s*|\band\b(?=\s+(?:\d|at\s+least|minimum|fresh|recent|no\s+prior)))/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Extracts structured experience intelligence from job description lines without conflating
 * technology-specific or domain-specific years with overall industry experience.
 */
export function extractStructuredExperience(
  lines: readonly string[],
  explicitJsonLdExp?: string | null,
  options?: { isSectionIgnored?: (line: string) => boolean; allowBareDuration?: boolean },
): StructuredExperienceIntelligence {
  const candidateLines: string[] = [];
  if (explicitJsonLdExp?.trim()) {
    candidateLines.push(explicitJsonLdExp.trim());
  }
  for (const line of lines) {
    if (options?.isSectionIgnored?.(line)) continue;
    if (
      hasExperienceRequirementSignal(line) ||
      (options?.allowBareDuration && /\b\d+(?:\.\d+)?\s*(?:\+|(?:-|–|—|to)\s*\d+(?:\.\d+)?)\s*(?:years?|yrs?|months?|mos?)\b/i.test(line))
    ) {
      candidateLines.push(line);
    }
  }

  const evidenceSpans: ExperienceSpanEvidence[] = [];
  const skillSpecificExperience: SkillSpecificExperience[] = [];
  let relevantDomainExperience: DomainExperienceRequirement | null = null;
  let overallMinYears: number | null = null;
  let overallMaxYears: number | null = null;
  const fresherSignals: string[] = [];
  let sawRequired = false;
  let sawPreferred = false;
  const distinctOverallMins = new Set<number>();

  for (const line of candidateLines) {
    if (isNonRequirementNumberContext(line) && !FRESHER_GRADUATE_REGEX.test(line)) {
      continue;
    }

    const linePreferred = PREFERRED_EXP_REGEX.test(line);
    const isMandatory = !linePreferred;

    const fresherMatch = line.match(FRESHER_GRADUATE_REGEX);
    if (fresherMatch) {
      fresherSignals.push(fresherMatch[0].trim());
      evidenceSpans.push({
        sourceText: line,
        kind: 'fresher_graduate',
        minYears: 0,
        maxYears: null,
        isMandatory: true,
        confidence: 'high',
      });
    }

    const clauses = splitExperienceClauses(line);
    for (const clause of clauses) {
      const duration = parseFirstDuration(clause);
      if (!duration || duration.minYears === null) {
        if (linePreferred && /\bexperience\b/i.test(clause)) {
          sawPreferred = true;
        }
        continue;
      }

      if (isMandatory) sawRequired = true;
      else sawPreferred = true;

      const skillsInClause = extractCanonicalSkillsFromText(clause);
      const isExplicitProfessional = OVERALL_PROFESSIONAL_CUE_REGEX.test(clause);
      const domainMatch = clause.match(DOMAIN_PHRASE_REGEX);
      // "3+ years of Python experience" is technology-specific; "2-4 years experience in React" states overall years + skill context.
      const isSkillEmbeddedBeforeExp =
        skillsInClause.length > 0 &&
        /\b(?:years?|yrs?)\s+(?:of\s+)?[a-z0-9.+#/-\s]{1,25}\s+(?:experience|development|engineering)\b/i.test(
          clause,
        );
      const isPureOverall =
        isExplicitProfessional ||
        (!isSkillEmbeddedBeforeExp &&
          (!domainMatch || /^relevant\s+experience$/i.test(domainMatch[1] ?? '')));

      if (isPureOverall) {
        distinctOverallMins.add(duration.minYears);
        if (overallMinYears === null || (isMandatory && duration.minYears > overallMinYears)) {
          overallMinYears = duration.minYears;
          overallMaxYears = duration.maxYears;
        }
        evidenceSpans.push({
          sourceText: clause,
          kind: 'overall_professional',
          minYears: duration.minYears,
          maxYears: duration.maxYears,
          isMandatory,
          confidence: 'high',
        });
      }

      // If clause names a specific skill AND its duration applies to that skill
      // (avoid attributing overall duration in "5+ years in the industry with Python experience")
      const withSkillWithoutSkillDuration = /\bin\s+the\s+industry\b.*\bwith\b/i.test(clause);
      if (skillsInClause.length > 0 && !withSkillWithoutSkillDuration) {
        for (const skill of skillsInClause) {
          skillSpecificExperience.push({
            skill: skill.canonical,
            minYears: duration.minYears,
            maxYears: duration.maxYears,
            isMandatory,
            sourceText: clause,
          });
        }
        evidenceSpans.push({
          sourceText: clause,
          kind: 'technology_specific',
          minYears: duration.minYears,
          maxYears: duration.maxYears,
          isMandatory,
          confidence: 'high',
        });
      } else if (
        domainMatch?.[1] &&
        !/^relevant\s+experience$/i.test(domainMatch[1]) &&
        !isExplicitProfessional
      ) {
        const rawDomain = domainMatch[1].trim();
        const normalizedDomain =
          /^ml$/i.test(rawDomain)
            ? 'Machine Learning'
            : /^backend\b/i.test(rawDomain)
              ? 'Backend development'
              : rawDomain;
        if (!relevantDomainExperience) {
          relevantDomainExperience = {
            domain: normalizedDomain,
            minYears: duration.minYears,
            maxYears: duration.maxYears,
            isMandatory,
            sourceText: clause,
          };
        }
        evidenceSpans.push({
          sourceText: clause,
          kind: 'relevant_domain',
          minYears: duration.minYears,
          maxYears: duration.maxYears,
          isMandatory,
          confidence: 'high',
        });
      }
    }
  }

  const acceptsFresherOrGraduate = fresherSignals.length > 0;
  const hasAny =
    overallMinYears !== null ||
    relevantDomainExperience !== null ||
    skillSpecificExperience.length > 0 ||
    acceptsFresherOrGraduate ||
    sawPreferred;

  const hasConflictingStatements =
    (distinctOverallMins.size > 1 &&
      Math.max(...distinctOverallMins) - Math.min(...distinctOverallMins) >= 2) ||
    (acceptsFresherOrGraduate && overallMinYears !== null && overallMinYears >= 3);

  const classification: StructuredExperienceIntelligence['classification'] = !hasAny
    ? 'unspecified'
    : sawRequired || acceptsFresherOrGraduate
      ? 'required'
      : 'preferred';

  const displayText =
    candidateLines[0] ??
    (overallMinYears !== null
      ? overallMaxYears !== null
        ? `${overallMinYears}–${overallMaxYears} years`
        : `${overallMinYears}+ years`
      : null);

  return {
    overallMinYears,
    overallMaxYears,
    relevantDomainExperience,
    skillSpecificExperience,
    classification,
    acceptsFresherOrGraduate,
    fresherSignals: Array.from(new Set(fresherSignals)),
    isUnspecified: !hasAny,
    hasConflictingStatements,
    evidenceSpans,
    displayText,
  };
}
