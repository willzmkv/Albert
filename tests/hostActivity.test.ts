import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CLIP_CREATING_HOST_ACTIONS, isClipCreatingHostAction } from '../src/shared/assetWatch';
import { albertCreatedClipsSince, trackHostCall } from '../src/client/hostActivity';

describe('clip-creating host actions', () => {
  it('only lists actions that exist in the host (no typos that silently disable the guard)', () => {
    const index = fs.readFileSync('src/jsx/index.ts', 'utf8');
    const hostActions = new Set([...index.matchAll(/^\s{2}([A-Za-z0-9_]+):\s*wrapCall\(/gm)].map((m) => m[1]));
    for (const name of CLIP_CREATING_HOST_ACTIONS) expect(hostActions.has(name), name).toBe(true);
  });

  it('never lists the calls the import watch makes itself', () => {
    for (const name of ['listSequenceClips', 'selectClipsByNodeIds', 'removeClipsByNodeIds', 'getSelectionState']) {
      expect(isClipCreatingHostAction(name)).toBe(false);
    }
    expect(isClipCreatingHostAction('insertTraySelection')).toBe(true);
  });
});

describe('trackHostCall', () => {
  it('reports activity while a clip-creating call runs and shortly after it ends', async () => {
    const before = Date.now();
    let release!: () => void;
    const pending = trackHostCall('insertMogrt', () => new Promise<string>((resolve) => { release = () => resolve('ok'); }));
    expect(albertCreatedClipsSince(Date.now() + 60_000)).toBe(true); // in flight
    release();
    await expect(pending).resolves.toBe('ok');
    expect(albertCreatedClipsSince(before)).toBe(true); // just ended
    expect(albertCreatedClipsSince(Date.now() + 60_000)).toBe(false); // nothing running, ended before that moment
  });

  it('ignores read-only calls and still counts a call that fails', async () => {
    const later = Date.now() + 5;
    await new Promise((r) => setTimeout(r, 10));
    await trackHostCall('listSequenceClips', async () => 1);
    expect(albertCreatedClipsSince(later)).toBe(false);
    await expect(trackHostCall('executeValetTool', async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(albertCreatedClipsSince(later)).toBe(true);
  });
});
