import { trayPosterFrame } from '../shared/trayBrowse';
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

// Components a clip carries that are not effects you would apply on their own (the internals of a MOGRT, audio levels...).
// Same names the host leaves out of its effect catalog.
const NOT_STANDALONE_EFFECT_NAMES = new Set([
  'motion', 'movimento', 'opacity', 'opacidade', 'time remapping', 'remapeamento de tempo',
  'vector motion', 'movimento de vetor', 'graphic parameters', 'parâmetros gráficos', 'parametros graficos',
  'shape', 'forma', 'text', 'texto', 'master clip effects', 'mask', 'máscara', 'lumetri scope', 'lumetri scopes',
  'volume', 'panner', 'balance', 'channel volume', 'volume de canal',
]);

/** Whether a captured component is an effect worth listing: not built in and not an internal of the clip itself. */
export function isStandaloneEffect(effectName: string, matchName: string): boolean {
  if (isBuiltInEffect(matchName) || matchName === 'AE.ADBE Capsule') return false;
  return !NOT_STANDALONE_EFFECT_NAMES.has(String(effectName || '').trim().toLowerCase());
}

/** The effects one Tray carries on one of its clips, ready to apply to another clip or save as a plate. */
export interface TrayEffectEntry {
  key: string;
  trayId: string;
  trayName: string;
  /** What the list shows: the Tray name, plus the clip name when the Tray has several clips with effects. */
  label: string;
  clipId: string;
  clipName: string;
  components: EffectPresetComponentSnapshot[];
  /** The Tray's animated preview (frame files), when it has one. */
  frames: string[];
  fps: number;
  poster: string | null;
}

/** Tray effects grouped by the Tray's folder. */
export interface TrayEffectGroup {
  folder: string;
  entries: TrayEffectEntry[];
}

export const DEFAULT_TRAY_FOLDER = 'Geral';

function effectSequence(components: readonly EffectPresetComponentSnapshot[]): string {
  return components.map((c) => `${c.matchName}|${c.displayName}`).join('>');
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
 * The effects captured inside Trays: one entry per clip that carries at least one real effect, grouped by folder (the
 * user's own folder for that Tray when set, else the Tray's), filtered by the search words (folder, Tray, clip or effect name).
 */
export function groupTrayEffects(
  trays: readonly TrayItem[],
  query: string,
  folderOverrides: Readonly<Record<string, string>> = {},
): TrayEffectGroup[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const byFolder = new Map<string, TrayEffectEntry[]>();
  for (const tray of trays) {
    const own = Object.prototype.hasOwnProperty.call(folderOverrides, tray.id) ? folderOverrides[tray.id]?.trim() : '';
    const folder = own || tray.folder?.trim() || DEFAULT_TRAY_FOLDER;
    const withEffects = tray.clips
      .map((clip) => ({ clip, components: (clip.effects ?? []).filter((fx) => isStandaloneEffect(fx.effectName, fx.matchName)).map(trayEffectToComponent) }))
      .filter((c) => c.components.length > 0)
      // a Tray often captures the same adjustment twice (only its keyframe timing differs); one entry per distinct
      // sequence of effects is enough, since the rows would otherwise look the same
      .filter((c, i, all) => all.findIndex((o) => effectSequence(o.components) === effectSequence(c.components)) === i);
    for (const { clip, components } of withEffects) {
      const label = withEffects.length > 1 && clip.clipName && clip.clipName !== tray.name ? `${tray.name} · ${clip.clipName}` : tray.name;
      const haystack = [folder, tray.name, clip.clipName, ...components.map((c) => `${c.displayName} ${c.matchName}`)].join(' ').toLowerCase();
      if (!words.every((w) => haystack.includes(w))) continue;
      const list = byFolder.get(folder) ?? [];
      list.push({ key: `tray:${tray.id}:${clip.id}`, trayId: tray.id, trayName: tray.name, label, clipId: clip.id, clipName: clip.clipName, components, frames: tray.preview?.frames ?? [], fps: tray.preview?.fps ?? 10, poster: trayPosterFrame(tray) });
      byFolder.set(folder, list);
    }
  }
  return [...byFolder.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([folder, entries]) => ({ folder, entries: [...entries].sort((x, y) => x.label.localeCompare(y.label)) }));
}

/** One Tray as a card of the Plates panel. */
export interface TrayCardEntry {
  tray: TrayItem;
  /** The folder it is listed under: the user's own when set, else the Tray's. */
  folder: string;
  /** The effects worth saving as a plate (the clip with the most real effects), or null when the Tray has none. */
  effects: TrayEffectEntry | null;
  frames: string[];
  fps: number;
  poster: string | null;
}

export interface TrayCardGroup {
  folder: string;
  entries: TrayCardEntry[];
}

/**
 * Every Tray, grouped by folder (the user's own folder for that Tray when set, else the Tray's, else "Geral"), filtered
 * by the search words (folder, Tray, clip or effect name). One card per Tray.
 */
export function groupTrays(
  trays: readonly TrayItem[],
  query: string,
  folderOverrides: Readonly<Record<string, string>> = {},
): TrayCardGroup[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const byFolder = new Map<string, TrayCardEntry[]>();
  for (const tray of trays) {
    const own = Object.prototype.hasOwnProperty.call(folderOverrides, tray.id) ? folderOverrides[tray.id]?.trim() : '';
    const folder = own || tray.folder?.trim() || DEFAULT_TRAY_FOLDER;
    const haystack = [
      folder,
      tray.name,
      ...tray.clips.flatMap((c) => [c.clipName, ...(c.effects ?? []).map((fx) => `${fx.effectName} ${fx.matchName}`)]),
    ]
      .join(' ')
      .toLowerCase();
    if (!words.every((w) => haystack.includes(w))) continue;
    const entries = groupTrayEffects([tray], '', {}).flatMap((g) => g.entries);
    const effects = entries.reduce<TrayEffectEntry | null>((best, e) => (!best || e.components.length > best.components.length ? e : best), null);
    const list = byFolder.get(folder) ?? [];
    list.push({ tray, folder, effects, frames: tray.preview?.frames ?? [], fps: tray.preview?.fps ?? 10, poster: trayPosterFrame(tray) });
    byFolder.set(folder, list);
  }
  return [...byFolder.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([folder, entries]) => ({ folder, entries: [...entries].sort((x, y) => x.tray.name.localeCompare(y.tray.name, undefined, { numeric: true })) }));
}
