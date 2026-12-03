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
    areKeyframesSupported: () => true,
    addKey: (t: { ticks: string }) => {
      keys.set(t.ticks, { value: current, color: currentColor, interp: 0 });
    },
    removeKey: (t: { ticks: string }) => {
      keys.delete(t.ticks);
    },
    setValueAtKey: (t: { ticks: string }, v: unknown) => {
      const k = keys.get(t.ticks) ?? { value: v, interp: 0 };
      k.value = v;
      keys.set(t.ticks, k);
    },
    getValueAtKey: (t: { ticks: string }) => keys.get(t.ticks)?.value ?? current,
    setColorValueAtKey: (t: { ticks: string }, a: number, r: number, g: number, b: number) => {
      const k = keys.get(t.ticks) ?? { value: 0, interp: 0 };
      k.color = [a, r, g, b];
      keys.set(t.ticks, k);
    },
    getColorValueAtKey: (t: { ticks: string }) => keys.get(t.ticks)?.color ?? currentColor,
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

  it('preserves duplicate param displayNames (Rounded Crop), creates/toggles playhead keyframes, and deduplicates duplicate clip selection refs', () => {
    const jsxCode = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', 'dist', 'jsx', 'albert-ppro.jsx'),
      'utf8',
    );
    const TICKS = 254016000000;

    function makeRoundedCropProps(leftVal: number, rightVal: number, bottomVal: number, appliedVer: number) {
      const list = [
        createFakeProp('Error occurred', false),
        createFakeProp('Left', leftVal),
        createFakeProp('Right', rightVal),
        createFakeProp('Top', 0),
        createFakeProp('Bottom', bottomVal),
        createFakeProp('Param 6', false),
        createFakeProp('Roundness', leftVal > 0 ? 5 : 0),
        createFakeProp('Left', 0),
        createFakeProp('Right', 0),
        createFakeProp('Top', 0),
        createFakeProp('Bottom', 0),
        createFakeProp('_ Applied Version', appliedVer),
      ];
      return Object.assign(list, { numItems: list.length });
    }

    const srcComp = {
      displayName: 'Rounded Crop',
      matchName: 'AE.Impact_Crop_FX',
      properties: makeRoundedCropProps(5.1, 5.1, 0.2, 260000),
    };
    const motionPropPos = createFakeProp('Position', [0.5, 0.5]);
    const motionComp = {
      displayName: 'Motion',
      matchName: 'AE.ADBE Motion',
      properties: Object.assign([motionPropPos], { numItems: 1 }),
    };

    const clip1Components = Object.assign([motionComp, srcComp], { numItems: 2 });
    const clip1 = {
      nodeId: 'clip-rc-src',
      name: 'Source.mp4',
      start: { ticks: '0', seconds: 0 },
      end: { ticks: String(10 * TICKS), seconds: 10 },
      inPoint: { ticks: String(20 * TICKS), seconds: 20 },
      outPoint: { ticks: String(30 * TICKS), seconds: 30 },
      components: clip1Components,
    };

    const targetMotionPos = createFakeProp('Position', [0.5, 0.5]);
    const targetMotion = {
      displayName: 'Motion',
      matchName: 'AE.ADBE Motion',
      properties: Object.assign([targetMotionPos], { numItems: 1 }),
    };
    const clip2Components: any = Object.assign([targetMotion], { numItems: 1 });
    const clip2 = {
      nodeId: 'clip-rc-dst',
      name: 'Target.mp4',
      start: { ticks: String(10 * TICKS), seconds: 10 },
      end: { ticks: String(20 * TICKS), seconds: 20 },
      inPoint: { ticks: String(20 * TICKS), seconds: 20 },
      outPoint: { ticks: String(30 * TICKS), seconds: 30 },
      components: clip2Components,
    };

    let currentSel: any[] = [clip1];
    let playheadTicks = 12 * TICKS; // 2s into clip2 (start=10s) => 22s source media time (ratio 0.2)

    const seq = {
      frameSizeHorizontal: 3840,
      frameSizeVertical: 2160,
      getSettings: () => ({ videoFrameRate: { ticks: String(Math.round(TICKS / 30)) } }),
      getPlayerPosition: () => ({ ticks: String(playheadTicks), seconds: playheadTicks / TICKS }),
      getSelection: () => currentSel,
      videoTracks: Object.assign(
        [
          {
            clips: Object.assign([clip1, clip2], { numItems: 2 }),
          },
        ],
        { numTracks: 1 },
      ),
      audioTracks: Object.assign([], { numTracks: 0 }),
    };

    const qeItems = [
      {
        type: 'Clip',
        name: 'Source.mp4',
        start: clip1.start,
        numComponents: 2,
        addVideoEffect: () => {},
      },
      {
        type: 'Clip',
        name: 'Target.mp4',
        start: clip2.start,
        numComponents: 1,
        addVideoEffect: (fx: any) => {
          clip2Components.push(fx.makeComponent());
          clip2Components.numItems = clip2Components.length;
        },
      },
    ];

    const roundedCropTemplate = {
      name: 'Rounded Crop',
      makeComponent: () => ({
        displayName: 'Rounded Crop',
        matchName: 'AE.Impact_Crop_FX',
        properties: makeRoundedCropProps(0, 0, 0, 270002),
      }),
    };

    const sandbox: Record<string, unknown> = {
      $: {},
      Time: class {
        ticks = '0';
        seconds = 0;
      },
      app: { enableQE: () => {}, project: { activeSequence: seq } },
      qe: {
        project: {
          getVideoEffectByName: (n: string) => (n === 'Rounded Crop' ? roundedCropTemplate : null),
          getActiveSequence: () => ({
            getVideoTrackAt: () => ({
              numItems: 2,
              getItemAt: (idx: number) => qeItems[idx] ?? null,
            }),
            getAudioTrackAt: () => null,
          }),
        },
      },
      ExternalObject: class {},
      CSXSEvent: class {
        dispatch() {}
      },
    };
    vm.runInNewContext(jsxCode, sandbox);
    const albert = (sandbox.$ as { albert: Record<string, (arg?: string) => string> }).albert;

    // 1) Capture Rounded Crop and verify internal metadata (_ Applied Version, Error occurred) omitted
    const captured = JSON.parse(
      albert.captureClipEffectsPreset(JSON.stringify({ componentIndices: [1] })),
    ).result;
    expect(captured.components[0].params.some((p: any) => p.displayName === '_ Applied Version')).toBe(false);

    // Also simulate a legacy preset containing trailing duplicate "Left"=0 and "_ Applied Version"=260000
    const legacySpec = [
      {
        ...captured.components[0],
        params: [
          { paramIndex: 0, displayName: 'Error occurred', kind: 'boolean', value: true },
          ...captured.components[0].params,
          { paramIndex: 11, displayName: '_ Applied Version', kind: 'number', value: 260000 },
        ],
      },
    ];
    currentSel = [clip2];
    JSON.parse(albert.applyEffectStackPreset(JSON.stringify({ components: legacySpec })));

    const appliedCrop = clip2Components[1];
    expect(appliedCrop.properties[1].getValue()).toBe(5.1); // First "Left" NOT overwritten by trailing "Left"=0
    expect(appliedCrop.properties[2].getValue()).toBe(5.1);
    expect(appliedCrop.properties[4].getValue()).toBe(0.2);
    expect(appliedCrop.properties[7].getValue()).toBe(0);   // Second "Left" stayed 0
    expect(appliedCrop.properties[11].getValue()).toBe(270002); // "_ Applied Version" NOT overwritten

    // 2) Deduplicate repeated clip references in seq.getSelection() so effect only applies once
    currentSel = [clip2, clip2, clip2];
    const singleRes = JSON.parse(
      albert.applyInstalledEffect(
        JSON.stringify({ effectName: 'Rounded Crop', effectKind: 'videoEffect' }),
      ),
    ).result;
    expect(singleRes.appliedCount).toBe(1);
    expect(clip2Components).toHaveLength(3); // Only 1 new instance added, not 3x

    // 3) Clicking Stopwatch creates keyframe #1 at playhead mapped to source time (inPoint + offset)
    currentSel = [clip2];
    JSON.parse(
      albert.setClipEffectParam(
        JSON.stringify({
          clipNodeId: 'clip-rc-dst',
          componentIndex: 0,
          paramIndex: 0,
          kind: 'point2d',
          setTimeVarying: true,
        }),
      ),
    );
    expect(targetMotionPos.isTimeVarying()).toBe(true);
    expect(targetMotionPos.getKeys()).toEqual([{ ticks: String(22 * TICKS) }]);

    // Scrubbing while time-varying adds keyframe #2 at new playhead
    playheadTicks = 16 * TICKS; // 6s into clip2 => 26s source time
    JSON.parse(
      albert.setClipEffectParam(
        JSON.stringify({
          clipNodeId: 'clip-rc-dst',
          componentIndex: 0,
          paramIndex: 0,
          kind: 'point2d',
          value: [0.75, 0.4],
        }),
      ),
    );
    expect(targetMotionPos.getKeys()).toHaveLength(2);
    expect(targetMotionPos.getValueAtKey({ ticks: String(26 * TICKS) })).toEqual([0.75, 0.4]);

    // toggleKeyframeAtPlayhead at existing key removes it; calling again recreates it
    JSON.parse(
      albert.setClipEffectParam(
        JSON.stringify({
          clipNodeId: 'clip-rc-dst',
          componentIndex: 0,
          paramIndex: 0,
          kind: 'point2d',
          toggleKeyframeAtPlayhead: true,
        }),
      ),
    );
    expect(targetMotionPos.getKeys()).toHaveLength(1);
  });
});
