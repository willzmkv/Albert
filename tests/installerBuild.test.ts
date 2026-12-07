import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import {
  buildReleasePayloadZip as rawBuildReleasePayloadZip,
  compileAlbertInstaller as rawCompileAlbertInstaller,
  // @ts-expect-error -- ESM helper script without .d.ts
} from '../scripts/build-installer.mjs';

interface BuildPayloadResult {
  version: string;
  stageDir: string;
  zipPath: string;
  zipBuffer: Buffer;
  zipSha256: string;
  controlSurfaceSha256: string;
  manifest: {
    version: string;
    generatedAt: string;
    controlSurfaceSha256: string;
    files: Record<string, string>;
  };
}

interface CompileInstallerResult {
  version: string;
  exePath: string;
  shaPath: string;
  sha256: string;
  sizeBytes: number;
}

const buildReleasePayloadZip = rawBuildReleasePayloadZip as (opts?: Record<string, unknown>) => Promise<BuildPayloadResult>;
const compileAlbertInstaller = rawCompileAlbertInstaller as (opts?: Record<string, unknown>) => CompileInstallerResult;

const REPO_ROOT = process.cwd();
const INSTALLER_DIR = path.join(REPO_ROOT, 'installer');
const CSC_PATH = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';

function createFixtureInputs(baseDir: string, opts?: { clientHtml?: string; uxpHtml?: string; withControlSurface?: boolean }) {
  const csxsDir = path.join(baseDir, 'CSXS');
  const clientDir = path.join(baseDir, 'dist', 'client');
  const jsxDir = path.join(baseDir, 'dist', 'jsx');
  const scriptsDir = path.join(baseDir, 'scripts');
  const uxpDir = path.join(baseDir, 'uxp-bridge');
  const nativeCsDir = path.join(baseDir, 'native', 'control-surface');

  fs.mkdirSync(path.join(clientDir, 'assets'), { recursive: true });
  fs.mkdirSync(csxsDir, { recursive: true });
  fs.mkdirSync(jsxDir, { recursive: true });
  fs.mkdirSync(scriptsDir, { recursive: true });
  fs.mkdirSync(uxpDir, { recursive: true });
  fs.mkdirSync(path.join(nativeCsDir, 'build', 'Release'), { recursive: true });

  fs.writeFileSync(
    path.join(csxsDir, 'manifest.xml'),
    '<?xml version="1.0" encoding="UTF-8"?><ExtensionManifest ExtensionBundleId="com.albert.premiere" ExtensionBundleVersion="2.1.0"></ExtensionManifest>',
    'utf8',
  );
  fs.writeFileSync(
    path.join(clientDir, 'index.html'),
    opts?.clientHtml ?? '<!doctype html><html><body><script src="./assets/app.js"></script></body></html>',
    'utf8',
  );
  fs.writeFileSync(path.join(clientDir, 'assets', 'app.js'), 'console.log("albert");', 'utf8');
  fs.writeFileSync(path.join(jsxDir, 'albert-ppro.jsx'), 'var ALBERT_HOST = 1;', 'utf8');
  fs.writeFileSync(path.join(scriptsDir, 'albert-swap.ps1'), '# swap script\n', 'utf8');
  fs.writeFileSync(
    path.join(baseDir, 'package.json'),
    JSON.stringify({ name: 'albert-premiere', version: '2.1.0' }, null, 2),
    'utf8',
  );
  fs.writeFileSync(
    path.join(uxpDir, 'manifest.json'),
    JSON.stringify({ id: 'com.albert.bridge', name: 'Albert', version: '0.1.0' }),
    'utf8',
  );
  fs.writeFileSync(
    path.join(uxpDir, 'index.html'),
    opts?.uxpHtml ?? '<!doctype html><html><body><script src="index.js"></script></body></html>',
    'utf8',
  );
  fs.writeFileSync(path.join(uxpDir, 'index.js'), 'console.log("uxp-bridge");', 'utf8');
  fs.writeFileSync(path.join(nativeCsDir, 'install-control-surface.ps1'), '# install cs\n', 'utf8');

  const acsrfPath = path.join(nativeCsDir, 'build', 'Release', 'Albert_ControlSurface.acsrf');
  if (opts?.withControlSurface !== false) {
    fs.writeFileSync(acsrfPath, Buffer.from('ACSRF-TEST-BINARY-PAYLOAD'));
  }

  return {
    rootDir: baseDir,
    acsrfPath,
    releaseDir: path.join(baseDir, 'dist', 'release'),
  };
}

describe('scripts/build-installer.mjs', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-installer-build-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('builds AlbertPayload.zip with complete payload-manifest.json and valid SHA-256 hashes', async () => {
    const fixture = createFixtureInputs(path.join(tmpDir, 'repo'));
    const outZipPath = path.join(fixture.releaseDir, 'AlbertPayload.zip');

    const res = await buildReleasePayloadZip({
      rootDir: fixture.rootDir,
      releaseDir: fixture.releaseDir,
      outZipPath,
    });

    expect(res.version).toBe('2.1.0');
    expect(fs.existsSync(outZipPath)).toBe(true);

    const zip = await JSZip.loadAsync(fs.readFileSync(outZipPath));
    const manifestEntry = zip.file('payload-manifest.json');
    expect(manifestEntry).toBeTruthy();

    const manifest = JSON.parse(await manifestEntry!.async('string')) as {
      version: string;
      generatedAt: string;
      controlSurfaceSha256: string;
      files: Record<string, string>;
    };

    expect(manifest.version).toBe('2.1.0');
    expect(Date.parse(manifest.generatedAt)).not.toBeNaN();

    const fileEntries = Object.entries(zip.files)
      .filter(([name, entry]) => !entry.dir && name !== 'payload-manifest.json')
      .map(([name]) => name)
      .sort();

    expect(Object.keys(manifest.files).sort()).toEqual(fileEntries);
    expect(fileEntries).toContain('CSXS/manifest.xml');
    expect(fileEntries).toContain('client/index.html');
    expect(fileEntries).toContain('client/assets/app.js');
    expect(fileEntries).toContain('jsx/albert-ppro.jsx');
    expect(fileEntries).toContain('scripts/albert-swap.ps1');
    expect(fileEntries).toContain('package.json');
    expect(fileEntries).toContain('uxp-bridge/manifest.json');
    expect(fileEntries).toContain('uxp-bridge/index.html');
    expect(fileEntries).toContain('uxp-bridge/index.js');
    expect(fileEntries).toContain('controlsurface/Albert_ControlSurface.acsrf');
    expect(fileEntries).toContain('controlsurface/install-control-surface.ps1');

    for (const relPath of fileEntries) {
      const content = await zip.file(relPath)!.async('nodebuffer');
      const actualSha = crypto.createHash('sha256').update(content).digest('hex').toLowerCase();
      expect(manifest.files[relPath]).toBe(actualSha);
    }

    expect(manifest.controlSurfaceSha256.toLowerCase()).toBe(
      manifest.files['controlsurface/Albert_ControlSurface.acsrf'],
    );
  });

  it('omits controlsurface gracefully when missing and rejects remote http/https URLs in client or uxp HTML', async () => {
    const noCsFixture = createFixtureInputs(path.join(tmpDir, 'repo-nocs'), {
      withControlSurface: false,
    });
    const noCsRes = await buildReleasePayloadZip({
      rootDir: noCsFixture.rootDir,
      releaseDir: noCsFixture.releaseDir,
      localAppDataDir: path.join(tmpDir, 'empty-localappdata'),
    });

    expect(noCsRes.controlSurfaceSha256).toBe('');
    expect(noCsRes.manifest.files['controlsurface/Albert_ControlSurface.acsrf']).toBeUndefined();
    expect(noCsRes.manifest.files['uxp-bridge/index.js']).toMatch(/^[0-9a-f]{64}$/);

    const badClientFixture = createFixtureInputs(path.join(tmpDir, 'repo-bad-client'), {
      clientHtml: '<!doctype html><html><body><script src="https://cdn.example.com/a.js"></script></body></html>',
    });
    await expect(
      buildReleasePayloadZip({
        rootDir: badClientFixture.rootDir,
        releaseDir: badClientFixture.releaseDir,
      }),
    ).rejects.toThrow(/client\/index\.html.*http/i);

    const badUxpFixture = createFixtureInputs(path.join(tmpDir, 'repo-bad-uxp'), {
      uxpHtml: '<!doctype html><html><body><script src="http://example.com/uxp.js"></script></body></html>',
    });
    await expect(
      buildReleasePayloadZip({
        rootDir: badUxpFixture.rootDir,
        releaseDir: badUxpFixture.releaseDir,
      }),
    ).rejects.toThrow(/uxp-bridge\/index\.html.*http/i);
  });

  const installerFilesPresent =
    fs.existsSync(CSC_PATH) &&
    fs.existsSync(path.join(INSTALLER_DIR, 'App.cs')) &&
    fs.existsSync(path.join(INSTALLER_DIR, 'InstallerCore.cs')) &&
    fs.existsSync(path.join(INSTALLER_DIR, 'InstallerWindow.cs')) &&
    fs.existsSync(path.join(INSTALLER_DIR, 'app.manifest'));

  it.skipIf(!installerFilesPresent)(
    'compiles Albert-Setup.exe with csc.exe and passes --headless-install / --headless-uninstall against sandbox-root',
    async () => {
      const fixture = createFixtureInputs(path.join(tmpDir, 'compile-repo'));
      const payload = await buildReleasePayloadZip({
        rootDir: fixture.rootDir,
        releaseDir: fixture.releaseDir,
      });

      const compiled = compileAlbertInstaller({
        rootDir: REPO_ROOT,
        installerDir: INSTALLER_DIR,
        releaseDir: fixture.releaseDir,
        version: payload.version,
        payloadZipPath: payload.zipPath,
      });

      expect(fs.existsSync(compiled.exePath)).toBe(true);
      expect(fs.existsSync(compiled.shaPath)).toBe(true);
      const sidecarSha = fs.readFileSync(compiled.shaPath, 'utf8').trim().split(/\s+/)[0];
      expect(sidecarSha).toBe(compiled.sha256);

      const sandboxRoot = path.join(tmpDir, 'sandbox');
      fs.mkdirSync(sandboxRoot, { recursive: true });

      // Seed existing user data that must survive both install and default uninstall
      const userConfigPath = path.join(sandboxRoot, 'LocalAppData', 'Albert', 'config.json');
      fs.mkdirSync(path.dirname(userConfigPath), { recursive: true });
      const richUserConfig = JSON.stringify(
        {
          language: 'pt-BR',
          valetTextMogrtPath: 'D:\\Mogrts\\Basic Title.mogrt',
          libraries: [{ id: 'lib-1', name: 'Assets', path: 'D:\\Assets', enabled: true }],
        },
        null,
        2,
      );
      fs.writeFileSync(userConfigPath, richUserConfig, 'utf8');

      const installRun = spawnSync(
        compiled.exePath,
        ['--headless-install', '--sandbox-root', sandboxRoot, '--skip-uac'],
        { encoding: 'utf8', windowsHide: true },
      );
      expect(installRun.status).toBe(0);

      expect(
        fs.existsSync(
          path.join(sandboxRoot, 'AppData', 'Adobe', 'CEP', 'extensions', 'com.albert.premiere', 'CSXS', 'manifest.xml'),
        ),
      ).toBe(true);
      expect(
        fs.existsSync(
          path.join(sandboxRoot, 'AppData', 'Adobe', 'UXP', 'Plugins', 'External', 'com.albert.bridge_0.1.0', 'index.js'),
        ),
      ).toBe(true);
      expect(fs.readFileSync(userConfigPath, 'utf8')).toBe(richUserConfig);

      const uninstallRun = spawnSync(
        compiled.exePath,
        ['--headless-uninstall', '--sandbox-root', sandboxRoot, '--skip-uac'],
        { encoding: 'utf8', windowsHide: true },
      );
      expect(uninstallRun.status).toBe(0);

      expect(
        fs.existsSync(
          path.join(sandboxRoot, 'AppData', 'Adobe', 'CEP', 'extensions', 'com.albert.premiere'),
        ),
      ).toBe(false);
      expect(
        fs.existsSync(
          path.join(sandboxRoot, 'AppData', 'Adobe', 'UXP', 'Plugins', 'External', 'com.albert.bridge_0.1.0'),
        ),
      ).toBe(false);
      expect(fs.readFileSync(userConfigPath, 'utf8')).toBe(richUserConfig);

      // Verify InstallerEngine language persistence guards directly (fail-closed corrupt JSON, non-overwrite on update, merge preserve)
      const probeDir = path.dirname(compiled.exePath);
      const probeCsPath = path.join(tmpDir, 'ConfigPersistenceProbe.cs');
      const probeExePath = path.join(probeDir, 'ConfigPersistenceProbe.exe');
      fs.writeFileSync(
        probeCsPath,
        [
          'using System;',
          'using AlbertInstaller;',
          'public static class ConfigPersistenceProbe {',
          '  public static int Main(string[] args) {',
          '    string cmd = args[0];',
          '    string sb = args[1];',
          '    string lang = args[2];',
          '    if (cmd == "if-needed-keep") {',
          '      InstallerEngine.SaveLanguagePreferenceIfNeeded(sb, lang, false, null);',
          '    } else if (cmd == "if-needed-change") {',
          '      InstallerEngine.SaveLanguagePreferenceIfNeeded(sb, lang, true, null);',
          '    } else if (cmd == "save") {',
          '      InstallerEngine.SaveLanguagePreference(sb, lang, null);',
          '    }',
          '    return 0;',
          '  }',
          '}',
        ].join('\r\n'),
        'utf8',
      );
      const compileProbe = spawnSync(
        CSC_PATH,
        ['/nologo', '/target:exe', `/out:${probeExePath}`, `/r:${compiled.exePath}`, probeCsPath],
        { encoding: 'utf8', windowsHide: true },
      );
      expect(compileProbe.status).toBe(0);

      // A. Update/repair without explicit language change must keep existing pt-BR + libraries + MOGRT path
      const sbPreserve = path.join(tmpDir, 'sb-preserve');
      const cfgPreservePath = path.join(sbPreserve, 'LocalAppData', 'Albert', 'config.json');
      fs.mkdirSync(path.dirname(cfgPreservePath), { recursive: true });
      fs.writeFileSync(
        cfgPreservePath,
        JSON.stringify({
          language: 'pt-BR',
          valetTextMogrtPath: 'D:\\Keep.mogrt',
          libraries: [{ id: 'lib-1', name: 'Assets', path: 'D:\\Assets', enabled: true }],
        }),
        'utf8',
      );
      const runPreserve = spawnSync(probeExePath, ['if-needed-keep', sbPreserve, 'en'], {
        encoding: 'utf8',
        windowsHide: true,
      });
      expect(runPreserve.status).toBe(0);
      const parsedPreserve = JSON.parse(fs.readFileSync(cfgPreservePath, 'utf8'));
      expect(parsedPreserve.language).toBe('pt-BR');
      expect(parsedPreserve.valetTextMogrtPath).toBe('D:\\Keep.mogrt');
      expect(parsedPreserve.libraries).toHaveLength(1);

      // B. Explicit language change updates language while preserving libraries + MOGRT path even with open shared read handle
      const openFd = fs.openSync(cfgPreservePath, 'r');
      try {
        const runChange = spawnSync(probeExePath, ['if-needed-change', sbPreserve, 'en'], {
          encoding: 'utf8',
          windowsHide: true,
        });
        expect(runChange.status).toBe(0);
      } finally {
        fs.closeSync(openFd);
      }
      const parsedChanged = JSON.parse(fs.readFileSync(cfgPreservePath, 'utf8'));
      expect(parsedChanged.language).toBe('en');
      expect(parsedChanged.valetTextMogrtPath).toBe('D:\\Keep.mogrt');
      expect(parsedChanged.libraries).toHaveLength(1);

      // C. Fresh install with no existing config.json seeds language cleanly
      const sbFresh = path.join(tmpDir, 'sb-fresh');
      const runFresh = spawnSync(probeExePath, ['if-needed-keep', sbFresh, 'pt-BR'], {
        encoding: 'utf8',
        windowsHide: true,
      });
      expect(runFresh.status).toBe(0);
      const parsedFresh = JSON.parse(
        fs.readFileSync(path.join(sbFresh, 'LocalAppData', 'Albert', 'config.json'), 'utf8'),
      );
      expect(parsedFresh.language).toBe('pt-BR');

      // D. Corrupt/unparseable config.json is preserved untouched (fail-closed) rather than wiped
      const sbCorrupt = path.join(tmpDir, 'sb-corrupt');
      const cfgCorruptPath = path.join(sbCorrupt, 'LocalAppData', 'Albert', 'config.json');
      fs.mkdirSync(path.dirname(cfgCorruptPath), { recursive: true });
      fs.writeFileSync(cfgCorruptPath, '{corrupt-not-json', 'utf8');
      const runCorrupt = spawnSync(probeExePath, ['save', sbCorrupt, 'en'], {
        encoding: 'utf8',
        windowsHide: true,
      });
      expect(runCorrupt.status).toBe(0);
      expect(fs.readFileSync(cfgCorruptPath, 'utf8')).toBe('{corrupt-not-json');
    },
  );
});
