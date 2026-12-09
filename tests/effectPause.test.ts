import { describe, expect, it } from 'vitest';
import { pauseEffect, resumeEffect, type EffectPauseDeps } from '../src/client/effectPause';
import {
  assessSnapshotLossless,
  computeDisplayRestorePosition,
  computeRestoreOrder,
  computeVirtualPosition,
  findCreatedComponent,
  sanitizePausedEffects,
  shiftPositionsAfterDiscard,
  type PausedEffect,
} from '../src/shared/pausedEffects';
import type {
  ClipEffectComponentInfo,
  ClipEffectsSelectionState,
  EffectPresetComponentSnapshot,
} from '../src/shared/types';

const CLIP = 'clip-1';

interface FakeComp {
  matchName: string;
  displayName: string;
  isIntrinsic: boolean;
  kinds: string[];
}

const fc = (matchName: string, isIntrinsic = false, kinds: string[] = ['number']): FakeComp => ({
  matchName,
  displayName: matchName.replace('AE.', ''),
  isIntrinsic,
  kinds,
});

interface FakeOpts {
  /** DOM order of the clip's components (what componentIndex indexes). */
  dom: FakeComp[];
  /** When true the host lists non-intrinsic effects in the REVERSE of DOM order (like the real host can). */
  domReversed?: boolean;
  selectedClip?: string;
  snapshotOverride?: Partial<EffectPresetComponentSnapshot>;
  failSave?: boolean;
  failRemove?: boolean;
  /** The host removes the effect and only then reports an error. */
  failAfterRemoving?: boolean;
  /** The user selects another clip right after the host removed the effect. */
  switchClipAfterRemove?: boolean;
  removeIsNoop?: boolean;
  failApply?: boolean;
  applyZero?: boolean;
  applyIsNoop?: boolean;
  /** New effects are inserted right after the intrinsic ones (like Premiere 27), shifting every other DOM index. */
  applyPrepends?: boolean;
  /** The host reports which DOM index it created. */
  reportCreated?: boolean;
  failReorder?: boolean;
  failForget?: boolean;
}

/**
 * Models the real host: componentIndex is the DOM index; the list handed to the panel is in DISPLAY order,
 * which equals DOM order or its reverse; reorder takes DOM indices in desired display order.
 */
function createFake(opts: FakeOpts) {
  let dom = opts.dom.map((c) => ({ ...c }));
  let saved: PausedEffect[] = [];
  const calls: string[] = [];
  const reversed = Boolean(opts.domReversed);

  const display = () => {
    const intrinsics = dom.map((c, i) => ({ c, i })).filter((x) => x.c.isIntrinsic);
    const rest = dom.map((c, i) => ({ c, i })).filter((x) => !x.c.isIntrinsic);
    return [...intrinsics, ...(reversed ? rest.reverse() : rest)];
  };

  const state = (): ClipEffectsSelectionState =>
    ({
      hasSequence: true,
      clipNodeId: opts.selectedClip ?? CLIP,
      clipName: 'Test clip',
      mediaType: 'video',
      durationSeconds: 3,
      fps: 30,
      components: display().map(
        ({ c, i }) =>
          ({
            componentIndex: i,
            matchName: c.matchName,
            displayName: c.displayName,
            mediaType: 'video',
            isIntrinsic: c.isIntrinsic,
            properties: c.kinds.map((kind, k) => ({ paramIndex: k, displayName: `P${k}`, kind, value: 1 })),
          }) as unknown as ClipEffectComponentInfo,
      ),
    }) as ClipEffectsSelectionState;

  const deps: EffectPauseDeps = {
    async getState() {
      return state();
    },
    async captureComponent(_clip, idx) {
      calls.push('capture');
      const c = dom[idx];
      return [
        {
          displayName: c.displayName,
          matchName: c.matchName,
          mediaType: 'video',
          params: c.kinds.map((kind, k) => ({ paramIndex: k, displayName: `P${k}`, kind, value: 1 })),
          ...opts.snapshotOverride,
        } as EffectPresetComponentSnapshot,
      ];
    },
    async removeComponent(_clip, idx) {
      calls.push('remove');
      if (opts.failRemove) throw new Error('host refused');
      if (!opts.removeIsNoop) dom.splice(idx, 1);
      if (opts.switchClipAfterRemove) opts.selectedClip = 'clip-2';
      if (opts.failAfterRemoving) throw new Error('host crashed after removing');
    },
    async applySnapshot(_clip, components) {
      calls.push('apply');
      if (opts.failApply) throw new Error('CLIP_NOT_SELECTED');
      if (opts.applyZero) return { appliedComponents: 0, skippedComponents: ['x'] };
      let createdAt = -1;
      if (!opts.applyIsNoop) {
        if (opts.applyPrepends) {
          createdAt = dom.filter((c) => c.isIntrinsic).length;
          dom.splice(createdAt, 0, fc(components[0].matchName));
        } else {
          dom.push(fc(components[0].matchName));
          createdAt = dom.length - 1;
        }
      }
      return {
        appliedComponents: 1,
        skippedComponents: [],
        ...(opts.reportCreated && createdAt >= 0 ? { createdDomIndices: [createdAt] } : {}),
      };
    },
    async reorder(_clip, order) {
      calls.push('reorder');
      if (opts.failReorder) throw new Error('reorder failed');
      const intrinsics = dom.filter((c) => c.isIntrinsic);
      const picked = order.map((i) => dom[i]);
      dom = [...intrinsics, ...(reversed ? picked.reverse() : picked)];
    },
    loadPaused: () => saved.map((e) => ({ ...e })),
    savePaused(items) {
      calls.push('save');
      if (opts.failSave) throw new Error('disk full');
      saved = items.map((e) => ({ ...e }));
    },
    forgetPaused(id) {
      calls.push('forget');
      saved = saved.filter((e) => e.id !== id);
      if (opts.failForget) throw new Error('disk locked');
    },
    newId: () => `id-${saved.length + 1}-${calls.length}`,
    now: () => '2026-12-08T00:00:00.000Z',
  };
  const displayNames = () => display().map((x) => x.c.matchName);
  return { deps, calls, displayNames, getSaved: () => saved, domCount: () => dom.length };
}

const DOM: FakeComp[] = [
  fc('AE.ADBE Opacity', true),
  fc('AE.ADBE Motion', true),
  fc('AE.Blur'),
  fc('AE.Glow'),
  fc('AE.Tint'),
];

// The same behaviour must hold whether the host's DOM order equals the display order or is its reverse.
describe.each([
  { label: 'DOM order = display order', domReversed: false },
  { label: 'DOM order reversed vs display order', domReversed: true },
])('pause / resume ($label)', ({ domReversed }) => {
  const make = (extra: Partial<FakeOpts> = {}) => createFake({ dom: DOM, domReversed, ...extra });
  const domIndexOf = (f: ReturnType<typeof make>, match: string) =>
    f.deps.getState().then((s) => s.components.find((c) => c.matchName === match)!.componentIndex);

  describe('pauseEffect', () => {
    it('saves the state BEFORE removing the effect and records its display position', async () => {
      const f = make();
      const initial = f.displayNames();
      const idx = await domIndexOf(f, 'AE.Glow');
      const res = await pauseEffect(f.deps, CLIP, idx, 'AE.Glow');
      expect(res.ok).toBe(true);
      expect(f.calls).toEqual(['capture', 'save', 'remove']);
      expect(f.displayNames()).toEqual(initial.filter((m) => m !== 'AE.Glow'));
      expect(f.getSaved()).toHaveLength(1);
      expect(f.getSaved()[0]).toMatchObject({ matchName: 'AE.Glow', clipNodeId: CLIP, position: 1 });
    });

    it('refuses intrinsic effects without touching anything', async () => {
      const f = make();
      const idx = await domIndexOf(f, 'AE.ADBE Motion');
      expect(await pauseEffect(f.deps, CLIP, idx, 'AE.ADBE Motion')).toMatchObject({ ok: false, code: 'INTRINSIC' });
      expect(f.calls).toEqual([]);
    });

    it('refuses effects whose state cannot be captured losslessly', async () => {
      for (const override of [{ maskLost: true }, { hasArbitraryData: true }]) {
        const f = make({ snapshotOverride: override });
        const idx = await domIndexOf(f, 'AE.Blur');
        expect(await pauseEffect(f.deps, CLIP, idx, 'AE.Blur')).toMatchObject({ ok: false, code: 'LOSSY' });
        expect(f.calls).toEqual(['capture']);
        expect(f.domCount()).toBe(5);
        expect(f.getSaved()).toHaveLength(0);
      }
      const opaque = createFake({
        dom: [...DOM.slice(0, 2), fc('AE.Plugin', false, ['number', 'opaque'])],
        domReversed,
      });
      const idx = await domIndexOf(opaque as never, 'AE.Plugin');
      expect(await pauseEffect(opaque.deps, CLIP, idx, 'AE.Plugin')).toMatchObject({ ok: false, code: 'LOSSY', reason: 'opaque' });
      expect(opaque.calls).toEqual([]);
    });

    it('refuses when the live state no longer matches the panel (stale clip or stack)', async () => {
      const otherClip = make({ selectedClip: 'clip-2' });
      const idx = await domIndexOf(otherClip, 'AE.Glow');
      expect(await pauseEffect(otherClip.deps, CLIP, idx, 'AE.Glow')).toMatchObject({ ok: false, code: 'STALE' });
      const shifted = make();
      expect(await pauseEffect(shifted.deps, CLIP, await domIndexOf(shifted, 'AE.Glow'), 'AE.Tint')).toMatchObject({
        ok: false,
        code: 'STALE',
      });
      expect(otherClip.calls.concat(shifted.calls)).toEqual([]);
      expect(await pauseEffect(shifted.deps, null, 3, 'AE.Glow')).toMatchObject({ ok: false, code: 'NO_CLIP' });
    });

    it('does not remove anything when the saved copy cannot be written', async () => {
      const f = make({ failSave: true });
      const idx = await domIndexOf(f, 'AE.Glow');
      expect(await pauseEffect(f.deps, CLIP, idx, 'AE.Glow')).toMatchObject({ ok: false, code: 'SAVE_FAILED' });
      expect(f.calls).not.toContain('remove');
      expect(f.domCount()).toBe(5);
    });

    it('rolls the saved copy back when the host refuses to remove', async () => {
      const f = make({ failRemove: true });
      const idx = await domIndexOf(f, 'AE.Glow');
      expect(await pauseEffect(f.deps, CLIP, idx, 'AE.Glow')).toMatchObject({ ok: false, code: 'REMOVE_FAILED' });
      expect(f.getSaved()).toHaveLength(0);
      expect(f.domCount()).toBe(5);
    });

    it('keeps the saved copy when the host removed the effect and then reported an error', async () => {
      const f = make({ failAfterRemoving: true });
      const idx = await domIndexOf(f, 'AE.Glow');
      const res = await pauseEffect(f.deps, CLIP, idx, 'AE.Glow');
      expect(res.ok).toBe(true);
      expect(f.getSaved()).toHaveLength(1);
    });

    it('keeps the saved copy when it cannot tell whether the effect left (another clip got selected)', async () => {
      const f = make({ switchClipAfterRemove: true });
      const idx = await domIndexOf(f, 'AE.Glow');
      expect(await pauseEffect(f.deps, CLIP, idx, 'AE.Glow')).toMatchObject({ ok: false, code: 'REMOVE_UNCERTAIN' });
      expect(f.getSaved()).toHaveLength(1);
    });

    it('rolls back when removal cannot be confirmed (effect would otherwise exist twice)', async () => {
      const f = make({ removeIsNoop: true });
      const idx = await domIndexOf(f, 'AE.Glow');
      expect(await pauseEffect(f.deps, CLIP, idx, 'AE.Glow')).toMatchObject({ ok: false, code: 'REMOVE_UNCONFIRMED' });
      expect(f.getSaved()).toHaveLength(0);
    });
  });

  describe('resumeEffect puts the effect back exactly where it was', () => {
    const pausedOf = async (f: ReturnType<typeof make>, match: string) => {
      const res = await pauseEffect(f.deps, CLIP, await domIndexOf(f, match), match);
      if (!res.ok) throw new Error('setup failed: ' + res.code);
      return res.entry;
    };

    it.each(['AE.Blur', 'AE.Glow', 'AE.Tint'])('restores %s to its original position', async (match) => {
      const f = make();
      const original = f.displayNames();
      const entry = await pausedOf(f, match);
      const res = await resumeEffect(f.deps, entry);
      expect(res.ok).toBe(true);
      expect(f.displayNames()).toEqual(original);
      expect(f.getSaved()).toHaveLength(0);
    });

    it.each([
      { pauseOrder: ['AE.Glow', 'AE.Blur'], resumeOrder: ['AE.Glow', 'AE.Blur'] },
      { pauseOrder: ['AE.Glow', 'AE.Blur'], resumeOrder: ['AE.Blur', 'AE.Glow'] },
      { pauseOrder: ['AE.Blur', 'AE.Glow'], resumeOrder: ['AE.Glow', 'AE.Blur'] },
      { pauseOrder: ['AE.Blur', 'AE.Glow'], resumeOrder: ['AE.Blur', 'AE.Glow'] },
    ])('restores two paused effects: pause $pauseOrder, resume $resumeOrder', async ({ pauseOrder, resumeOrder }) => {
      const f = make();
      const original = f.displayNames();
      const entries: Record<string, PausedEffect> = {};
      for (const m of pauseOrder) entries[m] = await pausedOf(f, m);
      expect(f.displayNames()).toEqual(original.filter((m) => !pauseOrder.includes(m)));
      for (const m of resumeOrder) expect((await resumeEffect(f.deps, entries[m])).ok).toBe(true);
      expect(f.displayNames()).toEqual(original);
      expect(f.getSaved()).toHaveLength(0);
    });

    it('restores three paused effects in an arbitrary order', async () => {
      const f = make();
      const original = f.displayNames();
      const a = await pausedOf(f, 'AE.Blur');
      const b = await pausedOf(f, 'AE.Glow');
      const c = await pausedOf(f, 'AE.Tint');
      expect(f.displayNames()).toEqual(original.filter((m) => !m.startsWith('AE.Blur') && !m.startsWith('AE.Glow') && !m.startsWith('AE.Tint')));
      for (const entry of [b, c, a]) expect((await resumeEffect(f.deps, entry)).ok).toBe(true);
      expect(f.displayNames()).toEqual(original);
    });

    it('skips the reorder when the effect already sits in its original place', async () => {
      const f = make();
      const original = f.displayNames();
      // the last effect in the normal layout is re-added at the end of the list: nothing to reorder
      const lastMatch = original[original.length - 1];
      const entry = await pausedOf(f, lastMatch);
      f.calls.length = 0;
      const res = await resumeEffect(f.deps, entry);
      expect(res.ok).toBe(true);
      expect(f.displayNames()).toEqual(original);
      if (!domReversed) expect(f.calls).toEqual(['apply', 'forget']);
    });

    it('never restores onto a different clip', async () => {
      const f = make();
      const entry = await pausedOf(f, 'AE.Glow');
      const other = createFake({ dom: DOM.slice(0, 4), domReversed, selectedClip: 'clip-2' });
      expect(await resumeEffect(other.deps, entry)).toMatchObject({ ok: false, code: 'WRONG_CLIP' });
      expect(other.calls).toEqual([]);
    });

    it('keeps the saved copy when the apply fails, is empty, or cannot be confirmed', async () => {
      for (const failure of [{ failApply: true }, { applyZero: true }, { applyIsNoop: true }]) {
        const f = make();
        const entry = await pausedOf(f, 'AE.Glow');
        const f2 = createFake({
          dom: DOM.filter((c) => c.matchName !== 'AE.Glow'),
          domReversed,
          ...failure,
        });
        f2.deps.loadPaused = f.deps.loadPaused;
        f2.deps.savePaused = f.deps.savePaused;
        expect((await resumeEffect(f2.deps, entry)).ok).toBe(false);
        expect(f.getSaved()).toHaveLength(1);
      }
    });

    it('still counts as restored when only the reorder fails, and reports it', async () => {
      const f = make({ failReorder: true });
      const entry = await pausedOf(f, 'AE.Blur');
      const res = await resumeEffect(f.deps, entry);
      expect(res).toMatchObject({ ok: true, reordered: false, reorderError: 'reorder failed' });
      expect(f.getSaved()).toHaveLength(0);
    });

    it('removes the paused row and reports it when the saved file cannot be updated', async () => {
      const f = make({ failForget: true });
      const entry = await pausedOf(f, 'AE.Blur');
      const res = await resumeEffect(f.deps, entry);
      expect(res).toMatchObject({ ok: true, cleanupError: 'disk locked' });
      // the effect is back, so the in-memory list must not keep a ghost that could duplicate it
      expect(f.getSaved()).toHaveLength(0);
    });

    it('restores at the end when an old saved entry has no position', async () => {
      const f = make();
      const entry = await pausedOf(f, 'AE.Blur');
      const { position: _ignored, ...legacy } = entry;
      const res = await resumeEffect(f.deps, legacy as PausedEffect);
      expect(res.ok).toBe(true);
      expect(f.displayNames()).toHaveLength(5);
      expect(f.displayNames()).toContain('AE.Blur');
    });
  });

  // Premiere 27 inserts a new effect right after the intrinsic ones, so every other effect's DOM index shifts up.
  describe.each([
    { reportCreated: true, label: 'host reports the created index' },
    { reportCreated: false, label: 'host does not report it (match-name diff)' },
  ])('resume when the host prepends new effects: $label', ({ reportCreated }) => {
    const prepending = () =>
      createFake({ dom: DOM, domReversed: true, applyPrepends: true, reportCreated });
    const pausedOf2 = async (f: ReturnType<typeof prepending>, match: string) => {
      const res = await pauseEffect(f.deps, CLIP, await domIndexOf(f as never, match), match);
      if (!res.ok) throw new Error('setup failed: ' + res.code);
      return res.entry;
    };

    it.each(['AE.Blur', 'AE.Glow', 'AE.Tint'])('confirms and restores %s in place', async (match) => {
      const f = prepending();
      const original = f.displayNames();
      const entry = await pausedOf2(f, match);
      const res = await resumeEffect(f.deps, entry);
      expect(res).toMatchObject({ ok: true });
      expect(f.displayNames()).toEqual(original);
      expect(f.getSaved()).toHaveLength(0);
    });

    it('restores every paused effect in any order', async () => {
      const f = prepending();
      const original = f.displayNames();
      const a = await pausedOf2(f, 'AE.Blur');
      const b = await pausedOf2(f, 'AE.Glow');
      const c = await pausedOf2(f, 'AE.Tint');
      for (const entry of [c, a, b]) expect((await resumeEffect(f.deps, entry)).ok).toBe(true);
      expect(f.displayNames()).toEqual(original);
      expect(f.getSaved()).toHaveLength(0);
    });
  });
});

describe('pure helpers', () => {
  it('findCreatedComponent ignores shifted indices and finds the effect by match-name sequence', () => {
    const before = [
      { componentIndex: 0, matchName: 'Opacity' },
      { componentIndex: 1, matchName: 'Motion' },
      { componentIndex: 2, matchName: 'Mirror' },
      { componentIndex: 3, matchName: 'Shadow' },
    ];
    // Gaussian inserted at index 2: Mirror and Shadow shift to 3 and 4
    const after = [
      { componentIndex: 0, matchName: 'Opacity' },
      { componentIndex: 1, matchName: 'Motion' },
      { componentIndex: 2, matchName: 'Gaussian' },
      { componentIndex: 3, matchName: 'Mirror' },
      { componentIndex: 4, matchName: 'Shadow' },
    ];
    expect(findCreatedComponent(before, after, 'Gaussian')?.componentIndex).toBe(2);
    // the old "unknown index" approach would have picked index 4 (Shadow), which is wrong
    expect(findCreatedComponent(before, after, 'Shadow')).toBeUndefined();
    // appended at the end works too
    const appended = [...before, { componentIndex: 4, matchName: 'Gaussian' }];
    expect(findCreatedComponent(before, appended, 'Gaussian')?.componentIndex).toBe(4);
    // a trusted hint must carry the expected match name, otherwise nothing is confirmed
    expect(findCreatedComponent(before, after, 'Gaussian', [2])?.componentIndex).toBe(2);
    expect(findCreatedComponent(before, after, 'Gaussian', [4])).toBeUndefined();
    // wrong count of components is never confirmed
    expect(findCreatedComponent(before, before, 'Gaussian')).toBeUndefined();
    // two identical neighbours cannot be told apart by name: nothing is guessed...
    const twin = [
      { componentIndex: 0, matchName: 'Opacity' },
      { componentIndex: 1, matchName: 'Blur' },
    ];
    const twinAfter = [...twin, { componentIndex: 2, matchName: 'Blur' }];
    expect(findCreatedComponent(twin, twinAfter, 'Blur')).toBeUndefined();
    // ...unless the host reported which index it created
    expect(findCreatedComponent(twin, twinAfter, 'Blur', [2])?.componentIndex).toBe(2);
  });

  it('computeRestoreOrder works on display order and never sorts by DOM index', () => {
    // display order top->bottom: [Opacity, Motion, A(dom 2), C(dom 3), B*(dom 4, just re-added)]
    const normal = [
      { componentIndex: 0, isIntrinsic: true },
      { componentIndex: 1, isIntrinsic: true },
      { componentIndex: 2, isIntrinsic: false },
      { componentIndex: 3, isIntrinsic: false },
      { componentIndex: 4, isIntrinsic: false },
    ];
    expect(computeRestoreOrder(normal, 4, 1)).toEqual([2, 4, 3]);
    expect(computeRestoreOrder(normal, 4, 0)).toEqual([4, 2, 3]);
    expect(computeRestoreOrder(normal, 4, 99)).toEqual([2, 3, 4]);
    expect(computeRestoreOrder(normal, 4, -5)).toEqual([4, 2, 3]);
    // reversed DOM: the host lists [B*(dom 4), A(dom 3), C(dom 2)]; B belongs between A and C
    const reversed = [
      { componentIndex: 4, isIntrinsic: false },
      { componentIndex: 3, isIntrinsic: false },
      { componentIndex: 2, isIntrinsic: false },
    ];
    expect(computeRestoreOrder(reversed, 4, 1)).toEqual([3, 4, 2]);
  });

  it('virtual slots stay stable while effects are paused, so any restore order works', () => {
    // [Blur, Glow, Tint]; pause Glow (slot 1), then Blur (slot 0 once Glow's slot is counted)
    expect(computeVirtualPosition(3, 1, [])).toBe(1);
    expect(computeVirtualPosition(2, 0, [{ id: 'glow', position: 1 }])).toBe(0);
    // with both paused only Tint is real; each ghost maps to the number of real effects before its slot
    const ghosts = [
      { id: 'glow', position: 1 },
      { id: 'blur', position: 0 },
    ];
    expect(computeDisplayRestorePosition(1, ghosts, 'blur')).toBe(0);
    expect(computeDisplayRestorePosition(1, ghosts, 'glow')).toBe(0);
    // once Blur is back (real list [Blur, Tint]) Glow goes between them
    expect(computeDisplayRestorePosition(2, [{ id: 'glow', position: 1 }], 'glow')).toBe(1);
    // unknown id / out-of-range slot never throws
    expect(computeDisplayRestorePosition(2, [], 'nope')).toBe(2);
    expect(computeDisplayRestorePosition(2, [{ id: 'x', position: 99 }], 'x')).toBe(2);
  });

  it('shiftPositionsAfterDiscard frees the slot only for the same clip', () => {
    const mk = (id: string, clipNodeId: string, position?: number): PausedEffect => ({
      id,
      clipNodeId,
      clipName: '',
      matchName: 'AE.x',
      displayName: 'x',
      originalIndex: 0,
      ...(position === undefined ? {} : { position }),
      pausedAt: '',
      snapshot: { displayName: 'x', matchName: 'AE.x', mediaType: 'video', params: [] },
    });
    const items = [mk('a', 'c1', 0), mk('b', 'c1', 1), mk('c', 'c1', 3), mk('d', 'c2', 3), mk('e', 'c1')];
    const out = shiftPositionsAfterDiscard(items, 'b');
    expect(out.map((p) => [p.id, p.position])).toEqual([
      ['a', 0],
      ['c', 2],
      ['d', 3],
      ['e', undefined],
    ]);
    expect(shiftPositionsAfterDiscard(items, 'missing')).toHaveLength(5);
  });

  it('assessSnapshotLossless flags masks, arbitrary data, opaque params and empty snapshots', () => {
    const base = { displayName: 'x', matchName: 'AE.x', mediaType: 'video' as const, params: [] };
    expect(assessSnapshotLossless(base)).toEqual({ ok: true });
    expect(assessSnapshotLossless({ ...base, maskLost: true })).toEqual({ ok: false, reason: 'mask' });
    expect(assessSnapshotLossless({ ...base, hasArbitraryData: true })).toEqual({ ok: false, reason: 'arbitrary' });
    expect(
      assessSnapshotLossless({ ...base, params: [{ paramIndex: 0, displayName: 'a', kind: 'opaque', value: null }] }),
    ).toEqual({ ok: false, reason: 'opaque' });
    expect(assessSnapshotLossless(null)).toEqual({ ok: false, reason: 'empty' });
  });

  it('sanitizePausedEffects drops malformed entries and keeps a valid position', () => {
    const good = {
      id: 'a',
      clipNodeId: 'c',
      clipName: 'n',
      matchName: 'AE.x',
      displayName: 'x',
      originalIndex: 2,
      position: 1,
      pausedAt: 't',
      snapshot: { displayName: 'x', matchName: 'AE.x', mediaType: 'video', params: [] },
    };
    const out = sanitizePausedEffects({
      version: 1,
      items: [good, { id: 1 }, null, { ...good, originalIndex: 'x' }, { ...good, snapshot: {} }, { ...good, id: 'b', position: 'no' }],
    });
    expect(out.map((e) => e.id)).toEqual(['a', 'b']);
    expect(out[0].position).toBe(1);
    expect(out[1].position).toBeUndefined();
    expect(sanitizePausedEffects('garbage')).toEqual([]);
    expect(sanitizePausedEffects(undefined)).toEqual([]);
  });
});
