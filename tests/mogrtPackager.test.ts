import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { MogrtControlType } from '../src/shared/types';
import { getNodeModule } from '../src/node/fsBridge';
import * as mogrtParser from '../src/node/mogrtParser';
import { parseMogrtFile } from '../src/node/mogrtParser';
import { ensurePackagedMogrtFromAegraphic } from '../src/node/mogrtPackager';

function makeChunk(tag: string, payload: Buffer): Buffer {
  const hdr = Buffer.alloc(8);
  hdr.write(tag, 0, 4, 'ascii');
  hdr.writeUInt32BE(payload.length, 4);
  const pad = payload.length % 2 === 1 ? Buffer.from([0]) : Buffer.alloc(0);
  return Buffer.concat([hdr, payload, pad]);
}

function makeList(listType: string, children: Buffer[]): Buffer {
  const body = Buffer.concat([Buffer.from(listType, 'ascii'), ...children]);
  return makeChunk('LIST', body);
}

function makeSyntheticAepWithControls(): Buffer {
  const u32 = (n: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(n, 0);
    return b;
  };
  const f64 = (n: number) => {
    const b = Buffer.alloc(8);
    b.writeDoubleBE(n, 0);
    return b;
  };
  const f32x4 = (a: number, bVal: number, c: number, d: number) => {
    const buf = Buffer.alloc(16);
    buf.writeFloatBE(a, 0);
    buf.writeFloatBE(bVal, 4);
    buf.writeFloatBE(c, 8);
    buf.writeFloatBE(d, 12);
    return buf;
  };
  const f64x2 = (x: number, y: number) => {
    const buf = Buffer.alloc(16);
    buf.writeDoubleBE(x, 0);
    buf.writeDoubleBE(y, 8);
    return buf;
  };

  const cGroup = makeList('CCtl', [
    makeList('CpS2', [makeList('CsCt', [makeChunk('Utf8', Buffer.from('Main Controls', 'utf8'))])]),
    makeChunk('Utf8', Buffer.from('11111111-1111-4111-8111-111111111111', 'utf8')),
    makeChunk('CTyp', u32(MogrtControlType.Group)),
    makeList('StVc', [
      makeList('StVS', [
        makeChunk('Utf8', Buffer.from('22222222-2222-4222-8222-222222222222', 'utf8')),
      ]),
    ]),
  ]);

  const cSlider = makeList('CCtl', [
    makeList('CpS2', [makeList('CsCt', [makeChunk('Utf8', Buffer.from('Randomize', 'utf8'))])]),
    makeChunk('Utf8', Buffer.from('22222222-2222-4222-8222-222222222222', 'utf8')),
    makeChunk('CTyp', u32(MogrtControlType.Slider)),
    makeChunk('CVal', f64(42)),
    makeChunk('Smin', f64(0)),
    makeChunk('Smax', f64(100)),
  ]);

  const cCheckbox = makeList('CCtl', [
    makeList('CpS2', [makeList('CsCt', [makeChunk('Utf8', Buffer.from('Invert Direction', 'utf8'))])]),
    makeChunk('Utf8', Buffer.from('33333333-3333-4333-8333-333333333333', 'utf8')),
    makeChunk('CTyp', u32(MogrtControlType.Checkbox)),
    makeChunk('CVal', Buffer.from([1])),
  ]);

  const cColor = makeList('CCtl', [
    makeList('CpS2', [makeList('CsCt', [makeChunk('Utf8', Buffer.from('Accent', 'utf8'))])]),
    makeChunk('Utf8', Buffer.from('44444444-4444-4444-8444-444444444444', 'utf8')),
    makeChunk('CTyp', u32(MogrtControlType.Color)),
    makeChunk('CVal', f32x4(0.25, 0.5, 0.75, 1)),
  ]);

  const cDropdown = makeList('CCtl', [
    makeList('CpS2', [makeList('CsCt', [makeChunk('Utf8', Buffer.from('Style', 'utf8'))])]),
    makeChunk('Utf8', Buffer.from('55555555-5555-4555-8555-555555555555', 'utf8')),
    makeChunk('CTyp', u32(MogrtControlType.Dropdown)),
    makeChunk('CVal', u32(2)),
    makeList('StVc', [
      makeList('StVS', [
        makeChunk('Utf8', Buffer.from('Diagonal', 'utf8')),
        makeChunk('Utf8', Buffer.from('Radial', 'utf8')),
      ]),
    ]),
  ]);

  const cPoint = makeList('CCtl', [
    makeList('CpS2', [makeList('CsCt', [makeChunk('Utf8', Buffer.from('Anchor', 'utf8'))])]),
    makeChunk('Utf8', Buffer.from('66666666-6666-4666-8666-666666666666', 'utf8')),
    makeChunk('CTyp', u32(MogrtControlType.Point2D)),
    makeChunk('CVal', f64x2(0.25, 0.75)),
  ]);

  const cText = makeList('CCtl', [
    makeList('CpS2', [makeList('CsCt', [makeChunk('Utf8', Buffer.from('Headline', 'utf8'))])]),
    makeChunk('Utf8', Buffer.from('77777777-7777-4777-8777-777777777777', 'utf8')),
    makeChunk('Utf8', Buffer.from('HELLO WORLD', 'utf8')),
    makeChunk(
      'Utf8',
      Buffer.from(
        JSON.stringify({
          capPropFontEdit: true,
          capPropFontSizeEdit: true,
          capPropFontFauxStyleEdit: true,
          fontEditValue: 'Inter-Bold',
          fontSizeEditValue: 64,
          fontFSBoldValue: true,
          fontFSItalicValue: false,
          fontFSAllCapsValue: true,
          fontFSSmallCapsValue: false,
        }),
        'utf8',
      ),
    ),
    makeChunk('CTyp', u32(MogrtControlType.Text)),
  ]);

  const cComment = makeList('CCtl', [
    makeList('CpS2', [makeList('CsCt', [makeChunk('Utf8', Buffer.from('Note', 'utf8'))])]),
    makeChunk('Utf8', Buffer.from('88888888-8888-4888-8888-888888888888', 'utf8')),
    makeChunk('CTyp', u32(MogrtControlType.Comment)),
  ]);

  const cif3 = makeList('CIF3', [cGroup, cSlider, cCheckbox, cColor, cDropdown, cPoint, cText, cComment]);
  return makeList('Egg!', [cif3]);
}

describe('mogrtPackager', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-pack-'));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('packages .aegraphic into .mogrt with valid definition.json, byte-identical project.aegraphic, and deterministic cache reuse', async () => {
    const aePath = path.join(tmpDir, '4004ab0a', 'Simple Shapes 1.aegraphic');
    fs.mkdirSync(path.dirname(aePath), { recursive: true });

    const aeZip = new JSZip();
    aeZip.file('Simple Shapes 1.aep', makeSyntheticAepWithControls());
    aeZip.file(
      'Simple Shapes 1_exportReport.txt',
      [
        'Report created: 2026-12-05',
        '',
        'Collected comps:',
        '\tSimple Shapes 1',
        '',
        'Number of collected files: 1',
      ].join('\n'),
    );
    const originalAeBytes = await aeZip.generateAsync({ type: 'nodebuffer' });
    fs.writeFileSync(aePath, originalAeBytes);

    const cacheDir = path.join(tmpDir, 'cache');
    const opts = {
      aegraphicPath: aePath,
      clipName: 'Simple Shapes 1 (4004ab0a)',
      width: 3840,
      height: 2160,
      frameRate: 29.97,
      durationSeconds: 0.5005,
    };

    const mogrtPath = await ensurePackagedMogrtFromAegraphic(cacheDir, opts);
    expect(mogrtPath).toMatch(/[\\/]mogrts[\\/]simple-shapes-1-4004ab0a-[0-9a-f]{16}\.mogrt$/);
    expect(fs.existsSync(mogrtPath)).toBe(true);

    // Verify ZIP entries and byte-for-byte identical project.aegraphic
    const outZip = await JSZip.loadAsync(fs.readFileSync(mogrtPath));
    const defEntry = outZip.file('definition.json');
    const embeddedAeEntry = outZip.file('project.aegraphic');
    expect(defEntry).not.toBeNull();
    expect(embeddedAeEntry).not.toBeNull();

    const embeddedAeBytes = await embeddedAeEntry!.async('nodebuffer');
    expect(Buffer.compare(embeddedAeBytes, originalAeBytes)).toBe(0);

    const rawDef = JSON.parse(await defEntry!.async('string')) as Record<string, unknown>;
    expect(rawDef.apiVersion).toBe('2.2');
    expect(rawDef.authorApp).toBe('aefx');
    expect(rawDef.capsuleID).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(rawDef.capsuleName).toBe('Simple Shapes 1 (4004ab0a)');
    expect(rawDef.capsuleNameLocalized).toEqual({
      strDB: [{ localeString: 'en_US', str: 'Simple Shapes 1 (4004ab0a)' }],
    });

    // Verify roundtrip compatibility with parseMogrtFile
    const parsedMogrt = await parseMogrtFile(mogrtPath);
    expect(parsedMogrt.capsuleId).toBe(rawDef.capsuleID);
    expect(parsedMogrt.capsuleName).toBe('Simple Shapes 1 (4004ab0a)');
    expect(parsedMogrt.width).toBe(3840);
    expect(parsedMogrt.height).toBe(2160);
    expect(parsedMogrt.frameRate).toBeCloseTo(29.97, 2);
    expect(parsedMogrt.durationSeconds).toBeCloseTo(0.5005, 4);
    expect(parsedMogrt.hasAudio).toBe(false);
    expect(parsedMogrt.usedFonts).toEqual(['Inter-Bold']);

    expect(parsedMogrt.controls).toHaveLength(8);
    expect(parsedMogrt.controls[0]).toMatchObject({
      type: MogrtControlType.Group,
      name: 'Main Controls',
      childrenIds: ['22222222-2222-4222-8222-222222222222'],
    });
    expect(parsedMogrt.controls[1]).toMatchObject({
      type: MogrtControlType.Slider,
      name: 'Randomize',
      defaultValue: 42,
      sliderMin: 0,
      sliderMax: 100,
    });
    expect(parsedMogrt.controls[2]).toMatchObject({
      type: MogrtControlType.Checkbox,
      name: 'Invert Direction',
      defaultValue: true,
    });
    expect(parsedMogrt.controls[3].type).toBe(MogrtControlType.Color);
    expect((parsedMogrt.controls[3].defaultValue as number[])[0]).toBeCloseTo(0.25, 4);
    expect((parsedMogrt.controls[3].defaultValue as number[])[1]).toBeCloseTo(0.5, 4);
    expect((parsedMogrt.controls[3].defaultValue as number[])[2]).toBeCloseTo(0.75, 4);
    expect(parsedMogrt.controls[4]).toMatchObject({
      type: MogrtControlType.Dropdown,
      name: 'Style',
      defaultValue: 2,
      options: ['Diagonal', 'Radial'],
    });
    expect(parsedMogrt.controls[5]).toMatchObject({
      type: MogrtControlType.Point2D,
      name: 'Anchor',
      defaultValue: [0.25, 0.75],
    });
    expect(parsedMogrt.controls[6]).toMatchObject({
      type: MogrtControlType.Text,
      name: 'Headline',
      canEditFont: true,
      canEditFontSize: true,
      canEditFontStyle: true,
      defaultValue: {
        text: 'HELLO WORLD',
        fontFamily: 'Inter-Bold',
        fontSize: 64,
        bold: true,
        italic: false,
        variant: 'all_caps',
      },
    });
    expect(parsedMogrt.controls[7]).toMatchObject({
      type: MogrtControlType.Comment,
      name: 'Note',
    });

    // Cache hit reuses existing file without rewriting
    const sentinelTime = new Date(1_700_000_000_000);
    fs.utimesSync(mogrtPath, sentinelTime, sentinelTime);
    const secondPath = await ensurePackagedMogrtFromAegraphic(cacheDir, opts);
    expect(secondPath).toBe(mogrtPath);
    expect(fs.statSync(secondPath).mtimeMs).toBe(sentinelTime.getTime());

    // Changing dimensions produces a separate cache entry
    const verticalPath = await ensurePackagedMogrtFromAegraphic(cacheDir, {
      ...opts,
      width: 1080,
      height: 1920,
    });
    expect(verticalPath).not.toBe(mogrtPath);

    // Corrupt cached .mogrt triggers clean atomic rebuild with no leftover .tmp files
    fs.writeFileSync(mogrtPath, Buffer.from('corrupt-zip-data'));
    const rebuiltPath = await ensurePackagedMogrtFromAegraphic(cacheDir, opts);
    expect(rebuiltPath).toBe(mogrtPath);
    const rebuiltDef = await parseMogrtFile(rebuiltPath);
    expect(rebuiltDef.capsuleName).toBe('Simple Shapes 1 (4004ab0a)');
    const mogrtsDirFiles = fs.readdirSync(path.join(cacheDir, 'mogrts'));
    expect(mogrtsDirFiles.some((f) => f.endsWith('.tmp'))).toBe(false);
  });

  it('extracts capsuleName fallback from *_exportReport.txt Collected comps and preserves folder UUID capsuleId', async () => {
    const uuidFolder = 'e62dea56-5381-42ee-8a79-a519f6f4acea';
    const aePath = path.join(tmpDir, uuidFolder, 'project.aegraphic');
    fs.mkdirSync(path.dirname(aePath), { recursive: true });

    const aeZip = new JSZip();
    aeZip.file('Template.aep', makeSyntheticAepWithControls());
    aeZip.file(
      'Transition_exportReport.txt',
      [
        'Report created: 12/5/2026',
        '',
        'Collected comps:',
        '\tMap - Random Rotating Stripes',
        '\tHelper Comp',
        '',
        'Number of collected files: 2',
      ].join('\n'),
    );
    fs.writeFileSync(aePath, await aeZip.generateAsync({ type: 'nodebuffer' }));

    const cacheDir = path.join(tmpDir, 'cache');
    const mogrtPath = await ensurePackagedMogrtFromAegraphic(cacheDir, {
      aegraphicPath: aePath,
    });

    const parsed = await parseMogrtFile(mogrtPath);
    expect(parsed.capsuleId).toBe(uuidFolder);
    expect(parsed.capsuleName).toBe('Map - Random Rotating Stripes');
    expect(parsed.width).toBe(1920);
    expect(parsed.height).toBe(1080);
    expect(parsed.frameRate).toBeCloseTo(30, 2);
    expect(parsed.durationSeconds).toBeCloseTo(5, 2);
  });

  it('handles Windows rename locks, .tmp cleanup, UTF-16LE _exportReport.txt, cache isolation, concurrent packaging, and control edge cases', async () => {
    const cacheDir = path.join(tmpDir, 'cache');

    // 1. UTF-16LE BOM _exportReport.txt with leading blank line after Collected comps:
    //    plus cache isolation between omitted clipName and explicit clipName: 'project'
    const aeProjectPath = path.join(tmpDir, 'utf16-folder', 'project.aegraphic');
    fs.mkdirSync(path.dirname(aeProjectPath), { recursive: true });
    const utf16Report = Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from(
        [
          'Report created: 12/5/2026',
          '',
          'Collected comps:',
          '',
          '\tUTF16 Transition Comp',
          '',
          'Number of collected files: 1',
        ].join('\r\n'),
        'utf16le',
      ),
    ]);
    const zip16 = new JSZip();
    zip16.file('Template.aep', makeSyntheticAepWithControls());
    zip16.file('Template_exportReport.txt', utf16Report);
    fs.writeFileSync(aeProjectPath, await zip16.generateAsync({ type: 'nodebuffer' }));

    const noClipNamePath = await ensurePackagedMogrtFromAegraphic(cacheDir, {
      aegraphicPath: aeProjectPath,
    });
    const explicitProjectPath = await ensurePackagedMogrtFromAegraphic(cacheDir, {
      aegraphicPath: aeProjectPath,
      clipName: 'project',
    });
    expect(noClipNamePath).not.toBe(explicitProjectPath);
    expect((await parseMogrtFile(noClipNamePath)).capsuleName).toBe('UTF16 Transition Comp');
    expect((await parseMogrtFile(explicitProjectPath)).capsuleName).toBe('project');

    // 2. Concurrent packaging calls for the same target coalesce cleanly
    const concAePath = path.join(tmpDir, 'conc', 'Concurrent.aegraphic');
    fs.mkdirSync(path.dirname(concAePath), { recursive: true });
    const concZip = new JSZip();
    concZip.file('Template.aep', makeSyntheticAepWithControls());
    fs.writeFileSync(concAePath, await concZip.generateAsync({ type: 'nodebuffer' }));

    const [p1, p2] = await Promise.all([
      ensurePackagedMogrtFromAegraphic(cacheDir, { aegraphicPath: concAePath }),
      ensurePackagedMogrtFromAegraphic(cacheDir, { aegraphicPath: concAePath }),
    ]);
    expect(p1).toBe(p2);
    expect(fs.existsSync(p1)).toBe(true);

    // 3. Transient EPERM/EBUSY on renameSync retries cleanly; persistent EACCES cleans up .tmp files
    const nodeFs = getNodeModule('fs');
    const origRename = nodeFs.renameSync.bind(nodeFs);
    let transientCalls = 0;
    const renameSpy = vi.spyOn(nodeFs, 'renameSync').mockImplementation((from, to) => {
      transientCalls += 1;
      if (transientCalls <= 2) {
        const err = new Error('transient lock') as NodeJS.ErrnoException;
        err.code = transientCalls === 1 ? 'EPERM' : 'EBUSY';
        throw err;
      }
      return origRename(from, to);
    });

    const retryAePath = path.join(tmpDir, 'retry', 'RetryTest.aegraphic');
    fs.mkdirSync(path.dirname(retryAePath), { recursive: true });
    fs.writeFileSync(retryAePath, await concZip.generateAsync({ type: 'nodebuffer' }));
    const retriedPath = await ensurePackagedMogrtFromAegraphic(cacheDir, {
      aegraphicPath: retryAePath,
    });
    expect(transientCalls).toBe(3);
    expect(fs.existsSync(retriedPath)).toBe(true);

    renameSpy.mockImplementation(() => {
      const err = new Error('persistent lock') as NodeJS.ErrnoException;
      err.code = 'EACCES';
      throw err;
    });
    const failAePath = path.join(tmpDir, 'fail', 'FailLock.aegraphic');
    fs.mkdirSync(path.dirname(failAePath), { recursive: true });
    fs.writeFileSync(failAePath, await concZip.generateAsync({ type: 'nodebuffer' }));
    await expect(
      ensurePackagedMogrtFromAegraphic(cacheDir, { aegraphicPath: failAePath }),
    ).rejects.toThrow(/persistent lock/);
    const mogrtsFiles = fs.readdirSync(path.join(cacheDir, 'mogrts'));
    expect(mogrtsFiles.some((f) => f.endsWith('.tmp'))).toBe(false);
    renameSpy.mockRestore();

    // 4. Control normalization edge cases: 0..255 Color, Comment text, non-finite Point2D, negative fontSize, huge duration
    vi.spyOn(mogrtParser, 'parseAegraphicBuffer').mockResolvedValueOnce({
      schemaVersion: 2,
      key: 'edge-ae',
      capsuleId: '',
      capsuleName: 'Edge Controls',
      sourcePath: retryAePath,
      width: 1920,
      height: 1080,
      durationSeconds: 5,
      frameRate: 30,
      hasAudio: false,
      usedFonts: [],
      hasThumbPng: false,
      hasThumbMp4: false,
      controls: [
        {
          id: 'c-col-255',
          index: 0,
          type: MogrtControlType.Color,
          name: 'Tint255',
          defaultValue: [255, 128, 0],
        },
        {
          id: 'c-pt-inf',
          index: 1,
          type: MogrtControlType.Point2DExt,
          name: 'Center',
          defaultValue: [Number.POSITIVE_INFINITY, 0.25],
        },
        {
          id: 'c-comment',
          index: 2,
          type: MogrtControlType.Comment,
          name: 'Instructions',
          defaultValue: null,
          comment: 'Keep centered',
        },
        {
          id: 'c-text-neg-size',
          index: 3,
          type: MogrtControlType.Text,
          name: 'Caption',
          canEditFont: true,
          defaultValue: {
            text: 'Sub',
            fontFamily: 'Roboto-Regular',
            fontSize: -12,
            variant: 'small_caps',
          },
        },
      ],
    });

    const edgeAePath = path.join(tmpDir, 'edge', 'Edge.aegraphic');
    fs.mkdirSync(path.dirname(edgeAePath), { recursive: true });
    fs.writeFileSync(edgeAePath, await concZip.generateAsync({ type: 'nodebuffer' }));
    const edgeMogrtPath = await ensurePackagedMogrtFromAegraphic(cacheDir, {
      aegraphicPath: edgeAePath,
      durationSeconds: 1e305,
    });
    const parsedEdge = await parseMogrtFile(edgeMogrtPath);
    expect(Number.isFinite(parsedEdge.durationSeconds)).toBe(true);
    expect(parsedEdge.durationSeconds).toBe(86400);
    expect((parsedEdge.controls[0].defaultValue as number[])[0]).toBeCloseTo(1, 4);
    expect((parsedEdge.controls[0].defaultValue as number[])[1]).toBeCloseTo(128 / 255, 4);
    expect((parsedEdge.controls[0].defaultValue as number[])[2]).toBeCloseTo(0, 4);
    expect(parsedEdge.controls[1].defaultValue).toEqual([0, 0.25]);
    expect(parsedEdge.controls[2].comment).toBe('Keep centered');
    expect(parsedEdge.controls[3].defaultValue).toMatchObject({
      text: 'Sub',
      fontFamily: 'Roboto-Regular',
      fontSize: 48,
      variant: 'small_caps',
    });
  });

  it('throws clear errors on invalid cacheDir or missing .aegraphic', async () => {
    const missingAe = path.join(tmpDir, 'missing.aegraphic');
    await expect(
      ensurePackagedMogrtFromAegraphic('   ', { aegraphicPath: missingAe }),
    ).rejects.toThrow(/cacheDir/i);

    await expect(
      ensurePackagedMogrtFromAegraphic(tmpDir, { aegraphicPath: missingAe }),
    ).rejects.toThrow(/Missing \.aegraphic/i);
  });
});
