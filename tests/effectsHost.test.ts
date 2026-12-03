import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

function createFakeProp(name: string, val: unknown, color?: number[]) {
  let current = val;
  let currentColor = color;
  let tv = false;
  const keys = new Map<string, { value: unknown; color?: number[]; interp: number }>();

  return {
    displayName: name,
    getValue: () => current,
    setValue: (v: unknown) => {
      current = v;
    },
    getColorValue: () => {
      if (!currentColor) throw new Error('not color');
      return currentColor;
    },
    setColorValue: (a: number, r: number, g: number, b: number) => {
      currentColor = [a, r, g, b];
    },
    isTimeVarying: () => tv,
    setTimeVarying: (b: boolean) => {
      tv = b;
    },
    addKey: (t: { ticks: string }) => {
      keys.set(t.ticks, { value: current, color: currentColor, interp: 0 });
    },
    setValueAtKey: (t: { ticks: string }, v: unknown) => {
      const k = keys.get(t.ticks) ?? { value: v, interp: 0 };
      k.value = v;
      keys.set(t.ticks, k);
    },
    getValueAtKey: (t: { ticks: string }) => keys.get(t.ticks)?.value ?? current,
    setInterpolationTypeAtKey: (t: { ticks: string }, mode: number) => {
      const k = keys.get(t.ticks);
      if (k) k.interp = mode;
    },
    getInterpolationTypeAtKey: (t: { ticks: string }) => keys.get(t.ticks)?.interp ?? 0,
    getKeys: () => [...keys.keys()].map((ticks) => ({ ticks })),
    _keys: keys,
  };
}

describe('effectsHost ExtendScript bundle', () => {
  it('lists installed QE effects, applies effects, captures multiple effects into one stack preset, and reapplies the stack', () => {
    const jsxCode = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', 'dist', 'jsx', 'albert-ppro.jsx'),
      'utf8',
    );

    const glowFxTemplate = {
      name: 'S_Glow',
      makeComponent: () => ({
        displayName: 'S_Glow',
        matchName: 'AE.S_Glow',
        properties: Object.assign(
          [createFakeProp('Brightness', 1.0), createFakeProp('Glow Color', 0, [255, 255, 255, 255])],
          { numItems: 2 },
        ),
      }),
    };
    const blurFxTemplate = {
      name: 'Gaussian Blur',
      makeComponent: () => ({
        displayName: 'Gaussian Blur',
        matchName: 'AE.ADBE Gaussian Blur 2',
        properties: Object.assign([createFakeProp('Blurriness', 0)], { numItems: 1 }),
      }),
    };

    const clip1Components = Object.assign(
      [
        {
          displayName: 'Motion',
          matchName: 'AE.ADBE Motion',
          properties: Object.assign([createFakeProp('Scale', 100)], { numItems: 1 }),
        },
        {
          displayName: 'S_Glow',
          matchName: 'AE.S_Glow',
          properties: Object.assign(
            [createFakeProp('Brightness', 2.4), createFakeProp('Glow Color', 0, [255, 61, 139, 255])],
            { numItems: 2 },
          ),
        },
        {
          displayName: 'Gaussian Blur',
          matchName: 'AE.ADBE Gaussian Blur 2',
          properties: Object.assign([createFakeProp('Blurriness', 18)], { numItems: 1 }),
        },
      ],
      { numItems: 3 },
    );

    const clip1 = {
      nodeId: 'clip-1',
      name: 'ClipA.mp4',
      start: { ticks: '0', seconds: 0 },
      end: { ticks: '254016000000', seconds: 1 },
      components: clip1Components,
    };

    const clip2Components = Object.assign(
      [
        {
          displayName: 'Motion',
          matchName: 'AE.ADBE Motion',
          properties: Object.assign([createFakeProp('Scale', 100)], { numItems: 1 }),
        },
      ],
      { numItems: 1 },
    );
    const clip2 = {
      nodeId: 'clip-2',
      name: 'ClipB.mp4',
      start: { ticks: '254016000000', seconds: 1 },
      end: { ticks: '508032000000', seconds: 2 },
      components: clip2Components,
    };

    let currentSel: unknown[] = [clip1];

    const qeClips = [
      {
        name: 'ClipA.mp4',
        start: { ticks: '0', seconds: 0 },
        addVideoEffect: (fx: typeof glowFxTemplate) => {
          const c = fx.makeComponent();
          clip1Components.push(c);
          clip1Components.numItems = clip1Components.length;
        },
      },
      {
        name: 'ClipB.mp4',
        start: { ticks: '254016000000', seconds: 1 },
        addVideoEffect: (fx: typeof glowFxTemplate) => {
          const c = fx.makeComponent();
          clip2Components.push(c);
          clip2Components.numItems = clip2Components.length;
        },
        get numComponents() {
          return clip2Components.length;
        },
        getComponentAt: (idx: number) => {
          const domComp = clip2Components[idx];
          if (!domComp) return null;
          return {
            name: domComp.displayName,
            matchName: domComp.matchName,
            remove: () => {
              clip2Components.splice(idx, 1);
              clip2Components.numItems = clip2Components.length;
            },
          };
        },
      },
    ];

    const vTrack = Object.assign({ clips: Object.assign([clip1, clip2], { numItems: 2 }) });
    const seq = {
      videoTracks: Object.assign([vTrack], { numTracks: 1 }),
      audioTracks: Object.assign([], { numTracks: 0 }),
      getSelection: () => currentSel,
      getSettings: () => ({ videoFrameRate: { ticks: 8467200000 } }),
    };

    const qeTrack = {
      numItems: 2,
      getItemAt: (idx: number) => qeClips[idx],
    };

    const qeProj = {
      getVideoEffectList: () => ['S_Glow', 'Gaussian Blur', 'Lumetri Color'],
      getAudioEffectList: () => ['Parametric Equalizer'],
      getVideoTransitionList: () => ['Cross Dissolve'],
      getAudioTransitionList: () => ['Constant Power'],
      getVideoEffectByName: (n: string) =>
        n === 'S_Glow' ? glowFxTemplate : n === 'Gaussian Blur' ? blurFxTemplate : null,
      getActiveSequence: () => ({
        getVideoTrackAt: () => qeTrack,
        getAudioTrackAt: () => null,
      }),
    };

    const sandbox: Record<string, unknown> = {
      $: {},
      Time: class {
        ticks = '0';
        seconds = 0;
      },
      app: {
        enableQE: () => {},
        project: { activeSequence: seq },
      },
      qe: { project: qeProj },
      ExternalObject: class {},
      CSXSEvent: class {
        dispatch() {}
      },
    };
    vm.runInNewContext(jsxCode, sandbox);
    const albert = (sandbox.$ as { albert: Record<string, (arg?: string) => string> }).albert;

    const catalog = JSON.parse(albert.getInstalledEffects()).result;
    expect(catalog.videoEffects).toEqual(['Gaussian Blur', 'Lumetri Color', 'S_Glow']);
    expect(catalog.audioEffects).toEqual(['Parametric Equalizer']);

    const state1 = JSON.parse(albert.getClipEffectsState()).result;
    expect(state1.components).toHaveLength(3);
    expect(state1.components[0].isIntrinsic).toBe(true);
    expect(state1.components[1].properties[1].kind).toBe('color');

    // Capture components 1 and 2 (S_Glow + Gaussian Blur) into a single preset stack
    const captured = JSON.parse(
      albert.captureClipEffectsPreset(JSON.stringify({ componentIndices: [1, 2] })),
    ).result;
    expect(captured.components).toHaveLength(2);

    // Apply the multi-effect preset stack onto ClipB!
    currentSel = [clip2];
    const applied = JSON.parse(
      albert.applyEffectStackPreset(JSON.stringify({ components: captured.components })),
    ).result;
    expect(applied.appliedComponents).toBe(2);
    expect(applied.skippedComponents).toEqual([]);
    expect(applied.updatedParams).toBe(3);

    expect(clip2Components).toHaveLength(3); // Motion + S_Glow + Gaussian Blur
    expect(clip2Components[1].properties[0].getValue()).toBe(2.4);
    expect(clip2Components[1].properties[1].getColorValue()).toEqual([255, 61, 139, 255]);
    expect(clip2Components[2].properties[0].getValue()).toBe(18);

    // Batch-apply multiple catalog effects in selection order onto ClipB
    const batchApplied = JSON.parse(
      albert.applyMultipleInstalledEffects(
        JSON.stringify({
          effects: [
            { effectName: 'Gaussian Blur', effectKind: 'videoEffect' },
            { effectName: 'S_Glow', effectKind: 'videoEffect' },
          ],
        }),
      ),
    ).result;
    expect(batchApplied.appliedEffects).toBe(2);
    expect(batchApplied.appliedOperations).toBe(2);
    expect(clip2Components).toHaveLength(5);
    expect(clip2Components[3].displayName).toBe('Gaussian Blur');
    expect(clip2Components[4].displayName).toBe('S_Glow');

    // Remove the non-intrinsic component at index 3 (Gaussian Blur) and reject intrinsic Motion (index 0)
    const remRes = JSON.parse(albert.removeClipEffect(JSON.stringify({ componentIndex: 3 }))).result;
    expect(remRes).toEqual({ ok: true, removedName: 'Gaussian Blur' });
    expect(clip2Components).toHaveLength(4);
    const intrinsicErr = JSON.parse(albert.removeClipEffect(JSON.stringify({ componentIndex: 0 }))).error;
    expect(intrinsicErr).toContain('não podem ser removidos');
  });
});
