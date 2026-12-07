import JSZip from 'jszip';
import {
  CURRENT_MOGRT_DEFINITION_SCHEMA_VERSION,
  MogrtControlType,
  type MogrtControlDef,
  type MogrtDefinition,
} from '../shared/types';
import { getNodeModule } from './fsBridge';

const TICKS_PER_SECOND = 254016000000;
const INT32_MAX = 2147483647;
const NTSC_DROP_FPS_LIST = [23.976, 29.97, 47.952, 59.94, 119.88];
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

export interface AepTargetCompInfo {
  compId: number;
  compIdHex8: string;
  sourceIdUuid: string;
  compName: string;
  width: number;
  height: number;
  frameRate: number;
  frameRateTicks: number;
  durationSeconds: number;
  durationFrames: number;
  durationTicks: number;
  durationScale: number;
  durationValue: number;
  isDropFrame: boolean;
  controls: MogrtControlDef[];
}

interface LocalizedStrEntry {
  localeString?: string;
  str?: string;
}

interface LocalizedStrDB {
  strDB?: LocalizedStrEntry[];
}

function readLocalizedString(val: unknown): string {
  if (typeof val === 'string') return val;
  if (val && typeof val === 'object') {
    const db = (val as LocalizedStrDB).strDB;
    if (Array.isArray(db) && db.length > 0) {
      const en = db.find((e) => e.localeString === 'en_US');
      return (en?.str ?? db[0]?.str ?? '') as string;
    }
  }
  return '';
}

function normalizeColor(val: unknown): [number, number, number] {
  if (Array.isArray(val)) {
    if (val.length === 4) {
      const c0 = Number(val[0]) || 0;
      const c1 = Number(val[1]) || 0;
      const c2 = Number(val[2]) || 0;
      const c3 = Number(val[3]) || 0;
      const max = Math.max(c0, c1, c2, c3);
      if (max > 1) {
        // 0..255 [A, R, G, B]
        return [c1 / 255, c2 / 255, c3 / 255];
      }
      // 0..1 [R, G, B, A] in MOGRT definition.json
      return [c0, c1, c2];
    }
    if (val.length >= 3) {
      const c0 = Number(val[0]) || 0;
      const c1 = Number(val[1]) || 0;
      const c2 = Number(val[2]) || 0;
      const max = Math.max(c0, c1, c2);
      const div = max > 1 ? 255 : 1;
      return [c0 / div, c1 / div, c2 / div];
    }
  }
  return [1, 1, 1];
}

function hasLocalizedStringEntry(val: unknown): boolean {
  if (typeof val === 'string') return true;
  if (val && typeof val === 'object') {
    const db = (val as LocalizedStrDB).strDB;
    return Array.isArray(db) && db.length > 0;
  }
  return false;
}

function extractControl(raw: Record<string, unknown>, index: number): MogrtControlDef {
  const type = Number(raw.type) as MogrtControlType;
  const hasUiName = hasLocalizedStringEntry(raw.uiName);
  const localizedName = readLocalizedString(raw.uiName);
  const name =
    localizedName ||
    (type === MogrtControlType.Comment && hasUiName
      ? ''
      : String(raw.name ?? `Control ${index + 1}`));
  const id = String(raw.id ?? index);

  const base: MogrtControlDef = {
    id,
    index,
    type,
    name,
    defaultValue: raw.value,
  };

  if (type === MogrtControlType.Group) {
    const rawGroupList = Array.isArray(raw.children)
      ? raw.children
      : Array.isArray(raw.value)
        ? raw.value
        : [];
    base.childrenIds = rawGroupList.map(String);
    return base;
  }

  if (type === MogrtControlType.Text) {
    const fontInfo = (raw.fonteditinfo as Record<string, unknown> | undefined) ?? {};
    base.canEditFont = Boolean(fontInfo.capPropFontEdit);
    base.canEditFontSize = Boolean(fontInfo.capPropFontSizeEdit);
    base.canEditFontStyle = Boolean(fontInfo.capPropFontFauxStyleEdit);
    base.defaultValue = {
      text: readLocalizedString(raw.value),
      fontFamily: String(fontInfo.fontEditValue ?? ''),
      fontSize: Number(fontInfo.fontSizeEditValue ?? 48),
      bold: Boolean(fontInfo.fontFSBoldValue),
      italic: Boolean(fontInfo.fontFSItalicValue),
      variant: fontInfo.fontFSAllCapsValue
        ? 'all_caps'
        : fontInfo.fontFSSmallCapsValue
          ? 'small_caps'
          : 'normal',
    };
    return base;
  }

  if (type === MogrtControlType.Slider || type === MogrtControlType.Angle) {
    base.sliderMin = typeof raw.min === 'number' ? raw.min : undefined;
    base.sliderMax = typeof raw.max === 'number' ? raw.max : undefined;
    base.defaultValue = typeof raw.value === 'number' ? raw.value : 0;
    base.isDuration = name === 'Duration';
    return base;
  }

  if (type === MogrtControlType.Checkbox) {
    base.defaultValue = Boolean(raw.value);
    return base;
  }

  if (type === MogrtControlType.Color) {
    base.defaultValue = normalizeColor(raw.value);
    return base;
  }

  if (type === MogrtControlType.Dropdown) {
    const rawList = Array.isArray(raw.menucontent)
      ? raw.menucontent
      : Array.isArray(raw.items)
        ? raw.items
        : [];
    base.options = rawList.map((it) => readLocalizedString(it) || String(it));
    const maxOpt = Math.max(1, base.options.length);
    const numVal = typeof raw.value === 'number' && Number.isFinite(raw.value) ? Math.round(raw.value) : 1;
    base.defaultValue = Math.max(1, Math.min(maxOpt, numVal));
    return base;
  }

  if (type === MogrtControlType.Point2D || type === MogrtControlType.Point2DExt) {
    if (Array.isArray(raw.value) && raw.value.length >= 2) {
      base.defaultValue = [Number(raw.value[0]) || 0, Number(raw.value[1]) || 0];
    } else if (raw.value && typeof raw.value === 'object') {
      const pt = raw.value as { x?: number; y?: number };
      base.defaultValue = [Number(pt.x) || 0, Number(pt.y) || 0];
    } else {
      base.defaultValue = [0.5, 0.5];
    }
    return base;
  }

  if (type === MogrtControlType.Comment) {
    base.comment = readLocalizedString(raw.value) || String(raw.comment ?? '');
    return base;
  }

  return base;
}

export async function parseMogrtBuffer(buffer: Buffer | Uint8Array, sourcePath: string): Promise<MogrtDefinition> {
  const zip = await JSZip.loadAsync(buffer);
  const defFile = zip.file('definition.json');
  if (!defFile) {
    throw new Error(`Missing definition.json inside .mogrt: ${sourcePath}`);
  }

  const rawJson = (await defFile.async('string')).replace(/^\uFEFF/, '');
  const parsed = JSON.parse(rawJson) as Record<string, unknown>;

  const capsuleId = String(parsed.capsuleID ?? '');
  const capsuleName =
    readLocalizedString(parsed.capsuleNameLocalized) ||
    String(parsed.capsuleName ?? '') ||
    sourcePath.replace(/^.*[\\\/]/, '').replace(/\.mogrt$/i, '');

  const sourceLoc = (parsed.sourceInfoLocalized as Record<string, Record<string, unknown>> | undefined) ?? {};
  const firstLocaleKey = 'en_US' in sourceLoc ? 'en_US' : Object.keys(sourceLoc)[0];
  const srcInfo = firstLocaleKey ? sourceLoc[firstLocaleKey] : {};

  const framesizeObj = (srcInfo?.framesize as { size?: { x?: number; y?: number } } | undefined)?.size;
  const width = Number(framesizeObj?.x ?? 1920);
  const height = Number(framesizeObj?.y ?? 1080);

  const durObj = srcInfo?.duration as { scale?: number; value?: number } | undefined;
  const durationSeconds =
    durObj && typeof durObj.value === 'number' && typeof durObj.scale === 'number' && durObj.scale > 0
      ? durObj.value / durObj.scale
      : 5;

  const ticksPerFrame = Number(
    (srcInfo?.framerate as { ticksperframe?: number } | undefined)?.ticksperframe ?? 0,
  );
  const frameRate = ticksPerFrame > 0 ? Number((TICKS_PER_SECOND / ticksPerFrame).toFixed(3)) : 30;
  const hasAudio = Boolean(srcInfo?.hasaudio);

  const rawControls = Array.isArray(parsed.clientControls)
    ? (parsed.clientControls as Record<string, unknown>[])
    : [];
  const controls = rawControls.map((ctrl, idx) => extractControl(ctrl, idx));

  const rawUsedFontsLocalized = parsed.usedFontsLocalized as Record<string, unknown> | undefined;
  const localizedFonts =
    rawUsedFontsLocalized && typeof rawUsedFontsLocalized === 'object'
      ? Array.isArray(rawUsedFontsLocalized.en_US)
        ? rawUsedFontsLocalized.en_US
        : Object.values(rawUsedFontsLocalized).find((v) => Array.isArray(v))
      : undefined;
  const usedFonts = Array.isArray(parsed.usedFonts)
    ? parsed.usedFonts.map(String)
    : Array.isArray(localizedFonts)
      ? localizedFonts.map(String)
      : [];
  const hasThumbPng = Boolean(zip.file('thumb.png'));
  const hasThumbMp4 = Boolean(zip.file('thumb.mp4'));

  return {
    schemaVersion: CURRENT_MOGRT_DEFINITION_SCHEMA_VERSION,
    key: capsuleId || capsuleName,
    capsuleId,
    capsuleName,
    sourcePath,
    width,
    height,
    durationSeconds,
    frameRate,
    hasAudio,
    controls,
    usedFonts,
    hasThumbPng,
    hasThumbMp4,
  };
}

function readAsciiTag(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset],
    bytes[offset + 1],
    bytes[offset + 2],
    bytes[offset + 3],
  );
}

const utf8Decoder = new TextDecoder('utf-8');

function decodeUtf8Slice(bytes: Uint8Array, start: number, end: number): string {
  return utf8Decoder.decode(bytes.subarray(start, end));
}

function collectUtf8ChunksRecursive(
  bytes: Uint8Array,
  view: DataView,
  start: number,
  end: number,
  out: string[],
): void {
  let cur = start;
  while (cur + 8 <= end) {
    const tag = readAsciiTag(bytes, cur);
    const sz = view.getUint32(cur + 4, false);
    const payloadStart = cur + 8;
    const payloadEnd = Math.min(end, payloadStart + sz);
    if (tag === 'Utf8') {
      out.push(decodeUtf8Slice(bytes, payloadStart, payloadEnd));
    } else if (tag === 'LIST' && payloadStart + 4 <= payloadEnd) {
      collectUtf8ChunksRecursive(bytes, view, payloadStart + 4, payloadEnd, out);
    } else if (tag === 'StVS') {
      collectUtf8ChunksRecursive(bytes, view, payloadStart, payloadEnd, out);
    }
    const step = 8 + sz + (sz % 2);
    if (step <= 8) break;
    cur += step;
  }
}

function parseSingleAepCctl(
  bytes: Uint8Array,
  view: DataView,
  start: number,
  end: number,
  index: number,
): MogrtControlDef | null {
  let cur = start;
  let name: string | undefined;
  let hasNameChunk = false;
  let hasExplicitType = false;
  let id = String(index);
  let type: MogrtControlType = MogrtControlType.Comment;
  let cvalStart = -1;
  let cvalLen = 0;
  let sliderMin: number | undefined;
  let sliderMax: number | undefined;
  const stvcItems: string[] = [];
  const rootUtf8: string[] = [];

  while (cur + 8 <= end) {
    const tag = readAsciiTag(bytes, cur);
    const sz = view.getUint32(cur + 4, false);
    const pStart = cur + 8;
    const pEnd = Math.min(end, pStart + sz);

    if (tag === 'LIST' && pStart + 4 <= pEnd) {
      const listType = readAsciiTag(bytes, pStart);
      if (listType === 'CpS2' && !hasNameChunk) {
        const strs: string[] = [];
        collectUtf8ChunksRecursive(bytes, view, pStart + 4, pEnd, strs);
        if (strs.length > 0) {
          name = strs[0];
          hasNameChunk = true;
        }
      } else if (listType === 'CapS') {
        const strs: string[] = [];
        collectUtf8ChunksRecursive(bytes, view, pStart + 4, pEnd, strs);
        if ((!hasNameChunk || !name) && strs.length > 0) {
          name = strs[0];
          hasNameChunk = true;
        }
      } else if (listType === 'StVc') {
        collectUtf8ChunksRecursive(bytes, view, pStart + 4, pEnd, stvcItems);
      }
    } else if (tag === 'Utf8') {
      const txt = decodeUtf8Slice(bytes, pStart, pEnd);
      rootUtf8.push(txt);
      if (UUID_RE.test(txt) && id === String(index)) {
        id = txt;
      }
    } else if (tag === 'CTyp' && pEnd - pStart >= 4) {
      type = view.getUint32(pStart, false) as MogrtControlType;
      hasExplicitType = true;
    } else if (tag === 'CVal') {
      cvalStart = pStart;
      cvalLen = pEnd - pStart;
    } else if (tag === 'Smin' && pEnd - pStart >= 8) {
      sliderMin = view.getFloat64(pStart, false);
    } else if (tag === 'Smax' && pEnd - pStart >= 8) {
      sliderMax = view.getFloat64(pStart, false);
    }

    const step = 8 + sz + (sz % 2);
    if (step <= 8) break;
    cur += step;
  }

  const isCommentWithUuid =
    hasExplicitType && type === MogrtControlType.Comment && UUID_RE.test(id);
  const resolvedName = name !== undefined ? name : isCommentWithUuid ? '' : undefined;
  if (resolvedName === undefined || (!resolvedName && !isCommentWithUuid)) {
    return null;
  }
  const base: MogrtControlDef = { id, index, type, name: resolvedName, defaultValue: null };

  if (type === MogrtControlType.Group) {
    base.childrenIds = stvcItems;
    return base;
  }

  if (type === MogrtControlType.Dropdown) {
    base.options = stvcItems;
    const rawInt = cvalStart >= 0 && cvalLen >= 4 ? view.getUint32(cvalStart, false) : 1;
    base.defaultValue = Math.max(1, Math.min(Math.max(1, stvcItems.length), rawInt));
    return base;
  }

  base.sliderMin = sliderMin;
  base.sliderMax = sliderMax;
  if (type === MogrtControlType.Slider || type === MogrtControlType.Angle) {
    base.defaultValue = cvalStart >= 0 && cvalLen >= 8 ? view.getFloat64(cvalStart, false) : 0;
    base.isDuration = resolvedName === 'Duration';
    return base;
  }

  if (type === MogrtControlType.Checkbox) {
    base.defaultValue = cvalStart >= 0 && cvalLen >= 1 ? Boolean(bytes[cvalStart]) : false;
    return base;
  }

  if (type === MogrtControlType.Color) {
    if (cvalStart >= 0 && cvalLen >= 16) {
      base.defaultValue = [
        view.getFloat32(cvalStart, false),
        view.getFloat32(cvalStart + 4, false),
        view.getFloat32(cvalStart + 8, false),
      ];
    } else {
      base.defaultValue = [1, 1, 1];
    }
    return base;
  }

  if (type === MogrtControlType.Point2D || type === MogrtControlType.Point2DExt) {
    if (cvalStart >= 0 && cvalLen >= 16) {
      base.defaultValue = [
        view.getFloat64(cvalStart, false),
        view.getFloat64(cvalStart + 8, false),
      ];
    } else {
      base.defaultValue = [0.5, 0.5];
    }
    return base;
  }

  if (type === MogrtControlType.Text) {
    let fontInfo: Record<string, unknown> = {};
    for (const txt of rootUtf8) {
      if (txt.startsWith('{') && txt.includes('capPropFontEdit')) {
        try {
          fontInfo = JSON.parse(txt) as Record<string, unknown>;
          break;
        } catch {
          // ignore invalid JSON snippet
        }
      }
    }
    base.canEditFont = Boolean(fontInfo.capPropFontEdit);
    base.canEditFontSize = Boolean(fontInfo.capPropFontSizeEdit);
    base.canEditFontStyle = Boolean(fontInfo.capPropFontFauxStyleEdit);
    const nonIdUtf8 = rootUtf8.filter((s) => s !== id && !s.startsWith('{'));
    base.defaultValue = {
      text: nonIdUtf8[0] ?? '',
      fontFamily: String(fontInfo.fontEditValue ?? ''),
      fontSize: Number(fontInfo.fontSizeEditValue ?? 48),
      bold: Boolean(fontInfo.fontFSBoldValue),
      italic: Boolean(fontInfo.fontFSItalicValue),
      variant: fontInfo.fontFSAllCapsValue
        ? 'all_caps'
        : fontInfo.fontFSSmallCapsValue
          ? 'small_caps'
          : 'normal',
    };
    return base;
  }

  return base;
}

function isValidAsciiTag(tag: string): boolean {
  for (let i = 0; i < tag.length; i += 1) {
    const code = tag.charCodeAt(i);
    if (code < 0x20 || code > 0x7e) return false;
  }
  return true;
}

function bigintGcd(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

function reduceBigRationalToInt32(num: bigint, den: bigint): { scale: number; value: number } {
  if (den <= 0n || num <= 0n) return { scale: 1, value: 5 };
  const divisor = bigintGcd(num, den);
  let v = num / divisor;
  let s = den / divisor;
  if (s > BigInt(INT32_MAX) || v > BigInt(INT32_MAX)) {
    const seconds = Number(v) / Number(s);
    const targetScale = seconds > 1000 ? 100n : 1000n;
    const scaledVal = BigInt(Math.max(1, Math.round(seconds * Number(targetScale))));
    const g2 = bigintGcd(scaledVal, targetScale);
    v = scaledVal / g2;
    s = targetScale / g2;
    while (v > BigInt(INT32_MAX) && s > 1n) {
      v = (v + 1n) / 2n;
      s = (s + 1n) / 2n;
    }
    if (v > BigInt(INT32_MAX)) v = BigInt(INT32_MAX);
  }
  return { scale: Number(s), value: Number(v) };
}

function findNearestNtscRate(rawFps: number): { num: number; den: number; fps: number } | null {
  for (const target of NTSC_DROP_FPS_LIST) {
    if (Math.abs(rawFps - target) <= 0.0025) {
      const num = Math.round(target * 1.001) * 1000;
      return { num, den: 1001, fps: Number(target.toFixed(3)) };
    }
  }
  return null;
}

interface CifExtractResult {
  controls: MogrtControlDef[];
  capName: string;
}

function extractCifControlsAndCaption(
  bytes: Uint8Array,
  view: DataView,
  contentStart: number,
  contentEnd: number,
): CifExtractResult {
  const controls: MogrtControlDef[] = [];
  let capName = '';
  let cur = contentStart;
  while (cur + 8 <= contentEnd) {
    const cTag = readAsciiTag(bytes, cur);
    const cSz = view.getUint32(cur + 4, false);
    const cPayload = cur + 8;
    const cEnd = Math.min(contentEnd, cPayload + cSz);
    if (cTag === 'LIST' && cPayload + 4 <= cEnd) {
      const subType = readAsciiTag(bytes, cPayload);
      if (subType === 'CCtl') {
        const parsed = parseSingleAepCctl(bytes, view, cPayload + 4, cEnd, controls.length);
        if (parsed) controls.push(parsed);
      } else if (subType === 'CapS' || subType === 'CpS2') {
        const strs: string[] = [];
        collectUtf8ChunksRecursive(bytes, view, cPayload + 4, cEnd, strs);
        const meaningful = strs.find(
          (s) => s.length > 0 && s !== 'en_US' && s.toLowerCase() !== 'untitled',
        );
        if (meaningful && (!capName || subType === 'CapS')) {
          capName = meaningful;
        }
      }
    }
    const step = 8 + cSz + (cSz % 2);
    if (step <= 8) break;
    cur += step;
  }
  return { controls, capName };
}

export function extractAepControlsFromBytes(aepBytes: Uint8Array): MogrtControlDef[] {
  const view = new DataView(aepBytes.buffer, aepBytes.byteOffset, aepBytes.byteLength);
  const rankOrder: Record<string, number> = { CIF3: 3, CIF2: 2, CIFO: 1 };
  let bestScore = -1;
  let bestControls: MogrtControlDef[] = [];

  for (let i = 0; i + 12 <= aepBytes.length; i += 2) {
    if (
      aepBytes[i] !== 0x4c || // L
      aepBytes[i + 1] !== 0x49 || // I
      aepBytes[i + 2] !== 0x53 || // S
      aepBytes[i + 3] !== 0x54 // T
    ) {
      continue;
    }
    const sz = view.getUint32(i + 4, false);
    const listType = readAsciiTag(aepBytes, i + 8);
    const rank = rankOrder[listType] ?? 0;
    if (!rank || sz < 32 || i + 8 + sz > aepBytes.length) continue;

    const { controls } = extractCifControlsAndCaption(aepBytes, view, i + 12, i + 8 + sz);
    if (controls.length > 0) {
      const score = controls.length * 10 + rank;
      if (score > bestScore) {
        bestScore = score;
        bestControls = controls;
      }
    }
  }
  return bestControls;
}

interface RawAepCompCandidate {
  compId: number;
  itemType: number;
  compName: string;
  capName: string;
  hasCdta: boolean;
  width: number;
  height: number;
  stepNum: number;
  timeScale: number;
  durNum: number;
  durDen: number;
  cdtaFlags: number;
  fpsFixed16: number;
  controls: MogrtControlDef[];
  bestCifScore: number;
}

/**
 * Inspects an After Effects binary project (`.aep` RIFX chunk tree) to locate
 * the target capsule composition ID, item name, `cdta` geometry/timing, and
 * Essential Graphics `CIF3`/`CIF2`/`CIFO` controls.
 */
export function extractAepTargetCompFromBytes(
  aepBytes: Uint8Array,
  preferredCompId?: number,
): AepTargetCompInfo | null {
  if (!aepBytes || aepBytes.length < 12) return null;
  const rootSig = readAsciiTag(aepBytes, 0);
  if (rootSig !== 'RIFX' && rootSig !== 'LIST') return null;

  const view = new DataView(aepBytes.buffer, aepBytes.byteOffset, aepBytes.byteLength);
  const topSz = view.getUint32(4, false);
  const docEnd = Math.min(aepBytes.length, 8 + topSz);
  const rankOrder: Record<string, number> = { CIF3: 3, CIF2: 2, CIFO: 1 };
  const candidates: RawAepCompCandidate[] = [];

  const walk = (start: number, end: number, currentItem: RawAepCompCandidate | null, depthInItem: number): void => {
    let off = start;
    while (off + 8 <= end) {
      const tag = readAsciiTag(aepBytes, off);
      if (!isValidAsciiTag(tag)) break;
      const sz = view.getUint32(off + 4, false);
      const dataStart = off + 8;
      const dataEnd = Math.min(end, dataStart + sz);
      if (sz > end - dataStart) break;

      if (tag === 'LIST' && dataStart + 4 <= dataEnd) {
        const listType = readAsciiTag(aepBytes, dataStart);
        if (listType === 'Item') {
          const nextItem: RawAepCompCandidate = {
            compId: 0,
            itemType: 0,
            compName: '',
            capName: '',
            hasCdta: false,
            width: 0,
            height: 0,
            stepNum: 0,
            timeScale: 0,
            durNum: 0,
            durDen: 0,
            cdtaFlags: 0,
            fpsFixed16: 0,
            controls: [],
            bestCifScore: -1,
          };
          walk(dataStart + 4, dataEnd, nextItem, 0);
          if (nextItem.itemType === 4 && nextItem.compId > 0) {
            candidates.push(nextItem);
          }
        } else if (currentItem && (listType === 'CIF3' || listType === 'CIF2' || listType === 'CIFO')) {
          const rank = rankOrder[listType] ?? 0;
          const { controls, capName } = extractCifControlsAndCaption(aepBytes, view, dataStart + 4, dataEnd);
          const score = controls.length * 10 + rank;
          if (capName && (!currentItem.capName || rank >= 3)) {
            currentItem.capName = capName;
          }
          if (score > currentItem.bestCifScore && (controls.length > 0 || currentItem.bestCifScore < 0)) {
            currentItem.bestCifScore = score;
            if (controls.length > 0) {
              currentItem.controls = controls;
            }
          }
        } else {
          walk(dataStart + 4, dataEnd, currentItem, currentItem ? depthInItem + 1 : 0);
        }
      } else if (currentItem && depthInItem === 0) {
        if (tag === 'idta' && dataEnd - dataStart >= 24) {
          currentItem.itemType = view.getUint16(dataStart, false);
          currentItem.compId = view.getUint32(dataStart + 16, false);
        } else if (tag === 'Utf8' && currentItem.compName.length === 0) {
          currentItem.compName = decodeUtf8Slice(aepBytes, dataStart, dataEnd).replace(/\0+$/, '').trim();
        } else if (tag === 'cdta' && dataEnd - dataStart >= 160 && !currentItem.hasCdta) {
          currentItem.stepNum = view.getUint32(dataStart + 4, false);
          currentItem.timeScale = view.getUint32(dataStart + 8, false);
          currentItem.durNum = view.getInt32(dataStart + 44, false);
          currentItem.durDen = view.getUint32(dataStart + 48, false);
          currentItem.cdtaFlags = view.getUint32(dataStart + 136, false);
          currentItem.width = view.getUint16(dataStart + 140, false);
          currentItem.height = view.getUint16(dataStart + 142, false);
          currentItem.fpsFixed16 = view.getUint32(dataStart + 156, false) / 65536;
          currentItem.hasCdta = true;
        }
      }

      const step = 8 + sz + (sz % 2);
      if (step <= 8) break;
      off += step;
    }
  };

  walk(12, docEnd, null, 0);
  if (candidates.length === 0) return null;

  let chosen: RawAepCompCandidate | undefined;
  if (typeof preferredCompId === 'number' && Number.isFinite(preferredCompId) && preferredCompId > 0) {
    chosen = candidates.find((c) => c.compId === preferredCompId);
  }
  if (!chosen) {
    let bestScore = -1;
    for (const cand of candidates) {
      let score = cand.controls.length > 0 ? 1_000_000 + cand.controls.length * 1000 : 0;
      if (cand.hasCdta && cand.width > 0 && cand.height > 0) score += 500;
      if (cand.capName) score += 100;
      if ((cand.cdtaFlags & 0x0400) !== 0) score += 50;
      if (cand.compName.length > 0) score += 10;
      if (score >= bestScore) {
        bestScore = score;
        chosen = cand;
      }
    }
  }
  if (!chosen) return null;

  const compIdHex8 = (chosen.compId >>> 0).toString(16).padStart(8, '0');
  const width = chosen.width >= 16 ? chosen.width : 1920;
  const height = chosen.height >= 16 ? chosen.height : 1080;

  const ratioFps =
    chosen.stepNum > 0 && chosen.timeScale > 0 ? chosen.timeScale / chosen.stepNum : chosen.fpsFixed16;
  const rawFps =
    ratioFps > 0.01 && ratioFps <= 1000
      ? ratioFps
      : chosen.fpsFixed16 > 0.01 && chosen.fpsFixed16 <= 1000
        ? chosen.fpsFixed16
        : 30;

  const ntsc = findNearestNtscRate(rawFps);
  const isDropFrame = ntsc !== null;
  const frameRate = ntsc ? ntsc.fps : Number(rawFps.toFixed(3));
  const frameRateTicks = ntsc
    ? Math.round((TICKS_PER_SECOND * ntsc.den) / ntsc.num)
    : Math.max(1, Math.round(TICKS_PER_SECOND / rawFps));

  let durationFrames = 0;
  let durationScale = 1;
  let durationValue = 5;

  if (chosen.hasCdta && chosen.durNum > 0 && chosen.durDen > 0) {
    if (chosen.stepNum > 0 && chosen.durNum % chosen.stepNum === 0) {
      durationFrames = Math.max(1, chosen.durNum / chosen.stepNum);
      if (ntsc) {
        const reduced = reduceBigRationalToInt32(
          BigInt(durationFrames) * BigInt(ntsc.den),
          BigInt(ntsc.num),
        );
        durationScale = reduced.scale;
        durationValue = reduced.value;
      } else if (Math.abs(rawFps - Math.round(rawFps)) < 0.001 && chosen.timeScale % chosen.stepNum === 0) {
        const reduced = reduceBigRationalToInt32(
          BigInt(durationFrames),
          BigInt(Math.max(1, Math.round(rawFps))),
        );
        durationScale = reduced.scale;
        durationValue = reduced.value;
      } else {
        const reduced = reduceBigRationalToInt32(BigInt(chosen.durNum), BigInt(chosen.durDen));
        durationScale = reduced.scale;
        durationValue = reduced.value;
      }
    } else {
      const reduced = reduceBigRationalToInt32(BigInt(chosen.durNum), BigInt(chosen.durDen));
      durationScale = reduced.scale;
      durationValue = reduced.value;
      durationFrames = Math.max(1, Math.round((durationValue / durationScale) * rawFps));
    }
  } else {
    durationFrames = Math.max(1, Math.round(5 * frameRate));
  }

  const durationSeconds = durationValue / durationScale;
  const durationTicks = Math.max(1, Math.round(durationSeconds * TICKS_PER_SECOND));

  return {
    compId: chosen.compId,
    compIdHex8,
    sourceIdUuid: `${compIdHex8}-0000-0000-0000-000000000000`,
    compName: chosen.compName || chosen.capName || 'Comp 1',
    width,
    height,
    frameRate,
    frameRateTicks,
    durationSeconds,
    durationFrames,
    durationTicks,
    durationScale,
    durationValue,
    isDropFrame,
    controls: chosen.controls,
  };
}

export async function parseAegraphicBuffer(
  buffer: Buffer | Uint8Array,
  sourcePath: string,
): Promise<MogrtDefinition> {
  const zip = await JSZip.loadAsync(buffer);
  const aepName = Object.keys(zip.files).find((k) => k.toLowerCase().endsWith('.aep'));
  if (!aepName) {
    throw new Error(`Missing .aep inside .aegraphic: ${sourcePath}`);
  }
  const aepBytes = await zip.file(aepName)!.async('uint8array');
  const exportIdMatch = /_(\d+)_export\.aep$/i.exec(aepName);
  const preferredCompId = exportIdMatch ? Number(exportIdMatch[1]) : undefined;
  const targetComp = extractAepTargetCompFromBytes(aepBytes, preferredCompId);
  const controls =
    targetComp && targetComp.controls.length > 0
      ? targetComp.controls
      : extractAepControlsFromBytes(aepBytes);

  const normalized = sourcePath.replace(/\\/g, '/');
  const parts = normalized.split('/');
  const parentName = parts.length >= 2 ? parts[parts.length - 2] : '';
  const capsuleId = UUID_RE.test(parentName) ? parentName : '';
  const capsuleName = sourcePath
    .replace(/^.*[\\\/]/, '')
    .replace(/\.(aegraphic|mogrt)$/i, '')
    .trim();

  return {
    schemaVersion: CURRENT_MOGRT_DEFINITION_SCHEMA_VERSION,
    key: capsuleId || capsuleName,
    capsuleId,
    capsuleName,
    sourcePath,
    width: targetComp?.width ?? 1920,
    height: targetComp?.height ?? 1080,
    durationSeconds: targetComp?.durationSeconds ?? 5,
    frameRate: targetComp?.frameRate ?? 30,
    hasAudio: false,
    controls,
    usedFonts: [],
    hasThumbPng: false,
    hasThumbMp4: false,
  };
}

export async function parseMogrtFile(filePath: string): Promise<MogrtDefinition> {
  const fs = getNodeModule('fs');
  const buf = await fs.promises.readFile(filePath);
  return parseMogrtBuffer(buf, filePath);
}

export async function parseAegraphicFile(filePath: string): Promise<MogrtDefinition> {
  const fs = getNodeModule('fs');
  const buf = await fs.promises.readFile(filePath);
  return parseAegraphicBuffer(buf, filePath);
}

export async function extractMogrtThumbnails(
  buffer: Buffer | Uint8Array,
): Promise<{ thumbPng: Buffer | null; thumbMp4: Buffer | null }> {
  const zip = await JSZip.loadAsync(buffer);
  const pngEntry = zip.file('thumb.png');
  const mp4Entry = zip.file('thumb.mp4');
  return {
    thumbPng: pngEntry ? await pngEntry.async('nodebuffer') : null,
    thumbMp4: mp4Entry ? await mp4Entry.async('nodebuffer') : null,
  };
}
