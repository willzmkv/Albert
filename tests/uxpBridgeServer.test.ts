import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ensureUxpBridgeServer,
  getUxpBridgeDir,
  isUxpBridgeConnected,
  sendUxpBridgeCommand,
  stopUxpBridgeServer,
} from '../src/node/uxpBridgeServer';

describe('uxpBridgeServer', () => {
  let tmpDir: string;
  let prevLocalAppData: string | undefined;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-uxp-bridge-'));
    prevLocalAppData = process.env.LOCALAPPDATA;
  });

  afterEach(async () => {
    await stopUxpBridgeServer();
    process.env.LOCALAPPDATA = prevLocalAppData;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('resolves bridge dir and fast-fails with UXP_OFFLINE when heartbeat is absent or stale', async () => {
    process.env.LOCALAPPDATA = tmpDir;
    expect(getUxpBridgeDir()).toBe(path.resolve(path.join(tmpDir, 'Albert', 'uxp-bridge')));

    const bridgeDir = path.join(tmpDir, 'custom-bridge');
    expect(getUxpBridgeDir(bridgeDir)).toBe(path.resolve(bridgeDir));
    expect(isUxpBridgeConnected({ bridgeDir })).toBe(false);

    const offlineRes = await sendUxpBridgeCommand(
      {
        id: 'cmd-offline',
        type: 'ping',
        payload: {},
      },
      { bridgeDir, timeoutMs: 2000 },
    );
    expect(offlineRes).toMatchObject({
      id: 'cmd-offline',
      ok: false,
      code: 'UXP_OFFLINE',
    });

    // Stale heartbeat (> maxAgeMs) is also offline
    fs.mkdirSync(bridgeDir, { recursive: true });
    fs.writeFileSync(
      path.join(bridgeDir, 'heartbeat.json'),
      JSON.stringify({
        connected: true,
        updatedAt: new Date(Date.now() - 60_000).toISOString(),
      }),
      'utf8',
    );
    expect(isUxpBridgeConnected({ bridgeDir, maxAgeMs: 15_000 })).toBe(false);
  });

  it('enforces x-albert-token auth, handles heartbeat, long-poll GET /poll, and POST /result', async () => {
    const bridgeDir = path.join(tmpDir, 'http-bridge');
    const endpoint = await ensureUxpBridgeServer({ bridgeDir });
    expect(endpoint.port).toBeGreaterThan(0);
    expect(endpoint.url).toBe(`http://127.0.0.1:${endpoint.port}`);
    expect(endpoint.token.length).toBeGreaterThanOrEqual(32);

    // Calling again on same dir reuses the server cleanly
    const endpointAgain = await ensureUxpBridgeServer({ bridgeDir });
    expect(endpointAgain.port).toBe(endpoint.port);
    expect(endpointAgain.token).toBe(endpoint.token);

    const onDisk = JSON.parse(fs.readFileSync(path.join(bridgeDir, 'endpoint.json'), 'utf8'));
    expect(onDisk.port).toBe(endpoint.port);

    // Unauthenticated / wrong-token request rejected with 401
    const unauthRes = await fetch(`${endpoint.url}/poll?timeoutMs=0`);
    expect(unauthRes.status).toBe(401);
    const wrongTokRes = await fetch(`${endpoint.url}/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-albert-token': 'wrong-token' },
      body: JSON.stringify({ pluginId: 'com.albert.bridge' }),
    });
    expect(wrongTokRes.status).toBe(401);

    // Valid heartbeat updates heartbeat.json & isUxpBridgeConnected()
    const hbRes = await fetch(`${endpoint.url}/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-albert-token': endpoint.token },
      body: JSON.stringify({ pluginId: 'com.albert.bridge', hostVersion: '27.0.0' }),
    });
    expect(hbRes.status).toBe(200);
    expect(isUxpBridgeConnected({ bridgeDir })).toBe(true);

    // Start long-poll BEFORE sending command to exercise waiter wake-up
    const pollPromise = fetch(`${endpoint.url}/poll?timeoutMs=5000`, {
      headers: { 'x-albert-token': endpoint.token },
    }).then((r) => r.json() as Promise<{ ok: boolean; command: { id: string; type: string; payload: Record<string, unknown> } | null }>);

    await new Promise((r) => setTimeout(r, 30));

    const cmdPromise = sendUxpBridgeCommand(
      {
        id: 'cmd-http-1',
        type: 'cloneAdjustmentSequenceClip',
        payload: {
          sequencePrprojPath: 'C:\\cache\\adjseq.prproj',
          sequenceName: 'AlbertAdjSeq Test',
          sequenceGuid: '11111111-2222-4333-8444-555555555555',
          targetSequenceGuid: 'seq-guid-1',
          targetStartTicks: '254016000000',
          targetVideoTrackIndex: 1,
          targetBinSegments: ['Trays'],
        },
      },
      { bridgeDir, timeoutMs: 5000 },
    );

    const pollData = await pollPromise;
    expect(pollData.ok).toBe(true);
    expect(pollData.command).toMatchObject({
      id: 'cmd-http-1',
      type: 'cloneAdjustmentSequenceClip',
      payload: {
        sequenceName: 'AlbertAdjSeq Test',
        sequenceGuid: '11111111-2222-4333-8444-555555555555',
        targetSequenceGuid: 'seq-guid-1',
        targetVideoTrackIndex: 1,
      },
    });

    // POST /result settles sendUxpBridgeCommand immediately
    const postRes = await fetch(`${endpoint.url}/result`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-albert-token': endpoint.token },
      body: JSON.stringify({
        id: 'cmd-http-1',
        ok: true,
        trackIndex: 1,
        startTicks: '254016000000',
        endTicks: '381151008000',
        isAdjustmentLayer: true,
      }),
    });
    expect(postRes.status).toBe(200);

    const cmdResult = await cmdPromise;
    expect(cmdResult).toEqual({
      id: 'cmd-http-1',
      ok: true,
      trackIndex: 1,
      startTicks: '254016000000',
      endTicks: '381151008000',
      isAdjustmentLayer: true,
    });
    expect(fs.readdirSync(path.join(bridgeDir, 'queue'))).toEqual([]);
  });

  it('supports atomic file-queue fallback and cleans up files on response and timeout', async () => {
    const bridgeDir = path.join(tmpDir, 'file-queue-bridge');
    fs.mkdirSync(path.join(bridgeDir, 'queue'), { recursive: true });
    fs.writeFileSync(
      path.join(bridgeDir, 'heartbeat.json'),
      JSON.stringify({ connected: true, updatedAt: new Date().toISOString() }),
      'utf8',
    );

    const cmdPromise = sendUxpBridgeCommand(
      {
        id: 'cmd-file-1',
        type: 'ping',
        payload: { hello: 'uxp' },
      },
      { bridgeDir, timeoutMs: 3000 },
    );

    const reqFile = path.join(bridgeDir, 'queue', 'req-cmd-file-1.json');
    const deadline = Date.now() + 1500;
    while (!fs.existsSync(reqFile) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 15));
    }
    expect(fs.existsSync(reqFile)).toBe(true);
    const reqJson = JSON.parse(fs.readFileSync(reqFile, 'utf8'));
    expect(reqJson).toMatchObject({ id: 'cmd-file-1', type: 'ping', payload: { hello: 'uxp' } });

    fs.writeFileSync(
      path.join(bridgeDir, 'queue', 'res-cmd-file-1.json'),
      JSON.stringify({ id: 'cmd-file-1', ok: true, clipName: 'Map', isAdjustmentLayer: true }),
      'utf8',
    );

    const fileResult = await cmdPromise;
    expect(fileResult).toEqual({
      id: 'cmd-file-1',
      ok: true,
      clipName: 'Map',
      isAdjustmentLayer: true,
    });
    expect(fs.readdirSync(path.join(bridgeDir, 'queue'))).toEqual([]);

    // Timeout cleans up req file cleanly
    const timeoutRes = await sendUxpBridgeCommand(
      {
        id: 'cmd-timeout-1',
        type: 'ping',
        payload: {},
      },
      { bridgeDir, timeoutMs: 80 },
    );
    expect(timeoutRes).toMatchObject({
      id: 'cmd-timeout-1',
      ok: false,
      code: 'UXP_TIMEOUT',
    });
    expect(fs.readdirSync(path.join(bridgeDir, 'queue'))).toEqual([]);
  });

  it('clones adjustment trackItem via uxp-bridge/index.js dispatchCommand and cleans temp artifacts', async () => {
    const vm = await import('node:vm');
    const actions: string[] = [];
    const deletedSeqs: string[] = [];
    const movedItems: unknown[] = [];
    const removedBins: unknown[] = [];
    let importedCount = 0;
    const importSequenceCalls: Array<[string, string[]]> = [];
    let importFilesCount = 0;

    const traysBin = {
      name: 'Trays',
      getItems: async () => [],
    };
    const aeMediaProjItem = {
      name: 'Map - Random Rotating Stripes',
      isSequence: async () => false,
    };
    const seqProjItem = {
      name: '_AlbertUxpAdj_1234',
      isSequence: async () => true,
    };
    const tempItems: unknown[] = [aeMediaProjItem, seqProjItem];
    const tempBin = {
      name: '_AlbertUxpTmp_1',
      getItems: async () => tempItems.slice(),
      createMoveItemAction: (item: unknown, dest: unknown) => {
        movedItems.push({ item, dest });
        return { kind: 'move' };
      },
    };
    const rootFolder = {
      name: 'Root',
      getItems: async () => [traysBin],
      createBin: async (name: string) => (name === 'Trays' ? traysBin : tempBin),
      createRemoveItemAction: (bin: unknown) => {
        removedBins.push(bin);
        return { kind: 'removeBin' };
      },
    };
    const clonedTrackItems: unknown[] = [];
    const srcTrackItem = {
      isAdjustmentLayer: async () => true,
      getStartTime: async () => ({ ticks: '0' }),
      getEndTime: async () => ({ ticks: '67805337600' }),
    };
    const importedSeq = {
      guid: { toString: () => 'imported-seq-guid' },
      name: '_AlbertUxpAdj_1234',
      getVideoTrack: async () => ({
        getTrackItems: async () => [srcTrackItem],
      }),
    };
    const activeSeq = {
      guid: { toString: () => 'active-seq-guid' },
      name: 'Sequence 01',
      getVideoTrackCount: async () => 4,
      getVideoTrack: async () => ({
        getTrackItems: async () => clonedTrackItems,
      }),
    };
    const fakeSeqs: unknown[] = [activeSeq];
    const project = {
      getActiveSequence: async () => activeSeq,
      getSequences: async () => fakeSeqs.slice(),
      getRootItem: async () => rootFolder,
      importSequences: async (seqPrprojPath: string, seqGuids: string[]) => {
        importSequenceCalls.push([seqPrprojPath, seqGuids]);
        importedCount += 1;
        fakeSeqs.push(importedSeq);
        return true;
      },
      importFiles: async () => {
        importFilesCount += 1;
        importedCount += 1;
        fakeSeqs.push(importedSeq);
        return [aeMediaProjItem, seqProjItem];
      },
      deleteSequence: async (seq: { guid: { toString: () => string } }) => {
        deletedSeqs.push(seq.guid.toString());
        const idx = fakeSeqs.indexOf(seq);
        if (idx >= 0) fakeSeqs.splice(idx, 1);
        const pIdx = tempItems.indexOf(seqProjItem);
        if (pIdx >= 0) tempItems.splice(pIdx, 1);
      },
      lockedAccess: (fn: () => void) => fn(),
      executeTransaction: (cb: (c: { addAction: (a: { kind: string }) => void }) => void) => {
        cb({
          addAction: (act: { kind: string }) => {
            actions.push(act.kind);
            if (act.kind === 'move' && movedItems.length > 0) {
              const last = movedItems[movedItems.length - 1] as { item: unknown };
              const idx = tempItems.indexOf(last.item);
              if (idx >= 0) tempItems.splice(idx, 1);
            }
          },
        });
        return true;
      },
    };
    const fakePpro = {
      Constants: { TrackItemType: { CLIP: 1 } },
      FolderItem: {
        cast: (x: unknown) =>
          x && typeof (x as { getItems?: unknown }).getItems === 'function' ? x : null,
      },
      ClipProjectItem: { cast: (x: unknown) => x },
      TickTime: { createWithTicks: (t: string) => ({ ticks: t }) },
      SequenceEditor: {
        getEditor: () => ({
          createCloneTrackItemAction: (
            _item: unknown,
            offset: { ticks: string },
            vIdx: number,
          ) => {
            clonedTrackItems.push({
              isAdjustmentLayer: async () => true,
              getStartTime: async () => ({ ticks: offset.ticks }),
              getEndTime: async () => ({ ticks: String(Number(offset.ticks) + 67805337600) }),
              trackIndex: vIdx,
            });
            return { kind: 'cloneTrackItem' };
          },
        }),
      },
      Project: { getActiveProject: async () => project },
    };

    const mod = { exports: {} as Record<string, unknown> };
    const bridgeCode = fs.readFileSync(path.resolve(process.cwd(), 'uxp-bridge', 'index.js'), 'utf8');
    vm.runInNewContext(bridgeCode, {
      module: mod,
      exports: mod.exports,
      require: (id: string) => {
        if (id === 'premierepro') return fakePpro;
        if (id === 'uxp') return { storage: { localFileSystem: null } };
        throw new Error(`Unexpected UXP require: ${id}`);
      },
      Set,
      Map,
      Date,
      Math,
      Number,
      String,
      Array,
      Object,
      Boolean,
      JSON,
      Promise,
      RegExp,
      setTimeout,
      clearTimeout,
    });

    const bridgePlugin = mod.exports as {
      dispatchCommand: (cmd: string, payload: Record<string, unknown>) => Promise<Record<string, unknown>>;
    };
    const res = await bridgePlugin.dispatchCommand('cloneAdjustmentSequenceClip', {
      sequencePrprojPath: 'C:\\cache\\adjseq.prproj',
      sequenceName: '_AlbertUxpAdj_1234',
      sequenceGuid: 'imported-seq-guid',
      targetSequenceGuid: 'active-seq-guid',
      targetStartTicks: '3525877555200',
      targetVideoTrackIndex: 2,
      targetBinSegments: ['Trays'],
      frameRateTicks: 8475667200,
    });

    expect(importedCount).toBe(1);
    expect(res).toEqual({
      ok: true,
      trackIndex: 2,
      startTicks: '3525877555200',
      endTicks: String(3525877555200 + 67805337600),
      isAdjustmentLayer: true,
    });
    expect(deletedSeqs).toEqual(['imported-seq-guid']);
    if (importSequenceCalls.length > 0) {
      expect(importSequenceCalls).toEqual([['C:\\cache\\adjseq.prproj', ['imported-seq-guid']]]);
      expect(actions).toContain('cloneTrackItem');
    } else {
      expect(importFilesCount).toBe(1);
      expect(actions).toEqual(['cloneTrackItem', 'move', 'removeBin']);
      expect(movedItems[0]).toEqual({ item: aeMediaProjItem, dest: traysBin });
      expect(removedBins).toEqual([tempBin]);
    }
  });

  it('inspects Hold (4) & Bezier (5) keyframes + PointKeyframe tangents via inspectClipKeyframes and round-trips through normalizeBridgeResult', async () => {
    const vm = await import('node:vm');
    const makeParam = (
      displayName: string,
      entries: Array<{
        ticks: string;
        interp: number;
        temporalFlags?: number;
        inVel?: number;
        outVel?: number;
        inInf?: number;
        outInf?: number;
        spatialInterp?: number;
        spatialFlags?: number;
        inTan?: { x: number; y: number };
        outTan?: { x: number; y: number };
      }>,
    ) => ({
      displayName,
      isTimeVarying: async () => true,
      getKeyframeListAsTickTimes: async () => entries.map((e) => ({ ticks: e.ticks })),
      getKeyframePtr: async (tt: { ticks: string }) => {
        const match = entries.find((e) => e.ticks === tt.ticks);
        if (!match) return null;
        return {
          getTemporalInterpolationMode: async () => match.interp,
          temporalFlags: match.temporalFlags ?? 0,
          getTemporalEaseVelocity: async (dir: number) =>
            dir === 0 ? (match.inVel ?? 0) : (match.outVel ?? 0),
          getTemporalEaseInfluence: async (dir: number) =>
            dir === 0 ? (match.inInf ?? 0.3333) : (match.outInf ?? 0.3333),
          ...(match.spatialInterp !== undefined
            ? {
                spatialInterpolationMode: match.spatialInterp,
                spatialFlags: match.spatialFlags ?? 0,
                getSpatialTangent: async (dir: number) =>
                  dir === 0 ? match.inTan : match.outTan,
              }
            : {}),
        };
      },
    });

    const selectedItem = {
      getMediaType: async () => 'Video',
      getTrackIndex: async () => 3,
      getStartTime: async () => ({ ticks: '3305510208000' }),
      getName: async () => 'Map - Random Rotating Stripes (ae64f693)',
      getComponentChain: async () => {
        const comps = [
          {
            getMatchName: async () => 'AE.ADBE Geometry2',
            getDisplayName: async () => 'Transform',
            getParamCount: async () => 4,
            getParam: async (idx: number) => {
              if (idx === 1) {
                return makeParam('Position', [
                  {
                    ticks: '8475667200',
                    interp: 4,
                    spatialInterp: 0,
                    inTan: { x: 0, y: 0 },
                    outTan: { x: 0.1, y: 0.2 },
                  },
                ]);
              }
              if (idx === 3) {
                return makeParam('Scale Height', [
                  { ticks: '8475667200', interp: 4 },
                  { ticks: '25427001600', interp: 4 },
                ]);
              }
              return { displayName: 'Static', getKeyframeListAsTickTimes: async () => [] };
            },
          },
        ];
        return {
          getComponentCount: () => comps.length,
          getComponentAtIndex: (i: number) => comps[i],
        };
      },
    };

    const fakePpro = {
      PointKeyframe: {
        queryCast: async (kf: Record<string, unknown>) =>
          kf.spatialInterpolationMode !== undefined ? kf : null,
      },
      Project: {
        getActiveProject: async () => ({
          getActiveSequence: async () => ({
            getSelection: async () => ({ getItems: async () => [selectedItem] }),
          }),
        }),
      },
    };

    const mod = { exports: {} as Record<string, unknown> };
    const bridgeCode = fs.readFileSync(path.resolve(process.cwd(), 'uxp-bridge', 'index.js'), 'utf8');
    vm.runInNewContext(bridgeCode, {
      module: mod,
      exports: mod.exports,
      require: (id: string) => {
        if (id === 'premierepro') return fakePpro;
        if (id === 'uxp') return { storage: { localFileSystem: null } };
        throw new Error(`Unexpected require: ${id}`);
      },
      Set,
      Map,
      Date,
      Math,
      Number,
      String,
      Array,
      Object,
      Boolean,
      JSON,
      Promise,
      RegExp,
      setTimeout,
      clearTimeout,
    });

    const bridgePlugin = mod.exports as {
      dispatchCommand: (cmd: string, payload: Record<string, unknown>) => Promise<Record<string, unknown>>;
    };

    const bridgeDir = path.join(tmpDir, 'inspect-bridge');
    const endpoint = await ensureUxpBridgeServer({ bridgeDir });
    await fetch(`${endpoint.url}/heartbeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-albert-token': endpoint.token },
      body: JSON.stringify({ pluginId: 'com.albert.bridge', hostVersion: '27.0.0' }),
    });

    const inspectPromise = sendUxpBridgeCommand(
      { id: 'cmd-inspect-1', type: 'inspectClipKeyframes', payload: {} },
      { bridgeDir, timeoutMs: 3000 },
    );

    const polled = (await (
      await fetch(`${endpoint.url}/poll?timeoutMs=3000`, {
        headers: { 'x-albert-token': endpoint.token },
      })
    ).json()) as { command: { id: string; type: string; payload: Record<string, unknown> } };
    expect(polled.command.type).toBe('inspectClipKeyframes');

    const pluginResult = await bridgePlugin.dispatchCommand(
      polled.command.type,
      polled.command.payload,
    );
    await fetch(`${endpoint.url}/result`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-albert-token': endpoint.token },
      body: JSON.stringify({ id: polled.command.id, ...pluginResult }),
    });

    const finalRes = await inspectPromise;
    expect(finalRes.ok).toBe(true);
    expect(finalRes.clips).toHaveLength(1);
    expect(finalRes.clips?.[0].trackIndex).toBe(3);
    expect(finalRes.clips?.[0].components[0].matchName).toBe('AE.ADBE Geometry2');
    expect(finalRes.clips?.[0].components[0].params[0].keyframes[0]).toMatchObject({
      ticks: '8475667200',
      interp: 4,
      spatialInterp: 0,
      outTanX: 0.1,
      outTanY: 0.2,
    });
    expect(finalRes.clips?.[0].components[0].params[1].keyframes.map((k) => k.interp)).toEqual([4, 4]);
  });

  it('infers Hold (4) on PointKeyframe lacking getTemporalInterpolationMode and resolves Track 2 selection without getTrackIndex', async () => {
    const vm = await import('node:vm');
    const posParam = {
      displayName: 'Position',
      getKeyframeListAsTickTimes: async () => [
        { ticks: '8475667200' },
        { ticks: '25427001600' },
        { ticks: '50854003200' },
      ],
      getKeyframePtr: async (tt: { ticks: string }) => {
        if (tt.ticks === '8475667200') return { value: { x: 0.5, y: 0.5 } };
        return { value: { x: 0.5078125, y: 0.5 } };
      },
      getValueAtTime: async (tt: { ticks: string }) => {
        const n = Number(tt.ticks);
        return n < 25427001600 ? { x: 0.5, y: 0.5 } : { x: 0.5078125, y: 0.5 };
      },
    };
    const linearParam = {
      displayName: 'Scale',
      getKeyframeListAsTickTimes: async () => [
        { ticks: '0' },
        { ticks: '20000000000' },
      ],
      getKeyframePtr: async (tt: { ticks: string }) => ({
        value: tt.ticks === '0' ? 100 : 120,
      }),
      getValueAtTime: async (tt: { ticks: string }) => {
        const frac = Number(tt.ticks) / 20000000000;
        return 100 + 20 * frac;
      },
    };

    const track2Clip = {
      getMediaType: async () => 'Video',
      getStartTime: async () => ({ ticks: '3305510208000' }),
      getName: async () => 'Map - Random Rotating Stripes (ae64f693)',
      getComponentChain: async () => {
        const comps = [
          {
            getMatchName: async () => 'AE.ADBE Geometry2',
            getDisplayName: async () => 'Transform',
            getParamCount: async () => 2,
            getParam: async (idx: number) => (idx === 0 ? posParam : linearParam),
          },
        ];
        return {
          getComponentCount: async () => comps.length,
          getComponentAtIndex: async (i: number) => comps[i],
        };
      },
    };

    const fakePpro = {
      Constants: { TrackItemType: { CLIP: 1 } },
      TickTime: { createWithTicks: (t: string) => ({ ticks: t }) },
      PointKeyframe: { queryCast: async () => null },
      Project: {
        getActiveProject: async () => ({
          getActiveSequence: async () => ({
            getVideoTrackCount: async () => 3,
            getAudioTrackCount: async () => 0,
            getVideoTrack: async (idx: number) => ({
              getTrackItems: async () => (idx === 2 ? [track2Clip] : []),
            }),
            getSelection: async () => ({ getItems: async () => [track2Clip] }),
          }),
        }),
      },
    };

    const mod = { exports: {} as Record<string, unknown> };
    const bridgeCode = fs.readFileSync(path.resolve(process.cwd(), 'uxp-bridge', 'index.js'), 'utf8');
    vm.runInNewContext(bridgeCode, {
      module: mod,
      exports: mod.exports,
      require: (id: string) => {
        if (id === 'premierepro') return fakePpro;
        if (id === 'uxp') return { storage: { localFileSystem: null } };
        throw new Error(`Unexpected require: ${id}`);
      },
      Set,
      Map,
      Date,
      Math,
      Number,
      String,
      Array,
      Object,
      Boolean,
      JSON,
      Promise,
      RegExp,
      setTimeout,
      clearTimeout,
    });

    const bridgePlugin = mod.exports as {
      dispatchCommand: (cmd: string, payload: Record<string, unknown>) => Promise<{
        ok: boolean;
        clips: Array<{ trackIndex: number; components: Array<{ params: Array<{ displayName: string; keyframes: Array<{ interp: number }> }> }> }>;
      }>;
    };

    const outOfRange = await bridgePlugin.dispatchCommand('inspectClipKeyframes', {
      targets: [{ trackType: 'video', trackIndex: 99 }],
    });
    expect(outOfRange).toEqual({ ok: true, clips: [] });

    const selRes = await bridgePlugin.dispatchCommand('inspectClipKeyframes', {});
    expect(selRes.ok).toBe(true);
    expect(selRes.clips[0].trackIndex).toBe(2);
    expect(selRes.clips[0].components[0].params[0].keyframes.map((k) => k.interp)).toEqual([4, 4, 4]);
    expect(selRes.clips[0].components[0].params[1].keyframes.map((k) => k.interp)).toEqual([0, 0]);
  });
});

describe('normalizeBridgeResult (exportSequenceFrames)', () => {
  it('keeps the exported count and the file list returned by the plugin', async () => {
    const { normalizeBridgeResult } = await import('../src/node/uxpBridgeServer');
    const res = normalizeBridgeResult('id1', {
      ok: true,
      exported: 2,
      files: ['C:/p/f00.png', '', 5, 'C:/p/f01.png'],
      errors: ['ignored'],
    });
    expect(res).toMatchObject({ id: 'id1', ok: true, exported: 2, files: ['C:/p/f00.png', 'C:/p/f01.png'] });
  });

  it('drops a malformed exported count and a non-array file list', async () => {
    const { normalizeBridgeResult } = await import('../src/node/uxpBridgeServer');
    const res = normalizeBridgeResult('id2', { ok: false, exported: -1, files: 'nope' });
    expect(res.exported).toBeUndefined();
    expect(res.files).toBeUndefined();
  });
});

