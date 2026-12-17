import type { AtsDetectionResult } from '../types/adapter';

export interface PortalDetectionInput {
  url: string;
  pageHints?: {
    title?: string;
    scriptSrcs?: string[];
    metaGenerator?: string;
  };
}

function safeParseUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function firstPathSegment(pathname: string): string | null {
  const segments = pathname
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
  return segments[0] ?? null;
}

function extractWorkdayMeta(parsedUrl: URL): {
  tenant: string;
  instance: string;
  site: string;
  localePrefix: string | null;
} | null {
  const hostMatch = parsedUrl.hostname
    .toLowerCase()
    .match(/^([a-z0-9-]+)\.(wd\d+)\.myworkdayjobs\.com$/);
  if (!hostMatch?.[1] || !hostMatch[2]) {
    return null;
  }

  const tenant = hostMatch[1];
  const instance = hostMatch[2];
  const segments = parsedUrl.pathname
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);

  if (segments.length === 0) {
    return null;
  }

  // Workday URLs commonly look like /en-US/ExternalSite or /ExternalSite
  const first = segments[0]!;
  const isLocale = /^[a-z]{2}(?:-[A-Z]{2})?$/.test(first);
  if (isLocale && segments[1]) {
    return { tenant, instance, site: segments[1], localePrefix: first };
  }
  if (!isLocale) {
    return { tenant, instance, site: first, localePrefix: null };
  }
  return null;
}

/**
 * Deterministic ATS detection using hostname patterns, verified board paths,
 * and structured portal hints (never relying on a single unreliable substring).
 */
export function detectAtsPortal(input: PortalDetectionInput): AtsDetectionResult {
  const parsed = safeParseUrl(input.url);
  if (!parsed) {
    return {
      platform: 'unknown',
      confidence: 'none',
      status: 'unsupported',
      evidence: ['URL is invalid or uses a non-HTTP(S) protocol.'],
      boardToken: null,
      adapterAvailable: false,
      requiredOrigins: [],
    };
  }

  const host = parsed.hostname.toLowerCase();
  const portalOrigin = parsed.origin;

  // 1. Greenhouse
  if (
    host === 'boards.greenhouse.io' ||
    host === 'job-boards.greenhouse.io' ||
    host === 'boards.eu.greenhouse.io' ||
    host === 'job-boards.eu.greenhouse.io'
  ) {
    const token = firstPathSegment(parsed.pathname);
    if (token && token !== 'embed') {
      const apiOrigin = host.includes('.eu.')
        ? 'https://boards-api.eu.greenhouse.io'
        : 'https://boards-api.greenhouse.io';
      return {
        platform: 'greenhouse',
        confidence: 'high',
        status: 'detected',
        evidence: [`Matched Greenhouse hosted board hostname (${host}) and board token "${token}".`],
        boardToken: token,
        adapterAvailable: true,
        requiredOrigins: Array.from(new Set([portalOrigin, apiOrigin])),
      };
    }

    const embedToken = parsed.searchParams.get('for');
    if (embedToken) {
      return {
        platform: 'greenhouse',
        confidence: 'high',
        status: 'detected',
        evidence: [`Matched Greenhouse embed query parameter (?for=${embedToken}).`],
        boardToken: embedToken,
        adapterAvailable: true,
        requiredOrigins: Array.from(new Set([portalOrigin, 'https://boards-api.greenhouse.io'])),
      };
    }

    return {
      platform: 'greenhouse',
      confidence: 'low',
      status: 'ambiguous',
      evidence: [`Detected Greenhouse hostname (${host}) without a board token in the URL path.`],
      boardToken: null,
      adapterAvailable: false,
      requiredOrigins: [portalOrigin],
    };
  }

  // 2. Lever
  if (host === 'jobs.lever.co' || host === 'jobs.eu.lever.co') {
    const client = firstPathSegment(parsed.pathname);
    const apiOrigin = host.includes('.eu.')
      ? 'https://api.eu.lever.co'
      : 'https://api.lever.co';
    if (client) {
      return {
        platform: 'lever',
        confidence: 'high',
        status: 'detected',
        evidence: [`Matched Lever hosted hostname (${host}) and site identifier "${client}".`],
        boardToken: client,
        adapterAvailable: true,
        requiredOrigins: Array.from(new Set([portalOrigin, apiOrigin])),
      };
    }
    return {
      platform: 'lever',
      confidence: 'low',
      status: 'ambiguous',
      evidence: [`Detected Lever hostname (${host}) without a company site slug.`],
      boardToken: null,
      adapterAvailable: false,
      requiredOrigins: [portalOrigin],
    };
  }

  // 3. SmartRecruiters
  if (host === 'careers.smartrecruiters.com' || host === 'jobs.smartrecruiters.com') {
    const companyId = firstPathSegment(parsed.pathname);
    if (companyId) {
      return {
        platform: 'smartrecruiters',
        confidence: 'high',
        status: 'detected',
        evidence: [
          `Matched SmartRecruiters hostname (${host}) and company identifier "${companyId}".`,
        ],
        boardToken: companyId,
        adapterAvailable: true,
        requiredOrigins: Array.from(new Set([portalOrigin, 'https://api.smartrecruiters.com'])),
      };
    }
    return {
      platform: 'smartrecruiters',
      confidence: 'low',
      status: 'ambiguous',
      evidence: [`Detected SmartRecruiters hostname (${host}) without a company identifier.`],
      boardToken: null,
      adapterAvailable: false,
      requiredOrigins: [portalOrigin],
    };
  }

  // 4. Ashby
  if (host === 'jobs.ashbyhq.com') {
    const orgName = firstPathSegment(parsed.pathname);
    if (orgName) {
      return {
        platform: 'ashby',
        confidence: 'high',
        status: 'detected',
        evidence: [`Matched Ashby hosted board (${host}) and organization "${orgName}".`],
        boardToken: orgName,
        adapterAvailable: true,
        requiredOrigins: Array.from(new Set([portalOrigin, 'https://api.ashbyhq.com'])),
      };
    }
    return {
      platform: 'ashby',
      confidence: 'low',
      status: 'ambiguous',
      evidence: [`Detected Ashby hostname (${host}) without an organization slug.`],
      boardToken: null,
      adapterAvailable: false,
      requiredOrigins: [portalOrigin],
    };
  }

  // 5. Workday (only verified *.myworkdayjobs.com tenants with explicit tenant/instance/site)
  if (host.endsWith('.myworkdayjobs.com')) {
    const wdMeta = extractWorkdayMeta(parsed);
    if (wdMeta) {
      return {
        platform: 'workday',
        confidence: 'high',
        status: 'detected',
        evidence: [
          `Matched Workday tenant "${wdMeta.tenant}" (${wdMeta.instance}) and site "${wdMeta.site}".`,
        ],
        boardToken: `${wdMeta.tenant}/${wdMeta.site}`,
        adapterAvailable: true,
        requiredOrigins: [portalOrigin],
        workdayMeta: {
          tenant: wdMeta.tenant,
          instance: wdMeta.instance,
          site: wdMeta.site,
        },
      };
    }

    return {
      platform: 'workday',
      confidence: 'low',
      status: 'ambiguous',
      evidence: [
        `Matched myworkdayjobs.com host (${host}), but could not verify tenant site path cleanly.`,
      ],
      boardToken: null,
      adapterAvailable: false,
      requiredOrigins: [portalOrigin],
    };
  }

  // 6. Embedded ATS script hints on custom company career domains (require exact API URL match)
  const scriptSrcs = input.pageHints?.scriptSrcs ?? [];
  for (const src of scriptSrcs) {
    const ghScript = src.match(/boards(?:-api)?\.greenhouse\.io\/(?:embed\/job_board\/js\?for=|v1\/boards\/)([a-zA-Z0-9_-]+)/i);
    if (ghScript?.[1]) {
      return {
        platform: 'greenhouse',
        confidence: 'medium',
        status: 'detected',
        evidence: [`Found embedded Greenhouse board script referencing "${ghScript[1]}".`],
        boardToken: ghScript[1],
        adapterAvailable: true,
        requiredOrigins: Array.from(new Set([portalOrigin, 'https://boards-api.greenhouse.io'])),
      };
    }

    const ashbyScript = src.match(/jobs\.ashbyhq\.com\/([a-zA-Z0-9_-]+)\/embed/i);
    if (ashbyScript?.[1]) {
      return {
        platform: 'ashby',
        confidence: 'medium',
        status: 'detected',
        evidence: [`Found embedded Ashby script referencing "${ashbyScript[1]}".`],
        boardToken: ashbyScript[1],
        adapterAvailable: true,
        requiredOrigins: Array.from(new Set([portalOrigin, 'https://api.ashbyhq.com'])),
      };
    }
  }

  return {
    platform: 'unknown',
    confidence: 'none',
    status: 'unsupported',
    evidence: [
      `Hostname "${host}" does not match a verified Greenhouse, Lever, SmartRecruiters, Ashby, or Workday board.`,
    ],
    boardToken: null,
    adapterAvailable: false,
    requiredOrigins: [portalOrigin],
  };
}
