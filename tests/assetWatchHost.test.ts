import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

function makeClip(nodeId: string, name: string, startTicks: string) {
  const clip = {
    nodeId,
    name,
    start: { ticks: startTicks },
    end: { ticks: String(Number(startTicks) + 1000) },
    selected: false,
    removed: false,
    setSelected(value: boolean) {
      clip.selected = value;
    },
    remove() {
      clip.removed = true;
    },
  };
  return clip;
}

function loadHost() {
  const jsxCode = fs.readFileSync(path.resolve(import.meta.dirname, '..', 'dist', 'jsx', 'albert-ppro.jsx'), 'utf8');
  const v1 = makeClip('v1', 'Existing', '0');
  const v2 = makeClip('v2', 'Glitch Transition 01', '5000');
  const a2 = makeClip('a2', 'Glitch Transition 01', '5000');
  const list = (items: ReturnType<typeof makeClip>[]) => Object.assign([...items], { numItems: items.length });
  const seq = {
    sequenceID: 'seq-1',
    videoTracks: Object.assign([{ clips: list([v1, v2]) }], { numTracks: 1 }),
    audioTracks: Object.assign([{ clips: list([a2]) }], { numTracks: 1 }),
    getSelection: () => [],
  };
  const sandbox: Record<string, unknown> = {
    $: {},
    Time: class {},
    app: { enableQE: () => {}, project: { activeSequence: seq } },
    qe: { project: { getActiveSequence: () => ({}) } },
    ExternalObject: class {},
    CSXSEvent: class {
      dispatch() {}
    },
  };
  vm.runInNewContext(jsxCode, sandbox);
  const albert = (sandbox.$ as { albert: Record<string, (arg?: string) => string> }).albert;
  return { albert, v1, v2, a2 };
}

describe('asset watch host actions', () => {
  it('lists every clip with its track, kind and id', () => {
    const { albert } = loadHost();
    const res = JSON.parse(albert.listSequenceClips()).result;
    expect(res.hasSequence).toBe(true);
    expect(res.sequenceId).toBe('seq-1');
    expect(res.clips.map((c: { nodeId: string; track: string; kind: string }) => `${c.nodeId}:${c.track}:${c.kind}`)).toEqual([
      'v1:V1:video',
      'v2:V1:video',
      'a2:A1:audio',
    ]);
  });

  it('selects exactly the requested clips and deselects the rest', () => {
    const { albert, v1, v2, a2 } = loadHost();
    v1.selected = true;
    const res = JSON.parse(albert.selectClipsByNodeIds(JSON.stringify({ nodeIds: ['v2', 'a2'] }))).result;
    expect(res.selected).toBe(2);
    expect([v1.selected, v2.selected, a2.selected]).toEqual([false, true, true]);
  });

  it('removes only the requested clips', () => {
    const { albert, v1, v2, a2 } = loadHost();
    const res = JSON.parse(albert.removeClipsByNodeIds(JSON.stringify({ nodeIds: ['v2', 'a2'] }))).result;
    expect(res.removed).toBe(2);
    expect([v1.removed, v2.removed, a2.removed]).toEqual([false, true, true]);
  });

  it('reports no sequence instead of throwing when none is active', () => {
    const jsxCode = fs.readFileSync(path.resolve(import.meta.dirname, '..', 'dist', 'jsx', 'albert-ppro.jsx'), 'utf8');
    const sandbox: Record<string, unknown> = {
      $: {},
      Time: class {},
      app: { enableQE: () => {}, project: { activeSequence: null } },
      qe: {},
      ExternalObject: class {},
      CSXSEvent: class {
        dispatch() {}
      },
    };
    vm.runInNewContext(jsxCode, sandbox);
    const albert = (sandbox.$ as { albert: Record<string, (arg?: string) => string> }).albert;
    expect(JSON.parse(albert.listSequenceClips()).result).toEqual({ hasSequence: false, sequenceId: '', clips: [] });
  });
});

describe('freeSourceTracks', () => {
  const load = (project: Record<string, unknown>, views: Record<string, string>) => {
    const jsxCode = fs.readFileSync(path.resolve(import.meta.dirname, '..', 'dist', 'jsx', 'albert-ppro.jsx'), 'utf8');
    const calls: Array<[string, unknown[]]> = [];
    const sandbox: Record<string, unknown> = {
      $: {},
      Time: class {},
      app: {
        enableQE: () => {},
        project,
        getProjectViewIDs: () => Object.keys(views),
        getProjectFromViewID: (id: string) => ({ documentID: views[id] }),
        setProjectViewSelection: (items: unknown[], id: string) => {
          calls.push([id, [...items]]);
          return true;
        },
      },
      ExternalObject: class {},
      CSXSEvent: class {
        dispatch() {}
      },
    };
    vm.runInNewContext(jsxCode, sandbox);
    const { albert } = sandbox.$ as { albert: Record<string, () => string> };
    return { result: JSON.parse(albert.freeSourceTracks()).result, calls };
  };

  it('selects the sequence and then nothing, only in views of the active project', () => {
    const projectItem = { name: 'Seq' };
    const { result, calls } = load({ documentID: 'p1', activeSequence: { projectItem } }, { a: 'p1', b: 'p2' });
    expect(result).toEqual({ ok: true });
    expect(calls).toEqual([['a', [projectItem]], ['a', []]]);
  });

  it('changes nothing without an active sequence', () => {
    const { result, calls } = load({ documentID: 'p1', activeSequence: null }, { a: 'p1' });
    expect(result).toEqual({ ok: false });
    expect(calls).toEqual([]);
  });
});

describe('insertMedia without sound', () => {
  function load(audioTracks: number) {
    const jsxCode = fs.readFileSync(path.resolve(import.meta.dirname, '..', 'dist', 'jsx', 'albert-ppro.jsx'), 'utf8');
    const item = { nodeId: 'item', type: 1, name: 'clip.mp4', getMediaPath: () => 'C:\\clip.mp4' };
    const clip = (nodeId: string, start: number, end: number, projectItem: unknown) => ({
      nodeId,
      projectItem,
      start: { ticks: String(start * 1000), seconds: start },
      end: { ticks: String(end * 1000), seconds: end },
      removed: false,
      remove() {
        this.removed = true;
      },
    });
    type Clip = ReturnType<typeof clip>;
    const track = (clips: Clip[]) => ({ clips: Object.assign(clips, { numItems: clips.length }) });
    const push = (t: ReturnType<typeof track>, c: Clip) => {
      t.clips.push(c);
      t.clips.numItems = t.clips.length;
    };
    // The user already has the same file here, and the insert cuts it in two.
    const old = clip('old', 0, 20, item);
    const audio = Array.from({ length: audioTracks }, () => track([])) as ReturnType<typeof track>[] & { numTracks: number };
    push(audio[0], old);
    audio.numTracks = audioTracks;
    const video = Object.assign([track([])], { numTracks: 1 });
    const seq = {
      videoTracks: video,
      audioTracks: audio,
      getPlayerPosition: () => ({ ticks: '5000', seconds: 5 }),
      insertClip: (_item: unknown, _pos: unknown, v: number, a: number) => {
        push(video[v], clip('newV', 5, 10, item));
        push(audio[a], clip('newA', 5, 10, item));
        push(audio[0], clip('oldRight', 10, 25, item));
        return true;
      },
    };
    const bin = { type: 2, name: 'Albert Files', children: Object.assign([item], { numItems: 1 }) };
    const removedTracks: number[] = [];
    const sandbox: Record<string, unknown> = {
      $: {},
      Time: class {},
      ProjectItemType: { BIN: 2 },
      app: { enableQE: () => {}, project: { activeSequence: seq, rootItem: { children: Object.assign([bin], { numItems: 1 }) } } },
      qe: {
        project: {
          getActiveSequence: () => ({
            addTracks: () => {
              audio.push(track([]));
              audio.numTracks = audio.length;
            },
            removeAudioTrack: (i: number) => removedTracks.push(i),
          }),
        },
      },
      ExternalObject: class {},
      CSXSEvent: class {
        dispatch() {}
      },
    };
    vm.runInNewContext(jsxCode, sandbox);
    const { albert } = sandbox.$ as { albert: Record<string, (arg: string) => string> };
    const insert = (withAudio: boolean) => {
      const res = JSON.parse(albert.insertMedia(JSON.stringify({ filePath: 'C:\\clip.mp4', kind: 'video', withAudio })));
      expect(res.result).toEqual({ ok: true });
      const all = [...video, ...audio].flatMap((t) => [...t.clips]);
      return all.filter((c) => c.removed).map((c) => c.nodeId);
    };
    return { insert, removedTracks };
  }

  it('removes only the sound it inserted, never the clips of the user', () => {
    const { insert, removedTracks } = load(2);
    expect(insert(false)).toEqual(['newA']);
    expect(removedTracks).toEqual([]);
  });

  it('also removes the track it had to create for that sound', () => {
    const { insert, removedTracks } = load(1);
    expect(insert(false)).toEqual(['newA']);
    expect(removedTracks).toEqual([1]);
  });

  it('keeps the sound when asked to', () => {
    const { insert, removedTracks } = load(1);
    expect(insert(true)).toEqual([]);
    expect(removedTracks).toEqual([]);
  });
});
