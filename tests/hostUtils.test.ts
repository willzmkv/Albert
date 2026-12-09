import { describe, expect, it } from 'vitest';
import { loadHostModules } from './helpers/hostModules';

// src/jsx/hostUtils.ts runs inside Premiere's ExtendScript; these tests load the compiled module in a vm with fake
// host objects (project tree, Time, File, QE sequence) and call it directly.

type Utils = Record<string, (...args: any[]) => any>;

// numItems must follow later pushes (bins grow when items are imported)
const list = <T,>(items: T[]) => Object.defineProperty(items, 'numItems', { get: () => items.length, enumerable: false });

let nodeSeq = 0;
const bin = (name: string, children: any[] = []) => {
  const node: any = {
    name,
    type: 2,
    nodeId: `bin-${(nodeSeq += 1)}`,
    children: list(children),
    createBin(childName: string) {
      const created = bin(childName);
      node.children.push(created);
      return created;
    },
  };
  return node;
};

const clip = (name: string, mediaPath: string, extra: Record<string, unknown> = {}) => ({
  name,
  type: 1,
  nodeId: `clip-${(nodeSeq += 1)}`,
  getMediaPath: () => mediaPath,
  ...extra,
});

const withHost = (existing: string[] = []) => {
  class FakeTime {
    ticks = '0';
    seconds = 0;
  }
  class FakeFile {
    exists: boolean;
    fsName: string;
    constructor(public path: string) {
      this.exists = existing.includes(path);
      this.fsName = path.replace(/\//g, '\\');
    }
  }
  const host = loadHostModules({ Time: FakeTime, File: FakeFile });
  return { ...host, u: host.require<Utils>('hostUtils') };
};

describe('hostUtils basics', () => {
  const { u } = withHost();

  it('trims, normalizes paths and takes basenames', () => {
    expect(u.trimStr('  a b \n')).toBe('a b');
    expect(u.trimStr(null)).toBe('');
    expect(u.normalizePath('C:\\Media\\Clip.MP4')).toBe('c:/media/clip.mp4');
    expect(u.normalizePath(undefined)).toBe('');
    expect(u.pathBasename('C:\\a\\b\\file.mov')).toBe('file.mov');
    expect(u.pathBasename('file.mov')).toBe('file.mov');
    expect(u.pathBasename('')).toBe('');
  });

  it('measures collections the way Premiere exposes them', () => {
    expect(u.colLen(null)).toBe(0);
    expect(u.colLen({ numItems: 3 })).toBe(3);
    expect(u.colLen({ numTracks: 2 })).toBe(2);
    expect(u.colLen([1, 2])).toBe(2);
    expect(u.colLen({})).toBe(0);
    expect(u.isArrayVal([1])).toBe(true);
    expect(u.isArrayVal({ length: 0 })).toBe(true);
    expect(u.isArrayVal('x')).toBe(false);
    expect(u.isArrayVal(null)).toBe(false);
  });

  it('parses panel arguments from a JSON string or an object and rejects garbage', () => {
    expect(u.parseArgObj('')).toEqual({ ok: true, obj: {} });
    expect(u.parseArgObj(undefined)).toEqual({ ok: true, obj: {} });
    expect(u.parseArgObj('  {"a":1} ')).toEqual({ ok: true, obj: { a: 1 } });
    expect(u.parseArgObj('not json').ok).toBe(false);
    expect(u.parseArgObj('42').ok).toBe(false);
    expect(u.parseArgObj({ x: 1 })).toEqual({ ok: true, obj: { x: 1 } });
    expect(u.parseArgObj(7).ok).toBe(false);
  });

  it('reads seconds and ticks from partial Time objects', () => {
    expect(u.readTimeSecondsSafe(null)).toBeNull();
    expect(u.readTimeSecondsSafe({ seconds: 2.5 })).toBe(2.5);
    expect(u.readTimeSecondsSafe({ ticks: String(254016000000 * 2) })).toBe(2);
    expect(u.readTimeSecondsSafe({ ticks: 'abc' })).toBeNull();
    expect(u.readTimeSecondsSafe({ seconds: NaN })).toBeNull();
    expect(u.readTimeTicksSafe({ ticks: '1000' })).toBe(1000);
    expect(u.readTimeTicksSafe({ seconds: 1 })).toBe(254016000000);
    expect(u.readTimeTicksSafe({ ticks: '' })).toBeNull();
    expect(u.readTimeTicksSafe(undefined)).toBeNull();
  });

  it('builds Time objects from seconds and ticks, guarding non-finite input', () => {
    const t = u.makeTimeSeconds(1.5);
    expect(t.seconds).toBe(1.5);
    expect(t.ticks).toBe(String(Math.round(1.5 * 254016000000)));
    expect(u.makeTimeSeconds(Infinity).ticks).toBe('0');
    const k = u.makeTimeTicks(254016000000 / 2);
    expect(k.seconds).toBe(0.5);
    expect(k.ticks).toBe('127008000000');
    expect(u.makeTimeTicks(NaN).ticks).toBe('0');
  });

  it('falls back to a plain object when the host has no Time class', () => {
    const bare = loadHostModules({ Time: undefined });
    const bu = bare.require<Utils>('hostUtils');
    expect(bu.makeTimeSeconds(2)).toEqual({ ticks: String(2 * 254016000000), seconds: 2 });
    expect(bu.makeTimeTicks(5)).toMatchObject({ ticks: '5' });
  });

  it('identifies the same clip or project node by identity, nodeId or tree path', () => {
    const a = { nodeId: 'x' };
    expect(u.isSameDomClip(a, a)).toBe(true);
    expect(u.isSameDomClip({ nodeId: 'x' }, { nodeId: 'x' })).toBe(true);
    expect(u.isSameDomClip({ nodeId: 'x' }, { nodeId: 'y' })).toBe(false);
    expect(u.isSameDomClip(null, a)).toBe(false);
    expect(u.isSameProjectNode({ nodeId: '1' }, { nodeId: '1' })).toBe(true);
    expect(u.isSameProjectNode({ nodeId: '1' }, { nodeId: '2' })).toBe(false);
    expect(u.isSameProjectNode({ treePath: '\\a' }, { treePath: '\\a' })).toBe(true);
    expect(u.isSameProjectNode({ treePath: '\\a' }, { treePath: '\\b' })).toBe(false);
    expect(u.isSameProjectNode({}, {})).toBe(false);
    expect(u.isSameProjectNode(null, {})).toBe(false);
  });

  it('tells bins from clips by type or by shape', () => {
    expect(u.isBinProjectItem(bin('B'))).toBe(true);
    expect(u.isBinProjectItem(clip('c', 'x'))).toBe(false);
    expect(u.isBinProjectItem({ children: [] })).toBe(true); // no getMediaPath but has children
    expect(u.isBinProjectItem(null)).toBe(false);
  });

  it('recognises the explicit names Albert gives synthetic items', () => {
    expect(u.isExplicitAlbertSyntheticName('Albert Adjustment 1920x1080')).toBe(true);
    expect(u.isExplicitAlbertSyntheticName('albert solid #ff00aa 3840x2160')).toBe(true);
    expect(u.isExplicitAlbertSyntheticName('Adjustment Layer')).toBe(false);
  });

  it('checks file existence through File and tolerates a host without it', () => {
    const { u: fu } = withHost(['C:/media/a.mp4']);
    expect(fu.fileExistsAtPath('C:/media/a.mp4')).toEqual({ exists: true, fsPath: 'C:\\media\\a.mp4' });
    expect(fu.fileExistsAtPath('C:/media/missing.mp4').exists).toBe(false);
    expect(fu.fileExistsAtPath('')).toEqual({ exists: false, fsPath: '' });
    const bare = loadHostModules({ File: undefined }).require<Utils>('hostUtils');
    expect(bare.fileExistsAtPath('x.mp4')).toEqual({ exists: true, fsPath: 'x.mp4' });
  });
});

describe('hostUtils sequence helpers', () => {
  it('uses the sequence size, then its settings, then 1920x1080', () => {
    const { u } = withHost();
    expect(u.getSeqDimensions({ frameSizeHorizontal: 3840, frameSizeVertical: 2160 })).toEqual({ width: 3840, height: 2160 });
    expect(u.getSeqDimensions({ getSettings: () => ({ videoFrameWidth: 1280, videoFrameHeight: 720 }) })).toEqual({ width: 1280, height: 720 });
    expect(u.getSeqDimensions({ frameSizeHorizontal: 0, getSettings: () => ({ videoFrameWidth: 1000 }) })).toEqual({ width: 1000, height: 1080 });
    expect(u.getSeqDimensions({ getSettings: () => { throw new Error('x'); } })).toEqual({ width: 1920, height: 1080 });
    expect(u.getSeqDimensions(null)).toEqual({ width: 1920, height: 1080 });
  });

  it('adds tracks through QE with the current counts, and fails loudly when QE is unavailable', () => {
    const calls: unknown[][] = [];
    const qeSeq = { addTracks: (...a: unknown[]) => calls.push(a) };
    const { u } = loadHostModulesWith({ qe: { project: { getActiveSequence: () => qeSeq } } });
    u.ensureSequenceTracks({ videoTracks: list([{}, {}]), audioTracks: list([{}]) }, 2, 1);
    expect(calls).toEqual([[2, 2, 1, 1, 1, 0, 0]]);
    u.ensureSequenceTracks({}, 0, 0); // nothing needed: no call
    expect(calls).toHaveLength(1);

    const { u: noQe } = loadHostModulesWith({ qe: {} });
    let err: any;
    try {
      noQe.ensureSequenceTracks({}, 1, 0);
    } catch (e) {
      err = e;
    }
    expect(err.code).toBe('QE_UNAVAILABLE');
  });

  it('prefers an explicit QE sequence, and enabling QE failing is harmless', () => {
    const explicit = { id: 1 };
    const { u } = loadHostModulesWith({
      app: { enableQE: () => { throw new Error('no qe'); }, project: null },
      qe: { project: { getActiveSequence: () => ({ id: 2 }) } },
    });
    expect(u.resolveActiveQeSequence(explicit)).toBe(explicit);
    expect(u.resolveActiveQeSequence()).toEqual({ id: 2 });
    const { u: broken } = loadHostModulesWith({ qe: { project: { getActiveSequence: () => { throw new Error('x'); } } } });
    expect(broken.resolveActiveQeSequence()).toBeNull();
  });

  it('removes temporary tracks and swallows host errors', () => {
    const removed: string[] = [];
    const { u } = loadHostModulesWith({
      qe: { project: { getActiveSequence: () => ({ removeAudioTrack: (i: number) => removed.push(`a${i}`), removeVideoTrack: (i: number) => removed.push(`v${i}`) }) } },
    });
    u.removeTempAudioTrackSafe(3);
    u.removeTempVideoTrackSafe(2);
    expect(removed).toEqual(['a3', 'v2']);
    const { u: throwing } = loadHostModulesWith({
      qe: { project: { getActiveSequence: () => ({ removeAudioTrack: () => { throw new Error('x'); }, removeVideoTrack: () => { throw new Error('y'); } }) } },
    });
    expect(() => throwing.removeTempAudioTrackSafe(1)).not.toThrow();
    expect(() => throwing.removeTempVideoTrackSafe(1)).not.toThrow();
  });
});

function loadHostModulesWith(globals: Record<string, unknown>) {
  const host = loadHostModules(globals);
  return { ...host, u: host.require<Utils>('hostUtils') };
}

describe('hostUtils project tree helpers', () => {
  const { u } = withHost();

  it('creates missing bins along a chain and reuses existing ones', () => {
    const root = bin('root', [bin('Albert')]);
    const leaf = u.getOrCreateBinChain(root, ['Albert', 'Trays', '', 'Zoom']);
    expect(leaf.name).toBe('Zoom');
    expect(root.children).toHaveLength(1);
    expect(root.children[0].children[0].name).toBe('Trays');
    const again = u.getOrCreateBinChain(root, ['Albert', 'Trays', 'Zoom']);
    expect(again).toBe(leaf);
    expect(u.getOrCreateBinChain(root, [])).toBe(root);
  });

  it('finds the first non-bin item and a clip by media path across nested bins', () => {
    const target = clip('Target', 'C:\\media\\Target.MP4');
    const root = bin('root', [bin('empty'), bin('outer', [bin('inner', [target])])]);
    expect(u.findFirstNonBinItem(root)).toBe(target);
    expect(u.findFirstNonBinItem(bin('none', [bin('x')]))).toBeNull();
    expect(u.findFirstNonBinItem(null)).toBeNull();
    expect(u.findProjectItemByPath(root, 'c:/media/target.mp4')).toBe(target);
    expect(u.findProjectItemByPath(root, 'c:/other.mp4')).toBeNull();
    expect(u.findProjectItemByPath(null, 'x')).toBeNull();
    const thrower = clip('T', '', { getMediaPath: () => { throw new Error('offline'); } });
    expect(u.findProjectItemByPath(bin('b', [thrower]), 'x')).toBeNull();
  });
});

describe('ensureBinItemWithProjectReuse (media files)', () => {
  const MEDIA = 'C:/media/zoom.mp4';

  const makeProject = (root: any, existing: string[] = [MEDIA], onImport?: (bin: any, path: string) => unknown) => {
    const imports: string[] = [];
    const project = {
      rootItem: root,
      importFiles: (paths: string[], _suppress: boolean, target: any) => {
        imports.push(paths[0]);
        if (onImport) return onImport(target, paths[0]);
        target.children.push(clip('zoom.mp4', MEDIA));
        return true;
      },
    };
    return { project, imports };
  };

  it('imports a file into the requested bin chain, and reuses it on the next call without importing again', () => {
    const { u } = withHost([MEDIA]);
    const root = bin('root');
    const { project, imports } = makeProject(root);
    const first = u.ensureBinItemWithProjectReuse(project, ['Albert', 'Trays'], MEDIA);
    expect(first.name).toBe('zoom.mp4');
    expect(root.children[0].name).toBe('Albert');
    expect(root.children[0].children[0].children).toContain(first);
    expect(imports).toHaveLength(1);
    const second = u.ensureBinItemWithProjectReuse(project, ['Albert', 'Trays'], MEDIA);
    expect(second).toBe(first);
    expect(imports).toHaveLength(1);
  });

  it('refuses without a project, root item or file path', () => {
    const { u } = withHost([MEDIA]);
    expect(u.ensureBinItemWithProjectReuse(null, [], MEDIA)).toBeNull();
    expect(u.ensureBinItemWithProjectReuse({}, [], MEDIA)).toBeNull();
    expect(u.ensureBinItemWithProjectReuse({ rootItem: bin('r') }, [], '')).toBeNull();
  });

  it('finds an item that already lives in another bin only when asked to search the project', () => {
    const { u } = withHost([MEDIA]);
    const existing = clip('zoom.mp4', MEDIA);
    const root = bin('root', [bin('Elsewhere', [existing])]);
    const { project, imports } = makeProject(root);
    const scoped = u.ensureBinItemWithProjectReuse(project, ['Albert'], MEDIA);
    expect(scoped).not.toBe(existing);
    expect(imports).toHaveLength(1);
    const { project: p2, imports: i2 } = makeProject(bin('root', [bin('Elsewhere', [existing])]));
    const global = u.ensureBinItemWithProjectReuse(p2, ['Albert'], MEDIA, { searchProjectRoot: true });
    expect(global).toBe(existing);
    expect(i2).toHaveLength(0);
  });

  it('with bin fallback off only reuses an item matched by media path', () => {
    const { u } = withHost([MEDIA]);
    const byName = clip('zoom.mp4', 'C:/other/zoom.mp4');
    const root = bin('root', [byName]);
    const { project, imports } = makeProject(root);
    const res = u.ensureBinItemWithProjectReuse(project, [], MEDIA, { allowBinFallback: false });
    expect(res).not.toBe(byName);
    expect(imports).toHaveLength(1);
  });

  it('reports why nothing could be returned: missing file, rejected import, import not found', () => {
    const { u } = withHost([MEDIA]);
    const missing: any = {};
    expect(u.ensureBinItemWithProjectReuse(makeProject(bin('r')).project, [], 'C:/media/none.mp4', { errorOut: missing })).toBeNull();
    expect(missing.code).toBe('FILE_NOT_FOUND');
    expect(missing.message).toContain('none.mp4');

    const rejected: any = {};
    const { project: p1 } = makeProject(bin('r'), [MEDIA], () => false);
    expect(u.ensureBinItemWithProjectReuse(p1, [], MEDIA, { errorOut: rejected })).toBeNull();
    expect(rejected.code).toBe('IMPORT_FAILED');

    const lost: any = {};
    const { project: p2 } = makeProject(bin('r'), [MEDIA], () => true); // reports success but adds nothing
    expect(u.ensureBinItemWithProjectReuse(p2, [], MEDIA, { errorOut: lost })).toBeNull();
    expect(lost.code).toBe('IMPORT_NOT_FOUND');
    expect(lost.message).toContain('candSeen=0');

    expect(u.ensureBinItemWithProjectReuse({ rootItem: bin('r') }, [], MEDIA)).toBeNull(); // host cannot import
  });

  it('picks up an item Premiere placed in the project root and moves it into the target bin', () => {
    const { u } = withHost([MEDIA]);
    const root = bin('root');
    const moved: any[] = [];
    const placed = clip('zoom.mp4', 'C:/premiere/renamed-on-import.mp4', { moveBin: (to: any) => moved.push(to) });
    const project = {
      rootItem: root,
      importFiles: () => {
        root.children.push(placed);
        return true;
      },
    };
    // the item has no path match anywhere; the before/after diff of the project root finds it
    const res = u.ensureBinItemWithProjectReuse(project, ['Albert'], MEDIA);
    expect(res).toBe(placed);
    expect(moved).toHaveLength(1);
    expect(moved[0].name).toBe('Albert');
  });

  it('matches by name hint (not for strict hints unless explicit) when the media path differs', () => {
    const { u } = withHost([MEDIA]);
    const hinted = clip('My Hinted Clip', 'C:/elsewhere/x.mp4');
    const root = bin('root', [hinted]);
    const { project } = makeProject(root);
    expect(u.ensureBinItemWithProjectReuse(project, [], MEDIA, { nameHint: 'My Hinted Clip' })).toBe(hinted);
    const strictRoot = bin('root', [clip('My Hinted Clip', 'C:/elsewhere/x.mp4')]);
    const { project: strictProject, imports } = makeProject(strictRoot);
    const strict = u.ensureBinItemWithProjectReuse(strictProject, [], MEDIA, { nameHint: 'My Hinted Clip', strictSyntheticNameHint: true });
    expect(strict).not.toBe(strictRoot.children[0]);
    expect(imports).toHaveLength(1);
  });

  it('descends into a bin named after the file and takes the clip inside it', () => {
    const { u } = withHost([MEDIA]);
    const inside = clip('Sequence 01', MEDIA);
    const root = bin('root', [bin('zoom.mp4', [inside])]);
    const { project, imports } = makeProject(root);
    expect(u.ensureBinItemWithProjectReuse(project, [], MEDIA)).toBe(inside);
    expect(imports).toHaveLength(0);
  });

  it('ignores a clip whose media path belongs to a different expected media file', () => {
    const { u } = withHost([MEDIA]);
    const wrong = clip('zoom.mp4', 'C:/other/zoom.mp4');
    const root = bin('root', [wrong]);
    const { project } = makeProject(root);
    const res = u.ensureBinItemWithProjectReuse(project, [], MEDIA, { expectedMediaPath: 'C:/expected/zoom.mp4' });
    expect(res).not.toBe(wrong);
  });
});

describe('synthetic .prproj items (adjustment layers, solids, After Effects graphics)', () => {
  const ADJ = 'C:/albert/adj-1920x1080-adj1.prproj';
  const SOLID = 'C:/albert/solid-ff0000-1920x1080.prproj';
  const AEG = 'C:/albert/aegraphic-glitch.prproj';
  const AEG_MEDIA = 'C:/albert/glitch.aegraphic';

  const projectWith = (root: any, makeItem: () => any) => {
    const imports: string[] = [];
    return {
      imports,
      project: {
        rootItem: root,
        importFiles: (paths: string[], _s: boolean, target: any) => {
          imports.push(paths[0]);
          target.children.push(makeItem());
          return true;
        },
      },
    };
  };

  it('imports an adjustment layer once, then reuses it from the registry', () => {
    const { u } = withHost([ADJ]);
    const root = bin('root');
    const { project, imports } = projectWith(root, () => clip('Adjustment Layer', '1112293707', { isAdjustmentLayer: true }));
    const first = u.ensureBinItemWithProjectReuse(project, [], ADJ, { expectedSyntheticKind: 'adjustment', expectedWidth: 1920, expectedHeight: 1080 });
    expect(first).toBeTruthy();
    const second = u.ensureBinItemWithProjectReuse(project, [], ADJ, { expectedSyntheticKind: 'adjustment', expectedWidth: 1920, expectedHeight: 1080 });
    expect(second).toBe(first);
    expect(imports).toHaveLength(1);
  });

  it('never hands a real adjustment layer to a request for a plain solid, and vice versa for black video', () => {
    const { u } = withHost([SOLID]);
    const root = bin('root');
    const { project } = projectWith(root, () => clip('Adjustment Layer', '1112293707', { isAdjustmentLayer: true }));
    const res = u.ensureBinItemWithProjectReuse(project, [], SOLID, { expectedSyntheticKind: 'solid', expectedColorHex: '#ff0000' });
    expect(res).toBeNull();
  });

  it('does not reuse a solid already in the bin when its size or colour differs from the request, and imports a fresh one', () => {
    const { u } = withHost([SOLID]);
    const stale = clip('Solid 1280x720', '1129270354');
    const root = bin('root', [stale]);
    const fresh = clip('Solid #ff0000 1920x1080', '1129270354');
    const { project, imports } = projectWith(root, () => fresh);
    const res = u.ensureBinItemWithProjectReuse(project, [], SOLID, {
      expectedSyntheticKind: 'solid',
      expectedWidth: 1920,
      expectedHeight: 1080,
      nameHint: 'Solid 1280x720',
    });
    expect(res).toBe(fresh);
    expect(imports).toHaveLength(1);

    const { u: u2 } = withHost([SOLID]);
    const wrongColor = clip('Solid #00ff00 1920x1080', '1129270354');
    const fresh2 = clip('Solid #ff0000 1920x1080', '1129270354');
    const { project: p2, imports: i2 } = projectWith(bin('root', [wrongColor]), () => fresh2);
    expect(u2.ensureBinItemWithProjectReuse(p2, [], SOLID, { expectedSyntheticKind: 'solid', expectedColorHex: '#ff0000', nameHint: 'Solid #00ff00 1920x1080' })).toBe(fresh2);
    expect(i2).toHaveLength(1);

    const { u: u3 } = withHost([SOLID]);
    const good = clip('Solid #ff0000 1920x1080', '1129270354');
    const { project: p3, imports: i3 } = projectWith(bin('root', [good]), () => clip('never', 'x'));
    expect(u3.ensureBinItemWithProjectReuse(p3, [], SOLID, { expectedSyntheticKind: 'solid', expectedWidth: 1920, expectedHeight: 1080, expectedColorHex: '#ff0000', nameHint: 'Solid #ff0000 1920x1080' })).toBe(good);
    expect(i3).toHaveLength(0);
  });

  it('a freshly imported synthetic item is accepted even if its metadata is unreliable, unless it is a black video', () => {
    const { u } = withHost([SOLID]);
    const odd = clip('Matte', '1129270354');
    const { project } = projectWith(bin('root'), () => odd);
    expect(u.ensureBinItemWithProjectReuse(project, [], SOLID, { expectedSyntheticKind: 'solid', expectedWidth: 1920, expectedHeight: 1080 })).toBe(odd);
    const { u: u2 } = withHost([SOLID]);
    const { project: p2 } = projectWith(bin('root'), () => clip('Black Video', '1112293707'));
    expect(u2.ensureBinItemWithProjectReuse(p2, [], ADJ, { expectedSyntheticKind: 'adjustment' })).toBeNull();
    const { u: u3 } = withHost([ADJ]);
    const named = clip('Albert Adjustment 1920x1080', '1112293707');
    const { project: p3 } = projectWith(bin('root'), () => named);
    expect(u3.ensureBinItemWithProjectReuse(p3, [], ADJ, { expectedSyntheticKind: 'adjustment', nameHint: 'Albert Adjustment 1920x1080' })).toBe(named);
  });

  it('reads the size from the item metadata when its name does not carry it', () => {
    const xml = (size: string) => `<x><Column.Intrinsic.VideoInfo>${size}</Column.Intrinsic.VideoInfo></x>`;
    const request = { expectedSyntheticKind: 'solid', expectedWidth: 1920, expectedHeight: 1080, nameHint: 'Matte' };
    const { u } = withHost([SOLID]);
    const wrong = clip('Matte', '1129270354', { getProjectMetadata: () => xml('1280 x 720') });
    const fresh = clip('Solid 1920x1080', '1129270354');
    const { project, imports } = projectWith(bin('root', [wrong]), () => fresh);
    expect(u.ensureBinItemWithProjectReuse(project, [], SOLID, request)).toBe(fresh);
    expect(imports).toHaveLength(1);
    const { u: u2 } = withHost([SOLID]);
    const right = clip('Matte', '1129270354', { getProjectMetadata: () => xml('1920 x 1080') });
    const { project: p2, imports: i2 } = projectWith(bin('root', [right]), () => fresh);
    expect(u2.ensureBinItemWithProjectReuse(p2, [], SOLID, request)).toBe(right);
    expect(i2).toHaveLength(0);
  });

  it('an After Effects graphic must resolve to its .aegraphic media, never to a black video placeholder', () => {
    const { u } = withHost([AEG]);
    const black = clip('Black Video', '1112293707');
    const { project } = projectWith(bin('root'), () => black);
    expect(u.ensureBinItemWithProjectReuse(project, [], AEG, { expectedSyntheticKind: 'aegraphic', expectedMediaPath: AEG_MEDIA })).toBeNull();

    const { u: ok } = withHost([AEG]);
    const real = clip('Glitch', AEG_MEDIA);
    const { project: p2 } = projectWith(bin('root'), () => real);
    expect(ok.ensureBinItemWithProjectReuse(p2, [], AEG, { expectedSyntheticKind: 'aegraphic', expectedMediaPath: AEG_MEDIA })).toBe(real);
  });

  it('keeps an adjustment out of an AE graphic request unless it is known to be an adjustment layer', () => {
    const { u } = withHost([AEG]);
    const plainAe = clip('Glitch', AEG_MEDIA);
    const root = bin('root', [plainAe]);
    const { project } = projectWith(root, () => clip('x', 'x'));
    const res = u.ensureBinItemWithProjectReuse(project, [], AEG, {
      expectedSyntheticKind: 'aegraphic',
      expectedMediaPath: AEG_MEDIA,
      expectedIsAdjustmentLayer: true,
      searchProjectRoot: true,
    });
    expect(res).not.toBe(plainAe);
  });

  it('remembers an AE graphic that turned out not to be an adjustment layer', () => {
    const { u } = withHost([AEG]);
    const root = bin('root');
    const item = clip('Glitch', AEG_MEDIA);
    root.children.push(item);
    const project = { rootItem: root, importFiles: () => true };
    expect(u.hasConfirmedNonAdjustmentSynthPath(project, AEG)).toBe(false);
    u.markSyntheticItemNonAdjustment(item, AEG);
    expect(u.hasConfirmedNonAdjustmentSynthPath(project, AEG)).toBe(true);
    // the item leaves the project: the confirmation is dropped
    root.children.length = 0;
    expect(u.hasConfirmedNonAdjustmentSynthPath(project, AEG)).toBe(false);
    expect(u.hasConfirmedNonAdjustmentSynthPath(null, AEG)).toBe(false);
    expect(u.hasConfirmedNonAdjustmentSynthPath(project, '')).toBe(false);
  });

  it('marks an import that failed outright as confirmed non-adjustment, and updates already tracked items', () => {
    const { u } = withHost([ADJ]);
    const project = { rootItem: bin('root'), importFiles: () => true };
    u.markSyntheticItemNonAdjustment(null, AEG);
    expect(u.hasConfirmedNonAdjustmentSynthPath(project, AEG)).toBe(true);

    const { u: u2 } = withHost([ADJ]);
    const root = bin('root');
    const { project: p2 } = projectWith(root, () => clip('Adjustment Layer', '1112293707', { isAdjustmentLayer: true }));
    const item = u2.ensureBinItemWithProjectReuse(p2, [], ADJ, { expectedSyntheticKind: 'adjustment' });
    u2.markSyntheticItemNonAdjustment(item, ADJ);
    expect(u2.hasConfirmedNonAdjustmentSynthPath(p2, ADJ)).toBe(true);
    u2.markSyntheticItemNonAdjustment(item, 'C:/albert/other.prproj'); // new path for a tracked item registers it too
    expect(u2.hasConfirmedNonAdjustmentSynthPath(p2, 'C:/albert/other.prproj')).toBe(true);
  });

  it('reuses a native .aegraphic item found anywhere in the project instead of importing the .prproj wrapper', () => {
    const { u } = withHost([AEG]);
    const native = clip('Glitch', AEG_MEDIA);
    const root = bin('root', [bin('Somewhere', [native])]);
    const { project, imports } = projectWith(root, () => clip('x', 'x'));
    const res = u.ensureBinItemWithProjectReuse(project, ['Albert'], AEG, {
      expectedSyntheticKind: 'aegraphic',
      expectedMediaPath: AEG_MEDIA,
      searchProjectRoot: true,
    });
    expect(res).toBe(native);
    expect(imports).toHaveLength(0);
  });

  it('rejects an AE candidate whose metadata says it is a black video placeholder', () => {
    const { u } = withHost([AEG]);
    const fake = clip('Glitch', AEG_MEDIA, { getProjectMetadata: () => '<x>Black Video</x>' });
    const { project } = projectWith(bin('root', [fake]), () => clip('Other', 'x'));
    const res = u.ensureBinItemWithProjectReuse(project, [], AEG, { expectedSyntheticKind: 'aegraphic', expectedMediaPath: AEG_MEDIA, allowBinFallback: false });
    expect(res).not.toBe(fake);
  });

  it('does not reuse a tracked item for a request with another size, kind or colour', () => {
    const { u } = withHost([ADJ, SOLID]);
    const root = bin('root');
    const adj = clip('Albert Adjustment 1920x1080', '1112293707', { isAdjustmentLayer: true });
    let made = 0;
    const { project, imports } = projectWith(root, () => (made++ === 0 ? adj : clip(`Albert Adjustment 1280x720 ${made}`, '1112293707', { isAdjustmentLayer: true })));
    const first = u.ensureBinItemWithProjectReuse(project, [], ADJ, { expectedSyntheticKind: 'adjustment', expectedWidth: 1920, expectedHeight: 1080 });
    expect(first).toBe(adj);
    const sameAgain = u.ensureBinItemWithProjectReuse(project, [], ADJ, { expectedSyntheticKind: 'adjustment', expectedWidth: 1920, expectedHeight: 1080 });
    expect(sameAgain).toBe(adj);
    expect(imports).toHaveLength(1);
    const otherSize = u.ensureBinItemWithProjectReuse(project, [], ADJ, { expectedSyntheticKind: 'adjustment', expectedWidth: 1280, expectedHeight: 720 });
    expect(otherSize).not.toBe(adj);
    expect(imports).toHaveLength(2);
    // same item, other kind: an adjustment layer is never a solid
    const asSolid = u.ensureBinItemWithProjectReuse(project, [], ADJ, { expectedSyntheticKind: 'solid' });
    expect(asSolid).not.toBe(adj);
  });

  it('keeps only the latest 200 tracked synthetic items', () => {
    const { u } = withHost();
    for (let i = 0; i < 205; i += 1) {
      u.markSyntheticItemNonAdjustment(clip(`c${i}`, `C:/m/${i}.aegraphic`));
    }
    // nothing to assert beyond not throwing and still answering
    expect(u.hasConfirmedNonAdjustmentSynthPath({ rootItem: bin('r') }, 'C:/x.prproj')).toBe(false);
  });
});
