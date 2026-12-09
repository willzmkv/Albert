import { describe, expect, it } from 'vitest';
import {
  TRAY_BROWSE_ROOT,
  buildTrayBrowseGroups,
  isTrayBrowsePath,
  trayBrowseItems,
  trayPosterFrame,
} from '../src/shared/trayBrowse';
import { sanitizeTrayPreview } from '../src/node/trayStore';
import type { TrayItem } from '../src/shared/types';

const tray = (name: string, folder: string, frames?: string[]): TrayItem =>
  ({ id: name, name, folder, clips: [], ...(frames ? { preview: { frames, fps: 10 } } : {}) }) as unknown as TrayItem;

describe('Browse: native transitions from Trays', () => {
  const items = [
    tray('Film 2', 'AC - Overlays'),
    tray('Film 10', 'AC - Overlays'),
    tray('Glitch Transition 01', 'AC - Transições'),
    tray('Mine', 'Geral'),
  ];

  it('lists only imported trays, grouped by type and sorted naturally', () => {
    const groups = buildTrayBrowseGroups(items);
    expect(groups.map((g) => g.label)).toEqual(['Overlays', 'Transições']);
    expect(groups[0].items.map((t) => t.name)).toEqual(['Film 2', 'Film 10']);
    expect(groups[0].path).toBe(`${TRAY_BROWSE_ROOT}/Overlays`);
  });

  it('recognizes the Browse paths of the section', () => {
    expect(isTrayBrowsePath(TRAY_BROWSE_ROOT)).toBe(true);
    expect(isTrayBrowsePath('albert-trays/Overlays')).toBe(true);
    expect(isTrayBrowsePath('C:/Library/MOGRT')).toBe(false);
    expect(isTrayBrowsePath(null)).toBe(false);
  });

  it('shows everything at the root, one type in a subfolder, and filters by the search box', () => {
    expect(trayBrowseItems(items, TRAY_BROWSE_ROOT, '').map((t) => t.name)).toEqual(['Film 2', 'Film 10', 'Glitch Transition 01']);
    expect(trayBrowseItems(items, 'albert-trays/Overlays', '').map((t) => t.name)).toEqual(['Film 2', 'Film 10']);
    expect(trayBrowseItems(items, TRAY_BROWSE_ROOT, 'glitch').map((t) => t.name)).toEqual(['Glitch Transition 01']);
    expect(trayBrowseItems(items, 'albert-trays/Nada', '')).toEqual([]);
  });

  it('uses the middle frame as the poster and none when there is no preview', () => {
    expect(trayPosterFrame(tray('a', 'AC - X', ['0', '1', '2', '3']))).toBe('2');
    expect(trayPosterFrame(tray('a', 'AC - X'))).toBeNull();
  });

  it('keeps a valid preview when sanitizing and drops garbage', () => {
    expect(sanitizeTrayPreview({ frames: ['C:/a/f00.png', 'C:/a/f01.png'], fps: 12 })).toEqual({
      frames: ['C:/a/f00.png', 'C:/a/f01.png'],
      fps: 12,
    });
    expect(sanitizeTrayPreview({ frames: [1, null, ''], fps: 10 })).toBeUndefined();
    expect(sanitizeTrayPreview({ frames: ['x'], fps: 999 })).toEqual({ frames: ['x'], fps: 30 });
    expect(sanitizeTrayPreview('nope')).toBeUndefined();
    expect(sanitizeTrayPreview({ frames: Array.from({ length: 40 }, (_, i) => `f${i}`) })?.frames).toHaveLength(24);
  });
});
