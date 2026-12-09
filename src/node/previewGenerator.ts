import type { AssetItem, PreviewAssets } from '../shared/types';
import { getNodeBuffer, getNodeModule, getNodeProcess } from './fsBridge';
import { writeAtomicJson } from './atomicFs';
import { extractMogrtThumbnails } from './mogrtParser';

export const PREVIEW_SCHEMA_VERSION = 3;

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

export const DEFAULT_PREVIEW_PROCESS_TIMEOUT_MS = 45_000;
const PROCESS_KILL_GRACE_MS = 1_500;
const MAX_PREVIEW_STDERR_BYTES = 256 * 1024;
const MAX_PREVIEW_STDOUT_BYTES = 64 * 1024 * 1024;

export interface RunPreviewProcessOptions {
  timeoutMs?: number;
  killGraceMs?: number;
  maxStderrBytes?: number;
  maxStdoutBytes?: number;
}

function pushBoundedChunk(
  chunks: Buffer[],
  totalBytes: number,
  chunk: Buffer,
  maxBytes: number,
): number {
  if (totalBytes >= maxBytes || chunk.length === 0) return totalBytes;
  const remaining = maxBytes - totalBytes;
  if (chunk.length <= remaining) {
    chunks.push(chunk);
    return totalBytes + chunk.length;
  }
  chunks.push(chunk.subarray(0, remaining));
  return maxBytes;
}

export function runProcess(
  bin: string,
  args: string[],
  options: RunPreviewProcessOptions = {},
): Promise<{ code: number; stdout: Buffer; stderr: string; timedOut?: boolean }> {
  const cp = getNodeModule('child_process');
  const timeoutMs = Math.max(10, options.timeoutMs ?? DEFAULT_PREVIEW_PROCESS_TIMEOUT_MS);
  const killGraceMs = Math.max(10, options.killGraceMs ?? PROCESS_KILL_GRACE_MS);
  const maxStderrBytes = Math.max(256, options.maxStderrBytes ?? MAX_PREVIEW_STDERR_BYTES);
  const maxStdoutBytes = Math.max(1024, options.maxStdoutBytes ?? MAX_PREVIEW_STDOUT_BYTES);

  return new Promise((resolve, reject) => {
    const child = cp.spawn(bin, args, { windowsHide: true });
    const NodeBuffer = getNodeBuffer();
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let settled = false;
    let timedOut = false;
    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
    let hardResolveHandle: ReturnType<typeof setTimeout> | null = null;

    const clearTimers = () => {
      if (timeoutHandle !== null) {
        clearTimeout(timeoutHandle);
        timeoutHandle = null;
      }
      if (hardResolveHandle !== null) {
        clearTimeout(hardResolveHandle);
        hardResolveHandle = null;
      }
    };

    const finishResolve = (code: number | null) => {
      if (settled) return;
      settled = true;
      clearTimers();
      const stderrText = NodeBuffer.concat(stderrChunks).toString('utf8');
      resolve({
        code: timedOut ? -1 : (code ?? -1),
        stdout: NodeBuffer.concat(stdoutChunks),
        stderr: timedOut
          ? `[timed out after ${timeoutMs}ms]${stderrText ? ` ${stderrText}` : ''}`
          : stderrText,
        ...(timedOut ? { timedOut: true } : {}),
      });
    };

    const finishReject = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimers();
      reject(err);
    };

    timeoutHandle = setTimeout(() => {
      if (settled) return;
      timedOut = true;
      try {
        if (!child.killed) {
          child.kill();
        }
      } catch {
        // Ignore termination failure; grace fallback still settles promise.
      }
      try {
        child.stdout?.destroy?.();
        child.stderr?.destroy?.();
      } catch {
        // Ignore stream teardown errors on already-exiting child.
      }
      hardResolveHandle = setTimeout(() => {
        try {
          if (!child.killed) {
            child.kill('SIGKILL');
          }
        } catch {
          // Best-effort hard kill.
        }
        finishResolve(-1);
      }, killGraceMs);
      hardResolveHandle.unref?.();
    }, timeoutMs);

    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutBytes = pushBoundedChunk(stdoutChunks, stdoutBytes, chunk, maxStdoutBytes);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderrBytes = pushBoundedChunk(stderrChunks, stderrBytes, chunk, maxStderrBytes);
    });
    child.on('error', (err: Error) => finishReject(err));
    child.on('close', (code: number | null) => finishResolve(code));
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
      const parsed = JSON.parse(
        fs.readFileSync(metaPath, 'utf8').replace(/^\uFEFF/, ''),
      ) as PreviewAssets;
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

  public getMogrtCaptureFrameTargets(
    item: AssetItem,
    frameCount = 5,
  ): { posterPath: string; framePaths: string[] } {
    const path = getNodeModule('path');
    const dir = path.dirname(item.path);
    const base = path.basename(item.path, path.extname(item.path));
    const folder = path.join(dir, '_AlbertPreviews');
    const posterPath = path.join(folder, `${base}.png`);
    const framePaths: string[] = [];
    for (let i = 0; i < frameCount; i++) {
      framePaths.push(path.join(folder, `.tmp_${base}_f${i}.png`));
    }
    return { posterPath, framePaths };
  }

  private resolveCapturedImageFile(candidatePath: string): string | null {
    const fs = getNodeModule('fs');
    const noExt = candidatePath.replace(/\.png$/i, '');
    const candidates = [candidatePath, `${candidatePath}.png`, `${noExt}.png`];
    for (const c of candidates) {
      try {
        if (fs.existsSync(c) && fs.statSync(c).size > 0) {
          return c;
        }
      } catch {
        // Ignore stat error
      }
    }
    return null;
  }

  private savePreviewResult(item: AssetItem, result: PreviewAssets): PreviewAssets {
    const fs = getNodeModule('fs');
    const path = getNodeModule('path');
    const itemDir = this.getItemCacheDir(item);
    fs.mkdirSync(itemDir, { recursive: true });
    writeAtomicJson(path.join(itemDir, 'meta.json'), result, false);
    return result;
  }

  public async finalizeCapturedMogrtPoster(
    item: AssetItem,
    capturedPngPath: string,
  ): Promise<PreviewAssets | null> {
    return this.finalizeCapturedMogrtFrames(item, [capturedPngPath]);
  }

  public async finalizeCapturedMogrtFrames(
    item: AssetItem,
    capturedPaths: string[],
  ): Promise<PreviewAssets | null> {
    const fs = getNodeModule('fs');
    const path = getNodeModule('path');
    const resolvedAll: string[] = [];
    for (const p of capturedPaths) {
      const actual = this.resolveCapturedImageFile(p);
      if (actual && !resolvedAll.includes(actual)) {
        resolvedAll.push(actual);
      }
    }
    if (resolvedAll.length === 0) return null;

    const validFrames: string[] = [];
    for (const f of resolvedAll) {
      if (!(await this.isBlankVisualFile(f))) {
        validFrames.push(f);
      }
    }

    const cleanupTempFrames = () => {
      for (const p of resolvedAll) {
        if (path.basename(p).startsWith('.tmp_')) {
          try {
            if (fs.existsSync(p)) fs.unlinkSync(p);
          } catch {
            // ignore temp frame cleanup failure
          }
        }
      }
    };

    try {
      if (validFrames.length === 0) return null;

      const itemDir = this.getItemCacheDir(item);
      fs.mkdirSync(itemDir, { recursive: true });
      const posterPath = path.join(itemDir, 'poster.png');
      const heroSource = validFrames[Math.floor(validFrames.length / 2)];

      try {
        const res = await runProcess(this.ffmpeg, [
          '-y',
          '-i',
          heroSource,
          '-vf',
          'scale=320:-2:flags=lanczos',
          posterPath,
        ]);
        if (res.code !== 0 || !fs.existsSync(posterPath)) {
          fs.copyFileSync(heroSource, posterPath);
        }
      } catch {
        fs.copyFileSync(heroSource, posterPath);
      }

      // Persist clean non-blank sidecar inside _AlbertPreviews for fast subsequent scans
      const stableSidecar = this.getMogrtCaptureTargetPath(item);
      try {
        fs.mkdirSync(path.dirname(stableSidecar), { recursive: true });
        if (path.resolve(heroSource).toLowerCase() !== path.resolve(stableSidecar).toLowerCase()) {
          fs.copyFileSync(heroSource, stableSidecar);
        }
      } catch {
        // Non-fatal if library folder is read-only
      }

      let previewWebpPath = this.getCachedPreview(item)?.previewWebpPath ?? null;
      if (validFrames.length >= 2) {
        const webpPath = path.join(itemDir, 'preview.webp');
        const inputs: string[] = ['-y', '-v', 'error'];
        const filterParts: string[] = [];
        for (let i = 0; i < validFrames.length; i++) {
          inputs.push('-loop', '1', '-t', '0.32', '-i', validFrames[i]);
          filterParts.push(`[${i}:v]fps=10,scale=280:-2:flags=lanczos,setsar=1[v${i}]`);
        }
        const concatInputs = validFrames.map((_, i) => `[v${i}]`).join('');
        filterParts.push(`${concatInputs}concat=n=${validFrames.length}:v=1:a=0[out]`);
        try {
          const webpRes = await runProcess(this.ffmpeg, [
            ...inputs,
            '-filter_complex',
            filterParts.join(';'),
            '-map',
            '[out]',
            '-c:v',
            'libwebp',
            '-lossless',
            '0',
            '-q:v',
            '60',
            '-loop',
            '0',
            webpPath,
          ]);
          if (webpRes.code === 0 && fs.existsSync(webpPath)) {
            previewWebpPath = webpPath;
          }
        } catch {
          // Still poster remains usable without animated WebP
        }
      }

      const existing = this.getCachedPreview(item);
      return this.savePreviewResult(item, {
        schemaVersion: PREVIEW_SCHEMA_VERSION,
        posterPath,
        previewVideoPath: existing?.previewVideoPath ?? null,
        previewWebpPath,
        waveformPeaks: existing?.waveformPeaks ?? null,
        durationSeconds: item.durationSeconds ?? existing?.durationSeconds ?? null,
        width: item.width ?? existing?.width ?? null,
        height: item.height ?? existing?.height ?? null,
      });
    } finally {
      cleanupTempFrames();
    }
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

  private detectVerticalSpritesheet(
    width: number | null,
    height: number | null,
  ): { tileWidth: number; tileHeight: number; tileCount: number } | null {
    if (!width || !height || width < 80 || height < width * 2) return null;
    const tileH169 = Math.round((width * 9) / 16);
    if (tileH169 > 0) {
      const n169 = Math.round(height / tileH169);
      if (n169 >= 4 && Math.abs(height - n169 * tileH169) <= n169) {
        return { tileWidth: width, tileHeight: tileH169, tileCount: n169 };
      }
    }
    if (height % width === 0) {
      const nSq = height / width;
      if (nSq >= 4) {
        return { tileWidth: width, tileHeight: width, tileCount: nSq };
      }
    }
    return null;
  }

  private async buildSpritesheetPreview(
    spritePath: string,
    itemDir: string,
    info: { tileWidth: number; tileHeight: number; tileCount: number },
    base: PreviewAssets,
  ): Promise<PreviewAssets> {
    const fs = getNodeModule('fs');
    const path = getNodeModule('path');
    const { tileWidth, tileHeight, tileCount } = info;
    const padTrim = tileHeight >= 60 ? 2 : 0;
    const safeH = Math.max(16, tileHeight - padTrim * 2);

    if (!base.posterPath) {
      const candidateRatios = [0.5, 0.6, 0.4, 0.7, 0.3, 0.8, 0.2, 0.9, 0.1, 0];
      const testedIndices = new Set<number>();
      const posterPath = path.join(itemDir, 'poster.png');

      for (const ratio of candidateRatios) {
        const idx = Math.max(0, Math.min(tileCount - 1, Math.floor(ratio * (tileCount - 1))));
        if (testedIndices.has(idx)) continue;
        testedIndices.add(idx);
        const yOffset = idx * tileHeight + padTrim;
        try {
          const res = await runProcess(this.ffmpeg, [
            '-y',
            '-v',
            'error',
            '-i',
            spritePath,
            '-filter_complex',
            `[0:v]crop=iw:${safeH}:0:${yOffset},format=rgba[fg];color=c=#121318:s=${tileWidth}x${safeH}[bg];[bg][fg]overlay=shortest=1,scale=320:-2:flags=lanczos`,
            '-frames:v',
            '1',
            posterPath,
          ]);
          if (res.code === 0 && fs.existsSync(posterPath) && !(await this.isBlankVisualFile(posterPath))) {
            base.posterPath = posterPath;
            break;
          }
        } catch {
          // Try next tile index
        }
      }

      if (!base.posterPath && fs.existsSync(posterPath)) {
        try {
          fs.unlinkSync(posterPath);
        } catch {
          // ignore unlink failure
        }
      }
    }

    if (base.posterPath && !base.previewWebpPath) {
      const webpPath = path.join(itemDir, 'preview.webp');
      try {
        const webpRes = await runProcess(this.ffmpeg, [
          '-y',
          '-v',
          'error',
          '-loop',
          '1',
          '-i',
          spritePath,
          '-frames:v',
          String(tileCount),
          '-filter_complex',
          `[0:v]fps=10,crop=iw:${safeH}:0:'mod(n,${tileCount})*${tileHeight}+${padTrim}',format=rgba[fg];color=c=#121318:s=${tileWidth}x${safeH}:r=10[bg];[bg][fg]overlay=shortest=1,scale=280:-2:flags=lanczos`,
          '-c:v',
          'libwebp',
          '-lossless',
          '0',
          '-q:v',
          '62',
          '-loop',
          '0',
          webpPath,
        ]);
        if (webpRes.code === 0 && fs.existsSync(webpPath)) {
          base.previewWebpPath = webpPath;
        }
      } catch {
        // Poster remains usable without hover WebP
      }
    }

    return base;
  }

  private findMogrtSidecarPreview(mogrtPath: string): {
    videoPath: string | null;
    webpOrGifPath: string | null;
    imagePaths: string[];
  } {
    const fs = getNodeModule('fs');
    const path = getNodeModule('path');
    const dir = path.dirname(mogrtPath);
    const fileName = path.basename(mogrtPath);
    const baseName = path.basename(mogrtPath, path.extname(mogrtPath));

    const dirs: string[] = [
      path.join(dir, '_AlbertPreviews'),
      path.join(dir, '_Previews'),
      path.join(dir, 'Previews'),
      path.join(dir, '.thumbs'),
      path.join(dir, '_Mister Horse Previews'),
      dir,
    ];

    // Also inspect ancestor mirror folders such as `<packRoot>/_Mister Horse Previews/<relSub>/...`
    let cur = dir;
    for (let depth = 0; depth < 6; depth++) {
      const parent = path.dirname(cur);
      if (!parent || parent === cur) break;
      const relSub = path.relative(parent, dir);
      if (relSub && !relSub.startsWith('..')) {
        dirs.push(path.join(parent, '_AlbertPreviews', relSub));
        dirs.push(path.join(parent, '_Mister Horse Previews', relSub));
        dirs.push(path.join(parent, '_Previews', relSub));
      }
      cur = parent;
    }

    const stems = [baseName, fileName];
    const seenDirs = new Set<string>();
    const seenImages = new Set<string>();

    let videoPath: string | null = null;
    let webpOrGifPath: string | null = null;
    const imagePaths: string[] = [];

    for (const d of dirs) {
      const dKey = d.toLowerCase();
      if (seenDirs.has(dKey)) continue;
      seenDirs.add(dKey);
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
        for (const ext of ['.png', '.jpg', '.jpeg', '.png.png']) {
          const p = path.join(d, `${stem}${ext}`);
          const pKey = p.toLowerCase();
          if (!seenImages.has(pKey) && fs.existsSync(p)) {
            seenImages.add(pKey);
            imagePaths.push(p);
          }
        }
      }
    }

    return { videoPath, webpOrGifPath, imagePaths };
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
    writeAtomicJson(path.join(itemDir, 'meta.json'), result, false);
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

    for (const imgPath of sidecar.imagePaths) {
      if (base.posterPath && base.previewWebpPath) break;
      const probe = await this.probeMedia(imgPath);
      const spriteInfo = this.detectVerticalSpritesheet(probe.width, probe.height);
      if (spriteInfo) {
        base = await this.buildSpritesheetPreview(imgPath, itemDir, spriteInfo, base);
        continue;
      }
      if (!base.posterPath && !(await this.isBlankVisualFile(imgPath))) {
        const posterPath = path.join(itemDir, 'poster.png');
        try {
          const res = await runProcess(this.ffmpeg, [
            '-y',
            '-i',
            imgPath,
            '-vf',
            'scale=320:-2:flags=lanczos',
            posterPath,
          ]);
          base.posterPath = res.code === 0 && fs.existsSync(posterPath) ? posterPath : imgPath;
        } catch {
          base.posterPath = imgPath;
        }
      }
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
      const parsed = JSON.parse(res.stdout.toString('utf8').replace(/^\uFEFF/, '')) as {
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
