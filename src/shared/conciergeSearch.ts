import type { ConciergeUsageEntry, ConciergeUsageMap } from './types';

export const CONCIERGE_WEIGHTS = {
  exact: 1000,
  prefix: 600,
  word: 400,
  initialsPrefix: 350,
  inner: 200,
  initials: 150,
  extra: 80,
  fuzzy: 40,
  phrase: 120,
  phrasePrefix: 220,
  usageUnit: 60,
  usageMax: 250,
  favorite: 150,
  emptyFavorite: 1500,
  lengthPenalty: 0.5,
  halfLifeMs: 21 * 24 * 60 * 60 * 1000,
} as const;

export interface ConciergeSearchableInput<TMeta = unknown> {
  id: string;
  name: string;
  extra?: string;
  category?: string;
  baseBoost?: number;
  meta?: TMeta;
}

export interface ConciergeIndexedItem<TMeta = unknown> {
  id: string;
  name: string;
  category?: string;
  n: string;
  i: string;
  x: string;
  b: number;
  meta: TMeta;
}

export interface ConciergeScoredHit<TMeta = unknown> {
  item: ConciergeIndexedItem<TMeta>;
  score: number;
  highlights: Array<[number, number]>;
}

export interface ConciergeSearchOptions<TMeta = unknown> {
  filterKey?: string;
  predicate?: (item: ConciergeIndexedItem<TMeta>) => boolean;
  usageMap?: ConciergeUsageMap;
  favoriteIds?: ReadonlySet<string>;
  nowMs?: number;
  limit?: number;
}

export function splitCamelCaseAndDigits(text: string): string {
  return String(text ?? '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-zA-Z])(\d)/g, '$1 $2')
    .replace(/(\d)([a-zA-Z])/g, '$1 $2');
}

export function normalizeConciergeText(text: string): string {
  return splitCamelCaseAndDigits(text)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function computeConciergeInitials(normalizedName: string): string {
  if (!normalizedName) return '';
  const words = normalizedName.split(' ');
  let out = '';
  for (let i = 0; i < words.length; i += 1) {
    if (words[i]) out += words[i][0];
  }
  return out;
}

export function tokenizeConciergeQuery(query: string): string[] {
  const norm = normalizeConciergeText(query);
  return norm ? norm.split(' ') : [];
}

export function indexConciergeFields<TMeta = unknown>(
  input: ConciergeSearchableInput<TMeta>,
): ConciergeIndexedItem<TMeta> {
  const n = normalizeConciergeText(input.name);
  const i = computeConciergeInitials(n);
  const x = normalizeConciergeText(input.extra ?? '');
  const b = typeof input.baseBoost === 'number' && Number.isFinite(input.baseBoost) ? input.baseBoost : 0;
  return {
    id: input.id,
    name: input.name,
    category: input.category,
    n,
    i,
    x,
    b,
    meta: (input.meta !== undefined ? input.meta : input) as TMeta,
  };
}

export function computeUsageBonus21DayHalfLife(
  entry: ConciergeUsageEntry | undefined,
  nowMs = Date.now(),
): number {
  if (!entry || !Number.isFinite(entry.count) || entry.count <= 0) return 0;
  const ageMs = Number.isFinite(entry.lastUsedMs) ? Math.max(0, nowMs - entry.lastUsedMs) : 0;
  const decay = Math.pow(0.5, ageMs / CONCIERGE_WEIGHTS.halfLifeMs);
  const raw = CONCIERGE_WEIGHTS.usageUnit * Math.log2(1 + entry.count) * decay;
  return Math.min(CONCIERGE_WEIGHTS.usageMax, Math.max(0, raw));
}

function isSubsequence(needle: string, haystack: string): boolean {
  let ni = 0;
  for (let hi = 0; hi < haystack.length && ni < needle.length; hi += 1) {
    if (haystack.charCodeAt(hi) === needle.charCodeAt(ni)) {
      ni += 1;
    }
  }
  return ni === needle.length;
}

function matchesWordPrefix(normalizedText: string, token: string): boolean {
  if (!normalizedText || !token) return false;
  return normalizedText.startsWith(token) || normalizedText.includes(' ' + token);
}

export function scoreConciergeItem<TMeta = unknown>(
  item: ConciergeIndexedItem<TMeta>,
  tokens: string[],
  fullQueryNorm: string,
  usageEntry?: ConciergeUsageEntry,
  isFavorite = false,
  nowMs = Date.now(),
): number | null {
  const usageBonus = computeUsageBonus21DayHalfLife(usageEntry, nowMs);

  if (tokens.length === 0) {
    return (
      (isFavorite ? CONCIERGE_WEIGHTS.emptyFavorite : 0) +
      usageBonus +
      item.b
    );
  }

  let score = 0;
  for (let ti = 0; ti < tokens.length; ti += 1) {
    const tok = tokens[ti];
    if (!tok) continue;

    if (item.n === tok && tokens.length === 1) {
      score += CONCIERGE_WEIGHTS.exact;
    } else if (ti === 0 && item.n.startsWith(tok)) {
      score += CONCIERGE_WEIGHTS.prefix;
    } else if (matchesWordPrefix(item.n, tok)) {
      score += CONCIERGE_WEIGHTS.word;
    } else if (item.i.startsWith(tok)) {
      score += CONCIERGE_WEIGHTS.initialsPrefix;
    } else if (item.n.includes(tok)) {
      score += CONCIERGE_WEIGHTS.inner;
    } else if (item.i.includes(tok)) {
      score += CONCIERGE_WEIGHTS.initials;
    } else if (item.x.includes(tok)) {
      score += CONCIERGE_WEIGHTS.extra;
    } else if (tok.length >= 3 && isSubsequence(tok, item.n)) {
      score += CONCIERGE_WEIGHTS.fuzzy;
    } else {
      return null;
    }
  }

  if (tokens.length > 1 && fullQueryNorm) {
    if (item.n === fullQueryNorm) {
      score += CONCIERGE_WEIGHTS.exact;
    } else if (item.n.startsWith(fullQueryNorm)) {
      score += CONCIERGE_WEIGHTS.phrasePrefix;
    } else if (item.n.includes(fullQueryNorm)) {
      score += CONCIERGE_WEIGHTS.phrase;
    }
  }

  score -= item.n.length * CONCIERGE_WEIGHTS.lengthPenalty;
  score += usageBonus;
  if (isFavorite) {
    score += CONCIERGE_WEIGHTS.favorite;
  }
  score += item.b;

  return score;
}

interface FoldedCharMap {
  folded: string;
  origStarts: number[];
  origEnds: number[];
}

function buildFoldedCharMap(text: string): FoldedCharMap {
  let folded = '';
  const origStarts: number[] = [];
  const origEnds: number[] = [];

  for (let idx = 0; idx < text.length; ) {
    const cp = text.codePointAt(idx);
    const step = cp !== undefined && cp > 0xffff ? 2 : 1;
    const rawChar = text.slice(idx, idx + step);
    const cleaned = rawChar
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();

    for (let k = 0; k < cleaned.length; k += 1) {
      const ch = cleaned[k];
      if ((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9')) {
        folded += ch;
        origStarts.push(idx);
        origEnds.push(idx + step);
      }
    }
    idx += step;
  }

  return { folded, origStarts, origEnds };
}

function mergeRanges(ranges: Array<[number, number]>): Array<[number, number]> {
  if (ranges.length <= 1) return ranges;
  const sorted = ranges.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Array<[number, number]> = [sorted[0]];
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = merged[merged.length - 1];
    const cur = sorted[i];
    if (cur[0] <= prev[1]) {
      if (cur[1] > prev[1]) prev[1] = cur[1];
    } else {
      merged.push(cur);
    }
  }
  return merged;
}

export function highlightConciergeMatch(
  displayName: string,
  tokens: string[],
): Array<[number, number]> {
  if (!displayName || tokens.length === 0) return [];
  const map = buildFoldedCharMap(displayName);
  if (!map.folded) return [];

  const ranges: Array<[number, number]> = [];
  const joinedTokens = tokens.join('');
  if (joinedTokens.length > 0) {
    const wholeIdx = map.folded.indexOf(joinedTokens);
    if (wholeIdx >= 0) {
      ranges.push([
        map.origStarts[wholeIdx],
        map.origEnds[wholeIdx + joinedTokens.length - 1],
      ]);
      return mergeRanges(ranges);
    }
  }

  for (let ti = 0; ti < tokens.length; ti += 1) {
    const tok = tokens[ti];
    if (!tok) continue;
    const hitIdx = map.folded.indexOf(tok);
    if (hitIdx >= 0) {
      ranges.push([
        map.origStarts[hitIdx],
        map.origEnds[hitIdx + tok.length - 1],
      ]);
      continue;
    }

    if (tok.length >= 3) {
      const subRanges: Array<[number, number]> = [];
      let ni = 0;
      for (let fi = 0; fi < map.folded.length && ni < tok.length; fi += 1) {
        if (map.folded.charCodeAt(fi) === tok.charCodeAt(ni)) {
          subRanges.push([map.origStarts[fi], map.origEnds[fi]]);
          ni += 1;
        }
      }
      if (ni === tok.length) {
        for (const r of subRanges) ranges.push(r);
        continue;
      }
    }

    // Fallback: initials highlight (e.g. "gb" -> "Gaussian Blur")
    const wordStarts: Array<{ ch: string; start: number; end: number }> = [];
    const wordRe = /[A-Za-z0-9\u00C0-\u024F]+/g;
    let wm: RegExpExecArray | null;
    while ((wm = wordRe.exec(displayName)) !== null) {
      const words = splitCamelCaseAndDigits(wm[0]).split(/\s+/).filter(Boolean);
      let cursor = wm.index;
      for (const w of words) {
        const wPos = displayName.indexOf(w, cursor);
        if (wPos < 0) break;
        const firstFolded = w[0]
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase();
        if (firstFolded) {
          wordStarts.push({ ch: firstFolded, start: wPos, end: wPos + 1 });
        }
        cursor = wPos + w.length;
      }
    }
    const initialsStr = wordStarts.map((w) => w.ch).join('');
    const initHit = initialsStr.indexOf(tok);
    if (initHit >= 0) {
      for (let k = 0; k < tok.length; k += 1) {
        const ws = wordStarts[initHit + k];
        ranges.push([ws.start, ws.end]);
      }
    }
  }

  return mergeRanges(ranges);
}

interface CacheEntry<TMeta> {
  key: string;
  filterKey: string;
  queryNorm: string;
  tokens: string[];
  candidates: ConciergeIndexedItem<TMeta>[];
}

const LRU_CACHE_LIMIT = 8;

function canNarrowFromCache(prevTokens: string[], nextQueryNorm: string, prevQueryNorm: string): boolean {
  if (!prevQueryNorm || !nextQueryNorm.startsWith(prevQueryNorm)) return false;
  for (let i = 0; i < prevTokens.length; i += 1) {
    if (prevTokens[i].length === 2) return false;
  }
  return true;
}

export interface ConciergeSearcher<TMeta = unknown> {
  readonly size: number;
  search(query: string, options?: ConciergeSearchOptions<TMeta>): ConciergeScoredHit<TMeta>[];
  clearCache(): void;
}

export function createConciergeSearcher<TMeta = unknown>(
  rawItems: ReadonlyArray<ConciergeSearchableInput<TMeta>>,
): ConciergeSearcher<TMeta> {
  const indexed = rawItems.map((item) => indexConciergeFields(item));
  const lru: CacheEntry<TMeta>[] = [];

  function findBestNarrowingPool(
    filterKey: string,
    queryNorm: string,
  ): ConciergeIndexedItem<TMeta>[] | null {
    let best: CacheEntry<TMeta> | null = null;
    for (let i = lru.length - 1; i >= 0; i -= 1) {
      const entry = lru[i];
      if (entry.filterKey !== filterKey) continue;
      if (!canNarrowFromCache(entry.tokens, queryNorm, entry.queryNorm)) continue;
      if (!best || entry.queryNorm.length > best.queryNorm.length) {
        best = entry;
      }
    }
    return best ? best.candidates : null;
  }

  function recordCache(entry: CacheEntry<TMeta>): void {
    const existingIdx = lru.findIndex((c) => c.key === entry.key);
    if (existingIdx >= 0) {
      lru.splice(existingIdx, 1);
    }
    lru.push(entry);
    while (lru.length > LRU_CACHE_LIMIT) {
      lru.shift();
    }
  }

  return {
    get size() {
      return indexed.length;
    },
    clearCache() {
      lru.length = 0;
    },
    search(query: string, options: ConciergeSearchOptions<TMeta> = {}): ConciergeScoredHit<TMeta>[] {
      const queryNorm = normalizeConciergeText(query);
      const tokens = queryNorm ? queryNorm.split(' ') : [];
      const filterKey = options.filterKey ?? '*';
      const cacheKey = `${filterKey}\0${queryNorm}`;
      const usageMap = options.usageMap;
      const favorites = options.favoriteIds;
      const nowMs = options.nowMs ?? Date.now();
      const limit = options.limit ?? 200;

      let pool: ConciergeIndexedItem<TMeta>[] | null = null;
      const exactIdx = lru.findIndex((c) => c.key === cacheKey);
      if (exactIdx >= 0) {
        const hit = lru.splice(exactIdx, 1)[0];
        lru.push(hit);
        pool = hit.candidates;
      } else if (queryNorm) {
        pool = findBestNarrowingPool(filterKey, queryNorm);
      }

      const sourcePool = pool ?? indexed;
      const matchedItems: ConciergeIndexedItem<TMeta>[] = [];
      const scored: ConciergeScoredHit<TMeta>[] = [];

      for (let i = 0; i < sourcePool.length; i += 1) {
        const item = sourcePool[i];
        if (!pool && options.predicate && !options.predicate(item)) continue;

        const score = scoreConciergeItem(
          item,
          tokens,
          queryNorm,
          usageMap ? usageMap[item.id] : undefined,
          favorites ? favorites.has(item.id) : false,
          nowMs,
        );
        if (score === null) continue;
        matchedItems.push(item);
        scored.push({
          item,
          score,
          highlights: highlightConciergeMatch(item.name, tokens),
        });
      }

      if (queryNorm) {
        recordCache({
          key: cacheKey,
          filterKey,
          queryNorm,
          tokens,
          candidates: matchedItems,
        });
      }

      scored.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return a.item.name.localeCompare(b.item.name);
      });

      return limit > 0 && scored.length > limit ? scored.slice(0, limit) : scored;
    },
  };
}
