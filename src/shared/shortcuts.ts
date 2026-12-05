export const DEFAULT_CONCIERGE_SHORTCUT = 'Ctrl+Alt+K';
export const DEFAULT_CONCIERGE_COMMAND_SHORTCUT = 'Ctrl+Shift+P';

export interface ParsedShortcut {
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  key: string;
  canonical: string;
}

export interface ShortcutKeyEventLike {
  key?: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}

const MODIFIER_ONLY_KEYS = new Set([
  'control',
  'ctrl',
  'shift',
  'alt',
  'altgraph',
  'meta',
  'os',
  'super',
]);

const UNSAFE_UNMODIFIED_KEYS = new Set([
  'Escape',
  'Enter',
  'Tab',
  'Backspace',
  'Delete',
  'Space',
]);

const FUNCTION_KEY_RE = /^F([1-9]|1[0-2])$/i;

function normalizeKeyName(rawKey: string | undefined, code?: string): string {
  if (code) {
    if (/^Key([A-Z])$/.test(code)) {
      return code.slice(3).toUpperCase();
    }
    if (/^Digit([0-9])$/.test(code)) {
      return code.slice(5);
    }
    if (/^Numpad([0-9])$/.test(code)) {
      return `Num${code.slice(6)}`;
    }
    if (code === 'Space') return 'Space';
    if (code === 'Semicolon') return ';';
    if (code === 'Comma') return ',';
    if (code === 'Period') return '.';
    if (code === 'Slash') return '/';
    if (code === 'Backslash') return '\\';
    if (code === 'BracketLeft') return '[';
    if (code === 'BracketRight') return ']';
    if (code === 'Minus') return '-';
    if (code === 'Equal') return '=';
    if (code === 'Backquote') return '`';
    if (FUNCTION_KEY_RE.test(code)) return code.toUpperCase();
  }

  const trimmed = String(rawKey ?? '').trim();
  if (!trimmed && rawKey === ' ') return 'Space';
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  if (MODIFIER_ONLY_KEYS.has(lower)) return '';
  if (lower === ' ' || lower === 'space' || lower === 'spacebar') return 'Space';
  if (lower === 'esc' || lower === 'escape') return 'Escape';
  if (FUNCTION_KEY_RE.test(trimmed)) return trimmed.toUpperCase();
  if (trimmed.length === 1) return trimmed.toUpperCase();
  return trimmed[0].toUpperCase() + trimmed.slice(1);
}

function buildCanonical(ctrl: boolean, shift: boolean, alt: boolean, key: string): string {
  const parts: string[] = [];
  if (ctrl) parts.push('Ctrl');
  if (shift) parts.push('Shift');
  if (alt) parts.push('Alt');
  parts.push(key);
  return parts.join('+');
}

export function parseShortcutString(raw: string | null | undefined): ParsedShortcut | null {
  const clean = String(raw ?? '').trim();
  if (!clean) return null;

  const rawParts = clean.split('+').map((p) => p.trim()).filter(Boolean);
  if (rawParts.length === 0) return null;

  let ctrl = false;
  let shift = false;
  let alt = false;
  let mainKey = '';

  for (const part of rawParts) {
    const low = part.toLowerCase();
    if (low === 'ctrl' || low === 'control' || low === 'cmd' || low === 'meta') {
      ctrl = true;
    } else if (low === 'shift') {
      shift = true;
    } else if (low === 'alt' || low === 'option') {
      alt = true;
    } else {
      if (mainKey) return null;
      mainKey = normalizeKeyName(part);
    }
  }

  if (!mainKey) return null;
  const isFnKey = FUNCTION_KEY_RE.test(mainKey);
  if (!ctrl && !alt) {
    // Disallow bare letters, bare Shift+letters, Escape, Space, Enter, etc.
    if (!isFnKey) return null;
  }
  if (!ctrl && !alt && UNSAFE_UNMODIFIED_KEYS.has(mainKey)) return null;

  return {
    ctrl,
    shift,
    alt,
    key: mainKey,
    canonical: buildCanonical(ctrl, shift, alt, mainKey),
  };
}

export function resolveEffectiveShortcut(
  raw: string | null | undefined,
  fallback: string,
): string {
  const parsed = parseShortcutString(raw);
  return parsed ? parsed.canonical : fallback;
}

export function formatShortcutFromEvent(
  e: ShortcutKeyEventLike,
): { shortcut: string } | { cancel: true } | null {
  const key = normalizeKeyName(e.key, e.code);
  if (!key) return null;
  if (key === 'Escape') return { cancel: true };

  const ctrl = Boolean(e.ctrlKey || e.metaKey);
  const shift = Boolean(e.shiftKey);
  const alt = Boolean(e.altKey);
  const candidate = buildCanonical(ctrl, shift, alt, key);
  const parsed = parseShortcutString(candidate);
  if (!parsed) return null;
  return { shortcut: parsed.canonical };
}

export function matchesShortcutEvent(
  e: ShortcutKeyEventLike,
  shortcutRaw: string | null | undefined,
): boolean {
  const parsed = parseShortcutString(shortcutRaw);
  if (!parsed) return false;
  const ctrl = Boolean(e.ctrlKey || e.metaKey);
  const shift = Boolean(e.shiftKey);
  const alt = Boolean(e.altKey);
  if (ctrl !== parsed.ctrl || shift !== parsed.shift || alt !== parsed.alt) {
    return false;
  }
  const evKey = normalizeKeyName(e.key, e.code);
  return evKey === parsed.key;
}
