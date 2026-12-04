import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Folder,
  FolderOpen,
  GripVertical,
  Layers,
  List,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Star,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import {
  buildCatalogFolderTree,
  flattenCatalogEffects,
  type CatalogEffectEntry,
  type CatalogFolderNode,
} from '../../shared/effectsUtils';
import type {
  ClipEffectComponentInfo,
  ClipEffectKeyframeSpec,
  ClipEffectParamInfo,
  ClipEffectParamKind,
  EffectPresetComponentSnapshot,
  EffectStackPreset,
  InstalledEffectCategory,
  TransitionPlacement,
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

export type EffectsSubView = 'presets' | 'catalog' | 'controls';
type KindFilter = 'all' | InstalledEffectCategory | 'favorites';

export interface EffectsPanelProps {
  initialSubView?: EffectsSubView;
  isVisibleInWorkspace?: boolean;
  onOpenCurves?: () => void;
}

interface EffectDragPayload {
  payloadKind: 'catalog' | 'preset';
  label: string;
  hasVideo: boolean;
  hasAudio: boolean;
  effects?: Array<{ effectName: string; effectKind: InstalledEffectCategory }>;
  components?: EffectPresetComponentSnapshot[];
}

function buildCatalogDragPayload(entries: CatalogEffectEntry[]): EffectDragPayload {
  const hasAudio = entries.some((e) => e.kind === 'audioEffect' || e.kind === 'audioTransition');
  const hasVideo = entries.some((e) => e.kind === 'videoEffect' || e.kind === 'videoTransition') || !hasAudio;
  return {
    payloadKind: 'catalog',
    label: entries.length === 1 ? entries[0].name : `${entries.length} efeitos`,
    hasVideo,
    hasAudio,
    effects: entries.map((e) => ({ effectName: e.name, effectKind: e.kind })),
  };
}

function buildPresetDragPayload(presets: EffectStackPreset[]): EffectDragPayload {
  const components = presets.flatMap((p) => p.components);
  const hasAudio = components.some((c) => c.mediaType === 'audio');
  const hasVideo = components.some((c) => c.mediaType !== 'audio') || !hasAudio;
  return {
    payloadKind: 'preset',
    label: presets.length === 1 ? presets[0].name : `${presets.length} presets`,
    hasVideo,
    hasAudio,
    components,
  };
}

const TRANSITION_EDGE_OPTIONS: ReadonlyArray<{
  id: TransitionPlacement;
  label: string;
  title: string;
}> = [
  { id: 'auto', label: 'Auto', title: 'Detecta pelo nome do preset (In/Out) ou aplica no início' },
  { id: 'start', label: 'Início', title: 'Aplica transições na entrada (início) do clipe' },
  { id: 'end', label: 'Fim', title: 'Aplica transições na saída (fim) do clipe' },
  { id: 'both', label: 'In + Fim', title: 'Aplica transições na entrada e na saída do clipe' },
];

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

const blockHtml5DragProps = {
  draggable: false as const,
  onDragStart: (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  },
};

export const EffectsPanel: React.FC<EffectsPanelProps> = ({
  initialSubView = 'presets',
  isVisibleInWorkspace,
  onOpenCurves,
}) => {
  const activeTab = useAlbertStore((s) => s.activeTab);
  const effectsCatalog = useAlbertStore((s) => s.effectsCatalog);
  const clipEffectsState = useAlbertStore((s) => s.clipEffectsState);
  const albertEffectPresets = useAlbertStore((s) => s.albertEffectPresets);
  const premiereEffectPresets = useAlbertStore((s) => s.premiereEffectPresets);
  const favoriteEffects = useAlbertStore((s) => s.favoriteEffects);
  const selectedCatalogKeys = useAlbertStore((s) => s.selectedCatalogKeys);
  const selectedPresetIds = useAlbertStore((s) => s.selectedPresetIds);
  const expandedEffectFolders = useAlbertStore((s) => s.expandedEffectFolders);
  const effectsStatusNote = useAlbertStore((s) => s.effectsStatusNote);
  const effectsError = useAlbertStore((s) => s.effectsError);
  const applyingEffects = useAlbertStore((s) => s.applyingEffects);

  const refreshEffectsCatalog = useAlbertStore((s) => s.refreshEffectsCatalog);
  const clearEffectsError = useAlbertStore((s) => s.clearEffectsError);
  const refreshClipEffects = useAlbertStore((s) => s.refreshClipEffects);
  const refreshEffectPresets = useAlbertStore((s) => s.refreshEffectPresets);
  const applyInstalledEffect = useAlbertStore((s) => s.applyInstalledEffect);
  const applySelectedCatalogEffects = useAlbertStore((s) => s.applySelectedCatalogEffects);
  const toggleSelectedCatalogEffect = useAlbertStore((s) => s.toggleSelectedCatalogEffect);
  const clearSelectedCatalogEffects = useAlbertStore((s) => s.clearSelectedCatalogEffects);
  const toggleSelectedPreset = useAlbertStore((s) => s.toggleSelectedPreset);
  const clearSelectedPresets = useAlbertStore((s) => s.clearSelectedPresets);
  const applySelectedEffectPresets = useAlbertStore((s) => s.applySelectedEffectPresets);
  const saveCombinedPresetsAsStack = useAlbertStore((s) => s.saveCombinedPresetsAsStack);
  const removeClipEffect = useAlbertStore((s) => s.removeClipEffect);
  const reorderClipEffects = useAlbertStore((s) => s.reorderClipEffects);
  const setEffectFolderExpanded = useAlbertStore((s) => s.setEffectFolderExpanded);
  const setEffectFoldersExpandedBatch = useAlbertStore((s) => s.setEffectFoldersExpandedBatch);
  const setClipEffectParam = useAlbertStore((s) => s.setClipEffectParam);
  const scrubClipPlayhead = useAlbertStore((s) => s.scrubClipPlayhead);
  const moveClipEffectKeyframe = useAlbertStore((s) => s.moveClipEffectKeyframe);
  const beginEffectsInteraction = useAlbertStore((s) => s.beginEffectsInteraction);
  const endEffectsInteraction = useAlbertStore((s) => s.endEffectsInteraction);
  const saveMultiEffectPreset = useAlbertStore((s) => s.saveMultiEffectPreset);
  const saveCatalogEffectsPreset = useAlbertStore((s) => s.saveCatalogEffectsPreset);
  const applyEffectStackPreset = useAlbertStore((s) => s.applyEffectStackPreset);
  const deleteEffectPreset = useAlbertStore((s) => s.deleteEffectPreset);
  const toggleFavoriteEffect = useAlbertStore((s) => s.toggleFavoriteEffect);
  const importPrfpsetFile = useAlbertStore((s) => s.importPrfpsetFile);
  const bricksEnabled = useAlbertStore((s) => s.config.bricksEnabled);
  const transitionEdge = useAlbertStore((s) => s.transitionEdge);
  const setTransitionEdge = useAlbertStore((s) => s.setTransitionEdge);
  const prepareEffectBricksDrag = useAlbertStore((s) => s.prepareEffectBricksDrag);
  const finishEffectBricksDrop = useAlbertStore((s) => s.finishEffectBricksDrop);
  const setActiveTab = useAlbertStore((s) => s.setActiveTab);
  const registerClipEffectsSync = useAlbertStore((s) => s.registerClipEffectsSync);

  const [subView, setSubView] = useState<EffectsSubView>(initialSubView);
  const [catalogViewMode, setCatalogViewMode] = useState<'tree' | 'flat'>('tree');
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [vendorFilter, setVendorFilter] = useState<string>('all');
  const [catalogQuery, setCatalogQuery] = useState<string>('');
  const [visibleLimit, setVisibleLimit] = useState<number>(120);
  const [catalogPresetName, setCatalogPresetName] = useState<string>('');

  const [presetSourceFilter, setPresetSourceFilter] = useState<'all' | 'albert' | 'prfpset'>('all');
  const [presetFolderFilter, setPresetFolderFilter] = useState<string>('all');
  const [presetQuery, setPresetQuery] = useState<string>('');
  const [presetLimit, setPresetLimit] = useState<number>(120);
  const [presetViewMode, setPresetViewMode] = useState<'flat' | 'tree'>('flat');
  const [expandedPresetFolders, setExpandedPresetFolders] = useState<Record<string, boolean>>({});
  const [presetStackName, setPresetStackName] = useState<string>('');

  const [expandedCompIndices, setExpandedCompIndices] = useState<Record<number, boolean>>({});
  const [selectedForStack, setSelectedForStack] = useState<Record<number, boolean>>({});
  const [stackPresetName, setStackPresetName] = useState<string>('');
  const [draggedCompIndex, setDraggedCompIndex] = useState<number | null>(null);
  const [dragOverCompIndex, setDragOverCompIndex] = useState<number | null>(null);

  const allCatalog = useMemo(() => flattenCatalogEffects(effectsCatalog), [effectsCatalog]);

  const catalogByKey = useMemo(() => {
    const map = new Map<string, CatalogEffectEntry>();
    for (const entry of allCatalog) map.set(entry.key, entry);
    return map;
  }, [allCatalog]);

  const selectedCatalogKeySet = useMemo(() => new Set(selectedCatalogKeys), [selectedCatalogKeys]);

  const selectedCatalogEntries = useMemo(() => {
    const out: CatalogEffectEntry[] = [];
    for (const key of selectedCatalogKeys) {
      const entry = catalogByKey.get(key);
      if (entry) out.push(entry);
    }
    return out;
  }, [selectedCatalogKeys, catalogByKey]);

  const vendorOptions = useMemo(() => {
    const set = new Set<string>();
    for (const item of allCatalog) set.add(item.vendor);
    return ['all', ...Array.from(set).sort((a, b) => a.localeCompare(b))];
  }, [allCatalog]);

  const filteredCatalog = useMemo(() => {
    const q = catalogQuery.trim().toLowerCase();
    return allCatalog.filter((entry) => {
      if (kindFilter === 'favorites') {
        if (!favoriteEffects.has(entry.key)) return false;
      } else if (kindFilter !== 'all' && entry.kind !== kindFilter) {
        return false;
      }
      if (vendorFilter !== 'all' && entry.vendor !== vendorFilter) return false;
      if (
        q &&
        !entry.name.toLowerCase().includes(q) &&
        !entry.vendor.toLowerCase().includes(q) &&
        !entry.folderLabel.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [allCatalog, kindFilter, vendorFilter, catalogQuery, favoriteEffects]);

  const catalogTree = useMemo(() => buildCatalogFolderTree(filteredCatalog), [filteredCatalog]);

  const forceExpandFolders =
    catalogQuery.trim().length > 0 ||
    kindFilter === 'favorites' ||
    (vendorFilter !== 'all' && filteredCatalog.length <= 120);

  const handleExpandCollapseAllFolders = (expand: boolean) => {
    const patch: Record<string, boolean> = {};
    const collect = (nodes: CatalogFolderNode[]) => {
      for (const n of nodes) {
        patch[n.path] = expand;
        if (n.children.length > 0) collect(n.children);
      }
    };
    collect(catalogTree);
    setEffectFoldersExpandedBatch(patch);
  };

  const handleSaveCatalogPreset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catalogPresetName.trim() || selectedCatalogEntries.length === 0) return;
    const ok = await saveCatalogEffectsPreset(catalogPresetName, selectedCatalogEntries);
    if (ok) {
      setCatalogPresetName('');
    }
  };

  const combinedPresets = useMemo<EffectStackPreset[]>(() => {
    return [...albertEffectPresets, ...premiereEffectPresets];
  }, [albertEffectPresets, premiereEffectPresets]);

  const presetById = useMemo(() => {
    const map = new Map<string, EffectStackPreset>();
    for (const p of combinedPresets) map.set(p.id, p);
    return map;
  }, [combinedPresets]);

  const selectedPresetIdSet = useMemo(() => new Set(selectedPresetIds), [selectedPresetIds]);

  const selectedPresetItems = useMemo(() => {
    const out: EffectStackPreset[] = [];
    for (const id of selectedPresetIds) {
      const p = presetById.get(id);
      if (p) out.push(p);
    }
    return out;
  }, [selectedPresetIds, presetById]);

  const presetFolders = useMemo(() => {
    const set = new Set<string>();
    for (const p of combinedPresets) set.add(p.folderPath || 'Outros');
    return ['all', ...Array.from(set).sort((a, b) => a.localeCompare(b))];
  }, [combinedPresets]);

  const filteredPresets = useMemo(() => {
    const q = presetQuery.trim().toLowerCase();
    return combinedPresets.filter((p) => {
      if (presetSourceFilter !== 'all' && p.source !== presetSourceFilter) return false;
      if (presetFolderFilter !== 'all' && p.folderPath !== presetFolderFilter) return false;
      if (q) {
        const compNames = p.components.map((c) => `${c.displayName} ${c.matchName}`).join(' ');
        const hay = `${p.name} ${p.folderPath} ${compNames}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [combinedPresets, presetSourceFilter, presetFolderFilter, presetQuery]);

  const groupedPresetsByFolder = useMemo(() => {
    const map = new Map<string, EffectStackPreset[]>();
    for (const p of filteredPresets) {
      const folder = p.folderPath || 'Outros';
      const arr = map.get(folder) ?? [];
      arr.push(p);
      map.set(folder, arr);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [filteredPresets]);

  const handleSavePresetsStack = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!presetStackName.trim() || selectedPresetItems.length === 0) return;
    const ok = await saveCombinedPresetsAsStack(presetStackName, selectedPresetItems);
    if (ok) {
      setPresetStackName('');
    }
  };

  const lastClipIdRef = useRef<string | null>(null);
  const activeDragRef = useRef<{ payload: EffectDragPayload; tempBricksPath: string } | null>(null);
  const dragGhostRef = useRef<HTMLDivElement | null>(null);
  const cleanupPlayheadScrubRef = useRef<(() => void) | null>(null);

  useEffect(() => () => cleanupPlayheadScrubRef.current?.(), []);

  const effectsSyncActive = (isVisibleInWorkspace ?? activeTab === 'effects') && subView === 'controls';

  useEffect(() => {
    if (!effectsSyncActive) return;
    return registerClipEffectsSync();
  }, [effectsSyncActive, registerClipEffectsSync]);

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

  const handleEffectDragStart = (e: React.DragEvent, payload: EffectDragPayload) => {
    e.stopPropagation();
    if (!bricksEnabled || applyingEffects) {
      e.preventDefault();
      return;
    }
    const bricksPath = prepareEffectBricksDrag({
      label: payload.label,
      hasVideo: payload.hasVideo,
      hasAudio: payload.hasAudio,
    });
    if (!bricksPath) {
      e.preventDefault();
      return;
    }
    activeDragRef.current = { payload, tempBricksPath: bricksPath };
    e.dataTransfer.setData('com.adobe.cep.dnd.file.0', bricksPath);
    e.dataTransfer.dropEffect = 'copy';
    if (dragGhostRef.current && e.dataTransfer.setDragImage) {
      dragGhostRef.current.textContent = payload.label;
      e.dataTransfer.setDragImage(dragGhostRef.current, 10, 10);
    }
  };

  const handleEffectDragEnd = () => {
    const current = activeDragRef.current;
    activeDragRef.current = null;
    if (!current) return;
    void finishEffectBricksDrop({
      payloadKind: current.payload.payloadKind,
      label: current.payload.label,
      effects: current.payload.effects,
      components: current.payload.components,
      tempBricksPath: current.tempBricksPath,
    }).catch(() => {});
  };

  const getCatalogRowDragPayload = (entry: CatalogEffectEntry): EffectDragPayload =>
    selectedCatalogEntries.length > 1 && selectedCatalogKeySet.has(entry.key)
      ? buildCatalogDragPayload(selectedCatalogEntries)
      : buildCatalogDragPayload([entry]);

  const getPresetRowDragPayload = (preset: EffectStackPreset): EffectDragPayload =>
    selectedPresetItems.length > 1 && selectedPresetIdSet.has(preset.id)
      ? buildPresetDragPayload(selectedPresetItems)
      : buildPresetDragPayload([preset]);

  // Reset expanded/selected effects when switching timeline clips; preserve user toggles on same clip
  useEffect(() => {
    const comps = clipEffectsState?.components ?? [];
    const nextSel: Record<number, boolean> = {};
    const nextExp: Record<number, boolean> = {};
    for (const c of comps) {
      if (!c.isIntrinsic) {
        nextSel[c.componentIndex] = true;
        nextExp[c.componentIndex] = true;
      }
    }
    const currentClipId = clipEffectsState?.clipNodeId ?? null;
    const clipChanged = lastClipIdRef.current !== currentClipId;
    if (clipChanged) {
      lastClipIdRef.current = currentClipId;
    }
    setSelectedForStack(nextSel);
    setExpandedCompIndices((prev) => (clipChanged ? nextExp : { ...nextExp, ...prev }));
  }, [clipEffectsState?.clipNodeId, clipEffectsState?.components.length]);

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

  const handleRefreshAll = async () => {
    await refreshEffectsCatalog();
    await refreshClipEffects();
    refreshEffectPresets();
  };

  const toggleExpanded = (idx: number) => {
    setExpandedCompIndices((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  const toggleCheckedForStack = (idx: number) => {
    setSelectedForStack((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  const components = clipEffectsState?.components ?? [];

  return (
    <div className="effects-container">
      <div ref={dragGhostRef} className="effects-drag-ghost" aria-hidden="true" />
      {/* Top Toolbar */}
      <div className="edit-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Wand2 size={14} color="#3d8bff" />
          <strong style={{ fontSize: 12 }}>Effects &amp; Plug-ins</strong>
          {clipEffectsState?.clipName && (
            <span className="curves-pill">{clipEffectsState.clipName}</span>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            className="icon-btn"
            title="Importar arquivo .prfpset adicional"
            onClick={() => void importPrfpsetFile()}
          >
            <FolderOpen size={12} />
            <span>Importar .prfpset</span>
          </button>
          <button
            type="button"
            className="icon-btn"
            title="Recarregar efeitos do Premiere, clipes e presets"
            onClick={() => void handleRefreshAll()}
          >
            <RefreshCw size={12} />
          </button>
        </div>
      </div>

      {/* Sub-navigation bar */}
      <div className="effects-subtabs">
        <button
          type="button"
          className={`effects-subtab-btn ${subView === 'presets' ? 'active' : ''}`}
          onClick={() => setSubView('presets')}
        >
          <Layers size={12} />
          <span>Presets ({combinedPresets.length})</span>
        </button>
        <button
          type="button"
          className={`effects-subtab-btn ${subView === 'catalog' ? 'active' : ''}`}
          onClick={() => setSubView('catalog')}
        >
          <Sparkles size={12} />
          <span>Efeitos ({allCatalog.length})</span>
        </button>
        <button
          type="button"
          className={`effects-subtab-btn ${subView === 'controls' ? 'active' : ''}`}
          onClick={() => setSubView('controls')}
        >
          <Wand2 size={12} />
          <span>Effect Controls ({components.length})</span>
        </button>
      </div>

      {effectsError && (
        <div className="effects-error-banner">
          <span>{effectsError}</span>
          <button
            type="button"
            className="effects-error-close"
            onClick={clearEffectsError}
            aria-label="Fechar erro"
          >
            <X size={12} />
          </button>
        </div>
      )}
      {effectsStatusNote && <div className="effects-status-banner">{effectsStatusNote}</div>}

      {/* SUBVIEW 1: CATALOG (All native + third-party plugins) */}
      {subView === 'catalog' && (
        <div className="effects-body">
          <div className="effects-filters">
            <div className="search-box">
              <Search size={12} color="#9b9ba5" />
              <input
                type="text"
                value={catalogQuery}
                onChange={(e) => {
                  setCatalogQuery(e.target.value);
                  setVisibleLimit(120);
                }}
                placeholder="Buscar Sapphire, BCC, Universe, Lumetri, VST..."
              />
              {catalogQuery && (
                <button
                  type="button"
                  className="search-clear-btn"
                  title="Limpar busca"
                  onClick={() => setCatalogQuery('')}
                >
                  <X size={11} />
                </button>
              )}
            </div>

            <div className="chip-group" style={{ flexWrap: 'wrap' }}>
              {(
                [
                  ['all', 'Todos'],
                  ['videoEffect', 'Vídeo'],
                  ['audioEffect', 'Áudio'],
                  ['videoTransition', 'Trans. Vídeo'],
                  ['audioTransition', 'Trans. Áudio'],
                  ['favorites', '★ Favoritos'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`chip-btn ${kindFilter === id ? 'active' : ''}`}
                  onClick={() => {
                    setKindFilter(id);
                    setVisibleLimit(120);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="effects-toolbar-row">
              <select
                className="prop-select"
                style={{ flex: 1, minWidth: 0 }}
                value={vendorFilter}
                onChange={(e) => {
                  setVendorFilter(e.target.value);
                  setVisibleLimit(120);
                }}
              >
                <option value="all">Todos pacotes / fabricantes ({allCatalog.length})</option>
                {vendorOptions
                  .filter((v) => v !== 'all')
                  .map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
              </select>

              <div className="chip-group" style={{ flexShrink: 0 }}>
                <button
                  type="button"
                  className={`chip-btn ${catalogViewMode === 'tree' ? 'active' : ''}`}
                  title="Organizar em pastas (estilo Premiere)"
                  onClick={() => setCatalogViewMode('tree')}
                >
                  <Folder size={11} style={{ verticalAlign: 'middle', marginRight: 3 }} />
                  Pastas
                </button>
                <button
                  type="button"
                  className={`chip-btn ${catalogViewMode === 'flat' ? 'active' : ''}`}
                  title="Lista plana alfabética"
                  onClick={() => setCatalogViewMode('flat')}
                >
                  <List size={11} style={{ verticalAlign: 'middle', marginRight: 3 }} />
                  Lista
                </button>
              </div>

              {catalogViewMode === 'tree' && catalogTree.length > 0 && (
                <div className="chip-group" style={{ flexShrink: 0 }}>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ height: 24, padding: '0 6px', fontSize: 10 }}
                    title="Expandir todas as pastas"
                    onClick={() => handleExpandCollapseAllFolders(true)}
                  >
                    +
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ height: 24, padding: '0 6px', fontSize: 10 }}
                    title="Recolher todas as pastas"
                    onClick={() => handleExpandCollapseAllFolders(false)}
                  >
                    -
                  </button>
                </div>
              )}
            </div>

            <TransitionEdgePicker value={transitionEdge} onChange={setTransitionEdge} />
          </div>

          {selectedCatalogEntries.length > 0 ? (
            <BatchSelectionBar
              count={selectedCatalogEntries.length}
              unitLabel="efeito(s)"
              orderSummary={`Ordem: ${selectedCatalogEntries.map((e) => e.name).join(' + ')}`}
              presetName={catalogPresetName}
              savePlaceholder="Nome do preset..."
              saveLabel="Salvar"
              applying={applyingEffects}
              bricksEnabled={bricksEnabled}
              onDragStart={(e) => handleEffectDragStart(e, buildCatalogDragPayload(selectedCatalogEntries))}
              onDragEnd={handleEffectDragEnd}
              onPresetNameChange={setCatalogPresetName}
              onApplySelected={() => void applySelectedCatalogEffects(selectedCatalogEntries)}
              onClearSelection={clearSelectedCatalogEffects}
              onSaveStack={handleSaveCatalogPreset}
            />
          ) : (
            <div className="effects-catalog-hint">
              {bricksEnabled
                ? 'Marque múltiplos abaixo para aplicar em lote ou arraste direto para um clipe da timeline.'
                : 'Marque múltiplos efeitos abaixo para aplicar juntos ou salvar como Preset.'}
            </div>
          )}

          <div className="effects-scroll">
            {filteredCatalog.length === 0 ? (
              <div className="empty-state">
                <div style={{ fontWeight: 600 }}>Nenhum efeito carregado</div>
                <div style={{ fontSize: 11 }}>
                  {allCatalog.length === 0
                    ? 'Abra o painel dentro do Premiere Pro e clique em Refresh para ler todos os efeitos e plug-ins.'
                    : 'Nenhum efeito corresponde aos filtros atuais.'}
                </div>
              </div>
            ) : catalogViewMode === 'tree' ? (
              <div className="effects-tree-root">
                {catalogTree.map((rootNode) => (
                  <CatalogFolderBranch
                    key={rootNode.id}
                    node={rootNode}
                    depth={0}
                    autoExpandRoot={catalogTree.length === 1}
                    forceExpand={forceExpandFolders}
                    expandedFolders={expandedEffectFolders}
                    onToggleFolder={setEffectFolderExpanded}
                    selectedKeySet={selectedCatalogKeySet}
                    favoriteEffects={favoriteEffects}
                    applying={applyingEffects}
                    bricksEnabled={bricksEnabled}
                    onDragStartEntry={(e, entry) => handleEffectDragStart(e, getCatalogRowDragPayload(entry))}
                    onDragEnd={handleEffectDragEnd}
                    onToggleSelect={toggleSelectedCatalogEffect}
                    onToggleFavorite={toggleFavoriteEffect}
                    onApplySingle={(entry) => void applyInstalledEffect(entry.name, entry.kind)}
                  />
                ))}
              </div>
            ) : (
              <>
                <div className="effects-list">
                  {filteredCatalog.slice(0, visibleLimit).map((item) => (
                    <CatalogEffectRow
                      key={item.key}
                      item={item}
                      showFolderSubtitle
                      selected={selectedCatalogKeySet.has(item.key)}
                      isFavorite={favoriteEffects.has(item.key)}
                      applying={applyingEffects}
                      bricksEnabled={bricksEnabled}
                      onDragStart={(e) => handleEffectDragStart(e, getCatalogRowDragPayload(item))}
                      onDragEnd={handleEffectDragEnd}
                      onToggleSelect={() => toggleSelectedCatalogEffect(item.key)}
                      onToggleFavorite={() => toggleFavoriteEffect(item.key)}
                      onApplySingle={() => void applyInstalledEffect(item.name, item.kind)}
                    />
                  ))}
                </div>
                {filteredCatalog.length > visibleLimit && (
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ width: '100%', marginTop: 8 }}
                    onClick={() => setVisibleLimit((n) => n + 120)}
                  >
                    Mostrar mais ({filteredCatalog.length - visibleLimit} restantes)
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* SUBVIEW 2: PRESETS (User .prfpset from Premiere + Albert Multi-Effect Stacks) */}
      {subView === 'presets' && (
        <div className="effects-body">
          <div className="effects-filters">
            <div className="search-box">
              <Search size={12} color="#9b9ba5" />
              <input
                type="text"
                value={presetQuery}
                onChange={(e) => {
                  setPresetQuery(e.target.value);
                  setPresetLimit(120);
                }}
                placeholder="Buscar presets (.prfpset do Premiere ou Albert)..."
              />
              {presetQuery && (
                <button
                  type="button"
                  className="search-clear-btn"
                  title="Limpar busca"
                  onClick={() => setPresetQuery('')}
                >
                  <X size={11} />
                </button>
              )}
            </div>

            <div className="chip-group" style={{ flexWrap: 'wrap' }}>
              {(
                [
                  ['all', `Todos (${combinedPresets.length})`],
                  ['albert', `Albert Stacks (${albertEffectPresets.length})`],
                  ['prfpset', `Premiere .prfpset (${premiereEffectPresets.length})`],
                ] as const
              ).map(([src, label]) => (
                <button
                  key={src}
                  type="button"
                  className={`chip-btn ${presetSourceFilter === src ? 'active' : ''}`}
                  onClick={() => setPresetSourceFilter(src)}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="effects-toolbar-row">
              <select
                className="prop-select"
                style={{ flex: 1, minWidth: 0 }}
                value={presetFolderFilter}
                onChange={(e) => setPresetFolderFilter(e.target.value)}
              >
                <option value="all">Todas as pastas de presets</option>
                {presetFolders
                  .filter((f) => f !== 'all')
                  .map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
              </select>

              <div className="chip-group" style={{ flexShrink: 0 }}>
                <button
                  type="button"
                  className={`chip-btn ${presetViewMode === 'tree' ? 'active' : ''}`}
                  onClick={() => setPresetViewMode('tree')}
                >
                  <Folder size={11} style={{ verticalAlign: 'middle', marginRight: 3 }} />
                  Pastas
                </button>
                <button
                  type="button"
                  className={`chip-btn ${presetViewMode === 'flat' ? 'active' : ''}`}
                  onClick={() => setPresetViewMode('flat')}
                >
                  <List size={11} style={{ verticalAlign: 'middle', marginRight: 3 }} />
                  Lista
                </button>
              </div>
            </div>

            <TransitionEdgePicker value={transitionEdge} onChange={setTransitionEdge} />
          </div>

          {selectedPresetItems.length > 0 ? (
            <BatchSelectionBar
              count={selectedPresetItems.length}
              unitLabel="preset(s)"
              orderSummary={`Ordem: ${selectedPresetItems.map((p) => p.name).join(' + ')} (${selectedPresetItems.reduce((sum, p) => sum + p.components.length, 0)} efeito(s))`}
              presetName={presetStackName}
              savePlaceholder="Nome do Stack..."
              saveLabel="Salvar Stack"
              applying={applyingEffects}
              bricksEnabled={bricksEnabled}
              onDragStart={(e) => handleEffectDragStart(e, buildPresetDragPayload(selectedPresetItems))}
              onDragEnd={handleEffectDragEnd}
              onPresetNameChange={setPresetStackName}
              onApplySelected={() => void applySelectedEffectPresets(selectedPresetItems)}
              onClearSelection={clearSelectedPresets}
              onSaveStack={handleSavePresetsStack}
            />
          ) : (
            <div className="effects-catalog-hint">
              {bricksEnabled
                ? 'Marque múltiplos presets para lote ou arraste direto para um clipe/corte na timeline.'
                : 'Marque múltiplos presets abaixo para aplicar em lote ou salvar como Stack.'}
            </div>
          )}

          <div className="effects-scroll">
            {filteredPresets.length === 0 ? (
              <div className="empty-state">
                <div style={{ fontWeight: 600 }}>Nenhum preset encontrado</div>
                <div style={{ fontSize: 11 }}>
                  Marque múltiplos presets ou efeitos em <strong>Efeitos</strong>/<strong>Effect Controls</strong> para criar um Stack, ou clique em <strong>Importar .prfpset</strong>.
                </div>
              </div>
            ) : presetViewMode === 'tree' ? (
              <div className="effects-tree-root">
                {groupedPresetsByFolder.map(([folderName, groupItems]) => {
                  const hasExp = Object.prototype.hasOwnProperty.call(
                    expandedPresetFolders,
                    folderName,
                  );
                  const expanded = presetQuery.trim().length > 0 || (hasExp ? expandedPresetFolders[folderName] : groupedPresetsByFolder.length <= 3);
                  return (
                    <div key={folderName} className="effects-folder-group">
                      <button
                        type="button"
                        className="effects-folder-row"
                        onClick={() =>
                          setExpandedPresetFolders((prev) => ({ ...prev, [folderName]: !expanded }))
                        }
                      >
                        <span style={{ display: 'inline-flex', width: 14, justifyContent: 'center', flexShrink: 0 }}>
                          {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                        </span>
                        {expanded ? <FolderOpen size={13} color="#e6b450" /> : <Folder size={13} color="#e6b450" />}
                        <span className="effects-folder-name">{folderName}</span>
                        <span className="tree-count">{groupItems.length}</span>
                      </button>
                      {expanded && (
                        <div className="effects-list" style={{ paddingLeft: 14, marginTop: 4, marginBottom: 4 }}>
                          {groupItems.map((preset) => (
                            <PresetRowCard
                              key={preset.id}
                              preset={preset}
                              selected={selectedPresetIdSet.has(preset.id)}
                              applying={applyingEffects}
                              bricksEnabled={bricksEnabled}
                              onDragStart={(e) => handleEffectDragStart(e, getPresetRowDragPayload(preset))}
                              onDragEnd={handleEffectDragEnd}
                              onToggleSelect={() => toggleSelectedPreset(preset.id)}
                              onApply={() => void applyEffectStackPreset(preset)}
                              onDelete={() => deleteEffectPreset(preset.id)}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <>
                <div className="effects-list">
                  {filteredPresets.slice(0, presetLimit).map((preset) => (
                    <PresetRowCard
                      key={preset.id}
                      preset={preset}
                      selected={selectedPresetIdSet.has(preset.id)}
                      applying={applyingEffects}
                      bricksEnabled={bricksEnabled}
                      onDragStart={(e) => handleEffectDragStart(e, getPresetRowDragPayload(preset))}
                      onDragEnd={handleEffectDragEnd}
                      onToggleSelect={() => toggleSelectedPreset(preset.id)}
                      onApply={() => void applyEffectStackPreset(preset)}
                      onDelete={() => deleteEffectPreset(preset.id)}
                    />
                  ))}
                </div>
                {filteredPresets.length > presetLimit && (
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ width: '100%', marginTop: 8 }}
                    onClick={() => setPresetLimit((n) => n + 120)}
                  >
                    Mostrar mais ({filteredPresets.length - presetLimit} restantes)
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* SUBVIEW 3: EFFECT CONTROLS (Premiere-like Sliders + Keyframes + Curve Graph + Remove) */}
      {subView === 'controls' && (
        <div className="effects-body">
          {!clipEffectsState?.clipNodeId ? (
            <div className="empty-state" style={{ flex: 1 }}>
              <Wand2 size={28} color="#6e6e78" />
              <div style={{ fontWeight: 600 }}>Nenhum clipe selecionado na Timeline</div>
              <div style={{ fontSize: 11, maxWidth: 280 }}>
                Selecione um clipe de vídeo ou áudio na sequência ativa para ajustar sliders,
                keyframes, curvas e remover ou salvar efeitos como preset.
              </div>
            </div>
          ) : (
            <div className="effects-scroll">
              <form className="effects-stack-box" onSubmit={handleSaveStack}>
                <div className="curves-section-head">
                  <span style={{ fontWeight: 600, fontSize: 11 }}>
                    Salvar efeitos aplicados em 1 Stack ({selectedStackIndices.length} marcado(s))
                  </span>
                  <span className="curves-badge">Marque "Preset" nos fx abaixo</span>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <input
                    type="text"
                    className="prop-input"
                    style={{ flex: 1, minWidth: 120 }}
                    value={stackPresetName}
                    placeholder="Nome do preset combo (ex.: Look Glow + Blur)"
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
                    <span>Salvar ({selectedStackIndices.length})</span>
                  </button>
                  {selectedStackIndices.length > 0 ? (
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ flex: '0 0 auto', padding: '0 8px' }}
                      title="Desmarcar todos os efeitos marcados para preset"
                      onClick={() => setSelectedForStack({})}
                    >
                      <X size={11} />
                      <span>Desmarcar</span>
                    </button>
                  ) : (
                    components.some((c) => !c.isIntrinsic) && (
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ flex: '0 0 auto', padding: '0 8px' }}
                        title="Marcar todos os efeitos inseridos"
                        onClick={() => {
                          const allAdded: Record<number, boolean> = {};
                          for (const c of components) {
                            if (!c.isIntrinsic) allAdded[c.componentIndex] = true;
                          }
                          setSelectedForStack(allAdded);
                        }}
                      >
                        <Check size={11} />
                        <span>Marcar</span>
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
                <div className="ec-timeline-ruler">
                  <span>0.0s</span>
                  <div
                    className="ec-ruler-bar"
                    title="Clique ou arraste para mover o playhead no clipe"
                    onPointerDown={startPlayheadScrub}
                    {...blockHtml5DragProps}
                  >
                    <div
                      className="ec-playhead-marker"
                      style={{ left: `${clamp01(clipEffectsState.playheadRatio ?? 0) * 100}%` }}
                    >
                      <span className="ec-playhead-cap" />
                    </div>
                  </div>
                  <span>{clipEffectsState.durationSeconds.toFixed(1)}s</span>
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
                      expanded={Boolean(expandedCompIndices[comp.componentIndex])}
                      checkedForStack={Boolean(selectedForStack[comp.componentIndex])}
                      canMoveUp={canMoveUp}
                      canMoveDown={canMoveDown}
                      reorderingDisabled={applyingEffects}
                      isDragTarget={dragOverCompIndex === comp.componentIndex && draggedCompIndex !== comp.componentIndex}
                      onToggleExpanded={() => toggleExpanded(comp.componentIndex)}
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
                      onUpdateParam={setClipEffectParam}
                      onMoveKeyframe={moveClipEffectKeyframe}
                      onScrubPlayhead={startPlayheadScrub}
                      onScrubPlayheadRatio={(ratio) => void scrubClipPlayhead(ratio)}
                      onBeginInteraction={beginEffectsInteraction}
                      onEndInteraction={endEffectsInteraction}
                      onOpenCurves={() => (onOpenCurves ? onOpenCurves() : setActiveTab('curves'))}
                    />
                  );
                });
              })()}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const TransitionEdgePicker: React.FC<{
  value: TransitionPlacement;
  onChange: (next: TransitionPlacement) => void;
}> = ({ value, onChange }) => (
  <div className="effects-edge-bar">
    <span
      className="effects-edge-label"
      title="Onde aplicar transições ao usar o botão Aplicar (arrastar na timeline usa a posição do mouse no clipe)"
    >
      Transição:
    </span>
    <div className="chip-group">
      {TRANSITION_EDGE_OPTIONS.map((opt) => (
        <button
          key={opt.id}
          type="button"
          className={`chip-btn ${value === opt.id ? 'active' : ''}`}
          title={opt.title}
          onClick={() => onChange(opt.id)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  </div>
);

interface PresetRowCardProps {
  preset: EffectStackPreset;
  selected: boolean;
  applying: boolean;
  bricksEnabled: boolean;
  onDragStart: (e: React.DragEvent) => void;
  onDragEnd: () => void;
  onToggleSelect: () => void;
  onApply: () => void;
  onDelete: () => void;
}

const PresetRowCard: React.FC<PresetRowCardProps> = ({
  preset,
  selected,
  applying,
  bricksEnabled,
  onDragStart,
  onDragEnd,
  onToggleSelect,
  onApply,
  onDelete,
}) => {
  const hasTransition = preset.components.some(
    (c) =>
      c.effectKind === 'videoTransition' ||
      c.effectKind === 'audioTransition' ||
      (c.transitionDurationTicks ?? 0) > 0,
  );

  return (
    <div
      className={`effects-row-card ${selected ? 'selected' : ''}`}
      draggable={bricksEnabled && !applying}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      title={bricksEnabled ? 'Arraste para um clipe na timeline ou clique para selecionar' : undefined}
    >
      {bricksEnabled && (
        <span className="effects-row-grip" aria-hidden="true">
          <GripVertical size={11} />
        </span>
      )}
      <label
        className="effects-catalog-check"
        title="Selecionar para aplicar em lote ou salvar como Stack"
        onClick={(e) => e.stopPropagation()}
      >
        <input type="checkbox" checked={selected} onChange={onToggleSelect} />
      </label>
      <div
        className="effects-row-meta"
        style={{ cursor: 'pointer' }}
        onClick={onToggleSelect}
        title="Clique para selecionar/desmarcar"
      >
        <div className="effects-row-title">
          <span>{preset.name}</span>
          <span className={`effects-source-badge ${preset.source}`}>
            {preset.source === 'albert' ? 'Albert Stack' : '.prfpset'}
          </span>
          {hasTransition && (
            <span className="effects-source-badge transition">Transição</span>
          )}
        </div>
        <div className="effects-row-sub">
          {preset.folderPath} · {preset.components.length} efeito(s):{' '}
          {preset.components.map((c) => c.displayName).join(' + ')}
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        <button
          type="button"
          className="effects-apply-chip"
          disabled={applying}
          title="Aplicar todos os efeitos deste preset no clipe selecionado"
          onClick={onApply}
        >
          <Sparkles size={11} />
          <span>Aplicar</span>
        </button>
        {preset.source === 'albert' && (
          <button
            type="button"
            className="icon-btn"
            title="Excluir preset Albert"
            onClick={onDelete}
          >
            <Trash2 size={12} />
          </button>
        )}
      </div>
    </div>
  );
};

function inferEffectParamBounds(
  name: string,
  val: number,
  minValue?: number,
  maxValue?: number,
): { min: number; max: number; step: number } {
  if (
    typeof minValue === 'number' &&
    typeof maxValue === 'number' &&
    Number.isFinite(minValue) &&
    Number.isFinite(maxValue) &&
    maxValue > minValue
  ) {
    const span = maxValue - minValue;
    return { min: minValue, max: maxValue, step: span <= 5 ? 0.05 : span <= 50 ? 0.5 : 1 };
  }
  const n = name.toLowerCase();
  if (/opacity|feather|blend|strength|opacidade/.test(n)) return { min: 0, max: 100, step: 0.5 };
  if (/scale|escala/.test(n)) {
    return { min: 0, max: Math.max(300, Math.ceil(val * 1.5)), step: 0.5 };
  }
  if (/rotation|angle|hue|phase|twirl|tilt|yaw|pitch|roll|rota/.test(n)) {
    return { min: -360, max: 360, step: 0.5 };
  }
  if (/skew/.test(n)) return { min: -70, max: 70, step: 0.5 };
  if (/blur|radius|soft|size|glow|spread|dist|crop|desfoque/.test(n)) {
    return { min: 0, max: Math.max(200, Math.ceil(val * 2)), step: 0.5 };
  }
  if (/bright|contrast|expos|highl|shadow|satur|vibran|temp|tint/.test(n)) {
    return { min: -100, max: 100, step: 0.5 };
  }
  const min = Math.min(0, Math.floor(val - 50));
  const max = Math.max(100, Math.ceil(val * 2 + 50));
  return { min, max, step: 0.5 };
}

function inferEffectParamResetValue(param: ClipEffectParamInfo): {
  kind: string;
  value?: unknown;
  colorValue?: [number, number, number, number];
} {
  if (param.kind === 'boolean') {
    const defBool = /uniform|comp/i.test(param.displayName);
    return { kind: 'boolean', value: defBool };
  }
  if (param.kind === 'point2d') return { kind: 'point2d', value: [0.5, 0.5] };
  if (param.kind === 'color') return { kind: 'color', colorValue: [255, 255, 255, 255] };
  const n = param.displayName.toLowerCase();
  if (/scale|opacity|opacidade|escala/.test(n)) return { kind: 'number', value: 100 };
  if (/gamma/.test(n)) return { kind: 'number', value: 1 };
  return { kind: 'number', value: 0 };
}

interface CurveKeyframeDragPreview {
  oldTicks: string;
  offsetRatio: number;
  value?: unknown;
}

const EffectKeyframeCurveSvg: React.FC<{
  keyframes: ClipEffectKeyframeSpec[];
  paramKind: ClipEffectParamKind;
  paramDisplayName: string;
  minValue?: number;
  maxValue?: number;
  playheadRatio: number;
  durationSeconds: number;
  dragPreview: CurveKeyframeDragPreview | null;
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
  keyframes,
  paramKind,
  paramDisplayName,
  minValue,
  maxValue,
  playheadRatio,
  durationSeconds,
  dragPreview,
  onPreviewKeyframe,
  onCommitKeyframeMove,
  onScrubPlayheadRatio,
  onBeginInteraction,
  onEndInteraction,
  onOpenCurves,
}) => {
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
      }),
    [keyframes, paramKind, plotWidth],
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
              const fill =
                geom.mode === '2d'
                  ? ch.color
                  : pt.interp !== 0
                    ? '#4cc9b0'
                    : '#f5b942';
              const strokeColor = pt.outOfTrim
                ? '#ff7a7a'
                : isDragging
                  ? '#ffffff'
                  : '#141418';
              const keyId = `${ch.id}-${pt.ticks || idx}`;
              const valLabel = formatCurveValue(pt.value, ch.span);
              const trimTag = pt.outOfTrim ? ' (fora do corte)' : '';
              return (
                <rect
                  key={keyId}
                  className={`ec-curve-kf-handle ${pt.outOfTrim ? 'out-of-trim' : ''} ${isDragging ? 'dragging' : ''}`}
                  x={pt.cx - 3}
                  y={pt.cy - 3}
                  width={6}
                  height={6}
                  transform={`rotate(45 ${pt.cx} ${pt.cy})`}
                  fill={fill}
                  stroke={strokeColor}
                  strokeWidth={pt.outOfTrim || isDragging ? '1.2' : '0.9'}
                  onPointerDown={(e) => handlePointPointerDown(e, ch.min, ch.max, pt)}
                >
                  <title>
                    {`${ch.label}: ${valLabel} | t=${pt.relSeconds.toFixed(2)}s${trimTag} — arraste para editar`}
                  </title>
                </rect>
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
  onToggleExpanded: () => void;
  onToggleChecked: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onDragStartCard: (e: React.DragEvent) => void;
  onDragOverCard: () => void;
  onDropCard: () => void;
  onDragEndCard: () => void;
  onRemoveComponent: () => void;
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
  onToggleExpanded,
  onToggleChecked,
  onMoveUp,
  onMoveDown,
  onDragStartCard,
  onDragOverCard,
  onDropCard,
  onDragEndCard,
  onRemoveComponent,
  onUpdateParam,
  onMoveKeyframe,
  onScrubPlayhead,
  onScrubPlayheadRatio,
  onBeginInteraction,
  onEndInteraction,
  onOpenCurves,
}) => {
  const canReorder = !component.isIntrinsic && (canMoveUp || canMoveDown);
  return (
    <div
      className={`prop-group ${isDragTarget ? 'ec-card-drop-target' : ''}`}
      onDragOver={(e) => {
        if (!canReorder || reorderingDisabled) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        onDragOverCard();
      }}
      onDrop={(e) => {
        if (!canReorder || reorderingDisabled) return;
        e.preventDefault();
        onDropCard();
      }}
      onDragEnd={onDragEndCard}
    >
      <div className="prop-group-header" style={{ justifyContent: 'space-between', gap: 6 }}>
        <div
          style={{ display: 'flex', alignItems: 'center', gap: 5, flex: 1, minWidth: 0, cursor: 'pointer' }}
          onClick={onToggleExpanded}
        >
          {canReorder && (
            <span
              className="ec-drag-grip"
              title="Arraste para reordenar este efeito no Premiere"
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
          <span className="ec-fx-badge">fx</span>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {component.displayName}
          </span>
          {instanceLabel && <span className="curves-pill">{instanceLabel}</span>}
          {component.isIntrinsic && <span className="curves-pill">Nativo</span>}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
          {canReorder && (
            <div className="ec-reorder-group" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                className="icon-btn ec-reorder-btn"
                disabled={reorderingDisabled || !canMoveUp}
                title="Mover efeito para cima na pilha do Premiere"
                onClick={onMoveUp}
              >
                <ArrowUp size={11} />
              </button>
              <button
                type="button"
                className="icon-btn ec-reorder-btn"
                disabled={reorderingDisabled || !canMoveDown}
                title="Mover efeito para baixo na pilha do Premiere"
                onClick={onMoveDown}
              >
                <ArrowDown size={11} />
              </button>
            </div>
          )}
          <label
            className={`effects-stack-pill ${checkedForStack ? 'active' : ''}`}
            title="Marcar para incluir ao salvar múltiplos efeitos como 1 Preset Stack"
            onClick={(e) => e.stopPropagation()}
          >
            <input type="checkbox" checked={checkedForStack} onChange={onToggleChecked} {...blockHtml5DragProps} />
            <Check size={10} />
            <span>Preset</span>
          </label>
          {!component.isIntrinsic && (
            <button
              type="button"
              className="icon-btn ec-remove-btn"
              style={{ height: 20, padding: '0 5px' }}
              title="Remover este efeito do clipe"
              onClick={(e) => {
                e.stopPropagation();
                onRemoveComponent();
              }}
            >
              <Trash2 size={11} />
            </button>
          )}
        </div>
      </div>

      {expanded && (
        <div className="prop-group-body" style={{ padding: '4px 6px' }} {...blockHtml5DragProps}>
          {component.properties.length === 0 ? (
            <div style={{ fontSize: 11, color: '#9b9ba5', padding: '4px 2px' }}>
              Nenhum parâmetro exposto pelo host. Use a UI nativa do plugin no Premiere se houver.
            </div>
          ) : (
            component.properties.map((param) => (
              <EffectParamControl
                key={param.paramIndex}
                clipNodeId={clipNodeId}
                componentIndex={component.componentIndex}
                param={param}
                playheadRatio={playheadRatio}
                durationSeconds={durationSeconds}
                fps={fps}
                seqWidth={seqWidth}
                seqHeight={seqHeight}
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
  clipNodeId: string;
  componentIndex: number;
  param: ClipEffectParamInfo;
  playheadRatio: number;
  durationSeconds: number;
  fps: number;
  seqWidth: number;
  seqHeight: number;
  onUpdateParam: EffectComponentCardProps['onUpdateParam'];
  onMoveKeyframe: EffectComponentCardProps['onMoveKeyframe'];
  onScrubPlayhead: (e: React.PointerEvent<HTMLElement>) => void;
  onScrubPlayheadRatio: (ratio: number) => void;
  onBeginInteraction: () => void;
  onEndInteraction: () => void;
  onOpenCurves: () => void;
}

const EffectParamControl: React.FC<EffectParamControlProps> = ({
  clipNodeId,
  componentIndex,
  param,
  playheadRatio,
  durationSeconds,
  fps,
  seqWidth,
  seqHeight,
  onUpdateParam,
  onMoveKeyframe,
  onScrubPlayhead,
  onScrubPlayheadRatio,
  onBeginInteraction,
  onEndInteraction,
  onOpenCurves,
}) => {
  const [curveCollapsed, setCurveCollapsed] = useState<boolean>(false);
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
  const showCurveDrawer = hasCurveData && !curveCollapsed;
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

  const resetSpec = inferEffectParamResetValue(param);

  return (
    <div className="ec-param-wrap">
      <div className="ec-param-row">
        <div className="ec-param-left">
          <div className="ec-param-head">
            <button
              type="button"
              className="ec-chevron-btn"
              disabled={!hasCurveData}
              style={{ opacity: hasCurveData ? 1 : 0.25 }}
              title={
                hasCurveData
                  ? showCurveDrawer
                    ? 'Recolher gráfico da curva'
                    : 'Expandir gráfico da curva'
                  : 'Sem curva (0-1 keyframes ou tipo não numérico)'
              }
              onClick={() => setCurveCollapsed((v) => !v)}
            >
              {showCurveDrawer ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
            </button>
            <button
              type="button"
              className={`ec-stopwatch-btn ${param.isTimeVarying ? 'active' : ''}`}
              title="Alternar Keyframes (Stopwatch)"
              onClick={() => send({ setTimeVarying: !param.isTimeVarying })}
            >
              <Clock size={11} />
            </button>
            {param.kind !== 'opaque' && (
              <button
                type="button"
                className={`ec-kf-add-btn ${hasKeyAtPlayhead ? 'active' : ''}`}
                title={
                  hasKeyAtPlayhead
                    ? 'Remover keyframe no playhead atual'
                    : 'Adicionar keyframe no playhead atual'
                }
                onClick={() => send({ toggleKeyframeAtPlayhead: true })}
              >
                <span className="ec-kf-btn-diamond" />
              </button>
            )}
            <span className="ec-param-name" title={param.displayName}>
              {param.displayName}
            </span>
            {param.kind !== 'opaque' && (
              <button
                type="button"
                className="ec-reset-btn"
                title="Resetar parâmetro"
                onClick={() => send(resetSpec)}
              >
                <RotateCcw size={10} />
              </button>
            )}
          </div>

          <div className="ec-param-value-area">
            {param.kind === 'number' && (
              <div className="ec-slider-row">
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
                <input
                  type="number"
                  step={bounds.step}
                  className="prop-input ec-num-input"
                  value={Number(numVal.toFixed(2))}
                  onFocus={handleNumberFocus}
                  onBlur={handleNumberBlur}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (Number.isFinite(v)) send({ value: v });
                  }}
                  {...blockHtml5DragProps}
                />
              </div>
            )}

            {param.kind === 'boolean' && (
              <label className="toggle-label" style={{ paddingLeft: 18 }}>
                <input
                  type="checkbox"
                  checked={Boolean(param.value)}
                  onChange={(e) => send({ value: e.target.checked })}
                  {...blockHtml5DragProps}
                />
                <span style={{ fontSize: 11 }}>{param.value ? 'Ativado' : 'Desativado'}</span>
              </label>
            )}

            {param.kind === 'color' && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, paddingLeft: 18 }}>
                <input
                  type="color"
                  value={rgba255ToHex(param.colorValue)}
                  onChange={(e) =>
                    send({ colorValue: hexToRgba255(e.target.value, param.colorValue?.[0] ?? 255) })
                  }
                  {...blockHtml5DragProps}
                />
                <span style={{ fontSize: 10, color: '#9b9ba5', fontVariantNumeric: 'tabular-nums' }}>
                  {rgba255ToHex(param.colorValue).toUpperCase()}
                </span>
              </div>
            )}

            {param.kind === 'point2d' && Array.isArray(param.value) && (() => {
              const px = Number.isFinite(Number(param.value[0])) ? Number(param.value[0]) : 0.5;
              const py = Number.isFinite(Number(param.value[1])) ? Number(param.value[1]) : 0.5;
              const xMin = px < -0.5 ? Math.floor(px * 10) / 10 - 0.5 : -0.5;
              const xMax = px > 1.5 ? Math.ceil(px * 10) / 10 + 0.5 : 1.5;
              const yMin = py < -0.5 ? Math.floor(py * 10) / 10 - 0.5 : -0.5;
              const yMax = py > 1.5 ? Math.ceil(py * 10) / 10 + 0.5 : 1.5;

              return (
                <div className="ec-point-wrap">
                  <div className="ec-point-axis-row">
                    <span className="ec-axis-tag">X</span>
                    <input
                      type="range"
                      min={xMin}
                      max={xMax}
                      step={0.002}
                      value={px}
                      onPointerDown={startSliderInteraction}
                      onChange={(e) => send({ value: [Number(e.target.value), py] })}
                      {...blockHtml5DragProps}
                    />
                    <input
                      type="number"
                      step={0.005}
                      className="prop-input ec-num-input"
                      value={Number(px.toFixed(3))}
                      onFocus={handleNumberFocus}
                      onBlur={handleNumberBlur}
                      onChange={(e) => {
                        const x = parseFloat(e.target.value);
                        if (Number.isFinite(x)) send({ value: [x, py] });
                      }}
                      {...blockHtml5DragProps}
                    />
                    <span className="ec-point-px" title="Posição X em pixels na sequência">
                      {Math.round(px * seqWidth)}px
                    </span>
                  </div>
                  <div className="ec-point-axis-row">
                    <span className="ec-axis-tag">Y</span>
                    <input
                      type="range"
                      min={yMin}
                      max={yMax}
                      step={0.002}
                      value={py}
                      onPointerDown={startSliderInteraction}
                      onChange={(e) => send({ value: [px, Number(e.target.value)] })}
                      {...blockHtml5DragProps}
                    />
                    <input
                      type="number"
                      step={0.005}
                      className="prop-input ec-num-input"
                      value={Number(py.toFixed(3))}
                      onFocus={handleNumberFocus}
                      onBlur={handleNumberBlur}
                      onChange={(e) => {
                        const y = parseFloat(e.target.value);
                        if (Number.isFinite(y)) send({ value: [px, y] });
                      }}
                      {...blockHtml5DragProps}
                    />
                    <span className="ec-point-px" title="Posição Y em pixels na sequência">
                      {Math.round(py * seqHeight)}px
                    </span>
                  </div>
                </div>
              );
            })()}

            {param.kind === 'opaque' && (
              <div style={{ fontSize: 10, color: '#6e6e78', paddingLeft: 18 }}>
                Parâmetro customizado do plugin
              </div>
            )}
          </div>
        </div>

        <div
          ref={laneRef}
          className="ec-param-timeline"
          title={
            kfs.length > 0
              ? `${kfs.length} keyframe(s) — clique/arraste para mover playhead · arraste losangos para reajustar tempo`
              : 'Clique ou arraste para mover o playhead no clipe'
          }
          onPointerDown={onScrubPlayhead}
          {...blockHtml5DragProps}
        >
          <div className="ec-track-line" />
          <div className="ec-playhead-marker" style={{ left: `${clamp01(playheadRatio) * 100}%` }} />
          {kfs.map((kf, idx) => {
            const outOfTrim = kf.offsetRatio < -0.0005 || kf.offsetRatio > 1.0005;
            const isDragging = dragPreview !== null && String(kf.ticks ?? '') === dragPreview.oldTicks;
            return (
              <span
                key={kf.ticks ? kf.ticks : `kf-${idx}`}
                className={`ec-kf-diamond ${kf.interp !== 0 ? 'bezier' : ''}${outOfTrim ? ' out-of-trim' : ''}${isDragging ? ' dragging' : ''}`}
                style={{ left: `${clamp01(kf.offsetRatio) * 100}%` }}
                title={`t=${kf.relSeconds.toFixed(2)}s${outOfTrim ? ' (fora do corte)' : ''} — arraste para mover`}
                onPointerDown={(e) => handleLaneKeyframePointerDown(e, kf)}
                {...blockHtml5DragProps}
              />
            );
          })}
        </div>
      </div>

      {showCurveDrawer && (
        <EffectKeyframeCurveSvg
          keyframes={kfs}
          paramKind={param.kind}
          paramDisplayName={param.displayName}
          minValue={param.minValue}
          maxValue={param.maxValue}
          playheadRatio={playheadRatio}
          durationSeconds={durationSeconds}
          dragPreview={dragPreview}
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

interface CatalogEffectRowProps {
  item: CatalogEffectEntry;
  showFolderSubtitle?: boolean;
  selected: boolean;
  isFavorite: boolean;
  applying: boolean;
  bricksEnabled: boolean;
  onDragStart: (e: React.DragEvent) => void;
  onDragEnd: () => void;
  onToggleSelect: () => void;
  onToggleFavorite: () => void;
  onApplySingle: () => void;
}

const CatalogEffectRow: React.FC<CatalogEffectRowProps> = ({
  item,
  showFolderSubtitle = false,
  selected,
  isFavorite,
  applying,
  bricksEnabled,
  onDragStart,
  onDragEnd,
  onToggleSelect,
  onToggleFavorite,
  onApplySingle,
}) => (
  <div
    className={`effects-row-card ${selected ? 'selected' : ''}`}
    draggable={bricksEnabled && !applying}
    onDragStart={onDragStart}
    onDragEnd={onDragEnd}
    title={bricksEnabled ? 'Arraste para um clipe na timeline ou clique para selecionar' : undefined}
  >
    {bricksEnabled && (
      <span className="effects-row-grip" aria-hidden="true">
        <GripVertical size={11} />
      </span>
    )}
    <label
      className="effects-catalog-check"
      title="Selecionar para aplicar em lote ou salvar Preset"
      onClick={(e) => e.stopPropagation()}
    >
      <input type="checkbox" checked={selected} onChange={onToggleSelect} />
    </label>
    <button
      type="button"
      className={`effects-fav-btn ${isFavorite ? 'active' : ''}`}
      title="Favoritar efeito"
      onClick={onToggleFavorite}
    >
      <Star size={12} fill={isFavorite ? 'currentColor' : 'none'} />
    </button>
    <div
      className="effects-row-meta"
      style={{ cursor: 'pointer' }}
      onClick={onToggleSelect}
      title="Clique para selecionar/desmarcar"
    >
      <div className="effects-row-title">{item.name}</div>
      <div className="effects-row-sub">
        {showFolderSubtitle ? `${item.folderLabel} · ${item.vendor}` : item.vendor}
      </div>
    </div>
    <button
      type="button"
      className="effects-apply-chip"
      disabled={applying}
      title="Aplicar este efeito no(s) clipe(s) selecionado(s)"
      onClick={onApplySingle}
    >
      <Plus size={12} />
      <span>Aplicar</span>
    </button>
  </div>
);

interface CatalogFolderBranchProps {
  node: CatalogFolderNode;
  depth: number;
  autoExpandRoot: boolean;
  forceExpand: boolean;
  expandedFolders: Record<string, boolean>;
  onToggleFolder: (path: string, nextState: boolean) => void;
  selectedKeySet: Set<string>;
  favoriteEffects: Set<string>;
  applying: boolean;
  bricksEnabled: boolean;
  onDragStartEntry: (e: React.DragEvent, entry: CatalogEffectEntry) => void;
  onDragEnd: () => void;
  onToggleSelect: (key: string) => void;
  onToggleFavorite: (key: string) => void;
  onApplySingle: (entry: CatalogEffectEntry) => void;
}

const CatalogFolderBranch: React.FC<CatalogFolderBranchProps> = ({
  node,
  depth,
  autoExpandRoot,
  forceExpand,
  expandedFolders,
  onToggleFolder,
  selectedKeySet,
  favoriteEffects,
  applying,
  bricksEnabled,
  onDragStartEntry,
  onDragEnd,
  onToggleSelect,
  onToggleFavorite,
  onApplySingle,
}) => {
  const hasExplicit = Object.prototype.hasOwnProperty.call(expandedFolders, node.path);
  const expanded = forceExpand
    ? true
    : hasExplicit
      ? Boolean(expandedFolders[node.path])
      : autoExpandRoot && depth === 0;

  return (
    <div className="effects-folder-group">
      <button
        type="button"
        className="effects-folder-row"
        style={{ paddingLeft: `${6 + depth * 12}px` }}
        onClick={() => onToggleFolder(node.path, !expanded)}
      >
        <span style={{ display: 'inline-flex', width: 14, justifyContent: 'center', flexShrink: 0 }}>
          {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </span>
        {expanded ? <FolderOpen size={13} color="#e6b450" /> : <Folder size={13} color="#e6b450" />}
        <span className="effects-folder-name">{node.name}</span>
        <span className="tree-count">{node.totalCount}</span>
      </button>
      {expanded && (
        <div className="effects-folder-children">
          {node.children.map((ch) => (
            <CatalogFolderBranch
              key={ch.id}
              node={ch}
              depth={depth + 1}
              autoExpandRoot={autoExpandRoot}
              forceExpand={forceExpand}
              expandedFolders={expandedFolders}
              onToggleFolder={onToggleFolder}
              selectedKeySet={selectedKeySet}
              favoriteEffects={favoriteEffects}
              applying={applying}
              bricksEnabled={bricksEnabled}
              onDragStartEntry={onDragStartEntry}
              onDragEnd={onDragEnd}
              onToggleSelect={onToggleSelect}
              onToggleFavorite={onToggleFavorite}
              onApplySingle={onApplySingle}
            />
          ))}
          {node.entries.length > 0 && (
            <div className="effects-list" style={{ paddingLeft: `${12 + depth * 12}px`, marginTop: 4, marginBottom: 4 }}>
              {node.entries.map((item) => (
                <CatalogEffectRow
                  key={item.key}
                  item={item}
                  selected={selectedKeySet.has(item.key)}
                  isFavorite={favoriteEffects.has(item.key)}
                  applying={applying}
                  bricksEnabled={bricksEnabled}
                  onDragStart={(e) => onDragStartEntry(e, item)}
                  onDragEnd={onDragEnd}
                  onToggleSelect={() => onToggleSelect(item.key)}
                  onToggleFavorite={() => onToggleFavorite(item.key)}
                  onApplySingle={() => onApplySingle(item)}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

interface BatchSelectionBarProps {
  count: number;
  unitLabel: string;
  orderSummary: string;
  presetName: string;
  savePlaceholder: string;
  saveLabel: string;
  applying: boolean;
  bricksEnabled?: boolean;
  onDragStart?: (e: React.DragEvent) => void;
  onDragEnd?: () => void;
  onPresetNameChange: (val: string) => void;
  onApplySelected: () => void;
  onClearSelection: () => void;
  onSaveStack: (e: React.FormEvent) => void;
}

const BatchSelectionBar: React.FC<BatchSelectionBarProps> = ({
  count,
  unitLabel,
  orderSummary,
  presetName,
  savePlaceholder,
  saveLabel,
  applying,
  bricksEnabled,
  onDragStart,
  onDragEnd,
  onPresetNameChange,
  onApplySelected,
  onClearSelection,
  onSaveStack,
}) => (
  <div className="effects-batch-bar">
    <div className="curves-section-head">
      <span style={{ fontWeight: 600, fontSize: 11 }}>
        {count} {unitLabel} selecionado(s)
      </span>
      {bricksEnabled && onDragStart && (
        <span
          className="effects-drag-handle"
          draggable={!applying}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          title="Arraste todos os selecionados para um clipe na timeline"
        >
          <GripVertical size={11} />
          <span>Arrastar ({count})</span>
        </span>
      )}
    </div>
    <div className="effects-row-sub" title={orderSummary}>
      {orderSummary}
    </div>
    <form className="effects-batch-actions" onSubmit={onSaveStack}>
      <button
        type="button"
        className="curves-apply-btn"
        disabled={applying}
        style={{ flex: '0 0 auto', padding: '0 10px', height: 26 }}
        onClick={onApplySelected}
      >
        <Sparkles size={11} />
        <span>Aplicar ({count})</span>
      </button>
      <button
        type="button"
        className="btn-secondary"
        style={{ flex: '0 0 auto', height: 26, padding: '0 8px' }}
        title="Desmarcar todos os selecionados"
        onClick={onClearSelection}
      >
        <X size={11} />
        <span>Desmarcar</span>
      </button>
      <input
        type="text"
        className="prop-input"
        style={{ flex: 1, minWidth: 110, height: 26 }}
        value={presetName}
        placeholder={savePlaceholder}
        onChange={(e) => onPresetNameChange(e.target.value)}
      />
      <button
        type="submit"
        className="btn-secondary"
        style={{ flex: '0 0 auto', height: 26, padding: '0 8px' }}
        disabled={!presetName.trim()}
      >
        <BookmarkPlus size={12} />
        <span>{saveLabel}</span>
      </button>
    </form>
  </div>
);
