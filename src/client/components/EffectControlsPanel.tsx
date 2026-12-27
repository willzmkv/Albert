import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  GripVertical,
  Pin,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import type {
  ClipEffectComponentInfo,
  ClipEffectKeyframeSpec,
  ClipEffectParamInfo,
  ClipEffectParamKind,
} from '../../shared/types';
import { useAlbertStore } from '../state/useAlbertStore';
import {
  buildEffectCurveGeometry,
  clamp01,
  curveYToValue,
  DEFAULT_CURVE_HEIGHT,
  DEFAULT_CURVE_WIDTH,
  formatCurveValue,
  xToCurveRatio,
} from './effectCurveGeometry';
import {
  extractEffectDragPayload,
  getActiveInternalEffectDrag,
  hasEffectDragInDataTransfer,
  markInternalEffectDragDropped,
} from '../workspace/effectDragBridge';
import {
  BLEND_MODE_OPTIONS,
  inferEffectParamBounds,
  isHiddenDuplicateBlendParam,
  isKeyboardEditableTarget,
  isNormalizedFramePoint,
  isOpacityBlendModeParam,
  makeEffectKeyframeId,
  parseEffectKeyframeId,
  pruneValidEffectKeyframeIds,
  toggleEffectKeyframeSelection,
} from './effectControlsHelpers';
import { resolveHeaderTimecode } from './curvesTimelineHelpers';
import { usePanelState } from '../state/usePanelState';
import { Dropdown } from './PremiereMenu';
import type { PausedEffect } from '../../shared/pausedEffects';

// Survives tab switches (the panel unmounts when its tab is not active).
let lastEcScrollTop = 0;
import { useI18n } from '../useI18n';
import { useKeepFocus } from '../useKeepFocus';

export interface EffectControlsPanelProps {
  /** Override visibility detection when hosted inside WorkspaceGroupPane (split/tabs). */
  isVisibleInWorkspace?: boolean;
  /** Callback to focus or open Curves side-by-side inside the workspace stack. */
  onOpenCurves?: () => void;
  /** Callback to focus or open Effects (Presets & Plug-ins) side-by-side inside the workspace stack. */
  onOpenEffects?: () => void;
}

function rgba255ToHex(rgba?: [number, number, number, number]): string {
  if (!rgba) return '#ffffff';
  const r = Math.max(0, Math.min(255, Math.round(rgba[1]))).toString(16).padStart(2, '0');
  const g = Math.max(0, Math.min(255, Math.round(rgba[2]))).toString(16).padStart(2, '0');
  const b = Math.max(0, Math.min(255, Math.round(rgba[3]))).toString(16).padStart(2, '0');
  return `#${r}${g}${b}`;
}

function hexToRgba255(hex: string, alpha = 255): [number, number, number, number] {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) || 0;
  const g = parseInt(clean.slice(2, 4), 16) || 0;
  const b = parseInt(clean.slice(4, 6), 16) || 0;
  return [alpha, r, g, b];
}

function collectNonIntrinsicFlags(
  components: ClipEffectComponentInfo[] | undefined,
): Record<number, boolean> {
  const out: Record<number, boolean> = {};
  for (const c of components ?? []) {
    if (!c.isIntrinsic) out[c.componentIndex] = true;
  }
  return out;
}

const blockHtml5DragProps = {
  draggable: false as const,
  onDragStart: (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  },
};

interface CurveKeyframeDragPreview {
  oldTicks: string;
  offsetRatio: number;
  value?: unknown;
}

const EFFECTS_ERROR_LIFETIME_MS = 20_000;

export const EffectControlsPanel: React.FC<EffectControlsPanelProps> = ({
  isVisibleInWorkspace,
  onOpenCurves,
  onOpenEffects,
}) => {
  const { tx } = useI18n();
  const activeTab = useAlbertStore((s) => s.activeTab);
  const clipEffectsState = useAlbertStore((s) => s.clipEffectsState);
  const effectsStatusNote = useAlbertStore((s) => s.effectsStatusNote);
  const effectsError = useAlbertStore((s) => s.effectsError);
  const applyingEffects = useAlbertStore((s) => s.applyingEffects);

  const clearEffectsError = useAlbertStore((s) => s.clearEffectsError);

  // An action refusal stays readable (background refreshes no longer wipe it) but does not linger forever.
  useEffect(() => {
    if (!effectsError) return undefined;
    const timer = setTimeout(clearEffectsError, EFFECTS_ERROR_LIFETIME_MS);
    return () => clearTimeout(timer);
  }, [effectsError, clearEffectsError]);
  const refreshClipEffects = useAlbertStore((s) => s.refreshClipEffects);
  const removeClipEffect = useAlbertStore((s) => s.removeClipEffect);
  const reorderClipEffects = useAlbertStore((s) => s.reorderClipEffects);
  const setClipEffectParam = useAlbertStore((s) => s.setClipEffectParam);
  const removeClipEffectKeyframes = useAlbertStore((s) => s.removeClipEffectKeyframes);
  const resetClipEffectParam = useAlbertStore((s) => s.resetClipEffectParam);
  const resetClipEffectComponent = useAlbertStore((s) => s.resetClipEffectComponent);
  const scrubClipPlayhead = useAlbertStore((s) => s.scrubClipPlayhead);
  const moveClipEffectKeyframe = useAlbertStore((s) => s.moveClipEffectKeyframe);
  const beginEffectsInteraction = useAlbertStore((s) => s.beginEffectsInteraction);
  const endEffectsInteraction = useAlbertStore((s) => s.endEffectsInteraction);
  const saveMultiEffectPreset = useAlbertStore((s) => s.saveMultiEffectPreset);
  const applyInstalledEffect = useAlbertStore((s) => s.applyInstalledEffect);
  const applySelectedCatalogEffects = useAlbertStore((s) => s.applySelectedCatalogEffects);
  const applySelectedEffectPresets = useAlbertStore((s) => s.applySelectedEffectPresets);
  const openValetSlotEditor = useAlbertStore((s) => s.openValetSlotEditor);
  const applyEffectStackPreset = useAlbertStore((s) => s.applyEffectStackPreset);
  const setActiveTab = useAlbertStore((s) => s.setActiveTab);
  const registerClipEffectsSync = useAlbertStore((s) => s.registerClipEffectsSync);
  const pausedEffects = useAlbertStore((s) => s.pausedEffects);
  const pauseClipEffect = useAlbertStore((s) => s.pauseClipEffect);
  const resumePausedEffect = useAlbertStore((s) => s.resumePausedEffect);
  const discardPausedEffect = useAlbertStore((s) => s.discardPausedEffect);

  const [expandedByKey, setExpandedByKey] = usePanelState<Record<string, boolean>>('ec.expanded', {});
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const hasClipForScroll = Boolean(clipEffectsState?.clipNodeId);
  const [selectedForStack, setSelectedForStack] = useState<Record<number, boolean>>(() =>
    collectNonIntrinsicFlags(clipEffectsState?.components),
  );
  const [stackPresetName, setStackPresetName] = useState<string>('');
  const [draggedCompIndex, setDraggedCompIndex] = useState<number | null>(null);
  const [dragOverCompIndex, setDragOverCompIndex] = useState<number | null>(null);
  const [effectDropActive, setEffectDropActive] = useState<boolean>(false);
  const [effectDropLabel, setEffectDropLabel] = useState<string>('');
  const [selectedKfIds, setSelectedKfIds] = useState<string[]>([]);
  const [selectedCompIndex, setSelectedCompIndex] = useState<number | null>(null);
  const dragEnterDepthRef = useRef<number>(0);

  const panelRef = useRef<HTMLDivElement | null>(null);
  useKeepFocus(panelRef);
  const lastClipIdRef = useRef<string | null>(null);
  const lastCompIndicesRef = useRef<Set<number>>(new Set());
  const dragGhostRef = useRef<HTMLDivElement | null>(null);
  const cleanupPlayheadScrubRef = useRef<(() => void) | null>(null);

  useEffect(() => () => cleanupPlayheadScrubRef.current?.(), []);

  useEffect(() => {
    if (!effectDropActive) return;
    const resetDrop = () => {
      dragEnterDepthRef.current = 0;
      setEffectDropActive(false);
    };
    window.addEventListener('dragend', resetDrop);
    window.addEventListener('drop', resetDrop);
    return () => {
      window.removeEventListener('dragend', resetDrop);
      window.removeEventListener('drop', resetDrop);
    };
  }, [effectDropActive]);

  const syncActive = isVisibleInWorkspace ?? activeTab === 'controls';

  useEffect(() => {
    if (!syncActive) return;
    return registerClipEffectsSync();
  }, [syncActive, registerClipEffectsSync]);

  // Clear or prune keyframe/component selections across clip switches and updates
  const currentClipId = clipEffectsState?.clipNodeId ?? null;
  useEffect(() => {
    setSelectedKfIds([]);
    setSelectedCompIndex(null);
  }, [currentClipId]);

  useEffect(() => {
    const comps = clipEffectsState?.components;
    setSelectedKfIds((prev) => {
      const pruned = pruneValidEffectKeyframeIds(prev, comps);
      return pruned.length === prev.length ? prev : pruned;
    });
    if (selectedCompIndex !== null && (!comps || !comps.some((c) => c.componentIndex === selectedCompIndex))) {
      setSelectedCompIndex(null);
    }
  }, [clipEffectsState?.components, selectedCompIndex]);

  const selectedKfSet = useMemo(() => new Set(selectedKfIds), [selectedKfIds]);

  const focusPanel = () => {
    panelRef.current?.focus({ preventScroll: true });
  };

  const handleSelectKeyframe = (kfId: string, additive: boolean, offsetRatio?: number) => {
    focusPanel();
    setSelectedCompIndex(null); // Delete is for the keyframe now: pressed twice, it must not remove the effect.
    setSelectedKfIds((prev) => toggleEffectKeyframeSelection(prev, kfId, additive));
    if (!additive && typeof offsetRatio === 'number' && Number.isFinite(offsetRatio)) {
      void scrubClipPlayhead(clamp01(offsetRatio));
    }
  };

  const handleDeleteSelectedKeyframes = async (overrideIds?: string[]) => {
    const ids = overrideIds ?? selectedKfIds;
    if (ids.length === 0 || !clipEffectsState?.clipNodeId) return;
    const parsed = ids
      .map(parseEffectKeyframeId)
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .map((x) => ({
        clipNodeId: clipEffectsState.clipNodeId!,
        componentIndex: x.componentIndex,
        paramIndex: x.paramIndex,
        ticks: x.ticks,
      }));
    if (parsed.length === 0) return;
    setSelectedKfIds((prev) => prev.filter((id) => !ids.includes(id)));
    await removeClipEffectKeyframes(parsed);
  };

  // The same key reaches both the React handler on the panel and the window listener: handle each native event once.
  const handledKeyEventsRef = useRef<WeakSet<Event>>(new WeakSet());
  const handlePanelKeyDown = (e: KeyboardEvent | React.KeyboardEvent) => {
    const nativeEvent: Event = 'nativeEvent' in e ? e.nativeEvent : e;
    if (handledKeyEventsRef.current.has(nativeEvent)) return;
    handledKeyEventsRef.current.add(nativeEvent);
    if (isKeyboardEditableTarget(e.target)) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (selectedKfIds.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        void handleDeleteSelectedKeyframes();
        return;
      }
      if (selectedCompIndex !== null && clipEffectsState?.components) {
        const targetComp = clipEffectsState.components.find(
          (c) => c.componentIndex === selectedCompIndex,
        );
        if (targetComp && !targetComp.isIntrinsic) {
          e.preventDefault();
          e.stopPropagation();
          setSelectedCompIndex(null);
          void removeClipEffect(targetComp.componentIndex);
        }
      }
      return;
    }
    if (e.key === 'Escape') {
      if (selectedKfIds.length > 0 || selectedCompIndex !== null) {
        setSelectedKfIds([]);
        setSelectedCompIndex(null);
      }
    }
  };

  const handlePanelKeyDownRef = useRef(handlePanelKeyDown);
  handlePanelKeyDownRef.current = handlePanelKeyDown;

  useEffect(() => {
    const onWindowKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace' && e.key !== 'Escape') return;
      const rootEl = panelRef.current;
      if (!rootEl) return;
      const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
      const focusInThisPanel = Boolean(activeEl && rootEl.contains(activeEl));
      if (!focusInThisPanel) return;
      handlePanelKeyDownRef.current(e);
    };
    window.addEventListener('keydown', onWindowKeyDown);
    return () => window.removeEventListener('keydown', onWindowKeyDown);
  }, []);

  const startPlayheadScrub = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    cleanupPlayheadScrubRef.current?.();
    const targetEl = e.currentTarget;
    const calcRatio = (clientX: number) => {
      const rect = targetEl.getBoundingClientRect();
      if (rect.width <= 0) return 0;
      return clamp01((clientX - rect.left) / rect.width);
    };
    beginEffectsInteraction();
    void scrubClipPlayhead(calcRatio(e.clientX));

    let finished = false;
    const cleanup = () => {
      if (finished) return;
      finished = true;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', cleanup);
      if (cleanupPlayheadScrubRef.current === cleanup) {
        cleanupPlayheadScrubRef.current = null;
      }
      endEffectsInteraction();
    };
    const onMove = (ev: PointerEvent) => {
      void scrubClipPlayhead(calcRatio(ev.clientX));
    };
    const onUp = (ev: PointerEvent) => {
      void scrubClipPlayhead(calcRatio(ev.clientX));
      cleanup();
    };
    cleanupPlayheadScrubRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', cleanup);
  };

  const compSignature = (clipEffectsState?.components ?? [])
    .map((c) => `${c.componentIndex}:${c.matchName}:${c.isIntrinsic ? 1 : 0}`)
    .join('|');

  // Reset expanded/selected effects when switching timeline clips; preserve user toggles on same clip
  useEffect(() => {
    const comps = clipEffectsState?.components ?? [];
    const nonIntrinsicIndices = new Set<number>();
    const nextDefaults: Record<number, boolean> = {};
    for (const c of comps) {
      if (!c.isIntrinsic) {
        nonIntrinsicIndices.add(c.componentIndex);
        nextDefaults[c.componentIndex] = true;
      }
    }
    const currentClipId = clipEffectsState?.clipNodeId ?? null;
    const clipChanged = lastClipIdRef.current !== currentClipId;
    if (clipChanged) {
      lastClipIdRef.current = currentClipId;
      lastCompIndicesRef.current = nonIntrinsicIndices;
      setSelectedForStack({ ...nextDefaults });
      return;
    }
    const prevKnown = lastCompIndicesRef.current;
    lastCompIndicesRef.current = nonIntrinsicIndices;
    const mergeFlags = (prev: Record<number, boolean>): Record<number, boolean> => {
      const merged: Record<number, boolean> = {};
      for (const idx of nonIntrinsicIndices) {
        merged[idx] =
          prevKnown.has(idx) && Object.prototype.hasOwnProperty.call(prev, idx)
            ? Boolean(prev[idx])
            : true;
      }
      return merged;
    };
    setSelectedForStack(mergeFlags);
  }, [clipEffectsState?.clipNodeId, compSignature]);

  // Restore the list scroll position after returning to this tab.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = lastEcScrollTop;
  }, [hasClipForScroll]);

  const selectedStackIndices = useMemo(
    () =>
      Object.entries(selectedForStack)
        .filter(([, checked]) => checked)
        .map(([idx]) => Number(idx))
        .sort((a, b) => a - b),
    [selectedForStack],
  );

  const handleSaveStack = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stackPresetName.trim() || selectedStackIndices.length === 0) return;
    const ok = await saveMultiEffectPreset(stackPresetName, selectedStackIndices);
    if (ok) {
      setStackPresetName('');
    }
  };

  const toggleCheckedForStack = (idx: number) => {
    setSelectedForStack((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  const openCurvesPanel = () => {
    if (onOpenCurves) {
      onOpenCurves();
    } else {
      setActiveTab('curves');
    }
  };

  const openEffectsPanel = () => {
    if (onOpenEffects) {
      onOpenEffects();
    } else {
      setActiveTab('effects');
    }
  };

  const components = clipEffectsState?.components ?? [];

  const handlePanelDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!hasEffectDragInDataTransfer(e.dataTransfer)) return;
    e.preventDefault();
    dragEnterDepthRef.current += 1;
    setEffectDropActive(true);
    setEffectDropLabel(getActiveInternalEffectDrag()?.payload.label ?? tx('Effect', 'Efeito'));
  };

  const handlePanelDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!hasEffectDragInDataTransfer(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!effectDropActive) {
      setEffectDropActive(true);
      setEffectDropLabel(getActiveInternalEffectDrag()?.payload.label ?? tx('Effect', 'Efeito'));
    }
  };

  const handlePanelDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!hasEffectDragInDataTransfer(e.dataTransfer)) return;
    dragEnterDepthRef.current = Math.max(0, dragEnterDepthRef.current - 1);
    if (dragEnterDepthRef.current === 0 || !e.currentTarget.contains(e.relatedTarget as Node | null)) {
      dragEnterDepthRef.current = 0;
      setEffectDropActive(false);
    }
  };

  const handlePanelDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (!hasEffectDragInDataTransfer(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    dragEnterDepthRef.current = 0;
    setEffectDropActive(false);
    const payload = markInternalEffectDragDropped() ?? extractEffectDragPayload(e.dataTransfer);
    if (!payload) return;
    if (!clipEffectsState?.clipNodeId) {
      useAlbertStore.setState({
        effectsStatusNote: tx(
          'Select a clip in the timeline before dropping an effect into Effect Controls.',
          'Selecione um clipe na timeline antes de soltar um efeito no Effect Controls.',
        ),
      });
      return;
    }
    if (payload.payloadKind === 'catalog' && payload.effects && payload.effects.length > 0) {
      if (payload.effects.length === 1) {
        const fx = payload.effects[0];
        void applyInstalledEffect(fx.effectName, fx.effectKind);
      } else {
        void applySelectedCatalogEffects(
          payload.effects.map((fx) => ({ name: fx.effectName, kind: fx.effectKind })),
        );
      }
      return;
    }
    if (payload.payloadKind === 'preset') {
      if (payload.presets && payload.presets.length > 0) {
        void applySelectedEffectPresets(payload.presets);
      } else if (payload.components && payload.components.length > 0) {
        void applyEffectStackPreset({
          id: `drop-preset-${Date.now()}`,
          name: payload.label || 'Preset',
          folderPath: 'Drop',
          source: 'albert',
          createdAt: new Date().toISOString(),
          components: payload.components,
        });
      }
    }
  };

  return (
    <div
      ref={panelRef}
      tabIndex={-1}
      className={`effects-container effect-controls-panel ${effectDropActive ? 'ec-external-drop-active' : ''}`}
      onKeyDown={(e) => handlePanelKeyDown(e)}
      // In the capture phase: the timeline stops the event, and without focus here the Delete key does nothing.
      onPointerDownCapture={(e) => {
        if (!isKeyboardEditableTarget(e.target)) {
          focusPanel();
        }
      }}
      onDragEnter={handlePanelDragEnter}
      onDragOver={handlePanelDragOver}
      onDragLeave={handlePanelDragLeave}
      onDrop={handlePanelDrop}
    >
      <div ref={dragGhostRef} className="effects-drag-ghost" aria-hidden="true" />
      {effectDropActive && (
        <div className="ec-external-drop-overlay" aria-hidden="true">
          <div className="ec-external-drop-badge">
            <Wand2 size={14} />
            <span>
              {clipEffectsState?.clipNodeId
                ? tx(
                    `Drop to apply "${effectDropLabel}" to ${clipEffectsState.clipName ?? 'clip'}`,
                    `Solte para aplicar "${effectDropLabel}" em ${clipEffectsState.clipName ?? 'clipe'}`,
                  )
                : tx(
                    `Select a clip on the timeline to apply "${effectDropLabel}"`,
                    `Selecione um clipe na timeline para aplicar "${effectDropLabel}"`,
                  )}
            </span>
          </div>
        </div>
      )}

      <div className="edit-toolbar">
        {/* The clip name lives in the timeline header below; keep this slot for layout balance. */}
        <div style={{ minWidth: 0 }} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          {selectedKfIds.length > 0 && (
            <button
              type="button"
              className="icon-btn ec-delete-kf-btn"
              title={tx(
                `Delete ${selectedKfIds.length} selected keyframe(s) (Delete)`,
                `Apagar ${selectedKfIds.length} keyframe(s) selecionado(s) (Delete)`,
              )}
              aria-label={tx('Delete selected keyframes', 'Apagar keyframes selecionados')}
              onClick={() => void handleDeleteSelectedKeyframes()}
            >
              <Trash2 size={11} />
              <span>{tx(`Delete (${selectedKfIds.length} kf)`, `Apagar (${selectedKfIds.length} kf)`)}</span>
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            title={tx('Open Effects (Presets & Plug-ins) alongside', 'Abrir painel Effects (Presets & Plug-ins) ao lado')}
            onClick={openEffectsPanel}
          >
            <Wand2 size={12} />
            <span className="ec-toolbar-btn-label">Effects</span>
          </button>
          <button
            type="button"
            className="icon-btn"
            title={tx('Open Curves panel alongside', 'Abrir painel Curves ao lado')}
            onClick={openCurvesPanel}
          >
            <Activity size={12} />
            <span className="ec-toolbar-btn-label">Curves</span>
          </button>
          <button
            type="button"
            className="icon-btn"
            title={tx(
              'Reload controls for the selected clip in Premiere',
              'Recarregar controles do clipe selecionado no Premiere',
            )}
            aria-label={tx('Reload clip controls', 'Recarregar controles do clipe')}
            onClick={() => void refreshClipEffects()}
          >
            <RefreshCw size={12} />
          </button>
        </div>
      </div>

      {effectsError && (
        <div className="effects-error-banner">
          <span>{effectsError}</span>
          <button
            type="button"
            className="effects-error-close"
            onClick={clearEffectsError}
            aria-label={tx('Close error', 'Fechar erro')}
          >
            <X size={12} />
          </button>
        </div>
      )}
      {effectsStatusNote && <div className="effects-status-banner">{effectsStatusNote}</div>}

      <div className="effects-body ec-root">
        {!clipEffectsState?.clipNodeId ? (
          <div className="empty-state" style={{ flex: 1 }}>
            <SlidersHorizontal size={28} color="#6e6e78" />
            <div style={{ fontWeight: 600 }}>
              {tx('No clip selected on Timeline', 'Nenhum clipe selecionado na Timeline')}
            </div>
            <div style={{ fontSize: 11, maxWidth: 280 }}>
              {tx(
                'Select a video or audio clip in the active sequence to adjust sliders, keyframes, curves, and remove or save effects as a preset.',
                'Selecione um clipe de vídeo ou áudio na sequência ativa para ajustar sliders, keyframes, curvas e remover ou salvar efeitos como preset.',
              )}
            </div>
          </div>
        ) : (
          <div
            className="effects-scroll"
            ref={scrollRef}
            onScroll={(e) => {
              lastEcScrollTop = e.currentTarget.scrollTop;
            }}
          >
            <form className="effects-stack-box" onSubmit={handleSaveStack}>
              <div className="curves-section-head">
                <span style={{ fontWeight: 600, fontSize: 11 }}>
                  {tx(
                    `Save applied effects as 1 Plate (${selectedStackIndices.length} checked)`,
                    `Salvar efeitos aplicados em 1 Plate (${selectedStackIndices.length} marcado(s))`,
                  )}
                </span>
                <span className="curves-badge">
                  {tx('Check "Preset" on fx below', 'Marque "Preset" nos fx abaixo')}
                </span>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <input
                  type="text"
                  className="prop-input"
                  style={{ flex: 1, minWidth: 120 }}
                  value={stackPresetName}
                  placeholder={tx(
                    'Combo preset name (e.g. Look Glow + Blur)',
                    'Nome do preset combo (ex.: Look Glow + Blur)',
                  )}
                  onChange={(e) => setStackPresetName(e.target.value)}
                  {...blockHtml5DragProps}
                />
                <button
                  type="submit"
                  className="curves-apply-btn"
                  style={{ flex: '0 0 auto', padding: '0 10px' }}
                  disabled={!stackPresetName.trim() || selectedStackIndices.length === 0}
                >
                  <BookmarkPlus size={12} />
                  <span>{tx(`Save (${selectedStackIndices.length})`, `Salvar (${selectedStackIndices.length})`)}</span>
                </button>
                {selectedStackIndices.length > 0 ? (
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ flex: '0 0 auto', padding: '0 8px' }}
                    title={tx('Uncheck all effects marked for preset', 'Desmarcar todos os efeitos marcados para preset')}
                    onClick={() => setSelectedForStack({})}
                  >
                    <X size={11} />
                    <span>{tx('Uncheck', 'Desmarcar')}</span>
                  </button>
                ) : (
                  components.some((c) => !c.isIntrinsic) && (
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ flex: '0 0 auto', padding: '0 8px' }}
                      title={tx('Check all added effects', 'Marcar todos os efeitos inseridos')}
                      onClick={() => {
                        const allAdded: Record<number, boolean> = {};
                        for (const c of components) {
                          if (!c.isIntrinsic) allAdded[c.componentIndex] = true;
                        }
                        setSelectedForStack(allAdded);
                      }}
                    >
                      <Check size={11} />
                      <span>{tx('Check all', 'Marcar')}</span>
                    </button>
                  )
                )}
              </div>
            </form>

            <div className="ec-timeline-header">
              <div className="ec-timeline-clip-meta">
                <strong style={{ fontSize: 11 }}>{clipEffectsState.clipName}</strong>
                <span className="ec-meta-sub">
                  {clipEffectsState.sequenceWidth ?? 1920}x{clipEffectsState.sequenceHeight ?? 1080} ·{' '}
                  {Math.round(clipEffectsState.fps)}fps
                </span>
              </div>
              <div className="ec-timeline-pane">
              <div className="ec-timeline-ruler">
                <div
                  className="ec-ruler-bar"
                  title={tx(
                    'Click or drag to scrub playhead on clip',
                    'Clique ou arraste para mover o playhead no clipe',
                  )}
                  onPointerDown={startPlayheadScrub}
                  {...blockHtml5DragProps}
                >
                  <span className="ec-ruler-label ec-ruler-label-start">0.0s</span>
                  <span className="ec-ruler-label ec-ruler-label-end">
                    {clipEffectsState.durationSeconds.toFixed(1)}s
                  </span>
                  <div
                    className="ec-playhead-marker"
                    style={{ left: `${clamp01(clipEffectsState.playheadRatio ?? 0) * 100}%` }}
                  >
                    <span className="ec-playhead-cap" />
                  </div>
                </div>
              </div>
              <div
                className="ec-clip-bar"
                title={clipEffectsState.clipName ?? ''}
                onPointerDown={startPlayheadScrub}
                {...blockHtml5DragProps}
              >
                {clipEffectsState.clipName}
                <div
                  className="ec-playhead-marker"
                  style={{ left: `${clamp01(clipEffectsState.playheadRatio ?? 0) * 100}%` }}
                />
              </div>
              </div>
            </div>

            {(() => {
              const totalByKey = new Map<string, number>();
              for (const c of components) {
                const k = c.matchName || c.displayName;
                totalByKey.set(k, (totalByKey.get(k) ?? 0) + 1);
              }
              const movableIndices = components
                .filter((c) => !c.isIntrinsic)
                .map((c) => c.componentIndex);
              const moveByDelta = (compIdx: number, delta: -1 | 1) => {
                const pos = movableIndices.indexOf(compIdx);
                const nextPos = pos + delta;
                if (pos < 0 || nextPos < 0 || nextPos >= movableIndices.length) return;
                const nextOrder = movableIndices.slice();
                const tmp = nextOrder[pos];
                nextOrder[pos] = nextOrder[nextPos];
                nextOrder[nextPos] = tmp;
                void reorderClipEffects(nextOrder);
              };
              const handleDropOnCard = (targetCompIdx: number) => {
                if (draggedCompIndex === null || draggedCompIndex === targetCompIdx) {
                  setDraggedCompIndex(null);
                  setDragOverCompIndex(null);
                  return;
                }
                const fromPos = movableIndices.indexOf(draggedCompIndex);
                const toPos = movableIndices.indexOf(targetCompIdx);
                setDraggedCompIndex(null);
                setDragOverCompIndex(null);
                if (fromPos < 0 || toPos < 0) return;
                const nextOrder = movableIndices.slice();
                const [moved] = nextOrder.splice(fromPos, 1);
                nextOrder.splice(toPos, 0, moved);
                void reorderClipEffects(nextOrder);
              };

              const seenByKey = new Map<string, number>();
              return components.map((comp) => {
                const k = comp.matchName || comp.displayName;
                const nth = (seenByKey.get(k) ?? 0) + 1;
                seenByKey.set(k, nth);
                const total = totalByKey.get(k) ?? 1;
                const stateKey = `${k}${total > 1 ? `#${nth}` : ''}`;
                const isExpanded = expandedByKey[stateKey] ?? !comp.isIntrinsic;
                const movablePos = comp.isIntrinsic ? -1 : movableIndices.indexOf(comp.componentIndex);
                const canMoveUp = movablePos > 0;
                const canMoveDown = movablePos >= 0 && movablePos < movableIndices.length - 1;
                return (
                  <EffectComponentCard
                    key={`${comp.componentIndex}:${comp.matchName}`}
                    clipNodeId={clipEffectsState.clipNodeId!}
                    component={comp}
                    instanceLabel={total > 1 ? `#${nth}` : undefined}
                    playheadRatio={clipEffectsState.playheadRatio ?? 0}
                    durationSeconds={clipEffectsState.durationSeconds}
                    fps={clipEffectsState.fps}
                    seqWidth={clipEffectsState.sequenceWidth ?? 1920}
                    seqHeight={clipEffectsState.sequenceHeight ?? 1080}
                    expanded={isExpanded}
                    checkedForStack={Boolean(selectedForStack[comp.componentIndex])}
                    canMoveUp={canMoveUp}
                    canMoveDown={canMoveDown}
                    reorderingDisabled={applyingEffects}
                    isDragTarget={dragOverCompIndex === comp.componentIndex && draggedCompIndex !== comp.componentIndex}
                    isCardSelected={selectedCompIndex === comp.componentIndex}
                    selectedKfSet={selectedKfSet}
                    onSelectCard={() => setSelectedCompIndex(comp.componentIndex)}
                    onSelectKeyframe={handleSelectKeyframe}
                    onDeleteKeyframes={(ids) => void handleDeleteSelectedKeyframes(ids)}
                    onClearKeyframeSelection={() => setSelectedKfIds([])}
                    onResetParam={(paramIndex) =>
                      void resetClipEffectParam({
                        clipNodeId: clipEffectsState.clipNodeId!,
                        componentIndex: comp.componentIndex,
                        paramIndex,
                      })
                    }
                    onResetComponent={() =>
                      void resetClipEffectComponent({
                        clipNodeId: clipEffectsState.clipNodeId!,
                        componentIndex: comp.componentIndex,
                      })
                    }
                    onToggleExpanded={() => setExpandedByKey((prev) => ({ ...prev, [stateKey]: !(prev[stateKey] ?? !comp.isIntrinsic) }))}
                    onToggleChecked={() => toggleCheckedForStack(comp.componentIndex)}
                    onMoveUp={() => moveByDelta(comp.componentIndex, -1)}
                    onMoveDown={() => moveByDelta(comp.componentIndex, 1)}
                    onDragStartCard={(e) => {
                      setDraggedCompIndex(comp.componentIndex);
                      if (dragGhostRef.current && e.dataTransfer?.setDragImage) {
                        dragGhostRef.current.textContent = comp.displayName;
                        e.dataTransfer.setDragImage(dragGhostRef.current, 10, 10);
                      }
                    }}
                    onDragOverCard={() => {
                      if (draggedCompIndex !== null) {
                        setDragOverCompIndex(comp.componentIndex);
                      }
                    }}
                    onDropCard={() => handleDropOnCard(comp.componentIndex)}
                    onDragEndCard={() => {
                      setDraggedCompIndex(null);
                      setDragOverCompIndex(null);
                    }}
                    onRemoveComponent={() => void removeClipEffect(comp.componentIndex)}
                    onPinToValet={() =>
                      openValetSlotEditor({
                        prefillSlot: {
                          label: comp.displayName.slice(0, 18),
                          iconType: 'lucide',
                          iconValue: 'Wand2',
                          action: {
                            kind: 'effect',
                            effectName: comp.displayName,
                            isAudio: clipEffectsState.mediaType === 'audio',
                          },
                        },
                      })
                    }
                    onUpdateParam={setClipEffectParam}
                    onMoveKeyframe={moveClipEffectKeyframe}
                    onScrubPlayhead={startPlayheadScrub}
                    onScrubPlayheadRatio={(ratio) => void scrubClipPlayhead(ratio)}
                    onBeginInteraction={beginEffectsInteraction}
                    onEndInteraction={endEffectsInteraction}
                    onOpenCurves={openCurvesPanel}
                    onPauseEffect={() => void pauseClipEffect(comp.componentIndex)}
                  />
                );
              });
            })()}
            {pausedEffects
              .filter((p) => p.clipNodeId === clipEffectsState.clipNodeId)
              .map((p) => (
                <PausedEffectRow
                  key={p.id}
                  entry={p}
                  onResume={() => void resumePausedEffect(p.id)}
                  onDiscard={() => discardPausedEffect(p.id)}
                />
              ))}
            <div className="ec-footer">
              <span
                className="ec-footer-timecode"
                title={tx('Current sequence timecode', 'Timecode atual na sequência')}
              >
                {resolveHeaderTimecode(clipEffectsState)}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

const PausedEffectRow: React.FC<{
  entry: PausedEffect;
  onResume: () => void;
  onDiscard: () => void;
}> = ({ entry, onResume, onDiscard }) => {
  const { tx } = useI18n();
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="prop-group ec-paused">
      <div className="prop-group-header">
        <div className="ec-gh-left">
          <button
            type="button"
            className="ec-fx-badge ec-fx-toggle ec-fx-paused"
            title={tx(
              'Paused effect. Click to restore it with the same settings.',
              'Efeito pausado. Clique para restaurar com os mesmos ajustes.',
            )}
            aria-label={tx(`Restore ${entry.displayName}`, `Restaurar ${entry.displayName}`)}
            onClick={onResume}
          >
            fx
          </button>
          <span className="ec-paused-name">{entry.displayName}</span>
          <span className="curves-pill">{tx('paused', 'pausado')}</span>
          <span className="ec-paused-spacer" />
          {confirming ? (
            <>
              <button type="button" className="icon-btn ec-paused-discard-confirm" onClick={onDiscard}>
                {tx('Discard for good', 'Descartar de vez')}
              </button>
              <button type="button" className="icon-btn" onClick={() => setConfirming(false)}>
                {tx('Cancel', 'Cancelar')}
              </button>
            </>
          ) : (
            <button
              type="button"
              className="icon-btn"
              title={tx(
                'Discard the saved effect permanently (it will not come back)',
                'Descartar o efeito guardado de vez (ele não volta)',
              )}
              aria-label={tx(`Discard ${entry.displayName}`, `Descartar ${entry.displayName}`)}
              onClick={() => setConfirming(true)}
            >
              <X size={11} />
            </button>
          )}
        </div>
        <div className="ec-tl-fill" aria-hidden="true" />
      </div>
    </div>
  );
};

const EffectKeyframeCurveSvg: React.FC<{
  componentIndex: number;
  paramIndex: number;
  keyframes: ClipEffectKeyframeSpec[];
  paramKind: ClipEffectParamKind;
  paramDisplayName: string;
  minValue?: number;
  maxValue?: number;
  playheadRatio: number;
  durationSeconds: number;
  selectedKfSet: ReadonlySet<string>;
  dragPreview: CurveKeyframeDragPreview | null;
  onSelectKeyframe: (kfId: string, additive: boolean, offsetRatio?: number) => void;
  onClearKeyframeSelection: () => void;
  onPreviewKeyframe: (preview: CurveKeyframeDragPreview | null) => void;
  onCommitKeyframeMove: (opts: {
    oldTicks: string;
    newOffsetRatio: number;
    newValue?: unknown;
  }) => Promise<void>;
  onScrubPlayheadRatio: (ratio: number) => void;
  onBeginInteraction: () => void;
  onEndInteraction: () => void;
  onOpenCurves: () => void;
}> = ({
  componentIndex,
  paramIndex,
  keyframes,
  paramKind,
  paramDisplayName,
  minValue,
  maxValue,
  playheadRatio,
  durationSeconds,
  selectedKfSet,
  dragPreview,
  onSelectKeyframe,
  onClearKeyframeSelection,
  onPreviewKeyframe,
  onCommitKeyframeMove,
  onScrubPlayheadRatio,
  onBeginInteraction,
  onEndInteraction,
  onOpenCurves,
}) => {
  const { lang, tx } = useI18n();
  const plotRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const cleanupSvgDragRef = useRef<(() => void) | null>(null);
  const [plotWidth, setPlotWidth] = useState<number>(DEFAULT_CURVE_WIDTH);

  useEffect(() => () => cleanupSvgDragRef.current?.(), []);

  useEffect(() => {
    const el = plotRef.current;
    if (!el) return;
    const updateSize = () => {
      const w = Math.floor(el.getBoundingClientRect().width);
      if (w > 40) {
        setPlotWidth((prev) => (prev === w ? prev : w));
      }
    };
    updateSize();
    const obs = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateSize) : null;
    if (obs) obs.observe(el);
    window.addEventListener('resize', updateSize);
    return () => {
      obs?.disconnect();
      window.removeEventListener('resize', updateSize);
    };
  }, []);

  const geom = useMemo(
    () =>
      buildEffectCurveGeometry({
        keyframes,
        paramKind,
        width: plotWidth,
        height: DEFAULT_CURVE_HEIGHT,
        language: lang,
      }),
    [keyframes, paramKind, plotWidth, lang],
  );

  if (geom.mode === 'unsupported' || geom.channels.length === 0) {
    return null;
  }

  const phX =
    geom.padX + clamp01(playheadRatio) * Math.max(1, geom.width - geom.padX * 2);

  const handleSvgBackgroundPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.shiftKey && !e.ctrlKey && !e.metaKey) {
      onClearKeyframeSelection();
    }
    const svgEl = svgRef.current;
    if (!svgEl) return;
    cleanupSvgDragRef.current?.();

    const calcRatio = (clientX: number) => {
      const rect = svgEl.getBoundingClientRect();
      if (rect.width <= 0) return 0;
      const localX = ((clientX - rect.left) / rect.width) * geom.width;
      return xToCurveRatio(localX, geom.width, geom.padX);
    };

    onBeginInteraction();
    onScrubPlayheadRatio(calcRatio(e.clientX));

    let done = false;
    const cleanup = () => {
      if (done) return;
      done = true;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', cleanup);
      if (cleanupSvgDragRef.current === cleanup) cleanupSvgDragRef.current = null;
      onEndInteraction();
    };
    const onMove = (ev: PointerEvent) => {
      onScrubPlayheadRatio(calcRatio(ev.clientX));
    };
    const onUp = (ev: PointerEvent) => {
      onScrubPlayheadRatio(calcRatio(ev.clientX));
      cleanup();
    };
    cleanupSvgDragRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', cleanup);
  };

  const handlePointPointerDown = (
    e: React.PointerEvent<SVGRectElement>,
    channelMin: number,
    channelMax: number,
    pt: (typeof geom.channels)[number]['points'][number],
  ) => {
    if (e.button !== 0 || !pt.ticks) return;
    e.preventDefault();
    e.stopPropagation();
    const svgEl = svgRef.current;
    if (!svgEl) return;
    cleanupSvgDragRef.current?.();

    const startRect = svgEl.getBoundingClientRect();
    if (startRect.width <= 0 || startRect.height <= 0) return;

    const allowVertical = geom.mode === '1d' && paramKind === 'number';
    const fallbackBounds = inferEffectParamBounds(
      paramDisplayName,
      pt.value,
      minValue,
      maxValue,
    );
    const fallbackHalfRange = Math.max(5, (fallbackBounds.max - fallbackBounds.min) * 0.25);

    const computeNext = (clientX: number, clientY: number): { offsetRatio: number; value?: number } => {
      const localX = ((clientX - startRect.left) / startRect.width) * geom.width;
      const nextRatio = xToCurveRatio(localX, geom.width, geom.padX);
      if (!allowVertical) {
        return { offsetRatio: nextRatio };
      }
      const localY = Math.max(
        2,
        Math.min(geom.height - 2, ((clientY - startRect.top) / startRect.height) * geom.height),
      );
      let nextVal = curveYToValue(
        localY,
        channelMin,
        channelMax,
        geom.height,
        geom.padY,
        fallbackHalfRange,
      );
      if (typeof minValue === 'number' && Number.isFinite(minValue)) {
        nextVal = Math.max(minValue, nextVal);
      }
      if (typeof maxValue === 'number' && Number.isFinite(maxValue)) {
        nextVal = Math.min(maxValue, nextVal);
      }
      return { offsetRatio: nextRatio, value: Number(nextVal.toFixed(2)) };
    };

    const startX = e.clientX;
    const startY = e.clientY;
    const additiveSelect = e.shiftKey || e.ctrlKey || e.metaKey;
    const kfId = makeEffectKeyframeId(componentIndex, paramIndex, String(pt.ticks));
    let didMove = false;
    onBeginInteraction();
    let latest = computeNext(e.clientX, e.clientY);

    let done = false;
    const cleanupOnly = () => {
      if (done) return;
      done = true;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      if (cleanupSvgDragRef.current === cleanupOnly) cleanupSvgDragRef.current = null;
      onEndInteraction();
    };
    const onMove = (ev: PointerEvent) => {
      if (!didMove && (Math.abs(ev.clientX - startX) > 2 || Math.abs(ev.clientY - startY) > 2)) {
        didMove = true;
      }
      if (!didMove) return;
      latest = computeNext(ev.clientX, ev.clientY);
      onPreviewKeyframe({ oldTicks: pt.ticks, ...latest });
    };
    const onCancel = () => {
      cleanupOnly();
      onPreviewKeyframe(null);
    };
    const onUp = (ev: PointerEvent) => {
      if (!didMove && (Math.abs(ev.clientX - startX) > 2 || Math.abs(ev.clientY - startY) > 2)) {
        didMove = true;
      }
      latest = computeNext(ev.clientX, ev.clientY);
      cleanupOnly();
      const movedRatio = Math.abs(latest.offsetRatio - pt.offsetRatio) > 0.0005;
      const movedVal =
        allowVertical &&
        latest.value !== undefined &&
        Math.abs(latest.value - pt.value) > 0.005;
      if (didMove && (movedRatio || movedVal)) {
        void onCommitKeyframeMove({
          oldTicks: pt.ticks,
          newOffsetRatio: latest.offsetRatio,
          ...(allowVertical && latest.value !== undefined ? { newValue: latest.value } : {}),
        }).finally(() => {
          onPreviewKeyframe(null);
        });
      } else {
        onPreviewKeyframe(null);
        onSelectKeyframe(kfId, additiveSelect, pt.offsetRatio);
      }
    };

    cleanupSvgDragRef.current = cleanupOnly;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  return (
    <div className="ec-curve-drawer" {...blockHtml5DragProps}>
      <div ref={plotRef} className="ec-curve-plot" {...blockHtml5DragProps}>
        <svg
          ref={svgRef}
          width={geom.width}
          height={geom.height}
          viewBox={`0 0 ${geom.width} ${geom.height}`}
          className="ec-curve-svg"
          onPointerDown={handleSvgBackgroundPointerDown}
        >
          <line
            x1={geom.padX}
            y1={geom.height / 2}
            x2={geom.width - geom.padX}
            y2={geom.height / 2}
            stroke="rgba(255,255,255,0.08)"
            strokeWidth="1"
          />
          <line
            x1={phX}
            y1={2}
            x2={phX}
            y2={geom.height - 2}
            stroke="rgba(61,139,255,0.75)"
            strokeWidth="1"
          />
          {geom.channels.map((ch) => (
            <path
              key={`path-${ch.id}`}
              d={ch.pathD}
              fill="none"
              stroke={ch.color}
              strokeWidth="1.6"
            />
          ))}
          {geom.channels.map((ch) =>
            ch.points.map((pt, idx) => {
              const isDragging = dragPreview !== null && dragPreview.oldTicks === pt.ticks;
              const kfId = pt.ticks ? makeEffectKeyframeId(componentIndex, paramIndex, String(pt.ticks)) : '';
              const isSelected = Boolean(kfId && selectedKfSet.has(kfId));
              const fill = isSelected
                ? '#3d8bff'
                : geom.mode === '2d'
                  ? ch.color
                  : pt.interp !== 0
                    ? '#4cc9b0'
                    : '#f5b942';
              const strokeColor = pt.outOfTrim
                ? '#ff7a7a'
                : isSelected || isDragging
                  ? '#ffffff'
                  : '#141418';
              const keyId = `${ch.id}-${pt.ticks || idx}`;
              const valLabel = formatCurveValue(pt.value, ch.span);
              const trimTag = pt.outOfTrim ? tx(' (out of trim)', ' (fora do corte)') : '';
              return (
                <rect
                  key={keyId}
                  className={`ec-curve-kf-handle ${pt.outOfTrim ? 'out-of-trim' : ''} ${isSelected ? 'selected' : ''} ${isDragging ? 'dragging' : ''}`}
                  x={pt.cx - 3}
                  y={pt.cy - 3}
                  width={6}
                  height={6}
                  transform={`rotate(45 ${pt.cx} ${pt.cy})`}
                  fill={fill}
                  stroke={strokeColor}
                  strokeWidth={pt.outOfTrim || isSelected || isDragging ? '1.2' : '0.9'}
                  onPointerDown={(e) => handlePointPointerDown(e, ch.min, ch.max, pt)}
                  // An attribute, not a <title> child: see tooltips.ts.
                  {...{
                    title: tx(
                      `${ch.label}: ${valLabel} | t=${pt.relSeconds.toFixed(2)}s${trimTag} — click to select, drag to edit or press Delete`,
                      `${ch.label}: ${valLabel} | t=${pt.relSeconds.toFixed(2)}s${trimTag} — clique para selecionar, arraste para editar ou pressione Delete`,
                    ),
                  }}
                />
              );
            }),
          )}
        </svg>
      </div>
      <div className="ec-curve-meta">
        {dragPreview ? (
          <span className="ec-curve-drag-readout">
            t={(durationSeconds * dragPreview.offsetRatio).toFixed(2)}s
            {dragPreview.value !== undefined && typeof dragPreview.value === 'number'
              ? ` · ${dragPreview.value.toFixed(2)}`
              : ''}
          </span>
        ) : geom.mode === '2d' ? (
          <span className="ec-curve-meta-values">
            <span className="ec-curve-legend-x">
              X {formatCurveValue(geom.channels[0].min, geom.channels[0].span)}..
              {formatCurveValue(geom.channels[0].max, geom.channels[0].span)}
            </span>
            <span className="ec-curve-legend-y">
              Y {formatCurveValue(geom.channels[1].min, geom.channels[1].span)}..
              {formatCurveValue(geom.channels[1].max, geom.channels[1].span)}
            </span>
            <span>({geom.sortedCount} kf)</span>
          </span>
        ) : (
          <span>
            {geom.sortedCount} keyframes (
            {formatCurveValue(geom.channels[0].min, geom.channels[0].span)} ..{' '}
            {formatCurveValue(geom.channels[0].max, geom.channels[0].span)})
          </span>
        )}
        <button
          type="button"
          className="chip-btn"
          style={{ padding: '1px 6px', fontSize: 10 }}
          onClick={onOpenCurves}
          {...blockHtml5DragProps}
        >
          <Activity size={10} style={{ verticalAlign: 'middle', marginRight: 2 }} />
          Curves ↗
        </button>
      </div>
    </div>
  );
};

interface EffectComponentCardProps {
  onPauseEffect: () => void;
  clipNodeId: string;
  component: ClipEffectComponentInfo;
  instanceLabel?: string;
  playheadRatio: number;
  durationSeconds: number;
  fps: number;
  seqWidth: number;
  seqHeight: number;
  expanded: boolean;
  checkedForStack: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  reorderingDisabled: boolean;
  isDragTarget: boolean;
  isCardSelected: boolean;
  selectedKfSet: ReadonlySet<string>;
  onSelectCard: () => void;
  onSelectKeyframe: (kfId: string, additive: boolean, offsetRatio?: number) => void;
  onDeleteKeyframes: (ids: string[]) => void;
  onClearKeyframeSelection: () => void;
  onResetParam: (paramIndex: number) => void;
  onResetComponent: () => void;
  onToggleExpanded: () => void;
  onToggleChecked: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onDragStartCard: (e: React.DragEvent) => void;
  onDragOverCard: () => void;
  onDropCard: () => void;
  onDragEndCard: () => void;
  onRemoveComponent: () => void;
  onPinToValet: () => void;
  onUpdateParam: (opts: {
    clipNodeId?: string;
    componentIndex: number;
    paramIndex: number;
    kind: string;
    value?: unknown;
    colorValue?: number[];
    setTimeVarying?: boolean;
    toggleKeyframeAtPlayhead?: boolean;
  }) => Promise<void>;
  onMoveKeyframe: (opts: {
    clipNodeId?: string;
    componentIndex: number;
    paramIndex: number;
    kind: string;
    oldTicks: string;
    newOffsetRatio: number;
    newValue?: unknown;
  }) => Promise<void>;
  onScrubPlayhead: (e: React.PointerEvent<HTMLElement>) => void;
  onScrubPlayheadRatio: (ratio: number) => void;
  onBeginInteraction: () => void;
  onEndInteraction: () => void;
  onOpenCurves: () => void;
}

const EffectComponentCard: React.FC<EffectComponentCardProps> = ({
  clipNodeId,
  component,
  instanceLabel,
  playheadRatio,
  durationSeconds,
  fps,
  seqWidth,
  seqHeight,
  expanded,
  checkedForStack,
  canMoveUp,
  canMoveDown,
  reorderingDisabled,
  isDragTarget,
  isCardSelected,
  selectedKfSet,
  onSelectCard,
  onSelectKeyframe,
  onDeleteKeyframes,
  onClearKeyframeSelection,
  onResetParam,
  onResetComponent,
  onToggleExpanded,
  onToggleChecked,
  onMoveUp,
  onMoveDown,
  onDragStartCard,
  onDragOverCard,
  onDropCard,
  onDragEndCard,
  onRemoveComponent,
  onPinToValet,
  onUpdateParam,
  onMoveKeyframe,
  onScrubPlayhead,
  onScrubPlayheadRatio,
  onBeginInteraction,
  onEndInteraction,
  onOpenCurves,
  onPauseEffect,
}) => {
  const { tx } = useI18n();
  const stateKey = `${component.matchName || component.displayName}${instanceLabel ?? ''}`;
  const canReorder = !component.isIntrinsic && (canMoveUp || canMoveDown);
  return (
    <div
      className={`prop-group ${isCardSelected ? 'ec-card-selected' : ''} ${isDragTarget ? 'ec-card-drop-target' : ''}`}
      onDragOver={(e) => {
        if (hasEffectDragInDataTransfer(e.dataTransfer)) return;
        if (!canReorder || reorderingDisabled) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        onDragOverCard();
      }}
      onDrop={(e) => {
        if (hasEffectDragInDataTransfer(e.dataTransfer)) return;
        if (!canReorder || reorderingDisabled) return;
        e.preventDefault();
        onDropCard();
      }}
      onDragEnd={onDragEndCard}
    >
      <div className="prop-group-header" style={{ justifyContent: 'space-between', gap: 6 }}>
        <div className="ec-gh-left">
        <div
          style={{ display: 'flex', alignItems: 'center', gap: 5, flex: 1, minWidth: 0, cursor: 'pointer' }}
          onClick={() => {
            onSelectCard();
            onToggleExpanded();
          }}
        >
          {canReorder && (
            <span
              className="ec-drag-grip"
              title={tx(
                'Drag to reorder this effect in Premiere',
                'Arraste para reordenar este efeito no Premiere',
              )}
              draggable={!reorderingDisabled}
              onClick={(e) => e.stopPropagation()}
              onDragStart={(e) => {
                if (!canReorder || reorderingDisabled) {
                  e.preventDefault();
                  return;
                }
                e.stopPropagation();
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', component.displayName);
                onDragStartCard(e);
              }}
              onDragEnd={onDragEndCard}
            >
              <GripVertical size={11} />
            </span>
          )}
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          {component.isIntrinsic ? (
            <span
              className="ec-fx-badge"
              title={tx(
                'Built-in effect: Albert cannot pause it.',
                'Efeito nativo: o Albert não consegue pausá-lo.',
              )}
            >
              fx
            </span>
          ) : (
            <button
              type="button"
              className="ec-fx-badge ec-fx-toggle"
              title={tx(
                'Pause effect: removes it from the clip and saves its settings. Click its fx (struck through) below to restore.',
                'Pausar efeito: remove do clipe e guarda os ajustes. Clique no fx dele (riscado) abaixo para restaurar.',
              )}
              aria-label={tx(`Pause ${component.displayName}`, `Pausar ${component.displayName}`)}
              onClick={(e) => {
                e.stopPropagation();
                onPauseEffect();
              }}
            >
              fx
            </button>
          )}
          <span
            style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
            title={component.displayName}
          >
            {component.displayName}
          </span>
          {instanceLabel && <span className="curves-pill">{instanceLabel}</span>}
          {component.isIntrinsic && (
            <span className="curves-pill ec-intrinsic-pill">{tx('Intrinsic', 'Nativo')}</span>
          )}
        </div>
        <div className="ec-gh-actions" style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
          {canReorder && (
            <div className="ec-reorder-group" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                className="icon-btn ec-reorder-btn"
                disabled={reorderingDisabled || !canMoveUp}
                title={tx('Move effect up in Premiere stack', 'Mover efeito para cima na pilha do Premiere')}
                onClick={onMoveUp}
                aria-label={tx('Move effect up', 'Mover efeito para cima')}
              >
                <ArrowUp size={11} />
              </button>
              <button
                type="button"
                className="icon-btn ec-reorder-btn"
                disabled={reorderingDisabled || !canMoveDown}
                title={tx('Move effect down in Premiere stack', 'Mover efeito para baixo na pilha do Premiere')}
                onClick={onMoveDown}
                aria-label={tx('Move effect down', 'Mover efeito para baixo')}
              >
                <ArrowDown size={11} />
              </button>
            </div>
          )}
          <label
            className={`effects-stack-pill ec-plate-toggle ${checkedForStack ? 'active' : ''}`}
            title={tx(
              'Include this effect when saving multiple effects as 1 Plate (does not enable or disable the effect)',
              'Incluir este efeito ao salvar múltiplos efeitos como 1 Plate (não liga nem desliga o efeito)',
            )}
            onClick={(e) => e.stopPropagation()}
          >
            <input
              type="checkbox"
              checked={checkedForStack}
              aria-label={tx(
                `Include ${component.displayName} in the Plate`,
                `Incluir ${component.displayName} no Plate`,
              )}
              onChange={onToggleChecked}
              {...blockHtml5DragProps}
            />
            <BookmarkPlus size={12} />
          </label>
          <button
            type="button"
            className="icon-btn ec-comp-reset-btn"
            style={{ height: 20, padding: '0 5px' }}
            title={tx(
              `Reset "${component.displayName}" to original values and clear keyframes`,
              `Restaurar "${component.displayName}" para valores originais e remover keyframes`,
            )}
            aria-label={tx(
              `Reset ${component.displayName} effect`,
              `Restaurar efeito ${component.displayName}`,
            )}
            onClick={(e) => {
              e.stopPropagation();
              onSelectCard();
              onResetComponent();
            }}
          >
            <RotateCcw size={11} />
          </button>
          {!component.isIntrinsic && (
            <>
              <button
                type="button"
                className="icon-btn"
                style={{ height: 20, padding: '0 5px' }}
                title={tx('Pin this effect to Valet', 'Fixar este efeito no Valet')}
                aria-label={tx(
                  `Pin ${component.displayName} to Valet`,
                  `Fixar ${component.displayName} no Valet`,
                )}
                onClick={(e) => {
                  e.stopPropagation();
                  onPinToValet();
                }}
              >
                <Pin size={11} />
              </button>
              <button
                type="button"
                className="icon-btn ec-remove-btn"
                style={{ height: 20, padding: '0 5px' }}
                title={tx('Remove this effect from clip (Delete)', 'Remover este efeito do clipe (Delete)')}
                aria-label={tx(`Remove ${component.displayName}`, `Remover ${component.displayName}`)}
                onClick={(e) => {
                  e.stopPropagation();
                  onRemoveComponent();
                }}
              >
                <Trash2 size={11} />
              </button>
            </>
          )}
        </div>
        </div>
        <div className="ec-tl-fill" aria-hidden="true">
          <div className="ec-playhead-marker" style={{ left: `${clamp01(playheadRatio) * 100}%` }} />
        </div>
      </div>

      {expanded && (
        <div className="prop-group-body" style={{ padding: '4px 6px' }} {...blockHtml5DragProps}>
          {component.properties.length === 0 ? (
            <div style={{ fontSize: 11, color: '#9b9ba5', padding: '4px 2px' }}>
              {tx(
                'No parameters exposed by host. Use the plug-in’s native UI in Premiere if available.',
                'Nenhum parâmetro exposto pelo host. Use a UI nativa do plugin no Premiere se houver.',
              )}
            </div>
          ) : (
            component.properties
              .filter((param) => !isHiddenDuplicateBlendParam(component.matchName, param.paramIndex))
              .map((param) => (
              <EffectParamControl
                key={param.paramIndex}
                stateKey={stateKey}
                componentMatchName={component.matchName}
                clipNodeId={clipNodeId}
                componentIndex={component.componentIndex}
                param={param}
                playheadRatio={playheadRatio}
                durationSeconds={durationSeconds}
                fps={fps}
                seqWidth={seqWidth}
                seqHeight={seqHeight}
                selectedKfSet={selectedKfSet}
                onSelectKeyframe={onSelectKeyframe}
                onDeleteKeyframes={onDeleteKeyframes}
                onClearKeyframeSelection={onClearKeyframeSelection}
                onResetParam={() => onResetParam(param.paramIndex)}
                onUpdateParam={onUpdateParam}
                onMoveKeyframe={onMoveKeyframe}
                onScrubPlayhead={onScrubPlayhead}
                onScrubPlayheadRatio={onScrubPlayheadRatio}
                onBeginInteraction={onBeginInteraction}
                onEndInteraction={onEndInteraction}
                onOpenCurves={onOpenCurves}
              />
            ))
          )}
        </div>
      )}
    </div>
  );
};

interface EffectParamControlProps {
  stateKey: string;
  componentMatchName: string;
  clipNodeId: string;
  componentIndex: number;
  param: ClipEffectParamInfo;
  playheadRatio: number;
  durationSeconds: number;
  fps: number;
  seqWidth: number;
  seqHeight: number;
  selectedKfSet: ReadonlySet<string>;
  onSelectKeyframe: (kfId: string, additive: boolean, offsetRatio?: number) => void;
  onDeleteKeyframes: (ids: string[]) => void;
  onClearKeyframeSelection: () => void;
  onResetParam: () => void;
  onUpdateParam: EffectComponentCardProps['onUpdateParam'];
  onMoveKeyframe: EffectComponentCardProps['onMoveKeyframe'];
  onScrubPlayhead: (e: React.PointerEvent<HTMLElement>) => void;
  onScrubPlayheadRatio: (ratio: number) => void;
  onBeginInteraction: () => void;
  onEndInteraction: () => void;
  onOpenCurves: () => void;
}

/** A number field that shows what is being typed, so that it can be emptied or hold a lone "-" for a moment. */
const NumberField: React.FC<Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value'> & { value: number }> = ({
  value,
  onChange,
  onBlur,
  ...rest
}) => {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <input
      {...rest}
      type="number"
      value={typed ?? value}
      onChange={(e) => {
        setTyped(e.target.value);
        onChange?.(e);
      }}
      onBlur={(e) => {
        setTyped(null);
        onBlur?.(e);
      }}
    />
  );
};

const EffectParamControl: React.FC<EffectParamControlProps> = ({
  stateKey,
  componentMatchName,
  clipNodeId,
  componentIndex,
  param,
  playheadRatio,
  durationSeconds,
  fps,
  seqWidth,
  seqHeight,
  selectedKfSet,
  onSelectKeyframe,
  onDeleteKeyframes,
  onClearKeyframeSelection,
  onResetParam,
  onUpdateParam,
  onMoveKeyframe,
  onScrubPlayhead,
  onScrubPlayheadRatio,
  onBeginInteraction,
  onEndInteraction,
  onOpenCurves,
}) => {
  const { tx } = useI18n();
  const [openParams, setOpenParams] = usePanelState<Record<string, boolean>>('ec.openParams', {});
  const paramStateKey = `${stateKey}|${param.paramIndex}`;
  const detailOpen = Boolean(openParams[paramStateKey]);
  const setDetailOpen = (update: (open: boolean) => boolean) =>
    setOpenParams((prev) => ({ ...prev, [paramStateKey]: update(Boolean(prev[paramStateKey])) }));
  const [dragPreview, setDragPreview] = useState<CurveKeyframeDragPreview | null>(null);
  const laneRef = useRef<HTMLDivElement | null>(null);
  const cleanupSliderInteractionRef = useRef<(() => void) | null>(null);
  const cleanupLaneDragRef = useRef<(() => void) | null>(null);
  const numberFocusActiveRef = useRef<boolean>(false);

  useEffect(
    () => () => {
      cleanupSliderInteractionRef.current?.();
      cleanupLaneDragRef.current?.();
      if (numberFocusActiveRef.current) {
        numberFocusActiveRef.current = false;
        onEndInteraction();
      }
    },
    [],
  );

  const rawKfs = param.keyframes ?? [];
  const kfs = useMemo(() => {
    if (!dragPreview) return rawKfs;
    return rawKfs.map((kf) => {
      if (String(kf.ticks ?? '') !== dragPreview.oldTicks) return kf;
      return {
        ...kf,
        offsetRatio: dragPreview.offsetRatio,
        relSeconds: durationSeconds * dragPreview.offsetRatio,
        ...(dragPreview.value !== undefined ? { value: dragPreview.value } : {}),
      };
    });
  }, [rawKfs, dragPreview, durationSeconds]);

  const hasCurveData = kfs.length >= 2 && param.kind !== 'opaque' && param.kind !== 'color';
  const showCurveDrawer = hasCurveData && detailOpen;
  const frameTolRatio =
    durationSeconds > 0 && fps > 0 ? Math.min(0.03, 0.75 / (durationSeconds * fps)) : 0.015;
  const hasKeyAtPlayhead = kfs.some(
    (kf) => Math.abs(kf.offsetRatio - playheadRatio) <= frameTolRatio,
  );

  const startSliderInteraction = (e: React.PointerEvent<HTMLInputElement>) => {
    if (e.button !== 0) return;
    cleanupSliderInteractionRef.current?.();
    onBeginInteraction();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      if (cleanupSliderInteractionRef.current === finish) {
        cleanupSliderInteractionRef.current = null;
      }
      onEndInteraction();
    };
    cleanupSliderInteractionRef.current = finish;
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  };

  const handleNumberFocus = () => {
    if (!numberFocusActiveRef.current) {
      numberFocusActiveRef.current = true;
      onBeginInteraction();
    }
  };

  const handleNumberBlur = () => {
    if (numberFocusActiveRef.current) {
      numberFocusActiveRef.current = false;
      onEndInteraction();
    }
  };

  const handleLaneKeyframePointerDown = (
    e: React.PointerEvent<HTMLSpanElement>,
    kf: ClipEffectKeyframeSpec,
  ) => {
    if (e.button !== 0 || !kf.ticks) return;
    e.preventDefault();
    e.stopPropagation();
    const laneEl = laneRef.current;
    if (!laneEl) return;
    cleanupLaneDragRef.current?.();

    const calcRatio = (clientX: number) => {
      const rect = laneEl.getBoundingClientRect();
      if (rect.width <= 0) return clamp01(kf.offsetRatio);
      return clamp01((clientX - rect.left) / rect.width);
    };

    const oldTicks = String(kf.ticks);
    const kfId = makeEffectKeyframeId(componentIndex, param.paramIndex, oldTicks);
    const additiveSelect = e.shiftKey || e.ctrlKey || e.metaKey;
    const startX = e.clientX;
    const startY = e.clientY;
    let didMove = false;
    onBeginInteraction();
    let latestRatio = calcRatio(e.clientX);

    let done = false;
    const cleanupOnly = () => {
      if (done) return;
      done = true;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      if (cleanupLaneDragRef.current === cleanupOnly) cleanupLaneDragRef.current = null;
      onEndInteraction();
    };
    const onMove = (ev: PointerEvent) => {
      if (!didMove && (Math.abs(ev.clientX - startX) > 2 || Math.abs(ev.clientY - startY) > 2)) {
        didMove = true;
      }
      if (!didMove) return;
      latestRatio = calcRatio(ev.clientX);
      setDragPreview({ oldTicks, offsetRatio: latestRatio });
    };
    const onCancel = () => {
      cleanupOnly();
      setDragPreview(null);
    };
    const onUp = (ev: PointerEvent) => {
      if (!didMove && (Math.abs(ev.clientX - startX) > 2 || Math.abs(ev.clientY - startY) > 2)) {
        didMove = true;
      }
      latestRatio = calcRatio(ev.clientX);
      cleanupOnly();
      if (didMove && Math.abs(latestRatio - kf.offsetRatio) > 0.0005) {
        void onMoveKeyframe({
          clipNodeId,
          componentIndex,
          paramIndex: param.paramIndex,
          kind: param.kind,
          oldTicks,
          newOffsetRatio: latestRatio,
        }).finally(() => {
          setDragPreview(null);
        });
      } else {
        setDragPreview(null);
        onSelectKeyframe(kfId, additiveSelect, kf.offsetRatio);
      }
    };

    cleanupLaneDragRef.current = cleanupOnly;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  const send = (patch: Partial<Parameters<EffectComponentCardProps['onUpdateParam']>[0]>) => {
    void onUpdateParam({
      clipNodeId,
      componentIndex,
      paramIndex: param.paramIndex,
      kind: param.kind,
      ...patch,
    });
  };

  const numVal = Number.isFinite(Number(param.value)) ? Number(param.value) : 0;
  const bounds = inferEffectParamBounds(
    param.displayName,
    numVal,
    param.minValue,
    param.maxValue,
  );
  const sliderMin = Math.min(bounds.min, Math.floor(numVal));
  const sliderMax = Math.max(bounds.max, Math.ceil(numVal));

  const selectedIdsInParam = kfs
    .map((kf) => (kf.ticks ? makeEffectKeyframeId(componentIndex, param.paramIndex, String(kf.ticks)) : ''))
    .filter((id) => Boolean(id && selectedKfSet.has(id)));

  const isBlendMode = isOpacityBlendModeParam(componentMatchName, param.paramIndex, param.kind);
  const canExpand = !isBlendMode && (hasCurveData || param.kind === 'number' || param.kind === 'point2d');
  const isNormalizedPoint = isNormalizedFramePoint(componentMatchName, param.paramIndex, param.kind);
  const safeSeqW = isNormalizedPoint && seqWidth > 0 ? seqWidth : 1;
  const safeSeqH = isNormalizedPoint && seqHeight > 0 ? seqHeight : 1;
  const pt: [number, number] | null =
    param.kind === 'point2d' && Array.isArray(param.value)
      ? [
          Number.isFinite(Number(param.value[0])) ? Number(param.value[0]) : 0.5,
          Number.isFinite(Number(param.value[1])) ? Number(param.value[1]) : 0.5,
        ]
      : null;
  const fmt = (n: number, digits: number) => Number(n.toFixed(digits));

  return (
    <div className="ec-param-wrap">
      <div className="ec-param-row">
        <div className="ec-param-left">
          <div className="ec-param-head">
            <button
              type="button"
              className="ec-chevron-btn"
              disabled={!canExpand}
              style={{ opacity: canExpand ? 1 : 0 }}
              title={
                detailOpen
                  ? tx('Collapse slider and curve graph', 'Recolher slider e gráfico da curva')
                  : tx('Expand slider and curve graph', 'Expandir slider e gráfico da curva')
              }
              aria-expanded={detailOpen}
              onClick={() => setDetailOpen((v) => !v)}
            >
              {detailOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
            </button>
            {isBlendMode ? (
              <span className="ec-stopwatch-spacer" aria-hidden="true" />
            ) : (
              <button
                type="button"
                className={`ec-stopwatch-btn ${param.isTimeVarying ? 'active' : ''}`}
                title={tx('Toggle Keyframes (Stopwatch)', 'Alternar Keyframes (Stopwatch)')}
                onClick={() => send({ setTimeVarying: !param.isTimeVarying })}
              >
                <Clock size={11} />
              </button>
            )}
            <span className="ec-param-name" title={param.displayName}>
              {param.displayName}
            </span>

            <div className="ec-inline-value">
              {isBlendMode && (
                <Dropdown
                  className="ec-blend-dropdown"
                  ariaLabel={tx('Blend Mode', 'Modo de mesclagem')}
                  value={String(Math.round(numVal))}
                  placeholder="Normal"
                  options={BLEND_MODE_OPTIONS.map((o) => ({
                    value: String(o.value),
                    label: o.label,
                    groupStart: o.groupStart,
                  }))}
                  onChange={(v) => send({ value: Number(v) })}
                />
              )}

              {param.kind === 'number' && !isBlendMode && (
                <NumberField
                  step={bounds.step}
                  className="ec-val-input"
                  value={fmt(numVal, 2)}
                  onFocus={handleNumberFocus}
                  onBlur={handleNumberBlur}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (Number.isFinite(v)) send({ value: v });
                  }}
                  {...blockHtml5DragProps}
                />
              )}

              {param.kind === 'boolean' && (
                <input
                  type="checkbox"
                  className="ec-val-check"
                  checked={Boolean(param.value)}
                  title={param.value ? tx('Enabled', 'Ativado') : tx('Disabled', 'Desativado')}
                  onChange={(e) => send({ value: e.target.checked })}
                  {...blockHtml5DragProps}
                />
              )}

              {param.kind === 'color' && (
                <>
                  <input
                    type="color"
                    className="ec-color-swatch"
                    value={rgba255ToHex(param.colorValue)}
                    onChange={(e) =>
                      send({ colorValue: hexToRgba255(e.target.value, param.colorValue?.[0] ?? 255) })
                    }
                    {...blockHtml5DragProps}
                  />
                  <span className="ec-color-hex">{rgba255ToHex(param.colorValue).toUpperCase()}</span>
                </>
              )}

              {pt && (
                <>
                  <NumberField
                    step={1}
                    className="ec-val-input"
                    aria-label={`${param.displayName} X (px)`}
                    value={fmt(pt[0] * safeSeqW, 1)}
                    onFocus={handleNumberFocus}
                    onBlur={handleNumberBlur}
                    onChange={(e) => {
                      const x = parseFloat(e.target.value);
                      if (Number.isFinite(x)) send({ value: [x / safeSeqW, pt[1]] });
                    }}
                    {...blockHtml5DragProps}
                  />
                  <NumberField
                    step={1}
                    className="ec-val-input"
                    aria-label={`${param.displayName} Y (px)`}
                    value={fmt(pt[1] * safeSeqH, 1)}
                    onFocus={handleNumberFocus}
                    onBlur={handleNumberBlur}
                    onChange={(e) => {
                      const y = parseFloat(e.target.value);
                      if (Number.isFinite(y)) send({ value: [pt[0], y / safeSeqH] });
                    }}
                    {...blockHtml5DragProps}
                  />
                </>
              )}

              {param.kind === 'opaque' && (
                <span className="ec-opaque-note">
                  {tx('Custom plug-in parameter', 'Parâmetro customizado do plugin')}
                </span>
              )}
            </div>

            {param.kind !== 'opaque' && !isBlendMode && (
              <button
                type="button"
                className={`ec-kf-add-btn ${hasKeyAtPlayhead ? 'active' : ''}`}
                title={
                  hasKeyAtPlayhead
                    ? tx('Remove keyframe at current playhead', 'Remover keyframe no playhead atual')
                    : tx('Add keyframe at current playhead', 'Adicionar keyframe no playhead atual')
                }
                onClick={() => send({ toggleKeyframeAtPlayhead: true })}
              >
                <span className="ec-kf-btn-diamond" />
              </button>
            )}
            {selectedIdsInParam.length > 0 && (
              <button
                type="button"
                className="ec-param-del-kf-btn"
                title={tx(
                  `Delete ${selectedIdsInParam.length} selected keyframe(s) (Delete)`,
                  `Apagar ${selectedIdsInParam.length} keyframe(s) selecionado(s) (Delete)`,
                )}
                aria-label={tx(
                  `Delete selected keyframes for ${param.displayName}`,
                  `Apagar keyframes selecionados de ${param.displayName}`,
                )}
                onClick={() => onDeleteKeyframes(selectedIdsInParam)}
              >
                <Trash2 size={10} />
              </button>
            )}
            {param.kind !== 'opaque' && (
              <button
                type="button"
                className="ec-reset-btn"
                title={
                  param.isTimeVarying || kfs.length > 0
                    ? tx(
                        'Reset parameter and remove keyframes',
                        'Restaurar parâmetro e remover keyframes',
                      )
                    : tx('Reset parameter', 'Resetar parâmetro')
                }
                aria-label={tx(`Reset ${param.displayName}`, `Resetar ${param.displayName}`)}
                onClick={onResetParam}
              >
                <RotateCcw size={11} />
              </button>
            )}
          </div>

          {detailOpen && param.kind === 'number' && (
            <div className="ec-detail">
              <div className="ec-detail-slider">
                <span className="ec-detail-min">{fmt(sliderMin, 2)}</span>
                <input
                  type="range"
                  min={sliderMin}
                  max={sliderMax}
                  step={bounds.step}
                  value={numVal}
                  onPointerDown={startSliderInteraction}
                  onChange={(e) => send({ value: Number(e.target.value) })}
                  {...blockHtml5DragProps}
                />
                <span className="ec-detail-max">{fmt(sliderMax, 2)}</span>
              </div>
            </div>
          )}

          {detailOpen &&
            pt &&
            (() => {
              const rawSpan = Math.max(seqWidth > 0 ? seqWidth : 1920, seqHeight > 0 ? seqHeight : 1080) / 2;
              const xMin = isNormalizedPoint
                ? pt[0] < -0.5 ? Math.floor(pt[0] * 10) / 10 - 0.5 : -0.5
                : Math.min(-rawSpan, Math.floor(pt[0] - 200));
              const xMax = isNormalizedPoint
                ? pt[0] > 1.5 ? Math.ceil(pt[0] * 10) / 10 + 0.5 : 1.5
                : Math.max(rawSpan, Math.ceil(pt[0] + 200));
              const yMin = isNormalizedPoint
                ? pt[1] < -0.5 ? Math.floor(pt[1] * 10) / 10 - 0.5 : -0.5
                : Math.min(-rawSpan, Math.floor(pt[1] - 200));
              const yMax = isNormalizedPoint
                ? pt[1] > 1.5 ? Math.ceil(pt[1] * 10) / 10 + 0.5 : 1.5
                : Math.max(rawSpan, Math.ceil(pt[1] + 200));
              const sliderStep = isNormalizedPoint ? 0.002 : 1;
              return (
                <div className="ec-detail">
                  <div className="ec-detail-slider">
                    <span className="ec-axis-tag">X</span>
                    <input
                      type="range"
                      min={xMin}
                      max={xMax}
                      step={sliderStep}
                      value={pt[0]}
                      onPointerDown={startSliderInteraction}
                      onChange={(e) => send({ value: [Number(e.target.value), pt[1]] })}
                      {...blockHtml5DragProps}
                    />
                  </div>
                  <div className="ec-detail-slider">
                    <span className="ec-axis-tag">Y</span>
                    <input
                      type="range"
                      min={yMin}
                      max={yMax}
                      step={sliderStep}
                      value={pt[1]}
                      onPointerDown={startSliderInteraction}
                      onChange={(e) => send({ value: [pt[0], Number(e.target.value)] })}
                      {...blockHtml5DragProps}
                    />
                  </div>
                </div>
              );
            })()}
        </div>

        <div
          ref={laneRef}
          className="ec-param-timeline"
          title={
            kfs.length > 0
              ? tx(
                  `${kfs.length} keyframe(s) — click diamond to select (Delete removes) or drag to move`,
                  `${kfs.length} keyframe(s) — clique no losango para selecionar (Delete apaga) ou arraste para mover`,
                )
              : tx(
                  'Click or drag to scrub playhead on clip',
                  'Clique ou arraste para mover o playhead no clipe',
                )
          }
          onPointerDown={(e) => {
            if (!e.shiftKey && !e.ctrlKey && !e.metaKey) {
              onClearKeyframeSelection();
            }
            onScrubPlayhead(e);
          }}
          {...blockHtml5DragProps}
        >
          <div className="ec-track-line" />
          <div className="ec-playhead-marker" style={{ left: `${clamp01(playheadRatio) * 100}%` }} />
          {kfs.map((kf, idx) => {
            const outOfTrim = kf.offsetRatio < -0.0005 || kf.offsetRatio > 1.0005;
            const kfTicks = kf.ticks ? String(kf.ticks) : '';
            const kfId = kfTicks ? makeEffectKeyframeId(componentIndex, param.paramIndex, kfTicks) : '';
            const isSelected = Boolean(kfId && selectedKfSet.has(kfId));
            const isDragging = dragPreview !== null && String(kf.ticks ?? '') === dragPreview.oldTicks;
            return (
              <span
                key={kf.ticks ? kf.ticks : `kf-${idx}`}
                className={`ec-kf-diamond ${kf.interp !== 0 ? 'bezier' : ''}${outOfTrim ? ' out-of-trim' : ''}${isSelected ? ' selected' : ''}${isDragging ? ' dragging' : ''}`}
                style={{ left: `${clamp01(kf.offsetRatio) * 100}%` }}
                title={tx(
                  `t=${kf.relSeconds.toFixed(2)}s${outOfTrim ? ' (out of trim)' : ''} — click to select, Delete to remove or drag to move`,
                  `t=${kf.relSeconds.toFixed(2)}s${outOfTrim ? ' (fora do corte)' : ''} — clique para selecionar, Delete para apagar ou arraste para mover`,
                )}
                onPointerDown={(e) => handleLaneKeyframePointerDown(e, kf)}
                {...blockHtml5DragProps}
              />
            );
          })}
        </div>
      </div>

      {showCurveDrawer && (
        <EffectKeyframeCurveSvg
          componentIndex={componentIndex}
          paramIndex={param.paramIndex}
          keyframes={kfs}
          paramKind={param.kind}
          paramDisplayName={param.displayName}
          minValue={param.minValue}
          maxValue={param.maxValue}
          playheadRatio={playheadRatio}
          durationSeconds={durationSeconds}
          selectedKfSet={selectedKfSet}
          dragPreview={dragPreview}
          onSelectKeyframe={onSelectKeyframe}
          onClearKeyframeSelection={onClearKeyframeSelection}
          onPreviewKeyframe={setDragPreview}
          onCommitKeyframeMove={async ({ oldTicks, newOffsetRatio, newValue }) => {
            await onMoveKeyframe({
              clipNodeId,
              componentIndex,
              paramIndex: param.paramIndex,
              kind: param.kind,
              oldTicks,
              newOffsetRatio,
              ...(newValue !== undefined ? { newValue } : {}),
            });
          }}
          onScrubPlayheadRatio={onScrubPlayheadRatio}
          onBeginInteraction={onBeginInteraction}
          onEndInteraction={onEndInteraction}
          onOpenCurves={onOpenCurves}
        />
      )}
    </div>
  );
};
