import React, { useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  GripVertical,
  Layers,
  List,
  Pin,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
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
import { createConciergeSearcher } from '../../shared/conciergeSearch';
import type {
  EffectPresetComponentSnapshot,
  EffectStackPreset,
  InstalledEffectCategory,
  TransitionPlacement,
} from '../../shared/types';
import { useAlbertStore } from '../state/useAlbertStore';
import {
  ALBERT_EFFECT_DND_MIME,
  clearInternalEffectDrag,
  getActiveInternalEffectDrag,
  setActiveInternalEffectDrag,
  type EffectDragPayload,
} from '../workspace/effectDragBridge';

export type EffectsSubView = 'presets' | 'catalog';
type KindFilter = 'all' | InstalledEffectCategory | 'favorites';

export interface EffectsPanelProps {
  initialSubView?: EffectsSubView;
  /** Callback to focus or open Effect Controls side-by-side inside the workspace stack. */
  onOpenControls?: () => void;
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
    presets,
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

export const EffectsPanel: React.FC<EffectsPanelProps> = ({
  initialSubView = 'presets',
  onOpenControls,
}) => {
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
  const setEffectFolderExpanded = useAlbertStore((s) => s.setEffectFolderExpanded);
  const setEffectFoldersExpandedBatch = useAlbertStore((s) => s.setEffectFoldersExpandedBatch);
  const saveCatalogEffectsPreset = useAlbertStore((s) => s.saveCatalogEffectsPreset);
  const applyEffectStackPreset = useAlbertStore((s) => s.applyEffectStackPreset);
  const deleteEffectPreset = useAlbertStore((s) => s.deleteEffectPreset);
  const toggleFavoriteEffect = useAlbertStore((s) => s.toggleFavoriteEffect);
  const openValetSlotEditor = useAlbertStore((s) => s.openValetSlotEditor);
  const importPrfpsetFile = useAlbertStore((s) => s.importPrfpsetFile);
  const bricksEnabled = useAlbertStore((s) => s.config.bricksEnabled);
  const transitionEdge = useAlbertStore((s) => s.transitionEdge);
  const setTransitionEdge = useAlbertStore((s) => s.setTransitionEdge);
  const prepareEffectBricksDrag = useAlbertStore((s) => s.prepareEffectBricksDrag);
  const finishEffectBricksDrop = useAlbertStore((s) => s.finishEffectBricksDrop);
  const setActiveTab = useAlbertStore((s) => s.setActiveTab);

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

  const catalogSearcher = useMemo(
    () =>
      createConciergeSearcher(
        allCatalog.map((entry) => ({
          id: entry.key,
          name: entry.name,
          extra: `${entry.vendor} ${entry.folderLabel}`,
          category: entry.kind,
          meta: entry,
        })),
      ),
    [allCatalog],
  );

  const filteredCatalog = useMemo(() => {
    const q = catalogQuery.trim();
    if (!q) {
      return allCatalog.filter((entry) => {
        if (kindFilter === 'favorites') {
          if (!favoriteEffects.has(entry.key)) return false;
        } else if (kindFilter !== 'all' && entry.kind !== kindFilter) {
          return false;
        }
        if (vendorFilter !== 'all' && entry.vendor !== vendorFilter) return false;
        return true;
      });
    }
    return catalogSearcher
      .search(q, {
        filterKey: `${kindFilter}:${vendorFilter}`,
        favoriteIds: favoriteEffects,
        limit: 500,
        predicate: (item) => {
          const entry = item.meta;
          if (kindFilter === 'favorites' && !favoriteEffects.has(entry.key)) return false;
          if (kindFilter !== 'favorites' && kindFilter !== 'all' && entry.kind !== kindFilter) {
            return false;
          }
          if (vendorFilter !== 'all' && entry.vendor !== vendorFilter) return false;
          return true;
        },
      })
      .map((h) => h.item.meta);
  }, [allCatalog, catalogSearcher, kindFilter, vendorFilter, catalogQuery, favoriteEffects]);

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

  const presetSearcher = useMemo(
    () =>
      createConciergeSearcher(
        combinedPresets.map((p) => ({
          id: p.id,
          name: p.name,
          extra: `${p.folderPath} ${p.components.map((c) => `${c.displayName} ${c.matchName}`).join(' ')}`,
          category: p.source,
          meta: p,
        })),
      ),
    [combinedPresets],
  );

  const filteredPresets = useMemo(() => {
    const q = presetQuery.trim();
    if (!q) {
      return combinedPresets.filter((p) => {
        if (presetSourceFilter !== 'all' && p.source !== presetSourceFilter) return false;
        if (presetFolderFilter !== 'all' && p.folderPath !== presetFolderFilter) return false;
        return true;
      });
    }
    return presetSearcher
      .search(q, {
        filterKey: `${presetSourceFilter}:${presetFolderFilter}`,
        limit: 400,
        predicate: (item) => {
          const p = item.meta;
          if (presetSourceFilter !== 'all' && p.source !== presetSourceFilter) return false;
          if (presetFolderFilter !== 'all' && p.folderPath !== presetFolderFilter) return false;
          return true;
        },
      })
      .map((h) => h.item.meta);
  }, [combinedPresets, presetSearcher, presetSourceFilter, presetFolderFilter, presetQuery]);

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

  const activeDragRef = useRef<{ payload: EffectDragPayload; tempBricksPath: string | null } | null>(null);
  const dragGhostRef = useRef<HTMLDivElement | null>(null);

  const handlePinPresetToValet = (preset: EffectStackPreset) => {
    const firstAnchor = preset.components[0]?.anchorType;
    const anchorType: 'in' | 'out' | 'scale' =
      firstAnchor === 2 ? 'out' : firstAnchor === 0 ? 'scale' : 'in';
    openValetSlotEditor({
      prefillSlot: {
        label: preset.name.slice(0, 18),
        iconType: 'lucide',
        iconValue: 'Sparkles',
        action:
          preset.source === 'albert'
            ? { kind: 'plate', plateId: preset.id }
            : {
                kind: 'prfpset',
                presetId: preset.id,
                presetPath: preset.sourceFile ?? '',
                presetName: preset.name,
                anchorType,
                curveMode: 'baked',
              },
      },
    });
  };

  const handleEffectDragStart = (e: React.DragEvent, payload: EffectDragPayload) => {
    e.stopPropagation();
    if (applyingEffects) {
      e.preventDefault();
      return;
    }
    setActiveInternalEffectDrag(payload);
    if (e.dataTransfer?.setData) {
      try {
        e.dataTransfer.setData(
          ALBERT_EFFECT_DND_MIME,
          JSON.stringify({
            payloadKind: payload.payloadKind,
            label: payload.label,
            hasVideo: payload.hasVideo,
            hasAudio: payload.hasAudio,
            effects: payload.effects,
            components: payload.components,
          }),
        );
      } catch {
        // Ignore MIME write quirks
      }
      e.dataTransfer.effectAllowed = 'copy';
      e.dataTransfer.dropEffect = 'copy';
    }
    const bricksPath = bricksEnabled
      ? prepareEffectBricksDrag({
          label: payload.label,
          hasVideo: payload.hasVideo,
          hasAudio: payload.hasAudio,
        })
      : null;
    if (bricksPath && e.dataTransfer?.setData) {
      e.dataTransfer.setData('com.adobe.cep.dnd.file.0', bricksPath);
    }
    activeDragRef.current = { payload, tempBricksPath: bricksPath };
    if (dragGhostRef.current && e.dataTransfer?.setDragImage) {
      dragGhostRef.current.textContent = payload.label;
      e.dataTransfer.setDragImage(dragGhostRef.current, 10, 10);
    }
  };

  const handleEffectDragEnd = () => {
    const current = activeDragRef.current;
    activeDragRef.current = null;
    const internalState = getActiveInternalEffectDrag();
    clearInternalEffectDrag();
    if (!current) return;
    const droppedInsideAlbert = Boolean(internalState?.droppedInsideAlbert);
    if (!droppedInsideAlbert && !current.tempBricksPath) return;
    void finishEffectBricksDrop({
      payloadKind: current.payload.payloadKind,
      label: current.payload.label,
      effects: current.payload.effects,
      components: current.payload.components,
      tempBricksPath: current.tempBricksPath,
      droppedInsideAlbert,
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

  const handleRefreshAll = async () => {
    await refreshEffectsCatalog();
    await refreshClipEffects();
    refreshEffectPresets();
  };

  return (
    <div className="effects-container">
      <div ref={dragGhostRef} className="effects-drag-ghost" aria-hidden="true" />
      {/* Top Toolbar */}
      <div className="edit-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <Wand2 size={14} color="#3d8bff" />
          <strong style={{ fontSize: 12, whiteSpace: 'nowrap' }}>Effects &amp; Plug-ins</strong>
          {clipEffectsState?.clipName && (
            <span className="curves-pill">{clipEffectsState.clipName}</span>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <button
            type="button"
            className="icon-btn"
            title="Abrir painel Effect Controls ao lado"
            onClick={() => (onOpenControls ? onOpenControls() : setActiveTab('controls'))}
          >
            <SlidersHorizontal size={12} />
            <span className="ec-toolbar-btn-label">Controls</span>
          </button>
          <button
            type="button"
            className="icon-btn"
            title="Importar arquivo .prfpset adicional"
            onClick={() => void importPrfpsetFile()}
          >
            <FolderOpen size={12} />
            <span className="ec-toolbar-btn-label">Importar .prfpset</span>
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

      {/* SUBVIEW 2: PRESETS (User .prfpset from Premiere + Albert Plates) */}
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
                  ['albert', `Plates (${albertEffectPresets.length})`],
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
              savePlaceholder="Nome do Plate..."
              saveLabel="Salvar Plate"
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
                : 'Marque múltiplos presets abaixo para aplicar em lote ou salvar como Plate.'}
            </div>
          )}

          <div className="effects-scroll">
            {filteredPresets.length === 0 ? (
              <div className="empty-state">
                <div style={{ fontWeight: 600 }}>Nenhum preset encontrado</div>
                <div style={{ fontSize: 11 }}>
                  Marque múltiplos presets ou efeitos em <strong>Efeitos</strong>/<strong>Effect Controls</strong> para criar um Plate, ou clique em <strong>Importar .prfpset</strong>.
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
                              onPinToValet={() => handlePinPresetToValet(preset)}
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
                      onPinToValet={() => handlePinPresetToValet(preset)}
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
  onPinToValet: () => void;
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
  onPinToValet,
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
      draggable={!applying}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      title={
        bricksEnabled
          ? 'Arraste para um clipe na timeline ou para o painel Effect Controls ao lado'
          : 'Arraste para o painel Effect Controls ao lado ou clique em Aplicar'
      }
    >
      <span className="effects-row-grip" aria-hidden="true">
        <GripVertical size={11} />
      </span>
      <label
        className="effects-catalog-check"
        title="Selecionar para aplicar em lote ou salvar como Plate"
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
            {preset.source === 'albert' ? 'Plate' : '.prfpset'}
          </span>
          {hasTransition && (
            <span className="effects-source-badge transition">Transição</span>
          )}
          {preset.maskLostEffects && preset.maskLostEffects.length > 0 && (
            <span
              className="effects-source-badge mask-warn"
              title={`Máscaras paramétricas não são restauradas pelo Premiere (${preset.maskLostEffects.join(', ')})`}
            >
              Sem máscara
            </span>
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
        <button
          type="button"
          className="icon-btn"
          title="Fixar no Valet"
          aria-label={`Fixar ${preset.name} no Valet`}
          onClick={onPinToValet}
        >
          <Pin size={11} />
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
    draggable={!applying}
    onDragStart={onDragStart}
    onDragEnd={onDragEnd}
    title={
      bricksEnabled
        ? 'Arraste para um clipe na timeline ou para o painel Effect Controls ao lado'
        : 'Arraste para o painel Effect Controls ao lado ou clique para selecionar'
    }
  >
    <span className="effects-row-grip" aria-hidden="true">
      <GripVertical size={11} />
    </span>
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
      {onDragStart && (
        <span
          className="effects-drag-handle"
          draggable={!applying}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          title="Arraste todos os selecionados para a timeline ou para o Effect Controls ao lado"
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
