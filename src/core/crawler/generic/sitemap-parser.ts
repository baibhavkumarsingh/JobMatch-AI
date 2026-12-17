import { canonicalizeJobUrl } from '../normalization/normalize-job';
import type { FetchLike } from '../types/adapter';
import { DEFAULT_SITEMAP_LIMITS, type SitemapDiscoveryLimits } from '../types/generic';

export interface ParsedSitemapXml {
  kind: 'urlset' | 'sitemapindex';
  urls: string[];
  childSitemaps: string[];
}

export interface ScoredSitemapUrl {
  url: string;
  canonicalUrl: string;
  score: number;
}

const JOB_URL_POSITIVE_PATTERNS: ReadonlyArray<[RegExp, number]> = [
  [/\/(?:jobs?|careers?|openings?|positions?|vacancies|requisitions?)\/[^/]+/i, 4],
  [/\/(?:job|posting|requisition)[/_-]?[a-z0-9-]+/i, 3],
  [/[?&](?:jobId|gh_jid|postingId|reqId)=/i, 4],
  [/\b(engineer|developer|intern|analyst|graduate|software)\b/i, 2],
];

const JOB_URL_NEGATIVE_PATTERNS: ReadonlyArray<RegExp> = [
  /\/(blog|news|press|articles|events|privacy|terms|legal|cookie|login|signin|signup|register|contact|about-us|team|investors)\b/i,
  /\.(pdf|png|jpe?g|gif|svg|css|js|xml|zip)$/i,
];

export function scoreJobUrlCandidate(rawUrl: string): number {
  let pathnameAndSearch = rawUrl;
  try {
    const parsed = new URL(rawUrl);
    pathnameAndSearch = `${parsed.pathname}${parsed.search}`;
  } catch {
    return -10;
  }

  for (const neg of JOB_URL_NEGATIVE_PATTERNS) {
    if (neg.test(pathnameAndSearch)) {
      return -5;
    }
  }

  let score = 0;
  for (const [pattern, weight] of JOB_URL_POSITIVE_PATTERNS) {
    if (pattern.test(pathnameAndSearch)) {
      score += weight;
    }
  }

  // Penalize root/hub pages like /careers or /jobs without a child detail segment
  if (/^\/(?:careers?|jobs?)\/?$/i.test(pathnameAndSearch)) {
    score -= 2;
  }

  return score;
}

export function extractSitemapsFromRobotsTxt(
  robotsContent: string,
  portalOrigin: string,
): string[] {
  const urls: string[] = [];
  for (const rawLine of robotsContent.split(/\r?\n/)) {
    const match = rawLine.trim().match(/^Sitemap:\s*(\S+)/i);
    if (!match?.[1]) continue;
    try {
      const resolved = new URL(match[1], portalOrigin);
      if (resolved.origin === portalOrigin) {
        urls.push(resolved.toString());
      }
    } catch {
      // Ignore invalid sitemap URI
    }
  }
  return Array.from(new Set(urls));
}

export function parseSitemapXml(xmlText: string, portalOrigin: string): ParsedSitemapXml {
  if (typeof DOMParser === 'undefined') {
    throw new Error('DOMParser is unavailable for XML sitemap parsing.');
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  const parseError = doc.querySelector('parsererror');
  if (parseError) {
    throw new Error('Malformed XML sitemap document.');
  }

  const rootTag = doc.documentElement?.localName?.toLowerCase();
  if (rootTag === 'sitemapindex') {
    const locs = Array.from(doc.getElementsByTagName('loc'))
      .map((el) => el.textContent?.trim() ?? '')
      .filter(Boolean);

    const childSitemaps: string[] = [];
    for (const loc of locs) {
      try {
        const resolved = new URL(loc, portalOrigin);
        if (resolved.origin === portalOrigin) {
          childSitemaps.push(resolved.toString());
        }
      } catch {
        // Ignore invalid URL
      }
    }
    return { kind: 'sitemapindex', urls: [], childSitemaps };
  }

  if (rootTag === 'urlset') {
    const locs = Array.from(doc.getElementsByTagName('loc'))
      .map((el) => el.textContent?.trim() ?? '')
      .filter(Boolean);

    const urls: string[] = [];
    for (const loc of locs) {
      try {
        const resolved = new URL(loc, portalOrigin);
        if (resolved.origin === portalOrigin) {
          urls.push(resolved.toString());
        }
      } catch {
        // Ignore invalid URL
      }
    }
    return { kind: 'urlset', urls, childSitemaps: [] };
  }

  throw new Error(`Unexpected root XML element <${rootTag ?? 'unknown'}> in sitemap.`);
}

export interface SitemapDiscoveryResult {
  jobUrls: ScoredSitemapUrl[];
  sitemapsInspected: number;
  urlsInspected: number;
  truncatedByLimits: boolean;
  warnings: string[];
}

/**
 * Bounded sitemap traversal strictly confined to `portalOrigin`.
 * Respects maxDepth, maxSitemapFiles, maxUrlsInspected, maxResponseBytes, and maxScanDurationMs.
 */
export async function discoverJobUrlsFromSitemaps(options: {
  portalOrigin: string;
  robotsTxt?: string | null;
  fetchFn: FetchLike;
  limits?: Partial<SitemapDiscoveryLimits>;
  parseSitemapXmlFn?: (xmlText: string, portalOrigin: string) => Promise<ParsedSitemapXml>;
}): Promise<SitemapDiscoveryResult> {
  const limits: SitemapDiscoveryLimits = { ...DEFAULT_SITEMAP_LIMITS, ...options.limits };
  const startedAt = Date.now();

  const initialSeeds = new Set<string>(
    options.robotsTxt
      ? extractSitemapsFromRobotsTxt(options.robotsTxt, options.portalOrigin)
      : [],
  );
  if (initialSeeds.size === 0) {
    initialSeeds.add(`${options.portalOrigin}/sitemap.xml`);
    initialSeeds.add(`${options.portalOrigin}/jobs-sitemap.xml`);
  }

  // Prioritize sitemaps whose URL mentions job/career first
  const queue: Array<{ url: string; depth: number }> = Array.from(initialSeeds)
    .sort((a, b) => {
      const aJob = /job|career/i.test(a) ? 0 : 1;
      const bJob = /job|career/i.test(b) ? 0 : 1;
      return aJob - bJob;
    })
    .map((url) => ({ url, depth: 0 }));

  const visitedSitemaps = new Set<string>();
  const collected = new Map<string, ScoredSitemapUrl>();
  const warnings: string[] = [];

  let sitemapsInspected = 0;
  let urlsInspected = 0;
  let truncatedByLimits = false;

  while (queue.length > 0) {
    if (sitemapsInspected >= limits.maxSitemapFiles) {
      truncatedByLimits = true;
      warnings.push(`Reached max sitemap files limit (${limits.maxSitemapFiles}).`);
      break;
    }
    if (urlsInspected >= limits.maxUrlsInspected) {
      truncatedByLimits = true;
      warnings.push(`Reached max inspected sitemap URLs limit (${limits.maxUrlsInspected}).`);
      break;
    }
    if (Date.now() - startedAt > limits.maxScanDurationMs) {
      truncatedByLimits = true;
      warnings.push('Reached sitemap time budget limit.');
      break;
    }

    const next = queue.shift()!;
    if (visitedSitemaps.has(next.url) || next.depth > limits.maxDepth) {
      continue;
    }
    visitedSitemaps.add(next.url);

    let res: Response;
    try {
      res = await options.fetchFn(next.url, { credentials: 'omit' });
    } catch {
      continue;
    }

    if (!res.ok) {
      continue;
    }

    const contentLengthHeader = res.headers.get('content-length');
    if (contentLengthHeader && Number(contentLengthHeader) > limits.maxResponseBytes) {
      truncatedByLimits = true;
      warnings.push(`Skipped oversized sitemap (${next.url}).`);
      continue;
    }

    const xmlText = await res.text();
    if (new TextEncoder().encode(xmlText).byteLength > limits.maxResponseBytes) {
      truncatedByLimits = true;
      warnings.push(`Skipped oversized sitemap body (${next.url}).`);
      continue;
    }

    sitemapsInspected++;

    let parsed: ParsedSitemapXml;
    try {
      parsed = options.parseSitemapXmlFn
        ? await options.parseSitemapXmlFn(xmlText, options.portalOrigin)
        : parseSitemapXml(xmlText, options.portalOrigin);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      warnings.push(`Ignored malformed sitemap ${next.url}: ${msg}`);
      continue;
    }

    if (parsed.kind === 'sitemapindex') {
      if (next.depth + 1 <= limits.maxDepth) {
        const sortedChildren = [...parsed.childSitemaps].sort((a, b) => {
          const aJob = /job|career/i.test(a) ? 0 : 1;
          const bJob = /job|career/i.test(b) ? 0 : 1;
          return aJob - bJob;
        });
        for (const child of sortedChildren) {
          if (!visitedSitemaps.has(child)) {
            queue.push({ url: child, depth: next.depth + 1 });
          }
        }
      } else {
        truncatedByLimits = true;
      }
      continue;
    }

    for (const url of parsed.urls) {
      if (urlsInspected >= limits.maxUrlsInspected) {
        truncatedByLimits = true;
        warnings.push(`Stopped after inspecting ${limits.maxUrlsInspected} sitemap URLs.`);
        break;
      }
      urlsInspected++;
      const score = scoreJobUrlCandidate(url);
      if (score >= 3) {
        const canonicalUrl = canonicalizeJobUrl(url);
        if (!collected.has(canonicalUrl)) {
          collected.set(canonicalUrl, { url, canonicalUrl, score });
        }
      }
    }
  }

  return {
    jobUrls: Array.from(collected.values()).sort((a, b) => b.score - a.score),
    sitemapsInspected,
    urlsInspected,
    truncatedByLimits,
    warnings,
  };
}
