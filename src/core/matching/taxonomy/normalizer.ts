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

const TECHNICAL_CONTEXT_REGEX =
  /\b(experience\s+(?:with|in)|proficient\s+(?:with|in)|familiar(?:ity)?\s+with|knowledge\s+of|using|built\s+with|develop(?:ing|ed)?\s+(?:with|using|in)|stack|skills?|frameworks?|libraries|library|frontend|front-end|backend|back-end|full[\s-]?stack|web\s+app(?:lication)?s?|javascript|typescript|js|ts|node(?:\.js|js)?|react(?:\.js|js)?|express(?:\.js|js)?|redux|next(?:\.js)?|angular|vue(?:\.js)?|python|django|flask|fastapi|java|spring|sql|postgres(?:ql)?|mongodb|html|css|api|apis|rest(?:ful)?|graphql|server|middleware|docker|kubernetes|aws|gcp|azure|software|developer|engineer|programming)\b/i;

const AMBIGUOUS_ENGLISH_ALIASES = new Set(['react', 'express', 'rest', 'node', 'rust', 'c', 'go']);

function hasTechnicalContext(
  fullText: string,
  start: number,
  end: number,
  alias: string,
  matchedText: string,
): boolean {
  if (!AMBIGUOUS_ENGLISH_ALIASES.has(alias)) {
    return true;
  }

  const trimmed = matchedText.trim();
  const before = fullText.slice(Math.max(0, start - 65), start);
  const after = fullText.slice(end, Math.min(fullText.length, end + 65));
  const windowText = `${before} ${trimmed} ${after}`;

  if (alias === 'c') {
    return trimmed === 'C';
  }

  if (alias === 'go') {
    if (trimmed !== 'Go') return false;
    if (/^\s+(?:to|through|above|beyond|ahead|back|on|for|into|out)\b/i.test(after)) {
      return false;
    }
    return true;
  }

  if (alias === 'rest') {
    if (trimmed === 'REST') return true;
    return /\b(api|apis|endpoint|endpoints|http|json|web\s+service|services|restful)\b/i.test(
      windowText,
    );
  }

  if (alias === 'react') {
    if (
      /^\s+(?:to|quickly|promptly|immediately|calmly|appropriately|well|fast|against|under|upon|at|in\s+time)\b/i.test(
        after,
      ) ||
      /\b(?:how\s+to|ability\s+to|need\s+to|must|will|can|should)\s+$/i.test(before)
    ) {
      return false;
    }
    if (trimmed === 'React') return true;
    return (
      TECHNICAL_CONTEXT_REGEX.test(windowText) ||
      /(?:^|[,/])\s*$/.test(before) ||
      /^\s*(?:[,/]|\band\b|\bor\b)/i.test(after)
    );
  }

  if (alias === 'express') {
    if (
      /^\s+(?:ideas|thoughts|yourself|himself|herself|themselves|concern|concerns|interest|opinions|gratitude|views|delivery|shipping|lane|train|mail|clarity|clearly)\b/i.test(
        after,
      ) ||
      /\b(?:how\s+to|ability\s+to|need\s+to|must|will|can|should)\s+$/i.test(before)
    ) {
      return false;
    }
    if (trimmed === 'Express') return true;
    return (
      TECHNICAL_CONTEXT_REGEX.test(windowText) ||
      /(?:^|[,/])\s*$/.test(before) ||
      /^\s*(?:[,/]|\band\b|\bor\b)/i.test(after)
    );
  }

  if (alias === 'node') {
    if (
      /\b(?:cluster|worker|compute|master|rack|network|leaf|edge|storage|power|single|hardware)\s+$/i.test(
        before,
      ) ||
      /^\s+(?:failure|failures|health|count|pool|hardware|maintenance)\b/i.test(after)
    ) {
      return false;
    }
    if (trimmed === 'Node') return true;
    return TECHNICAL_CONTEXT_REGEX.test(windowText);
  }

  if (alias === 'rust') {
    if (/\b(corrosion|paint|metal|steel|iron|free\s+of|inspect\s+for|prevent)\b/i.test(windowText)) {
      return false;
    }
    if (trimmed === 'Rust') return true;
    return TECHNICAL_CONTEXT_REGEX.test(windowText);
  }

  return true;
}

/**
 * Extracts boundary-safe, context-aware canonical skills from arbitrary text without substring or
 * ordinary-English false-positive bugs.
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
    const globalFlags = rule.pattern.flags.includes('g')
      ? rule.pattern.flags
      : `${rule.pattern.flags}g`;
    const globalPattern = new RegExp(rule.pattern.source, globalFlags);
    let match: RegExpExecArray | null;
    while ((match = globalPattern.exec(workingText)) !== null) {
      const start = match.index;
      const len = match[0].length;
      const end = start + len;

      if (!hasTechnicalContext(workingText, start, end, rule.alias, match[0])) {
        continue;
      }

      if (!found.has(rule.canonical)) {
        found.set(rule.canonical, {
          canonical: rule.canonical,
          originalText: match[0].trim(),
        });
      }
      workingText =
        workingText.slice(0, start) + ' '.repeat(len) + workingText.slice(start + len);
    }
  }

  return Array.from(found.values());
}
