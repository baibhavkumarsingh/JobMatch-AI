import { TAXONOMY_SKILLS } from './skills';

/**
 * Lookup map from normalized alias string -> canonical skill name.
 * Also maps canonical lowercase name -> canonical name.
 */
export const ALIAS_TO_CANONICAL: ReadonlyMap<string, string> = (() => {
  const map = new Map<string, string>();
  for (const entry of TAXONOMY_SKILLS) {
    map.set(entry.canonical.toLowerCase(), entry.canonical);
    for (const alias of entry.aliases) {
      map.set(alias.toLowerCase(), entry.canonical);
    }
  }
  return map;
})();

/**
 * Returns explicit one-way parent skills supported by a canonical skill.
 * E.g. 'SQLite' -> ['SQL', 'Database Fundamentals'], while 'SQL' never implies 'SQLite'.
 */
export function getSupportedParentSkills(canonicalSkill: string): readonly string[] {
  const found = TAXONOMY_SKILLS.find((s) => s.canonical === canonicalSkill);
  return found?.supportsParents ?? [];
}
