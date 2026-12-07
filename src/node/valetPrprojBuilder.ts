import { sleepSyncMs } from './atomicFs';
import { getNodeBuffer, getNodeModule, getNodeProcess, isNodeAvailable } from './fsBridge';
import { mapControlToClientAndCapParam } from './mogrtPackager';
import { extractAepControlsFromBytes, extractAepTargetCompFromBytes } from './mogrtParser';

const TICKS_PER_SECOND = 254016000000;
const NTSC_DROP_FPS_LIST = [23.976, 29.97, 47.952, 59.94, 119.88];
const DEFAULT_AEGRAPHIC_DURATION_TICKS = 15240960000000; // 60s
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
const AEGRAPHIC_IMPORTER_PREFIX_UID = '7f9b1ab4-0000-0000-0000-000000000000';
const KEYFRAME_START_TIME = '-91445760000000000';

const CLASS_IDS = {
  Project: '62ad66dd-0dcd-42da-a660-6d8fbde94876',
  ProjectSettings: '50c16708-a1a1-4d2f-98d5-4e283ae28353',
  VideoSettings: '58474264-30c4-43a2-bba5-dc0812df8a3a',
  AudioSettings: '6baf5521-b132-4634-840e-13cec5bc86a4',
  CompileSettings: '18a35d66-597e-4157-b783-938b5bec3547',
  VideoCompileSettings: 'db372db5-7de2-4d3c-98ae-f42659d77b22',
  AudioCompileSettings: '34b10007-ab6d-49a7-bac5-7b60d919e387',
  DummyCaptureSettings: '328c2aa2-47f9-4211-805b-b6a6dbd4ca29',
  DefaultSequenceSettings: '567bdf53-d6d9-4d61-b2f1-f4834bebea9b',
  ScratchDiskSettings: '4c6ed82b-a81c-4df1-8bd0-750504c4b560',
  IngestSettings: '2db8f76b-2c37-48ee-925d-9a4f7278152d',
  WorkspaceSettings: 'c4372273-e1aa-4683-98aa-a2ceadf3066c',
  RootProjectItem: '1c307a89-9318-47d7-a583-bf2553736543',
  ClipProjectItem: 'cb4e0ed7-aca1-4171-8525-e3658dec06dd',
  MasterClip: 'fb11c33a-b0a9-4465-aa94-b6d5db2628cf',
  VideoClip: '9308dbef-2440-4acb-9ab2-953b9a4e82ec',
  AudioClip: 'b8830d03-de02-41ee-84ec-fe566dc70cd9',
  SecondaryContent: 'f9d004b5-cb04-4e2f-af6f-64fadc2c4be9',
  ClipChannelVectorSerializer: '333d203b-3a53-4195-8894-fc7523ff3dc7',
  ClipChannelSerializer: '5c89aa7a-89a6-4483-becd-f2b1def42316',
  Markers: 'bee50706-b524-416c-9f03-b596ce5f6866',
  ClipLoggingInfo: '77ab7fdd-dcdf-465d-9906-7a330ca1e738',
  ClipChannelGroupVectorSerializer: 'a3127a8c-95d4-456e-a7f5-171b3f922426',
  VideoMediaSource: 'e64ddf74-8fac-4682-8aa8-0e0ca2248949',
  VideoSequenceSource: '4752dfa9-7a7e-4a3b-a25b-cafde1a8d036',
  AudioSequenceSource: 'e8d4cc83-38cb-491f-9d94-e5f7e3b205ee',
  Media: '7a5c103e-f3ac-4391-b6b4-7cc3d2f9a7ff',
  VideoStream: 'a36e4719-3ec6-4a0c-ab11-8b4aab377aa5',
  Sequence: '6a15d903-8739-11d5-af2d-9b7855ad8974',
  VideoTrackGroup: '9e9abf7a-0918-49c2-91ae-991b5dde77bb',
  AudioTrackGroup: '9b9238b9-53a8-4cc3-b03f-b36246d052e6',
  DataTrackGroup: 'b714b71d-6838-48dd-9b77-db19088ced7e',
  VideoClipTrack: 'f68dcd81-8805-11d5-af2d-9bfa89d4ddd4',
  AudioClipTrack: '097f6203-99ae-11d5-84f2-8cf14bde7040',
  AudioMixTrack: '4b1d8400-e89e-11d5-abc4-a1a13b1e80a0',
  AudioComponentChain: '3cb131d1-d3c0-47ae-a19a-bdf75ea11674',
  StereoToStereoPanProcessor: '7bf86a01-efbe-11d5-abc4-c1ce2b1e9090',
  DefaultPanProcessor: '33a94282-ee2c-11d5-abc4-c1cd7f9e3c10',
  AudioTrackInlet: 'be3af080-e8c6-11d5-abc4-a1c6d5dee670',
  AudioFader: '1a38c583-ed5c-11d5-abc4-c1cbf61ec590',
  AudioMeter: '72ea4700-f615-11d5-abc4-c186585e63e0',
  AudioComponentParamFloat: 'a714635e-a628-4b27-9d59-77eba47dbc1a',
  AudioComponentParamBool: '32657501-3aa4-445f-a49b-d09ecb9fa1ae',
  VideoClipTrackItem: '368b0406-29e3-4923-9fcd-094fbf9a1089',
  SubClip: 'e0c58dc9-dbdd-4166-aef7-5db7e3f22e84',
  VideoComponentChain: '0970e08a-f58f-4108-b29a-1a717b8e12e2',
  VideoFilterComponent: 'd10da199-beea-4dd1-b941-ed3a78766d50',
  SliderParam: 'a4ff2d6e-7ac2-44f8-9d52-17d9ca50e542',
  CheckboxParam: 'cc12343e-f113-4d3b-ae05-b287db77d461',
  ColorParam: '0fde4e9f-f895-4ba3-b0fe-9a6feafda583',
  AngleParam: 'fe47129e-6c94-4fc0-95d5-c056a517aaf3',
  DropdownParam: '6e02e8bb-2569-46b2-8ab1-4ab11c43e9c8',
  PointParam: 'ca81d347-309b-44d2-acc7-1c572efb973c',
  ArbParam: '313e54d4-6903-49ad-b0bf-8262cdd10f4e',
} as const;

const VIDEO_MEDIA_TYPE_UID = '228cda18-3625-4d2d-951e-348879e4ed93';
const AUDIO_MEDIA_TYPE_UID = '80b8e3d5-6dca-4195-aefb-cb5f407ab009';
const DATA_MEDIA_TYPE_UID = 'd8143ffe-eec4-4d2a-a909-d5f7bf094dc5';
const AUDIO_CHANNEL_LAYOUT_STEREO = '[{"channellabel":100},{"channellabel":101}]';
const DEFAULT_AUDIO_FRAME_RATE_TICKS = 5292000;
const ADJSEQ_SCHEMA_TAG = 'adjseq-v2';
const DEFAULT_SEQUENCE_PREVIEW_FORMAT_ID = '41384a52-7e4a-3c48-e0ad-4939000000ea';

export interface AdjustmentSequenceTemplateSpec {
  aegraphicMediaPath: string;
  clipName: string;
  width: number;
  height: number;
  frameRate: number;
  frameRateTicks?: number;
  pixelAspectRatio?: { num: number; den: number };
  inPointTicks?: number;
  outPointTicks?: number;
  durationTicks?: number;
  sequenceName?: string;
}

export interface SyntheticMediaPrprojSpec {
  kind: 'adjustment' | 'solid';
  width: number;
  height: number;
  frameRate: number;
  frameRateTicks?: number;
  pixelAspectRatio?: { num: number; den: number };
  colorHex?: string; // e.g. '#000000', '#3D8BFF', ignored for adjustment
  aegraphicMediaPath?: string;
  isAdjustmentLayer?: boolean;
  name: string;
  clipName?: string;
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

function computeFrameRateTicks(frameRate: number, useCanonicalNtsc: boolean): number {
  if (useCanonicalNtsc && NTSC_DROP_FPS_LIST.some((target) => Math.abs(frameRate - target) < 0.02)) {
    const denom = Math.max(1, Math.round(frameRate * 1001));
    return Math.round((TICKS_PER_SECOND * 1001) / denom);
  }
  return Math.max(1, Math.round(TICKS_PER_SECOND / frameRate));
}

function normalizeSpec(spec: SyntheticMediaPrprojSpec): NormalizedSyntheticSpec {
  const kind: 'adjustment' | 'solid' = spec.kind === 'solid' ? 'solid' : 'adjustment';
  const width = normalizeDimension(spec.width, DEFAULT_WIDTH);
  const height = normalizeDimension(spec.height, DEFAULT_HEIGHT);
  const frameRate = normalizeFrameRate(spec.frameRate);
  const aegraphicMediaPath =
    typeof spec.aegraphicMediaPath === 'string'
      ? stripIllegalXmlChars(spec.aegraphicMediaPath).trim()
      : '';
  const hasAegraphic = aegraphicMediaPath.length > 0;
  const frameRateTicks =
    typeof spec.frameRateTicks === 'number' &&
    Number.isFinite(spec.frameRateTicks) &&
    spec.frameRateTicks > 0
      ? Math.max(1, Math.round(spec.frameRateTicks))
      : computeFrameRateTicks(frameRate, hasAegraphic);
  if (!Number.isFinite(frameRateTicks) || frameRateTicks <= 0) {
    throw new Error(`Invalid computed frame rate ticks: ${frameRateTicks}`);
  }
  const par = normalizePar(spec.pixelAspectRatio);
  const rgb = kind === 'solid' ? parseColorHexToRgb(spec.colorHex) : { r: 0, g: 0, b: 0 };
  const hexLower = rgbToHexLower(rgb);
  const colorSlug = kind === 'adjustment' ? 'adj' : hexLower;
  const isAdjustmentLayer =
    kind === 'adjustment'
      ? spec.isAdjustmentLayer !== false
      : Boolean(hasAegraphic && spec.isAdjustmentLayer === true);
  const rawNameInput =
    typeof spec.name === 'string' && spec.name.trim().length > 0
      ? spec.name
      : typeof spec.clipName === 'string'
        ? spec.clipName
        : '';
  const cleanName = stripIllegalXmlChars(rawNameInput);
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

function buildBinaryHashForBuffer(buf: Buffer, lowWordHex?: string): string {
  const crypto = getNodeModule('crypto');
  const hex = crypto.createHash('sha256').update(buf).digest('hex');
  const lenWordHex = ((buf.length + 12) >>> 0).toString(16).padStart(8, '0');
  const tail = lowWordHex ?? `${hex.slice(20, 24)}${lenWordHex}`;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${tail}`;
}

function buildModificationStatePayload(contentStateUid: string): { base64: string; binaryHash: string } {
  const NodeBuffer = getNodeBuffer();
  const cleanHex = contentStateUid.replace(/[^0-9a-f]/gi, '').padEnd(32, '0').slice(0, 32);
  const buf = NodeBuffer.from(cleanHex, 'hex');
  return {
    base64: buf.toString('base64'),
    binaryHash: buildBinaryHashForBuffer(buf),
  };
}

function buildUtf16Base64Payload(text: string): { base64: string; binaryHash: string } {
  const NodeBuffer = getNodeBuffer();
  const buf = NodeBuffer.from(text, 'utf16le');
  return {
    base64: buf.toString('base64'),
    binaryHash: buildBinaryHashForBuffer(buf),
  };
}

function buildColorMatteImporterPrefs(rgb: { r: number; g: number; b: number }): {
  base64: string;
  binaryHash: string;
} {
  const NodeBuffer = getNodeBuffer();
  const buf = NodeBuffer.alloc(8);
  // Adobe ImporterColorMatte::imGetPrefs8: LE Windows COLORREF ([R, G, B, 0xff]) + uint32LE version 1
  const colorRef =
    (clampByte(rgb.r) | (clampByte(rgb.g) << 8) | (clampByte(rgb.b) << 16) | (0xff << 24)) >>> 0;
  buf.writeUInt32LE(colorRef, 0);
  buf.writeUInt32LE(1, 4);

  return {
    base64: buf.toString('base64'),
    binaryHash: buildBinaryHashForBuffer(buf, '000000000014'),
  };
}

function buildAegraphicImporterPrefs(prefixUid: string = AEGRAPHIC_IMPORTER_PREFIX_UID): {
  base64: string;
  binaryHash: string;
} {
  const payload =
    prefixUid +
    JSON.stringify({
      applicationID: 'AfterEffects',
      artisanQuality: 0,
      capsuleparamvalues: { capParamValues: [] },
      downSampleX: 1,
      downSampleY: 1,
      enableMenaIndic: false,
      fieldType: 4,
      flatArtisanOptions: [],
      needsToPatchSourceForDownsample: false,
      renderguidelayers: false,
      stretchFactor: 1,
      stretchOffset: 0,
      useAELib: true,
      version: 10,
    });
  return buildUtf16Base64Payload(payload);
}

interface AegraphicAepEntry {
  entryName: string;
  buffer: Buffer;
}

function readFirstAepEntryFromZipSync(zipBuf: Buffer): AegraphicAepEntry | null {
  const zlib = getNodeModule('zlib');
  if (zipBuf.length < 22) return null;

  let eocdOffset = -1;
  const minOffset = Math.max(0, zipBuf.length - 65557);
  for (let pos = zipBuf.length - 22; pos >= minOffset; pos -= 1) {
    if (
      zipBuf[pos] === 0x50 &&
      zipBuf[pos + 1] === 0x4b &&
      zipBuf[pos + 2] === 0x05 &&
      zipBuf[pos + 3] === 0x06
    ) {
      eocdOffset = pos;
      break;
    }
  }
  if (eocdOffset < 0) return null;

  const totalEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  let cursor = zipBuf.readUInt32LE(eocdOffset + 16);

  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > zipBuf.length) break;
    if (
      zipBuf[cursor] !== 0x50 ||
      zipBuf[cursor + 1] !== 0x4b ||
      zipBuf[cursor + 2] !== 0x01 ||
      zipBuf[cursor + 3] !== 0x02
    ) {
      break;
    }
    const method = zipBuf.readUInt16LE(cursor + 10);
    const compSize = zipBuf.readUInt32LE(cursor + 20);
    const nameLen = zipBuf.readUInt16LE(cursor + 28);
    const extraLen = zipBuf.readUInt16LE(cursor + 30);
    const commentLen = zipBuf.readUInt16LE(cursor + 32);
    const localHeaderOffset = zipBuf.readUInt32LE(cursor + 42);
    const entryName = zipBuf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    cursor += 46 + nameLen + extraLen + commentLen;

    if (!entryName.toLowerCase().endsWith('.aep')) continue;
    if (localHeaderOffset + 30 > zipBuf.length) return null;
    if (
      zipBuf[localHeaderOffset] !== 0x50 ||
      zipBuf[localHeaderOffset + 1] !== 0x4b ||
      zipBuf[localHeaderOffset + 2] !== 0x03 ||
      zipBuf[localHeaderOffset + 3] !== 0x04
    ) {
      return null;
    }
    const localNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + compSize > zipBuf.length) return null;

    const compressed = zipBuf.subarray(dataStart, dataStart + compSize);
    if (method === 0) return { entryName, buffer: compressed };
    if (method === 8) return { entryName, buffer: zlib.inflateRawSync(compressed) };
    return null;
  }

  return null;
}

const COMP_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function resolveAepEntryNumericPrefixUuid(entryName: string): string | null {
  const m = /(?:^|[\\/_-])mogrt[_-]?(\d{1,10})(?:[_-]export)?\.aep$/i.exec(entryName.trim());
  if (!m) return null;
  const num = Number(m[1]);
  if (!Number.isInteger(num) || num <= 0 || num > 0xffffffff) return null;
  return `${(num >>> 0).toString(16).padStart(8, '0')}-0000-0000-0000-000000000000`;
}

interface AegraphicMetadataResult {
  capParams: Array<Record<string, unknown>> | null;
  importerPrefixUuid: string;
  durationTicks: number;
  frameRateTicks: number;
}

function readAegraphicMetadataSync(
  aegraphicPath: string,
  fallbackFrameRateTicks: number,
): AegraphicMetadataResult {
  const fallback: AegraphicMetadataResult = {
    capParams: null,
    importerPrefixUuid: AEGRAPHIC_IMPORTER_PREFIX_UID,
    durationTicks: DEFAULT_AEGRAPHIC_DURATION_TICKS,
    frameRateTicks: fallbackFrameRateTicks,
  };
  try {
    const fs = getNodeModule('fs');
    if (!fs.existsSync(aegraphicPath) || !fs.statSync(aegraphicPath).isFile()) {
      return fallback;
    }
    const zipBuf = fs.readFileSync(aegraphicPath);
    const aepEntry = readFirstAepEntryFromZipSync(zipBuf);
    if (!aepEntry || aepEntry.buffer.length === 0) return fallback;

    const exportIdMatch = /_(\d+)_export\.aep$/i.exec(aepEntry.entryName);
    const rawPreferred = exportIdMatch ? Number(exportIdMatch[1]) : NaN;
    const preferredCompId =
      Number.isInteger(rawPreferred) && rawPreferred > 0 && rawPreferred <= 0xffffffff
        ? rawPreferred
        : undefined;
    const targetComp = extractAepTargetCompFromBytes(aepEntry.buffer, preferredCompId);
    const controls =
      targetComp && targetComp.controls.length > 0
        ? targetComp.controls
        : extractAepControlsFromBytes(aepEntry.buffer);
    const capParams = controls.map((ctrl) => mapControlToClientAndCapParam(ctrl).capParam);

    let importerPrefixUuid = AEGRAPHIC_IMPORTER_PREFIX_UID;
    const rawSourceUuid =
      targetComp && typeof targetComp.sourceIdUuid === 'string'
        ? targetComp.sourceIdUuid.trim()
        : '';
    if (COMP_UUID_RE.test(rawSourceUuid)) {
      importerPrefixUuid = rawSourceUuid.toLowerCase();
    } else {
      const fromName = resolveAepEntryNumericPrefixUuid(aepEntry.entryName);
      if (fromName) importerPrefixUuid = fromName;
    }

    const rawDuration = Number(targetComp?.durationTicks);
    const durationTicks =
      Number.isFinite(rawDuration) && rawDuration > 0
        ? Math.round(rawDuration)
        : DEFAULT_AEGRAPHIC_DURATION_TICKS;
    const rawFpsTicks = Number(targetComp?.frameRateTicks);
    const frameRateTicks =
      Number.isFinite(rawFpsTicks) && rawFpsTicks > 0
        ? Math.round(rawFpsTicks)
        : fallbackFrameRateTicks;

    return {
      capParams,
      importerPrefixUuid,
      durationTicks,
      frameRateTicks,
    };
  } catch {
    return fallback;
  }
}

function formatPremiereFloat(val: unknown, fallback = 0): string {
  const num = Number(val);
  const clean = Number.isFinite(num) ? num : fallback;
  return Number.isInteger(clean) ? `${clean}.` : String(clean);
}

function encodePremiereArgb64(raw: unknown): string {
  const arr = Array.isArray(raw) ? raw : [1, 1, 1, 1];
  const clamp01 = (v: unknown, fb = 0) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) return fb;
    return Math.max(0, Math.min(1, v));
  };
  const r = clamp01(arr[0], 1);
  const g = clamp01(arr[1], 1);
  const b = clamp01(arr[2], 1);
  const a = arr.length >= 4 ? clamp01(arr[3], 1) : 1;
  const alphaWord = a >= 1 ? 0x0100n : BigInt(Math.round(a * 256));
  const rWord = BigInt(Math.round(r * 65280));
  const gWord = BigInt(Math.round(g * 65280));
  const bWord = BigInt(Math.round(b * 65280));
  return ((alphaWord << 48n) | (rWord << 32n) | (gWord << 16n) | bWord).toString();
}

function renderCapParamXml(
  capParam: Record<string, unknown>,
  objectId: number,
  paramIndex: number,
  width: number,
  height: number,
): string {
  const capType = Number(capParam.capPropType);
  const uiName = escapeXml(String(capParam.capPropUIName ?? `Param ${paramIndex}`));
  const def = capParam.capPropDefault;

  if (capType === 1) {
    const rawDef = Number(def);
    const cleanDef = Number.isFinite(rawDef) ? rawDef : 0;
    const lower =
      typeof capParam.capPropMin === 'number' && Number.isFinite(capParam.capPropMin)
        ? capParam.capPropMin
        : Math.min(0, cleanDef);
    const rawUpper =
      typeof capParam.capPropMax === 'number' && Number.isFinite(capParam.capPropMax)
        ? capParam.capPropMax
        : Math.max(lower, 999, cleanDef);
    const upper = Math.max(lower, rawUpper);
    return [
      `  <VideoComponentParam ObjectID="${objectId}" ClassID="${CLASS_IDS.SliderParam}" Version="10">`,
      `    <Name>${uiName}</Name>`,
      `    <ParameterID>${paramIndex}</ParameterID>`,
      `    <StartKeyframe>${KEYFRAME_START_TIME},${formatPremiereFloat(def, 0)},0,0,0,0,0,0</StartKeyframe>`,
      `    <LowerBound>${lower}</LowerBound>`,
      `    <UpperBound>${upper}</UpperBound>`,
      '  </VideoComponentParam>',
    ].join('\n');
  }

  if (capType === 2) {
    const boolStr = Boolean(def) ? 'true' : 'false';
    return [
      `  <VideoComponentParam ObjectID="${objectId}" ClassID="${CLASS_IDS.CheckboxParam}" Version="10">`,
      `    <Name>${uiName}</Name>`,
      `    <ParameterID>${paramIndex}</ParameterID>`,
      `    <StartKeyframe>${KEYFRAME_START_TIME},${boolStr},0,0,0,0,0,0</StartKeyframe>`,
      '  </VideoComponentParam>',
    ].join('\n');
  }

  if (capType === 3) {
    const color64 = encodePremiereArgb64(def);
    return [
      `  <VideoComponentParam ObjectID="${objectId}" ClassID="${CLASS_IDS.ColorParam}" Version="10">`,
      `    <Name>${uiName}</Name>`,
      `    <ParameterID>${paramIndex}</ParameterID>`,
      `    <StartKeyframe>${KEYFRAME_START_TIME},${color64},0,0,0,0,0,0</StartKeyframe>`,
      '  </VideoComponentParam>',
    ].join('\n');
  }

  if (capType === 5) {
    return [
      `  <VideoComponentParam ObjectID="${objectId}" ClassID="${CLASS_IDS.AngleParam}" Version="10">`,
      `    <Name>${uiName}</Name>`,
      '    <ParameterControlType>3</ParameterControlType>',
      `    <ParameterID>${paramIndex}</ParameterID>`,
      `    <StartKeyframe>${KEYFRAME_START_TIME},${formatPremiereFloat(def, 0)},0,0,0,0,0,0</StartKeyframe>`,
      '  </VideoComponentParam>',
    ].join('\n');
  }

  if (capType === 6 || capType === 7) {
    const coords = Array.isArray(def) ? def : [0, 0];
    const rawX = Number(coords[0]);
    const rawY = Number(coords[1]);
    const nx = Number.isFinite(rawX) ? rawX / Math.max(1, width) : 0;
    const ny = Number.isFinite(rawY) ? rawY / Math.max(1, height) : 0;
    return [
      `  <PointComponentParam ObjectID="${objectId}" ClassID="${CLASS_IDS.PointParam}" Version="4">`,
      `    <Name>${uiName}</Name>`,
      `    <ParameterID>${paramIndex}</ParameterID>`,
      `    <StartKeyframe>${KEYFRAME_START_TIME},${nx}:${ny},0,0,0,0,0,0,5,4,0,0,0,0</StartKeyframe>`,
      '  </PointComponentParam>',
    ].join('\n');
  }

  if (capType === 10) {
    const rawIdx = Number(def);
    const valIdx = Number.isFinite(rawIdx) && rawIdx >= 1 ? Math.round(rawIdx) - 1 : -1;
    return [
      `  <VideoComponentParam ObjectID="${objectId}" ClassID="${CLASS_IDS.DropdownParam}" Version="10">`,
      `    <Name>${uiName}</Name>`,
      `    <ParameterID>${paramIndex}</ParameterID>`,
      `    <StartKeyframe>${KEYFRAME_START_TIME},${valIdx},0,0,0,0,0,0</StartKeyframe>`,
      '  </VideoComponentParam>',
    ].join('\n');
  }

  // Arbitrary params: 0 = Text, 8 = Group, 4/11/other = opaque string
  let controlType = 24;
  let arbPayload = typeof def === 'string' ? def : '';

  if (capType === 0) {
    controlType = 23;
    const textStr = typeof def === 'string' ? def : '';
    const fi = (capParam.capPropFontEditInfo as Record<string, unknown> | undefined) ?? {};
    arbPayload = JSON.stringify({
      capPropFontEdit: Boolean(fi.capPropFontEdit),
      capPropFontFauxStyleEdit: Boolean(fi.capPropFontFauxStyleEdit),
      capPropFontSizeEdit: Boolean(fi.capPropFontSizeEdit),
      capPropTextRunCount: 1,
      fontEditValue: [typeof fi.fontEditValue === 'string' ? fi.fontEditValue : ''],
      fontFSAllCapsValue: [Boolean(fi.fontFSAllCapsValue)],
      fontFSBoldValue: [Boolean(fi.fontFSBoldValue)],
      fontFSItalicValue: [Boolean(fi.fontFSItalicValue)],
      fontFSSmallCapsValue: [Boolean(fi.fontFSSmallCapsValue)],
      fontSizeEditValue: [
        typeof fi.fontSizeEditValue === 'number' && Number.isFinite(fi.fontSizeEditValue)
          ? fi.fontSizeEditValue
          : 48,
      ],
      fontTextRunLength: [textStr.length],
      textEditValue: textStr,
    });
  } else if (capType === 8) {
    controlType = 11;
    const ids = Array.isArray(def) ? def.map(String).filter(Boolean) : [];
    arbPayload = ids.length > 0 ? `${ids.join(';')};` : '';
  }

  const encoded = buildUtf16Base64Payload(arbPayload);
  return [
    `  <ArbVideoComponentParam ObjectID="${objectId}" ClassID="${CLASS_IDS.ArbParam}" Version="3">`,
    `    <Name>${uiName}</Name>`,
    `    <ParameterControlType>${controlType}</ParameterControlType>`,
    `    <ParameterID>${paramIndex}</ParameterID>`,
    `    <StartKeyframePosition>${KEYFRAME_START_TIME}</StartKeyframePosition>`,
    `    <StartKeyframeValue Encoding="base64" BinaryHash="${encoded.binaryHash}">${encoded.base64}</StartKeyframeValue>`,
    '  </ArbVideoComponentParam>',
  ].join('\n');
}

function buildCapsuleVideoComponentChainXml(opts: {
  startObjectId: number;
  capParams: Array<Record<string, unknown>> | null;
  width: number;
  height: number;
  includeMotionAndOpacity?: boolean;
  capsuleComponentId?: number;
}): {
  chainObjectId: number;
  nextObjectId: number;
  lines: string[];
} {
  let nextObjectId = opts.startObjectId;
  const chainObjId = nextObjectId;
  nextObjectId += 1;
  const hasCapsule = opts.capParams !== null;
  const lines: string[] = [
    `  <VideoComponentChain ObjectID="${chainObjId}" ClassID="${CLASS_IDS.VideoComponentChain}" Version="3">`,
  ];

  if (opts.includeMotionAndOpacity) {
    lines.push(
      '    <DefaultMotion>true</DefaultMotion>',
      '    <DefaultOpacity>true</DefaultOpacity>',
      '    <DefaultMotionComponentID>1</DefaultMotionComponentID>',
      '    <DefaultOpacityComponentID>2</DefaultOpacityComponentID>',
    );
  }

  lines.push('    <ComponentChain Version="3">');
  if (opts.includeMotionAndOpacity) {
    lines.push(
      '      <Node Version="1">',
      '        <Properties Version="1">',
      '          <MZ.ComponentChain.ActiveComponentID>2</MZ.ComponentChain.ActiveComponentID>',
      '          <MZ.ComponentChain.ActiveComponentParamIndex>4294967295</MZ.ComponentChain.ActiveComponentParamIndex>',
      '        </Properties>',
      '      </Node>',
    );
  }

  if (!hasCapsule) {
    lines.push('    </ComponentChain>', '  </VideoComponentChain>');
    return { chainObjectId: chainObjId, nextObjectId, lines };
  }

  const filterObjId = nextObjectId;
  nextObjectId += 1;
  const paramRefs: string[] = [];
  const paramXmlBlocks: string[] = [];
  for (let i = 0; i < opts.capParams!.length; i += 1) {
    const paramObjId = nextObjectId;
    nextObjectId += 1;
    paramRefs.push(`        <Param Index="${i}" ObjectRef="${paramObjId}"/>`);
    paramXmlBlocks.push(renderCapParamXml(opts.capParams![i], paramObjId, i, opts.width, opts.height));
  }

  const privateDataJson = JSON.stringify({
    capsuleparams: { capParams: opts.capParams },
    framesize: { size: { x: opts.width, y: opts.height }, topleft: { x: 0, y: 0 } },
  });
  const privateData = buildUtf16Base64Payload(privateDataJson);

  lines.push(
    '      <Components Version="1">',
    `        <Component Index="0" ObjectRef="${filterObjId}"/>`,
    '      </Components>',
    '    </ComponentChain>',
    '  </VideoComponentChain>',
    `  <VideoFilterComponent ObjectID="${filterObjId}" ClassID="${CLASS_IDS.VideoFilterComponent}" Version="9">`,
    '    <Component Version="7">',
    ...(paramRefs.length > 0 ? ['      <Params Version="1">', ...paramRefs, '      </Params>'] : []),
    `      <ID>${opts.capsuleComponentId ?? 1}</ID>`,
    '      <DisplayName>Graphic Parameters</DisplayName>',
    '      <Intrinsic>true</Intrinsic>',
    '    </Component>',
    `    <PremiereFilterPrivateData Encoding="base64" BinaryHash="${privateData.binaryHash}">${privateData.base64}</PremiereFilterPrivateData>`,
    '    <MatchName>AE.ADBE Capsule</MatchName>',
    '    <VideoFilterType>2</VideoFilterType>',
    '  </VideoFilterComponent>',
    ...paramXmlBlocks,
  );

  return { chainObjectId: chainObjId, nextObjectId, lines };
}

function buildAegraphicMediaAndStreamLines(opts: {
  mediaSourceId: number;
  videoStreamId: number;
  mediaUid: string;
  fileKeyUid: string;
  contentStateUid: string;
  importerPrefixUuid: string;
  escapedMediaPath: string;
  escapedTitle: string;
  width: number;
  height: number;
  aeDurationTicks: number;
  aeFrameRateTicks: number;
  v46?: boolean;
}): string[] {
  const aePrefs = buildAegraphicImporterPrefs(opts.importerPrefixUuid);
  const modState = buildModificationStatePayload(opts.contentStateUid);
  const msVer = opts.v46 ? '4' : '3';
  const ctVer = opts.v46 ? '10' : '6';
  const medVer = opts.v46 ? '31' : '27';
  const vsVer = opts.v46 ? '24' : '19';
  const contentNodeLine = opts.v46 ? [] : ['        <Node Version="1"/>'];
  const mediaNodeLine = opts.v46 ? [] : ['    <Node Version="1"/>'];

  return [
    `  <VideoMediaSource ObjectID="${opts.mediaSourceId}" ClassID="${CLASS_IDS.VideoMediaSource}" Version="2">`,
    `    <MediaSource Version="${msVer}">`,
    `      <Content Version="${ctVer}">`,
    ...contentNodeLine,
    '        <ProxyEnabled>false</ProxyEnabled>',
    '      </Content>',
    `      <Media ObjectURef="${opts.mediaUid}"/>`,
    '    </MediaSource>',
    `    <OriginalDuration>${opts.aeDurationTicks}</OriginalDuration>`,
    '  </VideoMediaSource>',
    `  <Media ObjectUID="${opts.mediaUid}" ClassID="${CLASS_IDS.Media}" Version="${medVer}">`,
    ...mediaNodeLine,
    `    <VideoStream ObjectRef="${opts.videoStreamId}"/>`,
    `    <ImporterPrefs Encoding="base64" BinaryHash="${aePrefs.binaryHash}">${aePrefs.base64}</ImporterPrefs>`,
    `    <ModificationState Encoding="base64" BinaryHash="${modState.binaryHash}">${modState.base64}</ModificationState>`,
    '    <TimeDisplay>102</TimeDisplay>',
    `    <FilePath>${opts.escapedMediaPath}</FilePath>`,
    `    <ImplementationID>${AEGRAPHIC_IMPLEMENTATION_ID}</ImplementationID>`,
    `    <Title>${opts.escapedTitle}</Title>`,
    `    <FileKey>${opts.fileKeyUid}</FileKey>`,
    `    <ContentAndMetadataState>${opts.contentStateUid}</ContentAndMetadataState>`,
    `    <ActualMediaFilePath>${opts.escapedMediaPath}</ActualMediaFilePath>`,
    '  </Media>',
    `  <VideoStream ObjectID="${opts.videoStreamId}" ClassID="${CLASS_IDS.VideoStream}" Version="${vsVer}">`,
    `    <FrameRate>${opts.aeFrameRateTicks}</FrameRate>`,
    `    <Duration>${opts.aeDurationTicks}</Duration>`,
    `    <FrameRect>0,0,${opts.width},${opts.height}</FrameRect>`,
    '    <CodecType>1145854285</CodecType>',
    '    <OriginalColorSpace>{"baseColorProfile":{"colorProfileName":"BT.709 RGB Full"},"baseProfileType":1}</OriginalColorSpace>',
    '    <AlphaType>1</AlphaType>',
    '    <OriginalFieldType>4</OriginalFieldType>',
    '  </VideoStream>',
  ];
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
    seedBaseParts.push(norm.isAdjustmentLayer ? 'adj1' : 'adj0');
  } else if (norm.isAdjustmentLayer !== (norm.kind === 'adjustment')) {
    seedBaseParts.push(`adj:${norm.isAdjustmentLayer ? '1' : '0'}`);
  }
  const seedBase = seedBaseParts.join('\0');

  const rootUid = deterministicUuid(`${seedBase}:root`);
  const clipItemUid = deterministicUuid(`${seedBase}:clipItem`);
  const masterClipUid = deterministicUuid(`${seedBase}:masterClip`);
  const mediaUid = deterministicUuid(`${seedBase}:media`);
  const clipGuid = deterministicUuid(`${seedBase}:clip`);
  const fileKeyUid = deterministicUuid(`${seedBase}:fileKey`);
  const contentStateUid = deterministicUuid(`${seedBase}:contentState`);

  const filePathValue = hasAegraphic
    ? escapeXml(norm.aegraphicMediaPath)
    : norm.kind === 'adjustment'
      ? BLACK_VIDEO_FILEPATH
      : COLOR_MATTE_FILEPATH;
  const implementationId = hasAegraphic
    ? AEGRAPHIC_IMPLEMENTATION_ID
    : SYNTHETIC_IMPLEMENTATION_ID;
  const masterClipFlags = norm.isAdjustmentLayer ? '\n    <IsAdjustmentLayer>true</IsAdjustmentLayer>' : '';

  const aeMeta = hasAegraphic ? readAegraphicMetadataSync(norm.aegraphicMediaPath, norm.frameRateTicks) : null;
  const capParams = aeMeta ? aeMeta.capParams : null;
  const aeDurationTicks = aeMeta ? aeMeta.durationTicks : DEFAULT_AEGRAPHIC_DURATION_TICKS;
  const aeFrameRateTicks = aeMeta ? aeMeta.frameRateTicks : norm.frameRateTicks;
  const hasCapsuleChain = capParams !== null;
  const masterClipBlueprintRef = hasCapsuleChain ? '\n    <BlueprintVideoComponentChain ObjectRef="9"/>' : '';

  let extraObjects: string[] = [];
  let nextObjectId = 9;
  if (hasCapsuleChain) {
    const builtChain = buildCapsuleVideoComponentChainXml({
      startObjectId: 9,
      capParams,
      width: norm.width,
      height: norm.height,
      capsuleComponentId: 1,
    });
    extraObjects = builtChain.lines;
    nextObjectId = builtChain.nextObjectId;
  }
  const projectNextId = Math.max(100, nextObjectId + 10);

  const commonHeaderLines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<PremiereData Version="3">',
    '  <Project ObjectRef="1"/>',
    `  <Project ObjectID="1" ClassID="${CLASS_IDS.Project}" Version="38">`,
    '    <Node Version="1"/>',
    `    <RootProjectItem ObjectURef="${rootUid}"/>`,
    '    <ProjectSettings ObjectRef="7"/>',
    `    <NextID>${projectNextId}</NextID>`,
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
  ];

  if (hasAegraphic) {
    return [
      ...commonHeaderLines,
      `  <MasterClip ObjectUID="${masterClipUid}" ClassID="${CLASS_IDS.MasterClip}" Version="11">`,
      '    <Node Version="1"/>',
      '    <LoggingInfo ObjectRef="3"/>' + masterClipBlueprintRef,
      '    <Clips Version="1">',
      '      <Clip Index="0" ObjectRef="2"/>',
      '    </Clips>',
      '    <AudioClipChannelGroups ObjectRef="4"/>',
      `    <Name>${escapedName}</Name>${masterClipFlags}`,
      '  </MasterClip>',
      `  <VideoClip ObjectID="2" ClassID="${CLASS_IDS.VideoClip}" Version="11">`,
      '    <Clip Version="14">',
      '      <Source ObjectRef="5"/>',
      `      <ClipID>${clipGuid}</ClipID>`,
      '      <InUse>false</InUse>',
      '    </Clip>',
      '  </VideoClip>',
      `  <ClipLoggingInfo ObjectID="3" ClassID="${CLASS_IDS.ClipLoggingInfo}" Version="8">`,
      '    <CaptureMode>2</CaptureMode>',
      `    <ClipName>${escapedName}</ClipName>`,
      '    <TimecodeFormat>102</TimecodeFormat>',
      '    <MediaInPoint>0</MediaInPoint>',
      `    <MediaOutPoint>${aeDurationTicks}</MediaOutPoint>`,
      `    <MediaFrameRate>${aeFrameRateTicks}</MediaFrameRate>`,
      '  </ClipLoggingInfo>',
      `  <ClipChannelGroupVectorSerializer ObjectID="4" ClassID="${CLASS_IDS.ClipChannelGroupVectorSerializer}" Version="1">`,
      '    <ClipChannelVectors Version="1"/>',
      '  </ClipChannelGroupVectorSerializer>',
      ...buildAegraphicMediaAndStreamLines({
        mediaSourceId: 5,
        videoStreamId: 6,
        mediaUid,
        fileKeyUid,
        contentStateUid,
        importerPrefixUuid: aeMeta?.importerPrefixUuid ?? AEGRAPHIC_IMPORTER_PREFIX_UID,
        escapedMediaPath: filePathValue,
        escapedTitle: escapedName,
        width: norm.width,
        height: norm.height,
        aeDurationTicks,
        aeFrameRateTicks,
        v46: false,
      }),
      ...extraObjects,
      '</PremiereData>',
    ].join('\n');
  }

  let importerPrefsXml = '';
  if (norm.kind === 'solid') {
    const prefs = buildColorMatteImporterPrefs(norm.rgb);
    importerPrefsXml = `\n    <ImporterPrefs Encoding="base64" BinaryHash="${prefs.binaryHash}">${prefs.base64}</ImporterPrefs>`;
  }
  const mediaTailFlags = `\n    <Infinite>true</Infinite>${importerPrefsXml}`;

  const videoStreamXml = [
    `  <VideoStream ObjectID="6" ClassID="${CLASS_IDS.VideoStream}" Version="19">`,
    `    <FrameRate>${norm.frameRateTicks}</FrameRate>`,
    `    <FrameRect>0,0,${norm.width},${norm.height}</FrameRect>`,
    '    <IsStill>true</IsStill>',
    `    <OriginalPAR>${norm.par.num},${norm.par.den}</OriginalPAR>`,
    '    <IsPAROverridden>false</IsPAROverridden>',
    '  </VideoStream>',
  ];

  return [
    ...commonHeaderLines,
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
    '    </Clip>',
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
    ...videoStreamXml,
    ...extraObjects,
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

function readFileStatSignature(filePath: string): string {
  try {
    const fs = getNodeModule('fs');
    if (fs.existsSync(filePath)) {
      const st = fs.statSync(filePath);
      if (st.isFile()) {
        return `:${st.size}:${Math.round(st.mtimeMs)}`;
      }
    }
  } catch {
    // Ignore stat errors for virtual/mock paths
  }
  return '';
}

function buildCacheFileName(norm: NormalizedSyntheticSpec): string {
  const crypto = getNodeModule('crypto');
  const fpsSlug = formatFpsSlug(norm.frameRate);
  const canonicalSlugTicks = Math.max(1, Math.round(TICKS_PER_SECOND / Number(fpsSlug)));
  const hasAegraphic = norm.aegraphicMediaPath.length > 0;
  const head = hasAegraphic
    ? `aegraphic-${norm.width}x${norm.height}-${fpsSlug}`
    : `${norm.kind}-${norm.width}x${norm.height}-${fpsSlug}-${norm.colorSlug}`;
  const parts = [head];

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
  if (hasAegraphic) {
    if (norm.kind === 'solid') {
      parts.push('solid');
    }
    const statSig = readFileStatSignature(norm.aegraphicMediaPath);
    const aegHash = crypto
      .createHash('sha256')
      .update(`synth-v7|${norm.aegraphicMediaPath}${statSig}`)
      .digest('hex')
      .slice(0, 12);
    parts.push(`aeg${aegHash}`);
    parts.push(norm.isAdjustmentLayer ? 'adj1' : 'adj0');
  } else if (norm.isAdjustmentLayer !== (norm.kind === 'adjustment')) {
    parts.push(`adj${norm.isAdjustmentLayer ? '1' : '0'}`);
  }

  return `${parts.join('-')}.prproj`;
}

function isValidCachedPrproj(targetPath: string, requiredMarkers: string[] = ['<PremiereData']): boolean {
  const fs = getNodeModule('fs');
  const zlib = getNodeModule('zlib');
  if (!fs.existsSync(targetPath)) return false;
  try {
    const stat = fs.statSync(targetPath);
    if (!stat.isFile() || stat.size <= 0) return false;
    const raw = fs.readFileSync(targetPath);
    if (raw.length < 2 || raw[0] !== 0x1f || raw[1] !== 0x8b) return false;
    const unzipped = zlib.gunzipSync(raw);
    if (unzipped.length === 0) return false;
    const text = unzipped.toString('utf8');
    return requiredMarkers.every((marker) => text.includes(marker));
  } catch {
    return false;
  }
}

function ensureCachedPrprojFile(
  cacheDir: string,
  fileName: string,
  buildXml: () => string,
  requiredMarkers: string[],
): string {
  if (typeof cacheDir !== 'string' || cacheDir.trim().length === 0) {
    throw new Error('cacheDir must be a non-empty directory path');
  }

  const path = getNodeModule('path');
  const zlib = getNodeModule('zlib');
  const target = path.resolve(path.join(cacheDir, 'synthetic', fileName));

  if (isValidCachedPrproj(target, requiredMarkers)) {
    return target;
  }

  const NodeBuffer = getNodeBuffer();
  const xml = buildXml();
  const compressed = zlib.gzipSync(NodeBuffer.from(xml, 'utf8'));
  writeAtomicBinary(target, compressed);
  return target;
}

/**
 * Resolves a deterministic cached `.prproj` path under `<cacheDir>/synthetic/`
 * and lazily writes a gzipped synthetic Premiere project atomically when absent.
 */
export function ensureSyntheticMediaPrprojFile(
  cacheDir: string,
  spec: SyntheticMediaPrprojSpec,
): string {
  const norm = normalizeSpec(spec);
  return ensureCachedPrprojFile(
    cacheDir,
    buildCacheFileName(norm),
    () => buildXmlFromNormalized(norm),
    ['<PremiereData'],
  );
}

interface NormalizedAdjustmentSequenceSpec {
  aegraphicMediaPath: string;
  clipName: string;
  width: number;
  height: number;
  frameRate: number;
  frameRateTicks: number;
  par: { num: number; den: number };
  inPointTicks: number;
  outPointTicks: number;
  durationTicks: number;
  sequenceName: string;
  aeMeta: AegraphicMetadataResult;
}

function normalizeAdjustmentSequenceSpec(
  spec: AdjustmentSequenceTemplateSpec,
): NormalizedAdjustmentSequenceSpec {
  const width = normalizeDimension(spec.width, DEFAULT_WIDTH);
  const height = normalizeDimension(spec.height, DEFAULT_HEIGHT);
  const frameRate = normalizeFrameRate(spec.frameRate);
  const aegraphicMediaPath =
    typeof spec.aegraphicMediaPath === 'string'
      ? stripIllegalXmlChars(spec.aegraphicMediaPath).trim()
      : '';
  const frameRateTicks =
    typeof spec.frameRateTicks === 'number' &&
    Number.isFinite(spec.frameRateTicks) &&
    spec.frameRateTicks > 0
      ? Math.max(1, Math.round(spec.frameRateTicks))
      : computeFrameRateTicks(frameRate, true);
  const par = normalizePar(spec.pixelAspectRatio);
  const cleanClip = stripIllegalXmlChars(typeof spec.clipName === 'string' ? spec.clipName : '').trim();
  const clipName = cleanClip.length > 0 ? cleanClip : `Albert Adjustment ${width}x${height}`;

  const aeMeta = readAegraphicMetadataSync(aegraphicMediaPath, frameRateTicks);
  const inPointTicks =
    typeof spec.inPointTicks === 'number' && Number.isFinite(spec.inPointTicks) && spec.inPointTicks >= 0
      ? Math.round(spec.inPointTicks)
      : 0;
  const rawOut =
    typeof spec.outPointTicks === 'number' && Number.isFinite(spec.outPointTicks)
      ? Math.round(spec.outPointTicks)
      : NaN;
  const rawDur =
    typeof spec.durationTicks === 'number' && Number.isFinite(spec.durationTicks) && spec.durationTicks > 0
      ? Math.max(1, Math.round(spec.durationTicks))
      : NaN;

  const durationTicks = Number.isFinite(rawDur)
    ? rawDur
    : Number.isFinite(rawOut) && rawOut > inPointTicks
      ? rawOut - inPointTicks
      : Math.max(1, aeMeta.durationTicks);
  const outPointTicks =
    Number.isFinite(rawOut) && rawOut > inPointTicks ? rawOut : inPointTicks + durationTicks;

  const explicitSeqName =
    typeof spec.sequenceName === 'string' ? stripIllegalXmlChars(spec.sequenceName).trim() : '';
  let sequenceName = explicitSeqName;
  if (!sequenceName) {
    const crypto = getNodeModule('crypto');
    const shortClip = clipName.replace(/\s+/g, ' ').slice(0, 32).trim() || 'Adjustment';
    const seqHash = crypto
      .createHash('sha256')
      .update(
        [
          aegraphicMediaPath,
          clipName,
          `${width}x${height}`,
          String(frameRateTicks),
          `${par.num}/${par.den}`,
          String(inPointTicks),
          String(outPointTicks),
          String(durationTicks),
        ].join('\0'),
      )
      .digest('hex')
      .slice(0, 8);
    sequenceName = `AlbertAdjSeq ${shortClip} ${seqHash}`;
  }

  return {
    aegraphicMediaPath,
    clipName,
    width,
    height,
    frameRate,
    frameRateTicks,
    par,
    inPointTicks,
    outPointTicks,
    durationTicks,
    sequenceName,
    aeMeta,
  };
}

function buildAdjustmentSequenceSeedBase(norm: NormalizedAdjustmentSequenceSpec): string {
  return [
    ADJSEQ_SCHEMA_TAG,
    norm.aegraphicMediaPath,
    norm.clipName,
    norm.sequenceName,
    `${norm.width}x${norm.height}`,
    String(norm.frameRateTicks),
    `${norm.par.num}/${norm.par.den}`,
    String(norm.inPointTicks),
    String(norm.outPointTicks),
    String(norm.durationTicks),
  ].join('\0');
}

/**
 * Computes the deterministic `<Sequence>` / `<ClipProjectItem>` `<Name>` used
 * by `buildAdjustmentSequencePrprojXml` and `ensureAdjustmentSequencePrprojFile`.
 */
export function computeAdjustmentSequenceName(spec: AdjustmentSequenceTemplateSpec): string {
  return normalizeAdjustmentSequenceSpec(spec).sequenceName;
}

/**
 * Computes the deterministic `<Sequence ObjectUID="..."/>` GUID emitted by
 * `buildAdjustmentSequencePrprojXml` for `Project.importSequences`.
 */
export function computeAdjustmentSequenceGuid(spec: AdjustmentSequenceTemplateSpec): string {
  const norm = normalizeAdjustmentSequenceSpec(spec);
  return deterministicUuid(`${buildAdjustmentSequenceSeedBase(norm)}:seq`);
}

function buildCompileSettingsXml(opts: {
  compileId: number;
  videoCompileId: number;
  audioCompileId: number;
  videoSettingsId: number;
  audioSettingsId: number;
  withCodecFourCC: boolean;
}): string[] {
  const compilerClass = opts.withCodecFourCC ? '1061109567' : '0';
  const compilerFourCC = opts.withCodecFourCC ? '1096173910' : '0';
  return [
    `  <CompileSettings ObjectID="${opts.compileId}" ClassID="${CLASS_IDS.CompileSettings}" Version="4">`,
    `    <VideoCompileSettings ObjectRef="${opts.videoCompileId}"/>`,
    `    <AudioCompileSettings ObjectRef="${opts.audioCompileId}"/>`,
    `    <CompilerClassIDFourCC>${compilerClass}</CompilerClassIDFourCC>`,
    `    <CompilerFourCC>${compilerFourCC}</CompilerFourCC>`,
    '    <ExportVideo>true</ExportVideo>',
    '    <ExportAudio>true</ExportAudio>',
    '    <AddToProjectWhenFinished>true</AddToProjectWhenFinished>',
    '    <BeepWhenFinished>false</BeepWhenFinished>',
    '    <ExportWorkAreaOnly>false</ExportWorkAreaOnly>',
    '    <EmbedProjectLink>false</EmbedProjectLink>',
    '  </CompileSettings>',
    `  <VideoCompileSettings ObjectID="${opts.videoCompileId}" ClassID="${CLASS_IDS.VideoCompileSettings}" Version="9">`,
    `    <VideoSettings ObjectRef="${opts.videoSettingsId}"/>`,
    '    <VideoFieldType>0</VideoFieldType>',
    '    <Compressor>1685288558</Compressor>',
    '    <VideoCompilerClassIDFourCC>1061109567</VideoCompilerClassIDFourCC>',
    '    <VideoFileTypeFourCC>1096173910</VideoFileTypeFourCC>',
    '    <Depth>24</Depth>',
    '    <RenderDepth>0</RenderDepth>',
    '    <Aspect43>false</Aspect43>',
    '    <Quality>100</Quality>',
    '    <UseDataRate>false</UseDataRate>',
    '    <DataRate>3500</DataRate>',
    '    <ForceRecompress>true</ForceRecompress>',
    '    <ForceRecompressValue>2</ForceRecompressValue>',
    '    <Deinterlace>false</Deinterlace>',
    '    <IgnoreVideoFilters>false</IgnoreVideoFilters>',
    '    <OptimizeStills>false</OptimizeStills>',
    '    <FramesAtMarkers>false</FramesAtMarkers>',
    '    <RealTimePreview>true</RealTimePreview>',
    '    <DoKeyframeEveryNFrames>false</DoKeyframeEveryNFrames>',
    '    <DoKeyframeEveryNFramesValue>0</DoKeyframeEveryNFramesValue>',
    '    <AddKeyframesAtMarkers>false</AddKeyframesAtMarkers>',
    '    <AddKeyframesAtEdits>false</AddKeyframesAtEdits>',
    '    <RelativeFrameSize>1</RelativeFrameSize>',
    '  </VideoCompileSettings>',
    `  <AudioCompileSettings ObjectID="${opts.audioCompileId}" ClassID="${CLASS_IDS.AudioCompileSettings}" Version="6">`,
    `    <AudioSettings ObjectRef="${opts.audioSettingsId}"/>`,
    '    <Interleave>1</Interleave>',
    '    <SampleType>3</SampleType>',
    '    <Compressor>1380013856</Compressor>',
    '  </AudioCompileSettings>',
    `  <VideoSettings ObjectID="${opts.videoSettingsId}" ClassID="${CLASS_IDS.VideoSettings}" Version="10"/>`,
    `  <AudioSettings ObjectID="${opts.audioSettingsId}" ClassID="${CLASS_IDS.AudioSettings}" Version="8"/>`,
  ];
}

/**
 * Builds a Premiere Pro 27 `<Project Version="46">` containing the `.aegraphic`
 * MasterClip (without `<IsAdjustmentLayer>true</IsAdjustmentLayer>`) and a single-clip
 * `<Sequence>` (`V1`) whose `<VideoClipTrackItem>` / `<SubClip>` / `<VideoClip>` has
 * `<AdjustmentLayer>true</AdjustmentLayer>` and `AE.ADBE Capsule`, ready to import and
 * clone via `SequenceEditor.createCloneTrackItemAction`.
 */
export function buildAdjustmentSequencePrprojXml(spec: AdjustmentSequenceTemplateSpec): string {
  const norm = normalizeAdjustmentSequenceSpec(spec);
  const escapedClipName = escapeXml(norm.clipName);
  const escapedSeqName = escapeXml(norm.sequenceName);
  const escapedAePath = escapeXml(norm.aegraphicMediaPath);
  const timeDisplay = NTSC_DROP_FPS_LIST.some((fps) => Math.abs(norm.frameRate - fps) < 0.02)
    ? 102
    : 101;

  const seedBase = buildAdjustmentSequenceSeedBase(norm);

  const projectUid = deterministicUuid(`${seedBase}:project`);
  const rootUid = deterministicUuid(`${seedBase}:root`);
  const seqClipItemUid = deterministicUuid(`${seedBase}:seqClipItem`);
  const aeClipItemUid = deterministicUuid(`${seedBase}:aeClipItem`);
  const seqUid = deterministicUuid(`${seedBase}:seq`);
  const seqMasterClipUid = deterministicUuid(`${seedBase}:seqMaster`);
  const aeMasterClipUid = deterministicUuid(`${seedBase}:aeMaster`);
  const aeMediaUid = deterministicUuid(`${seedBase}:aeMedia`);
  const aeFileKeyUid = deterministicUuid(`${seedBase}:aeFileKey`);
  const aeContentStateUid = deterministicUuid(`${seedBase}:aeContentState`);
  const aeMasterClipGuid = deterministicUuid(`${seedBase}:aeMasterClipGuid`);
  const seqTrackClipGuid = deterministicUuid(`${seedBase}:seqTrackClipGuid`);
  const seqMasterAudioClipGuid = deterministicUuid(`${seedBase}:seqMasterAudioGuid`);
  const seqMasterVideoClipGuid = deterministicUuid(`${seedBase}:seqMasterVideoGuid`);
  const videoTrackUid = deterministicUuid(`${seedBase}:videoTrack`);
  const audioTrackUid = deterministicUuid(`${seedBase}:audioTrack`);
  const audioTrackInnerId = deterministicUuid(`${seedBase}:audioTrackInner`);
  const audioMasterInnerId = deterministicUuid(`${seedBase}:audioMasterInner`);
  const audioGroupId = deterministicUuid(`${seedBase}:audioGroup`);

  let nextObjId = 2;
  const allocObj = () => {
    const id = nextObjId;
    nextObjId += 1;
    return id;
  };
  let nextNode = 1000001;
  const allocNode = () => {
    const id = nextNode;
    nextNode += 1;
    return id;
  };

  // Header settings objects
  const projectSettingsId = allocObj();
  const compileIds = [allocObj(), allocObj(), allocObj(), allocObj(), allocObj()];
  const scratchDiskId = allocObj();
  const ingestId = allocObj();
  const workspaceId = allocObj();
  const psVideoSettingsId = allocObj();
  const psAudioSettingsId = allocObj();
  const psVideoCompileId = allocObj();
  const psAudioCompileId = allocObj();
  const psCaptureId = allocObj();
  const psDefaultSeqId = allocObj();
  const psCompVideoSettingsId = allocObj();
  const psCompAudioSettingsId = allocObj();

  const compileBlocks: string[] = [];
  for (let i = 0; i < compileIds.length; i += 1) {
    compileBlocks.push(
      ...buildCompileSettingsXml({
        compileId: compileIds[i],
        videoCompileId: allocObj(),
        audioCompileId: allocObj(),
        videoSettingsId: allocObj(),
        audioSettingsId: allocObj(),
        withCodecFourCC: i === 4,
      }),
    );
  }

  // Sequence + track group objects
  const seqMasterLoggingId = allocObj();
  const seqMasterAudioChainId = allocObj();
  const seqMasterAudioClipId = allocObj();
  const seqMasterVideoClipId = allocObj();
  const seqAudioChannelGroupsId = allocObj();
  const seqAudioSourceId = allocObj();
  const seqSecContent0Id = allocObj();
  const seqSecContent1Id = allocObj();
  const seqVideoSourceId = allocObj();
  const seqChannelVecId = allocObj();
  const seqChannel0Id = allocObj();
  const seqChannel1Id = allocObj();

  const videoTrackGroupId = allocObj();
  const vtgChainId = allocObj();
  const audioTrackGroupId = allocObj();
  const audioMasterTrackId = allocObj();
  const audioMasterChainId = allocObj();
  const audioMasterPanId = allocObj();
  const audioMasterInletId = allocObj();
  const audioTrackChainId = allocObj();
  const audioTrackPanId = allocObj();
  const dataTrackGroupId = allocObj();

  const videoTrackItemId = allocObj();
  const subClipId = allocObj();
  const seqClipVideoClipId = allocObj();

  const aeMasterLoggingId = allocObj();
  const aeMasterVideoClipId = allocObj();
  const aeChannelGroupsId = allocObj();
  const aeMediaSourceId = allocObj();
  const aeVideoStreamId = allocObj();

  const capParams = norm.aeMeta.capParams;
  const aeDurationTicks = norm.aeMeta.durationTicks;
  const aeFrameRateTicks = norm.aeMeta.frameRateTicks;
  const hasCapsule = capParams !== null;

  const trackItemChainBuilt = buildCapsuleVideoComponentChainXml({
    startObjectId: nextObjId,
    capParams,
    width: norm.width,
    height: norm.height,
    includeMotionAndOpacity: true,
    capsuleComponentId: 3,
  });
  nextObjId = trackItemChainBuilt.nextObjectId;

  let blueprintBuilt: { chainObjectId: number; nextObjectId: number; lines: string[] } | null = null;
  if (hasCapsule) {
    blueprintBuilt = buildCapsuleVideoComponentChainXml({
      startObjectId: nextObjId,
      capParams,
      width: norm.width,
      height: norm.height,
      includeMotionAndOpacity: false,
      capsuleComponentId: 1,
    });
    nextObjId = blueprintBuilt.nextObjectId;
  }

  const rootNodeId = allocNode();
  const seqNodeId = allocNode();
  const seqItemNodeId = allocNode();
  const aeItemNodeId = allocNode();
  const vTrackNodeId = allocNode();
  const trackItemNodeId = allocNode();
  const aTrackNodeId = allocNode();
  const aMasterTrackNodeId = allocNode();
  const projectNextNodeId = allocNode();

  return [
    '<?xml version="1.0" encoding="UTF-8" ?>',
    '<PremiereData Version="3">',
    '  <Project ObjectRef="1"/>',
    `  <Project ObjectID="1" ClassID="${CLASS_IDS.Project}" Version="46">`,
    '    <Node Version="1">',
    '      <Properties Version="1">',
    '        <MZ.NextSequenceIndex>2</MZ.NextSequenceIndex>',
    `        <MZ.PrefixKey.OpenSequenceGuidList.1>${seqUid}</MZ.PrefixKey.OpenSequenceGuidList.1>`,
    '        <MZ.Project.ApplicationID>Pro</MZ.Project.ApplicationID>',
    `        <MZ.Project.GUID>${projectUid}</MZ.Project.GUID>`,
    '      </Properties>',
    '    </Node>',
    `    <RootProjectItem ObjectURef="${rootUid}"/>`,
    `    <ProjectSettings ObjectRef="${projectSettingsId}"/>`,
    `    <MovieCompileSettings ObjectRef="${compileIds[0]}"/>`,
    `    <StillCompileSettings ObjectRef="${compileIds[1]}"/>`,
    `    <AudioCompileSettings ObjectRef="${compileIds[2]}"/>`,
    `    <CustomCompileSettings ObjectRef="${compileIds[3]}"/>`,
    `    <VideoPreviewCompileSettings ObjectRef="${compileIds[4]}"/>`,
    `    <ScratchDiskSettings ObjectRef="${scratchDiskId}"/>`,
    `    <IngestSettings ObjectRef="${ingestId}"/>`,
    `    <ProjectWorkspace ObjectRef="${workspaceId}"/>`,
    '    <NextSequenceID>2</NextSequenceID>',
    `    <NextID>${projectNextNodeId}</NextID>`,
    '  </Project>',
    `  <ProjectSettings ObjectID="${projectSettingsId}" ClassID="${CLASS_IDS.ProjectSettings}" Version="21">`,
    `    <VideoSettings ObjectRef="${psVideoSettingsId}"/>`,
    `    <AudioSettings ObjectRef="${psAudioSettingsId}"/>`,
    `    <VideoCompileSettings ObjectRef="${psVideoCompileId}"/>`,
    `    <AudioCompileSettings ObjectRef="${psAudioCompileId}"/>`,
    `    <CaptureSettings ObjectRef="${psCaptureId}"/>`,
    `    <DefaultSequenceSettings ObjectRef="${psDefaultSeqId}"/>`,
    '    <ColorManagementSettings>{"enableLogColorManagement":2,"graphicsWhiteLuminance":203,"lutInterpolationMethod":1}</ColorManagementSettings>',
    '    <AudioTimeDisplay>200</AudioTimeDisplay>',
    `    <VideoTimeDisplay>${timeDisplay}</VideoTimeDisplay>`,
    '    <ColorAwareEffectsEnabled>0</ColorAwareEffectsEnabled>',
    `    <VideoTimeDisplayInitial>${timeDisplay}</VideoTimeDisplayInitial>`,
    '    <ActionSafeWidth>10</ActionSafeWidth>',
    '    <ActionSafeHeight>10</ActionSafeHeight>',
    '    <TitleSafeWidth>20</TitleSafeWidth>',
    '    <TitleSafeHeight>20</TitleSafeHeight>',
    '    <ShouldScaleMedia>false</ShouldScaleMedia>',
    '    <EditingModeID>00000000-0000-0000-0000-000000000000</EditingModeID>',
    '    <PreviewFileFormatID>00000000-0000-0000-0000-000000000000</PreviewFileFormatID>',
    '    <UsePreviewCache>false</UsePreviewCache>',
    '  </ProjectSettings>',
    `  <VideoSettings ObjectID="${psVideoSettingsId}" ClassID="${CLASS_IDS.VideoSettings}" Version="10"/>`,
    `  <AudioSettings ObjectID="${psAudioSettingsId}" ClassID="${CLASS_IDS.AudioSettings}" Version="8"/>`,
    `  <VideoCompileSettings ObjectID="${psVideoCompileId}" ClassID="${CLASS_IDS.VideoCompileSettings}" Version="9">`,
    `    <VideoSettings ObjectRef="${psCompVideoSettingsId}"/>`,
    '    <VideoFieldType>0</VideoFieldType>',
    '    <Compressor>1685288558</Compressor>',
    '    <VideoCompilerClassIDFourCC>1061109567</VideoCompilerClassIDFourCC>',
    '    <VideoFileTypeFourCC>1096173910</VideoFileTypeFourCC>',
    '    <Depth>24</Depth>',
    '    <RenderDepth>0</RenderDepth>',
    '    <Aspect43>false</Aspect43>',
    '    <Quality>100</Quality>',
    '    <UseDataRate>false</UseDataRate>',
    '    <DataRate>3500</DataRate>',
    '    <ForceRecompress>true</ForceRecompress>',
    '    <ForceRecompressValue>2</ForceRecompressValue>',
    '    <Deinterlace>false</Deinterlace>',
    '    <IgnoreVideoFilters>false</IgnoreVideoFilters>',
    '    <OptimizeStills>false</OptimizeStills>',
    '    <FramesAtMarkers>false</FramesAtMarkers>',
    '    <RealTimePreview>true</RealTimePreview>',
    '    <DoKeyframeEveryNFrames>false</DoKeyframeEveryNFrames>',
    '    <DoKeyframeEveryNFramesValue>0</DoKeyframeEveryNFramesValue>',
    '    <AddKeyframesAtMarkers>false</AddKeyframesAtMarkers>',
    '    <AddKeyframesAtEdits>false</AddKeyframesAtEdits>',
    '    <RelativeFrameSize>1</RelativeFrameSize>',
    '  </VideoCompileSettings>',
    `  <AudioCompileSettings ObjectID="${psAudioCompileId}" ClassID="${CLASS_IDS.AudioCompileSettings}" Version="6">`,
    `    <AudioSettings ObjectRef="${psCompAudioSettingsId}"/>`,
    '    <Interleave>1</Interleave>',
    '    <SampleType>3</SampleType>',
    '    <Compressor>1380013856</Compressor>',
    '  </AudioCompileSettings>',
    `  <VideoSettings ObjectID="${psCompVideoSettingsId}" ClassID="${CLASS_IDS.VideoSettings}" Version="10"/>`,
    `  <AudioSettings ObjectID="${psCompAudioSettingsId}" ClassID="${CLASS_IDS.AudioSettings}" Version="8"/>`,
    `  <DummyCaptureSettings ObjectID="${psCaptureId}" ClassID="${CLASS_IDS.DummyCaptureSettings}" Version="1"/>`,
    `  <DefaultSequenceSettings ObjectID="${psDefaultSeqId}" ClassID="${CLASS_IDS.DefaultSequenceSettings}" Version="2">`,
    '    <TotalVideoTracks>1</TotalVideoTracks>',
    '    <DefaultAudioStandardMonoTracks>0</DefaultAudioStandardMonoTracks>',
    '    <DefaultAudioStandardStereoTracks>1</DefaultAudioStandardStereoTracks>',
    '    <DefaultAudioStandard51Tracks>0</DefaultAudioStandard51Tracks>',
    '    <DefaultAudioSubmixMonoTracks>0</DefaultAudioSubmixMonoTracks>',
    '    <DefaultAudioSubmixStereoTracks>0</DefaultAudioSubmixStereoTracks>',
    '    <DefaultAudioSubmix51Tracks>0</DefaultAudioSubmix51Tracks>',
    '  </DefaultSequenceSettings>',
    ...compileBlocks,
    `  <ScratchDiskSettings ObjectID="${scratchDiskId}" ClassID="${CLASS_IDS.ScratchDiskSettings}" Version="4">`,
    '    <AudioPreviewLocation0>SameAsProject</AudioPreviewLocation0>',
    '    <VideoPreviewLocation0>SameAsProject</VideoPreviewLocation0>',
    '    <TransferMediaLocation0>SameAsProject</TransferMediaLocation0>',
    '    <CCLibrariesLocation0>SameAsProject</CCLibrariesLocation0>',
    '    <CapturedVideoLocation0>SameAsProject</CapturedVideoLocation0>',
    '    <DVDEncodingLocation0>SameAsProject</DVDEncodingLocation0>',
    '    <CapsuleMediaLocation0>SameAsProject</CapsuleMediaLocation0>',
    '    <AutoSaveLocation0>SameAsProject</AutoSaveLocation0>',
    '  </ScratchDiskSettings>',
    `  <IngestSettings ObjectID="${ingestId}" ClassID="${CLASS_IDS.IngestSettings}" Version="2">`,
    '    <Action>copy</Action>',
    '    <Enabled>false</Enabled>',
    '  </IngestSettings>',
    `  <WorkspaceSettings ObjectID="${workspaceId}" ClassID="${CLASS_IDS.WorkspaceSettings}" Version="1"/>`,
    `  <RootProjectItem ObjectUID="${rootUid}" ClassID="${CLASS_IDS.RootProjectItem}" Version="1">`,
    '    <ProjectItem Version="1">',
    '      <Node Version="1">',
    `        <ID>${rootNodeId}</ID>`,
    '      </Node>',
    '      <Name>Root Bin</Name>',
    '    </ProjectItem>',
    '    <ProjectItemContainer Version="1">',
    '      <Items Version="1">',
    `        <Item Index="0" ObjectURef="${seqClipItemUid}"/>`,
    `        <Item Index="1" ObjectURef="${aeClipItemUid}"/>`,
    '      </Items>',
    '    </ProjectItemContainer>',
    '  </RootProjectItem>',
    `  <ClipProjectItem ObjectUID="${seqClipItemUid}" ClassID="${CLASS_IDS.ClipProjectItem}" Version="1">`,
    '    <ProjectItem Version="1">',
    '      <Node Version="1">',
    `        <ID>${seqItemNodeId}</ID>`,
    '      </Node>',
    `      <Name>${escapedSeqName}</Name>`,
    '    </ProjectItem>',
    `    <MasterClip ObjectURef="${seqMasterClipUid}"/>`,
    '  </ClipProjectItem>',
    `  <ClipProjectItem ObjectUID="${aeClipItemUid}" ClassID="${CLASS_IDS.ClipProjectItem}" Version="1">`,
    '    <ProjectItem Version="1">',
    '      <Node Version="1">',
    `        <ID>${aeItemNodeId}</ID>`,
    '      </Node>',
    `      <Name>${escapedClipName}</Name>`,
    '    </ProjectItem>',
    `    <MasterClip ObjectURef="${aeMasterClipUid}"/>`,
    '  </ClipProjectItem>',
    `  <MasterClip ObjectUID="${seqMasterClipUid}" ClassID="${CLASS_IDS.MasterClip}" Version="12">`,
    `    <LoggingInfo ObjectRef="${seqMasterLoggingId}"/>`,
    '    <AudioComponentChains Version="1">',
    `      <AudioComponentChain Index="0" ObjectRef="${seqMasterAudioChainId}"/>`,
    '    </AudioComponentChains>',
    '    <Clips Version="1">',
    `      <Clip Index="0" ObjectRef="${seqMasterAudioClipId}"/>`,
    `      <Clip Index="1" ObjectRef="${seqMasterVideoClipId}"/>`,
    '    </Clips>',
    `    <AudioClipChannelGroups ObjectRef="${seqAudioChannelGroupsId}"/>`,
    `    <Name>${escapedSeqName}</Name>`,
    '    <MasterClipChangeVersion>1</MasterClipChangeVersion>',
    '  </MasterClip>',
    `  <ClipLoggingInfo ObjectID="${seqMasterLoggingId}" ClassID="${CLASS_IDS.ClipLoggingInfo}" Version="10"/>`,
    `  <AudioComponentChain ObjectID="${seqMasterAudioChainId}" ClassID="${CLASS_IDS.AudioComponentChain}" Version="4">`,
    '    <DefaultVol>true</DefaultVol>',
    '    <DefaultVolumeComponentID>1</DefaultVolumeComponentID>',
    '    <DefaultChannelVolumeComponentID>2</DefaultChannelVolumeComponentID>',
    '    <ComponentChain Version="3"/>',
    `    <AudioChannelLayout>${AUDIO_CHANNEL_LAYOUT_STEREO}</AudioChannelLayout>`,
    '    <ChannelType>1</ChannelType>',
    '  </AudioComponentChain>',
    `  <AudioClip ObjectID="${seqMasterAudioClipId}" ClassID="${CLASS_IDS.AudioClip}" Version="8">`,
    '    <Clip Version="19">',
    `      <Source ObjectRef="${seqAudioSourceId}"/>`,
    `      <ClipID>${seqMasterAudioClipGuid}</ClipID>`,
    '      <InUse>false</InUse>',
    '    </Clip>',
    '    <SecondaryContents Version="1">',
    `      <SecondaryContentItem Index="0" ObjectRef="${seqSecContent0Id}"/>`,
    `      <SecondaryContentItem Index="1" ObjectRef="${seqSecContent1Id}"/>`,
    '    </SecondaryContents>',
    `    <AudioChannelLayout>${AUDIO_CHANNEL_LAYOUT_STEREO}</AudioChannelLayout>`,
    '  </AudioClip>',
    `  <VideoClip ObjectID="${seqMasterVideoClipId}" ClassID="${CLASS_IDS.VideoClip}" Version="11">`,
    '    <Clip Version="19">',
    `      <Source ObjectRef="${seqVideoSourceId}"/>`,
    `      <ClipID>${seqMasterVideoClipGuid}</ClipID>`,
    '      <InUse>false</InUse>',
    '    </Clip>',
    '  </VideoClip>',
    `  <ClipChannelGroupVectorSerializer ObjectID="${seqAudioChannelGroupsId}" ClassID="${CLASS_IDS.ClipChannelGroupVectorSerializer}" Version="1">`,
    '    <ClipChannelVectors Version="1">',
    `      <ClipChannelVectorItem Index="0" ObjectRef="${seqChannelVecId}"/>`,
    '    </ClipChannelVectors>',
    '  </ClipChannelGroupVectorSerializer>',
    `  <AudioSequenceSource ObjectID="${seqAudioSourceId}" ClassID="${CLASS_IDS.AudioSequenceSource}" Version="7">`,
    '    <SequenceSource Version="4">',
    '      <Content Version="10"/>',
    `      <Sequence ObjectURef="${seqUid}"/>`,
    '    </SequenceSource>',
    `    <OriginalDuration>${norm.durationTicks}</OriginalDuration>`,
    '  </AudioSequenceSource>',
    `  <SecondaryContent ObjectID="${seqSecContent0Id}" ClassID="${CLASS_IDS.SecondaryContent}" Version="1">`,
    `    <Content ObjectRef="${seqAudioSourceId}"/>`,
    '    <ChannelIndex>0</ChannelIndex>',
    '  </SecondaryContent>',
    `  <SecondaryContent ObjectID="${seqSecContent1Id}" ClassID="${CLASS_IDS.SecondaryContent}" Version="1">`,
    `    <Content ObjectRef="${seqAudioSourceId}"/>`,
    '    <ChannelIndex>1</ChannelIndex>',
    '  </SecondaryContent>',
    `  <VideoSequenceSource ObjectID="${seqVideoSourceId}" ClassID="${CLASS_IDS.VideoSequenceSource}" Version="3">`,
    '    <SequenceSource Version="4">',
    '      <Content Version="10"/>',
    `      <Sequence ObjectURef="${seqUid}"/>`,
    '    </SequenceSource>',
    `    <OriginalDuration>${norm.durationTicks}</OriginalDuration>`,
    '  </VideoSequenceSource>',
    `  <ClipChannelVectorSerializer ObjectID="${seqChannelVecId}" ClassID="${CLASS_IDS.ClipChannelVectorSerializer}" Version="1">`,
    '    <ClipChannels Version="1">',
    `      <ClipChannelItem Index="0" ObjectRef="${seqChannel0Id}"/>`,
    `      <ClipChannelItem Index="1" ObjectRef="${seqChannel1Id}"/>`,
    '    </ClipChannels>',
    '    <ChannelType>1</ChannelType>',
    '  </ClipChannelVectorSerializer>',
    `  <ClipChannelSerializer ObjectID="${seqChannel0Id}" ClassID="${CLASS_IDS.ClipChannelSerializer}" Version="1">`,
    '    <SourceClipIndex>0</SourceClipIndex>',
    '    <mSourceChannelIndex>0</mSourceChannelIndex>',
    '  </ClipChannelSerializer>',
    `  <ClipChannelSerializer ObjectID="${seqChannel1Id}" ClassID="${CLASS_IDS.ClipChannelSerializer}" Version="1">`,
    '    <SourceClipIndex>0</SourceClipIndex>',
    '    <mSourceChannelIndex>1</mSourceChannelIndex>',
    '  </ClipChannelSerializer>',
    `  <Sequence ObjectUID="${seqUid}" ClassID="${CLASS_IDS.Sequence}" Version="12">`,
    '    <Node Version="1">',
    '      <Properties Version="1">',
    '        <MZ.EditLine>0</MZ.EditLine>',
    '        <MZ.Sequence.AudioTimeDisplayFormat>200</MZ.Sequence.AudioTimeDisplayFormat>',
    `        <MZ.Sequence.VideoTimeDisplayFormat>${timeDisplay}</MZ.Sequence.VideoTimeDisplayFormat>`,
    '        <MZ.WorkInPoint>0</MZ.WorkInPoint>',
    `        <MZ.WorkOutPoint>${norm.durationTicks}</MZ.WorkOutPoint>`,
    `        <MZ.Sequence.PreviewFrameSizeWidth>${norm.width}</MZ.Sequence.PreviewFrameSizeWidth>`,
    `        <MZ.Sequence.PreviewFrameSizeHeight>${norm.height}</MZ.Sequence.PreviewFrameSizeHeight>`,
    '      </Properties>',
    `      <ID>${seqNodeId}</ID>`,
    '    </Node>',
    '    <PersistentGroupContainer Version="1">',
    '      <LinkContainer Version="1"/>',
    '    </PersistentGroupContainer>',
    '    <TrackGroups Version="1">',
    '      <TrackGroup Version="1" Index="0">',
    `        <First>${VIDEO_MEDIA_TYPE_UID}</First>`,
    `        <Second ObjectRef="${videoTrackGroupId}"/>`,
    '      </TrackGroup>',
    '      <TrackGroup Version="1" Index="1">',
    `        <First>${AUDIO_MEDIA_TYPE_UID}</First>`,
    `        <Second ObjectRef="${audioTrackGroupId}"/>`,
    '      </TrackGroup>',
    '      <TrackGroup Version="1" Index="2">',
    `        <First>${DATA_MEDIA_TYPE_UID}</First>`,
    `        <Second ObjectRef="${dataTrackGroupId}"/>`,
    '      </TrackGroup>',
    '    </TrackGroups>',
    `    <Name>${escapedSeqName}</Name>`,
    `    <PreviewFormatIdentifier>${DEFAULT_SEQUENCE_PREVIEW_FORMAT_ID}</PreviewFormatIdentifier>`,
    '  </Sequence>',
    `  <VideoTrackGroup ObjectID="${videoTrackGroupId}" ClassID="${CLASS_IDS.VideoTrackGroup}" Version="13">`,
    '    <TrackGroup Version="1">',
    '      <Tracks Version="1">',
    `        <Track Index="0" ObjectURef="${videoTrackUid}"/>`,
    '      </Tracks>',
    `      <FrameRate>${norm.frameRateTicks}</FrameRate>`,
    '      <NextTrackID>2</NextTrackID>',
    '    </TrackGroup>',
    `    <FrameRect>0,0,${norm.width},${norm.height}</FrameRect>`,
    `    <PixelAspectRatio>${norm.par.num},${norm.par.den}</PixelAspectRatio>`,
    '    <FieldType>0</FieldType>',
    '    <ComponentOwner Version="1">',
    `      <Components ObjectRef="${vtgChainId}"/>`,
    '    </ComponentOwner>',
    '  </VideoTrackGroup>',
    `  <VideoComponentChain ObjectID="${vtgChainId}" ClassID="${CLASS_IDS.VideoComponentChain}" Version="3">`,
    '    <ComponentChain Version="3"/>',
    '  </VideoComponentChain>',
    `  <AudioTrackGroup ObjectID="${audioTrackGroupId}" ClassID="${CLASS_IDS.AudioTrackGroup}" Version="6">`,
    '    <TrackGroup Version="1">',
    '      <Tracks Version="1">',
    `        <Track Index="0" ObjectURef="${audioTrackUid}"/>`,
    '      </Tracks>',
    `      <FrameRate>${DEFAULT_AUDIO_FRAME_RATE_TICKS}</FrameRate>`,
    '      <NextTrackID>2</NextTrackID>',
    '    </TrackGroup>',
    `    <MasterTrack ObjectRef="${audioMasterTrackId}"/>`,
    `    <ID>${audioGroupId}</ID>`,
    '    <AutomationSafeFlags>0</AutomationSafeFlags>',
    '    <NumAdaptiveChannels>2</NumAdaptiveChannels>',
    '  </AudioTrackGroup>',
    `  <AudioClipTrack ObjectUID="${audioTrackUid}" ClassID="${CLASS_IDS.AudioClipTrack}" Version="7">`,
    '    <ClipTrack Version="2">',
    '      <Track Version="4">',
    '        <Node Version="1">',
    `          <ID>${aTrackNodeId}</ID>`,
    '        </Node>',
    '        <ID>2</ID>',
    `        <MediaType>${AUDIO_MEDIA_TYPE_UID}</MediaType>`,
    '        <Index>0</Index>',
    '      </Track>',
    '      <ClipItems Version="3">',
    `        <MediaType>${AUDIO_MEDIA_TYPE_UID}</MediaType>`,
    '        <Index>0</Index>',
    '      </ClipItems>',
    '      <TransitionItems Version="3">',
    `        <MediaType>${AUDIO_MEDIA_TYPE_UID}</MediaType>`,
    '        <Index>0</Index>',
    '      </TransitionItems>',
    '    </ClipTrack>',
    '    <AudioTrack Version="12">',
    '      <ComponentOwner Version="1">',
    `        <Components ObjectRef="${audioTrackChainId}"/>`,
    '      </ComponentOwner>',
    `      <Panner ObjectRef="${audioTrackPanId}"/>`,
    `      <ID>${audioTrackInnerId}</ID>`,
    '      <NextPannerID>4294967279</NextPannerID>',
    '    </AudioTrack>',
    '  </AudioClipTrack>',
    `  <AudioComponentChain ObjectID="${audioTrackChainId}" ClassID="${CLASS_IDS.AudioComponentChain}" Version="4">`,
    '    <ComponentChain Version="3"/>',
    `    <AudioChannelLayout>${AUDIO_CHANNEL_LAYOUT_STEREO}</AudioChannelLayout>`,
    '    <ChannelType>1</ChannelType>',
    '  </AudioComponentChain>',
    `  <StereoToStereoPanProcessor ObjectID="${audioTrackPanId}" ClassID="${CLASS_IDS.StereoToStereoPanProcessor}" Version="1">`,
    '    <PanProcessor Version="3">',
    '      <AudioComponent Version="3">',
    '        <Component Version="7">',
    '          <ID>4294967280</ID>',
    '        </Component>',
    `        <FrameRate>${DEFAULT_AUDIO_FRAME_RATE_TICKS}</FrameRate>`,
    `        <AudioChannelLayout>${AUDIO_CHANNEL_LAYOUT_STEREO}</AudioChannelLayout>`,
    '        <ChannelType>1</ChannelType>',
    '        <AudioComponentType>0</AudioComponentType>',
    '      </AudioComponent>',
    '    </PanProcessor>',
    '  </StereoToStereoPanProcessor>',
    `  <AudioMixTrack ObjectID="${audioMasterTrackId}" ClassID="${CLASS_IDS.AudioMixTrack}" Version="4">`,
    '    <AudioTrack Version="12">',
    '      <ComponentOwner Version="1">',
    `        <Components ObjectRef="${audioMasterChainId}"/>`,
    '      </ComponentOwner>',
    `      <Panner ObjectRef="${audioMasterPanId}"/>`,
    `      <ID>${audioMasterInnerId}</ID>`,
    '      <SubType>3</SubType>',
    '      <Assign>0</Assign>',
    '      <NextPannerID>4294967279</NextPannerID>',
    '    </AudioTrack>',
    '    <Track Version="4">',
    '      <Node Version="1">',
    `        <ID>${aMasterTrackNodeId}</ID>`,
    '      </Node>',
    '      <ID>1</ID>',
    `      <MediaType>${AUDIO_MEDIA_TYPE_UID}</MediaType>`,
    '      <Index>0</Index>',
    '    </Track>',
    `    <Inlet ObjectRef="${audioMasterInletId}"/>`,
    '  </AudioMixTrack>',
    `  <AudioComponentChain ObjectID="${audioMasterChainId}" ClassID="${CLASS_IDS.AudioComponentChain}" Version="4">`,
    '    <ComponentChain Version="3"/>',
    `    <AudioChannelLayout>${AUDIO_CHANNEL_LAYOUT_STEREO}</AudioChannelLayout>`,
    '    <ChannelType>1</ChannelType>',
    '  </AudioComponentChain>',
    `  <DefaultPanProcessor ObjectID="${audioMasterPanId}" ClassID="${CLASS_IDS.DefaultPanProcessor}" Version="2">`,
    '    <PanProcessor Version="3">',
    '      <AudioComponent Version="3">',
    '        <Component Version="7">',
    '          <ID>4294967280</ID>',
    '        </Component>',
    `        <FrameRate>${DEFAULT_AUDIO_FRAME_RATE_TICKS}</FrameRate>`,
    `        <AudioChannelLayout>${AUDIO_CHANNEL_LAYOUT_STEREO}</AudioChannelLayout>`,
    '        <ChannelType>1</ChannelType>',
    '        <AudioComponentType>0</AudioComponentType>',
    '      </AudioComponent>',
    '    </PanProcessor>',
    '    <DefaultPannerInputChannelType>1</DefaultPannerInputChannelType>',
    '    <DefaultPannerOutputChannelType>1</DefaultPannerOutputChannelType>',
    '  </DefaultPanProcessor>',
    `  <AudioTrackInlet ObjectID="${audioMasterInletId}" ClassID="${CLASS_IDS.AudioTrackInlet}" Version="4">`,
    '    <Sources Version="1">',
    `      <Source Index="0" ObjectURef="${audioTrackUid}"/>`,
    '    </Sources>',
    `    <AudioChannelLayout>${AUDIO_CHANNEL_LAYOUT_STEREO}</AudioChannelLayout>`,
    '  </AudioTrackInlet>',
    `  <DataTrackGroup ObjectID="${dataTrackGroupId}" ClassID="${CLASS_IDS.DataTrackGroup}" Version="1">`,
    '    <TrackGroup Version="1">',
    `      <FrameRate>${norm.frameRateTicks}</FrameRate>`,
    '      <NextTrackID>1</NextTrackID>',
    '    </TrackGroup>',
    '  </DataTrackGroup>',
    `  <VideoClipTrack ObjectUID="${videoTrackUid}" ClassID="${CLASS_IDS.VideoClipTrack}" Version="1">`,
    '    <ClipTrack Version="2">',
    '      <Track Version="4">',
    '        <Node Version="1">',
    `          <ID>${vTrackNodeId}</ID>`,
    '        </Node>',
    '        <ID>1</ID>',
    `        <MediaType>${VIDEO_MEDIA_TYPE_UID}</MediaType>`,
    '        <Index>0</Index>',
    '      </Track>',
    '      <ClipItems Version="3">',
    '        <TrackItems Version="1">',
    `          <TrackItem Index="0" ObjectRef="${videoTrackItemId}"/>`,
    '        </TrackItems>',
    `        <MediaType>${VIDEO_MEDIA_TYPE_UID}</MediaType>`,
    '        <Index>0</Index>',
    '      </ClipItems>',
    '      <TransitionItems Version="3">',
    `        <MediaType>${VIDEO_MEDIA_TYPE_UID}</MediaType>`,
    '        <Index>0</Index>',
    '      </TransitionItems>',
    '    </ClipTrack>',
    '  </VideoClipTrack>',
    `  <VideoClipTrackItem ObjectID="${videoTrackItemId}" ClassID="${CLASS_IDS.VideoClipTrackItem}" Version="8">`,
    '    <ClipTrackItem Version="8">',
    '      <ComponentOwner Version="1">',
    `        <Components ObjectRef="${trackItemChainBuilt.chainObjectId}"/>`,
    '      </ComponentOwner>',
    '      <TrackItem Version="4">',
    '        <Node Version="1">',
    `          <ID>${trackItemNodeId}</ID>`,
    '        </Node>',
    '        <Start>0</Start>',
    `        <End>${norm.durationTicks}</End>`,
    '      </TrackItem>',
    `      <SubClip ObjectRef="${subClipId}"/>`,
    '    </ClipTrackItem>',
    `    <PixelAspectRatio>${norm.par.num},${norm.par.den}</PixelAspectRatio>`,
    '    <ToneMapSettings>{"peak":-1,"version":3}</ToneMapSettings>',
    `    <FrameRect>0,0,${norm.width},${norm.height}</FrameRect>`,
    '  </VideoClipTrackItem>',
    `  <SubClip ObjectID="${subClipId}" ClassID="${CLASS_IDS.SubClip}" Version="6">`,
    `    <Clip ObjectRef="${seqClipVideoClipId}"/>`,
    `    <MasterClip ObjectURef="${aeMasterClipUid}"/>`,
    `    <Name>${escapedClipName}</Name>`,
    '    <OrigChGrp>0</OrigChGrp>',
    '  </SubClip>',
    `  <VideoClip ObjectID="${seqClipVideoClipId}" ClassID="${CLASS_IDS.VideoClip}" Version="11">`,
    '    <Clip Version="19">',
    `      <Source ObjectRef="${aeMediaSourceId}"/>`,
    `      <InPoint>${norm.inPointTicks}</InPoint>`,
    `      <OutPoint>${norm.outPointTicks}</OutPoint>`,
    `      <ClipID>${seqTrackClipGuid}</ClipID>`,
    '      <InUse>true</InUse>',
    '    </Clip>',
    '    <AdjustmentLayer>true</AdjustmentLayer>',
    '  </VideoClip>',
    ...trackItemChainBuilt.lines,
    `  <MasterClip ObjectUID="${aeMasterClipUid}" ClassID="${CLASS_IDS.MasterClip}" Version="12">`,
    `    <LoggingInfo ObjectRef="${aeMasterLoggingId}"/>`,
    ...(blueprintBuilt
      ? [`    <BlueprintVideoComponentChain ObjectRef="${blueprintBuilt.chainObjectId}"/>`]
      : []),
    '    <Clips Version="1">',
    `      <Clip Index="0" ObjectRef="${aeMasterVideoClipId}"/>`,
    '    </Clips>',
    `    <AudioClipChannelGroups ObjectRef="${aeChannelGroupsId}"/>`,
    `    <Name>${escapedClipName}</Name>`,
    '    <MasterClipChangeVersion>1</MasterClipChangeVersion>',
    '  </MasterClip>',
    ...(blueprintBuilt ? blueprintBuilt.lines : []),
    `  <VideoClip ObjectID="${aeMasterVideoClipId}" ClassID="${CLASS_IDS.VideoClip}" Version="11">`,
    '    <Clip Version="19">',
    `      <Source ObjectRef="${aeMediaSourceId}"/>`,
    `      <ClipID>${aeMasterClipGuid}</ClipID>`,
    '      <InUse>true</InUse>',
    '    </Clip>',
    '  </VideoClip>',
    `  <ClipLoggingInfo ObjectID="${aeMasterLoggingId}" ClassID="${CLASS_IDS.ClipLoggingInfo}" Version="10">`,
    '    <CaptureMode>2</CaptureMode>',
    `    <ClipName>${escapedClipName}</ClipName>`,
    `    <TimecodeFormat>${timeDisplay}</TimecodeFormat>`,
    '    <MediaInPoint>0</MediaInPoint>',
    `    <MediaOutPoint>${aeDurationTicks}</MediaOutPoint>`,
    `    <MediaFrameRate>${aeFrameRateTicks}</MediaFrameRate>`,
    '  </ClipLoggingInfo>',
    `  <ClipChannelGroupVectorSerializer ObjectID="${aeChannelGroupsId}" ClassID="${CLASS_IDS.ClipChannelGroupVectorSerializer}" Version="1"/>`,
    ...buildAegraphicMediaAndStreamLines({
      mediaSourceId: aeMediaSourceId,
      videoStreamId: aeVideoStreamId,
      mediaUid: aeMediaUid,
      fileKeyUid: aeFileKeyUid,
      contentStateUid: aeContentStateUid,
      importerPrefixUuid: norm.aeMeta.importerPrefixUuid,
      escapedMediaPath: escapedAePath,
      escapedTitle: escapedClipName,
      width: norm.width,
      height: norm.height,
      aeDurationTicks,
      aeFrameRateTicks,
      v46: true,
    }),
    '</PremiereData>',
  ].join('\n');
}

function buildAdjustmentSequenceCacheFileName(norm: NormalizedAdjustmentSequenceSpec): string {
  const crypto = getNodeModule('crypto');
  const fpsSlug = formatFpsSlug(norm.frameRate);
  const statSig = readFileStatSignature(norm.aegraphicMediaPath);
  const hash = crypto
    .createHash('sha256')
    .update(
      [
        ADJSEQ_SCHEMA_TAG,
        `${norm.aegraphicMediaPath}${statSig}`,
        norm.clipName,
        norm.sequenceName,
        `${norm.width}x${norm.height}`,
        String(norm.frameRateTicks),
        `${norm.par.num}/${norm.par.den}`,
        String(norm.inPointTicks),
        String(norm.outPointTicks),
        String(norm.durationTicks),
      ].join('\0'),
    )
    .digest('hex')
    .slice(0, 14);
  return `adjseq-${norm.width}x${norm.height}-${fpsSlug}-${hash}.prproj`;
}

/**
 * Ensures a cached, gzipped 1-clip `.prproj` sequence template exists under
 * `<cacheDir>/synthetic/adjseq-*.prproj` and returns its absolute file path.
 */
export function ensureAdjustmentSequencePrprojFile(
  cacheDir: string,
  spec: AdjustmentSequenceTemplateSpec,
): string {
  const norm = normalizeAdjustmentSequenceSpec(spec);
  return ensureCachedPrprojFile(
    cacheDir,
    buildAdjustmentSequenceCacheFileName(norm),
    () => buildAdjustmentSequencePrprojXml(spec),
    ['<PremiereData', '<Sequence'],
  );
}

export interface ResolveDefaultTextMogrtOptions {
  execPath?: string;
  programFilesDir?: string;
  appDataDir?: string;
}

/**
 * Resolves a valid text `.mogrt` path, preferring an existing configured path
 * and falling back to Premiere Pro's built-in Essential Graphics templates.
 */
export function resolveDefaultTextMogrtPath(
  configuredPath?: string | null,
  options?: ResolveDefaultTextMogrtOptions,
): string | null {
  const trimmedConfigured = typeof configuredPath === 'string' ? configuredPath.trim() : '';
  if (!isNodeAvailable()) {
    return trimmedConfigured || null;
  }

  let fs: ReturnType<typeof getNodeModule<'fs'>>;
  let path: ReturnType<typeof getNodeModule<'path'>>;
  try {
    fs = getNodeModule('fs');
    path = getNodeModule('path');
  } catch {
    return trimmedConfigured || null;
  }

  const fileExists = (candidate: string): boolean => {
    try {
      return Boolean(candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile());
    } catch {
      return false;
    }
  };

  if (trimmedConfigured && fileExists(trimmedConfigured)) {
    return trimmedConfigured;
  }

  let procEnv: NodeJS.ProcessEnv = {};
  let procExecPath = '';
  try {
    const proc = getNodeProcess();
    procEnv = proc.env || {};
    procExecPath = proc.execPath || '';
  } catch {
    // ignore when Node process is unavailable
  }

  const execPath = options?.execPath !== undefined ? options.execPath : procExecPath;
  const programFilesDir =
    options?.programFilesDir !== undefined
      ? options.programFilesDir
      : procEnv.ProgramFiles || procEnv.PROGRAMFILES || 'C:\\Program Files';
  const appDataDir =
    options?.appDataDir !== undefined ? options.appDataDir : procEnv.APPDATA || '';

  const templateNames = ['Basic Title.mogrt', 'Basic Lower Third.mogrt'];
  const candidateAppDirs: string[] = [];
  const seenDirs = new Set<string>();
  const addAppDir = (dir: string): void => {
    const norm = dir.trim();
    if (!norm) return;
    const key = norm.toLowerCase();
    if (seenDirs.has(key)) return;
    seenDirs.add(key);
    candidateAppDirs.push(norm);
  };

  if (execPath) {
    let cur = path.dirname(execPath);
    for (let depth = 0; depth < 8; depth += 1) {
      addAppDir(cur);
      const parent = path.dirname(cur);
      if (!parent || parent === cur) break;
      cur = parent;
    }
  }

  if (programFilesDir) {
    const adobeDir = path.join(programFilesDir, 'Adobe');
    try {
      if (fs.existsSync(adobeDir) && fs.statSync(adobeDir).isDirectory()) {
        const entries = fs.readdirSync(adobeDir);
        const premiereDirs = entries
          .filter((name) => /^Adobe Premiere Pro/i.test(name))
          .sort((a, b) => b.localeCompare(a, undefined, { numeric: true, sensitivity: 'base' }));
        for (const name of premiereDirs) {
          addAppDir(path.join(adobeDir, name));
        }
      }
    } catch {
      // ignore inaccessible ProgramFiles/Adobe directory
    }
  }

  for (const appDir of candidateAppDirs) {
    for (const tpl of templateNames) {
      const candidate = path.join(appDir, 'Essential Graphics', tpl);
      if (fileExists(candidate)) {
        return candidate;
      }
    }
  }

  if (appDataDir) {
    for (const tpl of templateNames) {
      const candidate = path.join(appDataDir, 'Adobe', 'Common', 'Motion Graphics Templates', tpl);
      if (fileExists(candidate)) {
        return candidate;
      }
    }
  }

  return null;
}
