import type { TrayItem } from './types';

/** Trays saved by the import mode live in folders called "AC - <type>"; Browse shows them as native transitions. */
export const TRAY_BROWSE_ROOT = 'albert-trays';
const IMPORT_PREFIX = 'AC - ';

export interface TrayBrowseGroup {
  /** Folder path used by the Browse tree selection ("albert-trays/Overlays"). */
  path: string;
  label: string;
  items: TrayItem[];
}

export function isTrayBrowsePath(folderPath: string | null | undefined): boolean {
  return folderPath === TRAY_BROWSE_ROOT || (folderPath ?? '').startsWith(`${TRAY_BROWSE_ROOT}/`);
}

export function isImportedTray(tray: TrayItem): boolean {
  return tray.folder.startsWith(IMPORT_PREFIX);
}

/** One group per type ("Transições", "Overlays", ...), sorted by label, items sorted by name. */
export function buildTrayBrowseGroups(items: TrayItem[]): TrayBrowseGroup[] {
  const byLabel = new Map<string, TrayItem[]>();
  for (const tray of items) {
    if (!isImportedTray(tray)) continue;
    const label = tray.folder.slice(IMPORT_PREFIX.length).trim() || 'Outros';
    byLabel.set(label, [...(byLabel.get(label) ?? []), tray]);
  }
  return [...byLabel.entries()]
    .sort(([a], [b]) => a.localeCompare(b, 'pt-BR'))
    .map(([label, list]) => ({
      path: `${TRAY_BROWSE_ROOT}/${label}`,
      label,
      items: [...list].sort((x, y) => x.name.localeCompare(y.name, 'pt-BR', { numeric: true })),
    }));
}

/** The trays to list for the selected Browse folder (the root shows every imported tray), filtered by the search box. */
export function trayBrowseItems(items: TrayItem[], folderPath: string, query: string): TrayItem[] {
  const groups = buildTrayBrowseGroups(items);
  const picked = folderPath === TRAY_BROWSE_ROOT ? groups.flatMap((g) => g.items) : (groups.find((g) => g.path === folderPath)?.items ?? []);
  const q = query.trim().toLowerCase();
  return q ? picked.filter((t) => t.name.toLowerCase().includes(q)) : picked;
}

/** Frame shown when the card is not hovered: the middle of the animation says the most about a transition. */
export function trayPosterFrame(tray: TrayItem): string | null {
  const frames = tray.preview?.frames ?? [];
  return frames.length > 0 ? frames[Math.floor(frames.length / 2)] : null;
}

export interface TimelineClipSpan {
  name: string;
  kind: string;
  startTicks: string | number;
  endTicks: string | number;
}

/**
 * Time range of a tray's own clips on the timeline, or null when they are not there. Audio clips are ignored: assets of
 * one pack share a sound file name, which would stretch the range over every sibling.
 */
export function trayTimelineRange(
  tray: TrayItem,
  timelineClips: TimelineClipSpan[],
  isGenericName: (name: string) => boolean,
): { startTicks: number; endTicks: number } | null {
  const names = new Set(
    tray.clips
      .filter((c) => c.kind !== 'audio')
      .map((c) => c.clipName.trim())
      .filter((n) => n && !isGenericName(n)),
  );
  const hits = timelineClips.filter((c) => c.kind !== 'audio' && names.has(c.name.trim()));
  if (hits.length === 0) return null;
  return {
    startTicks: Math.min(...hits.map((c) => Number(c.startTicks))),
    endTicks: Math.max(...hits.map((c) => Number(c.endTicks))),
  };
}

/** Imported trays whose preview is missing or is a full-size PNG export (older versions) get (re)generated. */
export function trayNeedsPreview(tray: TrayItem): boolean {
  if (!isImportedTray(tray)) return false;
  const frames = tray.preview?.frames ?? [];
  return frames.length === 0 || frames.some((f) => /\.png$/i.test(f));
}

/**
 * Where the thumbnail of an exported preview frame goes: `f03.png` -> `t03.jpg`. Always a different path from the
 * frame itself, so the cleanup that deletes the full-size frame can never delete the thumbnail just written (a `.jpg`
 * frame, or a name that is not `fNN`, would otherwise map onto itself).
 */
export function thumbnailPathFor(frame: string): string {
  const stem = frame.replace(/\.[^./\\]+$/, '');
  const isFrameName = /(^|[/\\])f\d+$/i.test(stem);
  const base = isFrameName ? stem.replace(/f(\d+)$/i, 't$1') : stem + '-thumb';
  let target = base + '.jpg';
  if (target.toLowerCase() === frame.toLowerCase()) target = stem + '-thumb.jpg';
  return target;
}
