import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { PreviewGenerator, runProcess } from '../src/node/previewGenerator';
import { getNodeModule } from '../src/node/fsBridge';
import type { AssetItem } from '../src/shared/types';

function findFirstByExt(dir: string, ext: string): string | null {
  if (!fs.existsSync(dir)) return null;
  const stack = [dir];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      if (entry.name.startsWith('_') || entry.name === '(Footage)') continue;
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (path.extname(entry.name).toLowerCase() === ext) return full;
    }
  }
  return null;
}

describe('PreviewGenerator', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-prev-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('generates poster PNG and WebM/WebP preview for real mp4 and peaks for real wav when ffmpeg is present', async () => {
    const mp4 = findFirstByExt('D:\\MH_Export', '.mp4');
    const wav = findFirstByExt('D:\\MH_Export', '.wav');
    const realMogrt =
      'C:\\Users\\dejot\\AppData\\Roaming\\Adobe\\Common\\Motion Graphics Templates\\(a) - Insert Sites.mogrt';

    const gen = new PreviewGenerator({ cacheDir: tmpDir });

    if (mp4) {
      const stat = fs.statSync(mp4);
      const item: AssetItem = {
        id: 'vid-1',
        name: path.basename(mp4, '.mp4'),
        fileName: path.basename(mp4),
        ext: '.mp4',
        kind: 'video',
        path: mp4,
        rootId: 'mh',
        folderPath: path.dirname(mp4),
        relativeFolder: 'sample',
        sizeBytes: stat.size,
        mtimeMs: stat.mtimeMs,
      };
      const res = await gen.generatePreview(item);
      expect(res.posterPath).toBeTruthy();
      expect(fs.existsSync(res.posterPath!)).toBe(true);
      expect(res.previewWebpPath).toBeTruthy();
      expect(fs.existsSync(res.previewWebpPath!)).toBe(true);
      expect(res.previewVideoPath).toBeTruthy();
      expect(fs.existsSync(res.previewVideoPath!)).toBe(true);
    }

    if (wav) {
      const stat = fs.statSync(wav);
      const item: AssetItem = {
        id: 'aud-1',
        name: path.basename(wav, '.wav'),
        fileName: path.basename(wav),
        ext: '.wav',
        kind: 'audio',
        path: wav,
        rootId: 'mh',
        folderPath: path.dirname(wav),
        relativeFolder: 'sample',
        sizeBytes: stat.size,
        mtimeMs: stat.mtimeMs,
      };
      const res = await gen.generatePreview(item);
      expect(res.waveformPeaks).toBeTruthy();
      expect(res.waveformPeaks!.length).toBeGreaterThan(8);
    }

    if (fs.existsSync(realMogrt)) {
      const stat = fs.statSync(realMogrt);
      const item: AssetItem = {
        id: 'mog-1',
        name: '(a) - Insert Sites',
        fileName: '(a) - Insert Sites.mogrt',
        ext: '.mogrt',
        kind: 'mogrt',
        path: realMogrt,
        rootId: 'common',
        folderPath: path.dirname(realMogrt),
        relativeFolder: '',
        sizeBytes: stat.size,
        mtimeMs: stat.mtimeMs,
      };
      const res = await gen.generatePreview(item);
      expect(res.posterPath).toBeTruthy();
      expect(fs.existsSync(res.posterPath!)).toBe(true);
      expect(res.previewWebpPath).toBeTruthy();
      expect(fs.existsSync(res.previewWebpPath!)).toBe(true);
    }

    const mhSample =
      'G:\\(a)Premiere - MOGRT - Organizados (06-04)\\MOGRT\\3D Text Animation\\Text Animation 01.mogrt';
    if (fs.existsSync(mhSample)) {
      const stat = fs.statSync(mhSample);
      const item: AssetItem = {
        id: 'mog-mh-sprite',
        name: 'Text Animation 01',
        fileName: 'Text Animation 01.mogrt',
        ext: '.mogrt',
        kind: 'mogrt',
        path: mhSample,
        rootId: 'g-mogrts',
        folderPath: path.dirname(mhSample),
        relativeFolder: '3D Text Animation',
        sizeBytes: stat.size,
        mtimeMs: stat.mtimeMs,
      };
      const res = await gen.generatePreview(item);
      expect(res.posterPath).toBeTruthy();
      expect(fs.existsSync(res.posterPath!)).toBe(true);
      expect(res.previewWebpPath).toBeTruthy();
      expect(fs.existsSync(res.previewWebpPath!)).toBe(true);
    }
  }, 30000);

  it('rejects all-black embedded MOGRT thumb.png and promotes non-blank captured posters', async () => {
    const ffmpegBin = path.join(
      process.env.LOCALAPPDATA || '',
      'Microsoft',
      'WinGet',
      'Links',
      'ffmpeg.exe',
    );
    if (!fs.existsSync(ffmpegBin)) return;

    const libDir = path.join(tmpDir, 'mogrt-lib');
    fs.mkdirSync(libDir, { recursive: true });
    const blackPngPath = path.join(tmpDir, 'black.png');
    const brightPngPath = path.join(tmpDir, 'bright.png');
    execFileSync(ffmpegBin, ['-y', '-f', 'lavfi', '-i', 'color=c=black:s=64x36:d=1', '-frames:v', '1', blackPngPath]);
    execFileSync(ffmpegBin, ['-y', '-f', 'lavfi', '-i', 'color=c=#3d8bff:s=64x36:d=1', '-frames:v', '1', brightPngPath]);

    const zip = new JSZip();
    zip.file('definition.json', JSON.stringify({ capsuleID: 'blank-id', clientControls: [] }));
    zip.file('thumb.png', fs.readFileSync(blackPngPath));
    const mogrtPath = path.join(libDir, 'BlankIntro.mogrt');
    fs.writeFileSync(mogrtPath, await zip.generateAsync({ type: 'nodebuffer' }));

    const item: AssetItem = {
      id: 'mog-blank-test',
      name: 'BlankIntro',
      fileName: 'BlankIntro.mogrt',
      ext: '.mogrt',
      kind: 'mogrt',
      path: mogrtPath,
      rootId: 'lib',
      folderPath: libDir,
      relativeFolder: '',
      sizeBytes: fs.statSync(mogrtPath).size,
      mtimeMs: 1000,
    };

    const gen = new PreviewGenerator({ cacheDir: path.join(tmpDir, 'cache'), ffmpegPath: ffmpegBin });
    const blankRes = await gen.generatePreview(item);
    expect(blankRes.posterPath).toBeNull();

    // Reject black captured frame, then accept bright captured frame (and rescue Premiere `.png.png`!)
    expect(await gen.finalizeCapturedMogrtPoster(item, blackPngPath)).toBeNull();
    const captured = await gen.finalizeCapturedMogrtPoster(item, brightPngPath);
    expect(captured?.posterPath).toBeTruthy();
    expect(fs.existsSync(captured!.posterPath!)).toBe(true);
    expect(gen.getCachedPreview(item)?.posterPath).toBe(captured!.posterPath);

    const doubledTarget = path.join(libDir, '_AlbertPreviews', 'DoubledExt.png');
    fs.mkdirSync(path.dirname(doubledTarget), { recursive: true });
    fs.copyFileSync(brightPngPath, `${doubledTarget}.png`);
    const doubledItem: AssetItem = {
      ...item,
      id: 'mog-doubled-ext',
      name: 'DoubledExt',
      fileName: 'DoubledExt.mogrt',
      path: path.join(libDir, 'DoubledExt.mogrt'),
    };
    fs.copyFileSync(mogrtPath, doubledItem.path);
    const rescued = await gen.finalizeCapturedMogrtPoster(doubledItem, doubledTarget);
    expect(rescued?.posterPath).toBeTruthy();
    expect(fs.existsSync(rescued!.posterPath!)).toBe(true);

    // Multi-frame live capture filters blank frames, creates animated preview.webp + sidecar, and cleans temp frames
    const frameTargets = gen.getMogrtCaptureFrameTargets(doubledItem, 3);
    fs.copyFileSync(blackPngPath, `${frameTargets.framePaths[0]}.png`);
    fs.copyFileSync(brightPngPath, frameTargets.framePaths[1]);
    fs.copyFileSync(brightPngPath, `${frameTargets.framePaths[2]}.png`);
    const multiRes = await gen.finalizeCapturedMogrtFrames(doubledItem, frameTargets.framePaths);
    expect(multiRes?.posterPath).toBeTruthy();
    expect(multiRes?.previewWebpPath).toBeTruthy();
    expect(fs.existsSync(multiRes!.previewWebpPath!)).toBe(true);
    expect(fs.existsSync(frameTargets.framePaths[0])).toBe(false);
    expect(fs.existsSync(`${frameTargets.framePaths[0]}.png`)).toBe(false);
    expect(fs.existsSync(frameTargets.posterPath)).toBe(true);
  }, 20000);

  it('decodes ancestor _Mister Horse Previews vertical spritesheets into poster PNG + animated WebP', async () => {
    const ffmpegBin = path.join(
      process.env.LOCALAPPDATA || '',
      'Microsoft',
      'WinGet',
      'Links',
      'ffmpeg.exe',
    );
    if (!fs.existsSync(ffmpegBin)) return;

    const packRoot = path.join(tmpDir, 'pack');
    const catDir = path.join(packRoot, 'Text Presets');
    const spriteDir = path.join(packRoot, '_Mister Horse Previews', 'Text Presets');
    fs.mkdirSync(catDir, { recursive: true });
    fs.mkdirSync(spriteDir, { recursive: true });

    const mogrtFile = path.join(catDir, 'HeroSlide.mogrt');
    const zip = new JSZip();
    zip.file('definition.json', JSON.stringify({ capsuleID: 'hero-slide', clientControls: [] }));
    fs.writeFileSync(mogrtFile, await zip.generateAsync({ type: 'nodebuffer' }));

    // Build a 320x1800 10-tile vertical spritesheet (first tile black, later tiles bright teal)
    const spriteImg = path.join(spriteDir, 'HeroSlide.mogrt.jpg');
    execFileSync(ffmpegBin, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=black:s=320x180:d=1',
      '-f',
      'lavfi',
      '-i',
      'color=c=#3d8bff:s=320x1620:d=1',
      '-filter_complex',
      '[0:v][1:v]vstack=inputs=2',
      '-frames:v',
      '1',
      spriteImg,
    ]);

    const item: AssetItem = {
      id: 'mog-sprite-test',
      name: 'HeroSlide',
      fileName: 'HeroSlide.mogrt',
      ext: '.mogrt',
      kind: 'mogrt',
      path: mogrtFile,
      rootId: 'pack',
      folderPath: catDir,
      relativeFolder: 'Text Presets',
      sizeBytes: fs.statSync(mogrtFile).size,
      mtimeMs: 1234,
    };

    const gen = new PreviewGenerator({ cacheDir: path.join(tmpDir, 'cache-sprite'), ffmpegPath: ffmpegBin });
    const res = await gen.generatePreview(item);
    expect(res.posterPath).toBeTruthy();
    expect(fs.existsSync(res.posterPath!)).toBe(true);
    expect(res.previewWebpPath).toBeTruthy();
    expect(fs.existsSync(res.previewWebpPath!)).toBe(true);
  }, 20000);

  it('strips UTF-8 BOM from cached meta.json in getCachedPreview', async () => {
    const mogrtFile = path.join(tmpDir, 'Sample.mogrt');
    fs.writeFileSync(mogrtFile, 'stub-mogrt', 'utf8');
    const posterSrc = path.join(tmpDir, 'src-poster.png');
    fs.writeFileSync(posterSrc, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

    const item: AssetItem = {
      id: 'bom-meta-item',
      name: 'Sample',
      fileName: 'Sample.mogrt',
      ext: '.mogrt',
      kind: 'mogrt',
      path: mogrtFile,
      rootId: 'r',
      folderPath: tmpDir,
      relativeFolder: '',
      sizeBytes: 10,
      mtimeMs: 5000,
      durationSeconds: 3,
      width: 1920,
      height: 1080,
    };
    const cacheDir = path.join(tmpDir, 'cache-bom');
    const gen = new PreviewGenerator({ cacheDir, ffmpegPath: path.join(tmpDir, 'missing-ffmpeg') });
    const finalized = await gen.finalizeCapturedMogrtFrames(item, [posterSrc]);
    expect(finalized?.durationSeconds).toBe(3);

    const subdirs = fs.readdirSync(cacheDir);
    expect(subdirs).toHaveLength(1);
    const metaPath = path.join(cacheDir, subdirs[0], 'meta.json');
    const existingRaw = fs.readFileSync(metaPath, 'utf8');
    fs.writeFileSync(metaPath, `\uFEFF${existingRaw}`, 'utf8');

    const cached = gen.getCachedPreview(item);
    expect(cached?.durationSeconds).toBe(3);
    expect(cached?.posterPath).toBeTruthy();
  });

  it('kills hung ffmpeg/ffprobe child processes on timeout instead of hanging indefinitely (A-10)', async () => {
    const fakeMp4 = path.join(tmpDir, 'hung.mp4');
    fs.writeFileSync(fakeMp4, 'stub-mp4', 'utf8');
    const item: AssetItem = {
      id: 'hung-vid-1',
      name: 'hung',
      fileName: 'hung.mp4',
      ext: '.mp4',
      kind: 'video',
      path: fakeMp4,
      rootId: 'r',
      folderPath: tmpDir,
      relativeFolder: '',
      sizeBytes: 8,
      mtimeMs: 1234,
    };

    const cp = getNodeModule('child_process');
    const spawnedKills: ReturnType<typeof vi.fn>[] = [];
    const spawnSpy = vi.spyOn(cp, 'spawn').mockImplementation((() => {
      const child = new EventEmitter() as EventEmitter & {
        stdout: EventEmitter;
        stderr: EventEmitter;
        killed: boolean;
        kill: ReturnType<typeof vi.fn>;
      };
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.killed = false;
      const killMock = vi.fn(() => {
        child.killed = true;
        queueMicrotask(() => {
          child.emit('close', null);
        });
        return true;
      });
      child.kill = killMock;
      spawnedKills.push(killMock);
      queueMicrotask(() => {
        child.stderr.emit('data', Buffer.from('hung stderr noise\n'));
      });
      return child as unknown as ReturnType<typeof cp.spawn>;
    }) as typeof cp.spawn);

    vi.useFakeTimers();
    try {
      const gen = new PreviewGenerator({
        cacheDir: path.join(tmpDir, 'cache-hung'),
        ffmpegPath: 'fake-ffmpeg',
        ffprobePath: 'fake-ffprobe',
      });
      let settled = false;
      const runPromise = gen.generatePreview(item).then((res) => {
        settled = true;
        return res;
      });

      for (let i = 0; i < 8 && !settled; i++) {
        await vi.advanceTimersByTimeAsync(65_000);
      }

      expect(settled).toBe(true);
      const res = await runPromise;
      expect(res.posterPath).toBeNull();
      expect(spawnedKills.length).toBeGreaterThan(0);
      for (const killMock of spawnedKills) {
        expect(killMock).toHaveBeenCalled();
      }
    } finally {
      vi.useRealTimers();
      spawnSpy.mockRestore();
    }
  });

  it('runProcess terminates a live sleeping OS child on timeout and bounds stderr output (A-10)', async () => {
    const startedAt = Date.now();
    const res = await runProcess(
      process.execPath,
      ['-e', 'process.stderr.write("E".repeat(4096)); setInterval(() => {}, 1000);'],
      { timeoutMs: 150, killGraceMs: 100, maxStderrBytes: 512 },
    );
    expect(Date.now() - startedAt).toBeLessThan(3000);
    expect(res.timedOut).toBe(true);
    expect(res.code).toBe(-1);
    expect(res.stderr).toContain('[timed out after 150ms]');
    expect(Buffer.byteLength(res.stderr, 'utf8')).toBeLessThan(650);
  });
});
