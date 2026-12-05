import React, { useState } from 'react';
import { FolderPlus, Keyboard, RotateCcw, Trash2, X } from 'lucide-react';
import { EXPECTED_HOST_VERSION } from '../cepBridge';
import {
  DEFAULT_CONCIERGE_COMMAND_SHORTCUT,
  DEFAULT_CONCIERGE_SHORTCUT,
  formatShortcutFromEvent,
  resolveEffectiveShortcut,
} from '../../shared/shortcuts';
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
  const [recordingField, setRecordingField] = useState<'concierge' | 'command' | null>(null);
  const [shortcutFeedback, setShortcutFeedback] = useState<string | null>(null);

  if (!open) return null;

  const currentConciergeShortcut = resolveEffectiveShortcut(
    config.conciergeShortcut,
    DEFAULT_CONCIERGE_SHORTCUT,
  );
  const currentCommandShortcut = resolveEffectiveShortcut(
    config.conciergeCommandShortcut,
    DEFAULT_CONCIERGE_COMMAND_SHORTCUT,
  );

  const handleShortcutKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
    field: 'concierge' | 'command',
  ) => {
    if (recordingField !== field) return;
    e.preventDefault();
    e.stopPropagation();
    const formatted = formatShortcutFromEvent(e);
    if (!formatted) return;
    if ('cancel' in formatted) {
      setRecordingField(null);
      setShortcutFeedback(null);
      return;
    }
    const other = field === 'concierge' ? currentCommandShortcut : currentConciergeShortcut;
    if (formatted.shortcut === other) {
      setShortcutFeedback('Este atalho já está em uso pelo outro modo do Concierge.');
      return;
    }
    if (field === 'concierge') {
      updateConfig({ conciergeShortcut: formatted.shortcut });
    } else {
      updateConfig({ conciergeCommandShortcut: formatted.shortcut });
    }
    setRecordingField(null);
    setShortcutFeedback(null);
  };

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
            <label className="toggle-label">
              <input
                type="checkbox"
                checked={config.conciergePlayheadFallback !== false}
                onChange={(e) => updateConfig({ conciergePlayheadFallback: e.target.checked })}
              />
              <span>Concierge: aplicar sob a agulha nas trilhas alvo quando nenhum clipe estiver selecionado</span>
            </label>
            <label className="toggle-label">
              <input
                type="checkbox"
                checked={config.conciergeExactCurve === true}
                onChange={(e) => updateConfig({ conciergeExactCurve: e.target.checked })}
              />
              <span>Concierge: assar curvas Bezier de presets frame a frame (desmarcado = curva adaptativa)</span>
            </label>
          </div>

          <div className="prop-row">
            <span className="prop-label" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <Keyboard size={12} />
              <span>Atalhos do Concierge (padrão livre do Ctrl+K do Premiere)</span>
            </span>
            <div className="shortcut-config-list">
              <div className="shortcut-config-row">
                <span className="shortcut-config-label">Abrir Concierge (Busca &amp; Plates)</span>
                <div className="shortcut-config-controls">
                  <button
                    type="button"
                    className={`shortcut-recorder-btn ${recordingField === 'concierge' ? 'recording' : ''}`}
                    aria-label="Personalizar atalho do Concierge"
                    onClick={() => {
                      setShortcutFeedback(null);
                      setRecordingField((cur) => (cur === 'concierge' ? null : 'concierge'));
                    }}
                    onKeyDown={(e) => handleShortcutKeyDown(e, 'concierge')}
                    onBlur={() => {
                      if (recordingField === 'concierge') setRecordingField(null);
                    }}
                  >
                    {recordingField === 'concierge'
                      ? 'Pressione o atalho... (Esc cancela)'
                      : currentConciergeShortcut}
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    title={`Restaurar padrão (${DEFAULT_CONCIERGE_SHORTCUT})`}
                    aria-label="Restaurar atalho padrão do Concierge"
                    onClick={() => {
                      setShortcutFeedback(null);
                      setRecordingField(null);
                      updateConfig({ conciergeShortcut: DEFAULT_CONCIERGE_SHORTCUT });
                    }}
                  >
                    <RotateCcw size={11} />
                  </button>
                </div>
              </div>

              <div className="shortcut-config-row">
                <span className="shortcut-config-label">Modo Comandos (&gt;)</span>
                <div className="shortcut-config-controls">
                  <button
                    type="button"
                    className={`shortcut-recorder-btn ${recordingField === 'command' ? 'recording' : ''}`}
                    aria-label="Personalizar atalho do modo Comandos"
                    onClick={() => {
                      setShortcutFeedback(null);
                      setRecordingField((cur) => (cur === 'command' ? null : 'command'));
                    }}
                    onKeyDown={(e) => handleShortcutKeyDown(e, 'command')}
                    onBlur={() => {
                      if (recordingField === 'command') setRecordingField(null);
                    }}
                  >
                    {recordingField === 'command'
                      ? 'Pressione o atalho... (Esc cancela)'
                      : currentCommandShortcut}
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    title={`Restaurar padrão (${DEFAULT_CONCIERGE_COMMAND_SHORTCUT})`}
                    aria-label="Restaurar atalho padrão de Comandos"
                    onClick={() => {
                      setShortcutFeedback(null);
                      setRecordingField(null);
                      updateConfig({ conciergeCommandShortcut: DEFAULT_CONCIERGE_COMMAND_SHORTCUT });
                    }}
                  >
                    <RotateCcw size={11} />
                  </button>
                </div>
              </div>
              {shortcutFeedback && <div className="shortcut-config-warn">{shortcutFeedback}</div>}
            </div>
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
