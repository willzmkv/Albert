import React from 'react';
import {
  Activity,
  FolderPlus,
  RefreshCw,
  Search,
  Settings,
  Sliders,
  Star,
  LayoutGrid,
} from 'lucide-react';
import { useAlbertStore } from '../state/useAlbertStore';

export const TopBar: React.FC = () => {
  const activeTab = useAlbertStore((s) => s.activeTab);
  const setActiveTab = useAlbertStore((s) => s.setActiveTab);
  const searchQuery = useAlbertStore((s) => s.searchQuery);
  const setSearchQuery = useAlbertStore((s) => s.setSearchQuery);
  const favoritesOnly = useAlbertStore((s) => s.favoritesOnly);
  const setFavoritesOnly = useAlbertStore((s) => s.setFavoritesOnly);
  const scanning = useAlbertStore((s) => s.scanning);
  const refreshLibraries = useAlbertStore((s) => s.refreshLibraries);
  const addFolder = useAlbertStore((s) => s.addFolder);
  const setSettingsOpen = useAlbertStore((s) => s.setSettingsOpen);
  const editableCount = useAlbertStore((s) => s.selectionRaw?.editableClips.length ?? 0);
  const animatedCount = useAlbertStore((s) => s.animatedPropsState?.properties.length ?? 0);

  return (
    <header className="topbar">
      <div className="brand-pill">
        <span className="brand-dot" />
        <span>Albert</span>
      </div>

      <div className="tabs">
        <button
          type="button"
          className={`tab-btn ${activeTab === 'browse' ? 'active' : ''}`}
          onClick={() => setActiveTab('browse')}
        >
          <LayoutGrid size={13} />
          <span>Browse</span>
        </button>
        <button
          type="button"
          className={`tab-btn ${activeTab === 'edit' ? 'active' : ''}`}
          onClick={() => setActiveTab('edit')}
        >
          <Sliders size={13} />
          <span>Edit</span>
          {editableCount > 0 && <span className="tab-badge">{editableCount}</span>}
        </button>
        <button
          type="button"
          className={`tab-btn ${activeTab === 'curves' ? 'active' : ''}`}
          onClick={() => setActiveTab('curves')}
        >
          <Activity size={13} />
          <span>Curves</span>
          {animatedCount > 0 && <span className="tab-badge">{animatedCount}</span>}
        </button>
      </div>

      {activeTab === 'browse' && (
        <div className="search-box">
          <Search size={13} color="#9b9ba5" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Buscar MOGRTs, transições, SFX, vídeos..."
          />
        </div>
      )}

      <button
        type="button"
        className={`icon-btn ${favoritesOnly ? 'active' : ''}`}
        title="Mostrar apenas favoritos"
        onClick={() => setFavoritesOnly(!favoritesOnly)}
      >
        <Star size={13} fill={favoritesOnly ? 'currentColor' : 'none'} />
      </button>

      <button type="button" className="icon-btn" title="Adicionar pasta" onClick={() => addFolder()}>
        <FolderPlus size={13} />
      </button>

      <button
        type="button"
        className="icon-btn"
        title="Reindexar bibliotecas"
        onClick={() => refreshLibraries()}
        disabled={scanning}
      >
        <RefreshCw size={13} />
      </button>

      <button
        type="button"
        className="icon-btn"
        title="Configurações"
        onClick={() => setSettingsOpen(true)}
      >
        <Settings size={13} />
      </button>
    </header>
  );
};
