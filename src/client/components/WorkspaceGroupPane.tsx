import React, { useEffect, useRef, useState } from 'react';
import { Menu as MenuIcon } from 'lucide-react';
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
import { PlatesPanel } from './PlatesPanel';
import { TraysPanel } from './TraysPanel';
import { ValetPanel } from './ValetPanel';
import { MenuButton, type MenuEntry } from './PremiereMenu';
import { useI18n } from '../useI18n';
import { disabledModulesFor } from '../../shared/features';

const blockHtml5DragProps = {
  draggable: false as const,
  onDragStart: (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  },
};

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
  { id: 'plates', label: 'Plates' },
  { id: 'trays', label: 'Trays' },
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
  const experimentalPanels = useAlbertStore((s) => s.config.experimentalPanels);
  const disabledModules = disabledModulesFor({ experimentalPanels });
  const [paneWidthTier, setPaneWidthTier] = useState<'wide' | 'narrow' | 'compact' | 'tiny'>('wide');
  const groupRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    registerGroupElement(group.id, groupRef.current);
    return () => registerGroupElement(group.id, null);
  }, [group.id, registerGroupElement]);

  useEffect(() => {
    const el = groupRef.current;
    if (!el) return;
    const syncTier = () => {
      const w = el.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 640);
      const next: 'wide' | 'narrow' | 'compact' | 'tiny' =
        w < 220 ? 'tiny' : w < 310 ? 'compact' : w < 440 ? 'narrow' : 'wide';
      setPaneWidthTier((prev) => (prev === next ? prev : next));
    };
    syncTier();
    const obs = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncTier) : null;
    obs?.observe(el);
    return () => obs?.disconnect();
  }, []);

  const activeSpec =
    workspace.tabsById[group.activeTabId] ??
    workspace.tabsById[group.tabIds[0]];

  const resolveCompanionModule = (): WorkspaceModuleId => {
    const cur = activeSpec?.module ?? 'browse';
    const wanted: WorkspaceModuleId =
      cur === 'effects'
        ? 'controls'
        : cur === 'controls'
          ? 'curves'
          : cur === 'curves'
            ? 'controls'
            : cur === 'edit'
              ? 'curves'
              : 'effects';
    if (!disabledModules.has(wanted)) return wanted;
    return cur === 'curves' ? 'edit' : 'curves';
  };

  const handleQuickSplit = (direction: SplitDirection, mod?: WorkspaceModuleId) => {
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

  const moduleEntries = (
    prefix: string,
    onPick: (mod: WorkspaceModuleId) => void,
  ): MenuEntry[] =>
    MODULE_CHOICES.filter((m) => !disabledModules.has(m.id)).map((m) => ({
      id: `${prefix}-${m.id}`,
      label: m.label,
      onSelect: () => onPick(m.id),
    }));

  const canCloseActive = totalTabsCount > 1 && Boolean(activeSpec);
  const panelMenuEntries: MenuEntry[] = [
    {
      id: 'split-right',
      label: tx('Split Right', 'Split Direito'),
      shortcut: 'Alt+\\',
      onSelect: () => handleQuickSplit('horizontal'),
    },
    {
      id: 'split-down',
      label: tx('Split Down', 'Split Abaixo'),
      shortcut: 'Alt+-',
      onSelect: () => handleQuickSplit('vertical'),
    },
    ...(hasMultipleGroups
      ? [
          {
            id: 'rotate-split',
            label: tx('Rotate Split', 'Rotacionar Split'),
            shortcut: 'Alt+O',
            onSelect: handleRotateParent,
          },
        ]
      : []),
    ...(group.tabIds.length >= 2
      ? [
          {
            id: 'unstack-tab',
            label: tx('Unstack Tab', 'Desacoplar Aba'),
            onSelect: handleUnstackActive,
          },
        ]
      : []),
    {
      id: 'toggle-zoom',
      label: isMaximized ? tx('Restore Panel', 'Restaurar Painel') : tx('Maximize Panel', 'Maximizar Painel'),
      shortcut: 'Alt+Z',
      onSelect: () => onToggleZoom(group.id),
    },
    { type: 'separator' },
    {
      id: 'open-tab',
      label: tx('Open as Tab', 'Abrir como Aba'),
      children: moduleEntries('tab', handleAddTab),
    },
    {
      id: 'split-right-with',
      label: tx('Split Right With', 'Split Direito Com'),
      children: moduleEntries('sr', (m) => handleQuickSplit('horizontal', m)),
    },
    {
      id: 'split-down-with',
      label: tx('Split Down With', 'Split Abaixo Com'),
      children: moduleEntries('sd', (m) => handleQuickSplit('vertical', m)),
    },
    {
      id: 'auto-tile',
      label: tx('Auto-Tile', 'Auto-Tile'),
      shortcut: 'Alt+T',
      children: moduleEntries('auto', handleAutoBspSplit),
    },
    ...(canCloseActive && activeSpec
      ? ([
          { type: 'separator' },
          {
            id: 'close-tab',
            label: tx('Close Tab', 'Fechar Aba'),
            shortcut: 'Alt+W',
            onSelect: () => onCloseTab(group.id, activeSpec.id),
          },
        ] as MenuEntry[])
      : []),
  ];

  const paneClasses = [
    'ws-group',
    isFocused ? 'is-focused' : '',
    isMaximized ? 'is-maximized' : '',
    isSwapSource ? 'is-swap-source' : '',
    paneWidthTier === 'narrow' ? 'ws-pane-narrow' : '',
    paneWidthTier === 'compact' ? 'ws-pane-narrow ws-pane-compact' : '',
    paneWidthTier === 'tiny' ? 'ws-pane-narrow ws-pane-compact ws-pane-tiny' : '',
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
                <span className="ws-tab-title">{title}</span>
                {active && (
                  <MenuButton
                    className="ws-tab-menu"
                    label={tx('Panel menu', 'Menu do painel')}
                    entries={panelMenuEntries}
                  >
                    <MenuIcon size={13} />
                  </MenuButton>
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
        {activeSpec?.module === 'plates' && (
          <PlatesPanel key={activeSpec.id} isVisibleInWorkspace={isVisible} />
        )}
        {activeSpec?.module === 'trays' && (
          <TraysPanel key={activeSpec.id} isVisibleInWorkspace={isVisible} />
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
