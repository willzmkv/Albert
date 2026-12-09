import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pruneTrayPreviewFrames } from '../src/node/trayPreviewVault';
import type { TrayItem, TrayProfile } from '../src/shared/types';

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-prev-'));
});
afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const tray = (id: string, frames: string[]): TrayItem => ({ id, preview: { frames, fps: 10 } }) as unknown as TrayItem;
const profile = (items: TrayItem[]): TrayProfile => ({ items }) as unknown as TrayProfile;
const touch = (p: string) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, 'x');
};

describe('pruneTrayPreviewFrames', () => {
  it('deletes the frames and the emptied folder of a removed tray', () => {
    const a = path.join(root, 'tray-a', 't00.jpg');
    touch(a);
    pruneTrayPreviewFrames(tray('tray-a', [a]), [profile([])], root);
    expect(fs.existsSync(a)).toBe(false);
    expect(fs.existsSync(path.dirname(a))).toBe(false);
  });

  it('keeps frames another tray (a duplicate) still lists', () => {
    const a = path.join(root, 'tray-a', 't00.jpg');
    touch(a);
    pruneTrayPreviewFrames(tray('tray-a', [a]), [profile([tray('tray-a-copy', [a])])], root);
    expect(fs.existsSync(a)).toBe(true);
  });

  it('never deletes files outside the previews folder or non-image files', () => {
    const outside = path.join(os.tmpdir(), `albert-keep-${Date.now()}.jpg`);
    fs.writeFileSync(outside, 'x');
    const notImage = path.join(root, 'tray-a', 'notes.txt');
    touch(notImage);
    pruneTrayPreviewFrames(tray('tray-a', [outside, notImage]), [profile([])], root);
    expect(fs.existsSync(outside)).toBe(true);
    expect(fs.existsSync(notImage)).toBe(true);
    fs.rmSync(outside);
  });
});
