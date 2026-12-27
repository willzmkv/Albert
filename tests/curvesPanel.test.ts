import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/client/state/useAlbertStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/client/state/useAlbertStore')>();
  const wrappedStore = ((selector?: (s: unknown) => unknown) => {
    const st = actual.useAlbertStore.getState();
    return typeof selector === 'function' ? selector(st) : st;
  }) as typeof actual.useAlbertStore;
  Object.assign(wrappedStore, actual.useAlbertStore);
  return {
    ...actual,
    useAlbertStore: wrappedStore,
  };
});

import { bakeCurveSegment, CURVE_PRESETS, TICKS_PER_SECOND } from '../src/shared/curvesMath';
import { makeCurveSegmentKey } from '../src/shared/curvesTransform';
import type {
  ClipEffectComponentInfo,
  ClipEffectsSelectionState,
  CurveSegmentMetaRecord,
  SavedCurvePreset,
} from '../src/shared/types';
import { useAlbertStore } from '../src/client/state/useAlbertStore';
import { CurvesPanel } from '../src/client/components/CurvesPanel';

describe('CurvesPanel renderToStaticMarkup states', () => {
  const TPF_30 = Math.round(TICKS_PER_SECOND / 30);
  let prevLanguageConfig: ReturnType<typeof useAlbertStore.getState>['config'] | null = null;

  beforeEach(() => {
    prevLanguageConfig = useAlbertStore.getState().config;
    useAlbertStore.setState({
      config: { ...prevLanguageConfig, language: 'pt-BR' },
    });
  });

  afterEach(() => {
    if (prevLanguageConfig) {
      useAlbertStore.setState({ config: prevLanguageConfig });
      prevLanguageConfig = null;
    }
  });

  function snapshotStore() {
    const s = useAlbertStore.getState();
    return {
      activeTab: s.activeTab,
      clipEffectsState: s.clipEffectsState,
      curvePresets: s.curvePresets,
      curveMetaByClip: s.curveMetaByClip,
      selectedTransformByClip: s.selectedTransformByClip,
      previewingCurveSegment: s.previewingCurveSegment,
      curveStatusReadout: s.curveStatusReadout,
    };
  }

  function restoreStore(prev: ReturnType<typeof snapshotStore>) {
    useAlbertStore.setState(prev);
  }

  it('renders clean empty state when no clip is selected and audio fallback when audio clip is selected', () => {
    const prev = snapshotStore();
    try {
      useAlbertStore.setState({
        activeTab: 'curves',
        clipEffectsState: null,
        curvePresets: [],
        curveMetaByClip: {},
        selectedTransformByClip: {},
        previewingCurveSegment: false,
      });

      const emptyHtml = renderToStaticMarkup(React.createElement(CurvesPanel));
      expect(emptyHtml).toContain('Nenhum clipe selecionado');
      expect(emptyHtml).toContain('00:00:00:00');

      useAlbertStore.setState({
        clipEffectsState: {
          hasSequence: true,
          clipNodeId: 'audio-1',
          clipName: 'BGM.wav',
          trackLabel: 'A1',
          mediaType: 'audio',
          durationSeconds: 10,
          fps: 30,
          playheadRatio: 0.2,
          playheadSequenceTimecode: '00:00:02:00',
          components: [],
        },
      });

      const audioHtml = renderToStaticMarkup(React.createElement(CurvesPanel));
      expect(audioHtml).toContain('Clip: BGM.wav · A1');
      expect(audioHtml).toContain('00:00:02:00');
      expect(audioHtml).toContain('Clipe de áudio');
    } finally {
      restoreStore(prev);
    }
  });

  it('renders clip header, 4 Transform rows, baked keyframes 2 -> 3 segment, custom curvePresets, and Motion menu', () => {
    const prev = snapshotStore();
    try {
      const t0 = 0;
      const t1 = TPF_30 * 30;
      const t2 = TPF_30 * 90;
      const overshootCurve = CURVE_PRESETS.overshoot.curve;
      const baked = bakeCurveSegment({
        startTicks: t1,
        endTicks: t2,
        startValue: 100,
        endValue: 160,
        curve: overshootCurve,
        samples: 18,
        ticksPerFrame: TPF_30,
      });

      const scaleKfs = [
        { ticks: String(t0), offsetRatio: 0, relSeconds: 0, value: 90, interp: 0 },
        { ticks: String(t1), offsetRatio: 1 / 3, relSeconds: 1, value: 100, interp: 0 },
        ...baked.map((s) => ({
          ticks: String(s.ticks),
          offsetRatio: s.ticks / t2,
          relSeconds: s.ticks / TICKS_PER_SECOND,
          value: s.value,
          interp: 0,
        })),
        { ticks: String(t2), offsetRatio: 1, relSeconds: 3, value: 160, interp: 0 },
      ];

      const tr1: ClipEffectComponentInfo = {
        componentIndex: 1,
        displayName: 'Transform',
        matchName: 'AE.ADBE Geometry2',
        mediaType: 'video',
        isIntrinsic: false,
        properties: [
          { paramIndex: 1, displayName: 'Position', kind: 'point2d', value: [0.5, 0.5], isTimeVarying: false, keyCount: 0 },
          { paramIndex: 2, displayName: 'Uniform Scale', kind: 'boolean', value: true, isTimeVarying: false, keyCount: 0 },
          { paramIndex: 3, displayName: 'Scale Height', kind: 'number', value: 120, isTimeVarying: true, keyCount: scaleKfs.length, keyframes: scaleKfs },
          { paramIndex: 7, displayName: 'Rotation', kind: 'number', value: 12.5, isTimeVarying: false, keyCount: 0 },
          { paramIndex: 8, displayName: 'Opacity', kind: 'number', value: 80, isTimeVarying: false, keyCount: 0 },
        ],
      };

      const tr2: ClipEffectComponentInfo = {
        ...tr1,
        componentIndex: 2,
      };

      const clipState: ClipEffectsSelectionState = {
        hasSequence: true,
        clipNodeId: 'clip-render-1',
        clipName: 'Video.mp4',
        trackLabel: 'V1',
        mediaType: 'video',
        durationSeconds: 3,
        fps: 30,
        playheadRatio: 0.65,
        playheadSequenceTimecode: '00:00:12:15',
        sequenceWidth: 1920,
        sequenceHeight: 1080,
        components: [
          {
            componentIndex: 0,
            displayName: 'Motion',
            matchName: 'AE.ADBE Motion',
            mediaType: 'video',
            isIntrinsic: true,
            properties: [],
          },
          tr1,
          tr2,
        ],
      };

      const metaKey = 'clip-render-1:1:3';
      const meta: Record<string, CurveSegmentMetaRecord> = {
        [metaKey]: {
          key: metaKey,
          clipNodeId: 'clip-render-1',
          componentIndex: 1,
          paramIndex: 3,
          anchors: [
            { ticks: String(t0), value: 90, interp: 0 },
            { ticks: String(t1), value: 100, interp: 0 },
            { ticks: String(t2), value: 160, interp: 0 },
          ],
          segments: {
            [makeCurveSegmentKey(t1, t2)]: {
              startTicks: String(t1),
              endTicks: String(t2),
              curve: overshootCurve,
              samples: 18,
              bakedSampleCount: baked.length,
              startValue: 100,
              endValue: 160,
            },
          },
          updatedAt: '2026-12-04T00:00:00.000Z',
        },
      };

      const customPresets: SavedCurvePreset[] = [
        {
          id: 'custom-whip',
          name: 'Whip',
          curve: [0.16, 1, 0.3, 1],
          createdAt: '2026-12-04T00:00:00.000Z',
        },
      ];

      useAlbertStore.setState({
        activeTab: 'curves',
        clipEffectsState: clipState,
        selectedTransformByClip: { 'clip-render-1': 1 },
        curveMetaByClip: meta,
        curvePresets: customPresets,
        previewingCurveSegment: false,
      });

      const html = renderToStaticMarkup(
        React.createElement(CurvesPanel, {
          initialMotionMenuOpen: true,
          initialCoordsOpen: true,
          initialAddingPreset: true,
        }),
      );

      // Header clip/track + timecode
      expect(html).toContain('Clip: Video.mp4 · V1');
      expect(html).toContain('00:00:12:15');

      // Motion menu popover with multiple Transforms + "+ Novo Transform"
      expect(html).toContain('Transform #1');
      expect(html).toContain('Transform #2');
      expect(html).toContain('+ Novo Transform');

      // 4 rows & formatted pill values
      expect(html).toContain('Position');
      expect(html).toContain('Scale');
      expect(html).toContain('Rotation');
      expect(html).toContain('Opacity');
      expect(html).toContain('value="960"');
      expect(html).toContain('value="540"');
      expect(html).toContain('value="120"');
      expect(html).toContain('value="12,5°"');
      expect(html).toContain('value="80%"');

      // Contextual segment bar focused on Scale keyframes 2 -> 3
      expect(html).toContain('Scale · keyframes 2 → 3');

      // Coords & samples popover uses buffered decimal text inputs and Auto frame-by-frame mode by default
      expect(html).toContain('Amostras: Frame a frame (Auto)');
      expect(html).toContain('>Auto<');
      expect(html).toContain('min="8" max="120"');
      expect(html).toContain('class="curves-coord-input"');
      expect(html).toContain('inputMode="decimal"');

      // Presets grid: built-in + custom preset + inline add form
      expect(html).toContain('Ease');
      expect(html).toContain('Out');
      expect(html).toContain('In');
      expect(html).toContain('Snappy');
      expect(html).toContain('Overshoot');
      expect(html).toContain('Whip');
      expect(html).toContain('Nome...');
      expect(html).toContain('Salvar');

      // Footer buttons inside .curves-footer-actions
      expect(html).toContain('Pré-visualizar');
      expect(html).toContain('Aplicar curva');
      expect(html).toContain('class="curves-footer-actions"');

      // Semantic split panes + center divider inside .curves-scroll-body
      const scrollIdx = html.indexOf('class="curves-scroll-body"');
      const motionPaneIdx = html.indexOf('class="curves-pane curves-pane-motion"');
      const timelineIdx = html.indexOf('class="curves-timeline-grid');
      const dividerIdx = html.indexOf('class="curves-pane-divider"');
      const editorPaneIdx = html.indexOf('class="curves-pane curves-pane-editor"');
      const segmentHeaderIdx = html.indexOf('class="curves-segment-bar-header"');
      const canvasCardIdx = html.indexOf('class="curves-canvas-card"');
      const presetsIdx = html.indexOf('class="curves-presets-section"');
      const footerIdx = html.indexOf('class="curves-footer"');
      const footerActionsIdx = html.indexOf('class="curves-footer-actions"');

      expect(scrollIdx).toBeGreaterThan(-1);
      expect(motionPaneIdx).toBeGreaterThan(scrollIdx);
      expect(timelineIdx).toBeGreaterThan(motionPaneIdx);
      expect(dividerIdx).toBeGreaterThan(timelineIdx);
      expect(editorPaneIdx).toBeGreaterThan(dividerIdx);
      expect(segmentHeaderIdx).toBeGreaterThan(editorPaneIdx);
      expect(canvasCardIdx).toBeGreaterThan(segmentHeaderIdx);
      expect(presetsIdx).toBeGreaterThan(canvasCardIdx);
      expect(footerIdx).toBeGreaterThan(presetsIdx);
      expect(footerActionsIdx).toBeGreaterThan(footerIdx);

      // Etapa 6 Effect Controls inspector & unified pan/zoom bar
      expect(html).toContain('class="curves-inspector-header"');
      expect(html).toContain('class="ec-fx-badge"');
      expect(html).toContain('class="curves-global-reset-btn"');
      expect(html).toContain('class="curves-pill-input curves-pill-coord');
      expect(html).toContain('class="curves-kf-nav-group"');
      expect(html).toContain('aria-label="Keyframe anterior de Scale"');
      expect(html).toContain('aria-label="Alternar keyframe de Scale no playhead"');
      expect(html).toContain('aria-label="Próximo keyframe de Scale"');
      expect(html).toContain('class="curves-panzoom-bar');
      expect(html).toContain('class="curves-panzoom-track"');
      expect(html).toContain('class="curves-panzoom-thumb"');
      expect(html).toContain('curves-panzoom-handle-left');
      expect(html).toContain('curves-panzoom-handle-right');
      expect(html).not.toContain('curves-zoom-slider');
      expect(html).not.toContain('curves-motion-bar');

      // Scale has keyframes at t0 (0), t1 (1/3), t2 (1) and playhead is 0.65 -> both prev & next enabled on Scale, disabled on Position
      const btnTag = (label: string) =>
        html.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>`))?.[0] ?? '';
      expect(btnTag('Keyframe anterior de Scale')).not.toContain('disabled');
      expect(btnTag('Próximo keyframe de Scale')).not.toContain('disabled');
      expect(btnTag('Keyframe anterior de Position')).toContain('disabled=""');
      expect(btnTag('Próximo keyframe de Position')).toContain('disabled=""');
      expect(btnTag('Resetar efeito Transform')).not.toContain('disabled');

      // Ensure no HTML5 draggable="true" leaks into interactive timeline elements
      expect(html).not.toContain('draggable="true"');

      // Emerald handles present on Bezier SVG
      expect(html).toContain('fill="#34d399"');
      expect(html).toContain('fill="#2dd4bf"');
    } finally {
      restoreStore(prev);
    }
  });

  it('renders neutral Premiere defaults when video clip has no Transform yet and toggles Parar when previewing', () => {
    const prev = snapshotStore();
    try {
      useAlbertStore.setState({
        activeTab: 'curves',
        clipEffectsState: {
          hasSequence: true,
          clipNodeId: 'clip-neutral',
          clipName: 'RawShot.mov',
          trackLabel: 'V2',
          mediaType: 'video',
          durationSeconds: 5,
          fps: 24,
          playheadRatio: 0,
          playheadSequenceTimecode: '00:01:00:00',
          sequenceWidth: 1920,
          sequenceHeight: 1080,
          components: [],
        },
        selectedTransformByClip: {},
        curveMetaByClip: {},
        curvePresets: [],
        previewingCurveSegment: true,
      });

      const html = renderToStaticMarkup(React.createElement(CurvesPanel));
      expect(html).toContain('Clip: RawShot.mov · V2');
      expect(html).toContain('00:01:00:00');
      expect(html).toContain('value="960"');
      expect(html).toContain('value="540"');
      expect(html).toContain('value="100"');
      expect(html).toContain('value="0,0°"');
      expect(html).toContain('value="100%"');
      expect(html).toContain('Position · sem keyframes');
      expect(html).toContain('Parar');
      const globalResetTag =
        html.match(/<button[^>]*aria-label="Resetar efeito Transform"[^>]*>/)?.[0] ?? '';
      expect(globalResetTag).toContain('disabled=""');
    } finally {
      restoreStore(prev);
    }
  });

  it('keeps CurvesPanel rendering cleanly across clip switches and error states without stale pill values', () => {
    const prev = snapshotStore();
    try {
      useAlbertStore.setState({
        activeTab: 'curves',
        errorMessage: 'Host error test',
        clipEffectsState: {
          hasSequence: true,
          clipNodeId: 'clip-a',
          clipName: 'ClipA.mp4',
          trackLabel: 'V1',
          mediaType: 'video',
          durationSeconds: 3,
          fps: 30,
          playheadRatio: 0,
          sequenceWidth: 1920,
          sequenceHeight: 1080,
          components: [],
        },
        selectedTransformByClip: {},
        curveMetaByClip: {},
        curvePresets: [],
        previewingCurveSegment: false,
      });
      const htmlA = renderToStaticMarkup(React.createElement(CurvesPanel));
      expect(htmlA).toContain('Clip: ClipA.mp4 · V1');
      expect(htmlA).toContain('value="100"');

      useAlbertStore.setState({
        errorMessage: null,
        clipEffectsState: {
          hasSequence: true,
          clipNodeId: 'clip-b',
          clipName: 'ClipB.mp4',
          trackLabel: 'V2',
          mediaType: 'video',
          durationSeconds: 4,
          fps: 30,
          playheadRatio: 0,
          sequenceWidth: 1920,
          sequenceHeight: 1080,
          components: [
            {
              componentIndex: 1,
              displayName: 'Transform',
              matchName: 'AE.ADBE Geometry2',
              mediaType: 'video',
              isIntrinsic: false,
              properties: [
                { paramIndex: 3, displayName: 'Scale Height', kind: 'number', value: 145, isTimeVarying: false, keyCount: 0 },
              ],
            },
          ],
        },
      });
      const htmlB = renderToStaticMarkup(React.createElement(CurvesPanel));
      expect(htmlB).toContain('Clip: ClipB.mp4 · V2');
      expect(htmlB).toContain('value="145"');
    } finally {
      useAlbertStore.setState({ errorMessage: null });
      restoreStore(prev);
    }
  });

  it('orders @container albert-shell breakpoints descending in theme.css so <=300px overrides <=360px', () => {
    const css = fs.readFileSync(
      path.resolve(__dirname, '../src/client/styles/theme.css'),
      'utf8',
    );
    const idx560 = css.indexOf('@container albert-shell (max-width: 560px)');
    const idx470 = css.indexOf('@container albert-shell (max-width: 470px)');
    const idx390 = css.indexOf('@container albert-shell (max-width: 390px)');
    const idx360 = css.indexOf('@container albert-shell (max-width: 360px)');
    const idx310 = css.indexOf('@container albert-shell (max-width: 310px)');
    const idx300 = css.indexOf('@container albert-shell (max-width: 300px)');

    expect(idx560).toBeGreaterThan(-1);
    expect(idx470).toBeGreaterThan(idx560);
    expect(idx390).toBeGreaterThan(idx470);
    expect(idx310).toBeGreaterThan(idx390);
    expect(idx360).toBeGreaterThan(idx310);
    expect(idx300).toBeGreaterThan(idx360);
  });

  it('defines resizable, swappable split layout CSS and full-height Effect Controls table rules', () => {
    const css = fs.readFileSync(
      path.resolve(__dirname, '../src/client/styles/theme.css'),
      'utf8',
    );

    const min640Idx = css.indexOf('@container albert-shell (min-width: 640px)');
    const max560Idx = css.indexOf('@container albert-shell (max-width: 560px)');
    expect(min640Idx).toBeGreaterThan(-1);
    expect(min640Idx).toBeLessThan(max560Idx);

    const wideBlock = css.slice(min640Idx, max560Idx);
    expect(wideBlock).toContain('.curves-root:not(.curves-stacked):not(.curves-narrow) .curves-scroll-body');
    expect(wideBlock).toContain('grid-template-columns: minmax(var(--curves-min-a, 240px), var(--curves-col-a, 64fr)) 6px minmax(var(--curves-min-b, 180px), var(--curves-col-b, 36fr))');
    expect(wideBlock).toContain('.curves-pane-motion');
    expect(wideBlock).toContain('.curves-pane-divider');
    expect(wideBlock).toContain('display: flex');
    expect(wideBlock).toContain('.curves-pane-editor');

    // Effect Controls inspector table, resizable column splitter, marquee selection, checkable pills & presets
    expect(css).toContain('.curves-pane-header');
    expect(css).toContain('.curves-inspector-header');
    expect(css).toContain('.curves-inspector-splitter');
    expect(css).toContain('grid-template-columns: 15px minmax(42px, 1fr) 66px 36px 15px');
    expect(css).toContain('.curves-marquee-box');
    expect(css).toContain('.curves-lanes-backdrop');
    expect(css).toContain('.curves-kf-nav-group');
    expect(css).toContain('.curves-panzoom-bar');
    expect(css).toContain('.curves-panzoom-handle');
    expect(css).toContain('.curves-target-pill::before');
    expect(css).toContain('grid-template-columns: repeat(auto-fill, minmax(56px, 1fr))');
    expect(css).not.toContain('.curves-zoom-slider');

    // Base narrow stacked defaults & balanced canvas card
    const baseDividerIdx = css.indexOf('.curves-pane-divider {');
    expect(baseDividerIdx).toBeGreaterThan(-1);
    expect(baseDividerIdx).toBeLessThan(min640Idx);
    expect(css.slice(baseDividerIdx, baseDividerIdx + 80)).toContain('display: none');

    const canvasCardIdx = css.indexOf('.curves-canvas-card {');
    expect(canvasCardIdx).toBeGreaterThan(-1);
    expect(css.slice(canvasCardIdx, canvasCardIdx + 360)).toContain('min-height: 0');

    // Chromium 88 / CEP 11 fallbacks (class + @media) for wide and narrow responsiveness
    expect(css).toContain('.curves-root.curves-wide:not(.curves-stacked) .curves-scroll-body');
    expect(css).toContain('.curves-root.curves-compact-360 .curves-timeline-grid');
    expect(css).toContain('.curves-root.curves-compact-300 .curves-timeline-grid');
    expect(css).toContain('@media (min-width: 640px)');
    const media360Idx = css.indexOf('@media (max-width: 360px)');
    const media300Idx = css.indexOf('@media (max-width: 300px)');
    expect(media360Idx).toBeGreaterThan(-1);
    expect(media300Idx).toBeGreaterThan(media360Idx);
    expect(css.slice(media300Idx)).toContain('grid-template-columns: minmax(169px, 1.75fr) minmax(55px, 1fr)');
    expect(css.slice(media300Idx)).toContain('.curves-control-row');
    expect(css.slice(media300Idx)).toContain('.curves-pill-input.curves-pill-coord');
  });

  it('renders multi-property target pills, Trash2 erase button (sparse disabled vs dense enabled), and removes moving dot & vertical rail preview', () => {
    const prev = snapshotStore();
    try {
      const denseScaleKeys = Array.from({ length: 10 }, (_, i) => ({
        ticks: String(TPF_30 * i),
        offsetRatio: i / 60,
        relSeconds: i / 30,
        value: 100 + i * 3,
        interp: 0,
      }));

      // 1) Multiple animated properties (Position sparse 2 keys + Scale dense 10 keys)
      useAlbertStore.setState({
        activeTab: 'curves',
        selectedTransformByClip: { 'clip-multi-ui': 1 },
        curveMetaByClip: {},
        curvePresets: [],
        clipEffectsState: {
          hasSequence: true,
          clipNodeId: 'clip-multi-ui',
          clipName: 'MultiUI.mp4',
          trackLabel: 'V1',
          mediaType: 'video',
          durationSeconds: 2,
          fps: 30,
          ticksPerFrame: TPF_30,
          playheadRatio: 0.05,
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
                  keyCount: 2,
                  keyframes: [
                    { ticks: '0', offsetRatio: 0, relSeconds: 0, value: [0.5, 0.5], interp: 0 },
                    { ticks: String(TPF_30 * 30), offsetRatio: 0.5, relSeconds: 1, value: [0.7, 0.5], interp: 0 },
                  ],
                },
                {
                  paramIndex: 3,
                  displayName: 'Scale Height',
                  kind: 'number',
                  value: 112,
                  isTimeVarying: true,
                  keyCount: denseScaleKeys.length,
                  keyframes: denseScaleKeys,
                },
              ],
            },
          ],
        },
      });

      const multiHtml = renderToStaticMarkup(React.createElement(CurvesPanel));
      // Target toggle pills rendered for Position + Scale + Todas
      expect(multiHtml).toContain('class="curves-target-pills"');
      expect(multiHtml).toContain('>Position</button>');
      expect(multiHtml).toContain('>Scale</button>');
      expect(multiHtml).toContain('>Todas</button>');

      // Moving dot, vertical motion rail, and visual Play/Pause toggle are completely removed
      expect(multiHtml).not.toContain('Reproduzir prévia');
      expect(multiHtml).not.toContain('Pausar prévia');
      expect(multiHtml).not.toContain('rgba(255,255,255,0.14)');
      expect(multiHtml).not.toContain('r="3.8"');
      expect(multiHtml).not.toContain('r="3.5"');

      // Active control defaults to Position (sparse 2 keys) -> Trash2 erase button present and disabled
      expect(multiHtml).toContain('curves-erase-btn');
      expect(multiHtml).toMatch(/class="icon-btn curves-seg-icon-btn curves-erase-btn"[^>]*disabled=""/);

      // 2) Single animated dense property (Scale only with dense Smoothify run) -> pills hidden, erase button enabled
      useAlbertStore.setState({
        clipEffectsState: {
          hasSequence: true,
          clipNodeId: 'clip-dense-single',
          clipName: 'Zoom.mp4',
          trackLabel: 'V2',
          mediaType: 'video',
          durationSeconds: 2,
          fps: 30,
          ticksPerFrame: TPF_30,
          playheadRatio: 0.05,
          components: [
            {
              componentIndex: 1,
              displayName: 'Transform',
              matchName: 'AE.ADBE Geometry2',
              mediaType: 'video',
              isIntrinsic: false,
              properties: [
                {
                  paramIndex: 3,
                  displayName: 'Scale Height',
                  kind: 'number',
                  value: 112,
                  isTimeVarying: true,
                  keyCount: denseScaleKeys.length,
                  keyframes: denseScaleKeys,
                },
              ],
            },
          ],
        },
      });

      const denseSingleHtml = renderToStaticMarkup(React.createElement(CurvesPanel));
      // a single animated property still shows its "Apply to" pill, but not the redundant "All" pill
      expect(denseSingleHtml).toContain('class="curves-target-pills"');
      expect(denseSingleHtml).not.toContain('>Todas</button>');
      expect(denseSingleHtml).toContain('curves-erase-btn');
      expect(denseSingleHtml).not.toMatch(/class="icon-btn curves-seg-icon-btn curves-erase-btn"[^>]*disabled=""/);

      // 3) Mixed sparse multi-segment control (seg 0 linear + seg 1 Albert-baked with 30-frame spacing) while playhead rests in seg 0
      const seg1Curve = CURVE_PRESETS.easeInOut.curve;
      const seg1MetaKey = makeCurveSegmentKey(String(TPF_30 * 30), String(TPF_30 * 90));
      useAlbertStore.setState({
        curveMetaByClip: {
          'clip-mixed-seg:1:1': {
            key: 'clip-mixed-seg:1:1',
            clipNodeId: 'clip-mixed-seg',
            componentIndex: 1,
            paramIndex: 1,
            anchors: [
              { ticks: String(TPF_30 * 30), value: [0.5, 0.5], interp: 0 },
              { ticks: String(TPF_30 * 90), value: [0.7, 0.5], interp: 0 },
            ],
            segments: {
              [seg1MetaKey]: {
                startTicks: String(TPF_30 * 30),
                endTicks: String(TPF_30 * 90),
                curve: seg1Curve,
                samples: 0,
                bakedSampleCount: 1,
                startValue: [0.5, 0.5],
                endValue: [0.7, 0.5],
              },
            },
            updatedAt: '2026-12-04T00:00:00.000Z',
          },
        },
        clipEffectsState: {
          hasSequence: true,
          clipNodeId: 'clip-mixed-seg',
          clipName: 'Mixed.mp4',
          trackLabel: 'V1',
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
                  keyCount: 4,
                  keyframes: [
                    { ticks: '0', offsetRatio: 0, relSeconds: 0, value: [0.5, 0.5], interp: 0 },
                    { ticks: String(TPF_30 * 30), offsetRatio: 0.25, relSeconds: 1, value: [0.5, 0.5], interp: 0 },
                    { ticks: String(TPF_30 * 60), offsetRatio: 0.5, relSeconds: 2, value: [0.6, 0.5], interp: 0 },
                    { ticks: String(TPF_30 * 90), offsetRatio: 0.75, relSeconds: 3, value: [0.7, 0.5], interp: 0 },
                  ],
                },
              ],
            },
          ],
        },
      });

      const mixedHtml = renderToStaticMarkup(React.createElement(CurvesPanel));
      expect(mixedHtml).toContain('curves-segment-baked-badge');
      expect(mixedHtml).not.toMatch(/class="icon-btn curves-seg-icon-btn curves-erase-btn"[^>]*disabled=""/);

      // 4) Untracked 32-key Smoothify curves on Position & Scale collapse cleanly into 1->2 anchors with pane swap/split controls
      const makeDense32 = (isPoint: boolean) =>
        Array.from({ length: 32 }, (_, i) => ({
          ticks: String(TPF_30 * i),
          offsetRatio: i / 120,
          relSeconds: i / 30,
          value: isPoint ? [0.5 + i * 0.005, 0.5] : 100 + i * 2,
          interp: 0,
        }));
      useAlbertStore.setState({
        curveMetaByClip: {},
        clipEffectsState: {
          hasSequence: true,
          clipNodeId: 'clip-smoothify-32',
          clipName: 'Zoom',
          trackLabel: 'V2',
          mediaType: 'video',
          durationSeconds: 4,
          fps: 30,
          ticksPerFrame: TPF_30,
          playheadRatio: 0.05,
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
                  value: [0.55, 0.5],
                  isTimeVarying: true,
                  keyCount: 32,
                  keyframes: makeDense32(true),
                },
                {
                  paramIndex: 3,
                  displayName: 'Scale Height',
                  kind: 'number',
                  value: 140,
                  isTimeVarying: true,
                  keyCount: 32,
                  keyframes: makeDense32(false),
                },
              ],
            },
          ],
        },
      });
      const smoothifyHtml = renderToStaticMarkup(React.createElement(CurvesPanel));
      expect(smoothifyHtml).toContain('Position · keyframes 1 → 2');
      expect(smoothifyHtml).not.toContain('keyframes 31 → 32');
      expect(smoothifyHtml).toContain('Aplicar em:');
      expect(smoothifyHtml).toContain('Effect Controls');
      expect(smoothifyHtml).toContain('>Curves<');
      expect(smoothifyHtml).not.toContain('Smoothify');
      expect(smoothifyHtml).toContain('aria-label="Inverter posição dos painéis"');
      expect(smoothifyHtml).toContain('aria-label="Empilhar painéis verticalmente"');
      expect(smoothifyHtml).toContain('class="curves-inspector-splitter"');
      expect(smoothifyHtml).toContain('class="curves-lanes-backdrop"');
      expect(smoothifyHtml).not.toContain('draggable="true"');

      // Ensure panes, Bezier SVG, and handles never duplicate in rendered output and omit 1x translateX transform
      expect(smoothifyHtml.match(/class="curves-pane curves-pane-motion"/g)?.length).toBe(1);
      expect(smoothifyHtml.match(/class="curves-pane curves-pane-editor"/g)?.length).toBe(1);
      expect(smoothifyHtml.match(/class="curves-svg"/g)?.length).toBe(1);
      expect(smoothifyHtml.match(/class="curve-handle-1 curve-handle"/g)?.length).toBe(1);
      expect(smoothifyHtml.match(/class="curve-handle-2 curve-handle"/g)?.length).toBe(1);
      expect(smoothifyHtml).not.toContain('translateX(-0%)');
    } finally {
      restoreStore(prev);
    }
  });

  it('prevents CEP GPU ghosting and synchronous ResizeObserver loops in CurvesPanel and theme.css', () => {
    const css = fs.readFileSync(
      path.resolve(__dirname, '../src/client/styles/theme.css'),
      'utf8',
    );
    const curvesSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/client/components/CurvesPanel.tsx'),
      'utf8',
    );

    const timelineCanvasMatch = css.match(/\.curves-timeline-canvas\s*\{[^}]*\}/);
    expect(timelineCanvasMatch?.[0]).toBeTruthy();
    expect(timelineCanvasMatch?.[0]).not.toContain('will-change');

    const curveHandleMatch = css.match(/\.curve-handle\s*\{[^}]*\}/);
    expect(curveHandleMatch?.[0]).toBeTruthy();
    expect(curveHandleMatch?.[0]).not.toContain('transition:');

    expect(css).toContain('isolation: isolate;');
    expect(curvesSrc).toContain('requestAnimationFrame(measureAndSync)');
    expect(curvesSrc).toContain('sameViewportPasses > 2');
    expect((curvesSrc.match(/new ResizeObserver\(/g) ?? []).length).toBe(1);
  });

  it('preserves keyframes in per-property reset tooltip/action, adds needle-anchored zoom controls, and binds Ctrl+Z/Ctrl+Shift+Z', () => {
    const prev = snapshotStore();
    try {
      const t0 = 0;
      const t1 = TPF_30 * 45;
      useAlbertStore.setState({
        activeTab: 'curves',
        clipEffectsState: {
          hasSequence: true,
          clipNodeId: 'clip-reset-ui',
          clipName: 'ResetUI.mp4',
          trackLabel: 'V1',
          mediaType: 'video',
          durationSeconds: 3,
          fps: 30,
          playheadRatio: 0.5,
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
                  value: [0.75, 0.75],
                  isTimeVarying: true,
                  keyCount: 2,
                  keyframes: [
                    { ticks: String(t0), offsetRatio: 0, relSeconds: 0, value: [0.5, 0.5], interp: 0 },
                    { ticks: String(t1), offsetRatio: 0.5, relSeconds: 1.5, value: [0.75, 0.75], interp: 0 },
                  ],
                },
                { paramIndex: 3, displayName: 'Scale Height', kind: 'number', value: 120, isTimeVarying: false, keyCount: 0 },
                { paramIndex: 7, displayName: 'Rotation', kind: 'number', value: 0, isTimeVarying: false, keyCount: 0 },
                { paramIndex: 8, displayName: 'Opacity', kind: 'number', value: 100, isTimeVarying: false, keyCount: 0 },
              ],
            },
          ],
        },
        selectedTransformByClip: { 'clip-reset-ui': 1 },
      });

      const html = renderToStaticMarkup(React.createElement(CurvesPanel));
      expect(html).toContain('Resetar Position para padrão no playhead (mantém keyframes)');
      expect(html).not.toContain('remover keyframes');
      expect(html).toContain('aria-label="Reduzir zoom da timeline"');
      expect(html).toContain('aria-label="Ampliar zoom da timeline"');

      const curvesSrc = fs.readFileSync(
        path.resolve(__dirname, '../src/client/components/CurvesPanel.tsx'),
        'utf8',
      );
      // Row reset must never pass setTimeVarying: false (that belongs only to Effect-level reset)
      const rowResetBlock = curvesSrc.match(/className="curves-row-reset-btn"[\s\S]*?<RotateCcw/)?.[0] ?? '';
      expect(rowResetBlock).toContain('setCurvesTransformParam');
      expect(rowResetBlock).not.toContain('setTimeVarying: false');

      // Keyboard shortcut & wheel/edge zoom wiring
      expect(curvesSrc).toContain("undo({ scope: 'curves' })");
      expect(curvesSrc).toContain("redo({ scope: 'curves' })");
      expect(curvesSrc).toContain('zoomTimelineWindowAtAnchor(prev, factor, playheadRatio)');
      expect(curvesSrc).toContain('resizeTimelineWindowEdgeAnchored(initial, mode, deltaRatio, playheadRatio)');
    } finally {
      restoreStore(prev);
    }
  });
});
