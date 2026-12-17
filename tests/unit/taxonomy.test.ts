import { describe, expect, it } from 'vitest';
import { getSupportedParentSkills } from '../../src/core/matching/taxonomy/aliases';
import {
  extractCanonicalSkillsFromText,
  normalizeSkillName,
} from '../../src/core/matching/taxonomy/normalizer';

describe('Skill Taxonomy & Boundary-Safe Normalizer (Scenario F)', () => {
  it('normalizes canonical skill aliases accurately', () => {
    expect(normalizeSkillName('JS')).toBe('JavaScript');
    expect(normalizeSkillName('TS')).toBe('TypeScript');
    expect(normalizeSkillName('Node')).toBe('Node.js');
    expect(normalizeSkillName('NodeJS')).toBe('Node.js');
    expect(normalizeSkillName('Postgres')).toBe('PostgreSQL');
    expect(normalizeSkillName('PostgreSQL')).toBe('PostgreSQL');
    expect(normalizeSkillName('Mongo')).toBe('MongoDB');
    expect(normalizeSkillName('MongoDB')).toBe('MongoDB');
    expect(normalizeSkillName('ReactJS')).toBe('React');
    expect(normalizeSkillName('REST API')).toBe('REST APIs');
  });

  it('keeps Java vs JavaScript and React vs React Native strictly distinct', () => {
    const jsOnly = extractCanonicalSkillsFromText('Requires JS and NodeJS').map((m) => m.canonical);
    expect(jsOnly).toContain('JavaScript');
    expect(jsOnly).not.toContain('Java');

    const javaOnly = extractCanonicalSkillsFromText('Requires Java and Spring Boot').map(
      (m) => m.canonical,
    );
    expect(javaOnly).toContain('Java');
    expect(javaOnly).not.toContain('JavaScript');

    const rnOnly = extractCanonicalSkillsFromText('Mobile apps with React Native').map(
      (m) => m.canonical,
    );
    expect(rnOnly).toContain('React Native');
    expect(rnOnly).not.toContain('React');
  });

  it('preserves strict distinctions across databases and languages', () => {
    // SQLite supports SQL one-way, never the reverse
    expect(getSupportedParentSkills('SQLite')).toContain('SQL');
    expect(getSupportedParentSkills('SQL')).not.toContain('SQLite');

    // MongoDB must not imply SQL
    expect(getSupportedParentSkills('MongoDB')).not.toContain('SQL');

    // Python does not imply Django or Flask
    expect(getSupportedParentSkills('Python')).not.toContain('Django');
    expect(getSupportedParentSkills('Python')).not.toContain('Flask');

    // HTML/CSS do not imply JavaScript
    const webBasics = extractCanonicalSkillsFromText('HTML and CSS').map((m) => m.canonical);
    expect(webBasics).toEqual(['HTML', 'CSS']);
    expect(webBasics).not.toContain('JavaScript');

    // Using PostgreSQL does not imply Database Administration
    expect(getSupportedParentSkills('PostgreSQL')).not.toContain('Database Administration');
  });
});
