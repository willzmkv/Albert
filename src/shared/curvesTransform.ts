import {
  createCurveEvaluator,
  interpolateValue,
  isValidCurveTuple,
  TICKS_PER_SECOND,
  type CurveTuple,
} from './curvesMath';
import type { CurveSegmentMetaRecord, CurveSegmentMetaSpec } from './types';

export type TransformControlId = 'position' | 'scale' | 'rotation' | 'opacity';

export interface TransformControlSpec {
  id: TransformControlId;
  label: string;
  matchName: 'AE.ADBE Geometry2';
  paramIndex: number;
  kind: 'point2d' | 'number';
  defaultValue: [number, number] | number;
  unit: 'px' | '%' | '°';
  uniformScaleParamIndex?: number;
  scaleWidthParamIndex?: number;
}

/**
 * Canonical parameter mapping for Premiere Pro 27's native Transform effect
 * (`AE.ADBE Geometry2`).
 */
export const TRANSFORM_MOTION_CONTROLS: readonly TransformControlSpec[] = [
  {
    id: 'position',
    label: 'Position',
    matchName: 'AE.ADBE Geometry2',
    paramIndex: 1,
    kind: 'point2d',
    defaultValue: [0.5, 0.5],
    unit: 'px',
  },
  {
    id: 'scale',
    label: 'Scale',
    matchName: 'AE.ADBE Geometry2',
    paramIndex: 3, // Scale Height (controls uniform scale when Uniform Scale [2] is true)
    uniformScaleParamIndex: 2,
    scaleWidthParamIndex: 4,
    kind: 'number',
    defaultValue: 100,
    unit: '%',
  },
  {
    id: 'rotation',
    label: 'Rotation',
    matchName: 'AE.ADBE Geometry2',
    paramIndex: 7,
    kind: 'number',
    defaultValue: 0,
    unit: '°',
  },
  {
    id: 'opacity',
    label: 'Opacity',
    matchName: 'AE.ADBE Geometry2',
    paramIndex: 8,
    kind: 'number',
    defaultValue: 100,
    unit: '%',
  },
];

const TRANSFORM_CONTROL_MAP: Record<TransformControlId, TransformControlSpec> = {
  position: TRANSFORM_MOTION_CONTROLS[0],
  scale: TRANSFORM_MOTION_CONTROLS[1],
  rotation: TRANSFORM_MOTION_CONTROLS[2],
  opacity: TRANSFORM_MOTION_CONTROLS[3],
};

export function getTransformControlSpec(id: TransformControlId): TransformControlSpec {
  const spec = TRANSFORM_CONTROL_MAP[id];
  if (!spec) {
    throw new Error(`Unknown Transform control id: ${String(id)}`);
  }
  return spec;
}

function resolveSafeDimension(dim: number, fallback: number): number {
  return Number.isFinite(dim) && dim > 0 ? dim : fallback;
}

function parseFiniteCoord(val: unknown, fallback: number): number {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : fallback;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed.length === 0) return fallback;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

export function normalizedPointToPixels(
  point: unknown,
  seqWidth: number,
  seqHeight: number,
): [number, number] {
  const w = resolveSafeDimension(seqWidth, 1920);
  const h = resolveSafeDimension(seqHeight, 1080);
  const nx = Array.isArray(point) ? parseFiniteCoord(point[0], 0.5) : 0.5;
  const ny = Array.isArray(point) ? parseFiniteCoord(point[1], 0.5) : 0.5;
  return [nx * w, ny * h];
}

export function pixelsToNormalizedPoint(
  xPx: number,
  yPx: number,
  seqWidth: number,
  seqHeight: number,
): [number, number] {
  const w = resolveSafeDimension(seqWidth, 1920);
  const h = resolveSafeDimension(seqHeight, 1080);
  const nx = parseFiniteCoord(xPx, w * 0.5) / w;
  const ny = parseFiniteCoord(yPx, h * 0.5) / h;
  return [nx, ny];
}

export function makeCurveSegmentKey(
  startTicks: string | number,
  endTicks: string | number,
): string {
  return `${String(startTicks).trim()}:${String(endTicks).trim()}`;
}

export const DEFAULT_VALUE_MATCH_EPSILON = 2e-4;

export function valuesMatch(
  a: unknown,
  b: unknown,
  epsilon: number = DEFAULT_VALUE_MATCH_EPSILON,
): boolean {
  if (typeof a === 'number' && typeof b === 'number') {
    if (!Number.isFinite(a) || !Number.isFinite(b)) {
      return Object.is(a, b);
    }
    return Math.abs(a - b) <= epsilon;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!valuesMatch(a[i], b[i], epsilon)) return false;
    }
    return true;
  }
  return a === b;
}

export interface ReconcilableKeyframe {
  ticks?: string;
  value: unknown;
  interp?: number;
  ticksNum?: number;
  seconds?: number;
  offsetRatio?: number;
  relSeconds?: number;
}

export interface ReconciledCurveSegment {
  index: number;
  startTicks: string;
  endTicks: string;
  startValue: unknown;
  endValue: unknown;
  appliedCurve?: CurveTuple;
  isExternalDense?: boolean;
}

export interface ReconciledCurveKeyframesResult<T extends ReconcilableKeyframe> {
  anchors: T[];
  segments: ReconciledCurveSegment[];
}

function getKeyframeTicksString(kf: ReconcilableKeyframe): string {
  if (typeof kf.ticks === 'string' && kf.ticks.trim().length > 0) {
    return kf.ticks.trim();
  }
  if (typeof kf.ticksNum === 'number' && Number.isFinite(kf.ticksNum)) {
    return String(Math.round(kf.ticksNum));
  }
  if (typeof kf.seconds === 'number' && Number.isFinite(kf.seconds)) {
    return String(Math.round(kf.seconds * TICKS_PER_SECOND));
  }
  return '';
}

function ticksMatch(aTicks: string, bTicks: string): boolean {
  if (aTicks === '' || bTicks === '') return false;
  if (aTicks === bTicks) return true;
  const aNum = Number(aTicks);
  const bNum = Number(bTicks);
  if (!Number.isFinite(aNum) || !Number.isFinite(bNum)) return false;
  return Math.abs(aNum - bNum) <= 1;
}

function isLinearSampleKey(interp: number | undefined): boolean {
  return interp === undefined || interp === 0;
}

/**
 * The mode of a point (Position) is read from the path between two keys, and between two frames that says nothing:
 * Premiere bends the path at every key, further than the step where the curve is slow (reads as Bezier), and jumps
 * over steps of a fraction of a pixel (reads as Hold). Only the values tell whether such a frame belongs to a curve.
 */
function isMisreadFrame(kf: ReconcilableKeyframe): boolean {
  return Array.isArray(kf.value) && !isLinearSampleKey(kf.interp);
}

function stepLength(a: unknown, b: unknown): number {
  if (!Array.isArray(a) || !Array.isArray(b)) return 0;
  return Math.hypot(...a.map((v, i) => Number(b[i]) - Number(v)));
}

interface NormalizedEntry<T extends ReconcilableKeyframe> {
  kf: T;
  originalIndex: number;
  ticksStr: string;
  ticksNum: number;
}

function computeIntermediateSampleTolerance(startValue: unknown, endValue: unknown): number {
  if (typeof startValue === 'number' && typeof endValue === 'number') {
    const spanMag =
      Number.isFinite(startValue) && Number.isFinite(endValue)
        ? Math.abs(endValue - startValue)
        : 0;
    return Math.max(1e-3, spanMag * 1e-3);
  }
  return 5e-4;
}

function findValidatedSegmentEndIndex<T extends ReconcilableKeyframe>(
  sorted: NormalizedEntry<T>[],
  startIdx: number,
  specs: CurveSegmentMetaSpec[],
): { endIdx: number; appliedCurve: CurveTuple } | null {
  const startEntry = sorted[startIdx];
  for (const spec of specs) {
    if (!isValidCurveTuple(spec.curve)) continue;
    if (
      typeof spec.startTicks !== 'string' ||
      typeof spec.endTicks !== 'string' ||
      spec.startTicks.trim() === '' ||
      spec.endTicks.trim() === ''
    ) {
      continue;
    }
    const startNum = Number(spec.startTicks);
    const endNum = Number(spec.endTicks);
    if (!Number.isFinite(startNum) || !Number.isFinite(endNum) || endNum <= startNum) {
      continue;
    }
    if (!ticksMatch(startEntry.ticksStr, spec.startTicks)) continue;
    if (!valuesMatch(startEntry.kf.value, spec.startValue)) continue;

    const span = endNum - startNum;
    const allowsZeroIntermediate =
      spec.bakedSampleCount === 0 || (spec.bakedSampleCount === undefined && spec.samples === 1);

    for (let j = startIdx + 1; j < sorted.length; j++) {
      if (!ticksMatch(sorted[j].ticksStr, spec.endTicks)) continue;

      if (!valuesMatch(sorted[j].kf.value, spec.endValue)) {
        break;
      }

      const intermediateCount = j - startIdx - 1;
      if (intermediateCount === 0 && !allowsZeroIntermediate) {
        break;
      }
      if (spec.bakedSampleCount !== undefined && intermediateCount !== spec.bakedSampleCount) {
        break;
      }

      let allIntermediateValid = true;
      if (intermediateCount > 0) {
        const evaluate = createCurveEvaluator(
          spec.curve[0],
          spec.curve[1],
          spec.curve[2],
          spec.curve[3],
        );
        const intermediateTolerance = computeIntermediateSampleTolerance(
          spec.startValue,
          spec.endValue,
        );
        for (let m = startIdx + 1; m < j; m++) {
          const midEntry = sorted[m];
          if (
            (!isLinearSampleKey(midEntry.kf.interp) && !isMisreadFrame(midEntry.kf)) ||
            !Number.isFinite(midEntry.ticksNum) ||
            midEntry.ticksNum <= startNum ||
            midEntry.ticksNum >= endNum
          ) {
            allIntermediateValid = false;
            break;
          }
          const p = (midEntry.ticksNum - startNum) / span;
          const expectedValue = interpolateValue(spec.startValue, spec.endValue, evaluate(p));
          if (!valuesMatch(midEntry.kf.value, expectedValue, intermediateTolerance)) {
            allIntermediateValid = false;
            break;
          }
        }
      }

      if (allIntermediateValid) {
        return {
          endIdx: j,
          appliedCurve: [spec.curve[0], spec.curve[1], spec.curve[2], spec.curve[3]],
        };
      }
      break;
    }
  }
  return null;
}

function normalizeAndSortKeyframes<T extends ReconcilableKeyframe>(
  domKeyframes: readonly T[],
): NormalizedEntry<T>[] {
  return domKeyframes
    .map((kf, originalIndex) => {
      const ticksStr = getKeyframeTicksString(kf);
      return {
        kf,
        originalIndex,
        ticksStr,
        ticksNum: ticksStr !== '' ? Number(ticksStr) : Number.NaN,
      };
    })
    .sort((a, b) => {
      const aValid = a.ticksStr !== '' && Number.isFinite(a.ticksNum);
      const bValid = b.ticksStr !== '' && Number.isFinite(b.ticksNum);
      if (aValid !== bValid) return aValid ? -1 : 1;
      if (aValid && bValid && a.ticksNum !== b.ticksNum) {
        return a.ticksNum - b.ticksNum;
      }
      return a.originalIndex - b.originalIndex;
    });
}

/**
 * Reconciles raw Premiere DOM keyframes with Albert's saved non-destructive
 * curve metadata. Validated baked segments collapse intermediate linear sample
 * keys back to their anchor pair and preserve the applied Bezier curve, while
 * any external Premiere edits outside matching anchors fall back gracefully to
 * the raw DOM keyframes.
 */
export function reconcileParamKeyframesWithCurveMeta<T extends ReconcilableKeyframe>(
  domKeyframes: readonly T[],
  metaRecord?: CurveSegmentMetaRecord | null,
): ReconciledCurveKeyframesResult<T> {
  if (!Array.isArray(domKeyframes) || domKeyframes.length === 0) {
    return { anchors: [], segments: [] };
  }

  const sorted = normalizeAndSortKeyframes(domKeyframes);

  const segmentSpecs =
    metaRecord && metaRecord.segments && typeof metaRecord.segments === 'object'
      ? Object.values(metaRecord.segments)
      : [];

  const anchorEntries: NormalizedEntry<T>[] = [];
  const curveByAnchorSegmentIndex = new Map<number, CurveTuple>();

  let i = 0;
  while (i < sorted.length) {
    anchorEntries.push(sorted[i]);
    if (segmentSpecs.length > 0 && i < sorted.length - 1) {
      const match = findValidatedSegmentEndIndex(sorted, i, segmentSpecs);
      if (match) {
        curveByAnchorSegmentIndex.set(anchorEntries.length - 1, match.appliedCurve);
        i = match.endIdx;
        continue;
      }
    }
    i += 1;
  }

  const segments: ReconciledCurveSegment[] = [];
  for (let idx = 0; idx < anchorEntries.length - 1; idx++) {
    const a = anchorEntries[idx];
    const b = anchorEntries[idx + 1];
    const appliedCurve = curveByAnchorSegmentIndex.get(idx);
    const seg: ReconciledCurveSegment = {
      index: idx,
      startTicks: a.ticksStr,
      endTicks: b.ticksStr,
      startValue: a.kf.value,
      endValue: b.kf.value,
    };
    if (appliedCurve) {
      seg.appliedCurve = appliedCurve;
    }
    segments.push(seg);
  }

  return {
    anchors: anchorEntries.map((e) => e.kf),
    segments,
  };
}

export interface DenseUnbakeSpan {
  startTicks: string;
  endTicks: string;
  startValue: unknown;
  endValue: unknown;
  removedCount: number;
}

function resolveSafeTicksPerFrame(ticksPerFrame?: number): number {
  return typeof ticksPerFrame === 'number' && Number.isFinite(ticksPerFrame) && ticksPerFrame > 0
    ? ticksPerFrame
    : TICKS_PER_SECOND / 30;
}

function extractDeduplicatedTimedEntries<T extends ReconcilableKeyframe>(
  domKeyframes: readonly T[],
): NormalizedEntry<T>[] {
  const valid = normalizeAndSortKeyframes(domKeyframes).filter(
    (entry) => entry.ticksStr !== '' && Number.isFinite(entry.ticksNum),
  );
  const deduped: NormalizedEntry<T>[] = [];
  for (const entry of valid) {
    const prev = deduped[deduped.length - 1];
    if (prev && ticksMatch(prev.ticksStr, entry.ticksStr)) {
      deduped[deduped.length - 1] = entry;
    } else {
      deduped.push(entry);
    }
  }
  return deduped;
}

/**
 * Finds the dense baked keyframe run enclosing (or closest to) `playheadOffsetRatio`
 * so "Apagar curva" can collapse external/Smoothify/legacy dense curves back to their
 * two endpoint keyframes while sparing sparse manual anchors (gaps > 6 frames).
 */
export function findDenseCurveSpanToUnbake<T extends ReconcilableKeyframe>(
  domKeyframes: readonly T[],
  playheadOffsetRatio?: number,
  ticksPerFrame: number = TICKS_PER_SECOND / 30,
): DenseUnbakeSpan | null {
  if (!Array.isArray(domKeyframes) || domKeyframes.length < 3) return null;

  const deduped = extractDeduplicatedTimedEntries(domKeyframes);
  if (deduped.length < 3) return null;

  const safeTpf = resolveSafeTicksPerFrame(ticksPerFrame);
  const denseMaxGapTicks = Math.max(safeTpf * 6, 1);

  const runs: NormalizedEntry<T>[][] = [];
  let currentRun: NormalizedEntry<T>[] = [deduped[0]];
  for (let i = 1; i < deduped.length; i++) {
    const prev = currentRun[currentRun.length - 1];
    const next = deduped[i];
    if (next.ticksNum - prev.ticksNum <= denseMaxGapTicks) {
      currentRun.push(next);
    } else {
      if (currentRun.length >= 3) runs.push(currentRun);
      currentRun = [next];
    }
  }
  if (currentRun.length >= 3) runs.push(currentRun);
  if (runs.length === 0) return null;

  let chosen = runs[0];
  if (typeof playheadOffsetRatio === 'number' && Number.isFinite(playheadOffsetRatio) && runs.length > 1) {
    const firstTickAll = deduped[0].ticksNum;
    const totalTickSpan = Math.max(1, deduped[deduped.length - 1].ticksNum - firstTickAll);
    const ratioOf = (entry: NormalizedEntry<T>): number =>
      typeof entry.kf.offsetRatio === 'number' && Number.isFinite(entry.kf.offsetRatio)
        ? entry.kf.offsetRatio
        : (entry.ticksNum - firstTickAll) / totalTickSpan;

    let bestDistance = Number.POSITIVE_INFINITY;
    for (const run of runs) {
      const rStart = ratioOf(run[0]);
      const rEnd = ratioOf(run[run.length - 1]);
      if (playheadOffsetRatio >= rStart - 0.01 && playheadOffsetRatio <= rEnd + 0.01) {
        chosen = run;
        break;
      }
      const dist =
        playheadOffsetRatio < rStart
          ? rStart - playheadOffsetRatio
          : playheadOffsetRatio - rEnd;
      if (dist < bestDistance) {
        bestDistance = dist;
        chosen = run;
      }
    }
  }

  const first = chosen[0];
  const last = chosen[chosen.length - 1];
  return {
    startTicks: first.ticksStr,
    endTicks: last.ticksStr,
    startValue: first.kf.value,
    endValue: last.kf.value,
    removedCount: chosen.length - 2,
  };
}

/**
 * Collapses untracked external/Smoothify frame-baked runs (>= 5 consecutive keys within <= 2.5 frames)
 * into clean 2-anchor `isExternalDense` segments for display and re-easing, leaving tracked
 * Albert segments and sparse manual keyframes untouched.
 */
export function reconcileWithExternalDenseCollapse<T extends ReconcilableKeyframe>(
  domKeyframes: readonly T[],
  metaRecord?: CurveSegmentMetaRecord | null,
  ticksPerFrame: number = TICKS_PER_SECOND / 30,
): ReconciledCurveKeyframesResult<T> {
  const base = reconcileParamKeyframesWithCurveMeta(domKeyframes, metaRecord);
  if (base.anchors.length < 5 || base.segments.length < 4) {
    return base;
  }

  const safeTpf = resolveSafeTicksPerFrame(ticksPerFrame);
  const tightGapTicks = Math.max(safeTpf * 2.5, 1);

  const anchors = base.anchors;
  const baseSegments = base.segments;
  const anchorEntries = anchors.map((kf) => {
    const ticksStr = getKeyframeTicksString(kf);
    return {
      kf,
      ticksStr,
      ticksNum: ticksStr !== '' ? Number(ticksStr) : Number.NaN,
    };
  });

  const isTightEdge = (segIdx: number): boolean => {
    const seg = baseSegments[segIdx];
    if (!seg || seg.appliedCurve !== undefined) return false;
    const a = anchorEntries[segIdx];
    const b = anchorEntries[segIdx + 1];
    if (!Number.isFinite(a.ticksNum) || !Number.isFinite(b.ticksNum)) return false;
    return b.ticksNum > a.ticksNum && b.ticksNum - a.ticksNum <= tightGapTicks;
  };

  const outAnchors: T[] = [];
  const outSegments: ReconciledCurveSegment[] = [];

  let i = 0;
  while (i < anchors.length) {
    // Check if an untracked dense run starts at index i
    let runEnd = i;
    let sawLinear = false;
    let inSlowTail = false;
    while (runEnd < baseSegments.length && isTightEdge(runEnd)) {
      if (runEnd > i) {
        const kf = anchors[runEnd];
        const isLinear = isLinearSampleKey(kf.interp);
        if (!isLinear && !isMisreadFrame(kf)) break;
        // Frames at the end of a curve get closer and closer; the key where they stop doing so is its end.
        const slowing =
          stepLength(kf.value, anchors[runEnd + 1].value) < stepLength(anchors[runEnd - 1].value, kf.value);
        if (inSlowTail && !slowing) break;
        if (sawLinear && !isLinear && slowing) inSlowTail = true;
        if (isLinear) sawLinear = true;
      }
      runEnd++;
    }
    const runKeyCount = runEnd - i + 1;
    if (runKeyCount >= 5) {
      const startEntry = anchorEntries[i];
      const endEntry = anchorEntries[runEnd];
      if (outAnchors.length === 0 || outAnchors[outAnchors.length - 1] !== startEntry.kf) {
        outAnchors.push(startEntry.kf);
      }
      outAnchors.push(endEntry.kf);
      outSegments.push({
        index: outSegments.length,
        startTicks: startEntry.ticksStr,
        endTicks: endEntry.ticksStr,
        startValue: startEntry.kf.value,
        endValue: endEntry.kf.value,
        isExternalDense: true,
      });

      // The end key may start another run.
      i = runEnd;
      continue;
    }

    if (outAnchors.length === 0 || outAnchors[outAnchors.length - 1] !== anchors[i]) {
      outAnchors.push(anchors[i]);
    }
    if (i < baseSegments.length) {
      const seg = baseSegments[i];
      outSegments.push({
        ...seg,
        index: outSegments.length,
      });
    }
    i += 1;
  }

  return { anchors: outAnchors, segments: outSegments };
}
