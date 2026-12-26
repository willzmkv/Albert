import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Runs the real UXP plugin against a fake file system and a fake local server, counting folder reads. */
function startPlugin(server: { up: boolean }) {
  const reads = { queue: 0 };
  const folder = (nativePath: string): Record<string, unknown> => ({
    isFolder: true,
    nativePath,
    name: nativePath.split(/[\\/]/).pop(),
    getEntries: async () => {
      if (/queue$/.test(nativePath)) reads.queue += 1;
      return [];
    },
    createFolder: async (name: string) => folder(`${nativePath}\\${name}`),
    createFile: async (name: string) => file(`${nativePath}\\${name}`),
    getEntry: async (name: string) => (name.includes('.') ? file(`${nativePath}\\${name}`) : folder(`${nativePath}\\${name}`)),
  });
  const file = (nativePath: string): Record<string, unknown> => ({
    isFolder: false,
    nativePath,
    name: nativePath.split(/[\\/]/).pop(),
    read: async () => (nativePath.endsWith('endpoint.json') ? JSON.stringify({ port: 4111, token: 't', pid: 1 }) : ''),
    write: async () => undefined,
    delete: async () => undefined,
    moveTo: async () => undefined,
    renameTo: async () => undefined,
  });
  const byUrl = async (url: string) => {
    const p = decodeURI(url.replace(/^file:\/\/\/?/, '')).replace(/\//g, '\\');
    return /\.json/.test(p) ? file(p) : folder(p);
  };
  const localFileSystem = {
    getEntryWithUrl: byUrl,
    createEntryWithUrl: byUrl,
    getDataFolder: async () => folder('C:\\Users\\u\\AppData\\Roaming\\Adobe\\UXP\\PluginsStorage\\PPRO\\27\\External\\com.albert.bridge\\PluginData'),
  };
  const fetchMock = (url: string) => {
    if (!server.up) return Promise.reject(new Error('connection refused'));
    if (!/\/poll/.test(url)) return Promise.resolve({ status: 200, json: async () => ({ ok: true }) });
    return new Promise((resolve) => {
      setTimeout(() => resolve({ status: 200, json: async () => ({ ok: true, command: null }) }), 12000);
    });
  };
  const sandbox: Record<string, unknown> = {
    window: {}, console, Date, Promise, JSON, Math, Set, setTimeout, clearTimeout, encodeURI, fetch: fetchMock,
    require: (name: string) =>
      name === 'uxp' ? { storage: { localFileSystem, formats: { utf8: 'utf8' }, types: {} }, host: { version: '27.0.0' } } : {},
  };
  vm.runInNewContext(fs.readFileSync(path.resolve('uxp-bridge/index.js'), 'utf8'), sandbox);
  return reads;
}

describe('UXP bridge queue rate', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('reads the queue folder once a second while the long poll works, and quickly again when it fails', async () => {
    const server = { up: true };
    const reads = startPlugin(server);
    await vi.advanceTimersByTimeAsync(13_000); // the first long poll has answered
    reads.queue = 0;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(reads.queue).toBeGreaterThanOrEqual(28);
    expect(reads.queue).toBeLessThanOrEqual(32);

    server.up = false;
    await vi.advanceTimersByTimeAsync(14_000); // the pending poll ends and the next one is refused
    reads.queue = 0;
    await vi.advanceTimersByTimeAsync(3_000);
    expect(reads.queue).toBeGreaterThanOrEqual(15);
  });
});
