import { getNodeModule } from './fsBridge';

const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const RETRYABLE_FS_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'EEXIST']);
const RENAME_MAX_ATTEMPTS = 5;
const RENAME_RETRY_BASE_MS = 25;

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
    let lastErr: unknown;
    for (let attempt = 0; attempt < RENAME_MAX_ATTEMPTS; attempt += 1) {
      try {
        fs.renameSync(tmpPath, targetPath);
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

/** Reads and parses a JSON file, returning `undefined` if missing or malformed. */
export function readJsonSafe(targetPath: string): unknown | undefined {
  const fs = getNodeModule('fs');
  if (!fs.existsSync(targetPath)) {
    return undefined;
  }
  try {
    return JSON.parse(fs.readFileSync(targetPath, 'utf8').replace(/^\uFEFF/, '')) as unknown;
  } catch {
    return undefined;
  }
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
