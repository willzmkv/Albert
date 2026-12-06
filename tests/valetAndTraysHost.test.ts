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
import {
  buildTrayCaptureFromSequence,
  captureTraySelectionAction,
  dropBricksTrayAction,
  exportTrayPayloadToFileAction,
  insertTraySelectionAction,
  planTrayTrackPlacementEs3,
  resolveTransitionCutAnchorTicks,
} from '../src/jsx/traysHost';
import * as cepBridge from '../src/client/cepBridge';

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

  it('registers ./hostUtils, ./valetToolsHost and ./traysHost inside built dist/jsx/albert-ppro.jsx', () => {
    const jsxPath = path.resolve('dist/jsx/albert-ppro.jsx');
    expect(fs.existsSync(jsxPath)).toBe(true);
    const code = fs.readFileSync(jsxPath, 'utf8');
    expect(code).toContain('"./hostUtils"');
    expect(code).toContain('"./valetToolsHost"');
    expect(code).toContain('"./traysHost"');
  });
});

describe('traysHost pure helpers and Premiere host actions', () => {
  it('buildTrayCaptureFromSequence throws structured NO_SEQUENCE and NO_SELECTION errors', () => {
    expect(() => buildTrayCaptureFromSequence(null)).toThrow(/NO_SEQUENCE/);

    const emptySeq = {
      sequenceID: 'seq-empty',
      getSelection: () => [],
      videoTracks: withNumTracks([]),
      audioTracks: withNumTracks([]),
    };
    expect(() => buildTrayCaptureFromSequence(emptySeq)).toThrow(/NO_SELECTION/);
  });

  it('buildTrayCaptureFromSequence deduplicates selection, groups linked A/V wrappers, classifies kinds, and captures effects', () => {
    const glowBrightness = makeProp(2.5);
    const blurAmt = makeProp(14);
    const motionScale = makeProp(125);
    const volLevel = makeProp(-6);

    const vMain: any = {
      nodeId: 'clip-v1',
      name: 'Interview.mp4',
      mediaType: 'Video',
      start: makeMockTime(5),
      end: makeMockTime(9),
      inPoint: makeMockTime(1),
      outPoint: makeMockTime(5),
      disabled: false,
      projectItem: {
        name: 'Interview.mp4',
        getMediaPath: () => 'D:\\Media\\Interview.mp4',
      },
      components: withNumItems([
        {
          matchName: 'AE.ADBE Motion',
          displayName: 'Motion',
          properties: withNumItems([makeProp([0.5, 0.5]), motionScale]),
        },
        {
          matchName: 'AE.S_Glow',
          displayName: 'S_Glow',
          properties: withNumItems([Object.assign(glowBrightness, { displayName: 'Brightness' })]),
        },
      ]),
    };

    const aMain: any = {
      nodeId: 'clip-a1',
      name: 'Interview.mp4',
      mediaType: 'Audio',
      start: makeMockTime(5),
      end: makeMockTime(9),
      inPoint: makeMockTime(1),
      outPoint: makeMockTime(5),
      projectItem: {
        name: 'Interview.mp4',
        getMediaPath: () => 'D:\\Media\\Interview.mp4',
      },
      components: withNumItems([
        {
          matchName: 'ADBE Volume',
          displayName: 'Volume',
          properties: withNumItems([Object.assign(volLevel, { displayName: 'Level' })]),
        },
      ]),
    };

    // Extra audio clip in the same link group (must not duplicate (linkGroupId, isAudio))
    const aExtraLinked: any = {
      nodeId: 'clip-a1-ch2',
      name: 'Interview.mp4',
      mediaType: 'Audio',
      start: makeMockTime(5),
      end: makeMockTime(9),
      inPoint: makeMockTime(1),
      outPoint: makeMockTime(5),
      projectItem: {
        name: 'Interview.mp4',
        getMediaPath: () => 'D:\\Media\\Interview.mp4',
      },
      components: withNumItems([]),
    };

    // Return fresh wrapper objects from getLinkedItems()
    const wrapClip = (c: any) => ({
      nodeId: c.nodeId,
      mediaType: c.mediaType,
      start: c.start,
      end: c.end,
    });
    vMain.getLinkedItems = () => [wrapClip(vMain), wrapClip(aMain), wrapClip(aExtraLinked)];
    aMain.getLinkedItems = () => [wrapClip(vMain), wrapClip(aMain), wrapClip(aExtraLinked)];
    aExtraLinked.getLinkedItems = () => [wrapClip(vMain), wrapClip(aMain), wrapClip(aExtraLinked)];

    const adjClip: any = {
      nodeId: 'clip-adj',
      name: 'Adjustment Layer',
      mediaType: 'Video',
      isAdjustmentLayer: true,
      start: makeMockTime(6),
      end: makeMockTime(10),
      inPoint: makeMockTime(0),
      outPoint: makeMockTime(4),
      projectItem: {
        name: 'Adjustment Layer',
        getMediaPath: () => '1112293707',
      },
      components: withNumItems([
        {
          matchName: 'AE.ADBE Gaussian Blur 2',
          displayName: 'Gaussian Blur',
          properties: withNumItems([Object.assign(blurAmt, { displayName: 'Blurriness' })]),
        },
      ]),
    };

    const mogrtClip: any = {
      nodeId: 'clip-mgt',
      name: 'LowerThird',
      mediaType: 'Video',
      start: makeMockTime(7),
      end: makeMockTime(11),
      inPoint: makeMockTime(0),
      outPoint: makeMockTime(4),
      getMGTComponent: () => ({ properties: withNumItems([]) }),
      projectItem: {
        name: 'LowerThird.mogrt',
        getMediaPath: () => 'D:\\Mogrts\\LowerThird.mogrt',
      },
      components: withNumItems([]),
    };

    const solidClip: any = {
      nodeId: 'clip-solid',
      name: 'Blue Matte',
      mediaType: 'Video',
      colorHex: '#3D8BFF',
      start: makeMockTime(8),
      end: makeMockTime(10),
      inPoint: makeMockTime(0),
      outPoint: makeMockTime(2),
      projectItem: {
        name: 'Blue Matte',
        getMediaPath: () => '1129270354',
      },
      components: withNumItems([]),
    };

    const stillClip: any = {
      nodeId: 'clip-still',
      name: 'Logo.png',
      mediaType: 'Video',
      start: makeMockTime(5),
      end: makeMockTime(7),
      inPoint: makeMockTime(0),
      outPoint: makeMockTime(2),
      projectItem: {
        name: 'Logo.png',
        getMediaPath: () => 'D:\\Graphics\\Logo.png',
      },
      components: withNumItems([]),
    };

    const nestedClip: any = {
      nodeId: 'clip-nest',
      name: 'Intro Comp',
      mediaType: 'Video',
      start: makeMockTime(9),
      end: makeMockTime(11),
      inPoint: makeMockTime(0),
      outPoint: makeMockTime(2),
      projectItem: {
        name: 'Intro Comp',
        isSequence: () => true,
        getMediaPath: () => '',
      },
      components: withNumItems([]),
    };

    // Duplicate selection wrapper sharing nodeId 'clip-v1'
    const dupVMainWrapper = wrapClip(vMain);

    const seq = {
      sequenceID: 'seq-cap',
      name: 'Edit 01',
      frameSizeHorizontal: 1920,
      frameSizeVertical: 1080,
      timebase: String(TICKS_PER_FRAME_30),
      getSettings: () => ({
        videoFrameWidth: 1920,
        videoFrameHeight: 1080,
        videoFrameRate: { ticks: String(TICKS_PER_FRAME_30) },
      }),
      getSelection: () => [
        vMain,
        dupVMainWrapper,
        aMain,
        aExtraLinked,
        adjClip,
        mogrtClip,
        solidClip,
        stillClip,
        nestedClip,
      ],
      videoTracks: withNumTracks([
        { clips: withNumItems([vMain]) }, // V1 (index 0)
        { clips: withNumItems([adjClip, solidClip]) }, // V2 (index 1)
        { clips: withNumItems([mogrtClip, stillClip, nestedClip]) }, // V3 (index 2)
      ]),
      audioTracks: withNumTracks([
        { clips: withNumItems([]) }, // A1 (index 0)
        { clips: withNumItems([aMain, aExtraLinked]) }, // A2 (index 1)
      ]),
    };

    const capture = buildTrayCaptureFromSequence(seq, null, { name: 'Hero Stack' });
    expect(capture.name).toBe('Hero Stack');
    expect(capture.savedStartTicks).toBe(String(5 * TICKS_PER_SEC));
    expect(capture.totalDurationTicks).toBe(String(6 * TICKS_PER_SEC)); // 5s..11s
    expect(capture.videoClipCount).toBe(6);
    expect(capture.audioClipCount).toBe(1); // aExtraLinked dropped due to same (linkGroupId, isAudio)
    expect(capture.clips).toHaveLength(7);

    const byId = Object.fromEntries(capture.clips.map((c: any) => [c.id, c]));
    expect(byId['clip-v1'].kind).toBe('video');
    expect(byId['clip-v1'].isAudio).toBe(false);
    expect(byId['clip-v1'].startOffsetTicks).toBe('0');
    expect(byId['clip-v1'].durationTicks).toBe(String(4 * TICKS_PER_SEC));
    expect(byId['clip-v1'].inPointTicks).toBe(String(1 * TICKS_PER_SEC));
    expect(byId['clip-v1'].outPointTicks).toBe(String(5 * TICKS_PER_SEC));
    expect(byId['clip-v1'].videoTrackOffset).toBe(0);
    expect(byId['clip-v1'].linkGroupId).toBe('link-1');
    expect(byId['clip-v1'].mediaPath).toBe('D:\\Media\\Interview.mp4');
    expect(byId['clip-v1'].enabled).toBe(true);
    expect(byId['clip-v1'].effects).toHaveLength(2);
    expect(byId['clip-v1'].effects[1].effectName).toBe('S_Glow');
    expect(byId['clip-v1'].effects[1].matchName).toBe('AE.S_Glow');
    expect(byId['clip-v1'].effects[1].properties[0].value).toBe(2.5);

    expect(byId['clip-a1'].kind).toBe('audio');
    expect(byId['clip-a1'].isAudio).toBe(true);
    expect(byId['clip-a1'].linkGroupId).toBe('link-1');
    expect(byId['clip-a1'].audioTrackOffset).toBe(0); // min audio track was 1 -> 1-1 = 0
    expect(byId['clip-a1'].effects[0].effectName).toBe('Volume');
    expect(byId['clip-a1'].effects[0].isAudio).toBe(true);

    expect(byId['clip-adj'].kind).toBe('adjustment');
    expect(byId['clip-adj'].videoTrackOffset).toBe(1);
    expect(byId['clip-adj'].startOffsetTicks).toBe(String(1 * TICKS_PER_SEC));
    expect(byId['clip-adj'].syntheticSpec).toEqual({
      kind: 'adjustment',
      width: 1920,
      height: 1080,
    });
    expect(byId['clip-adj'].effects[0].effectName).toBe('Gaussian Blur');

    expect(byId['clip-mgt'].kind).toBe('mogrt');
    expect(byId['clip-mgt'].mogrtPath).toBe('D:\\Mogrts\\LowerThird.mogrt');
    expect(byId['clip-mgt'].videoTrackOffset).toBe(2);

    expect(byId['clip-solid'].kind).toBe('solid');
    expect(byId['clip-solid'].syntheticSpec).toEqual({
      kind: 'solid',
      colorHex: '#3D8BFF',
      width: 1920,
      height: 1080,
    });

    expect(byId['clip-still'].kind).toBe('still');
    expect(byId['clip-still'].mediaPath).toBe('D:\\Graphics\\Logo.png');

    expect(byId['clip-nest'].kind).toBe('nested');
  });

  it('planTrayTrackPlacementEs3 mirrors stack-up vs overwrite, relative offsets, and extra tracks', () => {
    const stackRes = planTrayTrackPlacementEs3({
      clips: [
        { id: 'v1', isAudio: false, startOffsetSec: 0, durationSec: 3, videoTrackOffset: 0, audioTrackOffset: 0 },
        { id: 'v2', isAudio: false, startOffsetSec: 1, durationSec: 2, videoTrackOffset: 2, audioTrackOffset: 0 },
        { id: 'a1', isAudio: true, startOffsetSec: 0, durationSec: 3, videoTrackOffset: 0, audioTrackOffset: 0 },
      ],
      anchorTimeSec: 5,
      baseVideoTrack: 0,
      baseAudioTrack: 0,
      collisionMode: 'stack-up',
      existingVideoTracks: [
        [{ start: 4, end: 7 }], // V1 busy -> forces videoShift >= 1
        [{ start: 0, end: 2 }], // V2 free at [5,8], V4 (1+2=3) free
      ],
      existingAudioTracks: [
        [{ start: 5, end: 9 }], // A1 busy -> forces audioShift = 1
      ],
    });

    expect(stackRes).toEqual({
      videoShift: 1,
      audioShift: 1,
      resolvedVideoTracks: { v1: 1, v2: 3 },
      resolvedAudioTracks: { a1: 1 },
      neededExtraVideoTracks: 2,
      neededExtraAudioTracks: 1,
    });

    const overwriteRes = planTrayTrackPlacementEs3({
      clips: [
        { id: 'v1', isAudio: false, startOffsetSec: 0, durationSec: 3, videoTrackOffset: 0, audioTrackOffset: 0 },
        { id: 'v2', isAudio: false, startOffsetSec: 0, durationSec: 3, videoTrackOffset: 1, audioTrackOffset: 0 },
      ],
      anchorTimeSec: 5,
      baseVideoTrack: 0,
      baseAudioTrack: 0,
      collisionMode: 'overwrite',
      existingVideoTracks: [[{ start: 0, end: 10 }]],
      existingAudioTracks: [],
    });
    expect(overwriteRes).toEqual({
      videoShift: 0,
      audioShift: 0,
      resolvedVideoTracks: { v1: 0, v2: 1 },
      resolvedAudioTracks: {},
      neededExtraVideoTracks: 1,
      neededExtraAudioTracks: 0,
    });

    // Empty and zero-duration clips
    expect(
      planTrayTrackPlacementEs3({
        clips: [{ id: 'z1', isAudio: false, startOffsetSec: 0, durationSec: 0, videoTrackOffset: 0, audioTrackOffset: 0 }],
        anchorTimeSec: 0,
        baseVideoTrack: 0,
        baseAudioTrack: 0,
        collisionMode: 'stack-up',
        existingVideoTracks: [[{ start: 0, end: 10 }]],
        existingAudioTracks: [],
      }),
    ).toEqual({
      videoShift: 0,
      audioShift: 0,
      resolvedVideoTracks: { z1: 0 },
      resolvedAudioTracks: {},
      neededExtraVideoTracks: 0,
      neededExtraAudioTracks: 0,
    });
  });

  it('captureTraySelectionAction and exportTrayPayloadToFileAction return inline or write UTF-8 file with safe close()', () => {
    const alertSpy = vi.fn();
    (globalThis as Record<string, unknown>).alert = alertSpy;
    try {
      installMockGlobals({ app: { project: { activeSequence: null } } });
      const errRes = captureTraySelectionAction();
      expect(errRes).toMatchObject({ ok: false, code: 'NO_SEQUENCE' });
      expect(alertSpy).not.toHaveBeenCalled();

      expect(exportTrayPayloadToFileAction({})).toMatchObject({
        ok: false,
        code: 'MISSING_OUTPUT_PATH',
      });

      const clip = {
        nodeId: 'cap-1',
        name: 'Broll.mp4',
        mediaType: 'Video',
        start: makeMockTime(2),
        end: makeMockTime(5),
        inPoint: makeMockTime(0),
        outPoint: makeMockTime(3),
        projectItem: { name: 'Broll.mp4', getMediaPath: () => 'D:\\Media\\Broll.mp4' },
        components: withNumItems([]),
      };
      const seq = {
        sequenceID: 'seq-exp',
        getSelection: () => [clip],
        videoTracks: withNumTracks([{ clips: withNumItems([clip]) }]),
        audioTracks: withNumTracks([]),
      };

      const writtenFiles = new Map<string, string>();
      const closeCalls: string[] = [];
      let failNextWrite = false;

      installMockGlobals({
        app: { project: { activeSequence: seq } },
        File: function (p: string) {
          let buf = '';
          return {
            get exists() {
              return writtenFiles.has(p);
            },
            parent: { exists: true, create: () => true },
            encoding: '',
            open: () => true,
            write: (txt: string) => {
              if (failNextWrite) throw new Error('disk full');
              buf += txt;
              writtenFiles.set(p, buf);
              return true;
            },
            read: () => writtenFiles.get(p) || '',
            close: () => {
              closeCalls.push(p);
            },
          };
        },
      });

      // Inline capture
      const inlineRes = captureTraySelectionAction({ name: 'Inline Tray' });
      expect(inlineRes.ok).toBe(true);
      expect((inlineRes.capture as any).name).toBe('Inline Tray');
      expect((inlineRes.capture as any).clips).toHaveLength(1);

      // File export via exportTrayPayloadToFileAction
      const outPath = 'D:\\Temp\\tray-payload.json';
      const expRes = exportTrayPayloadToFileAction({ outputFilePath: outPath, name: 'File Tray' });
      expect(expRes).toEqual({
        ok: true,
        outputFilePath: outPath,
        clipCount: 1,
        videoClipCount: 1,
        audioClipCount: 0,
        totalDurationTicks: String(3 * TICKS_PER_SEC),
        savedStartTicks: String(2 * TICKS_PER_SEC),
      });
      expect(JSON.parse(writtenFiles.get(outPath)!).name).toBe('File Tray');
      expect(closeCalls).toContain(outPath);

      // Write failure still calls close() and returns structured error
      failNextWrite = true;
      closeCalls.length = 0;
      const failRes = exportTrayPayloadToFileAction({ outputFilePath: 'D:\\Temp\\fail.json' });
      expect(failRes.ok).toBe(false);
      expect(failRes.code).toBe('FILE_WRITE_FAILED');
      expect(closeCalls).toContain('D:\\Temp\\fail.json');
    } finally {
      delete (globalThis as Record<string, unknown>).alert;
    }
  });

  it('insertTraySelectionAction inserts with stack-up collision avoidance, ProjectItem path reuse, Trays/<Profile> bin import, MOGRT importMGT, trim-to-selection, effects apply, and file cleanup control', () => {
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
    const existingBin = rootItem.createBin('Footage');
    const existingInOutCalls: Array<{ fn: string; time: unknown; mediaType: unknown }> = [];
    const existingMediaItem = {
      name: 'ExistingClip.mp4',
      type: 1,
      getMediaPath: () => 'D:\\Media\\ExistingClip.mp4',
      setInPoint: (t: unknown, mt: unknown) => {
        existingInOutCalls.push({ fn: 'in', time: t, mediaType: mt });
      },
      setOutPoint: (t: unknown, mt: unknown) => {
        existingInOutCalls.push({ fn: 'out', time: t, mediaType: mt });
      },
    };
    existingBin.children.push(existingMediaItem);

    const occupiedBgClip = {
      nodeId: 'bg-v1',
      name: 'Background.mp4',
      mediaType: 'Video',
      start: makeMockTime(10),
      end: makeMockTime(14),
    };

    // Selected clip spanning [10, 12) (2s span) to test trim-to-selection!
    const selSpanClip = {
      nodeId: 'sel-span',
      name: 'Guide',
      mediaType: 'Video',
      start: makeMockTime(10),
      end: makeMockTime(12),
    };

    const v0Clips = withNumItems<any>([occupiedBgClip]);
    const v1Clips = withNumItems<any>([selSpanClip]);
    const a0Clips = withNumItems<any>([]);

    let nextPlacedId = 1;
    function makeTrackObj(clipsArr: any[]) {
      return {
        clips: clipsArr,
        overwriteClip: (item: any, startTicks: string) => {
          const id = `placed-${nextPlacedId++}`;
          const newClip: any = {
            nodeId: id,
            name: item.name,
            start: { ticks: startTicks, seconds: Number(startTicks) / TICKS_PER_SEC },
            end: { ticks: startTicks, seconds: Number(startTicks) / TICKS_PER_SEC },
            components: withNumItems<any>([]),
          };
          clipsArr.push(newClip);
          // Return a distinct wrapper to verify wrapper-safe lookup!
          return { nodeId: id, start: newClip.start };
        },
      };
    }

    const videoTracks = withNumTracks<any>([makeTrackObj(v0Clips), makeTrackObj(v1Clips)]);
    const audioTracks = withNumTracks<any>([makeTrackObj(a0Clips)]);
    const importedMogrts: Array<{ path: string; startTicks: string; vTrack: number; aTrack: number }> = [];
    const importedFileCalls: Array<{ paths: string[]; binName: string }> = [];
    let addTracksCalls = 0;

    const blurProp = makeProp(0);
    const glowProp = makeProp(0);
    const qeSeq: any = {
      addTracks: (v: number, _vi: number, a: number) => {
        addTracksCalls++;
        for (let i = 0; i < v; i++) videoTracks.push(makeTrackObj(withNumItems<any>([])));
        for (let i = 0; i < a; i++) audioTracks.push(makeTrackObj(withNumItems<any>([])));
      },
      removeAudioTrack: () => {
        if (audioTracks.length > 1) audioTracks.pop();
      },
      getVideoTrackAt: (vIdx: number) => {
        const tr = videoTracks[vIdx];
        if (!tr) return null;
        return {
          numItems: tr.clips.length,
          getItemAt: (cIdx: number) => {
            const dc = tr.clips[cIdx];
            return dc
              ? {
                  name: dc.name,
                  start: dc.start,
                  addVideoEffect: (fx: { name: string; matchName: string }) => {
                    dc.components.push({
                      displayName: fx.name,
                      matchName: fx.matchName,
                      properties: withNumItems([
                        fx.matchName === 'AE.S_Glow'
                          ? Object.assign(glowProp, { displayName: 'Brightness' })
                          : Object.assign(blurProp, { displayName: 'Blurriness' }),
                      ]),
                    });
                  },
                }
              : null;
          },
        };
      },
      getAudioTrackAt: () => null,
    };

    const seq: any = {
      sequenceID: 'seq-ins',
      frameSizeHorizontal: 1920,
      frameSizeVertical: 1080,
      timebase: String(TICKS_PER_FRAME_30),
      getSettings: () => ({
        videoFrameWidth: 1920,
        videoFrameHeight: 1080,
        videoFrameRate: { ticks: String(TICKS_PER_FRAME_30) },
      }),
      getPlayerPosition: () => makeMockTime(10),
      getSelection: () => [selSpanClip],
      setSelection: () => {},
      videoTracks,
      audioTracks,
      importMGT: (mPath: string, sTicks: string, vIdx: number, aIdx: number) => {
        importedMogrts.push({ path: mPath, startTicks: sTicks, vTrack: vIdx, aTrack: aIdx });
        const mClip: any = {
          nodeId: `mgt-${nextPlacedId++}`,
          name: path.basename(mPath),
          start: { ticks: sTicks, seconds: Number(sTicks) / TICKS_PER_SEC },
          end: makeMockTime(Number(sTicks) / TICKS_PER_SEC + 5),
          components: withNumItems<any>([]),
        };
        videoTracks[vIdx].clips.push(mClip);
        return mClip;
      },
    };

    const trayPayload = {
      id: 'tray-1',
      name: 'Callout Bundle',
      folder: '',
      host: 'PPRO',
      savedStartTicks: '0',
      totalDurationTicks: String(4 * TICKS_PER_SEC),
      videoClipCount: 4,
      audioClipCount: 0,
      defaultInsertOptions: {
        action: 'insert',
        alignAt: 'playhead',
        durationMode: 'saved',
        trackPlacement: 'relative',
        collisionMode: 'stack-up',
      },
      clips: [
        {
          id: 'c-existing',
          clipName: 'ExistingClip.mp4',
          kind: 'video',
          isAudio: false,
          startOffsetTicks: '0',
          durationTicks: String(4 * TICKS_PER_SEC),
          inPointTicks: String(1 * TICKS_PER_SEC),
          outPointTicks: String(5 * TICKS_PER_SEC),
          videoTrackOffset: 0,
          audioTrackOffset: 0,
          mediaPath: 'D:\\Media\\ExistingClip.mp4',
          effects: [
            {
              effectName: 'S_Glow',
              matchName: 'AE.S_Glow',
              isAudio: false,
              properties: [{ paramIndex: 0, displayName: 'Brightness', kind: 'number', value: 3.2 }],
            },
          ],
        },
        {
          id: 'c-new-media',
          clipName: 'NewBroll.mp4',
          kind: 'video',
          isAudio: false,
          startOffsetTicks: String(1 * TICKS_PER_SEC),
          durationTicks: String(3 * TICKS_PER_SEC),
          inPointTicks: '0',
          outPointTicks: String(3 * TICKS_PER_SEC),
          videoTrackOffset: 1,
          audioTrackOffset: 0,
          mediaPath: 'D:\\Media\\NewBroll.mp4',
          effects: [],
        },
        {
          id: 'c-adj',
          clipName: 'Adjustment Layer',
          kind: 'adjustment',
          isAudio: false,
          startOffsetTicks: '0',
          durationTicks: String(4 * TICKS_PER_SEC),
          inPointTicks: '0',
          outPointTicks: String(4 * TICKS_PER_SEC),
          videoTrackOffset: 2,
          audioTrackOffset: 0,
          syntheticSpec: { kind: 'adjustment', width: 1920, height: 1080 },
          effects: [
            {
              effectName: 'Gaussian Blur',
              matchName: 'AE.ADBE Gaussian Blur 2',
              isAudio: false,
              properties: [{ paramIndex: 0, displayName: 'Blurriness', kind: 'number', value: 22 }],
            },
          ],
        },
        {
          id: 'c-mgt',
          clipName: 'Title.mogrt',
          kind: 'mogrt',
          isAudio: false,
          startOffsetTicks: '0',
          durationTicks: String(4 * TICKS_PER_SEC),
          inPointTicks: '0',
          outPointTicks: String(4 * TICKS_PER_SEC),
          videoTrackOffset: 3,
          audioTrackOffset: 0,
          mogrtPath: 'D:\\Mogrts\\Title.mogrt',
          effects: [],
        },
      ],
    };

    const tempFiles = new Map<string, string>([
      ['D:\\Temp\\keep-tray.json', JSON.stringify(trayPayload)],
      ['D:\\Temp\\del-tray.json', JSON.stringify(trayPayload)],
    ]);

    installMockGlobals({
      app: {
        enableQE: () => {},
        project: {
          rootItem,
          activeSequence: seq,
          importFiles: (paths: string[], _sup: boolean, bin: any) => {
            importedFileCalls.push({ paths, binName: bin.name });
            for (const p of paths) {
              if (/\.prproj$/i.test(p)) {
                const subBin = createBinObj(path.basename(p));
                subBin.children.push({
                  name: 'Albert Adjustment 1920x1080',
                  type: 1,
                  getMediaPath: () => '1112293707',
                  setInPoint: () => {},
                  setOutPoint: () => {},
                });
                bin.children.push(subBin);
              } else {
                bin.children.push({
                  name: path.basename(p),
                  type: 1,
                  getMediaPath: () => p,
                  setInPoint: () => {},
                  setOutPoint: () => {},
                });
              }
            }
            return true;
          },
        },
      },
      qe: {
        project: {
          getActiveSequence: () => qeSeq,
          getVideoEffectByName: (n: string, byMatch?: boolean) => {
            if (n === 'AE.S_Glow' || (!byMatch && n === 'S_Glow')) {
              return { name: 'S_Glow', matchName: 'AE.S_Glow' };
            }
            if (n === 'AE.ADBE Gaussian Blur 2' || (!byMatch && n === 'Gaussian Blur')) {
              return { name: 'Gaussian Blur', matchName: 'AE.ADBE Gaussian Blur 2' };
            }
            return null;
          },
          getVideoEffectList: (byMatch?: boolean) =>
            byMatch ? ['AE.S_Glow', 'AE.ADBE Gaussian Blur 2'] : ['S_Glow', 'Gaussian Blur'],
        },
      },
      File: function (p: string) {
        return {
          get exists() {
            return tempFiles.has(p);
          },
          encoding: '',
          open: () => true,
          read: () => tempFiles.get(p) || '',
          close: () => {},
          remove: () => tempFiles.delete(p),
        };
      },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    // Insert from file with deleteTempFile: false, trackPlacement: 'first-free', durationMode: 'trim-to-selection'
    // V0 busy [10,14), V1 busy [10,12) -> first free shift for baseVideoTrack=0 is shift=2 (tracks V2, V3, V4, V5)!
    const res1 = insertTraySelectionAction({
      trayFilePath: 'D:\\Temp\\keep-tray.json',
      deleteTempFile: false,
      profileName: 'Editorial',
      options: {
        action: 'insert',
        alignAt: 'playhead',
        durationMode: 'trim-to-selection',
        trackPlacement: 'first-free',
        collisionMode: 'stack-up',
      },
      syntheticPathsByKey: {
        'adjustment::1920:1080': 'C:\\Cache\\adjustment-1920x1080-30-adj.prproj',
      },
    });

    expect(res1.ok).toBe(true);
    expect(res1.mode).toBe('insert');
    expect(res1.insertedCount).toBe(4);
    expect(res1.skippedClips).toEqual([]);
    expect(tempFiles.has('D:\\Temp\\keep-tray.json')).toBe(true); // NOT deleted when deleteTempFile is false!

    // V1 (index 0) and V2 (index 1) must NOT be overwritten!
    expect(v0Clips).toHaveLength(1);
    expect(v1Clips).toHaveLength(1);
    expect(addTracksCalls).toBeGreaterThanOrEqual(1);
    expect(videoTracks.length).toBe(6);

    // ExistingClip.mp4 was reused from Footage bin (NOT in importFiles!) and trimmed to 2s ([1s, 3s] source)!
    const importedPathsFlat = importedFileCalls.flatMap((c) => c.paths);
    expect(importedPathsFlat).not.toContain('D:\\Media\\ExistingClip.mp4');
    expect(importedPathsFlat).toContain('D:\\Media\\NewBroll.mp4');
    expect(importedPathsFlat).toContain('C:\\Cache\\adjustment-1920x1080-30-adj.prproj');
    expect(importedFileCalls.every((c) => c.binName === 'Editorial')).toBe(true);

    // ExistingClip inPoint/outPoint passed in ticks & trimmed from 4s down to 2s ([1s, 3s])!
    expect(existingInOutCalls.some((c) => c.fn === 'in' && c.time === String(1 * TICKS_PER_SEC))).toBe(true);
    expect(existingInOutCalls.some((c) => c.fn === 'out' && c.time === String(3 * TICKS_PER_SEC))).toBe(true);

    // Effects applied onto placed clips on shifted tracks!
    expect(glowProp.getValue()).toBe(3.2);
    expect(blurProp.getValue()).toBe(22);

    // MOGRT imported at V5 (index 5) and trimmed to 2s!
    expect(importedMogrts).toHaveLength(1);
    expect(importedMogrts[0].vTrack).toBe(5);
    expect(videoTracks[5].clips[0].end.ticks).toBe(String(12 * TICKS_PER_SEC));

    // Verify deleteTempFile: true removes the temp file after parsing
    const res2 = insertTraySelectionAction({
      trayFilePath: 'D:\\Temp\\del-tray.json',
      deleteTempFile: true,
      syntheticPathsByKey: {
        'c-adj': 'C:\\Cache\\adjustment-1920x1080-30-adj.prproj',
      },
    });
    expect(res2.ok).toBe(true);
    expect(tempFiles.has('D:\\Temp\\del-tray.json')).toBe(false);
  });

  it('insertTraySelectionAction mode apply applies effects onto selected video/audio clips without inserting clips', () => {
    const targetGlowProp = makeProp(0);
    const targetVolProp = makeProp(0);

    const selV: any = {
      nodeId: 'sel-v',
      name: 'TargetV.mp4',
      mediaType: 'Video',
      start: makeMockTime(0),
      end: makeMockTime(4),
      components: withNumItems<any>([]),
    };
    const selA: any = {
      nodeId: 'sel-a',
      name: 'TargetA.wav',
      mediaType: 'Audio',
      start: makeMockTime(0),
      end: makeMockTime(4),
      components: withNumItems<any>([
        {
          matchName: 'ADBE Volume',
          displayName: 'Volume',
          properties: withNumItems([Object.assign(targetVolProp, { displayName: 'Level' })]),
        },
      ]),
    };

    const importFilesSpy = vi.fn();
    const overwriteSpy = vi.fn();

    const seq = {
      sequenceID: 'seq-apply',
      getSelection: () => [selV, selA],
      videoTracks: withNumTracks([{ clips: withNumItems([selV]), overwriteClip: overwriteSpy }]),
      audioTracks: withNumTracks([{ clips: withNumItems([selA]), overwriteClip: overwriteSpy }]),
    };
    const qeSeq = {
      getVideoTrackAt: () => ({
        numItems: 1,
        getItemAt: () => ({
          name: 'TargetV.mp4',
          start: makeMockTime(0),
          addVideoEffect: (fx: { name: string; matchName: string }) => {
            selV.components.push({
              displayName: fx.name,
              matchName: fx.matchName,
              properties: withNumItems([Object.assign(targetGlowProp, { displayName: 'Brightness' })]),
            });
          },
        }),
      }),
      getAudioTrackAt: () => ({
        numItems: 1,
        getItemAt: () => ({ name: 'TargetA.wav', start: makeMockTime(0) }),
      }),
    };

    installMockGlobals({
      app: {
        enableQE: () => {},
        project: {
          activeSequence: seq,
          importFiles: importFilesSpy,
        },
      },
      qe: {
        project: {
          getActiveSequence: () => qeSeq,
          getVideoEffectByName: (n: string) =>
            n === 'AE.S_Glow' || n === 'S_Glow' ? { name: 'S_Glow', matchName: 'AE.S_Glow' } : null,
          getVideoEffectList: (byMatch?: boolean) => (byMatch ? ['AE.S_Glow'] : ['S_Glow']),
        },
      },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
    });

    const applyRes = insertTraySelectionAction({
      options: { action: 'apply' },
      tray: {
        id: 'tray-apply',
        name: 'Apply FX',
        clips: [
          {
            id: 'tv1',
            clipName: 'SrcV',
            kind: 'video',
            isAudio: false,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            effects: [
              {
                effectName: 'S_Glow',
                matchName: 'AE.S_Glow',
                isAudio: false,
                properties: [{ paramIndex: 0, displayName: 'Brightness', kind: 'number', value: 4.5 }],
              },
              {
                effectName: 'MissingPlugin',
                matchName: 'AE.MissingPlugin',
                isAudio: false,
                properties: [],
              },
            ],
          },
          {
            id: 'ta1',
            clipName: 'SrcA',
            kind: 'audio',
            isAudio: true,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            effects: [
              {
                effectName: 'Volume',
                matchName: 'ADBE Volume',
                isAudio: true,
                properties: [{ paramIndex: 0, displayName: 'Level', kind: 'number', value: -9 }],
              },
            ],
          },
        ],
      },
    });

    expect(applyRes).toEqual({
      ok: true,
      mode: 'apply',
      appliedClips: 2,
      skippedComponents: ['MissingPlugin'],
    });
    expect(targetGlowProp.getValue()).toBe(4.5);
    expect(targetVolProp.getValue()).toBe(-9);
    expect(importFilesSpy).not.toHaveBeenCalled();
    expect(overwriteSpy).not.toHaveBeenCalled();
  });

  it('handles solid kind:color:W:H lookup, still/nested/audio/disabled clips, alignAt modes, overwrite mode, trim out-of-range skip, and stray linked partner cleanup', () => {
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
    const nestedItem = { name: 'Nested Comp', type: 1, isSequence: () => true };

    const v0Clips = withNumItems<any>([
      { nodeId: 'sel-guide', name: 'Guide', start: makeMockTime(20), end: makeMockTime(24) },
    ]);
    const v1Clips = withNumItems<any>([]);
    const a0Clips = withNumItems<any>([]);
    const a1Clips = withNumItems<any>([]);

    let nextId = 1;
    function makeTrack(arr: any[], spawnOpposite?: (placed: any, startTicks: string) => void) {
      return {
        clips: arr,
        overwriteClip: (item: any, startTicks: string) => {
          const placed: any = {
            nodeId: `p-${nextId++}`,
            name: item.name,
            start: { ticks: startTicks, seconds: Number(startTicks) / TICKS_PER_SEC },
            end: { ticks: startTicks, seconds: Number(startTicks) / TICKS_PER_SEC },
            components: withNumItems<any>([]),
            disabled: false,
            remove: () => {
              const i = arr.indexOf(placed);
              if (i >= 0) arr.splice(i, 1);
            },
          };
          arr.push(placed);
          if (spawnOpposite) spawnOpposite(placed, startTicks);
          return placed;
        },
      };
    }

    // Simulate Premiere auto-spawning a stray audio clip on A2 (index 1) when inserting video onto V1 (index 0)
    // AND a stray video clip on V2 (index 1) when inserting audio onto A1 (index 0)!
    const videoTracks = withNumTracks<any>([
      makeTrack(v0Clips, (placedV, startTicks) => {
        const strayA: any = {
          nodeId: `stray-a-${nextId++}`,
          name: placedV.name,
          mediaType: 'Audio',
          start: { ticks: startTicks, seconds: Number(startTicks) / TICKS_PER_SEC },
          end: { ticks: startTicks, seconds: Number(startTicks) / TICKS_PER_SEC },
          remove: () => {
            const idx = a1Clips.indexOf(strayA);
            if (idx >= 0) a1Clips.splice(idx, 1);
          },
        };
        a1Clips.push(strayA);
        placedV.getLinkedItems = () => [placedV, strayA];
      }),
      makeTrack(v1Clips),
    ]);

    const audioTracks = withNumTracks<any>([
      makeTrack(a0Clips, (placedA, startTicks) => {
        const strayV: any = {
          nodeId: `stray-v-${nextId++}`,
          name: placedA.name,
          mediaType: 'Video',
          start: { ticks: startTicks, seconds: Number(startTicks) / TICKS_PER_SEC },
          end: { ticks: startTicks, seconds: Number(startTicks) / TICKS_PER_SEC },
          remove: () => {
            const idx = v1Clips.indexOf(strayV);
            if (idx >= 0) v1Clips.splice(idx, 1);
          },
        };
        v1Clips.push(strayV);
        placedA.getLinkedItems = () => [placedA, strayV];
      }),
      makeTrack(a1Clips),
    ]);

    const seq = {
      sequenceID: 'seq-edge',
      frameSizeHorizontal: 1920,
      frameSizeVertical: 1080,
      getSettings: () => ({ videoFrameWidth: 1920, videoFrameHeight: 1080 }),
      getPlayerPosition: () => makeMockTime(2),
      getSelection: () => [v0Clips[0]],
      setSelection: () => {},
      videoTracks,
      audioTracks,
    };

    installMockGlobals({
      app: {
        enableQE: () => {},
        project: {
          rootItem,
          activeSequence: seq,
          sequences: Object.assign([{ name: 'Nested Comp', projectItem: nestedItem }], { numSequences: 1 }),
          importFiles: (paths: string[], _s: boolean, bin: any) => {
            for (const p of paths) {
              if (/\.prproj$/i.test(p)) {
                const sb = createBinObj(path.basename(p));
                sb.children.push({
                  name: 'Albert Solid #ff5500',
                  type: 1,
                  getMediaPath: () => '1129270354',
                });
                bin.children.push(sb);
              } else {
                bin.children.push({
                  name: path.basename(p),
                  type: 1,
                  getMediaPath: () => p,
                });
              }
            }
            return true;
          },
        },
      },
      qe: { project: { getActiveSequence: () => null } },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    // alignAt: 'selection-center' ([20,24] -> 22s), durationMode: 'trim-to-selection' (4s), collisionMode: 'overwrite', trackPlacement: 'relative'
    const res = insertTraySelectionAction({
      options: {
        action: 'insert',
        alignAt: 'selection-center',
        durationMode: 'trim-to-selection',
        trackPlacement: 'relative',
        collisionMode: 'overwrite',
      },
      syntheticPathsByKey: {
        'solid:#ff5500:1920:1080': 'C:\\Cache\\solid-1920x1080-30-ff5500.prproj',
      },
      tray: {
        id: 'tray-edge',
        name: 'Edge Tray',
        savedStartTicks: String(50 * TICKS_PER_SEC),
        clips: [
          {
            id: 'e-vid',
            clipName: 'Main.mp4',
            kind: 'video',
            isAudio: false,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mediaPath: 'D:\\Media\\Main.mp4',
            enabled: false,
            effects: [],
          },
          {
            id: 'e-aud',
            clipName: 'Sfx.wav',
            kind: 'audio',
            isAudio: true,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mediaPath: 'D:\\Audio\\Sfx.wav',
            effects: [],
          },
          {
            id: 'e-solid',
            clipName: 'Orange Solid',
            kind: 'solid',
            isAudio: false,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 1,
            audioTrackOffset: 0,
            syntheticSpec: { kind: 'solid', colorHex: '#FF5500', width: 1920, height: 1080 },
            effects: [],
          },
          {
            id: 'e-still',
            clipName: 'Badge.png',
            kind: 'still',
            isAudio: false,
            startOffsetTicks: String(1 * TICKS_PER_SEC),
            durationTicks: String(1 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(1 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mediaPath: 'D:\\Graphics\\Badge.png',
            effects: [],
          },
          {
            id: 'e-nest',
            clipName: 'Nested Comp',
            kind: 'nested',
            isAudio: false,
            startOffsetTicks: String(2 * TICKS_PER_SEC),
            durationTicks: String(1 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(1 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            effects: [],
          },
          {
            id: 'e-out-of-range',
            clipName: 'TooLate.mp4',
            kind: 'video',
            isAudio: false,
            startOffsetTicks: String(5 * TICKS_PER_SEC), // >= 4s selection span -> skipped!
            durationTicks: String(1 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(1 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mediaPath: 'D:\\Media\\TooLate.mp4',
            effects: [],
          },
        ],
      },
    });

    expect(res.ok).toBe(true);
    expect(res.mode).toBe('insert');
    expect(res.insertedCount).toBe(5);
    expect(res.skippedClips).toEqual(['TooLate.mp4']);

    // Stray audio on A2 (from Main.mp4) and stray video on V2 (from Sfx.wav) MUST be cleaned up!
    expect(a1Clips).toHaveLength(0);
    expect(v1Clips.some((c: any) => c.name === 'Sfx.wav')).toBe(false);

    // Anchor at selection-center = 22s; Main.mp4 disabled preserved!
    const mainPlaced = v0Clips.find((c: any) => c.name === 'Main.mp4');
    expect(mainPlaced.start.ticks).toBe(String(22 * TICKS_PER_SEC));
    expect(mainPlaced.disabled).toBe(true);

    // Badge.png placed at 22 + 1 = 23s; Nested Comp placed at 22 + 2 = 24s; Orange Solid on V2!
    const badgePlaced = v0Clips.find((c: any) => c.name === 'Badge.png');
    expect(badgePlaced.start.ticks).toBe(String(23 * TICKS_PER_SEC));
    const nestPlaced = v0Clips.find((c: any) => c.name === 'Nested Comp');
    expect(nestPlaced.start.ticks).toBe(String(24 * TICKS_PER_SEC));
    expect(v1Clips.some((c: any) => c.name === 'Albert Solid #ff5500')).toBe(true);

    // alignAt: 'saved-time' places at savedStartTicks (50s), and alignAt: 'selection-start' places at 20s!
    const savedTimeRes = insertTraySelectionAction({
      options: { alignAt: 'saved-time', collisionMode: 'overwrite' },
      tray: {
        id: 'tray-saved',
        name: 'Saved Time',
        savedStartTicks: String(50 * TICKS_PER_SEC),
        clips: [
          {
            id: 'st-1',
            clipName: 'Main.mp4',
            kind: 'video',
            isAudio: false,
            startOffsetTicks: '0',
            durationTicks: String(1 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(1 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mediaPath: 'D:\\Media\\Main.mp4',
            effects: [],
          },
        ],
      },
    });
    expect(savedTimeRes.ok).toBe(true);
    expect(v0Clips[v0Clips.length - 1].start.ticks).toBe(String(50 * TICKS_PER_SEC));
  });

  it('inserts linked A/V pair in one seq.overwriteClip call without self-overwrite and isolates standalone A/V clips with scratch tracks', () => {
    const rootItem = {
      name: 'Root',
      type: 2,
      children: withNumItems<any>([
        {
          name: 'Dual.mp4',
          type: 1,
          getMediaPath: () => 'D:\\Media\\Dual.mp4',
          setInPoint: () => {},
          setOutPoint: () => {},
        },
        {
          name: 'StandV.mp4',
          type: 1,
          getMediaPath: () => 'D:\\Media\\StandV.mp4',
          setInPoint: () => {},
          setOutPoint: () => {},
        },
        {
          name: 'StandA.mp4',
          type: 1,
          getMediaPath: () => 'D:\\Media\\StandA.mp4',
          setInPoint: () => {},
          setOutPoint: () => {},
        },
      ]),
    };

    const existingV0 = { nodeId: 'ex-v0', name: 'ExistingVideo.mp4', start: makeMockTime(10), end: makeMockTime(14) };
    const existingA0 = { nodeId: 'ex-a0', name: 'ExistingAudio.wav', start: makeMockTime(10), end: makeMockTime(14) };

    const videoTracks = withNumTracks<any>([
      { clips: withNumItems<any>([existingV0]) },
      { clips: withNumItems<any>([]) },
    ]);
    const audioTracks = withNumTracks<any>([
      { clips: withNumItems<any>([existingA0]) },
      { clips: withNumItems<any>([]) },
    ]);

    const overwriteCalls: Array<{ name: string; ticks: string; vIdx: number; aIdx: number }> = [];
    const removedScratchAudioTracks: number[] = [];
    const removedScratchVideoTracks: number[] = [];
    const glowVal = makeProp(0);
    const volVal = makeProp(0);
    let nextPlaced = 1;

    function overwriteIntoTrack(trackArr: any[], item: any, startTicks: string, mediaType: string) {
      // Simulate real Premiere overwrite behavior: remove any clip overlapping [start, start+2s)
      const sTk = Number(startTicks);
      const eTk = sTk + 2 * TICKS_PER_SEC;
      for (let i = trackArr.length - 1; i >= 0; i--) {
        const c = trackArr[i];
        const cs = Number(c.start.ticks);
        const ce = Number(c.end.ticks);
        if (sTk < ce && cs < eTk) {
          trackArr.splice(i, 1);
        }
      }
      const placed: any = {
        nodeId: `ov-${nextPlaced++}`,
        name: item.name,
        mediaType,
        start: { ticks: startTicks, seconds: sTk / TICKS_PER_SEC },
        end: { ticks: String(eTk), seconds: eTk / TICKS_PER_SEC },
        components: withNumItems<any>(
          mediaType === 'Audio'
            ? [{ matchName: 'ADBE Volume', displayName: 'Volume', properties: withNumItems([Object.assign(volVal, { displayName: 'Level' })]) }]
            : [],
        ),
        remove: () => {
          const idx = trackArr.indexOf(placed);
          if (idx >= 0) trackArr.splice(idx, 1);
        },
      };
      trackArr.push(placed);
      return placed;
    }

    const seq: any = {
      sequenceID: 'seq-av',
      getPlayerPosition: () => makeMockTime(10),
      getSelection: () => [],
      setSelection: () => {},
      videoTracks,
      audioTracks,
      overwriteClip: (item: any, timeObj: any, vIdx: number, aIdx: number) => {
        overwriteCalls.push({ name: item.name, ticks: String(timeObj.ticks), vIdx, aIdx });
        const vClip = overwriteIntoTrack(videoTracks[vIdx].clips, item, String(timeObj.ticks), 'Video');
        overwriteIntoTrack(audioTracks[aIdx].clips, item, String(timeObj.ticks), 'Audio');
        return vClip;
      },
    };

    const qeSeq: any = {
      addTracks: (v: number, _vi: number, a: number) => {
        for (let i = 0; i < v; i++) videoTracks.push({ clips: withNumItems<any>([]) });
        for (let i = 0; i < a; i++) audioTracks.push({ clips: withNumItems<any>([]) });
      },
      removeAudioTrack: (idx: number) => {
        removedScratchAudioTracks.push(idx);
        audioTracks.splice(idx, 1);
      },
      removeVideoTrack: (idx: number) => {
        removedScratchVideoTracks.push(idx);
        videoTracks.splice(idx, 1);
      },
      getVideoTrackAt: (vIdx: number) => {
        const tr = videoTracks[vIdx];
        if (!tr) return null;
        return {
          numItems: tr.clips.length,
          getItemAt: (cIdx: number) => {
            const dc = tr.clips[cIdx];
            return dc
              ? {
                  name: dc.name,
                  start: dc.start,
                  addVideoEffect: (fx: { name: string; matchName: string }) => {
                    dc.components.push({
                      displayName: fx.name,
                      matchName: fx.matchName,
                      properties: withNumItems([Object.assign(glowVal, { displayName: 'Brightness' })]),
                    });
                  },
                }
              : null;
          },
        };
      },
      getAudioTrackAt: () => null,
    };

    installMockGlobals({
      app: { enableQE: () => {}, project: { rootItem, activeSequence: seq } },
      qe: {
        project: {
          getActiveSequence: () => qeSeq,
          getVideoEffectByName: (n: string) =>
            n === 'AE.S_Glow' || n === 'S_Glow' ? { name: 'S_Glow', matchName: 'AE.S_Glow' } : null,
          getVideoEffectList: (byMatch?: boolean) => (byMatch ? ['AE.S_Glow'] : ['S_Glow']),
        },
      },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    // 1. Linked A/V pair (even with audio listed before video!) stacks onto V1/A1 in ONE overwriteClip call
    const linkedRes = insertTraySelectionAction({
      options: { collisionMode: 'stack-up', trackPlacement: 'relative' },
      tray: {
        id: 'tray-linked-av',
        name: 'Linked AV',
        clips: [
          {
            id: 'a1',
            linkGroupId: 'link-1',
            clipName: 'Dual.mp4',
            kind: 'audio',
            isAudio: true,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mediaPath: 'D:\\Media\\Dual.mp4',
            effects: [
              {
                effectName: 'Volume',
                matchName: 'ADBE Volume',
                isAudio: true,
                properties: [{ paramIndex: 0, displayName: 'Level', kind: 'number', value: -4 }],
              },
            ],
          },
          {
            id: 'v1',
            linkGroupId: 'link-1',
            clipName: 'Dual.mp4',
            kind: 'video',
            isAudio: false,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mediaPath: 'D:\\Media\\Dual.mp4',
            effects: [
              {
                effectName: 'S_Glow',
                matchName: 'AE.S_Glow',
                isAudio: false,
                properties: [{ paramIndex: 0, displayName: 'Brightness', kind: 'number', value: 2.8 }],
              },
            ],
          },
        ],
      },
    });

    expect(linkedRes).toEqual({
      ok: true,
      mode: 'insert',
      insertedCount: 2,
      skippedClips: [],
      warnings: [],
    });
    expect(overwriteCalls).toEqual([
      { name: 'Dual.mp4', ticks: String(10 * TICKS_PER_SEC), vIdx: 1, aIdx: 1 },
    ]);
    expect(videoTracks[1].clips).toHaveLength(1);
    expect(audioTracks[1].clips).toHaveLength(1);
    expect(glowVal.getValue()).toBe(2.8);
    expect(volVal.getValue()).toBe(-4);

    // 2. Standalone video-only clip stacks onto V2 using a temporary scratch audio track (never clobbering A0 or A1!)
    overwriteCalls.length = 0;
    const standVRes = insertTraySelectionAction({
      options: { collisionMode: 'stack-up', trackPlacement: 'relative' },
      tray: {
        id: 'tray-stand-v',
        name: 'Standalone V',
        clips: [
          {
            id: 'sv-only',
            clipName: 'StandV.mp4',
            kind: 'video',
            isAudio: false,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mediaPath: 'D:\\Media\\StandV.mp4',
            effects: [],
          },
        ],
      },
    });
    expect(standVRes.ok).toBe(true);
    expect(overwriteCalls).toEqual([
      { name: 'StandV.mp4', ticks: String(10 * TICKS_PER_SEC), vIdx: 2, aIdx: 2 },
    ]);
    expect(removedScratchAudioTracks).toEqual([2]);
    expect(audioTracks).toHaveLength(2);
    expect(audioTracks[0].clips[0].nodeId).toBe('ex-a0');
    expect(audioTracks[1].clips).toHaveLength(1);

    // 3. Standalone audio-only clip stacks onto A2 using a temporary scratch video track (never clobbering V0/V1/V2!)
    overwriteCalls.length = 0;
    const standARes = insertTraySelectionAction({
      options: { collisionMode: 'stack-up', trackPlacement: 'relative' },
      tray: {
        id: 'tray-stand-a',
        name: 'Standalone A',
        clips: [
          {
            id: 'sa-only',
            clipName: 'StandA.mp4',
            kind: 'audio',
            isAudio: true,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mediaPath: 'D:\\Media\\StandA.mp4',
            effects: [],
          },
        ],
      },
    });
    expect(standARes.ok).toBe(true);
    expect(overwriteCalls).toEqual([
      { name: 'StandA.mp4', ticks: String(10 * TICKS_PER_SEC), vIdx: 3, aIdx: 2 },
    ]);
    expect(removedScratchVideoTracks).toEqual([3]);
    expect(videoTracks).toHaveLength(3);
    expect(videoTracks[0].clips[0].nodeId).toBe('ex-v0');
    expect(videoTracks[1].clips).toHaveLength(1);
    expect(videoTracks[2].clips).toHaveLength(1);
  });

  it('inserts MOGRT with linked audio entry once via importMGT and applies effects to both without skipping audio', () => {
    const glowProp = makeProp(0);
    const volProp = makeProp(0);
    const videoTracks = withNumTracks<any>([{ clips: withNumItems<any>([]) }]);
    const audioTracks = withNumTracks<any>([
      { clips: withNumItems<any>([{ nodeId: 'busy-a0', start: makeMockTime(0), end: makeMockTime(5) }]) },
      { clips: withNumItems<any>([]) },
    ]);
    const importMgtCalls: Array<{ path: string; ticks: string; vIdx: number; aIdx: number }> = [];

    const seq = {
      sequenceID: 'seq-mgt-av',
      getPlayerPosition: () => makeMockTime(1),
      getSelection: () => [],
      setSelection: () => {},
      videoTracks,
      audioTracks,
      importMGT: (mPath: string, ticks: string, vIdx: number, aIdx: number) => {
        importMgtCalls.push({ path: mPath, ticks, vIdx, aIdx });
        const vClip: any = {
          nodeId: 'mgt-v',
          name: 'Callout.mogrt',
          mediaType: 'Video',
          start: { ticks, seconds: Number(ticks) / TICKS_PER_SEC },
          end: makeMockTime(Number(ticks) / TICKS_PER_SEC + 3),
          components: withNumItems<any>([]),
        };
        const aClip: any = {
          nodeId: 'mgt-a',
          name: 'Callout.mogrt',
          mediaType: 'Audio',
          start: { ticks, seconds: Number(ticks) / TICKS_PER_SEC },
          end: makeMockTime(Number(ticks) / TICKS_PER_SEC + 3),
          components: withNumItems<any>([
            { matchName: 'ADBE Volume', displayName: 'Volume', properties: withNumItems([Object.assign(volProp, { displayName: 'Level' })]) },
          ]),
        };
        vClip.getLinkedItems = () => [vClip, aClip];
        aClip.getLinkedItems = () => [vClip, aClip];
        videoTracks[vIdx].clips.push(vClip);
        audioTracks[aIdx].clips.push(aClip);
        return vClip;
      },
    };

    const qeSeq = {
      getVideoTrackAt: (vIdx: number) => ({
        numItems: videoTracks[vIdx].clips.length,
        getItemAt: (cIdx: number) => {
          const dc = videoTracks[vIdx].clips[cIdx];
          return dc
            ? {
                name: dc.name,
                start: dc.start,
                addVideoEffect: (fx: { name: string; matchName: string }) => {
                  dc.components.push({
                    displayName: fx.name,
                    matchName: fx.matchName,
                    properties: withNumItems([Object.assign(glowProp, { displayName: 'Brightness' })]),
                  });
                },
              }
            : null;
        },
      }),
      getAudioTrackAt: () => null,
    };

    installMockGlobals({
      app: { enableQE: () => {}, project: { rootItem: { name: 'Root', type: 2, children: withNumItems([]) }, activeSequence: seq } },
      qe: {
        project: {
          getActiveSequence: () => qeSeq,
          getVideoEffectByName: (n: string) =>
            n === 'AE.S_Glow' || n === 'S_Glow' ? { name: 'S_Glow', matchName: 'AE.S_Glow' } : null,
          getVideoEffectList: (byMatch?: boolean) => (byMatch ? ['AE.S_Glow'] : ['S_Glow']),
        },
      },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
    });

    const mgtRes = insertTraySelectionAction({
      options: { collisionMode: 'stack-up', trackPlacement: 'relative' },
      tray: {
        id: 'tray-mgt-av',
        name: 'MOGRT + Audio',
        clips: [
          {
            id: 'mgt-1',
            linkGroupId: 'link-1',
            clipName: 'Callout.mogrt',
            kind: 'mogrt',
            isAudio: false,
            startOffsetTicks: '0',
            durationTicks: String(3 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(3 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'D:\\Mogrts\\Callout.mogrt',
            effects: [
              {
                effectName: 'S_Glow',
                matchName: 'AE.S_Glow',
                isAudio: false,
                properties: [{ paramIndex: 0, displayName: 'Brightness', kind: 'number', value: 1.9 }],
              },
            ],
          },
          {
            id: 'mgt-a1',
            linkGroupId: 'link-1',
            clipName: 'Callout.mogrt',
            kind: 'audio',
            isAudio: true,
            startOffsetTicks: '0',
            durationTicks: String(3 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(3 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            effects: [
              {
                effectName: 'Volume',
                matchName: 'ADBE Volume',
                isAudio: true,
                properties: [{ paramIndex: 0, displayName: 'Level', kind: 'number', value: -7 }],
              },
            ],
          },
        ],
      },
    });

    expect(mgtRes).toEqual({
      ok: true,
      mode: 'insert',
      insertedCount: 2,
      skippedClips: [],
      warnings: [],
    });
    expect(importMgtCalls).toEqual([
      { path: 'D:\\Mogrts\\Callout.mogrt', ticks: String(1 * TICKS_PER_SEC), vIdx: 0, aIdx: 1 },
    ]);
    expect(glowProp.getValue()).toBe(1.9);
    expect(volProp.getValue()).toBe(-7);
  });

  it('applies trim-to-selection before computeBestBaseTrack and avoids generic Color Matte synthetic bin collisions', () => {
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
    const importedPaths: string[] = [];

    // Selection guide on A0 [10s, 12s) -> 2s span!
    // V0 is FREE during [10s, 12s), and has an obstacle ONLY at [12s, 15s) (after trimmed selection end!).
    const selGuide = {
      nodeId: 'guide',
      name: 'Guide',
      mediaType: 'Audio',
      start: makeMockTime(10),
      end: makeMockTime(12),
    };
    const laterObstacle = { nodeId: 'obs', name: 'Later.mp4', start: makeMockTime(12), end: makeMockTime(15) };
    const v0Clips = withNumItems<any>([laterObstacle]);
    const v1Clips = withNumItems<any>([]);
    const v2Clips = withNumItems<any>([]);

    const videoTracks = withNumTracks<any>([
      {
        clips: v0Clips,
        overwriteClip: (item: any, startTicks: string) => {
          const pl = {
            nodeId: `v0-${v0Clips.length}`,
            name: item.name,
            projectItem: item,
            start: { ticks: startTicks, seconds: Number(startTicks) / TICKS_PER_SEC },
            end: { ticks: startTicks, seconds: Number(startTicks) / TICKS_PER_SEC },
          };
          v0Clips.push(pl);
          return pl;
        },
      },
      {
        clips: v1Clips,
        overwriteClip: (item: any, startTicks: string) => {
          const pl = {
            nodeId: `v1-${v1Clips.length}`,
            name: item.name,
            projectItem: item,
            start: { ticks: startTicks, seconds: Number(startTicks) / TICKS_PER_SEC },
            end: { ticks: startTicks, seconds: Number(startTicks) / TICKS_PER_SEC },
          };
          v1Clips.push(pl);
          return pl;
        },
      },
      {
        clips: v2Clips,
        overwriteClip: (item: any, startTicks: string) => {
          const pl = {
            nodeId: `v2-${v2Clips.length}`,
            name: item.name,
            projectItem: item,
            start: { ticks: startTicks, seconds: Number(startTicks) / TICKS_PER_SEC },
            end: { ticks: startTicks, seconds: Number(startTicks) / TICKS_PER_SEC },
          };
          v2Clips.push(pl);
          return pl;
        },
      },
    ]);

    const seq = {
      sequenceID: 'seq-trim-solid',
      frameSizeHorizontal: 1920,
      frameSizeVertical: 1080,
      getPlayerPosition: () => makeMockTime(10),
      getSelection: () => [selGuide],
      setSelection: () => {},
      videoTracks,
      audioTracks: withNumTracks([{ clips: withNumItems([selGuide]) }]),
    };

    installMockGlobals({
      app: {
        enableQE: () => {},
        project: {
          rootItem,
          activeSequence: seq,
          importFiles: (paths: string[], _sup: boolean, bin: any) => {
            for (const p of paths) {
              importedPaths.push(p);
              const subBin = createBinObj(path.basename(p));
              // Both solids produce generic Premiere item name 'Color Matte' and FourCC '1129270354'!
              subBin.children.push({
                name: 'Color Matte',
                type: 1,
                sourcePathTag: p,
                getMediaPath: () => '1129270354',
              });
              bin.children.push(subBin);
            }
            return true;
          },
        },
      },
      qe: { project: { getActiveSequence: () => null } },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    // 1. Trimmed 4s -> 2s clip with 'top' placement must land on V0 (index 0), NOT falsely elevated by [12, 15)!
    const trimTopRes = insertTraySelectionAction({
      options: {
        alignAt: 'playhead',
        durationMode: 'trim-to-selection',
        trackPlacement: 'top',
        collisionMode: 'stack-up',
      },
      syntheticPathsByKey: {
        'solid:#ff0000:1920:1080': 'C:\\Cache\\solid-1920x1080-30-ff0000.prproj',
        'solid:#0000ff:1920:1080': 'C:\\Cache\\solid-1920x1080-30-0000ff.prproj',
      },
      tray: {
        id: 'tray-trim-solids',
        name: 'Two Color Mattes',
        clips: [
          {
            id: 's-red',
            clipName: 'Color Matte',
            kind: 'solid',
            isAudio: false,
            startOffsetTicks: '0',
            durationTicks: String(4 * TICKS_PER_SEC), // Trims down to 2s [10, 12) -> no overlap with [12, 15)!
            inPointTicks: '0',
            outPointTicks: String(4 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            syntheticSpec: { kind: 'solid', colorHex: '#FF0000', width: 1920, height: 1080 },
            effects: [],
          },
          {
            id: 's-blue',
            clipName: 'Color Matte',
            kind: 'solid',
            isAudio: false,
            startOffsetTicks: '0',
            durationTicks: String(4 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(4 * TICKS_PER_SEC),
            videoTrackOffset: 2, // V2 (index 2)
            audioTrackOffset: 0,
            syntheticSpec: { kind: 'solid', colorHex: '#0000FF', width: 1920, height: 1080 },
            effects: [],
          },
        ],
      },
    });

    expect(trimTopRes).toEqual({
      ok: true,
      mode: 'insert',
      insertedCount: 2,
      skippedClips: [],
      warnings: [],
    });
    // s-red landed on V0 (index 0) because 4s was trimmed to 2s before computeBestBaseTrack('top')!
    const redPlaced = v0Clips.find((c: any) => c.projectItem?.sourcePathTag?.includes('ff0000'));
    expect(redPlaced).toBeTruthy();
    expect(redPlaced.end.ticks).toBe(String(12 * TICKS_PER_SEC));
    // Both distinct synthetic .prproj files were imported (Blue did NOT reuse Red via generic 'Color Matte' nameHint!)
    expect(importedPaths).toEqual([
      'C:\\Cache\\solid-1920x1080-30-ff0000.prproj',
      'C:\\Cache\\solid-1920x1080-30-0000ff.prproj',
    ]);

    // 2. Verify 'first-free' + 'trim-to-selection' lands on V1 even with [12, 15) obstacle on V1,
    // AND Blue solid reuses its own sub-bin item without re-importing or picking Red!
    v1Clips.push({ nodeId: 'obs-v1', name: 'LaterV1.mp4', start: makeMockTime(12), end: makeMockTime(15) });
    const trimFirstFreeRes = insertTraySelectionAction({
      options: {
        alignAt: 'playhead',
        durationMode: 'trim-to-selection',
        trackPlacement: 'first-free',
        collisionMode: 'stack-up',
      },
      syntheticPathsByKey: {
        'solid:#0000ff:1920:1080': 'C:\\Cache\\solid-1920x1080-30-0000ff.prproj',
      },
      tray: {
        id: 'tray-trim-ff',
        name: 'Blue Again',
        clips: [
          {
            id: 's-blue-2',
            clipName: 'Color Matte',
            kind: 'solid',
            isAudio: false,
            startOffsetTicks: '0',
            durationTicks: String(4 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(4 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            syntheticSpec: { kind: 'solid', colorHex: '#0000FF', width: 1920, height: 1080 },
            effects: [],
          },
        ],
      },
    });
    expect(trimFirstFreeRes.ok).toBe(true);
    const blueReusedPlaced = v1Clips.find((c: any) => c.projectItem?.sourcePathTag?.includes('0000ff'));
    expect(blueReusedPlaced).toBeTruthy();
    expect(importedPaths).toHaveLength(2);
  });

  it('cleans scratch track exactly once on importMGT / overwriteClip throw, isolates split A/V pairs, handles file/payload errors, selection-start, unlink-before-remove, and overwriteClip=false', () => {
    // 1. File read errors & invalid / empty payloads
    const closedPaths: string[] = [];
    const virtualFileMap = new Map<string, string>([
      ['D:\\Temp\\bad-read.json', '{}'],
      ['D:\\Temp\\prim.json', '"just-a-string"'],
    ]);
    installMockGlobals({
      app: { project: { activeSequence: { getSelection: () => [], videoTracks: withNumTracks([]), audioTracks: withNumTracks([]) } } },
      File: function (p: string) {
        return {
          get exists() {
            return virtualFileMap.has(p);
          },
          encoding: '',
          open: () => true,
          read: () => {
            if (p === 'D:\\Temp\\bad-read.json') throw new Error('IO error');
            return virtualFileMap.get(p) || '';
          },
          close: () => {
            closedPaths.push(p);
          },
        };
      },
    });

    expect(insertTraySelectionAction({ trayFilePath: 'D:\\Temp\\missing.json' })).toMatchObject({
      ok: false,
      code: 'TRAY_FILE_NOT_FOUND',
    });
    expect(insertTraySelectionAction({ trayFilePath: 'D:\\Temp\\bad-read.json' })).toMatchObject({
      ok: false,
      code: 'FILE_READ_FAILED',
    });
    expect(closedPaths).toContain('D:\\Temp\\bad-read.json');
    expect(insertTraySelectionAction({ trayFilePath: 'D:\\Temp\\prim.json' })).toMatchObject({
      ok: false,
      code: 'INVALID_TRAY_PAYLOAD',
    });
    expect(insertTraySelectionAction({ tray: { id: 'empty', name: 'Empty', clips: [] } })).toMatchObject({
      ok: false,
      code: 'EMPTY_TRAY',
    });

    // 2. importMGT throwing & seq.overwriteClip throwing inside scratch-track branches:
    //    must remove temp track ONCE (not twice!) and continue inserting remaining clips,
    //    plus split/unaligned linked A/V pairs use independent scratch tracks!
    const rootItem = {
      name: 'Root',
      type: 2,
      children: withNumItems<any>([
        { name: 'ThrowClip.mp4', type: 1, getMediaPath: () => 'D:\\Media\\ThrowClip.mp4' },
        { name: 'OkClip.mp4', type: 1, getMediaPath: () => 'D:\\Media\\OkClip.mp4' },
        { name: 'SplitAV.mp4', type: 1, getMediaPath: () => 'D:\\Media\\SplitAV.mp4' },
        { name: 'ThrowAudio.wav', type: 1, getMediaPath: () => 'D:\\Audio\\ThrowAudio.wav' },
      ]),
    };

    const selGuide = {
      nodeId: 'sel-start-guide',
      name: 'Guide',
      mediaType: 'Audio',
      start: makeMockTime(15),
      end: makeMockTime(19),
    };
    const videoTracks = withNumTracks<any>([{ clips: withNumItems<any>([]) }]);
    const audioTracks = withNumTracks<any>([{ clips: withNumItems<any>([selGuide]) }, { clips: withNumItems<any>([]) }]);
    const removeAudioTrackCalls: number[] = [];
    const removeVideoTrackCalls: number[] = [];
    const scratchCalls: Array<{ name: string; vIdx: number; aIdx: number }> = [];

    const seqErr: any = {
      sequenceID: 'seq-throw',
      getPlayerPosition: () => makeMockTime(2),
      getSelection: () => [selGuide],
      setSelection: () => {},
      videoTracks,
      audioTracks,
      importMGT: () => {
        throw new Error('MOGRT failed');
      },
      overwriteClip: (item: any, timeObj: any, vIdx: number, aIdx: number) => {
        scratchCalls.push({ name: item.name, vIdx, aIdx });
        if (item.name === 'ThrowClip.mp4' || item.name === 'ThrowAudio.wav') {
          throw new Error('overwriteClip failed');
        }
        const vClip = {
          nodeId: `ok-v-${scratchCalls.length}`,
          name: item.name,
          start: { ticks: timeObj.ticks, seconds: timeObj.seconds },
          end: makeMockTime(timeObj.seconds + 2),
          remove: () => {},
        };
        const aClip = {
          nodeId: `ok-a-${scratchCalls.length}`,
          name: item.name,
          start: { ticks: timeObj.ticks, seconds: timeObj.seconds },
          end: makeMockTime(timeObj.seconds + 2),
          remove: () => {},
        };
        videoTracks[vIdx].clips.push(vClip);
        audioTracks[aIdx].clips.push(aClip);
        return vClip;
      },
    };
    const qeSeqErr: any = {
      addTracks: (v: number, _vi: number, a: number) => {
        for (let i = 0; i < v; i++) videoTracks.push({ clips: withNumItems<any>([]) });
        for (let i = 0; i < a; i++) audioTracks.push({ clips: withNumItems<any>([]) });
      },
      removeAudioTrack: (idx: number) => {
        removeAudioTrackCalls.push(idx);
        audioTracks.splice(idx, 1);
      },
      removeVideoTrack: (idx: number) => {
        removeVideoTrackCalls.push(idx);
        videoTracks.splice(idx, 1);
      },
    };

    installMockGlobals({
      app: { enableQE: () => {}, project: { rootItem, activeSequence: seqErr } },
      qe: { project: { getActiveSequence: () => qeSeqErr } },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    // alignAt: 'selection-start' places at 15s (not playhead 2s!);
    // 1) Throw.mogrt throws -> removeAudioTrack called ONCE (temp idx 2), skippedClips includes Throw.mogrt
    // 2) ThrowClip.mp4 throws -> removeAudioTrack called ONCE (temp idx 2), skippedClips includes ThrowClip.mp4
    // 3) ThrowAudio.wav throws -> removeVideoTrack called ONCE (temp idx 1), skippedClips includes ThrowAudio.wav
    // 4) OkClip.mp4 succeeds -> placed at 15s, removeAudioTrack called ONCE (temp idx 2)
    // 5) SplitAV.mp4 (v + a with same linkGroupId & mediaPath, DIFFERENT durationTicks 3s vs 5s) -> isolated separately via scratch tracks!
    const batchErrRes = insertTraySelectionAction({
      options: { alignAt: 'selection-start', collisionMode: 'overwrite', trackPlacement: 'relative' },
      tray: {
        id: 'tray-err-split',
        name: 'Err & Split',
        clips: [
          {
            id: 'mgt-throw',
            clipName: 'Throw.mogrt',
            kind: 'mogrt',
            isAudio: false,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'D:\\Mogrts\\Throw.mogrt',
            effects: [],
          },
          {
            id: 'vid-throw',
            clipName: 'ThrowClip.mp4',
            kind: 'video',
            isAudio: false,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mediaPath: 'D:\\Media\\ThrowClip.mp4',
            effects: [],
          },
          {
            id: 'vid-ok',
            clipName: 'OkClip.mp4',
            kind: 'video',
            isAudio: false,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mediaPath: 'D:\\Media\\OkClip.mp4',
            effects: [],
          },
          {
            id: 'split-v',
            linkGroupId: 'split-grp',
            clipName: 'SplitAV.mp4',
            kind: 'video',
            isAudio: false,
            startOffsetTicks: '0',
            durationTicks: String(3 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(3 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mediaPath: 'D:\\Media\\SplitAV.mp4',
            effects: [],
          },
          {
            id: 'split-a',
            linkGroupId: 'split-grp',
            clipName: 'SplitAV.mp4',
            kind: 'audio',
            isAudio: true,
            startOffsetTicks: '0',
            durationTicks: String(5 * TICKS_PER_SEC), // unaligned duration -> must NOT share single overwriteClip!
            inPointTicks: '0',
            outPointTicks: String(5 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 1,
            mediaPath: 'D:\\Media\\SplitAV.mp4',
            effects: [],
          },
          {
            id: 'aud-throw',
            clipName: 'ThrowAudio.wav',
            kind: 'audio',
            isAudio: true,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mediaPath: 'D:\\Audio\\ThrowAudio.wav',
            effects: [],
          },
        ],
      },
    });

    expect(batchErrRes.ok).toBe(true);
    expect(batchErrRes.insertedCount).toBe(3); // OkClip + split-v + split-a
    expect(batchErrRes.skippedClips).toEqual(['Throw.mogrt', 'ThrowClip.mp4', 'ThrowAudio.wav']);
    expect((batchErrRes.warnings as string[]).length).toBe(3);
    // 4 video/mogrt scratch-audio runs (Throw.mogrt, ThrowClip.mp4, OkClip.mp4, split-v) -> exactly 4 removeAudioTrack calls (NO double remove!)
    expect(removeAudioTrackCalls).toEqual([2, 2, 2, 2]);
    // 2 audio scratch-video runs (split-a, ThrowAudio.wav) -> exactly 2 removeVideoTrack calls!
    expect(removeVideoTrackCalls).toEqual([1, 1]);
    // SplitAV video + SplitAV audio placed via separate scratch calls and aligned at 15s (selection-start)
    expect(scratchCalls.filter((c) => c.name === 'SplitAV.mp4')).toEqual([
      { name: 'SplitAV.mp4', vIdx: 0, aIdx: 2 },
      { name: 'SplitAV.mp4', vIdx: 1, aIdx: 1 },
    ]);
    expect(videoTracks[0].clips.some((c: any) => c.name === 'OkClip.mp4' && c.start.ticks === String(15 * TICKS_PER_SEC))).toBe(true);

    // 3. cleanupStrayOppositeMediaPartners calls unlink() before remove(), AND overwriteClip returning false bails out without picking pre-existing clip!
    const callOrder: string[] = [];
    const preExistingClip: any = {
      nodeId: 'pre-existing-at-5',
      name: 'PreExisting.mp4',
      start: makeMockTime(5),
      end: makeMockTime(7),
      components: withNumItems<any>([]),
    };
    const fbVClips = withNumItems<any>([preExistingClip]);
    const fbAClips = withNumItems<any>([]);
    const fbSeq: any = {
      sequenceID: 'seq-fb',
      getPlayerPosition: () => makeMockTime(5),
      getSelection: () => [],
      setSelection: () => {},
      videoTracks: withNumTracks([
        {
          clips: fbVClips,
          overwriteClip: (item: any, startTicks: string) => {
            if (item.name === 'FailFalse.mp4') return false; // Must bail early and NOT pick preExistingClip!
            const strayA: any = {
              nodeId: 'stray-unlink-test',
              name: item.name,
              mediaType: 'Audio',
              start: { ticks: startTicks, seconds: Number(startTicks) / TICKS_PER_SEC },
              end: { ticks: startTicks, seconds: Number(startTicks) / TICKS_PER_SEC },
              unlink: () => {
                callOrder.push('unlink');
              },
              remove: () => {
                callOrder.push('remove');
                const i = fbAClips.indexOf(strayA);
                if (i >= 0) fbAClips.splice(i, 1);
              },
            };
            fbAClips.push(strayA);
            const pl: any = {
              nodeId: 'placed-unlink',
              name: item.name,
              start: { ticks: startTicks, seconds: Number(startTicks) / TICKS_PER_SEC },
              end: { ticks: startTicks, seconds: Number(startTicks) / TICKS_PER_SEC },
              getLinkedItems: () => [pl, strayA],
            };
            fbVClips.push(pl);
            return pl;
          },
        },
      ]),
      audioTracks: withNumTracks([{ clips: fbAClips }]),
    };

    const fbRoot = {
      name: 'Root',
      type: 2,
      children: withNumItems<any>([
        { name: 'UnlinkTest.mp4', type: 1, getMediaPath: () => 'D:\\Media\\UnlinkTest.mp4' },
        { name: 'FailFalse.mp4', type: 1, getMediaPath: () => 'D:\\Media\\FailFalse.mp4' },
      ]),
    };
    installMockGlobals({
      app: { enableQE: () => {}, project: { rootItem: fbRoot, activeSequence: fbSeq } },
      qe: { project: { getActiveSequence: () => null } },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    const fbRes = insertTraySelectionAction({
      options: { collisionMode: 'overwrite', trackPlacement: 'relative' },
      tray: {
        id: 'tray-fb',
        name: 'Fallback Guards',
        clips: [
          {
            id: 'fb-unlink',
            clipName: 'UnlinkTest.mp4',
            kind: 'video',
            isAudio: false,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mediaPath: 'D:\\Media\\UnlinkTest.mp4',
            effects: [],
          },
          {
            id: 'fb-false',
            clipName: 'FailFalse.mp4',
            kind: 'video',
            isAudio: false,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mediaPath: 'D:\\Media\\FailFalse.mp4',
            effects: [
              {
                effectName: 'S_Glow',
                matchName: 'AE.S_Glow',
                isAudio: false,
                properties: [],
              },
            ],
          },
        ],
      },
    });
    expect(fbRes.ok).toBe(true);
    expect(fbRes.insertedCount).toBe(1);
    expect(fbRes.skippedClips).toEqual(['FailFalse.mp4']);
    expect(callOrder).toEqual(['unlink', 'remove']);
    expect(fbAClips).toHaveLength(0);
    expect(preExistingClip.components).toHaveLength(0);
  });

  it('captures Animation Composer .aegraphic clips preserving isAdjustmentLayer, transitionCutOffsetTicks, and transition-cut alignAt', () => {
    const cutSec = 10;
    const spanStartSec = 9.75;
    const spanEndSec = 10.25;
    const mapInTicks = 8475667200;
    const mapDurTicks = Math.round(0.5 * TICKS_PER_SEC);

    const bgLeft: any = {
      nodeId: 'bg-left',
      name: 'ShotA.mp4',
      mediaType: 'Video',
      start: makeMockTime(0),
      end: makeMockTime(cutSec),
      components: withNumItems([]),
    };
    const bgRight: any = {
      nodeId: 'bg-right',
      name: 'ShotB.mp4',
      mediaType: 'Video',
      start: makeMockTime(cutSec),
      end: makeMockTime(20),
      components: withNumItems([]),
    };

    const simpleShapes: any = {
      nodeId: 'ac-simple',
      name: 'Simple Shapes 1 (4004ab0a)',
      mediaType: 'Video',
      start: makeMockTime(spanStartSec),
      end: makeMockTime(spanEndSec),
      inPoint: makeMockTime(0),
      outPoint: makeMockTime(0.5),
      getMGTComponent: () => ({ properties: withNumItems([]) }),
      projectItem: {
        name: 'Simple Shapes 1 (4004ab0a).aegraphic',
        getMediaPath: () => 'G:\\Animation Composer\\Simple Shapes 1 (4004ab0a).aegraphic',
      },
      components: withNumItems([]),
    };

    const mapAdjMogrt: any = {
      nodeId: 'ac-map',
      name: 'Map - Random Rotating Stripes (ae64f693)',
      mediaType: 'Video',
      start: makeMockTime(spanStartSec),
      end: makeMockTime(spanEndSec),
      inPoint: { ticks: String(mapInTicks), seconds: mapInTicks / TICKS_PER_SEC },
      outPoint: {
        ticks: String(mapInTicks + mapDurTicks),
        seconds: (mapInTicks + mapDurTicks) / TICKS_PER_SEC,
      },
      isAdjustmentLayer: () => true,
      getMGTComponent: () => ({ properties: withNumItems([]) }),
      projectItem: {
        name: 'Map - Random Rotating Stripes (ae64f693).aegraphic',
        isAdjustmentLayer: () => true,
        getMediaPath: () => 'G:\\Animation Composer\\Map - Random Rotating Stripes (ae64f693).aegraphic',
      },
      components: withNumItems([]),
    };

    const seq: any = {
      sequenceID: 'seq-ac-cap',
      frameSizeHorizontal: 1920,
      frameSizeVertical: 1080,
      getSettings: () => ({ videoFrameWidth: 1920, videoFrameHeight: 1080 }),
      getPlayerPosition: () => makeMockTime(cutSec),
      getSelection: () => [simpleShapes, mapAdjMogrt],
      videoTracks: withNumTracks([
        { clips: withNumItems([bgLeft, bgRight]) }, // V1 with adjacent cut at 10s
        { clips: withNumItems([simpleShapes]) }, // V2
        { clips: withNumItems([mapAdjMogrt]) }, // V3
      ]),
      audioTracks: withNumTracks([]),
    };

    installMockGlobals({
      app: { project: { activeSequence: seq } },
    });

    const capRes = captureTraySelectionAction({ name: 'AC Spin Cut' });
    expect(capRes.ok).toBe(true);
    const capture = capRes.capture as any;
    expect(capture.transitionCutOffsetTicks).toBe(String(Math.round(0.25 * TICKS_PER_SEC)));
    expect(capture.defaultInsertOptions.alignAt).toBe('transition-cut');

    const byId = Object.fromEntries(capture.clips.map((c: any) => [c.id, c]));
    expect(byId['ac-simple'].kind).toBe('mogrt');
    expect(byId['ac-simple'].mogrtPath).toBe(
      'G:\\Animation Composer\\Simple Shapes 1 (4004ab0a).aegraphic',
    );
    expect(byId['ac-simple'].isAdjustmentLayer).toBeUndefined();

    expect(byId['ac-map'].kind).toBe('mogrt');
    expect(byId['ac-map'].mogrtPath).toBe(
      'G:\\Animation Composer\\Map - Random Rotating Stripes (ae64f693).aegraphic',
    );
    expect(byId['ac-map'].isAdjustmentLayer).toBe(true);
    expect(byId['ac-map'].inPointTicks).toBe(String(mapInTicks));
    expect(byId['ac-map'].syntheticSpec).toEqual({
      kind: 'adjustment',
      width: 1920,
      height: 1080,
    });
  });

  it('insertTraySelectionAction handles packagedMogrtPathsByKey, unpackaged .aegraphic guard, strictSyntheticNameHint:false, MOGRT in/out trim, fixMogrtScale, and transition-cut snap/fallback', () => {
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
    const traysBin = rootItem.createBin('Trays');
    // Flat projectItem with real name (not matching /^Albert (Adjustment|Solid)/ and not inside a .prproj sub-bin)
    // to verify strictSyntheticNameHint: false lookup reuse!
    const existingAdjAeItem = {
      name: 'Map - Random Rotating Stripes (ae64f693)',
      type: 1,
      getMediaPath: () => 'G:\\Assets\\Map - Random Rotating Stripes.aegraphic',
      setInPoint: vi.fn(),
      setOutPoint: vi.fn(),
    };
    traysBin.children.push(existingAdjAeItem);

    const v0Clips = withNumItems<any>([
      { nodeId: 'v0-a', start: makeMockTime(0), end: makeMockTime(10) },
      { nodeId: 'v0-b', start: makeMockTime(10), end: makeMockTime(20) },
    ]);
    const v1Clips = withNumItems<any>([
      // Isolated edge closer to 10.15s playhead than V1's 10s adjacent cut: adjacent cut must still win!
      { nodeId: 'v1-overlay', start: makeMockTime(10.1), end: makeMockTime(12) },
    ]);
    const v2Clips = withNumItems<any>([]);
    const v3Clips = withNumItems<any>([]);
    const a0Clips = withNumItems<any>([]);

    const importedMogrts: Array<{ path: string; startTicks: string; vIdx: number }> = [];
    const importFilesCalls: string[][] = [];
    const mgtSetterOrder: string[] = [];
    const mgtScaleProps: any[] = [];
    const adjScaleProps: any[] = [];
    let nextPlacedId = 1;

    function makePlacedTrack(arr: any[]) {
      return {
        clips: arr,
        overwriteClip: (item: any, startTicks: string) => {
          const scaleProp = makeProp(45);
          adjScaleProps.push(scaleProp);
          const placed: any = {
            nodeId: `ov-${nextPlacedId++}`,
            name: item.name,
            start: { ticks: startTicks, seconds: Number(startTicks) / TICKS_PER_SEC },
            end: { ticks: startTicks, seconds: Number(startTicks) / TICKS_PER_SEC },
            components: withNumItems([
              {
                matchName: 'AE.ADBE Motion',
                displayName: 'Motion',
                properties: withNumItems([makeProp([0.5, 0.5]), scaleProp]),
              },
            ]),
          };
          arr.push(placed);
          return placed;
        },
      };
    }

    const videoTracks = withNumTracks<any>([
      makePlacedTrack(v0Clips),
      makePlacedTrack(v1Clips),
      makePlacedTrack(v2Clips),
      makePlacedTrack(v3Clips),
    ]);
    const audioTracks = withNumTracks<any>([{ clips: a0Clips }]);

    let playheadSec = 10.15;
    const seq: any = {
      sequenceID: 'seq-ac-ins',
      frameSizeHorizontal: 1920,
      frameSizeVertical: 1080,
      getSettings: () => ({ videoFrameWidth: 1920, videoFrameHeight: 1080 }),
      getPlayerPosition: () => makeMockTime(playheadSec),
      getSelection: () => [],
      setSelection: () => {},
      videoTracks,
      audioTracks,
      importMGT: (mPath: string, sTicks: string, vIdx: number) => {
        importedMogrts.push({ path: mPath, startTicks: sTicks, vIdx });
        const scaleProp = makeProp(50);
        mgtScaleProps.push(scaleProp);
        let curIn = makeMockTime(0);
        let curOut = makeMockTime(5);
        let curEnd = makeMockTime(Number(sTicks) / TICKS_PER_SEC + 5);
        const mClip: any = {
          nodeId: `mgt-${nextPlacedId++}`,
          name: path.basename(mPath),
          start: { ticks: sTicks, seconds: Number(sTicks) / TICKS_PER_SEC },
          get inPoint() {
            return curIn;
          },
          set inPoint(v: any) {
            mgtSetterOrder.push('inPoint');
            curIn = v;
          },
          get outPoint() {
            return curOut;
          },
          set outPoint(v: any) {
            mgtSetterOrder.push('outPoint');
            curOut = v;
          },
          get end() {
            return curEnd;
          },
          set end(v: any) {
            mgtSetterOrder.push('end');
            curEnd = v;
          },
          components: withNumItems([
            {
              matchName: 'AE.ADBE Motion',
              displayName: 'Motion',
              properties: withNumItems([makeProp([0.5, 0.5]), scaleProp]),
            },
          ]),
        };
        videoTracks[vIdx].clips.push(mClip);
        return mClip;
      },
    };

    const qeSeq: any = {
      addTracks: (v: number, _vi: number, a: number) => {
        for (let i = 0; i < v; i++) videoTracks.push(makePlacedTrack(withNumItems<any>([])));
        for (let i = 0; i < a; i++) audioTracks.push({ clips: withNumItems<any>([]) });
      },
      removeAudioTrack: (idx: number) => {
        audioTracks.splice(idx, 1);
      },
    };

    const filePayloadPath = 'D:\\Temp\\tray-with-pkg-map.json';
    const virtualFiles = new Map<string, string>([
      [
        filePayloadPath,
        JSON.stringify({
          tray: {
            id: 'tray-ac',
            name: 'AC Transition',
            totalDurationTicks: String(2 * TICKS_PER_SEC),
            transitionCutOffsetTicks: String(1 * TICKS_PER_SEC),
            defaultInsertOptions: {
              action: 'insert',
              alignAt: 'transition-cut',
              durationMode: 'saved',
              trackPlacement: 'relative',
              collisionMode: 'stack-up',
            },
            clips: [
              {
                id: 'c-simple',
                clipName: 'Simple Shapes 1 (4004ab0a)',
                kind: 'mogrt',
                isAudio: false,
                startOffsetTicks: '0',
                durationTicks: String(2 * TICKS_PER_SEC),
                inPointTicks: String(1 * TICKS_PER_SEC),
                outPointTicks: String(3 * TICKS_PER_SEC),
                videoTrackOffset: 0,
                audioTrackOffset: 0,
                mogrtPath: 'G:\\Assets\\Simple Shapes 1.aegraphic',
                effects: [],
              },
              {
                id: 'c-map',
                clipName: 'Map - Random Rotating Stripes (ae64f693)',
                kind: 'mogrt',
                isAudio: false,
                isAdjustmentLayer: true,
                startOffsetTicks: '0',
                durationTicks: String(2 * TICKS_PER_SEC),
                inPointTicks: String(4 * TICKS_PER_SEC),
                outPointTicks: String(6 * TICKS_PER_SEC),
                videoTrackOffset: 1,
                audioTrackOffset: 0,
                mogrtPath: 'G:\\Assets\\Map - Random Rotating Stripes.aegraphic',
                syntheticSpec: { kind: 'adjustment', width: 1920, height: 1080 },
                effects: [],
              },
              {
                id: 'c-raw-aeg',
                clipName: 'Unpackaged.aegraphic',
                kind: 'mogrt',
                isAudio: false,
                startOffsetTicks: '0',
                durationTicks: String(1 * TICKS_PER_SEC),
                inPointTicks: '0',
                outPointTicks: String(1 * TICKS_PER_SEC),
                videoTrackOffset: 0,
                audioTrackOffset: 0,
                mogrtPath: 'G:\\Assets\\Unpackaged.aegraphic',
                effects: [],
              },
            ],
          },
          packagedMogrtPathsByKey: {
            'c-simple': 'C:\\Cache\\mogrts\\simple-shapes.mogrt',
          },
          syntheticPathsByKey: {
            'c-map': 'C:\\Cache\\synthetic\\adj-map.prproj',
          },
        }),
      ],
    ]);

    installMockGlobals({
      app: {
        enableQE: () => {},
        project: {
          rootItem,
          activeSequence: seq,
          importFiles: (paths: string[]) => {
            importFilesCalls.push(paths);
            return false;
          },
        },
      },
      qe: { project: { getActiveSequence: () => qeSeq } },
      File: function (p: string) {
        return {
          get exists() {
            return virtualFiles.has(p);
          },
          encoding: '',
          open: () => true,
          read: () => virtualFiles.get(p) || '',
          close: () => {},
          remove: () => virtualFiles.delete(p),
        };
      },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    const res = insertTraySelectionAction({
      trayFilePath: filePayloadPath,
      deleteTempFile: false,
    });

    expect(res.ok).toBe(true);
    expect(res.insertedCount).toBe(2);
    expect(res.skippedClips).toEqual(['Unpackaged.aegraphic']);
    expect((res.warnings as string[]).some((w) => w.includes('.aegraphic'))).toBe(true);

    // c-simple used packaged .mogrt from trayFilePath's packagedMogrtPathsByKey, snapped to 10s cut -> anchor = 10s - 1s = 9s!
    // Unpackaged.aegraphic was NOT passed to importMGT!
    expect(importedMogrts).toHaveLength(1);
    expect(importedMogrts[0].path).toBe('C:\\Cache\\mogrts\\simple-shapes.mogrt');
    expect(importedMogrts[0].startTicks).toBe(String(9 * TICKS_PER_SEC));
    // Stack-up shifted above V0/V1 collisions [9, 11) -> V2 and V3!
    expect(importedMogrts[0].vIdx).toBe(2);

    // fixMogrtScale ran on both c-simple (importMGT) and c-map (synthetic ProjectItem)
    expect(mgtScaleProps[0].getValue()).toBe(100);
    expect(adjScaleProps[0].getValue()).toBe(100);

    // inPoint / outPoint applied BEFORE end on trimmed MOGRT
    expect(mgtSetterOrder).toEqual(['inPoint', 'outPoint', 'end']);
    expect(v2Clips[0].inPoint.ticks).toBe(String(1 * TICKS_PER_SEC));
    expect(v2Clips[0].outPoint.ticks).toBe(String(3 * TICKS_PER_SEC));
    expect(v2Clips[0].end.ticks).toBe(String(11 * TICKS_PER_SEC));

    // strictSyntheticNameHint: false reused existingAdjAeItem without calling importFiles!
    expect(importFilesCalls).toHaveLength(0);
    expect(existingAdjAeItem.setInPoint).toHaveBeenCalledWith(String(4 * TICKS_PER_SEC), 4);
    expect(existingAdjAeItem.setOutPoint).toHaveBeenCalledWith(String(6 * TICKS_PER_SEC), 4);
    expect(v3Clips[0].start.ticks).toBe(String(9 * TICKS_PER_SEC));
    expect(v3Clips[0].end.ticks).toBe(String(11 * TICKS_PER_SEC));

    // resolveTransitionCutAnchorTicks fallback when playhead (50s) is outside snapRadius -> no backward shift!
    expect(
      resolveTransitionCutAnchorTicks(seq, 50 * TICKS_PER_SEC, 1 * TICKS_PER_SEC, 2 * TICKS_PER_SEC),
    ).toEqual({
      anchorTicks: 50 * TICKS_PER_SEC,
      snapped: false,
    });

    // Audio-only fallback when seq.videoTracks has no clips
    const audioOnlySeq = {
      videoTracks: withNumTracks([]),
      audioTracks: withNumTracks([
        {
          clips: withNumItems([
            { start: makeMockTime(0), end: makeMockTime(6) },
            { start: makeMockTime(6), end: makeMockTime(12) },
          ]),
        },
      ]),
    };
    expect(
      resolveTransitionCutAnchorTicks(audioOnlySeq, 6.2 * TICKS_PER_SEC, 0.5 * TICKS_PER_SEC, TICKS_PER_SEC),
    ).toEqual({
      anchorTicks: Math.round(5.5 * TICKS_PER_SEC),
      snapped: true,
    });
  });

  it('falls back cleanly from synthetic .prproj to packaged .mogrt for mogrt+isAdjustmentLayer without duplicating skippedClips', () => {
    const v0Clips = withNumItems<any>([]);
    const a0Clips = withNumItems<any>([]);
    const importedMogrts: string[] = [];
    const mgtScale = makeProp(25);

    const seq: any = {
      sequenceID: 'seq-fb-mgt',
      getPlayerPosition: () => makeMockTime(4),
      getSelection: () => [],
      setSelection: () => {},
      videoTracks: withNumTracks([{ clips: v0Clips }]),
      audioTracks: withNumTracks([{ clips: a0Clips }]),
      importMGT: (mPath: string, sTicks: string, vIdx: number) => {
        importedMogrts.push(mPath);
        if (mPath.includes('fail-both')) return null;
        const cl = {
          nodeId: 'mgt-fb-1',
          name: path.basename(mPath),
          start: { ticks: sTicks, seconds: Number(sTicks) / TICKS_PER_SEC },
          end: makeMockTime(Number(sTicks) / TICKS_PER_SEC + 2),
          components: withNumItems([
            {
              matchName: 'AE.ADBE Motion',
              displayName: 'Motion',
              properties: withNumItems([makeProp([0.5, 0.5]), mgtScale]),
            },
          ]),
        };
        v0Clips.push(cl);
        return cl;
      },
    };

    installMockGlobals({
      app: {
        enableQE: () => {},
        project: {
          rootItem: { name: 'Root', type: 2, children: withNumItems([]) },
          activeSequence: seq,
          importFiles: () => false, // Force synthetic .prproj import to fail -> trigger fallback!
        },
      },
      qe: { project: { getActiveSequence: () => null } },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    // 1. Synthetic .prproj fails, packaged .mogrt fallback succeeds -> insertedCount: 1, skippedClips: [], clear fallback warning
    const okFb = insertTraySelectionAction({
      syntheticPathsByKey: { 'adj-mgt': 'C:\\Cache\\synthetic\\map.prproj' },
      packagedMogrtPathsByKey: { 'adj-mgt': 'C:\\Cache\\mogrts\\map.mogrt' },
      tray: {
        id: 'tray-fb-ok',
        name: 'Fallback OK',
        clips: [
          {
            id: 'adj-mgt',
            clipName: 'Map - Random Rotating Stripes',
            kind: 'mogrt',
            isAudio: false,
            isAdjustmentLayer: true,
            startOffsetTicks: '0',
            durationTicks: String(1 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(1 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\Map.aegraphic',
            effects: [],
          },
        ],
      },
    });
    expect(okFb.ok).toBe(true);
    expect(okFb.insertedCount).toBe(1);
    expect(okFb.skippedClips).toEqual([]);
    expect(importedMogrts).toEqual(['C:\\Cache\\mogrts\\map.mogrt']);
    expect(mgtScale.getValue()).toBe(100);
    expect((okFb.warnings as string[]).some((w) => /fallback/i.test(w))).toBe(true);

    // 2. Both synthetic .prproj and MOGRT fallback fail -> skippedClips contains entry ONCE (never duplicated!)
    const bothFail = insertTraySelectionAction({
      options: { collisionMode: 'overwrite' },
      syntheticPathsByKey: { 'adj-mgt-2': 'C:\\Cache\\synthetic\\fail.prproj' },
      tray: {
        id: 'tray-fb-fail',
        name: 'Fallback Fail',
        clips: [
          {
            id: 'adj-mgt-2',
            clipName: 'Map Unpackaged',
            kind: 'mogrt',
            isAudio: false,
            isAdjustmentLayer: true,
            startOffsetTicks: '0',
            durationTicks: String(1 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(1 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\Map.aegraphic',
            effects: [],
          },
        ],
      },
    });
    expect(bothFail.ok).toBe(true);
    expect(bothFail.insertedCount).toBe(0);
    expect(bothFail.skippedClips).toEqual(['Map Unpackaged']);
  });

  it('dropBricksTrayAction reverts .albertbricks, snaps near cuts, falls back to dropCenterTicks, and honors dropped track for relative placement', async () => {
    const rootItem = {
      name: 'Root',
      type: 2,
      children: withNumItems<any>([
        { name: 'Whoosh.wav', type: 1, getMediaPath: () => 'D:\\Audio\\Whoosh.wav' },
      ]),
    };

    const v0Clips = withNumItems<any>([
      { nodeId: 'bg-1', start: makeMockTime(0), end: makeMockTime(10) },
      { nodeId: 'bg-2', start: makeMockTime(10), end: makeMockTime(20) },
    ]);
    const v1Clips = withNumItems<any>([]);
    const v2Clips = withNumItems<any>([]);
    const a0Clips = withNumItems<any>([]);
    const a1Clips = withNumItems<any>([]);

    function makeBricksClip(arr: any[], startSec: number, endSec: number) {
      const cl: any = {
        nodeId: `bricks-${startSec}`,
        name: 'AlbertTray.albertbricks',
        start: makeMockTime(startSec),
        end: makeMockTime(endSec),
        projectItem: { getMediaPath: () => 'D:\\Temp\\AlbertTray.albertbricks' },
        remove: () => {
          const i = arr.indexOf(cl);
          if (i >= 0) arr.splice(i, 1);
        },
      };
      return cl;
    }

    const videoTracks = withNumTracks<any>([
      { clips: v0Clips },
      { clips: v1Clips },
      { clips: v2Clips },
    ]);
    const audioTracks = withNumTracks<any>([
      { clips: a0Clips, overwriteClip: () => {} },
      {
        clips: a1Clips,
        overwriteClip: (item: any, startTicks: string) => {
          const pl = {
            nodeId: `aud-${a1Clips.length}`,
            name: item.name,
            start: { ticks: startTicks, seconds: Number(startTicks) / TICKS_PER_SEC },
            end: makeMockTime(Number(startTicks) / TICKS_PER_SEC + 1),
          };
          a1Clips.push(pl);
          return pl;
        },
      },
    ]);

    const importedMogrts: Array<{ path: string; startTicks: string; vIdx: number }> = [];
    const seq: any = {
      sequenceID: 'seq-dnd-tray',
      getPlayerPosition: () => makeMockTime(0),
      getSelection: () => [],
      setSelection: () => {},
      videoTracks,
      audioTracks,
      importMGT: (mPath: string, sTicks: string, vIdx: number) => {
        importedMogrts.push({ path: mPath, startTicks: sTicks, vIdx });
        const cl = {
          nodeId: `mgt-dnd-${importedMogrts.length}`,
          name: path.basename(mPath),
          start: { ticks: sTicks, seconds: Number(sTicks) / TICKS_PER_SEC },
          end: makeMockTime(Number(sTicks) / TICKS_PER_SEC + 1),
          components: withNumItems([]),
        };
        videoTracks[vIdx].clips.push(cl);
        return cl;
      },
    };
    const qeSeq: any = {
      addTracks: (v: number, _vi: number, a: number) => {
        for (let i = 0; i < v; i++) videoTracks.push({ clips: withNumItems<any>([]) });
        for (let i = 0; i < a; i++) audioTracks.push({ clips: withNumItems<any>([]) });
      },
      removeAudioTrack: (idx: number) => {
        audioTracks.splice(idx, 1);
      },
      removeVideoTrack: (idx: number) => {
        videoTracks.splice(idx, 1);
      },
    };

    const qeObj = {
      project: {
        getActiveSequence: () => qeSeq,
        undo: () => {
          // Simulate Premiere undo removing .albertbricks placeholders
          for (const tr of videoTracks) {
            for (let i = tr.clips.length - 1; i >= 0; i--) {
              if (/\.albertbricks$/i.test(tr.clips[i].name || '')) tr.clips.splice(i, 1);
            }
          }
          for (const tr of audioTracks) {
            for (let i = tr.clips.length - 1; i >= 0; i--) {
              if (/\.albertbricks$/i.test(tr.clips[i].name || '')) tr.clips.splice(i, 1);
            }
          }
        },
      },
    };

    installMockGlobals({
      app: { enableQE: () => {}, project: { rootItem, activeSequence: seq } },
      qe: qeObj,
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    const dndTray = {
      id: 'tray-dnd',
      name: 'Whoosh Cut',
      totalDurationTicks: String(1 * TICKS_PER_SEC),
      transitionCutOffsetTicks: String(Math.round(0.4 * TICKS_PER_SEC)),
      defaultInsertOptions: {
        action: 'insert' as const,
        alignAt: 'transition-cut' as const,
        durationMode: 'saved' as const,
        trackPlacement: 'relative' as const,
        collisionMode: 'stack-up' as const,
      },
      clips: [
        {
          id: 'd-mgt',
          clipName: 'Shape.aegraphic',
          kind: 'mogrt' as const,
          isAudio: false,
          startOffsetTicks: '0',
          durationTicks: String(1 * TICKS_PER_SEC),
          inPointTicks: '0',
          outPointTicks: String(1 * TICKS_PER_SEC),
          videoTrackOffset: 0,
          audioTrackOffset: 0,
          mogrtPath: 'G:\\Assets\\Shape.aegraphic',
          effects: [],
        },
        {
          id: 'd-aud',
          clipName: 'Whoosh.wav',
          kind: 'audio' as const,
          isAudio: true,
          startOffsetTicks: '0',
          durationTicks: String(1 * TICKS_PER_SEC),
          inPointTicks: '0',
          outPointTicks: String(1 * TICKS_PER_SEC),
          videoTrackOffset: 0,
          audioTrackOffset: 0,
          mediaPath: 'D:\\Audio\\Whoosh.wav',
          effects: [],
        },
      ],
    };

    // 1. No .albertbricks in sequence -> dropped: false
    expect(dropBricksTrayAction({ tray: dndTray })).toEqual({
      ok: true,
      dropped: false,
      insertedCount: 0,
      skippedClips: [],
      warnings: [],
    });

    // 2. Dropped on V3 (index 2) / A2 (index 1) near 10s cut -> snaps to 10s - 0.4s = 9.6s on V3 & A2!
    v2Clips.push(makeBricksClip(v2Clips, 9.8, 9.834));
    a1Clips.push(makeBricksClip(a1Clips, 9.8, 9.834));
    const snapDrop = dropBricksTrayAction({
      tray: dndTray,
      packagedMogrtPathsByKey: { 'd-mgt': 'C:\\Cache\\mogrts\\shape.mogrt' },
    });
    expect(snapDrop).toEqual({
      ok: true,
      dropped: true,
      mode: 'insert',
      insertedCount: 2,
      skippedClips: [],
      warnings: [],
    });
    expect(importedMogrts[0]).toEqual({
      path: 'C:\\Cache\\mogrts\\shape.mogrt',
      startTicks: String(Math.round(9.6 * TICKS_PER_SEC)),
      vIdx: 2,
    });
    expect(a1Clips[0].start.ticks).toBe(String(Math.round(9.6 * TICKS_PER_SEC)));

    // 3. Dropped at [15s, 15.034s] (far from 10s & 20s cuts) with transition-cut -> uses dropCenterTicks (15.017s) + mild warning
    v1Clips.push(makeBricksClip(v1Clips, 15, 15.034));
    a1Clips.push(makeBricksClip(a1Clips, 15, 15.034));
    const missCutDrop = dropBricksTrayAction({
      tray: dndTray,
      packagedMogrtPathsByKey: { 'd-mgt': 'C:\\Cache\\mogrts\\shape.mogrt' },
    });
    expect(missCutDrop.ok).toBe(true);
    expect(missCutDrop.dropped).toBe(true);
    expect(missCutDrop.insertedCount).toBe(2);
    expect((missCutDrop.warnings as string[]).length).toBe(1);
    expect(importedMogrts[1].startTicks).toBe(String(Math.round(15.017 * TICKS_PER_SEC)));
    expect(importedMogrts[1].vIdx).toBe(1);

    // 4. Dropped at [25s, 25.034s] with alignAt: 'playhead' (while playhead is at 0s) -> places at dropCenterTicks (25.017s) with no warnings
    v1Clips.push(makeBricksClip(v1Clips, 25, 25.034));
    a1Clips.push(makeBricksClip(a1Clips, 25, 25.034));
    const directDrop = dropBricksTrayAction({
      tray: dndTray,
      options: { alignAt: 'playhead' },
      packagedMogrtPathsByKey: { 'd-mgt': 'C:\\Cache\\mogrts\\shape.mogrt' },
    });
    expect(directDrop.ok).toBe(true);
    expect(directDrop.dropped).toBe(true);
    expect(directDrop.warnings).toEqual([]);
    expect(importedMogrts[2].startTicks).toBe(String(Math.round(25.017 * TICKS_PER_SEC)));

    // 4b. Stale timeline selection on V0 must NOT override dropped track V2 under relative placement
    seq.getSelection = () => [v0Clips[0]];
    v2Clips.push(makeBricksClip(v2Clips, 27, 27.034));
    a1Clips.push(makeBricksClip(a1Clips, 27, 27.034));
    try {
      const staleSelDrop = dropBricksTrayAction({
        tray: dndTray,
        options: { alignAt: 'playhead', trackPlacement: 'relative' },
        packagedMogrtPathsByKey: { 'd-mgt': 'C:\\Cache\\mogrts\\shape.mogrt' },
      });
      expect(staleSelDrop.ok).toBe(true);
      expect(staleSelDrop.dropped).toBe(true);
      expect(staleSelDrop.insertedCount).toBe(2);
      expect(importedMogrts[3].vIdx).toBe(2);
      expect(importedMogrts[3].startTicks).toBe(String(Math.round(27.017 * TICKS_PER_SEC)));
    } finally {
      seq.getSelection = () => [];
    }

    // 4c. Empty inline packagedMogrtPathsByKey ({}) must NOT shadow trayFilePath packagedMogrtPathsByKey
    const dropFilePath = 'D:\\Temp\\drop-payload-merge.json';
    const dropFilePayload = JSON.stringify({
      tray: dndTray,
      options: { alignAt: 'playhead', trackPlacement: 'relative' },
      packagedMogrtPathsByKey: { 'd-mgt': 'C:\\Cache\\mogrts\\from-file-map.mogrt' },
    });
    const prevFileCtor = (globalThis as Record<string, unknown>).File;
    (globalThis as Record<string, unknown>).File = function (p: string) {
      return {
        get exists() {
          return p === dropFilePath;
        },
        encoding: '',
        open: () => true,
        read: () => (p === dropFilePath ? dropFilePayload : ''),
        close: () => {},
        remove: () => true,
      };
    };
    v1Clips.push(makeBricksClip(v1Clips, 29, 29.034));
    a1Clips.push(makeBricksClip(a1Clips, 29, 29.034));
    try {
      const mergedMapDrop = dropBricksTrayAction({
        trayFilePath: dropFilePath,
        deleteTempFile: false,
        packagedMogrtPathsByKey: {},
      });
      expect(mergedMapDrop.ok).toBe(true);
      expect(mergedMapDrop.dropped).toBe(true);
      expect(mergedMapDrop.insertedCount).toBe(2);
      expect(importedMogrts[4].path).toBe('C:\\Cache\\mogrts\\from-file-map.mogrt');
    } finally {
      if (prevFileCtor === undefined) {
        delete (globalThis as Record<string, unknown>).File;
      } else {
        (globalThis as Record<string, unknown>).File = prevFileCtor;
      }
    }

    // 5. Verify cepBridge v26 version alignment and >32KB temp-file forwarding of packagedMogrtPathsByKey
    expect(cepBridge.EXPECTED_HOST_VERSION).toBe('2026-12-05-v26');
    const prevCep = (globalThis as Record<string, unknown>).__adobe_cep__;
    try {
      const sentScripts: string[] = [];
      (globalThis as Record<string, unknown>).__adobe_cep__ = {
        evalScript: (script: string, cb: (r: string) => void) => {
          sentScripts.push(script);
          if (script.includes('$.albert.initialize')) {
            cb(
              JSON.stringify({
                result: { ok: true, hostVersion: cepBridge.EXPECTED_HOST_VERSION, jsxStamp: '' },
              }),
            );
            return;
          }
          cb(
            JSON.stringify({
              result: { ok: true, dropped: true, mode: 'insert', insertedCount: 1, skippedClips: [], warnings: [] },
            }),
          );
        },
      };
      const hugeClipName = 'X'.repeat(34000);
      const hugeTray = {
        ...dndTray,
        clips: [{ ...dndTray.clips[0], clipName: hugeClipName }],
      };
      const bridgeRes = await cepBridge.hostApi.dropBricksTray({
        tray: hugeTray,
        packagedMogrtPathsByKey: { 'd-mgt': 'C:\\Cache\\mogrts\\shape.mogrt' },
      });
      expect(bridgeRes.dropped).toBe(true);
      const dropCall = sentScripts.find((s) => s.includes('$.albert.dropBricksTray('));
      expect(dropCall).toBeTruthy();
      expect(dropCall).toContain('trayFilePath');
      expect(dropCall).toContain('packagedMogrtPathsByKey');
    } finally {
      (globalThis as Record<string, unknown>).__adobe_cep__ = prevCep;
    }
  });
});
