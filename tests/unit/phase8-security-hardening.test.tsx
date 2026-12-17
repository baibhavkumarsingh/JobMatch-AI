import { fireEvent, render, screen } from '@testing-library/react';
import { IDBKeyRange, indexedDB } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '../../src/components/common/ErrorBoundary';
import {
  canonicalizeJobUrl,
  normalizeDiscoveredJob,
  stripHtmlToPlainText,
} from '../../src/core/crawler/normalization/normalize-job';
import { isTrustedInternalExtensionSender } from '../../src/core/messaging/validator';
import { validateResumeFileSelection } from '../../src/core/resume/file-validator';
import {
  sanitizeDisplayFileName,
  sanitizeExternalHttpUrl,
} from '../../src/core/utils/url-safety';
import { JobMatchDatabase } from '../../src/storage/database';
import { purgeExpiredStagedUploads } from '../../src/storage/resume-repository';

describe('Phase 8 Security, Privacy, Staging Cleanup & Resilience Hardening', () => {
  describe('Internal runtime sender access control', () => {
    const extId = 'abcdefghijklmnopqrstuvwxyzabcdef';

    it('rejects missing sender, web content-script senders, and foreign extension IDs', () => {
      expect(isTrustedInternalExtensionSender(undefined, extId)).toBe(false);
      expect(
        isTrustedInternalExtensionSender(
          {
            id: extId,
            tab: { id: 12 },
            url: 'https://boards.greenhouse.io/acme',
            origin: 'https://boards.greenhouse.io',
          },
          extId,
        ),
      ).toBe(false);
      expect(isTrustedInternalExtensionSender({ id: extId, tab: { id: 12 } }, extId)).toBe(false);
      expect(
        isTrustedInternalExtensionSender({ id: 'malicious-other-extension-id' }, extId),
      ).toBe(false);
      expect(isTrustedInternalExtensionSender({ id: extId }, undefined)).toBe(false);
    });

    it('accepts trusted internal extension workers, sidepanel drawers, and extension tabs', () => {
      expect(isTrustedInternalExtensionSender({ id: extId }, extId)).toBe(true);
      expect(isTrustedInternalExtensionSender({ id: extId, tab: undefined }, extId)).toBe(true);
      expect(
        isTrustedInternalExtensionSender(
          {
            id: extId,
            tab: { id: 3 },
            url: `chrome-extension://${extId}/sidepanel.html`,
            origin: `chrome-extension://${extId}`,
          },
          extId,
        ),
      ).toBe(true);
    });
  });

  describe('URL protocol sanitization and XSS prevention', () => {
    const unsafeUrls = [
      'javascript:alert(document.cookie)',
      '  JaVaScRiPt:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox("xss")',
      'file:///C:/Users/secret/resume.pdf',
      'not a valid url at all',
    ];

    it('rejects dangerous and non-HTTP(S) schemes across helpers and job normalization', () => {
      for (const badUrl of unsafeUrls) {
        expect(sanitizeExternalHttpUrl(badUrl)).toBeNull();
        expect(canonicalizeJobUrl(badUrl)).toBe('');

        const normalized = normalizeDiscoveredJob({
          scanId: 'scan-sec-1',
          companyName: 'Acme Corp',
          title: 'Software Engineer',
          originalUrl: badUrl,
          location: 'Remote',
          department: 'Engineering',
          descriptionHtmlOrText: '<p>Build reliable backend services.</p>',
          publishedAt: null,
          sourceAts: 'generic',
          sourceRecordId: 'job-xss-1',
          sourceMetadata: {},
          nowIso: '2026-12-17T10:00:00.000Z',
        });

        expect(normalized.originalUrl).toBe('');
        expect(normalized.canonicalUrl).toBe('');
      }
    });

    it('preserves valid HTTP/HTTPS external URLs including relative resolution against baseUrl', () => {
      expect(sanitizeExternalHttpUrl('https://careers.example.com/jobs/123?utm_source=x')).toBe(
        'https://careers.example.com/jobs/123?utm_source=x',
      );
      expect(sanitizeExternalHttpUrl('/careers/role-42', 'https://example.com/jobs')).toBe(
        'https://example.com/careers/role-42',
      );
      expect(
        canonicalizeJobUrl('https://careers.example.com/jobs/123/?utm_source=feed&ref=home#top'),
      ).toBe('https://careers.example.com/jobs/123');
    });
  });

  describe('Filename sanitization and bounded HTML extraction', () => {
    it('strips Windows/POSIX traversal paths and control characters from resume filenames', () => {
      expect(sanitizeDisplayFileName('..\\..\\secret\\my\u0000_resume.pdf')).toBe(
        'my_resume.pdf',
      );
      expect(sanitizeDisplayFileName('/etc/passwd/candidate\r\ncv.docx')).toBe('candidatecv.docx');

      const validated = validateResumeFileSelection({
        name: '..\\..\\Windows\\Temp\\alice\u0007_resume.pdf',
        type: 'application/pdf',
        size: 1024,
      });

      expect(validated.ok).toBe(true);
      if (validated.ok) {
        expect(validated.meta.fileName).toBe('alice_resume.pdf');
      }
    });

    it('bounds oversized HTML input cleanly without hanging or leaking script tags', () => {
      const oversizedHtml =
        '<script>window.evil=1;</script><p>Valid requirement: TypeScript</p>' +
        '<div>filler</div>'.repeat(40_000);
      expect(oversizedHtml.length).toBeGreaterThan(500_000);

      const plain = stripHtmlToPlainText(oversizedHtml);
      expect(plain).not.toBeNull();
      expect(plain).toContain('Valid requirement: TypeScript');
      expect(plain).not.toContain('window.evil');
      expect((plain ?? '').length).toBeLessThanOrEqual(500_000);
    });
  });

  describe('Transient staged upload cleanup', () => {
    it('purges expired staging uploads while preserving fresh staging records', async () => {
      const db = new JobMatchDatabase({ indexedDB, IDBKeyRange }, `test-purge-${Date.now()}`);
      await db.open();

      const expiredIso = new Date(Date.now() - 30 * 60 * 1000).toISOString();
      const freshIso = new Date(Date.now() - 60 * 1000).toISOString();

      await db.stagingUploads.bulkPut([
        {
          id: 'stale-upload-1',
          fileName: 'old.pdf',
          fileType: 'pdf',
          mimeType: 'application/pdf',
          fileSizeBytes: 8,
          buffer: new ArrayBuffer(8),
          createdAt: expiredIso,
        },
        {
          id: 'fresh-upload-2',
          fileName: 'new.pdf',
          fileType: 'pdf',
          mimeType: 'application/pdf',
          fileSizeBytes: 8,
          buffer: new ArrayBuffer(8),
          createdAt: freshIso,
        },
      ]);

      const purgedCount = await purgeExpiredStagedUploads(15 * 60 * 1000, db);
      expect(purgedCount).toBe(1);
      expect(await db.stagingUploads.get('stale-upload-1')).toBeUndefined();
      expect(await db.stagingUploads.get('fresh-upload-2')).toBeDefined();

      db.close();
    });
  });

  describe('Side Panel ErrorBoundary recovery', () => {
    it('catches child render exceptions safely and recovers when clicked', () => {
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      let shouldThrow = true;

      function UnstablePanel() {
        if (shouldThrow) {
          throw new Error('Simulated UI fault');
        }
        return <div data-testid="recovered-child">Workspace Restored</div>;
      }

      try {
        render(
          <ErrorBoundary
            onReset={() => {
              shouldThrow = false;
            }}
          >
            <UnstablePanel />
          </ErrorBoundary>,
        );

        const alertBox = screen.getByTestId('ui-error-boundary');
        expect(alertBox.getAttribute('role')).toBe('alert');
        expect(alertBox.textContent).toContain('Simulated UI fault');

        fireEvent.click(screen.getByRole('button', { name: 'Recover Workspace' }));
        expect(screen.getByTestId('recovered-child').textContent).toBe('Workspace Restored');
      } finally {
        consoleErrorSpy.mockRestore();
      }
    });
  });
});
