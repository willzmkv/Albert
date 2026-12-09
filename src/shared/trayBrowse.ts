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
