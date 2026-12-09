import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  GripVertical,
  Pencil,
  Pin,
  Play,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { TICKS_PER_SECOND } from '../../shared/curvesMath';
import type {
  AlbertLanguage,
  TrayClipKind,
  TrayInsertOptions,
  TrayItem,
} from '../../shared/types';
import { isNodeAvailable } from '../../node/fsBridge';
import { useAlbertStore } from '../state/useAlbertStore';
import { usePanelState } from '../state/usePanelState';
import { pickLocale, useI18n } from '../useI18n';
import { PmSelect } from './PremiereMenu';

const blockHtml5DragProps = {
  draggable: false as const,
  onDragStart: (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  },
};

function formatDurationFromTicks(ticksStr: string): string {
  const num = Number(ticksStr);
  if (!Number.isFinite(num) || num <= 0) return '0.0s';
  const sec = num / TICKS_PER_SECOND;
  return sec >= 60
    ? `${Math.floor(sec / 60)}m ${Math.round(sec % 60)}s`
    : `${sec.toFixed(sec >= 10 ? 1 : 2)}s`;
}

function trayKindLabel(kind: TrayClipKind, language?: AlbertLanguage): string {
  if (kind === 'adjustment') return pickLocale(language, 'Adjustment', 'Ajuste');
  if (kind === 'solid') return pickLocale(language, 'Solid', 'Sólido');
  if (kind === 'mogrt') return 'MOGRT';
  if (kind === 'nested') return 'Nest';
  if (kind === 'still') return pickLocale(language, 'Image', 'Imagem');
  if (kind === 'audio') return pickLocale(language, 'Audio', 'Áudio');
  return pickLocale(language, 'Video', 'Vídeo');
}

export const TraysSubView: React.FC<{ isVisibleInWorkspace?: boolean }> = ({
  isVisibleInWorkspace = true,
}) => {
  const { lang, isPt, tx } = useI18n();
  const scope = useAlbertStore((s) => s.traysScope);
  const projectPath = useAlbertStore((s) => s.traysProjectPath);
  const profiles = useAlbertStore((s) => s.traysProfiles);
  const activeProfileId = useAlbertStore((s) => s.activeTraysProfileId);
  const items = useAlbertStore((s) => s.traysItems);
  const busy = useAlbertStore((s) => s.traysBusy);
  const status = useAlbertStore((s) => s.traysStatus);
  const warning = useAlbertStore((s) => s.traysWarning);
  const error = useAlbertStore((s) => s.traysError);
  const bricksEnabled = useAlbertStore((s) => s.config.bricksEnabled);

  const refreshTrays = useAlbertStore((s) => s.refreshTrays);
  const setTraysScope = useAlbertStore((s) => s.setTraysScope);
  const setActiveTraysProfile = useAlbertStore((s) => s.setActiveTraysProfile);
  const createTraysProfile = useAlbertStore((s) => s.createTraysProfile);
  const deleteTraysProfile = useAlbertStore((s) => s.deleteTraysProfile);
  const importTraysProfileFromFile = useAlbertStore((s) => s.importTraysProfileFromFile);
  const exportTraysProfileToFile = useAlbertStore((s) => s.exportTraysProfileToFile);
  const captureTrayFromTimeline = useAlbertStore((s) => s.captureTrayFromTimeline);
  const assetWatch = useAlbertStore((s) => s.assetWatch);
  const startAssetWatch = useAlbertStore((s) => s.startAssetWatch);
  const stopAssetWatch = useAlbertStore((s) => s.stopAssetWatch);
  const repairAssetTrays = useAlbertStore((s) => s.repairAssetTrays);
  const repairedOnceRef = useRef(false);
  // Once per panel session, after the trays are loaded: fix names and folders of earlier imports.
  useEffect(() => {
    if (repairedOnceRef.current || items.length === 0) return;
    repairedOnceRef.current = true;
    repairAssetTrays();
  }, [items.length, repairAssetTrays]);
  const [watchRemoveAfter, setWatchRemoveAfter] = usePanelState<boolean>('trays.watchRemoveAfter', false);
  const insertTrayItem = useAlbertStore((s) => s.insertTrayItem);
  const updateTrayItem = useAlbertStore((s) => s.updateTrayItem);
  const duplicateTrayItem = useAlbertStore((s) => s.duplicateTrayItem);
  const deleteTrayItem = useAlbertStore((s) => s.deleteTrayItem);
  const clearTraysFeedback = useAlbertStore((s) => s.clearTraysFeedback);
  const prepareTrayBricksDrag = useAlbertStore((s) => s.prepareTrayBricksDrag);
  const finishTrayBricksDrop = useAlbertStore((s) => s.finishTrayBricksDrop);
  const openValetSlotEditor = useAlbertStore((s) => s.openValetSlotEditor);

  const [searchText, setSearchText] = usePanelState('trays.searchText', '');
  const [selectedFolder, setSelectedFolder] = usePanelState<string>('trays.selectedFolder', 'ALL');
  const [captureName, setCaptureName] = useState('');
  const [captureFolder, setCaptureFolder] = useState(() =>
    pickLocale(useAlbertStore.getState().config.language, 'General', 'Geral'),
  );
  const [creatingProfile, setCreatingProfile] = useState(false);
  const [newProfileName, setNewProfileName] = useState('');
  const [expandedOptionsIds, setExpandedOptionsIds] = usePanelState<Record<string, boolean>>(
    'trays.expandedOptionsIds',
    {},
  );
  const [editingTrayId, setEditingTrayId] = useState<string | null>(null);
  const [editTrayName, setEditTrayName] = useState('');
  const [editTrayFolder, setEditTrayFolder] = useState('');

  const importFileInputRef = useRef<HTMLInputElement | null>(null);
  const activeDragRef = useRef<{
    tray: TrayItem;
    tempBricksPath: string | null;
    droppedInsideAlbert: boolean;
  } | null>(null);
  const dragGhostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isVisibleInWorkspace || typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }
    const onFocusRefresh = () => {
      void refreshTrays();
    };
    const onVisibilityRefresh = () => {
      if (document.visibilityState === 'visible') {
        void refreshTrays();
      }
    };
    window.addEventListener('focus', onFocusRefresh);
    document.addEventListener('visibilitychange', onVisibilityRefresh);
    return () => {
      window.removeEventListener('focus', onFocusRefresh);
      document.removeEventListener('visibilitychange', onVisibilityRefresh);
    };
  }, [isVisibleInWorkspace, refreshTrays]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleDocumentDrop = () => {
      if (activeDragRef.current) {
        activeDragRef.current.droppedInsideAlbert = true;
      }
    };
    document.addEventListener('drop', handleDocumentDrop, true);
    return () => {
      document.removeEventListener('drop', handleDocumentDrop, true);
      const pending = activeDragRef.current;
      activeDragRef.current = null;
      if (pending?.tempBricksPath) {
        void finishTrayBricksDrop({
          tray: pending.tray,
          tempBricksPath: pending.tempBricksPath,
          droppedInsideAlbert: true,
        }).catch(() => {});
      }
    };
  }, [finishTrayBricksDrop]);

  const folders = useMemo(() => {
    const set = new Set<string>();
    for (const it of items) {
      if (it.folder?.trim()) set.add(it.folder.trim());
    }
    return ['ALL', ...Array.from(set).sort((a, b) => a.localeCompare(b))];
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return items.filter((item) => {
      if (selectedFolder !== 'ALL' && item.folder !== selectedFolder) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.folder.toLowerCase().includes(q) ||
        item.clips.some((c) => c.clipName.toLowerCase().includes(q))
      );
    });
  }, [items, searchText, selectedFolder]);

  const handleCapture = async () => {
    const res = await captureTrayFromTimeline({
      name: captureName.trim() || undefined,
      folder: captureFolder.trim() || tx('General', 'Geral'),
      includeEffects: true,
    });
    if (res) {
      setCaptureName('');
    }
  };

  const handleOptionChange = (
    item: TrayItem,
    patch: Partial<TrayInsertOptions>,
  ) => {
    updateTrayItem({
      ...item,
      defaultInsertOptions: {
        ...item.defaultInsertOptions,
        ...patch,
      },
      updatedAt: new Date().toISOString(),
    });
  };

  const handlePinTrayToValet = (tray: TrayItem) => {
    openValetSlotEditor({
      prefillSlot: {
        label: tray.name.slice(0, 18),
        iconType: 'lucide',
        iconValue: 'Archive',
        action: {
          kind: 'tray',
          trayId: tray.id,
          mode: tray.defaultInsertOptions.action,
        },
      },
    });
  };

  const handleTrayDragStart = (e: React.DragEvent, tray: TrayItem) => {
    e.stopPropagation();
    if (!bricksEnabled || busy || editingTrayId === tray.id) {
      e.preventDefault();
      return;
    }
    const tempBricksPath = prepareTrayBricksDrag(tray);
    if (!tempBricksPath) {
      e.preventDefault();
      return;
    }
    if (e.dataTransfer?.setData) {
      e.dataTransfer.setData('com.adobe.cep.dnd.file.0', tempBricksPath);
      e.dataTransfer.effectAllowed = 'copy';
      e.dataTransfer.dropEffect = 'copy';
    }
    if (dragGhostRef.current && e.dataTransfer?.setDragImage) {
      dragGhostRef.current.textContent = tray.name || 'Tray';
      e.dataTransfer.setDragImage(dragGhostRef.current, 10, 10);
    }
    activeDragRef.current = {
      tray,
      tempBricksPath,
      droppedInsideAlbert: false,
    };
  };

  const handleTrayDragEnd = () => {
    const current = activeDragRef.current;
    activeDragRef.current = null;
    if (!current) return;
    void finishTrayBricksDrop({
      tray: current.tray,
      tempBricksPath: current.tempBricksPath,
      droppedInsideAlbert: current.droppedInsideAlbert,
    }).catch(() => {});
  };

  const isProtectedProfile =
    profiles.length <= 1 ||
    !activeProfileId ||
    activeProfileId === 'default-trays' ||
    activeProfileId === 'project-trays';

  const handleImportProfileClick = () => {
    const g =
      typeof globalThis !== 'undefined'
        ? (globalThis as unknown as {
            cep?: { fs?: { showOpenDialogEx?: unknown } };
            __adobe_cep__?: unknown;
          })
        : undefined;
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
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      void importTraysProfileFromFile(undefined, text);
    };
    reader.onerror = () => {
      useAlbertStore.setState({
        traysError: tx(
          'Failed to read the selected .json file in the browser.',
          'Falha ao ler o arquivo .json selecionado no navegador.',
        ),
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

  const startEditTray = (tray: TrayItem) => {
    setEditingTrayId(tray.id);
    setEditTrayName(tray.name);
    setEditTrayFolder(tray.folder || '');
  };

  const handleSaveEditTray = (e: React.FormEvent, tray: TrayItem) => {
    e.preventDefault();
    const cleanName = editTrayName.trim();
    if (!cleanName) return;
    updateTrayItem({
      ...tray,
      name: cleanName,
      folder: editTrayFolder.trim(),
      updatedAt: new Date().toISOString(),
    });
    setEditingTrayId(null);
  };

  return (
    <div className="trays-subview" {...blockHtml5DragProps}>
      <input
        ref={importFileInputRef}
        type="file"
        accept=".json,application/json"
        style={{ display: 'none' }}
        onChange={handleBrowserFileSelected}
      />
      <div ref={dragGhostRef} className="effects-drag-ghost" aria-hidden="true" />
      <div className="trays-top-row">
        <div
          className="trays-scope-toggle"
          role="group"
          aria-label={tx('Trays scope', 'Escopo de Trays')}
        >
          <button
            type="button"
            className={`trays-pill-btn ${scope === 'general' ? 'active' : ''}`}
            onClick={() => void setTraysScope('general')}
            {...blockHtml5DragProps}
          >
            {tx('General', 'Geral')}
          </button>
          <button
            type="button"
            className={`trays-pill-btn ${scope === 'project' ? 'active' : ''}`}
            onClick={() => void setTraysScope('project')}
            {...blockHtml5DragProps}
          >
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
            {...blockHtml5DragProps}
          >
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.items.length})
              </option>
            ))}
          </PmSelect>
          <button
            type="button"
            className="icon-btn"
            title={tx('Refresh Trays and project', 'Atualizar Trays e projeto')}
            aria-label={tx('Refresh Trays and project', 'Atualizar Trays e projeto')}
            onClick={() => void refreshTrays()}
            {...blockHtml5DragProps}
          >
            <RefreshCw size={12} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title={tx('Create new Trays profile', 'Criar novo perfil de Trays')}
            aria-label={tx('Create new Trays profile', 'Criar novo perfil de Trays')}
            onClick={() => setCreatingProfile((v) => !v)}
            {...blockHtml5DragProps}
          >
            <Plus size={12} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title={tx('Import Trays Profile (.json)', 'Importar Perfil de Trays (.json)')}
            aria-label={tx('Import Trays Profile (.json)', 'Importar Perfil de Trays (.json)')}
            onClick={handleImportProfileClick}
            {...blockHtml5DragProps}
          >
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
            {...blockHtml5DragProps}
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
            {...blockHtml5DragProps}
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
            {...blockHtml5DragProps}
          />
          <button
            type="submit"
            className="valet-btn-primary"
            disabled={!newProfileName.trim()}
            {...blockHtml5DragProps}
          >
            {tx('Create', 'Criar')}
          </button>
        </form>
      )}

      {scope === 'project' && !projectPath ? (
        <div className="trays-empty-banner">
          {tx(
            'Save the `.prproj` project in Premiere Pro to store and share Trays in the project folder.',
            'Salve o projeto `.prproj` no Premiere Pro para armazenar e compartilhar Trays na pasta do projeto.',
          )}
        </div>
      ) : (
        <>
          <div className="trays-capture-bar">
            <input
              type="text"
              className="valet-input"
              placeholder={tx('Tray name (optional)', 'Nome do Tray (opcional)')}
              value={captureName}
              onChange={(e) => setCaptureName(e.target.value)}
              {...blockHtml5DragProps}
            />
            <input
              type="text"
              className="valet-input trays-folder-input"
              placeholder={tx('Folder', 'Pasta')}
              value={captureFolder}
              onChange={(e) => setCaptureFolder(e.target.value)}
              {...blockHtml5DragProps}
            />
            <button
              type="button"
              className="valet-btn-primary"
              disabled={busy}
              onClick={() => void handleCapture()}
              {...blockHtml5DragProps}
            >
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
              {...blockHtml5DragProps}
            >
              <Archive size={12} />
              <span>
                {assetWatch.active
                  ? tx('Stop saving imports', 'Parar de salvar importações')
                  : tx('Save imports automatically', 'Salvar importações automaticamente')}
              </span>
            </button>
            <label className="toggle-label" title={tx('Remove each clip from the timeline after it is saved', 'Remover cada clipe da timeline depois de salvar')}>
              <input
                type="checkbox"
                checked={watchRemoveAfter}
                disabled={assetWatch.active}
                onChange={(e) => setWatchRemoveAfter(e.target.checked)}
              />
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

          <div className="trays-filter-bar">
            <div className="trays-search-wrap">
              <Search size={12} />
              <input
                type="text"
                className="trays-search-input"
                placeholder={tx('Search Trays or clips...', 'Buscar Trays ou clipes...')}
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                {...blockHtml5DragProps}
              />
            </div>
            {folders.length > 2 && (
              <div className="trays-folder-pills">
                {folders.map((folder) => (
                  <button
                    key={folder}
                    type="button"
                    className={`trays-folder-chip ${selectedFolder === folder ? 'active' : ''}`}
                    onClick={() => setSelectedFolder(folder)}
                    {...blockHtml5DragProps}
                  >
                    {folder === 'ALL' ? tx('All', 'Todas') : folder}
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {error && (
        <div className="valet-feedback error" role="alert">
          <span className="valet-feedback-text">{error}</span>
          <button
            type="button"
            className="valet-feedback-close"
            onClick={clearTraysFeedback}
            aria-label={tx('Close error', 'Fechar erro')}
            title={tx('Close', 'Fechar')}
            {...blockHtml5DragProps}
          >
            <X size={12} />
          </button>
        </div>
      )}
      {warning && !error && (
        <div className="valet-feedback warn" role="status">
          <span className="valet-feedback-text">{warning}</span>
          <button
            type="button"
            className="valet-feedback-close"
            onClick={clearTraysFeedback}
            aria-label={tx('Close warning', 'Fechar aviso')}
            title={tx('Close', 'Fechar')}
            {...blockHtml5DragProps}
          >
            <X size={12} />
          </button>
        </div>
      )}
      {status && !error && (
        <div className="valet-feedback ok">
          <span className="valet-feedback-text">{status}</span>
          <button
            type="button"
            className="valet-feedback-close"
            onClick={clearTraysFeedback}
            aria-label={tx('Close status', 'Fechar status')}
            title={tx('Close', 'Fechar')}
            {...blockHtml5DragProps}
          >
            <X size={12} />
          </button>
        </div>
      )}

      <div className="trays-list">
        {filteredItems.length === 0 ? (
          <div className="trays-empty-state">
            {isPt ? (
              <>
                Nenhum Tray neste perfil. Selecione clipes na timeline e clique em{' '}
                <strong>Capturar Seleção da Timeline</strong>.
              </>
            ) : (
              <>
                No Trays in this profile. Select clips on the timeline and click{' '}
                <strong>Capture Timeline Selection</strong>.
              </>
            )}
          </div>
        ) : (
          filteredItems.map((tray) => {
            const expanded = Boolean(expandedOptionsIds[tray.id]);
            const uniqueKinds = Array.from(new Set(tray.clips.map((c) => c.kind)));
            const isTransitionCut = tray.defaultInsertOptions.alignAt === 'transition-cut';
            return (
              <article
                key={tray.id}
                className={`tray-card${bricksEnabled && !busy && editingTrayId !== tray.id ? ' is-draggable' : ''}`}
                draggable={bricksEnabled && !busy && editingTrayId !== tray.id}
                onDragStart={(e) => handleTrayDragStart(e, tray)}
                onDragEnd={handleTrayDragEnd}
                title={
                  bricksEnabled
                    ? tx(
                        'Drag this Tray onto a track or cut on the Premiere timeline',
                        'Arraste este Tray para uma trilha ou corte na timeline do Premiere',
                      )
                    : undefined
                }
              >
                <div className="tray-card-head">
                  <div className="tray-card-title-wrap">
                    {bricksEnabled && (
                      <span className="tray-card-grip" aria-hidden="true">
                        <GripVertical size={12} />
                      </span>
                    )}
                    <span className="tray-card-name">{tray.name}</span>
                    {tray.folder && <span className="tray-folder-tag">{tray.folder}</span>}
                  </div>
                  <div className="tray-card-head-actions">
                    <button
                      type="button"
                      className="icon-btn"
                      title={tx('Rename / edit folder', 'Renomear / editar pasta')}
                      aria-label={tx('Rename / edit folder', 'Renomear / editar pasta')}
                      onClick={() =>
                        editingTrayId === tray.id ? setEditingTrayId(null) : startEditTray(tray)
                      }
                      {...blockHtml5DragProps}
                    >
                      <Pencil size={12} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      title={tx('Pin this Tray to Valet', 'Fixar este Tray no Valet')}
                      aria-label={tx('Pin this Tray to Valet', 'Fixar este Tray no Valet')}
                      onClick={() => handlePinTrayToValet(tray)}
                      {...blockHtml5DragProps}
                    >
                      <Pin size={12} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      title={tx('Duplicate Tray', 'Duplicar Tray')}
                      aria-label={tx('Duplicate Tray', 'Duplicar Tray')}
                      onClick={() => duplicateTrayItem(tray.id)}
                      {...blockHtml5DragProps}
                    >
                      <Copy size={12} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      title={tx('Delete Tray', 'Excluir Tray')}
                      aria-label={tx('Delete Tray', 'Excluir Tray')}
                      onClick={() => deleteTrayItem(tray.id)}
                      {...blockHtml5DragProps}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                {editingTrayId === tray.id && (
                  <form
                    className="tray-edit-form"
                    onSubmit={(e) => handleSaveEditTray(e, tray)}
                    {...blockHtml5DragProps}
                  >
                    <input
                      type="text"
                      className="valet-input"
                      placeholder={tx('Tray name', 'Nome do Tray')}
                      value={editTrayName}
                      onChange={(e) => setEditTrayName(e.target.value)}
                      {...blockHtml5DragProps}
                    />
                    <input
                      type="text"
                      className="valet-input trays-folder-input"
                      placeholder={tx('Folder', 'Pasta')}
                      value={editTrayFolder}
                      onChange={(e) => setEditTrayFolder(e.target.value)}
                      {...blockHtml5DragProps}
                    />
                    <button
                      type="submit"
                      className="icon-btn"
                      title={tx('Save changes', 'Salvar alterações')}
                      aria-label={tx('Save changes', 'Salvar alterações')}
                      disabled={!editTrayName.trim()}
                      {...blockHtml5DragProps}
                    >
                      <Check size={12} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      title={tx('Cancel editing', 'Cancelar edição')}
                      aria-label={tx('Cancel editing', 'Cancelar edição')}
                      onClick={() => setEditingTrayId(null)}
                      {...blockHtml5DragProps}
                    >
                      <X size={12} />
                    </button>
                  </form>
                )}

                <div className="tray-card-meta">
                  <span>
                    {tray.clips.length} {tx('clip(s)', 'clipe(s)')} · {tray.videoClipCount}V /{' '}
                    {tray.audioClipCount}A · {formatDurationFromTicks(tray.totalDurationTicks)}
                  </span>
                  <div className="tray-kind-badges">
                    {isTransitionCut && (
                      <span
                        className="tray-kind-badge is-transition-cut"
                        title={tx(
                          'Automatically aligns to the nearest cut (Transition)',
                          'Alinha automaticamente no corte mais próximo (Transição)',
                        )}
                      >
                        {tx('Cut', 'Corte')}
                      </span>
                    )}
                    {uniqueKinds.map((kind) => (
                      <span key={kind} className="tray-kind-badge">
                        {trayKindLabel(kind, lang)}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="tray-card-actions">
                  <button
                    type="button"
                    className="valet-btn-primary"
                    disabled={busy}
                    onClick={() => void insertTrayItem(tray, { action: 'insert' })}
                    {...blockHtml5DragProps}
                  >
                    <Play size={11} />
                    <span>{tx('Insert', 'Inserir')}</span>
                  </button>
                  <button
                    type="button"
                    className="valet-btn-secondary"
                    disabled={busy}
                    onClick={() => void insertTrayItem(tray, { action: 'apply' })}
                    {...blockHtml5DragProps}
                  >
                    <Wand2 size={11} />
                    <span>{tx('Apply effects only', 'Aplicar só efeitos')}</span>
                  </button>
                  <button
                    type="button"
                    className="trays-opts-toggle"
                    onClick={() =>
                      setExpandedOptionsIds((prev) => ({ ...prev, [tray.id]: !prev[tray.id] }))
                    }
                    {...blockHtml5DragProps}
                  >
                    <SlidersHorizontal size={11} />
                    <span>{tx('Options', 'Opções')}</span>
                    {expanded ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                  </button>
                </div>

                {expanded && (
                  <div className="tray-options-grid" {...blockHtml5DragProps}>
                    <label className="tray-opt-field">
                      <span>{tx('Align at', 'Alinhar em')}</span>
                      <PmSelect
                        className="valet-select"
                        value={tray.defaultInsertOptions.alignAt}
                        onChange={(e) =>
                          handleOptionChange(tray, {
                            alignAt: e.target.value as TrayInsertOptions['alignAt'],
                          })
                        }
                        {...blockHtml5DragProps}
                      >
                        <option value="playhead">{tx('Playhead', 'Agulha (Playhead)')}</option>
                        <option value="transition-cut">
                          {tx('Nearest cut (Transition)', 'Corte mais próximo (Transição)')}
                        </option>
                        <option value="selection-start">
                          {tx('Selection start', 'Início da Seleção')}
                        </option>
                        <option value="selection-center">
                          {tx('Selection center', 'Centro da Seleção')}
                        </option>
                        <option value="saved-time">
                          {tx('Saved original time', 'Tempo Original Salvo')}
                        </option>
                      </PmSelect>
                    </label>

                    <label className="tray-opt-field">
                      <span>{tx('Duration', 'Duração')}</span>
                      <PmSelect
                        className="valet-select"
                        value={tray.defaultInsertOptions.durationMode}
                        onChange={(e) =>
                          handleOptionChange(tray, {
                            durationMode: e.target.value as TrayInsertOptions['durationMode'],
                          })
                        }
                        {...blockHtml5DragProps}
                      >
                        <option value="saved">{tx('Saved duration', 'Duração Salva')}</option>
                        <option value="trim-to-selection">
                          {tx('Trim to selection', 'Cortar pela Seleção')}
                        </option>
                      </PmSelect>
                    </label>

                    <label className="tray-opt-field">
                      <span>{tx('Track', 'Trilha')}</span>
                      <PmSelect
                        className="valet-select"
                        value={tray.defaultInsertOptions.trackPlacement}
                        onChange={(e) =>
                          handleOptionChange(tray, {
                            trackPlacement: e.target.value as TrayInsertOptions['trackPlacement'],
                          })
                        }
                        {...blockHtml5DragProps}
                      >
                        <option value="relative">
                          {tx('Relative to selection', 'Relativa à Seleção')}
                        </option>
                        <option value="top">{tx('Top (V+1 / A+1)', 'Topo (V+1 / A+1)')}</option>
                        <option value="first-free">
                          {tx('First free space', 'Primeiro Espaço Livre')}
                        </option>
                      </PmSelect>
                    </label>

                    <label className="tray-opt-field">
                      <span>{tx('Collision', 'Colisão')}</span>
                      <PmSelect
                        className="valet-select"
                        value={tray.defaultInsertOptions.collisionMode}
                        onChange={(e) =>
                          handleOptionChange(tray, {
                            collisionMode: e.target.value as TrayInsertOptions['collisionMode'],
                          })
                        }
                        {...blockHtml5DragProps}
                      >
                        <option value="stack-up">
                          {tx('Stack tracks (Stack-up)', 'Subir Trilhas (Stack-up)')}
                        </option>
                        <option value="overwrite">
                          {tx('Overwrite on target', 'Sobrescrever no Alvo')}
                        </option>
                      </PmSelect>
                    </label>
                  </div>
                )}
              </article>
            );
          })
        )}
      </div>
    </div>
  );
};
