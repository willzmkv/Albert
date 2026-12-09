import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeftRight,
  AudioLines,
  Bookmark,
  BookmarkPlus,
  ChevronDown,
  ChevronRight,
  Film,
  Folder,
  FolderOpen,
  GripVertical,
  Layers,
  List,
  Pin,
  Play,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  buildCatalogFolderTree,
  flattenCatalogEffects,
  isTransitionPresetWithParams,
  type CatalogEffectEntry,
  type CatalogFolderNode,
} from '../../shared/effectsUtils';
import { createConciergeSearcher } from '../../shared/conciergeSearch';
import type {
  AlbertLanguage,
  EffectStackPreset,
  InstalledEffectCategory,
  TransitionPlacement,
  TrayItem,
} from '../../shared/types';
import { useAlbertStore } from '../state/useAlbertStore';
import { usePanelState } from '../state/usePanelState';
import {
  ALBERT_EFFECT_DND_MIME,
  clearInternalEffectDrag,
  getActiveInternalEffectDrag,
  setActiveInternalEffectDrag,
  type EffectDragPayload,
} from '../workspace/effectDragBridge';
import { pickLocale, useI18n } from '../useI18n';
import { PmSelect } from './PremiereMenu';
import { TraysSubView } from './TraysSubView';

export type EffectsSubView = 'presets' | 'catalog' | 'plates' | 'trays';
type KindFilter = 'all' | InstalledEffectCategory | 'favorites';

const VIRTUAL_FAVORITES_PATH = '__virtual__/favorites';
const VIRTUAL_PLATES_PATH = '__virtual__/plates';
const VIRTUAL_PRESETS_PATH = '__virtual__/presets';
const VIRTUAL_TRAYS_PATH = '__virtual__/trays';
const PINNED_EXPANSION_PREFIX = '__pinned__:';
const EMPTY_PINNED_FOLDERS: string[] = [];

function indexCatalogNodesByPath(
  nodes: CatalogFolderNode[],
  out: Map<string, CatalogFolderNode> = new Map(),
): Map<string, CatalogFolderNode> {
  for (const node of nodes) {
    out.set(node.path, node);
    if (node.children.length > 0) {
      indexCatalogNodesByPath(node.children, out);
    }
  }
  return out;
}

function formatFolderParentHint(folderPath: string): string | undefined {
  const idx = folderPath.lastIndexOf('/');
  if (idx <= 0) return undefined;
  return folderPath.slice(0, idx).replace(/\//g, ' / ');
}

function sortByPinnedOrder<T>(
  items: T[],
  getKey: (item: T) => string,
  pinnedOrderMap: ReadonlyMap<string, number>,
): T[] {
  if (pinnedOrderMap.size === 0 || items.length <= 1) return items;
  return [...items].sort((a, b) => {
    const aIdx = pinnedOrderMap.get(getKey(a));
    const bIdx = pinnedOrderMap.get(getKey(b));
    if (aIdx === undefined && bIdx === undefined) return 0;
    if (aIdx === undefined) return 1;
    if (bIdx === undefined) return -1;
    return aIdx - bIdx;
  });
}

function groupPresetsByFolderList(
  items: EffectStackPreset[],
  fallbackLabel: string,
): Array<[string, EffectStackPreset[]]> {
  const map = new Map<string, EffectStackPreset[]>();
  for (const p of items) {
    const folder = p.folderPath || fallbackLabel;
    const arr = map.get(folder) ?? [];
    arr.push(p);
    map.set(folder, arr);
  }
  return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
}

export interface EffectsPanelProps {
  initialSubView?: EffectsSubView;
  /** Callback to focus or open Effect Controls side-by-side inside the workspace stack. */
  onOpenControls?: () => void;
}

function buildCatalogDragPayload(entries: CatalogEffectEntry[], lang?: AlbertLanguage): EffectDragPayload {
  const hasAudio = entries.some((e) => e.kind === 'audioEffect' || e.kind === 'audioTransition');
  const hasVideo = entries.some((e) => e.kind === 'videoEffect' || e.kind === 'videoTransition') || !hasAudio;
  return {
    payloadKind: 'catalog',
    label:
      entries.length === 1
        ? entries[0].name
        : pickLocale(lang, `${entries.length} effects`, `${entries.length} efeitos`),
    hasVideo,
    hasAudio,
    effects: entries.map((e) => ({ effectName: e.name, effectKind: e.kind })),
  };
}

function buildPresetDragPayload(presets: EffectStackPreset[], lang?: AlbertLanguage): EffectDragPayload {
  const components = presets.flatMap((p) => p.components);
  const hasAudio = components.some((c) => c.mediaType === 'audio');
  const hasVideo = components.some((c) => c.mediaType !== 'audio') || !hasAudio;
  return {
    payloadKind: 'preset',
    label:
      presets.length === 1
        ? presets[0].name
        : pickLocale(lang, `${presets.length} presets`, `${presets.length} presets`),
    hasVideo,
    hasAudio,
    components,
    presets,
  };
}

const TRANSITION_EDGE_OPTIONS: ReadonlyArray<{
  id: TransitionPlacement;
  labelEn: string;
  labelPt: string;
  titleEn: string;
  titlePt: string;
}> = [
  {
    id: 'auto',
    labelEn: 'Auto',
    labelPt: 'Auto',
    titleEn: 'Detects from preset name (In/Out) or applies at clip start',
    titlePt: 'Detecta pelo nome do preset (In/Out) ou aplica no início',
  },
  {
    id: 'start',
    labelEn: 'Start',
    labelPt: 'Início',
    titleEn: 'Applies transitions to clip start (in)',
    titlePt: 'Aplica transições na entrada (início) do clipe',
  },
  {
    id: 'end',
    labelEn: 'End',
    labelPt: 'Fim',
    titleEn: 'Applies transitions to clip end (out)',
    titlePt: 'Aplica transições na saída (fim) do clipe',
  },
  {
    id: 'both',
    labelEn: 'In + Out',
    labelPt: 'In + Fim',
    titleEn: 'Applies transitions to both start and end of clip',
    titlePt: 'Aplica transições na entrada e na saída do clipe',
  },
];

function renderCatalogLeafIcon(kind: InstalledEffectCategory): React.ReactNode {
  if (kind === 'videoTransition' || kind === 'audioTransition') {
    return <ArrowLeftRight size={12} className="effects-leaf-icon" />;
  }
  if (kind === 'audioEffect') {
    return <AudioLines size={12} className="effects-leaf-icon" />;
  }
  return <Film size={12} className="effects-leaf-icon" />;
}

export const EffectsPanel: React.FC<EffectsPanelProps> = ({
  initialSubView = 'catalog',
  onOpenControls,
}) => {
  const { lang, isPt, tx } = useI18n();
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
  const saveMultiEffectPreset = useAlbertStore((s) => s.saveMultiEffectPreset);
  const setEffectFolderExpanded = useAlbertStore((s) => s.setEffectFolderExpanded);
  const setEffectFoldersExpandedBatch = useAlbertStore((s) => s.setEffectFoldersExpandedBatch);
  const saveCatalogEffectsPreset = useAlbertStore((s) => s.saveCatalogEffectsPreset);
  const applyEffectStackPreset = useAlbertStore((s) => s.applyEffectStackPreset);
  const deleteEffectPreset = useAlbertStore((s) => s.deleteEffectPreset);
  const toggleFavoriteEffect = useAlbertStore((s) => s.toggleFavoriteEffect);
  const pinnedEffectFoldersRaw = useAlbertStore((s) => s.config.pinnedEffectFolders);
  const togglePinnedEffectFolder = useAlbertStore((s) => s.togglePinnedEffectFolder);
  const openValetSlotEditor = useAlbertStore((s) => s.openValetSlotEditor);
  const importPrfpsetFile = useAlbertStore((s) => s.importPrfpsetFile);
  const bricksEnabled = useAlbertStore((s) => s.config.bricksEnabled);
  const pinnedEffectFolders = pinnedEffectFoldersRaw ?? EMPTY_PINNED_FOLDERS;
  const pinnedFolderOrderMap = useMemo(() => {
    const map = new Map<string, number>();
    pinnedEffectFolders.forEach((p, idx) => map.set(p, idx));
    return map;
  }, [pinnedEffectFolders]);
  const transitionEdge = useAlbertStore((s) => s.transitionEdge);
  const setTransitionEdge = useAlbertStore((s) => s.setTransitionEdge);
  const prepareEffectBricksDrag = useAlbertStore((s) => s.prepareEffectBricksDrag);
  const finishEffectBricksDrop = useAlbertStore((s) => s.finishEffectBricksDrop);
  const setActiveTab = useAlbertStore((s) => s.setActiveTab);
  const traysItems = useAlbertStore((s) => s.traysItems);
  const refreshTrays = useAlbertStore((s) => s.refreshTrays);
  const insertTrayItem = useAlbertStore((s) => s.insertTrayItem);
  const prepareTrayBricksDrag = useAlbertStore((s) => s.prepareTrayBricksDrag);
  const finishTrayBricksDrop = useAlbertStore((s) => s.finishTrayBricksDrop);

  const [subView, setSubView] = useState<EffectsSubView>(initialSubView);
  const didInitialTraysSyncRef = useRef(false);

  useEffect(() => {
    if (subView === 'trays' || (!didInitialTraysSyncRef.current && traysItems.length === 0)) {
      didInitialTraysSyncRef.current = true;
      void refreshTrays();
    }
  }, [subView, traysItems.length, refreshTrays]);

  const [filterDrawerOpen, setFilterDrawerOpen] = usePanelState('fx.filterDrawerOpen', false);
  const [searchQuery, setSearchQuery] = usePanelState('fx.searchQuery', '');

  const [catalogViewMode, setCatalogViewMode] = usePanelState<'tree' | 'flat'>('fx.catalogViewMode', 'tree');
  const [kindFilter, setKindFilter] = usePanelState<KindFilter>('fx.kindFilter', 'all');
  const [vendorFilter, setVendorFilter] = usePanelState<string>('fx.vendorFilter', 'all');
  const [visibleLimit, setVisibleLimit] = useState<number>(120);
  const [catalogPresetName, setCatalogPresetName] = useState<string>('');

  const [presetSourceFilter, setPresetSourceFilter] = usePanelState<'all' | 'albert' | 'prfpset'>(
    'fx.presetSourceFilter',
    'all',
  );
  const [presetFolderFilter, setPresetFolderFilter] = usePanelState<string>('fx.presetFolderFilter', 'all');
  const [plateFolderFilter, setPlateFolderFilter] = usePanelState<string>('fx.plateFolderFilter', 'all');
  const [presetLimit, setPresetLimit] = useState<number>(120);
  const [presetViewMode, setPresetViewMode] = usePanelState<'flat' | 'tree'>('fx.presetViewMode', 'flat');
  const [expandedPresetFolders, setExpandedPresetFolders] = usePanelState<Record<string, boolean>>(
    'fx.expandedPresetFolders',
    {},
  );
  const [presetStackName, setPresetStackName] = useState<string>('');

  const [quickSaveOpen, setQuickSaveOpen] = useState(false);
  const [quickSaveName, setQuickSaveName] = useState('');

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
    const q = searchQuery.trim();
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
  }, [allCatalog, catalogSearcher, kindFilter, vendorFilter, searchQuery, favoriteEffects]);

  const favoriteCatalogItems = useMemo(() => {
    const q = searchQuery.trim();
    if (!q) {
      return allCatalog.filter((entry) => {
        if (!favoriteEffects.has(entry.key)) return false;
        if (kindFilter !== 'all' && kindFilter !== 'favorites' && entry.kind !== kindFilter) {
          return false;
        }
        if (vendorFilter !== 'all' && entry.vendor !== vendorFilter) return false;
        return true;
      });
    }
    return filteredCatalog.filter((entry) => favoriteEffects.has(entry.key));
  }, [allCatalog, favoriteEffects, kindFilter, vendorFilter, searchQuery, filteredCatalog]);

  const catalogTree = useMemo(() => buildCatalogFolderTree(filteredCatalog), [filteredCatalog]);

  const forceExpandFolders =
    searchQuery.trim().length > 0 ||
    kindFilter === 'favorites' ||
    (vendorFilter !== 'all' && filteredCatalog.length <= 120);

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
    for (const p of combinedPresets) set.add(p.folderPath || tx('Other', 'Outros'));
    return ['all', ...Array.from(set).sort((a, b) => a.localeCompare(b))];
  }, [combinedPresets, tx]);

  const plateFolders = useMemo(() => {
    const set = new Set<string>();
    for (const p of albertEffectPresets) set.add(p.folderPath || 'Plates');
    return ['all', ...Array.from(set).sort((a, b) => a.localeCompare(b))];
  }, [albertEffectPresets]);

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
    const q = searchQuery.trim();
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
  }, [combinedPresets, presetSearcher, presetSourceFilter, presetFolderFilter, searchQuery]);

  const filteredPlates = useMemo(() => {
    const q = searchQuery.trim();
    if (!q) {
      return albertEffectPresets.filter((p) => {
        if (plateFolderFilter !== 'all' && (p.folderPath || 'Plates') !== plateFolderFilter) {
          return false;
        }
        return true;
      });
    }
    return presetSearcher
      .search(q, {
        filterKey: `albert:${plateFolderFilter}`,
        limit: 400,
        predicate: (item) => {
          const p = item.meta;
          if (p.source !== 'albert') return false;
          if (plateFolderFilter !== 'all' && (p.folderPath || 'Plates') !== plateFolderFilter) {
            return false;
          }
          return true;
        },
      })
      .map((h) => h.item.meta);
  }, [albertEffectPresets, presetSearcher, plateFolderFilter, searchQuery]);

  const otherFolderLabel = tx('Other', 'Outros');
  const groupedPresetsByFolder = useMemo(
    () => groupPresetsByFolderList(filteredPresets, otherFolderLabel),
    [filteredPresets, otherFolderLabel],
  );
  const groupedPlatesByFolder = useMemo(
    () => groupPresetsByFolderList(filteredPlates, 'Plates'),
    [filteredPlates],
  );

  const filteredTraysForTree = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return traysItems;
    return traysItems.filter(
      (tray) =>
        tray.name.toLowerCase().includes(q) ||
        tray.folder.toLowerCase().includes(q) ||
        tray.clips.some((c) => c.clipName.toLowerCase().includes(q)),
    );
  }, [traysItems, searchQuery]);

  const handleExpandCollapseAllFolders = (expand: boolean) => {
    const patch: Record<string, boolean> = {
      [VIRTUAL_FAVORITES_PATH]: expand,
      [VIRTUAL_PLATES_PATH]: expand,
      [VIRTUAL_PRESETS_PATH]: expand,
      [VIRTUAL_TRAYS_PATH]: expand,
    };
    const collect = (nodes: CatalogFolderNode[]) => {
      for (const n of nodes) {
        patch[n.path] = expand;
        if (n.children.length > 0) collect(n.children);
      }
    };
    collect(catalogTree);
    for (const pinnedPath of pinnedEffectFolders) {
      patch[`${PINNED_EXPANSION_PREFIX}${pinnedPath}`] = expand;
    }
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

  const handleSavePresetsStack = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!presetStackName.trim() || selectedPresetItems.length === 0) return;
    const ok = await saveCombinedPresetsAsStack(presetStackName, selectedPresetItems);
    if (ok) {
      setPresetStackName('');
    }
  };

  const handleQuickSaveClipEffects = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = quickSaveName.trim();
    if (!clean) return;
    const allComps = clipEffectsState?.components ?? [];
    const nonIntrinsic = allComps.filter((c) => !c.isIntrinsic);
    const targetComps = nonIntrinsic.length > 0 ? nonIntrinsic : allComps;
    const indices = targetComps.map((c) => c.componentIndex);
    const ok = await saveMultiEffectPreset(clean, indices);
    if (ok) {
      setQuickSaveName('');
      setQuickSaveOpen(false);
    }
  };

  const activeDragRef = useRef<{ payload: EffectDragPayload; tempBricksPath: string | null } | null>(null);
  const activeTrayDragRef = useRef<{
    tray: TrayItem;
    tempBricksPath: string | null;
    droppedInsideAlbert: boolean;
  } | null>(null);
  const dragGhostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleDocumentDrop = () => {
      if (activeTrayDragRef.current) {
        activeTrayDragRef.current.droppedInsideAlbert = true;
      }
    };
    document.addEventListener('drop', handleDocumentDrop, true);
    return () => {
      document.removeEventListener('drop', handleDocumentDrop, true);
      const pending = activeTrayDragRef.current;
      activeTrayDragRef.current = null;
      if (pending?.tempBricksPath) {
        void finishTrayBricksDrop({
          tray: pending.tray,
          tempBricksPath: pending.tempBricksPath,
          droppedInsideAlbert: true,
        }).catch(() => {});
      }
    };
  }, [finishTrayBricksDrop]);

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

  const handleTrayDragStart = (e: React.DragEvent, tray: TrayItem) => {
    e.stopPropagation();
    if (!bricksEnabled || applyingEffects) {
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
    activeTrayDragRef.current = {
      tray,
      tempBricksPath,
      droppedInsideAlbert: false,
    };
  };

  const handleTrayDragEnd = () => {
    const current = activeTrayDragRef.current;
    activeTrayDragRef.current = null;
    if (!current) return;
    void finishTrayBricksDrop({
      tray: current.tray,
      tempBricksPath: current.tempBricksPath,
      droppedInsideAlbert: current.droppedInsideAlbert,
    }).catch(() => {});
  };

  const getCatalogRowDragPayload = (entry: CatalogEffectEntry): EffectDragPayload =>
    selectedCatalogEntries.length > 1 && selectedCatalogKeySet.has(entry.key)
      ? buildCatalogDragPayload(selectedCatalogEntries, lang)
      : buildCatalogDragPayload([entry], lang);

  const getPresetRowDragPayload = (preset: EffectStackPreset): EffectDragPayload =>
    selectedPresetItems.length > 1 && selectedPresetIdSet.has(preset.id)
      ? buildPresetDragPayload(selectedPresetItems, lang)
      : buildPresetDragPayload([preset], lang);

  const handleRefreshAll = async () => {
    await refreshEffectsCatalog();
    await refreshClipEffects();
    refreshEffectPresets();
    await refreshTrays();
  };

  const hasNonDefaultFilter =
    kindFilter !== 'all' ||
    vendorFilter !== 'all' ||
    transitionEdge !== 'auto' ||
    presetSourceFilter !== 'all' ||
    presetFolderFilter !== 'all' ||
    plateFolderFilter !== 'all';

  const isTreeMode = subView === 'catalog' ? catalogViewMode === 'tree' : presetViewMode === 'tree';
  const hasSearchQuery = searchQuery.trim().length > 0;

  const favExpanded = forceExpandFolders || Boolean(expandedEffectFolders[VIRTUAL_FAVORITES_PATH]);
  const platesFolderExpanded = hasSearchQuery || Boolean(expandedEffectFolders[VIRTUAL_PLATES_PATH]);
  const presetsFolderExpanded = hasSearchQuery || Boolean(expandedEffectFolders[VIRTUAL_PRESETS_PATH]);
  const traysFolderExpanded = hasSearchQuery || Boolean(expandedEffectFolders[VIRTUAL_TRAYS_PATH]);

  const showVirtualFavorites =
    kindFilter === 'all' || kindFilter === 'favorites'
      ? !hasSearchQuery || favoriteCatalogItems.length > 0
      : favoriteCatalogItems.length > 0;
  const showVirtualPlates =
    (kindFilter === 'all') && (!hasSearchQuery || filteredPlates.length > 0);
  const showVirtualPresets =
    (kindFilter === 'all') && (!hasSearchQuery || filteredPresets.length > 0);
  const showVirtualTrays =
    (kindFilter === 'all') && (!hasSearchQuery || filteredTraysForTree.length > 0);

  const catalogEmptyInTree =
    filteredCatalog.length === 0 &&
    (!showVirtualFavorites || favoriteCatalogItems.length === 0) &&
    (!showVirtualPlates || filteredPlates.length === 0) &&
    (!showVirtualPresets || filteredPresets.length === 0) &&
    (!showVirtualTrays || filteredTraysForTree.length === 0);

  const sortedGroupedPresetsByFolder = useMemo(
    () =>
      sortByPinnedOrder(
        groupedPresetsByFolder,
        ([folderName]) => `${VIRTUAL_PRESETS_PATH}/${folderName}`,
        pinnedFolderOrderMap,
      ),
    [groupedPresetsByFolder, pinnedFolderOrderMap],
  );

  const sortedGroupedPlatesByFolder = useMemo(
    () =>
      sortByPinnedOrder(
        groupedPlatesByFolder,
        ([folderName]) => `${VIRTUAL_PLATES_PATH}/${folderName}`,
        pinnedFolderOrderMap,
      ),
    [groupedPlatesByFolder, pinnedFolderOrderMap],
  );

  const catalogNodesByPath = useMemo(() => indexCatalogNodesByPath(catalogTree), [catalogTree]);

  const pinnedTopEntries = useMemo(() => {
    if (pinnedEffectFolders.length === 0) return [];
    const presetGroupMap = new Map(sortedGroupedPresetsByFolder);
    const out: Array<
      | { kind: 'catalog'; path: string; node: CatalogFolderNode }
      | { kind: 'preset'; path: string; folderName: string; items: EffectStackPreset[] }
    > = [];
    for (const folderPath of pinnedEffectFolders) {
      const catNode = catalogNodesByPath.get(folderPath);
      if (catNode) {
        out.push({ kind: 'catalog', path: folderPath, node: catNode });
        continue;
      }
      if (showVirtualPresets && folderPath.startsWith(`${VIRTUAL_PRESETS_PATH}/`)) {
        const folderName = folderPath.slice(VIRTUAL_PRESETS_PATH.length + 1);
        const items = presetGroupMap.get(folderName);
        if (items) {
          out.push({ kind: 'preset', path: folderPath, folderName, items });
        }
      }
    }
    return out;
  }, [pinnedEffectFolders, catalogNodesByPath, showVirtualPresets, sortedGroupedPresetsByFolder]);

  // A search (or kind/vendor/folder filter) hides entries; the tab counts say how many of how many so a filter left on
  // from another tab is never mistaken for deleted items.
  const countLabel = (shown: number, total: number) => (shown === total ? String(total) : `${shown}/${total}`);
  const activeSearch = searchQuery.trim();
  const subViewCounts =
    subView === 'catalog'
      ? { shown: filteredCatalog.length, total: allCatalog.length }
      : subView === 'plates'
        ? { shown: filteredPlates.length, total: albertEffectPresets.length }
        : subView === 'presets'
          ? { shown: filteredPresets.length, total: combinedPresets.length }
          : null;

  return (
    <div className="effects-container">
      <div ref={dragGhostRef} className="effects-drag-ghost" aria-hidden="true" />

      {/* Minimalist Top Search + Icon Utility Bar */}
      {subView !== 'trays' && (
        <div className="effects-topbar">
          <div className="effects-search-box">
            <Search size={12} className="effects-search-icon" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setVisibleLimit(120);
                setPresetLimit(120);
              }}
              placeholder={
                subView === 'plates'
                  ? tx('Search Albert Plates...', 'Buscar Plates do Albert...')
                  : subView === 'presets'
                    ? tx('Search presets (.prfpset or Plate)...', 'Buscar presets (.prfpset ou Plate)...')
                    : tx('Search effects, plates, presets, trays...', 'Buscar efeitos, plates, presets, trays...')
              }
            />
            {searchQuery && (
              <button
                type="button"
                className="search-clear-btn"
                title={tx('Clear search', 'Limpar busca')}
                aria-label={tx('Clear search', 'Limpar busca')}
                onClick={() => setSearchQuery('')}
              >
                <X size={11} />
              </button>
            )}
          </div>

          <button
            type="button"
            className={`effects-icon-btn ${filterDrawerOpen ? 'active' : ''}`}
            title={tx('Filters & view options', 'Filtros e opções de visualização')}
            aria-label={tx('Filters', 'Filtros')}
            onClick={() => setFilterDrawerOpen((v) => !v)}
          >
            <SlidersHorizontal size={12} />
            {hasNonDefaultFilter && <span className="effects-filter-dot" aria-hidden="true" />}
          </button>

          <button
            type="button"
            className="effects-icon-btn"
            title={tx(
              'Reload Premiere effects, clips, and presets',
              'Recarregar efeitos do Premiere, clipes e presets',
            )}
            aria-label={tx('Reload effects', 'Recarregar efeitos')}
            onClick={() => void handleRefreshAll()}
          >
            <RefreshCw size={12} />
          </button>
        </div>
      )}

      {/* Minimalist Flat Premiere Sub-Tabs (4 equal columns) */}
      <div className="effects-subtabs">
        <button
          type="button"
          className={`effects-subtab-btn ${subView === 'catalog' ? 'active' : ''}`}
          onClick={() => setSubView('catalog')}
        >
          <Sparkles size={11} />
          <span>{tx('Effects', 'Efeitos')} ({countLabel(filteredCatalog.length, allCatalog.length)})</span>
        </button>
        <button
          type="button"
          className={`effects-subtab-btn ${subView === 'plates' ? 'active' : ''}`}
          onClick={() => setSubView('plates')}
        >
          <Bookmark size={11} />
          <span>Plates ({countLabel(filteredPlates.length, albertEffectPresets.length)})</span>
        </button>
        <button
          type="button"
          className={`effects-subtab-btn ${subView === 'presets' ? 'active' : ''}`}
          onClick={() => setSubView('presets')}
        >
          <Layers size={11} />
          <span>Presets ({countLabel(filteredPresets.length, combinedPresets.length)})</span>
        </button>
        <button
          type="button"
          className={`effects-subtab-btn ${subView === 'trays' ? 'active' : ''}`}
          onClick={() => {
            setSubView('trays');
            void refreshTrays();
          }}
        >
          <Archive size={11} />
          <span>Trays ({traysItems.length})</span>
        </button>
      </div>

      {activeSearch && subViewCounts && (
        <div className="effects-filter-note" role="status">
          <span>
            {tx(
              `Search "${activeSearch}" is showing ${subViewCounts.shown} of ${subViewCounts.total}`,
              `A busca "${activeSearch}" mostra ${subViewCounts.shown} de ${subViewCounts.total}`,
            )}
          </span>
          <button type="button" className="effects-filter-note-clear" onClick={() => setSearchQuery('')}>
            {tx('Show all', 'Mostrar todos')}
          </button>
        </div>
      )}

      {/* Collapsible Filter Drawer (Hidden by default) */}
      {filterDrawerOpen && subView !== 'trays' && (
        <div className="effects-filter-drawer">
          {subView === 'catalog' ? (
            <>
              <div className="chip-group">
                {(
                  [
                    ['all', tx('All', 'Todos')],
                    ['videoEffect', tx('Video', 'Vídeo')],
                    ['audioEffect', tx('Audio', 'Áudio')],
                    ['videoTransition', tx('Video Trans.', 'Trans. Vídeo')],
                    ['audioTransition', tx('Audio Trans.', 'Trans. Áudio')],
                    ['favorites', tx('★ Favorites', '★ Favoritos')],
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
                <PmSelect
                  className="prop-select"
                  style={{ flex: 1, minWidth: 0 }}
                  value={vendorFilter}
                  onChange={(e) => {
                    setVendorFilter(e.target.value);
                    setVisibleLimit(120);
                  }}
                >
                  <option value="all">
                    {tx(
                      `All packs / vendors (${allCatalog.length})`,
                      `Todos pacotes / fabricantes (${allCatalog.length})`,
                    )}
                  </option>
                  {vendorOptions
                    .filter((v) => v !== 'all')
                    .map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                </PmSelect>
                <div className="chip-group" style={{ flexShrink: 0 }}>
                  <button
                    type="button"
                    className={`chip-btn ${catalogViewMode === 'tree' ? 'active' : ''}`}
                    onClick={() => setCatalogViewMode('tree')}
                  >
                    <Folder size={10} style={{ verticalAlign: 'middle', marginRight: 3 }} />
                    {tx('Folders', 'Pastas')}
                  </button>
                  <button
                    type="button"
                    className={`chip-btn ${catalogViewMode === 'flat' ? 'active' : ''}`}
                    onClick={() => setCatalogViewMode('flat')}
                  >
                    <List size={10} style={{ verticalAlign: 'middle', marginRight: 3 }} />
                    {tx('List', 'Lista')}
                  </button>
                </div>
                {catalogViewMode === 'tree' && (
                  <div className="chip-group" style={{ flexShrink: 0 }}>
                    <button
                      type="button"
                      className="effects-icon-btn"
                      title={tx('Expand all folders', 'Expandir todas as pastas')}
                      onClick={() => handleExpandCollapseAllFolders(true)}
                    >
                      +
                    </button>
                    <button
                      type="button"
                      className="effects-icon-btn"
                      title={tx('Collapse all folders', 'Recolher todas as pastas')}
                      onClick={() => handleExpandCollapseAllFolders(false)}
                    >
                      -
                    </button>
                  </div>
                )}
              </div>
            </>
          ) : subView === 'plates' ? (
            <div className="effects-toolbar-row">
              <PmSelect
                className="prop-select"
                style={{ flex: 1, minWidth: 0 }}
                value={plateFolderFilter}
                onChange={(e) => setPlateFolderFilter(e.target.value)}
              >
                <option value="all">{tx('All Plate folders', 'Todas as pastas de Plates')}</option>
                {plateFolders
                  .filter((f) => f !== 'all')
                  .map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
              </PmSelect>
              <div className="chip-group" style={{ flexShrink: 0 }}>
                <button
                  type="button"
                  className={`chip-btn ${presetViewMode === 'tree' ? 'active' : ''}`}
                  onClick={() => setPresetViewMode('tree')}
                >
                  <Folder size={10} style={{ verticalAlign: 'middle', marginRight: 3 }} />
                  {tx('Folders', 'Pastas')}
                </button>
                <button
                  type="button"
                  className={`chip-btn ${presetViewMode === 'flat' ? 'active' : ''}`}
                  onClick={() => setPresetViewMode('flat')}
                >
                  <List size={10} style={{ verticalAlign: 'middle', marginRight: 3 }} />
                  {tx('List', 'Lista')}
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="chip-group">
                {(
                  [
                    ['all', tx(`All (${combinedPresets.length})`, `Todos (${combinedPresets.length})`)],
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
                <PmSelect
                  className="prop-select"
                  style={{ flex: 1, minWidth: 0 }}
                  value={presetFolderFilter}
                  onChange={(e) => setPresetFolderFilter(e.target.value)}
                >
                  <option value="all">{tx('All preset folders', 'Todas as pastas de presets')}</option>
                  {presetFolders
                    .filter((f) => f !== 'all')
                    .map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                </PmSelect>
                <div className="chip-group" style={{ flexShrink: 0 }}>
                  <button
                    type="button"
                    className={`chip-btn ${presetViewMode === 'tree' ? 'active' : ''}`}
                    onClick={() => setPresetViewMode('tree')}
                  >
                    <Folder size={10} style={{ verticalAlign: 'middle', marginRight: 3 }} />
                    {tx('Folders', 'Pastas')}
                  </button>
                  <button
                    type="button"
                    className={`chip-btn ${presetViewMode === 'flat' ? 'active' : ''}`}
                    onClick={() => setPresetViewMode('flat')}
                  >
                    <List size={10} style={{ verticalAlign: 'middle', marginRight: 3 }} />
                    {tx('List', 'Lista')}
                  </button>
                </div>
              </div>
            </>
          )}
          <TransitionEdgePicker value={transitionEdge} onChange={setTransitionEdge} />
        </div>
      )}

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

      {/* SUBVIEW 1: UNIFIED PREMIERE TREE / CATALOG */}
      {subView === 'catalog' && (
        <div className="effects-body">
          {selectedCatalogEntries.length > 0 && (
            <BatchSelectionBar
              count={selectedCatalogEntries.length}
              unitLabel={tx('effect(s)', 'efeito(s)')}
              orderSummary={tx(
                `Order: ${selectedCatalogEntries.map((e) => e.name).join(' + ')}`,
                `Ordem: ${selectedCatalogEntries.map((e) => e.name).join(' + ')}`,
              )}
              presetName={catalogPresetName}
              savePlaceholder={tx('Preset name...', 'Nome do preset...')}
              saveLabel={tx('Save', 'Salvar')}
              applying={applyingEffects}
              onDragStart={(e) => handleEffectDragStart(e, buildCatalogDragPayload(selectedCatalogEntries, lang))}
              onDragEnd={handleEffectDragEnd}
              onPresetNameChange={setCatalogPresetName}
              onApplySelected={() => void applySelectedCatalogEffects(selectedCatalogEntries)}
              onClearSelection={clearSelectedCatalogEffects}
              onSaveStack={handleSaveCatalogPreset}
            />
          )}

          <div className="effects-scroll">
            {catalogViewMode === 'tree' ? (
              catalogEmptyInTree && hasSearchQuery ? (
                <div className="empty-state">
                  <div style={{ fontWeight: 600 }}>
                    {tx('No effects match', 'Nenhum efeito encontrado')}
                  </div>
                  <div style={{ fontSize: 11 }}>
                    {tx('No effects, presets, or trays match your search.', 'Nenhum efeito, preset ou tray corresponde à busca.')}
                  </div>
                </div>
              ) : (
                <div className="effects-tree-root">
                  {/* User-pinned Effect / Preset folders kept at the very top */}
                  {pinnedTopEntries.length > 0 && (
                    <div className="effects-pinned-top-group">
                      {pinnedTopEntries.map((entry) =>
                        entry.kind === 'catalog' ? (
                          <CatalogFolderBranch
                            key={`pinned:${entry.path}`}
                            node={entry.node}
                            depth={0}
                            autoExpandRoot={false}
                            forceExpand={forceExpandFolders}
                            expansionPrefix={PINNED_EXPANSION_PREFIX}
                            showParentHint
                            expandedFolders={expandedEffectFolders}
                            onToggleFolder={setEffectFolderExpanded}
                            pinnedFolderOrderMap={pinnedFolderOrderMap}
                            onTogglePinFolder={togglePinnedEffectFolder}
                            selectedKeySet={selectedCatalogKeySet}
                            favoriteEffects={favoriteEffects}
                            applying={applyingEffects}
                            bricksEnabled={bricksEnabled}
                            showInlineVendor={hasSearchQuery}
                            onDragStartEntry={(e, item) => handleEffectDragStart(e, getCatalogRowDragPayload(item))}
                            onDragEnd={handleEffectDragEnd}
                            onToggleSelect={toggleSelectedCatalogEffect}
                            onToggleFavorite={toggleFavoriteEffect}
                            onApplySingle={(item) => void applyInstalledEffect(item.name, item.kind)}
                          />
                        ) : (
                          <PresetFolderBranch
                            key={`pinned:${entry.path}`}
                            label={entry.folderName}
                            parentHint="Presets"
                            items={entry.items}
                            expanded={
                              hasSearchQuery ||
                              Boolean(expandedEffectFolders[`${PINNED_EXPANSION_PREFIX}${entry.path}`])
                            }
                            paddingLeft={6}
                            listPaddingLeft={18}
                            isPinned
                            pinLabel={tx('Unpin folder from top', 'Desafixar pasta do topo')}
                            onToggleExpand={() => {
                              const expKey = `${PINNED_EXPANSION_PREFIX}${entry.path}`;
                              const curExp = hasSearchQuery || Boolean(expandedEffectFolders[expKey]);
                              setEffectFolderExpanded(expKey, !curExp);
                            }}
                            onTogglePin={() => togglePinnedEffectFolder(entry.path)}
                            selectedPresetIdSet={selectedPresetIdSet}
                            applyingEffects={applyingEffects}
                            bricksEnabled={bricksEnabled}
                            onDragStartPreset={(e, preset) =>
                              handleEffectDragStart(e, getPresetRowDragPayload(preset))
                            }
                            onDragEnd={handleEffectDragEnd}
                            onToggleSelectPreset={toggleSelectedPreset}
                            onApplyPreset={(preset) => void applyEffectStackPreset(preset)}
                            onPinPresetToValet={handlePinPresetToValet}
                            onDeletePreset={deleteEffectPreset}
                          />
                        ),
                      )}
                    </div>
                  )}

                  {/* Top Premiere Folder: Favorites */}
                  {showVirtualFavorites && (
                    <div className="effects-folder-group">
                      <button
                        type="button"
                        className={`effects-folder-row ${favExpanded ? 'is-expanded' : ''}`}
                        style={{ paddingLeft: '6px' }}
                        onClick={() => setEffectFolderExpanded(VIRTUAL_FAVORITES_PATH, !favExpanded)}
                      >
                        <span className="effects-folder-chevron">
                          {favExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                        </span>
                        <Star size={13} className="effects-folder-icon" />
                        <span className="effects-folder-name">{tx('Favorites', 'Favoritos')}</span>
                        <span className="tree-count">{favoriteCatalogItems.length}</span>
                      </button>
                      {favExpanded && (
                        <div className="effects-folder-children">
                          {favoriteCatalogItems.length === 0 ? (
                            <div className="effects-tree-empty-hint" style={{ paddingLeft: 28 }}>
                              {tx('Star effects to pin them here', 'Marque estrelas nos efeitos para fixar aqui')}
                            </div>
                          ) : (
                            <div className="effects-list" style={{ paddingLeft: 14 }}>
                              {favoriteCatalogItems.map((item) => (
                                <CatalogEffectRow
                                  key={`fav:${item.key}`}
                                  item={item}
                                  showInlineVendor={hasSearchQuery}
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
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Top Premiere Folder: Plates */}
                  {showVirtualPlates && (
                    <div className="effects-folder-group">
                      <button
                        type="button"
                        className={`effects-folder-row ${platesFolderExpanded ? 'is-expanded' : ''}`}
                        style={{ paddingLeft: '6px' }}
                        onClick={() => setEffectFolderExpanded(VIRTUAL_PLATES_PATH, !platesFolderExpanded)}
                      >
                        <span className="effects-folder-chevron">
                          {platesFolderExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                        </span>
                        <Bookmark size={13} className="effects-folder-icon" />
                        <span className="effects-folder-name">Plates</span>
                        <span className="tree-count">{filteredPlates.length}</span>
                      </button>
                      {platesFolderExpanded && (
                        <div className="effects-folder-children">
                          {filteredPlates.length === 0 ? (
                            <div className="effects-tree-empty-hint" style={{ paddingLeft: 28 }}>
                              {tx('No Plates saved yet', 'Nenhum Plate salvo ainda')}
                            </div>
                          ) : (
                            <div className="effects-list" style={{ paddingLeft: 14 }}>
                              {filteredPlates.map((preset) => (
                                <PresetRowCard
                                  key={`tree-plate:${preset.id}`}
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
                      )}
                    </div>
                  )}

                  {/* Top Premiere Folder: Presets */}
                  {showVirtualPresets && (
                    <div className="effects-folder-group">
                      <button
                        type="button"
                        className={`effects-folder-row ${presetsFolderExpanded ? 'is-expanded' : ''}`}
                        style={{ paddingLeft: '6px' }}
                        onClick={() => setEffectFolderExpanded(VIRTUAL_PRESETS_PATH, !presetsFolderExpanded)}
                      >
                        <span className="effects-folder-chevron">
                          {presetsFolderExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                        </span>
                        {presetsFolderExpanded ? (
                          <FolderOpen size={13} className="effects-folder-icon" />
                        ) : (
                          <Folder size={13} className="effects-folder-icon" />
                        )}
                        <span className="effects-folder-name">Presets</span>
                        <span className="tree-count">{filteredPresets.length}</span>
                      </button>
                      {presetsFolderExpanded && (
                        <div className="effects-folder-children">
                          {filteredPresets.length === 0 ? (
                            <div className="effects-tree-empty-hint" style={{ paddingLeft: 28 }}>
                              {tx('No presets saved yet', 'Nenhum preset salvo ainda')}
                            </div>
                          ) : groupedPresetsByFolder.length <= 1 ? (
                            <div className="effects-list" style={{ paddingLeft: 14 }}>
                              {filteredPresets.map((preset) => (
                                <PresetRowCard
                                  key={`tree:${preset.id}`}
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
                          ) : (
                            sortedGroupedPresetsByFolder.map(([folderName, groupItems]) => {
                              const subPath = `${VIRTUAL_PRESETS_PATH}/${folderName}`;
                              const subExpanded =
                                hasSearchQuery || Boolean(expandedEffectFolders[subPath]);
                              const subPinned = pinnedFolderOrderMap.has(subPath);
                              return (
                                <PresetFolderBranch
                                  key={subPath}
                                  label={folderName}
                                  items={groupItems}
                                  expanded={subExpanded}
                                  paddingLeft={20}
                                  listPaddingLeft={28}
                                  isPinned={subPinned}
                                  pinLabel={
                                    subPinned
                                      ? tx('Unpin folder from top', 'Desafixar pasta do topo')
                                      : tx('Pin folder to top', 'Fixar pasta no topo')
                                  }
                                  onToggleExpand={() => setEffectFolderExpanded(subPath, !subExpanded)}
                                  onTogglePin={() => togglePinnedEffectFolder(subPath)}
                                  selectedPresetIdSet={selectedPresetIdSet}
                                  applyingEffects={applyingEffects}
                                  bricksEnabled={bricksEnabled}
                                  onDragStartPreset={(e, preset) =>
                                    handleEffectDragStart(e, getPresetRowDragPayload(preset))
                                  }
                                  onDragEnd={handleEffectDragEnd}
                                  onToggleSelectPreset={toggleSelectedPreset}
                                  onApplyPreset={(preset) => void applyEffectStackPreset(preset)}
                                  onPinPresetToValet={handlePinPresetToValet}
                                  onDeletePreset={deleteEffectPreset}
                                />
                              );
                            })
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Top Premiere Folder: Trays */}
                  {showVirtualTrays && (
                    <div className="effects-folder-group">
                      <button
                        type="button"
                        className={`effects-folder-row ${traysFolderExpanded ? 'is-expanded' : ''}`}
                        style={{ paddingLeft: '6px' }}
                        onClick={() => {
                          const next = !traysFolderExpanded;
                          setEffectFolderExpanded(VIRTUAL_TRAYS_PATH, next);
                          if (next) void refreshTrays();
                        }}
                      >
                        <span className="effects-folder-chevron">
                          {traysFolderExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                        </span>
                        <Archive size={13} className="effects-folder-icon" />
                        <span className="effects-folder-name">Trays</span>
                        <span className="tree-count">{filteredTraysForTree.length}</span>
                      </button>
                      {traysFolderExpanded && (
                        <div className="effects-folder-children">
                          {filteredTraysForTree.length === 0 ? (
                            <div className="effects-tree-empty-hint" style={{ paddingLeft: 28 }}>
                              {tx('No trays saved yet', 'Nenhum tray salvo ainda')}
                            </div>
                          ) : (
                            <div className="effects-list" style={{ paddingLeft: 14 }}>
                              {filteredTraysForTree.map((tray) => (
                                <TrayTreeRow
                                  key={`tree-tray:${tray.id}`}
                                  tray={tray}
                                  applying={applyingEffects}
                                  bricksEnabled={bricksEnabled}
                                  onDragStart={(e) => handleTrayDragStart(e, tray)}
                                  onDragEnd={handleTrayDragEnd}
                                  onInsert={() => void insertTrayItem(tray)}
                                  onPinToValet={() => handlePinTrayToValet(tray)}
                                />
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Catalog Root Folders (Audio Effects, Audio Transitions, Video Effects, Video Transitions) */}
                  {catalogTree.length === 0 && !hasSearchQuery && allCatalog.length === 0 ? (
                    <div className="effects-tree-empty-hint" style={{ padding: '10px 12px' }}>
                      {tx(
                        'Open inside Premiere Pro and click Refresh to load effects.',
                        'Abra no Premiere Pro e clique em Atualizar para carregar os efeitos.',
                      )}
                    </div>
                  ) : (
                    catalogTree.map((rootNode) => (
                      <CatalogFolderBranch
                        key={rootNode.id}
                        node={rootNode}
                        depth={0}
                        autoExpandRoot={catalogTree.length === 1}
                        forceExpand={forceExpandFolders}
                        expandedFolders={expandedEffectFolders}
                        onToggleFolder={setEffectFolderExpanded}
                        pinnedFolderOrderMap={pinnedFolderOrderMap}
                        onTogglePinFolder={togglePinnedEffectFolder}
                        selectedKeySet={selectedCatalogKeySet}
                        favoriteEffects={favoriteEffects}
                        applying={applyingEffects}
                        bricksEnabled={bricksEnabled}
                        showInlineVendor={hasSearchQuery}
                        onDragStartEntry={(e, entry) => handleEffectDragStart(e, getCatalogRowDragPayload(entry))}
                        onDragEnd={handleEffectDragEnd}
                        onToggleSelect={toggleSelectedCatalogEffect}
                        onToggleFavorite={toggleFavoriteEffect}
                        onApplySingle={(entry) => void applyInstalledEffect(entry.name, entry.kind)}
                      />
                    ))
                  )}
                </div>
              )
            ) : filteredCatalog.length === 0 ? (
              <div className="empty-state">
                <div style={{ fontWeight: 600 }}>
                  {tx('No effects loaded', 'Nenhum efeito carregado')}
                </div>
                <div style={{ fontSize: 11 }}>
                  {allCatalog.length === 0
                    ? tx(
                        'Open this panel inside Premiere Pro and click Refresh to load all effects and plug-ins.',
                        'Abra o painel dentro do Premiere Pro e clique em Refresh para ler todos os efeitos e plug-ins.',
                      )
                    : tx(
                        'No effects match the current filters.',
                        'Nenhum efeito corresponde aos filtros atuais.',
                      )}
                </div>
              </div>
            ) : (
              <>
                <div className="effects-list">
                  {filteredCatalog.slice(0, visibleLimit).map((item) => (
                    <CatalogEffectRow
                      key={item.key}
                      item={item}
                      showInlineVendor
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
                    style={{ width: '100%', marginTop: 6 }}
                    onClick={() => setVisibleLimit((n) => n + 120)}
                  >
                    {tx(
                      `Show more (${filteredCatalog.length - visibleLimit} remaining)`,
                      `Mostrar mais (${filteredCatalog.length - visibleLimit} restantes)`,
                    )}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* SUBVIEW 2 & 3: PLATES (Albert stacks) & PRESETS (User .prfpset + Plates) */}
      {(subView === 'plates' || subView === 'presets') && (
        <div className="effects-body">
          {selectedPresetItems.length > 0 && (
            <BatchSelectionBar
              count={selectedPresetItems.length}
              unitLabel={subView === 'plates' ? 'plate(s)' : 'preset(s)'}
              orderSummary={tx(
                `Order: ${selectedPresetItems.map((p) => p.name).join(' + ')} (${selectedPresetItems.reduce((sum, p) => sum + p.components.length, 0)} effect(s))`,
                `Ordem: ${selectedPresetItems.map((p) => p.name).join(' + ')} (${selectedPresetItems.reduce((sum, p) => sum + p.components.length, 0)} efeito(s))`,
              )}
              presetName={presetStackName}
              savePlaceholder={tx('Plate name...', 'Nome do Plate...')}
              saveLabel={tx('Save Plate', 'Salvar Plate')}
              applying={applyingEffects}
              onDragStart={(e) => handleEffectDragStart(e, buildPresetDragPayload(selectedPresetItems, lang))}
              onDragEnd={handleEffectDragEnd}
              onPresetNameChange={setPresetStackName}
              onApplySelected={() => void applySelectedEffectPresets(selectedPresetItems)}
              onClearSelection={clearSelectedPresets}
              onSaveStack={handleSavePresetsStack}
            />
          )}

          <div className="effects-scroll">
            {(() => {
              const isPlatesView = subView === 'plates';
              const activeItems = isPlatesView ? filteredPlates : filteredPresets;
              const activeGroups = isPlatesView ? sortedGroupedPlatesByFolder : sortedGroupedPresetsByFolder;
              const folderScope = isPlatesView ? VIRTUAL_PLATES_PATH : VIRTUAL_PRESETS_PATH;

              if (activeItems.length === 0) {
                return (
                  <div className="empty-state">
                    <div style={{ fontWeight: 600 }}>
                      {isPlatesView
                        ? tx('No Plates found', 'Nenhum Plate encontrado')
                        : tx('No presets found', 'Nenhum preset encontrado')}
                    </div>
                    <div style={{ fontSize: 11 }}>
                      {isPt ? (
                        <>
                          Use o ícone de marcador no rodapé para salvar os efeitos do clipe atual como{' '}
                          <strong>Plate</strong>, ou marque múltiplos efeitos em <strong>Efeitos</strong>/
                          <strong>Effect Controls</strong>.
                        </>
                      ) : (
                        <>
                          Use the bookmark button below to save the active clip effects as a{' '}
                          <strong>Plate</strong>, or check multiple effects in <strong>Effects</strong>/
                          <strong>Effect Controls</strong>.
                        </>
                      )}
                    </div>
                  </div>
                );
              }

              if (presetViewMode === 'tree') {
                return (
                  <div className="effects-tree-root">
                    {activeGroups.map(([folderName, groupItems]) => {
                      const folderKey = `${folderScope}:${folderName}`;
                      const pinPath = `${folderScope}/${folderName}`;
                      const hasExp = Object.prototype.hasOwnProperty.call(
                        expandedPresetFolders,
                        folderKey,
                      );
                      const expanded =
                        hasSearchQuery || (hasExp ? expandedPresetFolders[folderKey] : activeGroups.length <= 3);
                      const folderPinned = pinnedFolderOrderMap.has(pinPath);
                      return (
                        <PresetFolderBranch
                          key={folderKey}
                          label={folderName}
                          items={groupItems}
                          expanded={expanded}
                          listPaddingLeft={14}
                          isPinned={folderPinned}
                          pinLabel={
                            folderPinned
                              ? tx('Unpin folder from top', 'Desafixar pasta do topo')
                              : tx('Pin folder to top', 'Fixar pasta no topo')
                          }
                          onToggleExpand={() =>
                            setExpandedPresetFolders((prev) => ({ ...prev, [folderKey]: !expanded }))
                          }
                          onTogglePin={() => togglePinnedEffectFolder(pinPath)}
                          selectedPresetIdSet={selectedPresetIdSet}
                          applyingEffects={applyingEffects}
                          bricksEnabled={bricksEnabled}
                          onDragStartPreset={(e, preset) =>
                            handleEffectDragStart(e, getPresetRowDragPayload(preset))
                          }
                          onDragEnd={handleEffectDragEnd}
                          onToggleSelectPreset={toggleSelectedPreset}
                          onApplyPreset={(preset) => void applyEffectStackPreset(preset)}
                          onPinPresetToValet={handlePinPresetToValet}
                          onDeletePreset={deleteEffectPreset}
                        />
                      );
                    })}
                  </div>
                );
              }

              return (
                <>
                  <div className="effects-list">
                    {activeItems.slice(0, presetLimit).map((preset) => (
                      <PresetRowCard
                        key={preset.id}
                        preset={preset}
                        showFolderTag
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
                  {activeItems.length > presetLimit && (
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ width: '100%', marginTop: 6 }}
                      onClick={() => setPresetLimit((n) => n + 120)}
                    >
                      {tx(
                        `Show more (${activeItems.length - presetLimit} remaining)`,
                        `Mostrar mais (${activeItems.length - presetLimit} restantes)`,
                      )}
                    </button>
                  )}
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* SUBVIEW 3: TRAYS (Saved timeline clip/transition trays) */}
      {subView === 'trays' && (
        <div className="effects-body" style={{ padding: 0 }}>
          <TraysSubView />
        </div>
      )}

      {/* Inline Quick Save Current Clip Effects Bar */}
      {quickSaveOpen && subView !== 'trays' && (
        <form className="effects-quick-save-bar" onSubmit={handleQuickSaveClipEffects}>
          <input
            type="text"
            className="prop-input"
            style={{ flex: 1, minWidth: 0, height: 22, fontSize: 11 }}
            value={quickSaveName}
            placeholder={
              clipEffectsState?.clipName
                ? tx(`Save "${clipEffectsState.clipName}" as Plate...`, `Salvar "${clipEffectsState.clipName}" como Plate...`)
                : tx('Select clip in timeline, enter Plate name...', 'Selecione um clipe na timeline, nome do Plate...')
            }
            onChange={(e) => setQuickSaveName(e.target.value)}
            autoFocus
          />
          <button
            type="submit"
            className="btn-secondary"
            style={{ height: 22, padding: '0 8px', fontSize: 10.5 }}
            disabled={!quickSaveName.trim()}
          >
            {tx('Save', 'Salvar')}
          </button>
          <button
            type="button"
            className="effects-icon-btn"
            style={{ width: 22, height: 22 }}
            onClick={() => setQuickSaveOpen(false)}
            aria-label={tx('Cancel', 'Cancelar')}
          >
            <X size={11} />
          </button>
        </form>
      )}

      {/* Compact Premiere-style Bottom Utility Bar */}
      {subView !== 'trays' && (
        <div className="effects-footer-bar">
          <button
            type="button"
            className="effects-footer-clip-btn"
            title={tx('Open Effect Controls pane alongside', 'Abrir painel Effect Controls ao lado')}
            onClick={() => (onOpenControls ? onOpenControls() : setActiveTab('controls'))}
          >
            <SlidersHorizontal size={11} />
            <span>
              {clipEffectsState?.clipName
                ? clipEffectsState.clipName
                : tx('Controls', 'Controles')}
            </span>
          </button>

          <div className="effects-footer-actions">
            <button
              type="button"
              className="effects-icon-btn"
              title={tx('Import additional .prfpset file', 'Importar arquivo .prfpset adicional')}
              aria-label={tx('Import .prfpset', 'Importar .prfpset')}
              onClick={() => void importPrfpsetFile()}
            >
              <FolderOpen size={12} />
            </button>
            <button
              type="button"
              className={`effects-icon-btn ${!isTreeMode ? 'active' : ''}`}
              title={
                isTreeMode
                  ? tx('Switch to flat list view', 'Alternar para lista plana')
                  : tx('Switch to Premiere folder tree', 'Alternar para árvore de pastas')
              }
              aria-label={tx('Toggle folders or list view', 'Alternar visualização em pastas ou lista')}
              onClick={() => {
                if (subView === 'catalog') {
                  setCatalogViewMode((m) => (m === 'tree' ? 'flat' : 'tree'));
                } else {
                  setPresetViewMode((m) => (m === 'tree' ? 'flat' : 'tree'));
                }
              }}
            >
              {isTreeMode ? <List size={12} /> : <Folder size={12} />}
            </button>
            <button
              type="button"
              className={`effects-icon-btn ${quickSaveOpen ? 'active' : ''}`}
              title={tx(
                'Save current clip effects as a Plate',
                'Salvar efeitos do clipe atual como Plate',
              )}
              aria-label={tx('Save clip effects as Plate', 'Salvar efeitos do clipe como Plate')}
              onClick={() => setQuickSaveOpen((v) => !v)}
            >
              <BookmarkPlus size={12} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

const TransitionEdgePicker: React.FC<{
  value: TransitionPlacement;
  onChange: (next: TransitionPlacement) => void;
}> = ({ value, onChange }) => {
  const { isPt, tx } = useI18n();
  return (
    <div className="effects-edge-bar">
      <span
        className="effects-edge-label"
        title={tx(
          'Where to place transitions when clicking Apply (dragging onto timeline uses cursor position on the clip)',
          'Onde aplicar transições ao usar o botão Aplicar (arrastar na timeline usa a posição do mouse no clipe)',
        )}
      >
        {tx('Transition:', 'Transição:')}
      </span>
      <div className="chip-group">
        {TRANSITION_EDGE_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            className={`chip-btn ${value === opt.id ? 'active' : ''}`}
            title={isPt ? opt.titlePt : opt.titleEn}
            onClick={() => onChange(opt.id)}
          >
            {isPt ? opt.labelPt : opt.labelEn}
          </button>
        ))}
      </div>
    </div>
  );
};

interface PresetRowCardProps {
  preset: EffectStackPreset;
  showFolderTag?: boolean;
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
  showFolderTag = false,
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
  const { tx } = useI18n();
  const hasMaskWarn = Boolean(preset.maskLostEffects && preset.maskLostEffects.length > 0);
  const hasTransitionParamWarn = isTransitionPresetWithParams(preset);
  const inlineSummary = showFolderTag && preset.folderPath
    ? `${preset.folderPath} · ${preset.components.length} fx`
    : `${preset.components.length} fx`;

  return (
    <div
      className={`effects-row-card ${selected ? 'selected' : ''}`}
      draggable={!applying}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onClick={onToggleSelect}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (!applying) onApply();
      }}
      title={
        bricksEnabled
          ? tx(
              `${preset.name} — Double-click to apply, or drag onto timeline / Effect Controls`,
              `${preset.name} — Duplo clique para aplicar, ou arraste para a timeline / Effect Controls`,
            )
          : tx(
              `${preset.name} — Double-click to apply, click to select`,
              `${preset.name} — Duplo clique para aplicar, clique para selecionar`,
            )
      }
    >
      <Layers size={12} className="effects-leaf-icon" />
      <div className="effects-row-meta">
        <span className="effects-row-title">{preset.name}</span>
        <span className="effects-inline-tag">· {inlineSummary}</span>
        {hasMaskWarn && (
          <span
            className="effects-inline-warn"
            title={tx(
              `Parametric masks are not restored by Premiere (${preset.maskLostEffects?.join(', ')})`,
              `Máscaras paramétricas não são restauradas pelo Premiere (${preset.maskLostEffects?.join(', ')})`,
            )}
          >
            ({tx('No mask', 'Sem máscara')})
          </span>
        )}
        {hasTransitionParamWarn && (
          <span
            className="effects-inline-warn"
            title={tx(
              'Premiere blocks scripting access to .prfpset transition parameters (such as Push direction). Albert inserts the default transition; apply from Premiere Effects panel to keep saved direction/settings.',
              'O Premiere bloqueia via script os parâmetros/direções de presets .prfpset de transição (ex.: direção do Push). O Albert aplica a transição padrão; para manter a direção salva, aplique pelo painel Effects do Premiere.',
            )}
          >
            ({tx('Default tr.', 'Tr. padrão')})
          </span>
        )}
      </div>
      <div className="effects-row-actions">
        <label
          className={`effects-catalog-check ${selected ? 'is-pinned-visible' : ''}`}
          title={tx(
            'Select to batch-apply or save as Plate',
            'Selecionar para aplicar em lote ou salvar como Plate',
          )}
          onClick={(e) => e.stopPropagation()}
        >
          <input type="checkbox" checked={selected} onChange={onToggleSelect} />
        </label>
        <button
          type="button"
          className="effects-row-action-btn"
          disabled={applying}
          title={tx(
            'Apply preset to selected clip',
            'Aplicar preset no clipe selecionado',
          )}
          aria-label={tx(`Apply ${preset.name}`, `Aplicar ${preset.name}`)}
          onClick={(e) => {
            e.stopPropagation();
            onApply();
          }}
        >
          <Plus size={12} />
        </button>
        <button
          type="button"
          className="effects-row-action-btn"
          title={tx('Pin to Valet', 'Fixar no Valet')}
          aria-label={tx(`Pin ${preset.name} to Valet`, `Fixar ${preset.name} no Valet`)}
          onClick={(e) => {
            e.stopPropagation();
            onPinToValet();
          }}
        >
          <Pin size={11} />
        </button>
        {preset.source === 'albert' && (
          <button
            type="button"
            className="effects-row-action-btn danger"
            title={tx('Delete Albert preset', 'Excluir preset Albert')}
            aria-label={tx(`Delete preset ${preset.name}`, `Excluir preset ${preset.name}`)}
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
          >
            <Trash2 size={11} />
          </button>
        )}
      </div>
    </div>
  );
};

interface CatalogEffectRowProps {
  item: CatalogEffectEntry;
  showInlineVendor?: boolean;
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
  showInlineVendor = false,
  selected,
  isFavorite,
  applying,
  bricksEnabled,
  onDragStart,
  onDragEnd,
  onToggleSelect,
  onToggleFavorite,
  onApplySingle,
}) => {
  const { tx } = useI18n();
  return (
    <div
      className={`effects-row-card ${selected ? 'selected' : ''}`}
      draggable={!applying}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onClick={onToggleSelect}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (!applying) onApplySingle();
      }}
      title={
        bricksEnabled
          ? tx(
              `${item.name} (${item.vendor}) — Double-click to apply, or drag onto timeline / Effect Controls`,
              `${item.name} (${item.vendor}) — Duplo clique para aplicar, ou arraste para a timeline / Effect Controls`,
            )
          : tx(
              `${item.name} (${item.vendor}) — Double-click to apply, click to select`,
              `${item.name} (${item.vendor}) — Duplo clique para aplicar, clique para selecionar`,
            )
      }
    >
      {renderCatalogLeafIcon(item.kind)}
      <div className="effects-row-meta">
        <span className="effects-row-title">{item.name}</span>
        {showInlineVendor && (
          <span className="effects-inline-tag">· {item.vendor}</span>
        )}
      </div>
      <div className="effects-row-actions">
        <label
          className={`effects-catalog-check ${selected ? 'is-pinned-visible' : ''}`}
          title={tx(
            'Select to batch-apply or save Preset',
            'Selecionar para aplicar em lote ou salvar Preset',
          )}
          onClick={(e) => e.stopPropagation()}
        >
          <input type="checkbox" checked={selected} onChange={onToggleSelect} />
        </label>
        <button
          type="button"
          className={`effects-fav-btn ${isFavorite ? 'active is-pinned-visible' : ''}`}
          title={tx('Favorite effect', 'Favoritar efeito')}
          aria-label={tx(`Favorite ${item.name}`, `Favoritar ${item.name}`)}
          onClick={(e) => {
            e.stopPropagation();
            onToggleFavorite();
          }}
        >
          <Star size={11} fill={isFavorite ? 'currentColor' : 'none'} />
        </button>
        <button
          type="button"
          className="effects-row-action-btn"
          disabled={applying}
          title={tx(
            'Apply this effect to selected clip(s)',
            'Aplicar este efeito no(s) clipe(s) selecionado(s)',
          )}
          aria-label={tx(`Apply ${item.name}`, `Aplicar ${item.name}`)}
          onClick={(e) => {
            e.stopPropagation();
            onApplySingle();
          }}
        >
          <Plus size={12} />
        </button>
      </div>
    </div>
  );
};

interface TrayTreeRowProps {
  tray: TrayItem;
  applying: boolean;
  bricksEnabled: boolean;
  onDragStart: (e: React.DragEvent) => void;
  onDragEnd: () => void;
  onInsert: () => void;
  onPinToValet: () => void;
}

const TrayTreeRow: React.FC<TrayTreeRowProps> = ({
  tray,
  applying,
  bricksEnabled,
  onDragStart,
  onDragEnd,
  onInsert,
  onPinToValet,
}) => {
  const { tx } = useI18n();
  const clipCount = tray.videoClipCount + tray.audioClipCount;
  return (
    <div
      className="effects-row-card"
      draggable={bricksEnabled && !applying}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (!applying) onInsert();
      }}
      title={tx(
        `${tray.name} — Double-click to insert at playhead`,
        `${tray.name} — Duplo clique para inserir na agulha`,
      )}
    >
      <Archive size={12} className="effects-leaf-icon" />
      <div className="effects-row-meta">
        <span className="effects-row-title">{tray.name}</span>
        {clipCount > 0 && (
          <span className="effects-inline-tag">· {clipCount} {tx('clip(s)', 'clipe(s)')}</span>
        )}
      </div>
      <div className="effects-row-actions">
        <button
          type="button"
          className="effects-row-action-btn"
          disabled={applying}
          title={tx('Insert Tray on timeline', 'Inserir Tray na timeline')}
          aria-label={tx(`Insert ${tray.name}`, `Inserir ${tray.name}`)}
          onClick={(e) => {
            e.stopPropagation();
            onInsert();
          }}
        >
          <Play size={11} />
        </button>
        <button
          type="button"
          className="effects-row-action-btn"
          title={tx('Pin to Valet', 'Fixar no Valet')}
          aria-label={tx(`Pin ${tray.name} to Valet`, `Fixar ${tray.name} no Valet`)}
          onClick={(e) => {
            e.stopPropagation();
            onPinToValet();
          }}
        >
          <Pin size={11} />
        </button>
      </div>
    </div>
  );
};

interface EffectsFolderHeaderProps {
  expanded: boolean;
  label: string;
  count: number;
  paddingLeft?: number;
  parentHint?: string;
  isPinned?: boolean;
  pinLabel?: string;
  onToggleExpand: () => void;
  onTogglePin: () => void;
}

const EffectsFolderHeader: React.FC<EffectsFolderHeaderProps> = ({
  expanded,
  label,
  count,
  paddingLeft,
  parentHint,
  isPinned = false,
  pinLabel,
  onToggleExpand,
  onTogglePin,
}) => (
  <div
    role="button"
    tabIndex={0}
    className={`effects-folder-row is-pinnable ${expanded ? 'is-expanded' : ''} ${isPinned ? 'is-folder-pinned' : ''}`}
    style={paddingLeft !== undefined ? { paddingLeft: `${paddingLeft}px` } : undefined}
    aria-expanded={expanded}
    onClick={onToggleExpand}
    onKeyDown={(e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onToggleExpand();
      }
    }}
  >
    <span className="effects-folder-chevron">
      {expanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
    </span>
    {expanded ? (
      <FolderOpen size={13} className="effects-folder-icon" />
    ) : (
      <Folder size={13} className="effects-folder-icon" />
    )}
    <span className="effects-folder-title-wrap">
      <span className="effects-folder-name" title={label}>{label}</span>
      {parentHint && <span className="effects-folder-parent-tag">{parentHint}</span>}
    </span>
    <button
      type="button"
      className={`effects-folder-pin-btn ${isPinned ? 'active is-pinned-visible' : ''}`}
      title={pinLabel}
      aria-label={pinLabel}
      aria-pressed={isPinned}
      onClick={(e) => {
        e.stopPropagation();
        onTogglePin();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.stopPropagation();
        }
      }}
    >
      <Pin size={11} />
    </button>
    <span className="tree-count">{count}</span>
  </div>
);

interface PresetFolderBranchProps {
  label: string;
  parentHint?: string;
  items: EffectStackPreset[];
  expanded: boolean;
  paddingLeft?: number;
  listPaddingLeft: number;
  isPinned: boolean;
  pinLabel: string;
  onToggleExpand: () => void;
  onTogglePin: () => void;
  selectedPresetIdSet: Set<string>;
  applyingEffects: boolean;
  bricksEnabled: boolean;
  onDragStartPreset: (e: React.DragEvent, preset: EffectStackPreset) => void;
  onDragEnd: () => void;
  onToggleSelectPreset: (presetId: string) => void;
  onApplyPreset: (preset: EffectStackPreset) => void;
  onPinPresetToValet: (preset: EffectStackPreset) => void;
  onDeletePreset: (presetId: string) => void;
}

const PresetFolderBranch: React.FC<PresetFolderBranchProps> = ({
  label,
  parentHint,
  items,
  expanded,
  paddingLeft,
  listPaddingLeft,
  isPinned,
  pinLabel,
  onToggleExpand,
  onTogglePin,
  selectedPresetIdSet,
  applyingEffects,
  bricksEnabled,
  onDragStartPreset,
  onDragEnd,
  onToggleSelectPreset,
  onApplyPreset,
  onPinPresetToValet,
  onDeletePreset,
}) => (
  <div className="effects-folder-group">
    <EffectsFolderHeader
      expanded={expanded}
      label={label}
      parentHint={parentHint}
      count={items.length}
      paddingLeft={paddingLeft}
      isPinned={isPinned}
      pinLabel={pinLabel}
      onToggleExpand={onToggleExpand}
      onTogglePin={onTogglePin}
    />
    {expanded && (
      <div className="effects-list" style={{ paddingLeft: listPaddingLeft }}>
        {items.map((preset) => (
          <PresetRowCard
            key={`tree:${preset.id}`}
            preset={preset}
            selected={selectedPresetIdSet.has(preset.id)}
            applying={applyingEffects}
            bricksEnabled={bricksEnabled}
            onDragStart={(e) => onDragStartPreset(e, preset)}
            onDragEnd={onDragEnd}
            onToggleSelect={() => onToggleSelectPreset(preset.id)}
            onApply={() => onApplyPreset(preset)}
            onPinToValet={() => onPinPresetToValet(preset)}
            onDelete={() => onDeletePreset(preset.id)}
          />
        ))}
      </div>
    )}
  </div>
);

interface CatalogFolderBranchProps {
  node: CatalogFolderNode;
  depth: number;
  autoExpandRoot: boolean;
  forceExpand: boolean;
  expansionPrefix?: string;
  showParentHint?: boolean;
  expandedFolders: Record<string, boolean>;
  onToggleFolder: (path: string, nextState: boolean) => void;
  pinnedFolderOrderMap: ReadonlyMap<string, number>;
  onTogglePinFolder: (folderPath: string) => void;
  selectedKeySet: Set<string>;
  favoriteEffects: Set<string>;
  applying: boolean;
  bricksEnabled: boolean;
  showInlineVendor: boolean;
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
  expansionPrefix = '',
  showParentHint = false,
  expandedFolders,
  onToggleFolder,
  pinnedFolderOrderMap,
  onTogglePinFolder,
  selectedKeySet,
  favoriteEffects,
  applying,
  bricksEnabled,
  showInlineVendor,
  onDragStartEntry,
  onDragEnd,
  onToggleSelect,
  onToggleFavorite,
  onApplySingle,
}) => {
  const { tx } = useI18n();
  const expansionPath = `${expansionPrefix}${node.path}`;
  const hasExplicit = Object.prototype.hasOwnProperty.call(expandedFolders, expansionPath);
  const expanded = forceExpand
    ? true
    : hasExplicit
      ? Boolean(expandedFolders[expansionPath])
      : autoExpandRoot && depth === 0;
  const isPinned = pinnedFolderOrderMap.has(node.path);
  const parentHint =
    depth === 0 && showParentHint ? formatFolderParentHint(node.path) : undefined;
  const sortedChildren = sortByPinnedOrder(
    node.children,
    (child) => child.path,
    pinnedFolderOrderMap,
  );

  return (
    <div className="effects-folder-group">
      <EffectsFolderHeader
        expanded={expanded}
        label={node.name}
        parentHint={parentHint}
        count={node.totalCount}
        paddingLeft={6 + depth * 12}
        isPinned={isPinned}
        pinLabel={
          isPinned
            ? tx('Unpin folder from top', 'Desafixar pasta do topo')
            : tx('Pin folder to top', 'Fixar pasta no topo')
        }
        onToggleExpand={() => onToggleFolder(expansionPath, !expanded)}
        onTogglePin={() => onTogglePinFolder(node.path)}
      />
      {expanded && (
        <div className="effects-folder-children">
          {sortedChildren.map((ch) => (
            <CatalogFolderBranch
              key={`${expansionPrefix}${ch.id}`}
              node={ch}
              depth={depth + 1}
              autoExpandRoot={autoExpandRoot}
              forceExpand={forceExpand}
              expansionPrefix={expansionPrefix}
              expandedFolders={expandedFolders}
              onToggleFolder={onToggleFolder}
              pinnedFolderOrderMap={pinnedFolderOrderMap}
              onTogglePinFolder={onTogglePinFolder}
              selectedKeySet={selectedKeySet}
              favoriteEffects={favoriteEffects}
              applying={applying}
              bricksEnabled={bricksEnabled}
              showInlineVendor={showInlineVendor}
              onDragStartEntry={onDragStartEntry}
              onDragEnd={onDragEnd}
              onToggleSelect={onToggleSelect}
              onToggleFavorite={onToggleFavorite}
              onApplySingle={onApplySingle}
            />
          ))}
          {node.entries.length > 0 && (
            <div className="effects-list" style={{ paddingLeft: `${12 + depth * 12}px` }}>
              {node.entries.map((item) => (
                <CatalogEffectRow
                  key={item.key}
                  item={item}
                  showInlineVendor={showInlineVendor}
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
  onDragStart,
  onDragEnd,
  onPresetNameChange,
  onApplySelected,
  onClearSelection,
  onSaveStack,
}) => {
  const { tx } = useI18n();
  return (
    <div className="effects-batch-bar">
      <div className="curves-section-head">
        <span style={{ fontWeight: 600, fontSize: 11 }}>
          {count} {unitLabel} {tx('selected', 'selecionado(s)')}
        </span>
        {onDragStart && (
          <span
            className="effects-drag-handle"
            draggable={!applying}
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            title={tx(
              'Drag all selected items onto the timeline or Effect Controls alongside',
              'Arraste todos os selecionados para a timeline ou para o Effect Controls ao lado',
            )}
          >
            <GripVertical size={11} />
            <span>{tx(`Drag (${count})`, `Arrastar (${count})`)}</span>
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
          style={{ flex: '0 0 auto', padding: '0 8px', height: 24 }}
          onClick={onApplySelected}
        >
          <Sparkles size={11} />
          <span>{tx(`Apply (${count})`, `Aplicar (${count})`)}</span>
        </button>
        <button
          type="button"
          className="btn-secondary"
          style={{ flex: '0 0 auto', height: 24, padding: '0 7px' }}
          title={tx('Clear all selected items', 'Desmarcar todos os selecionados')}
          onClick={onClearSelection}
        >
          <X size={11} />
          <span>{tx('Clear', 'Desmarcar')}</span>
        </button>
        <input
          type="text"
          className="prop-input"
          style={{ flex: 1, minWidth: 96, height: 24 }}
          value={presetName}
          placeholder={savePlaceholder}
          onChange={(e) => onPresetNameChange(e.target.value)}
        />
        <button
          type="submit"
          className="btn-secondary"
          style={{ flex: '0 0 auto', height: 24, padding: '0 7px' }}
          disabled={!presetName.trim()}
        >
          <BookmarkPlus size={11} />
          <span>{saveLabel}</span>
        </button>
      </form>
    </div>
  );
};
