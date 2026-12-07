import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  AudioLines,
  Columns2,
  LayoutGrid,
  Maximize2,
  Minimize2,
  NotebookPen,
  Plus,
  RotateCw,
  Rows2,
  Sliders,
  SlidersHorizontal,
  Wand2,
  Wrench,
  X,
} from 'lucide-react';
import { useAlbertStore } from '../state/useAlbertStore';
import {
  addTabToGroup,
  createWorkspaceTabForState,
  getGroupOrder,
  getPaneTitleForTab,
  moveTab,
  rotateParentSplit,
  splitAutoBsp,
  splitGroup,
  type SplitDirection,
  type WorkspaceDropZone,
  type WorkspaceGroupNode,
  type WorkspaceLayoutState,
  type WorkspaceModuleId,
} from '../workspace/workspaceTree';
import { BrowsePanel } from './BrowsePanel';
import { EditPanel } from './EditPanel';
import { EffectControlsPanel } from './EffectControlsPanel';
import { CurvesPanel } from './CurvesPanel';
import { EffectsPanel } from './EffectsPanel';
import { EtiquettePanel } from './EtiquettePanel';
import { FolioPanel } from './FolioPanel';
import { ValetPanel } from './ValetPanel';
import { useI18n } from '../useI18n';

const blockHtml5DragProps = {
  draggable: false as const,
  onDragStart: (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  },
};

function ModuleIcon({ module }: { module: WorkspaceModuleId }) {
  if (module === 'browse') return <LayoutGrid size={11} />;
  if (module === 'edit') return <Sliders size={11} />;
  if (module === 'controls') return <SlidersHorizontal size={11} />;
  if (module === 'curves') return <Activity size={11} />;
  if (module === 'etiquette') return <AudioLines size={11} />;
  if (module === 'folio') return <NotebookPen size={11} />;
  if (module === 'valet') return <Wrench size={11} />;
  return <Wand2 size={11} />;
}

export interface WorkspaceGroupPaneProps {
  group: WorkspaceGroupNode;
  workspace: WorkspaceLayoutState;
  isFocused: boolean;
  isMaximized: boolean;
  isVisible: boolean;
  totalTabsCount: number;
  hasMultipleGroups: boolean;
  hoverDropZone: WorkspaceDropZone | null;
  hoverDragKind: 'tab' | 'swap' | null;
  isSwapSource: boolean;
  registerGroupElement: (groupId: string, el: HTMLElement | null) => void;
  onActivateTab: (groupId: string, tabId: string) => void;
  onCloseTab: (groupId: string, tabId: string) => void;
  onToggleZoom: (groupId: string) => void;
  onTabDragStart: (
    e: React.PointerEvent<HTMLDivElement>,
    groupId: string,
    tabId: string,
    tabTitle: string,
  ) => void;
  onPaneSwapDragStart: (
    e: React.PointerEvent<HTMLDivElement>,
    groupId: string,
    activeTitle: string,
  ) => void;
}

const MODULE_CHOICES: ReadonlyArray<{ id: WorkspaceModuleId; label: string }> = [
  { id: 'browse', label: 'Browse' },
  { id: 'edit', label: 'Edit' },
  { id: 'effects', label: 'Effects' },
  { id: 'controls', label: 'Controls' },
  { id: 'curves', label: 'Curves' },
  { id: 'etiquette', label: 'Etiquette' },
  { id: 'folio', label: 'Folio' },
  { id: 'valet', label: 'Valet' },
];

export const WorkspaceGroupPane: React.FC<WorkspaceGroupPaneProps> = ({
  group,
  workspace,
  isFocused,
  isMaximized,
  isVisible,
  totalTabsCount,
  hasMultipleGroups,
  hoverDropZone,
  hoverDragKind,
  isSwapSource,
  registerGroupElement,
  onActivateTab,
  onCloseTab,
  onToggleZoom,
  onTabDragStart,
  onPaneSwapDragStart,
}) => {
  const { lang, tx } = useI18n();
  const setWorkspace = useAlbertStore((s) => s.setWorkspace);
  const [menuOpen, setMenuOpen] = useState(false);
  const [paneWidthTier, setPaneWidthTier] = useState<'wide' | 'narrow' | 'compact'>('wide');
  const groupRef = useRef<HTMLDivElement | null>(null);
  const menuWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    registerGroupElement(group.id, groupRef.current);
    return () => registerGroupElement(group.id, null);
  }, [group.id, registerGroupElement]);

  useEffect(() => {
    const el = groupRef.current;
    if (!el) return;
    const syncTier = () => {
      const w = el.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 640);
      const next: 'wide' | 'narrow' | 'compact' =
        w < 310 ? 'compact' : w < 440 ? 'narrow' : 'wide';
      setPaneWidthTier((prev) => (prev === next ? prev : next));
    };
    syncTier();
    const obs = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncTier) : null;
    obs?.observe(el);
    return () => obs?.disconnect();
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (ev: PointerEvent) => {
      if (menuWrapRef.current && !menuWrapRef.current.contains(ev.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const activeSpec =
    workspace.tabsById[group.activeTabId] ??
    workspace.tabsById[group.tabIds[0]];

  const resolveCompanionModule = (): WorkspaceModuleId => {
    const cur = activeSpec?.module ?? 'browse';
    if (cur === 'effects') return 'controls';
    if (cur === 'controls') return 'curves';
    if (cur === 'curves') return 'controls';
    if (cur === 'edit') return 'curves';
    return 'effects';
  };

  const handleQuickSplit = (direction: SplitDirection, mod?: WorkspaceModuleId) => {
    setMenuOpen(false);
    const targetMod = mod ?? resolveCompanionModule();
    setWorkspace((prev) =>
      splitGroup(
        prev,
        group.id,
        direction,
        createWorkspaceTabForState(prev, targetMod),
        'after',
      ),
    );
  };

  const handleAutoBspSplit = (mod: WorkspaceModuleId) => {
    setMenuOpen(false);
    const hostEl = groupRef.current?.closest('.workspace-host') as HTMLElement | null;
    const viewport = {
      width: hostEl?.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 960),
      height: hostEl?.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 640),
    };
    setWorkspace((prev) =>
      splitAutoBsp(
        { ...prev, focusedGroupId: group.id },
        createWorkspaceTabForState(prev, mod),
        viewport,
      ),
    );
  };

  const handleRotateParent = () => {
    setWorkspace((prev) => rotateParentSplit(prev, group.id));
  };

  const handleAddTab = (mod: WorkspaceModuleId) => {
    setMenuOpen(false);
    setWorkspace((prev) => addTabToGroup(prev, group.id, createWorkspaceTabForState(prev, mod)));
  };

  const handleUnstackActive = () => {
    if (group.tabIds.length < 2 || !activeSpec) return;
    setWorkspace((prev) =>
      moveTab(prev, {
        sourceGroupId: group.id,
        tabId: activeSpec.id,
        targetGroupId: group.id,
        zone: 'right',
      }),
    );
  };

  const handleOpenOrSplitModule = (targetMod: WorkspaceModuleId) => {
    const ws = useAlbertStore.getState().workspace;
    const groups = getGroupOrder(ws.root);
    const hasAnyTarget = groups.some((g) =>
      g.tabIds.some((tid) => ws.tabsById[tid]?.module === targetMod),
    );
    if (hasAnyTarget) {
      useAlbertStore.getState().focusOrOpenModuleInWorkspace(targetMod);
      return;
    }
    setWorkspace((prev) =>
      splitGroup(
        prev,
        group.id,
        'horizontal',
        createWorkspaceTabForState(prev, targetMod),
        'after',
      ),
    );
  };

  const paneClasses = [
    'ws-group',
    isFocused ? 'is-focused' : '',
    isMaximized ? 'is-maximized' : '',
    isSwapSource ? 'is-swap-source' : '',
    paneWidthTier === 'narrow' ? 'ws-pane-narrow' : '',
    paneWidthTier === 'compact' ? 'ws-pane-narrow ws-pane-compact' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <section
      ref={groupRef}
      className={paneClasses}
      data-group-id={group.id}
      onPointerDown={() => {
        if (!isFocused) {
          setWorkspace((prev) =>
            prev.focusedGroupId === group.id ? prev : { ...prev, focusedGroupId: group.id },
          );
        }
      }}
    >
      <header className="ws-pane-bar" {...blockHtml5DragProps}>
        <div className="ws-pane-tabs" role="tablist">
          {group.tabIds.map((tabId) => {
            const spec = workspace.tabsById[tabId];
            if (!spec) return null;
            const active = tabId === group.activeTabId;
            const title = getPaneTitleForTab(workspace, tabId, lang);
            const canClose = totalTabsCount > 1;
            return (
              <div
                key={tabId}
                role="tab"
                aria-selected={active}
                data-tab-id={tabId}
                className={`ws-tab ${active ? 'active' : ''}`}
                title={tx(
                  `${title} — click to activate or drag to dock into another pane`,
                  `${title} — clique para ativar ou arraste para acoplar em outro painel`,
                )}
                onPointerDown={(e) => onTabDragStart(e, group.id, tabId, title)}
                onClick={(e) => {
                  e.stopPropagation();
                  onActivateTab(group.id, tabId);
                }}
                onAuxClick={(e) => {
                  if (e.button === 1 && canClose) {
                    e.preventDefault();
                    e.stopPropagation();
                    onCloseTab(group.id, tabId);
                  }
                }}
                {...blockHtml5DragProps}
              >
                <ModuleIcon module={spec.module} />
                <span className="ws-tab-title">{title}</span>
                {canClose && (
                  <button
                    type="button"
                    className="ws-tab-close"
                    title={tx(`Close ${title} (Alt+W)`, `Fechar ${title} (Alt+W)`)}
                    aria-label={tx(`Close ${title}`, `Fechar ${title}`)}
                    onClick={(e) => {
                      e.stopPropagation();
                      onCloseTab(group.id, tabId);
                    }}
                  >
                    <X size={10} />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {hasMultipleGroups && (
          <div
            className="ws-pane-grip-spacer"
            title={tx(
              'Drag over another pane to Swap positions or split at the edge',
              'Arraste sobre outro painel para Trocar posições (Swap) ou dividir na borda',
            )}
            onPointerDown={(e) =>
              onPaneSwapDragStart(
                e,
                group.id,
                activeSpec ? getPaneTitleForTab(workspace, activeSpec.id, lang) : tx('Pane', 'Painel'),
              )
            }
            {...blockHtml5DragProps}
          />
        )}

        <div className="ws-pane-actions">
          <div className="ws-add-menu-wrap" ref={menuWrapRef}>
            <button
              type="button"
              className={`ws-pane-btn ${menuOpen ? 'active' : ''}`}
              title={tx(
                'Open tab or split pane with another module',
                'Abrir aba ou dividir painel com outro módulo',
              )}
              aria-label={tx('Split and new tab menu', 'Menu de split e nova aba')}
              onClick={(e) => {
                e.stopPropagation();
                setMenuOpen((v) => !v);
              }}
            >
              <Plus size={11} />
            </button>
            {menuOpen && (
              <div className="ws-add-popover" role="menu" onClick={(e) => e.stopPropagation()}>
                <div className="ws-add-section-label">
                  {tx('Auto-Tile (Largest Pane · Alt+T)', 'Auto-Tile (Maior Painel · Alt+T)')}
                </div>
                <div className="ws-add-row">
                  {MODULE_CHOICES.map((m) => (
                    <button
                      key={`auto-${m.id}`}
                      type="button"
                      className="ws-add-chip"
                      onClick={() => handleAutoBspSplit(m.id)}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <div className="ws-add-section-label">{tx('Split Right →', 'Split Direito →')}</div>
                <div className="ws-add-row">
                  {MODULE_CHOICES.map((m) => (
                    <button
                      key={`sr-${m.id}`}
                      type="button"
                      className="ws-add-chip"
                      onClick={() => handleQuickSplit('horizontal', m.id)}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <div className="ws-add-section-label">{tx('Split Down ↓', 'Split Abaixo ↓')}</div>
                <div className="ws-add-row">
                  {MODULE_CHOICES.map((m) => (
                    <button
                      key={`sd-${m.id}`}
                      type="button"
                      className="ws-add-chip"
                      onClick={() => handleQuickSplit('vertical', m.id)}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <div className="ws-add-section-label">
                  {tx('Stack Tab in This Frame', 'Empilhar Aba Neste Quadro')}
                </div>
                <div className="ws-add-row">
                  {MODULE_CHOICES.map((m) => (
                    <button
                      key={`tab-${m.id}`}
                      type="button"
                      className="ws-add-chip"
                      onClick={() => handleAddTab(m.id)}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            className="ws-pane-btn"
            title={tx('Split Right (Alt+\\)', 'Split Direito (Alt+\\)')}
            aria-label={tx('Split pane horizontally', 'Dividir painel horizontalmente')}
            onClick={(e) => {
              e.stopPropagation();
              handleQuickSplit('horizontal');
            }}
          >
            <Columns2 size={11} />
          </button>

          <button
            type="button"
            className="ws-pane-btn"
            title={tx('Split Down (Alt+-)', 'Split Abaixo (Alt+-)')}
            aria-label={tx('Split pane vertically', 'Dividir painel verticalmente')}
            onClick={(e) => {
              e.stopPropagation();
              handleQuickSplit('vertical');
            }}
          >
            <Rows2 size={11} />
          </button>

          {hasMultipleGroups && (
            <button
              type="button"
              className="ws-pane-btn"
              title={tx(
                'Rotate Split (Horizontal ↔ Vertical · Alt+O)',
                'Rotacionar Split (Horizontal ↔ Vertical · Alt+O)',
              )}
              aria-label={tx('Rotate split orientation', 'Rotacionar orientação do split')}
              onClick={(e) => {
                e.stopPropagation();
                handleRotateParent();
              }}
            >
              <RotateCw size={11} />
            </button>
          )}

          {group.tabIds.length >= 2 && (
            <button
              type="button"
              className="ws-pane-btn"
              title={tx(
                'Unstack active tab into a new side pane',
                'Desacoplar aba ativa para novo painel ao lado',
              )}
              aria-label={tx('Unstack active tab', 'Desacoplar aba ativa')}
              onClick={(e) => {
                e.stopPropagation();
                handleUnstackActive();
              }}
            >
              <ArrowUpRight size={11} />
            </button>
          )}

          <button
            type="button"
            className={`ws-pane-btn ${isMaximized ? 'active' : ''}`}
            title={
              isMaximized
                ? tx('Restore panes (Alt+Z)', 'Restaurar painéis (Alt+Z)')
                : tx('Maximize pane (Alt+Z)', 'Maximizar painel (Alt+Z)')
            }
            aria-label={
              isMaximized
                ? tx('Restore pane zoom', 'Restaurar zoom do painel')
                : tx('Maximize pane', 'Maximizar painel')
            }
            onClick={(e) => {
              e.stopPropagation();
              onToggleZoom(group.id);
            }}
          >
            {isMaximized ? <Minimize2 size={11} /> : <Maximize2 size={11} />}
          </button>
        </div>
      </header>

      <div className="ws-pane-body">
        {activeSpec?.module === 'browse' && (
          <BrowsePanel
            key={activeSpec.id}
            paneId={activeSpec.id}
            isolateState={Boolean(activeSpec.isolated)}
          />
        )}
        {activeSpec?.module === 'edit' && <EditPanel key={activeSpec.id} />}
        {activeSpec?.module === 'controls' && (
          <EffectControlsPanel
            key={activeSpec.id}
            isVisibleInWorkspace={isVisible}
            onOpenCurves={() => handleOpenOrSplitModule('curves')}
            onOpenEffects={() => handleOpenOrSplitModule('effects')}
          />
        )}
        {activeSpec?.module === 'curves' && (
          <CurvesPanel key={activeSpec.id} isVisibleInWorkspace={isVisible} />
        )}
        {activeSpec?.module === 'effects' && (
          <EffectsPanel
            key={activeSpec.id}
            initialSubView={activeSpec.initialEffectsSubView}
            onOpenControls={() => handleOpenOrSplitModule('controls')}
          />
        )}
        {activeSpec?.module === 'etiquette' && (
          <EtiquettePanel key={activeSpec.id} isVisibleInWorkspace={isVisible} />
        )}
        {activeSpec?.module === 'folio' && (
          <FolioPanel key={activeSpec.id} isVisibleInWorkspace={isVisible} />
        )}
        {activeSpec?.module === 'valet' && (
          <ValetPanel key={activeSpec.id} isVisibleInWorkspace={isVisible} />
        )}

        {hoverDropZone && (
          <div
            className={`ws-drop-overlay ws-drop-${hoverDropZone} ${hoverDragKind === 'swap' && hoverDropZone === 'center' ? 'ws-drop-swap' : ''}`}
            aria-hidden="true"
          >
            <div className="ws-drop-highlight">
              {hoverDropZone === 'center' && (
                <span className="ws-drop-badge">
                  {hoverDragKind === 'swap'
                    ? tx('Swap panes', 'Trocar posições (Swap)')
                    : tx('Stack tab', 'Empilhar aba')}
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
