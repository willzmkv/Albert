import React, { useEffect, useRef, useState } from 'react';
import { Download, FolderPlus, Globe, Keyboard, RefreshCw, RotateCcw, Trash2, Upload, X } from 'lucide-react';
import { EXPECTED_HOST_VERSION, pickLocalFilesDialogAsync } from '../cepBridge';
import { setControlSurfaceHotkeyRecorderActive } from '../../node/controlSurfaceClient';
import {
  DEFAULT_UPDATER_MANIFEST_URL,
  type AlbertLanguage,
  type ValetInsertPlacement,
} from '../../shared/types';
import {
  DEFAULT_CONCIERGE_COMMAND_SHORTCUT,
  DEFAULT_CONCIERGE_SHORTCUT,
  formatShortcutFromEvent,
  resolveEffectiveShortcut,
} from '../../shared/shortcuts';
import { useAlbertStore } from '../state/useAlbertStore';
import { useI18n } from '../useI18n';
import { useDialogBehavior } from '../useDialogBehavior';
import { EXPERIMENTAL_PANELS_TOGGLE } from '../../shared/features';
import { PmSelect } from './PremiereMenu';

export const SettingsModal: React.FC = () => {
  const { lang, tx } = useI18n();
  const open = useAlbertStore((s) => s.settingsOpen);
  const setOpen = useAlbertStore((s) => s.setSettingsOpen);
  const dialogRef = useDialogBehavior(open, () => setOpen(false));
  const config = useAlbertStore((s) => s.config);
  const updateConfig = useAlbertStore((s) => s.updateConfig);
  const addFolder = useAlbertStore((s) => s.addFolder);
  const addFolderPath = useAlbertStore((s) => s.addFolderPath);
  const removeFolder = useAlbertStore((s) => s.removeFolder);
  const errorMessage = useAlbertStore((s) => s.errorMessage);
  const clearError = useAlbertStore((s) => s.clearError);
  const inPremiere = useAlbertStore((s) => s.inPremiere);
  const hostVersion = useAlbertStore((s) => s.hostVersion);
  const hostJsxStamp = useAlbertStore((s) => s.hostJsxStamp);
  const hostInitError = useAlbertStore((s) => s.hostInitError);
  const updaterState = useAlbertStore((s) => s.updaterState);
  const updateUpdaterConfig = useAlbertStore((s) => s.updateUpdaterConfig);
  const checkForAlbertUpdates = useAlbertStore((s) => s.checkForAlbertUpdates);
  const downloadAndStageAlbertUpdate = useAlbertStore((s) => s.downloadAndStageAlbertUpdate);
  const armAlbertUpdateInstall = useAlbertStore((s) => s.armAlbertUpdateInstall);
  const installLocalUpdatePackage = useAlbertStore((s) => s.installLocalUpdatePackage);

  const [manualFolderPath, setManualFolderPath] = useState('');
  const [recordingField, setRecordingField] = useState<'concierge' | 'command' | null>(null);
  const [shortcutFeedback, setShortcutFeedback] = useState<string | null>(null);
  const [mogrtPickerError, setMogrtPickerError] = useState<string | null>(null);
  const [ffmpegDraft, setFfmpegDraft] = useState(config.ffmpegPath);
  const [mogrtDraft, setMogrtDraft] = useState(config.valetTextMogrtPath ?? '');
  const focusedFieldRef = useRef<'ffmpeg' | 'mogrt' | null>(null);

  useEffect(() => {
    if (focusedFieldRef.current !== 'ffmpeg') {
      setFfmpegDraft(config.ffmpegPath);
    }
  }, [config.ffmpegPath, open]);

  useEffect(() => {
    if (focusedFieldRef.current !== 'mogrt') {
      setMogrtDraft(config.valetTextMogrtPath ?? '');
    }
  }, [config.valetTextMogrtPath, open]);

  useEffect(() => {
    const active = Boolean(open && recordingField !== null);
    setControlSurfaceHotkeyRecorderActive(active);
    return () => {
      if (active) setControlSurfaceHotkeyRecorderActive(false);
    };
  }, [open, recordingField]);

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
      setShortcutFeedback(
        tx(
          'This shortcut is already in use by the other Concierge mode.',
          'Este atalho já está em uso pelo outro modo do Concierge.',
        ),
      );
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
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-label={tx('Settings — Albert', 'Configurações — Albert')}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="edit-toolbar">
          <strong>{tx('Settings — Albert', 'Configurações — Albert')}</strong>
          <button
            type="button"
            className="icon-btn"
            aria-label={tx('Close settings', 'Fechar configurações')}
            onClick={() => setOpen(false)}
          >
            <X size={13} />
          </button>
        </div>

        <div className="modal-body">
          {errorMessage && (
            <div className="valet-feedback error" role="alert">
              <span className="valet-feedback-text">{errorMessage}</span>
              <button
                type="button"
                className="valet-feedback-close"
                onClick={clearError}
                aria-label={tx('Close error', 'Fechar erro')}
              >
                <X size={12} />
              </button>
            </div>
          )}

          <div className="prop-row">
            <label className="tray-opt-field">
              <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontWeight: 600 }}>
                <Globe size={12} />
                <span>{tx('Language / Idioma', 'Idioma / Language')}</span>
              </span>
              <PmSelect
                className="valet-select"
                aria-label={tx('Language / Idioma', 'Idioma / Language')}
                value={lang}
                onChange={(e) =>
                  updateConfig({ language: e.target.value as AlbertLanguage })
                }
              >
                <option value="en">English (US)</option>
                <option value="pt-BR">Português (Brasil)</option>
              </PmSelect>
            </label>
          </div>

          <div>
            <div className="prop-row-head" style={{ marginBottom: 6 }}>
              <span style={{ fontWeight: 600 }}>
                {tx('Asset & MOGRT Folders', 'Pastas de Assets e MOGRTs')}
              </span>
              <button type="button" className="btn-secondary" onClick={() => addFolder()}>
                <FolderPlus size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                {tx('Browse...', 'Procurar...')}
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
                placeholder={tx(
                  'Paste local path (e.g. D:\\MyAssets)',
                  'Colar caminho local (ex.: D:\\MeusAssets)',
                )}
                onChange={(e) => setManualFolderPath(e.target.value)}
              />
              <button type="submit" className="btn-secondary">
                {tx('Add', 'Adicionar')}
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
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={tx(`Remove folder ${lib.name}`, `Remover pasta ${lib.name}`)}
                    onClick={() => removeFolder(lib.id)}
                  >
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
              <span>
                {tx(
                  'Enable Drag-and-Drop for MOGRTs, Effects & Transitions (requires compiled Albert_BricksImporter.prm)',
                  'Habilitar Drag-and-Drop de MOGRTs, Efeitos e Transições (requer Albert_BricksImporter.prm compilado)',
                )}
              </span>
            </label>
          </div>

          <div className="prop-row">
            <label className="toggle-label">
              <input
                type="checkbox"
                checked={config.keepTextsOnReplace}
                onChange={(e) => updateConfig({ keepTextsOnReplace: e.target.checked })}
              />
              <span>
                {tx(
                  'When replacing MOGRT, preserve text',
                  'Ao substituir MOGRT, preservar textos',
                )}
              </span>
            </label>
            <label className="toggle-label">
              <input
                type="checkbox"
                checked={config.keepColorsOnReplace}
                onChange={(e) => updateConfig({ keepColorsOnReplace: e.target.checked })}
              />
              <span>
                {tx(
                  'When replacing MOGRT, preserve colors',
                  'Ao substituir MOGRT, preservar cores',
                )}
              </span>
            </label>
            <label className="toggle-label">
              <input
                type="checkbox"
                checked={config.conciergePlayheadFallback !== false}
                onChange={(e) => updateConfig({ conciergePlayheadFallback: e.target.checked })}
              />
              <span>
                {tx(
                  'Concierge: apply under playhead on target tracks when no clip is selected',
                  'Concierge: aplicar sob a agulha nas trilhas alvo quando nenhum clipe estiver selecionado',
                )}
              </span>
            </label>
            <label className="toggle-label">
              <input
                type="checkbox"
                checked={config.conciergeExactCurve === true}
                onChange={(e) => updateConfig({ conciergeExactCurve: e.target.checked })}
              />
              <span>
                {tx(
                  'Concierge: bake preset Bezier curves frame by frame (unchecked = adaptive curve)',
                  'Concierge: assar curvas Bezier de presets frame a frame (desmarcado = curva adaptativa)',
                )}
              </span>
            </label>
          </div>

          <div className="prop-row">
            <span className="prop-label" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <Keyboard size={12} />
              <span>
                {tx(
                  'Concierge Shortcuts (default avoids Premiere Ctrl+K)',
                  'Atalhos do Concierge (padrão livre do Ctrl+K do Premiere)',
                )}
              </span>
            </span>
            <div className="shortcut-config-list">
              <div className="shortcut-config-row">
                <span className="shortcut-config-label">
                  {tx('Open Concierge (Search & Plates)', 'Abrir Concierge (Busca & Plates)')}
                </span>
                <div className="shortcut-config-controls">
                  <button
                    type="button"
                    className={`shortcut-recorder-btn ${recordingField === 'concierge' ? 'recording' : ''}`}
                    aria-label={tx('Customize Concierge shortcut', 'Personalizar atalho do Concierge')}
                    onClick={() => {
                      setShortcutFeedback(null);
                      setRecordingField((cur) => {
                        const next = cur === 'concierge' ? null : 'concierge';
                        setControlSurfaceHotkeyRecorderActive(next !== null);
                        return next;
                      });
                    }}
                    onKeyDown={(e) => handleShortcutKeyDown(e, 'concierge')}
                    onBlur={() => {
                      if (recordingField === 'concierge') setRecordingField(null);
                    }}
                  >
                    {recordingField === 'concierge'
                      ? tx('Press shortcut... (Esc cancels)', 'Pressione o atalho... (Esc cancela)')
                      : currentConciergeShortcut}
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    title={tx(
                      `Reset to default (${DEFAULT_CONCIERGE_SHORTCUT})`,
                      `Restaurar padrão (${DEFAULT_CONCIERGE_SHORTCUT})`,
                    )}
                    aria-label={tx('Reset default Concierge shortcut', 'Restaurar atalho padrão do Concierge')}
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
                <span className="shortcut-config-label">
                  {tx('Commands Mode (>)', 'Modo Comandos (>)')}
                </span>
                <div className="shortcut-config-controls">
                  <button
                    type="button"
                    className={`shortcut-recorder-btn ${recordingField === 'command' ? 'recording' : ''}`}
                    aria-label={tx('Customize Commands mode shortcut', 'Personalizar atalho do modo Comandos')}
                    onClick={() => {
                      setShortcutFeedback(null);
                      setRecordingField((cur) => {
                        const next = cur === 'command' ? null : 'command';
                        setControlSurfaceHotkeyRecorderActive(next !== null);
                        return next;
                      });
                    }}
                    onKeyDown={(e) => handleShortcutKeyDown(e, 'command')}
                    onBlur={() => {
                      if (recordingField === 'command') setRecordingField(null);
                    }}
                  >
                    {recordingField === 'command'
                      ? tx('Press shortcut... (Esc cancels)', 'Pressione o atalho... (Esc cancela)')
                      : currentCommandShortcut}
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    title={tx(
                      `Reset to default (${DEFAULT_CONCIERGE_COMMAND_SHORTCUT})`,
                      `Restaurar padrão (${DEFAULT_CONCIERGE_COMMAND_SHORTCUT})`,
                    )}
                    aria-label={tx('Reset default Commands shortcut', 'Restaurar atalho padrão de Comandos')}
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
            <span className="prop-label">
              {tx(
                'Optional ffmpeg path (empty = auto-detect)',
                'Caminho opcional do ffmpeg (vazio = auto-detectar)',
              )}
            </span>
            <input
              type="text"
              className="prop-input"
              value={ffmpegDraft}
              placeholder={tx('e.g. C:\\ffmpeg\\bin\\ffmpeg.exe', 'Ex.: C:\\ffmpeg\\bin\\ffmpeg.exe')}
              onFocus={() => {
                focusedFieldRef.current = 'ffmpeg';
              }}
              onBlur={() => {
                if (focusedFieldRef.current === 'ffmpeg') {
                  focusedFieldRef.current = null;
                }
                setFfmpegDraft(config.ffmpegPath);
              }}
              onChange={(e) => {
                const rawVal = e.target.value;
                setFfmpegDraft(rawVal);
                updateConfig({ ffmpegPath: rawVal });
              }}
            />
          </div>

          {EXPERIMENTAL_PANELS_TOGGLE && (
            <div className="prop-row" style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 10 }}>
              <span className="prop-label" style={{ fontWeight: 600 }}>
                {tx('Experimental', 'Experimental')}
              </span>
              <label className="toggle-label">
                <input
                  type="checkbox"
                  checked={Boolean(config.experimentalPanels)}
                  onChange={(e) => updateConfig({ experimentalPanels: e.target.checked })}
                />
                <span>
                  {tx(
                    'Show the Effects and Effect Controls panels (switched off: Premiere scripting cannot apply saved transition presets)',
                    'Mostrar os painéis Effects e Effect Controls (desligados: o script do Premiere não aplica presets de transição salvos)',
                  )}
                </span>
              </label>
            </div>
          )}

          <div className="prop-row" style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 10 }}>
            <span className="prop-label" style={{ fontWeight: 600 }}>
              Valet &amp; Trays
            </span>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label className="toggle-label">
                <input
                  type="checkbox"
                  checked={Boolean(config.valetPinnedBottom)}
                  onChange={(e) => updateConfig({ valetPinnedBottom: e.target.checked })}
                />
                <span>
                  {tx(
                    'Pin Valet + Trays to bottom bar (hide pane header)',
                    'Fixar Valet + Trays na barra inferior (ocultar cabeçalho)',
                  )}
                </span>
              </label>

              <label className="toggle-label">
                <input
                  type="checkbox"
                  checked={config.valetFitHeight !== false}
                  onChange={(e) => updateConfig({ valetFitHeight: e.target.checked })}
                />
                <span>
                  {tx(
                    'Valet pane takes the height of its buttons (no empty space below)',
                    'Painel do Valet com a altura dos botões (sem espaço vazio embaixo)',
                  )}
                </span>
              </label>

              <label className="tray-opt-field">
                <span>
                  {tx(
                    'Default track insert placement',
                    'Posicionamento padrão de inserção na trilha',
                  )}
                </span>
                <PmSelect
                  className="valet-select"
                  value={config.valetInsertPlacement ?? 'above-selection'}
                  onChange={(e) =>
                    updateConfig({ valetInsertPlacement: e.target.value as ValetInsertPlacement })
                  }
                >
                  <option value="above-selection">
                    {tx('Above selection (V+1)', 'Acima da seleção (V+1)')}
                  </option>
                  <option value="top">{tx('Top of sequence', 'Topo da sequência')}</option>
                  <option value="first-free">
                    {tx('First free space (from V1)', 'Primeiro espaço livre (desde V1)')}
                  </option>
                </PmSelect>
              </label>

              <label className="tray-opt-field">
                <span>
                  {tx(
                    'Default text MOGRT (Valet TXT button, optional)',
                    'MOGRT de texto padrão (botão TXT no Valet, opcional)',
                  )}
                </span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    type="text"
                    className="prop-input"
                    value={mogrtDraft}
                    placeholder={tx(
                      'Auto-uses Premiere Basic Title when empty',
                      'Opcional — usa Basic Title do Premiere se vazio',
                    )}
                    onFocus={() => {
                      focusedFieldRef.current = 'mogrt';
                    }}
                    onBlur={() => {
                      if (focusedFieldRef.current === 'mogrt') {
                        focusedFieldRef.current = null;
                      }
                      setMogrtDraft(config.valetTextMogrtPath ?? '');
                    }}
                    onChange={(e) => {
                      const rawVal = e.target.value;
                      setMogrtDraft(rawVal);
                      updateConfig({ valetTextMogrtPath: rawVal });
                    }}
                  />
                  <button
                    type="button"
                    className="btn-secondary"
                    title={tx('Select .mogrt file', 'Selecionar arquivo .mogrt')}
                    aria-label={tx('Select .mogrt file', 'Selecionar arquivo .mogrt')}
                    onClick={async () => {
                      setMogrtPickerError(null);
                      try {
                        const picked = await pickLocalFilesDialogAsync({
                          title: tx('Select default text MOGRT', 'Selecionar MOGRT de texto padrão'),
                          fileTypes: ['mogrt'],
                          allowMultiple: false,
                        });
                        if (picked[0]) {
                          setMogrtDraft(picked[0]);
                          updateConfig({ valetTextMogrtPath: picked[0] });
                        }
                      } catch (err) {
                        setMogrtPickerError(err instanceof Error ? err.message : String(err));
                      }
                    }}
                  >
                    <FolderPlus size={12} />
                  </button>
                </div>
                {mogrtPickerError && (
                  <div className="valet-feedback error" role="alert" style={{ marginTop: 4 }}>
                    <span className="valet-feedback-text">{mogrtPickerError}</span>
                    <button
                      type="button"
                      className="valet-feedback-close"
                      onClick={() => setMogrtPickerError(null)}
                      aria-label={tx('Close error', 'Fechar erro')}
                    >
                      <X size={12} />
                    </button>
                  </div>
                )}
              </label>

              <label className="tray-opt-field">
                <span>{tx('Default Stagger step (frames)', 'Passo padrão do Stagger (frames)')}</span>
                <input
                  type="number"
                  min={1}
                  max={120}
                  className="prop-input"
                  value={config.valetStaggerFrames ?? 3}
                  onChange={(e) =>
                    updateConfig({
                      valetStaggerFrames: Math.max(
                        1,
                        Math.min(120, Number(e.target.value) || 3),
                      ),
                    })
                  }
                />
              </label>
            </div>
          </div>

          <div className="prop-row" style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 10 }}>
            <span className="prop-label" style={{ fontWeight: 600 }}>
              {tx(`Updates (Albert v${updaterState.currentVersion})`, `Atualizações (Albert v${updaterState.currentVersion})`)}
            </span>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label className="tray-opt-field">
                <span>
                  {tx(
                    'Remote manifest URL (albert-update.json)',
                    'URL do manifesto remoto (albert-update.json)',
                  )}
                </span>
                <input
                  type="text"
                  className="prop-input"
                  value={config.updater?.manifestUrl ?? DEFAULT_UPDATER_MANIFEST_URL}
                  placeholder={DEFAULT_UPDATER_MANIFEST_URL}
                  onChange={(e) => updateUpdaterConfig({ manifestUrl: e.target.value })}
                />
              </label>

              <label className="toggle-label">
                <input
                  type="checkbox"
                  checked={config.updater?.autoCheckOnStartup === true}
                  onChange={(e) =>
                    updateUpdaterConfig({ autoCheckOnStartup: e.target.checked })
                  }
                />
                <span>
                  {tx(
                    'Check automatically when opening Albert',
                    'Verificar automaticamente ao abrir o Albert',
                  )}
                </span>
              </label>

              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="valet-btn-secondary"
                  disabled={updaterState.checking || updaterState.downloading}
                  onClick={() => void checkForAlbertUpdates()}
                >
                  <RefreshCw size={12} />
                  <span>
                    {updaterState.checking
                      ? tx('Checking...', 'Verificando...')
                      : tx('Check now', 'Verificar agora')}
                  </span>
                </button>
                <button
                  type="button"
                  className="valet-btn-secondary"
                  disabled={updaterState.downloading}
                  onClick={() => void installLocalUpdatePackage()}
                >
                  <Upload size={12} />
                  <span>
                    {tx(
                      'Install local package (.zip / .zxp)...',
                      'Instalar pacote (.zip / .zxp) local...',
                    )}
                  </span>
                </button>
              </div>

              {updaterState.lastError && (
                <div className="valet-feedback error">{updaterState.lastError}</div>
              )}

              {updaterState.pendingResult && (
                <div className="valet-feedback ok">
                  {updaterState.pendingResult.status === 'pending'
                    ? tx(
                        `Update v${updaterState.pendingResult.version ?? ''} staged: close Premiere Pro to finish installing.`,
                        `Atualização v${updaterState.pendingResult.version ?? ''} armada: feche o Premiere Pro para concluir a troca.`,
                      )
                    : updaterState.pendingResult.status === 'installed'
                      ? tx(
                          `Last update installed: v${updaterState.pendingResult.version ?? updaterState.currentVersion}.`,
                          `Última atualização instalada: v${updaterState.pendingResult.version ?? updaterState.currentVersion}.`,
                        )
                      : tx(
                          `Last update swap failed: ${updaterState.pendingResult.message || 'unknown error'}`,
                          `Última troca falhou: ${updaterState.pendingResult.message || 'erro desconhecido'}`,
                        )}
                </div>
              )}

              {updaterState.availableManifest && (
                <div className="settings-updater-card">
                  <div style={{ fontWeight: 600, fontSize: 11.5 }}>
                    {tx(
                      `New version available: v${updaterState.availableManifest.version}`,
                      `Nova versão disponível: v${updaterState.availableManifest.version}`,
                    )}
                  </div>
                  {updaterState.availableManifest.notes.length > 0 && (
                    <ul style={{ margin: 0, paddingLeft: 16, fontSize: 10.5, color: '#cbd5e1' }}>
                      {updaterState.availableManifest.notes.map((n, i) => (
                        <li key={i}>{n}</li>
                      ))}
                    </ul>
                  )}
                  <button
                    type="button"
                    className="valet-btn-primary"
                    disabled={updaterState.downloading}
                    onClick={() => {
                      void (async () => {
                        if (await downloadAndStageAlbertUpdate()) {
                          await armAlbertUpdateInstall();
                        }
                      })();
                    }}
                  >
                    <Download size={12} />
                    <span>
                      {updaterState.downloading
                        ? tx('Downloading...', 'Baixando...')
                        : tx('Download & stage update', 'Baixar e armar atualização')}
                    </span>
                  </button>
                </div>
              )}
            </div>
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
              Host JSX: {hostVersion ?? (inPremiere ? tx('not initialized', 'não inicializado') : 'standalone')} (
              {tx('exp.', 'esp.')} {EXPECTED_HOST_VERSION})
            </span>
            {hostJsxStamp && <span>stamp: {hostJsxStamp}</span>}
          </div>
        </div>
      </div>
    </div>
  );
};
