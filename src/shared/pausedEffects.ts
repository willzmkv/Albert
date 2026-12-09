import type { EffectPresetComponentSnapshot } from './types';

/** An effect the user "paused" in Albert: removed from the clip, its full state kept here until resumed. */
export interface PausedEffect {
  id: string;
  clipNodeId: string;
  clipName: string;
  matchName: string;
  displayName: string;
  /** componentIndex (DOM index) the effect had when paused. Informational only: DOM order may be reversed. */
  originalIndex: number;
  /**
   * Slot in the clip's VIRTUAL effect list: the non-intrinsic effects in DISPLAY order (top to bottom, as the
   * host lists them) with the clip's paused effects still occupying their slots. Pausing therefore never
   * shifts anyone's slot, so effects can be restored in any order. Entries saved without it are restored at
   * the end of the list.
   */
  position?: number;
  pausedAt: string;
  snapshot: EffectPresetComponentSnapshot;
}

export type SnapshotLossReason = 'empty' | 'mask' | 'arbitrary' | 'opaque';

/**
 * Pausing removes the effect, so it is only safe when the captured snapshot can recreate it exactly.
 * Masks, arbitrary (plug-in private) data and opaque params are not captured: refuse instead of losing them.
 */
export function assessSnapshotLossless(
  snapshot: EffectPresetComponentSnapshot | null | undefined,
): { ok: true } | { ok: false; reason: SnapshotLossReason } {
  if (!snapshot || !Array.isArray(snapshot.params)) return { ok: false, reason: 'empty' };
  if (snapshot.maskLost) return { ok: false, reason: 'mask' };
  if (snapshot.hasArbitraryData) return { ok: false, reason: 'arbitrary' };
  if (snapshot.params.some((p) => p.kind === 'opaque')) return { ok: false, reason: 'opaque' };
  return { ok: true };
}

/**
 * `components` must be in the order the host lists them (display order, top to bottom): that is also the
 * order `reorderClipEffects` expects back, expressed in DOM indices. Never sort by componentIndex here:
 * the DOM order can be the reverse of the display order.
 * Returns the display order, with the restored effect (`newIndex`) moved to `position` among the
 * non-intrinsic effects.
 */
export function computeRestoreOrder(
  components: ReadonlyArray<{ componentIndex: number; isIntrinsic: boolean }>,
  newIndex: number,
  position: number,
): number[] {
  const order = components
    .filter((c) => !c.isIntrinsic && c.componentIndex !== newIndex)
    .map((c) => c.componentIndex);
  const at = Math.max(0, Math.min(Math.floor(position), order.length));
  order.splice(at, 0, newIndex);
  return order;
}

type VirtualToken = { kind: 'real'; index: number } | { kind: 'ghost'; id: string };

/** Real effects (display order) with the paused ones re-inserted at their slots, lowest slot first. */
function buildVirtualList(
  realCount: number,
  ghosts: ReadonlyArray<{ id: string; position: number }>,
): VirtualToken[] {
  const tokens: VirtualToken[] = [];
  for (let i = 0; i < realCount; i++) tokens.push({ kind: 'real', index: i });
  const ordered = [...ghosts].sort((a, b) => a.position - b.position);
  for (const g of ordered) {
    const at = Math.max(0, Math.min(Math.floor(g.position), tokens.length));
    tokens.splice(at, 0, { kind: 'ghost', id: g.id });
  }
  return tokens;
}

/** Slot an effect takes when it is paused. `realIndex` is its index among the non-intrinsic effects. */
export function computeVirtualPosition(
  realCount: number,
  realIndex: number,
  existingGhosts: ReadonlyArray<{ id: string; position: number }>,
): number {
  const tokens = buildVirtualList(realCount, existingGhosts);
  const at = tokens.findIndex((t) => t.kind === 'real' && t.index === realIndex);
  return at < 0 ? realIndex : at;
}

/**
 * Where, among the non-intrinsic effects, a paused effect must be re-inserted: the number of real effects
 * that sit before its slot in the virtual list. `realCountWithoutIt` excludes the effect being restored.
 */
export function computeDisplayRestorePosition(
  realCountWithoutIt: number,
  allGhosts: ReadonlyArray<{ id: string; position: number }>,
  id: string,
): number {
  const tokens = buildVirtualList(realCountWithoutIt, allGhosts);
  const at = tokens.findIndex((t) => t.kind === 'ghost' && t.id === id);
  if (at < 0) return realCountWithoutIt;
  return tokens.slice(0, at).filter((t) => t.kind === 'real').length;
}

/** Discarding a paused effect frees its slot: the slots after it move up by one. */
export function shiftPositionsAfterDiscard(
  items: ReadonlyArray<PausedEffect>,
  discardedId: string,
): PausedEffect[] {
  const gone = items.find((p) => p.id === discardedId);
  const rest = items.filter((p) => p.id !== discardedId);
  if (!gone || typeof gone.position !== 'number') return rest;
  return rest.map((p) =>
    p.clipNodeId === gone.clipNodeId && typeof p.position === 'number' && p.position > gone.position!
      ? { ...p, position: p.position - 1 }
      : p,
  );
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Validates what was read from disk; drops anything malformed instead of trusting it. */
export function sanitizePausedEffects(raw: unknown): PausedEffect[] {
  const list = isRecord(raw) && Array.isArray(raw.items) ? raw.items : Array.isArray(raw) ? raw : [];
  const out: PausedEffect[] = [];
  for (const item of list) {
    if (!isRecord(item) || !isRecord(item.snapshot)) continue;
    const { id, clipNodeId, clipName, matchName, displayName, originalIndex, pausedAt } = item;
    if (
      typeof id !== 'string' ||
      typeof clipNodeId !== 'string' ||
      typeof matchName !== 'string' ||
      typeof displayName !== 'string' ||
      typeof originalIndex !== 'number' ||
      !Number.isFinite(originalIndex) ||
      !Array.isArray(item.snapshot.params)
    ) {
      continue;
    }
    out.push({
      id,
      clipNodeId,
      clipName: typeof clipName === 'string' ? clipName : '',
      matchName,
      displayName,
      originalIndex,
      ...(typeof item.position === 'number' && Number.isFinite(item.position) ? { position: item.position } : {}),
      pausedAt: typeof pausedAt === 'string' ? pausedAt : '',
      snapshot: item.snapshot as unknown as EffectPresetComponentSnapshot,
    });
  }
  return out;
}

/**
 * Finds the effect that a re-apply just created, by comparing the clip's components before/after.
 *
 * DOM indices cannot be compared directly: when the host inserts the new effect at the front, every existing
 * effect shifts to a higher index, so the "extra" index belongs to another effect. When the host reported the
 * created index it is trusted (and must carry the expected matchName); otherwise the match-name sequence in
 * DOM order is used: the new effect is the one whose removal leaves exactly the previous sequence.
 */
export function findCreatedComponent<T extends { componentIndex: number; matchName: string }>(
  before: T[],
  after: T[],
  matchName: string,
  hintedIndices?: number[],
): T | undefined {
  if (after.length !== before.length + 1) return undefined;
  if (hintedIndices && hintedIndices.length === 1) {
    const hinted = after.find((c) => c.componentIndex === hintedIndices[0]);
    return hinted && hinted.matchName === matchName ? hinted : undefined;
  }
  const byIndex = (a: T, b: T) => a.componentIndex - b.componentIndex;
  const beforeNames = [...before].sort(byIndex).map((c) => c.matchName);
  const afterSorted = [...after].sort(byIndex);
  const candidates = afterSorted.filter((c, position) => {
    if (c.matchName !== matchName) return false;
    const rest = afterSorted.filter((_, q) => q !== position).map((x) => x.matchName);
    return rest.length === beforeNames.length && rest.every((name, k) => name === beforeNames[k]);
  });
  // identical effects next to each other cannot be told apart by name: do not guess (the caller keeps the saved
  // copy and asks the user to check) instead of reordering a pre-existing effect and reporting success
  return candidates.length === 1 ? candidates[0] : undefined;
}

/**
 * What to persist: the in-memory list plus entries that exist on disk but this panel does not know about
 * (for example it started while the file was locked, or another panel instance saved them), minus those the
 * user explicitly resumed or discarded in this session.
 */
export function mergePausedWithDisk(
  items: PausedEffect[],
  disk: PausedEffect[],
  removedIds: ReadonlySet<string>,
): PausedEffect[] {
  const known = new Set(items.map((item) => item.id));
  return [...items, ...disk.filter((entry) => !known.has(entry.id) && !removedIds.has(entry.id))];
}
