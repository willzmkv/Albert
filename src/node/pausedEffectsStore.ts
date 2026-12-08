import { getNodeModule } from './fsBridge';
import { readJsonSafe, writeAtomicJson } from './atomicFs';
import { getDefaultDataDir } from './configStore';
import { sanitizePausedEffects, type PausedEffect } from '../shared/pausedEffects';

const FILE_NAME = 'paused-effects.json';

export function getPausedEffectsPath(dataDir?: string): string {
  const path = getNodeModule('path');
  return path.join(dataDir ?? getDefaultDataDir(), FILE_NAME);
}

/** Durable on purpose: a paused effect exists ONLY here until it is resumed, so it must survive restarts. */
export function readPausedEffects(dataDir?: string): PausedEffect[] {
  return sanitizePausedEffects(readJsonSafe(getPausedEffectsPath(dataDir)));
}

/** Throws when the file cannot be written, so callers can refuse to remove the effect. */
export function writePausedEffects(items: PausedEffect[], dataDir?: string): void {
  const path = getNodeModule('path');
  const fs = getNodeModule('fs');
  const target = getPausedEffectsPath(dataDir);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  writeAtomicJson(target, { version: 1, items });
}
