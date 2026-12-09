import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MediaKind } from '../../shared/types';
import { filterWorkspaceAssets, useAlbertStore } from '../state/useAlbertStore';
import { FolderTree } from './FolderTree';
import { AssetGrid } from './AssetGrid';
import { isTrayBrowsePath } from '../../shared/trayBrowse';
import { useI18n } from '../useI18n';

export interface BrowsePanelProps {
  paneId?: string;
  isolateState?: boolean;
}

const SIDEBAR_WIDTH_STORAGE_KEY = 'albert.browse.sidebarWidth.v1';
const SIDEBAR_HEIGHT_STORAGE_KEY = 'albert.browse.sidebarHeight.v1';
const DEFAULT_SIDEBAR_WIDTH = 220;
const DEFAULT_SIDEBAR_HEIGHT = 176;
const MIN_SIDEBAR_WIDTH = 140;
const MIN_SIDEBAR_HEIGHT = 88;

function readPersistedPx(key: string, fallback: number, min: number, max: number): number {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return fallback;
    const raw = Number(window.localStorage.getItem(key));
    if (Number.isFinite(raw) && raw >= min && raw <= max) return Math.round(raw);
  } catch {
    // ignore storage access issues
  }
  return fallback;
}

function writePersistedPx(key: string, value: number): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(key, String(Math.round(value)));
  } catch {
    // ignore storage access issues
  }
}

export const BrowsePanel: React.FC<BrowsePanelProps> = ({ isolateState = false }) => {
  const { tx } = useI18n();
  const items = useAlbertStore((s) => s.items);
  const favorites = useAlbertStore((s) => s.favorites);
  const globalFolder = useAlbertStore((s) => s.selectedFolderPath);
  const globalQuery = useAlbertStore((s) => s.searchQuery);
  const globalKind = useAlbertStore((s) => s.kindFilter);
  const globalFavOnly = useAlbertStore((s) => s.favoritesOnly);
  const storeSidebarWidth = useAlbertStore((s) => s.browseSidebarWidth);
  const storeSidebarHeight = useAlbertStore((s) => s.browseSidebarHeight);
  const setBrowseSidebarSize = useAlbertStore((s) => s.setBrowseSidebarSize);

  const [localFolderPath, setLocalFolderPath] = useState<string | null>(() => globalFolder);
  const [localQuery, setLocalQuery] = useState<string>(() => (isolateState ? '' : globalQuery));
  const [localKind, setLocalKind] = useState<MediaKind | 'all'>(() => globalKind);
  const [localFavOnly, setLocalFavOnly] = useState<boolean>(() => globalFavOnly);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const cleanupDragRef = useRef<(() => void) | null>(null);

  const [widthClass, setWidthClass] = useState<'wide' | 'narrow' | 'compact'>('wide');
  const [sidebarWidthPx, setSidebarWidthPx] = useState<number>(() =>
    storeSidebarWidth ??
    readPersistedPx(SIDEBAR_WIDTH_STORAGE_KEY, DEFAULT_SIDEBAR_WIDTH, MIN_SIDEBAR_WIDTH, 520),
  );
  const [sidebarHeightPx, setSidebarHeightPx] = useState<number>(() =>
    storeSidebarHeight ??
    readPersistedPx(SIDEBAR_HEIGHT_STORAGE_KEY, DEFAULT_SIDEBAR_HEIGHT, MIN_SIDEBAR_HEIGHT, 520),
  );
  const [resizing, setResizing] = useState(false);

  useEffect(() => {
    if (resizing) return;
    if (typeof storeSidebarWidth === 'number') {
      setSidebarWidthPx(storeSidebarWidth);
      writePersistedPx(SIDEBAR_WIDTH_STORAGE_KEY, storeSidebarWidth);
    }
  }, [storeSidebarWidth, resizing]);

  useEffect(() => {
    if (resizing) return;
    if (typeof storeSidebarHeight === 'number') {
      setSidebarHeightPx(storeSidebarHeight);
      writePersistedPx(SIDEBAR_HEIGHT_STORAGE_KEY, storeSidebarHeight);
    }
  }, [storeSidebarHeight, resizing]);

  const isStacked = widthClass !== 'wide';

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const syncWidth = () => {
      const w = el.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 800);
      const next: 'wide' | 'narrow' | 'compact' =
        w < 310 ? 'compact' : w < 470 ? 'narrow' : 'wide';
      setWidthClass((prev) => (prev === next ? prev : next));
    };
    syncWidth();
    const obs = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncWidth) : null;
    obs?.observe(el);
    window.addEventListener('resize', syncWidth);
    return () => {
      obs?.disconnect();
      window.removeEventListener('resize', syncWidth);
    };
  }, []);

  useEffect(() => () => cleanupDragRef.current?.(), []);

  const handleSplitterPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      cleanupDragRef.current?.();

      const el = containerRef.current;
      const rect = el?.getBoundingClientRect();
      const startX = e.clientX;
      const startY = e.clientY;
      const startWidth = sidebarWidthPx;
      const startHeight = sidebarHeightPx;
      let latestWidth = startWidth;
      let latestHeight = startHeight;

      setResizing(true);

      const onMove = (ev: PointerEvent) => {
        if (isStacked) {
          const maxH = rect ? Math.max(180, Math.round(rect.height - 120)) : 460;
          const nextH = Math.max(
            MIN_SIDEBAR_HEIGHT,
            Math.min(maxH, Math.round(startHeight + (ev.clientY - startY))),
          );
          latestHeight = nextH;
          setSidebarHeightPx(nextH);
          writePersistedPx(SIDEBAR_HEIGHT_STORAGE_KEY, nextH);
        } else {
          const maxW = rect ? Math.max(220, Math.round(rect.width - 180)) : 480;
          const nextW = Math.max(
            MIN_SIDEBAR_WIDTH,
            Math.min(maxW, Math.round(startWidth + (ev.clientX - startX))),
          );
          latestWidth = nextW;
          setSidebarWidthPx(nextW);
          writePersistedPx(SIDEBAR_WIDTH_STORAGE_KEY, nextW);
        }
      };

      const onUp = () => {
        cleanup();
        setResizing(false);
        setBrowseSidebarSize(
          isStacked ? { height: latestHeight } : { width: latestWidth },
        );
      };

      const cleanup = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        cleanupDragRef.current = null;
      };

      cleanupDragRef.current = cleanup;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [isStacked, sidebarHeightPx, sidebarWidthPx, setBrowseSidebarSize],
  );

  const handleSplitterDoubleClick = useCallback(() => {
    if (isStacked) {
      setSidebarHeightPx(DEFAULT_SIDEBAR_HEIGHT);
      writePersistedPx(SIDEBAR_HEIGHT_STORAGE_KEY, DEFAULT_SIDEBAR_HEIGHT);
      setBrowseSidebarSize({ height: DEFAULT_SIDEBAR_HEIGHT });
    } else {
      setSidebarWidthPx(DEFAULT_SIDEBAR_WIDTH);
      writePersistedPx(SIDEBAR_WIDTH_STORAGE_KEY, DEFAULT_SIDEBAR_WIDTH);
      setBrowseSidebarSize({ width: DEFAULT_SIDEBAR_WIDTH });
    }
  }, [isStacked, setBrowseSidebarSize]);

  const isolatedItems = useMemo(() => {
    if (!isolateState) return null;
    return filterWorkspaceAssets(items, {
      query: localQuery,
      kind: localKind,
      favoritesOnly: localFavOnly,
      favorites,
      folderPath: localFolderPath,
    });
  }, [isolateState, items, localQuery, localKind, localFavOnly, favorites, localFolderPath]);

  const panelClassName = [
    'browse-panel',
    widthClass === 'narrow' ? 'browse-narrow' : '',
    widthClass === 'compact' ? 'browse-narrow browse-compact' : '',
    resizing ? 'browse-resizing' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const panelStyle = {
    '--browse-sidebar-w': `${sidebarWidthPx}px`,
    '--browse-sidebar-h': `${sidebarHeightPx}px`,
  } as React.CSSProperties;

  const splitterEl = (
    <div
      role="separator"
      aria-orientation={isStacked ? 'horizontal' : 'vertical'}
      aria-label={tx(
        'Resize Browse folders panel',
        'Redimensionar painel de pastas do Browse',
      )}
      title={
        isStacked
          ? tx(
              'Drag to adjust Folders height (double-click resets)',
              'Arraste para ajustar a altura das Pastas (duplo clique restaura)',
            )
          : tx(
              'Drag to adjust Folders width (double-click resets)',
              'Arraste para ajustar a largura das Pastas (duplo clique restaura)',
            )
      }
      className={`browse-splitter ${isStacked ? 'is-stacked' : 'is-wide'} ${resizing ? 'is-dragging' : ''}`}
      draggable={false}
      onDragStart={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onPointerDown={handleSplitterPointerDown}
      onDoubleClick={handleSplitterDoubleClick}
    />
  );

  if (!isolateState) {
    return (
      <div ref={containerRef} className={panelClassName} style={panelStyle}>
        <FolderTree />
        {splitterEl}
        <AssetGrid trayFolder={isTrayBrowsePath(globalFolder) ? globalFolder : null} />
      </div>
    );
  }

  return (
    <div ref={containerRef} className={panelClassName} style={panelStyle}>
      <FolderTree
        selectedFolderPathOverride={localFolderPath}
        onSelectFolderOverride={setLocalFolderPath}
      />
      {splitterEl}
      <AssetGrid
        filteredItemsOverride={isolatedItems ?? []}
        kindFilterOverride={localKind}
        onChangeKindFilterOverride={setLocalKind}
        inlineSearchQuery={localQuery}
        onChangeInlineSearch={setLocalQuery}
        inlineFavoritesOnly={localFavOnly}
        onToggleInlineFavorites={() => setLocalFavOnly((v) => !v)}
        trayFolder={isTrayBrowsePath(localFolderPath) ? localFolderPath : null}
      />
    </div>
  );
};
