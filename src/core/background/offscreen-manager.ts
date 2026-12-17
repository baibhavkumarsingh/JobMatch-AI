import { browser } from 'wxt/browser';

export const OFFSCREEN_DOCUMENT_PATH = '/offscreen.html';

export interface OffscreenEnsureResult {
  ok: boolean;
  created: boolean;
  errorMessage?: string;
}

export interface OffscreenApiDeps {
  hasExistingDocument: () => Promise<boolean>;
  createDocument: () => Promise<void>;
}

function getDefaultOffscreenDeps(): OffscreenApiDeps | null {
  if (!browser?.offscreen || !browser?.runtime) {
    return null;
  }

  const offscreenUrl = browser.runtime.getURL('/offscreen.html');

  return {
    hasExistingDocument: async () => {
      if (typeof browser.runtime.getContexts === 'function') {
        const contexts = await browser.runtime.getContexts({
          contextTypes: ['OFFSCREEN_DOCUMENT'],
          documentUrls: [offscreenUrl],
        });
        return contexts.length > 0;
      }

      const legacyOffscreen = browser.offscreen as unknown as {
        hasDocument?: () => Promise<boolean>;
      };
      if (typeof legacyOffscreen.hasDocument === 'function') {
        return legacyOffscreen.hasDocument();
      }
      return false;
    },
    createDocument: async () => {
      await browser.offscreen.createDocument({
        url: offscreenUrl,
        reasons: ['DOM_PARSER'],
        justification:
          'Prepare isolated DOM parsing context for future Phase 2/5 document extraction and run Phase 1 health checks.',
      });
    },
  };
}

let pendingCreation: Promise<OffscreenEnsureResult> | null = null;

/**
 * Ensures a single offscreen document exists, guarding against concurrent
 * duplicate creation calls.
 */
export async function ensureOffscreenDocument(
  deps: OffscreenApiDeps | null = getDefaultOffscreenDeps(),
): Promise<OffscreenEnsureResult> {
  if (!deps) {
    return {
      ok: false,
      created: false,
      errorMessage: 'chrome.offscreen API is unavailable in this browser context.',
    };
  }

  if (pendingCreation) {
    return pendingCreation;
  }

  pendingCreation = (async (): Promise<OffscreenEnsureResult> => {
    try {
      const exists = await deps.hasExistingDocument();
      if (exists) {
        return { ok: true, created: false };
      }

      await deps.createDocument();
      return { ok: true, created: true };
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        created: false,
        errorMessage,
      };
    } finally {
      pendingCreation = null;
    }
  })();

  return pendingCreation;
}
