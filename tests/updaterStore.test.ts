import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { DEFAULT_UPDATER_ALLOWED_HOSTS, type UpdaterConfig, type UpdaterManifest } from '../src/shared/types';
import {
  armDetachedSwap,
  checkRemoteManifest,
  computeFileSha256,
  downloadAndStageUpdate,
  readInstalledAlbertVersion,
  readPendingUpdaterResult,
  stageUpdateFromPackage,
  type HttpsGetFn,
} from '../src/node/updaterStore';

async function buildValidPackageZip(
  outPath: string,
  overrides?: {
    manifestXml?: string | null;
    indexHtml?: string | null;
    jsx?: string | null;
    pkgJson?: string | null;
    extraEntries?: Record<string, string | Buffer>;
  },
): Promise<{ sha256: string; bytes: Buffer }> {
  const zip = new JSZip();

  if (overrides?.manifestXml !== null) {
    zip.file(
      'CSXS/manifest.xml',
      overrides?.manifestXml ??
        '<?xml version="1.0" encoding="UTF-8"?><ExtensionManifest ExtensionBundleId="com.albert.premiere" ExtensionBundleVersion="1.2.0"></ExtensionManifest>',
    );
  }
  if (overrides?.indexHtml !== null) {
    zip.file(
      'client/index.html',
      overrides?.indexHtml ?? '<!doctype html><html><body><script src="./assets/index.js"></script></body></html>',
    );
  }
  if (overrides?.jsx !== null) {
    zip.file('jsx/albert-ppro.jsx', overrides?.jsx ?? 'var ALBERT_HOST = true;');
  }
  if (overrides?.pkgJson !== null) {
    zip.file('package.json', overrides?.pkgJson ?? JSON.stringify({ name: 'albert-premiere', version: '1.2.0' }));
  }
  if (overrides?.extraEntries) {
    for (const [name, content] of Object.entries(overrides.extraEntries)) {
      zip.file(name, content);
    }
  }

  const bytes = await zip.generateAsync({ type: 'nodebuffer' });
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, bytes);
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  return { sha256, bytes };
}

type MockResponseSpec = {
  statusCode: number;
  headers?: Record<string, string>;
  chunks?: Array<Buffer | string>;
  hang?: boolean;
};

function createMockHttpsGet(handler: (url: string, callIndex: number) => MockResponseSpec): {
  httpsGet: HttpsGetFn;
  requestedUrls: string[];
} {
  const requestedUrls: string[] = [];
  const httpsGet: HttpsGetFn = ((
    url: string,
    _optsOrCb: unknown,
    maybeCb?: (res: never) => void,
  ) => {
    const cb = (typeof _optsOrCb === 'function' ? _optsOrCb : maybeCb) as (res: EventEmitter & {
      statusCode?: number;
      headers: Record<string, string>;
      resume: () => void;
      destroy: () => void;
    }) => void;
    requestedUrls.push(url);
    const spec = handler(url, requestedUrls.length - 1);

    const req = new EventEmitter() as EventEmitter & {
      setTimeout: (ms: number, onTimeout: () => void) => void;
      destroy: (err?: Error) => void;
    };
    let destroyed = false;
    req.setTimeout = () => {};
    req.destroy = (err?: Error) => {
      if (destroyed) return;
      destroyed = true;
      if (err) {
        queueMicrotask(() => req.emit('error', err));
      }
    };

    const res = new EventEmitter() as EventEmitter & {
      statusCode?: number;
      headers: Record<string, string>;
      resume: () => void;
      destroy: () => void;
    };
    res.statusCode = spec.statusCode;
    res.headers = spec.headers ?? {};
    res.resume = () => {};
    res.destroy = () => {
      destroyed = true;
    };

    if (!spec.hang) {
      queueMicrotask(() => {
        if (destroyed) return;
        cb(res);
        for (const chunk of spec.chunks ?? []) {
          if (destroyed) return;
          res.emit('data', typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
        }
        if (!destroyed) {
          res.emit('end');
        }
      });
    }

    return req as never;
  }) as HttpsGetFn;

  return { httpsGet, requestedUrls };
}

describe('updaterStore', () => {
  let tmpDir: string;
  let dataDir: string;

  const baseConfig: UpdaterConfig = {
    manifestUrl: 'https://github.com/willzmkv/Albert/releases/latest/download/albert-update.json',
    allowedHosts: [...DEFAULT_UPDATER_ALLOWED_HOSTS],
    autoCheckOnStartup: true,
  };

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-updater-'));
    dataDir = path.join(tmpDir, 'data');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  describe('readInstalledAlbertVersion', () => {
    it('reads package.json version first, falls back to CSXS/manifest.xml, then 1.0.0', () => {
      const extPkg = path.join(tmpDir, 'ext-pkg');
      fs.mkdirSync(path.join(extPkg, 'CSXS'), { recursive: true });
      fs.writeFileSync(path.join(extPkg, 'package.json'), JSON.stringify({ version: '2.3.4' }));
      fs.writeFileSync(
        path.join(extPkg, 'CSXS', 'manifest.xml'),
        '<ExtensionManifest ExtensionBundleVersion="1.0.0" />',
      );
      expect(readInstalledAlbertVersion(extPkg)).toBe('2.3.4');

      const extManifest = path.join(tmpDir, 'ext-manifest');
      fs.mkdirSync(path.join(extManifest, 'CSXS'), { recursive: true });
      fs.writeFileSync(
        path.join(extManifest, 'CSXS', 'manifest.xml'),
        '<ExtensionManifest ExtensionBundleId="com.albert.premiere" ExtensionBundleVersion="1.5.2" />',
      );
      expect(readInstalledAlbertVersion(extManifest)).toBe('1.5.2');

      const extEmpty = path.join(tmpDir, 'ext-empty');
      fs.mkdirSync(extEmpty, { recursive: true });
      expect(readInstalledAlbertVersion(extEmpty)).toBe('1.0.0');
    });
  });

  describe('computeFileSha256', () => {
    it('computes exact SHA-256 hex digest for a file', async () => {
      const file = path.join(tmpDir, 'sample.bin');
      const data = Buffer.from('albert-sha256-payload');
      fs.writeFileSync(file, data);
      const expected = crypto.createHash('sha256').update(data).digest('hex');
      await expect(computeFileSha256(file)).resolves.toBe(expected);
    });
  });

  describe('checkRemoteManifest', () => {
    const validManifest: UpdaterManifest = {
      version: '1.2.0',
      releasedAt: '2026-12-05T12:00:00.000Z',
      notes: ['Updater works'],
      packageUrl: 'https://github.com/willzmkv/Albert/releases/download/v1.2.0/Albert-1.2.0.zip',
      sha256: 'c'.repeat(64),
    };

    it('rejects disallowed manifestUrl before making any network request', async () => {
      const { httpsGet, requestedUrls } = createMockHttpsGet(() => ({
        statusCode: 200,
        chunks: [JSON.stringify(validManifest)],
      }));

      await expect(
        checkRemoteManifest(
          { ...baseConfig, manifestUrl: 'http://github.com/willzmkv/Albert/albert-update.json' },
          '1.0.0',
          { httpsGet },
        ),
      ).rejects.toThrow(/url|allow/i);
      expect(requestedUrls).toEqual([]);
    });

    it('follows allowlisted redirects (including relative) and detects available updates', async () => {
      const { httpsGet, requestedUrls } = createMockHttpsGet((_url, idx) => {
        if (idx === 0) {
          return {
            statusCode: 302,
            headers: { location: '/willzmkv/Albert/releases/download/v1.2.0/albert-update.json' },
          };
        }
        if (idx === 1) {
          return {
            statusCode: 302,
            headers: { location: 'https://objects.githubusercontent.com/releases/albert-update.json' },
          };
        }
        return {
          statusCode: 200,
          chunks: [JSON.stringify(validManifest)],
        };
      });

      const res = await checkRemoteManifest(baseConfig, '1.0.0', { httpsGet });
      expect(res.hasUpdate).toBe(true);
      expect(res.currentVersion).toBe('1.0.0');
      expect(res.manifest).toEqual(validManifest);
      expect(requestedUrls).toEqual([
        baseConfig.manifestUrl,
        'https://github.com/willzmkv/Albert/releases/download/v1.2.0/albert-update.json',
        'https://objects.githubusercontent.com/releases/albert-update.json',
      ]);

      const { httpsGet: sameGet } = createMockHttpsGet(() => ({
        statusCode: 200,
        chunks: [JSON.stringify(validManifest)],
      }));
      const sameRes = await checkRemoteManifest(baseConfig, '1.2.0', { httpsGet: sameGet });
      expect(sameRes.hasUpdate).toBe(false);
    });

    it('blocks redirects to untrusted hosts or http:// without requesting the redirect target', async () => {
      const { httpsGet, requestedUrls } = createMockHttpsGet(() => ({
        statusCode: 302,
        headers: { location: 'https://evil-github.com/albert-update.json' },
      }));

      await expect(checkRemoteManifest(baseConfig, '1.0.0', { httpsGet })).rejects.toThrow(/redirect|allow/i);
      expect(requestedUrls).toEqual([baseConfig.manifestUrl]);
    });

    it('rejects more than 5 redirects, oversized responses (>1 MB), and 15000ms timeouts', async () => {
      const { httpsGet: loopGet } = createMockHttpsGet((_url, idx) => ({
        statusCode: 302,
        headers: { location: `https://github.com/hop/${idx + 1}` },
      }));
      await expect(checkRemoteManifest(baseConfig, '1.0.0', { httpsGet: loopGet })).rejects.toThrow(
        /redirect/i,
      );

      const { httpsGet: bigGet } = createMockHttpsGet(() => ({
        statusCode: 200,
        chunks: [Buffer.alloc(1024 * 1024 + 1, 0x61)],
      }));
      await expect(checkRemoteManifest(baseConfig, '1.0.0', { httpsGet: bigGet })).rejects.toThrow(
        /size|limit|exceed/i,
      );

      vi.useFakeTimers();
      const { httpsGet: hangGet } = createMockHttpsGet(() => ({
        statusCode: 200,
        hang: true,
      }));
      const pending = checkRemoteManifest(baseConfig, '1.0.0', { httpsGet: hangGet });
      const assertion = expect(pending).rejects.toThrow(/timeout/i);
      await vi.advanceTimersByTimeAsync(15000);
      await assertion;
    });
  });

  describe('stageUpdateFromPackage', () => {
    it('extracts valid package into <dataDir>/updates/staged/<version>/ and verifies sibling .sha256', async () => {
      const zipPath = path.join(tmpDir, 'Albert-1.2.0.zip');
      const { sha256 } = await buildValidPackageZip(zipPath);
      fs.writeFileSync(`${zipPath}.sha256`, `${sha256}  Albert-1.2.0.zip\n`, 'utf8');

      const res = await stageUpdateFromPackage(zipPath, { dataDir });
      expect(res.version).toBe('1.2.0');
      expect(res.sha256).toBe(sha256);
      expect(res.stagedDir).toBe(path.join(dataDir, 'updates', 'staged', '1.2.0'));
      expect(fs.existsSync(path.join(res.stagedDir, 'CSXS', 'manifest.xml'))).toBe(true);
      expect(fs.existsSync(path.join(res.stagedDir, 'client', 'index.html'))).toBe(true);
      expect(fs.existsSync(path.join(res.stagedDir, 'jsx', 'albert-ppro.jsx'))).toBe(true);
    });

    it('rejects SHA-256 mismatch (from opts or sibling .sha256) and cleans up staged dir', async () => {
      const zipPath = path.join(tmpDir, 'Albert-1.2.0.zip');
      await buildValidPackageZip(zipPath);

      await expect(
        stageUpdateFromPackage(zipPath, {
          expectedSha256: '0'.repeat(64),
          expectedVersion: '1.2.0',
          dataDir,
        }),
      ).rejects.toThrow(/sha-?256/i);
      expect(fs.existsSync(path.join(dataDir, 'updates', 'staged', '1.2.0'))).toBe(false);

      fs.writeFileSync(`${zipPath}.sha256`, 'f'.repeat(64), 'utf8');
      await expect(
        stageUpdateFromPackage(zipPath, { expectedVersion: '1.2.0', dataDir }),
      ).rejects.toThrow(/sha-?256/i);
      expect(fs.existsSync(path.join(dataDir, 'updates', 'staged', '1.2.0'))).toBe(false);
    });

    it('rejects missing manifest, wrong ExtensionBundleId, remote URLs in index.html, and missing JSX with cleanup', async () => {
      const cases: Array<{ name: string; overrides: Parameters<typeof buildValidPackageZip>[1]; rx: RegExp }> = [
        { name: 'missing-manifest.zip', overrides: { manifestXml: null }, rx: /manifest\.xml/i },
        {
          name: 'wrong-bundle-id.zip',
          overrides: {
            manifestXml:
              '<ExtensionManifest ExtensionBundleId="com.evil.plugin" ExtensionBundleVersion="1.2.0"></ExtensionManifest>',
          },
          rx: /ExtensionBundleId|com\.albert\.premiere/i,
        },
        {
          name: 'remote-url.zip',
          overrides: {
            indexHtml: '<!doctype html><html><body><script src="https://cdn.example.com/app.js"></script></body></html>',
          },
          rx: /offline|https?/i,
        },
        { name: 'missing-jsx.zip', overrides: { jsx: null }, rx: /albert-ppro\.jsx/i },
      ];

      for (const tc of cases) {
        const zipPath = path.join(tmpDir, tc.name);
        const { sha256 } = await buildValidPackageZip(zipPath, tc.overrides);
        await expect(
          stageUpdateFromPackage(zipPath, { expectedSha256: sha256, expectedVersion: '1.2.0', dataDir }),
        ).rejects.toThrow(tc.rx);
        expect(fs.existsSync(path.join(dataDir, 'updates', 'staged', '1.2.0'))).toBe(false);
      }
    });

    it('rejects zip-slip path traversal entries and cleans up staged dir', async () => {
      for (const evilEntry of ['../evil.txt', 'client/../../evil.txt', '/abs.txt', '\\winabs.txt', 'C:drive.txt', 'bad\0file.txt']) {
        const zipPath = path.join(tmpDir, `slip-${Buffer.from(evilEntry).toString('hex')}.zip`);
        await buildValidPackageZip(zipPath, {
          extraEntries: { [evilEntry]: 'pwned' },
        });

        await expect(
          stageUpdateFromPackage(zipPath, { expectedVersion: '1.2.0', dataDir }),
        ).rejects.toThrow(/zip-slip|traversal|unsafe|invalid.*entry/i);
        expect(fs.existsSync(path.join(dataDir, 'updates', 'staged', '1.2.0'))).toBe(false);
      }
    });
  });

  describe('downloadAndStageUpdate', () => {
    it('downloads from allowlisted redirect, verifies SHA-256, and stages package', async () => {
      const sourceZip = path.join(tmpDir, 'source.zip');
      const { sha256, bytes } = await buildValidPackageZip(sourceZip);
      const manifest: UpdaterManifest = {
        version: '1.2.0',
        releasedAt: '2026-12-05T12:00:00.000Z',
        notes: ['Release'],
        packageUrl: 'https://github.com/willzmkv/Albert/releases/download/v1.2.0/Albert-1.2.0.zip',
        sha256,
      };

      const { httpsGet, requestedUrls } = createMockHttpsGet((_url, idx) => {
        if (idx === 0) {
          return {
            statusCode: 302,
            headers: { location: 'https://objects.githubusercontent.com/assets/Albert-1.2.0.zip' },
          };
        }
        return {
          statusCode: 200,
          chunks: [bytes.subarray(0, 64), bytes.subarray(64)],
        };
      });

      const staged = await downloadAndStageUpdate(manifest, baseConfig, { dataDir, httpsGet });
      expect(requestedUrls).toEqual([
        manifest.packageUrl,
        'https://objects.githubusercontent.com/assets/Albert-1.2.0.zip',
      ]);
      expect(staged.version).toBe('1.2.0');
      expect(staged.sha256).toBe(sha256);
      expect(fs.existsSync(path.join(staged.stagedDir, 'client', 'index.html'))).toBe(true);
    });

    it('deletes downloaded file on SHA-256 mismatch and rejects untrusted redirect', async () => {
      const sourceZip = path.join(tmpDir, 'source.zip');
      const { bytes } = await buildValidPackageZip(sourceZip);
      const manifest: UpdaterManifest = {
        version: '1.2.0',
        releasedAt: '2026-12-05T12:00:00.000Z',
        notes: ['Release'],
        packageUrl: 'https://github.com/willzmkv/Albert/releases/download/v1.2.0/Albert-1.2.0.zip',
        sha256: 'd'.repeat(64),
      };

      const { httpsGet } = createMockHttpsGet(() => ({
        statusCode: 200,
        chunks: [bytes],
      }));

      await expect(downloadAndStageUpdate(manifest, baseConfig, { dataDir, httpsGet })).rejects.toThrow(
        /sha-?256/i,
      );
      expect(fs.existsSync(path.join(dataDir, 'updates', 'downloads', 'Albert-1.2.0.zip'))).toBe(false);

      const { httpsGet: evilRedirect } = createMockHttpsGet(() => ({
        statusCode: 302,
        headers: { location: 'https://evil.example.com/Albert-1.2.0.zip' },
      }));
      await expect(
        downloadAndStageUpdate(manifest, baseConfig, { dataDir, httpsGet: evilRedirect }),
      ).rejects.toThrow(/redirect|allow/i);
    });
  });

  describe('armDetachedSwap & readPendingUpdaterResult', () => {
    it('writes swap-job.json + pending result.json and spawns detached powershell', async () => {
      const zipPath = path.join(tmpDir, 'Albert-1.2.0.zip');
      const { sha256 } = await buildValidPackageZip(zipPath);
      const staged = await stageUpdateFromPackage(zipPath, {
        expectedSha256: sha256,
        expectedVersion: '1.2.0',
        dataDir,
      });

      const swapScriptPath = path.join(tmpDir, 'albert-swap.ps1');
      fs.writeFileSync(swapScriptPath, '# stub\n', 'utf8');
      const targetDir = path.join(tmpDir, 'cep-target');

      const unref = vi.fn();
      const spawnFn = vi.fn(() => ({ unref }));

      const armed = armDetachedSwap({
        stagedDir: staged.stagedDir,
        version: '1.2.0',
        targetDir,
        dataDir,
        swapScriptPath,
        hostProcesses: ['Adobe Premiere Pro'],
        spawnFn,
      });

      const jobPath = path.join(dataDir, 'updates', 'swap-job.json');
      const resultPath = path.join(dataDir, 'updates', 'result.json');
      expect(armed.jobPath).toBe(jobPath);
      expect(armed.resultPath).toBe(resultPath);
      expect(fs.existsSync(jobPath)).toBe(true);
      expect(JSON.parse(fs.readFileSync(jobPath, 'utf8'))).toEqual({
        targetDir,
        stagedDir: staged.stagedDir,
        resultFile: resultPath,
        version: '1.2.0',
        hostProcesses: ['Adobe Premiere Pro'],
      });

      expect(readPendingUpdaterResult(dataDir)).toEqual({
        status: 'pending',
        version: '1.2.0',
      });

      expect(spawnFn).toHaveBeenCalledTimes(1);
      expect(spawnFn).toHaveBeenCalledWith(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', swapScriptPath, '-Job', jobPath],
        expect.objectContaining({ detached: true, stdio: 'ignore' }),
      );
      expect(unref).toHaveBeenCalledTimes(1);
    });

    it('reads installed/failed updater results and returns null when missing or invalid', () => {
      expect(readPendingUpdaterResult(dataDir)).toBeNull();

      const updatesDir = path.join(dataDir, 'updates');
      fs.mkdirSync(updatesDir, { recursive: true });
      const resultPath = path.join(updatesDir, 'result.json');

      fs.writeFileSync(resultPath, JSON.stringify({ status: 'installed', version: '1.2.0' }), 'utf8');
      expect(readPendingUpdaterResult(dataDir)).toEqual({ status: 'installed', version: '1.2.0' });

      fs.writeFileSync(
        resultPath,
        JSON.stringify({ status: 'failed', version: '1.2.0', message: 'Access denied' }),
        'utf8',
      );
      expect(readPendingUpdaterResult(dataDir)).toEqual({
        status: 'failed',
        version: '1.2.0',
        message: 'Access denied',
      });

      fs.writeFileSync(resultPath, JSON.stringify({ status: 'weird' }), 'utf8');
      expect(readPendingUpdaterResult(dataDir)).toBeNull();

      fs.writeFileSync(resultPath, '{broken json', 'utf8');
      expect(readPendingUpdaterResult(dataDir)).toBeNull();
    });

    it('strips UTF-8 BOM in manifest JSON and unwraps single enclosing root folder in zip packages', async () => {
      const manifestPayload =
        '\uFEFF' +
        JSON.stringify({
          version: '2.0.0',
          releasedAt: '2026-12-05T00:00:00.000Z',
          notes: ['Bug fixes'],
          packageUrl: 'https://github.com/org/albert/releases/download/v2.0.0/Albert-2.0.0.zip',
          sha256: 'a'.repeat(64),
        });
      const manifestCheck = await checkRemoteManifest(
        {
          manifestUrl: 'https://github.com/org/albert/releases/latest/download/manifest.json',
          allowedHosts: ['github.com'],
          autoCheckOnStartup: true,
        },
        '1.0.0',
        {
          httpsGet: ((_url: unknown, cb: (res: unknown) => void) => {
            const handlers: Record<string, Array<(...args: unknown[]) => void>> = {};
            const res = {
              statusCode: 200,
              headers: {},
              on: (ev: string, fn: (...args: unknown[]) => void) => {
                (handlers[ev] ||= []).push(fn);
                if (ev === 'end') {
                  queueMicrotask(() => {
                    for (const f of handlers.data || []) f(Buffer.from(manifestPayload, 'utf8'));
                    for (const f of handlers.end || []) f();
                  });
                }
                return res;
              },
              resume: () => {},
              destroy: () => {},
            };
            cb(res);
            return { setTimeout: () => {}, on: () => {}, destroy: () => {} };
          }) as unknown as Parameters<typeof checkRemoteManifest>[2] extends { httpsGet?: infer F } ? F : never,
        },
      );
      expect(manifestCheck.hasUpdate).toBe(true);
      expect(manifestCheck.manifest.version).toBe('2.0.0');

      const zip = new JSZip();
      zip.file(
        'Albert-2.0.0/CSXS/manifest.xml',
        '<ExtensionManifest ExtensionBundleId="com.albert.premiere" ExtensionBundleVersion="2.0.0"/>',
      );
      zip.file('Albert-2.0.0/client/index.html', '<html><body>OK</body></html>');
      zip.file('Albert-2.0.0/jsx/albert-ppro.jsx', '$.albert = {};');

      const pkgPath = path.join(tmpDir, 'wrapped.zip');
      fs.writeFileSync(pkgPath, await zip.generateAsync({ type: 'nodebuffer' }));
      const dataDir = path.join(tmpDir, 'data-wrapped');

      const staged = await stageUpdateFromPackage(pkgPath, { dataDir });
      expect(staged.version).toBe('2.0.0');
      expect(fs.existsSync(path.join(staged.stagedDir, 'CSXS', 'manifest.xml'))).toBe(true);
      expect(fs.existsSync(path.join(staged.stagedDir, 'client', 'index.html'))).toBe(true);
      expect(fs.existsSync(path.join(staged.stagedDir, 'jsx', 'albert-ppro.jsx'))).toBe(true);

      // Traversal guard still blocks ../ entries inside a single-wrapper-dir archive
      const evilWrappedZip = new JSZip();
      evilWrappedZip.file(
        'Albert-2.0.0/CSXS/manifest.xml',
        '<ExtensionManifest ExtensionBundleId="com.albert.premiere" ExtensionBundleVersion="2.0.0"/>',
      );
      evilWrappedZip.file('Albert-2.0.0/client/index.html', '<html><body>OK</body></html>');
      evilWrappedZip.file('Albert-2.0.0/jsx/albert-ppro.jsx', '$.albert = {};');
      evilWrappedZip.file('Albert-2.0.0/../evil.txt', 'pwned');
      const evilWrappedPath = path.join(tmpDir, 'wrapped-traversal.zip');
      fs.writeFileSync(evilWrappedPath, await evilWrappedZip.generateAsync({ type: 'nodebuffer' }));
      await expect(
        stageUpdateFromPackage(evilWrappedPath, { dataDir: path.join(tmpDir, 'data-wrapped-evil') }),
      ).rejects.toThrow(/traversal|zip-slip/i);
    });
  });
});
