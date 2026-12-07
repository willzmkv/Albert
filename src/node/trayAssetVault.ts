import type { TrayClipEntry, TrayClipKind, TrayItem, TrayProfile } from '../shared/types';
import { getNodeBuffer, getNodeModule } from './fsBridge';

const WINDOWS_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const MOGRT_OR_AEGRAPHIC_EXT_RE = /\.(aegraphic|mogrt)$/i;
const ANIMATION_COMPOSER_PATH_RE = /[\\/](?:animation composer|mister horse|misterhorse)[\\/]/i;
const PRPROJ_EXT_RE = /\.prproj$/i;
const DEFAULT_MAX_MOGRT_BYTES = 256 * 1024 * 1024;
const DEFAULT_MAX_EXTERNAL_MEDIA_BYTES = 150 * 1024 * 1024;

function normalizeComparePath(fsPath: string, pathMod: ReturnType<typeof getNodeModule<'path'>>): string {
  const resolved = pathMod.resolve(fsPath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isPathInsideDir(
  candidatePath: string,
  parentDir: string,
  pathMod: ReturnType<typeof getNodeModule<'path'>>,
): boolean {
  const normCandidate = normalizeComparePath(candidatePath, pathMod);
  const normParent = normalizeComparePath(parentDir, pathMod);
  if (normCandidate === normParent) return false;
  const prefix = normParent.endsWith(pathMod.sep) ? normParent : `${normParent}${pathMod.sep}`;
  return normCandidate.startsWith(prefix);
}

function sanitizeVaultFileStem(rawName: string): string {
  let clean = String(rawName ?? '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')
    .slice(0, 64)
    .replace(/[. ]+$/g, '');
  if (!clean) clean = 'asset';
  if (WINDOWS_RESERVED_RE.test(clean)) clean = `_${clean}`;
  return clean;
}

function sleepSyncMs(ms: number): void {
  if (!(ms > 0)) return;
  try {
    const sab = new SharedArrayBuffer(4);
    const view = new Int32Array(sab);
    Atomics.wait(view, 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      // Fallback busy wait when SharedArrayBuffer is unavailable
    }
  }
}

export function resolveTrayAssetsDir(trayDir: string): string {
  const path = getNodeModule('path');
  return path.join(path.resolve(trayDir), 'assets');
}

export function shouldInternalizeTrayClipAsset(
  clipKind: TrayClipKind,
  field: 'mogrtPath' | 'mediaPath',
  rawFilePath: string,
  assetsDir: string,
): boolean {
  const trimmed = typeof rawFilePath === 'string' ? rawFilePath.trim() : '';
  if (!trimmed) return false;

  const path = getNodeModule('path');
  if (!path.isAbsolute(trimmed)) return false;
  if (isPathInsideDir(trimmed, assetsDir, path)) return false;
  if (PRPROJ_EXT_RE.test(trimmed)) return false;

  if (field === 'mogrtPath' || MOGRT_OR_AEGRAPHIC_EXT_RE.test(trimmed)) {
    return MOGRT_OR_AEGRAPHIC_EXT_RE.test(trimmed) || clipKind === 'mogrt';
  }

  return ANIMATION_COMPOSER_PATH_RE.test(trimmed);
}

function hashFileSha256Short(filePath: string): string {
  const fs = getNodeModule('fs');
  const crypto = getNodeModule('crypto');
  const NodeBuffer = getNodeBuffer();
  const fd = fs.openSync(filePath, 'r');
  try {
    const hash = crypto.createHash('sha256');
    const buf = NodeBuffer.allocUnsafe(65536);
    while (true) {
      const bytesRead = fs.readSync(fd, buf, 0, buf.length, null);
      if (bytesRead <= 0) break;
      hash.update(buf.subarray(0, bytesRead));
    }
    return hash.digest('hex').slice(0, 12);
  } finally {
    fs.closeSync(fd);
  }
}

function renameSyncWithRetry(
  fs: ReturnType<typeof getNodeModule<'fs'>>,
  src: string,
  dest: string,
): void {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      fs.renameSync(src, dest);
      return;
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (
        attempt === 4 ||
        (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES' && code !== 'EEXIST')
      ) {
        if (code === 'EEXIST' && fs.existsSync(dest)) {
          try {
            fs.unlinkSync(src);
          } catch {
            // Ignore temp cleanup failure
          }
          return;
        }
        throw err;
      }
      sleepSyncMs(25 * (attempt + 1));
    }
  }
}

/**
 * Copies a local source file atomically into Albert's content-addressed Tray assets vault
 * and returns the Albert-owned destination path, or `null` if unavailable/over limit.
 */
export function copyFileToTrayAssetsVault(
  sourcePath: string,
  assetsDir: string,
  maxBytes: number,
): string | null {
  const fs = getNodeModule('fs');
  const path = getNodeModule('path');
  const absSrc = path.resolve(sourcePath.trim());
  if (!fs.existsSync(absSrc)) return null;

  let stat: ReturnType<typeof fs.statSync>;
  try {
    stat = fs.statSync(absSrc);
  } catch {
    return null;
  }
  if (!stat.isFile() || stat.size <= 0 || stat.size > maxBytes) {
    return null;
  }

  const ext = path.extname(absSrc).toLowerCase();
  const baseStem = sanitizeVaultFileStem(path.basename(absSrc, ext));
  const hash12 = hashFileSha256Short(absSrc);
  const absAssetsDir = path.resolve(assetsDir);
  const destPath = path.join(absAssetsDir, `${baseStem}-${hash12}${ext}`);

  if (fs.existsSync(destPath)) {
    try {
      const existingStat = fs.statSync(destPath);
      if (existingStat.isFile() && existingStat.size === stat.size) {
        return destPath;
      }
    } catch {
      // Rewrite if stat fails
    }
  }

  fs.mkdirSync(absAssetsDir, { recursive: true });
  const tmpPath = path.join(
    absAssetsDir,
    `.tmp-${baseStem}-${hash12}-${process.pid}-${Math.random().toString(36).slice(2, 8)}${ext}`,
  );
  try {
    fs.copyFileSync(absSrc, tmpPath);
    renameSyncWithRetry(fs, tmpPath, destPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore temp cleanup failure
    }
    throw err;
  }

  return destPath;
}

/**
 * Copies eligible `.aegraphic`, `.mogrt`, and Animation Composer / Mister Horse media assets
 * into Albert's native `assetsDir` and rewrites clip paths on the returned `TrayItem`.
 */
export function internalizeTrayItemAssets(
  item: TrayItem,
  assetsDir: string,
): { item: TrayItem; changed: boolean } {
  let changed = false;
  const copiedBySource = new Map<string, string>();
  const path = getNodeModule('path');

  const tryInternalize = (
    clip: TrayClipEntry,
    field: 'mogrtPath' | 'mediaPath',
    rawPath: string | undefined,
  ): string | undefined => {
    if (!rawPath || !shouldInternalizeTrayClipAsset(clip.kind, field, rawPath, assetsDir)) {
      return rawPath;
    }
    const normSrc = normalizeComparePath(rawPath, path);
    const cached = copiedBySource.get(normSrc);
    if (cached) {
      if (cached !== rawPath) changed = true;
      return cached;
    }
    const maxBytes =
      field === 'mogrtPath' || MOGRT_OR_AEGRAPHIC_EXT_RE.test(rawPath)
        ? DEFAULT_MAX_MOGRT_BYTES
        : DEFAULT_MAX_EXTERNAL_MEDIA_BYTES;
    try {
      const stored = copyFileToTrayAssetsVault(rawPath, assetsDir, maxBytes);
      if (stored) {
        copiedBySource.set(normSrc, stored);
        if (stored !== rawPath) changed = true;
        return stored;
      }
    } catch {
      // Preserve existing path non-fatally if source copy fails
    }
    return rawPath;
  };

  const nextClips = item.clips.map((clip) => {
    const nextMogrtPath = tryInternalize(clip, 'mogrtPath', clip.mogrtPath);
    const nextMediaPath = tryInternalize(clip, 'mediaPath', clip.mediaPath);
    if (nextMogrtPath === clip.mogrtPath && nextMediaPath === clip.mediaPath) {
      return clip;
    }
    return {
      ...clip,
      ...(nextMogrtPath !== undefined ? { mogrtPath: nextMogrtPath } : {}),
      ...(nextMediaPath !== undefined ? { mediaPath: nextMediaPath } : {}),
    };
  });

  if (!changed) return { item, changed: false };
  return {
    changed: true,
    item: {
      ...item,
      clips: nextClips,
    },
  };
}

/** Internalizes external assets across every item inside a `TrayProfile`. */
export function internalizeTrayProfileAssets(
  profile: TrayProfile,
  assetsDir: string,
): { profile: TrayProfile; changed: boolean } {
  let changed = false;
  const nextItems = profile.items.map((item) => {
    const res = internalizeTrayItemAssets(item, assetsDir);
    if (res.changed) changed = true;
    return res.item;
  });
  if (!changed) return { profile, changed: false };
  return {
    changed: true,
    profile: {
      ...profile,
      items: nextItems,
    },
  };
}

/** Deletes orphaned files inside `assetsDir` that are no longer referenced by any profile clip. */
export function pruneUnreferencedTrayVaultAssets(
  profiles: TrayProfile[],
  assetsDir: string,
): string[] {
  const fs = getNodeModule('fs');
  const path = getNodeModule('path');
  const absAssetsDir = path.resolve(assetsDir);
  if (!fs.existsSync(absAssetsDir)) return [];

  const referenced = new Set<string>();
  for (const profile of profiles) {
    for (const item of profile.items) {
      for (const clip of item.clips) {
        if (typeof clip.mogrtPath === 'string' && clip.mogrtPath.trim()) {
          if (isPathInsideDir(clip.mogrtPath, absAssetsDir, path)) {
            referenced.add(normalizeComparePath(clip.mogrtPath, path));
          }
        }
        if (typeof clip.mediaPath === 'string' && clip.mediaPath.trim()) {
          if (isPathInsideDir(clip.mediaPath, absAssetsDir, path)) {
            referenced.add(normalizeComparePath(clip.mediaPath, path));
          }
        }
      }
    }
  }

  const removed: string[] = [];
  for (const entry of fs.readdirSync(absAssetsDir, { withFileTypes: true })) {
    if (!entry.isFile() || entry.name.startsWith('.tmp-')) continue;
    const full = path.join(absAssetsDir, entry.name);
    if (!referenced.has(normalizeComparePath(full, path))) {
      try {
        fs.unlinkSync(full);
        removed.push(full);
      } catch {
        // Ignore transient Windows file lock on cleanup
      }
    }
  }
  return removed;
}
