import JSZip from 'jszip';
import { MogrtControlType, type MogrtControlDef } from '../shared/types';
import { getNodeBuffer, getNodeModule } from './fsBridge';
import { parseAegraphicBuffer } from './mogrtParser';

const TICKS_PER_SECOND = 254016000000;
const DEFAULT_WIDTH = 1920;
const DEFAULT_HEIGHT = 1080;
const DEFAULT_FRAME_RATE = 30;
const DEFAULT_DURATION_SECONDS = 5;
const MAX_DURATION_SECONDS = 86400;
const MIN_DIMENSION = 16;
const MIN_FRAME_RATE = 0.01;
const MAX_FRAME_RATE = 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  const lines = reportText.split(/\r?\n/);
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

async function readExportReportCompName(aeBuf: Buffer | Uint8Array): Promise<string> {
  try {
    const zip = await JSZip.loadAsync(aeBuf);
    const reportKey = Object.keys(zip.files).find(
      (k) => !zip.files[k].dir && /(?:^|[\\/])[^\\/]*_exportReport\.txt$/i.test(k),
    );
    if (!reportKey) return '';
    const raw = await zip.file(reportKey)!.async('nodebuffer');
    let text: string;
    if (raw.length >= 2 && raw[0] === 0xff && raw[1] === 0xfe) {
      text = raw.subarray(2).toString('utf16le');
    } else {
      text = raw.toString('utf8').replace(/^\uFEFF/, '');
    }
    return extractCollectedCompNameFromReport(text);
  } catch {
    return '';
  }
}

function mapControlToClientControl(ctrl: MogrtControlDef): Record<string, unknown> {
  const uiName = makeLocalizedStrDb(ctrl.name);
  const base: Record<string, unknown> = {
    id: ctrl.id,
    name: ctrl.name,
    type: ctrl.type,
    uiName,
  };

  if (ctrl.type === MogrtControlType.Group) {
    base.children = Array.isArray(ctrl.childrenIds) ? ctrl.childrenIds.map(String) : [];
    return base;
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

    base.value = makeLocalizedStrDb(textStr);
    base.fonteditinfo = {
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
    return base;
  }

  if (ctrl.type === MogrtControlType.Slider || ctrl.type === MogrtControlType.Angle) {
    base.value =
      typeof ctrl.defaultValue === 'number' && Number.isFinite(ctrl.defaultValue)
        ? ctrl.defaultValue
        : 0;
    if (typeof ctrl.sliderMin === 'number' && Number.isFinite(ctrl.sliderMin)) {
      base.min = ctrl.sliderMin;
    }
    if (typeof ctrl.sliderMax === 'number' && Number.isFinite(ctrl.sliderMax)) {
      base.max = ctrl.sliderMax;
    }
    return base;
  }

  if (ctrl.type === MogrtControlType.Checkbox) {
    base.value = Boolean(ctrl.defaultValue);
    return base;
  }

  if (ctrl.type === MogrtControlType.Color) {
    if (Array.isArray(ctrl.defaultValue) && ctrl.defaultValue.length >= 3) {
      const c0 = finiteOr(ctrl.defaultValue[0], 0);
      const c1 = finiteOr(ctrl.defaultValue[1], 0);
      const c2 = finiteOr(ctrl.defaultValue[2], 0);
      if (ctrl.defaultValue.length === 4) {
        const c3 = finiteOr(ctrl.defaultValue[3], 1);
        const max4 = Math.max(c0, c1, c2, c3);
        if (max4 > 1) {
          // Normalize 0..255 [A, R, G, B] into 0..1 [R, G, B, A] expected by definition.json
          base.value = [clamp01(c1 / 255), clamp01(c2 / 255), clamp01(c3 / 255), clamp01(c0 / 255, 1)];
        } else {
          base.value = [clamp01(c0), clamp01(c1), clamp01(c2), clamp01(c3, 1)];
        }
      } else {
        const max3 = Math.max(c0, c1, c2);
        const div = max3 > 1 && max3 <= 255 ? 255 : 1;
        base.value = [clamp01(c0 / div), clamp01(c1 / div), clamp01(c2 / div), 1];
      }
    } else {
      base.value = [1, 1, 1, 1];
    }
    return base;
  }

  if (ctrl.type === MogrtControlType.Dropdown) {
    const options = Array.isArray(ctrl.options) ? ctrl.options : [];
    base.menucontent = options.map((opt) => makeLocalizedStrDb(String(opt)));
    const maxOpt = Math.max(1, options.length);
    const rawNum =
      typeof ctrl.defaultValue === 'number' && Number.isFinite(ctrl.defaultValue)
        ? Math.round(ctrl.defaultValue)
        : 1;
    base.value = Math.max(1, Math.min(maxOpt, rawNum));
    return base;
  }

  if (ctrl.type === MogrtControlType.Point2D || ctrl.type === MogrtControlType.Point2DExt) {
    if (Array.isArray(ctrl.defaultValue) && ctrl.defaultValue.length >= 2) {
      base.value = [finiteOr(ctrl.defaultValue[0], 0), finiteOr(ctrl.defaultValue[1], 0)];
    } else if (ctrl.defaultValue && typeof ctrl.defaultValue === 'object') {
      const pt = ctrl.defaultValue as { x?: unknown; y?: unknown };
      base.value = [finiteOr(pt.x, 0), finiteOr(pt.y, 0)];
    } else {
      base.value = [0.5, 0.5];
    }
    return base;
  }

  if (ctrl.type === MogrtControlType.Comment) {
    const commentStr =
      typeof ctrl.comment === 'string' && ctrl.comment.length > 0
        ? ctrl.comment
        : typeof ctrl.defaultValue === 'string'
          ? ctrl.defaultValue
          : '';
    base.value = makeLocalizedStrDb(commentStr);
    return base;
  }

  base.value = ctrl.defaultValue ?? null;
  return base;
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

async function isValidCachedMogrt(targetPath: string): Promise<boolean> {
  const fs = getNodeModule('fs');
  if (!fs.existsSync(targetPath)) return false;
  try {
    const stat = fs.statSync(targetPath);
    if (!stat.isFile() || stat.size <= 0) return false;
    const buf = await fs.promises.readFile(targetPath);
    const zip = await JSZip.loadAsync(buf);
    const defEntry = zip.file('definition.json');
    const aeEntry = zip.file('project.aegraphic');
    if (!defEntry || !aeEntry) return false;
    const aeBytes = await aeEntry.async('uint8array');
    if (aeBytes.length === 0) return false;
    const defRaw = await defEntry.async('string');
    const defJson = JSON.parse(defRaw) as {
      capsuleID?: unknown;
      capsuleName?: unknown;
      sourceInfoLocalized?: unknown;
    };
    return (
      typeof defJson === 'object' &&
      defJson !== null &&
      typeof defJson.capsuleID === 'string' &&
      defJson.capsuleID.length > 0 &&
      typeof defJson.capsuleName === 'string' &&
      typeof defJson.sourceInfoLocalized === 'object' &&
      defJson.sourceInfoLocalized !== null
    );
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

  const width = clampDimension(opts.width, DEFAULT_WIDTH);
  const height = clampDimension(opts.height, DEFAULT_HEIGHT);
  const frameRate = clampFrameRate(opts.frameRate);
  const durationSeconds = clampDurationSeconds(opts.durationSeconds);
  const ticksPerFrame = Math.max(1, Math.round(TICKS_PER_SECOND / frameRate));
  const durationValue = Math.max(1, Math.round(durationSeconds * TICKS_PER_SECOND));

  const explicitClipName = typeof opts.clipName === 'string' ? opts.clipName.trim() : '';
  const fileBaseName = aePath
    .replace(/^.*[\\\/]/, '')
    .replace(/\.(aegraphic|mogrt)$/i, '')
    .trim();
  const normalizedAePath = aePath.replace(/\\/g, '/').toLowerCase();

  const cacheSeed = [
    'pkg-v1',
    normalizedAePath,
    String(stat.size),
    String(Math.round(stat.mtimeMs)),
    `${width}x${height}`,
    String(ticksPerFrame),
    String(durationValue),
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
    const reportCompName = await readExportReportCompName(aeBuf);

    const preferredFileBase =
      parsedAe.capsuleName && parsedAe.capsuleName.toLowerCase() !== 'project'
        ? parsedAe.capsuleName
        : '';
    const capsuleName =
      explicitClipName || preferredFileBase || reportCompName || parsedAe.capsuleName || 'Motion Graphic';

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

    const definition = {
      apiVersion: '2.2',
      authorApp: 'aefx',
      capsuleID: capsuleId,
      capsuleName,
      capsuleNameLocalized: makeLocalizedStrDb(capsuleName),
      usedFonts: Array.from(usedFontsSet),
      sourceInfoLocalized: {
        en_US: {
          duration: {
            scale: TICKS_PER_SECOND,
            value: durationValue,
          },
          framerate: {
            ticksperframe: ticksPerFrame,
          },
          framesize: {
            size: {
              x: width,
              y: height,
            },
          },
          hasaudio: false,
        },
      },
      clientControls: parsedAe.controls.map(mapControlToClientControl),
    };

    const outZip = new JSZip();
    outZip.file('definition.json', JSON.stringify(definition, null, 2), { compression: 'DEFLATE' });
    outZip.file('project.aegraphic', aeBuf, { compression: 'STORE' });
    const outBuf = await outZip.generateAsync({ type: 'nodebuffer' });

    writeAtomicBinary(targetPath, NodeBuffer.isBuffer(outBuf) ? outBuf : NodeBuffer.from(outBuf));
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
