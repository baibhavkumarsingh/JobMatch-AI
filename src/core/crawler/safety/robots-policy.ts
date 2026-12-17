import type { FetchLike } from '../types/adapter';

export interface RobotsPolicyResult {
  status: 'allowed' | 'disallowed' | 'unavailable';
  crawlDelayMs: number | null;
  matchedRule: string | null;
  note: string;
}

export function parseRobotsTxtForPath(
  robotsContent: string,
  targetPath: string,
): RobotsPolicyResult {
  const lines = robotsContent.split(/\r?\n/);
  let inWildcardAgent = false;
  let crawlDelayMs: number | null = null;
  const disallowRules: string[] = [];
  const allowRules: string[] = [];

  for (const rawLine of lines) {
    const noComment = rawLine.split('#')[0]?.trim() ?? '';
    if (!noComment) continue;

    const colonIdx = noComment.indexOf(':');
    if (colonIdx === -1) continue;

    const directive = noComment.slice(0, colonIdx).trim().toLowerCase();
    const value = noComment.slice(colonIdx + 1).trim();

    if (directive === 'user-agent') {
      inWildcardAgent = value === '*';
      continue;
    }

    if (!inWildcardAgent) continue;

    if (directive === 'disallow' && value) {
      disallowRules.push(value);
    } else if (directive === 'allow' && value) {
      allowRules.push(value);
    } else if (directive === 'crawl-delay') {
      const sec = Number(value);
      if (Number.isFinite(sec) && sec > 0) {
        crawlDelayMs = Math.round(sec * 1000);
      }
    }
  }

  // Longest matching Allow vs Disallow wins
  const matchingDisallows = disallowRules.filter((rule) => targetPath.startsWith(rule));
  const matchingAllows = allowRules.filter((rule) => targetPath.startsWith(rule));

  const longestDisallow = matchingDisallows.sort((a, b) => b.length - a.length)[0] ?? '';
  const longestAllow = matchingAllows.sort((a, b) => b.length - a.length)[0] ?? '';

  if (longestDisallow && longestDisallow.length > longestAllow.length) {
    return {
      status: 'disallowed',
      crawlDelayMs,
      matchedRule: longestDisallow,
      note: `robots.txt disallows "${longestDisallow}" for User-agent: *.`,
    };
  }

  return {
    status: 'allowed',
    crawlDelayMs,
    matchedRule: null,
    note: 'No matching Disallow rule found in robots.txt (still subject to site terms and rate limits).',
  };
}

export async function checkRobotsPolicy(
  origin: string,
  targetPath: string,
  fetchFn: FetchLike,
): Promise<RobotsPolicyResult> {
  try {
    const robotsUrl = `${origin.replace(/\/$/, '')}/robots.txt`;
    const res = await fetchFn(robotsUrl, { credentials: 'omit' });
    if (!res.ok) {
      return {
        status: 'unavailable',
        crawlDelayMs: null,
        matchedRule: null,
        note: `robots.txt returned HTTP ${res.status}; proceeding conservatively.`,
      };
    }
    const text = await res.text();
    return parseRobotsTxtForPath(text, targetPath);
  } catch {
    return {
      status: 'unavailable',
      crawlDelayMs: null,
      matchedRule: null,
      note: 'robots.txt could not be retrieved; proceeding conservatively.',
    };
  }
}
