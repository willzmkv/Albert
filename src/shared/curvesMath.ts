import bezierEasing from 'bezier-easing';

export type CurveTuple = [number, number, number, number];

export interface CurvePreset {
  id: string;
  label: string;
  curve: CurveTuple;
}

export const CURVE_PRESETS: Record<string, CurvePreset> = {
  easeInOut: { id: 'easeInOut', label: 'Ease', curve: [0.42, 0, 0.58, 1] },
  easeOut: { id: 'easeOut', label: 'Out', curve: [0, 0, 0.58, 1] },
  easeIn: { id: 'easeIn', label: 'In', curve: [0.42, 0, 1, 1] },
  smooth: { id: 'smooth', label: 'Smooth', curve: [0.33, 0, 0.1, 1] },
  snappy: { id: 'snappy', label: 'Snappy', curve: [0.22, 1, 0.36, 1] },
  overshoot: { id: 'overshoot', label: 'Overshoot', curve: [0.34, 1.56, 0.64, 1] },
};

export const CURVE_BUILTIN_PRESETS: CurvePreset[] = [
  CURVE_PRESETS.easeInOut,
  CURVE_PRESETS.easeOut,
  CURVE_PRESETS.easeIn,
  CURVE_PRESETS.snappy,
  CURVE_PRESETS.overshoot,
];

export function isValidCurveTuple(value: unknown): value is CurveTuple {
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    value.every((n) => typeof n === 'number' && Number.isFinite(n))
  );
}

export const TICKS_PER_SECOND = 254016000000;

export function clampX(x: number): number {
  return Math.max(0, Math.min(1, x));
}

export function createCurveEvaluator(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): (p: number) => number {
  const ease = bezierEasing(clampX(x1), y1, clampX(x2), y2);
  return (p: number) => ease(clampX(p));
}

export function evaluateCurve(x1: number, y1: number, x2: number, y2: number, p: number): number {
  return createCurveEvaluator(x1, y1, x2, y2)(p);
}

export function interpolateValue(startVal: unknown, endVal: unknown, factor: number): unknown {
  if (typeof startVal === 'number' && typeof endVal === 'number') {
    return startVal + (endVal - startVal) * factor;
  }
  if (Array.isArray(startVal) && Array.isArray(endVal)) {
    const len = Math.min(startVal.length, endVal.length);
    const out: number[] = [];
    for (let i = 0; i < len; i++) {
      const a = Number(startVal[i]) || 0;
      const b = Number(endVal[i]) || 0;
      out.push(a + (b - a) * factor);
    }
    return out;
  }
  return factor < 0.5 ? startVal : endVal;
}

export function snapTicksToFrameGrid(ticks: number, ticksPerFrame: number): number {
  if (!ticksPerFrame || ticksPerFrame <= 0) return Math.round(ticks);
  return Math.round(ticks / ticksPerFrame) * ticksPerFrame;
}

export interface BakedSample {
  ticks: number;
  value: unknown;
}

export function bakeCurveSegment(opts: {
  startTicks: number;
  endTicks: number;
  startValue: unknown;
  endValue: unknown;
  curve: CurveTuple;
  samples?: number;
  ticksPerFrame: number;
}): BakedSample[] {
  const { startTicks, endTicks, startValue, endValue, curve, ticksPerFrame } = opts;
  const span = endTicks - startTicks;
  if (span <= 0) return [];

  const [x1, y1, x2, y2] = curve;
  const evaluate = createCurveEvaluator(x1, y1, x2, y2);

  const seenTicks = new Set<number>();
  const out: BakedSample[] = [];

  // Auto Frame-by-Frame mode (Smoothify FPSMath): samples === 0 or undefined
  if (
    opts.samples === undefined ||
    !Number.isFinite(opts.samples) ||
    opts.samples <= 0
  ) {
    const safeTpf =
      typeof ticksPerFrame === 'number' && Number.isFinite(ticksPerFrame) && ticksPerFrame > 0
        ? ticksPerFrame
        : TICKS_PER_SECOND / 30;
    const frameCount = Math.min(3600, Math.max(1, Math.round(span / safeTpf)));
    for (let i = 1; i < frameCount; i++) {
      const u = i / frameCount;
      const ticks = Math.round(startTicks + span * u);
      if (ticks <= startTicks || ticks >= endTicks) continue;
      if (seenTicks.has(ticks)) continue;
      seenTicks.add(ticks);

      const e = evaluate(u);
      out.push({
        ticks,
        value: interpolateValue(startValue, endValue, e),
      });
    }
    return out;
  }

  const n = Math.max(2, Math.min(120, Math.round(opts.samples)));

  for (let i = 1; i < n; i++) {
    const rawTicks = startTicks + span * (i / n);
    const snapped = snapTicksToFrameGrid(rawTicks, ticksPerFrame);
    // Keep strictly inside endpoints A and B, and dedupe same-frame collisions
    if (snapped <= startTicks || snapped >= endTicks) continue;
    if (seenTicks.has(snapped)) continue;
    seenTicks.add(snapped);

    const p = (snapped - startTicks) / span;
    const e = evaluate(p);
    out.push({
      ticks: snapped,
      value: interpolateValue(startValue, endValue, e),
    });
  }

  return out;
}

export function bakePropertySegments(opts: {
  keys: Array<{ ticks: number; value: unknown }>;
  segmentIndex: number | null; // null => All segments
  curve: CurveTuple;
  samples?: number;
  ticksPerFrame: number;
}): BakedSample[] {
  const sorted = opts.keys.slice().sort((a, b) => a.ticks - b.ticks);
  if (sorted.length < 2) return [];

  const startIdx = opts.segmentIndex === null ? 0 : opts.segmentIndex;
  const endIdx = opts.segmentIndex === null ? sorted.length - 2 : opts.segmentIndex;
  const allSamples: BakedSample[] = [];

  for (let i = startIdx; i <= endIdx; i++) {
    if (i < 0 || i >= sorted.length - 1) continue;
    const a = sorted[i];
    const b = sorted[i + 1];
    const segSamples = bakeCurveSegment({
      startTicks: a.ticks,
      endTicks: b.ticks,
      startValue: a.value,
      endValue: b.value,
      curve: opts.curve,
      samples: opts.samples,
      ticksPerFrame: opts.ticksPerFrame,
    });
    allSamples.push(...segSamples);
  }

  return allSamples;
}

export function formatTicksToTimecode(ticks: number, fps: number): string {
  const safeFps = fps > 0 ? Math.round(fps) : 30;
  const totalFrames = Math.max(0, Math.round((ticks / TICKS_PER_SECOND) * safeFps));
  const f = totalFrames % safeFps;
  const totalSeconds = Math.floor(totalFrames / safeFps);
  const s = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  const m = totalMinutes % 60;
  const h = Math.floor(totalMinutes / 60);
  const pad = (v: number) => String(v).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}:${pad(f)}`;
}
