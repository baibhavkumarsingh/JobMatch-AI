import { canonicalizeJobUrl } from '../normalization/normalize-job';
import { cleanMarketingBoilerplate, validateJobCandidate } from '../generic/job-vacancy-validator';
import type { DomDiscoveryDiagnostics, DomJobCandidate, DomRejectionSample } from '../types/generic';

export interface DomPageSnapshot {
  pageUrl: string;
  canonicalPageUrl: string | null;
  pageTitle: string | null;
  jsonLdScripts: string[];
  candidates: DomJobCandidate[];
  lowConfidenceCount: number;
  blockedByWall: string | null;
  diagnostics?: DomDiscoveryDiagnostics;
}

const EXCLUDED_LINK_PATH_REGEX =
  /\/(blog|news|press|articles|events|privacy|terms|legal|cookie|login|signin|signup|register|logout|contact|about|about-us|team|investors|faq|help|support|ats|sitemap(?:\.xml)?)\b/i;

const POSITIVE_URL_HINT_REGEX =
  /(\/(?:jobs?|careers?|openings?|positions?|vacancies|requisitions?|roles?)\/|[?&](?:job|jobId|postingId|reqId|gh_jid)=)/i;

const JOB_CONTAINER_SELECTOR =
  'li, article, tr, mat-card, .mat-mdc-card, [role="listitem"], [class*="job" i], [class*="career" i], [class*="position" i], [class*="opening" i], [data-job-id]';

const TITLE_CANDIDATE_SELECTOR =
  'h1, h2, h3, h4, h5, h6, mat-card-title, mat-panel-title, [role="heading"], [class*="job-title" i], [class*="jobTitle" i], [class*="job_title" i], [class*="position-title" i], [class*="role-title" i], [class*="card-title" i], [class*="title" i], [class*="job-name" i], strong, a[href]';

const EXPERIENCE_METADATA_SELECTOR =
  '[class*="experience" i], [class*="work-exp" i], [class*="yr-exp" i], [data-experience]';

const CARD_EXCLUSION_ANCESTOR_SELECTOR =
  'header, nav, footer, [role="navigation"], [class*="paginat" i], mat-paginator, aside[class*="filter" i], [class*="filter-panel" i], [class*="filter-sidebar" i], [class*="filters-sidebar" i], [class*="cookie" i]';

const LOADING_INDICATOR_SELECTOR =
  'mat-spinner, mat-progress-spinner, mat-progress-bar, [role="progressbar"], [aria-busy="true"], [class*="spinner" i], [class*="skeleton" i], [class*="loading-overlay" i], [class*="loading-spinner" i], [class*="is-loading" i]';

const EXPERIENCE_TEXT_REGEX =
  /\b(?:(?:work\s+)?experience\s*(?:of|:|-)?\s*\d+(?:\.\d+)?(?:\s*(?:years?|yrs?))?\s*(?:(?:-|–|—|to)\s*\d+(?:\.\d+)?\s*(?:years?|yrs?)|\+?\s*(?:years?|yrs?))|\d+(?:\.\d+)?\s*(?:years?|yrs?)?\s*(?:-|–|—|to)\s*\d+(?:\.\d+)?\s*(?:years?|yrs?)|\d+(?:\.\d+)?\s*\+\s*(?:years?|yrs?)|(?:minimum|min\.?|at\s+least)\s*\d+(?:\.\d+)?\s*(?:years?|yrs?)|fresher|entry[\s-]level)\b/i;

const LEGAL_COMPANY_LINE_REGEX =
  /^([A-Z][A-Za-z0-9&.,' -]{1,50}\s+(?:Limited|Ltd\.?|Inc\.?|Corp\.?|Corporation|LLC|Pvt\.?\s*Ltd\.?|LLP))$/;

const VERIFIED_JOB_ID_TEXT_REGEX =
  /\b(?:job\s*id|req(?:uisition)?\s*id|reference\s*code)\s*:?\s*([A-Za-z0-9_-]{3,40})/i;

const ACTION_BUTTON_TEXT_REGEX =
  /\b(apply|view\s*(?:details?|job|role|more)?|more\s*details?|read\s*more)\b/i;

function fnv1aHash(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

function cleanText(raw: string | null | undefined): string {
  return (raw ?? '').replace(/\s+/g, ' ').trim();
}

function isElementVisiblyActive(doc: Document, el: Element): boolean {
  if (el.closest('[hidden], [aria-hidden="true"]')) {
    return false;
  }
  const htmlEl = el as HTMLElement;
  if (htmlEl.style) {
    if (
      htmlEl.style.display === 'none' ||
      htmlEl.style.visibility === 'hidden' ||
      htmlEl.style.opacity === '0'
    ) {
      return false;
    }
  }
  const view = doc.defaultView;
  if (view && typeof view.getComputedStyle === 'function') {
    const computed = view.getComputedStyle(el);
    if (
      computed.display === 'none' ||
      computed.visibility === 'hidden' ||
      computed.opacity === '0'
    ) {
      return false;
    }
    const bodyWidth = doc.body?.getBoundingClientRect?.().width ?? 0;
    if (bodyWidth > 0 && typeof el.getBoundingClientRect === 'function') {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        return false;
      }
    }
  }
  return true;
}

function cleanCardTitleText(
  rawText: string,
  knownCompany: string | null,
  knownLocation: string | null,
  knownExperience: string | null,
): string | null {
  let text = cleanText(rawText);
  if (!text) return null;

  if (knownExperience) {
    text = text.replace(knownExperience, '').trim();
  }
  if (knownCompany) {
    text = text.replace(knownCompany, '').trim();
  }
  if (knownLocation) {
    text = text.replace(knownLocation, '').trim();
  }
  text = text
    .replace(/\b(?:work\s+)?experience\s*(?:of|:)?\s*\d+.*$/i, '')
    .replace(/[|\-–•,:\s]+$/g, '')
    .trim();

  if (
    text.length >= 3 &&
    text.length <= 120 &&
    !ACTION_BUTTON_TEXT_REGEX.test(text) &&
    !LEGAL_COMPANY_LINE_REGEX.test(text) &&
    !EXPERIENCE_TEXT_REGEX.test(text)
  ) {
    return text;
  }
  return null;
}

function extractCleanCardTitle(
  card: Element,
  knownCompany: string | null,
  knownLocation: string | null,
  knownExperience: string | null,
): string | null {
  const candidates = Array.from(card.querySelectorAll(TITLE_CANDIDATE_SELECTOR));

  for (const el of candidates) {
    if (
      el.closest(
        `[class*="location" i], [class*="company" i], ${EXPERIENCE_METADATA_SELECTOR}, [class*="skill" i]`,
      )
    ) {
      continue;
    }

    // Clone to strip nested metadata/buttons so location/company/experience never leak into title
    const clone = el.cloneNode(true) as Element;
    for (const nested of Array.from(
      clone.querySelectorAll(
        `[class*="location" i], [class*="company" i], [class*="org" i], ${EXPERIENCE_METADATA_SELECTOR}, [class*="skill" i], [class*="badge" i], button, small`,
      ),
    )) {
      nested.remove();
    }

    const cleaned = cleanCardTitleText(
      clone.textContent ?? '',
      knownCompany,
      knownLocation,
      knownExperience,
    );
    if (cleaned) {
      return cleaned;
    }
  }

  // Fallback for SPA cards whose title is in a plain leaf div/span/p without a title class
  for (const leaf of Array.from(card.querySelectorAll('span, p, div'))) {
    if (leaf.children.length > 0) continue;
    if (
      leaf.closest(
        `button, [role="button"], [class*="location" i], [class*="company" i], ${EXPERIENCE_METADATA_SELECTOR}, [class*="skill" i], [class*="badge" i]`,
      )
    ) {
      continue;
    }
    const cleaned = cleanCardTitleText(
      leaf.textContent ?? '',
      knownCompany,
      knownLocation,
      knownExperience,
    );
    if (cleaned && cleaned.length <= 100 && !/^(skills|location|company|posted)\b/i.test(cleaned)) {
      return cleaned;
    }
  }

  return null;
}

function extractVerifiedJobId(card: Element): string | null {
  const attrId =
    card.getAttribute('data-job-id') ??
    card.getAttribute('data-req-id') ??
    card.getAttribute('data-requisition-id') ??
    card.querySelector('[data-job-id]')?.getAttribute('data-job-id') ??
    card.querySelector('[data-req-id]')?.getAttribute('data-req-id') ??
    card.querySelector('[data-requisition-id]')?.getAttribute('data-requisition-id') ??
    null;
  if (attrId && attrId.trim().length >= 2) {
    return attrId.trim();
  }
  const textMatch = cleanText(card.textContent).match(VERIFIED_JOB_ID_TEXT_REGEX);
  return textMatch?.[1] ?? null;
}

function inferPortalCompanyFromPage(doc: Document): string | null {
  const ogSiteName = cleanText(
    doc.querySelector('meta[property="og:site_name"]')?.getAttribute('content'),
  );
  if (ogSiteName && ogSiteName.length >= 2 && ogSiteName.length <= 60) {
    return ogSiteName;
  }
  const appName = cleanText(
    doc.querySelector('meta[name="application-name"]')?.getAttribute('content'),
  );
  if (appName && appName.length >= 2 && appName.length <= 60) {
    return appName;
  }
  return null;
}

function extractCardMetadata(
  container: Element | null,
  fallbackTitle: string | null,
): {
  companyHint: string | null;
  locationHint: string | null;
  experienceHint: string | null;
  skillsHint: string[];
  descriptionHint: string | null;
} {
  if (!container) {
    return {
      companyHint: null,
      locationHint: null,
      experienceHint: null,
      skillsHint: [],
      descriptionHint: null,
    };
  }

  const locEl = container.querySelector(
    '[class*="location" i], [data-location], [itemprop="jobLocation"]',
  );
  const locationHint = cleanText(locEl?.textContent) || null;

  const companyEl = container.querySelector(
    '[class*="company" i], [class*="organization" i], [class*="employer" i], [itemprop="hiringOrganization"]',
  );
  let companyHint = cleanText(companyEl?.textContent) || null;
  if (!companyHint) {
    for (const leaf of Array.from(container.querySelectorAll('span, p, div, small'))) {
      if (leaf.children.length > 0) continue;
      const t = cleanText(leaf.textContent);
      const match = t.match(LEGAL_COMPANY_LINE_REGEX);
      if (match?.[1]) {
        companyHint = match[1];
        break;
      }
    }
  }

  const containerText = cleanText(container.textContent);
  const expMatch = containerText.match(EXPERIENCE_TEXT_REGEX);
  const experienceHint = expMatch ? expMatch[0] : null;

  const skillsEl = container.querySelector('[class*="skill" i], [data-skills]');
  const skillsRaw = cleanText(skillsEl?.textContent);
  const skillsHint = skillsRaw
    ? skillsRaw
        .replace(/^skills\s*:?\s*/i, '')
        .split(/[,;|•/]/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 2 && s.length <= 40)
        .slice(0, 12)
    : [];

  const descriptionHint =
    containerText.length >= 40 && containerText !== fallbackTitle
      ? containerText.slice(0, 1200)
      : null;

  return {
    companyHint,
    locationHint,
    experienceHint,
    skillsHint,
    descriptionHint,
  };
}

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
  const rejectedByReason: Record<string, number> = {};
  const rejectionSamples: DomRejectionSample[] = [];
  const recordRejection = (reason: string, el?: Element | null, rawText?: string | null) => {
    rejectedByReason[reason] = (rejectedByReason[reason] ?? 0) + 1;
    if (el && rejectionSamples.length < 5) {
      const sanitizedPreview = cleanText(rawText ?? el.textContent)
        .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]')
        .slice(0, 120);
      rejectionSamples.push({
        reason,
        tag: el.tagName.toLowerCase(),
        classes: String(el.className || '').trim().split(/\s+/).slice(0, 4).join(' '),
        textPreview: sanitizedPreview,
      });
    }
  };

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

    const headingEl =
      anchor.querySelector(TITLE_CANDIDATE_SELECTOR) ??
      container?.querySelector(TITLE_CANDIDATE_SELECTOR);
    const anchorText = cleanText(anchor.textContent) || null;
    const headingText = cleanText(headingEl?.textContent) || null;
    const title =
      anchorText && !/^(view|apply|details|learn\s+more|read\s+more)$/i.test(anchorText)
        ? anchorText
        : headingText;

    if (title && title.length >= 3 && title.length <= 140) {
      score += 0.1;
      evidence.push('Readable anchor/heading title present');
    }

    const meta = extractCardMetadata(container, title);
    const locationHint = meta.locationHint ?? extractNearbyLocation(anchor);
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

    const verifiedJobId = extractVerifiedJobId(container ?? anchor);
    const cleanedDesc = cleanMarketingBoilerplate(meta.descriptionHint);
    const validation = validateJobCandidate({
      title: title ?? null,
      url: resolved.toString(),
      urlKind: 'job_detail',
      verifiedJobId,
      companyHint: meta.companyHint,
      locationHint,
      experienceHint: meta.experienceHint,
      skillsHint: meta.skillsHint,
      descriptionHint: cleanedDesc,
    });

    if (validation.classification === 'company_profile') {
      recordRejection('company_profile', anchor, title ?? anchor.textContent);
      continue;
    }
    if (validation.classification === 'category_or_editorial') {
      recordRejection('category_or_editorial', anchor, title ?? anchor.textContent);
      continue;
    }
    if (validation.classification === 'unverified_link') {
      recordRejection('unverified_link', anchor, title ?? anchor.textContent);
      continue;
    }

    const existing = byCanonical.get(canonicalUrl);
    if (!existing || confidence > existing.confidence) {
      byCanonical.set(canonicalUrl, {
        url: resolved.toString(),
        canonicalUrl,
        urlKind: 'job_detail',
        verifiedJobId,
        title: title ?? null,
        companyHint: meta.companyHint,
        locationHint,
        experienceHint: meta.experienceHint,
        skillsHint: meta.skillsHint,
        descriptionHint: cleanedDesc,
        confidence: Number(Math.max(0, Math.min(1, confidence + validation.confidenceBoost)).toFixed(2)),
        evidence: [...evidence, validation.reason],
      });
    }
  }

  const portalCompanyHint = inferPortalCompanyFromPage(doc);

  // Fallback / SPA Card Discovery: capture structured job cards rendered without <a href> links
  const pageCanonical = canonicalizeJobUrl(pageUrl);
  const existingAnchorTitles = new Set(
    Array.from(byCanonical.values())
      .map((c) => c.title?.toLowerCase().trim())
      .filter((t): t is string => Boolean(t)),
  );

  const cardContainers = Array.from(
    doc.querySelectorAll(
      '[class*="job-card" i], [class*="jobcard" i], [class*="job-item" i], [class*="job-listing" i], [class*="position-card" i], [class*="career-card" i], [class*="result-card" i], [class*="vacancy" i], [class*="opening" i], mat-card, .mat-mdc-card, article, [data-job-id], [data-req-id], li, [role="listitem"]',
    ),
  );

  const siblingSignatureCounts = new Map<string, number>();
  for (const el of cardContainers) {
    if (el.closest(CARD_EXCLUSION_ANCESTOR_SELECTOR)) {
      continue;
    }
    const parentSig = `${el.parentElement?.tagName ?? 'ROOT'}:${el.tagName}:${String(el.className || '').split(/\s+/).slice(0, 2).join('.')}`;
    siblingSignatureCounts.set(parentSig, (siblingSignatureCounts.get(parentSig) ?? 0) + 1);
  }

  const byCardKey = new Map<string, DomJobCandidate>();
  for (const card of cardContainers) {
    if (card.closest(CARD_EXCLUSION_ANCESTOR_SELECTOR)) {
      recordRejection('in_nav_or_footer', card);
      continue;
    }

    // Avoid matching outer wrapper containers that hold multiple nested job cards
    const nestedMatches = card.querySelectorAll(
      '[data-job-id], mat-card, article, [class*="job-card" i], [class*="jobcard" i], [class*="position-card" i], [class*="career-card" i]',
    ).length;
    if (nestedMatches > 1) {
      recordRejection('nested_wrapper', card);
      continue;
    }

    const rawMeta = extractCardMetadata(card, null);
    const title = extractCleanCardTitle(
      card,
      rawMeta.companyHint,
      rawMeta.locationHint,
      rawMeta.experienceHint,
    );
    if (!title) {
      recordRejection('missing_title', card);
      continue;
    }
    if (existingAnchorTitles.has(title.toLowerCase())) {
      recordRejection('duplicate_anchor_title', card, title);
      continue;
    }

    const meta = {
      ...rawMeta,
      companyHint: rawMeta.companyHint ?? portalCompanyHint,
    };
    const fullCardText = cleanText(card.textContent);
    if (fullCardText.length < 25) {
      recordRejection('insufficient_text', card, fullCardText);
      continue;
    }

    const evidence: string[] = [];
    let score = 0.25;
    evidence.push('Structured DOM job card title present');

    const explicitJobId = extractVerifiedJobId(card);
    if (explicitJobId) {
      score += 0.25;
      evidence.push('Explicit job identifier attribute present');
    }

    const parentSig = `${card.parentElement?.tagName ?? 'ROOT'}:${card.tagName}:${String(card.className || '').split(/\s+/).slice(0, 2).join('.')}`;
    if ((siblingSignatureCounts.get(parentSig) ?? 0) >= 2) {
      score += 0.2;
      evidence.push('Repeated job card group in DOM');
    }

    if (meta.locationHint) {
      score += 0.15;
      evidence.push('Card location metadata present');
    }

    if (meta.experienceHint) {
      score += 0.15;
      evidence.push('Card experience requirement present');
    }

    const hasActionBtn = Array.from(card.querySelectorAll('button, a, [role="button"]')).some(
      (ctrl) => ACTION_BUTTON_TEXT_REGEX.test(cleanText(ctrl.textContent)),
    );
    if (hasActionBtn || meta.skillsHint.length > 0) {
      score += 0.15;
      evidence.push('Card job skills or action control present');
    }

    const confidence = Number(Math.min(1, score).toFixed(2));
    if (confidence < 0.55) {
      recordRejection('below_card_confidence_threshold');
      continue;
    }

    // Resolve explicit data-url / data-href / routerlink / valid non-hash anchor if present inside the card
    let cardHref =
      card.getAttribute('data-url') ??
      card.getAttribute('data-href') ??
      card.getAttribute('data-job-url') ??
      card.getAttribute('routerlink') ??
      card.getAttribute('ng-reflect-router-link') ??
      card.querySelector('a[href], [data-url], [data-href], [data-job-url], [routerlink], [ng-reflect-router-link]')?.getAttribute('href') ??
      card.querySelector('[data-url]')?.getAttribute('data-url') ??
      card.querySelector('[data-href]')?.getAttribute('data-href') ??
      card.querySelector('[routerlink]')?.getAttribute('routerlink') ??
      card.querySelector('[ng-reflect-router-link]')?.getAttribute('ng-reflect-router-link') ??
      null;
    if (cardHref && (/^(#|javascript:|mailto:|tel:)/i.test(cardHref.trim()) || !cardHref.trim())) {
      cardHref = null;
    }

    let resolvedUrl = pageUrl;
    let urlKind: 'job_detail' | 'listing_page_fallback' = 'listing_page_fallback';
    if (cardHref) {
      try {
        const parsed = new URL(cardHref, pageUrl);
        if (parsed.origin === pageOrigin && canonicalizeJobUrl(parsed.toString()) !== pageCanonical) {
          resolvedUrl = parsed.toString();
          urlKind = 'job_detail';
        }
      } catch {
        resolvedUrl = pageUrl;
      }
    }

    const cleanedCardDesc = cleanMarketingBoilerplate(
      meta.descriptionHint ?? fullCardText.slice(0, 1200),
    );
    const cardValidation = validateJobCandidate({
      title,
      url: resolvedUrl,
      urlKind,
      verifiedJobId: explicitJobId,
      companyHint: meta.companyHint,
      locationHint: meta.locationHint,
      experienceHint: meta.experienceHint,
      skillsHint: meta.skillsHint,
      descriptionHint: cleanedCardDesc,
    });

    if (cardValidation.classification === 'company_profile') {
      recordRejection('company_profile', card, title);
      continue;
    }
    if (cardValidation.classification === 'category_or_editorial') {
      recordRejection('category_or_editorial', card, title);
      continue;
    }

    const slugSource = explicitJobId
      ? `${explicitJobId}|${title}`
      : `${title}|${meta.locationHint ?? ''}|${meta.experienceHint ?? ''}`;
    const cardKey = explicitJobId ?? `domcard_${fnv1aHash(slugSource)}`;

    if (!byCardKey.has(cardKey)) {
      byCardKey.set(cardKey, {
        url: resolvedUrl,
        canonicalUrl:
          urlKind === 'job_detail'
            ? canonicalizeJobUrl(resolvedUrl)
            : `${pageCanonical}#${cardKey}`,
        urlKind,
        verifiedJobId: explicitJobId,
        cardKey,
        title,
        companyHint: meta.companyHint,
        locationHint: meta.locationHint,
        experienceHint: meta.experienceHint,
        skillsHint: meta.skillsHint,
        descriptionHint: cleanedCardDesc,
        confidence: Number(Math.max(0, Math.min(1, confidence + cardValidation.confidenceBoost)).toFixed(2)),
        evidence: [...evidence, cardValidation.reason],
      });
    }
  }

  const allCandidates = [...byCanonical.values(), ...byCardKey.values()].sort(
    (a, b) => b.confidence - a.confidence,
  );
  const companyCounts = new Map<string, number>();
  for (const c of allCandidates) {
    if (c.companyHint) {
      companyCounts.set(c.companyHint, (companyCounts.get(c.companyHint) ?? 0) + 1);
    }
  }
  if (companyCounts.size === 1) {
    const consensusCompany = Array.from(companyCounts.keys())[0] ?? null;
    if (consensusCompany) {
      for (const c of allCandidates) {
        if (!c.companyHint) {
          c.companyHint = consensusCompany;
        }
      }
    }
  }
  const confident = allCandidates.filter((c) => c.confidence >= 0.5);
  const lowConfidenceCount = allCandidates.length - confident.length;
  if (lowConfidenceCount > 0) {
    rejectedByReason.below_confidence_threshold =
      (rejectedByReason.below_confidence_threshold ?? 0) + lowConfidenceCount;
  }

  const readyState = typeof doc.readyState === 'string' ? doc.readyState : 'unknown';
  const bodyText = cleanText(doc.body?.textContent);
  const hasLoadingIndicator = Array.from(doc.querySelectorAll(LOADING_INDICATOR_SELECTOR)).some(
    (el) => isElementVisiblyActive(doc, el),
  );
  const hasEmptySpaShell = Boolean(
    doc.querySelector('app-root, #root, #app, #__next') && bodyText.length < 80,
  );
  const pageAppearsLoading =
    readyState !== 'complete' ||
    (confident.length === 0 && (hasLoadingIndicator || hasEmptySpaShell));
  const pageAppearsEmpty =
    confident.length === 0 &&
    !pageAppearsLoading &&
    (bodyText.length < 120 ||
      /\b(no jobs? found|no open(?:ing)?s? found|0 jobs?|no matching (?:jobs|positions|roles)|no results found)\b/i.test(
        bodyText,
      ));
  const paginationControlCount = doc.querySelectorAll(
    'mat-paginator, [class*="paginat" i], a[rel="next"], button[aria-label*="next" i], a[aria-label*="next" i], button[class*="next" i]',
  ).length;

  return {
    pageUrl,
    canonicalPageUrl,
    pageTitle,
    jsonLdScripts,
    candidates: confident,
    lowConfidenceCount,
    blockedByWall,
    diagnostics: {
      readyState,
      pageUrl,
      snapshotTimestamp: new Date().toISOString(),
      visibleCardCandidates: cardContainers.length,
      selectorMatches: anchors.length + cardContainers.length,
      acceptedCount: confident.length,
      rejectedByReason,
      rejectionSamples,
      paginationControlCount,
      pagesActuallyInspected: 1,
      domChangesObserved: 0,
      waitCyclesMs: 0,
      pageAppearsLoading,
      pageAppearsEmpty,
    },
  };
}
