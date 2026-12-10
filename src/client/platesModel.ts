import { PLATES_FOLDER_NAME } from '../shared/types';
import type {
  ClipEffectComponentInfo,
  EffectPresetComponentSnapshot,
  EffectStackPreset,
  TrayClipEffectSnapshot,
  TrayItem,
} from '../shared/types';

/** Pure helpers behind the Plates panel (grouping, searching, choosing effects, reordering). */

export interface PlateGroup {
  folder: string;
  plates: EffectStackPreset[];
}

export function plateFolderOf(plate: Pick<EffectStackPreset, 'folderPath'>): string {
  return plate.folderPath.trim() || PLATES_FOLDER_NAME;
}

function matchesQuery(plate: EffectStackPreset, query: string): boolean {
  if (!query) return true;
  const haystack = [plate.name, plateFolderOf(plate), ...plate.components.map((c) => `${c.displayName} ${c.matchName}`)]
    .join(' ')
    .toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}

/** Albert plates only (Premiere .prfpset presets are not plates), filtered by the search words, grouped by folder. */
export function groupPlates(plates: readonly EffectStackPreset[], query: string): PlateGroup[] {
  const byFolder = new Map<string, EffectStackPreset[]>();
  for (const plate of plates) {
    if (plate.source !== 'albert' || !matchesQuery(plate, query.trim())) continue;
    const folder = plateFolderOf(plate);
    const list = byFolder.get(folder) ?? [];
    list.push(plate);
    byFolder.set(folder, list);
  }
  return [...byFolder.entries()]
    .sort(([a], [b]) => {
      // the default Plates folder comes first, the rest alphabetically
      if (a === PLATES_FOLDER_NAME) return -1;
      if (b === PLATES_FOLDER_NAME) return 1;
      return a.localeCompare(b);
    })
    .map(([folder, list]) => ({ folder, plates: [...list].sort((x, y) => x.name.localeCompare(y.name)) }));
}

export function plateFolderNames(plates: readonly EffectStackPreset[]): string[] {
  const names = new Set<string>([PLATES_FOLDER_NAME]);
  for (const plate of plates) if (plate.source === 'albert') names.add(plateFolderOf(plate));
  return [...names].sort((a, b) => a.localeCompare(b));
}

/** The effects a new plate starts with: everything but the built-in ones (Motion, Opacity...), or all if only those exist. */
export function defaultPlateSelection(components: readonly ClipEffectComponentInfo[]): number[] {
  const custom = components.filter((c) => !c.isIntrinsic);
  return (custom.length > 0 ? custom : components).map((c) => c.componentIndex);
}

/** Moves the item at `index` by `delta` places (clamped); returns the same array when nothing moves. */
export function moveItem<T>(items: readonly T[], index: number, delta: number): T[] {
  const target = index + delta;
  if (index < 0 || index >= items.length || target < 0 || target >= items.length || delta === 0) return [...items];
  const next = [...items];
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved);
  return next;
}

export function removeItem<T>(items: readonly T[], index: number): T[] {
  return items.filter((_, i) => i !== index);
}

/** Whether an edited plate differs from the saved one (name, folder, or the effects and their order). */
export function plateChanged(
  saved: EffectStackPreset,
  edited: { name: string; folder: string; components: EffectStackPreset['components'] },
): boolean {
  if (edited.name.trim() !== saved.name) return true;
  if ((edited.folder.trim() || PLATES_FOLDER_NAME) !== plateFolderOf(saved)) return true;
  if (edited.components.length !== saved.components.length) return true;
  return edited.components.some((c, i) => c !== saved.components[i]);
}

/** Built-in components a clip always has (Motion, Opacity, Volume...). Same rule as the host's isIntrinsicEffectMatchName. */
export function isBuiltInEffect(matchName: string): boolean {
  const m = String(matchName || '');
  return (
    m === 'AE.ADBE Motion' ||
    m === 'AE.ADBE Opacity' ||
    m === 'AE.ADBE Time Remapping' ||
    m.startsWith('ADBE Volume') ||
    m.startsWith('ADBE Channel Mixer Intrinsic') ||
    m.startsWith('ADBE Pan')
  );
}

/** The effects one clip of a Tray carries, ready to apply to another clip or save as a plate. */
export interface TrayEffectEntry {
  key: string;
  trayId: string;
  trayName: string;
  clipId: string;
  clipName: string;
  components: EffectPresetComponentSnapshot[];
}

export interface TrayEffectGroup {
  trayId: string;
  trayName: string;
  entries: TrayEffectEntry[];
}

function trayEffectToComponent(fx: TrayClipEffectSnapshot): EffectPresetComponentSnapshot {
  return {
    displayName: fx.effectName,
    matchName: fx.matchName,
    mediaType: fx.isAudio ? 'audio' : 'video',
    params: fx.properties ?? [],
  };
}

/**
 * The effects captured inside Trays, one entry per clip that has any effect beyond the built-in ones, grouped by Tray.
 * Filtered by the search words (Tray, clip or effect name).
 */
export function groupTrayEffects(trays: readonly TrayItem[], query: string): TrayEffectGroup[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const groups: TrayEffectGroup[] = [];
  for (const tray of trays) {
    const entries: TrayEffectEntry[] = [];
    for (const clip of tray.clips) {
      const components = (clip.effects ?? []).filter((fx) => !isBuiltInEffect(fx.matchName)).map(trayEffectToComponent);
      if (components.length === 0) continue;
      const haystack = [tray.name, clip.clipName, ...components.map((c) => `${c.displayName} ${c.matchName}`)].join(' ').toLowerCase();
      if (!words.every((w) => haystack.includes(w))) continue;
      entries.push({
        key: `tray:${tray.id}:${clip.id}`,
        trayId: tray.id,
        trayName: tray.name,
        clipId: clip.id,
        clipName: clip.clipName,
        components,
      });
    }
    if (entries.length > 0) groups.push({ trayId: tray.id, trayName: tray.name, entries });
  }
  return groups.sort((a, b) => a.trayName.localeCompare(b.trayName));
}

/** A throwaway plate for a Tray entry, so the same apply and drag paths as saved plates can use it. Never stored as is. */
export function trayEntryAsPlate(entry: TrayEffectEntry): EffectStackPreset {
  return {
    id: entry.key,
    name: entry.clipName,
    folderPath: entry.trayName,
    source: 'albert',
    createdAt: '',
    components: entry.components,
  };
}

/** The name a plate saved from a Tray entry starts with: "Tray name · clip name", or just the Tray name when they match. */
export function suggestedPlateName(entry: TrayEffectEntry): string {
  return entry.clipName && entry.clipName !== entry.trayName ? `${entry.trayName} · ${entry.clipName}` : entry.trayName;
}
