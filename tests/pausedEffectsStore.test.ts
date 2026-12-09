import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  getPausedEffectsPath,
  readPausedEffects,
  readPausedEffectsChecked,
  writePausedEffects,
} from '../src/node/pausedEffectsStore';
import { mergePausedWithDisk, type PausedEffect } from '../src/shared/pausedEffects';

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

  it('keeps a backup of a corrupt file before anything can replace it', () => {
    const target = getPausedEffectsPath(dir);
    fs.writeFileSync(target, '{ this is not json');
    const res = readPausedEffectsChecked(dir);
    expect(res).toEqual({ items: [], status: 'recovered' });
    expect(fs.readdirSync(dir).some((f) => f.startsWith('paused-effects.json.corrupt.'))).toBe(true);
  });

  it('keeps a copy of the file when malformed entries are dropped', () => {
    writePausedEffects([entry('a')], dir);
    const target = getPausedEffectsPath(dir);
    const data = JSON.parse(fs.readFileSync(target, 'utf8'));
    data.items.push({ id: 'broken' });
    fs.writeFileSync(target, JSON.stringify(data));
    const res = readPausedEffectsChecked(dir);
    expect(res.status).toBe('recovered');
    expect(res.items.map((e) => e.id)).toEqual(['a']);
    expect(fs.readdirSync(dir).some((f) => f.startsWith('paused-effects.json.dropped.'))).toBe(true);
  });

  it('reports a healthy file as ok and a missing one as missing', () => {
    expect(readPausedEffectsChecked(dir).status).toBe('missing');
    writePausedEffects([entry('a')], dir);
    expect(readPausedEffectsChecked(dir)).toMatchObject({ status: 'ok' });
  });
});

describe('mergePausedWithDisk', () => {
  it('keeps entries on disk that the panel never saw, but not the ones the user resolved', () => {
    const mine = [entry('new')];
    const disk = [entry('old-1'), entry('old-2'), entry('new')];
    const merged = mergePausedWithDisk(mine, disk, new Set(['old-2']));
    expect(merged.map((e) => e.id)).toEqual(['new', 'old-1']);
  });
});
