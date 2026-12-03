import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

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
          1: {
            getValue: () => scaleValue,
            setValue: (v: number) => {
              scaleValue = v;
            },
          },
        },
      },
    },
    getMGTComponent: () => ({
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
    }),
    remove: () => {},
  };

  const insertedCalls: Array<{ path: string; ticks: string; v: number; a: number }> = [];
  const addedTracks: Array<{ v: number; a: number }> = [];
  let undoCount = 0;

  const activeSequence = {
    sequenceID: 'seq-1',
    name: 'Main Sequence',
    frameSizeHorizontal: 1920,
    frameSizeVertical: 1080,
    timebase: String(Math.round(TICKS_PER_SEC / 30)),
    getPlayerPosition: () => makeTime(10),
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
    getScale: () => scaleValue,
    getTextJson: () => JSON.parse(textJson),
    getColorArr: () => colorArr,
    getClipEndSec: () => mockClip.end.seconds,
    getUndoCount: () => undoCount,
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
});
