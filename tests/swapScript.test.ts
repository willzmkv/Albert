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
});
