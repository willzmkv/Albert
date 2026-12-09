import { getNodeModule } from './fsBridge';
import { backupCorruptFile, readJsonResilient, writeAtomicJson } from './atomicFs';
import { getDefaultDataDir } from './configStore';
import { sanitizePausedEffects, type PausedEffect } from '../shared/pausedEffects';

const FILE_NAME = 'paused-effects.json';

export function getPausedEffectsPath(dataDir?: string): string {
  const path = getNodeModule('path');
  return path.join(dataDir ?? getDefaultDataDir(), FILE_NAME);
}

export type PausedReadStatus = 'ok' | 'missing' | 'recovered' | 'io-error';

/**
 * Reads the durable list. A paused effect exists ONLY here until it is resumed, so a file that cannot be read
 * must never silently turn into "nothing paused" and then be overwritten:
 * - locked/unreadable -> status 'io-error' (writes are refused until it can be read again);
 * - corrupt JSON or entries dropped as malformed -> the file is kept as a backup before anything replaces it.
 */
export function readPausedEffectsChecked(dataDir?: string): { items: PausedEffect[]; status: PausedReadStatus } {
  const target = getPausedEffectsPath(dataDir);
  const res = readJsonResilient(target);
  if (res.status === 'missing') return { items: [], status: 'missing' };
  if (res.status === 'io-error') return { items: [], status: 'io-error' };
  if (res.status === 'corrupt') {
    backupCorruptFile(target);
    return { items: [], status: 'recovered' };
  }
  const items = sanitizePausedEffects(res.data);
  const rawCount = Array.isArray((res.data as { items?: unknown } | null)?.items)
    ? ((res.data as { items: unknown[] }).items.length)
    : 0;
  if (items.length < rawCount) {
    copyAsBackup(target);
    return { items, status: 'recovered' };
  }
  return { items, status: 'ok' };
}

function copyAsBackup(target: string): void {
  try {
    const fs = getNodeModule('fs');
    fs.copyFileSync(target, `${target}.dropped.${Date.now()}`);
  } catch {
    // best effort: the dropped entries were already unusable
  }
}

export function readPausedEffects(dataDir?: string): PausedEffect[] {
  return readPausedEffectsChecked(dataDir).items;
}

/**
 * Throws when the file cannot be written, so callers can refuse to remove the effect. Also throws when the
 * existing file is locked/unreadable: writing then could erase entries this process never saw.
 */
export function writePausedEffects(items: PausedEffect[], dataDir?: string): void {
  const path = getNodeModule('path');
  const fs = getNodeModule('fs');
  const target = getPausedEffectsPath(dataDir);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const current = readJsonResilient(target);
  if (current.status === 'io-error') {
    throw new Error('PAUSED_FILE_LOCKED: paused-effects.json cannot be read right now');
  }
  if (current.status === 'corrupt') backupCorruptFile(target);
  writeAtomicJson(target, { version: 1, items });
}
