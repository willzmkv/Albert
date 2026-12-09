import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { executeValetToolAction } from '../src/jsx/valetToolsHost';

const TICKS = 254016000000;
const time = (sec: number) => ({ seconds: sec, ticks: String(Math.round(sec * TICKS)) });
const items = <T,>(arr: T[]) => Object.defineProperty(arr, 'numItems', { get: () => arr.length, enumerable: false });

function prop(initial: unknown, opts: { keyed?: boolean } = {}) {
  let value = initial;
  const keys: Array<{ ticks: string; value: unknown }> = [];
  return {
    displayName: 'Prop',
    getValue: () => value,
    setValue: vi.fn((next: unknown) => {
      value = next;
    }),
    isTimeVarying: () => Boolean(opts.keyed),
    addKey: vi.fn((t: { ticks: string }) => keys.push({ ticks: t.ticks, value })),
    setValueAtKey: vi.fn((t: { ticks: string }, next: unknown) => {
      const k = keys.find((x) => x.ticks === t.ticks);
      if (k) k.value = next;
      value = next;
    }),
    keys,
  };
}

function motionClip(over: Record<string, unknown> = {}, props: { scale?: ReturnType<typeof prop>; uniform?: ReturnType<typeof prop> } = {}) {
  const scale = props.scale ?? prop(100);
  const uniform = props.uniform ?? prop(true);
  const clip: any = {
    nodeId: 'c1',
    name: 'Clip',
    mediaType: 'Video',
    start: time(2),
    end: time(8),
    inPoint: time(10),
    outPoint: time(16),
    components: items([
      {
        matchName: 'AE.ADBE Motion',
        displayName: 'Motion',
        // Position(0), Scale(1), Scale Width(2), Uniform Scale(3), Rotation, Anchor
        properties: items([prop([0.5, 0.5]), scale, prop(100), uniform, prop(0), prop([0.5, 0.5])]),
      },
    ]),
    ...over,
  };
  return { clip, scale, uniform };
}

function install(selection: any[], opts: { width?: number; height?: number; playhead?: number } = {}) {
  const seq = {
    sequenceID: 's1',
    frameSizeHorizontal: opts.width ?? 1920,
    frameSizeVertical: opts.height ?? 1080,
    getSettings: () => ({}),
    getPlayerPosition: () => time(opts.playhead ?? 4),
    getSelection: () => selection,
    videoTracks: Object.assign([{ clips: items(selection) }], { numTracks: 1 }),
    audioTracks: Object.assign([], { numTracks: 0 }),
  };
  (globalThis as any).app = { enableQE: () => undefined, project: { activeSequence: seq } };
  (globalThis as any).Time = class {
    ticks = '0';
    seconds = 0;
  };
  return seq;
}

const run = (variant = 'default') => executeValetToolAction(JSON.stringify({ toolId: 'fill-frame', variant })) as any;

describe('valet tool: fill-frame', () => {
  beforeEach(() => {
    delete (globalThis as any).app;
  });
  afterEach(() => {
    delete (globalThis as any).app;
    delete (globalThis as any).Time;
  });

  it('scales a smaller clip up to cover the frame, and down to fit with the alt variant', () => {
    const { clip, scale } = motionClip({ projectItem: { getFootageInterpretation: () => ({ width: 960, height: 540 }) } });
    install([clip]);
    const cover = run();
    expect(cover).toMatchObject({ ok: true, toolId: 'fill-frame', data: { updatedCount: 1, scale: 200, fitInside: false } });
    expect(scale.setValue).toHaveBeenCalledWith(200, true);

    const { clip: tall, scale: tallScale } = motionClip({ projectItem: { getFootageInterpretation: () => ({ width: 1080, height: 1920 }) } });
    install([tall]);
    const fit = run('alt');
    expect(fit.data.fitInside).toBe(true);
    expect(tallScale.setValue.mock.calls[0][0]).toBeCloseTo((1080 / 1920) * 100, 5); // limited by height
  });

  it('turns uniform scale back on when it was off', () => {
    const uniform = prop(false);
    const { clip } = motionClip({ projectItem: { getFootageInterpretation: () => ({ width: 1920, height: 1080 }) } }, { uniform });
    install([clip]);
    run();
    expect(uniform.setValue).toHaveBeenCalledWith(true, false);
  });

  it('reads the clip size from each source in turn: footage interpretation, item size, metadata, XMP, clip, sequence', () => {
    const sizeOf = (pi: any, clipOver: Record<string, unknown> = {}, seqSize = { width: 1920, height: 1080 }) => {
      const { clip, scale } = motionClip({ projectItem: pi, ...clipOver });
      install([clip], seqSize);
      run();
      return scale.setValue.mock.calls[0][0] as number;
    };
    // all four hosts report 960x540 inside a 1920x1080 sequence -> 200%
    expect(sizeOf({ getFootageInterpretation: () => ({ frameSizeHorizontal: 960, frameSizeVertical: 540 }) })).toBe(200);
    expect(sizeOf({ getFootageInterpretation: () => { throw new Error('offline'); }, width: 960, height: 540 })).toBe(200);
    expect(sizeOf({ getProjectMetadata: () => '<Column.Intrinsic.VideoInfo>960 x 540</Column.Intrinsic.VideoInfo>' })).toBe(200);
    expect(sizeOf({ getProjectMetadata: () => 'no size here', getXMPMetadata: () => '<tiff:ImageWidth>960</tiff:ImageWidth><tiff:ImageLength>540</tiff:ImageLength>' })).toBe(200);
    expect(sizeOf({ getXMPMetadata: () => '<exif:PixelXDimension>960</exif:PixelXDimension><exif:PixelYDimension>540</exif:PixelYDimension>' })).toBe(200);
    expect(sizeOf({}, { width: 960, height: 540 })).toBe(200);
    // nothing known: the clip is assumed to be sequence-sized, so scale stays 100
    expect(sizeOf({ getProjectMetadata: () => { throw new Error('x'); }, getXMPMetadata: () => { throw new Error('y'); } })).toBe(100);
    expect(sizeOf(null)).toBe(100);
  });

  it('writes a keyframe at the playhead instead of a static value when scale is animated', () => {
    const scale = prop(100, { keyed: true });
    const { clip } = motionClip({ projectItem: { getFootageInterpretation: () => ({ width: 960, height: 540 }) } }, { scale });
    install([clip], { playhead: 4 });
    run();
    expect(scale.setValue).not.toHaveBeenCalled();
    expect(scale.addKey).toHaveBeenCalledTimes(1);
    // playhead 4s on a clip starting at 2s with source in-point 10s -> source time 12s
    expect(scale.addKey.mock.calls[0][0].ticks).toBe(String(12 * TICKS));
    expect(scale.setValueAtKey.mock.calls[0][1]).toBe(200);
  });

  it('keeps the keyframe inside the clip source range when the playhead is outside the clip', () => {
    const scale = prop(100, { keyed: true });
    const { clip } = motionClip({ projectItem: { getFootageInterpretation: () => ({ width: 960, height: 540 }) } }, { scale });
    install([clip], { playhead: 30 }); // far past the clip end (source out-point 16s)
    run();
    expect(scale.addKey.mock.calls[0][0].ticks).toBe(String(16 * TICKS));
    const early = prop(100, { keyed: true });
    const { clip: c2 } = motionClip({ projectItem: { getFootageInterpretation: () => ({ width: 960, height: 540 }) } }, { scale: early });
    install([c2], { playhead: 0 });
    run();
    expect(early.addKey.mock.calls[0][0].ticks).toBe(String(10 * TICKS)); // source in-point
  });

  it('reports a missing sequence, an empty selection and clips without Motion instead of throwing', () => {
    expect(run()).toMatchObject({ ok: false, code: 'NO_SEQUENCE' });
    install([]);
    expect(run()).toMatchObject({ ok: false, code: 'NO_SELECTION' });
    install([{ nodeId: 'x', name: 'No fx', mediaType: 'Video', start: time(0), end: time(1), components: items([]) }]);
    expect(run()).toMatchObject({ ok: false, code: 'MOTION_COMPONENT_NOT_FOUND' });
  });

  it('skips clips whose Motion has no scale property but still fills the others', () => {
    const noScale: any = {
      nodeId: 'n1',
      name: 'broken',
      mediaType: 'Video',
      start: time(0),
      end: time(1),
      components: items([{ matchName: 'AE.ADBE Motion', displayName: 'Motion', properties: items([]) }]),
    };
    const { clip, scale } = motionClip({ nodeId: 'c9', projectItem: { getFootageInterpretation: () => ({ width: 960, height: 540 }) } });
    install([noScale, clip]);
    const res = run();
    expect(res.data.updatedCount).toBe(1);
    expect(scale.setValue).toHaveBeenCalledWith(200, true);
  });

  it('finds Motion and Scale by their localized names when the property order differs', () => {
    const scale = prop(100);
    const clip: any = {
      nodeId: 'pt',
      name: 'Clipe',
      mediaType: 'Video',
      start: time(0),
      end: time(4),
      projectItem: { getFootageInterpretation: () => ({ width: 960, height: 540 }) },
      components: items([{ matchName: 'x', displayName: 'Movimento', properties: items([]) }]),
    };
    // a Motion component named in Portuguese with the scale property by display name only
    Object.defineProperty(clip.components[0], 'properties', {
      value: items([Object.assign(prop(0), { displayName: 'Posição' }), Object.assign(scale, { displayName: 'Escala' })]),
    });
    install([clip]);
    const res = run();
    expect(res.ok).toBe(true);
    expect(scale.setValue).toHaveBeenCalledWith(200, true);
  });

  it('turns an unexpected host error into a structured failure', () => {
    const { clip } = motionClip({
      projectItem: { getFootageInterpretation: () => ({ width: 960, height: 540 }) },
    });
    clip.components[0].properties[1].setValue = () => {
      throw new Error('host refused the write');
    };
    install([clip]);
    expect(run()).toMatchObject({ ok: false, code: 'EXECUTION_FAILED', message: 'host refused the write' });
  });

  it('rejects malformed arguments and unknown tools', () => {
    expect(executeValetToolAction('{not json') as any).toMatchObject({ ok: false, code: 'INVALID_ARGS' });
    expect(executeValetToolAction(JSON.stringify({ toolId: 'does-not-exist' })) as any).toMatchObject({ ok: false, code: 'UNKNOWN_TOOL' });
  });
});
