import React, { useEffect, useRef, useState } from 'react';
import { Camera, Film, Image as ImageIcon, Layers, Music, Pin, Plus, Replace, Search, Star } from 'lucide-react';
import type { AssetItem, MediaKind } from '../../shared/types';
import { filePathToUrl } from '../cepBridge';
import { useAlbertStore } from '../state/useAlbertStore';

const PAGE_SIZE = 80;

const KIND_FILTERS: Array<{ id: MediaKind | 'all'; label: string }> = [
  { id: 'all', label: 'Todos' },
  { id: 'mogrt', label: 'MOGRTs' },
  { id: 'video', label: 'Vídeos' },
  { id: 'audio', label: 'Áudio' },
  { id: 'image', label: 'Imagens' },
];

const AssetCard: React.FC<{ item: AssetItem }> = React.memo(({ item }) => {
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

  const canDrag = item.kind !== 'mogrt' || bricksEnabled;

  const handleDragStart = (e: React.DragEvent) => {
    e.stopPropagation();
    if (item.kind === 'mogrt') {
      const bricksPath = prepareBricksDrag(item);
      if (!bricksPath) {
        e.preventDefault();
        return;
      }
      e.dataTransfer.setData('com.adobe.cep.dnd.file.0', bricksPath);
    } else {
      e.dataTransfer.setData('com.adobe.cep.dnd.file.0', item.path);
    }
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDragEnd = () => {
    if (item.kind === 'mogrt' && bricksEnabled) {
      finishBricksDrop(item).catch(() => {});
    }
  };

  const posterUrl = preview?.posterPath ? filePathToUrl(preview.posterPath) : null;
  const webpUrl = preview?.previewWebpPath ? filePathToUrl(preview.previewWebpPath) : null;
  const webmUrl = preview?.previewVideoPath ? filePathToUrl(preview.previewVideoPath) : null;

  return (
    <div
      ref={cardRef}
      className="asset-card"
      draggable={canDrag}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onDoubleClick={() => insertAsset(item, false)}
    >
      <div className="card-thumb">
        <span className="kind-badge">{item.kind}</span>
        <button
          type="button"
          className={`fav-btn ${isFav ? 'is-fav' : ''}`}
          title="Favoritar"
          onClick={(e) => {
            e.stopPropagation();
            toggleFavorite(item.id);
          }}
        >
          <Star size={12} fill={isFav ? 'currentColor' : 'none'} />
        </button>

        {item.kind === 'audio' ? (
          <>
            <div className="waveform-box" title="Passe o mouse para ouvir">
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
            <span>Sem preview</span>
            {inPremiere && (
              <button
                type="button"
                className="mogrt-capture-btn"
                disabled={isCapturingPreview}
                title="Gerar preview real via Premiere Pro"
                onClick={(e) => {
                  e.stopPropagation();
                  void captureMogrtCardPreview(item);
                }}
              >
                <Camera size={10} />
                <span>{isCapturingPreview ? 'Gerando...' : 'Gerar preview'}</span>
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
        <div className="card-title" title={item.name}>
          {item.capsuleName || item.name}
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
            Inserir
          </button>
          {item.kind === 'mogrt' && hasSelectedMogrt && (
            <button
              type="button"
              className="btn-secondary"
              title="Substituir MOGRT selecionado mantendo textos/cores"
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
              title="Fixar MOGRT no Valet"
              aria-label={`Fixar ${item.capsuleName || item.name} no Valet`}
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
  );
});

export interface AssetGridProps {
  filteredItemsOverride?: AssetItem[];
  kindFilterOverride?: MediaKind | 'all';
  onChangeKindFilterOverride?: (kind: MediaKind | 'all') => void;
  inlineSearchQuery?: string;
  onChangeInlineSearch?: (q: string) => void;
  inlineFavoritesOnly?: boolean;
  onToggleInlineFavorites?: () => void;
}

export const AssetGrid: React.FC<AssetGridProps> = ({
  filteredItemsOverride,
  kindFilterOverride,
  onChangeKindFilterOverride,
  inlineSearchQuery,
  onChangeInlineSearch,
  inlineFavoritesOnly,
  onToggleInlineFavorites,
}) => {
  const storeFilteredItems = useAlbertStore((s) => s.filteredItems);
  const storeKindFilter = useAlbertStore((s) => s.kindFilter);
  const storeSetKindFilter = useAlbertStore((s) => s.setKindFilter);
  const config = useAlbertStore((s) => s.config);
  const updateConfig = useAlbertStore((s) => s.updateConfig);

  const filteredItems = filteredItemsOverride ?? storeFilteredItems;
  const kindFilter = kindFilterOverride ?? storeKindFilter;
  const setKindFilter = onChangeKindFilterOverride ?? storeSetKindFilter;

  const [limit, setLimit] = useState(PAGE_SIZE);
  useEffect(() => {
    setLimit(PAGE_SIZE);
  }, [filteredItems.length, kindFilter]);

  const visible = filteredItems.slice(0, limit);

  return (
    <div className="content-pane">
      <div className="filter-bar">
        {onChangeInlineSearch && (
          <div className="browse-inline-search">
            <Search size={11} color="#9b9ba5" />
            <input
              type="text"
              value={inlineSearchQuery ?? ''}
              onChange={(e) => onChangeInlineSearch(e.target.value)}
              placeholder="Filtrar neste Browse..."
            />
            {onToggleInlineFavorites && (
              <button
                type="button"
                className={`icon-btn browse-inline-fav ${inlineFavoritesOnly ? 'active' : ''}`}
                title="Favoritos neste painel"
                onClick={onToggleInlineFavorites}
              >
                <Star size={11} fill={inlineFavoritesOnly ? 'currentColor' : 'none'} />
              </button>
            )}
          </div>
        )}
        <div className="chip-group">
          {KIND_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              className={`chip-btn ${kindFilter === f.id ? 'active' : ''}`}
              onClick={() => setKindFilter(f.id)}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="chip-group">
          <label className="toggle-label" title="Centralizar transições no playhead / corte">
            <input
              type="checkbox"
              checked={config.transitionCutMode}
              onChange={(e) => updateConfig({ transitionCutMode: e.target.checked })}
            />
            <span>Modo Transição</span>
          </label>
          <label className="toggle-label">
            <input
              type="checkbox"
              checked={config.includeAudioOnInsert}
              onChange={(e) => updateConfig({ includeAudioOnInsert: e.target.checked })}
            />
            <span>Com Áudio</span>
          </label>
        </div>
      </div>

      <div className="grid-scroll">
        {visible.length === 0 ? (
          <div className="empty-state">
            <Music size={28} color="#6e6e78" />
            <div>Nenhum asset encontrado com os filtros atuais.</div>
          </div>
        ) : (
          <>
            <div className="asset-grid">
              {visible.map((item) => (
                <AssetCard key={item.id} item={item} />
              ))}
            </div>
            {filteredItems.length > limit && (
              <div style={{ textAlign: 'center', marginTop: 14 }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setLimit((prev) => prev + PAGE_SIZE)}
                >
                  Mostrar mais ({filteredItems.length - limit} restantes)
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
