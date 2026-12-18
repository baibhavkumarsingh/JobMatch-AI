import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CareerScannerSection } from '../../src/components/scanner/CareerScannerSection';
import * as permissions from '../../src/core/crawler/permissions';
import * as transport from '../../src/core/messaging/transport';

describe('CareerScannerSection UI', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('detects Greenhouse portal, requests permission, starts scan, and displays honest counters', async () => {
    const now = new Date().toISOString();

    vi.spyOn(permissions, 'checkRequiredOriginPermissions').mockResolvedValue({
      allGranted: false,
      requiredPatterns: ['https://boards.greenhouse.io/*', 'https://boards-api.greenhouse.io/*'],
      missingPatterns: ['https://boards-api.greenhouse.io/*'],
    });
    const reqPermSpy = vi.spyOn(permissions, 'requestPortalPermissions').mockResolvedValue({
      granted: true,
      requestedPatterns: ['https://boards-api.greenhouse.io/*'],
    });

    vi.spyOn(transport, 'sendExtensionMessage').mockImplementation(async (msg) => {
      if (msg.type === 'GET_SCAN_STATUS') {
        return { ok: true, respondedAt: now, data: null };
      }
      if (msg.type === 'START_SCAN') {
        return {
          ok: true,
          respondedAt: now,
          data: {
            scanId: 'scan-ui-1',
            portalOrigin: 'https://boards.greenhouse.io',
            portalUrl: msg.portalUrl,
            atsDetection: {
              platform: 'greenhouse',
              confidence: 'high',
              status: 'detected',
              evidence: ['Matched Greenhouse'],
              boardToken: 'vaulttec',
              adapterAvailable: true,
              requiredOrigins: ['https://boards.greenhouse.io', 'https://boards-api.greenhouse.io'],
            },
            filters: msg.filters,
            startedAt: now,
            finishedAt: now,
            updatedAt: now,
            state: 'completed',
            statusMessage: 'Scan completed for the accessible listing source.',
            jobsDiscovered: 14,
            jobsRetained: 12,
            duplicateCount: 2,
            failedRequestCount: 0,
            sourcesAttempted: ['Greenhouse Job Board API'],
            sourcesCompleted: ['Greenhouse Job Board API'],
            robotsStatus: 'allowed',
            stopReason: null,
            completenessStatus: 'complete',
            cursorState: { nextOffset: 14, pageIndex: 1, knownTotal: 14 },
          },
        };
      }
      return {
        ok: false,
        respondedAt: now,
        error: { code: 'UNKNOWN_ERROR', message: 'Unexpected', context: 'ui' },
      };
    });

    render(<CareerScannerSection />);

    fireEvent.change(screen.getByLabelText('Career Portal URL'), {
      target: { value: 'https://boards.greenhouse.io/vaulttec' },
    });

    await waitFor(() => {
      expect(screen.getByTestId('detected-ats')).toHaveTextContent('greenhouse (detected)');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Start Scan' }));

    await waitFor(() => {
      expect(reqPermSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('scan-state')).toHaveTextContent('Completed with results');
    });

    expect(screen.getByTestId('jobs-discovered')).toHaveTextContent('14');
    expect(screen.getByTestId('jobs-retained')).toHaveTextContent('12');
    expect(screen.getByTestId('duplicates-count')).toHaveTextContent('2');
  });

  it('handles permission denial cleanly without starting scan', async () => {
    vi.spyOn(permissions, 'checkRequiredOriginPermissions').mockResolvedValue({
      allGranted: false,
      requiredPatterns: ['https://jobs.lever.co/*'],
      missingPatterns: ['https://jobs.lever.co/*'],
    });
    vi.spyOn(permissions, 'requestPortalPermissions').mockResolvedValue({
      granted: false,
      requestedPatterns: ['https://jobs.lever.co/*'],
      errorMessage: 'Permission was denied by the user.',
    });
    const sendSpy = vi.spyOn(transport, 'sendExtensionMessage').mockResolvedValue({
      ok: true,
      respondedAt: new Date().toISOString(),
      data: null,
    });

    render(<CareerScannerSection />);

    fireEvent.change(screen.getByLabelText('Career Portal URL'), {
      target: { value: 'https://jobs.lever.co/acme' },
    });

    await waitFor(() => {
      expect(screen.getByTestId('detected-ats')).toHaveTextContent('lever (detected)');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Start Scan' }));

    await waitFor(() => {
      expect(screen.getByText(/Permission was denied by the user/i)).toBeInTheDocument();
    });
    expect(sendSpy).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'START_SCAN' }),
      expect.anything(),
    );
  });

  it('supports generic career portal scanning and renders Phase 5 telemetry counters honestly', async () => {
    const now = new Date().toISOString();

    vi.spyOn(permissions, 'checkRequiredOriginPermissions').mockResolvedValue({
      allGranted: true,
      requiredPatterns: ['https://careers.company.example/*'],
      missingPatterns: [],
    });

    vi.spyOn(transport, 'sendExtensionMessage').mockImplementation(async (msg) => {
      if (msg.type === 'GET_SCAN_STATUS') {
        return { ok: true, respondedAt: now, data: null };
      }
      if (msg.type === 'START_SCAN') {
        expect(msg.allowGeneric).toBe(true);
        return {
          ok: true,
          respondedAt: now,
          data: {
            scanId: 'scan-generic-ui-1',
            portalOrigin: 'https://careers.company.example',
            portalUrl: msg.portalUrl,
            atsDetection: {
              platform: 'unknown',
              confidence: 'none',
              status: 'unsupported',
              evidence: ['Custom career portal'],
              boardToken: null,
              adapterAvailable: false,
              requiredOrigins: ['https://careers.company.example'],
            },
            filters: msg.filters,
            startedAt: now,
            finishedAt: now,
            updatedAt: now,
            lastActivityAt: now,
            state: 'incomplete',
            statusMessage: 'Generic scan partially completed: 4 extracted, 1 failed.',
            jobsDiscovered: 5,
            jobsRetained: 5,
            duplicateCount: 1,
            failedRequestCount: 1,
            discoveryMethod: 'hybrid_generic',
            listingUrlsDiscovered: 5,
            descriptionsExtracted: 4,
            incompleteDescriptions: 1,
            pagesOrSitemapsInspected: 3,
            paginationProgress: 'Page/Step 2 (numbered)',
            matchedJobsCount: 4,
            sourcesAttempted: ['Generic (hybrid_generic)'],
            sourcesCompleted: [],
            robotsStatus: 'allowed',
            stopReason: '1 detail page returned HTTP 404.',
            completenessStatus: 'partial',
            cursorState: { nextOffset: 0, pageIndex: 0, knownTotal: null },
          },
        };
      }
      return {
        ok: false,
        respondedAt: now,
        error: { code: 'UNKNOWN_ERROR', message: 'Unexpected', context: 'ui' },
      };
    });

    render(<CareerScannerSection />);

    fireEvent.change(screen.getByLabelText('Career Portal URL'), {
      target: { value: 'https://careers.company.example/jobs' },
    });

    await waitFor(() => {
      expect(screen.getByTestId('detected-ats')).toHaveTextContent('unknown (unsupported)');
      expect(screen.getByTestId('detection-confidence')).toHaveTextContent('none');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Start Scan' }));

    await waitFor(() => {
      expect(screen.getByTestId('scan-state')).toHaveTextContent('Incomplete');
    });

    expect(screen.getByTestId('listing-urls-discovered')).toHaveTextContent('5');
    expect(screen.getByTestId('descriptions-extracted')).toHaveTextContent('4');
    expect(screen.getByTestId('incomplete-descriptions')).toHaveTextContent('1');
    expect(screen.getByTestId('pages-inspected')).toHaveTextContent('3');
    expect(screen.getByTestId('discovery-method')).toHaveTextContent('hybrid_generic');
    expect(screen.getByText(/1 detail page returned HTTP 404/i)).toBeInTheDocument();
  });
});
