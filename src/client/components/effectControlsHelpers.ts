import { valuesMatch } from '../../shared/curvesTransform';
import type {
  ClipEffectComponentInfo,
  ClipEffectParamInfo,
} from '../../shared/types';

export interface EffectParamResetSpec {
  paramIndex: number;
  kind: string;
  value?: unknown;
  colorValue?: [number, number, number, number];
}

export interface ParsedEffectKeyframeId {
  componentIndex: number;
  paramIndex: number;
  ticks: string;
}

export function makeEffectKeyframeId(
  componentIndex: number,
  paramIndex: number,
  ticks: string,
): string {
  return `${componentIndex}:${paramIndex}:${String(ticks)}`;
}

export function parseEffectKeyframeId(id: string): ParsedEffectKeyframeId | null {
  const firstSep = id.indexOf(':');
  if (firstSep < 0) return null;
  const secondSep = id.indexOf(':', firstSep + 1);
  if (secondSep < 0) return null;
  const compIdx = Number(id.slice(0, firstSep));
  const paramIdx = Number(id.slice(firstSep + 1, secondSep));
  const ticks = id.slice(secondSep + 1);
  if (!Number.isInteger(compIdx) || !Number.isInteger(paramIdx) || !ticks) {
    return null;
  }
  return { componentIndex: compIdx, paramIndex: paramIdx, ticks };
}

export function toggleEffectKeyframeSelection(
  currentIds: readonly string[],
  targetId: string,
  additive: boolean,
): string[] {
  if (!targetId) return [...currentIds];
  if (!additive) {
    return [targetId];
  }
  if (currentIds.includes(targetId)) {
    return currentIds.filter((id) => id !== targetId);
  }
  return [...currentIds, targetId];
}

export function pruneValidEffectKeyframeIds(
  selectedIds: readonly string[],
  components: readonly ClipEffectComponentInfo[] | undefined,
): string[] {
  if (selectedIds.length === 0 || !components || components.length === 0) return [];
  const validSet = new Set<string>();
  for (const comp of components) {
    for (const param of comp.properties) {
      for (const kf of param.keyframes ?? []) {
        if (kf.ticks != null && String(kf.ticks).length > 0) {
          validSet.add(makeEffectKeyframeId(comp.componentIndex, param.paramIndex, String(kf.ticks)));
        }
      }
    }
  }
  return selectedIds.filter((id) => validSet.has(id));
}

export function isKeyboardEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: unknown; isContentEditable?: unknown; closest?: (s: string) => unknown };
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable === true) return true;
  if (typeof el.closest === 'function') {
    if (el.closest('[contenteditable="true"], .cmdbar-backdrop, .modal-backdrop')) {
      return true;
    }
  }
  return false;
}

export function inferEffectParamBounds(
  name: string,
  val: number,
  minValue?: number,
  maxValue?: number,
): { min: number; max: number; step: number } {
  if (
    typeof minValue === 'number' &&
    typeof maxValue === 'number' &&
    Number.isFinite(minValue) &&
    Number.isFinite(maxValue) &&
    maxValue > minValue
  ) {
    const span = maxValue - minValue;
    return { min: minValue, max: maxValue, step: span <= 5 ? 0.05 : span <= 50 ? 0.5 : 1 };
  }
  const n = name.toLowerCase();
  if (/opacity|feather|blend|strength|opacidade/.test(n)) return { min: 0, max: 100, step: 0.5 };
  if (/scale|escala|dimensionar/.test(n)) {
    return { min: 0, max: Math.max(300, Math.ceil(val * 1.5)), step: 0.5 };
  }
  if (/rotation|angle|hue|phase|twirl|tilt|yaw|pitch|roll|rota/.test(n)) {
    return { min: -360, max: 360, step: 0.5 };
  }
  if (/skew|inclina/.test(n)) return { min: -70, max: 70, step: 0.5 };
  if (/blur|radius|soft|size|glow|spread|dist|crop|corte|desfoque/.test(n)) {
    return { min: 0, max: Math.max(200, Math.ceil(val * 2)), step: 0.5 };
  }
  if (/bright|contrast|expos|highl|shadow|satur|vibran|temp|tint/.test(n)) {
    return { min: -100, max: 100, step: 0.5 };
  }
  const min = Math.min(0, Math.floor(val - 50));
  const max = Math.max(100, Math.ceil(val * 2 + 50));
  return { min, max, step: 0.5 };
}

function clampToParamRange(val: number, param: ClipEffectParamInfo): number {
  let next = val;
  if (typeof param.minValue === 'number' && Number.isFinite(param.minValue)) {
    next = Math.max(param.minValue, next);
  }
  if (typeof param.maxValue === 'number' && Number.isFinite(param.maxValue)) {
    next = Math.min(param.maxValue, next);
  }
  return next;
}

function resolveMotionKnownResetSpec(param: ClipEffectParamInfo): EffectParamResetSpec | null {
  if (param.kind === 'opaque') return null;
  switch (param.paramIndex) {
    case 0: // Position
    case 5: // Anchor Point
      return { paramIndex: param.paramIndex, kind: 'point2d', value: [0.5, 0.5] };
    case 1: // Scale / Escala / Dimensionar
    case 2: // Scale Width / Dimensionar largura
      return { paramIndex: param.paramIndex, kind: 'number', value: 100 };
    case 3: // Uniform Scale (displayName is ' ' in Premiere EN!)
      return { paramIndex: param.paramIndex, kind: 'boolean', value: true };
    case 4: // Rotation
    case 6: // Anti-flicker Filter
    case 7: // Crop Left
    case 8: // Crop Top
    case 9: // Crop Right
    case 10: // Crop Bottom
      return { paramIndex: param.paramIndex, kind: 'number', value: 0 };
    default:
      return null;
  }
}

function resolveTransformKnownResetSpec(param: ClipEffectParamInfo): EffectParamResetSpec | null {
  if (param.kind === 'opaque') return null;
  switch (param.paramIndex) {
    case 0: // Anchor Point
    case 1: // Position
      return { paramIndex: param.paramIndex, kind: 'point2d', value: [0.5, 0.5] };
    case 2: // Uniform Scale
      return { paramIndex: param.paramIndex, kind: 'boolean', value: true };
    case 3: // Scale Height / Dimensionar altura
    case 4: // Scale Width / Dimensionar largura
    case 8: // Opacity / Opacidade
      return { paramIndex: param.paramIndex, kind: 'number', value: 100 };
    case 5: // Skew
    case 6: // Skew Axis
    case 7: // Rotation
    case 10: // Shutter Angle
    case 11: // Sampling
      return { paramIndex: param.paramIndex, kind: 'number', value: 0 };
    case 9: // Use Composition's Shutter Angle
      return { paramIndex: param.paramIndex, kind: 'boolean', value: false };
    default:
      return null;
  }
}

/**
 * True for the point2d params Premiere stores as 0..1 of the sequence frame (0.5 = centre):
 * Motion Position/Anchor and Transform Anchor/Position. Matched by index so it works in every UI
 * language. Every other point2d (e.g. Graphic Parameters Position, Rounded Crop Offset) is raw.
 */
export function isNormalizedFramePoint(
  matchName: string,
  paramIndex: number,
  kind: ClipEffectParamInfo['kind'],
): boolean {
  if (kind !== 'point2d') return false;
  if (matchName === 'AE.ADBE Motion') return paramIndex === 0 || paramIndex === 5;
  if (matchName === 'AE.ADBE Geometry2') return paramIndex === 0 || paramIndex === 1;
  return false;
}

/**
 * Opacity > Blend Mode, calibrated live in Premiere (native Effect Controls label read after setting each
 * value on a test clip). The stored value is the row index of Premiere's menu with its separators
 * counted, so 2, 8, 14, 22 and 27 are separators and 32+ falls back to Normal.
 */
export const BLEND_MODE_OPTIONS: ReadonlyArray<{ value: number; label: string; groupStart?: boolean }> = [
  { value: 0, label: 'Normal' },
  { value: 1, label: 'Dissolve' },
  { value: 3, label: 'Darken', groupStart: true },
  { value: 4, label: 'Multiply' },
  { value: 5, label: 'Color Burn' },
  { value: 6, label: 'Linear Burn' },
  { value: 7, label: 'Darker Color' },
  { value: 9, label: 'Lighten', groupStart: true },
  { value: 10, label: 'Screen' },
  { value: 11, label: 'Color Dodge' },
  { value: 12, label: 'Linear Dodge (Add)' },
  { value: 13, label: 'Lighter Color' },
  { value: 15, label: 'Overlay', groupStart: true },
  { value: 16, label: 'Soft Light' },
  { value: 17, label: 'Hard Light' },
  { value: 18, label: 'Vivid Light' },
  { value: 19, label: 'Linear Light' },
  { value: 20, label: 'Pin Light' },
  { value: 21, label: 'Hard Mix' },
  { value: 23, label: 'Difference', groupStart: true },
  { value: 24, label: 'Exclusion' },
  { value: 25, label: 'Subtract' },
  { value: 26, label: 'Divide' },
  { value: 28, label: 'Hue', groupStart: true },
  { value: 29, label: 'Saturation' },
  { value: 30, label: 'Color' },
  { value: 31, label: 'Luminosity' },
];

/** The real blend mode is Opacity's param 2; param 1 is a second param with the same display name. */
export function isOpacityBlendModeParam(
  matchName: string,
  paramIndex: number,
  kind: ClipEffectParamInfo['kind'],
): boolean {
  return matchName === 'AE.ADBE Opacity' && paramIndex === 2 && kind === 'number';
}

/** The duplicate "Blend Mode" (param 1, value 18 on a Normal clip) that Premiere's own panel never shows. */
export function isHiddenDuplicateBlendParam(matchName: string, paramIndex: number): boolean {
  return matchName === 'AE.ADBE Opacity' && paramIndex === 1;
}

function isBlendModeParamName(displayName: string): boolean {
  const n = displayName.trim().toLowerCase();
  return n === 'blend mode' || n === 'modo de mesclagem' || n === 'modo de fusao' || n === 'modo de fusão';
}

export function inferEffectParamResetSpec(
  param: ClipEffectParamInfo,
  component?: Pick<ClipEffectComponentInfo, 'matchName' | 'displayName'>,
  baselineParam?: ClipEffectParamInfo,
): EffectParamResetSpec | null {
  if (param.kind === 'opaque') return null;
  const match = String(component?.matchName || '');
  const compName = String(component?.displayName || '').trim().toLowerCase();

  if (match === 'AE.ADBE Motion' || compName === 'motion' || compName === 'movimento') {
    const knownMotion = resolveMotionKnownResetSpec(param);
    if (knownMotion) return knownMotion;
  }

  if (
    match === 'AE.ADBE Geometry2' ||
    compName === 'transform' ||
    compName === 'transformar' ||
    compName === 'transformacao' ||
    compName === 'transformação'
  ) {
    const knownTransform = resolveTransformKnownResetSpec(param);
    if (knownTransform) return knownTransform;
  }

  if (match === 'AE.ADBE Opacity' || compName === 'opacity' || compName === 'opacidade') {
    if (param.paramIndex === 0 && param.kind === 'number') {
      return { paramIndex: param.paramIndex, kind: 'number', value: 100 };
    }
    if (isBlendModeParamName(param.displayName)) {
      return { paramIndex: param.paramIndex, kind: param.kind, value: 0 };
    }
  }

  // For 3rd-party or audio effects, prefer captured baseline before Albert touched it
  if (
    baselineParam &&
    baselineParam.kind === param.kind &&
    !baselineParam.isTimeVarying &&
    (baselineParam.keyframes?.length ?? 0) === 0
  ) {
    if (param.kind === 'color' && Array.isArray(baselineParam.colorValue)) {
      return {
        paramIndex: param.paramIndex,
        kind: 'color',
        colorValue: [
          baselineParam.colorValue[0],
          baselineParam.colorValue[1],
          baselineParam.colorValue[2],
          baselineParam.colorValue[3],
        ],
      };
    }
    if (baselineParam.value !== undefined && baselineParam.value !== null) {
      return {
        paramIndex: param.paramIndex,
        kind: param.kind,
        value: Array.isArray(baselineParam.value) ? [...baselineParam.value] : baselineParam.value,
      };
    }
  }

  if (param.kind === 'boolean') {
    const n = param.displayName.trim().toLowerCase();
    const defBool = /uniform|comp|utilizar/.test(n) || n === '';
    return { paramIndex: param.paramIndex, kind: 'boolean', value: defBool };
  }
  if (param.kind === 'point2d') {
    return { paramIndex: param.paramIndex, kind: 'point2d', value: [0.5, 0.5] };
  }
  if (param.kind === 'color') {
    return { paramIndex: param.paramIndex, kind: 'color', colorValue: [255, 255, 255, 255] };
  }

  const n = param.displayName.toLowerCase();
  if (/scale|opacity|opacidade|escala|dimensionar/.test(n)) {
    return { paramIndex: param.paramIndex, kind: 'number', value: clampToParamRange(100, param) };
  }
  if (/gamma/.test(n)) {
    return { paramIndex: param.paramIndex, kind: 'number', value: clampToParamRange(1, param) };
  }
  return { paramIndex: param.paramIndex, kind: 'number', value: clampToParamRange(0, param) };
}

function findUniformScaleIndices(component: ClipEffectComponentInfo): {
  uniformIdx: number | null;
  scaleWidthIdx: number | null;
} {
  const m = String(component.matchName || '');
  const d = String(component.displayName || '').trim().toLowerCase();
  if (m === 'AE.ADBE Motion' || d === 'motion' || d === 'movimento') {
    return { uniformIdx: 3, scaleWidthIdx: 2 };
  }
  if (
    m === 'AE.ADBE Geometry2' ||
    d === 'transform' ||
    d === 'transformar' ||
    d === 'transformacao' ||
    d === 'transformação'
  ) {
    return { uniformIdx: 2, scaleWidthIdx: 4 };
  }
  return { uniformIdx: null, scaleWidthIdx: null };
}

export function buildComponentResetParams(
  component: ClipEffectComponentInfo,
  baselineComp?: ClipEffectComponentInfo,
): EffectParamResetSpec[] {
  const { uniformIdx, scaleWidthIdx } = findUniformScaleIndices(component);
  const uniformParam =
    uniformIdx !== null
      ? component.properties.find((p) => p.paramIndex === uniformIdx)
      : undefined;
  const isUniformNow = uniformParam === undefined ? true : Boolean(uniformParam.value);

  const baselineMap = new Map<number, ClipEffectParamInfo>();
  if (baselineComp) {
    for (const bp of baselineComp.properties) {
      baselineMap.set(bp.paramIndex, bp);
    }
  }

  const out: EffectParamResetSpec[] = [];
  const deferredUniform: EffectParamResetSpec[] = [];

  for (const param of component.properties) {
    if (param.kind === 'opaque') continue;
    // Do not blindly mutate Opacity's dual Blend Mode unless explicitly targeted
    if (component.matchName === 'AE.ADBE Opacity' && isBlendModeParamName(param.displayName)) {
      continue;
    }

    const hadKeyframes = Boolean(param.isTimeVarying) || (param.keyframes?.length ?? 0) > 0;
    // Premiere locks Scale Width whenever Uniform Scale is true
    if (scaleWidthIdx !== null && param.paramIndex === scaleWidthIdx && isUniformNow && !hadKeyframes) {
      continue;
    }

    const spec = inferEffectParamResetSpec(param, component, baselineMap.get(param.paramIndex));
    if (!spec) continue;

    const differs =
      param.kind === 'color'
        ? !valuesMatch(param.colorValue, spec.colorValue)
        : !valuesMatch(param.value, spec.value);
    if (!hadKeyframes && !differs) continue;

    if (uniformIdx !== null && param.paramIndex === uniformIdx) {
      deferredUniform.push(spec);
    } else {
      out.push(spec);
    }
  }

  // Write Uniform Scale AFTER Scale Width so Premiere unlocks and resets Scale Width first
  return [...out, ...deferredUniform];
}
