import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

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

import { App } from '../src/client/App';
import { EffectsPanel } from '../src/client/components/EffectsPanel';
import { TopBar } from '../src/client/components/TopBar';
import { computeTopBarLayout } from '../src/client/components/topBarLayout';
import { ValetSlotEditorModal } from '../src/client/components/ValetSlotEditorModal';
import { useAlbertStore } from '../src/client/state/useAlbertStore';
import {
  createSinglePaneWorkspace,
  createWorkspacePreset,
  createWorkspaceTabForState,
  resolveDropZoneFromPoint,
  splitGroup,
  swapGroups,
  toggleMaximizeGroup,
  getGroupOrder,
} from '../src/client/workspace/workspaceTree';
import {
  ALBERT_EFFECT_DND_MIME,
  clearInternalEffectDrag,
  extractEffectDragPayload,
  hasEffectDragInDataTransfer,
  markInternalEffectDragDropped,
  setActiveInternalEffectDrag,
} from '../src/client/workspace/effectDragBridge';
import { hostApi } from '../src/client/cepBridge';

const prevWsLocalAppData = process.env.LOCALAPPDATA;
let wsSuiteAppDataDir = '';

beforeAll(() => {
  wsSuiteAppDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-ws-suite-appdata-'));
  process.env.LOCALAPPDATA = wsSuiteAppDataDir;
});

afterAll(() => {
  if (prevWsLocalAppData === undefined) {
    delete process.env.LOCALAPPDATA;
  } else {
    process.env.LOCALAPPDATA = prevWsLocalAppData;
  }
  if (wsSuiteAppDataDir) {
    fs.rmSync(wsSuiteAppDataDir, { recursive: true, force: true });
  }
});

describe('WorkspaceShell & Multi-Pane Tiling SSR', () => {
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

  it('renders Effects + Curves simultaneously side-by-side with splitters, tab chrome, and zero draggable="true"', () => {
    const prevWs = useAlbertStore.getState().workspace;
    const prevTab = useAlbertStore.getState().activeTab;
    const prevCmd = useAlbertStore.getState().commandBarOpen;
    const prevFx = useAlbertStore.getState().clipEffectsState;

    try {
      useAlbertStore.setState({
        clipEffectsState: {
          hasSequence: true,
          clipNodeId: 'clip-ws-1',
          clipName: 'SceneA.mp4',
          trackLabel: 'V1',
          mediaType: 'video',
          durationSeconds: 3,
          fps: 30,
          playheadRatio: 0.25,
          sequenceWidth: 1920,
          sequenceHeight: 1080,
          components: [],
        },
        commandBarOpen: false,
      });
      useAlbertStore.getState().applyBuiltinWorkspacePreset('effects-curves');

      const html = renderToStaticMarkup(React.createElement(App));
      // Recursive tiling containers + splitter
      expect(html).toContain('class="workspace workspace-host"');
      expect(html).toContain('class="ws-split ws-split-h"');
      expect(html).toContain('class="ws-splitter ws-splitter-h"');
      // Both Effects and Curves panels rendered simultaneously!
      expect(html).toContain('class="effects-container"');
      expect(html).toContain('class="curves-root');
      expect(html).toContain('Clip: SceneA.mp4 · V1');
      // Effects panel shows Presets + Efeitos subtabs without inline Effect Controls subtab
      expect(html).toContain('Presets (');
      expect(html).toContain('Efeitos (');
      expect(html).not.toContain('Effect Controls (0)');
      // Standalone Effect Controls + Curves preset renders EffectControlsPanel alongside CurvesPanel
      useAlbertStore.getState().applyBuiltinWorkspacePreset('controls-curves');
      const ctrlCurvesHtml = renderToStaticMarkup(React.createElement(App));
      expect(ctrlCurvesHtml).toContain('effect-controls-panel');
      expect(ctrlCurvesHtml).toContain('class="curves-root');
      expect(ctrlCurvesHtml).toContain('Effect Controls');
      expect(ctrlCurvesHtml).toContain('Salvar efeitos aplicados em 1 Plate');
      // Populated clip components exercise EffectComponentCard, drag reorder grip, parameters, and keyframe diamonds
      useAlbertStore.setState({
        clipEffectsState: {
          hasSequence: true,
          clipNodeId: 'clip-ws-2',
          clipName: 'SceneB.mp4',
          trackLabel: 'V1',
          mediaType: 'video',
          durationSeconds: 4,
          fps: 24,
          playheadRatio: 0.5,
          sequenceWidth: 1920,
          sequenceHeight: 1080,
          components: [
            {
              componentIndex: 0,
              matchName: 'AE.ADBE Motion',
              displayName: 'Motion',
              mediaType: 'video',
              isIntrinsic: true,
              properties: [
                {
                  paramIndex: 1,
                  displayName: 'Position',
                  kind: 'point2d',
                  value: [0.5, 0.5],
                  isTimeVarying: true,
                  keyCount: 2,
                  keyframes: [
                    { ticks: '0', relSeconds: 0, offsetRatio: 0, value: [0.5, 0.5], interp: 0 },
                    { ticks: '254016000000', relSeconds: 1, offsetRatio: 0.25, value: [0.6, 0.5], interp: 5 },
                  ],
                },
              ],
            },
            {
              componentIndex: 2,
              matchName: 'AE.ADBE Lumetri',
              displayName: 'Lumetri Color',
              mediaType: 'video',
              isIntrinsic: false,
              properties: [
                {
                  paramIndex: 0,
                  displayName: 'Exposure',
                  kind: 'number',
                  value: 1.25,
                  minValue: -4,
                  maxValue: 4,
                  isTimeVarying: false,
                  keyCount: 2,
                  keyframes: [
                    { ticks: '0', relSeconds: 0, offsetRatio: 0, value: 0.5, interp: 0 },
                    { ticks: '254016000000', relSeconds: 1, offsetRatio: 0.25, value: 1.25, interp: 5 },
                  ],
                },
              ],
            },
            {
              componentIndex: 3,
              matchName: 'AE.ADBE Gaussian Blur 2',
              displayName: 'Gaussian Blur',
              mediaType: 'video',
              isIntrinsic: false,
              properties: [],
            },
          ],
        },
      });
      const populatedCtrlHtml = renderToStaticMarkup(React.createElement(App));
      expect(populatedCtrlHtml).toContain('Lumetri Color');
      expect(populatedCtrlHtml).toContain('ec-drag-grip');
      expect(populatedCtrlHtml).toContain('ec-param-row');
      expect(populatedCtrlHtml).toContain('ec-kf-diamond');
      expect(populatedCtrlHtml).toContain('aria-label="Restaurar efeito Motion"');
      expect(populatedCtrlHtml).toContain('aria-label="Apagar keyframes selecionados"');
      // TopBar tracks both focused active tab and open companion tab in workspace
      expect(ctrlCurvesHtml).toContain('tab-btn active');
      expect(ctrlCurvesHtml).toContain('tab-btn in-pane');
      expect(ctrlCurvesHtml).toContain('2×');
      expect(ctrlCurvesHtml).toContain('aria-label="Abrir Concierge"');
      // Pure PointerEvents: no HTML5 draggable anywhere on empty Effect Controls + Curves shell
      expect(ctrlCurvesHtml).not.toContain('draggable="true"');
    } finally {
      useAlbertStore.setState({
        workspace: prevWs,
        activeTab: prevTab,
        commandBarOpen: prevCmd,
        clipEffectsState: prevFx,
      });
    }
  });

  it('renders duplicate Browse panes cleanly with isolated inline filter search on Browse #2, studio 3-pane, zoom mode, and Linux Command Bar', () => {
    const prevWs = useAlbertStore.getState().workspace;
    const prevTab = useAlbertStore.getState().activeTab;
    const prevCmd = useAlbertStore.getState().commandBarOpen;

    try {
      // 1. 2x Browse side-by-side keeps secondary isolated state across pane swaps
      let twoBrowse = createSinglePaneWorkspace('browse');
      const g0 = getGroupOrder(twoBrowse.root)[0];
      twoBrowse = splitGroup(
        twoBrowse,
        g0.id,
        'horizontal',
        createWorkspaceTabForState(twoBrowse, 'browse'),
        'after',
      );
      const [leftGroup, rightGroup] = getGroupOrder(twoBrowse.root);
      twoBrowse = swapGroups(twoBrowse, leftGroup.id, rightGroup.id);
      useAlbertStore.getState().setWorkspace(twoBrowse);

      const twoBrowseHtml = renderToStaticMarkup(React.createElement(App));
      expect(twoBrowseHtml).toContain('Browse #1');
      expect(twoBrowseHtml).toContain('Browse #2');
      expect(twoBrowseHtml).toContain('placeholder="Filtrar neste Browse..."');

      // 2. Studio 3-pane preset (Browse | Effects / Curves)
      const studio = createWorkspacePreset('studio');
      useAlbertStore.getState().setWorkspace(studio);
      const studioHtml = renderToStaticMarkup(React.createElement(App));
      expect(studioHtml).toContain('class="ws-split ws-split-h"');
      expect(studioHtml).toContain('class="ws-split ws-split-v"');
      expect(studioHtml).toContain('class="browse-panel"');
      expect(studioHtml).toContain('class="effects-container"');
      expect(studioHtml).toContain('class="curves-root');

      // 3. tmux Maximize / Zoom focuses 1 pane and hides split chrome
      const studioGroups = getGroupOrder(studio.root);
      useAlbertStore.getState().setWorkspace(toggleMaximizeGroup(studio, studioGroups[2].id));
      const zoomedHtml = renderToStaticMarkup(React.createElement(App));
      expect(zoomedHtml).toContain('is-maximized');
      expect(zoomedHtml).not.toContain('class="ws-split ws-split-h"');
      expect(zoomedHtml).toContain('class="curves-root');

      // 4. Command Bar dialog renders Linux-terminal prompt & split actions
      useAlbertStore.setState({ commandBarOpen: true, commandBarMode: 'cmd' });
      const cmdHtml = renderToStaticMarkup(React.createElement(App));
      expect(cmdHtml).toContain('aria-label="Comandos de Workspace"');
      expect(cmdHtml).toContain('albert ❯');
      expect(cmdHtml).toContain('split r curves');
      expect(cmdHtml).toContain('auto curves');
      expect(cmdHtml).toContain('aria-label="Rotacionar orientação do split"');

      // 5. Etiquette + Folio preset & Concierge TopBar integration
      const etqFolio = createWorkspacePreset('etiquette-folio');
      useAlbertStore.getState().setWorkspace(etqFolio);
      useAlbertStore.setState({ commandBarOpen: false });
      const efHtml = renderToStaticMarkup(React.createElement(App));
      expect(efHtml).toContain('class="etq-panel"');
      expect(efHtml).toContain('class="folio-panel"');
      expect(efHtml).toContain('aria-label="Abrir Concierge"');
      expect(efHtml).toContain('Etiquette');
      expect(efHtml).toContain('Folio');

      // 6. Concierge Spotlight mode renders unified filter pills & target footer
      useAlbertStore.getState().openConcierge('concierge');
      const conciergeHtml = renderToStaticMarkup(React.createElement(App));
      expect(conciergeHtml).toContain('concierge-modal');
      expect(conciergeHtml).toContain('Presets &amp; Plates');
      expect(conciergeHtml).toContain('&gt; Comandos');
    } finally {
      useAlbertStore.setState({
        workspace: prevWs,
        activeTab: prevTab,
        commandBarOpen: prevCmd,
      });
    }
  });

  it('resolves Premiere edge & center dropzones accurately and includes workspace stack CSS', () => {
    expect(resolveDropZoneFromPoint(0.1, 0.5)).toBe('left');
    expect(resolveDropZoneFromPoint(0.9, 0.5)).toBe('right');
    expect(resolveDropZoneFromPoint(0.5, 0.1)).toBe('top');
    expect(resolveDropZoneFromPoint(0.5, 0.9)).toBe('bottom');
    expect(resolveDropZoneFromPoint(0.5, 0.5)).toBe('center');
    expect(resolveDropZoneFromPoint(0.5, 0.4, false)).toBe('top');

    const css = fs.readFileSync(
      path.resolve(__dirname, '../src/client/styles/theme.css'),
      'utf8',
    );
    expect(css).toContain('.ws-drop-overlay');
    expect(css).toContain('.ws-drop-left .ws-drop-highlight');
    expect(css).toContain('.ws-drop-swap .ws-drop-highlight');
    expect(css).toContain('.ws-pane-grip-spacer');
    expect(css).toContain('.ws-splitter-h');
    expect(css).toContain('.ws-cmd-modal');
    expect(css).toContain('.browse-panel.browse-narrow');
    expect(css).toContain('.ws-group.ws-pane-narrow .effects-subtabs');
    expect(css).toContain('background: var(--bg-base);');
    expect(css).toContain('.curves-root:not(.curves-stacked):not(.curves-narrow) .curves-scroll-body');
    expect(css).toContain('.curves-root.curves-compact-360 .curves-timeline-grid');
    expect(css).toContain('.ws-group.ws-pane-compact .ws-add-popover');
    expect(css).toContain('.ws-group.ws-pane-compact .ec-timeline-header');
    expect(css).toContain('.tab-label {');
    expect(css).toContain('@media (max-width: 470px)');
    expect(css).toContain('.ec-external-drop-overlay');
    expect(css).toContain('.concierge-modal');
    expect(css).toContain('.etq-panel');
    expect(css).toContain('container-name: etq-pane;');
    expect(css).toContain('.folio-panel');
    expect(css).toContain('container-name: folio-pane;');
    expect(css).toContain('white-space: pre-wrap;');
    const media300Idx = css.indexOf('@media (max-width: 300px)');
    expect(media300Idx).toBeGreaterThan(-1);
    expect(css.slice(media300Idx)).toContain('.ec-param-row');

    // WorkspaceRenderer .ws-root must NOT cancel child Bricks dragstart events
    const rendererSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/client/components/WorkspaceRenderer.tsx'),
      'utf8',
    );
    expect(rendererSrc).toContain('<div className="ws-root">');
    const wsRootTagMatch = rendererSrc.match(/<div\s+className="ws-root"[^>]*>/);
    expect(wsRootTagMatch?.[0]).toBe('<div className="ws-root">');
    expect(wsRootTagMatch?.[0]).not.toContain('blockHtml5DragProps');
    expect(wsRootTagMatch?.[0]).not.toContain('onDragStart');
  });

  it('tracks internal Effects -> Effect Controls drag payloads and skips Premiere Bricks drop on internal drop', async () => {
    clearInternalEffectDrag();
    expect(hasEffectDragInDataTransfer(undefined)).toBe(false);

    setActiveInternalEffectDrag({
      payloadKind: 'catalog',
      label: 'Lumetri Color',
      hasVideo: true,
      hasAudio: false,
      effects: [{ effectName: 'Lumetri Color', effectKind: 'videoEffect' }],
    });

    const mockDt = {
      types: [ALBERT_EFFECT_DND_MIME],
      getData: () => '',
    } as unknown as DataTransfer;

    expect(hasEffectDragInDataTransfer(mockDt)).toBe(true);
    expect(hasEffectDragInDataTransfer({ types: ['text/plain'], getData: () => '' } as unknown as DataTransfer)).toBe(true);
    expect(extractEffectDragPayload(mockDt)?.effects?.[0].effectName).toBe('Lumetri Color');

    const dropped = markInternalEffectDragDropped();
    expect(dropped?.label).toBe('Lumetri Color');

    const bricksSpy = vi.spyOn(hostApi, 'dropBricksEffect').mockResolvedValue({
      dropped: false,
      clipNodeId: null,
      clipName: null,
      appliedCount: 0,
      updatedParams: 0,
      skipped: [],
    });
    try {
      await useAlbertStore.getState().finishEffectBricksDrop({
        payloadKind: 'catalog',
        label: 'Lumetri Color',
        effects: [{ effectName: 'Lumetri Color', effectKind: 'videoEffect' }],
        droppedInsideAlbert: true,
      });
      expect(bricksSpy).not.toHaveBeenCalled();
    } finally {
      bricksSpy.mockRestore();
      clearInternalEffectDrag();
    }
  });

  it('renders dockable ValetPanel (Botões + Trays), Trays banners/badges, ValetSlotEditorModal validation, and responsive CEP 11 CSS cleanly', () => {
    const prevWs = useAlbertStore.getState().workspace;
    const prevSub = useAlbertStore.getState().valetSubView;
    const prevEd = useAlbertStore.getState().valetEditorOpen;
    const prevPrefill = useAlbertStore.getState().valetPrefillSlot;
    const prevProfiles = useAlbertStore.getState().valetProfiles;
    const prevActive = useAlbertStore.getState().activeValetProfileId;
    const prevTraysItems = useAlbertStore.getState().traysItems;
    const prevTraysErr = useAlbertStore.getState().traysError;
    const prevValetErr = useAlbertStore.getState().valetError;

    try {
      useAlbertStore.setState({
        workspace: createSinglePaneWorkspace('valet'),
        valetSubView: 'buttons',
        valetEditorOpen: false,
        valetPrefillSlot: null,
        valetError: null,
        traysError: null,
        valetProfiles: [
          {
            id: 'default',
            name: 'Padrão',
            host: 'PPRO',
            columns: 4,
            buttons: [
              {
                id: 'b1',
                order: 0,
                normal: {
                  label: 'Ajuste',
                  iconType: 'lucide',
                  iconValue: 'Layers',
                  action: { kind: 'tool', toolId: 'adj-layer' },
                },
              },
            ],
            updatedAt: new Date().toISOString(),
          },
        ],
        activeValetProfileId: 'default',
        traysItems: [
          {
            id: 'tray-ssr-cut',
            name: 'Simple Shapes Cut',
            folder: 'Transitions',
            host: 'PPRO',
            createdAt: '2026-12-06T00:00:00Z',
            updatedAt: '2026-12-06T00:00:00Z',
            totalDurationTicks: '254016000000',
            videoClipCount: 1,
            audioClipCount: 0,
            savedStartTicks: '0',
            defaultInsertOptions: {
              action: 'insert',
              alignAt: 'transition-cut',
              durationMode: 'saved',
              trackPlacement: 'relative',
              collisionMode: 'stack-up',
            },
            clips: [],
          },
        ],
      });
      const buttonsHtml = renderToStaticMarkup(React.createElement(App));
      expect(buttonsHtml).toContain('valet-panel');
      expect(buttonsHtml).toContain('Ajuste');
      expect(buttonsHtml).not.toContain('draggable="true"');

      // Trays subview renders feedback close button, Corte badge, and ValetSlotEditorModal validates empty badge sigla
      useAlbertStore.setState({
        valetSubView: 'trays',
        valetEditorOpen: true,
        valetError: 'Erro ao fixar Tray',
        traysError: 'Erro ao inserir Tray',
        valetPrefillSlot: {
          label: 'FX',
          iconType: 'badge',
          iconValue: '',
          action: { kind: 'tool', toolId: 'adj-layer' },
        },
      });
      const traysAndModalHtml = renderToStaticMarkup(React.createElement(App));
      expect(traysAndModalHtml).toContain('trays-subview');
      expect(traysAndModalHtml).toContain('Capturar Seleção da Timeline');
      expect(traysAndModalHtml).toContain('tray-kind-badge is-transition-cut');
      expect(traysAndModalHtml).toContain('Corte');
      expect(traysAndModalHtml).toContain('valet-feedback error');
      expect(traysAndModalHtml).toContain('Erro ao fixar Tray');
      expect(traysAndModalHtml).toContain('Erro ao inserir Tray');
      expect(traysAndModalHtml).toContain('valet-feedback-close');
      expect(traysAndModalHtml).toContain('valet-editor-modal');
      expect(traysAndModalHtml).toContain('Digite uma sigla (1 a 5 caracteres) para a página Normal.');

      // Valet/Trays CSS uses ResizeObserver class fallbacks (.is-compact/.ws-pane-compact) rather than @container and fills 100% pane without horizontal overflow
      const css = fs.readFileSync(
        path.resolve(__dirname, '../src/client/styles/theme.css'),
        'utf8',
      );
      expect(css).not.toMatch(/@container[^}]*\.(valet-|tray-|trays-)/s);
      expect(css).toContain('.valet-panel.is-compact .trays-profile-row .valet-select');
      expect(css).toContain('.ws-group.ws-pane-compact .trays-profile-row .valet-select');
      expect(css).toContain('.valet-panel .icon-btn');
      expect(css).toContain('.trays-subview');

      // BrowsePanel includes PointerEvents splitter without max-height 118px CSS lock
      useAlbertStore.setState({ workspace: createSinglePaneWorkspace('browse'), valetEditorOpen: false });
      const browseHtml = renderToStaticMarkup(React.createElement(App));
      expect(browseHtml).toContain('browse-splitter');
      expect(browseHtml).toContain('aria-label="Redimensionar painel de pastas do Browse"');
      expect(css).not.toContain('max-height: 118px');
      expect(css).toContain('.browse-splitter.is-stacked');
    } finally {
      useAlbertStore.setState({
        workspace: prevWs,
        valetSubView: prevSub,
        valetEditorOpen: prevEd,
        valetPrefillSlot: prevPrefill,
        valetProfiles: prevProfiles,
        activeValetProfileId: prevActive,
        traysItems: prevTraysItems,
        traysError: prevTraysErr,
        valetError: prevValetErr,
      });
    }
  });

  it('renders the official tuxedo SVG mark in TopBar and keeps favicon offline', () => {
    const html = renderToStaticMarkup(React.createElement(App));
    expect(html).toContain('class="brand-logo-svg"');
    expect(html).not.toContain('class="brand-dot"');
    expect(html).toContain('M 80 26 C 46 38, 22 64, 20 82');

    const indexHtml = fs.readFileSync(
      path.resolve(__dirname, '../src/client/index.html'),
      'utf8',
    );
    expect(indexHtml).toContain('href="./favicon.svg"');
    expect(indexHtml).not.toMatch(/https?:\/\//i);

    const faviconSvg = fs.readFileSync(
      path.resolve(__dirname, '../src/client/public/favicon.svg'),
      'utf8',
    );
    expect(faviconSvg).toContain('M 80 26 C 46 38, 22 64, 20 82');
  });

  it('renders pinned bottom Valet dock without pane header when valetPinnedBottom is true, and EffectsPanel Trays (N) sub-tab', () => {
    const prevWs = useAlbertStore.getState().workspace;
    const prevCfg = useAlbertStore.getState().config;
    const prevTraysItems = useAlbertStore.getState().traysItems;

    try {
      useAlbertStore.setState({
        workspace: createSinglePaneWorkspace('effects'),
        traysItems: [
          {
            id: 'tray-fx-1',
            name: 'Punch In',
            folder: 'General',
            host: 'PPRO',
            createdAt: '2026-12-06T00:00:00Z',
            updatedAt: '2026-12-06T00:00:00Z',
            totalDurationTicks: '254016000000',
            videoClipCount: 1,
            audioClipCount: 0,
            savedStartTicks: '0',
            defaultInsertOptions: {
              action: 'insert',
              alignAt: 'playhead',
              durationMode: 'saved',
              trackPlacement: 'relative',
              collisionMode: 'stack-up',
            },
            clips: [],
          },
        ],
        config: {
          ...prevCfg,
          language: 'pt-BR',
          valetPinnedBottom: false,
          valetPinnedHeight: 132,
        },
      });

      const unpinnedHtml = renderToStaticMarkup(React.createElement(App));
      expect(unpinnedHtml).not.toContain('albert-bottom-valet-dock');
      // EffectsPanel inside workspace shows Presets, Efeitos, and Trays (1) sub-tabs
      expect(unpinnedHtml).toContain('Presets (');
      expect(unpinnedHtml).toContain('Efeitos (');
      expect(unpinnedHtml).toContain('Trays (1)');

      useAlbertStore.setState({
        config: {
          ...prevCfg,
          language: 'pt-BR',
          valetPinnedBottom: true,
          valetPinnedHeight: 132,
        },
      });

      const pinnedHtml = renderToStaticMarkup(React.createElement(App));
      expect(pinnedHtml).toContain('class="albert-bottom-valet-dock"');
      const dockStart = pinnedHtml.indexOf('class="albert-bottom-valet-dock"');
      const statusStart = pinnedHtml.indexOf('<footer class="status-bar">');
      expect(dockStart).toBeGreaterThan(-1);
      expect(statusStart).toBeGreaterThan(dockStart);
      const dockHtml = pinnedHtml.slice(dockStart, statusStart);
      expect(dockHtml).toContain('height:132px');
      expect(dockHtml).toContain('class="albert-bottom-valet-resizer"');
      expect(dockHtml).toContain('valet-panel');
      expect(dockHtml).not.toContain('ws-pane-tabs');
      expect(dockHtml).not.toContain('>Valet<');

      // Direct EffectsPanel render with initialSubView="trays" mounts TraysSubView cleanly
      const effectsTraysHtml = renderToStaticMarkup(
        React.createElement(EffectsPanel, { initialSubView: 'trays' }),
      );
      expect(effectsTraysHtml).toContain('Trays (1)');
      expect(effectsTraysHtml).toContain('trays-subview');
      expect(effectsTraysHtml).toContain('Punch In');

      const css = fs.readFileSync(
        path.resolve(__dirname, '../src/client/styles/theme.css'),
        'utf8',
      );
      expect(css).toContain('.albert-bottom-valet-dock');
      expect(css).toContain('.albert-bottom-valet-resizer');
      expect(css).toContain('grid-template-columns: repeat(3, minmax(0, 1fr));');
      expect(css).not.toMatch(/\.effects-subtabs\s*\{[^}]*repeat\(2,/s);
    } finally {
      useAlbertStore.setState({
        workspace: prevWs,
        config: prevCfg,
        traysItems: prevTraysItems,
      });
    }
  });

  it('renders Premiere-style minimalist EffectsPanel unified tree (Favorites, Presets, Trays, Catalog), slim topbar, and footer bar', () => {
    const prevCatalog = useAlbertStore.getState().effectsCatalog;
    const prevPresets = useAlbertStore.getState().albertEffectPresets;
    const prevFavs = useAlbertStore.getState().favoriteEffects;
    const prevExpanded = useAlbertStore.getState().expandedEffectFolders;
    const prevTrays = useAlbertStore.getState().traysItems;
    const prevClipFx = useAlbertStore.getState().clipEffectsState;

    try {
      useAlbertStore.setState({
        effectsCatalog: {
          videoEffects: ['Lumetri Color', 'Gaussian Blur'],
          audioEffects: ['Parametric Equalizer'],
          videoTransitions: ['Cross Dissolve'],
          audioTransitions: ['Constant Power'],
        },
        favoriteEffects: new Set(['videoEffect:Lumetri Color']),
        albertEffectPresets: [
          {
            id: 'plate-ssr-1',
            name: 'Warm Cine Look',
            source: 'albert',
            folderPath: 'Plates',
            createdAt: '2026-12-06T00:00:00Z',
            components: [
              {
                matchName: 'AE.ADBE Lumetri',
                displayName: 'Lumetri Color',
                mediaType: 'video',
                params: [],
              },
            ],
          },
        ],
        traysItems: [
          {
            id: 'tray-tree-1',
            name: 'Zoom Punch',
            folder: 'General',
            host: 'PPRO',
            createdAt: '2026-12-06T00:00:00Z',
            updatedAt: '2026-12-06T00:00:00Z',
            totalDurationTicks: '254016000000',
            videoClipCount: 1,
            audioClipCount: 0,
            savedStartTicks: '0',
            defaultInsertOptions: {
              action: 'insert',
              alignAt: 'playhead',
              durationMode: 'saved',
              trackPlacement: 'relative',
              collisionMode: 'stack-up',
            },
            clips: [],
          },
        ],
        expandedEffectFolders: {
          '__virtual__/favorites': true,
          '__virtual__/presets': true,
          '__virtual__/trays': true,
        },
        clipEffectsState: {
          hasSequence: true,
          clipNodeId: 'clip-fx-1',
          clipName: 'A001_C004.mov',
          trackLabel: 'V1',
          mediaType: 'video',
          durationSeconds: 3,
          fps: 24,
          playheadRatio: 0,
          sequenceWidth: 1920,
          sequenceHeight: 1080,
          components: [],
        },
      });

      const html = renderToStaticMarkup(React.createElement(EffectsPanel));
      expect(html).toContain('class="effects-topbar"');
      expect(html).toContain('class="effects-subtabs"');
      expect(html).toContain('Efeitos (5)');
      expect(html).toContain('Plates (1)');
      expect(html).toContain('Presets (1)');
      expect(html).toContain('Trays (1)');
      // Filter drawer hidden by default
      expect(html).not.toContain('class="effects-filter-drawer"');
      expect(html).not.toContain('class="effects-catalog-hint"');
      // Unified Premiere tree folders + expanded leaf rows
      expect(html).toContain('Favoritos');
      expect(html).toContain('Lumetri Color');
      expect(html).toContain('Warm Cine Look');
      expect(html).toContain('Zoom Punch');
      expect(html).toContain('Audio Effects');
      expect(html).toContain('Video Effects');
      // Minimalist footer bar with clip shortcut
      expect(html).toContain('class="effects-footer-bar"');
      expect(html).toContain('A001_C004.mov');

      // Direct Plates sub-view shows only Albert Plates and excludes Premiere .prfpset files
      const prevPrfPresets = useAlbertStore.getState().premiereEffectPresets;
      try {
        useAlbertStore.setState({
          premiereEffectPresets: [
            {
              id: 'prf-1',
              name: 'Prfpset Transition Only',
              source: 'prfpset',
              folderPath: 'Transitions',
              createdAt: '2026-12-06T00:00:00Z',
              components: [],
            },
          ],
        });
        const platesHtml = renderToStaticMarkup(
          React.createElement(EffectsPanel, { initialSubView: 'plates' }),
        );
        expect(platesHtml).toContain('Plates (1)');
        expect(platesHtml).toContain('Presets (2)');
        expect(platesHtml).toContain('Warm Cine Look');
        expect(platesHtml).not.toContain('Prfpset Transition Only');
      } finally {
        useAlbertStore.setState({ premiereEffectPresets: prevPrfPresets });
      }

      const css = fs.readFileSync(
        path.resolve(__dirname, '../src/client/styles/theme.css'),
        'utf8',
      );
      expect(css).toContain('.effects-topbar');
      expect(css).toContain('.effects-filter-drawer');
      expect(css).toContain('.effects-footer-bar');
      expect(css).toContain('.effects-row-actions');
      expect(css).toContain('repeat(4, minmax(0, 1fr))');
    } finally {
      useAlbertStore.setState({
        effectsCatalog: prevCatalog,
        albertEffectPresets: prevPresets,
        favoriteEffects: prevFavs,
        expandedEffectFolders: prevExpanded,
        traysItems: prevTrays,
        clipEffectsState: prevClipFx,
      });
    }
  });

  it('promotes pinned effect and preset folders to the top of EffectsPanel and sorts pinned subfolders first', () => {
    const prevState = useAlbertStore.getState();
    const prevConfig = prevState.config;
    const prevCatalog = prevState.effectsCatalog;
    const prevPresets = prevState.albertEffectPresets;
    const prevPrfPresets = prevState.premiereEffectPresets;
    const prevExpanded = prevState.expandedEffectFolders;

    try {
      useAlbertStore.getState().updateConfig({
        language: 'en',
        pinnedEffectFolders: [],
      });
      useAlbertStore.setState({
        effectsCatalog: {
          videoEffects: ['Gaussian Blur', 'Warp Stabilizer'],
          audioEffects: ['Parametric Equalizer'],
          videoTransitions: [],
          audioTransitions: [],
        },
        albertEffectPresets: [
          {
            id: 'preset-alpha',
            name: 'Alpha Stack',
            source: 'albert',
            folderPath: 'Alpha Pack',
            createdAt: '2026-12-07T00:00:00Z',
            components: [
              {
                matchName: 'AE.ADBE Gaussian Blur 2',
                displayName: 'Gaussian Blur',
                mediaType: 'video',
                params: [],
              },
            ],
          },
          {
            id: 'preset-zeta',
            name: 'Zeta Stack',
            source: 'albert',
            folderPath: 'Zeta Pack',
            createdAt: '2026-12-07T00:00:00Z',
            components: [
              {
                matchName: 'AE.ADBE Motion',
                displayName: 'Transform',
                mediaType: 'video',
                params: [],
              },
            ],
          },
        ],
        premiereEffectPresets: [],
        expandedEffectFolders: {
          'Video Effects': true,
          '__virtual__/presets': true,
        },
      });

      const unpinnedHtml = renderToStaticMarkup(React.createElement(EffectsPanel));
      expect(unpinnedHtml).not.toContain('effects-pinned-top-group');
      expect(unpinnedHtml.indexOf('Blur &amp; Sharpen')).toBeLessThan(
        unpinnedHtml.indexOf('Distort'),
      );

      // Pin nested catalog folder 'Video Effects/Distort' and preset folder 'Zeta Pack'
      useAlbertStore.getState().togglePinnedEffectFolder('Video Effects/Distort');
      useAlbertStore.getState().togglePinnedEffectFolder('__virtual__/presets/Zeta Pack');
      expect(useAlbertStore.getState().config.pinnedEffectFolders).toEqual([
        'Video Effects/Distort',
        '__virtual__/presets/Zeta Pack',
      ]);

      const pinnedHtml = renderToStaticMarkup(React.createElement(EffectsPanel));
      expect(pinnedHtml).toContain('effects-pinned-top-group');
      expect(pinnedHtml).toContain('effects-folder-pin-btn active is-pinned-visible');
      expect(pinnedHtml).toContain('effects-folder-parent-tag');

      // Promoted pinned group appears BEFORE Favorites, Presets, and Audio Effects
      const pinnedDistortIdx = pinnedHtml.indexOf('Distort');
      const pinnedZetaIdx = pinnedHtml.indexOf('Zeta Pack');
      const favoritesIdx = pinnedHtml.indexOf('Favorites');
      expect(pinnedDistortIdx).toBeGreaterThan(-1);
      expect(pinnedZetaIdx).toBeGreaterThan(pinnedDistortIdx);
      expect(pinnedZetaIdx).toBeLessThan(favoritesIdx);

      // Inside Video Effects below, pinned child 'Distort' is sorted before 'Blur & Sharpen'
      const videoEffectsIdx = pinnedHtml.indexOf('Video Effects', favoritesIdx);
      const childDistortIdx = pinnedHtml.indexOf('Distort', videoEffectsIdx);
      const childBlurIdx = pinnedHtml.indexOf('Blur &amp; Sharpen', videoEffectsIdx);
      expect(childDistortIdx).toBeGreaterThan(videoEffectsIdx);
      expect(childDistortIdx).toBeLessThan(childBlurIdx);

      // Inside Presets virtual folder below Favorites, pinned 'Zeta Pack' is sorted before 'Alpha Pack'
      const presetsFolderIdx = pinnedHtml.indexOf('Presets', favoritesIdx);
      expect(presetsFolderIdx).toBeGreaterThan(favoritesIdx);
      expect(pinnedHtml.indexOf('Zeta Pack', presetsFolderIdx)).toBeLessThan(
        pinnedHtml.indexOf('Alpha Pack', presetsFolderIdx),
      );

      // Unpinning 'Video Effects/Distort' leaves only 'Zeta Pack' in pinned top group
      useAlbertStore.getState().togglePinnedEffectFolder('Video Effects/Distort');
      expect(useAlbertStore.getState().config.pinnedEffectFolders).toEqual([
        '__virtual__/presets/Zeta Pack',
      ]);
      const partialUnpinHtml = renderToStaticMarkup(React.createElement(EffectsPanel));
      const partialFavIdx = partialUnpinHtml.indexOf('Favorites');
      expect(partialUnpinHtml.indexOf('Zeta Pack')).toBeLessThan(partialFavIdx);
      expect(partialUnpinHtml.indexOf('Distort')).toBeGreaterThan(partialFavIdx);

      const css = fs.readFileSync(
        path.resolve(__dirname, '../src/client/styles/theme.css'),
        'utf8',
      );
      expect(css).toContain('.effects-pinned-top-group');
      expect(css).toContain('.effects-folder-pin-btn');
      expect(css).toContain('.effects-folder-parent-tag');
    } finally {
      useAlbertStore.setState({
        config: prevConfig,
        effectsCatalog: prevCatalog,
        albertEffectPresets: prevPresets,
        premiereEffectPresets: prevPrfPresets,
        expandedEffectFolders: prevExpanded,
      });
    }
  });

  it('renders custom in-DOM solid color picker in ValetSlotEditorModal instead of native input[type=color]', () => {
    const prevState = useAlbertStore.getState();
    const prevOpen = prevState.valetEditorOpen;
    const prevEditing = prevState.valetEditingButton;
    const prevPrefill = prevState.valetPrefillSlot;
    const prevConfig = prevState.config;

    try {
      useAlbertStore.setState({
        config: {
          ...prevConfig,
          language: 'pt-BR',
        },
        valetEditorOpen: true,
        valetEditingButton: null,
        valetPrefillSlot: {
          label: 'Fundo Git',
          iconType: 'badge',
          iconValue: 'GIT',
          action: { kind: 'tool', toolId: 'solid', colorHex: '#245b84' },
        },
      });

      const html = renderToStaticMarkup(React.createElement(ValetSlotEditorModal));
      expect(html).toContain('Cor do Sólido');
      expect(html).toContain('albert-color-bar');
      expect(html).toContain('albert-color-hex-input');
      expect(html).toContain('albert-color-pipette-btn');
      expect(html).toContain('#245B84');
      expect(html).not.toContain('type="color"');

      const css = fs.readFileSync(
        path.resolve(__dirname, '../src/client/styles/theme.css'),
        'utf8',
      );
      expect(css).toContain('.albert-color-bar');
      expect(css).toContain('.albert-color-sv');
      expect(css).toContain('.albert-color-hue');
      expect(css).toContain('.albert-color-pipette-btn');
      expect(css).toContain('.albert-color-frame-canvas');
      expect(css).toContain('.albert-color-loupe');
    } finally {
      useAlbertStore.setState({
        config: prevConfig,
        valetEditorOpen: prevOpen,
        valetEditingButton: prevEditing,
        valetPrefillSlot: prevPrefill,
      });
    }
  });

  it('keeps brand-pill and module tabs locked in non-wrapping .topbar-lead even when selection badges are visible', () => {
    const prevState = useAlbertStore.getState();
    try {
      useAlbertStore.setState({
        selectionRaw: {
          hasSequence: true,
          sequenceID: 'seq-1',
          sequenceName: 'Main',
          editableClips: [{ nodeId: 'm1', name: 'MOGRT', controls: [] }, { nodeId: 'm2', name: 'MOGRT 2', controls: [] }],
        } as unknown as ReturnType<typeof useAlbertStore.getState>['selectionRaw'],
        clipEffectsState: {
          hasClip: true,
          clipName: 'C0563.MP4',
          components: [{}, {}],
        } as unknown as ReturnType<typeof useAlbertStore.getState>['clipEffectsState'],
        animatedPropsState: {
          hasClip: true,
          properties: [{}, {}],
        } as unknown as ReturnType<typeof useAlbertStore.getState>['animatedPropsState'],
      });
      const html = renderToStaticMarkup(React.createElement(TopBar));
      expect(html).toContain('<div class="topbar-lead"><div class="brand-pill"');
      expect(html).toContain('<span class="tab-badge">2</span>');

      const css = fs.readFileSync(
        path.resolve(__dirname, '../src/client/styles/theme.css'),
        'utf8',
      );
      expect(css).toMatch(/\.topbar\s*\{[^}]*flex-wrap:\s*nowrap/s);
      expect(css).toMatch(/\.topbar-lead\s*\{[^}]*flex-wrap:\s*nowrap/s);
      expect(css).toMatch(/\.brand-pill\s*\{[^}]*flex-shrink:\s*0/s);
      expect(css).toMatch(/\.tab-badge\s*\{[^}]*flex-shrink:\s*0/s);
    } finally {
      useAlbertStore.setState({
        selectionRaw: prevState.selectionRaw,
        clipEffectsState: prevState.clipEffectsState,
        animatedPropsState: prevState.animatedPropsState,
      });
    }
  });

  it('switches TopBar seamlessly from full labels -> icon-only -> + overflow menu across all widths without wrapping', () => {
    const badges = { edit: 1, controls: 3, curves: 2 };

    // 1. Wide desktop panel: full labeled mode
    const wide = computeTopBarLayout(1240, 'controls', badges, 2);
    expect(wide.mode).toBe('full');
    expect(wide.showTabLabels).toBe(true);
    expect(wide.showBrandText).toBe(true);
    expect(wide.overflowModules).toEqual([]);
    expect(wide.overflowOptions).toEqual([]);

    // 2. Medium Premiere width (~900px where screenshot previously wrapped onto 2 lines):
    //    all 8 tool icons + all options stay on ONE line
    const medium = computeTopBarLayout(900, 'browse', badges, 1);
    expect(medium.mode).toBe('icons');
    expect(medium.showTabLabels).toBe(false);
    expect(medium.visibleModules).toHaveLength(8);
    expect(medium.overflowModules).toEqual([]);
    expect(medium.overflowOptions).toEqual([]);

    // 3. Narrow portrait panel (~420px): shows subset of tool icons + '+' overflow button, keeping activeTab directly visible
    const portrait = computeTopBarLayout(420, 'valet', badges, 1);
    expect(portrait.mode).toBe('overflow');
    expect(portrait.visibleModules).toContain('valet');
    expect(portrait.overflowModules.length).toBeGreaterThan(0);
    expect(portrait.overflowOptions).toEqual([]);

    // 4. Ultra-narrow sidebar (~280px): keeps Concierge/Settings on row and folds secondary options into '+' menu
    const tiny = computeTopBarLayout(280, 'curves', badges, 1);
    expect(tiny.mode).toBe('overflow');
    expect(tiny.visibleModules).toContain('curves');
    expect(tiny.overflowModules.length).toBeGreaterThan(0);
    expect(tiny.overflowOptions).toEqual(['layouts', 'favorites', 'addFolder', 'refresh']);
  });
});
