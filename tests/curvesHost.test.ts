import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { bakePropertySegments, CURVE_PRESETS } from '../src/shared/curvesMath';

function createCurvesMockEnv() {
  const TICKS_PER_FRAME = Math.round(254016000000 / 30);

  interface MockKey {
    ticks: number;
    value: unknown;
    interp: number;
  }

  let keys: MockKey[] = [
    { ticks: 0, value: 0, interp: 5 },
    { ticks: TICKS_PER_FRAME * 30, value: 100, interp: 5 },
  ];

  function makeTime(ticksNum: number) {
    return {
      ticks: String(ticksNum),
      seconds: ticksNum / 254016000000,
    };
  }

  const opacityProp = {
    displayName: 'Opacity',
    isTimeVarying: () => true,
    setTimeVarying: () => {},
    getKeys: () => keys.slice().sort((a, b) => a.ticks - b.ticks).map((k) => makeTime(k.ticks)),
    getValueAtKey: (t: { ticks: string }) => {
      const k = keys.find((x) => String(x.ticks) === String(t.ticks));
      if (!k) throw new Error('Key not found at ' + t.ticks);
      return k.value;
    },
    addKey: (t: { ticks: string }) => {
      const num = Number(t.ticks);
      if (!keys.some((k) => k.ticks === num)) {
        keys.push({ ticks: num, value: 0, interp: 0 });
      }
    },
    setValueAtKey: (t: { ticks: string }, val: unknown) => {
      const num = Number(t.ticks);
      const k = keys.find((x) => x.ticks === num);
      if (!k) throw new Error('setValueAtKey missing key at ' + num);
      k.value = val;
    },
    removeKey: (t: { ticks: string }) => {
      const num = Number(t.ticks);
      keys = keys.filter((k) => k.ticks !== num);
    },
    getInterpolationTypeAtKey: (t: { ticks: string }) => {
      const k = keys.find((x) => String(x.ticks) === String(t.ticks));
      return k ? k.interp : 0;
    },
    setInterpolationTypeAtKey: (t: { ticks: string }, mode: number) => {
      const k = keys.find((x) => String(x.ticks) === String(t.ticks));
      if (k) k.interp = mode;
    },
  };

  const mockClip = {
    nodeId: 'clip-1',
    name: 'Video Clip',
    components: {
      numItems: 1,
      0: {
        displayName: 'Opacity',
        matchName: 'AE.ADBE Opacity',
        properties: {
          length: 1,
          0: opacityProp,
        },
      },
    },
  };

  const sandbox: Record<string, unknown> = {
    $: {},
    app: {
      enableQE: () => {},
      addEventListener: () => {},
      project: {
        activeSequence: {
          sequenceID: 'seq-1',
          name: 'Seq 1',
          timebase: String(TICKS_PER_FRAME),
          videoDisplayFormat: 104,
          getSettings: () => ({
            videoFrameRate: { ticks: String(TICKS_PER_FRAME), seconds: 1 / 30 },
          }),
          getSelection: () => [mockClip],
        },
      },
    },
    qe: { project: { undo: () => {}, redo: () => {} } },
    ExternalObject: function () {},
    CSXSEvent: function () {},
    Time: function () {
      return { ticks: '0', seconds: 0 };
    },
    ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
  };

  const jsxCode = fs.readFileSync(path.resolve('dist/jsx/albert-ppro.jsx'), 'utf8');
  vm.runInNewContext(jsxCode, sandbox);
  const albert = (sandbox.$ as { albert: Record<string, (arg?: string) => string> }).albert;

  return {
    albert,
    TICKS_PER_FRAME,
    getKeys: () => keys.slice().sort((a, b) => a.ticks - b.ticks),
  };
}

describe('curvesHost ExtendScript API', () => {
  it('lists animated properties, bakes eased linear keyframes, and resets segment cleanly', () => {
    const env = createCurvesMockEnv();
    const propsRes = JSON.parse(env.albert.getAnimatedProperties());
    expect(propsRes.result.properties).toHaveLength(1);
    expect(propsRes.result.properties[0].displayName).toBe('Opacity');
    expect(propsRes.result.properties[0].segments).toHaveLength(1);

    const baked = bakePropertySegments({
      keys: [
        { ticks: 0, value: 0 },
        { ticks: env.TICKS_PER_FRAME * 30, value: 100 },
      ],
      segmentIndex: 0,
      curve: CURVE_PRESETS.easeInOut.curve,
      samples: 24,
      ticksPerFrame: env.TICKS_PER_FRAME,
    });

    const applyRes = JSON.parse(
      env.albert.applyBakedCurve(
        JSON.stringify({
          clipNodeId: 'clip-1',
          componentIndex: 0,
          paramIndex: 0,
          rangeStartTicks: 0,
          rangeEndTicks: env.TICKS_PER_FRAME * 30,
          samples: baked.map((b) => ({ ticks: String(b.ticks), value: b.value })),
        }),
      ),
    );

    expect(applyRes.result.originalKeys).toHaveLength(2);
    const currentKeys = env.getKeys();
    expect(currentKeys.length).toBeGreaterThan(20);
    expect(currentKeys[0].value).toBe(0);
    expect(currentKeys[currentKeys.length - 1].value).toBe(100);
    expect(currentKeys.every((k) => k.interp === 0)).toBe(true); // Linear

    // Reset back to original 2 keyframes
    env.albert.resetCurveSegment(
      JSON.stringify({
        clipNodeId: 'clip-1',
        componentIndex: 0,
        paramIndex: 0,
        rangeStartTicks: 0,
        rangeEndTicks: env.TICKS_PER_FRAME * 30,
        originalKeys: applyRes.result.originalKeys,
      }),
    );

    const restored = env.getKeys();
    expect(restored).toHaveLength(2);
    expect(restored[0]).toMatchObject({ ticks: 0, value: 0, interp: 5 });
    expect(restored[1]).toMatchObject({ ticks: env.TICKS_PER_FRAME * 30, value: 100, interp: 5 });
  });

  it('formats keyframe seconds and timecode relative to clipFrame.srcInTicks on trimmed clips (inPoint > 0)', () => {
    const TICKS = 254016000000;
    const TICKS_PER_FRAME = Math.round(TICKS / 30);
    const srcIn = 20 * TICKS;
    const srcOut = 24 * TICKS;

    const keys = [
      { ticks: srcIn, value: 100, interp: 0 },
      { ticks: srcIn + 2 * TICKS, value: 150, interp: 0 },
    ];

    const scaleProp = {
      displayName: 'Scale Height',
      isTimeVarying: () => true,
      getKeys: () =>
        keys.map((k) => ({
          ticks: String(k.ticks),
          seconds: k.ticks / TICKS, // raw 0-based source seconds (20s and 22s)
        })),
      getValueAtKey: (t: { ticks: string }) => {
        const hit = keys.find((k) => String(k.ticks) === String(t.ticks));
        if (!hit) throw new Error('missing key');
        return hit.value;
      },
      getInterpolationTypeAtKey: (t: { ticks: string }) => {
        const hit = keys.find((k) => String(k.ticks) === String(t.ticks));
        return hit ? hit.interp : 0;
      },
    };

    const trimmedClip = {
      nodeId: 'clip-trimmed',
      name: 'Trimmed.mp4',
      start: { ticks: String(10 * TICKS), seconds: 10 },
      end: { ticks: String(14 * TICKS), seconds: 14 },
      inPoint: { ticks: String(srcIn), seconds: 20 },
      outPoint: { ticks: String(srcOut), seconds: 24 },
      components: {
        numItems: 1,
        0: {
          displayName: 'Transform',
          matchName: 'AE.ADBE Geometry2',
          properties: {
            numItems: 1,
            0: scaleProp,
          },
        },
      },
    };

    const sandbox: Record<string, unknown> = {
      $: {},
      app: {
        enableQE: () => {},
        addEventListener: () => {},
        project: {
          activeSequence: {
            sequenceID: 'seq-trim',
            name: 'Trim Seq',
            timebase: String(TICKS_PER_FRAME),
            videoDisplayFormat: 104,
            getSettings: () => ({
              videoFrameRate: { ticks: String(TICKS_PER_FRAME), seconds: 1 / 30 },
              videoDisplayFormat: 104,
            }),
            getSelection: () => [trimmedClip],
          },
        },
      },
      qe: { project: { undo: () => {}, redo: () => {} } },
      ExternalObject: function () {},
      CSXSEvent: function () {},
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    };

    const jsxCode = fs.readFileSync(path.resolve('dist/jsx/albert-ppro.jsx'), 'utf8');
    vm.runInNewContext(jsxCode, sandbox);
    const albert = (sandbox.$ as { albert: Record<string, (arg?: string) => string> }).albert;

    const propsRes = JSON.parse(albert.getAnimatedProperties()).result;
    expect(propsRes.properties).toHaveLength(1);
    const kfs = propsRes.properties[0].keys;
    expect(kfs[0].ticks).toBe(String(srcIn));
    expect(kfs[0].seconds).toBeCloseTo(0, 6);
    expect(kfs[0].timecode).toBe('00:00:00:00');
    expect(kfs[1].ticks).toBe(String(srcIn + 2 * TICKS));
    expect(kfs[1].seconds).toBeCloseTo(2, 6);
    expect(kfs[1].timecode).toBe('00:00:02:00');
    expect(propsRes.properties[0].segments[0].startTimecode).toBe('00:00:00:00');
    expect(propsRes.properties[0].segments[0].endTimecode).toBe('00:00:02:00');
  });

  it('uses single removeKeyRange call and batches updateUI=false/true in applyBakedCurveAction & resetCurveSegmentAction, handling empty samples safely', () => {
    const TICKS = 254016000000;
    const TPF = Math.round(TICKS / 30);

    interface KeyRec {
      ticks: number;
      value: unknown;
      interp: number;
    }

    let keys: KeyRec[] = [
      { ticks: 0, value: 0, interp: 5 },
      { ticks: 5 * TPF, value: 20, interp: 0 },
      { ticks: 10 * TPF, value: 50, interp: 0 },
      { ticks: 15 * TPF, value: 80, interp: 0 },
      { ticks: 30 * TPF, value: 100, interp: 5 },
    ];

    const removeKeyCalls: number[] = [];
    const removeKeyRangeCalls: Array<{ start: number; end: number; updateUI: unknown }> = [];
    const setValUpdateFlags: Array<unknown> = [];
    const setInterpUpdateFlags: Array<unknown> = [];

    const prop = {
      displayName: 'Position',
      isTimeVarying: () => true,
      setTimeVarying: () => {},
      getKeys: () =>
        keys
          .slice()
          .sort((a, b) => a.ticks - b.ticks)
          .map((k) => ({ ticks: String(k.ticks), seconds: k.ticks / TICKS })),
      getValueAtKey: (t: { ticks: string }) => {
        const hit = keys.find((k) => k.ticks === Number(t.ticks));
        if (!hit) throw new Error('missing key ' + t.ticks);
        return hit.value;
      },
      addKey: (t: { ticks: string }) => {
        const num = Number(t.ticks);
        if (!keys.some((k) => k.ticks === num)) {
          keys.push({ ticks: num, value: 0, interp: 0 });
        }
      },
      setValueAtKey: (t: { ticks: string }, val: unknown, updateUI?: boolean) => {
        setValUpdateFlags.push(updateUI);
        const hit = keys.find((k) => k.ticks === Number(t.ticks));
        if (hit) hit.value = val;
      },
      removeKey: (t: { ticks: string }) => {
        const num = Number(t.ticks);
        removeKeyCalls.push(num);
        keys = keys.filter((k) => k.ticks !== num);
      },
      removeKeyRange: (startTime: { ticks: string }, endTime: { ticks: string }, updateUI?: boolean) => {
        const s = Number(startTime.ticks);
        const e = Number(endTime.ticks);
        removeKeyRangeCalls.push({ start: s, end: e, updateUI });
        keys = keys.filter((k) => k.ticks < s || k.ticks > e);
      },
      getInterpolationTypeAtKey: (t: { ticks: string }) => {
        const hit = keys.find((k) => k.ticks === Number(t.ticks));
        return hit ? hit.interp : 0;
      },
      setInterpolationTypeAtKey: (t: { ticks: string }, mode: number, updateUI?: boolean) => {
        setInterpUpdateFlags.push(updateUI);
        const hit = keys.find((k) => k.ticks === Number(t.ticks));
        if (hit) hit.interp = mode;
      },
    };

    const clip = {
      nodeId: 'clip-range',
      name: 'Range.mp4',
      components: {
        numItems: 1,
        0: {
          displayName: 'Transform',
          matchName: 'AE.ADBE Geometry2',
          properties: { length: 1, 0: prop },
        },
      },
    };

    const sandbox: Record<string, unknown> = {
      $: {},
      app: {
        enableQE: () => {},
        addEventListener: () => {},
        project: {
          activeSequence: {
            timebase: String(TPF),
            getSettings: () => ({ videoFrameRate: { ticks: String(TPF) } }),
            getSelection: () => [clip],
          },
        },
      },
      qe: { project: { undo: () => {}, redo: () => {} } },
      ExternalObject: function () {},
      CSXSEvent: function () {},
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
    };

    const jsxCode = fs.readFileSync(path.resolve('dist/jsx/albert-ppro.jsx'), 'utf8');
    vm.runInNewContext(jsxCode, sandbox);
    const albert = (sandbox.$ as { albert: Record<string, (arg?: string) => string> }).albert;

    const samplesToBake = [
      { ticks: String(10 * TPF), value: 30 },
      { ticks: String(20 * TPF), value: 70 },
    ];

    const applyRes = JSON.parse(
      albert.applyBakedCurve(
        JSON.stringify({
          clipNodeId: 'clip-range',
          componentIndex: 0,
          paramIndex: 0,
          rangeStartTicks: '0',
          rangeEndTicks: String(30 * TPF),
          samples: samplesToBake,
        }),
      ),
    ).result;

    expect(applyRes.ok).toBe(true);
    expect(removeKeyCalls).toEqual([]); // Used single removeKeyRange instead of loop
    expect(removeKeyRangeCalls).toEqual([
      { start: 5 * TPF, end: 15 * TPF, updateUI: true },
    ]);
    // Endpoints 0 & 30*TPF were preserved; only 10*TPF & 20*TPF were written
    expect(keys.map((k) => k.ticks).sort((a, b) => a - b)).toEqual([
      0,
      10 * TPF,
      20 * TPF,
      30 * TPF,
    ]);
    expect(setValUpdateFlags).toEqual([false, true]);
    // 2 endpoint setInterp (false while samples > 0) + 2 sample setInterp (false, true)
    expect(setInterpUpdateFlags[setInterpUpdateFlags.length - 1]).toBe(true);
    expect(setInterpUpdateFlags.slice(0, -1).every((f) => f === false)).toBe(true);

    // Empty samples: clears interior keys via removeKeyRange without throwing
    removeKeyRangeCalls.length = 0;
    setValUpdateFlags.length = 0;
    setInterpUpdateFlags.length = 0;
    const emptyApplyRes = JSON.parse(
      albert.applyBakedCurve(
        JSON.stringify({
          clipNodeId: 'clip-range',
          componentIndex: 0,
          paramIndex: 0,
          rangeStartTicks: '0',
          rangeEndTicks: String(30 * TPF),
          samples: [],
        }),
      ),
    ).result;
    expect(emptyApplyRes.ok).toBe(true);
    expect(emptyApplyRes.bakedCount).toBe(0);
    expect(removeKeyRangeCalls).toEqual([
      { start: 10 * TPF, end: 20 * TPF, updateUI: true },
    ]);
    expect(keys.map((k) => k.ticks).sort((a, b) => a - b)).toEqual([0, 30 * TPF]);

    // Reset curve segment also uses removeKeyRange & updateUI = isLast
    keys.push({ ticks: 12 * TPF, value: 55, interp: 0 });
    removeKeyRangeCalls.length = 0;
    setValUpdateFlags.length = 0;
    setInterpUpdateFlags.length = 0;
    const resetRes = JSON.parse(
      albert.resetCurveSegment(
        JSON.stringify({
          clipNodeId: 'clip-range',
          componentIndex: 0,
          paramIndex: 0,
          rangeStartTicks: '0',
          rangeEndTicks: String(30 * TPF),
          originalKeys: [
            { ticks: '0', value: 0, interp: 5 },
            { ticks: String(30 * TPF), value: 100, interp: 5 },
          ],
        }),
      ),
    ).result;
    expect(resetRes.ok).toBe(true);
    expect(removeKeyCalls).toEqual([]);
    expect(removeKeyRangeCalls).toEqual([
      { start: 0, end: 30 * TPF, updateUI: true },
    ]);
    expect(setValUpdateFlags).toEqual([false, true]);
    expect(setInterpUpdateFlags).toEqual([false, true]);
  });

  it('preserves Hold (4) keyframe interpolation via keyInterps when getInterpolationTypeAtKey is absent in Premiere 27', () => {
    const TPF = 8475667200;
    const keys: Array<{ ticks: number; value: number; interp: number }> = [
      { ticks: 0, value: 120, interp: 4 },
      { ticks: 2 * TPF, value: 130, interp: 4 },
    ];
    const interpCalls: Array<{ ticks: number; mode: number; updateUI: boolean }> = [];

    const prop = {
      displayName: 'Scale Height',
      isTimeVarying: () => true,
      setTimeVarying: () => true,
      getKeys: () => keys.map((k) => ({ ticks: k.ticks })),
      addKey: (t: { ticks: string }) => {
        const tick = Number(t.ticks);
        if (!keys.some((k) => k.ticks === tick)) keys.push({ ticks: tick, value: 0, interp: 0 });
      },
      setValueAtKey: (t: { ticks: string }, v: number) => {
        const k = keys.find((x) => x.ticks === Number(t.ticks));
        if (k) k.value = v;
      },
      getValueAtKey: (t: { ticks: string }) => keys.find((x) => x.ticks === Number(t.ticks))?.value ?? 0,
      setInterpolationTypeAtKey: (t: { ticks: string }, mode: number, updateUI: boolean) => {
        const k = keys.find((x) => x.ticks === Number(t.ticks));
        if (k) k.interp = mode;
        interpCalls.push({ ticks: Number(t.ticks), mode, updateUI });
      },
      removeKeyRange: (t0: { ticks: string }, t1: { ticks: string }) => {
        const s = Number(t0.ticks);
        const e = Number(t1.ticks);
        for (let i = keys.length - 1; i >= 0; i--) {
          if (keys[i].ticks >= s && keys[i].ticks <= e) keys.splice(i, 1);
        }
      },
      removeKey: (t: { ticks: string }) => {
        const idx = keys.findIndex((x) => x.ticks === Number(t.ticks));
        if (idx >= 0) keys.splice(idx, 1);
      },
    };

    const sandbox: Record<string, unknown> = {
      $: {},
      ExternalObject: function () {},
      CSXSEvent: function () {},
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
      Time: function (this: { ticks: string; seconds: number }) {
        this.ticks = '0';
        this.seconds = 0;
      },
      app: {
        enableQE: () => {},
        addEventListener: () => {},
        project: {
          activeSequence: {
            sequenceID: 'seq-hold',
            name: 'Seq Hold',
            timebase: String(TPF),
            videoDisplayFormat: 104,
            getSettings: () => ({ videoFrameRate: { ticks: String(TPF), seconds: TPF / 254016000000 } }),
            getSelection: () => [],
            videoTracks: {
              numTracks: 1,
              0: {
                clips: {
                  numItems: 1,
                  0: {
                    nodeId: 'clip-hold-curve',
                    name: 'Adj',
                    inPoint: { ticks: '0' },
                    outPoint: { ticks: String(10 * TPF) },
                    start: { ticks: '0' },
                    end: { ticks: String(10 * TPF) },
                    isSelected: () => true,
                    components: {
                      numItems: 1,
                      0: { displayName: 'Transform', matchName: 'AE.ADBE Geometry2', properties: { numItems: 1, 0: prop } },
                    },
                  },
                },
              },
            },
            audioTracks: { numTracks: 0 },
          },
        },
      },
      qe: { project: { undo: () => {}, redo: () => {} } },
    };
    const jsxCode = fs.readFileSync(path.resolve('dist/jsx/albert-ppro.jsx'), 'utf8');
    vm.runInNewContext(jsxCode, sandbox);
    const albert = (sandbox.$ as { albert: Record<string, (arg?: string) => string> }).albert;

    const applyRes = JSON.parse(
      albert.applyBakedCurve(
        JSON.stringify({
          clipNodeId: 'clip-hold-curve',
          componentIndex: 0,
          paramIndex: 0,
          rangeStartTicks: '0',
          rangeEndTicks: String(2 * TPF),
          samples: [{ ticks: String(TPF), value: 125 }],
          keyInterps: [
            { ticks: '0', interp: 4 },
            { ticks: String(2 * TPF), interp: 4 },
          ],
        }),
      ),
    ).result;
    expect(applyRes.ok).toBe(true);
    expect(applyRes.originalKeys.map((k: { interp: number }) => k.interp)).toEqual([4, 4]);

    interpCalls.length = 0;
    const resetRes = JSON.parse(
      albert.resetCurveSegment(
        JSON.stringify({
          clipNodeId: 'clip-hold-curve',
          componentIndex: 0,
          paramIndex: 0,
          rangeStartTicks: '0',
          rangeEndTicks: String(2 * TPF),
          originalKeys: applyRes.originalKeys,
        }),
      ),
    ).result;
    expect(resetRes.ok).toBe(true);
    expect(interpCalls).toEqual([
      { ticks: 0, mode: 4, updateUI: false },
      { ticks: 2 * TPF, mode: 4, updateUI: true },
    ]);
  });

  it('restoreCurvesTransformSnapshot atomically restores multi-param values, keyframes, interp, and static modes', () => {
    const TPF = Math.round(254016000000 / 30);

    const makeMockProp = (opts: {
      name: string;
      initialValue: unknown;
      initialTV: boolean;
      initialKeys?: Array<{ ticks: number; value: unknown; interp: number }>;
    }) => {
      let value = opts.initialValue;
      let isTV = opts.initialTV;
      let keys = (opts.initialKeys ?? []).map((k) => ({ ...k }));
      const makeTime = (ticksNum: number) => ({
        ticks: String(ticksNum),
        seconds: ticksNum / 254016000000,
      });

      return {
        displayName: opts.name,
        isTimeVarying: () => isTV,
        setTimeVarying: (next: boolean) => {
          isTV = Boolean(next);
          if (isTV && keys.length === 0) {
            // Simulate Premiere adding an implicit playhead keyframe when enabling stopwatch
            keys.push({ ticks: 5 * TPF, value, interp: 0 });
          }
        },
        getValue: () => value,
        setValue: (v: unknown) => {
          value = v;
        },
        getKeys: () =>
          keys
            .slice()
            .sort((a, b) => a.ticks - b.ticks)
            .map((k) => makeTime(k.ticks)),
        addKey: (t: { ticks: string }) => {
          const num = Number(t.ticks);
          if (!keys.some((k) => k.ticks === num)) {
            keys.push({ ticks: num, value: 0, interp: 0 });
          }
        },
        setValueAtKey: (t: { ticks: string }, v: unknown) => {
          const num = Number(t.ticks);
          const found = keys.find((k) => k.ticks === num);
          if (!found) throw new Error('missing key ' + num);
          found.value = v;
        },
        removeKey: (t: { ticks: string }) => {
          const num = Number(t.ticks);
          keys = keys.filter((k) => k.ticks !== num);
        },
        getInterpolationTypeAtKey: (t: { ticks: string }) => {
          const k = keys.find((x) => x.ticks === Number(t.ticks));
          return k ? k.interp : 0;
        },
        setInterpolationTypeAtKey: (t: { ticks: string }, mode: number) => {
          const k = keys.find((x) => x.ticks === Number(t.ticks));
          if (k) k.interp = mode;
        },
        inspect: () => ({ value, isTV, keys: keys.slice().sort((a, b) => a.ticks - b.ticks) }),
      };
    };

    const posProp = makeMockProp({
      name: 'Position',
      initialValue: [0.5, 0.5],
      initialTV: false,
    });
    const uniformProp = makeMockProp({
      name: 'Uniform Scale',
      initialValue: true,
      initialTV: false,
    });
    const scaleProp = makeMockProp({
      name: 'Scale Height',
      initialValue: 165,
      initialTV: true,
      initialKeys: [
        { ticks: 0, value: 100, interp: 0 },
        { ticks: 10 * TPF, value: 165, interp: 0 },
        { ticks: 20 * TPF, value: 200, interp: 0 },
      ],
    });

    const sandbox: Record<string, unknown> = {
      $: {},
      Time: function (this: { ticks: string; seconds: number }) {
        this.ticks = '0';
        this.seconds = 0;
      },
      app: {
        enableQE: () => {},
        addEventListener: () => {},
        project: {
          activeSequence: {
            sequenceID: 'seq-snap',
            name: 'Seq Snap',
            timebase: String(TPF),
            videoDisplayFormat: 104,
            getSettings: () => ({ videoFrameRate: { ticks: String(TPF), seconds: TPF / 254016000000 } }),
            getSelection: () => [],
            videoTracks: {
              numTracks: 1,
              0: {
                clips: {
                  numItems: 1,
                  0: {
                    nodeId: 'clip-snap-1',
                    name: 'Clip',
                    inPoint: { ticks: '0' },
                    outPoint: { ticks: String(60 * TPF) },
                    start: { ticks: '0' },
                    end: { ticks: String(60 * TPF) },
                    isSelected: () => true,
                    components: {
                      numItems: 2,
                      0: { displayName: 'Motion', matchName: 'AE.ADBE Motion', properties: { numItems: 0 } },
                      1: {
                        displayName: 'Transform',
                        matchName: 'AE.ADBE Geometry2',
                        properties: {
                          numItems: 4,
                          1: posProp,
                          2: uniformProp,
                          3: scaleProp,
                        },
                      },
                    },
                  },
                },
              },
            },
            audioTracks: { numTracks: 0 },
          },
        },
      },
      qe: { project: { undo: () => {}, redo: () => {} } },
    };

    const jsxCode = fs.readFileSync(path.resolve('dist/jsx/albert-ppro.jsx'), 'utf8');
    vm.runInNewContext(jsxCode, sandbox);
    const albert = (sandbox.$ as { albert: Record<string, (arg?: string) => string> }).albert;

    const rawRes = JSON.parse(
      albert.restoreCurvesTransformSnapshot(
        JSON.stringify({
          clipNodeId: 'clip-snap-1',
          componentIndex: 1,
          params: [
            {
              paramIndex: 1,
              kind: 'point2d',
              value: [0.25, 0.25],
              isTimeVarying: true,
              keyframes: [
                { ticks: String(15 * TPF), value: [0.8, 0.4], interp: 0 },
                { ticks: '0', value: [0.25, 0.25], interp: 5 },
              ],
            },
            {
              paramIndex: 2,
              kind: 'boolean',
              value: true,
              isTimeVarying: false,
              keyframes: [],
            },
            {
              paramIndex: 3,
              kind: 'number',
              value: 135,
              isTimeVarying: false,
              keyframes: [],
            },
          ],
        }),
      ),
    );
    expect(rawRes.error).toBeUndefined();
    expect(rawRes.result.ok).toBe(true);
    expect(rawRes.result.restoredCount).toBe(3);

    const posState = posProp.inspect();
    expect(posState.isTV).toBe(true);
    expect(posState.keys).toEqual([
      { ticks: 0, value: [0.25, 0.25], interp: 5 },
      { ticks: 15 * TPF, value: [0.8, 0.4], interp: 0 },
    ]);

    const scaleState = scaleProp.inspect();
    expect(scaleState.isTV).toBe(false);
    expect(scaleState.keys).toEqual([]);
    expect(scaleState.value).toBe(135);
  });
});
