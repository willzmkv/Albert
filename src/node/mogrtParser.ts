import JSZip from 'jszip';
import {
  CURRENT_MOGRT_DEFINITION_SCHEMA_VERSION,
  MogrtControlType,
  type MogrtControlDef,
  type MogrtDefinition,
} from '../shared/types';
import { getNodeModule } from './fsBridge';

const TICKS_PER_SECOND = 254016000000;
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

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

function extractControl(raw: Record<string, unknown>, index: number): MogrtControlDef {
  const type = Number(raw.type) as MogrtControlType;
  const name = readLocalizedString(raw.uiName) || String(raw.name ?? `Control ${index + 1}`);
  const id = String(raw.id ?? index);

  const base: MogrtControlDef = {
    id,
    index,
    type,
    name,
    defaultValue: raw.value,
  };

  if (type === MogrtControlType.Group) {
    base.childrenIds = Array.isArray(raw.children) ? raw.children.map(String) : [];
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

  const rawJson = await defFile.async('string');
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

  const usedFonts = Array.isArray(parsed.usedFonts) ? parsed.usedFonts.map(String) : [];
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
  let name = '';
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
      if (listType === 'CpS2' && !name) {
        const strs: string[] = [];
        collectUtf8ChunksRecursive(bytes, view, pStart + 4, pEnd, strs);
        if (strs[0]) name = strs[0];
      } else if (listType === 'CapS') {
        const strs: string[] = [];
        collectUtf8ChunksRecursive(bytes, view, pStart + 4, pEnd, strs);
        if (!name && strs[0]) name = strs[0];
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

  if (!name) return null;
  const base: MogrtControlDef = { id, index, type, name, defaultValue: null };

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

  if (type === MogrtControlType.Slider || type === MogrtControlType.Angle) {
    base.sliderMin = sliderMin;
    base.sliderMax = sliderMax;
    base.defaultValue = cvalStart >= 0 && cvalLen >= 8 ? view.getFloat64(cvalStart, false) : 0;
    base.isDuration = name === 'Duration';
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

function extractBestAepControls(aepBytes: Uint8Array): MogrtControlDef[] {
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

    const end = i + 8 + sz;
    const controls: MogrtControlDef[] = [];
    let cur = i + 12;
    while (cur + 8 <= end) {
      const cTag = readAsciiTag(aepBytes, cur);
      const cSz = view.getUint32(cur + 4, false);
      const cEnd = Math.min(end, cur + 8 + cSz);
      if (cTag === 'LIST' && cur + 12 <= cEnd && readAsciiTag(aepBytes, cur + 8) === 'CCtl') {
        const parsed = parseSingleAepCctl(aepBytes, view, cur + 12, cEnd, controls.length);
        if (parsed) controls.push(parsed);
      }
      const step = 8 + cSz + (cSz % 2);
      if (step <= 8) break;
      cur += step;
    }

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
  const controls = extractBestAepControls(aepBytes);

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
    width: 1920,
    height: 1080,
    durationSeconds: 5,
    frameRate: 30,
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
