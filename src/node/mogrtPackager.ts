import JSZip from 'jszip';
import { MogrtControlType, type MogrtControlDef } from '../shared/types';
import { sleepSyncMs } from './atomicFs';
import { getNodeBuffer, getNodeModule } from './fsBridge';
import {
  extractAepTargetCompFromBytes,
  parseAegraphicBuffer,
  type AepTargetCompInfo,
} from './mogrtParser';

const TICKS_PER_SECOND = 254016000000;
const INT32_MAX = 2147483647;
const HARDCODED_GAMING_LOOP_SOURCE_ID = '000006f1-0000-0000-0000-000000000000';
const FALLBACK_SYNTHETIC_SOURCE_ID = '00000001-0000-0000-0000-000000000000';
const DEFAULT_THUMB_WIDTH = 640;
const DEFAULT_THUMB_HEIGHT = 360;
const ZIP_VERSION_NEEDED_DEFLATE = 0x14;
const NTSC_DROP_FPS_LIST = [23.976, 29.97, 47.952, 59.94, 119.88];
const DEFAULT_WIDTH = 1920;
const DEFAULT_HEIGHT = 1080;
const DEFAULT_FRAME_RATE = 30;
const DEFAULT_DURATION_SECONDS = 5;
const MAX_DURATION_SECONDS = 86400;
const MIN_DIMENSION = 16;
const MIN_FRAME_RATE = 0.01;
const MAX_FRAME_RATE = 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const EFFECT_DISPLAY_TO_MATCH_NAME: Record<string, string> = {
  'Angle Control': 'ADBE Angle Control',
  'Checkbox Control': 'ADBE Checkbox Control',
  'Color Control': 'ADBE Color Control',
  'Layer Control': 'ADBE Layer Control',
  'Point Control': 'ADBE Point Control',
  '3D Point Control': 'ADBE Point3D Control',
  'Slider Control': 'ADBE Slider Control',
  'Dropdown Menu Control': 'ADBE Dropdown Control',
  Transform: 'ADBE Geometry2',
  Fill: 'ADBE Fill',
  Tint: 'ADBE Tint',
  Tritone: 'ADBE Tritone',
  'Gaussian Blur': 'ADBE Gaussian Blur 2',
  'Fast Box Blur': 'ADBE Box Blur2',
  'Drop Shadow': 'ADBE Drop Shadow',
  Curves: 'ADBE CurvesCustom',
  Ramp: 'ADBE Ramp',
  'Gradient Ramp': 'ADBE Ramp',
  'Mesh Warp': 'ADBE MESH WARP',
  'Lens Flare': 'ADBE Lens Flare',
  'Unsharp Mask': 'ADBE Unsharp Mask2',
  Grid: 'ADBE Grid',
  Colorama: 'APC Colorama',
  'Fractal Noise': 'ADBE Fractal Noise',
  Glow: 'ADBE Glo2',
  'Radial Shadow': 'ADBE Radial Shadow',
};

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const NodeBuffer = getNodeBuffer();
  const lenBuf = NodeBuffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = NodeBuffer.from(type, 'ascii');
  const crcInput = NodeBuffer.concat([typeBuf, data]);
  const crcBuf = NodeBuffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return NodeBuffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

let cachedDefaultThumbPng: Buffer | null = null;

function createDefaultThumbRgbaPng(): Buffer {
  if (cachedDefaultThumbPng) return cachedDefaultThumbPng;
  const NodeBuffer = getNodeBuffer();
  const zlib = getNodeModule('zlib');
  const width = DEFAULT_THUMB_WIDTH;
  const height = DEFAULT_THUMB_HEIGHT;
  const signature = NodeBuffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = NodeBuffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth = 8
  ihdr[9] = 6; // color type = 6 (RGBA)
  ihdr[10] = 0; // compression = 0
  ihdr[11] = 0; // filter = 0
  ihdr[12] = 0; // interlace = 0

  const rowBytes = 1 + width * 4;
  const rawScanlines = NodeBuffer.alloc(height * rowBytes, 0);
  const idatPayload = zlib.deflateSync(rawScanlines);
  cachedDefaultThumbPng = NodeBuffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', NodeBuffer.isBuffer(idatPayload) ? idatPayload : NodeBuffer.from(idatPayload)),
    makePngChunk('IEND', NodeBuffer.alloc(0)),
  ]);
  return cachedDefaultThumbPng;
}

function intGcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0 ? 1 : x;
}

function toCompactInt32Rational(seconds: number): { scale: number; value: number } {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return { scale: 1, value: DEFAULT_DURATION_SECONDS };
  }
  if (Math.abs(seconds - Math.round(seconds)) < 1e-9 && Math.round(seconds) <= INT32_MAX) {
    return { scale: 1, value: Math.max(1, Math.round(seconds)) };
  }
  const baseScale = seconds > 1000 ? 1000 : 1_000_000;
  const rawVal = Math.max(1, Math.round(seconds * baseScale));
  const divisor = intGcd(rawVal, baseScale);
  let value = Math.round(rawVal / divisor);
  let scale = Math.round(baseScale / divisor);
  if (value > INT32_MAX || scale > INT32_MAX) {
    const coarseScale = 1000;
    const coarseVal = Math.max(1, Math.min(INT32_MAX, Math.round(seconds * coarseScale)));
    const d2 = intGcd(coarseVal, coarseScale);
    value = Math.round(coarseVal / d2);
    scale = Math.round(coarseScale / d2);
  }
  return { scale, value };
}

function isNtscDropRate(fps: number): boolean {
  return NTSC_DROP_FPS_LIST.some((target) => Math.abs(fps - target) <= 0.0025);
}

function stripAegraphicSuffix(name: string): string {
  return name
    .replace(/\s+#[0-9a-f]{6,16}_\d+x\d+$/i, '')
    .replace(/\s*\([0-9a-f]{6,16}\)$/i, '')
    .trim();
}

function walkZipHeaders(
  zipBuf: Buffer,
  visitor: (entry: {
    cdOffset: number;
    cdVerNeed: number;
    cdMethod: number;
    lfhOffset: number;
    lfhVerNeed: number;
    lfhMethod: number;
  }) => void,
): boolean {
  if (zipBuf.length < 22) return false;
  let eocdOff = -1;
  for (let i = zipBuf.length - 22; i >= Math.max(0, zipBuf.length - 65557); i -= 1) {
    if (
      zipBuf.readUInt32LE(i) === 0x06054b50 &&
      i + 22 + zipBuf.readUInt16LE(i + 20) === zipBuf.length
    ) {
      eocdOff = i;
      break;
    }
  }
  if (eocdOff < 0) return false;

  const totalEntries = zipBuf.readUInt16LE(eocdOff + 10);
  let cur = zipBuf.readUInt32LE(eocdOff + 16);
  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (cur + 46 > zipBuf.length || zipBuf.readUInt32LE(cur) !== 0x02014b50) {
      return false;
    }
    const cdVerNeed = zipBuf.readUInt16LE(cur + 6);
    const cdMethod = zipBuf.readUInt16LE(cur + 10);
    const fnLen = zipBuf.readUInt16LE(cur + 28);
    const exLen = zipBuf.readUInt16LE(cur + 30);
    const cmLen = zipBuf.readUInt16LE(cur + 32);
    const lfhOffset = zipBuf.readUInt32LE(cur + 42);
    if (lfhOffset + 30 > zipBuf.length || zipBuf.readUInt32LE(lfhOffset) !== 0x04034b50) {
      return false;
    }
    const lfhVerNeed = zipBuf.readUInt16LE(lfhOffset + 4);
    const lfhMethod = zipBuf.readUInt16LE(lfhOffset + 8);
    visitor({ cdOffset: cur, cdVerNeed, cdMethod, lfhOffset, lfhVerNeed, lfhMethod });
    cur += 46 + fnLen + exLen + cmLen;
  }
  return true;
}

/**
 * Patches LFH and Central Directory `versionNeededToExtract` to PKZIP 2.0 (`0x14`)
 * on all DEFLATE (`method === 8`) entries emitted by JSZip (`0x0a`), without altering
 * compressed payloads or CRCs.
 */
function patchZipVersionNeededToExtract(zipBuf: Buffer): void {
  walkZipHeaders(zipBuf, ({ cdOffset, cdVerNeed, cdMethod, lfhOffset, lfhVerNeed, lfhMethod }) => {
    if (cdMethod === 8 && cdVerNeed < ZIP_VERSION_NEEDED_DEFLATE) {
      zipBuf.writeUInt16LE(ZIP_VERSION_NEEDED_DEFLATE, cdOffset + 6);
    }
    if (lfhMethod === 8 && lfhVerNeed < ZIP_VERSION_NEEDED_DEFLATE) {
      zipBuf.writeUInt16LE(ZIP_VERSION_NEEDED_DEFLATE, lfhOffset + 4);
    }
  });
}

function hasValidDeflateZipVersions(zipBuf: Buffer): boolean {
  let allValid = true;
  const walked = walkZipHeaders(
    zipBuf,
    ({ cdVerNeed, cdMethod, lfhVerNeed, lfhMethod }) => {
      if (cdMethod === 8 && cdVerNeed < ZIP_VERSION_NEEDED_DEFLATE) {
        allValid = false;
      }
      if (lfhMethod === 8 && lfhVerNeed < ZIP_VERSION_NEEDED_DEFLATE) {
        allValid = false;
      }
    },
  );
  return walked && allValid;
}

function computeCanonicalTicksPerFrame(fps: number): number {
  if (isNtscDropRate(fps)) {
    const denom = Math.max(1, Math.round(fps * 1001));
    return Math.round((TICKS_PER_SECOND * 1001) / denom);
  }
  return Math.max(1, Math.round(TICKS_PER_SECOND / fps));
}

export interface PackageAegraphicOptions {
  aegraphicPath: string;
  clipName?: string;
  width?: number;
  height?: number;
  frameRate?: number;
  durationSeconds?: number;
}

interface LocalizedStrDB {
  strDB: Array<{ localeString: string; str: string }>;
}

function makeLocalizedStrDb(str: string): LocalizedStrDB {
  return {
    strDB: [{ localeString: 'en_US', str }],
  };
}

function clampDimension(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return fallback;
  }
  return Math.max(MIN_DIMENSION, Math.round(value));
}

function clampFrameRate(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return DEFAULT_FRAME_RATE;
  }
  return Math.max(MIN_FRAME_RATE, Math.min(MAX_FRAME_RATE, value));
}

function clampDurationSeconds(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return DEFAULT_DURATION_SECONDS;
  }
  return Math.min(MAX_DURATION_SECONDS, value);
}

function finiteOr(value: unknown, fallback: number): number {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function clamp01(value: unknown, fallback = 0): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(1, num));
}

function deterministicUuidV4(seed: string): string {
  const crypto = getNodeModule('crypto');
  const hex = crypto.createHash('sha256').update(seed).digest('hex');
  const b6 = ((parseInt(hex.slice(12, 14), 16) & 0x0f) | 0x40).toString(16).padStart(2, '0');
  const b8 = ((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${b6}${hex.slice(14, 16)}-${b8}${hex.slice(18, 20)}-${hex.slice(20, 32)}`;
}

function makeSlug(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return slug || 'aegraphic';
}

function extractCollectedCompNameFromReport(reportText: string): string {
  const lines = reportText.split(/\r\n|\r|\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const headerMatch = /^\s*Collected comps:\s*(.*)$/i.exec(lines[i]);
    if (!headerMatch) continue;

    const inline = headerMatch[1].trim();
    if (inline && !inline.endsWith(':') && inline.toLowerCase() !== 'none') {
      return inline;
    }

    for (let j = i + 1; j < lines.length; j += 1) {
      const rawLine = lines[j];
      const trimmed = rawLine.trim();
      if (!trimmed) {
        // Allow one blank line immediately after header before failing
        if (j > i + 1) break;
        continue;
      }
      // Next report section header at column 0 stops the Collected comps block
      if (!/^\s/.test(rawLine) && /:$|:\s/.test(trimmed)) {
        break;
      }
      if (trimmed.toLowerCase() === 'none') {
        return '';
      }
      return trimmed;
    }
    return '';
  }
  return '';
}

function extractUsedEffectsFromReport(reportText: string): string[] {
  const seen = new Set<string>();
  const effects: string[] = [];
  const lines = reportText.split(/\r\n|\r|\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const match = /^\s*Effect:\s+(.+?)\s*$/i.exec(lines[i]);
    if (!match) continue;
    const rawName = match[1].trim();
    if (!rawName) continue;
    const mapped = EFFECT_DISPLAY_TO_MATCH_NAME[rawName] ?? rawName;
    if (!seen.has(mapped)) {
      seen.add(mapped);
      effects.push(mapped);
    }
  }
  return effects;
}

interface AegraphicArchiveMetadata {
  compName: string;
  usedEffects: string[];
  targetComp: AepTargetCompInfo | null;
}

async function readAegraphicArchiveMetadata(
  aeBuf: Buffer | Uint8Array,
): Promise<AegraphicArchiveMetadata> {
  try {
    const zip = await JSZip.loadAsync(aeBuf);
    const keys = Object.keys(zip.files);

    let compName = '';
    let usedEffects: string[] = [];
    const reportKey = keys.find(
      (k) => !zip.files[k].dir && /(?:^|[\\/])[^\\/]*(?:_exportReport|Report)\.txt$/i.test(k),
    );
    if (reportKey) {
      const raw = await zip.file(reportKey)!.async('nodebuffer');
      const text =
        raw.length >= 2 && raw[0] === 0xff && raw[1] === 0xfe
          ? raw.subarray(2).toString('utf16le')
          : raw.toString('utf8').replace(/^\uFEFF/, '');
      compName = extractCollectedCompNameFromReport(text);
      usedEffects = extractUsedEffectsFromReport(text);
    }

    let targetComp: AepTargetCompInfo | null = null;
    const aepKey = keys.find((k) => !zip.files[k].dir && /\.aep$/i.test(k));
    if (aepKey) {
      const aepBytes = await zip.file(aepKey)!.async('uint8array');
      const exportIdMatch = /_(\d+)_export\.aep$/i.exec(aepKey);
      const preferredCompId = exportIdMatch ? Number(exportIdMatch[1]) : undefined;
      targetComp = extractAepTargetCompFromBytes(aepBytes, preferredCompId);
    }

    return { compName, usedEffects, targetComp };
  } catch {
    return { compName: '', usedEffects: [], targetComp: null };
  }
}

function normalizeColorRgba01(raw: unknown): [number, number, number, number] {
  if (Array.isArray(raw) && raw.length >= 3) {
    const c0 = finiteOr(raw[0], 0);
    const c1 = finiteOr(raw[1], 0);
    const c2 = finiteOr(raw[2], 0);
    if (raw.length === 4) {
      const c3 = finiteOr(raw[3], 1);
      const max4 = Math.max(c0, c1, c2, c3);
      if (max4 > 1) {
        return [clamp01(c1 / 255), clamp01(c2 / 255), clamp01(c3 / 255), clamp01(c0 / 255, 1)];
      }
      return [clamp01(c0), clamp01(c1), clamp01(c2), clamp01(c3, 1)];
    }
    const max3 = Math.max(c0, c1, c2);
    const div = max3 > 1 && max3 <= 255 ? 255 : 1;
    return [clamp01(c0 / div), clamp01(c1 / div), clamp01(c2 / div), 1];
  }
  return [1, 1, 1, 1];
}

function extractPointXY(raw: unknown): [number, number] {
  if (Array.isArray(raw) && raw.length >= 2) {
    return [finiteOr(raw[0], 0), finiteOr(raw[1], 0)];
  }
  if (raw && typeof raw === 'object') {
    const pt = raw as { x?: unknown; y?: unknown };
    return [finiteOr(pt.x, 0), finiteOr(pt.y, 0)];
  }
  return [0.5, 0.5];
}

export interface MappedControlPair {
  clientControl: Record<string, unknown>;
  capParam: Record<string, unknown>;
}

export function mapControlToClientAndCapParam(ctrl: MogrtControlDef): MappedControlPair {
  const uiName = makeLocalizedStrDb(ctrl.name);
  const emptyStrDb: LocalizedStrDB = { strDB: [] };
  const clientBase: Record<string, unknown> = {
    canAnimate: ctrl.type !== MogrtControlType.Group && ctrl.type !== MogrtControlType.Comment,
    id: ctrl.id,
    type: ctrl.type,
    uiName,
    uiSuffix: emptyStrDb,
    uiToolTip: emptyStrDb,
  };
  const capBase: Record<string, unknown> = {
    capPropAnimatable: false,
    capPropMatchName: ctrl.id,
    capPropUIName: ctrl.name,
  };

  if (ctrl.type === MogrtControlType.Group) {
    const childIds = Array.isArray(ctrl.childrenIds) ? ctrl.childrenIds.map(String) : [];
    clientBase.value = childIds;
    clientBase.groupexpanded = false;
    capBase.capPropType = 8;
    capBase.capPropDefault = childIds;
    capBase.capPropGroupExpanded = false;
    return { clientControl: clientBase, capParam: capBase };
  }

  if (ctrl.type === MogrtControlType.Text) {
    const tv =
      ctrl.defaultValue && typeof ctrl.defaultValue === 'object'
        ? (ctrl.defaultValue as Record<string, unknown>)
        : {};
    const textStr =
      typeof ctrl.defaultValue === 'string'
        ? ctrl.defaultValue
        : typeof tv.text === 'string'
          ? tv.text
          : '';
    const variant = typeof tv.variant === 'string' ? tv.variant : 'normal';
    const fontSize =
      typeof tv.fontSize === 'number' && Number.isFinite(tv.fontSize) && tv.fontSize > 0
        ? tv.fontSize
        : 48;
    const fonteditinfo = {
      capPropFontEdit: Boolean(ctrl.canEditFont),
      capPropFontSizeEdit: Boolean(ctrl.canEditFontSize),
      capPropFontFauxStyleEdit: Boolean(ctrl.canEditFontStyle),
      fontEditValue: typeof tv.fontFamily === 'string' ? tv.fontFamily : '',
      fontSizeEditValue: fontSize,
      fontFSBoldValue: Boolean(tv.bold),
      fontFSItalicValue: Boolean(tv.italic),
      fontFSAllCapsValue: variant === 'all_caps',
      fontFSSmallCapsValue: variant === 'small_caps',
    };

    clientBase.value = makeLocalizedStrDb(textStr);
    clientBase.fonteditinfo = fonteditinfo;
    capBase.capPropType = 0;
    capBase.capPropDefault = textStr;
    capBase.capPropFontEditInfo = { ...fonteditinfo };
    return { clientControl: clientBase, capParam: capBase };
  }

  if (ctrl.type === MogrtControlType.Slider || ctrl.type === MogrtControlType.Angle) {
    const val =
      typeof ctrl.defaultValue === 'number' && Number.isFinite(ctrl.defaultValue)
        ? ctrl.defaultValue
        : 0;
    clientBase.value = val;
    if (typeof ctrl.sliderMin === 'number' && Number.isFinite(ctrl.sliderMin)) {
      clientBase.min = ctrl.sliderMin;
    }
    if (typeof ctrl.sliderMax === 'number' && Number.isFinite(ctrl.sliderMax)) {
      clientBase.max = ctrl.sliderMax;
    }
    if (ctrl.type === MogrtControlType.Angle) {
      capBase.capPropType = 5;
      capBase.capPropDefault = val;
    } else {
      capBase.capPropType = 1;
      capBase.capPropDefault = val;
      capBase.capPropDecimals = Number.isInteger(val) ? 0 : 2;
      if (typeof ctrl.sliderMin === 'number' && Number.isFinite(ctrl.sliderMin)) {
        capBase.capPropMin = ctrl.sliderMin;
      }
      if (typeof ctrl.sliderMax === 'number' && Number.isFinite(ctrl.sliderMax)) {
        capBase.capPropMax = ctrl.sliderMax;
      }
    }
    return { clientControl: clientBase, capParam: capBase };
  }

  if (ctrl.type === MogrtControlType.Checkbox) {
    const val = Boolean(ctrl.defaultValue);
    clientBase.value = val;
    capBase.capPropType = 2;
    capBase.capPropDefault = val;
    return { clientControl: clientBase, capParam: capBase };
  }

  if (ctrl.type === MogrtControlType.Color) {
    const rgba = normalizeColorRgba01(ctrl.defaultValue);
    clientBase.value = rgba;
    capBase.capPropType = 3;
    capBase.capPropDefault = rgba;
    return { clientControl: clientBase, capParam: capBase };
  }

  if (ctrl.type === MogrtControlType.Dropdown) {
    const options = Array.isArray(ctrl.options) ? ctrl.options.map(String) : [];
    clientBase.menucontent = options.map((opt) => makeLocalizedStrDb(opt));
    const maxOpt = Math.max(1, options.length);
    const rawNum =
      typeof ctrl.defaultValue === 'number' && Number.isFinite(ctrl.defaultValue)
        ? Math.round(ctrl.defaultValue)
        : 1;
    const val = Math.max(1, Math.min(maxOpt, rawNum));
    clientBase.value = val;
    capBase.capPropType = 10;
    capBase.capPropDefault = val;
    capBase.menuContent = options;
    return { clientControl: clientBase, capParam: capBase };
  }

  if (ctrl.type === MogrtControlType.Point2D) {
    const [x, y] = extractPointXY(ctrl.defaultValue);
    clientBase.value = { x, y };
    capBase.capPropType = 6;
    capBase.capPropDefault = [x, y];
    return { clientControl: clientBase, capParam: capBase };
  }

  if (ctrl.type === MogrtControlType.Point2DExt) {
    const [x, y] = extractPointXY(ctrl.defaultValue);
    const arr = [x, y, 100];
    clientBase.dimensions = 2;
    clientBase.linked = true;
    clientBase.value = arr;
    capBase.capPropType = 7;
    capBase.capPropDimensions = 2;
    capBase.capPropLinked = true;
    capBase.capPropDefault = arr;
    return { clientControl: clientBase, capParam: capBase };
  }

  if (ctrl.type === MogrtControlType.Comment) {
    const commentStr =
      typeof ctrl.comment === 'string' && ctrl.comment.length > 0
        ? ctrl.comment
        : typeof ctrl.defaultValue === 'string'
          ? ctrl.defaultValue
          : '';
    clientBase.value = makeLocalizedStrDb(commentStr);
    capBase.capPropType = 4;
    capBase.capPropDefault = commentStr;
    return { clientControl: clientBase, capParam: capBase };
  }

  if (ctrl.type === MogrtControlType.Media) {
    const mediaStr = typeof ctrl.defaultValue === 'string' ? ctrl.defaultValue : '';
    clientBase.value = mediaStr;
    capBase.capPropType = 11;
    capBase.capPropDefault = mediaStr;
    return { clientControl: clientBase, capParam: capBase };
  }

  const fallbackStr = typeof ctrl.defaultValue === 'string' ? ctrl.defaultValue : '';
  clientBase.value = makeLocalizedStrDb(fallbackStr);
  capBase.capPropType = 4;
  capBase.capPropDefault = fallbackStr;
  return { clientControl: clientBase, capParam: capBase };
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

async function isValidCachedMogrt(targetPath: string): Promise<boolean> {
  const fs = getNodeModule('fs');
  if (!fs.existsSync(targetPath)) return false;
  try {
    const stat = fs.statSync(targetPath);
    if (!stat.isFile() || stat.size <= 0) return false;
    const buf = await fs.promises.readFile(targetPath);
    if (!hasValidDeflateZipVersions(buf)) return false;
    const zip = await JSZip.loadAsync(buf);
    const defEntry = zip.file('definition.json');
    const aeEntry = zip.file('project.aegraphic');
    const thumbEntry = zip.file('thumb.png');
    if (!defEntry || !aeEntry || !thumbEntry) return false;
    const aeBytes = await aeEntry.async('uint8array');
    if (aeBytes.length === 0) return false;
    const thumbBytes = await thumbEntry.async('nodebuffer');
    if (
      thumbBytes.length < 24 ||
      thumbBytes[0] !== 0x89 ||
      thumbBytes[1] !== 0x50 ||
      thumbBytes[2] !== 0x4e ||
      thumbBytes[3] !== 0x47 ||
      thumbBytes.subarray(12, 16).toString('ascii') !== 'IHDR'
    ) {
      return false;
    }
    const thumbW = thumbBytes.readUInt32BE(16);
    const thumbH = thumbBytes.readUInt32BE(20);
    if (thumbW < DEFAULT_THUMB_WIDTH || thumbH < DEFAULT_THUMB_HEIGHT) {
      return false;
    }

    const defRaw = (await defEntry.async('string')).replace(/^\uFEFF/, '');
    const defJson = JSON.parse(defRaw) as {
      apiVersion?: unknown;
      capsuleID?: unknown;
      capsuleName?: unknown;
      clientControls?: unknown;
      sourceInfoLocalized?: {
        en_US?: {
          id?: unknown;
          capsuleparams?: unknown;
          hasvideo?: unknown;
          ismedia?: unknown;
          inpoint?: { value?: unknown };
          outpoint?: { value?: unknown };
          duration?: { scale?: unknown; value?: unknown };
        };
      };
    };
    const enUs = defJson?.sourceInfoLocalized?.en_US;
    if (
      typeof defJson !== 'object' ||
      defJson === null ||
      defJson.apiVersion !== '1.4' ||
      typeof defJson.capsuleID !== 'string' ||
      defJson.capsuleID.length === 0 ||
      typeof defJson.capsuleName !== 'string' ||
      !enUs ||
      typeof enUs.id !== 'string' ||
      enUs.id.length === 0 ||
      typeof enUs.capsuleparams !== 'object' ||
      enUs.hasvideo !== true ||
      enUs.ismedia !== false ||
      enUs.inpoint?.value !== -400000 ||
      enUs.outpoint?.value !== -400000
    ) {
      return false;
    }
    if (
      typeof enUs.duration?.scale !== 'number' ||
      !Number.isInteger(enUs.duration.scale) ||
      enUs.duration.scale <= 0 ||
      enUs.duration.scale > INT32_MAX ||
      typeof enUs.duration?.value !== 'number' ||
      !Number.isInteger(enUs.duration.value) ||
      enUs.duration.value <= 0 ||
      enUs.duration.value > INT32_MAX
    ) {
      return false;
    }
    if (
      Array.isArray(defJson.clientControls) &&
      defJson.clientControls.some((c) => Boolean(c && typeof c === 'object' && 'name' in c))
    ) {
      return false;
    }
    if (enUs.id === HARDCODED_GAMING_LOOP_SOURCE_ID) {
      const meta = await readAegraphicArchiveMetadata(aeBytes);
      if (meta.targetComp?.compId !== 0x06f1) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

const inFlightPackaging = new Map<string, Promise<string>>();

/**
 * Packages a standalone `.aegraphic` file into a Premiere-importable `.mogrt`
 * archive under `<cacheDir>/mogrts/<slug>-<hash>.mogrt`, reusing a valid cached
 * archive deterministically when unchanged.
 */
export async function ensurePackagedMogrtFromAegraphic(
  cacheDir: string,
  opts: PackageAegraphicOptions,
): Promise<string> {
  if (typeof cacheDir !== 'string' || cacheDir.trim().length === 0) {
    throw new Error('cacheDir must be a non-empty directory path');
  }
  if (!opts || typeof opts.aegraphicPath !== 'string' || opts.aegraphicPath.trim().length === 0) {
    throw new Error('aegraphicPath must be a non-empty file path');
  }

  const fs = getNodeModule('fs');
  const path = getNodeModule('path');
  const crypto = getNodeModule('crypto');
  const NodeBuffer = getNodeBuffer();

  const aePath = path.resolve(opts.aegraphicPath.trim());
  if (!fs.existsSync(aePath)) {
    throw new Error(`Missing .aegraphic file: ${aePath}`);
  }
  const stat = fs.statSync(aePath);
  if (!stat.isFile()) {
    throw new Error(`Expected .aegraphic file, got directory or special entry: ${aePath}`);
  }

  const fallbackWidth = clampDimension(opts.width, DEFAULT_WIDTH);
  const fallbackHeight = clampDimension(opts.height, DEFAULT_HEIGHT);
  const fallbackFrameRate = clampFrameRate(opts.frameRate);
  const fallbackTicksPerFrame = computeCanonicalTicksPerFrame(fallbackFrameRate);
  const fallbackDurationSeconds = clampDurationSeconds(opts.durationSeconds);
  const fallbackDurationRational = toCompactInt32Rational(fallbackDurationSeconds);

  const explicitClipName = typeof opts.clipName === 'string' ? opts.clipName.trim() : '';
  const fileBaseName = aePath
    .replace(/^.*[\\\/]/, '')
    .replace(/\.(aegraphic|mogrt)$/i, '')
    .trim();
  const normalizedAePath = aePath.replace(/\\/g, '/').toLowerCase();

  const cacheSeed = [
    'pkg-v4',
    normalizedAePath,
    String(stat.size),
    String(Math.round(stat.mtimeMs)),
    `${fallbackWidth}x${fallbackHeight}`,
    String(fallbackTicksPerFrame),
    `${fallbackDurationRational.value}/${fallbackDurationRational.scale}`,
    explicitClipName ? `clip:${explicitClipName}` : `base:${fileBaseName}`,
  ].join('|');
  const cacheHash = crypto.createHash('sha256').update(cacheSeed).digest('hex').slice(0, 16);
  const slug = makeSlug(explicitClipName || fileBaseName);
  const targetPath = path.resolve(path.join(cacheDir, 'mogrts', `${slug}-${cacheHash}.mogrt`));

  const existingInFlight = inFlightPackaging.get(targetPath);
  if (existingInFlight) {
    return existingInFlight;
  }

  const task = (async (): Promise<string> => {
    if (await isValidCachedMogrt(targetPath)) {
      return targetPath;
    }

    const aeBuf = await fs.promises.readFile(aePath);
    const parsedAe = await parseAegraphicBuffer(aeBuf, aePath);
    const archiveMeta = await readAegraphicArchiveMetadata(aeBuf);
    const targetComp = archiveMeta.targetComp;
    const reportCompName = archiveMeta.compName;

    const width = targetComp?.width ?? clampDimension(opts.width, parsedAe.width || DEFAULT_WIDTH);
    const height =
      targetComp?.height ?? clampDimension(opts.height, parsedAe.height || DEFAULT_HEIGHT);
    const frameRate =
      targetComp?.frameRate ?? clampFrameRate(opts.frameRate ?? parsedAe.frameRate);
    const ticksPerFrame =
      targetComp?.frameRateTicks ?? computeCanonicalTicksPerFrame(frameRate);
    const isDropFrame = targetComp?.isDropFrame ?? isNtscDropRate(frameRate);
    const durationRational = targetComp
      ? { scale: targetComp.durationScale, value: targetComp.durationValue }
      : toCompactInt32Rational(
          clampDurationSeconds(opts.durationSeconds ?? parsedAe.durationSeconds),
        );

    const preferredFileBase =
      parsedAe.capsuleName && parsedAe.capsuleName.toLowerCase() !== 'project'
        ? parsedAe.capsuleName
        : '';
    const capsuleName =
      explicitClipName ||
      preferredFileBase ||
      reportCompName ||
      targetComp?.compName ||
      parsedAe.capsuleName ||
      'Motion Graphic';

    const sourceCompName =
      targetComp?.compName ||
      reportCompName ||
      stripAegraphicSuffix(preferredFileBase) ||
      stripAegraphicSuffix(fileBaseName) ||
      capsuleName;

    const capsuleId = UUID_RE.test(parsedAe.capsuleId)
      ? parsedAe.capsuleId
      : deterministicUuidV4(`albert:aegraphic:${normalizedAePath}:${capsuleName}`);

    const usedFontsSet = new Set<string>(parsedAe.usedFonts);
    for (const ctrl of parsedAe.controls) {
      if (ctrl.type === MogrtControlType.Text && ctrl.defaultValue && typeof ctrl.defaultValue === 'object') {
        const font = (ctrl.defaultValue as { fontFamily?: unknown }).fontFamily;
        if (typeof font === 'string' && font.trim().length > 0) {
          usedFontsSet.add(font.trim());
        }
      }
    }
    const usedFontsList = Array.from(usedFontsSet);

    const mappedPairs = parsedAe.controls.map(mapControlToClientAndCapParam);
    const clientControls = mappedPairs.map((pair) => pair.clientControl);
    const capParams = mappedPairs.map((pair) => pair.capParam);
    const initialContentState = deterministicUuidV4(`albert:initialstate:${capsuleId}:${capsuleName}`);
    const sourceId = targetComp?.sourceIdUuid ?? FALLBACK_SYNTHETIC_SOURCE_ID;

    const appspecificsourceinfo = JSON.stringify({
      applicationID: 'AfterEffects',
      artisanQuality: 0,
      capsuleparamvalues: { capParamValues: [] },
      downSampleX: 1,
      downSampleY: 1,
      fieldType: 4,
      flatArtisanOptions: [0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0],
      needsToPatchSourceForDownsample: false,
      renderguidelayers: false,
      stretchFactor: 1,
      stretchOffset: 0,
      useAELib: false,
      version: 10,
    });

    const definition = {
      aelibCompliantVersion: '201710',
      apiVersion: '1.4',
      authorApp: 'aefx',
      authorID: '',
      capsuleID: capsuleId,
      capsuleName,
      capsuleNameLocalized: makeLocalizedStrDb(capsuleName),
      capsuleTags: [] as string[],
      clientControls,
      description: '',
      internalEffectsOnlyVersion: '0',
      mobileCompatibilityVersion: '0',
      platformSupport: ['ppro'],
      responsiveDesignVersion: '0',
      sourceInfoLocalized: {
        en_US: {
          alphachanneltype: 1,
          alphamattecolorb: 0,
          alphamattecolorg: 0,
          alphamattecolorr: 0,
          anywhereassetrequestinfo: {
            mAssetInfo: {
              mAssetIdentifier: '',
              mProductionIdentifier: '',
              mProductionRevision: '',
            },
            mServerConnectInfo: {
              mAuthToken: '',
              mEARPort: '',
              mUserName: '',
            },
          },
          appspecificsourceinfo,
          audiochannellayout: [{ channellabel: 100 }, { channellabel: 101 }],
          audiosamplerate: { ticksperframe: 5292000 },
          capsuleparams: { capParams },
          colorSpace: {
            baseColorProfile: {
              colorProfileName: 'BT.709 RGB Full',
            },
            baseProfileType: 1,
          },
          currenttime: {
            scale: 1,
            value: 0,
          },
          duration: {
            scale: durationRational.scale,
            value: durationRational.value,
          },
          fieldtype: 4,
          framerate: {
            ticksperframe: ticksPerFrame,
          },
          framesize: {
            size: {
              x: width,
              y: height,
            },
            topleft: {
              x: 0,
              y: 0,
            },
          },
          hasFrozenUnstretchableRegions: false,
          hasaudio: false,
          hasvideo: true,
          id: sourceId,
          initialcontentstate: initialContentState,
          inpoint: {
            scale: 1,
            value: -400000,
          },
          isdropframe: isDropFrame,
          ismedia: false,
          isxmpwritable: false,
          mediaproducerdescription: '',
          name: sourceCompName,
          nativefieldtype: 4,
          outpoint: {
            scale: 1,
            value: -400000,
          },
          parentprojectfile: '',
          pixelaspectratio: {
            denominator: 1,
            numerator: 1,
          },
          pixelformatlist: [
            { fourcc: 1650946625, properties: 532772 },
            { fourcc: 1634887490, properties: 524580 },
          ],
          starttime: {
            scale: 1,
            value: 0,
          },
          supportsvideorenderingsessions: true,
          workinpoint: {
            scale: 1,
            value: 0,
          },
          workoutpoint: {
            scale: durationRational.scale,
            value: durationRational.value,
          },
        },
      },
      typekitOnlyVersion: '201710',
      usedCompRenderers: ['ADBE Escher'],
      usedEffects: archiveMeta.usedEffects,
      usedFileTypes: [] as string[],
      usedFontsLocalized: {
        en_US: usedFontsList,
      },
    };

    const outZip = new JSZip();
    outZip.file('definition.json', JSON.stringify(definition, null, 2), { compression: 'DEFLATE' });
    outZip.file('project.aegraphic', aeBuf, { compression: 'DEFLATE' });
    outZip.file('thumb.png', createDefaultThumbRgbaPng(), { compression: 'DEFLATE' });
    const rawOutBuf = await outZip.generateAsync({ type: 'nodebuffer' });
    const outBuf = NodeBuffer.isBuffer(rawOutBuf) ? rawOutBuf : NodeBuffer.from(rawOutBuf);
    patchZipVersionNeededToExtract(outBuf);

    writeAtomicBinary(targetPath, outBuf);
    return targetPath;
  })();

  inFlightPackaging.set(targetPath, task);
  try {
    return await task;
  } finally {
    if (inFlightPackaging.get(targetPath) === task) {
      inFlightPackaging.delete(targetPath);
    }
  }
}
