import type * as FsTypes from 'node:fs';
import type * as PathTypes from 'node:path';
import type * as CryptoTypes from 'node:crypto';
import type * as ChildProcessTypes from 'node:child_process';
import type * as HttpsTypes from 'node:https';
import JSZip from 'jszip';
import { getNodeBuffer, getNodeModule, getNodeProcess } from './fsBridge';
import { isPlainObject, readJsonSafe, writeAtomicJson } from './atomicFs';
import { getDefaultDataDir } from './configStore';
import {
  compareSemver,
  isAllowedUpdateUrl,
  isValidSha256Hex,
  validateUpdaterManifest,
} from '../shared/updaterRules';
import type { UpdaterConfig, UpdaterManifest } from '../shared/types';
import { cepPathToFs } from '../shared/cepPaths';

export type HttpsGetFn = typeof HttpsTypes.get;

export interface PendingUpdaterResult {
  status: 'pending' | 'installed' | 'failed';
  version?: string;
  message?: string;
}

const MANIFEST_MAX_BYTES = 1024 * 1024;
const PACKAGE_MAX_BYTES = 150 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const MANIFEST_TIMEOUT_MS = 15000;
const PACKAGE_TIMEOUT_MS = 60000;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const REQUIRED_EXTENSION_ID = 'com.albert.premiere';
const DEFAULT_HOST_PROCESSES = ['Adobe Premiere Pro', 'Adobe Media Encoder'];

function fsMod(): typeof FsTypes {
  return getNodeModule('fs');
}

function pathMod(): typeof PathTypes {
  return getNodeModule('path');
}

function cryptoMod(): typeof CryptoTypes {
  return getNodeModule('crypto');
}

function childProcessMod(): typeof ChildProcessTypes {
  return getNodeModule('child_process');
}

function resolveDefaultExtRoot(): string {
  const proc = getNodeProcess();
  const cep = (globalThis as { __adobe_cep__?: { getSystemPath?: (type: string) => string } }).__adobe_cep__;
  const cepPath = cep?.getSystemPath?.('extension');
  if (typeof cepPath === 'string' && cepPath.trim()) {
    return cepPathToFs(cepPath);
  }
  return proc?.cwd?.() || '.';
}

function isSafeVersionSegment(version: string): boolean {
  const trimmed = version.trim();
  if (!trimmed || trimmed === '.' || trimmed === '..') return false;
  if (/[\\/:*?"<>|\0]/.test(trimmed)) return false;
  if (trimmed.includes('..')) return false;
  return true;
}

function assertValidStagedBundleDir(stagedDir: string): void {
  const fs = fsMod();
  const path = pathMod();
  const manifestPath = path.join(stagedDir, 'CSXS', 'manifest.xml');
  const htmlPath = path.join(stagedDir, 'client', 'index.html');
  const jsxPath = path.join(stagedDir, 'jsx', 'albert-ppro.jsx');

  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Invalid update package: missing CSXS/manifest.xml in ${stagedDir}`);
  }
  if (!fs.existsSync(htmlPath)) {
    throw new Error(`Invalid update package: missing client/index.html in ${stagedDir}`);
  }
  if (!fs.existsSync(jsxPath)) {
    throw new Error(`Invalid update package: missing jsx/albert-ppro.jsx in ${stagedDir}`);
  }

  const manifestXml = fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, '');
  if (!new RegExp(`ExtensionBundleId\\s*=\\s*["']${REQUIRED_EXTENSION_ID.replace(/\./g, '\\.')}["']`).test(manifestXml)) {
    throw new Error(`Invalid update package: ExtensionBundleId must be ${REQUIRED_EXTENSION_ID}`);
  }

  const indexHtml = fs.readFileSync(htmlPath, 'utf8').replace(/^\uFEFF/, '');
  if (/https?:\/\//i.test(indexHtml)) {
    throw new Error('Invalid update package: client/index.html must remain 100% offline (found http/https URL)');
  }
}

interface FetchBinaryOpts {
  allowedHosts: string[];
  maxBytes: number;
  timeoutMs: number;
  httpsGet?: HttpsGetFn;
}

function fetchWithRedirects(
  initialUrl: string,
  opts: FetchBinaryOpts,
): Promise<Buffer> {
  const BufferCtor = getNodeBuffer();
  const httpsGet: HttpsGetFn = opts.httpsGet ?? getNodeModule('https').get;

  return new Promise<Buffer>((resolve, reject) => {
    let settled = false;
    let activeTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanupTimer = () => {
      if (activeTimer !== null) {
        clearTimeout(activeTimer);
        activeTimer = null;
      }
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanupTimer();
      reject(err);
    };

    const succeed = (buf: Buffer) => {
      if (settled) return;
      settled = true;
      cleanupTimer();
      resolve(buf);
    };

    const requestUrl = (currentUrl: string, redirectCount: number) => {
      if (settled) return;
      if (!isAllowedUpdateUrl(currentUrl, opts.allowedHosts)) {
        fail(new Error(`Disallowed update URL: ${currentUrl}`));
        return;
      }

      let req: ReturnType<HttpsGetFn> | undefined;
      const onTimeout = () => {
        try {
          req?.destroy?.();
        } catch {
          // ignore
        }
        fail(new Error(`Request timeout after ${opts.timeoutMs}ms: ${currentUrl}`));
      };

      cleanupTimer();
      activeTimer = setTimeout(onTimeout, opts.timeoutMs);

      try {
        req = httpsGet(currentUrl, (res) => {
          if (settled) return;
          const status = res.statusCode ?? 0;

          if (REDIRECT_STATUSES.has(status)) {
            const rawLoc = res.headers?.location;
            const loc = Array.isArray(rawLoc) ? rawLoc[0] : rawLoc;
            try {
              res.resume?.();
            } catch {
              // ignore
            }
            if (!loc || typeof loc !== 'string') {
              fail(new Error(`Redirect response (${status}) missing Location header`));
              return;
            }
            if (redirectCount >= MAX_REDIRECTS) {
              fail(new Error(`Too many redirects (>${MAX_REDIRECTS})`));
              return;
            }
            let nextUrl: string;
            try {
              nextUrl = new URL(loc, currentUrl).toString();
            } catch {
              fail(new Error(`Invalid redirect location: ${loc}`));
              return;
            }
            if (!isAllowedUpdateUrl(nextUrl, opts.allowedHosts)) {
              fail(new Error(`Disallowed redirect URL: ${nextUrl}`));
              return;
            }
            requestUrl(nextUrl, redirectCount + 1);
            return;
          }

          if (status < 200 || status >= 300) {
            try {
              res.resume?.();
            } catch {
              // ignore
            }
            fail(new Error(`HTTP ${status} fetching ${currentUrl}`));
            return;
          }

          const chunks: Buffer[] = [];
          let totalBytes = 0;

          res.on('data', (chunk: unknown) => {
            if (settled) return;
            const buf = BufferCtor.isBuffer(chunk)
              ? (chunk as Buffer)
              : BufferCtor.from(String(chunk), 'utf8');
            totalBytes += buf.length;
            if (totalBytes > opts.maxBytes) {
              try {
                res.destroy?.();
              } catch {
                // ignore
              }
              try {
                req?.destroy?.();
              } catch {
                // ignore
              }
              fail(new Error(`Response exceeded max size of ${opts.maxBytes} bytes`));
              return;
            }
            chunks.push(buf);
          });

          res.on('end', () => {
            if (settled) return;
            succeed(BufferCtor.concat(chunks));
          });

          res.on('error', (err: Error) => {
            fail(err instanceof Error ? err : new Error(String(err)));
          });
        });

        req?.setTimeout?.(opts.timeoutMs, onTimeout);
        req?.on?.('timeout', onTimeout);
        req?.on?.('error', (err: Error) => {
          fail(err instanceof Error ? err : new Error(String(err)));
        });
      } catch (err) {
        fail(err instanceof Error ? err : new Error(String(err)));
      }
    };

    requestUrl(initialUrl, 0);
  });
}

function readExpectedShaSidecar(packagePath: string): string | null {
  const fs = fsMod();
  const sidecarPath = `${packagePath}.sha256`;
  if (!fs.existsSync(sidecarPath)) return null;
  const raw = fs.readFileSync(sidecarPath, 'utf8');
  const firstLine = raw.split(/\r?\n/)[0] ?? '';
  const token = firstLine.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  if (!isValidSha256Hex(token)) {
    throw new Error(`Invalid SHA-256 format in sidecar ${sidecarPath}`);
  }
  return token;
}

export function readInstalledAlbertVersion(extRootDir?: string): string {
  const fs = fsMod();
  const path = pathMod();
  const root = extRootDir || resolveDefaultExtRoot();

  const pkgPath = path.join(root, 'package.json');
  const pkg = readJsonSafe(pkgPath);
  if (isPlainObject(pkg) && typeof pkg.version === 'string' && pkg.version.trim()) {
    return pkg.version.trim();
  }

  const manifestPath = path.join(root, 'CSXS', 'manifest.xml');
  if (fs.existsSync(manifestPath)) {
    try {
      const xml = fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, '');
      const match = xml.match(/ExtensionBundleVersion\s*=\s*["']([^"']+)["']/);
      if (match && match[1].trim()) {
        return match[1].trim();
      }
    } catch {
      // fall through
    }
  }

  return '1.0.0';
}

export function computeFileSha256(filePath: string): Promise<string> {
  const fs = fsMod();
  const crypto = cryptoMod();
  return new Promise<string>((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk: Buffer | string) => {
      hash.update(chunk);
    });
    stream.on('end', () => {
      resolve(hash.digest('hex').toLowerCase());
    });
    stream.on('error', (err: Error) => {
      reject(err);
    });
  });
}

export async function checkRemoteManifest(
  config: UpdaterConfig,
  currentVersion: string,
  opts?: { httpsGet?: HttpsGetFn },
): Promise<{ hasUpdate: boolean; currentVersion: string; manifest: UpdaterManifest }> {
  if (!isAllowedUpdateUrl(config.manifestUrl, config.allowedHosts)) {
    throw new Error(`Manifest URL is not allowed: ${config.manifestUrl}`);
  }

  const buf = await fetchWithRedirects(config.manifestUrl, {
    allowedHosts: config.allowedHosts,
    maxBytes: MANIFEST_MAX_BYTES,
    timeoutMs: MANIFEST_TIMEOUT_MS,
    httpsGet: opts?.httpsGet,
  });

  let parsed: unknown;
  try {
    parsed = JSON.parse(buf.toString('utf8').replace(/^\uFEFF/, ''));
  } catch (err) {
    throw new Error(`Invalid JSON in update manifest: ${err instanceof Error ? err.message : String(err)}`);
  }

  const validation = validateUpdaterManifest(parsed, config.allowedHosts);
  if (!validation.ok) {
    throw new Error(`Invalid update manifest: ${validation.error}`);
  }

  const hasUpdate = compareSemver(validation.manifest.version, currentVersion) > 0;
  return {
    hasUpdate,
    currentVersion,
    manifest: validation.manifest,
  };
}

export async function stageUpdateFromPackage(
  packagePath: string,
  opts?: { expectedSha256?: string; expectedVersion?: string; dataDir?: string },
): Promise<{ stagedDir: string; version: string; sha256: string }> {
  const fs = fsMod();
  const path = pathMod();
  const BufferCtor = getNodeBuffer();

  if (!fs.existsSync(packagePath)) {
    throw new Error(`Update package not found: ${packagePath}`);
  }

  const actualSha = await computeFileSha256(packagePath);
  const expectedShaRaw = opts?.expectedSha256 ?? readExpectedShaSidecar(packagePath);
  if (expectedShaRaw !== null) {
    const normalizedExpected = expectedShaRaw.trim().toLowerCase();
    if (!isValidSha256Hex(normalizedExpected)) {
      throw new Error(`Invalid expected SHA-256: ${expectedShaRaw}`);
    }
    if (actualSha !== normalizedExpected) {
      throw new Error(
        `Package SHA-256 mismatch: expected ${normalizedExpected}, got ${actualSha}`,
      );
    }
  }

  const zipBytes = fs.readFileSync(packagePath);
  const zip = await JSZip.loadAsync(zipBytes);

  const resolvedPartsList: Array<{ entryName: string; segments: string[]; dir: boolean }> = [];
  for (const [entryName, entry] of Object.entries(zip.files)) {
    if (entryName.includes('\0')) {
      throw new Error(`Unsafe zip entry path (NUL byte): ${entryName}`);
    }
    if (entryName.startsWith('/') || entryName.startsWith('\\') || /^[A-Za-z]:/.test(entryName)) {
      throw new Error(`Unsafe absolute zip entry path (zip-slip): ${entryName}`);
    }
    const rawSegments = entryName.replace(/\\/g, '/').split('/');
    for (const seg of rawSegments) {
      if (seg === '..') {
        throw new Error(`Unsafe parent traversal in zip entry path (zip-slip): ${entryName}`);
      }
    }
    const cleanSegments = rawSegments.filter((seg) => seg.length > 0 && seg !== '.');
    if (cleanSegments.length === 0) continue;
    resolvedPartsList.push({
      entryName,
      segments: cleanSegments,
      dir: Boolean(entry.dir),
    });
  }

  // Unwrap a single enclosing wrapper folder (e.g. "Albert-1.2.3/CSXS/manifest.xml")
  let normalizedItems = resolvedPartsList;
  let entryPrefix = '';
  const hasRootManifest = resolvedPartsList.some(
    (it) => !it.dir && it.segments.length === 2 && it.segments[0] === 'CSXS' && it.segments[1] === 'manifest.xml',
  );
  if (!hasRootManifest && resolvedPartsList.length > 0) {
    const firstSegments = new Set(resolvedPartsList.map((it) => it.segments[0]));
    if (firstSegments.size === 1) {
      const candidateRoot = resolvedPartsList[0].segments[0];
      const hasWrappedManifest = resolvedPartsList.some(
        (it) =>
          !it.dir &&
          it.segments.length === 3 &&
          it.segments[0] === candidateRoot &&
          it.segments[1] === 'CSXS' &&
          it.segments[2] === 'manifest.xml',
      );
      if (hasWrappedManifest) {
        entryPrefix = `${candidateRoot}/`;
        normalizedItems = resolvedPartsList
          .filter((it) => it.segments.length > 1)
          .map((it) => ({
            entryName: it.entryName,
            segments: it.segments.slice(1),
            dir: it.dir,
          }));
      }
    }
  }

  const findNormalizedFileEntry = (targetRel: string) => {
    const match = normalizedItems.find((it) => !it.dir && it.segments.join('/') === targetRel);
    return match ? zip.files[match.entryName] : null;
  };

  let version = opts?.expectedVersion?.trim() || '';
  if (!version) {
    const pkgEntry =
      findNormalizedFileEntry('package.json') ??
      zip.file(`${entryPrefix}package.json`) ??
      zip.file('package.json');
    if (pkgEntry) {
      try {
        const pkgParsed = JSON.parse((await pkgEntry.async('string')).replace(/^\uFEFF/, '')) as {
          version?: unknown;
        };
        if (typeof pkgParsed?.version === 'string' && pkgParsed.version.trim()) {
          version = pkgParsed.version.trim();
        }
      } catch {
        // ignore invalid package.json version and check manifest
      }
    }
  }
  if (!version) {
    const manifestEntry =
      findNormalizedFileEntry('CSXS/manifest.xml') ??
      zip.file(`${entryPrefix}CSXS/manifest.xml`) ??
      zip.file('CSXS/manifest.xml');
    if (manifestEntry) {
      const xml = (await manifestEntry.async('string')).replace(/^\uFEFF/, '');
      const match = xml.match(/ExtensionBundleVersion\s*=\s*["']([^"']+)["']/);
      if (match && match[1].trim()) {
        version = match[1].trim();
      }
    }
  }
  if (!version) {
    version = '1.0.0';
  }
  if (!isSafeVersionSegment(version)) {
    throw new Error(`Unsafe version string for staging path: ${version}`);
  }

  const baseDataDir = opts?.dataDir || getDefaultDataDir();
  const stagedRoot = path.resolve(path.join(baseDataDir, 'updates', 'staged'));
  const stagedDir = path.resolve(path.join(stagedRoot, version));
  if (stagedDir !== stagedRoot && !stagedDir.startsWith(stagedRoot + path.sep)) {
    throw new Error(`Resolved staging directory escapes updates root: ${stagedDir}`);
  }

  fs.rmSync(stagedDir, { recursive: true, force: true });
  fs.mkdirSync(stagedDir, { recursive: true });

  try {
    for (const item of normalizedItems) {
      const destPath = path.resolve(stagedDir, ...item.segments);
      if (destPath !== stagedDir && !destPath.startsWith(stagedDir + path.sep)) {
        throw new Error(`Zip entry escapes staging directory: ${item.entryName}`);
      }
      if (item.dir) {
        fs.mkdirSync(destPath, { recursive: true });
        continue;
      }
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      const content = await zip.files[item.entryName].async('nodebuffer');
      fs.writeFileSync(destPath, BufferCtor.from(content));
    }

    assertValidStagedBundleDir(stagedDir);
    return { stagedDir, version, sha256: actualSha };
  } catch (err) {
    fs.rmSync(stagedDir, { recursive: true, force: true });
    throw err;
  }
}

export async function downloadAndStageUpdate(
  manifest: UpdaterManifest,
  config: UpdaterConfig,
  opts?: { dataDir?: string; httpsGet?: HttpsGetFn },
): Promise<{ stagedDir: string; version: string; sha256: string }> {
  const fs = fsMod();
  const path = pathMod();

  if (!isAllowedUpdateUrl(manifest.packageUrl, config.allowedHosts)) {
    throw new Error(`Package URL is not allowed: ${manifest.packageUrl}`);
  }
  if (!isValidSha256Hex(manifest.sha256)) {
    throw new Error(`Invalid manifest SHA-256: ${manifest.sha256}`);
  }
  if (!isSafeVersionSegment(manifest.version)) {
    throw new Error(`Invalid manifest version: ${manifest.version}`);
  }

  const buf = await fetchWithRedirects(manifest.packageUrl, {
    allowedHosts: config.allowedHosts,
    maxBytes: PACKAGE_MAX_BYTES,
    timeoutMs: PACKAGE_TIMEOUT_MS,
    httpsGet: opts?.httpsGet,
  });

  const baseDataDir = opts?.dataDir || getDefaultDataDir();
  const downloadsDir = path.join(baseDataDir, 'updates', 'downloads');
  fs.mkdirSync(downloadsDir, { recursive: true });

  const downloadPath = path.join(downloadsDir, `Albert-${manifest.version}.zip`);
  fs.writeFileSync(downloadPath, buf);

  try {
    const actualSha = await computeFileSha256(downloadPath);
    if (actualSha !== manifest.sha256.toLowerCase()) {
      fs.rmSync(downloadPath, { force: true });
      throw new Error(
        `Downloaded package SHA-256 mismatch: expected ${manifest.sha256.toLowerCase()}, got ${actualSha}`,
      );
    }

    return await stageUpdateFromPackage(downloadPath, {
      expectedSha256: manifest.sha256,
      expectedVersion: manifest.version,
      dataDir: baseDataDir,
    });
  } catch (err) {
    fs.rmSync(downloadPath, { force: true });
    throw err;
  }
}

export function armDetachedSwap(opts: {
  stagedDir: string;
  version: string;
  targetDir: string;
  extRootDir?: string;
  dataDir?: string;
  hostProcesses?: string[];
  swapScriptPath?: string;
  spawnFn?: (cmd: string, args: string[], spawnOpts: Record<string, unknown>) => { unref?: () => void };
}): { jobPath: string; resultPath: string } {
  const fs = fsMod();
  const path = pathMod();

  assertValidStagedBundleDir(opts.stagedDir);

  const baseDataDir = opts.dataDir || getDefaultDataDir();
  const updatesDir = path.join(baseDataDir, 'updates');
  const jobPath = path.join(updatesDir, 'swap-job.json');
  const resultPath = path.join(updatesDir, 'result.json');

  const swapScriptPath =
    opts.swapScriptPath ||
    path.join(opts.extRootDir || resolveDefaultExtRoot(), 'scripts', 'albert-swap.ps1');

  if (!fs.existsSync(swapScriptPath)) {
    throw new Error(`Swap script not found: ${swapScriptPath}`);
  }

  writeAtomicJson(jobPath, {
    targetDir: opts.targetDir,
    stagedDir: opts.stagedDir,
    resultFile: resultPath,
    version: opts.version,
    hostProcesses: opts.hostProcesses ?? DEFAULT_HOST_PROCESSES,
  });

  writeAtomicJson(resultPath, {
    status: 'pending',
    version: opts.version,
  });

  const spawnFn =
    opts.spawnFn ??
    ((cmd: string, args: string[], spawnOpts: Record<string, unknown>) =>
      childProcessMod().spawn(cmd, args, spawnOpts as ChildProcessTypes.SpawnOptions));

  const child = spawnFn(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', swapScriptPath, '-Job', jobPath],
    {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    },
  );
  child?.unref?.();

  return { jobPath, resultPath };
}

export function readPendingUpdaterResult(dataDir?: string): PendingUpdaterResult | null {
  const path = pathMod();
  const baseDataDir = dataDir || getDefaultDataDir();
  const resultPath = path.join(baseDataDir, 'updates', 'result.json');
  const parsed = readJsonSafe(resultPath);
  if (!isPlainObject(parsed)) return null;
  if (parsed.status !== 'pending' && parsed.status !== 'installed' && parsed.status !== 'failed') {
    return null;
  }
  const result: PendingUpdaterResult = { status: parsed.status };
  if (typeof parsed.version === 'string') result.version = parsed.version;
  if (typeof parsed.message === 'string') result.message = parsed.message;
  return result;
}
