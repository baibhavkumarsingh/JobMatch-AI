import type { PaginationDetection } from '../types/generic';
import { detectDomAuthOrCaptchaWall, extractPageDomSnapshot } from './dom-job-discovery';

const LOAD_MORE_LABEL_REGEX = /\b(load\s*more|show\s*more|view\s*more(\s+jobs|\s+openings|\s+roles)?)\b/i;
const NEXT_LABEL_REGEX =
  /^(next|next\s+page|next\s*›|›|»|→|>|chevron_right|navigate_next|keyboard_arrow_right|arrow_forward|arrow_forward_ios)$/i;
const UNSAFE_BUTTON_REGEX =
  /\b(apply|submit|sign\s*in|log\s*in|register|subscribe|cookie|accept|decline|save|reset|clear|filter|share)\b/i;
const PAGINATION_CONTAINER_SELECTOR =
  'nav[aria-label*="pagination" i], .pagination, [class*="paginat" i], mat-paginator, [role="navigation"][aria-label*="page" i]';

function getControlLabel(el: Element): string {
  const aria = (el.getAttribute('aria-label') ?? '').replace(/\s+/g, ' ').trim();
  const title = (el.getAttribute('title') ?? '').replace(/\s+/g, ' ').trim();
  const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (aria && (NEXT_LABEL_REGEX.test(aria) || /\bnext(\s+page)?\b/i.test(aria) || LOAD_MORE_LABEL_REGEX.test(aria))) {
    return aria;
  }
  if (title && (NEXT_LABEL_REGEX.test(title) || /\bnext(\s+page)?\b/i.test(title) || LOAD_MORE_LABEL_REGEX.test(title))) {
    return title;
  }
  return text || aria || title;
}

function isNextControl(el: Element): boolean {
  const label = getControlLabel(el);
  if (NEXT_LABEL_REGEX.test(label) || /\bnext\s+page\b/i.test(label)) {
    return true;
  }
  const cls = String(el.className || '');
  if (
    el.closest(PAGINATION_CONTAINER_SELECTOR) &&
    (/\bmat-paginator-navigation-next\b/i.test(cls) || /\b(next-page|pagination-next)\b/i.test(cls))
  ) {
    return true;
  }
  return false;
}

function isControlSafeToClick(el: Element): boolean {
  if ((el as HTMLButtonElement).disabled) return false;
  if (el.getAttribute('aria-disabled') === 'true') return false;
  if (el.closest('header, form')) return false;
  if (el.closest('nav') && !el.closest(PAGINATION_CONTAINER_SELECTOR)) return false;
  const label = getControlLabel(el);
  if (!label || UNSAFE_BUTTON_REGEX.test(label)) return false;
  return true;
}

function resolveSameOriginHref(rawHref: string | null, pageUrl: string): string | null {
  if (!rawHref) return null;
  try {
    const base = new URL(pageUrl);
    const resolved = new URL(rawHref, pageUrl);
    if (resolved.origin !== base.origin || resolved.toString() === pageUrl) {
      return null;
    }
    return resolved.toString();
  } catch {
    return null;
  }
}

export function detectPaginationControl(
  doc: Document,
  pageUrl: string,
): PaginationDetection {
  // 1. <link rel="next"> or <a rel="next">
  const relNext = doc.querySelector('link[rel="next"], a[rel="next"]');
  if (relNext) {
    const nextUrl = resolveSameOriginHref(relNext.getAttribute('href'), pageUrl);
    if (nextUrl) {
      return {
        kind: 'rel_next',
        label: relNext.textContent?.trim() || 'rel=next',
        nextPageUrl: nextUrl,
        confidence: 0.95,
        evidence: ['Found explicit rel="next" pagination link.'],
      };
    }
  }

  // 2. Numbered & Next controls inside pagination containers
  const pagContainers = Array.from(doc.querySelectorAll(PAGINATION_CONTAINER_SELECTOR));
  for (const container of pagContainers) {
    const activeEl = container.querySelector('[aria-current="page"], .active, .current');
    const links = Array.from(container.querySelectorAll('a[href]'));
    if (activeEl) {
      const currentNum = Number(activeEl.textContent?.trim());
      if (Number.isInteger(currentNum)) {
        const nextNumLink = links.find(
          (a) => Number(a.textContent?.trim()) === currentNum + 1,
        );
        const nextUrl = nextNumLink
          ? resolveSameOriginHref(nextNumLink.getAttribute('href'), pageUrl)
          : null;
        if (nextUrl) {
          return {
            kind: 'numbered',
            label: `Page ${currentNum + 1}`,
            nextPageUrl: nextUrl,
            confidence: 0.9,
            evidence: [`Found numbered pagination advancing from page ${currentNum} to ${currentNum + 1}.`],
          };
        }

        const nextNumButton = Array.from(
          container.querySelectorAll('button, a[role="button"]'),
        ).find(
          (b) => Number(b.textContent?.trim()) === currentNum + 1 && isControlSafeToClick(b),
        );
        if (nextNumButton) {
          return {
            kind: 'numbered',
            label: `${currentNum + 1}`,
            nextPageUrl: null,
            confidence: 0.88,
            evidence: [`Found interactive numbered pagination button for page ${currentNum + 1}.`],
          };
        }
      }
    }

    const nextInPag = Array.from(container.querySelectorAll('a, button')).find((ctrl) =>
      isNextControl(ctrl),
    );
    if (nextInPag) {
      const label = getControlLabel(nextInPag) || 'Next';
      if (nextInPag.tagName.toLowerCase() === 'a') {
        const nextUrl = resolveSameOriginHref(nextInPag.getAttribute('href'), pageUrl);
        if (nextUrl) {
          return {
            kind: 'next_link',
            label,
            nextPageUrl: nextUrl,
            confidence: 0.85,
            evidence: ['Found Next link inside pagination navigation.'],
          };
        }
      }
      if (isControlSafeToClick(nextInPag)) {
        return {
          kind: 'next_link',
          label,
          nextPageUrl: null,
          confidence: 0.85,
          evidence: [`Found Next button "${label}" inside pagination container.`],
        };
      }
    }
  }

  // 3. Standalone Next button / link
  const clickableControls = Array.from(doc.querySelectorAll('a, button'));
  for (const ctrl of clickableControls) {
    if (isNextControl(ctrl)) {
      const label = getControlLabel(ctrl) || 'Next';
      if (ctrl.tagName.toLowerCase() === 'a') {
        const nextUrl = resolveSameOriginHref(ctrl.getAttribute('href'), pageUrl);
        if (nextUrl) {
          return {
            kind: 'next_link',
            label,
            nextPageUrl: nextUrl,
            confidence: 0.8,
            evidence: [`Found Next anchor "${label}".`],
          };
        }
      } else if (isControlSafeToClick(ctrl)) {
        return {
          kind: 'next_link',
          label,
          nextPageUrl: null,
          confidence: 0.78,
          evidence: [`Found interactive Next button "${label}".`],
        };
      }
    }
  }

  // 4. Recognizable Load More button
  for (const btn of Array.from(doc.querySelectorAll('button, a[role="button"]'))) {
    const label = getControlLabel(btn);
    if (LOAD_MORE_LABEL_REGEX.test(label) && isControlSafeToClick(btn)) {
      return {
        kind: 'load_more',
        label,
        nextPageUrl: null,
        confidence: 0.8,
        evidence: [`Found safe Load More control "${label}".`],
      };
    }
  }

  // 5. Infinite scroll heuristic (only if scrollHeight significantly exceeds viewport or data-infinite-scroll exists)
  const docEl = doc.documentElement;
  if (
    doc.querySelector('[data-infinite-scroll]') ||
    (docEl && docEl.scrollHeight > 0 && docEl.clientHeight > 0 && docEl.scrollHeight > docEl.clientHeight * 1.4)
  ) {
    return {
      kind: 'infinite_scroll',
      label: 'Scroll container',
      nextPageUrl: null,
      confidence: 0.5,
      evidence: ['Scrollable container exceeds viewport without explicit pagination controls.'],
    };
  }

  return {
    kind: 'none',
    label: null,
    nextPageUrl: null,
    confidence: 0,
    evidence: ['No pagination or Load More controls detected on current page.'],
  };
}

export interface PaginationAdvanceOutcome {
  action: 'navigate_url' | 'dom_updated' | 'no_new_results' | 'stopped_wall' | 'none';
  nextPageUrl: string | null;
  newCandidateCount: number;
  controlUsed: string | null;
  stopReason: string | null;
}

/**
 * Safely advances one step of pagination / Load More / bounded infinite scroll.
 * Never clicks unrelated buttons, stops on auth/CAPTCHA walls, and detects zero-growth plateaus.
 */
export async function advancePaginationSafely(options: {
  doc: Document;
  pageUrl: string;
  scrollFn?: (y: number) => void;
  waitFn?: (ms: number) => Promise<void>;
  waitMs?: number;
}): Promise<PaginationAdvanceOutcome> {
  const wall = detectDomAuthOrCaptchaWall(options.doc);
  if (wall) {
    return {
      action: 'stopped_wall',
      nextPageUrl: null,
      newCandidateCount: 0,
      controlUsed: null,
      stopReason: wall,
    };
  }

  const detected = detectPaginationControl(options.doc, options.pageUrl);
  if (detected.kind === 'none') {
    return {
      action: 'none',
      nextPageUrl: null,
      newCandidateCount: 0,
      controlUsed: null,
      stopReason: 'No further pagination controls detected.',
    };
  }

  if (detected.nextPageUrl) {
    return {
      action: 'navigate_url',
      nextPageUrl: detected.nextPageUrl,
      newCandidateCount: 0,
      controlUsed: detected.label,
      stopReason: null,
    };
  }

  const beforeCandidates = extractPageDomSnapshot(options.doc, options.pageUrl).candidates;
  const beforeKeys = new Set(beforeCandidates.map((c) => c.cardKey ?? c.canonicalUrl));
  const beforeSignature = beforeCandidates
    .map((c) => `${c.cardKey ?? c.canonicalUrl}:${c.title ?? ''}`)
    .join('|');
  const wait =
    options.waitFn ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  if (
    detected.kind === 'load_more' ||
    detected.kind === 'next_link' ||
    detected.kind === 'numbered'
  ) {
    const targetBtn = Array.from(
      options.doc.querySelectorAll('button, a[role="button"], a'),
    ).find((el) => {
      const label = getControlLabel(el);
      if (!isControlSafeToClick(el)) return false;
      if (label === detected.label) return true;
      if (detected.kind === 'next_link' && isNextControl(el)) return true;
      return false;
    });

    if (!targetBtn) {
      return {
        action: 'none',
        nextPageUrl: null,
        newCandidateCount: 0,
        controlUsed: null,
        stopReason: 'Pagination control is disabled or no longer available.',
      };
    }

    (targetBtn as HTMLElement).click();
  } else if (detected.kind === 'infinite_scroll') {
    const targetY = options.doc.documentElement?.scrollHeight ?? 2000;
    options.scrollFn?.(targetY);
  }

  // Wait for dynamic SPA DOM rendering in bounded intervals (or single tick if test waitFn is provided)
  if (options.waitFn) {
    await wait(options.waitMs ?? 350);
  } else {
    const maxWaitMs = options.waitMs ?? 2400;
    const stepMs = 200;
    for (let elapsed = 0; elapsed < maxWaitMs; elapsed += stepMs) {
      await wait(stepMs);
      const probe = extractPageDomSnapshot(options.doc, options.pageUrl).candidates;
      const probeSig = probe.map((c) => `${c.cardKey ?? c.canonicalUrl}:${c.title ?? ''}`).join('|');
      if (probeSig !== beforeSignature) {
        break;
      }
    }
  }

  const wallAfter = detectDomAuthOrCaptchaWall(options.doc);
  if (wallAfter) {
    return {
      action: 'stopped_wall',
      nextPageUrl: null,
      newCandidateCount: 0,
      controlUsed: detected.label,
      stopReason: wallAfter,
    };
  }

  const afterCandidates = extractPageDomSnapshot(options.doc, options.pageUrl).candidates;
  const newCount = afterCandidates.filter((c) => !beforeKeys.has(c.cardKey ?? c.canonicalUrl)).length;

  return {
    action: newCount > 0 ? 'dom_updated' : 'no_new_results',
    nextPageUrl: null,
    newCandidateCount: newCount,
    controlUsed: detected.label,
    stopReason: newCount === 0 ? 'No new job listings appeared after pagination action.' : null,
  };
}
