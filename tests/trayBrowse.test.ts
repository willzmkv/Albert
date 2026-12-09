import { describe, expect, it } from 'vitest';
import {
  TRAY_BROWSE_ROOT,
  buildTrayBrowseGroups,
  trayNeedsPreview,
  trayTimelineRange,
  thumbnailPathFor,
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

describe('Tray preview range', () => {
  const clip = (clipName: string, kind: string) => ({ clipName, kind });
  const t = {
    ...tray('Film Short 2', 'AC - Overlays'),
    clips: [clip('Film Short 2 (4a44)', 'mogrt'), clip('Film Short Sound 1.wav', 'audio'), clip('Graphic', 'adjustment')],
  } as unknown as TrayItem;
  const generic = (n: string) => /^graphic$/i.test(n);

  it('measures only the tray video clips, ignoring a sound shared with sibling trays', () => {
    const range = trayTimelineRange(
      t,
      [
        { name: 'Film Short 2 (4a44)', kind: 'video', startTicks: '600', endTicks: '800' },
        { name: 'Film Short 2 (4a44)', kind: 'video', startTicks: '800', endTicks: '1000' },
        { name: 'Film Short Sound 1.wav', kind: 'audio', startTicks: '0', endTicks: '9000' },
        { name: 'Graphic', kind: 'video', startTicks: '0', endTicks: '9000' },
      ],
      generic,
    );
    expect(range).toEqual({ startTicks: 600, endTicks: 1000 });
  });

  it('returns null when the clips are no longer on the timeline', () => {
    expect(trayTimelineRange(t, [{ name: 'Other', kind: 'video', startTicks: 0, endTicks: 5 }], generic)).toBeNull();
  });

  it('asks for a preview when missing or still a full-size png', () => {
    expect(trayNeedsPreview(tray('a', 'AC - X'))).toBe(true);
    expect(trayNeedsPreview(tray('a', 'AC - X', ['C:/p/f00.png']))).toBe(true);
    expect(trayNeedsPreview(tray('a', 'AC - X', ['C:/p/t00.jpg']))).toBe(false);
    expect(trayNeedsPreview(tray('a', 'Geral'))).toBe(false);
  });
});

describe('thumbnailPathFor', () => {
  it('maps fNN.png to tNN.jpg', () => {
    expect(thumbnailPathFor('C:/p/tray-1/f03.png')).toBe('C:/p/tray-1/t03.jpg');
    expect(thumbnailPathFor('C:\\p\\tray-1\\f11.PNG')).toBe('C:\\p\\tray-1\\t11.jpg');
  });

  it('never returns the frame itself (jpg frames, other names)', () => {
    for (const frame of ['C:/p/f03.jpg', 'C:/p/t03.jpg', 'C:/p/other.png', 'C:/p/other.jpg', 'f00.jpg']) {
      expect(thumbnailPathFor(frame).toLowerCase()).not.toBe(frame.toLowerCase());
      expect(thumbnailPathFor(frame)).toMatch(/\.jpg$/);
    }
  });
});
