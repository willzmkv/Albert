import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AudioLines,
  ChevronDown,
  Columns2,
  FolderPlus,
  LayoutGrid,
  NotebookPen,
  Plus,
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
import { computeTopBarLayout, TOPBAR_MODULES } from './topBarLayout';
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
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [newLayoutName, setNewLayoutName] = useState('');
  const [topbarWidth, setTopbarWidth] = useState(0);
  const headerRef = useRef<HTMLElement | null>(null);
  const layoutsRef = useRef<HTMLDivElement | null>(null);
  const overflowRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = headerRef.current;
    if (!el || typeof window === 'undefined') return;
    const measure = () => {
      const nextW = Math.round(el.getBoundingClientRect().width || el.clientWidth || window.innerWidth);
      if (nextW > 0) setTopbarWidth(nextW);
    };
    measure();
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(() => measure());
      ro.observe(el);
    }
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  useEffect(() => {
    if (!layoutsOpen && !overflowOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (layoutsOpen && layoutsRef.current && !layoutsRef.current.contains(target)) {
        setLayoutsOpen(false);
      }
      if (overflowOpen && overflowRef.current && !overflowRef.current.contains(target)) {
        setOverflowOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLayoutsOpen(false);
        setOverflowOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [layoutsOpen, overflowOpen]);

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

  const badgeCounts: Partial<Record<WorkspaceModuleId, number>> = useMemo(
    () => ({
      edit: editableCount,
      controls: effectsCompCount,
      curves: animatedCount,
    }),
    [editableCount, effectsCompCount, animatedCount],
  );

  const layout = useMemo(
    () => computeTopBarLayout(topbarWidth, activeTab, badgeCounts, paneCount),
    [topbarWidth, activeTab, badgeCounts, paneCount],
  );

  useEffect(() => {
    if (layout.overflowModules.length === 0 && layout.overflowOptions.length === 0) {
      setOverflowOpen(false);
    }
  }, [layout.overflowModules.length, layout.overflowOptions.length]);

  const moduleMetaById: Record<
    WorkspaceModuleId,
    { label: string; title: string; icon: React.ReactNode; badgeCount: number }
  > = {
    browse: {
      label: 'Browse',
      title: tx(
        'Browse (Media & MOGRTs) — click to focus or Alt+Click to split right',
        'Browse (Mídia e MOGRTs) — clique para focar ou Alt+Clique para dividir à direita',
      ),
      icon: <LayoutGrid size={13} />,
      badgeCount: 0,
    },
    edit: {
      label: 'Edit',
      title: tx(
        'Edit (MOGRT Controls) — click to focus or Alt+Click to split right',
        'Edit (Controles de MOGRT) — clique para focar ou Alt+Clique para dividir à direita',
      ),
      icon: <Sliders size={13} />,
      badgeCount: editableCount,
    },
    effects: {
      label: 'Effects',
      title: tx(
        'Effects (Plug-ins & Presets) — click to focus or Alt+Click to split right',
        'Effects (Plug-ins e Presets) — clique para focar ou Alt+Clique para dividir à direita',
      ),
      icon: <Wand2 size={13} />,
      badgeCount: 0,
    },
    controls: {
      label: 'Effect Controls',
      title: tx(
        'Effect Controls (Clip parameters, keyframes & sliders) — click to focus or Alt+Click to split right',
        'Effect Controls (Parâmetros, keyframes e sliders do clipe) — clique para focar ou Alt+Clique para dividir à direita',
      ),
      icon: <SlidersHorizontal size={13} />,
      badgeCount: effectsCompCount,
    },
    curves: {
      label: 'Curves',
      title: tx(
        'Curves (Keyframe easing) — click to focus or Alt+Click to split right',
        'Curves (Easing de keyframes) — clique para focar ou Alt+Clique para dividir à direita',
      ),
      icon: <Activity size={13} />,
      badgeCount: animatedCount,
    },
    etiquette: {
      label: 'Etiquette',
      title: tx(
        'Etiquette (24-bit WAV Leveler) — click to focus or Alt+Click to split right',
        'Etiquette (Nivelador WAV 24-bit) — clique para focar ou Alt+Clique para dividir à direita',
      ),
      icon: <AudioLines size={13} />,
      badgeCount: 0,
    },
    folio: {
      label: 'Folio',
      title: tx(
        'Folio (Notes & Timecode Chips) — click to focus or Alt+Click to split right',
        'Folio (Notas & Chips de Timecode) — clique para focar ou Alt+Clique para dividir à direita',
      ),
      icon: <NotebookPen size={13} />,
      badgeCount: 0,
    },
    valet: {
      label: 'Valet',
      title: tx(
        'Valet (Quick Actions, Macros & Trays) — click to focus or Alt+Click to split right',
        'Valet (Ações rápidas, Macros & Trays) — clique para focar ou Alt+Clique para dividir à direita',
      ),
      icon: <Wrench size={13} />,
      badgeCount: 0,
    },
  };

  const hasOverflowItems =
    layout.overflowModules.length > 0 || layout.overflowOptions.length > 0;
  const overflowHasAlert = layout.overflowModules.some(
    (id) => openModules.has(id) || moduleMetaById[id].badgeCount > 0,
  );
  const hiddenToolsLabel = layout.overflowModules
    .map((id) => TOPBAR_MODULES.find((m) => m.id === id)?.label ?? id)
    .join(', ');
  const overflowOptionSet = new Set(layout.overflowOptions);

  const headerClasses = [
    'topbar',
    !layout.showTabLabels ? 'is-icon-tabs' : '',
    !layout.showBrandText ? 'is-hide-brand' : '',
    !layout.showLayoutsText ? 'is-compact-layouts' : '',
    layout.mode === 'overflow' ? 'is-overflow-mode' : '',
    topbarWidth > 0 && topbarWidth < 340 ? 'is-ultra-narrow' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const renderLayoutsPopover = () => (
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
        <span>{tx('Studio (Browse | Effects / Curves)', 'Estúdio (Browse | Effects / Curves)')}</span>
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
  );

  return (
    <header ref={headerRef} className={headerClasses}>
      <div className="topbar-lead">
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
        {layout.visibleModules.map((modId) => {
          const meta = moduleMetaById[modId];
          return (
            <button
              key={modId}
              type="button"
              title={meta.title}
              aria-label={meta.label}
              className={`tab-btn ${activeTab === modId ? 'active' : openModules.has(modId) ? 'in-pane' : ''}`}
              onClick={(e) => handleModuleClick(e, modId)}
            >
              {meta.icon}
              <span className="tab-label">{meta.label}</span>
              {meta.badgeCount > 0 && <span className="tab-badge">{meta.badgeCount}</span>}
            </button>
          );
        })}

        {hasOverflowItems && (
          <div className="topbar-overflow-wrap" ref={overflowRef}>
            <button
              type="button"
              className={`tab-btn topbar-overflow-btn ${overflowOpen ? 'active' : ''}`}
              aria-label={tx('More tools and options', 'Mais ferramentas e opções')}
              aria-expanded={overflowOpen}
              title={
                hiddenToolsLabel
                  ? tx(
                      `More tools: ${hiddenToolsLabel}`,
                      `Mais ferramentas: ${hiddenToolsLabel}`,
                    )
                  : tx('More options', 'Mais opções')
              }
              onClick={() => {
                setLayoutsOpen(false);
                setOverflowOpen((v) => !v);
              }}
            >
              <Plus size={13} />
              {overflowHasAlert && <span className="topbar-overflow-dot" aria-hidden="true" />}
            </button>

            {overflowOpen && (
              <div className="topbar-overflow-popover" role="menu">
                {layout.overflowModules.length > 0 && (
                  <>
                    <div className="ws-layout-pop-head">{tx('More Tools', 'Mais Ferramentas')}</div>
                    {layout.overflowModules.map((modId) => {
                      const meta = moduleMetaById[modId];
                      return (
                        <button
                          key={modId}
                          type="button"
                          className={`ws-layout-item topbar-overflow-item ${activeTab === modId ? 'active' : openModules.has(modId) ? 'in-pane' : ''}`}
                          onClick={(e) => {
                            handleModuleClick(e, modId);
                            setOverflowOpen(false);
                          }}
                        >
                          <span className="topbar-overflow-item-left">
                            {meta.icon}
                            <span>{meta.label}</span>
                          </span>
                          {meta.badgeCount > 0 && <span className="tab-badge">{meta.badgeCount}</span>}
                        </button>
                      );
                    })}
                  </>
                )}

                {layout.overflowOptions.length > 0 && (
                  <>
                    <div className="ws-layout-pop-head" style={{ marginTop: layout.overflowModules.length > 0 ? 4 : 0 }}>
                      {tx('Options', 'Opções')}
                    </div>
                    {overflowOptionSet.has('layouts') && (
                      <button
                        type="button"
                        className="ws-layout-item topbar-overflow-item"
                        onClick={() => {
                          setOverflowOpen(false);
                          setLayoutsOpen(true);
                        }}
                      >
                        <span className="topbar-overflow-item-left">
                          <Columns2 size={12} />
                          <span>{tx('Workspace Layouts', 'Layouts do Workspace')}</span>
                        </span>
                        <span className="ws-layout-hint">{paneCount > 1 ? `${paneCount}×` : ''}</span>
                      </button>
                    )}
                    {overflowOptionSet.has('favorites') && (
                      <button
                        type="button"
                        className={`ws-layout-item topbar-overflow-item ${favoritesOnly ? 'active' : ''}`}
                        onClick={() => {
                          setFavoritesOnly(!favoritesOnly);
                          setOverflowOpen(false);
                        }}
                      >
                        <span className="topbar-overflow-item-left">
                          <Star size={12} fill={favoritesOnly ? 'currentColor' : 'none'} />
                          <span>{tx('Favorites only', 'Apenas favoritos')}</span>
                        </span>
                      </button>
                    )}
                    {overflowOptionSet.has('addFolder') && (
                      <button
                        type="button"
                        className="ws-layout-item topbar-overflow-item"
                        onClick={() => {
                          setOverflowOpen(false);
                          void addFolder();
                        }}
                      >
                        <span className="topbar-overflow-item-left">
                          <FolderPlus size={12} />
                          <span>{tx('Add folder', 'Adicionar pasta')}</span>
                        </span>
                      </button>
                    )}
                    {overflowOptionSet.has('refresh') && (
                      <button
                        type="button"
                        className="ws-layout-item topbar-overflow-item"
                        disabled={scanning}
                        onClick={() => {
                          setOverflowOpen(false);
                          void refreshLibraries();
                        }}
                      >
                        <span className="topbar-overflow-item-left">
                          <RefreshCw size={12} />
                          <span>{tx('Reindex libraries', 'Reindexar bibliotecas')}</span>
                        </span>
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      </div>

      <div className="topbar-tools">
        {!overflowOptionSet.has('layouts') && (
          <div className="ws-layout-menu-wrap" ref={layoutsRef}>
            <button
              type="button"
              className={`icon-btn ws-layouts-btn ${layoutsOpen || paneCount > 1 ? 'active' : ''}`}
              title={tx(
                'Workspace Layouts & Split Presets',
                'Layouts de Workspace & Presets de Splits',
              )}
              aria-label={tx('Open workspace layout presets', 'Abrir presets de layout do workspace')}
              onClick={() => {
                setOverflowOpen(false);
                setLayoutsOpen((v) => !v);
              }}
            >
              <Columns2 size={12} />
              <span className="ws-layouts-btn-label">{paneCount > 1 ? `${paneCount}×` : 'Layouts'}</span>
              <ChevronDown size={10} />
            </button>

            {layoutsOpen && renderLayoutsPopover()}
          </div>
        )}

        <button
          type="button"
          className={`icon-btn ${commandBarOpen ? 'active' : ''}`}
          title={tx(
            `Concierge — Search effects, transitions, Plates & commands (${conciergeShortcut})`,
            `Concierge — Buscar efeitos, transições, Plates e comandos (${conciergeShortcut})`,
          )}
          aria-label={tx('Open Concierge', 'Abrir Concierge')}
          onClick={() => {
            setOverflowOpen(false);
            if (commandBarOpen) setCommandBarOpen(false);
            else openConcierge('concierge');
          }}
        >
          <Sparkles size={13} />
        </button>

        {!overflowOptionSet.has('favorites') && (
          <button
            type="button"
            className={`icon-btn ${favoritesOnly ? 'active' : ''}`}
            title={tx('Show favorites only', 'Mostrar apenas favoritos')}
            aria-label={tx('Show favorites only', 'Mostrar apenas favoritos')}
            onClick={() => setFavoritesOnly(!favoritesOnly)}
          >
            <Star size={13} fill={favoritesOnly ? 'currentColor' : 'none'} />
          </button>
        )}

        {!overflowOptionSet.has('addFolder') && (
          <button
            type="button"
            className="icon-btn"
            title={tx('Add folder', 'Adicionar pasta')}
            aria-label={tx('Add folder', 'Adicionar pasta')}
            onClick={() => addFolder()}
          >
            <FolderPlus size={13} />
          </button>
        )}

        {!overflowOptionSet.has('refresh') && (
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
        )}

        <button
          type="button"
          className="icon-btn"
          title={tx('Settings', 'Configurações')}
          aria-label={tx('Settings', 'Configurações')}
          onClick={() => {
            setOverflowOpen(false);
            setSettingsOpen(true);
          }}
        >
          <Settings size={13} />
        </button>
      </div>

      {overflowOptionSet.has('layouts') && layoutsOpen && (
        <div className="ws-layout-menu-wrap topbar-floating-layouts-wrap" ref={layoutsRef}>
          {renderLayoutsPopover()}
        </div>
      )}
    </header>
  );
};
