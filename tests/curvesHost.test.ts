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
});
