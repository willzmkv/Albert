import fs from 'node:fs';
import os from 'node:os';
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

import { hostApi } from '../src/client/cepBridge';
import * as fsBridge from '../src/node/fsBridge';
import {
  getControlSurfaceHotkeyPath,
  getControlSurfaceRecorderLockPath,
  setControlSurfaceHotkeyRecorderActive,
  startControlSurfaceHotkeyWatcher,
} from '../src/node/controlSurfaceClient';
import { writeAtomicUtf8 } from '../src/node/atomicFs';
import {
  ALBERT_EFFECT_DND_MIME,
  attachEffectDragToDataTransfer,
  clearInternalEffectDrag,
  getActiveInternalEffectDrag,
} from '../src/client/workspace/effectDragBridge';
import { SettingsModal } from '../src/client/components/SettingsModal';
import { AppMenu } from '../src/client/components/AppMenu';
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
      expect(spotlightHtml).toContain('role="option"');
      expect(spotlightHtml).toContain('draggable="true"');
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

  it('renders custom Concierge shortcut dynamically in AppMenu and SettingsModal recorder', () => {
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
      expect(settingsHtml).not.toContain('Valet &amp; Trays'); // the Trays are no longer part of the Valet
      expect(settingsHtml).toContain('Atualizações');
      expect(settingsHtml).toContain('albert-update.json');

      const topBarHtml = renderToStaticMarkup(React.createElement(AppMenu));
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
      expect(ptHtml).toContain('Fixar o Valet na barra inferior (ocultar cabeçalho)');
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
      expect(enHtml).toContain('Pin the Valet to the bottom bar (hide pane header)');
      expect(enHtml).toContain('Auto-uses Premiere Basic Title when empty');
    } finally {
      useAlbertStore.setState({ config: prevCfg, settingsOpen: prevSettings });
    }
  });

  it('switches to Albert CEP extension on native ControlSurface hotkey, watches hotkey.json, toggles recorder.lock, and prepares effect drag DataTransfer', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-hk-'));
    const g = globalThis as unknown as {
      __adobe_cep__?: { requestOpenExtension?: (id: string, params?: string) => void };
      document?: { hasFocus?: () => boolean; visibilityState?: string };
      window?: { focus?: () => void; dispatchEvent?: (ev: unknown) => boolean };
    };
    const prevCep = g.__adobe_cep__;
    const prevDoc = g.document;
    const prevWindow = g.window;
    const prevOpen = useAlbertStore.getState().commandBarOpen;
    const prevMode = useAlbertStore.getState().commandBarMode;

    try {
      // 1. Recorder lock create & remove
      setControlSurfaceHotkeyRecorderActive(true, tmpDir);
      expect(fs.existsSync(getControlSurfaceRecorderLockPath(tmpDir))).toBe(true);
      setControlSurfaceHotkeyRecorderActive(false, tmpDir);
      expect(fs.existsSync(getControlSurfaceRecorderLockPath(tmpDir))).toBe(false);

      // 2. Native hotkey watcher ignores stale seq on disk and delivers incremented seq events
      const hotkeyPath = getControlSurfaceHotkeyPath(tmpDir);
      writeAtomicUtf8(
        hotkeyPath,
        JSON.stringify({ version: 1, seq: 5, mode: 'concierge', shortcut: 'Ctrl+Alt+Space', timestampMs: 1000 }),
      );
      const received: Array<{ seq: number; mode: string }> = [];
      const stopWatch = startControlSurfaceHotkeyWatcher(
        (evt) => {
          received.push({ seq: evt.seq, mode: evt.mode });
        },
        { localAppData: tmpDir, pollMs: 80 },
      );

      writeAtomicUtf8(
        hotkeyPath,
        JSON.stringify({ version: 1, seq: 6, mode: 'concierge', shortcut: 'Ctrl+Alt+Space', timestampMs: 2000 }),
      );
      await new Promise((r) => setTimeout(r, 150));
      stopWatch();
      expect(received).toEqual([{ seq: 6, mode: 'concierge' }]);

      // 3. triggerConciergeFromNativeHotkey focuses com.albert.premiere.panel & keeps Concierge open when another panel had focus
      const openExtCalls: string[] = [];
      let focusCalls = 0;
      let panelFocused = false;
      g.__adobe_cep__ = {
        requestOpenExtension: (id: string) => {
          openExtCalls.push(id);
        },
      };
      g.document = {
        hasFocus: () => panelFocused,
        get visibilityState() {
          return panelFocused ? 'visible' : 'hidden';
        },
      };
      g.window = {
        focus: () => {
          focusCalls++;
        },
      };

      // Even if Concierge was already open in background while user was in Effect Controls (!hasFocus), keep it open
      useAlbertStore.setState({ commandBarOpen: true, commandBarMode: 'concierge', settingsOpen: false });
      useAlbertStore.getState().triggerConciergeFromNativeHotkey('concierge');
      expect(openExtCalls).toEqual(['com.albert.premiere.panel']);
      expect(focusCalls).toBe(1);
      expect(useAlbertStore.getState().commandBarOpen).toBe(true);

      // Once debounce passes and panel IS focused, pressing again toggles closed
      await new Promise((r) => setTimeout(r, 290));
      panelFocused = true;
      useAlbertStore.getState().triggerConciergeFromNativeHotkey('concierge');
      expect(useAlbertStore.getState().commandBarOpen).toBe(false);

      // 4. Concierge DataTransfer drag attachment attaches both MIME payload and .albertbricks file
      const transferMap = new Map<string, string>();
      const ghostEl = { textContent: '' } as unknown as HTMLElement;
      let dragImgSet = false;
      const dt = {
        effectAllowed: '',
        dropEffect: '',
        setData: (mime: string, val: string) => {
          transferMap.set(mime, val);
        },
        setDragImage: () => {
          dragImgSet = true;
        },
      } as unknown as DataTransfer;

      attachEffectDragToDataTransfer(
        dt,
        {
          payloadKind: 'catalog',
          label: 'Gaussian Blur',
          hasVideo: true,
          hasAudio: false,
          effects: [{ effectName: 'Gaussian Blur', effectKind: 'videoEffect' }],
        },
        'C:\\Temp\\fx.albertbricks',
        ghostEl,
      );
      expect(transferMap.get(ALBERT_EFFECT_DND_MIME)).toContain('Gaussian Blur');
      expect(transferMap.get('com.adobe.cep.dnd.file.0')).toBe('C:\\Temp\\fx.albertbricks');
      expect(dragImgSet).toBe(true);
      expect(ghostEl.textContent).toBe('Gaussian Blur');
      expect(getActiveInternalEffectDrag()?.payload.label).toBe('Gaussian Blur');
      clearInternalEffectDrag();
    } finally {
      g.__adobe_cep__ = prevCep;
      g.document = prevDoc;
      g.window = prevWindow;
      useAlbertStore.setState({ commandBarOpen: prevOpen, commandBarMode: prevMode });
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
