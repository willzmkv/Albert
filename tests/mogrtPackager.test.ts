import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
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
    const thumbEntry = outZip.file('thumb.png');
    expect(defEntry).not.toBeNull();
    expect(embeddedAeEntry).not.toBeNull();
    expect(thumbEntry).not.toBeNull();

    const thumbBytes = await thumbEntry!.async('nodebuffer');
    expect(Array.from(thumbBytes.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);

    // Verify project.aegraphic is compressed with DEFLATE (method 8) inside Central Directory
    const outZipRaw = fs.readFileSync(mogrtPath);
    const aeNameBuf = Buffer.from('project.aegraphic', 'utf8');
    let aeMethod = -1;
    for (let pos = 0; pos + 46 <= outZipRaw.length; pos += 1) {
      if (
        outZipRaw[pos] === 0x50 &&
        outZipRaw[pos + 1] === 0x4b &&
        outZipRaw[pos + 2] === 0x01 &&
        outZipRaw[pos + 3] === 0x02
      ) {
        const nameLen = outZipRaw.readUInt16LE(pos + 28);
        if (
          nameLen === aeNameBuf.length &&
          outZipRaw.subarray(pos + 46, pos + 46 + nameLen).equals(aeNameBuf)
        ) {
          aeMethod = outZipRaw.readUInt16LE(pos + 10);
          break;
        }
      }
    }
    expect(aeMethod).toBe(8);

    const embeddedAeBytes = await embeddedAeEntry!.async('nodebuffer');
    expect(Buffer.compare(embeddedAeBytes, originalAeBytes)).toBe(0);

    const rawDef = JSON.parse(await defEntry!.async('string')) as Record<string, unknown>;
    expect(rawDef.apiVersion).toBe('1.4');
    expect(rawDef.authorApp).toBe('aefx');
    expect(rawDef.aelibCompliantVersion).toBe('201710');
    expect(rawDef.platformSupport).toEqual(['ppro']);
    expect(rawDef.usedCompRenderers).toEqual(['ADBE Escher']);
    expect(rawDef.usedFontsLocalized).toEqual({ en_US: ['Inter-Bold'] });
    expect(rawDef.capsuleID).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(rawDef.capsuleName).toBe('Simple Shapes 1 (4004ab0a)');
    expect(rawDef.capsuleNameLocalized).toEqual({
      strDB: [{ localeString: 'en_US', str: 'Simple Shapes 1 (4004ab0a)' }],
    });

    const srcEnUs = (rawDef.sourceInfoLocalized as { en_US: Record<string, unknown> }).en_US;
    expect(srcEnUs.hasvideo).toBe(true);
    expect(srcEnUs.hasaudio).toBe(false);
    expect(srcEnUs.ismedia).toBe(false);
    expect(srcEnUs.alphachanneltype).toBe(1);
    expect(srcEnUs.id).toBe('00000001-0000-0000-0000-000000000000');
    expect(srcEnUs.name).toBe('Simple Shapes 1');
    expect(srcEnUs.inpoint).toEqual({ scale: 1, value: -400000 });
    expect(srcEnUs.outpoint).toEqual({ scale: 1, value: -400000 });
    expect(srcEnUs.starttime).toEqual({ scale: 1, value: 0 });
    expect(srcEnUs.workinpoint).toEqual({ scale: 1, value: 0 });
    expect(srcEnUs.currenttime).toEqual({ scale: 1, value: 0 });
    expect(srcEnUs.duration).toEqual({ scale: 2000, value: 1001 });
    expect(srcEnUs.workoutpoint).toEqual({ scale: 2000, value: 1001 });
    expect((srcEnUs.framerate as { ticksperframe: number }).ticksperframe).toBe(8475667200);
    expect(srcEnUs.isdropframe).toBe(true);
    const appSpecific = JSON.parse(srcEnUs.appspecificsourceinfo as string) as Record<string, unknown>;
    expect(appSpecific.applicationID).toBe('AfterEffects');
    expect(appSpecific.useAELib).toBe(false);
    const capParams = (srcEnUs.capsuleparams as { capParams: Array<Record<string, unknown>> }).capParams;
    expect(capParams.map((p) => p.capPropType)).toEqual([8, 1, 2, 3, 10, 6, 0, 4]);
    expect(capParams[5].capPropDefault).toEqual([0.25, 0.75]);

    const clientCtrls = rawDef.clientControls as Array<Record<string, unknown>>;
    expect(clientCtrls.every((c) => !('name' in c))).toBe(true);
    expect(clientCtrls[0].groupexpanded).toBe(false);
    expect(clientCtrls[0].value).toEqual(['22222222-2222-4222-8222-222222222222']);
    expect(clientCtrls[5].value).toEqual({ x: 0.25, y: 0.75 });
    expect(clientCtrls[5].canAnimate).toBe(true);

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

  it('supports *Report.txt naming, usedEffects extraction, and canonical NTSC 23.976 / 59.94 ticks', async () => {
    const aePath = path.join(tmpDir, 'report-fallback', 'project.aegraphic');
    fs.mkdirSync(path.dirname(aePath), { recursive: true });
    const aeZip = new JSZip();
    aeZip.file('Template.aep', makeSyntheticAepWithControls());
    aeZip.file(
      'MOGRTsReport.txt',
      [
        'Report created: 12/5/2026',
        '',
        'Collected comps:',
        '\tCircle Stroke 2',
        '',
        'Effects used: 2',
        '',
        'Effect: Slider Control',
        'Effect: Color Control',
      ].join('\n'),
    );
    fs.writeFileSync(aePath, await aeZip.generateAsync({ type: 'nodebuffer' }));

    const cacheDir = path.join(tmpDir, 'cache');
    const mog23976 = await ensurePackagedMogrtFromAegraphic(cacheDir, {
      aegraphicPath: aePath,
      frameRate: 23.976,
    });
    const def23976 = JSON.parse(
      await (await JSZip.loadAsync(fs.readFileSync(mog23976))).file('definition.json')!.async('string'),
    ) as {
      capsuleName: string;
      usedEffects: string[];
      sourceInfoLocalized: { en_US: { framerate: { ticksperframe: number } } };
    };
    expect(def23976.capsuleName).toBe('Circle Stroke 2');
    expect(def23976.usedEffects).toEqual(['ADBE Slider Control', 'ADBE Color Control']);
    expect(def23976.sourceInfoLocalized.en_US.framerate.ticksperframe).toBe(10594584000);

    const mog5994 = await ensurePackagedMogrtFromAegraphic(cacheDir, {
      aegraphicPath: aePath,
      frameRate: 59.94,
    });
    const def5994 = JSON.parse(
      await (await JSZip.loadAsync(fs.readFileSync(mog5994))).file('definition.json')!.async('string'),
    ) as { sourceInfoLocalized: { en_US: { framerate: { ticksperframe: number } } } };
    expect(def5994.sourceInfoLocalized.en_US.framerate.ticksperframe).toBe(4237833600);
  });

  it('validates thumb.png CRC32/zlib/Adler32, ZIP LFH/CD parity, Colorama matchName, no NaN/null/undefined leaks, and stale cache invalidation', async () => {
    const aePath = path.join(tmpDir, 'crc-check', 'Simple.aegraphic');
    fs.mkdirSync(path.dirname(aePath), { recursive: true });
    const aeZip = new JSZip();
    aeZip.file('Template.aep', makeSyntheticAepWithControls());
    aeZip.file(
      'Template_exportReport.txt',
      ['Collected comps:', '\tSimple Shapes', '', 'Effects used: 1', '', 'Effect:  Colorama'].join('\n'),
    );
    fs.writeFileSync(aePath, await aeZip.generateAsync({ type: 'nodebuffer' }));

    const cacheDir = path.join(tmpDir, 'cache-strict');
    const mogrtPath = await ensurePackagedMogrtFromAegraphic(cacheDir, {
      aegraphicPath: aePath,
      width: 3840,
      height: 2160,
      frameRate: 29.97,
    });

    const rawZip = fs.readFileSync(mogrtPath);
    const outZip = await JSZip.loadAsync(rawZip);

    // 1. Validate thumb.png signature, IHDR, IDAT (zlib DEFLATE + Adler32), IEND, and CRC32s
    const thumbBuf = await outZip.file('thumb.png')!.async('nodebuffer');
    expect(Array.from(thumbBuf.subarray(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const calcCrc32 = (b: Buffer) => {
      let c = 0xffffffff;
      for (let i = 0; i < b.length; i += 1) {
        c ^= b[i];
        for (let k = 0; k < 8; k += 1) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      return (c ^ 0xffffffff) >>> 0;
    };
    let pngPos = 8;
    const chunkTypes: string[] = [];
    while (pngPos + 12 <= thumbBuf.length) {
      const len = thumbBuf.readUInt32BE(pngPos);
      const type = thumbBuf.subarray(pngPos + 4, pngPos + 8).toString('ascii');
      const data = thumbBuf.subarray(pngPos + 8, pngPos + 8 + len);
      const storedCrc = thumbBuf.readUInt32BE(pngPos + 8 + len);
      expect(storedCrc).toBe(calcCrc32(thumbBuf.subarray(pngPos + 4, pngPos + 8 + len)));
      chunkTypes.push(type);
      if (type === 'IHDR') {
        expect(data.readUInt32BE(0)).toBe(640);
        expect(data.readUInt32BE(4)).toBe(360);
        expect(data[8]).toBe(8);
        expect(data[9]).toBe(6);
      } else if (type === 'IDAT') {
        expect((data[0] * 256 + data[1]) % 31).toBe(0);
        const inflated = zlib.inflateSync(data);
        expect(inflated.length).toBe(360 * (1 + 640 * 4));
        expect(inflated[0]).toBe(0);
        let s1 = 1;
        let s2 = 0;
        for (const byte of inflated) {
          s1 = (s1 + byte) % 65521;
          s2 = (s2 + s1) % 65521;
        }
        expect(data.readUInt32BE(data.length - 4)).toBe((((s2 << 16) | s1) >>> 0));
      }
      pngPos += 12 + len;
      if (type === 'IEND') break;
    }
    expect(chunkTypes).toEqual(['IHDR', 'IDAT', 'IEND']);
    expect(pngPos).toBe(thumbBuf.length);

    // 2. Verify ZIP LFH & CD CRC32/sizes/method match for project.aegraphic
    let eocdOff = -1;
    for (let i = rawZip.length - 22; i >= Math.max(0, rawZip.length - 65557); i -= 1) {
      if (rawZip[i] === 0x50 && rawZip[i + 1] === 0x4b && rawZip[i + 2] === 0x05 && rawZip[i + 3] === 0x06) {
        eocdOff = i;
        break;
      }
    }
    expect(eocdOff).toBeGreaterThan(-1);
    const cdCount = rawZip.readUInt16LE(eocdOff + 10);
    let cdCur = rawZip.readUInt32LE(eocdOff + 16);
    let verifiedAeZipEntry = false;
    for (let i = 0; i < cdCount; i += 1) {
      const cdVerNeed = rawZip.readUInt16LE(cdCur + 6);
      const cdMethod = rawZip.readUInt16LE(cdCur + 10);
      const cdCrc = rawZip.readUInt32LE(cdCur + 16);
      const cdComp = rawZip.readUInt32LE(cdCur + 20);
      const cdUncomp = rawZip.readUInt32LE(cdCur + 24);
      const nLen = rawZip.readUInt16LE(cdCur + 28);
      const eLen = rawZip.readUInt16LE(cdCur + 30);
      const cLen = rawZip.readUInt16LE(cdCur + 32);
      const lfhOff = rawZip.readUInt32LE(cdCur + 42);
      const entryName = rawZip.subarray(cdCur + 46, cdCur + 46 + nLen).toString('utf8');
      cdCur += 46 + nLen + eLen + cLen;

      if (cdMethod === 8) {
        expect(cdVerNeed).toBe(0x14);
        expect(rawZip.readUInt16LE(lfhOff + 4)).toBe(0x14);
      }

      if (entryName === 'project.aegraphic') {
        expect(cdMethod).toBe(8);
        expect(rawZip.readUInt16LE(lfhOff + 8)).toBe(8);
        expect(rawZip.readUInt32LE(lfhOff + 14)).toBe(cdCrc);
        expect(rawZip.readUInt32LE(lfhOff + 18)).toBe(cdComp);
        expect(rawZip.readUInt32LE(lfhOff + 22)).toBe(cdUncomp);
        verifiedAeZipEntry = true;
      }
    }
    expect(verifiedAeZipEntry).toBe(true);

    // 3. Verify 35 en_US keys, APC Colorama matchName, and zero NaN/null/undefined leaks
    const defJson = JSON.parse(await outZip.file('definition.json')!.async('string')) as Record<string, unknown>;
    expect(defJson.usedEffects).toEqual(['APC Colorama']);
    const enUs = (defJson.sourceInfoLocalized as { en_US: Record<string, unknown> }).en_US;
    expect(Object.keys(enUs)).toHaveLength(35);
    const walkCheck = (val: unknown): void => {
      expect(val).not.toBeNull();
      expect(val).not.toBeUndefined();
      if (typeof val === 'number') expect(Number.isFinite(val)).toBe(true);
      else if (Array.isArray(val)) val.forEach(walkCheck);
      else if (val && typeof val === 'object') Object.values(val).forEach(walkCheck);
    };
    walkCheck(defJson);

    // 4. Stale legacy apiVersion 2.2 cache or non-PNG thumb cache gets invalidated and rebuilt
    const staleZip = new JSZip();
    staleZip.file('definition.json', JSON.stringify({ apiVersion: '2.2', capsuleID: 'old', capsuleName: 'Old' }));
    staleZip.file('project.aegraphic', Buffer.from([1, 2, 3]));
    staleZip.file('thumb.png', Buffer.from([0, 0, 0, 0]));
    fs.writeFileSync(mogrtPath, await staleZip.generateAsync({ type: 'nodebuffer' }));
    const rebuilt = await ensurePackagedMogrtFromAegraphic(cacheDir, {
      aegraphicPath: aePath,
      width: 3840,
      height: 2160,
      frameRate: 29.97,
    });
    const rebuiltDef = JSON.parse(
      await (await JSZip.loadAsync(fs.readFileSync(rebuilt))).file('definition.json')!.async('string'),
    ) as { apiVersion: string };
    expect(rebuiltDef.apiVersion).toBe('1.4');

    // Stale v3 (apiVersion 1.8 / hardcoded 000006f1 / verNeed 0x0a) cache is invalidated
    const staleV3Zip = new JSZip();
    staleV3Zip.file(
      'definition.json',
      JSON.stringify({
        apiVersion: '1.8',
        capsuleID: 'stale-v3',
        capsuleName: 'Simple',
        clientControls: [{ id: 'x', name: 'BadNameProp', type: 2 }],
        sourceInfoLocalized: {
          en_US: {
            id: '000006f1-0000-0000-0000-000000000000',
            hasvideo: true,
            ismedia: false,
            inpoint: { scale: 1, value: 0 },
            outpoint: { scale: 254016000000, value: 1270080000000 },
            duration: { scale: 254016000000, value: 1270080000000 },
            capsuleparams: { capParams: [] },
          },
        },
      }),
    );
    staleV3Zip.file('project.aegraphic', Buffer.from([1, 2, 3]));
    staleV3Zip.file('thumb.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    fs.writeFileSync(mogrtPath, await staleV3Zip.generateAsync({ type: 'nodebuffer' }));
    const rebuiltFromV3 = await ensurePackagedMogrtFromAegraphic(cacheDir, {
      aegraphicPath: aePath,
      width: 3840,
      height: 2160,
      frameRate: 29.97,
    });
    const rebuiltV3Def = JSON.parse(
      await (await JSZip.loadAsync(fs.readFileSync(rebuiltFromV3))).file('definition.json')!.async('string'),
    ) as {
      apiVersion: string;
      sourceInfoLocalized: { en_US: { id: string; inpoint: { value: number } } };
    };
    expect(rebuiltV3Def.apiVersion).toBe('1.4');
    expect(rebuiltV3Def.sourceInfoLocalized.en_US.id).toBe('00000001-0000-0000-0000-000000000000');
    expect(rebuiltV3Def.sourceInfoLocalized.en_US.inpoint.value).toBe(-400000);
  });

  it('uses real RIFX .aep target comp sourceIdUuid, compName, compact INT32 cdta rationals, and 0x14 ZIP headers (including real Simple Shapes 1 & Map when present)', async () => {
    const cacheDir = path.join(tmpDir, 'cache-real');

    // Deterministic synthetic multi-comp RIFX archive (always runs)
    const u32 = (n: number) => {
      const b = Buffer.alloc(4);
      b.writeUInt32BE(n, 0);
      return b;
    };
    const buildCdta = (width: number, height: number, step: number, scale: number, dur: number, flags: number) => {
      const d = Buffer.alloc(180, 0);
      d.writeUInt32BE(step, 4);
      d.writeUInt32BE(scale, 8);
      d.writeInt32BE(dur, 44);
      d.writeUInt32BE(scale, 48);
      d.writeUInt32BE(flags, 136);
      d.writeUInt16BE(width, 140);
      d.writeUInt16BE(height, 142);
      d.writeUInt32BE(Math.round((scale / step) * 65536), 156);
      return d;
    };
    const buildIdta = (itemType: number, itemId: number) => {
      const b = Buffer.alloc(24, 0);
      b.writeUInt16BE(itemType, 0);
      b.writeUInt32BE(itemId, 16);
      return b;
    };
    const helperComp = makeList('Item', [
      makeChunk('idta', buildIdta(4, 2140865806)),
      makeChunk('Utf8', Buffer.from('Simple Shapes 1', 'utf8')),
      makeChunk('cdta', buildCdta(1920, 1080, 800, 23976, 1438400, 0)),
      makeList('CIF3', [makeList('CapS', [makeChunk('Utf8', Buffer.from('Untitled', 'utf8'))])]),
    ]);
    const mainComp = makeList('Item', [
      makeChunk('idta', buildIdta(4, 2140871275)),
      makeChunk('Utf8', Buffer.from('Simple Shapes 1', 'utf8')),
      makeChunk('cdta', buildCdta(3840, 2160, 800, 23976, 96000, 0x0400)),
      makeList('CIF3', [
        makeList('CapS', [makeChunk('Utf8', Buffer.from('Simple Shapes 1', 'utf8'))]),
        makeList('CCtl', [
          makeList('CpS2', [makeList('CsCt', [makeChunk('Utf8', Buffer.from('Scale', 'utf8'))])]),
          makeChunk('Utf8', Buffer.from('6fcc229b-28ea-43bb-be90-6d3de7d23c1d', 'utf8')),
          makeChunk('CTyp', u32(MogrtControlType.Slider)),
          makeChunk('CVal', (() => { const b = Buffer.alloc(8); b.writeDoubleBE(100, 0); return b; })()),
        ]),
      ]),
    ]);
    const rifxBody = Buffer.concat([Buffer.from('Egg!', 'ascii'), makeList('Fold', [helperComp, mainComp])]);
    const rifxHdr = Buffer.alloc(8);
    rifxHdr.write('RIFX', 0, 4, 'ascii');
    rifxHdr.writeUInt32BE(rifxBody.length, 4);
    const synthAeZip = new JSZip();
    synthAeZip.file('Glitch_tmp_mogrt_2140871275_export.aep', Buffer.concat([rifxHdr, rifxBody]));
    const synthAePath = path.join(tmpDir, 'synth-rifx', 'Simple Shapes 1 (4004ab0a).aegraphic');
    fs.mkdirSync(path.dirname(synthAePath), { recursive: true });
    fs.writeFileSync(synthAePath, await synthAeZip.generateAsync({ type: 'nodebuffer' }));

    const outSynth = await ensurePackagedMogrtFromAegraphic(cacheDir, {
      aegraphicPath: synthAePath,
      clipName: 'Simple Shapes 1 (4004ab0a)',
      width: 1920,
      height: 1080,
      frameRate: 60,
      durationSeconds: 5,
    });
    const zSynth = await JSZip.loadAsync(fs.readFileSync(outSynth));
    const defSynth = JSON.parse(await zSynth.file('definition.json')!.async('string')) as Record<string, unknown>;
    const enUsSynth = (defSynth.sourceInfoLocalized as { en_US: Record<string, unknown> }).en_US;
    expect(defSynth.apiVersion).toBe('1.4');
    expect(defSynth.capsuleName).toBe('Simple Shapes 1 (4004ab0a)');
    expect(enUsSynth.id).toBe('7f9b1a6b-0000-0000-0000-000000000000');
    expect(enUsSynth.name).toBe('Simple Shapes 1');
    expect(enUsSynth.framesize).toEqual({ size: { x: 3840, y: 2160 }, topleft: { x: 0, y: 0 } });
    expect(enUsSynth.framerate).toEqual({ ticksperframe: 8475667200 });
    expect(enUsSynth.duration).toEqual({ scale: 250, value: 1001 });
    expect(enUsSynth.workoutpoint).toEqual({ scale: 250, value: 1001 });
    expect(enUsSynth.inpoint).toEqual({ scale: 1, value: -400000 });
    expect(enUsSynth.outpoint).toEqual({ scale: 1, value: -400000 });

    const simpleReal =
      'G:\\Diolinux\\Projetos\\Finalizados\\2026\\Novembro\\X - NAS Ugreen\\Animation Composer\\Packs\\Assets\\Simple Shapes 1 (4004ab0a) #282daa48_3840x2160.aegraphic';
    const mapReal =
      'G:\\Diolinux\\Projetos\\Finalizados\\2026\\Novembro\\X - NAS Ugreen\\Animation Composer\\Packs\\Assets\\Map - Random Rotating Stripes (ae64f693) #9f22ad25_3840x2160.aegraphic';

    if (fs.existsSync(simpleReal)) {
      const outSimple = await ensurePackagedMogrtFromAegraphic(cacheDir, {
        aegraphicPath: simpleReal,
        clipName: 'Simple Shapes 1 (4004ab0a)',
        width: 1920,
        height: 1080,
        frameRate: 60,
        durationSeconds: 5,
      });
      const rawBuf = fs.readFileSync(outSimple);
      const z = await JSZip.loadAsync(rawBuf);
      const def = JSON.parse(await z.file('definition.json')!.async('string')) as Record<string, unknown>;
      const enUs = (def.sourceInfoLocalized as { en_US: Record<string, unknown> }).en_US;
      expect(def.apiVersion).toBe('1.4');
      expect(def.capsuleName).toBe('Simple Shapes 1 (4004ab0a)');
      expect(enUs.id).toBe('7f9b1a6b-0000-0000-0000-000000000000');
      expect(enUs.name).toBe('Simple Shapes 1');
      expect(enUs.framesize).toEqual({ size: { x: 3840, y: 2160 }, topleft: { x: 0, y: 0 } });
      expect(enUs.framerate).toEqual({ ticksperframe: 8475667200 });
      expect(enUs.isdropframe).toBe(true);
      expect(enUs.duration).toEqual({ scale: 250, value: 1001 });
      expect(enUs.workoutpoint).toEqual({ scale: 250, value: 1001 });
      expect(enUs.inpoint).toEqual({ scale: 1, value: -400000 });
      expect(enUs.outpoint).toEqual({ scale: 1, value: -400000 });
      expect((def.clientControls as Array<Record<string, unknown>>).every((c) => !('name' in c))).toBe(true);
    }

    if (fs.existsSync(mapReal)) {
      const outMap = await ensurePackagedMogrtFromAegraphic(cacheDir, {
        aegraphicPath: mapReal,
        clipName: 'Map - Random Rotating Stripes (ae64f693)',
        durationSeconds: 5,
      });
      const z = await JSZip.loadAsync(fs.readFileSync(outMap));
      const def = JSON.parse(await z.file('definition.json')!.async('string')) as Record<string, unknown>;
      const enUs = (def.sourceInfoLocalized as { en_US: Record<string, unknown> }).en_US;
      expect(enUs.id).toBe('7f9b1ab4-0000-0000-0000-000000000000');
      expect(enUs.name).toBe('Map - Random Rotating Stripes');
      expect(enUs.duration).toEqual({ scale: 3000, value: 187187 });
    }
  });
});
