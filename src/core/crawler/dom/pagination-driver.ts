import type { PaginationDetection } from '../types/generic';
import { detectDomAuthOrCaptchaWall, extractPageDomSnapshot } from './dom-job-discovery';

const LOAD_MORE_LABEL_REGEX = /\b(load\s*more|show\s*more|view\s*more(\s+jobs|\s+openings|\s+roles)?)\b/i;
const NEXT_LABEL_REGEX = /^(next|next\s+page|›|»|→)$/i;
const UNSAFE_BUTTON_REGEX =
  /\b(apply|submit|sign\s*in|log\s*in|register|subscribe|cookie|accept|decline|save|reset|clear|filter|share)\b/i;

function isControlSafeToClick(el: Element): boolean {
  if ((el as HTMLButtonElement).disabled) return false;
  if (el.getAttribute('aria-disabled') === 'true') return false;
  if (el.closest('header, nav, form')) return false;
  const text = `${el.textContent ?? ''} ${el.getAttribute('aria-label') ?? ''}`
    .replace(/\s+/g, ' ')
    .trim();
  if (!text || UNSAFE_BUTTON_REGEX.test(text)) return false;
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

  // 2. Numbered pagination inside pagination container
  const pagContainers = Array.from(
    doc.querySelectorAll('nav[aria-label*="pagination" i], .pagination, [class*="pagination"]'),
  );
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
      }
    }

    const nextInPag = links.find((a) => {
      const label = (a.textContent ?? a.getAttribute('aria-label') ?? '').replace(/\s+/g, ' ').trim();
      return NEXT_LABEL_REGEX.test(label);
    });
    if (nextInPag) {
      const nextUrl = resolveSameOriginHref(nextInPag.getAttribute('href'), pageUrl);
      if (nextUrl) {
        return {
          kind: 'next_link',
          label: nextInPag.textContent?.trim() || 'Next',
          nextPageUrl: nextUrl,
          confidence: 0.85,
          evidence: ['Found Next link inside pagination navigation.'],
        };
      }
    }
  }

  // 3. Standalone Next button / link
  const clickableControls = Array.from(doc.querySelectorAll('a, button'));
  for (const ctrl of clickableControls) {
    const label = (ctrl.textContent ?? ctrl.getAttribute('aria-label') ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    if (NEXT_LABEL_REGEX.test(label)) {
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
          confidence: 0.75,
          evidence: [`Found interactive Next button "${label}".`],
        };
      }
    }
  }

  // 4. Recognizable Load More button
  for (const btn of Array.from(doc.querySelectorAll('button, a[role="button"]'))) {
    const label = (btn.textContent ?? btn.getAttribute('aria-label') ?? '')
      .replace(/\s+/g, ' ')
      .trim();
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

  const beforeUrls = new Set(
    extractPageDomSnapshot(options.doc, options.pageUrl).candidates.map((c) => c.canonicalUrl),
  );
  const wait =
    options.waitFn ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const settleMs = options.waitMs ?? 350;

  if (detected.kind === 'load_more' || detected.kind === 'next_link') {
    const targetBtn = Array.from(
      options.doc.querySelectorAll('button, a[role="button"]'),
    ).find((el) => {
      const label = (el.textContent ?? el.getAttribute('aria-label') ?? '')
        .replace(/\s+/g, ' ')
        .trim();
      return label === detected.label && isControlSafeToClick(el);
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
    await wait(settleMs);
  } else if (detected.kind === 'infinite_scroll') {
    const targetY = options.doc.documentElement?.scrollHeight ?? 2000;
    options.scrollFn?.(targetY);
    await wait(settleMs);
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
  const newCount = afterCandidates.filter((c) => !beforeUrls.has(c.canonicalUrl)).length;

  return {
    action: newCount > 0 ? 'dom_updated' : 'no_new_results',
    nextPageUrl: null,
    newCandidateCount: newCount,
    controlUsed: detected.label,
    stopReason: newCount === 0 ? 'No new job listings appeared after pagination action.' : null,
  };
}
