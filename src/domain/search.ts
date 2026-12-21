export interface Searchable {
  name: string;
  aliases: readonly string[];
}

/** Gym shorthand typed in search: "incline db" → "incline dumbbell". */
const ABBREVIATIONS: Record<string, string> = {
  db: 'dumbbell',
  dbs: 'dumbbell',
  bb: 'barbell',
  ext: 'extension',
  ohp: 'overhead press',
  rdl: 'romanian deadlift',
  bw: 'bodyweight',
};

export function normalizeSearchText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function tokens(text: string): string[] {
  const normalized = normalizeSearchText(text);
  return normalized ? normalized.split(' ') : [];
}

function queryTokens(query: string): string[] {
  return tokens(query).flatMap((token) => (ABBREVIATIONS[token] ?? token).split(' '));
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
function tokenScore(query: string, word: string): number {
  if (word.startsWith(query)) return 3;
  if (query.length >= 3 && word.includes(query)) return 2;
  if (query.length >= 4) {
    const allowed = query.length >= 8 ? 2 : 1;
    // Compare against the word cut to the query's length too, so "squt" matches "squats".
    const distance = Math.min(
      editDistance(query, word, allowed),
      editDistance(query, word.slice(0, query.length), allowed),
    );
    if (distance <= allowed) return 1;
  }
  return 0;
}

function scoreText(query: string[], text: string): number {
  const words = tokens(text);
  let total = 0;
  for (const q of query) {
    const best = Math.max(0, ...words.map((word) => tokenScore(q, word)));
    if (best === 0) return 0;
    total += best;
  }
  return total;
}

/**
 * Every query word has to match a word of the name or of one alias (prefix,
 * substring or a small typo). Best matches first; exact names on top.
 */
export function searchExercises<T extends Searchable>(items: readonly T[], query: string): T[] {
  const q = queryTokens(query);
  if (q.length === 0) return [...items];
  const wanted = normalizeSearchText(query);
  const scored: { item: T; score: number }[] = [];
  for (const item of items) {
    const texts = [item.name, ...item.aliases];
    let score = Math.max(...texts.map((text) => scoreText(q, text)));
    if (score === 0) continue;
    if (texts.some((text) => normalizeSearchText(text) === wanted)) score += 100;
    scored.push({ item, score });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.item.name.length - b.item.name.length || a.item.name.localeCompare(b.item.name))
    .map((entry) => entry.item);
}

/** True when the query is exactly a name or alias — then "+ Create '…'" is hidden. */
export function hasExactMatch(items: readonly Searchable[], query: string): boolean {
  const wanted = normalizeSearchText(query);
  return !!wanted && items.some((item) => [item.name, ...item.aliases].some((text) => normalizeSearchText(text) === wanted));
}

/**
 * "Similar: Hack Squat · Leg Press" when creating an exercise: names sharing
 * at least one word (or a near-typo of one) with the new name.
 */
export function findSimilar<T extends Searchable>(items: readonly T[], name: string, limit = 3): T[] {
  const q = queryTokens(name).filter((token) => token.length >= 3);
  const scored: { item: T; score: number }[] = [];
  for (const item of items) {
    const words = [item.name, ...item.aliases].flatMap(tokens);
    const score = q.reduce((sum, token) => sum + Math.max(0, ...words.map((word) => tokenScore(token, word))), 0);
    if (score > 0) scored.push({ item, score });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.item.name.length - b.item.name.length || a.item.name.localeCompare(b.item.name))
    .slice(0, limit)
    .map((entry) => entry.item);
}
