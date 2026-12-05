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
import { buildConciergeCandidates } from '../src/client/workspace/conciergeItems';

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

  it('indexes Valet tools/buttons and active Trays alongside effects without regressing ranking', () => {
    const candidates = buildConciergeCandidates({
      effectsCatalog: {
        videoEffects: ['Gaussian Blur', 'Lumetri Color'],
        audioEffects: [],
        videoTransitions: ['Cross Dissolve'],
        audioTransitions: [],
      },
      albertEffectPresets: [
        {
          id: 'plate-1',
          name: 'Look Cinema',
          folderPath: 'Plates',
          source: 'albert',
          createdAt: '2026-12-05T00:00:00Z',
          components: [],
        },
      ],
      premiereEffectPresets: [],
      workspacePresets: [],
      valetProfiles: [
        {
          id: 'default',
          name: 'Padrão',
          host: 'PPRO',
          buttons: [
            {
              id: 'btn-freeze',
              order: 0,
              normal: {
                label: 'Congelar Frame',
                iconType: 'lucide',
                iconValue: 'Camera',
                action: { kind: 'tool', toolId: 'freeze-frame' },
              },
            },
            {
              id: 'btn-glow',
              order: 1,
              normal: {
                label: 'Turbo Glow Valet',
                iconType: 'badge',
                iconValue: 'GLW',
                action: { kind: 'effect', effectName: 'VR Glow' },
              },
            },
          ],
          updatedAt: '2026-12-05T00:00:00Z',
        },
      ],
      activeValetProfileId: 'default',
      traysScope: 'general',
      traysItems: [
        {
          id: 'tray-intro-1',
          name: 'Tray Intro',
          folder: 'Intros',
          host: 'PPRO',
          createdAt: '2026-12-05T00:00:00Z',
          updatedAt: '2026-12-05T00:00:00Z',
          totalDurationTicks: '508032000000',
          videoClipCount: 1,
          audioClipCount: 0,
          savedStartTicks: '0',
          defaultInsertOptions: {
            action: 'insert',
            alignAt: 'playhead',
            durationMode: 'saved',
            trackPlacement: 'relative',
            collisionMode: 'stack-up',
          },
          clips: [],
        },
      ],
    });

    const searcher = createConciergeSearcher(candidates);

    // Effect ranking intact
    const gbHits = searcher.search('gb');
    expect(gbHits[0]?.item.name).toBe('Gaussian Blur');

    // Valet tool searchable via English alias "Freeze Frame"
    const freezeHits = searcher.search('Freeze Frame');
    expect(freezeHits[0]?.item.meta).toMatchObject({
      itemKind: 'valet',
      action: { kind: 'tool', toolId: 'freeze-frame' },
    });

    // Active custom Valet button searchable
    const glowHits = searcher.search('Turbo Glow Valet');
    expect(glowHits[0]?.item.meta).toMatchObject({
      itemKind: 'valet',
      action: { kind: 'effect', effectName: 'VR Glow' },
    });

    // Active Tray searchable by name "Tray Intro"
    const trayHits = searcher.search('Tray Intro');
    expect(trayHits[0]?.item.meta).toMatchObject({
      itemKind: 'tray',
      tray: expect.objectContaining({ id: 'tray-intro-1', name: 'Tray Intro' }),
    });
  });
});
