import { describe, expect, it } from 'vitest';
import {
  color01ToPremiere255,
  decodeTextParamJson,
  dropdownToPremiere,
  dropdownToUi,
  encodeTextParamJson,
  intersectClipParamNames,
  pointPixelsToNormalized,
  pointNormalizedToPixels,
  premiere255ToColor01,
} from '../src/jsx/mogrtCodecs';
import { computeTransitionStartSeconds, findFreeTracks } from '../src/jsx/trackUtils';

describe('jsx/mogrtCodecs', () => {
  it('decodes and encodes modern fonteditinfo text JSON preserving other fields', () => {
    const raw = JSON.stringify({
      textEditValue: 'OLD',
      fonteditinfo: {
        capPropFontEdit: true,
        capPropFontSizeEdit: true,
        capPropFontFauxStyleEdit: true,
        fontEditValue: 'Arial',
        fontSizeEditValue: 48,
        fontFSBoldValue: false,
        fontFSItalicValue: false,
        fontFSAllCapsValue: false,
        fontFSSmallCapsValue: false,
      },
      extraField: 123,
    });

    const decoded = decodeTextParamJson(raw);
    expect(decoded.text).toBe('OLD');
    expect(decoded.fontFamily).toBe('Arial');
    expect(decoded.fontSize).toBe(48);

    const updatedRaw = encodeTextParamJson(raw, {
      text: 'NEW TITLE',
      fontFamily: 'Montserrat',
      fontSize: 64,
      bold: true,
      variant: 'all_caps',
    });
    const parsed = JSON.parse(updatedRaw);
    expect(parsed.textEditValue).toBe('NEW TITLE');
    expect(parsed.fonteditinfo.fontEditValue).toBe('Montserrat');
    expect(parsed.fonteditinfo.fontSizeEditValue).toBe(64);
    expect(parsed.fonteditinfo.fontFSBoldValue).toBe(true);
    expect(parsed.fonteditinfo.fontFSAllCapsValue).toBe(true);
    expect(parsed.extraField).toBe(123);
  });

  it('decodes and encodes legacy array-based text JSON', () => {
    const raw = JSON.stringify({
      textEditValue: 'ABC',
      fontTextRunLength: [3],
      capPropFontEdit: true,
      capPropFontSizeEdit: true,
      capPropFontFauxStyleEdit: true,
      fontEditValue: ['Arial'],
      fontSizeEditValue: [36],
      fontFSBoldValue: [false],
      fontFSItalicValue: [false],
      fontFSAllCapsValue: [false],
      fontFSSmallCapsValue: [false],
    });

    const updated = JSON.parse(
      encodeTextParamJson(raw, { text: 'HELLO WORLD', italic: true, variant: 'small_caps' }),
    );
    expect(updated.textEditValue).toBe('HELLO WORLD');
    expect(updated.fontTextRunLength).toEqual([11]);
    expect(updated.fontFSItalicValue).toEqual([true]);
    expect(updated.fontFSSmallCapsValue).toEqual([true]);
    expect(updated.fontFSAllCapsValue).toEqual([false]);
  });

  it('converts colors, points, dropdown indices, and computes multi-clip intersection', () => {
    expect(premiere255ToColor01([255, 255, 128, 0])).toEqual([1, 128 / 255, 0]);
    expect(color01ToPremiere255([1, 0.5, 0])).toEqual([1, 255, 128, 0]);

    expect(pointNormalizedToPixels([0.5, 0.25], 1920, 1080)).toEqual([960, 270]);
    expect(pointPixelsToNormalized([960, 270], 1920, 1080)).toEqual([0.5, 0.25]);

    expect(dropdownToUi(0)).toBe(1);
    expect(dropdownToPremiere(1)).toBe(0);

    const common = intersectClipParamNames([
      ['Title', 'Color', 'Duration'],
      ['Color', 'Title', 'Extra'],
    ]);
    expect(common).toEqual(['Title', 'Color']);
  });
});

describe('jsx/trackUtils', () => {
  it('finds first non-overlapping video and audio tracks and computes transition start', () => {
    const tracks = findFreeTracks(
      [
        [{ start: 0, end: 5 }, { start: 8, end: 12 }],
        [{ start: 6, end: 9 }],
      ],
      [
        [{ start: 0, end: 10 }],
      ],
      3,
      4,
      true,
      true,
    );
    // V0 busy at [3..5], V1 free at [3..6] (wait: [3..7] overlaps [6..9]!), so V2 needed (index 2)
    expect(tracks.videoTrackIndex).toBe(2);
    expect(tracks.audioTrackIndex).toBe(1);

    expect(computeTransitionStartSeconds(10, 1.5, true)).toBe(8.5);
    expect(computeTransitionStartSeconds(0.5, 1.5, true)).toBe(0);
    expect(computeTransitionStartSeconds(10, 1.5, false)).toBe(10);
  });
});
