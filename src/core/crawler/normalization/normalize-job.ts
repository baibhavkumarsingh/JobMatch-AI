import type {
  AtsPlatformId,
  DiscoveredJobRecord,
  JobCompletenessStatus,
  JobEmploymentType,
  JobWorkArrangement,
} from '../types/job';

const TRACKING_QUERY_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'ref',
  'referer',
  'referrer',
  'source',
  'src',
  'fbclid',
  'gclid',
  'mc_cid',
  'mc_eid',
]);

const MAX_HTML_EXTRACT_CHARS = 500_000;

export function canonicalizeJobUrl(rawUrl: string, baseUrl?: string): string {
  try {
    const parsed = baseUrl ? new URL(rawUrl.trim(), baseUrl) : new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    parsed.hash = '';
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (TRACKING_QUERY_PARAMS.has(key.toLowerCase())) {
        parsed.searchParams.delete(key);
      }
    }
    parsed.searchParams.sort();
    // Normalize trailing slash on pathnames (except root '/')
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
      parsed.pathname = parsed.pathname.slice(0, -1);
    }
    return parsed.toString();
  } catch {
    return '';
  }
}

export function stripHtmlToPlainText(rawHtml: string | null | undefined): string | null {
  if (!rawHtml || !rawHtml.trim()) {
    return null;
  }

  const bounded =
    rawHtml.length > MAX_HTML_EXTRACT_CHARS
      ? rawHtml.slice(0, MAX_HTML_EXTRACT_CHARS)
      : rawHtml;

  const text = bounded
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<\/(p|div|li|br|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return text.length > 0 ? text : null;
}

export function normalizeEmploymentType(raw: string | null | undefined): JobEmploymentType {
  if (!raw || !raw.trim()) return 'unknown';
  const lower = raw.toLowerCase();
  if (/\b(intern|internship|co-op|coop|apprentice)\b/.test(lower)) return 'internship';
  if (/\b(full[\s_-]?time|permanent|regular)\b/.test(lower)) return 'full-time';
  if (/\b(part[\s_-]?time)\b/.test(lower)) return 'part-time';
  if (/\b(contract|contractor|temporary|freelance)\b/.test(lower)) return 'contract';
  return 'unknown';
}

export function normalizeWorkArrangement(
  rawArrangement: string | null | undefined,
  locationText?: string | null,
  isRemoteFlag?: boolean | null,
): JobWorkArrangement {
  if (isRemoteFlag === true) return 'remote';
  const combined = `${rawArrangement ?? ''} ${locationText ?? ''}`.toLowerCase();
  if (/\bhybrid\b/.test(combined)) return 'hybrid';
  if (/\b(remote|telecommute|work\s+from\s+home)\b/.test(combined)) return 'remote';
  if (/\b(on[\s_-]?site|onsite|in[\s_-]?office)\b/.test(combined)) return 'onsite';
  return 'unknown';
}

const COUNTRY_CODE_MAP: Readonly<Record<string, string>> = {
  us: 'United States',
  usa: 'United States',
  in: 'India',
  ind: 'India',
  uk: 'United Kingdom',
  gb: 'United Kingdom',
  ca: 'Canada',
  de: 'Germany',
  sg: 'Singapore',
  au: 'Australia',
  nl: 'Netherlands',
  fr: 'France',
  ie: 'Ireland',
  ae: 'United Arab Emirates',
};

const KNOWN_COUNTRY_PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [/\b(united\s+states|u\.s\.a?\.|usa)\b/i, 'United States'],
  [/\bindia\b/i, 'India'],
  [/\b(united\s+kingdom|u\.k\.|england|scotland)\b/i, 'United Kingdom'],
  [/\bcanada\b/i, 'Canada'],
  [/\bgermany\b/i, 'Germany'],
  [/\bsingapore\b/i, 'Singapore'],
  [/\baustralia\b/i, 'Australia'],
  [/\bnetherlands\b/i, 'Netherlands'],
  [/\bfrance\b/i, 'France'],
  [/\bireland\b/i, 'Ireland'],
  [/\b(united\s+arab\s+emirates|uae)\b/i, 'United Arab Emirates'],
];

export function inferCountryFromLocation(
  explicitCountry: string | null | undefined,
  locationText: string | null | undefined,
): string | null {
  if (explicitCountry && explicitCountry.trim()) {
    const trimmed = explicitCountry.trim();
    const mapped = COUNTRY_CODE_MAP[trimmed.toLowerCase()];
    return mapped ?? trimmed;
  }

  if (!locationText || !locationText.trim()) {
    return null;
  }

  for (const [pattern, canonical] of KNOWN_COUNTRY_PATTERNS) {
    if (pattern.test(locationText)) {
      return canonical;
    }
  }

  return null;
}

export function buildStableJobId(
  sourceAts: AtsPlatformId,
  sourceRecordId: string | null,
  canonicalUrl: string,
): string {
  const key = sourceRecordId
    ? `${sourceAts}:${sourceRecordId}`
    : `${sourceAts}:url:${canonicalUrl}`;
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `job_${sourceAts}_${(hash >>> 0).toString(16)}`;
}

export interface NormalizeJobInput {
  scanId: string;
  companyName: string | null;
  title: string;
  originalUrl: string;
  baseUrl?: string;
  location: string | null;
  country?: string | null;
  workArrangement?: string | null;
  isRemoteFlag?: boolean | null;
  employmentType?: string | null;
  department: string | null;
  descriptionHtmlOrText: string | null;
  publishedAt: string | null;
  sourceAts: AtsPlatformId;
  sourceRecordId: string | null;
  sourceMetadata: Record<string, string | number | boolean | null>;
  nowIso: string;
}

export function normalizeDiscoveredJob(input: NormalizeJobInput): DiscoveredJobRecord {
  const canonicalUrl = canonicalizeJobUrl(input.originalUrl, input.baseUrl);
  const safeOriginalUrl = (() => {
    try {
      const parsed = input.baseUrl
        ? new URL(input.originalUrl.trim(), input.baseUrl)
        : new URL(input.originalUrl.trim());
      return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : '';
    } catch {
      return '';
    }
  })();
  const location = input.location?.trim() || null;
  const country = inferCountryFromLocation(input.country, location);
  const workArrangement = normalizeWorkArrangement(
    input.workArrangement,
    location,
    input.isRemoteFlag,
  );
  const employmentType = normalizeEmploymentType(input.employmentType);
  const description = stripHtmlToPlainText(input.descriptionHtmlOrText);

  const completenessStatus: JobCompletenessStatus =
    Boolean(input.title.trim()) &&
    Boolean(canonicalUrl) &&
    Boolean(location || workArrangement === 'remote') &&
    Boolean(description)
      ? 'complete'
      : 'partial';

  return {
    id: buildStableJobId(input.sourceAts, input.sourceRecordId, canonicalUrl),
    scanId: input.scanId,
    companyName: input.companyName?.trim() || null,
    title: input.title.trim() || 'Untitled Opening',
    originalUrl: safeOriginalUrl,
    canonicalUrl,
    location,
    country,
    workArrangement,
    employmentType,
    department: input.department?.trim() || null,
    description,
    publishedAt: input.publishedAt?.trim() || null,
    sourceAts: input.sourceAts,
    sourceRecordId: input.sourceRecordId?.trim() || null,
    sourceMetadata: input.sourceMetadata,
    firstDiscoveredAt: input.nowIso,
    lastSeenAt: input.nowIso,
    completenessStatus,
    retainedAfterFilter: true,
    filterExclusionReasons: [],
  };
}
