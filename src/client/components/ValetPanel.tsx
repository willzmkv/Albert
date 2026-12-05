import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Edit3,
  Grid,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import type { ValetButtonDef, ValetModifierPage } from '../../shared/types';
import { useAlbertStore } from '../state/useAlbertStore';
import { TraysSubView } from './TraysSubView';
import { getValetSlotTitle, renderValetSlotVisual } from './valetIcons';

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
  const valetProfiles = useAlbertStore((s) => s.valetProfiles);
  const activeProfileId = useAlbertStore((s) => s.activeValetProfileId);
  const subView = useAlbertStore((s) => s.valetSubView);
  const editMode = useAlbertStore((s) => s.valetEditMode);
  const valetBusy = useAlbertStore((s) => s.valetBusy);
  const valetStatus = useAlbertStore((s) => s.valetStatus);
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
  const openValetSlotEditor = useAlbertStore((s) => s.openValetSlotEditor);
  const runValetSlotAction = useAlbertStore((s) => s.runValetSlotAction);
  const refreshTrays = useAlbertStore((s) => s.refreshTrays);

  const [modifier, setModifier] = useState<ValetModifierPage>('normal');
  const [creatingProfile, setCreatingProfile] = useState(false);
  const [newProfileName, setNewProfileName] = useState('');
  const [isRibbon, setIsRibbon] = useState(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  const gridHostRef = useRef<HTMLDivElement | null>(null);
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
    const el = gridHostRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const updateLayout = (width: number, height: number) => {
      setIsRibbon(height < 96 || width < 110);
    };
    const rect = el.getBoundingClientRect();
    updateLayout(rect.width, rect.height);
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        updateLayout(entry.contentRect.width, entry.contentRect.height);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [subView]);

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

  const gridStyle: React.CSSProperties | undefined =
    !isRibbon && activeProfile?.columns && activeProfile.columns > 0
      ? { gridTemplateColumns: `repeat(${activeProfile.columns}, minmax(0, 1fr))` }
      : undefined;

  return (
    <div className={`valet-panel ${isRibbon ? 'is-ribbon' : ''}`} {...blockHtml5DragProps}>
      <header className="valet-toolbar">
        <div className="valet-subview-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={subView === 'buttons'}
            className={`valet-subtab ${subView === 'buttons' ? 'active' : ''}`}
            onClick={() => setValetSubView('buttons')}
          >
            <Grid size={12} />
            <span>Botões</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subView === 'trays'}
            className={`valet-subtab ${subView === 'trays' ? 'active' : ''}`}
            onClick={() => setValetSubView('trays')}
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
              aria-label="Perfil do Valet"
              value={activeProfile?.id ?? ''}
              onChange={(e) => setActiveValetProfile(e.target.value)}
            >
              {valetProfiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>

            <select
              className="valet-select valet-cols-select"
              title="Colunas da grade"
              aria-label="Colunas da grade"
              value={activeProfile?.columns ?? 0}
              onChange={(e) => {
                if (!activeProfile) return;
                setValetProfileColumns(activeProfile.id, Number(e.target.value) || 0);
              }}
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
              title="Novo Perfil Valet"
              onClick={() => setCreatingProfile((v) => !v)}
            >
              <Plus size={12} />
            </button>

            <button
              type="button"
              className="icon-btn"
              title="Importar Perfil (.json)"
              onClick={() => void importValetProfileFromFile()}
            >
              <Upload size={12} />
            </button>

            <button
              type="button"
              className="valet-btn-secondary"
              onClick={() => openValetSlotEditor()}
            >
              <Plus size={12} />
              <span>Botão</span>
            </button>

            <button
              type="button"
              className={`icon-btn ${editMode ? 'active' : ''}`}
              title="Modo Editar / Reordenar botões"
              onClick={() => setValetEditMode(!editMode)}
            >
              <Edit3 size={12} />
            </button>
          </div>
        )}
      </header>

      {subView === 'buttons' && creatingProfile && (
        <div className="trays-inline-form">
          <input
            type="text"
            className="valet-input"
            placeholder="Nome do novo perfil Valet..."
            value={newProfileName}
            onChange={(e) => setNewProfileName(e.target.value)}
          />
          <button
            type="button"
            className="valet-btn-primary"
            onClick={() => {
              if (!newProfileName.trim()) return;
              createValetProfile(newProfileName.trim(), {
                copyFromProfileId: activeProfile?.id,
              });
              setNewProfileName('');
              setCreatingProfile(false);
            }}
          >
            Criar
          </button>
        </div>
      )}

      {subView === 'buttons' ? (
        <div className="valet-buttons-body" ref={gridHostRef}>
          {valetError && <div className="valet-feedback error">{valetError}</div>}
          {valetStatus && !valetError && !isRibbon && (
            <div className="valet-feedback ok">{valetStatus}</div>
          )}

          <div
            className={isRibbon ? 'valet-grid-ribbon' : 'valet-grid'}
            style={gridStyle}
          >
            {buttons.map((btn) => {
              const { slot, pageUsed } = resolveDisplaySlot(btn);
              const titleText = getValetSlotTitle(slot);
              const tooltip = [
                titleText,
                btn.alt ? `Alt: ${getValetSlotTitle(btn.alt)}` : '',
                btn.shift ? `Shift: ${getValetSlotTitle(btn.shift)}` : '',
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
                        title="Editar botão"
                        onClick={() => openValetSlotEditor({ button: btn })}
                      >
                        <Pencil size={10} />
                      </button>
                      <button
                        type="button"
                        className="valet-mini-del"
                        title="Remover botão"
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
        <TraysSubView />
      )}
    </div>
  );
};
