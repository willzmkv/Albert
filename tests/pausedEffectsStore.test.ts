import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  getPausedEffectsPath,
  readPausedEffects,
  writePausedEffects,
} from '../src/node/pausedEffectsStore';
import type { PausedEffect } from '../src/shared/pausedEffects';

const entry = (id: string): PausedEffect => ({
  id,
  clipNodeId: 'clip-1',
  clipName: 'Clip',
  matchName: 'AE.Glow',
  displayName: 'Glow',
  originalIndex: 3,
  pausedAt: '2026-12-08T00:00:00.000Z',
  snapshot: {
    displayName: 'Glow',
    matchName: 'AE.Glow',
    mediaType: 'video',
    params: [
      { paramIndex: 0, displayName: 'Radius', kind: 'number', value: 12, isTimeVarying: true, keyframes: [{ ticks: '100', value: 1, interp: 0 } as never] },
    ],
  },
});

describe('pausedEffectsStore (durable copy of paused effects)', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-paused-'));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('round-trips the full snapshot including keyframes', () => {
    writePausedEffects([entry('a'), entry('b')], dir);
    const back = readPausedEffects(dir);
    expect(back.map((e) => e.id)).toEqual(['a', 'b']);
    expect(back[0].snapshot.params[0].keyframes).toHaveLength(1);
    expect(back[0].originalIndex).toBe(3);
  });

  it('returns an empty list when the file does not exist', () => {
    expect(readPausedEffects(dir)).toEqual([]);
  });

  it('ignores a corrupted file instead of throwing', () => {
    fs.writeFileSync(getPausedEffectsPath(dir), '{ this is not json');
    expect(readPausedEffects(dir)).toEqual([]);
  });

  it('creates the folder when needed', () => {
    const nested = path.join(dir, 'a', 'b');
    writePausedEffects([entry('x')], nested);
    expect(readPausedEffects(nested)).toHaveLength(1);
  });

  it('throws when it cannot write, so the caller refuses to remove the effect', () => {
    const blocker = path.join(dir, 'blocker');
    fs.writeFileSync(blocker, 'a file, not a folder');
    expect(() => writePausedEffects([entry('x')], path.join(blocker, 'sub'))).toThrow();
  });
});
