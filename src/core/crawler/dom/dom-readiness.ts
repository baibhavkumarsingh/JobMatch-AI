import { extractPageDomSnapshot, type DomPageSnapshot } from './dom-job-discovery';
import { detectPaginationControl } from './pagination-driver';
import type { PaginationDetection } from '../types/generic';

export interface DomReadinessOptions {
  maxWaitMs?: number;
  pollIntervalMs?: number;
  signal?: AbortSignal;
  extractFn?: (doc: Document, pageUrl: string) => DomPageSnapshot;
  detectPaginationFn?: (doc: Document, pageUrl: string) => PaginationDetection;
}

export interface DomReadinessResult {
  snapshot: DomPageSnapshot;
  pagination: PaginationDetection;
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getDomFingerprint(doc: Document, snapshot: DomPageSnapshot): string {
  const textLen = (doc.body?.textContent ?? '').trim().length;
  const visibleCards = snapshot.diagnostics?.visibleCardCandidates ?? 0;
  return `${snapshot.candidates.length}|${snapshot.jsonLdScripts.length}|${visibleCards}|${textLen}`;
}

/**
 * Waits in bounded intervals for SPA/Angular/React career portals to finish
 * rendering job cards or JSON-LD before returning the DOM snapshot.
 */
export async function extractSnapshotWithReadinessWait(
  doc: Document,
  pageUrl: string,
  options?: DomReadinessOptions,
): Promise<DomReadinessResult> {
  const maxWaitMs = Math.max(0, options?.maxWaitMs ?? 4500);
  const pollIntervalMs = Math.max(25, options?.pollIntervalMs ?? 250);
  const extractFn = options?.extractFn ?? extractPageDomSnapshot;
  const detectPaginationFn = options?.detectPaginationFn ?? detectPaginationControl;

  let snapshot = extractFn(doc, pageUrl);
  let pagination = detectPaginationFn(doc, pageUrl);
  let lastFingerprint = getDomFingerprint(doc, snapshot);
  let domChangesObserved = 0;
  let elapsedMs = 0;

  const shouldWait = (): boolean => {
    if (options?.signal?.aborted) return false;
    if (snapshot.blockedByWall) return false;
    if (snapshot.candidates.length > 0 || snapshot.jsonLdScripts.length > 0) return false;
    return Boolean(
      snapshot.diagnostics?.pageAppearsLoading ||
        snapshot.diagnostics?.readyState !== 'complete',
    );
  };

  while (elapsedMs < maxWaitMs && shouldWait()) {
    const stepMs = Math.min(pollIntervalMs, maxWaitMs - elapsedMs);
    await sleepMs(stepMs);
    elapsedMs += stepMs;
    if (options?.signal?.aborted) {
      break;
    }

    snapshot = extractFn(doc, pageUrl);
    pagination = detectPaginationFn(doc, pageUrl);
    const nextFingerprint = getDomFingerprint(doc, snapshot);
    if (nextFingerprint !== lastFingerprint) {
      domChangesObserved++;
      lastFingerprint = nextFingerprint;
    }
  }

  if (snapshot.diagnostics) {
    snapshot.diagnostics = {
      ...snapshot.diagnostics,
      waitCyclesMs: elapsedMs,
      domChangesObserved,
      paginationControlCount: Math.max(
        snapshot.diagnostics.paginationControlCount,
        pagination.kind !== 'none' ? 1 : 0,
      ),
    };
  }

  return { snapshot, pagination };
}
