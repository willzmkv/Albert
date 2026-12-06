import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ChevronDown,
  ChevronUp,
  Copy,
  GripVertical,
  Pin,
  Play,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { TICKS_PER_SECOND } from '../../shared/curvesMath';
import type {
  TrayClipKind,
  TrayInsertOptions,
  TrayItem,
} from '../../shared/types';
import { useAlbertStore } from '../state/useAlbertStore';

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

function trayKindLabel(kind: TrayClipKind): string {
  if (kind === 'adjustment') return 'Ajuste';
  if (kind === 'solid') return 'Sólido';
  if (kind === 'mogrt') return 'MOGRT';
  if (kind === 'nested') return 'Nest';
  if (kind === 'still') return 'Imagem';
  if (kind === 'audio') return 'Áudio';
  return 'Vídeo';
}

export const TraysSubView: React.FC = () => {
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

  const setTraysScope = useAlbertStore((s) => s.setTraysScope);
  const setActiveTraysProfile = useAlbertStore((s) => s.setActiveTraysProfile);
  const createTraysProfile = useAlbertStore((s) => s.createTraysProfile);
  const captureTrayFromTimeline = useAlbertStore((s) => s.captureTrayFromTimeline);
  const insertTrayItem = useAlbertStore((s) => s.insertTrayItem);
  const updateTrayItem = useAlbertStore((s) => s.updateTrayItem);
  const duplicateTrayItem = useAlbertStore((s) => s.duplicateTrayItem);
  const deleteTrayItem = useAlbertStore((s) => s.deleteTrayItem);
  const clearTraysFeedback = useAlbertStore((s) => s.clearTraysFeedback);
  const prepareTrayBricksDrag = useAlbertStore((s) => s.prepareTrayBricksDrag);
  const finishTrayBricksDrop = useAlbertStore((s) => s.finishTrayBricksDrop);
  const openValetSlotEditor = useAlbertStore((s) => s.openValetSlotEditor);

  const [searchText, setSearchText] = useState('');
  const [selectedFolder, setSelectedFolder] = useState<string>('ALL');
  const [captureName, setCaptureName] = useState('');
  const [captureFolder, setCaptureFolder] = useState('Geral');
  const [creatingProfile, setCreatingProfile] = useState(false);
  const [newProfileName, setNewProfileName] = useState('');
  const [expandedOptionsIds, setExpandedOptionsIds] = useState<Record<string, boolean>>({});

  const activeDragRef = useRef<{
    tray: TrayItem;
    tempBricksPath: string | null;
    droppedInsideAlbert: boolean;
  } | null>(null);
  const dragGhostRef = useRef<HTMLDivElement | null>(null);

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
      folder: captureFolder.trim() || 'Geral',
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
    if (!bricksEnabled || busy) {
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

  return (
    <div className="trays-subview" {...blockHtml5DragProps}>
      <div ref={dragGhostRef} className="effects-drag-ghost" aria-hidden="true" />
      <div className="trays-top-row">
        <div className="trays-scope-toggle" role="group" aria-label="Escopo de Trays">
          <button
            type="button"
            className={`trays-pill-btn ${scope === 'general' ? 'active' : ''}`}
            onClick={() => void setTraysScope('general')}
            {...blockHtml5DragProps}
          >
            Geral
          </button>
          <button
            type="button"
            className={`trays-pill-btn ${scope === 'project' ? 'active' : ''}`}
            onClick={() => void setTraysScope('project')}
            {...blockHtml5DragProps}
          >
            Projeto
          </button>
        </div>

        <div className="trays-profile-row">
          <select
            className="valet-select"
            aria-label="Perfil de Trays"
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
          </select>
          <button
            type="button"
            className="icon-btn"
            title="Criar novo perfil de Trays"
            onClick={() => setCreatingProfile((v) => !v)}
            {...blockHtml5DragProps}
          >
            <Plus size={12} />
          </button>
        </div>
      </div>

      {creatingProfile && (
        <div className="trays-inline-form">
          <input
            type="text"
            className="valet-input"
            placeholder="Nome do novo perfil de Trays..."
            value={newProfileName}
            onChange={(e) => setNewProfileName(e.target.value)}
            {...blockHtml5DragProps}
          />
          <button
            type="button"
            className="valet-btn-primary"
            onClick={() => {
              if (!newProfileName.trim()) return;
              createTraysProfile(newProfileName.trim());
              setNewProfileName('');
              setCreatingProfile(false);
            }}
            {...blockHtml5DragProps}
          >
            Criar
          </button>
        </div>
      )}

      {scope === 'project' && !projectPath ? (
        <div className="trays-empty-banner">
          Salve o projeto `.prproj` no Premiere Pro para armazenar e compartilhar Trays na pasta do projeto.
        </div>
      ) : (
        <>
          <div className="trays-capture-bar">
            <input
              type="text"
              className="valet-input"
              placeholder="Nome do Tray (opcional)"
              value={captureName}
              onChange={(e) => setCaptureName(e.target.value)}
              {...blockHtml5DragProps}
            />
            <input
              type="text"
              className="valet-input trays-folder-input"
              placeholder="Pasta"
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
              <span>Capturar Seleção da Timeline</span>
            </button>
          </div>

          <div className="trays-filter-bar">
            <div className="trays-search-wrap">
              <Search size={12} />
              <input
                type="text"
                className="trays-search-input"
                placeholder="Buscar Trays ou clipes..."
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
                    {folder === 'ALL' ? 'Todas' : folder}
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
            aria-label="Fechar erro"
            title="Fechar"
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
            aria-label="Fechar aviso"
            title="Fechar"
            {...blockHtml5DragProps}
          >
            <X size={12} />
          </button>
        </div>
      )}
      {status && !error && <div className="valet-feedback ok">{status}</div>}

      <div className="trays-list">
        {filteredItems.length === 0 ? (
          <div className="trays-empty-state">
            Nenhum Tray neste perfil. Selecione clipes na timeline e clique em{' '}
            <strong>Capturar Seleção da Timeline</strong>.
          </div>
        ) : (
          filteredItems.map((tray) => {
            const expanded = Boolean(expandedOptionsIds[tray.id]);
            const uniqueKinds = Array.from(new Set(tray.clips.map((c) => c.kind)));
            const isTransitionCut = tray.defaultInsertOptions.alignAt === 'transition-cut';
            return (
              <article
                key={tray.id}
                className={`tray-card${bricksEnabled && !busy ? ' is-draggable' : ''}`}
                draggable={bricksEnabled && !busy}
                onDragStart={(e) => handleTrayDragStart(e, tray)}
                onDragEnd={handleTrayDragEnd}
                title={
                  bricksEnabled
                    ? 'Arraste este Tray para uma trilha ou corte na timeline do Premiere'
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
                      title="Fixar este Tray no Valet"
                      onClick={() => handlePinTrayToValet(tray)}
                      {...blockHtml5DragProps}
                    >
                      <Pin size={12} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      title="Duplicar Tray"
                      onClick={() => duplicateTrayItem(tray.id)}
                      {...blockHtml5DragProps}
                    >
                      <Copy size={12} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      title="Excluir Tray"
                      onClick={() => deleteTrayItem(tray.id)}
                      {...blockHtml5DragProps}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>

                <div className="tray-card-meta">
                  <span>
                    {tray.clips.length} clipe(s) · {tray.videoClipCount}V / {tray.audioClipCount}A ·{' '}
                    {formatDurationFromTicks(tray.totalDurationTicks)}
                  </span>
                  <div className="tray-kind-badges">
                    {isTransitionCut && (
                      <span
                        className="tray-kind-badge is-transition-cut"
                        title="Alinha automaticamente no corte mais próximo (Transição)"
                      >
                        Corte
                      </span>
                    )}
                    {uniqueKinds.map((kind) => (
                      <span key={kind} className="tray-kind-badge">
                        {trayKindLabel(kind)}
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
                    <span>Inserir</span>
                  </button>
                  <button
                    type="button"
                    className="valet-btn-secondary"
                    disabled={busy}
                    onClick={() => void insertTrayItem(tray, { action: 'apply' })}
                    {...blockHtml5DragProps}
                  >
                    <Wand2 size={11} />
                    <span>Aplicar só efeitos</span>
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
                    <span>Opções</span>
                    {expanded ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                  </button>
                </div>

                {expanded && (
                  <div className="tray-options-grid" {...blockHtml5DragProps}>
                    <label className="tray-opt-field">
                      <span>Alinhar em</span>
                      <select
                        className="valet-select"
                        value={tray.defaultInsertOptions.alignAt}
                        onChange={(e) =>
                          handleOptionChange(tray, {
                            alignAt: e.target.value as TrayInsertOptions['alignAt'],
                          })
                        }
                        {...blockHtml5DragProps}
                      >
                        <option value="playhead">Agulha (Playhead)</option>
                        <option value="transition-cut">Corte mais próximo (Transição)</option>
                        <option value="selection-start">Início da Seleção</option>
                        <option value="selection-center">Centro da Seleção</option>
                        <option value="saved-time">Tempo Original Salvo</option>
                      </select>
                    </label>

                    <label className="tray-opt-field">
                      <span>Duração</span>
                      <select
                        className="valet-select"
                        value={tray.defaultInsertOptions.durationMode}
                        onChange={(e) =>
                          handleOptionChange(tray, {
                            durationMode: e.target.value as TrayInsertOptions['durationMode'],
                          })
                        }
                        {...blockHtml5DragProps}
                      >
                        <option value="saved">Duração Salva</option>
                        <option value="trim-to-selection">Cortar pela Seleção</option>
                      </select>
                    </label>

                    <label className="tray-opt-field">
                      <span>Trilha</span>
                      <select
                        className="valet-select"
                        value={tray.defaultInsertOptions.trackPlacement}
                        onChange={(e) =>
                          handleOptionChange(tray, {
                            trackPlacement: e.target.value as TrayInsertOptions['trackPlacement'],
                          })
                        }
                        {...blockHtml5DragProps}
                      >
                        <option value="relative">Relativa à Seleção</option>
                        <option value="top">Topo (V+1 / A+1)</option>
                        <option value="first-free">Primeiro Espaço Livre</option>
                      </select>
                    </label>

                    <label className="tray-opt-field">
                      <span>Colisão</span>
                      <select
                        className="valet-select"
                        value={tray.defaultInsertOptions.collisionMode}
                        onChange={(e) =>
                          handleOptionChange(tray, {
                            collisionMode: e.target.value as TrayInsertOptions['collisionMode'],
                          })
                        }
                        {...blockHtml5DragProps}
                      >
                        <option value="stack-up">Subir Trilhas (Stack-up)</option>
                        <option value="overwrite">Sobrescrever no Alvo</option>
                      </select>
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
