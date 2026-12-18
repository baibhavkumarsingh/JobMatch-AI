import type { ExtractedJobDetails } from '../types/generic';

export type JobVacancyClassification =
  | 'confirmed_vacancy'
  | 'probable_vacancy'
  | 'company_profile'
  | 'category_or_editorial'
  | 'unverified_link';

export interface JobVacancyValidationInput {
  title: string | null;
  url: string;
  urlKind?: 'job_detail' | 'listing_page_fallback';
  verifiedJobId?: string | null;
  companyHint?: string | null;
  locationHint?: string | null;
  experienceHint?: string | null;
  skillsHint?: readonly string[];
  descriptionHint?: string | null;
  hasJsonLdJobPosting?: boolean;
  sourceAts?: string;
}

export interface JobVacancyValidationResult {
  classification: JobVacancyClassification;
  reason: string;
  confidenceBoost: number;
}

const EDITORIAL_OR_LISTICLE_TITLE_REGEX =
  /\b(?:startups?\s+(?:that\s+are\s+hiring|to\s+watch(?:\s+out\s+for)?|hiring\s+amidst)|companies\s+hiring(?:\s+amidst)?|top\s+\d+\s+|best\s+\d+\s+|how\s+to\s+|guide\s+to|salary\s+guide|career\s+advice|laying\s+off)\b/i;

const PLURAL_CATEGORY_TITLE_REGEX =
  /^(?:[A-Za-z0-9+.#/\s-]{2,60}\s+)?jobs?(?:\s+(?:in|at|for|near|with)\s+[A-Za-z0-9\s,&.-]+)?$/i;

const BROWSE_COLLECTION_TITLE_REGEX =
  /^(?:browse|explore|all|view\s+all|find|discover)\s+.*\b(?:jobs|roles|openings|positions|careers|startups|companies)\b/i;

const INFORMATIONAL_PAGE_TITLE_REGEX =
  /^(?:about\s+(?:us|y\s*combinator|yc|the\s+company|our\s+ats|jobs?\s+ats)|how\s+.*\bworks\b|faq\b|frequently\s+asked\s+questions|help\s+center|getting\s+started)\b/i;

const CATEGORY_OR_EDITORIAL_URL_REGEX =
  /\/(?:blog|articles|editorial|lists?|collections?|topics?|categories?|discover|startups-to-watch|companies-hiring|guides?|about(?:-us|-yc-jobs)?|ats|faq)\b/i;

const DIRECTORY_JOBS_PATH_REGEX =
  /\/jobs\/(?:in|at|remote|category|tag|role|location|skill)\/|\/jobs\/ats\/?$|\/jobs\/[a-z0-9-]+-jobs(?:-at-[a-z0-9-]+)?\/?$/i;

const COMPANY_PROFILE_URL_REGEX =
  /^\/(?:companies|company|startups|organizations)\/[^/]+(?:\/jobs)?\/?$/i;

const INDIVIDUAL_JOB_DETAIL_PATH_REGEX =
  /(?:\/companies\/[^/]+\/jobs\/[^/]+|\/jobs?\/[^/]*\d{2,}[^/]*|[?&](?:jobId|gh_jid|postingId|reqId|requisitionId)=[A-Za-z0-9_-]+)/i;

const COMPANY_PITCH_TITLE_REGEX =
  /^[A-Z][A-Za-z0-9.&' -]{1,35}:\s+.{15,}$/;

const VACANCY_JD_STRONG_SECTION_REGEX =
  /\b(?:responsibilities|key\s+responsibilities|what\s+you(?:'ll|\s+will)\s+do|qualifications|requirements|minimum\s+qualifications|preferred\s+qualifications)\b/i;

const VACANCY_JD_SECONDARY_SIGNAL_REGEX =
  /\b(?:apply\s+(?:now|for\s+this\s+job)|years?\s+(?:of\s+)?experience|bachelor'?s\s+degree|master'?s\s+degree|compensation|salary\s+range)\b/i;

const STRONG_DETAIL_URL_REGEX =
  /(?:\/(?:jobs?|careers?|openings?|positions?|requisitions?)\/[^/]*\d{3,}[^/]*|[?&](?:jobId|gh_jid|postingId|reqId|requisitionId)=[A-Za-z0-9_-]+)/i;

const MARKETING_BOILERPLATE_REGEX =
  /(?:\b(?:sign\s*up\s+to\s+apply|create\s+(?:a\s+)?job\s+alert|discover\s+(?:the\s+)?best\s+startups|join\s+talent\s+network|cookie\s+policy|privacy\s+policy|share\s+this\s+job|already\s+have\s+an\s+account)\b[^.\n]*[.\n]?)/gi;

const TRAILING_SITE_SUFFIX_REGEX =
  /\s+(?:\||-|—|–)\s+(?:y\s*combinator|work\s+at\s+a\s+startup|wellfound|angel(?:list)?|careers?|jobs?)\s*$/i;

/**
 * Strips trailing portal/site-name suffixes for classification only,
 * preserving the original displayed job title.
 */
export function normalizeTitleForClassification(rawTitle: string | null | undefined): string {
  let cleaned = (rawTitle ?? '').replace(/\s+/g, ' ').trim();
  // Strip up to two trailing site suffixes (e.g. "Role | YC | Work at a Startup")
  for (let i = 0; i < 2; i++) {
    const next = cleaned.replace(TRAILING_SITE_SUFFIX_REGEX, '').trim();
    if (next === cleaned) break;
    cleaned = next;
  }
  return cleaned;
}

const SITEMAP_RESOURCE_URL_REGEX =
  /\/(?:sitemap(?:[_-][a-z0-9-]+)?(?:\.xml)?|jobs-sitemap\.xml)\/?$/i;

export function isSitemapResourceUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return SITEMAP_RESOURCE_URL_REGEX.test(parsed.pathname);
  } catch {
    return SITEMAP_RESOURCE_URL_REGEX.test(rawUrl.split(/[?#]/)[0] ?? rawUrl);
  }
}

export function cleanMarketingBoilerplate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(MARKETING_BOILERPLATE_REGEX, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length >= 20 ? cleaned : null;
}

export function hasVacancyDescriptionSignals(
  details: ExtractedJobDetails | null | undefined,
  rawDescription: string | null | undefined,
): boolean {
  if (details) {
    if (
      (details.responsibilities.value?.length ?? 0) > 0 ||
      (details.qualifications.value?.length ?? 0) > 0 ||
      (details.requiredTechnicalSkills.value?.length ?? 0) >= 2 ||
      (details.preferredTechnicalSkills.value?.length ?? 0) > 0 ||
      Boolean(details.experienceRequirement.value) ||
      Boolean(details.educationRequirement.value)
    ) {
      return true;
    }
  }
  if (!rawDescription) return false;
  return (
    VACANCY_JD_STRONG_SECTION_REGEX.test(rawDescription) &&
    (VACANCY_JD_SECONDARY_SIGNAL_REGEX.test(rawDescription) || rawDescription.trim().length >= 180)
  );
}

/**
 * Conservatively classifies a discovered DOM candidate or listing record so
 * editorial, category, company-profile, and directory pages are not treated as confirmed vacancies.
 */
export function validateJobCandidate(
  input: JobVacancyValidationInput,
): JobVacancyValidationResult {
  if (input.hasJsonLdJobPosting || (input.sourceAts && input.sourceAts !== 'generic')) {
    return {
      classification: 'confirmed_vacancy',
      reason: 'Verified JobPosting structured data or structured ATS record',
      confidenceBoost: 0.2,
    };
  }

  const rawTitle = (input.title ?? '').replace(/\s+/g, ' ').trim();
  const title = normalizeTitleForClassification(rawTitle);
  let pathnameAndSearch = input.url;
  let pathname = input.url;
  try {
    const parsed = new URL(input.url);
    pathname = parsed.pathname;
    pathnameAndSearch = `${parsed.pathname}${parsed.search}`;
  } catch {
    // Keep raw url string
  }

  if (SITEMAP_RESOURCE_URL_REGEX.test(pathname)) {
    return {
      classification: 'category_or_editorial',
      reason: 'URL is a sitemap resource, not an individual job vacancy',
      confidenceBoost: -0.5,
    };
  }

  if (
    !input.verifiedJobId &&
    (COMPANY_PROFILE_URL_REGEX.test(pathname) ||
      (COMPANY_PITCH_TITLE_REGEX.test(title) &&
        (input.urlKind === 'listing_page_fallback' ||
          !INDIVIDUAL_JOB_DETAIL_PATH_REGEX.test(pathnameAndSearch))))
  ) {
    return {
      classification: 'company_profile',
      reason: 'URL or title matches a company profile/startup pitch page rather than an individual job vacancy',
      confidenceBoost: -0.5,
    };
  }

  if (
    EDITORIAL_OR_LISTICLE_TITLE_REGEX.test(title) ||
    BROWSE_COLLECTION_TITLE_REGEX.test(title) ||
    INFORMATIONAL_PAGE_TITLE_REGEX.test(title) ||
    CATEGORY_OR_EDITORIAL_URL_REGEX.test(pathnameAndSearch)
  ) {
    return {
      classification: 'category_or_editorial',
      reason: 'Title or URL matches editorial, informational, listicle, or collection page pattern',
      confidenceBoost: -0.5,
    };
  }

  const hasExplicitJobIdentity = Boolean(input.verifiedJobId) || STRONG_DETAIL_URL_REGEX.test(pathnameAndSearch);

  if (
    !hasExplicitJobIdentity &&
    (PLURAL_CATEGORY_TITLE_REGEX.test(title) || DIRECTORY_JOBS_PATH_REGEX.test(pathnameAndSearch)) &&
    !(input.companyHint && input.experienceHint)
  ) {
    return {
      classification: 'category_or_editorial',
      reason: 'Plural category or location directory link without individual job identity',
      confidenceBoost: -0.45,
    };
  }

  const hasMetadata =
    Boolean(input.companyHint) ||
    Boolean(input.locationHint) ||
    Boolean(input.experienceHint) ||
    (input.skillsHint?.length ?? 0) > 0;

  if (
    input.verifiedJobId ||
    (STRONG_DETAIL_URL_REGEX.test(pathnameAndSearch) && hasMetadata) ||
    (Boolean(input.companyHint) && (Boolean(input.locationHint) || Boolean(input.experienceHint)))
  ) {
    return {
      classification: 'confirmed_vacancy',
      reason: 'Individual vacancy supported by job ID, detail URL, or structured job metadata',
      confidenceBoost: 0.1,
    };
  }

  // A long marketing description alone must never establish a vacancy;
  // require independent positive evidence (explicit job ID/detail URL, structured metadata, or JD signals).
  const hasDetailPathShape = /\/(?:jobs?|careers?|openings?|positions?|requisitions?)\/[^/]+/i.test(
    pathnameAndSearch,
  );
  const hasJdSignals = hasVacancyDescriptionSignals(null, input.descriptionHint);
  if (
    hasExplicitJobIdentity ||
    hasMetadata ||
    hasJdSignals ||
    (input.urlKind === 'job_detail' && hasDetailPathShape)
  ) {
    return {
      classification: 'probable_vacancy',
      reason: 'Probable job listing supported by metadata, job URL pattern, or JD signals',
      confidenceBoost: 0,
    };
  }

  return {
    classification: 'unverified_link',
    reason: 'Insufficient vacancy evidence (missing job ID, metadata, and JD signals)',
    confidenceBoost: -0.25,
  };
}
