import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import {
  applyComponentsToHostClip,
  captureClipEffectsPresetAction,
  moveClipEffectKeyframeAction,
  reorderClipEffectsAction,
} from '../src/jsx/effectsHost';
import { isTransitionPresetWithParams } from '../src/shared/effectsUtils';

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

  it('aligns Premiere Effect Controls order when DOM prepends, reorders effects preserving keyframes/params, and guards unresolvable effects', () => {
    const jsxCode = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', 'dist', 'jsx', 'albert-ppro.jsx'),
      'utf8',
    );
    const TICKS = 254016000000;

    function buildRoundedCropProps() {
      const leftProp = createFakeProp('Left', 0);
      const list = [
        leftProp,
        createFakeProp('Right', 0),
        createFakeProp('Roundness', 0),
        createFakeProp('Left', 0),
      ];
      return Object.assign(list, { numItems: list.length });
    }

    function buildDropShadowProps() {
      const list = [
        createFakeProp('Shadow Color', 0, [255, 0, 0, 0]),
        createFakeProp('Opacity', 127),
      ];
      return Object.assign(list, { numItems: list.length });
    }

    const opacityComp = {
      displayName: 'Opacity',
      matchName: 'AE.ADBE Opacity',
      properties: Object.assign([createFakeProp('Opacity', 100)], { numItems: 1 }),
    };
    const motionComp = {
      displayName: 'Motion',
      matchName: 'AE.ADBE Motion',
      properties: Object.assign([createFakeProp('Scale', 100)], { numItems: 1 }),
    };

    const domComps: any = Object.assign([opacityComp, motionComp], { numItems: 2 });
    const qeComps: Array<{ name: string; matchName: string }> = [
      { name: 'Opacity', matchName: 'AE.ADBE Opacity' },
      { name: 'Motion', matchName: 'AE.ADBE Motion' },
    ];

    const clip = {
      nodeId: 'clip-order-1',
      name: 'video proxmox.mp4',
      start: { ticks: '0', seconds: 0 },
      end: { ticks: String(5 * TICKS), seconds: 5 },
      inPoint: { ticks: '0', seconds: 0 },
      outPoint: { ticks: String(5 * TICKS), seconds: 5 },
      components: domComps,
    };

    const makeQeComp = (entry: { name: string; matchName: string }) => ({
      name: entry.name,
      matchName: entry.matchName,
      remove: () => {
        const qi = qeComps.indexOf(entry);
        if (qi >= 0) qeComps.splice(qi, 1);
        const di = domComps.findIndex(
          (c: any) => c.matchName === entry.matchName && c.displayName === entry.name,
        );
        if (di >= 0) {
          domComps.splice(di, 1);
          domComps.numItems = domComps.length;
        }
      },
    });

    const seq = {
      frameSizeHorizontal: 3840,
      frameSizeVertical: 2160,
      getSettings: () => ({ videoFrameRate: { ticks: String(Math.round(TICKS / 30)) } }),
      getPlayerPosition: () => ({ ticks: String(1 * TICKS), seconds: 1 }),
      getSelection: () => [clip],
      videoTracks: Object.assign([{ clips: Object.assign([clip], { numItems: 1 }) }], { numTracks: 1 }),
      audioTracks: Object.assign([], { numTracks: 0 }),
    };

    // Simulate Premiere behavior: DOM prepends non-intrinsic effects at index 2 while QE/UI appends in execution order
    const qeItem: any = {
      type: 'Clip',
      name: 'video proxmox.mp4',
      start: clip.start,
      get numComponents() {
        return qeComps.length;
      },
      getComponentAt: (idx: number) => (qeComps[idx] ? makeQeComp(qeComps[idx]) : null),
      addVideoEffect: (fx: any) => {
        qeComps.push({ name: fx.name, matchName: fx.matchName });
        domComps.splice(2, 0, fx.makeComponent());
        domComps.numItems = domComps.length;
      },
    };

    const templates: Record<string, any> = {
      'Drop Shadow': {
        name: 'Drop Shadow',
        matchName: 'AE.ADBE Drop Shadow',
        makeComponent: () => ({
          displayName: 'Drop Shadow',
          matchName: 'AE.ADBE Drop Shadow',
          properties: buildDropShadowProps(),
        }),
      },
      'Rounded Crop': {
        name: 'Rounded Crop',
        matchName: 'AE.Impact_Crop_FX',
        makeComponent: () => ({
          displayName: 'Rounded Crop',
          matchName: 'AE.Impact_Crop_FX',
          properties: buildRoundedCropProps(),
        }),
      },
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
          getVideoEffectByName: (n: string) => templates[n] ?? null,
          getActiveSequence: () => ({
            getVideoTrackAt: () => ({ numItems: 1, getItemAt: () => qeItem }),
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

    // 1) Apply stack [Drop Shadow, Rounded Crop]; DOM prepends Rounded Crop before Drop Shadow
    JSON.parse(
      albert.applyEffectStackPreset(
        JSON.stringify({
          components: [
            {
              displayName: 'Drop Shadow',
              matchName: 'AE.ADBE Drop Shadow',
              mediaType: 'video',
              params: [{ paramIndex: 1, displayName: 'Opacity', kind: 'number', value: 204 }],
            },
            {
              displayName: 'Rounded Crop',
              matchName: 'AE.Impact_Crop_FX',
              mediaType: 'video',
              params: [
                {
                  paramIndex: 0,
                  displayName: 'Left',
                  kind: 'number',
                  value: 5.1,
                  isTimeVarying: true,
                  keyframes: [
                    { offsetRatio: 0.2, relSeconds: 1, value: 2.5, interp: 5 },
                    { offsetRatio: 0.8, relSeconds: 4, value: 5.1, interp: 5 },
                  ],
                },
                { paramIndex: 2, displayName: 'Roundness', kind: 'number', value: 5 },
                { paramIndex: 3, displayName: 'Left', kind: 'number', value: 0 },
              ],
            },
          ],
        }),
      ),
    );

    // Raw DOM is [Opacity, Motion, Rounded Crop, Drop Shadow], but Albert aligns with Premiere Effect Controls UI order
    expect(domComps.map((c: any) => c.displayName)).toEqual([
      'Opacity',
      'Motion',
      'Rounded Crop',
      'Drop Shadow',
    ]);
    const stateBeforeReorder = JSON.parse(albert.getClipEffectsState()).result;
    expect(stateBeforeReorder.components.map((c: any) => c.displayName)).toEqual([
      'Motion',
      'Opacity',
      'Drop Shadow',
      'Rounded Crop',
    ]);

    const dropIdx = stateBeforeReorder.components[2].componentIndex;
    const cropIdx = stateBeforeReorder.components[3].componentIndex;

    // 2) Reorder from Albert: put Rounded Crop BEFORE Drop Shadow -> [cropIdx, dropIdx]
    const reordered = JSON.parse(
      albert.reorderClipEffects(JSON.stringify({ orderedComponentIndices: [cropIdx, dropIdx] })),
    ).result;
    expect(reordered).toEqual({ ok: true, reorderedCount: 2 });

    // Verify Premiere UI/QE execution stack actually moved Rounded Crop before Drop Shadow
    expect(qeComps.map((q) => q.name)).toEqual(['Opacity', 'Motion', 'Rounded Crop', 'Drop Shadow']);
    const stateAfterReorder = JSON.parse(albert.getClipEffectsState()).result;
    expect(stateAfterReorder.components.map((c: any) => c.displayName)).toEqual([
      'Motion',
      'Opacity',
      'Rounded Crop',
      'Drop Shadow',
    ]);

    // Verify all values, duplicate param slots, AND baked Bezier keyframes survived reordering intact
    const cropBefore = stateBeforeReorder.components[3];
    const cropAfter = stateAfterReorder.components[2];
    const dropAfter = stateAfterReorder.components[3];
    expect(cropAfter.properties[0].displayName).toBe('Left');
    expect(cropAfter.properties[0].keyframes.length).toBeGreaterThan(2);
    expect(cropAfter.properties[0].keyframes).toEqual(cropBefore.properties[0].keyframes);
    expect(cropAfter.properties[0].keyframes[0].value).toBe(2.5);
    expect(cropAfter.properties[0].keyframes[cropAfter.properties[0].keyframes.length - 1].value).toBe(5.1);
    expect(cropAfter.properties[2].value).toBe(5);
    expect(cropAfter.properties[3].value).toBe(0);
    expect(dropAfter.properties[1].value).toBe(204);

    // Verify captureClipEffectsPreset preserves the new Effect Controls order
    const capturedAfter = JSON.parse(
      albert.captureClipEffectsPreset(
        JSON.stringify({ componentIndices: [cropAfter.componentIndex, dropAfter.componentIndex] }),
      ),
    ).result;
    expect(capturedAfter.components.map((c: any) => c.displayName)).toEqual([
      'Rounded Crop',
      'Drop Shadow',
    ]);

    // 3) Preflight check: refuse reorder without deleting anything if a clip has an unresolvable effect
    qeComps.push({ name: 'MissingThirdPartyFX', matchName: 'AE.Missing' });
    domComps.push({
      displayName: 'MissingThirdPartyFX',
      matchName: 'AE.Missing',
      properties: Object.assign([], { numItems: 0 }),
    });
    domComps.numItems = domComps.length;
    const beforeAbortCount = domComps.length;
    const abortRes = JSON.parse(
      albert.reorderClipEffects(JSON.stringify({ orderedComponentIndices: [cropAfter.componentIndex] })),
    );
    expect(abortRes.error).toContain('para reordenar sem perda');
    expect(domComps).toHaveLength(beforeAbortCount);

    // 4) Dual-prepend case (when BOTH QE & DOM prepend at index 2): calibration flips non-intrinsic order back to UI order
    const dualDom: any = Object.assign([opacityComp, motionComp], { numItems: 2 });
    const dualQe: Array<{ name: string; matchName: string }> = [
      { name: 'Opacity', matchName: 'AE.ADBE Opacity' },
      { name: 'Motion', matchName: 'AE.ADBE Motion' },
    ];
    const dualClip = { ...clip, nodeId: 'clip-dual', components: dualDom };
    const dualQeItem = {
      type: 'Clip',
      name: 'video proxmox.mp4',
      start: clip.start,
      get numComponents() {
        return dualQe.length;
      },
      getComponentAt: (idx: number) =>
        dualQe[idx] ? { name: dualQe[idx].name, matchName: dualQe[idx].matchName } : null,
      addVideoEffect: (fx: any) => {
        dualQe.splice(2, 0, { name: fx.name, matchName: fx.matchName });
        dualDom.splice(2, 0, fx.makeComponent());
        dualDom.numItems = dualDom.length;
      },
    };
    const dualSandbox: Record<string, unknown> = {
      $: {},
      Time: class {
        ticks = '0';
        seconds = 0;
      },
      app: {
        enableQE: () => {},
        project: {
          activeSequence: {
            ...seq,
            getSelection: () => [dualClip],
            videoTracks: Object.assign([{ clips: Object.assign([dualClip], { numItems: 1 }) }], {
              numTracks: 1,
            }),
          },
        },
      },
      qe: {
        project: {
          getVideoEffectByName: (n: string) => templates[n] ?? null,
          getActiveSequence: () => ({
            getVideoTrackAt: () => ({ numItems: 1, getItemAt: () => dualQeItem }),
            getAudioTrackAt: () => null,
          }),
        },
      },
      ExternalObject: class {},
      CSXSEvent: class {
        dispatch() {}
      },
    };
    vm.runInNewContext(jsxCode, dualSandbox);
    const dualAlbert = (dualSandbox.$ as { albert: Record<string, (arg?: string) => string> }).albert;
    JSON.parse(
      dualAlbert.applyMultipleInstalledEffects(
        JSON.stringify({
          effects: [
            { effectName: 'Rounded Crop', effectKind: 'videoEffect' },
            { effectName: 'Drop Shadow', effectKind: 'videoEffect' },
          ],
        }),
      ),
    );
    const dualState = JSON.parse(dualAlbert.getClipEffectsState()).result;
    expect(dualState.components.map((c: any) => c.displayName)).toEqual([
      'Motion',
      'Opacity',
      'Rounded Crop',
      'Drop Shadow',
    ]);
  });

  it('applies transition presets with 5-arg addTransition, restores transition params, resolves aliases, and handles Bricks timeline drops', () => {
    const jsxCode = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', 'dist', 'jsx', 'albert-ppro.jsx'),
      'utf8',
    );
    const TICKS = 254016000000;

    const addTransitionCalls: Array<{
      name: string;
      atStart: boolean;
      tc: string | undefined;
      extra0: unknown;
      align: unknown;
    }> = [];
    const slideProp = createFakeProp('Slide', 0);

    const pushTrTemplate: { name?: string; matchName: string } = {
      name: 'Push',
      matchName: 'AE.ADBE Push',
    };
    const glitchTrTemplate = {
      name: 'BCC+Video Glitch Dissolve',
      matchName: 'AE.BCC_VIDEOGLITCHDISSOLVE',
    };

    const clipA: any = {
      nodeId: 'clip-a',
      name: 'ClipA.mp4',
      start: { ticks: '0', seconds: 0 },
      end: { ticks: String(4 * TICKS), seconds: 4 },
      inPoint: { ticks: '0', seconds: 0 },
      outPoint: { ticks: String(4 * TICKS), seconds: 4 },
      projectItem: { name: 'ClipA.mp4', getMediaPath: () => 'C:\\Media\\ClipA.mp4' },
      components: Object.assign(
        [
          {
            displayName: 'Motion',
            matchName: 'AE.ADBE Motion',
            properties: Object.assign([], { numItems: 0 }),
          },
        ],
        { numItems: 1 },
      ),
    };

    const bricksClip: any = {
      nodeId: 'clip-bricks-1',
      name: 'albert_fx_1.albertbricks',
      start: { ticks: String(Math.round(2.96 * TICKS)), seconds: 2.96 },
      end: { ticks: String(Math.round(3.04 * TICKS)), seconds: 3.04 },
      inPoint: { ticks: '0', seconds: 0 },
      outPoint: { ticks: String(Math.round(0.08 * TICKS)), seconds: 0.08 },
      projectItem: {
        name: 'albert_fx_1.albertbricks',
        getMediaPath: () => 'C:\\Temp\\albert_fx_1.albertbricks',
      },
    };

    let trackClips: any[] = [clipA];
    let track2Clips: any[] = [];
    const trackTransitions: any = Object.assign([], { numItems: 0 });
    const vTrack0: any = {
      get clips() {
        return Object.assign(trackClips, { numItems: trackClips.length });
      },
      transitions: trackTransitions,
    };
    const vTrack1: any = {
      get clips() {
        return Object.assign(track2Clips, { numItems: track2Clips.length });
      },
    };

    let currentSelection: any[] = [clipA];
    let undoCalls = 0;
    let blockTransitions = false;

    const qeClipA: any = {
      name: 'ClipA.mp4',
      start: clipA.start,
      addTransition: (
        fx: { name: string },
        atStart: boolean,
        tc?: string,
        extra0?: unknown,
        align?: unknown,
      ) => {
        addTransitionCalls.push({ name: fx.name, atStart, tc, extra0, align });
        // Reject 1-arg calls or non-5-arg calls to match Premiere behavior where wrong signature fails silently
        if (blockTransitions || tc === undefined || align === undefined) {
          return false;
        }
        const cutTicks = atStart ? Number(clipA.start.ticks) : Number(clipA.end.ticks);
        trackTransitions.push({
          name: fx.name,
          start: { ticks: String(atStart ? cutTicks : cutTicks - TICKS), seconds: 0 },
          end: { ticks: String(atStart ? cutTicks + TICKS : cutTicks), seconds: 1 },
          components: Object.assign(
            [
              {
                displayName: fx.name,
                matchName: fx.name === 'Push' ? 'AE.ADBE Push' : 'AE.BCC_VIDEOGLITCHDISSOLVE',
                properties: Object.assign([slideProp], { numItems: 1 }),
              },
            ],
            { numItems: 1 },
          ),
        });
        trackTransitions.numItems = trackTransitions.length;
        return true;
      },
    };

    const seq: any = {
      frameSizeHorizontal: 1920,
      frameSizeVertical: 1080,
      getSettings: () => ({ videoFrameRate: { ticks: String(Math.round(TICKS / 30)) } }),
      getPlayerPosition: () => ({ ticks: String(Math.round(0.5 * TICKS)), seconds: 0.5 }),
      getSelection: () => currentSelection,
      setSelection: (next: any[]) => {
        currentSelection = next;
      },
      videoTracks: Object.assign([vTrack0, vTrack1], { numTracks: 2 }),
      audioTracks: Object.assign([], { numTracks: 0 }),
    };

    let returnEmptyWrapperForMissing = true;
    const qeTransitionsList: any[] = [];
    let useQeTrackOnlyForTransitions = false;
    let onlyAllowTwoArgTransition = false;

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
      qe: {
        project: {
          undo: () => {
            undoCalls++;
            trackClips = [clipA];
            track2Clips = [];
          },
          getVideoTransitionList: () => ['Push', 'BCC+Video Glitch Dissolve'],
          getVideoTransitionByName: (name: string) => {
            if (name === 'Push') return pushTrTemplate;
            if (name === 'BCC+Video Glitch Dissolve') return glitchTrTemplate;
            // Real Premiere Pro QE returns an empty wrapper object ({ name: "" }) for unknown names
            return returnEmptyWrapperForMissing ? { name: '' } : null;
          },
          getActiveSequence: () => ({
            numVideoTracks: 2,
            numAudioTracks: 0,
            getVideoTrackAt: (tIdx: number) =>
              tIdx === 0
                ? {
                    numItems: 1,
                    getItemAt: () => qeClipA,
                    get numTransitions() {
                      return qeTransitionsList.length;
                    },
                    getTransitionAt: (idx: number) => qeTransitionsList[idx] ?? null,
                  }
                : { numItems: 0, getItemAt: () => null, numTransitions: 0 },
            getAudioTrackAt: () => null,
          }),
        },
      },
      ExternalObject: class {},
      CSXSEvent: class {
        dispatch() {}
      },
    };

    const origAddTransition = qeClipA.addTransition;
    qeClipA.addTransition = (
      fx: { name: string },
      atStart: boolean,
      tc?: string,
      extra0?: unknown,
      align?: unknown,
    ) => {
      if (useQeTrackOnlyForTransitions) {
        addTransitionCalls.push({ name: fx.name, atStart, tc, extra0, align });
        if (onlyAllowTwoArgTransition && tc !== undefined) {
          return undefined;
        }
        qeTransitionsList.push({
          name: fx.name,
          start: clipA.start,
          numComponents: 1,
          getComponentAt: () => ({
            getParamList: () => ['Slide'],
            setParamValue: (pName: string, v: unknown) => {
              if (pName === 'Slide') slideProp.setValue(v);
            },
          }),
        });
        return undefined;
      }
      return origAddTransition(fx, atStart, tc, extra0, align);
    };

    vm.runInNewContext(jsxCode, sandbox);
    const albert = (sandbox.$ as { albert: Record<string, (arg?: string) => string> }).albert;

    // 1. Apply transition stack preset using AE.AE_Impact_Push alias + trimmed glitch dissolve + param restore
    const presetRes = JSON.parse(
      albert.applyEffectStackPreset(
        JSON.stringify({
          transitionEdge: 'end',
          components: [
            {
              displayName: 'Push',
              matchName: 'AE.AE_Impact_Push',
              mediaType: 'video',
              effectKind: 'videoTransition',
              transitionDurationTicks: TICKS,
              params: [{ paramIndex: 0, displayName: 'Slide', kind: 'number', value: 1 }],
            },
          ],
        }),
      ),
    ).result;

    expect(presetRes.appliedComponents).toBe(1);
    expect(presetRes.updatedParams).toBe(1);
    expect(slideProp.getValue()).toBe(1);
    expect(trackTransitions.numItems).toBe(1);
    expect(addTransitionCalls[0]).toEqual({
      name: 'Push',
      atStart: false,
      tc: '00:00:01:00',
      extra0: '0',
      align: 0,
    });

    // 2. Apply transition from catalog with leading space via getVideoTransitionList normalized match
    const catRes = JSON.parse(
      albert.applyInstalledEffect(
        JSON.stringify({
          effectName: ' BCC+Video Glitch Dissolve',
          effectKind: 'videoTransition',
          transitionEdge: 'start',
        }),
      ),
    ).result;
    expect(catRes.appliedCount).toBe(1);
    expect(trackTransitions.numItems).toBe(2);
    expect(addTransitionCalls[1].name).toBe('BCC+Video Glitch Dissolve');
    expect(addTransitionCalls[1].atStart).toBe(true);

    // 3. Report clear error when addTransition fails to insert anything onto track
    blockTransitions = true;
    const failRes = JSON.parse(
      albert.applyInstalledEffect(
        JSON.stringify({
          effectName: 'Push',
          effectKind: 'videoTransition',
          transitionEdge: 'start',
        }),
      ),
    );
    expect(failRes.error).toContain('Não foi possível aplicar a transição');
    blockTransitions = false;

    // 4. Bricks Drop without .albertbricks clip on timeline silently returns dropped: false
    const noDrop = JSON.parse(
      albert.dropBricksEffect(
        JSON.stringify({
          payloadKind: 'catalog',
          effects: [{ effectName: 'Push', effectKind: 'videoTransition' }],
        }),
      ),
    ).result;
    expect(noDrop.dropped).toBe(false);

    // 5. Bricks Drop over right half of ClipA (3.0s > midpoint 2.0s) undoes .albertbricks, selects ClipA, applies at 'end'
    currentSelection = [];
    trackClips = [clipA, bricksClip];
    const dropRes = JSON.parse(
      albert.dropBricksEffect(
        JSON.stringify({
          payloadKind: 'catalog',
          effects: [{ effectName: 'Push', effectKind: 'videoTransition' }],
        }),
      ),
    ).result;
    expect(undoCalls).toBe(1);
    expect(dropRes).toEqual({
      dropped: true,
      clipNodeId: 'clip-a',
      clipName: 'ClipA.mp4',
      appliedCount: 1,
      updatedParams: 0,
      skipped: [],
    });
    expect(currentSelection).toEqual([clipA]);
    expect(addTransitionCalls[addTransitionCalls.length - 1].atStart).toBe(false);

    // 6. Real Premiere scenario: DOM track has NO .transitions (only QETrack.numTransitions), empty QE wrapper on wrong guesses,
    //    valid QEVideoTransition even if it lacks `.name` when listed in getVideoTransitionList,
    //    only 2-arg addTransition(fx, atStart) adds to QETrack, and dropping .albertbricks onto empty V2 still targets ClipA on V1.
    delete vTrack0.transitions;
    delete pushTrTemplate.name;
    useQeTrackOnlyForTransitions = true;
    onlyAllowTwoArgTransition = true;
    slideProp.setValue(0);
    currentSelection = [];
    track2Clips = [bricksClip];

    const qeOnlyDrop = JSON.parse(
      albert.dropBricksEffect(
        JSON.stringify({
          payloadKind: 'preset',
          components: [
            {
              displayName: 'Push',
              matchName: 'AE.AE_Impact_Push',
              mediaType: 'video',
              effectKind: 'videoTransition',
              transitionDurationTicks: TICKS,
              params: [{ paramIndex: 0, displayName: 'Slide', kind: 'number', value: 1 }],
            },
          ],
        }),
      ),
    ).result;
    expect(undoCalls).toBe(2);
    expect(qeOnlyDrop).toEqual({
      dropped: true,
      clipNodeId: 'clip-a',
      clipName: 'ClipA.mp4',
      appliedCount: 1,
      updatedParams: 1,
      skipped: [],
    });
    expect(slideProp.getValue()).toBe(1);
    expect(qeTransitionsList).toHaveLength(1);
    expect(currentSelection).toEqual([clipA]);
  });

  it('prefers useMatchName=true lookup, uses insideAlign & 6-arg single-sided for standalone clips, detects cut replacement, and reports transition diagnostics', () => {
    const jsxCode = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', 'dist', 'jsx', 'albert-ppro.jsx'),
      'utf8',
    );
    const TICKS = 254016000000;

    const impactPushFx = { name: 'Push', matchName: 'AE.AE_Impact_Push' };
    const wrongLegacyPushFx = { name: 'Push (Legacy)', matchName: 'AE.ADBE Push' };
    const impactGlitchFx = { name: 'Glitch', matchName: 'AE.AE_Impact_Glitch' };

    const clipStandalone: any = {
      nodeId: 'clip-alone',
      name: 'Standalone.mp4',
      start: { ticks: '0', seconds: 0 },
      end: { ticks: String(3 * TICKS), seconds: 3 },
      inPoint: { ticks: '0', seconds: 0 },
      outPoint: { ticks: String(3 * TICKS), seconds: 3 },
      components: Object.assign([], { numItems: 0 }),
    };

    const clipAdj1: any = {
      nodeId: 'clip-adj-1',
      name: 'Adj1.mp4',
      start: { ticks: String(5 * TICKS), seconds: 5 },
      end: { ticks: String(8 * TICKS), seconds: 8 },
      inPoint: { ticks: '0', seconds: 0 },
      outPoint: { ticks: String(3 * TICKS), seconds: 3 },
      components: Object.assign([], { numItems: 0 }),
    };
    const clipAdj2: any = {
      nodeId: 'clip-adj-2',
      name: 'Adj2.mp4',
      start: { ticks: String(8 * TICKS), seconds: 8 },
      end: { ticks: String(11 * TICKS), seconds: 11 },
      inPoint: { ticks: '0', seconds: 0 },
      outPoint: { ticks: String(3 * TICKS), seconds: 3 },
      components: Object.assign([], { numItems: 0 }),
    };

    const trackClips = [clipStandalone, clipAdj1, clipAdj2];
    const qeTransitions: any[] = [];
    const callLog: Array<{
      clip: string;
      fxMatch: string;
      args: unknown[];
    }> = [];
    let forceRejectAll = false;
    let throwOnTransitionParamWrite = false;

    const makeQeClip = (domClip: any) => ({
      name: domClip.name,
      start: domClip.start,
      addTransition: (...args: unknown[]) => {
        const [fx, atStart, tc, offset, align, forceSingle] = args as [
          { name: string; matchName: string },
          boolean,
          string | undefined,
          string | undefined,
          number | undefined,
          boolean | undefined,
        ];
        callLog.push({ clip: domClip.name, fxMatch: fx.matchName, args });
        if (forceRejectAll || !tc || offset !== '0' || align === undefined) {
          return false;
        }
        if (domClip === clipStandalone) {
          const expectedInside = atStart ? 1 : 0;
          // Reject 0.5, reject inverted outsideAlign, and require 6th arg forceSingle=true
          if (align !== expectedInside || forceSingle !== true) {
            return false;
          }
        }
        const cutTicks = atStart ? Number(domClip.start.ticks) : Number(domClip.end.ticks);
        const existingIdx = qeTransitions.findIndex(
          (t) => Number(t.cutTicks) === cutTicks,
        );
        const newTr = {
          nodeId: 'tr-' + cutTicks + '-' + fx.matchName + '-' + qeTransitions.length,
          name: fx.name,
          matchName: fx.matchName,
          cutTicks,
          start: { ticks: String(atStart ? cutTicks : cutTicks - TICKS), seconds: 0 },
          end: { ticks: String(atStart ? cutTicks + TICKS : cutTicks), seconds: 1 },
          numComponents: 1,
          getComponentAt: () => ({
            getParamList: () => ['Slide'],
            setParamValue: () => {
              if (throwOnTransitionParamWrite) {
                throw new Error('Param write unsupported on transition');
              }
            },
          }),
        };
        if (existingIdx >= 0) {
          qeTransitions[existingIdx] = newTr;
        } else {
          qeTransitions.push(newTr);
        }
        return true;
      },
    });

    const qeClips = [makeQeClip(clipStandalone), makeQeClip(clipAdj1), makeQeClip(clipAdj2)];
    let currentSel = [clipStandalone];

    const seq = {
      frameSizeHorizontal: 1920,
      frameSizeVertical: 1080,
      getSettings: () => ({ videoFrameRate: { ticks: String(Math.round(TICKS / 30)) } }),
      getPlayerPosition: () => ({ ticks: '0', seconds: 0 }),
      getSelection: () => currentSel,
      videoTracks: Object.assign(
        [
          {
            get clips() {
              return Object.assign(trackClips, { numItems: trackClips.length });
            },
          },
        ],
        { numTracks: 1 },
      ),
      audioTracks: Object.assign([], { numTracks: 0 }),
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
          getVideoTransitionList: (useMatchName?: boolean) =>
            useMatchName
              ? ['AE.AE_Impact_Push', 'AE.ADBE Push', 'AE.AE_Impact_Glitch']
              : ['Push', 'Push (Legacy)', 'Glitch'],
          getVideoTransitionByName: (name: string, useMatchName?: boolean) => {
            if (useMatchName) {
              if (name === 'AE.AE_Impact_Push') return impactPushFx;
              if (name === 'AE.AE_Impact_Glitch') return impactGlitchFx;
              return { name: '' };
            }
            // Simulate localized/ambiguous displayName colliding with legacy Push
            if (name === 'Push') return wrongLegacyPushFx;
            if (name === 'Push (Legacy)') return wrongLegacyPushFx;
            return { name: '' };
          },
          getActiveSequence: () => ({
            getVideoTrackAt: () => ({
              numItems: qeClips.length,
              getItemAt: (idx: number) => qeClips[idx] ?? null,
              get numTransitions() {
                return qeTransitions.length;
              },
              getTransitionAt: (idx: number) => qeTransitions[idx] ?? null,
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

    // 1. Standalone clip START & END: resolves AE.AE_Impact_Push via useMatchName=true (NOT wrongLegacyPushFx),
    //    tries insideAlign first (1 for start, 0 for end), and succeeds with 6-arg bForceSingleSided=true.
    const bothRes = JSON.parse(
      albert.applyEffectStackPreset(
        JSON.stringify({
          transitionEdge: 'both',
          components: [
            {
              displayName: 'Localized Push Title',
              matchName: 'AE.AE_Impact_Push',
              mediaType: 'video',
              effectKind: 'videoTransition',
              transitionDurationTicks: TICKS,
              params: [],
            },
          ],
        }),
      ),
    ).result;
    expect(bothRes.appliedComponents).toBe(2);
    expect(qeTransitions).toHaveLength(2);
    expect(qeTransitions[0].matchName).toBe('AE.AE_Impact_Push');
    expect(qeTransitions[1].matchName).toBe('AE.AE_Impact_Push');
    // Verify first standalone call at start used insideAlign=1 and end used insideAlign=0
    const startCalls = callLog.filter((c) => c.clip === 'Standalone.mp4' && c.args[1] === true);
    const endCalls = callLog.filter((c) => c.clip === 'Standalone.mp4' && c.args[1] === false);
    expect(startCalls[0].args[4]).toBe(1);
    expect(endCalls[0].args[4]).toBe(0);

    // 2. Adjacent clips at shared cut (8s): tries 0.5 FIRST!
    callLog.length = 0;
    currentSel = [clipAdj1];
    const adjRes = JSON.parse(
      albert.applyEffectStackPreset(
        JSON.stringify({
          transitionEdge: 'end',
          components: [
            {
              displayName: 'Push',
              matchName: 'AE.AE_Impact_Push',
              mediaType: 'video',
              effectKind: 'videoTransition',
              transitionDurationTicks: TICKS,
              params: [],
            },
          ],
        }),
      ),
    ).result;
    expect(adjRes.appliedComponents).toBe(1);
    expect(callLog[0].args[4]).toBe(0.5);

    // 3. Cut transition replacement: countBefore === countAfter (3 === 3), inv.ret === true,
    //    transition at 8s changes from AE.AE_Impact_Push to AE.AE_Impact_Glitch, and param-write error does NOT fail transition!
    throwOnTransitionParamWrite = true;
    const countBeforeReplace = qeTransitions.length;
    const replaceRes = JSON.parse(
      albert.applyEffectStackPreset(
        JSON.stringify({
          transitionEdge: 'end',
          components: [
            {
              displayName: 'FI: Glitch 2.0 Impacts',
              matchName: 'AE.AE_Impact_Glitch',
              mediaType: 'video',
              effectKind: 'videoTransition',
              transitionDurationTicks: TICKS,
              params: [{ paramIndex: 0, displayName: 'Slide', kind: 'number', value: 2 }],
            },
          ],
        }),
      ),
    ).result;
    expect(qeTransitions.length).toBe(countBeforeReplace);
    expect(replaceRes.appliedComponents).toBe(1);
    expect(qeTransitions[2].matchName).toBe('AE.AE_Impact_Glitch');
    throwOnTransitionParamWrite = false;

    // 4. Diagnostic info returned in skippedComponents when Premiere rejects addTransition
    forceRejectAll = true;
    currentSel = [clipStandalone];
    const failDiagRes = JSON.parse(
      albert.applyEffectStackPreset(
        JSON.stringify({
          transitionEdge: 'end',
          components: [
            {
              displayName: 'Push',
              matchName: 'AE.AE_Impact_Push',
              mediaType: 'video',
              effectKind: 'videoTransition',
              params: [],
            },
          ],
        }),
      ),
    ).result;
    expect(failDiagRes.appliedComponents).toBe(0);
    expect(failDiagRes.skippedComponents[0]).toContain('borda=end');
    expect(failDiagRes.skippedComponents[0]).toContain('via=matchName');
    expect(failDiagRes.skippedComponents[0]).toContain('tries=');
  });

  it('restores localized PT-BR & generic "Param N" transition parameters without numComponents, disambiguates Film Impact Push, and warns when params cannot be written', () => {
    const jsxCode = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', 'dist', 'jsx', 'albert-ppro.jsx'),
      'utf8',
    );
    const TICKS = 254016000000;

    const adobePushFx = { name: 'Push', matchName: 'AE.ADBE Push' };
    const impactPushFx = { name: 'Film Impact\\Push', matchName: 'AE.AE_Impact_Push' };
    const clipDomComps: any = Object.assign([], { numItems: 0 });
    const clipA: any = {
      nodeId: 'clip-tr-1',
      name: 'EarTag.mp4',
      start: { ticks: '0', seconds: 0 },
      end: { ticks: String(4 * TICKS), seconds: 4 },
      inPoint: { ticks: '0', seconds: 0 },
      outPoint: { ticks: String(4 * TICKS), seconds: 4 },
      components: clipDomComps,
    };

    const writtenParams: Array<{ mode: string; name: string; args: unknown[] }> = [];
    const reverseCalls: boolean[] = [];
    const qeTransitions: any[] = [];
    let transitionMode: 'ptbr-no-numcomponents' | 'direct-empty-list' | 'unwritable' =
      'ptbr-no-numcomponents';

    const qeClipA: any = {
      name: 'EarTag.mp4',
      start: clipA.start,
      addTransition: (fx: { name: string }) => {
        if (transitionMode === 'ptbr-no-numcomponents') {
          qeTransitions.push({
            name: fx.name,
            start: clipA.end,
            // numComponents intentionally omitted!
            setReverse: (v: boolean) => {
              reverseCalls.push(v);
            },
            getComponentAt: () => ({
              getParamList: () => ['Dire\u00e7\u00e3o', 'Largura da borda', 'Suavidade', 'Inverter'],
              setParamValue: (pName: string, v: unknown) => {
                // Simulate Premiere requiring 0/1 integer for boolean 'Inverter'
                if (pName === 'Inverter' && typeof v === 'boolean') {
                  return false;
                }
                writtenParams.push({ mode: 'comp', name: pName, args: [v] });
                return true;
              },
            }),
          });
        } else if (transitionMode === 'direct-empty-list') {
          qeTransitions.push({
            name: fx.name,
            start: clipA.end,
            getParamList: () => [],
            getParamValue: (pName: string) =>
              pName === 'Origin' || pName === 'Direction' ? [0.5, 0.5] : undefined,
            setParamValue: (pName: string, ...rest: unknown[]) => {
              // Simulate point2d requiring 2 separate number args (name, x, y)
              if (pName === 'Origin' && Array.isArray(rest[0])) {
                return false;
              }
              writtenParams.push({ mode: 'direct', name: pName, args: rest });
              return true;
            },
          });
        } else {
          qeTransitions.push({
            nodeId: 'tr-' + String(qeTransitions.length),
            name: fx.name,
            start: clipA.end,
            // Premiere does not expose any param API on this transition
          });
        }
        return true;
      },
    };

    const seq: any = {
      frameSizeHorizontal: 1920,
      frameSizeVertical: 1080,
      getSettings: () => ({ videoFrameRate: { ticks: String(Math.round(TICKS / 30)) } }),
      getPlayerPosition: () => ({ ticks: String(3 * TICKS), seconds: 3 }),
      getSelection: () => [clipA],
      videoTracks: Object.assign(
        [{ get clips() { return Object.assign([clipA], { numItems: 1 }); } }],
        { numTracks: 1 },
      ),
      audioTracks: Object.assign([], { numTracks: 0 }),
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
          getVideoTransitionList: (useMatchName?: boolean) =>
            useMatchName ? [] : ['Push', 'Film Impact\\Push'],
          getVideoTransitionByName: (name: string, useMatchName?: boolean) => {
            if (useMatchName) return { name: '' };
            if (name === 'Push') return adobePushFx;
            if (name === 'Film Impact\\Push') return impactPushFx;
            return { name: '' };
          },
          getActiveSequence: () => ({
            getVideoTrackAt: () => ({
              numItems: 1,
              getItemAt: () => qeClipA,
              get numTransitions() {
                return qeTransitions.length;
              },
              getTransitionAt: (idx: number) => qeTransitions[idx] ?? null,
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

    // 1. AE.AE_Impact_Push must pick Film Impact\Push (NOT Adobe built-in Push),
    //    must map English "Direction"/"Border Width", generic "Param 3" -> "Suavidade", and boolean "Reverse" -> "Inverter" (1/0 fallback + setReverse).
    const res1 = JSON.parse(
      albert.applyEffectStackPreset(
        JSON.stringify({
          transitionEdge: 'end',
          components: [
            {
              displayName: 'Push',
              matchName: 'AE.AE_Impact_Push',
              mediaType: 'video',
              effectKind: 'videoTransition',
              transitionDurationTicks: TICKS,
              params: [
                { paramIndex: 0, displayName: 'Direction', kind: 'number', value: 2 },
                { paramIndex: 1, displayName: 'Border Width', kind: 'number', value: 8 },
                { paramIndex: 2, displayName: 'Param 3', kind: 'number', value: 75 },
                { paramIndex: 3, displayName: 'Reverse', kind: 'boolean', value: true },
              ],
            },
          ],
        }),
      ),
    ).result;

    expect(res1.appliedComponents).toBe(1);
    expect(res1.updatedParams).toBe(4);
    expect(res1.warnings).toBeUndefined();
    expect(qeTransitions[0].name).toBe('Film Impact\\Push');
    expect(reverseCalls).toEqual([true]);
    expect(writtenParams).toEqual([
      { mode: 'comp', name: 'Dire\u00e7\u00e3o', args: [2] },
      { mode: 'comp', name: 'Largura da borda', args: [8] },
      { mode: 'comp', name: 'Suavidade', args: [75] },
      { mode: 'comp', name: 'Inverter', args: [1] },
    ]);

    // 2. Direct trItem.setParamValue with empty getParamList() + point2d (name, x, y) fallback + Adobe Push
    writtenParams.length = 0;
    transitionMode = 'direct-empty-list';
    const res2 = JSON.parse(
      albert.applyEffectStackPreset(
        JSON.stringify({
          transitionEdge: 'end',
          components: [
            {
              displayName: 'Push',
              matchName: 'AE.ADBE Push',
              mediaType: 'video',
              effectKind: 'videoTransition',
              params: [
                { paramIndex: 0, displayName: 'Direction', kind: 'number', value: 1 },
                { paramIndex: 1, displayName: 'Origin', kind: 'point2d', value: [0.5, 0.2] },
              ],
            },
          ],
        }),
      ),
    ).result;
    expect(res2.appliedComponents).toBe(1);
    expect(res2.updatedParams).toBe(2);
    expect(qeTransitions[1].name).toBe('Push');
    expect(writtenParams).toEqual([
      { mode: 'direct', name: 'Direction', args: [1] },
      { mode: 'direct', name: 'Origin', args: [0.5, 0.2] },
    ]);

    // 3. Emit clear non-fatal warning when a transition has writable params but Premiere QE exposes no param setter
    transitionMode = 'unwritable';
    const res3 = JSON.parse(
      albert.applyEffectStackPreset(
        JSON.stringify({
          transitionEdge: 'end',
          components: [
            {
              displayName: 'Push UP Out',
              matchName: 'AE.ADBE Push',
              mediaType: 'video',
              effectKind: 'videoTransition',
              params: [{ paramIndex: 0, displayName: 'Direction', kind: 'number', value: 2 }],
            },
          ],
        }),
      ),
    ).result;
    expect(res3.appliedComponents).toBe(1);
    expect(res3.updatedParams).toBe(0);
    expect(res3.warnings).toHaveLength(1);
    expect(res3.warnings[0]).toContain('Push UP Out');
  });

  it('resolves effects via useMatchName=true, treats NonDrop properly, falls back to framesStr, and drops TransitionItem shortcuts via Bricks', () => {
    const jsxCode = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', 'dist', 'jsx', 'albert-ppro.jsx'),
      'utf8',
    );
    const TICKS = 254016000000;

    const clipDomComps: any = Object.assign([], { numItems: 0 });
    const clipA: any = {
      nodeId: 'clip-fx-1',
      name: 'ClipA.mp4',
      start: { ticks: '0', seconds: 0 },
      end: { ticks: String(3 * TICKS), seconds: 3 },
      inPoint: { ticks: '0', seconds: 0 },
      outPoint: { ticks: String(3 * TICKS), seconds: 3 },
      components: clipDomComps,
    };
    const bricksClip: any = {
      nodeId: 'clip-bricks-2',
      name: 'albert_fx_2.albertbricks',
      start: { ticks: String(Math.round(0.2 * TICKS)), seconds: 0.2 },
      end: { ticks: String(Math.round(0.25 * TICKS)), seconds: 0.25 },
      inPoint: { ticks: '0', seconds: 0 },
      outPoint: { ticks: String(Math.round(0.05 * TICKS)), seconds: 0.05 },
      projectItem: {
        name: 'albert_fx_2.albertbricks',
        getMediaPath: () => 'C:\\Temp\\albert_fx_2.albertbricks',
      },
    };

    let trackClips: any[] = [clipA, bricksClip];
    const qeTransitions: any[] = [];
    const seenTcAttempts: string[] = [];

    const transformFx = {
      name: 'Transforma\u00e7\u00e3o',
      matchName: 'AE.ADBE Geometry2',
      makeComponent: () => ({
        displayName: 'Transforma\u00e7\u00e3o',
        matchName: 'AE.ADBE Geometry2',
        properties: Object.assign([], { numItems: 0 }),
      }),
    };
    const glitchTrFx = {
      name: 'Glitch',
      matchName: 'AE.AE_Impact_Glitch',
    };

    const qeClipA: any = {
      name: 'ClipA.mp4',
      start: clipA.start,
      addVideoEffect: (fx: any) => {
        clipDomComps.push(fx.makeComponent());
        clipDomComps.numItems = clipDomComps.length;
      },
      addTransition: (
        fx: { name: string; matchName: string },
        atStart: boolean,
        tc?: string,
        offset?: string,
        align?: number,
      ) => {
        if (tc) seenTcAttempts.push(tc);
        // Reject semicolon drop-frame / full timecodes; only accept integer framesStr ('30')
        if (tc !== '30' || offset !== '0' || align === undefined) {
          return false;
        }
        qeTransitions.push({
          nodeId: 'tr-frames-' + qeTransitions.length,
          name: fx.name,
          matchName: fx.matchName,
          start: { ticks: '0', seconds: 0 },
          end: { ticks: String(TICKS), seconds: 1 },
        });
        return true;
      },
    };

    const seq: any = {
      frameSizeHorizontal: 1920,
      frameSizeVertical: 1080,
      getSettings: () => ({
        videoFrameRate: { ticks: String(Math.round(TICKS / 30)) },
        videoDisplayFormat: 'TIMEDISPLAY_2997NonDropTimecode',
      }),
      getPlayerPosition: () => ({ ticks: '0', seconds: 0 }),
      getSelection: () => [clipA],
      setSelection: () => {},
      videoTracks: Object.assign(
        [
          {
            get clips() {
              return Object.assign(trackClips, { numItems: trackClips.length });
            },
          },
        ],
        { numTracks: 1 },
      ),
      audioTracks: Object.assign([], { numTracks: 0 }),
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
          undo: () => {
            trackClips = [clipA];
          },
          getVideoEffectList: (useMatchName?: boolean) =>
            useMatchName ? ['AE.ADBE Geometry2'] : ['Transforma\u00e7\u00e3o'],
          getVideoEffectByName: (name: string, useMatchName?: boolean) =>
            useMatchName && name === 'AE.ADBE Geometry2' ? transformFx : { name: '' },
          getVideoTransitionList: (useMatchName?: boolean) =>
            useMatchName ? ['AE.AE_Impact_Glitch'] : ['Glitch'],
          getVideoTransitionByName: (name: string, useMatchName?: boolean) =>
            useMatchName && name === 'AE.AE_Impact_Glitch' ? glitchTrFx : { name: '' },
          getActiveSequence: () => ({
            getVideoTrackAt: () => ({
              numItems: 1,
              getItemAt: () => qeClipA,
              get numTransitions() {
                return qeTransitions.length;
              },
              getTransitionAt: (idx: number) => qeTransitions[idx] ?? null,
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

    // 1. Video effect resolved via useMatchName=true even when displayName differs ('Transform' vs 'Transformação')
    const fxRes = JSON.parse(
      albert.applyEffectStackPreset(
        JSON.stringify({
          components: [
            {
              displayName: 'Transform',
              matchName: 'AE.ADBE Geometry2',
              mediaType: 'video',
              params: [],
            },
          ],
        }),
      ),
    ).result;
    expect(fxRes.appliedComponents).toBe(1);
    expect(clipDomComps[0].matchName).toBe('AE.ADBE Geometry2');

    // 2. Bricks drop of TransitionItem shortcut ('FI: Glitch 2.0 Impacts' -> AE.AE_Impact_Glitch),
    //    NonDrop timecode tries colon primaryTc first, then falls back cleanly through shortTc to framesStr ('30')
    const dropRes = JSON.parse(
      albert.dropBricksEffect(
        JSON.stringify({
          payloadKind: 'preset',
          components: [
            {
              displayName: 'FI: Glitch 2.0 Impacts',
              matchName: 'AE.AE_Impact_Glitch',
              mediaType: 'video',
              effectKind: 'videoTransition',
              params: [],
            },
          ],
        }),
      ),
    ).result;
    expect(dropRes.dropped).toBe(true);
    expect(dropRes.appliedCount).toBe(1);
    expect(qeTransitions).toHaveLength(1);
    expect(qeTransitions[0].matchName).toBe('AE.AE_Impact_Glitch');
    expect(seenTcAttempts[0]).toBe('00:00:01:00');
    expect(seenTcAttempts).toContain('1:00');
    expect(seenTcAttempts).toContain('30');
  });

  it('applies anchorType 0/1/2 with 60fps frame snapping, clears auto-created keys, skips Scale Width on Uniform Scale, and preserves unclamped capture', () => {
    const jsxCode = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', 'dist', 'jsx', 'albert-ppro.jsx'),
      'utf8',
    );
    const TICKS = 254016000000;
    const TPF_60 = TICKS / 60; // 4233600000

    function createPremiere27Prop(
      name: string,
      val: unknown,
      srcInTicksProvider: () => number,
      opts?: { omitSetInterp?: boolean },
    ) {
      let current = val;
      let tv = false;
      const keys = new Map<string, { value: unknown; interp: number }>();

      const prop: any = {
        displayName: name,
        getValue: () => current,
        setValue: (v: unknown) => {
          current = v;
        },
        isTimeVarying: () => tv,
        setTimeVarying: (b: boolean) => {
          tv = b;
          // Simulate real Premiere: turning stopwatch on auto-creates a default key at srcInTicks
          if (b && keys.size === 0) {
            keys.set(String(srcInTicksProvider()), { value: current, interp: 0 });
          }
        },
        areKeyframesSupported: () => true,
        addKey: (t: { ticks: string }) => {
          if (!keys.has(t.ticks)) {
            keys.set(t.ticks, { value: current, interp: 0 });
          }
        },
        removeKey: (t: { ticks: string }) => {
          keys.delete(t.ticks);
        },
        setValueAtKey: (t: { ticks: string }, v: unknown) => {
          const entry = keys.get(t.ticks) ?? { value: v, interp: 0 };
          entry.value = v;
          keys.set(t.ticks, entry);
        },
        getValueAtKey: (t: { ticks: string }) => keys.get(t.ticks)?.value ?? current,
        getKeys: () => [...keys.keys()].map((ticks) => ({ ticks })),
        _keys: keys,
      };
      if (!opts?.omitSetInterp) {
        prop.setInterpolationTypeAtKey = (t: { ticks: string }, mode: number) => {
          const entry = keys.get(t.ticks);
          if (entry) entry.interp = mode;
        };
      }
      return prop;
    }

    // Trimmed clip: 2.0s long at 60fps, source inPoint=5.0s, outPoint=7.0s
    const srcIn = 5 * TICKS;
    const srcOut = 7 * TICKS;
    const getSrcIn = () => srcIn;

    const motionComps = {
      displayName: 'Motion',
      matchName: 'AE.ADBE Motion',
      properties: Object.assign(
        [
          createPremiere27Prop('Position', [0.5, 0.5], getSrcIn),
          createPremiere27Prop('Scale', 100, getSrcIn),
          createPremiere27Prop('Scale Width', 100, getSrcIn),
        ],
        { numItems: 3 },
      ),
    };

    const clipComps: any = Object.assign([motionComps], { numItems: 1 });
    const clip: any = {
      nodeId: 'clip-anchor-60',
      name: 'Trimmed60.mp4',
      start: { ticks: '0', seconds: 0 },
      end: { ticks: String(2 * TICKS), seconds: 2 },
      inPoint: { ticks: String(srcIn), seconds: 5 },
      outPoint: { ticks: String(srcOut), seconds: 7 },
      components: clipComps,
    };

    const makeTransformComp = () => ({
      displayName: 'Transforma\u00e7\u00e3o',
      matchName: 'AE.ADBE Geometry2',
      properties: Object.assign(
        [
          createPremiere27Prop('Anchor Point', [0.5, 0.5], getSrcIn),
          createPremiere27Prop('Position', [0.5, 0.5], getSrcIn),
          createPremiere27Prop('Escala uniforme', true, getSrcIn),
          createPremiere27Prop('Scale Height', 100, getSrcIn),
          createPremiere27Prop('Largura da escala', 100, getSrcIn),
        ],
        { numItems: 5 },
      ),
    });

    const makeBlurComp = () => ({
      displayName: 'Gaussian Blur',
      matchName: 'AE.ADBE Gaussian Blur 2',
      properties: Object.assign(
        [createPremiere27Prop('Blurriness', 0, getSrcIn)],
        { numItems: 1 },
      ),
    });

    const qeClip: any = {
      name: 'Trimmed60.mp4',
      start: clip.start,
      addVideoEffect: (fx: any) => {
        clipComps.push(fx.makeComponent());
        clipComps.numItems = clipComps.length;
      },
    };

    const seq = {
      frameSizeHorizontal: 1920,
      frameSizeVertical: 1080,
      getSettings: () => ({ videoFrameRate: { ticks: String(TPF_60) } }),
      getPlayerPosition: () => ({ ticks: String(srcIn), seconds: 5 }),
      getSelection: () => [clip],
      videoTracks: Object.assign([{ clips: Object.assign([clip], { numItems: 1 }) }], { numTracks: 1 }),
      audioTracks: Object.assign([], { numTracks: 0 }),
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
          getVideoEffectList: (useMatch?: boolean) =>
            useMatch
              ? ['AE.ADBE Geometry2', 'AE.ADBE Gaussian Blur 2']
              : ['Transforma\u00e7\u00e3o', 'Gaussian Blur'],
          getVideoEffectByName: (n: string, useMatch?: boolean) => {
            if ((useMatch && n === 'AE.ADBE Geometry2') || n === 'Transforma\u00e7\u00e3o') {
              return { name: 'Transforma\u00e7\u00e3o', matchName: 'AE.ADBE Geometry2', makeComponent: makeTransformComp };
            }
            if ((useMatch && n === 'AE.ADBE Gaussian Blur 2') || n === 'Gaussian Blur') {
              return { name: 'Gaussian Blur', matchName: 'AE.ADBE Gaussian Blur 2', makeComponent: makeBlurComp };
            }
            return { name: '' };
          },
          getActiveSequence: () => ({
            getVideoTrackAt: () => ({ numItems: 1, getItemAt: () => qeClip }),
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

    // 1. AnchorType=0 (Scale) with Uniform Scale (localized/unnamed boolean at paramIndex 2) skipping 'Largura da escala'
    //    and non-frame-aligned fractional offsetRatio snapped to 60fps frame grid, plus out-of-anchor keyframes
    const applyRes = JSON.parse(
      albert.applyEffectStackPreset(
        JSON.stringify({
          components: [
            {
              displayName: 'Transform',
              matchName: 'AE.ADBE Geometry2',
              mediaType: 'video',
              anchorType: 0,
              params: [
                { paramIndex: 2, displayName: 'Param 3', kind: 'boolean', value: true },
                {
                  paramIndex: 3,
                  displayName: 'Scale Height',
                  kind: 'number',
                  value: 300,
                  isTimeVarying: true,
                  keyframes: [
                    // -0.25 of 2s = -0.5s before srcIn(5s) => 4.5s (unclamped < 0 offsetRatio preserved!)
                    { offsetRatio: -0.25, relSeconds: -0.2, outOffsetSeconds: 1.0, presetSpanSeconds: 0.8, value: 120, interp: 0 },
                    // 0.333 of 2s = 0.666s => 39.96 frames -> snaps to 40 frames (srcIn + 40*TPF_60)
                    { offsetRatio: 0.333, relSeconds: 0.2664, outOffsetSeconds: 0.5336, presetSpanSeconds: 0.8, value: 220, interp: 0 },
                    // 1.25 of 2s = 2.5s after srcIn(5s) => 7.5s (beyond srcOut(7s)!)
                    { offsetRatio: 1.25, relSeconds: 1.0, outOffsetSeconds: -0.2, presetSpanSeconds: 0.8, value: 300, interp: 0 },
                  ],
                },
                { paramIndex: 4, displayName: 'Largura da escala', kind: 'number', value: 55 },
              ],
            },
            // 2. AnchorType=1 (AnchorToInPoint): exact relSeconds regardless of 2s clip duration
            {
              displayName: 'Gaussian Blur',
              matchName: 'AE.ADBE Gaussian Blur 2',
              mediaType: 'video',
              anchorType: 1,
              params: [
                {
                  paramIndex: 0,
                  displayName: 'Blurriness',
                  kind: 'number',
                  value: 50,
                  isTimeVarying: true,
                  keyframes: [
                    { offsetRatio: 0.5, relSeconds: 0.25, outOffsetSeconds: 0.25, presetSpanSeconds: 0.5, value: 0, interp: 0 },
                    { offsetRatio: 1.0, relSeconds: 0.5, outOffsetSeconds: 0, presetSpanSeconds: 0.5, value: 50, interp: 0 },
                  ],
                },
              ],
            },
            // 3. AnchorType=2 (AnchorToOutPoint): anchored from srcOutTicks (7s), starting mid-clip at 6.5s (NO orphan key at srcIn=5s!)
            {
              displayName: 'Gaussian Blur',
              matchName: 'AE.ADBE Gaussian Blur 2',
              mediaType: 'video',
              anchorType: 2,
              params: [
                {
                  paramIndex: 0,
                  displayName: 'Blurriness',
                  kind: 'number',
                  value: 80,
                  isTimeVarying: true,
                  keyframes: [
                    { offsetRatio: 0.5, relSeconds: 0.5, outOffsetSeconds: 0.5, presetSpanSeconds: 1.0, value: 10, interp: 0 },
                    { offsetRatio: 1.0, relSeconds: 1.0, outOffsetSeconds: 0, presetSpanSeconds: 1.0, value: 80, interp: 0 },
                  ],
                },
              ],
            },
          ],
        }),
      ),
    ).result;
    expect(applyRes.appliedComponents).toBe(3);

    const trComp = clipComps[1];
    // Uniform Scale enabled => Largura da escala (index 4) MUST remain untouched at 100 (NOT 55!)
    expect(trComp.properties[4].getValue()).toBe(100);
    const scaleKeys = [...trComp.properties[3]._keys.keys()].map(Number).sort((a, b) => a - b);
    expect(scaleKeys).toEqual([
      Math.round(srcIn - 30 * TPF_60), // 4.5s (no orphan at srcIn=5s!)
      Math.round(srcIn + 40 * TPF_60), // snapped from 39.96 frames to 40 frames
      Math.round(srcIn + 150 * TPF_60), // 7.5s (beyond srcOut=7s)
    ]);

    // Verify AnchorType=1 (Gaussian Blur #1) snapped relative to srcIn (5.25s and 5.50s), NO orphan at 5.0s!
    const blurIn = clipComps[2].properties[0];
    const blurInKeys = [...blurIn._keys.keys()].map(Number).sort((a, b) => a - b);
    expect(blurInKeys).toEqual([
      Math.round(srcIn + 15 * TPF_60),
      Math.round(srcIn + 30 * TPF_60),
    ]);

    // Verify AnchorType=2 (Gaussian Blur #2) anchored to srcOut (6.5s and 7.0s), NO orphan at srcIn=5.0s!
    const blurOut = clipComps[3].properties[0];
    const blurOutKeys = [...blurOut._keys.keys()].map(Number).sort((a, b) => a - b);
    expect(blurOutKeys).toEqual([
      Math.round(srcOut - 30 * TPF_60),
      Math.round(srcOut),
    ]);

    // Verify getClipEffectsState / readPropKeyframesSafe preserves unclamped offsetRatio (<0 and >1) and outOffsetSeconds
    const state = JSON.parse(albert.getClipEffectsState()).result;
    const capturedScaleKfs = state.components[1].properties[3].keyframes;
    expect(capturedScaleKfs[0].offsetRatio).toBeCloseTo(-0.25, 4);
    expect(capturedScaleKfs[0].outOffsetSeconds).toBeCloseTo(2.5, 4);
    expect(capturedScaleKfs[2].offsetRatio).toBeCloseTo(1.25, 4);
    expect(capturedScaleKfs[2].outOffsetSeconds).toBeCloseTo(-0.5, 4);
  });

  it('bakes 1D Bezier velocity curves accurately (1x & scaled), Albert velocity-less Bezier S-curves, 2D spatial paths, Hold fallback, and 600-frame cap', () => {
    const jsxCode = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', 'dist', 'jsx', 'albert-ppro.jsx'),
      'utf8',
    );
    const TICKS = 254016000000;
    const TPF_60 = TICKS / 60;

    function createStrictProp(name: string, val: unknown, allowSetInterp = true) {
      let current = val;
      let tv = false;
      const keys = new Map<string, { value: unknown; interp: number }>();
      const prop: any = {
        displayName: name,
        getValue: () => current,
        setValue: (v: unknown) => {
          current = v;
        },
        isTimeVarying: () => tv,
        setTimeVarying: (b: boolean) => {
          tv = b;
          if (b && keys.size === 0) keys.set('0', { value: current, interp: 0 });
        },
        areKeyframesSupported: () => true,
        addKey: (t: { ticks: string }) => {
          if (!keys.has(t.ticks)) keys.set(t.ticks, { value: current, interp: 0 });
        },
        removeKey: (t: { ticks: string }) => {
          keys.delete(t.ticks);
        },
        setValueAtKey: (t: { ticks: string }, v: unknown) => {
          const entry = keys.get(t.ticks) ?? { value: v, interp: 0 };
          entry.value = v;
          keys.set(t.ticks, entry);
        },
        getValueAtKey: (t: { ticks: string }) => keys.get(t.ticks)?.value ?? current,
        getKeys: () => [...keys.keys()].map((ticks) => ({ ticks })),
        _keys: keys,
      };
      if (allowSetInterp) {
        prop.setInterpolationTypeAtKey = (t: { ticks: string }, mode: number) => {
          const entry = keys.get(t.ticks);
          if (entry) entry.interp = mode;
        };
      }
      return prop;
    }

    // 2.0s clip at 60fps (120 frames)
    const clipComps: any = Object.assign([], { numItems: 0 });
    let clipSpanSec = 2.0;
    const clip: any = {
      nodeId: 'clip-bake-1',
      name: 'Bake60.mp4',
      start: { ticks: '0', seconds: 0 },
      get end() {
        return { ticks: String(Math.round(clipSpanSec * TICKS)), seconds: clipSpanSec };
      },
      inPoint: { ticks: '0', seconds: 0 },
      get outPoint() {
        return { ticks: String(Math.round(clipSpanSec * TICKS)), seconds: clipSpanSec };
      },
      components: clipComps,
    };

    const makeTransform = () => ({
      displayName: 'Transform',
      matchName: 'AE.ADBE Geometry2',
      properties: Object.assign(
        [
          createStrictProp('Anchor Point', [0.5, 0.5]),
          createStrictProp('Position', [0.5, 0.5]),
          createStrictProp('Uniform Scale', true),
          createStrictProp('Scale Height', 100),
          createStrictProp('Opacity', 100, false), // no setInterpolationTypeAtKey => tests Hold step fallback
          createStrictProp('Rotation', 0),
          createStrictProp('Skew', 0),
        ],
        { numItems: 7 },
      ),
    });

    const qeClip = {
      name: 'Bake60.mp4',
      start: clip.start,
      addVideoEffect: (fx: any) => {
        clipComps.push(fx.makeComponent());
        clipComps.numItems = clipComps.length;
      },
    };

    const seq = {
      frameSizeHorizontal: 1920,
      frameSizeVertical: 1080,
      getSettings: () => ({ videoFrameRate: { ticks: String(TPF_60) } }),
      getPlayerPosition: () => ({ ticks: '0', seconds: 0 }),
      getSelection: () => [clip],
      videoTracks: Object.assign([{ clips: Object.assign([clip], { numItems: 1 }) }], { numTracks: 1 }),
      audioTracks: Object.assign([], { numTracks: 0 }),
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
          getVideoEffectList: (useMatch?: boolean) =>
            useMatch ? ['AE.ADBE Geometry2'] : ['Transform'],
          getVideoEffectByName: () => ({
            name: 'Transform',
            matchName: 'AE.ADBE Geometry2',
            makeComponent: makeTransform,
          }),
          getActiveSequence: () => ({
            getVideoTrackAt: () => ({ numItems: 1, getItemAt: () => qeClip }),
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

    // Exact Zoom in shaker 7:7 parameters:
    // Position Seg 0 (0s -> 4/60s, 4 frames) + Seg 1 (4/60s -> 8/60s, 4 frames)
    // Scale Height Seg 0 (0s -> 12/60s, 12 frames)
    // Albert Bezier without velocities on Rotation (0s -> 1s, 60 frames)
    // Hold on Opacity without setInterpolationTypeAtKey (0s -> 0.5s)
    // Linear on Skew (0s -> 1s)
    const dtPos = 16951334400 / TICKS; // 0.066733333...s
    const dtScale = 50854003200 / TICKS; // 0.2002s

    // Compute analytic 1D Scale Height Bezier at tau
    function analyticCubic(p0: number, p1: number, p2: number, p3: number, u: number) {
      const m = 1 - u;
      return m * m * m * p0 + 3 * m * m * u * p1 + 3 * m * u * u * p2 + u * u * u * p3;
    }
    function analyticScaleAtTau(tau: number) {
      const x1 = 1.0;
      const x2 = 1 - 1 / 6;
      const y1 = 300 + 278.56756280828546 * 1.0 * dtScale;
      const y2 = 525 - 1123.8761238748741 * (1 / 6) * dtScale;
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 40; i++) {
        const u = 0.5 * (lo + hi);
        if (analyticCubic(0, x1, x2, 1, u) < tau) lo = u;
        else hi = u;
      }
      return analyticCubic(300, y1, y2, 525, 0.5 * (lo + hi));
    }

    const presetSpec = {
      displayName: 'Transform',
      matchName: 'AE.ADBE Geometry2',
      mediaType: 'video',
      anchorType: 0,
      params: [
        {
          paramIndex: 1,
          displayName: 'Position',
          kind: 'point2d',
          value: [0.5, 0.5],
          isTimeVarying: true,
          keyframes: [
            {
              offsetRatio: 0,
              relSeconds: 0,
              value: [0.5, 0.5],
              interp: 5,
              inVelocity: 1.291725494259738,
              inInfluence: 1 / 3,
              outVelocity: 1.291725494259738,
              outInfluence: 1 / 3,
              spatialInterp: 5,
              spatialFlags: 4,
              inTanX: 0,
              inTanY: 0,
              outTanX: 0.0095486144224802665,
              outTanY: -0.0052469124396642055,
            },
            {
              offsetRatio: 0.5,
              relSeconds: dtPos,
              value: [0.55729168653488159, 0.46851852536201477],
              interp: 5,
              inVelocity: 0.82370246625041321,
              inInfluence: 1 / 3,
              outVelocity: 0.82370246625041321,
              outInfluence: 1 / 3,
              spatialInterp: 5,
              spatialFlags: 4,
              inTanX: -0.0035590231418609623,
              inTanY: 0.0012345661719640095,
              outTanX: 0.0035590231418609623,
              outTanY: -0.0012345661719640095,
            },
            {
              offsetRatio: 1.0,
              relSeconds: 2 * dtPos,
              value: [0.52135413885116577, 0.49259260296821594],
              interp: 5,
              inVelocity: 0.58111379666153018,
              inInfluence: 1 / 3,
              outVelocity: 0.58111379666153018,
              outInfluence: 1 / 3,
              spatialInterp: 5,
              spatialFlags: 4,
              inTanX: -5.1026931715813693e-19,
              inTanY: -0.0083333303531010951,
              outTanX: 0,
              outTanY: 0,
            },
          ],
        },
        {
          paramIndex: 3,
          displayName: 'Scale Height',
          kind: 'number',
          value: 300,
          isTimeVarying: true,
          keyframes: [
            {
              offsetRatio: 0,
              relSeconds: 0,
              value: 300,
              interp: 5,
              inVelocity: 0,
              inInfluence: 1 / 6,
              outVelocity: 278.56756280828546,
              outInfluence: 1,
            },
            {
              offsetRatio: 0.1, // 0.2s = 12 frames on 2s clip
              relSeconds: dtScale,
              value: 525,
              interp: 0,
              inVelocity: 1123.8761238748741,
              inInfluence: 1 / 6,
              outVelocity: 1123.8761238748741,
              outInfluence: 1 / 6,
            },
          ],
        },
        {
          paramIndex: 4,
          displayName: 'Opacity',
          kind: 'number',
          value: 100,
          isTimeVarying: true,
          keyframes: [
            { offsetRatio: 0, relSeconds: 0, value: 100, interp: 4 },
            { offsetRatio: 0.5, relSeconds: 1, value: 0, interp: 4 },
          ],
        },
        {
          paramIndex: 5,
          displayName: 'Rotation',
          kind: 'number',
          value: 0,
          isTimeVarying: true,
          keyframes: [
            { offsetRatio: 0, relSeconds: 0, value: 0, interp: 5 },
            { offsetRatio: 0.5, relSeconds: 1, value: 90, interp: 5 },
          ],
        },
        {
          paramIndex: 6,
          displayName: 'Skew',
          kind: 'number',
          value: 0,
          isTimeVarying: true,
          keyframes: [
            { offsetRatio: 0, relSeconds: 0, value: 0, interp: 0 },
            { offsetRatio: 0.5, relSeconds: 1, value: 45, interp: 0 },
          ],
        },
      ],
    };

    // Scale Position onto 0.2s (12 frames) so we get 6 frames per segment
    presetSpec.params[0].keyframes![0].offsetRatio = 0;
    presetSpec.params[0].keyframes![1].offsetRatio = 0.05; // 0.1s = 6 frames
    presetSpec.params[0].keyframes![2].offsetRatio = 0.1;  // 0.2s = 12 frames

    const res1 = JSON.parse(
      albert.applyEffectStackPreset(JSON.stringify({ components: [presetSpec] })),
    ).result;
    expect(res1.appliedComponents).toBe(1);

    const tr = clipComps[0];
    // 1. Scale Height: 12 frames => 13 keys (0..12), all interp=0, exact Bezier match
    const scaleMap: Map<string, { value: number; interp: number }> = tr.properties[3]._keys;
    expect(scaleMap.size).toBe(13);
    for (let f = 0; f <= 12; f++) {
      const k = scaleMap.get(String(Math.round(f * TPF_60)));
      expect(k).toBeDefined();
      expect(k!.interp).toBe(0);
      expect(k!.value).toBeCloseTo(analyticScaleAtTau(f / 12), 2);
    }

    // Also test scale-invariance: apply same Type=0 preset onto 4s clip (2x length -> 24 frames for offsetRatio=0.1)
    clipSpanSec = 4.0;
    JSON.parse(albert.applyEffectStackPreset(JSON.stringify({ components: [presetSpec] })));
    const scaleMapScaled: Map<string, { value: number; interp: number }> = clipComps[1].properties[3]._keys;
    expect(scaleMapScaled.size).toBe(25);
    expect(scaleMapScaled.get(String(Math.round(12 * TPF_60)))!.value).toBeCloseTo(
      analyticScaleAtTau(0.5),
      2,
    );

    // 2. Point2D spatial + temporal Bezier: 13 unique ticks (0..12, NO duplicate boundary at frame 6!)
    clipSpanSec = 2.0;
    const posMap: Map<string, { value: number[]; interp: number }> = tr.properties[1]._keys;
    expect(posMap.size).toBe(13);
    expect(posMap.get('0')!.value).toEqual([0.5, 0.5]);
    // At frame 3 (tau=0.5 of Seg 0), fast initial outVelocity (1.29 > 0.98 avg) puts progress past midpoint (x > 0.53)
    const midPos = posMap.get(String(Math.round(3 * TPF_60)))!.value;
    expect(midPos[0]).toBeGreaterThan(0.53);
    expect(midPos[1]).toBeLessThan(0.485);
    expect(posMap.get(String(Math.round(6 * TPF_60)))!.value).toEqual([
      0.55729168653488159,
      0.46851852536201477,
    ]);
    expect(posMap.get(String(Math.round(12 * TPF_60)))!.value).toEqual([
      0.52135413885116577,
      0.49259260296821594,
    ]);

    // 3. Albert Bezier without velocities (Rotation 0 -> 90 over 60 frames): smooth S-curve (not linear!)
    const rotMap: Map<string, { value: number; interp: number }> = tr.properties[5]._keys;
    expect(rotMap.size).toBe(61);
    // At 25% time (frame 15), S-curve ease-in-out is noticeably below linear 22.5
    expect(rotMap.get(String(Math.round(15 * TPF_60)))!.value).toBeLessThan(15);
    expect(rotMap.get(String(Math.round(30 * TPF_60)))!.value).toBeCloseTo(45, 1);
    // At 75% time (frame 45), S-curve ease-in-out is noticeably above linear 67.5
    expect(rotMap.get(String(Math.round(45 * TPF_60)))!.value).toBeGreaterThan(75);

    // 4. Hold without setInterpolationTypeAtKey => emits step keyframe 1 frame before end
    const opMap: Map<string, { value: number; interp: number }> = tr.properties[4]._keys;
    expect(opMap.get('0')!.value).toBe(100);
    expect(opMap.get(String(Math.round(59 * TPF_60)))!.value).toBe(100);
    expect(opMap.get(String(Math.round(60 * TPF_60)))!.value).toBe(0);

    // 5. Pure Linear keeps sparse 2 keyframes
    const skewMap: Map<string, { value: number; interp: number }> = tr.properties[6]._keys;
    expect(skewMap.size).toBe(2);

    // 6. Long 10-minute clip (600s = 36,000 frames @ 60fps) caps baked samples to <= 602 per segment
    clipSpanSec = 600;
    JSON.parse(
      albert.applyEffectStackPreset(
        JSON.stringify({
          components: [
            {
              displayName: 'Transform',
              matchName: 'AE.ADBE Geometry2',
              mediaType: 'video',
              anchorType: 0,
              params: [
                {
                  paramIndex: 5,
                  displayName: 'Rotation',
                  kind: 'number',
                  value: 0,
                  isTimeVarying: true,
                  keyframes: [
                    { offsetRatio: 0, relSeconds: 0, value: 0, interp: 5 },
                    { offsetRatio: 1, relSeconds: 600, value: 360, interp: 5 },
                  ],
                },
              ],
            },
          ],
        }),
      ),
    );
    const longRotMap: Map<string, { value: number; interp: number }> = clipComps[2].properties[5]._keys;
    expect(longRotMap.size).toBeLessThanOrEqual(602);
    expect(longRotMap.size).toBeGreaterThan(100);

    // 7. Hold WITH setInterpolationTypeAtKey keeps sparse keyframe with interp=4;
    //    Point2D with temporal Linear (interp=0) + curved spatial tangents bakes curved path;
    //    Uniform Scale=false applies Scale Width; negative ticks clamp >= 0 when srcInTicks=0.
    clipSpanSec = 2.0;
    const makeFullTransform = () => ({
      displayName: 'Transform',
      matchName: 'AE.ADBE Geometry2',
      properties: Object.assign(
        [
          createStrictProp('Anchor Point', [0.5, 0.5]),
          createStrictProp('Position', [0.5, 0.5]),
          createStrictProp('Uniform Scale', true),
          createStrictProp('Scale Height', 100),
          createStrictProp('Scale Width', 100),
          createStrictProp('Opacity', 100, true), // WITH setInterpolationTypeAtKey
        ],
        { numItems: 6 },
      ),
    });
    (sandbox.qe as any).project.getVideoEffectByName = () => ({
      name: 'Transform',
      matchName: 'AE.ADBE Geometry2',
      makeComponent: makeFullTransform,
    });

    JSON.parse(
      albert.applyEffectStackPreset(
        JSON.stringify({
          components: [
            {
              displayName: 'Transform',
              matchName: 'AE.ADBE Geometry2',
              mediaType: 'video',
              anchorType: 0,
              params: [
                {
                  paramIndex: 1,
                  displayName: 'Position',
                  kind: 'point2d',
                  value: [0.2, 0.5],
                  isTimeVarying: true,
                  keyframes: [
                    {
                      offsetRatio: 0,
                      relSeconds: 0,
                      value: [0.2, 0.5],
                      interp: 0,
                      spatialInterp: 5,
                      outTanX: 0,
                      outTanY: -0.3,
                      inTanX: 0,
                      inTanY: 0,
                    },
                    {
                      offsetRatio: 0.1, // 0.2s = 12 frames @ 60fps
                      relSeconds: 0.2,
                      value: [0.8, 0.5],
                      interp: 0,
                      spatialInterp: 5,
                      inTanX: 0,
                      inTanY: -0.3,
                      outTanX: 0,
                      outTanY: 0,
                    },
                  ],
                },
                { paramIndex: 2, displayName: 'Uniform Scale', kind: 'boolean', value: false },
                {
                  paramIndex: 3,
                  displayName: 'Scale Height',
                  kind: 'number',
                  value: 150,
                  isTimeVarying: true,
                  keyframes: [
                    { offsetRatio: -0.2, relSeconds: -0.4, value: 90, interp: 0 }, // clamps to 0 when srcInTicks=0
                    { offsetRatio: 0.5, relSeconds: 1.0, value: 150, interp: 0 },
                  ],
                },
                { paramIndex: 4, displayName: 'Scale Width', kind: 'number', value: 75 },
                {
                  paramIndex: 5,
                  displayName: 'Opacity',
                  kind: 'number',
                  value: 100,
                  isTimeVarying: true,
                  keyframes: [
                    { offsetRatio: 0, relSeconds: 0, value: 100, interp: 4 },
                    { offsetRatio: 0.5, relSeconds: 1.0, value: 0, interp: 4 },
                  ],
                },
              ],
            },
          ],
        }),
      ),
    );

    const extraTr = clipComps[3];
    // Uniform Scale = false => Scale Width updated to 75
    expect(extraTr.properties[4].getValue()).toBe(75);
    // Negative offsetRatio with srcInTicks=0 clamped to tick '0'
    const extraScaleKeys = [...extraTr.properties[3]._keys.keys()].map(Number).sort((a, b) => a - b);
    expect(extraScaleKeys[0]).toBe(0);
    // Hold WITH setInterpolationTypeAtKey stays sparse (2 keys) with interp=4
    const extraOpMap: Map<string, { value: number; interp: number }> = extraTr.properties[5]._keys;
    expect(extraOpMap.size).toBe(2);
    expect(extraOpMap.get('0')!.interp).toBe(4);
    // Point2D temporal Linear + curved spatial tangent arches upward (y < 0.5 at midpoint!)
    const extraPosMap: Map<string, { value: number[]; interp: number }> = extraTr.properties[1]._keys;
    expect(extraPosMap.size).toBe(13);
    const archMid = extraPosMap.get(String(Math.round(6 * TPF_60)))!.value;
    expect(archMid[0]).toBeCloseTo(0.5, 2);
    expect(archMid[1]).toBeLessThan(0.3);
  });

  it('ignores stale spatial tangents when spatialInterp === 0 and handles presetSpanSeconds === 0 & undefined getInterpolationTypeAtKey', () => {
    const jsxCode = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', 'dist', 'jsx', 'albert-ppro.jsx'),
      'utf8',
    );
    const TICKS = 254016000000;
    const TPF_60 = TICKS / 60;

    function createPropWithUndefinedInterp(name: string, val: unknown) {
      let current = val;
      let tv = false;
      const keys = new Map<string, { value: unknown; interp: number }>();
      return {
        displayName: name,
        getValue: () => current,
        setValue: (v: unknown) => {
          current = v;
        },
        isTimeVarying: () => tv,
        setTimeVarying: (b: boolean) => {
          tv = b;
          if (b && keys.size === 0) keys.set('0', { value: current, interp: 0 });
        },
        areKeyframesSupported: () => true,
        addKey: (t: { ticks: string }) => {
          if (!keys.has(t.ticks)) keys.set(t.ticks, { value: current, interp: 0 });
        },
        removeKey: (t: { ticks: string }) => {
          keys.delete(t.ticks);
        },
        setValueAtKey: (t: { ticks: string }, v: unknown) => {
          const entry = keys.get(t.ticks) ?? { value: v, interp: 0 };
          entry.value = v;
          keys.set(t.ticks, entry);
        },
        getValueAtKey: (t: { ticks: string }) => keys.get(t.ticks)?.value ?? current,
        getInterpolationTypeAtKey: () => undefined,
        setInterpolationTypeAtKey: (t: { ticks: string }, mode: number) => {
          const entry = keys.get(t.ticks);
          if (entry) entry.interp = mode;
        },
        getKeys: () => [...keys.keys()].map((ticks) => ({ ticks })),
        _keys: keys,
      };
    }

    const posCaseA = createPropWithUndefinedInterp('Position', [0.2, 0.5]);
    const posCaseB = createPropWithUndefinedInterp('Anchor Point', [0.2, 0.5]);
    const posMixed = createPropWithUndefinedInterp('Offset', [0.2, 0.5]);
    const scaleZeroSpan = createPropWithUndefinedInterp('Scale Height', 100);

    const domComp = {
      displayName: 'Transform',
      matchName: 'AE.ADBE Geometry2',
      properties: Object.assign([posCaseA, posCaseB, posMixed, scaleZeroSpan], { numItems: 4 }),
    };

    const clip: any = {
      nodeId: 'clip-spatial0',
      name: 'SpatialZero.mp4',
      start: { ticks: '0', seconds: 0 },
      end: { ticks: String(2 * TICKS), seconds: 2 },
      inPoint: { ticks: '0', seconds: 0 },
      outPoint: { ticks: String(2 * TICKS), seconds: 2 },
      components: Object.assign([domComp], { numItems: 1 }),
    };

    const qeClip = {
      name: 'SpatialZero.mp4',
      start: clip.start,
      addVideoEffect: () => {},
    };

    const seq = {
      frameSizeHorizontal: 1920,
      frameSizeVertical: 1080,
      getSettings: () => ({ videoFrameRate: { ticks: String(TPF_60) } }),
      getPlayerPosition: () => ({ ticks: '0', seconds: 0 }),
      getSelection: () => [clip],
      videoTracks: Object.assign([{ clips: Object.assign([clip], { numItems: 1 }) }], { numTracks: 1 }),
      audioTracks: Object.assign([], { numTracks: 0 }),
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
          getVideoEffectList: (useMatch?: boolean) =>
            useMatch ? ['AE.ADBE Geometry2'] : ['Transform'],
          getVideoEffectByName: () => ({
            name: 'Transform',
            matchName: 'AE.ADBE Geometry2',
            makeComponent: () => domComp,
          }),
          getActiveSequence: () => ({
            getVideoTrackAt: () => ({ numItems: 1, getItemAt: () => qeClip }),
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

    // Apply onto already-present Transform or via stack on Motion/Transform
    clip.components = Object.assign([], { numItems: 0 });
    qeClip.addVideoEffect = () => {
      clip.components.push(domComp);
      clip.components.numItems = clip.components.length;
    };

    JSON.parse(
      albert.applyEffectStackPreset(
        JSON.stringify({
          components: [
            {
              displayName: 'Transform',
              matchName: 'AE.ADBE Geometry2',
              mediaType: 'video',
              anchorType: 0,
              params: [
                // Case A: temporal interp=5 + spatialInterp=0 + stale non-zero tangents => straight spatial line with temporal easing!
                {
                  paramIndex: 0,
                  displayName: 'Position',
                  kind: 'point2d',
                  value: [0.2, 0.5],
                  isTimeVarying: true,
                  keyframes: [
                    {
                      offsetRatio: 0,
                      relSeconds: 0,
                      value: [0.2, 0.5],
                      interp: 5,
                      spatialInterp: 0,
                      outTanX: 0,
                      outTanY: -0.4,
                      inTanX: 0,
                      inTanY: 0,
                    },
                    {
                      offsetRatio: 0.1, // 0.2s = 12 frames @ 60fps
                      relSeconds: 0.2,
                      value: [0.8, 0.5],
                      interp: 5,
                      spatialInterp: 0,
                      inTanX: 0,
                      inTanY: -0.4,
                      outTanX: 0,
                      outTanY: 0,
                    },
                  ],
                },
                // Case B: temporal interp=0 + spatialInterp=0 + stale non-zero tangents => sparse 2 keyframes!
                {
                  paramIndex: 1,
                  displayName: 'Anchor Point',
                  kind: 'point2d',
                  value: [0.2, 0.5],
                  isTimeVarying: true,
                  keyframes: [
                    {
                      offsetRatio: 0,
                      relSeconds: 0,
                      value: [0.2, 0.5],
                      interp: 0,
                      spatialInterp: 0,
                      outTanX: 0,
                      outTanY: -0.4,
                      inTanX: 0,
                      inTanY: 0,
                    },
                    {
                      offsetRatio: 0.1,
                      relSeconds: 0.2,
                      value: [0.8, 0.5],
                      interp: 0,
                      spatialInterp: 0,
                      inTanX: 0,
                      inTanY: -0.4,
                      outTanX: 0,
                      outTanY: 0,
                    },
                  ],
                },
                // Case C: mixed spatialInterp (0 on kf0 with stale outTan, 5 on kf1 with 0 inTan) + temporal interp=0 => sparse 2 keyframes!
                {
                  paramIndex: 2,
                  displayName: 'Offset',
                  kind: 'point2d',
                  value: [0.2, 0.5],
                  isTimeVarying: true,
                  keyframes: [
                    {
                      offsetRatio: 0,
                      relSeconds: 0,
                      value: [0.2, 0.5],
                      interp: 0,
                      spatialInterp: 0,
                      outTanX: 0,
                      outTanY: -0.4,
                    },
                    {
                      offsetRatio: 0.1,
                      relSeconds: 0.2,
                      value: [0.8, 0.5],
                      interp: 0,
                      spatialInterp: 5,
                      inTanX: 0,
                      inTanY: 0,
                    },
                  ],
                },
                // Case D: anchorType=0 with presetSpanSeconds=0 & offsetRatio=0 falls back to relSeconds
                {
                  paramIndex: 3,
                  displayName: 'Scale Height',
                  kind: 'number',
                  value: 100,
                  isTimeVarying: true,
                  keyframes: [
                    { offsetRatio: 0, relSeconds: 0, presetSpanSeconds: 0, value: 100, interp: 0 },
                    { offsetRatio: 0, relSeconds: 0.5, presetSpanSeconds: 0, value: 200, interp: 0 },
                  ],
                },
              ],
            },
          ],
        }),
      ),
    );

    // Case A: 13 baked frames, ALL strictly on the straight spatial line y === 0.5, eased along X
    expect(posCaseA._keys.size).toBe(13);
    for (const [, entry] of posCaseA._keys) {
      const pt = entry.value as number[];
      expect(pt[1]).toBeCloseTo(0.5, 6);
    }
    const quarterPt = posCaseA._keys.get(String(Math.round(3 * TPF_60)))!.value as number[];
    // Ease-in-out at 25% time is strictly behind linear 0.35
    expect(quarterPt[0]).toBeGreaterThan(0.2);
    expect(quarterPt[0]).toBeLessThan(0.3);

    // Case B & Case C: stay sparse Linear (2 keyframes)
    expect(posCaseB._keys.size).toBe(2);
    expect(posMixed._keys.size).toBe(2);

    // Case D: presetSpanSeconds === 0 fell back to relSeconds (0s and 0.5s => 30 frames)
    const zeroSpanTicks = [...scaleZeroSpan._keys.keys()].map(Number).sort((a, b) => a - b);
    expect(zeroSpanTicks).toEqual([0, Math.round(30 * TPF_60)]);

    // Also verify readPropKeyframesSafe guards undefined getInterpolationTypeAtKey() -> 0 (not NaN)
    const readState = JSON.parse(albert.getClipEffectsState()).result;
    const readKfs = readState.components[0].properties[1].keyframes;
    expect(readKfs[0].interp).toBe(0);
    expect(Number.isNaN(readKfs[0].interp)).toBe(false);
  });

  it('guards undefined getValueAtKey in readPropKeyframesSafe and supports setClipPlayheadRatio + moveClipEffectKeyframe', () => {
    const jsxCode = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', 'dist', 'jsx', 'albert-ppro.jsx'),
      'utf8',
    );
    const TICKS = 254016000000;
    const TPF_30 = Math.round(TICKS / 30);

    // 1. Property where getValueAtKey returns undefined without throwing -> falls back to current getValue()
    const undefKeyProp = {
      displayName: 'Blur',
      getValue: () => 42.5,
      setValue: () => {},
      isTimeVarying: () => true,
      getKeys: () => [{ ticks: String(10 * TICKS) }, { ticks: String(12 * TICKS) }],
      getValueAtKey: () => undefined,
      getInterpolationTypeAtKey: () => 0,
    };

    // 2. Interactive 1D scalar & Point2D properties on a trimmed clip (seq [2s..6s], src inPoint [10s..14s])
    const opacityProp = createFakeProp('Opacity', 100);
    opacityProp.setTimeVarying(true);
    opacityProp.addKey({ ticks: String(10 * TICKS) });
    opacityProp.setValueAtKey({ ticks: String(10 * TICKS) }, 25);
    opacityProp.setInterpolationTypeAtKey({ ticks: String(10 * TICKS) }, 5);
    opacityProp.addKey({ ticks: String(14 * TICKS) });
    opacityProp.setValueAtKey({ ticks: String(14 * TICKS) }, 100);

    const posProp = createFakeProp('Position', [0.5, 0.5]);
    posProp.setTimeVarying(true);
    posProp.addKey({ ticks: String(10 * TICKS) });
    posProp.setValueAtKey({ ticks: String(10 * TICKS) }, [0.2, 0.4]);
    posProp.addKey({ ticks: String(12 * TICKS) });
    posProp.setValueAtKey({ ticks: String(12 * TICKS) }, [0.8, 0.6]);

    const clip = {
      nodeId: 'clip-ec-3',
      name: 'Trimmed.mp4',
      start: { ticks: String(2 * TICKS), seconds: 2 },
      end: { ticks: String(6 * TICKS), seconds: 6 },
      inPoint: { ticks: String(10 * TICKS), seconds: 10 },
      outPoint: { ticks: String(14 * TICKS), seconds: 14 },
      components: Object.assign(
        [
          {
            displayName: 'Motion',
            matchName: 'AE.ADBE Motion',
            properties: Object.assign([opacityProp, posProp, undefKeyProp], { numItems: 3 }),
          },
        ],
        { numItems: 1 },
      ),
    };

    let playerTicks = String(2 * TICKS);
    const seq = {
      frameSizeHorizontal: 1920,
      frameSizeVertical: 1080,
      getSettings: () => ({ videoFrameRate: { ticks: String(TPF_30) } }),
      getPlayerPosition: () => ({ ticks: playerTicks, seconds: Number(playerTicks) / TICKS }),
      setPlayerPosition: (ticksStr: string) => {
        playerTicks = ticksStr;
      },
      getSelection: () => [clip],
      videoTracks: Object.assign([{ clips: Object.assign([clip], { numItems: 1 }) }], { numTracks: 1 }),
      audioTracks: Object.assign([], { numTracks: 0 }),
    };

    const sandbox: Record<string, unknown> = {
      $: {},
      Time: class {
        ticks = '0';
        seconds = 0;
      },
      app: { enableQE: () => {}, project: { activeSequence: seq } },
      qe: { project: { getActiveSequence: () => null } },
      ExternalObject: class {},
      CSXSEvent: class {
        dispatch() {}
      },
    };

    vm.runInNewContext(jsxCode, sandbox);
    const albert = (sandbox.$ as { albert: Record<string, (arg?: string) => string> }).albert;

    // Verify undefined getValueAtKey preserves fallbackValue (42.5) instead of undefined/0
    const state = JSON.parse(albert.getClipEffectsState()).result;
    const blurKfs = state.components[0].properties[2].keyframes;
    expect(blurKfs).toHaveLength(2);
    expect(blurKfs[0].value).toBe(42.5);
    expect(blurKfs[1].value).toBe(42.5);

    // Verify setClipPlayheadRatio clamps [0, 1] and moves sequence playhead across [seqStart..seqEnd]
    const phRes = JSON.parse(
      albert.setClipPlayheadRatio(JSON.stringify({ clipNodeId: 'clip-ec-3', ratio: 0.5 })),
    ).result;
    expect(phRes).toEqual({ ok: true, playheadRatio: 0.5, clipNodeId: 'clip-ec-3' });
    expect(playerTicks).toBe(String(4 * TICKS));

    const phClamped = JSON.parse(
      albert.setClipPlayheadRatio(JSON.stringify({ clipNodeId: 'clip-ec-3', ratio: 1.8 })),
    ).result;
    expect(phClamped.playheadRatio).toBe(1);
    expect(playerTicks).toBe(String(6 * TICKS));

    // Move 1D scalar keyframe from offsetRatio=0 (10s) to offsetRatio=0.25 (11s = 10s + 30 frames) with newValue=65
    const moveScalar = JSON.parse(
      albert.moveClipEffectKeyframe(
        JSON.stringify({
          clipNodeId: 'clip-ec-3',
          componentIndex: 0,
          paramIndex: 0,
          kind: 'number',
          oldTicks: String(10 * TICKS),
          newOffsetRatio: 0.2504, // snaps cleanly to frame 30 (11s)
          newValue: 65,
        }),
      ),
    ).result;
    expect(moveScalar.ok).toBe(true);
    const expected11sTicks = String(10 * TICKS + 30 * TPF_30);
    expect(moveScalar.ticks).toBe(expected11sTicks);
    expect(opacityProp._keys.has(String(10 * TICKS))).toBe(false);
    expect(opacityProp._keys.get(expected11sTicks)?.value).toBe(65);
    expect(opacityProp._keys.get(expected11sTicks)?.interp).toBe(5);

    // Move Point2D keyframe preserving [0.8, 0.6] array value without flattening
    const movePt = JSON.parse(
      albert.moveClipEffectKeyframe(
        JSON.stringify({
          clipNodeId: 'clip-ec-3',
          componentIndex: 0,
          paramIndex: 1,
          kind: 'point2d',
          oldTicks: String(12 * TICKS),
          newOffsetRatio: 0.75, // 13s = 10s + 90 frames
        }),
      ),
    ).result;
    expect(movePt.ok).toBe(true);
    const expected13sTicks = String(10 * TICKS + 90 * TPF_30);
    expect(posProp._keys.has(String(12 * TICKS))).toBe(false);
    expect(posProp._keys.get(expected13sTicks)?.value).toEqual([0.8, 0.6]);

    // Missing oldTicks throws descriptive error
    const missingErr = JSON.parse(
      albert.moveClipEffectKeyframe(
        JSON.stringify({
          clipNodeId: 'clip-ec-3',
          componentIndex: 0,
          paramIndex: 0,
          kind: 'number',
          oldTicks: String(999 * TICKS),
          newOffsetRatio: 0.5,
        }),
      ),
    ).error;
    expect(missingErr).toBeTruthy();
  });

  it('handles same-frame in-place update, keyframe collision search, zero-loss addKey failure, empty oldTicks, invalid overrides, and degenerate sequence spans', () => {
    const jsxCode = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', 'dist', 'jsx', 'albert-ppro.jsx'),
      'utf8',
    );
    const TICKS = 254016000000;
    const TPF_30 = Math.round(TICKS / 30); // 8467200000

    function makeTrackedProp(name: string, initVal: unknown) {
      let current = initVal;
      let tv = true;
      const keys = new Map<string, { handle: { ticks: string }; value: unknown; interp: number }>();
      const counters = { add: 0, remove: 0, writeAtKey: 0 };
      let shouldThrowOnAdd = false;

      return {
        displayName: name,
        getValue: () => current,
        setValue: (v: unknown) => {
          current = v;
        },
        isTimeVarying: () => tv,
        setTimeVarying: (b: boolean) => {
          tv = b;
        },
        areKeyframesSupported: () => true,
        addKey: (t: { ticks: string }) => {
          counters.add++;
          if (shouldThrowOnAdd) {
            throw new Error('Premiere addKey failed');
          }
          keys.set(t.ticks, { handle: { ticks: t.ticks }, value: current, interp: 0 });
        },
        removeKey: (t: { ticks: string }) => {
          counters.remove++;
          keys.delete(t.ticks);
        },
        setValueAtKey: (t: { ticks: string }, v: unknown) => {
          counters.writeAtKey++;
          const k = keys.get(t.ticks);
          if (k) k.value = v;
        },
        getValueAtKey: (t: { ticks: string }) => keys.get(t.ticks)?.value,
        setInterpolationTypeAtKey: (t: { ticks: string }, mode: number) => {
          const k = keys.get(t.ticks);
          if (k) k.interp = mode;
        },
        getInterpolationTypeAtKey: (t: { ticks: string }) => keys.get(t.ticks)?.interp ?? 0,
        getKeys: () => [...keys.values()].map((e) => e.handle),
        seedKey: (ticks: string, value: unknown, interp = 0) => {
          keys.set(ticks, { handle: { ticks }, value, interp });
        },
        setThrowOnAdd: (v: boolean) => {
          shouldThrowOnAdd = v;
        },
        _keys: keys,
        _counters: counters,
      };
    }

    // 10-frame clip [0..9] (10 * TPF_30 total span? 9 frames span = 9 * TPF_30, frames 0..9)
    const numProp = makeTrackedProp('Opacity', 100);
    numProp.seedKey('0', 10, 5);
    numProp.seedKey(String(5 * TPF_30), 80, 0);

    const ptProp = makeTrackedProp('Position', [0.5, 0.5]);
    ptProp.seedKey('0', [0.25, 0.75], 0);
    ptProp.seedKey(String(5 * TPF_30), [0.9, 0.1], 0);

    // Full 2-frame clip prop (0 and 1 * TPF_30 both occupied)
    const fullProp = makeTrackedProp('Blur', 0);
    fullProp.seedKey('0', 10, 0);
    fullProp.seedKey(String(TPF_30), 90, 0);

    const clip10 = {
      nodeId: 'clip-10f',
      name: 'TenFrames.mp4',
      start: { ticks: '0', seconds: 0 },
      end: { ticks: String(10 * TPF_30), seconds: (10 * TPF_30) / TICKS },
      inPoint: { ticks: '0', seconds: 0 },
      outPoint: { ticks: String(10 * TPF_30), seconds: (10 * TPF_30) / TICKS },
      components: Object.assign(
        [
          {
            displayName: 'Motion',
            matchName: 'AE.ADBE Motion',
            properties: Object.assign([numProp, ptProp], { numItems: 2 }),
          },
        ],
        { numItems: 1 },
      ),
    };

    const clip2f = {
      nodeId: 'clip-2f',
      name: 'TwoFrames.mp4',
      start: { ticks: '0', seconds: 0 },
      end: { ticks: String(TPF_30), seconds: TPF_30 / TICKS },
      inPoint: { ticks: '0', seconds: 0 },
      outPoint: { ticks: String(TPF_30), seconds: TPF_30 / TICKS },
      components: Object.assign(
        [
          {
            displayName: 'Motion',
            matchName: 'AE.ADBE Motion',
            properties: Object.assign([fullProp], { numItems: 1 }),
          },
        ],
        { numItems: 1 },
      ),
    };

    // Degenerate zero-span clip
    const clipZero = {
      nodeId: 'clip-zero',
      name: 'ZeroSpan.mp4',
      start: { ticks: String(2 * TICKS), seconds: 2 },
      end: { ticks: String(2 * TICKS), seconds: 2 },
      inPoint: { ticks: '0', seconds: 0 },
      outPoint: { ticks: '0', seconds: 0 },
      components: Object.assign([], { numItems: 0 }),
    };

    let playerTicks = '0';
    const seq = {
      frameSizeHorizontal: 1920,
      frameSizeVertical: 1080,
      getSettings: () => ({ videoFrameRate: { ticks: String(TPF_30) } }),
      getPlayerPosition: () => ({ ticks: playerTicks, seconds: Number(playerTicks) / TICKS }),
      setPlayerPosition: (ticksStr: string) => {
        playerTicks = ticksStr;
      },
      getSelection: () => [clip10],
      videoTracks: Object.assign([{ clips: Object.assign([clip10, clip2f, clipZero], { numItems: 3 }) }], {
        numTracks: 1,
      }),
      audioTracks: Object.assign([], { numTracks: 0 }),
    };

    const sandbox: Record<string, unknown> = {
      $: {},
      Time: class {
        ticks = '0';
        seconds = 0;
      },
      app: { enableQE: () => {}, project: { activeSequence: seq } },
      qe: { project: { getActiveSequence: () => null } },
      ExternalObject: class {},
      CSXSEvent: class {
        dispatch() {}
      },
    };

    vm.runInNewContext(jsxCode, sandbox);
    const albert = (sandbox.$ as { albert: Record<string, (arg?: string) => string> }).albert;

    // 1. Same-frame drag updates oldKey in place WITHOUT removeKey or addKey (preserving handle identity!)
    const originalHandle = numProp._keys.get('0')!.handle;
    const sameFrameRes = JSON.parse(
      albert.moveClipEffectKeyframe(
        JSON.stringify({
          clipNodeId: 'clip-10f',
          componentIndex: 0,
          paramIndex: 0,
          kind: 'number',
          oldTicks: '0',
          newOffsetRatio: 0.01, // within half-frame of frame 0
          newValue: 33,
        }),
      ),
    ).result;
    expect(sameFrameRes.ok).toBe(true);
    expect(sameFrameRes.ticks).toBe('0');
    expect(numProp._counters.add).toBe(0);
    expect(numProp._counters.remove).toBe(0);
    expect(numProp._keys.get('0')!.handle).toBe(originalHandle);
    expect(numProp._keys.get('0')!.value).toBe(33);
    expect(numProp._keys.get('0')!.interp).toBe(5);

    // 2. Empty/whitespace oldTicks is rejected even though key exists at tick '0'
    const emptyErr = JSON.parse(
      albert.moveClipEffectKeyframe(
        JSON.stringify({
          clipNodeId: 'clip-10f',
          componentIndex: 0,
          paramIndex: 0,
          kind: 'number',
          oldTicks: '',
          newOffsetRatio: 0.2,
        }),
      ),
    ).error;
    expect(emptyErr).toBeTruthy();

    const wsErr = JSON.parse(
      albert.moveClipEffectKeyframe(
        JSON.stringify({
          clipNodeId: 'clip-10f',
          componentIndex: 0,
          paramIndex: 0,
          kind: 'number',
          oldTicks: '   ',
          newOffsetRatio: 0.2,
        }),
      ),
    ).error;
    expect(wsErr).toBeTruthy();
    expect(numProp._keys.has('0')).toBe(true);

    // 3. Invalid newValue overrides fall back cleanly to getValueAtKey(oldKey)
    const badNumRes = JSON.parse(
      albert.moveClipEffectKeyframe(
        JSON.stringify({
          clipNodeId: 'clip-10f',
          componentIndex: 0,
          paramIndex: 0,
          kind: 'number',
          oldTicks: '0',
          newOffsetRatio: 0.2, // frame 2
          newValue: 'bad',
        }),
      ),
    ).result;
    expect(badNumRes.ticks).toBe(String(2 * TPF_30));
    expect(numProp._keys.get(String(2 * TPF_30))!.value).toBe(33);

    const badPtRes = JSON.parse(
      albert.moveClipEffectKeyframe(
        JSON.stringify({
          clipNodeId: 'clip-10f',
          componentIndex: 0,
          paramIndex: 1,
          kind: 'point2d',
          oldTicks: '0',
          newOffsetRatio: 0.2, // frame 2
          newValue: [Number.NaN, 0.5], // JSON serializes NaN -> null
        }),
      ),
    ).result;
    expect(badPtRes.ticks).toBe(String(2 * TPF_30));
    expect(ptProp._keys.get(String(2 * TPF_30))!.value).toEqual([0.25, 0.75]);

    const badPtStringRes = JSON.parse(
      albert.moveClipEffectKeyframe(
        JSON.stringify({
          clipNodeId: 'clip-10f',
          componentIndex: 0,
          paramIndex: 1,
          kind: 'point2d',
          oldTicks: String(2 * TPF_30),
          newOffsetRatio: 0.3, // frame 3
          newValue: ['bad', Number.POSITIVE_INFINITY],
        }),
      ),
    ).result;
    expect(badPtStringRes.ticks).toBe(String(3 * TPF_30));
    expect(ptProp._keys.get(String(3 * TPF_30))!.value).toEqual([0.25, 0.75]);

    // 4. Collision when dragging onto frame 5 (occupied by key at 5*TPF_30 with value 80)
    // Moves cleanly to nearest unoccupied frame (frame 4 since dragging from frame 2 -> frame 5) without destroying frame 5!
    const collisionMove = JSON.parse(
      albert.moveClipEffectKeyframe(
        JSON.stringify({
          clipNodeId: 'clip-10f',
          componentIndex: 0,
          paramIndex: 0,
          kind: 'number',
          oldTicks: String(2 * TPF_30),
          newOffsetRatio: 0.5, // collides with frame 5
        }),
      ),
    ).result;
    expect(collisionMove.ok).toBe(true);
    expect(collisionMove.ticks).toBe(String(4 * TPF_30));
    expect(numProp._keys.get(String(5 * TPF_30))!.value).toBe(80);
    expect(numProp._keys.get(String(4 * TPF_30))!.value).toBe(33);

    // 5. Full clip collision (all frames occupied) throws without deleting oldKey
    const fullErr = JSON.parse(
      albert.moveClipEffectKeyframe(
        JSON.stringify({
          clipNodeId: 'clip-2f',
          componentIndex: 0,
          paramIndex: 0,
          kind: 'number',
          oldTicks: '0',
          newOffsetRatio: 1.0, // collides with frame 1, frame 0 is occupied by oldKey, no free frame
        }),
      ),
    ).error;
    expect(fullErr).toContain('Já existe outro keyframe');
    expect(fullProp._keys.has('0')).toBe(true);
    expect(fullProp._keys.has(String(TPF_30))).toBe(true);

    // 6. Zero-loss guard if addKey throws: original oldKey remains intact
    numProp.setThrowOnAdd(true);
    const addFailErr = JSON.parse(
      albert.moveClipEffectKeyframe(
        JSON.stringify({
          clipNodeId: 'clip-10f',
          componentIndex: 0,
          paramIndex: 0,
          kind: 'number',
          oldTicks: String(4 * TPF_30),
          newOffsetRatio: 0.8,
        }),
      ),
    ).error;
    expect(addFailErr).toContain('Premiere addKey failed');
    expect(numProp._keys.has(String(4 * TPF_30))).toBe(true);
    expect(numProp._keys.get(String(4 * TPF_30))!.value).toBe(33);
    numProp.setThrowOnAdd(false);

    // 7. setClipPlayheadRatio with seqSpanTicks <= 0 and non-numeric ratio
    const zeroSpanPh = JSON.parse(
      albert.setClipPlayheadRatio(
        JSON.stringify({ clipNodeId: 'clip-zero', ratio: 'not-a-number' }),
      ),
    ).result;
    expect(zeroSpanPh).toEqual({ ok: true, playheadRatio: 0, clipNodeId: 'clip-zero' });
    expect(playerTicks).toBe(String(2 * TICKS));
  });

  it('returns trackLabel and playheadSequenceTimecode in getClipEffectsState across video/audio/drop-frame/empty states', () => {
    const jsxCode = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', 'dist', 'jsx', 'albert-ppro.jsx'),
      'utf8',
    );
    const TICKS = 254016000000;
    const TPF_24 = Math.round(TICKS / 24);
    const TPF_2997 = Math.round((TICKS * 1001) / 30000);

    const videoClip = {
      nodeId: 'clip-v2',
      name: 'V2Clip.mp4',
      mediaType: 'Video',
      start: { ticks: '0', seconds: 0 },
      end: { ticks: String(4 * TICKS), seconds: 4 },
      components: Object.assign(
        [
          {
            displayName: 'Motion',
            matchName: 'AE.ADBE Motion',
            properties: Object.assign([], { numItems: 0 }),
          },
        ],
        { numItems: 1 },
      ),
    };
    const audioClip = {
      nodeId: 'clip-a1',
      name: 'Audio.wav',
      mediaType: 'Audio',
      start: { ticks: '0', seconds: 0 },
      end: { ticks: String(4 * TICKS), seconds: 4 },
      components: Object.assign(
        [
          {
            displayName: 'Volume',
            matchName: 'ADBE Volume',
            properties: Object.assign([], { numItems: 0 }),
          },
        ],
        { numItems: 1 },
      ),
    };

    let currentSel: any[] = [videoClip];
    let currentTpf = TPF_24;
    let currentFmt: string | number = 100;
    let currentPosTicks: string | null = String(36 * TPF_24); // 1.5s @ 24fps => 00:00:01:12
    let hasGetPos = true;

    const seq: any = {
      frameSizeHorizontal: 1920,
      frameSizeVertical: 1080,
      getSettings: () => ({
        videoFrameRate: { ticks: String(currentTpf) },
        videoDisplayFormat: currentFmt,
      }),
      getSelection: () => currentSel,
      videoTracks: Object.assign(
        [
          { clips: Object.assign([], { numItems: 0 }) },
          { clips: Object.assign([videoClip], { numItems: 1 }) },
        ],
        { numTracks: 2 },
      ),
      audioTracks: Object.assign(
        [{ clips: Object.assign([audioClip], { numItems: 1 }) }],
        { numTracks: 1 },
      ),
    };
    Object.defineProperty(seq, 'getPlayerPosition', {
      configurable: true,
      get() {
        return hasGetPos ? () => (currentPosTicks !== null ? { ticks: currentPosTicks } : null) : undefined;
      },
    });

    const appObj: any = { enableQE: () => {}, project: { activeSequence: seq } };
    const sandbox: Record<string, unknown> = {
      $: {},
      Time: class {
        ticks = '0';
        seconds = 0;
      },
      app: appObj,
      qe: { project: { getActiveSequence: () => null } },
      ExternalObject: class {},
      CSXSEvent: class {
        dispatch() {}
      },
    };

    vm.runInNewContext(jsxCode, sandbox);
    const albert = (sandbox.$ as { albert: Record<string, (arg?: string) => string> }).albert;

    const vState = JSON.parse(albert.getClipEffectsState()).result;
    expect(vState.trackLabel).toBe('V2');
    expect(vState.playheadSequenceTimecode).toBe('00:00:01:12');

    // Audio clip on A1 + drop-frame SMPTE timecode at 1800 frames (29.97 DF -> 00;01;00;02)
    currentSel = [audioClip];
    currentTpf = TPF_2997;
    currentFmt = 102;
    currentPosTicks = String(1800 * TPF_2997);
    const aState = JSON.parse(albert.getClipEffectsState()).result;
    expect(aState.trackLabel).toBe('A1');
    expect(aState.playheadSequenceTimecode).toBe('00;01;00;02');

    // No selected clip, valid playhead vs missing getPlayerPosition
    currentSel = [];
    currentFmt = 'TIMEDISPLAY_2997NonDropTimecode';
    currentPosTicks = String(60 * TPF_2997);
    const emptyWithPos = JSON.parse(albert.getClipEffectsState()).result;
    expect(emptyWithPos.trackLabel).toBeNull();
    expect(emptyWithPos.playheadSequenceTimecode).toBe('00:00:02:00');

    hasGetPos = false;
    const emptyNoPos = JSON.parse(albert.getClipEffectsState()).result;
    expect(emptyNoPos.trackLabel).toBeNull();
    expect(emptyNoPos.playheadSequenceTimecode).toBeNull();

    // No active sequence
    appObj.project.activeSequence = null;
    const noSeq = JSON.parse(albert.getClipEffectsState()).result;
    expect(noSeq.trackLabel).toBeNull();
    expect(noSeq.playheadSequenceTimecode).toBeNull();
  });

  it('manages Transform (AE.ADBE Geometry2) lazily without duplication via ensureTransformEffectAction, supports forceNew/preferredComponentIndex and DOM prepend', () => {
    const jsxCode = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', 'dist', 'jsx', 'albert-ppro.jsx'),
      'utf8',
    );
    const TICKS = 254016000000;

    const makeTransform = (disp = 'Transforma\u00e7\u00e3o') => ({
      displayName: disp,
      matchName: 'AE.ADBE Geometry2',
      properties: Object.assign(
        [
          createFakeProp('Anchor Point', [0.5, 0.5]),
          createFakeProp('Position', [0.5, 0.5]),
          createFakeProp('Dimensionar uniformemente', true),
          createFakeProp('Scale Height', 100),
          createFakeProp('Dimensionar largura', 100),
        ],
        { numItems: 5 },
      ),
    });

    // Clip 1: append-mode DOM
    const clip1Comps: any = Object.assign(
      [
        { displayName: 'Motion', matchName: 'AE.ADBE Motion', properties: Object.assign([], { numItems: 0 }) },
        { displayName: 'Gaussian Blur', matchName: 'AE.ADBE Gaussian Blur 2', properties: Object.assign([], { numItems: 0 }) },
      ],
      { numItems: 2 },
    );
    const clip1 = {
      nodeId: 'clip-tr-1',
      name: 'Clip1.mp4',
      start: { ticks: '0', seconds: 0 },
      end: { ticks: String(5 * TICKS), seconds: 5 },
      components: clip1Comps,
    };

    // Clip 2: prepend-mode DOM (Premiere inserts new effects at index 1 after Motion, while QE appends)
    const clip2Comps: any = Object.assign(
      [
        { displayName: 'Motion', matchName: 'AE.ADBE Motion', properties: Object.assign([], { numItems: 0 }) },
        { displayName: 'Transformacao', matchName: '', properties: Object.assign([], { numItems: 0 }) },
      ],
      { numItems: 2 },
    );
    const clip2 = {
      nodeId: 'clip-tr-2',
      name: 'Clip2.mp4',
      start: { ticks: String(5 * TICKS), seconds: 5 },
      end: { ticks: String(10 * TICKS), seconds: 10 },
      components: clip2Comps,
    };
    const clip2QeComps = [
      { name: 'Motion', matchName: 'AE.ADBE Motion' },
      { name: 'Transformacao', matchName: 'AE.ADBE Geometry2' },
    ];

    const audioClip = {
      nodeId: 'clip-aud-1',
      name: 'Audio.wav',
      mediaType: 'Audio',
      start: { ticks: '0', seconds: 0 },
      end: { ticks: String(5 * TICKS), seconds: 5 },
      components: Object.assign([], { numItems: 0 }),
    };

    const qeClip1 = {
      type: 'Clip',
      name: 'Clip1.mp4',
      start: clip1.start,
      numComponents: 2,
      addVideoEffect: (fx: any) => {
        clip1Comps.push(fx.makeComponent());
        clip1Comps.numItems = clip1Comps.length;
      },
    };
    const qeClip2 = {
      type: 'Clip',
      name: 'Clip2.mp4',
      start: clip2.start,
      get numComponents() {
        return clip2QeComps.length;
      },
      getComponentAt: (idx: number) => clip2QeComps[idx] ?? null,
      addVideoEffect: (fx: any) => {
        clip2QeComps.push({ name: fx.name, matchName: fx.matchName });
        clip2Comps.splice(1, 0, fx.makeComponent('Transform'));
        clip2Comps.numItems = clip2Comps.length;
      },
    };

    const seq = {
      getSettings: () => ({ videoFrameRate: { ticks: String(Math.round(TICKS / 30)) } }),
      getSelection: () => [clip1],
      videoTracks: Object.assign(
        [{ clips: Object.assign([clip1, clip2], { numItems: 2 }) }],
        { numTracks: 1 },
      ),
      audioTracks: Object.assign(
        [{ clips: Object.assign([audioClip], { numItems: 1 }) }],
        { numTracks: 1 },
      ),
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
          getVideoEffectList: (useMatch?: boolean) =>
            useMatch ? ['AE.ADBE Geometry2'] : ['Transforma\u00e7\u00e3o'],
          getVideoEffectByName: (n: string, useMatch?: boolean) =>
            (useMatch && n === 'AE.ADBE Geometry2') || n === 'Transforma\u00e7\u00e3o' || n === 'Transform'
              ? {
                  name: 'Transforma\u00e7\u00e3o',
                  matchName: 'AE.ADBE Geometry2',
                  makeComponent: makeTransform,
                }
              : { name: '' },
          getActiveSequence: () => ({
            getVideoTrackAt: () => ({
              numItems: 2,
              getItemAt: (idx: number) => (idx === 0 ? qeClip1 : qeClip2),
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

    // 1. Lazy creation on Clip 1
    const first = JSON.parse(albert.ensureTransformEffect(JSON.stringify({}))).result;
    expect(first).toEqual({
      ok: true,
      created: true,
      clipNodeId: 'clip-tr-1',
      componentIndex: 2,
      transformIndices: [2],
    });
    expect(clip1Comps).toHaveLength(3);

    // 2. Re-calling without forceNew reuses existing Transform without duplicating
    const reuse = JSON.parse(albert.ensureTransformEffect(JSON.stringify({ clipNodeId: 'clip-tr-1' }))).result;
    expect(reuse).toEqual({
      ok: true,
      created: false,
      clipNodeId: 'clip-tr-1',
      componentIndex: 2,
      transformIndices: [2],
    });
    expect(clip1Comps).toHaveLength(3);

    // 3. forceNew creates a second Transform, and preferredComponentIndex picks between them (ignoring invalid index 0)
    const forced = JSON.parse(
      albert.ensureTransformEffect(JSON.stringify({ clipNodeId: 'clip-tr-1', forceNew: true })),
    ).result;
    expect(forced).toEqual({
      ok: true,
      created: true,
      clipNodeId: 'clip-tr-1',
      componentIndex: 3,
      transformIndices: [2, 3],
    });

    const prefFirst = JSON.parse(
      albert.ensureTransformEffect(
        JSON.stringify({ clipNodeId: 'clip-tr-1', preferredComponentIndex: 2 }),
      ),
    ).result;
    expect(prefFirst.componentIndex).toBe(2);
    expect(prefFirst.created).toBe(false);

    const invalidPref = JSON.parse(
      albert.ensureTransformEffect(
        JSON.stringify({ clipNodeId: 'clip-tr-1', preferredComponentIndex: 0 }),
      ),
    ).result;
    expect(invalidPref.componentIndex).toBe(3); // Latest Transform fallback

    // 4. DOM-prepend clip: existing 'Transformacao' at index 1, forceNew prepends new Transform at DOM index 1 (shifting old to 2)
    const prependNew = JSON.parse(
      albert.ensureTransformEffect(JSON.stringify({ clipNodeId: 'clip-tr-2', forceNew: true })),
    ).result;
    expect(prependNew).toEqual({
      ok: true,
      created: true,
      clipNodeId: 'clip-tr-2',
      componentIndex: 1,
      transformIndices: [2, 1], // UI order: older index 2, latest index 1
    });

    const prependReuse = JSON.parse(
      albert.ensureTransformEffect(JSON.stringify({ clipNodeId: 'clip-tr-2' })),
    ).result;
    expect(prependReuse.componentIndex).toBe(1);
    expect(prependReuse.created).toBe(false);

    // 5. Audio clip rejects Transform creation cleanly
    const audErr = JSON.parse(
      albert.ensureTransformEffect(JSON.stringify({ clipNodeId: 'clip-aud-1' })),
    ).error;
    expect(audErr).toContain('clipe de v\u00eddeo');
  });

  it('removes specific keyframes and optional interior baked samples via removeClipEffectKeyframeAction, and supports PT-BR Dimensionar uniformemente/largura on Transform and Motion', () => {
    const jsxCode = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', 'dist', 'jsx', 'albert-ppro.jsx'),
      'utf8',
    );
    const TICKS = 254016000000;
    const TPF_30 = Math.round(TICKS / 30);

    const scaleProp = createFakeProp('Scale Height', 100);
    scaleProp.setTimeVarying(true);
    const k0 = String(0);
    const k1 = String(10 * TPF_30);
    const k2 = String(20 * TPF_30);
    const k3 = String(30 * TPF_30);
    const k4 = String(60 * TPF_30);
    // Anchor [k0..k3] with interior samples k1, k2, plus separate anchor k4
    for (const [tk, val] of [
      [k0, 100],
      [k1, 120],
      [k2, 160],
      [k3, 200],
      [k4, 250],
    ] as const) {
      scaleProp.addKey({ ticks: tk });
      scaleProp.setValueAtKey({ ticks: tk }, val);
    }

    const motionComps = {
      displayName: 'Motion',
      matchName: 'AE.ADBE Motion',
      properties: Object.assign(
        [
          createFakeProp('Position', [0.5, 0.5]),
          createFakeProp('Scale', 100),
          createFakeProp('Dimensionar largura', 100), // index 2 on Motion is Scale Width!
          createFakeProp('Dimensionar uniformemente', true), // index 3 on Motion is Uniform Scale!
        ],
        { numItems: 4 },
      ),
    };

    const transformComps = {
      displayName: 'Transforma\u00e7\u00e3o',
      matchName: 'AE.ADBE Geometry2',
      properties: Object.assign(
        [
          createFakeProp('Anchor Point', [0.5, 0.5]),
          createFakeProp('Position', [0.5, 0.5]),
          createFakeProp('Dimensionar uniformemente', true), // index 2 on Geometry2
          scaleProp, // index 3 on Geometry2
          createFakeProp('Dimensionar largura', 100), // index 4 on Geometry2
        ],
        { numItems: 5 },
      ),
    };

    const makeTransformComp = () => ({
      displayName: 'Transforma\u00e7\u00e3o',
      matchName: 'AE.ADBE Geometry2',
      properties: Object.assign(
        [
          createFakeProp('Anchor Point', [0.5, 0.5]),
          createFakeProp('Position', [0.5, 0.5]),
          createFakeProp('Dimensionar uniformemente', true),
          createFakeProp('Scale Height', 100),
          createFakeProp('Dimensionar largura', 100),
        ],
        { numItems: 5 },
      ),
    });

    const clipComps: any = Object.assign([motionComps, transformComps], { numItems: 2 });
    const clip: any = {
      nodeId: 'clip-rm-1',
      name: 'Clip.mp4',
      start: { ticks: '0', seconds: 0 },
      end: { ticks: String(3 * TICKS), seconds: 3 },
      inPoint: { ticks: '0', seconds: 0 },
      outPoint: { ticks: String(3 * TICKS), seconds: 3 },
      components: clipComps,
    };

    const qeClip = {
      type: 'Clip',
      name: 'Clip.mp4',
      start: clip.start,
      addVideoEffect: (fx: any) => {
        clipComps.push(fx.makeComponent());
        clipComps.numItems = clipComps.length;
      },
    };

    const seq = {
      getSettings: () => ({ videoFrameRate: { ticks: String(TPF_30) } }),
      getSelection: () => [clip],
      videoTracks: Object.assign([{ clips: Object.assign([clip], { numItems: 1 }) }], { numTracks: 1 }),
      audioTracks: Object.assign([], { numTracks: 0 }),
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
          getVideoEffectList: (useMatch?: boolean) =>
            useMatch ? ['AE.ADBE Geometry2'] : ['Transforma\u00e7\u00e3o'],
          getVideoEffectByName: (n: string, useMatch?: boolean) =>
            (useMatch && n === 'AE.ADBE Geometry2') || n === 'Transforma\u00e7\u00e3o'
              ? {
                  name: 'Transforma\u00e7\u00e3o',
                  matchName: 'AE.ADBE Geometry2',
                  makeComponent: makeTransformComp,
                }
              : { name: '' },
          getActiveSequence: () => ({
            getVideoTrackAt: () => ({ numItems: 1, getItemAt: () => qeClip }),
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

    // 1. Validation: empty or missing ticks throws descriptive error without removing keys
    const emptyErr = JSON.parse(
      albert.removeClipEffectKeyframe(
        JSON.stringify({ clipNodeId: 'clip-rm-1', componentIndex: 1, paramIndex: 3, ticks: '  ' }),
      ),
    ).error;
    expect(emptyErr).toBeTruthy();

    const notFoundErr = JSON.parse(
      albert.removeClipEffectKeyframe(
        JSON.stringify({
          clipNodeId: 'clip-rm-1',
          componentIndex: 1,
          paramIndex: 3,
          ticks: String(999 * TPF_30),
        }),
      ),
    ).error;
    expect(notFoundErr).toContain('Keyframe n\u00e3o encontrado');
    expect(scaleProp._keys.size).toBe(5);

    // 2. Single key removal without range args (removes k1 only)
    const singleRm = JSON.parse(
      albert.removeClipEffectKeyframe(
        JSON.stringify({ clipNodeId: 'clip-rm-1', componentIndex: 1, paramIndex: 3, ticks: k1 }),
      ),
    ).result;
    expect(singleRm).toEqual({ ok: true, removedCount: 1, remainingKeys: 4 });
    expect(scaleProp._keys.has(k1)).toBe(false);
    expect(scaleProp._keys.has(k2)).toBe(true);

    // 3. Remove anchor k0 AND clear interior keys strictly inside (k0..k3) -> removes k0 and k2, preserves k3 and k4!
    const rangeRm = JSON.parse(
      albert.removeClipEffectKeyframe(
        JSON.stringify({
          clipNodeId: 'clip-rm-1',
          componentIndex: 1,
          paramIndex: 3,
          ticks: k0,
          clearRangeStartTicks: k0,
          clearRangeEndTicks: k3,
        }),
      ),
    ).result;
    expect(rangeRm).toEqual({ ok: true, removedCount: 2, remainingKeys: 2 });
    expect([...scaleProp._keys.keys()]).toEqual([k3, k4]);

    // 4. Preset apply with PT-BR 'Dimensionar uniformemente' on Transform AND fallback index 3 on AE.ADBE Motion
    //    Also verify boolean at paramIndex 2 on AE.ADBE Motion does NOT trigger Uniform Scale skip!
    const presetRes = JSON.parse(
      albert.applyEffectStackPreset(
        JSON.stringify({
          components: [
            {
              displayName: 'Transforma\u00e7\u00e3o',
              matchName: 'AE.ADBE Geometry2',
              mediaType: 'video',
              params: [
                { paramIndex: 2, displayName: 'Dimensionar uniformemente', kind: 'boolean', value: true },
                { paramIndex: 3, displayName: 'Scale Height', kind: 'number', value: 145 },
                { paramIndex: 4, displayName: 'Dimensionar largura', kind: 'number', value: 40 },
              ],
            },
            {
              displayName: 'Motion',
              matchName: 'AE.ADBE Motion',
              mediaType: 'video',
              params: [
                { paramIndex: 1, displayName: 'Scale', kind: 'number', value: 130 },
                { paramIndex: 2, displayName: 'Dimensionar largura', kind: 'number', value: 55 },
                { paramIndex: 3, displayName: 'Param 4', kind: 'boolean', value: true },
              ],
            },
          ],
        }),
      ),
    ).result;
    expect(presetRes.appliedComponents).toBe(2);
    const addedTransform = clipComps[2];
    expect(addedTransform.properties[3].getValue()).toBe(145);
    expect(addedTransform.properties[4].getValue()).toBe(100); // Skipped 'Dimensionar largura' on Transform!
    expect(motionComps.properties[1].getValue()).toBe(130);
    expect(motionComps.properties[2].getValue()).toBe(100); // Skipped 'Dimensionar largura' via Motion idx=3 boolean!

    // Now ensure paramIndex 2 boolean on Motion does NOT act as Uniform Scale when paramIndex 3 is false
    const motionFalseRes = JSON.parse(
      albert.applyEffectStackPreset(
        JSON.stringify({
          components: [
            {
              displayName: 'Motion',
              matchName: 'AE.ADBE Motion',
              mediaType: 'video',
              params: [
                { paramIndex: 2, displayName: 'Param 3', kind: 'boolean', value: true },
                { paramIndex: 2, displayName: 'Dimensionar largura', kind: 'number', value: 65 },
                { paramIndex: 3, displayName: 'Dimensionar uniformemente', kind: 'boolean', value: false },
              ],
            },
          ],
        }),
      ),
    ).result;
    expect(motionFalseRes.appliedComponents).toBe(1);
    expect(motionComps.properties[2].getValue()).toBe(65);
  });

  it('resolves QE transitions and effects using category-prefixed list names with backslash or forward slash', () => {
    const jsxCode = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', 'dist', 'jsx', 'albert-ppro.jsx'),
      'utf8',
    );
    const TICKS = 254016000000;
    const clipComps = Object.assign(
      [
        {
          displayName: 'Motion',
          matchName: 'AE.ADBE Motion',
          properties: Object.assign([createFakeProp('Scale', 100)], { numItems: 1 }),
        },
      ],
      { numItems: 1 },
    );
    const clip = {
      nodeId: 'clip-leaf-1',
      name: 'Leaf.mp4',
      start: { ticks: '0', seconds: 0 },
      end: { ticks: String(4 * TICKS), seconds: 4 },
      inPoint: { ticks: '0', seconds: 0 },
      outPoint: { ticks: String(4 * TICKS), seconds: 4 },
      components: clipComps,
    };

    const appliedTransitions: string[] = [];
    const appliedEffects: string[] = [];
    const qeTransitions: Array<{ name: string; start: { ticks: string; seconds: number } }> = [];

    const qeClip = {
      type: 'Clip',
      name: 'Leaf.mp4',
      start: clip.start,
      addTransition: (fx: { name: string }) => {
        appliedTransitions.push(fx.name);
        qeTransitions.push({ name: fx.name, start: clip.start });
        return true;
      },
      addVideoEffect: (fx: { name: string; makeComponent: () => unknown }) => {
        appliedEffects.push(fx.name);
        clipComps.push(fx.makeComponent() as (typeof clipComps)[0]);
        clipComps.numItems = clipComps.length;
      },
    };

    const seq = {
      getSettings: () => ({ videoFrameRate: { ticks: String(Math.round(TICKS / 30)) } }),
      getSelection: () => [clip],
      videoTracks: Object.assign([{ clips: Object.assign([clip], { numItems: 1 }) }], { numTracks: 1 }),
      audioTracks: Object.assign([], { numTracks: 0 }),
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
          getVideoTransitionList: (useMatch?: boolean) =>
            useMatch ? [] : ['Film Impact\\Push', 'Film Impact/Cross Dissolve', 'TrailingSlash/'],
          getVideoTransitionByName: (name: string, useMatch?: boolean) => {
            if (useMatch) return { name: '' };
            if (name === 'Film Impact\\Push') return { name: 'Film Impact\\Push' };
            if (name === 'Film Impact/Cross Dissolve') return { name: 'Film Impact/Cross Dissolve' };
            return { name: '' };
          },
          getVideoEffectList: (useMatch?: boolean) =>
            useMatch ? [] : ['Stylize\\S_Glow', 'Blur/Sub\\Gaussian Blur', 'Cat\\Sub/Mixed Slash'],
          getVideoEffectByName: (name: string, useMatch?: boolean) => {
            if (useMatch) return { name: '' };
            if (
              name === 'Stylize\\S_Glow' ||
              name === 'Blur/Sub\\Gaussian Blur' ||
              name === 'Cat\\Sub/Mixed Slash'
            ) {
              const leafName = name.slice(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1);
              return {
                name,
                makeComponent: () => ({
                  displayName: leafName,
                  matchName: 'AE.' + leafName,
                  properties: Object.assign([], { numItems: 0 }),
                }),
              };
            }
            return { name: '' };
          },
          getActiveSequence: () => ({
            getVideoTrackAt: () => ({
              numItems: 1,
              getItemAt: () => qeClip,
              get numTransitions() {
                return qeTransitions.length;
              },
              getTransitionAt: (idx: number) => qeTransitions[idx] ?? null,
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

    // Backslash category prefix ("Film Impact\\Push")
    const pushRes = JSON.parse(
      albert.applyInstalledEffect(
        JSON.stringify({
          effectName: 'Push',
          effectKind: 'videoTransition',
          transitionEdge: 'start',
        }),
      ),
    ).result;
    expect(pushRes.appliedCount).toBe(1);

    // Forward slash category prefix ("Film Impact/Cross Dissolve")
    const dissolveRes = JSON.parse(
      albert.applyInstalledEffect(
        JSON.stringify({
          effectName: 'Cross Dissolve',
          effectKind: 'videoTransition',
          transitionEdge: 'end',
        }),
      ),
    ).result;
    expect(dissolveRes.appliedCount).toBe(1);
    expect(appliedTransitions).toEqual(['Film Impact\\Push', 'Film Impact/Cross Dissolve']);

    // Effects with backslash, forward slash, and mixed slash prefixes
    const fxRes = JSON.parse(
      albert.applyMultipleInstalledEffects(
        JSON.stringify({
          effects: [
            { effectName: 'S_Glow', effectKind: 'videoEffect' },
            { effectName: 'Gaussian Blur', effectKind: 'videoEffect' },
            { effectName: 'Mixed Slash', effectKind: 'videoEffect' },
          ],
        }),
      ),
    ).result;
    expect(fxRes.appliedEffects).toBe(3);
    expect(appliedEffects).toEqual([
      'Stylize\\S_Glow',
      'Blur/Sub\\Gaussian Blur',
      'Cat\\Sub/Mixed Slash',
    ]);

    // Trailing slash entry ('TrailingSlash/') has empty leaf and must NOT match 'TrailingSlash'
    const missingTrailing = JSON.parse(
      albert.applyInstalledEffect(
        JSON.stringify({
          effectName: 'TrailingSlash',
          effectKind: 'videoTransition',
          transitionEdge: 'start',
        }),
      ),
    );
    expect(missingTrailing.error).toContain('não encontrado');
  });

  it('evaluates animated Scale/Position/Hold/Boolean at playhead in getClipEffectsState, stamps evaluated values on toggleKeyframeAtPlayhead, removes phantom Premiere srcIn keys on Stopwatch ON, and handles 29.97fps trimmed 1x time mapping', () => {
    const jsxCode = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', 'dist', 'jsx', 'albert-ppro.jsx'),
      'utf8',
    );
    const TICKS = 254016000000;
    const TPF_2997 = Math.round((TICKS * 1001) / 30000); // 8475667200

    function createPremiereStaticGetValueProp(
      name: string,
      staticVal: unknown,
      srcInTicksProvider: () => number,
    ) {
      let current = staticVal;
      let tv = false;
      const keys = new Map<string, { value: unknown; interp: number }>();
      return {
        displayName: name,
        // Real Premiere bug: getValue() on a time-varying prop returns static default (e.g., 100), ignoring playhead!
        getValue: () => current,
        setValue: (v: unknown) => {
          current = v;
        },
        isTimeVarying: () => tv,
        setTimeVarying: (b: boolean) => {
          tv = b;
          if (b && keys.size === 0) {
            keys.set(String(srcInTicksProvider()), { value: current, interp: 0 });
          }
        },
        areKeyframesSupported: () => true,
        addKey: (t: { ticks: string }) => {
          if (!keys.has(t.ticks)) {
            keys.set(t.ticks, { value: current, interp: 0 });
          }
        },
        removeKey: (t: { ticks: string }) => {
          keys.delete(t.ticks);
        },
        setValueAtKey: (t: { ticks: string }, v: unknown) => {
          const entry = keys.get(t.ticks) ?? { value: v, interp: 0 };
          entry.value = v;
          keys.set(t.ticks, entry);
        },
        getValueAtKey: (t: { ticks: string }) => keys.get(t.ticks)?.value ?? current,
        setInterpolationTypeAtKey: (t: { ticks: string }, mode: number) => {
          const entry = keys.get(t.ticks);
          if (entry) entry.interp = mode;
        },
        getInterpolationTypeAtKey: (t: { ticks: string }) => keys.get(t.ticks)?.interp ?? 0,
        getKeys: () => [...keys.keys()].map((ticks) => ({ ticks })),
        _keys: keys,
      };
    }

    // Trimmed 1x 29.97fps clip: seq [10s .. 10s + 60*TPF], src [20s .. 20s + 60*TPF]
    const seqStart = 10 * TICKS;
    const srcIn = 20 * TICKS;
    const span = 60 * TPF_2997;

    const scaleProp = createPremiereStaticGetValueProp('Scale Height', 100, () => srcIn);
    scaleProp.setTimeVarying(true);
    scaleProp._keys.clear();
    scaleProp._keys.set(String(srcIn + 10 * TPF_2997), { value: 100, interp: 0 });
    scaleProp._keys.set(String(srcIn + 30 * TPF_2997), { value: 170, interp: 0 });

    const posProp = createPremiereStaticGetValueProp('Position', [0.5, 0.5], () => srcIn);
    posProp.setTimeVarying(true);
    posProp._keys.clear();
    posProp._keys.set(String(srcIn + 10 * TPF_2997), { value: [0.2, 0.4], interp: 0 });
    posProp._keys.set(String(srcIn + 30 * TPF_2997), { value: [0.8, 0.6], interp: 0 });

    const holdProp = createPremiereStaticGetValueProp('HoldParam', 10, () => srcIn);
    holdProp.setTimeVarying(true);
    holdProp._keys.clear();
    holdProp._keys.set(String(srcIn + 10 * TPF_2997), { value: 25, interp: 4 });
    holdProp._keys.set(String(srcIn + 30 * TPF_2997), { value: 99, interp: 0 });

    const boolProp = createPremiereStaticGetValueProp('ToggleParam', false, () => srcIn);
    boolProp.setTimeVarying(true);
    boolProp._keys.clear();
    boolProp._keys.set(String(srcIn + 10 * TPF_2997), { value: true, interp: 0 });
    boolProp._keys.set(String(srcIn + 30 * TPF_2997), { value: false, interp: 0 });

    // Non-animated Rotation at 42 deg to test clean Stopwatch ON at mid-clip
    const rotProp = createPremiereStaticGetValueProp('Rotation', 42, () => srcIn);
    // Opacity at 85 to test toggleKeyframeAtPlayhead turning Stopwatch ON cleanly
    const opProp = createPremiereStaticGetValueProp('Opacity', 85, () => srcIn);

    const clip = {
      nodeId: 'clip-eval-1',
      name: 'Trimmed2997.mp4',
      start: { ticks: String(seqStart), seconds: seqStart / TICKS },
      end: { ticks: String(seqStart + span), seconds: (seqStart + span) / TICKS },
      inPoint: { ticks: String(srcIn), seconds: srcIn / TICKS },
      outPoint: { ticks: String(srcIn + span), seconds: (srcIn + span) / TICKS },
      components: Object.assign(
        [
          {
            displayName: 'Transform',
            matchName: 'AE.ADBE Geometry2',
            properties: Object.assign(
              [scaleProp, posProp, holdProp, boolProp, rotProp, opProp],
              { numItems: 6 },
            ),
          },
        ],
        { numItems: 1 },
      ),
    };

    // Playhead at frame 20 into clip -> exact midpoint between frame 10 and frame 30
    let playerTicks = seqStart + 20 * TPF_2997;

    const seq = {
      frameSizeHorizontal: 1920,
      frameSizeVertical: 1080,
      getSettings: () => ({ videoFrameRate: { ticks: String(TPF_2997) } }),
      getPlayerPosition: () => ({ ticks: String(playerTicks), seconds: playerTicks / TICKS }),
      getSelection: () => [clip],
      videoTracks: Object.assign([{ clips: Object.assign([clip], { numItems: 1 }) }], { numTracks: 1 }),
      audioTracks: Object.assign([], { numTracks: 0 }),
    };

    const sandbox: Record<string, unknown> = {
      $: {},
      Time: class {
        ticks = '0';
        seconds = 0;
      },
      app: { enableQE: () => {}, project: { activeSequence: seq } },
      qe: { project: { getActiveSequence: () => null } },
      ExternalObject: class {},
      CSXSEvent: class {
        dispatch() {}
      },
    };

    vm.runInNewContext(jsxCode, sandbox);
    const albert = (sandbox.$ as { albert: Record<string, (arg?: string) => string> }).albert;

    // 1. Midpoint read (frame 20): Scale=135 (NOT static 100!), Position=[0.5, 0.5], Hold=25, Boolean=true, ticksPerFrame returned
    const midState = JSON.parse(albert.getClipEffectsState()).result;
    expect(midState.ticksPerFrame).toBe(TPF_2997);
    expect(midState.components[0].properties[0].value).toBeCloseTo(135, 4);
    expect(midState.components[0].properties[1].value[0]).toBeCloseTo(0.5, 4);
    expect(midState.components[0].properties[1].value[1]).toBeCloseTo(0.5, 4);
    expect(midState.components[0].properties[2].value).toBe(25);
    expect(midState.components[0].properties[3].value).toBe(true);

    // 2. Clamp before first key (frame 0 -> 100) and after last key (frame 50 -> 170)
    playerTicks = seqStart;
    const beforeState = JSON.parse(albert.getClipEffectsState()).result;
    expect(beforeState.components[0].properties[0].value).toBe(100);
    playerTicks = seqStart + 50 * TPF_2997;
    const afterState = JSON.parse(albert.getClipEffectsState()).result;
    expect(afterState.components[0].properties[0].value).toBe(170);

    // 3. toggleKeyframeAtPlayhead while alreadyTV=true stamps evaluated 135 (NOT static 100!) at frame 20
    playerTicks = seqStart + 20 * TPF_2997;
    JSON.parse(
      albert.setClipEffectParam(
        JSON.stringify({
          clipNodeId: 'clip-eval-1',
          componentIndex: 0,
          paramIndex: 0,
          kind: 'number',
          toggleKeyframeAtPlayhead: true,
        }),
      ),
    );
    const stampedTicks = String(srcIn + 20 * TPF_2997);
    expect(scaleProp._keys.get(stampedTicks)?.value).toBeCloseTo(135, 4);

    // 4. Turning Stopwatch ON via setTimeVarying=true or toggleKeyframeAtPlayhead removes Premiere's phantom srcIn key and keeps ONLY 1 key at playhead
    JSON.parse(
      albert.setClipEffectParam(
        JSON.stringify({
          clipNodeId: 'clip-eval-1',
          componentIndex: 0,
          paramIndex: 4,
          kind: 'number',
          setTimeVarying: true,
        }),
      ),
    );
    expect(rotProp.isTimeVarying()).toBe(true);
    expect([...rotProp._keys.keys()]).toEqual([stampedTicks]);
    expect(rotProp._keys.get(stampedTicks)?.value).toBe(42);
    expect(rotProp._keys.has(String(srcIn))).toBe(false);

    JSON.parse(
      albert.setClipEffectParam(
        JSON.stringify({
          clipNodeId: 'clip-eval-1',
          componentIndex: 0,
          paramIndex: 5,
          kind: 'number',
          toggleKeyframeAtPlayhead: true,
        }),
      ),
    );
    expect(opProp.isTimeVarying()).toBe(true);
    expect([...opProp._keys.keys()]).toEqual([stampedTicks]);
    expect(opProp._keys.get(stampedTicks)?.value).toBe(85);

    // 5. Turning Stopwatch OFF preserves evaluated value at playhead (135, not static 100)
    JSON.parse(
      albert.setClipEffectParam(
        JSON.stringify({
          clipNodeId: 'clip-eval-1',
          componentIndex: 0,
          paramIndex: 0,
          kind: 'number',
          setTimeVarying: false,
        }),
      ),
    );
    expect(scaleProp.isTimeVarying()).toBe(false);
    expect(scaleProp.getValue()).toBeCloseTo(135, 4);

    // 6. Setting setTimeVarying=false together with explicit reset value applies the explicit value (NOT stale evaluated value!)
    rotProp.addKey({ ticks: String(srcIn + 10 * TPF_2997) });
    rotProp.setValueAtKey({ ticks: String(srcIn + 10 * TPF_2997) }, 75);
    JSON.parse(
      albert.setClipEffectParam(
        JSON.stringify({
          clipNodeId: 'clip-eval-1',
          componentIndex: 0,
          paramIndex: 4,
          kind: 'number',
          setTimeVarying: false,
          value: 0,
        }),
      ),
    );
    expect(rotProp.isTimeVarying()).toBe(false);
    expect(rotProp._keys.size).toBe(0);
    expect(rotProp.getValue()).toBe(0);

    // 7. Batch removeClipEffectKeyframe via ticksList removes multiple keys and disables timeVarying when empty
    const kPosKeys = [...posProp._keys.keys()];
    expect(kPosKeys).toHaveLength(2);
    const batchRm = JSON.parse(
      albert.removeClipEffectKeyframe(
        JSON.stringify({
          clipNodeId: 'clip-eval-1',
          componentIndex: 0,
          paramIndex: 1,
          ticksList: kPosKeys,
        }),
      ),
    ).result;
    expect(batchRm).toEqual({ ok: true, removedCount: 2, remainingKeys: 0 });
    expect(posProp._keys.size).toBe(0);
    expect(posProp.isTimeVarying()).toBe(false);

    // 8. resetClipEffectComponent clears keyframes and restores requested params atomically
    opProp.setTimeVarying(true);
    opProp.setValueAtKey({ ticks: stampedTicks }, 30);
    holdProp.setValue(44);
    const resetCompRes = JSON.parse(
      albert.resetClipEffectComponent(
        JSON.stringify({
          clipNodeId: 'clip-eval-1',
          componentIndex: 0,
          params: [
            { paramIndex: 5, kind: 'number', value: 100 },
            { paramIndex: 2, kind: 'number', value: 0 },
          ],
        }),
      ),
    ).result;
    expect(resetCompRes).toEqual({ ok: true, resetCount: 2 });
    expect(opProp.isTimeVarying()).toBe(false);
    expect(opProp._keys.size).toBe(0);
    expect(opProp.getValue()).toBe(100);
    expect(holdProp.getValue()).toBe(0);
  });

  it('filters non-effects catalog items, supports playhead-targeted fallback + payload files, channel-matched audio variants, blend guard, and adaptive curves', () => {
    const jsxCode = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', 'dist', 'jsx', 'albert-ppro.jsx'),
      'utf8',
    );
    const TICKS = 254016000000;
    const fxAdded: string[] = [];

    const blendReal = createFakeProp('Blend Mode', 0);
    const blendBogus = createFakeProp('Opacity', 100);
    const rotProp = createFakeProp('Rotation', 0);
    const rotTemplate = {
      name: 'Transform',
      makeComponent: () => ({
        displayName: 'Transform',
        matchName: 'AE.ADBE Geometry2',
        properties: Object.assign([rotProp], { numItems: 1 }),
      }),
    };
    const compStereoTemplate = {
      name: 'Compressor',
      makeComponent: () => ({
        displayName: 'Compressor',
        matchName: 'AE.ADBE Comp',
        properties: Object.assign([createFakeProp('Ratio', 1)], { numItems: 1 }),
      }),
    };

    const withNum = <T,>(arr: T[]): T[] & { numItems: number } =>
      Object.defineProperty(arr, 'numItems', {
        get: () => arr.length,
        enumerable: true,
        configurable: true,
      }) as T[] & { numItems: number };

    const videoClip: any = {
      nodeId: 'ph-v1',
      name: 'Playhead.mp4',
      start: { ticks: '0', seconds: 0 },
      end: { ticks: String(10 * TICKS), seconds: 10 },
      inPoint: { ticks: '0', seconds: 0 },
      outPoint: { ticks: String(10 * TICKS), seconds: 10 },
      duration: { ticks: String(10 * TICKS), seconds: 10 },
      isSelected: () => false,
      components: withNum([
        {
          displayName: 'Opacity',
          matchName: 'AE.ADBE Opacity',
          properties: Object.assign([blendBogus, blendReal], { numItems: 2 }),
        },
      ]),
    };

    const audioClip: any = {
      nodeId: 'ph-a1',
      name: 'Dialog.wav',
      start: { ticks: '0', seconds: 0 },
      end: { ticks: String(10 * TICKS), seconds: 10 },
      inPoint: { ticks: '0', seconds: 0 },
      outPoint: { ticks: String(10 * TICKS), seconds: 10 },
      duration: { ticks: String(10 * TICKS), seconds: 10 },
      isSelected: () => false,
      projectItem: {
        getAudioChannelMapping: () => ({ audioChannelsType: 1 }), // stereo (2 ch)
      },
      components: withNum<any>([]),
    };

    function makeQeItem(domClip: any) {
      return {
        nodeId: domClip.nodeId,
        start: domClip.start,
        end: domClip.end,
        addVideoEffect: (fx: any) => {
          fxAdded.push(fx.name);
          domClip.components.push(fx.makeComponent());
          return true;
        },
        addAudioEffect: (fx: any) => {
          fxAdded.push(fx.name);
          domClip.components.push(fx.makeComponent());
          return true;
        },
      };
    }

    let vTargeted = false;
    const qeVItem = makeQeItem(videoClip);
    const qeAItem = makeQeItem(audioClip);

    const sandbox: Record<string, unknown> = {
      $: {},
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      File: function (p: string) {
        return {
          exists: fs.existsSync(p),
          encoding: 'UTF-8',
          open: () => true,
          read: () => fs.readFileSync(p, 'utf8'),
          close: () => true,
          remove: () => {
            if (fs.existsSync(p)) fs.unlinkSync(p);
            return true;
          },
        };
      },
      app: {
        enableQE: () => {},
        project: {
          activeSequence: {
            sequenceID: 'seq-concierge',
            getPlayerPosition: () => ({ ticks: String(2 * TICKS), seconds: 2 }),
            getSettings: () => ({ videoFrameRate: { seconds: 1 / 30 }, videoDisplayFormat: 100 }),
            getSelection: () => [],
            videoTracks: Object.assign(
              [
                {
                  isTargeted: () => vTargeted,
                  clips: Object.assign([videoClip], { numItems: 1 }),
                },
              ],
              { numItems: 1 },
            ),
            audioTracks: Object.assign(
              [
                {
                  isTargeted: () => true,
                  clips: Object.assign([audioClip], { numItems: 1 }),
                },
              ],
              { numItems: 1 },
            ),
          },
        },
      },
      qe: {
        project: {
          getVideoEffectList: () => ['Motion', 'Mask', 'Transform', 'LUMETRI SCOPE'],
          getAudioEffectList: () => ['Volume', 'Compressor'],
          getVideoTransitionList: () => [],
          getAudioTransitionList: () => [],
          getVideoEffectByName: (name: string) => (name === 'Transform' ? rotTemplate : null),
          getAudioEffectByName: (name: string) =>
            name === 'Compressor' ? compStereoTemplate : null,
          getActiveSequence: () => ({
            getVideoTrackAt: () => ({
              numItems: 1,
              getItemAt: () => qeVItem,
            }),
            getAudioTrackAt: () => ({
              numItems: 1,
              getItemAt: () => qeAItem,
            }),
          }),
        },
      },
    };

    vm.runInNewContext(jsxCode, sandbox);
    const albert = (sandbox.$ as { albert: Record<string, (arg?: string) => string> }).albert;

    // 1. Catalog excludes non-effects ('Motion', 'Mask', 'LUMETRI SCOPE', 'Volume')
    const catalog = JSON.parse(albert.getInstalledEffects()).result;
    expect(catalog.videoEffects).toEqual(['Transform']);
    expect(catalog.audioEffects).toEqual(['Compressor']);

    // 2. Without targeted video track, playhead fallback raises NO_TARGETED
    const noTargetErr = JSON.parse(
      albert.applyInstalledEffect(
        JSON.stringify({
          effectName: 'Transform',
          effectKind: 'videoEffect',
          usePlayheadFallback: true,
        }),
      ),
    );
    expect(noTargetErr.error).toContain('NO_TARGETED:');

    // 3. Enable V1 targeted track -> targets clip under playhead cleanly + Blend Mode guard + adaptive curve + audio variant picking via payload file
    vTargeted = true;
    const tmpPayload = path.join(os.tmpdir(), `albert-test-payload-${Date.now()}.json`);
    fs.writeFileSync(
      tmpPayload,
      JSON.stringify({
        action: 'applyEffectStackPreset',
        opts: {
          usePlayheadFallback: true,
          exactCurve: false,
          components: [
            {
              displayName: 'Opacity',
              matchName: 'AE.ADBE Opacity',
              mediaType: 'video',
              params: [
                // paramIndex 0 points to 'Opacity', but name says 'Blend Mode' -> guard skips corrupting Opacity!
                { paramIndex: 0, displayName: 'Blend Mode', kind: 'number', value: 19 },
                { paramIndex: 1, displayName: 'Blend Mode', kind: 'number', value: 12 },
              ],
            },
            {
              displayName: 'Transform',
              matchName: 'AE.ADBE Geometry2',
              mediaType: 'video',
              anchorType: 0,
              params: [
                {
                  paramIndex: 0,
                  displayName: 'Rotation',
                  kind: 'number',
                  isTimeVarying: true,
                  value: 0,
                  keyframes: [
                    { offsetRatio: 0, relSeconds: 0, value: 0, interp: 5, outInfluence: 0.75 },
                    { offsetRatio: 0.5, relSeconds: 5, value: 90, interp: 5, inInfluence: 0.75 },
                  ],
                },
              ],
            },
            {
              displayName: 'Compressor',
              matchName: 'AE.ADBE Comp',
              mediaType: 'audio',
              channelCount: 1,
              params: [{ paramIndex: 0, displayName: 'Ratio', kind: 'number', value: 2 }],
            },
            {
              displayName: 'Compressor',
              matchName: 'AE.ADBE Comp',
              mediaType: 'audio',
              channelCount: 2,
              params: [{ paramIndex: 0, displayName: 'Ratio', kind: 'number', value: 4 }],
            },
            {
              displayName: 'Compressor',
              matchName: 'AE.ADBE Comp',
              mediaType: 'audio',
              channelCount: 6,
              params: [{ paramIndex: 0, displayName: 'Ratio', kind: 'number', value: 8 }],
            },
          ],
        },
      }),
      'utf8',
    );

    const payloadRes = JSON.parse(albert.applyEffectPayloadFile(JSON.stringify({ filePath: tmpPayload }))).result;
    expect(fs.existsSync(tmpPayload)).toBe(false); // File deleted by host!
    expect(payloadRes.appliedComponents).toBe(3); // Opacity + Transform + ONE matching stereo Compressor
    expect(blendBogus.getValue()).toBe(100); // Guard prevented index-0 Opacity from being overwritten by Blend Mode!
    expect(blendReal.getValue()).toBe(12);
    // Adaptive curve: fewer sparse keys than full 150-frame bake while capturing curve
    expect(rotProp.getKeys().length).toBeGreaterThan(2);
    expect(rotProp.getKeys().length).toBeLessThan(80);
    // Only stereo Compressor (Ratio = 4) applied onto stereo audio clip
    expect(audioClip.components).toHaveLength(1);
    expect(audioClip.components[0].properties[0].getValue()).toBe(4);
  });

  it('detects playhead clips on targeted Premiere TrackCollection using numTracks when numItems is undefined (A-01)', () => {
    const jsxCode = fs.readFileSync(path.resolve('dist/jsx/albert-ppro.jsx'), 'utf8');
    const TICKS = 254016000000;
    const videoClip: Record<string, unknown> = {
      nodeId: 'v-numtracks-1',
      name: 'Shot 1.mp4',
      start: { ticks: '0', seconds: 0 },
      end: { ticks: String(5 * TICKS), seconds: 5 },
      inPoint: { ticks: '0', seconds: 0 },
      outPoint: { ticks: String(5 * TICKS), seconds: 5 },
      components: Object.assign([], { numItems: 0 }),
    };
    const blurTemplate = { matchName: 'AE.ADBE Gaussian Blur 2', name: 'Gaussian Blur' };
    const qeItem = {
      start: { ticks: '0', seconds: 0 },
      numComponents: 0,
      getComponentAt: () => null,
      addVideoEffect: () => {
        const comp = {
          displayName: 'Gaussian Blur',
          matchName: 'AE.ADBE Gaussian Blur 2',
          properties: Object.assign([], { numItems: 0 }),
        };
        const comps = videoClip.components as any[];
        comps.push(comp);
        (comps as unknown as { numItems: number }).numItems = comps.length;
      },
    };

    // Real Premiere TrackCollection exposes .numTracks (NOT .numItems)
    const videoTracks: Record<string | number, unknown> & { numTracks: number } = {
      numTracks: 1,
      0: {
        isTargeted: () => true,
        clips: Object.assign([videoClip], { numItems: 1 }),
      },
    };
    const audioTracks: Record<string | number, unknown> & { numTracks: number } = {
      numTracks: 0,
    };

    const sandbox: Record<string, unknown> = {
      $: {},
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      app: {
        enableQE: () => {},
        project: {
          activeSequence: {
            sequenceID: 'seq-numtracks',
            getPlayerPosition: () => ({ ticks: String(2 * TICKS), seconds: 2 }),
            getSettings: () => ({ videoFrameRate: { seconds: 1 / 30 }, videoDisplayFormat: 100 }),
            getSelection: () => [],
            videoTracks,
            audioTracks,
          },
        },
      },
      qe: {
        project: {
          getVideoEffectList: () => ['Gaussian Blur'],
          getAudioEffectList: () => [],
          getVideoTransitionList: () => [],
          getAudioTransitionList: () => [],
          getVideoEffectByName: (name: string) => (name === 'Gaussian Blur' ? blurTemplate : null),
          getActiveSequence: () => ({
            getVideoTrackAt: () => ({ numItems: 1, getItemAt: () => qeItem }),
          }),
        },
      },
    };

    vm.runInNewContext(jsxCode, sandbox);
    const albert = (sandbox.$ as { albert: Record<string, (arg?: string) => string> }).albert;

    const targetState = JSON.parse(albert.getConciergeTargetState()).result;
    expect(targetState).toMatchObject({
      hasSequence: true,
      selectedCount: 0,
      playheadCount: 1,
      hasTargetedTrack: true,
      mode: 'playhead',
    });

    const appliedRes = JSON.parse(
      albert.applyInstalledEffect(
        JSON.stringify({
          effectName: 'Gaussian Blur',
          effectKind: 'videoEffect',
          usePlayheadFallback: true,
        }),
      ),
    );
    expect(appliedRes.error).toBeUndefined();
    expect(appliedRes.result.appliedCount).toBe(1);
  });

  it('preserves AE.ADBE Capsule without QE lookup, writes string/JSON params, protects Capsule on reorder/remove, and deduplicates pre-existing Transform in applyComponentsToHostClip', () => {
    const TICKS = 254016000000;
    const TPF_30 = Math.round(TICKS / 30);

    // 1) Direct applyComponentsToHostClip test (including domClip.getMGTComponent() fallback,
    //    Source Text opaque string before static numeric param + isTimeVarying:false reset,
    //    and 2nd Transform occurrence when 1 already exists)
    const randomizeProp = createFakeProp('Randomize', 0);
    const randomizeSetSpy = vi.spyOn(randomizeProp, 'setValue');
    const textJsonProp = createFakeProp('Source Text', '{"textEditValue":"Original"}');
    textJsonProp.setTimeVarying(true);
    textJsonProp.addKey({ ticks: '0' });
    const textSetSpy = vi.spyOn(textJsonProp, 'setValue');

    const capsuleComp = {
      displayName: 'Graphic Parameters',
      matchName: 'AE.ADBE Capsule',
      properties: Object.assign([randomizeProp, textJsonProp], { numItems: 2 }),
    };

    const existingScaleProp = createFakeProp('Scale Height', 100);
    const existingTransformComp = {
      displayName: 'Transform',
      matchName: 'AE.ADBE Geometry2',
      properties: Object.assign([existingScaleProp], { numItems: 1 }),
    };

    const nonCapsuleOpaqueProp = createFakeProp('Internal State', 'initial');
    const blurProp = createFakeProp('Blurriness', 0);
    const makeBlurComp = () => ({
      displayName: 'Gaussian Blur',
      matchName: 'AE.ADBE Gaussian Blur 2',
      properties: Object.assign([nonCapsuleOpaqueProp, blurProp], { numItems: 2 }),
    });

    const addedTransformProps: ReturnType<typeof createFakeProp>[] = [];
    const directClipComps: any = Object.assign(
      [
        {
          displayName: 'Motion',
          matchName: 'AE.ADBE Motion',
          properties: Object.assign([createFakeProp('Scale', 100)], { numItems: 1 }),
        },
        existingTransformComp,
      ],
      { numItems: 2 },
    );

    const directClip: any = {
      nodeId: 'clip-mgt-direct',
      name: 'Simple Shapes 1.mogrt',
      start: { ticks: '0', seconds: 0 },
      end: { ticks: String(2 * TICKS), seconds: 2 },
      inPoint: { ticks: '0', seconds: 0 },
      outPoint: { ticks: String(2 * TICKS), seconds: 2 },
      components: directClipComps,
      getMGTComponent: () => capsuleComp,
    };

    const qeGetVideoCalls: string[] = [];
    const qeAddVideoCalls: string[] = [];

    const directSeq = {
      frameSizeHorizontal: 1920,
      frameSizeVertical: 1080,
      getSettings: () => ({ videoFrameRate: { ticks: String(TPF_30) } }),
      videoTracks: Object.assign([{ clips: Object.assign([directClip], { numItems: 1 }) }], { numTracks: 1 }),
      audioTracks: Object.assign([], { numTracks: 0 }),
    };

    const directQeItem = {
      name: 'Simple Shapes 1.mogrt',
      start: directClip.start,
      addVideoEffect: (fx: any) => {
        qeAddVideoCalls.push(fx.name);
        directClipComps.push(fx.makeComponent());
        directClipComps.numItems = directClipComps.length;
      },
    };

    const directQeSeq = {
      getVideoTrackAt: () => ({ numItems: 1, getItemAt: () => directQeItem }),
      getAudioTrackAt: () => null,
    };

    const savedApp = (globalThis as Record<string, unknown>).app;
    const savedQe = (globalThis as Record<string, unknown>).qe;
    const savedTime = (globalThis as Record<string, unknown>).Time;
    try {
      (globalThis as Record<string, unknown>).Time = class {
        ticks = '0';
        seconds = 0;
      };
      (globalThis as Record<string, unknown>).app = {
        enableQE: () => {},
        project: { activeSequence: directSeq },
      };
      (globalThis as Record<string, unknown>).qe = {
        project: {
          getVideoEffectList: (useMatch?: boolean) =>
            useMatch ? ['AE.ADBE Geometry2', 'AE.ADBE Gaussian Blur 2'] : ['Transform', 'Gaussian Blur'],
          getVideoEffectByName: (name: string) => {
            qeGetVideoCalls.push(name);
            if (name === 'AE.ADBE Geometry2' || name === 'Transform') {
              return {
                name: 'Transform',
                matchName: 'AE.ADBE Geometry2',
                makeComponent: () => {
                  const p = createFakeProp('Scale Height', 100);
                  addedTransformProps.push(p);
                  return {
                    displayName: 'Transform',
                    matchName: 'AE.ADBE Geometry2',
                    properties: Object.assign([p], { numItems: 1 }),
                  };
                },
              };
            }
            if (name === 'AE.ADBE Gaussian Blur 2' || name === 'Gaussian Blur') {
              return {
                name: 'Gaussian Blur',
                matchName: 'AE.ADBE Gaussian Blur 2',
                makeComponent: makeBlurComp,
              };
            }
            return { name: '' };
          },
          getActiveSequence: () => directQeSeq,
        },
      };

      const directRes = applyComponentsToHostClip(
        directSeq,
        directQeSeq,
        directClip,
        'video',
        0,
        [
          {
            displayName: 'Graphic Parameters',
            matchName: 'AE.ADBE Capsule',
            mediaType: 'video',
            params: [
              {
                paramIndex: 1,
                displayName: 'Source Text',
                kind: 'opaque',
                isTimeVarying: false,
                value: '{"textEditValue":"Teste"}',
              },
              { paramIndex: 0, displayName: 'Randomize', kind: 'number', value: 77 },
            ],
          },
          {
            displayName: 'Transform',
            matchName: 'AE.ADBE Geometry2',
            mediaType: 'video',
            params: [{ paramIndex: 0, displayName: 'Scale Height', kind: 'number', value: 145 }],
          },
          {
            displayName: 'Transform',
            matchName: '',
            mediaType: 'video',
            params: [{ paramIndex: 0, displayName: 'Scale Height', kind: 'number', value: 210 }],
          },
          {
            displayName: 'Gaussian Blur',
            matchName: 'AE.ADBE Gaussian Blur 2',
            mediaType: 'video',
            params: [
              { paramIndex: 0, displayName: 'Internal State', kind: 'opaque', value: 'should-ignore' },
              { paramIndex: 1, displayName: 'Blurriness', kind: 'number', value: 12 },
            ],
          },
        ],
      );

      expect(directRes).toEqual({
        appliedComponents: 4,
        skippedComponents: [],
        updatedParams: 5,
        // only the two effects that were really added (Transform, Gaussian Blur) are reported, with their DOM index
        createdDomIndices: [2, 3],
      });
      expect(qeGetVideoCalls).not.toContain('AE.ADBE Capsule');
      expect(qeGetVideoCalls).not.toContain('Graphic Parameters');
      expect(qeAddVideoCalls).toEqual(['Transform', 'Gaussian Blur']);
      expect(directClipComps).toHaveLength(4); // Motion + reused Transform + 2nd Transform + added Gaussian Blur
      expect(randomizeProp.getValue()).toBe(77);
      expect(randomizeSetSpy).toHaveBeenLastCalledWith(77, true);
      expect(textJsonProp.isTimeVarying()).toBe(false);
      expect(textJsonProp.getKeys()).toEqual([]);
      expect(textSetSpy).toHaveBeenCalledWith('{"textEditValue":"Teste"}', true);
      expect(textJsonProp.getValue()).toBe('{"textEditValue":"Teste"}');
      expect(existingScaleProp.getValue()).toBe(145);
      expect(addedTransformProps).toHaveLength(1);
      expect(addedTransformProps[0].getValue()).toBe(210);
      expect(nonCapsuleOpaqueProp.getValue()).toBe('initial');
      expect(blurProp.getValue()).toBe(12);
    } finally {
      if (savedApp === undefined) delete (globalThis as Record<string, unknown>).app;
      else (globalThis as Record<string, unknown>).app = savedApp;
      if (savedQe === undefined) delete (globalThis as Record<string, unknown>).qe;
      else (globalThis as Record<string, unknown>).qe = savedQe;
      if (savedTime === undefined) delete (globalThis as Record<string, unknown>).Time;
      else (globalThis as Record<string, unknown>).Time = savedTime;
    }

    // 2) ES3 VM bundle test: Tray apply mode with AE.ADBE Capsule + pre-existing Transform, plus reorderClipEffects & removeClipEffect protection
    const jsxCode = fs.readFileSync(
      path.resolve(import.meta.dirname, '..', 'dist', 'jsx', 'albert-ppro.jsx'),
      'utf8',
    );

    const vmRandomize = createFakeProp('Randomize', 10);
    const vmTextProp = createFakeProp('Text', '{"textEditValue":"Old"}');
    const vmTextSpy = vi.spyOn(vmTextProp, 'setValue');
    const vmTransformScale = createFakeProp('Scale Height', 100);
    const vmGlowBrightness = createFakeProp('Brightness', 1.5);
    const vmBlurVal = createFakeProp('Blurriness', 25);

    const vmCapsuleComp = {
      displayName: 'Graphic Parameters',
      matchName: 'AE.ADBE Capsule',
      properties: Object.assign([vmRandomize, vmTextProp], { numItems: 2 }),
    };
    const vmTransformComp = {
      displayName: 'Transform',
      matchName: 'AE.ADBE Geometry2',
      properties: Object.assign([vmTransformScale], { numItems: 1 }),
    };
    const vmGlowComp = {
      displayName: 'S_Glow',
      matchName: 'AE.S_Glow',
      properties: Object.assign([vmGlowBrightness], { numItems: 1 }),
    };
    const vmBlurComp = {
      displayName: 'Gaussian Blur',
      matchName: 'AE.ADBE Gaussian Blur 2',
      properties: Object.assign([vmBlurVal], { numItems: 1 }),
    };

    const vmDomComps: any = Object.assign(
      [
        { displayName: 'Motion', matchName: 'AE.ADBE Motion', properties: Object.assign([], { numItems: 0 }) },
        { displayName: 'Opacity', matchName: 'AE.ADBE Opacity', properties: Object.assign([], { numItems: 0 }) },
        vmCapsuleComp,
        vmTransformComp,
        vmGlowComp,
        vmBlurComp,
      ],
      { numItems: 6 },
    );

    const vmQeComps: Array<{ name: string; matchName: string }> = [
      { name: 'Motion', matchName: 'AE.ADBE Motion' },
      { name: 'Opacity', matchName: 'AE.ADBE Opacity' },
      { name: 'Graphic Parameters', matchName: 'AE.ADBE Capsule' },
      { name: 'Transform', matchName: 'AE.ADBE Geometry2' },
      { name: 'S_Glow', matchName: 'AE.S_Glow' },
      { name: 'Gaussian Blur', matchName: 'AE.ADBE Gaussian Blur 2' },
    ];

    const vmClip: any = {
      nodeId: 'vm-mgt-1',
      name: 'Map - Random Rotating Stripes',
      mediaType: 'Video',
      start: { ticks: '0', seconds: 0 },
      end: { ticks: String(2 * TICKS), seconds: 2 },
      inPoint: { ticks: '0', seconds: 0 },
      outPoint: { ticks: String(2 * TICKS), seconds: 2 },
      components: vmDomComps,
    };

    const vmQeLookupNames: string[] = [];
    const vmQeAddedNames: string[] = [];

    const makeVmQeComp = (entry: { name: string; matchName: string }) => ({
      name: entry.name,
      matchName: entry.matchName,
      remove: () => {
        const qi = vmQeComps.indexOf(entry);
        if (qi >= 0) vmQeComps.splice(qi, 1);
        const di = vmDomComps.findIndex(
          (c: any) => c.matchName === entry.matchName && c.displayName === entry.name,
        );
        if (di >= 0) {
          vmDomComps.splice(di, 1);
          vmDomComps.numItems = vmDomComps.length;
        }
      },
    });

    const vmQeItem: any = {
      type: 'Clip',
      name: 'Map - Random Rotating Stripes',
      start: vmClip.start,
      get numComponents() {
        return vmQeComps.length;
      },
      getComponentAt: (idx: number) => (vmQeComps[idx] ? makeVmQeComp(vmQeComps[idx]) : null),
      addVideoEffect: (fx: any) => {
        vmQeAddedNames.push(fx.name);
        vmQeComps.push({ name: fx.name, matchName: fx.matchName });
        vmDomComps.push(fx.makeComponent());
        vmDomComps.numItems = vmDomComps.length;
      },
    };

    const vmTemplates: Record<string, any> = {
      'AE.ADBE Geometry2': {
        name: 'Transform',
        matchName: 'AE.ADBE Geometry2',
        makeComponent: () => ({
          displayName: 'Transform',
          matchName: 'AE.ADBE Geometry2',
          properties: Object.assign([createFakeProp('Scale Height', 100)], { numItems: 1 }),
        }),
      },
      'AE.S_Glow': {
        name: 'S_Glow',
        matchName: 'AE.S_Glow',
        makeComponent: () => ({
          displayName: 'S_Glow',
          matchName: 'AE.S_Glow',
          properties: Object.assign([createFakeProp('Brightness', 1.0)], { numItems: 1 }),
        }),
      },
      'AE.ADBE Gaussian Blur 2': {
        name: 'Gaussian Blur',
        matchName: 'AE.ADBE Gaussian Blur 2',
        makeComponent: () => ({
          displayName: 'Gaussian Blur',
          matchName: 'AE.ADBE Gaussian Blur 2',
          properties: Object.assign([createFakeProp('Blurriness', 0)], { numItems: 1 }),
        }),
      },
    };

    const vmSeq = {
      frameSizeHorizontal: 1920,
      frameSizeVertical: 1080,
      getSettings: () => ({ videoFrameRate: { ticks: String(TPF_30) } }),
      getPlayerPosition: () => ({ ticks: '0', seconds: 0 }),
      getSelection: () => [vmClip],
      videoTracks: Object.assign([{ clips: Object.assign([vmClip], { numItems: 1 }) }], { numTracks: 1 }),
      audioTracks: Object.assign([], { numTracks: 0 }),
    };

    const vmSandbox: Record<string, unknown> = {
      $: {},
      Time: class {
        ticks = '0';
        seconds = 0;
      },
      app: { enableQE: () => {}, project: { activeSequence: vmSeq } },
      qe: {
        project: {
          getVideoEffectList: (useMatch?: boolean) =>
            useMatch
              ? ['AE.ADBE Geometry2', 'AE.S_Glow', 'AE.ADBE Gaussian Blur 2']
              : ['Transform', 'S_Glow', 'Gaussian Blur'],
          getVideoEffectByName: (name: string, useMatch?: boolean) => {
            vmQeLookupNames.push(name);
            if (useMatch) return vmTemplates[name] ?? { name: '' };
            for (const key of Object.keys(vmTemplates)) {
              if (vmTemplates[key].name === name) return vmTemplates[key];
            }
            return { name: '' };
          },
          getActiveSequence: () => ({
            getVideoTrackAt: () => ({ numItems: 1, getItemAt: () => vmQeItem }),
            getAudioTrackAt: () => null,
          }),
        },
      },
      ExternalObject: class {},
      CSXSEvent: class {
        dispatch() {}
      },
    };

    vm.runInNewContext(jsxCode, vmSandbox);
    const albert = (vmSandbox.$ as { albert: Record<string, (arg?: string) => string> }).albert;

    // Apply via Tray apply mode (invokes applyComponentsToHostClip inside ES3 VM)
    const trayApplyRes = JSON.parse(
      albert.insertTraySelection(
        JSON.stringify({
          options: { action: 'apply' },
          tray: {
            id: 'tray-capsule-vm',
            name: 'Capsule + Transform',
            clips: [
              {
                id: 'tc-1',
                clipName: 'Simple Shapes 1',
                kind: 'mogrt',
                isAudio: false,
                startOffsetTicks: '0',
                durationTicks: String(2 * TICKS),
                inPointTicks: '0',
                outPointTicks: String(2 * TICKS),
                videoTrackOffset: 0,
                audioTrackOffset: 0,
                effects: [
                  {
                    effectName: 'Graphic Parameters',
                    matchName: 'AE.ADBE Capsule',
                    isAudio: false,
                    properties: [
                      { paramIndex: 0, displayName: 'Randomize', kind: 'number', value: 99 },
                      {
                        paramIndex: 1,
                        displayName: 'Text',
                        kind: 'opaque',
                        value: '{"textEditValue":"Teste"}',
                      },
                    ],
                  },
                  {
                    effectName: 'Transform',
                    matchName: 'AE.ADBE Geometry2',
                    isAudio: false,
                    properties: [{ paramIndex: 0, displayName: 'Scale Height', kind: 'number', value: 185 }],
                  },
                ],
              },
            ],
          },
        }),
      ),
    ).result;

    expect(trayApplyRes).toEqual({
      ok: true,
      mode: 'apply',
      appliedClips: 1,
      skippedComponents: [],
    });
    expect(vmQeLookupNames).not.toContain('AE.ADBE Capsule');
    expect(vmQeLookupNames).not.toContain('Graphic Parameters');
    expect(vmQeAddedNames).toEqual([]); // Reused existing Transform, no duplicate added!
    expect(vmRandomize.getValue()).toBe(99);
    expect(vmTextSpy).toHaveBeenCalledWith('{"textEditValue":"Teste"}', true);
    expect(vmTextProp.getValue()).toBe('{"textEditValue":"Teste"}');
    expect(vmTransformScale.getValue()).toBe(185);

    // removeClipEffect rejects removing AE.ADBE Capsule
    const capsuleDomIdx = vmDomComps.indexOf(vmCapsuleComp);
    const rmCapsuleErr = JSON.parse(
      albert.removeClipEffect(JSON.stringify({ componentIndex: capsuleDomIdx })),
    ).error;
    expect(rmCapsuleErr).toContain('não podem ser removidos');

    // reorderClipEffects moves Gaussian Blur before S_Glow while preserving AE.ADBE Capsule intact
    const transformIdx = vmDomComps.indexOf(vmTransformComp);
    const glowIdx = vmDomComps.indexOf(vmGlowComp);
    const blurIdx = vmDomComps.indexOf(vmBlurComp);
    const reorderRes = JSON.parse(
      albert.reorderClipEffects(
        JSON.stringify({ orderedComponentIndices: [blurIdx, glowIdx, transformIdx] }),
      ),
    ).result;
    expect(reorderRes).toEqual({ ok: true, reorderedCount: 3 });
    expect(vmQeLookupNames).not.toContain('AE.ADBE Capsule');
    expect(vmQeComps.map((q) => q.matchName)).toEqual([
      'AE.ADBE Motion',
      'AE.ADBE Opacity',
      'AE.ADBE Capsule',
      'AE.ADBE Gaussian Blur 2',
      'AE.S_Glow',
      'AE.ADBE Geometry2',
    ]);
    const stateAfter = JSON.parse(albert.getClipEffectsState()).result;
    const capsuleAfter = stateAfter.components.find((c: any) => c.matchName === 'AE.ADBE Capsule');
    expect(capsuleAfter).toBeDefined();
    expect(capsuleAfter.properties[0].value).toBe(99);
    expect(capsuleAfter.properties[1]).toMatchObject({
      kind: 'opaque',
      value: '{"textEditValue":"Teste"}',
    });
  });

  it('matches AE.ADBE Capsule cross-locale, reports Capsule param setValue failures in warnings, and writes captureClipEffectsPresetAction outputFilePath', () => {
    const writtenFiles = new Map<string, string>();
    const prevGlobals = {
      app: (globalThis as Record<string, unknown>).app,
      qe: (globalThis as Record<string, unknown>).qe,
      File: (globalThis as Record<string, unknown>).File,
      Time: (globalThis as Record<string, unknown>).Time,
    };

    try {
      let okVal = 10;
      const capsulePtBr = {
        matchName: '', // Simulate empty matchName on DOM component wrapper
        displayName: 'Par\u00e2metros de gr\u00e1fico',
        properties: Object.assign(
          [
            {
              displayName: 'Speed',
              getValue: () => okVal,
              setValue: (v: unknown) => {
                okVal = Number(v);
              },
              isTimeVarying: () => false,
            },
            {
              displayName: 'Broken Control',
              getValue: () => 0,
              setValue: () => {
                throw new Error('Read-only capsule prop');
              },
              isTimeVarying: () => false,
            },
          ],
          { numItems: 2 },
        ),
      };
      const domClip: any = {
        nodeId: 'cap-cross-1',
        name: 'Shape PT-BR',
        inPoint: { ticks: '0', seconds: 0 },
        outPoint: { ticks: '254016000000', seconds: 1 },
        start: { ticks: '0', seconds: 0 },
        end: { ticks: '254016000000', seconds: 1 },
        isSelected: () => true,
        components: Object.assign([capsulePtBr], { numItems: 1 }),
      };
      const seq: any = {
        sequenceID: 'seq-fx-cap',
        timebase: '8475667200',
        getSelection: () => [domClip],
        videoTracks: Object.assign(
          [{ clips: Object.assign([domClip], { numItems: 1 }) }],
          { numTracks: 1, numItems: 1 },
        ),
        audioTracks: Object.assign([], { numTracks: 0, numItems: 0 }),
      };

      (globalThis as Record<string, unknown>).app = {
        enableQE: () => {},
        project: { activeSequence: seq },
      };
      (globalThis as Record<string, unknown>).qe = {
        project: { getActiveSequence: () => null },
      };
      (globalThis as Record<string, unknown>).Time = function () {
        return { ticks: '0', seconds: 0 };
      };
      (globalThis as Record<string, unknown>).File = function (p: string) {
        return {
          fsName: p,
          parent: { exists: true, create: () => true },
          encoding: '',
          open: () => true,
          write: (s: string) => {
            writtenFiles.set(p, s);
          },
          close: () => {},
        };
      };

      // Cross-locale Capsule match (EN-US spec 'Graphic Parameters' / 'AE.ADBE Capsule' -> PT-BR 'Parâmetros de gráfico')
      const applyRes = applyComponentsToHostClip(seq, null, domClip, 'video', 0, [
        {
          matchName: 'AE.ADBE Capsule',
          displayName: 'Graphic Parameters',
          mediaType: 'video',
          params: [
            { displayName: 'Speed', kind: 'number', value: 42 },
            { displayName: 'Broken Control', kind: 'number', value: 99 },
          ],
        },
      ]);
      expect(applyRes.appliedComponents).toBe(1);
      expect(applyRes.skippedComponents).toEqual([]);
      expect(okVal).toBe(42);
      expect(applyRes.warnings).toHaveLength(1);
      expect(applyRes.warnings?.[0]).toContain('Broken Control');

      // When Capsule succeeds without throwing, warnings field stays omitted
      const cleanRes = applyComponentsToHostClip(seq, null, domClip, 'video', 0, [
        {
          matchName: '',
          displayName: 'Graphic Parameters',
          mediaType: 'video',
          params: [{ displayName: 'Speed', kind: 'number', value: 77 }],
        },
      ]);
      expect(okVal).toBe(77);
      expect(cleanRes.warnings).toBeUndefined();

      // captureClipEffectsPresetAction writes to outputFilePath
      const outPath = 'D:\\Temp\\captured-preset.json';
      const capFileRes = captureClipEffectsPresetAction({
        clipNodeId: 'cap-cross-1',
        componentIndices: [0],
        outputFilePath: outPath,
      });
      expect(capFileRes).toEqual({
        outputFilePath: outPath,
        componentCount: 1,
      });
      const parsedOut = JSON.parse(writtenFiles.get(outPath) || '{}');
      expect(parsedOut.components).toHaveLength(1);
      expect(parsedOut.components[0].displayName).toBe('Par\u00e2metros de gr\u00e1fico');

      // Cross-locale Spanish 'Parámetros gráficos' & French 'Paramètres graphiques' match cleanly
      capsulePtBr.displayName = 'Par\u00e1metros gr\u00e1ficos';
      const esRes = applyComponentsToHostClip(seq, null, domClip, 'video', 0, [
        { matchName: '', displayName: 'Graphic Parameters', mediaType: 'video', params: [{ displayName: 'Speed', kind: 'number', value: 88 }] },
      ]);
      expect(esRes.appliedComponents).toBe(1);
      expect(okVal).toBe(88);

      capsulePtBr.displayName = 'Param\u00e8tres graphiques';
      const frRes = applyComponentsToHostClip(seq, null, domClip, 'video', 0, [
        { matchName: 'AE.ADBE Capsule', displayName: 'Graphic Parameters', mediaType: 'video', params: [{ displayName: 'Speed', kind: 'number', value: 91 }] },
      ]);
      expect(frRes.appliedComponents).toBe(1);
      expect(okVal).toBe(91);

      // outFile.close() MUST run when outFile.write() throws
      let closeCallsOnWriteErr = 0;
      (globalThis as Record<string, unknown>).File = function (p: string) {
        return {
          fsName: p,
          parent: { exists: true, create: () => true },
          encoding: '',
          open: () => true,
          write: () => {
            throw new Error('Disk full');
          },
          close: () => {
            closeCallsOnWriteErr += 1;
          },
        };
      };
      expect(() =>
        captureClipEffectsPresetAction({
          clipNodeId: 'cap-cross-1',
          componentIndices: [0],
          outputFilePath: outPath,
        }),
      ).toThrow(/Disk full/);
      expect(closeCallsOnWriteErr).toBe(1);

      // outFile.close() MUST also run when outFile.write() returns false without throwing
      let closeCallsOnWriteFalse = 0;
      (globalThis as Record<string, unknown>).File = function (p: string) {
        return {
          fsName: p,
          parent: { exists: true, create: () => true },
          encoding: '',
          open: () => true,
          write: () => false,
          close: () => {
            closeCallsOnWriteFalse += 1;
          },
        };
      };
      expect(() =>
        captureClipEffectsPresetAction({
          clipNodeId: 'cap-cross-1',
          componentIndices: [0],
          outputFilePath: outPath,
        }),
      ).toThrow(/Falha ao gravar preset capturado/);
      expect(closeCallsOnWriteFalse).toBe(1);
    } finally {
      (globalThis as Record<string, unknown>).app = prevGlobals.app;
      (globalThis as Record<string, unknown>).qe = prevGlobals.qe;
      (globalThis as Record<string, unknown>).File = prevGlobals.File;
      (globalThis as Record<string, unknown>).Time = prevGlobals.Time;
    }
  });

  it('applies Hold (4) interpolation cleanly with Uniform Scale ordering, step-keyframe fallback, and opts.interp / cachedInterps preservation', () => {
    const prevGlobals = {
      app: (globalThis as Record<string, unknown>).app,
      qe: (globalThis as Record<string, unknown>).qe,
      Time: (globalThis as Record<string, unknown>).Time,
    };
    const TPF = 8475667200;
    const writeOrder: string[] = [];

    const makeNoGetterProp = (displayName: string, initVal: unknown, failInterp = false) => {
      const base = createFakeProp(displayName, initVal);
      const origSetValue = base.setValue;
      const p: Record<string, unknown> & {
        displayName: string;
        _keys: Map<string, { value: unknown; color?: number[]; interp: number }>;
        setValue: (v: unknown) => void;
        setTimeVarying: (b: boolean) => void;
        setInterpolationTypeAtKey: (t: { ticks: string }, mode: number) => boolean | void;
      } = {
        ...base,
        setValue: (v: unknown) => {
          writeOrder.push(displayName);
          origSetValue(v);
        },
        setInterpolationTypeAtKey: (t: { ticks: string }, mode: number) => {
          if (failInterp) return false;
          const k = base._keys.get(t.ticks);
          if (k) k.interp = mode;
          return undefined;
        },
      };
      delete p.getInterpolationTypeAtKey;
      return p;
    };

    try {
      (globalThis as Record<string, unknown>).Time = function (this: { ticks: string; seconds: number }) {
        this.ticks = '0';
        this.seconds = 0;
      };

      const posProp = makeNoGetterProp('Position', [0.5, 0.5]);
      const scaleProp = makeNoGetterProp('Scale Height', 100);
      const stepFallbackProp = makeNoGetterProp('Custom Step', 10, true);
      const motionPos = makeNoGetterProp('Position', [0.5, 0.5]);
      const motionScale = makeNoGetterProp('Scale', 100);
      const motionWidth = makeNoGetterProp('Dimensionar largura', 100);
      const motionUniform = makeNoGetterProp('Dimensionar uniformemente', true);

      const domClip = {
        nodeId: 'hold-clip-1',
        name: 'Map - Random Rotating Stripes (ae64f693)',
        mediaType: 'Video',
        inPoint: { ticks: '0' },
        outPoint: { ticks: String(8 * TPF) },
        start: { ticks: '0' },
        end: { ticks: String(8 * TPF) },
        isSelected: () => true,
        components: Object.assign(
          [
            {
              displayName: 'Motion',
              matchName: 'AE.ADBE Motion',
              properties: Object.assign([motionPos, motionScale, motionWidth, motionUniform], { numItems: 4 }),
            },
            {
              displayName: 'Transform',
              matchName: 'AE.ADBE Geometry2',
              properties: Object.assign([posProp, scaleProp, stepFallbackProp], { numItems: 3 }),
            },
          ],
          { numItems: 2 },
        ),
      };

      const seq = {
        timebase: String(TPF),
        videoTracks: {
          numTracks: 1,
          0: { clips: { numItems: 1, 0: domClip } },
        },
        audioTracks: { numTracks: 0 },
      };

      (globalThis as Record<string, unknown>).app = { project: { activeSequence: seq } };
      (globalThis as Record<string, unknown>).qe = { project: { getActiveSequence: () => null } };

      // 1. Uniform Scale applied BEFORE Scale; localized Scale Width skipped when uniformScale=true; Hold (4) applied on Position & Scale Height; step fallback on Custom Step
      const res = applyComponentsToHostClip(seq, null, domClip, 'video', 0, [
        {
          displayName: 'Motion',
          matchName: 'AE.ADBE Motion',
          mediaType: 'video',
          params: [
            { paramIndex: 1, displayName: 'Scale', kind: 'number', value: 120 },
            { paramIndex: 2, displayName: 'Largura diferente', kind: 'number', value: 75 },
            { paramIndex: 3, displayName: 'Dimensionar uniformemente', kind: 'boolean', value: true },
          ],
        },
        {
          displayName: 'Transform',
          matchName: 'AE.ADBE Geometry2',
          mediaType: 'video',
          params: [
            {
              paramIndex: 0,
              displayName: 'Position',
              kind: 'point2d',
              value: [0.5, 0.5],
              isTimeVarying: true,
              keyframes: [
                { ticks: '0', offsetRatio: 0, relSeconds: 0, value: [0.5, 0.5], interp: 4 },
                { ticks: String(2 * TPF), offsetRatio: 0.25, relSeconds: 0.067, value: [0.5078125, 0.5], interp: 4 },
              ],
            },
            {
              paramIndex: 1,
              displayName: 'Scale Height',
              kind: 'number',
              value: 120,
              isTimeVarying: true,
              keyframes: [
                { ticks: '0', offsetRatio: 0, relSeconds: 0, value: 120, interp: 4 },
                { ticks: String(2 * TPF), offsetRatio: 0.25, relSeconds: 0.067, value: 130, interp: 4 },
                { ticks: String(5 * TPF), offsetRatio: 0.625, relSeconds: 0.167, value: 115, interp: 4 },
              ],
            },
            {
              paramIndex: 2,
              displayName: 'Custom Step',
              kind: 'number',
              value: 10,
              isTimeVarying: true,
              keyframes: [
                { ticks: '0', offsetRatio: 0, relSeconds: 0, value: 10, interp: 4 },
                { ticks: String(4 * TPF), offsetRatio: 0.5, relSeconds: 0.133, value: 50, interp: 4 },
              ],
            },
          ],
        },
      ]);
      expect(res.appliedComponents).toBe(2);
      expect(writeOrder.indexOf('Dimensionar uniformemente')).toBeLessThan(writeOrder.indexOf('Scale'));
      expect(writeOrder).not.toContain('Dimensionar largura');
      expect([...posProp._keys.values()].map((k) => k.interp)).toEqual([4, 4]);
      expect([...scaleProp._keys.values()].map((k) => k.interp)).toEqual([4, 4, 4]);
      expect(stepFallbackProp._keys.get(String(3 * TPF))?.value).toBe(10);

      // 2. moveClipEffectKeyframeAction preserves Hold (4) via opts.interp even without getInterpolationTypeAtKey
      const moveRes = moveClipEffectKeyframeAction({
        clipNodeId: 'hold-clip-1',
        componentIndex: 1,
        paramIndex: 1,
        kind: 'number',
        oldTicks: String(2 * TPF),
        newOffsetRatio: 0.375,
        interp: 4,
      });
      expect(moveRes.ok).toBe(true);
      expect(scaleProp._keys.get(String(3 * TPF))?.interp).toBe(4);
    } finally {
      (globalThis as Record<string, unknown>).app = prevGlobals.app;
      (globalThis as Record<string, unknown>).qe = prevGlobals.qe;
      (globalThis as Record<string, unknown>).Time = prevGlobals.Time;
    }
  });

  it('preserves Hold (4) keyframes during reorderClipEffectsAction via cachedInterps when getInterpolationTypeAtKey is absent', () => {
    const prevGlobals = {
      app: (globalThis as Record<string, unknown>).app,
      qe: (globalThis as Record<string, unknown>).qe,
      Time: (globalThis as Record<string, unknown>).Time,
    };
    const TPF = 8475667200;
    const makeReorderComp = (name: string, match: string, initKeys: Array<[string, number, number]>) => {
      const base = createFakeProp('Intensity', 0);
      const p: Record<string, unknown> & { _keys: typeof base._keys; setTimeVarying: typeof base.setTimeVarying } = {
        ...base,
      };
      delete p.getInterpolationTypeAtKey;
      p.setTimeVarying(true);
      for (const [tk, val, interp] of initKeys) {
        p._keys.set(tk, { value: val, interp });
      }
      return {
        displayName: name,
        matchName: match,
        properties: Object.assign([p], { numItems: 1 }),
        remove: () => {},
      };
    };

    try {
      (globalThis as Record<string, unknown>).Time = function (this: { ticks: string; seconds: number }) {
        this.ticks = '0';
        this.seconds = 0;
      };

      const compA = makeReorderComp('Glow A', 'AE.GlowA', [
        ['0', 10, 4],
        [String(4 * TPF), 80, 4],
      ]);
      const compB = makeReorderComp('Blur B', 'AE.BlurB', []);
      const comps: any[] = [compA, compB];
      const qeComps: any[] = [
        { name: 'Glow A', matchName: 'AE.GlowA', remove: () => {} },
        { name: 'Blur B', matchName: 'AE.BlurB', remove: () => {} },
      ];
      const domClip: any = {
        nodeId: 'reorder-hold',
        name: 'Clip',
        mediaType: 'Video',
        inPoint: { ticks: '0' },
        outPoint: { ticks: String(8 * TPF) },
        start: { ticks: '0' },
        end: { ticks: String(8 * TPF) },
        isSelected: () => true,
        components: null,
      };
      const refreshArr = () => {
        const mapped = Object.assign(comps.slice(), { numItems: comps.length });
        domClip.components = mapped;
      };
      refreshArr();
      comps[0].remove = () => {
        comps.splice(0, 1);
        refreshArr();
      };
      comps[1].remove = () => {
        const idx = comps.indexOf(compB);
        if (idx >= 0) comps.splice(idx, 1);
        refreshArr();
      };
      const addQeFx = (name: string, match: string) => ({
        name,
        matchName: match,
        _add: () => {
          const fresh = makeReorderComp(name, match, []);
          fresh.remove = () => {};
          comps.push(fresh);
          refreshArr();
        },
      });
      const fxGlow = addQeFx('Glow A', 'AE.GlowA');
      const fxBlur = addQeFx('Blur B', 'AE.BlurB');
      const qeItem = {
        name: 'Clip',
        get numComponents() {
          return qeComps.length;
        },
        getComponentAt: (i: number) => qeComps[i],
        addVideoEffect: (fx: ReturnType<typeof addQeFx>) => fx._add(),
      };
      const seq = {
        timebase: String(TPF),
        videoTracks: { numTracks: 1, 0: { clips: { numItems: 1, 0: domClip } } },
        audioTracks: { numTracks: 0 },
      };
      (globalThis as Record<string, unknown>).app = { project: { activeSequence: seq } };
      (globalThis as Record<string, unknown>).qe = {
        project: {
          getActiveSequence: () => ({
            getVideoTrackAt: () => ({
              numItems: 1,
              getItemAt: () => qeItem,
            }),
          }),
          getVideoEffectByName: (n: string) => (n === 'Glow A' ? fxGlow : n === 'Blur B' ? fxBlur : null),
        },
      };

      const reordered = reorderClipEffectsAction({
        clipNodeId: 'reorder-hold',
        orderedComponentIndices: [1, 0],
        cachedInterps: {
          '0:0': [
            { ticks: '0', interp: 4 },
            { ticks: String(4 * TPF), interp: 4 },
          ],
        },
      });
      expect(reordered).toEqual({ ok: true, reorderedCount: 2 });
      const restoredGlow = comps.find((c) => c.matchName === 'AE.GlowA');
      expect([...restoredGlow.properties[0]._keys.values()].map((k: { interp: number }) => k.interp)).toEqual([4, 4]);
    } finally {
      (globalThis as Record<string, unknown>).app = prevGlobals.app;
      (globalThis as Record<string, unknown>).qe = prevGlobals.qe;
      (globalThis as Record<string, unknown>).Time = prevGlobals.Time;
    }
  });

  it('infers Hold (4) interpolation from getValueAtTime sampling when ExtendScript omits getInterpolationTypeAtKey', () => {
    const prevGlobals = {
      app: (globalThis as Record<string, unknown>).app,
      qe: (globalThis as Record<string, unknown>).qe,
      Time: (globalThis as Record<string, unknown>).Time,
    };
    try {
      const TPF = Math.round(254016000000 / 30);
      const posProp = {
        displayName: 'Position',
        isTimeVarying: () => true,
        getValue: () => [0.5, 0.5],
        getKeys: () => [
          { ticks: '8475667200' },
          { ticks: '25427001600' },
          { ticks: '50854003200' },
        ],
        getValueAtKey: (k: { ticks: string }) =>
          k.ticks === '8475667200' ? [0.5, 0.5] : [0.5078125, 0.5],
        getValueAtTime: (t: { ticks: string }) =>
          Number(t.ticks) < 25427001600 ? [0.5, 0.5] : [0.5078125, 0.5],
      };
      const domClip = {
        nodeId: 'clip-hold-probe',
        name: 'Map - Random Rotating Stripes (ae64f693)',
        mediaType: 'Video',
        inPoint: { ticks: '0' },
        outPoint: { ticks: String(4 * TPF) },
        start: { ticks: '0' },
        end: { ticks: String(4 * TPF) },
        isSelected: () => true,
        components: Object.assign(
          [
            {
              displayName: 'Transform',
              matchName: 'AE.ADBE Geometry2',
              properties: Object.assign([posProp], { numItems: 1 }),
            },
          ],
          { numItems: 1 },
        ),
      };
      (globalThis as Record<string, unknown>).Time = class {
        ticks = '0';
      };
      (globalThis as Record<string, unknown>).qe = {
        project: { getActiveSequence: () => null },
      };
      (globalThis as Record<string, unknown>).app = {
        enableQE: () => {},
        project: {
          activeSequence: {
            timebase: String(TPF),
            getPlayerPosition: () => ({ ticks: '0' }),
            getSelection: () => [domClip],
            videoTracks: Object.assign(
              [{ clips: Object.assign([domClip], { numItems: 1 }) }],
              { numTracks: 1, numItems: 1 },
            ),
            audioTracks: Object.assign([], { numTracks: 0, numItems: 0 }),
          },
        },
      };

      const presetRes = captureClipEffectsPresetAction({
        clipNodeId: 'clip-hold-probe',
        componentIndices: [0],
      }) as {
        components?: Array<{ params: Array<{ keyframes?: Array<{ interp: number }> }> }>;
      };
      expect(presetRes.components?.[0].params[0].keyframes?.map((k) => k.interp)).toEqual([4, 4, 4]);
    } finally {
      (globalThis as Record<string, unknown>).app = prevGlobals.app;
      (globalThis as Record<string, unknown>).qe = prevGlobals.qe;
      (globalThis as Record<string, unknown>).Time = prevGlobals.Time;
    }
  });

  it('matches bilingual EN <-> PT-BR filter parameter aliases and flags transition presets carrying saved parameters', () => {
    expect(
      isTransitionPresetWithParams({
        source: 'prfpset',
        components: [
          {
            displayName: 'Push',
            matchName: 'AE.ADBE Push',
            mediaType: 'video',
            effectKind: 'videoTransition',
            params: [{ displayName: 'Direction', paramIndex: 0, kind: 'number', value: 1 }],
          },
        ],
      }),
    ).toBe(true);
    expect(
      isTransitionPresetWithParams({
        source: 'albert',
        components: [
          {
            displayName: 'Push',
            matchName: 'AE.ADBE Push',
            mediaType: 'video',
            effectKind: 'videoTransition',
            params: [{ displayName: 'Direction', paramIndex: 0, kind: 'number', value: 1 }],
          },
        ],
      }),
    ).toBe(false);

    const ptProps = [createFakeProp('Escala Uniforme', true), createFakeProp('Desfoque', 0)];
    const blurComp = {
      displayName: 'Desfoque Gaussiano',
      matchName: 'AE.ADBE Gaussian Blur 2',
      properties: Object.assign(ptProps, { numItems: ptProps.length }),
    };
    const domClip = {
      name: 'ClipPT.mp4',
      inPoint: { ticks: '0' },
      outPoint: { ticks: '254016000000' },
      components: Object.assign([blurComp], { numItems: 1 }),
    };
    const res = applyComponentsToHostClip(
      { timebase: '8467200000' },
      null,
      domClip,
      'video',
      0,
      [
        {
          displayName: 'Gaussian Blur',
          matchName: 'AE.ADBE Gaussian Blur 2',
          mediaType: 'video',
          params: [
            { displayName: 'Blurriness', paramIndex: 9, kind: 'number', value: 42 },
            { displayName: 'Uniform Scale', paramIndex: 8, kind: 'boolean', value: false },
          ],
        },
      ],
    );
    expect(res.appliedComponents).toBe(1);
    expect(res.updatedParams).toBe(2);
    expect(ptProps[1].getValue()).toBe(42);
    expect(ptProps[0].getValue()).toBe(false);
  });
});
