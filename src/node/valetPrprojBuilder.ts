import { getNodeBuffer, getNodeModule } from './fsBridge';

const TICKS_PER_SECOND = 254016000000;
const MIN_DIMENSION = 16;
const DEFAULT_WIDTH = 1920;
const DEFAULT_HEIGHT = 1080;
const DEFAULT_FRAME_RATE = 30;
const MIN_FRAME_RATE = 0.01;
const MAX_FRAME_RATE = 1000;

// Adobe Premiere synthetic importer fourCC identifiers (ASCII 'BLAK' and 'COLR')
const BLACK_VIDEO_FILEPATH = '1112293707';
const COLOR_MATTE_FILEPATH = '1129270354';
const SYNTHETIC_IMPLEMENTATION_ID = '42008e7a-de6f-4270-96de-7e287abb9b4b';
const AEGRAPHIC_IMPLEMENTATION_ID = 'ec341e53-60c2-4d89-abfc-bdb5c0ff2e0b';

const CLASS_IDS = {
  Project: '62ad66dd-0dcd-42da-a660-6d8fbde94876',
  ProjectSettings: '50c16708-a1a1-4d2f-98d5-4e283ae28353',
  VideoSettings: '58474264-30c4-43a2-bba5-dc0812df8a3a',
  RootProjectItem: '1c307a89-9318-47d7-a583-bf2553736543',
  ClipProjectItem: 'cb4e0ed7-aca1-4171-8525-e3658dec06dd',
  MasterClip: 'fb11c33a-b0a9-4465-aa94-b6d5db2628cf',
  VideoClip: '9308dbef-2440-4acb-9ab2-953b9a4e82ec',
  ClipLoggingInfo: '77ab7fdd-dcdf-465d-9906-7a330ca1e738',
  ClipChannelGroupVectorSerializer: 'a3127a8c-95d4-456e-a7f5-171b3f922426',
  VideoMediaSource: 'e64ddf74-8fac-4682-8aa8-0e0ca2248949',
  Media: '7a5c103e-f3ac-4391-b6b4-7cc3d2f9a7ff',
  VideoStream: 'a36e4719-3ec6-4a0c-ab11-8b4aab377aa5',
} as const;

export interface SyntheticMediaPrprojSpec {
  kind: 'adjustment' | 'solid';
  width: number;
  height: number;
  frameRate: number;
  pixelAspectRatio?: { num: number; den: number };
  colorHex?: string; // e.g. '#000000', '#3D8BFF', ignored for adjustment
  aegraphicMediaPath?: string;
  isAdjustmentLayer?: boolean;
  name: string;
}

interface NormalizedSyntheticSpec {
  kind: 'adjustment' | 'solid';
  width: number;
  height: number;
  frameRate: number;
  frameRateTicks: number;
  par: { num: number; den: number };
  rgb: { r: number; g: number; b: number };
  colorSlug: string;
  aegraphicMediaPath: string;
  isAdjustmentLayer: boolean;
  defaultName: string;
  name: string;
}

function clampByte(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(255, Math.round(n)));
}

/**
 * Parses a 6-digit hex color (`#RRGGBB` or `RRGGBB`) into clamped RGB bytes,
 * defaulting to black `{ r: 0, g: 0, b: 0 }` on missing or malformed input.
 */
export function parseColorHexToRgb(hex?: string): { r: number; g: number; b: number } {
  if (typeof hex !== 'string') return { r: 0, g: 0, b: 0 };
  const match = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!match) return { r: 0, g: 0, b: 0 };
  const raw = match[1];
  return {
    r: clampByte(parseInt(raw.slice(0, 2), 16)),
    g: clampByte(parseInt(raw.slice(2, 4), 16)),
    b: clampByte(parseInt(raw.slice(4, 6), 16)),
  };
}

function rgbToHexLower(rgb: { r: number; g: number; b: number }): string {
  const toHex = (v: number) => clampByte(v).toString(16).padStart(2, '0');
  return `${toHex(rgb.r)}${toHex(rgb.g)}${toHex(rgb.b)}`;
}

function stripIllegalXmlChars(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 < value.length) {
        const next = value.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          out += value[i] + value[i + 1];
          i += 1;
          continue;
        }
      }
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) {
      continue;
    }
    if (
      code <= 0x08 ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1f) ||
      code === 0xfffe ||
      code === 0xffff
    ) {
      continue;
    }
    out += value[i];
  }
  return out;
}

function escapeXml(value: string): string {
  return stripIllegalXmlChars(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function normalizeDimension(value: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(MIN_DIMENSION, Math.round(value));
}

function normalizeFrameRate(frameRate: number): number {
  if (typeof frameRate !== 'number' || !Number.isFinite(frameRate) || frameRate <= 0) {
    return DEFAULT_FRAME_RATE;
  }
  return Math.max(MIN_FRAME_RATE, Math.min(MAX_FRAME_RATE, frameRate));
}

function normalizePar(par?: { num: number; den: number }): { num: number; den: number } {
  if (
    par &&
    typeof par.num === 'number' &&
    typeof par.den === 'number' &&
    Number.isFinite(par.num) &&
    Number.isFinite(par.den) &&
    par.num > 0 &&
    par.den > 0
  ) {
    const num = Number(par.num.toFixed(6));
    const den = Number(par.den.toFixed(6));
    if (Number.isFinite(num) && Number.isFinite(den) && num > 0 && den > 0) {
      return { num, den };
    }
  }
  return { num: 1, den: 1 };
}

function formatFpsSlug(fps: number): string {
  const formatted = fps >= 0.01 ? Number(fps.toFixed(4)).toString() : String(fps);
  return formatted.replace(/[^a-zA-Z0-9._-]/g, '_') || String(DEFAULT_FRAME_RATE);
}

function normalizeSpec(spec: SyntheticMediaPrprojSpec): NormalizedSyntheticSpec {
  const kind: 'adjustment' | 'solid' = spec.kind === 'solid' ? 'solid' : 'adjustment';
  const width = normalizeDimension(spec.width, DEFAULT_WIDTH);
  const height = normalizeDimension(spec.height, DEFAULT_HEIGHT);
  const frameRate = normalizeFrameRate(spec.frameRate);
  const frameRateTicks = Math.max(1, Math.round(TICKS_PER_SECOND / frameRate));
  if (!Number.isFinite(frameRateTicks) || frameRateTicks <= 0) {
    throw new Error(`Invalid computed frame rate ticks: ${frameRateTicks}`);
  }
  const par = normalizePar(spec.pixelAspectRatio);
  const rgb = kind === 'solid' ? parseColorHexToRgb(spec.colorHex) : { r: 0, g: 0, b: 0 };
  const hexLower = rgbToHexLower(rgb);
  const colorSlug = kind === 'adjustment' ? 'adj' : hexLower;
  const aegraphicMediaPath =
    typeof spec.aegraphicMediaPath === 'string'
      ? stripIllegalXmlChars(spec.aegraphicMediaPath).trim()
      : '';
  const isAdjustmentLayer =
    kind === 'adjustment'
      ? spec.isAdjustmentLayer !== false
      : Boolean(aegraphicMediaPath && spec.isAdjustmentLayer === true);
  const cleanName = typeof spec.name === 'string' ? stripIllegalXmlChars(spec.name) : '';
  const defaultName =
    kind === 'adjustment'
      ? `Albert Adjustment ${width}x${height}`
      : `Albert Solid #${hexLower.toUpperCase()} ${width}x${height}`;

  return {
    kind,
    width,
    height,
    frameRate,
    frameRateTicks,
    par,
    rgb,
    colorSlug,
    aegraphicMediaPath,
    isAdjustmentLayer,
    defaultName,
    name: cleanName.trim().length > 0 ? cleanName : defaultName,
  };
}

function deterministicUuid(seed: string): string {
  const crypto = getNodeModule('crypto');
  const hex = crypto.createHash('sha256').update(seed).digest('hex');
  const b6 = ((parseInt(hex.slice(12, 14), 16) & 0x0f) | 0x40).toString(16).padStart(2, '0');
  const b8 = ((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${b6}${hex.slice(14, 16)}-${b8}${hex.slice(18, 20)}-${hex.slice(20, 32)}`;
}

function buildColorMatteImporterPrefs(rgb: { r: number; g: number; b: number }): {
  base64: string;
  binaryHash: string;
} {
  const crypto = getNodeModule('crypto');
  const NodeBuffer = getNodeBuffer();
  const buf = NodeBuffer.alloc(8);
  // Adobe ImporterColorMatte::imGetPrefs8: LE Windows COLORREF ([R, G, B, 0xff]) + uint32LE version 1
  const colorRef =
    (clampByte(rgb.r) | (clampByte(rgb.g) << 8) | (clampByte(rgb.b) << 16) | (0xff << 24)) >>> 0;
  buf.writeUInt32LE(colorRef, 0);
  buf.writeUInt32LE(1, 4);

  const hex = crypto.createHash('sha256').update(buf).digest('hex');
  const binaryHash = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-000000000014`;
  return {
    base64: buf.toString('base64'),
    binaryHash,
  };
}

function buildXmlFromNormalized(norm: NormalizedSyntheticSpec): string {
  const escapedName = escapeXml(norm.name);
  const hasAegraphic = norm.aegraphicMediaPath.length > 0;
  const seedBaseParts = [
    norm.kind,
    `${norm.width}x${norm.height}`,
    String(norm.frameRateTicks),
    `${norm.par.num}/${norm.par.den}`,
    norm.colorSlug,
    norm.name,
  ];
  if (hasAegraphic) {
    seedBaseParts.push(`aeg:${norm.aegraphicMediaPath}`);
  }
  if (norm.isAdjustmentLayer !== (norm.kind === 'adjustment')) {
    seedBaseParts.push(`adj:${norm.isAdjustmentLayer ? '1' : '0'}`);
  }
  const seedBase = seedBaseParts.join('\0');

  const rootUid = deterministicUuid(`${seedBase}:root`);
  const clipItemUid = deterministicUuid(`${seedBase}:clipItem`);
  const masterClipUid = deterministicUuid(`${seedBase}:masterClip`);
  const mediaUid = deterministicUuid(`${seedBase}:media`);
  const clipGuid = deterministicUuid(`${seedBase}:clip`);

  const filePathValue = hasAegraphic
    ? escapeXml(norm.aegraphicMediaPath)
    : norm.kind === 'adjustment'
      ? BLACK_VIDEO_FILEPATH
      : COLOR_MATTE_FILEPATH;
  const implementationId = hasAegraphic
    ? AEGRAPHIC_IMPLEMENTATION_ID
    : SYNTHETIC_IMPLEMENTATION_ID;
  const masterClipFlags =
    norm.isAdjustmentLayer ? '\n    <IsAdjustmentLayer>true</IsAdjustmentLayer>' : '';
  const videoClipFlags =
    norm.isAdjustmentLayer && hasAegraphic ? '\n    <AdjustmentLayer>true</AdjustmentLayer>' : '';

  let importerPrefsXml = '';
  if (norm.kind === 'solid' && !hasAegraphic) {
    const prefs = buildColorMatteImporterPrefs(norm.rgb);
    importerPrefsXml = `\n    <ImporterPrefs Encoding="base64" BinaryHash="${prefs.binaryHash}">${prefs.base64}</ImporterPrefs>`;
  }
  const mediaTailFlags = hasAegraphic ? '' : `\n    <Infinite>true</Infinite>${importerPrefsXml}`;

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<PremiereData Version="3">',
    '  <Project ObjectRef="1"/>',
    `  <Project ObjectID="1" ClassID="${CLASS_IDS.Project}" Version="38">`,
    '    <Node Version="1"/>',
    `    <RootProjectItem ObjectURef="${rootUid}"/>`,
    '    <ProjectSettings ObjectRef="7"/>',
    '    <NextID>100</NextID>',
    '  </Project>',
    `  <ProjectSettings ObjectID="7" ClassID="${CLASS_IDS.ProjectSettings}" Version="1">`,
    '    <VideoSettings ObjectRef="8"/>',
    '  </ProjectSettings>',
    `  <VideoSettings ObjectID="8" ClassID="${CLASS_IDS.VideoSettings}" Version="9">`,
    `    <FrameRate>${norm.frameRateTicks}</FrameRate>`,
    `    <FrameSize>0,0,${norm.width},${norm.height}</FrameSize>`,
    `    <PixelAspectRatio>${norm.par.num},${norm.par.den}</PixelAspectRatio>`,
    '    <MaximumBitDepth>false</MaximumBitDepth>',
    '  </VideoSettings>',
    `  <RootProjectItem ObjectUID="${rootUid}" ClassID="${CLASS_IDS.RootProjectItem}" Version="1">`,
    '    <ProjectItemContainer Version="1">',
    '      <Items Version="1">',
    `        <Item Index="0" ObjectURef="${clipItemUid}"/>`,
    '      </Items>',
    '    </ProjectItemContainer>',
    '  </RootProjectItem>',
    `  <ClipProjectItem ObjectUID="${clipItemUid}" ClassID="${CLASS_IDS.ClipProjectItem}" Version="1">`,
    '    <ProjectItem Version="1">',
    '      <Node Version="1"/>',
    `      <Name>${escapedName}</Name>`,
    '    </ProjectItem>',
    `    <MasterClip ObjectURef="${masterClipUid}"/>`,
    '  </ClipProjectItem>',
    `  <MasterClip ObjectUID="${masterClipUid}" ClassID="${CLASS_IDS.MasterClip}" Version="11">`,
    '    <Node Version="1"/>',
    `    <Name>${escapedName}</Name>`,
    '    <Clips Version="1">',
    '      <Clip Index="0" ObjectRef="2"/>',
    '    </Clips>',
    '    <LoggingInfo ObjectRef="3"/>',
    `    <AudioClipChannelGroups ObjectRef="4"/>${masterClipFlags}`,
    '  </MasterClip>',
    `  <VideoClip ObjectID="2" ClassID="${CLASS_IDS.VideoClip}" Version="11">`,
    '    <ScaleToFrameSize>false</ScaleToFrameSize>',
    '    <Clip Version="14">',
    '      <InUse>false</InUse>',
    '      <Source ObjectRef="5"/>',
    `      <ClipID>${clipGuid}</ClipID>`,
    `    </Clip>${videoClipFlags}`,
    '  </VideoClip>',
    `  <ClipLoggingInfo ObjectID="3" ClassID="${CLASS_IDS.ClipLoggingInfo}" Version="8">`,
    `    <ClipName>${escapedName}</ClipName>`,
    '  </ClipLoggingInfo>',
    `  <ClipChannelGroupVectorSerializer ObjectID="4" ClassID="${CLASS_IDS.ClipChannelGroupVectorSerializer}" Version="1">`,
    '    <ClipChannelVectors Version="1"/>',
    '  </ClipChannelGroupVectorSerializer>',
    `  <VideoMediaSource ObjectID="5" ClassID="${CLASS_IDS.VideoMediaSource}" Version="2">`,
    '    <MediaSource Version="3">',
    `      <Media ObjectURef="${mediaUid}"/>`,
    '      <Content Version="6">',
    '        <Node Version="1"/>',
    '        <ProxyEnabled>false</ProxyEnabled>',
    '      </Content>',
    '    </MediaSource>',
    '  </VideoMediaSource>',
    `  <Media ObjectUID="${mediaUid}" ClassID="${CLASS_IDS.Media}" Version="27">`,
    '    <Node Version="1"/>',
    `    <Title>${escapedName}</Title>`,
    `    <FilePath>${filePathValue}</FilePath>`,
    `    <ActualMediaFilePath>${filePathValue}</ActualMediaFilePath>`,
    `    <ImplementationID>${implementationId}</ImplementationID>`,
    `    <VideoStream ObjectRef="6"/>${mediaTailFlags}`,
    '  </Media>',
    `  <VideoStream ObjectID="6" ClassID="${CLASS_IDS.VideoStream}" Version="19">`,
    `    <FrameRate>${norm.frameRateTicks}</FrameRate>`,
    `    <FrameRect>0,0,${norm.width},${norm.height}</FrameRect>`,
    '    <IsStill>true</IsStill>',
    `    <OriginalPAR>${norm.par.num},${norm.par.den}</OriginalPAR>`,
    '    <IsPAROverridden>false</IsPAROverridden>',
    '  </VideoStream>',
    '</PremiereData>',
  ].join('\n');
}

/**
 * Builds a minimal, self-contained UTF-8 Adobe `<PremiereData Version="3">` XML
 * project representing either an Adjustment Layer (Black Video + IsAdjustmentLayer)
 * or a Solid Color Matte (`COLR` with 8-byte base64 `<ImporterPrefs>`).
 */
export function buildSyntheticMediaPrprojXml(spec: SyntheticMediaPrprojSpec): string {
  return buildXmlFromNormalized(normalizeSpec(spec));
}

function isRetryableFsError(err: unknown): boolean {
  const code = (err as { code?: string })?.code;
  return code === 'EPERM' || code === 'EACCES' || code === 'EBUSY' || code === 'EEXIST';
}

function sleepSyncMs(ms: number): void {
  if (!Number.isFinite(ms) || ms <= 0) return;
  const waitMs = Math.min(2000, Math.round(ms));
  try {
    if (
      typeof SharedArrayBuffer === 'function' &&
      typeof Atomics === 'object' &&
      typeof Atomics.wait === 'function'
    ) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, waitMs);
      return;
    }
  } catch {
    // Chromium/CEP renderer main thread forbids Atomics.wait; fall back to bounded wait
  }
  const start = Date.now();
  const end = start + waitMs;
  while (Date.now() < end && Date.now() >= start) {
    // Brief synchronous backoff for transient Windows AV/indexing locks
  }
}

function renameSyncWithRetry(fromPath: string, toPath: string): void {
  const fs = getNodeModule('fs');
  let lastErr: unknown;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      fs.renameSync(fromPath, toPath);
      return;
    } catch (err) {
      lastErr = err;
      if (!isRetryableFsError(err) || attempt === 5) break;
      sleepSyncMs(20 * (attempt + 1));
    }
  }
  throw lastErr;
}

function writeAtomicBinary(targetPath: string, payload: Buffer): void {
  const fs = getNodeModule('fs');
  const path = getNodeModule('path');
  const crypto = getNodeModule('crypto');

  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(dir, `.${crypto.randomBytes(6).toString('hex')}.tmp`);
  try {
    fs.writeFileSync(tmpPath, payload);
    renameSyncWithRetry(tmpPath, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {
      // Ignore cleanup failures
    }
    throw err;
  }
}

function buildCacheFileName(norm: NormalizedSyntheticSpec): string {
  const crypto = getNodeModule('crypto');
  const fpsSlug = formatFpsSlug(norm.frameRate);
  const canonicalSlugTicks = Math.max(1, Math.round(TICKS_PER_SECOND / Number(fpsSlug)));
  const parts = [`${norm.kind}-${norm.width}x${norm.height}-${fpsSlug}-${norm.colorSlug}`];

  if (canonicalSlugTicks !== norm.frameRateTicks) {
    parts.push(`t${norm.frameRateTicks}`);
  }
  if (norm.par.num !== 1 || norm.par.den !== 1) {
    parts.push(`par${norm.par.num}x${norm.par.den}`);
  }
  if (norm.name !== norm.defaultName) {
    const nameHash = crypto.createHash('sha256').update(norm.name).digest('hex').slice(0, 8);
    parts.push(`n${nameHash}`);
  }
  if (norm.aegraphicMediaPath) {
    const aegHash = crypto
      .createHash('sha256')
      .update(norm.aegraphicMediaPath)
      .digest('hex')
      .slice(0, 12);
    parts.push(`aeg${aegHash}`);
  }
  if (norm.isAdjustmentLayer !== (norm.kind === 'adjustment')) {
    parts.push(`adj${norm.isAdjustmentLayer ? '1' : '0'}`);
  }

  return `${parts.join('-')}.prproj`;
}

function isValidCachedPrproj(targetPath: string): boolean {
  const fs = getNodeModule('fs');
  const zlib = getNodeModule('zlib');
  if (!fs.existsSync(targetPath)) return false;
  try {
    const stat = fs.statSync(targetPath);
    if (!stat.isFile() || stat.size <= 0) return false;
    const raw = fs.readFileSync(targetPath);
    if (raw.length < 2 || raw[0] !== 0x1f || raw[1] !== 0x8b) return false;
    const unzipped = zlib.gunzipSync(raw);
    return unzipped.length > 0 && unzipped.toString('utf8').includes('<PremiereData');
  } catch {
    return false;
  }
}

/**
 * Resolves a deterministic cached `.prproj` path under `<cacheDir>/synthetic/`
 * and lazily writes a gzipped synthetic Premiere project atomically when absent.
 */
export function ensureSyntheticMediaPrprojFile(
  cacheDir: string,
  spec: SyntheticMediaPrprojSpec,
): string {
  if (typeof cacheDir !== 'string' || cacheDir.trim().length === 0) {
    throw new Error('cacheDir must be a non-empty directory path');
  }

  const path = getNodeModule('path');
  const zlib = getNodeModule('zlib');

  const norm = normalizeSpec(spec);
  const fileName = buildCacheFileName(norm);
  const target = path.resolve(path.join(cacheDir, 'synthetic', fileName));

  if (isValidCachedPrproj(target)) {
    return target;
  }

  const NodeBuffer = getNodeBuffer();
  const xml = buildXmlFromNormalized(norm);
  const compressed = zlib.gzipSync(NodeBuffer.from(xml, 'utf8'));
  writeAtomicBinary(target, compressed);
  return target;
}
