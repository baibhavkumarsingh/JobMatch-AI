import { browser } from 'wxt/browser';
import {
  JOBMATCH_CRAWL_ALARM_NAME,
  reconcileCrawlStateOnWakeup,
} from '../src/core/background/crawl-alarm-coordinator';
import { createBackgroundMessageRouter } from '../src/core/background/router';
import {
  CONTENT_SCRIPT_MESSAGE_TYPES,
  isExtensionMessage,
  isRecord,
  isTrustedInternalExtensionSender,
  isTrustedNonTabExtensionSender,
  OFFSCREEN_MESSAGE_TYPES,
} from '../src/core/messaging/validator';
import { patchLifecycleState } from '../src/storage/extension-state';
import { purgeExpiredStagedUploads } from '../src/storage/resume-repository';
import { recoverInterruptedScans } from '../src/storage/scan-repository';

export default defineBackground(() => {
  const browserTarget = import.meta.env.BROWSER ?? 'chrome';
  const router = createBackgroundMessageRouter({ browserTarget });

  const configureSidePanelBehavior = async (): Promise<void> => {
    try {
      if (browser.sidePanel?.setPanelBehavior) {
        await browser.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
      }
    } catch (err) {
      console.warn('[JobMatch AI] Failed to set sidePanel behavior:', err);
    }
  };

  const recordStartup = async (): Promise<void> => {
    try {
      await patchLifecycleState({ lastStartupAt: new Date().toISOString() });
      await recoverInterruptedScans();
      await reconcileCrawlStateOnWakeup();
      await purgeExpiredStagedUploads();
    } catch (err) {
      console.warn('[JobMatch AI] Failed to persist startup / recover scans:', err);
    }
  };

  if (browser.alarms?.onAlarm) {
    browser.alarms.onAlarm.addListener((alarm) => {
      if (alarm?.name === JOBMATCH_CRAWL_ALARM_NAME) {
        void reconcileCrawlStateOnWakeup().catch((err: unknown) => {
          console.warn('[JobMatch AI] Alarm wakeup reconciliation failed:', err);
        });
      }
    });
  }

  browser.runtime.onInstalled.addListener(() => {
    void configureSidePanelBehavior();
    void recordStartup();
  });

  browser.runtime.onStartup.addListener(() => {
    void configureSidePanelBehavior();
    void recordStartup();
  });

  // Ensure panel behavior is configured even if service worker wakes mid-session.
  void configureSidePanelBehavior();

  if (browser.action?.onClicked) {
    browser.action.onClicked.addListener((tab) => {
      if (tab.windowId !== undefined && browser.sidePanel?.open) {
        void browser.sidePanel.open({ windowId: tab.windowId }).catch((err: unknown) => {
          console.warn('[JobMatch AI] Failed to open side panel on action click:', err);
        });
      }
    });
  }

  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    // Reject untrusted external senders and web content scripts attempting privileged background operations.
    if (!isTrustedInternalExtensionSender(sender, browser.runtime?.id)) {
      return false;
    }

    // Do not intercept messages addressed to the offscreen document or content script (even if malformed).
    if (
      isRecord(message) &&
      typeof message.type === 'string' &&
      (OFFSCREEN_MESSAGE_TYPES.has(message.type) || CONTENT_SCRIPT_MESSAGE_TYPES.has(message.type))
    ) {
      return false;
    }

    // OFFSCREEN_READY is only accepted from a non-tab internal context (Offscreen Document).
    if (
      isRecord(message) &&
      message.type === 'OFFSCREEN_READY' &&
      !isTrustedNonTabExtensionSender(sender, browser.runtime?.id)
    ) {
      return false;
    }

    if (!isExtensionMessage(message)) {
      void router(message).then((result) => {
        if (result !== undefined) {
          sendResponse(result);
        }
      });
      return true;
    }

    (async () => {
      const result = await router(message);
      if (result !== undefined) {
        sendResponse(result);
      }
    })().catch((err: unknown) => {
      console.error('[JobMatch AI] Unhandled background router error:', err);
    });

    return true;
  });
});
