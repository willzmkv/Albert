import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { useAlbertStore } from './state/useAlbertStore';
import { TopBar } from './components/TopBar';
import { WorkspaceRenderer } from './components/WorkspaceRenderer';
import { WorkspaceCommandBar } from './components/WorkspaceCommandBar';
import { SettingsModal } from './components/SettingsModal';
import { ValetSlotEditorModal } from './components/ValetSlotEditorModal';

export const App: React.FC = () => {
  const initialize = useAlbertStore((s) => s.initialize);
  const statusMessage = useAlbertStore((s) => s.statusMessage);
  const errorMessage = useAlbertStore((s) => s.errorMessage);
  const clearError = useAlbertStore((s) => s.clearError);
  const inPremiere = useAlbertStore((s) => s.inPremiere);
  const updaterState = useAlbertStore((s) => s.updaterState);
  const dismissUpdaterBanner = useAlbertStore((s) => s.dismissUpdaterBanner);
  const setSettingsOpen = useAlbertStore((s) => s.setSettingsOpen);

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

      {(updaterState.availableManifest ||
        updaterState.pendingResult?.status === 'installed' ||
        updaterState.pendingResult?.status === 'failed') && (
        <div className="updater-banner">
          <span>
            {updaterState.pendingResult?.status === 'installed'
              ? `Albert v${updaterState.pendingResult.version ?? updaterState.currentVersion} instalado com sucesso.`
              : updaterState.pendingResult?.status === 'failed'
                ? `Falha na atualização: ${updaterState.pendingResult.message || 'verifique os logs'}`
                : `Nova atualização disponível: v${updaterState.availableManifest?.version}`}
          </span>
          <div className="updater-banner-actions">
            {updaterState.availableManifest && (
              <button
                type="button"
                className="valet-btn-primary"
                onClick={() => setSettingsOpen(true)}
              >
                Atualizar
              </button>
            )}
            <button
              type="button"
              className="icon-btn"
              style={{ height: 20, padding: '0 5px' }}
              onClick={() => dismissUpdaterBanner()}
            >
              <X size={11} />
            </button>
          </div>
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
      <ValetSlotEditorModal />
      <WorkspaceCommandBar />
    </div>
  );
};
