import { getNodeModule } from './fsBridge';

const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const RETRYABLE_FS_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'EEXIST', 'EAGAIN']);
const RENAME_MAX_ATTEMPTS = 5;
const RENAME_RETRY_BASE_MS = 25;
const READ_MAX_ATTEMPTS = 5;
const READ_RETRY_BASE_MS = 20;

/** Returns true for plain JS objects (excluding arrays, null, and class instances). */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Guards non-empty string object keys against prototype-pollution names. */
export function isSafeRecordKey(key: unknown): key is string {
  return typeof key === 'string' && key.length > 0 && !UNSAFE_OBJECT_KEYS.has(key);
}

/** Pauses execution synchronously for up to `ms` milliseconds for Windows lock backoff. */
export function sleepSyncMs(ms: number): void {
  if (!Number.isFinite(ms) || ms <= 0) return;
  const waitMs = Math.min(2000, Math.round(ms));
  try {
    if (
      typeof SharedArrayBuffer === 'function' &&
      typeof Atomics === 'object' &&
      typeof Atomics.wait === 'function'
    ) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, waitMs);
      return;
    }
  } catch {
    // Chromium/CEP renderer main thread forbids Atomics.wait; fall back to bounded wait
  }
  const start = Date.now();
  const end = start + waitMs;
  while (Date.now() < end && Date.now() >= start) {
    // Busy wait for brief AV / indexer lock contention on Windows
  }
}

/** Renames a file with bounded backoff retries on transient Windows file-lock errors. */
export function renameSyncWithRetry(fromPath: string, toPath: string): void {
  const fs = getNodeModule('fs');
  let lastErr: unknown;
  for (let attempt = 0; attempt < RENAME_MAX_ATTEMPTS; attempt += 1) {
    try {
      fs.renameSync(fromPath, toPath);
      return;
    } catch (err) {
      lastErr = err;
      const code = (err as { code?: string } | null)?.code;
      if (!code || !RETRYABLE_FS_CODES.has(code) || attempt === RENAME_MAX_ATTEMPTS - 1) {
        break;
      }
      sleepSyncMs(RENAME_RETRY_BASE_MS * (attempt + 1));
    }
  }
  throw lastErr;
}

/** Atomically writes UTF-8 text via a unique temp file and Windows-safe rename retries. */
export function writeAtomicUtf8(targetPath: string, content: string): void {
  const fs = getNodeModule('fs');
  const path = getNodeModule('path');
  const crypto = getNodeModule('crypto');

  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const suffix = crypto.randomBytes(6).toString('hex');
  const tmpPath = `${targetPath}.${suffix}.tmp`;

  try {
    fs.writeFileSync(tmpPath, content, 'utf8');
    renameSyncWithRetry(tmpPath, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {
      // Ignore cleanup errors
    }
    throw err;
  }
}

/** Serializes data as JSON and writes it atomically in UTF-8. */
export function writeAtomicJson(targetPath: string, data: unknown, pretty = true): void {
  const json = pretty ? JSON.stringify(data, null, 2) : JSON.stringify(data);
  if (typeof json !== 'string') {
    throw new TypeError('Cannot serialize value to JSON');
  }
  writeAtomicUtf8(targetPath, json);
}

/** Reads a UTF-8 file with bounded retries on transient Windows file-lock errors. */
export function readTextWithRetry(targetPath: string): string {
  const fs = getNodeModule('fs');
  let lastErr: unknown;
  for (let attempt = 0; attempt < READ_MAX_ATTEMPTS; attempt += 1) {
    try {
      return fs.readFileSync(targetPath, 'utf8');
    } catch (err) {
      lastErr = err;
      const code = (err as { code?: string } | null)?.code;
      if (!code || !RETRYABLE_FS_CODES.has(code) || attempt === READ_MAX_ATTEMPTS - 1) {
        break;
      }
      sleepSyncMs(READ_RETRY_BASE_MS * (attempt + 1));
    }
  }
  throw lastErr;
}

export type JsonReadResult =
  | { status: 'missing' }
  | { status: 'ok'; data: unknown }
  | { status: 'corrupt'; error: unknown }
  | { status: 'io-error'; error: unknown };

/** Reads and parses JSON, distinguishing missing, OS lock errors, and actual JSON corruption. */
export function readJsonResilient(targetPath: string): JsonReadResult {
  const fs = getNodeModule('fs');
  if (!fs.existsSync(targetPath)) {
    return { status: 'missing' };
  }

  const readOnce = (): JsonReadResult => {
    let rawText: string;
    try {
      rawText = readTextWithRetry(targetPath);
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code === 'ENOENT') {
        return { status: 'missing' };
      }
      return { status: 'io-error', error: err };
    }
    try {
      const parsed = JSON.parse(rawText.replace(/^\uFEFF/, '')) as unknown;
      return { status: 'ok', data: parsed };
    } catch (err) {
      return { status: 'corrupt', error: err };
    }
  };

  const first = readOnce();
  if (first.status === 'corrupt') {
    // Brief re-read protects against another non-atomic writer mid-flush on Windows
    sleepSyncMs(READ_RETRY_BASE_MS);
    return readOnce();
  }
  return first;
}

/** Reads and parses a JSON file, returning `undefined` if missing, locked, or malformed. */
export function readJsonSafe(targetPath: string): unknown | undefined {
  const res = readJsonResilient(targetPath);
  return res.status === 'ok' ? res.data : undefined;
}

/** Moves or copies a corrupt file to `<filePath>.corrupt.<ts>` before overwriting with recovery defaults. */
export function backupCorruptFile(filePath: string): void {
  try {
    const fs = getNodeModule('fs');
    if (!fs.existsSync(filePath)) return;
    const stamp = Date.now();
    let backupPath = `${filePath}.corrupt.${stamp}`;
    let suffix = 1;
    while (fs.existsSync(backupPath) && suffix < 1000) {
      backupPath = `${filePath}.corrupt.${stamp}-${suffix}`;
      suffix += 1;
    }
    try {
      fs.renameSync(filePath, backupPath);
    } catch {
      fs.copyFileSync(filePath, backupPath);
      try {
        fs.unlinkSync(filePath);
      } catch {
        // Ignore unlink failure if locked
      }
    }
  } catch {
    // Ignore backup failures so corrupt recovery can still proceed
  }
}
