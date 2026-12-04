import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { useAlbertStore } from './state/useAlbertStore';
import { TopBar } from './components/TopBar';
import { WorkspaceRenderer } from './components/WorkspaceRenderer';
import { WorkspaceCommandBar } from './components/WorkspaceCommandBar';
import { SettingsModal } from './components/SettingsModal';

export const App: React.FC = () => {
  const initialize = useAlbertStore((s) => s.initialize);
  const statusMessage = useAlbertStore((s) => s.statusMessage);
  const errorMessage = useAlbertStore((s) => s.errorMessage);
  const clearError = useAlbertStore((s) => s.clearError);
  const inPremiere = useAlbertStore((s) => s.inPremiere);

  useEffect(() => {
    initialize().catch(() => {});
  }, [initialize]);

  return (
    <div className="app-shell">
      <TopBar />

      {errorMessage && (
        <div className="error-banner">
          <span>{errorMessage}</span>
          <button
            type="button"
            className="icon-btn"
            style={{ height: 20, padding: '0 5px' }}
            onClick={() => clearError()}
          >
            <X size={11} />
          </button>
        </div>
      )}

      <main className="workspace workspace-host">
        <WorkspaceRenderer />
      </main>

      <footer className="status-bar">
        <span>{statusMessage ?? 'Pronto'}</span>
        <span>{inPremiere ? 'Conectado ao Premiere Pro' : 'Preview Standalone'}</span>
      </footer>

      <SettingsModal />
      <WorkspaceCommandBar />
    </div>
  );
};
