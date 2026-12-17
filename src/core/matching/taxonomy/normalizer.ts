import { ALIAS_TO_CANONICAL } from './aliases';
import { TAXONOMY_SKILLS } from './skills';

export interface NormalizedSkillMatch {
  canonical: string;
  originalText: string;
}

function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildAliasPattern(alias: string): RegExp {
  // Handle single-letter 'c' and English verb 'go' conservatively
  if (alias === 'c') {
    return /(?:^|[,/(\s])C(?=$|[,/)\s.;:])/;
  }
  if (alias === 'go') {
    return /(?:^|[,/(\s])Go(?=$|[,/)\s.;:])/;
  }
  // Ensure 'react' does not match 'react native' (handled separately by longest-alias ordering)
  if (alias === 'react') {
    return /(?<![A-Za-z0-9_+#.])react(?!\s+native|\s*-\s*native)(?![A-Za-z0-9_+#])/i;
  }
  return new RegExp(`(?<![A-Za-z0-9_+#.])${escapeRegex(alias)}(?![A-Za-z0-9_+#])`, 'i');
}

interface CompiledAliasRule {
  canonical: string;
  alias: string;
  pattern: RegExp;
}

// Sort longest alias first so "React Native" matches before "React" and "JavaScript" before "Java".
const COMPILED_RULES: readonly CompiledAliasRule[] = (() => {
  const list: CompiledAliasRule[] = [];
  for (const entry of TAXONOMY_SKILLS) {
    for (const alias of entry.aliases) {
      list.push({
        canonical: entry.canonical,
        alias,
        pattern: buildAliasPattern(alias),
      });
    }
  }
  list.sort((a, b) => b.alias.length - a.alias.length);
  return list;
})();

/**
 * Normalizes a single skill token (e.g., "JS", "NodeJS", "Postgres") into its canonical form.
 * Returns trimmed original string if no taxonomy alias matches.
 */
export function normalizeSkillName(rawSkill: string): string {
  const cleaned = rawSkill
    .replace(/\s+/g, ' ')
    .replace(/^[\s•\-*▪]+|[\s.,;:]+$/g, '')
    .trim();

  if (!cleaned) {
    return '';
  }

  const direct = ALIAS_TO_CANONICAL.get(cleaned.toLowerCase());
  if (direct) {
    return direct;
  }

  const strippedParens = cleaned.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  const parenHit = ALIAS_TO_CANONICAL.get(strippedParens.toLowerCase());
  if (parenHit) {
    return parenHit;
  }

  return cleaned;
}

/**
 * Extracts boundary-safe canonical skills from arbitrary text without substring bugs.
 */
export function extractCanonicalSkillsFromText(text: string): NormalizedSkillMatch[] {
  if (!text.trim()) {
    return [];
  }

  const found = new Map<string, NormalizedSkillMatch>();
  // Mask matched spans on a working copy so e.g. "React Native" doesn't also trigger "React",
  // and "JavaScript" never triggers "Java".
  let workingText = text;

  for (const rule of COMPILED_RULES) {
    const match = workingText.match(rule.pattern);
    if (match && match.index !== undefined) {
      if (!found.has(rule.canonical)) {
        found.set(rule.canonical, {
          canonical: rule.canonical,
          originalText: match[0].trim(),
        });
      }
      const start = match.index;
      const len = match[0].length;
      workingText =
        workingText.slice(0, start) + ' '.repeat(len) + workingText.slice(start + len);
    }
  }

  return Array.from(found.values());
}
