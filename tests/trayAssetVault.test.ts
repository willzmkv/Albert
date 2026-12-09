import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  copyFileToTrayAssetsVault,
  internalizeTrayItemAssets,
  pruneUnreferencedTrayVaultAssets,
  resolveTrayAssetsDir,
  shouldInternalizeTrayClipAsset,
} from '../src/node/trayAssetVault';
import type { TrayItem, TrayProfile } from '../src/shared/types';

let tmp = '';
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-vault-'));
});
afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

const write = (rel: string, content: string): string => {
  const full = path.join(tmp, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
  return full;
};

const item = (clips: Array<Record<string, unknown>>): TrayItem => ({ id: 'i', name: 'n', clips }) as never;
const profile = (items: TrayItem[]): TrayProfile => ({ id: 'p', name: 'P', items }) as never;

describe('shouldInternalizeTrayClipAsset', () => {
  const assets = path.join(tmp || os.tmpdir(), 'vault', 'assets');
  const abs = (name: string) => path.join(os.tmpdir(), 'src', name);

  it('copies .mogrt/.aegraphic anywhere, Animation Composer media, and nothing else', () => {
    expect(shouldInternalizeTrayClipAsset('mogrt', 'mogrtPath', abs('Title.mogrt'), assets)).toBe(true);
    expect(shouldInternalizeTrayClipAsset('video', 'mediaPath', abs('Map.aegraphic'), assets)).toBe(true);
    expect(shouldInternalizeTrayClipAsset('audio', 'mediaPath', 'C:\\Users\\x\\Animation Composer\\Packs\\sfx.wav', assets)).toBe(
      process.platform === 'win32',
    );
    expect(shouldInternalizeTrayClipAsset('video', 'mediaPath', abs('CameraA.mp4'), assets)).toBe(false);
    expect(shouldInternalizeTrayClipAsset('video', 'mediaPath', abs('Project.prproj'), assets)).toBe(false);
  });

  it('ignores empty, relative and already-vaulted paths', () => {
    expect(shouldInternalizeTrayClipAsset('mogrt', 'mogrtPath', '  ', assets)).toBe(false);
    expect(shouldInternalizeTrayClipAsset('mogrt', 'mogrtPath', 'relative/Title.mogrt', assets)).toBe(false);
    expect(shouldInternalizeTrayClipAsset('mogrt', 'mogrtPath', path.join(assets, 'Title-abc.mogrt'), assets)).toBe(false);
  });

  it('does not treat a sibling folder with the same prefix as the vault', () => {
    expect(shouldInternalizeTrayClipAsset('mogrt', 'mogrtPath', `${assets}-old${path.sep}Title.mogrt`, assets)).toBe(true);
  });
});

describe('copyFileToTrayAssetsVault', () => {
  it('stores a content-addressed copy and reuses it for the same content', () => {
    const src = write('in/Title.mogrt', 'MOGRT-BYTES');
    const assets = path.join(tmp, 'vault', 'assets');
    const first = copyFileToTrayAssetsVault(src, assets, 1024)!;
    expect(path.dirname(first)).toBe(assets);
    expect(path.basename(first)).toMatch(/^Title-[0-9a-f]{12}\.mogrt$/);
    expect(fs.readFileSync(first, 'utf8')).toBe('MOGRT-BYTES');
    expect(copyFileToTrayAssetsVault(src, assets, 1024)).toBe(first);
    expect(fs.readdirSync(assets)).toHaveLength(1);
    // same name, different content -> different file
    const other = write('in2/Title.mogrt', 'OTHER-BYTES!');
    expect(copyFileToTrayAssetsVault(other, assets, 1024)).not.toBe(first);
  });

  it('returns null for a missing, empty, oversized or non-file source and leaves no temp files', () => {
    const assets = path.join(tmp, 'vault', 'assets');
    expect(copyFileToTrayAssetsVault(path.join(tmp, 'nope.mogrt'), assets, 1024)).toBeNull();
    expect(copyFileToTrayAssetsVault(write('in/empty.mogrt', ''), assets, 1024)).toBeNull();
    expect(copyFileToTrayAssetsVault(write('in/big.mogrt', 'x'.repeat(100)), assets, 10)).toBeNull();
    expect(copyFileToTrayAssetsVault(path.join(tmp, 'in'), assets, 1024)).toBeNull();
    expect(fs.existsSync(assets) ? fs.readdirSync(assets).filter((f) => f.startsWith('.tmp-')) : []).toEqual([]);
  });

  it('sanitizes file names (reserved device names, forbidden characters, long names)', () => {
    const assets = path.join(tmp, 'vault', 'assets');
    const reserved = copyFileToTrayAssetsVault(write('in/con.mogrt', 'a'), assets, 1024)!;
    expect(path.basename(reserved)).toMatch(/^_con-/);
    const odd = copyFileToTrayAssetsVault(write('in/a b.mogrt', 'b'), assets, 1024)!;
    expect(path.basename(odd)).toMatch(/^a b-/);
    const long = copyFileToTrayAssetsVault(write(`in/${'n'.repeat(120)}.mogrt`, 'c'), assets, 1024)!;
    expect(path.basename(long).length).toBeLessThanOrEqual(64 + 1 + 12 + '.mogrt'.length);
  });
});

describe('internalizeTrayItemAssets', () => {
  it('rewrites vaultable paths, keeps the rest, and reports unchanged items as such', () => {
    const assets = path.join(tmp, 'vault', 'assets');
    const mogrt = write('in/Title.mogrt', 'MOGRT');
    const footage = write('in/CameraA.mp4', 'MP4');
    const res = internalizeTrayItemAssets(
      item([
        { id: 'a', kind: 'mogrt', clipName: 'Title', mogrtPath: mogrt },
        { id: 'b', kind: 'video', clipName: 'Cam', mediaPath: footage },
        { id: 'c', kind: 'mogrt', clipName: 'Title again', mogrtPath: mogrt },
      ]),
      assets,
    );
    expect(res.changed).toBe(true);
    const clips = res.item.clips as Array<{ mogrtPath?: string; mediaPath?: string }>;
    expect(path.dirname(clips[0].mogrtPath!)).toBe(assets);
    expect(clips[2].mogrtPath).toBe(clips[0].mogrtPath); // one copy per source
    expect(clips[1].mediaPath).toBe(footage);

    const again = internalizeTrayItemAssets(res.item, assets);
    expect(again.changed).toBe(false);
    expect(again.item).toBe(res.item);
  });

  it('keeps the original path when the source cannot be copied', () => {
    const assets = path.join(tmp, 'vault', 'assets');
    const missing = path.join(tmp, 'gone', 'Title.mogrt');
    const res = internalizeTrayItemAssets(item([{ id: 'a', kind: 'mogrt', clipName: 'T', mogrtPath: missing }]), assets);
    expect(res.changed).toBe(false);
  });
});

describe('pruneUnreferencedTrayVaultAssets', () => {
  it('deletes only unreferenced files inside the vault, never temp files or files outside it', () => {
    const assets = resolveTrayAssetsDir(path.join(tmp, 'trays'));
    const kept = write('trays/assets/Kept-1.mogrt', 'k');
    const dropped = write('trays/assets/Dropped-2.mogrt', 'd');
    const tempFile = write('trays/assets/.tmp-in-flight.mogrt', 't');
    const outside = write('elsewhere/Dropped-2.mogrt', 'o');
    const removed = pruneUnreferencedTrayVaultAssets(
      [profile([item([{ id: 'a', kind: 'mogrt', clipName: 'K', mogrtPath: kept }, { id: 'b', kind: 'video', clipName: 'O', mediaPath: outside }])])],
      assets,
    );
    expect(removed).toEqual([dropped]);
    expect(fs.existsSync(kept)).toBe(true);
    expect(fs.existsSync(tempFile)).toBe(true);
    expect(fs.existsSync(outside)).toBe(true);
  });

  it('is a no-op when the vault folder does not exist', () => {
    expect(pruneUnreferencedTrayVaultAssets([], path.join(tmp, 'none'))).toEqual([]);
  });
});
