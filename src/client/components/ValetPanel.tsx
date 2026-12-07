import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Download,
  Edit3,
  Grid,
  Pencil,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { ValetButtonDef, ValetModifierPage } from '../../shared/types';
import { isNodeAvailable } from '../../node/fsBridge';
import { useAlbertStore } from '../state/useAlbertStore';
import { TraysSubView } from './TraysSubView';
import { getValetSlotTitle, renderValetSlotVisual } from './valetIcons';
import { useI18n } from '../useI18n';

const blockHtml5DragProps = {
  draggable: false as const,
  onDragStart: (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  },
};

export const ValetPanel: React.FC<{ isVisibleInWorkspace?: boolean }> = ({
  isVisibleInWorkspace = true,
}) => {
  const { lang, tx } = useI18n();
  const valetProfiles = useAlbertStore((s) => s.valetProfiles);
  const activeProfileId = useAlbertStore((s) => s.activeValetProfileId);
  const subView = useAlbertStore((s) => s.valetSubView);
  const editMode = useAlbertStore((s) => s.valetEditMode);
  const valetBusy = useAlbertStore((s) => s.valetBusy);
  const valetStatus = useAlbertStore((s) => s.valetStatus);
  const valetWarning = useAlbertStore((s) => s.valetWarning);
  const valetError = useAlbertStore((s) => s.valetError);

  const setValetSubView = useAlbertStore((s) => s.setValetSubView);
  const setValetEditMode = useAlbertStore((s) => s.setValetEditMode);
  const loadValetProfiles = useAlbertStore((s) => s.loadValetProfiles);
  const setActiveValetProfile = useAlbertStore((s) => s.setActiveValetProfile);
  const createValetProfile = useAlbertStore((s) => s.createValetProfile);
  const setValetProfileColumns = useAlbertStore((s) => s.setValetProfileColumns);
  const removeValetButton = useAlbertStore((s) => s.removeValetButton);
  const reorderValetButtons = useAlbertStore((s) => s.reorderValetButtons);
  const importValetProfileFromFile = useAlbertStore((s) => s.importValetProfileFromFile);
  const exportValetProfileToFile = useAlbertStore((s) => s.exportValetProfileToFile);
  const clearValetFeedback = useAlbertStore((s) => s.clearValetFeedback);
  const openValetSlotEditor = useAlbertStore((s) => s.openValetSlotEditor);
  const runValetSlotAction = useAlbertStore((s) => s.runValetSlotAction);
  const refreshTrays = useAlbertStore((s) => s.refreshTrays);

  const [modifier, setModifier] = useState<ValetModifierPage>('normal');
  const [creatingProfile, setCreatingProfile] = useState(false);
  const [newProfileName, setNewProfileName] = useState('');
  const [panelSize, setPanelSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  const panelRef = useRef<HTMLDivElement | null>(null);
  const importFileInputRef = useRef<HTMLInputElement | null>(null);
  const tileElsRef = useRef<Map<string, HTMLElement>>(new Map());
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!isVisibleInWorkspace) return;
    loadValetProfiles();
    if (subView === 'trays') {
      void refreshTrays();
    }
  }, [isVisibleInWorkspace, subView, loadValetProfiles, refreshTrays]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncModifier = (e: KeyboardEvent) => {
      if (e.altKey) setModifier('alt');
      else if (e.shiftKey) setModifier('shift');
      else setModifier('normal');
    };
    const clearModifier = () => setModifier('normal');
    window.addEventListener('keydown', syncModifier);
    window.addEventListener('keyup', syncModifier);
    window.addEventListener('blur', clearModifier);
    return () => {
      window.removeEventListener('keydown', syncModifier);
      window.removeEventListener('keyup', syncModifier);
      window.removeEventListener('blur', clearModifier);
    };
  }, []);

  useEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    const syncSize = (w?: number, h?: number) => {
      const rect = el.getBoundingClientRect();
      const nextW = Math.round(w ?? (el.clientWidth || rect.width));
      const nextH = Math.round(h ?? (el.clientHeight || rect.height));
      setPanelSize((prev) =>
        prev.width === nextW && prev.height === nextH ? prev : { width: nextW, height: nextH },
      );
    };
    syncSize();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        syncSize(entry.contentRect.width, entry.contentRect.height);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [isVisibleInWorkspace]);

  useEffect(() => () => dragCleanupRef.current?.(), []);

  const activeProfile = useMemo(
    () => valetProfiles.find((p) => p.id === activeProfileId) ?? valetProfiles[0] ?? null,
    [valetProfiles, activeProfileId],
  );

  const buttons = useMemo(
    () =>
      activeProfile
        ? [...activeProfile.buttons].sort((a, b) => a.order - b.order)
        : [],
    [activeProfile],
  );

  const resolveDisplaySlot = (btn: ValetButtonDef) => {
    if (modifier === 'alt' && btn.alt) {
      return { slot: btn.alt, pageUsed: 'alt' as const };
    }
    if (modifier === 'shift' && btn.shift) {
      return { slot: btn.shift, pageUsed: 'shift' as const };
    }
    return { slot: btn.normal, pageUsed: 'normal' as const };
  };

  const handleTilePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    btn: ValetButtonDef,
  ) => {
    if (!editMode || e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('button')) return;

    e.preventDefault();
    dragCleanupRef.current?.();
    const startX = e.clientX;
    const startY = e.clientY;
    let started = false;
    let currentOver: string | null = btn.id;

    const findHoverId = (cx: number, cy: number): string | null => {
      for (const [id, tileEl] of tileElsRef.current.entries()) {
        const r = tileEl.getBoundingClientRect();
        if (cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom) {
          return id;
        }
      }
      return null;
    };

    const onMove = (ev: PointerEvent) => {
      const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY);
      if (!started && dist > 4) {
        started = true;
        setDraggingId(btn.id);
      }
      if (started) {
        currentOver = findHoverId(ev.clientX, ev.clientY) ?? currentOver;
        setDragOverId(currentOver);
      }
    };

    const onUp = () => {
      cleanup();
      if (started && currentOver && currentOver !== btn.id) {
        const ids = buttons.map((b) => b.id);
        const fromIdx = ids.indexOf(btn.id);
        const toIdx = ids.indexOf(currentOver);
        if (fromIdx >= 0 && toIdx >= 0) {
          const nextIds = [...ids];
          nextIds.splice(fromIdx, 1);
          nextIds.splice(toIdx, 0, btn.id);
          reorderValetButtons(nextIds);
        }
      }
      setDraggingId(null);
      setDragOverId(null);
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      dragCleanupRef.current = null;
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const isRibbon = panelSize.height > 0 && panelSize.height <= 115;
  const isNarrow = panelSize.width > 0 && panelSize.width < 440;
  const isCompact = panelSize.width > 0 && panelSize.width < 310;

  const savedColumns = activeProfile?.columns ?? 0;
  const minComfortTilePx = 56;
  const gridGapPx = 6;
  const bodyPadPx = 16;
  const effectiveColumns =
    !isRibbon && savedColumns > 0
      ? panelSize.width > 0 &&
        panelSize.width < savedColumns * (minComfortTilePx + gridGapPx) + bodyPadPx - gridGapPx
        ? Math.min(
            savedColumns,
            Math.max(
              1,
              Math.floor(
                (panelSize.width - bodyPadPx + gridGapPx) / (minComfortTilePx + gridGapPx),
              ),
            ),
          )
        : savedColumns
      : 0;

  const gridStyle: React.CSSProperties | undefined =
    !isRibbon && effectiveColumns > 0
      ? { gridTemplateColumns: `repeat(${effectiveColumns}, minmax(0, 1fr))` }
      : undefined;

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
      void importValetProfileFromFile();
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
      void importValetProfileFromFile(undefined, '');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      void importValetProfileFromFile(undefined, text);
    };
    reader.onerror = () => {
      useAlbertStore.setState({
        valetError: tx(
          'Failed to read the selected .json file in the browser.',
          'Falha ao ler o arquivo .json selecionado no navegador.',
        ),
        valetStatus: null,
        valetWarning: null,
      });
    };
    reader.readAsText(file);
  };

  const handleCreateProfileSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProfileName.trim()) return;
    createValetProfile(newProfileName.trim(), {
      copyFromProfileId: activeProfile?.id,
    });
    setNewProfileName('');
    setCreatingProfile(false);
  };

  const panelClasses = [
    'valet-panel',
    isRibbon ? 'is-ribbon' : '',
    isNarrow ? 'is-narrow' : '',
    isCompact ? 'is-compact' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div ref={panelRef} className={panelClasses} {...blockHtml5DragProps}>
      <input
        ref={importFileInputRef}
        type="file"
        accept=".json,application/json"
        style={{ display: 'none' }}
        onChange={handleBrowserFileSelected}
      />
      <header className="valet-toolbar">
        <div className="valet-subview-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={subView === 'buttons'}
            className={`valet-subtab ${subView === 'buttons' ? 'active' : ''}`}
            onClick={() => setValetSubView('buttons')}
            {...blockHtml5DragProps}
          >
            <Grid size={12} />
            <span>{tx('Buttons', 'Botões')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subView === 'trays'}
            className={`valet-subtab ${subView === 'trays' ? 'active' : ''}`}
            onClick={() => setValetSubView('trays')}
            {...blockHtml5DragProps}
          >
            <Archive size={12} />
            <span>Trays</span>
          </button>
        </div>

        {subView === 'buttons' && (
          <div className="valet-toolbar-controls">
            {modifier !== 'normal' && (
              <span className={`valet-mod-badge mod-${modifier}`}>
                {modifier === 'alt' ? 'ALT' : 'SHIFT'}
              </span>
            )}

            <select
              className="valet-select valet-profile-select"
              aria-label={tx('Valet profile', 'Perfil do Valet')}
              value={activeProfile?.id ?? ''}
              onChange={(e) => setActiveValetProfile(e.target.value)}
              {...blockHtml5DragProps}
            >
              {valetProfiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>

            <select
              className="valet-select valet-cols-select"
              title={tx('Grid columns', 'Colunas da grade')}
              aria-label={tx('Grid columns', 'Colunas da grade')}
              value={activeProfile?.columns ?? 0}
              onChange={(e) => {
                if (!activeProfile) return;
                setValetProfileColumns(activeProfile.id, Number(e.target.value) || 0);
              }}
              {...blockHtml5DragProps}
            >
              <option value={0}>Auto</option>
              {[2, 3, 4, 5, 6, 8].map((n) => (
                <option key={n} value={n}>
                  {n} col
                </option>
              ))}
            </select>

            <button
              type="button"
              className="icon-btn"
              title={tx('New Valet Profile', 'Novo Perfil Valet')}
              aria-label={tx('New Valet Profile', 'Novo Perfil Valet')}
              onClick={() => setCreatingProfile((v) => !v)}
              {...blockHtml5DragProps}
            >
              <Plus size={12} />
            </button>

            <button
              type="button"
              className="icon-btn"
              title={tx('Import Valet Profile (.json)', 'Importar Perfil Valet (.json)')}
              aria-label={tx('Import Valet Profile (.json)', 'Importar Perfil Valet (.json)')}
              onClick={handleImportProfileClick}
              {...blockHtml5DragProps}
            >
              <Upload size={12} />
            </button>

            <button
              type="button"
              className="icon-btn"
              title={tx('Export Valet Profile (.json)', 'Exportar Perfil Valet (.json)')}
              aria-label={tx('Export Valet Profile (.json)', 'Exportar Perfil Valet (.json)')}
              disabled={!activeProfile}
              onClick={() => {
                if (activeProfile) exportValetProfileToFile(activeProfile.id);
              }}
              {...blockHtml5DragProps}
            >
              <Download size={12} />
            </button>

            <button
              type="button"
              className="valet-btn-secondary"
              onClick={() => openValetSlotEditor()}
              {...blockHtml5DragProps}
            >
              <Plus size={12} />
              <span>{tx('Button', 'Botão')}</span>
            </button>

            <button
              type="button"
              className={`icon-btn ${editMode ? 'active' : ''}`}
              title={tx('Edit / Reorder buttons mode', 'Modo Editar / Reordenar botões')}
              aria-label={tx('Edit / Reorder buttons mode', 'Modo Editar / Reordenar botões')}
              onClick={() => setValetEditMode(!editMode)}
              {...blockHtml5DragProps}
            >
              <Edit3 size={12} />
            </button>
          </div>
        )}
      </header>

      {subView === 'buttons' && creatingProfile && (
        <form className="trays-inline-form" onSubmit={handleCreateProfileSubmit} style={{ padding: '6px 8px 0' }}>
          <input
            type="text"
            className="valet-input"
            placeholder={tx('New Valet profile name...', 'Nome do novo perfil Valet...')}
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

      {subView === 'trays' && (valetError || valetWarning || valetStatus) && (
        <div style={{ padding: '6px 8px 0', display: 'flex', flexDirection: 'column', gap: 4, flexShrink: 0 }}>
          {valetError && (
            <div className="valet-feedback error" role="alert">
              <span className="valet-feedback-text">{valetError}</span>
              <button
                type="button"
                className="valet-feedback-close"
                onClick={clearValetFeedback}
                aria-label={tx('Close error', 'Fechar erro')}
                title={tx('Close', 'Fechar')}
                {...blockHtml5DragProps}
              >
                <X size={12} />
              </button>
            </div>
          )}
          {valetWarning && !valetError && (
            <div className="valet-feedback warn" role="status">
              <span className="valet-feedback-text">{valetWarning}</span>
              <button
                type="button"
                className="valet-feedback-close"
                onClick={clearValetFeedback}
                aria-label={tx('Close warning', 'Fechar aviso')}
                title={tx('Close', 'Fechar')}
                {...blockHtml5DragProps}
              >
                <X size={12} />
              </button>
            </div>
          )}
          {valetStatus && !valetError && (
            <div className="valet-feedback ok">
              <span className="valet-feedback-text">{valetStatus}</span>
              <button
                type="button"
                className="valet-feedback-close"
                onClick={clearValetFeedback}
                aria-label={tx('Close warning', 'Fechar aviso')}
                title={tx('Close', 'Fechar')}
                {...blockHtml5DragProps}
              >
                <X size={12} />
              </button>
            </div>
          )}
        </div>
      )}

      {subView === 'buttons' ? (
        <div className="valet-buttons-body">
          {valetError && (
            <div className="valet-feedback error" role="alert">
              <span className="valet-feedback-text">{valetError}</span>
              <button
                type="button"
                className="valet-feedback-close"
                onClick={clearValetFeedback}
                aria-label={tx('Close error', 'Fechar erro')}
                title={tx('Close', 'Fechar')}
                {...blockHtml5DragProps}
              >
                <X size={12} />
              </button>
            </div>
          )}
          {valetWarning && !valetError && (
            <div className="valet-feedback warn" role="status">
              <span className="valet-feedback-text">{valetWarning}</span>
              <button
                type="button"
                className="valet-feedback-close"
                onClick={clearValetFeedback}
                aria-label={tx('Close warning', 'Fechar aviso')}
                title={tx('Close', 'Fechar')}
                {...blockHtml5DragProps}
              >
                <X size={12} />
              </button>
            </div>
          )}
          {valetStatus && !valetError && !isRibbon && (
            <div className="valet-feedback ok">
              <span className="valet-feedback-text">{valetStatus}</span>
              <button
                type="button"
                className="valet-feedback-close"
                onClick={clearValetFeedback}
                aria-label={tx('Close status', 'Fechar status')}
                title={tx('Close', 'Fechar')}
                {...blockHtml5DragProps}
              >
                <X size={12} />
              </button>
            </div>
          )}

          <div
            className={isRibbon ? 'valet-grid-ribbon' : 'valet-grid'}
            style={gridStyle}
          >
            {buttons.map((btn) => {
              const { slot, pageUsed } = resolveDisplaySlot(btn);
              const titleText = getValetSlotTitle(slot, lang);
              const tooltip = [
                titleText,
                btn.alt ? `Alt: ${getValetSlotTitle(btn.alt, lang)}` : '',
                btn.shift ? `Shift: ${getValetSlotTitle(btn.shift, lang)}` : '',
              ]
                .filter(Boolean)
                .join(' · ');

              return (
                <div
                  key={btn.id}
                  ref={(el) => {
                    if (el) tileElsRef.current.set(btn.id, el);
                    else tileElsRef.current.delete(btn.id);
                  }}
                  onPointerDown={(e) => handleTilePointerDown(e, btn)}
                  className={[
                    'valet-btn-cell',
                    editMode ? 'is-edit' : '',
                    draggingId === btn.id ? 'is-dragging' : '',
                    dragOverId === btn.id && draggingId !== btn.id ? 'is-drag-over' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  <button
                    type="button"
                    className={`valet-btn-tile ${pageUsed !== 'normal' ? `mod-${pageUsed}` : ''}`}
                    title={tooltip}
                    disabled={valetBusy}
                    style={
                      slot.accentColor
                        ? { borderColor: `${slot.accentColor}88` }
                        : undefined
                    }
                    onClick={() => {
                      if (editMode) {
                        openValetSlotEditor({ button: btn });
                      } else {
                        void runValetSlotAction(slot.action, titleText);
                      }
                    }}
                  >
                    <div
                      className="valet-btn-icon-wrap"
                      style={slot.accentColor ? { color: slot.accentColor } : undefined}
                    >
                      {renderValetSlotVisual(slot, isRibbon ? 14 : 16)}
                    </div>
                    {!isRibbon && <span className="valet-btn-label">{titleText}</span>}
                    {!isRibbon && (btn.alt || btn.shift) && (
                      <span className="valet-btn-mods-dots" aria-hidden="true">
                        {btn.alt && <span className="dot-alt" />}
                        {btn.shift && <span className="dot-shift" />}
                      </span>
                    )}
                  </button>

                  {editMode && (
                    <div className="valet-edit-overlay">
                      <button
                        type="button"
                        className="valet-mini-edit"
                        title={tx('Edit button', 'Editar botão')}
                        aria-label={tx('Edit button', 'Editar botão')}
                        onClick={() => openValetSlotEditor({ button: btn })}
                      >
                        <Pencil size={10} />
                      </button>
                      <button
                        type="button"
                        className="valet-mini-del"
                        title={tx('Remove button', 'Remover botão')}
                        aria-label={tx('Remove button', 'Remover botão')}
                        onClick={() => removeValetButton(btn.id)}
                      >
                        <Trash2 size={10} />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <TraysSubView isVisibleInWorkspace={isVisibleInWorkspace} />
      )}
    </div>
  );
};
