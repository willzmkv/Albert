import type { TrayInsertOptions } from './types';

/** Closed-open time span `[start, end)` in seconds along a timeline track. */
export interface TrayTrackInterval {
  start: number;
  end: number;
}

/** Clip placement parameters required to resolve timeline track collisions. */
export interface TrayLayoutClipInput {
  id: string;
  isAudio: boolean;
  linkGroupId?: string;
  startOffsetSec: number;
  durationSec: number;
  videoTrackOffset: number;
  audioTrackOffset: number;
}

/** Inputs to `planTrayTrackPlacement`. */
export interface PlanTrayTrackPlacementInput {
  clips: TrayLayoutClipInput[];
  anchorTimeSec: number;
  baseVideoTrack: number;
  baseAudioTrack: number;
  collisionMode: 'stack-up' | 'overwrite';
  existingVideoTracks: TrayTrackInterval[][];
  existingAudioTracks: TrayTrackInterval[][];
}

/** Resolved shifts, per-clip track indices, and extra tracks needed per media type. */
export interface PlanTrayTrackPlacementResult {
  videoShift: number;
  audioShift: number;
  resolvedVideoTracks: Record<string, number>;
  resolvedAudioTracks: Record<string, number>;
  neededExtraVideoTracks: number;
  neededExtraAudioTracks: number;
}

const TRACK_OVERLAP_EPS = 1e-6;
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function toNonNegInt(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

function isSafeKey(key: string): boolean {
  return typeof key === 'string' && key.length > 0 && !UNSAFE_KEYS.has(key);
}

function intervalsOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  if (
    !Number.isFinite(aStart) ||
    !Number.isFinite(aEnd) ||
    !Number.isFinite(bStart) ||
    !Number.isFinite(bEnd)
  ) {
    return false;
  }
  if (aEnd <= aStart + TRACK_OVERLAP_EPS || bEnd <= bStart + TRACK_OVERLAP_EPS) {
    return false;
  }
  return aStart + TRACK_OVERLAP_EPS < bEnd && bStart + TRACK_OVERLAP_EPS < aEnd;
}

interface MediaPlacementPlan {
  shift: number;
  resolvedTracks: Record<string, number>;
  neededExtraTracks: number;
}

function planSingleMediaPlacement(
  clips: TrayLayoutClipInput[],
  anchorTimeSec: number,
  baseTrack: number,
  collisionMode: 'stack-up' | 'overwrite',
  existingTracks: TrayTrackInterval[][],
  getOffset: (clip: TrayLayoutClipInput) => number,
): MediaPlacementPlan {
  const resolvedTracks: Record<string, number> = {};
  if (clips.length === 0) {
    return { shift: 0, resolvedTracks, neededExtraTracks: 0 };
  }

  const safeAnchor = Number.isFinite(anchorTimeSec) ? Math.max(0, anchorTimeSec) : 0;
  const safeBase = toNonNegInt(baseTrack);
  const safeExisting = Array.isArray(existingTracks) ? existingTracks : [];

  const hasCollisionAtShift = (shift: number): boolean => {
    for (const clip of clips) {
      const trackIdx = safeBase + toNonNegInt(getOffset(clip)) + shift;
      const busyList = safeExisting[trackIdx];
      if (!Array.isArray(busyList) || busyList.length === 0) continue;

      const startOffset = Number.isFinite(clip.startOffsetSec) ? Math.max(0, clip.startOffsetSec) : 0;
      const duration = Number.isFinite(clip.durationSec) ? Math.max(0, clip.durationSec) : 0;
      const clipStart = safeAnchor + startOffset;
      const clipEnd = clipStart + duration;

      for (const busy of busyList) {
        if (busy && intervalsOverlap(clipStart, clipEnd, busy.start, busy.end)) {
          return true;
        }
      }
    }
    return false;
  };

  let shift = 0;
  if (collisionMode === 'stack-up') {
    const maxShift = safeExisting.length;
    while (shift < maxShift && hasCollisionAtShift(shift)) {
      shift += 1;
    }
  }

  let maxResolvedTrack = 0;
  for (const clip of clips) {
    const trackIdx = safeBase + toNonNegInt(getOffset(clip)) + shift;
    if (isSafeKey(clip.id)) {
      resolvedTracks[clip.id] = trackIdx;
    }
    if (trackIdx > maxResolvedTrack) {
      maxResolvedTrack = trackIdx;
    }
  }

  const neededExtraTracks = Math.max(0, maxResolvedTrack + 1 - safeExisting.length);
  return { shift, resolvedTracks, neededExtraTracks };
}

/**
 * Computes non-overlapping video and audio track placements for a Tray insertion,
 * shifting video and audio track offsets independently upward in `stack-up` mode.
 */
export function planTrayTrackPlacement(
  input: PlanTrayTrackPlacementInput,
): PlanTrayTrackPlacementResult {
  const clips = Array.isArray(input.clips) ? input.clips : [];
  const videoClips = clips.filter((c) => !c.isAudio);
  const audioClips = clips.filter((c) => c.isAudio);

  const videoPlan = planSingleMediaPlacement(
    videoClips,
    input.anchorTimeSec,
    input.baseVideoTrack,
    input.collisionMode,
    input.existingVideoTracks,
    (c) => c.videoTrackOffset,
  );

  const audioPlan = planSingleMediaPlacement(
    audioClips,
    input.anchorTimeSec,
    input.baseAudioTrack,
    input.collisionMode,
    input.existingAudioTracks,
    (c) => c.audioTrackOffset,
  );

  return {
    videoShift: videoPlan.shift,
    audioShift: audioPlan.shift,
    resolvedVideoTracks: videoPlan.resolvedTracks,
    resolvedAudioTracks: audioPlan.resolvedTracks,
    neededExtraVideoTracks: videoPlan.neededExtraTracks,
    neededExtraAudioTracks: audioPlan.neededExtraTracks,
  };
}

/**
 * Computes the insertion anchor timestamp in seconds (clamped `>= 0`) based on `alignAt`.
 */
export function computeTrayAnchorTimeSec(
  alignAt: TrayInsertOptions['alignAt'],
  ctx: {
    playheadSec: number;
    selectionStartSec?: number;
    selectionEndSec?: number;
    savedStartSec?: number;
    nearestCutSec?: number;
    transitionCutOffsetSec?: number;
  },
): number {
  const playhead = Number.isFinite(ctx.playheadSec) ? ctx.playheadSec : 0;
  const hasStart = typeof ctx.selectionStartSec === 'number' && Number.isFinite(ctx.selectionStartSec);
  const hasEnd = typeof ctx.selectionEndSec === 'number' && Number.isFinite(ctx.selectionEndSec);
  const hasSaved = typeof ctx.savedStartSec === 'number' && Number.isFinite(ctx.savedStartSec);

  let raw = playhead;
  switch (alignAt) {
    case 'selection-start':
      raw = hasStart ? ctx.selectionStartSec! : playhead;
      break;
    case 'selection-center':
      if (hasStart && hasEnd) {
        raw = (ctx.selectionStartSec! + ctx.selectionEndSec!) / 2;
      } else if (hasStart) {
        raw = ctx.selectionStartSec!;
      } else {
        raw = playhead;
      }
      break;
    case 'saved-time':
      raw = hasSaved ? ctx.savedStartSec! : playhead;
      break;
    case 'transition-cut': {
      const hasCut = typeof ctx.nearestCutSec === 'number' && Number.isFinite(ctx.nearestCutSec);
      const cutOffset =
        typeof ctx.transitionCutOffsetSec === 'number' && Number.isFinite(ctx.transitionCutOffsetSec)
          ? Math.max(0, ctx.transitionCutOffsetSec)
          : 0;
      raw = (hasCut ? ctx.nearestCutSec! : playhead) - cutOffset;
      break;
    }
    case 'playhead':
    default:
      raw = playhead;
      break;
  }

  return Math.max(0, Number.isFinite(raw) ? raw : 0);
}

/**
 * Deduplicates tray clips by `id` and `(linkGroupId, isAudio)` while preserving
 * linked A/V pairs (one video and one audio clip sharing the same `linkGroupId`).
 */
export function deduplicateLinkedTrayClips<
  T extends { id: string; isAudio: boolean; linkGroupId?: string },
>(clips: T[]): T[] {
  const seenIds = new Set<string>();
  const seenVideoLinks = new Set<string>();
  const seenAudioLinks = new Set<string>();
  const out: T[] = [];

  for (const clip of clips) {
    if (!clip || typeof clip.id !== 'string' || !clip.id) continue;
    if (seenIds.has(clip.id)) continue;

    const linkId = typeof clip.linkGroupId === 'string' ? clip.linkGroupId.trim() : '';
    if (linkId) {
      const linkSet = clip.isAudio ? seenAudioLinks : seenVideoLinks;
      if (linkSet.has(linkId)) continue;
      linkSet.add(linkId);
    }

    seenIds.add(clip.id);
    out.push(clip);
  }

  return out;
}
