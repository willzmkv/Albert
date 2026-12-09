import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { filterAssets, scanLibraries } from '../src/node/libraryScanner';

describe('libraryScanner', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-scan-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('scans valid media and .mogrt files while skipping ignored dirs and .aep/.txt', async () => {
    const root = path.join(tmpDir, 'MyPack');
    fs.mkdirSync(path.join(root, 'Titles'), { recursive: true });
    fs.mkdirSync(path.join(root, 'Transitions', '(Footage)'), { recursive: true });
    fs.mkdirSync(path.join(root, '_tools'), { recursive: true });
    fs.mkdirSync(path.join(root, '_AlbertPreviews'), { recursive: true });

    const zip = new JSZip();
    zip.file(
      'definition.json',
      JSON.stringify({
        capsuleID: 'id-1',
        capsuleName: 'Clean Title',
        clientControls: [],
      }),
    );
    const mogrtBuf = await zip.generateAsync({ type: 'nodebuffer' });

    fs.writeFileSync(path.join(root, 'Titles', 'Clean Title.mogrt'), mogrtBuf);
    fs.writeFileSync(path.join(root, 'Titles', 'ignore_me.aep'), 'aep');
    fs.writeFileSync(path.join(root, 'Titles', 'readme.txt'), 'txt');
    fs.writeFileSync(path.join(root, 'Transitions', 'whoosh.wav'), 'wav');
    fs.writeFileSync(path.join(root, 'Transitions', 'whoosh.wav.png'), 'wave-png');
    fs.writeFileSync(path.join(root, 'Transitions', 'glitch.mp4'), 'mp4');
    fs.writeFileSync(path.join(root, 'Transitions', 'texture.png'), 'real-png');
    fs.writeFileSync(path.join(root, 'Transitions', 'Zoom.prfpset'), '<PremiereData/>');
    fs.writeFileSync(path.join(root, 'Transitions', '(Footage)', 'internal.png'), 'png');
    fs.writeFileSync(path.join(root, '_tools', 'helper.png'), 'png');
    fs.writeFileSync(path.join(root, '_AlbertPreviews', 'thumb.png'), 'png');

    const progressUpdates: number[] = [];
    const result = await scanLibraries(
      [{ id: 'pack', name: 'My Pack', path: root, enabled: true }],
      {
        skipStat: true,
        onProgress: (p) => progressUpdates.push(p.items.length),
      },
    );

    expect(result.items).toHaveLength(4);
    expect(result.discoveredPrfpsets).toHaveLength(1);
    expect(progressUpdates).toEqual([4]);
    const names = result.items.map((i) => i.fileName).sort();
    expect(names).toEqual(['Clean Title.mogrt', 'glitch.mp4', 'texture.png', 'whoosh.wav']);

    const mogrtItem = result.items.find((i) => i.kind === 'mogrt')!;
    expect(mogrtItem.capsuleId).toBe('id-1');
    expect(mogrtItem.capsuleName).toBe('Clean Title');
    expect(result.definitions).toHaveLength(1);

    expect(result.tree[0].totalCount).toBe(4);

    const filtered = filterAssets(result.items, {
      query: 'whoosh',
      kind: 'all',
      favoritesOnly: false,
      favorites: new Set(),
      folderPath: null,
    });
    expect(filtered.map((i) => i.fileName)).toEqual(['whoosh.wav']);
  });

  it('excludes _tools and (Footage) when scanning D:\\MH_Export if present', async () => {
    const mhRoot = 'D:\\MH_Export';
    if (!fs.existsSync(mhRoot)) return;
    const res = await scanLibraries([{ id: 'mh', name: 'MH_Export', path: mhRoot, enabled: true }], {
      parseMogrts: false,
    });
    expect(res.items.length).toBeGreaterThan(100);
    expect(res.items.some((i) => i.path.includes('_tools'))).toBe(false);
    expect(res.items.some((i) => i.path.includes('(Footage)'))).toBe(false);
    expect(res.items.some((i) => i.ext === '.aep' || i.ext === '.txt')).toBe(false);
    expect(res.items.some((i) => i.fileName.toLowerCase().endsWith('.wav.png'))).toBe(false);
  });

  it('matches drive roots, trailing slashes, and mixed separators in filterAssets without leaking sibling prefixes (A-08)', () => {
    const mk = (id: string, folderPath: string): Parameters<typeof filterAssets>[0][number] => ({
      id,
      name: id,
      fileName: `${id}.mogrt`,
      ext: '.mogrt',
      kind: 'mogrt',
      path: `${folderPath}\\${id}.mogrt`,
      rootId: 'r',
      folderPath,
      relativeFolder: '',
      sizeBytes: 10,
      mtimeMs: 1,
    });

    const items = [
      mk('d-root', 'D:\\'),
      mk('d-pack', 'D:\\Pack'),
      mk('d-sub', 'D:\\Pack\\Sub'),
      mk('e-pack', 'E:\\Pack'),
      mk('c-pack', 'C:\\Pack'),
      mk('c-sub', 'C:\\Pack\\Sub'),
      mk('c-pack2', 'C:\\Pack2'),
      mk('posix-sub', '/assets/sub'),
    ];

    const baseCriteria = {
      query: '',
      kind: 'all' as const,
      favoritesOnly: false,
      favorites: new Set<string>(),
    };

    expect(filterAssets(items, { ...baseCriteria, folderPath: 'D:\\' }).map((i) => i.id)).toEqual([
      'd-root',
      'd-pack',
      'd-sub',
    ]);
    expect(filterAssets(items, { ...baseCriteria, folderPath: 'C:/Pack/' }).map((i) => i.id)).toEqual([
      'c-pack',
      'c-sub',
    ]);
    expect(filterAssets(items, { ...baseCriteria, folderPath: 'C:\\Pack\\' }).map((i) => i.id)).toEqual([
      'c-pack',
      'c-sub',
    ]);
    expect(filterAssets(items, { ...baseCriteria, folderPath: '/' }).map((i) => i.id)).toEqual([
      'posix-sub',
    ]);
  });
});
