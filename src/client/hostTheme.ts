interface CepColor {
  red: number;
  green: number;
  blue: number;
}

export interface HostSkinInfo {
  baseFontFamily?: string;
  baseFontSize?: number;
  panelBackgroundColor?: { color?: CepColor };
}

export interface HostThemeTokens {
  '--bg-base': string;
  '--bg-panel': string;
  '--bg-elevated': string;
  '--bg-hover': string;
  '--bg-input': string;
  '--font-ui'?: string;
}

const THEME_EVENT = 'com.adobe.csxs.events.ThemeColorChanged';
const FALLBACK_FONTS = "'Segoe UI', system-ui, -apple-system, sans-serif";

function channel(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function toHex({ red, green, blue }: CepColor): string {
  return `#${[red, green, blue]
    .map((c) => channel(c).toString(16).padStart(2, '0'))
    .join('')}`;
}

function shift(color: CepColor, delta: number): CepColor {
  return { red: color.red + delta, green: color.green + delta, blue: color.blue + delta };
}

function scale(color: CepColor, factor: number): CepColor {
  return { red: color.red * factor, green: color.green * factor, blue: color.blue * factor };
}

function luminance({ red, green, blue }: CepColor): number {
  return (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255;
}

/**
 * Maps Premiere's appSkinInfo to Albert's layered dark tokens. Returns null when the host
 * theme is light: Albert's panels are dark-only, so we keep the built-in palette instead.
 */
export function deriveHostThemeTokens(skin: HostSkinInfo | null | undefined): HostThemeTokens | null {
  const panel = skin?.panelBackgroundColor?.color;
  if (!panel || ![panel.red, panel.green, panel.blue].every(Number.isFinite)) return null;
  if (luminance(panel) > 0.45) return null;

  const tokens: HostThemeTokens = {
    '--bg-base': toHex(scale(panel, 0.83)),
    '--bg-panel': toHex(panel),
    '--bg-elevated': toHex(shift(panel, 14)),
    '--bg-hover': toHex(shift(panel, 26)),
    '--bg-input': toHex(scale(panel, 0.68)),
  };
  const family = skin?.baseFontFamily?.trim();
  if (family) tokens['--font-ui'] = `'${family.replace(/'/g, '')}', ${FALLBACK_FONTS}`;
  return tokens;
}

interface CepHostRuntime {
  getHostEnvironment?: () => string;
  addEventListener?: (type: string, listener: () => void) => void;
}

function readSkin(cep: CepHostRuntime): HostSkinInfo | null {
  try {
    const raw = cep.getHostEnvironment?.();
    if (!raw) return null;
    return (JSON.parse(raw) as { appSkinInfo?: HostSkinInfo }).appSkinInfo ?? null;
  } catch {
    return null;
  }
}

function applyTokens(root: HTMLElement, tokens: HostThemeTokens | null): void {
  const names: Array<keyof HostThemeTokens> = [
    '--bg-base',
    '--bg-panel',
    '--bg-elevated',
    '--bg-hover',
    '--bg-input',
    '--font-ui',
  ];
  for (const name of names) {
    const value = tokens?.[name];
    if (value) root.style.setProperty(name, value);
    else root.style.removeProperty(name);
  }
}

/** Syncs Albert's CSS tokens with the Premiere skin and follows live theme changes. No-op outside CEP. */
export function initHostTheme(): void {
  if (typeof document === 'undefined') return;
  const cep = (globalThis as { __adobe_cep__?: CepHostRuntime }).__adobe_cep__;
  if (!cep) return;
  const sync = () => applyTokens(document.documentElement, deriveHostThemeTokens(readSkin(cep)));
  sync();
  try {
    cep.addEventListener?.(THEME_EVENT, sync);
  } catch {
    // Theme sync is cosmetic; ignore hosts that reject the listener.
  }
}
