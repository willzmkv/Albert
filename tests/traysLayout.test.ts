import { describe, expect, it } from 'vitest';
import {
  computeTrayAnchorTimeSec,
  deduplicateLinkedTrayClips,
  planTrayTrackPlacement,
  type TrayLayoutClipInput,
} from '../src/shared/traysLayout';

function makeClip(overrides: Partial<TrayLayoutClipInput> & { id: string }): TrayLayoutClipInput {
  return {
    isAudio: false,
    startOffsetSec: 0,
    durationSec: 2,
    videoTrackOffset: 0,
    audioTrackOffset: 0,
    ...overrides,
  };
}

describe('traysLayout', () => {
  describe('planTrayTrackPlacement', () => {
    it('places clips at shift 0 when base tracks are free in stack-up mode', () => {
      const result = planTrayTrackPlacement({
        clips: [
          makeClip({ id: 'v1', isAudio: false, startOffsetSec: 0, durationSec: 2, videoTrackOffset: 0 }),
          makeClip({ id: 'v2', isAudio: false, startOffsetSec: 0.5, durationSec: 1.5, videoTrackOffset: 1 }),
          makeClip({ id: 'a1', isAudio: true, startOffsetSec: 0, durationSec: 2, audioTrackOffset: 0 }),
        ],
        anchorTimeSec: 10,
        baseVideoTrack: 1,
        baseAudioTrack: 0,
        collisionMode: 'stack-up',
        existingVideoTracks: [
          [{ start: 0, end: 5 }],
          [{ start: 0, end: 10 }, { start: 12, end: 15 }],
          [{ start: 13, end: 18 }],
        ],
        existingAudioTracks: [
          [{ start: 0, end: 10 }, { start: 12, end: 20 }],
        ],
      });

      expect(result).toEqual({
        videoShift: 0,
        audioShift: 0,
        resolvedVideoTracks: { v1: 1, v2: 2 },
        resolvedAudioTracks: { a1: 0 },
        neededExtraVideoTracks: 0,
        neededExtraAudioTracks: 0,
      });
    });

    it('stacks video and audio tracks independently while preserving relative track offsets', () => {
      const result = planTrayTrackPlacement({
        clips: [
          makeClip({ id: 'v1', isAudio: false, startOffsetSec: 0, durationSec: 3, videoTrackOffset: 0 }),
          makeClip({ id: 'v2', isAudio: false, startOffsetSec: 1, durationSec: 2, videoTrackOffset: 1 }),
          makeClip({ id: 'a1', isAudio: true, startOffsetSec: 0, durationSec: 3, audioTrackOffset: 0 }),
          makeClip({ id: 'a2', isAudio: true, startOffsetSec: 0, durationSec: 1, audioTrackOffset: 2 }),
        ],
        anchorTimeSec: 5,
        baseVideoTrack: 0,
        baseAudioTrack: 0,
        collisionMode: 'stack-up',
        existingVideoTracks: [
          [{ start: 5, end: 7 }], // blocks shift=0 via v1
          [{ start: 4, end: 6 }], // blocks shift=1 via v1
          [{ start: 10, end: 12 }], // free for v1 [5,8], shift=2 puts v2 on V3
          [{ start: 20, end: 25 }], // free for v2 [6,8]
        ],
        existingAudioTracks: [
          [{ start: 5, end: 9 }], // blocks shift=0 via a1
          [{ start: 0, end: 4 }], // free for a1 [5,8], shift=1 puts a2 on A3 (> existing 2 tracks)
        ],
      });

      expect(result).toEqual({
        videoShift: 2,
        audioShift: 1,
        resolvedVideoTracks: { v1: 2, v2: 3 },
        resolvedAudioTracks: { a1: 1, a2: 3 },
        neededExtraVideoTracks: 0,
        neededExtraAudioTracks: 2,
      });
    });

    it('reports neededExtraVideoTracks and neededExtraAudioTracks when shifted above existing tracks', () => {
      const result = planTrayTrackPlacement({
        clips: [
          makeClip({ id: 'v1', isAudio: false, startOffsetSec: 0, durationSec: 4, videoTrackOffset: 0 }),
          makeClip({ id: 'v2', isAudio: false, startOffsetSec: 0, durationSec: 4, videoTrackOffset: 1 }),
        ],
        anchorTimeSec: 0,
        baseVideoTrack: 0,
        baseAudioTrack: 0,
        collisionMode: 'stack-up',
        existingVideoTracks: [
          [{ start: 1, end: 2 }],
          [{ start: 2, end: 3 }],
        ],
        existingAudioTracks: [],
      });

      expect(result).toEqual({
        videoShift: 2,
        audioShift: 0,
        resolvedVideoTracks: { v1: 2, v2: 3 },
        resolvedAudioTracks: {},
        neededExtraVideoTracks: 2,
        neededExtraAudioTracks: 0,
      });
    });

    it('returns shift 0 in overwrite mode even with collisions and still calculates extra tracks needed', () => {
      const result = planTrayTrackPlacement({
        clips: [
          makeClip({ id: 'v1', isAudio: false, startOffsetSec: 0, durationSec: 4, videoTrackOffset: 2 }),
          makeClip({ id: 'a1', isAudio: true, startOffsetSec: 0, durationSec: 4, audioTrackOffset: 1 }),
        ],
        anchorTimeSec: 0,
        baseVideoTrack: 1,
        baseAudioTrack: 0,
        collisionMode: 'overwrite',
        existingVideoTracks: [
          [{ start: 0, end: 10 }],
          [{ start: 0, end: 10 }],
        ],
        existingAudioTracks: [
          [{ start: 0, end: 10 }],
        ],
      });

      expect(result).toEqual({
        videoShift: 0,
        audioShift: 0,
        resolvedVideoTracks: { v1: 3 },
        resolvedAudioTracks: { a1: 1 },
        neededExtraVideoTracks: 2,
        neededExtraAudioTracks: 1,
      });
    });

    it('handles empty clips, zero-duration clips, negative inputs, and epsilon cut boundaries safely', () => {
      const emptyResult = planTrayTrackPlacement({
        clips: [],
        anchorTimeSec: 4,
        baseVideoTrack: 0,
        baseAudioTrack: 0,
        collisionMode: 'stack-up',
        existingVideoTracks: [[{ start: 0, end: 10 }]],
        existingAudioTracks: [[{ start: 0, end: 10 }]],
      });
      expect(emptyResult).toEqual({
        videoShift: 0,
        audioShift: 0,
        resolvedVideoTracks: {},
        resolvedAudioTracks: {},
        neededExtraVideoTracks: 0,
        neededExtraAudioTracks: 0,
      });

      // Zero-duration clips should not loop forever or cause false shifts
      const zeroResult = planTrayTrackPlacement({
        clips: [
          makeClip({ id: 'z1', isAudio: false, startOffsetSec: 2, durationSec: 0, videoTrackOffset: 0 }),
          makeClip({ id: 'z2', isAudio: true, startOffsetSec: 2, durationSec: -3, audioTrackOffset: -2 }),
        ],
        anchorTimeSec: 0,
        baseVideoTrack: -1,
        baseAudioTrack: -2,
        collisionMode: 'stack-up',
        existingVideoTracks: [[{ start: 0, end: 10 }]],
        existingAudioTracks: [[{ start: 0, end: 10 }]],
      });
      expect(zeroResult).toEqual({
        videoShift: 0,
        audioShift: 0,
        resolvedVideoTracks: { z1: 0 },
        resolvedAudioTracks: { z2: 0 },
        neededExtraVideoTracks: 0,
        neededExtraAudioTracks: 0,
      });

      // Floating point jitter at boundary (e.g. 5.0000001 vs 5.0) should not collide
      const epsResult = planTrayTrackPlacement({
        clips: [
          makeClip({ id: 'b1', isAudio: false, startOffsetSec: 0, durationSec: 2, videoTrackOffset: 0 }),
        ],
        anchorTimeSec: 5,
        baseVideoTrack: 0,
        baseAudioTrack: 0,
        collisionMode: 'stack-up',
        existingVideoTracks: [[{ start: 0, end: 5.0000001 }, { start: 6.9999999, end: 9 }]],
        existingAudioTracks: [],
      });
      expect(epsResult.videoShift).toBe(0);
      expect(epsResult.resolvedVideoTracks).toEqual({ b1: 0 });
    });
  });

  describe('computeTrayAnchorTimeSec', () => {
    it('resolves playhead, selection-start, selection-center, and saved-time with fallbacks and clamping', () => {
      const ctx = {
        playheadSec: 12,
        selectionStartSec: 4,
        selectionEndSec: 10,
        savedStartSec: 25,
      };
      expect(computeTrayAnchorTimeSec('playhead', ctx)).toBe(12);
      expect(computeTrayAnchorTimeSec('selection-start', ctx)).toBe(4);
      expect(computeTrayAnchorTimeSec('selection-center', ctx)).toBe(7);
      expect(computeTrayAnchorTimeSec('saved-time', ctx)).toBe(25);

      // Fallbacks when optional timestamps are absent
      expect(computeTrayAnchorTimeSec('selection-start', { playheadSec: 8 })).toBe(8);
      expect(
        computeTrayAnchorTimeSec('selection-center', { playheadSec: 8, selectionStartSec: 3 }),
      ).toBe(3);
      expect(computeTrayAnchorTimeSec('selection-center', { playheadSec: 8 })).toBe(8);
      expect(computeTrayAnchorTimeSec('saved-time', { playheadSec: 8 })).toBe(8);

      // Clamped >= 0
      expect(computeTrayAnchorTimeSec('playhead', { playheadSec: -5 })).toBe(0);
      expect(
        computeTrayAnchorTimeSec('selection-start', { playheadSec: 2, selectionStartSec: -10 }),
      ).toBe(0);
    });
  });

  describe('deduplicateLinkedTrayClips', () => {
    it('preserves linked video+audio pair while removing duplicate same-kind linkGroupId or duplicate id', () => {
      const input = [
        { id: 'v-1', isAudio: false, linkGroupId: 'grp-a' },
        { id: 'a-1', isAudio: true, linkGroupId: 'grp-a' }, // linked A/V pair -> keep!
        { id: 'v-dup-link', isAudio: false, linkGroupId: 'grp-a' }, // dup video in grp-a -> drop
        { id: 'a-dup-link', isAudio: true, linkGroupId: 'grp-a' }, // dup audio in grp-a -> drop
        { id: 'v-1', isAudio: false, linkGroupId: 'grp-b' }, // dup id -> drop & must NOT poison grp-b
        { id: 'v-2', isAudio: false, linkGroupId: 'grp-b' }, // valid because v-1 was dropped before adding grp-b
        { id: 'u-1', isAudio: false }, // unlinked -> keep
        { id: 'u-2', isAudio: false }, // unlinked distinct id -> keep
        { id: 'u-1', isAudio: true }, // dup id -> drop
      ];

      expect(deduplicateLinkedTrayClips(input)).toEqual([
        { id: 'v-1', isAudio: false, linkGroupId: 'grp-a' },
        { id: 'a-1', isAudio: true, linkGroupId: 'grp-a' },
        { id: 'v-2', isAudio: false, linkGroupId: 'grp-b' },
        { id: 'u-1', isAudio: false },
        { id: 'u-2', isAudio: false },
      ]);
    });
  });
});
