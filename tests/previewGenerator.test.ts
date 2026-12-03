import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { PreviewGenerator } from '../src/node/previewGenerator';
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

    const blackSample =
      'G:\\(a)Premiere - MOGRT - Organizados (06-04)\\MOGRT\\3D Text Animation\\Text Animation 01.mogrt';
    if (fs.existsSync(blackSample)) {
      const stat = fs.statSync(blackSample);
      const item: AssetItem = {
        id: 'mog-black',
        name: 'Text Animation 01',
        fileName: 'Text Animation 01.mogrt',
        ext: '.mogrt',
        kind: 'mogrt',
        path: blackSample,
        rootId: 'g-mogrts',
        folderPath: path.dirname(blackSample),
        relativeFolder: '3D Text Animation',
        sizeBytes: stat.size,
        mtimeMs: stat.mtimeMs,
      };
      const res = await gen.generatePreview(item);
      expect(res.posterPath).toBeNull();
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

    // Reject black captured frame, then accept bright captured frame
    expect(await gen.finalizeCapturedMogrtPoster(item, blackPngPath)).toBeNull();
    const captured = await gen.finalizeCapturedMogrtPoster(item, brightPngPath);
    expect(captured?.posterPath).toBeTruthy();
    expect(fs.existsSync(captured!.posterPath!)).toBe(true);
    expect(gen.getCachedPreview(item)?.posterPath).toBe(captured!.posterPath);
  }, 20000);
});
