import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readPendingUpdaterResult } from '../src/node/updaterStore';

const SWAP_SCRIPT_PATH = path.resolve(process.cwd(), 'scripts', 'albert-swap.ps1');

describe('scripts/albert-swap.ps1', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-swap-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('swaps staged files atomically via -Job, preserves vendor/, cleans .bak, and writes installed result.json', () => {
    const targetDir = path.join(tmpDir, 'com.albert.premiere');
    const stagingDir = path.join(tmpDir, 'staged');
    const dataDir = path.join(tmpDir, 'data');
    const updatesDir = path.join(dataDir, 'updates');
    const resultFile = path.join(updatesDir, 'result.json');
    const jobFile = path.join(updatesDir, 'swap-job.json');

    fs.mkdirSync(path.join(targetDir, 'CSXS'), { recursive: true });
    fs.mkdirSync(path.join(targetDir, 'client'), { recursive: true });
    fs.mkdirSync(path.join(targetDir, 'jsx'), { recursive: true });
    fs.mkdirSync(path.join(targetDir, 'vendor'), { recursive: true });
    fs.writeFileSync(path.join(targetDir, 'CSXS', 'manifest.xml'), '<old-manifest/>', 'utf8');
    fs.writeFileSync(path.join(targetDir, 'client', 'index.html'), '<html>old</html>', 'utf8');
    fs.writeFileSync(path.join(targetDir, 'jsx', 'albert-ppro.jsx'), 'var OLD=1;', 'utf8');
    fs.writeFileSync(path.join(targetDir, 'stale.txt'), 'remove-me', 'utf8');
    fs.writeFileSync(path.join(targetDir, 'vendor', 'ffmpeg.exe'), 'keep-vendor-bin', 'utf8');

    fs.mkdirSync(path.join(stagingDir, 'CSXS'), { recursive: true });
    fs.mkdirSync(path.join(stagingDir, 'client'), { recursive: true });
    fs.mkdirSync(path.join(stagingDir, 'jsx'), { recursive: true });
    fs.writeFileSync(path.join(stagingDir, 'CSXS', 'manifest.xml'), '<new-manifest/>', 'utf8');
    fs.writeFileSync(path.join(stagingDir, 'client', 'index.html'), '<html>new</html>', 'utf8');
    fs.writeFileSync(path.join(stagingDir, 'jsx', 'albert-ppro.jsx'), 'var NEW=2;', 'utf8');

    fs.mkdirSync(updatesDir, { recursive: true });
    fs.writeFileSync(
      jobFile,
      JSON.stringify({
        targetDir,
        stagedDir: stagingDir,
        resultFile,
        version: '1.2.0',
        hostProcesses: [],
      }),
      'utf8',
    );

    const run = spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        SWAP_SCRIPT_PATH,
        '-Relaunched',
        '-Job',
        jobFile,
        '-PostCloseDelaySeconds',
        '0',
      ],
      { encoding: 'utf8', windowsHide: true },
    );

    expect(run.status).toBe(0);
    expect(fs.readFileSync(path.join(targetDir, 'CSXS', 'manifest.xml'), 'utf8')).toBe('<new-manifest/>');
    expect(fs.readFileSync(path.join(targetDir, 'client', 'index.html'), 'utf8')).toBe('<html>new</html>');
    expect(fs.readFileSync(path.join(targetDir, 'jsx', 'albert-ppro.jsx'), 'utf8')).toBe('var NEW=2;');
    expect(fs.existsSync(path.join(targetDir, 'stale.txt'))).toBe(false);
    expect(fs.readFileSync(path.join(targetDir, 'vendor', 'ffmpeg.exe'), 'utf8')).toBe('keep-vendor-bin');

    const siblings = fs.readdirSync(tmpDir);
    expect(siblings.some((name) => name.includes('.bak-'))).toBe(false);

    expect(readPendingUpdaterResult(dataDir)).toEqual({
      status: 'installed',
      version: '1.2.0',
    });
  });

  it('rolls back / preserves original target and writes failed result.json when staging is invalid', () => {
    const targetDir = path.join(tmpDir, 'com.albert.premiere');
    const badStagingDir = path.join(tmpDir, 'bad-staged');
    const dataDir = path.join(tmpDir, 'data');
    const resultFile = path.join(dataDir, 'updates', 'result.json');

    fs.mkdirSync(path.join(targetDir, 'CSXS'), { recursive: true });
    fs.mkdirSync(path.join(targetDir, 'client'), { recursive: true });
    fs.mkdirSync(path.join(targetDir, 'jsx'), { recursive: true });
    fs.mkdirSync(path.join(targetDir, 'vendor'), { recursive: true });
    fs.writeFileSync(path.join(targetDir, 'CSXS', 'manifest.xml'), '<orig-manifest/>', 'utf8');
    fs.writeFileSync(path.join(targetDir, 'client', 'index.html'), '<html>orig</html>', 'utf8');
    fs.writeFileSync(path.join(targetDir, 'jsx', 'albert-ppro.jsx'), 'var ORIG=1;', 'utf8');
    fs.writeFileSync(path.join(targetDir, 'vendor', 'ffprobe.exe'), 'orig-vendor', 'utf8');

    // Invalid staging: missing jsx/albert-ppro.jsx
    fs.mkdirSync(path.join(badStagingDir, 'CSXS'), { recursive: true });
    fs.mkdirSync(path.join(badStagingDir, 'client'), { recursive: true });
    fs.writeFileSync(path.join(badStagingDir, 'CSXS', 'manifest.xml'), '<bad-manifest/>', 'utf8');
    fs.writeFileSync(path.join(badStagingDir, 'client', 'index.html'), '<html>bad</html>', 'utf8');

    const run = spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        SWAP_SCRIPT_PATH,
        '-Relaunched',
        '-TargetDir',
        targetDir,
        '-StagingDir',
        badStagingDir,
        '-ResultFile',
        resultFile,
        '-Version',
        '1.3.0',
        '-HostProcesses',
        '',
        '-PostCloseDelaySeconds',
        '0',
      ],
      { encoding: 'utf8', windowsHide: true },
    );

    expect(run.status).not.toBe(0);
    expect(fs.readFileSync(path.join(targetDir, 'CSXS', 'manifest.xml'), 'utf8')).toBe('<orig-manifest/>');
    expect(fs.readFileSync(path.join(targetDir, 'client', 'index.html'), 'utf8')).toBe('<html>orig</html>');
    expect(fs.readFileSync(path.join(targetDir, 'jsx', 'albert-ppro.jsx'), 'utf8')).toBe('var ORIG=1;');
    expect(fs.readFileSync(path.join(targetDir, 'vendor', 'ffprobe.exe'), 'utf8')).toBe('orig-vendor');

    const siblings = fs.readdirSync(tmpDir);
    expect(siblings.some((name) => name.includes('.bak-'))).toBe(false);

    const result = readPendingUpdaterResult(dataDir);
    expect(result?.status).toBe('failed');
    expect(result?.version).toBe('1.3.0');
    expect(result?.message).toBeTruthy();
  });

  it('deploys uxp-bridge, updates PluginsInfo + ControlSurfaceSettings.xml, and stages .acsrf into isolated tmpDir', () => {
    const appDataDir = path.join(tmpDir, 'AppData', 'Roaming');
    const localAppDataDir = path.join(tmpDir, 'AppData', 'Local');
    const programFilesDir = path.join(tmpDir, 'ProgramFiles');
    const targetDir = path.join(appDataDir, 'Adobe', 'CEP', 'extensions', 'com.albert.premiere');
    const stagingDir = path.join(tmpDir, 'staged');
    const dataDir = path.join(localAppDataDir, 'Albert');
    const resultFile = path.join(dataDir, 'updates', 'result.json');
    const jobFile = path.join(dataDir, 'updates', 'swap-job.json');

    // Existing CEP install
    fs.mkdirSync(path.join(targetDir, 'CSXS'), { recursive: true });
    fs.mkdirSync(path.join(targetDir, 'client'), { recursive: true });
    fs.mkdirSync(path.join(targetDir, 'jsx'), { recursive: true });
    fs.writeFileSync(path.join(targetDir, 'CSXS', 'manifest.xml'), '<old-manifest/>', 'utf8');
    fs.writeFileSync(path.join(targetDir, 'client', 'index.html'), '<html>old</html>', 'utf8');
    fs.writeFileSync(path.join(targetDir, 'jsx', 'albert-ppro.jsx'), 'var OLD=1;', 'utf8');

    // Existing UXP install with stale file
    const uxpTargetDir = path.join(appDataDir, 'Adobe', 'UXP', 'Plugins', 'External', 'com.albert.bridge_0.1.0');
    fs.mkdirSync(uxpTargetDir, { recursive: true });
    fs.writeFileSync(path.join(uxpTargetDir, 'stale-uxp.txt'), 'remove-me', 'utf8');

    // Existing PluginsInfo preserving another plugin
    const pluginsInfoPath = path.join(appDataDir, 'Adobe', 'UXP', 'PluginsInfo', 'v1', 'premierepro.json');
    fs.mkdirSync(path.dirname(pluginsInfoPath), { recursive: true });
    fs.writeFileSync(
      pluginsInfoPath,
      JSON.stringify({
        plugins: [
          {
            pluginId: 'com.other.plugin',
            name: 'Other Plugin',
            status: 'enabled',
          },
        ],
      }),
      'utf8',
    );

    // Existing Premiere 25.0 ControlSurfaceSettings.xml preserving an existing surface
    const xml25Path = path.join(appDataDir, 'Adobe', 'Premiere Pro', '25.0', 'ControlSurface', 'ControlSurfaceSettings.xml');
    fs.mkdirSync(path.dirname(xml25Path), { recursive: true });
    fs.writeFileSync(
      xml25Path,
      [
        '<?xml version="1.0"?>',
        '<prop.map version="4">',
        '<prop.list>',
        '<prop.pair>',
        '<key>ActivePluginIDs</key>',
        '<prop.list>',
        '<prop.pair>',
        '<key>PluginID0</key>',
        '<ustring>Other.Surface</ustring>',
        '</prop.pair>',
        '</prop.list>',
        '</prop.pair>',
        '<prop.pair>',
        '<key>PluginList</key>',
        '<prop.list>',
        '<prop.pair>',
        '<key>C:\\Other\\Other.acsrf</key>',
        '<prop.list>',
        '<prop.pair><key>ID</key><ustring>Other.Surface</ustring></prop.pair>',
        '<prop.pair><key>Name</key><ustring>Other Surface</ustring></prop.pair>',
        '</prop.list>',
        '</prop.pair>',
        '</prop.list>',
        '</prop.pair>',
        '</prop.list>',
        '</prop.map>',
      ].join('\r\n'),
      'utf8',
    );

    // Staged bundle with uxp-bridge + controlsurface
    fs.mkdirSync(path.join(stagingDir, 'CSXS'), { recursive: true });
    fs.mkdirSync(path.join(stagingDir, 'client'), { recursive: true });
    fs.mkdirSync(path.join(stagingDir, 'jsx'), { recursive: true });
    fs.mkdirSync(path.join(stagingDir, 'uxp-bridge'), { recursive: true });
    fs.mkdirSync(path.join(stagingDir, 'controlsurface'), { recursive: true });
    fs.writeFileSync(path.join(stagingDir, 'CSXS', 'manifest.xml'), '<new-manifest/>', 'utf8');
    fs.writeFileSync(path.join(stagingDir, 'client', 'index.html'), '<html>new</html>', 'utf8');
    fs.writeFileSync(path.join(stagingDir, 'jsx', 'albert-ppro.jsx'), 'var NEW=2;', 'utf8');
    fs.writeFileSync(path.join(stagingDir, 'uxp-bridge', 'manifest.json'), '{"id":"com.albert.bridge"}', 'utf8');
    fs.writeFileSync(path.join(stagingDir, 'uxp-bridge', 'index.html'), '<html>uxp</html>', 'utf8');
    fs.writeFileSync(path.join(stagingDir, 'uxp-bridge', 'index.js'), 'console.log("uxp");', 'utf8');
    fs.writeFileSync(path.join(stagingDir, 'controlsurface', 'Albert_ControlSurface.acsrf'), 'BINARY-ACSRF-TEST', 'utf8');
    fs.writeFileSync(path.join(stagingDir, 'controlsurface', 'install-control-surface.ps1'), 'throw "should-not-run";', 'utf8');

    fs.mkdirSync(path.dirname(jobFile), { recursive: true });
    fs.writeFileSync(
      jobFile,
      JSON.stringify({
        targetDir,
        stagedDir: stagingDir,
        resultFile,
        version: '1.4.0',
        hostProcesses: [],
      }),
      'utf8',
    );

    const run = spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        SWAP_SCRIPT_PATH,
        '-Relaunched',
        '-Job',
        jobFile,
        '-PostCloseDelaySeconds',
        '0',
        '-AppDataDir',
        appDataDir,
        '-LocalAppDataDir',
        localAppDataDir,
        '-ProgramFilesDir',
        programFilesDir,
        '-SkipControlSurfaceInstall',
      ],
      { encoding: 'utf8', windowsHide: true },
    );

    expect(run.status).toBe(0);
    expect(readPendingUpdaterResult(dataDir)).toEqual({
      status: 'installed',
      version: '1.4.0',
    });

    // UXP bridge deployed and stale file removed
    expect(fs.readFileSync(path.join(uxpTargetDir, 'manifest.json'), 'utf8')).toBe('{"id":"com.albert.bridge"}');
    expect(fs.readFileSync(path.join(uxpTargetDir, 'index.html'), 'utf8')).toBe('<html>uxp</html>');
    expect(fs.readFileSync(path.join(uxpTargetDir, 'index.js'), 'utf8')).toBe('console.log("uxp");');
    expect(fs.existsSync(path.join(uxpTargetDir, 'stale-uxp.txt'))).toBe(false);

    // PluginsInfo preserves existing entry and registers com.albert.bridge
    const pluginsDoc = JSON.parse(fs.readFileSync(pluginsInfoPath, 'utf8'));
    expect(pluginsDoc.plugins).toHaveLength(2);
    expect(pluginsDoc.plugins[0]).toEqual({
      pluginId: 'com.other.plugin',
      name: 'Other Plugin',
      status: 'enabled',
    });
    expect(pluginsDoc.plugins[1]).toMatchObject({
      pluginId: 'com.albert.bridge',
      name: 'Albert',
      status: 'enabled',
      type: 'uxp',
      versionString: '0.1.0',
    });

    // ControlSurfaceSettings.xml patched in 25.0 (preserving Other.Surface) and created in 27.0
    const expectedAcsrfInstallPath = path.join(
      programFilesDir,
      'Adobe',
      'Common',
      'Plug-ins',
      'ControlSurface',
      'Albert_ControlSurface.acsrf',
    );
    const updatedXml25 = fs.readFileSync(xml25Path, 'utf8');
    expect(updatedXml25).toContain('<ustring>Other.Surface</ustring>');
    expect(updatedXml25).toContain('<key>PluginID1</key>');
    expect(updatedXml25).toContain('<ustring>Albert.ControlSurface</ustring>');
    expect(updatedXml25).toContain(`<key>${expectedAcsrfInstallPath}</key>`);

    const xml27Path = path.join(appDataDir, 'Adobe', 'Premiere Pro', '27.0', 'ControlSurface', 'ControlSurfaceSettings.xml');
    expect(fs.existsSync(xml27Path)).toBe(true);
    const createdXml27 = fs.readFileSync(xml27Path, 'utf8');
    expect(createdXml27).toContain('<ustring>Albert.ControlSurface</ustring>');
    expect(createdXml27).toContain(`<key>${expectedAcsrfInstallPath}</key>`);

    // ControlSurface binary staged under localAppDataDir without touching ProgramFiles
    expect(
      fs.readFileSync(path.join(localAppDataDir, 'Albert', 'controlsurface', 'Albert_ControlSurface.acsrf'), 'utf8'),
    ).toBe('BINARY-ACSRF-TEST');
    expect(
      fs.readFileSync(path.join(localAppDataDir, 'Albert', 'controlsurface', 'install-control-surface.ps1'), 'utf8'),
    ).toBe('throw "should-not-run";');
    expect(fs.existsSync(expectedAcsrfInstallPath)).toBe(false);
  });
});
