import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  buildSyntheticMediaPrprojXml,
  ensureSyntheticMediaPrprojFile,
  parseColorHexToRgb,
} from '../src/node/valetPrprojBuilder';

function collectAttrValues(xml: string, attr: string): string[] {
  const re = new RegExp(`${attr}="([^"]+)"`, 'g');
  const values: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml)) !== null) {
    values.push(match[1]);
  }
  return values;
}

describe('valetPrprojBuilder', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-prproj-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('parses valid 6-digit hex colors and safely defaults invalid or missing inputs to black', () => {
    expect(parseColorHexToRgb('#3D8BFF')).toEqual({ r: 61, g: 139, b: 255 });
    expect(parseColorHexToRgb('  3d8bff  ')).toEqual({ r: 61, g: 139, b: 255 });
    expect(parseColorHexToRgb('#ffffff')).toEqual({ r: 255, g: 255, b: 255 });
    expect(parseColorHexToRgb('#000000')).toEqual({ r: 0, g: 0, b: 0 });

    expect(parseColorHexToRgb(undefined)).toEqual({ r: 0, g: 0, b: 0 });
    expect(parseColorHexToRgb('')).toEqual({ r: 0, g: 0, b: 0 });
    expect(parseColorHexToRgb('#fff')).toEqual({ r: 0, g: 0, b: 0 });
    expect(parseColorHexToRgb('#GGGGGG')).toEqual({ r: 0, g: 0, b: 0 });
    expect(parseColorHexToRgb('#12345678')).toEqual({ r: 0, g: 0, b: 0 });
    expect(parseColorHexToRgb('blue')).toEqual({ r: 0, g: 0, b: 0 });
  });

  it('generates Premiere adjustment layer XML with connected object graph, ticks, PAR, and XML escaping', () => {
    const rawName = 'Adj & "1080" <v1> \'test\'';
    const xml = buildSyntheticMediaPrprojXml({
      kind: 'adjustment',
      width: 1080,
      height: 1920,
      frameRate: 29.97,
      pixelAspectRatio: { num: 4, den: 3 },
      name: rawName,
    });

    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain('<PremiereData Version="3">');
    expect(xml).toContain('</PremiereData>');

    // Required Premiere ClassIDs & Versions
    expect(xml).toContain('ClassID="62ad66dd-0dcd-42da-a660-6d8fbde94876" Version="38"');
    expect(xml).toContain('ClassID="1c307a89-9318-47d7-a583-bf2553736543" Version="1"');
    expect(xml).toContain('ClassID="cb4e0ed7-aca1-4171-8525-e3658dec06dd" Version="1"');
    expect(xml).toContain('ClassID="fb11c33a-b0a9-4465-aa94-b6d5db2628cf" Version="11"');
    expect(xml).toContain('ClassID="9308dbef-2440-4acb-9ab2-953b9a4e82ec" Version="11"');
    expect(xml).toContain('ClassID="77ab7fdd-dcdf-465d-9906-7a330ca1e738" Version="8"');
    expect(xml).not.toContain('77ab7fdd-dcdf-465d-9906-7a330ca1ec17');
    expect(xml).toContain('ClassID="a3127a8c-95d4-456e-a7f5-171b3f922426" Version="1"');
    expect(xml).toContain('ClassID="e64ddf74-8fac-4682-8aa8-0e0ca2248949" Version="2"');
    expect(xml).toContain('ClassID="7a5c103e-f3ac-4391-b6b4-7cc3d2f9a7ff" Version="27"');
    expect(xml).toContain('ClassID="a36e4719-3ec6-4a0c-ab11-8b4aab377aa5" Version="19"');
    expect(xml).toContain('ClassID="50c16708-a1a1-4d2f-98d5-4e283ae28353"');
    expect(xml).toContain('ClassID="58474264-30c4-43a2-bba5-dc0812df8a3a"');

    // Root <Project ObjectRef="1"/> before <Project ObjectID="1" ...> and <NextID>100</NextID>
    const refIdx = xml.indexOf('<Project ObjectRef="1"/>');
    const objIdx = xml.indexOf('<Project ObjectID="1"');
    expect(refIdx).toBeGreaterThan(-1);
    expect(objIdx).toBeGreaterThan(refIdx);
    expect(xml).toContain('<NextID>100</NextID>');
    expect(xml).not.toContain('<NextObjectID>');

    // <MasterClip> references <AudioClipChannelGroups ObjectRef="4"/>
    const masterClipMatch = /<MasterClip[\s\S]*?<\/MasterClip>/.exec(xml);
    expect(masterClipMatch).not.toBeNull();
    expect(masterClipMatch![0]).toContain('<AudioClipChannelGroups ObjectRef="4"/>');
    expect(masterClipMatch![0]).not.toContain('<ClipChannelGroupVectorSerializer ObjectRef="4"/>');

    // <VideoClip> does not include unused <FrameRate>
    const videoClipMatch = /<VideoClip[\s\S]*?<\/VideoClip>/.exec(xml);
    expect(videoClipMatch).not.toBeNull();
    expect(videoClipMatch![0]).not.toContain('<FrameRate>');

    // Adjustment layer & Black Video properties
    expect(xml).toContain('<IsAdjustmentLayer>true</IsAdjustmentLayer>');
    expect(xml).toContain('<FilePath>1112293707</FilePath>');
    expect(xml).toContain('<ActualMediaFilePath>1112293707</ActualMediaFilePath>');
    expect(xml).toContain('<ImplementationID>42008e7a-de6f-4270-96de-7e287abb9b4b</ImplementationID>');
    expect(xml).not.toContain('<ImporterPrefs');

    // ProjectSettings -> VideoSettings structure
    expect(xml).toContain('<ProjectSettings ObjectRef=');
    expect(xml).toContain('<VideoSettings ObjectRef=');
    const videoSettingsMatch = /<VideoSettings ObjectID="[^"]+"[\s\S]*?<\/VideoSettings>/.exec(xml);
    expect(videoSettingsMatch).not.toBeNull();
    expect(videoSettingsMatch![0]).toContain('<FrameSize>0,0,1080,1920</FrameSize>');
    expect(videoSettingsMatch![0]).toContain('<PixelAspectRatio>4,3</PixelAspectRatio>');
    expect(videoSettingsMatch![0]).toContain('<FrameRate>8475675676</FrameRate>');
    expect(videoSettingsMatch![0]).not.toContain('<FrameRect>');

    // VideoStream properties & PAR override flags
    const videoStreamMatch = /<VideoStream ObjectID="[^"]+"[\s\S]*?<\/VideoStream>/.exec(xml);
    expect(videoStreamMatch).not.toBeNull();
    expect(videoStreamMatch![0]).toContain('<FrameRect>0,0,1080,1920</FrameRect>');
    expect(videoStreamMatch![0]).toContain('<FrameRate>8475675676</FrameRate>');
    expect(videoStreamMatch![0]).toContain('<IsStill>true</IsStill>');
    expect(videoStreamMatch![0]).toContain('<OriginalPAR>4,3</OriginalPAR>');
    expect(videoStreamMatch![0]).toContain('<IsPAROverridden>false</IsPAROverridden>');
    expect(videoStreamMatch![0]).not.toContain('<PixelAspectRatio>');

    // XML escaping for unsafe characters in spec.name
    expect(xml).toContain('Adj &amp; &quot;1080&quot; &lt;v1&gt; &apos;test&apos;');
    expect(xml).not.toContain(rawName);

    // Every ObjectID/ObjectUID is unique and every ObjectRef/ObjectURef points to a defined target
    const rawObjectIds = collectAttrValues(xml, 'ObjectID');
    const rawObjectUids = collectAttrValues(xml, 'ObjectUID');
    const objectIds = new Set(rawObjectIds);
    const objectUids = new Set(rawObjectUids);
    expect(objectIds.size).toBe(rawObjectIds.length);
    expect(objectUids.size).toBe(rawObjectUids.length);
    const objectRefs = collectAttrValues(xml, 'ObjectRef');
    const objectURefs = collectAttrValues(xml, 'ObjectURef');

    expect(objectRefs.length).toBeGreaterThan(0);
    expect(objectURefs.length).toBeGreaterThan(0);
    for (const ref of objectRefs) {
      expect(objectIds.has(ref)).toBe(true);
    }
    for (const uref of objectURefs) {
      expect(objectUids.has(uref)).toBe(true);
    }
  });

  it('writes valid gzipped .prproj file for RGB Solid matte and reuses deterministic path idempotently', () => {
    const spec = {
      kind: 'solid' as const,
      width: 1920,
      height: 1080,
      frameRate: 24,
      colorHex: '#3D8BFF',
      name: 'Albert Solid #3D8BFF 1920x1080',
    };

    const outPath = ensureSyntheticMediaPrprojFile(tmpDir, spec);
    expect(outPath).toBe(path.resolve(tmpDir, 'synthetic', 'solid-1920x1080-24-3d8bff.prproj'));
    expect(fs.existsSync(outPath)).toBe(true);

    const unzipped = zlib.gunzipSync(fs.readFileSync(outPath)).toString('utf8');
    expect(unzipped).toContain('Albert Solid #3D8BFF 1920x1080');
    expect(unzipped).toContain('<FrameRect>0,0,1920,1080</FrameRect>');
    expect(unzipped).toContain('<FrameRate>10584000000</FrameRate>');
    expect(unzipped).toContain('<FilePath>1129270354</FilePath>');
    expect(unzipped).toContain('<ActualMediaFilePath>1129270354</ActualMediaFilePath>');
    expect(unzipped).not.toContain('<IsAdjustmentLayer>true</IsAdjustmentLayer>');

    // Verify 8-byte base64 <ImporterPrefs>: LE COLORREF [R, G, B, 0xff] + uint32LE version 1
    const prefsMatch = /<ImporterPrefs[^>]*BinaryHash="([^"]+)"[^>]*>([^<]+)<\/ImporterPrefs>/.exec(unzipped);
    expect(prefsMatch).not.toBeNull();
    const binaryHashBlue = prefsMatch![1];
    expect(binaryHashBlue).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-000000000014$/);
    const decoded = Buffer.from(prefsMatch![2].trim(), 'base64');
    expect(decoded.length).toBe(8);
    expect(decoded[0]).toBe(0x3d); // R
    expect(decoded[1]).toBe(0x8b); // G
    expect(decoded[2]).toBe(0xff); // B
    expect(decoded[3]).toBe(0xff); // A
    expect(decoded.readUInt32LE(4)).toBe(1);

    // Distinct colors produce distinct BinaryHash values while identical colors reuse the same hash
    const redXml = buildSyntheticMediaPrprojXml({
      ...spec,
      colorHex: '#FF2200',
      name: 'Red Solid',
    });
    const redHashMatch = /<ImporterPrefs[^>]*BinaryHash="([^"]+)"/.exec(redXml);
    expect(redHashMatch).not.toBeNull();
    expect(redHashMatch![1]).not.toBe(binaryHashBlue);
    const sameBlueXml = buildSyntheticMediaPrprojXml({
      ...spec,
      width: 1280,
      height: 720,
      name: 'Different Dimensions Same Blue',
    });
    const sameBlueHashMatch = /<ImporterPrefs[^>]*BinaryHash="([^"]+)"/.exec(sameBlueXml);
    expect(sameBlueHashMatch).not.toBeNull();
    expect(sameBlueHashMatch![1]).toBe(binaryHashBlue);

    // Verify deterministic path reuse (idempotent without rewriting existing file)
    const sentinelTime = new Date(1_700_000_000_000);
    fs.utimesSync(outPath, sentinelTime, sentinelTime);
    const secondPath = ensureSyntheticMediaPrprojFile(tmpDir, spec);
    expect(secondPath).toBe(outPath);
    expect(fs.statSync(secondPath).mtimeMs).toBe(sentinelTime.getTime());

    // No leftover .tmp files in synthetic folder
    const files = fs.readdirSync(path.join(tmpDir, 'synthetic'));
    expect(files).toEqual(['solid-1920x1080-24-3d8bff.prproj']);

    // Also verifies adjustment .prproj deterministic creation & gunzip round-trip
    const adjPath = ensureSyntheticMediaPrprojFile(tmpDir, {
      kind: 'adjustment',
      width: 1080,
      height: 1920,
      frameRate: 29.97,
      name: 'Albert Adjustment 1080x1920',
    });
    expect(adjPath).toBe(path.resolve(tmpDir, 'synthetic', 'adjustment-1080x1920-29.97-adj.prproj'));
    const adjXml = zlib.gunzipSync(fs.readFileSync(adjPath)).toString('utf8');
    expect(adjXml).toContain('<IsAdjustmentLayer>true</IsAdjustmentLayer>');
    expect(adjXml).toContain('<FilePath>1112293707</FilePath>');
    expect(adjXml).toContain('<FrameRect>0,0,1080,1920</FrameRect>');
  });

  it('defensively clamps invalid dimensions, non-positive/non-finite frame rates, and malformed solid colorHex', () => {
    const adjXml = buildSyntheticMediaPrprojXml({
      kind: 'adjustment',
      width: 0,
      height: -120,
      frameRate: -24,
      name: '\x00\x07',
    });
    expect(adjXml).toContain('<FrameRect>0,0,16,16</FrameRect>');
    expect(adjXml).toContain(`<FrameRate>${Math.round(254016000000 / 30)}</FrameRate>`);
    expect(adjXml).toContain('<Name>Albert Adjustment 16x16</Name>');

    const nanXml = buildSyntheticMediaPrprojXml({
      kind: 'solid',
      width: Number.NaN,
      height: Number.POSITIVE_INFINITY,
      frameRate: Number.NaN,
      colorHex: 'not-a-hex',
      name: 'Fallback Solid',
    });
    expect(nanXml).not.toContain('NaN');
    expect(nanXml).not.toContain('Infinity');
    expect(nanXml).toContain(`<FrameRate>${Math.round(254016000000 / 30)}</FrameRate>`);
    expect(nanXml).toMatch(/<FrameRect>0,0,\d+,\d+<\/FrameRect>/);

    const outPath = ensureSyntheticMediaPrprojFile(tmpDir, {
      kind: 'solid',
      width: 8,
      height: 10.4,
      frameRate: 0,
      colorHex: '#ZZZZZZ',
      name: '   ',
    });
    expect(outPath).toBe(path.resolve(tmpDir, 'synthetic', 'solid-16x16-30-000000.prproj'));
    const unzipped = zlib.gunzipSync(fs.readFileSync(outPath)).toString('utf8');
    expect(unzipped).toContain('<FrameRect>0,0,16,16</FrameRect>');
    const prefsMatch = /<ImporterPrefs[^>]*>([^<]+)<\/ImporterPrefs>/.exec(unzipped);
    expect(prefsMatch).not.toBeNull();
    const decoded = Buffer.from(prefsMatch![1].trim(), 'base64');
    expect(Array.from(decoded)).toEqual([0, 0, 0, 0xff, 1, 0, 0, 0]);
  });

  it('prevents cache filename collisions across PAR, ticks, and custom names while handling corrupt caches and edge clamping', () => {
    // Reject blank or whitespace cacheDir
    expect(() =>
      ensureSyntheticMediaPrprojFile('   ', {
        kind: 'adjustment',
        width: 1920,
        height: 1080,
        frameRate: 30,
        name: 'Bad Cache',
      }),
    ).toThrow(/cacheDir/i);

    // Distinct PAR values must not collide
    const parDefault = ensureSyntheticMediaPrprojFile(tmpDir, {
      kind: 'solid',
      width: 1920,
      height: 1080,
      frameRate: 24,
      colorHex: '#3D8BFF',
      name: 'Albert Solid #3D8BFF 1920x1080',
    });
    const parAnamorphic = ensureSyntheticMediaPrprojFile(tmpDir, {
      kind: 'solid',
      width: 1920,
      height: 1080,
      frameRate: 24,
      pixelAspectRatio: { num: 4, den: 3 },
      colorHex: '#3D8BFF',
      name: 'Albert Solid #3D8BFF 1920x1080',
    });
    expect(parAnamorphic).not.toBe(parDefault);
    expect(zlib.gunzipSync(fs.readFileSync(parAnamorphic)).toString('utf8')).toContain(
      '<OriginalPAR>4,3</OriginalPAR>',
    );

    // Distinct custom names must not collide
    const customNameA = ensureSyntheticMediaPrprojFile(tmpDir, {
      kind: 'solid',
      width: 1920,
      height: 1080,
      frameRate: 24,
      colorHex: '#3D8BFF',
      name: 'Brand Blue Primary',
    });
    const customNameB = ensureSyntheticMediaPrprojFile(tmpDir, {
      kind: 'solid',
      width: 1920,
      height: 1080,
      frameRate: 24,
      colorHex: '#3D8BFF',
      name: 'Brand Blue Secondary',
    });
    expect(customNameA).not.toBe(parDefault);
    expect(customNameB).not.toBe(parDefault);
    expect(customNameA).not.toBe(customNameB);
    expect(zlib.gunzipSync(fs.readFileSync(customNameB)).toString('utf8')).toContain(
      '<Name>Brand Blue Secondary</Name>',
    );

    // Distinct exact ticks (e.g. 29.97 vs 30000/1001) must not collide
    const ntscDecimal = ensureSyntheticMediaPrprojFile(tmpDir, {
      kind: 'adjustment',
      width: 1920,
      height: 1080,
      frameRate: 29.97,
      name: 'Albert Adjustment 1920x1080',
    });
    const ntscRational = ensureSyntheticMediaPrprojFile(tmpDir, {
      kind: 'adjustment',
      width: 1920,
      height: 1080,
      frameRate: 30000 / 1001,
      name: 'Albert Adjustment 1920x1080',
    });
    expect(ntscRational).not.toBe(ntscDecimal);

    // 0-byte or corrupt cached .prproj triggers atomic rebuild
    fs.writeFileSync(parDefault, Buffer.alloc(0));
    const rebuiltFromEmpty = ensureSyntheticMediaPrprojFile(tmpDir, {
      kind: 'solid',
      width: 1920,
      height: 1080,
      frameRate: 24,
      colorHex: '#3D8BFF',
      name: 'Albert Solid #3D8BFF 1920x1080',
    });
    expect(rebuiltFromEmpty).toBe(parDefault);
    expect(fs.statSync(parDefault).size).toBeGreaterThan(0);
    expect(zlib.gunzipSync(fs.readFileSync(parDefault)).toString('utf8')).toContain(
      '<FilePath>1129270354</FilePath>',
    );

    fs.writeFileSync(parDefault, Buffer.from('not-gzipped-corrupt-data'));
    ensureSyntheticMediaPrprojFile(tmpDir, {
      kind: 'solid',
      width: 1920,
      height: 1080,
      frameRate: 24,
      colorHex: '#3D8BFF',
      name: 'Albert Solid #3D8BFF 1920x1080',
    });
    expect(zlib.gunzipSync(fs.readFileSync(parDefault)).toString('utf8')).toContain(
      '<FilePath>1129270354</FilePath>',
    );

    // Sub-micro PAR rounds to 0 -> falls back to 1,1; sub-micro fps clamps cleanly without Infinity;
    // XML 1.0 strips \uFFFE, \uFFFF, lone UTF-16 surrogates while keeping valid surrogate pairs
    const edgeXml = buildSyntheticMediaPrprojXml({
      kind: 'adjustment',
      width: 1920,
      height: 1080,
      frameRate: 1e-300,
      pixelAspectRatio: { num: 1, den: 1e-7 },
      name: 'Clip \uFFFE\uFFFF\uD800\uDC00_bad_\uD83D_\uDC00_ok_\uD83C\uDFAC',
    });
    expect(edgeXml).toContain('<OriginalPAR>1,1</OriginalPAR>');
    expect(edgeXml).toContain('<PixelAspectRatio>1,1</PixelAspectRatio>');
    expect(edgeXml).not.toContain('<OriginalPAR>1,0</OriginalPAR>');
    expect(edgeXml).not.toContain('<PixelAspectRatio>1,0</PixelAspectRatio>');
    expect(edgeXml).not.toContain('Infinity');
    expect(edgeXml).toContain(`<FrameRate>${Math.round(254016000000 / 0.01)}</FrameRate>`);
    expect(edgeXml).toContain('<Name>Clip \uD800\uDC00_bad___ok_\uD83C\uDFAC</Name>');
  });

  it('builds .aegraphic adjustment layer XML with native AEGraphic ImplementationID, AdjustmentLayer on VideoClip, escaped path, and collision-free cache filename', () => {
    const rawAePath = 'G:\\Assets\\Animation & Composer\\Map - \'Stripes\' "v1" <test>.aegraphic';
    const xml = buildSyntheticMediaPrprojXml({
      kind: 'adjustment',
      width: 3840,
      height: 2160,
      frameRate: 29.97,
      aegraphicMediaPath: rawAePath,
      name: 'Map - Random Rotating Stripes (ae64f693)',
    });

    expect(xml).toContain('<ImplementationID>ec341e53-60c2-4d89-abfc-bdb5c0ff2e0b</ImplementationID>');
    expect(xml).not.toContain('42008e7a-de6f-4270-96de-7e287abb9b4b');
    expect(xml).not.toContain('<Infinite>true</Infinite>');
    expect(xml).not.toContain('<ImporterPrefs');

    const escapedPath =
      'G:\\Assets\\Animation &amp; Composer\\Map - &apos;Stripes&apos; &quot;v1&quot; &lt;test&gt;.aegraphic';
    expect(xml).toContain(`<FilePath>${escapedPath}</FilePath>`);
    expect(xml).toContain(`<ActualMediaFilePath>${escapedPath}</ActualMediaFilePath>`);
    expect(xml).not.toContain(rawAePath);

    const masterClipMatch = /<MasterClip[\s\S]*?<\/MasterClip>/.exec(xml);
    expect(masterClipMatch).not.toBeNull();
    expect(masterClipMatch![0]).toContain('<IsAdjustmentLayer>true</IsAdjustmentLayer>');

    const videoClipMatch = /<VideoClip[\s\S]*?<\/VideoClip>/.exec(xml);
    expect(videoClipMatch).not.toBeNull();
    expect(videoClipMatch![0]).toContain('<AdjustmentLayer>true</AdjustmentLayer>');

    // All ObjectIDs/ObjectUIDs unique and refs resolvable
    const objectIds = new Set(collectAttrValues(xml, 'ObjectID'));
    const objectUids = new Set(collectAttrValues(xml, 'ObjectUID'));
    for (const ref of collectAttrValues(xml, 'ObjectRef')) {
      expect(objectIds.has(ref)).toBe(true);
    }
    for (const uref of collectAttrValues(xml, 'ObjectURef')) {
      expect(objectUids.has(uref)).toBe(true);
    }

    // Distinct cache paths for plain adjustment, aegraphic A, aegraphic B, and explicit isAdjustmentLayer flag
    const plainAdjPath = ensureSyntheticMediaPrprojFile(tmpDir, {
      kind: 'adjustment',
      width: 3840,
      height: 2160,
      frameRate: 29.97,
      name: 'Map - Random Rotating Stripes (ae64f693)',
    });
    const aegPathA = ensureSyntheticMediaPrprojFile(tmpDir, {
      kind: 'adjustment',
      width: 3840,
      height: 2160,
      frameRate: 29.97,
      aegraphicMediaPath: rawAePath,
      name: 'Map - Random Rotating Stripes (ae64f693)',
    });
    const aegPathB = ensureSyntheticMediaPrprojFile(tmpDir, {
      kind: 'adjustment',
      width: 3840,
      height: 2160,
      frameRate: 29.97,
      aegraphicMediaPath: 'G:\\Assets\\Animation\\Other.aegraphic',
      name: 'Map - Random Rotating Stripes (ae64f693)',
    });
    const aegNonAdj = ensureSyntheticMediaPrprojFile(tmpDir, {
      kind: 'adjustment',
      width: 3840,
      height: 2160,
      frameRate: 29.97,
      aegraphicMediaPath: rawAePath,
      isAdjustmentLayer: false,
      name: 'Map - Random Rotating Stripes (ae64f693)',
    });
    const aegSolidAsAdj = ensureSyntheticMediaPrprojFile(tmpDir, {
      kind: 'solid',
      width: 3840,
      height: 2160,
      frameRate: 29.97,
      aegraphicMediaPath: rawAePath,
      isAdjustmentLayer: true,
      name: 'Map - Random Rotating Stripes (ae64f693)',
    });
    expect(aegPathA).not.toBe(plainAdjPath);
    expect(aegPathB).not.toBe(aegPathA);
    expect(aegNonAdj).not.toBe(aegPathA);
    expect(aegSolidAsAdj).not.toBe(aegPathA);
    expect(aegPathA).toMatch(/-aeg[0-9a-f]{12}\.prproj$/);

    const unzippedA = zlib.gunzipSync(fs.readFileSync(aegPathA)).toString('utf8');
    expect(unzippedA).toContain('<ImplementationID>ec341e53-60c2-4d89-abfc-bdb5c0ff2e0b</ImplementationID>');
    expect(unzippedA).toContain('<AdjustmentLayer>true</AdjustmentLayer>');
    expect(unzippedA).toContain('<IsAdjustmentLayer>true</IsAdjustmentLayer>');

    const unzippedNonAdj = zlib.gunzipSync(fs.readFileSync(aegNonAdj)).toString('utf8');
    expect(unzippedNonAdj).toContain('<ImplementationID>ec341e53-60c2-4d89-abfc-bdb5c0ff2e0b</ImplementationID>');
    expect(unzippedNonAdj).not.toContain('<IsAdjustmentLayer>true</IsAdjustmentLayer>');
    expect(unzippedNonAdj).not.toContain('<AdjustmentLayer>true</AdjustmentLayer>');
    expect(unzippedNonAdj).not.toContain('<Infinite>true</Infinite>');

    const unzippedSolidAdj = zlib.gunzipSync(fs.readFileSync(aegSolidAsAdj)).toString('utf8');
    expect(unzippedSolidAdj).toContain('<IsAdjustmentLayer>true</IsAdjustmentLayer>');
    expect(unzippedSolidAdj).toContain('<AdjustmentLayer>true</AdjustmentLayer>');
    expect(unzippedSolidAdj).not.toContain('<ImporterPrefs');

    // Gzipped file without <PremiereData is treated as invalid cache and rebuilt cleanly
    fs.writeFileSync(aegPathA, zlib.gzipSync(Buffer.from('<InvalidXml/>', 'utf8')));
    ensureSyntheticMediaPrprojFile(tmpDir, {
      kind: 'adjustment',
      width: 3840,
      height: 2160,
      frameRate: 29.97,
      aegraphicMediaPath: rawAePath,
      name: 'Map - Random Rotating Stripes (ae64f693)',
    });
    expect(zlib.gunzipSync(fs.readFileSync(aegPathA)).toString('utf8')).toContain('<PremiereData');

    // Whitespace-only aegraphicMediaPath falls back to standard black adjustment layer
    const blankAegXml = buildSyntheticMediaPrprojXml({
      kind: 'adjustment',
      width: 1920,
      height: 1080,
      frameRate: 30,
      aegraphicMediaPath: '   ',
      name: 'Blank Aeg',
    });
    expect(blankAegXml).toContain('<FilePath>1112293707</FilePath>');
    expect(blankAegXml).toContain('<Infinite>true</Infinite>');
    expect(blankAegXml).not.toContain('<AdjustmentLayer>true</AdjustmentLayer>');
  });
});
