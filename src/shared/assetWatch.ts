import type { TrayClipKind } from './types';

export interface WatchedClip {
  nodeId: string;
  name: string;
  track: string;
  kind: 'video' | 'audio';
  startTicks: string;
  endTicks: string;
}

/** Clips that exist now but were not there when the watch started (or were already handled). */
export function findNewClips(known: ReadonlySet<string>, current: WatchedClip[]): WatchedClip[] {
  return current.filter((clip) => !known.has(clip.nodeId));
}

/** Identity of a batch of new clips; while it keeps changing the import is still in progress. */
export function burstSignature(clips: WatchedClip[]): string {
  return clips
    .map((clip) => clip.nodeId)
    .sort()
    .join('|');
}

/**
 * Names Premiere gives to clips that carry no information about the asset. Animation Composer transitions, for
 * example, are inserted as clips named just "Graphic", next to a clip that has the real name.
 */
const GENERIC_NAME = /^(graphic|adjustment layer|color matte|black video|bars and tone|nested sequence|untitled)\s*(\d+)?$/i;

export function isGenericAssetName(name: string): boolean {
  const clean = name.trim();
  return clean === '' || GENERIC_NAME.test(clean);
}

function startOf(clip: WatchedClip): bigint {
  try {
    return BigInt(clip.startTicks);
  } catch {
    return 0n;
  }
}

function earliest(clips: WatchedClip[]): WatchedClip | undefined {
  return [...clips].sort((a, b) => {
    const diff = startOf(a) - startOf(b);
    return diff < 0n ? -1 : diff > 0n ? 1 : 0;
  })[0];
}

/**
 * The name of the asset a burst of clips represents: the earliest video clip with a meaningful name, then the
 * earliest clip of any kind with one. Returns '' when every clip has a generic name (the caller then derives a
 * name from the content).
 */
/** Some packs name their clips "Light Leak 1 (d6af88dd) 3840x2160 by Mister Horse": the resolution and author are noise. */
export function cleanAssetName(name: string): string {
  return name.replace(/\s+\d{3,4}x\d{3,4}(?:\s+by\s+.+)?$/i, '').trim();
}

export function assetNameFor(clips: WatchedClip[]): string {
  const meaningful = clips.filter((c) => !isGenericAssetName(c.name));
  const video = earliest(meaningful.filter((c) => c.kind === 'video'));
  return cleanAssetName((video ?? earliest(meaningful))?.name ?? '');
}

/** Effects every graphic carries; they say nothing about which transition it is. */
const COMMON_EFFECTS = new Set([
  'opacity',
  'motion',
  'vector motion',
  'text',
  'shape',
  'time remapping',
  'volume',
  'channel volume',
  'panner',
]);

/** "Graphic - Mirror + Wave Warp + Gaussian Blur": a readable name for a graphic that has none of its own. */
export function deriveGraphicName(effectNames: string[]): string {
  const distinct: string[] = [];
  for (const raw of effectNames) {
    const name = raw.trim();
    if (!name || COMMON_EFFECTS.has(name.toLowerCase()) || distinct.includes(name)) continue;
    distinct.push(name);
    if (distinct.length === 3) break;
  }
  return distinct.length > 0 ? `Graphic - ${distinct.join(' + ')}` : 'Graphic';
}

/** Never overwrite or skip an asset because its name is taken: the next one gets " (2)", " (3)", ... */
export function uniqueTrayName(base: string, existing: string[]): string {
  const taken = new Set(existing.map((n) => n.trim().toLowerCase()));
  if (!taken.has(base.trim().toLowerCase())) return base;
  for (let n = 2; n < 10_000; n += 1) {
    const candidate = `${base} (${n})`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return `${base} (${Date.now()})`;
}

export type AssetGroup =
  | 'Transições'
  | 'Overlays'
  | 'MOGRT'
  | 'Efeitos'
  | 'Vídeo'
  | 'Áudio'
  | 'Imagem'
  | 'Aninhados'
  | 'Outros';

const TRANSITION_NAME = /transition|transi[cç][aã]o|\b(wipe|whip|swipe)\b/i;
const OVERLAY_NAME = /\b(film|grain|dust|burn|light leak|leaks?|vhs|crt|glitch|texture|flare)\b/i;

/**
 * Groups an imported asset by what it is. The name wins first (transitions, and Animation Composer graphics which
 * are its transitions), then overlay-like names (film, grain, leaks), then the structure of the captured clips.
 */
export function classifyAsset(name: string, kinds: TrayClipKind[], hasEffects: boolean): AssetGroup {
  if (TRANSITION_NAME.test(name) || /^graphic\b/i.test(name.trim())) return 'Transições';
  if (OVERLAY_NAME.test(name)) return 'Overlays';
  if (kinds.length === 0) return 'Outros';
  if (kinds.includes('mogrt')) return 'MOGRT';
  if (kinds.every((kind) => kind === 'audio')) return 'Áudio';
  if (kinds.includes('adjustment')) return 'Efeitos';
  if (kinds.every((kind) => kind === 'still' || kind === 'solid')) return 'Imagem';
  if (kinds.includes('nested')) return 'Aninhados';
  if (hasEffects) return 'Efeitos';
  if (kinds.includes('video')) return 'Vídeo';
  return 'Outros';
}

/** Flat folder name used in the Trays list ("AC - Transições"), so imports stay apart from the user's own trays. */
export function assetFolderFor(group: AssetGroup): string {
  return `AC - ${group}`;
}

/**
 * Host actions that can put new clips on the timeline. The import watch must not mistake what Albert itself inserts for
 * something the user imported from another panel: it would save it again and, with "remove after saving", delete it.
 */
export const CLIP_CREATING_HOST_ACTIONS: readonly string[] = [
  'insertMogrt',
  'replaceMogrt',
  'insertMedia',
  'dropBricks',
  'dropBricksEffect',
  'dropBricksTray',
  'insertTraySelection',
  'executeValetTool',
  'placeEtiquetteLeveled',
  'renderEtiquetteTracks',
  'finalizeTrayAdjustmentTarget',
  'selectTrayAdjustmentTarget',
  'undo',
  'redo',
];

export function isClipCreatingHostAction(name: string): boolean {
  return CLIP_CREATING_HOST_ACTIONS.indexOf(name) >= 0;
}
