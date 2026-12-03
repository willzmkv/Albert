import type { AssetItem, PreviewAssets } from '../shared/types';
import { getNodeBuffer, getNodeModule, getNodeProcess } from './fsBridge';
import { extractMogrtThumbnails } from './mogrtParser';

export const PREVIEW_SCHEMA_VERSION = 2;

export interface PreviewGeneratorOptions {
  cacheDir: string;
  ffmpegPath?: string;
  ffprobePath?: string;
  maxConcurrency?: number;
}

function resolveBinary(explicit: string | undefined, binaryName: string): string {
  const fs = getNodeModule('fs');
  const path = getNodeModule('path');
  const os = getNodeModule('os');

  if (explicit && fs.existsSync(explicit)) return explicit;

  const localAppData = getNodeProcess().env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const wingetCandidate = path.join(localAppData, 'Microsoft', 'WinGet', 'Links', `${binaryName}.exe`);
  if (fs.existsSync(wingetCandidate)) return wingetCandidate;

  return binaryName;
}

function runProcess(bin: string, args: string[]): Promise<{ code: number; stdout: Buffer; stderr: string }> {
  const cp = getNodeModule('child_process');
  return new Promise((resolve, reject) => {
    const child = cp.spawn(bin, args, { windowsHide: true });
    const NodeBuffer = getNodeBuffer();
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];

    child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk));
    child.on('error', (err: Error) => reject(err));
    child.on('close', (code: number | null) => {
      resolve({
        code: code ?? -1,
        stdout: NodeBuffer.concat(stdoutChunks),
        stderr: NodeBuffer.concat(stderrChunks).toString('utf8'),
      });
    });
  });
}

function computePeaksFromFloat32(buf: Buffer, barCount = 48): number[] {
  const sampleCount = Math.floor(buf.length / 4);
  if (sampleCount === 0) return Array(barCount).fill(0.1);
  const blockSize = Math.max(1, Math.floor(sampleCount / barCount));
  const peaks: number[] = [];
  let maxPeak = 0.0001;

  for (let i = 0; i < barCount; i++) {
    const start = i * blockSize;
    const end = Math.min(sampleCount, start + blockSize);
    let peak = 0;
    for (let s = start; s < end; s++) {
      const val = Math.abs(buf.readFloatLE(s * 4));
      if (val > peak) peak = val;
    }
    if (peak > maxPeak) maxPeak = peak;
    peaks.push(peak);
  }

  return peaks.map((p) => Number(Math.max(0.06, Math.min(1, p / maxPeak)).toFixed(3)));
}

function isRawRgbaBlankOrSolid(raw: Buffer): boolean {
  if (!raw || raw.length < 16) return true;
  let visiblePixels = 0;
  let minLum = 255;
  let maxLum = 0;
  for (let i = 0; i < raw.length; i += 4) {
    const a = raw[i + 3];
    if (a > 16) {
      visiblePixels++;
      const lum = Math.max(raw[i], raw[i + 1], raw[i + 2]);
      if (lum < minLum) minLum = lum;
      if (lum > maxLum) maxLum = lum;
    }
  }
  if (visiblePixels < 8) return true;
  if (maxLum <= 12) return true;
  if (maxLum - minLum <= 4 && minLum <= 16) return true;
  return false;
}

export class PreviewGenerator {
  private readonly cacheDir: string;
  private readonly ffmpeg: string;
  private readonly ffprobe: string;
  private readonly maxConcurrency: number;
  private active = 0;
  private readonly queue: Array<() => void> = [];
  private readonly inflight = new Map<string, Promise<PreviewAssets>>();

  constructor(options: PreviewGeneratorOptions) {
    this.cacheDir = options.cacheDir;
    this.ffmpeg = resolveBinary(options.ffmpegPath, 'ffmpeg');
    this.ffprobe = resolveBinary(options.ffprobePath, 'ffprobe');
    this.maxConcurrency = options.maxConcurrency ?? 2;
    const fs = getNodeModule('fs');
    if (!fs.existsSync(this.cacheDir)) {
      fs.mkdirSync(this.cacheDir, { recursive: true });
    }
  }

  public getCachedPreview(item: AssetItem): PreviewAssets | null {
    const fs = getNodeModule('fs');
    const path = getNodeModule('path');
    const dir = this.getItemCacheDir(item);
    const metaPath = path.join(dir, 'meta.json');
    if (!fs.existsSync(metaPath)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as PreviewAssets;
      if (parsed.schemaVersion !== PREVIEW_SCHEMA_VERSION) return null;
      if (parsed.posterPath && !fs.existsSync(parsed.posterPath)) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  public generatePreview(item: AssetItem): Promise<PreviewAssets> {
    const cached = this.getCachedPreview(item);
    if (cached) return Promise.resolve(cached);

    const key = this.getItemCacheKey(item);
    const existing = this.inflight.get(key);
    if (existing) return existing;

    const promise = this.enqueue(() => this.buildPreview(item)).finally(() => {
      this.inflight.delete(key);
    });
    this.inflight.set(key, promise);
    return promise;
  }

  public getMogrtCaptureTargetPath(item: AssetItem): string {
    const path = getNodeModule('path');
    const dir = path.dirname(item.path);
    const base = path.basename(item.path, path.extname(item.path));
    return path.join(dir, '_AlbertPreviews', `${base}.png`);
  }

  public async finalizeCapturedMogrtPoster(
    item: AssetItem,
    capturedPngPath: string,
  ): Promise<PreviewAssets | null> {
    const fs = getNodeModule('fs');
    const path = getNodeModule('path');
    if (!fs.existsSync(capturedPngPath)) return null;

    const blank = await this.isBlankVisualFile(capturedPngPath);
    if (blank) return null;

    const itemDir = this.getItemCacheDir(item);
    fs.mkdirSync(itemDir, { recursive: true });
    const posterPath = path.join(itemDir, 'poster.png');

    try {
      const res = await runProcess(this.ffmpeg, [
        '-y',
        '-i',
        capturedPngPath,
        '-vf',
        'scale=320:-2:flags=lanczos',
        posterPath,
      ]);
      if (res.code !== 0 || !fs.existsSync(posterPath)) {
        fs.copyFileSync(capturedPngPath, posterPath);
      }
    } catch {
      fs.copyFileSync(capturedPngPath, posterPath);
    }

    const existing = this.getCachedPreview(item);
    const result: PreviewAssets = {
      schemaVersion: PREVIEW_SCHEMA_VERSION,
      posterPath,
      previewVideoPath: existing?.previewVideoPath ?? null,
      previewWebpPath: existing?.previewWebpPath ?? null,
      waveformPeaks: existing?.waveformPeaks ?? null,
      durationSeconds: item.durationSeconds ?? existing?.durationSeconds ?? null,
      width: item.width ?? existing?.width ?? null,
      height: item.height ?? existing?.height ?? null,
    };
    fs.writeFileSync(path.join(itemDir, 'meta.json'), JSON.stringify(result), 'utf8');
    return result;
  }

  private getItemCacheKey(item: AssetItem): string {
    const crypto = getNodeModule('crypto');
    return crypto
      .createHash('sha1')
      .update(`${item.path.toLowerCase()}|${item.sizeBytes}|${Math.floor(item.mtimeMs)}`)
      .digest('hex')
      .slice(0, 20);
  }

  private getItemCacheDir(item: AssetItem): string {
    const path = getNodeModule('path');
    return path.join(this.cacheDir, this.getItemCacheKey(item));
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      const run = () => {
        this.active++;
        fn()
          .then(resolve, reject)
          .finally(() => {
            this.active--;
            const next = this.queue.shift();
            if (next) next();
          });
      };

      if (this.active < this.maxConcurrency) {
        run();
      } else {
        this.queue.push(run);
      }
    });
  }

  private async isBlankVisualFile(imagePath: string): Promise<boolean> {
    try {
      const res = await runProcess(this.ffmpeg, [
        '-v',
        'error',
        '-i',
        imagePath,
        '-vf',
        'scale=48:27',
        '-frames:v',
        '1',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgba',
        'pipe:1',
      ]);
      if (res.code !== 0 || res.stdout.length === 0) return false;
      return isRawRgbaBlankOrSolid(res.stdout);
    } catch {
      // If ffmpeg is unavailable in sandboxed unit tests, accept valid PNG bytes
      return false;
    }
  }

  private findMogrtSidecarPreview(mogrtPath: string): {
    videoPath: string | null;
    webpOrGifPath: string | null;
    imagePath: string | null;
  } {
    const fs = getNodeModule('fs');
    const path = getNodeModule('path');
    const dir = path.dirname(mogrtPath);
    const fileName = path.basename(mogrtPath);
    const baseName = path.basename(mogrtPath, path.extname(mogrtPath));

    const dirs = [
      path.join(dir, '_AlbertPreviews'),
      path.join(dir, '_Previews'),
      path.join(dir, 'Previews'),
      path.join(dir, '.thumbs'),
      path.join(dir, '_Mister Horse Previews'),
      dir,
    ];
    const stems = [baseName, fileName];

    let videoPath: string | null = null;
    let webpOrGifPath: string | null = null;
    let imagePath: string | null = null;

    for (const d of dirs) {
      if (!fs.existsSync(d)) continue;
      for (const stem of stems) {
        if (!videoPath) {
          for (const ext of ['.mp4', '.mov', '.webm']) {
            const p = path.join(d, `${stem}${ext}`);
            if (fs.existsSync(p)) {
              videoPath = p;
              break;
            }
          }
        }
        if (!webpOrGifPath) {
          for (const ext of ['.webp', '.gif']) {
            const p = path.join(d, `${stem}${ext}`);
            if (fs.existsSync(p)) {
              webpOrGifPath = p;
              break;
            }
          }
        }
        if (!imagePath) {
          for (const ext of ['.png', '.jpg', '.jpeg']) {
            const p = path.join(d, `${stem}${ext}`);
            if (fs.existsSync(p)) {
              imagePath = p;
              break;
            }
          }
        }
      }
    }

    return { videoPath, webpOrGifPath, imagePath };
  }

  private async buildPreview(item: AssetItem): Promise<PreviewAssets> {
    const fs = getNodeModule('fs');
    const path = getNodeModule('path');
    const itemDir = this.getItemCacheDir(item);
    fs.mkdirSync(itemDir, { recursive: true });

    let result: PreviewAssets = {
      schemaVersion: PREVIEW_SCHEMA_VERSION,
      posterPath: null,
      previewVideoPath: null,
      previewWebpPath: null,
      waveformPeaks: null,
      durationSeconds: item.durationSeconds ?? null,
      width: item.width ?? null,
      height: item.height ?? null,
    };

    if (item.kind === 'mogrt') {
      result = await this.buildMogrtPreview(item, itemDir, result);
    } else if (item.kind === 'video') {
      result = await this.buildVideoPreview(item.path, itemDir, result);
    } else if (item.kind === 'image') {
      result = await this.buildImagePreview(item.path, itemDir, result);
    } else if (item.kind === 'audio') {
      result = await this.buildAudioPreview(item.path, itemDir, result);
    }

    result.schemaVersion = PREVIEW_SCHEMA_VERSION;
    fs.writeFileSync(path.join(itemDir, 'meta.json'), JSON.stringify(result), 'utf8');
    return result;
  }

  private async buildMogrtPreview(
    item: AssetItem,
    itemDir: string,
    base: PreviewAssets,
  ): Promise<PreviewAssets> {
    const fs = getNodeModule('fs');
    const path = getNodeModule('path');
    const buf = await fs.promises.readFile(item.path);
    const { thumbPng, thumbMp4 } = await extractMogrtThumbnails(buf);

    if (thumbMp4) {
      const tempMp4 = path.join(itemDir, 'thumb_src.mp4');
      await fs.promises.writeFile(tempMp4, thumbMp4);
      try {
        base = await this.buildVideoPreview(tempMp4, itemDir, base);
      } finally {
        try {
          fs.unlinkSync(tempMp4);
        } catch {
          // ignore cleanup failure
        }
      }
    }

    const sidecar = this.findMogrtSidecarPreview(item.path);
    if (!base.previewWebpPath && !base.previewVideoPath && sidecar.videoPath) {
      base = await this.buildVideoPreview(sidecar.videoPath, itemDir, base);
    }

    if (!base.posterPath && sidecar.webpOrGifPath) {
      const candidatePoster = path.join(itemDir, 'poster.png');
      try {
        const res = await runProcess(this.ffmpeg, [
          '-y',
          '-i',
          sidecar.webpOrGifPath,
          '-vf',
          'thumbnail=24,scale=320:-2:flags=lanczos',
          '-frames:v',
          '1',
          candidatePoster,
        ]);
        if (
          res.code === 0 &&
          fs.existsSync(candidatePoster) &&
          !(await this.isBlankVisualFile(candidatePoster))
        ) {
          base.posterPath = candidatePoster;
          base.previewWebpPath = base.previewWebpPath ?? sidecar.webpOrGifPath;
        } else if (fs.existsSync(candidatePoster)) {
          try {
            fs.unlinkSync(candidatePoster);
          } catch {}
        }
      } catch {}
    }

    if (!base.posterPath && sidecar.imagePath) {
      const blankImg = await this.isBlankVisualFile(sidecar.imagePath);
      if (!blankImg) {
        const posterPath = path.join(itemDir, 'poster.png');
        try {
          const res = await runProcess(this.ffmpeg, [
            '-y',
            '-i',
            sidecar.imagePath,
            '-vf',
            'scale=320:-2:flags=lanczos',
            posterPath,
          ]);
          base.posterPath =
            res.code === 0 && fs.existsSync(posterPath) ? posterPath : sidecar.imagePath;
        } catch {
          base.posterPath = sidecar.imagePath;
        }
      }
    }

    if (!base.posterPath && thumbPng) {
      const posterPath = path.join(itemDir, 'poster.png');
      await fs.promises.writeFile(posterPath, thumbPng);
      const isBlank = await this.isBlankVisualFile(posterPath);
      if (isBlank) {
        try {
          fs.unlinkSync(posterPath);
        } catch {}
      } else {
        base.posterPath = posterPath;
      }
    }

    return base;
  }

  private async buildVideoPreview(
    videoPath: string,
    itemDir: string,
    base: PreviewAssets,
  ): Promise<PreviewAssets> {
    const fs = getNodeModule('fs');
    const path = getNodeModule('path');

    const probe = await this.probeMedia(videoPath);
    const dur = probe.durationSeconds ?? base.durationSeconds ?? 2;
    base.durationSeconds = probe.durationSeconds ?? base.durationSeconds;
    base.width = probe.width ?? base.width;
    base.height = probe.height ?? base.height;

    const posterPath = path.join(itemDir, 'poster.png');
    if (!fs.existsSync(posterPath)) {
      const thumbRes = await runProcess(this.ffmpeg, [
        '-y',
        '-i',
        videoPath,
        '-vf',
        'thumbnail=24,scale=320:-2:flags=lanczos',
        '-frames:v',
        '1',
        posterPath,
      ]);
      let ok = thumbRes.code === 0 && fs.existsSync(posterPath);
      if (!ok) {
        const seekSec = dur > 0.8 ? (dur * 0.35).toFixed(2) : '0';
        const posterRes = await runProcess(this.ffmpeg, [
          '-y',
          '-ss',
          seekSec,
          '-i',
          videoPath,
          '-frames:v',
          '1',
          '-vf',
          'scale=320:-2:flags=lanczos',
          posterPath,
        ]);
        ok = posterRes.code === 0 && fs.existsSync(posterPath);
      }
      if (ok && !(await this.isBlankVisualFile(posterPath))) {
        base.posterPath = posterPath;
      } else if (fs.existsSync(posterPath)) {
        try {
          fs.unlinkSync(posterPath);
        } catch {}
      }
    } else if (!(await this.isBlankVisualFile(posterPath))) {
      base.posterPath = posterPath;
    }

    const webpPath = path.join(itemDir, 'preview.webp');
    const webpRes = await runProcess(this.ffmpeg, [
      '-y',
      '-t',
      '5',
      '-i',
      videoPath,
      '-vf',
      'fps=12,scale=280:-2:flags=lanczos',
      '-c:v',
      'libwebp',
      '-lossless',
      '0',
      '-q:v',
      '55',
      '-loop',
      '0',
      webpPath,
    ]);
    if (webpRes.code === 0 && fs.existsSync(webpPath)) {
      base.previewWebpPath = webpPath;
    }

    const webmPath = path.join(itemDir, 'preview.webm');
    const webmRes = await runProcess(this.ffmpeg, [
      '-y',
      '-t',
      '6',
      '-i',
      videoPath,
      '-vf',
      'scale=320:-2',
      '-c:v',
      'libvpx',
      '-b:v',
      '350k',
      '-an',
      webmPath,
    ]);
    if (webmRes.code === 0 && fs.existsSync(webmPath)) {
      base.previewVideoPath = webmPath;
    }

    return base;
  }

  private async buildImagePreview(
    imagePath: string,
    itemDir: string,
    base: PreviewAssets,
  ): Promise<PreviewAssets> {
    const fs = getNodeModule('fs');
    const path = getNodeModule('path');
    const posterPath = path.join(itemDir, 'poster.png');
    const res = await runProcess(this.ffmpeg, [
      '-y',
      '-i',
      imagePath,
      '-vf',
      'scale=280:-2:flags=lanczos',
      posterPath,
    ]);
    base.posterPath = res.code === 0 && fs.existsSync(posterPath) ? posterPath : imagePath;
    return base;
  }

  private async buildAudioPreview(
    audioPath: string,
    _itemDir: string,
    base: PreviewAssets,
  ): Promise<PreviewAssets> {
    const probe = await this.probeMedia(audioPath);
    base.durationSeconds = probe.durationSeconds ?? base.durationSeconds;

    const pcmRes = await runProcess(this.ffmpeg, [
      '-v',
      'error',
      '-i',
      audioPath,
      '-ac',
      '1',
      '-ar',
      '8000',
      '-f',
      'f32le',
      'pipe:1',
    ]);
    if (pcmRes.code === 0 && pcmRes.stdout.length >= 4) {
      base.waveformPeaks = computePeaksFromFloat32(pcmRes.stdout, 48);
    } else {
      base.waveformPeaks = Array(48).fill(0.25);
    }
    return base;
  }

  private async probeMedia(filePath: string): Promise<{
    durationSeconds: number | null;
    width: number | null;
    height: number | null;
  }> {
    try {
      const res = await runProcess(this.ffprobe, [
        '-v',
        'quiet',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        filePath,
      ]);
      if (res.code !== 0) return { durationSeconds: null, width: null, height: null };
      const parsed = JSON.parse(res.stdout.toString('utf8')) as {
        format?: { duration?: string };
        streams?: Array<{ width?: number; height?: number; codec_type?: string }>;
      };
      const dur = parsed.format?.duration ? Number(parsed.format.duration) : null;
      const vid = parsed.streams?.find((s) => s.codec_type === 'video');
      return {
        durationSeconds: Number.isFinite(dur) ? dur : null,
        width: vid?.width ?? null,
        height: vid?.height ?? null,
      };
    } catch {
      return { durationSeconds: null, width: null, height: null };
    }
  }
}
