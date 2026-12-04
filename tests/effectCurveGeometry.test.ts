import { describe, expect, it } from 'vitest';
import {
  buildEffectCurveGeometry,
  clamp01,
  DEFAULT_CURVE_HEIGHT,
  DEFAULT_CURVE_WIDTH,
} from '../src/client/components/effectCurveGeometry';

describe('effectCurveGeometry', () => {
  it('renders two separate X (#4c9dff) and Y (#4cc9b0) curves for Point2D without Math.hypot flattening', () => {
    const geom = buildEffectCurveGeometry({
      paramKind: 'point2d',
      width: 220,
      height: 44,
      keyframes: [
        { offsetRatio: 0, relSeconds: 0, value: [-0.2, 0.5], interp: 0 },
        { offsetRatio: 1, relSeconds: 2, value: [0.2, 0.5], interp: 0 },
      ],
    });

    expect(geom.mode).toBe('2d');
    expect(geom.channels).toHaveLength(2);

    const xChan = geom.channels[0];
    const yChan = geom.channels[1];
    expect(xChan.label).toBe('X');
    expect(xChan.color).toBe('#4c9dff');
    expect(xChan.min).toBeCloseTo(-0.2, 6);
    expect(xChan.max).toBeCloseTo(0.2, 6);
    expect(xChan.points).toHaveLength(2);
    // X moves from bottom (py=6 -> y=38) up to top (y=6), NOT flat!
    expect(xChan.points[0].cy).toBeGreaterThan(xChan.points[1].cy + 20);

    expect(yChan.label).toBe('Y');
    expect(yChan.color).toBe('#4cc9b0');
    expect(yChan.min).toBeCloseTo(0.5, 6);
    expect(yChan.max).toBeCloseTo(0.5, 6);
    // Constant Y renders on center baseline (h / 2 = 22)
    expect(yChan.points[0].cy).toBeCloseTo(22, 6);
    expect(yChan.points[1].cy).toBeCloseTo(22, 6);
  });

  it('draws 1D scalar curve with hold extensions (M px y0 L x0 y0 ... L (w-px) yN), hold/bezier segments, and out-of-trim markers', () => {
    const geom = buildEffectCurveGeometry({
      paramKind: 'number',
      width: DEFAULT_CURVE_WIDTH,
      height: DEFAULT_CURVE_HEIGHT,
      keyframes: [
        { offsetRatio: -0.25, relSeconds: -0.5, value: 0, interp: 4, ticks: '100' },
        { offsetRatio: 0.25, relSeconds: 0.5, value: 50, interp: 5, ticks: '200' },
        { offsetRatio: 0.75, relSeconds: 1.5, value: 100, interp: 0, ticks: '300' },
        { offsetRatio: 1.2, relSeconds: 2.4, value: 50, interp: 0, ticks: '400' },
      ],
    });

    expect(geom.mode).toBe('1d');
    expect(geom.channels).toHaveLength(1);
    const ch = geom.channels[0];
    expect(ch.color).toBe('#4c9dff');
    expect(ch.min).toBe(0);
    expect(ch.max).toBe(100);
    expect(ch.points).toHaveLength(4);

    // Out-of-trim keyframes clamp visually into [0, 1] and flag outOfTrim
    expect(ch.points[0].clampedRatio).toBe(0);
    expect(ch.points[0].outOfTrim).toBe(true);
    expect(ch.points[1].outOfTrim).toBe(false);
    expect(ch.points[2].outOfTrim).toBe(false);
    expect(ch.points[3].clampedRatio).toBe(1);
    expect(ch.points[3].outOfTrim).toBe(true);

    // Starts with hold extension from px (6) to x0 and ends with hold extension to w - px (214)
    expect(ch.pathD).toMatch(/^M 6\.0 /);
    expect(ch.pathD).toContain(' H '); // Hold segment from kf0 -> kf1
    expect(ch.pathD).toContain(' C '); // Bezier segment from kf1 -> kf2
    expect(ch.pathD).toMatch(/ L 214\.0 \d+\.\d$/);
  });

  it('guards color and opaque params so raw packed integers are never plotted as scalar curves', () => {
    const colorGeom = buildEffectCurveGeometry({
      paramKind: 'color',
      keyframes: [
        { offsetRatio: 0, relSeconds: 0, value: 4294901760, interp: 0 },
        { offsetRatio: 1, relSeconds: 1, value: 4278255360, interp: 0 },
      ],
    });
    expect(colorGeom.mode).toBe('unsupported');
    expect(colorGeom.channels).toEqual([]);

    const opaqueGeom = buildEffectCurveGeometry({
      paramKind: 'opaque',
      keyframes: [
        { offsetRatio: 0, relSeconds: 0, value: 123, interp: 0 },
        { offsetRatio: 1, relSeconds: 1, value: 456, interp: 0 },
      ],
    });
    expect(opaqueGeom.mode).toBe('unsupported');
    expect(opaqueGeom.channels).toEqual([]);
    expect(clamp01(-0.5)).toBe(0);
    expect(clamp01(1.5)).toBe(1);
  });
});
