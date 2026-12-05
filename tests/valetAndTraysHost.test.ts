import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  computeAnchorCompensation,
  computeCloseGapsMovements,
  computeFillFrameScale,
  computeStaggerTimelinePositions,
  executeValetToolAction,
  getSequenceSnapshotInfoAction,
  resolveValetVideoTrack,
} from '../src/jsx/valetToolsHost';

const TICKS_PER_SEC = 254016000000;
const TICKS_PER_FRAME_30 = Math.round(TICKS_PER_SEC / 30);

function makeMockTime(sec: number) {
  return {
    seconds: sec,
    ticks: String(Math.round(sec * TICKS_PER_SEC)),
  };
}

function makeProp(initialVal: unknown, opts?: { keys?: Array<{ ticks: string; value: unknown; interp: number }> }) {
  let val = initialVal;
  const keyMap = new Map<string, { value: unknown; interp: number }>();
  if (opts?.keys) {
    for (const k of opts.keys) {
      keyMap.set(k.ticks, { value: k.value, interp: k.interp });
    }
  }
  return {
    displayName: 'Prop',
    getValue: () => val,
    setValue: (next: unknown) => {
      val = next;
    },
    isTimeVarying: () => keyMap.size > 0,
    getKeys: () => Array.from(keyMap.keys()).map((ticks) => ({ ticks })),
    getValueAtKey: (t: { ticks: string }) => keyMap.get(t.ticks)?.value ?? val,
    setValueAtKey: (t: { ticks: string }, next: unknown) => {
      const existing = keyMap.get(t.ticks) ?? { value: next, interp: 0 };
      existing.value = next;
      keyMap.set(t.ticks, existing);
    },
    addKey: (t: { ticks: string }) => {
      if (!keyMap.has(t.ticks)) keyMap.set(t.ticks, { value: val, interp: 0 });
    },
    getInterpolationTypeAtKey: (t: { ticks: string }) => keyMap.get(t.ticks)?.interp ?? 0,
    setInterpolationTypeAtKey: vi.fn((t: { ticks: string }, mode: number) => {
      const existing = keyMap.get(t.ticks);
      if (existing) existing.interp = mode;
    }),
    _keys: keyMap,
  };
}

function withNumItems<T>(arr: T[]): T[] & { numItems: number } {
  return Object.defineProperty(arr, 'numItems', {
    get: () => arr.length,
    enumerable: true,
    configurable: true,
  }) as T[] & { numItems: number };
}

function withNumTracks<T>(arr: T[]): T[] & { numTracks: number } {
  return Object.defineProperty(arr, 'numTracks', {
    get: () => arr.length,
    enumerable: true,
    configurable: true,
  }) as T[] & { numTracks: number };
}

const savedGlobals: Record<string, unknown> = {};
const GLOBAL_KEYS = ['app', 'qe', 'Time', 'ProjectItemType', 'File', 'Folder', '$'] as const;

function installMockGlobals(env: Record<string, unknown>) {
  for (const key of GLOBAL_KEYS) {
    if (!(key in savedGlobals)) {
      savedGlobals[key] = (globalThis as Record<string, unknown>)[key];
    }
    if (key in env) {
      (globalThis as Record<string, unknown>)[key] = env[key];
    } else {
      delete (globalThis as Record<string, unknown>)[key];
    }
  }
}

afterEach(() => {
  for (const key of GLOBAL_KEYS) {
    if (key in savedGlobals) {
      if (savedGlobals[key] === undefined) {
        delete (globalThis as Record<string, unknown>)[key];
      } else {
        (globalThis as Record<string, unknown>)[key] = savedGlobals[key];
      }
      delete savedGlobals[key];
    }
  }
});

describe('valetToolsHost pure helpers', () => {
  it('computeFillFrameScale handles cover, fitInside, and invalid dimensions', () => {
    // Landscape 1920x1080 into Vertical 1080x1920
    // width scale = 56.25%, height scale = 177.777...%
    expect(computeFillFrameScale(1920, 1080, 1080, 1920, false)).toBeCloseTo((1920 / 1080) * 100, 5);
    expect(computeFillFrameScale(1920, 1080, 1080, 1920, true)).toBeCloseTo(56.25, 5);

    // 1280x720 into 1920x1080 -> 150%
    expect(computeFillFrameScale(1280, 720, 1920, 1080)).toBeCloseTo(150, 5);

    // Invalid / non-positive / non-finite dimensions return 100
    expect(computeFillFrameScale(0, 1080, 1920, 1080)).toBe(100);
    expect(computeFillFrameScale(1920, -10, 1920, 1080)).toBe(100);
    expect(computeFillFrameScale(1920, 1080, Number.NaN, 1080)).toBe(100);
    expect(computeFillFrameScale(1920, 1080, 1920, Number.POSITIVE_INFINITY)).toBe(100);
  });

  it('resolveValetVideoTrack resolves first-free, above-selection, top, and all-busy overflow', () => {
    const busyTracks = [
      [{ start: 0, end: 10 }], // V1 busy [0,10)
      [{ start: 20, end: 30 }], // V2 free at [2,7), busy at [20,30)
      [{ start: 1, end: 5 }], // V3 busy [1,5)
    ];

    // first-free at [2, 7) -> V2 (index 1)
    expect(resolveValetVideoTrack(busyTracks, 2, 5, 'first-free', 0)).toBe(1);

    // first-free at [2, 7) when all tracks busy -> busyTracks.length (3)
    const allBusy = [
      [{ start: 0, end: 10 }],
      [{ start: 4, end: 9 }],
    ];
    expect(resolveValetVideoTrack(allBusy, 2, 5, 'first-free', 0)).toBe(2);

    // above-selection: highestSelectedTrack = 0 -> checks from 1 -> V2 (index 1) is free at [2, 7)
    expect(resolveValetVideoTrack(busyTracks, 2, 5, 'above-selection', 0)).toBe(1);
    // above-selection: highestSelectedTrack = 1 -> checks from 2 -> V3 busy [1,5) -> overflow to 3
    expect(resolveValetVideoTrack(busyTracks, 2, 5, 'above-selection', 1)).toBe(3);
    // above-selection with no selection (-1) -> starts at 0
    expect(resolveValetVideoTrack(busyTracks, 2, 5, 'above-selection', -1)).toBe(1);

    // top: highest track overlapping [2, 7) is V3 (index 2) -> returns 3
    expect(resolveValetVideoTrack(busyTracks, 2, 5, 'top', 0)).toBe(3);
    // top: at [21, 24), V2 (index 1) overlaps while V3 does not -> returns 2
    expect(resolveValetVideoTrack(busyTracks, 21, 3, 'top', 0)).toBe(2);
    // top: when no track overlaps [12, 15) -> returns 0
    expect(resolveValetVideoTrack(busyTracks, 12, 3, 'top', 0)).toBe(0);
  });

  it('computeAnchorCompensation preserves visual position with scale and rotation', () => {
    // Simple unscaled, unrotated: anchor moves from [0.2, 0.3] to [0.5, 0.5]
    const simple = computeAnchorCompensation([0.2, 0.3], [0.5, 0.5], [0.5, 0.5], 100, 100, 0);
    expect(simple.anchor).toEqual([0.5, 0.5]);
    expect(simple.position[0]).toBeCloseTo(0.8, 6);
    expect(simple.position[1]).toBeCloseTo(0.7, 6);

    // Non-uniform scale (200% X, 50% Y), unrotated
    const scaled = computeAnchorCompensation([0, 0], [0.5, 0.5], [0.5, 0.5], 200, 50, 0);
    expect(scaled.anchor).toEqual([0.5, 0.5]);
    expect(scaled.position[0]).toBeCloseTo(1.5, 6);
    expect(scaled.position[1]).toBeCloseTo(0.75, 6);

    // Scaled + rotated 90 deg clockwise (+Y down): dx=0.5*1=0.5, dy=0 -> rotated=[0, +0.5]
    const rotated = computeAnchorCompensation([0, 0], [0.5, 0], [0.5, 0.5], 100, 100, 90);
    expect(rotated.anchor).toEqual([0.5, 0]);
    expect(rotated.position[0]).toBeCloseTo(0.5, 6);
    expect(rotated.position[1]).toBeCloseTo(1.0, 6);
  });

  it('computeStaggerTimelinePositions sorts deterministically by (startTicks, trackIndex, id) and applies stepFrames', () => {
    const tpf = TICKS_PER_FRAME_30;
    const input = [
      { id: 'c3', startTicks: 1000, endTicks: 5000, trackIndex: 1 },
      { id: 'c2', startTicks: 1000, endTicks: 5000, trackIndex: 0 },
      { id: 'c1', startTicks: 500, endTicks: 4500, trackIndex: 2 },
      { id: 'c4', startTicks: 1000, endTicks: 5000, trackIndex: 1 }, // tie-break by id 'c3' < 'c4'
    ];
    // Order: c1 (500), c2 (1000, t0), c3 (1000, t1, id c3), c4 (1000, t1, id c4)
    const out = computeStaggerTimelinePositions(input, 3, tpf);
    expect(out.map((x) => x.id)).toEqual(['c1', 'c2', 'c3', 'c4']);
    expect(out[0]).toEqual({ id: 'c1', deltaTicks: 0, targetStartTicks: 500 });
    expect(out[1]).toEqual({ id: 'c2', deltaTicks: 500 + 3 * tpf - 1000, targetStartTicks: 500 + 3 * tpf });
    expect(out[2]).toEqual({ id: 'c3', deltaTicks: 500 + 6 * tpf - 1000, targetStartTicks: 500 + 6 * tpf });
    expect(out[3]).toEqual({ id: 'c4', deltaTicks: 500 + 9 * tpf - 1000, targetStartTicks: 500 + 9 * tpf });
  });

  it('computeCloseGapsMovements closes gaps on single tracks and preserves linked A/V sync', () => {
    // Single track whole sequence
    const single = computeCloseGapsMovements(
      [
        [
          { id: 'v1', startTicks: 0, endTicks: 1000 },
          { id: 'v2', startTicks: 3000, endTicks: 4000 },
          { id: 'v3', startTicks: 6000, endTicks: 7000 },
        ],
      ],
      false,
    );
    expect(single).toEqual([
      { id: 'v2', trackIndex: 0, deltaTicks: -2000, targetStartTicks: 1000 },
      { id: 'v3', trackIndex: 0, deltaTicks: -4000, targetStartTicks: 2000 },
    ]);

    // Linked A/V pair: V1 has gap 2000 before v2, but A1 has longer audio a1 ending at 2500 -> gap only 500!
    // Both v2 & a2 share linkGroupId 'g2' -> shift together by -500 so A/V stays synced!
    const linked = computeCloseGapsMovements(
      [
        [
          { id: 'v1', startTicks: 0, endTicks: 1000, linkGroupId: 'g1' },
          { id: 'v2', startTicks: 3000, endTicks: 4000, linkGroupId: 'g2' },
          { id: 'v3', startTicks: 5000, endTicks: 6000, linkGroupId: 'g3' },
        ],
        [
          { id: 'a1', startTicks: 0, endTicks: 2500, linkGroupId: 'g1' },
          { id: 'a2', startTicks: 3000, endTicks: 4000, linkGroupId: 'g2' },
          { id: 'a3', startTicks: 5000, endTicks: 6000, linkGroupId: 'g3' },
        ],
      ],
      false,
    );
    const byId = Object.fromEntries(linked.map((m) => [m.id, m]));
    expect(byId.v2.deltaTicks).toBe(-500);
    expect(byId.a2.deltaTicks).toBe(-500);
    expect(byId.v2.targetStartTicks).toBe(2500);
    expect(byId.a2.targetStartTicks).toBe(2500);
    // v2/a2 moved to [2500, 3500], so v3/a3 at 5000 can shift left by 5000 - 3500 = 1500
    expect(byId.v3.deltaTicks).toBe(-1500);
    expect(byId.a3.deltaTicks).toBe(-1500);

    // Selection-scoped gap closing with obstacle outside selection
    const scoped = computeCloseGapsMovements(
      [
        [
          { id: 'c0', startTicks: 0, endTicks: 1000 },
          { id: 'c1', startTicks: 3000, endTicks: 4000 },
          { id: 'c2', startTicks: 6000, endTicks: 7000 },
          { id: 'c3', startTicks: 9000, endTicks: 10000 },
        ],
      ],
      true,
      3000,
      7000,
    );
    expect(scoped).toEqual([
      { id: 'c2', trackIndex: 0, deltaTicks: -2000, targetStartTicks: 4000 },
    ]);
  });
});

describe('valetToolsHost Premiere host actions (mocked ExtendScript globals)', () => {
  it('getSequenceSnapshotInfoAction reads full snapshot and handles missing sequence safely', () => {
    installMockGlobals({
      app: { project: null },
    });
    expect(getSequenceSnapshotInfoAction()).toEqual({
      hasProject: false,
      hasSequence: false,
      sequenceID: null,
      sequenceName: null,
      width: 1920,
      height: 1080,
      frameRate: 30,
      pixelAspectNum: 1,
      pixelAspectDen: 1,
      projectPath: null,
      playheadTicks: '0',
      playheadSeconds: 0,
      hasSelection: false,
      selectedCount: 0,
    });

    const seq = {
      sequenceID: 'seq-42',
      name: 'Main Edit',
      frameSizeHorizontal: 1080,
      frameSizeVertical: 1920,
      timebase: String(Math.round(TICKS_PER_SEC / 24)),
      getSettings: () => ({
        videoFrameWidth: 1080,
        videoFrameHeight: 1920,
        videoFrameRate: { ticks: String(Math.round(TICKS_PER_SEC / 24)), seconds: 1 / 24 },
        videoPixelAspectRatio: { numerator: 1, denominator: 1 },
      }),
      getPlayerPosition: () => makeMockTime(4),
      getSelection: () => [{ nodeId: 'clip-1' }, { nodeId: 'clip-2' }],
    };
    installMockGlobals({
      app: {
        project: {
          path: 'D:\\Projects\\Demo.prproj',
          activeSequence: seq,
        },
      },
    });
    expect(getSequenceSnapshotInfoAction()).toEqual({
      hasProject: true,
      hasSequence: true,
      sequenceID: 'seq-42',
      sequenceName: 'Main Edit',
      width: 1080,
      height: 1920,
      frameRate: 24,
      pixelAspectNum: 1,
      pixelAspectDen: 1,
      projectPath: 'D:\\Projects\\Demo.prproj',
      playheadTicks: String(4 * TICKS_PER_SEC),
      playheadSeconds: 4,
      hasSelection: true,
      selectedCount: 2,
    });

    // String PAR formats: '10:11' and '1.333'
    const seqStrPar = {
      ...seq,
      getSettings: () => ({
        videoFrameWidth: 720,
        videoFrameHeight: 480,
        videoFrameRate: { ticks: String(Math.round(TICKS_PER_SEC / 29.97)), seconds: 1 / 29.97 },
        videoPixelAspectRatio: '10:11',
      }),
    };
    installMockGlobals({
      app: { project: { path: 'D:\\Projects\\DV.prproj', activeSequence: seqStrPar } },
    });
    const dvSnap = getSequenceSnapshotInfoAction();
    expect(dvSnap.pixelAspectNum).toBe(10);
    expect(dvSnap.pixelAspectDen).toBe(11);

    const seqDecPar = {
      ...seq,
      getSettings: () => ({
        videoFrameWidth: 1440,
        videoFrameHeight: 1080,
        videoFrameRate: { ticks: String(Math.round(TICKS_PER_SEC / 30)), seconds: 1 / 30 },
        videoPixelAspectRatio: '1.333',
      }),
    };
    installMockGlobals({
      app: { project: { path: 'D:\\Projects\\HDV.prproj', activeSequence: seqDecPar } },
    });
    const hdvSnap = getSequenceSnapshotInfoAction();
    expect(hdvSnap.pixelAspectNum).toBeCloseTo(1.333, 3);
    expect(hdvSnap.pixelAspectDen).toBe(1);
  });

  it('returns structured NO_SEQUENCE errors without calling alert()', () => {
    const alertSpy = vi.fn();
    (globalThis as Record<string, unknown>).alert = alertSpy;
    try {
      installMockGlobals({
        app: { project: { activeSequence: null } },
      });
      const res = executeValetToolAction(JSON.stringify({ toolId: 'fill-frame' }));
      expect(res.ok).toBe(false);
      expect(res.toolId).toBe('fill-frame');
      expect(res.code).toBe('NO_SEQUENCE');
      expect(typeof res.message).toBe('string');
      expect(alertSpy).not.toHaveBeenCalled();
    } finally {
      delete (globalThis as Record<string, unknown>).alert;
    }
  });

  it('executes fill-frame, anchor-center, remove-ease, marker, and stagger-clips cleanly', () => {
    const posProp = makeProp([0.5, 0.5]);
    const scaleProp = makeProp(100);
    const scaleWProp = makeProp(100);
    const uniformProp = makeProp(true);
    const rotProp = makeProp(0);
    const anchorProp = makeProp([0.25, 0.25]);
    const easeProp = makeProp(0, {
      keys: [
        { ticks: '0', value: 0, interp: 5 },
        { ticks: String(TICKS_PER_SEC), value: 100, interp: 5 },
      ],
    });

    const clip1: any = {
      nodeId: 'c1',
      name: 'Clip 1',
      mediaType: 'Video',
      start: makeMockTime(2),
      end: makeMockTime(6),
      inPoint: makeMockTime(0),
      outPoint: makeMockTime(4),
      projectItem: {
        getFootageInterpretation: () => ({ width: 1920, height: 1080 }),
      },
      components: withNumItems([
        {
          matchName: 'AE.ADBE Motion',
          displayName: 'Motion',
          properties: withNumItems([posProp, scaleProp, scaleWProp, uniformProp, rotProp, anchorProp]),
        },
        {
          matchName: 'AE.ADBE Opacity',
          displayName: 'Opacity',
          properties: withNumItems([easeProp]),
        },
      ]),
      move: vi.fn((t: { ticks: string; seconds: number }) => {
        const curS = Number(clip1.start.ticks);
        const curE = Number(clip1.end.ticks);
        const delta = Number(t.ticks);
        clip1.start = { ticks: String(curS + delta), seconds: (curS + delta) / TICKS_PER_SEC };
        clip1.end = { ticks: String(curE + delta), seconds: (curE + delta) / TICKS_PER_SEC };
        return 0;
      }),
    };

    const clip2: any = {
      nodeId: 'c2',
      name: 'Clip 2',
      mediaType: 'Video',
      start: makeMockTime(2),
      end: makeMockTime(5),
      components: withNumItems([]),
      move: vi.fn((t: { ticks: string; seconds: number }) => {
        const curS = Number(clip2.start.ticks);
        const curE = Number(clip2.end.ticks);
        const delta = Number(t.ticks);
        clip2.start = { ticks: String(curS + delta), seconds: (curS + delta) / TICKS_PER_SEC };
        clip2.end = { ticks: String(curE + delta), seconds: (curE + delta) / TICKS_PER_SEC };
        return 0;
      }),
    };

    const createdMarkers: Array<{ time: number; colorIndex?: number; name?: string }> = [];
    const seq = {
      sequenceID: 'seq-1',
      name: 'Vertical Seq',
      frameSizeHorizontal: 1080,
      frameSizeVertical: 1920,
      timebase: String(TICKS_PER_FRAME_30),
      getSettings: () => ({
        videoFrameWidth: 1080,
        videoFrameHeight: 1920,
        videoFrameRate: { ticks: String(TICKS_PER_FRAME_30), seconds: 1 / 30 },
      }),
      getPlayerPosition: () => makeMockTime(3),
      getSelection: () => [clip1, clip2],
      videoTracks: withNumTracks([
        { clips: withNumItems([clip1]) },
        { clips: withNumItems([clip2]) },
      ]),
      audioTracks: withNumTracks([]),
      markers: {
        createMarker: (sec: number) => {
          const rec: { time: number; colorIndex?: number; name?: string; setColorByIndex: (i: number) => void } = {
            time: sec,
            setColorByIndex: (idx: number) => {
              rec.colorIndex = idx;
            },
          };
          createdMarkers.push(rec);
          return rec;
        },
      },
    };

    installMockGlobals({
      app: { project: { activeSequence: seq } },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    // 1. fill-frame (cover 1920x1080 -> 1080x1920 = 177.777...%)
    const fillRes = executeValetToolAction({ toolId: 'fill-frame' });
    expect(fillRes.ok).toBe(true);
    expect(scaleProp.getValue()).toBeCloseTo((1920 / 1080) * 100, 4);

    // 1b. fill-frame alt (fitInside = 56.25%)
    const fitRes = executeValetToolAction({ toolId: 'fill-frame', variant: 'alt' });
    expect(fitRes.ok).toBe(true);
    expect(scaleProp.getValue()).toBeCloseTo(56.25, 4);

    // 2. anchor-center: anchor was [0.25, 0.25], target [0.5, 0.5], scale=56.25%
    scaleProp.setValue(100);
    const ancRes = executeValetToolAction({ toolId: 'anchor-center' });
    expect(ancRes.ok).toBe(true);
    expect(anchorProp.getValue()).toEqual([0.5, 0.5]);
    expect((posProp.getValue() as number[])[0]).toBeCloseTo(0.75, 6);
    expect((posProp.getValue() as number[])[1]).toBeCloseTo(0.75, 6);

    // 3. remove-ease: sets all keyframes to linear (0, true)
    const easeRes = executeValetToolAction({ toolId: 'remove-ease' });
    expect(easeRes.ok).toBe(true);
    expect(easeProp.setInterpolationTypeAtKey).toHaveBeenCalledTimes(2);
    expect(easeProp.setInterpolationTypeAtKey).toHaveBeenCalledWith(expect.any(Object), 0, true);

    // 4. marker with colorIndex
    const mkRes = executeValetToolAction({ toolId: 'marker', colorIndex: 3, markerName: 'Beat' });
    expect(mkRes.ok).toBe(true);
    expect(createdMarkers).toHaveLength(1);
    expect(createdMarkers[0].time).toBe(3);
    expect(createdMarkers[0].colorIndex).toBe(3);
    expect(createdMarkers[0].name).toBe('Beat');

    // 5. stagger-clips by 4 frames
    const stagRes = executeValetToolAction({ toolId: 'stagger-clips', frames: 4 });
    expect(stagRes.ok).toBe(true);
    expect(Number(clip1.start.ticks)).toBe(2 * TICKS_PER_SEC);
    expect(Number(clip2.start.ticks)).toBe(2 * TICKS_PER_SEC + 4 * TICKS_PER_FRAME_30);
  });

  it('executes freeze-frame (shift clipboard-only vs default insert & alt until clip end)', () => {
    const virtualFiles = new Set<string>();
    const insertedClips: Array<{ path: string; startTicks: string; trackIndex: number }> = [];
    const rootChildren = withNumItems<any>([]);

    function createBinObj(name: string) {
      const ch = withNumItems<any>([]);
      return {
        name,
        type: 2,
        children: ch,
        createBin: (sub: string) => {
          const b = createBinObj(sub);
          ch.push(b);
          return b;
        },
      };
    }

    const rootItem = createBinObj('Root');
    rootItem.children = rootChildren;
    rootItem.createBin = (sub: string) => {
      const b = createBinObj(sub);
      rootChildren.push(b);
      return b;
    };

    const existingClip = {
      nodeId: 'bg-clip',
      start: makeMockTime(1),
      end: makeMockTime(10),
    };

    const v0Clips = withNumItems<any>([existingClip]);
    const v1Clips = withNumItems<any>([]);

    const videoTracks = withNumTracks<any>([
      {
        clips: v0Clips,
        overwriteClip: (item: any, startTicks: string) => {
          insertedClips.push({ path: item.getMediaPath(), startTicks, trackIndex: 0 });
        },
      },
      {
        clips: v1Clips,
        overwriteClip: (item: any, startTicks: string) => {
          const placed = {
            nodeId: 'freeze-placed',
            start: { ticks: startTicks, seconds: Number(startTicks) / TICKS_PER_SEC },
            end: { ticks: startTicks, seconds: Number(startTicks) / TICKS_PER_SEC },
          };
          v1Clips.push(placed);
          insertedClips.push({ path: item.getMediaPath(), startTicks, trackIndex: 1 });
        },
      },
    ]);

    const seq = {
      sequenceID: 'seq-frz',
      name: 'Freeze Seq',
      timebase: String(TICKS_PER_FRAME_30),
      getSettings: () => ({ videoFrameRate: { ticks: String(TICKS_PER_FRAME_30) } }),
      getPlayerPosition: () => makeMockTime(4),
      getSelection: () => [],
      videoTracks,
      audioTracks: withNumTracks([]),
    };

    const qeSeq = {
      CTI: { timecode: '00:00:04:00' },
      exportFramePNG: (_tc: string, basePath: string) => {
        virtualFiles.add(`${basePath}.png`);
        return true;
      },
    };

    const freezeInOutCalls: Array<{ fn: string; time: unknown; mediaType: unknown }> = [];
    installMockGlobals({
      app: {
        enableQE: () => {},
        project: {
          rootItem,
          activeSequence: seq,
          importFiles: (paths: string[], _sup: boolean, bin: any) => {
            for (const p of paths) {
              bin.children.push({
                name: path.basename(p),
                type: 1,
                getMediaPath: () => p,
                setInPoint: (t: unknown, mt: unknown) => {
                  freezeInOutCalls.push({ fn: 'in', time: t, mediaType: mt });
                  expect(Number(t)).toBe(0);
                },
                setOutPoint: (t: unknown, mt: unknown) => {
                  freezeInOutCalls.push({ fn: 'out', time: t, mediaType: mt });
                  expect(typeof t).toBe('string');
                  expect(Number(t)).toBeGreaterThan(1000000);
                },
              });
            }
            return true;
          },
        },
      },
      qe: { project: { getActiveSequence: () => qeSeq } },
      File: function (p: string) {
        return {
          get exists() {
            return virtualFiles.has(p);
          },
          get length() {
            return virtualFiles.has(p) ? 128 : 0;
          },
          parent: { exists: true, create: () => true },
          copy: () => true,
          remove: () => virtualFiles.delete(p),
        };
      },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    // Shift variant: clipboardOnly without timeline insertion
    const shiftRes = executeValetToolAction({
      toolId: 'freeze-frame',
      variant: 'shift',
      outputPath: 'D:\\Temp\\freeze-shift.png',
    });
    expect(shiftRes).toEqual({
      ok: true,
      toolId: 'freeze-frame',
      data: { pngPath: 'D:\\Temp\\freeze-shift.png', clipboardOnly: true },
    });
    expect(insertedClips).toHaveLength(0);

    // Default variant: imports to Albert/Frames & inserts 0.5s on V2
    const defRes = executeValetToolAction({
      toolId: 'freeze-frame',
      outputPath: 'D:\\Temp\\freeze-def.png',
    });
    expect(defRes.ok).toBe(true);
    expect(freezeInOutCalls.some((c) => c.fn === 'out' && Number(c.time) === Math.round(0.5 * TICKS_PER_SEC))).toBe(true);
    expect(insertedClips).toHaveLength(1);
    expect(insertedClips[0].trackIndex).toBe(1);
    expect(v1Clips[0].end.seconds - v1Clips[0].start.seconds).toBeCloseTo(0.5, 4);

    // Alt variant: inserts until end of clip under playhead (10 - 4 = 6s)
    v1Clips.length = 0; // clear V2 for clean alt check
    const altRes = executeValetToolAction({
      toolId: 'freeze-frame',
      variant: 'alt',
      outputPath: 'D:\\Temp\\freeze-alt.png',
    });
    expect(altRes.ok).toBe(true);
    expect(v1Clips[0].end.seconds - v1Clips[0].start.seconds).toBeCloseTo(6, 4);
  });

  it('executes adj-layer/solid via Albert/Itens bin reuse and new-seq 9:16 alt swap', () => {
    let importCalls = 0;
    const inserted: Array<{ name: string; startTicks: string; trackIndex: number }> = [];
    const synthInOutCalls: Array<{ fn: string; time: unknown }> = [];

    function createBinObj(name: string) {
      const ch = withNumItems<any>([]);
      return {
        name,
        type: 2,
        children: ch,
        createBin: (sub: string) => {
          const b = createBinObj(sub);
          ch.push(b);
          return b;
        },
      };
    }

    const rootItem = createBinObj('Root');
    const v0Clips = withNumItems<any>([
      { nodeId: 'sel-1', start: makeMockTime(5), end: makeMockTime(8) },
    ]);
    const v1Clips = withNumItems<any>([]);

    let curSettings = {
      videoFrameWidth: 1920,
      videoFrameHeight: 1080,
      videoFrameRate: { ticks: String(TICKS_PER_FRAME_30) },
    };

    const clonedSeq: any = {
      sequenceID: 'seq-cloned',
      name: 'Cloned Seq',
      getSettings: () => ({ ...curSettings }),
      setSettings: (next: typeof curSettings) => {
        curSettings = { ...next };
      },
    };

    const seq: any = {
      sequenceID: 'seq-main',
      name: 'Main Seq',
      frameSizeHorizontal: 1920,
      frameSizeVertical: 1080,
      timebase: String(TICKS_PER_FRAME_30),
      getSettings: () => ({ ...curSettings }),
      getPlayerPosition: () => makeMockTime(1),
      getSelection: () => [v0Clips[0]],
      videoTracks: withNumTracks([
        {
          clips: v0Clips,
          overwriteClip: () => {},
        },
        {
          clips: v1Clips,
          overwriteClip: (item: any, startTicks: string) => {
            const placed = {
              nodeId: `placed-${inserted.length}`,
              start: { ticks: startTicks, seconds: Number(startTicks) / TICKS_PER_SEC },
              end: { ticks: startTicks, seconds: Number(startTicks) / TICKS_PER_SEC },
            };
            v1Clips.push(placed);
            inserted.push({ name: item.name, startTicks, trackIndex: 1 });
          },
        },
      ]),
      audioTracks: withNumTracks([]),
      clone: () => clonedSeq,
    };

    const project: any = {
      rootItem,
      activeSequence: seq,
      sequences: Object.assign([seq], { numSequences: 1 }),
      importFiles: (paths: string[], _sup: boolean, bin: any) => {
        importCalls++;
        const subBin = createBinObj(path.basename(paths[0]));
        subBin.children.push({
          name: 'Albert Adjustment 1920x1080',
          type: 1,
          getMediaPath: () => '1112293707',
          setInPoint: (t: unknown) => {
            synthInOutCalls.push({ fn: 'in', time: t });
            expect(Number(t)).toBe(0);
          },
          setOutPoint: (t: unknown) => {
            synthInOutCalls.push({ fn: 'out', time: t });
            expect(typeof t).toBe('string');
            expect(Number(t)).toBeGreaterThan(1000000);
          },
        });
        bin.children.push(subBin);
        return true;
      },
    };

    installMockGlobals({
      app: { project },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    // Missing syntheticPrprojPath -> structured error
    const errRes = executeValetToolAction({ toolId: 'adj-layer' });
    expect(errRes).toMatchObject({ ok: false, toolId: 'adj-layer', code: 'MISSING_SYNTHETIC_PRPROJ' });

    // Valid adj-layer import & insert spanning selection [5, 8)
    const adj1 = executeValetToolAction({
      toolId: 'adj-layer',
      syntheticPrprojPath: 'C:\\Cache\\adjustment-1920x1080-30-adj.prproj',
    });
    expect(adj1.ok).toBe(true);
    expect(synthInOutCalls.some((c) => c.fn === 'out' && Number(c.time) === 3 * TICKS_PER_SEC)).toBe(true);
    expect(importCalls).toBe(1);
    expect(inserted).toHaveLength(1);
    expect(inserted[0].trackIndex).toBe(1);
    expect(Number(inserted[0].startTicks)).toBe(5 * TICKS_PER_SEC);
    expect(v1Clips[0].end.seconds).toBeCloseTo(8, 4);

    // Repeat call with same .prproj reuses existing item in Albert/Itens without re-importing!
    v1Clips.length = 0;
    const adj2 = executeValetToolAction({
      toolId: 'adj-layer',
      syntheticPrprojPath: 'C:\\Cache\\adjustment-1920x1080-30-adj.prproj',
    });
    expect(adj2.ok).toBe(true);
    expect(importCalls).toBe(1);

    // new-seq with variant 'alt' swaps 1920x1080 -> 1080x1920
    const newSeqRes = executeValetToolAction({ toolId: 'new-seq', variant: 'alt' });
    expect(newSeqRes.ok).toBe(true);
    expect(curSettings.videoFrameWidth).toBe(1080);
    expect(curSettings.videoFrameHeight).toBe(1920);
  });

  it('executes solid, text-mogrt, paste-image, nest, flip (toggle H/V), and close-gaps cleanly', () => {
    function createBinObj(name: string) {
      const ch = withNumItems<any>([]);
      return {
        name,
        type: 2,
        children: ch,
        createBin: (sub: string) => {
          const b = createBinObj(sub);
          ch.push(b);
          return b;
        },
      };
    }

    const rootItem = createBinObj('Root');
    const motionScaleProp = makeProp(50);
    const createdMogrt = {
      nodeId: 'mgt-1',
      start: makeMockTime(4),
      end: makeMockTime(8),
      components: withNumItems([
        {
          matchName: 'AE.ADBE Motion',
          displayName: 'Motion',
          properties: withNumItems([makeProp([0.5, 0.5]), motionScaleProp]),
        },
      ]),
    };

    const clipComponents = withNumItems<any>([
      {
        matchName: 'AE.ADBE Motion',
        displayName: 'Motion',
        properties: withNumItems([makeProp([0.5, 0.5]), makeProp(100)]),
      },
    ]);

    const c1: any = {
      nodeId: 'v-1',
      name: 'V1.mp4',
      mediaType: 'Video',
      start: makeMockTime(0),
      end: makeMockTime(2),
      components: clipComponents,
    };
    const c2: any = {
      nodeId: 'v-2',
      name: 'V2.mp4',
      mediaType: 'Video',
      start: makeMockTime(5),
      end: makeMockTime(7),
      components: withNumItems<any>([]),
    };

    const v0Clips = withNumItems<any>([c1, c2]);
    const v1Clips = withNumItems<any>([]);
    const videoTracks = withNumTracks<any>([
      {
        clips: v0Clips,
        overwriteClip: () => {},
      },
      {
        clips: v1Clips,
        overwriteClip: (item: any, startTicks: string) => {
          v1Clips.push({
            nodeId: `ins-${v1Clips.length}`,
            name: item.name,
            start: { ticks: startTicks, seconds: Number(startTicks) / TICKS_PER_SEC },
            end: { ticks: startTicks, seconds: Number(startTicks) / TICKS_PER_SEC },
          });
        },
      },
    ]);
    const audioTracks = withNumTracks<any>([{ clips: withNumItems<any>([]) }]);

    let currentSel: any[] = [c1];
    let removedAudioTrackCount = 0;
    let seqInPt = 1.5;
    let seqOutPt = 9.5;
    const seqInHistory: number[] = [];
    const seqOutHistory: number[] = [];
    const removedClips: string[] = [];
    const seqOverwriteCalls: Array<{ item: any; ticks: string; v: number; a: number }> = [];
    const setSelectionHistory: any[][] = [];

    const nestedProjectItem = { name: 'Nested 01', type: 1 };
    const subSeqObj = { sequenceID: 'nested-1', name: 'Nested 01', projectItem: nestedProjectItem };

    const seq: any = {
      sequenceID: 'seq-tools',
      name: 'Tools Seq',
      timebase: String(TICKS_PER_FRAME_30),
      getSettings: () => ({ videoFrameRate: { ticks: String(TICKS_PER_FRAME_30) } }),
      getPlayerPosition: () => makeMockTime(4),
      getSelection: () => currentSel,
      setSelection: (items: any[]) => {
        setSelectionHistory.push(items);
        currentSel = items;
      },
      getInPoint: () => seqInPt,
      getOutPoint: () => seqOutPt,
      setInPoint: (v: number) => {
        seqInPt = Number(v);
        seqInHistory.push(seqInPt);
      },
      setOutPoint: (v: number) => {
        seqOutPt = Number(v);
        seqOutHistory.push(seqOutPt);
      },
      videoTracks,
      audioTracks,
      importMGT: (_p: string, _t: string, _v: number, _a: number) => createdMogrt,
      overwriteClip: (item: any, timeObj: { ticks: string; seconds: number }, v: number, a: number) => {
        seqOverwriteCalls.push({ item, ticks: timeObj.ticks, v, a });
        const placed = {
          nodeId: 'nested-placed-clip',
          name: item.name,
          start: { ticks: timeObj.ticks, seconds: timeObj.seconds },
          end: makeMockTime(timeObj.seconds + 2),
        };
        videoTracks[v].clips.push(placed);
        return placed;
      },
      createSubsequence: (ignore: boolean) => {
        expect(ignore).toBe(true);
        // Simulate Premiere switching active sequence to the newly created subsequence
        (globalThis as any).app.project.activeSequence = subSeqObj;
        return subSeqObj;
      },
    };
    c1.remove = () => {
      removedClips.push('v-1');
      const idx = v0Clips.indexOf(c1);
      if (idx >= 0) v0Clips.splice(idx, 1);
    };

    const qeClip = {
      name: 'V1.mp4',
      start: makeMockTime(0),
      get numComponents() {
        return clipComponents.length;
      },
      getComponentAt: (idx: number) => {
        const dc = clipComponents[idx];
        return dc
          ? {
              name: dc.displayName,
              matchName: dc.matchName,
              remove: () => {
                clipComponents.splice(idx, 1);
              },
            }
          : null;
      },
      addVideoEffect: (fx: { name: string; matchName: string }) => {
        clipComponents.push({
          displayName: fx.name,
          matchName: fx.matchName,
          properties: withNumItems([]),
          remove: () => {
            const idx = clipComponents.findIndex((x: any) => x.matchName === fx.matchName);
            if (idx >= 0) clipComponents.splice(idx, 1);
          },
        });
      },
    };

    const qeSeq = {
      addTracks: (v: number, _vi: number, a: number) => {
        for (let i = 0; i < v; i++) videoTracks.push({ clips: withNumItems<any>([]) });
        for (let i = 0; i < a; i++) audioTracks.push({ clips: withNumItems<any>([]) });
      },
      removeAudioTrack: () => {
        removedAudioTrackCount++;
        if (audioTracks.length > 1) audioTracks.pop();
      },
      getVideoTrackAt: () => ({ numItems: 1, getItemAt: () => qeClip }),
    };

    const pasteInOutCalls: Array<{ fn: string; time: unknown; mediaType: unknown }> = [];
    installMockGlobals({
      app: {
        enableQE: () => {},
        project: {
          rootItem,
          activeSequence: seq,
          importFiles: (paths: string[], _sup: boolean, bin: any) => {
            for (const p of paths) {
              bin.children.push({
                name: path.basename(p),
                type: 1,
                getMediaPath: () => p,
                setInPoint: (t: unknown, mt: unknown) => {
                  pasteInOutCalls.push({ fn: 'in', time: t, mediaType: mt });
                  expect(Number(t)).toBe(0);
                },
                setOutPoint: (t: unknown, mt: unknown) => {
                  pasteInOutCalls.push({ fn: 'out', time: t, mediaType: mt });
                  expect(typeof t).toBe('string');
                  expect(Number(t)).toBeGreaterThan(1000000);
                },
              });
            }
            return true;
          },
        },
      },
      qe: {
        project: {
          getActiveSequence: () => qeSeq,
          getVideoEffectByName: (n: string, byMatch?: boolean) => {
            if (byMatch && (n === 'AE.ADBE Horizontal Flip' || n === 'AE.ADBE Vertical Flip')) {
              return {
                name: n === 'AE.ADBE Vertical Flip' ? 'Vertical Flip' : 'Horizontal Flip',
                matchName: n,
              };
            }
            if (n === 'Horizontal Flip') return { name: 'Horizontal Flip', matchName: 'AE.ADBE Horizontal Flip' };
            if (n === 'Vertical Flip') return { name: 'Vertical Flip', matchName: 'AE.ADBE Vertical Flip' };
            return null;
          },
          getVideoEffectList: (byMatch?: boolean) =>
            byMatch
              ? ['AE.ADBE Horizontal Flip', 'AE.ADBE Vertical Flip']
              : ['Horizontal Flip', 'Vertical Flip'],
        },
      },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    // solid
    const solidRes = executeValetToolAction({
      toolId: 'solid',
      syntheticPrprojPath: 'C:\\Cache\\solid-1920x1080-30-ffffff.prproj',
    });
    expect(solidRes.ok).toBe(true);

    // text-mogrt missing path error + valid insert with temp audio cleanup & scale fix
    expect(executeValetToolAction({ toolId: 'text-mogrt' })).toMatchObject({
      ok: false,
      toolId: 'text-mogrt',
      code: 'MISSING_MOGRT_PATH',
    });
    const mgtRes = executeValetToolAction({
      toolId: 'text-mogrt',
      mogrtPath: 'D:\\Assets\\Text.mogrt',
    });
    expect(mgtRes.ok).toBe(true);
    expect(removedAudioTrackCount).toBe(1);
    expect(motionScaleProp.getValue()).toBe(100);

    // paste-image
    v1Clips.length = 0;
    const pasteRes = executeValetToolAction({
      toolId: 'paste-image',
      pngPath: 'D:\\Temp\\Albert\\Clipboard\\clip-1.png',
    });
    expect(pasteRes.ok).toBe(true);
    expect(pasteInOutCalls.some((c) => c.fn === 'out' && Number(c.time) === 5 * TICKS_PER_SEC)).toBe(true);
    expect(v1Clips).toHaveLength(1);
    expect(v1Clips[0].end.seconds - v1Clips[0].start.seconds).toBeCloseTo(5, 4);

    // flip: toggle Horizontal Flip ON, then OFF, then Vertical Flip ON
    currentSel = [c1];
    const flipOn = executeValetToolAction({ toolId: 'flip' });
    expect(flipOn.ok).toBe(true);
    expect(clipComponents.some((c: any) => c.matchName === 'AE.ADBE Horizontal Flip')).toBe(true);

    const flipOff = executeValetToolAction({ toolId: 'flip' });
    expect(flipOff.ok).toBe(true);
    expect(clipComponents.some((c: any) => c.matchName === 'AE.ADBE Horizontal Flip')).toBe(false);

    const flipVert = executeValetToolAction({ toolId: 'flip', variant: 'alt' });
    expect(flipVert.ok).toBe(true);
    expect(clipComponents.some((c: any) => c.matchName === 'AE.ADBE Vertical Flip')).toBe(true);

    // nest: sets In/Out to clip span [0, 2], removes original clip, overwrites sub.projectItem at V0/A0, restores activeSequence & In/Out
    const nestRes = executeValetToolAction({ toolId: 'nest' });
    expect(nestRes.ok).toBe(true);
    expect(seqInHistory).toEqual([0, 1.5]);
    expect(seqOutHistory).toEqual([2, 9.5]);
    expect(seqInPt).toBe(1.5);
    expect(seqOutPt).toBe(9.5);
    expect(removedClips).toContain('v-1');
    expect(seqOverwriteCalls).toHaveLength(1);
    expect(seqOverwriteCalls[0].item).toBe(nestedProjectItem);
    expect(Number(seqOverwriteCalls[0].ticks)).toBe(0);
    expect(seqOverwriteCalls[0].v).toBe(0);
    expect(seqOverwriteCalls[0].a).toBe(0);
    expect((globalThis as any).app.project.activeSequence).toBe(seq);
    expect(setSelectionHistory[setSelectionHistory.length - 1][0].nodeId).toBe('nested-placed-clip');

    currentSel = [];
    expect(executeValetToolAction({ toolId: 'nest' })).toMatchObject({
      ok: false,
      toolId: 'nest',
      code: 'NO_SELECTION',
    });

    // close-gaps: selection empty returns NO_SELECTION; alt closes whole sequence (c2 shifts 5 -> 2)
    expect(executeValetToolAction({ toolId: 'close-gaps' })).toMatchObject({
      ok: false,
      toolId: 'close-gaps',
      code: 'NO_SELECTION',
    });
    const closeAllRes = executeValetToolAction({ toolId: 'close-gaps', variant: 'alt' });
    expect(closeAllRes.ok).toBe(true);
    expect(c2.start.seconds).toBeCloseTo(2, 4);
    expect(c2.end.seconds).toBeCloseTo(4, 4);
  });

  it('covers review regressions: nest unset In/Out clear, shiftClipByTicks move failure & right-shift end-before-start, duplicate-name QE match & mixed flip error, marker alt, anchorCorner + animated Position, placement modes, and linked close-gaps', () => {
    // 1. shiftClipByTicks fallback when move() returns non-zero / false AND right-shift past oldEnd sets end before start
    const setterOrder: string[] = [];
    let sClipStart = makeMockTime(0);
    let sClipEnd = makeMockTime(0.05); // 50ms clip, shifting right by 4 frames (~133ms) > oldEnd!
    const failingMoveClip: any = {
      nodeId: 'mv-1',
      name: 'ShortClip',
      mediaType: 'Video',
      get start() {
        return sClipStart;
      },
      set start(v: any) {
        setterOrder.push('start');
        // Enforce Premiere invariant: start must not exceed current end!
        expect(Number(v.ticks)).toBeLessThanOrEqual(Number(sClipEnd.ticks));
        sClipStart = v;
      },
      get end() {
        return sClipEnd;
      },
      set end(v: any) {
        setterOrder.push('end');
        sClipEnd = v;
      },
      move: vi.fn(() => -1), // Non-zero Premiere error -> must fall through!
    };
    const anchorClip: any = {
      nodeId: 'mv-0',
      name: 'AnchorClip',
      mediaType: 'Video',
      start: makeMockTime(0),
      end: makeMockTime(1),
      move: vi.fn(() => false),
    };
    const staggerSeq = {
      sequenceID: 'seq-shift',
      timebase: String(TICKS_PER_FRAME_30),
      getSettings: () => ({ videoFrameRate: { ticks: String(TICKS_PER_FRAME_30) } }),
      getSelection: () => [anchorClip, failingMoveClip],
      videoTracks: withNumTracks([
        { clips: withNumItems([anchorClip]) },
        { clips: withNumItems([failingMoveClip]) },
      ]),
      audioTracks: withNumTracks([]),
    };
    installMockGlobals({
      app: { project: { activeSequence: staggerSeq } },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });
    const stagFallback = executeValetToolAction({ toolId: 'stagger-clips', frames: 4 });
    expect(stagFallback.ok).toBe(true);
    expect(failingMoveClip.move).toHaveBeenCalledTimes(1);
    expect(setterOrder).toEqual(['end', 'start']);
    expect(Number(sClipStart.ticks)).toBe(4 * TICKS_PER_FRAME_30);

    // 2. findQeItemForClip disambiguates same-named clips by timestamp, localized Virar horizontalmente, and mixed Flip missing-effect error
    const firstComps = withNumItems<any>([
      { matchName: 'AE.ADBE Horizontal Flip', displayName: 'Horizontal Flip', properties: withNumItems([]) },
    ]);
    const secondComps = withNumItems<any>([]);
    const dupA: any = {
      nodeId: 'dup-a',
      name: 'SameName.mp4',
      mediaType: 'Video',
      start: makeMockTime(0),
      end: makeMockTime(2),
      components: firstComps,
    };
    const dupB: any = {
      nodeId: 'dup-b',
      name: 'SameName.mp4',
      mediaType: 'Video',
      start: makeMockTime(5),
      end: makeMockTime(7),
      components: secondComps,
    };
    const qeDupItems = [
      {
        name: 'SameName.mp4',
        start: makeMockTime(0),
        addVideoEffect: () => {
          firstComps.push({ matchName: 'AE.ADBE Horizontal Flip', displayName: 'Virar horizontalmente' });
        },
      },
      {
        name: 'SameName.mp4',
        start: makeMockTime(5),
        addVideoEffect: (fx: any) => {
          secondComps.push({ matchName: fx.matchName, displayName: fx.name });
        },
      },
    ];
    let allowLocalizedFlip = true;
    const flipSeq = {
      sequenceID: 'seq-flip',
      getSelection: () => [dupB],
      videoTracks: withNumTracks([{ clips: withNumItems([dupA, dupB]) }]),
      audioTracks: withNumTracks([]),
    };
    installMockGlobals({
      app: { enableQE: () => {}, project: { activeSequence: flipSeq } },
      qe: {
        project: {
          getActiveSequence: () => ({
            getVideoTrackAt: () => ({ numItems: 2, getItemAt: (idx: number) => qeDupItems[idx] }),
          }),
          getVideoEffectByName: (name: string) => {
            if (allowLocalizedFlip && name === 'Virar horizontalmente') {
              return { name: 'Virar horizontalmente', matchName: 'AE.ADBE Horizontal Flip' };
            }
            return null;
          },
          getVideoEffectList: () => (allowLocalizedFlip ? ['Virar horizontalmente'] : []),
        },
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });
    const dupFlipRes = executeValetToolAction({ toolId: 'flip' });
    expect(dupFlipRes.ok).toBe(true);
    expect(firstComps).toHaveLength(1); // Must NOT hit first clip with same name!
    expect(secondComps).toHaveLength(1); // Must hit second clip at 5s!

    // Mixed toggle: dupA has Horizontal Flip (removed), dupC lacks it while effect lookup fails -> must return ok: false!
    allowLocalizedFlip = false;
    const dupC: any = {
      nodeId: 'dup-c',
      name: 'NoFlip.mp4',
      mediaType: 'Video',
      start: makeMockTime(8),
      end: makeMockTime(10),
      components: withNumItems<any>([]),
    };
    dupA.components[0].remove = () => {
      firstComps.splice(0, 1);
    };
    flipSeq.getSelection = () => [dupA, dupC];
    flipSeq.videoTracks = withNumTracks([{ clips: withNumItems([dupA, dupC]) }]);
    const mixedFail = executeValetToolAction({ toolId: 'flip' });
    expect(mixedFail.ok).toBe(false);
    expect(mixedFail.code).toBe('EFFECT_NOT_FOUND');

    // 3. anchor-center with anchorCorner + animated Position keyframes + marker alt + nest clearInAndOutPoints + placement modes + linked close-gaps
    const animPosProp = makeProp([0.5, 0.5], {
      keys: [
        { ticks: '0', value: [0.4, 0.5], interp: 0 },
        { ticks: String(TICKS_PER_SEC), value: [0.6, 0.5], interp: 0 },
      ],
    });
    const ancStaticProp = makeProp([0.5, 0.5]);
    const clipMarkersCreated: number[] = [];
    let clearedInOut = false;

    const animClip: any = {
      nodeId: 'anim-1',
      name: 'AnimClip',
      mediaType: 'Video',
      start: makeMockTime(10),
      end: makeMockTime(12),
      inPoint: makeMockTime(1.25),
      projectItem: {
        getMarkers: () => ({
          createMarker: (sec: number) => {
            clipMarkersCreated.push(sec);
            return { setColorByIndex: () => {} };
          },
        }),
      },
      components: withNumItems([
        {
          matchName: 'AE.ADBE Motion',
          displayName: 'Motion',
          properties: withNumItems([animPosProp, makeProp(100), makeProp(100), makeProp(true), makeProp(0), ancStaticProp]),
        },
      ]),
      remove: vi.fn(),
    };
    const linkedV1: any = {
      nodeId: 'lv1',
      start: makeMockTime(0),
      end: makeMockTime(1),
      getLinkedItems: () => [linkedV1, linkedA1],
    };
    const linkedA1: any = {
      nodeId: 'la1',
      start: makeMockTime(0),
      end: makeMockTime(2.5),
      getLinkedItems: () => [linkedV1, linkedA1],
    };
    const linkedV2: any = {
      nodeId: 'lv2',
      start: makeMockTime(4),
      end: makeMockTime(5),
      getLinkedItems: () => [linkedV2, linkedA2],
    };
    const linkedA2: any = {
      nodeId: 'la2',
      start: makeMockTime(4),
      end: makeMockTime(5),
      getLinkedItems: () => [linkedV2, linkedA2],
    };

    const v1AdvClips = withNumItems<any>([animClip]);
    const v2AdvClips = withNumItems<any>([]);
    const advVTracks = withNumTracks<any>([
      { clips: withNumItems([linkedV1, linkedV2]), overwriteClip: () => {} },
      {
        clips: v1AdvClips,
        overwriteClip: (item: any, startTicks: string) => {
          const pl = {
            nodeId: `p1-${v1AdvClips.length}`,
            name: item.name,
            start: { ticks: startTicks, seconds: Number(startTicks) / TICKS_PER_SEC },
            end: makeMockTime(Number(startTicks) / TICKS_PER_SEC + 5),
          };
          v1AdvClips.push(pl);
          return pl;
        },
      },
      {
        clips: v2AdvClips,
        overwriteClip: (item: any, startTicks: string) => {
          const pl = {
            nodeId: `p2-${v2AdvClips.length}`,
            name: item.name,
            start: { ticks: startTicks, seconds: Number(startTicks) / TICKS_PER_SEC },
            end: makeMockTime(Number(startTicks) / TICKS_PER_SEC + 5),
          };
          v2AdvClips.push(pl);
          return pl;
        },
      },
    ]);
    const advATracks = withNumTracks<any>([
      { clips: withNumItems([linkedA1, linkedA2]) },
    ]);
    const advRootBin: any = {
      name: 'Root',
      type: 2,
      children: withNumItems<any>([]),
      createBin: (n: string) => {
        const b: any = { name: n, type: 2, children: withNumItems<any>([]) };
        b.createBin = (sn: string) => {
          const sb = { name: sn, type: 2, children: withNumItems<any>([]) };
          b.children.push(sb);
          return sb;
        };
        advRootBin.children.push(b);
        return b;
      },
    };
    const advSeq: any = {
      sequenceID: 'seq-adv',
      timebase: String(TICKS_PER_FRAME_30),
      getSettings: () => ({ videoFrameRate: { ticks: String(TICKS_PER_FRAME_30) } }),
      getPlayerPosition: () => makeMockTime(0.5),
      getSelection: () => [animClip],
      setSelection: () => {},
      getInPoint: () => -1000,
      getOutPoint: () => -1000,
      setInPoint: () => {},
      setOutPoint: () => {},
      overwriteClip: (_item: any, timeObj: any, v: number) => {
        const pl = { nodeId: 'adv-nest', start: timeObj, end: timeObj };
        advVTracks[v].clips.push(pl);
        return pl;
      },
      createSubsequence: () => ({ sequenceID: 'sub-adv', name: 'Sub', projectItem: { name: 'Sub' } }),
      videoTracks: advVTracks,
      audioTracks: advATracks,
      markers: { createMarker: () => ({ setColorByIndex: () => {} }) },
    };
    installMockGlobals({
      app: {
        enableQE: () => {},
        project: {
          rootItem: advRootBin,
          activeSequence: advSeq,
          importFiles: (paths: string[], _sup: boolean, bin: any) => {
            for (const p of paths) {
              bin.children.push({
                name: path.basename(p),
                type: 1,
                getMediaPath: () => p,
                setInPoint: () => {},
                setOutPoint: () => {},
              });
            }
            return true;
          },
        },
      },
      qe: {
        project: {
          getActiveSequence: () => ({
            clearInAndOutPoints: () => {
              clearedInOut = true;
            },
          }),
        },
      },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    // anchor-center top-left moves anchor [0.5, 0.5] -> [0, 0] and shifts BOTH Position keyframes by [-0.5, -0.5]
    const ancAnimRes = executeValetToolAction({ toolId: 'anchor-center', anchorCorner: 'top-left' });
    expect(ancAnimRes.ok).toBe(true);
    expect(ancStaticProp.getValue()).toEqual([0, 0]);
    const kf0Val = animPosProp._keys.get('0')?.value as number[];
    expect(kf0Val[0]).toBeCloseTo(-0.1, 6);
    expect(kf0Val[1]).toBeCloseTo(0, 6);
    const kf1Val = animPosProp._keys.get(String(TICKS_PER_SEC))?.value as number[];
    expect(kf1Val[0]).toBeCloseTo(0.1, 6);
    expect(kf1Val[1]).toBeCloseTo(0, 6);

    // marker alt creates marker on selected clip's projectItem at clip.inPoint
    const mkAltRes = executeValetToolAction({ toolId: 'marker', variant: 'alt', colorIndex: 2 });
    expect(mkAltRes.ok).toBe(true);
    expect(clipMarkersCreated).toEqual([1.25]);

    // placement 'first-free' vs 'top' at playhead 0.5s (V0 busy [0,1], V1 free at [0.5,5.5) since animClip is at [10,12])
    advSeq.getSelection = () => [];
    const firstFreeRes = executeValetToolAction({
      toolId: 'paste-image',
      pngPath: 'D:\\Temp\\p1.png',
      placement: 'first-free',
    });
    expect(firstFreeRes.ok).toBe(true);
    expect((firstFreeRes.data as any).trackIndex).toBe(1);

    const topRes = executeValetToolAction({
      toolId: 'paste-image',
      pngPath: 'D:\\Temp\\p2.png',
      placement: 'top',
    });
    expect(topRes.ok).toBe(true);
    // V0 busy [0,1], V1 now has pasted [0.5, 5.5] -> top picks V2 (index 2)!
    expect((topRes.data as any).trackIndex).toBe(2);

    // nest with unset negative In/Out clears via qeSeq.clearInAndOutPoints()
    advSeq.getSelection = () => [animClip];
    const advNestRes = executeValetToolAction({ toolId: 'nest' });
    expect(advNestRes.ok).toBe(true);
    expect(clearedInOut).toBe(true);

    // close-gaps whole sequence preserves linked A/V sync via getLinkedItems()
    // linkedV1 [0,1], linkedA1 [0,2.5], linkedV2/A2 [4,5] -> gap is 4 - 2.5 = 1.5s -> moves both to [2.5, 3.5]!
    const linkedCloseRes = executeValetToolAction({ toolId: 'close-gaps', variant: 'alt' });
    expect(linkedCloseRes.ok).toBe(true);
    expect(linkedV2.start.seconds).toBeCloseTo(2.5, 4);
    expect(linkedA2.start.seconds).toBeCloseTo(2.5, 4);
  });

  it('handles nest activeSequence switch before clearInAndOutPoints and fresh getLinkedItems wrapper objects in close-gaps and stagger-clips', () => {
    // 1. nest when seq has unset In/Out (-1000) and createSubsequence switches activeSequence to sub
    let clearedOnParent = false;
    let clearedOnSub = false;
    const parentClip: any = {
      nodeId: 'p-clip-1',
      name: 'Clip',
      mediaType: 'Video',
      start: makeMockTime(1),
      end: makeMockTime(3),
      remove: vi.fn(),
    };
    const parentVTrack = { clips: withNumItems([parentClip]) };
    const subSeq: any = {
      sequenceID: 'sub-seq-1',
      name: 'Nested Sub',
      projectItem: { name: 'Nested Sub', type: 1 },
    };
    const parentSeq: any = {
      sequenceID: 'parent-seq-1',
      name: 'Parent Seq',
      timebase: String(TICKS_PER_FRAME_30),
      getSettings: () => ({ videoFrameRate: { ticks: String(TICKS_PER_FRAME_30) } }),
      getSelection: () => [parentClip],
      setSelection: () => {},
      getInPoint: () => -1000,
      getOutPoint: () => -1000,
      setInPoint: () => {},
      setOutPoint: () => {},
      videoTracks: withNumTracks([parentVTrack]),
      audioTracks: withNumTracks([{ clips: withNumItems([]) }]),
      overwriteClip: (_item: any, timeObj: any, v: number) => {
        const pl = { nodeId: 'placed-sub', start: timeObj, end: makeMockTime(timeObj.seconds + 2) };
        if (v === 0) parentVTrack.clips.push(pl);
        return pl;
      },
      createSubsequence: () => {
        (globalThis as any).app.project.activeSequence = subSeq;
        return subSeq;
      },
    };
    const projectObj: any = {
      activeSequence: parentSeq,
      sequences: Object.assign([parentSeq, subSeq], { numSequences: 2 }),
    };

    installMockGlobals({
      app: { enableQE: () => {}, project: projectObj },
      qe: {
        project: {
          getActiveSequence: () => {
            if (projectObj.activeSequence === parentSeq) {
              return {
                clearInAndOutPoints: () => {
                  clearedOnParent = true;
                },
              };
            }
            return {
              clearInAndOutPoints: () => {
                clearedOnSub = true;
              },
            };
          },
        },
      },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    const nestOrderRes = executeValetToolAction({ toolId: 'nest' });
    expect(nestOrderRes.ok).toBe(true);
    expect(clearedOnParent).toBe(true);
    expect(clearedOnSub).toBe(false);
    expect(projectObj.activeSequence).toBe(parentSeq);

    // 2. close-gaps and stagger-clips with fresh wrapper objects returned by getLinkedItems()
    function makeShiftedClip(nodeId: string, mediaType: string, startSec: number, endSec: number) {
      let curS = makeMockTime(startSec);
      let curE = makeMockTime(endSec);
      const moveCalls: number[] = [];
      return {
        nodeId,
        mediaType,
        get start() {
          return curS;
        },
        get end() {
          return curE;
        },
        moveCalls,
        move: (t: { ticks: string; seconds: number }) => {
          moveCalls.push(Number(t.ticks));
          const nextS = Number(curS.ticks) + Number(t.ticks);
          const nextE = Number(curE.ticks) + Number(t.ticks);
          curS = { ticks: String(nextS), seconds: nextS / TICKS_PER_SEC };
          curE = { ticks: String(nextE), seconds: nextE / TICKS_PER_SEC };
          return 0;
        },
      };
    }

    const cv1: any = makeShiftedClip('cv1', 'Video', 0, 1);
    const ca1: any = makeShiftedClip('ca1', 'Audio', 0, 2.5);
    const cv2: any = makeShiftedClip('cv2', 'Video', 4, 5);
    const ca2: any = makeShiftedClip('ca2', 'Audio', 4, 5);

    // Fresh wrapper copies (distinct references, matching nodeId!)
    const wrap = (c: any) => ({
      nodeId: c.nodeId,
      mediaType: c.mediaType,
      get start() {
        return c.start;
      },
      get end() {
        return c.end;
      },
      move: c.move,
    });

    cv1.getLinkedItems = () => [wrap(cv1), wrap(ca1)];
    ca1.getLinkedItems = () => [wrap(cv1), wrap(ca1)];
    cv2.getLinkedItems = () => [wrap(cv2), wrap(ca2)];
    ca2.getLinkedItems = () => [wrap(cv2), wrap(ca2)];

    const linkSeq: any = {
      sequenceID: 'seq-wrap',
      timebase: String(TICKS_PER_FRAME_30),
      getSettings: () => ({ videoFrameRate: { ticks: String(TICKS_PER_FRAME_30) } }),
      getSelection: () => [cv1, ca1, cv2, ca2],
      videoTracks: withNumTracks([{ clips: withNumItems([cv1, cv2]) }]),
      audioTracks: withNumTracks([{ clips: withNumItems([ca1, ca2]) }]),
    };

    installMockGlobals({
      app: { project: { activeSequence: linkSeq } },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    // close-gaps whole sequence: gap before cv2/ca2 is 4 - 2.5 = 1.5s -> moves both to 2.5s
    const cgWrapRes = executeValetToolAction({ toolId: 'close-gaps', variant: 'alt' });
    expect(cgWrapRes.ok).toBe(true);
    expect(cv2.start.seconds).toBeCloseTo(2.5, 4);
    expect(ca2.start.seconds).toBeCloseTo(2.5, 4);

    // stagger-clips by 3 frames on [cv1, ca1, cv2, ca2] where getLinkedItems returns fresh wrappers!
    // Reset positions to 0s and 0s so both pairs start at 0s -> pair 1 stays at 0, pair 2 moves +3 frames once
    const sv1: any = makeShiftedClip('sv1', 'Video', 0, 1);
    const sa1: any = makeShiftedClip('sa1', 'Audio', 0, 1);
    const sv2: any = makeShiftedClip('sv2', 'Video', 0, 1);
    const sa2: any = makeShiftedClip('sa2', 'Audio', 0, 1);
    sv1.getLinkedItems = () => [wrap(sv1), wrap(sa1)];
    sa1.getLinkedItems = () => [wrap(sv1), wrap(sa1)];
    sv2.getLinkedItems = () => [wrap(sv2), wrap(sa2)];
    sa2.getLinkedItems = () => [wrap(sv2), wrap(sa2)];

    linkSeq.getSelection = () => [sv1, sa1, sv2, sa2];
    linkSeq.videoTracks = withNumTracks([
      { clips: withNumItems([sv1]) },
      { clips: withNumItems([sv2]) },
    ]);
    linkSeq.audioTracks = withNumTracks([
      { clips: withNumItems([sa1]) },
      { clips: withNumItems([sa2]) },
    ]);

    const stagWrapRes = executeValetToolAction({ toolId: 'stagger-clips', frames: 3 });
    expect(stagWrapRes.ok).toBe(true);
    expect(sv1.moveCalls).toEqual([]);
    expect(sa1.moveCalls).toEqual([]);
    expect(sv2.moveCalls).toEqual([3 * TICKS_PER_FRAME_30]);
    expect(sa2.moveCalls).toEqual([3 * TICKS_PER_FRAME_30]);
    expect(Number(sv1.start.ticks)).toBe(0);
    expect(Number(sa1.start.ticks)).toBe(0);
    expect(Number(sv2.start.ticks)).toBe(3 * TICKS_PER_FRAME_30);
    expect(Number(sa2.start.ticks)).toBe(3 * TICKS_PER_FRAME_30);
  });

  it('registers ./valetToolsHost inside built dist/jsx/albert-ppro.jsx', () => {
    const jsxPath = path.resolve('dist/jsx/albert-ppro.jsx');
    expect(fs.existsSync(jsxPath)).toBe(true);
    const code = fs.readFileSync(jsxPath, 'utf8');
    expect(code).toContain('"./valetToolsHost"');
  });
});
