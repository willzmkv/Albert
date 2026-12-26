import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {
  EXPECTED_HOST_VERSION,
  hostApi,
  pickLocalFilesDialog,
  pickLocalFilesDialogAsync,
  pickPrfpsetFileDialog,
  type SequenceSnapshotInfo,
  type TrayCaptureHostResult,
  type TrayInsertHostResult,
  type ValetToolExecResult,
} from '../src/client/cepBridge';

function createMockPremiereEnv() {
  const TICKS_PER_SEC = 254016000000;
  function makeTime(sec: number) {
    return {
      seconds: sec,
      ticks: String(Math.round(sec * TICKS_PER_SEC)),
    };
  }

  let scaleValue = 50; // Simulate mismatched resolution auto-scale
  let textJson = JSON.stringify({
    textEditValue: 'Initial',
    fonteditinfo: {
      capPropFontEdit: true,
      capPropFontSizeEdit: true,
      capPropFontFauxStyleEdit: true,
      fontEditValue: 'Arial',
      fontSizeEditValue: 40,
      fontFSBoldValue: false,
      fontFSItalicValue: false,
      fontFSAllCapsValue: false,
      fontFSSmallCapsValue: false,
    },
  });
  let colorArr: [number, number, number, number] = [255, 255, 0, 0];
  let durVal = 3;

  const scaleKeys = new Map<string, number>([['0', 50]]);
  let mgtOverride: { properties: Record<string, unknown> } | null = null;
  const mockClip = {
    nodeId: 'clip-1',
    name: 'Hero Title',
    start: makeTime(10),
    end: makeTime(13),
    duration: makeTime(3),
    inPoint: makeTime(0),
    outPoint: makeTime(3),
    projectItem: {
      name: 'Hero Title.aegraphic',
      getMediaPath: () => 'C:\\Proj\\Motion Graphics Template Media\\Hero Title.aegraphic',
    },
    components: {
      numItems: 1,
      0: {
        matchName: 'AE.ADBE Motion',
        properties: {
          numItems: 2,
          0: {
            displayName: 'Position',
            getValue: () => [0.5, 0.5],
          },
          1: {
            displayName: 'Scale',
            getValue: () => scaleValue,
            setValue: (v: number) => {
              scaleValue = v;
            },
            isTimeVarying: () => true,
            getKeys: () => [...scaleKeys.keys()].map((ticks) => ({ ticks })),
            getValueAtKey: (t: { ticks: string }) => scaleKeys.get(t.ticks),
            addKey: (t: { ticks: string }) => {
              scaleKeys.set(t.ticks, scaleValue);
            },
            removeKey: (t: { ticks: string }) => {
              scaleKeys.delete(t.ticks);
            },
            setValueAtKey: (t: { ticks: string }, v: number) => {
              scaleKeys.set(t.ticks, v);
            },
          },
        },
      },
    },
    getMGTComponent: () =>
      mgtOverride ?? {
        properties: {
        length: 3,
        0: {
          displayName: 'Headline',
          getValue: () => textJson,
          setValue: (v: string) => {
            textJson = v;
          },
          getColorValue: () => {
            throw new Error('not color');
          },
        },
        1: {
          displayName: 'Accent Color',
          getValue: () => 0,
          setValue: () => {},
          getColorValue: () => colorArr,
          setColorValue: (a: number, r: number, g: number, b: number) => {
            colorArr = [a * 255, r, g, b];
          },
        },
        2: {
          displayName: 'Duration',
          getValue: () => durVal,
          setValue: (v: number) => {
            durVal = v;
          },
          getColorValue: () => {
            throw new Error('not color');
          },
        },
      },
      },
    remove: () => {},
  };

  const insertedCalls: Array<{ path: string; ticks: string; v: number; a: number }> = [];
  const addedTracks: Array<{ v: number; a: number }> = [];
  const createdMarkers: Array<{
    time: number;
    name?: string;
    comments?: string;
    colorIndex?: number;
  }> = [];
  let undoCount = 0;
  let playerPositionTicks = String(10 * TICKS_PER_SEC);

  const activeSequence = {
    sequenceID: 'seq-1',
    name: 'Main Sequence',
    frameSizeHorizontal: 1920,
    frameSizeVertical: 1080,
    timebase: String(Math.round(TICKS_PER_SEC / 30)),
    getPlayerPosition: () => ({
      seconds: Number(playerPositionTicks) / TICKS_PER_SEC,
      ticks: playerPositionTicks,
    }),
    setPlayerPosition: (ticksStr: string) => {
      playerPositionTicks = ticksStr;
    },
    getSelection: () => [mockClip],
    setSelection: () => {},
    videoTracks: {
      numTracks: 1,
      0: { clips: { numItems: 1, 0: mockClip } },
    },
    audioTracks: {
      numTracks: 1,
      0: { clips: { numItems: 0 } },
    },
    importMGT: (mogrtPath: string, ticks: string, v: number, a: number) => {
      insertedCalls.push({ path: mogrtPath, ticks, v, a });
      return mockClip;
    },
    insertClip: () => true,
    markers: {
      createMarker: (sec: number) => {
        const m: {
          time: number;
          name?: string;
          comments?: string;
          colorIndex?: number;
          setColorByIndex: (idx: number) => void;
        } = {
          time: sec,
          setColorByIndex: (idx: number) => {
            m.colorIndex = idx;
          },
        };
        createdMarkers.push(m);
        return m;
      },
    },
  };

  const rootBin = {
    name: 'Root',
    type: 2,
    children: { numItems: 0 },
    createBin: (name: string) => ({ name, type: 2, children: { numItems: 0 } }),
  };

  const qeSequence = {
    addTracks: (v: number, _vIdx: number, a: number) => {
      addedTracks.push({ v, a });
      activeSequence.videoTracks.numTracks += v;
      for (let i = 0; i < v; i++) {
        (activeSequence.videoTracks as Record<number, unknown>)[activeSequence.videoTracks.numTracks - 1 - i] = {
          clips: { numItems: 0 },
        };
      }
      activeSequence.audioTracks.numTracks += a;
      for (let i = 0; i < a; i++) {
        (activeSequence.audioTracks as Record<number, unknown>)[activeSequence.audioTracks.numTracks - 1 - i] = {
          clips: { numItems: 0 },
        };
      }
    },
    removeAudioTrack: () => {
      activeSequence.audioTracks.numTracks = Math.max(1, activeSequence.audioTracks.numTracks - 1);
    },
  };

  const sandbox: Record<string, unknown> = {
    $: {},
    app: {
      enableQE: () => {},
      addEventListener: () => {},
      project: {
        name: 'Demo.prproj',
        path: 'C:\\Demo.prproj',
        rootItem: rootBin,
        activeSequence,
        importFiles: () => true,
      },
    },
    qe: {
      project: {
        getActiveSequence: () => qeSequence,
        undo: () => {
          undoCount++;
        },
        redo: () => {},
      },
    },
    ExternalObject: function () {},
    CSXSEvent: function () {
      return { type: '', data: '', dispatch: () => {} };
    },
    Time: function () {
      const t = {
        _s: 0,
        get seconds() {
          return this._s;
        },
        set seconds(v: number) {
          this._s = v;
          this.ticks = String(Math.round(v * TICKS_PER_SEC));
        },
        ticks: '0',
      };
      return t;
    },
    ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
  };

  const jsxCode = fs.readFileSync(path.resolve('dist/jsx/albert-ppro.jsx'), 'utf8');
  vm.runInNewContext(jsxCode, sandbox);
  const albert = (sandbox.$ as { albert: Record<string, (arg?: string) => string> }).albert;

  return {
    albert,
    insertedCalls,
    addedTracks,
    getCreatedMarkers: () => createdMarkers,
    getScale: () => scaleValue,
    getScaleKeys: () => scaleKeys,
    getPlayerPositionTicks: () => playerPositionTicks,
    getTextJson: () => JSON.parse(textJson),
    getColorArr: () => colorArr,
    getClipEndSec: () => mockClip.end.seconds,
    getUndoCount: () => undoCount,
    setMgtOverride: (next: { properties: Record<string, unknown> } | null) => {
      mgtOverride = next;
    },
  };
}

describe('jsx Host API integration (VM mocked Premiere)', () => {
  it('reads selection state and edits text, color, and duration on selected MOGRT', () => {
    const env = createMockPremiereEnv();
    env.albert.initialize();

    const stateRes = JSON.parse(env.albert.getSelectionState());
    expect(stateRes.result.hasSequence).toBe(true);
    expect(stateRes.result.editableClips).toHaveLength(1);
    expect(stateRes.result.editableClips[0].params).toHaveLength(3);

    env.albert.setPropertyValue(
      JSON.stringify({
        paramIndex: 0,
        kind: 'text',
        value: { text: 'Updated!', fontFamily: 'Inter', bold: true },
      }),
    );
    expect(env.getTextJson().textEditValue).toBe('Updated!');
    expect(env.getTextJson().fonteditinfo.fontEditValue).toBe('Inter');
    expect(env.getTextJson().fonteditinfo.fontFSBoldValue).toBe(true);

    env.albert.setPropertyValue(
      JSON.stringify({
        paramIndex: 1,
        kind: 'color',
        value: [0, 1, 0.5],
      }),
    );
    expect(env.getColorArr()).toEqual([255, 0, 255, 128]);

    env.albert.setPropertyValue(
      JSON.stringify({
        paramIndex: 2,
        kind: 'duration',
        value: 5,
      }),
    );
    expect(env.getClipEndSec()).toBe(15);
  });

  it('edits Text parameter cleanly even when an earlier Group property shares the same displayName "Text" returning non-JSON "b"', () => {
    const env = createMockPremiereEnv();
    // Simulate Universal Typewriter 01 layout: Group "Text" at #0 returning 'b', Text "Text" at #1 returning JSON.
    let realTextJson = JSON.stringify({
      textEditValue: 'Universal typewriter',
      fonteditinfo: {
        capPropFontEdit: true,
        capPropFontSizeEdit: true,
        capPropFontFauxStyleEdit: true,
        fontEditValue: 'Poppir',
        fontSizeEditValue: 211,
        fontFSBoldValue: false,
        fontFSItalicValue: false,
        fontFSAllCapsValue: false,
        fontFSSmallCapsValue: false,
      },
    });
    let groupWriteAttempted = false;
    const mgtMock = {
      properties: {
        length: 2,
        0: {
          displayName: 'Text',
          getValue: () => 'b',
          setValue: () => {
            groupWriteAttempted = true;
          },
          getColorValue: () => {
            throw new Error('not color');
          },
        },
        1: {
          displayName: 'Text',
          getValue: () => realTextJson,
          setValue: (v: string) => {
            realTextJson = v;
          },
          getColorValue: () => {
            throw new Error('not color');
          },
        },
      },
    };
    env.setMgtOverride(mgtMock);

    // 1. Exact paramIndex=1 + paramName='Text' must NOT hit Group "Text" at #0
    const resExact = JSON.parse(
      env.albert.setPropertyValue(
        JSON.stringify({
          paramIndex: 1,
          paramName: 'Text',
          kind: 'text',
          value: { text: 'Typewriter Edited' },
        }),
      ),
    );
    expect(resExact.error).toBeUndefined();
    expect(resExact.result.ok).toBe(true);
    expect(groupWriteAttempted).toBe(false);
    expect(JSON.parse(realTextJson).textEditValue).toBe('Typewriter Edited');

    // 2. Stale paramIndex=99 + paramName='Text' (multi-clip fallback) must skip Group "Text" at #0 and pick #1
    const resFallback = JSON.parse(
      env.albert.setPropertyValue(
        JSON.stringify({
          paramIndex: 99,
          paramName: 'Text',
          kind: 'text',
          value: { text: 'Typewriter Fallback', fontSize: 180 },
        }),
      ),
    );
    expect(resFallback.error).toBeUndefined();
    expect(groupWriteAttempted).toBe(false);
    expect(JSON.parse(realTextJson).textEditValue).toBe('Typewriter Fallback');
    expect(JSON.parse(realTextJson).fonteditinfo.fontSizeEditValue).toBe(180);

    // 3. applyPreset with key 'Text' must not call Group.setValue(object)
    const presetRes = JSON.parse(
      env.albert.applyPreset(
        JSON.stringify({
          valuesByParamName: {
            Text: { text: 'From Preset' },
          },
        }),
      ),
    );
    expect(presetRes.error).toBeUndefined();
    expect(groupWriteAttempted).toBe(false);
    expect(JSON.parse(realTextJson).textEditValue).toBe('From Preset');
  });

  it('applyPreset ignores Object.prototype keys like toString and constructor (A-11)', () => {
    const env = createMockPremiereEnv();
    const writtenProps: Array<{ name: string; value: unknown }> = [];
    const mgtMock = {
      properties: {
        length: 3,
        0: {
          displayName: 'toString',
          getValue: () => 'keep-toString',
          setValue: (v: unknown) => {
            writtenProps.push({ name: 'toString', value: v });
          },
          getColorValue: () => {
            throw new Error('not color');
          },
        },
        1: {
          displayName: 'constructor',
          getValue: () => 'keep-constructor',
          setValue: (v: unknown) => {
            writtenProps.push({ name: 'constructor', value: v });
          },
          getColorValue: () => {
            throw new Error('not color');
          },
        },
        2: {
          displayName: 'Opacity',
          getValue: () => 50,
          setValue: (v: unknown) => {
            writtenProps.push({ name: 'Opacity', value: v });
          },
          getColorValue: () => {
            throw new Error('not color');
          },
        },
      },
    };
    env.setMgtOverride(mgtMock);

    const res = JSON.parse(
      env.albert.applyPreset(
        JSON.stringify({
          valuesByParamName: {
            Opacity: 85,
          },
        }),
      ),
    );
    expect(res.error).toBeUndefined();
    expect(writtenProps).toEqual([{ name: 'Opacity', value: 85 }]);
  });

  it('inserts MOGRT onto free track, resets scale to 100, and supports transition centering', () => {
    const env = createMockPremiereEnv();
    env.albert.insertMogrt(
      JSON.stringify({
        mogrtPath: 'D:\\MH_Export_mogrt\\Push.mogrt',
        withAudio: true,
        asTransition: true,
        cutOffsetSeconds: 1,
        durationSeconds: 2,
      }),
    );

    expect(env.insertedCalls).toHaveLength(1);
    expect(env.insertedCalls[0].path).toBe('D:\\MH_Export_mogrt\\Push.mogrt');
    // Playhead is at 10s, cutOffset 1s -> 9s, overlaps mockClip [10..13] on V0 -> adds V1 (index 1)
    expect(env.insertedCalls[0].v).toBe(1);
    expect(env.getScale()).toBe(100);
  });

  it('exposes setClipPlayheadRatio and moveClipEffectKeyframe via $.albert', () => {
    const env = createMockPremiereEnv();
    expect(typeof env.albert.setClipPlayheadRatio).toBe('function');
    expect(typeof env.albert.moveClipEffectKeyframe).toBe('function');

    const phRes = JSON.parse(
      env.albert.setClipPlayheadRatio(JSON.stringify({ clipNodeId: 'clip-1', ratio: 0.5 })),
    );
    expect(phRes.result.ok).toBe(true);
    expect(phRes.result.playheadRatio).toBeCloseTo(0.5, 4);
    expect(env.getPlayerPositionTicks()).toBe(String(Math.round(11.5 * 254016000000)));

    const kfRes = JSON.parse(
      env.albert.moveClipEffectKeyframe(
        JSON.stringify({
          clipNodeId: 'clip-1',
          componentIndex: 0,
          paramIndex: 1,
          kind: 'number',
          oldTicks: '0',
          newOffsetRatio: 0.5,
          newValue: 85,
        }),
      ),
    );
    expect(kfRes.result.ok).toBe(true);
    expect(env.getScaleKeys().has('0')).toBe(false);
    expect(env.getScaleKeys().get(kfRes.result.ticks)).toBe(85);
  });

  it('bumps hostVersion to 2026-12-25-v50 and exposes ensureTransformEffect, removeClipEffectKeyframe, resetClipEffectComponent + concierge/etiquette/folio via $.albert and hostApi', async () => {
    const env = createMockPremiereEnv();
    const initRes = JSON.parse(env.albert.initialize()).result;
    expect(EXPECTED_HOST_VERSION).toBe('2026-12-25-v50');
    expect(initRes.hostVersion).toBe(EXPECTED_HOST_VERSION);
    expect(typeof env.albert.ensureTransformEffect).toBe('function');
    expect(typeof env.albert.removeClipEffectKeyframe).toBe('function');
    expect(typeof env.albert.resetClipEffectComponent).toBe('function');
    expect(typeof env.albert.applyEffectPayloadFile).toBe('function');
    expect(typeof env.albert.getConciergeTargetState).toBe('function');
    expect(typeof env.albert.getPlayheadSample).toBe('function');
    expect(typeof env.albert.getEtiquetteState).toBe('function');
    expect(typeof env.albert.planEtiquetteTargets).toBe('function');
    expect(typeof env.albert.renderEtiquetteTracks).toBe('function');
    expect(typeof env.albert.placeEtiquetteLeveled).toBe('function');
    expect(typeof env.albert.getFolioProjectState).toBe('function');
    expect(typeof env.albert.getFolioPlayhead).toBe('function');
    expect(typeof env.albert.listFolioSequences).toBe('function');
    expect(typeof env.albert.goToFolioLocation).toBe('function');

    // Verify removeClipEffectKeyframe works via $.albert
    const rmRes = JSON.parse(
      env.albert.removeClipEffectKeyframe(
        JSON.stringify({
          clipNodeId: 'clip-1',
          componentIndex: 0,
          paramIndex: 1,
          ticks: '0',
        }),
      ),
    ).result;
    expect(rmRes).toEqual({ ok: true, removedCount: 1, remainingKeys: 0 });
    expect(env.getScaleKeys().size).toBe(0);

    // Verify hostApi typed wrappers forward ensureTransformEffect & removeClipEffectKeyframe through __adobe_cep__
    const g = globalThis as unknown as {
      __adobe_cep__?: {
        evalScript: (script: string, cb: (result: string) => void) => void;
      };
    };
    const prevCep = g.__adobe_cep__;
    const calledScripts: string[] = [];
    g.__adobe_cep__ = {
      evalScript: (script: string, cb: (result: string) => void) => {
        calledScripts.push(script);
        if (script.includes('$.albert.initialize')) {
          cb(JSON.stringify({ result: { ok: true, hostVersion: EXPECTED_HOST_VERSION, jsxStamp: '' } }));
          return;
        }
        if (script.includes('$.albert.ensureTransformEffect')) {
          cb(
            JSON.stringify({
              result: {
                ok: true,
                created: true,
                clipNodeId: 'clip-1',
                componentIndex: 2,
                transformIndices: [2],
              },
            }),
          );
          return;
        }
        if (script.includes('$.albert.removeClipEffectKeyframe')) {
          cb(JSON.stringify({ result: { ok: true, removedCount: 2, remainingKeys: 1 } }));
          return;
        }
        if (script.includes('$.albert.resetClipEffectComponent')) {
          cb(JSON.stringify({ result: { ok: true, resetCount: 3 } }));
          return;
        }
        cb(JSON.stringify({ result: {} }));
      },
    };

    try {
      const api = hostApi as unknown as {
        ensureTransformEffect: (payload?: {
          clipNodeId?: string;
          forceNew?: boolean;
          preferredComponentIndex?: number;
        }) => Promise<{
          ok: boolean;
          created: boolean;
          clipNodeId: string | null;
          componentIndex: number;
          transformIndices: number[];
        }>;
        removeClipEffectKeyframe: (payload: {
          clipNodeId?: string;
          componentIndex: number;
          paramIndex: number;
          ticks: string;
          clearRangeStartTicks?: string;
          clearRangeEndTicks?: string;
        }) => Promise<{ ok: boolean; removedCount: number; remainingKeys: number }>;
        resetClipEffectComponent: (payload: {
          clipNodeId?: string;
          componentIndex: number;
          params: Array<{
            paramIndex: number;
            kind: string;
            value?: unknown;
            colorValue?: number[];
          }>;
        }) => Promise<{ ok: boolean; resetCount: number }>;
      };

      const ensureRes = await api.ensureTransformEffect({ clipNodeId: 'clip-1', forceNew: false });
      expect(ensureRes).toEqual({
        ok: true,
        created: true,
        clipNodeId: 'clip-1',
        componentIndex: 2,
        transformIndices: [2],
      });

      const removeRes = await api.removeClipEffectKeyframe({
        clipNodeId: 'clip-1',
        componentIndex: 2,
        paramIndex: 3,
        ticks: '0',
        clearRangeStartTicks: '0',
        clearRangeEndTicks: '254016000000',
      });
      expect(removeRes).toEqual({ ok: true, removedCount: 2, remainingKeys: 1 });
      const resetCompRes = await api.resetClipEffectComponent({
        clipNodeId: 'clip-1',
        componentIndex: 0,
        params: [
          { paramIndex: 0, kind: 'point2d', value: [0.5, 0.5] },
          { paramIndex: 1, kind: 'number', value: 100 },
        ],
      });
      expect(resetCompRes).toEqual({ ok: true, resetCount: 3 });
      expect(calledScripts.some((s) => s.includes('$.albert.ensureTransformEffect'))).toBe(true);
      expect(calledScripts.some((s) => s.includes('$.albert.removeClipEffectKeyframe'))).toBe(true);
      expect(calledScripts.some((s) => s.includes('$.albert.resetClipEffectComponent'))).toBe(true);
    } finally {
      g.__adobe_cep__ = prevCep;
    }
  });

  it('captures multi-frame MOGRT previews onto unmuted tracks and prevents .png.png double extensions', () => {
    const TICKS_PER_SEC = 254016000000;
    const virtualFiles = new Map<string, string>();
    let playerTicks = String(5 * TICKS_PER_SEC);
    const exportCalls: Array<{ tc: string; path: string }> = [];
    const importedTracks: number[] = [];

    const makeTime = (sec: number) => ({ seconds: sec, ticks: String(Math.round(sec * TICKS_PER_SEC)) });
    const tempClip = {
      nodeId: 'tmp-mogrt',
      start: makeTime(12),
      end: makeTime(16),
      components: { numItems: 0 },
      remove: () => {},
    };

    const audioTracks: { numTracks: number; [k: number]: { clips: { numItems: number } } } = {
      numTracks: 1,
      0: { clips: { numItems: 0 } },
    };
    const seq = {
      end: String(10 * TICKS_PER_SEC),
      getPlayerPosition: () => makeTime(Number(playerTicks) / TICKS_PER_SEC),
      setPlayerPosition: (t: string) => {
        playerTicks = t;
      },
      getSelection: () => [],
      setSelection: () => {},
      videoTracks: {
        numTracks: 2,
        0: { clips: { numItems: 0 }, isMuted: () => true },
        1: { clips: { numItems: 0 }, isMuted: () => false },
      },
      audioTracks,
      importMGT: (_mPath: string, _t: string, vIdx: number) => {
        importedTracks.push(vIdx);
        return tempClip;
      },
    };

    const qeSeq = {
      CTI: { timecode: '00:00:14:00' },
      addTracks: () => {
        audioTracks.numTracks += 1;
      },
      removeAudioTrack: () => {
        audioTracks.numTracks = Math.max(1, audioTracks.numTracks - 1);
      },
      exportFramePNG: (tc: string, argPath: string) => {
        exportCalls.push({ tc, path: argPath });
        // Simulate Premiere always appending .png
        virtualFiles.set(`${argPath}.png`, 'PNGDATA');
        return true;
      },
    };

    function MockFile(this: Record<string, unknown>, filePath: string) {
      const p = String(filePath);
      return {
        get exists() {
          return virtualFiles.has(p);
        },
        get length() {
          return (virtualFiles.get(p) ?? '').length;
        },
        parent: { exists: true, create: () => true },
        copy: (dest: string) => {
          const val = virtualFiles.get(p);
          if (!val) return false;
          virtualFiles.set(String(dest), val);
          return true;
        },
        remove: () => virtualFiles.delete(p),
      };
    }

    const sandbox: Record<string, unknown> = {
      $: {},
      File: MockFile,
      Folder: function () {
        return { exists: true, create: () => true };
      },
      app: {
        enableQE: () => {},
        addEventListener: () => {},
        project: { activeSequence: seq },
      },
      qe: { project: { getActiveSequence: () => qeSeq } },
      ExternalObject: function () {},
      CSXSEvent: function () {},
      Time: function () {
        return {
          _s: 0,
          get seconds() {
            return this._s;
          },
          set seconds(v: number) {
            this._s = v;
            this.ticks = String(Math.round(v * TICKS_PER_SEC));
          },
          ticks: '0',
        };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    };

    const jsxCode = fs.readFileSync(path.resolve('dist/jsx/albert-ppro.jsx'), 'utf8');
    vm.runInNewContext(jsxCode, sandbox);
    const albert = (sandbox.$ as { albert: Record<string, (arg?: string) => string> }).albert;

    const outPaths = ['C:\\Temp\\_AlbertPreviews\\.tmp_f0.png', 'C:\\Temp\\_AlbertPreviews\\.tmp_f1.png'];
    const raw = albert.captureMogrtPreview(
      JSON.stringify({
        mogrtPath: 'C:\\Temp\\Title.mogrt',
        outputPath: 'C:\\Temp\\_AlbertPreviews\\Title.png',
        outputPaths: outPaths,
        sampleRatios: [0.3, 0.7],
        durationSeconds: 4,
      }),
    );
    const parsed = JSON.parse(raw).result;
    // Track 0 was muted -> picked unmuted Track 1
    expect(importedTracks).toEqual([1]);
    // Passed path without .png so Premiere wrote exact .png without .png.png
    expect(exportCalls.map((c) => c.path)).toEqual([
      'C:\\Temp\\_AlbertPreviews\\.tmp_f0',
      'C:\\Temp\\_AlbertPreviews\\.tmp_f1',
    ]);
    expect(parsed.ok).toBe(true);
    expect(parsed.outputPaths).toEqual(outPaths);
    expect(virtualFiles.has('C:\\Temp\\_AlbertPreviews\\.tmp_f0.png')).toBe(true);
    expect(virtualFiles.has('C:\\Temp\\_AlbertPreviews\\.tmp_f0.png.png')).toBe(false);
    // Restored player position back cleanly
    expect(playerTicks).toBe(String(5 * TICKS_PER_SEC));
  });

  it('captureMogrtPreview removes temporary video track and cleans tempClip/selection even when export throws (A-09)', () => {
    const jsxCode = fs.readFileSync(path.resolve('dist/jsx/albert-ppro.jsx'), 'utf8');
    const TICKS_PER_SEC = 254016000000;
    const makeTime = (sec: number) => ({ seconds: sec, ticks: String(Math.round(sec * TICKS_PER_SEC)) });

    let shouldThrowInScale = false;
    let clipRemovedCount = 0;
    let restoredSelections: unknown[] = [];
    const prevClip = { nodeId: 'existing-prev' };

    const tempClip = {
      nodeId: 'tmp-mogrt',
      start: makeTime(12),
      end: makeTime(16),
      components: {
        numItems: 1,
        0: {
          matchName: 'AE.ADBE Motion',
          properties: {
            1: {
              getValue: () => 50,
              setValue: () => {
                if (shouldThrowInScale) throw new Error('scale crash');
              },
            },
          },
        },
      },
      remove: () => {
        clipRemovedCount += 1;
      },
    };

    const videoTracks: Record<string | number, unknown> & { numTracks: number } = {
      numTracks: 1,
      0: { clips: { numItems: 0 }, isMuted: () => true },
    };
    const audioTracks: Record<string | number, unknown> & { numTracks: number } = {
      numTracks: 1,
      0: { clips: { numItems: 0 } },
    };
    const removedVideoTrackIndices: number[] = [];

    const seq = {
      end: String(10 * TICKS_PER_SEC),
      getPlayerPosition: () => makeTime(5),
      setPlayerPosition: () => {},
      getSelection: () => [prevClip],
      setSelection: (arr: unknown[]) => {
        restoredSelections.push(arr);
      },
      videoTracks,
      audioTracks,
      importMGT: () => tempClip,
    };

    const qeSeq = {
      CTI: { timecode: '00:00:14:00' },
      addTracks: (v: number, _vIdx: number, a: number) => {
        for (let i = 0; i < v; i++) {
          videoTracks[videoTracks.numTracks] = { clips: { numItems: 0 }, isMuted: () => false };
          videoTracks.numTracks += 1;
        }
        for (let i = 0; i < a; i++) {
          audioTracks[audioTracks.numTracks] = { clips: { numItems: 0 } };
          audioTracks.numTracks += 1;
        }
      },
      removeVideoTrack: (idx: number) => {
        removedVideoTrackIndices.push(idx);
        videoTracks.numTracks = Math.max(1, videoTracks.numTracks - 1);
      },
      removeAudioTrack: () => {
        audioTracks.numTracks = Math.max(1, audioTracks.numTracks - 1);
      },
      exportFramePNG: () => true,
    };

    const sandbox: Record<string, unknown> = {
      $: {},
      File: function (p: string) {
        return { fsName: p, exists: false, length: 0, parent: { exists: true, create: () => true } };
      },
      Folder: function () {
        return { exists: true, create: () => true };
      },
      app: { enableQE: () => {}, addEventListener: () => {}, project: { activeSequence: seq } },
      qe: { project: { getActiveSequence: () => qeSeq } },
      Time: function () {
        return {
          _s: 0,
          get seconds() { return this._s; },
          set seconds(v: number) {
            this._s = v;
            this.ticks = String(Math.round(v * TICKS_PER_SEC));
          },
          ticks: '0',
        };
      },
      ProjectItemType: { BIN: 2, CLIP: 1, FILE: 4 },
    };

    vm.runInNewContext(jsxCode, sandbox);
    const albert = (sandbox.$ as { albert: Record<string, (arg?: string) => string> }).albert;

    // 1. All existing video tracks are muted -> temp V1 is created AND must be removed after capture
    albert.captureMogrtPreview(
      JSON.stringify({
        mogrtPath: 'C:\\Temp\\Title.mogrt',
        outputPath: 'C:\\Temp\\_AlbertPreviews\\Title.png',
      }),
    );
    expect(removedVideoTrackIndices).toEqual([1]);
    expect(videoTracks.numTracks).toBe(1);
    expect(clipRemovedCount).toBe(1);

    // 2. When scale/capture throws mid-capture, tempClip, selection, AND created temp video track must still clean up
    shouldThrowInScale = true;
    restoredSelections = [];
    const errRes = JSON.parse(
      albert.captureMogrtPreview(
        JSON.stringify({
          mogrtPath: 'C:\\Temp\\Title.mogrt',
          outputPath: 'C:\\Temp\\_AlbertPreviews\\Title.png',
        }),
      ),
    );
    expect(errRes.error).toContain('scale crash');
    expect(clipRemovedCount).toBe(2);
    expect(videoTracks.numTracks).toBe(1);
    expect(restoredSelections[restoredSelections.length - 1]).toEqual([prevClip]);
  });

  it('replaceSelectedMogrt never deletes selected clip when replacement path is missing and rolls back if importMGT fails (A-03)', () => {
    const jsxCode = fs.readFileSync(path.resolve('dist/jsx/albert-ppro.jsx'), 'utf8');
    const TICKS_PER_SEC = 254016000000;
    const validFiles = new Set<string>(['C:\\Templates\\valid.mogrt']);
    let importBehavior: 'null' | 'throw' | 'ok' = 'ok';
    let removedCalls = 0;
    let clipOnTimeline = true;
    const undoLog: string[] = [];
    const addedAudioTracks: number[] = [];
    const removedAudioTracks: number[] = [];

    const origClip: Record<string, unknown> = {
      nodeId: 'mgt-orig-1',
      name: 'Original Title',
      start: { seconds: 10, ticks: String(10 * TICKS_PER_SEC) },
      end: { seconds: 14, ticks: String(14 * TICKS_PER_SEC) },
      components: { numItems: 0 },
      getMGTComponent: () => ({
        properties: {
          numItems: 1,
          0: {
            displayName: 'Title',
            getValue: () => JSON.stringify({ textEditValue: 'Keep Me' }),
            getColorValue: () => {
              throw new Error('not color');
            },
          },
        },
      }),
      remove: () => {
        removedCalls += 1;
        clipOnTimeline = false;
        undoLog.push('removeClip');
      },
    };

    let restoredText = '';
    const newClip = {
      nodeId: 'mgt-new-2',
      name: 'Replacement Title',
      components: { numItems: 0 },
      getMGTComponent: () => ({
        properties: {
          numItems: 1,
          0: {
            displayName: 'Title',
            setValue: (v: string) => {
              restoredText = v;
            },
            getColorValue: () => {
              throw new Error('not color');
            },
          },
        },
      }),
    };

    const audioTracks: Record<string | number, unknown> & { numTracks: number } = {
      numTracks: 1,
      0: { clips: { numItems: 0 } },
    };

    const seq = {
      getSelection: () => (clipOnTimeline ? [origClip] : []),
      setSelection: () => {},
      videoTracks: {
        numTracks: 1,
        0: {
          clips: {
            get numItems() {
              return clipOnTimeline ? 1 : 0;
            },
            0: origClip,
          },
        },
      },
      audioTracks,
      importMGT: () => {
        if (importBehavior === 'throw') throw new Error('corrupt mogrt');
        if (importBehavior === 'null') return null;
        clipOnTimeline = true;
        return newClip;
      },
    };

    const qeSeq = {
      addTracks: (_v: number, _vi: number, a: number) => {
        for (let i = 0; i < a; i++) {
          const idx = audioTracks.numTracks;
          audioTracks.numTracks += 1;
          audioTracks[idx] = { clips: { numItems: 0 } };
          addedAudioTracks.push(idx);
          undoLog.push(`addAudio:${idx}`);
        }
      },
      removeAudioTrack: (idx: number) => {
        removedAudioTracks.push(idx);
        audioTracks.numTracks = Math.max(1, audioTracks.numTracks - 1);
        undoLog.push(`removeAudio:${idx}`);
      },
    };

    const sandbox: Record<string, unknown> = {
      $: {},
      File: function (p: string) {
        const str = String(p);
        return {
          fsName: str,
          get exists() {
            return validFiles.has(str);
          },
        };
      },
      Folder: function () {},
      Time: function () {
        return { seconds: 0, ticks: '0' };
      },
      app: {
        enableQE: () => {},
        addEventListener: () => {},
        project: { activeSequence: seq },
      },
      qe: {
        project: {
          getActiveSequence: () => qeSeq,
          undo: () => {
            const last = undoLog.pop();
            if (last === 'removeClip') clipOnTimeline = true;
          },
        },
      },
    };

    vm.runInNewContext(jsxCode, sandbox);
    const albert = (sandbox.$ as { albert: Record<string, (arg?: string) => string> }).albert;

    // 1. Missing file must fail BEFORE removing original clip or touching tracks
    const missingRes = JSON.parse(
      albert.replaceMogrt(JSON.stringify({ mogrtPath: 'C:\\Templates\\missing.mogrt', keepTexts: true })),
    );
    expect(missingRes.error).toBeTruthy();
    expect(removedCalls).toBe(0);
    expect(clipOnTimeline).toBe(true);
    expect(addedAudioTracks).toEqual([]);

    // 2. Existing file where importMGT throws (withAudio: false) must restore original clip and clean scratch audio track
    importBehavior = 'throw';
    const throwRes = JSON.parse(
      albert.replaceMogrt(
        JSON.stringify({ mogrtPath: 'C:\\Templates\\valid.mogrt', withAudio: false, keepTexts: true }),
      ),
    );
    expect(throwRes.error).toContain('corrupt mogrt');
    expect(clipOnTimeline).toBe(true);
    expect(audioTracks.numTracks).toBe(1);

    // 3. Existing file where importMGT returns null (withAudio: true) must also restore original clip
    importBehavior = 'null';
    const nullRes = JSON.parse(
      albert.replaceMogrt(
        JSON.stringify({ mogrtPath: 'C:\\Templates\\valid.mogrt', withAudio: true, keepTexts: true }),
      ),
    );
    expect(nullRes.error).toBeTruthy();
    expect(clipOnTimeline).toBe(true);

    // 4. Happy path succeeds and restores saved text
    importBehavior = 'ok';
    const okRes = JSON.parse(
      albert.replaceMogrt(
        JSON.stringify({ mogrtPath: 'C:\\Templates\\valid.mogrt', withAudio: true, keepTexts: true }),
      ),
    );
    expect(okRes.error).toBeUndefined();
    expect(okRes.result).toEqual({ ok: true });
    expect(restoredText).toBe(JSON.stringify({ textEditValue: 'Keep Me' }));
  });

  it('exposes Valet & Trays host endpoints on $.albert in compiled JSX and syncs version 2026-12-25-v50', () => {
    const env = createMockPremiereEnv();
    const initRes = JSON.parse(env.albert.initialize()).result;
    expect(EXPECTED_HOST_VERSION).toBe('2026-12-25-v50');
    expect(initRes.hostVersion).toBe('2026-12-25-v50');

    expect(typeof env.albert.getSequenceSnapshotInfo).toBe('function');
    expect(typeof env.albert.executeValetTool).toBe('function');
    expect(typeof env.albert.captureTraySelection).toBe('function');
    expect(typeof env.albert.insertTraySelection).toBe('function');
    expect(typeof env.albert.dropBricksTray).toBe('function');
    expect(typeof env.albert.exportTrayPayloadToFile).toBe('function');
    expect(typeof env.albert.resolveTrayPlacementPlan).toBe('function');
    expect(typeof env.albert.selectTrayAdjustmentTarget).toBe('function');
    expect(typeof env.albert.finalizeTrayAdjustmentTarget).toBe('function');

    const snapEnvelope = JSON.parse(env.albert.getSequenceSnapshotInfo());
    expect(snapEnvelope.result).toMatchObject({
      hasProject: true,
      hasSequence: true,
      sequenceID: 'seq-1',
      sequenceName: 'Main Sequence',
      width: 1920,
      height: 1080,
      frameRate: 30,
      hasSelection: true,
      selectedCount: 1,
    });

    const markerEnvelope = JSON.parse(
      env.albert.executeValetTool(
        JSON.stringify({
          toolId: 'marker',
          variant: 'default',
          markerName: 'Beat 1',
          colorIndex: 2,
        }),
      ),
    );
    expect(markerEnvelope.result).toEqual({
      ok: true,
      toolId: 'marker',
      data: {
        target: 'sequence',
        timeSeconds: 10,
        colorIndex: 2,
      },
    });
    expect(env.getCreatedMarkers()).toHaveLength(1);
    expect(env.getCreatedMarkers()[0]).toMatchObject({
      time: 10,
      name: 'Beat 1',
      colorIndex: 2,
    });

    const captureEnvelope = JSON.parse(
      env.albert.captureTraySelection(JSON.stringify({ name: 'VM Tray' })),
    );
    expect(captureEnvelope.result.ok).toBe(true);
    expect(captureEnvelope.result.capture.name).toBe('VM Tray');
    expect(captureEnvelope.result.capture.clips).toHaveLength(1);
    expect(captureEnvelope.result.capture.clips[0]).toMatchObject({
      clipName: 'Hero Title',
      kind: 'mogrt',
    });

    const missingOutEnvelope = JSON.parse(env.albert.exportTrayPayloadToFile(JSON.stringify({})));
    expect(missingOutEnvelope.result).toMatchObject({
      ok: false,
      code: 'MISSING_OUTPUT_PATH',
    });

    const emptyTrayEnvelope = JSON.parse(
      env.albert.insertTraySelection(JSON.stringify({ tray: { clips: [] } })),
    );
    expect(emptyTrayEnvelope.result).toMatchObject({
      ok: false,
      code: 'EMPTY_TRAY',
    });

    const noDropBricksTrayEnvelope = JSON.parse(
      env.albert.dropBricksTray(JSON.stringify({ tray: { clips: [] } })),
    );
    expect(noDropBricksTrayEnvelope.result).toEqual({
      ok: true,
      dropped: false,
      insertedCount: 0,
      skippedClips: [],
      warnings: [],
    });
  });

  it('forwards Valet & Trays methods through hostApi and spills >32KB insertTraySelection/dropBricksTray payloads to temp file with cleanup', async () => {
    const g = globalThis as unknown as {
      __adobe_cep__?: {
        evalScript: (script: string, cb: (result: string) => void) => void;
      };
    };
    const prevCep = g.__adobe_cep__;
    const calledScripts: string[] = [];
    const seenTempFilesDuringCall: Array<{ path: string; content: string }> = [];
    let failNextInsert = false;
    let failNextDrop = false;

    const parseCallArg = (script: string, methodName: string): Record<string, unknown> | undefined => {
      const prefix = `$.albert.${methodName}(`;
      const idx = script.indexOf(prefix);
      if (idx < 0) return undefined;
      const inner = script.slice(idx + prefix.length, -1);
      if (!inner) return undefined;
      return JSON.parse(JSON.parse(inner) as string) as Record<string, unknown>;
    };

    g.__adobe_cep__ = {
      evalScript: (script: string, cb: (result: string) => void) => {
        calledScripts.push(script);
        if (script.includes('$.albert.initialize')) {
          cb(JSON.stringify({ result: { ok: true, hostVersion: EXPECTED_HOST_VERSION, jsxStamp: '' } }));
          return;
        }
        if (script.includes('$.albert.getSequenceSnapshotInfo')) {
          const snap: SequenceSnapshotInfo = {
            hasProject: true,
            hasSequence: true,
            sequenceID: 'seq-9',
            sequenceName: 'Edit',
            width: 1920,
            height: 1080,
            frameRate: 29.97,
            pixelAspectNum: 1,
            pixelAspectDen: 1,
            projectPath: 'D:\\Demo.prproj',
            playheadTicks: '254016000000',
            playheadSeconds: 1,
            hasSelection: true,
            selectedCount: 2,
          };
          cb(JSON.stringify({ result: snap }));
          return;
        }
        if (script.includes('$.albert.executeValetTool')) {
          const res: ValetToolExecResult = {
            ok: true,
            toolId: 'marker',
            data: { target: 'sequence', timeSeconds: 1, colorIndex: 4 },
          };
          cb(JSON.stringify({ result: res }));
          return;
        }
        if (script.includes('$.albert.captureTraySelection')) {
          const arg = parseCallArg(script, 'captureTraySelection');
          const sampleCapture = {
            id: 'tray-1',
            name: 'Tray 1',
            folder: '',
            host: 'PPRO' as const,
            savedStartTicks: '0',
            totalDurationTicks: '254016000000',
            videoClipCount: 1,
            audioClipCount: 0,
            defaultInsertOptions: {
              action: 'insert' as const,
              alignAt: 'playhead' as const,
              durationMode: 'saved' as const,
              trackPlacement: 'relative' as const,
              collisionMode: 'stack-up' as const,
            },
            clips: [],
          };
          if (typeof arg?.outputFilePath === 'string' && arg.outputFilePath) {
            fs.writeFileSync(arg.outputFilePath, JSON.stringify(sampleCapture), 'utf8');
            const fileRes: TrayCaptureHostResult = {
              ok: true,
              outputFilePath: String(arg.outputFilePath),
              clipCount: 1,
              videoClipCount: 1,
              audioClipCount: 0,
              totalDurationTicks: '254016000000',
              savedStartTicks: '0',
            };
            cb(JSON.stringify({ result: fileRes }));
            return;
          }
          cb(JSON.stringify({ result: { ok: true, capture: sampleCapture } }));
          return;
        }
        if (script.includes('$.albert.exportTrayPayloadToFile')) {
          const arg = parseCallArg(script, 'exportTrayPayloadToFile');
          const res: TrayCaptureHostResult = {
            ok: true,
            outputFilePath: String(arg?.outputFilePath ?? ''),
            clipCount: 2,
            videoClipCount: 1,
            audioClipCount: 1,
            totalDurationTicks: '508032000000',
            savedStartTicks: '0',
          };
          cb(JSON.stringify({ result: res }));
          return;
        }
        if (script.includes('$.albert.insertTraySelection')) {
          const arg = parseCallArg(script, 'insertTraySelection');
          if (typeof arg?.trayFilePath === 'string' && fs.existsSync(arg.trayFilePath)) {
            seenTempFilesDuringCall.push({
              path: arg.trayFilePath,
              content: fs.readFileSync(arg.trayFilePath, 'utf8'),
            });
          }
          if (failNextInsert) {
            cb(JSON.stringify({ error: 'Simulated Premiere failure' }));
            return;
          }
          const res: TrayInsertHostResult = {
            ok: true,
            mode: 'insert',
            insertedCount: 1,
            skippedClips: [],
            warnings: [],
          };
          cb(JSON.stringify({ result: res }));
          return;
        }
        if (script.includes('$.albert.dropBricksTray')) {
          const arg = parseCallArg(script, 'dropBricksTray');
          if (typeof arg?.trayFilePath === 'string' && fs.existsSync(arg.trayFilePath)) {
            seenTempFilesDuringCall.push({
              path: arg.trayFilePath,
              content: fs.readFileSync(arg.trayFilePath, 'utf8'),
            });
          }
          if (failNextDrop) {
            cb(JSON.stringify({ error: 'Simulated Bricks drop failure' }));
            return;
          }
          const res: TrayInsertHostResult & { dropped?: boolean } = {
            ok: true,
            dropped: true,
            mode: 'insert',
            insertedCount: 1,
            skippedClips: [],
            warnings: [],
          };
          cb(JSON.stringify({ result: res }));
          return;
        }
        cb(JSON.stringify({ result: {} }));
      },
    };

    try {
      const snapRes = await hostApi.getSequenceSnapshotInfo();
      expect(snapRes.sequenceID).toBe('seq-9');
      expect(snapRes.selectedCount).toBe(2);

      const valetRes = await hostApi.executeValetTool({
        toolId: 'marker',
        variant: 'default',
        placement: 'above-selection',
        markerColorIndex: 4,
      });
      expect(valetRes).toEqual({
        ok: true,
        toolId: 'marker',
        data: { target: 'sequence', timeSeconds: 1, colorIndex: 4 },
      });

      const inlineCap = await hostApi.captureTraySelection();
      expect(inlineCap.ok).toBe(true);
      expect(inlineCap.capture?.id).toBe('tray-1');

      const fileCap = await hostApi.exportTrayPayloadToFile({ outputFilePath: 'D:\\Temp\\tray.json' });
      expect(fileCap.ok).toBe(true);
      expect(fileCap.outputFilePath).toBe('D:\\Temp\\tray.json');
      expect(fileCap.clipCount).toBe(2);

      // Normal payload <= 32KB passes inline without spilling to temp file
      const smallTray = {
        savedStartTicks: '0',
        clips: [
          {
            id: 'c1',
            clipName: 'Small Clip',
            kind: 'video' as const,
            isAudio: false,
            startOffsetTicks: '0',
            durationTicks: '254016000000',
            inPointTicks: '0',
            outPointTicks: '254016000000',
            videoTrackOffset: 0,
            audioTrackOffset: 0,
            mediaPath: 'D:\\Media\\clip.mp4',
            effects: [],
          },
        ],
      };
      const smallInsert = await hostApi.insertTraySelection({
        tray: smallTray,
        options: { alignAt: 'playhead' },
        profileName: 'Default',
      });
      expect(smallInsert).toEqual({
        ok: true,
        mode: 'insert',
        insertedCount: 1,
        skippedClips: [],
        warnings: [],
      });
      expect(seenTempFilesDuringCall).toHaveLength(0);
      const smallScript = calledScripts.find((s) => s.includes('$.albert.insertTraySelection'))!;
      const smallArg = parseCallArg(smallScript, 'insertTraySelection');
      expect(smallArg?.trayFilePath).toBeUndefined();
      expect(smallArg?.tray).toEqual(smallTray);

      // Large payload > 32768 chars spills cleanly to temp file in os.tmpdir() and deletes afterward
      const largeClipName = 'X'.repeat(34000);
      const largeTray = {
        ...smallTray,
        clips: [{ ...smallTray.clips[0], clipName: largeClipName }],
      };
      expect(JSON.stringify(largeTray).length).toBeGreaterThan(32768);

      const largeInsert = await hostApi.insertTraySelection({
        tray: largeTray,
        options: { alignAt: 'selection-start', collisionMode: 'stack-up' },
        profileName: 'Work',
        syntheticPathsByKey: { adjustment: 'D:\\Synth\\adj.prproj' },
      });
      expect(largeInsert.ok).toBe(true);
      expect(seenTempFilesDuringCall).toHaveLength(1);
      const tmpRecord = seenTempFilesDuringCall[0];
      expect(path.dirname(tmpRecord.path)).toBe(os.tmpdir());
      expect(JSON.parse(tmpRecord.content)).toEqual(largeTray);
      expect(fs.existsSync(tmpRecord.path)).toBe(false);

      const largeScript = calledScripts
        .filter((s) => s.includes('$.albert.insertTraySelection'))
        .at(-1)!;
      const largeArg = parseCallArg(largeScript, 'insertTraySelection');
      expect(largeArg).toEqual({
        trayFilePath: tmpRecord.path,
        deleteTempFile: true,
        options: { alignAt: 'selection-start', collisionMode: 'stack-up' },
        profileName: 'Work',
        syntheticPathsByKey: { adjustment: 'D:\\Synth\\adj.prproj' },
      });

      // Temp file is also cleaned up if Premiere returns an error
      failNextInsert = true;
      await expect(
        hostApi.insertTraySelection({
          tray: largeTray,
        }),
      ).rejects.toThrow('Simulated Premiere failure');
      expect(seenTempFilesDuringCall).toHaveLength(2);
      expect(fs.existsSync(seenTempFilesDuringCall[1].path)).toBe(false);
      failNextInsert = false;

      // packagedMogrtPathsByKey forwards on both inline (<=32KB) and spilled (>32KB) insertTraySelection
      const pkgMap = { c1: 'D:\\Cache\\mogrts\\simple-shapes-1-deadbeef.mogrt' };
      const synthMap = { c2: 'D:\\Cache\\synthetic\\adj-aeg1234.prproj' };
      await hostApi.insertTraySelection({
        tray: smallTray,
        options: { alignAt: 'transition-cut' },
        packagedMogrtPathsByKey: pkgMap,
        syntheticPathsByKey: synthMap,
      });
      const pkgInlineScript = calledScripts
        .filter((s) => s.includes('$.albert.insertTraySelection'))
        .at(-1)!;
      const pkgInlineArg = parseCallArg(pkgInlineScript, 'insertTraySelection');
      expect(pkgInlineArg?.packagedMogrtPathsByKey).toEqual(pkgMap);
      expect(pkgInlineArg?.syntheticPathsByKey).toEqual(synthMap);
      expect(pkgInlineArg?.trayFilePath).toBeUndefined();

      const pkgLargeInsert = await hostApi.insertTraySelection({
        tray: largeTray,
        options: { alignAt: 'transition-cut' },
        packagedMogrtPathsByKey: pkgMap,
        syntheticPathsByKey: synthMap,
      });
      expect(pkgLargeInsert.ok).toBe(true);
      expect(seenTempFilesDuringCall).toHaveLength(3);
      expect(fs.existsSync(seenTempFilesDuringCall[2].path)).toBe(false);
      const pkgLargeScript = calledScripts
        .filter((s) => s.includes('$.albert.insertTraySelection'))
        .at(-1)!;
      const pkgLargeArg = parseCallArg(pkgLargeScript, 'insertTraySelection');
      expect(pkgLargeArg).toEqual({
        trayFilePath: seenTempFilesDuringCall[2].path,
        deleteTempFile: true,
        options: { alignAt: 'transition-cut' },
        syntheticPathsByKey: synthMap,
        packagedMogrtPathsByKey: pkgMap,
      });

      // dropBricksTray inline <= 32KB forwards tray, options, syntheticPathsByKey, and packagedMogrtPathsByKey without temp file
      const smallDrop = await hostApi.dropBricksTray({
        tray: smallTray,
        options: { action: 'insert', alignAt: 'transition-cut' },
        profileName: 'Transitions',
        syntheticPathsByKey: synthMap,
        packagedMogrtPathsByKey: pkgMap,
      });
      expect(smallDrop).toEqual({
        ok: true,
        dropped: true,
        mode: 'insert',
        insertedCount: 1,
        skippedClips: [],
        warnings: [],
      });
      expect(seenTempFilesDuringCall).toHaveLength(3);
      const smallDropScript = calledScripts
        .filter((s) => s.includes('$.albert.dropBricksTray'))
        .at(-1)!;
      const smallDropArg = parseCallArg(smallDropScript, 'dropBricksTray');
      expect(smallDropArg).toEqual({
        tray: smallTray,
        options: { action: 'insert', alignAt: 'transition-cut' },
        profileName: 'Transitions',
        syntheticPathsByKey: synthMap,
        packagedMogrtPathsByKey: pkgMap,
      });

      // dropBricksTray > 32KB spills tray to temp file, forwards packagedMogrtPathsByKey/syntheticPathsByKey, and deletes temp file
      const largeDrop = await hostApi.dropBricksTray({
        tray: largeTray,
        options: { action: 'insert', alignAt: 'transition-cut' },
        profileName: 'Transitions',
        syntheticPathsByKey: synthMap,
        packagedMogrtPathsByKey: pkgMap,
        exactCurve: true,
      });
      expect(largeDrop.ok).toBe(true);
      expect(largeDrop.dropped).toBe(true);
      expect(seenTempFilesDuringCall).toHaveLength(4);
      const dropTmpRecord = seenTempFilesDuringCall[3];
      expect(path.dirname(dropTmpRecord.path)).toBe(os.tmpdir());
      expect(JSON.parse(dropTmpRecord.content)).toEqual(largeTray);
      expect(fs.existsSync(dropTmpRecord.path)).toBe(false);

      const largeDropScript = calledScripts
        .filter((s) => s.includes('$.albert.dropBricksTray'))
        .at(-1)!;
      const largeDropArg = parseCallArg(largeDropScript, 'dropBricksTray');
      expect(largeDropArg).toEqual({
        trayFilePath: dropTmpRecord.path,
        deleteTempFile: true,
        options: { action: 'insert', alignAt: 'transition-cut' },
        profileName: 'Transitions',
        syntheticPathsByKey: synthMap,
        packagedMogrtPathsByKey: pkgMap,
        exactCurve: true,
      });

      // dropBricksTray temp file is also cleaned up on error
      failNextDrop = true;
      await expect(
        hostApi.dropBricksTray({
          tray: largeTray,
          packagedMogrtPathsByKey: pkgMap,
        }),
      ).rejects.toThrow('Simulated Bricks drop failure');
      expect(seenTempFilesDuringCall).toHaveLength(5);
      expect(fs.existsSync(seenTempFilesDuringCall[4].path)).toBe(false);
    } finally {
      g.__adobe_cep__ = prevCep;
    }
  });

  it('escapes U+2028/U+2029 in evalJsxOnce, spills >24576 escaped payloads, auto-captures effects/trays via temp files, and normalizes/falls back file dialogs', async () => {
    const g = globalThis as Record<string, unknown>;
    const prevCep = g.__adobe_cep__;
    const prevGlobalCep = g.cep;
    const sentScripts: string[] = [];
    const seenPayloadFiles: string[] = [];
    const seenFxCaptureFiles: string[] = [];
    const seenTrayCaptureFiles: string[] = [];
    let dialogFallbackCalls: Array<Record<string, unknown>> = [];

    function extractCallArg(script: string, method: string): Record<string, unknown> | undefined {
      const prefix = `$.albert.${method}(`;
      const idx = script.indexOf(prefix);
      if (idx < 0) return undefined;
      const inner = script.slice(idx + prefix.length, -1).trim();
      if (!inner) return undefined;
      return JSON.parse(JSON.parse(inner) as string) as Record<string, unknown>;
    }

    try {
      g.__adobe_cep__ = {
        evalScript: (script: string, cb: (res: string) => void) => {
          sentScripts.push(script);
          if (script.includes('$.albert.initialize')) {
            cb(JSON.stringify({ result: { ok: true, hostVersion: EXPECTED_HOST_VERSION, jsxStamp: '' } }));
            return;
          }
          if (script.includes('$.albert.captureClipEffectsPreset(')) {
            const arg = extractCallArg(script, 'captureClipEffectsPreset');
            const outPath = String(arg?.outputFilePath ?? '');
            seenFxCaptureFiles.push(outPath);
            fs.writeFileSync(
              outPath,
              JSON.stringify({
                components: [
                  {
                    displayName: 'Motion',
                    matchName: 'AE.ADBE Motion',
                    effectKind: 'intrinsic',
                    mediaType: 'video',
                    params: [],
                  },
                ],
              }),
              'utf8',
            );
            cb(JSON.stringify({ result: { outputFilePath: outPath, componentCount: 1 } }));
            return;
          }
          if (script.includes('$.albert.captureTraySelection(')) {
            const arg = extractCallArg(script, 'captureTraySelection');
            const outPath = String(arg?.outputFilePath ?? '');
            seenTrayCaptureFiles.push(outPath);
            fs.writeFileSync(
              outPath,
              JSON.stringify({
                id: 'tray-auto-tmp',
                name: 'Auto Tmp Tray',
                folder: '',
                host: 'PPRO',
                savedStartTicks: '0',
                totalDurationTicks: '0',
                videoClipCount: 0,
                audioClipCount: 0,
                defaultInsertOptions: {
                  action: 'insert',
                  alignAt: 'playhead',
                  durationMode: 'saved',
                  trackPlacement: 'relative',
                  collisionMode: 'stack-up',
                },
                clips: [],
              }),
              'utf8',
            );
            cb(JSON.stringify({ result: { ok: true, outputFilePath: outPath, clipCount: 0 } }));
            return;
          }
          if (script.includes('$.albert.applyEffectPayloadFile(')) {
            const arg = extractCallArg(script, 'applyEffectPayloadFile');
            const fp = String(arg?.filePath ?? '');
            if (fp) seenPayloadFiles.push(fp);
            cb(JSON.stringify({ result: { appliedComponents: 1, skippedComponents: [], updatedParams: 2 } }));
            return;
          }
          if (script.includes('$.albert.pickFileDialog(')) {
            const arg = extractCallArg(script, 'pickFileDialog');
            if (arg) dialogFallbackCalls.push(arg);
            cb(
              JSON.stringify({
                result: {
                  path: arg?.allowMultiple ? 'C:\\Picked\\first.md' : 'file:///C:/Picked/single.prfpset',
                  paths: arg?.allowMultiple
                    ? ['file:///C:/Picked/first%20file.md', 'C:\\Picked\\second.md']
                    : ['file:///C:/Picked/single.prfpset'],
                },
              }),
            );
            return;
          }
          cb(
            JSON.stringify({
              result: {
                ok: true,
                mode: 'insert',
                insertedCount: 0,
                skippedClips: [],
                warnings: [],
              },
            }),
          );
        },
      };

      // 1. U+2028 / U+2029 escaped before evalScript reaches ExtendScript
      await hostApi.setPropertyValue({
        paramIndex: 0,
        paramName: 'Text',
        kind: 'text',
        value: 'Line1\u2028Line2\u2029End',
      });
      const textScript = sentScripts.find((s) => s.includes('$.albert.setPropertyValue('))!;
      expect(textScript).toBeTruthy();
      expect(textScript.includes('\u2028')).toBe(false);
      expect(textScript.includes('\u2029')).toBe(false);
      expect(textScript).toContain('\\\\u2028');
      expect(textScript).toContain('\\\\u2029');

      // 2. Backslash-heavy 14KB raw payload exceeds 24576 once double-escaped -> spills applyEffectPayloadFile!
      const backslashRich = '\\'.repeat(7000); // JSON.stringify = 14002 chars, double-escaped = ~28000 > 24576!
      const applyHeavyRes = await hostApi.applyEffectStackPreset({
        components: [
          {
            displayName: 'Motion',
            matchName: 'AE.ADBE Motion',
            effectKind: 'videoEffect',
            mediaType: 'video',
            params: [
              {
                paramIndex: 0,
                displayName: 'Source Text',
                kind: 'opaque',
                value: backslashRich,
              },
            ],
          },
        ],
      });
      expect(applyHeavyRes).toEqual({ appliedComponents: 1, skippedComponents: [], updatedParams: 2 });
      expect(seenPayloadFiles).toHaveLength(1);
      expect(fs.existsSync(seenPayloadFiles[0])).toBe(false);

      // 3. Auto temp outputFilePath + readback + cleanup on captureClipEffectsPreset & captureTraySelection
      const fxCap = await hostApi.captureClipEffectsPreset({ clipNodeId: 'c1', componentIndices: [0] });
      expect(fxCap.components).toHaveLength(1);
      expect(seenFxCaptureFiles).toHaveLength(1);
      expect(fs.existsSync(seenFxCaptureFiles[0])).toBe(false);

      const trayCap = await hostApi.captureTraySelection({ name: 'Big Tray' });
      expect(trayCap.ok).toBe(true);
      expect(trayCap.capture?.id).toBe('tray-auto-tmp');
      expect(seenTrayCaptureFiles).toHaveLength(1);
      expect(fs.existsSync(seenTrayCaptureFiles[0])).toBe(false);

      // 4. pickLocalFilesDialog / Async / pickPrfpsetFileDialog URI normalization + err=0 Cancel + err!=0 fallback
      g.cep = {
        fs: {
          showOpenDialogEx: () => ({
            err: 0,
            data: ['file:///C:/Users/Editor/My%20Presets/cool.mogrt'],
          }),
        },
      };
      expect(pickLocalFilesDialog('Pick', ['mogrt'], false)).toEqual([
        'C:\\Users\\Editor\\My Presets\\cool.mogrt',
      ]);
      await expect(
        pickLocalFilesDialogAsync({ title: 'Pick Async', fileTypes: ['mogrt'], allowMultiple: false }),
      ).resolves.toEqual(['C:\\Users\\Editor\\My Presets\\cool.mogrt']);

      // User cancel (err === 0, data: []) must NOT fall back to pickFileDialog
      dialogFallbackCalls = [];
      g.cep = {
        fs: {
          showOpenDialogEx: () => ({ err: 0, data: [] }),
        },
      };
      await expect(
        pickLocalFilesDialogAsync({ title: 'Cancelled', fileTypes: ['md'], allowMultiple: true }),
      ).resolves.toEqual([]);
      await expect(pickPrfpsetFileDialog()).resolves.toBeNull();
      expect(dialogFallbackCalls).toHaveLength(0);

      // Error (err !== 0) or missing cep.fs DOES fall back to pickFileDialog with allowMultiple
      g.cep = {
        fs: {
          showOpenDialogEx: () => ({ err: 1, data: [] }),
        },
      };
      await expect(
        pickLocalFilesDialogAsync({ title: 'Multi Fallback', fileTypes: ['md'], allowMultiple: true }),
      ).resolves.toEqual(['C:\\Picked\\first file.md', 'C:\\Picked\\second.md']);
      expect(dialogFallbackCalls[0]).toMatchObject({ allowMultiple: true });

      g.cep = undefined;
      await expect(pickPrfpsetFileDialog()).resolves.toBe('C:\\Picked\\single.prfpset');
      expect(dialogFallbackCalls[1]).toMatchObject({ allowMultiple: false });

      // 5. file://localhost/ drive URIs and UNC file://server/share/ paths normalize cleanly; thrown showOpenDialogEx falls back
      g.cep = {
        fs: {
          showOpenDialogEx: () => ({
            err: 0,
            data: ['file://localhost/D:/Work/My%20Presets/cool.prfpset', 'file://nas-box/Share/Sub%20Dir/b.md'],
          }),
        },
      };
      expect(pickLocalFilesDialog('Localhost + UNC', ['prfpset', 'md'], true)).toEqual([
        'D:\\Work\\My Presets\\cool.prfpset',
        '\\\\nas-box\\Share\\Sub Dir\\b.md',
      ]);

      dialogFallbackCalls = [];
      g.cep = {
        fs: {
          showOpenDialogEx: () => {
            throw new Error('Host dialog crashed');
          },
        },
      };
      await expect(pickPrfpsetFileDialog()).resolves.toBe('C:\\Picked\\single.prfpset');
      expect(dialogFallbackCalls).toHaveLength(1);

      // 6. Auto temp file cleanup runs even when JSON.parse fails on corrupted captured file
      let badCapFile = '';
      const cepMock = g.__adobe_cep__ as {
        evalScript: (script: string, cb: (res: string) => void) => void;
      };
      const prevEvalScript = cepMock.evalScript;
      cepMock.evalScript = (script: string, cb: (res: string) => void) => {
        const argMatch = /\(([\s\S]*)\)$/.exec(script);
        const rawArg = argMatch && argMatch[1] ? JSON.parse(JSON.parse(argMatch[1])) : {};
        if (script.startsWith('$.albert.captureTraySelection(') && rawArg?.outputFilePath) {
          badCapFile = rawArg.outputFilePath;
          fs.writeFileSync(badCapFile, '{corrupt-json', 'utf8');
          cb(JSON.stringify({ result: { ok: true, outputFilePath: badCapFile } }));
          return;
        }
        return prevEvalScript(script, cb);
      };
      await expect(hostApi.captureTraySelection({ name: 'Corrupt Cap' })).rejects.toThrow();
      expect(badCapFile).toBeTruthy();
      expect(fs.existsSync(badCapFile)).toBe(false);
    } finally {
      g.__adobe_cep__ = prevCep;
      g.cep = prevGlobalCep;
    }
  });
});
