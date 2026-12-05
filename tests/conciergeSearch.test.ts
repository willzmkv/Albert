import { describe, expect, it } from 'vitest';
import {
  CONCIERGE_WEIGHTS,
  computeConciergeInitials,
  computeUsageBonus21DayHalfLife,
  createConciergeSearcher,
  highlightConciergeMatch,
  normalizeConciergeText,
  splitCamelCaseAndDigits,
} from '../src/shared/conciergeSearch';

describe('conciergeSearch', () => {
  it('splits camelCase and digit boundaries and strips accents during normalization', () => {
    expect(splitCamelCaseAndDigits('GaussianBlur2')).toBe('Gaussian Blur 2');
    expect(splitCamelCaseAndDigits('VRColorGradient')).toBe('VR Color Gradient');
    expect(normalizeConciergeText('Transformação Básica 2D')).toBe('transformacao basica 2 d');
    expect(computeConciergeInitials(normalizeConciergeText('Gaussian Blur'))).toBe('gb');
  });

  it('ranks exact, prefix, word, initials, fuzzy, and favorites appropriately', () => {
    const items = [
      { id: '1', name: 'Gaussian Blur', extra: 'Blur & Sharpen Video Effects' },
      { id: '2', name: 'Fast Box Blur', extra: 'Blur & Sharpen' },
      { id: '3', name: 'Directional Blur', extra: 'Blur' },
      { id: '4', name: 'Albert Glow Preset', extra: 'Plates' },
      { id: '5', name: 'Drop Shadow', extra: 'Perspective Transform' },
    ];
    const searcher = createConciergeSearcher(items);

    const gbHits = searcher.search('gb');
    expect(gbHits.map((h) => h.item.name)).toEqual(['Gaussian Blur']);

    const fuzzyHits = searcher.search('drps');
    expect(fuzzyHits.map((h) => h.item.name)).toContain('Drop Shadow');

    const extraHits = searcher.search('perspective');
    expect(extraHits.map((h) => h.item.name)).toEqual(['Drop Shadow']);

    // Prefix beats word, and shorter names beat longer names within the same tier
    const blurHits = searcher.search('blur');
    const gaussianIdx = blurHits.findIndex((h) => h.item.name === 'Gaussian Blur');
    const directionalIdx = blurHits.findIndex((h) => h.item.name === 'Directional Blur');
    expect(gaussianIdx).toBeGreaterThanOrEqual(0);
    expect(gaussianIdx).toBeLessThan(directionalIdx);

    // Empty query puts favorites first (emptyFavorite: 1500)
    const favEmpty = searcher.search('', { favoriteIds: new Set(['5']) });
    expect(favEmpty[0].item.id).toBe('5');
  });

  it('applies 21-day half-life decay and caps usage boost at 250', () => {
    const now = 1_700_000_000_000;
    const fresh = computeUsageBonus21DayHalfLife({ count: 3, lastUsedMs: now }, now);
    expect(fresh).toBeCloseTo(CONCIERGE_WEIGHTS.usageUnit * Math.log2(4), 6);

    const oneHalfLife = computeUsageBonus21DayHalfLife(
      { count: 3, lastUsedMs: now - CONCIERGE_WEIGHTS.halfLifeMs },
      now,
    );
    expect(oneHalfLife).toBeCloseTo(fresh / 2, 6);

    const capped = computeUsageBonus21DayHalfLife({ count: 999999, lastUsedMs: now }, now);
    expect(capped).toBe(CONCIERGE_WEIGHTS.usageMax);
  });

  it('extracts accurate highlight ranges across accents, camelCase, initials, and fuzzy queries', () => {
    expect(highlightConciergeMatch('Transformação', ['acao'])).toEqual([[9, 13]]);
    expect(highlightConciergeMatch('GaussianBlur2', ['blur', '2'])).toEqual([[8, 13]]);
    expect(highlightConciergeMatch('Gaussian Blur', ['gb'])).toEqual([
      [0, 1],
      [9, 10],
    ]);
    expect(highlightConciergeMatch('Gaussian Blur', ['gsb'])).toEqual([
      [0, 1],
      [3, 4],
      [9, 10],
    ]);
  });

  it('guards LRU incremental narrowing when an intermediate 2-char token excluded fuzzy matches', () => {
    const items = [
      { id: '1', name: 'Albert' },
      { id: '2', name: 'Artistic' },
    ];
    const searcher = createConciergeSearcher(items);

    // "ar" is length 2: fuzzy disabled -> "Albert" does NOT match "ar", only "Artistic" does.
    const twoChar = searcher.search('ar');
    expect(twoChar.map((h) => h.item.name)).toEqual(['Artistic']);

    // Extending to "art" (length 3): fuzzy enables ("a..r..t" in "Albert"),
    // so Albert MUST appear even though "ar" was cached!
    const threeChar = searcher.search('art');
    expect(threeChar.map((h) => h.item.name)).toEqual(['Artistic', 'Albert']);
  });
});
