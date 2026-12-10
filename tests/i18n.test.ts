import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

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
import { AssetGrid } from '../src/client/components/AssetGrid';
import { CurvesPanel } from '../src/client/components/CurvesPanel';
import { SettingsModal } from '../src/client/components/SettingsModal';
import { AppMenu } from '../src/client/components/AppMenu';
import { TraysSubView } from '../src/client/components/TraysSubView';
import { useAlbertStore } from '../src/client/state/useAlbertStore';
import { normalizeAlbertLanguage, pickLocale } from '../src/client/useI18n';
import type { AlbertLanguage } from '../src/shared/types';

describe('i18n Localization (English default & Português (Brasil))', () => {
  const initialState = (() => {
    const s = useAlbertStore.getState();
    return {
      config: s.config,
      settingsOpen: s.settingsOpen,
      clipEffectsState: s.clipEffectsState,
      statusMessage: s.statusMessage,
      inPremiere: s.inPremiere,
      traysItems: s.traysItems,
      traysScope: s.traysScope,
    };
  })();

  afterEach(() => {
    useAlbertStore.setState(initialState);
  });

  it('defaults fresh config to en and handles pickLocale / normalizeAlbertLanguage edge cases', () => {
    expect(normalizeAlbertLanguage(useAlbertStore.getState().config.language)).toBe('en');
    expect(normalizeAlbertLanguage(undefined)).toBe('en');
    expect(normalizeAlbertLanguage('en')).toBe('en');
    expect(normalizeAlbertLanguage('pt-BR')).toBe('pt-BR');
    expect(normalizeAlbertLanguage('pt_br')).toBe('pt-BR');
    expect(normalizeAlbertLanguage('fr-FR')).toBe('en');

    expect(pickLocale('en', 'Apply curve', 'Aplicar curva')).toBe('Apply curve');
    expect(pickLocale('pt-BR', 'Apply curve', 'Aplicar curva')).toBe('Aplicar curva');
    expect(pickLocale(undefined, 'Ready', 'Pronto')).toBe('Ready');
    expect(pickLocale('unknown' as unknown as AlbertLanguage, 'Ready', 'Pronto')).toBe('Ready');
  });

  it('renders App, AppMenu, SettingsModal, TraysSubView, and CurvesPanel in English under default en config', () => {
    useAlbertStore.setState({
      config: { ...initialState.config, language: 'en' },
      settingsOpen: true,
      statusMessage: null,
      inPremiere: false,
      clipEffectsState: null,
      traysScope: 'general',
      traysItems: [],
    });

    const appHtml = renderToStaticMarkup(React.createElement(App));
    expect(appHtml).toContain('Ready');
    expect(appHtml).toContain('Standalone Preview');

    const topBarHtml = renderToStaticMarkup(React.createElement(AppMenu));
    expect(topBarHtml).toContain('aria-label="Open Concierge"');
    expect(topBarHtml).toContain('aria-label="Albert menu"');
    expect(topBarHtml).not.toContain('placeholder="Search MOGRTs, transitions, SFX, videos..."');

    const assetGridHtml = renderToStaticMarkup(React.createElement(AssetGrid));
    expect(assetGridHtml).toContain('placeholder="Search MOGRTs, transitions, SFX, videos..."');

    const settingsHtml = renderToStaticMarkup(React.createElement(SettingsModal));
    expect(settingsHtml).toContain('Settings — Albert');
    expect(settingsHtml).toContain('Language / Idioma');
    // The language control is a Premiere-style dropdown: only the selected option is in the DOM until it opens.
    expect(settingsHtml).toContain('English (US)');
    expect(settingsHtml).toContain('aria-haspopup="listbox"');
    expect(settingsHtml).toContain('Asset &amp; MOGRT Folders');
    expect(settingsHtml).toContain('Pin the Valet to the bottom bar');
    expect(settingsHtml).not.toContain('Valet &amp; Trays');
    expect(settingsHtml).toContain('Updates (Albert v');
    expect(settingsHtml).toContain('Check now');

    const traysHtml = renderToStaticMarkup(React.createElement(TraysSubView));
    expect(traysHtml).toContain('Capture Timeline Selection');
    expect(traysHtml).toContain('General');
    expect(traysHtml).toContain('Project');
    expect(traysHtml).toContain('No Trays in this profile.');

    const curvesHtml = renderToStaticMarkup(React.createElement(CurvesPanel));
    expect(curvesHtml).toContain('No clip selected');
    expect(curvesHtml).toContain('No clip selected on Timeline');
  });

  it('switches App, AppMenu, SettingsModal, TraysSubView, and CurvesPanel to Portuguese when config.language is pt-BR', () => {
    useAlbertStore.setState({
      config: { ...initialState.config, language: 'pt-BR' },
      settingsOpen: true,
      statusMessage: null,
      inPremiere: false,
      clipEffectsState: null,
      traysScope: 'general',
      traysItems: [],
    });

    const appHtml = renderToStaticMarkup(React.createElement(App));
    expect(appHtml).toContain('Pronto');
    expect(appHtml).toContain('Preview Standalone');

    const topBarHtml = renderToStaticMarkup(React.createElement(AppMenu));
    expect(topBarHtml).toContain('aria-label="Abrir Concierge"');
    expect(topBarHtml).toContain('aria-label="Menu do Albert"');
    expect(topBarHtml).not.toContain('placeholder="Buscar MOGRTs, transições, SFX, vídeos..."');

    const assetGridHtml = renderToStaticMarkup(React.createElement(AssetGrid));
    expect(assetGridHtml).toContain('placeholder="Buscar MOGRTs, transições, SFX, vídeos..."');

    const settingsHtml = renderToStaticMarkup(React.createElement(SettingsModal));
    expect(settingsHtml).toContain('Configurações — Albert');
    expect(settingsHtml).toContain('Idioma / Language');
    expect(settingsHtml).toContain('Pastas de Assets e MOGRTs');
    expect(settingsHtml).toContain('Fixar o Valet na barra inferior');
    expect(settingsHtml).not.toContain('Valet &amp; Trays');
    expect(settingsHtml).toContain('Atualizações (Albert v');
    expect(settingsHtml).toContain('Verificar agora');

    const traysHtml = renderToStaticMarkup(React.createElement(TraysSubView));
    expect(traysHtml).toContain('Capturar Seleção da Timeline');
    expect(traysHtml).toContain('Geral');
    expect(traysHtml).toContain('Projeto');
    expect(traysHtml).toContain('Nenhum Tray neste perfil.');

    const curvesHtml = renderToStaticMarkup(React.createElement(CurvesPanel));
    expect(curvesHtml).toContain('Nenhum clipe selecionado');
    expect(curvesHtml).toContain('Nenhum clipe selecionado na Timeline');
  });
});
