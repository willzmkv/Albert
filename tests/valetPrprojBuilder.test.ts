import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import JSZip from 'jszip';
import {
  buildAdjustmentSequencePrprojXml,
  buildSyntheticMediaPrprojXml,
  computeAdjustmentSequenceGuid,
  computeAdjustmentSequenceName,
  ensureAdjustmentSequencePrprojFile,
  ensureSyntheticMediaPrprojFile,
  parseColorHexToRgb,
  resolveDefaultTextMogrtPath,
} from '../src/node/valetPrprojBuilder';
import { MogrtControlType } from '../src/shared/types';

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

  it('builds .aegraphic adjustment layer XML with native AEGraphic ImplementationID, Version=38 schema without AdjustmentLayer on MasterClip VideoClip, escaped path, and collision-free cache filename', () => {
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
    expect(xml).not.toContain('<IsStill>true</IsStill>');
    expect(xml).toContain('<TimeDisplay>102</TimeDisplay>');
    expect(xml).toContain('<FileKey>');
    expect(xml).toContain('<ContentAndMetadataState>');
    expect(xml).toContain('<FrameRate>8475667200</FrameRate>');
    expect(xml).toContain('<CodecType>1145854285</CodecType>');
    expect(xml).toContain('<AlphaType>1</AlphaType>');

    const impPrefsMatch = /<ImporterPrefs[^>]*BinaryHash="([^"]+)"[^>]*>([^<]+)<\/ImporterPrefs>/.exec(xml);
    expect(impPrefsMatch).not.toBeNull();
    expect(impPrefsMatch![1]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}000002d2$/);
    const impPrefsText = Buffer.from(impPrefsMatch![2].trim(), 'base64').toString('utf16le');
    expect(impPrefsText).toContain('"useAELib":true');
    expect(impPrefsText).toContain('"applicationID":"AfterEffects"');

    const modStateMatch = /<ModificationState[^>]*BinaryHash="([^"]+)"[^>]*>([^<]+)<\/ModificationState>/.exec(xml);
    expect(modStateMatch).not.toBeNull();
    expect(modStateMatch![1]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}0000001c$/);
    const contentStateMatch = /<ContentAndMetadataState>([^<]+)<\/ContentAndMetadataState>/.exec(xml);
    expect(contentStateMatch).not.toBeNull();
    expect(Buffer.from(modStateMatch![2].trim(), 'base64').toString('hex')).toBe(
      contentStateMatch![1].replace(/-/g, '').toLowerCase(),
    );

    const escapedPath =
      'G:\\Assets\\Animation &amp; Composer\\Map - &apos;Stripes&apos; &quot;v1&quot; &lt;test&gt;.aegraphic';
    expect(xml).toContain(`<FilePath>${escapedPath}</FilePath>`);
    expect(xml).toContain(`<ActualMediaFilePath>${escapedPath}</ActualMediaFilePath>`);
    expect(xml).not.toContain(rawAePath);

    // Consistent Premiere v38 schema across header and child objects
    expect(xml).toContain(`ClassID="62ad66dd-0dcd-42da-a660-6d8fbde94876" Version="38"`);
    expect(xml).toContain(`ClassID="50c16708-a1a1-4d2f-98d5-4e283ae28353" Version="1"`);
    expect(xml).toContain(`ClassID="58474264-30c4-43a2-bba5-dc0812df8a3a" Version="9">`);
    expect(xml).toContain('<FrameSize>0,0,3840,2160</FrameSize>');
    expect(xml).toContain('<PixelAspectRatio>1,1</PixelAspectRatio>');
    expect(xml).toContain('<MaximumBitDepth>false</MaximumBitDepth>');
    expect(xml).toContain('<NextID>100</NextID>');
    expect(xml).toContain(`ClassID="77ab7fdd-dcdf-465d-9906-7a330ca1e738" Version="8"`);
    expect(xml).toContain('<Clip Version="14">');
    expect(xml).toContain('<MediaSource Version="3">');
    expect(xml).toContain('<Content Version="6">');
    expect(xml).toContain('<ProxyEnabled>false</ProxyEnabled>');
    expect(xml).toContain('<ClipChannelVectors Version="1"/>');
    expect(xml).toContain(`ClassID="7a5c103e-f3ac-4391-b6b4-7cc3d2f9a7ff" Version="27"`);
    expect(xml).toContain(`ClassID="a36e4719-3ec6-4a0c-ab11-8b4aab377aa5" Version="19"`);

    const masterClipMatch = /<MasterClip[\s\S]*?<\/MasterClip>/.exec(xml);
    expect(masterClipMatch).not.toBeNull();
    expect(masterClipMatch![0]).toContain('Version="11"');
    expect(masterClipMatch![0]).toContain('<Node Version="1"/>');
    expect(masterClipMatch![0]).not.toContain('<MasterClipChangeVersion>');
    expect(masterClipMatch![0]).toContain('<IsAdjustmentLayer>true</IsAdjustmentLayer>');
    expect(masterClipMatch![0]).toMatch(
      /<Name>[^<]+<\/Name>\s*<IsAdjustmentLayer>true<\/IsAdjustmentLayer>/,
    );

    const mediaMatch = /<Media ObjectUID="[^"]+"[\s\S]*?<\/Media>/.exec(xml);
    expect(mediaMatch).not.toBeNull();
    expect(mediaMatch![0]).toContain('Version="27"');
    expect(mediaMatch![0]).toContain('<Node Version="1"/>');

    const videoClipMatch = /<VideoClip[\s\S]*?<\/VideoClip>/.exec(xml);
    expect(videoClipMatch).not.toBeNull();
    expect(videoClipMatch![0]).not.toContain('<ScaleToFrameSize>');
    expect(videoClipMatch![0]).not.toContain('<AdjustmentLayer>true</AdjustmentLayer>');
    expect(videoClipMatch![0]).not.toContain('<MarkerOwner');
    expect(xml).not.toContain('<Markers');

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
    expect(path.basename(aegPathA)).toMatch(/^aegraphic-3840x2160-29\.97-.*-aeg[0-9a-f]{12}-adj1\.prproj$/);
    expect(path.basename(aegNonAdj)).toMatch(/^aegraphic-3840x2160-29\.97-.*-aeg[0-9a-f]{12}-adj0\.prproj$/);
    expect(path.basename(aegSolidAsAdj)).toMatch(/^aegraphic-3840x2160-29\.97-.*-aeg[0-9a-f]{12}-adj1\.prproj$/);

    const unzippedA = zlib.gunzipSync(fs.readFileSync(aegPathA)).toString('utf8');
    expect(unzippedA).toContain('<ImplementationID>ec341e53-60c2-4d89-abfc-bdb5c0ff2e0b</ImplementationID>');
    expect(unzippedA).not.toContain('<AdjustmentLayer>true</AdjustmentLayer>');
    expect(unzippedA).toContain('<IsAdjustmentLayer>true</IsAdjustmentLayer>');
    expect(unzippedA).toContain('<ImporterPrefs Encoding="base64"');
    expect(unzippedA).toContain('<ModificationState Encoding="base64"');

    const unzippedNonAdj = zlib.gunzipSync(fs.readFileSync(aegNonAdj)).toString('utf8');
    expect(unzippedNonAdj).toContain('<ImplementationID>ec341e53-60c2-4d89-abfc-bdb5c0ff2e0b</ImplementationID>');
    expect(unzippedNonAdj).not.toContain('<IsAdjustmentLayer>true</IsAdjustmentLayer>');
    expect(unzippedNonAdj).not.toContain('<AdjustmentLayer>true</AdjustmentLayer>');
    expect(unzippedNonAdj).not.toContain('<Infinite>true</Infinite>');
    const aegAdjMasterUid = /<MasterClip\s+ObjectUID="([^"]+)"/.exec(unzippedA)?.[1];
    const aegNonAdjMasterUid = /<MasterClip\s+ObjectUID="([^"]+)"/.exec(unzippedNonAdj)?.[1];
    expect(aegAdjMasterUid).toBeTruthy();
    expect(aegNonAdjMasterUid).toBeTruthy();
    expect(aegAdjMasterUid).not.toBe(aegNonAdjMasterUid);
    const aegAdjClipGuid = /<ClipID>([^<]+)<\/ClipID>/.exec(unzippedA)?.[1];
    const aegNonAdjClipGuid = /<ClipID>([^<]+)<\/ClipID>/.exec(unzippedNonAdj)?.[1];
    expect(aegAdjClipGuid).toBeTruthy();
    expect(aegNonAdjClipGuid).toBeTruthy();
    expect(aegAdjClipGuid).not.toBe(aegNonAdjClipGuid);

    const unzippedSolidAdj = zlib.gunzipSync(fs.readFileSync(aegSolidAsAdj)).toString('utf8');
    expect(unzippedSolidAdj).toContain('<IsAdjustmentLayer>true</IsAdjustmentLayer>');
    expect(unzippedSolidAdj).not.toContain('<AdjustmentLayer>true</AdjustmentLayer>');
    expect(unzippedSolidAdj).toContain('<ImporterPrefs Encoding="base64"');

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

  it('embeds BlueprintVideoComponentChain and AE.ADBE Capsule Params when .aegraphic exists on disk', async () => {
    const chunk = (tag: string, payload: Buffer) => {
      const hdr = Buffer.alloc(8);
      hdr.write(tag, 0, 'ascii');
      hdr.writeUInt32BE(payload.length, 4);
      return Buffer.concat([hdr, payload, payload.length % 2 === 1 ? Buffer.from([0]) : Buffer.alloc(0)]);
    };
    const list = (type: string, items: Buffer[]) => chunk('LIST', Buffer.concat([Buffer.from(type, 'ascii'), ...items]));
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
      const b = Buffer.alloc(16);
      b.writeFloatBE(a, 0);
      b.writeFloatBE(bVal, 4);
      b.writeFloatBE(c, 8);
      b.writeFloatBE(d, 12);
      return b;
    };
    const f64x2 = (x: number, y: number) => {
      const b = Buffer.alloc(16);
      b.writeDoubleBE(x, 0);
      b.writeDoubleBE(y, 8);
      return b;
    };
    const aep = list('Egg!', [
      list('CIF3', [
        list('CCtl', [
          list('CpS2', [list('CsCt', [chunk('Utf8', Buffer.from('Group1'))])]),
          chunk('Utf8', Buffer.from('11111111-1111-4111-8111-111111111111')),
          chunk('CTyp', u32(MogrtControlType.Group)),
          list('StVc', [list('StVS', [chunk('Utf8', Buffer.from('22222222-2222-4222-8222-222222222222'))])]),
        ]),
        list('CCtl', [
          list('CpS2', [list('CsCt', [chunk('Utf8', Buffer.from('Randomize'))])]),
          chunk('Utf8', Buffer.from('22222222-2222-4222-8222-222222222222')),
          chunk('CTyp', u32(MogrtControlType.Slider)),
          chunk('CVal', f64(42)),
          chunk('Smin', f64(0)),
          chunk('Smax', f64(100)),
        ]),
        list('CCtl', [
          list('CpS2', [list('CsCt', [chunk('Utf8', Buffer.from('Flip'))])]),
          chunk('Utf8', Buffer.from('33333333-3333-4333-8333-333333333333')),
          chunk('CTyp', u32(MogrtControlType.Checkbox)),
          chunk('CVal', Buffer.from([1])),
        ]),
        list('CCtl', [
          list('CpS2', [list('CsCt', [chunk('Utf8', Buffer.from('Color'))])]),
          chunk('Utf8', Buffer.from('44444444-4444-4444-8444-444444444444')),
          chunk('CTyp', u32(MogrtControlType.Color)),
          chunk('CVal', f32x4(1, 1, 1, 1)),
        ]),
        list('CCtl', [
          list('CpS2', [list('CsCt', [chunk('Utf8', Buffer.from('Position'))])]),
          chunk('Utf8', Buffer.from('55555555-5555-4555-8555-555555555555')),
          chunk('CTyp', u32(MogrtControlType.Point2D)),
          chunk('CVal', f64x2(960, 540)),
        ]),
        list('CCtl', [
          list('CpS2', [list('CsCt', [chunk('Utf8', Buffer.from('Title'))])]),
          chunk('Utf8', Buffer.from('66666666-6666-4666-8666-666666666666')),
          chunk('Utf8', Buffer.from('Hello')),
          chunk('Utf8', Buffer.from(JSON.stringify({ capPropFontEdit: true, fontEditValue: 'Inter', fontSizeEditValue: 40 }))),
          chunk('CTyp', u32(MogrtControlType.Text)),
        ]),
      ]),
    ]);

    const aeFilePath = path.join(tmpDir, 'MapTemplate.aegraphic');
    const zip = new JSZip();
    zip.file('Template.aep', aep);
    fs.writeFileSync(aeFilePath, await zip.generateAsync({ type: 'nodebuffer' }));

    const prprojPath = ensureSyntheticMediaPrprojFile(tmpDir, {
      kind: 'adjustment',
      width: 3840,
      height: 2160,
      frameRate: 29.97,
      aegraphicMediaPath: aeFilePath,
      name: 'Map - Capsule On Disk',
    });
    const xml = zlib.gunzipSync(fs.readFileSync(prprojPath)).toString('utf8');

    expect(xml).toContain('<BlueprintVideoComponentChain ObjectRef="9"/>');
    expect(xml).toContain('<MatchName>AE.ADBE Capsule</MatchName>');
    expect(xml).toContain('<DisplayName>Graphic Parameters</DisplayName>');
    expect(xml).toContain('<Intrinsic>true</Intrinsic>');
    expect(xml).toContain('<VideoFilterType>2</VideoFilterType>');
    expect(xml).toContain('<PointComponentParam ');
    expect(xml).toContain('<ArbVideoComponentParam ');
    expect(xml).toContain('72337973781266176');

    const privMatch = /<PremiereFilterPrivateData[^>]*>([^<]+)<\/PremiereFilterPrivateData>/.exec(xml);
    expect(privMatch).not.toBeNull();
    const privBuf = Buffer.from(privMatch![1].trim(), 'base64');
    const privHashMatch = /<PremiereFilterPrivateData[^>]*BinaryHash="([^"]+)"/.exec(xml);
    expect(privHashMatch).not.toBeNull();
    const expectedPrivTail = (privBuf.length + 12).toString(16).padStart(8, '0');
    expect(privHashMatch![1]).toMatch(
      new RegExp(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}${expectedPrivTail}$`),
    );
    const arbHashMatch = /<StartKeyframeValue[^>]*BinaryHash="([^"]+)"[^>]*>([^<]+)<\/StartKeyframeValue>/.exec(xml);
    expect(arbHashMatch).not.toBeNull();
    const arbLenTail = (Buffer.from(arbHashMatch![2].trim(), 'base64').length + 12).toString(16).padStart(8, '0');
    expect(arbHashMatch![1].slice(-8)).toBe(arbLenTail);
    const privJson = JSON.parse(privBuf.toString('utf16le')) as {
      capsuleparams: { capParams: Array<Record<string, unknown>> };
      framesize: { size: { x: number; y: number } };
    };
    expect(privJson.framesize.size).toEqual({ x: 3840, y: 2160 });
    expect(privJson.capsuleparams.capParams).toHaveLength(6);

    const objectIds = new Set(collectAttrValues(xml, 'ObjectID'));
    for (const ref of collectAttrValues(xml, 'ObjectRef')) {
      expect(objectIds.has(ref)).toBe(true);
    }
    const objectUids = new Set(collectAttrValues(xml, 'ObjectUID'));
    for (const uref of collectAttrValues(xml, 'ObjectURef')) {
      expect(objectUids.has(uref)).toBe(true);
    }
  });

  it('extracts target comp ID and duration from .aep RIFX cdta/idta (and zip entry fallback), emitting exact Untitled.prproj schema and BinaryHash tails', async () => {
    const chunk = (tag: string, payload: Buffer) => {
      const hdr = Buffer.alloc(8);
      hdr.write(tag, 0, 'ascii');
      hdr.writeUInt32BE(payload.length, 4);
      return Buffer.concat([hdr, payload, payload.length % 2 === 1 ? Buffer.from([0]) : Buffer.alloc(0)]);
    };
    const list = (type: string, items: Buffer[]) =>
      chunk('LIST', Buffer.concat([Buffer.from(type, 'ascii'), ...items]));
    const u32 = (n: number) => {
      const b = Buffer.alloc(4);
      b.writeUInt32BE(n >>> 0, 0);
      return b;
    };
    const f64 = (n: number) => {
      const b = Buffer.alloc(8);
      b.writeDoubleBE(n, 0);
      return b;
    };
    const f32x4 = (a: number, bVal: number, c: number, d: number) => {
      const b = Buffer.alloc(16);
      b.writeFloatBE(a, 0);
      b.writeFloatBE(bVal, 4);
      b.writeFloatBE(c, 8);
      b.writeFloatBE(d, 12);
      return b;
    };
    const f64x2 = (x: number, y: number) => {
      const b = Buffer.alloc(16);
      b.writeDoubleBE(x, 0);
      b.writeDoubleBE(y, 8);
      return b;
    };

    const makeIdta = (compId: number) => {
      const buf = Buffer.alloc(84);
      buf.writeUInt16BE(4, 0);
      buf.writeUInt32BE(compId >>> 0, 16);
      return chunk('idta', buf);
    };
    const makeCdta = (width: number, height: number, frames: number, fpsFixed = 29.97) => {
      const buf = Buffer.alloc(204);
      const isNtsc2997 = Math.abs(fpsFixed - 29.97) < 0.01;
      const stepNum = isNtsc2997 ? 1001 : 800;
      const timeScale = isNtsc2997 ? 30000 : 24000;
      buf.writeUInt32BE(stepNum, 4);
      buf.writeUInt32BE(timeScale, 8);
      buf.writeInt32BE(frames * stepNum, 44);
      buf.writeUInt32BE(timeScale, 48);
      buf.writeUInt16BE(width, 140);
      buf.writeUInt16BE(height, 142);
      buf.writeUInt32BE(Math.round(fpsFixed * 65536), 156);
      return chunk('cdta', buf);
    };

    // Match Simple Shapes 1 (4004ab0a): compId 0x7f9b1a6b (2140871275), 120f @ 29.97fps -> 1017080064000 ticks, PFPD = 1606B (tail 00000652)
    const ss1Body = Buffer.concat([
      Buffer.from('Egg!', 'ascii'),
      list('Fold', [
        list('Item', [
          makeIdta(0x7f9b1a6b),
          chunk('Utf8', Buffer.from('Simple Shapes 1')),
          makeCdta(3840, 2160, 120, 29.97),
          list('CIF3', [
            list('CCtl', [
              list('CpS2', [list('CsCt', [chunk('Utf8', Buffer.from('Position'))])]),
              chunk('Utf8', Buffer.from('2d053125-9ad1-4f40-a2e3-8e362a3172a7')),
              chunk('CTyp', u32(MogrtControlType.Point2D)),
              chunk('CVal', f64x2(0, 0)),
            ]),
            list('CCtl', [
              list('CpS2', [list('CsCt', [chunk('Utf8', Buffer.from('Scale'))])]),
              chunk('Utf8', Buffer.from('6fcc229b-28ea-43bb-be90-6d3de7d23c1d')),
              chunk('CTyp', u32(MogrtControlType.Slider)),
              chunk('CVal', f64(100)),
              chunk('Smin', f64(0)),
              chunk('Smax', f64(999)),
            ]),
            list('CCtl', [
              list('CpS2', [list('CsCt', [chunk('Utf8', Buffer.from('Randomize'))])]),
              chunk('Utf8', Buffer.from('537dd63f-bc06-4fe4-bdfc-68ec8455ff89')),
              chunk('CTyp', u32(MogrtControlType.Slider)),
              chunk('CVal', f64(0)),
              chunk('Smin', f64(0)),
              chunk('Smax', f64(999)),
            ]),
            list('CCtl', [
              list('CpS2', [list('CsCt', [chunk('Utf8', Buffer.from('Color'))])]),
              chunk('Utf8', Buffer.from('ba1ac09a-4a70-4d00-a33b-ceec6f6e874a')),
              chunk('CTyp', u32(MogrtControlType.Color)),
              chunk('CVal', f32x4(1, 1, 1, 1)),
            ]),
          ]),
        ]),
      ]),
    ]);
    const ss1Hdr = Buffer.alloc(8);
    ss1Hdr.write('RIFX', 0, 'ascii');
    ss1Hdr.writeUInt32BE(ss1Body.length, 4);
    const ss1Aep = Buffer.concat([ss1Hdr, ss1Body]);

    const ss1AePath = path.join(tmpDir, 'Simple Shapes 1 (4004ab0a).aegraphic');
    const ss1Zip = new JSZip();
    ss1Zip.file('TemplateNoNumericName.aep', ss1Aep);
    fs.writeFileSync(ss1AePath, await ss1Zip.generateAsync({ type: 'nodebuffer' }));

    const prprojPath = ensureSyntheticMediaPrprojFile(tmpDir, {
      kind: 'adjustment',
      width: 3840,
      height: 2160,
      frameRate: 29.97,
      aegraphicMediaPath: ss1AePath,
      isAdjustmentLayer: false,
      name: 'Simple Shapes 1 (4004ab0a)',
    });
    expect(path.basename(prprojPath)).toMatch(/^aegraphic-3840x2160-29\.97-.*-aeg[0-9a-f]{12}-adj0\.prproj$/);
    const expectedV7Hash = crypto
      .createHash('sha256')
      .update(`synth-v7|${ss1AePath}:${fs.statSync(ss1AePath).size}:${Math.round(fs.statSync(ss1AePath).mtimeMs)}`)
      .digest('hex')
      .slice(0, 12);
    expect(path.basename(prprojPath)).toContain(`-aeg${expectedV7Hash}-adj0.prproj`);

    const xml = zlib.gunzipSync(fs.readFileSync(prprojPath)).toString('utf8');
    expect(xml).toContain('ClassID="62ad66dd-0dcd-42da-a660-6d8fbde94876" Version="38"');
    expect(xml).toContain('ClassID="50c16708-a1a1-4d2f-98d5-4e283ae28353" Version="1"');
    expect(xml).toContain('ClassID="58474264-30c4-43a2-bba5-dc0812df8a3a" Version="9">');
    expect(xml).toContain('ClassID="fb11c33a-b0a9-4465-aa94-b6d5db2628cf" Version="11"');
    expect(xml).toContain('ClassID="77ab7fdd-dcdf-465d-9906-7a330ca1e738" Version="8"');
    expect(xml).toContain('<Clip Version="14">');
    expect(xml).toContain('<MediaSource Version="3">');
    expect(xml).toContain('ClassID="7a5c103e-f3ac-4391-b6b4-7cc3d2f9a7ff" Version="27"');
    expect(xml).toContain('ClassID="a36e4719-3ec6-4a0c-ab11-8b4aab377aa5" Version="19"');
    expect(xml).toContain('<MediaOutPoint>1017080064000</MediaOutPoint>');
    expect(xml).toContain('<OriginalDuration>1017080064000</OriginalDuration>');
    expect(xml).toContain('<Duration>1017080064000</Duration>');
    expect(xml).not.toContain('<IsAdjustmentLayer>true</IsAdjustmentLayer>');
    expect(xml).not.toContain('<AdjustmentLayer>true</AdjustmentLayer>');

    const impM = /<ImporterPrefs[^>]*BinaryHash="([^"]+)"[^>]*>([^<]+)<\/ImporterPrefs>/.exec(xml);
    expect(impM).not.toBeNull();
    expect(impM![1].slice(-8)).toBe('000002d2');
    expect(Buffer.from(impM![2].trim(), 'base64').toString('utf16le')).toMatch(
      /^7f9b1a6b-0000-0000-0000-000000000000\{/,
    );

    const modM = /<ModificationState[^>]*BinaryHash="([^"]+)"[^>]*>([^<]+)<\/ModificationState>/.exec(xml);
    expect(modM).not.toBeNull();
    expect(modM![1].slice(-8)).toBe('0000001c');

    const pfM = /<PremiereFilterPrivateData[^>]*BinaryHash="([^"]+)"[^>]*>([^<]+)<\/PremiereFilterPrivateData>/.exec(xml);
    expect(pfM).not.toBeNull();
    expect(Buffer.from(pfM![2].trim(), 'base64').length).toBe(1606);
    expect(pfM![1].slice(-8)).toBe('00000652');

    // Fallback: when RIFX lacks LIST Item/idta, numeric ID in Glitch_tmp_mogrt_<id>_export.aep resolves prefix
    const fallbackAep = list('Egg!', [
      list('CIF3', [
        list('CCtl', [
          list('CpS2', [list('CsCt', [chunk('Utf8', Buffer.from('Randomize'))])]),
          chunk('Utf8', Buffer.from('de61e50f-d46c-46a7-ac14-d0d0e624ef59')),
          chunk('CTyp', u32(MogrtControlType.Slider)),
          chunk('CVal', f64(0)),
        ]),
      ]),
    ]);
    const fallbackAePath = path.join(tmpDir, 'NumericFallback.aegraphic');
    const fbZip = new JSZip();
    fbZip.file('Glitch_tmp_mogrt_2140871275_export.aep', fallbackAep);
    fs.writeFileSync(fallbackAePath, await fbZip.generateAsync({ type: 'nodebuffer' }));
    const fbXml = buildSyntheticMediaPrprojXml({
      kind: 'adjustment',
      width: 3840,
      height: 2160,
      frameRate: 29.97,
      aegraphicMediaPath: fallbackAePath,
      isAdjustmentLayer: false,
      name: 'Fallback Comp ID',
    });
    const fbImp = /<ImporterPrefs[^>]*BinaryHash="([^"]+)"[^>]*>([^<]+)<\/ImporterPrefs>/.exec(fbXml);
    expect(fbImp![1].slice(-8)).toBe('000002d2');
    expect(Buffer.from(fbImp![2].trim(), 'base64').toString('utf16le')).toMatch(
      /^7f9b1a6b-0000-0000-0000-000000000000\{/,
    );
  });

  it('does not throw when aegraphicMediaPath is missing on disk and clamps slider bounds around unbounded defaults', () => {
    const missingPath = path.join(tmpDir, 'does-not-exist', 'Missing.aegraphic');
    const xml = buildSyntheticMediaPrprojXml({
      kind: 'adjustment',
      width: 1920,
      height: 1080,
      frameRate: 29.97,
      aegraphicMediaPath: missingPath,
      name: 'Missing On Disk Mock',
    });
    expect(xml).toContain('<ImplementationID>ec341e53-60c2-4d89-abfc-bdb5c0ff2e0b</ImplementationID>');
    expect(xml).not.toContain('<IsStill>true</IsStill>');
    expect(xml).toContain('<IsAdjustmentLayer>true</IsAdjustmentLayer>');
    expect(xml).not.toContain('<AdjustmentLayer>true</AdjustmentLayer>');
    expect(xml).toContain('<ModificationState Encoding="base64"');
    expect(xml).not.toContain('<BlueprintVideoComponentChain');

    const explicitNonAdjMissing = buildSyntheticMediaPrprojXml({
      kind: 'adjustment',
      width: 1920,
      height: 1080,
      frameRate: 29.97,
      aegraphicMediaPath: missingPath,
      isAdjustmentLayer: false,
      name: 'Missing On Disk NonAdj Mock',
    });
    expect(explicitNonAdjMissing).not.toContain('<IsAdjustmentLayer>true</IsAdjustmentLayer>');
    expect(explicitNonAdjMissing).not.toContain('<AdjustmentLayer>true</AdjustmentLayer>');
  });

  it('builds and caches a valid v46 1-clip Adjustment Layer Sequence .prproj with AE.ADBE Capsule', async () => {
    const chunk = (id: string, data: Buffer) => {
      const hdr = Buffer.alloc(8);
      hdr.write(id, 0, 'ascii');
      hdr.writeUInt32BE(data.length, 4);
      const pad = data.length % 2 === 1 ? Buffer.from([0]) : Buffer.alloc(0);
      return Buffer.concat([hdr, data, pad]);
    };
    const list = (listType: string, children: Buffer[]) => {
      const body = Buffer.concat([Buffer.from(listType, 'ascii'), ...children]);
      const hdr = Buffer.alloc(8);
      hdr.write('LIST', 0, 'ascii');
      hdr.writeUInt32BE(body.length, 4);
      const pad = body.length % 2 === 1 ? Buffer.from([0]) : Buffer.alloc(0);
      return Buffer.concat([hdr, body, pad]);
    };
    const u32 = (v: number) => {
      const b = Buffer.alloc(4);
      b.writeUInt32BE(v >>> 0, 0);
      return b;
    };
    const f64 = (v: number) => {
      const b = Buffer.alloc(8);
      b.writeDoubleBE(v, 0);
      return b;
    };
    const makeIdta = (compId: number) => {
      const buf = Buffer.alloc(84);
      buf.writeUInt16BE(4, 0);
      buf.writeUInt32BE(compId >>> 0, 16);
      return chunk('idta', buf);
    };
    const makeCdta = (width: number, height: number, frames: number) => {
      const buf = Buffer.alloc(204);
      buf.writeUInt32BE(1001, 4);
      buf.writeUInt32BE(30000, 8);
      buf.writeInt32BE(frames * 1001, 44);
      buf.writeUInt32BE(30000, 48);
      buf.writeUInt16BE(width, 140);
      buf.writeUInt16BE(height, 142);
      buf.writeUInt32BE(Math.round(29.97 * 65536), 156);
      return chunk('cdta', buf);
    };

    const aepBody = Buffer.concat([
      Buffer.from('Egg!', 'ascii'),
      list('Fold', [
        list('Item', [
          makeIdta(0x7f9b1ab4),
          chunk('Utf8', Buffer.from('Map - Random Rotating Stripes')),
          makeCdta(3840, 2160, 180),
          list('CIF3', [
            list('CCtl', [
              list('CpS2', [list('CsCt', [chunk('Utf8', Buffer.from('Randomize'))])]),
              chunk('Utf8', Buffer.from('de61e50f-d46c-46a7-ac14-d0d0e624ef59')),
              chunk('CTyp', u32(MogrtControlType.Slider)),
              chunk('CVal', f64(0)),
              chunk('Smin', f64(0)),
              chunk('Smax', f64(999)),
            ]),
            list('CCtl', [
              list('CpS2', [list('CsCt', [chunk('Utf8', Buffer.from('Time Posterization'))])]),
              chunk('Utf8', Buffer.from('de8f4017-e390-4ffe-b620-33ece893963a')),
              chunk('CTyp', u32(MogrtControlType.Slider)),
              chunk('CVal', f64(10)),
              chunk('Smin', f64(0)),
              chunk('Smax', f64(100)),
            ]),
          ]),
        ]),
      ]),
    ]);
    const aepHdr = Buffer.alloc(8);
    aepHdr.write('RIFX', 0, 'ascii');
    aepHdr.writeUInt32BE(aepBody.length, 4);
    const aePath = path.join(tmpDir, 'Map - Random Rotating Stripes (ae64f693).aegraphic');
    const zip = new JSZip();
    zip.file('Map.aep', Buffer.concat([aepHdr, aepBody]));
    fs.writeFileSync(aePath, await zip.generateAsync({ type: 'nodebuffer' }));

    const spec = {
      aegraphicMediaPath: aePath,
      clipName: 'Map - Random Rotating Stripes (ae64f693)',
      width: 3840,
      height: 2160,
      frameRate: 29.97,
      inPointTicks: 8475667200,
      outPointTicks: 76281004800,
      durationTicks: 67805337600,
    };

    const seqName = computeAdjustmentSequenceName(spec);
    expect(seqName).toMatch(/^AlbertAdjSeq Map - Random Rotating Stripes/);
    const seqGuid = computeAdjustmentSequenceGuid(spec);
    expect(seqGuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

    const xml = buildAdjustmentSequencePrprojXml(spec);
    expect(xml).toContain('ClassID="62ad66dd-0dcd-42da-a660-6d8fbde94876" Version="46"');
    expect(xml).toContain('<MZ.Project.ApplicationID>Pro</MZ.Project.ApplicationID>');
    expect(xml).toMatch(/<MZ\.Project\.GUID>[0-9a-f-]{36}<\/MZ\.Project\.GUID>/);
    expect(xml).toContain('<MZ.NextSequenceIndex>2</MZ.NextSequenceIndex>');
    expect(xml).toContain(`<MZ.PrefixKey.OpenSequenceGuidList.1>${seqGuid}</MZ.PrefixKey.OpenSequenceGuidList.1>`);
    expect(xml).toContain('<NextSequenceID>2</NextSequenceID>');
    expect(xml).toContain(`<Sequence ObjectUID="${seqGuid}" ClassID="6a15d903-8739-11d5-af2d-9b7855ad8974" Version="12">`);
    expect(xml).toContain(`<Name>${seqName}</Name>`);
    expect(xml).toContain('<PreviewFormatIdentifier>41384a52-7e4a-3c48-e0ad-4939000000ea</PreviewFormatIdentifier>');
    expect(xml).toContain('<VideoClipTrack ObjectUID=');
    expect(xml).toContain('<VideoClipTrackItem ObjectID=');
    expect(xml).toContain('<Start>0</Start>');
    expect(xml).toContain('<End>67805337600</End>');
    expect(xml).toContain('<SubClip ObjectID=');
    expect(xml).toContain('<InPoint>8475667200</InPoint>');
    expect(xml).toContain('<OutPoint>76281004800</OutPoint>');
    expect(xml).toContain('<AdjustmentLayer>true</AdjustmentLayer>');
    expect(xml).toContain('<DefaultMotion>true</DefaultMotion>');
    expect(xml).toContain('<DefaultOpacity>true</DefaultOpacity>');
    expect(xml).toContain('<MatchName>AE.ADBE Capsule</MatchName>');
    expect(xml).toContain('<PremiereFilterPrivateData Encoding="base64"');
    expect(xml).not.toContain('<IsAdjustmentLayer>true</IsAdjustmentLayer>');

    // Referential integrity: unique ObjectID / ObjectUID, every ref resolves
    const objIds = collectAttrValues(xml, 'ObjectID');
    const objUids = collectAttrValues(xml, 'ObjectUID');
    expect(new Set(objIds).size).toBe(objIds.length);
    expect(new Set(objUids).size).toBe(objUids.length);
    const idSet = new Set(objIds);
    const uidSet = new Set(objUids);
    for (const ref of collectAttrValues(xml, 'ObjectRef')) {
      expect(idSet.has(ref)).toBe(true);
    }
    for (const uref of collectAttrValues(xml, 'ObjectURef')) {
      expect(uidSet.has(uref)).toBe(true);
    }

    // Sequence file caching ('adjseq-v2') + corruption recovery
    const aeStat = fs.statSync(aePath);
    const expectedV2Hash = crypto
      .createHash('sha256')
      .update(
        [
          'adjseq-v2',
          `${aePath}:${aeStat.size}:${Math.round(aeStat.mtimeMs)}`,
          spec.clipName,
          seqName,
          '3840x2160',
          '8475667200',
          '1/1',
          '8475667200',
          '76281004800',
          '67805337600',
        ].join('\0'),
      )
      .digest('hex')
      .slice(0, 14);
    const cachedPath = ensureAdjustmentSequencePrprojFile(tmpDir, spec);
    expect(path.basename(cachedPath)).toBe(`adjseq-3840x2160-29.97-${expectedV2Hash}.prproj`);
    expect(fs.existsSync(cachedPath)).toBe(true);
    const cachedXml = zlib.gunzipSync(fs.readFileSync(cachedPath)).toString('utf8');
    expect(cachedXml).toContain('<Sequence ObjectUID=');
    expect(ensureAdjustmentSequencePrprojFile(tmpDir, spec)).toBe(cachedPath);

    // Overwrite with invalid non-sequence prproj triggers rebuild
    fs.writeFileSync(cachedPath, zlib.gzipSync(Buffer.from('<PremiereData/>', 'utf8')));
    ensureAdjustmentSequencePrprojFile(tmpDir, spec);
    expect(zlib.gunzipSync(fs.readFileSync(cachedPath)).toString('utf8')).toContain('<Sequence');

    // Explicit sequenceName is respected verbatim
    const customName = 'Custom Sequence Name';
    expect(computeAdjustmentSequenceName({ ...spec, sequenceName: customName })).toBe(customName);
    expect(buildAdjustmentSequencePrprojXml({ ...spec, sequenceName: customName })).toContain(
      `<Name>${customName}</Name>`,
    );
  });

  it('resolves default text MOGRT path with explicit override, Premiere ancestor/ProgramFiles descending discovery, APPDATA fallback, and null when missing', () => {
    const emptyProgFiles = path.join(tmpDir, 'EmptyProgramFiles');
    const emptyAppData = path.join(tmpDir, 'EmptyAppData');
    fs.mkdirSync(emptyProgFiles, { recursive: true });
    fs.mkdirSync(emptyAppData, { recursive: true });

    // 1. Returns null when configured path is missing and no Premiere/AppData templates exist
    expect(
      resolveDefaultTextMogrtPath(path.join(tmpDir, 'non-existent.mogrt'), {
        execPath: '',
        programFilesDir: emptyProgFiles,
        appDataDir: emptyAppData,
      }),
    ).toBeNull();
    expect(
      resolveDefaultTextMogrtPath('', {
        execPath: '',
        programFilesDir: emptyProgFiles,
        appDataDir: emptyAppData,
      }),
    ).toBeNull();

    // 2. Explicit configuredPath on disk wins over auto-discovered templates
    const explicitMogrt = path.join(tmpDir, 'CustomText.mogrt');
    fs.writeFileSync(explicitMogrt, 'mogrt-data', 'utf8');
    const progFiles = path.join(tmpDir, 'Program Files');
    const pr2024Title = path.join(
      progFiles,
      'Adobe',
      'Adobe Premiere Pro 2024',
      'Essential Graphics',
      'Basic Title.mogrt',
    );
    const pr2026Title = path.join(
      progFiles,
      'Adobe',
      'Adobe Premiere Pro 2026',
      'Essential Graphics',
      'Basic Title.mogrt',
    );
    fs.mkdirSync(path.dirname(pr2024Title), { recursive: true });
    fs.mkdirSync(path.dirname(pr2026Title), { recursive: true });
    fs.writeFileSync(pr2024Title, '2024', 'utf8');
    fs.writeFileSync(pr2026Title, '2026', 'utf8');

    expect(
      resolveDefaultTextMogrtPath(`  ${explicitMogrt}  `, {
        execPath: '',
        programFilesDir: progFiles,
        appDataDir: emptyAppData,
      }),
    ).toBe(explicitMogrt);

    // 3. ProgramFiles/Adobe/Adobe Premiere Pro * sorts descending so newest wins (2026 > 2024)
    expect(
      resolveDefaultTextMogrtPath('', {
        execPath: '',
        programFilesDir: progFiles,
        appDataDir: emptyAppData,
      }),
    ).toBe(pr2026Title);

    // 4. execPath ancestor Essential Graphics wins before ProgramFiles scan
    const execRoot = path.join(tmpDir, 'ExecPremiere');
    const execFakeExe = path.join(execRoot, 'Support Files', 'cep.exe');
    const execLowerThird = path.join(execRoot, 'Essential Graphics', 'Basic Lower Third.mogrt');
    fs.mkdirSync(path.dirname(execFakeExe), { recursive: true });
    fs.mkdirSync(path.dirname(execLowerThird), { recursive: true });
    fs.writeFileSync(execLowerThird, 'lower-third', 'utf8');

    expect(
      resolveDefaultTextMogrtPath('', {
        execPath: execFakeExe,
        programFilesDir: progFiles,
        appDataDir: emptyAppData,
      }),
    ).toBe(execLowerThird);

    // 5. %APPDATA%/Adobe/Common/Motion Graphics Templates/Basic Title.mogrt fallback
    const appDataDir = path.join(tmpDir, 'AppDataRoaming');
    const appDataTitle = path.join(
      appDataDir,
      'Adobe',
      'Common',
      'Motion Graphics Templates',
      'Basic Title.mogrt',
    );
    fs.mkdirSync(path.dirname(appDataTitle), { recursive: true });
    fs.writeFileSync(appDataTitle, 'appdata', 'utf8');

    expect(
      resolveDefaultTextMogrtPath('', {
        execPath: '',
        programFilesDir: emptyProgFiles,
        appDataDir,
      }),
    ).toBe(appDataTitle);
  });
});
