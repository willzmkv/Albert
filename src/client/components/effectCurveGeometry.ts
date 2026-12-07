import type { AlbertLanguage, ClipEffectKeyframeSpec, ClipEffectParamKind } from '../../shared/types';
import { pickLocale } from '../../shared/i18n';

export const DEFAULT_CURVE_WIDTH = 220;
export const DEFAULT_CURVE_HEIGHT = 44;
export const DEFAULT_PAD_X = 6;
export const DEFAULT_PAD_Y = 6;

export interface CurveKeyframePoint {
  sortedIndex: number;
  ticks: string;
  offsetRatio: number;
  clampedRatio: number;
  outOfTrim: boolean;
  relSeconds: number;
  value: number;
  cx: number;
  cy: number;
  interp: number;
  rawValue: unknown;
}

export interface CurveChannel {
  id: 'value' | 'x' | 'y';
  label: string;
  color: string;
  min: number;
  max: number;
  span: number;
  pathD: string;
  points: CurveKeyframePoint[];
}

export interface EffectCurveGeometry {
  mode: '1d' | '2d' | 'unsupported';
  width: number;
  height: number;
  padX: number;
  padY: number;
  sortedCount: number;
  channels: CurveChannel[];
}

export function clamp01(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(1, val));
}

export function curveRatioToX(
  ratio: number,
  width: number,
  padX = DEFAULT_PAD_X,
): number {
  const usable = Math.max(1, width - padX * 2);
  return padX + clamp01(ratio) * usable;
}

export function xToCurveRatio(
  x: number,
  width: number,
  padX = DEFAULT_PAD_X,
): number {
  const usable = Math.max(1, width - padX * 2);
  return clamp01((x - padX) / usable);
}

export function valueToCurveY(
  val: number,
  min: number,
  max: number,
  height: number,
  padY = DEFAULT_PAD_Y,
): number {
  const span = max - min;
  if (!Number.isFinite(span) || span <= 1e-6) {
    return height / 2;
  }
  const usable = Math.max(1, height - padY * 2);
  return height - padY - ((val - min) / span) * usable;
}

export function curveYToValue(
  y: number,
  min: number,
  max: number,
  height: number,
  padY = DEFAULT_PAD_Y,
  fallbackHalfRange = 10,
): number {
  const usable = Math.max(1, height - padY * 2);
  const norm = (height - padY - y) / usable;
  const rawSpan = max - min;
  if (!Number.isFinite(rawSpan) || rawSpan <= 1e-6) {
    const center = Number.isFinite(min) ? min : 0;
    return center + (norm - 0.5) * (fallbackHalfRange * 2);
  }
  return min + norm * rawSpan;
}

export function formatCurveValue(val: number, span: number): string {
  if (!Number.isFinite(val)) return '0';
  const decimals = Math.abs(span) < 5 ? 2 : 1;
  return val.toFixed(decimals);
}

function toFiniteScalar(val: unknown, fallback = 0): number {
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function buildChannel(opts: {
  id: CurveChannel['id'];
  label: string;
  color: string;
  sorted: ClipEffectKeyframeSpec[];
  values: number[];
  width: number;
  height: number;
  padX: number;
  padY: number;
}): CurveChannel {
  const { id, label, color, sorted, values, width, height, padX, padY } = opts;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;

  const points: CurveKeyframePoint[] = sorted.map((k, idx) => {
    const clampedRatio = clamp01(k.offsetRatio);
    const outOfTrim = k.offsetRatio < -0.0005 || k.offsetRatio > 1.0005;
    const cx = curveRatioToX(clampedRatio, width, padX);
    const cy = valueToCurveY(values[idx], min, max, height, padY);
    return {
      sortedIndex: idx,
      ticks: String(k.ticks ?? ''),
      offsetRatio: k.offsetRatio,
      clampedRatio,
      outOfTrim,
      relSeconds: k.relSeconds,
      value: values[idx],
      cx,
      cy,
      interp: k.interp,
      rawValue: k.value,
    };
  });

  let pathD = '';
  if (points.length > 0) {
    const first = points[0];
    pathD = `M ${padX.toFixed(1)} ${first.cy.toFixed(1)} L ${first.cx.toFixed(1)} ${first.cy.toFixed(1)}`;
    for (let i = 1; i < points.length; i++) {
      const prev = points[i - 1];
      const curr = points[i];
      if (prev.interp === 4) {
        pathD += ` H ${curr.cx.toFixed(1)} V ${curr.cy.toFixed(1)}`;
      } else if (prev.interp === 0) {
        pathD += ` L ${curr.cx.toFixed(1)} ${curr.cy.toFixed(1)}`;
      } else {
        const mx = (prev.cx + curr.cx) / 2;
        pathD += ` C ${mx.toFixed(1)} ${prev.cy.toFixed(1)}, ${mx.toFixed(1)} ${curr.cy.toFixed(1)}, ${curr.cx.toFixed(1)} ${curr.cy.toFixed(1)}`;
      }
    }
    const last = points[points.length - 1];
    pathD += ` L ${(width - padX).toFixed(1)} ${last.cy.toFixed(1)}`;
  }

  return {
    id,
    label,
    color,
    min,
    max,
    span,
    pathD,
    points,
  };
}

export function buildEffectCurveGeometry(opts: {
  keyframes: ClipEffectKeyframeSpec[];
  paramKind: ClipEffectParamKind;
  width?: number;
  height?: number;
  padX?: number;
  padY?: number;
  language?: AlbertLanguage;
}): EffectCurveGeometry {
  const width = Math.max(40, opts.width ?? DEFAULT_CURVE_WIDTH);
  const height = Math.max(24, opts.height ?? DEFAULT_CURVE_HEIGHT);
  const padX = opts.padX ?? DEFAULT_PAD_X;
  const padY = opts.padY ?? DEFAULT_PAD_Y;

  if (
    opts.paramKind === 'color' ||
    opts.paramKind === 'opaque' ||
    !opts.keyframes ||
    opts.keyframes.length === 0
  ) {
    return {
      mode: 'unsupported',
      width,
      height,
      padX,
      padY,
      sortedCount: 0,
      channels: [],
    };
  }

  const sorted = opts.keyframes.slice().sort((a, b) => {
    const diff = a.offsetRatio - b.offsetRatio;
    if (Math.abs(diff) > 1e-9) return diff;
    return (Number(a.ticks) || 0) - (Number(b.ticks) || 0);
  });

  const is2d =
    opts.paramKind === 'point2d' ||
    sorted.some((k) => Array.isArray(k.value) && k.value.length >= 2);

  if (is2d) {
    const xVals: number[] = [];
    const yVals: number[] = [];
    for (const k of sorted) {
      if (Array.isArray(k.value) && k.value.length >= 2) {
        xVals.push(toFiniteScalar(k.value[0], 0));
        yVals.push(toFiniteScalar(k.value[1], 0));
      } else {
        xVals.push(toFiniteScalar(k.value, 0));
        yVals.push(0);
      }
    }
    return {
      mode: '2d',
      width,
      height,
      padX,
      padY,
      sortedCount: sorted.length,
      channels: [
        buildChannel({
          id: 'x',
          label: 'X',
          color: '#4c9dff',
          sorted,
          values: xVals,
          width,
          height,
          padX,
          padY,
        }),
        buildChannel({
          id: 'y',
          label: 'Y',
          color: '#4cc9b0',
          sorted,
          values: yVals,
          width,
          height,
          padX,
          padY,
        }),
      ],
    };
  }

  const scalars = sorted.map((k) => toFiniteScalar(k.value, 0));
  return {
    mode: '1d',
    width,
    height,
    padX,
    padY,
    sortedCount: sorted.length,
    channels: [
      buildChannel({
        id: 'value',
        label: pickLocale(opts.language, 'Value', 'Valor'),
        color: '#4c9dff',
        sorted,
        values: scalars,
        width,
        height,
        padX,
        padY,
      }),
    ],
  };
}
