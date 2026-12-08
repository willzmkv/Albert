import { describe, expect, it } from 'vitest';
import {
  BLEND_MODE_OPTIONS,
  isHiddenDuplicateBlendParam,
  isOpacityBlendModeParam,
} from '../src/client/components/effectControlsHelpers';

describe('Opacity blend mode table (calibrated live in Premiere)', () => {
  const byValue = new Map(BLEND_MODE_OPTIONS.map((o) => [o.value, o.label]));

  it('maps the observed index -> label pairs', () => {
    expect(byValue.get(0)).toBe('Normal');
    expect(byValue.get(1)).toBe('Dissolve');
    expect(byValue.get(3)).toBe('Darken');
    expect(byValue.get(4)).toBe('Multiply');
    expect(byValue.get(12)).toBe('Linear Dodge (Add)');
    expect(byValue.get(20)).toBe('Pin Light');
    expect(byValue.get(26)).toBe('Divide');
    expect(byValue.get(31)).toBe('Luminosity');
  });

  it('skips the separator rows Premiere counts as indices (2, 8, 14, 22, 27)', () => {
    for (const sep of [2, 8, 14, 22, 27]) expect(byValue.has(sep)).toBe(false);
    expect(BLEND_MODE_OPTIONS).toHaveLength(27);
  });

  it('has unique, ascending values and starts a group right after each separator', () => {
    const values = BLEND_MODE_OPTIONS.map((o) => o.value);
    expect(new Set(values).size).toBe(values.length);
    expect([...values].sort((a, b) => a - b)).toEqual(values);
    const groupStarts = BLEND_MODE_OPTIONS.filter((o) => o.groupStart).map((o) => o.value);
    expect(groupStarts).toEqual([3, 9, 15, 23, 28]);
  });

  it('targets only Opacity param 2 and hides the duplicate param 1', () => {
    expect(isOpacityBlendModeParam('AE.ADBE Opacity', 2, 'number')).toBe(true);
    expect(isOpacityBlendModeParam('AE.ADBE Opacity', 1, 'number')).toBe(false);
    expect(isOpacityBlendModeParam('AE.ADBE Opacity', 0, 'number')).toBe(false);
    expect(isOpacityBlendModeParam('AE.ADBE Motion', 2, 'number')).toBe(false);
    expect(isHiddenDuplicateBlendParam('AE.ADBE Opacity', 1)).toBe(true);
    expect(isHiddenDuplicateBlendParam('AE.ADBE Opacity', 2)).toBe(false);
    expect(isHiddenDuplicateBlendParam('AE.ADBE Motion', 1)).toBe(false);
  });
});
