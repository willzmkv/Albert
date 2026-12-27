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
