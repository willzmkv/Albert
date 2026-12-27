import React, { useEffect, useRef, useState } from 'react';
import { Camera, Film, Image as ImageIcon, Layers, Music, Pin, Plus, Replace, Search, Star, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { AssetItem, MediaKind } from '../../shared/types';
import { filePathToUrl } from '../cepBridge';
import { trackOwnInsert } from '../hostActivity';
import { useAlbertStore } from '../state/useAlbertStore';
import { usePanelState } from '../state/usePanelState';
import { useI18n } from '../useI18n';
import { trayBrowseItems } from '../../shared/trayBrowse';
import { ContextMenu } from './PremiereMenu';
import { TrayBrowseGrid } from './TrayBrowseGrid';
import { isNativeAssetDragReady, writeAssetDrag } from '../workspace/assetDragBridge';

const PAGE_SIZE = 80;
/** Thumbnail size range (px, minimum column width) controlled by the footer zoom slider. */
const ZOOM_MIN = 96;
const ZOOM_MAX = 280;
const ZOOM_DEFAULT = 150;

const KIND_ICON: Record<MediaKind, LucideIcon> = {
  mogrt: Layers,
  video: Film,
  audio: Music,
  image: ImageIcon,
};

const KIND_FILTERS: Array<{ id: MediaKind | 'all'; labelEn: string; labelPt: string }> = [
  { id: 'all', labelEn: 'All', labelPt: 'Todos' },
  { id: 'mogrt', labelEn: 'MOGRTs', labelPt: 'MOGRTs' },
  { id: 'video', labelEn: 'Videos', labelPt: 'Vídeos' },
  { id: 'audio', labelEn: 'Audio', labelPt: 'Áudio' },
  { id: 'image', labelEn: 'Images', labelPt: 'Imagens' },
];

const AssetCard: React.FC<{ item: AssetItem; selected: boolean; onSelect: (id: string) => void }> = React.memo(
  ({ item, selected, onSelect }) => {
  const { tx } = useI18n();
  const KindIcon = KIND_ICON[item.kind] ?? Layers;
  const preview = useAlbertStore((s) => s.previews[item.id]);
  const isFav = useAlbertStore((s) => s.favorites.has(item.id));
  const toggleFavorite = useAlbertStore((s) => s.toggleFavorite);
  const requestPreview = useAlbertStore((s) => s.requestPreview);
  const captureMogrtCardPreview = useAlbertStore((s) => s.captureMogrtCardPreview);
  const isCapturingPreview = useAlbertStore((s) => Boolean(s.capturingPreviewIds[item.id]));
  const inPremiere = useAlbertStore((s) => s.inPremiere);
  const insertAsset = useAlbertStore((s) => s.insertAsset);
  const prepareBricksDrag = useAlbertStore((s) => s.prepareBricksDrag);
  const finishBricksDrop = useAlbertStore((s) => s.finishBricksDrop);
  const bricksEnabled = useAlbertStore((s) => s.config.bricksEnabled);
  const hasSelectedMogrt = useAlbertStore((s) => (s.selectionRaw?.editableClips.length ?? 0) > 0);
  const openValetSlotEditor = useAlbertStore((s) => s.openValetSlotEditor);
  const openInSourceMonitor = useAlbertStore((s) => s.openInSourceMonitor);

  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const [hovered, setHovered] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = cardRef.current;
    if (!el || preview) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          requestPreview(item).catch(() => {});
          obs.disconnect();
        }
      },
      { rootMargin: '120px' },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [item, preview, requestPreview]);

  const handleMouseEnter = () => {
    setHovered(true);
    if (!preview) requestPreview(item).catch(() => {});
    if (item.kind === 'audio' && audioRef.current) {
      audioRef.current.currentTime = 0;
      audioRef.current.play().catch(() => {});
    }
  };

  const handleMouseLeave = () => {
    setHovered(false);
    if (audioRef.current) {
      audioRef.current.pause();
    }
  };

  // Hovering renders the card again, so this is up to date before any drag can start.
  const canDrag = item.kind !== 'mogrt' || bricksEnabled || isNativeAssetDragReady();

  const bricksDragRef = useRef<{ tempBricksPath: string; droppedInsideAlbert: boolean } | null>(null);
  const endNativeDragRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const handleDocumentDrop = () => {
      if (bricksDragRef.current) bricksDragRef.current.droppedInsideAlbert = true;
    };
    document.addEventListener('drop', handleDocumentDrop, true);
    return () => {
      document.removeEventListener('drop', handleDocumentDrop, true);
      endNativeDragRef.current?.();
      // Unmounted mid-drag: still drop the temp .albertbricks file, never place anything.
      const pending = bricksDragRef.current;
      bricksDragRef.current = null;
      if (pending) finishBricksDrop(item, { tempBricksPath: pending.tempBricksPath, droppedInsideAlbert: true }).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleDragStart = (e: React.DragEvent) => {
    e.stopPropagation();
    const { includeAudioOnInsert } = useAlbertStore.getState().config;
    if (item.kind === 'mogrt' && isNativeAssetDragReady() && writeAssetDrag(e.dataTransfer, item, includeAudioOnInsert)) {
      endNativeDragRef.current = trackOwnInsert(); // Premiere places the clip by itself.
    } else if (item.kind === 'mogrt') {
      const bricksPath = prepareBricksDrag(item);
      if (!bricksPath) {
        e.preventDefault();
        return;
      }
      bricksDragRef.current = { tempBricksPath: bricksPath, droppedInsideAlbert: false };
      e.dataTransfer.setData('com.adobe.cep.dnd.file.0', bricksPath);
    } else {
      writeAssetDrag(e.dataTransfer, item, includeAudioOnInsert);
      endNativeDragRef.current = trackOwnInsert();
      e.dataTransfer.setData('com.adobe.cep.dnd.file.0', item.path);
    }
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDragEnd = () => {
    endNativeDragRef.current?.();
    endNativeDragRef.current = null;
    const drag = bricksDragRef.current;
    bricksDragRef.current = null;
    if (item.kind === 'mogrt' && (drag || (bricksEnabled && !isNativeAssetDragReady()))) {
      finishBricksDrop(item, {
        tempBricksPath: drag?.tempBricksPath ?? null,
        droppedInsideAlbert: drag?.droppedInsideAlbert ?? false,
      }).catch(() => {});
    }
  };

  const posterUrl = preview?.posterPath ? filePathToUrl(preview.posterPath) : null;
  const webpUrl = preview?.previewWebpPath ? filePathToUrl(preview.previewWebpPath) : null;
  const webmUrl = preview?.previewVideoPath ? filePathToUrl(preview.previewVideoPath) : null;

  const handleContextMenu = (e: React.MouseEvent) => {
    if (item.kind !== 'video' && item.kind !== 'audio') return;
    e.preventDefault();
    onSelect(item.id);
    setMenuAt({ x: e.clientX, y: e.clientY });
  };

  return (
    <>
    <div
      ref={cardRef}
      className={`asset-card${selected ? ' selected' : ''}`}
      draggable={canDrag}
      onClick={() => onSelect(item.id)}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onDoubleClick={() => insertAsset(item, false)}
      onContextMenu={handleContextMenu}
    >
      <div className="card-thumb">
        <span className="kind-badge">{item.kind}</span>

        {item.kind === 'audio' ? (
          <>
            <div className="waveform-box" title={tx('Hover to preview audio', 'Passe o mouse para ouvir')}>
              {(preview?.waveformPeaks ?? Array(24).fill(0.35)).slice(0, 32).map((p, idx) => (
                <div
                  key={idx}
                  className="wave-bar"
                  style={{ height: `${Math.round(p * 100)}%` }}
                />
              ))}
            </div>
            <audio ref={audioRef} src={filePathToUrl(item.path)} preload="none" />
          </>
        ) : hovered && webpUrl ? (
          <img key={`anim-${webpUrl}`} src={webpUrl} alt={item.name} />
        ) : hovered && webmUrl ? (
          <video key={`vid-${webmUrl}`} src={webmUrl} autoPlay loop muted playsInline />
        ) : posterUrl ? (
          <img key={`poster-${posterUrl}`} src={posterUrl} alt={item.name} loading="lazy" />
        ) : item.kind === 'image' ? (
          <img src={filePathToUrl(item.path)} alt={item.name} loading="lazy" />
        ) : item.kind === 'mogrt' ? (
          <div className="mogrt-empty-preview">
            <Layers size={22} color="#8b8b96" />
            <span>{tx('No preview', 'Sem preview')}</span>
            {inPremiere && (
              <button
                type="button"
                className="mogrt-capture-btn"
                disabled={isCapturingPreview}
                title={tx('Generate real preview via Premiere Pro', 'Gerar preview real via Premiere Pro')}
                onClick={(e) => {
                  e.stopPropagation();
                  void captureMogrtCardPreview(item);
                }}
              >
                <Camera size={10} />
                <span>
                  {isCapturingPreview
                    ? tx('Generating...', 'Gerando...')
                    : tx('Generate preview', 'Gerar preview')}
                </span>
              </button>
            )}
          </div>
        ) : item.kind === 'video' ? (
          <Film size={24} color="#6e6e78" />
        ) : (
          <ImageIcon size={24} color="#6e6e78" />
        )}
      </div>

      <div className="card-body">
        <div className="card-title-row">
          <KindIcon size={13} className="card-kind-icon" aria-label={item.kind} />
          <div className="card-title" title={item.name}>
            {item.capsuleName || item.name}
          </div>
          <button
            type="button"
            className={`fav-btn ${isFav ? 'is-fav' : ''}`}
            title={tx('Favorite', 'Favoritar')}
            aria-label={tx('Favorite', 'Favoritar')}
            onClick={(e) => {
              e.stopPropagation();
              toggleFavorite(item.id);
            }}
          >
            <Star size={13} fill={isFav ? 'currentColor' : 'none'} />
          </button>
        </div>
        <div className="card-actions">
          <button
            type="button"
            className="btn-primary"
            onClick={(e) => {
              e.stopPropagation();
              insertAsset(item, false);
            }}
          >
            <Plus size={11} style={{ verticalAlign: 'middle', marginRight: 3 }} />
            {tx('Insert', 'Inserir')}
          </button>
          {item.kind === 'mogrt' && hasSelectedMogrt && (
            <button
              type="button"
              className="btn-secondary"
              title={tx(
                'Replace selected MOGRT keeping text/colors',
                'Substituir MOGRT selecionado mantendo textos/cores',
              )}
              aria-label={tx('Replace selected MOGRT', 'Substituir MOGRT selecionado')}
              onClick={(e) => {
                e.stopPropagation();
                insertAsset(item, true);
              }}
            >
              <Replace size={11} />
            </button>
          )}
          {item.kind === 'mogrt' && (
            <button
              type="button"
              className="icon-btn"
              title={tx('Pin MOGRT to Valet', 'Fixar MOGRT no Valet')}
              aria-label={tx(
                `Pin ${item.capsuleName || item.name} to Valet`,
                `Fixar ${item.capsuleName || item.name} no Valet`,
              )}
              onClick={(e) => {
                e.stopPropagation();
                openValetSlotEditor({
                  prefillSlot: {
                    label: (item.capsuleName || item.name).slice(0, 18),
                    iconType: 'lucide',
                    iconValue: 'Type',
                    action: {
                      kind: 'mogrt',
                      assetPath: item.path,
                      durationSec: item.durationSeconds,
                    },
                  },
                });
              }}
            >
              <Pin size={11} />
            </button>
          )}
        </div>
      </div>
    </div>
    {menuAt && (
      <ContextMenu
        at={menuAt}
        onClose={() => setMenuAt(null)}
        entries={[
          {
            id: 'source-monitor',
            label: tx('Open in Source Monitor', 'Abrir no Source Monitor'),
            onSelect: () => void openInSourceMonitor(item),
          },
        ]}
      />
    )}
    </>
  );
  },
);

export interface AssetGridProps {
  filteredItemsOverride?: AssetItem[];
  kindFilterOverride?: MediaKind | 'all';
  onChangeKindFilterOverride?: (kind: MediaKind | 'all') => void;
  inlineSearchQuery?: string;
  onChangeInlineSearch?: (q: string) => void;
  inlineFavoritesOnly?: boolean;
  onToggleInlineFavorites?: () => void;
  /** Selected "Albert Transitions" folder: the grid then lists saved trays with animated previews. */
  trayFolder?: string | null;
}

export const AssetGrid: React.FC<AssetGridProps> = ({
  filteredItemsOverride,
  kindFilterOverride,
  onChangeKindFilterOverride,
  inlineSearchQuery,
  onChangeInlineSearch,
  inlineFavoritesOnly,
  onToggleInlineFavorites,
  trayFolder = null,
}) => {
  const { isPt, tx } = useI18n();
  const storeFilteredItems = useAlbertStore((s) => s.filteredItems);
  const storeKindFilter = useAlbertStore((s) => s.kindFilter);
  const storeSetKindFilter = useAlbertStore((s) => s.setKindFilter);
  const storeSearchQuery = useAlbertStore((s) => s.searchQuery);
  const storeSetSearchQuery = useAlbertStore((s) => s.setSearchQuery);
  const storeFavoritesOnly = useAlbertStore((s) => s.favoritesOnly);
  const storeSetFavoritesOnly = useAlbertStore((s) => s.setFavoritesOnly);
  const config = useAlbertStore((s) => s.config);
  const updateConfig = useAlbertStore((s) => s.updateConfig);

  const filteredItems = filteredItemsOverride ?? storeFilteredItems;
  const kindFilter = kindFilterOverride ?? storeKindFilter;
  const setKindFilter = onChangeKindFilterOverride ?? storeSetKindFilter;
  const activeSearchQuery = onChangeInlineSearch ? (inlineSearchQuery ?? '') : storeSearchQuery;
  const handleSearchChange = onChangeInlineSearch ?? storeSetSearchQuery;
  const activeFavOnly = onToggleInlineFavorites ? Boolean(inlineFavoritesOnly) : storeFavoritesOnly;
  const handleToggleFavs =
    onToggleInlineFavorites ?? (() => storeSetFavoritesOnly(!storeFavoritesOnly));

  const [limit, setLimit] = useState(PAGE_SIZE);
  useEffect(() => {
    setLimit(PAGE_SIZE);
  }, [filteredItems.length, kindFilter, activeSearchQuery]);

  const visible = filteredItems.slice(0, limit);

  const insertAsset = useAlbertStore((s) => s.insertAsset);
  // Persisted (not plain state) so the selection survives the panel remounting or switching tabs; panes that
  // keep their own filters (isolated Browse) get their own key.
  const [selectedId, setSelectedId] = usePanelState<string | null>(
    onChangeInlineSearch ? 'browse.selectedId.isolated' : 'browse.selectedId',
    null,
  );
  const [zoom, setZoom] = usePanelState<number>('browse.zoom', ZOOM_DEFAULT);
  const zoomPx = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Number.isFinite(zoom) ? zoom : ZOOM_DEFAULT));
  const selectedItem = selectedId ? (filteredItems.find((i) => i.id === selectedId) ?? null) : null;
  const trayItemsAll = useAlbertStore((s) => s.traysItems);
  const insertTrayItem = useAlbertStore((s) => s.insertTrayItem);
  const trayMode = trayFolder !== null;
  const trays = React.useMemo(
    () => (trayFolder !== null ? trayBrowseItems(trayItemsAll, trayFolder, activeSearchQuery) : []),
    [trayItemsAll, trayFolder, activeSearchQuery],
  );
  const selectedTray = trayMode && selectedId ? (trays.find((t) => t.id === selectedId) ?? null) : null;

  return (
    <div className="content-pane">
      <div className="filter-bar">
        <button
          type="button"
          className={`icon-btn browse-inline-fav ${activeFavOnly ? 'active' : ''}`}
          title={
            onToggleInlineFavorites
              ? tx('Favorites in this pane', 'Favoritos neste painel')
              : tx('Show favorites only', 'Mostrar apenas favoritos')
          }
          aria-label={
            onToggleInlineFavorites
              ? tx('Favorites in this pane', 'Favoritos neste painel')
              : tx('Show favorites only', 'Mostrar apenas favoritos')
          }
          onClick={handleToggleFavs}
        >
          <Star size={15} fill={activeFavOnly ? 'currentColor' : 'none'} />
        </button>
        <div className="browse-inline-search">
          <Search size={12} color="#9b9ba5" />
          <input
            type="text"
            value={activeSearchQuery}
            aria-label={tx('Search Browse', 'Buscar no Browse')}
            onChange={(e) => handleSearchChange(e.target.value)}
            placeholder={
              onChangeInlineSearch
                ? tx('Filter in this Browse...', 'Filtrar neste Browse...')
                : tx(
                    'Search MOGRTs, transitions, SFX, videos...',
                    'Buscar MOGRTs, transições, SFX, vídeos...',
                  )
            }
          />
          {activeSearchQuery && (
            <button
              type="button"
              className="search-clear-btn"
              title={tx('Clear search', 'Limpar busca')}
              aria-label={tx('Clear search', 'Limpar busca')}
              onClick={() => handleSearchChange('')}
            >
              <X size={11} />
            </button>
          )}
        </div>
        <div className="chip-group">
          {KIND_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              className={`chip-btn ${kindFilter === f.id ? 'active' : ''}`}
              onClick={() => setKindFilter(f.id)}
            >
              {isPt ? f.labelPt : f.labelEn}
            </button>
          ))}
        </div>

        <div className="chip-group">
          <label
            className="toggle-label"
            title={tx(
              'Center transitions on playhead / cut',
              'Centralizar transições no playhead / corte',
            )}
          >
            <input
              type="checkbox"
              checked={config.transitionCutMode}
              onChange={(e) => updateConfig({ transitionCutMode: e.target.checked })}
            />
            <span>{tx('Transition Mode', 'Modo Transição')}</span>
          </label>
          <label className="toggle-label">
            <input
              type="checkbox"
              checked={config.includeAudioOnInsert}
              onChange={(e) => updateConfig({ includeAudioOnInsert: e.target.checked })}
            />
            <span>{tx('With Audio', 'Com Áudio')}</span>
          </label>
        </div>
      </div>

      {trayMode ? (
        <div className="grid-scroll">
          <TrayBrowseGrid
            trays={trays}
            zoomPx={zoomPx}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onInsert={(t) => void insertTrayItem(t)}
          />
        </div>
      ) : (
      <div className="grid-scroll">
        {visible.length === 0 ? (
          <div className="empty-state">
            <Music size={28} color="#6e6e78" />
            <div>
              {tx(
                'No assets found with the current filters.',
                'Nenhum asset encontrado com os filtros atuais.',
              )}
            </div>
          </div>
        ) : (
          <>
            <div
              className="asset-grid"
              style={{ '--asset-min': `${zoomPx}px` } as React.CSSProperties}
              onClick={(e) => {
                if (e.target === e.currentTarget) setSelectedId(null);
              }}
            >
              {visible.map((item) => (
                <AssetCard key={item.id} item={item} selected={item.id === selectedId} onSelect={setSelectedId} />
              ))}
            </div>
            {filteredItems.length > limit && (
              <div style={{ textAlign: 'center', marginTop: 14 }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setLimit((prev) => prev + PAGE_SIZE)}
                >
                  {tx(
                    `Show more (${filteredItems.length - limit} remaining)`,
                    `Mostrar mais (${filteredItems.length - limit} restantes)`,
                  )}
                </button>
              </div>
            )}
          </>
        )}
      </div>
      )}

      <div className="browse-footer">
        <input
          type="range"
          className="pm-slider browse-zoom"
          min={ZOOM_MIN}
          max={ZOOM_MAX}
          step={2}
          value={zoomPx}
          title={tx('Thumbnail size', 'Tamanho das miniaturas')}
          aria-label={tx('Thumbnail size', 'Tamanho das miniaturas')}
          onChange={(e) => setZoom(Number(e.target.value))}
        />
        <button
          type="button"
          className="browse-footer-insert"
          disabled={!selectedItem && !selectedTray}
          title={
            selectedTray
              ? tx(`Insert "${selectedTray.name}"`, `Inserir "${selectedTray.name}"`)
              : selectedItem
                ? tx(`Insert "${selectedItem.capsuleName || selectedItem.name}"`, `Inserir "${selectedItem.capsuleName || selectedItem.name}"`)
                : tx('Select an item to insert', 'Selecione um item para inserir')
          }
          onClick={() => {
            if (selectedTray) void insertTrayItem(selectedTray);
            else if (selectedItem) insertAsset(selectedItem, false);
          }}
        >
          {tx('Insert', 'Inserir')}
        </button>
      </div>
    </div>
  );
};
