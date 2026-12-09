import { describe, expect, it } from 'vitest';
import {
  MAX_CURVES_UNDO_PER_CLIP,
  applyCurvesHistoryStateToClipEffects,
  areCurvesHistoryStatesEqual,
  captureCurvesComponentParams,
  captureCurvesHistoryState,
  pushCurvesUndoEntry,
} from '../src/client/state/curvesUndoHelpers';
import { TICKS_PER_SECOND } from '../src/shared/curvesMath';
import type { ClipEffectComponentInfo, ClipEffectsSelectionState, CurvesUndoEntry } from '../src/shared/types';

const prop = (paramIndex: number, over: Record<string, unknown> = {}) =>
  ({ paramIndex, displayName: `p${paramIndex}`, kind: 'number', value: 0, isTimeVarying: false, keyCount: 0, ...over }) as never;

const transform = (props: unknown[], componentIndex = 1): ClipEffectComponentInfo =>
  ({ componentIndex, displayName: 'Motion', matchName: 'AE.ADBE Motion', isIntrinsic: true, properties: props }) as never;

const fxState = (components: ClipEffectComponentInfo[], over: Record<string, unknown> = {}): ClipEffectsSelectionState =>
  ({ clipNodeId: 'clip-1', durationSeconds: 2, components, ...over }) as never;

describe('captureCurvesComponentParams', () => {
  it('sorts params, drops opaque ones, sorts keyframes numerically and defaults a bad interpolation to 0', () => {
    const comp = transform([
      prop(3, { kind: 'opaque' }),
      prop(2, {
        value: 5,
        isTimeVarying: true,
        keyframes: [
          { ticks: '1000', value: 2, interp: Number.NaN },
          { ticks: '200', value: 1, interp: 4 },
          { ticks: null, value: 9, interp: 1 },
        ],
      }),
      prop(1, { value: [1, 2] }),
    ]);
    const snaps = captureCurvesComponentParams(comp);
    expect(snaps.map((s) => s.paramIndex)).toEqual([1, 2]);
    expect(snaps[1].keyframes).toEqual([
      { ticks: '200', value: 1, interp: 4 },
      { ticks: '1000', value: 2, interp: 0 },
    ]);
    expect(snaps[1].isTimeVarying).toBe(true);
  });

  it('copies values instead of aliasing the live arrays, and keeps color values', () => {
    const live = [0.1, 0.2, 0.3, 1];
    const comp = transform([
      prop(1, { kind: 'color', value: live, colorValue: live, keyframes: [{ ticks: '10', value: live, interp: 0 }] }),
    ]);
    const [snap] = captureCurvesComponentParams(comp);
    live[0] = 9;
    expect((snap.value as number[])[0]).toBe(0.1);
    expect(snap.colorValue).toEqual([0.1, 0.2, 0.3, 1]);
    expect(snap.keyframes[0].colorValue).toEqual([0.1, 0.2, 0.3, 1]);
  });
});

describe('captureCurvesHistoryState / areCurvesHistoryStatesEqual', () => {
  const state = fxState([transform([prop(1, { value: 3 })])]);
  const base = {
    clipEffectsState: state,
    curveMetaByClip: { 'clip-1:1:1:0': { a: 1 }, 'clip-1:2:1:0': { b: 2 }, 'other:1:1:0': { c: 3 } } as never,
    curveBackups: { 'clip-1:1:1:0': { d: 4 } } as never,
    curveStatusReadout: 'x',
    clipNodeId: 'clip-1',
    componentIndex: 1,
  };

  it('captures only the metadata scoped to the clip and component', () => {
    const snap = captureCurvesHistoryState(base);
    expect(snap.transformExisted).toBe(true);
    expect(Object.keys(snap.curveMetaEntries)).toEqual(['clip-1:1:1:0']);
    expect(Object.keys(snap.curveBackupEntries)).toEqual(['clip-1:1:1:0']);
  });

  it('flags a missing Transform and ignores a state of another clip', () => {
    expect(captureCurvesHistoryState({ ...base, componentIndex: 5 }).transformExisted).toBe(false);
    expect(captureCurvesHistoryState({ ...base, clipNodeId: 'other' }).transformExisted).toBe(false);
    expect(captureCurvesHistoryState({ ...base, componentIndex: -1 }).curveMetaEntries).toEqual({});
  });

  it('compares snapshots by animation state with a float tolerance', () => {
    const a = captureCurvesHistoryState(base);
    const b = captureCurvesHistoryState({
      ...base,
      clipEffectsState: fxState([transform([prop(1, { value: 3 + 1e-12 })])]),
      curveStatusReadout: 'different readout does not matter',
    });
    expect(areCurvesHistoryStatesEqual(a, b)).toBe(true);
    const c = captureCurvesHistoryState({ ...base, clipEffectsState: fxState([transform([prop(1, { value: 4 })])]) });
    expect(areCurvesHistoryStatesEqual(a, c)).toBe(false);
    expect(areCurvesHistoryStatesEqual(a, { ...a, componentIndex: 2 })).toBe(false);
    expect(areCurvesHistoryStatesEqual(a, { ...a, transformExisted: false })).toBe(false);
  });
});

describe('applyCurvesHistoryStateToClipEffects', () => {
  const kfClip = fxState([
    transform([
      prop(1, {
        value: 100,
        isTimeVarying: true,
        keyCount: 1,
        keyframes: [{ ticks: String(10 * TICKS_PER_SECOND + TICKS_PER_SECOND), offsetRatio: 0.5, relSeconds: 1, value: 100, interp: 0 }],
      }),
    ]),
  ]);

  it('rewrites value and keyframes from the snapshot, deriving the ratios from the clip source in-point', () => {
    const target = {
      clipNodeId: 'clip-1',
      componentIndex: 1,
      transformExisted: true,
      params: [
        {
          paramIndex: 1,
          kind: 'number',
          value: 50,
          isTimeVarying: true,
          keyframes: [
            { ticks: String(10 * TICKS_PER_SECOND), value: 10, interp: 1 },
            { ticks: String(12 * TICKS_PER_SECOND), value: 20, interp: 2 },
          ],
        },
      ],
      curveMetaEntries: {},
      curveBackupEntries: {},
      curveStatusReadout: null,
    } as never;
    const next = applyCurvesHistoryStateToClipEffects(kfClip, target, 1)!;
    const p = next.components[0].properties[0];
    expect(p.value).toBe(50);
    expect(p.keyCount).toBe(2);
    expect(p.keyframes!.map((k) => [k.relSeconds, k.offsetRatio])).toEqual([
      [0, 0],
      [2, 1],
    ]);
    // the original state is untouched
    expect(kfClip.components[0].properties[0].value).toBe(100);
  });

  it('removes the component when the snapshot says the Transform did not exist', () => {
    const next = applyCurvesHistoryStateToClipEffects(kfClip, { clipNodeId: 'clip-1', componentIndex: 1, transformExisted: false, params: [] } as never, 1)!;
    expect(next.components).toEqual([]);
  });

  it('adds the fallback component when it is missing, and leaves another clip alone', () => {
    const empty = fxState([]);
    const target: Record<string, unknown> = { clipNodeId: 'clip-1', componentIndex: 1, transformExisted: true, params: [] };
    const fallback = transform([prop(1)]);
    expect(applyCurvesHistoryStateToClipEffects(empty, target as never, 1, fallback)!.components).toHaveLength(1);
    expect(applyCurvesHistoryStateToClipEffects(empty, target as never, 1)!.components).toHaveLength(0);
    expect(applyCurvesHistoryStateToClipEffects(kfClip, { ...target, clipNodeId: 'zzz' } as never, 1)).toBe(kfClip);
    expect(applyCurvesHistoryStateToClipEffects(null, target as never, 1)).toBeNull();
  });
});

describe('pushCurvesUndoEntry', () => {
  const entry = (n: number): CurvesUndoEntry => ({ clipNodeId: 'c', label: String(n) }) as never;

  it('keeps stacks per clip and evicts the oldest past the limit', () => {
    let stacks: Record<string, CurvesUndoEntry[]> = {};
    for (let i = 0; i < MAX_CURVES_UNDO_PER_CLIP + 5; i += 1) stacks = pushCurvesUndoEntry(stacks, entry(i));
    expect(stacks.c).toHaveLength(MAX_CURVES_UNDO_PER_CLIP);
    expect((stacks.c[0] as unknown as { label: string }).label).toBe('5');
    const other = pushCurvesUndoEntry(stacks, { clipNodeId: 'd' } as never);
    expect(other.d).toHaveLength(1);
    expect(other.c).toBe(stacks.c);
  });
});
