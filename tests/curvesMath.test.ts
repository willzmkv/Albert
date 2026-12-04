import { describe, expect, it } from 'vitest';
import {
  bakeCurveSegment,
  bakePropertySegments,
  CURVE_BUILTIN_PRESETS,
  CURVE_PRESETS,
  evaluateCurve,
  isValidCurveTuple,
  snapTicksToFrameGrid,
} from '../src/shared/curvesMath';

describe('curvesMath', () => {
  const TICKS_PER_FRAME_30 = Math.round(254016000000 / 30);

  it('evaluates easeInOut and overshoot presets accurately', () => {
    const [x1, y1, x2, y2] = CURVE_PRESETS.easeInOut.curve;
    expect(evaluateCurve(x1, y1, x2, y2, 0)).toBeCloseTo(0, 5);
    expect(evaluateCurve(x1, y1, x2, y2, 0.5)).toBeCloseTo(0.5, 2);
    expect(evaluateCurve(x1, y1, x2, y2, 1)).toBeCloseTo(1, 5);

    const [ox1, oy1, ox2, oy2] = CURVE_PRESETS.overshoot.curve;
    // Overshoot rises above 1 before settling at 1
    const mid = evaluateCurve(ox1, oy1, ox2, oy2, 0.65);
    expect(mid).toBeGreaterThan(1.0);
  });

  it('snaps ticks to frame grid and deduplicates samples landing on the same frame', () => {
    const tA = 0;
    const tB = TICKS_PER_FRAME_30 * 4; // only 4 frames apart!
    const baked = bakeCurveSegment({
      startTicks: tA,
      endTicks: tB,
      startValue: 0,
      endValue: 100,
      curve: CURVE_PRESETS.easeInOut.curve,
      samples: 24,
      ticksPerFrame: TICKS_PER_FRAME_30,
    });

    // Cannot have duplicate ticks, and cannot overwrite exact endpoints tA / tB
    const ticksSet = new Set(baked.map((k) => k.ticks));
    expect(ticksSet.size).toBe(baked.length);
    expect(baked.every((k) => k.ticks > tA && k.ticks < tB)).toBe(true);
    expect(baked.length).toBeLessThanOrEqual(3); // frames 1, 2, 3
    for (const k of baked) {
      expect(snapTicksToFrameGrid(k.ticks, TICKS_PER_FRAME_30)).toBe(k.ticks);
    }
  });

  it('bakes 2D Position with overshoot preset across both X and Y axes', () => {
    const tA = 0;
    const tB = TICKS_PER_FRAME_30 * 30;
    const baked = bakeCurveSegment({
      startTicks: tA,
      endTicks: tB,
      startValue: [0.2, 0.2],
      endValue: [0.8, 0.6],
      curve: CURVE_PRESETS.overshoot.curve,
      samples: 24,
      ticksPerFrame: TICKS_PER_FRAME_30,
    });

    expect(baked.length).toBeGreaterThan(15);
    const maxX = Math.max(...baked.map((k) => (k.value as number[])[0]));
    const maxY = Math.max(...baked.map((k) => (k.value as number[])[1]));
    expect(maxX).toBeGreaterThan(0.8);
    expect(maxY).toBeGreaterThan(0.6);
  });

  it('bakes all segments of a 4-keyframe property', () => {
    const keys = [
      { ticks: 0, value: 0 },
      { ticks: TICKS_PER_FRAME_30 * 30, value: 50 },
      { ticks: TICKS_PER_FRAME_30 * 60, value: 100 },
      { ticks: TICKS_PER_FRAME_30 * 90, value: 25 },
    ];
    const bakedAll = bakePropertySegments({
      keys,
      segmentIndex: null, // All segments
      curve: CURVE_PRESETS.easeInOut.curve,
      samples: 12,
      ticksPerFrame: TICKS_PER_FRAME_30,
    });

    // Should generate intermediate keys across all 3 segments
    expect(bakedAll.some((k) => k.ticks > 0 && k.ticks < keys[1].ticks)).toBe(true);
    expect(bakedAll.some((k) => k.ticks > keys[1].ticks && k.ticks < keys[2].ticks)).toBe(true);
    expect(bakedAll.some((k) => k.ticks > keys[2].ticks && k.ticks < keys[3].ticks)).toBe(true);
  });

  it('keeps all legacy CURVE_PRESETS keys and exposes mockup-ordered CURVE_BUILTIN_PRESETS', () => {
    expect(Object.keys(CURVE_PRESETS)).toEqual([
      'easeInOut',
      'easeOut',
      'easeIn',
      'smooth',
      'snappy',
      'overshoot',
    ]);

    expect(CURVE_PRESETS.easeInOut.label).toBe('Ease');
    expect(CURVE_PRESETS.easeOut.label).toBe('Out');
    expect(CURVE_PRESETS.easeIn.label).toBe('In');
    expect(CURVE_PRESETS.snappy.label).toBe('Snappy');
    expect(CURVE_PRESETS.overshoot.label).toBe('Overshoot');

    expect(CURVE_BUILTIN_PRESETS.map((p) => p.id)).toEqual([
      'easeInOut',
      'easeOut',
      'easeIn',
      'snappy',
      'overshoot',
    ]);
    expect(CURVE_BUILTIN_PRESETS.map((p) => p.label)).toEqual([
      'Ease',
      'Out',
      'In',
      'Snappy',
      'Overshoot',
    ]);
  });

  it('bakes frame-by-frame Auto mode (samples: 0) across 23.976, 29.97, 60fps, and trimmed clips without 0-origin drift, and supports up to 120 manual samples', () => {
    const TICKS = 254016000000;
    const TPF_23976 = Math.round((TICKS * 1001) / 24000);
    const TPF_2997 = Math.round((TICKS * 1001) / 30000);
    const TPF_60 = Math.round(TICKS / 60);

    // 1. Trimmed 29.97fps clip where startTicks (20s) is NOT an integer multiple of TPF_2997
    const start2997 = 20 * TICKS;
    const end2997 = start2997 + 45 * TPF_2997;
    const baked2997 = bakeCurveSegment({
      startTicks: start2997,
      endTicks: end2997,
      startValue: [0.2, 0.5],
      endValue: [0.8, 0.5],
      curve: CURVE_PRESETS.easeInOut.curve,
      samples: 0,
      ticksPerFrame: TPF_2997,
    });
    expect(baked2997).toHaveLength(44); // 45 frames -> 44 interior keyframes (1 per frame, zero gaps!)
    expect(baked2997.every((s) => s.ticks > start2997 && s.ticks < end2997)).toBe(true);
    expect(new Set(baked2997.map((s) => s.ticks)).size).toBe(44);
    for (let i = 1; i < baked2997.length; i++) {
      const gap = baked2997[i].ticks - baked2997[i - 1].ticks;
      expect(Math.abs(gap - TPF_2997)).toBeLessThanOrEqual(1);
    }

    // 2. 60fps over 2 seconds (120 frames) -> 119 interior keys (would have been truncated to 59 before!)
    const start60 = 5 * TICKS;
    const end60 = start60 + 120 * TPF_60;
    const baked60 = bakeCurveSegment({
      startTicks: start60,
      endTicks: end60,
      startValue: 100,
      endValue: 200,
      curve: CURVE_PRESETS.overshoot.curve,
      samples: 0,
      ticksPerFrame: TPF_60,
    });
    expect(baked60).toHaveLength(119);
    expect(Math.max(...baked60.map((s) => Number(s.value)))).toBeGreaterThan(200);

    // 3. 23.976fps over 24 frames -> 23 interior keys
    const baked23976 = bakeCurveSegment({
      startTicks: 10 * TICKS,
      endTicks: 10 * TICKS + 24 * TPF_23976,
      startValue: 0,
      endValue: 100,
      curve: CURVE_PRESETS.snappy.curve,
      samples: 0,
      ticksPerFrame: TPF_23976,
    });
    expect(baked23976).toHaveLength(23);

    // 4. 1-frame segment yields 0 interior samples gracefully
    const oneFrame = bakeCurveSegment({
      startTicks: 1000,
      endTicks: 1000 + TPF_60,
      startValue: 0,
      endValue: 100,
      curve: CURVE_PRESETS.easeInOut.curve,
      samples: 0,
      ticksPerFrame: TPF_60,
    });
    expect(oneFrame).toEqual([]);

    // 5. Explicit manual samples up to 120 are honored (not capped at 60)
    const manual120 = bakeCurveSegment({
      startTicks: 0,
      endTicks: 240 * TPF_60,
      startValue: 0,
      endValue: 100,
      curve: CURVE_PRESETS.easeInOut.curve,
      samples: 120,
      ticksPerFrame: TPF_60,
    });
    expect(manual120).toHaveLength(119);
  });

  it('validates CurveTuple values via isValidCurveTuple', () => {
    expect(isValidCurveTuple([0.42, 0, 0.58, 1])).toBe(true);
    expect(isValidCurveTuple([0.34, 1.56, 0.64, -0.25])).toBe(true);
    expect(isValidCurveTuple([Number.NaN, 0, 1, 1])).toBe(false);
    expect(isValidCurveTuple([Number.POSITIVE_INFINITY, 0, 1, 1])).toBe(false);
    expect(isValidCurveTuple([null, 0, 1, 1])).toBe(false);
    expect(isValidCurveTuple(['0.42', 0, 0.58, 1])).toBe(false);
    expect(isValidCurveTuple([0.42, 0, 0.58])).toBe(false);
    expect(isValidCurveTuple([0.42, 0, 0.58, 1, 0])).toBe(false);
    expect(isValidCurveTuple(null)).toBe(false);
  });
});
