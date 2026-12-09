import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeValetToolAction } from '../src/jsx/valetToolsHost';

const TICKS = 254016000000;
const time = (sec: number) => ({ seconds: sec, ticks: String(Math.round(sec * TICKS)) });
const items = <T,>(arr: T[]) => Object.defineProperty(arr, 'numItems', { get: () => arr.length, enumerable: false });

const run = (opts: Record<string, unknown>) => executeValetToolAction(JSON.stringify(opts)) as any;

afterEach(() => {
  delete (globalThis as any).app;
  delete (globalThis as any).qe;
  delete (globalThis as any).Time;
});

function installApp(project: any, extra: Record<string, unknown> = {}) {
  (globalThis as any).app = { enableQE: () => undefined, project, ...extra };
  (globalThis as any).Time = class {
    ticks = '0';
    seconds = 0;
  };
}

describe('valet tool: new-seq', () => {
  const seqOf = (id: string, w = 1920, h = 1080): any => {
    const settings: any = { videoFrameWidth: w, videoFrameHeight: h };
    return {
      sequenceID: id,
      name: id,
      getSettings: () => settings,
      setSettings: vi.fn((s: any) => Object.assign(settings, s)),
      settings,
    };
  };

  it('fails without a project', () => {
    installApp(null);
    expect(run({ toolId: 'new-seq' })).toMatchObject({ ok: false, code: 'NO_PROJECT' });
  });

  it('creates a sequence from the selected project items and activates it', () => {
    const created = seqOf('from-clips');
    const project: any = {
      activeSequence: seqOf('old'),
      sequences: items([]),
      createNewSequenceFromClips: vi.fn(() => created),
      rootItem: {},
    };
    installApp(project, { getCurrentProjectViewSelection: () => items([{ name: 'clip' }]) });
    const res = run({ toolId: 'new-seq', name: 'Minha Seq' });
    expect(res).toMatchObject({ ok: true, data: { sequenceID: 'from-clips', width: 1920, height: 1080 } });
    expect(project.createNewSequenceFromClips).toHaveBeenCalledWith('Minha Seq', expect.anything());
    expect(project.activeSequence).toBe(created);
    expect(created.name).toBe('Minha Seq');
  });

  it('retries into the root item when the first attempt returns nothing', () => {
    const created = seqOf('root-seq');
    const project: any = {
      activeSequence: null,
      sequences: items([]),
      createNewSequenceFromClips: vi.fn((_n: string, _sel: unknown, parent?: unknown) => (parent ? created : null)),
      rootItem: { name: 'root' },
    };
    installApp(project, { getCurrentProjectViewSelection: () => items([{}]) });
    expect(run({ toolId: 'new-seq' }).data.sequenceID).toBe('root-seq');
    expect(project.createNewSequenceFromClips).toHaveBeenCalledTimes(2);
  });

  it('clones the active sequence when nothing is selected, finding the clone that Premiere only reports as true', () => {
    const active = seqOf('active');
    const clone = seqOf('active-copy');
    const project: any = { activeSequence: active, sequences: items([active]) };
    active.clone = vi.fn(() => {
      project.sequences.push(clone);
      return true; // newer hosts return a boolean and the new sequence shows up in the project
    });
    installApp(project);
    const res = run({ toolId: 'new-seq' });
    expect(res.ok).toBe(true);
    expect(res.data.sequenceID).toBe('active-copy');
    expect(project.activeSequence).toBe(clone);
  });

  it('accepts a clone that becomes the active sequence', () => {
    const active = seqOf('active');
    const clone = seqOf('clone-2');
    const project: any = { activeSequence: active, sequences: items([active]) };
    active.clone = () => {
      project.activeSequence = clone;
      return true;
    };
    installApp(project);
    expect(run({ toolId: 'new-seq' }).data.sequenceID).toBe('clone-2');
  });

  it('falls back to QE newSequence, then to createNewSequence, then reports failure', () => {
    const viaQe = seqOf('qe-seq');
    const project: any = { activeSequence: null, sequences: items([]) };
    (globalThis as any).qe = { project: { newSequence: vi.fn(() => { project.activeSequence = viaQe; }) } };
    installApp(project);
    expect(run({ toolId: 'new-seq', presetPath: 'C:/presets/p.sqpreset' }).data.sequenceID).toBe('qe-seq');
    expect((globalThis as any).qe.project.newSequence).toHaveBeenCalledWith('Nova Sequência', 'C:/presets/p.sqpreset');

    delete (globalThis as any).qe;
    const viaDom = seqOf('dom-seq');
    installApp({ activeSequence: null, sequences: items([]), createNewSequence: vi.fn(() => viaDom) });
    expect(run({ toolId: 'new-seq' }).data.sequenceID).toBe('dom-seq');

    installApp({ activeSequence: null, sequences: items([]) });
    expect(run({ toolId: 'new-seq' })).toMatchObject({ ok: false, code: 'CANNOT_CREATE_SEQUENCE' });
  });

  it('alt variant makes the sequence vertical by swapping a landscape frame size', () => {
    const created = seqOf('wide', 1920, 1080);
    installApp({ activeSequence: null, sequences: items([]), createNewSequence: () => created });
    const res = run({ toolId: 'new-seq', variant: 'alt' });
    expect(created.setSettings).toHaveBeenCalledTimes(1);
    expect(res.data).toMatchObject({ width: 1080, height: 1920 });
    // an already vertical sequence is left alone
    const vertical = seqOf('tall', 1080, 1920);
    installApp({ activeSequence: null, sequences: items([]), createNewSequence: () => vertical });
    run({ toolId: 'new-seq', variant: 'alt' });
    expect(vertical.setSettings).not.toHaveBeenCalled();
  });
});

describe('valet tool: marker', () => {
  const makeMarkers = () => {
    const created: any[] = [];
    return {
      created,
      createMarker: vi.fn((t: number) => {
        const m: any = { time: t, setColorByIndex: vi.fn() };
        created.push(m);
        return m;
      }),
    };
  };
  const seqWith = (extra: Record<string, unknown> = {}) => {
    const markers = makeMarkers();
    const seq: any = { getPlayerPosition: () => time(5), markers, getSelection: () => [], ...extra };
    installApp({ activeSequence: seq });
    return { seq, markers };
  };

  it('adds a named, commented, coloured marker at the playhead', () => {
    const { markers } = seqWith();
    const res = run({ toolId: 'marker', markerName: 'Corte', comments: 'rever', colorIndex: 3.6 });
    expect(res).toMatchObject({ ok: true, data: { target: 'sequence', timeSeconds: 5, colorIndex: 4 } });
    expect(markers.created[0]).toMatchObject({ name: 'Corte', comments: 'rever' });
    expect(markers.created[0].setColorByIndex).toHaveBeenCalledWith(4);
  });

  it('uses opts.name when no markerName is given, and clamps a negative colour index', () => {
    const { markers } = seqWith();
    const res = run({ toolId: 'marker', name: 'Ponto', colorIndex: -2 });
    expect(markers.created[0].name).toBe('Ponto');
    expect(res.data.colorIndex).toBe(0);
  });

  it('alt variant marks the selected clip through its project item at the clip in-point', () => {
    const clipMarkers = makeMarkers();
    const clip = { projectItem: { getMarkers: () => clipMarkers }, inPoint: time(1.5), start: time(10) };
    const { markers } = seqWith({ getSelection: () => [clip] });
    const res = run({ toolId: 'marker', variant: 'alt' });
    expect(res.data).toMatchObject({ target: 'clip', timeSeconds: 1.5 });
    expect(clipMarkers.createMarker).toHaveBeenCalledWith(1.5);
    expect(markers.createMarker).not.toHaveBeenCalled();
  });

  it('alt variant falls back to a sequence marker at the clip start, and to the playhead with no selection', () => {
    const clip = { start: time(10), projectItem: {} };
    const { markers } = seqWith({ getSelection: () => [clip] });
    expect(run({ toolId: 'marker', variant: 'alt' }).data).toMatchObject({ target: 'clip', timeSeconds: 10 });
    expect(markers.createMarker).toHaveBeenCalledWith(10);
    seqWith({ getSelection: () => [] });
    expect(run({ toolId: 'marker', variant: 'alt' }).data).toMatchObject({ target: 'sequence', timeSeconds: 5 });
  });

  it('survives a project item whose marker API throws', () => {
    const clip = { start: time(7), projectItem: { getMarkers: () => { throw new Error('no markers'); } } };
    seqWith({ getSelection: () => [clip] });
    expect(run({ toolId: 'marker', variant: 'alt' }).data).toMatchObject({ target: 'clip', timeSeconds: 7 });
  });

  it('reports unavailable markers, a failed creation and a missing sequence', () => {
    installApp({ activeSequence: { getPlayerPosition: () => time(1) } });
    expect(run({ toolId: 'marker' })).toMatchObject({ ok: false, code: 'MARKERS_UNAVAILABLE' });
    installApp({ activeSequence: { getPlayerPosition: () => time(1), markers: { createMarker: () => null } } });
    expect(run({ toolId: 'marker' })).toMatchObject({ ok: false, code: 'MARKER_CREATE_FAILED' });
    installApp({ activeSequence: null });
    expect(run({ toolId: 'marker' })).toMatchObject({ ok: false, code: 'NO_SEQUENCE' });
  });
});

describe('valet tool: anchor-center', () => {
  function prop(initial: unknown, keyed?: Array<{ ticks: string; value: number[] }>) {
    let value = initial;
    const keys = keyed ? keyed.map((k) => ({ ...k })) : [];
    return {
      displayName: 'Prop',
      getValue: () => value,
      setValue: vi.fn((v: unknown) => { value = v; }),
      isTimeVarying: () => keys.length > 0,
      getKeys: () => keys.map((k) => ({ ticks: k.ticks })),
      getValueAtKey: (t: { ticks: string }) => keys.find((k) => k.ticks === t.ticks)?.value,
      setValueAtKey: vi.fn((t: { ticks: string }, v: number[], _refresh?: boolean) => {
        const k = keys.find((x) => x.ticks === t.ticks);
        if (k) k.value = v;
      }),
      addKey: vi.fn(),
      keys,
    };
  }

  const setup = (parts: { pos?: any; scaleH?: any; scaleW?: any; uniform?: any; rot?: any; anchor?: any }, selected = true) => {
    const pos = parts.pos ?? prop([0.5, 0.5]);
    const anchor = parts.anchor ?? prop([0.5, 0.5]);
    const clip: any = {
      nodeId: 'c1',
      mediaType: 'Video',
      start: time(0),
      end: time(4),
      inPoint: time(0),
      outPoint: time(4),
      components: items([
        {
          matchName: 'AE.ADBE Motion',
          displayName: 'Motion',
          properties: items([pos, parts.scaleH ?? prop(100), parts.scaleW ?? prop(100), parts.uniform ?? prop(true), parts.rot ?? prop(0), anchor]),
        },
      ]),
    };
    installApp({
      activeSequence: {
        getPlayerPosition: () => time(1),
        getSelection: () => (selected ? [clip] : []),
        videoTracks: Object.assign([{ clips: items([clip]) }], { numTracks: 1 }),
        audioTracks: Object.assign([], { numTracks: 0 }),
      },
    });
    return { pos, anchor, clip };
  };

  it('moves the anchor to the requested corner and compensates the position so the picture does not jump', () => {
    const { pos, anchor } = setup({ scaleH: prop(200), scaleW: prop(200) });
    const res = run({ toolId: 'anchor-center', anchorCorner: 'top-left' });
    expect(res).toMatchObject({ ok: true, data: { updatedCount: 1, anchor: [0, 0] } });
    expect(anchor.setValue).toHaveBeenCalledWith([0, 0], true);
    const newPos = pos.setValue.mock.calls[0][0] as number[];
    expect(newPos[0]).toBeCloseTo(0.5 + (0 - 0.5) * 2, 6);
    expect(newPos[1]).toBeCloseTo(0.5 + (0 - 0.5) * 2, 6);
  });

  it('takes an explicit anchor point over a corner name and defaults to the centre', () => {
    const { anchor } = setup({});
    run({ toolId: 'anchor-center', anchorPoint: [0.25, 0.75], anchorCorner: 'bottom-right' });
    expect(anchor.setValue).toHaveBeenLastCalledWith([0.25, 0.75], true);
    const fresh = setup({ anchor: prop([0.1, 0.1]) });
    run({ toolId: 'anchor-center' });
    expect(fresh.anchor.setValue).toHaveBeenCalledWith([0.5, 0.5], true);
    const names: Record<string, [number, number]> = {
      top: [0.5, 0], 'top-right': [1, 0], left: [0, 0.5], right: [1, 0.5], 'bottom-left': [0, 1], bottom: [0.5, 1], 'bottom-right': [1, 1], 'top-center': [0.5, 0], 'center-left': [0, 0.5], 'center-right': [1, 0.5], 'bottom-center': [0.5, 1],
    };
    for (const [name, target] of Object.entries(names)) {
      expect(run({ toolId: 'anchor-center', anchorCorner: name }).data.anchor).toEqual(target);
    }
  });

  it('uses the separate width and height scale when uniform scale is off', () => {
    const { pos } = setup({ scaleH: prop(100), scaleW: prop(300), uniform: prop(false) });
    run({ toolId: 'anchor-center', anchorCorner: 'top-left' });
    const p = pos.setValue.mock.calls[0][0] as number[];
    expect(p[0]).toBeCloseTo(0.5 - 0.5 * 3, 6); // width scale 300%
    expect(p[1]).toBeCloseTo(0.5 - 0.5 * 1, 6); // height scale 100%
  });

  it('rotates the compensation with the clip', () => {
    const { pos } = setup({ rot: prop(90) });
    run({ toolId: 'anchor-center', anchorCorner: 'top-left' });
    const p = pos.setValue.mock.calls[0][0] as number[];
    // anchor delta (-0.5, -0.5) rotated by 90deg = (0.5, -0.5)
    expect(p[0]).toBeCloseTo(0.5 + 0.5, 6);
    expect(p[1]).toBeCloseTo(0.5 - 0.5, 6);
  });

  it('shifts every Position keyframe instead of adding one when only Position is animated', () => {
    const pos = prop([0.5, 0.5], [
      { ticks: '0', value: [0.2, 0.2] },
      { ticks: String(TICKS), value: [0.8, 0.8] },
    ]);
    setup({ pos });
    run({ toolId: 'anchor-center', anchorCorner: 'top-left' });
    expect(pos.setValueAtKey).toHaveBeenCalledTimes(2);
    expect(pos.keys.map((k) => k.value)).toEqual([[0.2 - 0.5, 0.2 - 0.5], [0.8 - 0.5, 0.8 - 0.5]]);
    // only the last key asks the host to refresh
    expect(pos.setValueAtKey.mock.calls.map((c) => c[2])).toEqual([false, true]);
  });

  it('reports a missing sequence, selection, or Motion with anchor', () => {
    installApp({ activeSequence: null });
    expect(run({ toolId: 'anchor-center' })).toMatchObject({ ok: false, code: 'NO_SEQUENCE' });
    setup({}, false);
    expect(run({ toolId: 'anchor-center' })).toMatchObject({ ok: false, code: 'NO_SELECTION' });
    const { clip } = setup({});
    clip.components[0].properties.length = 0;
    expect(run({ toolId: 'anchor-center' })).toMatchObject({ ok: false, code: 'MOTION_COMPONENT_NOT_FOUND' });
  });
});
