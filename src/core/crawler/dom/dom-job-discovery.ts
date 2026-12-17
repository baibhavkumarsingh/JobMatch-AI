import { canonicalizeJobUrl } from '../normalization/normalize-job';
import type { DomJobCandidate } from '../types/generic';

export interface DomPageSnapshot {
  pageUrl: string;
  canonicalPageUrl: string | null;
  pageTitle: string | null;
  jsonLdScripts: string[];
  candidates: DomJobCandidate[];
  lowConfidenceCount: number;
  blockedByWall: string | null;
}

const EXCLUDED_LINK_PATH_REGEX =
  /\/(blog|news|press|articles|events|privacy|terms|legal|cookie|login|signin|signup|register|logout|contact|about-us|team|investors|faq|help|support)\b/i;

const POSITIVE_URL_HINT_REGEX =
  /(\/(?:jobs?|careers?|openings?|positions?|vacancies|requisitions?|roles?)\/|[?&](?:job|jobId|postingId|reqId|gh_jid)=)/i;

const JOB_CONTAINER_SELECTOR =
  'li, article, tr, [class*="job"], [class*="career"], [class*="position"], [class*="opening"], [data-job-id]';

export function detectDomAuthOrCaptchaWall(doc: Document): string | null {
  const bodyText = (doc.body?.textContent ?? '').slice(0, 4000);
  if (/please\s+verify\s+you\s+are\s+human|complete\s+the\s+captcha/i.test(bodyText)) {
    return 'Portal displayed a CAPTCHA or human verification challenge.';
  }
  if (
    doc.querySelector(
      'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], .cf-turnstile, .g-recaptcha',
    )
  ) {
    return 'Portal includes an active anti-bot CAPTCHA widget.';
  }
  const passwordInput = doc.querySelector('input[type="password"]');
  if (passwordInput && /sign\s*in|log\s*in/i.test(bodyText)) {
    return 'Portal requires account sign-in to view listings.';
  }
  return null;
}

function isNavOrFooterAnchor(anchor: Element): boolean {
  return Boolean(anchor.closest('header, nav, footer, [role="navigation"]'));
}

function extractNearbyLocation(anchor: Element): string | null {
  const container = anchor.closest(JOB_CONTAINER_SELECTOR);
  if (!container) return null;
  const locEl = container.querySelector(
    '[class*="location"], [data-location], [itemprop="jobLocation"]',
  );
  const text = locEl?.textContent?.replace(/\s+/g, ' ').trim();
  return text || null;
}

export function extractPageDomSnapshot(
  doc: Document,
  pageUrl: string,
): DomPageSnapshot {
  const parsedPage = new URL(pageUrl);
  const pageOrigin = parsedPage.origin;

  const jsonLdScripts = Array.from(
    doc.querySelectorAll('script[type="application/ld+json"]'),
  )
    .map((el) => el.textContent ?? '')
    .filter((t) => t.trim().length > 0);

  const canonicalHref =
    doc.querySelector('link[rel="canonical"]')?.getAttribute('href')?.trim() ?? null;
  let canonicalPageUrl: string | null = null;
  if (canonicalHref) {
    try {
      canonicalPageUrl = canonicalizeJobUrl(new URL(canonicalHref, pageUrl).toString());
    } catch {
      canonicalPageUrl = null;
    }
  }

  const pageTitle = doc.title?.trim() || null;
  const blockedByWall = detectDomAuthOrCaptchaWall(doc);

  // Count repeated container patterns to identify listing cards
  const anchors = Array.from(doc.querySelectorAll('a[href]'));
  const pathPrefixCounts = new Map<string, number>();

  for (const a of anchors) {
    const href = a.getAttribute('href')?.trim();
    if (!href || href.startsWith('#') || href.startsWith('javascript:') || href.startsWith('mailto:')) {
      continue;
    }
    try {
      const resolved = new URL(href, pageUrl);
      if (resolved.origin !== pageOrigin) continue;
      const segs = resolved.pathname.split('/').filter(Boolean);
      const prefix = segs.length >= 2 ? `/${segs[0]}/` : '/';
      pathPrefixCounts.set(prefix, (pathPrefixCounts.get(prefix) ?? 0) + 1);
    } catch {
      // Ignore invalid URL
    }
  }

  const byCanonical = new Map<string, DomJobCandidate>();

  for (const anchor of anchors) {
    const rawHref = anchor.getAttribute('href')?.trim();
    if (
      !rawHref ||
      rawHref.startsWith('#') ||
      rawHref.startsWith('javascript:') ||
      rawHref.startsWith('mailto:') ||
      rawHref.startsWith('tel:')
    ) {
      continue;
    }

    let resolved: URL;
    try {
      resolved = new URL(rawHref, pageUrl);
    } catch {
      continue;
    }

    // Strict scope lock: ignore external domains & pagination links
    if (resolved.origin !== pageOrigin) continue;
    if (resolved.toString() === pageUrl) continue;
    if (EXCLUDED_LINK_PATH_REGEX.test(resolved.pathname)) continue;
    if (isNavOrFooterAnchor(anchor)) continue;
    if (/^[?&](page|p|offset|start)=\d+$/i.test(resolved.search) && resolved.pathname === parsedPage.pathname) {
      continue;
    }

    const evidence: string[] = [];
    let score = 0;

    if (POSITIVE_URL_HINT_REGEX.test(`${resolved.pathname}${resolved.search}`)) {
      score += 0.45;
      evidence.push('URL matches job-detail path/query pattern');
    }

    const container = anchor.closest(JOB_CONTAINER_SELECTOR);
    if (container) {
      score += 0.2;
      evidence.push('Located inside structured listing container');
    }

    const segs = resolved.pathname.split('/').filter(Boolean);
    const prefix = segs.length >= 2 ? `/${segs[0]}/` : '/';
    if ((pathPrefixCounts.get(prefix) ?? 0) >= 3 && segs.length >= 2) {
      score += 0.2;
      evidence.push(`Part of repeated URL group (${prefix})`);
    }

    const headingEl = anchor.querySelector('h1, h2, h3, h4') ?? container?.querySelector('h1, h2, h3, h4');
    const anchorText = anchor.textContent?.replace(/\s+/g, ' ').trim() || null;
    const headingText = headingEl?.textContent?.replace(/\s+/g, ' ').trim() || null;
    const title =
      anchorText && !/^(view|apply|details|learn\s+more|read\s+more)$/i.test(anchorText)
        ? anchorText
        : headingText;

    if (title && title.length >= 3 && title.length <= 140) {
      score += 0.1;
      evidence.push('Readable anchor/heading title present');
    }

    const locationHint = extractNearbyLocation(anchor);
    if (locationHint) {
      score += 0.1;
      evidence.push('Nearby location metadata detected');
    }

    if (anchor.hasAttribute('data-job-id') || container?.hasAttribute('data-job-id')) {
      score += 0.25;
      evidence.push('Explicit data-job-id attribute present');
    }

    const confidence = Number(Math.min(1, score).toFixed(2));
    if (confidence < 0.35) {
      continue;
    }

    const canonicalUrl = canonicalizeJobUrl(resolved.toString());
    if (canonicalUrl === canonicalizeJobUrl(pageUrl)) {
      continue;
    }

    const existing = byCanonical.get(canonicalUrl);
    if (!existing || confidence > existing.confidence) {
      byCanonical.set(canonicalUrl, {
        url: resolved.toString(),
        canonicalUrl,
        title: title ?? null,
        locationHint,
        confidence,
        evidence,
      });
    }
  }

  const allCandidates = Array.from(byCanonical.values()).sort(
    (a, b) => b.confidence - a.confidence,
  );
  const confident = allCandidates.filter((c) => c.confidence >= 0.5);
  const lowConfidenceCount = allCandidates.length - confident.length;

  return {
    pageUrl,
    canonicalPageUrl,
    pageTitle,
    jsonLdScripts,
    candidates: confident,
    lowConfidenceCount,
    blockedByWall,
  };
}
