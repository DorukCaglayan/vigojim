import { foldText, nameKey } from './text';

export interface Searchable {
  name: string;
  aliases: readonly string[];
}

/** Gym shorthand typed in search: "incline db" also tries "incline dumbbell". */
const ABBREVIATIONS: Record<string, string> = {
  db: 'dumbbell',
  dbs: 'dumbbell',
  bb: 'barbell',
  ext: 'extension',
  ohp: 'overhead press',
  rdl: 'romanian deadlift',
  bw: 'bodyweight',
};

/** Folded to ASCII, punctuation turned into spaces: "Şınav" → "sinav", "Pull-Up" → "pull up". */
export function normalizeSearchText(text: string): string {
  return foldText(text)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function words(text: string): string[] {
  const normalized = normalizeSearchText(text);
  return normalized ? normalized.split(' ') : [];
}

/** Words of a name plus joined spellings, so "pullup" and "skullcrusher" match "Pull-Up" and "Skull Crusher". */
function candidateWords(text: string): string[] {
  const parts = words(text);
  const joined = parts.slice(1).map((word, i) => parts[i] + word);
  return parts.length > 1 ? [...parts, ...joined, parts.join('')] : parts;
}

/**
 * Ways to read one typed word: as typed, its shorthand expansion ("db" →
 * "dumbbell"), and without a plural "s" ("presses" → "presse", "press").
 */
function readings(token: string): string[][] {
  const result = [[token]];
  const expansion = ABBREVIATIONS[token];
  if (expansion) result.push(expansion.split(' '));
  if (token.length > 3 && token.endsWith('s')) {
    result.push([token.slice(0, -1)]);
    if (token.endsWith('es')) result.push([token.slice(0, -2)]);
  }
  return result;
}

/** Optimal string alignment distance (Levenshtein + adjacent swaps), capped for speed. */
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
}

/** 3 = prefix, 2 = inside the word, 1 = within a typo, 0 = no match. */
function wordScore(query: string, word: string): number {
  if (word.startsWith(query)) return 3;
  if (query.length >= 3 && word.includes(query)) return 2;
  if (query.length >= 4) {
    const allowed = query.length >= 8 ? 2 : 1;
    // Also against the word cut to the query's length, so "squt" matches "squats".
    const distance = Math.min(editDistance(query, word, allowed), editDistance(query, word.slice(0, query.length), allowed));
    if (distance <= allowed) return 1;
  }
  return 0;
}

/** Best score of one typed word against a name's words; every word of a reading must match. */
function tokenScore(token: string, candidates: string[]): number {
  let best = 0;
  for (const reading of readings(token)) {
    let total = 0;
    for (const part of reading) {
      const score = Math.max(0, ...candidates.map((word) => wordScore(part, word)));
      if (score === 0) {
        total = 0;
        break;
      }
      total += score / reading.length;
    }
    best = Math.max(best, total);
  }
  return best;
}

function scoreText(tokens: string[], text: string): number {
  const candidates = candidateWords(text);
  let total = 0;
  for (const token of tokens) {
    const score = tokenScore(token, candidates);
    if (score === 0) return 0;
    total += score;
  }
  return total;
}

function isExact(item: Searchable, query: string): boolean {
  const key = nameKey(query);
  return !!key && [item.name, ...item.aliases].some((text) => nameKey(text) === key);
}

/**
 * Every typed word has to match a word of the name or of one alias (prefix,
 * substring, joined spelling, shorthand or a small typo). An exact name or
 * alias always comes first.
 */
export function searchExercises<T extends Searchable>(items: readonly T[], query: string): T[] {
  const tokens = words(query);
  if (tokens.length === 0) return [...items];
  const scored: { item: T; score: number }[] = [];
  for (const item of items) {
    let score = Math.max(...[item.name, ...item.aliases].map((text) => scoreText(tokens, text)));
    if (isExact(item, query)) score += 100;
    if (score > 0) scored.push({ item, score });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.item.name.length - b.item.name.length || a.item.name.localeCompare(b.item.name))
    .map((entry) => entry.item);
}

/**
 * True when the query already is a name or alias, ignoring case, accents,
 * spaces and punctuation ("pullup" = "Pull-Up") — then "+ Create '…'" is hidden.
 */
export function hasExactMatch(items: readonly Searchable[], query: string): boolean {
  return items.some((item) => isExact(item, query));
}

/**
 * "Similar: Hack Squat · Leg Press" when creating an exercise: names sharing
 * at least one word (or a near-typo of one) with the new name, closest first.
 */
export function findSimilar<T extends Searchable>(items: readonly T[], name: string, limit = 3): T[] {
  const tokens = words(name).filter((token) => token.length >= 3);
  const scored: { item: T; score: number }[] = [];
  for (const item of items) {
    const candidates = [item.name, ...item.aliases].flatMap(candidateWords);
    let score = tokens.reduce((sum, token) => sum + tokenScore(token, candidates), 0);
    if (isExact(item, name)) score += 100;
    if (score > 0) scored.push({ item, score });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.item.name.length - b.item.name.length || a.item.name.localeCompare(b.item.name))
    .slice(0, limit)
    .map((entry) => entry.item);
}
