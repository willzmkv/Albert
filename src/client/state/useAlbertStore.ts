import { create } from 'zustand';
import type {
  AlbertConfig,
  AnimatedKeyframeSnapshot,
  AnimatedPropertiesState,
  AssetItem,
  ClipEffectsSelectionState,
  EffectPresetComponentSnapshot,
  EffectStackPreset,
  EnrichedPropertyNode,
  FolderNode,
  InstalledEffectCategory,
  InstalledEffectsCatalog,
  MediaKind,
  MogrtDefinition,
  PaletteRecord,
  PresetRecord,
  PreviewAssets,
  RawSelectedClipInfo,
  RawSelectionState,
  RgbaColor01,
  TransitionPlacement,
} from '../../shared/types';
import { bakePropertySegments, type CurveTuple } from '../../shared/curvesMath';
import { ConfigStore } from '../../node/configStore';
import { filterAssets, scanLibraries } from '../../node/libraryScanner';
import { PreviewGenerator } from '../../node/previewGenerator';
import { createBricksTempFile, removeBricksTempFileSafe } from '../../node/bricksBuilder';
import { listSystemFonts } from '../../node/fontEnumerator';
import { parseMogrtFile } from '../../node/mogrtParser';
import { loadAllPremierePresets } from '../../node/prfpsetParser';
import { getNodeModule, isNodeAvailable } from '../../node/fsBridge';
import {
  ensureHostInitialized,
  hostApi,
  isRunningInCep,
  pickFolderDialog,
  pickPrfpsetFileDialog,
  subscribeHostEvent,
} from '../cepBridge';
import { buildEnrichedPropertyTree, patchPropertyTreeValue } from './selectionEnricher';

export type ActiveTab = 'browse' | 'edit' | 'curves' | 'effects';

export interface CurveBackupRecord {
  rangeStartTicks: string;
  rangeEndTicks: string;
  originalKeys: AnimatedKeyframeSnapshot[];
}

interface AlbertStoreState {
  initialized: boolean;
  scanning: boolean;
  statusMessage: string | null;
  errorMessage: string | null;
  inPremiere: boolean;

  activeTab: ActiveTab;
  config: AlbertConfig;
  tree: FolderNode[];
  items: AssetItem[];
  filteredItems: AssetItem[];
  favorites: Set<string>;
  definitions: Record<string, MogrtDefinition>;
  previews: Record<string, PreviewAssets>;
  fonts: string[];

  selectedFolderPath: string | null;
  expandedFolders: Record<string, boolean>;
  searchQuery: string;
  kindFilter: MediaKind | 'all';
  favoritesOnly: boolean;

  selectionRaw: RawSelectionState | null;
  propertyTree: EnrichedPropertyNode[];
  activeTemplateKey: string | null;
  presets: PresetRecord[];
  palettes: PaletteRecord[];
  settingsOpen: boolean;

  animatedPropsState: AnimatedPropertiesState | null;
  curveBackups: Record<string, CurveBackupRecord>;
  curveStatusReadout: string | null;

  effectsCatalog: InstalledEffectsCatalog;
  clipEffectsState: ClipEffectsSelectionState | null;
  albertEffectPresets: EffectStackPreset[];
  premiereEffectPresets: EffectStackPreset[];
  favoriteEffects: Set<string>;
  selectedCatalogKeys: string[];
  selectedPresetIds: string[];
  expandedEffectFolders: Record<string, boolean>;
  capturingPreviewIds: Record<string, boolean>;
  effectsStatusNote: string | null;
  effectsError: string | null;
  applyingEffects: boolean;
  transitionEdge: TransitionPlacement;

  initialize: () => Promise<void>;
  refreshLibraries: () => Promise<void>;
  setActiveTab: (tab: ActiveTab) => void;
  setSelectedFolder: (folderPath: string | null) => void;
  setFolderExpanded: (folderPath: string, expanded: boolean) => void;
  setSearchQuery: (q: string) => void;
  setKindFilter: (kind: MediaKind | 'all') => void;
  setFavoritesOnly: (val: boolean) => void;
  setSettingsOpen: (open: boolean) => void;

  toggleFavorite: (itemId: string) => void;
  addFolder: () => Promise<void>;
  addFolderPath: (folderPath: string) => Promise<boolean>;
  removeFolder: (id: string) => Promise<void>;
  updateConfig: (patch: Partial<AlbertConfig>) => void;

  requestPreview: (item: AssetItem) => Promise<void>;
  captureMogrtCardPreview: (item: AssetItem) => Promise<void>;
  insertAsset: (item: AssetItem, replaceSelected?: boolean) => Promise<void>;
  prepareBricksDrag: (item: AssetItem) => string | null;
  finishBricksDrop: (item: AssetItem) => Promise<void>;

  refreshSelection: () => Promise<void>;
  updatePropertyValue: (
    node: EnrichedPropertyNode,
    kind: 'plain' | 'color' | 'point2d' | 'dropdown' | 'text' | 'duration',
    value: unknown,
  ) => Promise<void>;
  resetPropertyValue: (node: EnrichedPropertyNode) => Promise<void>;
  saveCurrentPreset: (name: string) => void;
  applyPreset: (preset: PresetRecord) => Promise<void>;
  deletePreset: (id: string) => void;
  savePalette: (name: string, colors: RgbaColor01[]) => void;
  applyPalette: (palette: PaletteRecord) => Promise<void>;
  deletePalette: (id: string) => void;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
  refreshAnimatedProperties: () => Promise<void>;
  applyCurveToProperty: (opts: {
    componentIndex: number;
    paramIndex: number;
    segmentIndex: number | null;
    curve: CurveTuple;
    samples: number;
  }) => Promise<void>;
  applyCurveToProperties: (opts: {
    targets: Array<{ componentIndex: number; paramIndex: number }>;
    segmentIndex: number | null;
    curve: CurveTuple;
    samples: number;
  }) => Promise<void>;
  resetCurveProperty: (componentIndex: number, paramIndex: number) => Promise<void>;
  resetCurveProperties: (targets: Array<{ componentIndex: number; paramIndex: number }>) => Promise<void>;

  refreshEffectsCatalog: () => Promise<void>;
  refreshClipEffects: () => Promise<void>;
  refreshEffectPresets: () => void;
  applyInstalledEffect: (effectName: string, effectKind: InstalledEffectCategory) => Promise<void>;
  applySelectedCatalogEffects: (
    entries: Array<{ name: string; kind: InstalledEffectCategory }>,
  ) => Promise<void>;
  toggleSelectedCatalogEffect: (effectKey: string) => void;
  clearSelectedCatalogEffects: () => void;
  toggleSelectedPreset: (presetId: string) => void;
  clearSelectedPresets: () => void;
  applySelectedEffectPresets: (presets: EffectStackPreset[]) => Promise<void>;
  saveCombinedPresetsAsStack: (
    name: string,
    presets: EffectStackPreset[],
    folderPath?: string,
  ) => Promise<boolean>;
  removeClipEffect: (componentIndex: number) => Promise<void>;
  reorderClipEffects: (orderedComponentIndices: number[]) => Promise<void>;
  setTransitionEdge: (edge: TransitionPlacement) => void;
  prepareEffectBricksDrag: (opts: {
    label: string;
    hasVideo: boolean;
    hasAudio: boolean;
  }) => string | null;
  finishEffectBricksDrop: (opts: {
    payloadKind: 'catalog' | 'preset';
    label: string;
    effects?: Array<{ effectName: string; effectKind: InstalledEffectCategory }>;
    components?: EffectPresetComponentSnapshot[];
    tempBricksPath?: string | null;
  }) => Promise<void>;
  setEffectFolderExpanded: (folderPath: string, expanded: boolean) => void;
  setEffectFoldersExpandedBatch: (patch: Record<string, boolean>) => void;
  setClipEffectParam: (opts: {
    clipNodeId?: string;
    componentIndex: number;
    paramIndex: number;
    kind: string;
    value?: unknown;
    colorValue?: number[];
    setTimeVarying?: boolean;
    toggleKeyframeAtPlayhead?: boolean;
  }) => Promise<void>;
  saveMultiEffectPreset: (name: string, componentIndices: number[], folderPath?: string) => Promise<boolean>;
  saveCatalogEffectsPreset: (
    name: string,
    entries: Array<{ name: string; kind: InstalledEffectCategory }>,
    folderPath?: string,
  ) => Promise<boolean>;
  applyEffectStackPreset: (preset: EffectStackPreset) => Promise<void>;
  deleteEffectPreset: (presetId: string) => void;
  toggleFavoriteEffect: (effectKey: string) => void;
  importPrfpsetFile: () => Promise<void>;

  clearEffectsError: () => void;
  clearError: () => void;
}

let storeBackend: ConfigStore | null = null;
let previewGen: PreviewGenerator | null = null;
let activeScanToken = 0;
let activeClipEffectsRefreshToken = 0;
let applyEffectsInFlight = false;

async function executeGuardedEffectsApply(
  set: (partial: Partial<AlbertStoreState>) => void,
  get: () => AlbertStoreState,
  run: () => Promise<string>,
): Promise<void> {
  if (applyEffectsInFlight || get().applyingEffects) return;
  applyEffectsInFlight = true;
  set({ applyingEffects: true, errorMessage: null });
  try {
    const statusNote = await run();
    set({ effectsStatusNote: statusNote });
    await get().refreshClipEffects();
    await get().refreshAnimatedProperties();
    if (isRunningInCep()) {
      setTimeout(() => {
        void get().refreshClipEffects();
        void get().refreshAnimatedProperties();
      }, 280);
    }
  } catch (err) {
    set({ errorMessage: err instanceof Error ? err.message : String(err) });
  } finally {
    applyEffectsInFlight = false;
    set({ applyingEffects: false });
  }
}

interface CoalescedChannel {
  inFlight: boolean;
  pending: {
    run: () => Promise<void>;
    waiters: Array<{ resolve: () => void; reject: (err: unknown) => void }>;
  } | null;
  refreshTimer: ReturnType<typeof setTimeout> | null;
}

const coalescedChannels = new Map<string, CoalescedChannel>();

function enqueueLatestWins(
  key: string,
  run: () => Promise<void>,
  onSettledRefresh?: () => void,
  refreshDelayMs = 240,
): Promise<void> {
  let ch = coalescedChannels.get(key);
  if (!ch) {
    ch = { inFlight: false, pending: null, refreshTimer: null };
    coalescedChannels.set(key, ch);
  }
  if (ch.refreshTimer) {
    clearTimeout(ch.refreshTimer);
    ch.refreshTimer = null;
  }

  return new Promise<void>((resolve, reject) => {
    const waiter = { resolve, reject };
    if (ch!.inFlight) {
      // Collapse older unsent ticks; resolve superseded waiters cleanly so callers don't hang
      const prevWaiters = ch!.pending?.waiters ?? [];
      for (const pw of prevWaiters) pw.resolve();
      ch!.pending = { run, waiters: [waiter] };
      return;
    }

    ch!.inFlight = true;
    void (async () => {
      let current: { run: () => Promise<void>; waiters: Array<{ resolve: () => void; reject: (err: unknown) => void }> } | null = {
        run,
        waiters: [waiter],
      };
      try {
        while (current) {
          const batch = current;
          current = null;
          try {
            await batch.run();
            for (const w of batch.waiters) w.resolve();
          } catch (err) {
            for (const w of batch.waiters) w.reject(err);
          }
          if (ch!.pending) {
            current = ch!.pending;
            ch!.pending = null;
          }
        }
      } finally {
        ch!.inFlight = false;
        if (onSettledRefresh) {
          ch!.refreshTimer = setTimeout(() => {
            ch!.refreshTimer = null;
            onSettledRefresh();
          }, refreshDelayMs);
        }
      }
    })();
  });
}

function collectExtraPrfpsetPaths(
  config: Pick<AlbertConfig, 'prfpsetPaths'>,
  cachedIndex?: { discoveredPrfpsets?: string[] } | null,
): string[] {
  return [...(config.prfpsetPaths ?? []), ...(cachedIndex?.discoveredPrfpsets ?? [])];
}

function buildEffectStackPreset(
  name: string,
  folderPath: string,
  components: EffectPresetComponentSnapshot[],
): EffectStackPreset {
  return {
    id: `albert-fx-${Date.now()}`,
    name,
    folderPath,
    source: 'albert',
    createdAt: new Date().toISOString(),
    components,
  };
}

function getBackend(): { cfg: ConfigStore; prev: PreviewGenerator } | null {
  if (!isNodeAvailable()) return null;
  if (!storeBackend) {
    storeBackend = new ConfigStore();
  }
  const cfgObj = storeBackend.loadConfig();
  if (!previewGen) {
    previewGen = new PreviewGenerator({
      cacheDir: storeBackend.getCacheDir(),
      ffmpegPath: cfgObj.ffmpegPath || undefined,
      ffprobePath: cfgObj.ffprobePath || undefined,
    });
  }
  return { cfg: storeBackend, prev: previewGen };
}

function resolveDefinitionForClip(
  clip: RawSelectedClipInfo,
  defs: Record<string, MogrtDefinition>,
): MogrtDefinition | null {
  const cleanName = clip.projectItemName
    .replace(/\s+\d+x\d+$/, '')
    .replace(/\.aegraphic$/i, '')
    .replace(/\.mogrt$/i, '')
    .trim()
    .toLowerCase();
  const clipBase = clip.clipName.trim().toLowerCase();

  for (const def of Object.values(defs)) {
    const defName = def.capsuleName.trim().toLowerCase();
    if (defName === cleanName || defName === clipBase) {
      return def;
    }
  }
  return null;
}

function recomputeFiltered(state: {
  items: AssetItem[];
  searchQuery: string;
  kindFilter: MediaKind | 'all';
  favoritesOnly: boolean;
  favorites: Set<string>;
  selectedFolderPath: string | null;
}): AssetItem[] {
  return filterAssets(state.items, {
    query: state.searchQuery,
    kind: state.kindFilter,
    favoritesOnly: state.favoritesOnly,
    favorites: state.favorites,
    folderPath: state.selectedFolderPath,
  });
}

const DEFAULT_CONFIG: AlbertConfig = {
  libraries: [],
  bricksEnabled: false,
  ffmpegPath: '',
  ffprobePath: '',
  transitionCutMode: false,
  includeAudioOnInsert: true,
  keepTextsOnReplace: true,
  keepColorsOnReplace: true,
};

export const useAlbertStore = create<AlbertStoreState>((set, get) => ({
  initialized: false,
  scanning: false,
  statusMessage: null,
  errorMessage: null,
  inPremiere: false,

  activeTab: 'browse',
  config: DEFAULT_CONFIG,
  tree: [],
  items: [],
  filteredItems: [],
  favorites: new Set(),
  definitions: {},
  previews: {},
  fonts: [],

  selectedFolderPath: null,
  expandedFolders: {},
  searchQuery: '',
  kindFilter: 'all',
  favoritesOnly: false,

  selectionRaw: null,
  propertyTree: [],
  activeTemplateKey: null,
  presets: [],
  palettes: [],
  settingsOpen: false,
  animatedPropsState: null,
  curveBackups: {},
  curveStatusReadout: null,

  effectsCatalog: {
    videoEffects: [],
    audioEffects: [],
    videoTransitions: [],
    audioTransitions: [],
  },
  clipEffectsState: null,
  albertEffectPresets: [],
  premiereEffectPresets: [],
  favoriteEffects: new Set(),
  selectedCatalogKeys: [],
  selectedPresetIds: [],
  expandedEffectFolders: {},
  capturingPreviewIds: {},
  effectsStatusNote: null,
  effectsError: null,
  applyingEffects: false,
  transitionEdge: 'auto',

  initialize: async () => {
    if (get().initialized) return;
    const inPremiere = isRunningInCep();
    const backend = getBackend();

    if (backend) {
      const config = backend.cfg.loadConfig();
      const favorites = new Set(backend.cfg.getFavorites());
      const definitions = backend.cfg.getDefinitionsMap();
      const presets = backend.cfg.getAllPresets();
      const palettes = backend.cfg.getPalettes();
      const fonts = listSystemFonts();
      const albertEffectPresets = backend.cfg.getEffectPresets();
      const cachedIndex = backend.cfg.getCachedLibraryIndex();
      const premiereEffectPresets = loadAllPremierePresets(
        collectExtraPrfpsetPaths(config, cachedIndex),
      );
      const favoriteEffects = new Set(backend.cfg.getFavoriteEffects());
      const expandedFolders = backend.cfg.getExpandedFolders();

      const cachedItems = cachedIndex?.items ?? [];
      const cachedTree = cachedIndex?.tree ?? [];
      const filteredItems =
        cachedItems.length > 0
          ? recomputeFiltered({
              items: cachedItems,
              searchQuery: get().searchQuery,
              kindFilter: get().kindFilter,
              favoritesOnly: get().favoritesOnly,
              favorites,
              selectedFolderPath: get().selectedFolderPath,
            })
          : [];

      set({
        initialized: true,
        inPremiere,
        config,
        favorites,
        definitions,
        presets,
        palettes,
        fonts,
        tree: cachedTree,
        items: cachedItems,
        filteredItems,
        albertEffectPresets,
        premiereEffectPresets,
        favoriteEffects,
        expandedFolders,
        statusMessage:
          cachedItems.length > 0 ? `${cachedItems.length} itens (atualizando...)` : 'Indexando pastas...',
      });
    } else {
      set({ initialized: true, inPremiere });
    }

    let hostReady = false;
    try {
      await ensureHostInitialized();
      hostReady = true;
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
    subscribeHostEvent('com.albert.selectionChanged', () => {
      get().refreshSelection().catch(() => {});
      get().refreshAnimatedProperties().catch(() => {});
      get().refreshClipEffects().catch(() => {});
    });
    subscribeHostEvent('com.albert.sequenceActivated', () => {
      get().refreshSelection().catch(() => {});
      get().refreshAnimatedProperties().catch(() => {});
      get().refreshClipEffects().catch(() => {});
    });

    // Run host queries concurrently when host script initialized; never block disk scans on host errors
    if (hostReady) {
      void Promise.allSettled([
        get().refreshSelection(),
        get().refreshAnimatedProperties(),
        get().refreshEffectsCatalog(),
        get().refreshClipEffects(),
      ]);
    }
    void get().refreshLibraries();
  },

  refreshLibraries: async () => {
    const backend = getBackend();
    if (!backend) return;
    const myToken = ++activeScanToken;
    const prevCount = get().items.length;
    set({
      scanning: true,
      statusMessage: prevCount > 0 ? `${prevCount} itens (atualizando pastas...)` : 'Indexando pastas...',
      errorMessage: null,
    });
    try {
      const config = backend.cfg.loadConfig();
      const applyScanSnapshot = (
        snapshot: { tree: FolderNode[]; items: AssetItem[] },
        done: boolean,
        libName?: string,
      ) => {
        if (myToken !== activeScanToken) return;
        const cachedPreviews: Record<string, PreviewAssets> = {};
        if (done) {
          for (const item of snapshot.items) {
            const c = backend.prev.getCachedPreview(item);
            if (c) cachedPreviews[item.id] = c;
          }
        }
        const state = get();
        const filteredItems = recomputeFiltered({
          items: snapshot.items,
          searchQuery: state.searchQuery,
          kindFilter: state.kindFilter,
          favoritesOnly: state.favoritesOnly,
          favorites: state.favorites,
          selectedFolderPath: state.selectedFolderPath,
        });
        set({
          scanning: !done,
          statusMessage: done
            ? `${snapshot.items.length} itens encontrados`
            : `${snapshot.items.length} itens (${libName ?? 'indexando'}...)`,
          config,
          tree: snapshot.tree,
          items: snapshot.items,
          filteredItems,
          previews: done ? { ...state.previews, ...cachedPreviews } : state.previews,
        });
      };

      const res = await scanLibraries(config.libraries, {
        parseMogrts: false,
        skipStat: true,
        onProgress: (partial) => applyScanSnapshot(partial, false, partial.libraryName),
      });
      if (myToken !== activeScanToken) return;

      backend.cfg.saveCachedLibraryIndex({
        tree: res.tree,
        items: res.items,
        discoveredPrfpsets: res.discoveredPrfpsets,
        updatedAt: new Date().toISOString(),
      });

      const premiereEffectPresets = loadAllPremierePresets(
        collectExtraPrfpsetPaths(config, res),
      );
      set({ premiereEffectPresets });

      applyScanSnapshot(res, true);
    } catch (err) {
      if (myToken !== activeScanToken) return;
      set({
        scanning: false,
        errorMessage: `Erro ao indexar bibliotecas: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  },

  setActiveTab: (activeTab) => set({ activeTab }),

  setSelectedFolder: (selectedFolderPath) =>
    set((s) => ({
      selectedFolderPath,
      filteredItems: recomputeFiltered({ ...s, selectedFolderPath }),
    })),

  setFolderExpanded: (folderPath, expanded) => {
    let next: Record<string, boolean> = {};
    set((s) => {
      next = { ...s.expandedFolders, [folderPath]: expanded };
      return { expandedFolders: next };
    });
    const backend = getBackend();
    if (backend) {
      try {
        backend.cfg.saveExpandedFolders(next);
      } catch {
        // Ignore persistence write errors in read-only environments
      }
    }
  },

  setSearchQuery: (searchQuery) =>
    set((s) => ({
      searchQuery,
      filteredItems: recomputeFiltered({ ...s, searchQuery }),
    })),

  setKindFilter: (kindFilter) =>
    set((s) => ({
      kindFilter,
      filteredItems: recomputeFiltered({ ...s, kindFilter }),
    })),

  setFavoritesOnly: (favoritesOnly) =>
    set((s) => ({
      favoritesOnly,
      filteredItems: recomputeFiltered({ ...s, favoritesOnly }),
    })),

  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),

  toggleFavorite: (itemId) => {
    const backend = getBackend();
    let favorites: Set<string>;
    if (backend) {
      favorites = new Set(backend.cfg.toggleFavorite(itemId));
    } else {
      favorites = new Set(get().favorites);
      if (favorites.has(itemId)) favorites.delete(itemId);
      else favorites.add(itemId);
    }
    set((s) => ({
      favorites,
      filteredItems: recomputeFiltered({ ...s, favorites }),
    }));
  },

  addFolder: async () => {
    const folder = await pickFolderDialog();
    if (!folder) return;
    await get().addFolderPath(folder);
  },

  addFolderPath: async (folderPath) => {
    const trimmed = folderPath.trim().replace(/^["']|["']$/g, '');
    if (!trimmed) return false;
    const backend = getBackend();
    if (!backend) return false;
    const fs = getNodeModule('fs');
    if (!fs.existsSync(trimmed) || !fs.statSync(trimmed).isDirectory()) {
      set({ errorMessage: `Pasta não encontrada: ${trimmed}` });
      return false;
    }
    const config = backend.cfg.addLibraryFolder(trimmed);
    set({ config, errorMessage: null });
    await get().refreshLibraries();
    return true;
  },

  removeFolder: async (id) => {
    const backend = getBackend();
    if (!backend) return;
    const config = backend.cfg.removeLibraryFolder(id);
    set({ config, selectedFolderPath: null });
    await get().refreshLibraries();
  },

  updateConfig: (patch) => {
    const backend = getBackend();
    const next = { ...get().config, ...patch };
    if (backend) {
      backend.cfg.saveConfig(next);
      if (patch.ffmpegPath !== undefined || patch.ffprobePath !== undefined) {
        previewGen = new PreviewGenerator({
          cacheDir: backend.cfg.getCacheDir(),
          ffmpegPath: next.ffmpegPath || undefined,
          ffprobePath: next.ffprobePath || undefined,
        });
      }
    }
    set({ config: next });
  },

  requestPreview: async (item) => {
    if (get().previews[item.id]) return;
    const backend = getBackend();
    if (!backend) return;
    try {
      const preview = await backend.prev.generatePreview(item);
      set((s) => ({
        previews: { ...s.previews, [item.id]: preview },
      }));
    } catch {
      // Non-fatal: card keeps fallback icon
    }
  },

  captureMogrtCardPreview: async (item) => {
    if (item.kind !== 'mogrt' || !isRunningInCep()) return;
    const backend = getBackend();
    if (!backend) return;
    set((s) => ({
      capturingPreviewIds: { ...s.capturingPreviewIds, [item.id]: true },
    }));
    try {
      const targetPng = backend.prev.getMogrtCaptureTargetPath(item);
      for (const sampleRatio of [0.45, 0.72]) {
        const cap = await hostApi.captureMogrtPreview({
          mogrtPath: item.path,
          outputPath: targetPng,
          durationSeconds: item.durationSeconds ?? 4,
          sampleRatio,
        });
        if (!cap.ok) continue;
        const preview = await backend.prev.finalizeCapturedMogrtPoster(item, targetPng);
        if (preview) {
          set((s) => ({ previews: { ...s.previews, [item.id]: preview } }));
          break;
        }
      }
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    } finally {
      set((s) => {
        const next = { ...s.capturingPreviewIds };
        delete next[item.id];
        return { capturingPreviewIds: next };
      });
    }
  },

  insertAsset: async (item, replaceSelected = false) => {
    const { config } = get();
    set({ errorMessage: null });
    try {
      let insertedClipId: string | null = null;
      if (item.kind === 'mogrt') {
        const payload = {
          mogrtPath: item.path,
          withAudio: config.includeAudioOnInsert,
          asTransition: config.transitionCutMode,
          durationSeconds: item.durationSeconds ?? 4,
          cutOffsetSeconds: (item.durationSeconds ?? 4) / 2,
          replaceSelected,
          keepTexts: config.keepTextsOnReplace,
          keepColors: config.keepColorsOnReplace,
          keepTransform: false,
        };
        if (replaceSelected) {
          await hostApi.replaceMogrt(payload);
        } else {
          const insRes = await hostApi.insertMogrt(payload);
          insertedClipId = insRes?.clipNodeId ?? null;
        }
      } else {
        await hostApi.insertMedia({
          filePath: item.path,
          kind: item.kind,
          asTransition: config.transitionCutMode,
        });
      }
      await get().refreshSelection();
      if (item.kind === 'mogrt' && !get().previews[item.id]?.posterPath) {
        const backend = getBackend();
        if (backend && isRunningInCep()) {
          void (async () => {
            try {
              const targetPng = backend.prev.getMogrtCaptureTargetPath(item);
              for (const ratio of [0.45, 0.72]) {
                const cap = await hostApi.captureClipPreviewFrame({
                  clipNodeId: insertedClipId ?? undefined,
                  outputPath: targetPng,
                  sampleRatio: ratio,
                });
                if (!cap.ok) continue;
                const finalized = await backend.prev.finalizeCapturedMogrtPoster(item, targetPng);
                if (finalized) {
                  set((s) => ({ previews: { ...s.previews, [item.id]: finalized } }));
                  break;
                }
              }
            } catch {
              // Auto-capture is opportunistic; never fail asset insertion
            }
          })();
        }
      }
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  prepareBricksDrag: (item) => {
    const { config } = get();
    if (!config.bricksEnabled || item.kind !== 'mogrt') return null;
    const backend = getBackend();
    if (!backend) return null;
    return createBricksTempFile({
      tempDir: backend.cfg.getTempDir(),
      label: item.name,
      durationSeconds: item.durationSeconds ?? 4,
      hasAudio: config.includeAudioOnInsert,
    });
  },

  finishBricksDrop: async (item) => {
    const { config } = get();
    try {
      const dropRes = await hostApi.dropBricks({
        mogrtPath: item.path,
        withAudio: config.includeAudioOnInsert,
      });
      await get().refreshSelection();
      if (item.kind === 'mogrt' && !get().previews[item.id]?.posterPath) {
        const backend = getBackend();
        if (backend && isRunningInCep()) {
          void (async () => {
            try {
              const targetPng = backend.prev.getMogrtCaptureTargetPath(item);
              for (const ratio of [0.45, 0.72]) {
                const cap = await hostApi.captureClipPreviewFrame({
                  clipNodeId: dropRes?.clipNodeId ?? undefined,
                  outputPath: targetPng,
                  sampleRatio: ratio,
                });
                if (!cap.ok) continue;
                const finalized = await backend.prev.finalizeCapturedMogrtPoster(item, targetPng);
                if (finalized) {
                  set((s) => ({ previews: { ...s.previews, [item.id]: finalized } }));
                  break;
                }
              }
            } catch {
              // opportunistic capture
            }
          })();
        }
      }
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  refreshSelection: async () => {
    if (!isRunningInCep()) return;
    try {
      const raw = await hostApi.getSelectionState();
      let defs = get().definitions;

      // Lazy on-demand MOGRT enrichment if not yet parsed during fast folder scan
      const backend = getBackend();
      if (backend && raw.editableClips.length > 0) {
        const newlyParsed: MogrtDefinition[] = [];
        for (const clip of raw.editableClips) {
          if (resolveDefinitionForClip(clip, defs)) continue;
          const base = clip.projectItemName
            .replace(/\s+\d+x\d+$/, '')
            .replace(/\.aegraphic$/i, '')
            .replace(/\.mogrt$/i, '')
            .trim()
            .toLowerCase();
          const clipNameLow = clip.clipName.trim().toLowerCase();
          const candidate = get().items.find(
            (i) =>
              i.kind === 'mogrt' &&
              (i.name.trim().toLowerCase() === base || i.name.trim().toLowerCase() === clipNameLow),
          );
          if (candidate) {
            try {
              const def = await parseMogrtFile(candidate.path);
              newlyParsed.push(def);
            } catch {
              // fallback to raw MGT params
            }
          }
        }
        if (newlyParsed.length > 0) {
          defs = backend.cfg.cacheDefinitions(newlyParsed);
          set({ definitions: defs });
        }
      }

      const propertyTree = buildEnrichedPropertyTree(raw, (clip) => resolveDefinitionForClip(clip, defs));
      const firstClip = raw.editableClips[0];
      const matchedDef = firstClip ? resolveDefinitionForClip(firstClip, defs) : null;
      const activeTemplateKey = matchedDef?.key ?? firstClip?.clipName ?? null;
      set({ selectionRaw: raw, propertyTree, activeTemplateKey });
    } catch {
      // Ignore transient host polling issues
    }
  },

  updatePropertyValue: async (node, kind, value) => {
    if (node.paramIndex === undefined) return;
    const paramName = node.rawDisplayName ?? node.name;
    // Immediate 0ms optimistic update keeps slider dragging & readouts 60fps smooth
    set((s) => ({
      propertyTree: patchPropertyTreeValue(
        s.propertyTree,
        { paramIndex: node.paramIndex!, rawDisplayName: paramName },
        value,
        kind,
      ),
    }));
    if (!isRunningInCep()) return;
    const channelKey = `mogrt:${node.paramIndex}:${paramName}:${kind}`;
    try {
      await enqueueLatestWins(
        channelKey,
        () =>
          hostApi.setPropertyValue({
            paramIndex: node.paramIndex!,
            paramName,
            kind,
            value,
            graphicWidth: node.graphicWidth,
            graphicHeight: node.graphicHeight,
          }).then(() => undefined),
        () => {
          void get().refreshSelection();
        },
      );
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  resetPropertyValue: async (node) => {
    if (node.defaultValue === undefined || node.paramIndex === undefined) return;
    let kind: 'plain' | 'color' | 'point2d' | 'dropdown' | 'text' | 'duration' = 'plain';
    if (node.isDuration) kind = 'duration';
    else if (node.controlType === 4) kind = 'color';
    else if (node.controlType === 5 || node.controlType === 9) kind = 'point2d';
    else if (node.controlType === 13) kind = 'dropdown';
    else if (node.controlType === 6) kind = 'text';
    await get().updatePropertyValue(node, kind, node.defaultValue);
  },

  saveCurrentPreset: (name) => {
    const { activeTemplateKey, propertyTree } = get();
    if (!activeTemplateKey || !name.trim()) return;
    const valuesByParamName: Record<string, unknown> = {};
    const walk = (nodes: EnrichedPropertyNode[]) => {
      for (const n of nodes) {
        if (n.kind === 'property' && !n.isDuration && n.value !== undefined) {
          valuesByParamName[n.rawDisplayName ?? n.name] = n.value;
        }
        if (n.children.length > 0) walk(n.children);
      }
    };
    walk(propertyTree);

    const record: PresetRecord = {
      id: `preset-${Date.now()}`,
      name: name.trim(),
      templateKey: activeTemplateKey,
      createdAt: new Date().toISOString(),
      valuesByParamName,
    };
    const backend = getBackend();
    const presets = backend ? backend.cfg.savePreset(record) : [...get().presets, record];
    set({ presets });
  },

  applyPreset: async (preset) => {
    try {
      await hostApi.applyPreset({ valuesByParamName: preset.valuesByParamName });
      await get().refreshSelection();
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  deletePreset: (id) => {
    const backend = getBackend();
    const presets = backend
      ? backend.cfg.deletePreset(id)
      : get().presets.filter((p) => p.id !== id);
    set({ presets });
  },

  savePalette: (name, colors) => {
    if (!name.trim() || colors.length === 0) return;
    const record: PaletteRecord = {
      id: `pal-${Date.now()}`,
      name: name.trim(),
      colors,
    };
    const backend = getBackend();
    const palettes = backend ? backend.cfg.savePalette(record) : [...get().palettes, record];
    set({ palettes });
  },

  applyPalette: async (palette) => {
    try {
      await hostApi.applyPalette({ colors: palette.colors });
      await get().refreshSelection();
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  deletePalette: (id) => {
    const backend = getBackend();
    const palettes = backend
      ? backend.cfg.deletePalette(id)
      : get().palettes.filter((p) => p.id !== id);
    set({ palettes });
  },

  undo: async () => {
    try {
      await hostApi.undo();
      await get().refreshSelection();
      await get().refreshAnimatedProperties();
      await get().refreshClipEffects();
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  redo: async () => {
    try {
      await hostApi.redo();
      await get().refreshSelection();
      await get().refreshAnimatedProperties();
      await get().refreshClipEffects();
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  refreshAnimatedProperties: async () => {
    if (!isRunningInCep()) return;
    try {
      const animatedPropsState = await hostApi.getAnimatedProperties();
      set({ animatedPropsState });
    } catch {
      // Ignore transient host errors
    }
  },

  applyCurveToProperty: async ({ componentIndex, paramIndex, segmentIndex, curve, samples }) => {
    await get().applyCurveToProperties({
      targets: [{ componentIndex, paramIndex }],
      segmentIndex,
      curve,
      samples,
    });
  },

  applyCurveToProperties: async ({ targets, segmentIndex, curve, samples }) => {
    const { animatedPropsState } = get();
    if (!animatedPropsState || !animatedPropsState.clipNodeId || targets.length === 0) return;

    let appliedCount = 0;
    let lastTotalKeys = 0;
    const newBackups: Record<string, CurveBackupRecord> = {};

    try {
      for (const tgt of targets) {
        const prop = animatedPropsState.properties.find(
          (p) => p.componentIndex === tgt.componentIndex && p.paramIndex === tgt.paramIndex,
        );
        if (!prop || prop.keys.length < 2) continue;

        const sortedKeys = prop.keys.slice().sort((a, b) => Number(a.ticks) - Number(b.ticks));
        const segIdx =
          segmentIndex !== null && segmentIndex < sortedKeys.length - 1 ? segmentIndex : null;

        const rangeStartTicks =
          segIdx === null ? sortedKeys[0].ticks : sortedKeys[segIdx].ticks;
        const rangeEndTicks =
          segIdx === null
            ? sortedKeys[sortedKeys.length - 1].ticks
            : sortedKeys[segIdx + 1].ticks;

        const baked = bakePropertySegments({
          keys: sortedKeys.map((k) => ({ ticks: Number(k.ticks), value: k.value })),
          segmentIndex: segIdx,
          curve,
          samples,
          ticksPerFrame: animatedPropsState.ticksPerFrame,
        });

        const res = await hostApi.applyBakedCurve({
          clipNodeId: animatedPropsState.clipNodeId,
          componentIndex: tgt.componentIndex,
          paramIndex: tgt.paramIndex,
          rangeStartTicks,
          rangeEndTicks,
          samples: baked.map((b) => ({ ticks: String(b.ticks), value: b.value })),
        });

        const backupKey = `${animatedPropsState.clipNodeId}:${tgt.componentIndex}:${tgt.paramIndex}`;
        newBackups[backupKey] = {
          rangeStartTicks,
          rangeEndTicks,
          originalKeys: res.originalKeys,
        };
        appliedCount++;
        lastTotalKeys = res.totalKeys;
      }

      if (appliedCount > 0) {
        set((s) => {
          const mergedBackups = { ...s.curveBackups };
          for (const [k, bk] of Object.entries(newBackups)) {
            mergedBackups[k] = s.curveBackups[k] ?? bk;
          }
          return {
            curveBackups: mergedBackups,
            curveStatusReadout:
              appliedCount > 1
                ? `baked / ${appliedCount} props`
                : `baked / ${lastTotalKeys} keys`,
          };
        });
        await get().refreshAnimatedProperties();
      }
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  resetCurveProperty: async (componentIndex, paramIndex) => {
    await get().resetCurveProperties([{ componentIndex, paramIndex }]);
  },

  resetCurveProperties: async (targets) => {
    const { animatedPropsState, curveBackups } = get();
    if (!animatedPropsState?.clipNodeId || targets.length === 0) return;

    const clearedKeys: string[] = [];
    let lastTotalKeys = 0;

    try {
      for (const tgt of targets) {
        const backupKey = `${animatedPropsState.clipNodeId}:${tgt.componentIndex}:${tgt.paramIndex}`;
        const backup = curveBackups[backupKey];
        if (!backup) continue;
        const res = await hostApi.resetCurveSegment({
          clipNodeId: animatedPropsState.clipNodeId,
          componentIndex: tgt.componentIndex,
          paramIndex: tgt.paramIndex,
          rangeStartTicks: backup.rangeStartTicks,
          rangeEndTicks: backup.rangeEndTicks,
          originalKeys: backup.originalKeys,
        });
        clearedKeys.push(backupKey);
        lastTotalKeys = res.totalKeys;
      }

      if (clearedKeys.length > 0) {
        set((s) => {
          const next = { ...s.curveBackups };
          for (const k of clearedKeys) delete next[k];
          return {
            curveBackups: next,
            curveStatusReadout:
              clearedKeys.length > 1
                ? `reset / ${clearedKeys.length} props`
                : `reset / ${lastTotalKeys} keys`,
          };
        });
        await get().refreshAnimatedProperties();
      }
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  clearError: () => set({ errorMessage: null }),

  clearEffectsError: () => set({ effectsError: null }),

  refreshEffectsCatalog: async () => {
    if (!isRunningInCep()) return;
    try {
      await ensureHostInitialized();
      const effectsCatalog = await hostApi.getInstalledEffects();
      set({ effectsCatalog, effectsError: null });
    } catch (err) {
      set({ effectsError: err instanceof Error ? err.message : String(err) });
    }
  },

  refreshClipEffects: async () => {
    if (!isRunningInCep()) return;
    const token = ++activeClipEffectsRefreshToken;
    try {
      const clipEffectsState = await hostApi.getClipEffectsState();
      if (token !== activeClipEffectsRefreshToken) return;
      set({ clipEffectsState, effectsError: null });
    } catch (err) {
      if (token !== activeClipEffectsRefreshToken) return;
      set({ effectsError: err instanceof Error ? err.message : String(err) });
    }
  },

  refreshEffectPresets: () => {
    const backend = getBackend();
    if (!backend) return;
    const config = backend.cfg.loadConfig();
    const cachedIndex = backend.cfg.getCachedLibraryIndex();
    set({
      albertEffectPresets: backend.cfg.getEffectPresets(),
      premiereEffectPresets: loadAllPremierePresets(
        collectExtraPrfpsetPaths(config, cachedIndex),
      ),
      favoriteEffects: new Set(backend.cfg.getFavoriteEffects()),
    });
  },

  applyInstalledEffect: async (effectName, effectKind) => {
    const edge = get().transitionEdge;
    const isTrans = effectKind === 'videoTransition' || effectKind === 'audioTransition';
    await executeGuardedEffectsApply(set, get, async () => {
      const res = await hostApi.applyInstalledEffect({
        effectName,
        effectKind,
        ...(isTrans && edge !== 'auto' ? { transitionEdge: edge } : {}),
      });
      return `"${effectName}" aplicado em ${res.appliedCount} clipe(s).`;
    });
  },

  applySelectedCatalogEffects: async (entries) => {
    if (entries.length === 0) return;
    const edge = get().transitionEdge;
    await executeGuardedEffectsApply(set, get, async () => {
      const res = await hostApi.applyMultipleInstalledEffects({
        effects: entries.map((e) => ({ effectName: e.name, effectKind: e.kind })),
        ...(edge !== 'auto' ? { transitionEdge: edge } : {}),
      });
      const skipMsg =
        res.skippedEffects.length > 0
          ? ` | Ignorado(s): ${res.skippedEffects.join(', ')}`
          : '';
      return `${res.appliedEffects} efeito(s) aplicado(s) (${res.appliedOperations} op.)${skipMsg}.`;
    });
  },

  toggleSelectedCatalogEffect: (effectKey) =>
    set((s) => {
      const exists = s.selectedCatalogKeys.includes(effectKey);
      return {
        selectedCatalogKeys: exists
          ? s.selectedCatalogKeys.filter((k) => k !== effectKey)
          : [...s.selectedCatalogKeys, effectKey],
      };
    }),

  clearSelectedCatalogEffects: () => set({ selectedCatalogKeys: [] }),

  toggleSelectedPreset: (presetId) =>
    set((s) => {
      const exists = s.selectedPresetIds.includes(presetId);
      return {
        selectedPresetIds: exists
          ? s.selectedPresetIds.filter((id) => id !== presetId)
          : [...s.selectedPresetIds, presetId],
      };
    }),

  clearSelectedPresets: () => set({ selectedPresetIds: [] }),

  applySelectedEffectPresets: async (presets) => {
    if (presets.length === 0) return;
    const mergedComponents: EffectPresetComponentSnapshot[] = [];
    for (const p of presets) {
      for (const c of p.components) mergedComponents.push(c);
    }
    if (mergedComponents.length === 0) return;
    const edge = get().transitionEdge;
    await executeGuardedEffectsApply(set, get, async () => {
      const res = await hostApi.applyEffectStackPreset({
        components: mergedComponents,
        ...(edge !== 'auto' ? { transitionEdge: edge } : {}),
      });
      if (res.appliedComponents === 0 && res.skippedComponents.length > 0) {
        throw new Error(
          `Nenhum efeito aplicado para ${presets.length} preset(s): ${res.skippedComponents.join(', ')}.`,
        );
      }
      const skipMsg =
        res.skippedComponents.length > 0
          ? ` | Não aplicados: ${res.skippedComponents.join(', ')}`
          : '';
      return `${presets.length} preset(s): ${res.appliedComponents} efeito(s) aplicado(s), ${res.updatedParams} param(s)${skipMsg}.`;
    });
  },

  saveCombinedPresetsAsStack: async (name, presets, folderPath = 'Albert Stacks') => {
    const cleanName = name.trim();
    if (!cleanName || presets.length === 0) return false;
    const mergedComponents: EffectPresetComponentSnapshot[] = [];
    for (const p of presets) {
      for (const c of p.components) mergedComponents.push(c);
    }
    if (mergedComponents.length === 0) return false;

    const preset = buildEffectStackPreset(cleanName, folderPath, mergedComponents);
    try {
      const backend = getBackend();
      if (backend) {
        const albertEffectPresets = backend.cfg.saveEffectPreset(preset);
        set({
          albertEffectPresets,
          effectsStatusNote: `Stack "${cleanName}" salvo combinando ${presets.length} preset(s) (${mergedComponents.length} efeito(s)).`,
        });
      } else {
        set((s) => ({
          albertEffectPresets: [...s.albertEffectPresets, preset],
          effectsStatusNote: `Stack "${cleanName}" salvo combinando ${presets.length} preset(s) (${mergedComponents.length} efeito(s)).`,
        }));
      }
      return true;
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  removeClipEffect: async (componentIndex) => {
    const clipNodeId = get().clipEffectsState?.clipNodeId ?? undefined;
    set({ errorMessage: null });
    try {
      const res = await hostApi.removeClipEffect({ clipNodeId, componentIndex });
      set({ effectsStatusNote: `Efeito "${res.removedName}" removido do clipe.` });
      await get().refreshClipEffects();
      await get().refreshAnimatedProperties();
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  reorderClipEffects: async (orderedComponentIndices) => {
    if (orderedComponentIndices.length < 2) return;
    const clipNodeId = get().clipEffectsState?.clipNodeId ?? undefined;
    await executeGuardedEffectsApply(set, get, async () => {
      const res = await hostApi.reorderClipEffects({
        clipNodeId,
        orderedComponentIndices,
      });
      return `Ordem dos efeitos atualizada no Premiere (${res.reorderedCount} efeito(s)).`;
    });
  },

  setTransitionEdge: (transitionEdge) => set({ transitionEdge }),

  prepareEffectBricksDrag: ({ label, hasVideo, hasAudio }) => {
    const { config } = get();
    if (!config.bricksEnabled) return null;
    const backend = getBackend();
    if (!backend) return null;
    return createBricksTempFile({
      tempDir: backend.cfg.getTempDir(),
      label: label || 'AlbertFX',
      durationSeconds: 0.034,
      hasVideo,
      hasAudio,
    });
  },

  finishEffectBricksDrop: async (opts) => {
    try {
      await executeGuardedEffectsApply(set, get, async () => {
        const res = await hostApi.dropBricksEffect({
          payloadKind: opts.payloadKind,
          effects: opts.effects,
          components: opts.components,
        });
        if (!res.dropped) {
          return get().effectsStatusNote ?? '';
        }
        await get().refreshSelection();
        const skipMsg =
          res.skipped.length > 0 ? ` | Ignorado(s): ${res.skipped.join(', ')}` : '';
        return `"${opts.label}" aplicado via drag em "${res.clipName ?? 'clipe'}" (${res.appliedCount} item(s))${skipMsg}.`;
      });
    } finally {
      removeBricksTempFileSafe(opts.tempBricksPath);
    }
  },

  setEffectFolderExpanded: (folderPath, expanded) =>
    set((s) => ({
      expandedEffectFolders: { ...s.expandedEffectFolders, [folderPath]: expanded },
    })),

  setEffectFoldersExpandedBatch: (patch) =>
    set((s) => ({
      expandedEffectFolders: { ...s.expandedEffectFolders, ...patch },
    })),

  setClipEffectParam: async (opts) => {
    if (opts.setTimeVarying !== undefined || opts.toggleKeyframeAtPlayhead) {
      try {
        await hostApi.setClipEffectParam(opts);
        await get().refreshClipEffects();
        await get().refreshAnimatedProperties();
      } catch (err) {
        set({ errorMessage: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    // Optimistic local param update for smooth Effect Controls scrubbing
    set((s) => {
      if (!s.clipEffectsState) return s;
      const comps = s.clipEffectsState.components.map((comp) => {
        if (comp.componentIndex !== opts.componentIndex) return comp;
        return {
          ...comp,
          properties: comp.properties.map((p) => {
            if (p.paramIndex !== opts.paramIndex) return p;
            if (opts.kind === 'color' && Array.isArray(opts.colorValue)) {
              return {
                ...p,
                colorValue: opts.colorValue as [number, number, number, number],
              };
            }
            return { ...p, value: opts.value };
          }),
        };
      });
      return { clipEffectsState: { ...s.clipEffectsState, components: comps } };
    });

    if (!isRunningInCep()) return;
    const channelKey = `fx:${opts.clipNodeId ?? 'sel'}:${opts.componentIndex}:${opts.paramIndex}`;
    try {
      await enqueueLatestWins(
        channelKey,
        () => hostApi.setClipEffectParam(opts).then(() => undefined),
        () => {
          void get().refreshClipEffects();
          void get().refreshAnimatedProperties();
        },
      );
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  saveMultiEffectPreset: async (name, componentIndices, folderPath = 'Albert Stacks') => {
    const cleanName = name.trim();
    if (!cleanName || componentIndices.length === 0) return false;
    const { clipEffectsState } = get();
    if (!clipEffectsState?.clipNodeId) return false;

    try {
      const captured = await hostApi.captureClipEffectsPreset({
        clipNodeId: clipEffectsState.clipNodeId,
        componentIndices,
      });
      if (!captured.components || captured.components.length === 0) return false;

      const preset = buildEffectStackPreset(cleanName, folderPath, captured.components);
      const backend = getBackend();
      if (backend) {
        const albertEffectPresets = backend.cfg.saveEffectPreset(preset);
        set({
          albertEffectPresets,
          effectsStatusNote: `Preset "${cleanName}" salvo (${preset.components.length} efeito(s)).`,
        });
      } else {
        set((s) => ({
          albertEffectPresets: [...s.albertEffectPresets, preset],
          effectsStatusNote: `Preset "${cleanName}" salvo (${preset.components.length} efeito(s)).`,
        }));
      }
      return true;
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  saveCatalogEffectsPreset: async (name, entries, folderPath = 'Albert Stacks') => {
    const cleanName = name.trim();
    if (!cleanName || entries.length === 0) return false;

    const components: EffectPresetComponentSnapshot[] = entries.map((e) => ({
      displayName: e.name,
      matchName: e.name,
      mediaType: e.kind === 'audioEffect' || e.kind === 'audioTransition' ? 'audio' : 'video',
      effectKind: e.kind,
      params: [],
    }));

    const preset = buildEffectStackPreset(cleanName, folderPath, components);
    try {
      const backend = getBackend();
      if (backend) {
        const albertEffectPresets = backend.cfg.saveEffectPreset(preset);
        set({
          albertEffectPresets,
          effectsStatusNote: `Preset "${cleanName}" salvo (${components.length} efeito(s)).`,
        });
      } else {
        set((s) => ({
          albertEffectPresets: [...s.albertEffectPresets, preset],
          effectsStatusNote: `Preset "${cleanName}" salvo (${components.length} efeito(s)).`,
        }));
      }
      return true;
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  applyEffectStackPreset: async (preset) => {
    const edge = get().transitionEdge;
    await executeGuardedEffectsApply(set, get, async () => {
      const res = await hostApi.applyEffectStackPreset({
        components: preset.components,
        ...(edge !== 'auto' ? { transitionEdge: edge } : {}),
      });
      if (res.appliedComponents === 0 && res.skippedComponents.length > 0) {
        throw new Error(
          `Preset "${preset.name}": nenhum efeito aplicado (${res.skippedComponents.join(', ')}).`,
        );
      }
      const skipMsg =
        res.skippedComponents.length > 0
          ? ` | Não aplicados: ${res.skippedComponents.join(', ')}`
          : '';
      return `Preset "${preset.name}": ${res.appliedComponents} efeito(s) aplicado(s), ${res.updatedParams} param(s)${skipMsg}.`;
    });
  },

  deleteEffectPreset: (presetId) => {
    const backend = getBackend();
    if (backend) {
      set((s) => ({
        albertEffectPresets: backend.cfg.deleteEffectPreset(presetId),
        selectedPresetIds: s.selectedPresetIds.filter((id) => id !== presetId),
      }));
    } else {
      set((s) => ({
        albertEffectPresets: s.albertEffectPresets.filter((p) => p.id !== presetId),
        selectedPresetIds: s.selectedPresetIds.filter((id) => id !== presetId),
      }));
    }
  },

  toggleFavoriteEffect: (effectKey) => {
    const backend = getBackend();
    if (backend) {
      set({ favoriteEffects: new Set(backend.cfg.toggleFavoriteEffect(effectKey)) });
    } else {
      const next = new Set(get().favoriteEffects);
      if (next.has(effectKey)) next.delete(effectKey);
      else next.add(effectKey);
      set({ favoriteEffects: next });
    }
  },

  importPrfpsetFile: async () => {
    const file = await pickPrfpsetFileDialog();
    if (!file) return;
    const backend = getBackend();
    if (!backend) return;
    const config = backend.cfg.addPrfpsetPath(file);
    const cachedIndex = backend.cfg.getCachedLibraryIndex();
    set({
      config,
      premiereEffectPresets: loadAllPremierePresets(
        collectExtraPrfpsetPaths(config, cachedIndex),
      ),
      effectsStatusNote: `Arquivo importado: ${file}`,
    });
  },
}));
