import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  ArrowLeftRight,
  ChevronDown,
  ChevronRight,
  Columns2,
  GripVertical,
  Minus,
  Plus,
  Redo2,
  RefreshCw,
  RotateCcw,
  Rows2,
  SlidersHorizontal,
  Sparkles,
  Timer,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  CURVE_BUILTIN_PRESETS,
  CURVE_PRESETS,
  clampX,
  createCurveEvaluator,
  type CurveTuple,
} from '../../shared/curvesMath';
import {
  normalizedPointToPixels,
  valuesMatch,
  type TransformControlId,
} from '../../shared/curvesTransform';
import { resolveTargetTransformComponent, useAlbertStore } from '../state/useAlbertStore';
import { isKeyboardEditableTarget } from './effectControlsHelpers';
import { useI18n } from '../useI18n';
import { useKeepFocus } from '../useKeepFocus';
import {
  buildMiniCurveSvgPath,
  buildNormalizedPositionFromAxisEdit,
  buildTransformControlRows,
  canEraseControlCurve,
  clamp01,
  clampBezierY,
  clampInspectorRatio,
  clampSplitRatio,
  computeAdaptiveCanvasSize,
  CURVES_PRESETS_VIEWS,
  type CurvesPresetsView,
  computeMarqueeSelectedAnchors,
  curvesMatch,
  DEFAULT_CURVES_LAYOUT_PREFS,
  formatOpacityDisplay,
  formatPositionPixels,
  formatRotationDisplay,
  formatScaleDisplay,
  generateRulerTicks,
  getTimelineWindowZoom,
  MINI_CURVE_VIEWBOX,
  normalizeCurvesLayoutPrefs,
  panTimelineWindow,
  panTimelineWindowToCenter,
  parseOpacityInput,
  parsePositionAxisInput,
  parseRotationInput,
  parseScaleInput,
  resizeTimelineWindowEdgeAnchored,
  resolveDefaultControlId,
  resolveDefaultSegmentIndex,
  resolveHeaderTimecode,
  resolvePillDisplayState,
  resolvePillEditOutcome,
  resolveRowKeyframeNavigation,
  resolveSelectedTargetControls,
  revealRatioInTimelineWindow,
  zoomTimelineWindowAtAnchor,
  fitTimelineWindowToRatios,
  curvesColumnVars,
  swapCurvesPanes,
  timelineColumnVars,
  type CurvesLayoutPrefs,
  type CurvesPaneId,
  type MarqueeLaneGeometry,
  type MarqueeSelectionRect,
  type PendingPillState,
  type ReconciledTransformControlRow,
  type ReconciledTransformKeyPoint,
  type TimelineViewportWindow,
} from './curvesTimelineHelpers';

export interface CurvesPanelProps {
  initialMotionMenuOpen?: boolean;
  initialCoordsOpen?: boolean;
  initialAddingPreset?: boolean;
  isVisibleInWorkspace?: boolean;
}

const DEFAULT_EASE_CURVE: CurveTuple = [...CURVE_PRESETS.easeInOut.curve] as CurveTuple;

const blockHtml5DragProps = {
  draggable: false as const,
  onDragStart: (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  },
};

function formatCoordInput(n: number): string {
  return Number.isFinite(n) ? n.toFixed(2) : '0.00';
}

function capturePointerSafe(el: Element | null, pointerId: number): void {
  if (!el) return;
  try {
    (el as HTMLElement).setPointerCapture?.(pointerId);
  } catch {
    // Ignore synthetic or non-capturable pointer events
  }
}

function releasePointerSafe(el: Element | null, pointerId: number): void {
  if (!el) return;
  try {
    const htmlEl = el as HTMLElement;
    if (htmlEl.hasPointerCapture?.(pointerId)) {
      htmlEl.releasePointerCapture?.(pointerId);
    }
  } catch {
    // Ignore
  }
}

interface BufferedCoordInputProps {
  label: string;
  value: number;
  min: number;
  max: number;
  onCommit: (nextVal: number) => void;
}

const BufferedCoordInput: React.FC<BufferedCoordInputProps> = ({
  label,
  value,
  min,
  max,
  onCommit,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const isEditingRef = useRef<boolean>(false);
  const ignoreNextBlurRef = useRef<boolean>(false);
  const draftTextRef = useRef<string>('');
  const [editing, setEditing] = useState<boolean>(false);
  const [draftText, setDraftText] = useState<string>('');

  const parseCoord = (raw: string): number | null => {
    const cleaned = raw.trim().replace(',', '.');
    if (!cleaned || cleaned === '-' || cleaned === '.' || cleaned === '-.') return null;
    const num = Number(cleaned);
    return Number.isFinite(num) ? num : null;
  };

  const finishEdit = (action: 'commit' | 'cancel' | 'blur') => {
    if (action === 'blur' && ignoreNextBlurRef.current) {
      ignoreNextBlurRef.current = false;
      return;
    }
    if (!isEditingRef.current) return;

    const decision = resolvePillEditOutcome({
      action,
      isEditing: isEditingRef.current,
      ignoreBlur: ignoreNextBlurRef.current,
      hasActiveInteraction: false,
      draftText: draftTextRef.current,
      parseEdit: parseCoord,
      min,
      max,
    });

    isEditingRef.current = decision.nextEditing;
    if (decision.shouldCommitValue && decision.committedValue !== null) {
      onCommit(decision.committedValue);
    }
    setEditing(false);

    if (action !== 'blur') {
      ignoreNextBlurRef.current = true;
      inputRef.current?.blur();
      ignoreNextBlurRef.current = false;
    }
  };

  return (
    <label className="curves-coord-field">
      <span className="curves-coord-tag">{label}</span>
      <input
        ref={inputRef}
        type="text"
        inputMode="decimal"
        className="curves-coord-input"
        value={editing ? draftText : formatCoordInput(value)}
        onFocus={(e) => {
          if (isEditingRef.current) return;
          const initial = formatCoordInput(value);
          isEditingRef.current = true;
          ignoreNextBlurRef.current = false;
          draftTextRef.current = initial;
          setDraftText(initial);
          setEditing(true);
          e.currentTarget.select?.();
        }}
        onChange={(e) => {
          if (!isEditingRef.current) return;
          draftTextRef.current = e.target.value;
          setDraftText(e.target.value);
        }}
        onBlur={() => finishEdit('blur')}
        onKeyDown={(e) => {
          if (!isEditingRef.current) return;
          if (e.key === 'Enter') {
            e.preventDefault();
            finishEdit('commit');
          } else if (e.key === 'Escape') {
            e.preventDefault();
            finishEdit('cancel');
          }
        }}
        {...blockHtml5DragProps}
      />
    </label>
  );
};

interface PresetCurveCardProps {
  label: string;
  curve: CurveTuple;
  active: boolean;
  onSelect: () => void;
  onDelete?: () => void;
}

const PresetCurveCard: React.FC<PresetCurveCardProps> = ({
  label,
  curve,
  active,
  onSelect,
  onDelete,
}) => {
  const { tx } = useI18n();
  const buttonEl = (
    <button
      type="button"
      className={`curves-preset-card ${active ? 'active' : ''}`}
      title={`${label} (${curve.join(', ')})`}
      onClick={onSelect}
    >
      <svg
        viewBox={`0 0 ${MINI_CURVE_VIEWBOX.width} ${MINI_CURVE_VIEWBOX.height}`}
        className="curves-preset-mini-svg"
        aria-hidden="true"
      >
        <line
          x1={MINI_CURVE_VIEWBOX.padX}
          y1={MINI_CURVE_VIEWBOX.height - MINI_CURVE_VIEWBOX.padY}
          x2={MINI_CURVE_VIEWBOX.width - MINI_CURVE_VIEWBOX.padX}
          y2={MINI_CURVE_VIEWBOX.padY}
          stroke="rgba(255,255,255,0.12)"
          strokeWidth={1}
          strokeDasharray="2 2"
        />
        <path
          d={buildMiniCurveSvgPath(curve)}
          fill="none"
          stroke="currentColor"
          strokeWidth={1.8}
          strokeLinecap="round"
        />
      </svg>
      <span className="curves-preset-name">{label}</span>
    </button>
  );

  if (!onDelete) return buttonEl;

  return (
    <div className="curves-preset-custom-wrap">
      {buttonEl}
      <button
        type="button"
        className="curves-preset-delete-btn"
        title={tx(`Delete preset "${label}"`, `Excluir preset "${label}"`)}
        aria-label={tx(`Delete preset ${label}`, `Excluir preset ${label}`)}
        onClick={(e) => {
          e.stopPropagation();
          onDelete();
        }}
      >
        <X size={10} />
      </button>
    </div>
  );
};

interface ScrubbablePillInputProps {
  numericValue: number;
  displayValue: string;
  scopeKey: string;
  resetToken: number;
  hasError?: boolean;
  className?: string;
  title?: string;
  ariaLabel?: string;
  min?: number;
  max?: number;
  stepPerPx: number;
  disabled?: boolean;
  formatRawEdit?: (val: number) => string;
  formatDisplay?: (val: number) => string;
  parseEdit: (raw: string) => number | null;
  onChangeValue: (next: number) => Promise<void> | void;
  onBeginInteraction: () => void;
  onEndInteraction: () => void;
}

const ScrubbablePillInput: React.FC<ScrubbablePillInputProps> = ({
  numericValue,
  displayValue,
  scopeKey,
  resetToken,
  hasError = false,
  className,
  title,
  ariaLabel,
  min,
  max,
  stepPerPx,
  disabled = false,
  formatRawEdit,
  formatDisplay,
  parseEdit,
  onChangeValue,
  onBeginInteraction,
  onEndInteraction,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const cleanupDragRef = useRef<(() => void) | null>(null);
  const focusInteractionRef = useRef<boolean>(false);
  const isEditingRef = useRef<boolean>(false);
  const ignoreNextBlurRef = useRef<boolean>(false);
  const draftTextRef = useRef<string>('');
  const displayValueRef = useRef<string>(displayValue);
  displayValueRef.current = displayValue;
  const pendingEpochRef = useRef<number>(0);
  const failedEpochRef = useRef<number>(0);

  const [editing, setEditing] = useState<boolean>(false);
  const [draftText, setDraftText] = useState<string>('');
  const [scrubbing, setScrubbing] = useState<boolean>(false);
  const [scrubValue, setScrubValue] = useState<number | null>(null);
  const [pendingState, setPendingState] = useState<PendingPillState | null>(null);

  useEffect(
    () => () => {
      cleanupDragRef.current?.();
      isEditingRef.current = false;
      ignoreNextBlurRef.current = false;
      if (focusInteractionRef.current) {
        focusInteractionRef.current = false;
        onEndInteraction();
      }
    },
    [onEndInteraction],
  );

  useEffect(() => {
    pendingEpochRef.current += 1;
    cleanupDragRef.current?.();
    isEditingRef.current = false;
    ignoreNextBlurRef.current = false;
    draftTextRef.current = '';
    setEditing(false);
    setDraftText('');
    setScrubbing(false);
    setScrubValue(null);
    setPendingState(null);
    if (focusInteractionRef.current) {
      focusInteractionRef.current = false;
      onEndInteraction();
    }
  }, [scopeKey, onEndInteraction]);

  useEffect(() => {
    pendingEpochRef.current += 1;
    setPendingState(null);
  }, [resetToken]);

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editing]);

  useEffect(() => {
    if (!pendingState) return;
    if (
      hasError ||
      pendingState.scopeKey !== scopeKey ||
      pendingState.resetToken !== resetToken ||
      pendingState.baseDisplay !== displayValue
    ) {
      setPendingState(null);
      return;
    }
    const timer = window.setTimeout(() => setPendingState(null), 1500);
    return () => window.clearTimeout(timer);
  }, [pendingState, displayValue, scopeKey, resetToken, hasError]);

  const resolvedDisplay = resolvePillDisplayState({
    editing,
    draftText,
    scrubbing,
    scrubValue,
    pendingState,
    numericValue,
    displayValue,
    scopeKey,
    resetToken,
    hasError,
    formatRawEdit,
  });

  const formatSettledDisplay = (val: number): string => {
    if (formatDisplay) return formatDisplay(val);
    if (formatRawEdit) return formatRawEdit(val);
    return String(val);
  };

  const dispatchPillChange = (nextVal: number, applyPendingOnDispatch: boolean): number => {
    const epoch = ++pendingEpochRef.current;
    if (applyPendingOnDispatch) {
      const formatted = formatSettledDisplay(nextVal);
      const currentBaseDisplay = displayValueRef.current;
      if (formatted !== currentBaseDisplay) {
        setPendingState({
          value: nextVal,
          formatted,
          baseDisplay: currentBaseDisplay,
          scopeKey,
          resetToken,
          epoch,
        });
      } else {
        setPendingState(null);
      }
    }
    void Promise.resolve(onChangeValue(nextVal))
      .then(() => {
        if (
          pendingEpochRef.current === epoch &&
          useAlbertStore.getState().errorMessage
        ) {
          failedEpochRef.current = epoch;
          setPendingState((prev) => (prev && prev.epoch === epoch ? null : prev));
        }
      })
      .catch(() => {
        failedEpochRef.current = epoch;
        if (pendingEpochRef.current === epoch) {
          setPendingState((prev) => (prev && prev.epoch === epoch ? null : prev));
        }
      });
    return epoch;
  };

  const clampVal = (v: number): number => {
    let out = v;
    if (typeof min === 'number' && Number.isFinite(min)) out = Math.max(min, out);
    if (typeof max === 'number' && Number.isFinite(max)) out = Math.min(max, out);
    return out;
  };

  const enterEditMode = () => {
    if (disabled || isEditingRef.current) return;
    const baseNum = resolvedDisplay.effectiveNumeric;
    const raw = formatRawEdit ? formatRawEdit(baseNum) : String(Math.round(baseNum * 100) / 100);
    isEditingRef.current = true;
    ignoreNextBlurRef.current = false;
    draftTextRef.current = raw;
    setDraftText(raw);
    setEditing(true);
    if (!focusInteractionRef.current) {
      focusInteractionRef.current = true;
      onBeginInteraction();
    }
  };

  const finishEdit = (action: 'commit' | 'cancel' | 'blur') => {
    if (action === 'blur' && ignoreNextBlurRef.current) {
      ignoreNextBlurRef.current = false;
      return;
    }

    const decision = resolvePillEditOutcome({
      action,
      isEditing: isEditingRef.current,
      ignoreBlur: ignoreNextBlurRef.current,
      hasActiveInteraction: focusInteractionRef.current,
      draftText: draftTextRef.current,
      parseEdit,
      min,
      max,
    });

    if (!isEditingRef.current) return;

    isEditingRef.current = decision.nextEditing;
    if (decision.shouldCommitValue && decision.committedValue !== null) {
      dispatchPillChange(decision.committedValue, true);
    }
    setEditing(false);
    if (decision.shouldEndInteraction) {
      focusInteractionRef.current = false;
      onEndInteraction();
    }

    if (action !== 'blur') {
      ignoreNextBlurRef.current = true;
      inputRef.current?.blur();
      ignoreNextBlurRef.current = false;
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLInputElement>) => {
    if (disabled || isEditingRef.current || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    cleanupDragRef.current?.();

    const targetEl = e.currentTarget;
    const pointerId = e.pointerId;
    capturePointerSafe(targetEl, pointerId);

    const startX = e.clientX;
    const baseVal = resolvedDisplay.effectiveNumeric;
    let didDrag = false;
    let latestVal = baseVal;
    let lastScrubEpoch = 0;

    onBeginInteraction();

    let finished = false;
    const cleanup = () => {
      if (finished) return;
      finished = true;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      releasePointerSafe(targetEl, pointerId);
      if (cleanupDragRef.current === cleanup) cleanupDragRef.current = null;
      setScrubbing(false);
      setScrubValue(null);
      onEndInteraction();
    };

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (!didDrag && Math.abs(dx) > 3) {
        didDrag = true;
        setScrubbing(true);
      }
      if (!didDrag) return;
      const mult = ev.shiftKey ? 0.25 : 1;
      const rawNext = baseVal + dx * stepPerPx * mult;
      latestVal = clampVal(stepPerPx >= 1 ? Math.round(rawNext) : Math.round(rawNext * 10) / 10);
      setScrubValue(latestVal);
      lastScrubEpoch = dispatchPillChange(latestVal, false);
    };

    const onCancel = () => {
      pendingEpochRef.current += 1;
      setPendingState(null);
      cleanup();
    };

    const onUp = () => {
      if (didDrag && failedEpochRef.current !== lastScrubEpoch) {
        const formatted = formatSettledDisplay(latestVal);
        const currentBaseDisplay = displayValueRef.current;
        if (formatted !== currentBaseDisplay) {
          setPendingState({
            value: latestVal,
            formatted,
            baseDisplay: currentBaseDisplay,
            scopeKey,
            resetToken,
            epoch: lastScrubEpoch,
          });
        } else {
          setPendingState(null);
        }
      }
      cleanup();
      if (!didDrag) {
        enterEditMode();
      }
    };

    cleanupDragRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  const shownValue = resolvedDisplay.shownValue;

  return (
    <input
      ref={inputRef}
      type="text"
      inputMode="decimal"
      readOnly={!editing}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      className={`curves-pill-input ${className ?? ''} ${editing ? 'editing' : ''} ${scrubbing ? 'scrubbing' : ''}`}
      value={shownValue}
      onPointerDown={handlePointerDown}
      onFocus={() => {
        if (!isEditingRef.current && !scrubbing && !cleanupDragRef.current) {
          enterEditMode();
        }
      }}
      onBlur={() => finishEdit('blur')}
      onChange={(e) => {
        if (isEditingRef.current) {
          draftTextRef.current = e.target.value;
          setDraftText(e.target.value);
        }
      }}
      onKeyDown={(e) => {
        if (!isEditingRef.current) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          finishEdit('commit');
        } else if (e.key === 'Escape') {
          e.preventDefault();
          finishEdit('cancel');
        }
      }}
      {...blockHtml5DragProps}
    />
  );
};

const CURVES_LAYOUT_PREFS_STORAGE_KEY = 'albert.curves.layoutPrefs.v1';

function readCurvesLayoutPrefs(): CurvesLayoutPrefs {
  if (typeof window === 'undefined') {
    return normalizeCurvesLayoutPrefs(null);
  }
  try {
    const raw = window.localStorage.getItem(CURVES_LAYOUT_PREFS_STORAGE_KEY);
    if (!raw) return normalizeCurvesLayoutPrefs(null);
    return normalizeCurvesLayoutPrefs(JSON.parse(raw));
  } catch {
    return normalizeCurvesLayoutPrefs(null);
  }
}

function writeCurvesLayoutPrefs(prefs: CurvesLayoutPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CURVES_LAYOUT_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors inside embedded CEP panels
  }
}

interface KeyframeDragPreviewState {
  controlId: TransformControlId;
  oldTicks: string;
  offsetRatio: number;
}

/**
 * Ref for an element whose wheel events go to `handler`. React listens to the wheel passively, so its own handlers
 * cannot keep the panel from scrolling while the timeline zooms.
 */
function useActiveWheel(handler: React.MutableRefObject<(e: WheelEvent) => void>): (el: HTMLElement | null) => void {
  const elRef = useRef<HTMLElement | null>(null);
  const onWheel = useCallback((e: WheelEvent) => handler.current(e), [handler]);
  return useCallback(
    (el) => {
      elRef.current?.removeEventListener('wheel', onWheel);
      elRef.current = el;
      el?.addEventListener('wheel', onWheel, { passive: false });
    },
    [onWheel],
  );
}

export const CurvesPanel: React.FC<CurvesPanelProps> = ({
  initialMotionMenuOpen = false,
  initialCoordsOpen = false,
  initialAddingPreset = false,
  isVisibleInWorkspace,
}) => {
  const { tx } = useI18n();
  const activeTab = useAlbertStore((s) => s.activeTab);
  const clipEffectsState = useAlbertStore((s) => s.clipEffectsState);
  const curvePresets = useAlbertStore((s) => s.curvePresets);
  const curveMetaByClip = useAlbertStore((s) => s.curveMetaByClip);
  const selectedTransformByClip = useAlbertStore((s) => s.selectedTransformByClip);
  const previewingCurveSegment = useAlbertStore((s) => s.previewingCurveSegment);
  const curveStatusReadout = useAlbertStore((s) => s.curveStatusReadout);
  const applyingEffects = useAlbertStore((s) => s.applyingEffects);
  const errorMessage = useAlbertStore((s) => s.errorMessage);

  const refreshClipEffects = useAlbertStore((s) => s.refreshClipEffects);
  const registerClipEffectsSync = useAlbertStore((s) => s.registerClipEffectsSync);
  const refreshAnimatedProperties = useAlbertStore((s) => s.refreshAnimatedProperties);
  const selectTransformForClip = useAlbertStore((s) => s.selectTransformForClip);
  const createAdditionalTransformForClip = useAlbertStore((s) => s.createAdditionalTransformForClip);
  const setCurvesTransformParam = useAlbertStore((s) => s.setCurvesTransformParam);
  const resetCurvesTransformEffect = useAlbertStore((s) => s.resetCurvesTransformEffect);
  const moveCurvesTransformKeyframe = useAlbertStore((s) => s.moveCurvesTransformKeyframe);
  const removeCurvesTransformKeyframe = useAlbertStore((s) => s.removeCurvesTransformKeyframe);
  const removeCurvesTransformKeyframes = useAlbertStore((s) => s.removeCurvesTransformKeyframes);
  const applyCurveToTransformTargets = useAlbertStore((s) => s.applyCurveToTransformTargets);
  const clearAppliedCurvesToEndpoints = useAlbertStore((s) => s.clearAppliedCurvesToEndpoints);
  const saveCustomCurvePreset = useAlbertStore((s) => s.saveCustomCurvePreset);
  const deleteCustomCurvePreset = useAlbertStore((s) => s.deleteCustomCurvePreset);
  const previewSegmentOnPremiere = useAlbertStore((s) => s.previewSegmentOnPremiere);
  const stopPreviewOnPremiere = useAlbertStore((s) => s.stopPreviewOnPremiere);
  const scrubClipPlayhead = useAlbertStore((s) => s.scrubClipPlayhead);
  const beginEffectsInteraction = useAlbertStore((s) => s.beginEffectsInteraction);
  const endEffectsInteraction = useAlbertStore((s) => s.endEffectsInteraction);
  const undo = useAlbertStore((s) => s.undo);
  const redo = useAlbertStore((s) => s.redo);
  const storeCurvesLayoutPrefs = useAlbertStore((s) => s.curvesLayoutPrefs);
  const setStoreCurvesLayoutPrefs = useAlbertStore((s) => s.setCurvesLayoutPrefs);

  const [selectedControlByClip, setSelectedControlByClip] = useState<
    Record<string, TransformControlId>
  >({});
  const [selectedControlsByClip, setSelectedControlsByClip] = useState<
    Record<string, TransformControlId[]>
  >({});
  const [selectedSegmentByKey, setSelectedSegmentByKey] = useState<Record<string, number | null>>(
    {},
  );
  const [selectedAnchorTicks, setSelectedAnchorTicks] = useState<string | null>(null);
  const [marqueeBox, setMarqueeBox] = useState<MarqueeSelectionRect | null>(null);
  const [marqueeAnchorTicksByControl, setMarqueeAnchorTicksByControl] = useState<
    Partial<Record<TransformControlId, string[]>>
  >({});
  const [layoutPrefs, setLayoutPrefs] = useState<CurvesLayoutPrefs>(() =>
    storeCurvesLayoutPrefs
      ? normalizeCurvesLayoutPrefs(storeCurvesLayoutPrefs)
      : readCurvesLayoutPrefs(),
  );
  const presetsView = layoutPrefs.presetsView ?? 'full';
  const presetsBarDraggedRef = useRef(false);
  const layoutMountedRef = useRef(false);
  const lastDiskCurvesPrefsJsonRef = useRef<string | null>(null);
  const [draggingPaneId, setDraggingPaneId] = useState<CurvesPaneId | null>(null);
  const [dragOverPaneId, setDragOverPaneId] = useState<CurvesPaneId | null>(null);
  const [activeSplitter, setActiveSplitter] = useState<'main' | 'inspector' | 'presets' | null>(null);
  const [viewWindow, setViewWindow] = useState<TimelineViewportWindow>({ start: 0, end: 1 });
  const [motionCollapsed, setMotionCollapsed] = useState<boolean>(false);
  const [samples, setSamples] = useState<number>(0);
  const [motionMenuOpen, setMotionMenuOpen] = useState<boolean>(initialMotionMenuOpen);
  const [coordsOpen, setCoordsOpen] = useState<boolean>(initialCoordsOpen);
  const [addingPreset, setAddingPreset] = useState<boolean>(initialAddingPreset);
  const [newPresetName, setNewPresetName] = useState<string>('');
  const [applying, setApplying] = useState<boolean>(false);
  const [kfDragPreview, setKfDragPreview] = useState<KeyframeDragPreviewState | null>(null);
  const [rowResetTokens, setRowResetTokens] = useState<Partial<Record<TransformControlId, number>>>(
    {},
  );

  const [curveEditorState, setCurveEditorState] = useState<{
    scopeKey: string;
    value: CurveTuple;
  }>({
    scopeKey: '',
    value: DEFAULT_EASE_CURVE,
  });

  const [canvasSize, setCanvasSize] = useState<{ width: number; height: number }>({
    width: 260,
    height: 224,
  });
  const canvasWidth = canvasSize.width;
  const canvasHeight = canvasSize.height;
  const [isWideLayout, setIsWideLayout] = useState<boolean>(
    () => typeof window !== 'undefined' && window.innerWidth >= 640,
  );
  const [timelineViewWidth, setTimelineViewWidth] = useState(0);
  const [narrowTier, setNarrowTier] = useState<'none' | 'compact-360' | 'compact-300'>(() => {
    const w = typeof window !== 'undefined' ? window.innerWidth : 800;
    return w <= 300 ? 'compact-300' : w <= 360 ? 'compact-360' : 'none';
  });
  const rootRef = useRef<HTMLDivElement | null>(null);
  useKeepFocus(rootRef);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);
  const motionPaneRef = useRef<HTMLElement | null>(null);
  const editorPaneRef = useRef<HTMLElement | null>(null);
  const timelineGridRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const motionMenuRef = useRef<HTMLDivElement | null>(null);
  const timelineScrollRef = useRef<HTMLDivElement | null>(null);
  const timelineCanvasRef = useRef<HTMLDivElement | null>(null);
  const trackLaneRefs = useRef<Partial<Record<TransformControlId, HTMLDivElement | null>>>({});
  const panZoomTrackRef = useRef<HTMLDivElement | null>(null);
  const presetInputRef = useRef<HTMLInputElement | null>(null);
  const cleanupTimelineDragRef = useRef<(() => void) | null>(null);

  const zoom = getTimelineWindowZoom(viewWindow);

  const clipNodeId = clipEffectsState?.clipNodeId ?? null;
  const hasVideoClip = Boolean(clipNodeId && clipEffectsState?.mediaType !== 'audio');
  const isAudioClip = Boolean(clipNodeId && clipEffectsState?.mediaType === 'audio');
  const durationSeconds = clipEffectsState?.durationSeconds ?? 0;
  const playheadRatio = clamp01(clipEffectsState?.playheadRatio ?? 0);
  const seqWidth = clipEffectsState?.sequenceWidth ?? 1920;
  const seqHeight = clipEffectsState?.sequenceHeight ?? 1080;

  const { component: activeTransform, transformComponents } = useMemo(
    () => resolveTargetTransformComponent(clipEffectsState, selectedTransformByClip),
    [clipEffectsState, selectedTransformByClip],
  );
  const pillScopeKey = `${clipNodeId ?? 'none'}:${activeTransform?.componentIndex ?? 'none'}`;
  const hasHostError = Boolean(errorMessage);

  const controlRows = useMemo(
    () =>
      buildTransformControlRows({
        clipEffectsState,
        activeTransform,
        curveMetaByClip,
      }),
    [clipEffectsState, activeTransform, curveMetaByClip],
  );

  const activeControlId: TransformControlId = useMemo(() => {
    if (clipNodeId && selectedControlByClip[clipNodeId]) {
      return selectedControlByClip[clipNodeId];
    }
    return resolveDefaultControlId(controlRows);
  }, [clipNodeId, selectedControlByClip, controlRows]);

  const activeRow = useMemo(
    () => controlRows.find((r) => r.spec.id === activeControlId) ?? controlRows[0],
    [controlRows, activeControlId],
  );

  const segmentSelectionScopeKey = `${clipNodeId ?? 'none'}:${activeTransform?.componentIndex ?? 'default'}:${activeRow.spec.id}`;

  const activeSegmentIndex: number | null = useMemo(() => {
    if (activeRow.segments.length === 0) return null;
    const explicit = selectedSegmentByKey[segmentSelectionScopeKey];
    if (typeof explicit === 'number' && explicit >= 0 && explicit < activeRow.segments.length) {
      return explicit;
    }
    return resolveDefaultSegmentIndex(activeRow, playheadRatio);
  }, [activeRow, selectedSegmentByKey, segmentSelectionScopeKey, playheadRatio]);

  const activeSegment = useMemo(() => {
    if (activeSegmentIndex === null) return null;
    return activeRow.segments[activeSegmentIndex] ?? null;
  }, [activeRow, activeSegmentIndex]);

  const ticksPerFrame = clipEffectsState?.ticksPerFrame;

  const explicitSelectedControls = selectedControlsByClip[pillScopeKey];

  const { animatedControlIds, selectedControlIds } = useMemo(
    () => resolveSelectedTargetControls(controlRows, activeControlId, explicitSelectedControls),
    [controlRows, activeControlId, explicitSelectedControls],
  );

  const selectedControlSet = useMemo(
    () => new Set<TransformControlId>(selectedControlIds),
    [selectedControlIds],
  );

  const selectedTargetEntries = useMemo(() => {
    const entries: Array<{
      row: ReconciledTransformControlRow;
      segmentIndex: number | null;
    }> = [];
    for (const controlId of selectedControlIds) {
      const row = controlRows.find((r) => r.spec.id === controlId);
      if (!row || row.anchors.length < 2) continue;
      let segIdx: number | null = null;
      if (row.spec.id === activeRow.spec.id) {
        segIdx = activeSegment ? activeSegment.index : resolveDefaultSegmentIndex(row, playheadRatio);
      } else if (row.segments.length > 0) {
        const key = `${clipNodeId ?? 'none'}:${activeTransform?.componentIndex ?? 'default'}:${row.spec.id}`;
        const explicit = selectedSegmentByKey[key];
        segIdx =
          typeof explicit === 'number' && explicit >= 0 && explicit < row.segments.length
            ? explicit
            : resolveDefaultSegmentIndex(row, playheadRatio);
      }
      entries.push({ row, segmentIndex: segIdx });
    }
    return entries;
  }, [
    selectedControlIds,
    controlRows,
    activeRow.spec.id,
    activeSegment,
    clipNodeId,
    activeTransform?.componentIndex,
    selectedSegmentByKey,
    playheadRatio,
  ]);

  const allAnimatedSelected =
    animatedControlIds.length >= 2 && selectedControlIds.length === animatedControlIds.length;

  const handleToggleTargetControl = (controlId: TransformControlId) => {
    if (!animatedControlIds.includes(controlId)) return;
    const isSelected = selectedControlSet.has(controlId);
    if (isSelected) {
      if (selectedControlIds.length <= 1) return;
      const next = selectedControlIds.filter((id) => id !== controlId);
      if (next.length === 1) {
        if (clipNodeId) {
          setSelectedControlByClip((prev) => ({ ...prev, [clipNodeId]: next[0] }));
        }
        setSelectedControlsByClip((prev) => {
          const updated = { ...prev };
          delete updated[pillScopeKey];
          return updated;
        });
      } else {
        setSelectedControlsByClip((prev) => ({
          ...prev,
          [pillScopeKey]: next,
        }));
        if (clipNodeId && activeControlId === controlId) {
          setSelectedControlByClip((prev) => ({ ...prev, [clipNodeId]: next[0] }));
        }
      }
      return;
    }
    const next = animatedControlIds.filter((id) => id === controlId || selectedControlSet.has(id));
    setSelectedControlsByClip((prev) => ({
      ...prev,
      [pillScopeKey]: next,
    }));
  };

  const handleToggleAllTargetControls = () => {
    if (animatedControlIds.length < 2) return;
    if (allAnimatedSelected) {
      setSelectedControlsByClip((prev) => {
        const updated = { ...prev };
        delete updated[pillScopeKey];
        return updated;
      });
      return;
    }
    setSelectedControlsByClip((prev) => ({
      ...prev,
      [pillScopeKey]: [...animatedControlIds],
    }));
  };

  const currentCurveScopeKey = activeSegment
    ? `${segmentSelectionScopeKey}:${activeSegment.startTicks}:${activeSegment.endTicks}`
    : segmentSelectionScopeKey;

  const curve: CurveTuple = useMemo(() => {
    if (curveEditorState.scopeKey === currentCurveScopeKey) {
      return curveEditorState.value;
    }
    if (activeSegment?.appliedCurve) {
      return [...activeSegment.appliedCurve] as CurveTuple;
    }
    return curveEditorState.value;
  }, [curveEditorState, currentCurveScopeKey, activeSegment]);

  const setCurve = (updater: CurveTuple | ((prev: CurveTuple) => CurveTuple)) => {
    setCurveEditorState((prevState) => {
      const base =
        prevState.scopeKey === currentCurveScopeKey
          ? prevState.value
          : activeSegment?.appliedCurve
            ? ([...activeSegment.appliedCurve] as CurveTuple)
            : prevState.value;
      const next = typeof updater === 'function' ? updater(base) : updater;
      return {
        scopeKey: currentCurveScopeKey,
        value: next,
      };
    });
  };

  const curveRef = useRef<CurveTuple>(curve);
  curveRef.current = curve;
  const setCurveRef = useRef(setCurve);
  setCurveRef.current = setCurve;

  const curveEvaluator = useMemo(
    () => createCurveEvaluator(curve[0], curve[1], curve[2], curve[3]),
    [curve],
  );

  const curvesSyncActive = isVisibleInWorkspace ?? activeTab === 'curves';

  // Coordinated clip effects poll when one or more Curves panes are visible in CEP
  useEffect(() => {
    if (!curvesSyncActive) return;
    return registerClipEffectsSync();
  }, [curvesSyncActive, registerClipEffectsSync]);

  // Cleanup active timeline pointer drag on unmount
  useEffect(() => () => cleanupTimelineDragRef.current?.(), []);

  // Reset transient anchor selection when switching clip or Transform instance
  useEffect(() => {
    setSelectedAnchorTicks(null);
    setMarqueeAnchorTicksByControl({});
    setMarqueeBox(null);
  }, [clipNodeId, activeTransform?.componentIndex]);

  // Hydrate Curves layout prefs from disk once initialize() loads ui-state.json
  useEffect(() => {
    if (!storeCurvesLayoutPrefs) return;
    const normalized = normalizeCurvesLayoutPrefs(storeCurvesLayoutPrefs);
    const json = JSON.stringify(normalized);
    if (lastDiskCurvesPrefsJsonRef.current === json) return;
    lastDiskCurvesPrefsJsonRef.current = json;
    setLayoutPrefs(normalized);
    writeCurvesLayoutPrefs(normalized);
  }, [storeCurvesLayoutPrefs]);

  // Persist user pane order, split widths, and layout mode
  useEffect(() => {
    if (!layoutMountedRef.current) {
      layoutMountedRef.current = true;
      return;
    }
    writeCurvesLayoutPrefs(layoutPrefs);
    const json = JSON.stringify(layoutPrefs);
    if (lastDiskCurvesPrefsJsonRef.current !== json) {
      lastDiskCurvesPrefsJsonRef.current = json;
      setStoreCurvesLayoutPrefs(layoutPrefs);
    }
  }, [layoutPrefs, setStoreCurvesLayoutPrefs]);

  // Reset transient popover and timeline viewport when switching clip
  useEffect(() => {
    setMotionMenuOpen(false);
    setViewWindow({ start: 0, end: 1 });
    fittedKeysForClipRef.current = null;
  }, [clipNodeId]);

  // Once per clip, frame the keyframes instead of the whole clip so keys can be placed precisely.
  // Double-clicking the zoom bar goes back to the full clip.
  const fittedKeysForClipRef = useRef<string | null>(null);
  useEffect(() => {
    if (!clipNodeId || fittedKeysForClipRef.current === clipNodeId) return;
    const ratios = controlRows.flatMap((row) => row.anchors.map((anchor) => anchor.offsetRatio));
    if (ratios.length < 2) return;
    fittedKeysForClipRef.current = clipNodeId;
    setViewWindow(fitTimelineWindowToRatios(ratios));
  }, [clipNodeId, controlRows]);

  // Close Motion popover on outside pointerdown or Escape
  useEffect(() => {
    if (!motionMenuOpen) return;
    const onDocPointerDown = (e: PointerEvent) => {
      if (motionMenuRef.current && !motionMenuRef.current.contains(e.target as Node)) {
        setMotionMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMotionMenuOpen(false);
    };
    window.addEventListener('pointerdown', onDocPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onDocPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [motionMenuOpen]);

  useEffect(() => {
    if (addingPreset && presetInputRef.current) {
      presetInputRef.current.focus();
    }
  }, [addingPreset]);

  // Unified layout-tier and adaptive Bezier canvas sizing coalesced per animation frame
  // so ResizeObserver mutations never ping-pong across scrollbars or transient zero-width mounts.
  useEffect(() => {
    const rootEl = rootRef.current;
    if (!rootEl) return;

    let disposed = false;
    let rafId = 0;
    let sameViewportPasses = 0;
    let lastViewportKey = '';

    const measureAndSync = () => {
      rafId = 0;
      if (disposed) return;

      const curRoot = rootRef.current;
      const stageEl = stageRef.current;
      const editorEl = editorPaneRef.current;
      const bodyEl = scrollBodyRef.current;

      const rootWidth = curRoot?.clientWidth ?? 0;
      const bodyWidth = bodyEl?.clientWidth ?? 0;
      const measuredContainerW = rootWidth > 0 ? rootWidth : bodyWidth > 0 ? bodyWidth : 0;
      if (measuredContainerW <= 0) return;

      const nextWide = measuredContainerW >= 640;
      const nextTier: 'none' | 'compact-360' | 'compact-300' =
        measuredContainerW <= 300 ? 'compact-300' : measuredContainerW <= 360 ? 'compact-360' : 'none';
      setIsWideLayout((prev) => (prev === nextWide ? prev : nextWide));
      setNarrowTier((prev) => (prev === nextTier ? prev : nextTier));

      const timelineEl = timelineScrollRef.current;
      if (timelineEl) {
        const timelineW = Math.round(timelineEl.clientWidth);
        setTimelineViewWidth((prev) => (prev === timelineW ? prev : timelineW));
      }

      if (!stageEl) return;
      const stageRect = stageEl.getBoundingClientRect();
      if (!Number.isFinite(stageRect.width) || stageRect.width <= 0) return;

      const editorH = editorEl?.clientHeight ?? 0;
      const viewportKey = `${measuredContainerW}x${editorH}`;
      if (viewportKey === lastViewportKey) {
        sameViewportPasses += 1;
      } else {
        lastViewportKey = viewportKey;
        sameViewportPasses = 0;
      }
      // Break scrollbar-induced width oscillation when outer viewport hasn't moved
      if (sameViewportPasses > 2) return;

      const paneHeaderEl = editorEl?.querySelector('.curves-pane-header') as HTMLElement | null;
      const segBarEl = editorEl?.querySelector('.curves-segment-bar-header') as HTMLElement | null;
      const targetPillsEl = editorEl?.querySelector('.curves-target-pills') as HTMLElement | null;
      const presetsEl = editorEl?.querySelector('.curves-presets-section') as HTMLElement | null;
      const footerEl = editorEl?.querySelector('.curves-footer') as HTMLElement | null;

      let spacingHeight: number | undefined;
      if (editorEl) {
        const style = getComputedStyle(editorEl);
        const px = (value: string) => Number.parseFloat(value) || 0;
        spacingHeight = Math.ceil(
          px(style.rowGap) * (editorEl.childElementCount - 1) +
            px(style.paddingTop) +
            px(style.paddingBottom) +
            (stageEl.offsetHeight - (svgRef.current?.getBoundingClientRect().height ?? stageEl.offsetHeight)),
        );
      }

      const nextSize = computeAdaptiveCanvasSize({
        containerWidth: measuredContainerW,
        stageWidth: stageRect.width,
        editorPaneHeight: editorH,
        paneHeaderHeight: paneHeaderEl?.offsetHeight,
        headerHeight: segBarEl?.offsetHeight,
        targetPillsHeight: targetPillsEl?.offsetHeight,
        presetsHeight: presetsEl?.offsetHeight,
        footerHeight: footerEl?.offsetHeight,
        presetCount: curvePresets.length,
        addingPreset,
        coordsOpen,
        layoutMode: layoutPrefs.layoutMode,
        presetsView,
        spacingHeight,
      });

      setCanvasSize((prev) =>
        prev.width === nextSize.width && prev.height === nextSize.height
          ? prev
          : { width: nextSize.width, height: nextSize.height },
      );
    };

    const scheduleSync = () => {
      if (disposed) return;
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        if (rafId !== 0) return;
        rafId = window.requestAnimationFrame(measureAndSync);
      } else {
        measureAndSync();
      }
    };

    measureAndSync();
    const obs = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleSync) : null;
    if (obs) {
      obs.observe(rootEl);
      if (stageRef.current) obs.observe(stageRef.current);
      if (editorPaneRef.current) obs.observe(editorPaneRef.current);
      if (scrollBodyRef.current) obs.observe(scrollBodyRef.current);
      if (timelineScrollRef.current) obs.observe(timelineScrollRef.current);
    }
    window.addEventListener('resize', scheduleSync);
    return () => {
      disposed = true;
      if (
        rafId !== 0 &&
        typeof window !== 'undefined' &&
        typeof window.cancelAnimationFrame === 'function'
      ) {
        window.cancelAnimationFrame(rafId);
      }
      obs?.disconnect();
      window.removeEventListener('resize', scheduleSync);
    };
  }, [
    hasVideoClip,
    addingPreset,
    curvePresets.length,
    coordsOpen,
    animatedControlIds.length,
    layoutPrefs.layoutMode,
    layoutPrefs.paneOrder[0],
    presetsView,
  ]);

  // Generous vertical headroom so Overshoot (y > 1) & anticipation (y < 0) stay well inside the dark card
  const yDomain = useMemo<[number, number]>(() => {
    const minY = Math.min(0, curve[1], curve[3]);
    const maxY = Math.max(1, curve[1], curve[3]);
    const lo = Math.max(-1.5, Math.min(-0.28, minY - 0.16));
    const hi = Math.min(2.2, Math.max(1.28, maxY + 0.16));
    return [lo, hi];
  }, [curve]);

  const pad = useMemo(() => {
    const small = canvasWidth < 220;
    return {
      top: small ? 18 : 22,
      right: small ? 16 : 20,
      bottom: small ? 18 : 22,
      left: small ? 16 : 20,
    };
  }, [canvasWidth]);

  const scales = useMemo(() => {
    const xScale = d3
      .scaleLinear()
      .domain([0, 1])
      .range([pad.left, canvasWidth - pad.right]);
    const yScale = d3
      .scaleLinear()
      .domain(yDomain)
      .range([canvasHeight - pad.bottom, pad.top]);
    return { xScale, yScale };
  }, [canvasWidth, canvasHeight, pad, yDomain]);

  const scalesRef = useRef(scales);
  scalesRef.current = scales;

  const curvePathD = useMemo(() => {
    const pts: Array<[number, number]> = [];
    const steps = 64;
    for (let i = 0; i <= steps; i++) {
      const p = i / steps;
      const e = curveEvaluator(p);
      pts.push([scales.xScale(p), scales.yScale(e)]);
    }
    return d3.line<[number, number]>()(pts) ?? '';
  }, [curveEvaluator, scales]);

  // Wire emerald tangent handles via d3.drag(); reads scalesRef/curveRef so overshoot never tears down mid-drag
  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl || !hasVideoClip) return;
    const svg = d3.select(svgEl);

    const makeDrag = (handleIndex: 1 | 2) =>
      d3
        .drag<SVGCircleElement, unknown>()
        .subject(() => {
          const cur = curveRef.current;
          const sc = scalesRef.current;
          return {
            x: sc.xScale(handleIndex === 1 ? cur[0] : cur[2]),
            y: sc.yScale(handleIndex === 1 ? cur[1] : cur[3]),
          };
        })
        .on('drag', (event) => {
          const [px, py] = d3.pointer(event, svgEl);
          const sc = scalesRef.current;
          const nx = Number(clampX(sc.xScale.invert(px)).toFixed(3));
          const ny = Number(clampBezierY(sc.yScale.invert(py)).toFixed(3));
          setCurveRef.current((prev) =>
            handleIndex === 1 ? [nx, ny, prev[2], prev[3]] : [prev[0], prev[1], nx, ny],
          );
        });

    const h1 = svg.select<SVGCircleElement>('.curve-handle-1');
    const h2 = svg.select<SVGCircleElement>('.curve-handle-2');
    h1.call(makeDrag(1));
    h2.call(makeDrag(2));

    return () => {
      h1.on('.drag', null);
      h2.on('.drag', null);
    };
  }, [hasVideoClip, layoutPrefs.paneOrder[0], layoutPrefs.layoutMode]);

  // Ruler labels follow the real timeline width (about one label per 64px) so they never overlap in a narrow pane.
  const rulerTicks = useMemo(
    () =>
      generateRulerTicks({
        durationSeconds,
        zoom,
        maxMajorTicks:
          timelineViewWidth > 0 ? Math.max(2, Math.floor((timelineViewWidth * zoom) / 64)) : undefined,
      }),
    [durationSeconds, zoom, timelineViewWidth],
  );

  const selectControlRow = (controlId: TransformControlId) => {
    if (clipNodeId) {
      setSelectedControlByClip((prev) => ({ ...prev, [clipNodeId]: controlId }));
    }
    setSelectedAnchorTicks(null);
    setMarqueeAnchorTicksByControl({});
  };

  const handleControlRowClick = (
    e: React.MouseEvent<HTMLDivElement>,
    row: ReconciledTransformControlRow,
  ) => {
    const isToggle = e.ctrlKey || e.metaKey;
    const isRange = e.shiftKey;
    if ((isToggle || isRange) && row.anchors.length >= 2) {
      setMarqueeAnchorTicksByControl({});
      if (isToggle) {
        handleToggleTargetControl(row.spec.id);
      } else {
        const aIdx = animatedControlIds.indexOf(activeControlId);
        const bIdx = animatedControlIds.indexOf(row.spec.id);
        if (aIdx >= 0 && bIdx >= 0) {
          const lo = Math.min(aIdx, bIdx);
          const hi = Math.max(aIdx, bIdx);
          const rangeIds = animatedControlIds.slice(lo, hi + 1);
          setSelectedControlsByClip((prev) => ({
            ...prev,
            [pillScopeKey]: rangeIds,
          }));
        }
      }
      if (clipNodeId) {
        setSelectedControlByClip((prev) => ({ ...prev, [clipNodeId]: row.spec.id }));
      }
      setSelectedAnchorTicks(null);
      return;
    }
    selectControlRow(row.spec.id);
  };

  const handleSwapPanes = () => {
    setLayoutPrefs(swapCurvesPanes);
  };

  const handleToggleLayoutMode = () => {
    setLayoutPrefs((prev) => ({
      ...prev,
      layoutMode: prev.layoutMode === 'split' ? 'stacked' : 'split',
    }));
  };

  const startPaneReorderDrag = (
    e: React.PointerEvent<HTMLDivElement>,
    paneId: CurvesPaneId,
  ) => {
    if (e.button !== 0) return;
    e.preventDefault();
    cleanupTimelineDragRef.current?.();

    const targetEl = e.currentTarget;
    const pointerId = e.pointerId;
    capturePointerSafe(targetEl, pointerId);

    const startX = e.clientX;
    const startY = e.clientY;
    const otherPaneId: CurvesPaneId = paneId === 'inspector' ? 'editor' : 'inspector';
    const otherEl = otherPaneId === 'inspector' ? motionPaneRef.current : editorPaneRef.current;
    let didDrag = false;
    let hoveredOther: CurvesPaneId | null = null;

    let finished = false;
    const cleanup = () => {
      if (finished) return;
      finished = true;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', cleanup);
      releasePointerSafe(targetEl, pointerId);
      setDraggingPaneId(null);
      setDragOverPaneId(null);
      if (cleanupTimelineDragRef.current === cleanup) cleanupTimelineDragRef.current = null;
    };

    const evaluateHover = (ev: PointerEvent): CurvesPaneId | null => {
      if (!otherEl) return null;
      const rect = otherEl.getBoundingClientRect();
      if (
        ev.clientX >= rect.left &&
        ev.clientX <= rect.right &&
        ev.clientY >= rect.top &&
        ev.clientY <= rect.bottom
      ) {
        return otherPaneId;
      }
      return null;
    };

    const onMove = (ev: PointerEvent) => {
      if (!didDrag && Math.hypot(ev.clientX - startX, ev.clientY - startY) > 8) {
        didDrag = true;
        setDraggingPaneId(paneId);
      }
      if (!didDrag) return;
      hoveredOther = evaluateHover(ev);
      setDragOverPaneId(hoveredOther);
    };

    const onUp = (ev: PointerEvent) => {
      const dropTarget = didDrag ? evaluateHover(ev) ?? hoveredOther : null;
      cleanup();
      if (dropTarget === otherPaneId) {
        handleSwapPanes();
      }
    };

    cleanupTimelineDragRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', cleanup);
  };

  const startMainSplitterDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !isWideLayout || layoutPrefs.layoutMode !== 'split') return;
    e.preventDefault();
    e.stopPropagation();
    cleanupTimelineDragRef.current?.();

    const bodyEl = scrollBodyRef.current;
    if (!bodyEl) return;
    const targetEl = e.currentTarget;
    const pointerId = e.pointerId;
    capturePointerSafe(targetEl, pointerId);
    setActiveSplitter('main');

    const updateSplit = (clientX: number) => {
      // Measured between the outer edges of the panes, without the divider, so that it stays under the pointer.
      const first = bodyEl.firstElementChild?.getBoundingClientRect();
      const last = bodyEl.lastElementChild?.getBoundingClientRect();
      if (!first || !last) return;
      const between = last.left - first.right;
      const width = last.right - first.left - between;
      if (width <= 0) return;
      const ratio = clampSplitRatio((clientX - first.left - between / 2) / width);
      setLayoutPrefs((prev) =>
        prev.splitRatio === ratio ? prev : { ...prev, splitRatio: ratio },
      );
    };

    let finished = false;
    const cleanup = () => {
      if (finished) return;
      finished = true;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', cleanup);
      releasePointerSafe(targetEl, pointerId);
      setActiveSplitter(null);
      if (cleanupTimelineDragRef.current === cleanup) cleanupTimelineDragRef.current = null;
    };

    const onMove = (ev: PointerEvent) => updateSplit(ev.clientX);
    const onUp = (ev: PointerEvent) => {
      updateSplit(ev.clientX);
      cleanup();
    };

    cleanupTimelineDragRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', cleanup);
  };

  const setPresetsView = (view: CurvesPresetsView) =>
    setLayoutPrefs((prev) => ((prev.presetsView ?? 'full') === view ? prev : { ...prev, presetsView: view }));

  /** Down gives the room of the presets to the graph, one size at a time; up brings them back. */
  const startPresetsBarDrag = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    cleanupTimelineDragRef.current?.();
    presetsBarDraggedRef.current = false;
    const targetEl = e.currentTarget;
    const pointerId = e.pointerId;
    const startY = e.clientY;
    const startIndex = CURVES_PRESETS_VIEWS.indexOf(presetsView);
    capturePointerSafe(targetEl, pointerId);
    setActiveSplitter('presets');

    const onMove = (ev: PointerEvent) => {
      const dy = ev.clientY - startY;
      if (Math.abs(dy) > 4) presetsBarDraggedRef.current = true;
      const steps = Math.sign(dy) * Math.floor((Math.abs(dy) + 20) / 40);
      const index = Math.max(0, Math.min(CURVES_PRESETS_VIEWS.length - 1, startIndex + steps));
      setPresetsView(CURVES_PRESETS_VIEWS[index]);
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('pointercancel', cleanup);
      releasePointerSafe(targetEl, pointerId);
      setActiveSplitter(null);
      if (cleanupTimelineDragRef.current === cleanup) cleanupTimelineDragRef.current = null;
    };
    cleanupTimelineDragRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', cleanup);
    window.addEventListener('pointercancel', cleanup);
  };

  const handlePresetsBarClick = () => {
    const dragged = presetsBarDraggedRef.current;
    presetsBarDraggedRef.current = false;
    if (dragged) return;
    const next = (CURVES_PRESETS_VIEWS.indexOf(presetsView) + 1) % CURVES_PRESETS_VIEWS.length;
    setPresetsView(CURVES_PRESETS_VIEWS[next]);
  };

  const startInspectorSplitterDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    cleanupTimelineDragRef.current?.();

    const gridEl = timelineGridRef.current;
    if (!gridEl) return;
    const targetEl = e.currentTarget;
    const pointerId = e.pointerId;
    capturePointerSafe(targetEl, pointerId);
    setActiveSplitter('inspector');

    const updateRatio = (clientX: number) => {
      const rect = gridEl.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = clampInspectorRatio((clientX - rect.left) / rect.width);
      setLayoutPrefs((prev) =>
        prev.inspectorRatio === ratio ? prev : { ...prev, inspectorRatio: ratio },
      );
    };

    let finished = false;
    const cleanup = () => {
      if (finished) return;
      finished = true;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', cleanup);
      releasePointerSafe(targetEl, pointerId);
      setActiveSplitter(null);
      if (cleanupTimelineDragRef.current === cleanup) cleanupTimelineDragRef.current = null;
    };

    const onMove = (ev: PointerEvent) => updateRatio(ev.clientX);
    const onUp = (ev: PointerEvent) => {
      updateRatio(ev.clientX);
      cleanup();
    };

    cleanupTimelineDragRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', cleanup);
  };

  const selectControlSegment = (controlId: TransformControlId, segIdx: number) => {
    const scopeKey = `${clipNodeId ?? 'none'}:${activeTransform?.componentIndex ?? 'default'}:${controlId}`;
    if (clipNodeId) {
      setSelectedControlByClip((prev) => ({ ...prev, [clipNodeId]: controlId }));
    }
    setSelectedSegmentByKey((prev) => ({ ...prev, [scopeKey]: segIdx }));
    setSelectedAnchorTicks(null);
    setMarqueeAnchorTicksByControl({});
  };

  const handleTimelineLaneOrBackdropPointerDown = (
    e: React.PointerEvent<HTMLElement>,
    optionalControlId?: TransformControlId,
  ) => {
    if (e.button !== 0 || !hasVideoClip) return;
    e.preventDefault();
    e.stopPropagation();
    cleanupTimelineDragRef.current?.();

    const canvasEl = timelineCanvasRef.current;
    if (!canvasEl) return;
    const targetEl = e.currentTarget;
    const pointerId = e.pointerId;
    capturePointerSafe(targetEl, pointerId);

    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const initCanvasRect = canvasEl.getBoundingClientRect();
    const startLocalX = startClientX - initCanvasRect.left;
    const startLocalY = startClientY - initCanvasRect.top;

    let didMarquee = false;
    let latestMarqueeResult = computeMarqueeSelectedAnchors({
      rect: { startX: startLocalX, startY: startLocalY, currentX: startLocalX, currentY: startLocalY },
      timelineWidth: initCanvasRect.width,
      lanes: [],
    });

    const calcRatio = (clientX: number) => {
      const rect = canvasEl.getBoundingClientRect();
      if (rect.width <= 0) return 0;
      return clamp01((clientX - rect.left) / rect.width);
    };

    const measureLanesGeometry = (canvasRect: DOMRect): MarqueeLaneGeometry[] => {
      const geometries: MarqueeLaneGeometry[] = [];
      for (const row of controlRows) {
        const laneEl = trackLaneRefs.current[row.spec.id];
        if (!laneEl) continue;
        const laneRect = laneEl.getBoundingClientRect();
        geometries.push({
          controlId: row.spec.id,
          top: laneRect.top - canvasRect.top,
          bottom: laneRect.bottom - canvasRect.top,
          anchors: row.anchors,
        });
      }
      return geometries;
    };

    const applyMarqueeSelectionToState = (res: typeof latestMarqueeResult) => {
      if (res.controlIds.length === 0) {
        setMarqueeAnchorTicksByControl({});
        return;
      }
      setMarqueeAnchorTicksByControl(res.anchorTicksByControl);
      const animMatched = res.controlIds.filter((id) => animatedControlIds.includes(id));
      if (animMatched.length >= 2) {
        setSelectedControlsByClip((prev) => ({
          ...prev,
          [pillScopeKey]: animMatched,
        }));
      } else if (animMatched.length === 1) {
        setSelectedControlsByClip((prev) => {
          if (!(pillScopeKey in prev)) return prev;
          const updated = { ...prev };
          delete updated[pillScopeKey];
          return updated;
        });
      }
      const focusId = animMatched[0] ?? res.primaryControlId;
      if (clipNodeId && focusId) {
        setSelectedControlByClip((prev) => ({ ...prev, [clipNodeId]: focusId }));
      }
      setSelectedAnchorTicks(res.primaryAnchorTicks);
    };

    beginEffectsInteraction();

    let finished = false;
    const cleanup = () => {
      if (finished) return;
      finished = true;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', cleanup);
      releasePointerSafe(targetEl, pointerId);
      setMarqueeBox(null);
      if (cleanupTimelineDragRef.current === cleanup) cleanupTimelineDragRef.current = null;
      endEffectsInteraction();
    };

    const onMove = (ev: PointerEvent) => {
      const dist = Math.hypot(ev.clientX - startClientX, ev.clientY - startClientY);
      if (!didMarquee && dist > 4) {
        didMarquee = true;
      }
      if (!didMarquee) return;
      const rect = canvasEl.getBoundingClientRect();
      const curX = Math.max(0, Math.min(rect.width, ev.clientX - rect.left));
      const curY = Math.max(0, Math.min(rect.height, ev.clientY - rect.top));
      const nextBox: MarqueeSelectionRect = {
        startX: startLocalX,
        startY: startLocalY,
        currentX: curX,
        currentY: curY,
      };
      setMarqueeBox(nextBox);
      latestMarqueeResult = computeMarqueeSelectedAnchors({
        rect: nextBox,
        timelineWidth: rect.width,
        lanes: measureLanesGeometry(rect),
      });
      setMarqueeAnchorTicksByControl(latestMarqueeResult.anchorTicksByControl);
    };

    const onUp = (ev: PointerEvent) => {
      cleanup();
      if (didMarquee) {
        applyMarqueeSelectionToState(latestMarqueeResult);
        return;
      }
      if (optionalControlId) {
        selectControlRow(optionalControlId);
      } else {
        setMarqueeAnchorTicksByControl({});
      }
      void scrubClipPlayhead(calcRatio(ev.clientX));
    };

    cleanupTimelineDragRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', cleanup);
  };

  const startPlayheadScrub = (
    e: React.PointerEvent<HTMLElement>,
    optionalControlId?: TransformControlId,
  ) => {
    if (e.button !== 0 || !hasVideoClip) return;
    e.preventDefault();
    e.stopPropagation();
    cleanupTimelineDragRef.current?.();

    const canvasEl = timelineCanvasRef.current;
    if (!canvasEl) return;
    const targetEl = e.currentTarget;
    const pointerId = e.pointerId;
    capturePointerSafe(targetEl, pointerId);

    const calcRatio = (clientX: number) => {
      const rect = canvasEl.getBoundingClientRect();
      if (rect.width <= 0) return 0;
      return clamp01((clientX - rect.left) / rect.width);
    };

    if (optionalControlId) {
      selectControlRow(optionalControlId);
    } else {
      setMarqueeAnchorTicksByControl({});
    }

    beginEffectsInteraction();
    void scrubClipPlayhead(calcRatio(e.clientX));

    let finished = false;
    const cleanup = () => {
      if (finished) return;
      finished = true;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', cleanup);
      releasePointerSafe(targetEl, pointerId);
      if (cleanupTimelineDragRef.current === cleanup) cleanupTimelineDragRef.current = null;
      endEffectsInteraction();
    };
    const onMove = (ev: PointerEvent) => {
      void scrubClipPlayhead(calcRatio(ev.clientX));
    };
    const onUp = (ev: PointerEvent) => {
      void scrubClipPlayhead(calcRatio(ev.clientX));
      cleanup();
    };
    cleanupTimelineDragRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', cleanup);
  };

  const handleSegmentBarPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    controlId: TransformControlId,
    segIdx: number,
  ) => {
    if (e.button !== 0 || !hasVideoClip) return;
    e.preventDefault();
    e.stopPropagation();
    cleanupTimelineDragRef.current?.();

    const canvasEl = timelineCanvasRef.current;
    if (!canvasEl) return;
    const targetEl = e.currentTarget;
    const pointerId = e.pointerId;
    capturePointerSafe(targetEl, pointerId);

    const calcRatio = (clientX: number) => {
      const rect = canvasEl.getBoundingClientRect();
      if (rect.width <= 0) return 0;
      return clamp01((clientX - rect.left) / rect.width);
    };

    const startX = e.clientX;
    let didDrag = false;
    beginEffectsInteraction();

    let finished = false;
    const cleanup = () => {
      if (finished) return;
      finished = true;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', cleanup);
      releasePointerSafe(targetEl, pointerId);
      if (cleanupTimelineDragRef.current === cleanup) cleanupTimelineDragRef.current = null;
      endEffectsInteraction();
    };
    const onMove = (ev: PointerEvent) => {
      if (!didDrag && Math.abs(ev.clientX - startX) > 3) {
        didDrag = true;
      }
      if (didDrag) {
        void scrubClipPlayhead(calcRatio(ev.clientX));
      }
    };
    const onUp = (ev: PointerEvent) => {
      cleanup();
      if (didDrag) {
        void scrubClipPlayhead(calcRatio(ev.clientX));
      } else {
        selectControlSegment(controlId, segIdx);
      }
    };

    cleanupTimelineDragRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', cleanup);
  };

  const handleDiamondPointerDown = (
    e: React.PointerEvent<HTMLButtonElement>,
    row: ReconciledTransformControlRow,
    anchor: ReconciledTransformKeyPoint,
  ) => {
    if (e.button !== 0 || !hasVideoClip || row.componentIndex === null || !anchor.ticks) return;
    e.preventDefault();
    e.stopPropagation();
    cleanupTimelineDragRef.current?.();

    const canvasEl = timelineCanvasRef.current;
    if (!canvasEl) return;
    const targetEl = e.currentTarget;
    const pointerId = e.pointerId;
    capturePointerSafe(targetEl, pointerId);

    const calcRatio = (clientX: number) => {
      const rect = canvasEl.getBoundingClientRect();
      if (rect.width <= 0) return anchor.clampedRatio;
      return clamp01((clientX - rect.left) / rect.width);
    };

    const startX = e.clientX;
    const oldTicks = anchor.ticks;
    const compIndex = row.componentIndex;
    let didMove = false;
    let latestRatio = calcRatio(e.clientX);

    beginEffectsInteraction();

    let finished = false;
    const cleanup = () => {
      if (finished) return;
      finished = true;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      releasePointerSafe(targetEl, pointerId);
      if (cleanupTimelineDragRef.current === cleanup) cleanupTimelineDragRef.current = null;
      endEffectsInteraction();
    };
    const onMove = (ev: PointerEvent) => {
      if (!didMove && Math.abs(ev.clientX - startX) > 2) {
        didMove = true;
      }
      if (!didMove) return;
      latestRatio = calcRatio(ev.clientX);
      setKfDragPreview({
        controlId: row.spec.id,
        oldTicks,
        offsetRatio: latestRatio,
      });
    };
    const onCancel = () => {
      cleanup();
      setKfDragPreview(null);
    };
    const onUp = (ev: PointerEvent) => {
      if (!didMove && Math.abs(ev.clientX - startX) > 2) {
        didMove = true;
      }
      latestRatio = calcRatio(ev.clientX);
      cleanup();
      if (didMove && Math.abs(latestRatio - anchor.clampedRatio) > 0.0005) {
        setMarqueeAnchorTicksByControl({});
        void moveCurvesTransformKeyframe({
          clipNodeId: clipNodeId ?? undefined,
          componentIndex: compIndex,
          paramIndex: row.spec.paramIndex,
          kind: row.spec.kind,
          oldTicks,
          newOffsetRatio: latestRatio,
        }).finally(() => {
          setKfDragPreview(null);
        });
      } else if (ev.shiftKey || ev.ctrlKey || ev.metaKey) {
        setKfDragPreview(null);
        setMarqueeAnchorTicksByControl((prev) => {
          const next: Partial<Record<TransformControlId, string[]>> = { ...prev };
          if (
            Object.keys(next).length === 0 &&
            selectedAnchorTicks &&
            activeRow.anchors.some((a) => a.ticks === selectedAnchorTicks)
          ) {
            next[activeRow.spec.id] = [selectedAnchorTicks];
          }
          const curList = next[row.spec.id] ?? [];
          if (curList.includes(oldTicks)) {
            const filtered = curList.filter((t) => t !== oldTicks);
            if (filtered.length > 0) next[row.spec.id] = filtered;
            else delete next[row.spec.id];
          } else {
            next[row.spec.id] = [...curList, oldTicks];
          }
          return next;
        });
        if (clipNodeId) {
          setSelectedControlByClip((prev) => ({ ...prev, [clipNodeId]: row.spec.id }));
        }
        setSelectedAnchorTicks(oldTicks);
      } else {
        setKfDragPreview(null);
        setMarqueeAnchorTicksByControl({});
        if (clipNodeId) {
          setSelectedControlByClip((prev) => ({ ...prev, [clipNodeId]: row.spec.id }));
        }
        setSelectedAnchorTicks(oldTicks);
        void scrubClipPlayhead(anchor.clampedRatio);
      }
      rootRef.current?.focus({ preventScroll: true });
    };

    cleanupTimelineDragRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  const jumpToAnchorKeyframe = (
    controlId: TransformControlId,
    anchor: ReconciledTransformKeyPoint,
  ) => {
    selectControlRow(controlId);
    setSelectedAnchorTicks(anchor.ticks);
    setViewWindow((prev) => revealRatioInTimelineWindow(prev, anchor.clampedRatio));
    void scrubClipPlayhead(anchor.clampedRatio);
  };

  const startPanZoomDrag = (
    e: React.PointerEvent<HTMLElement>,
    mode: 'pan' | 'start' | 'end',
    overrideInitialWindow?: TimelineViewportWindow,
  ) => {
    if (e.button !== 0 || !hasVideoClip) return;
    e.preventDefault();
    e.stopPropagation();
    cleanupTimelineDragRef.current?.();

    const trackEl = panZoomTrackRef.current;
    if (!trackEl) return;
    const trackRect = trackEl.getBoundingClientRect();
    if (trackRect.width <= 0) return;

    const targetEl = e.currentTarget;
    const pointerId = e.pointerId;
    capturePointerSafe(targetEl, pointerId);

    const startX = e.clientX;
    const trackWidth = trackRect.width;
    const initial = overrideInitialWindow ?? viewWindow;

    const applyDelta = (clientX: number) => {
      const deltaRatio = (clientX - startX) / trackWidth;
      if (mode === 'pan') {
        setViewWindow(panTimelineWindow(initial, deltaRatio));
      } else {
        setViewWindow(resizeTimelineWindowEdgeAnchored(initial, mode, deltaRatio, playheadRatio));
      }
    };

    let finished = false;
    const cleanup = () => {
      if (finished) return;
      finished = true;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      releasePointerSafe(targetEl, pointerId);
      if (cleanupTimelineDragRef.current === cleanup) cleanupTimelineDragRef.current = null;
    };
    const onMove = (ev: PointerEvent) => {
      applyDelta(ev.clientX);
    };
    const onCancel = () => {
      setViewWindow(initial);
      cleanup();
    };
    const onUp = (ev: PointerEvent) => {
      applyDelta(ev.clientX);
      cleanup();
    };

    cleanupTimelineDragRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  const handlePanZoomTrackPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !hasVideoClip) return;
    const trackEl = panZoomTrackRef.current;
    if (!trackEl) return;
    const rect = trackEl.getBoundingClientRect();
    if (rect.width <= 0) return;
    const clickRatio = clamp01((e.clientX - rect.left) / rect.width);
    const jumped = panTimelineWindowToCenter(viewWindow, clickRatio);
    setViewWindow(jumped);
    startPanZoomDrag(e, 'pan', jumped);
  };

  const handleTimelineWheel = (e: WheelEvent) => {
    const viewportEl = timelineScrollRef.current;
    if (!hasVideoClip || !viewportEl) return;
    const absX = Math.abs(e.deltaX);
    const absY = Math.abs(e.deltaY);
    if (zoom > 1.01 && absX > absY && absX > 0) {
      const width = Math.max(120, viewportEl.clientWidth);
      const span = viewWindow.end - viewWindow.start;
      const deltaRatio = (e.deltaX / width) * span;
      setViewWindow((prev) => panTimelineWindow(prev, deltaRatio));
      return;
    }
    if (e.shiftKey && zoom > 1.01 && absY > 0) {
      const width = Math.max(120, viewportEl.clientWidth);
      const span = viewWindow.end - viewWindow.start;
      const deltaRatio = (e.deltaY / width) * span;
      setViewWindow((prev) => panTimelineWindow(prev, deltaRatio));
      return;
    }
    if (absY > 0) {
      if (e.cancelable) e.preventDefault();
      const clampedDelta = Math.max(-240, Math.min(240, e.deltaY));
      const factor = Math.exp(-clampedDelta * 0.0025);
      setViewWindow((prev) => zoomTimelineWindowAtAnchor(prev, factor, playheadRatio));
    }
  };

  const handleTimelineWheelRef = useRef(handleTimelineWheel);
  handleTimelineWheelRef.current = handleTimelineWheel;
  const wheelOnLanes = useActiveWheel(handleTimelineWheelRef);
  const wheelOnZoomBar = useActiveWheel(handleTimelineWheelRef);
  const setTimelineViewport = useCallback((el: HTMLDivElement | null) => {
    timelineScrollRef.current = el;
    wheelOnLanes(el);
  }, [wheelOnLanes]);

  const zoomTimelineByStep = (factor: number) => {
    if (!hasVideoClip) return;
    setViewWindow((prev) => zoomTimelineWindowAtAnchor(prev, factor, playheadRatio));
  };

  const canResetAllTransform = Boolean(
    hasVideoClip && activeTransform && !applying && !applyingEffects,
  );

  const handleResetAllTransform = async () => {
    if (!canResetAllTransform || !activeTransform) return;
    setRowResetTokens((prev) => ({
      position: (prev.position ?? 0) + 1,
      scale: (prev.scale ?? 0) + 1,
      rotation: (prev.rotation ?? 0) + 1,
      opacity: (prev.opacity ?? 0) + 1,
    }));
    setSelectedAnchorTicks(null);
    setMarqueeAnchorTicksByControl({});
    setApplying(true);
    try {
      await resetCurvesTransformEffect({
        clipNodeId: clipNodeId ?? undefined,
        componentIndex: activeTransform.componentIndex,
      });
    } finally {
      setApplying(false);
    }
  };

  // Determine active target for [◁x] Delete button
  const selectedAnchorMatch = useMemo(() => {
    if (!selectedAnchorTicks) return null;
    const idx = activeRow.anchors.findIndex((a) => a.ticks === selectedAnchorTicks);
    return idx >= 0 ? { anchor: activeRow.anchors[idx], index: idx } : null;
  }, [activeRow, selectedAnchorTicks]);

  const selectedKeyframeDeleteTargets = useMemo(() => {
    if (!hasVideoClip) return [];
    const marqueeTargets: Array<{
      clipNodeId?: string;
      componentIndex: number;
      paramIndex: number;
      ticks: string;
    }> = [];
    for (const row of controlRows) {
      const list = marqueeAnchorTicksByControl[row.spec.id];
      if (!list || list.length === 0 || row.componentIndex === null) continue;
      for (const ticks of list) {
        if (row.anchors.some((a) => a.ticks === ticks)) {
          marqueeTargets.push({
            clipNodeId: clipNodeId ?? undefined,
            componentIndex: row.componentIndex,
            paramIndex: row.spec.paramIndex,
            ticks,
          });
        }
      }
    }
    if (marqueeTargets.length > 0) return marqueeTargets;
    if (selectedAnchorMatch && activeRow.componentIndex !== null) {
      return [
        {
          clipNodeId: clipNodeId ?? undefined,
          componentIndex: activeRow.componentIndex,
          paramIndex: activeRow.spec.paramIndex,
          ticks: selectedAnchorMatch.anchor.ticks,
        },
      ];
    }
    if (activeRow.keyAtPlayhead && activeRow.componentIndex !== null) {
      return [
        {
          clipNodeId: clipNodeId ?? undefined,
          componentIndex: activeRow.componentIndex,
          paramIndex: activeRow.spec.paramIndex,
          ticks: activeRow.keyAtPlayhead.ticks,
        },
      ];
    }
    return [];
  }, [
    hasVideoClip,
    controlRows,
    marqueeAnchorTicksByControl,
    clipNodeId,
    selectedAnchorMatch,
    activeRow,
  ]);

  const canDeleteSelectedKeyframes = Boolean(
    hasVideoClip && selectedKeyframeDeleteTargets.length > 0 && !applying && !applyingEffects,
  );

  const handleDeleteSelectedKeyframes = async () => {
    if (!canDeleteSelectedKeyframes || selectedKeyframeDeleteTargets.length === 0) return;
    const targets = selectedKeyframeDeleteTargets;
    setSelectedAnchorTicks(null);
    setMarqueeAnchorTicksByControl({});
    await removeCurvesTransformKeyframes(targets);
  };

  const handleCurvesRootKeyDown = (e: KeyboardEvent | React.KeyboardEvent) => {
    if (e.defaultPrevented || isKeyboardEditableTarget(e.target)) return;
    const hasAccel = (e.ctrlKey || e.metaKey) && !e.altKey;
    const lowerKey = typeof e.key === 'string' ? e.key.toLowerCase() : '';
    if (hasAccel && lowerKey === 'z' && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      void undo({ scope: 'curves' });
      return;
    }
    if (hasAccel && ((lowerKey === 'z' && e.shiftKey) || (lowerKey === 'y' && !e.shiftKey))) {
      e.preventDefault();
      e.stopPropagation();
      void redo({ scope: 'curves' });
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (canDeleteSelectedKeyframes && selectedKeyframeDeleteTargets.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        void handleDeleteSelectedKeyframes();
      }
      return;
    }
    if (e.key === 'Escape') {
      if (selectedAnchorTicks || Object.keys(marqueeAnchorTicksByControl).length > 0) {
        setSelectedAnchorTicks(null);
        setMarqueeAnchorTicksByControl({});
      }
    }
  };

  const handleCurvesRootKeyDownRef = useRef(handleCurvesRootKeyDown);
  handleCurvesRootKeyDownRef.current = handleCurvesRootKeyDown;

  useEffect(() => {
    if (!curvesSyncActive) return;
    const onWindowKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const lowerKey = typeof e.key === 'string' ? e.key.toLowerCase() : '';
      const isUndoRedoKey =
        (e.ctrlKey || e.metaKey) && !e.altKey && (lowerKey === 'z' || lowerKey === 'y');
      const isNavOrDelete =
        e.key === 'Delete' || e.key === 'Backspace' || e.key === 'Escape';
      if (!isUndoRedoKey && !isNavOrDelete) return;
      const rootEl = rootRef.current;
      if (!rootEl) return;
      const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
      const isBodyFocus =
        !activeEl ||
        activeEl === document.body ||
        activeEl === document.documentElement;
      const focusAllowed = isUndoRedoKey
        ? isBodyFocus || rootEl.contains(activeEl)
        : Boolean(activeEl && rootEl.contains(activeEl));
      if (!focusAllowed) return;
      handleCurvesRootKeyDownRef.current(e);
    };
    window.addEventListener('keydown', onWindowKeyDown);
    return () => window.removeEventListener('keydown', onWindowKeyDown);
  }, [curvesSyncActive]);

  const eraseTargetRows = useMemo(
    () =>
      selectedTargetEntries
        .map((e) => e.row)
        .filter((row) => canEraseControlCurve(row, playheadRatio, ticksPerFrame)),
    [selectedTargetEntries, playheadRatio, ticksPerFrame],
  );

  const canEraseAppliedCurve = Boolean(
    hasVideoClip && eraseTargetRows.length > 0 && !applying && !applyingEffects,
  );

  const handleEraseAppliedCurve = async () => {
    if (!canEraseAppliedCurve || activeTransform == null) return;
    const targets = selectedTargetEntries
      .filter((entry) => canEraseControlCurve(entry.row, playheadRatio, ticksPerFrame))
      .map((entry) => ({
        controlId: entry.row.spec.id,
        paramIndex: entry.row.spec.paramIndex,
        segmentIndex: entry.segmentIndex,
      }));
    if (targets.length === 0) return;

    setApplying(true);
    try {
      await clearAppliedCurvesToEndpoints({
        clipNodeId: clipNodeId ?? undefined,
        componentIndex: activeTransform.componentIndex,
        targets,
      });
    } finally {
      setApplying(false);
    }
  };

  const singleFallbackEntry =
    selectedTargetEntries.length === 1 && activeRow.anchors.length < 2
      ? selectedTargetEntries[0]
      : null;

  const displayTargetRow = singleFallbackEntry ? singleFallbackEntry.row : activeRow;
  const displayTargetSegment = singleFallbackEntry
    ? singleFallbackEntry.segmentIndex !== null
      ? (singleFallbackEntry.row.segments[singleFallbackEntry.segmentIndex] ?? null)
      : null
    : activeSegment;

  // Segment contextual status label
  const segmentBarLabel = useMemo(() => {
    if (!activeRow) return 'Curves';
    if (selectedTargetEntries.length > 1) {
      const names = selectedTargetEntries.map((e) => e.row.spec.label).join(' + ');
      return tx(
        `${names} · ${selectedTargetEntries.length} properties`,
        `${names} · ${selectedTargetEntries.length} propriedades`,
      );
    }
    if (singleFallbackEntry) {
      if (displayTargetSegment) {
        return `${displayTargetRow.spec.label} · keyframes ${displayTargetSegment.index + 1} → ${displayTargetSegment.index + 2}`;
      }
      return `${displayTargetRow.spec.label} · ${displayTargetRow.anchors.length} keyframes`;
    }
    if (selectedAnchorMatch) {
      return `${activeRow.spec.label} · keyframe ${selectedAnchorMatch.index + 1}`;
    }
    if (activeSegment) {
      return `${activeRow.spec.label} · keyframes ${activeSegment.index + 1} → ${activeSegment.index + 2}`;
    }
    if (activeRow.anchors.length === 1) {
      return `${activeRow.spec.label} · 1 keyframe`;
    }
    if (activeRow.anchors.length >= 2) {
      return `${activeRow.spec.label} · ${activeRow.anchors.length} keyframes`;
    }
    return tx(`${activeRow.spec.label} · no keyframes`, `${activeRow.spec.label} · sem keyframes`);
  }, [
    activeRow,
    activeSegment,
    selectedAnchorMatch,
    selectedTargetEntries,
    singleFallbackEntry,
    displayTargetRow,
    displayTargetSegment,
    tx,
  ]);

  // Preview span on Premiere timeline
  const previewSpan = useMemo(() => {
    if (activeSegment) {
      return {
        startRatio: activeSegment.clampedStartRatio,
        endRatio: activeSegment.clampedEndRatio,
      };
    }
    if (activeRow.segments.length > 0) {
      return {
        startRatio: activeRow.segments[0].clampedStartRatio,
        endRatio: activeRow.segments[activeRow.segments.length - 1].clampedEndRatio,
      };
    }
    return null;
  }, [activeSegment, activeRow]);

  const canPreviewPremiere =
    previewingCurveSegment ||
    Boolean(
      hasVideoClip &&
        activeRow.anchors.length >= 2 &&
        previewSpan &&
        previewSpan.endRatio > previewSpan.startRatio + 1e-4,
    );

  const canApplyCurve = Boolean(
    hasVideoClip && selectedTargetEntries.length > 0 && !applying && !applyingEffects,
  );

  const handleTogglePreviewPremiere = async () => {
    if (previewingCurveSegment) {
      await stopPreviewOnPremiere();
      return;
    }
    if (!previewSpan || previewSpan.endRatio <= previewSpan.startRatio) return;
    await previewSegmentOnPremiere({
      clipNodeId: clipNodeId ?? undefined,
      startRatio: previewSpan.startRatio,
      endRatio: previewSpan.endRatio,
    });
  };

  const handleApplyCurve = async () => {
    if (!canApplyCurve || selectedTargetEntries.length === 0) return;
    setApplying(true);
    try {
      await applyCurveToTransformTargets({
        clipNodeId: clipNodeId ?? undefined,
        ...(activeTransform ? { componentIndex: activeTransform.componentIndex } : {}),
        targets: selectedTargetEntries.map((entry) => ({
          controlId: entry.row.spec.id,
          paramIndex: entry.row.spec.paramIndex,
          kind: entry.row.spec.kind,
          segmentIndex: entry.segmentIndex,
        })),
        curve,
        samples,
      });
    } finally {
      setApplying(false);
    }
  };

  const handleSavePresetSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPresetName.trim()) return;
    const saved = saveCustomCurvePreset(newPresetName, curve);
    if (saved) {
      setNewPresetName('');
      setAddingPreset(false);
    }
  };

  const setCoordValue = (idx: 0 | 1 | 2 | 3, val: number) => {
    setCurve((prev) => {
      const next: CurveTuple = [...prev] as CurveTuple;
      next[idx] = idx === 0 || idx === 2 ? clampX(val) : clampBezierY(val);
      return next;
    });
  };

  const handleRefresh = () => {
    void refreshClipEffects();
    void refreshAnimatedProperties();
  };

  const activeTransformNumber = useMemo(() => {
    if (!activeTransform) return 1;
    const idx = transformComponents.findIndex(
      (c) => c.componentIndex === activeTransform.componentIndex,
    );
    return idx >= 0 ? idx + 1 : 1;
  }, [activeTransform, transformComponents]);

  const headerTitleText = clipEffectsState?.clipNodeId
    ? `Clip: ${clipEffectsState.clipName ?? 'Clip'}${clipEffectsState.trackLabel ? ` · ${clipEffectsState.trackLabel}` : ''}`
    : tx('No clip selected', 'Nenhum clipe selecionado');
  const headerTimecode = resolveHeaderTimecode(clipEffectsState);

  const p0 = { x: scales.xScale(0), y: scales.yScale(0) };
  const p1 = { x: scales.xScale(1), y: scales.yScale(1) };
  const c1 = { x: scales.xScale(curve[0]), y: scales.yScale(curve[1]) };
  const c2 = { x: scales.xScale(curve[2]), y: scales.yScale(curve[3]) };

  const unitTop = scales.yScale(1);
  const unitBottom = scales.yScale(0);
  const unitLeft = scales.xScale(0);
  const unitRight = scales.xScale(1);

  const scrollBodyStyle =
    isWideLayout && layoutPrefs.layoutMode === 'split'
      ? (curvesColumnVars(layoutPrefs) as React.CSSProperties)
      : undefined;

  const timelineGridStyle = timelineColumnVars(layoutPrefs) as React.CSSProperties;

  const rootClassName = [
    'curves-root',
    isWideLayout ? 'curves-wide' : 'curves-narrow',
    narrowTier === 'compact-360' ? 'curves-compact-360' : '',
    narrowTier === 'compact-300' ? 'curves-compact-360 curves-compact-300' : '',
    layoutPrefs.layoutMode === 'stacked' ? 'curves-stacked' : 'curves-split',
  ]
    .filter(Boolean)
    .join(' ');

  const inspectorPane = (
    <section
      key="inspector"
      ref={motionPaneRef}
      className="curves-pane curves-pane-motion"
      data-drag-source={draggingPaneId === 'inspector' ? 'true' : undefined}
      data-drop-target={dragOverPaneId === 'inspector' ? 'true' : undefined}
    >
      <div className="curves-pane-header">
        <div
          className="curves-pane-drag-handle"
          title={tx('Drag to swap pane order', 'Arraste para trocar a ordem dos painéis')}
          onPointerDown={(e) => startPaneReorderDrag(e, 'inspector')}
          {...blockHtml5DragProps}
        >
          <GripVertical size={11} className="curves-pane-grip-icon" />
          <span className="curves-pane-header-title">Effect Controls</span>
        </div>
        <div className="curves-pane-header-actions">
          <button
            type="button"
            className="icon-btn curves-pane-action-btn"
            title={tx(
              'Swap pane positions (Effect Controls ⇄ Curves)',
              'Inverter posição dos painéis (Effect Controls ⇄ Curvas)',
            )}
            aria-label={tx('Swap pane positions', 'Inverter posição dos painéis')}
            onClick={handleSwapPanes}
          >
            <ArrowLeftRight size={11} />
          </button>
          <button
            type="button"
            className={`icon-btn curves-pane-action-btn ${layoutPrefs.layoutMode === 'stacked' ? 'active' : ''}`}
            title={
              layoutPrefs.layoutMode === 'split'
                ? tx('Stack panes vertically', 'Empilhar painéis verticalmente')
                : tx('Show panes side by side', 'Exibir painéis lado a lado')
            }
            aria-label={
              layoutPrefs.layoutMode === 'split'
                ? tx('Stack panes vertically', 'Empilhar painéis verticalmente')
                : tx('Show panes side by side', 'Exibir painéis lado a lado')
            }
            onClick={handleToggleLayoutMode}
          >
            {layoutPrefs.layoutMode === 'split' ? <Rows2 size={11} /> : <Columns2 size={11} />}
          </button>
        </div>
      </div>

      {/* 2. Premiere Effect Controls Table: Left Inspector + Resizable Splitter + Right Keyframes */}
      <div
        ref={timelineGridRef}
        className={`curves-timeline-grid ${motionCollapsed ? 'is-collapsed' : ''}`}
        style={timelineGridStyle}
      >
                {/* Left Column: Header + 4 Aligned Table Rows + Footer Spacer */}
                <div className="curves-controls-col">
                  <div className="curves-inspector-header">
                    <button
                      type="button"
                      className="curves-collapse-btn"
                      aria-expanded={!motionCollapsed}
                      title={
                        motionCollapsed
                          ? tx('Expand Transform parameters', 'Expandir parâmetros Transform')
                          : tx('Collapse Transform parameters', 'Recolher parâmetros Transform')
                      }
                      onClick={() => setMotionCollapsed((v) => !v)}
                    >
                      {motionCollapsed ? <ChevronRight size={11} /> : <ChevronDown size={11} />}
                    </button>

                    <div className="curves-motion-menu-wrap" ref={motionMenuRef}>
                      <button
                        type="button"
                        className={`curves-fx-selector-btn ${motionMenuOpen ? 'active' : ''}`}
                        title={tx('Select or create Transform instance', 'Selecionar ou criar instância de Transform')}
                        onClick={() => setMotionMenuOpen((v) => !v)}
                      >
                        <span className="ec-fx-badge" aria-hidden="true">
                          fx
                        </span>
                        <span className="curves-fx-title">
                          {activeTransform ? `Transform #${activeTransformNumber}` : 'Transform'}
                        </span>
                        {transformComponents.length > 1 && (
                          <span className="curves-motion-badge">{transformComponents.length}</span>
                        )}
                        <ChevronDown size={10} className="curves-fx-caret" />
                      </button>

                      {motionMenuOpen && (
                        <div className="curves-motion-popover" role="menu">
                          {transformComponents.length === 0 ? (
                            <div className="curves-motion-empty">
                              {tx(
                                'No Transform on clip (created automatically on edit)',
                                'Nenhum Transform no clipe (criado automaticamente ao editar)',
                              )}
                            </div>
                          ) : (
                            transformComponents.map((comp, idx) => {
                              const isSelected =
                                activeTransform?.componentIndex === comp.componentIndex;
                              return (
                                <button
                                  key={comp.componentIndex}
                                  type="button"
                                  role="menuitemradio"
                                  aria-checked={isSelected}
                                  className={`curves-motion-item ${isSelected ? 'active' : ''}`}
                                  onClick={() => {
                                    if (clipNodeId) {
                                      selectTransformForClip(clipNodeId, comp.componentIndex);
                                    }
                                    setMotionMenuOpen(false);
                                  }}
                                >
                                  <span>Transform #{idx + 1}</span>
                                  {isSelected && <span className="curves-motion-dot" />}
                                </button>
                              );
                            })
                          )}
                          <div className="curves-motion-divider" />
                          <button
                            type="button"
                            className="curves-motion-add-btn"
                            onClick={() => {
                              setMotionMenuOpen(false);
                              void createAdditionalTransformForClip(clipNodeId ?? undefined);
                            }}
                          >
                            <Plus size={11} />
                            <span>{tx('+ New Transform', '+ Novo Transform')}</span>
                          </button>
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      className="curves-kf-delete-btn"
                      disabled={!canDeleteSelectedKeyframes}
                      title={
                        canDeleteSelectedKeyframes
                          ? selectedKeyframeDeleteTargets.length > 1
                            ? tx(
                                `Delete ${selectedKeyframeDeleteTargets.length} selected keyframes (Delete)`,
                                `Apagar ${selectedKeyframeDeleteTargets.length} keyframes selecionados (Delete)`,
                              )
                            : tx(
                                'Delete selected or playhead keyframe (Delete)',
                                'Apagar keyframe selecionado ou no playhead (Delete)',
                              )
                          : tx(
                              'Select a keyframe to delete (Delete)',
                              'Selecione um keyframe para apagar (Delete)',
                            )
                      }
                      aria-label={tx('Delete selected keyframes', 'Apagar keyframes selecionados')}
                      onClick={() => void handleDeleteSelectedKeyframes()}
                    >
                      <Trash2 size={10} />
                    </button>

                    <button
                      type="button"
                      className="curves-global-reset-btn"
                      disabled={!canResetAllTransform}
                      title={
                        activeTransform
                          ? tx(
                              'Reset all Transform parameters and keyframes',
                              'Resetar todos os parâmetros e keyframes do Transform',
                            )
                          : tx(
                              'No Transform applied to clip yet',
                              'Nenhum Transform aplicado no clipe ainda',
                            )
                      }
                      aria-label={tx('Reset Transform effect', 'Resetar efeito Transform')}
                      onClick={() => void handleResetAllTransform()}
                    >
                      <RotateCcw size={10} />
                    </button>
                  </div>

                  {!motionCollapsed &&
                    controlRows.map((row) => {
                      const isRowActive = activeRow.spec.id === row.spec.id;
                      const isTargetRow =
                        row.anchors.length >= 2 && selectedControlSet.has(row.spec.id);
                      const [posX, posY] =
                        row.spec.id === 'position'
                          ? formatPositionPixels(row.value, seqWidth, seqHeight)
                          : [0, 0];
                      const posPixels =
                        row.spec.id === 'position'
                          ? normalizedPointToPixels(row.value, seqWidth, seqHeight)
                          : [0, 0];
                      const nav = resolveRowKeyframeNavigation({
                        anchors: row.anchors,
                        keyAtPlayhead: row.keyAtPlayhead,
                        playheadRatio,
                      });

                      return (
                        <div
                          key={row.spec.id}
                          className={`curves-control-row ${isRowActive ? 'active' : ''} ${isTargetRow ? 'is-target' : ''}`}
                          onClick={(e) => handleControlRowClick(e, row)}
                        >
                          <button
                            type="button"
                            className={`curves-stopwatch-btn ${row.isTimeVarying ? 'active' : ''}`}
                            title={
                              row.isTimeVarying
                                ? tx(
                                    `Disable ${row.spec.label} keyframes`,
                                    `Desativar keyframes de ${row.spec.label}`,
                                  )
                                : tx(
                                    `Enable ${row.spec.label} keyframes at playhead`,
                                    `Ativar keyframes de ${row.spec.label} no playhead`,
                                  )
                            }
                            aria-label={tx(
                              `Toggle ${row.spec.label} animation`,
                              `Alternar animação de ${row.spec.label}`,
                            )}
                            onClick={(e) => {
                              e.stopPropagation();
                              selectControlRow(row.spec.id);
                              void setCurvesTransformParam({
                                clipNodeId: clipNodeId ?? undefined,
                                controlId: row.spec.id,
                                ...(row.isTimeVarying
                                  ? { setTimeVarying: false }
                                  : { toggleKeyframeAtPlayhead: true }),
                              });
                            }}
                          >
                            <Timer size={12} />
                          </button>

                          <span className="curves-control-label" title={row.spec.label}>
                            {row.spec.label}
                          </span>

                          <div
                            className="curves-values-cell"
                            onClick={(e) => {
                              e.stopPropagation();
                              selectControlRow(row.spec.id);
                            }}
                          >
                            {row.spec.id === 'position' ? (
                              <>
                                <ScrubbablePillInput
                                  className="curves-pill-coord"
                                  numericValue={Math.round(posPixels[0])}
                                  displayValue={String(posX)}
                                  scopeKey={pillScopeKey}
                                  resetToken={rowResetTokens.position ?? 0}
                                  hasError={hasHostError}
                                  ariaLabel="Position X"
                                  title={tx(
                                    'Position X (px) — drag or click to type',
                                    'Posição X (px) — arraste ou clique para digitar',
                                  )}
                                  stepPerPx={1}
                                  formatRawEdit={(v) => String(Math.round(v))}
                                  parseEdit={parsePositionAxisInput}
                                  onChangeValue={(nextX) => {
                                    const nextNorm = buildNormalizedPositionFromAxisEdit(
                                      row.value,
                                      'x',
                                      nextX,
                                      seqWidth,
                                      seqHeight,
                                    );
                                    return setCurvesTransformParam({
                                      clipNodeId: clipNodeId ?? undefined,
                                      controlId: 'position',
                                      value: nextNorm,
                                    });
                                  }}
                                  onBeginInteraction={beginEffectsInteraction}
                                  onEndInteraction={endEffectsInteraction}
                                />
                                <ScrubbablePillInput
                                  className="curves-pill-coord"
                                  numericValue={Math.round(posPixels[1])}
                                  displayValue={String(posY)}
                                  scopeKey={pillScopeKey}
                                  resetToken={rowResetTokens.position ?? 0}
                                  hasError={hasHostError}
                                  ariaLabel="Position Y"
                                  title={tx(
                                    'Position Y (px) — drag or click to type',
                                    'Posição Y (px) — arraste ou clique para digitar',
                                  )}
                                  stepPerPx={1}
                                  formatRawEdit={(v) => String(Math.round(v))}
                                  parseEdit={parsePositionAxisInput}
                                  onChangeValue={(nextY) => {
                                    const nextNorm = buildNormalizedPositionFromAxisEdit(
                                      row.value,
                                      'y',
                                      nextY,
                                      seqWidth,
                                      seqHeight,
                                    );
                                    return setCurvesTransformParam({
                                      clipNodeId: clipNodeId ?? undefined,
                                      controlId: 'position',
                                      value: nextNorm,
                                    });
                                  }}
                                  onBeginInteraction={beginEffectsInteraction}
                                  onEndInteraction={endEffectsInteraction}
                                />
                              </>
                            ) : row.spec.id === 'scale' ? (
                              <ScrubbablePillInput
                                numericValue={Number(row.value)}
                                displayValue={formatScaleDisplay(row.value)}
                                scopeKey={pillScopeKey}
                                resetToken={rowResetTokens.scale ?? 0}
                                hasError={hasHostError}
                                ariaLabel="Scale"
                                title={tx(
                                  'Scale (%) — drag or click to type',
                                  'Scale (%) — arraste ou clique para digitar',
                                )}
                                min={0}
                                max={10000}
                                stepPerPx={0.5}
                                formatRawEdit={(v) => formatScaleDisplay(v)}
                                parseEdit={parseScaleInput}
                                onChangeValue={(nextVal) =>
                                  setCurvesTransformParam({
                                    clipNodeId: clipNodeId ?? undefined,
                                    controlId: 'scale',
                                    value: nextVal,
                                  })
                                }
                                onBeginInteraction={beginEffectsInteraction}
                                onEndInteraction={endEffectsInteraction}
                              />
                            ) : row.spec.id === 'rotation' ? (
                              <ScrubbablePillInput
                                numericValue={Number(row.value)}
                                displayValue={formatRotationDisplay(row.value)}
                                scopeKey={pillScopeKey}
                                resetToken={rowResetTokens.rotation ?? 0}
                                hasError={hasHostError}
                                ariaLabel="Rotation"
                                title={tx(
                                  'Rotation (°) — drag or click to type',
                                  'Rotation (°) — arraste ou clique para digitar',
                                )}
                                stepPerPx={0.5}
                                formatRawEdit={(v) =>
                                  Number(v.toFixed(1)).toString().replace('.', ',')
                                }
                                formatDisplay={formatRotationDisplay}
                                parseEdit={parseRotationInput}
                                onChangeValue={(nextVal) =>
                                  setCurvesTransformParam({
                                    clipNodeId: clipNodeId ?? undefined,
                                    controlId: 'rotation',
                                    value: nextVal,
                                  })
                                }
                                onBeginInteraction={beginEffectsInteraction}
                                onEndInteraction={endEffectsInteraction}
                              />
                            ) : (
                              <ScrubbablePillInput
                                numericValue={Number(row.value)}
                                displayValue={formatOpacityDisplay(row.value)}
                                scopeKey={pillScopeKey}
                                resetToken={rowResetTokens.opacity ?? 0}
                                hasError={hasHostError}
                                ariaLabel="Opacity"
                                title={tx(
                                  'Opacity (%) — drag or click to type',
                                  'Opacity (%) — arraste ou clique para digitar',
                                )}
                                min={0}
                                max={100}
                                stepPerPx={0.5}
                                formatRawEdit={(v) => formatOpacityDisplay(v).replace('%', '')}
                                formatDisplay={formatOpacityDisplay}
                                parseEdit={parseOpacityInput}
                                onChangeValue={(nextVal) =>
                                  setCurvesTransformParam({
                                    clipNodeId: clipNodeId ?? undefined,
                                    controlId: 'opacity',
                                    value: nextVal,
                                  })
                                }
                                onBeginInteraction={beginEffectsInteraction}
                                onEndInteraction={endEffectsInteraction}
                              />
                            )}
                          </div>

                          <div
                            className="curves-kf-nav-group"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              className="curves-kf-nav-btn curves-kf-prev-btn"
                              disabled={!hasVideoClip || !nav.prevAnchor}
                              title={
                                nav.prevAnchor
                                  ? tx(
                                      `Go to previous ${row.spec.label} keyframe (${nav.prevAnchor.relSeconds.toFixed(2)}s)`,
                                      `Ir para keyframe anterior de ${row.spec.label} (${nav.prevAnchor.relSeconds.toFixed(2)}s)`,
                                    )
                                  : tx(
                                      `No previous keyframe on ${row.spec.label}`,
                                      `Sem keyframe anterior em ${row.spec.label}`,
                                    )
                              }
                              aria-label={tx(
                                `Previous ${row.spec.label} keyframe`,
                                `Keyframe anterior de ${row.spec.label}`,
                              )}
                              onClick={() => {
                                if (!nav.prevAnchor) return;
                                jumpToAnchorKeyframe(row.spec.id, nav.prevAnchor);
                              }}
                            >
                              <svg width="6" height="8" viewBox="0 0 6 8" aria-hidden="true">
                                <polygon points="5,1 1,4 5,7" fill="currentColor" />
                              </svg>
                            </button>

                            <button
                              type="button"
                              className={`curves-kf-toggle-btn ${row.keyAtPlayhead ? 'active' : ''}`}
                              disabled={!hasVideoClip}
                              title={
                                row.keyAtPlayhead
                                  ? tx(
                                      `Remove ${row.spec.label} keyframe at playhead`,
                                      `Remover keyframe de ${row.spec.label} no playhead`,
                                    )
                                  : row.isTimeVarying
                                    ? tx(
                                        `Add ${row.spec.label} keyframe at playhead`,
                                        `Adicionar keyframe de ${row.spec.label} no playhead`,
                                      )
                                    : tx(
                                        `Enable animation and add ${row.spec.label} keyframe at playhead`,
                                        `Ativar animação e adicionar keyframe de ${row.spec.label} no playhead`,
                                      )
                              }
                              aria-label={tx(
                                `Toggle ${row.spec.label} keyframe at playhead`,
                                `Alternar keyframe de ${row.spec.label} no playhead`,
                              )}
                              onClick={() => {
                                selectControlRow(row.spec.id);
                                if (row.keyAtPlayhead && row.componentIndex !== null) {
                                  if (selectedAnchorTicks === row.keyAtPlayhead.ticks) {
                                    setSelectedAnchorTicks(null);
                                  }
                                  void removeCurvesTransformKeyframe({
                                    clipNodeId: clipNodeId ?? undefined,
                                    componentIndex: row.componentIndex,
                                    paramIndex: row.spec.paramIndex,
                                    ticks: row.keyAtPlayhead.ticks,
                                  });
                                  return;
                                }
                                void setCurvesTransformParam({
                                  clipNodeId: clipNodeId ?? undefined,
                                  controlId: row.spec.id,
                                  toggleKeyframeAtPlayhead: true,
                                });
                              }}
                            >
                              <span className="curves-kf-toggle-diamond" />
                            </button>

                            <button
                              type="button"
                              className="curves-kf-nav-btn curves-kf-next-btn"
                              disabled={!hasVideoClip || !nav.nextAnchor}
                              title={
                                nav.nextAnchor
                                  ? tx(
                                      `Go to next ${row.spec.label} keyframe (${nav.nextAnchor.relSeconds.toFixed(2)}s)`,
                                      `Ir para próximo keyframe de ${row.spec.label} (${nav.nextAnchor.relSeconds.toFixed(2)}s)`,
                                    )
                                  : tx(
                                      `No next keyframe on ${row.spec.label}`,
                                      `Sem próximo keyframe em ${row.spec.label}`,
                                    )
                              }
                              aria-label={tx(
                                `Next ${row.spec.label} keyframe`,
                                `Próximo keyframe de ${row.spec.label}`,
                              )}
                              onClick={() => {
                                if (!nav.nextAnchor) return;
                                jumpToAnchorKeyframe(row.spec.id, nav.nextAnchor);
                              }}
                            >
                              <svg width="6" height="8" viewBox="0 0 6 8" aria-hidden="true">
                                <polygon points="1,1 5,4 1,7" fill="currentColor" />
                              </svg>
                            </button>
                          </div>

                          <button
                            type="button"
                            className="curves-row-reset-btn"
                            title={
                              row.isTimeVarying || row.anchors.length > 0
                                ? tx(
                                    `Reset ${row.spec.label} to default at playhead (keeps keyframes)`,
                                    `Resetar ${row.spec.label} para padrão no playhead (mantém keyframes)`,
                                  )
                                : tx(
                                    `Reset ${row.spec.label} to default`,
                                    `Resetar ${row.spec.label} para padrão`,
                                  )
                            }
                            aria-label={tx(`Reset ${row.spec.label}`, `Resetar ${row.spec.label}`)}
                            onClick={(e) => {
                              e.stopPropagation();
                              selectControlRow(row.spec.id);
                              setSelectedAnchorTicks(null);
                              setMarqueeAnchorTicksByControl((prev) => {
                                if (!(row.spec.id in prev)) return prev;
                                const next = { ...prev };
                                delete next[row.spec.id];
                                return next;
                              });
                              setRowResetTokens((prev) => ({
                                ...prev,
                                [row.spec.id]: (prev[row.spec.id] ?? 0) + 1,
                              }));
                              const hasAnims = row.isTimeVarying || row.anchors.length > 0;
                              if (
                                !activeTransform &&
                                !hasAnims &&
                                valuesMatch(row.value, row.spec.defaultValue)
                              ) {
                                return;
                              }
                              if (
                                hasAnims &&
                                row.keyAtPlayhead &&
                                valuesMatch(row.keyAtPlayhead.value, row.spec.defaultValue)
                              ) {
                                return;
                              }
                              void setCurvesTransformParam({
                                clipNodeId: clipNodeId ?? undefined,
                                controlId: row.spec.id,
                                value: row.spec.defaultValue,
                              });
                            }}
                          >
                            <RotateCcw size={10} />
                          </button>
                        </div>
                      );
                    })}

                  {!motionCollapsed && (
                    <div className="curves-controls-footer-spacer" aria-hidden="true" />
                  )}
                </div>

                {/* Resizable Inspector | Timeline Column Divider */}
                <div
                  className="curves-inspector-splitter"
                  data-dragging={activeSplitter === 'inspector' ? 'true' : undefined}
                  title={tx(
                    'Drag to resize columns (double-click to reset)',
                    'Arraste para redimensionar as colunas (duplo clique para restaurar)',
                  )}
                  onPointerDown={startInspectorSplitterDrag}
                  onDoubleClick={() =>
                    setLayoutPrefs((prev) => ({
                      ...prev,
                      inspectorRatio: DEFAULT_CURVES_LAYOUT_PREFS.inspectorRatio,
                    }))
                  }
                  {...blockHtml5DragProps}
                />

                {/* Right Column: Synchronized Ruler + 4 Lanes + Unified Pan/Zoom Bar */}
                <div className="curves-timeline-col">
                  <div
                    ref={setTimelineViewport}
                    className="curves-lanes-viewport"
                  >
                    <div
                      ref={timelineCanvasRef}
                      className="curves-timeline-canvas"
                      style={
                        zoom > 1.001
                          ? {
                              width: `${zoom * 100}%`,
                              ...(viewWindow.start > 0.0001
                                ? { transform: `translateX(-${viewWindow.start * 100}%)` }
                                : {}),
                            }
                          : undefined
                      }
                      {...blockHtml5DragProps}
                    >
                      {/* Continuous blue vertical playhead across ruler, tracks & backdrop */}
                      <div
                        className="curves-playhead-line"
                        style={{ left: `${playheadRatio * 100}%` }}
                        aria-hidden="true"
                      >
                        <span className="curves-playhead-cap" />
                      </div>

                      {/* Top Ruler */}
                      <div
                        className="curves-ruler"
                        title={tx(
                          'Click or drag to scrub clip playhead',
                          'Clique ou arraste para mover o playhead no clipe',
                        )}
                        onPointerDown={(e) => startPlayheadScrub(e)}
                        {...blockHtml5DragProps}
                      >
                        {rulerTicks.map((tick, idx) => (
                          <div
                            key={`${tick.ratio}-${idx}`}
                            className={`curves-ruler-tick ${tick.isMajor ? 'major' : 'minor'} ${tick.ratio > 0.96 ? 'edge-right' : ''}`}
                            style={{ left: `${tick.ratio * 100}%` }}
                          >
                            <span className="curves-ruler-mark" />
                            {tick.isMajor && tick.label && (
                              <span className="curves-ruler-label">{tick.label}</span>
                            )}
                          </div>
                        ))}
                      </div>

                      {/* 4 Keyframe Lanes */}
                      {!motionCollapsed &&
                        controlRows.map((row) => {
                          const isRowActive = activeRow.spec.id === row.spec.id;
                          const isTargetRow =
                            row.anchors.length >= 2 && selectedControlSet.has(row.spec.id);
                          const marqueeTicks = marqueeAnchorTicksByControl[row.spec.id];
                          return (
                            <div
                              key={row.spec.id}
                              ref={(el) => {
                                trackLaneRefs.current[row.spec.id] = el;
                              }}
                              className={`curves-track-lane ${isRowActive ? 'active' : ''} ${isTargetRow ? 'is-target' : ''}`}
                              title={tx(
                                'Click to move playhead or drag a box to select multiple keyframes/properties',
                                'Clique para mover o playhead ou arraste em caixa para selecionar múltiplos keyframes/propriedades',
                              )}
                              onPointerDown={(e) =>
                                handleTimelineLaneOrBackdropPointerDown(e, row.spec.id)
                              }
                              {...blockHtml5DragProps}
                            >
                              <div className="curves-track-line" />

                              {row.segments.map((seg) => {
                                const isSelectedSeg =
                                  isRowActive && activeSegment?.index === seg.index;
                                const spanWidthPct = Math.max(
                                  0,
                                  (seg.clampedEndRatio - seg.clampedStartRatio) * 100,
                                );
                                return (
                                  <div
                                    key={`${seg.startTicks}:${seg.endTicks}:${seg.index}`}
                                    className={`curves-segment-bar ${isSelectedSeg ? 'active' : ''} ${seg.isBaked ? 'baked' : ''}`}
                                    style={{
                                      left: `${seg.clampedStartRatio * 100}%`,
                                      width: `${spanWidthPct}%`,
                                    }}
                                    title={`${row.spec.label} · keyframes ${seg.index + 1} → ${seg.index + 2} (${seg.startTimecode} → ${seg.endTimecode})`}
                                    onPointerDown={(e) =>
                                      handleSegmentBarPointerDown(e, row.spec.id, seg.index)
                                    }
                                    {...blockHtml5DragProps}
                                  />
                                );
                              })}

                              {row.anchors.map((anchor, idx) => {
                                const isDragging =
                                  kfDragPreview !== null &&
                                  kfDragPreview.controlId === row.spec.id &&
                                  kfDragPreview.oldTicks === anchor.ticks;
                                const ratio = isDragging
                                  ? kfDragPreview.offsetRatio
                                  : anchor.clampedRatio;
                                const isSelectedAnchor =
                                  (isRowActive && selectedAnchorTicks === anchor.ticks) ||
                                  Boolean(marqueeTicks?.includes(anchor.ticks));
                                const hasTouchingBaked = row.segments.some(
                                  (seg) =>
                                    seg.isBaked &&
                                    (seg.startTicks === anchor.ticks ||
                                      seg.endTicks === anchor.ticks),
                                );
                                return (
                                  <button
                                    key={anchor.ticks || `kf-${idx}`}
                                    type="button"
                                    aria-label={`${row.spec.label} keyframe ${idx + 1}`}
                                    className={`curves-kf-diamond ${isSelectedAnchor ? 'selected' : ''} ${hasTouchingBaked ? 'baked' : ''} ${anchor.outOfTrim ? 'out-of-trim' : ''} ${isDragging ? 'dragging' : ''}`}
                                    style={{ left: `${ratio * 100}%` }}
                                    title={tx(
                                      `${row.spec.label} KF #${idx + 1} (${anchor.relSeconds.toFixed(2)}s)${anchor.outOfTrim ? ' · out of trim' : ''} — click to select or drag`,
                                      `${row.spec.label} KF #${idx + 1} (${anchor.relSeconds.toFixed(2)}s)${anchor.outOfTrim ? ' · fora do corte' : ''} — clique para selecionar ou arraste`,
                                    )}
                                    onPointerDown={(e) => handleDiamondPointerDown(e, row, anchor)}
                                    {...blockHtml5DragProps}
                                  />
                                );
                              })}
                            </div>
                          );
                        })}

                      {!motionCollapsed && (
                        <div
                          className="curves-lanes-backdrop"
                          onPointerDown={(e) => handleTimelineLaneOrBackdropPointerDown(e)}
                          {...blockHtml5DragProps}
                        />
                      )}

                      {marqueeBox && (
                        <div
                          className="curves-marquee-box"
                          aria-hidden="true"
                          style={{
                            left: `${Math.min(marqueeBox.startX, marqueeBox.currentX)}px`,
                            top: `${Math.min(marqueeBox.startY, marqueeBox.currentY)}px`,
                            width: `${Math.abs(marqueeBox.currentX - marqueeBox.startX)}px`,
                            height: `${Math.abs(marqueeBox.currentY - marqueeBox.startY)}px`,
                          }}
                        />
                      )}
                    </div>
                  </div>

                  {!motionCollapsed && (
                    <div
                      className={`curves-panzoom-bar ${zoom > 1.01 ? 'is-zoomed' : ''}`}
                      title={tx(
                        `Timeline viewport (${zoom.toFixed(1)}x) — wheel or +/- zooms at playhead, drag handles to adjust, or double-click track for 1x`,
                        `Janela da timeline (${zoom.toFixed(1)}x) — roda do mouse ou +/- amplia na agulha, alças ajustam ou clique duplo na barra para 1x`,
                      )}
                      ref={wheelOnZoomBar}
                      {...blockHtml5DragProps}
                    >
                      <button
                        type="button"
                        className="curves-panzoom-btn"
                        disabled={!hasVideoClip || zoom <= 1.005}
                        title={tx(
                          'Zoom out timeline at playhead',
                          'Reduzir zoom da timeline na posição da agulha',
                        )}
                        aria-label={tx('Zoom out timeline', 'Reduzir zoom da timeline')}
                        onClick={(e) => {
                          e.stopPropagation();
                          zoomTimelineByStep(1 / 1.35);
                        }}
                        onDoubleClick={(e) => e.stopPropagation()}
                      >
                        <Minus size={10} />
                      </button>
                      <div
                        ref={panZoomTrackRef}
                        className="curves-panzoom-track"
                        onPointerDown={handlePanZoomTrackPointerDown}
                        onDoubleClick={() => setViewWindow({ start: 0, end: 1 })}
                        {...blockHtml5DragProps}
                      >
                        <div
                          className="curves-panzoom-thumb"
                          style={{
                            left: `${viewWindow.start * 100}%`,
                            width: `${(viewWindow.end - viewWindow.start) * 100}%`,
                          }}
                          title={tx(
                            'Drag to pan visible timeline window',
                            'Arraste para deslocar a janela visível da timeline',
                          )}
                          aria-label={tx(
                            'Move visible timeline window',
                            'Mover janela visível da timeline',
                          )}
                          onPointerDown={(e) => startPanZoomDrag(e, 'pan')}
                          {...blockHtml5DragProps}
                        />
                        <button
                          type="button"
                          className="curves-panzoom-handle curves-panzoom-handle-left"
                          style={{ left: `${viewWindow.start * 100}%` }}
                          title={tx(
                            'Drag to zoom timeline at playhead / adjust start',
                            'Arraste para ampliar na agulha / ajustar início',
                          )}
                          aria-label={tx(
                            'Left timeline zoom handle',
                            'Alça esquerda de zoom da timeline',
                          )}
                          onPointerDown={(e) => startPanZoomDrag(e, 'start')}
                          {...blockHtml5DragProps}
                        />
                        <button
                          type="button"
                          className="curves-panzoom-handle curves-panzoom-handle-right"
                          style={{ left: `${viewWindow.end * 100}%` }}
                          title={tx(
                            'Drag to zoom timeline at playhead / adjust end',
                            'Arraste para ampliar na agulha / ajustar fim',
                          )}
                          aria-label={tx(
                            'Right timeline zoom handle',
                            'Alça direita de zoom da timeline',
                          )}
                          onPointerDown={(e) => startPanZoomDrag(e, 'end')}
                          {...blockHtml5DragProps}
                        />
                      </div>
                      <button
                        type="button"
                        className="curves-panzoom-btn"
                        disabled={!hasVideoClip || zoom >= 7.99}
                        title={tx(
                          'Zoom in timeline at playhead',
                          'Ampliar timeline na posição da agulha',
                        )}
                        aria-label={tx('Zoom in timeline', 'Ampliar zoom da timeline')}
                        onClick={(e) => {
                          e.stopPropagation();
                          zoomTimelineByStep(1.35);
                        }}
                        onDoubleClick={(e) => e.stopPropagation()}
                      >
                        <Plus size={10} />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </section>
  );

  const editorPane = (
            <section
              key="editor"
              ref={editorPaneRef}
              className="curves-pane curves-pane-editor"
              data-drag-source={draggingPaneId === 'editor' ? 'true' : undefined}
              data-drop-target={dragOverPaneId === 'editor' ? 'true' : undefined}
            >
              <div className="curves-pane-header">
                <div
                  className="curves-pane-drag-handle"
                  title={tx('Drag to swap pane order', 'Arraste para trocar a ordem dos painéis')}
                  onPointerDown={(e) => startPaneReorderDrag(e, 'editor')}
                  {...blockHtml5DragProps}
                >
                  <GripVertical size={11} className="curves-pane-grip-icon" />
                  <span className="curves-pane-header-title">Curves</span>
                </div>
                <div className="curves-pane-header-actions">
                  {selectedTargetEntries.length > 0 && (
                    <span className="curves-pane-target-badge">
                      {selectedTargetEntries.length > 1
                        ? tx(
                            `${selectedTargetEntries.length} targets`,
                            `${selectedTargetEntries.length} alvos`,
                          )
                        : displayTargetRow.spec.label}
                    </span>
                  )}
                  <button
                    type="button"
                    className="icon-btn curves-pane-action-btn"
                    title={tx(
                      'Swap pane positions (Effect Controls ⇄ Curves)',
                      'Inverter posição dos painéis (Effect Controls ⇄ Curvas)',
                    )}
                    aria-label={tx('Swap pane positions', 'Inverter posição dos painéis')}
                    onClick={handleSwapPanes}
                  >
                    <ArrowLeftRight size={11} />
                  </button>
                </div>
              </div>

              {/* 4. Middle Contextual Segment Bar */}
            <div className="curves-segment-bar-header">
              <div className="curves-segment-meta">
                <span className="curves-segment-label" title={segmentBarLabel}>{segmentBarLabel}</span>
                {selectedTargetEntries.some((e) => e.row.segments.some((s) => s.isBaked)) && (
                  <span className="curves-segment-baked-badge">{tx('Curve', 'Curva')}</span>
                )}
              </div>
              <div className="curves-segment-actions">
                <button
                  type="button"
                  className="icon-btn curves-seg-icon-btn curves-erase-btn"
                  disabled={!canEraseAppliedCurve}
                  title={
                    canEraseAppliedCurve
                      ? tx(
                          `Erase applied curve on ${eraseTargetRows.map((r) => r.spec.label).join(' + ')} (keeps original 2 keyframes)`,
                          `Apagar curva aplicada em ${eraseTargetRows.map((r) => r.spec.label).join(' + ')} (mantém os 2 keyframes originais)`,
                        )
                      : tx(
                          'No applied curve to erase (keeping original 2 keyframes)',
                          'Nenhuma curva aplicada para apagar (mantendo os 2 keyframes originais)',
                        )
                  }
                  aria-label={tx(
                    'Erase applied curve and keep original keyframes',
                    'Apagar curva aplicada e manter keyframes originais',
                  )}
                  onClick={() => void handleEraseAppliedCurve()}
                >
                  <Trash2 size={12} />
                </button>
                <button
                  type="button"
                  className="icon-btn curves-seg-icon-btn"
                  title={tx('Undo (Ctrl/Cmd+Z)', 'Desfazer (Ctrl/Cmd+Z)')}
                  aria-label={tx('Undo', 'Desfazer')}
                  onClick={() => void undo({ scope: 'curves' })}
                >
                  <Undo2 size={12} />
                </button>
                <button
                  type="button"
                  className="icon-btn curves-seg-icon-btn"
                  title={tx('Redo (Ctrl/Cmd+Shift+Z)', 'Refazer (Ctrl/Cmd+Shift+Z)')}
                  aria-label={tx('Redo', 'Refazer')}
                  onClick={() => void redo({ scope: 'curves' })}
                >
                  <Redo2 size={12} />
                </button>
                <button
                  type="button"
                  className="icon-btn curves-seg-icon-btn"
                  title={tx('Reset editor curve to default Ease', 'Restaurar curva do editor para Ease padrão')}
                  aria-label={tx('Reset editor curve', 'Resetar curva do editor')}
                  onClick={() => setCurve(DEFAULT_EASE_CURVE)}
                >
                  <RotateCcw size={12} />
                </button>
              </div>
            </div>

            {animatedControlIds.length >= 1 && (
              <div
                className="curves-target-pills"
                role="group"
                aria-label={tx(
                  'Properties to apply or erase curve',
                  'Propriedades para aplicar ou apagar curva',
                )}
              >
                <span className="curves-target-pills-label">{tx('Apply to:', 'Aplicar em:')}</span>
                {animatedControlIds.map((id) => {
                  const ctrlRow = controlRows.find((r) => r.spec.id === id);
                  if (!ctrlRow) return null;
                  const active = selectedControlSet.has(id);
                  return (
                    <button
                      key={id}
                      type="button"
                      className={`curves-target-pill ${active ? 'active' : ''}`}
                      aria-pressed={active}
                      title={
                        active
                          ? tx(
                              `Remove ${ctrlRow.spec.label} from multi-target selection`,
                              `Remover ${ctrlRow.spec.label} da seleção simultânea`,
                            )
                          : tx(
                              `Include ${ctrlRow.spec.label} to apply/erase together`,
                              `Incluir ${ctrlRow.spec.label} para aplicar/apagar simultaneamente`,
                            )
                      }
                      onClick={() => handleToggleTargetControl(id)}
                    >
                      {ctrlRow.spec.label}
                    </button>
                  );
                })}
                {animatedControlIds.length >= 2 && (
                <button
                  type="button"
                  className={`curves-target-pill curves-target-pill-all ${allAnimatedSelected ? 'active' : ''}`}
                  aria-pressed={allAnimatedSelected}
                  title={
                    allAnimatedSelected
                      ? tx('Back to active control only', 'Voltar para apenas o controle ativo')
                      : tx(
                          'Select all animated properties together',
                          'Selecionar todas as propriedades animadas simultaneamente',
                        )
                  }
                  onClick={handleToggleAllTargetControls}
                >
                  {tx('All', 'Todas')}
                </button>
                )}
              </div>
            )}

            {/* 5. Dark Bezier Curve Canvas */}
            <div ref={stageRef} className="curves-canvas-card" {...blockHtml5DragProps}>
              <button
                type="button"
                className={`curves-coords-toggle-btn ${coordsOpen ? 'active' : ''}`}
                title={tx(
                  'Numeric coordinates & sample resolution',
                  'Coordenadas numéricas e resolução de samples',
                )}
                aria-label={tx(
                  'Open numeric coordinates and samples',
                  'Abrir coordenadas numéricas e samples',
                )}
                onClick={() => setCoordsOpen((v) => !v)}
              >
                <SlidersHorizontal size={11} />
              </button>

              {coordsOpen && (
                <div className="curves-coords-popover">
                  <div className="curves-coords-grid">
                    {(
                      [
                        ['x1', 0, 0, 1],
                        ['y1', 1, -1.5, 2.2],
                        ['x2', 2, 0, 1],
                        ['y2', 3, -1.5, 2.2],
                      ] as const
                    ).map(([label, idx, min, max]) => (
                      <BufferedCoordInput
                        key={label}
                        label={label}
                        value={curve[idx]}
                        min={min}
                        max={max}
                        onCommit={(val) => setCoordValue(idx, val)}
                      />
                    ))}
                  </div>
                  <div className="curves-samples-section">
                    <div className="curves-samples-header">
                      <span className="prop-label">
                        {samples === 0
                          ? tx('Samples: Frame by frame (Auto)', 'Amostras: Frame a frame (Auto)')
                          : tx(`Samples: ${samples}`, `Amostras: ${samples}`)}
                      </span>
                      <button
                        type="button"
                        className={`curves-samples-auto-btn ${samples === 0 ? 'active' : ''}`}
                        aria-pressed={samples === 0}
                        title={tx(
                          'Toggle between automatic frame-by-frame and manual sampling',
                          'Alternar entre frame a frame automático e amostragem manual',
                        )}
                        onClick={() => setSamples((prev) => (prev === 0 ? 24 : 0))}
                      >
                        Auto
                      </button>
                    </div>
                    <div className={`curves-samples-row ${samples === 0 ? 'is-auto' : ''}`}>
                      <input
                        type="range"
                        min={8}
                        max={120}
                        step={1}
                        aria-label={tx('Manual samples', 'Amostras manuais')}
                        value={samples > 0 ? samples : 24}
                        onChange={(e) => setSamples(Number(e.target.value))}
                        {...blockHtml5DragProps}
                      />
                      <span className="curves-badge">{samples === 0 ? 'Auto' : samples}</span>
                    </div>
                  </div>
                </div>
              )}

              <svg
                ref={svgRef}
                width={canvasWidth}
                height={canvasHeight}
                viewBox={`0 0 ${canvasWidth} ${canvasHeight}`}
                className="curves-svg"
                {...blockHtml5DragProps}
              >
                {/* 0..1 reference box */}
                <rect
                  x={unitLeft}
                  y={unitTop}
                  width={Math.max(1, unitRight - unitLeft)}
                  height={Math.max(1, unitBottom - unitTop)}
                  fill="rgba(255,255,255,0.015)"
                  stroke="rgba(255,255,255,0.12)"
                  strokeWidth={1}
                />

                {/* Subtle inner grid */}
                {[0.25, 0.5, 0.75].map((tick) => (
                  <g key={tick}>
                    <line
                      x1={scales.xScale(tick)}
                      y1={unitTop}
                      x2={scales.xScale(tick)}
                      y2={unitBottom}
                      stroke="rgba(255,255,255,0.045)"
                    />
                    <line
                      x1={unitLeft}
                      y1={scales.yScale(tick)}
                      x2={unitRight}
                      y2={scales.yScale(tick)}
                      stroke="rgba(255,255,255,0.045)"
                    />
                  </g>
                ))}

                {/* Linear reference diagonal */}
                <line
                  x1={p0.x}
                  y1={p0.y}
                  x2={p1.x}
                  y2={p1.y}
                  stroke="rgba(255,255,255,0.1)"
                  strokeDasharray="3 3"
                />

                {/* Emerald / teal tangent arms */}
                <line
                  x1={p0.x}
                  y1={p0.y}
                  x2={c1.x}
                  y2={c1.y}
                  stroke="rgba(45, 212, 191, 0.8)"
                  strokeWidth={1.5}
                />
                <line
                  x1={p1.x}
                  y1={p1.y}
                  x2={c2.x}
                  y2={c2.y}
                  stroke="rgba(45, 212, 191, 0.8)"
                  strokeWidth={1.5}
                />

                {/* Smooth Bezier curve */}
                <path
                  d={curvePathD}
                  fill="none"
                  stroke="#3d8bff"
                  strokeWidth={2.4}
                  strokeLinecap="round"
                />

                {/* Anchor endpoints */}
                <circle cx={p0.x} cy={p0.y} r={3.2} fill="#cfd2dc" />
                <circle cx={p1.x} cy={p1.y} r={3.2} fill="#cfd2dc" />

                {/* Both draggable handles in emerald / teal */}
                <circle
                  className="curve-handle-1 curve-handle"
                  cx={c1.x}
                  cy={c1.y}
                  r={5.8}
                  fill="#34d399"
                  stroke="#0e1116"
                  strokeWidth={1.6}
                />
                <circle
                  className="curve-handle-2 curve-handle"
                  cx={c2.x}
                  cy={c2.y}
                  r={5.8}
                  fill="#2dd4bf"
                  stroke="#0e1116"
                  strokeWidth={1.6}
                />
              </svg>
            </div>

            {/* 6. Presets 6-column Grid + Inline Save */}
            <div className="curves-presets-section" data-view={presetsView}>
              <button
                type="button"
                className="curves-presets-bar"
                data-dragging={activeSplitter === 'presets' ? 'true' : undefined}
                title={tx(
                  'Drag down for a larger graph (presets become small, then hide), up to bring them back. A click goes to the next size.',
                  'Arraste para baixo para aumentar o gráfico (os presets ficam pequenos e depois somem) e para cima para trazê-los de volta. Um clique passa para o próximo tamanho.',
                )}
                aria-label={tx('Size of the curve graph', 'Tamanho do gráfico da curva')}
                onPointerDown={startPresetsBarDrag}
                onClick={handlePresetsBarClick}
                {...blockHtml5DragProps}
              />
              {presetsView !== 'hidden' && (
              <div className="curves-presets-grid">
                {CURVE_BUILTIN_PRESETS.map((preset) => (
                  <PresetCurveCard
                    key={preset.id}
                    label={preset.label}
                    curve={preset.curve}
                    active={curvesMatch(curve, preset.curve)}
                    onSelect={() => setCurve([...preset.curve] as CurveTuple)}
                  />
                ))}

                {curvePresets.map((preset) => (
                  <PresetCurveCard
                    key={preset.id}
                    label={preset.name}
                    curve={preset.curve}
                    active={curvesMatch(curve, preset.curve)}
                    onSelect={() => setCurve([...preset.curve] as CurveTuple)}
                    onDelete={() => deleteCustomCurvePreset(preset.id)}
                  />
                ))}

                <button
                  type="button"
                  className={`curves-preset-card curves-preset-add-card ${addingPreset ? 'active' : ''}`}
                  title={tx('Save current curve as custom preset', 'Salvar curva atual como preset customizado')}
                  aria-label={tx('Save new curve preset', 'Salvar novo preset de curva')}
                  onClick={() => setAddingPreset((v) => !v)}
                >
                  <Plus size={presetsView === 'icons' ? 12 : 15} />
                </button>
              </div>
              )}

              {addingPreset && presetsView !== 'hidden' && (
                <form className="curves-preset-inline-form" onSubmit={handleSavePresetSubmit}>
                  <input
                    ref={presetInputRef}
                    type="text"
                    className="prop-input curves-preset-inline-input"
                    value={newPresetName}
                    placeholder={tx('Name...', 'Nome...')}
                    onChange={(e) => setNewPresetName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setAddingPreset(false);
                        setNewPresetName('');
                      }
                    }}
                    {...blockHtml5DragProps}
                  />
                  <button
                    type="submit"
                    className="btn-primary curves-preset-save-btn"
                    disabled={!newPresetName.trim()}
                  >
                    {tx('Save', 'Salvar')}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary curves-preset-cancel-btn"
                    onClick={() => {
                      setAddingPreset(false);
                      setNewPresetName('');
                    }}
                  >
                    {tx('Cancel', 'Cancelar')}
                  </button>
                </form>
              )}
            </div>

          {/* 7. Action Footer anchored directly inside Curves / Smoothify pane */}
          <div className="curves-footer">
            <div className="curves-footer-actions">
              <button
                type="button"
                className={`btn-secondary curves-preview-btn ${previewingCurveSegment ? 'active' : ''}`}
                disabled={!canPreviewPremiere}
                title={
                  previewingCurveSegment
                    ? tx('Stop preview and restore playhead', 'Parar pré-visualização e restaurar playhead')
                    : canPreviewPremiere
                      ? tx(
                          'Continuously scrub this segment on the Premiere timeline',
                          'Fazer scrub contínuo deste segmento na timeline do Premiere',
                        )
                      : tx(
                          'Add 2+ separate keyframes to preview on the timeline',
                          'Adicione 2+ keyframes separados para pré-visualizar na timeline',
                        )
                }
                onClick={() => void handleTogglePreviewPremiere()}
              >
                {previewingCurveSegment ? tx('Stop', 'Parar') : tx('Preview', 'Pré-visualizar')}
              </button>

              <button
                type="button"
                className="curves-apply-btn curves-footer-apply-btn"
                disabled={!canApplyCurve}
                title={
                  canApplyCurve
                    ? selectedTargetEntries.length > 1
                      ? tx(
                          `Apply curve simultaneously to ${selectedTargetEntries.map((e) => e.row.spec.label).join(' + ')}`,
                          `Aplicar curva simultaneamente em ${selectedTargetEntries.map((e) => e.row.spec.label).join(' + ')}`,
                        )
                      : displayTargetSegment
                        ? tx(
                            `Apply curve to ${displayTargetRow.spec.label} (keyframes ${displayTargetSegment.index + 1} → ${displayTargetSegment.index + 2})`,
                            `Aplicar curva em ${displayTargetRow.spec.label} (keyframes ${displayTargetSegment.index + 1} → ${displayTargetSegment.index + 2})`,
                          )
                        : tx(
                            `Apply curve to ${displayTargetRow.spec.label}`,
                            `Aplicar curva em ${displayTargetRow.spec.label}`,
                          )
                    : tx(
                        `Add at least 2 keyframes on ${activeRow.spec.label} to apply curve`,
                        `Adicione pelo menos 2 keyframes em ${activeRow.spec.label} para aplicar a curva`,
                      )
                }
                onClick={() => void handleApplyCurve()}
              >
                <span>
                  {applying
                    ? tx('Applying...', 'Aplicando...')
                    : selectedTargetEntries.length > 1
                      ? tx(
                          `Apply curve (${selectedTargetEntries.length})`,
                          `Aplicar curva (${selectedTargetEntries.length})`,
                        )
                      : tx('Apply curve', 'Aplicar curva')}
                </span>
              </button>
            </div>
          </div>
        </section>
  );

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      className={rootClassName}
      onKeyDown={(e) => handleCurvesRootKeyDown(e)}
      // In the capture phase: the timeline stops the event, and without focus here the Delete key does nothing.
      onPointerDownCapture={(e) => {
        if (!isKeyboardEditableTarget(e.target)) {
          rootRef.current?.focus({ preventScroll: true });
        }
      }}
      {...blockHtml5DragProps}
    >
      {/* 1. Header Strip */}
      <div className="curves-header">
        <div className="curves-header-left">
          <span className="curves-clip-title" title={headerTitleText}>
            {headerTitleText}
          </span>
          {curveStatusReadout && (
            <span className="curves-readout" data-testid="curve-readout">
              {curveStatusReadout}
            </span>
          )}
        </div>
        <div className="curves-header-right">
          <span
            className="curves-timecode"
            title={tx('Current sequence timecode', 'Timecode atual na sequência')}
          >
            {headerTimecode}
          </span>
          <button
            type="button"
            className="icon-btn curves-refresh-btn"
            title={tx('Refresh selected clip data', 'Atualizar dados do clipe selecionado')}
            aria-label={tx('Refresh selected clip data', 'Atualizar dados do clipe selecionado')}
            onClick={handleRefresh}
          >
            <RefreshCw size={11} />
          </button>
        </div>
      </div>

      {!clipNodeId ? (
        <div className="empty-state curves-empty-state">
          <Sparkles size={26} color="#6e6e78" />
          <div className="curves-empty-title">
            {tx('No clip selected on Timeline', 'Nenhum clipe selecionado na Timeline')}
          </div>
          <div className="curves-empty-sub">
            {tx(
              'Select a video clip in the active sequence to adjust Position, Scale, Rotation, Opacity, and apply easing curves.',
              'Selecione um clipe de vídeo na sequência ativa para ajustar Position, Scale, Rotation, Opacity e aplicar curvas de animação.',
            )}
          </div>
          <button type="button" className="btn-secondary" onClick={handleRefresh}>
            <RefreshCw size={11} />
            <span>{tx('Refresh', 'Atualizar')}</span>
          </button>
        </div>
      ) : isAudioClip ? (
        <div className="empty-state curves-empty-state">
          <Sparkles size={26} color="#6e6e78" />
          <div className="curves-empty-title">
            {tx('Audio clip selected', 'Clipe de áudio selecionado')}
          </div>
          <div className="curves-empty-sub">
            {tx(
              <>
                The motion curve editor operates on the <strong>Transform</strong> effect on video
                clips. Select a video clip on the timeline.
              </> as unknown as string,
              <>
                O editor de curvas de movimento atua sobre o efeito <strong>Transform</strong> em
                clipes de vídeo. Selecione um clipe de vídeo na timeline.
              </> as unknown as string,
            )}
          </div>
          <button type="button" className="btn-secondary" onClick={handleRefresh}>
            <RefreshCw size={11} />
            <span>{tx('Refresh', 'Atualizar')}</span>
          </button>
        </div>
      ) : (
        <div className="curves-scroll-body" ref={scrollBodyRef} style={scrollBodyStyle}>
          {layoutPrefs.paneOrder[0] === 'inspector' ? inspectorPane : editorPane}
          <div
            key="divider"
            className="curves-pane-divider"
            data-dragging={activeSplitter === 'main' ? 'true' : undefined}
            title={tx(
              'Drag to resize panes (double-click to reset)',
              'Arraste para redimensionar os painéis (duplo clique para restaurar)',
            )}
            onPointerDown={startMainSplitterDrag}
            onDoubleClick={() =>
              setLayoutPrefs((prev) => ({
                ...prev,
                splitRatio:
                  prev.paneOrder[0] === 'inspector'
                    ? DEFAULT_CURVES_LAYOUT_PREFS.splitRatio
                    : clampSplitRatio(1 - DEFAULT_CURVES_LAYOUT_PREFS.splitRatio),
              }))
            }
            {...blockHtml5DragProps}
          />
          {layoutPrefs.paneOrder[0] === 'inspector' ? editorPane : inspectorPane}
        </div>
      )}
    </div>
  );
};
