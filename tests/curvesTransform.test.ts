import { describe, expect, it } from 'vitest';
import { bakeCurveSegment, CURVE_PRESETS, TICKS_PER_SECOND } from '../src/shared/curvesMath';
import {
  findDenseCurveSpanToUnbake,
  getTransformControlSpec,
  makeCurveSegmentKey,
  normalizedPointToPixels,
  pixelsToNormalizedPoint,
  reconcileParamKeyframesWithCurveMeta,
  reconcileWithExternalDenseCollapse,
  TRANSFORM_MOTION_CONTROLS,
  valuesMatch,
} from '../src/shared/curvesTransform';
import type { ClipEffectKeyframeSpec, CurveSegmentMetaRecord } from '../src/shared/types';

describe('curvesTransform', () => {
  const TICKS_PER_FRAME_30 = Math.round(254016000000 / 30);

  it('maps the 4 motion controls strictly to AE.ADBE Geometry2 parameter indices', () => {
    expect(TRANSFORM_MOTION_CONTROLS.map((c) => c.id)).toEqual([
      'position',
      'scale',
      'rotation',
      'opacity',
    ]);

    expect(getTransformControlSpec('position')).toMatchObject({
      id: 'position',
      paramIndex: 1,
      kind: 'point2d',
      defaultValue: [0.5, 0.5],
    });
    expect(getTransformControlSpec('scale')).toMatchObject({
      id: 'scale',
      paramIndex: 3,
      uniformScaleParamIndex: 2,
      scaleWidthParamIndex: 4,
      kind: 'number',
      defaultValue: 100,
    });
    expect(getTransformControlSpec('rotation')).toMatchObject({
      id: 'rotation',
      paramIndex: 7,
      kind: 'number',
      defaultValue: 0,
    });
    expect(getTransformControlSpec('opacity')).toMatchObject({
      id: 'opacity',
      paramIndex: 8,
      kind: 'number',
      defaultValue: 100,
    });
  });

  it('converts normalized Position coordinates to/from sequence pixels with dimension guards', () => {
    expect(normalizedPointToPixels([0.5, 0.5], 1920, 1080)).toEqual([960, 540]);
    expect(normalizedPointToPixels([0, 0], 1920, 1080)).toEqual([0, 0]);
    expect(normalizedPointToPixels([0.25, 0.75], 3840, 2160)).toEqual([960, 1620]);

    // Guards against invalid/non-positive dimensions and invalid coordinates
    expect(normalizedPointToPixels([0.5, 0.5], 0, -100)).toEqual([960, 540]);
    expect(normalizedPointToPixels([0.5, 0.5], Number.NaN, Number.POSITIVE_INFINITY)).toEqual([
      960, 540,
    ]);
    expect(normalizedPointToPixels([Number.NaN, 0.25], 1920, 1080)).toEqual([960, 270]);
    expect(normalizedPointToPixels([null, ''], 1920, 1080)).toEqual([960, 540]);
    expect(normalizedPointToPixels(['   ', undefined], 1920, 1080)).toEqual([960, 540]);
    expect(normalizedPointToPixels(['0.25', '0.75'], 1920, 1080)).toEqual([480, 810]);

    expect(pixelsToNormalizedPoint(960, 540, 1920, 1080)).toEqual([0.5, 0.5]);
    expect(pixelsToNormalizedPoint(0, 0, 1920, 1080)).toEqual([0, 0]);
    expect(pixelsToNormalizedPoint(960, 540, 0, -50)).toEqual([0.5, 0.5]);
    expect(pixelsToNormalizedPoint(Number.NaN, 540, 1920, 1080)).toEqual([0.5, 0.5]);

    const back = pixelsToNormalizedPoint(1234, 678, 1920, 1080);
    const roundTrip = normalizedPointToPixels(back, 1920, 1080);
    expect(roundTrip[0]).toBeCloseTo(1234, 6);
    expect(roundTrip[1]).toBeCloseTo(678, 6);
  });

  it('compares scalar and point2d values cleanly via valuesMatch', () => {
    expect(valuesMatch(100, 100.00001)).toBe(true);
    expect(valuesMatch(100, 100.5)).toBe(false);
    expect(valuesMatch([0.5, 0.5], [0.500001, 0.499999])).toBe(true);
    expect(valuesMatch([0.5, 0.5], [0.501, 0.5])).toBe(false);
    expect(valuesMatch([0.5, 0.5], 0.5)).toBe(false);
  });

  it('builds deterministic segment keys', () => {
    expect(makeCurveSegmentKey('0', '254016000000')).toBe('0:254016000000');
    expect(makeCurveSegmentKey(0, 254016000000)).toBe('0:254016000000');
  });

  it('collapses baked linear sample keys inside validated scalar segments and annotates appliedCurve', () => {
    const t0 = 0;
    const t1 = TICKS_PER_FRAME_30 * 30;
    const t2 = TICKS_PER_FRAME_30 * 60;
    const curve = CURVE_PRESETS.snappy.curve;
    const baked = bakeCurveSegment({
      startTicks: t0,
      endTicks: t1,
      startValue: 100,
      endValue: 150,
      curve,
      samples: 24,
      ticksPerFrame: TICKS_PER_FRAME_30,
    });

    const domKeys: ClipEffectKeyframeSpec[] = [
      { ticks: String(t0), offsetRatio: 0, relSeconds: 0, value: 100, interp: 0 },
      ...baked.map((s) => ({
        ticks: String(s.ticks),
        offsetRatio: s.ticks / t2,
        relSeconds: s.ticks / 254016000000,
        value: s.value,
        interp: 0,
      })),
      { ticks: String(t1), offsetRatio: 0.5, relSeconds: 1, value: 150, interp: 0 },
      { ticks: String(t2), offsetRatio: 1, relSeconds: 2, value: 120, interp: 5 },
    ];

    const segKey = makeCurveSegmentKey(t0, t1);
    const meta: CurveSegmentMetaRecord = {
      key: 'clip-1:1:3',
      clipNodeId: 'clip-1',
      componentIndex: 1,
      paramIndex: 3,
      anchors: [
        { ticks: String(t0), value: 100, interp: 0 },
        { ticks: String(t1), value: 150, interp: 0 },
        { ticks: String(t2), value: 120, interp: 5 },
      ],
      segments: {
        [segKey]: {
          startTicks: String(t0),
          endTicks: String(t1),
          curve,
          samples: 24,
          startValue: 100,
          endValue: 150,
        },
      },
      updatedAt: '2026-12-04T00:00:00.000Z',
    };

    const reconciled = reconcileParamKeyframesWithCurveMeta(domKeys, meta);
    expect(reconciled.anchors.map((a) => a.ticks)).toEqual([String(t0), String(t1), String(t2)]);
    expect(reconciled.segments).toHaveLength(2);
    expect(reconciled.segments[0]).toEqual({
      index: 0,
      startTicks: String(t0),
      endTicks: String(t1),
      startValue: 100,
      endValue: 150,
      appliedCurve: curve,
    });
    expect(reconciled.segments[1]).toEqual({
      index: 1,
      startTicks: String(t1),
      endTicks: String(t2),
      startValue: 150,
      endValue: 120,
    });
    expect(reconciled.segments[1].appliedCurve).toBeUndefined();
  });

  it('reconciles baked point2d Position segments within tolerance and falls back to raw keys on external edits', () => {
    const t0 = 0;
    const t1 = TICKS_PER_FRAME_30 * 24;
    const curve = CURVE_PRESETS.overshoot.curve;
    const baked = bakeCurveSegment({
      startTicks: t0,
      endTicks: t1,
      startValue: [0.2, 0.2],
      endValue: [0.8, 0.6],
      curve,
      samples: 16,
      ticksPerFrame: TICKS_PER_FRAME_30,
    });

    const segKey = makeCurveSegmentKey(t0, t1);
    const meta: CurveSegmentMetaRecord = {
      key: 'clip-1:1:1',
      clipNodeId: 'clip-1',
      componentIndex: 1,
      paramIndex: 1,
      anchors: [
        { ticks: String(t0), value: [0.2, 0.2], interp: 0 },
        { ticks: String(t1), value: [0.8, 0.6], interp: 0 },
      ],
      segments: {
        [segKey]: {
          startTicks: String(t0),
          endTicks: String(t1),
          curve,
          samples: 16,
          startValue: [0.2, 0.2],
          endValue: [0.8, 0.6],
        },
      },
      updatedAt: '2026-12-04T00:00:00.000Z',
    };

    const validDomKeys: ClipEffectKeyframeSpec[] = [
      { ticks: String(t0), offsetRatio: 0, relSeconds: 0, value: [0.200001, 0.199999], interp: 0 },
      ...baked.map((s) => ({
        ticks: String(s.ticks),
        offsetRatio: s.ticks / t1,
        relSeconds: s.ticks / 254016000000,
        value: s.value,
        interp: 0,
      })),
      { ticks: String(t1), offsetRatio: 1, relSeconds: t1 / 254016000000, value: [0.8, 0.6], interp: 0 },
    ];

    const ok = reconcileParamKeyframesWithCurveMeta(validDomKeys, meta);
    expect(ok.anchors).toHaveLength(2);
    expect(ok.segments[0].appliedCurve).toEqual(curve);

    // External Premiere edit on end anchor value -> graceful fallback to raw DOM keys
    const editedEndDomKeys = validDomKeys.slice();
    editedEndDomKeys[editedEndDomKeys.length - 1] = {
      ...editedEndDomKeys[editedEndDomKeys.length - 1],
      value: [0.85, 0.6],
    };
    const fallbackValue = reconcileParamKeyframesWithCurveMeta(editedEndDomKeys, meta);
    expect(fallbackValue.anchors).toHaveLength(validDomKeys.length);
    expect(fallbackValue.segments.every((s) => s.appliedCurve === undefined)).toBe(true);

    // The mode of a Position frame says nothing (see isMisreadFrame): with the same values it is still the curve
    const otherMidInterp = validDomKeys.slice();
    otherMidInterp[3] = { ...otherMidInterp[3], interp: 4 };
    expect(reconcileParamKeyframesWithCurveMeta(otherMidInterp, meta).anchors).toHaveLength(2);
  });

  it('returns raw DOM keys and unannotated segments when metaRecord is absent', () => {
    const domKeys = [
      { ticks: '100', value: 20, interp: 0 },
      { ticks: '0', value: 0, interp: 5 },
      { ticks: '200', value: 100, interp: 0 },
    ];
    const res = reconcileParamKeyframesWithCurveMeta(domKeys);
    expect(res.anchors.map((k) => k.ticks)).toEqual(['0', '100', '200']);
    expect(res.segments).toEqual([
      { index: 0, startTicks: '0', endTicks: '100', startValue: 0, endValue: 20 },
      { index: 1, startTicks: '100', endTicks: '200', startValue: 20, endValue: 100 },
    ]);
    expect(reconcileParamKeyframesWithCurveMeta([])).toEqual({ anchors: [], segments: [] });
    expect(
      reconcileParamKeyframesWithCurveMeta([{ ticks: '0', value: 100, interp: 0 }]),
    ).toEqual({
      anchors: [{ ticks: '0', value: 100, interp: 0 }],
      segments: [],
    });
  });

  it('handles multi-segment baked curves, external keys outside anchors, and shifted/deleted anchors', () => {
    const t0 = 0;
    const t1 = TICKS_PER_FRAME_30 * 15;
    const t2 = TICKS_PER_FRAME_30 * 30;
    const t3 = TICKS_PER_FRAME_30 * 45;
    const c1 = CURVE_PRESETS.easeOut.curve;
    const c2 = CURVE_PRESETS.overshoot.curve;

    const seg1Samples = bakeCurveSegment({
      startTicks: t0,
      endTicks: t1,
      startValue: 0,
      endValue: 45,
      curve: c1,
      samples: 12,
      ticksPerFrame: TICKS_PER_FRAME_30,
    });
    const seg2Samples = bakeCurveSegment({
      startTicks: t1,
      endTicks: t2,
      startValue: 45,
      endValue: 90,
      curve: c2,
      samples: 12,
      ticksPerFrame: TICKS_PER_FRAME_30,
    });

    const meta: CurveSegmentMetaRecord = {
      key: 'clip-1:1:7',
      clipNodeId: 'clip-1',
      componentIndex: 1,
      paramIndex: 7,
      anchors: [
        { ticks: String(t0), value: 0, interp: 0 },
        { ticks: String(t1), value: 45, interp: 0 },
        { ticks: String(t2), value: 90, interp: 0 },
      ],
      segments: {
        [makeCurveSegmentKey(t0, t1)]: {
          startTicks: String(t0),
          endTicks: String(t1),
          curve: c1,
          samples: 12,
          startValue: 0,
          endValue: 45,
        },
        [makeCurveSegmentKey(t1, t2)]: {
          startTicks: String(t1),
          endTicks: String(t2),
          curve: c2,
          samples: 12,
          startValue: 45,
          endValue: 90,
        },
      },
      updatedAt: '2026-12-04T00:00:00.000Z',
    };

    const domKeys = [
      { ticks: String(t0), value: 0, interp: 0 },
      ...seg1Samples.map((s) => ({ ticks: String(s.ticks), value: s.value, interp: 0 })),
      { ticks: String(t1), value: 45, interp: 0 },
      ...seg2Samples.map((s) => ({ ticks: String(s.ticks), value: s.value, interp: 0 })),
      { ticks: String(t2), value: 90, interp: 0 },
      { ticks: String(t3), value: 180, interp: 0 }, // External unbaked key added after t2
    ];

    const multiRes = reconcileParamKeyframesWithCurveMeta(domKeys, meta);
    expect(multiRes.anchors.map((a) => a.ticks)).toEqual([
      String(t0),
      String(t1),
      String(t2),
      String(t3),
    ]);
    expect(multiRes.segments[0].appliedCurve).toEqual(c1);
    expect(multiRes.segments[1].appliedCurve).toEqual(c2);
    expect(multiRes.segments[2].appliedCurve).toBeUndefined();

    // Moving t1 in Premiere breaks both adjacent baked segments and falls back to raw keys
    const shiftedKeys = domKeys.map((k) =>
      k.ticks === String(t1) ? { ...k, ticks: String(t1 + TICKS_PER_FRAME_30) } : k,
    );
    const shiftedRes = reconcileParamKeyframesWithCurveMeta(shiftedKeys, meta);
    expect(shiftedRes.anchors).toHaveLength(domKeys.length);
    expect(shiftedRes.segments.every((s) => s.appliedCurve === undefined)).toBe(true);

    // Deleting t2 preserves seg 0 (t0 -> t1) while falling back on seg 1 samples
    const withoutT2 = domKeys.filter((k) => k.ticks !== String(t2));
    const deletedRes = reconcileParamKeyframesWithCurveMeta(withoutT2, meta);
    expect(deletedRes.segments[0].appliedCurve).toEqual(c1);
    expect(deletedRes.anchors.length).toBeGreaterThan(3);
  });

  it('rejects deleted intermediate samples, linear midpoint edits, unsorted invalid-tick entries, and zero-span duplicate ticks', () => {
    const t0 = 0;
    const t1 = TICKS_PER_FRAME_30 * 30;
    const curve = CURVE_PRESETS.snappy.curve;
    const baked = bakeCurveSegment({
      startTicks: t0,
      endTicks: t1,
      startValue: 100,
      endValue: 150,
      curve,
      samples: 24,
      ticksPerFrame: TICKS_PER_FRAME_30,
    });

    const segKey = makeCurveSegmentKey(t0, t1);
    const meta: CurveSegmentMetaRecord = {
      key: 'clip-1:1:3',
      clipNodeId: 'clip-1',
      componentIndex: 1,
      paramIndex: 3,
      anchors: [
        { ticks: String(t0), value: 100, interp: 0 },
        { ticks: String(t1), value: 150, interp: 0 },
      ],
      segments: {
        [segKey]: {
          startTicks: String(t0),
          endTicks: String(t1),
          curve,
          samples: 24,
          bakedSampleCount: baked.length,
          startValue: 100,
          endValue: 150,
        },
      },
      updatedAt: '2026-12-04T00:00:00.000Z',
    };

    const fullDomKeys = [
      { ticks: String(t0), value: 100, interp: 0 },
      ...baked.map((s) => ({ ticks: String(s.ticks), value: s.value, interp: 0 })),
      { ticks: String(t1), value: 150, interp: 0 },
    ];

    // 1. Deleted all intermediate samples -> plain 2-keyframe linear segment without appliedCurve
    const clearedToTwoKeys = [
      { ticks: String(t0), value: 100, interp: 0 },
      { ticks: String(t1), value: 150, interp: 0 },
    ];
    const clearedRes = reconcileParamKeyframesWithCurveMeta(clearedToTwoKeys, meta);
    expect(clearedRes.anchors).toHaveLength(2);
    expect(clearedRes.segments[0].appliedCurve).toBeUndefined();

    // 2. Explicitly recorded 0 baked samples (e.g., 1-frame span) still preserves appliedCurve
    const zeroBakedMeta: CurveSegmentMetaRecord = {
      ...meta,
      segments: {
        [segKey]: {
          ...meta.segments[segKey],
          bakedSampleCount: 0,
        },
      },
    };
    const zeroBakedRes = reconcileParamKeyframesWithCurveMeta(clearedToTwoKeys, zeroBakedMeta);
    expect(zeroBakedRes.segments[0].appliedCurve).toEqual(curve);

    // 2b. samples: 0 (Auto frame-by-frame) with undefined bakedSampleCount does NOT falsely match 0-intermediate linear segment
    const autoNoCountMeta: CurveSegmentMetaRecord = {
      ...meta,
      segments: {
        [segKey]: {
          startTicks: String(t0),
          endTicks: String(t1),
          curve,
          samples: 0,
          startValue: 100,
          endValue: 150,
        },
      },
    };
    const autoNoCountRes = reconcileParamKeyframesWithCurveMeta(clearedToTwoKeys, autoNoCountMeta);
    expect(autoNoCountRes.segments[0].appliedCurve).toBeUndefined();

    // 2c. Legacy samples: 1 with undefined bakedSampleCount still preserves appliedCurve
    const legacyOneSampleMeta: CurveSegmentMetaRecord = {
      ...meta,
      segments: {
        [segKey]: {
          startTicks: String(t0),
          endTicks: String(t1),
          curve,
          samples: 1,
          startValue: 100,
          endValue: 150,
        },
      },
    };
    const legacyOneSampleRes = reconcileParamKeyframesWithCurveMeta(clearedToTwoKeys, legacyOneSampleMeta);
    expect(legacyOneSampleRes.segments[0].appliedCurve).toEqual(curve);

    // 3. External linear (interp: 0) midpoint value edit invalidates appliedCurve
    const editedMidpoint = fullDomKeys.slice();
    const midIdx = Math.floor(editedMidpoint.length / 2);
    editedMidpoint[midIdx] = { ...editedMidpoint[midIdx], value: 101, interp: 0 };
    const editedMidRes = reconcileParamKeyframesWithCurveMeta(editedMidpoint, meta);
    expect(editedMidRes.anchors).toHaveLength(fullDomKeys.length);
    expect(editedMidRes.segments.every((s) => s.appliedCurve === undefined)).toBe(true);

    // 4. Unsorted domKeyframes with invalid-tick items interleaved preserve strict ordering
    const unsortedWithInvalid = [
      { ticks: '200', value: 20, interp: 0 },
      { ticks: '', value: 99, interp: 0 },
      { ticks: '100', value: 10, interp: 0 },
      { ticks: 'not-a-num', value: 88, interp: 0 },
    ];
    const sortedRes = reconcileParamKeyframesWithCurveMeta(unsortedWithInvalid, meta);
    expect(sortedRes.anchors.map((a) => a.ticks)).toEqual(['100', '200', '', 'not-a-num']);

    // 5. Same-tick duplicate keyframes and inverted/zero-span specs never attach appliedCurve
    const zeroSpanMeta: CurveSegmentMetaRecord = {
      ...meta,
      segments: {
        '100:100': {
          startTicks: '100',
          endTicks: '100',
          curve,
          samples: 0,
          bakedSampleCount: 0,
          startValue: 10,
          endValue: 10,
        },
      },
    };
    const duplicateTickKeys = [
      { ticks: '100', value: 10, interp: 0 },
      { ticks: '100', value: 10, interp: 0 },
    ];
    const dupRes = reconcileParamKeyframesWithCurveMeta(duplicateTickKeys, zeroSpanMeta);
    expect(dupRes.anchors).toHaveLength(2);
    expect(dupRes.segments[0].appliedCurve).toBeUndefined();

    // 6. Premiere float32 noise on intermediate samples remains valid, and trailing duplicate endTicks gets no curve
    const float32WithTrailingDup = [
      { ticks: String(t0), value: 100, interp: 0 },
      ...baked.map((s) => ({
        ticks: String(s.ticks),
        value: Math.fround(Number(s.value)),
        interp: 0,
      })),
      { ticks: String(t1), value: 150, interp: 0 },
      { ticks: String(t1), value: 150, interp: 0 },
    ];
    const float32Res = reconcileParamKeyframesWithCurveMeta(float32WithTrailingDup, meta);
    expect(float32Res.anchors).toHaveLength(3);
    expect(float32Res.segments[0].appliedCurve).toEqual(curve);
    expect(float32Res.segments[1].startTicks).toBe(String(t1));
    expect(float32Res.segments[1].endTicks).toBe(String(t1));
    expect(float32Res.segments[1].appliedCurve).toBeUndefined();
  });

  it('detects dense external/Smoothify runs enclosing playhead while sparing sparse manual anchors', () => {
    const tpf = Math.round(TICKS_PER_SECOND / 30);

    // Sparse manual keys (0s, 2s, 4s => 60-frame gaps) must NOT be treated as a baked curve
    const sparseManual = [
      { ticks: '0', offsetRatio: 0, value: 100, interp: 0 },
      { ticks: String(tpf * 60), offsetRatio: 0.5, value: 140, interp: 0 },
      { ticks: String(tpf * 120), offsetRatio: 1, value: 100, interp: 0 },
    ];
    expect(findDenseCurveSpanToUnbake(sparseManual, 0.5, tpf)).toBeNull();

    // Two separate dense 1-frame bursts separated by a flat hold pause
    const burst1 = Array.from({ length: 15 }, (_, i) => ({
      ticks: String(tpf * i),
      offsetRatio: i / 120,
      value: 100 + i * 2,
      interp: 0,
    }));
    const burst2 = Array.from({ length: 12 }, (_, i) => ({
      ticks: String(tpf * (90 + i)),
      offsetRatio: (90 + i) / 120,
      value: 130 - i * 2,
      interp: 0,
    }));
    const combined = [...burst1, ...burst2];

    const span1 = findDenseCurveSpanToUnbake(combined, 0.05, tpf);
    expect(span1).toEqual({
      startTicks: '0',
      endTicks: String(tpf * 14),
      startValue: 100,
      endValue: 128,
      removedCount: 13,
    });

    const span2 = findDenseCurveSpanToUnbake(combined, 0.8, tpf);
    expect(span2).toEqual({
      startTicks: String(tpf * 90),
      endTicks: String(tpf * 101),
      startValue: 130,
      endValue: 108,
      removedCount: 10,
    });
  });

  it('shows no extra keyframes when frames near the ends of a Position curve read as Bezier', () => {
    const tpf = Math.round(TICKS_PER_SECOND / 30);
    const curve = CURVE_PRESETS.snappy.curve;
    const bake = (from: number, to: number, a: number[], b: number[]) => {
      const inner = bakeCurveSegment({
        startTicks: tpf * from,
        endTicks: tpf * to,
        startValue: a,
        endValue: b,
        curve,
        samples: 30,
        ticksPerFrame: tpf,
      }).map((s) => ({ ticks: String(s.ticks), value: s.value, interp: 0 }));
      for (const n of [0, 1, 2, inner.length - 2, inner.length - 1]) inner[n].interp = 5;
      return inner;
    };
    const key = (f: number, value: number[]) => ({ ticks: String(tpf * f), value, interp: 0 });
    const [A, B] = [[0.5, 0.5], [0.6, 0.6]];
    const first = bake(30, 60, A, B);
    const keys = [key(30, A), ...first, key(60, B), ...bake(60, 90, B, A), key(90, A), key(120, B)];
    const wanted = [30, 60, 90, 120].map((f) => String(tpf * f));
    const seg = {
      startTicks: wanted[0],
      endTicks: wanted[1],
      curve,
      samples: 30,
      bakedSampleCount: first.length,
      startValue: A,
      endValue: B,
    };
    const meta: CurveSegmentMetaRecord = {
      key: 'c:1:1',
      clipNodeId: 'c',
      componentIndex: 1,
      paramIndex: 1,
      anchors: [],
      segments: { [makeCurveSegmentKey(wanted[0], wanted[1])]: seg },
      updatedAt: '2026-12-27T00:00:00.000Z',
    };
    const tracked = reconcileWithExternalDenseCollapse(keys, meta, tpf);
    expect(tracked.anchors.map((k) => k.ticks)).toEqual(wanted);
    expect(tracked.segments[0].appliedCurve).toEqual(curve);
    // Clips that lost the record of their curves because of the extra keyframe.
    const untracked = reconcileWithExternalDenseCollapse(keys, undefined, tpf);
    expect(untracked.anchors.map((k) => k.ticks)).toEqual(wanted);
    expect(untracked.segments.map((s) => Boolean(s.isExternalDense))).toEqual([true, true, false]);
  });

  it('shows a slow, short Position curve as its two keyframes', () => {
    // Vertical position and mode of each frame, as read in Premiere from a move of 17 pixels in a 4K sequence.
    const frames = [0.5, 0.4999745, 0.49991815, 0.49982488, 0.49968691, 0.49949405, 0.49923315, 0.49888775, 0.4984395, 0.49787464, 0.49720002, 0.49646153, 0.49573394, 0.49507795, 0.4945171, 0.49404891, 0.49366124, 0.49334084, 0.49307618, 0.49285788, 0.4926785, 0.49253214, 0.49241408, 0.49232055, 0.49224845, 0.49219526, 0.49215886, 0.49213748, 0.49212962];
    const modes = [4, 4, 4, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 5, 5, 5, 0, 0, 0, 4, 0];
    const keys = frames.map((y, i) => ({ ticks: String(i * 8471331994), value: [0.5, y], interp: modes[i] }));
    const res = reconcileWithExternalDenseCollapse(keys, undefined, 8471331994);
    expect(res.anchors).toEqual([keys[0], keys[keys.length - 1]]);
    const linearFirst = keys.map((k, i) => (i === 1 ? { ...k, interp: 0 } : k));
    expect(reconcileWithExternalDenseCollapse(linearFirst, undefined, 8471331994).anchors).toHaveLength(2);
  });

  it('collapses untracked >=5-key dense external/Smoothify runs into 2 endpoint anchors without disturbing tracked or <=4-key runs', () => {
    const tpf = Math.round(TICKS_PER_SECOND / 30);

    // 1. 32-key untracked Smoothify curve -> 2 endpoint anchors + isExternalDense segment
    const smoothify32 = Array.from({ length: 32 }, (_, i) => ({
      ticks: String(tpf * i),
      offsetRatio: i / 120,
      value: 100 + Math.round((80 * i) / 31),
      interp: 0,
    }));
    const collapsed = reconcileWithExternalDenseCollapse(smoothify32, undefined, tpf);
    expect(collapsed.anchors).toHaveLength(2);
    expect(collapsed.anchors[0].ticks).toBe('0');
    expect(collapsed.anchors[1].ticks).toBe(String(tpf * 31));
    expect(collapsed.segments).toHaveLength(1);
    expect(collapsed.segments[0].isExternalDense).toBe(true);
    expect(collapsed.segments[0].appliedCurve).toBeUndefined();

    // 2. Preserves an Albert-tracked baked segment AND collapses an adjacent dense untracked burst
    const t0 = tpf * 60;
    const t1 = tpf * 90;
    const albertCurve = CURVE_PRESETS.snappy.curve;
    const bakedMid = bakeCurveSegment({
      startTicks: t0,
      endTicks: t1,
      startValue: 100,
      endValue: 200,
      curve: albertCurve,
      samples: 10,
      ticksPerFrame: tpf,
    }).map((s) => ({
      ticks: String(s.ticks),
      value: s.value,
      interp: 0,
    }));
    const meta: CurveSegmentMetaRecord = {
      key: 'c:1:3',
      clipNodeId: 'c',
      componentIndex: 1,
      paramIndex: 3,
      anchors: [
        { ticks: String(t0), value: 100, interp: 0 },
        { ticks: String(t1), value: 200, interp: 0 },
      ],
      segments: {
        [makeCurveSegmentKey(String(t0), String(t1))]: {
          startTicks: String(t0),
          endTicks: String(t1),
          curve: albertCurve,
          samples: 10,
          bakedSampleCount: bakedMid.length,
          startValue: 100,
          endValue: 200,
        },
      },
      updatedAt: '2026-12-04T00:00:00.000Z',
    };
    const mixedKeys = [
      ...smoothify32.slice(0, 12), // untracked dense run 0..11
      { ticks: String(t0), value: 100, interp: 0 },
      ...bakedMid,
      { ticks: String(t1), value: 200, interp: 0 },
    ];
    const mixedRes = reconcileWithExternalDenseCollapse(mixedKeys, meta, tpf);
    expect(mixedRes.anchors.map((a) => a.ticks)).toEqual(['0', String(tpf * 11), String(t0), String(t1)]);
    expect(mixedRes.segments[0].isExternalDense).toBe(true);
    expect(mixedRes.segments[2].appliedCurve).toEqual(albertCurve);

    // 3. Spares short <=4 contiguous keys and sparse manual keyframes
    const fourFrameRun = Array.from({ length: 4 }, (_, i) => ({
      ticks: String(tpf * i),
      value: 100 + i * 5,
      interp: 0,
    }));
    const shortRes = reconcileWithExternalDenseCollapse(fourFrameRun, undefined, tpf);
    expect(shortRes.anchors).toHaveLength(4);
    expect(shortRes.segments.every((s) => !s.isExternalDense)).toBe(true);

    const sparseKeys = [0, 30, 60, 90, 120, 150].map((f) => ({
      ticks: String(tpf * f),
      value: 100 + f,
      interp: 0,
    }));
    const sparseRes = reconcileWithExternalDenseCollapse(sparseKeys, undefined, tpf);
    expect(sparseRes.anchors).toHaveLength(6);
    expect(sparseRes.segments.every((s) => !s.isExternalDense)).toBe(true);

    // 4. Two separate untracked dense runs in the same property keep their boundary & connecting gap intact
    const runA = Array.from({ length: 8 }, (_, i) => ({
      ticks: String(tpf * i),
      value: 100 + i * 3,
      interp: 0,
    }));
    const runB = Array.from({ length: 8 }, (_, i) => ({
      ticks: String(tpf * (25 + i)),
      value: 125 + i * 4,
      interp: 0,
    }));
    const twoRunsRes = reconcileWithExternalDenseCollapse([...runA, ...runB], undefined, tpf);
    expect(twoRunsRes.anchors.map((a) => a.ticks)).toEqual([
      '0',
      String(tpf * 7),
      String(tpf * 25),
      String(tpf * 32),
    ]);
    expect(twoRunsRes.segments.map((s) => ({ start: s.startTicks, end: s.endTicks, dense: Boolean(s.isExternalDense) }))).toEqual([
      { start: '0', end: String(tpf * 7), dense: true },
      { start: String(tpf * 7), end: String(tpf * 25), dense: false },
      { start: String(tpf * 25), end: String(tpf * 32), dense: true },
    ]);

    // 5. Dense run starting and ending on Bezier anchors (interp: 5) with linear interior still collapses cleanly without a 1-frame prefix
    const bezierEndpointRun = smoothify32.map((k, idx) => ({
      ...k,
      interp: idx === 0 || idx === 31 ? 5 : 0,
    }));
    const bezierCollapsed = reconcileWithExternalDenseCollapse(bezierEndpointRun, undefined, tpf);
    expect(bezierCollapsed.anchors).toHaveLength(2);
    expect(bezierCollapsed.anchors.map((a) => a.ticks)).toEqual(['0', String(tpf * 31)]);
    expect(bezierCollapsed.segments).toHaveLength(1);
    expect(bezierCollapsed.segments[0].isExternalDense).toBe(true);
  });
});
