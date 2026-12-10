// @vitest-environment jsdom
import './domSetup';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { disabledModulesFor, EXPERIMENTAL_MODULES, experimentalPanelsOn } from '../src/shared/features';
import {
  createSinglePaneWorkspace,
  createWorkspacePreset,
  getGroupOrder,
  stripModules,
  type WorkspaceModuleId,
} from '../src/client/workspace/workspaceTree';
import { buildGlobalMenuEntries } from '../src/client/globalMenu';
import { getBuiltinWorkspaceCommands, parseWorkspaceCommand } from '../src/client/workspace/workspaceCommands';
import { useAlbertStore } from '../src/client/state/useAlbertStore';
import { SettingsModal } from '../src/client/components/SettingsModal';

// The Effects and Effect Controls panels are switched off (shared/features.ts). The code stays; the UI hides them, and
// only a development checkout (EXPERIMENTAL_PANELS_TOGGLE = true) can turn them back on. The release ships with the
// switch off, so this file runs as a development checkout unless a test says otherwise.
vi.mock('../src/shared/features', async () => {
  const actual = await vi.importActual<typeof import('../src/shared/features')>('../src/shared/features');
  return {
    ...actual,
    EXPERIMENTAL_PANELS_TOGGLE: true,
    experimentalPanelsOn: (config: Parameters<typeof actual.experimentalPanelsOn>[0]) => actual.experimentalPanelsOnWith(true, config),
    disabledModulesFor: (config: Parameters<typeof actual.disabledModulesFor>[0]) => actual.disabledModulesWith(true, config),
  };
});

describe('release switch', () => {
  it('ships with the experimental panels off, whatever a saved config says', async () => {
    const real = await vi.importActual<typeof import('../src/shared/features')>('../src/shared/features');
    expect(real.EXPERIMENTAL_PANELS_TOGGLE).toBe(false);
    expect(real.experimentalPanelsOn({ experimentalPanels: true })).toBe(false);
    expect([...real.disabledModulesFor({ experimentalPanels: true })].sort()).toEqual(['controls', 'effects']);
  });
});

const modulesOf = (layout: ReturnType<typeof createWorkspacePreset>) =>
  Object.values(layout.tabsById)
    .map((t) => t.module)
    .sort();

describe('features: which panels are off', () => {
  it('turns Effects and Effect Controls off by default and on with the dev toggle', () => {
    expect([...EXPERIMENTAL_MODULES].sort()).toEqual(['controls', 'effects']);
    expect(experimentalPanelsOn({})).toBe(false);
    expect(experimentalPanelsOn(null)).toBe(false);
    expect(experimentalPanelsOn({ experimentalPanels: true })).toBe(true);
    expect([...disabledModulesFor({})].sort()).toEqual(['controls', 'effects']);
    expect(disabledModulesFor({ experimentalPanels: true }).size).toBe(0);
  });
});

describe('stripModules', () => {
  const off = new Set<WorkspaceModuleId>(['effects', 'controls']);

  it('leaves a layout alone when nothing in it is switched off', () => {
    const layout = createWorkspacePreset('edit-curves');
    expect(stripModules(layout, off)).toBe(layout);
    expect(stripModules(layout, new Set())).toBe(layout);
  });

  it('drops the switched-off panes and collapses the splits around them', () => {
    const studio = stripModules(createWorkspacePreset('studio'), off);
    expect(modulesOf(studio)).toEqual(['browse', 'curves']);
    expect(getGroupOrder(studio.root)).toHaveLength(2);
    expect(studio.focusedGroupId).toBeTruthy();
    expect(getGroupOrder(studio.root).map((g) => g.id)).toContain(studio.focusedGroupId);
  });

  it('turns a layout made only of switched-off panels into a single Browse pane', () => {
    for (const id of ['effects-controls'] as const) {
      const res = stripModules(createWorkspacePreset(id), off);
      expect(modulesOf(res)).toEqual(['browse']);
    }
    const controlsCurves = stripModules(createWorkspacePreset('controls-curves'), off);
    expect(modulesOf(controlsCurves)).toEqual(['curves']);
  });

  it('removes a switched-off tab from a group that has other tabs and keeps the group active tab valid', () => {
    let layout = createSinglePaneWorkspace('browse');
    const groupId = getGroupOrder(layout.root)[0].id;
    layout = {
      ...layout,
      root: { kind: 'group', id: groupId, tabIds: ['tab-1', 'tab-x', 'tab-y'], activeTabId: 'tab-x' },
      tabsById: {
        'tab-1': { id: 'tab-1', module: 'browse' },
        'tab-x': { id: 'tab-x', module: 'effects' },
        'tab-y': { id: 'tab-y', module: 'valet' },
      },
    };
    const res = stripModules(layout, off);
    const group = getGroupOrder(res.root)[0];
    expect(group.tabIds).toEqual(['tab-1', 'tab-y']);
    expect(group.tabIds).toContain(group.activeTabId);
    expect(Object.keys(res.tabsById)).toEqual(['tab-1', 'tab-y']);
  });
});

describe('store: switched-off panels cannot be opened', () => {
  let prevConfig: ReturnType<typeof useAlbertStore.getState>['config'];
  beforeEach(() => {
    prevConfig = useAlbertStore.getState().config;
    useAlbertStore.setState({ config: { ...prevConfig, experimentalPanels: false }, workspace: createSinglePaneWorkspace('browse') });
  });
  afterEach(() => {
    useAlbertStore.setState({ config: prevConfig });
  });

  const modules = () => modulesOf(useAlbertStore.getState().workspace);

  it('ignores a request to open Effects or Effect Controls', () => {
    useAlbertStore.getState().focusOrOpenModuleInWorkspace('effects');
    useAlbertStore.getState().focusOrOpenModuleInWorkspace('controls', { splitRight: true });
    useAlbertStore.getState().setActiveTab('controls');
    expect(modules()).toEqual(['browse']);
    useAlbertStore.getState().focusOrOpenModuleInWorkspace('curves');
    expect(modules()).toContain('curves'); // everything else still opens
  });

  it('applies a layout without the switched-off panels', () => {
    useAlbertStore.getState().applyBuiltinWorkspacePreset('studio');
    expect(modules()).toEqual(['browse', 'curves']);
    useAlbertStore.getState().applyBuiltinWorkspacePreset('effects-controls');
    expect(modules()).toEqual(['browse']);
  });

  it('removes the panels already open when they get switched off, and leaves them out of a saved layout', () => {
    useAlbertStore.getState().updateConfig({ experimentalPanels: true });
    useAlbertStore.getState().applyBuiltinWorkspacePreset('effects-controls');
    expect(modules()).toEqual(['controls', 'effects']);
    useAlbertStore.getState().updateConfig({ experimentalPanels: false });
    expect(modules()).toEqual(['browse']);
  });

  it('keeps the Plates panel available: it is what replaces plate creation and editing while those panels are off', () => {
    useAlbertStore.getState().focusOrOpenModuleInWorkspace('plates');
    expect(modules()).toContain('plates');
    useAlbertStore.getState().applyBuiltinWorkspacePreset('studio');
    useAlbertStore.getState().focusOrOpenModuleInWorkspace('plates', { splitRight: true });
    expect(modules()).toEqual(expect.arrayContaining(['browse', 'curves', 'plates']));
    expect(parseWorkspaceCommand('split r plates')).toMatchObject({ module: 'plates' });
    expect(parseWorkspaceCommand('open plates')).toMatchObject({ type: 'open-tab', module: 'plates' });
    expect(parseWorkspaceCommand('open plate')).toMatchObject({ module: 'plates' });
  });

  it('opens them again once the dev toggle is on', () => {
    useAlbertStore.getState().updateConfig({ experimentalPanels: true });
    useAlbertStore.getState().focusOrOpenModuleInWorkspace('effects');
    expect(modules()).toContain('effects');
    useAlbertStore.getState().updateConfig({ experimentalPanels: false });
  });
});

describe('menus and commands do not offer the switched-off panels', () => {
  const ctx = (disabled: Set<WorkspaceModuleId>) =>
    ({
      tx: (en: string) => en,
      openModules: new Set<WorkspaceModuleId>(),
      disabledModules: disabled,
      badgeCounts: {},
      paneCount: 1,
      savedLayouts: [],
      favoritesOnly: false,
      scanning: false,
      conciergeShortcut: 'Ctrl+Alt+K',
      actions: {} as never,
    }) as Parameters<typeof buildGlobalMenuEntries>[0];

  const ids = (entries: ReturnType<typeof buildGlobalMenuEntries>) =>
    entries.flatMap((e) => ('id' in e ? [e.id] : []));
  const layoutIds = (entries: ReturnType<typeof buildGlobalMenuEntries>) => {
    const layouts = entries.find((e) => 'id' in e && e.id === 'layouts') as { children: Array<{ id?: string }> };
    return layouts.children.flatMap((c) => (c.id ? [c.id] : []));
  };

  it('lists every module and layout when nothing is off', () => {
    const entries = buildGlobalMenuEntries(ctx(new Set()));
    expect(ids(entries)).toEqual(expect.arrayContaining(['module-effects', 'module-controls', 'module-curves']));
    expect(layoutIds(entries)).toEqual(expect.arrayContaining(['layout-effects-controls', 'layout-controls-curves', 'layout-effects-curves', 'layout-studio']));
  });

  it('drops Effects/Effect Controls and the layouts that need them, keeping layouts that still have two panes', () => {
    const entries = buildGlobalMenuEntries(ctx(new Set(['effects', 'controls'])));
    expect(ids(entries)).not.toContain('module-effects');
    expect(ids(entries)).not.toContain('module-controls');
    expect(ids(entries)).toEqual(expect.arrayContaining(['module-browse', 'module-curves', 'module-valet', 'module-plates']));
    const layouts = layoutIds(entries);
    expect(layouts).not.toContain('layout-effects-controls');
    expect(layouts).not.toContain('layout-controls-curves');
    expect(layouts).not.toContain('layout-effects-curves');
    expect(layouts).toEqual(expect.arrayContaining(['layout-studio', 'layout-edit-curves', 'layout-etiquette-folio', 'layout-single']));
  });

  it('hides the workspace commands that open or arrange those panels', () => {
    const all = getBuiltinWorkspaceCommands('en').map((c) => c.id);
    const off = getBuiltinWorkspaceCommands('en', new Set(['effects', 'controls'])).map((c) => c.id);
    for (const id of ['cmd-split-r-controls', 'cmd-split-r-effects', 'cmd-preset-fx-controls', 'cmd-preset-fx-curves', 'cmd-preset-controls-curves']) {
      expect(all).toContain(id);
      expect(off).not.toContain(id);
    }
    expect(off).toEqual(expect.arrayContaining(['cmd-split-r-curves', 'cmd-preset-studio', 'cmd-preset-single']));
  });
});

describe('Settings: the toggle exists only where the dev switch is on', () => {
  afterEach(() => {
    cleanup();
    useAlbertStore.setState({ settingsOpen: false });
    vi.resetModules();
    vi.doUnmock('../src/shared/features');
  });

  it('shows the option here and flips the setting', () => {
    useAlbertStore.setState({ settingsOpen: true });
    render(<SettingsModal />);
    const box = screen.getByLabelText(/Show the Effects and Effect Controls panels|Mostrar os painéis Effects/) as HTMLInputElement;
    expect(box.checked).toBe(false);
    box.click();
    expect(useAlbertStore.getState().config.experimentalPanels).toBe(true);
    useAlbertStore.getState().updateConfig({ experimentalPanels: false });
  });

  it('does not show the option, and ignores a saved on-setting, when the dev switch is off (public branch)', async () => {
    vi.resetModules();
    vi.doMock('../src/shared/features', async () => {
      const actual = await vi.importActual<typeof import('../src/shared/features')>('../src/shared/features');
      return { ...actual, EXPERIMENTAL_PANELS_TOGGLE: false, experimentalPanelsOn: () => false, disabledModulesFor: () => actual.EXPERIMENTAL_MODULES };
    });
    const features = await import('../src/shared/features');
    expect(features.EXPERIMENTAL_PANELS_TOGGLE).toBe(false);
    expect(features.experimentalPanelsOn({ experimentalPanels: true })).toBe(false);
    const { SettingsModal: PublicSettings } = await import('../src/client/components/SettingsModal');
    const { useAlbertStore: publicStore } = await import('../src/client/state/useAlbertStore');
    publicStore.setState({ settingsOpen: true });
    render(<PublicSettings />);
    expect(screen.queryByLabelText(/Show the Effects and Effect Controls panels|Mostrar os painéis Effects/)).toBeNull();
    publicStore.getState().updateConfig({ experimentalPanels: true });
    publicStore.getState().focusOrOpenModuleInWorkspace('effects');
    expect(Object.values(publicStore.getState().workspace.tabsById).map((t) => t.module)).not.toContain('effects');
  });
});
