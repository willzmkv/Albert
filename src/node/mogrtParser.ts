import JSZip from 'jszip';
import { MogrtControlType, type MogrtControlDef, type MogrtDefinition } from '../shared/types';
import { getNodeModule } from './fsBridge';

const TICKS_PER_SECOND = 254016000000;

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
      const max = Math.max(Number(val[1]) || 0, Number(val[2]) || 0, Number(val[3]) || 0);
      const div = max > 1 ? 255 : 1;
      return [(Number(val[1]) || 0) / div, (Number(val[2]) || 0) / div, (Number(val[3]) || 0) / div];
    }
    if (val.length >= 3) {
      const max = Math.max(Number(val[0]) || 0, Number(val[1]) || 0, Number(val[2]) || 0);
      const div = max > 1 ? 255 : 1;
      return [(Number(val[0]) || 0) / div, (Number(val[1]) || 0) / div, (Number(val[2]) || 0) / div];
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

  if (type === MogrtControlType.Slider) {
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
    const items = Array.isArray(raw.items) ? raw.items : [];
    base.options = items.map((it) => readLocalizedString(it) || String(it));
    base.defaultValue = typeof raw.value === 'number' ? raw.value + 1 : 1;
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

export async function parseMogrtFile(filePath: string): Promise<MogrtDefinition> {
  const fs = getNodeModule('fs');
  const buf = await fs.promises.readFile(filePath);
  return parseMogrtBuffer(buf, filePath);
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
