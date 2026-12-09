import { describe, expect, it } from 'vitest';
import {
  buildTrayComponentsHaveKeyframes,
  enrichAnimatedPropertiesWithUxpKeyframes,
  enrichClipEffectsStateWithUxpKeyframes,
  enrichPresetComponentsWithUxpKeyframes,
  enrichTrayItemWithUxpKeyframes,
  findMatchingUxpClipForEntry,
  lookupCachedKeyframeInterp,
  mergeUxpClipIntoComponents,
  type UxpInspectedClipMeta,
  type UxpInspectedComponentMeta,
} from '../src/shared/keyframeEnrichment';

const motion = (over: Partial<UxpInspectedComponentMeta> = {}): UxpInspectedComponentMeta => ({
  chainIndex: 1,
  displayName: 'Motion',
  matchName: 'AE.ADBE Motion',
  occurrence: 0,
  params: [
    {
      paramIndex: 1,
      displayName: 'Scale',
      keyframes: [
        { ticks: '100', interp: 5, inVelocity: 1.5, outInfluence: 33, temporalFlags: 2 },
        { ticks: '5000', interp: 4, outVelocity: Number.NaN },
      ],
    },
  ],
  ...over,
});

const uxpClip = (over: Partial<UxpInspectedClipMeta> = {}): UxpInspectedClipMeta => ({
  trackType: 'video',
  trackIndex: 0,
  startTicks: '1000',
  clipName: 'Clip A',
  components: [motion()],
  ...over,
});

const scaleComp = (keyframes: Array<Record<string, unknown>>, over: Record<string, unknown> = {}) => ({
  displayName: 'Motion',
  matchName: 'AE.ADBE Motion',
  params: [{ paramIndex: 1, displayName: 'Scale', keyframes: keyframes as never[] }],
  ...over,
});

describe('mergeUxpClipIntoComponents', () => {
  it('copies interpolation and finite numeric metadata to the keyframe with the exact ticks', () => {
    const kf = { ticks: '100', interp: 0 } as Record<string, unknown>;
    expect(mergeUxpClipIntoComponents([scaleComp([kf])], uxpClip())).toBe(1);
    expect(kf).toMatchObject({ interp: 5, inVelocity: 1.5, outInfluence: 33, temporalFlags: 2 });
  });

  it('matches ticks within the tolerance but not beyond it, and ignores non-finite metadata', () => {
    const near = { ticks: '5800', interp: 0 } as Record<string, unknown>; // 800 from 5000
    const far = { ticks: '9000', interp: 0 } as Record<string, unknown>; // 4000 from 5000
    expect(mergeUxpClipIntoComponents([scaleComp([near, far])], uxpClip())).toBe(1);
    expect(near.interp).toBe(4);
    expect('outVelocity' in near).toBe(false); // NaN is never copied
    expect(far.interp).toBe(0);
  });

  it('prefers the exact tick match over a closer-looking tolerance match', () => {
    const clip = uxpClip({
      components: [
        motion({
          params: [{ paramIndex: 1, displayName: 'Scale', keyframes: [{ ticks: '999', interp: 1 }, { ticks: '1000', interp: 2 }] }],
        }),
      ],
    });
    const kf = { ticks: '1000', interp: 0 } as Record<string, unknown>;
    mergeUxpClipIntoComponents([scaleComp([kf])], clip);
    expect(kf.interp).toBe(2);
  });

  it('pairs repeated effects by occurrence order, not by first match', () => {
    const clip = uxpClip({
      components: [
        motion({ occurrence: 0, params: [{ paramIndex: 1, displayName: 'Scale', keyframes: [{ ticks: '10', interp: 1 }] }] }),
        motion({ occurrence: 1, params: [{ paramIndex: 1, displayName: 'Scale', keyframes: [{ ticks: '10', interp: 2 }] }] }),
      ],
    });
    const first = { ticks: '10', interp: 0 } as Record<string, unknown>;
    const second = { ticks: '10', interp: 0 } as Record<string, unknown>;
    expect(mergeUxpClipIntoComponents([scaleComp([first]), scaleComp([second])], clip)).toBe(2);
    expect([first.interp, second.interp]).toEqual([1, 2]);
  });

  it('falls back to display name when there is no match name, and reads `properties` too', () => {
    const kf = { ticks: '100', interp: 0 } as Record<string, unknown>;
    const comp = { effectName: 'motion', properties: [{ paramIndex: 1, displayName: 'Scale', keyframes: [kf] }] };
    expect(mergeUxpClipIntoComponents([comp as never], uxpClip())).toBe(1);
    expect(kf.interp).toBe(5);
  });

  it('pairs parameters by name before index, with the Scale aliases of localized hosts', () => {
    const kf = { ticks: '100', interp: 0 } as Record<string, unknown>;
    const comp = scaleComp([kf], { params: [{ paramIndex: 9, displayName: 'Escala', keyframes: [kf] }] });
    expect(mergeUxpClipIntoComponents([comp], uxpClip())).toBe(1);

    // same name on several params: the one with the nearest index wins
    const clip = uxpClip({
      components: [
        motion({
          params: [
            { paramIndex: 1, displayName: 'Opacity', keyframes: [{ ticks: '100', interp: 1 }] },
            { paramIndex: 7, displayName: 'Opacity', keyframes: [{ ticks: '100', interp: 7 }] },
          ],
        }),
      ],
    });
    const k2 = { ticks: '100', interp: 0 } as Record<string, unknown>;
    mergeUxpClipIntoComponents(
      [{ ...scaleComp([k2]), params: [{ paramIndex: 6, displayName: 'Opacity', keyframes: [k2 as never] }] }],
      clip,
    );
    expect(k2.interp).toBe(7);
  });

  it('returns 0 without a clip or components, and skips params without keyframes', () => {
    expect(mergeUxpClipIntoComponents([], null)).toBe(0);
    expect(mergeUxpClipIntoComponents([{ displayName: 'x' }], uxpClip({ components: [] }))).toBe(0);
    expect(mergeUxpClipIntoComponents([scaleComp([])], uxpClip())).toBe(0);
    expect(mergeUxpClipIntoComponents([{ displayName: 'Unknown fx' }], uxpClip())).toBe(0);
  });
});

describe('findMatchingUxpClipForEntry', () => {
  const clips = [
    uxpClip({ trackIndex: 0, startTicks: '1000', clipName: 'A' }),
    uxpClip({ trackIndex: 1, startTicks: '1000', clipName: 'B' }),
    uxpClip({ trackType: 'audio', trackIndex: 0, startTicks: '1000', clipName: 'A' }),
  ];

  it('filters by track type and by absolute or relative track index', () => {
    expect(findMatchingUxpClipForEntry(clips, { trackType: 'video', absTrackIndex: 1 })?.clipName).toBe('B');
    expect(findMatchingUxpClipForEntry(clips, { trackType: 'video', baseTrackIndex: 0, relTrackOffset: 1 })?.clipName).toBe('B');
    expect(findMatchingUxpClipForEntry(clips, { trackType: 'audio', absTrackIndex: 0 })?.trackType).toBe('audio');
    expect(findMatchingUxpClipForEntry(clips, { trackType: 'video', absTrackIndex: 5 })).toBeNull();
  });

  it('rejects starts more than 5000 ticks away and prefers the matching name', () => {
    expect(findMatchingUxpClipForEntry(clips, { trackType: 'video', startTicks: '90000' })).toBeNull();
    expect(findMatchingUxpClipForEntry(clips, { trackType: 'video', startTicks: '1200', clipName: ' b ' })?.clipName).toBe('B');
  });

  it('takes the only candidate when nothing identifies the track', () => {
    expect(findMatchingUxpClipForEntry([uxpClip()], { trackType: 'video' })?.clipName).toBe('Clip A');
    expect(findMatchingUxpClipForEntry([], { trackType: 'video' })).toBeNull();
  });
});

describe('enrichment entry points', () => {
  it('enriches a tray using its saved start and per-clip offsets', () => {
    const kf = { ticks: '100', interp: 0 } as Record<string, unknown>;
    const tray = {
      savedStartTicks: '1000',
      clips: [
        { clipName: 'Clip A', isAudio: false, videoTrackOffset: 0, startOffsetTicks: '0', effects: [scaleComp([kf])] },
        { clipName: 'Plain', isAudio: false, videoTrackOffset: 0, startOffsetTicks: '0' },
      ],
    };
    expect(enrichTrayItemWithUxpKeyframes(tray as never, [uxpClip({ trackIndex: 3 })])).toBe(1);
    expect(kf.interp).toBe(5);
    expect(enrichTrayItemWithUxpKeyframes(tray as never, [])).toBe(0);
  });

  it('enriches preset components from the first video clip', () => {
    const kf = { ticks: '100', interp: 0 } as Record<string, unknown>;
    const audio = uxpClip({ trackType: 'audio', components: [] });
    expect(enrichPresetComponentsWithUxpKeyframes([scaleComp([kf])] as never, [audio, uxpClip()])).toBe(1);
  });

  it('enriches the selected clip effects state, preferring the clip with the same name', () => {
    const kf = { ticks: '100', interp: 0 } as Record<string, unknown>;
    const state = { clipNodeId: 'n1', mediaType: 'video', clipName: 'Clip A', components: [scaleComp([kf])] };
    const other = uxpClip({ clipName: 'Other', startTicks: '1000', components: [] });
    expect(enrichClipEffectsStateWithUxpKeyframes(state as never, [other, uxpClip()])).toBe(1);
    expect(enrichClipEffectsStateWithUxpKeyframes({ ...state, clipNodeId: null } as never, [uxpClip()])).toBe(0);
  });

  it('writes the enriched interpolation back to the animated property keys', () => {
    const key = { ticks: '100', seconds: 0, value: 1, interp: 0 };
    const state = {
      clipNodeId: 'n1',
      properties: [{ componentIndex: 2, componentName: 'Motion', paramIndex: 1, displayName: 'Scale', keys: [key] }],
    };
    expect(enrichAnimatedPropertiesWithUxpKeyframes(state as never, [uxpClip()])).toBe(1);
    expect(key.interp).toBe(5);
    expect(enrichAnimatedPropertiesWithUxpKeyframes({ ...state, properties: [] } as never, [uxpClip()])).toBe(0);
  });
});

describe('small helpers', () => {
  it('detects keyframes in params or properties', () => {
    expect(buildTrayComponentsHaveKeyframes(undefined)).toBe(false);
    expect(buildTrayComponentsHaveKeyframes([{ params: [{ keyframes: [] }] }])).toBe(false);
    expect(buildTrayComponentsHaveKeyframes([{ params: [{ keyframes: [1] }] }])).toBe(true);
    expect(buildTrayComponentsHaveKeyframes([{ properties: [{ keyframes: [1] }] }])).toBe(true);
  });

  it('looks up a cached interpolation by exact then near ticks', () => {
    const state = {
      components: [{ componentIndex: 2, properties: [{ paramIndex: 3, keyframes: [{ ticks: '1000', interp: 4 }, { ticks: 'x', interp: 9 }] }] }],
    };
    expect(lookupCachedKeyframeInterp(state as never, 2, 3, '1000')).toBe(4);
    expect(lookupCachedKeyframeInterp(state as never, 2, 3, '2500')).toBe(4);
    expect(lookupCachedKeyframeInterp(state as never, 2, 3, '9999')).toBeUndefined();
    expect(lookupCachedKeyframeInterp(state as never, 1, 3, '1000')).toBeUndefined();
    expect(lookupCachedKeyframeInterp(null, 2, 3, '1000')).toBeUndefined();
  });
});
