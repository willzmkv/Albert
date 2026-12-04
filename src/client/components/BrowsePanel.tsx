import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { MediaKind } from '../../shared/types';
import { filterWorkspaceAssets, useAlbertStore } from '../state/useAlbertStore';
import { FolderTree } from './FolderTree';
import { AssetGrid } from './AssetGrid';

export interface BrowsePanelProps {
  paneId?: string;
  isolateState?: boolean;
}

export const BrowsePanel: React.FC<BrowsePanelProps> = ({ isolateState = false }) => {
  const items = useAlbertStore((s) => s.items);
  const favorites = useAlbertStore((s) => s.favorites);
  const globalFolder = useAlbertStore((s) => s.selectedFolderPath);
  const globalQuery = useAlbertStore((s) => s.searchQuery);
  const globalKind = useAlbertStore((s) => s.kindFilter);
  const globalFavOnly = useAlbertStore((s) => s.favoritesOnly);

  const [localFolderPath, setLocalFolderPath] = useState<string | null>(() => globalFolder);
  const [localQuery, setLocalQuery] = useState<string>(() => (isolateState ? '' : globalQuery));
  const [localKind, setLocalKind] = useState<MediaKind | 'all'>(() => globalKind);
  const [localFavOnly, setLocalFavOnly] = useState<boolean>(() => globalFavOnly);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [widthClass, setWidthClass] = useState<'wide' | 'narrow' | 'compact'>('wide');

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
  ]
    .filter(Boolean)
    .join(' ');

  if (!isolateState) {
    return (
      <div ref={containerRef} className={panelClassName}>
        <FolderTree />
        <AssetGrid />
      </div>
    );
  }

  return (
    <div ref={containerRef} className={panelClassName}>
      <FolderTree
        selectedFolderPathOverride={localFolderPath}
        onSelectFolderOverride={setLocalFolderPath}
      />
      <AssetGrid
        filteredItemsOverride={isolatedItems ?? []}
        kindFilterOverride={localKind}
        onChangeKindFilterOverride={setLocalKind}
        inlineSearchQuery={localQuery}
        onChangeInlineSearch={setLocalQuery}
        inlineFavoritesOnly={localFavOnly}
        onToggleInlineFavorites={() => setLocalFavOnly((v) => !v)}
      />
    </div>
  );
};
