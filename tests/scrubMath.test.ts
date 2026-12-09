import { describe, expect, it } from 'vitest';
import {
  clampToRange,
  formatScrubValue,
  parseTypedNumber,
  roundToStep,
  scrubbedValue,
  steppedValue,
} from '../src/client/scrubMath';

describe('scrubMath', () => {
  it('moves one step per pixel and clamps to the range', () => {
    expect(scrubbedValue(10, 5, { step: 1 })).toBe(15);
    expect(scrubbedValue(10, -50, { step: 1, min: 0 })).toBe(0);
    expect(scrubbedValue(90, 50, { step: 1, max: 100 })).toBe(100);
  });

  it('uses a tenth of the step with Shift and ten times with Ctrl', () => {
    expect(scrubbedValue(10, 5, { step: 1 }, { fine: true })).toBe(10.5);
    expect(scrubbedValue(10, 2, { step: 1 }, { coarse: true })).toBe(30);
  });

  it('does not accumulate floating point noise', () => {
    expect(scrubbedValue(0.1, 2, { step: 0.1 })).toBe(0.3);
    expect(roundToStep(0.30000000000000004, 0.1)).toBe(0.3);
  });

  it('clamps with only one bound', () => {
    expect(clampToRange(-5, { min: 0 })).toBe(0);
    expect(clampToRange(500, { max: 100 })).toBe(100);
    expect(clampToRange(5, {})).toBe(5);
  });

  it('parses typed numbers including a decimal comma and rejects text', () => {
    expect(parseTypedNumber('12')).toBe(12);
    expect(parseTypedNumber(' 1,5 ')).toBe(1.5);
    expect(parseTypedNumber('-3.25')).toBe(-3.25);
    expect(parseTypedNumber('.5')).toBe(0.5);
    expect(parseTypedNumber('')).toBeNull();
    expect(parseTypedNumber('abc')).toBeNull();
    expect(parseTypedNumber('1e5')).toBeNull();
    expect(parseTypedNumber('1.2.3')).toBeNull();
  });

  it('formats with as many decimals as the step needs', () => {
    expect(formatScrubValue(108, 1)).toBe('108');
    expect(formatScrubValue(5, 0.1)).toBe('5');
    expect(formatScrubValue(6.5, 0.1)).toBe('6.5');
    expect(formatScrubValue(0.25, 0.05)).toBe('0.25');
    expect(formatScrubValue(Number.NaN, 1)).toBe('');
  });

  it('nudges from the displayed value, rounded to the step and clamped (B-11)', () => {
    const range = { min: 0, max: 1, step: 0.1 };
    expect(steppedValue(0.2, 1, range)).toBe(0.3); // not 0.30000000000000004
    expect(steppedValue(0.95, 1, range)).toBe(1);
    expect(steppedValue(0.3, -1, range, true)).toBe(0);
    expect(steppedValue(5, 1, { step: 1 }, true)).toBe(15);
  });
});
