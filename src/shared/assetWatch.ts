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
 * The name of the asset a burst of clips represents. An import usually adds a video clip and its linked audio
 * with the same name; the earliest video clip names it, falling back to the earliest clip of any kind.
 */
export function assetNameFor(clips: WatchedClip[]): string {
  if (clips.length === 0) return '';
  const byStart = (a: WatchedClip, b: WatchedClip) => Number(BigInt(a.startTicks) - BigInt(b.startTicks));
  const safeSort = (list: WatchedClip[]) => [...list].sort((a, b) => {
    try {
      return byStart(a, b);
    } catch {
      return 0;
    }
  });
  const video = safeSort(clips.filter((c) => c.kind === 'video' && c.name.trim()));
  const any = safeSort(clips.filter((c) => c.name.trim()));
  return (video[0] ?? any[0] ?? clips[0]).name.trim();
}

export type AssetGroup = 'Transições' | 'MOGRT' | 'Efeitos' | 'Vídeo' | 'Áudio' | 'Imagem' | 'Aninhados' | 'Outros';

const TRANSITION_NAME = /transition|transi[cç][aã]o|\b(wipe|whip|swipe)\b/i;

/**
 * Groups an imported asset by what it is. The name wins for transitions (they are often plain clips with
 * effects, indistinguishable from other effect clips by structure), then the structure of the captured clips.
 */
export function classifyAsset(name: string, kinds: TrayClipKind[], hasEffects: boolean): AssetGroup {
  if (TRANSITION_NAME.test(name)) return 'Transições';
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
