import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readZipEntrySync } from '../src/node/zipEntry';

describe('readZipEntrySync', () => {
  const definition = JSON.stringify({ capsuleName: 'Título de Introdução 😀', filler: 'x'.repeat(5000) });
  let dir = '';
  const write = (name: string, data: Uint8Array) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, data);
    return file;
  };
  const zip = (compression: 'STORE' | 'DEFLATE', comment = '') => {
    const z = new JSZip();
    z.file('project.aegraphic', new Uint8Array(3000).fill(7));
    z.file('definition.json', definition);
    return z.generateAsync({ type: 'uint8array', compression, comment });
  };

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-zip-'));
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('reads stored and compressed entries, with a zip comment and an accented path', async () => {
    for (const mode of ['STORE', 'DEFLATE'] as const) {
      const file = write(`Área de trabalho ${mode}.mogrt`, await zip(mode, 'a comment at the end'));
      expect(readZipEntrySync(file, 'definition.json')).toBe(definition);
      expect(readZipEntrySync(file, 'missing.json')).toBeNull();
    }
  });

  it('returns null for files it cannot read', async () => {
    const whole = await zip('DEFLATE');
    expect(readZipEntrySync(path.join(dir, 'nowhere.mogrt'), 'definition.json')).toBeNull();
    expect(readZipEntrySync(write('empty.mogrt', new Uint8Array(0)), 'definition.json')).toBeNull();
    expect(readZipEntrySync(write('cut.mogrt', whole.subarray(0, whole.length / 2)), 'definition.json')).toBeNull();
    expect(readZipEntrySync(write('head.mogrt', whole.subarray(500)), 'definition.json')).toBeNull();
  });
});
