import { browser } from 'wxt/browser';
import { sendExtensionMessage } from '../../src/core/messaging/transport';
import { createErrorResult, isTrustedInternalExtensionSender } from '../../src/core/messaging/validator';
import { createOffscreenMessageHandler } from '../../src/core/offscreen/handler';
import type { OffscreenReadyAck } from '../../src/core/types/health';

const readyAt = new Date().toISOString();
const handleOffscreenMessage = createOffscreenMessageHandler(readyAt);

browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!isTrustedInternalExtensionSender(sender, browser.runtime?.id)) {
    return false;
  }

  const result = handleOffscreenMessage(message);
  if (result === undefined) {
    return false;
  }

  if (result instanceof Promise) {
    result
      .then((resolved) => {
        sendResponse(resolved);
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        sendResponse(createErrorResult('PARSE_ERROR', msg, 'offscreen'));
      });
    return true;
  }

  sendResponse(result);
  return false;
});

// Notify background service worker that the offscreen context is initialized.
void sendExtensionMessage<OffscreenReadyAck>(
  {
    type: 'OFFSCREEN_READY',
    readyAt,
  },
  {
    timeoutMs: 2000,
    targetContext: 'background',
  },
);
