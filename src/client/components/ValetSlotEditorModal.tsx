import React, { useEffect, useMemo, useState } from 'react';
import { Check, Search, Trash2, X } from 'lucide-react';
import type {
  EffectStackPreset,
  ValetButtonDef,
  ValetButtonSlot,
  ValetModifierPage,
  ValetSlotAction,
  ValetToolId,
} from '../../shared/types';
import { useAlbertStore } from '../state/useAlbertStore';
import {
  VALET_LUCIDE_ICON_MAP,
  VALET_LUCIDE_ICON_NAMES,
  VALET_TOOLS_META,
  renderValetSlotVisual,
} from './valetIcons';

const ACCENT_SWATCHES = ['', '#3d8bff', '#2ec4b6', '#f6c453', '#ef5d6c', '#9b6bff', '#5cd67d'];

function createDefaultSlot(): ValetButtonSlot {
  return {
    label: 'Novo Botão',
    iconType: 'lucide',
    iconValue: 'Sparkles',
    action: { kind: 'tool', toolId: 'adj-layer' },
  };
}

function inferPrfpsetAnchorType(preset: EffectStackPreset): 'in' | 'out' | 'scale' {
  for (const comp of preset.components) {
    if (comp.anchorType === 2) return 'out';
    if (comp.anchorType === 0) return 'scale';
    if (comp.anchorType === 1) return 'in';
  }
  return 'in';
}

function formatAnchorTypeBadge(anchor: 'in' | 'out' | 'scale'): string {
  if (anchor === 'out') return 'Fim';
  if (anchor === 'scale') return 'Escalar';
  return 'Início';
}

export const ValetSlotEditorModal: React.FC = () => {
  const open = useAlbertStore((s) => s.valetEditorOpen);
  const editingButton = useAlbertStore((s) => s.valetEditingButton);
  const prefillSlot = useAlbertStore((s) => s.valetPrefillSlot);
  const effectsCatalog = useAlbertStore((s) => s.effectsCatalog);
  const premierePresets = useAlbertStore((s) => s.premiereEffectPresets);
  const albertPlates = useAlbertStore((s) => s.albertEffectPresets);
  const libraryItems = useAlbertStore((s) => s.items);
  const traysItems = useAlbertStore((s) => s.traysItems);
  const upsertValetButton = useAlbertStore((s) => s.upsertValetButton);
  const closeValetSlotEditor = useAlbertStore((s) => s.closeValetSlotEditor);

  const [page, setPage] = useState<ValetModifierPage>('normal');
  const [normalSlot, setNormalSlot] = useState<ValetButtonSlot>(createDefaultSlot);
  const [altSlot, setAltSlot] = useState<ValetButtonSlot | undefined>(undefined);
  const [shiftSlot, setShiftSlot] = useState<ValetButtonSlot | undefined>(undefined);
  const [pickerQuery, setPickerQuery] = useState('');

  useEffect(() => {
    if (!open) return;
    setPage('normal');
    setPickerQuery('');
    if (editingButton) {
      setNormalSlot({ ...editingButton.normal, action: { ...editingButton.normal.action } });
      setAltSlot(editingButton.alt ? { ...editingButton.alt, action: { ...editingButton.alt.action } } : undefined);
      setShiftSlot(
        editingButton.shift ? { ...editingButton.shift, action: { ...editingButton.shift.action } } : undefined,
      );
    } else if (prefillSlot) {
      setNormalSlot({ ...prefillSlot, action: { ...prefillSlot.action } });
      setAltSlot(undefined);
      setShiftSlot(undefined);
    } else {
      setNormalSlot(createDefaultSlot());
      setAltSlot(undefined);
      setShiftSlot(undefined);
    }
  }, [open, editingButton, prefillSlot]);

  const activeSlot: ValetButtonSlot | undefined =
    page === 'normal' ? normalSlot : page === 'alt' ? altSlot : shiftSlot;

  const updateActiveSlot = (updater: (prev: ValetButtonSlot) => ValetButtonSlot) => {
    if (page === 'normal') {
      setNormalSlot((prev) => updater(prev));
    } else if (page === 'alt') {
      setAltSlot((prev) => (prev ? updater(prev) : updater(createDefaultSlot())));
    } else {
      setShiftSlot((prev) => (prev ? updater(prev) : updater(createDefaultSlot())));
    }
  };

  const mogrtItems = useMemo(
    () => libraryItems.filter((item) => item.kind === 'mogrt'),
    [libraryItems],
  );

  const allEffects = useMemo(() => {
    const out: Array<{ name: string; isAudio: boolean; category: string }> = [];
    for (const v of effectsCatalog.videoEffects) {
      out.push({ name: v, isAudio: false, category: 'Vídeo' });
    }
    for (const vt of effectsCatalog.videoTransitions) {
      out.push({ name: vt, isAudio: false, category: 'Transição Vídeo' });
    }
    for (const a of effectsCatalog.audioEffects) {
      out.push({ name: a, isAudio: true, category: 'Áudio' });
    }
    for (const at of effectsCatalog.audioTransitions) {
      out.push({ name: at, isAudio: true, category: 'Transição Áudio' });
    }
    return out;
  }, [effectsCatalog]);

  if (!open) return null;

  const q = pickerQuery.trim().toLowerCase();

  const handleActionKindChange = (kind: ValetSlotAction['kind']) => {
    if (kind === 'tool') {
      updateActiveSlot((prev) => ({
        ...prev,
        action: { kind: 'tool', toolId: 'adj-layer' },
      }));
    } else if (kind === 'effect') {
      const first = allEffects[0];
      updateActiveSlot((prev) => ({
        ...prev,
        action: {
          kind: 'effect',
          effectName: first?.name ?? 'Transform',
          isAudio: first?.isAudio ?? false,
        },
      }));
    } else if (kind === 'prfpset') {
      const first = premierePresets[0];
      updateActiveSlot((prev) => ({
        ...prev,
        action: {
          kind: 'prfpset',
          presetId: first?.id ?? '',
          presetPath: first?.sourceFile ?? '',
          presetName: first?.name ?? '',
          anchorType: first ? inferPrfpsetAnchorType(first) : 'in',
          curveMode: 'baked',
        },
      }));
    } else if (kind === 'plate') {
      const first = albertPlates[0];
      updateActiveSlot((prev) => ({
        ...prev,
        action: { kind: 'plate', plateId: first?.id ?? '' },
      }));
    } else if (kind === 'mogrt') {
      const first = mogrtItems[0];
      updateActiveSlot((prev) => ({
        ...prev,
        action: { kind: 'mogrt', assetPath: first?.path ?? '' },
      }));
    } else {
      const first = traysItems[0];
      updateActiveSlot((prev) => ({
        ...prev,
        action: {
          kind: 'tray',
          trayId: first?.id ?? '',
          mode: first?.defaultInsertOptions.action ?? 'insert',
        },
      }));
    }
    setPickerQuery('');
  };

  const handleSave = () => {
    const def: ValetButtonDef = {
      id: editingButton?.id ?? `valet-btn-${Date.now().toString(36)}`,
      order: editingButton?.order ?? 9999,
      normal: normalSlot,
      ...(altSlot ? { alt: altSlot } : {}),
      ...(shiftSlot ? { shift: shiftSlot } : {}),
    };
    upsertValetButton(def);
    closeValetSlotEditor();
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Editor de Botão do Valet"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeValetSlotEditor();
      }}
    >
      <div className="modal-card valet-editor-modal">
        <div className="modal-header">
          <span>{editingButton ? 'Editar Botão do Valet' : 'Novo Botão no Valet'}</span>
          <button
            type="button"
            className="icon-btn"
            onClick={() => closeValetSlotEditor()}
            aria-label="Fechar"
          >
            <X size={14} />
          </button>
        </div>

        <div className="valet-page-tabs" role="tablist">
          {(['normal', 'alt', 'shift'] as ValetModifierPage[]).map((tabKey) => {
            const configured =
              tabKey === 'normal' ||
              (tabKey === 'alt' && Boolean(altSlot)) ||
              (tabKey === 'shift' && Boolean(shiftSlot));
            return (
              <button
                key={tabKey}
                type="button"
                role="tab"
                aria-selected={page === tabKey}
                className={`valet-page-tab ${page === tabKey ? 'active' : ''}`}
                onClick={() => setPage(tabKey)}
              >
                <span>{tabKey === 'normal' ? 'Normal' : tabKey === 'alt' ? 'Alt' : 'Shift'}</span>
                {tabKey !== 'normal' && configured && <span className="valet-dot" />}
              </button>
            );
          })}
        </div>

        <div className="modal-body valet-editor-body">
          {page !== 'normal' && !activeSlot ? (
            <div className="valet-optional-empty">
              <p>
                Nenhuma ação secundária configurada para a tecla{' '}
                <strong>{page === 'alt' ? 'Alt' : 'Shift'}</strong>.
              </p>
              <button
                type="button"
                className="valet-btn-primary"
                onClick={() => {
                  const seed = { ...normalSlot, action: { ...normalSlot.action } };
                  if (page === 'alt') setAltSlot(seed);
                  else setShiftSlot(seed);
                }}
              >
                Ativar Página {page === 'alt' ? 'Alt' : 'Shift'}
              </button>
            </div>
          ) : (
            activeSlot && (
              <>
                {page !== 'normal' && (
                  <div className="valet-page-remove-row">
                    <span>Configurando ação ao segurar {page === 'alt' ? 'Alt' : 'Shift'}</span>
                    <button
                      type="button"
                      className="valet-btn-danger-sm"
                      onClick={() => {
                        if (page === 'alt') setAltSlot(undefined);
                        else setShiftSlot(undefined);
                      }}
                    >
                      <Trash2 size={11} />
                      <span>Remover Página</span>
                    </button>
                  </div>
                )}

                <div className="valet-editor-preview-row">
                  <div
                    className="valet-btn-tile preview"
                    style={
                      activeSlot.accentColor
                        ? { borderColor: activeSlot.accentColor }
                        : undefined
                    }
                  >
                    <div
                      className="valet-btn-icon-wrap"
                      style={
                        activeSlot.accentColor ? { color: activeSlot.accentColor } : undefined
                      }
                    >
                      {renderValetSlotVisual(activeSlot, 18)}
                    </div>
                    <span className="valet-btn-label">{activeSlot.label || 'Sem rótulo'}</span>
                  </div>

                  <div className="valet-editor-fields-col">
                    <label className="valet-field">
                      <span>Rótulo</span>
                      <input
                        type="text"
                        className="valet-input"
                        maxLength={40}
                        value={activeSlot.label ?? ''}
                        onChange={(e) =>
                          updateActiveSlot((prev) => ({ ...prev, label: e.target.value }))
                        }
                      />
                    </label>

                    <div className="valet-row-2">
                      <label className="valet-field">
                        <span>Visual</span>
                        <select
                          className="valet-select"
                          value={activeSlot.iconType}
                          onChange={(e) =>
                            updateActiveSlot((prev) => ({
                              ...prev,
                              iconType: e.target.value as 'lucide' | 'badge',
                              iconValue:
                                e.target.value === 'badge'
                                  ? (prev.label || 'FX').slice(0, 5).toUpperCase()
                                  : 'Sparkles',
                            }))
                          }
                        >
                          <option value="lucide">Ícone Lucide</option>
                          <option value="badge">Sigla (até 5 caracteres)</option>
                        </select>
                      </label>

                      {activeSlot.iconType === 'badge' && (
                        <label className="valet-field">
                          <span>Sigla</span>
                          <input
                            type="text"
                            className="valet-input"
                            maxLength={5}
                            value={activeSlot.iconValue}
                            onChange={(e) =>
                              updateActiveSlot((prev) => ({
                                ...prev,
                                iconValue: e.target.value.toUpperCase().slice(0, 5),
                              }))
                            }
                          />
                        </label>
                      )}
                    </div>
                  </div>
                </div>

                {activeSlot.iconType === 'lucide' && (
                  <div className="valet-icon-picker-grid">
                    {VALET_LUCIDE_ICON_NAMES.map((iconName) => {
                      const IconComp = VALET_LUCIDE_ICON_MAP[iconName];
                      const selected = activeSlot.iconValue === iconName;
                      return (
                        <button
                          key={iconName}
                          type="button"
                          className={`valet-icon-choice ${selected ? 'active' : ''}`}
                          title={iconName}
                          onClick={() =>
                            updateActiveSlot((prev) => ({ ...prev, iconValue: iconName }))
                          }
                        >
                          <IconComp size={14} />
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="valet-swatch-row">
                  <span>Cor de destaque:</span>
                  {ACCENT_SWATCHES.map((hex) => (
                    <button
                      key={hex || 'none'}
                      type="button"
                      className={`valet-color-swatch ${(activeSlot.accentColor ?? '') === hex ? 'active' : ''}`}
                      style={hex ? { background: hex } : undefined}
                      title={hex || 'Padrão do tema'}
                      onClick={() =>
                        updateActiveSlot((prev) => ({
                          ...prev,
                          accentColor: hex || undefined,
                        }))
                      }
                    >
                      {!hex && '×'}
                    </button>
                  ))}
                </div>

                <label className="valet-field">
                  <span>Tipo de Ação</span>
                  <select
                    className="valet-select"
                    value={activeSlot.action.kind}
                    onChange={(e) =>
                      handleActionKindChange(e.target.value as ValetSlotAction['kind'])
                    }
                  >
                    <option value="tool">Ferramenta rápida do Premiere</option>
                    <option value="effect">Efeito nativo</option>
                    <option value="prfpset">Preset (.prfpset)</option>
                    <option value="plate">Plate salvo no Albert</option>
                    <option value="mogrt">MOGRT da biblioteca</option>
                    <option value="tray">Tray salvo</option>
                  </select>
                </label>

                {activeSlot.action.kind === 'tool' && (
                  <div className="valet-action-config">
                    <label className="valet-field">
                      <span>Ferramenta</span>
                      <select
                        className="valet-select"
                        value={activeSlot.action.toolId}
                        onChange={(e) => {
                          const toolId = e.target.value as ValetToolId;
                          const meta = VALET_TOOLS_META.find((t) => t.id === toolId);
                          updateActiveSlot((prev) => ({
                            ...prev,
                            label: prev.label === 'Novo Botão' && meta ? meta.label : prev.label,
                            iconValue:
                              prev.iconType === 'lucide' && meta ? meta.icon : prev.iconValue,
                            action: { kind: 'tool', toolId },
                          }));
                        }}
                      >
                        {VALET_TOOLS_META.map((tool) => (
                          <option key={tool.id} value={tool.id}>
                            {tool.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="valet-action-hint">
                      {
                        VALET_TOOLS_META.find((t) => t.id === (activeSlot.action as { toolId: ValetToolId }).toolId)
                          ?.description
                      }
                    </div>

                    <div className="valet-row-2">
                      <label className="valet-field">
                        <span>Variante</span>
                        <select
                          className="valet-select"
                          value={activeSlot.action.variant ?? 'default'}
                          onChange={(e) =>
                            updateActiveSlot((prev) =>
                              prev.action.kind === 'tool'
                                ? {
                                    ...prev,
                                    action: {
                                      ...prev.action,
                                      variant: e.target.value as 'default' | 'alt' | 'shift',
                                    },
                                  }
                                : prev,
                            )
                          }
                        >
                          <option value="default">Padrão</option>
                          <option value="alt">Alternativa (Alt)</option>
                          <option value="shift">Secundária (Shift)</option>
                        </select>
                      </label>

                      {activeSlot.action.toolId === 'solid' && (
                        <label className="valet-field">
                          <span>Cor do Sólido</span>
                          <input
                            type="color"
                            className="valet-color-input"
                            value={activeSlot.action.colorHex ?? '#000000'}
                            onChange={(e) =>
                              updateActiveSlot((prev) =>
                                prev.action.kind === 'tool'
                                  ? {
                                      ...prev,
                                      action: { ...prev.action, colorHex: e.target.value },
                                    }
                                  : prev,
                              )
                            }
                          />
                        </label>
                      )}

                      {activeSlot.action.toolId === 'stagger-clips' && (
                        <label className="valet-field">
                          <span>Passo (frames)</span>
                          <input
                            type="number"
                            min={1}
                            max={120}
                            className="valet-input"
                            value={activeSlot.action.frames ?? 3}
                            onChange={(e) =>
                              updateActiveSlot((prev) =>
                                prev.action.kind === 'tool'
                                  ? {
                                      ...prev,
                                      action: {
                                        ...prev.action,
                                        frames: Math.max(1, Math.min(120, Number(e.target.value) || 3)),
                                      },
                                    }
                                  : prev,
                              )
                            }
                          />
                        </label>
                      )}
                    </div>
                  </div>
                )}

                {activeSlot.action.kind !== 'tool' && (
                  <div className="valet-picker-box">
                    <div className="trays-search-wrap">
                      <Search size={12} />
                      <input
                        type="text"
                        className="trays-search-input"
                        placeholder="Filtrar itens..."
                        value={pickerQuery}
                        onChange={(e) => setPickerQuery(e.target.value)}
                      />
                    </div>

                    {activeSlot.action.kind === 'prfpset' && (
                      <div className="valet-row-2" style={{ marginTop: 6 }}>
                        <label className="valet-field">
                          <span>Modo de Curva (.prfpset)</span>
                          <select
                            className="valet-select"
                            value={activeSlot.action.curveMode ?? 'baked'}
                            onChange={(e) =>
                              updateActiveSlot((prev) =>
                                prev.action.kind === 'prfpset'
                                  ? {
                                      ...prev,
                                      action: {
                                        ...prev.action,
                                        curveMode: e.target.value as 'baked' | 'exact',
                                      },
                                    }
                                  : prev,
                              )
                            }
                          >
                            <option value="baked">Curva Fiel (Baked frame a frame)</option>
                            <option value="exact">Keyframes Originais do Preset</option>
                          </select>
                        </label>
                      </div>
                    )}

                    {activeSlot.action.kind === 'tray' && (
                      <div className="valet-row-2" style={{ marginTop: 6 }}>
                        <label className="valet-field">
                          <span>Modo do Tray</span>
                          <select
                            className="valet-select"
                            value={activeSlot.action.mode ?? 'insert'}
                            onChange={(e) =>
                              updateActiveSlot((prev) =>
                                prev.action.kind === 'tray'
                                  ? {
                                      ...prev,
                                      action: {
                                        ...prev.action,
                                        mode: e.target.value as 'insert' | 'apply',
                                      },
                                    }
                                  : prev,
                              )
                            }
                          >
                            <option value="insert">Inserir Clipes + Efeitos</option>
                            <option value="apply">Aplicar só Efeitos na Seleção</option>
                          </select>
                        </label>
                      </div>
                    )}

                    <div className="valet-picker-list">
                      {activeSlot.action.kind === 'effect' &&
                        allEffects
                          .filter((ef) => !q || ef.name.toLowerCase().includes(q))
                          .slice(0, 60)
                          .map((ef) => {
                            const selected =
                              activeSlot.action.kind === 'effect' &&
                              activeSlot.action.effectName === ef.name;
                            return (
                              <button
                                key={`${ef.category}:${ef.name}`}
                                type="button"
                                className={`valet-picker-item ${selected ? 'active' : ''}`}
                                onClick={() =>
                                  updateActiveSlot((prev) => ({
                                    ...prev,
                                    label: prev.label === 'Novo Botão' ? ef.name : prev.label,
                                    action: {
                                      kind: 'effect',
                                      effectName: ef.name,
                                      isAudio: ef.isAudio,
                                    },
                                  }))
                                }
                              >
                                <span>{ef.name}</span>
                                <span className="valet-picker-tag">{ef.category}</span>
                              </button>
                            );
                          })}

                      {activeSlot.action.kind === 'prfpset' &&
                        premierePresets
                          .filter(
                            (p) =>
                              !q ||
                              p.name.toLowerCase().includes(q) ||
                              (p.folderPath || '').toLowerCase().includes(q),
                          )
                          .slice(0, 60)
                          .map((p) => {
                            const anchor = inferPrfpsetAnchorType(p);
                            const selected =
                              activeSlot.action.kind === 'prfpset' &&
                              activeSlot.action.presetId === p.id;
                            return (
                              <button
                                key={p.id}
                                type="button"
                                className={`valet-picker-item ${selected ? 'active' : ''}`}
                                onClick={() =>
                                  updateActiveSlot((prev) => ({
                                    ...prev,
                                    label: prev.label === 'Novo Botão' ? p.name : prev.label,
                                    action: {
                                      kind: 'prfpset',
                                      presetId: p.id,
                                      presetPath: p.sourceFile ?? '',
                                      presetName: p.name,
                                      anchorType: anchor,
                                      curveMode:
                                        prev.action.kind === 'prfpset'
                                          ? prev.action.curveMode
                                          : 'baked',
                                    },
                                  }))
                                }
                              >
                                <span>{p.name}</span>
                                <span className="valet-picker-tag">
                                  {formatAnchorTypeBadge(anchor)}
                                </span>
                              </button>
                            );
                          })}

                      {activeSlot.action.kind === 'plate' &&
                        albertPlates
                          .filter((p) => !q || p.name.toLowerCase().includes(q))
                          .slice(0, 60)
                          .map((p) => {
                            const selected =
                              activeSlot.action.kind === 'plate' &&
                              activeSlot.action.plateId === p.id;
                            return (
                              <button
                                key={p.id}
                                type="button"
                                className={`valet-picker-item ${selected ? 'active' : ''}`}
                                onClick={() =>
                                  updateActiveSlot((prev) => ({
                                    ...prev,
                                    label: prev.label === 'Novo Botão' ? p.name : prev.label,
                                    action: { kind: 'plate', plateId: p.id },
                                  }))
                                }
                              >
                                <span>{p.name}</span>
                                <span className="valet-picker-tag">
                                  {p.components.length} ef.
                                </span>
                              </button>
                            );
                          })}

                      {activeSlot.action.kind === 'mogrt' &&
                        mogrtItems
                          .filter((m) => !q || m.name.toLowerCase().includes(q))
                          .slice(0, 60)
                          .map((m) => {
                            const selected =
                              activeSlot.action.kind === 'mogrt' &&
                              activeSlot.action.assetPath === m.path;
                            return (
                              <button
                                key={m.id}
                                type="button"
                                className={`valet-picker-item ${selected ? 'active' : ''}`}
                                onClick={() =>
                                  updateActiveSlot((prev) => ({
                                    ...prev,
                                    label: prev.label === 'Novo Botão' ? m.name : prev.label,
                                    action: {
                                      kind: 'mogrt',
                                      assetPath: m.path,
                                      durationSec: m.durationSeconds,
                                    },
                                  }))
                                }
                              >
                                <span>{m.name}</span>
                                <span className="valet-picker-tag">MOGRT</span>
                              </button>
                            );
                          })}

                      {activeSlot.action.kind === 'tray' &&
                        traysItems
                          .filter((t) => !q || t.name.toLowerCase().includes(q))
                          .slice(0, 60)
                          .map((t) => {
                            const selected =
                              activeSlot.action.kind === 'tray' &&
                              activeSlot.action.trayId === t.id;
                            return (
                              <button
                                key={t.id}
                                type="button"
                                className={`valet-picker-item ${selected ? 'active' : ''}`}
                                onClick={() =>
                                  updateActiveSlot((prev) => ({
                                    ...prev,
                                    label: prev.label === 'Novo Botão' ? t.name : prev.label,
                                    action: {
                                      kind: 'tray',
                                      trayId: t.id,
                                      mode:
                                        prev.action.kind === 'tray'
                                          ? prev.action.mode
                                          : t.defaultInsertOptions.action,
                                    },
                                  }))
                                }
                              >
                                <span>{t.name}</span>
                                <span className="valet-picker-tag">
                                  {t.clips.length} clip(s)
                                </span>
                              </button>
                            );
                          })}
                    </div>
                  </div>
                )}
              </>
            )
          )}
        </div>

        <div className="modal-footer">
          <button
            type="button"
            className="valet-btn-secondary"
            onClick={() => closeValetSlotEditor()}
          >
            Cancelar
          </button>
          <button
            type="button"
            className="valet-btn-primary"
            onClick={handleSave}
          >
            <Check size={13} />
            <span>Salvar Botão</span>
          </button>
        </div>
      </div>
    </div>
  );
};
