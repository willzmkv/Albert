export interface RgbColorBytes {
  r: number;
  g: number;
  b: number;
}

export interface HsvColor {
  /** Hue angle in degrees `[0, 360)`. */
  h: number;
  /** Saturation fraction `[0, 1]`. */
  s: number;
  /** Value (brightness) fraction `[0, 1]`. */
  v: number;
}

export const SOLID_COLOR_PRESETS: readonly string[] = [
  '#000000',
  '#ffffff',
  '#18181b',
  '#808080',
  '#245b84',
  '#3d8bff',
  '#00b140',
  '#0047bb',
  '#ef4444',
  '#f6c453',
];

export function clampColorByte(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(255, Math.round(value)));
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

/**
 * Normalizes 3-digit or 6-digit hex strings (`#rgb`, `rgb`, `#rrggbb`, `rrggbb`)
 * into lowercase `#rrggbb`, or returns `null` when invalid.
 */
export function normalizeHexColor(raw?: string): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const six = /^#?([0-9a-fA-F]{6})$/.exec(trimmed);
  if (six) {
    return `#${six[1].toLowerCase()}`;
  }
  const three = /^#?([0-9a-fA-F]{3})$/.exec(trimmed);
  if (three) {
    const [r, g, b] = three[1].toLowerCase().split('');
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return null;
}

export function hexToRgbBytes(hex?: string): RgbColorBytes {
  const norm = normalizeHexColor(hex) ?? '#000000';
  return {
    r: clampColorByte(parseInt(norm.slice(1, 3), 16)),
    g: clampColorByte(parseInt(norm.slice(3, 5), 16)),
    b: clampColorByte(parseInt(norm.slice(5, 7), 16)),
  };
}

export function rgbBytesToHex(r: number, g: number, b: number): string {
  const toHex = (v: number) => clampColorByte(v).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function rgbToHsv(r: number, g: number, b: number): HsvColor {
  const rn = clampColorByte(r) / 255;
  const gn = clampColorByte(g) / 255;
  const bn = clampColorByte(b) / 255;

  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;

  let h = 0;
  if (delta !== 0) {
    if (max === rn) {
      h = 60 * (((gn - bn) / delta) % 6);
    } else if (max === gn) {
      h = 60 * ((bn - rn) / delta + 2);
    } else {
      h = 60 * ((rn - gn) / delta + 4);
    }
    if (h < 0) h += 360;
  }

  const s = max === 0 ? 0 : delta / max;
  return { h, s, v: max };
}

export function hsvToRgb(h: number, s: number, v: number): RgbColorBytes {
  const hue = Number.isFinite(h) ? ((h % 360) + 360) % 360 : 0;
  const sat = clampUnit(s);
  const val = clampUnit(v);

  const c = val * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = val - c;

  let rp = 0;
  let gp = 0;
  let bp = 0;
  if (hue < 60) {
    rp = c; gp = x; bp = 0;
  } else if (hue < 120) {
    rp = x; gp = c; bp = 0;
  } else if (hue < 180) {
    rp = 0; gp = c; bp = x;
  } else if (hue < 240) {
    rp = 0; gp = x; bp = c;
  } else if (hue < 300) {
    rp = x; gp = 0; bp = c;
  } else {
    rp = c; gp = 0; bp = x;
  }

  return {
    r: clampColorByte((rp + m) * 255),
    g: clampColorByte((gp + m) * 255),
    b: clampColorByte((bp + m) * 255),
  };
}

export function mapNormalizedPointToPixel(
  nx: number,
  ny: number,
  width: number,
  height: number,
): { x: number; y: number } {
  const safeW = Number.isFinite(width) && width > 0 ? Math.floor(width) : 1;
  const safeH = Number.isFinite(height) && height > 0 ? Math.floor(height) : 1;
  const clampedNx = clampUnit(nx);
  const clampedNy = clampUnit(ny);
  return {
    x: Math.min(safeW - 1, Math.max(0, Math.floor(clampedNx * safeW))),
    y: Math.min(safeH - 1, Math.max(0, Math.floor(clampedNy * safeH))),
  };
}
