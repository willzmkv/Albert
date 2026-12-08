import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { cepPathToFs } from '../src/shared/cepPaths';
import { readInstalledAlbertVersion } from '../src/node/updaterStore';

describe('cepPathToFs', () => {
  it('converts the file URL CEP returns for the extension dir into a Windows path', () => {
    expect(
      cepPathToFs('file:///C:/Users/me/AppData/Roaming/Adobe/CEP/extensions/com.albert.premiere'),
    ).toBe('C:/Users/me/AppData/Roaming/Adobe/CEP/extensions/com.albert.premiere');
  });

  it('decodes escapes and keeps POSIX roots', () => {
    expect(cepPathToFs('file:///Users/me/My%20Ext')).toBe('/Users/me/My Ext');
    expect(cepPathToFs('file://localhost/C:/a%20b')).toBe('C:/a b');
  });

  it('leaves plain paths untouched and trims whitespace', () => {
    expect(cepPathToFs('  C:\ext\albert ')).toBe('C:\ext\albert');
    expect(cepPathToFs('')).toBe('');
  });

  it('survives a malformed escape sequence', () => {
    expect(cepPathToFs('file:///C:/bad%E0%A4%A')).toBe('C:/bad%E0%A4%A');
  });
});

describe('readInstalledAlbertVersion with a CEP file URL', () => {
  const g = globalThis as { __adobe_cep__?: unknown };
  afterEach(() => {
    delete g.__adobe_cep__;
  });

  it('reads the real version instead of falling back to 1.0.0', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-ext-'));
    try {
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version: '9.8.7' }));
      g.__adobe_cep__ = { getSystemPath: () => pathToFileURL(dir).href };
      expect(readInstalledAlbertVersion()).toBe('9.8.7');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
