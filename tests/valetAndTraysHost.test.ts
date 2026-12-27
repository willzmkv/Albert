import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  captureSequenceFramePreviewAction,
  exportFramesAcrossRangeAction,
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
  finalizeTrayAdjustmentTargetAction,
  insertTraySelectionAction,
  planTrayTrackPlacementEs3,
  resolveTransitionCutAnchorTicks,
  resolveTrayPlacementPlanAction,
  selectTrayAdjustmentTargetAction,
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
const GLOBAL_KEYS = ['app', 'qe', 'Time', 'ProjectItemType', 'File', 'Folder', '$', 'exo', 'Command', 'UIF'] as const;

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
        const extraExisting =
          p === 'D:\\Media\\NewBroll.mp4' ||
          p === 'C:\\Cache\\adjustment-1920x1080-30-adj.prproj' ||
          p === 'D:\\Mogrts\\Title.mogrt';
        return {
          fsName: p,
          get exists() {
            return tempFiles.has(p) || extraExisting;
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
      isAdjustmentLayer: true,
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
        const extraExisting =
          p === 'C:\\Cache\\mogrts\\simple-shapes.mogrt' ||
          p === 'C:\\Cache\\synthetic\\adj-map.prproj';
        return {
          fsName: p,
          get exists() {
            return virtualFiles.has(p) || extraExisting;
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

    // 1. Round 7 (.mogrt-first): packaged .mogrt is tried first and succeeds cleanly when not marked non-adjustment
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
    expect(okFb.warnings).toEqual([]);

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

    // 4a. A placeholder as long as the Tray: the cut goes to the cut it covers, or the clips start where it started
    for (const [start, expected] of [[9.8, 9.6], [9.4, 9.6], [40, 40]]) {
      v2Clips.push(makeBricksClip(v2Clips, start, start + 1));
      const full = dropBricksTrayAction({
        tray: { ...dndTray, clips: [dndTray.clips[0]] },
        fullLengthBlock: true,
        packagedMogrtPathsByKey: { 'd-mgt': 'C:\\Cache\\mogrts\\shape.mogrt' },
      });
      expect(full.warnings).toEqual([]);
      expect(importedMogrts.pop()!.startTicks).toBe(String(Math.round(expected * TICKS_PER_SEC)));
    }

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
        fsName: p,
        get exists() {
          return p === dropFilePath || p === 'C:\\Cache\\mogrts\\from-file-map.mogrt';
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

    // 5. Verify cepBridge v43 version alignment and >24KB temp-file forwarding of packagedMogrtPathsByKey
    expect(cepBridge.EXPECTED_HOST_VERSION).toBe('2026-12-09-v49');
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

  it('generates unique capture IDs, aligns NTSC 29.97fps transition-cuts with lower-track preference and signed offsets, and supports bidirectional MOGRT -> .prproj fallback', () => {
    const TPF_2997 = 8475667200; // 254016000000 * 1001 / 30000 (29.97fps exact ticks/frame)
    function framesToTicks(f: number): number {
      return f * TPF_2997;
    }

    // 1. Unique capture ID when opts.id is omitted
    const capSeq: any = {
      sequenceID: 'seq-uniq',
      getPlayerPosition: () => ({ ticks: String(framesToTicks(60)), seconds: framesToTicks(60) / TICKS_PER_SEC }),
      getSettings: () => ({
        videoFrameWidth: 1920,
        videoFrameHeight: 1080,
        videoFrameRate: { ticks: String(TPF_2997), seconds: TPF_2997 / TICKS_PER_SEC },
      }),
      getSelection: () => [
        {
          nodeId: 'u-clip',
          name: 'BG.mp4',
          mediaType: 'Video',
          start: { ticks: String(framesToTicks(30)), seconds: framesToTicks(30) / TICKS_PER_SEC },
          end: { ticks: String(framesToTicks(90)), seconds: framesToTicks(90) / TICKS_PER_SEC },
          inPoint: { ticks: '0', seconds: 0 },
          outPoint: { ticks: String(framesToTicks(60)), seconds: framesToTicks(60) / TICKS_PER_SEC },
          projectItem: { getMediaPath: () => 'D:\\Media\\BG.mp4' },
          components: withNumItems<any>([]),
        },
      ],
      videoTracks: withNumTracks<any>([{ clips: withNumItems<any>([]) }]),
      audioTracks: withNumTracks<any>([]),
    };
    capSeq.videoTracks[0].clips.push(capSeq.getSelection()[0]);

    const cap1 = buildTrayCaptureFromSequence(capSeq, null, { name: 'One' });
    const cap2 = buildTrayCaptureFromSequence(capSeq, null, { name: 'Two' });
    expect(cap1.id).not.toBe('tray-capture');
    expect(cap2.id).not.toBe('tray-capture');
    expect(cap1.id).toMatch(/^tray-/);
    expect(cap2.id).toMatch(/^tray-/);
    expect(cap1.id).not.toBe(cap2.id);

    // 2. transition-cut NTSC 29.97fps 30-frame radius + V1 priority over V2 overlay + negative signed offset
    const cutFrame = 395; // ~00;00;13;05
    const playheadFrame = cutFrame + 30; // 254,270,016,000 ticks (> 254,016,000,000 = 1.000s!)
    const ntscSeq: any = {
      sequenceID: 'seq-ntsc',
      timebase: String(TPF_2997),
      getSettings: () => ({
        videoFrameWidth: 1920,
        videoFrameHeight: 1080,
        videoFrameRate: { ticks: String(TPF_2997), seconds: TPF_2997 / TICKS_PER_SEC },
      }),
      getPlayerPosition: () => ({ ticks: String(framesToTicks(playheadFrame)), seconds: framesToTicks(playheadFrame) / TICKS_PER_SEC }),
      getSelection: () => [],
      videoTracks: withNumTracks<any>([
        {
          // V1 real cut at cutFrame (395)
          clips: withNumItems<any>([
            { start: { ticks: '0' }, end: { ticks: String(framesToTicks(cutFrame)) } },
            { start: { ticks: String(framesToTicks(cutFrame)) }, end: { ticks: String(framesToTicks(cutFrame + 120)) } },
          ]),
        },
        {
          // V2 overlay cut 500 ticks away (within 2000-tick tolerance -> V1 must win!)
          clips: withNumItems<any>([
            { start: { ticks: '0' }, end: { ticks: String(framesToTicks(cutFrame) + 500) } },
            { start: { ticks: String(framesToTicks(cutFrame) + 500) }, end: { ticks: String(framesToTicks(cutFrame + 90)) } },
          ]),
        },
      ]),
      audioTracks: withNumTracks<any>([]),
    };

    const snapDefaultClick = resolveTransitionCutAnchorTicks(
      ntscSeq,
      framesToTicks(playheadFrame),
      3 * TPF_2997,
      15 * TPF_2997, // 0.50s totalDuration < 1.05s default radius!
    );
    expect(snapDefaultClick.snapped).toBe(true);
    expect(snapDefaultClick.anchorTicks).toBe(framesToTicks(cutFrame - 3));
    expect(snapDefaultClick.anchorTicks % TPF_2997).toBe(0);

    // Signed negative transitionCutOffsetTicks (-3 frames -> shifts right to cutFrame + 3!)
    const signedRes = resolveTransitionCutAnchorTicks(
      ntscSeq,
      framesToTicks(playheadFrame),
      -3 * TPF_2997,
      15 * TPF_2997,
    );
    expect(signedRes.snapped).toBe(true);
    expect(signedRes.anchorTicks).toBe(framesToTicks(cutFrame + 3));

    // 3. Bidirectional MOGRT -> .prproj fallback for non-adjustment MOGRT + scratch retry + FILE_NOT_FOUND
    const v0 = withNumItems<any>([]);
    const v1 = withNumItems<any>([]);
    const existingSynthBinItems: any[] = [];
    const synthScaleProp = makeProp(66.6667);
    const mgtRetryScaleProp = makeProp(75);
    const audioTracksFb = withNumTracks<any>([]);
    const removeAudioCalls: number[] = [];
    const fallbackImportMgtPaths: string[] = [];
    let addTracksCallCount = 0;

    const fbSeq: any = {
      sequenceID: 'seq-fb',
      getPlayerPosition: () => makeMockTime(5),
      getSelection: () => [],
      setSelection: () => {},
      getSettings: () => ({ videoFrameWidth: 1920, videoFrameHeight: 1080 }),
      videoTracks: withNumTracks<any>([{ clips: v0 }, { clips: v1 }]),
      audioTracks: audioTracksFb,
      importMGT: (mPath: string, sTicks: string, vIdx: number, _aIdx: number) => {
        fallbackImportMgtPaths.push(mPath);
        if (mPath.includes('fallback-to-prproj')) {
          throw new Error('Unknown error exception');
        }
        const cl = {
          nodeId: `mgt-ok-${fallbackImportMgtPaths.length}`,
          name: 'Retry Title',
          start: { ticks: sTicks, seconds: Number(sTicks) / TICKS_PER_SEC },
          end: makeMockTime(Number(sTicks) / TICKS_PER_SEC + 2),
          getMGTComponent: () => ({
            matchName: 'AE.ADBE Capsule',
            properties: withNumItems<any>([]),
          }),
          components: withNumItems<any>([
            {
              matchName: 'AE.ADBE Motion',
              displayName: 'Motion',
              properties: withNumItems<any>([
                { displayName: 'Position', getValue: () => [960, 540] },
                { displayName: 'Scale', getValue: () => mgtRetryScaleProp.getValue(), setValue: (v: unknown) => mgtRetryScaleProp.setValue(v) },
              ]),
            },
          ]),
        };
        v1.push(cl);
        return cl;
      },
      overwriteClip: (item: any, timeObj: any, vIdx: number) => {
        const cl = {
          nodeId: 'synth-ae-placed',
          name: item.name,
          start: { ticks: timeObj.ticks, seconds: timeObj.seconds },
          end: makeMockTime(timeObj.seconds + 2),
          components: withNumItems<any>([
            {
              matchName: 'AE.ADBE Motion',
              displayName: 'Motion',
              properties: withNumItems<any>([
                { displayName: 'Position', getValue: () => [960, 540] },
                { displayName: 'Scale', getValue: () => synthScaleProp.getValue(), setValue: (v: unknown) => synthScaleProp.setValue(v) },
              ]),
            },
          ]),
        };
        v0.push(cl);
        return cl;
      },
    };
    const fbQeSeq: any = {
      addTracks: (_v: number, _vi: number, a: number) => {
        addTracksCallCount += 1;
        // 3rd scratch call (mgt-retry) fails BEFORE importMGT runs -> safe direct fallback once!
        if (addTracksCallCount === 3) {
          throw new Error('QE scratch track creation failed');
        }
        for (let i = 0; i < a; i++) audioTracksFb.push({ clips: withNumItems<any>([]) });
      },
      removeAudioTrack: (idx: number) => {
        removeAudioCalls.push(idx);
        audioTracksFb.splice(idx, 1);
      },
    };
    const importFilesLog: string[][] = [];
    const rootFb = {
      name: 'Root',
      type: 2,
      children: withNumItems<any>(existingSynthBinItems),
    };

    const existingMockFiles = new Set([
      'C:\\Cache\\mogrts\\fallback-to-prproj.mogrt',
      'C:\\Cache\\mogrts\\scratch-retry.mogrt',
      'C:\\Cache\\synthetic\\ae-simple.prproj',
    ]);

    installMockGlobals({
      app: {
        enableQE: () => {},
        project: {
          rootItem: rootFb,
          activeSequence: fbSeq,
          importFiles: (paths: string[], _sup: boolean, bin: any) => {
            importFilesLog.push(paths);
            for (const p of paths) {
              const item = {
                name: 'Simple Shapes 1',
                type: 1,
                getMediaPath: () => 'G:\\Assets\\Simple Shapes 1.aegraphic',
              };
              bin.children.push(item);
            }
            return true;
          },
        },
      },
      qe: { project: { getActiveSequence: () => fbQeSeq } },
      File: function (p: string) {
        return {
          fsName: p,
          get exists() {
            return existingMockFiles.has(p);
          },
        };
      },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    const fbInsertRes = insertTraySelectionAction({
      options: { alignAt: 'playhead', collisionMode: 'stack-up', trackPlacement: 'relative' },
      packagedMogrtPathsByKey: {
        'ae-fb': 'C:\\Cache\\mogrts\\fallback-to-prproj.mogrt',
        'mgt-retry': 'C:\\Cache\\mogrts\\scratch-retry.mogrt',
        'mgt-missing': 'C:\\Cache\\mogrts\\does-not-exist.mogrt',
      },
      syntheticPathsByKey: {
        'ae-fb': 'C:\\Cache\\synthetic\\ae-simple.prproj',
      },
      tray: {
        id: 'tray-fb',
        name: 'Fallback Tray',
        clips: [
          {
            id: 'ae-fb',
            clipName: 'Simple Shapes 1',
            kind: 'mogrt',
            isAudio: false,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\Simple Shapes 1.aegraphic',
            effects: [
              {
                displayName: 'Graphic Parameters',
                matchName: 'AE.ADBE Capsule',
                mediaType: 'video',
                params: [],
              },
            ],
          },
          {
            id: 'mgt-retry',
            clipName: 'Retry Title',
            kind: 'mogrt',
            isAudio: false,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 1,
            audioTrackOffset: 0,
            mogrtPath: 'C:\\Cache\\mogrts\\scratch-retry.mogrt',
            effects: [],
          },
          {
            id: 'mgt-missing',
            clipName: 'Missing Mogrt',
            kind: 'mogrt',
            isAudio: false,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 1,
            audioTrackOffset: 0,
            mogrtPath: 'C:\\Cache\\mogrts\\does-not-exist.mogrt',
            effects: [],
          },
        ],
      },
    });

    expect(fbInsertRes.ok).toBe(true);
    expect(fbInsertRes.insertedCount).toBe(2);
    // ae-fb succeeded via .prproj fallback -> NOT in skippedClips! mgt-missing failed once cleanly.
    expect(fbInsertRes.skippedClips).toEqual(['Missing Mogrt']);
    expect((fbInsertRes.warnings as string[]).some((w) => w.includes('empacotado nativo'))).toBe(true);
    expect((fbInsertRes.warnings as string[]).some((w) => w.includes('n\u00e3o encontrado'))).toBe(true);
    expect(synthScaleProp.getValue()).toBe(100);
    expect(mgtRetryScaleProp.getValue()).toBe(100);
    // Zero double modal retry: fallback-to-prproj.mogrt called importMGT ONCE, scratch-retry called importMGT ONCE after addTracks failure!
    expect(fallbackImportMgtPaths).toEqual([
      'C:\\Cache\\mogrts\\fallback-to-prproj.mogrt',
      'C:\\Cache\\mogrts\\scratch-retry.mogrt',
    ]);
    // Scratch track removed once for ae-fb MOGRT + once for ae-fb .prproj overwriteClip (mgt-retry threw before adding scratch track)!
    expect(removeAudioCalls).toHaveLength(2);
    expect(importFilesLog).toEqual([['C:\\Cache\\synthetic\\ae-simple.prproj']]);

    // 4. Flat synthetic bin collision & FILE_NOT_FOUND validation in valetToolsHost
    const itemsBinChildren: any[] = [
      // Pre-existing flat Black Video with FourCC '1112293707' must NOT match adj-layer 1920x1080!
      { name: 'Black Video', type: 1, getMediaPath: () => '1112293707' },
      // Pre-existing flat Albert Adjustment 1280x720 must NOT match 1920x1080!
      { name: 'Albert Adjustment 1280x720', type: 1, getMediaPath: () => '1112293707' },
    ];
    const flatSynthImportCalls: string[][] = [];
    const valetPlaced: any[] = [];
    const flatSeq: any = {
      sequenceID: 'seq-valet-synth',
      getPlayerPosition: () => makeMockTime(0),
      getSelection: () => [],
      getSettings: () => ({ videoFrameWidth: 1920, videoFrameHeight: 1080 }),
      videoTracks: withNumTracks<any>([
        {
          clips: withNumItems<any>([]),
          overwriteClip: (item: any) => {
            valetPlaced.push(item);
            return true;
          },
        },
      ]),
      audioTracks: withNumTracks<any>([]),
    };
    const valetSynthFiles = new Set([
      'C:\\Cache\\adjustment-1920x1080-30-adj.prproj',
      'C:\\Cache\\solid-1920x1080-30-ff0000.prproj',
      'C:\\Cache\\solid-1920x1080-30-00ff00.prproj',
    ]);
    installMockGlobals({
      app: {
        enableQE: () => {},
        project: {
          rootItem: {
            name: 'Root',
            type: 2,
            children: withNumItems<any>([
              {
                name: 'Albert',
                type: 2,
                children: withNumItems<any>([
                  { name: 'Itens', type: 2, children: withNumItems<any>(itemsBinChildren) },
                ]),
              },
            ]),
          },
          activeSequence: flatSeq,
          importFiles: (paths: string[], _sup: boolean, bin: any) => {
            flatSynthImportCalls.push(paths);
            for (const p of paths) {
              if (p.includes('adjustment')) {
                bin.children.push({
                  name: 'Adjustment Layer',
                  type: 1,
                  tagPath: p,
                  getMediaPath: () => '1112293707',
                });
              } else {
                // Simulate Premiere naming BOTH solids identically 'Color Matte' + FourCC '1129270354' directly in bin!
                bin.children.push({
                  name: 'Color Matte',
                  type: 1,
                  tagPath: p,
                  getMediaPath: () => '1129270354',
                });
              }
            }
            return true;
          },
        },
      },
      qe: { project: { getActiveSequence: () => null } },
      File: function (p: string) {
        return {
          fsName: p,
          get exists() {
            return valetSynthFiles.has(p);
          },
        };
      },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    // Missing synthetic .prproj file must fail with FILE_NOT_FOUND without calling importFiles
    const missingSynth = executeValetToolAction({
      toolId: 'adj-layer',
      syntheticPrprojPath: 'C:\\Cache\\missing-adj.prproj',
      itemName: 'Adjustment Layer',
    });
    expect(missingSynth).toMatchObject({ ok: false, code: 'FILE_NOT_FOUND' });
    expect(flatSynthImportCalls).toHaveLength(0);

    // Import 1920x1080 Adj Layer -> does NOT collide with Black Video or 1280x720 Adj Layer
    const adj1 = executeValetToolAction({
      toolId: 'adj-layer',
      syntheticPrprojPath: 'C:\\Cache\\adjustment-1920x1080-30-adj.prproj',
      itemName: 'Adjustment Layer',
      width: 1920,
      height: 1080,
    });
    expect(adj1.ok).toBe(true);
    // Import Red solid -> does NOT collide with Adj Layer (1112293707)
    const solidRed = executeValetToolAction({
      toolId: 'solid',
      syntheticPrprojPath: 'C:\\Cache\\solid-1920x1080-30-ff0000.prproj',
      itemName: 'Color Matte',
      width: 1920,
      height: 1080,
      colorHex: '#FF0000',
    });
    expect(solidRed.ok).toBe(true);
    // Import Green solid -> does NOT collide with Red solid even with identical 'Color Matte' + '1129270354'!
    const solidGreen = executeValetToolAction({
      toolId: 'solid',
      syntheticPrprojPath: 'C:\\Cache\\solid-1920x1080-30-00ff00.prproj',
      itemName: 'Color Matte',
      width: 1920,
      height: 1080,
      colorHex: '#00FF00',
    });
    expect(solidGreen.ok).toBe(true);
    // Re-inserting Red solid reuses Red solid from syntheticPrprojRegistry without re-importing!
    const solidRedAgain = executeValetToolAction({
      toolId: 'solid',
      syntheticPrprojPath: 'C:\\Cache\\solid-1920x1080-30-ff0000.prproj',
      itemName: 'Color Matte',
      width: 1920,
      height: 1080,
      colorHex: '#FF0000',
    });
    expect(solidRedAgain.ok).toBe(true);

    expect(flatSynthImportCalls).toEqual([
      ['C:\\Cache\\adjustment-1920x1080-30-adj.prproj'],
      ['C:\\Cache\\solid-1920x1080-30-ff0000.prproj'],
      ['C:\\Cache\\solid-1920x1080-30-00ff00.prproj'],
    ]);
    expect(valetPlaced.map((x) => x.tagPath)).toEqual([
      'C:\\Cache\\adjustment-1920x1080-30-adj.prproj',
      'C:\\Cache\\solid-1920x1080-30-ff0000.prproj',
      'C:\\Cache\\solid-1920x1080-30-00ff00.prproj',
      'C:\\Cache\\solid-1920x1080-30-ff0000.prproj',
    ]);

    // 5. Shared ProjectItem In/Out restore, 1080p vs 4K isolation, Schwarzvideo/aeg guard, and MOGRT->prproj warning
    let sharedIn = String(5 * TICKS_PER_SEC);
    let sharedOut = String(9 * TICKS_PER_SEC);
    const sharedClipItem: any = {
      name: 'SharedClip.mp4',
      type: 1,
      getMediaPath: () => 'D:\\Media\\SharedClip.mp4',
      getInPoint: () => ({ ticks: sharedIn }),
      getOutPoint: () => ({ ticks: sharedOut }),
      clearInPoint: () => {
        sharedIn = '';
      },
      clearOutPoint: () => {
        sharedOut = '';
      },
      setInPoint: (tk: string) => {
        sharedIn = String(tk);
      },
      setOutPoint: (tk: string) => {
        sharedOut = String(tk);
      },
    };
    const aegRescuedLog: string[] = [];
    const bin4kTest: any[] = [
      { name: 'Schwarzvideo', type: 1, getMediaPath: () => '1112293707' },
      { name: 'Albert Adjustment 1920x1080', type: 1, getMediaPath: () => '1112293707' },
      sharedClipItem,
    ];
    const sharedOverwriteInOutSnapshot: Array<{ inTk: string; outTk: string }> = [];
    const v0Shared = withNumItems<any>([]);
    const v1Shared = withNumItems<any>([]);
    const seqShared: any = {
      sequenceID: 'seq-shared-io',
      getPlayerPosition: () => makeMockTime(10),
      getSelection: () => [],
      setSelection: () => {},
      getSettings: () => ({ videoFrameWidth: 3840, videoFrameHeight: 2160 }),
      videoTracks: withNumTracks<any>([{ clips: v0Shared }, { clips: v1Shared }]),
      audioTracks: withNumTracks<any>([]),
      importMGT: () => {
        throw new Error('Unknown error exception');
      },
      overwriteClip: (item: any, timeObj: any, vIdx: number) => {
        if (item === sharedClipItem) {
          sharedOverwriteInOutSnapshot.push({ inTk: sharedIn, outTk: sharedOut });
        }
        const targetClips = seqShared.videoTracks[vIdx]?.clips ?? v0Shared;
        const cl = {
          nodeId: `sh-${vIdx}-${targetClips.length}`,
          name: item.name,
          start: { ticks: timeObj.ticks, seconds: timeObj.seconds },
          end: makeMockTime(timeObj.seconds + 2),
          components: withNumItems<any>([]),
        };
        targetClips.push(cl);
        return cl;
      },
    };
    const test5Files = new Set([
      'D:\\Media\\SharedClip.mp4',
      'C:\\Cache\\adjustment-3840x2160-30-adj.prproj',
      'C:\\Cache\\mogrts\\broken.mogrt',
      'C:\\Cache\\synthetic\\adjustment-3840x2160-30-adj-aeg1234567890ab.prproj',
    ]);
    installMockGlobals({
      app: {
        enableQE: () => {},
        project: {
          rootItem: { name: 'Root', type: 2, children: withNumItems<any>(bin4kTest) },
          activeSequence: seqShared,
          importFiles: (paths: string[], _sup: boolean, bin: any) => {
            for (const p of paths) {
              aegRescuedLog.push(p);
              bin.children.push({
                name: p.includes('aeg1234567890ab') ? 'AE Template 4K' : 'Albert Adjustment 3840x2160',
                type: 1,
                getMediaPath: () => p,
              });
            }
            return true;
          },
        },
      },
      qe: {
        project: {
          getActiveSequence: () => ({
            addTracks: (v: number) => {
              for (let i = 0; i < v; i++) {
                seqShared.videoTracks.push({ clips: withNumItems<any>([]) });
              }
            },
          }),
        },
      },
      File: function (p: string) {
        return {
          fsName: p,
          get exists() {
            return test5Files.has(p);
          },
        };
      },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    const sharedRes = insertTraySelectionAction({
      options: { alignAt: 'playhead', collisionMode: 'stack-up', trackPlacement: 'relative' },
      packagedMogrtPathsByKey: { m1: 'C:\\Cache\\mogrts\\broken.mogrt' },
      syntheticPathsByKey: { m1: 'C:\\Cache\\synthetic\\adjustment-3840x2160-30-adj-aeg1234567890ab.prproj' },
      tray: {
        id: 't-shared',
        name: 'Shared & 4K',
        clips: [
          {
            id: 'v1',
            clipName: 'SharedClip.mp4',
            kind: 'video',
            isAudio: false,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: String(1 * TICKS_PER_SEC),
            outPointTicks: String(3 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mediaPath: 'D:\\Media\\SharedClip.mp4',
            effects: [],
          },
          {
            id: 'm1',
            clipName: 'AE Template',
            kind: 'mogrt',
            isAudio: false,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 1,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\AE Template.aegraphic',
            effects: [],
          },
        ],
      },
    });
    expect(sharedRes).toEqual({
      ok: true,
      mode: 'insert',
      insertedCount: 2,
      skippedClips: [],
      warnings: expect.any(Array),
    });
    // While overwriteClip ran, trim [1s..3s] was active; afterwards original [5s..9s] was restored!
    expect(sharedOverwriteInOutSnapshot).toEqual([
      { inTk: String(1 * TICKS_PER_SEC), outTk: String(3 * TICKS_PER_SEC) },
    ]);
    expect(sharedIn).toBe(String(5 * TICKS_PER_SEC));
    expect(sharedOut).toBe(String(9 * TICKS_PER_SEC));
    // Schwarzvideo & 1080p items were NOT falsely reused for 4K aegraphic .prproj!
    expect(aegRescuedLog).toEqual(['C:\\Cache\\synthetic\\adjustment-3840x2160-30-adj-aeg1234567890ab.prproj']);
    expect((sharedRes.warnings as string[]).some((w) => w.includes('Unknown error exception'))).toBe(true);

    // Executing 4K solid/adj tool MUST NOT collide with 1920x1080 Adjustment Layer
    const valet4k = executeValetToolAction({
      toolId: 'adj-layer',
      syntheticPrprojPath: 'C:\\Cache\\adjustment-3840x2160-30-adj.prproj',
      itemName: 'Adjustment Layer',
      width: 3840,
      height: 2160,
    });
    expect(valet4k.ok).toBe(true);
    expect(aegRescuedLog).toContain('C:\\Cache\\adjustment-3840x2160-30-adj.prproj');
  });

  it('rejects dead importMGT sentinel stubs without double modal retry, blocks empty-path Black Video reuse while reusing native .aegraphic across bins, and prioritizes V1 adjacent cut over V2 isolated edge at 32 frames @ 29.97fps', () => {
    const TPF_2997 = 8475667200;
    const framesToTicks = (f: number) => f * TPF_2997;

    // 1. Dead sentinel { nodeId: '00000000', projectItem: null } -> single importMGT attempt, .prproj fallback w/ viaPrprojFallback suffix, honest insertedCount!
    const preExistingAtAnchor = {
      nodeId: 'existing-clip-v1',
      name: 'PreExisting',
      start: { ticks: String(10 * TICKS_PER_SEC), seconds: 10 },
      end: makeMockTime(12),
      components: withNumItems<any>([]),
    };
    const v0 = withNumItems<any>([preExistingAtAnchor]);
    const v1 = withNumItems<any>([]);
    const audioTracks = withNumTracks<any>([]);
    const mgtCalls: Array<{ path: string; vIdx: number; aIdx: number }> = [];
    const mockSynthFiles = new Set([
      'C:\\Cache\\mogrts\\dead-stub.mogrt',
      'C:\\Cache\\synthetic\\simple-shapes-aeg.prproj',
    ]);
    const stubRoot = {
      name: 'Root',
      type: 2,
      children: withNumItems<any>([]),
      createBin: (name: string) => {
        const b: any = {
          name,
          type: 2,
          children: withNumItems<any>([]),
          createBin: (sub: string) => {
            const sb: any = { name: sub, type: 2, children: withNumItems<any>([]) };
            b.children.push(sb);
            return sb;
          },
        };
        stubRoot.children.push(b);
        return b;
      },
    };

    const stubSeq: any = {
      sequenceID: 'seq-dead-stub',
      getPlayerPosition: () => makeMockTime(10),
      getSelection: () => [],
      setSelection: () => {},
      getSettings: () => ({ videoFrameWidth: 3840, videoFrameHeight: 2160 }),
      videoTracks: withNumTracks<any>([{ clips: v0 }, { clips: v1 }]),
      audioTracks,
      importMGT: (mPath: string, _ticks: string, vIdx: number, aIdx: number) => {
        mgtCalls.push({ path: mPath, vIdx, aIdx });
        // Premiere Pro 27 native failure sentinel: truthy object with zero nodeId & null projectItem, nothing added to track
        return { nodeId: '00000000', projectItem: null };
      },
      overwriteClip: (item: any, timeObj: any, vIdx: number) => {
        const placed = {
          nodeId: `prproj-fb-${vIdx}-${stubSeq.videoTracks[vIdx].clips.length}`,
          name: item.name,
          start: { ticks: timeObj.ticks, seconds: timeObj.seconds },
          end: makeMockTime(timeObj.seconds + 2),
          components: withNumItems<any>([]),
        };
        stubSeq.videoTracks[vIdx].clips.push(placed);
        return placed;
      },
    };

    const stubQeSeq = {
      addTracks: (_v: number, _vi: number, a: number) => {
        for (let i = 0; i < a; i++) audioTracks.push({ clips: withNumItems<any>([]) });
      },
      removeAudioTrack: (idx: number) => {
        audioTracks.splice(idx, 1);
      },
    };

    installMockGlobals({
      app: {
        enableQE: () => {},
        project: {
          rootItem: stubRoot,
          activeSequence: stubSeq,
          importFiles: (paths: string[], _sup: boolean, bin: any) => {
            for (const p of paths) {
              bin.children.push({
                name: 'Simple Shapes 1 (4004ab0a)',
                type: 1,
                getMediaPath: () => p,
              });
            }
            return true;
          },
        },
      },
      qe: { project: { getActiveSequence: () => stubQeSeq } },
      File: function (p: string) {
        return {
          fsName: p,
          get exists() {
            return mockSynthFiles.has(p);
          },
        };
      },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    const stubRes = insertTraySelectionAction({
      options: { alignAt: 'playhead', collisionMode: 'overwrite', trackPlacement: 'relative' },
      packagedMogrtPathsByKey: { ss1: 'C:\\Cache\\mogrts\\dead-stub.mogrt' },
      syntheticPathsByKey: { ss1: 'C:\\Cache\\synthetic\\simple-shapes-aeg.prproj' },
      tray: {
        id: 'tray-stub',
        name: 'Stub Test',
        clips: [
          {
            id: 'ss1',
            clipName: 'Simple Shapes 1 (4004ab0a)',
            kind: 'mogrt',
            isAudio: false,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\Simple Shapes 1 (4004ab0a).aegraphic',
            effects: [
              {
                displayName: 'Graphic Parameters',
                matchName: 'AE.ADBE Capsule',
                mediaType: 'video',
                params: [],
              },
            ],
          },
        ],
      },
    });

    // Zero retry of importMGT on dead stub! Fallback .prproj succeeds once with both full explanatory messages!
    expect(mgtCalls).toHaveLength(1);
    expect(stubRes.ok).toBe(true);
    expect(stubRes.insertedCount).toBe(1);
    expect(stubRes.skippedClips).toEqual([]);
    expect((stubRes.warnings as string[]).some((w) => w.includes('MOGRT falhou (falha ao importar MOGRT.); inserido via fallback .prproj.'))).toBe(true);
    expect((stubRes.warnings as string[]).some((w) => w.includes('(inserido via .prproj; par\u00e2metros Capsule de .aegraphic exigem .mogrt empacotado nativo)'))).toBe(true);

    // Without .prproj fallback, dead sentinel must fail cleanly with insertedCount: 0 and skippedClips: ['Simple Shapes 1 (4004ab0a)']
    const noFbRes = insertTraySelectionAction({
      options: { alignAt: 'playhead', collisionMode: 'overwrite', trackPlacement: 'relative' },
      packagedMogrtPathsByKey: { ssNoFb: 'C:\\Cache\\mogrts\\dead-stub.mogrt' },
      tray: {
        id: 'tray-stub-no-fb',
        name: 'Stub No FB',
        clips: [
          {
            id: 'ssNoFb',
            clipName: 'Simple Shapes 1 (4004ab0a)',
            kind: 'mogrt',
            isAudio: false,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            effects: [
              {
                displayName: 'Graphic Parameters',
                matchName: 'AE.ADBE Capsule',
                mediaType: 'video',
                params: [],
              },
            ],
          },
        ],
      },
    });
    expect(mgtCalls).toHaveLength(2); // Exactly +1 call, zero duplicate retries!
    expect(noFbRes.ok).toBe(true);
    expect(noFbRes.insertedCount).toBe(0);
    expect(noFbRes.skippedClips).toEqual(['Simple Shapes 1 (4004ab0a)']);

    // 2. Round 3:
    //   (a) Non-adjustment .aegraphic STILL reuses global Animation Composer > Packs > Assets while rejecting empty Black Video;
    //   (b) External non-adjustment acAssetItem (even with DOM undefined isAdjustmentLayer) is BLOCKED for isAdjustmentLayer:true;
    //   (c) .aegraphic .prproj with placed.isAdjustmentLayer() === true succeeds without fallback;
    //   (d) .aegraphic .prproj with placed.isAdjustmentLayer() === false is removed (remove(false,false)), replaced with adjfallback:<id> (1112293707), applies AE.ADBE Geometry2, and suppresses Graphic Parameters warning!
    const acNonAdjItem = {
      name: 'Simple Shapes 1 (4004ab0a)',
      type: 1,
      getMediaPath: () => 'G:\\Assets\\Simple Shapes 1 (4004ab0a).aegraphic',
    };
    const acAssetItem = {
      name: 'Map - Random Rotating Stripes (ae64f693)',
      type: 1,
      // Real Premiere ClipProjectItem lacks boolean isAdjustmentLayer -> undefined!
      getMediaPath: () => 'G:\\Assets\\Map - Random Rotating Stripes (ae64f693).aegraphic',
    };
    const fakeEmptyBlackVideo = {
      name: 'Map - Random Rotating Stripes (ae64f693)',
      type: 1,
      isAdjustmentLayer: true,
      getMediaPath: () => '',
    };
    const traysBinMock = { name: 'Trays', type: 2, children: withNumItems<any>([fakeEmptyBlackVideo]) };
    const assetsRootMock = {
      name: 'Root',
      type: 2,
      children: withNumItems<any>([
        traysBinMock,
        {
          name: 'Animation Composer',
          type: 2,
          children: withNumItems<any>([
            {
              name: 'Packs',
              type: 2,
              children: withNumItems<any>([
                { name: 'Assets', type: 2, children: withNumItems<any>([acNonAdjItem, acAssetItem]) },
              ]),
            },
          ]),
        },
      ]),
    };

    const usedItemsLog: any[] = [];
    const removedClipIds: string[] = [];
    const removeCallsArgs: Array<[boolean, boolean]> = [];
    const globalImportCalls: string[][] = [];
    const vTrack0Clips = withNumItems<any>([]);
    let nextTrackPlacedSeq = 0;
    let currentPlayerPosSec = 5;
    let returnFalseAdjForAegraphic = false;
    const transformScaleHeightProps: any[] = [];

    const globalReuseSeq: any = {
      sequenceID: 'seq-global-ae',
      getPlayerPosition: () => makeMockTime(currentPlayerPosSec),
      getSelection: () => [],
      setSelection: () => {},
      getSettings: () => ({ videoFrameWidth: 3840, videoFrameHeight: 2160 }),
      videoTracks: withNumTracks<any>([{ clips: vTrack0Clips }]),
      audioTracks: withNumTracks<any>([]),
      importMGT: () => {
        throw new Error('force-prproj-fallback');
      },
      overwriteClip: (item: any, timeObj: any, vIdx: number) => {
        usedItemsLog.push(item);
        nextTrackPlacedSeq += 1;
        const clipComps = withNumItems<any>([]);
        const isPure1112 = item.getMediaPath && item.getMediaPath() === '1112293707';
        const isAdjFlag = isPure1112 ? true : !returnFalseAdjForAegraphic;
        const placedId = `ae-placed-${nextTrackPlacedSeq}`;
        const placed: any = {
          nodeId: placedId,
          name: item.name,
          projectItem: item,
          start: { ticks: timeObj.ticks, seconds: timeObj.seconds },
          end: makeMockTime(timeObj.seconds + 2),
          isAdjustmentLayer: () => isAdjFlag,
          components: clipComps,
          remove: (ripple: boolean, align: boolean) => {
            removedClipIds.push(placedId);
            removeCallsArgs.push([ripple, align]);
            const idx = globalReuseSeq.videoTracks[vIdx].clips.indexOf(placed);
            if (idx >= 0) globalReuseSeq.videoTracks[vIdx].clips.splice(idx, 1);
          },
        };
        globalReuseSeq.videoTracks[vIdx].clips.push(placed);
        return placed;
      },
    };
    const globalQeSeq: any = {
      getVideoTrackAt: (vIdx: number) => ({
        numItems: globalReuseSeq.videoTracks[vIdx].clips.length,
        getItemAt: (idx: number) => {
          const dc = globalReuseSeq.videoTracks[vIdx].clips[idx];
          if (!dc) return null;
          return {
            name: dc.name,
            start: dc.start,
            addVideoEffect: (fx: { name: string; matchName: string }) => {
              const scaleHProp = Object.assign(makeProp(100), { displayName: 'Scale Height' });
              transformScaleHeightProps.push(scaleHProp);
              dc.components.push({
                displayName: fx.name,
                matchName: fx.matchName,
                properties: withNumItems([scaleHProp]),
              });
            },
          };
        },
      }),
    };

    const nonAdjAePrprojPath = 'C:\\Cache\\synthetic\\aegraphic-3840x2160-simple-shapes.prproj';
    const globalPrprojPath = 'C:\\Cache\\synthetic\\map-3840x2160-adj-aegabcdef12.prproj';
    const globalPureAdjPrprojPath = 'C:\\Cache\\synthetic\\adjustment-3840x2160-29_97-000000.prproj';
    const rejectedAePrprojPath = 'C:\\Cache\\synthetic\\map-3840x2160-adj-aegdead1111.prproj';
    const globalMockFiles = new Set([
      nonAdjAePrprojPath,
      globalPrprojPath,
      globalPureAdjPrprojPath,
      rejectedAePrprojPath,
    ]);

    installMockGlobals({
      app: {
        enableQE: () => {},
        project: {
          rootItem: assetsRootMock,
          activeSequence: globalReuseSeq,
          importFiles: (paths: string[], _sup: boolean, bin: any) => {
            globalImportCalls.push(paths);
            for (const p of paths) {
              const isPure = p === globalPureAdjPrprojPath;
              bin.children.push({
                name: isPure ? 'Albert Adjustment 3840x2160' : 'Imported AE Synthetic',
                type: 1,
                getMediaPath: () =>
                  isPure
                    ? '1112293707'
                    : p === globalPrprojPath
                      ? 'G:\\Assets\\Map - Random Rotating Stripes (ae64f693).aegraphic'
                      : p === rejectedAePrprojPath
                        ? 'G:\\Assets\\Map 2 - Dead Adj (dead1111).aegraphic'
                        : p,
              });
            }
            return true;
          },
        },
      },
      qe: {
        project: {
          getActiveSequence: () => globalQeSeq,
          getVideoEffectByName: (name: string) =>
            name === 'AE.ADBE Geometry2' || name === 'Transform'
              ? { name: 'Transform', matchName: 'AE.ADBE Geometry2' }
              : null,
        },
      },
      File: function (p: string) {
        return {
          fsName: p,
          get exists() {
            return globalMockFiles.has(p);
          },
        };
      },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    // (a) Non-adjustment .aegraphic STILL reuses global acNonAdjItem without calling importFiles
    const nonAdjReuseRes = insertTraySelectionAction({
      options: { alignAt: 'playhead', collisionMode: 'overwrite', trackPlacement: 'relative' },
      packagedMogrtPathsByKey: { ssNonAdj: 'C:\\Cache\\mogrts\\missing-or-fail.mogrt' },
      syntheticPathsByKey: { ssNonAdj: nonAdjAePrprojPath },
      tray: {
        id: 'tray-non-adj-global',
        name: 'NonAdj Global',
        clips: [
          {
            id: 'ssNonAdj',
            clipName: 'Simple Shapes 1 (4004ab0a)',
            kind: 'mogrt',
            isAudio: false,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\Simple Shapes 1 (4004ab0a).aegraphic',
            effects: [],
          },
        ],
      },
    });
    expect(nonAdjReuseRes.ok).toBe(true);
    expect(nonAdjReuseRes.insertedCount).toBe(1);
    expect(usedItemsLog[0]).toBe(acNonAdjItem);
    expect(globalImportCalls).toHaveLength(0);

    // (b) + (c) External non-adjustment acAssetItem MUST BE BLOCKED for isAdjustmentLayer:true -> imports globalPrprojPath;
    //     when placed.isAdjustmentLayer() returns true, accepted cleanly WITHOUT touching adjfallback:<id>!
    currentPlayerPosSec = 10;
    const reuseRes = insertTraySelectionAction({
      options: { alignAt: 'playhead', collisionMode: 'overwrite', trackPlacement: 'relative' },
      syntheticPathsByKey: {
        map1: globalPrprojPath,
        'adjfallback:map1': globalPureAdjPrprojPath,
      },
      tray: {
        id: 'tray-global-ae',
        name: 'Map Global',
        clips: [
          {
            id: 'map1',
            clipName: 'Map - Random Rotating Stripes (ae64f693)',
            kind: 'mogrt',
            isAudio: false,
            isAdjustmentLayer: true,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\Map - Random Rotating Stripes (ae64f693).aegraphic',
            syntheticSpec: { kind: 'adjustment', width: 3840, height: 2160 },
            effects: [],
          },
        ],
      },
    });
    expect(reuseRes.ok).toBe(true);
    expect(reuseRes.insertedCount).toBe(1);
    expect(usedItemsLog[1]).not.toBe(acAssetItem);
    expect(usedItemsLog[1]).not.toBe(fakeEmptyBlackVideo);
    expect(globalImportCalls).toEqual([[globalPrprojPath]]);
    expect(removedClipIds).toEqual([]);

    // (d) When Premiere ignores IsAdjustmentLayer on .aegraphic MasterClip and placed.isAdjustmentLayer() returns false:
    //     removes opaque clip via remove(false, false), falls back to adjfallback:map2 (1112293707), applies AE.ADBE Geometry2, suppresses Graphic Parameters warning!
    currentPlayerPosSec = 15;
    returnFalseAdjForAegraphic = true;
    const prevClipCountBeforeD = vTrack0Clips.length;
    const pureAdjFbRes = insertTraySelectionAction({
      options: { alignAt: 'playhead', collisionMode: 'overwrite', trackPlacement: 'relative' },
      syntheticPathsByKey: {
        map2: rejectedAePrprojPath,
        'adjfallback:map2': globalPureAdjPrprojPath,
      },
      tray: {
        id: 'tray-adj-fallback',
        name: 'Map Pure Adj Fallback',
        clips: [
          {
            id: 'map2',
            clipName: 'Map 2 - Dead Adj (dead1111)',
            kind: 'mogrt',
            isAudio: false,
            isAdjustmentLayer: true,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\Map 2 - Dead Adj (dead1111).aegraphic',
            syntheticSpec: { kind: 'adjustment', width: 3840, height: 2160 },
            effects: [
              {
                effectName: 'Graphic Parameters',
                matchName: 'AE.ADBE Capsule',
                isAudio: false,
                properties: [],
              },
              {
                effectName: 'Transform',
                matchName: 'AE.ADBE Geometry2',
                isAudio: false,
                properties: [
                  {
                    paramIndex: 0,
                    displayName: 'Scale Height',
                    kind: 'number',
                    value: 130,
                    isTimeVarying: false,
                  },
                ],
              },
            ],
          },
        ],
      },
    });
    expect(pureAdjFbRes.ok).toBe(true);
    expect(pureAdjFbRes.insertedCount).toBe(1);
    expect(pureAdjFbRes.skippedClips).toEqual([]);
    expect(removeCallsArgs).toEqual([[false, false]]);
    expect(removedClipIds).toHaveLength(1);
    // Opaque .aegraphic clip was removed and replaced by pure 1112293707 Adjustment Layer on track
    expect(vTrack0Clips).toHaveLength(prevClipCountBeforeD + 1);
    const finalPlacedAdj = vTrack0Clips[vTrack0Clips.length - 1];
    expect(finalPlacedAdj.projectItem.getMediaPath()).toBe('1112293707');
    expect(finalPlacedAdj.isAdjustmentLayer()).toBe(true);
    expect(transformScaleHeightProps[0].getValue()).toBe(130);
    // Honest warning explaining fallback 1112293707 omits AE.ADBE Capsule and includes cmdDiag
    expect(
      (pureAdjFbRes.warnings as string[]).some(
        (w) =>
          /Graphic Parameters/i.test(w) &&
          /1112293707/.test(w) &&
          /AE\.ADBE\s*Capsule/i.test(w) &&
          /exo=undef/.test(w),
      ),
    ).toBe(true);
    expect(globalImportCalls).toEqual([
      [globalPrprojPath],
      [rejectedAePrprojPath],
      [globalPureAdjPrprojPath],
    ]);

    // Repeat insert in the same project skips re-importing rejectedAePrprojPath directly to cached pure Adjustment Layer!
    currentPlayerPosSec = 20;
    const repeatFbRes = insertTraySelectionAction({
      options: { alignAt: 'playhead', collisionMode: 'overwrite', trackPlacement: 'relative' },
      syntheticPathsByKey: {
        map2: rejectedAePrprojPath,
        'adjfallback:map2': globalPureAdjPrprojPath,
      },
      tray: {
        id: 'tray-adj-fallback-repeat',
        name: 'Map Pure Adj Fallback Repeat',
        clips: [
          {
            id: 'map2',
            clipName: 'Map 2 - Dead Adj (dead1111)',
            kind: 'mogrt',
            isAudio: false,
            isAdjustmentLayer: true,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\Map 2 - Dead Adj (dead1111).aegraphic',
            syntheticSpec: { kind: 'adjustment', width: 3840, height: 2160 },
            effects: [],
          },
        ],
      },
    });
    expect(repeatFbRes.ok).toBe(true);
    expect(repeatFbRes.insertedCount).toBe(1);
    expect(globalImportCalls).toHaveLength(3);
    expect(removedClipIds).toHaveLength(1);
    returnFalseAdjForAegraphic = false;

    // When NO native .aegraphic exists in project, fake empty-path Black Video MUST still be rejected -> forces importFiles!
    currentPlayerPosSec = 25;
    const missingNativeAePrproj = 'C:\\Cache\\synthetic\\other-3840x2160-adj-aeg00001111.prproj';
    globalMockFiles.add(missingNativeAePrproj);
    const noMatchRes = insertTraySelectionAction({
      options: { alignAt: 'playhead', collisionMode: 'overwrite', trackPlacement: 'relative' },
      syntheticPathsByKey: { other1: missingNativeAePrproj },
      tray: {
        id: 'tray-reject-empty-mp',
        name: 'Reject Empty',
        clips: [
          {
            id: 'other1',
            clipName: 'Map - Random Rotating Stripes (ae64f693)', // Collides by nameHint with fakeEmptyBlackVideo!
            kind: 'mogrt',
            isAudio: false,
            isAdjustmentLayer: true,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\Brand New Unloaded.aegraphic',
            syntheticSpec: { kind: 'adjustment', width: 3840, height: 2160 },
            effects: [],
          },
        ],
      },
    });
    expect(noMatchRes.ok).toBe(true);
    expect(globalImportCalls[globalImportCalls.length - 1]).toEqual([missingNativeAePrproj]);
    expect(usedItemsLog[usedItemsLog.length - 1]).not.toBe(fakeEmptyBlackVideo);

    // 3. V1 real adjacent cut (frame 393) 32 frames (1.0677s) before CTI (frame 425) MUST win over isolated V2 clip end edge (frame 404, 0.70s from CTI)!
    const realCutSeq: any = {
      sequenceID: 'seq-cut-32f',
      timebase: String(TPF_2997),
      getSettings: () => ({
        videoFrameWidth: 3840,
        videoFrameHeight: 2160,
        videoFrameRate: { ticks: String(TPF_2997), seconds: TPF_2997 / TICKS_PER_SEC },
      }),
      getPlayerPosition: () => ({ ticks: String(framesToTicks(425)), seconds: framesToTicks(425) / TICKS_PER_SEC }),
      getSelection: () => [],
      setSelection: () => {},
      videoTracks: withNumTracks<any>([
        {
          clips: withNumItems<any>([
            { nodeId: 'v1-a', start: { ticks: '0' }, end: { ticks: String(framesToTicks(393)) } },
            { nodeId: 'v1-b', start: { ticks: String(framesToTicks(393)) }, end: { ticks: String(framesToTicks(500)) } },
          ]),
        },
        {
          // Isolated overlay clip whose end (404f) is closer to CTI (425f = 21f = 0.70s) than V1 cut (393f = 32f = 1.0677s)
          clips: withNumItems<any>([
            { nodeId: 'v2-iso', start: { ticks: String(framesToTicks(389)) }, end: { ticks: String(framesToTicks(404)) } },
          ]),
        },
      ]),
      audioTracks: withNumTracks<any>([]),
    };

    const snap32f = resolveTransitionCutAnchorTicks(
      realCutSeq,
      framesToTicks(425),
      4 * TPF_2997,
      15 * TPF_2997,
    );
    expect(snap32f.snapped).toBe(true);
    expect(snap32f.anchorTicks).toBe(framesToTicks(389));
  });

  it('retries immediately with adjfallback (1112293707) when importFiles returns false on aegraphic-adj1.prproj, omits opaque MOGRT, and caches import failure across repeats', () => {
    const legacyTrayAdjItem = {
      name: 'Legacy Map (ae64f693)',
      type: 1,
      getMediaPath: () => '1112293707',
    };
    const traysBin = { name: 'Trays', type: 2, children: withNumItems<any>([legacyTrayAdjItem]) };
    const assetsRoot = { name: 'Root', type: 2, children: withNumItems<any>([traysBin]) };

    const brokenAePrproj = 'C:\\Cache\\synthetic\\aegraphic-3840x2160-29.97-n11223344-aegdeadc0de12-adj1.prproj';
    const pureAdjFallbackPrproj = 'C:\\Cache\\synthetic\\adjustment-3840x2160-29.97-r4pure01.prproj';
    const packagedMapMogrt = 'C:\\Cache\\mogrts\\map-r4-opaque.mogrt';
    const promoAdj1Mp4 = 'G:\\Media\\promo-adj1.mp4';
    const mockExistingFiles = new Set([
      brokenAePrproj,
      pureAdjFallbackPrproj,
      packagedMapMogrt,
      promoAdj1Mp4,
    ]);

    const importFilesLog: string[][] = [];
    const importMgtCalls: string[] = [];
    const overwriteThrowPrproj = 'C:\\Cache\\synthetic\\aegraphic-3840x2160-29.97-n55667788-aegdeadb00b34-adj1.prproj';
    mockExistingFiles.add(overwriteThrowPrproj);
    const brokenPureAdj = 'C:\\Cache\\synthetic\\adjustment-3840x2160-29.97-r4brokenpure.prproj';
    const legacyPureAdjPrproj = 'C:\\Cache\\synthetic\\adjustment-3840x2160-29.97-r4legacy.prproj';
    mockExistingFiles.add(brokenPureAdj);
    mockExistingFiles.add(legacyPureAdjPrproj);

    let curPlayheadSec = 10;
    const vClips = withNumItems<any>([]);
    let nextNodeSeq = 0;
    const geomScaleHeightProps: any[] = [];

    const seqMock: any = {
      sequenceID: 'seq-r4-importfiles-false',
      getPlayerPosition: () => makeMockTime(curPlayheadSec),
      getSelection: () => [],
      setSelection: () => {},
      getSettings: () => ({ videoFrameWidth: 3840, videoFrameHeight: 2160 }),
      videoTracks: withNumTracks<any>([{ clips: vClips }]),
      audioTracks: withNumTracks<any>([]),
      importMGT: (mgtPath: string) => {
        importMgtCalls.push(mgtPath);
        throw new Error('opaque-mogrt-should-not-run');
      },
      overwriteClip: (item: any, timeObj: any, vIdx: number) => {
        if (item.name === 'Throw On Overwrite AE') {
          throw new Error('overwrite-aegraphic-failed');
        }
        nextNodeSeq += 1;
        const comps = withNumItems<any>([]);
        const placed: any = {
          nodeId: `r4-clip-${nextNodeSeq}`,
          name: item.name,
          projectItem: item,
          start: { ticks: timeObj.ticks, seconds: timeObj.seconds },
          end: makeMockTime(timeObj.seconds + 2),
          isAdjustmentLayer: () => item.getMediaPath && item.getMediaPath() === '1112293707',
          components: comps,
          remove: vi.fn(),
        };
        seqMock.videoTracks[vIdx].clips.push(placed);
        return placed;
      },
    };
    const qeSeqMock: any = {
      getVideoTrackAt: (vIdx: number) => ({
        numItems: seqMock.videoTracks[vIdx].clips.length,
        getItemAt: (idx: number) => {
          const dc = seqMock.videoTracks[vIdx].clips[idx];
          if (!dc) return null;
          return {
            name: dc.name,
            start: dc.start,
            addVideoEffect: (fx: { name: string; matchName: string }) => {
              const prop = Object.assign(makeProp(100), { displayName: 'Scale Height' });
              geomScaleHeightProps.push(prop);
              dc.components.push({
                displayName: fx.name,
                matchName: fx.matchName,
                properties: withNumItems([prop]),
              });
            },
          };
        },
      }),
    };

    installMockGlobals({
      app: {
        enableQE: () => {},
        project: {
          rootItem: assetsRoot,
          activeSequence: seqMock,
          importFiles: (paths: string[], _sup: boolean, bin: any) => {
            importFilesLog.push([...paths]);
            for (const p of paths) {
              if (p === brokenAePrproj || p === brokenPureAdj) {
                return false;
              }
              if (p === overwriteThrowPrproj) {
                bin.children.push({
                  name: 'Throw On Overwrite AE',
                  type: 1,
                  getMediaPath: () => 'G:\\Assets\\ThrowAE.aegraphic',
                });
              } else if (p === pureAdjFallbackPrproj) {
                bin.children.push({
                  name: 'Map - Random Rotating Stripes (ae64f693)',
                  type: 1,
                  getMediaPath: () => '1112293707',
                });
              } else {
                bin.children.push({
                  name: 'Promo Adj1',
                  type: 1,
                  getMediaPath: () => p,
                });
              }
            }
            return true;
          },
        },
      },
      qe: {
        project: {
          getActiveSequence: () => qeSeqMock,
          getVideoEffectByName: (name: string) =>
            name === 'AE.ADBE Geometry2' || name === 'Transform'
              ? { name: 'Transform', matchName: 'AE.ADBE Geometry2' }
              : null,
        },
      },
      File: function (p: string) {
        return {
          fsName: p,
          get exists() {
            return mockExistingFiles.has(p);
          },
        };
      },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    // 1. importFiles returns false for brokenAePrproj -> immediately falls back to adjfallback:map-r4 (1112293707),
    //    never calls importMGT, sets isAdjustmentLayer() === true, applies Transform (130), zero synthetic/Capsule warnings!
    const r4First = insertTraySelectionAction({
      options: { alignAt: 'playhead', collisionMode: 'overwrite', trackPlacement: 'relative' },
      syntheticPathsByKey: {
        'map-r4': brokenAePrproj,
        'adjfallback:map-r4': pureAdjFallbackPrproj,
      },
      packagedMogrtPathsByKey: {
        'map-r4': packagedMapMogrt,
      },
      tray: {
        id: 'tray-r4-import-false',
        name: 'Map R4',
        clips: [
          {
            id: 'map-r4',
            clipName: 'Map - Random Rotating Stripes (ae64f693)',
            kind: 'mogrt',
            isAudio: false,
            isAdjustmentLayer: true,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\Map - Random Rotating Stripes (ae64f693) #9f22ad25_3840x2160.aegraphic',
            syntheticSpec: { kind: 'adjustment', width: 3840, height: 2160 },
            effects: [
              {
                effectName: 'Graphic Parameters',
                matchName: 'AE.ADBE Capsule',
                isAudio: false,
                properties: [],
              },
              {
                effectName: 'Transform',
                matchName: 'AE.ADBE Geometry2',
                isAudio: false,
                properties: [
                  { paramIndex: 0, displayName: 'Scale Height', kind: 'number', value: 130, isTimeVarying: false },
                ],
              },
            ],
          },
        ],
      },
    });

    expect(r4First.ok).toBe(true);
    expect(r4First.insertedCount).toBe(1);
    expect(r4First.skippedClips).toEqual([]);
    expect(importMgtCalls).toEqual([packagedMapMogrt]);
    expect(importFilesLog).toEqual([[brokenAePrproj], [pureAdjFallbackPrproj]]);
    expect(vClips[0].projectItem.getMediaPath()).toBe('1112293707');
    expect(vClips[0].isAdjustmentLayer()).toBe(true);
    expect(geomScaleHeightProps[0].getValue()).toBe(130);
    expect(
      (r4First.warnings as string[]).some((w) =>
        /inser\u00e7\u00e3o via \.prproj sint\u00e9tico falhou/i.test(w),
      ),
    ).toBe(false);
    expect(
      (r4First.warnings as string[]).some(
        (w) => /Graphic Parameters/i.test(w) && /1112293707/.test(w) && /AE\.ADBE\s*Capsule/i.test(w),
      ),
    ).toBe(true);

    // 2. Second consecutive insert skips brokenAePrproj completely via hasConfirmedNonAdjustmentSynthPath -> 0 extra importFiles calls!
    curPlayheadSec = 15;
    const r4Repeat = insertTraySelectionAction({
      options: { alignAt: 'playhead', collisionMode: 'overwrite', trackPlacement: 'relative' },
      syntheticPathsByKey: {
        'map-r4': brokenAePrproj,
        'adjfallback:map-r4': pureAdjFallbackPrproj,
      },
      packagedMogrtPathsByKey: {
        'map-r4': packagedMapMogrt,
      },
      tray: {
        id: 'tray-r4-import-false-repeat',
        name: 'Map R4 Repeat',
        clips: [
          {
            id: 'map-r4',
            clipName: 'Map - Random Rotating Stripes (ae64f693)',
            kind: 'mogrt',
            isAudio: false,
            isAdjustmentLayer: true,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\Map - Random Rotating Stripes (ae64f693) #9f22ad25_3840x2160.aegraphic',
            syntheticSpec: { kind: 'adjustment', width: 3840, height: 2160 },
            effects: [],
          },
        ],
      },
    });
    expect(r4Repeat.ok).toBe(true);
    expect(r4Repeat.insertedCount).toBe(1);
    expect(r4Repeat.skippedClips).toEqual([]);
    expect(importFilesLog).toHaveLength(2);
    expect(importMgtCalls).toHaveLength(2);
    expect(vClips[1].projectItem.getMediaPath()).toBe('1112293707');
    expect(vClips[1].isAdjustmentLayer()).toBe(true);

    // 3. When overwriteClip throws on .aegraphic .prproj (case b), retries immediately on adjfallback (reusing cached 1112293707)
    curPlayheadSec = 20;
    const r4OverwriteThrow = insertTraySelectionAction({
      options: { alignAt: 'playhead', collisionMode: 'overwrite', trackPlacement: 'relative' },
      syntheticPathsByKey: {
        'map-r4b': overwriteThrowPrproj,
        'adjfallback:map-r4b': pureAdjFallbackPrproj,
      },
      packagedMogrtPathsByKey: {
        'map-r4b': packagedMapMogrt,
      },
      tray: {
        id: 'tray-r4-overwrite-throw',
        name: 'Map R4 Overwrite Throw',
        clips: [
          {
            id: 'map-r4b',
            clipName: 'Map - Random Rotating Stripes (ae64f693)',
            kind: 'mogrt',
            isAudio: false,
            isAdjustmentLayer: true,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\ThrowAE.aegraphic',
            syntheticSpec: { kind: 'adjustment', width: 3840, height: 2160 },
            effects: [],
          },
        ],
      },
    });
    expect(r4OverwriteThrow.ok).toBe(true);
    expect(r4OverwriteThrow.insertedCount).toBe(1);
    expect(importMgtCalls).toHaveLength(3);
    expect(vClips[2].projectItem.getMediaPath()).toBe('1112293707');
    expect(vClips[2].isAdjustmentLayer()).toBe(true);

    // 4. When BOTH .aegraphic and adjfallback fail, opaque MOGRT is NOT inserted (keeps video clean) and clip is reported in skippedClips
    curPlayheadSec = 25;
    const r4BothAdjFail = insertTraySelectionAction({
      options: { alignAt: 'playhead', collisionMode: 'overwrite', trackPlacement: 'relative' },
      syntheticPathsByKey: {
        'map-r4c': brokenAePrproj,
        'adjfallback:map-r4c': brokenPureAdj,
      },
      packagedMogrtPathsByKey: {
        'map-r4c': packagedMapMogrt,
      },
      tray: {
        id: 'tray-r4-both-adj-fail',
        name: 'Map R4 Both Pure Fail',
        clips: [
          {
            id: 'map-r4c',
            clipName: 'Map - Pure Fail (ae64f693)',
            kind: 'mogrt',
            isAudio: false,
            isAdjustmentLayer: true,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\Map - Random Rotating Stripes (ae64f693) #9f22ad25_3840x2160.aegraphic',
            syntheticSpec: { kind: 'adjustment', width: 3840, height: 2160 },
            effects: [],
          },
        ],
      },
    });
    expect(r4BothAdjFail.ok).toBe(true);
    expect(r4BothAdjFail.insertedCount).toBe(0);
    expect(r4BothAdjFail.skippedClips).toEqual(['Map - Pure Fail (ae64f693)']);
    expect(importMgtCalls).toHaveLength(4);
    expect(vClips).toHaveLength(3);

    // 5. Non-.prproj media filenames containing "-adj1" do NOT falsely trigger Adjustment heuristic
    curPlayheadSec = 30;
    const mp4Res = insertTraySelectionAction({
      options: { alignAt: 'playhead', collisionMode: 'overwrite', trackPlacement: 'relative' },
      tray: {
        id: 'tray-mp4-adj1',
        name: 'Normal MP4',
        clips: [
          {
            id: 'mp4-1',
            clipName: 'promo-adj1.mp4',
            kind: 'video',
            isAudio: false,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mediaPath: promoAdj1Mp4,
            effects: [],
          },
        ],
      },
    });
    expect(mp4Res.ok).toBe(true);
    expect(mp4Res.insertedCount).toBe(1);
    expect(vClips[vClips.length - 1].projectItem.getMediaPath()).toBe(promoAdj1Mp4);

    // 6. Existing legacy 1112293707 item in Trays bin (like f968080d) is reused cleanly via adjfallback without importing pureAdjFallbackPrproj
    curPlayheadSec = 35;
    const prevImpLen = importFilesLog.length;
    const legacyReuseRes = insertTraySelectionAction({
      options: { alignAt: 'playhead', collisionMode: 'overwrite', trackPlacement: 'relative' },
      syntheticPathsByKey: {
        'map-legacy': brokenAePrproj,
        'adjfallback:map-legacy': legacyPureAdjPrproj,
      },
      packagedMogrtPathsByKey: {
        'map-legacy': packagedMapMogrt,
      },
      tray: {
        id: 'tray-r4-legacy-reuse',
        name: 'Legacy Map Reuse',
        clips: [
          {
            id: 'map-legacy',
            clipName: 'Legacy Map (ae64f693)',
            kind: 'mogrt',
            isAudio: false,
            isAdjustmentLayer: true,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\Legacy Map (ae64f693).aegraphic',
            syntheticSpec: { kind: 'adjustment', width: 3840, height: 2160 },
            effects: [],
          },
        ],
      },
    });
    expect(legacyReuseRes.ok).toBe(true);
    expect(legacyReuseRes.insertedCount).toBe(1);
    expect(importFilesLog).toHaveLength(prevImpLen);
    expect(vClips[vClips.length - 1].projectItem).toBe(legacyTrayAdjItem);
    expect(vClips[vClips.length - 1].isAdjustmentLayer()).toBe(true);
  });

  it('uses trackObj.overwriteClip with In=0/Out=duration without scratch audio for adjfallback, reuses f968080d despite Black Video XMP, and handles returnedClip===false + failReasonOut', () => {
    const blackLiteralItem = {
      name: 'Black Video',
      type: 1,
      getMediaPath: () => '1112293707',
      getProjectMetadata: () => '<x:xmpmeta><Column.Intrinsic.MediaType>Black Video</Column.Intrinsic.MediaType></x:xmpmeta>',
    };
    const f968InOutLog: Array<{ fn: string; tk: string }> = [];
    const f968080dItem = {
      nodeId: 'f968080d-11cb-4217-adf7-f2ddd71f6469',
      name: 'Map - Random Rotating Stripes (ae64f693)',
      type: 1,
      getMediaPath: () => '1112293707',
      // Dynamic Premiere XMP exposes "Black Video" without "Adjustment Layer"!
      getProjectMetadata: () =>
        '<x:xmpmeta><Column.Intrinsic.VideoInfo>3840 x 2160 (1,0)</Column.Intrinsic.VideoInfo><Column.Intrinsic.MediaType>Black Video</Column.Intrinsic.MediaType></x:xmpmeta>',
      setInPoint: (tk: string) => f968InOutLog.push({ fn: 'in', tk: String(tk) }),
      setOutPoint: (tk: string) => f968InOutLog.push({ fn: 'out', tk: String(tk) }),
      clearInPoint: () => f968InOutLog.push({ fn: 'clearIn', tk: '' }),
      clearOutPoint: () => f968InOutLog.push({ fn: 'clearOut', tk: '' }),
    };
    const traysBinR5 = {
      name: 'Trays',
      type: 2,
      children: withNumItems<any>([blackLiteralItem, f968080dItem]),
    };
    const rootR5 = {
      name: 'Root',
      type: 2,
      children: withNumItems<any>([traysBinR5]),
    };

    const brokenAePrproj = 'C:\\Cache\\synthetic\\aegraphic-3840x2160-29.97-n681d5467-aeg112233445566-adj1.prproj';
    const simpleAePrproj = 'C:\\Cache\\synthetic\\aegraphic-3840x2160-29.97-n99887766-aegdeadbeef0001-adj0.prproj';
    const pureAdjPrproj = 'C:\\Cache\\synthetic\\adjustment-3840x2160-29.97-adj-n681d5467.prproj';
    const freshPureAdjPrproj = 'C:\\Cache\\synthetic\\adjustment-3840x2160-29.97-adj-n00998877.prproj';
    const failPureAdjPrproj = 'C:\\Cache\\synthetic\\adjustment-3840x2160-29.97-adj-n44332211.prproj';
    const failAePrproj = 'C:\\Cache\\synthetic\\aegraphic-3840x2160-29.97-n44332211-aegbadc0de9999-adj1.prproj';
    const packagedFailMogrt = 'C:\\Cache\\mogrts\\map-r5-fail.mogrt';
    const r5Files = new Set([
      brokenAePrproj,
      simpleAePrproj,
      pureAdjPrproj,
      freshPureAdjPrproj,
      failPureAdjPrproj,
      failAePrproj,
      packagedFailMogrt,
    ]);

    const addTracksLog: Array<{ v: number; a: number }> = [];
    const removeAudioLog: number[] = [];
    const directTrackOverwrites: Array<{ track: number; item: any; startTicks: string; inDuring: string; outDuring: string }> = [];
    const seqOverwrites: Array<{ trackV: number; trackA: number; itemName: string }> = [];
    const importFilesR5Log: string[][] = [];
    let forceTrackOverwriteReturnFalseWithPlacement = false;
    let forceTrackOverwriteThrowMsg = '';
    let scratchThrowOnSimple = false;
    let curPosSec = 11;

    const freshInOutDuringOverwrite: Array<{ inTk: string; outTk: string }> = [];
    let freshInState = '';
    let freshOutState = '';
    const freshAdjItem = {
      name: 'Fresh Adj Map (ae64f693)',
      type: 1,
      getMediaPath: () => '1112293707',
      setInPoint: (tk: string) => { freshInState = String(tk); },
      setOutPoint: (tk: string) => { freshOutState = String(tk); },
      clearInPoint: () => { freshInState = ''; },
      clearOutPoint: () => { freshOutState = ''; },
    };

    const failAdjItem = {
      name: 'Throw Adj Map (ae64f693)',
      type: 1,
      getMediaPath: () => '1112293707',
    };

    const simpleAeItem = {
      name: 'Simple Shapes 1 (4004ab0a)',
      type: 1,
      getMediaPath: () => 'G:\\Assets\\Simple Shapes 1 (4004ab0a).aegraphic',
    };

    const makeR5Track = (idx: number, initialClips: any[] = []) => {
      const clips = withNumItems<any>(initialClips);
      return {
        clips,
        overwriteClip: (item: any, startTicksStr: string) => {
          if (forceTrackOverwriteThrowMsg && item === failAdjItem) {
            throw new Error(forceTrackOverwriteThrowMsg);
          }
          let snapIn = '';
          let snapOut = '';
          if (item === f968080dItem) {
            const lastIn = [...f968InOutLog].reverse().find((x) => x.fn === 'in');
            const lastOut = [...f968InOutLog].reverse().find((x) => x.fn === 'out');
            snapIn = lastIn ? lastIn.tk : '';
            snapOut = lastOut ? lastOut.tk : '';
          } else if (item === freshAdjItem) {
            freshInOutDuringOverwrite.push({ inTk: freshInState, outTk: freshOutState });
            snapIn = freshInState;
            snapOut = freshOutState;
          }
          directTrackOverwrites.push({
            track: idx,
            item,
            startTicks: startTicksStr,
            inDuring: snapIn,
            outDuring: snapOut,
          });
          const sec = Number(startTicksStr) / TICKS_PER_SEC;
          const placed = {
            nodeId: `r5-tr-${idx}-${clips.length + 1}`,
            name: item.name,
            projectItem: item,
            start: { ticks: startTicksStr, seconds: sec },
            end: makeMockTime(sec + 1),
            isAdjustmentLayer: () => item.getMediaPath && item.getMediaPath() === '1112293707',
            components: withNumItems<any>([]),
            remove: vi.fn(),
          };
          clips.push(placed);
          if (forceTrackOverwriteReturnFalseWithPlacement) {
            return false; // Clip actually landed on track even though DOM returned false!
          }
          return placed;
        },
      };
    };

    const vTracksR5 = withNumTracks<any>([
      makeR5Track(0, [
        {
          nodeId: 'v1-bg',
          name: 'video cosmic (1).mp4',
          start: makeMockTime(8),
          end: makeMockTime(14),
          components: withNumItems<any>([]),
        },
      ]),
      makeR5Track(1, []),
      // Notice: start with only 2 video tracks (V1, V2) -> V3 (idx 2) exercises ensureTargetTrackObj / extra tracks!
    ]);
    const aTracksR5 = withNumTracks<any>([makeR5Track(0, [])]);

    const seqR5: any = {
      sequenceID: 'seq-r5',
      getPlayerPosition: () => makeMockTime(curPosSec),
      getSelection: () => [],
      setSelection: () => {},
      getSettings: () => ({ videoFrameWidth: 3840, videoFrameHeight: 2160 }),
      videoTracks: vTracksR5,
      audioTracks: aTracksR5,
      importMGT: () => {
        throw new Error('opaque-mogrt-blocked');
      },
      overwriteClip: (item: any, timeObj: any, vIdx: number, aIdx: number) => {
        seqOverwrites.push({ trackV: vIdx, trackA: aIdx, itemName: item.name });
        if (scratchThrowOnSimple && item === simpleAeItem) {
          throw new Error('scratch-overwrite-boom');
        }
        const clips = vTracksR5[vIdx].clips;
        const pl = {
          nodeId: `r5-seq-${vIdx}-${clips.length + 1}`,
          name: item.name,
          projectItem: item,
          start: { ticks: timeObj.ticks, seconds: timeObj.seconds },
          end: makeMockTime(timeObj.seconds + 1),
          isAdjustmentLayer: () => item.getMediaPath && item.getMediaPath() === '1112293707',
          components: withNumItems<any>([]),
          remove: vi.fn(),
        };
        clips.push(pl);
        return pl;
      },
    };
    const qeSeqR5: any = {
      addTracks: (v: number, _vi: number, a: number) => {
        addTracksLog.push({ v, a });
        for (let i = 0; i < v; i++) {
          vTracksR5.push(makeR5Track(vTracksR5.length, []));
        }
        for (let i = 0; i < a; i++) {
          aTracksR5.push(makeR5Track(aTracksR5.length, []));
        }
      },
      removeAudioTrack: (idx: number) => {
        removeAudioLog.push(idx);
        aTracksR5.splice(idx, 1);
      },
      getVideoTrackAt: () => null,
    };

    installMockGlobals({
      app: {
        enableQE: () => {},
        project: {
          rootItem: rootR5,
          activeSequence: seqR5,
          importFiles: (paths: string[], _sup: boolean, bin: any) => {
            importFilesR5Log.push([...paths]);
            for (const p of paths) {
              if (p === brokenAePrproj || p === failAePrproj) return false;
              if (p === pureAdjPrproj) {
                // Simulate Premiere UID deduplication when f968080d already exists in Trays bin -> 0 new items!
                return true;
              }
              if (p === freshPureAdjPrproj) {
                bin.children.push(freshAdjItem);
              } else if (p === failPureAdjPrproj) {
                bin.children.push(failAdjItem);
              } else if (p === simpleAePrproj) {
                bin.children.push(simpleAeItem);
              }
            }
            return true;
          },
        },
      },
      qe: { project: { getActiveSequence: () => qeSeqR5 } },
      File: function (p: string) {
        return {
          fsName: p,
          get exists() {
            return r5Files.has(p);
          },
        };
      },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    // 1. Fresh adjfallback (1112293707) with non-zero captured inPointTicks='8475667200' MUST set In=0, Out=effectiveDurationTicks
    //    AND insert directly via trackObj.overwriteClip without touching QE audio scratch tracks (addTracks a=0)!
    const nonZeroDuration = 67805337600;
    const addTracksBefore1 = addTracksLog.length;
    const resFreshNonZeroInOut = insertTraySelectionAction({
      options: { alignAt: 'playhead', collisionMode: 'overwrite', trackPlacement: 'relative' },
      syntheticPathsByKey: {
        'map-fresh-nz': brokenAePrproj,
        'adjfallback:map-fresh-nz': freshPureAdjPrproj,
      },
      packagedMogrtPathsByKey: {
        'map-fresh-nz': packagedFailMogrt,
      },
      tray: {
        id: 'tray-r5-fresh-nz',
        name: 'Fresh NZ',
        clips: [
          {
            id: 'map-fresh-nz',
            clipName: 'Fresh Adj Map (ae64f693)',
            kind: 'mogrt',
            isAudio: false,
            isAdjustmentLayer: true,
            startOffsetTicks: '0',
            durationTicks: String(nonZeroDuration),
            inPointTicks: '8475667200',
            outPointTicks: String(8475667200 + nonZeroDuration),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\Fresh Map.aegraphic',
            syntheticSpec: { kind: 'adjustment', width: 3840, height: 2160 },
            effects: [],
          },
        ],
      },
    });
    expect(resFreshNonZeroInOut.ok).toBe(true);
    expect(resFreshNonZeroInOut.insertedCount).toBe(1);
    expect(addTracksLog.slice(addTracksBefore1)).toEqual([]); // ZERO scratch audio tracks added!
    expect(removeAudioLog).toEqual([]);
    expect(seqOverwrites).toEqual([]); // Used trackObj.overwriteClip directly, NOT seq.overwriteClip!
    expect(freshInOutDuringOverwrite).toEqual([{ inTk: '0', outTk: String(nonZeroDuration) }]);
    expect(directTrackOverwrites[0].item).toBe(freshAdjItem);
    expect(vTracksR5[0].clips.some((c: any) => c.projectItem === freshAdjItem)).toBe(true);

    // 2. Existing f968080d in Trays bin with "Black Video" inside XMP metadata MUST be reused cleanly
    //    AND when paired with Simple Shapes 1 (V2), f968080d goes to V3 via trackObj.overwriteClip without scratch audio!
    curPosSec = 11.27;
    scratchThrowOnSimple = true; // Also proves non-adj .aegraphic scratch-throw falls back cleanly to trackObj.overwriteClip!
    const addTracksBefore2 = addTracksLog.length;
    const directLenBefore2 = directTrackOverwrites.length;
    const impLenBefore2 = importFilesR5Log.length;
    const resLegacyPair = insertTraySelectionAction({
      options: { alignAt: 'playhead', collisionMode: 'stack-up', trackPlacement: 'relative' },
      syntheticPathsByKey: {
        'ss-r5': simpleAePrproj,
        'map-f968': brokenAePrproj,
        'adjfallback:map-f968': pureAdjPrproj,
      },
      packagedMogrtPathsByKey: {
        'ss-r5': 'C:\\Cache\\mogrts\\missing-ss.mogrt',
        'map-f968': packagedFailMogrt,
      },
      tray: {
        id: 'tray-r5-f968-pair',
        name: 'Simple Shapes + Map',
        clips: [
          {
            id: 'ss-r5',
            clipName: 'Simple Shapes 1 (4004ab0a)',
            kind: 'mogrt',
            isAudio: false,
            startOffsetTicks: '0',
            durationTicks: String(TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\Simple Shapes 1 (4004ab0a).aegraphic',
            effects: [],
          },
          {
            id: 'map-f968',
            clipName: 'Map - Random Rotating Stripes (ae64f693)',
            kind: 'mogrt',
            isAudio: false,
            isAdjustmentLayer: true,
            startOffsetTicks: '0',
            durationTicks: String(nonZeroDuration),
            inPointTicks: '8475667200',
            outPointTicks: String(8475667200 + nonZeroDuration),
            videoTrackOffset: 1,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\Map - Random Rotating Stripes (ae64f693).aegraphic',
            syntheticSpec: { kind: 'adjustment', width: 3840, height: 2160 },
            effects: [],
          },
        ],
      },
    });
    expect(resLegacyPair.ok).toBe(true);
    expect(resLegacyPair.insertedCount).toBe(2);
    expect(resLegacyPair.skippedClips).toEqual([]);
    // Extra V3 video track was created, plus 1 scratch audio attempt only for simpleAeItem (NOT for adjfallback!)
    expect(vTracksR5.length).toBeGreaterThanOrEqual(3);
    const directNew2 = directTrackOverwrites.slice(directLenBefore2);
    const mapOverwrite = directNew2.find((d) => d.item === f968080dItem);
    expect(mapOverwrite).toBeDefined();
    expect(mapOverwrite!.track).toBe(2); // V3!
    expect(mapOverwrite!.inDuring).toBe('0');
    expect(mapOverwrite!.outDuring).toBe(String(nonZeroDuration));
    expect(directNew2.some((d) => d.item === blackLiteralItem)).toBe(false);
    expect(importFilesR5Log.slice(impLenBefore2)).not.toContainEqual([pureAdjPrproj]);
    expect(addTracksLog.slice(addTracksBefore2).filter((t) => t.a > 0)).toHaveLength(1); // Only Simple Shapes tried scratch!

    // 3. returnedClip === false when a live new clip ACTUALLY lands on track.clips MUST still find & insert it!
    curPosSec = 22;
    scratchThrowOnSimple = false;
    forceTrackOverwriteReturnFalseWithPlacement = true;
    const resFalseButPlaced = insertTraySelectionAction({
      options: { alignAt: 'playhead', collisionMode: 'overwrite', trackPlacement: 'relative' },
      syntheticPathsByKey: {
        'map-f968-b': brokenAePrproj,
        'adjfallback:map-f968-b': pureAdjPrproj,
      },
      tray: {
        id: 'tray-r5-false-but-placed',
        name: 'False Return Live Clip',
        clips: [
          {
            id: 'map-f968-b',
            clipName: 'Map - Random Rotating Stripes (ae64f693)',
            kind: 'mogrt',
            isAudio: false,
            isAdjustmentLayer: true,
            startOffsetTicks: '0',
            durationTicks: String(nonZeroDuration),
            inPointTicks: '8475667200',
            outPointTicks: String(8475667200 + nonZeroDuration),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\Map.aegraphic',
            syntheticSpec: { kind: 'adjustment', width: 3840, height: 2160 },
            effects: [],
          },
        ],
      },
    });
    forceTrackOverwriteReturnFalseWithPlacement = false;
    expect(resFalseButPlaced.ok).toBe(true);
    expect(resFalseButPlaced.insertedCount).toBe(1);
    expect(resFalseButPlaced.skippedClips).toEqual([]);

    // 4. When BOTH -adj1 and adjfallback fail, failReasonOut surfaces the inner failure message in the yellow warning!
    curPosSec = 28;
    forceTrackOverwriteThrowMsg = 'track overwrite boom';
    const resFailWithDetail = insertTraySelectionAction({
      options: { alignAt: 'playhead', collisionMode: 'overwrite', trackPlacement: 'relative' },
      syntheticPathsByKey: {
        'map-boom': failAePrproj,
        'adjfallback:map-boom': failPureAdjPrproj,
      },
      packagedMogrtPathsByKey: {
        'map-boom': packagedFailMogrt,
      },
      tray: {
        id: 'tray-r5-fail-detail',
        name: 'Fail Reason Out',
        clips: [
          {
            id: 'map-boom',
            clipName: 'Throw Adj Map (ae64f693)',
            kind: 'mogrt',
            isAudio: false,
            isAdjustmentLayer: true,
            startOffsetTicks: '0',
            durationTicks: String(nonZeroDuration),
            inPointTicks: '8475667200',
            outPointTicks: String(8475667200 + nonZeroDuration),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\Throw Adj Map.aegraphic',
            syntheticSpec: { kind: 'adjustment', width: 3840, height: 2160 },
            effects: [],
          },
        ],
      },
    });
    forceTrackOverwriteThrowMsg = '';
    expect(resFailWithDetail.ok).toBe(true);
    expect(resFailWithDetail.insertedCount).toBe(0);
    expect(resFailWithDetail.skippedClips).toEqual(['Throw Adj Map (ae64f693)']);
    expect(resFailWithDetail.warnings).toEqual([
      `Throw Adj Map (ae64f693): inser\u00e7\u00e3o via Adjustment Layer sint\u00e9tico falhou ([prim\u00e1rio: Falha ao importar arquivo no Premiere: ${failAePrproj}; fallback: track overwrite boom]); fallback MOGRT opaco ignorado para preservar composi\u00e7\u00e3o.`,
    ]);

    // 5. Repeat call on failAePrproj hits L2350 (hasConfirmedNonAdjustmentSynthPath -> forcePureAdjustmentFallback=false, isPureAdjustmentFallback=true):
    //    effectiveForcePureAdj keeps placement alive cleanly without 0-count fail!
    curPosSec = 32;
    const impCountBefore5 = importFilesR5Log.length;
    const resRepeatPureViaL2350 = insertTraySelectionAction({
      options: { alignAt: 'playhead', collisionMode: 'overwrite', trackPlacement: 'relative' },
      syntheticPathsByKey: {
        'map-boom': failAePrproj,
        'adjfallback:map-boom': failPureAdjPrproj,
      },
      tray: {
        id: 'tray-r5-l2350-repeat',
        name: 'Repeat L2350',
        clips: [
          {
            id: 'map-boom',
            clipName: 'Throw Adj Map (ae64f693)',
            kind: 'mogrt',
            isAudio: false,
            isAdjustmentLayer: true,
            startOffsetTicks: '0',
            durationTicks: String(nonZeroDuration),
            inPointTicks: '8475667200',
            outPointTicks: String(8475667200 + nonZeroDuration),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\Throw Adj Map.aegraphic',
            syntheticSpec: { kind: 'adjustment', width: 3840, height: 2160 },
            effects: [],
          },
        ],
      },
    });
    expect(resRepeatPureViaL2350.ok).toBe(true);
    expect(resRepeatPureViaL2350.insertedCount).toBe(1);
    expect(importFilesR5Log).toHaveLength(impCountBefore5); // Skipped failAePrproj and reused cached failAdjItem!
  });

  it('handles Premiere Pro 27 ClipProjectItem.isAdjustmentLayer()===false across empty/1112293707 reuse, fresh imports, anchored VideoInfo dims, root/sub-bin search, and L2371 promotion', () => {
    const blackVideoMock = {
      name: 'Black Video',
      type: 1,
      isAdjustmentLayer: () => false,
      getMediaPath: () => '1112293707',
      getProjectMetadata: () => '<x:xmpmeta><Column.Intrinsic.MediaType>Black Video</Column.Intrinsic.MediaType></x:xmpmeta>',
    };
    // f968080d with getMediaPath() === '' + isAdjustmentLayer() === false + spurious 16x9 & 1920x1080 BEFORE VideoInfo!
    const f968EmptyPath = {
      nodeId: 'f968080d-empty',
      name: 'Map EmptyPath (ae64f693)',
      type: 1,
      isAdjustmentLayer: () => false,
      getMediaPath: () => '',
      getProjectMetadata: () =>
        '<x:xmpmeta><Aspect>16x9</Aspect><Thumb>1920x1080</Thumb><Column.Intrinsic.VideoInfo>3840 x 2160 (1,0)</Column.Intrinsic.VideoInfo><Column.Intrinsic.MediaType>Black Video</Column.Intrinsic.MediaType></x:xmpmeta>',
    };
    // External untracked .aegraphic (like dea799c1 in Animation Composer > Packs > Assets) MUST remain blocked even with isAdjustmentLayer() === false!
    const extDea799 = {
      nodeId: 'dea799c1-ext',
      name: 'Map - External Untracked (ae64f693)',
      type: 1,
      isAdjustmentLayer: () => false,
      getMediaPath: () => 'G:\\Assets\\Map - External Untracked (ae64f693).aegraphic',
    };
    const rootFallbackAdj = {
      nodeId: 'root-adj-fallback',
      name: 'Map RootPlaced (ae64f693)',
      type: 1,
      isAdjustmentLayer: () => false,
      getMediaPath: () => '1112293707',
    };
    const traysBinR6 = {
      name: 'Trays',
      type: 2,
      children: withNumItems<any>([blackVideoMock, f968EmptyPath]),
    };
    const rootR6 = {
      name: 'Root',
      type: 2,
      children: withNumItems<any>([
        traysBinR6,
        {
          name: 'Animation Composer',
          type: 2,
          children: withNumItems<any>([extDea799]),
        },
        rootFallbackAdj,
      ]),
    };

    const brokenExtAePrproj = 'C:\\Cache\\synthetic\\aegraphic-3840x2160-29.97-n12121212-aegdead1212-adj1.prproj';
    const freshAeAdj1Prproj = 'C:\\Cache\\synthetic\\aegraphic-3840x2160-29.97-n34343434-aegcafe3434-adj1.prproj';
    const freshPureAdjPrprojR6 = 'C:\\Cache\\synthetic\\adjustment-3840x2160-29.97-adj-n56565656.prproj';
    const reuseEmptyPureAdjPrproj = 'C:\\Cache\\synthetic\\adjustment-3840x2160-29.97-adj-n78787878.prproj';
    const rootAdjPrproj = 'C:\\Cache\\synthetic\\adjustment-3840x2160-29.97-adj-n90909090.prproj';
    const failAeCompPrproj = 'C:\\Cache\\synthetic\\aegraphic-3840x2160-29.97-n13131313-aegfa111313-adj1.prproj';
    const failPureDedupPrproj = 'C:\\Cache\\synthetic\\adjustment-3840x2160-29.97-adj-n13131313.prproj';
    const r6Files = new Set([
      brokenExtAePrproj,
      freshAeAdj1Prproj,
      freshPureAdjPrprojR6,
      reuseEmptyPureAdjPrproj,
      rootAdjPrproj,
      failAeCompPrproj,
      failPureDedupPrproj,
    ]);

    const impLogR6: string[][] = [];
    const directCallsR6: any[] = [];
    const seqCallsR6: any[] = [];
    const addTracksCallsR6: any[] = [];
    const vTrackClipsR6 = withNumItems<any>([]);
    const aTrackClipsR6 = withNumItems<any>([]);
    let curSecR6 = 5;

    const seqR6: any = {
      sequenceID: 'seq-r6-ppro27',
      getPlayerPosition: () => makeMockTime(curSecR6),
      getSelection: () => [],
      setSelection: () => {},
      getSettings: () => ({ videoFrameWidth: 3840, videoFrameHeight: 2160 }),
      videoTracks: withNumTracks<any>([
        {
          clips: vTrackClipsR6,
          overwriteClip: (item: any, startTk: string) => {
            directCallsR6.push(item);
            const sec = Number(startTk) / TICKS_PER_SEC;
            const placed = {
              nodeId: `r6-v-${vTrackClipsR6.length + 1}`,
              name: item.name,
              projectItem: item,
              start: { ticks: startTk, seconds: sec },
              end: makeMockTime(sec + 2),
              isAdjustmentLayer: () => item !== extDea799,
              components: withNumItems<any>([]),
              remove: vi.fn(),
            };
            vTrackClipsR6.push(placed);
            return placed;
          },
        },
      ]),
      audioTracks: withNumTracks<any>([{ clips: aTrackClipsR6 }]),
      importMGT: () => {
        throw new Error('opaque-blocked');
      },
      overwriteClip: (item: any, timeObj: any, vIdx: number) => {
        seqCallsR6.push(item);
        const clips = seqR6.videoTracks[vIdx].clips;
        const placed = {
          nodeId: `r6-seq-${clips.length + 1}`,
          name: item.name,
          projectItem: item,
          start: { ticks: timeObj.ticks, seconds: timeObj.seconds },
          end: makeMockTime(timeObj.seconds + 2),
          isAdjustmentLayer: () => true,
          components: withNumItems<any>([]),
          remove: vi.fn(),
        };
        clips.push(placed);
        return placed;
      },
    };
    const qeSeqR6: any = {
      addTracks: (v: number, _vi: number, a: number) => {
        addTracksCallsR6.push({ v, a });
        for (let i = 0; i < v; i++) seqR6.videoTracks.push({ clips: withNumItems<any>([]) });
        for (let i = 0; i < a; i++) seqR6.audioTracks.push({ clips: withNumItems<any>([]) });
      },
      removeAudioTrack: (idx: number) => {
        seqR6.audioTracks.splice(idx, 1);
      },
    };

    installMockGlobals({
      app: {
        enableQE: () => {},
        project: {
          rootItem: rootR6,
          activeSequence: seqR6,
          importFiles: (paths: string[], _sup: boolean, bin: any) => {
            impLogR6.push([...paths]);
            for (const p of paths) {
              if (p === brokenExtAePrproj || p === failAeCompPrproj) {
                return false;
              }
              if (p === freshPureAdjPrprojR6) {
                // Imported inside a sub-bin of targetBin with local ClipProjectItem.isAdjustmentLayer() === false!
                bin.children.push({
                  name: 'Imported SubBin',
                  type: 2,
                  children: withNumItems<any>([
                    {
                      nodeId: 'fresh-subbin-adj',
                      name: 'Fresh SubBin Adj (ae64f693)',
                      type: 1,
                      isAdjustmentLayer: () => false,
                      getMediaPath: () => '1112293707',
                    },
                  ]),
                });
              } else if (p === freshAeAdj1Prproj) {
                // Fresh import of aegraphic-adj1.prproj where Premiere returns isAdjustmentLayer() === false on ClipProjectItem!
                bin.children.push({
                  nodeId: 'fresh-ae-adj1',
                  name: 'Fresh AE Adj1 (ae64f693)',
                  type: 1,
                  isAdjustmentLayer: () => false,
                  getMediaPath: () => 'G:\\Assets\\Fresh AE Adj1 (ae64f693).aegraphic',
                });
              } else if (p === reuseEmptyPureAdjPrproj || p === rootAdjPrproj) {
                // Returns true without adding a new node (already deduplicated in Trays or Root)!
                return true;
              } else if (p === failPureDedupPrproj) {
                // Returns true with 0 new items and no matching clip anywhere -> IMPORT_NOT_FOUND w/ diagnostics!
                return true;
              }
            }
            return true;
          },
        },
      },
      qe: { project: { getActiveSequence: () => qeSeqR6 } },
      File: function (p: string) {
        return {
          fsName: p,
          get exists() {
            return r6Files.has(p);
          },
        };
      },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    // 1. Reuse f968EmptyPath (getMediaPath() === '' + ClipProjectItem.isAdjustmentLayer() === false + 16x9/1920x1080 before VideoInfo)
    const r6EmptyReuse = insertTraySelectionAction({
      options: { alignAt: 'playhead', collisionMode: 'overwrite', trackPlacement: 'relative' },
      syntheticPathsByKey: {
        'map-r6-empty': brokenExtAePrproj,
        'adjfallback:map-r6-empty': reuseEmptyPureAdjPrproj,
      },
      tray: {
        id: 'tray-r6-empty-reuse',
        name: 'R6 Empty Reuse',
        clips: [
          {
            id: 'map-r6-empty',
            clipName: 'Map EmptyPath (ae64f693)',
            kind: 'mogrt',
            isAudio: false,
            isAdjustmentLayer: true,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\Map EmptyPath (ae64f693).aegraphic',
            syntheticSpec: { kind: 'adjustment', width: 3840, height: 2160 },
            effects: [],
          },
        ],
      },
    });
    expect(r6EmptyReuse.ok).toBe(true);
    expect(r6EmptyReuse.insertedCount).toBe(1);
    expect(vTrackClipsR6[0].projectItem).toBe(f968EmptyPath);
    expect(directCallsR6).not.toContain(blackVideoMock);

    // 2. Fresh import (!seen) of adjustment-...prproj inside a sub-bin with ClipProjectItem.isAdjustmentLayer() === false + TrackItem.isAdjustmentLayer() === true
    curSecR6 = 10;
    const addTracksBeforeR6Sub = addTracksCallsR6.length;
    const r6FreshSub = insertTraySelectionAction({
      options: { alignAt: 'playhead', collisionMode: 'overwrite', trackPlacement: 'relative' },
      syntheticPathsByKey: {
        'map-r6-sub': brokenExtAePrproj,
        'adjfallback:map-r6-sub': freshPureAdjPrprojR6,
      },
      tray: {
        id: 'tray-r6-fresh-sub',
        name: 'R6 Fresh SubBin',
        clips: [
          {
            id: 'map-r6-sub',
            clipName: 'Fresh SubBin Adj (ae64f693)',
            kind: 'mogrt',
            isAudio: false,
            isAdjustmentLayer: true,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '8475667200',
            outPointTicks: String(8475667200 + 2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\Map Missing Sub.aegraphic',
            syntheticSpec: { kind: 'adjustment', width: 3840, height: 2160 },
            effects: [],
          },
        ],
      },
    });
    expect(r6FreshSub.ok).toBe(true);
    expect(r6FreshSub.insertedCount).toBe(1);
    expect(vTrackClipsR6[vTrackClipsR6.length - 1].projectItem.nodeId).toBe('fresh-subbin-adj');
    expect(addTracksCallsR6.slice(addTracksBeforeR6Sub)).toEqual([]); // L2371 promotion skipped scratch tracks!

    // 3. Fresh import of aegraphic-...-adj1.prproj succeeds even with ClipProjectItem.isAdjustmentLayer() === false,
    //    AND untracked external extDea799 (Animation Composer) stays blocked even on fallback!
    curSecR6 = 15;
    const r6FreshAe = insertTraySelectionAction({
      options: { alignAt: 'playhead', collisionMode: 'overwrite', trackPlacement: 'relative' },
      syntheticPathsByKey: {
        'map-r6-ae': freshAeAdj1Prproj,
        'adjfallback:map-r6-ae': freshPureAdjPrprojR6,
      },
      tray: {
        id: 'tray-r6-fresh-ae',
        name: 'R6 Fresh AE',
        clips: [
          {
            id: 'map-r6-ae',
            clipName: 'Fresh AE Adj1 (ae64f693)',
            kind: 'mogrt',
            isAudio: false,
            isAdjustmentLayer: true,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\Fresh AE Adj1 (ae64f693).aegraphic',
            syntheticSpec: { kind: 'adjustment', width: 3840, height: 2160 },
            effects: [],
          },
        ],
      },
    });
    expect(r6FreshAe.ok).toBe(true);
    expect(r6FreshAe.insertedCount).toBe(1);
    expect(vTrackClipsR6[vTrackClipsR6.length - 1].projectItem.nodeId).toBe('fresh-ae-adj1');

    // External untracked extDea799 in Animation Composer MUST still be blocked when requesting isAdjustmentLayer:true!
    curSecR6 = 20;
    const r6ExtBlocked = insertTraySelectionAction({
      options: { alignAt: 'playhead', collisionMode: 'overwrite', trackPlacement: 'relative' },
      syntheticPathsByKey: {
        'map-r6-ext': brokenExtAePrproj,
        'adjfallback:map-r6-ext': freshPureAdjPrprojR6,
      },
      tray: {
        id: 'tray-r6-ext-blocked',
        name: 'R6 Ext Blocked',
        clips: [
          {
            id: 'map-r6-ext',
            clipName: 'Map - External Untracked (ae64f693)',
            kind: 'mogrt',
            isAudio: false,
            isAdjustmentLayer: true,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\Map - External Untracked (ae64f693).aegraphic',
            syntheticSpec: { kind: 'adjustment', width: 3840, height: 2160 },
            effects: [],
          },
        ],
      },
    });
    expect(r6ExtBlocked.ok).toBe(true);
    expect(r6ExtBlocked.insertedCount).toBe(1);
    expect(directCallsR6).not.toContain(extDea799);
    expect(seqCallsR6).not.toContain(extDea799);

    // 4. RootProjectItem fallback finds rootFallbackAdj when deduplicated in rootItem (not inside Trays bin)
    curSecR6 = 25;
    const r6RootFound = insertTraySelectionAction({
      options: { alignAt: 'playhead', collisionMode: 'overwrite', trackPlacement: 'relative' },
      syntheticPathsByKey: {
        'map-r6-root': brokenExtAePrproj,
        'adjfallback:map-r6-root': rootAdjPrproj,
      },
      tray: {
        id: 'tray-r6-root',
        name: 'R6 Root Found',
        clips: [
          {
            id: 'map-r6-root',
            clipName: 'Map RootPlaced (ae64f693)',
            kind: 'mogrt',
            isAudio: false,
            isAdjustmentLayer: true,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\Map Root.aegraphic',
            syntheticSpec: { kind: 'adjustment', width: 3840, height: 2160 },
            effects: [],
          },
        ],
      },
    });
    expect(r6RootFound.ok).toBe(true);
    expect(r6RootFound.insertedCount).toBe(1);
    expect(vTrackClipsR6[vTrackClipsR6.length - 1].projectItem).toBe(rootFallbackAdj);

    // 5. Enriched IMPORT_NOT_FOUND telemetry + composite [primário: ...; fallback: ...] when both fail
    curSecR6 = 30;
    const r6CompFail = insertTraySelectionAction({
      options: { alignAt: 'playhead', collisionMode: 'overwrite', trackPlacement: 'relative' },
      syntheticPathsByKey: {
        'map-r6-fail': failAeCompPrproj,
        'adjfallback:map-r6-fail': failPureDedupPrproj,
      },
      tray: {
        id: 'tray-r6-comp-fail',
        name: 'R6 Comp Fail',
        clips: [
          {
            id: 'map-r6-fail',
            clipName: 'Unresolvable Map (ae64f693)',
            kind: 'mogrt',
            isAudio: false,
            isAdjustmentLayer: true,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\Unresolvable.aegraphic',
            syntheticSpec: { kind: 'adjustment', width: 3840, height: 2160 },
            effects: [],
          },
        ],
      },
    });
    expect(r6CompFail.ok).toBe(true);
    expect(r6CompFail.insertedCount).toBe(0);
    expect(r6CompFail.skippedClips).toEqual(['Unresolvable Map (ae64f693)']);
    expect(r6CompFail.warnings).toHaveLength(1);
    const compWarn = String((r6CompFail.warnings as string[])[0] || '');
    expect(compWarn).toContain('[prim\u00e1rio: Falha ao importar arquivo no Premiere:');
    expect(compWarn).toContain('fallback: Item importado n\u00e3o encontrado na bin:');
    expect(compWarn).toMatch(/\[binChildren=\d+, importRet=true, candSeen=0\]/);
  });

  it('Round 7 (v33) test 1: click transition-cut uses 0.25s snap radius (ignores cut 1.07s away, snaps <= 0.25s)', () => {
    const TPF_2997 = Math.round(TICKS_PER_SEC / (30000 / 1001));
    const fToTicks = (f: number) => f * TPF_2997;

    const cutFrame = 393; // ~13.113s
    const v0Clips = withNumItems<any>([
      { nodeId: 'v0-l', name: 'Shot A', start: { ticks: '0' }, end: { ticks: String(fToTicks(cutFrame)) } },
      {
        nodeId: 'v0-r',
        name: 'Shot B',
        start: { ticks: String(fToTicks(cutFrame)) },
        end: { ticks: String(fToTicks(560)) },
      },
    ]);
    const v1Clips = withNumItems<any>([]);
    const packagedShapeMogrt = 'C:\\Cache\\mogrts\\r7-simple-shapes.mogrt';
    const mgtInsertCalls: Array<{ path: string; startTicks: string; vIdx: number }> = [];
    let playheadFrameR7 = 425; // ~14.181s (32f = ~1.068s after cutFrame 393)

    const seqR7Click: any = {
      sequenceID: 'seq-r7-click-radius',
      timebase: String(TPF_2997),
      getSettings: () => ({
        videoFrameWidth: 3840,
        videoFrameHeight: 2160,
        videoFrameRate: { ticks: String(TPF_2997), seconds: TPF_2997 / TICKS_PER_SEC },
      }),
      getPlayerPosition: () => ({
        ticks: String(fToTicks(playheadFrameR7)),
        seconds: fToTicks(playheadFrameR7) / TICKS_PER_SEC,
      }),
      getSelection: () => [],
      setSelection: () => {},
      videoTracks: withNumTracks<any>([{ clips: v0Clips }, { clips: v1Clips }]),
      audioTracks: withNumTracks<any>([]),
      importMGT: (mPath: string, startTicks: string, vIdx: number) => {
        mgtInsertCalls.push({ path: mPath, startTicks: String(startTicks), vIdx });
        const cl = {
          nodeId: `r7-mgt-${mgtInsertCalls.length}`,
          name: 'Simple Shapes 1 (4004ab0a)',
          start: { ticks: String(startTicks), seconds: Number(startTicks) / TICKS_PER_SEC },
          end: makeMockTime(Number(startTicks) / TICKS_PER_SEC + 0.5),
          components: withNumItems<any>([]),
        };
        seqR7Click.videoTracks[vIdx].clips.push(cl);
        return cl;
      },
    };

    installMockGlobals({
      app: {
        enableQE: () => {},
        project: {
          rootItem: { name: 'Root', type: 2, children: withNumItems<any>([]) },
          activeSequence: seqR7Click,
        },
      },
      qe: { project: { getActiveSequence: () => null } },
      File: function (p: string) {
        return { fsName: p, get exists() { return p === packagedShapeMogrt; } };
      },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    const trayR7Cut = {
      id: 'tray-r7-cut-radius',
      name: 'Simple Shapes 1 (4004ab0a)',
      totalDurationTicks: String(fToTicks(36)), // > 1.07s to verify click ignores trayTotalTicks!
      transitionCutOffsetTicks: String(fToTicks(4)),
      defaultInsertOptions: {
        action: 'insert' as const,
        alignAt: 'transition-cut' as const,
        durationMode: 'saved' as const,
        trackPlacement: 'relative' as const,
        collisionMode: 'stack-up' as const,
      },
      clips: [
        {
          id: 'ss-r7',
          clipName: 'Simple Shapes 1 (4004ab0a)',
          kind: 'mogrt' as const,
          isAudio: false,
          startOffsetTicks: '0',
          durationTicks: String(fToTicks(15)),
          inPointTicks: '0',
          outPointTicks: String(fToTicks(15)),
          videoTrackOffset: 0,
          audioTrackOffset: 0,
          mogrtPath: 'G:\\Assets\\Simple Shapes 1 (4004ab0a).aegraphic',
          effects: [],
        },
      ],
    };

    // 1. Playhead at frame 425 (~14.181s, 1.068s away from frame 393 cut) -> MUST stay at 425f, NEVER jump back to 389f!
    const farRes = insertTraySelectionAction({
      packagedMogrtPathsByKey: { 'ss-r7': packagedShapeMogrt },
      tray: trayR7Cut,
    });
    expect(farRes.ok).toBe(true);
    expect(farRes.insertedCount).toBe(1);
    expect(mgtInsertCalls[0].startTicks).toBe(String(fToTicks(425)));

    // 2. Playhead at frame 396 (~13.213s, ~0.100s <= 0.25s from cut 393f) -> snaps to 393 - 4 = 389f!
    playheadFrameR7 = 396;
    const nearRes = insertTraySelectionAction({
      packagedMogrtPathsByKey: { 'ss-r7': packagedShapeMogrt },
      tray: trayR7Cut,
    });
    expect(nearRes.ok).toBe(true);
    expect(nearRes.insertedCount).toBe(1);
    expect(mgtInsertCalls[1].startTicks).toBe(String(fToTicks(389)));
  });

  it('Round 7 (v33) test 2: converts packaged .mogrt to Adjustment Layer via exo.command.invokeCommand without 1112293707 fallback', () => {
    const packagedMap = 'C:\\Cache\\mogrts\\map-r7-convert.mogrt';
    const fallbackAe = 'C:\\Cache\\synthetic\\aegraphic-3840x2160-29.97-r7conv-adj1.prproj';
    const fallbackPure = 'C:\\Cache\\synthetic\\adjustment-3840x2160-29.97-r7conv.prproj';
    const v0Clips = withNumItems<any>([]);
    const importFilesLog: string[][] = [];
    const invokeCalls: string[] = [];
    const rotProp = makeProp(0);
    const scaleHProp = Object.assign(makeProp(100), { displayName: 'Scale Height' });
    let mgtAdjFlag = false;
    let mgtSelected = false;
    let placedMgtRef: any = null;
    const removeFn = vi.fn();
    let seqSel: any[] = [];

    const seqConv: any = {
      sequenceID: 'seq-r7-exo-conv',
      getPlayerPosition: () => makeMockTime(10),
      getSelection: () => seqSel,
      setSelection: (arr: any[]) => {
        seqSel = Array.isArray(arr) ? arr : [];
      },
      getSettings: () => ({ videoFrameWidth: 3840, videoFrameHeight: 2160 }),
      videoTracks: withNumTracks<any>([{ clips: v0Clips }]),
      audioTracks: withNumTracks<any>([]),
      importMGT: (mPath: string, startTicks: string, vIdx: number) => {
        const comps = withNumItems<any>([
          {
            displayName: 'Graphic Parameters',
            matchName: 'AE.ADBE Capsule',
            properties: withNumItems([Object.assign(rotProp, { displayName: 'Rotation' })]),
          },
        ]);
        const clipObj: any = {
          nodeId: 'r7-mgt-conv-1',
          name: path.basename(mPath),
          start: { ticks: String(startTicks), seconds: Number(startTicks) / TICKS_PER_SEC },
          end: makeMockTime(Number(startTicks) / TICKS_PER_SEC + 2),
          isAdjustmentLayer: () => mgtAdjFlag,
          setSelected: (sel: boolean) => {
            mgtSelected = Boolean(sel);
          },
          remove: removeFn,
          components: comps,
        };
        placedMgtRef = clipObj;
        seqConv.videoTracks[vIdx].clips.push(clipObj);
        return clipObj;
      },
    };

    const qeSeqConv: any = {
      getVideoTrackAt: (vIdx: number) => ({
        numItems: seqConv.videoTracks[vIdx].clips.length,
        getItemAt: (idx: number) => {
          const dc = seqConv.videoTracks[vIdx].clips[idx];
          if (!dc) return null;
          return {
            name: dc.name,
            start: dc.start,
            addVideoEffect: (fx: { name: string; matchName: string }) => {
              dc.components.push({
                displayName: fx.name,
                matchName: fx.matchName,
                properties: withNumItems([scaleHProp]),
              });
            },
          };
        },
      }),
    };

    installMockGlobals({
      app: {
        enableQE: () => {},
        project: {
          rootItem: { name: 'Root', type: 2, children: withNumItems<any>([]) },
          activeSequence: seqConv,
          importFiles: (paths: string[]) => {
            importFilesLog.push([...paths]);
            return true;
          },
        },
      },
      qe: {
        project: {
          getActiveSequence: () => qeSeqConv,
          getVideoEffectByName: (name: string) =>
            name === 'AE.ADBE Geometry2' || name === 'Transform'
              ? { name: 'Transform', matchName: 'AE.ADBE Geometry2' }
              : null,
        },
      },
      exo: {
        command: {
          isCommandChecked: (id: string) => id === 'cmd.clip.adjustmentlayer' && mgtAdjFlag,
          isCommandEnabled: () => true,
          invokeCommand: (id: string) => {
            invokeCalls.push(id);
            if (id === 'cmd.clip.adjustmentlayer' && placedMgtRef && mgtSelected) {
              mgtAdjFlag = true;
            }
          },
        },
      },
      File: function (p: string) {
        return {
          fsName: p,
          get exists() {
            return p === packagedMap || p === fallbackAe || p === fallbackPure;
          },
        };
      },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    const convRes = insertTraySelectionAction({
      options: { alignAt: 'playhead', collisionMode: 'overwrite', trackPlacement: 'relative' },
      packagedMogrtPathsByKey: { mapConv: packagedMap },
      syntheticPathsByKey: {
        mapConv: fallbackAe,
        'adjfallback:mapConv': fallbackPure,
      },
      tray: {
        id: 'tray-r7-exo-conv',
        name: 'Map Exo Conv',
        clips: [
          {
            id: 'mapConv',
            clipName: 'Map - Random Rotating Stripes (ae64f693)',
            kind: 'mogrt',
            isAudio: false,
            isAdjustmentLayer: true,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\Map - Random Rotating Stripes (ae64f693).aegraphic',
            syntheticSpec: { kind: 'adjustment', width: 3840, height: 2160 },
            effects: [
              {
                effectName: 'Graphic Parameters',
                matchName: 'AE.ADBE Capsule',
                isAudio: false,
                properties: [
                  { paramIndex: 0, displayName: 'Rotation', kind: 'number', value: 45, isTimeVarying: false },
                ],
              },
              {
                effectName: 'Transform',
                matchName: 'AE.ADBE Geometry2',
                isAudio: false,
                properties: [
                  { paramIndex: 0, displayName: 'Scale Height', kind: 'number', value: 135, isTimeVarying: false },
                ],
              },
            ],
          },
        ],
      },
    });

    expect(convRes.ok).toBe(true);
    expect(convRes.insertedCount).toBe(1);
    expect(convRes.skippedClips).toEqual([]);
    expect(convRes.warnings).toEqual([]);
    expect(importFilesLog).toEqual([]);
    expect(invokeCalls).toEqual(['cmd.clip.adjustmentlayer']);
    expect(removeFn).not.toHaveBeenCalled();
    expect(v0Clips).toHaveLength(1);
    expect(v0Clips[0]).toBe(placedMgtRef);
    expect(v0Clips[0].isAdjustmentLayer()).toBe(true);
    expect(rotProp.getValue()).toBe(45);
    expect(scaleHProp.getValue()).toBe(135);
  });

  it('Round 7 (v33) test 3: when exo/UIF are absent, removes opaque .mogrt via remove(false, false), falls back to 1112293707 with exo=undef + Capsule warning, and caches failure in session', () => {
    const packagedBlocked = 'C:\\Cache\\mogrts\\map-r7-blocked.mogrt';
    const blockedAePrproj = 'C:\\Cache\\synthetic\\aegraphic-3840x2160-29.97-r7blk-adj1.prproj';
    const blockedPureAdj = 'C:\\Cache\\synthetic\\adjustment-3840x2160-29.97-r7blk.prproj';
    const v0Clips = withNumItems<any>([]);
    const mgtCalls: string[] = [];
    const mgtRemoveArgs: Array<[boolean, boolean]> = [];
    const scaleHProps: any[] = [];
    let curPlayheadSec = 8;

    const traysBinBlk = { name: 'Trays', type: 2, children: withNumItems<any>([]) };
    const rootBlk = { name: 'Root', type: 2, children: withNumItems<any>([traysBinBlk]) };

    const seqBlk: any = {
      sequenceID: 'seq-r7-blocked',
      getPlayerPosition: () => makeMockTime(curPlayheadSec),
      getSelection: () => [],
      setSelection: () => {},
      getSettings: () => ({ videoFrameWidth: 3840, videoFrameHeight: 2160 }),
      videoTracks: withNumTracks<any>([{ clips: v0Clips }]),
      audioTracks: withNumTracks<any>([]),
      importMGT: (mPath: string, startTicks: string, vIdx: number) => {
        mgtCalls.push(mPath);
        const mgtObj: any = {
          nodeId: `r7-opaque-${mgtCalls.length}`,
          name: path.basename(mPath),
          start: { ticks: String(startTicks), seconds: Number(startTicks) / TICKS_PER_SEC },
          end: makeMockTime(Number(startTicks) / TICKS_PER_SEC + 2),
          isAdjustmentLayer: () => false,
          remove: (ripple: boolean, align: boolean) => {
            mgtRemoveArgs.push([ripple, align]);
            const idx = seqBlk.videoTracks[vIdx].clips.indexOf(mgtObj);
            if (idx >= 0) seqBlk.videoTracks[vIdx].clips.splice(idx, 1);
          },
          components: withNumItems<any>([]),
        };
        seqBlk.videoTracks[vIdx].clips.push(mgtObj);
        return mgtObj;
      },
      overwriteClip: (item: any, timeObj: any, vIdx: number) => {
        const pl: any = {
          nodeId: `r7-blk-pr-${v0Clips.length + 1}`,
          name: item.name,
          projectItem: item,
          start: { ticks: timeObj.ticks, seconds: timeObj.seconds },
          end: makeMockTime(timeObj.seconds + 2),
          isAdjustmentLayer: () => item.getMediaPath && item.getMediaPath() === '1112293707',
          remove: vi.fn(),
          components: withNumItems<any>([]),
        };
        seqBlk.videoTracks[vIdx].clips.push(pl);
        return pl;
      },
    };
    const qeSeqBlk: any = {
      getVideoTrackAt: (vIdx: number) => ({
        numItems: seqBlk.videoTracks[vIdx].clips.length,
        getItemAt: (idx: number) => {
          const dc = seqBlk.videoTracks[vIdx].clips[idx];
          if (!dc) return null;
          return {
            name: dc.name,
            start: dc.start,
            addVideoEffect: (fx: { name: string; matchName: string }) => {
              const p = Object.assign(makeProp(100), { displayName: 'Scale Height' });
              scaleHProps.push(p);
              dc.components.push({
                displayName: fx.name,
                matchName: fx.matchName,
                properties: withNumItems([p]),
              });
            },
          };
        },
      }),
    };

    installMockGlobals({
      app: {
        enableQE: () => {},
        project: {
          rootItem: rootBlk,
          activeSequence: seqBlk,
          importFiles: (paths: string[], _s: boolean, bin: any) => {
            for (const p of paths) {
              if (p === blockedAePrproj) return false;
              if (p === blockedPureAdj) {
                bin.children.push({
                  name: 'Albert Adjustment 3840x2160',
                  type: 1,
                  getMediaPath: () => '1112293707',
                });
              }
            }
            return true;
          },
        },
      },
      qe: {
        project: {
          getActiveSequence: () => qeSeqBlk,
          getVideoEffectByName: (name: string) =>
            name === 'AE.ADBE Geometry2' || name === 'Transform'
              ? { name: 'Transform', matchName: 'AE.ADBE Geometry2' }
              : null,
        },
      },
      File: function (p: string) {
        return {
          fsName: p,
          get exists() {
            return p === packagedBlocked || p === blockedAePrproj || p === blockedPureAdj;
          },
        };
      },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    const trayBlkPayload = {
      id: 'tray-r7-blk',
      name: 'Map Blocked',
      clips: [
        {
          id: 'mapBlk',
          clipName: 'Map - Random Rotating Stripes (ae64f693)',
          kind: 'mogrt' as const,
          isAudio: false,
          isAdjustmentLayer: true,
          startOffsetTicks: '0',
          durationTicks: String(2 * TICKS_PER_SEC),
          inPointTicks: '0',
          outPointTicks: String(2 * TICKS_PER_SEC),
          videoTrackOffset: 0,
          audioTrackOffset: 0,
          mogrtPath: 'G:\\Assets\\Map - Random Rotating Stripes (ae64f693).aegraphic',
          syntheticSpec: { kind: 'adjustment', width: 3840, height: 2160 },
          effects: [
            {
              effectName: 'Graphic Parameters',
              matchName: 'AE.ADBE Capsule',
              isAudio: false,
              properties: [],
            },
            {
              effectName: 'Transform',
              matchName: 'AE.ADBE Geometry2',
              isAudio: false,
              properties: [
                { paramIndex: 0, displayName: 'Scale Height', kind: 'number', value: 140, isTimeVarying: false },
              ],
            },
          ],
        },
      ],
    };

    const blkRes1 = insertTraySelectionAction({
      options: { alignAt: 'playhead', collisionMode: 'overwrite', trackPlacement: 'relative' },
      packagedMogrtPathsByKey: { mapBlk: packagedBlocked },
      syntheticPathsByKey: {
        mapBlk: blockedAePrproj,
        'adjfallback:mapBlk': blockedPureAdj,
      },
      tray: trayBlkPayload,
    });

    expect(blkRes1.ok).toBe(true);
    expect(blkRes1.insertedCount).toBe(1);
    expect(blkRes1.skippedClips).toEqual([]);
    expect(mgtCalls).toEqual([packagedBlocked]);
    expect(mgtRemoveArgs).toEqual([[false, false]]);
    expect(v0Clips).toHaveLength(1);
    expect(v0Clips[0].projectItem.getMediaPath()).toBe('1112293707');
    expect(v0Clips[0].isAdjustmentLayer()).toBe(true);
    expect(scaleHProps[0].getValue()).toBe(140);
    expect(
      (blkRes1.warnings as string[]).some(
        (w) =>
          /exo=undef/.test(w) &&
          /1112293707/.test(w) &&
          /AE\.ADBE\s*Capsule/i.test(w),
      ),
    ).toBe(true);

    // Repeat insert in the same session skips MOGRT cmd retry and keeps honest Capsule + exo=undef warning!
    curPlayheadSec = 14;
    const blkRes2 = insertTraySelectionAction({
      options: { alignAt: 'playhead', collisionMode: 'overwrite', trackPlacement: 'relative' },
      packagedMogrtPathsByKey: { mapBlk: packagedBlocked },
      syntheticPathsByKey: {
        mapBlk: blockedAePrproj,
        'adjfallback:mapBlk': blockedPureAdj,
      },
      tray: trayBlkPayload,
    });
    expect(blkRes2.ok).toBe(true);
    expect(blkRes2.insertedCount).toBe(1);
    expect(mgtCalls).toEqual([packagedBlocked]); // Cached session failure -> 0 duplicate MOGRT attempts!
    expect(scaleHProps[1].getValue()).toBe(140);
    expect(
      (blkRes2.warnings as string[]).some(
        (w) => /exo=undef/.test(w) && /1112293707/.test(w) && /AE\.ADBE\s*Capsule/i.test(w),
      ),
    ).toBe(true);
  });

  it('Round 8 (v34): resolveTrayPlacementPlanAction plans click & Bricks drop tracks/timings and creates needed tracks', () => {
    const v0Clips = withNumItems<any>([
      { nodeId: 'bg-l', name: 'Shot A', start: makeMockTime(0), end: makeMockTime(10) },
      { nodeId: 'bg-r', name: 'Shot B', start: makeMockTime(10), end: makeMockTime(20) },
    ]);
    const vTracks = withNumTracks<any>([{ clips: v0Clips }]);
    const aTracks = withNumTracks<any>([]);
    const addTracksCalls: Array<{ v: number; a: number }> = [];
    let playerSec = 10.1;

    const seqPlan: any = {
      sequenceID: '{AABBCCDD-1122-3344-5566-77889900AABB}',
      name: 'Main Edit',
      timebase: String(TICKS_PER_FRAME_30),
      getSettings: () => ({
        videoFrameWidth: 3840,
        videoFrameHeight: 2160,
        videoFrameRate: { ticks: String(TICKS_PER_FRAME_30), seconds: 1 / 30 },
        videoPixelAspectRatio: { numerator: 1, denominator: 1 },
      }),
      getPlayerPosition: () => makeMockTime(playerSec),
      getSelection: () => [],
      videoTracks: vTracks,
      audioTracks: aTracks,
    };

    const qeSeqPlan: any = {
      addTracks: (v: number, _vi: number, a: number) => {
        addTracksCalls.push({ v, a });
        for (let i = 0; i < v; i++) vTracks.push({ clips: withNumItems<any>([]) });
        for (let i = 0; i < a; i++) aTracks.push({ clips: withNumItems<any>([]) });
      },
    };

    installMockGlobals({
      app: {
        enableQE: () => {},
        project: {
          rootItem: { name: 'Root', type: 2, children: withNumItems<any>([]) },
          activeSequence: seqPlan,
        },
      },
      qe: { project: { getActiveSequence: () => qeSeqPlan } },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    const trayPlan = {
      id: 'tray-r8-plan',
      name: 'R8 Plan',
      totalDurationTicks: String(2 * TICKS_PER_SEC),
      transitionCutOffsetTicks: String(1 * TICKS_PER_SEC),
      defaultInsertOptions: {
        action: 'insert' as const,
        alignAt: 'transition-cut' as const,
        durationMode: 'saved' as const,
        trackPlacement: 'relative' as const,
        collisionMode: 'stack-up' as const,
      },
      clips: [
        {
          id: 'ss-plan',
          clipName: 'Simple Shapes 1',
          kind: 'mogrt' as const,
          isAudio: false,
          startOffsetTicks: '0',
          durationTicks: String(2 * TICKS_PER_SEC),
          inPointTicks: String(1 * TICKS_PER_FRAME_30),
          outPointTicks: String(61 * TICKS_PER_FRAME_30),
          videoTrackOffset: 0,
          audioTrackOffset: 0,
          effects: [],
        },
        {
          id: 'map-plan',
          clipName: 'Map - Rotating Stripes',
          kind: 'mogrt' as const,
          isAudio: false,
          isAdjustmentLayer: true,
          startOffsetTicks: '0',
          durationTicks: String(2 * TICKS_PER_SEC),
          inPointTicks: String(10 * TICKS_PER_FRAME_30),
          outPointTicks: String(70 * TICKS_PER_FRAME_30),
          videoTrackOffset: 1,
          audioTrackOffset: 0,
          effects: [],
        },
        {
          id: 'aud-plan',
          clipName: 'Swoosh.wav',
          kind: 'audio' as const,
          isAudio: true,
          startOffsetTicks: '0',
          durationTicks: String(1 * TICKS_PER_SEC),
          inPointTicks: '0',
          outPointTicks: String(1 * TICKS_PER_SEC),
          videoTrackOffset: 0,
          audioTrackOffset: 0,
          effects: [],
        },
      ],
    };

    // 1. Click mode: snaps 10.1s playhead (<= 0.25s) to 10s cut - 1s = 9s, stacks above V0 ([0..10],[10..20]) -> V1 & V2 + creates A0
    const clickPlan = resolveTrayPlacementPlanAction({ tray: trayPlan }) as any;
    expect(clickPlan.ok).toBe(true);
    expect(clickPlan.dropped).toBeUndefined();
    expect(clickPlan.activeSequenceGuid).toBe('{AABBCCDD-1122-3344-5566-77889900AABB}');
    expect(clickPlan.seqDims).toMatchObject({
      width: 3840,
      height: 2160,
      frameRate: 30,
      frameRateTicks: TICKS_PER_FRAME_30,
      pixelAspectNum: 1,
      pixelAspectDen: 1,
    });
    expect(clickPlan.anchorTicks).toBe(9 * TICKS_PER_SEC);
    expect(clickPlan.forcedAnchorTicks).toBe(9 * TICKS_PER_SEC);
    expect(vTracks.length).toBeGreaterThanOrEqual(3); // V0, V1, V2 ensured!
    expect(aTracks.length).toBeGreaterThanOrEqual(1); // A0 ensured!
    expect(addTracksCalls.length).toBeGreaterThan(0);
    expect(clickPlan.placements['ss-plan']).toEqual({
      clipId: 'ss-plan',
      isAudio: false,
      isAdjustmentLayer: false,
      targetTrack: 1,
      targetStartTicks: String(9 * TICKS_PER_SEC),
      durationTicks: String(2 * TICKS_PER_SEC),
      inPointTicks: String(1 * TICKS_PER_FRAME_30),
      outPointTicks: String(61 * TICKS_PER_FRAME_30),
    });
    expect(clickPlan.placements['map-plan']).toEqual({
      clipId: 'map-plan',
      isAudio: false,
      isAdjustmentLayer: true,
      targetTrack: 2,
      targetStartTicks: String(9 * TICKS_PER_SEC),
      durationTicks: String(2 * TICKS_PER_SEC),
      inPointTicks: String(10 * TICKS_PER_FRAME_30),
      outPointTicks: String(70 * TICKS_PER_FRAME_30),
    });
    expect(clickPlan.placements['aud-plan'].targetTrack).toBe(0);

    // 2. isDrop: true without .albertbricks -> { ok: true, dropped: false }
    const noBricksPlan = resolveTrayPlacementPlanAction({ isDrop: true, tray: trayPlan }) as any;
    expect(noBricksPlan).toEqual({ ok: true, dropped: false });

    // 3. isDrop: true with .albertbricks placeholder on V2 near [10.2s, 10.234s] -> reverts bricks & snaps to 10s cut -> 9s!
    const bricksPlaceholder = {
      nodeId: 'bricks-r8',
      name: 'AlbertTray.albertbricks',
      start: makeMockTime(10.2),
      end: makeMockTime(10.234),
      projectItem: {
        name: 'AlbertTray.albertbricks',
        getMediaPath: () => 'C:\\Cache\\AlbertTray.albertbricks',
      },
      remove: () => {
        const idx = vTracks[2].clips.indexOf(bricksPlaceholder);
        if (idx >= 0) vTracks[2].clips.splice(idx, 1);
      },
    };
    vTracks[2].clips.push(bricksPlaceholder);
    const dropPlan = resolveTrayPlacementPlanAction({ isDrop: true, tray: trayPlan }) as any;
    expect(dropPlan.ok).toBe(true);
    expect(dropPlan.dropped).toBe(true);
    expect(dropPlan.anchorTicks).toBe(9 * TICKS_PER_SEC);
    expect(dropPlan.forcedAnchorTicks).toBe(Math.round(10.217 * TICKS_PER_SEC));
    expect(dropPlan.forcedDropTracks).toEqual({ videoTrack: 2 });
    expect(dropPlan.placements['map-plan'].targetTrack).toBe(3); // Stacked/placed cleanly from V2 drop track!
    expect(vTracks[2].clips).toHaveLength(0); // Bricks placeholder was removed!
  });

  it('Round 8 (v34): insertTraySelectionAction applies effects + labelColor on prePlacedByClipKey UXP clips and syncs companion clips', () => {
    const prePlacedRotProp = makeProp(0);
    const prePlacedScaleHProp = Object.assign(makeProp(100), { displayName: 'Scale Height' });
    const setColorLabelSpy = vi.fn();

    // Pre-existing V0 background + UXP-cloned adjustment clip already living on V2 at 9s!
    const v0Clips = withNumItems<any>([
      { nodeId: 'v0-bg1', start: makeMockTime(0), end: makeMockTime(10) },
      { nodeId: 'v0-bg2', start: makeMockTime(10), end: makeMockTime(20) },
    ]);
    const v1Clips = withNumItems<any>([]);
    const uxpClonedAdjClip: any = {
      nodeId: 'uxp-cloned-map-1',
      name: 'Map - Rotating Stripes (ae64f693)',
      start: makeMockTime(9),
      end: makeMockTime(11),
      isAdjustmentLayer: () => true,
      projectItem: {
        name: 'Map - Rotating Stripes (ae64f693)',
        getMediaPath: () => 'G:\\Assets\\Map.aegraphic',
        setColorLabel: setColorLabelSpy,
      },
      components: withNumItems<any>([
        {
          displayName: 'Graphic Parameters',
          matchName: 'AE.ADBE Capsule',
          properties: withNumItems([Object.assign(prePlacedRotProp, { displayName: 'Rotation' })]),
        },
      ]),
    };
    const v2Clips = withNumItems<any>([uxpClonedAdjClip]);
    const a0Clips = withNumItems<any>([]);

    const importedMogrts: string[] = [];
    const importFilesCalls: string[][] = [];
    const overwriteCalls: any[] = [];
    let finalSelection: any[] = [];

    const seqUxp: any = {
      sequenceID: 'seq-uxp-pp',
      timebase: String(TICKS_PER_FRAME_30),
      getSettings: () => ({
        videoFrameWidth: 3840,
        videoFrameHeight: 2160,
        videoFrameRate: { ticks: String(TICKS_PER_FRAME_30), seconds: 1 / 30 },
      }),
      getPlayerPosition: () => makeMockTime(10.1),
      getSelection: () => [],
      setSelection: (sel: any[]) => {
        finalSelection = [...sel];
      },
      videoTracks: withNumTracks<any>([{ clips: v0Clips }, { clips: v1Clips }, { clips: v2Clips }]),
      audioTracks: withNumTracks<any>([{ clips: a0Clips }]),
      importMGT: (mPath: string, startTicks: string, vIdx: number) => {
        importedMogrts.push(mPath);
        const mCl = {
          nodeId: 'ss-partner',
          name: 'Simple Shapes 1',
          start: { ticks: String(startTicks), seconds: Number(startTicks) / TICKS_PER_SEC },
          end: makeMockTime(Number(startTicks) / TICKS_PER_SEC + 2),
          components: withNumItems<any>([]),
        };
        seqUxp.videoTracks[vIdx].clips.push(mCl);
        return mCl;
      },
      overwriteClip: (item: any) => {
        overwriteCalls.push(item);
        return null;
      },
    };
    const qeSeqUxp: any = {
      addTracks: (v: number, _vi: number, a: number) => {
        for (let i = 0; i < v; i++) seqUxp.videoTracks.push({ clips: withNumItems<any>([]) });
        for (let i = 0; i < a; i++) seqUxp.audioTracks.push({ clips: withNumItems<any>([]) });
      },
      removeAudioTrack: (idx: number) => {
        seqUxp.audioTracks.splice(idx, 1);
      },
      getVideoTrackAt: (vIdx: number) => ({
        numItems: seqUxp.videoTracks[vIdx].clips.length,
        getItemAt: (idx: number) => {
          const dc = seqUxp.videoTracks[vIdx].clips[idx];
          if (!dc) return null;
          return {
            name: dc.name,
            start: dc.start,
            addVideoEffect: (fx: { name: string; matchName: string }) => {
              dc.components.push({
                displayName: fx.name,
                matchName: fx.matchName,
                properties: withNumItems([prePlacedScaleHProp]),
              });
            },
          };
        },
      }),
    };

    const shapeMogrtPath = 'C:\\Cache\\mogrts\\ss-partner.mogrt';
    installMockGlobals({
      app: {
        enableQE: () => {},
        project: {
          rootItem: { name: 'Root', type: 2, children: withNumItems<any>([]) },
          activeSequence: seqUxp,
          importFiles: (paths: string[]) => {
            importFilesCalls.push([...paths]);
            return true;
          },
        },
      },
      qe: {
        project: {
          getActiveSequence: () => qeSeqUxp,
          getVideoEffectByName: (name: string) =>
            name === 'AE.ADBE Geometry2' || name === 'Transform'
              ? { name: 'Transform', matchName: 'AE.ADBE Geometry2' }
              : null,
        },
      },
      File: function (p: string) {
        return { fsName: p, get exists() { return p === shapeMogrtPath; } };
      },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    const insRes = insertTraySelectionAction({
      forcedAnchorTicks: 9 * TICKS_PER_SEC,
      isDropContext: false,
      packagedMogrtPathsByKey: {
        'ss-1': shapeMogrtPath,
        'map-1': 'C:\\Cache\\mogrts\\unused-opaque.mogrt',
      },
      prePlacedByClipKey: {
        'map-1': {
          trackIndex: 2,
          startTicks: String(9 * TICKS_PER_SEC),
          endTicks: String(11 * TICKS_PER_SEC),
          isAdjustmentLayer: true,
        },
      },
      tray: {
        id: 'tray-uxp-pp',
        name: 'UXP + Companion',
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
            id: 'ss-1',
            clipName: 'Simple Shapes 1',
            kind: 'mogrt',
            isAudio: false,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\Simple Shapes 1.aegraphic',
            effects: [],
          },
          {
            id: 'map-1',
            clipName: 'Map - Rotating Stripes (ae64f693)',
            kind: 'mogrt',
            isAudio: false,
            isAdjustmentLayer: true,
            labelColor: 7,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 1,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\Map.aegraphic',
            effects: [
              {
                effectName: 'Graphic Parameters',
                matchName: 'AE.ADBE Capsule',
                isAudio: false,
                properties: [
                  { paramIndex: 0, displayName: 'Rotation', kind: 'number', value: 72, isTimeVarying: false },
                ],
              },
              {
                effectName: 'Transform',
                matchName: 'AE.ADBE Geometry2',
                isAudio: false,
                properties: [
                  { paramIndex: 0, displayName: 'Scale Height', kind: 'number', value: 155, isTimeVarying: false },
                ],
              },
            ],
          },
        ],
      },
    });

    expect(insRes.ok).toBe(true);
    expect(insRes.insertedCount).toBe(2);
    expect(insRes.skippedClips).toEqual([]);
    expect(insRes.warnings).toEqual([]);
    expect(importFilesCalls).toEqual([]);
    expect(overwriteCalls).toEqual([]);
    expect(importedMogrts).toEqual([shapeMogrtPath]); // Only ss-1 ran importMGT, map-1 used prePlaced UXP clip!
    expect(prePlacedRotProp.getValue()).toBe(72);
    expect(prePlacedScaleHProp.getValue()).toBe(155);
    expect(setColorLabelSpy).toHaveBeenCalledWith(7);
    expect(finalSelection).toHaveLength(2);
    expect(finalSelection).toContain(uxpClonedAdjClip);
    expect(v1Clips[0].start.ticks).toBe(String(9 * TICKS_PER_SEC)); // Companion clip did NOT collide with UXP-placed V2!

    // Missing prePlaced clip emits warning and falls back cleanly
    const missingPreRes = insertTraySelectionAction({
      forcedAnchorTicks: 22 * TICKS_PER_SEC,
      packagedMogrtPathsByKey: { 'missing-uxp': shapeMogrtPath },
      prePlacedByClipKey: {
        'missing-uxp': {
          trackIndex: 2,
          startTicks: String(22 * TICKS_PER_SEC),
        },
      },
      tray: {
        id: 'tray-uxp-missing',
        name: 'Missing PrePlaced',
        clips: [
          {
            id: 'missing-uxp',
            clipName: 'Missing PrePlaced Clip',
            kind: 'mogrt',
            isAudio: false,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mogrtPath: 'G:\\Assets\\Shape.aegraphic',
            effects: [],
          },
        ],
      },
    });
    expect(missingPreRes.ok).toBe(true);
    expect(missingPreRes.insertedCount).toBe(1);
    expect((missingPreRes.warnings as string[]).some((w) => /UXP/i.test(w))).toBe(true);
  });

  it('Round 8 (v34): cepBridge spills >24KB payloads preserving prePlacedByClipKey, forcedAnchorTicks, forcedDropTracks, isDropContext, and resolveTrayPlacementPlan', async () => {
    const prevCep = (globalThis as Record<string, unknown>).__adobe_cep__;
    const sentScripts: string[] = [];
    const capturedFilesData: Array<{ method: string; fileData: Record<string, unknown>; argObj: Record<string, unknown> }> = [];

    function extractArg(script: string, method: string): Record<string, unknown> {
      const prefix = `$.albert.${method}(`;
      const idx = script.indexOf(prefix);
      const inner = script.slice(idx + prefix.length, -1);
      return JSON.parse(JSON.parse(inner) as string) as Record<string, unknown>;
    }

    try {
      (globalThis as Record<string, unknown>).__adobe_cep__ = {
        evalScript: (script: string, cb: (r: string) => void) => {
          sentScripts.push(script);
          if (script.includes('$.albert.initialize')) {
            cb(JSON.stringify({ result: { ok: true, hostVersion: cepBridge.EXPECTED_HOST_VERSION, jsxStamp: '' } }));
            return;
          }
          const m = /\$\.albert\.([A-Za-z0-9_]+)\(/.exec(script);
          const method = m ? m[1] : '';
          const argObj = method ? extractArg(script, method) : {};
          const filePath = typeof argObj.trayFilePath === 'string' ? argObj.trayFilePath : '';
          const fileData = filePath && fs.existsSync(filePath)
            ? (JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<string, unknown>)
            : {};
          capturedFilesData.push({ method, fileData, argObj });
          if (method === 'resolveTrayPlacementPlan') {
            cb(JSON.stringify({ result: { ok: true, anchorTicks: 1000, placements: {} } }));
            return;
          }
          cb(JSON.stringify({ result: { ok: true, mode: 'insert', insertedCount: 1, skippedClips: [], warnings: [] } }));
        },
      };

      const hugeTray = {
        id: 'tray-huge-r8',
        name: 'Huge R8 Tray',
        folder: '',
        host: 'PPRO' as const,
        createdAt: '',
        updatedAt: '',
        totalDurationTicks: String(2 * TICKS_PER_SEC),
        videoClipCount: 1,
        audioClipCount: 0,
        savedStartTicks: '0',
        defaultInsertOptions: {
          action: 'insert' as const,
          alignAt: 'playhead' as const,
          durationMode: 'saved' as const,
          trackPlacement: 'relative' as const,
          collisionMode: 'stack-up' as const,
        },
        clips: [
          {
            id: 'c-big',
            clipName: 'B'.repeat(30000),
            kind: 'mogrt' as const,
            isAudio: false,
            isAdjustmentLayer: true,
            startOffsetTicks: '0',
            durationTicks: String(2 * TICKS_PER_SEC),
            inPointTicks: '0',
            outPointTicks: String(2 * TICKS_PER_SEC),
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            effects: [],
          },
        ],
      };

      // Case 1: Normal spill (tray goes to temp file, prePlacedByClipKey / forced* stay in argObj)
      const insSpill = await cepBridge.hostApi.insertTraySelection({
        tray: hugeTray,
        prePlacedByClipKey: {
          'c-big': { trackIndex: 2, startTicks: '1000', endTicks: '2000', isAdjustmentLayer: true },
        },
        forcedAnchorTicks: 1000,
        forcedDropTracks: { videoTrack: 2, audioTrack: 0 },
        isDropContext: true,
        uxpWarnings: ['warn-uxp'],
      });
      expect(insSpill.ok).toBe(true);
      expect(capturedFilesData[0].method).toBe('insertTraySelection');
      expect(capturedFilesData[0].argObj.prePlacedByClipKey).toEqual({
        'c-big': { trackIndex: 2, startTicks: '1000', endTicks: '2000', isAdjustmentLayer: true },
      });
      expect(capturedFilesData[0].argObj.forcedAnchorTicks).toBe(1000);
      expect(capturedFilesData[0].argObj.forcedDropTracks).toEqual({ videoTrack: 2, audioTrack: 0 });
      expect(capturedFilesData[0].argObj.isDropContext).toBe(true);
      expect(capturedFilesData[0].argObj.uxpWarnings).toEqual(['warn-uxp']);

      // Case 2: Double spill (oversized map also forces wrapper into temp JSON file + still preserves forced* on argObj!)
      const oversizedMap: Record<string, string> = {};
      for (let i = 0; i < 600; i++) {
        oversizedMap[`clip-${i}`] = `C:\\Cache\\synthetic\\very-long-path-segment-for-spill-${i}.prproj`;
      }
      const planSpill = await cepBridge.hostApi.resolveTrayPlacementPlan({
        tray: hugeTray,
        isDrop: true,
        syntheticPathsByKey: oversizedMap,
        prePlacedByClipKey: {
          'c-big': { trackIndex: 1, startTicks: '5000' },
        },
        forcedAnchorTicks: 5000,
        forcedDropTracks: { videoTrack: 1 },
        isDropContext: true,
      });
      expect(planSpill.ok).toBe(true);
      expect(capturedFilesData[1].method).toBe('resolveTrayPlacementPlan');
      expect(capturedFilesData[1].fileData.prePlacedByClipKey).toEqual({
        'c-big': { trackIndex: 1, startTicks: '5000' },
      });
      expect(capturedFilesData[1].fileData.isDrop).toBe(true);
      expect(capturedFilesData[1].argObj.forcedAnchorTicks).toBe(5000);
      expect(capturedFilesData[1].argObj.isDrop).toBe(true);
      expect(capturedFilesData[1].argObj.forcedDropTracks).toEqual({ videoTrack: 1 });
    } finally {
      (globalThis as Record<string, unknown>).__adobe_cep__ = prevCep;
    }
  });

  it('Round 9 (v35): uxp-bridge/index.js imports via Project.importSequences with openSequence/closeSequence/root cleanup and emits diagnostic fallback on failure', async () => {
    let activePproMock: any = null;
    const bridgeCode = fs.readFileSync(path.resolve('uxp-bridge/index.js'), 'utf8');
    const cjsModule: { exports: Record<string, unknown> } = { exports: {} };
    vm.runInNewContext(bridgeCode, {
      module: cjsModule,
      exports: cjsModule.exports,
      require: (id: string) => {
        if (id === 'premierepro') return activePproMock;
        throw new Error(`Unexpected require in UXP bridge test: ${id}`);
      },
      setTimeout,
      clearTimeout,
      console,
      Date,
      Math,
      Number,
      String,
      Array,
      Object,
      Set,
      JSON,
      Promise,
    });
    const uxpBridge = cjsModule.exports as {
      cloneAdjustmentSequenceClip: (payload: Record<string, unknown>) => Promise<Record<string, unknown>>;
    };

    // Case 1: importSequences populates sequence asynchronously, openSequence needed to read V1 clip, and root wrapper cleanup moves .aegraphic -> Trays
    const clonedItem = {
      getStartTime: async () => ({ ticks: String(9 * TICKS_PER_SEC) }),
      getEndTime: async () => ({ ticks: String(11 * TICKS_PER_SEC) }),
      isAdjustmentLayer: async () => true,
    };
    const destItems: any[] = [];
    const srcTrackItem = {
      nodeId: 'src-adj-item',
      isAdjustmentLayer: async () => true,
    };

    const traysItems: any[] = [];
    const traysFolder: any = {
      name: 'Trays',
      getItems: async () => traysItems,
    };
    const rootItems: any[] = [traysFolder];
    let wrapperFolder: any = null;
    let importedAeAsset: any = null;
    let importedSeqClipItem: any = null;
    let importedSeqOpened = false;
    let importedSeqDeleted = false;
    const seqCallOrder: string[] = [];
    const activeSeqGuid = '{11111111-2222-3333-4444-555555555555}';
    const importedSeqGuid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    let pollChecksBeforeReady = 0;

    const importedSeqObj: any = {
      guid: { toString: () => importedSeqGuid },
      name: 'AlbertAdjSeq',
      getVideoTrack: async () => ({
        getTrackItems: async () => (importedSeqOpened ? [srcTrackItem] : []),
      }),
    };

    const activeSeqObj: any = {
      guid: { toString: () => activeSeqGuid },
      getVideoTrackCount: async () => 3,
      getVideoTrack: async (vIdx: number) => ({
        getTrackItems: async () => (vIdx === 2 ? destItems : []),
      }),
    };

    const rootFolderObj: any = {
      name: 'Root',
      getItems: async () => rootItems,
      createBin: async (nm: string) => {
        const b = { name: nm, items: [] as any[], getItems: async () => b.items };
        rootItems.push(b);
        return b;
      },
      createRemoveItemAction: (target: any) => ({ op: 'removeRoot', target }),
    };

    let sequencesList: any[] = [activeSeqObj];
    const importSequencesCalls: Array<{ p: string; guids: string[] }> = [];
    const importFilesCalls: string[][] = [];

    activePproMock = {
      Constants: { TrackItemType: { CLIP: 1 } },
      TickTime: { createWithTicks: (t: string) => ({ ticks: t }) },
      FolderItem: {
        cast: (it: any) => (it && typeof it.getItems === 'function' ? it : null),
      },
      ClipProjectItem: {
        cast: (it: any) => (it && typeof it.isSequence === 'function' ? it : null),
      },
      SequenceEditor: {
        getEditor: () => ({
          createCloneTrackItemAction: (_src: any, startTime: any, vTrackIdx: number) => ({
            op: 'clone',
            startTicks: startTime.ticks,
            vTrackIdx,
          }),
        }),
      },
      Project: {
        getActiveProject: async () => ({
          getActiveSequence: async () => activeSeqObj,
          getRootItem: async () => rootFolderObj,
          getSequences: async () => {
            if (importSequencesCalls.length > 0 && pollChecksBeforeReady < 2) {
              pollChecksBeforeReady += 1;
              return [activeSeqObj];
            }
            return sequencesList;
          },
          importSequences: async (p: string, guids: string[]) => {
            importSequencesCalls.push({ p, guids });
            importedAeAsset = { name: 'Map.aegraphic', isSequence: async () => false };
            importedSeqClipItem = { name: 'AlbertAdjSeq', isSequence: async () => true };
            wrapperFolder = {
              name: 'adjseq.prproj',
              items: [importedAeAsset, importedSeqClipItem],
              getItems: async () => wrapperFolder.items,
              createMoveItemAction: (it: any, dest: any) => ({ op: 'move', it, src: wrapperFolder, dest }),
            };
            rootItems.push(wrapperFolder);
            sequencesList = [activeSeqObj, importedSeqObj];
            return true;
          },
          importFiles: async (paths: string[]) => {
            importFilesCalls.push(paths);
            return true;
          },
          openSequence: async (seq: any) => {
            seqCallOrder.push(`open:${seq.name}`);
            if (seq === importedSeqObj) importedSeqOpened = true;
          },
          closeSequence: async (seq: any) => {
            seqCallOrder.push(`close:${seq.name}`);
          },
          setActiveSequence: async (seq: any) => {
            seqCallOrder.push(`active:${seq === activeSeqObj ? 'main' : seq.name}`);
          },
          deleteSequence: async (seq: any) => {
            seqCallOrder.push(`delete:${seq.name}`);
            if (seq === importedSeqObj) {
              importedSeqDeleted = true;
              sequencesList = [activeSeqObj];
              if (wrapperFolder) {
                wrapperFolder.items = wrapperFolder.items.filter((x: any) => x !== importedSeqClipItem);
              }
            }
          },
          lockedAccess: (fn: () => void) => fn(),
          executeTransaction: (fn: (compound: { addAction: (a: any) => void }) => void) => {
            const actions: any[] = [];
            fn({ addAction: (a: any) => actions.push(a) });
            for (const act of actions) {
              if (act.op === 'clone') {
                destItems.push(clonedItem);
              } else if (act.op === 'move' && act.dest === traysFolder) {
                traysItems.push(act.it);
                act.src.items = act.src.items.filter((x: any) => x !== act.it);
              } else if (act.op === 'removeRoot') {
                const idx = rootItems.indexOf(act.target);
                if (idx >= 0) rootItems.splice(idx, 1);
              }
            }
            return true;
          },
        }),
      },
    };

    const cloneOk = await uxpBridge.cloneAdjustmentSequenceClip({
      sequencePrprojPath: 'C:\\Cache\\adjseq.prproj',
      sequenceName: 'AlbertAdjSeq',
      sequenceGuid: importedSeqGuid,
      targetSequenceGuid: activeSeqGuid,
      targetStartTicks: String(9 * TICKS_PER_SEC),
      targetVideoTrackIndex: 2,
      targetBinSegments: ['Trays'],
      frameRateTicks: TICKS_PER_FRAME_30,
    });

    expect(cloneOk).toEqual({
      ok: true,
      trackIndex: 2,
      startTicks: String(9 * TICKS_PER_SEC),
      endTicks: String(11 * TICKS_PER_SEC),
      isAdjustmentLayer: true,
    });
    expect(importSequencesCalls).toEqual([{ p: 'C:\\Cache\\adjseq.prproj', guids: [importedSeqGuid] }]);
    expect(importFilesCalls).toEqual([]); // Never fell back to importFiles!
    expect(importedSeqDeleted).toBe(true);
    expect(traysItems).toContain(importedAeAsset);
    expect(rootItems).toEqual([traysFolder]); // Wrapper folder removed after empty!
    expect(seqCallOrder).toEqual([
      'open:AlbertAdjSeq',
      'active:main',
      'close:AlbertAdjSeq',
      'active:main',
      'delete:AlbertAdjSeq',
      'active:main',
    ]);

    // Case 2: Both importSequences and importFiles fail to yield sequence -> rich diagnostic IMPORTED_SEQUENCE_NOT_FOUND
    rootItems.length = 1;
    sequencesList = [activeSeqObj];
    activePproMock.Project.getActiveProject = async () => ({
      getActiveSequence: async () => activeSeqObj,
      getRootItem: async () => rootFolderObj,
      getSequences: async () => sequencesList,
      importSequences: async () => false,
      importFiles: async (_paths: string[], _s: boolean, bin: any) => {
        bin.items.push({ name: 'Map.aegraphic', isSequence: async () => false });
        return true;
      },
      lockedAccess: (fn: () => void) => fn(),
      executeTransaction: (fn: (c: any) => void) => {
        const acts: any[] = [];
        fn({ addAction: (a: any) => acts.push(a) });
        for (const a of acts) {
          if (a.op === 'move') {
            traysItems.push(a.it);
            a.src.items = a.src.items.filter((x: any) => x !== a.it);
          } else if (a.op === 'removeRoot') {
            const i = rootItems.indexOf(a.target);
            if (i >= 0) rootItems.splice(i, 1);
          }
        }
        return true;
      },
    });

    const failDiag = await uxpBridge.cloneAdjustmentSequenceClip({
      sequencePrprojPath: 'C:\\Cache\\adjseq-missing.prproj',
      sequenceName: 'MissingSeq',
      sequenceGuid: '99999999-8888-7777-6666-555555555555',
      targetSequenceGuid: activeSeqGuid,
      targetStartTicks: '0',
      targetVideoTrackIndex: 0,
      targetBinSegments: ['Trays'],
    });
    expect(failDiag.ok).toBe(false);
    expect(failDiag.code).toBe('IMPORTED_SEQUENCE_NOT_FOUND');
    expect(String(failDiag.message)).toContain('diag=');
    expect(String(failDiag.message)).toContain('"impSeqRes":false');
    expect(String(failDiag.message)).toContain('"impFilesRes":true');
    expect(String(failDiag.message)).toContain('Map.aegraphic');
  });

  it('Round 10 (v36): uxp-bridge/index.js converts sequenceGuid via ppro.Guid.fromString, captures lockedAccess inner tx result, and offsets clone timing relative to srcTrackItem', async () => {
    const bridgeCode = fs.readFileSync(path.resolve('uxp-bridge/index.js'), 'utf8');
    const cjsModule: { exports: Record<string, unknown> } = { exports: {} };

    class MockPproGuid {
      constructor(public readonly value: string) {}
      toString() {
        return this.value;
      }
    }

    const activeSeqGuid = '11111111-2222-3333-4444-555555555555';
    const importedSeqGuid = 'd71a3c74-3877-4897-9c25-c01d0154f16a';
    const targetStartTicks = 9 * TICKS_PER_SEC;
    const srcStartTicks = 2 * TICKS_PER_SEC;
    const destItems: any[] = [];
    const traysItems: any[] = [];
    const clonedItem = {
      getStartTime: async () => ({ ticks: String(targetStartTicks) }),
      getEndTime: async () => ({ ticks: String(11 * TICKS_PER_SEC) }),
      isAdjustmentLayer: async () => true,
    };
    const srcTrackItem = {
      nodeId: 'src-adj-v1',
      getStartTime: async () => ({ ticks: String(srcStartTicks) }),
      getTrackIndex: async () => 1,
      isAdjustmentLayer: async () => true,
    };
    const importedSeqObj: any = {
      guid: new MockPproGuid(importedSeqGuid),
      name: 'AlbertAdjSeq',
      getVideoTrack: async () => ({
        getTrackItems: async () => [srcTrackItem],
      }),
    };
    const activeSeqObj: any = {
      guid: new MockPproGuid(activeSeqGuid),
      getVideoTrackCount: async () => 4,
      getVideoTrack: async (vIdx: number) => ({
        getTrackItems: async () => (vIdx === 3 ? destItems : []),
      }),
    };
    const traysFolder: any = { name: 'Trays', getItems: async () => traysItems };
    const rootFolderObj: any = {
      name: 'Root',
      getItems: async () => [traysFolder],
      createBin: async (nm: string) => ({ name: nm, getItems: async () => [] }),
    };

    let seqs: any[] = [activeSeqObj];
    const cloneActionArgs: any[] = [];
    const pproStrictMock: any = {
      Constants: { TrackItemType: { CLIP: 1 } },
      TickTime: { createWithTicks: (t: string) => ({ ticks: t }) },
      Guid: {
        fromString: (s: string) => new MockPproGuid(s),
      },
      FolderItem: {
        cast: (it: any) => (it && typeof it.getItems === 'function' ? it : null),
      },
      ClipProjectItem: {
        cast: (it: any) => (it && typeof it.isSequence === 'function' ? it : null),
      },
      SequenceEditor: {
        getEditor: () => ({
          createCloneTrackItemAction: (
            src: any,
            timeOffset: any,
            vOffset: number,
            aOffset: number,
            isVideo: boolean,
            isInsert: boolean,
          ) => {
            cloneActionArgs.push({
              src,
              timeOffsetTicks: timeOffset.ticks,
              vOffset,
              aOffset,
              isVideo,
              isInsert,
            });
            return { op: 'clone' };
          },
        }),
      },
      Project: {
        getActiveProject: async () => ({
          getActiveSequence: async () => activeSeqObj,
          getRootItem: async () => rootFolderObj,
          getSequences: async () => seqs,
          getSequence: async (guidArg: unknown) => {
            if (!(guidArg instanceof MockPproGuid)) {
              throw new Error('Illegal Parameter type');
            }
            return seqs.find((s) => s.guid.toString() === guidArg.toString()) || null;
          },
          importSequences: async (_p: string, guidArgs: unknown[]) => {
            if (!Array.isArray(guidArgs) || guidArgs.some((g) => !(g instanceof MockPproGuid))) {
              throw new Error('Illegal Parameter type');
            }
            seqs = [activeSeqObj, importedSeqObj];
            return true;
          },
          deleteSequence: async (seq: any) => {
            if (seq === importedSeqObj) seqs = [activeSeqObj];
          },
          // Mirror Premiere 27's scopeBackendAccess(() => { fn(); }) which discards fn()'s return value
          lockedAccess: (fn: () => void) => {
            fn();
          },
          executeTransaction: async (fn: (c: { addAction: (a: any) => void }) => void) => {
            const acts: any[] = [];
            fn({ addAction: (a: any) => acts.push(a) });
            if (acts.some((a) => a.op === 'clone')) {
              destItems.push(clonedItem);
            }
            return true;
          },
        }),
      },
    };

    vm.runInNewContext(bridgeCode, {
      module: cjsModule,
      exports: cjsModule.exports,
      require: (id: string) => {
        if (id === 'premierepro') return pproStrictMock;
        throw new Error(`Unexpected require: ${id}`);
      },
      setTimeout,
      clearTimeout,
      console,
      Date,
      Math,
      Number,
      String,
      Array,
      Object,
      Set,
      JSON,
      Promise,
    });
    const uxpBridge = cjsModule.exports as {
      cloneAdjustmentSequenceClip: (payload: Record<string, unknown>) => Promise<Record<string, unknown>>;
    };

    const res = await uxpBridge.cloneAdjustmentSequenceClip({
      sequencePrprojPath: 'C:\\Cache\\adjseq.prproj',
      sequenceName: 'AlbertAdjSeq',
      sequenceGuid: importedSeqGuid,
      targetSequenceGuid: activeSeqGuid,
      targetStartTicks: String(targetStartTicks),
      targetVideoTrackIndex: 3,
      targetBinSegments: ['Trays'],
      frameRateTicks: TICKS_PER_FRAME_30,
    });

    expect(res).toEqual({
      ok: true,
      trackIndex: 3,
      startTicks: String(targetStartTicks),
      endTicks: String(11 * TICKS_PER_SEC),
      isAdjustmentLayer: true,
    });
    expect(cloneActionArgs).toEqual([
      {
        src: srcTrackItem,
        timeOffsetTicks: String(targetStartTicks - srcStartTicks),
        vOffset: 2,
        aOffset: 0,
        isVideo: true,
        isInsert: false,
      },
    ]);

    // Also verify executeTransaction returning false is detected even through Premiere's void lockedAccess wrapper
    pproStrictMock.Project.getActiveProject = async () => ({
      getActiveSequence: async () => activeSeqObj,
      getRootItem: async () => rootFolderObj,
      getSequences: async () => seqs,
      importSequences: async (_p: string, guidArgs: unknown[]) => {
        if (!Array.isArray(guidArgs) || guidArgs.some((g) => !(g instanceof MockPproGuid))) {
          throw new Error('Illegal Parameter type');
        }
        seqs = [activeSeqObj, importedSeqObj];
        return true;
      },
      deleteSequence: async () => {
        seqs = [activeSeqObj];
      },
      lockedAccess: (fn: () => void) => {
        fn();
      },
      executeTransaction: async () => false,
    });

    const failTx = await uxpBridge.cloneAdjustmentSequenceClip({
      sequencePrprojPath: 'C:\\Cache\\adjseq.prproj',
      sequenceName: 'AlbertAdjSeq',
      sequenceGuid: importedSeqGuid,
      targetSequenceGuid: activeSeqGuid,
      targetStartTicks: String(targetStartTicks),
      targetVideoTrackIndex: 3,
      targetBinSegments: ['Trays'],
      frameRateTicks: TICKS_PER_FRAME_30,
    });
    expect(failTx.ok).toBe(false);
    expect(failTx.code).toBe('CLONE_TX_FAILED');
  });

  it('Round 12 (v38): defers pending adjustment MOGRTs when allowPendingAdjustmentLayer=true, isolates selection, and verifies/cleans up after ControlSurface command', () => {
    let shapeSelected = false;
    let mapSelected = false;
    let mapIsAdj = false;
    let mapRemoved = false;
    let lastSetSelection: any[] = [];

    const capsuleParam = makeProp(50);
    const scaleProp = Object.assign(makeProp(100), { displayName: 'Scale' });

    const shapeClip: any = {
      name: 'Simple Shapes 1 (4004ab0a)',
      nodeId: 'node-shape-1',
      start: makeMockTime(5),
      end: makeMockTime(5.5),
      inPoint: makeMockTime(0),
      outPoint: makeMockTime(0.5),
      isAdjustmentLayer: () => false,
      setSelected: vi.fn((val: boolean) => {
        shapeSelected = Boolean(val);
      }),
      components: withNumItems([]),
    };

    const mapClip: any = {
      name: 'Map - Random Rotating Stripes (ae64f693)',
      nodeId: 'node-map-1',
      start: makeMockTime(5),
      end: makeMockTime(5.5),
      inPoint: makeMockTime(0),
      outPoint: makeMockTime(0.5),
      isAdjustmentLayer: () => mapIsAdj,
      setSelected: vi.fn((val: boolean) => {
        mapSelected = Boolean(val);
      }),
      remove: vi.fn(() => {
        mapRemoved = true;
      }),
      components: withNumItems([
        {
          matchName: 'AE.ADBE Capsule',
          displayName: 'Graphic Parameters',
          properties: withNumItems([Object.assign(capsuleParam, { displayName: 'Rotation Seed' })]),
        },
        {
          matchName: 'AE.ADBE Geometry2',
          displayName: 'Transform',
          properties: withNumItems([scaleProp]),
        },
      ]),
    };

    const vTrackClips: Array<any[] & { numItems: number }> = [
      withNumItems<any>([]),
      withNumItems<any>([]),
      withNumItems<any>([]),
    ];
    const seq: any = {
      name: 'Main 4K',
      frameSizeHorizontal: 3840,
      frameSizeVertical: 2160,
      timebase: '8475667200',
      videoTracks: withNumTracks(vTrackClips.map((clips) => ({ clips }))),
      audioTracks: withNumTracks([]),
      getPlayerPosition: () => makeMockTime(5),
      setSelection: vi.fn((clips: any[]) => {
        lastSetSelection = clips;
      }),
      importMGT: vi.fn((_mgtPath: string, _startTicks: string, trackIdx: number) => {
        const clip = trackIdx === 0 ? shapeClip : mapClip;
        vTrackClips[trackIdx].push(clip);
        return clip;
      }),
    };

    installMockGlobals({
      app: { project: { rootItem: { children: withNumItems([]) }, activeSequence: seq } },
      qe: { project: { getActiveSequence: () => null } },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      File: function (this: { exists: boolean }, _p: string) {
        this.exists = true;
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    const trayPayload = {
        id: 'tray-r12',
        name: 'Simple Shapes 1',
        clips: [
          {
            id: 'c-shape',
            clipName: 'Simple Shapes 1 (4004ab0a)',
            kind: 'mogrt',
            isAudio: false,
            videoTrackOffset: 0,
            startOffsetTicks: '0',
            durationTicks: String(Math.round(TICKS_PER_SEC * 0.5)),
            mogrtPath: 'C:\\Cache\\simple.mogrt',
            effects: [],
          },
          {
            id: 'c-map',
            clipName: 'Map - Random Rotating Stripes (ae64f693)',
            kind: 'mogrt',
            isAudio: false,
            isAdjustmentLayer: true,
            videoTrackOffset: 1,
            startOffsetTicks: '0',
            durationTicks: String(Math.round(TICKS_PER_SEC * 0.5)),
            mogrtPath: 'C:\\Cache\\map.aegraphic',
            effects: [
              {
                matchName: 'AE.ADBE Capsule',
                displayName: 'Graphic Parameters',
                properties: [{ displayName: 'Rotation Seed', value: 77 }],
              },
              {
                matchName: 'AE.ADBE Geometry2',
                displayName: 'Transform',
                properties: [{ displayName: 'Scale', value: 145 }],
              },
            ],
          },
        ],
      };

      const insertRes = insertTraySelectionAction({
        tray: trayPayload,
        packagedMogrtPathsByKey: { 'c-map': 'C:\\Cache\\map-packaged.mogrt' },
        allowPendingAdjustmentLayer: true,
      }) as any;

      expect(insertRes.ok).toBe(true);
      expect(insertRes.insertedCount).toBe(2);
      expect(insertRes.skippedClips).toEqual([]);
      expect(capsuleParam.getValue()).toBe(77);
      expect(scaleProp.getValue()).toBe(145);
      expect(insertRes.pendingAdjustmentClips).toEqual([
        {
          clipId: 'c-map',
          clipName: 'Map - Random Rotating Stripes (ae64f693)',
          trackIndex: 1,
          startTicks: String(5 * TICKS_PER_SEC),
          endTicks: String(Math.round(5.5 * TICKS_PER_SEC)),
          nodeId: 'node-map-1',
        },
      ]);
      expect(insertRes.placedClipLocators).toHaveLength(2);

      // Step 2: isolate selection strictly on Map clip (shape deselected!)
      const selRes = selectTrayAdjustmentTargetAction({
        trackType: 'video',
        trackIndex: 1,
        startTicks: String(5 * TICKS_PER_SEC),
        nodeId: 'node-map-1',
      }) as any;
      expect(selRes).toMatchObject({ ok: true, found: true, alreadyAdjustment: false });
      expect(shapeSelected).toBe(false);
      expect(mapSelected).toBe(true);
      expect(lastSetSelection).toEqual([mapClip]);

      // Simulate Premiere ControlSurface flipping AdjustmentLayer = true
      mapIsAdj = true;

      // Calling select again sees alreadyAdjustment: true and avoids toggling OFF
      const selAgain = selectTrayAdjustmentTargetAction({
        trackType: 'video',
        trackIndex: 1,
        startTicks: String(5 * TICKS_PER_SEC),
        nodeId: 'node-map-1',
      }) as any;
      expect(selAgain).toMatchObject({ ok: true, found: true, alreadyAdjustment: true });

      const finOk = finalizeTrayAdjustmentTargetAction({
        trackType: 'video',
        trackIndex: 1,
        startTicks: String(5 * TICKS_PER_SEC),
        nodeId: 'node-map-1',
        commandOk: true,
        restoreClipLocators: insertRes.placedClipLocators,
      }) as any;
      expect(finOk).toMatchObject({ ok: true, converted: true, removed: false, statusAfter: true });
      expect(shapeSelected).toBe(true);
      expect(mapSelected).toBe(true);
      expect(lastSetSelection).toEqual([shapeClip, mapClip]);

      // Step 3: if conversion still shows isAdjustmentLayer === false, removes opaque clip cleanly
      mapIsAdj = false;
      const finFail = finalizeTrayAdjustmentTargetAction({
        trackType: 'video',
        trackIndex: 1,
        startTicks: String(5 * TICKS_PER_SEC),
        nodeId: 'node-map-1',
        commandOk: false,
        commandError: 'SPErr=-1',
        removeOnFailure: true,
      }) as any;
    expect(finFail).toMatchObject({ ok: false, converted: false, removed: true, statusAfter: false });
    expect(mapRemoved).toBe(true);
  });

  it('imports 4K solid placed under project.rootItem (candSeen=0 in targetBin), reuses pre-existing Solido Color Matte (1129270354) in Albert/Itens, and normalizes text-mogrt File.fsName', () => {
    // 1. Premiere drops imported solid-3840x2160-29.97-000000-n40ca66a2.prproj under project.rootItem instead of targetBin
    const rootChildren: any[] = [];
    const itensChildren: any[] = [];
    const itensBin = {
      nodeId: 'bin-itens-root-drop',
      name: 'Itens',
      type: 2,
      children: withNumItems<any>(itensChildren),
    };
    const albertBin = {
      nodeId: 'bin-albert-root-drop',
      name: 'Albert',
      type: 2,
      children: withNumItems<any>([itensBin]),
    };
    rootChildren.push(albertBin);
    const rootItem = {
      nodeId: 'root-drop-test',
      name: 'Root',
      type: 2,
      children: withNumItems<any>(rootChildren),
    };

    const placedItems: any[] = [];
    const movedBins: any[] = [];
    const importCalls: string[][] = [];
    const v0Clips: any[] = [];
    const makeVideoTrack = (clipsArr: any[]) => ({
      clips: withNumItems<any>(clipsArr),
      overwriteClip: (item: any) => {
        placedItems.push(item);
        const cl = {
          nodeId: `solid-clip-${placedItems.length}`,
          name: item.name,
          start: makeMockTime(0),
          end: makeMockTime(5),
          components: withNumItems<any>([]),
        };
        clipsArr.push(cl);
        return cl;
      },
    });
    const seq: any = {
      sequenceID: 'seq-solid-4k',
      getPlayerPosition: () => makeMockTime(0),
      getSelection: () => [],
      setSelection: () => {},
      getSettings: () => ({ videoFrameWidth: 3840, videoFrameHeight: 2160 }),
      videoTracks: withNumTracks<any>([makeVideoTrack(v0Clips)]),
      audioTracks: withNumTracks<any>([]),
      importMGT: (p: string) => {
        if (!p.includes('\\')) return null;
        return {
          nodeId: 'mgt-fsname-ok',
          name: 'Basic Title',
          start: makeMockTime(0),
          end: makeMockTime(5),
          components: withNumItems<any>([]),
        };
      },
    };

    const existingFiles = new Set([
      'C:\\Cache\\solid-3840x2160-29.97-000000-n40ca66a2.prproj',
      'C:\\Cache\\solid-3840x2160-29.97-ff0000-n99aa11bb.prproj',
      'C:\\Program Files\\Adobe\\Adobe Premiere Pro 2026\\Essential Graphics\\Basic Title.mogrt',
    ]);

    installMockGlobals({
      app: {
        enableQE: () => {},
        project: {
          rootItem,
          activeSequence: seq,
          importFiles: (paths: string[]) => {
            importCalls.push(paths);
            const item = {
              nodeId: 'root-dropped-solid',
              name: 'Sólido',
              type: 1,
              getMediaPath: () => '1129270354',
              getProjectMetadata: () =>
                '<Column.Intrinsic.VideoInfo>3840 x 2160 (1.0)</Column.Intrinsic.VideoInfo>',
              moveBin: (dest: any) => {
                movedBins.push(dest);
                const idx = rootChildren.indexOf(item);
                if (idx >= 0) rootChildren.splice(idx, 1);
                dest.children.push(item);
              },
            };
            // Deliberately drop under rootItem instead of targetBin!
            rootChildren.push(item);
            return true;
          },
        },
      },
      qe: {
        project: {
          getActiveSequence: () => ({
            addTracks: (v: number) => {
              for (let i = 0; i < v; i++) {
                seq.videoTracks.push(makeVideoTrack([]));
              }
            },
            removeAudioTrack: () => {},
          }),
        },
      },
      File: function (p: string) {
        const winPath = p.replace(/\//g, '\\');
        return {
          fsName: winPath,
          get exists() {
            return existingFiles.has(winPath);
          },
        };
      },
      Time: function () {
        return { ticks: '0', seconds: 0 };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    });

    const solidRootRes = executeValetToolAction({
      toolId: 'solid',
      syntheticPrprojPath: 'C:\\Cache\\solid-3840x2160-29.97-000000-n40ca66a2.prproj',
      itemName: 'Sólido',
      width: 3840,
      height: 2160,
      colorHex: '#000000',
    });
    expect(solidRootRes.ok).toBe(true);
    expect(importCalls).toHaveLength(1);
    expect(movedBins).toEqual([itensBin]);
    expect(placedItems[0].nodeId).toBe('root-dropped-solid');

    // 2. Pre-existing untracked 1080p 'Sólido' is skipped by dimension check while matching 4K 'Sólido' ('1129270354') in Albert/Itens is reused without importFiles!
    itensChildren.length = 0;
    const preExisting1080pSolid = {
      nodeId: 'pre-existing-1080p-solido',
      name: 'Sólido',
      type: 1,
      getMediaPath: () => '1129270354',
      getProjectMetadata: () =>
        '<Column.Intrinsic.VideoInfo>1920 x 1080 (1.0)</Column.Intrinsic.VideoInfo>',
    };
    const preExisting4kSolid = {
      nodeId: 'pre-existing-4k-solido',
      name: 'Sólido',
      type: 1,
      getMediaPath: () => '1129270354',
      getProjectMetadata: () =>
        '<Column.Intrinsic.VideoInfo>3840 x 2160 (1.0)</Column.Intrinsic.VideoInfo>',
    };
    itensChildren.push(preExisting1080pSolid, preExisting4kSolid);

    const solidReuseRes = executeValetToolAction({
      toolId: 'solid',
      syntheticPrprojPath: 'C:\\Cache\\solid-3840x2160-29.97-ff0000-n99aa11bb.prproj',
      itemName: 'Solid',
      width: 3840,
      height: 2160,
      colorHex: '#FF0000',
    });
    expect(solidReuseRes.ok).toBe(true);
    expect(importCalls).toHaveLength(1);
    expect(placedItems[1]).toBe(preExisting4kSolid);

    // 3. text-mogrt normalizes forward-slash path via File.fsName and rejects missing file with FILE_NOT_FOUND
    const mgtForwardRes = executeValetToolAction({
      toolId: 'text-mogrt',
      mogrtPath: 'C:/Program Files/Adobe/Adobe Premiere Pro 2026/Essential Graphics/Basic Title.mogrt',
    });
    expect(mgtForwardRes).toMatchObject({
      ok: true,
      toolId: 'text-mogrt',
      data: { clipNodeId: 'mgt-fsname-ok' },
    });

    const mgtMissingRes = executeValetToolAction({
      toolId: 'text-mogrt',
      mogrtPath: 'C:/Does/Not/Exist.mogrt',
    });
    expect(mgtMissingRes).toMatchObject({
      ok: false,
      toolId: 'text-mogrt',
      code: 'FILE_NOT_FOUND',
    });
  });

  it('captureSequenceFramePreviewAction exports current playhead frame and supports frame stepping safely', () => {
    expect(captureSequenceFramePreviewAction({ outputPath: '' })).toMatchObject({
      ok: false,
      errorCode: 'MISSING_OUTPUT_PATH',
    });

    installMockGlobals({
      app: { project: { activeSequence: null } },
      qe: undefined,
    });
    expect(captureSequenceFramePreviewAction({ outputPath: 'C:/tmp/frame.png' })).toMatchObject({
      ok: false,
      errorCode: 'NO_SEQUENCE',
    });

    let curPosTicks = Math.round(10 * TICKS_PER_SEC);
    const setPlayerPosition = vi.fn((ticksStr: string) => {
      curPosTicks = Number(ticksStr);
    });
    const exportFramePNG = vi.fn(() => true);

    installMockGlobals({
      app: {
        enableQE: vi.fn(),
        project: {
          activeSequence: {
            frameSizeHorizontal: 1920,
            frameSizeVertical: 1080,
            timebase: String(TICKS_PER_FRAME_30),
            getPlayerPosition: () => ({
              ticks: String(curPosTicks),
              seconds: curPosTicks / TICKS_PER_SEC,
            }),
            setPlayerPosition,
            getSettings: () => ({
              videoFrameRate: { ticks: String(TICKS_PER_FRAME_30) },
              videoFrameWidth: 1920,
              videoFrameHeight: 1080,
            }),
          },
        },
      },
      qe: {
        project: {
          getActiveSequence: () => ({
            CTI: { timecode: '00:00:10:00' },
            exportFramePNG,
          }),
        },
      },
    });

    const curRes = captureSequenceFramePreviewAction({
      outputPath: 'C:/tmp/albert-pick.png',
    });
    expect(curRes).toMatchObject({
      ok: true,
      outputPath: 'C:/tmp/albert-pick.png',
      width: 1920,
      height: 1080,
      timecode: '00:00:10:00',
    });
    expect(setPlayerPosition).not.toHaveBeenCalled();
    expect(exportFramePNG).toHaveBeenCalledWith('00:00:10:00', 'C:/tmp/albert-pick');

    const stepRes = captureSequenceFramePreviewAction({
      outputPath: 'C:/tmp/albert-pick-next.png',
      stepFrames: 5,
    });
    expect(setPlayerPosition).toHaveBeenCalledWith(String(curPosTicks - 5 * TICKS_PER_FRAME_30 + 5 * TICKS_PER_FRAME_30));
    expect(stepRes).toMatchObject({
      ok: true,
      outputPath: 'C:/tmp/albert-pick-next.png',
      width: 1920,
      height: 1080,
      timecode: '00:00:10:05',
    });
    expect(exportFramePNG).toHaveBeenLastCalledWith('00:00:10:05', 'C:/tmp/albert-pick-next');
  });

  it('exportFramesAcrossRangeAction exports evenly spaced frames without moving the playhead', () => {
    const setPlayerPosition = vi.fn();
    const exportFramePNG = vi.fn(() => true);
    installMockGlobals({
      app: {
        enableQE: vi.fn(),
        project: {
          activeSequence: {
            frameSizeHorizontal: 1920,
            frameSizeVertical: 1080,
            timebase: String(TICKS_PER_FRAME_30),
            getPlayerPosition: () => ({ ticks: '0', seconds: 0 }),
            setPlayerPosition,
            getSettings: () => ({
              videoFrameRate: { ticks: String(TICKS_PER_FRAME_30) },
              videoFrameWidth: 1920,
              videoFrameHeight: 1080,
            }),
          },
        },
      },
      qe: { project: { getActiveSequence: () => ({ exportFramePNG }) } },
    });

    const res = exportFramesAcrossRangeAction({
      dir: 'C:\\tmp\\prev\\',
      prefix: 'f',
      count: 4,
      startTicks: 10 * TICKS_PER_SEC,
      endTicks: 12 * TICKS_PER_SEC,
    }) as { ok: boolean; frames: string[] };
    expect(res.ok).toBe(true);
    expect(res.frames).toEqual([
      'C:/tmp/prev/f00.png',
      'C:/tmp/prev/f01.png',
      'C:/tmp/prev/f02.png',
      'C:/tmp/prev/f03.png',
    ]);
    expect(exportFramePNG).toHaveBeenCalledTimes(4);
    // the middle of each quarter of [10 s, 12 s] (10.25, 10.75, 11.25, 11.75 s), rounded to the nearest frame at 30 fps
    expect(exportFramePNG.mock.calls.map((c) => (c as unknown[])[0])).toEqual([
      '00:00:10:08',
      '00:00:10:23',
      '00:00:11:08',
      '00:00:11:23',
    ]);
    expect(setPlayerPosition).not.toHaveBeenCalled();

    expect(exportFramesAcrossRangeAction({ dir: '', startTicks: 0, endTicks: 10 })).toMatchObject({
      ok: false,
      errorCode: 'INVALID_RANGE',
    });
    expect(exportFramesAcrossRangeAction({ dir: 'C:/x', startTicks: 10, endTicks: 10 })).toMatchObject({
      ok: false,
      errorCode: 'INVALID_RANGE',
    });
  });
});
