import { TICKS_PER_SECOND } from '../../shared/curvesMath';
import type {
  ClipEffectComponentInfo,
  ClipEffectKeyframeSpec,
  ClipEffectsSelectionState,
  CurveBackupRecord,
  CurveSegmentMetaRecord,
  CurvesHistoryState,
  CurvesKeyframeSnapshot,
  CurvesParamSnapshot,
  CurvesUndoEntry,
} from '../../shared/types';

export const MAX_CURVES_UNDO_PER_CLIP = 50;

function cloneValue<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => cloneValue(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = cloneValue(v);
    }
    return out as T;
  }
  return value;
}

function valuesDeepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a) && Number.isNaN(b)) return true;
    return Math.abs(a - b) <= 1e-9;
  }
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!valuesDeepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (typeof a === 'object' && typeof b === 'object') {
    const keysA = Object.keys(a as Record<string, unknown>).sort();
    const keysB = Object.keys(b as Record<string, unknown>).sort();
    if (keysA.length !== keysB.length) return false;
    for (let i = 0; i < keysA.length; i++) {
      const key = keysA[i];
      if (key !== keysB[i]) return false;
      if (
        !valuesDeepEqual(
          (a as Record<string, unknown>)[key],
          (b as Record<string, unknown>)[key],
        )
      ) {
        return false;
      }
    }
    return true;
  }
  return false;
}

/** Captures sorted serializable snapshots for all editable properties of a Transform component. */
export function captureCurvesComponentParams(
  comp: ClipEffectComponentInfo,
): CurvesParamSnapshot[] {
  const sortedProps = [...comp.properties]
    .filter((p) => p.kind !== 'opaque')
    .sort((a, b) => a.paramIndex - b.paramIndex);

  return sortedProps.map((prop) => {
    const kfs: CurvesKeyframeSnapshot[] = Array.isArray(prop.keyframes)
      ? [...prop.keyframes]
          .filter((kf) => kf && kf.ticks != null)
          .sort((a, b) => Number(a.ticks) - Number(b.ticks))
          .map((kf) => ({
            ticks: String(kf.ticks),
            value: cloneValue(kf.value),
            ...(prop.kind === 'color' && Array.isArray(kf.value) && kf.value.length >= 4
              ? {
                  colorValue: [...kf.value.slice(0, 4)] as [number, number, number, number],
                }
              : {}),
            interp: typeof kf.interp === 'number' && Number.isFinite(kf.interp) ? kf.interp : 0,
          }))
      : [];

    return {
      paramIndex: prop.paramIndex,
      kind: prop.kind,
      value: cloneValue(prop.value),
      ...(Array.isArray(prop.colorValue)
        ? {
            colorValue: [...prop.colorValue] as [number, number, number, number],
          }
        : {}),
      isTimeVarying: Boolean(prop.isTimeVarying),
      keyframes: kfs,
    };
  });
}

function collectScopedMapEntries<T>(
  source: Record<string, T>,
  prefix: string,
): Record<string, T | null> {
  const out: Record<string, T | null> = {};
  for (const [key, val] of Object.entries(source)) {
    if (key.startsWith(prefix)) {
      out[key] = cloneValue(val);
    }
  }
  return out;
}

/** Captures an atomic history snapshot of a clip's Transform parameters and curve metadata. */
export function captureCurvesHistoryState(opts: {
  clipEffectsState: ClipEffectsSelectionState | null;
  curveMetaByClip: Record<string, CurveSegmentMetaRecord>;
  curveBackups: Record<string, CurveBackupRecord>;
  curveStatusReadout: string | null;
  clipNodeId: string;
  componentIndex: number;
}): CurvesHistoryState {
  const { clipEffectsState, curveMetaByClip, curveBackups, curveStatusReadout, clipNodeId, componentIndex } = opts;
  const activeComp =
    clipEffectsState && clipEffectsState.clipNodeId === clipNodeId && componentIndex >= 0
      ? clipEffectsState.components.find((c) => c.componentIndex === componentIndex) ?? null
      : null;
  const prefix = componentIndex >= 0 ? `${clipNodeId}:${componentIndex}:` : '';

  return {
    clipNodeId,
    componentIndex,
    transformExisted: Boolean(activeComp),
    params: activeComp ? captureCurvesComponentParams(activeComp) : [],
    curveMetaEntries: prefix ? collectScopedMapEntries(curveMetaByClip, prefix) : {},
    curveBackupEntries: prefix ? collectScopedMapEntries(curveBackups, prefix) : {},
    curveStatusReadout,
  };
}

/** Returns true when two Curves history snapshots represent the exact same animation state. */
export function areCurvesHistoryStatesEqual(
  a: CurvesHistoryState,
  b: CurvesHistoryState,
): boolean {
  if (a.clipNodeId !== b.clipNodeId || a.componentIndex !== b.componentIndex) return false;
  if (a.transformExisted !== b.transformExisted) return false;
  return (
    valuesDeepEqual(a.params, b.params) &&
    valuesDeepEqual(a.curveMetaEntries, b.curveMetaEntries)
  );
}

function resolveClipSourceInTicks(clipFx: ClipEffectsSelectionState): number {
  const duration = clipFx.durationSeconds;
  if (!(duration > 0)) return 0;
  for (const comp of clipFx.components) {
    for (const prop of comp.properties) {
      if (!Array.isArray(prop.keyframes)) continue;
      for (const kf of prop.keyframes) {
        const ticksNum = Number(kf.ticks);
        if (Number.isFinite(ticksNum) && Number.isFinite(kf.offsetRatio)) {
          return ticksNum - kf.offsetRatio * duration * TICKS_PER_SECOND;
        }
      }
    }
  }
  return 0;
}

function rebuildClipKeyframeInfo(
  kf: CurvesKeyframeSnapshot,
  srcInTicks: number,
  durationSeconds: number,
): ClipEffectKeyframeSpec {
  const ticksNum = Number(kf.ticks);
  const relSeconds =
    Number.isFinite(ticksNum) ? Math.max(0, (ticksNum - srcInTicks) / TICKS_PER_SECOND) : 0;
  const offsetRatio =
    durationSeconds > 0 && Number.isFinite(ticksNum)
      ? (ticksNum - srcInTicks) / (durationSeconds * TICKS_PER_SECOND)
      : 0;
  return {
    ticks: String(kf.ticks),
    offsetRatio,
    relSeconds,
    value: cloneValue(kf.value),
    interp: kf.interp,
  };
}

/**
 * Optimistically applies `targetState` onto `clipEffectsState` so UI updates immediately
 * while Premiere ExtendScript completes its atomic snapshot restore.
 */
export function applyCurvesHistoryStateToClipEffects(
  clipEffectsState: ClipEffectsSelectionState | null,
  targetState: CurvesHistoryState,
  targetComponentIndex: number,
  fallbackComponent?: ClipEffectComponentInfo,
): ClipEffectsSelectionState | null {
  if (!clipEffectsState || clipEffectsState.clipNodeId !== targetState.clipNodeId) {
    return clipEffectsState;
  }

  if (!targetState.transformExisted) {
    return {
      ...clipEffectsState,
      components: clipEffectsState.components.filter(
        (c) => c.componentIndex !== targetComponentIndex,
      ),
    };
  }

  const duration = clipEffectsState.durationSeconds;
  const srcInTicks = resolveClipSourceInTicks(clipEffectsState);
  const paramByIndex = new Map<number, CurvesParamSnapshot>();
  for (const snap of targetState.params) {
    paramByIndex.set(snap.paramIndex, snap);
  }

  const hasExisting = clipEffectsState.components.some(
    (c) => c.componentIndex === targetComponentIndex,
  );
  const baseComponents = hasExisting
    ? clipEffectsState.components
    : fallbackComponent
      ? [...clipEffectsState.components, fallbackComponent]
      : clipEffectsState.components;

  return {
    ...clipEffectsState,
    components: baseComponents.map((comp) => {
      if (comp.componentIndex !== targetComponentIndex) return comp;
      return {
        ...comp,
        properties: comp.properties.map((prop) => {
          const snap = paramByIndex.get(prop.paramIndex);
          if (!snap) return prop;
          const rebuiltKfs = snap.keyframes.map((kf) =>
            rebuildClipKeyframeInfo(kf, srcInTicks, duration),
          );
          return {
            ...prop,
            value: cloneValue(snap.value),
            ...(Array.isArray(snap.colorValue)
              ? {
                  colorValue: [...snap.colorValue] as [number, number, number, number],
                }
              : {}),
            isTimeVarying: snap.isTimeVarying,
            keyCount: rebuiltKfs.length,
            keyframes: rebuiltKfs,
          };
        }),
      };
    }),
  };
}

/** Pushes a new Undo entry onto a clip's stack, evicting the oldest entries past `maxPerClip`. */
export function pushCurvesUndoEntry(
  stacks: Record<string, CurvesUndoEntry[]>,
  entry: CurvesUndoEntry,
  maxPerClip = MAX_CURVES_UNDO_PER_CLIP,
): Record<string, CurvesUndoEntry[]> {
  const prev = stacks[entry.clipNodeId] ?? [];
  const next = [...prev, entry];
  const trimmed = next.length > maxPerClip ? next.slice(next.length - maxPerClip) : next;
  return {
    ...stacks,
    [entry.clipNodeId]: trimmed,
  };
}
