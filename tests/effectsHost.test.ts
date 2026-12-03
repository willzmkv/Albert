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

    // Verify all values, duplicate param slots, AND keyframes survived reordering intact
    const cropAfter = stateAfterReorder.components[2];
    const dropAfter = stateAfterReorder.components[3];
    expect(cropAfter.properties[0].displayName).toBe('Left');
    expect(cropAfter.properties[0].keyframes).toHaveLength(2);
    expect(cropAfter.properties[0].keyframes[1].value).toBe(5.1);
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
      align: 0.5,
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
});
