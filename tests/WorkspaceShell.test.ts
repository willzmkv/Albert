import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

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

describe('WorkspaceShell & Multi-Pane Tiling SSR', () => {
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

  it('renders dockable ValetPanel (Botões + Trays) and ValetSlotEditorModal cleanly via SSR', () => {
    const prevWs = useAlbertStore.getState().workspace;
    const prevSub = useAlbertStore.getState().valetSubView;
    const prevEd = useAlbertStore.getState().valetEditorOpen;
    const prevProfiles = useAlbertStore.getState().valetProfiles;
    const prevActive = useAlbertStore.getState().activeValetProfileId;

    try {
      useAlbertStore.setState({
        workspace: createSinglePaneWorkspace('valet'),
        valetSubView: 'buttons',
        valetEditorOpen: false,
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
      });
      const buttonsHtml = renderToStaticMarkup(React.createElement(App));
      expect(buttonsHtml).toContain('valet-panel');
      expect(buttonsHtml).toContain('Ajuste');
      expect(buttonsHtml).not.toContain('draggable="true"');

      useAlbertStore.setState({ valetSubView: 'trays', valetEditorOpen: true });
      const traysAndModalHtml = renderToStaticMarkup(React.createElement(App));
      expect(traysAndModalHtml).toContain('trays-subview');
      expect(traysAndModalHtml).toContain('Capturar Seleção da Timeline');
      expect(traysAndModalHtml).toContain('valet-editor-modal');

      // BrowsePanel includes PointerEvents splitter without max-height 118px CSS lock
      useAlbertStore.setState({ workspace: createSinglePaneWorkspace('browse') });
      const browseHtml = renderToStaticMarkup(React.createElement(App));
      expect(browseHtml).toContain('browse-splitter');
      expect(browseHtml).toContain('aria-label="Redimensionar painel de pastas do Browse"');
      const css = fs.readFileSync(
        path.resolve(__dirname, '../src/client/styles/theme.css'),
        'utf8',
      );
      expect(css).not.toContain('max-height: 118px');
      expect(css).toContain('.browse-splitter.is-stacked');
    } finally {
      useAlbertStore.setState({
        workspace: prevWs,
        valetSubView: prevSub,
        valetEditorOpen: prevEd,
        valetProfiles: prevProfiles,
        activeValetProfileId: prevActive,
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
});
