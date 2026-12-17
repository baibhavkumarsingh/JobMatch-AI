import { describe, expect, it } from 'vitest';
import { createBackgroundMessageRouter } from '../../src/core/background/router';
import {
  createRequestId,
  isExtensionMessage,
  isTrustedInternalExtensionSender,
  isTrustedNonTabExtensionSender,
  MAX_OFFSCREEN_DOCUMENT_PAYLOAD_CHARS,
  MAX_RESUME_MESSAGE_BYTES,
} from '../../src/core/messaging/validator';
import { createOffscreenMessageHandler } from '../../src/core/offscreen/handler';

describe('Phase 8.1 Runtime Message Security & Trust Boundary Verification', () => {
  const ownExtId = 'blkmdjmgnffopjongbdecclkmacndeep';
  const foreignExtId = 'zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz';

  describe('Sender trust model validation', () => {
    it('rejects ordinary web-page senders, foreign extensions, and origin-spoofed senders', () => {
      const webpageSender = {
        url: 'https://careers.evil.example/apply',
        origin: 'https://careers.evil.example',
      };
      const foreignSender = {
        id: foreignExtId,
        url: `chrome-extension://${foreignExtId}/popup.html`,
        origin: `chrome-extension://${foreignExtId}`,
      };
      const originSpoofedSender = {
        id: ownExtId,
        url: `chrome-extension://${ownExtId}/sidepanel.html`,
        origin: 'https://evil.example',
      };

      expect(isTrustedInternalExtensionSender(webpageSender, ownExtId)).toBe(false);
      expect(isTrustedInternalExtensionSender(foreignSender, ownExtId)).toBe(false);
      expect(isTrustedInternalExtensionSender(originSpoofedSender, ownExtId)).toBe(false);

      expect(isTrustedNonTabExtensionSender(webpageSender, ownExtId)).toBe(false);
      expect(isTrustedNonTabExtensionSender(foreignSender, ownExtId)).toBe(false);
      expect(isTrustedNonTabExtensionSender(originSpoofedSender, ownExtId)).toBe(false);
    });

    it('rejects injected content-script senders in http(s) career portal tabs', () => {
      const contentScriptSender = {
        id: ownExtId,
        tab: { id: 42, url: 'https://boards.greenhouse.io/vaulttec' },
        url: 'https://boards.greenhouse.io/vaulttec',
        origin: 'https://boards.greenhouse.io',
      };

      expect(isTrustedInternalExtensionSender(contentScriptSender, ownExtId)).toBe(false);
      expect(isTrustedNonTabExtensionSender(contentScriptSender, ownExtId)).toBe(false);
    });

    it('distinguishes internal extension tabs (Wide View) from non-tab contexts', () => {
      const wideViewTabSender = {
        id: ownExtId,
        tab: { id: 7, url: `chrome-extension://${ownExtId}/sidepanel.html` },
        url: `chrome-extension://${ownExtId}/sidepanel.html`,
        origin: `chrome-extension://${ownExtId}`,
      };
      const sidePanelDrawerSender = {
        id: ownExtId,
        url: `chrome-extension://${ownExtId}/sidepanel.html`,
        origin: `chrome-extension://${ownExtId}`,
      };
      const serviceWorkerSender = {
        id: ownExtId,
      };

      // Wide View tab can message background/offscreen, but cannot drive content script or spoof OFFSCREEN_READY.
      expect(isTrustedInternalExtensionSender(wideViewTabSender, ownExtId)).toBe(true);
      expect(isTrustedNonTabExtensionSender(wideViewTabSender, ownExtId)).toBe(false);

      // Non-tab internal extension contexts pass both guards.
      expect(isTrustedInternalExtensionSender(sidePanelDrawerSender, ownExtId)).toBe(true);
      expect(isTrustedNonTabExtensionSender(sidePanelDrawerSender, ownExtId)).toBe(true);
      expect(isTrustedInternalExtensionSender(serviceWorkerSender, ownExtId)).toBe(true);
      expect(isTrustedNonTabExtensionSender(serviceWorkerSender, ownExtId)).toBe(true);
    });
  });

  describe('Malformed & oversized payload rejection across validators, router, and offscreen', () => {
    it('rejects oversized HTML, XML, resume size, and invalid URL/tabId payloads', () => {
      const hugeText = 'x'.repeat(MAX_OFFSCREEN_DOCUMENT_PAYLOAD_CHARS + 1);
      const now = new Date().toISOString();

      expect(
        isExtensionMessage({
          type: 'PARSE_SITEMAP_XML',
          requestId: createRequestId(),
          sentAt: now,
          xmlText: hugeText,
          portalOrigin: 'https://example.com',
        }),
      ).toBe(false);

      expect(
        isExtensionMessage({
          type: 'EXTRACT_JOB_DETAIL_HTML',
          requestId: createRequestId(),
          sentAt: now,
          rawHtml: hugeText,
          targetUrl: 'https://example.com/jobs/1',
          fallbackTitle: null,
          fallbackCompany: null,
        }),
      ).toBe(false);

      expect(
        isExtensionMessage({
          type: 'PARSE_LISTING_HTML',
          requestId: createRequestId(),
          sentAt: now,
          rawHtml: hugeText,
          pageUrl: 'https://example.com/jobs',
        }),
      ).toBe(false);

      expect(
        isExtensionMessage({
          type: 'PARSE_RESUME',
          requestId: createRequestId(),
          sentAt: now,
          stagingId: 'stg-1',
          fileName: 'resume.pdf',
          fileType: 'pdf',
          mimeType: 'application/pdf',
          fileSizeBytes: MAX_RESUME_MESSAGE_BYTES + 1,
        }),
      ).toBe(false);

      expect(
        isExtensionMessage({
          type: 'START_SCAN',
          requestId: createRequestId(),
          sentAt: now,
          portalUrl: `https://example.com/${'a'.repeat(3000)}`,
          filters: { country: 'Worldwide', employmentTypes: ['full-time'], scopeMode: 'current_filters' },
          hasPermission: true,
        }),
      ).toBe(false);

      expect(
        isExtensionMessage({
          type: 'START_SCAN',
          requestId: createRequestId(),
          sentAt: now,
          portalUrl: 'https://example.com/jobs',
          filters: { country: 'Worldwide', employmentTypes: ['full-time'], scopeMode: 'current_filters' },
          hasPermission: true,
          tabId: -5,
        }),
      ).toBe(false);
    });

    it('returns structured INVALID_MESSAGE errors instead of executing malformed/oversized payloads', async () => {
      const router = createBackgroundMessageRouter({ browserTarget: 'chrome' });
      const offscreenHandler = createOffscreenMessageHandler('2026-12-17T00:00:00.000Z');

      const bgRes = await router({
        type: 'START_SCAN',
        requestId: createRequestId(),
        sentAt: new Date().toISOString(),
        portalUrl: 'https://example.com/jobs',
        filters: 'not-an-object',
        hasPermission: true,
      });
      expect(bgRes?.ok).toBe(false);
      if (bgRes && !bgRes.ok) {
        expect(bgRes.error.code).toBe('INVALID_MESSAGE');
      }

      const offscreenRes = await offscreenHandler({
        type: 'EXTRACT_JOB_DETAIL_HTML',
        requestId: createRequestId(),
        sentAt: new Date().toISOString(),
        rawHtml: 'a'.repeat(MAX_OFFSCREEN_DOCUMENT_PAYLOAD_CHARS + 10),
        targetUrl: 'https://example.com/jobs/1',
        fallbackTitle: null,
        fallbackCompany: null,
      });
      expect(offscreenRes?.ok).toBe(false);
      if (offscreenRes && !offscreenRes.ok) {
        expect(offscreenRes.error.code).toBe('INVALID_MESSAGE');
      }
    });

    it('maintains strict message-type isolation between background and offscreen routers', async () => {
      const router = createBackgroundMessageRouter({ browserTarget: 'chrome' });
      const offscreenHandler = createOffscreenMessageHandler('2026-12-17T00:00:00.000Z');
      const now = new Date().toISOString();

      // Background must never intercept offscreen or content-script messages.
      expect(
        await router({
          type: 'PARSE_SITEMAP_XML',
          requestId: createRequestId(),
          sentAt: now,
          xmlText: '<urlset></urlset>',
          portalOrigin: 'https://example.com',
        }),
      ).toBeUndefined();

      expect(
        await router({
          type: 'EXTRACT_PAGE_LISTINGS',
          requestId: createRequestId(),
          sentAt: now,
        }),
      ).toBeUndefined();

      // Offscreen must never intercept background or content-script messages.
      expect(
        offscreenHandler({
          type: 'START_SCAN',
          requestId: createRequestId(),
          sentAt: now,
          portalUrl: 'https://example.com/jobs',
          filters: {
            country: 'Worldwide',
            employmentTypes: ['full-time'],
            scopeMode: 'current_filters',
          },
          hasPermission: true,
        }),
      ).toBeUndefined();
    });
  });
});
