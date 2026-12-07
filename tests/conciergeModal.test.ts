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

import { hostApi } from '../src/client/cepBridge';
import * as fsBridge from '../src/node/fsBridge';
import { SettingsModal } from '../src/client/components/SettingsModal';
import { TopBar } from '../src/client/components/TopBar';
import { WorkspaceCommandBar } from '../src/client/components/WorkspaceCommandBar';
import { useAlbertStore } from '../src/client/state/useAlbertStore';

describe('Concierge Modal & Store Integration', () => {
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

  it('renders unified Spotlight effects, Plates, commands, and records 21-day usage on apply', async () => {
    const prevCatalog = useAlbertStore.getState().effectsCatalog;
    const prevPlates = useAlbertStore.getState().albertEffectPresets;
    const prevOpen = useAlbertStore.getState().commandBarOpen;
    const prevMode = useAlbertStore.getState().commandBarMode;
    const prevUsage = useAlbertStore.getState().conciergeUsage;

    const cepSpy = vi.spyOn(fsBridge, 'isNodeAvailable').mockReturnValue(false);
    const applyFxSpy = vi
      .spyOn(hostApi, 'applyInstalledEffect')
      .mockResolvedValue({ appliedCount: 1 });
    const applyStackSpy = vi.spyOn(hostApi, 'applyEffectStackPreset').mockResolvedValue({
      appliedComponents: 2,
      skippedComponents: [],
      updatedParams: 3,
    });
    const refreshClipSpy = vi
      .spyOn(useAlbertStore.getState(), 'refreshClipEffects')
      .mockResolvedValue();
    const refreshAnimSpy = vi
      .spyOn(useAlbertStore.getState(), 'refreshAnimatedProperties')
      .mockResolvedValue();

    try {
      useAlbertStore.setState({
        effectsCatalog: {
          videoEffects: ['Gaussian Blur', 'Lumetri Color'],
          audioEffects: ['Multiband Compressor'],
          videoTransitions: ['Cross Dissolve'],
          audioTransitions: ['Constant Power'],
        },
        albertEffectPresets: [
          {
            id: 'plate-test-1',
            name: 'Cinematic Pop',
            folderPath: 'Plates',
            source: 'albert',
            createdAt: '2026-12-04T00:00:00.000Z',
            components: [
              { displayName: 'Lumetri Color', matchName: 'AE.ADBE Lumetri', mediaType: 'video', params: [] },
              { displayName: 'Gaussian Blur', matchName: 'AE.ADBE Gaussian Blur 2', mediaType: 'video', params: [] },
            ],
          },
        ],
        commandBarOpen: true,
        commandBarMode: 'concierge',
        conciergeUsage: {},
        conciergeTargetState: {
          hasSequence: true,
          selectedCount: 0,
          playheadCount: 1,
          hasTargetedTrack: true,
          mode: 'playhead',
        },
      });

      const spotlightHtml = renderToStaticMarkup(React.createElement(WorkspaceCommandBar));
      expect(spotlightHtml).toContain('aria-label="Concierge — Busca &amp; Comandos"');
      expect(spotlightHtml).toContain('Gaussian Blur');
      expect(spotlightHtml).toContain('Cinematic Pop');
      expect(spotlightHtml).toContain('Plate · 2 efeito(s)');
      expect(spotlightHtml).toContain('Alvo: sob a agulha nas trilhas alvo');

      // Applying effect from Concierge enables playhead fallback and records usage
      await useAlbertStore
        .getState()
        .applyConciergeCatalogEffect('Gaussian Blur', 'videoEffect', 'videoEffect:Gaussian Blur');
      expect(applyFxSpy).toHaveBeenCalledWith({
        effectName: 'Gaussian Blur',
        effectKind: 'videoEffect',
        usePlayheadFallback: true,
      });
      expect(useAlbertStore.getState().conciergeUsage['videoEffect:Gaussian Blur']?.count).toBe(1);

      // Applying preset from Concierge forwards exactCurve (false) and playhead fallback
      const plate = useAlbertStore.getState().albertEffectPresets[0];
      await useAlbertStore.getState().applyConciergePreset(plate, `preset:${plate.id}`);
      expect(applyStackSpy).toHaveBeenCalledWith({
        components: plate.components,
        usePlayheadFallback: true,
        exactCurve: false,
      });
      expect(useAlbertStore.getState().conciergeUsage[`preset:${plate.id}`]?.count).toBe(1);
    } finally {
      useAlbertStore.setState({
        effectsCatalog: prevCatalog,
        albertEffectPresets: prevPlates,
        commandBarOpen: prevOpen,
        commandBarMode: prevMode,
        conciergeUsage: prevUsage,
        conciergeTargetState: null,
      });
      cepSpy.mockRestore();
      applyFxSpy.mockRestore();
      applyStackSpy.mockRestore();
      refreshClipSpy.mockRestore();
      refreshAnimSpy.mockRestore();
    }
  });

  it('renders custom Concierge shortcut dynamically in TopBar and SettingsModal recorder', () => {
    const prevCfg = useAlbertStore.getState().config;
    const prevSettings = useAlbertStore.getState().settingsOpen;
    try {
      useAlbertStore.setState({
        settingsOpen: true,
        config: {
          ...prevCfg,
          conciergeShortcut: 'Alt+Space',
          conciergeCommandShortcut: 'Ctrl+Shift+P',
        },
      });
      const settingsHtml = renderToStaticMarkup(React.createElement(SettingsModal));
      expect(settingsHtml).toContain('aria-label="Personalizar atalho do Concierge"');
      expect(settingsHtml).toContain('Alt+Space');
      expect(settingsHtml).toContain('Ctrl+Shift+P');
      expect(settingsHtml).toContain('Valet &amp; Trays');
      expect(settingsHtml).toContain('Atualizações');
      expect(settingsHtml).toContain('albert-update.json');

      const topBarHtml = renderToStaticMarkup(React.createElement(TopBar));
      expect(topBarHtml).toContain('(Alt+Space)');
      expect(topBarHtml).not.toContain('(Ctrl+K)');
    } finally {
      useAlbertStore.setState({ config: prevCfg, settingsOpen: prevSettings });
    }
  });

  it('renders valetPinnedBottom toggle and optional default text MOGRT note in PT-BR and EN', () => {
    const prevCfg = useAlbertStore.getState().config;
    const prevSettings = useAlbertStore.getState().settingsOpen;
    try {
      useAlbertStore.setState({
        settingsOpen: true,
        config: {
          ...prevCfg,
          language: 'pt-BR',
          valetPinnedBottom: true,
        },
      });
      const ptHtml = renderToStaticMarkup(React.createElement(SettingsModal));
      expect(ptHtml).toContain('Fixar Valet + Trays na barra inferior (ocultar cabeçalho)');
      expect(ptHtml).toContain('Opcional — usa Basic Title do Premiere se vazio');
      expect(ptHtml).toContain('checked=""');

      useAlbertStore.setState({
        settingsOpen: true,
        config: {
          ...prevCfg,
          language: 'en',
          valetPinnedBottom: false,
        },
      });
      const enHtml = renderToStaticMarkup(React.createElement(SettingsModal));
      expect(enHtml).toContain('Pin Valet + Trays to bottom bar (hide pane header)');
      expect(enHtml).toContain('Auto-uses Premiere Basic Title when empty');
    } finally {
      useAlbertStore.setState({ config: prevCfg, settingsOpen: prevSettings });
    }
  });
});
