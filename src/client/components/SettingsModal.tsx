import React, { useState } from 'react';
import { FolderPlus, Trash2, X } from 'lucide-react';
import { EXPECTED_HOST_VERSION } from '../cepBridge';
import { useAlbertStore } from '../state/useAlbertStore';

export const SettingsModal: React.FC = () => {
  const open = useAlbertStore((s) => s.settingsOpen);
  const setOpen = useAlbertStore((s) => s.setSettingsOpen);
  const config = useAlbertStore((s) => s.config);
  const updateConfig = useAlbertStore((s) => s.updateConfig);
  const addFolder = useAlbertStore((s) => s.addFolder);
  const addFolderPath = useAlbertStore((s) => s.addFolderPath);
  const removeFolder = useAlbertStore((s) => s.removeFolder);
  const inPremiere = useAlbertStore((s) => s.inPremiere);
  const hostVersion = useAlbertStore((s) => s.hostVersion);
  const hostJsxStamp = useAlbertStore((s) => s.hostJsxStamp);
  const hostInitError = useAlbertStore((s) => s.hostInitError);

  const [manualFolderPath, setManualFolderPath] = useState('');

  if (!open) return null;

  const handleManualAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await addFolderPath(manualFolderPath);
    if (ok) setManualFolderPath('');
  };

  return (
    <div className="modal-backdrop" onClick={() => setOpen(false)}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="edit-toolbar">
          <strong>Configurações — Albert</strong>
          <button type="button" className="icon-btn" onClick={() => setOpen(false)}>
            <X size={13} />
          </button>
        </div>

        <div className="modal-body">
          <div>
            <div className="prop-row-head" style={{ marginBottom: 6 }}>
              <span style={{ fontWeight: 600 }}>Pastas de Assets e MOGRTs</span>
              <button type="button" className="btn-secondary" onClick={() => addFolder()}>
                <FolderPlus size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                Procurar...
              </button>
            </div>
            <form
              onSubmit={handleManualAdd}
              style={{ display: 'flex', gap: 6, marginBottom: 8 }}
            >
              <input
                type="text"
                className="prop-input"
                value={manualFolderPath}
                placeholder="Colar caminho local (ex.: D:\MeusAssets)"
                onChange={(e) => setManualFolderPath(e.target.value)}
              />
              <button type="submit" className="btn-secondary">
                Adicionar
              </button>
            </form>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {config.libraries.map((lib) => (
                <div
                  key={lib.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '5px 8px',
                    background: '#19191b',
                    borderRadius: 4,
                    border: '1px solid rgba(255,255,255,0.08)',
                  }}
                >
                  <div style={{ overflow: 'hidden' }}>
                    <div style={{ fontWeight: 600, fontSize: 11 }}>{lib.name}</div>
                    <div
                      style={{
                        fontSize: 10,
                        color: '#9b9ba5',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {lib.path}
                    </div>
                  </div>
                  <button type="button" className="icon-btn" onClick={() => removeFolder(lib.id)}>
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="prop-row">
            <label className="toggle-label">
              <input
                type="checkbox"
                checked={config.bricksEnabled}
                onChange={(e) => updateConfig({ bricksEnabled: e.target.checked })}
              />
              <span>Habilitar Drag-and-Drop de MOGRTs, Efeitos e Transições (requer Albert_BricksImporter.prm compilado)</span>
            </label>
          </div>

          <div className="prop-row">
            <label className="toggle-label">
              <input
                type="checkbox"
                checked={config.keepTextsOnReplace}
                onChange={(e) => updateConfig({ keepTextsOnReplace: e.target.checked })}
              />
              <span>Ao substituir MOGRT, preservar textos</span>
            </label>
            <label className="toggle-label">
              <input
                type="checkbox"
                checked={config.keepColorsOnReplace}
                onChange={(e) => updateConfig({ keepColorsOnReplace: e.target.checked })}
              />
              <span>Ao substituir MOGRT, preservar cores</span>
            </label>
          </div>

          <div className="prop-row">
            <span className="prop-label">Caminho opcional do ffmpeg (vazio = auto-detectar)</span>
            <input
              type="text"
              className="prop-input"
              value={config.ffmpegPath}
              placeholder="Ex.: C:\ffmpeg\bin\ffmpeg.exe"
              onChange={(e) => updateConfig({ ffmpegPath: e.target.value })}
            />
          </div>

          <div
            style={{
              fontSize: 10,
              color: hostInitError ? '#f28b82' : '#8b8b95',
              borderTop: '1px solid rgba(255,255,255,0.08)',
              paddingTop: 8,
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              gap: 6,
            }}
          >
            <span>
              Host JSX: {hostVersion ?? (inPremiere ? 'não inicializado' : 'standalone')} (esp.{' '}
              {EXPECTED_HOST_VERSION})
            </span>
            {hostJsxStamp && <span>stamp: {hostJsxStamp}</span>}
          </div>
        </div>
      </div>
    </div>
  );
};
