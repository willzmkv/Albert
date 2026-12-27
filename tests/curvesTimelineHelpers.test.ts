import { describe, expect, it } from 'vitest';
import { bakeCurveSegment, CURVE_BUILTIN_PRESETS, CURVE_PRESETS, TICKS_PER_SECOND } from '../src/shared/curvesMath';
import { makeCurveSegmentKey } from '../src/shared/curvesTransform';
import type { ClipEffectComponentInfo, ClipEffectsSelectionState, CurveSegmentMetaRecord } from '../src/shared/types';
import {
  buildMiniCurveSvgPath,
  buildNormalizedPositionFromAxisEdit,
  buildTransformControlRows,
  canEraseControlCurve,
  clampInspectorRatio,
  clampSplitRatio,
  curvesColumnVars,
  swapCurvesPanes,
  timelineColumnVars,
  clampTimelineZoom,
  computeAdaptiveCanvasSize,
  computeMarqueeSelectedAnchors,
  DEFAULT_CURVES_LAYOUT_PREFS,
  normalizeCurvesLayoutPrefs,
  fitTimelineWindowToRatios,
  formatOpacityDisplay,
  formatPositionPixels,
  formatRotationDisplay,
  formatRulerSeconds,
  formatScaleDisplay,
  generateRulerTicks,
  getTimelineWindowZoom,
  MINI_CURVE_VIEWBOX,
  MIN_TIMELINE_WINDOW_SPAN,
  normalizeTimelineWindow,
  panTimelineWindow,
  panTimelineWindowToCenter,
  parseOpacityInput,
  parsePositionAxisInput,
  parseRotationInput,
  parseScaleInput,
  resizeTimelineWindowEdgeAnchored,
  resizeTimelineWindowEnd,
  resizeTimelineWindowStart,
  resolveDeleteOrUnbakeAction,
  zoomTimelineWindowAtAnchor,
  resolveHeaderTimecode,
  resolvePillDisplayState,
  resolvePillEditOutcome,
  resolveRowKeyframeNavigation,
  resolveSelectedTargetControls,
  revealRatioInTimelineWindow,
  type ReconciledTransformKeyPoint,
  type ReconciledTransformSegmentView,
} from '../src/client/components/curvesTimelineHelpers';

describe('curvesTimelineHelpers', () => {
  const TPF_30 = Math.round(TICKS_PER_SECOND / 30);

  it('clamps zoom to 1..8 and generates zoom-adaptive time ruler ticks', () => {
    expect(clampTimelineZoom(0)).toBe(1);
    expect(clampTimelineZoom(12)).toBe(8);
    expect(clampTimelineZoom(Number.NaN)).toBe(1);
    expect(clampTimelineZoom(3.5)).toBe(3.5);

    expect(formatRulerSeconds(0)).toBe('0:00');
    expect(formatRulerSeconds(2)).toBe('0:02');
    expect(formatRulerSeconds(65)).toBe('1:05');
    expect(formatRulerSeconds(0.5)).toBe('0.5s');

    const emptyTicks = generateRulerTicks({ durationSeconds: 0, zoom: 1 });
    expect(emptyTicks).toHaveLength(1);
    expect(emptyTicks[0]).toMatchObject({ ratio: 0, seconds: 0, label: '0:00', isMajor: true });

    const ticksZoom1 = generateRulerTicks({ durationSeconds: 4, zoom: 1 });
    const ticksZoom4 = generateRulerTicks({ durationSeconds: 4, zoom: 4 });

    const major1 = ticksZoom1.filter((t) => t.isMajor);
    const major4 = ticksZoom4.filter((t) => t.isMajor);

    expect(major1[0].ratio).toBe(0);
    expect(major1[0].label).toBe('0:00');
    expect(major4.length).toBeGreaterThan(major1.length);
    for (let i = 1; i < ticksZoom4.length; i++) {
      expect(ticksZoom4[i].ratio).toBeGreaterThan(ticksZoom4[i - 1].ratio);
      expect(ticksZoom4[i].ratio).toBeLessThanOrEqual(1);
    }
  });

  it('formats and parses Position, Scale, Rotation, and Opacity cleanly', () => {
    expect(formatPositionPixels([0.5, 0.5], 1920, 1080)).toEqual([960, 540]);
    expect(formatPositionPixels([0.25, 0.75], 3840, 2160)).toEqual([960, 1620]);
    expect(formatPositionPixels(undefined, 1920, 1080)).toEqual([960, 540]);

    expect(parsePositionAxisInput('960')).toBe(960);
    expect(parsePositionAxisInput(' -120,5 px ')).toBe(-120.5);
    expect(parsePositionAxisInput('abc')).toBeNull();

    const nextPos = buildNormalizedPositionFromAxisEdit([0.5, 0.5], 'x', 480, 1920, 1080);
    expect(nextPos[0]).toBeCloseTo(0.25, 6);
    expect(nextPos[1]).toBeCloseTo(0.5, 6);

    expect(formatScaleDisplay(100)).toBe('100');
    expect(formatScaleDisplay(125.44)).toBe('125.4');
    expect(parseScaleInput('150%')).toBe(150);
    expect(parseScaleInput('75,5')).toBe(75.5);
    expect(parseScaleInput('-20')).toBe(0);
    expect(parseScaleInput('bad')).toBeNull();

    expect(formatRotationDisplay(0)).toBe('0,0°');
    expect(formatRotationDisplay(-0.01)).toBe('0,0°');
    expect(formatRotationDisplay(45.5)).toBe('45,5°');
    expect(formatRotationDisplay(-12.25)).toBe('-12,3°');
    expect(parseRotationInput('45,5°')).toBe(45.5);
    expect(parseRotationInput(' -90.25 ° ')).toBe(-90.25);
    expect(parseRotationInput('')).toBeNull();

    expect(formatOpacityDisplay(100)).toBe('100%');
    expect(formatOpacityDisplay(150)).toBe('100%');
    expect(formatOpacityDisplay(-10)).toBe('0%');
    expect(formatOpacityDisplay(42.5)).toBe('42.5%');
    expect(parseOpacityInput('85%')).toBe(85);
    expect(parseOpacityInput('140')).toBe(100);
    expect(parseOpacityInput('-5,5%')).toBe(0);
    expect(parseOpacityInput('nope')).toBeNull();
  });

  it('reconciles neutral Premiere defaults when Transform is absent and collapses baked segments when present', () => {
    const emptyState: ClipEffectsSelectionState = {
      hasSequence: true,
      clipNodeId: 'clip-1',
      clipName: 'Shot.mp4',
      trackLabel: 'V1',
      mediaType: 'video',
      durationSeconds: 2,
      fps: 30,
      playheadRatio: 0.5,
      sequenceWidth: 1920,
      sequenceHeight: 1080,
      components: [],
    };

    const neutralRows = buildTransformControlRows({
      clipEffectsState: emptyState,
      activeTransform: null,
      curveMetaByClip: {},
    });
    expect(neutralRows.map((r) => r.spec.id)).toEqual(['position', 'scale', 'rotation', 'opacity']);
    expect(neutralRows[0].value).toEqual([0.5, 0.5]);
    expect(neutralRows[1].value).toBe(100);
    expect(neutralRows[2].value).toBe(0);
    expect(neutralRows[3].value).toBe(100);
    expect(neutralRows.every((r) => !r.isTimeVarying && r.anchors.length === 0)).toBe(true);

    // Now test with a Transform component having 3 anchor keys on Scale where seg 1 is baked
    const t0 = 0;
    const t1 = TPF_30 * 20;
    const t2 = TPF_30 * 60;
    const curve = CURVE_PRESETS.overshoot.curve;
    const baked = bakeCurveSegment({
      startTicks: t1,
      endTicks: t2,
      startValue: 120,
      endValue: 180,
      curve,
      samples: 12,
      ticksPerFrame: TPF_30,
    });
    const scaleKfs = [
      { ticks: String(t0), offsetRatio: 0, relSeconds: 0, value: 100, interp: 0 },
      { ticks: String(t1), offsetRatio: 1 / 3, relSeconds: 20 / 30, value: 120, interp: 0 },
      ...baked.map((s) => ({
        ticks: String(s.ticks),
        offsetRatio: s.ticks / t2,
        relSeconds: s.ticks / TICKS_PER_SECOND,
        value: s.value,
        interp: 0,
      })),
      { ticks: String(t2), offsetRatio: 1, relSeconds: 2, value: 180, interp: 0 },
    ];

    const trComp: ClipEffectComponentInfo = {
      componentIndex: 1,
      displayName: 'Transform',
      matchName: 'AE.ADBE Geometry2',
      mediaType: 'video',
      isIntrinsic: false,
      properties: [
        { paramIndex: 1, displayName: 'Position', kind: 'point2d', value: [0.4, 0.6], isTimeVarying: false, keyCount: 0 },
        { paramIndex: 2, displayName: 'Uniform Scale', kind: 'boolean', value: true, isTimeVarying: false, keyCount: 0 },
        { paramIndex: 3, displayName: 'Scale Height', kind: 'number', value: 135, isTimeVarying: true, keyCount: scaleKfs.length, keyframes: scaleKfs },
        { paramIndex: 7, displayName: 'Rotation', kind: 'number', value: 15, isTimeVarying: false, keyCount: 0 },
        { paramIndex: 8, displayName: 'Opacity', kind: 'number', value: 85, isTimeVarying: false, keyCount: 0 },
      ],
    };

    const metaKey = 'clip-1:1:3';
    const meta: Record<string, CurveSegmentMetaRecord> = {
      [metaKey]: {
        key: metaKey,
        clipNodeId: 'clip-1',
        componentIndex: 1,
        paramIndex: 3,
        anchors: [
          { ticks: String(t0), value: 100, interp: 0 },
          { ticks: String(t1), value: 120, interp: 0 },
          { ticks: String(t2), value: 180, interp: 0 },
        ],
        segments: {
          [makeCurveSegmentKey(t1, t2)]: {
            startTicks: String(t1),
            endTicks: String(t2),
            curve,
            samples: 12,
            bakedSampleCount: baked.length,
            startValue: 120,
            endValue: 180,
          },
        },
        updatedAt: '2026-12-04T00:00:00.000Z',
      },
    };

    const rows = buildTransformControlRows({
      clipEffectsState: { ...emptyState, playheadRatio: 1 / 3, components: [trComp] },
      activeTransform: trComp,
      curveMetaByClip: meta,
    });
    const scaleRow = rows.find((r) => r.spec.id === 'scale')!;
    expect(scaleRow.isTimeVarying).toBe(true);
    expect(scaleRow.anchors).toHaveLength(3);
    expect(scaleRow.segments).toHaveLength(2);
    expect(scaleRow.segments[0].isBaked).toBe(false);
    expect(scaleRow.segments[1].isBaked).toBe(true);
    expect(scaleRow.segments[1].appliedCurve).toEqual(curve);
    expect(scaleRow.keyAtPlayhead?.ticks).toBe(String(t1));
  });

  it('builds valid miniature SVG paths for built-in and overshoot curves and resolves header timecode', () => {
    for (const preset of CURVE_BUILTIN_PRESETS) {
      const d = buildMiniCurveSvgPath(preset.curve);
      expect(d).toMatch(/^M \d+\.\d \d+\.\d( L \d+\.\d \d+\.\d)+$/);
      expect(d.split(' L ').length).toBeGreaterThanOrEqual(16);
    }

    const customD = buildMiniCurveSvgPath([0.34, 1.56, 0.64, 1], MINI_CURVE_VIEWBOX);
    expect(customD.startsWith('M ')).toBe(true);

    expect(
      resolveHeaderTimecode({
        hasSequence: true,
        clipNodeId: 'c1',
        clipName: 'A.mp4',
        mediaType: 'video',
        durationSeconds: 4,
        fps: 30,
        playheadRatio: 0.5,
        playheadSequenceTimecode: '00:00:12:15',
        components: [],
      }),
    ).toBe('00:00:12:15');

    expect(
      resolveHeaderTimecode({
        hasSequence: true,
        clipNodeId: 'c1',
        clipName: 'A.mp4',
        mediaType: 'video',
        durationSeconds: 4,
        fps: 30,
        playheadRatio: 0.5,
        playheadSequenceTimecode: null,
        components: [],
      }),
    ).toBe('00:00:02:00');

    expect(resolveHeaderTimecode(null)).toBe('00:00:00:00');
  });

  it('resolves pill edit commit, Escape cancel, blur, and invalid draft outcomes deterministically', () => {
    // 1. Enter commit parses, clamps, closes edit, and ends active interaction
    expect(
      resolvePillEditOutcome({
        action: 'commit',
        isEditing: true,
        ignoreBlur: false,
        hasActiveInteraction: true,
        draftText: '135%',
        parseEdit: parseOpacityInput,
        min: 0,
        max: 100,
      }),
    ).toEqual({
      shouldCommitValue: true,
      committedValue: 100,
      nextEditing: false,
      shouldEndInteraction: true,
    });

    // 2. Escape cancel discards dirty draftText, exits editing, ends interaction, never commits
    expect(
      resolvePillEditOutcome({
        action: 'cancel',
        isEditing: true,
        ignoreBlur: false,
        hasActiveInteraction: true,
        draftText: '999',
        parseEdit: parseScaleInput,
        min: 0,
        max: 10000,
      }),
    ).toEqual({
      shouldCommitValue: false,
      committedValue: null,
      nextEditing: false,
      shouldEndInteraction: true,
    });

    // 3. Blur triggered right after Escape/Enter (isEditing=false or ignoreBlur=true) MUST NOT commit cancelled draft
    expect(
      resolvePillEditOutcome({
        action: 'blur',
        isEditing: false,
        ignoreBlur: false,
        hasActiveInteraction: false,
        draftText: '999',
        parseEdit: parseScaleInput,
      }),
    ).toEqual({
      shouldCommitValue: false,
      committedValue: null,
      nextEditing: false,
      shouldEndInteraction: false,
    });

    expect(
      resolvePillEditOutcome({
        action: 'blur',
        isEditing: true,
        ignoreBlur: true,
        hasActiveInteraction: true,
        draftText: '50',
        parseEdit: parseOpacityInput,
      }),
    ).toEqual({
      shouldCommitValue: false,
      committedValue: null,
      nextEditing: true,
      shouldEndInteraction: false,
    });

    // 4. Genuine blur while editing commits valid input and closes edit + interaction
    expect(
      resolvePillEditOutcome({
        action: 'blur',
        isEditing: true,
        ignoreBlur: false,
        hasActiveInteraction: true,
        draftText: '45,5°',
        parseEdit: parseRotationInput,
      }),
    ).toEqual({
      shouldCommitValue: true,
      committedValue: 45.5,
      nextEditing: false,
      shouldEndInteraction: true,
    });

    // 5. Invalid text closes edit + ends interaction without committing
    expect(
      resolvePillEditOutcome({
        action: 'blur',
        isEditing: true,
        ignoreBlur: false,
        hasActiveInteraction: true,
        draftText: 'abc',
        parseEdit: parseScaleInput,
      }),
    ).toEqual({
      shouldCommitValue: false,
      committedValue: null,
      nextEditing: false,
      shouldEndInteraction: true,
    });
  });

  it('prioritizes [◁x] delete-vs-unbake actions across selected diamond, playhead key, and baked segment', () => {
    const anchors: ReconciledTransformKeyPoint[] = [
      { ticks: '100', offsetRatio: 0, clampedRatio: 0, outOfTrim: false, relSeconds: 0, value: 100, interp: 0 },
      { ticks: '200', offsetRatio: 0.5, clampedRatio: 0.5, outOfTrim: false, relSeconds: 1, value: 150, interp: 0 },
      { ticks: '300', offsetRatio: 1, clampedRatio: 1, outOfTrim: false, relSeconds: 2, value: 100, interp: 0 },
    ];
    const linearSeg: ReconciledTransformSegmentView = {
      index: 0,
      startTicks: '100',
      endTicks: '200',
      startRatio: 0,
      endRatio: 0.5,
      clampedStartRatio: 0,
      clampedEndRatio: 0.5,
      startTimecode: '0:00',
      endTimecode: '0:01',
      startValue: 100,
      endValue: 150,
      isBaked: false,
    };
    const bakedSeg: ReconciledTransformSegmentView = {
      ...linearSeg,
      index: 1,
      startTicks: '200',
      endTicks: '300',
      startRatio: 0.5,
      endRatio: 1,
      clampedStartRatio: 0.5,
      clampedEndRatio: 1,
      appliedCurve: CURVE_PRESETS.overshoot.curve,
      isBaked: true,
    };

    // 1. No video clip or no Transform component -> null
    expect(
      resolveDeleteOrUnbakeAction({
        hasVideoClip: false,
        componentIndex: 1,
        selectedAnchorTicks: '200',
        anchors,
        keyAtPlayhead: anchors[1],
        activeSegment: bakedSeg,
      }),
    ).toBeNull();
    expect(
      resolveDeleteOrUnbakeAction({
        hasVideoClip: true,
        componentIndex: null,
        selectedAnchorTicks: '200',
        anchors,
        keyAtPlayhead: anchors[1],
        activeSegment: bakedSeg,
      }),
    ).toBeNull();

    // 2. Explicitly selected diamond keyframe wins even if active segment is baked
    expect(
      resolveDeleteOrUnbakeAction({
        hasVideoClip: true,
        componentIndex: 1,
        selectedAnchorTicks: '200',
        anchors,
        keyAtPlayhead: anchors[0],
        activeSegment: bakedSeg,
      }),
    ).toEqual({
      mode: 'keyframe',
      ticks: '200',
      tooltip: 'Remover keyframe selecionado',
    });

    // 3. Playhead on keyframe with unbaked segment -> deletes playhead keyframe
    expect(
      resolveDeleteOrUnbakeAction({
        hasVideoClip: true,
        componentIndex: 1,
        selectedAnchorTicks: null,
        anchors,
        keyAtPlayhead: anchors[0],
        activeSegment: linearSeg,
      }),
    ).toEqual({
      mode: 'keyframe',
      ticks: '100',
      tooltip: 'Remover keyframe no playhead',
    });

    // 4. Active baked segment without explicit diamond selection -> unbakes segment (even if playhead touches anchor)
    expect(
      resolveDeleteOrUnbakeAction({
        hasVideoClip: true,
        componentIndex: 1,
        selectedAnchorTicks: null,
        anchors,
        keyAtPlayhead: anchors[1],
        activeSegment: bakedSeg,
      }),
    ).toEqual({
      mode: 'unbake',
      segmentIndex: 1,
      tooltip: 'Limpar curva assada do segmento (restaurar linear)',
    });

    // 5. No active segment + playhead on keyframe -> deletes playhead keyframe
    expect(
      resolveDeleteOrUnbakeAction({
        hasVideoClip: true,
        componentIndex: 1,
        selectedAnchorTicks: 'missing',
        anchors,
        keyAtPlayhead: anchors[2],
        activeSegment: null,
      }),
    ).toEqual({
      mode: 'keyframe',
      ticks: '300',
      tooltip: 'Remover keyframe no playhead',
    });

    // 6. Linear segment and playhead not on any keyframe -> disabled (null)
    expect(
      resolveDeleteOrUnbakeAction({
        hasVideoClip: true,
        componentIndex: 1,
        selectedAnchorTicks: null,
        anchors,
        keyAtPlayhead: null,
        activeSegment: linearSeg,
      }),
    ).toBeNull();
  });

  it('preserves pending ScrubbablePillInput visual feedback until store displayValue catches up, and clears on scopeKey change, resetToken increment, or hasError', () => {
    const basePending = {
      value: 135,
      formatted: '135',
      baseDisplay: '100',
      scopeKey: 'clip-a:none',
      resetToken: 0,
    };

    // 1. Before Transform exists asynchronously: scopeKey, resetToken, baseDisplay match & no error -> keeps "135"
    expect(
      resolvePillDisplayState({
        editing: false,
        draftText: '',
        scrubbing: false,
        scrubValue: null,
        pendingState: basePending,
        numericValue: 100,
        displayValue: '100',
        scopeKey: 'clip-a:none',
        resetToken: 0,
        hasError: false,
        formatRawEdit: (v) => String(v),
      }),
    ).toEqual({
      shownValue: '135',
      effectiveNumeric: 135,
      activePending: basePending,
    });

    // 2. Once store catches up and displayValue becomes "135", pending automatically clears
    expect(
      resolvePillDisplayState({
        editing: false,
        draftText: '',
        scrubbing: false,
        scrubValue: null,
        pendingState: basePending,
        numericValue: 135,
        displayValue: '135',
        scopeKey: 'clip-a:none',
        resetToken: 0,
        hasError: false,
        formatRawEdit: (v) => String(v),
      }),
    ).toEqual({
      shownValue: '135',
      effectiveNumeric: 135,
      activePending: null,
    });

    // 3. Switching clip or Transform (scopeKey change) immediately drops old clip/Transform pending state
    expect(
      resolvePillDisplayState({
        editing: false,
        draftText: '',
        scrubbing: false,
        scrubValue: null,
        pendingState: basePending,
        numericValue: 100,
        displayValue: '100',
        scopeKey: 'clip-b:none',
        resetToken: 0,
        hasError: false,
        formatRawEdit: (v) => String(v),
      }),
    ).toEqual({
      shownValue: '100',
      effectiveNumeric: 100,
      activePending: null,
    });
    expect(
      resolvePillDisplayState({
        editing: false,
        draftText: '',
        scrubbing: false,
        scrubValue: null,
        pendingState: { ...basePending, scopeKey: 'clip-a:1' },
        numericValue: 100,
        displayValue: '100',
        scopeKey: 'clip-a:2',
        resetToken: 0,
        hasError: false,
        formatRawEdit: (v) => String(v),
      }),
    ).toEqual({
      shownValue: '100',
      effectiveNumeric: 100,
      activePending: null,
    });

    // 4. Clicking row reset button increments resetToken and immediately clears pending back to "100"
    expect(
      resolvePillDisplayState({
        editing: false,
        draftText: '',
        scrubbing: false,
        scrubValue: null,
        pendingState: basePending,
        numericValue: 100,
        displayValue: '100',
        scopeKey: 'clip-a:none',
        resetToken: 1,
        hasError: false,
        formatRawEdit: (v) => String(v),
      }),
    ).toEqual({
      shownValue: '100',
      effectiveNumeric: 100,
      activePending: null,
    });

    // 5. Host error (hasError=true) immediately clears pending so rejected edits are never displayed
    expect(
      resolvePillDisplayState({
        editing: false,
        draftText: '',
        scrubbing: false,
        scrubValue: null,
        pendingState: basePending,
        numericValue: 100,
        displayValue: '100',
        scopeKey: 'clip-a:none',
        resetToken: 0,
        hasError: true,
        formatRawEdit: (v) => String(v),
      }),
    ).toEqual({
      shownValue: '100',
      effectiveNumeric: 100,
      activePending: null,
    });
  });

  it('computes adaptive Bezier canvas dimensions for edge-to-edge width and vertical height flexibility', () => {
    // Narrow stacked (< 640px): fills stage width cleanly without squeezing and keeps compact height
    const narrowSmall = computeAdaptiveCanvasSize({
      containerWidth: 260,
      stageWidth: 248,
      editorPaneHeight: 200,
      presetCount: 0,
      addingPreset: false,
      coordsOpen: false,
    });
    expect(narrowSmall.isWide).toBe(false);
    expect(narrowSmall.width).toBe(238);
    expect(narrowSmall.height).toBe(186);

    const narrowWideMax = computeAdaptiveCanvasSize({
      containerWidth: 600,
      stageWidth: 580,
      editorPaneHeight: 260,
      presetCount: 0,
      addingPreset: false,
      coordsOpen: false,
    });
    expect(narrowWideMax.isWide).toBe(false);
    expect(narrowWideMax.width).toBe(520);
    expect(narrowWideMax.height).toBe(280);

    const narrowFloor = computeAdaptiveCanvasSize({
      containerWidth: 190,
      stageWidth: 170,
      editorPaneHeight: 300,
      presetCount: 0,
      addingPreset: false,
      coordsOpen: true,
    });
    expect(narrowFloor.width).toBe(180);

    // Wide side-by-side (>= 640px): fills stageWidth without side margins while height shrinks independently
    const wideConstrainedByHeight = computeAdaptiveCanvasSize({
      containerWidth: 900,
      stageWidth: 410,
      editorPaneHeight: 350,
      paneHeaderHeight: 24,
      headerHeight: 28,
      presetsHeight: 46,
      footerHeight: 36,
      presetCount: 0,
      addingPreset: false,
      coordsOpen: false,
    });
    expect(wideConstrainedByHeight.isWide).toBe(true);
    expect(wideConstrainedByHeight.width).toBe(400);
    expect(wideConstrainedByHeight.height).toBe(196);

    // When inline preset form opens (+42px), canvas keeps edge-to-edge width and adjusts height independently
    const wideAddingPreset = computeAdaptiveCanvasSize({
      containerWidth: 900,
      stageWidth: 410,
      editorPaneHeight: 350,
      paneHeaderHeight: 24,
      headerHeight: 28,
      presetsHeight: 88,
      footerHeight: 36,
      presetCount: 0,
      addingPreset: true,
      coordsOpen: false,
    });
    expect(wideAddingPreset.width).toBe(400);
    expect(wideAddingPreset.height).toBeLessThan(wideConstrainedByHeight.height);

    // Tall wide window expands width edge-to-edge (up to 620) and caps comfortable canvas height (<= 320)
    const wideTall = computeAdaptiveCanvasSize({
      containerWidth: 1000,
      stageWidth: 450,
      editorPaneHeight: 620,
      paneHeaderHeight: 24,
      headerHeight: 28,
      presetsHeight: 46,
      footerHeight: 36,
      presetCount: 0,
      addingPreset: false,
      coordsOpen: false,
    });
    expect(wideTall.isWide).toBe(true);
    expect(wideTall.width).toBe(440);
    expect(wideTall.height).toBe(320);

    // With the presets reduced, the graph takes all the height there is
    const wideLarge = computeAdaptiveCanvasSize({
      containerWidth: 1000,
      stageWidth: 450,
      editorPaneHeight: 620,
      paneHeaderHeight: 24,
      headerHeight: 28,
      presetsHeight: 10,
      footerHeight: 36,
      presetsView: 'hidden',
    });
    expect(wideLarge.height).toBe(620 - 24 - 28 - 10 - 36 - 20);
    expect(normalizeCurvesLayoutPrefs({ presetsView: 'icons' }).presetsView).toBe('icons');
    expect(normalizeCurvesLayoutPrefs({ presetsView: 'other' })).toEqual(DEFAULT_CURVES_LAYOUT_PREFS);

    // Target toggle pills height reserves extra vertical space smoothly without narrowing width
    const withTargetPills = computeAdaptiveCanvasSize({
      containerWidth: 900,
      stageWidth: 410,
      editorPaneHeight: 350,
      paneHeaderHeight: 24,
      headerHeight: 28,
      targetPillsHeight: 24,
      presetsHeight: 46,
      footerHeight: 36,
      presetCount: 0,
      addingPreset: false,
      coordsOpen: false,
    });
    expect(withTargetPills.width).toBe(400);
    expect(withTargetPills.height).toBeLessThan(wideConstrainedByHeight.height);

    // Wide window in explicit stacked layout mode uses comfortable height without compression
    const wideStacked = computeAdaptiveCanvasSize({
      containerWidth: 900,
      stageWidth: 410,
      editorPaneHeight: 250,
      layoutMode: 'stacked',
    });
    expect(wideStacked.isWide).toBe(true);
    expect(wideStacked.width).toBe(400);
    expect(wideStacked.height).toBe(280);

    // Safe fallback when stageWidth <= 0
    expect(
      computeAdaptiveCanvasSize({
        containerWidth: 700,
        stageWidth: 0,
        editorPaneHeight: 400,
      }),
    ).toEqual({ width: 260, height: 224, isWide: true });
  });

  it('resolves multi-target animated controls and detects erasable baked or dense curves', () => {
    const transformWithTwoAnimated: ClipEffectComponentInfo = {
      componentIndex: 1,
      displayName: 'Transform',
      matchName: 'AE.ADBE Geometry2',
      mediaType: 'video',
      isIntrinsic: false,
      properties: [
        {
          paramIndex: 1,
          displayName: 'Position',
          kind: 'point2d',
          value: [0.5, 0.5],
          isTimeVarying: true,
          keyCount: 2,
          keyframes: [
            { ticks: '0', offsetRatio: 0, relSeconds: 0, value: [0.5, 0.5], interp: 0 },
            { ticks: String(TPF_30 * 60), offsetRatio: 0.5, relSeconds: 2, value: [0.7, 0.5], interp: 0 },
          ],
        },
        {
          paramIndex: 3,
          displayName: 'Scale Height',
          kind: 'number',
          value: 110,
          isTimeVarying: true,
          keyCount: 5,
          keyframes: [
            { ticks: '0', offsetRatio: 0, relSeconds: 0, value: 100, interp: 0 },
            { ticks: String(TPF_30), offsetRatio: 0.02, relSeconds: 1 / 30, value: 103, interp: 0 },
            { ticks: String(TPF_30 * 2), offsetRatio: 0.04, relSeconds: 2 / 30, value: 108, interp: 0 },
            { ticks: String(TPF_30 * 3), offsetRatio: 0.06, relSeconds: 3 / 30, value: 115, interp: 0 },
            { ticks: String(TPF_30 * 4), offsetRatio: 0.08, relSeconds: 4 / 30, value: 120, interp: 0 },
          ],
        },
        {
          paramIndex: 4,
          displayName: 'Rotation',
          kind: 'number',
          value: 0,
          isTimeVarying: false,
          keyCount: 0,
          keyframes: [],
        },
      ],
    };

    const clipEffectsState: ClipEffectsSelectionState = {
      hasSequence: true,
      clipNodeId: 'clip-helpers-1',
      clipName: 'Clip.mp4',
      mediaType: 'video',
      durationSeconds: 4,
      fps: 30,
      ticksPerFrame: TPF_30,
      playheadRatio: 0.04,
      components: [transformWithTwoAnimated],
    };

    const rows = buildTransformControlRows({
      clipEffectsState,
      activeTransform: transformWithTwoAnimated,
      curveMetaByClip: {},
    });

    // Only Position & Scale are animated (>= 2 anchors)
    expect(resolveSelectedTargetControls(rows, 'position', null)).toEqual({
      animatedControlIds: ['position', 'scale'],
      selectedControlIds: ['position'],
    });

    // Ignores non-animated Rotation while preserving Position + Scale order
    expect(resolveSelectedTargetControls(rows, 'position', ['scale', 'rotation', 'position'])).toEqual({
      animatedControlIds: ['position', 'scale'],
      selectedControlIds: ['position', 'scale'],
    });

    const posRow = rows.find((r) => r.spec.id === 'position')!;
    const scaleRow = rows.find((r) => r.spec.id === 'scale')!;
    // Position has only 2 sparse anchors -> not erasable
    expect(canEraseControlCurve(posRow, 0.04, TPF_30)).toBe(false);
    // Scale has untracked 5-key dense run -> erasable via dense detector
    expect(canEraseControlCurve(scaleRow, 0.04, TPF_30)).toBe(true);

    // Tracked baked segment also marks row erasable even when baked spacing is sparse (30 frames > 6-frame dense cutoff)
    const bakedPosTransform: ClipEffectComponentInfo = {
      componentIndex: 1,
      displayName: 'Transform',
      matchName: 'AE.ADBE Geometry2',
      mediaType: 'video',
      isIntrinsic: false,
      properties: [
        {
          paramIndex: 1,
          displayName: 'Position',
          kind: 'point2d',
          value: [0.6, 0.5],
          isTimeVarying: true,
          keyCount: 3,
          keyframes: [
            { ticks: '0', offsetRatio: 0, relSeconds: 0, value: [0.5, 0.5], interp: 0 },
            { ticks: String(TPF_30 * 30), offsetRatio: 0.25, relSeconds: 1, value: [0.6, 0.5], interp: 0 },
            { ticks: String(TPF_30 * 60), offsetRatio: 0.5, relSeconds: 2, value: [0.7, 0.5], interp: 0 },
          ],
        },
      ],
    };
    const bakedPosMeta: CurveSegmentMetaRecord = {
      key: 'clip-helpers-1:1:1',
      clipNodeId: 'clip-helpers-1',
      componentIndex: 1,
      paramIndex: 1,
      anchors: [
        { ticks: '0', value: [0.5, 0.5], interp: 0 },
        { ticks: String(TPF_30 * 60), value: [0.7, 0.5], interp: 0 },
      ],
      segments: {
        [makeCurveSegmentKey('0', String(TPF_30 * 60))]: {
          startTicks: '0',
          endTicks: String(TPF_30 * 60),
          curve: CURVE_PRESETS.easeInOut.curve,
          samples: 0,
          bakedSampleCount: 1,
          startValue: [0.5, 0.5],
          endValue: [0.7, 0.5],
        },
      },
      updatedAt: '2026-12-04T00:00:00.000Z',
    };
    const rowsWithMeta = buildTransformControlRows({
      clipEffectsState: {
        ...clipEffectsState,
        components: [bakedPosTransform],
      },
      activeTransform: bakedPosTransform,
      curveMetaByClip: { 'clip-helpers-1:1:1': bakedPosMeta },
    });
    const bakedPosRow = rowsWithMeta.find((r) => r.spec.id === 'position')!;
    expect(bakedPosRow.segments[0].isBaked).toBe(true);
    expect(canEraseControlCurve(bakedPosRow, 0.25, TPF_30)).toBe(true);
  });

  it('computes unified timeline pan+zoom viewport window math (center drag + anchored left/right handles)', () => {
    expect(normalizeTimelineWindow({ start: 0, end: 1 })).toEqual({ start: 0, end: 1 });
    expect(getTimelineWindowZoom({ start: 0, end: 1 })).toBe(1);

    // Inverted / NaN / sub-minimum spans normalize safely to MIN_TIMELINE_WINDOW_SPAN (8x zoom cap)
    expect(normalizeTimelineWindow({ start: 0.7, end: 0.3 })).toEqual({ start: 0.3, end: 0.7 });
    const clampedMin = normalizeTimelineWindow({ start: 0.5, end: 0.52 });
    expect(clampedMin.end - clampedMin.start).toBeCloseTo(MIN_TIMELINE_WINDOW_SPAN, 6);
    expect(getTimelineWindowZoom(clampedMin)).toBe(8);
    expect(normalizeTimelineWindow({ start: Number.NaN, end: Number.POSITIVE_INFINITY })).toEqual({
      start: 0,
      end: 1,
    });

    // Right handle drag zooms in/out anchored on left start edge
    const afterRightShrink = resizeTimelineWindowEnd({ start: 0.2, end: 1 }, -0.4);
    expect(afterRightShrink.start).toBeCloseTo(0.2, 6);
    expect(afterRightShrink.end).toBeCloseTo(0.6, 6);
    expect(getTimelineWindowZoom(afterRightShrink)).toBeCloseTo(2.5, 4);

    // Left handle drag zooms in/out anchored on right end edge and never crosses end - MIN_TIMELINE_WINDOW_SPAN
    const afterLeftShrink = resizeTimelineWindowStart(afterRightShrink, 0.15);
    expect(afterLeftShrink.start).toBeCloseTo(0.35, 6);
    expect(afterLeftShrink.end).toBeCloseTo(0.6, 6);
    expect(getTimelineWindowZoom(afterLeftShrink)).toBeCloseTo(4, 4);

    const overPullLeft = resizeTimelineWindowStart(afterLeftShrink, 0.5);
    expect(overPullLeft.end).toBeCloseTo(0.6, 6);
    expect(overPullLeft.start).toBeCloseTo(0.6 - MIN_TIMELINE_WINDOW_SPAN, 6);

    // Center body drag pans window horizontally while strictly preserving zoom span
    const pannedLeft = panTimelineWindow(afterLeftShrink, -0.2);
    expect(pannedLeft.start).toBeCloseTo(0.15, 6);
    expect(pannedLeft.end).toBeCloseTo(0.4, 6);

    const pannedPastZero = panTimelineWindow(pannedLeft, -0.5);
    expect(pannedPastZero.start).toBe(0);
    expect(pannedPastZero.end).toBeCloseTo(0.25, 6);

    const pannedPastOne = panTimelineWindow(pannedLeft, 2);
    expect(pannedPastOne.start).toBeCloseTo(0.75, 6);
    expect(pannedPastOne.end).toBe(1);

    // Track click centers zoomed viewport and revealRatioInTimelineWindow brings jumped keyframes into view
    const centered = panTimelineWindowToCenter({ start: 0, end: 0.25 }, 0.8);
    expect(centered.start).toBeCloseTo(0.675, 6);
    expect(centered.end).toBeCloseTo(0.925, 6);

    const revealedLeft = revealRatioInTimelineWindow({ start: 0.5, end: 0.9 }, 0.1);
    expect(revealedLeft.end - revealedLeft.start).toBeCloseTo(0.4, 6);
    expect(revealedLeft.start).toBeLessThanOrEqual(0.1);
    expect(revealedLeft.end).toBeGreaterThanOrEqual(0.1);

    const revealedRight = revealRatioInTimelineWindow({ start: 0.1, end: 0.5 }, 0.9);
    expect(revealedRight.end - revealedRight.start).toBeCloseTo(0.4, 6);
    expect(revealedRight.start).toBeLessThanOrEqual(0.9);
    expect(revealedRight.end).toBeGreaterThanOrEqual(0.9);

    expect(revealRatioInTimelineWindow({ start: 0, end: 1 }, 0.5)).toEqual({ start: 0, end: 1 });

    const alreadyVisible = revealRatioInTimelineWindow({ start: 0.2, end: 0.8 }, 0.5);
    expect(alreadyVisible).toEqual({ start: 0.2, end: 0.8 });
  });

  it('resolves prev/next keyframe navigation targets cleanly across empty, mid-segment, exact-key, and high-fps cases', () => {
    expect(
      resolveRowKeyframeNavigation({ anchors: [], keyAtPlayhead: null, playheadRatio: 0.5 }),
    ).toEqual({ prevAnchor: null, nextAnchor: null, atPlayhead: null });

    const anchors: ReconciledTransformKeyPoint[] = [
      { ticks: '0', offsetRatio: 0, clampedRatio: 0, outOfTrim: false, relSeconds: 0, value: 100, interp: 0 },
      { ticks: '100', offsetRatio: 0.5, clampedRatio: 0.5, outOfTrim: false, relSeconds: 1, value: 150, interp: 0 },
      { ticks: '200', offsetRatio: 1, clampedRatio: 1, outOfTrim: false, relSeconds: 2, value: 100, interp: 0 },
    ];

    // Playhead snapped on first keyframe -> prev disabled, next is second keyframe
    expect(
      resolveRowKeyframeNavigation({ anchors, keyAtPlayhead: anchors[0], playheadRatio: 0.002 }),
    ).toEqual({ prevAnchor: null, nextAnchor: anchors[1], atPlayhead: anchors[0] });

    // Playhead between first and second keyframe -> prev is first, next is second
    expect(
      resolveRowKeyframeNavigation({ anchors, keyAtPlayhead: null, playheadRatio: 0.25 }),
    ).toEqual({ prevAnchor: anchors[0], nextAnchor: anchors[1], atPlayhead: null });

    // Playhead snapped on middle keyframe -> prev is first, next is third
    expect(
      resolveRowKeyframeNavigation({ anchors, keyAtPlayhead: anchors[1], playheadRatio: 0.5 }),
    ).toEqual({ prevAnchor: anchors[0], nextAnchor: anchors[2], atPlayhead: anchors[1] });

    // Playhead snapped on last keyframe -> prev is second, next disabled
    expect(
      resolveRowKeyframeNavigation({ anchors, keyAtPlayhead: anchors[2], playheadRatio: 1 }),
    ).toEqual({ prevAnchor: anchors[1], nextAnchor: null, atPlayhead: anchors[2] });

    // High-fps long clip where adjacent keyframes are 5.5e-5 apart (< 1e-4, > 1e-6)
    const denseLongClipAnchors: ReconciledTransformKeyPoint[] = [
      { ticks: '10', offsetRatio: 0.2, clampedRatio: 0.2, outOfTrim: false, relSeconds: 120, value: 0, interp: 0 },
      { ticks: '20', offsetRatio: 0.200055, clampedRatio: 0.200055, outOfTrim: false, relSeconds: 120.03, value: 45, interp: 0 },
    ];
    expect(
      resolveRowKeyframeNavigation({
        anchors: denseLongClipAnchors,
        keyAtPlayhead: denseLongClipAnchors[0],
        playheadRatio: 0.2,
      }),
    ).toEqual({
      prevAnchor: null,
      nextAnchor: denseLongClipAnchors[1],
      atPlayhead: denseLongClipAnchors[0],
    });
  });

  it('collapses 32-key untracked Smoothify runs in buildTransformControlRows, normalizes layout prefs, and resolves 2D marquee multi-property selections', () => {
    const dense32 = (baseVal: number) =>
      Array.from({ length: 32 }, (_, i) => ({
        ticks: String(TPF_30 * i),
        offsetRatio: i / 120,
        relSeconds: i / 30,
        value: baseVal + i,
        interp: 0,
      }));
    const clipState: ClipEffectsSelectionState = {
      hasSequence: true,
      clipNodeId: 'clip-smoothify',
      clipName: 'Zoom',
      mediaType: 'video',
      durationSeconds: 4,
      fps: 30,
      ticksPerFrame: TPF_30,
      playheadRatio: 0.1,
      components: [
        {
          componentIndex: 1,
          displayName: 'Transform',
          matchName: 'AE.ADBE Geometry2',
          mediaType: 'video',
          isIntrinsic: false,
          properties: [
            {
              paramIndex: 1,
              displayName: 'Position',
              kind: 'point2d',
              value: [0.5, 0.5],
              isTimeVarying: true,
              keyCount: 32,
              keyframes: dense32(0).map((k, idx) => ({ ...k, value: [0.5 + idx * 0.005, 0.5] })),
            },
            {
              paramIndex: 3,
              displayName: 'Scale Height',
              kind: 'number',
              value: 150,
              isTimeVarying: true,
              keyCount: 32,
              keyframes: dense32(100),
            },
          ],
        },
      ],
    };

    const rows = buildTransformControlRows({
      clipEffectsState: clipState,
      activeTransform: clipState.components[0],
      curveMetaByClip: {},
    });
    const posRow = rows.find((r) => r.spec.id === 'position')!;
    const scaleRow = rows.find((r) => r.spec.id === 'scale')!;
    expect(posRow.anchors).toHaveLength(2);
    expect(posRow.segments[0].isExternalDense).toBe(true);
    expect(posRow.segments[0].isBaked).toBe(true);
    expect(scaleRow.anchors).toHaveLength(2);
    expect(scaleRow.segments[0].isExternalDense).toBe(true);

    // Layout prefs normalization & clamping
    expect(normalizeCurvesLayoutPrefs(null)).toEqual(DEFAULT_CURVES_LAYOUT_PREFS);
    expect(normalizeCurvesLayoutPrefs({ paneOrder: ['editor', 'editor'], splitRatio: 9, inspectorRatio: -1, layoutMode: 'bogus' })).toEqual({
      paneOrder: ['inspector', 'editor'],
      splitRatio: 0.8,
      inspectorRatio: 0.26,
      layoutMode: 'split',
      layoutVersion: 2,
    });
    // old shipped defaults were never customised: upgrade them to the wider timeline defaults
    expect(
      normalizeCurvesLayoutPrefs({ paneOrder: ['editor', 'inspector'], splitRatio: 0.54, inspectorRatio: 0.56, layoutMode: 'stacked' }),
    ).toEqual({
      paneOrder: ['editor', 'inspector'],
      splitRatio: DEFAULT_CURVES_LAYOUT_PREFS.splitRatio,
      inspectorRatio: DEFAULT_CURVES_LAYOUT_PREFS.inspectorRatio,
      layoutMode: 'stacked',
      layoutVersion: 2,
    });
    // once the marker is stored the old default values are a real choice and are never rewritten again
    expect(
      normalizeCurvesLayoutPrefs({ splitRatio: 0.54, inspectorRatio: 0.56, layoutVersion: 2 }),
    ).toMatchObject({ splitRatio: 0.54, inspectorRatio: 0.56, layoutVersion: 2 });
    // a value the user really chose is kept
    expect(normalizeCurvesLayoutPrefs({ splitRatio: 0.54, inspectorRatio: 0.5 }).inspectorRatio).toBe(0.5);
    // the timeline column gets more room than the parameter column by default
    expect(DEFAULT_CURVES_LAYOUT_PREFS.inspectorRatio).toBeLessThan(0.5);
    expect(normalizeCurvesLayoutPrefs({ paneOrder: ['editor', 'inspector'], splitRatio: 0.4, inspectorRatio: 0.65, layoutMode: 'stacked' })).toEqual({
      paneOrder: ['editor', 'inspector'],
      splitRatio: 0.4,
      inspectorRatio: 0.65,
      layoutMode: 'stacked',
      layoutVersion: 2,
    });
    expect(clampSplitRatio(0.1)).toBe(0.28);
    expect(clampInspectorRatio(0.95)).toBe(0.76);

    // Marquee rectangle sweeping Position & Scale rows encloses both lanes and returns multi-target selection
    const marqueeResult = computeMarqueeSelectedAnchors({
      rect: { startX: 40, startY: 30, currentX: 120, currentY: 80 },
      timelineWidth: 300,
      lanes: [
        { controlId: 'position', top: 26, bottom: 54, anchors: posRow.anchors },
        { controlId: 'scale', top: 54, bottom: 82, anchors: scaleRow.anchors },
        { controlId: 'rotation', top: 82, bottom: 110, anchors: [] },
      ],
    });
    expect(marqueeResult.controlIds).toEqual(['position', 'scale']);
    expect(marqueeResult.anchorTicksByControl.position).toEqual([String(TPF_30 * 31)]);
    expect(marqueeResult.anchorTicksByControl.scale).toEqual([String(TPF_30 * 31)]);
    expect(marqueeResult.primaryControlId).toBe('position');
  });

  it('zooms timeline anchored on playhead needle across wheel steps and panzoom edge handle drags', () => {
    // 1. Zooming in from 1x keeps the playhead needle at its exact horizontal fraction
    const step1 = zoomTimelineWindowAtAnchor({ start: 0, end: 1 }, 2, 0.72);
    expect(step1.end - step1.start).toBeCloseTo(0.5, 6);
    expect((0.72 - step1.start) / (step1.end - step1.start)).toBeCloseTo(0.72, 6);

    const step2 = zoomTimelineWindowAtAnchor(step1, 2, 0.72);
    expect(step2.end - step2.start).toBeCloseTo(0.25, 6);
    expect((0.72 - step2.start) / (step2.end - step2.start)).toBeCloseTo(0.72, 6);

    // Zooming out from zoomed state restores full 1x cleanly
    const zoomedOut = zoomTimelineWindowAtAnchor(step2, 0.1, 0.72);
    expect(zoomedOut).toEqual({ start: 0, end: 1 });

    // 2. When playhead needle is offscreen, zooming IN centers straight onto the needle
    const focused = zoomTimelineWindowAtAnchor({ start: 0.05, end: 0.35 }, 1.5, 0.8);
    expect(focused.start).toBeLessThan(0.8);
    expect(focused.end).toBeGreaterThan(0.8);
    expect((focused.start + focused.end) / 2).toBeCloseTo(0.8, 5);

    // Zooming OUT when offscreen widens from current center cleanly without teleporting
    const widened = zoomTimelineWindowAtAnchor({ start: 0.1, end: 0.3 }, 0.5, 0.8);
    expect((widened.start + widened.end) / 2).toBeCloseTo(0.2, 5);
    expect(widened.end - widened.start).toBeCloseTo(0.4, 5);

    // 3. Anchored edge handle drag keeps dragged edge under pointer AND needle pinned proportionally
    const rightAnchored = resizeTimelineWindowEdgeAnchored({ start: 0, end: 1 }, 'end', -0.15, 0.7);
    expect(rightAnchored.end).toBeCloseTo(0.85, 6);
    expect(rightAnchored.start).toBeCloseTo(0.35, 6);
    expect((0.7 - rightAnchored.start) / (rightAnchored.end - rightAnchored.start)).toBeCloseTo(0.7, 6);

    const leftAnchored = resizeTimelineWindowEdgeAnchored({ start: 0, end: 1 }, 'start', 0.35, 0.7);
    expect(leftAnchored.start).toBeCloseTo(0.35, 6);
    expect(leftAnchored.end).toBeCloseTo(0.85, 6);
    expect((0.7 - leftAnchored.start) / (leftAnchored.end - leftAnchored.start)).toBeCloseTo(0.7, 6);

    // Pulling past the needle clamps safely around the needle at 8x max zoom instead of hiding it
    const maxZoomed = resizeTimelineWindowEdgeAnchored({ start: 0, end: 1 }, 'end', -0.95, 0.7);
    expect(maxZoomed.end - maxZoomed.start).toBeCloseTo(MIN_TIMELINE_WINDOW_SPAN, 6);
    expect(maxZoomed.start).toBeLessThan(0.7);
    expect(maxZoomed.end).toBeGreaterThan(0.7);

    // Falling back when needle sits outside zoomed window uses single-edge behavior
    const outsideFallback = resizeTimelineWindowEdgeAnchored({ start: 0.4, end: 0.9 }, 'end', -0.2, 0.1);
    expect(outsideFallback.start).toBeCloseTo(0.4, 6);
    expect(outsideFallback.end).toBeCloseTo(0.7, 6);
  });
});

describe('fitTimelineWindowToRatios', () => {
  it('frames the first to the last keyframe with padding', () => {
    const win = fitTimelineWindowToRatios([0.2, 0.3, 0.4]);
    expect(win.start).toBeLessThan(0.2);
    expect(win.end).toBeGreaterThan(0.4);
    expect(win.end - win.start).toBeLessThan(0.5);
  });

  it('falls back to the whole clip with fewer than two keys or when they already span most of it', () => {
    expect(fitTimelineWindowToRatios([])).toEqual({ start: 0, end: 1 });
    expect(fitTimelineWindowToRatios([0.5])).toEqual({ start: 0, end: 1 });
    expect(fitTimelineWindowToRatios([0.02, 0.98])).toEqual({ start: 0, end: 1 });
  });

  it('never zooms in past the minimum window and stays inside the clip', () => {
    const tight = fitTimelineWindowToRatios([0.5, 0.505]);
    expect(tight.end - tight.start).toBeGreaterThanOrEqual(0.125 - 1e-9);
    const edge = fitTimelineWindowToRatios([0, 0.05]);
    expect(edge.start).toBe(0);
    expect(edge.end).toBeLessThanOrEqual(1);
    const late = fitTimelineWindowToRatios([0.95, 1]);
    expect(late.end).toBe(1);
    expect(late.start).toBeGreaterThanOrEqual(0);
  });

  it('ignores non-finite values', () => {
    expect(fitTimelineWindowToRatios([Number.NaN, 0.3, 0.4, Number.POSITIVE_INFINITY]).end).toBeLessThanOrEqual(1);
  });
});

describe('Curves pane columns', () => {
  const prefs = { ...DEFAULT_CURVES_LAYOUT_PREFS, splitRatio: 0.5044, inspectorRatio: 0.4828 };
  const sum = (a: string, b: string) => parseFloat(a) + parseFloat(b);

  it('uses fr values that fill the panel even when one column is at its minimum', () => {
    const cols = curvesColumnVars(prefs);
    const inner = timelineColumnVars(prefs);
    expect(sum(cols['--curves-col-a'], cols['--curves-col-b'])).toBeCloseTo(100);
    expect(sum(inner['--curves-inspector-fr'], inner['--curves-timeline-fr'])).toBeCloseTo(100);
  });

  it('keeps the width and the minimum of each pane when they are swapped', () => {
    const before = curvesColumnVars(prefs);
    const swapped = swapCurvesPanes(prefs);
    const after = curvesColumnVars(swapped);
    expect(swapped.paneOrder).toEqual(['editor', 'inspector']);
    expect(after['--curves-col-a']).toBe(before['--curves-col-b']);
    expect(after['--curves-min-a']).toBe(before['--curves-min-b']);
    expect(after['--curves-min-b']).toBe(before['--curves-min-a']);
    expect(swapCurvesPanes(swapped)).toEqual(prefs);
  });
});
