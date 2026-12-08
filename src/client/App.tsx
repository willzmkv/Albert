import React, { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useAlbertStore } from './state/useAlbertStore';
import { AppMenu } from './components/AppMenu';
import { WorkspaceRenderer } from './components/WorkspaceRenderer';
import { WorkspaceCommandBar } from './components/WorkspaceCommandBar';
import { SettingsModal } from './components/SettingsModal';
import { ValetSlotEditorModal } from './components/ValetSlotEditorModal';
import { ValetPanel } from './components/ValetPanel';
import { useI18n } from './useI18n';

const MIN_BOTTOM_VALET_HEIGHT = 64;
const MAX_BOTTOM_VALET_HEIGHT = 340;

function clampBottomValetHeight(height: number): number {
  return Math.max(MIN_BOTTOM_VALET_HEIGHT, Math.min(MAX_BOTTOM_VALET_HEIGHT, Math.round(height)));
}

export const App: React.FC = () => {
  const { tx } = useI18n();
  const initialize = useAlbertStore((s) => s.initialize);
  const statusMessage = useAlbertStore((s) => s.statusMessage);
  const errorMessage = useAlbertStore((s) => s.errorMessage);
  const clearError = useAlbertStore((s) => s.clearError);
  const inPremiere = useAlbertStore((s) => s.inPremiere);
  const updaterState = useAlbertStore((s) => s.updaterState);
  const dismissUpdaterBanner = useAlbertStore((s) => s.dismissUpdaterBanner);
  const setSettingsOpen = useAlbertStore((s) => s.setSettingsOpen);
  const valetPinnedBottom = useAlbertStore((s) => Boolean(s.config.valetPinnedBottom));
  const valetPinnedHeight = useAlbertStore((s) => s.config.valetPinnedHeight ?? 96);
  const updateConfig = useAlbertStore((s) => s.updateConfig);

  const [dragDockHeight, setDragDockHeight] = useState<number | null>(null);
  const cleanupDockDragRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    initialize().catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg) {
        useAlbertStore.setState({ errorMessage: msg });
      }
    });
  }, [initialize]);

  useEffect(() => () => cleanupDockDragRef.current?.(), []);

  const displayedDockHeight =
    dragDockHeight ?? Math.max(MIN_BOTTOM_VALET_HEIGHT, Math.min(360, valetPinnedHeight));

  const handleDockResizePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      cleanupDockDragRef.current?.();

      const startY = e.clientY;
      const startHeight = clampBottomValetHeight(valetPinnedHeight);
      let latestHeight = startHeight;
      setDragDockHeight(startHeight);

      const targetEl = e.currentTarget;
      const pointerId = e.pointerId;
      try {
        targetEl.setPointerCapture?.(pointerId);
      } catch {
        // Ignore capture quirks in simulated environments
      }

      const cleanup = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        try {
          if (targetEl.hasPointerCapture?.(pointerId)) {
            targetEl.releasePointerCapture(pointerId);
          }
        } catch {
          // Ignore release quirks
        }
        if (cleanupDockDragRef.current === cleanup) {
          cleanupDockDragRef.current = null;
        }
      };

      const onMove = (moveEvent: PointerEvent) => {
        const nextHeight = clampBottomValetHeight(startHeight + (startY - moveEvent.clientY));
        latestHeight = nextHeight;
        setDragDockHeight(nextHeight);
      };

      const onUp = () => {
        cleanup();
        setDragDockHeight(null);
        updateConfig({ valetPinnedHeight: latestHeight });
      };

      const onCancel = () => {
        cleanup();
        setDragDockHeight(null);
      };

      cleanupDockDragRef.current = cleanup;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
    },
    [valetPinnedHeight, updateConfig],
  );

  return (
    <div className="app-shell">
      <AppMenu />

      {errorMessage && (
        <div className="error-banner">
          <span>{errorMessage}</span>
          <button
            type="button"
            className="icon-btn"
            style={{ height: 20, padding: '0 5px' }}
            aria-label={tx('Close error', 'Fechar erro')}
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
              ? tx(
                  `Albert v${updaterState.pendingResult.version ?? updaterState.currentVersion} installed successfully.`,
                  `Albert v${updaterState.pendingResult.version ?? updaterState.currentVersion} instalado com sucesso.`,
                )
              : updaterState.pendingResult?.status === 'failed'
                ? tx(
                    `Update failed: ${updaterState.pendingResult.message || 'check the logs'}`,
                    `Falha na atualização: ${updaterState.pendingResult.message || 'verifique os logs'}`,
                  )
                : tx(
                    `New update available: v${updaterState.availableManifest?.version}`,
                    `Nova atualização disponível: v${updaterState.availableManifest?.version}`,
                  )}
          </span>
          <div className="updater-banner-actions">
            {updaterState.availableManifest && (
              <button
                type="button"
                className="valet-btn-primary"
                onClick={() => setSettingsOpen(true)}
              >
                {tx('Update', 'Atualizar')}
              </button>
            )}
            <button
              type="button"
              className="icon-btn"
              style={{ height: 20, padding: '0 5px' }}
              aria-label={tx('Dismiss update banner', 'Dispensar aviso de atualização')}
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

      {valetPinnedBottom && (
        <section
          className="albert-bottom-valet-dock"
          style={{ height: displayedDockHeight }}
          aria-label={tx('Pinned Valet & Trays dock', 'Barra fixa Valet & Trays')}
        >
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label={tx('Resize bottom Valet dock', 'Redimensionar barra inferior do Valet')}
            className={`albert-bottom-valet-resizer${dragDockHeight !== null ? ' is-dragging' : ''}`}
            onPointerDown={handleDockResizePointerDown}
          />
          <ValetPanel isVisibleInWorkspace />
        </section>
      )}

      <footer className="status-bar">
        <span>{statusMessage ?? tx('Ready', 'Pronto')}</span>
        <span>
          {inPremiere
            ? tx('Connected to Premiere Pro', 'Conectado ao Premiere Pro')
            : tx('Standalone Preview', 'Preview Standalone')}
        </span>
      </footer>

      <SettingsModal />
      <ValetSlotEditorModal />
      <WorkspaceCommandBar />
    </div>
  );
};
