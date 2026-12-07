import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AudioLines,
  ChevronDown,
  Columns2,
  FolderPlus,
  LayoutGrid,
  NotebookPen,
  RefreshCw,
  Settings,
  Sliders,
  SlidersHorizontal,
  Sparkles,
  Star,
  Wand2,
  Wrench,
  X,
} from 'lucide-react';
import { useAlbertStore } from '../state/useAlbertStore';
import {
  DEFAULT_CONCIERGE_SHORTCUT,
  resolveEffectiveShortcut,
} from '../../shared/shortcuts';
import { getGroupOrder, type WorkspaceModuleId } from '../workspace/workspaceTree';
import { useI18n } from '../useI18n';

export const TopBar: React.FC = () => {
  const { tx } = useI18n();
  const activeTab = useAlbertStore((s) => s.activeTab);
  const workspace = useAlbertStore((s) => s.workspace);
  const workspacePresets = useAlbertStore((s) => s.workspacePresets);
  const commandBarOpen = useAlbertStore((s) => s.commandBarOpen);
  const conciergeShortcutRaw = useAlbertStore((s) => s.config.conciergeShortcut);
  const conciergeShortcut = resolveEffectiveShortcut(
    conciergeShortcutRaw,
    DEFAULT_CONCIERGE_SHORTCUT,
  );
  const focusOrOpenModuleInWorkspace = useAlbertStore((s) => s.focusOrOpenModuleInWorkspace);
  const applyBuiltinWorkspacePreset = useAlbertStore((s) => s.applyBuiltinWorkspacePreset);
  const saveCustomWorkspacePreset = useAlbertStore((s) => s.saveCustomWorkspacePreset);
  const applyCustomWorkspacePreset = useAlbertStore((s) => s.applyCustomWorkspacePreset);
  const deleteCustomWorkspacePreset = useAlbertStore((s) => s.deleteCustomWorkspacePreset);
  const openConcierge = useAlbertStore((s) => s.openConcierge);
  const setCommandBarOpen = useAlbertStore((s) => s.setCommandBarOpen);
  const favoritesOnly = useAlbertStore((s) => s.favoritesOnly);
  const setFavoritesOnly = useAlbertStore((s) => s.setFavoritesOnly);
  const scanning = useAlbertStore((s) => s.scanning);
  const refreshLibraries = useAlbertStore((s) => s.refreshLibraries);
  const addFolder = useAlbertStore((s) => s.addFolder);
  const setSettingsOpen = useAlbertStore((s) => s.setSettingsOpen);
  const editableCount = useAlbertStore((s) => s.selectionRaw?.editableClips.length ?? 0);
  const animatedCount = useAlbertStore((s) => s.animatedPropsState?.properties.length ?? 0);
  const effectsCompCount = useAlbertStore((s) => s.clipEffectsState?.components.length ?? 0);

  const [layoutsOpen, setLayoutsOpen] = useState(false);
  const [newLayoutName, setNewLayoutName] = useState('');
  const layoutsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!layoutsOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (layoutsRef.current && !layoutsRef.current.contains(e.target as Node)) {
        setLayoutsOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLayoutsOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [layoutsOpen]);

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

  const handleModuleClick = (e: React.MouseEvent<HTMLButtonElement>, mod: WorkspaceModuleId) => {
    focusOrOpenModuleInWorkspace(mod, { splitRight: e.altKey });
  };

  const handleSaveLayout = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLayoutName.trim()) return;
    if (saveCustomWorkspacePreset(newLayoutName)) {
      setNewLayoutName('');
      setLayoutsOpen(false);
    }
  };

  const paneCount = getGroupOrder(workspace.root).length;

  return (
    <header className="topbar">
      <div className="brand-pill" title="Albert">
        <svg
          className="brand-logo-svg"
          viewBox="16 22 208 166"
          width={19}
          height={15}
          aria-hidden="true"
        >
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

      <div className="tabs">
        <button
          type="button"
          title={tx(
            'Browse (Media & MOGRTs) — click to focus or Alt+Click to split right',
            'Browse (Mídia e MOGRTs) — clique para focar ou Alt+Clique para dividir à direita',
          )}
          className={`tab-btn ${activeTab === 'browse' ? 'active' : openModules.has('browse') ? 'in-pane' : ''}`}
          onClick={(e) => handleModuleClick(e, 'browse')}
        >
          <LayoutGrid size={13} />
          <span className="tab-label">Browse</span>
        </button>
        <button
          type="button"
          title={tx(
            'Edit (MOGRT Controls) — click to focus or Alt+Click to split right',
            'Edit (Controles de MOGRT) — clique para focar ou Alt+Clique para dividir à direita',
          )}
          className={`tab-btn ${activeTab === 'edit' ? 'active' : openModules.has('edit') ? 'in-pane' : ''}`}
          onClick={(e) => handleModuleClick(e, 'edit')}
        >
          <Sliders size={13} />
          <span className="tab-label">Edit</span>
          {editableCount > 0 && <span className="tab-badge">{editableCount}</span>}
        </button>
        <button
          type="button"
          title={tx(
            'Effects (Plug-ins & Presets) — click to focus or Alt+Click to split right',
            'Effects (Plug-ins e Presets) — clique para focar ou Alt+Clique para dividir à direita',
          )}
          className={`tab-btn ${activeTab === 'effects' ? 'active' : openModules.has('effects') ? 'in-pane' : ''}`}
          onClick={(e) => handleModuleClick(e, 'effects')}
        >
          <Wand2 size={13} />
          <span className="tab-label">Effects</span>
        </button>
        <button
          type="button"
          title={tx(
            'Effect Controls (Clip parameters, keyframes & sliders) — click to focus or Alt+Click to split right',
            'Effect Controls (Parâmetros, keyframes e sliders do clipe) — clique para focar ou Alt+Clique para dividir à direita',
          )}
          className={`tab-btn ${activeTab === 'controls' ? 'active' : openModules.has('controls') ? 'in-pane' : ''}`}
          onClick={(e) => handleModuleClick(e, 'controls')}
        >
          <SlidersHorizontal size={13} />
          <span className="tab-label">Effect Controls</span>
          {effectsCompCount > 0 && <span className="tab-badge">{effectsCompCount}</span>}
        </button>
        <button
          type="button"
          title={tx(
            'Curves (Keyframe easing) — click to focus or Alt+Click to split right',
            'Curves (Easing de keyframes) — clique para focar ou Alt+Clique para dividir à direita',
          )}
          className={`tab-btn ${activeTab === 'curves' ? 'active' : openModules.has('curves') ? 'in-pane' : ''}`}
          onClick={(e) => handleModuleClick(e, 'curves')}
        >
          <Activity size={13} />
          <span className="tab-label">Curves</span>
          {animatedCount > 0 && <span className="tab-badge">{animatedCount}</span>}
        </button>
        <button
          type="button"
          title={tx(
            'Etiquette (24-bit WAV Leveler) — click to focus or Alt+Click to split right',
            'Etiquette (Nivelador WAV 24-bit) — clique para focar ou Alt+Clique para dividir à direita',
          )}
          className={`tab-btn ${activeTab === 'etiquette' ? 'active' : openModules.has('etiquette') ? 'in-pane' : ''}`}
          onClick={(e) => handleModuleClick(e, 'etiquette')}
        >
          <AudioLines size={13} />
          <span className="tab-label">Etiquette</span>
        </button>
        <button
          type="button"
          title={tx(
            'Folio (Notes & Timecode Chips) — click to focus or Alt+Click to split right',
            'Folio (Notas & Chips de Timecode) — clique para focar ou Alt+Clique para dividir à direita',
          )}
          className={`tab-btn ${activeTab === 'folio' ? 'active' : openModules.has('folio') ? 'in-pane' : ''}`}
          onClick={(e) => handleModuleClick(e, 'folio')}
        >
          <NotebookPen size={13} />
          <span className="tab-label">Folio</span>
        </button>
        <button
          type="button"
          title={tx(
            'Valet (Quick Actions, Macros & Trays) — click to focus or Alt+Click to split right',
            'Valet (Ações rápidas, Macros & Trays) — clique para focar ou Alt+Clique para dividir à direita',
          )}
          className={`tab-btn ${activeTab === 'valet' ? 'active' : openModules.has('valet') ? 'in-pane' : ''}`}
          onClick={(e) => handleModuleClick(e, 'valet')}
        >
          <Wrench size={13} />
          <span className="tab-label">Valet</span>
        </button>
      </div>

      <div className="topbar-tools">
        <div className="ws-layout-menu-wrap" ref={layoutsRef}>
          <button
            type="button"
            className={`icon-btn ws-layouts-btn ${layoutsOpen || paneCount > 1 ? 'active' : ''}`}
            title={tx(
              'Workspace Layouts & Split Presets',
              'Layouts de Workspace & Presets de Splits',
            )}
            aria-label={tx('Open workspace layout presets', 'Abrir presets de layout do workspace')}
            onClick={() => setLayoutsOpen((v) => !v)}
          >
            <Columns2 size={12} />
            <span className="ws-layouts-btn-label">{paneCount > 1 ? `${paneCount}×` : 'Layouts'}</span>
            <ChevronDown size={10} />
          </button>

          {layoutsOpen && (
            <div className="ws-layout-popover" role="menu">
              <div className="ws-layout-pop-head">{tx('Built-in Layouts', 'Layouts Prontos')}</div>
              <button
                type="button"
                className="ws-layout-item"
                onClick={() => {
                  applyBuiltinWorkspacePreset('controls-curves');
                  setLayoutsOpen(false);
                }}
              >
                <span>Effect Controls + Curves</span>
                <span className="ws-layout-hint">EC + Curves</span>
              </button>
              <button
                type="button"
                className="ws-layout-item"
                onClick={() => {
                  applyBuiltinWorkspacePreset('effects-controls');
                  setLayoutsOpen(false);
                }}
              >
                <span>Effects + Effect Controls</span>
                <span className="ws-layout-hint">FX + EC</span>
              </button>
              <button
                type="button"
                className="ws-layout-item"
                onClick={() => {
                  applyBuiltinWorkspacePreset('effects-curves');
                  setLayoutsOpen(false);
                }}
              >
                <span>Effects + Curves</span>
                <span className="ws-layout-hint">{tx('Side by side', 'Lado a lado')}</span>
              </button>
              <button
                type="button"
                className="ws-layout-item"
                onClick={() => {
                  applyBuiltinWorkspacePreset('studio');
                  setLayoutsOpen(false);
                }}
              >
                <span>
                  {tx('Studio (Browse | Effects / Curves)', 'Estúdio (Browse | Effects / Curves)')}
                </span>
                <span className="ws-layout-hint">{tx('3 panes', '3 painéis')}</span>
              </button>
              <button
                type="button"
                className="ws-layout-item"
                onClick={() => {
                  applyBuiltinWorkspacePreset('edit-curves');
                  setLayoutsOpen(false);
                }}
              >
                <span>Edit + Curves</span>
                <span className="ws-layout-hint">MOGRT</span>
              </button>
              <button
                type="button"
                className="ws-layout-item"
                onClick={() => {
                  applyBuiltinWorkspacePreset('etiquette-folio');
                  setLayoutsOpen(false);
                }}
              >
                <span>Etiquette + Folio</span>
                <span className="ws-layout-hint">{tx('Audio + Notes', 'Áudio + Notas')}</span>
              </button>
              <button
                type="button"
                className="ws-layout-item"
                onClick={() => {
                  applyBuiltinWorkspacePreset('single');
                  setLayoutsOpen(false);
                }}
              >
                <span>{tx('Single Pane (Browse)', 'Painel Único (Browse)')}</span>
                <span className="ws-layout-hint">{tx('1 pane', '1 painel')}</span>
              </button>

              {workspacePresets.length > 0 && (
                <>
                  <div className="ws-layout-pop-head" style={{ marginTop: 4 }}>
                    {tx('Saved Layouts', 'Seus Layouts Salvos')}
                  </div>
                  {workspacePresets.map((preset) => (
                    <div key={preset.id} className="ws-layout-custom-row">
                      <button
                        type="button"
                        className="ws-layout-item"
                        onClick={() => {
                          applyCustomWorkspacePreset(preset.id);
                          setLayoutsOpen(false);
                        }}
                      >
                        <span>{preset.name}</span>
                      </button>
                      <button
                        type="button"
                        className="ws-layout-del-btn"
                        title={tx(`Delete layout ${preset.name}`, `Apagar layout ${preset.name}`)}
                        aria-label={tx(`Delete layout ${preset.name}`, `Apagar layout ${preset.name}`)}
                        onClick={() => deleteCustomWorkspacePreset(preset.id)}
                      >
                        <X size={10} />
                      </button>
                    </div>
                  ))}
                </>
              )}

              <form className="ws-layout-save-form" onSubmit={handleSaveLayout}>
                <input
                  type="text"
                  className="prop-input ws-layout-save-input"
                  value={newLayoutName}
                  placeholder={tx('Save current layout...', 'Salvar layout atual...')}
                  onChange={(e) => setNewLayoutName(e.target.value)}
                />
                <button
                  type="submit"
                  className="btn-primary ws-layout-save-btn"
                  disabled={!newLayoutName.trim()}
                >
                  {tx('Save', 'Salvar')}
                </button>
              </form>
            </div>
          )}
        </div>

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

        <button
          type="button"
          className={`icon-btn ${favoritesOnly ? 'active' : ''}`}
          title={tx('Show favorites only', 'Mostrar apenas favoritos')}
          aria-label={tx('Show favorites only', 'Mostrar apenas favoritos')}
          onClick={() => setFavoritesOnly(!favoritesOnly)}
        >
          <Star size={13} fill={favoritesOnly ? 'currentColor' : 'none'} />
        </button>

        <button
          type="button"
          className="icon-btn"
          title={tx('Add folder', 'Adicionar pasta')}
          aria-label={tx('Add folder', 'Adicionar pasta')}
          onClick={() => addFolder()}
        >
          <FolderPlus size={13} />
        </button>

        <button
          type="button"
          className="icon-btn"
          title={tx('Reindex libraries', 'Reindexar bibliotecas')}
          aria-label={tx('Reindex libraries', 'Reindexar bibliotecas')}
          onClick={() => refreshLibraries()}
          disabled={scanning}
        >
          <RefreshCw size={13} />
        </button>

        <button
          type="button"
          className="icon-btn"
          title={tx('Settings', 'Configurações')}
          aria-label={tx('Settings', 'Configurações')}
          onClick={() => setSettingsOpen(true)}
        >
          <Settings size={13} />
        </button>
      </div>
    </header>
  );
};
