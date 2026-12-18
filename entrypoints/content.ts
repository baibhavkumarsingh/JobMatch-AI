import { browser } from 'wxt/browser';
import { extractPageDomSnapshot } from '../src/core/crawler/dom/dom-job-discovery';
import { extractSnapshotWithReadinessWait } from '../src/core/crawler/dom/dom-readiness';
import {
  advancePaginationSafely,
  detectPaginationControl,
} from '../src/core/crawler/dom/pagination-driver';
import {
  createErrorResult,
  createSuccessResult,
  isExtensionMessage,
  isTrustedNonTabExtensionSender,
} from '../src/core/messaging/validator';

export default defineContentScript({
  registration: 'runtime',
  world: 'ISOLATED',
  noScriptStartedPostMessage: true,

  main() {
    const g = globalThis as unknown as { __jobmatchContentReady?: boolean };
    if (g.__jobmatchContentReady) {
      return;
    }
    g.__jobmatchContentReady = true;

    browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
      // Only non-tab internal extension contexts (Background SW / Side Panel drawer) may drive DOM extraction.
      if (!isTrustedNonTabExtensionSender(sender, browser.runtime?.id)) {
        return false;
      }
      if (!isExtensionMessage(message)) {
        return false;
      }

      if (message.type === 'EXTRACT_PAGE_LISTINGS') {
        (async () => {
          const { snapshot, pagination } = await extractSnapshotWithReadinessWait(
            document,
            window.location.href,
            { maxWaitMs: 4500, pollIntervalMs: 250 },
          );
          sendResponse(createSuccessResult({ snapshot, pagination }));
        })().catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          sendResponse(createErrorResult('PARSE_ERROR', msg, 'ui'));
        });
        return true;
      }

      if (message.type === 'ADVANCE_PORTAL_PAGINATION') {
        (async () => {
          const outcome = await advancePaginationSafely({
            doc: document,
            pageUrl: window.location.href,
            scrollFn: (y) => window.scrollTo({ top: y, behavior: 'auto' }),
          });
          const snapshot = extractPageDomSnapshot(document, window.location.href);
          const pagination = detectPaginationControl(document, window.location.href);
          sendResponse(createSuccessResult({ outcome, snapshot, pagination }));
        })().catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          sendResponse(createErrorResult('SCAN_ERROR', msg, 'ui'));
        });
        return true;
      }

      return false;
    });
  },
});
