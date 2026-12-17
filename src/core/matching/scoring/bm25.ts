import type { CandidateProfileBundle } from '../../types/resume';
import { normalizeSkillName } from '../taxonomy/normalizer';

const STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'has', 'have',
  'in', 'into', 'is', 'it', 'its', 'of', 'on', 'or', 'that', 'the', 'their',
  'this', 'to', 'using', 'with', 'will', 'you', 'your', 'our', 'we', 'all',
  'any', 'can', 'etc', 'experience', 'knowledge', 'skills', 'strong', 'good',
  'work', 'working', 'ability', 'role', 'team', 'years', 'year',
]);

function lightStem(token: string): string {
  if (token.length <= 3) return token;
  if (token.endsWith('ization')) return token.slice(0, -7) + 'ize';
  if (token.endsWith('izing')) return token.slice(0, -5) + 'ize';
  if (token.endsWith('ising')) return token.slice(0, -5) + 'ise';
  if (token.endsWith('indexes')) return 'index';
  if (token.endsWith('indexing')) return 'index';
  if (token.endsWith('queries')) return 'query';
  if (token.endsWith('querying')) return 'query';
  if (token.endsWith('databases')) return 'database';
  if (token.endsWith('apis')) return 'api';
  if (token.endsWith('ing') && token.length > 5) return token.slice(0, -3);
  if (token.endsWith('ed') && token.length > 4) return token.slice(0, -2);
  if (token.endsWith('es') && token.length > 4) return token.slice(0, -2);
  if (token.endsWith('s') && !token.endsWith('ss') && token.length > 3) return token.slice(0, -1);
  return token;
}

export function tokenizeForBm25(text: string): string[] {
  if (!text.trim()) return [];
  const rawTokens = text
    .toLowerCase()
    .replace(/[^a-z0-9+#./\s-]/g, ' ')
    .split(/[\s,/]+/)
    .filter(Boolean);

  const tokens: string[] = [];
  for (const raw of rawTokens) {
    if (STOP_WORDS.has(raw)) continue;
    const stemmed = lightStem(raw);
    if (stemmed.length >= 2 && !STOP_WORDS.has(stemmed)) {
      tokens.push(stemmed);
    }
  }
  return tokens;
}

export interface ProjectCorpusDoc {
  id: string;
  title: string;
  tokens: string[];
  tf: Map<string, number>;
  length: number;
}

export interface ProjectBm25Index {
  docs: ProjectCorpusDoc[];
  avgDocLength: number;
  df: Map<string, number>;
}

/**
 * Builds a reusable deterministic BM25 index over the candidate's project descriptions
 * and project technologies so scoring 500+ job descriptions avoids re-indexing projects.
 */
export function buildCandidateProjectBm25Index(
  bundle: CandidateProfileBundle,
): ProjectBm25Index {
  const descriptions = bundle.profile.fields.projectDescriptions.value ?? [];
  const techEntries = bundle.profile.fields.projectTechnologies.value ?? [];
  const titles = bundle.profile.fields.projects.value ?? [];

  const docs: ProjectCorpusDoc[] = [];

  if (descriptions.length > 0) {
    for (const desc of descriptions) {
      const matchingTechs =
        techEntries.find((t) => t.projectId === desc.projectId)?.technologies ?? [];
      const normalizedTechs = matchingTechs.map((t) => normalizeSkillName(t)).join(' ');
      const combined = `${desc.title} ${desc.description} ${normalizedTechs}`;
      const tokens = tokenizeForBm25(combined);
      const tf = new Map<string, number>();
      for (const tok of tokens) {
        tf.set(tok, (tf.get(tok) ?? 0) + 1);
      }
      docs.push({
        id: desc.projectId,
        title: desc.title,
        tokens,
        tf,
        length: tokens.length,
      });
    }
  } else if (titles.length > 0) {
    for (const t of titles) {
      const matchingTechs =
        techEntries.find((entry) => entry.projectId === t.id)?.technologies ?? [];
      const tokens = tokenizeForBm25(`${t.title} ${matchingTechs.join(' ')}`);
      const tf = new Map<string, number>();
      for (const tok of tokens) {
        tf.set(tok, (tf.get(tok) ?? 0) + 1);
      }
      docs.push({ id: t.id, title: t.title, tokens, tf, length: tokens.length });
    }
  }

  const df = new Map<string, number>();
  let totalLen = 0;
  for (const doc of docs) {
    totalLen += doc.length;
    for (const uniqueTok of doc.tf.keys()) {
      df.set(uniqueTok, (df.get(uniqueTok) ?? 0) + 1);
    }
  }

  const avgDocLength = docs.length > 0 ? totalLen / docs.length : 1;

  return { docs, avgDocLength, df };
}

export interface Bm25ScoreResult {
  rawScore: number;
  normalizedScore: number; // 0..100
  bestProjectTitle: string | null;
  matchedTerms: string[];
}

/**
 * Computes deterministic BM25 project relevance for job responsibilities + requirements.
 * Keyword repetition saturates via k1=1.2; normalized to [0, 100].
 */
export function scoreProjectsWithBm25(
  index: ProjectBm25Index,
  queryText: string,
): Bm25ScoreResult {
  if (index.docs.length === 0) {
    return { rawScore: 0, normalizedScore: 0, bestProjectTitle: null, matchedTerms: [] };
  }

  const uniqueQueryTerms = Array.from(new Set(tokenizeForBm25(queryText)));
  if (uniqueQueryTerms.length === 0) {
    return { rawScore: 0, normalizedScore: 0, bestProjectTitle: null, matchedTerms: [] };
  }

  const k1 = 1.2;
  const b = 0.75;
  const N = index.docs.length;

  let bestScore = 0;
  let bestDocTitle: string | null = null;
  let bestMatchedTerms: string[] = [];

  for (const doc of index.docs) {
    if (doc.length === 0) continue;
    let docScore = 0;
    const docMatched: string[] = [];

    for (const term of uniqueQueryTerms) {
      const freq = doc.tf.get(term) ?? 0;
      if (freq === 0) continue;

      docMatched.push(term);
      const docFreq = index.df.get(term) ?? 0;
      // Add +1 smoothing inside log so single-project corpora still yield positive IDF
      const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
      const tfNorm =
        (freq * (k1 + 1)) / (freq + k1 * (1 - b + b * (doc.length / index.avgDocLength)));
      docScore += idf * tfNorm;
    }

    if (docScore > bestScore) {
      bestScore = docScore;
      bestDocTitle = doc.title;
      bestMatchedTerms = docMatched;
    }
  }

  if (bestScore <= 0) {
    return { rawScore: 0, normalizedScore: 0, bestProjectTitle: null, matchedTerms: [] };
  }

  // Combine BM25 saturation with query coverage ratio so partial single-term hits don't saturate to 100
  const coverage = bestMatchedTerms.length / uniqueQueryTerms.length;
  const bm25Saturation = bestScore / (bestScore + 3.0);
  const normalizedScore = Math.min(
    100,
    Math.max(0, Math.round(100 * (0.65 * bm25Saturation + 0.35 * coverage))),
  );

  return {
    rawScore: Number(bestScore.toFixed(4)),
    normalizedScore,
    bestProjectTitle: bestDocTitle,
    matchedTerms: bestMatchedTerms,
  };
}
