import { describe, expect, it } from 'vitest';
import {
  bakeCurveSegment,
  bakePropertySegments,
  CURVE_PRESETS,
  evaluateCurve,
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
});
