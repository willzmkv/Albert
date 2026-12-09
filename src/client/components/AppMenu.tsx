import React, { useEffect, useMemo } from 'react';
import { Menu as MenuIcon, Sparkles } from 'lucide-react';
import { useAlbertStore } from '../state/useAlbertStore';
import { DEFAULT_CONCIERGE_SHORTCUT, resolveEffectiveShortcut } from '../../shared/shortcuts';
import { getGroupOrder, type WorkspaceModuleId } from '../workspace/workspaceTree';
import { isRunningInCep } from '../cepBridge';
import { buildGlobalMenuEntries } from '../globalMenu';
import { listenPanelFlyout, setPanelFlyout } from '../hostFlyout';
import { MenuButton } from './PremiereMenu';
import { useI18n } from '../useI18n';
import { disabledModulesFor } from '../../shared/features';

/**
 * Global Albert actions. Inside Premiere they live in the panel flyout (≡ beside the "Albert" tab),
 * so nothing is drawn in the panel; in standalone preview a slim strip hosts the same menu.
 */
export const AppMenu: React.FC = () => {
  const { tx, lang } = useI18n();
  const workspace = useAlbertStore((s) => s.workspace);
  const workspacePresets = useAlbertStore((s) => s.workspacePresets);
  const commandBarOpen = useAlbertStore((s) => s.commandBarOpen);
  const conciergeShortcutRaw = useAlbertStore((s) => s.config.conciergeShortcut);
  const experimentalPanels = useAlbertStore((s) => s.config.experimentalPanels);
  const favoritesOnly = useAlbertStore((s) => s.favoritesOnly);
  const scanning = useAlbertStore((s) => s.scanning);
  const editableCount = useAlbertStore((s) => s.selectionRaw?.editableClips.length ?? 0);
  const animatedCount = useAlbertStore((s) => s.animatedPropsState?.properties.length ?? 0);
  const effectsCompCount = useAlbertStore((s) => s.clipEffectsState?.components.length ?? 0);
  const focusOrOpenModuleInWorkspace = useAlbertStore((s) => s.focusOrOpenModuleInWorkspace);
  const applyBuiltinWorkspacePreset = useAlbertStore((s) => s.applyBuiltinWorkspacePreset);
  const saveCustomWorkspacePreset = useAlbertStore((s) => s.saveCustomWorkspacePreset);
  const applyCustomWorkspacePreset = useAlbertStore((s) => s.applyCustomWorkspacePreset);
  const deleteCustomWorkspacePreset = useAlbertStore((s) => s.deleteCustomWorkspacePreset);
  const openConcierge = useAlbertStore((s) => s.openConcierge);
  const setCommandBarOpen = useAlbertStore((s) => s.setCommandBarOpen);
  const setFavoritesOnly = useAlbertStore((s) => s.setFavoritesOnly);
  const refreshLibraries = useAlbertStore((s) => s.refreshLibraries);
  const addFolder = useAlbertStore((s) => s.addFolder);
  const setSettingsOpen = useAlbertStore((s) => s.setSettingsOpen);

  const conciergeShortcut = resolveEffectiveShortcut(conciergeShortcutRaw, DEFAULT_CONCIERGE_SHORTCUT);
  const inCep = isRunningInCep();

  const openModules = useMemo(() => {
    const set = new Set<WorkspaceModuleId>();
    const groups = getGroupOrder(workspace.root);
    if (workspace.maximizedGroupId) {
      const maxG = groups.find((g) => g.id === workspace.maximizedGroupId);
      const mod = maxG ? workspace.tabsById[maxG.activeTabId]?.module : undefined;
      if (mod) set.add(mod);
      return set;
    }
    for (const g of groups) {
      const mod = workspace.tabsById[g.activeTabId]?.module;
      if (mod) set.add(mod);
    }
    return set;
  }, [workspace]);

  const paneCount = getGroupOrder(workspace.root).length;

  const entries = useMemo(
    () =>
      buildGlobalMenuEntries({
        tx,
        openModules,
        disabledModules: disabledModulesFor({ experimentalPanels }),
        badgeCounts: { edit: editableCount, controls: effectsCompCount, curves: animatedCount },
        paneCount,
        savedLayouts: workspacePresets,
        favoritesOnly,
        scanning,
        conciergeShortcut,
        actions: {
          focusModule: (mod) => focusOrOpenModuleInWorkspace(mod),
          applyBuiltinLayout: applyBuiltinWorkspacePreset,
          saveLayout: saveCustomWorkspacePreset,
          applySavedLayout: applyCustomWorkspacePreset,
          deleteSavedLayout: deleteCustomWorkspacePreset,
          openConcierge: () => openConcierge('concierge'),
          setFavoritesOnly,
          addFolder: () => void addFolder(),
          refreshLibraries: () => void refreshLibraries(),
          openSettings: () => setSettingsOpen(true),
        },
      }),
    // tx is recreated every render; the language is its only real input.
    [
      lang,
      openModules,
      experimentalPanels,
      editableCount,
      effectsCompCount,
      animatedCount,
      paneCount,
      workspacePresets,
      favoritesOnly,
      scanning,
      conciergeShortcut,
    ],
  );

  useEffect(() => {
    if (!inCep) return;
    return listenPanelFlyout();
  }, [inCep]);

  useEffect(() => {
    if (inCep) setPanelFlyout(entries);
  }, [inCep, entries]);

  if (inCep) return null;

  return (
    <header className="app-strip">
      <div className="brand-pill" title="Albert">
        <svg className="brand-logo-svg" viewBox="16 22 208 166" width={19} height={15} aria-hidden="true">
          <path
            d="M 80 26 C 46 38, 22 64, 20 82 C 42 114, 80 150, 116 184 C 98 140, 88 86, 80 26 Z"
            fill="currentColor"
          />
          <path
            d="M 160 26 C 194 38, 218 64, 220 82 C 198 114, 160 150, 124 184 C 142 140, 152 86, 160 26 Z"
            fill="currentColor"
          />
          <polygon points="90,36 113,48 113,60 90,72 82,54" fill="var(--accent)" />
          <polygon points="150,36 127,48 127,60 150,72 158,54" fill="var(--accent)" />
          <rect x="115" y="47" width="10" height="14" rx="3" fill="var(--accent-hover)" />
          <circle cx="120" cy="96" r="3.8" fill="currentColor" fillOpacity={0.78} />
          <circle cx="120" cy="116" r="3.8" fill="currentColor" fillOpacity={0.78} />
        </svg>
        <span className="brand-name">Albert</span>
      </div>
      <div className="app-strip-tools">
        <button
          type="button"
          className={`icon-btn ${commandBarOpen ? 'active' : ''}`}
          title={tx(
            `Concierge — Search effects, transitions, Plates & commands (${conciergeShortcut})`,
            `Concierge — Buscar efeitos, transições, Plates e comandos (${conciergeShortcut})`,
          )}
          aria-label={tx('Open Concierge', 'Abrir Concierge')}
          onClick={() => {
            if (commandBarOpen) setCommandBarOpen(false);
            else openConcierge('concierge');
          }}
        >
          <Sparkles size={13} />
        </button>
        <MenuButton
          className="icon-btn"
          label={tx('Albert menu', 'Menu do Albert')}
          entries={entries}
          align="end"
        >
          <MenuIcon size={13} />
        </MenuButton>
      </div>
    </header>
  );
};
