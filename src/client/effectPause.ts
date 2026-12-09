import type {
  ClipEffectsSelectionState,
  EffectPresetComponentSnapshot,
} from '../shared/types';
import {
  assessSnapshotLossless,
  computeDisplayRestorePosition,
  computeRestoreOrder,
  computeVirtualPosition,
  findCreatedComponent,
  type PausedEffect,
  type SnapshotLossReason,
} from '../shared/pausedEffects';

type GhostSlot = { id: string; position: number };

/** Slots held by the clip's already-paused effects (entries without a slot are ignored). */
function ghostSlots(items: PausedEffect[], clipNodeId: string): GhostSlot[] {
  return items
    .filter((p) => p.clipNodeId === clipNodeId && typeof p.position === 'number')
    .map((p) => ({ id: p.id, position: p.position as number }));
}

/**
 * "Pause" an effect = capture its full state, persist it, then remove it from the clip.
 * "Resume" = re-apply the saved state to the SAME clip and put it back in its original position.
 * Premiere exposes no per-effect bypass to scripts, so this is an emulation; the rules below exist so
 * that no failure can silently lose an effect.
 */
export interface EffectPauseDeps {
  getState(): Promise<ClipEffectsSelectionState>;
  captureComponent(clipNodeId: string, componentIndex: number): Promise<EffectPresetComponentSnapshot[]>;
  removeComponent(clipNodeId: string, componentIndex: number): Promise<unknown>;
  applySnapshot(
    clipNodeId: string,
    components: EffectPresetComponentSnapshot[],
  ): Promise<{ appliedComponents: number; skippedComponents: string[]; createdDomIndices?: number[] }>;
  reorder(clipNodeId: string, orderedComponentIndices: number[]): Promise<unknown>;
  loadPaused(): PausedEffect[];
  /** Must throw when it cannot persist. */
  savePaused(items: PausedEffect[]): void;
  /**
   * Forgets a restored effect. Must update the in-memory list FIRST and only then try the disk, throwing if
   * the disk write fails: the effect is already back, so a stale ghost row must never stay in the UI.
   */
  forgetPaused(id: string): void;
  newId(): string;
  now(): string;
}

export type PauseFailure =
  | { ok: false; code: 'NO_CLIP' }
  | { ok: false; code: 'STALE' }
  | { ok: false; code: 'INTRINSIC' }
  | { ok: false; code: 'LOSSY'; reason: SnapshotLossReason }
  | { ok: false; code: 'CAPTURE_FAILED'; detail: string }
  | { ok: false; code: 'SAVE_FAILED'; detail: string }
  | { ok: false; code: 'REMOVE_FAILED'; detail: string }
  | { ok: false; code: 'REMOVE_UNCONFIRMED' }
  | { ok: false; code: 'REMOVE_UNCERTAIN' };

export type PauseResult = { ok: true; entry: PausedEffect } | PauseFailure;

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export async function pauseEffect(
  deps: EffectPauseDeps,
  clipNodeId: string | null | undefined,
  componentIndex: number,
  expectedMatchName: string,
): Promise<PauseResult> {
  if (!clipNodeId) return { ok: false, code: 'NO_CLIP' };

  // 1. Re-read the live state: the panel's copy may be stale (user changed the clip or the stack).
  const before = await deps.getState();
  if (before.clipNodeId !== clipNodeId) return { ok: false, code: 'STALE' };
  const comp = before.components.find((c) => c.componentIndex === componentIndex);
  if (!comp || comp.matchName !== expectedMatchName) return { ok: false, code: 'STALE' };
  if (comp.isIntrinsic) return { ok: false, code: 'INTRINSIC' };
  if (comp.properties.some((p) => p.kind === 'opaque')) {
    return { ok: false, code: 'LOSSY', reason: 'opaque' };
  }

  // 2. Capture and make sure the snapshot can recreate the effect exactly.
  let snaps: EffectPresetComponentSnapshot[];
  try {
    snaps = await deps.captureComponent(clipNodeId, componentIndex);
  } catch (e) {
    return { ok: false, code: 'CAPTURE_FAILED', detail: errText(e) };
  }
  if (snaps.length !== 1 || snaps[0].matchName !== comp.matchName) {
    return { ok: false, code: 'CAPTURE_FAILED', detail: 'unexpected capture result' };
  }
  const lossless = assessSnapshotLossless(snaps[0]);
  if (!lossless.ok) return { ok: false, code: 'LOSSY', reason: lossless.reason };

  // 3. Persist BEFORE touching the clip. If this fails, nothing was removed.
  // The slot is counted in display order among the non-intrinsic effects, with this clip's already-paused
  // effects still holding theirs (never by DOM index, which can run in the opposite direction).
  const previous = deps.loadPaused();
  const realList = before.components.filter((c) => !c.isIntrinsic);
  const position = computeVirtualPosition(
    realList.length,
    realList.findIndex((c) => c.componentIndex === componentIndex),
    ghostSlots(previous, clipNodeId),
  );
  const entry: PausedEffect = {
    id: deps.newId(),
    clipNodeId,
    clipName: before.clipName ?? '',
    matchName: comp.matchName,
    displayName: comp.displayName,
    originalIndex: componentIndex,
    position,
    pausedAt: deps.now(),
    snapshot: snaps[0],
  };
  try {
    deps.savePaused([...previous, entry]);
  } catch (e) {
    return { ok: false, code: 'SAVE_FAILED', detail: errText(e) };
  }

  // The saved copy is only ever rolled back when the effect is CERTAINLY still on the clip (same clip, same
  // component count). Any other outcome (host threw after removing, another clip got selected, the state could
  // not be read) keeps the copy, because deleting it could lose an effect that really left the clip.
  const stillThere = async (): Promise<boolean | 'unknown'> => {
    try {
      const now = await deps.getState();
      if (now.clipNodeId !== clipNodeId) return 'unknown';
      if (now.components.length === before.components.length) return true;
      if (now.components.length === before.components.length - 1) return false;
      return 'unknown';
    } catch {
      return 'unknown';
    }
  };
  const rollbackSavedCopy = () => {
    try {
      deps.savePaused(previous);
    } catch {
      // the entry stays on disk; it is harmless because the effect is still on the clip
    }
  };

  // 4. Remove; roll the saved copy back if the host refuses and the effect is certainly still there.
  try {
    await deps.removeComponent(clipNodeId, componentIndex);
  } catch (e) {
    const present = await stillThere();
    if (present === true) {
      rollbackSavedCopy();
      return { ok: false, code: 'REMOVE_FAILED', detail: errText(e) };
    }
    if (present === false) return { ok: true, entry }; // the host removed it and only then reported an error
    return { ok: false, code: 'REMOVE_UNCERTAIN' };
  }

  // 5. Confirm the effect is really gone; otherwise it would exist twice after a resume.
  const present = await stillThere();
  if (present === true) {
    rollbackSavedCopy();
    return { ok: false, code: 'REMOVE_UNCONFIRMED' };
  }
  if (present === 'unknown') return { ok: false, code: 'REMOVE_UNCERTAIN' };
  return { ok: true, entry };
}

export type ResumeFailure =
  | { ok: false; code: 'WRONG_CLIP' }
  | { ok: false; code: 'APPLY_FAILED'; detail: string }
  | { ok: false; code: 'APPLY_UNCONFIRMED' };

export type ResumeResult =
  | { ok: true; reordered: boolean; reorderError?: string; cleanupError?: string }
  | ResumeFailure;

export async function resumeEffect(deps: EffectPauseDeps, entry: PausedEffect): Promise<ResumeResult> {
  // 1. Only ever restore onto the clip it came from.
  const before = await deps.getState();
  if (before.clipNodeId !== entry.clipNodeId) return { ok: false, code: 'WRONG_CLIP' };

  // 2. Re-apply (the host refuses unless that exact clip is selected).
  let applied: { appliedComponents: number; skippedComponents: string[]; createdDomIndices?: number[] };
  try {
    applied = await deps.applySnapshot(entry.clipNodeId, [entry.snapshot]);
  } catch (e) {
    return { ok: false, code: 'APPLY_FAILED', detail: errText(e) };
  }
  if (applied.appliedComponents < 1) {
    return { ok: false, code: 'APPLY_FAILED', detail: applied.skippedComponents.join(', ') };
  }

  // 3. Confirm exactly one new effect appeared. The saved copy is kept unless this is certain. The new effect
  //    is found by comparing DOM indices before/after (existing effects keep theirs), not by list position,
  //    because the host may list the newest effect at either end.
  const after = await deps.getState();
  const created = findCreatedComponent(
    before.components,
    after.components,
    entry.matchName,
    applied.createdDomIndices,
  );
  if (after.clipNodeId !== entry.clipNodeId || !created) {
    return { ok: false, code: 'APPLY_UNCONFIRMED' };
  }

  // 4. Put it back where it was. A failure here is only cosmetic: the effect is restored.
  let reordered = false;
  let reorderError: string | undefined;
  const currentOrder = after.components.filter((c) => !c.isIntrinsic).map((c) => c.componentIndex);
  const displayPosition =
    typeof entry.position === 'number'
      ? computeDisplayRestorePosition(
          before.components.filter((c) => !c.isIntrinsic).length,
          ghostSlots(deps.loadPaused(), entry.clipNodeId),
          entry.id,
        )
      : null;
  const order =
    displayPosition === null
      ? currentOrder
      : computeRestoreOrder(after.components, created.componentIndex, displayPosition);
  const needsReorder = order.length > 1 && order.some((v, i) => v !== currentOrder[i]);
  if (needsReorder) {
    try {
      await deps.reorder(entry.clipNodeId, order);
      reordered = true;
    } catch (e) {
      reorderError = errText(e);
    }
  }

  // 5. Only now forget the saved copy. A disk failure is reported, never hidden.
  let cleanupError: string | undefined;
  try {
    deps.forgetPaused(entry.id);
  } catch (e) {
    cleanupError = errText(e);
  }
  return { ok: true, reordered, reorderError, cleanupError };
}
