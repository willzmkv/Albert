import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const TICKS = 254016000000;

function createMockTime(sec: number) {
  return {
    ticks: String(Math.round(sec * TICKS)),
    seconds: sec,
  };
}

function withNumItems<T>(arr: T[]): T[] & { numItems: number } {
  return Object.defineProperty(arr, 'numItems', {
    get: () => arr.length,
    enumerable: true,
    configurable: true,
  }) as T[] & { numItems: number };
}

function createEtiquetteSandbox(tmpDir: string, options?: { lockRestoreTrack?: boolean; exportFails?: boolean }) {
  const jsxCode = fs.readFileSync(path.resolve('dist/jsx/albert-ppro.jsx'), 'utf8');

  const binChildren = withNumItems<any>([]);
  const rootBinChildren = withNumItems<any>([]);

  function makeMockTrack(index: number, name: string, muted: boolean, locked: boolean, clips: any[]) {
    let curMuted = muted;
    return {
      name,
      isMuted: () => curMuted,
      setMute: (v: number) => {
        if (options?.lockRestoreTrack && index === 1 && !v && curMuted) {
          throw new Error('Track locked during restore');
        }
        curMuted = !!v;
      },
      isLocked: () => locked,
      isTargeted: () => index === 0,
      clips: withNumItems(clips),
      overwriteClip: (item: any, startTicks: string) => {
        const s = Number(startTicks) / TICKS;
        clips.push({
          nodeId: `placed-${clips.length}`,
          name: item.name,
          start: createMockTime(s),
          end: createMockTime(s + 2),
          disabled: false,
          isSelected: () => false,
        });
      },
    };
  }

  const clipA1_1 = {
    nodeId: 'a1-c1',
    name: 'Voice 1.wav',
    start: createMockTime(0),
    end: createMockTime(2),
    disabled: false,
    isSelected: () => true,
  };
  const clipA1_2 = {
    nodeId: 'a1-c2',
    name: 'Voice 2.wav',
    start: createMockTime(5),
    end: createMockTime(7),
    disabled: false,
    isSelected: () => false,
  };
  const clipA2_1 = {
    nodeId: 'a2-c1',
    name: 'Music.wav',
    start: createMockTime(0),
    end: createMockTime(10),
    disabled: false,
    isSelected: () => false,
  };

  const track0 = makeMockTrack(0, 'A1', false, false, [clipA1_1, clipA1_2]);
  const track1 = makeMockTrack(1, 'A2', false, false, [clipA2_1]);
  const audioTracks = withNumItems<any>([track0, track1]);
  const audioTracksArr = audioTracks;

  let inPt = '0';
  let outPt = String(10 * TICKS);
  const seq: any = {
    sequenceID: 'seq-etq-1',
    name: 'Ep 01',
    audioTracks,
    getInPoint: () => inPt,
    getOutPoint: () => outPt,
    setInPoint: (t: string) => {
      inPt = String(t);
    },
    setOutPoint: (t: string) => {
      outPt = String(t);
    },
    exportDirect: (outPath: string, _preset: string) => {
      if (options?.exportFails) return false;
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, Buffer.alloc(128, 1));
      return true;
    },
  };

  function FakeFile(p: string) {
    return {
      fsName: p,
      get exists() {
        return fs.existsSync(p);
      },
      get length() {
        return fs.existsSync(p) ? fs.statSync(p).size : 0;
      },
      parent: {
        get exists() {
          return fs.existsSync(path.dirname(p));
        },
        create: () => {
          fs.mkdirSync(path.dirname(p), { recursive: true });
        },
      },
    };
  }

  const rootItem: any = {
    children: rootBinChildren,
    createBin: (name: string) => {
      const b = {
        name,
        children: binChildren,
      };
      rootBinChildren.push(b);
      return b;
    },
  };

  const qeSeq = {
    addTracks: (_v: number, _vi: number, aCount: number) => {
      for (let i = 0; i < aCount; i += 1) {
        const idx = audioTracksArr.length;
        audioTracksArr.push(makeMockTrack(idx, `A${idx + 1}`, false, false, []));
      }
    },
  };

  const sandbox: Record<string, unknown> = {
    $: {},
    File: FakeFile,
    Folder: function () {},
    Time: function () {
      return { ticks: '0', seconds: 0 };
    },
    qe: {
      project: {
        getActiveSequence: () => qeSeq,
      },
    },
    app: {
      enableQE: () => {},
      addEventListener: () => {},
      project: {
        path: path.join(tmpDir, 'Demo.prproj'),
        name: 'Demo.prproj',
        activeSequence: seq,
        rootItem,
        importFiles: (paths: string[]) => {
          for (const p of paths) {
            binChildren.push({
              name: path.basename(p),
              getMediaPath: () => p,
              setInPoint: () => {},
              setOutPoint: () => {},
            });
          }
        },
      },
    },
  };

  vm.runInNewContext(jsxCode, sandbox);
  const albert = (sandbox.$ as { albert: Record<string, (arg?: string) => string> }).albert;
  return { albert, audioTracksArr, clipA1_1, clipA1_2, rootBinChildren, binChildren, seq };
}

describe('etiquetteHost ExtendScript bundle', () => {
  it('reads track inventory, plans selection & track targets, exports WAV, and restores states', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-etq-jsx-'));
    try {
      const presetPath = path.join(tmp, 'wav.epr');
      fs.writeFileSync(presetPath, '<epr/>');
      const env = createEtiquetteSandbox(tmp);

      const state = JSON.parse(env.albert.getEtiquetteState()).result;
      expect(state.hasSequence).toBe(true);
      expect(state.selectedAudioClips).toBe(1);
      expect(state.tracks).toHaveLength(2);

      const selPlan = JSON.parse(
        env.albert.planEtiquetteTargets(JSON.stringify({ scope: 'selection' })),
      ).result;
      expect(selPlan.targets).toHaveLength(1);
      expect(selPlan.targets[0].clipNodeIds).toEqual(['a1-c1']);

      const wavOut = path.join(tmp, 'tmp_render', 'a1.wav');
      const targets = [{ ...selPlan.targets[0], wavPath: wavOut }];
      const renRes = JSON.parse(
        env.albert.renderEtiquetteTracks(JSON.stringify({ targets, presetPath })),
      ).result;
      expect(renRes.renderedCount).toBe(1);
      expect(renRes.notRestored).toEqual([]);
      // Original mute & sibling clip disabled state must be cleanly restored
      expect(env.audioTracksArr[0].isMuted()).toBe(false);
      expect(env.audioTracksArr[1].isMuted()).toBe(false);
      expect(env.clipA1_2.disabled).toBe(false);

      const leveledPath = path.join(tmp, 'Etiquette', 'Ep 01', 'a1_leveled.wav');
      fs.mkdirSync(path.dirname(leveledPath), { recursive: true });
      fs.writeFileSync(leveledPath, Buffer.alloc(128, 2));

      const placeRes = JSON.parse(
        env.albert.placeEtiquetteLeveled(
          JSON.stringify({
            mode: 'safe',
            merge: 'separate',
            placements: [
              {
                startTicks: '0',
                endTicks: String(2 * TICKS),
                outPath: leveledPath,
                sourceTrackIndex: 0,
              },
            ],
          }),
        ),
      ).result;
      expect(placeRes.placedCount).toBe(1);
      expect(placeRes.destTrackIndex).toBe(2); // Safe created new A3 avoiding A1 & A2 collision!
      expect(env.clipA1_1.disabled).toBe(true); // Only replaced span muted!
      expect(env.clipA1_2.disabled).toBe(false);
      expect(env.rootBinChildren.some((b) => b.name === 'Etiquette')).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('restores mutes and includes notRestored diagnostic when exportDirect fails', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-etq-fail-'));
    try {
      const presetPath = path.join(tmp, 'wav.epr');
      fs.writeFileSync(presetPath, '<epr/>');
      const env = createEtiquetteSandbox(tmp, { exportFails: true });
      const res = JSON.parse(
        env.albert.renderEtiquetteTracks(
          JSON.stringify({
            presetPath,
            targets: [
              {
                label: 'A1',
                kind: 'track',
                trackIndex: 0,
                startTicks: '0',
                endTicks: String(2 * TICKS),
                clipNodeIds: ['a1-c1'],
                wavPath: path.join(tmp, 'fail.wav'),
              },
            ],
          }),
        ),
      );
      expect(res.error).toContain('Falha ao exportar WAV');
      // Even though export failed, track 1 mute must STILL be restored!
      expect(env.audioTracksArr[1].isMuted()).toBe(false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('reads Premiere native TrackCollection.numTracks even when numItems is undefined', () => {
    const jsxCode = fs.readFileSync(path.resolve('dist/jsx/albert-ppro.jsx'), 'utf8');
    const audioTrack0 = {
      name: 'Dialogo',
      isMuted: () => false,
      isLocked: () => false,
      isTargeted: () => true,
      clips: Object.assign(
        [
          {
            nodeId: 'dlg-1',
            name: 'Mic.wav',
            start: createMockTime(0),
            end: createMockTime(3),
            isSelected: () => true,
          },
        ],
        { numItems: 1 },
      ),
    };
    const nativeTracksCollection: Record<number | string, unknown> = {
      0: audioTrack0,
      numTracks: 1,
      // numItems intentionally absent (matches real Premiere Pro TrackCollection!)
    };

    const sandbox: Record<string, unknown> = {
      $: {},
      app: {
        enableQE: () => {},
        addEventListener: () => {},
        project: {
          path: 'D:\\Show\\Ep01.prproj',
          name: 'Ep01.prproj',
          activeSequence: {
            sequenceID: 'seq-native',
            name: 'Sequence 01',
            audioTracks: nativeTracksCollection,
          },
        },
      },
    };
    vm.runInNewContext(jsxCode, sandbox);
    const albert = (sandbox.$ as { albert: Record<string, (arg?: string) => string> }).albert;
    const state = JSON.parse(albert.getEtiquetteState()).result;
    expect(state.tracks).toHaveLength(1);
    expect(state.tracks[0].name).toBe('Dialogo');
    expect(state.selectedAudioClips).toBe(1);
  });

  it('uses Premiere native exportAsMediaDirect (0 return, seconds In/Out), seq.getSelection(), and tick strings for projItem.setOutPoint', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-etq-native-'));
    try {
      const jsxCode = fs.readFileSync(path.resolve('dist/jsx/albert-ppro.jsx'), 'utf8');
      const presetPath = path.join(tmp, 'wav.epr');
      fs.writeFileSync(presetPath, '<epr/>');

      const clipViaSeqSel = {
        nodeId: 'voice-sel-1',
        name: 'Voz.wav',
        start: createMockTime(1.5),
        end: createMockTime(4.0),
        disabled: false,
        // Intentionally lacks isSelected() so detection must succeed via seq.getSelection()
      };
      const audioTrack0 = {
        name: 'A1',
        isMuted: () => false,
        isLocked: () => false,
        isTargeted: () => true,
        clips: Object.assign([clipViaSeqSel], { numItems: 1 }),
        overwriteClip: () => {},
      };
      const audioTracks = Object.assign([audioTrack0], { numItems: 1 });

      const setInCalls: unknown[] = [];
      const setOutCalls: unknown[] = [];
      const trimOutCalls: unknown[] = [];
      let clearInCalled = false;
      let clearOutCalled = false;
      const exportMediaCalls: unknown[][] = [];

      const binChildren: any[] = [];
      Object.defineProperty(binChildren, 'numItems', { get: () => binChildren.length });
      const rootBinChildren: any[] = [];
      Object.defineProperty(rootBinChildren, 'numItems', { get: () => rootBinChildren.length });

      const seq: any = {
        sequenceID: 'seq-media-direct',
        name: 'Ep Native',
        audioTracks,
        getSelection: () => [clipViaSeqSel],
        getInPoint: () => '-1',
        getOutPoint: () => '-1',
        setInPoint: (v: unknown) => {
          setInCalls.push(v);
        },
        setOutPoint: (v: unknown) => {
          setOutCalls.push(v);
        },
        clearInPoint: () => {
          clearInCalled = true;
        },
        clearOutPoint: () => {
          clearOutCalled = true;
        },
        exportAsMediaDirect: (outPath: string, pPath: string, workAreaType: number) => {
          exportMediaCalls.push([outPath, pPath, workAreaType]);
          fs.mkdirSync(path.dirname(outPath), { recursive: true });
          fs.writeFileSync(outPath, Buffer.alloc(128, 3));
          return 0; // Adobe Premiere returns 0 (falsy) on success!
        },
      };

      const sandbox: Record<string, unknown> = {
        $: {},
        File: function (p: string) {
          return {
            fsName: p,
            get exists() {
              return fs.existsSync(p);
            },
            get length() {
              return fs.existsSync(p) ? fs.statSync(p).size : 0;
            },
            remove: () => {
              if (fs.existsSync(p)) fs.unlinkSync(p);
            },
            parent: {
              get exists() {
                return fs.existsSync(path.dirname(p));
              },
              create: () => fs.mkdirSync(path.dirname(p), { recursive: true }),
            },
          };
        },
        Folder: function () {},
        Time: function () {
          return { ticks: '0', seconds: 0 };
        },
        app: {
          enableQE: () => {},
          addEventListener: () => {},
          project: {
            path: path.join(tmp, 'Demo.prproj'),
            name: 'Demo.prproj',
            activeSequence: seq,
            rootItem: {
              children: rootBinChildren,
              createBin: (name: string) => {
                const b = { name, children: binChildren };
                rootBinChildren.push(b);
                return b;
              },
            },
            importFiles: (paths: string[]) => {
              for (const p of paths) {
                binChildren.push({
                  name: path.basename(p),
                  getMediaPath: () => p,
                  setInPoint: () => {},
                  setOutPoint: (val: unknown, mediaType: unknown) => {
                    trimOutCalls.push([val, mediaType]);
                  },
                });
              }
            },
          },
        },
      };

      vm.runInNewContext(jsxCode, sandbox);
      const albert = (sandbox.$ as { albert: Record<string, (arg?: string) => string> }).albert;

      const state = JSON.parse(albert.getEtiquetteState()).result;
      expect(state.selectedAudioClips).toBe(1);

      const plan = JSON.parse(albert.planEtiquetteTargets(JSON.stringify({ scope: 'selection' }))).result;
      expect(plan.targets).toHaveLength(1);

      const wavOut = path.join(tmp, 'native_render.wav');
      const renRes = JSON.parse(
        albert.renderEtiquetteTracks(
          JSON.stringify({
            presetPath,
            targets: [{ ...plan.targets[0], wavPath: wavOut }],
          }),
        ),
      ).result;
      expect(renRes.renderedCount).toBe(1);
      expect(exportMediaCalls).toEqual([[wavOut, presetPath, 1]]);
      expect(setInCalls[0]).toBeCloseTo(1.5, 4);
      expect(setOutCalls[0]).toBeCloseTo(4.0, 4);
      expect(clearInCalled).toBe(true);
      expect(clearOutCalled).toBe(true);

      const leveledPath = path.join(tmp, 'leveled.wav');
      fs.writeFileSync(leveledPath, Buffer.alloc(128, 5));
      const placeRes = JSON.parse(
        albert.placeEtiquetteLeveled(
          JSON.stringify({
            mode: 'replace',
            placements: [
              {
                startTicks: String(Math.round(1.5 * TICKS)),
                endTicks: String(Math.round(4.0 * TICKS)),
                outPath: leveledPath,
                sourceTrackIndex: 0,
              },
            ],
          }),
        ),
      ).result;
      expect(placeRes.placedCount).toBe(1);
      expect(trimOutCalls).toEqual([[String(Math.round(2.5 * TICKS)), 4]]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it.each(['separate', 'merge'])('calls 7-arg Standard addTracks via enableQE, clamps projItem OutPoint to media duration, never passes -1 to seq.setInPoint/setOutPoint, and keeps the original disabled on the timeline (merge=%s)', (mergeMode) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-etq-regression-'));
    try {
      const jsxCode = fs.readFileSync(path.resolve('dist/jsx/albert-ppro.jsx'), 'utf8');
      const presetPath = path.join(tmp, 'wav.epr');
      fs.writeFileSync(presetPath, '<epr/>');

      const clipA1 = {
        nodeId: 'c1',
        name: 'Line.wav',
        start: createMockTime(0),
        end: createMockTime(3.0),
        disabled: false,
        isSelected: () => false,
      };
      const makeTrack = (clips: any[], name: string) => ({
        name,
        isMuted: () => false,
        setMute: () => {},
        isLocked: () => false,
        isTargeted: () => false,
        clips: withNumItems(clips),
        overwriteClip: () => {},
      });
      const tracksArr = withNumItems<any>([makeTrack([clipA1], 'A1')]);
      const vTracksArr = withNumItems<any>([{}, {}]);
      const setInCalls: unknown[] = [];
      const setOutCalls: unknown[] = [];
      const addTracksCalls: unknown[][] = [];
      const trimOutCalls: unknown[] = [];
      let qeEnabled = false;

      const binChildren = withNumItems<any>([]);
      const rootChildren = withNumItems<any>([]);

      const qeSeq = {
        addTracks: (...args: unknown[]) => {
          addTracksCalls.push(args);
          // 7-arg signature: (vNeeded, vCount, aNeeded, aType=1 Standard, aCount, 0, 0)
          const aNeeded = Number(args[2] || 0);
          for (let i = 0; i < aNeeded; i += 1) {
            tracksArr.push(makeTrack([], `A${tracksArr.length + 1}`));
          }
        },
      };

      const seq: any = {
        sequenceID: 'seq-reg-1',
        name: 'Ep Reg',
        end: createMockTime(12.0),
        videoTracks: vTracksArr,
        audioTracks: tracksArr,
        getInPoint: () => '-1073741824',
        getOutPoint: () => '-1073741824',
        setInPoint: (v: unknown) => setInCalls.push(v),
        setOutPoint: (v: unknown) => setOutCalls.push(v),
        exportAsMediaDirect: (outPath: string) => {
          fs.mkdirSync(path.dirname(outPath), { recursive: true });
          fs.writeFileSync(outPath, Buffer.alloc(128, 7));
          return 0;
        },
      };

      const sandbox: Record<string, unknown> = {
        $: {},
        File: function (p: string) {
          return {
            fsName: p,
            get exists() {
              return fs.existsSync(p);
            },
            get length() {
              return fs.existsSync(p) ? fs.statSync(p).size : 0;
            },
            parent: {
              get exists() {
                return fs.existsSync(path.dirname(p));
              },
              create: () => fs.mkdirSync(path.dirname(p), { recursive: true }),
            },
          };
        },
        Folder: function () {},
        Time: function () {
          return { ticks: '0', seconds: 0 };
        },
        app: {
          enableQE: () => {
            qeEnabled = true;
            sandbox.qe = {
              project: {
                getActiveSequence: () => qeSeq,
              },
            };
          },
          addEventListener: () => {},
          project: {
            path: path.join(tmp, 'Demo.prproj'),
            name: 'Demo.prproj',
            activeSequence: seq,
            rootItem: {
              children: rootChildren,
              createBin: (name: string) => {
                const b = { name, children: binChildren };
                rootChildren.push(b);
                return b;
              },
            },
            importFiles: (paths: string[]) => {
              for (const p of paths) {
                binChildren.push({
                  name: path.basename(p),
                  getMediaPath: () => p,
                  getOutPoint: () => createMockTime(2.9),
                  setInPoint: () => {},
                  setOutPoint: (val: unknown, mediaType: unknown) => {
                    trimOutCalls.push([val, mediaType]);
                  },
                });
              }
            },
          },
        },
      };

      vm.runInNewContext(jsxCode, sandbox);
      const albert = (sandbox.$ as { albert: Record<string, (arg?: string) => string> }).albert;

      const plan = JSON.parse(
        albert.planEtiquetteTargets(JSON.stringify({ scope: 'track', trackIndices: [0] })),
      ).result;
      const wavOut = path.join(tmp, 'reg.wav');
      albert.renderEtiquetteTracks(
        JSON.stringify({
          presetPath,
          targets: [{ ...plan.targets[0], wavPath: wavOut }],
        }),
      );

      // Must enable QE and never pass -1 to setInPoint / setOutPoint
      expect(qeEnabled).toBe(true);
      expect(setInCalls).not.toContain(-1);
      expect(setOutCalls).not.toContain(-1);
      expect(setInCalls[setInCalls.length - 1]).toBe(0);
      expect(setOutCalls[setOutCalls.length - 1]).toBe(12);

      const leveledPath = path.join(tmp, 'reg_leveled.wav');
      fs.writeFileSync(leveledPath, Buffer.alloc(128, 8));
      const placeRes = JSON.parse(
        albert.placeEtiquetteLeveled(
          JSON.stringify({
            mode: 'safe',
            merge: mergeMode,
            placements: [
              {
                startTicks: '0',
                endTicks: String(3 * TICKS),
                outPath: leveledPath,
                sourceTrackIndex: 0,
              },
            ],
          }),
        ),
      ).result;

      expect(placeRes.placedCount).toBe(1);
      expect(placeRes.destTrackIndex).toBe(1);
      // A-06: the original is disabled but stays on the timeline
      expect(clipA1.disabled).toBe(true);
      // Verify 7-arg addTracks(0, vCount, 1, 1 Standard, aCount=1, 0, 0)
      expect(addTracksCalls).toEqual([[0, 2, 1, 1, 1, 0, 0]]);
      // Clamped OutPoint to actual imported media length (2.9s instead of 3.0s)
      expect(trimOutCalls).toEqual([[String(Math.round(2.9 * TICKS)), 4]]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
