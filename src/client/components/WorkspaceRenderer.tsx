import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAlbertStore } from '../state/useAlbertStore';
import {
  activateTab,
  closeTab,
  findGroup,
  getGroupOrder,
  moveTab,
  resizeSplitRatio,
  resolveDropZoneFromPoint,
  swapGroups,
  toggleMaximizeGroup,
  type WorkspaceDropZone,
  type WorkspaceNode,
} from '../workspace/workspaceTree';
import { WorkspaceGroupPane } from './WorkspaceGroupPane';
import { useI18n } from '../useI18n';

interface TabDragSession {
  kind: 'tab' | 'swap';
  sourceGroupId: string;
  tabId: string;
  title: string;
  clientX: number;
  clientY: number;
  hoverGroupId: string | null;
  hoverZone: WorkspaceDropZone | null;
  hoverTabIndex?: number;
}

const blockHtml5DragProps = {
  draggable: false as const,
  onDragStart: (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  },
};

function capturePointerSafe(el: Element | null, pointerId: number): void {
  if (!el) return;
  try {
    (el as HTMLElement).setPointerCapture?.(pointerId);
  } catch {
    // Ignore non-capturable pointers
  }
}

function releasePointerSafe(el: Element | null, pointerId: number): void {
  if (!el) return;
  try {
    const htmlEl = el as HTMLElement;
    if (htmlEl.hasPointerCapture?.(pointerId)) {
      htmlEl.releasePointerCapture?.(pointerId);
    }
  } catch {
    // Ignore
  }
}

export const WorkspaceRenderer: React.FC = () => {
  const { tx } = useI18n();
  const workspace = useAlbertStore((s) => s.workspace);
  const setWorkspace = useAlbertStore((s) => s.setWorkspace);

  const [dragSession, setDragSession] = useState<TabDragSession | null>(null);
  const [draggingSplitId, setDraggingSplitId] = useState<string | null>(null);

  const groupElementsRef = useRef<Map<string, HTMLElement>>(new Map());
  const cleanupDragRef = useRef<(() => void) | null>(null);

  useEffect(() => () => cleanupDragRef.current?.(), []);

  const registerGroupElement = useCallback((groupId: string, el: HTMLElement | null) => {
    if (el) {
      groupElementsRef.current.set(groupId, el);
    } else {
      groupElementsRef.current.delete(groupId);
    }
  }, []);

  const groupOrder = useMemo(() => getGroupOrder(workspace.root), [workspace.root]);
  const hasMultipleGroups = groupOrder.length > 1;
  const totalTabsCount = useMemo(() => Object.keys(workspace.tabsById).length, [workspace.tabsById]);

  const handleActivateTab = useCallback(
    (groupId: string, tabId: string) => {
      setWorkspace((prev) => activateTab(prev, groupId, tabId));
    },
    [setWorkspace],
  );

  const handleCloseTab = useCallback(
    (groupId: string, tabId: string) => {
      setWorkspace((prev) => closeTab(prev, groupId, tabId));
    },
    [setWorkspace],
  );

  const handleToggleZoom = useCallback(
    (groupId: string) => {
      setWorkspace((prev) => toggleMaximizeGroup(prev, groupId));
    },
    [setWorkspace],
  );

  const startWorkspaceDrag = useCallback(
    (opts: {
      e: React.PointerEvent<HTMLDivElement>;
      kind: 'tab' | 'swap';
      sourceGroupId: string;
      tabId: string;
      tabTitle: string;
    }) => {
      const { e, kind, sourceGroupId, tabId, tabTitle } = opts;
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('.ws-tab-close') || target?.closest('.ws-pane-btn')) return;

      e.preventDefault();
      cleanupDragRef.current?.();

      const pointerTarget = e.currentTarget;
      const pointerId = e.pointerId;
      capturePointerSafe(pointerTarget, pointerId);

      const startX = e.clientX;
      const startY = e.clientY;
      let didDrag = false;
      let latestSession: TabDragSession | null = null;

      const evaluateHoverTarget = (clientX: number, clientY: number): {
        hoverGroupId: string | null;
        hoverZone: WorkspaceDropZone | null;
        hoverTabIndex?: number;
      } => {
        const currentWs = useAlbertStore.getState().workspace;
        const srcGroup = findGroup(currentWs.root, sourceGroupId);
        for (const [gId, el] of groupElementsRef.current.entries()) {
          const rect = el.getBoundingClientRect();
          if (
            rect.width <= 0 ||
            rect.height <= 0 ||
            clientX < rect.left ||
            clientX > rect.right ||
            clientY < rect.top ||
            clientY > rect.bottom
          ) {
            continue;
          }

          if (kind === 'tab') {
            if (gId === sourceGroupId && srcGroup && srcGroup.tabIds.length < 2) {
              return { hoverGroupId: null, hoverZone: null };
            }
            const tabBarEl = el.querySelector('.ws-pane-tabs') as HTMLElement | null;
            if (tabBarEl) {
              const barRect = tabBarEl.getBoundingClientRect();
              if (clientY >= barRect.top && clientY <= barRect.bottom + 4) {
                const tabs = Array.from(tabBarEl.querySelectorAll('.ws-tab')) as HTMLElement[];
                let insertIdx = tabs.length;
                for (let i = 0; i < tabs.length; i++) {
                  const tRect = tabs[i].getBoundingClientRect();
                  if (clientX < tRect.left + tRect.width / 2) {
                    insertIdx = i;
                    break;
                  }
                }
                if (gId === sourceGroupId && srcGroup) {
                  const fromIdx = srcGroup.tabIds.indexOf(tabId);
                  const adjustedIdx =
                    fromIdx >= 0 && insertIdx > fromIdx ? insertIdx - 1 : insertIdx;
                  if (adjustedIdx === fromIdx) {
                    return { hoverGroupId: null, hoverZone: null };
                  }
                  return { hoverGroupId: gId, hoverZone: 'center', hoverTabIndex: adjustedIdx };
                }
                return { hoverGroupId: gId, hoverZone: 'center', hoverTabIndex: insertIdx };
              }
            }
          } else if (gId === sourceGroupId) {
            return { hoverGroupId: null, hoverZone: null };
          }

          const bodyEl = (el.querySelector('.ws-pane-body') as HTMLElement | null) ?? el;
          const bodyRect = bodyEl.getBoundingClientRect();
          const rx = bodyRect.width > 0 ? (clientX - bodyRect.left) / bodyRect.width : 0.5;
          const ry = bodyRect.height > 0 ? (clientY - bodyRect.top) / bodyRect.height : 0.5;
          const zone = resolveDropZoneFromPoint(rx, ry, true);
          return { hoverGroupId: gId, hoverZone: zone };
        }
        return { hoverGroupId: null, hoverZone: null };
      };

      let finished = false;
      const cleanup = () => {
        if (finished) return;
        finished = true;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', cleanup);
        releasePointerSafe(pointerTarget, pointerId);
        setDragSession(null);
        if (cleanupDragRef.current === cleanup) cleanupDragRef.current = null;
      };

      const onMove = (ev: PointerEvent) => {
        if (!didDrag && Math.hypot(ev.clientX - startX, ev.clientY - startY) > 6) {
          didDrag = true;
        }
        if (!didDrag) return;
        const hit = evaluateHoverTarget(ev.clientX, ev.clientY);
        latestSession = {
          kind,
          sourceGroupId,
          tabId,
          title: tabTitle,
          clientX: ev.clientX,
          clientY: ev.clientY,
          ...hit,
        };
        setDragSession(latestSession);
      };

      const onUp = (ev: PointerEvent) => {
        const hit = didDrag ? evaluateHoverTarget(ev.clientX, ev.clientY) : null;
        cleanup();
        if (didDrag && hit?.hoverGroupId && hit.hoverZone) {
          if (kind === 'swap' && hit.hoverZone === 'center') {
            setWorkspace((prev) => swapGroups(prev, sourceGroupId, hit.hoverGroupId!));
          } else {
            setWorkspace((prev) =>
              moveTab(prev, {
                sourceGroupId,
                tabId,
                targetGroupId: hit.hoverGroupId!,
                zone: hit.hoverZone!,
                targetTabIndex: hit.hoverTabIndex,
              }),
            );
          }
        }
      };

      cleanupDragRef.current = cleanup;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', cleanup);
    },
    [setWorkspace],
  );

  const handleTabDragStart = useCallback(
    (
      e: React.PointerEvent<HTMLDivElement>,
      sourceGroupId: string,
      tabId: string,
      tabTitle: string,
    ) => {
      startWorkspaceDrag({ e, kind: 'tab', sourceGroupId, tabId, tabTitle });
    },
    [startWorkspaceDrag],
  );

  const handlePaneSwapDragStart = useCallback(
    (
      e: React.PointerEvent<HTMLDivElement>,
      sourceGroupId: string,
      activeTitle: string,
    ) => {
      const ws = useAlbertStore.getState().workspace;
      const g = findGroup(ws.root, sourceGroupId);
      if (!g) return;
      startWorkspaceDrag({
        e,
        kind: 'swap',
        sourceGroupId,
        tabId: g.activeTabId,
        tabTitle: activeTitle,
      });
    },
    [startWorkspaceDrag],
  );

  const startSplitResize = (
    e: React.PointerEvent<HTMLDivElement>,
    splitId: string,
    direction: 'horizontal' | 'vertical',
  ) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    cleanupDragRef.current?.();

    const splitContainer = e.currentTarget.parentElement;
    if (!splitContainer) return;
    const pointerTarget = e.currentTarget;
    const pointerId = e.pointerId;
    capturePointerSafe(pointerTarget, pointerId);
    setDraggingSplitId(splitId);

    const updateRatio = (clientX: number, clientY: number) => {
      const rect = splitContainer.getBoundingClientRect();
      if (direction === 'horizontal') {
        if (rect.width <= 0) return;
        setWorkspace((prev) => resizeSplitRatio(prev, splitId, (clientX - rect.left) / rect.width));
      } else {
        if (rect.height <= 0) return;
        setWorkspace((prev) => resizeSplitRatio(prev, splitId, (clientY - rect.top) / rect.height));
      }
    };

    let finished = false;
    const cleanup = () => {
      if (finished) return;
      finished = true;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', cleanup);
      releasePointerSafe(pointerTarget, pointerId);
      setDraggingSplitId(null);
      if (cleanupDragRef.current === cleanup) cleanupDragRef.current = null;
    };

    const onMove = (ev: PointerEvent) => updateRatio(ev.clientX, ev.clientY);
    const onUp = (ev: PointerEvent) => {
      updateRatio(ev.clientX, ev.clientY);
      cleanup();
    };

    cleanupDragRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', cleanup);
  };

  const valetFitHeight = useAlbertStore((s) => s.config.valetFitHeight !== false);
  // a pane that is only the Valet takes the height of its buttons, so no empty space is left under them
  const isValetOnlyGroup = (node: WorkspaceNode): boolean =>
    node.kind === 'group' && node.tabIds.length === 1 && workspace.tabsById[node.tabIds[0]]?.module === 'valet';

  const renderNode = (node: WorkspaceNode, fitHeight = false): React.ReactNode => {
    if (node.kind === 'group') {
      return (
        <WorkspaceGroupPane
          key={node.id}
          group={node}
          fitHeight={fitHeight}
          workspace={workspace}
          isFocused={workspace.focusedGroupId === node.id}
          isMaximized={workspace.maximizedGroupId === node.id}
          isVisible
          totalTabsCount={totalTabsCount}
          hasMultipleGroups={hasMultipleGroups}
          hoverDropZone={dragSession?.hoverGroupId === node.id ? dragSession.hoverZone : null}
          hoverDragKind={dragSession?.hoverGroupId === node.id ? dragSession.kind : null}
          isSwapSource={dragSession?.kind === 'swap' && dragSession.sourceGroupId === node.id}
          registerGroupElement={registerGroupElement}
          onActivateTab={handleActivateTab}
          onCloseTab={handleCloseTab}
          onToggleZoom={handleToggleZoom}
          onTabDragStart={handleTabDragStart}
          onPaneSwapDragStart={handlePaneSwapDragStart}
        />
      );
    }

    const firstPct = `${Number((node.ratio * 100).toFixed(2))}%`;
    const secondPct = `${Number(((1 - node.ratio) * 100).toFixed(2))}%`;
    const stacked = node.direction === 'vertical';
    const fitSecond = valetFitHeight && stacked && isValetOnlyGroup(node.second);
    const fitFirst = valetFitHeight && stacked && !fitSecond && isValetOnlyGroup(node.first);
    const sizeOf = (fit: boolean, otherFit: boolean, pct: string): React.CSSProperties =>
      fit ? { flex: '0 0 auto' } : otherFit ? { flexBasis: 0, flexGrow: 1 } : { flexBasis: pct };

    return (
      <div
        key={node.id}
        className={`ws-split ws-split-${node.direction === 'horizontal' ? 'h' : 'v'}`}
        data-split-id={node.id}
      >
        <div className="ws-split-child" style={sizeOf(fitFirst, fitSecond, firstPct)}>
          {renderNode(node.first, fitFirst)}
        </div>

        <div
          className={`ws-splitter ws-splitter-${node.direction === 'horizontal' ? 'h' : 'v'}`}
          data-dragging={draggingSplitId === node.id ? 'true' : undefined}
          data-fit={fitFirst || fitSecond ? 'true' : undefined}
          title={tx(
            'Drag to resize panes (double-click for 50/50)',
            'Arraste para redimensionar os painéis (duplo clique para 50/50)',
          )}
          onPointerDown={(e) => startSplitResize(e, node.id, node.direction)}
          onDoubleClick={() => setWorkspace((prev) => resizeSplitRatio(prev, node.id, 0.5))}
          {...blockHtml5DragProps}
        />

        <div className="ws-split-child" style={sizeOf(fitSecond, fitFirst, secondPct)}>
          {renderNode(node.second, fitSecond)}
        </div>
      </div>
    );
  };

  const maximizedGroup = workspace.maximizedGroupId
    ? findGroup(workspace.root, workspace.maximizedGroupId)
    : null;

  return (
    <div className="ws-root">
      {maximizedGroup ? (
        <WorkspaceGroupPane
          key={maximizedGroup.id}
          group={maximizedGroup}
          workspace={workspace}
          isFocused
          isMaximized
          isVisible
          totalTabsCount={totalTabsCount}
          hasMultipleGroups={hasMultipleGroups}
          hoverDropZone={dragSession?.hoverGroupId === maximizedGroup.id ? dragSession.hoverZone : null}
          hoverDragKind={dragSession?.hoverGroupId === maximizedGroup.id ? dragSession.kind : null}
          isSwapSource={false}
          registerGroupElement={registerGroupElement}
          onActivateTab={handleActivateTab}
          onCloseTab={handleCloseTab}
          onToggleZoom={handleToggleZoom}
          onTabDragStart={handleTabDragStart}
          onPaneSwapDragStart={handlePaneSwapDragStart}
        />
      ) : (
        renderNode(workspace.root)
      )}

      {dragSession && (
        <div
          className="ws-drag-ghost"
          aria-hidden="true"
          style={{
            left: `${dragSession.clientX + 10}px`,
            top: `${dragSession.clientY + 10}px`,
          }}
        >
          {dragSession.title}
        </div>
      )}
    </div>
  );
};
