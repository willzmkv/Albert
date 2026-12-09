import React, { useEffect, useMemo, useState } from 'react';
import { Check, Search, Trash2, X } from 'lucide-react';
import type {
  AlbertLanguage,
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
  getValetToolsMeta,
  renderValetSlotVisual,
} from './valetIcons';
import { pickLocale, useI18n } from '../useI18n';
import { useDialogBehavior } from '../useDialogBehavior';
import { PmSelect } from './PremiereMenu';
import {
  ColorPickerBar,
  ColorPickerPanel,
  type ColorPickerMode,
} from './ColorPickerField';

const ACCENT_SWATCHES = ['', '#3d8bff', '#2ec4b6', '#f6c453', '#ef5d6c', '#9b6bff', '#5cd67d'];

function createDefaultSlot(language?: AlbertLanguage): ValetButtonSlot {
  return {
    label: pickLocale(language, 'New Button', 'Novo Botão'),
    iconType: 'lucide',
    iconValue: 'Sparkles',
    action: { kind: 'tool', toolId: 'adj-layer' },
  };
}

function isDefaultSlotLabel(label?: string): boolean {
  return label === 'New Button' || label === 'Novo Botão';
}

function inferPrfpsetAnchorType(preset: EffectStackPreset): 'in' | 'out' | 'scale' {
  for (const comp of preset.components) {
    if (comp.anchorType === 2) return 'out';
    if (comp.anchorType === 0) return 'scale';
    if (comp.anchorType === 1) return 'in';
  }
  return 'in';
}

function formatAnchorTypeBadge(anchor: 'in' | 'out' | 'scale', language?: AlbertLanguage): string {
  if (anchor === 'out') return pickLocale(language, 'End', 'Fim');
  if (anchor === 'scale') return pickLocale(language, 'Scale', 'Escalar');
  return pickLocale(language, 'Start', 'Início');
}

function validateValetSlot(
  slot: ValetButtonSlot,
  pageLabel: string,
  language?: AlbertLanguage,
): string | null {
  if (slot.iconType === 'lucide' && !slot.iconValue.trim()) {
    return pickLocale(
      language,
      `Choose an icon for the ${pageLabel} page.`,
      `Escolha um ícone para a página ${pageLabel}.`,
    );
  }
  if (slot.iconType === 'badge' && !slot.iconValue.trim()) {
    return pickLocale(
      language,
      `Enter a badge (1 to 5 characters) for the ${pageLabel} page.`,
      `Digite uma sigla (1 a 5 caracteres) para a página ${pageLabel}.`,
    );
  }
  const act = slot.action;
  if (act.kind === 'tool' && !act.toolId.trim()) {
    return pickLocale(
      language,
      `Select a valid tool on the ${pageLabel} page.`,
      `Selecione uma ferramenta válida na página ${pageLabel}.`,
    );
  }
  if (act.kind === 'effect' && !act.effectName.trim()) {
    return pickLocale(
      language,
      `Select a native effect on the ${pageLabel} page.`,
      `Selecione um efeito nativo na página ${pageLabel}.`,
    );
  }
  if (
    act.kind === 'prfpset' &&
    (!act.presetId.trim() || !act.presetPath.trim() || !act.presetName.trim())
  ) {
    return pickLocale(
      language,
      `Select a valid .prfpset preset on the ${pageLabel} page.`,
      `Selecione um preset .prfpset válido na página ${pageLabel}.`,
    );
  }
  if (act.kind === 'plate' && !act.plateId.trim()) {
    return pickLocale(
      language,
      `Select a saved Plate on the ${pageLabel} page.`,
      `Selecione um Plate salvo na página ${pageLabel}.`,
    );
  }
  if (act.kind === 'mogrt' && !act.assetPath.trim()) {
    return pickLocale(
      language,
      `Select a library MOGRT on the ${pageLabel} page.`,
      `Selecione um MOGRT da biblioteca na página ${pageLabel}.`,
    );
  }
  if (act.kind === 'tray' && !act.trayId.trim()) {
    return pickLocale(
      language,
      `Select a saved Tray on the ${pageLabel} page.`,
      `Selecione um Tray salvo na página ${pageLabel}.`,
    );
  }
  return null;
}

export const ValetSlotEditorModal: React.FC = () => {
  const { lang, isPt, tx } = useI18n();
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
  const dialogRef = useDialogBehavior(open, () => closeValetSlotEditor());
  const captureSequenceFrameDataUrl = useAlbertStore((s) => s.captureSequenceFrameDataUrl);

  const [page, setPage] = useState<ValetModifierPage>('normal');
  const [normalSlot, setNormalSlot] = useState<ValetButtonSlot>(() =>
    editingButton
      ? { ...editingButton.normal, action: { ...editingButton.normal.action } }
      : prefillSlot
        ? { ...prefillSlot, action: { ...prefillSlot.action } }
        : createDefaultSlot(lang),
  );
  const [altSlot, setAltSlot] = useState<ValetButtonSlot | undefined>(() =>
    editingButton?.alt ? { ...editingButton.alt, action: { ...editingButton.alt.action } } : undefined,
  );
  const [shiftSlot, setShiftSlot] = useState<ValetButtonSlot | undefined>(() =>
    editingButton?.shift
      ? { ...editingButton.shift, action: { ...editingButton.shift.action } }
      : undefined,
  );
  const [pickerQuery, setPickerQuery] = useState('');
  const [modalError, setModalError] = useState<string | null>(null);
  const [solidPickerMode, setSolidPickerMode] = useState<'closed' | ColorPickerMode>('closed');

  useEffect(() => {
    if (!open) return;
    setPage('normal');
    setPickerQuery('');
    setModalError(null);
    setSolidPickerMode('closed');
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
      setNormalSlot(createDefaultSlot(lang));
      setAltSlot(undefined);
      setShiftSlot(undefined);
    }
  }, [open, editingButton, prefillSlot, lang]);

  const activeSlot: ValetButtonSlot | undefined =
    page === 'normal' ? normalSlot : page === 'alt' ? altSlot : shiftSlot;

  const updateActiveSlot = (updater: (prev: ValetButtonSlot) => ValetButtonSlot) => {
    setModalError(null);
    if (page === 'normal') {
      setNormalSlot((prev) => updater(prev));
    } else if (page === 'alt') {
      setAltSlot((prev) => (prev ? updater(prev) : updater(createDefaultSlot(lang))));
    } else {
      setShiftSlot((prev) => (prev ? updater(prev) : updater(createDefaultSlot(lang))));
    }
  };

  const localizedToolsMeta = useMemo(() => getValetToolsMeta(lang), [lang]);

  const mogrtItems = useMemo(
    () => libraryItems.filter((item) => item.kind === 'mogrt'),
    [libraryItems],
  );

  const allEffects = useMemo(() => {
    const out: Array<{ name: string; isAudio: boolean; category: string }> = [];
    for (const v of effectsCatalog.videoEffects) {
      out.push({ name: v, isAudio: false, category: tx('Video', 'Vídeo') });
    }
    for (const vt of effectsCatalog.videoTransitions) {
      out.push({
        name: vt,
        isAudio: false,
        category: tx('Video Transition', 'Transição Vídeo'),
      });
    }
    for (const a of effectsCatalog.audioEffects) {
      out.push({ name: a, isAudio: true, category: tx('Audio', 'Áudio') });
    }
    for (const at of effectsCatalog.audioTransitions) {
      out.push({
        name: at,
        isAudio: true,
        category: tx('Audio Transition', 'Transição Áudio'),
      });
    }
    return out;
  }, [effectsCatalog, tx]);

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
    setSolidPickerMode('closed');
  };

  const handleSolidColorChange = (nextHex: string) => {
    updateActiveSlot((prev) =>
      prev.action.kind === 'tool'
        ? {
            ...prev,
            action: { ...prev.action, colorHex: nextHex },
          }
        : prev,
    );
  };

  const validationWarning =
    validateValetSlot(normalSlot, 'Normal', lang) ??
    (altSlot ? validateValetSlot(altSlot, 'Alt', lang) : null) ??
    (shiftSlot ? validateValetSlot(shiftSlot, 'Shift', lang) : null);

  const handleSave = () => {
    const invalidMsg =
      validateValetSlot(normalSlot, 'Normal', lang) ??
      (altSlot ? validateValetSlot(altSlot, 'Alt', lang) : null) ??
      (shiftSlot ? validateValetSlot(shiftSlot, 'Shift', lang) : null);
    if (invalidMsg) {
      setModalError(invalidMsg);
      return;
    }

    const def: ValetButtonDef = {
      id: editingButton?.id ?? `valet-btn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      order: editingButton?.order ?? 9999,
      normal: normalSlot,
      ...(altSlot ? { alt: altSlot } : {}),
      ...(shiftSlot ? { shift: shiftSlot } : {}),
    };

    try {
      const saved = upsertValetButton(def);
      if (saved === false) {
        const storeErr = useAlbertStore.getState().valetError;
        setModalError(
          storeErr ||
            tx('Could not save the Valet button.', 'Não foi possível salvar o botão do Valet.'),
        );
        return;
      }
      setModalError(null);
      closeValetSlotEditor();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={tx('Valet Button Editor', 'Editor de Botão do Valet')}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeValetSlotEditor();
      }}
    >
      <div className="modal-card valet-editor-modal">
        <div className="modal-header">
          <span>
            {editingButton
              ? tx('Edit Valet Button', 'Editar Botão do Valet')
              : tx('New Valet Button', 'Novo Botão no Valet')}
          </span>
          <button
            type="button"
            className="icon-btn"
            onClick={() => closeValetSlotEditor()}
            aria-label={tx('Close', 'Fechar')}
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
                onClick={() => {
                  setPage(tabKey);
                  setSolidPickerMode('closed');
                }}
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
                {isPt ? (
                  <>
                    Nenhuma ação secundária configurada para a tecla{' '}
                    <strong>{page === 'alt' ? 'Alt' : 'Shift'}</strong>.
                  </>
                ) : (
                  <>
                    No secondary action configured for the{' '}
                    <strong>{page === 'alt' ? 'Alt' : 'Shift'}</strong> key.
                  </>
                )}
              </p>
              <button
                type="button"
                className="valet-btn-primary"
                onClick={() => {
                  setModalError(null);
                  const seed = { ...normalSlot, action: { ...normalSlot.action } };
                  if (page === 'alt') setAltSlot(seed);
                  else setShiftSlot(seed);
                }}
              >
                {tx(
                  `Enable ${page === 'alt' ? 'Alt' : 'Shift'} Page`,
                  `Ativar Página ${page === 'alt' ? 'Alt' : 'Shift'}`,
                )}
              </button>
            </div>
          ) : (
            activeSlot && (
              <>
                {page !== 'normal' && (
                  <div className="valet-page-remove-row">
                    <span>
                      {tx(
                        `Configuring action while holding ${page === 'alt' ? 'Alt' : 'Shift'}`,
                        `Configurando ação ao segurar ${page === 'alt' ? 'Alt' : 'Shift'}`,
                      )}
                    </span>
                    <button
                      type="button"
                      className="valet-btn-danger-sm"
                      onClick={() => {
                        setModalError(null);
                        if (page === 'alt') setAltSlot(undefined);
                        else setShiftSlot(undefined);
                      }}
                    >
                      <Trash2 size={11} />
                      <span>{tx('Remove Page', 'Remover Página')}</span>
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
                    <span className="valet-btn-label">
                      {activeSlot.label || tx('Unlabeled', 'Sem rótulo')}
                    </span>
                  </div>

                  <div className="valet-editor-fields-col">
                    <label className="valet-field">
                      <span>{tx('Label', 'Rótulo')}</span>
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
                        <span>{tx('Visual', 'Visual')}</span>
                        <PmSelect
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
                          <option value="lucide">{tx('Lucide Icon', 'Ícone Lucide')}</option>
                          <option value="badge">
                            {tx('Badge (up to 5 chars)', 'Sigla (até 5 caracteres)')}
                          </option>
                        </PmSelect>
                      </label>

                      {activeSlot.iconType === 'badge' && (
                        <label className="valet-field">
                          <span>{tx('Badge', 'Sigla')}</span>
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
                  <span>{tx('Accent color:', 'Cor de destaque:')}</span>
                  {ACCENT_SWATCHES.map((hex) => (
                    <button
                      key={hex || 'none'}
                      type="button"
                      className={`valet-color-swatch ${(activeSlot.accentColor ?? '') === hex ? 'active' : ''}`}
                      style={hex ? { background: hex } : undefined}
                      title={hex || tx('Theme default', 'Padrão do tema')}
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
                  <span>{tx('Action Type', 'Tipo de Ação')}</span>
                  <PmSelect
                    className="valet-select"
                    value={activeSlot.action.kind}
                    onChange={(e) =>
                      handleActionKindChange(e.target.value as ValetSlotAction['kind'])
                    }
                  >
                    <option value="tool">
                      {tx('Quick Premiere Tool', 'Ferramenta rápida do Premiere')}
                    </option>
                    <option value="effect">{tx('Native effect', 'Efeito nativo')}</option>
                    <option value="prfpset">Preset (.prfpset)</option>
                    <option value="plate">{tx('Saved Albert Plate', 'Plate salvo no Albert')}</option>
                    <option value="mogrt">{tx('Library MOGRT', 'MOGRT da biblioteca')}</option>
                    <option value="tray">{tx('Saved Tray', 'Tray salvo')}</option>
                  </PmSelect>
                </label>

                {activeSlot.action.kind === 'tool' && (
                  <div className="valet-action-config">
                    <label className="valet-field">
                      <span>{tx('Tool', 'Ferramenta')}</span>
                      <PmSelect
                        className="valet-select"
                        value={activeSlot.action.toolId}
                        onChange={(e) => {
                          const toolId = e.target.value as ValetToolId;
                          const meta = localizedToolsMeta.find((t) => t.id === toolId);
                          if (toolId !== 'solid') setSolidPickerMode('closed');
                          updateActiveSlot((prev) => ({
                            ...prev,
                            label: isDefaultSlotLabel(prev.label) && meta ? meta.label : prev.label,
                            iconValue:
                              prev.iconType === 'lucide' && meta ? meta.icon : prev.iconValue,
                            action:
                              toolId === 'solid'
                                ? {
                                    kind: 'tool',
                                    toolId,
                                    colorHex:
                                      prev.action.kind === 'tool' && prev.action.toolId === 'solid'
                                        ? prev.action.colorHex ?? '#000000'
                                        : '#000000',
                                  }
                                : { kind: 'tool', toolId },
                          }));
                        }}
                      >
                        {localizedToolsMeta.map((tool) => (
                          <option key={tool.id} value={tool.id}>
                            {tool.label}
                          </option>
                        ))}
                      </PmSelect>
                    </label>
                    <div className="valet-action-hint">
                      {
                        localizedToolsMeta.find(
                          (t) => t.id === (activeSlot.action as { toolId: ValetToolId }).toolId,
                        )?.description
                      }
                    </div>

                    <div className="valet-row-2">
                      <label className="valet-field">
                        <span>{tx('Variant', 'Variante')}</span>
                        <PmSelect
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
                          <option value="default">{tx('Default', 'Padrão')}</option>
                          <option value="alt">{tx('Alternative (Alt)', 'Alternativa (Alt)')}</option>
                          <option value="shift">{tx('Secondary (Shift)', 'Secundária (Shift)')}</option>
                        </PmSelect>
                      </label>

                      {activeSlot.action.toolId === 'solid' && (
                        <div className="valet-field">
                          <span>{tx('Solid Color', 'Cor do Sólido')}</span>
                          <ColorPickerBar
                            value={activeSlot.action.colorHex ?? '#000000'}
                            open={solidPickerMode !== 'closed'}
                            eyedropperActive={solidPickerMode === 'eyedropper'}
                            onToggleOpen={() =>
                              setSolidPickerMode((prev) => (prev === 'closed' ? 'palette' : 'closed'))
                            }
                            onOpenEyedropper={() =>
                              setSolidPickerMode((prev) =>
                                prev === 'eyedropper' ? 'closed' : 'eyedropper',
                              )
                            }
                            ariaLabel={tx('Pick solid color', 'Escolher cor do sólido')}
                            onChange={handleSolidColorChange}
                          />
                        </div>
                      )}

                      {activeSlot.action.toolId === 'stagger-clips' && (
                        <label className="valet-field">
                          <span>{tx('Step (frames)', 'Passo (frames)')}</span>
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

                    {activeSlot.action.toolId === 'solid' && solidPickerMode !== 'closed' && (
                      <ColorPickerPanel
                        value={activeSlot.action.colorHex ?? '#000000'}
                        mode={solidPickerMode}
                        onModeChange={(nextMode) => setSolidPickerMode(nextMode)}
                        onCaptureFrame={captureSequenceFrameDataUrl}
                        onChange={handleSolidColorChange}
                        onClose={() => setSolidPickerMode('closed')}
                      />
                    )}
                  </div>
                )}

                {activeSlot.action.kind !== 'tool' && (
                  <div className="valet-picker-box">
                    <div className="trays-search-wrap">
                      <Search size={12} />
                      <input
                        type="text"
                        className="trays-search-input"
                        placeholder={tx('Filter items...', 'Filtrar itens...')}
                        value={pickerQuery}
                        onChange={(e) => setPickerQuery(e.target.value)}
                      />
                    </div>

                    {activeSlot.action.kind === 'prfpset' && (
                      <div className="valet-row-2" style={{ marginTop: 6 }}>
                        <label className="valet-field">
                          <span>{tx('Curve Mode (.prfpset)', 'Modo de Curva (.prfpset)')}</span>
                          <PmSelect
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
                            <option value="baked">
                              {tx('Faithful Curve (Frame-by-frame baked)', 'Curva Fiel (Baked frame a frame)')}
                            </option>
                            <option value="exact">
                              {tx('Original Preset Keyframes', 'Keyframes Originais do Preset')}
                            </option>
                          </PmSelect>
                        </label>
                      </div>
                    )}

                    {activeSlot.action.kind === 'tray' && (
                      <div className="valet-row-2" style={{ marginTop: 6 }}>
                        <label className="valet-field">
                          <span>{tx('Tray Mode', 'Modo do Tray')}</span>
                          <PmSelect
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
                            <option value="insert">
                              {tx('Insert Clips + Effects', 'Inserir Clipes + Efeitos')}
                            </option>
                            <option value="apply">
                              {tx('Apply Effects Only to Selection', 'Aplicar só Efeitos na Seleção')}
                            </option>
                          </PmSelect>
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
                                    label: isDefaultSlotLabel(prev.label) ? ef.name : prev.label,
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
                                    label: isDefaultSlotLabel(prev.label) ? p.name : prev.label,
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
                                  {formatAnchorTypeBadge(anchor, lang)}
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
                                    label: isDefaultSlotLabel(prev.label) ? p.name : prev.label,
                                    action: { kind: 'plate', plateId: p.id },
                                  }))
                                }
                              >
                                <span>{p.name}</span>
                                <span className="valet-picker-tag">
                                  {p.components.length} {tx('fx', 'ef.')}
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
                                    label: isDefaultSlotLabel(prev.label) ? m.name : prev.label,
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
                                    label: isDefaultSlotLabel(prev.label) ? t.name : prev.label,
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
                                  {t.clips.length} {tx('clip(s)', 'clipe(s)')}
                                </span>
                              </button>
                            );
                          })}
                      {activeSlot.action.kind === 'prfpset' &&
                        premierePresets.length === 0 && (
                          <div className="valet-action-hint" style={{ padding: '6px' }}>
                            {tx(
                              'No .prfpset preset loaded. Import a .prfpset file in the Effects tab before saving this button.',
                              'Nenhum preset .prfpset carregado. Importe um arquivo .prfpset na aba Effects antes de salvar este botão.',
                            )}
                          </div>
                        )}
                      {activeSlot.action.kind === 'plate' &&
                        albertPlates.length === 0 && (
                          <div className="valet-action-hint" style={{ padding: '6px' }}>
                            {tx(
                              'No Plate saved in Albert. Save a Plate in the Effects / Controls tab first.',
                              'Nenhum Plate salvo no Albert. Salve um Plate na aba Effects / Controls primeiro.',
                            )}
                          </div>
                        )}
                      {activeSlot.action.kind === 'mogrt' &&
                        mogrtItems.length === 0 && (
                          <div className="valet-action-hint" style={{ padding: '6px' }}>
                            {tx(
                              'No MOGRT indexed in the library. Add a folder with MOGRTs in Settings.',
                              'Nenhum MOGRT indexado na biblioteca. Adicione uma pasta com MOGRTs nas Configurações.',
                            )}
                          </div>
                        )}
                      {activeSlot.action.kind === 'tray' &&
                        traysItems.length === 0 && (
                          <div className="valet-action-hint" style={{ padding: '6px' }}>
                            {tx(
                              'No Tray saved in this profile. Capture a Tray in the Trays tab first.',
                              'Nenhum Tray salvo neste perfil. Capture um Tray na aba Trays primeiro.',
                            )}
                          </div>
                        )}
                    </div>
                  </div>
                )}
              </>
            )
          )}
        </div>

        {(modalError || validationWarning) && (
          <div style={{ padding: '0 14px 8px' }}>
            <div className={`valet-feedback ${modalError ? 'error' : 'warn'}`} role="alert">
              <span className="valet-feedback-text">{modalError ?? validationWarning}</span>
              {modalError && (
                <button
                  type="button"
                  className="valet-feedback-close"
                  onClick={() => setModalError(null)}
                  aria-label={tx('Close error', 'Fechar erro')}
                >
                  <X size={12} />
                </button>
              )}
            </div>
          </div>
        )}

        <div className="modal-footer">
          <button
            type="button"
            className="valet-btn-secondary"
            onClick={() => closeValetSlotEditor()}
          >
            {tx('Cancel', 'Cancelar')}
          </button>
          <button
            type="button"
            className="valet-btn-primary"
            disabled={Boolean(validationWarning)}
            onClick={handleSave}
          >
            <Check size={13} />
            <span>{tx('Save Button', 'Salvar Botão')}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
