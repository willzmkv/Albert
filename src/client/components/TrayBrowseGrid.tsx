import React, { useEffect, useState } from 'react';
import { Layers, Plus } from 'lucide-react';
import type { TrayItem } from '../../shared/types';
import { trayPosterFrame } from '../../shared/trayBrowse';
import { filePathToUrl } from '../cepBridge';
import { useI18n } from '../useI18n';

interface TrayCardProps {
  tray: TrayItem;
  selected: boolean;
  onSelect: (id: string) => void;
  onInsert: (tray: TrayItem) => void;
}

/** A saved transition: still poster, plays its frames while hovered (like the Animation Composer browser). */
const TrayCard: React.FC<TrayCardProps> = React.memo(({ tray, selected, onSelect, onInsert }) => {
  const { tx } = useI18n();
  const frames = tray.preview?.frames ?? [];
  const fps = tray.preview?.fps ?? 10;
  const [hovered, setHovered] = useState(false);
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (!hovered || frames.length < 2) {
      setIndex(0);
      return undefined;
    }
    const timer = setInterval(() => setIndex((i) => (i + 1) % frames.length), Math.round(1000 / fps));
    return () => clearInterval(timer);
  }, [hovered, frames.length, fps]);

  const poster = trayPosterFrame(tray);
  const shown = hovered && frames.length > 0 ? frames[index] : poster;

  return (
    <div
      className={`asset-card tray-card${selected ? ' selected' : ''}`}
      onClick={() => onSelect(tray.id)}
      onDoubleClick={() => onInsert(tray)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      title={tray.name}
    >
      <div className="card-thumb">
        {shown ? (
          <img src={filePathToUrl(shown)} alt={tray.name} loading="lazy" />
        ) : (
          <div className="mogrt-empty-preview">
            <Layers size={22} color="#8b8b96" />
            <span>{tx('No preview', 'Sem preview')}</span>
          </div>
        )}
      </div>
      <div className="card-body">
        <div className="card-title-row">
          <Layers size={13} className="card-kind-icon" aria-hidden="true" />
          <div className="card-title" title={tray.name}>
            {tray.name}
          </div>
        </div>
        <div className="card-actions">
          <button
            type="button"
            className="btn-primary"
            onClick={(e) => {
              e.stopPropagation();
              onInsert(tray);
            }}
          >
            <Plus size={11} style={{ verticalAlign: 'middle', marginRight: 3 }} />
            {tx('Insert', 'Inserir')}
          </button>
        </div>
      </div>
    </div>
  );
});

interface TrayBrowseGridProps {
  trays: TrayItem[];
  zoomPx: number;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onInsert: (tray: TrayItem) => void;
}

export const TrayBrowseGrid: React.FC<TrayBrowseGridProps> = ({ trays, zoomPx, selectedId, onSelect, onInsert }) => {
  const { tx } = useI18n();
  if (trays.length === 0) {
    return (
      <div className="empty-state">
        <Layers size={28} color="#6e6e78" />
        <div>
          {tx(
            'No saved transitions here yet. Turn on "Save imports automatically" in Trays and add assets.',
            'Nenhuma transição salva aqui ainda. Ligue "Salvar importações automaticamente" nos Trays e adicione assets.',
          )}
        </div>
      </div>
    );
  }
  return (
    <div
      className="asset-grid"
      style={{ '--asset-min': `${zoomPx}px` } as React.CSSProperties}
      onClick={(e) => {
        if (e.target === e.currentTarget) onSelect(null);
      }}
    >
      {trays.map((tray) => (
        <TrayCard key={tray.id} tray={tray} selected={tray.id === selectedId} onSelect={onSelect} onInsert={onInsert} />
      ))}
    </div>
  );
};
