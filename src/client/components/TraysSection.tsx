import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  Pencil,
  Pin,
  Play,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import type { TrayInsertOptions, TrayItem } from '../../shared/types';
import { isNodeAvailable } from '../../node/fsBridge';
import { useAlbertStore } from '../state/useAlbertStore';
import { usePanelState } from '../state/usePanelState';
import { groupTrays, type TrayCardEntry } from '../platesModel';
import { useTrayImportMaintenance } from '../useTrayImportMaintenance';
import { useI18n } from '../useI18n';
import { PmSelect } from './PremiereMenu';
import { TrayThumb } from './TrayThumb';
import { isNativeAssetDragReady, writePlaceholderDrag } from '../workspace/assetDragBridge';
import { blockHtml5DragProps, formatDurationFromTicks, trayKindLabel } from './TraysSubView';

const NO_FOLDER_OVERRIDES: Record<string, string> = {};

export interface TraysSectionProps {
  /** The Plates search box: it filters the Trays too. */
  query: string;
  isVisibleInWorkspace?: boolean;
}

/**
 * Everything about Trays, inside the Plates panel: capture the timeline into a Tray, save imports automatically, keep
 * them in profiles, and use each one (insert, apply its effects, keep the effects as a plate, edit, pin, duplicate,
 * delete). The Trays show as cards with their preview, in folders you can arrange yourself.
 */
export const TraysSection: React.FC<TraysSectionProps> = ({ query, isVisibleInWorkspace = true }) => {
  const { lang, tx } = useI18n();
  const scope = useAlbertStore((s) => s.traysScope);
  const projectPath = useAlbertStore((s) => s.traysProjectPath);
  const profiles = useAlbertStore((s) => s.traysProfiles);
  const activeProfileId = useAlbertStore((s) => s.activeTraysProfileId);
  const trays = useAlbertStore((s) => s.traysItems);
  const busy = useAlbertStore((s) => s.traysBusy);
  const status = useAlbertStore((s) => s.traysStatus);
  const warning = useAlbertStore((s) => s.traysWarning);
  const error = useAlbertStore((s) => s.traysError);
  const valetStatus = useAlbertStore((s) => s.valetStatus);
  const valetWarning = useAlbertStore((s) => s.valetWarning);
  const valetError = useAlbertStore((s) => s.valetError);
  // Checked on each render: the native module may finish loading after the panel.
  const canDrag = Boolean(useAlbertStore((s) => s.config.bricksEnabled)) || isNativeAssetDragReady();
  const withAudio = useAlbertStore((s) => s.config.includeAudioOnInsert);
  const updateConfig = useAlbertStore((s) => s.updateConfig);
  const folderOverrides = useAlbertStore((s) => s.config.trayEffectFolders) ?? NO_FOLDER_OVERRIDES;
  const assetWatch = useAlbertStore((s) => s.assetWatch);

  const refreshTrays = useAlbertStore((s) => s.refreshTrays);
  const setTraysScope = useAlbertStore((s) => s.setTraysScope);
  const setActiveTraysProfile = useAlbertStore((s) => s.setActiveTraysProfile);
  const createTraysProfile = useAlbertStore((s) => s.createTraysProfile);
  const deleteTraysProfile = useAlbertStore((s) => s.deleteTraysProfile);
  const importTraysProfileFromFile = useAlbertStore((s) => s.importTraysProfileFromFile);
  const exportTraysProfileToFile = useAlbertStore((s) => s.exportTraysProfileToFile);
  const captureTrayFromTimeline = useAlbertStore((s) => s.captureTrayFromTimeline);
  const startAssetWatch = useAlbertStore((s) => s.startAssetWatch);
  const stopAssetWatch = useAlbertStore((s) => s.stopAssetWatch);
  const insertTrayItem = useAlbertStore((s) => s.insertTrayItem);
  const updateTrayItem = useAlbertStore((s) => s.updateTrayItem);
  const duplicateTrayItem = useAlbertStore((s) => s.duplicateTrayItem);
  const deleteTrayItem = useAlbertStore((s) => s.deleteTrayItem);
  const clearTraysFeedback = useAlbertStore((s) => s.clearTraysFeedback);
  const clearValetFeedback = useAlbertStore((s) => s.clearValetFeedback);
  const prepareTrayBricksDrag = useAlbertStore((s) => s.prepareTrayBricksDrag);
  const finishTrayBricksDrop = useAlbertStore((s) => s.finishTrayBricksDrop);
  const openValetSlotEditor = useAlbertStore((s) => s.openValetSlotEditor);
  const addPlateFromComponents = useAlbertStore((s) => s.addPlateFromComponents);
  const setTrayEffectFolder = useAlbertStore((s) => s.setTrayEffectFolder);
  useTrayImportMaintenance();

  const [collapsedSection, setCollapsedSection] = usePanelState<boolean>('plates.traysCollapsed', false);
  const [watchRemoveAfter, setWatchRemoveAfter] = usePanelState<boolean>('trays.watchRemoveAfter', false);
  // Tray folders can hold dozens of entries (imports), so they start closed; a search opens them
  const [openFolders, setOpenFolders] = usePanelState<Record<string, boolean>>('plates.openTrayFolders', {});
  const [expandedOptionsIds, setExpandedOptionsIds] = usePanelState<Record<string, boolean>>('trays.expandedOptionsIds', {});
  const [captureName, setCaptureName] = useState('');
  const [captureFolder, setCaptureFolder] = useState(() => tx('General', 'Geral'));
  const [creatingProfile, setCreatingProfile] = useState(false);
  const [newProfileName, setNewProfileName] = useState('');
  const [editingTrayId, setEditingTrayId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editFolder, setEditFolder] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [moveTo, setMoveTo] = useState('');
  const [width, setWidth] = useState(0);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const importFileInputRef = useRef<HTMLInputElement | null>(null);
  const dragGhostRef = useRef<HTMLDivElement | null>(null);
  const activeDragRef = useRef<{ tray: TrayItem; tempBricksPath: string | null; droppedInsideAlbert: boolean } | null>(null);

  // the width classes the Trays styles hang on (the Valet sets the same ones on itself)
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return undefined;
    const sync = (w?: number) => {
      const next = Math.round(w ?? (el.clientWidth || el.getBoundingClientRect().width));
      setWidth((prev) => (prev === next ? prev : next));
    };
    sync();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) sync(entry.contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [isVisibleInWorkspace]);

  // the Trays on disk can change behind the panel's back (another window, an import): look again when it comes back
  useEffect(() => {
    if (!isVisibleInWorkspace || typeof window === 'undefined' || typeof document === 'undefined') return undefined;
    void refreshTrays();
    const onFocus = () => void refreshTrays();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refreshTrays();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [isVisibleInWorkspace, refreshTrays]);

  // a Tray dragged onto the Premiere timeline is placed by the host; dropped on Albert itself it places nothing
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const onDrop = () => {
      if (activeDragRef.current) activeDragRef.current.droppedInsideAlbert = true;
    };
    document.addEventListener('drop', onDrop, true);
    return () => {
      document.removeEventListener('drop', onDrop, true);
      const pending = activeDragRef.current;
      activeDragRef.current = null;
      if (pending?.tempBricksPath) {
        void finishTrayBricksDrop({ tray: pending.tray, tempBricksPath: pending.tempBricksPath, droppedInsideAlbert: true }).catch(() => {});
      }
    };
  }, [finishTrayBricksDrop]);

  const groups = useMemo(() => groupTrays(trays, query, folderOverrides), [trays, query, folderOverrides]);
  const allGroups = useMemo(() => groupTrays(trays, '', folderOverrides), [trays, folderOverrides]);
  const total = allGroups.reduce((n, g) => n + g.entries.length, 0);
  const shown = groups.reduce((n, g) => n + g.entries.length, 0);
  const folderNames = allGroups.map((g) => g.folder);
  const needsProject = scope === 'project' && !projectPath;
  const isProtectedProfile = profiles.length <= 1 || !activeProfileId || activeProfileId === 'default-trays' || activeProfileId === 'project-trays';

  const handleCapture = async () => {
    const res = await captureTrayFromTimeline({
      name: captureName.trim() || undefined,
      folder: captureFolder.trim() || tx('General', 'Geral'),
      includeEffects: true,
    });
    if (res) setCaptureName('');
  };

  const handleImportProfileClick = () => {
    const g = typeof globalThis !== 'undefined' ? (globalThis as unknown as { cep?: { fs?: { showOpenDialogEx?: unknown } }; __adobe_cep__?: unknown }) : undefined;
    const canUseNativeDialog = Boolean(g?.cep?.fs?.showOpenDialogEx || g?.__adobe_cep__);
    if (isNodeAvailable() && canUseNativeDialog) {
      void importTraysProfileFromFile();
      return;
    }
    if (importFileInputRef.current) {
      importFileInputRef.current.value = '';
      importFileInputRef.current.click();
    }
  };

  const handleBrowserFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const inputEl = e.currentTarget;
    const file = inputEl.files?.[0];
    inputEl.value = '';
    if (!file) return;
    if (typeof FileReader === 'undefined') {
      void importTraysProfileFromFile(undefined, '');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => void importTraysProfileFromFile(undefined, typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => {
      useAlbertStore.setState({
        traysError: tx('Failed to read the selected .json file in the browser.', 'Falha ao ler o arquivo .json selecionado no navegador.'),
        traysStatus: null,
        traysWarning: null,
      });
    };
    reader.readAsText(file);
  };

  const handleCreateProfileSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProfileName.trim()) return;
    createTraysProfile(newProfileName.trim());
    setNewProfileName('');
    setCreatingProfile(false);
  };

  const startEdit = (tray: TrayItem) => {
    setEditingTrayId(tray.id);
    setEditName(tray.name);
    setEditFolder(tray.folder || '');
  };
  const saveEdit = (e: React.FormEvent, tray: TrayItem) => {
    e.preventDefault();
    const cleanName = editName.trim();
    if (!cleanName) return;
    updateTrayItem({ ...tray, name: cleanName, folder: editFolder.trim(), updatedAt: new Date().toISOString() });
    setEditingTrayId(null);
  };

  const handleOptionChange = (tray: TrayItem, patch: Partial<TrayInsertOptions>) => {
    updateTrayItem({ ...tray, defaultInsertOptions: { ...tray.defaultInsertOptions, ...patch }, updatedAt: new Date().toISOString() });
  };

  const pinToValet = (tray: TrayItem) =>
    openValetSlotEditor({
      prefillSlot: {
        label: tray.name.slice(0, 18),
        iconType: 'lucide',
        iconValue: 'Archive',
        action: { kind: 'tray', trayId: tray.id, mode: tray.defaultInsertOptions.action },
      },
    });

  const handleDragStart = (e: React.DragEvent, tray: TrayItem) => {
    e.stopPropagation();
    if (!canDrag || busy || editingTrayId === tray.id) {
      e.preventDefault();
      return;
    }
    const tempBricksPath = prepareTrayBricksDrag(tray);
    if (!tempBricksPath) {
      e.preventDefault();
      return;
    }
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'copy';
      writePlaceholderDrag(e.dataTransfer, tempBricksPath);
      e.dataTransfer.dropEffect = 'copy';
    }
    if (dragGhostRef.current && e.dataTransfer?.setDragImage) {
      dragGhostRef.current.textContent = tray.name || 'Tray';
      e.dataTransfer.setDragImage(dragGhostRef.current, 10, 10);
    }
    activeDragRef.current = { tray, tempBricksPath, droppedInsideAlbert: false };
  };
  const handleDragEnd = () => {
    const current = activeDragRef.current;
    activeDragRef.current = null;
    if (!current) return;
    void finishTrayBricksDrop({ tray: current.tray, tempBricksPath: current.tempBricksPath, droppedInsideAlbert: current.droppedInsideAlbert }).catch(() => {});
  };

  const toggleSelected = (id: string) => setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const toggleFolderSelected = (entries: TrayCardEntry[]) => {
    const ids = entries.map((e) => e.tray.id);
    setSelectedIds((prev) => (ids.every((id) => prev.includes(id)) ? prev.filter((id) => !ids.includes(id)) : [...new Set([...prev, ...ids])]));
  };
  const moveSelectedTo = (folder: string | null) => {
    const name = (folder ?? '').trim();
    setTrayEffectFolder(selectedIds, name || null);
    if (name) setOpenFolders((prev) => ({ ...prev, [name]: true })); // show where they went
    setSelectedIds([]);
    setMoveTo('');
  };

  const classes = ['valet-panel', 'trays-embedded', width > 0 && width < 440 ? 'is-narrow' : '', width > 0 && width < 310 ? 'is-compact' : '']
    .filter(Boolean)
    .join(' ');

  const feedback = (kind: 'error' | 'warn' | 'ok', text: string, onClose: () => void, closeLabel: string, closeLabelPt: string) => (
    <div className={`valet-feedback ${kind}`} role={kind === 'ok' ? undefined : kind === 'error' ? 'alert' : 'status'}>
      <span className="valet-feedback-text">{text}</span>
      <button type="button" className="valet-feedback-close" onClick={onClose} aria-label={tx(closeLabel, closeLabelPt)} title={tx('Close', 'Fechar')}>
        <X size={12} />
      </button>
    </div>
  );

  return (
    <section className="plates-section" aria-label={tx('Trays', 'Trays')}>
      <header className="plates-section-head">
        <button
          type="button"
          className="plates-section-toggle"
          aria-expanded={!collapsedSection}
          onClick={() => setCollapsedSection((v) => !v)}
        >
          {collapsedSection ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
          <span className="plates-section-title">
            {tx('Trays', 'Trays')} ({shown === total ? total : `${shown}/${total}`})
          </span>
        </button>
        <label
          className="toggle-label trays-with-audio"
          title={tx('Insert and drag Trays with their sound', 'Inserir e arrastar os Trays com o som deles')}
        >
          <input type="checkbox" checked={withAudio} onChange={(e) => updateConfig({ includeAudioOnInsert: e.target.checked })} />
          <span>{tx('With Audio', 'Com Áudio')}</span>
        </label>
      </header>

      {!collapsedSection && (
        <div ref={rootRef} className={classes}>
          <div className="trays-section-body" {...blockHtml5DragProps}>
            <input ref={importFileInputRef} type="file" accept=".json,application/json" style={{ display: 'none' }} onChange={handleBrowserFileSelected} />
            <div ref={dragGhostRef} className="effects-drag-ghost" aria-hidden="true" />

            <div className="trays-top-row">
              <div className="trays-scope-toggle" role="group" aria-label={tx('Trays scope', 'Escopo de Trays')}>
                <button type="button" className={`trays-pill-btn ${scope === 'general' ? 'active' : ''}`} onClick={() => void setTraysScope('general')}>
                  {tx('General', 'Geral')}
                </button>
                <button type="button" className={`trays-pill-btn ${scope === 'project' ? 'active' : ''}`} onClick={() => void setTraysScope('project')}>
                  {tx('Project', 'Projeto')}
                </button>
              </div>
              <div className="trays-profile-row">
                <PmSelect
                  className="valet-select"
                  aria-label={tx('Trays profile', 'Perfil de Trays')}
                  value={activeProfileId}
                  onChange={(e) => setActiveTraysProfile(e.target.value)}
                  disabled={profiles.length === 0}
                >
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.items.length})
                    </option>
                  ))}
                </PmSelect>
                <button type="button" className="icon-btn" title={tx('Refresh Trays and project', 'Atualizar Trays e projeto')} aria-label={tx('Refresh Trays and project', 'Atualizar Trays e projeto')} onClick={() => void refreshTrays()}>
                  <RefreshCw size={12} />
                </button>
                <button type="button" className="icon-btn" title={tx('Create new Trays profile', 'Criar novo perfil de Trays')} aria-label={tx('Create new Trays profile', 'Criar novo perfil de Trays')} onClick={() => setCreatingProfile((v) => !v)}>
                  <Plus size={12} />
                </button>
                <button type="button" className="icon-btn" title={tx('Import Trays Profile (.json)', 'Importar Perfil de Trays (.json)')} aria-label={tx('Import Trays Profile (.json)', 'Importar Perfil de Trays (.json)')} onClick={handleImportProfileClick}>
                  <Upload size={12} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  title={tx('Export Trays Profile (.json)', 'Exportar Perfil de Trays (.json)')}
                  aria-label={tx('Export Trays Profile (.json)', 'Exportar Perfil de Trays (.json)')}
                  disabled={!activeProfileId}
                  onClick={() => {
                    if (activeProfileId) exportTraysProfileToFile(activeProfileId);
                  }}
                >
                  <Download size={12} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  title={tx('Delete selected Trays profile', 'Excluir perfil de Trays selecionado')}
                  aria-label={tx('Delete selected Trays profile', 'Excluir perfil de Trays selecionado')}
                  disabled={isProtectedProfile}
                  onClick={() => {
                    if (!isProtectedProfile) deleteTraysProfile(activeProfileId);
                  }}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            </div>

            {creatingProfile && (
              <form className="trays-inline-form" onSubmit={handleCreateProfileSubmit}>
                <input
                  type="text"
                  className="valet-input"
                  placeholder={tx('New Trays profile name...', 'Nome do novo perfil de Trays...')}
                  value={newProfileName}
                  onChange={(e) => setNewProfileName(e.target.value)}
                />
                <button type="submit" className="valet-btn-primary" disabled={!newProfileName.trim()}>
                  {tx('Create', 'Criar')}
                </button>
              </form>
            )}

            {needsProject ? (
              <div className="trays-empty-banner">
                {tx(
                  'Save the `.prproj` project in Premiere Pro to store and share Trays in the project folder.',
                  'Salve o projeto `.prproj` no Premiere Pro para armazenar e compartilhar Trays na pasta do projeto.',
                )}
              </div>
            ) : (
              <>
                <div className="trays-capture-bar">
                  <input type="text" className="valet-input" placeholder={tx('Tray name (optional)', 'Nome do Tray (opcional)')} value={captureName} onChange={(e) => setCaptureName(e.target.value)} />
                  <input type="text" className="valet-input trays-folder-input" list="plates-tray-folder-options" placeholder={tx('Folder', 'Pasta')} value={captureFolder} onChange={(e) => setCaptureFolder(e.target.value)} />
                  <button type="button" className="valet-btn-primary" disabled={busy} onClick={() => void handleCapture()}>
                    <Archive size={12} />
                    <span>{tx('Capture Timeline Selection', 'Capturar Seleção da Timeline')}</span>
                  </button>
                </div>

                <div className="trays-watch-bar">
                  <button
                    type="button"
                    className={assetWatch.active ? 'valet-btn-primary' : 'valet-btn-secondary'}
                    title={tx(
                      'While on, every new clip that appears in the sequence is saved as a Tray named after it, grouped by type. Use it while importing assets one by one.',
                      'Enquanto ligado, cada clipe novo que aparece na sequência é salvo como Tray com o nome dele, agrupado por tipo. Use ao importar assets um a um.',
                    )}
                    onClick={() => (assetWatch.active ? stopAssetWatch() : void startAssetWatch({ removeAfter: watchRemoveAfter }))}
                  >
                    <Archive size={12} />
                    <span>{assetWatch.active ? tx('Stop saving imports', 'Parar de salvar importações') : tx('Save imports automatically', 'Salvar importações automaticamente')}</span>
                  </button>
                  <label className="toggle-label" title={tx('Remove each clip from the timeline after it is saved', 'Remover cada clipe da timeline depois de salvar')}>
                    <input type="checkbox" checked={watchRemoveAfter} disabled={assetWatch.active} onChange={(e) => setWatchRemoveAfter(e.target.checked)} />
                    <span>{tx('Remove after saving', 'Remover após salvar')}</span>
                  </label>
                  {(assetWatch.active || assetWatch.captured > 0 || assetWatch.skipped > 0 || assetWatch.failed > 0) && (
                    <span className="trays-watch-status">
                      {tx(
                        `${assetWatch.captured} saved · ${assetWatch.skipped} skipped · ${assetWatch.failed} failed`,
                        `${assetWatch.captured} salvos · ${assetWatch.skipped} ignorados · ${assetWatch.failed} falhas`,
                      )}
                      {assetWatch.message ? ` — ${assetWatch.message}` : ''}
                    </span>
                  )}
                </div>
              </>
            )}

            {valetError && feedback('error', valetError, clearValetFeedback, 'Close error', 'Fechar erro')}
            {error && feedback('error', error, clearTraysFeedback, 'Close error', 'Fechar erro')}
            {valetWarning && !valetError && feedback('warn', valetWarning, clearValetFeedback, 'Close warning', 'Fechar aviso')}
            {warning && !error && feedback('warn', warning, clearTraysFeedback, 'Close warning', 'Fechar aviso')}
            {valetStatus && !valetError && feedback('ok', valetStatus, clearValetFeedback, 'Close status', 'Fechar status')}
            {status && !error && feedback('ok', status, clearTraysFeedback, 'Close status', 'Fechar status')}

            {selectedIds.length > 0 && (
              <form
                className="plates-move-bar"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (moveTo.trim()) moveSelectedTo(moveTo);
                }}
              >
                <span className="plates-move-count">{tx(`${selectedIds.length} selected`, `${selectedIds.length} selecionado(s)`)}</span>
                <input
                  type="text"
                  className="prop-input"
                  list="plates-tray-folder-options"
                  value={moveTo}
                  placeholder={tx('Move to folder…', 'Mover para a pasta…')}
                  aria-label={tx('Folder to move the selected Trays to', 'Pasta para mover os Trays selecionados')}
                  onChange={(e) => setMoveTo(e.target.value)}
                />
                <button type="submit" className="btn-primary plates-move-btn" disabled={!moveTo.trim()}>
                  {tx('Move', 'Mover')}
                </button>
                <button type="button" className="plates-link" title={tx('Put them back in the folder they came with', 'Devolver à pasta de origem')} onClick={() => moveSelectedTo(null)}>
                  {tx('Original folder', 'Pasta original')}
                </button>
                <button type="button" className="icon-btn" aria-label={tx('Clear selection', 'Limpar seleção')} onClick={() => setSelectedIds([])}>
                  <X size={11} />
                </button>
              </form>
            )}

            {!needsProject &&
              (total === 0 ? (
                <div className="trays-empty-state">
                  {tx(
                    'No Trays in this profile. Select clips on the timeline and capture them.',
                    'Nenhum Tray neste perfil. Selecione clipes na timeline e capture.',
                  )}
                </div>
              ) : groups.length === 0 ? (
                <p className="plates-empty">{tx('No Tray matches this search.', 'Nenhum Tray corresponde à busca.')}</p>
              ) : (
                groups.map((group) => {
                  const isCollapsed = !query && !openFolders[group.folder];
                  return (
                    <div key={group.folder} className="plates-folder">
                      <div className="plates-folder-headrow">
                        <button
                          type="button"
                          className="plates-folder-head"
                          aria-expanded={!isCollapsed}
                          onClick={() => setOpenFolders((prev) => ({ ...prev, [group.folder]: !prev[group.folder] }))}
                        >
                          {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                          <span className="plates-folder-name" title={group.folder}>
                            {group.folder}
                          </span>
                          <span className="plates-folder-count">{group.entries.length}</span>
                        </button>
                        <button type="button" className="plates-link plates-folder-select" title={tx('Select every Tray in this folder', 'Selecionar todos os Trays desta pasta')} onClick={() => toggleFolderSelected(group.entries)}>
                          {group.entries.every((e) => selectedIds.includes(e.tray.id)) ? tx('Deselect', 'Desmarcar') : tx('Select all', 'Marcar todos')}
                        </button>
                      </div>
                      {!isCollapsed && (
                        <div className="plates-card-grid">
                          {group.entries.map((entry) => {
                            const tray = entry.tray;
                            const editing = editingTrayId === tray.id;
                            const expanded = Boolean(expandedOptionsIds[tray.id]);
                            return (
                              <React.Fragment key={tray.id}>
                                <TrayCard
                                  entry={entry}
                                  busy={busy}
                                  draggable={canDrag && !busy && !editing}
                                  selected={selectedIds.includes(tray.id)}
                                  optionsOpen={expanded}
                                  lang={lang}
                                  onToggleSelect={() => toggleSelected(tray.id)}
                                  onInsert={() => void insertTrayItem(tray, { action: 'insert' })}
                                  onApplyEffects={() => void insertTrayItem(tray, { action: 'apply' })}
                                  onSavePlate={() => entry.effects && addPlateFromComponents(tray.name, entry.effects.components)}
                                  onEdit={() => (editing ? setEditingTrayId(null) : startEdit(tray))}
                                  onPin={() => pinToValet(tray)}
                                  onDuplicate={() => duplicateTrayItem(tray.id)}
                                  onDelete={() => deleteTrayItem(tray.id)}
                                  onToggleOptions={() => setExpandedOptionsIds((prev) => ({ ...prev, [tray.id]: !prev[tray.id] }))}
                                  onDragStart={(e) => handleDragStart(e, tray)}
                                  onDragEnd={handleDragEnd}
                                />
                                {(editing || expanded) && (
                                  <div className="plates-card-extra">
                                    {editing && (
                                      <form className="tray-edit-form" onSubmit={(e) => saveEdit(e, tray)}>
                                        <input type="text" className="valet-input" placeholder={tx('Tray name', 'Nome do Tray')} aria-label={tx('Tray name', 'Nome do Tray')} value={editName} onChange={(e) => setEditName(e.target.value)} />
                                        <input type="text" className="valet-input trays-folder-input" list="plates-tray-folder-options" placeholder={tx('Folder', 'Pasta')} aria-label={tx('Tray folder', 'Pasta do Tray')} value={editFolder} onChange={(e) => setEditFolder(e.target.value)} />
                                        <button type="submit" className="icon-btn" title={tx('Save changes', 'Salvar alterações')} aria-label={tx('Save changes', 'Salvar alterações')} disabled={!editName.trim()}>
                                          <Check size={12} />
                                        </button>
                                        <button type="button" className="icon-btn" title={tx('Cancel editing', 'Cancelar edição')} aria-label={tx('Cancel editing', 'Cancelar edição')} onClick={() => setEditingTrayId(null)}>
                                          <X size={12} />
                                        </button>
                                      </form>
                                    )}
                                    {expanded && <TrayOptions tray={tray} onChange={(patch) => handleOptionChange(tray, patch)} />}
                                  </div>
                                )}
                              </React.Fragment>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })
              ))}
          </div>
          <datalist id="plates-tray-folder-options">
            {folderNames.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </div>
      )}
    </section>
  );
};

interface TrayCardProps {
  entry: TrayCardEntry;
  busy: boolean;
  draggable: boolean;
  selected: boolean;
  optionsOpen: boolean;
  lang: ReturnType<typeof useI18n>['lang'];
  onToggleSelect: () => void;
  onInsert: () => void;
  onApplyEffects: () => void;
  onSavePlate: () => void;
  onEdit: () => void;
  onPin: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onToggleOptions: () => void;
  onDragStart: (e: React.DragEvent) => void;
  onDragEnd: () => void;
}

/** One Tray as a Browse-style card: big preview (animated on hover), name below, and what you can do with it. */
const TrayCard: React.FC<TrayCardProps> = ({
  entry,
  busy,
  draggable,
  selected,
  optionsOpen,
  lang,
  onToggleSelect,
  onInsert,
  onApplyEffects,
  onSavePlate,
  onEdit,
  onPin,
  onDuplicate,
  onDelete,
  onToggleOptions,
  onDragStart,
  onDragEnd,
}) => {
  const { tx } = useI18n();
  const [hovered, setHovered] = useState(false);
  const tray = entry.tray;
  const kinds = Array.from(new Set(tray.clips.map((c) => c.kind)));
  const hasEffects = Boolean(entry.effects);
  const meta = `${tray.clips.length} ${tx('clip(s)', 'clipe(s)')} · ${tray.videoClipCount}V / ${tray.audioClipCount}A · ${formatDurationFromTicks(tray.totalDurationTicks)}`;
  const effectNames = entry.effects?.components.map((c) => c.displayName).join(' → ');
  const kindText = kinds.map((k) => trayKindLabel(k, lang)).join(', ');
  return (
    <div
      className={`plates-card${selected ? ' is-selected' : ''}`}
      onClick={onToggleSelect}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      draggable={draggable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDoubleClick={() => {
        if (!busy) onInsert();
      }}
      title={[
        tray.name,
        `${meta} · ${kindText}`,
        effectNames ? `${tx('Effects', 'Efeitos')}: ${effectNames}` : '',
        draggable
          ? tx('Double-click to insert, or drag it onto the timeline', 'Clique duplo insere; ou arraste para a timeline')
          : tx('Double-click to insert', 'Clique duplo insere'),
      ]
        .filter(Boolean)
        .join('\n')}
    >
      <div className="plates-card-thumb">
        <TrayThumb name={tray.name} poster={entry.poster} frames={entry.frames} fps={entry.fps} playing={hovered} emptyLabel={tx('No preview', 'Sem preview')} />
        {hasEffects && <span className="plates-card-badge">{entry.effects?.components.length} fx</span>}
        <input
          type="checkbox"
          className="plates-card-check"
          checked={selected}
          aria-label={tx(`Select ${tray.name}`, `Selecionar ${tray.name}`)}
          onClick={(e) => e.stopPropagation()}
          onChange={onToggleSelect}
        />
        <span className="plates-row-actions plates-card-corner" onClick={(e) => e.stopPropagation()}>
          <button type="button" className="plates-act" title={tx('Rename / edit folder', 'Renomear / editar pasta')} aria-label={tx(`Edit ${tray.name}`, `Editar ${tray.name}`)} onClick={onEdit}>
            <Pencil size={11} />
          </button>
          <button type="button" className="plates-act" title={tx('Pin this Tray to Valet', 'Fixar este Tray no Valet')} aria-label={tx(`Pin ${tray.name} to Valet`, `Fixar ${tray.name} no Valet`)} onClick={onPin}>
            <Pin size={11} />
          </button>
          <button type="button" className="plates-act" title={tx('Duplicate Tray', 'Duplicar Tray')} aria-label={tx(`Duplicate ${tray.name}`, `Duplicar ${tray.name}`)} onClick={onDuplicate}>
            <Copy size={11} />
          </button>
          <button type="button" className="plates-act" title={tx('Delete Tray', 'Excluir Tray')} aria-label={tx(`Delete ${tray.name}`, `Excluir ${tray.name}`)} onClick={onDelete}>
            <Trash2 size={11} />
          </button>
        </span>
      </div>
      <div className="plates-card-body">
        <span className="plates-card-name">{tray.name}</span>
      </div>
      <div className="plates-card-buttons" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="valet-btn-primary plates-card-insert" disabled={busy} title={tx('Insert on the timeline', 'Inserir na timeline')} aria-label={tx(`Insert ${tray.name}`, `Inserir ${tray.name}`)} onClick={onInsert}>
          <Play size={11} />
          <span>{tx('Insert', 'Inserir')}</span>
        </button>
        {hasEffects && (
          <>
            <button type="button" className="plates-act" disabled={busy} title={tx('Apply effects only', 'Aplicar só efeitos')} aria-label={tx(`Apply effects only of ${tray.name}`, `Aplicar só efeitos de ${tray.name}`)} onClick={onApplyEffects}>
              <Wand2 size={11} />
            </button>
            <button type="button" className="plates-act" title={tx('Save these effects as a plate', 'Salvar estes efeitos como plate')} aria-label={tx(`Save effects of ${tray.name} as a plate`, `Salvar efeitos de ${tray.name} como plate`)} onClick={onSavePlate}>
              <Plus size={11} />
            </button>
          </>
        )}
        <button
          type="button"
          className={`plates-act${optionsOpen ? ' is-on' : ''}`}
          title={tx('Insert options', 'Opções de inserção')}
          aria-label={tx(`Insert options of ${tray.name}`, `Opções de inserção de ${tray.name}`)}
          aria-expanded={optionsOpen}
          onClick={onToggleOptions}
        >
          <SlidersHorizontal size={11} />
          {optionsOpen ? <ChevronUp size={10} /> : <ChevronDown size={10} />}
        </button>
      </div>
    </div>
  );
};

/** How a Tray goes onto the timeline by default: where, how long, on which track, and what happens on a collision. */
const TrayOptions: React.FC<{ tray: TrayItem; onChange: (patch: Partial<TrayInsertOptions>) => void }> = ({ tray, onChange }) => {
  const { tx } = useI18n();
  const o = tray.defaultInsertOptions;
  return (
    <div className="tray-options-grid">
      <label className="tray-opt-field">
        <span>{tx('Align at', 'Alinhar em')}</span>
        <PmSelect className="valet-select" aria-label={tx('Align at', 'Alinhar em')} value={o.alignAt} onChange={(e) => onChange({ alignAt: e.target.value as TrayInsertOptions['alignAt'] })}>
          <option value="playhead">{tx('Playhead', 'Agulha (Playhead)')}</option>
          <option value="transition-cut">{tx('Nearest cut (Transition)', 'Corte mais próximo (Transição)')}</option>
          <option value="selection-start">{tx('Selection start', 'Início da Seleção')}</option>
          <option value="selection-center">{tx('Selection center', 'Centro da Seleção')}</option>
          <option value="saved-time">{tx('Saved original time', 'Tempo Original Salvo')}</option>
        </PmSelect>
      </label>
      <label className="tray-opt-field">
        <span>{tx('Duration', 'Duração')}</span>
        <PmSelect className="valet-select" aria-label={tx('Duration', 'Duração')} value={o.durationMode} onChange={(e) => onChange({ durationMode: e.target.value as TrayInsertOptions['durationMode'] })}>
          <option value="saved">{tx('Saved duration', 'Duração Salva')}</option>
          <option value="trim-to-selection">{tx('Trim to selection', 'Cortar pela Seleção')}</option>
        </PmSelect>
      </label>
      <label className="tray-opt-field">
        <span>{tx('Track', 'Trilha')}</span>
        <PmSelect className="valet-select" aria-label={tx('Track', 'Trilha')} value={o.trackPlacement} onChange={(e) => onChange({ trackPlacement: e.target.value as TrayInsertOptions['trackPlacement'] })}>
          <option value="relative">{tx('Relative to selection', 'Relativa à Seleção')}</option>
          <option value="top">{tx('Top (V+1 / A+1)', 'Topo (V+1 / A+1)')}</option>
          <option value="first-free">{tx('First free space', 'Primeiro Espaço Livre')}</option>
        </PmSelect>
      </label>
      <label className="tray-opt-field">
        <span>{tx('Collision', 'Colisão')}</span>
        <PmSelect className="valet-select" aria-label={tx('Collision', 'Colisão')} value={o.collisionMode} onChange={(e) => onChange({ collisionMode: e.target.value as TrayInsertOptions['collisionMode'] })}>
          <option value="stack-up">{tx('Stack tracks (Stack-up)', 'Subir Trilhas (Stack-up)')}</option>
          <option value="overwrite">{tx('Overwrite on target', 'Sobrescrever no Alvo')}</option>
        </PmSelect>
      </label>
    </div>
  );
};
