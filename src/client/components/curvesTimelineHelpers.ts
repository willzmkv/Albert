import {
  createCurveEvaluator,
  formatTicksToTimecode,
  TICKS_PER_SECOND,
  type CurveTuple,
} from '../../shared/curvesMath';
import {
  findDenseCurveSpanToUnbake,
  normalizedPointToPixels,
  pixelsToNormalizedPoint,
  reconcileWithExternalDenseCollapse,
  TRANSFORM_MOTION_CONTROLS,
  type ReconcilableKeyframe,
  type TransformControlId,
  type TransformControlSpec,
} from '../../shared/curvesTransform';
import type {
  AlbertLanguage,
  ClipEffectComponentInfo,
  ClipEffectsSelectionState,
  CurveSegmentMetaRecord,
} from '../../shared/types';
import { pickLocale } from '../../shared/i18n';

export interface CurvesRulerTick {
  ratio: number;
  seconds: number;
  label: string;
  isMajor: boolean;
}

export interface ReconciledTransformKeyPoint {
  ticks: string;
  offsetRatio: number;
  clampedRatio: number;
  outOfTrim: boolean;
  relSeconds: number;
  value: unknown;
  interp: number;
}

export interface ReconciledTransformSegmentView {
  index: number;
  startTicks: string;
  endTicks: string;
  startRatio: number;
  endRatio: number;
  clampedStartRatio: number;
  clampedEndRatio: number;
  startTimecode: string;
  endTimecode: string;
  startValue: unknown;
  endValue: unknown;
  appliedCurve?: CurveTuple;
  isBaked: boolean;
  isExternalDense?: boolean;
}

export interface ReconciledTransformControlRow {
  spec: TransformControlSpec;
  componentIndex: number | null;
  value: unknown;
  isTimeVarying: boolean;
  keyCount: number;
  anchors: ReconciledTransformKeyPoint[];
  segments: ReconciledTransformSegmentView[];
  keyAtPlayhead: ReconciledTransformKeyPoint | null;
}

export const MINI_CURVE_VIEWBOX = {
  width: 36,
  height: 22,
  padX: 4,
  padY: 4,
} as const;

export function clamp01(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(1, val));
}

export function clampTimelineZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.max(1, Math.min(8, zoom));
}

export function clampBezierY(y: number): number {
  if (!Number.isFinite(y)) return 0;
  return Math.max(-1.5, Math.min(2.2, y));
}

export function curvesMatch(a: CurveTuple, b: CurveTuple, eps = 0.005): boolean {
  return (
    Math.abs(a[0] - b[0]) < eps &&
    Math.abs(a[1] - b[1]) < eps &&
    Math.abs(a[2] - b[2]) < eps &&
    Math.abs(a[3] - b[3]) < eps
  );
}

export function formatRulerSeconds(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  if (Math.abs(seconds - Math.round(seconds)) < 1e-4) {
    const whole = Math.max(0, Math.round(seconds));
    const mins = Math.floor(whole / 60);
    const secs = whole % 60;
    return `${mins}:${String(secs).padStart(2, '0')}`;
  }
  const mins = Math.floor(seconds / 60);
  const rem = seconds - mins * 60;
  if (mins === 0) {
    return `${Number(rem.toFixed(2))}s`;
  }
  return `${mins}:${rem.toFixed(1).padStart(4, '0')}`;
}

const NICE_TIME_STEPS = [
  0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600,
];

export function generateRulerTicks(opts: {
  durationSeconds: number;
  zoom?: number;
  maxMajorTicks?: number;
}): CurvesRulerTick[] {
  const duration = opts.durationSeconds;
  const zoom = clampTimelineZoom(opts.zoom ?? 1);

  if (!Number.isFinite(duration) || duration <= 0) {
    return [{ ratio: 0, seconds: 0, label: '0:00', isMajor: true }];
  }

  const targetMajors = Math.max(2, Math.min(40, opts.maxMajorTicks ?? Math.round(5 * zoom)));
  let step = NICE_TIME_STEPS[NICE_TIME_STEPS.length - 1];
  for (const candidate of NICE_TIME_STEPS) {
    if (duration / candidate <= targetMajors) {
      step = candidate;
      break;
    }
  }

  const minorStep = step / 2;
  const ticks: CurvesRulerTick[] = [];
  const majorRatios: number[] = [];

  const maxSteps = Math.floor(duration / step + 1e-6);
  for (let i = 0; i <= maxSteps; i++) {
    const sec = Math.min(duration, Number((i * step).toFixed(4)));
    const ratio = clamp01(sec / duration);
    if (majorRatios.some((r) => Math.abs(r - ratio) < 1e-4)) continue;
    majorRatios.push(ratio);
    ticks.push({
      ratio,
      seconds: sec,
      label: formatRulerSeconds(sec),
      isMajor: true,
    });
  }

  const maxMinor = Math.floor(duration / minorStep + 1e-6);
  for (let i = 1; i <= maxMinor; i++) {
    const sec = Math.min(duration, Number((i * minorStep).toFixed(4)));
    const ratio = clamp01(sec / duration);
    if (majorRatios.some((r) => Math.abs(r - ratio) < 1e-4)) continue;
    ticks.push({
      ratio,
      seconds: sec,
      label: '',
      isMajor: false,
    });
  }

  ticks.sort((a, b) => a.ratio - b.ratio);
  return ticks;
}

function parseLocaleNumericString(raw: string, unitRe: RegExp): number | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(unitRe, '').trim().replace(/\s+/g, '').replace(',', '.');
  if (!cleaned || cleaned === '-' || cleaned === '.' || cleaned === '-.') return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

export function formatPositionPixels(
  value: unknown,
  seqWidth = 1920,
  seqHeight = 1080,
): [number, number] {
  const [px, py] = normalizedPointToPixels(value, seqWidth, seqHeight);
  return [Math.round(px), Math.round(py)];
}

export function parsePositionAxisInput(raw: string): number | null {
  return parseLocaleNumericString(raw, /px/gi);
}

export function buildNormalizedPositionFromAxisEdit(
  currentValue: unknown,
  axis: 'x' | 'y',
  pixelValue: number,
  seqWidth = 1920,
  seqHeight = 1080,
): [number, number] {
  const [curX, curY] = normalizedPointToPixels(currentValue, seqWidth, seqHeight);
  const nextX = axis === 'x' && Number.isFinite(pixelValue) ? pixelValue : curX;
  const nextY = axis === 'y' && Number.isFinite(pixelValue) ? pixelValue : curY;
  return pixelsToNormalizedPoint(nextX, nextY, seqWidth, seqHeight);
}

export function formatScaleDisplay(value: unknown): string {
  const num = Number(value);
  const safe = Number.isFinite(num) ? Math.max(0, num) : 100;
  if (Math.abs(safe - Math.round(safe)) < 0.05) {
    return String(Math.round(safe));
  }
  return safe.toFixed(1);
}

export function parseScaleInput(raw: string): number | null {
  const num = parseLocaleNumericString(raw, /%/g);
  if (num === null) return null;
  return Math.max(0, Math.min(10000, num));
}

export function formatRotationDisplay(value: unknown): string {
  const num = Number(value);
  const safe = Number.isFinite(num) ? num : 0;
  const normalizedZero = Math.abs(safe) < 0.05 ? 0 : safe;
  return `${normalizedZero.toFixed(1).replace('.', ',')}°`;
}

export function parseRotationInput(raw: string): number | null {
  return parseLocaleNumericString(raw, /°/g);
}

export function formatOpacityDisplay(value: unknown): string {
  const num = Number(value);
  const safe = Number.isFinite(num) ? Math.max(0, Math.min(100, num)) : 100;
  if (Math.abs(safe - Math.round(safe)) < 0.05) {
    return `${Math.round(safe)}%`;
  }
  return `${safe.toFixed(1)}%`;
}

export function parseOpacityInput(raw: string): number | null {
  const num = parseLocaleNumericString(raw, /%/g);
  if (num === null) return null;
  return Math.max(0, Math.min(100, num));
}

export function resolveHeaderTimecode(clipEffectsState: ClipEffectsSelectionState | null): string {
  if (
    clipEffectsState?.playheadSequenceTimecode &&
    clipEffectsState.playheadSequenceTimecode.trim().length > 0
  ) {
    return clipEffectsState.playheadSequenceTimecode;
  }
  if (!clipEffectsState?.clipNodeId) {
    return '00:00:00:00';
  }
  const duration = Math.max(0, clipEffectsState.durationSeconds || 0);
  const ratio = clamp01(clipEffectsState.playheadRatio ?? 0);
  const fps = clipEffectsState.fps > 0 ? clipEffectsState.fps : 30;
  const ticks = Math.round(duration * ratio * TICKS_PER_SECOND);
  return formatTicksToTimecode(ticks, fps);
}

function sanitizeControlValue(spec: TransformControlSpec, rawValue: unknown): unknown {
  if (spec.kind === 'point2d') {
    if (Array.isArray(rawValue) && rawValue.length >= 2) {
      const x = Number(rawValue[0]);
      const y = Number(rawValue[1]);
      return [
        Number.isFinite(x) ? x : 0.5,
        Number.isFinite(y) ? y : 0.5,
      ];
    }
    return spec.defaultValue;
  }
  const n = Number(rawValue);
  return Number.isFinite(n) ? n : spec.defaultValue;
}

export function buildTransformControlRows(opts: {
  clipEffectsState: ClipEffectsSelectionState | null;
  activeTransform: ClipEffectComponentInfo | null;
  curveMetaByClip: Record<string, CurveSegmentMetaRecord>;
}): ReconciledTransformControlRow[] {
  const { clipEffectsState, activeTransform, curveMetaByClip } = opts;
  const clipNodeId = clipEffectsState?.clipNodeId ?? null;
  const duration = clipEffectsState?.durationSeconds ?? 0;
  const fps = clipEffectsState?.fps && clipEffectsState.fps > 0 ? clipEffectsState.fps : 30;
  const playheadRatio = clamp01(clipEffectsState?.playheadRatio ?? 0);
  const frameTolRatio =
    duration > 0 && fps > 0 ? Math.min(0.03, 0.75 / (duration * fps)) : 0.015;

  return TRANSFORM_MOTION_CONTROLS.map((spec) => {
    const param = activeTransform?.properties.find((p) => p.paramIndex === spec.paramIndex);
    if (!activeTransform || !param) {
      return {
        spec,
        componentIndex: activeTransform?.componentIndex ?? null,
        value: spec.defaultValue,
        isTimeVarying: false,
        keyCount: 0,
        anchors: [],
        segments: [],
        keyAtPlayhead: null,
      };
    }

    const metaKey = clipNodeId
      ? `${clipNodeId}:${activeTransform.componentIndex}:${spec.paramIndex}`
      : null;
    const metaRecord = metaKey ? curveMetaByClip[metaKey] : undefined;
    const reconciled = reconcileWithExternalDenseCollapse<ReconcilableKeyframe>(
      param.keyframes ?? [],
      metaRecord,
      clipEffectsState?.ticksPerFrame,
    );

    const anchors: ReconciledTransformKeyPoint[] = reconciled.anchors.map((kf) => {
      const ticks = typeof kf.ticks === 'string' && kf.ticks.trim() !== ''
        ? kf.ticks.trim()
        : String(Math.round(kf.ticksNum ?? 0));
      const offsetRatio =
        typeof kf.offsetRatio === 'number' && Number.isFinite(kf.offsetRatio)
          ? kf.offsetRatio
          : duration > 0 && typeof kf.relSeconds === 'number' && Number.isFinite(kf.relSeconds)
            ? kf.relSeconds / duration
            : 0;
      const relSeconds =
        typeof kf.relSeconds === 'number' && Number.isFinite(kf.relSeconds)
          ? kf.relSeconds
          : offsetRatio * duration;
      return {
        ticks,
        offsetRatio,
        clampedRatio: clamp01(offsetRatio),
        outOfTrim: offsetRatio < -0.0005 || offsetRatio > 1.0005,
        relSeconds,
        value: kf.value,
        interp: kf.interp ?? 0,
      };
    });

    const segments: ReconciledTransformSegmentView[] = reconciled.segments.map((seg, i) => {
      const a = anchors[i];
      const b = anchors[i + 1];
      const startRatio = a ? a.offsetRatio : 0;
      const endRatio = b ? b.offsetRatio : startRatio;
      return {
        index: seg.index,
        startTicks: seg.startTicks,
        endTicks: seg.endTicks,
        startRatio,
        endRatio,
        clampedStartRatio: clamp01(startRatio),
        clampedEndRatio: clamp01(endRatio),
        startTimecode: formatRulerSeconds(a ? a.relSeconds : 0),
        endTimecode: formatRulerSeconds(b ? b.relSeconds : 0),
        startValue: seg.startValue,
        endValue: seg.endValue,
        ...(seg.appliedCurve ? { appliedCurve: seg.appliedCurve } : {}),
        ...(seg.isExternalDense ? { isExternalDense: true } : {}),
        isBaked: Boolean(seg.appliedCurve || seg.isExternalDense),
      };
    });

    const keyAtPlayhead =
      anchors.find((a) => Math.abs(a.offsetRatio - playheadRatio) <= frameTolRatio) ?? null;

    return {
      spec,
      componentIndex: activeTransform.componentIndex,
      value: sanitizeControlValue(spec, param.value),
      isTimeVarying: Boolean(param.isTimeVarying),
      keyCount: anchors.length,
      anchors,
      segments,
      keyAtPlayhead,
    };
  });
}

export function resolveDefaultControlId(
  rows: readonly ReconciledTransformControlRow[],
): TransformControlId {
  const withSegments = rows.find((r) => r.segments.length > 0);
  if (withSegments) return withSegments.spec.id;
  const withAnchors = rows.find((r) => r.anchors.length > 0);
  if (withAnchors) return withAnchors.spec.id;
  return 'position';
}

export function resolveDefaultSegmentIndex(
  row: ReconciledTransformControlRow,
  playheadRatio: number,
): number | null {
  if (row.segments.length === 0) return null;
  const ph = clamp01(playheadRatio);

  // Prefer segment strictly enclosing playhead, or starting right at playhead
  for (const seg of row.segments) {
    if (ph >= seg.clampedStartRatio - 1e-4 && ph < seg.clampedEndRatio - 1e-4) {
      return seg.index;
    }
  }
  const exactEnd = row.segments.find((seg) => Math.abs(ph - seg.clampedEndRatio) <= 1e-4);
  if (exactEnd) return exactEnd.index;

  const bakedSeg = row.segments.find((seg) => seg.isBaked);
  if (bakedSeg) return bakedSeg.index;

  return 0;
}

export function buildMiniCurveSvgPath(
  curve: CurveTuple,
  opts: {
    width?: number;
    height?: number;
    padX?: number;
    padY?: number;
    steps?: number;
  } = MINI_CURVE_VIEWBOX,
): string {
  const width = opts.width ?? MINI_CURVE_VIEWBOX.width;
  const height = opts.height ?? MINI_CURVE_VIEWBOX.height;
  const padX = opts.padX ?? MINI_CURVE_VIEWBOX.padX;
  const padY = opts.padY ?? MINI_CURVE_VIEWBOX.padY;
  const steps = Math.max(8, opts.steps ?? 20);

  const evaluate = createCurveEvaluator(curve[0], curve[1], curve[2], curve[3]);
  const ys: number[] = [];
  for (let i = 0; i <= steps; i++) {
    ys.push(evaluate(i / steps));
  }

  const minY = Math.min(0, ...ys);
  const maxY = Math.max(1, ...ys);
  const lo = minY < -0.02 ? minY - 0.08 : -0.08;
  const hi = maxY > 1.02 ? maxY + 0.08 : 1.08;
  const ySpan = Math.max(1e-4, hi - lo);
  const usableW = Math.max(1, width - padX * 2);
  const usableH = Math.max(1, height - padY * 2);

  const parts: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const p = i / steps;
    const x = padX + p * usableW;
    const y = height - padY - ((ys[i] - lo) / ySpan) * usableH;
    parts.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  return parts.join(' ');
}

export interface PillEditDecision {
  shouldCommitValue: boolean;
  committedValue: number | null;
  nextEditing: boolean;
  shouldEndInteraction: boolean;
}

export function resolvePillEditOutcome(opts: {
  action: 'commit' | 'cancel' | 'blur';
  isEditing: boolean;
  ignoreBlur: boolean;
  hasActiveInteraction: boolean;
  draftText: string;
  parseEdit: (raw: string) => number | null;
  min?: number;
  max?: number;
}): PillEditDecision {
  if (!opts.isEditing || (opts.action === 'blur' && opts.ignoreBlur)) {
    return {
      shouldCommitValue: false,
      committedValue: null,
      nextEditing: opts.isEditing,
      shouldEndInteraction: false,
    };
  }

  if (opts.action === 'cancel') {
    return {
      shouldCommitValue: false,
      committedValue: null,
      nextEditing: false,
      shouldEndInteraction: opts.hasActiveInteraction,
    };
  }

  const parsed = opts.parseEdit(opts.draftText);
  if (parsed === null) {
    return {
      shouldCommitValue: false,
      committedValue: null,
      nextEditing: false,
      shouldEndInteraction: opts.hasActiveInteraction,
    };
  }

  let clamped = parsed;
  if (typeof opts.min === 'number' && Number.isFinite(opts.min)) {
    clamped = Math.max(opts.min, clamped);
  }
  if (typeof opts.max === 'number' && Number.isFinite(opts.max)) {
    clamped = Math.min(opts.max, clamped);
  }

  return {
    shouldCommitValue: true,
    committedValue: clamped,
    nextEditing: false,
    shouldEndInteraction: opts.hasActiveInteraction,
  };
}

export interface PendingPillState {
  value: number;
  formatted: string;
  baseDisplay: string;
  scopeKey: string;
  resetToken: number;
  epoch?: number;
}

export function resolvePillDisplayState(opts: {
  editing: boolean;
  draftText: string;
  scrubbing: boolean;
  scrubValue: number | null;
  pendingState: PendingPillState | null;
  numericValue: number;
  displayValue: string;
  scopeKey: string;
  resetToken: number;
  hasError?: boolean;
  formatRawEdit?: (val: number) => string;
}): {
  shownValue: string;
  effectiveNumeric: number;
  activePending: PendingPillState | null;
} {
  const activePending =
    opts.pendingState &&
    !opts.hasError &&
    opts.pendingState.scopeKey === opts.scopeKey &&
    opts.pendingState.resetToken === opts.resetToken &&
    opts.pendingState.baseDisplay === opts.displayValue
      ? opts.pendingState
      : null;

  if (opts.editing) {
    return {
      shownValue: opts.draftText,
      effectiveNumeric: activePending ? activePending.value : opts.numericValue,
      activePending,
    };
  }
  if (opts.scrubbing && opts.scrubValue !== null) {
    return {
      shownValue: opts.formatRawEdit
        ? opts.formatRawEdit(opts.scrubValue)
        : String(opts.scrubValue),
      effectiveNumeric: opts.scrubValue,
      activePending,
    };
  }
  if (activePending) {
    return {
      shownValue: activePending.formatted,
      effectiveNumeric: activePending.value,
      activePending,
    };
  }
  return {
    shownValue: opts.displayValue,
    effectiveNumeric: opts.numericValue,
    activePending: null,
  };
}

export interface DeleteOrUnbakeAction {
  mode: 'keyframe' | 'unbake';
  ticks?: string;
  segmentIndex?: number;
  tooltip: string;
}

export function resolveDeleteOrUnbakeAction(opts: {
  hasVideoClip: boolean;
  componentIndex: number | null;
  selectedAnchorTicks: string | null;
  anchors: readonly ReconciledTransformKeyPoint[];
  keyAtPlayhead: ReconciledTransformKeyPoint | null;
  activeSegment: ReconciledTransformSegmentView | null;
  language?: AlbertLanguage;
}): DeleteOrUnbakeAction | null {
  if (!opts.hasVideoClip || opts.componentIndex === null) return null;
  const lang = opts.language ?? 'pt-BR';

  if (opts.selectedAnchorTicks) {
    const matched = opts.anchors.find((a) => a.ticks === opts.selectedAnchorTicks);
    if (matched) {
      return {
        mode: 'keyframe',
        ticks: matched.ticks,
        tooltip: pickLocale(lang, 'Remove selected keyframe', 'Remover keyframe selecionado'),
      };
    }
  }

  if (opts.keyAtPlayhead && !opts.activeSegment?.isBaked) {
    return {
      mode: 'keyframe',
      ticks: opts.keyAtPlayhead.ticks,
      tooltip: pickLocale(lang, 'Remove keyframe at playhead', 'Remover keyframe no playhead'),
    };
  }

  if (opts.activeSegment?.isBaked) {
    return {
      mode: 'unbake',
      segmentIndex: opts.activeSegment.index,
      tooltip: pickLocale(
        lang,
        'Clear baked segment curve (restore linear)',
        'Limpar curva assada do segmento (restaurar linear)',
      ),
    };
  }

  if (opts.keyAtPlayhead) {
    return {
      mode: 'keyframe',
      ticks: opts.keyAtPlayhead.ticks,
      tooltip: pickLocale(lang, 'Remove keyframe at playhead', 'Remover keyframe no playhead'),
    };
  }

  return null;
}

export type CurvesPaneId = 'inspector' | 'editor';
export type CurvesLayoutMode = 'split' | 'stacked';
/** How much room the preset buttons take from the curve graph: image and name, a row of small images, or none. */
export type CurvesPresetsView = 'full' | 'icons' | 'hidden';

export const CURVES_PRESETS_VIEWS: readonly CurvesPresetsView[] = ['full', 'icons', 'hidden'];

export interface CurvesLayoutPrefs {
  paneOrder: [CurvesPaneId, CurvesPaneId];
  splitRatio: number;
  inspectorRatio: number;
  layoutMode: CurvesLayoutMode;
  /** Absent means 'full'. */
  presetsView?: CurvesPresetsView;
  /** 2 once the wider-timeline defaults were applied; prefs without it may still hold the old defaults. */
  layoutVersion?: number;
}

const CURRENT_LAYOUT_VERSION = 2;

/**
 * Effect Controls gets most of the width and, inside it, the timeline gets more than the parameter column,
 * like having the native Effect Controls and the curve editor open side by side.
 */
export const DEFAULT_CURVES_LAYOUT_PREFS: CurvesLayoutPrefs = {
  paneOrder: ['inspector', 'editor'],
  splitRatio: 0.64,
  inspectorRatio: 0.36,
  layoutMode: 'split',
  layoutVersion: CURRENT_LAYOUT_VERSION,
};

/** The ratios shipped before the wider timeline default; saved prefs that still equal them were never changed by the user. */
const LEGACY_DEFAULT_SPLIT_RATIO = 0.54;
const LEGACY_DEFAULT_INSPECTOR_RATIO = 0.56;

export function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return DEFAULT_CURVES_LAYOUT_PREFS.splitRatio;
  return Math.max(0.28, Math.min(0.8, Number(ratio.toFixed(4))));
}

/** The narrowest each pane can get side by side: the parameters with a sliver of timeline, and the curve graph. */
const PANE_MIN_WIDTH: Record<CurvesPaneId, number> = { inspector: 240, editor: 180 };

/**
 * The fr values add up to 100, not 1: when one column stops at its minimum, a remaining value below 1fr would take only
 * that fraction of the space and leave the rest of the panel empty.
 */
function frPair(ratio: number): [string, string] {
  const first = Number((ratio * 100).toFixed(2));
  return [`${first}fr`, `${Number((100 - first).toFixed(2))}fr`];
}

export function curvesColumnVars(prefs: CurvesLayoutPrefs): Record<string, string> {
  const [a, b] = frPair(prefs.splitRatio);
  return {
    '--curves-col-a': a,
    '--curves-col-b': b,
    '--curves-min-a': `${PANE_MIN_WIDTH[prefs.paneOrder[0]]}px`,
    '--curves-min-b': `${PANE_MIN_WIDTH[prefs.paneOrder[1]]}px`,
  };
}

export function timelineColumnVars(prefs: CurvesLayoutPrefs): Record<string, string> {
  const [inspector, timeline] = frPair(prefs.inspectorRatio);
  return { '--curves-inspector-fr': inspector, '--curves-timeline-fr': timeline };
}

/** Swaps the panes; each one keeps its width. */
export function swapCurvesPanes(prefs: CurvesLayoutPrefs): CurvesLayoutPrefs {
  return {
    ...prefs,
    paneOrder: [prefs.paneOrder[1], prefs.paneOrder[0]],
    splitRatio: clampSplitRatio(1 - prefs.splitRatio),
  };
}

export function clampInspectorRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return DEFAULT_CURVES_LAYOUT_PREFS.inspectorRatio;
  return Math.max(0.26, Math.min(0.76, Number(ratio.toFixed(4))));
}

export function normalizeCurvesLayoutPrefs(raw: unknown): CurvesLayoutPrefs {
  if (!raw || typeof raw !== 'object') {
    return {
      paneOrder: [...DEFAULT_CURVES_LAYOUT_PREFS.paneOrder] as [CurvesPaneId, CurvesPaneId],
      splitRatio: DEFAULT_CURVES_LAYOUT_PREFS.splitRatio,
      inspectorRatio: DEFAULT_CURVES_LAYOUT_PREFS.inspectorRatio,
      layoutMode: DEFAULT_CURVES_LAYOUT_PREFS.layoutMode,
      layoutVersion: CURRENT_LAYOUT_VERSION,
    };
  }
  const obj = raw as Record<string, unknown>;
  let paneOrder: [CurvesPaneId, CurvesPaneId] = [...DEFAULT_CURVES_LAYOUT_PREFS.paneOrder] as [
    CurvesPaneId,
    CurvesPaneId,
  ];
  if (
    Array.isArray(obj.paneOrder) &&
    obj.paneOrder.length === 2 &&
    (obj.paneOrder[0] === 'inspector' || obj.paneOrder[0] === 'editor') &&
    (obj.paneOrder[1] === 'inspector' || obj.paneOrder[1] === 'editor') &&
    obj.paneOrder[0] !== obj.paneOrder[1]
  ) {
    paneOrder = [obj.paneOrder[0], obj.paneOrder[1]];
  }
  const layoutMode: CurvesLayoutMode =
    obj.layoutMode === 'stacked' ? 'stacked' : 'split';
  const splitRatio = clampSplitRatio(
    typeof obj.splitRatio === 'number' ? obj.splitRatio : DEFAULT_CURVES_LAYOUT_PREFS.splitRatio,
  );
  const inspectorRatio = clampInspectorRatio(
    typeof obj.inspectorRatio === 'number'
      ? obj.inspectorRatio
      : DEFAULT_CURVES_LAYOUT_PREFS.inspectorRatio,
  );
  // Prefs written before the marker that still equal the old defaults were never adjusted by the user: upgrade
  // them once. The marker is stored with the prefs, so a value the user picks later is never rewritten.
  const presetsView =
    obj.presetsView === 'icons' || obj.presetsView === 'hidden' ? { presetsView: obj.presetsView as CurvesPresetsView } : {};
  const needsMigration = obj.layoutVersion !== CURRENT_LAYOUT_VERSION;
  if (
    needsMigration &&
    splitRatio === LEGACY_DEFAULT_SPLIT_RATIO &&
    inspectorRatio === LEGACY_DEFAULT_INSPECTOR_RATIO
  ) {
    return {
      paneOrder,
      splitRatio: DEFAULT_CURVES_LAYOUT_PREFS.splitRatio,
      inspectorRatio: DEFAULT_CURVES_LAYOUT_PREFS.inspectorRatio,
      layoutMode,
      ...presetsView,
      layoutVersion: CURRENT_LAYOUT_VERSION,
    };
  }
  return {
    paneOrder,
    splitRatio,
    inspectorRatio,
    layoutMode,
    ...presetsView,
    layoutVersion: CURRENT_LAYOUT_VERSION,
  };
}

export interface AdaptiveCanvasSizeOptions {
  containerWidth: number;
  stageWidth: number;
  editorPaneHeight?: number;
  paneHeaderHeight?: number;
  headerHeight?: number;
  targetPillsHeight?: number;
  presetsHeight?: number;
  footerHeight?: number;
  presetCount?: number;
  addingPreset?: boolean;
  coordsOpen?: boolean;
  layoutMode?: CurvesLayoutMode;
  presetsView?: CurvesPresetsView;
  /** Gaps and paddings around the graph, used when it takes all the room there is. */
  spacingHeight?: number;
}

export interface AdaptiveCanvasSizeResult {
  width: number;
  height: number;
  isWide: boolean;
}

/** Keeps the Bezier graph card compact vertically while preserving generous overshoot headroom. */
export function computeCanvasHeightForWidth(width: number): number {
  return Math.max(120, Math.round(width * 0.86));
}

/**
 * Computes edge-to-edge Bezier SVG dimensions cleanly: width fills the stage without dark side margins,
 * while height adapts independently to the available vertical space of the Curves pane.
 */
export function computeAdaptiveCanvasSize(
  opts: AdaptiveCanvasSizeOptions,
): AdaptiveCanvasSizeResult {
  const isWide = opts.containerWidth >= 640;
  if (!Number.isFinite(opts.stageWidth) || opts.stageWidth <= 0) {
    return {
      width: 260,
      height: computeCanvasHeightForWidth(260),
      isWide,
    };
  }

  // With the presets reduced, the person asked for a larger graph: it takes all the room there is.
  const large = opts.presetsView === 'icons' || opts.presetsView === 'hidden';
  const maxByWidth = Math.max(168, Math.min(large ? 1600 : 620, Math.floor(opts.stageWidth - 10)));
  if (!isWide || opts.layoutMode === 'stacked') {
    const width = Math.max(180, Math.min(large ? 1600 : 520, maxByWidth));
    const height = Math.max(130, Math.min(large ? 460 : 280, Math.round(width * (large ? 1 : 0.78))));
    return {
      width,
      height,
      isWide,
    };
  }

  const width = maxByWidth;
  if (
    typeof opts.editorPaneHeight === 'number' &&
    Number.isFinite(opts.editorPaneHeight) &&
    opts.editorPaneHeight > 0
  ) {
    const paneHeaderH =
      typeof opts.paneHeaderHeight === 'number' && opts.paneHeaderHeight > 0
        ? opts.paneHeaderHeight
        : 24;
    const headerH =
      typeof opts.headerHeight === 'number' && opts.headerHeight > 0 ? opts.headerHeight : 28;
    const pillsH =
      typeof opts.targetPillsHeight === 'number' &&
      Number.isFinite(opts.targetPillsHeight) &&
      opts.targetPillsHeight > 0
        ? opts.targetPillsHeight
        : 0;
    const defaultRows = Math.max(1, Math.ceil((6 + Math.max(0, opts.presetCount ?? 0)) / 5));
    const defaultPresetsH = 48 + (defaultRows - 1) * 44 + (opts.addingPreset ? 42 : 0);
    const presetsH =
      typeof opts.presetsHeight === 'number' && opts.presetsHeight > 0
        ? opts.presetsHeight
        : defaultPresetsH;
    const footerH =
      typeof opts.footerHeight === 'number' && opts.footerHeight > 0 ? opts.footerHeight : 36;
    const reserved = paneHeaderH + headerH + pillsH + presetsH + footerH + (large ? (opts.spacingHeight ?? 20) : 20);
    const availableH = Math.max(132, Math.floor(opts.editorPaneHeight - reserved));
    const maxHeight = large ? availableH : Math.min(320, Math.max(148, Math.round(width * 0.9)));
    return {
      width,
      height: Math.max(132, Math.min(maxHeight, availableH)),
      isWide: true,
    };
  }

  return {
    width,
    height: Math.min(300, computeCanvasHeightForWidth(width)),
    isWide: true,
  };
}

export interface SelectedTargetControlsResult {
  animatedControlIds: TransformControlId[];
  selectedControlIds: TransformControlId[];
}

/**
 * Resolves valid multi-target controls (`>= 2` keyframes) for batch apply/erase,
 * preserving display row order and falling back to the active animated control.
 */
export function resolveSelectedTargetControls(
  rows: readonly ReconciledTransformControlRow[],
  activeControlId: TransformControlId,
  explicitSelectedIds?: readonly TransformControlId[] | null,
): SelectedTargetControlsResult {
  const animatedControlIds = rows
    .filter((row) => row.anchors.length >= 2)
    .map((row) => row.spec.id);
  if (animatedControlIds.length === 0) {
    return {
      animatedControlIds: [],
      selectedControlIds: [],
    };
  }

  const animatedSet = new Set<TransformControlId>(animatedControlIds);
  const explicitSet = new Set<TransformControlId>();
  if (Array.isArray(explicitSelectedIds)) {
    for (const id of explicitSelectedIds) {
      if (animatedSet.has(id)) {
        explicitSet.add(id);
      }
    }
  }

  if (explicitSet.size > 0) {
    return {
      animatedControlIds,
      selectedControlIds: animatedControlIds.filter((id) => explicitSet.has(id)),
    };
  }

  return {
    animatedControlIds,
    selectedControlIds: [animatedSet.has(activeControlId) ? activeControlId : animatedControlIds[0]],
  };
}

/**
 * Returns true when a Transform control row has either an Albert-tracked baked segment
 * or a dense contiguous keyframe run (>= 3 keys, <= 6-frame gaps) that can be collapsed
 * back to its 2 endpoint keyframes.
 */
export function canEraseControlCurve(
  row: ReconciledTransformControlRow,
  playheadRatio?: number,
  ticksPerFrame?: number,
): boolean {
  if (row.componentIndex === null || row.anchors.length < 2) {
    return false;
  }
  if (row.segments.some((seg) => seg.isBaked)) {
    return true;
  }
  return findDenseCurveSpanToUnbake(row.anchors, playheadRatio, ticksPerFrame) !== null;
}

export const MIN_TIMELINE_WINDOW_SPAN = 0.125;

export interface TimelineViewportWindow {
  start: number;
  end: number;
}

/** Normalizes a `[start, end]` timeline viewport slice within `[0, 1]` enforcing min 8x zoom span. */
export function normalizeTimelineWindow(win: TimelineViewportWindow): TimelineViewportWindow {
  let start = Number.isFinite(win.start) ? win.start : 0;
  let end = Number.isFinite(win.end) ? win.end : 1;
  if (start > end) {
    const tmp = start;
    start = end;
    end = tmp;
  }
  start = Math.max(0, Math.min(1 - MIN_TIMELINE_WINDOW_SPAN, start));
  end = Math.min(1, Math.max(start + MIN_TIMELINE_WINDOW_SPAN, end));
  if (end - start < MIN_TIMELINE_WINDOW_SPAN) {
    start = Math.max(0, end - MIN_TIMELINE_WINDOW_SPAN);
  }
  return { start, end };
}

/** Converts normalized visible timeline span into equivalent zoom multiplier (`1..8`). */
export function getTimelineWindowZoom(win: TimelineViewportWindow): number {
  const norm = normalizeTimelineWindow(win);
  return clampTimelineZoom(1 / Math.max(MIN_TIMELINE_WINDOW_SPAN, norm.end - norm.start));
}

/**
 * The window that frames a clip's keyframes (first to last, plus padding) so dragging a key moves it by a small
 * amount per pixel instead of showing the whole clip. Falls back to the full clip when there is nothing to frame
 * or the keys already cover most of it.
 */
export function fitTimelineWindowToRatios(ratios: number[], padFraction = 0.12): TimelineViewportWindow {
  const values = ratios.filter((r) => Number.isFinite(r)).map((r) => Math.max(0, Math.min(1, r)));
  if (values.length < 2) return { start: 0, end: 1 };
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pad = Math.max((max - min) * padFraction, 0.02);
  let start = min - pad;
  let end = max + pad;
  if (end - start < MIN_TIMELINE_WINDOW_SPAN) {
    const mid = (min + max) / 2;
    start = mid - MIN_TIMELINE_WINDOW_SPAN / 2;
    end = mid + MIN_TIMELINE_WINDOW_SPAN / 2;
  }
  if (start < 0) {
    end -= start;
    start = 0;
  }
  if (end > 1) {
    start -= end - 1;
    end = 1;
  }
  start = Math.max(0, start);
  if (end - start >= 0.85) return { start: 0, end: 1 };
  return { start: Number(start.toFixed(4)), end: Number(end.toFixed(4)) };
}

/** Pans the visible timeline window horizontally by `deltaRatio` while preserving zoom span. */
export function panTimelineWindow(
  initial: TimelineViewportWindow,
  deltaRatio: number,
): TimelineViewportWindow {
  const norm = normalizeTimelineWindow(initial);
  const span = norm.end - norm.start;
  const delta = Number.isFinite(deltaRatio) ? deltaRatio : 0;
  const nextStart = Math.max(0, Math.min(1 - span, norm.start + delta));
  return {
    start: nextStart,
    end: Math.min(1, nextStart + span),
  };
}

/** Moves the left handle (`○`) of the timeline pan/zoom bar while keeping the right edge anchored. */
export function resizeTimelineWindowStart(
  initial: TimelineViewportWindow,
  deltaRatio: number,
): TimelineViewportWindow {
  const norm = normalizeTimelineWindow(initial);
  const delta = Number.isFinite(deltaRatio) ? deltaRatio : 0;
  const anchorEnd = norm.end;
  const nextStart = Math.max(0, Math.min(anchorEnd - MIN_TIMELINE_WINDOW_SPAN, norm.start + delta));
  return {
    start: nextStart,
    end: anchorEnd,
  };
}

/** Moves the right handle (`○`) of the timeline pan/zoom bar while keeping the left edge anchored. */
export function resizeTimelineWindowEnd(
  initial: TimelineViewportWindow,
  deltaRatio: number,
): TimelineViewportWindow {
  const norm = normalizeTimelineWindow(initial);
  const delta = Number.isFinite(deltaRatio) ? deltaRatio : 0;
  const anchorStart = norm.start;
  const nextEnd = Math.min(1, Math.max(anchorStart + MIN_TIMELINE_WINDOW_SPAN, norm.end + delta));
  return {
    start: anchorStart,
    end: nextEnd,
  };
}

/**
 * Zooms the visible timeline window by `zoomFactor` (> 1 zooms in, < 1 zooms out),
 * keeping `anchorRatio` (the playhead needle) pinned at its horizontal screen position
 * when visible, or centering on `anchorRatio` when zooming in while offscreen.
 */
export function zoomTimelineWindowAtAnchor(
  win: TimelineViewportWindow,
  zoomFactor: number,
  anchorRatio: number,
): TimelineViewportWindow {
  const norm = normalizeTimelineWindow(win);
  const span = norm.end - norm.start;
  const factor = Number.isFinite(zoomFactor) && zoomFactor > 0 ? zoomFactor : 1;
  if (Math.abs(factor - 1) <= 1e-6) return norm;

  const nextSpan = Math.max(MIN_TIMELINE_WINDOW_SPAN, Math.min(1, span / factor));
  if (nextSpan >= 0.9999) {
    return { start: 0, end: 1 };
  }

  const target = clamp01(anchorRatio);
  const isAnchorVisible = target >= norm.start - 1e-6 && target <= norm.end + 1e-6;
  if (isAnchorVisible) {
    const localFrac = clamp01((target - norm.start) / Math.max(MIN_TIMELINE_WINDOW_SPAN, span));
    const nextStart = Math.max(0, Math.min(1 - nextSpan, target - localFrac * nextSpan));
    return normalizeTimelineWindow({
      start: nextStart,
      end: nextStart + nextSpan,
    });
  }

  // When playhead is outside the current zoomed slice: zooming in focuses back onto the needle,
  // whereas zooming out expands from the current viewport center.
  const pivot = nextSpan < span ? target : (norm.start + norm.end) * 0.5;
  const nextStart = Math.max(0, Math.min(1 - nextSpan, pivot - nextSpan * 0.5));
  return normalizeTimelineWindow({
    start: nextStart,
    end: nextStart + nextSpan,
  });
}

/**
 * Resizes either edge handle (`'start'` or `'end'`) of the timeline pan/zoom bar while
 * keeping `anchorRatio` (the playhead needle) anchored proportionally when it sits strictly
 * inside the current viewport window, falling back to single-edge resize otherwise.
 */
export function resizeTimelineWindowEdgeAnchored(
  initial: TimelineViewportWindow,
  edge: 'start' | 'end',
  deltaRatio: number,
  anchorRatio?: number,
): TimelineViewportWindow {
  const norm = normalizeTimelineWindow(initial);
  const span = norm.end - norm.start;
  const delta = Number.isFinite(deltaRatio) ? deltaRatio : 0;
  const fallback =
    edge === 'start'
      ? resizeTimelineWindowStart(norm, delta)
      : resizeTimelineWindowEnd(norm, delta);

  if (typeof anchorRatio !== 'number' || !Number.isFinite(anchorRatio)) {
    return fallback;
  }

  const target = clamp01(anchorRatio);
  const interiorPad = Math.max(1e-4, span * 0.02);
  if (target <= norm.start + interiorPad || target >= norm.end - interiorPad) {
    return fallback;
  }

  const anchorFrac = (target - norm.start) / span;
  const remFrac = 1 - anchorFrac;

  if (edge === 'start') {
    const rawNextStart = norm.start + delta;
    if (rawNextStart >= target - 1e-6) {
      const nextStart = Math.max(
        0,
        Math.min(1 - MIN_TIMELINE_WINDOW_SPAN, target - anchorFrac * MIN_TIMELINE_WINDOW_SPAN),
      );
      return normalizeTimelineWindow({
        start: nextStart,
        end: nextStart + MIN_TIMELINE_WINDOW_SPAN,
      });
    }
    const rawSpan = (target - rawNextStart) / anchorFrac;
    const clampedSpan = Math.max(MIN_TIMELINE_WINDOW_SPAN, Math.min(1, rawSpan));
    const nextStart = Math.max(0, Math.min(target - anchorFrac * MIN_TIMELINE_WINDOW_SPAN, rawNextStart));
    const rawEnd = Math.max(rawNextStart + clampedSpan, rawNextStart + rawSpan);
    const nextEnd = Math.min(1, Math.max(nextStart + MIN_TIMELINE_WINDOW_SPAN, rawEnd));
    return normalizeTimelineWindow({ start: nextStart, end: nextEnd });
  }

  const rawNextEnd = norm.end + delta;
  if (rawNextEnd <= target + 1e-6) {
    const nextStart = Math.max(
      0,
      Math.min(1 - MIN_TIMELINE_WINDOW_SPAN, target - anchorFrac * MIN_TIMELINE_WINDOW_SPAN),
    );
    return normalizeTimelineWindow({
      start: nextStart,
      end: nextStart + MIN_TIMELINE_WINDOW_SPAN,
    });
  }
  const rawSpan = (rawNextEnd - target) / remFrac;
  const clampedSpan = Math.max(MIN_TIMELINE_WINDOW_SPAN, Math.min(1, rawSpan));
  const nextEnd = Math.min(1, Math.max(target + remFrac * MIN_TIMELINE_WINDOW_SPAN, rawNextEnd));
  const rawStart = Math.min(rawNextEnd - clampedSpan, rawNextEnd - rawSpan);
  const nextStart = Math.max(0, Math.min(nextEnd - MIN_TIMELINE_WINDOW_SPAN, rawStart));
  return normalizeTimelineWindow({ start: nextStart, end: nextEnd });
}

/** Centers the current zoomed window around `centerRatio` while clamping to `[0, 1]`. */
export function panTimelineWindowToCenter(
  initial: TimelineViewportWindow,
  centerRatio: number,
): TimelineViewportWindow {
  const norm = normalizeTimelineWindow(initial);
  const span = norm.end - norm.start;
  const targetCenter = clamp01(centerRatio);
  const nextStart = Math.max(0, Math.min(1 - span, targetCenter - span / 2));
  return {
    start: nextStart,
    end: Math.min(1, nextStart + span),
  };
}

/** Pans a zoomed viewport window if needed so `ratio` sits comfortably inside the visible span. */
export function revealRatioInTimelineWindow(
  win: TimelineViewportWindow,
  ratio: number,
  marginRatio = 0.08,
): TimelineViewportWindow {
  const norm = normalizeTimelineWindow(win);
  const span = norm.end - norm.start;
  if (span >= 0.999) return norm;
  const target = clamp01(ratio);
  const pad = Math.min(span * 0.25, Math.max(0, marginRatio * span));
  if (target >= norm.start + pad && target <= norm.end - pad) {
    return norm;
  }
  if (target < norm.start + pad) {
    const nextStart = Math.max(0, Math.min(1 - span, target - pad));
    return { start: nextStart, end: Math.min(1, nextStart + span) };
  }
  const nextEnd = Math.min(1, Math.max(span, target + pad));
  return { start: Math.max(0, nextEnd - span), end: nextEnd };
}

export interface KeyframeNavigationTargets {
  prevAnchor: ReconciledTransformKeyPoint | null;
  nextAnchor: ReconciledTransformKeyPoint | null;
  atPlayhead: ReconciledTransformKeyPoint | null;
}

/**
 * Resolves the closest previous and next logical anchor keyframes relative to `playheadRatio`,
 * excluding any anchor currently snapped under the playhead (`keyAtPlayhead`).
 */
export function resolveRowKeyframeNavigation(opts: {
  anchors: readonly ReconciledTransformKeyPoint[];
  keyAtPlayhead: ReconciledTransformKeyPoint | null;
  playheadRatio: number;
}): KeyframeNavigationTargets {
  const anchors = opts.anchors;
  if (!anchors || anchors.length === 0) {
    return { prevAnchor: null, nextAnchor: null, atPlayhead: null };
  }

  const ph = clamp01(opts.playheadRatio);
  const eps = 1e-6;
  const atIdx = opts.keyAtPlayhead
    ? anchors.findIndex((a) => a.ticks === opts.keyAtPlayhead!.ticks)
    : -1;

  let prevAnchor: ReconciledTransformKeyPoint | null = null;
  const prevEnd = atIdx >= 0 ? atIdx : anchors.length;
  for (let i = prevEnd - 1; i >= 0; i--) {
    if (anchors[i].clampedRatio < ph - eps) {
      prevAnchor = anchors[i];
      break;
    }
  }

  let nextAnchor: ReconciledTransformKeyPoint | null = null;
  const nextStart = atIdx >= 0 ? atIdx + 1 : 0;
  for (let i = nextStart; i < anchors.length; i++) {
    if (anchors[i].clampedRatio > ph + eps) {
      nextAnchor = anchors[i];
      break;
    }
  }

  return {
    prevAnchor,
    nextAnchor,
    atPlayhead: atIdx >= 0 ? anchors[atIdx] : opts.keyAtPlayhead,
  };
}

export interface MarqueeSelectionRect {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
}

export interface MarqueeLaneGeometry {
  controlId: TransformControlId;
  top: number;
  bottom: number;
  anchors: readonly ReconciledTransformKeyPoint[];
}

export interface MarqueeSelectionResult {
  controlIds: TransformControlId[];
  anchorTicksByControl: Partial<Record<TransformControlId, string[]>>;
  primaryControlId: TransformControlId | null;
  primaryAnchorTicks: string | null;
}

/**
 * Computes which property lanes and anchor keyframe diamonds fall inside a 2D marquee rectangle.
 */
export function computeMarqueeSelectedAnchors(opts: {
  rect: MarqueeSelectionRect;
  timelineWidth: number;
  lanes: readonly MarqueeLaneGeometry[];
  hitPadPx?: number;
}): MarqueeSelectionResult {
  const { rect, timelineWidth, lanes } = opts;
  const hitPadPx = typeof opts.hitPadPx === 'number' && opts.hitPadPx >= 0 ? opts.hitPadPx : 5;
  if (!Number.isFinite(timelineWidth) || timelineWidth <= 0 || lanes.length === 0) {
    return {
      controlIds: [],
      anchorTicksByControl: {},
      primaryControlId: null,
      primaryAnchorTicks: null,
    };
  }

  const left = Math.min(rect.startX, rect.currentX);
  const right = Math.max(rect.startX, rect.currentX);
  const top = Math.min(rect.startY, rect.currentY);
  const bottom = Math.max(rect.startY, rect.currentY);

  const controlIds: TransformControlId[] = [];
  const anchorTicksByControl: Partial<Record<TransformControlId, string[]>> = {};
  let primaryControlId: TransformControlId | null = null;
  let primaryAnchorTicks: string | null = null;

  for (const lane of lanes) {
    if (lane.bottom < top || lane.top > bottom) continue;
    if (!lane.anchors || lane.anchors.length === 0) continue;

    const matchedTicks: string[] = [];
    for (const anchor of lane.anchors) {
      const x = clamp01(anchor.clampedRatio) * timelineWidth;
      if (x >= left - hitPadPx && x <= right + hitPadPx) {
        matchedTicks.push(anchor.ticks);
      }
    }

    if (matchedTicks.length > 0) {
      controlIds.push(lane.controlId);
      anchorTicksByControl[lane.controlId] = matchedTicks;
      if (!primaryControlId) {
        primaryControlId = lane.controlId;
        primaryAnchorTicks = matchedTicks[0];
      }
    }
  }

  return {
    controlIds,
    anchorTicksByControl,
    primaryControlId,
    primaryAnchorTicks,
  };
}
