import { describe, expect, it } from 'vitest';
import { greenhouseAdapter } from '../../src/core/crawler/adapters/greenhouse';
import { detectAtsPortal } from '../../src/core/crawler/detection/ats-detector';
import {
  checkRequiredOriginPermissions,
  requestPortalPermissions,
} from '../../src/core/crawler/permissions';
import type { FetchLike } from '../../src/core/crawler/types/adapter';

describe('Crawler Permissions & Privacy Boundaries', () => {
  it('requests only portal/API origins, reuses granted origins, and handles denial safely', async () => {
    const granted = new Set<string>(['https://boards.greenhouse.io/*']);
    const requestedCalls: string[][] = [];

    const mockPerms = {
      contains: async (origins: string[]) => origins.every((o) => granted.has(o)),
      request: async (origins: string[]) => {
        requestedCalls.push(origins);
        return false; // simulate user denial
      },
    };

    const origins = ['https://boards.greenhouse.io', 'https://boards-api.greenhouse.io'];
    const preCheck = await checkRequiredOriginPermissions(origins, mockPerms);
    expect(preCheck.allGranted).toBe(false);
    expect(preCheck.missingPatterns).toEqual(['https://boards-api.greenhouse.io/*']);

    const denied = await requestPortalPermissions(origins, mockPerms);
    expect(denied.granted).toBe(false);
    expect(denied.errorMessage).toMatch(/denied/i);
    expect(requestedCalls).toEqual([['https://boards-api.greenhouse.io/*']]);

    // Simulate user granting permission
    const grantPerms = {
      contains: async (o: string[]) => o.every((x) => granted.has(x)),
      request: async (o: string[]) => {
        o.forEach((x) => granted.add(x));
        return true;
      },
    };

    const accepted = await requestPortalPermissions(origins, grantPerms);
    expect(accepted.granted).toBe(true);
    const recheck = await checkRequiredOriginPermissions(origins, grantPerms);
    expect(recheck.allGranted).toBe(true);
  });

  it('never sends resume data, credentials, or personal headers in ATS adapter fetch requests', async () => {
    const capturedRequests: Array<{ url: string; init?: RequestInit }> = [];
    const fetchFn: FetchLike = async (input, init) => {
      capturedRequests.push({ url: String(input), init });
      return new Response(JSON.stringify({ jobs: [] }), { status: 200 });
    };

    const detection = detectAtsPortal({ url: 'https://boards.greenhouse.io/vaulttec' });
    await greenhouseAdapter.fetchPage(
      {
        detection,
        portalUrl: 'https://boards.greenhouse.io/vaulttec',
        cursor: { nextOffset: 0, pageIndex: 0, knownTotal: null },
        fetchFn,
      },
      'scan-priv',
      '2026-12-17T00:00:00.000Z',
    );

    expect(capturedRequests).toHaveLength(1);
    expect(capturedRequests[0]?.init?.credentials).toBe('omit');
    expect(capturedRequests[0]?.init?.body).toBeUndefined();
    expect(capturedRequests[0]?.url).not.toMatch(/resume|candidate|cgpa/i);
  });
});
