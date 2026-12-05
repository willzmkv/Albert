import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONCIERGE_COMMAND_SHORTCUT,
  DEFAULT_CONCIERGE_SHORTCUT,
  formatShortcutFromEvent,
  matchesShortcutEvent,
  parseShortcutString,
  resolveEffectiveShortcut,
} from '../src/shared/shortcuts';

describe('shared/shortcuts', () => {
  it('uses safe defaults that do not conflict with Premiere Ctrl+K', () => {
    expect(DEFAULT_CONCIERGE_SHORTCUT).toBe('Ctrl+Alt+K');
    expect(DEFAULT_CONCIERGE_COMMAND_SHORTCUT).toBe('Ctrl+Shift+P');
    expect(matchesShortcutEvent({ ctrlKey: true, key: 'k', code: 'KeyK' }, DEFAULT_CONCIERGE_SHORTCUT)).toBe(false);
    expect(
      matchesShortcutEvent(
        { ctrlKey: true, altKey: true, key: 'k', code: 'KeyK' },
        DEFAULT_CONCIERGE_SHORTCUT,
      ),
    ).toBe(true);
  });

  it('parses, canonicalizes, formats events (using e.code fallback for AltGr/Windows), and rejects unsafe single keys', () => {
    expect(parseShortcutString('ctrl + shift + space')?.canonical).toBe('Ctrl+Shift+Space');
    expect(parseShortcutString('f4')?.canonical).toBe('F4');
    expect(parseShortcutString('k')).toBeNull();
    expect(parseShortcutString('Shift+A')).toBeNull();
    expect(parseShortcutString('Escape')).toBeNull();

    // Even if AltGr/Ctrl+Alt alters event.key on Windows ABNT2, e.code KeyK matches cleanly
    expect(
      matchesShortcutEvent(
        { ctrlKey: true, altKey: true, key: 'Dead', code: 'KeyK' },
        'Ctrl+Alt+K',
      ),
    ).toBe(true);

    expect(formatShortcutFromEvent({ key: 'Escape' })).toEqual({ cancel: true });
    expect(formatShortcutFromEvent({ key: 'Control', ctrlKey: true })).toBeNull();
    expect(
      formatShortcutFromEvent({ ctrlKey: true, altKey: true, key: 'Space', code: 'Space' }),
    ).toEqual({ shortcut: 'Ctrl+Alt+Space' });

    expect(resolveEffectiveShortcut('bad', DEFAULT_CONCIERGE_SHORTCUT)).toBe('Ctrl+Alt+K');
    expect(resolveEffectiveShortcut('alt + f', DEFAULT_CONCIERGE_SHORTCUT)).toBe('Alt+F');
  });
});
