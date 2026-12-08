import { describe, expect, it } from 'vitest';
import { valuesEqual } from '../src/shared/valuesEqual';

describe('valuesEqual', () => {
  it('compares numbers with a tiny tolerance', () => {
    expect(valuesEqual(0.1 + 0.2, 0.3)).toBe(true);
    expect(valuesEqual(1, 1.001)).toBe(false);
  });

  it('compares colors and points element by element', () => {
    expect(valuesEqual([1, 0.5, 0.25], [1, 0.5, 0.25])).toBe(true);
    expect(valuesEqual([1, 0.5, 0.25], [1, 0.5, 0.3])).toBe(false);
    expect(valuesEqual([1, 2], [1, 2, 3])).toBe(false);
  });

  it('ignores object fields that only one side reports (live text value vs template default)', () => {
    const live = { text: 'Apps Linux 2026', fontFamily: 'Inter-ExtraBold', fontSize: 108, canEditFont: true, runCount: 1 };
    const def = { text: 'Apps Linux 2026', fontFamily: 'Inter-ExtraBold', fontSize: 108 };
    expect(valuesEqual(live, def)).toBe(true);
    expect(valuesEqual({ ...live, text: 'Teste' }, def)).toBe(false);
    expect(valuesEqual({ ...live, fontSize: 96 }, def)).toBe(false);
  });

  it('never treats different kinds as equal', () => {
    expect(valuesEqual(1, '1')).toBe(false);
    expect(valuesEqual(null, 0)).toBe(false);
    expect(valuesEqual({ a: 1 }, [1])).toBe(false);
  });
});
