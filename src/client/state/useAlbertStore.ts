import { create } from 'zustand';
import type {
  AlbertConfig,
  AlbertLanguage,
  AnimatedKeyframeSnapshot,
  AnimatedPropertiesState,
  AssetItem,
  ClipEffectComponentInfo,
  ClipEffectsSelectionState,
  CurveBackupRecord,
  CurveSegmentAnchorSnapshot,
  CurveSegmentMetaRecord,
  CurveSegmentMetaSpec,
  CurvesHistoryState,
  CurvesUndoEntry,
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
  SavedCurvePreset,
  SequenceFramePreviewResult,
  TransitionPlacement,
  ConciergeUsageMap,
  EtiquetteDspOptions,
  EtiquetteHostState,
  EtiquettePrefs,
  EtiquetteRunSummary,
  EtiquetteScope,
  FolioNoteDocument,
  FolioNoteSummary,
  FolioPlayheadInfo,
  FolioProjectState,
  FolioScope,
  FolioSequenceInfo,
  TrayClipEntry,
  TrayInsertOptions,
  TrayItem,
  TrayProfile,
  UpdaterConfig,
  UpdaterStateSnapshot,
  ValetButtonDef,
  ValetButtonSlot,
  ValetProfile,
  ValetSlotAction,
} from '../../shared/types';
import {
  CURRENT_MOGRT_DEFINITION_SCHEMA_VERSION,
  DEFAULT_UPDATER_ALLOWED_HOSTS,
  DEFAULT_UPDATER_MANIFEST_URL,
  MogrtControlType,
  PLATES_FOLDER_NAME,
} from '../../shared/types';
import {
  DEFAULT_CONCIERGE_COMMAND_SHORTCUT,
  DEFAULT_CONCIERGE_SHORTCUT,
} from '../../shared/shortcuts';
import { normalizeAlbertLanguage, pickLocale } from '../../shared/i18n';
import { cepPathToFs } from '../../shared/cepPaths';
import {
  applyCurvesHistoryStateToClipEffects,
  areCurvesHistoryStatesEqual,
  captureCurvesHistoryState,
  pushCurvesUndoEntry,
} from './curvesUndoHelpers';
import {
  bakeCurveSegment,
  bakePropertySegments,
  isValidCurveTuple,
  TICKS_PER_SECOND,
  type CurveTuple,
} from '../../shared/curvesMath';
import {
  findDenseCurveSpanToUnbake,
  getTransformControlSpec,
  makeCurveSegmentKey,
  reconcileParamKeyframesWithCurveMeta,
  reconcileWithExternalDenseCollapse,
  TRANSFORM_MOTION_CONTROLS,
  valuesMatch,
  type ReconcilableKeyframe,
  type TransformControlId,
} from '../../shared/curvesTransform';
import { ConfigStore, getDefaultDataDir, type AlbertUiState } from '../../node/configStore';
import { isSafeRecordKey, writeAtomicUtf8 } from '../../node/atomicFs';
import { ValetStore } from '../../node/valetStore';
import { TrayStore, type TrayScope } from '../../node/trayStore';
import {
  ensureSyntheticMediaPrprojFile,
  resolveDefaultTextMogrtPath,
  type SyntheticMediaPrprojSpec,
} from '../../node/valetPrprojBuilder';
import {
  ensureControlSurfaceSettingsXml,
  execControlSurfaceCommand,
  getControlSurfaceInstallPaths,
  isControlSurfacePluginInstalled,
  pingControlSurface,
  readControlSurfaceStatus,
  startControlSurfaceHotkeyWatcher,
} from '../../node/controlSurfaceClient';
import { readPausedEffects, readPausedEffectsChecked, writePausedEffects } from '../../node/pausedEffectsStore';
import { pauseEffect, resumeEffect, type EffectPauseDeps } from '../effectPause';
import { releaseWhenSettled, withTimeout } from '../withTimeout';
import {
  assetFolderFor,
  assetNameFor,
  cleanAssetName,
  burstSignature,
  classifyAsset,
  deriveGraphicName,
  findNewClips,
  isGenericAssetName,
  uniqueTrayName,
} from '../../shared/assetWatch';
import { trayNeedsPreview, trayTimelineRange } from '../../shared/trayBrowse';
import { downscaleFramesToThumbnails } from '../frameThumbnails';
import { albertCreatedClipsSince } from '../hostActivity';
import { mergePausedWithDisk, shiftPositionsAfterDiscard, type PausedEffect } from '../../shared/pausedEffects';
import {
  ensureUxpBridgeServer,
  isUxpBridgeConnected,
  sendUxpBridgeCommand,
} from '../../node/uxpBridgeServer';
import {
  buildTrayComponentsHaveKeyframes,
  enrichAnimatedPropertiesWithUxpKeyframes,
  enrichClipEffectsStateWithUxpKeyframes,
  enrichPresetComponentsWithUxpKeyframes,
  enrichTrayItemWithUxpKeyframes,
  lookupCachedKeyframeInterp,
  type UxpInspectedClipMeta,
} from '../../shared/keyframeEnrichment';
import { ensurePackagedMogrtFromAegraphic } from '../../node/mogrtPackager';
import {
  copyPngToClipboard,
  readClipboardImageToPng,
  resolvePortableFreezePngPath,
} from '../../node/clipboardImageBridge';
import {
  armDetachedSwap,
  checkRemoteManifest,
  downloadAndStageUpdate,
  readInstalledAlbertVersion,
  readPendingUpdaterResult,
  stageUpdateFromPackage,
} from '../../node/updaterStore';
import { filterAssets, scanLibraries } from '../../node/libraryScanner';
import { PreviewGenerator } from '../../node/previewGenerator';
import { createBricksTempFile, removeBricksTempFileSafe } from '../../node/bricksBuilder';
import { listSystemFonts } from '../../node/fontEnumerator';
import { parseAegraphicFile, parseMogrtFile } from '../../node/mogrtParser';
import { loadAllPremierePresets, parsePrfpsetXml } from '../../node/prfpsetParser';
import { getNodeModule, isNodeAvailable } from '../../node/fsBridge';
import {
  ensureHostInitialized,
  focusAlbertExtensionPanel,
  hostApi,
  isRunningInCep,
  openDirectoryInExplorer,
  pickFolderDialog,
  pickLocalFilesDialogAsync,
  pickPrfpsetFileDialog,
  setCepBridgeLanguage,
  subscribeHostEvent,
  type SequenceSnapshotInfo,
  type TrayInsertHostPayload,
  type TrayInsertHostResult,
  type TrayPendingAdjustmentClipInfo,
  type TrayPlacedClipLocator,
} from '../cepBridge';
import {
  EtiquetteCancelledError,
  resolveEtiquetteOutputDir,
  runEtiquettePipeline,
  type EtiquetteCancelToken,
  type EtiquetteProgressEvent,
} from '../../node/etiquetteRunner';
import {
  createFolioNote as createFolioNoteFile,
  importFolioImageFromUrlOrData,
  importFolioMarkdownFiles,
  listFolioNotes,
  readFolioNote as readFolioNoteFile,
  renameFolioNote as renameFolioNoteFile,
  resolveFolioNotebookDir,
  restoreFolioNote as restoreFolioNoteFile,
  saveFolioNote as saveFolioNoteFile,
  toggleFolioTaskInFile,
  trashFolioNote as trashFolioNoteFile,
} from '../../node/folioStore';
import { buildEnrichedPropertyTree, patchPropertyTreeValue } from './selectionEnricher';
import { isTransitionPresetWithParams } from '../../shared/effectsUtils';
import { disabledModulesFor } from '../../shared/features';
import {
  activateTab,
  addTabToGroup,
  closeTab,
  createSinglePaneWorkspace,
  createWorkspacePreset,
  stripModules,
  createWorkspaceTabForState,
  cycleFocusedGroup,
  cycleGroupTab,
  findGroup,
  focusAdjacentGroup,
  getGroupOrder,
  moveTab,
  normalizeWorkspaceState,
  resizeSplitByDirection,
  rotateParentSplit,
  splitAutoBsp,
  splitGroup,
  swapAdjacentInDirection,
  swapGroups,
  toggleMaximizeGroup,
  type EffectsSubViewMode,
  type WorkspaceLayoutState,
  type WorkspaceModuleId,
  type WorkspacePresetId,
} from '../workspace/workspaceTree';
import type { WorkspaceCommand } from '../workspace/workspaceCommands';
import { isNativeAssetDragReady } from '../workspace/assetDragBridge';
import { coalesce } from '../coalesce';
import {
  buildComponentResetParams,
  inferEffectParamResetSpec,
} from '../components/effectControlsHelpers';

export type ActiveTab = WorkspaceModuleId;

export interface SavedWorkspacePreset {
  id: string;
  name: string;
  layout: WorkspaceLayoutState;
  updatedAt: string;
}

export const filterWorkspaceAssets = filterAssets;

const WORKSPACE_LAYOUT_STORAGE_KEY = 'albert.workspace.layout.v1';
const WORKSPACE_PRESETS_STORAGE_KEY = 'albert.workspace.presets.v1';
const CONFIG_STORAGE_KEY = 'albert.config.v1';

let stopControlSurfaceHotkeyWatcher: (() => void) | null = null;

let pauseEffectBusy = false;
/** Paused entries the user resumed or discarded in this session: never resurrected from a stale disk read. */
const resolvedPausedIds = new Set<string>();
/**
 * The message of the last failed clip-effects refresh. A later successful refresh clears effectsError only when
 * it still shows exactly that message (so an action error that replaced it is never wiped): refusals from user actions (lossy pause, unconfirmed restore, apply failures)
 * must stay up until dismissed or replaced, even though the panel refreshes every ~600 ms and again right after
 * each action.
 */
let refreshErrorMessage: string | null = null;
/** How long a host call may take before the panel stops waiting and releases its lock. */
const EFFECTS_APPLY_TIMEOUT_MS = 120_000;
const PAUSE_EFFECT_TIMEOUT_MS = 180_000;

function safeReadPausedEffects(): PausedEffect[] {
  try {
    return isNodeAvailable() ? readPausedEffects() : [];
  } catch {
    return [];
  }
}

function describePauseFailure(
  r: Exclude<Awaited<ReturnType<typeof pauseEffect>>, { ok: true }>,
  lang: AlbertLanguage | undefined,
): string {
  switch (r.code) {
    case 'NO_CLIP':
      return pickLocale(lang, 'Select a clip on the timeline first.', 'Selecione um clipe na timeline primeiro.');
    case 'STALE':
      return pickLocale(
        lang,
        'The clip or its effects changed. Nothing was paused; try again.',
        'O clipe ou os efeitos mudaram. Nada foi pausado; tente de novo.',
      );
    case 'INTRINSIC':
      return pickLocale(
        lang,
        'Built-in effects (Motion, Opacity) cannot be paused by Albert.',
        'Efeitos nativos (Motion, Opacity) não podem ser pausados pelo Albert.',
      );
    case 'LOSSY':
      return pickLocale(
        lang,
        'This effect has data Albert cannot save safely (masks, plug-in private data). Nothing was removed.',
        'Este efeito tem dados que o Albert não consegue guardar com segurança (máscaras, dados do plugin). Nada foi removido.',
      );
    case 'CAPTURE_FAILED':
      return pickLocale(
        lang,
        `Could not read the effect, nothing was removed: ${r.detail}`,
        `Não foi possível ler o efeito, nada foi removido: ${r.detail}`,
      );
    case 'SAVE_FAILED':
      return pickLocale(
        lang,
        `Could not save the effect to disk, nothing was removed: ${r.detail}`,
        `Não foi possível guardar o efeito em disco, nada foi removido: ${r.detail}`,
      );
    case 'REMOVE_FAILED':
      return pickLocale(
        lang,
        `Premiere refused to remove the effect: ${r.detail}`,
        `O Premiere recusou remover o efeito: ${r.detail}`,
      );
    case 'REMOVE_UNCERTAIN':
      return pickLocale(
        lang,
        'Could not confirm whether the effect left the clip. Its settings were saved: check the clip, then restore it from the paused row or discard the row.',
        'Não foi possível confirmar se o efeito saiu do clipe. Os ajustes foram guardados: confira o clipe e restaure pela linha de pausados ou descarte a linha.',
      );
    case 'REMOVE_UNCONFIRMED':
      return pickLocale(
        lang,
        'Could not confirm the effect was removed, so it was not paused. Check the clip.',
        'Não foi possível confirmar a remoção, então o efeito não foi pausado. Confira o clipe.',
      );
  }
}

function describeResumeFailure(
  r: Exclude<Awaited<ReturnType<typeof resumeEffect>>, { ok: true }>,
  lang: AlbertLanguage | undefined,
): string {
  switch (r.code) {
    case 'WRONG_CLIP':
      return pickLocale(
        lang,
        'Select the clip this effect came from to restore it.',
        'Selecione o clipe de onde este efeito veio para restaurá-lo.',
      );
    case 'APPLY_FAILED':
      return pickLocale(
        lang,
        `Could not restore the effect (the saved copy was kept): ${r.detail}`,
        `Não foi possível restaurar o efeito (a cópia guardada foi mantida): ${r.detail}`,
      );
    case 'APPLY_UNCONFIRMED':
      return pickLocale(
        lang,
        'Could not confirm the effect came back. The saved copy was kept; check the clip before trying again.',
        'Não foi possível confirmar que o efeito voltou. A cópia guardada foi mantida; confira o clipe antes de tentar de novo.',
      );
  }
}

function buildEffectPauseDeps(
  set: (partial: Partial<AlbertStoreState>) => void,
  get: () => AlbertStoreState,
): EffectPauseDeps {
  return {
    getState: () => hostApi.getClipEffectsState(),
    captureComponent: async (clipNodeId, componentIndex) => {
      const captured = await hostApi.captureClipEffectsPreset({
        clipNodeId,
        componentIndices: [componentIndex],
      });
      const components = captured.components ?? [];
      if (buildTrayComponentsHaveKeyframes(components)) {
        const uxpClips = await inspectActiveSelectionKeyframesViaUxp();
        if (uxpClips.length > 0) enrichPresetComponentsWithUxpKeyframes(components, uxpClips);
      }
      return components;
    },
    removeComponent: (clipNodeId, componentIndex) => hostApi.removeClipEffect({ clipNodeId, componentIndex }),
    applySnapshot: async (clipNodeId, components) => {
      const res = await hostApi.applyEffectStackPreset({
        components,
        onlyClipNodeId: clipNodeId,
        exactCurve: true,
      });
      return {
        appliedComponents: res.appliedComponents,
        skippedComponents: res.skippedComponents,
        createdDomIndices: res.createdDomIndices,
      };
    },
    reorder: async (clipNodeId, orderedComponentIndices) => {
      await hostApi.reorderClipEffects({ clipNodeId, orderedComponentIndices });
    },
    loadPaused: () => get().pausedEffects,
    savePaused: (items) => {
      // Never overwrite entries this panel has not seen (e.g. the file was locked when it started).
      const disk = readPausedEffectsChecked();
      if (disk.status === 'io-error') throw new Error('PAUSED_FILE_LOCKED');
      const merged = mergePausedWithDisk(items, disk.items, resolvedPausedIds);
      writePausedEffects(merged);
      set({ pausedEffects: merged });
    },
    forgetPaused: (id) => {
      resolvedPausedIds.add(id);
      const next = get().pausedEffects.filter((p) => p.id !== id);
      set({ pausedEffects: next });
      writePausedEffects(next);
    },
    newId: () => `paused-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    now: () => new Date().toISOString(),
  };
}
let lastConciergeTriggerMs = 0;

export function markConciergeTriggeredNow(): void {
  lastConciergeTriggerMs = Date.now();
}

export function isWithinConciergeTriggerDebounce(windowMs = 260): boolean {
  return Date.now() - lastConciergeTriggerMs < windowMs;
}

function readPersistedWorkspaceLayout(): WorkspaceLayoutState {
  if (typeof window === 'undefined') return createSinglePaneWorkspace('browse');
  try {
    const raw = window.localStorage.getItem(WORKSPACE_LAYOUT_STORAGE_KEY);
    if (!raw) return createSinglePaneWorkspace('browse');
    return normalizeWorkspaceState(JSON.parse(raw), 'browse');
  } catch {
    return createSinglePaneWorkspace('browse');
  }
}

function hasLocalStorageItem(key: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(key) !== null;
  } catch {
    return false;
  }
}

function writePersistedWorkspaceLayout(layout: WorkspaceLayoutState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WORKSPACE_LAYOUT_STORAGE_KEY, JSON.stringify(layout));
  } catch {
    // ignore CEP localStorage quota errors
  }
}

function parseWorkspacePresetsList(parsed: unknown): SavedWorkspacePreset[] {
  if (!Array.isArray(parsed)) return [];
  const valid: SavedWorkspacePreset[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.id !== 'string' || typeof rec.name !== 'string' || !rec.name.trim()) continue;
    valid.push({
      id: rec.id,
      name: rec.name.trim(),
      layout: normalizeWorkspaceState(rec.layout, 'browse'),
      updatedAt:
        typeof rec.updatedAt === 'string' && rec.updatedAt
          ? rec.updatedAt
          : new Date(0).toISOString(),
    });
  }
  return valid;
}

function readPersistedWorkspacePresets(): SavedWorkspacePreset[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(WORKSPACE_PRESETS_STORAGE_KEY);
    if (!raw) return [];
    return parseWorkspacePresetsList(JSON.parse(raw));
  } catch {
    return [];
  }
}

function writePersistedWorkspacePresets(presets: SavedWorkspacePreset[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WORKSPACE_PRESETS_STORAGE_KEY, JSON.stringify(presets));
  } catch {
    // ignore storage errors
  }
}

function readPersistedStandaloneConfig(): Partial<AlbertConfig> | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CONFIG_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Partial<AlbertConfig>;
  } catch {
    return null;
  }
}

function writePersistedStandaloneConfig(config: AlbertConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // ignore storage quota errors
  }
}

function syncUiStatePatchToDisk(patch: Partial<AlbertUiState>): void {
  if (!isNodeAvailable()) return;
  try {
    const backend = getBackend();
    if (backend && typeof backend.cfg.updateUiState === 'function') {
      backend.cfg.updateUiState(patch);
    }
  } catch {
    // Best-effort UI layout sync; never break interactive drag/panel resizing
  }
}

function safeLoad<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

function resolveFocusedModule(layout: WorkspaceLayoutState): ActiveTab {
  const focused = findGroup(layout.root, layout.focusedGroupId) ?? getGroupOrder(layout.root)[0];
  const tab = focused ? layout.tabsById[focused.activeTabId] : undefined;
  return tab?.module ?? 'browse';
}

function isAnyCurvesPaneActive(layout: WorkspaceLayoutState): boolean {
  const groups = getGroupOrder(layout.root);
  if (layout.maximizedGroupId) {
    const maxG = groups.find((g) => g.id === layout.maximizedGroupId);
    return Boolean(maxG && layout.tabsById[maxG.activeTabId]?.module === 'curves');
  }
  return groups.some((g) => layout.tabsById[g.activeTabId]?.module === 'curves');
}

export type { CurveBackupRecord };

interface AlbertStoreState {
  initialized: boolean;
  scanning: boolean;
  statusMessage: string | null;
  errorMessage: string | null;
  hostInitError: string | null;
  hostVersion: string | null;
  hostJsxStamp: string | null;
  inPremiere: boolean;

  activeTab: ActiveTab;
  workspace: WorkspaceLayoutState;
  workspacePresets: SavedWorkspacePreset[];
  commandBarOpen: boolean;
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
  curvePresets: SavedCurvePreset[];
  curveMetaByClip: Record<string, CurveSegmentMetaRecord>;
  curvesUndoByClip: Record<string, CurvesUndoEntry[]>;
  curvesRedoByClip: Record<string, CurvesUndoEntry[]>;
  selectedTransformByClip: Record<string, number>;
  previewingCurveSegment: boolean;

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
  effectsInteractionDepth: number;
  transitionEdge: TransitionPlacement;

  initialize: () => Promise<void>;
  refreshLibraries: () => Promise<void>;
  browseSidebarWidth: number | null;
  browseSidebarHeight: number | null;
  curvesLayoutPrefs: unknown | null;
  setBrowseSidebarSize: (size: { width?: number; height?: number }) => void;
  setCurvesLayoutPrefs: (prefs: unknown) => void;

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
  openInSourceMonitor: (item: AssetItem) => Promise<void>;
  prepareBricksDrag: (item: AssetItem) => string | null;
  finishBricksDrop: (
    item: AssetItem,
    opts?: { tempBricksPath?: string | null; droppedInsideAlbert?: boolean },
  ) => Promise<void>;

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
  undo: (opts?: { scope?: 'curves' | 'auto' }) => Promise<void>;
  redo: (opts?: { scope?: 'curves' | 'auto' }) => Promise<void>;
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
  selectTransformForClip: (clipNodeId: string, componentIndex: number) => void;
  ensureManagedTransformForClip: (clipNodeId?: string) => Promise<number | null>;
  createAdditionalTransformForClip: (clipNodeId?: string) => Promise<number | null>;
  setCurvesTransformParam: (opts: {
    clipNodeId?: string;
    controlId: TransformControlId;
    value?: unknown;
    setTimeVarying?: boolean;
    toggleKeyframeAtPlayhead?: boolean;
  }) => Promise<void>;
  resetCurvesTransformEffect: (opts?: {
    clipNodeId?: string;
    componentIndex?: number;
  }) => Promise<void>;
  moveCurvesTransformKeyframe: (opts: {
    clipNodeId?: string;
    componentIndex: number;
    paramIndex: number;
    kind: string;
    oldTicks: string;
    newOffsetRatio: number;
    newValue?: unknown;
  }) => Promise<void>;
  removeCurvesTransformKeyframe: (opts: {
    clipNodeId?: string;
    componentIndex: number;
    paramIndex: number;
    ticks: string;
  }) => Promise<void>;
  removeCurvesTransformKeyframes: (
    targets: Array<{
      clipNodeId?: string;
      componentIndex: number;
      paramIndex: number;
      ticks: string;
    }>,
  ) => Promise<void>;
  applyCurveToTransformSegment: (opts: {
    clipNodeId?: string;
    controlId?: TransformControlId;
    componentIndex?: number;
    paramIndex?: number;
    kind?: string;
    segmentIndex: number | null;
    curve: CurveTuple;
    samples: number;
  }) => Promise<void>;
  applyCurveToTransformTargets: (opts: {
    clipNodeId?: string;
    componentIndex?: number;
    targets: Array<{
      controlId: TransformControlId;
      paramIndex?: number;
      kind?: string;
      segmentIndex: number | null;
    }>;
    curve: CurveTuple;
    samples: number;
  }) => Promise<void>;
  clearCurvesSegmentBaking: (opts: {
    clipNodeId?: string;
    componentIndex: number;
    paramIndex: number;
    segmentIndex: number;
  }) => Promise<void>;
  clearAppliedCurvesToEndpoints: (opts: {
    clipNodeId?: string;
    componentIndex?: number;
    targets: Array<{
      controlId: TransformControlId;
      paramIndex?: number;
      segmentIndex: number | null;
    }>;
  }) => Promise<void>;
  saveCustomCurvePreset: (name: string, curve: CurveTuple) => boolean;
  deleteCustomCurvePreset: (presetId: string) => void;
  previewSegmentOnPremiere: (opts: {
    clipNodeId?: string;
    startRatio: number;
    endRatio: number;
    durationSeconds?: number;
  }) => Promise<void>;
  stopPreviewOnPremiere: () => Promise<void>;

  refreshEffectsCatalog: () => Promise<void>;
  refreshClipEffects: (opts?: { fromPoll?: boolean }) => Promise<void>;
  refreshEffectPresets: () => void;
  beginEffectsInteraction: () => void;
  endEffectsInteraction: () => void;
  scrubClipPlayhead: (ratio: number) => Promise<void>;
  moveClipEffectKeyframe: (opts: {
    clipNodeId?: string;
    componentIndex: number;
    paramIndex: number;
    kind: string;
    oldTicks: string;
    newOffsetRatio: number;
    newValue?: unknown;
    interp?: number;
  }) => Promise<void>;
  applyInstalledEffect: (effectName: string, effectKind: InstalledEffectCategory) => Promise<void>;
  applyConciergeCatalogEffect: (
    effectName: string,
    effectKind: InstalledEffectCategory,
    itemId: string,
  ) => Promise<void>;
  applyConciergePreset: (preset: EffectStackPreset, itemId: string) => Promise<void>;
  recordConciergeUse: (itemId: string) => void;
  openConcierge: (mode?: 'concierge' | 'cmd') => void;
  triggerConciergeFromNativeHotkey: (mode?: 'concierge' | 'cmd') => void;
  refreshConciergeTargetState: () => Promise<void>;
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
  /** Effects the user paused in Albert (removed from the clip, state kept on disk). */
  pausedEffects: PausedEffect[];
  pauseClipEffect: (componentIndex: number) => Promise<void>;
  resumePausedEffect: (pausedId: string) => Promise<void>;
  discardPausedEffect: (pausedId: string) => void;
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
    droppedInsideAlbert?: boolean;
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
  removeClipEffectKeyframe: (opts: {
    clipNodeId?: string;
    componentIndex: number;
    paramIndex: number;
    ticks: string;
  }) => Promise<void>;
  removeClipEffectKeyframes: (
    items: Array<{
      clipNodeId?: string;
      componentIndex: number;
      paramIndex: number;
      ticks: string;
    }>,
  ) => Promise<void>;
  resetClipEffectParam: (opts: {
    clipNodeId?: string;
    componentIndex: number;
    paramIndex: number;
  }) => Promise<void>;
  resetClipEffectComponent: (opts: {
    clipNodeId?: string;
    componentIndex: number;
  }) => Promise<void>;
  saveMultiEffectPreset: (name: string, componentIndices: number[], folderPath?: string) => Promise<boolean>;
  saveCatalogEffectsPreset: (
    name: string,
    entries: Array<{ name: string; kind: InstalledEffectCategory }>,
    folderPath?: string,
  ) => Promise<boolean>;
  /** Saves already captured effects (for example from a Tray clip) as a new plate. Returns false when it is not valid. */
  addPlateFromComponents: (name: string, components: EffectPresetComponentSnapshot[], folderPath?: string) => boolean;
  applyEffectStackPreset: (preset: EffectStackPreset) => Promise<void>;
  deleteEffectPreset: (presetId: string) => void;
  /** Saves an edited plate (name, folder, effect order, removed effects) in place. Returns false when it is not valid. */
  updateEffectPreset: (preset: EffectStackPreset) => boolean;
  /** Puts Trays' captured effects in one of the user's folders (null: back to the Tray's own folder). */
  setTrayEffectFolder: (trayIds: string[], folder: string | null) => void;
  toggleFavoriteEffect: (effectKey: string) => void;
  togglePinnedEffectFolder: (folderPath: string) => void;
  importPrfpsetFile: () => Promise<void>;

  clearEffectsError: () => void;
  clearError: () => void;

  commandBarMode: 'concierge' | 'cmd';
  conciergeUsage: ConciergeUsageMap;
  conciergeTargetState: {
    hasSequence: boolean;
    selectedCount: number;
    playheadCount: number;
    hasTargetedTrack: boolean;
    mode: 'selection' | 'playhead' | 'none';
  } | null;

  etiquetteState: EtiquetteHostState | null;
  etiquettePrefs: EtiquettePrefs;
  etiquetteRunning: boolean;
  etiquetteProgress: EtiquetteProgressEvent | null;
  etiquetteSummary: EtiquetteRunSummary | null;
  etiquetteError: string | null;

  folioScope: FolioScope;
  folioProjectState: FolioProjectState | null;
  folioUnsavedProject: boolean;
  folioNotebookDir: string | null;
  folioNotes: FolioNoteSummary[];
  folioActiveNote: FolioNoteDocument | null;
  folioSequences: FolioSequenceInfo[];
  folioTrashToast: { trashedName: string; originalFile: string; dir: string; title: string } | null;
  folioStatus: string | null;
  folioError: string | null;

  refreshEtiquetteState: () => Promise<void>;
  updateEtiquettePrefs: (patch: Partial<EtiquettePrefs>) => void;
  runEtiquetteLeveling: (
    trackIndices?: number[],
    advancedOpts?: Partial<EtiquetteDspOptions>,
  ) => Promise<void>;
  cancelEtiquetteLeveling: () => void;
  openEtiquetteOutputFolder: (dir?: string) => void;

  refreshFolioWorkspace: (opts?: { scope?: FolioScope; preserveActive?: boolean }) => Promise<void>;
  setFolioScope: (scope: FolioScope) => Promise<void>;
  selectFolioNote: (file: string) => void;
  createFolioNote: (title?: string) => FolioNoteDocument | null;
  saveFolioActiveNote: (
    markdown: string,
    opts?: { overwriteExternal?: boolean },
  ) => { conflictBackupFile?: string } | null;
  renameFolioNote: (oldFile: string, newTitle: string) => void;
  trashFolioNote: (file: string) => void;
  undoFolioTrash: () => void;
  dismissFolioTrashToast: () => void;
  toggleFolioTask: (file: string, line: number, checked: boolean) => void;
  importFolioNotesFromDialog: () => Promise<void>;
  importFolioImageFromDialog: () => Promise<string | null>;
  importFolioImageFromUrlOrFile: (src: string, slug?: string) => Promise<string | null>;
  openFolioFolderInExplorer: () => void;
  listFolioSequences: () => Promise<FolioSequenceInfo[]>;
  getFolioPlayheadForChip: () => Promise<FolioPlayheadInfo | null>;
  jumpToFolioChip: (chip: {
    sequenceID?: string;
    name?: string;
    ticks?: string;
  }) => Promise<boolean>;

  setCommandBarOpen: (open: boolean) => void;
  setWorkspace: (
    updater: WorkspaceLayoutState | ((prev: WorkspaceLayoutState) => WorkspaceLayoutState),
  ) => void;
  focusOrOpenModuleInWorkspace: (
    module: WorkspaceModuleId,
    opts?: { splitRight?: boolean; effectsSubView?: EffectsSubViewMode },
  ) => void;
  applyBuiltinWorkspacePreset: (presetId: WorkspacePresetId) => void;
  saveCustomWorkspacePreset: (name: string) => boolean;
  applyCustomWorkspacePreset: (presetId: string) => void;
  deleteCustomWorkspacePreset: (presetId: string) => void;
  executeWorkspaceCommand: (
    cmd: WorkspaceCommand,
    viewport?: { width: number; height: number },
  ) => boolean;
  registerClipEffectsSync: () => () => void;

  valetProfiles: ValetProfile[];
  activeValetProfileId: string;
  valetEditMode: boolean;
  valetEditorOpen: boolean;
  valetEditingButton: ValetButtonDef | null;
  valetPrefillSlot: ValetButtonSlot | null;
  valetBusy: boolean;
  valetStatus: string | null;
  valetWarning: string | null;
  valetError: string | null;

  traysScope: TrayScope;
  traysProjectPath: string | null;
  traysProjectName: string | null;
  traysProfiles: TrayProfile[];
  activeTraysProfileId: string;
  traysItems: TrayItem[];
  traysBusy: boolean;
  /** Import mode: every new clip that shows up in the sequence is saved as a Tray (see assetWatchTick). */
  assetWatch: AssetWatchState;
  traysStatus: string | null;
  traysError: string | null;
  traysWarning: string | null;

  updaterState: UpdaterStateSnapshot;
  updaterStagedDir: string | null;
  updaterStagedVersion: string | null;

  setValetEditMode: (enabled: boolean) => void;
  loadValetProfiles: () => void;
  setActiveValetProfile: (profileId: string) => void;
  createValetProfile: (
    name: string,
    opts?: { copyFromProfileId?: string; columns?: number },
  ) => ValetProfile | null;
  deleteValetProfile: (profileId: string) => void;
  setValetProfileColumns: (profileId: string, columns: number) => void;
  upsertValetButton: (button: ValetButtonDef) => boolean;
  removeValetButton: (buttonId: string) => void;
  reorderValetButtons: (orderedIds: string[]) => void;
  importValetProfileFromFile: (filePath?: string, rawJson?: string) => Promise<void>;
  exportValetProfileToFile: (profileId: string, outPath?: string) => string | null;
  clearValetFeedback: () => void;
  openValetSlotEditor: (opts?: {
    button?: ValetButtonDef | null;
    prefillSlot?: ValetButtonSlot | null;
  }) => void;
  closeValetSlotEditor: () => void;
  captureSequenceFrameDataUrl: (stepFrames?: number) => Promise<SequenceFramePreviewResult>;
  runValetSlotAction: (action: ValetSlotAction, slotLabel?: string) => Promise<void>;

  refreshTrays: (opts?: { scope?: TrayScope; preserveActive?: boolean }) => Promise<void>;
  setTraysScope: (scope: TrayScope) => Promise<void>;
  setActiveTraysProfile: (profileId: string) => void;
  createTraysProfile: (name: string) => TrayProfile | null;
  deleteTraysProfile: (profileId: string) => void;
  captureTrayFromTimeline: (opts?: {
    id?: string;
    name?: string;
    folder?: string;
    includeEffects?: boolean;
    defaultInsertOptions?: Partial<TrayInsertOptions>;
  }) => Promise<TrayItem | null>;
  clearTraysFeedback: () => void;
  insertTrayItem: (tray: TrayItem, opts?: Partial<TrayInsertOptions>) => Promise<void>;
  prepareTrayBricksDrag: (tray: TrayItem) => string | null;
  finishTrayBricksDrop: (opts: {
    tray: TrayItem;
    tempBricksPath?: string | null;
    droppedInsideAlbert?: boolean;
  }) => Promise<void>;
  updateTrayItem: (item: TrayItem) => void;
  startAssetWatch: (opts: { removeAfter: boolean }) => Promise<void>;
  /** Renames generic "Graphic" trays and moves imported ("AC - ...") trays into the folder their type belongs to. */
  repairAssetTrays: () => void;
  /** Builds the animated preview of imported trays that have none, from their clips still on the timeline. */
  generateMissingTrayPreviews: () => Promise<void>;
  stopAssetWatch: () => void;
  duplicateTrayItem: (itemId: string) => void;
  deleteTrayItem: (itemId: string) => void;
  importTraysProfileFromFile: (filePath?: string, rawJson?: string) => Promise<void>;
  exportTraysProfileToFile: (profileId: string, outPath?: string) => string | null;

  updateUpdaterConfig: (patch: Partial<UpdaterConfig>) => void;
  checkForAlbertUpdates: () => Promise<void>;
  /** True when a package is staged and ready to arm; false (with updaterState.lastError) otherwise. */
  downloadAndStageAlbertUpdate: () => Promise<boolean>;
  armAlbertUpdateInstall: () => Promise<void>;
  installLocalUpdatePackage: (zipPath?: string) => Promise<void>;
  dismissUpdaterBanner: () => void;
  refreshPendingUpdaterStatus: () => void;
}

/**
 * Grabs a poster for a MOGRT from the clip that was just placed on the timeline (two sample points, first one that
 * decodes wins). Opportunistic and fire-and-forget: a failure here must never fail the insertion that triggered it.
 */
function captureMogrtPosterInBackground(
  item: AssetItem,
  clipNodeId: string | null | undefined,
  onPoster: (poster: NonNullable<Awaited<ReturnType<PreviewGenerator['finalizeCapturedMogrtPoster']>>>) => void,
): void {
  const backend = getBackend();
  if (!backend || !isRunningInCep()) return;
  void (async () => {
    try {
      const targetPng = backend.prev.getMogrtCaptureTargetPath(item);
      for (const ratio of [0.45, 0.72]) {
        const cap = await hostApi.captureClipPreviewFrame({
          clipNodeId: clipNodeId ?? undefined,
          outputPath: targetPng,
          sampleRatio: ratio,
        });
        if (!cap.ok) continue;
        const finalized = await backend.prev.finalizeCapturedMogrtPoster(item, targetPng);
        if (finalized) {
          onPoster(finalized);
          break;
        }
      }
    } catch {
      // intentionally ignored
    }
  })();
}

let storeBackend: ConfigStore | null = null;
let previewGen: PreviewGenerator | null = null;
let activeScanToken = 0;
let activeClipEffectsRefreshToken = 0;
/** Latest-call-wins guards: a slower, older host read must not overwrite the state a newer one just wrote. */
let activeSelectionRefreshToken = 0;
let activeAnimatedPropsRefreshToken = 0;
let applyEffectsInFlight = false;
let clipEffectsRefreshPromise: Promise<void> | null = null;
let clipEffectsRefreshQueued = false;
let missedClipEffectsRefreshDuringInteraction = false;

const inFlightEnsureTransformByClip = new Map<string, Promise<number | null>>();
const inFlightUniformScaleFixByComp = new Map<string, Promise<void>>();
const clipEffectsSyncSubscribers = new Set<symbol>();
let clipEffectsSyncTimer: ReturnType<typeof setInterval> | null = null;
const initialEffectBaselinesByClip = new Map<string, Map<string, ClipEffectComponentInfo>>();

function recordInitialBaselines(state: ClipEffectsSelectionState | null | undefined): void {
  if (!state || !state.clipNodeId || state.components.length === 0) return;
  let clipMap = initialEffectBaselinesByClip.get(state.clipNodeId);
  if (!clipMap) {
    if (initialEffectBaselinesByClip.size >= 80) {
      const oldestKey = initialEffectBaselinesByClip.keys().next().value;
      if (oldestKey !== undefined) initialEffectBaselinesByClip.delete(oldestKey);
    }
    clipMap = new Map<string, ClipEffectComponentInfo>();
    initialEffectBaselinesByClip.set(state.clipNodeId, clipMap);
  }
  for (const comp of state.components) {
    const compKey = `${comp.componentIndex}:${comp.matchName || comp.displayName}`;
    if (!clipMap.has(compKey)) {
      clipMap.set(compKey, {
        ...comp,
        properties: comp.properties.map((p) => ({
          ...p,
          value: Array.isArray(p.value) ? [...p.value] : p.value,
          ...(p.colorValue ? { colorValue: [...p.colorValue] as [number, number, number, number] } : {}),
        })),
      });
    }
  }
}

/** Removing an effect shifts the later component indices: shift their recorded baselines too (or drop all with null). */
function shiftInitialBaselinesAfterRemoval(clipNodeId: string, removedIndex: number | null): void {
  const clipMap = initialEffectBaselinesByClip.get(clipNodeId);
  if (!clipMap) return;
  if (removedIndex === null) {
    initialEffectBaselinesByClip.delete(clipNodeId);
    return;
  }
  const next = new Map<string, ClipEffectComponentInfo>();
  for (const [key, comp] of clipMap.entries()) {
    const sep = key.indexOf(':');
    const idx = Number(key.slice(0, sep));
    if (!Number.isFinite(idx) || idx === removedIndex) continue;
    if (idx < removedIndex) {
      next.set(key, comp);
    } else {
      next.set(`${idx - 1}${key.slice(sep)}`, { ...comp, componentIndex: idx - 1 });
    }
  }
  initialEffectBaselinesByClip.set(clipNodeId, next);
}

function getRecordedBaselineComp(
  clipNodeId: string | null | undefined,
  comp: ClipEffectComponentInfo,
): ClipEffectComponentInfo | undefined {
  if (!clipNodeId) return undefined;
  const clipMap = initialEffectBaselinesByClip.get(clipNodeId);
  if (!clipMap) return undefined;
  return clipMap.get(`${comp.componentIndex}:${comp.matchName || comp.displayName}`);
}

/**
 * Cancels what a slider drag still has queued for effect channels (the settled refresh and the next unsent tick), so it
 * cannot overwrite a reset, removal or history jump that just happened. Without `componentIndex` it covers every
 * channel (used when component indices shift: remove, reorder).
 */
function clearPendingEffectsChannelRefresh(
  componentIndex?: number,
  paramIndex?: number,
): void {
  for (const [key, ch] of coalescedChannels.entries()) {
    if (!key.startsWith('fx:')) continue;
    // key = fx:<clipNodeId>:<componentIndex>:<paramIndex>; the node id may itself contain ':'
    const parts = key.split(':');
    const cIdx = Number(parts[parts.length - 2]);
    const pIdx = Number(parts[parts.length - 1]);
    if (componentIndex !== undefined && cIdx !== componentIndex) continue;
    if (paramIndex !== undefined && pIdx !== paramIndex) continue;
    if (ch.refreshTimer) {
      clearTimeout(ch.refreshTimer);
      ch.refreshTimer = null;
    }
    if (ch.pending) {
      const waiters = ch.pending.waiters;
      ch.pending = null;
      for (const w of waiters) w.resolve();
    }
  }
}

async function deleteKeyframesBatch(
  set: (partial: Partial<AlbertStoreState> | ((s: AlbertStoreState) => Partial<AlbertStoreState>)) => void,
  get: () => AlbertStoreState,
  items: Array<{
    clipNodeId?: string;
    componentIndex: number;
    paramIndex: number;
    ticks: string;
  }>,
  options?: { pruneCurveMeta?: boolean; statusReadout?: boolean },
): Promise<number> {
  if (items.length === 0) return 0;
  const fallbackClipId =
    items[0].clipNodeId ??
    get().clipEffectsState?.clipNodeId ??
    get().animatedPropsState?.clipNodeId ??
    null;

  const grouped = new Map<
    string,
    { clipNodeId: string | null; componentIndex: number; paramIndex: number; ticksList: string[] }
  >();
  for (const item of items) {
    const resolvedClip = item.clipNodeId ?? fallbackClipId;
    const ticks = String(item.ticks ?? '').trim();
    if (!ticks) continue;
    const gKey = `${resolvedClip ?? 'sel'}:${item.componentIndex}:${item.paramIndex}`;
    let group = grouped.get(gKey);
    if (!group) {
      group = {
        clipNodeId: resolvedClip,
        componentIndex: item.componentIndex,
        paramIndex: item.paramIndex,
        ticksList: [],
      };
      grouped.set(gKey, group);
    }
    if (!group.ticksList.includes(ticks)) {
      group.ticksList.push(ticks);
    }
  }
  if (grouped.size === 0) return 0;

  let totalDeletedKeys = 0;

  try {
    for (const group of grouped.values()) {
      clearPendingEffectsChannelRefresh(group.componentIndex, group.paramIndex);
      const targetClipId = group.clipNodeId;
      const metaKey = targetClipId
        ? makeCurveMetaKey(targetClipId, group.componentIndex, group.paramIndex)
        : null;
      const existingMeta = metaKey ? get().curveMetaByClip[metaKey] : undefined;

      const clearRanges: Array<{ startTicks: string; endTicks: string }> = [];

      if (targetClipId) {
        const { rawKeys, ticksPerFrame } = findParamKeyframesForClip(
          get(),
          targetClipId,
          group.componentIndex,
          group.paramIndex,
        );
        if (rawKeys.length > 0 || existingMeta) {
          const reconciled = reconcileWithExternalDenseCollapse(rawKeys, existingMeta, ticksPerFrame);
          const validatedTouching = reconciled.segments.filter(
            (seg) =>
              (seg.appliedCurve !== undefined || Boolean(seg.isExternalDense)) &&
              group.ticksList.some(
                (t) => ticksMatch(seg.startTicks, t) || ticksMatch(seg.endTicks, t),
              ),
          );
          const fallbackTouching =
            rawKeys.length === 0 && existingMeta
              ? Object.values(existingMeta.segments).filter((seg) =>
                  group.ticksList.some(
                    (t) => ticksMatch(seg.startTicks, t) || ticksMatch(seg.endTicks, t),
                  ),
                )
              : [];
          const touchingForClear =
            validatedTouching.length > 0 ? validatedTouching : fallbackTouching;
          if (touchingForClear.length > 0) {
            // Curves on both sides of a deleted key are cleared as one range. A key that stays ends its range, so
            // that it is not cleared with the frames of the curves around it.
            const sorted = [...touchingForClear].sort((a, b) => Number(a.startTicks) - Number(b.startTicks));
            for (const seg of sorted) {
              const last = clearRanges[clearRanges.length - 1];
              if (
                last &&
                ticksMatch(last.endTicks, seg.startTicks) &&
                group.ticksList.some((t) => ticksMatch(t, seg.startTicks))
              ) {
                last.endTicks = seg.endTicks;
              } else {
                clearRanges.push({ startTicks: seg.startTicks, endTicks: seg.endTicks });
              }
            }
          }
        }
      }

      if (isRunningInCep()) {
        await hostApi.removeClipEffectKeyframe({
          ...(targetClipId ? { clipNodeId: targetClipId } : {}),
          componentIndex: group.componentIndex,
          paramIndex: group.paramIndex,
          ...(group.ticksList.length === 1
            ? { ticks: group.ticksList[0] }
            : { ticksList: group.ticksList }),
          ...(clearRanges.length === 1
            ? { clearRangeStartTicks: clearRanges[0].startTicks, clearRangeEndTicks: clearRanges[0].endTicks }
            : {}),
          ...(clearRanges.length > 1 ? { clearRanges } : {}),
        });
      } else {
        set((s) => {
          const cur = s.clipEffectsState;
          if (!cur || (targetClipId && cur.clipNodeId !== targetClipId)) return s;
          return {
            clipEffectsState: {
              ...cur,
              components: cur.components.map((c) => {
                if (c.componentIndex !== group.componentIndex) return c;
                return {
                  ...c,
                  properties: c.properties.map((p) => {
                    if (p.paramIndex !== group.paramIndex || !p.keyframes) return p;
                    const nextKfs = p.keyframes.filter((kf) => {
                      const kt = String(kf.ticks ?? '');
                      if (group.ticksList.some((t) => ticksMatch(kt, t))) return false;
                      const n = Number(kt);
                      return !clearRanges.some(
                        (r) => n > Number(r.startTicks) + 100 && n < Number(r.endTicks) - 100,
                      );
                    });
                    return {
                      ...p,
                      keyframes: nextKfs,
                      keyCount: nextKfs.length,
                      isTimeVarying: nextKfs.length > 0,
                    };
                  }),
                };
              }),
            },
          };
        });
      }

      totalDeletedKeys += group.ticksList.length;

      if (metaKey && existingMeta && (options?.pruneCurveMeta ?? true)) {
        const remainingAnchors = existingMeta.anchors.filter(
          (a) => !group.ticksList.some((t) => ticksMatch(a.ticks, t)),
        );
        pruneSegmentsFromCurveMeta(
          set,
          metaKey,
          existingMeta,
          (seg) =>
            group.ticksList.some(
              (t) => ticksMatch(seg.startTicks, t) || ticksMatch(seg.endTicks, t),
            ),
          { nextAnchors: remainingAnchors },
        );
      }
    }

    if (totalDeletedKeys > 0) {
      const lang = get().config.language;
      set({
        effectsStatusNote: pickLocale(
          lang,
          `${totalDeletedKeys} keyframe(s) deleted.`,
          `${totalDeletedKeys} keyframe(s) apagado(s).`,
        ),
        ...(options?.statusReadout ? { curveStatusReadout: `removed / ${totalDeletedKeys} kf` } : {}),
      });
    }
    if (isRunningInCep()) {
      await get().refreshClipEffects();
      await get().refreshAnimatedProperties();
    }
    return totalDeletedKeys;
  } catch (err) {
    set({ errorMessage: err instanceof Error ? err.message : String(err) });
    // Some of the parameters may be done already.
    await get().refreshClipEffects({ fromPoll: true });
    return 0;
  }
}
let previewTimer: ReturnType<typeof setTimeout> | null = null;
let previewInFlightPromise: Promise<void> | null = null;
let previewRunToken = 0;
let previewOriginClipNodeId: string | null = null;
let previewOriginRatio: number | null = null;

const PREVIEW_STEP_INTERVAL_MS = 42;

export function makeCurveMetaKey(
  clipNodeId: string,
  componentIndex: number,
  paramIndex: number,
): string {
  return `${clipNodeId}:${componentIndex}:${paramIndex}`;
}

function isTransformComponent(comp: ClipEffectComponentInfo | null | undefined): boolean {
  if (!comp) return false;
  const matchName = String(comp.matchName ?? '').trim();
  if (matchName === 'AE.ADBE Geometry2') return true;
  if (comp.isIntrinsic) return false;
  if (
    matchName === 'AE.ADBE Motion' ||
    matchName === 'AE.ADBE Opacity' ||
    matchName === 'AE.ADBE Time Remapping'
  ) {
    return false;
  }
  const normalizedDisplay = String(comp.displayName ?? '')
    .trim()
    .toLowerCase()
    .replace(/[çc]ão/g, 'cao');
  return normalizedDisplay === 'transform' || normalizedDisplay === 'transformacao';
}

export function resolveTargetTransformComponent(
  clipEffectsState: ClipEffectsSelectionState | null,
  selectedTransformByClip: Record<string, number>,
): {
  component: ClipEffectComponentInfo | null;
  transformComponents: ClipEffectComponentInfo[];
} {
  if (!clipEffectsState || !Array.isArray(clipEffectsState.components)) {
    return { component: null, transformComponents: [] };
  }
  const transformComponents = clipEffectsState.components.filter((c) => isTransformComponent(c));
  if (transformComponents.length === 0) {
    return { component: null, transformComponents: [] };
  }
  const clipNodeId = clipEffectsState.clipNodeId;
  const selectedIdx = clipNodeId ? selectedTransformByClip[clipNodeId] : undefined;
  if (typeof selectedIdx === 'number') {
    const preferred = transformComponents.find((c) => c.componentIndex === selectedIdx);
    if (preferred) {
      return { component: preferred, transformComponents };
    }
  }
  return {
    component: transformComponents[transformComponents.length - 1],
    transformComponents,
  };
}

function ticksMatch(aTicks: string, bTicks: string): boolean {
  const aTrim = String(aTicks ?? '').trim();
  const bTrim = String(bTicks ?? '').trim();
  if (aTrim === '' || bTrim === '') return false;
  if (aTrim === bTrim) return true;
  const aNum = Number(aTrim);
  const bNum = Number(bTrim);
  if (!Number.isFinite(aNum) || !Number.isFinite(bNum)) return false;
  return Math.abs(aNum - bNum) <= 1;
}

function resolveKeyframeTicksString(kf: ReconcilableKeyframe): string {
  if (typeof kf.ticks === 'string' && kf.ticks.trim().length > 0) {
    return kf.ticks.trim();
  }
  if (typeof kf.ticksNum === 'number' && Number.isFinite(kf.ticksNum)) {
    return String(Math.round(kf.ticksNum));
  }
  if (typeof kf.seconds === 'number' && Number.isFinite(kf.seconds)) {
    return String(Math.round(kf.seconds * TICKS_PER_SECOND));
  }
  return '';
}

function buildDefaultTransformComponent(componentIndex: number): ClipEffectComponentInfo {
  return {
    componentIndex,
    displayName: 'Transform',
    matchName: 'AE.ADBE Geometry2',
    mediaType: 'video',
    isIntrinsic: false,
    properties: [
      {
        paramIndex: 0,
        displayName: 'Anchor Point',
        kind: 'point2d',
        value: [0.5, 0.5],
        isTimeVarying: false,
        keyCount: 0,
      },
      {
        paramIndex: 1,
        displayName: 'Position',
        kind: 'point2d',
        value: [0.5, 0.5],
        isTimeVarying: false,
        keyCount: 0,
      },
      {
        paramIndex: 2,
        displayName: 'Uniform Scale',
        kind: 'boolean',
        value: true,
        isTimeVarying: false,
        keyCount: 0,
      },
      {
        paramIndex: 3,
        displayName: 'Scale Height',
        kind: 'number',
        value: 100,
        isTimeVarying: false,
        keyCount: 0,
      },
      {
        paramIndex: 4,
        displayName: 'Scale Width',
        kind: 'number',
        value: 100,
        isTimeVarying: false,
        keyCount: 0,
      },
      {
        paramIndex: 7,
        displayName: 'Rotation',
        kind: 'number',
        value: 0,
        isTimeVarying: false,
        keyCount: 0,
      },
      {
        paramIndex: 8,
        displayName: 'Opacity',
        kind: 'number',
        value: 100,
        isTimeVarying: false,
        keyCount: 0,
      },
    ],
  };
}

function syncSelectedTransformForClipState(
  clipEffectsState: ClipEffectsSelectionState,
  currentSelected: Record<string, number>,
): Record<string, number> {
  const clipNodeId = clipEffectsState.clipNodeId;
  if (!clipNodeId) return currentSelected;
  const resolved = resolveTargetTransformComponent(clipEffectsState, currentSelected);
  const existing = currentSelected[clipNodeId];
  if (resolved.component) {
    if (existing === resolved.component.componentIndex) return currentSelected;
    return { ...currentSelected, [clipNodeId]: resolved.component.componentIndex };
  }
  if (existing !== undefined) {
    const next = { ...currentSelected };
    delete next[clipNodeId];
    return next;
  }
  return currentSelected;
}

function persistCurveMetaUpdate(
  set: (partial: Partial<AlbertStoreState> | ((s: AlbertStoreState) => Partial<AlbertStoreState>)) => void,
  metaKey: string,
  nextRecord: CurveSegmentMetaRecord | null,
): void {
  const backend = getBackend();
  if (backend) {
    const persistedMap = nextRecord
      ? backend.cfg.upsertCurveSegmentMeta(nextRecord)
      : backend.cfg.deleteCurveSegmentMeta(metaKey);
    set((s) => {
      if (nextRecord) {
        return { curveMetaByClip: persistedMap };
      }
      const nextBackups = { ...s.curveBackups };
      delete nextBackups[metaKey];
      return { curveMetaByClip: persistedMap, curveBackups: nextBackups };
    });
    return;
  }
  set((s) => {
    const nextMeta = { ...s.curveMetaByClip };
    const nextBackups = { ...s.curveBackups };
    if (nextRecord) {
      nextMeta[metaKey] = nextRecord;
    } else {
      delete nextMeta[metaKey];
      delete nextBackups[metaKey];
    }
    return { curveMetaByClip: nextMeta, curveBackups: nextBackups };
  });
}

function pruneSegmentsFromCurveMeta(
  set: (partial: Partial<AlbertStoreState> | ((s: AlbertStoreState) => Partial<AlbertStoreState>)) => void,
  metaKey: string | null,
  existingMeta: CurveSegmentMetaRecord | undefined,
  shouldDropSegment: (seg: CurveSegmentMetaSpec, segKey: string) => boolean,
  options?: {
    removeAnchorTicks?: string;
    nextAnchors?: CurveSegmentAnchorSnapshot[];
  },
): void {
  if (!metaKey || !existingMeta) return;
  const nextSegments: Record<string, CurveSegmentMetaSpec> = {};
  for (const [segKey, seg] of Object.entries(existingMeta.segments)) {
    if (!shouldDropSegment(seg, segKey)) {
      nextSegments[segKey] = seg;
    }
  }
  if (Object.keys(nextSegments).length === 0) {
    persistCurveMetaUpdate(set, metaKey, null);
    return;
  }
  let anchors: CurveSegmentAnchorSnapshot[];
  if (options?.nextAnchors) {
    anchors = options.nextAnchors;
  } else if (options?.removeAnchorTicks) {
    anchors = existingMeta.anchors.filter(
      (a) => !ticksMatch(a.ticks, options.removeAnchorTicks!),
    );
  } else {
    const remainingEndpoints = new Set<string>();
    for (const seg of Object.values(nextSegments)) {
      remainingEndpoints.add(seg.startTicks);
      remainingEndpoints.add(seg.endTicks);
    }
    anchors = existingMeta.anchors.filter((a) =>
      Array.from(remainingEndpoints).some((ep) => ticksMatch(a.ticks, ep)),
    );
  }
  persistCurveMetaUpdate(set, metaKey, {
    ...existingMeta,
    anchors,
    segments: nextSegments,
    updatedAt: new Date().toISOString(),
  });
}

function findParamKeyframesForClip(
  state: AlbertStoreState,
  clipNodeId: string,
  componentIndex: number,
  paramIndex: number,
): { rawKeys: ReconcilableKeyframe[]; ticksPerFrame: number } {
  const clipFx = state.clipEffectsState;
  const animState = state.animatedPropsState;
  let fps = 30;
  if (clipFx?.clipNodeId === clipNodeId && clipFx.fps > 0) {
    fps = clipFx.fps;
  } else if (animState?.clipNodeId === clipNodeId && animState.fps > 0) {
    fps = animState.fps;
  } else if (clipFx?.fps && clipFx.fps > 0) {
    fps = clipFx.fps;
  }
  let ticksPerFrame = TICKS_PER_SECOND / fps;
  if (
    clipFx?.clipNodeId === clipNodeId &&
    typeof clipFx.ticksPerFrame === 'number' &&
    Number.isFinite(clipFx.ticksPerFrame) &&
    clipFx.ticksPerFrame > 0
  ) {
    ticksPerFrame = clipFx.ticksPerFrame;
  } else if (animState?.clipNodeId === clipNodeId && animState.ticksPerFrame > 0) {
    ticksPerFrame = animState.ticksPerFrame;
  }

  if (clipFx && clipFx.clipNodeId === clipNodeId) {
    const comp = clipFx.components.find((c) => c.componentIndex === componentIndex);
    const param = comp?.properties.find((p) => p.paramIndex === paramIndex);
    if (param?.keyframes && param.keyframes.length > 0) {
      return { rawKeys: param.keyframes, ticksPerFrame };
    }
  }
  if (animState && animState.clipNodeId === clipNodeId) {
    const prop = animState.properties.find(
      (p) => p.componentIndex === componentIndex && p.paramIndex === paramIndex,
    );
    if (prop?.keys && prop.keys.length > 0) {
      return { rawKeys: prop.keys, ticksPerFrame };
    }
  }
  return { rawKeys: [], ticksPerFrame };
}

function buildMetaAnchors(
  anchors: readonly ReconcilableKeyframe[],
): CurveSegmentAnchorSnapshot[] {
  return anchors.map((a) => ({
    ticks: resolveKeyframeTicksString(a),
    value: a.value,
    interp: a.interp ?? 0,
  }));
}

async function bakeSingleTransformControl(
  set: (partial: Partial<AlbertStoreState> | ((s: AlbertStoreState) => Partial<AlbertStoreState>)) => void,
  get: () => AlbertStoreState,
  opts: {
    clipNodeId: string;
    componentIndex: number;
    paramIndex: number;
    segmentIndex: number | null;
    curve: CurveTuple;
    samples: number;
  },
): Promise<{ applied: boolean; totalKeys: number }> {
  const state = get();
  const { rawKeys, ticksPerFrame } = findParamKeyframesForClip(
    state,
    opts.clipNodeId,
    opts.componentIndex,
    opts.paramIndex,
  );
  const metaKey = makeCurveMetaKey(opts.clipNodeId, opts.componentIndex, opts.paramIndex);
  const existingMeta = state.curveMetaByClip[metaKey];
  const reconciled = reconcileWithExternalDenseCollapse(rawKeys, existingMeta, ticksPerFrame);
  if (reconciled.anchors.length < 2 || reconciled.segments.length === 0) {
    return { applied: false, totalKeys: 0 };
  }

  const targetSegments =
    opts.segmentIndex === null
      ? reconciled.segments
      : opts.segmentIndex >= 0 && opts.segmentIndex < reconciled.segments.length
        ? [reconciled.segments[opts.segmentIndex]]
        : [];
  if (targetSegments.length === 0) {
    return { applied: false, totalKeys: 0 };
  }

  const normalizedCurve: CurveTuple = [
    opts.curve[0],
    opts.curve[1],
    opts.curve[2],
    opts.curve[3],
  ];
  const validSegmentKeys = new Set(
    reconciled.segments.map((s) => makeCurveSegmentKey(s.startTicks, s.endTicks)),
  );
  const nextSegments: Record<string, CurveSegmentMetaSpec> = {};
  if (existingMeta?.segments) {
    for (const [k, existingSeg] of Object.entries(existingMeta.segments)) {
      if (validSegmentKeys.has(makeCurveSegmentKey(existingSeg.startTicks, existingSeg.endTicks))) {
        nextSegments[k] = existingSeg;
      }
    }
  }

  let lastTotalKeys = 0;
  for (const seg of targetSegments) {
    const bakedSamples = bakeCurveSegment({
      startTicks: Number(seg.startTicks),
      endTicks: Number(seg.endTicks),
      startValue: seg.startValue,
      endValue: seg.endValue,
      curve: normalizedCurve,
      samples: opts.samples,
      ticksPerFrame,
    });
    const res = await hostApi.applyBakedCurve({
      clipNodeId: opts.clipNodeId,
      componentIndex: opts.componentIndex,
      paramIndex: opts.paramIndex,
      rangeStartTicks: seg.startTicks,
      rangeEndTicks: seg.endTicks,
      samples: bakedSamples.map((b) => ({ ticks: String(b.ticks), value: b.value })),
    });
    lastTotalKeys = res.totalKeys;
    const segKey = makeCurveSegmentKey(seg.startTicks, seg.endTicks);
    nextSegments[segKey] = {
      startTicks: seg.startTicks,
      endTicks: seg.endTicks,
      curve: normalizedCurve,
      samples: opts.samples,
      bakedSampleCount: bakedSamples.length,
      startValue: seg.startValue,
      endValue: seg.endValue,
    };
  }

  const anchors = buildMetaAnchors(reconciled.anchors);
  const updatedRecord: CurveSegmentMetaRecord = {
    key: metaKey,
    clipNodeId: opts.clipNodeId,
    componentIndex: opts.componentIndex,
    paramIndex: opts.paramIndex,
    anchors,
    segments: nextSegments,
    updatedAt: new Date().toISOString(),
  };

  persistCurveMetaUpdate(set, metaKey, updatedRecord);

  const rangeStartTicks = targetSegments[0].startTicks;
  const rangeEndTicks = targetSegments[targetSegments.length - 1].endTicks;
  const backupAnchors: AnimatedKeyframeSnapshot[] = anchors
    .filter((a) => {
      const t = Number(a.ticks);
      return t >= Number(rangeStartTicks) - 100 && t <= Number(rangeEndTicks) + 100;
    })
    .map((a) => ({
      ticks: a.ticks,
      value: a.value,
      interp: a.interp ?? 0,
    }));

  set((s) => ({
    curveBackups: {
      ...s.curveBackups,
      [metaKey]: s.curveBackups[metaKey] ?? {
        rangeStartTicks,
        rangeEndTicks,
        originalKeys: backupAnchors,
      },
    },
  }));

  return { applied: true, totalKeys: lastTotalKeys };
}

async function clearSingleTransformControl(
  set: (partial: Partial<AlbertStoreState> | ((s: AlbertStoreState) => Partial<AlbertStoreState>)) => void,
  get: () => AlbertStoreState,
  opts: {
    clipNodeId: string;
    componentIndex: number;
    paramIndex: number;
    segmentIndex: number | null;
    allowDenseFallback: boolean;
  },
): Promise<{ cleared: boolean; totalKeys: number }> {
  const state = get();
  const metaKey = makeCurveMetaKey(opts.clipNodeId, opts.componentIndex, opts.paramIndex);
  const metaRecord = state.curveMetaByClip[metaKey];
  const { rawKeys, ticksPerFrame } = findParamKeyframesForClip(
    state,
    opts.clipNodeId,
    opts.componentIndex,
    opts.paramIndex,
  );
  const reconciled = reconcileWithExternalDenseCollapse(rawKeys, metaRecord, ticksPerFrame);

  type SpanSpec = {
    startTicks: string;
    endTicks: string;
    startValue: unknown;
    endValue: unknown;
  };
  const spansToReset: SpanSpec[] = [];

  if (reconciled.segments.length > 0) {
    const candidates =
      opts.segmentIndex === null
        ? reconciled.segments
        : opts.segmentIndex >= 0 && opts.segmentIndex < reconciled.segments.length
          ? [reconciled.segments[opts.segmentIndex]]
          : [];
    for (const seg of candidates) {
      const segKey = makeCurveSegmentKey(seg.startTicks, seg.endTicks);
      if (Boolean(seg.appliedCurve) || Boolean(seg.isExternalDense) || Boolean(metaRecord?.segments[segKey])) {
        spansToReset.push({
          startTicks: seg.startTicks,
          endTicks: seg.endTicks,
          startValue: seg.startValue,
          endValue: seg.endValue,
        });
      }
    }
    // When global erase targets a multi-segment control whose active segmentIndex is unbaked
    // (e.g. "Todas" mode or playhead resting in a linear span), fall back to any tracked or dense
    // baked segment on that control before scanning for wider-gap dense runs.
    if (spansToReset.length === 0 && opts.segmentIndex !== null && opts.allowDenseFallback) {
      for (const seg of reconciled.segments) {
        const segKey = makeCurveSegmentKey(seg.startTicks, seg.endTicks);
        if (Boolean(seg.appliedCurve) || Boolean(seg.isExternalDense) || Boolean(metaRecord?.segments[segKey])) {
          spansToReset.push({
            startTicks: seg.startTicks,
            endTicks: seg.endTicks,
            startValue: seg.startValue,
            endValue: seg.endValue,
          });
        }
      }
    }
  } else if (metaRecord && opts.segmentIndex !== null) {
    const sortedSpecs = Object.values(metaRecord.segments).sort(
      (a, b) => Number(a.startTicks) - Number(b.startTicks),
    );
    const seg = sortedSpecs[opts.segmentIndex];
    if (seg) {
      spansToReset.push({
        startTicks: seg.startTicks,
        endTicks: seg.endTicks,
        startValue: seg.startValue,
        endValue: seg.endValue,
      });
    }
  }

  if (spansToReset.length === 0 && opts.allowDenseFallback) {
    const playheadRatio =
      state.clipEffectsState?.clipNodeId === opts.clipNodeId
        ? state.clipEffectsState.playheadRatio
        : undefined;
    const denseSpan = findDenseCurveSpanToUnbake(rawKeys, playheadRatio, ticksPerFrame);
    if (denseSpan && denseSpan.removedCount > 0) {
      spansToReset.push({
        startTicks: denseSpan.startTicks,
        endTicks: denseSpan.endTicks,
        startValue: denseSpan.startValue,
        endValue: denseSpan.endValue,
      });
    }
  }

  if (spansToReset.length === 0) {
    return { cleared: false, totalKeys: 0 };
  }

  let lastTotalKeys = 0;
  for (const span of spansToReset) {
    const res = await hostApi.resetCurveSegment({
      clipNodeId: opts.clipNodeId,
      componentIndex: opts.componentIndex,
      paramIndex: opts.paramIndex,
      rangeStartTicks: span.startTicks,
      rangeEndTicks: span.endTicks,
      originalKeys: [
        { ticks: span.startTicks, value: span.startValue, interp: 0 },
        { ticks: span.endTicks, value: span.endValue, interp: 0 },
      ],
    });
    lastTotalKeys = res.totalKeys;
  }

  pruneSegmentsFromCurveMeta(
    set,
    metaKey,
    get().curveMetaByClip[metaKey],
    (s) =>
      spansToReset.some(
        (span) =>
          (ticksMatch(s.startTicks, span.startTicks) && ticksMatch(s.endTicks, span.endTicks)) ||
          (Number(s.startTicks) >= Number(span.startTicks) - 1 &&
            Number(s.endTicks) <= Number(span.endTicks) + 1),
      ),
    {
      nextAnchors:
        reconciled.anchors.length > 0 ? buildMetaAnchors(reconciled.anchors) : metaRecord?.anchors,
    },
  );

  return { cleared: true, totalKeys: lastTotalKeys };
}

async function syncClipEffectsAfterTransformMutation(
  set: (partial: Partial<AlbertStoreState> | ((s: AlbertStoreState) => Partial<AlbertStoreState>)) => void,
  get: () => AlbertStoreState,
  finalClipId: string | null,
  componentIndex: number,
): Promise<void> {
  if (isRunningInCep()) {
    if (get().effectsInteractionDepth === 0 && !hasActiveEffectsChannels()) {
      await get().refreshClipEffects();
    } else {
      try {
        const refreshed = await hostApi.getClipEffectsState();
        set((s) => ({
          clipEffectsState: refreshed,
          selectedTransformByClip: syncSelectedTransformForClipState(
            refreshed,
            s.selectedTransformByClip,
          ),
        }));
      } catch {
        // Ignore transient fetch failure during active drag
      }
    }
  }

  // Ensure local clipEffectsState reflects the newly ensured Transform component even in non-CEP or minimal mocks
  set((s) => {
    const cur = s.clipEffectsState;
    if (!cur || !finalClipId || cur.clipNodeId !== finalClipId) return s;
    const hasComp = cur.components.some(
      (c) => c.componentIndex === componentIndex && isTransformComponent(c),
    );
    if (hasComp) return s;
    const nextComponents = [...cur.components, buildDefaultTransformComponent(componentIndex)];
    const nextClipEffectsState: ClipEffectsSelectionState = {
      ...cur,
      components: nextComponents,
    };
    return {
      clipEffectsState: nextClipEffectsState,
      selectedTransformByClip: {
        ...s.selectedTransformByClip,
        [finalClipId]: componentIndex,
      },
    };
  });
}

async function stopPreviewLoop(
  set: (partial: Partial<AlbertStoreState> | ((s: AlbertStoreState) => Partial<AlbertStoreState>)) => void,
  get: () => AlbertStoreState,
  opts: { restorePlayhead: boolean },
): Promise<void> {
  const stopToken = ++previewRunToken;
  if (previewTimer) {
    clearTimeout(previewTimer);
    previewTimer = null;
  }
  const restoreClipId = previewOriginClipNodeId;
  const restoreRatio = previewOriginRatio;
  previewOriginClipNodeId = null;
  previewOriginRatio = null;

  if (get().previewingCurveSegment) {
    set({ previewingCurveSegment: false });
  }

  while (previewInFlightPromise) {
    await previewInFlightPromise.catch(() => {});
  }

  if (stopToken !== previewRunToken) {
    return;
  }

  if (opts.restorePlayhead && restoreClipId && restoreRatio !== null) {
    set((s) => {
      if (!s.clipEffectsState || s.clipEffectsState.clipNodeId !== restoreClipId) return s;
      return {
        clipEffectsState: {
          ...s.clipEffectsState,
          playheadRatio: restoreRatio,
        },
      };
    });
    if (isRunningInCep()) {
      let restoreSettled = false;
      let restoreTask: Promise<void> | null = null;
      restoreTask = (async () => {
        try {
          await hostApi.setClipPlayheadRatio({ clipNodeId: restoreClipId, ratio: restoreRatio });
        } catch {
          // Ignore transient host errors when restoring playhead on stop
        } finally {
          restoreSettled = true;
          if (previewInFlightPromise === restoreTask) {
            previewInFlightPromise = null;
          }
        }
      })();
      if (!restoreSettled) {
        previewInFlightPromise = restoreTask;
      }
      await restoreTask;
    }
  }
}

interface PendingCurvesDragSession {
  clipNodeId: string;
  componentIndex: number;
  touchedByCurves: boolean;
  label: string;
  before: CurvesHistoryState;
}

interface ActiveCurvesDiscreteBatch {
  depth: number;
  clipNodeId: string;
  componentIndex: number;
  label: string;
  before: CurvesHistoryState;
}

let activeCurvesDragSession: PendingCurvesDragSession | null = null;
const activeCurvesDiscreteBatchByClip = new Map<string, ActiveCurvesDiscreteBatch>();

function markCurvesDragTouched(clipNodeId: string, componentIndex: number, label: string): void {
  if (!activeCurvesDragSession || activeCurvesDragSession.clipNodeId !== clipNodeId) return;
  activeCurvesDragSession.touchedByCurves = true;
  activeCurvesDragSession.label = label;
  if (activeCurvesDragSession.before.componentIndex < 0 && componentIndex >= 0) {
    activeCurvesDragSession.componentIndex = componentIndex;
    activeCurvesDragSession.before = {
      ...activeCurvesDragSession.before,
      componentIndex,
    };
  }
}

function commitCurvesHistorySnapshot(
  set: (partial: Partial<AlbertStoreState> | ((s: AlbertStoreState) => Partial<AlbertStoreState>)) => void,
  get: () => AlbertStoreState,
  clipNodeId: string,
  componentIndex: number,
  label: string,
  before: CurvesHistoryState,
): void {
  if (!clipNodeId || componentIndex < 0) return;
  const state = get();
  if (state.clipEffectsState && state.clipEffectsState.clipNodeId !== clipNodeId) return;
  const after = captureCurvesHistoryState({
    clipEffectsState: state.clipEffectsState,
    curveMetaByClip: state.curveMetaByClip,
    curveBackups: state.curveBackups,
    curveStatusReadout: state.curveStatusReadout,
    clipNodeId,
    componentIndex,
  });
  const normalizedBefore =
    before.componentIndex === componentIndex ? before : { ...before, componentIndex };
  if (areCurvesHistoryStatesEqual(normalizedBefore, after)) return;
  set((s) => {
    const nextRedo = { ...s.curvesRedoByClip };
    delete nextRedo[clipNodeId];
    return {
      curvesUndoByClip: pushCurvesUndoEntry(s.curvesUndoByClip, {
        clipNodeId,
        componentIndex,
        label,
        before: normalizedBefore,
        after,
      }),
      curvesRedoByClip: nextRedo,
    };
  });
}

async function runWithCurvesHistory<T>(
  set: (partial: Partial<AlbertStoreState> | ((s: AlbertStoreState) => Partial<AlbertStoreState>)) => void,
  get: () => AlbertStoreState,
  opts: {
    clipNodeIdHint?: string;
    componentIndexHint?: number | null;
    label: string;
  },
  fn: (notifyComponent: (clipId: string, componentIndex: number) => void) => Promise<T>,
): Promise<T> {
  if (get().effectsInteractionDepth > 0) {
    return await fn((clipId, compIdx) => markCurvesDragTouched(clipId, compIdx, opts.label));
  }

  const state = get();
  const clipFx = state.clipEffectsState;
  const clipKey =
    opts.clipNodeIdHint ?? clipFx?.clipNodeId ?? state.animatedPropsState?.clipNodeId ?? '';
  if (!clipKey) {
    return await fn(() => {});
  }

  let batch = activeCurvesDiscreteBatchByClip.get(clipKey);
  if (!batch) {
    const resolvedCompIdx =
      typeof opts.componentIndexHint === 'number' && Number.isFinite(opts.componentIndexHint)
        ? opts.componentIndexHint
        : clipFx?.clipNodeId === clipKey
          ? (resolveTargetTransformComponent(clipFx, state.selectedTransformByClip).component
              ?.componentIndex ?? -1)
          : -1;
    const before = captureCurvesHistoryState({
      clipEffectsState: clipFx,
      curveMetaByClip: state.curveMetaByClip,
      curveBackups: state.curveBackups,
      curveStatusReadout: state.curveStatusReadout,
      clipNodeId: clipKey,
      componentIndex: resolvedCompIdx,
    });
    batch = {
      depth: 0,
      clipNodeId: clipKey,
      componentIndex: resolvedCompIdx,
      label: opts.label,
      before,
    };
    activeCurvesDiscreteBatchByClip.set(clipKey, batch);
  }
  batch.depth++;

  const notifyComponent = (resolvedClipId: string, compIdx: number) => {
    if (resolvedClipId === batch!.clipNodeId && compIdx >= 0 && batch!.componentIndex < 0) {
      batch!.componentIndex = compIdx;
      batch!.before = { ...batch!.before, componentIndex: compIdx };
    }
  };

  try {
    return await fn(notifyComponent);
  } finally {
    batch.depth--;
    if (batch.depth <= 0) {
      activeCurvesDiscreteBatchByClip.delete(clipKey);
      if (batch.componentIndex >= 0) {
        commitCurvesHistorySnapshot(
          set,
          get,
          batch.clipNodeId,
          batch.componentIndex,
          batch.label,
          batch.before,
        );
      }
    }
  }
}

function restoreCurvesMetaAndBackups(
  set: (partial: Partial<AlbertStoreState> | ((s: AlbertStoreState) => Partial<AlbertStoreState>)) => void,
  get: () => AlbertStoreState,
  targetState: CurvesHistoryState,
  resolvedComponentIndex: number,
): void {
  const prefixes = [
    `${targetState.clipNodeId}:${targetState.componentIndex}:`,
    `${targetState.clipNodeId}:${resolvedComponentIndex}:`,
  ];
  for (const key of Object.keys(get().curveMetaByClip)) {
    if (prefixes.some((p) => key.startsWith(p))) {
      persistCurveMetaUpdate(set, key, null);
    }
  }

  const nextBackupPatch: Record<string, CurveBackupRecord> = {};
  for (const [key, rec] of Object.entries(targetState.curveMetaEntries)) {
    if (!rec) continue;
    const remappedKey = makeCurveMetaKey(
      targetState.clipNodeId,
      resolvedComponentIndex,
      rec.paramIndex,
    );
    const remappedRec: CurveSegmentMetaRecord = {
      ...rec,
      key: remappedKey,
      componentIndex: resolvedComponentIndex,
    };
    persistCurveMetaUpdate(set, remappedKey, remappedRec);
    const bk = targetState.curveBackupEntries[key];
    if (bk) {
      nextBackupPatch[remappedKey] = {
        ...bk,
      };
    }
  }

  set((s) => {
    const nextBackups = { ...s.curveBackups };
    for (const k of Object.keys(nextBackups)) {
      if (prefixes.some((p) => k.startsWith(p))) {
        delete nextBackups[k];
      }
    }
    for (const [k, bk] of Object.entries(nextBackupPatch)) {
      nextBackups[k] = bk;
    }
    return {
      curveBackups: nextBackups,
      curveStatusReadout: targetState.curveStatusReadout,
    };
  });
}

async function applyCurvesHistorySnapshotToHostAndStore(
  set: (partial: Partial<AlbertStoreState> | ((s: AlbertStoreState) => Partial<AlbertStoreState>)) => void,
  get: () => AlbertStoreState,
  targetState: CurvesHistoryState,
): Promise<void> {
  clearPendingEffectsChannelRefresh(targetState.componentIndex);

  if (!targetState.transformExisted) {
    set((s) => {
      const nextClipFx = applyCurvesHistoryStateToClipEffects(
        s.clipEffectsState,
        targetState,
        targetState.componentIndex,
      );
      return {
        clipEffectsState: nextClipFx,
        selectedTransformByClip: nextClipFx
          ? syncSelectedTransformForClipState(nextClipFx, s.selectedTransformByClip)
          : s.selectedTransformByClip,
      };
    });
    restoreCurvesMetaAndBackups(set, get, targetState, targetState.componentIndex);
    if (isRunningInCep()) {
      await hostApi.removeClipEffect({
        clipNodeId: targetState.clipNodeId,
        componentIndex: targetState.componentIndex,
      });
      await get().refreshClipEffects();
      await get().refreshAnimatedProperties();
    }
    return;
  }

  let resolvedCompIndex = targetState.componentIndex;
  const curClipFx = get().clipEffectsState;
  const hasCompLocally = Boolean(
    curClipFx &&
      curClipFx.clipNodeId === targetState.clipNodeId &&
      curClipFx.components.some((c) => c.componentIndex === resolvedCompIndex),
  );

  if (!hasCompLocally && isRunningInCep()) {
    const ensured = await hostApi.ensureTransformEffect({
      clipNodeId: targetState.clipNodeId,
      forceNew: true,
    });
    if (ensured && ensured.ok && ensured.componentIndex >= 0) {
      resolvedCompIndex = ensured.componentIndex;
    }
  }

  clearPendingEffectsChannelRefresh(resolvedCompIndex);
  set((s) => {
    const nextClipFx = applyCurvesHistoryStateToClipEffects(
      s.clipEffectsState,
      targetState,
      resolvedCompIndex,
      buildDefaultTransformComponent(resolvedCompIndex),
    );
    return {
      clipEffectsState: nextClipFx,
      selectedTransformByClip: nextClipFx
        ? { ...s.selectedTransformByClip, [targetState.clipNodeId]: resolvedCompIndex }
        : s.selectedTransformByClip,
    };
  });
  restoreCurvesMetaAndBackups(set, get, targetState, resolvedCompIndex);

  if (isRunningInCep()) {
    await hostApi.restoreCurvesTransformSnapshot({
      clipNodeId: targetState.clipNodeId,
      componentIndex: resolvedCompIndex,
      params: targetState.params,
    });
    await get().refreshClipEffects();
    await get().refreshAnimatedProperties();
  }
}

export interface AssetWatchState {
  active: boolean;
  removeAfter: boolean;
  captured: number;
  skipped: number;
  failed: number;
  lastName: string | null;
  message: string | null;
}

const ASSET_WATCH_POLL_MS = 1200;
/** A burst must stay unchanged this long before it is saved: an import adds its clips one after another. */
const ASSET_WATCH_SETTLE_MS = 2200;
let assetWatchTimer: ReturnType<typeof setInterval> | null = null;
/** Bumped by every start/stop: a start that was awaiting the host when stop (or another start) ran must not go on. */
let assetWatchSession = 0;
let assetWatchBusy = false;
let assetWatchKnown = new Set<string>();
let assetWatchSequenceId = '';
let assetWatchLastSig = '';
const ASSET_WATCH_OWN_INSERT_GRACE_MS = 6000;
let assetWatchBurstStart = 0;
let assetWatchLastChange = 0;

function assetWatchPatch(
  set: (partial: Partial<AlbertStoreState>) => void,
  get: () => AlbertStoreState,
  patch: Partial<AssetWatchState>,
): void {
  set({ assetWatch: { ...get().assetWatch, ...patch } });
}

const TRAY_PREVIEW_FRAMES = 12;
const TRAY_PREVIEW_WIDTH = 320;

/** Fallback exporter through the UXP bridge (Exporter.exportSequenceFrame); returns the files that exist. */
async function exportPreviewFramesViaUxp(dir: string, startTicks: number, endTicks: number): Promise<string[]> {
  try {
    if (!isNodeAvailable() || !isUxpBridgeConnected()) return [];
    const fs = getNodeModule('fs');
    fs.mkdirSync(dir, { recursive: true });
    const ticks = Array.from({ length: TRAY_PREVIEW_FRAMES }, (_, i) =>
      String(Math.round(startTicks + ((endTicks - startTicks) * (i + 0.5)) / TRAY_PREVIEW_FRAMES)),
    );
    await ensureUxpBridgeServer().catch(() => undefined);
    const res = await sendUxpBridgeCommand(
      {
        type: 'exportSequenceFrames',
        payload: { dir, prefix: 'f', ticks, width: TRAY_PREVIEW_WIDTH, height: Math.round((TRAY_PREVIEW_WIDTH * 9) / 16) },
      },
      { timeoutMs: 60_000 },
    );
    if (!res.ok || !Array.isArray(res.files)) return [];
    return res.files.filter((p) => fs.existsSync(p));
  } catch {
    return [];
  }
}
const TRAY_PREVIEW_FPS = 10;
let trayPreviewRunning = false;

/** Exports the preview frames of one tray (what the sequence shows across [startTicks, endTicks]) and stores them. */
async function generateTrayPreview(
  get: () => AlbertStoreState,
  trayId: string,
  startTicks: number,
  endTicks: number,
): Promise<boolean> {
  const dir = `${getDefaultDataDir().replace(/\\/g, '/')}/Trays/previews/${trayId}`;
  const res = await hostApi.exportFramesAcrossRange({ dir, startTicks, endTicks, count: TRAY_PREVIEW_FRAMES, prefix: 'f' });
  let frames = res.ok ? res.frames : [];
  if (frames.length === 0) {
    frames = await exportPreviewFramesViaUxp(dir, startTicks, endTicks);
  }
  if (frames.length > 0) frames = await downscaleFramesToThumbnails(frames, TRAY_PREVIEW_WIDTH);
  if (frames.length === 0) return false;
  const latest = get().traysItems.find((t) => t.id === trayId);
  if (!latest) return false;
  get().updateTrayItem({ ...latest, preview: { frames, fps: TRAY_PREVIEW_FPS } });
  return true;
}

/**
 * Earlier versions saved some imports as "Graphic" (the generic name of the first clip) and filed everything with
 * a MOGRT clip under "AC - MOGRT". Give those a real name taken from their own clips and the folder of their
 * type, so nothing needs to be imported again just to be told apart. Only touches imported ("AC - ...") trays.
 */
function repairGenericTrayNames(get: () => AlbertStoreState): void {
  for (const tray of get().traysItems) {
    const imported = tray.folder.startsWith('AC - ');
    let name = tray.name;
    // the name of the video clip wins; an audio clip's name only when nothing else has one
    const meaningful = tray.clips.filter((c) => !isGenericAssetName(c.clipName));
    const named = (meaningful.find((c) => !c.isAudio) ?? meaningful[0])?.clipName?.trim();
    const savedAsAudioName = Boolean(named) && tray.clips.some((c) => c.isAudio && c.clipName.trim() === tray.name);
    if (isGenericAssetName(tray.name) || (savedAsAudioName && named !== tray.name)) {
      const base = named || deriveGraphicName(tray.clips.flatMap((c) => c.effects.map((e) => e.effectName)));
      name = uniqueTrayName(
        base,
        get()
          .traysItems.filter((t) => t.id !== tray.id)
          .map((t) => t.name),
      );
    }
    if (imported && cleanAssetName(name) !== name) {
      name = uniqueTrayName(
        cleanAssetName(name),
        get()
          .traysItems.filter((t) => t.id !== tray.id)
          .map((t) => t.name),
      );
    }
    const folder = imported
      ? assetFolderFor(
          classifyAsset(
            name,
            tray.clips.map((c) => c.kind),
            tray.clips.some((c) => c.effects.length > 0),
          ),
        )
      : tray.folder;
    if (name !== tray.name || folder !== tray.folder) get().updateTrayItem({ ...tray, name, folder });
  }
}

async function assetWatchTick(
  set: (partial: Partial<AlbertStoreState>) => void,
  get: () => AlbertStoreState,
): Promise<void> {
  if (assetWatchBusy || !get().assetWatch.active) return;
  assetWatchBusy = true;
  const lang = get().config.language;
  try {
    const seqInfo = await hostApi.listSequenceClips();
    if (!seqInfo.hasSequence) return;
    if (seqInfo.sequenceId !== assetWatchSequenceId) {
      // another sequence became active: what is in it now is the new baseline, not an import
      assetWatchSequenceId = seqInfo.sequenceId;
      assetWatchKnown = new Set(seqInfo.clips.map((c) => c.nodeId));
      assetWatchLastSig = '';
      return;
    }
    if (
      get().traysBusy ||
      get().applyingEffects ||
      albertCreatedClipsSince(Date.now() - ASSET_WATCH_OWN_INSERT_GRACE_MS)
    ) {
      // Albert is busy inserting or just did (Browse, Trays, Valet...): whatever appears now is its own work, not an
      // import from another panel, and must never be saved again or removed.
      assetWatchKnown = new Set(seqInfo.clips.map((c) => c.nodeId));
      assetWatchLastSig = '';
      return;
    }
    const fresh = findNewClips(assetWatchKnown, seqInfo.clips);
    if (fresh.length === 0) {
      assetWatchLastSig = '';
      return;
    }
    const signature = burstSignature(fresh);
    if (signature !== assetWatchLastSig) {
      if (assetWatchLastSig === '') assetWatchBurstStart = Date.now();
      assetWatchLastSig = signature;
      assetWatchLastChange = Date.now();
      return;
    }
    if (Date.now() - assetWatchLastChange < ASSET_WATCH_SETTLE_MS) return;

    // The burst is stable: one asset. Never retry the same clips, whatever happens next.
    const ids = fresh.map((c) => c.nodeId);
    for (const id of ids) assetWatchKnown.add(id);
    assetWatchLastSig = '';
    if (albertCreatedClipsSince(assetWatchBurstStart - ASSET_WATCH_OWN_INSERT_GRACE_MS)) {
      return; // Albert inserted these while the burst was forming
    }
    // Never skip an asset because its name is taken (Animation Composer graphics are all called "Graphic"):
    // capture it, then give it a meaningful, unique name.
    const named = assetNameFor(fresh);
    if (named && get().traysItems.some((t) => t.folder.startsWith('AC - ') && t.name.toLowerCase() === named.toLowerCase())) {
      // the same asset (its name carries a unique hash) was saved before
      assetWatchPatch(set, get, {
        skipped: get().assetWatch.skipped + 1,
        lastName: named,
        message: pickLocale(lang, `"${named}" was already saved.`, `"${named}" já estava salvo.`),
      });
      if (get().assetWatch.removeAfter) await hostApi.removeClipsByNodeIds(ids);
      return;
    }
    const provisional = named || 'Graphic';
    await hostApi.selectClipsByNodeIds(ids);
    await new Promise((resolve) => setTimeout(resolve, 350));
    const item = await get().captureTrayFromTimeline({ name: provisional });
    if (!item) {
      assetWatchPatch(set, get, {
        failed: get().assetWatch.failed + 1,
        lastName: provisional,
        message:
          get().traysError ??
          pickLocale(lang, `Could not save "${provisional}".`, `Não foi possível salvar "${provisional}".`),
      });
      return; // the clips stay on the timeline so nothing is lost
    }
    const base = named || deriveGraphicName(item.clips.flatMap((c) => c.effects.map((e) => e.effectName)));
    const finalName = uniqueTrayName(
      base,
      get()
        .traysItems.filter((t) => t.id !== item.id)
        .map((t) => t.name),
    );
    const group = classifyAsset(
      finalName,
      item.clips.map((c) => c.kind),
      item.clips.some((c) => c.effects.length > 0),
    );
    get().updateTrayItem({ ...item, name: finalName, folder: assetFolderFor(group) });
    assetWatchPatch(set, get, {
      captured: get().assetWatch.captured + 1,
      lastName: finalName,
      message: pickLocale(
        lang,
        `"${finalName}" saved in ${assetFolderFor(group)}.`,
        `"${finalName}" salvo em ${assetFolderFor(group)}.`,
      ),
    });
    try {
      await generateTrayPreview(
        get,
        item.id,
        Math.min(...fresh.map((c) => Number(c.startTicks))),
        Math.max(...fresh.map((c) => Number(c.endTicks))),
      );
    } catch {
      // a missing preview never stops the import
    }
    if (get().assetWatch.removeAfter) {
      await hostApi.removeClipsByNodeIds(ids);
    }
  } catch (err) {
    assetWatchPatch(set, get, { message: err instanceof Error ? err.message : String(err) });
  } finally {
    assetWatchBusy = false;
  }
}

async function executeGuardedEffectsApply(
  set: (partial: Partial<AlbertStoreState>) => void,
  get: () => AlbertStoreState,
  run: () => Promise<string>,
): Promise<void> {
  if (applyEffectsInFlight || get().applyingEffects) return;
  applyEffectsInFlight = true;
  set({ applyingEffects: true, errorMessage: null, effectsError: null });
  let work: Promise<string> | null = null;
  try {
    work = run();
    const statusNote = await withTimeout(
      work,
      EFFECTS_APPLY_TIMEOUT_MS,
      pickLocale(
        get().config.language,
        'Premiere did not respond in time. The action may not have finished; check the clip.',
        'O Premiere não respondeu a tempo. A ação pode não ter terminado; confira o clipe.',
      ),
    );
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
    const release = () => {
      applyEffectsInFlight = false;
      set({ applyingEffects: false });
    };
    if (work) releaseWhenSettled(work, release);
    else release();
  }
}

/** Applies a component stack through the host and turns "nothing applied" into an error, returning the status note. */
async function applyEffectStackWithReport(
  get: () => AlbertStoreState,
  name: string,
  payload: Parameters<typeof hostApi.applyEffectStackPreset>[0],
  preset?: Pick<EffectStackPreset, 'source' | 'components'>,
): Promise<string> {
  const lang = get().config.language;
  const res = await hostApi.applyEffectStackPreset(payload);
  if (res.appliedComponents === 0 && res.skippedComponents.length > 0) {
    throw new Error(
      pickLocale(
        lang,
        `Preset "${name}": no effects applied (${res.skippedComponents.join(', ')}).`,
        `Preset "${name}": nenhum efeito aplicado (${res.skippedComponents.join(', ')}).`,
      ),
    );
  }
  const skipMsg =
    res.skippedComponents.length > 0
      ? pickLocale(
          lang,
          ` | Skipped: ${res.skippedComponents.join(', ')}`,
          ` | Não aplicados: ${res.skippedComponents.join(', ')}`,
        )
      : '';
  const warnMsg = res.warnings && res.warnings.length > 0 ? ` | ${res.warnings.join(' | ')}` : '';
  // Premiere's scripting APIs (ExtendScript DOM/QE and UXP) cannot set a transition's parameters, so a transition saved with a
  // changed direction/settings goes in with its defaults. Say so instead of leaving it looking like a faithful apply.
  const transitionMsg =
    preset && res.appliedComponents > 0 && isTransitionPresetWithParams(preset)
      ? pickLocale(
          lang,
          ' | Transition applied with Premiere defaults: its saved direction/settings cannot be set by script. Apply it from the Premiere Effects panel to keep them.',
          ' | Transição aplicada com os valores padrão do Premiere: a direção/ajustes salvos não podem ser definidos por script. Aplique pelo painel Effects do Premiere para mantê-los.',
        )
      : '';
  return pickLocale(
    lang,
    `Preset "${name}": ${res.appliedComponents} effect(s) applied, ${res.updatedParams} param(s)${skipMsg}${warnMsg}${transitionMsg}.`,
    `Preset "${name}": ${res.appliedComponents} efeito(s) aplicado(s), ${res.updatedParams} param(s)${skipMsg}${warnMsg}${transitionMsg}.`,
  );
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

function hasActiveEffectsChannels(): boolean {
  for (const [key, ch] of coalescedChannels.entries()) {
    if ((key.startsWith('fx:') || key === 'ec:playhead') && (ch.inFlight || ch.pending !== null)) {
      return true;
    }
  }
  return false;
}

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
    id: `albert-fx-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name,
    folderPath,
    source: 'albert',
    createdAt: new Date().toISOString(),
    components,
  };
}

function normalizeLocalFilePath(rawPath: string): string {
  let out = rawPath.trim();
  if (/^file:\/\//i.test(out)) {
    let body = out.replace(/^file:\/\/(?:localhost)?/i, '');
    try {
      body = decodeURIComponent(body);
    } catch {
      try {
        body = decodeURI(body);
      } catch {
        // keep original if decode fails
      }
    }
    body = body.replace(/^\/([A-Za-z]:)/, '$1');
    if (/^[A-Za-z]:\//.test(body)) {
      body = body.replace(/\//g, '\\');
    }
    out = body;
  }
  return out;
}

function resolveProfileExportTarget(
  outPath: string | undefined,
  dialogTitle: string,
  defaultDir: string,
  defaultFileName: string,
): { path: string | null; cancelled: boolean } {
  if (outPath && outPath.trim()) {
    return { path: normalizeLocalFilePath(outPath), cancelled: false };
  }
  const g = globalThis as unknown as {
    cep?: {
      fs?: {
        showSaveDialogEx?: (
          title: string,
          initialPath: string,
          fileTypes: string[],
          defaultName: string,
          friendlyFilePrefix?: string,
        ) => { err: number; data?: string };
      };
    };
  };
  if (g.cep?.fs?.showSaveDialogEx) {
    try {
      const res = g.cep.fs.showSaveDialogEx(
        dialogTitle,
        defaultDir,
        ['json'],
        defaultFileName,
        'JSON (*.json)',
      );
      if (res && res.err === 0) {
        const picked = typeof res.data === 'string' ? normalizeLocalFilePath(res.data) : '';
        return picked ? { path: picked, cancelled: false } : { path: null, cancelled: true };
      }
    } catch {
      // Fall back to deterministic exports folder below
    }
  }
  if (!isNodeAvailable()) {
    return { path: null, cancelled: false };
  }
  const pathMod = getNodeModule('path');
  return { path: pathMod.join(defaultDir, 'exports', defaultFileName), cancelled: false };
}

function getBackend(): { cfg: ConfigStore; prev: PreviewGenerator } | null {
  if (!isNodeAvailable()) return null;
  const expectedDataDir = getDefaultDataDir();
  if (!storeBackend || storeBackend.dataDir !== expectedDataDir) {
    storeBackend = new ConfigStore({ dataDir: expectedDataDir });
    previewGen = null;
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

function getValetStore(): ValetStore | null {
  if (!isNodeAvailable()) return null;
  return new ValetStore({ dataDir: getDefaultDataDir() });
}

function getTrayStore(): TrayStore | null {
  if (!isNodeAvailable()) return null;
  return new TrayStore({ generalDataDir: getDefaultDataDir() });
}

const AEGRAPHIC_EXT_RE = /\.aegraphic$/i;

function pickPositiveNumber(primary?: number, fallback?: number): number | undefined {
  if (typeof primary === 'number' && Number.isFinite(primary) && primary > 0) {
    return primary;
  }
  if (typeof fallback === 'number' && Number.isFinite(fallback) && fallback > 0) {
    return fallback;
  }
  return undefined;
}

function resolveClipAegraphicPath(clip: TrayClipEntry): string {
  if (clip.kind !== 'mogrt') return '';
  const mogrt = typeof clip.mogrtPath === 'string' ? clip.mogrtPath.trim() : '';
  if (mogrt && AEGRAPHIC_EXT_RE.test(mogrt)) return mogrt;
  const media = typeof clip.mediaPath === 'string' ? clip.mediaPath.trim() : '';
  if (!mogrt && media && AEGRAPHIC_EXT_RE.test(media)) return media;
  return '';
}

function resolveTrayCacheDir(): string {
  if (!isNodeAvailable()) return '';
  const dataDir = getBackend()?.cfg.dataDir || getDefaultDataDir();
  return getBackend()?.cfg.getCacheDir() || `${dataDir}/cache`;
}

async function prepareTrayInsertResources(
  tray: TrayItem,
  cacheDir: string,
  language?: AlbertLanguage,
): Promise<{
  syntheticPathsByKey: Record<string, string>;
  packagedMogrtPathsByKey: Record<string, string>;
  warnings: string[];
}> {
  const syntheticPathsByKey: Record<string, string> = {};
  const packagedMogrtPathsByKey: Record<string, string> = {};
  const warnings: string[] = [];
  if (!cacheDir) {
    return { syntheticPathsByKey, packagedMogrtPathsByKey, warnings };
  }

  const syntheticClips = tray.clips.filter(
    (c) =>
      c.kind === 'adjustment' ||
      c.kind === 'solid' ||
      (c.kind === 'mogrt' && c.isAdjustmentLayer === true) ||
      resolveClipAegraphicPath(c) !== '',
  );
  const aegraphicClips = tray.clips.filter((c) => resolveClipAegraphicPath(c) !== '');

  if (syntheticClips.length === 0 && aegraphicClips.length === 0) {
    return { syntheticPathsByKey, packagedMogrtPathsByKey, warnings };
  }

  let snap: Partial<SequenceSnapshotInfo> = {};
  try {
    const rawSnap = await hostApi.getSequenceSnapshotInfo();
    if (rawSnap && typeof rawSnap === 'object') {
      snap = rawSnap;
    }
  } catch {
    // Fall back to clip spec / default 1080p30 when snapshot is unavailable
  }

  for (const clip of syntheticClips) {
    if (!isSafeRecordKey(clip.id)) continue;
    const spec = clip.syntheticSpec;
    const resolvedAePath = resolveClipAegraphicPath(clip);
    const kind: 'adjustment' | 'solid' =
      clip.kind === 'solid' || spec?.kind === 'solid' ? 'solid' : 'adjustment';
    const trimmedClipName = typeof clip.clipName === 'string' ? clip.clipName.trim() : '';
    const baseSpec: SyntheticMediaPrprojSpec = {
      kind,
      width: pickPositiveNumber(spec?.width, snap.width) ?? 1920,
      height: pickPositiveNumber(spec?.height, snap.height) ?? 1080,
      frameRate: pickPositiveNumber(snap.frameRate) ?? 30,
      pixelAspectRatio: {
        num: pickPositiveNumber(snap.pixelAspectNum) ?? 1,
        den: pickPositiveNumber(snap.pixelAspectDen) ?? 1,
      },
      colorHex: spec?.colorHex || '#000000',
      name:
        trimmedClipName ||
        (kind === 'adjustment'
          ? pickLocale(language, 'Adjustment Layer', 'Camada de Ajuste')
          : pickLocale(language, 'Solid', 'Sólido')),
    };
    const synthSpec: SyntheticMediaPrprojSpec = resolvedAePath
      ? {
          ...baseSpec,
          aegraphicMediaPath: resolvedAePath,
          isAdjustmentLayer: clip.isAdjustmentLayer === true,
        }
      : baseSpec;
    try {
      syntheticPathsByKey[clip.id] = ensureSyntheticMediaPrprojFile(cacheDir, synthSpec);
      if (clip.isAdjustmentLayer === true && resolvedAePath !== '') {
        const fallbackKey = `adjfallback:${clip.id}`;
        if (isSafeRecordKey(fallbackKey)) {
          syntheticPathsByKey[fallbackKey] = ensureSyntheticMediaPrprojFile(cacheDir, {
            ...baseSpec,
            kind: 'adjustment',
            isAdjustmentLayer: true,
          });
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg) {
        warnings.push(
          pickLocale(
            language,
            `Failed to prepare synthetic media "${trimmedClipName || clip.id}": ${msg}`,
            `Falha ao preparar mídia sintética "${trimmedClipName || clip.id}": ${msg}`,
          ),
        );
      }
    }
  }

  for (const clip of aegraphicClips) {
    if (!isSafeRecordKey(clip.id)) continue;
    const aegraphicPath = resolveClipAegraphicPath(clip);
    const trimmedClipName = typeof clip.clipName === 'string' ? clip.clipName.trim() : '';
    const rawDurationSec = Number(clip.durationTicks) / TICKS_PER_SECOND;
    const durationSeconds =
      Number.isFinite(rawDurationSec) && rawDurationSec > 0 ? rawDurationSec : undefined;
    try {
      const packagedPath = await ensurePackagedMogrtFromAegraphic(cacheDir, {
        aegraphicPath,
        clipName: trimmedClipName || clip.clipName,
        width: pickPositiveNumber(snap.width, clip.syntheticSpec?.width),
        height: pickPositiveNumber(snap.height, clip.syntheticSpec?.height),
        frameRate: pickPositiveNumber(snap.frameRate),
        durationSeconds,
      });
      if (packagedPath) {
        packagedMogrtPathsByKey[clip.id] = packagedPath;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg) {
        warnings.push(
          pickLocale(
            language,
            `Failed to package "${trimmedClipName || clip.id}": ${msg}`,
            `Falha ao empacotar "${trimmedClipName || clip.id}": ${msg}`,
          ),
        );
      }
    }
  }

  return { syntheticPathsByKey, packagedMogrtPathsByKey, warnings };
}

function summarizeTrayFeedback(
  trayName: string,
  action: 'insert' | 'apply',
  res: TrayInsertHostResult,
  prepWarnings: string[],
  language?: AlbertLanguage,
): {
  traysStatus: string | null;
  traysError: string | null;
  traysWarning: string | null;
  succeeded: boolean;
} {
  const warningsSet = new Set<string>();
  for (const w of [...prepWarnings, ...(res.warnings ?? [])]) {
    const trimmed = String(w ?? '').trim();
    if (trimmed) warningsSet.add(trimmed);
  }
  const warningsList = Array.from(warningsSet);

  const skippedSet = new Set<string>();
  for (const s of [...(res.skippedClips ?? []), ...(res.skippedComponents ?? [])]) {
    const trimmed = String(s ?? '').trim();
    if (trimmed) skippedSet.add(trimmed);
  }
  const skippedList = Array.from(skippedSet);

  const count = action === 'apply' ? (res.appliedClips ?? 0) : (res.insertedCount ?? 0);
  if (count <= 0) {
    const details: string[] = [];
    if (warningsList.length > 0) details.push(warningsList.join(' | '));
    if (skippedList.length > 0) {
      details.push(
        pickLocale(
          language,
          `Skipped: ${skippedList.join(', ')}`,
          `Ignorados: ${skippedList.join(', ')}`,
        ),
      );
    }
    if (details.length === 0 && res.message) details.push(res.message);
    const base =
      action === 'apply'
        ? pickLocale(
            language,
            `No effects from "${trayName}" were applied.`,
            `Nenhum efeito de "${trayName}" foi aplicado.`,
          )
        : pickLocale(
            language,
            `No clips from "${trayName}" were inserted.`,
            `Nenhum clipe de "${trayName}" foi inserido.`,
          );
    return {
      traysStatus: null,
      traysWarning: null,
      traysError: details.length > 0 ? `${base} ${details.join(' · ')}` : base,
      succeeded: false,
    };
  }

  const statusText =
    action === 'apply'
      ? pickLocale(
          language,
          `Effects from "${trayName}" applied (${count} clip(s)).`,
          `Efeitos de "${trayName}" aplicados (${count} clipe(s)).`,
        )
      : pickLocale(
          language,
          `Tray "${trayName}" inserted (${count} clip(s)).`,
          `Tray "${trayName}" inserido (${count} clipe(s)).`,
        );

  const warningParts: string[] = [];
  if (warningsList.length > 0) {
    warningParts.push(warningsList.join(' | '));
  }
  if (skippedList.length > 0 && warningsList.length === 0) {
    warningParts.push(
      pickLocale(
        language,
        `Skipped: ${skippedList.join(', ')}`,
        `Ignorados: ${skippedList.join(', ')}`,
      ),
    );
  }

  return {
    traysStatus: statusText,
    traysError: null,
    traysWarning: warningParts.length > 0 ? warningParts.join(' · ') : null,
    succeeded: true,
  };
}

function trayHasAdjustmentLayerMogrt(tray: TrayItem): boolean {
  return tray.clips.some(
    (c) =>
      isSafeRecordKey(c.id) &&
      !c.isAudio &&
      c.isAdjustmentLayer === true &&
      (c.kind === 'mogrt' || resolveClipAegraphicPath(c) !== ''),
  );
}

async function waitControlSurfaceFocusSettle(ms: number): Promise<void> {
  if (!(ms > 0)) return;
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

function buildAdjustmentTargetLocator(item: TrayPendingAdjustmentClipInfo) {
  return {
    trackType: 'video' as const,
    trackIndex: item.trackIndex,
    startTicks: item.startTicks,
    ...(item.nodeId ? { nodeId: item.nodeId } : {}),
  };
}

function samePlacedLocator(a: TrayPlacedClipLocator, b: TrayPendingAdjustmentClipInfo): boolean {
  if (a.nodeId && b.nodeId && a.nodeId === b.nodeId) return true;
  return (
    a.trackType === 'video' &&
    a.trackIndex === b.trackIndex &&
    String(a.startTicks) === String(b.startTicks)
  );
}

async function finalizePendingAdjustmentClipsViaControlSurface(
  res: TrayInsertHostResult,
  language?: AlbertLanguage,
): Promise<void> {
  const pending: TrayPendingAdjustmentClipInfo[] = Array.isArray(res.pendingAdjustmentClips)
    ? res.pendingAdjustmentClips
    : [];
  if (pending.length === 0) return;

  const warnings = Array.isArray(res.warnings) ? [...res.warnings] : [];
  const skippedClips = Array.isArray(res.skippedClips) ? [...res.skippedClips] : [];
  let insertedCount = typeof res.insertedCount === 'number' ? res.insertedCount : 0;
  let survivingLocators: TrayPlacedClipLocator[] = Array.isArray(res.placedClipLocators)
    ? [...res.placedClipLocators]
    : [];

  for (let i = 0; i < pending.length; i += 1) {
    const item = pending[i];
    const isLast = i === pending.length - 1;
    const baseLocator = buildAdjustmentTargetLocator(item);
    const buildRestorePart = (excludeFailedCurrent: boolean): { restoreClipLocators?: TrayPlacedClipLocator[] } => {
      if (!isLast) return {};
      const locs = excludeFailedCurrent
        ? survivingLocators.filter((loc) => !samePlacedLocator(loc, item))
        : survivingLocators;
      return locs.length > 0 ? { restoreClipLocators: locs } : {};
    };

    const selRes = await hostApi.selectTrayAdjustmentTarget({
      ...baseLocator,
      clipName: item.clipName,
    });

    if (!selRes.ok || !selRes.found) {
      warnings.push(
        selRes.message ||
          pickLocale(
            language,
            `Clip "${item.clipName}" not found to apply Adjustment Layer.`,
            `Clipe "${item.clipName}" não encontrado para aplicar Adjustment Layer.`,
          ),
      );
      const restorePart = buildRestorePart(true);
      if (restorePart.restoreClipLocators) {
        await hostApi
          .finalizeTrayAdjustmentTarget({
            ...baseLocator,
            commandOk: false,
            removeOnFailure: false,
            ...restorePart,
          })
          .catch(() => undefined);
      }
      continue;
    }

    if (selRes.alreadyAdjustment) {
      const restorePart = buildRestorePart(false);
      if (restorePart.restoreClipLocators) {
        await hostApi
          .finalizeTrayAdjustmentTarget({
            ...baseLocator,
            commandOk: true,
            ...restorePart,
          })
          .catch(() => undefined);
      }
      continue;
    }

    let execRes = await execControlSurfaceCommand('cmd.clip.adjustmentlayer', {
      timeoutMs: 3500,
    });
    let finRes = await hostApi.finalizeTrayAdjustmentTarget({
      ...baseLocator,
      clipName: item.clipName,
      commandOk: execRes.ok,
      ...(execRes.error ? { commandError: execRes.error } : {}),
      removeOnFailure: false,
      ...buildRestorePart(false),
    });

    const focusDelays = [80, 140];
    for (
      let attempt = 0;
      !finRes.converted && !finRes.removed && attempt < focusDelays.length;
      attempt += 1
    ) {
      const focusRes = await execControlSurfaceCommand('uif.window.Timelines', {
        contextId: 'global',
        timeoutMs: 2500,
      }).catch(() => ({ ok: false, transportAvailable: true, error: 'uif.window.Timelines timeout' }));
      await waitControlSurfaceFocusSettle(focusDelays[attempt]);
      await hostApi
        .selectTrayAdjustmentTarget({
          ...baseLocator,
          clipName: item.clipName,
        })
        .catch(() => undefined);
      execRes = await execControlSurfaceCommand('cmd.clip.adjustmentlayer', {
        contextId: 'global',
        timeoutMs: 3500,
      });
      const isFinalAttempt = attempt === focusDelays.length - 1;
      const errDiag =
        execRes.error ||
        (!focusRes.ok && focusRes.error ? `focus=${focusRes.error}` : undefined);
      finRes = await hostApi.finalizeTrayAdjustmentTarget({
        ...baseLocator,
        clipName: item.clipName,
        commandOk: execRes.ok,
        ...(errDiag ? { commandError: errDiag } : {}),
        removeOnFailure: isFinalAttempt,
        ...buildRestorePart(isFinalAttempt),
      });
    }

    if (!finRes.converted) {
      if (finRes.removed) {
        survivingLocators = survivingLocators.filter((loc) => !samePlacedLocator(loc, item));
        insertedCount = Math.max(0, insertedCount - 1);
        skippedClips.push(item.clipName || item.clipId);
      }
      warnings.push(
        finRes.message ||
          execRes.error ||
          pickLocale(
            language,
            `Failed to convert "${item.clipName}" to Adjustment Layer via ControlSurface.`,
            `Falha ao converter "${item.clipName}" para Adjustment Layer via ControlSurface.`,
          ),
      );
    }
  }

  res.insertedCount = insertedCount;
  res.skippedClips = skippedClips;
  res.warnings = warnings;
}

async function inspectActiveSelectionKeyframesViaUxp(): Promise<UxpInspectedClipMeta[]> {
  try {
    if (!isRunningInCep() || !isNodeAvailable() || !isUxpBridgeConnected()) {
      return [];
    }
    await ensureUxpBridgeServer().catch(() => undefined);
    const res = await sendUxpBridgeCommand(
      { type: 'inspectClipKeyframes', payload: {} },
      { timeoutMs: 2500 },
    );
    if (!res.ok || !Array.isArray(res.clips)) return [];
    return res.clips;
  } catch {
    return [];
  }
}

/** The Tray without its sounds, when "With Audio" is off. A Tray that is only sound stays as it is. */
export function trayForInsert(tray: TrayItem, withAudio: boolean): TrayItem {
  const clips = tray.clips.filter((c) => !c.isAudio);
  return withAudio || clips.length === 0 || clips.length === tray.clips.length ? tray : { ...tray, clips, audioClipCount: 0 };
}

/** The timeline takes placeholders by either route: the Bricks option, or the native module. */
function canDragPlaceholders(get: () => AlbertStoreState): boolean {
  return Boolean(get().config.bricksEnabled) || isNativeAssetDragReady();
}

async function executeTrayHostAction(
  set: (partial: Partial<AlbertStoreState>) => void,
  get: () => AlbertStoreState,
  opts: {
    tray: TrayItem;
    insertOpts: TrayInsertOptions;
    invoke: (
      payload: TrayInsertHostPayload,
    ) => Promise<TrayInsertHostResult & { dropped?: boolean }>;
    failFallback: string;
    isDrop?: boolean;
  },
): Promise<void> {
  const lang = get().config.language;
  const tray =
    opts.insertOpts.action === 'apply' ? opts.tray : trayForInsert(opts.tray, get().config.includeAudioOnInsert);
  const cacheDir = resolveTrayCacheDir();
  set({ traysBusy: true, traysError: null, traysWarning: null });
  try {
    const needsControlSurfaceAdj =
      opts.insertOpts.action !== 'apply' && trayHasAdjustmentLayerMogrt(tray);

    if (needsControlSurfaceAdj) {
      const ping = await pingControlSurface(600);
      if (!ping.transportAvailable) {
        const paths = getControlSurfaceInstallPaths();
        if (isControlSurfacePluginInstalled(paths.installedAcsrfPath)) {
          try {
            ensureControlSurfaceSettingsXml();
          } catch {
            // Non-fatal: user will still be prompted to restart Premiere
          }
          const csStatus = readControlSurfaceStatus();
          const detailSuffix = csStatus?.lastError ? ` (${csStatus.lastError})` : '';
          throw new Error(
            pickLocale(
              lang,
              `Albert_ControlSurface.acsrf plugin installed at "${paths.installedAcsrfPath}", but disconnected${detailSuffix}. Restart Premiere Pro once to activate the .aegraphic adjustment layer.`,
              `Plugin Albert_ControlSurface.acsrf instalado em "${paths.installedAcsrfPath}", mas desconectado${detailSuffix}. Reinicie o Premiere Pro uma vez para ativar a camada de ajuste .aegraphic.`,
            ),
          );
        }
        throw new Error(
          pickLocale(
            lang,
            `Tray with .aegraphic adjustment layer requires the native Albert_ControlSurface.acsrf plugin. Run "${paths.installerScriptPath}" as Administrator and restart Premiere Pro.`,
            `Tray com camada de ajuste .aegraphic requer o plugin nativo Albert_ControlSurface.acsrf. Execute "${paths.installerScriptPath}" como Administrador e reinicie o Premiere Pro.`,
          ),
        );
      }
      if (!ping.ok) {
        throw new Error(
          ping.error ||
            pickLocale(
              lang,
              'Albert.ControlSurface plugin connected to Premiere without access to HostCommandSuite.',
              'Plugin Albert.ControlSurface conectado ao Premiere sem acesso à HostCommandSuite.',
            ),
        );
      }
    }

    const prep =
      opts.insertOpts.action === 'apply'
        ? { syntheticPathsByKey: {}, packagedMogrtPathsByKey: {}, warnings: [] }
        : await prepareTrayInsertResources(tray, cacheDir, lang);
    const mergedPrepWarnings = [...prep.warnings];

    const res = await opts.invoke({
      tray,
      options: opts.insertOpts,
      ...(Object.keys(prep.syntheticPathsByKey).length > 0
        ? { syntheticPathsByKey: prep.syntheticPathsByKey }
        : {}),
      ...(Object.keys(prep.packagedMogrtPathsByKey).length > 0
        ? { packagedMogrtPathsByKey: prep.packagedMogrtPathsByKey }
        : {}),
      ...(opts.isDrop ? { isDropContext: true, fullLengthBlock: true } : {}),
      ...(needsControlSurfaceAdj ? { allowPendingAdjustmentLayer: true } : {}),
      exactCurve: get().config.conciergeExactCurve,
    });
    if (!res.ok) {
      const mergedWarnings = Array.from(
        new Set(
          [...mergedPrepWarnings, ...(res.warnings ?? [])]
            .map((w) => String(w ?? '').trim())
            .filter(Boolean),
        ),
      );
      const extra = [
        ...mergedWarnings,
        ...((res.skippedClips?.length ?? 0) > 0
          ? [
              pickLocale(
                lang,
                `Skipped: ${res.skippedClips!.join(', ')}`,
                `Ignorados: ${res.skippedClips!.join(', ')}`,
              ),
            ]
          : []),
      ]
        .filter(Boolean)
        .join(' · ');
      throw new Error(res.message || extra || opts.failFallback);
    }
    if (opts.isDrop && res.dropped === false) {
      return;
    }

    if (
      needsControlSurfaceAdj &&
      Array.isArray(res.pendingAdjustmentClips) &&
      res.pendingAdjustmentClips.length > 0
    ) {
      await finalizePendingAdjustmentClipsViaControlSurface(res, lang);
    }

    const action = res.mode ?? opts.insertOpts.action;
    const feedback = summarizeTrayFeedback(tray.name, action, res, mergedPrepWarnings, lang);
    set({
      traysStatus: feedback.traysStatus,
      traysError: feedback.traysError,
      traysWarning: feedback.traysWarning,
    });
    if (feedback.succeeded) {
      void get().refreshClipEffects();
      void get().refreshAnimatedProperties();
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    set({ traysStatus: null, traysWarning: null, traysError: msg, errorMessage: msg });
  } finally {
    set({ traysBusy: false });
  }
}

function resolveExtensionRootDir(): string | undefined {
  const cep = (globalThis as { __adobe_cep__?: { getSystemPath?: (type: string) => string } })
    .__adobe_cep__;
  const cepExt = cep?.getSystemPath?.('extension');
  if (typeof cepExt === 'string' && cepExt.trim()) return cepPathToFs(cepExt);
  if (!isNodeAvailable()) return undefined;
  try {
    const fs = getNodeModule('fs');
    const path = getNodeModule('path');
    const cwd = process.cwd();
    if (fs.existsSync(path.join(cwd, 'CSXS', 'manifest.xml'))) {
      return cwd;
    }
  } catch {
    // ignore
  }
  return undefined;
}

const MEDIA_UUID_RE = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

function normalizeMogrtMatchName(raw: string): string {
  return String(raw ?? '')
    .replace(/^.*[\\\/]/, '')
    .replace(/\s+\d+x\d+$/, '')
    .replace(/\.aegraphic$/i, '')
    .replace(/\.mogrt$/i, '')
    .replace(/\s+(?:\(\d+\)|copy(?:\s+\d+)?|c[oó]pia(?:\s+\d+)?)$/i, '')
    .trim()
    .toLowerCase();
}

function extractMediaUuid(mediaPath: string): string | null {
  const m = MEDIA_UUID_RE.exec(String(mediaPath ?? ''));
  return m ? m[1].toLowerCase() : null;
}

function isDefinitionStale(def: MogrtDefinition): boolean {
  if ((def.schemaVersion ?? 1) < CURRENT_MOGRT_DEFINITION_SCHEMA_VERSION) {
    return true;
  }
  return def.controls.some(
    (c) => c.type === MogrtControlType.Dropdown && (!c.options || c.options.length === 0),
  );
}

function resolveDefinitionForClip(
  clip: RawSelectedClipInfo,
  defs: Record<string, MogrtDefinition>,
): MogrtDefinition | null {
  const mediaUuid = extractMediaUuid(clip.mediaPath);
  const allDefs = Object.values(defs);

  if (mediaUuid) {
    for (const def of allDefs) {
      if (
        def.capsuleId.trim().toLowerCase() === mediaUuid ||
        def.key.trim().toLowerCase() === mediaUuid
      ) {
        return def;
      }
    }
  }

  const rawProjClean = clip.projectItemName
    .replace(/\s+\d+x\d+$/, '')
    .replace(/\.aegraphic$/i, '')
    .replace(/\.mogrt$/i, '')
    .trim()
    .toLowerCase();
  const cleanProjNorm = normalizeMogrtMatchName(clip.projectItemName);
  const clipBase = clip.clipName.trim().toLowerCase();
  const clipNorm = normalizeMogrtMatchName(clip.clipName);

  for (const def of allDefs) {
    const defName = def.capsuleName.trim().toLowerCase();
    const defStem = normalizeMogrtMatchName(def.sourcePath);
    if (
      defName === rawProjClean ||
      defName === clipBase ||
      (cleanProjNorm && (defName === cleanProjNorm || defStem === cleanProjNorm)) ||
      (clipNorm && (defName === clipNorm || defStem === clipNorm))
    ) {
      return def;
    }
  }

  // Structural param-signature fallback for renamed copies
  if (clip.params.length >= 2) {
    const paramNames = new Set(clip.params.map((p) => p.displayName.trim().toLowerCase()));
    let bestDef: MogrtDefinition | null = null;
    let bestOverlap = 0;
    for (const def of allDefs) {
      const nonGroup = def.controls.filter((c) => c.type !== MogrtControlType.Group);
      if (nonGroup.length === 0) continue;
      let matches = 0;
      for (const ctrl of nonGroup) {
        if (paramNames.has(ctrl.name.trim().toLowerCase())) matches++;
      }
      if (matches >= 2 && matches / paramNames.size >= 0.75 && matches > bestOverlap) {
        bestOverlap = matches;
        bestDef = def;
      }
    }
    if (bestDef) return bestDef;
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

let activeEtiquetteCancelToken: EtiquetteCancelToken | null = null;

const DEFAULT_ETIQUETTE_PREFS: EtiquettePrefs = {
  scope: 'track',
  mode: 'safe',
  merge: 'separate',
  destIndex: null,
  targetDb: -18,
  peakDb: -1,
  noiseDb: -42,
  highpassHz: 63,
  gainLimitDb: 30,
  downDbPerSec: 20,
  riseSec: 3,
};

const DEFAULT_CONFIG: AlbertConfig = {
  language: 'en',
  libraries: [],
  bricksEnabled: false,
  ffmpegPath: '',
  ffprobePath: '',
  transitionCutMode: false,
  includeAudioOnInsert: true,
  keepTextsOnReplace: true,
  keepColorsOnReplace: true,
  conciergePlayheadFallback: true,
  conciergeExactCurve: false,
  conciergeShortcut: DEFAULT_CONCIERGE_SHORTCUT,
  conciergeCommandShortcut: DEFAULT_CONCIERGE_COMMAND_SHORTCUT,
  valetInsertPlacement: 'above-selection',
  valetTextMogrtPath: '',
  valetStaggerFrames: 3,
  valetPinnedBottom: false,
  valetFitHeight: true,
  valetPinnedHeight: 96,
  pinnedEffectFolders: [],
  trayEffectFolders: {},
  updater: {
    manifestUrl: DEFAULT_UPDATER_MANIFEST_URL,
    allowedHosts: [...DEFAULT_UPDATER_ALLOWED_HOSTS],
    autoCheckOnStartup: false,
  },
};

export const useAlbertStore = create<AlbertStoreState>((set, get) => ({
  initialized: false,
  scanning: false,
  statusMessage: pickLocale(DEFAULT_CONFIG.language, 'Ready', 'Pronto'),
  errorMessage: null,
  hostInitError: null,
  hostVersion: null,
  hostJsxStamp: null,
  inPremiere: false,

  activeTab: 'browse',
  workspace: stripModules(readPersistedWorkspaceLayout(), disabledModulesFor(null)),
  workspacePresets: readPersistedWorkspacePresets(),
  browseSidebarWidth: null,
  browseSidebarHeight: null,
  curvesLayoutPrefs: null,
  commandBarOpen: false,
  commandBarMode: 'cmd',
  conciergeUsage: {},
  conciergeTargetState: null,

  etiquetteState: null,
  etiquettePrefs: DEFAULT_ETIQUETTE_PREFS,
  etiquetteRunning: false,
  etiquetteProgress: null,
  etiquetteSummary: null,
  etiquetteError: null,

  folioScope: 'project',
  folioProjectState: null,
  folioUnsavedProject: false,
  folioNotebookDir: null,
  folioNotes: [],
  folioActiveNote: null,
  folioSequences: [],
  folioTrashToast: null,
  folioStatus: null,
  folioError: null,

  valetProfiles: [],
  activeValetProfileId: 'default',
  valetEditMode: false,
  valetEditorOpen: false,
  valetEditingButton: null,
  valetPrefillSlot: null,
  valetBusy: false,
  valetStatus: null,
  valetWarning: null,
  valetError: null,

  traysScope: 'general',
  traysProjectPath: null,
  traysProjectName: null,
  traysProfiles: [],
  activeTraysProfileId: 'default-trays',
  traysItems: [],
  traysBusy: false,
  assetWatch: { active: false, removeAfter: false, captured: 0, skipped: 0, failed: 0, lastName: null, message: null },
  traysStatus: null,
  traysError: null,
  traysWarning: null,

  updaterState: {
    currentVersion: '1.0.0',
    checking: false,
    downloading: false,
    availableManifest: null,
    pendingResult: null,
    lastError: null,
  },
  updaterStagedDir: null,
  updaterStagedVersion: null,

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
  curvePresets: [],
  curveMetaByClip: {},
  curvesUndoByClip: {},
  curvesRedoByClip: {},
  selectedTransformByClip: {},
  previewingCurveSegment: false,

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
  pausedEffects: safeReadPausedEffects(),
  applyingEffects: false,
  effectsInteractionDepth: 0,
  transitionEdge: 'auto',

  initialize: async () => {
    if (get().initialized) return;
    const inPremiere = isRunningInCep();
    const backend = getBackend();

    if (backend) {
      const config = backend.cfg.loadConfig();
      setCepBridgeLanguage(config.language);
      const favorites = new Set(safeLoad(() => backend.cfg.getFavorites(), []));
      const definitions = safeLoad(() => backend.cfg.getDefinitionsMap(), {});
      const presets = safeLoad(() => backend.cfg.getAllPresets(), []);
      const palettes = safeLoad(() => backend.cfg.getPalettes(), []);
      const fonts = safeLoad(() => listSystemFonts(), []);
      const albertEffectPresets = safeLoad(() => backend.cfg.getEffectPresets(), []);
      const conciergeUsage = safeLoad(() => backend.cfg.getConciergeUsage(), {});
      const etiquettePrefs = safeLoad(() => backend.cfg.getEtiquettePrefs(), DEFAULT_ETIQUETTE_PREFS);
      const cachedIndex = safeLoad(() => backend.cfg.getCachedLibraryIndex(), null);
      const premiereEffectPresets = safeLoad(
        () => loadAllPremierePresets(collectExtraPrfpsetPaths(config, cachedIndex)),
        [],
      );
      const favoriteEffects = new Set(safeLoad(() => backend.cfg.getFavoriteEffects(), []));
      const expandedFolders = safeLoad(() => backend.cfg.getExpandedFolders(), {});
      const curvePresets = safeLoad(() => backend.cfg.getCurvePresets(), []);
      const curveMetaByClip = safeLoad(() => backend.cfg.getCurveSegmentMetaMap(), {});
      const valetProfiles = safeLoad(
        () => new ValetStore({ dataDir: backend.cfg.dataDir }).loadProfiles(),
        [],
      );
      const activeValetProfileId =
        valetProfiles.find((p) => p.id === config.activeValetProfileId)?.id ??
        valetProfiles[0]?.id ??
        'default';
      const installedVersion = safeLoad(
        () => readInstalledAlbertVersion(resolveExtensionRootDir()),
        '1.0.0',
      );
      const pendingUpdaterResult = safeLoad(
        () => readPendingUpdaterResult(backend.cfg.dataDir),
        null,
      );

      const uiState = safeLoad(
        () =>
          typeof backend.cfg.getUiState === 'function' ? backend.cfg.getUiState() : {},
        {},
      );
      const uiPatchToMigrate: Partial<AlbertUiState> = {};

      let workspace = get().workspace;
      if (uiState.workspaceLayout !== undefined) {
        workspace = normalizeWorkspaceState(uiState.workspaceLayout, 'browse');
        writePersistedWorkspaceLayout(workspace);
      } else if (hasLocalStorageItem(WORKSPACE_LAYOUT_STORAGE_KEY)) {
        uiPatchToMigrate.workspaceLayout = workspace;
      }

      let workspacePresets = get().workspacePresets;
      if (uiState.workspacePresets !== undefined) {
        workspacePresets = parseWorkspacePresetsList(uiState.workspacePresets);
        writePersistedWorkspacePresets(workspacePresets);
      } else if (
        hasLocalStorageItem(WORKSPACE_PRESETS_STORAGE_KEY) &&
        workspacePresets.length > 0
      ) {
        uiPatchToMigrate.workspacePresets = workspacePresets;
      }

      const browseSidebarWidth = uiState.browseSidebarWidth ?? get().browseSidebarWidth;
      const browseSidebarHeight = uiState.browseSidebarHeight ?? get().browseSidebarHeight;
      const curvesLayoutPrefs = uiState.curvesLayoutPrefs ?? get().curvesLayoutPrefs;

      if (Object.keys(uiPatchToMigrate).length > 0 && typeof backend.cfg.updateUiState === 'function') {
        safeLoad(() => backend.cfg.updateUiState(uiPatchToMigrate), {});
      }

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

      // panels that are switched off are never shown; the saved layout on disk is left as it was
      workspace = stripModules(workspace, disabledModulesFor(config));

      set({
        initialized: true,
        inPremiere,
        config,
        activeTab: resolveFocusedModule(workspace),
        workspace,
        workspacePresets,
        browseSidebarWidth,
        browseSidebarHeight,
        curvesLayoutPrefs,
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
        conciergeUsage,
        etiquettePrefs,
        expandedFolders,
        curvePresets,
        curveMetaByClip,
        valetProfiles,
        activeValetProfileId,
        updaterState: {
          ...get().updaterState,
          currentVersion: installedVersion,
          pendingResult: pendingUpdaterResult,
        },
        statusMessage:
          cachedItems.length > 0
            ? pickLocale(
                config.language,
                `${cachedItems.length} items (updating...)`,
                `${cachedItems.length} itens (atualizando...)`,
              )
            : pickLocale(config.language, 'Indexing folders...', 'Indexando pastas...'),
      });
    } else {
      const standaloneRaw = readPersistedStandaloneConfig();
      const restoredConfig: AlbertConfig = standaloneRaw
        ? {
            ...get().config,
            ...standaloneRaw,
            language: normalizeAlbertLanguage(standaloneRaw.language ?? get().config.language),
            libraries: Array.isArray(standaloneRaw.libraries)
              ? standaloneRaw.libraries
              : get().config.libraries,
          }
        : get().config;
      const lang = restoredConfig.language;
      setCepBridgeLanguage(lang);
      const curStatus = get().statusMessage;
      set({
        initialized: true,
        inPremiere,
        config: restoredConfig,
        curvePresets: [],
        curveMetaByClip: {},
        ...(curStatus === null || curStatus === 'Ready' || curStatus === 'Pronto'
          ? { statusMessage: pickLocale(lang, 'Ready', 'Pronto') }
          : {}),
      });
    }

    let hostReady = false;
    try {
      const hostInfo = await ensureHostInitialized();
      hostReady = true;
      set({
        hostInitError: null,
        hostVersion: hostInfo?.hostVersion ?? null,
        hostJsxStamp: hostInfo?.jsxStamp ?? null,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({
        hostInitError: msg,
        errorMessage: msg,
        hostVersion: null,
        hostJsxStamp: null,
      });
    }
    const syncSelection = coalesce(() =>
      Promise.allSettled([
        get().refreshSelection(),
        get().refreshAnimatedProperties(),
        get().refreshClipEffects(),
        get().refreshEtiquetteState(),
      ]),
    );
    subscribeHostEvent('com.albert.selectionChanged', syncSelection);
    subscribeHostEvent('com.albert.sequenceActivated', () => {
      if (get().previewingCurveSegment) {
        void stopPreviewLoop(set, get, { restorePlayhead: false });
      }
      syncSelection();
      get().refreshFolioWorkspace().catch(() => {});
      if (get().traysScope === 'project') {
        get().refreshTrays({ scope: 'project', preserveActive: true }).catch(() => {});
      }
    });

    // Run host queries concurrently when host script initialized; never block disk scans on host errors
    if (hostReady && inPremiere && isNodeAvailable()) {
      void ensureUxpBridgeServer().catch(() => undefined);
    }
    if (inPremiere && isNodeAvailable()) {
      stopControlSurfaceHotkeyWatcher?.();
      stopControlSurfaceHotkeyWatcher = startControlSurfaceHotkeyWatcher((evt) => {
        get().triggerConciergeFromNativeHotkey(evt.mode);
      });
    }
    if (hostReady) {
      void Promise.allSettled([
        get().refreshSelection(),
        get().refreshAnimatedProperties(),
        get().refreshEffectsCatalog(),
        get().refreshClipEffects(),
        get().refreshEtiquetteState(),
        get().refreshFolioWorkspace(),
        get().refreshTrays(),
      ]);
    } else {
      void get().refreshTrays();
    }
    void get().refreshLibraries();
    if (get().config.updater?.autoCheckOnStartup) {
      void get().checkForAlbertUpdates();
    }
  },

  refreshLibraries: async () => {
    const backend = getBackend();
    if (!backend) return;
    const myToken = ++activeScanToken;
    const prevCount = get().items.length;
    const initLang = get().config.language;
    set((s) => ({
      scanning: true,
      statusMessage:
        prevCount > 0
          ? pickLocale(
              initLang,
              `${prevCount} items (updating folders...)`,
              `${prevCount} itens (atualizando pastas...)`,
            )
          : pickLocale(initLang, 'Indexing folders...', 'Indexando pastas...'),
      errorMessage: s.hostInitError ?? null,
    }));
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
        const lang = state.config.language;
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
            ? pickLocale(
                lang,
                `${snapshot.items.length} items found`,
                `${snapshot.items.length} itens encontrados`,
              )
            : pickLocale(
                lang,
                `${snapshot.items.length} items (${libName ?? 'indexing'}...)`,
                `${snapshot.items.length} itens (${libName ?? 'indexando'}...)`,
              ),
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
        collectExtraPrfpsetPaths(get().config, res),
      );
      set({ premiereEffectPresets });

      applyScanSnapshot(res, true);
    } catch (err) {
      if (myToken !== activeScanToken) return;
      const errMsg = err instanceof Error ? err.message : String(err);
      set({
        scanning: false,
        errorMessage: pickLocale(
          get().config.language,
          `Error indexing libraries: ${errMsg}`,
          `Erro ao indexar bibliotecas: ${errMsg}`,
        ),
      });
    }
  },

  setActiveTab: (activeTab) => {
    get().focusOrOpenModuleInWorkspace(activeTab);
  },

  setCommandBarOpen: (commandBarOpen) =>
    set({
      commandBarOpen,
      ...(commandBarOpen ? { commandBarMode: 'cmd' as const } : {}),
    }),

  openConcierge: (mode = 'concierge') => {
    set({
      commandBarOpen: true,
      commandBarMode: mode,
    });
    void get().refreshConciergeTargetState();
  },

  triggerConciergeFromNativeHotkey: (mode = 'concierge') => {
    if (get().settingsOpen) return;
    if (isWithinConciergeTriggerDebounce(260)) return;
    markConciergeTriggeredNow();

    const hadPanelFocus =
      typeof document === 'undefined' ||
      ((typeof document.hasFocus !== 'function' || document.hasFocus()) &&
        document.visibilityState !== 'hidden');

    focusAlbertExtensionPanel();
    const { commandBarOpen, commandBarMode } = get();
    if (commandBarOpen && commandBarMode === mode && hadPanelFocus) {
      get().setCommandBarOpen(false);
    } else {
      get().openConcierge(mode);
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        try {
          window.dispatchEvent(new CustomEvent('albert:concierge-focus', { detail: { mode } }));
        } catch {
          // Ignore CustomEvent failures in restricted runtimes
        }
      }
    }
  },

  refreshConciergeTargetState: async () => {
    if (!isRunningInCep()) return;
    try {
      const targetState = await hostApi.getConciergeTargetState();
      set({ conciergeTargetState: targetState });
    } catch {
      // Ignore transient host state query errors
    }
  },

  recordConciergeUse: (itemId) => {
    const backend = getBackend();
    if (backend) {
      try {
        const nextUsage = backend.cfg.recordConciergeUsage(itemId);
        set({ conciergeUsage: nextUsage });
        return;
      } catch {
        // Fallback to in-memory update below
      }
    }
    const prev = get().conciergeUsage;
    const prevEntry = prev[itemId];
    set({
      conciergeUsage: {
        ...prev,
        [itemId]: {
          count: (prevEntry?.count ?? 0) + 1,
          lastUsedMs: Date.now(),
        },
      },
    });
  },

  applyConciergeCatalogEffect: async (effectName, effectKind, itemId) => {
    const edge = get().transitionEdge;
    const isTrans = effectKind === 'videoTransition' || effectKind === 'audioTransition';
    const usePlayheadFallback = get().config.conciergePlayheadFallback !== false;
    await executeGuardedEffectsApply(set, get, async () => {
      const res = await hostApi.applyInstalledEffect({
        effectName,
        effectKind,
        ...(isTrans && edge !== 'auto' ? { transitionEdge: edge } : {}),
        ...(usePlayheadFallback ? { usePlayheadFallback: true } : {}),
      });
      get().recordConciergeUse(itemId);
      return pickLocale(
        get().config.language,
        `"${effectName}" applied to ${res.appliedCount} clip(s).`,
        `"${effectName}" aplicado em ${res.appliedCount} clipe(s).`,
      );
    });
  },

  applyConciergePreset: async (preset, itemId) => {
    const edge = get().transitionEdge;
    const cfg = get().config;
    const lang = cfg.language;
    const usePlayheadFallback = cfg.conciergePlayheadFallback !== false;
    const exactCurve = cfg.conciergeExactCurve === true;
    await executeGuardedEffectsApply(set, get, async () => {
      const res = await hostApi.applyEffectStackPreset({
        components: preset.components,
        ...(edge !== 'auto' ? { transitionEdge: edge } : {}),
        usePlayheadFallback,
        exactCurve,
      });
      if (res.appliedComponents === 0 && res.skippedComponents.length > 0) {
        throw new Error(
          pickLocale(
            lang,
            `Preset "${preset.name}": no effects applied (${res.skippedComponents.join(', ')}).`,
            `Preset "${preset.name}": nenhum efeito aplicado (${res.skippedComponents.join(', ')}).`,
          ),
        );
      }
      get().recordConciergeUse(itemId);
      const skipMsg =
        res.skippedComponents.length > 0
          ? pickLocale(
              lang,
              ` | Skipped: ${res.skippedComponents.join(', ')}`,
              ` | Não aplicados: ${res.skippedComponents.join(', ')}`,
            )
          : '';
      const warnMsg =
        res.warnings && res.warnings.length > 0 ? ` | ${res.warnings.join(' | ')}` : '';
      return pickLocale(
        lang,
        `Preset "${preset.name}": ${res.appliedComponents} effect(s) applied, ${res.updatedParams} param(s)${skipMsg}${warnMsg}.`,
        `Preset "${preset.name}": ${res.appliedComponents} efeito(s) aplicado(s), ${res.updatedParams} param(s)${skipMsg}${warnMsg}.`,
      );
    });
  },

  setWorkspace: (updater) => {
    const prev = get().workspace;
    const rawNext = typeof updater === 'function' ? updater(prev) : updater;
    const next = stripModules(
      normalizeWorkspaceState(rawNext, resolveFocusedModule(prev)),
      disabledModulesFor(get().config),
    );
    if (get().previewingCurveSegment && !isAnyCurvesPaneActive(next)) {
      void stopPreviewLoop(set, get, { restorePlayhead: true });
    }
    const nextActiveTab = resolveFocusedModule(next);
    set({ workspace: next, activeTab: nextActiveTab });
    writePersistedWorkspaceLayout(next);
    syncUiStatePatchToDisk({ workspaceLayout: next });
  },

  setBrowseSidebarSize: (size) => {
    const patch: Partial<AlbertUiState> = {};
    if (typeof size.width === 'number' && Number.isFinite(size.width)) {
      patch.browseSidebarWidth = Math.round(size.width);
    }
    if (typeof size.height === 'number' && Number.isFinite(size.height)) {
      patch.browseSidebarHeight = Math.round(size.height);
    }
    set((s) => ({
      browseSidebarWidth: patch.browseSidebarWidth ?? s.browseSidebarWidth,
      browseSidebarHeight: patch.browseSidebarHeight ?? s.browseSidebarHeight,
    }));
    if (Object.keys(patch).length > 0) {
      syncUiStatePatchToDisk(patch);
    }
  },

  setCurvesLayoutPrefs: (prefs) => {
    set({ curvesLayoutPrefs: prefs });
    syncUiStatePatchToDisk({ curvesLayoutPrefs: prefs });
  },

  focusOrOpenModuleInWorkspace: (module, opts) => {
    const state = get();
    if (disabledModulesFor(state.config).has(module)) return;
    const ws = state.workspace;
    const groups = getGroupOrder(ws.root);
    const focused = findGroup(ws.root, ws.focusedGroupId) ?? groups[0];
    if (!focused) return;

    if (opts?.splitRight) {
      const next = splitGroup(
        ws,
        focused.id,
        'horizontal',
        createWorkspaceTabForState(ws, module, {
          ...(opts.effectsSubView ? { initialEffectsSubView: opts.effectsSubView } : {}),
        }),
        'after',
      );
      get().setWorkspace(next);
      return;
    }

    // 1. Focus an already-active visible pane displaying `module`
    const activeMatch = groups.find(
      (g) => ws.tabsById[g.activeTabId]?.module === module,
    );
    if (activeMatch) {
      get().setWorkspace({
        ...ws,
        focusedGroupId: activeMatch.id,
        ...(ws.maximizedGroupId ? { maximizedGroupId: activeMatch.id } : {}),
      });
      return;
    }

    // 2. Activate a stacked tab matching `module` in any group
    for (const g of groups) {
      const matchTabId = g.tabIds.find((tid) => ws.tabsById[tid]?.module === module);
      if (matchTabId) {
        let next = activateTab(ws, g.id, matchTabId);
        if (next.maximizedGroupId) {
          next = { ...next, maximizedGroupId: g.id };
        }
        get().setWorkspace(next);
        return;
      }
    }

    // 3. Single-tab focused group: switch in-place cleanly without spawning clutter
    if (focused.tabIds.length === 1) {
      const onlyTabId = focused.tabIds[0];
      const existing = ws.tabsById[onlyTabId];
      if (existing) {
        const next: WorkspaceLayoutState = {
          ...ws,
          tabsById: {
            ...ws.tabsById,
            [onlyTabId]: {
              id: onlyTabId,
              module,
              ...(opts?.effectsSubView ? { initialEffectsSubView: opts.effectsSubView } : {}),
            },
          },
        };
        get().setWorkspace(next);
        return;
      }
    }

    // 4. Multi-tab focused group without `module`: open & activate new tab inside focused group
    const next = addTabToGroup(
      ws,
      focused.id,
      createWorkspaceTabForState(ws, module, {
        ...(opts?.effectsSubView ? { initialEffectsSubView: opts.effectsSubView } : {}),
      }),
    );
    get().setWorkspace(next);
  },

  applyBuiltinWorkspacePreset: (presetId) => {
    const next = createWorkspacePreset(presetId);
    get().setWorkspace(next);
    set({
      statusMessage: pickLocale(
        get().config.language,
        `Layout applied: ${presetId}`,
        `Layout aplicado: ${presetId}`,
      ),
    });
  },

  saveCustomWorkspacePreset: (name) => {
    const trimmed = name.trim();
    if (!trimmed) return false;
    const prev = get().workspacePresets;
    const saved: SavedWorkspacePreset = {
      id: `ws-preset-${Date.now()}-${prev.length + 1}`,
      name: trimmed,
      layout: JSON.parse(JSON.stringify(get().workspace)) as WorkspaceLayoutState,
      updatedAt: new Date().toISOString(),
    };
    const next = [saved, ...prev.filter((p) => p.name.toLowerCase() !== trimmed.toLowerCase())];
    set({
      workspacePresets: next,
      statusMessage: pickLocale(
        get().config.language,
        `Layout saved: ${trimmed}`,
        `Layout salvo: ${trimmed}`,
      ),
    });
    writePersistedWorkspacePresets(next);
    syncUiStatePatchToDisk({ workspacePresets: next });
    return true;
  },

  applyCustomWorkspacePreset: (presetId) => {
    const found = get().workspacePresets.find((p) => p.id === presetId);
    if (!found) return;
    get().setWorkspace(normalizeWorkspaceState(JSON.parse(JSON.stringify(found.layout)), 'browse'));
    set({
      statusMessage: pickLocale(
        get().config.language,
        `Layout loaded: ${found.name}`,
        `Layout carregado: ${found.name}`,
      ),
    });
  },

  deleteCustomWorkspacePreset: (presetId) => {
    const next = get().workspacePresets.filter((p) => p.id !== presetId);
    set({ workspacePresets: next });
    writePersistedWorkspacePresets(next);
    syncUiStatePatchToDisk({ workspacePresets: next });
  },

  executeWorkspaceCommand: (cmd, viewport) => {
    const ws = get().workspace;
    const groups = getGroupOrder(ws.root);
    const focused = findGroup(ws.root, ws.focusedGroupId) ?? groups[0];
    if (!focused) return false;

    if (cmd.type === 'split' || cmd.type === 'split-auto') {
      const curMod = ws.tabsById[focused.activeTabId]?.module ?? 'browse';
      const fallbackMod: WorkspaceModuleId =
        curMod === 'curves'
          ? 'controls'
          : curMod === 'controls'
            ? 'curves'
            : curMod === 'effects'
              ? 'controls'
              : 'curves';
      const nextMod = cmd.module ?? fallbackMod;
      const spec = createWorkspaceTabForState(ws, nextMod, {
        ...(cmd.effectsSubView ? { initialEffectsSubView: cmd.effectsSubView } : {}),
      });
      if (cmd.type === 'split-auto') {
        get().setWorkspace(splitAutoBsp(ws, spec, viewport));
      } else {
        get().setWorkspace(splitGroup(ws, focused.id, cmd.direction, spec, cmd.placement));
      }
      return true;
    }

    if (cmd.type === 'rotate-split') {
      get().setWorkspace(rotateParentSplit(ws, focused.id));
      return true;
    }

    if (cmd.type === 'swap-dir') {
      get().setWorkspace(swapAdjacentInDirection(ws, cmd.direction));
      return true;
    }

    if (cmd.type === 'resize-dir') {
      get().setWorkspace(resizeSplitByDirection(ws, focused.id, cmd.direction));
      return true;
    }

    if (cmd.type === 'cycle-tab') {
      get().setWorkspace(cycleGroupTab(ws, focused.id, cmd.delta));
      return true;
    }

    if (cmd.type === 'open-tab') {
      const spec = createWorkspaceTabForState(ws, cmd.module, {
        ...(cmd.effectsSubView ? { initialEffectsSubView: cmd.effectsSubView } : {}),
      });
      get().setWorkspace(addTabToGroup(ws, focused.id, spec));
      return true;
    }

    if (cmd.type === 'unstack') {
      if (focused.tabIds.length < 2) return false;
      get().setWorkspace(
        moveTab(ws, {
          sourceGroupId: focused.id,
          tabId: focused.activeTabId,
          targetGroupId: focused.id,
          zone: 'right',
        }),
      );
      return true;
    }

    if (cmd.type === 'toggle-zoom') {
      get().setWorkspace(toggleMaximizeGroup(ws, focused.id));
      return true;
    }

    if (cmd.type === 'close-tab') {
      if (Object.keys(ws.tabsById).length <= 1) return false;
      get().setWorkspace(closeTab(ws, focused.id, focused.activeTabId));
      return true;
    }

    if (cmd.type === 'swap-adjacent') {
      if (groups.length < 2) return false;
      const idx = groups.findIndex((g) => g.id === focused.id);
      const partner = groups[(idx + 1) % groups.length];
      if (!partner || partner.id === focused.id) return false;
      get().setWorkspace(swapGroups(ws, focused.id, partner.id));
      return true;
    }

    if (cmd.type === 'focus-dir') {
      get().setWorkspace(focusAdjacentGroup(ws, cmd.direction));
      return true;
    }

    if (cmd.type === 'cycle-focus') {
      get().setWorkspace(cycleFocusedGroup(ws, cmd.delta));
      return true;
    }

    if (cmd.type === 'apply-preset') {
      get().applyBuiltinWorkspacePreset(cmd.presetId);
      return true;
    }

    if (cmd.type === 'save-preset') {
      return get().saveCustomWorkspacePreset(cmd.name);
    }

    return false;
  },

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
    const lang = get().config.language;
    const backend = getBackend();
    if (!backend) {
      set({
        errorMessage: pickLocale(
          lang,
          'Local storage unavailable to save folders outside CEP/Node.',
          'Armazenamento local indisponível para salvar pastas fora do CEP/Node.',
        ),
      });
      return false;
    }
    try {
      const fs = getNodeModule('fs');
      if (!fs.existsSync(trimmed) || !fs.statSync(trimmed).isDirectory()) {
        set({
          errorMessage: pickLocale(
            lang,
            `Folder not found: ${trimmed}`,
            `Pasta não encontrada: ${trimmed}`,
          ),
        });
        return false;
      }
      const config = backend.cfg.addLibraryFolder(trimmed);
      set({ config, errorMessage: null });
      await get().refreshLibraries();
      return true;
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  removeFolder: async (id) => {
    const lang = get().config.language;
    const backend = getBackend();
    if (!backend) {
      set({
        errorMessage: pickLocale(
          lang,
          'Local storage unavailable to remove folders outside CEP/Node.',
          'Armazenamento local indisponível para remover pastas fora do CEP/Node.',
        ),
      });
      return;
    }
    try {
      const config = backend.cfg.removeLibraryFolder(id);
      set({ config, selectedFolderPath: null, errorMessage: null });
      await get().refreshLibraries();
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  updateConfig: (patch) => {
    const curConfig = get().config;
    const nextInMemory: AlbertConfig = {
      ...curConfig,
      ...patch,
      ...(patch.updater
        ? {
            updater: {
              ...(curConfig.updater ?? {
                manifestUrl: DEFAULT_UPDATER_MANIFEST_URL,
                allowedHosts: [...DEFAULT_UPDATER_ALLOWED_HOSTS],
                autoCheckOnStartup: true,
              }),
              ...patch.updater,
            },
          }
        : {}),
    };
    try {
      const backend = getBackend();
      let persisted = nextInMemory;
      if (backend) {
        if (typeof backend.cfg.updateConfig === 'function') {
          persisted = backend.cfg.updateConfig(patch);
        } else {
          backend.cfg.saveConfig(nextInMemory);
        }
        if (patch.ffmpegPath !== undefined || patch.ffprobePath !== undefined) {
          previewGen = new PreviewGenerator({
            cacheDir: backend.cfg.getCacheDir(),
            ffmpegPath: persisted.ffmpegPath || undefined,
            ffprobePath: persisted.ffprobePath || undefined,
          });
        }
      } else {
        writePersistedStandaloneConfig(nextInMemory);
      }
      setCepBridgeLanguage(persisted.language);
      const curStatus = get().statusMessage;
      const shouldRefreshIdleStatus =
        patch.language !== undefined &&
        (curStatus === null || curStatus === 'Ready' || curStatus === 'Pronto');
      set({
        config: persisted,
        errorMessage: null,
        ...(shouldRefreshIdleStatus
          ? { statusMessage: pickLocale(persisted.language, 'Ready', 'Pronto') }
          : {}),
      });
      if (patch.experimentalPanels !== undefined) get().setWorkspace(get().workspace);
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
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
      errorMessage: null,
    }));
    try {
      const { posterPath: targetPng, framePaths } = backend.prev.getMogrtCaptureFrameTargets(item, 5);
      const sampleRatios = [0.24, 0.42, 0.58, 0.74, 0.88];
      const cap = await hostApi.captureMogrtPreview({
        mogrtPath: item.path,
        outputPath: targetPng,
        durationSeconds: item.durationSeconds ?? 4,
        sampleRatio: 0.45,
        outputPaths: framePaths,
        sampleRatios,
      });

      const candidates = cap.outputPaths && cap.outputPaths.length > 0 ? cap.outputPaths : [targetPng];
      const preview = await backend.prev.finalizeCapturedMogrtFrames(item, candidates);
      if (preview) {
        set((s) => ({
          previews: { ...s.previews, [item.id]: preview },
          statusMessage: pickLocale(
            s.config.language,
            `Preview generated: ${item.capsuleName || item.name}`,
            `Preview gerado: ${item.capsuleName || item.name}`,
          ),
        }));
      } else {
        set({
          errorMessage: pickLocale(
            get().config.language,
            `Could not generate a visible preview for "${item.capsuleName || item.name}". Confirm there is an open sequence with a visible video track.`,
            `Não foi possível gerar preview visível para "${item.capsuleName || item.name}". Confirme que há uma sequência aberta com track de vídeo visível.`,
          ),
        });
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
          withAudio: item.kind !== 'video' || config.includeAudioOnInsert,
        });
      }
      await get().refreshSelection();
      if (item.kind === 'mogrt' && !get().previews[item.id]?.posterPath) {
        captureMogrtPosterInBackground(item, insertedClipId, (poster) =>
          set((s) => ({ previews: { ...s.previews, [item.id]: poster } })),
        );
      }
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  openInSourceMonitor: async (item) => {
    set({ errorMessage: null });
    try {
      await hostApi.openInSourceMonitor({ filePath: item.path });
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

  finishBricksDrop: async (item, opts) => {
    const { config } = get();
    try {
      if (opts?.droppedInsideAlbert) return; // dropped back onto Albert, not on the timeline: nothing to place
      const dropRes = await hostApi.dropBricks({
        mogrtPath: item.path,
        withAudio: config.includeAudioOnInsert,
      });
      await get().refreshSelection();
      if (item.kind === 'mogrt' && !get().previews[item.id]?.posterPath) {
        captureMogrtPosterInBackground(item, dropRes?.clipNodeId ?? null, (poster) =>
          set((s) => ({ previews: { ...s.previews, [item.id]: poster } })),
        );
      }
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    } finally {
      if (opts?.tempBricksPath) removeBricksTempFileSafe(opts.tempBricksPath);
    }
  },

  refreshSelection: async () => {
    if (!isRunningInCep()) return;
    const refreshToken = ++activeSelectionRefreshToken;
    try {
      const raw = await hostApi.getSelectionState();
      let defs = get().definitions;

      // Lazy on-demand MOGRT enrichment (and refresh stale v1 / empty-option dropdown definitions)
      const backend = getBackend();
      if (backend && raw.editableClips.length > 0) {
        const fsMod = isNodeAvailable() ? getNodeModule('fs') : null;
        const newlyParsed: MogrtDefinition[] = [];
        for (const clip of raw.editableClips) {
          const existing = resolveDefinitionForClip(clip, defs);
          if (existing && !isDefinitionStale(existing)) continue;

          let parsedDef: MogrtDefinition | null = null;
          if (existing?.sourcePath && fsMod && fsMod.existsSync(existing.sourcePath)) {
            try {
              parsedDef = existing.sourcePath.toLowerCase().endsWith('.aegraphic')
                ? await parseAegraphicFile(existing.sourcePath)
                : await parseMogrtFile(existing.sourcePath);
            } catch {
              parsedDef = null;
            }
          }

          if (!parsedDef) {
            const mediaUuid = extractMediaUuid(clip.mediaPath);
            const base = clip.projectItemName
              .replace(/\s+\d+x\d+$/, '')
              .replace(/\.aegraphic$/i, '')
              .replace(/\.mogrt$/i, '')
              .trim()
              .toLowerCase();
            const normBase = normalizeMogrtMatchName(clip.projectItemName);
            const clipNameLow = clip.clipName.trim().toLowerCase();
            const normClip = normalizeMogrtMatchName(clip.clipName);
            const candidate = get().items.find((i) => {
              if (i.kind !== 'mogrt') return false;
              if (mediaUuid && i.capsuleId?.trim().toLowerCase() === mediaUuid) return true;
              const itemName = i.name.trim().toLowerCase();
              const capName = i.capsuleName?.trim().toLowerCase() ?? '';
              return (
                itemName === base ||
                itemName === clipNameLow ||
                (normBase && (itemName === normBase || capName === normBase)) ||
                (normClip && (itemName === normClip || capName === normClip))
              );
            });
            if (candidate) {
              try {
                parsedDef = await parseMogrtFile(candidate.path);
              } catch {
                // fallback to .aegraphic below
              }
            }
          }

          if (!parsedDef && clip.mediaPath && /\.aegraphic$/i.test(clip.mediaPath) && fsMod && fsMod.existsSync(clip.mediaPath)) {
            try {
              parsedDef = await parseAegraphicFile(clip.mediaPath);
            } catch {
              // fallback to raw MGT params
            }
          }

          if (parsedDef) {
            newlyParsed.push(parsedDef);
          }
        }
        if (newlyParsed.length > 0) {
          defs = backend.cfg.cacheDefinitions(newlyParsed);
          set({ definitions: defs });
        }
      }

      const propertyTree = buildEnrichedPropertyTree(
        raw,
        (clip) => resolveDefinitionForClip(clip, defs),
        get().config.language,
      );
      const firstClip = raw.editableClips[0];
      const matchedDef = firstClip ? resolveDefinitionForClip(firstClip, defs) : null;
      const activeTemplateKey = matchedDef?.key ?? firstClip?.clipName ?? null;
      if (refreshToken !== activeSelectionRefreshToken) return;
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
      id: `preset-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: name.trim(),
      templateKey: activeTemplateKey,
      createdAt: new Date().toISOString(),
      valuesByParamName,
    };
    try {
      const backend = getBackend();
      const presets = backend ? backend.cfg.savePreset(record) : [...get().presets, record];
      set({
        presets,
        statusMessage: pickLocale(
          get().config.language,
          `Preset "${record.name}" saved.`,
          `Preset "${record.name}" salvo.`,
        ),
        errorMessage: null,
      });
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  applyPreset: async (preset) => {
    try {
      const dropdownParamNames: string[] = [];
      const collectDropdowns = (nodes: EnrichedPropertyNode[]) => {
        for (const n of nodes) {
          if (n.kind === 'property' && n.controlType === MogrtControlType.Dropdown) {
            dropdownParamNames.push(n.rawDisplayName ?? n.name);
          }
          if (n.children.length > 0) collectDropdowns(n.children);
        }
      };
      collectDropdowns(get().propertyTree);
      await hostApi.applyPreset({
        valuesByParamName: preset.valuesByParamName,
        ...(dropdownParamNames.length > 0 ? { dropdownParamNames } : {}),
      });
      await get().refreshSelection();
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  deletePreset: (id) => {
    try {
      const backend = getBackend();
      const presets = backend
        ? backend.cfg.deletePreset(id)
        : get().presets.filter((p) => p.id !== id);
      set({ presets, errorMessage: null });
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  savePalette: (name, colors) => {
    if (!name.trim() || colors.length === 0) return;
    const record: PaletteRecord = {
      id: `pal-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: name.trim(),
      colors,
    };
    try {
      const backend = getBackend();
      const palettes = backend ? backend.cfg.savePalette(record) : [...get().palettes, record];
      set({
        palettes,
        statusMessage: pickLocale(
          get().config.language,
          `Palette "${record.name}" saved.`,
          `Paleta "${record.name}" salva.`,
        ),
        errorMessage: null,
      });
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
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
    try {
      const backend = getBackend();
      const palettes = backend
        ? backend.cfg.deletePalette(id)
        : get().palettes.filter((p) => p.id !== id);
      set({ palettes, errorMessage: null });
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  undo: async (opts) => {
    if (get().previewingCurveSegment || previewInFlightPromise !== null || previewTimer !== null) {
      await stopPreviewLoop(set, get, { restorePlayhead: true });
    }
    try {
      const state = get();
      const activeClipId =
        state.clipEffectsState?.clipNodeId ?? state.animatedPropsState?.clipNodeId ?? null;
      const canUseCurvesScope =
        opts?.scope === 'curves' ||
        state.activeTab === 'curves' ||
        (state.activeTab !== 'edit' && state.activeTab !== 'controls');
      const clipStack = activeClipId ? (state.curvesUndoByClip[activeClipId] ?? []) : [];

      if (canUseCurvesScope && activeClipId && clipStack.length > 0) {
        const entry = clipStack[clipStack.length - 1];
        let redoEntry = entry;
        if (state.clipEffectsState?.clipNodeId === activeClipId) {
          const liveAfter = captureCurvesHistoryState({
            clipEffectsState: state.clipEffectsState,
            curveMetaByClip: state.curveMetaByClip,
            curveBackups: state.curveBackups,
            curveStatusReadout: state.curveStatusReadout,
            clipNodeId: activeClipId,
            componentIndex: entry.componentIndex,
          });
          if (!areCurvesHistoryStatesEqual(entry.before, liveAfter)) {
            redoEntry = { ...entry, after: liveAfter };
          }
        }
        set((s) => ({
          curvesUndoByClip: {
            ...s.curvesUndoByClip,
            [activeClipId]: (s.curvesUndoByClip[activeClipId] ?? []).slice(0, -1),
          },
          curvesRedoByClip: pushCurvesUndoEntry(s.curvesRedoByClip, redoEntry),
        }));
        await applyCurvesHistorySnapshotToHostAndStore(set, get, entry.before);
        return;
      }

      await hostApi.undo();
      await get().refreshSelection();
      await get().refreshAnimatedProperties();
      await get().refreshClipEffects();
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  redo: async (opts) => {
    if (get().previewingCurveSegment || previewInFlightPromise !== null || previewTimer !== null) {
      await stopPreviewLoop(set, get, { restorePlayhead: true });
    }
    try {
      const state = get();
      const activeClipId =
        state.clipEffectsState?.clipNodeId ?? state.animatedPropsState?.clipNodeId ?? null;
      const canUseCurvesScope =
        opts?.scope === 'curves' ||
        state.activeTab === 'curves' ||
        (state.activeTab !== 'edit' && state.activeTab !== 'controls');
      const clipStack = activeClipId ? (state.curvesRedoByClip[activeClipId] ?? []) : [];

      if (canUseCurvesScope && activeClipId && clipStack.length > 0) {
        const entry = clipStack[clipStack.length - 1];
        set((s) => ({
          curvesRedoByClip: {
            ...s.curvesRedoByClip,
            [activeClipId]: (s.curvesRedoByClip[activeClipId] ?? []).slice(0, -1),
          },
          curvesUndoByClip: pushCurvesUndoEntry(s.curvesUndoByClip, entry),
        }));
        await applyCurvesHistorySnapshotToHostAndStore(set, get, entry.after);
        return;
      }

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
    const refreshToken = ++activeAnimatedPropsRefreshToken;
    try {
      const animatedPropsState = await hostApi.getAnimatedProperties();
      if (animatedPropsState.clipNodeId && animatedPropsState.properties.length > 0) {
        const uxpClips = await inspectActiveSelectionKeyframesViaUxp();
        if (uxpClips.length > 0) {
          enrichAnimatedPropertiesWithUxpKeyframes(animatedPropsState, uxpClips);
        }
      }
      if (refreshToken !== activeAnimatedPropsRefreshToken) return;
      if (
        get().previewingCurveSegment &&
        previewOriginClipNodeId &&
        animatedPropsState.clipNodeId !== previewOriginClipNodeId
      ) {
        void stopPreviewLoop(set, get, { restorePlayhead: false });
      }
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
          keyInterps: sortedKeys.map((k) => ({ ticks: k.ticks, interp: k.interp })),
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
        for (const k of clearedKeys) {
          if (get().curveMetaByClip[k]) {
            persistCurveMetaUpdate(set, k, null);
          }
        }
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

  selectTransformForClip: (clipNodeId, componentIndex) => {
    if (!clipNodeId || !Number.isInteger(componentIndex) || componentIndex < 0) return;
    set((s) => ({
      selectedTransformByClip: {
        ...s.selectedTransformByClip,
        [clipNodeId]: componentIndex,
      },
    }));
  },

  ensureManagedTransformForClip: async (clipNodeId) => {
    const currentEffects = get().clipEffectsState;
    const targetClipId = clipNodeId ?? currentEffects?.clipNodeId ?? undefined;
    const lockKey = targetClipId ?? '__active_clip__';

    const existingPromise = inFlightEnsureTransformByClip.get(lockKey);
    if (existingPromise) {
      return existingPromise;
    }

    if (
      currentEffects &&
      (!targetClipId || currentEffects.clipNodeId === targetClipId)
    ) {
      const resolved = resolveTargetTransformComponent(
        currentEffects,
        get().selectedTransformByClip,
      );
      if (resolved.component) {
        const finalClipId = currentEffects.clipNodeId;
        if (
          finalClipId &&
          get().selectedTransformByClip[finalClipId] !== resolved.component.componentIndex
        ) {
          set((s) => ({
            selectedTransformByClip: {
              ...s.selectedTransformByClip,
              [finalClipId]: resolved.component!.componentIndex,
            },
          }));
        }
        return resolved.component.componentIndex;
      }
    }

    const task = (async (): Promise<number | null> => {
      try {
        const latestEffects = get().clipEffectsState;
        if (
          latestEffects &&
          (!targetClipId || latestEffects.clipNodeId === targetClipId)
        ) {
          const alreadyResolved = resolveTargetTransformComponent(
            latestEffects,
            get().selectedTransformByClip,
          );
          if (alreadyResolved.component) {
            return alreadyResolved.component.componentIndex;
          }
        }

        const preferredComponentIndex = targetClipId
          ? get().selectedTransformByClip[targetClipId]
          : undefined;
        const res = await hostApi.ensureTransformEffect({
          ...(targetClipId ? { clipNodeId: targetClipId } : {}),
          forceNew: false,
          ...(preferredComponentIndex !== undefined ? { preferredComponentIndex } : {}),
        });
        if (!res || !res.ok || res.componentIndex < 0) return null;

        const finalClipId = res.clipNodeId ?? targetClipId ?? null;
        if (finalClipId) {
          set((s) => ({
            selectedTransformByClip: {
              ...s.selectedTransformByClip,
              [finalClipId]: res.componentIndex,
            },
          }));
        }

        await syncClipEffectsAfterTransformMutation(set, get, finalClipId, res.componentIndex);
        return res.componentIndex;
      } catch (err) {
        set({ errorMessage: err instanceof Error ? err.message : String(err) });
        return null;
      } finally {
        inFlightEnsureTransformByClip.delete(lockKey);
      }
    })();

    inFlightEnsureTransformByClip.set(lockKey, task);
    return task;
  },

  createAdditionalTransformForClip: async (clipNodeId) => {
    const targetClipId = clipNodeId ?? get().clipEffectsState?.clipNodeId ?? undefined;
    try {
      const res = await hostApi.ensureTransformEffect({
        clipNodeId: targetClipId,
        forceNew: true,
      });
      if (!res || !res.ok || res.componentIndex < 0) return null;

      const resolvedClipId = res.clipNodeId ?? targetClipId ?? null;
      if (resolvedClipId) {
        set((s) => ({
          selectedTransformByClip: {
            ...s.selectedTransformByClip,
            [resolvedClipId]: res.componentIndex,
          },
        }));
      }

      await syncClipEffectsAfterTransformMutation(set, get, resolvedClipId, res.componentIndex);
      await get().refreshAnimatedProperties();
      return res.componentIndex;
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  setCurvesTransformParam: async (opts) => {
    const spec = getTransformControlSpec(opts.controlId);
    const targetClipId = opts.clipNodeId ?? get().clipEffectsState?.clipNodeId ?? undefined;
    await runWithCurvesHistory(
      set,
      get,
      {
        clipNodeIdHint: targetClipId,
        label: `Edit ${spec.label}`,
      },
      async (notifyComponent) => {
        const componentIndex = await get().ensureManagedTransformForClip(targetClipId);
        if (componentIndex === null) return;

        const currentEffects = get().clipEffectsState;
        const resolvedClipId = targetClipId ?? currentEffects?.clipNodeId ?? undefined;
        if (resolvedClipId) {
          notifyComponent(resolvedClipId, componentIndex);
        }
        const resolvedComp = currentEffects?.components.find(
          (c) => c.componentIndex === componentIndex,
        );

    if (opts.controlId === 'scale') {
      const uniformParamIndex = spec.uniformScaleParamIndex ?? 2;
      const scaleWidthParamIndex = spec.scaleWidthParamIndex ?? 4;
      const uniformKey = `${resolvedClipId ?? 'sel'}:${componentIndex}:${uniformParamIndex}`;
      const pendingFix = inFlightUniformScaleFixByComp.get(uniformKey);
      if (pendingFix) {
        await pendingFix;
      }
      const latestComp = get().clipEffectsState?.components.find(
        (c) => c.componentIndex === componentIndex,
      );
      const uniformParam = (latestComp ?? resolvedComp)?.properties.find(
        (p) => p.paramIndex === uniformParamIndex,
      );
      const scaleWidthParam = (latestComp ?? resolvedComp)?.properties.find(
        (p) => p.paramIndex === scaleWidthParamIndex,
      );
      const isUniformFalse = uniformParam !== undefined && !Boolean(uniformParam.value);
      const scaleWidthDirtyOrAnim = Boolean(
        opts.setTimeVarying === false &&
          scaleWidthParam &&
          (scaleWidthParam.isTimeVarying ||
            (scaleWidthParam.keyframes?.length ?? 0) > 0 ||
            (isUniformFalse && !valuesMatch(scaleWidthParam.value, 100))),
      );
      const needsUniformRestore = Boolean(
        (isUniformFalse && (opts.setTimeVarying !== false || opts.value !== undefined)) ||
          (opts.setTimeVarying === false && uniformParam?.isTimeVarying),
      );

      if (scaleWidthDirtyOrAnim || needsUniformRestore) {
        const fixTask = (async () => {
          try {
            if (scaleWidthDirtyOrAnim) {
              await get().setClipEffectParam({
                ...(resolvedClipId ? { clipNodeId: resolvedClipId } : {}),
                componentIndex,
                paramIndex: scaleWidthParamIndex,
                kind: 'number',
                ...(scaleWidthParam?.isTimeVarying || (scaleWidthParam?.keyframes?.length ?? 0) > 0
                  ? { setTimeVarying: false }
                  : {}),
                value: 100,
              });
            }
            if (needsUniformRestore) {
              await get().setClipEffectParam({
                ...(resolvedClipId ? { clipNodeId: resolvedClipId } : {}),
                componentIndex,
                paramIndex: uniformParamIndex,
                kind: 'boolean',
                ...(uniformParam?.isTimeVarying ? { setTimeVarying: false } : {}),
                value: true,
              });
            }
          } finally {
            inFlightUniformScaleFixByComp.delete(uniformKey);
          }
        })();
        inFlightUniformScaleFixByComp.set(uniformKey, fixTask);
        await fixTask;
      }
    }

    if (opts.setTimeVarying === false && resolvedClipId) {
      const metaKey = makeCurveMetaKey(resolvedClipId, componentIndex, spec.paramIndex);
      if (get().curveMetaByClip[metaKey]) {
        persistCurveMetaUpdate(set, metaKey, null);
      }
    }

        await get().setClipEffectParam({
          ...(resolvedClipId ? { clipNodeId: resolvedClipId } : {}),
          componentIndex,
          paramIndex: spec.paramIndex,
          kind: spec.kind,
          ...(opts.value !== undefined ? { value: opts.value } : {}),
          ...(opts.setTimeVarying !== undefined ? { setTimeVarying: opts.setTimeVarying } : {}),
          ...(opts.toggleKeyframeAtPlayhead !== undefined
            ? { toggleKeyframeAtPlayhead: opts.toggleKeyframeAtPlayhead }
            : {}),
        });
      },
    );
  },

  resetCurvesTransformEffect: async (opts) => {
    if (get().previewingCurveSegment || previewInFlightPromise !== null || previewTimer !== null) {
      await stopPreviewLoop(set, get, { restorePlayhead: true });
    }

    const clipFx = get().clipEffectsState;
    const targetClipId = opts?.clipNodeId ?? clipFx?.clipNodeId ?? null;
    if (!clipFx || !targetClipId || clipFx.clipNodeId !== targetClipId) return;

    const comp =
      typeof opts?.componentIndex === 'number' && Number.isFinite(opts.componentIndex)
        ? clipFx.components.find(
            (c) => c.componentIndex === opts.componentIndex && isTransformComponent(c),
          ) ?? null
        : resolveTargetTransformComponent(clipFx, get().selectedTransformByClip).component;
    if (!comp) return;

    await runWithCurvesHistory(
      set,
      get,
      {
        clipNodeIdHint: targetClipId,
        componentIndexHint: comp.componentIndex,
        label: 'Reset Transform',
      },
      async (notifyComponent) => {
        notifyComponent(targetClipId, comp.componentIndex);

    const uniformParam = comp.properties.find((p) => p.paramIndex === 2);
    const isUniformScaleNow = uniformParam === undefined ? true : Boolean(uniformParam.value);

    const specsToCheck: Array<{
      paramIndex: number;
      kind: 'boolean' | 'point2d' | 'number';
      defaultValue: boolean | [number, number] | number;
      skipIfLockedUniformScale?: boolean;
    }> = [
      // Reset Scale Width before locking Uniform Scale = true so Premiere never receives a write to a locked param
      { paramIndex: 4, kind: 'number', defaultValue: 100, skipIfLockedUniformScale: true },
      { paramIndex: 2, kind: 'boolean', defaultValue: true },
      { paramIndex: 0, kind: 'point2d', defaultValue: [0.5, 0.5] },
      ...TRANSFORM_MOTION_CONTROLS.map((c) => ({
        paramIndex: c.paramIndex,
        kind: c.kind,
        defaultValue: Array.isArray(c.defaultValue)
          ? ([c.defaultValue[0], c.defaultValue[1]] as [number, number])
          : c.defaultValue,
      })),
    ];

    const resetList = specsToCheck
      .map((spec) => {
        const param = comp.properties.find((p) => p.paramIndex === spec.paramIndex);
        if (!param) return null;
        const hadKeyframes = Boolean(param.isTimeVarying) || (param.keyframes?.length ?? 0) > 0;
        if (spec.skipIfLockedUniformScale && isUniformScaleNow && !hadKeyframes) {
          return null;
        }
        const differs = !valuesMatch(param.value, spec.defaultValue);
        if (!hadKeyframes && !differs) return null;
        return { ...spec, hadKeyframes };
      })
      .filter(
        (
          item,
        ): item is {
          paramIndex: number;
          kind: 'boolean' | 'point2d' | 'number';
          defaultValue: boolean | [number, number] | number;
          hadKeyframes: boolean;
        } => item !== null,
      );

    const metaPrefix = `${targetClipId}:${comp.componentIndex}:`;
    const clearAllComponentMeta = () => {
      for (const key of Object.keys(get().curveMetaByClip)) {
        if (key.startsWith(metaPrefix)) {
          persistCurveMetaUpdate(set, key, null);
        }
      }
    };

    if (resetList.length === 0) {
      clearAllComponentMeta();
      return;
    }

    if (!isRunningInCep()) {
      const resetByParam = new Map(resetList.map((r) => [r.paramIndex, r]));
      set((s) => {
        const cur = s.clipEffectsState;
        if (!cur || cur.clipNodeId !== targetClipId) return s;
        return {
          clipEffectsState: {
            ...cur,
            components: cur.components.map((c) => {
              if (c.componentIndex !== comp.componentIndex) return c;
              return {
                ...c,
                properties: c.properties.map((p) => {
                  const resetSpec = resetByParam.get(p.paramIndex);
                  if (!resetSpec) return p;
                  return {
                    ...p,
                    value: Array.isArray(resetSpec.defaultValue)
                      ? [...resetSpec.defaultValue]
                      : resetSpec.defaultValue,
                    isTimeVarying: false,
                    keyCount: 0,
                    keyframes: [],
                  };
                }),
              };
            }),
          },
          curveStatusReadout: 'reset / Transform',
        };
      });
      clearAllComponentMeta();
      return;
    }

    const succeededParamIndices = new Set<number>();
    let failed = false;
    try {
      for (const item of resetList) {
        if (item.hadKeyframes) {
          await hostApi.setClipEffectParam({
            clipNodeId: targetClipId,
            componentIndex: comp.componentIndex,
            paramIndex: item.paramIndex,
            kind: item.kind,
            setTimeVarying: false,
          });
          succeededParamIndices.add(item.paramIndex);
        }
        await hostApi.setClipEffectParam({
          clipNodeId: targetClipId,
          componentIndex: comp.componentIndex,
          paramIndex: item.paramIndex,
          kind: item.kind,
          value: item.defaultValue,
        });
        succeededParamIndices.add(item.paramIndex);
      }
      clearAllComponentMeta();
      set({ curveStatusReadout: 'reset / Transform' });
    } catch (err) {
      failed = true;
      for (const pIdx of succeededParamIndices) {
        const key = makeCurveMetaKey(targetClipId, comp.componentIndex, pIdx);
        if (get().curveMetaByClip[key]) {
          persistCurveMetaUpdate(set, key, null);
        }
      }
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    } finally {
      if (succeededParamIndices.size > 0 || failed) {
        try {
          await get().refreshClipEffects();
          await get().refreshAnimatedProperties();
        } catch {
          // keep primary reset error intact if refresh fails
        }
      }
    }
      },
    );
  },

  moveCurvesTransformKeyframe: async (opts) => {
    const targetClipId =
      opts.clipNodeId ??
      get().clipEffectsState?.clipNodeId ??
      get().animatedPropsState?.clipNodeId ??
      null;
    await runWithCurvesHistory(
      set,
      get,
      {
        clipNodeIdHint: targetClipId ?? undefined,
        componentIndexHint: opts.componentIndex,
        label: 'Move Keyframe',
      },
      async (notifyComponent) => {
        if (targetClipId) {
          notifyComponent(targetClipId, opts.componentIndex);
        }
    const metaKey = targetClipId
      ? makeCurveMetaKey(targetClipId, opts.componentIndex, opts.paramIndex)
      : null;
    const existingMeta = metaKey ? get().curveMetaByClip[metaKey] : undefined;
    const hasTouchingMeta = Boolean(
      existingMeta &&
        Object.values(existingMeta.segments).some(
          (seg) => ticksMatch(seg.startTicks, opts.oldTicks) || ticksMatch(seg.endTicks, opts.oldTicks),
        ),
    );

    if (targetClipId) {
      const { rawKeys, ticksPerFrame } = findParamKeyframesForClip(
        get(),
        targetClipId,
        opts.componentIndex,
        opts.paramIndex,
      );
      const reconciled = reconcileWithExternalDenseCollapse(rawKeys, existingMeta, ticksPerFrame);
      const metaSpecs = existingMeta ? Object.values(existingMeta.segments) : [];
      const segmentsToReset = reconciled.segments.filter((seg) => {
        if (!ticksMatch(seg.startTicks, opts.oldTicks) && !ticksMatch(seg.endTicks, opts.oldTicks)) {
          return false;
        }
        if (seg.isExternalDense) return true;
        if (seg.appliedCurve === undefined || !hasTouchingMeta) return false;
        const matchingSpec = metaSpecs.find(
          (spec) =>
            ticksMatch(spec.startTicks, seg.startTicks) &&
            ticksMatch(spec.endTicks, seg.endTicks),
        );
        if (!matchingSpec) return false;
        return matchingSpec.bakedSampleCount === undefined || matchingSpec.bakedSampleCount > 0;
      });

      if (isRunningInCep() && segmentsToReset.length > 0) {
        try {
          for (const seg of segmentsToReset) {
            const startDom = reconciled.anchors.find((k) =>
              ticksMatch(resolveKeyframeTicksString(k), seg.startTicks),
            );
            const endDom = reconciled.anchors.find((k) =>
              ticksMatch(resolveKeyframeTicksString(k), seg.endTicks),
            );
            const originalKeys: AnimatedKeyframeSnapshot[] = [
              {
                ticks: seg.startTicks,
                value: startDom ? startDom.value : seg.startValue,
                interp: startDom?.interp ?? 0,
              },
              {
                ticks: seg.endTicks,
                value: endDom ? endDom.value : seg.endValue,
                interp: endDom?.interp ?? 0,
              },
            ];
            await hostApi.resetCurveSegment({
              clipNodeId: targetClipId,
              componentIndex: opts.componentIndex,
              paramIndex: opts.paramIndex,
              rangeStartTicks: seg.startTicks,
              rangeEndTicks: seg.endTicks,
              originalKeys,
            });
          }
        } catch (err) {
          set({ errorMessage: err instanceof Error ? err.message : String(err) });
          await get().refreshClipEffects({ fromPoll: true });
          return;
        }
      }

      if (metaKey && existingMeta && hasTouchingMeta) {
        pruneSegmentsFromCurveMeta(
          set,
          metaKey,
          existingMeta,
          (seg) => ticksMatch(seg.startTicks, opts.oldTicks) || ticksMatch(seg.endTicks, opts.oldTicks),
        );
      }
    }

        await get().moveClipEffectKeyframe(opts);
      },
    );
  },

  removeCurvesTransformKeyframe: async (opts) => {
    await runWithCurvesHistory(
      set,
      get,
      {
        clipNodeIdHint: opts.clipNodeId,
        componentIndexHint: opts.componentIndex,
        label: 'Delete Keyframe',
      },
      async (notifyComponent) => {
        const targetClipId =
          opts.clipNodeId ??
          get().clipEffectsState?.clipNodeId ??
          get().animatedPropsState?.clipNodeId ??
          null;
        if (targetClipId) notifyComponent(targetClipId, opts.componentIndex);
        await deleteKeyframesBatch(set, get, [opts], { pruneCurveMeta: true });
      },
    );
  },

  removeCurvesTransformKeyframes: async (targets) => {
    if (targets.length === 0) return;
    await runWithCurvesHistory(
      set,
      get,
      {
        clipNodeIdHint: targets[0]?.clipNodeId,
        componentIndexHint: targets[0]?.componentIndex,
        label: 'Delete Keyframes',
      },
      async (notifyComponent) => {
        const targetClipId =
          targets[0]?.clipNodeId ??
          get().clipEffectsState?.clipNodeId ??
          get().animatedPropsState?.clipNodeId ??
          null;
        if (targetClipId && typeof targets[0]?.componentIndex === 'number') {
          notifyComponent(targetClipId, targets[0].componentIndex);
        }
        await deleteKeyframesBatch(set, get, targets, { pruneCurveMeta: true, statusReadout: true });
      },
    );
  },

  applyCurveToTransformSegment: async (opts) => {
    const spec = opts.controlId ? getTransformControlSpec(opts.controlId) : null;
    const targetControlId: TransformControlId = opts.controlId ?? 'position';
    await get().applyCurveToTransformTargets({
      clipNodeId: opts.clipNodeId,
      componentIndex: opts.componentIndex,
      targets: [
        {
          controlId: targetControlId,
          paramIndex: opts.paramIndex ?? spec?.paramIndex,
          kind: opts.kind,
          segmentIndex: opts.segmentIndex,
        },
      ],
      curve: opts.curve,
      samples: opts.samples,
    });
  },

  applyCurveToTransformTargets: async (opts) => {
    if (!isValidCurveTuple(opts.curve) || opts.targets.length === 0) return;

    const targetClipId =
      opts.clipNodeId ??
      get().clipEffectsState?.clipNodeId ??
      get().animatedPropsState?.clipNodeId ??
      undefined;

    await runWithCurvesHistory(
      set,
      get,
      {
        clipNodeIdHint: targetClipId,
        componentIndexHint: opts.componentIndex ?? null,
        label: 'Apply Curve',
      },
      async (notifyComponent) => {
        let componentIndex: number | null =
          typeof opts.componentIndex === 'number' && Number.isFinite(opts.componentIndex)
            ? opts.componentIndex
            : null;
        if (componentIndex === null) {
          componentIndex = await get().ensureManagedTransformForClip(targetClipId);
        }
        if (componentIndex === null) return;

        const state = get();
        const resolvedClipId =
          targetClipId ??
          state.clipEffectsState?.clipNodeId ??
          state.animatedPropsState?.clipNodeId ??
          null;
        if (!resolvedClipId) return;
        notifyComponent(resolvedClipId, componentIndex);

    let appliedCount = 0;
    let lastTotalKeys = 0;

    try {
      for (const tgt of opts.targets) {
        const spec = getTransformControlSpec(tgt.controlId);
        const paramIndex =
          typeof tgt.paramIndex === 'number' && Number.isFinite(tgt.paramIndex)
            ? tgt.paramIndex
            : spec.paramIndex;
        const result = await bakeSingleTransformControl(set, get, {
          clipNodeId: resolvedClipId,
          componentIndex,
          paramIndex,
          segmentIndex: tgt.segmentIndex,
          curve: opts.curve,
          samples: opts.samples,
        });
        if (result.applied) {
          appliedCount++;
          lastTotalKeys = result.totalKeys;
        }
      }
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    } finally {
      if (appliedCount > 0) {
        set({
          curveStatusReadout:
            appliedCount > 1
              ? `baked / ${appliedCount} props`
              : `baked / ${lastTotalKeys} keys`,
        });
        try {
          await get().refreshClipEffects();
          await get().refreshAnimatedProperties();
        } catch {
          // keep primary batch error intact if post-partial-success refresh also throws
        }
      }
    }
      },
    );
  },

  clearCurvesSegmentBaking: async (opts) => {
    const targetClipId =
      opts.clipNodeId ??
      get().clipEffectsState?.clipNodeId ??
      get().animatedPropsState?.clipNodeId ??
      null;
    if (!targetClipId) return;

    await runWithCurvesHistory(
      set,
      get,
      {
        clipNodeIdHint: targetClipId,
        componentIndexHint: opts.componentIndex,
        label: 'Clear Curve',
      },
      async (notifyComponent) => {
        notifyComponent(targetClipId, opts.componentIndex);
        try {
          const res = await clearSingleTransformControl(set, get, {
            clipNodeId: targetClipId,
            componentIndex: opts.componentIndex,
            paramIndex: opts.paramIndex,
            segmentIndex: opts.segmentIndex,
            allowDenseFallback: false,
          });
          if (res.cleared) {
            set({ curveStatusReadout: `reset / ${res.totalKeys} keys` });
            await get().refreshClipEffects();
            await get().refreshAnimatedProperties();
          }
        } catch (err) {
          set({ errorMessage: err instanceof Error ? err.message : String(err) });
        }
      },
    );
  },

  clearAppliedCurvesToEndpoints: async (opts) => {
    if (opts.targets.length === 0) return;
    const state = get();
    const targetClipId =
      opts.clipNodeId ??
      state.clipEffectsState?.clipNodeId ??
      state.animatedPropsState?.clipNodeId ??
      null;
    if (!targetClipId) return;

    let componentIndex: number | null =
      typeof opts.componentIndex === 'number' && Number.isFinite(opts.componentIndex)
        ? opts.componentIndex
        : null;
    if (componentIndex === null && state.clipEffectsState?.clipNodeId === targetClipId) {
      componentIndex =
        resolveTargetTransformComponent(state.clipEffectsState, state.selectedTransformByClip)
          .component?.componentIndex ?? null;
    }
    if (componentIndex === null) return;

    await runWithCurvesHistory(
      set,
      get,
      {
        clipNodeIdHint: targetClipId,
        componentIndexHint: componentIndex,
        label: 'Clear Applied Curves',
      },
      async (notifyComponent) => {
        notifyComponent(targetClipId, componentIndex!);
        let clearedCount = 0;
        let lastTotalKeys = 0;
        try {
          for (const tgt of opts.targets) {
            const spec = getTransformControlSpec(tgt.controlId);
            const paramIndex =
              typeof tgt.paramIndex === 'number' && Number.isFinite(tgt.paramIndex)
                ? tgt.paramIndex
                : spec.paramIndex;
            const res = await clearSingleTransformControl(set, get, {
              clipNodeId: targetClipId,
              componentIndex: componentIndex!,
              paramIndex,
              segmentIndex: tgt.segmentIndex,
              allowDenseFallback: true,
            });
            if (res.cleared) {
              clearedCount++;
              lastTotalKeys = res.totalKeys;
            }
          }
        } catch (err) {
          set({ errorMessage: err instanceof Error ? err.message : String(err) });
        } finally {
          if (clearedCount > 0) {
            set({
              curveStatusReadout:
                clearedCount > 1
                  ? `reset / ${clearedCount} props`
                  : `reset / ${lastTotalKeys} keys`,
            });
            try {
              await get().refreshClipEffects();
              await get().refreshAnimatedProperties();
            } catch {
              // keep primary batch error intact if post-partial-success refresh also throws
            }
          }
        }
      },
    );
  },

  saveCustomCurvePreset: (name, curve) => {
    const cleanName = name.trim();
    if (!cleanName || !isValidCurveTuple(curve)) return false;
    const record: SavedCurvePreset = {
      id: `curve-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: cleanName,
      curve: [curve[0], curve[1], curve[2], curve[3]],
      createdAt: new Date().toISOString(),
    };
    try {
      const backend = getBackend();
      const curvePresets = backend
        ? backend.cfg.saveCurvePreset(record)
        : [...get().curvePresets, record];
      set({ curvePresets, errorMessage: null });
      return true;
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },

  deleteCustomCurvePreset: (presetId) => {
    if (!presetId) return;
    try {
      const backend = getBackend();
      const curvePresets = backend
        ? backend.cfg.deleteCurvePreset(presetId)
        : get().curvePresets.filter((p) => p.id !== presetId);
      set({ curvePresets, errorMessage: null });
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  previewSegmentOnPremiere: async (opts) => {
    if (get().previewingCurveSegment) {
      await stopPreviewLoop(set, get, { restorePlayhead: true });
      return;
    }

    if (
      !Number.isFinite(opts.startRatio) ||
      !Number.isFinite(opts.endRatio) ||
      opts.endRatio <= opts.startRatio
    ) {
      if (get().previewingCurveSegment || previewTimer !== null || previewInFlightPromise !== null) {
        await stopPreviewLoop(set, get, { restorePlayhead: true });
      }
      return;
    }

    const lo = Math.max(0, Math.min(1, opts.startRatio));
    const hi = Math.max(0, Math.min(1, opts.endRatio));
    if (hi - lo <= 1e-6) {
      if (get().previewingCurveSegment || previewTimer !== null || previewInFlightPromise !== null) {
        await stopPreviewLoop(set, get, { restorePlayhead: true });
      }
      return;
    }

    if (previewTimer) {
      clearTimeout(previewTimer);
      previewTimer = null;
    }

    const clipEffectsState = get().clipEffectsState;
    const targetClipId = opts.clipNodeId ?? clipEffectsState?.clipNodeId ?? undefined;
    if (!targetClipId) return;

    const capturedOriginRatio =
      clipEffectsState &&
      clipEffectsState.clipNodeId === targetClipId &&
      typeof clipEffectsState.playheadRatio === 'number' &&
      Number.isFinite(clipEffectsState.playheadRatio)
        ? Math.max(0, Math.min(1, clipEffectsState.playheadRatio))
        : lo;

    const clipDuration =
      clipEffectsState &&
      clipEffectsState.clipNodeId === targetClipId &&
      clipEffectsState.durationSeconds > 0
        ? clipEffectsState.durationSeconds
        : 2;
    const rawDurationMs =
      typeof opts.durationSeconds === 'number' &&
      Number.isFinite(opts.durationSeconds) &&
      opts.durationSeconds > 0
        ? opts.durationSeconds * 1000
        : clipDuration * Math.max(0.15, hi - lo) * 1000;
    const segDurationMs = Math.max(250, Math.min(4000, rawDurationMs));
    const totalSteps = Math.max(4, Math.round(segDurationMs / PREVIEW_STEP_INTERVAL_MS));

    const myToken = ++previewRunToken;
    previewOriginClipNodeId = targetClipId;
    previewOriginRatio = capturedOriginRatio;
    set({ previewingCurveSegment: true });

    const runStep = (stepIndex: number) => {
      if (myToken !== previewRunToken || !get().previewingCurveSegment) return;
      if (previewInFlightPromise) return;

      const progress = (stepIndex % (totalSteps + 1)) / totalSteps;
      const ratio = lo + (hi - lo) * progress;

      let settled = false;
      let stepTask: Promise<void> | null = null;
      stepTask = (async () => {
        try {
          set((s) => {
            if (!s.clipEffectsState || s.clipEffectsState.clipNodeId !== targetClipId) return s;
            return {
              clipEffectsState: {
                ...s.clipEffectsState,
                playheadRatio: ratio,
              },
            };
          });
          if (isRunningInCep()) {
            await hostApi.setClipPlayheadRatio({ clipNodeId: targetClipId, ratio });
          }
        } catch {
          if (myToken === previewRunToken) {
            settled = true;
            previewInFlightPromise = null;
            await stopPreviewLoop(set, get, { restorePlayhead: false });
          }
          return;
        } finally {
          settled = true;
          if (previewInFlightPromise === stepTask) {
            previewInFlightPromise = null;
          }
        }

        if (myToken !== previewRunToken || !get().previewingCurveSegment) return;
        previewTimer = setTimeout(() => {
          previewTimer = null;
          runStep(stepIndex + 1);
        }, PREVIEW_STEP_INTERVAL_MS);
      })();

      if (!settled) {
        previewInFlightPromise = stepTask;
      }
    };

    while (previewInFlightPromise) {
      await previewInFlightPromise.catch(() => {});
    }
    if (myToken !== previewRunToken || !get().previewingCurveSegment) {
      return;
    }

    runStep(0);
  },

  stopPreviewOnPremiere: async () => {
    await stopPreviewLoop(set, get, { restorePlayhead: true });
  },

  clearError: () => set({ errorMessage: null, hostInitError: null }),

  clearEffectsError: () => {
    refreshErrorMessage = null;
    set({ effectsError: null });
  },

  refreshEffectsCatalog: async () => {
    if (!isRunningInCep()) return;
    try {
      const hostInfo = await ensureHostInitialized();
      const effectsCatalog = await hostApi.getInstalledEffects();
      set((s) => ({
        effectsCatalog,
        effectsError: null,
        hostInitError: null,
        hostVersion: hostInfo?.hostVersion ?? s.hostVersion,
        hostJsxStamp: hostInfo?.jsxStamp ?? s.hostJsxStamp,
      }));
    } catch (err) {
      set({ effectsError: err instanceof Error ? err.message : String(err) });
    }
  },

  beginEffectsInteraction: () => {
    let prevDepth = 0;
    set((s) => {
      prevDepth = s.effectsInteractionDepth;
      return { effectsInteractionDepth: prevDepth + 1 };
    });
    if (prevDepth === 0) {
      const state = get();
      const clipFx = state.clipEffectsState;
      if (clipFx?.clipNodeId) {
        const resolvedComp = resolveTargetTransformComponent(
          clipFx,
          state.selectedTransformByClip,
        ).component;
        const compIdx = resolvedComp ? resolvedComp.componentIndex : -1;
        activeCurvesDragSession = {
          clipNodeId: clipFx.clipNodeId,
          componentIndex: compIdx,
          touchedByCurves: false,
          label: 'Edit Curves',
          before: captureCurvesHistoryState({
            clipEffectsState: clipFx,
            curveMetaByClip: state.curveMetaByClip,
            curveBackups: state.curveBackups,
            curveStatusReadout: state.curveStatusReadout,
            clipNodeId: clipFx.clipNodeId,
            componentIndex: compIdx,
          }),
        };
      }
    }
  },

  endEffectsInteraction: () => {
    let nextDepth = 0;
    set((s) => {
      nextDepth = Math.max(0, s.effectsInteractionDepth - 1);
      return { effectsInteractionDepth: nextDepth };
    });
    if (nextDepth === 0 && activeCurvesDragSession) {
      const drag = activeCurvesDragSession;
      activeCurvesDragSession = null;
      if (drag.touchedByCurves && drag.componentIndex >= 0) {
        commitCurvesHistorySnapshot(
          set,
          get,
          drag.clipNodeId,
          drag.componentIndex,
          drag.label,
          drag.before,
        );
      }
    }
    if (
      nextDepth === 0 &&
      missedClipEffectsRefreshDuringInteraction &&
      !hasActiveEffectsChannels() &&
      isRunningInCep()
    ) {
      missedClipEffectsRefreshDuringInteraction = false;
      void get().refreshClipEffects({ fromPoll: true });
    }
  },

  refreshClipEffects: async (opts) => {
    if (!isRunningInCep()) return;
    if (get().effectsInteractionDepth > 0 || hasActiveEffectsChannels()) {
      missedClipEffectsRefreshDuringInteraction = true;
      return;
    }
    if (clipEffectsRefreshPromise) {
      if (opts?.fromPoll) return;
      clipEffectsRefreshQueued = true;
      await clipEffectsRefreshPromise;
      return;
    }

    const run = (async () => {
      try {
        do {
          clipEffectsRefreshQueued = false;
          if (get().effectsInteractionDepth > 0 || hasActiveEffectsChannels()) {
            missedClipEffectsRefreshDuringInteraction = true;
            break;
          }
          const token = ++activeClipEffectsRefreshToken;
          try {
            const clipEffectsState = await hostApi.getClipEffectsState();
            if (clipEffectsState.clipNodeId && buildTrayComponentsHaveKeyframes(clipEffectsState.components)) {
              const uxpClips = await inspectActiveSelectionKeyframesViaUxp();
              if (uxpClips.length > 0) {
                enrichClipEffectsStateWithUxpKeyframes(clipEffectsState, uxpClips);
              }
            }
            if (token !== activeClipEffectsRefreshToken) continue;
            if (get().effectsInteractionDepth > 0 || hasActiveEffectsChannels()) {
              missedClipEffectsRefreshDuringInteraction = true;
              break;
            }
            missedClipEffectsRefreshDuringInteraction = false;
            recordInitialBaselines(clipEffectsState);
            if (
              get().previewingCurveSegment &&
              previewOriginClipNodeId &&
              clipEffectsState.clipNodeId !== previewOriginClipNodeId
            ) {
              void stopPreviewLoop(set, get, { restorePlayhead: false });
            }
            const staleRefreshError = refreshErrorMessage;
            refreshErrorMessage = null;
            set((s) => ({
              clipEffectsState,
              effectsError:
                staleRefreshError !== null && s.effectsError === staleRefreshError ? null : s.effectsError,
              selectedTransformByClip: syncSelectedTransformForClipState(
                clipEffectsState,
                s.selectedTransformByClip,
              ),
            }));
          } catch (err) {
            if (token !== activeClipEffectsRefreshToken) continue;
            if (!opts?.fromPoll) {
              refreshErrorMessage = err instanceof Error ? err.message : String(err);
              set({ effectsError: refreshErrorMessage });
            }
          }
        } while (clipEffectsRefreshQueued);
      } finally {
        clipEffectsRefreshPromise = null;
      }
    })();

    clipEffectsRefreshPromise = run;
    await run;
  },

  scrubClipPlayhead: async (ratio) => {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
    const clipNodeId = get().clipEffectsState?.clipNodeId ?? undefined;

    set((s) => {
      if (!s.clipEffectsState) return s;
      return {
        clipEffectsState: {
          ...s.clipEffectsState,
          playheadRatio: clamped,
        },
      };
    });

    if (!isRunningInCep()) return;
    try {
      await enqueueLatestWins(
        'ec:playhead',
        () =>
          hostApi
            .setClipPlayheadRatio({ clipNodeId, ratio: clamped })
            .then(() => undefined),
        () => {
          void get().refreshClipEffects({ fromPoll: true });
          void get().refreshAnimatedProperties();
        },
      );
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  moveClipEffectKeyframe: async (opts) => {
    const cachedInterp =
      opts.interp !== undefined
        ? opts.interp
        : lookupCachedKeyframeInterp(
            get().clipEffectsState,
            opts.componentIndex,
            opts.paramIndex,
            opts.oldTicks,
          );
    const clampedRatio = Math.max(
      0,
      Math.min(1, Number.isFinite(opts.newOffsetRatio) ? opts.newOffsetRatio : 0),
    );
    set((s) => {
      if (!s.clipEffectsState) return s;
      const duration = s.clipEffectsState.durationSeconds || 0;
      const comps = s.clipEffectsState.components.map((comp) => {
        if (comp.componentIndex !== opts.componentIndex) return comp;
        return {
          ...comp,
          properties: comp.properties.map((p) => {
            if (p.paramIndex !== opts.paramIndex || !p.keyframes) return p;
            const nextKfs = p.keyframes
              .map((kf) => {
                if (String(kf.ticks ?? '') !== String(opts.oldTicks)) return kf;
                return {
                  ...kf,
                  offsetRatio: clampedRatio,
                  relSeconds: duration * clampedRatio,
                  ...(opts.newValue !== undefined ? { value: opts.newValue } : {}),
                };
              })
              .sort((a, b) => a.offsetRatio - b.offsetRatio);
            return { ...p, keyframes: nextKfs };
          }),
        };
      });
      return { clipEffectsState: { ...s.clipEffectsState, components: comps } };
    });

    if (!isRunningInCep()) return;
    try {
      const resolvedInterp =
        opts.interp !== undefined
          ? opts.interp
          : cachedInterp !== undefined && cachedInterp !== 0
            ? cachedInterp
            : undefined;
      await hostApi.moveClipEffectKeyframe({
        ...opts,
        newOffsetRatio: clampedRatio,
        ...(resolvedInterp !== undefined ? { interp: resolvedInterp } : {}),
      });
      await get().refreshClipEffects();
      await get().refreshAnimatedProperties();
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
      await get().refreshClipEffects({ fromPoll: true });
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
      return pickLocale(
        get().config.language,
        `"${effectName}" applied to ${res.appliedCount} clip(s).`,
        `"${effectName}" aplicado em ${res.appliedCount} clipe(s).`,
      );
    });
  },

  applySelectedCatalogEffects: async (entries) => {
    if (entries.length === 0) return;
    const edge = get().transitionEdge;
    await executeGuardedEffectsApply(set, get, async () => {
      const lang = get().config.language;
      const res = await hostApi.applyMultipleInstalledEffects({
        effects: entries.map((e) => ({ effectName: e.name, effectKind: e.kind })),
        ...(edge !== 'auto' ? { transitionEdge: edge } : {}),
      });
      const skipMsg =
        res.skippedEffects.length > 0
          ? pickLocale(
              lang,
              ` | Skipped: ${res.skippedEffects.join(', ')}`,
              ` | Ignorado(s): ${res.skippedEffects.join(', ')}`,
            )
          : '';
      return pickLocale(
        lang,
        `${res.appliedEffects} effect(s) applied (${res.appliedOperations} op.)${skipMsg}.`,
        `${res.appliedEffects} efeito(s) aplicado(s) (${res.appliedOperations} op.)${skipMsg}.`,
      );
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
      const lang = get().config.language;
      const res = await hostApi.applyEffectStackPreset({
        components: mergedComponents,
        ...(edge !== 'auto' ? { transitionEdge: edge } : {}),
      });
      if (res.appliedComponents === 0 && res.skippedComponents.length > 0) {
        throw new Error(
          pickLocale(
            lang,
            `No effects applied for ${presets.length} preset(s): ${res.skippedComponents.join(', ')}.`,
            `Nenhum efeito aplicado para ${presets.length} preset(s): ${res.skippedComponents.join(', ')}.`,
          ),
        );
      }
      const skipMsg =
        res.skippedComponents.length > 0
          ? pickLocale(
              lang,
              ` | Skipped: ${res.skippedComponents.join(', ')}`,
              ` | Não aplicados: ${res.skippedComponents.join(', ')}`,
            )
          : '';
      const warnMsg =
        res.warnings && res.warnings.length > 0 ? ` | ${res.warnings.join(' | ')}` : '';
      return pickLocale(
        lang,
        `${presets.length} preset(s): ${res.appliedComponents} effect(s) applied, ${res.updatedParams} param(s)${skipMsg}${warnMsg}.`,
        `${presets.length} preset(s): ${res.appliedComponents} efeito(s) aplicado(s), ${res.updatedParams} param(s)${skipMsg}${warnMsg}.`,
      );
    });
  },

  saveCombinedPresetsAsStack: async (name, presets, folderPath = PLATES_FOLDER_NAME) => {
    const cleanName = name.trim();
    if (!cleanName || presets.length === 0) return false;
    const mergedComponents: EffectPresetComponentSnapshot[] = [];
    for (const p of presets) {
      for (const c of p.components) mergedComponents.push(c);
    }
    if (mergedComponents.length === 0) return false;

    const preset = buildEffectStackPreset(cleanName, folderPath, mergedComponents);
    const lang = get().config.language;
    const statusMsg = pickLocale(
      lang,
      `Plate "${cleanName}" saved combining ${presets.length} preset(s) (${mergedComponents.length} effect(s)).`,
      `Plate "${cleanName}" salvo combinando ${presets.length} preset(s) (${mergedComponents.length} efeito(s)).`,
    );
    try {
      const backend = getBackend();
      if (backend) {
        const albertEffectPresets = backend.cfg.saveEffectPreset(preset);
        set({
          albertEffectPresets,
          effectsStatusNote: statusMsg,
          effectsError: null,
        });
      } else {
        set((s) => ({
          albertEffectPresets: [...s.albertEffectPresets, preset],
          effectsStatusNote: statusMsg,
          effectsError: null,
        }));
      }
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ errorMessage: msg, effectsError: msg });
      return false;
    }
  },

  removeClipEffect: async (componentIndex) => {
    const clipNodeId = get().clipEffectsState?.clipNodeId ?? undefined;
    set({ errorMessage: null });
    clearPendingEffectsChannelRefresh();
    try {
      const res = await hostApi.removeClipEffect({ clipNodeId, componentIndex });
      if (clipNodeId) shiftInitialBaselinesAfterRemoval(clipNodeId, componentIndex);
      if (clipNodeId) {
        const prefix = `${clipNodeId}:${componentIndex}:`;
        for (const key of Object.keys(get().curveMetaByClip)) {
          if (key.startsWith(prefix)) {
            persistCurveMetaUpdate(set, key, null);
          }
        }
        if (get().selectedTransformByClip[clipNodeId] === componentIndex) {
          set((s) => {
            const nextSel = { ...s.selectedTransformByClip };
            delete nextSel[clipNodeId];
            return { selectedTransformByClip: nextSel };
          });
        }
      }
      set({
        effectsStatusNote: pickLocale(
          get().config.language,
          `Effect "${res.removedName}" removed from clip.`,
          `Efeito "${res.removedName}" removido do clipe.`,
        ),
      });
      await get().refreshClipEffects();
      await get().refreshAnimatedProperties();
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  pauseClipEffect: async (componentIndex) => {
    if (pauseEffectBusy) return;
    pauseEffectBusy = true;
    const lang = get().config.language;
    const fx = get().clipEffectsState;
    const comp = fx?.components.find((c) => c.componentIndex === componentIndex);
    let work: Promise<unknown> | null = null;
    try {
      set({ effectsError: null });
      const pausing = pauseEffect(buildEffectPauseDeps(set, get), fx?.clipNodeId, componentIndex, comp?.matchName ?? '');
      work = pausing;
      const result = await withTimeout(
        pausing,
        PAUSE_EFFECT_TIMEOUT_MS,
        pickLocale(
          lang,
          'Premiere did not respond in time. If the effect left the clip, it is saved: restore it from the paused row.',
          'O Premiere não respondeu a tempo. Se o efeito saiu do clipe, ele está guardado: restaure pela linha de pausados.',
        ),
      );
      if (result.ok) {
        set({
          effectsStatusNote: pickLocale(
            lang,
            `"${result.entry.displayName}" paused: removed from the clip and saved. Click its fx to restore it.`,
            `"${result.entry.displayName}" pausado: removido do clipe e guardado. Clique no fx dele para restaurar.`,
          ),
        });
      } else {
        set({ effectsError: describePauseFailure(result, lang) });
      }
      await get().refreshClipEffects();
      await get().refreshAnimatedProperties();
    } catch (err) {
      set({ effectsError: err instanceof Error ? err.message : String(err) });
    } finally {
      if (work) releaseWhenSettled(work, () => (pauseEffectBusy = false));
      else pauseEffectBusy = false;
    }
  },

  resumePausedEffect: async (pausedId) => {
    if (pauseEffectBusy) return;
    const entry = get().pausedEffects.find((p) => p.id === pausedId);
    if (!entry) return;
    pauseEffectBusy = true;
    const lang = get().config.language;
    let work: Promise<unknown> | null = null;
    try {
      set({ effectsError: null });
      const resuming = resumeEffect(buildEffectPauseDeps(set, get), entry);
      work = resuming;
      const result = await withTimeout(
        resuming,
        PAUSE_EFFECT_TIMEOUT_MS,
        pickLocale(
          lang,
          'Premiere did not respond in time. The saved copy was kept; check the clip before trying again.',
          'O Premiere não respondeu a tempo. A cópia guardada foi mantida; confira o clipe antes de tentar de novo.',
        ),
      );
      if (result.ok) {
        const orderWarn = result.reorderError
          ? pickLocale(
              lang,
              ' The original position could not be restored; it was added at the end.',
              ' Não foi possível restaurar a posição original; foi adicionado no fim.',
            )
          : '';
        const cleanupWarn = result.cleanupError
          ? pickLocale(
              lang,
              ' Could not update the saved file; the entry may come back after a restart (discard it if so).',
              ' Não foi possível atualizar o arquivo guardado; a entrada pode voltar após reiniciar (descarte-a se isso acontecer).',
            )
          : '';
        set({
          effectsStatusNote:
            pickLocale(lang, `"${entry.displayName}" restored.`, `"${entry.displayName}" restaurado.`) +
            orderWarn +
            cleanupWarn,
        });
      } else {
        set({ effectsError: describeResumeFailure(result, lang) });
      }
      await get().refreshClipEffects();
      await get().refreshAnimatedProperties();
    } catch (err) {
      set({ effectsError: err instanceof Error ? err.message : String(err) });
    } finally {
      if (work) releaseWhenSettled(work, () => (pauseEffectBusy = false));
      else pauseEffectBusy = false;
    }
  },

  discardPausedEffect: (pausedId) => {
    resolvedPausedIds.add(pausedId);
    const next = shiftPositionsAfterDiscard(get().pausedEffects, pausedId);
    try {
      writePausedEffects(next);
    } catch (err) {
      set({ effectsError: err instanceof Error ? err.message : String(err) });
      return;
    }
    set({ pausedEffects: next });
  },

  reorderClipEffects: async (orderedComponentIndices) => {
    if (orderedComponentIndices.length < 2) return;
    const fxState = get().clipEffectsState;
    const clipNodeId = fxState?.clipNodeId ?? undefined;
    clearPendingEffectsChannelRefresh();
    const cachedInterps: Record<string, Array<{ ticks: string; interp: number }>> = {};
    if (fxState) {
      for (const comp of fxState.components) {
        if (!orderedComponentIndices.includes(comp.componentIndex)) continue;
        for (const prop of comp.properties) {
          if (!Array.isArray(prop.keyframes) || prop.keyframes.length === 0) continue;
          const entries = prop.keyframes
            .filter((k) => typeof k.ticks === 'string' && typeof k.interp === 'number' && Number.isFinite(k.interp))
            .map((k) => ({ ticks: k.ticks!, interp: k.interp }));
          if (entries.length > 0) {
            cachedInterps[`${comp.componentIndex}:${prop.paramIndex}`] = entries;
          }
        }
      }
    }
    await executeGuardedEffectsApply(set, get, async () => {
      const res = await hostApi.reorderClipEffects({
        clipNodeId,
        orderedComponentIndices,
        ...(Object.keys(cachedInterps).length > 0 ? { cachedInterps } : {}),
      });
      if (clipNodeId) shiftInitialBaselinesAfterRemoval(clipNodeId, null);
      return pickLocale(
        get().config.language,
        `Effect order updated in Premiere (${res.reorderedCount} effect(s)).`,
        `Ordem dos efeitos atualizada no Premiere (${res.reorderedCount} efeito(s)).`,
      );
    });
  },

  setTransitionEdge: (transitionEdge) => set({ transitionEdge }),

  prepareEffectBricksDrag: ({ label, hasVideo, hasAudio }) => {
    if (!canDragPlaceholders(get)) return null;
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
    if (opts.droppedInsideAlbert) {
      removeBricksTempFileSafe(opts.tempBricksPath);
      return;
    }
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
        const lang = get().config.language;
        const skipMsg =
          res.skipped.length > 0
            ? pickLocale(
                lang,
                ` | Skipped: ${res.skipped.join(', ')}`,
                ` | Ignorado(s): ${res.skipped.join(', ')}`,
              )
            : '';
        const warnMsg =
          res.warnings && res.warnings.length > 0 ? ` | ${res.warnings.join(' | ')}` : '';
        return pickLocale(
          lang,
          `"${opts.label}" applied via drag to "${res.clipName ?? 'clip'}" (${res.appliedCount} item(s))${skipMsg}${warnMsg}.`,
          `"${opts.label}" aplicado via drag em "${res.clipName ?? 'clipe'}" (${res.appliedCount} item(s))${skipMsg}${warnMsg}.`,
        );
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
      const clipFx = s.clipEffectsState;
      const duration = clipFx.durationSeconds;
      const fps = clipFx.fps > 0 ? clipFx.fps : 30;
      const tpf =
        typeof clipFx.ticksPerFrame === 'number' &&
        Number.isFinite(clipFx.ticksPerFrame) &&
        clipFx.ticksPerFrame > 0
          ? clipFx.ticksPerFrame
          : TICKS_PER_SECOND / fps;
      const playheadRatio = Math.max(
        0,
        Math.min(1, Number.isFinite(clipFx.playheadRatio ?? 0) ? (clipFx.playheadRatio ?? 0) : 0),
      );
      const halfFrameRatioTol = duration > 0 ? (0.55 * tpf) / (duration * TICKS_PER_SECOND) : 0;

      const comps = clipFx.components.map((comp) => {
        if (comp.componentIndex !== opts.componentIndex) return comp;
        return {
          ...comp,
          properties: comp.properties.map((p) => {
            if (p.paramIndex !== opts.paramIndex) return p;
            const isColorEdit = opts.kind === 'color' && Array.isArray(opts.colorValue);
            const nextKfVal = isColorEdit ? opts.colorValue : opts.value;

            let nextKfs = p.keyframes;
            if (
              p.isTimeVarying &&
              Array.isArray(p.keyframes) &&
              duration > 0 &&
              nextKfVal !== undefined
            ) {
              let bestIdx = -1;
              let bestDist = halfFrameRatioTol + 1e-12;
              for (let i = 0; i < p.keyframes.length; i++) {
                const dist = Math.abs(p.keyframes[i].offsetRatio - playheadRatio);
                if (dist <= halfFrameRatioTol && dist < bestDist) {
                  bestDist = dist;
                  bestIdx = i;
                }
              }

              if (bestIdx >= 0) {
                nextKfs = p.keyframes.map((kf, idx) =>
                  idx === bestIdx ? { ...kf, value: nextKfVal } : kf,
                );
              } else {
                let baseSrcInTicks = 0;
                for (let i = 0; i < p.keyframes.length; i++) {
                  const ref = p.keyframes[i];
                  const refTicks = Number(ref.ticks);
                  if (Number.isFinite(refTicks) && Number.isFinite(ref.offsetRatio)) {
                    baseSrcInTicks = refTicks - ref.offsetRatio * duration * TICKS_PER_SECOND;
                    break;
                  }
                }
                const approxTicks = Math.round(
                  baseSrcInTicks + playheadRatio * duration * TICKS_PER_SECOND,
                );
                nextKfs = [
                  ...p.keyframes,
                  {
                    ticks: String(approxTicks),
                    offsetRatio: playheadRatio,
                    relSeconds: playheadRatio * duration,
                    value: nextKfVal,
                    interp: 0,
                  },
                ].sort((a, b) => a.offsetRatio - b.offsetRatio);
              }
            }

            if (isColorEdit) {
              return {
                ...p,
                colorValue: opts.colorValue as [number, number, number, number],
                ...(nextKfs !== p.keyframes
                  ? { keyframes: nextKfs, keyCount: nextKfs ? nextKfs.length : p.keyCount }
                  : {}),
              };
            }
            return {
              ...p,
              value: opts.value,
              ...(nextKfs !== p.keyframes
                ? { keyframes: nextKfs, keyCount: nextKfs ? nextKfs.length : p.keyCount }
                : {}),
            };
          }),
        };
      });
      return { clipEffectsState: { ...clipFx, components: comps } };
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

  removeClipEffectKeyframe: async (opts) => {
    await deleteKeyframesBatch(set, get, [opts], { pruneCurveMeta: true });
  },

  removeClipEffectKeyframes: async (items) => {
    await deleteKeyframesBatch(set, get, items, { pruneCurveMeta: true });
  },

  resetClipEffectParam: async (opts) => {
    clearPendingEffectsChannelRefresh(opts.componentIndex, opts.paramIndex);
    const clipFx = get().clipEffectsState;
    const targetClipId = opts.clipNodeId ?? clipFx?.clipNodeId ?? null;
    if (!clipFx || (targetClipId && clipFx.clipNodeId !== targetClipId)) return;
    const comp = clipFx.components.find((c) => c.componentIndex === opts.componentIndex);
    const param = comp?.properties.find((p) => p.paramIndex === opts.paramIndex);
    if (!comp || !param) return;

    const baselineComp = getRecordedBaselineComp(clipFx.clipNodeId, comp);
    const baselineParam = baselineComp?.properties.find((p) => p.paramIndex === opts.paramIndex);
    const resetSpec = inferEffectParamResetSpec(param, comp, baselineParam);
    if (!resetSpec) return;

    const wasAnimated = Boolean(param.isTimeVarying) || (param.keyframes?.length ?? 0) > 0;
    const resolvedClipId = clipFx.clipNodeId ?? undefined;
    if (resolvedClipId) {
      const metaKey = makeCurveMetaKey(resolvedClipId, comp.componentIndex, param.paramIndex);
      if (get().curveMetaByClip[metaKey]) {
        persistCurveMetaUpdate(set, metaKey, null);
      }
    }

    set((s) => {
      const cur = s.clipEffectsState;
      if (!cur || cur.clipNodeId !== clipFx.clipNodeId) return s;
      return {
        clipEffectsState: {
          ...cur,
          components: cur.components.map((c) => {
            if (c.componentIndex !== opts.componentIndex) return c;
            return {
              ...c,
              properties: c.properties.map((p) => {
                if (p.paramIndex !== opts.paramIndex) return p;
                return {
                  ...p,
                  ...(resetSpec.kind === 'color' && resetSpec.colorValue
                    ? { colorValue: [...resetSpec.colorValue] as [number, number, number, number] }
                    : { value: Array.isArray(resetSpec.value) ? [...resetSpec.value] : resetSpec.value }),
                  isTimeVarying: false,
                  keyCount: 0,
                  keyframes: [],
                };
              }),
            };
          }),
        },
        effectsStatusNote: pickLocale(
          s.config.language,
          `Parameter "${param.displayName}" reset.`,
          `Parâmetro "${param.displayName}" restaurado.`,
        ),
      };
    });

    if (!isRunningInCep()) return;
    try {
      await hostApi.setClipEffectParam({
        ...(resolvedClipId ? { clipNodeId: resolvedClipId } : {}),
        componentIndex: opts.componentIndex,
        paramIndex: opts.paramIndex,
        kind: resetSpec.kind,
        ...(wasAnimated ? { setTimeVarying: false } : {}),
        ...(resetSpec.kind === 'color' && resetSpec.colorValue
          ? { colorValue: resetSpec.colorValue }
          : { value: resetSpec.value }),
      });
      await get().refreshClipEffects();
      await get().refreshAnimatedProperties();
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
      await get().refreshClipEffects({ fromPoll: true });
    }
  },

  resetClipEffectComponent: async (opts) => {
    clearPendingEffectsChannelRefresh(opts.componentIndex);
    if (get().previewingCurveSegment || previewInFlightPromise !== null || previewTimer !== null) {
      await stopPreviewLoop(set, get, { restorePlayhead: true });
    }
    const clipFx = get().clipEffectsState;
    const targetClipId = opts.clipNodeId ?? clipFx?.clipNodeId ?? null;
    if (!clipFx || (targetClipId && clipFx.clipNodeId !== targetClipId)) return;
    const comp = clipFx.components.find((c) => c.componentIndex === opts.componentIndex);
    if (!comp) return;

    const baselineComp = getRecordedBaselineComp(clipFx.clipNodeId, comp);
    const paramsToReset = buildComponentResetParams(comp, baselineComp);
    const resolvedClipId = clipFx.clipNodeId ?? undefined;
    const metaPrefix = resolvedClipId ? `${resolvedClipId}:${comp.componentIndex}:` : null;
    if (metaPrefix) {
      for (const key of Object.keys(get().curveMetaByClip)) {
        if (key.startsWith(metaPrefix)) {
          persistCurveMetaUpdate(set, key, null);
        }
      }
    }

    if (paramsToReset.length === 0) {
      set({
        effectsStatusNote: pickLocale(
          get().config.language,
          `"${comp.displayName}" is already at its original state.`,
          `"${comp.displayName}" já está na posição original.`,
        ),
      });
      return;
    }

    const byParam = new Map(paramsToReset.map((p) => [p.paramIndex, p]));
    set((s) => {
      const cur = s.clipEffectsState;
      if (!cur || cur.clipNodeId !== clipFx.clipNodeId) return s;
      return {
        clipEffectsState: {
          ...cur,
          components: cur.components.map((c) => {
            if (c.componentIndex !== opts.componentIndex) return c;
            return {
              ...c,
              properties: c.properties.map((p) => {
                const spec = byParam.get(p.paramIndex);
                if (!spec) return p;
                return {
                  ...p,
                  ...(spec.kind === 'color' && spec.colorValue
                    ? { colorValue: [...spec.colorValue] as [number, number, number, number] }
                    : { value: Array.isArray(spec.value) ? [...spec.value] : spec.value }),
                  isTimeVarying: false,
                  keyCount: 0,
                  keyframes: [],
                };
              }),
            };
          }),
        },
        effectsStatusNote: pickLocale(
          s.config.language,
          `"${comp.displayName}" reset to original.`,
          `"${comp.displayName}" restaurado para o original.`,
        ),
      };
    });

    if (!isRunningInCep()) return;
    try {
      await hostApi.resetClipEffectComponent({
        ...(resolvedClipId ? { clipNodeId: resolvedClipId } : {}),
        componentIndex: opts.componentIndex,
        params: paramsToReset,
      });
      await get().refreshClipEffects();
      await get().refreshAnimatedProperties();
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
      await get().refreshClipEffects({ fromPoll: true });
    }
  },

  saveMultiEffectPreset: async (name, componentIndices, folderPath = PLATES_FOLDER_NAME) => {
    const cleanName = name.trim();
    if (!cleanName || componentIndices.length === 0) return false;
    const { clipEffectsState, config } = get();
    const lang = config.language;
    if (!clipEffectsState?.clipNodeId) {
      const msg = pickLocale(
        lang,
        'Select a clip on the timeline to save effects as a Plate.',
        'Selecione um clipe na timeline para salvar os efeitos como Plate.',
      );
      set({ errorMessage: msg, effectsError: msg });
      return false;
    }

    try {
      const captured = await hostApi.captureClipEffectsPreset({
        clipNodeId: clipEffectsState.clipNodeId,
        componentIndices,
      });
      if (!captured.components || captured.components.length === 0) {
        const msg = pickLocale(
          lang,
          'No valid effects were captured from the selected clip.',
          'Nenhum efeito válido foi capturado do clipe selecionado.',
        );
        set({ errorMessage: msg, effectsError: msg });
        return false;
      }
      if (buildTrayComponentsHaveKeyframes(captured.components)) {
        const uxpClips = await inspectActiveSelectionKeyframesViaUxp();
        if (uxpClips.length > 0) {
          enrichPresetComponentsWithUxpKeyframes(captured.components, uxpClips);
        }
      }

      const preset = buildEffectStackPreset(cleanName, folderPath, captured.components);
      const statusMsg = pickLocale(
        lang,
        `Preset "${cleanName}" saved (${preset.components.length} effect(s)).`,
        `Preset "${cleanName}" salvo (${preset.components.length} efeito(s)).`,
      );
      const backend = getBackend();
      if (backend) {
        const albertEffectPresets = backend.cfg.saveEffectPreset(preset);
        set({
          albertEffectPresets,
          effectsStatusNote: statusMsg,
          effectsError: null,
        });
      } else {
        set((s) => ({
          albertEffectPresets: [...s.albertEffectPresets, preset],
          effectsStatusNote: statusMsg,
          effectsError: null,
        }));
      }
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ errorMessage: msg, effectsError: msg });
      return false;
    }
  },

  saveCatalogEffectsPreset: async (name, entries, folderPath = PLATES_FOLDER_NAME) => {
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
    const lang = get().config.language;
    const statusMsg = pickLocale(
      lang,
      `Preset "${cleanName}" saved (${components.length} effect(s)).`,
      `Preset "${cleanName}" salvo (${components.length} efeito(s)).`,
    );
    try {
      const backend = getBackend();
      if (backend) {
        const albertEffectPresets = backend.cfg.saveEffectPreset(preset);
        set({
          albertEffectPresets,
          effectsStatusNote: statusMsg,
          effectsError: null,
        });
      } else {
        set((s) => ({
          albertEffectPresets: [...s.albertEffectPresets, preset],
          effectsStatusNote: statusMsg,
          effectsError: null,
        }));
      }
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ errorMessage: msg, effectsError: msg });
      return false;
    }
  },

  addPlateFromComponents: (name, components, folderPath = PLATES_FOLDER_NAME) => {
    const cleanName = name.trim();
    if (!cleanName || components.length === 0) return false;
    const preset = buildEffectStackPreset(cleanName, folderPath.trim() || PLATES_FOLDER_NAME, components);
    const lang = get().config.language;
    const statusMsg = pickLocale(
      lang,
      `Plate "${cleanName}" saved (${components.length} effect(s)).`,
      `Plate "${cleanName}" salvo (${components.length} efeito(s)).`,
    );
    try {
      const backend = getBackend();
      if (backend) {
        set({ albertEffectPresets: backend.cfg.saveEffectPreset(preset), effectsStatusNote: statusMsg, effectsError: null });
      } else {
        set((s) => ({ albertEffectPresets: [...s.albertEffectPresets, preset], effectsStatusNote: statusMsg, effectsError: null }));
      }
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ errorMessage: msg, effectsError: msg });
      return false;
    }
  },

  applyEffectStackPreset: async (preset) => {
    const edge = get().transitionEdge;
    await executeGuardedEffectsApply(set, get, () =>
      applyEffectStackWithReport(
        get,
        preset.name,
        {
          components: preset.components,
          ...(edge !== 'auto' ? { transitionEdge: edge } : {}),
        },
        preset,
      ),
    );
  },

  updateEffectPreset: (preset) => {
    const lang = get().config.language;
    const name = preset.name.trim();
    const known = get().albertEffectPresets.some((p) => p.id === preset.id);
    if (!known || !name || preset.components.length === 0) {
      set({
        effectsError: pickLocale(
          lang,
          'A plate needs a name and at least one effect.',
          'Um plate precisa de nome e de pelo menos um efeito.',
        ),
      });
      return false;
    }
    const next: EffectStackPreset = {
      ...preset,
      name,
      folderPath: preset.folderPath.trim() || PLATES_FOLDER_NAME,
    };
    const backend = getBackend();
    const albertEffectPresets = backend
      ? backend.cfg.replaceEffectPreset(next)
      : get().albertEffectPresets.map((p) => (p.id === next.id ? next : p));
    set({
      albertEffectPresets,
      effectsError: null,
      effectsStatusNote: pickLocale(
        lang,
        `Plate "${name}" updated (${next.components.length} effect(s)).`,
        `Plate "${name}" atualizado (${next.components.length} efeito(s)).`,
      ),
    });
    return true;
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

  setTrayEffectFolder: (trayIds, folder) => {
    const name = (folder ?? '').trim().slice(0, 80).trim();
    const next: Record<string, string> = { ...(get().config.trayEffectFolders ?? {}) };
    let changed = false;
    for (const id of trayIds) {
      if (!id || id === '__proto__' || id === 'constructor' || id === 'prototype') continue;
      if (name) {
        if (next[id] !== name) {
          next[id] = name;
          changed = true;
        }
      } else if (id in next) {
        delete next[id];
        changed = true;
      }
    }
    if (changed) get().updateConfig({ trayEffectFolders: next });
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

  togglePinnedEffectFolder: (folderPath) => {
    const trimmed = typeof folderPath === 'string' ? folderPath.trim() : '';
    if (
      !trimmed ||
      trimmed === '__proto__' ||
      trimmed === 'constructor' ||
      trimmed === 'prototype'
    ) {
      return;
    }
    const current = Array.isArray(get().config.pinnedEffectFolders)
      ? get().config.pinnedEffectFolders!
      : [];
    const next = current.includes(trimmed)
      ? current.filter((item) => item !== trimmed)
      : [...current, trimmed];
    get().updateConfig({ pinnedEffectFolders: next });
  },

  importPrfpsetFile: async () => {
    const lang = get().config.language;
    try {
      const fileRaw = await pickPrfpsetFileDialog();
      if (!fileRaw) return;
      const file = normalizeLocalFilePath(fileRaw);
      const backend = getBackend();
      if (!backend) {
        const msg = pickLocale(
          lang,
          'Local storage unavailable outside CEP/Node environment.',
          'Armazenamento local indisponível fora do ambiente CEP/Node.',
        );
        set({ effectsError: msg, errorMessage: msg });
        return;
      }
      const fs = getNodeModule('fs');
      if (!fs.existsSync(file)) {
        throw new Error(
          pickLocale(
            lang,
            `.prfpset file not found: ${file}`,
            `Arquivo .prfpset não encontrado: ${file}`,
          ),
        );
      }
      const xml = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
      if (!xml.trim()) {
        throw new Error(
          pickLocale(
            lang,
            'The selected .prfpset file is empty.',
            'O arquivo .prfpset selecionado está vazio.',
          ),
        );
      }
      const parsedPresets = parsePrfpsetXml(xml, file);
      if (parsedPresets.length === 0) {
        throw new Error(
          pickLocale(
            lang,
            'No valid presets found in the selected .prfpset file.',
            'Nenhum preset válido encontrado no arquivo .prfpset selecionado.',
          ),
        );
      }
      const config = backend.cfg.addPrfpsetPath(file);
      const cachedIndex = backend.cfg.getCachedLibraryIndex();
      set({
        config,
        premiereEffectPresets: loadAllPremierePresets(
          collectExtraPrfpsetPaths(config, cachedIndex),
        ),
        effectsStatusNote: pickLocale(
          lang,
          `File imported: ${file} (${parsedPresets.length} preset(s)).`,
          `Arquivo importado: ${file} (${parsedPresets.length} preset(s)).`,
        ),
        effectsError: null,
        errorMessage: null,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ effectsError: msg, errorMessage: msg });
    }
  },

  registerClipEffectsSync: () => {
    const token = Symbol('clip-effects-sync');
    const wasEmpty = clipEffectsSyncSubscribers.size === 0;
    clipEffectsSyncSubscribers.add(token);

    if (wasEmpty && isRunningInCep()) {
      void get().refreshClipEffects();
      if (!clipEffectsSyncTimer) {
        clipEffectsSyncTimer = globalThis.setInterval(() => {
          if (typeof document !== 'undefined' && document.hidden) return;
          const st = get();
          if (st.effectsInteractionDepth > 0 || st.applyingEffects || st.previewingCurveSegment) {
            return;
          }
          void st.refreshClipEffects({ fromPoll: true });
        }, 600);
      }
    }

    return () => {
      clipEffectsSyncSubscribers.delete(token);
      if (clipEffectsSyncSubscribers.size === 0 && clipEffectsSyncTimer) {
        globalThis.clearInterval(clipEffectsSyncTimer);
        clipEffectsSyncTimer = null;
      }
    };
  },

  refreshEtiquetteState: async () => {
    if (!isRunningInCep()) return;
    try {
      const state = await hostApi.getEtiquetteState();
      set({ etiquetteState: state, etiquetteError: null });
    } catch (err) {
      set({ etiquetteError: err instanceof Error ? err.message : String(err) });
    }
  },

  updateEtiquettePrefs: (patch) => {
    const next: EtiquettePrefs = { ...get().etiquettePrefs, ...patch };
    const backend = getBackend();
    if (backend) {
      try {
        const saved = backend.cfg.saveEtiquettePrefs(next);
        set({ etiquettePrefs: saved });
        return;
      } catch {
        // Fallback in-memory
      }
    }
    set({ etiquettePrefs: next });
  },

  runEtiquetteLeveling: async (trackIndices, advancedOpts) => {
    if (get().etiquetteRunning) return;
    const lang = get().config.language;
    const prefs = get().etiquettePrefs;
    if (!isNodeAvailable()) {
      set({
        etiquetteError: pickLocale(
          lang,
          'Audio leveling requires the Premiere Pro CEP Node runtime (unavailable in browser preview).',
          'O nivelamento de áudio requer o runtime Node do CEP no Premiere Pro.',
        ),
      });
      return;
    }

    let st = get().etiquetteState;
    if (isRunningInCep()) {
      try {
        st = await hostApi.getEtiquetteState();
        set({ etiquetteState: st, etiquetteError: null });
      } catch (err) {
        set({ etiquetteError: err instanceof Error ? err.message : String(err) });
        return;
      }
    }
    if (!st || !st.hasSequence) {
      set({
        etiquetteError: pickLocale(
          lang,
          'Open an active sequence in Premiere Pro before using Etiquette.',
          'Abra uma sequência ativa no Premiere Pro antes de usar o Etiquette.',
        ),
      });
      return;
    }
    if (prefs.scope === 'selection' && (st.selectedAudioClips ?? 0) <= 0) {
      set({
        etiquetteError: pickLocale(
          lang,
          'Select one or more audio clips on the Premiere timeline before applying.',
          'Selecione um ou mais clipes de áudio na timeline do Premiere antes de aplicar.',
        ),
      });
      return;
    }
    if (prefs.scope === 'track' && (!trackIndices || trackIndices.length === 0)) {
      set({
        etiquetteError: pickLocale(
          lang,
          'Select at least one audio track to level.',
          'Selecione pelo menos uma trilha de áudio para nivelar.',
        ),
      });
      return;
    }
    if (prefs.mode === 'track' && (prefs.destIndex === null || prefs.destIndex === undefined)) {
      set({
        etiquetteError: pickLocale(
          lang,
          'Choose a target track before applying in Specific track mode.',
          'Escolha uma trilha destino antes de aplicar no modo Trilha Específica.',
        ),
      });
      return;
    }

    const cancelToken: EtiquetteCancelToken = { cancelled: false };
    activeEtiquetteCancelToken = cancelToken;
    set({
      etiquetteRunning: true,
      etiquetteError: null,
      etiquetteProgress: {
        stage: 'planning',
        percent: 2,
        detail: pickLocale(lang, 'Preparing Etiquette...', 'Preparando Etiquette...'),
      },
    });

    try {
      const summary = await runEtiquettePipeline({
        projectPath: st.projectPath,
        sequenceName: st.sequenceName,
        scope: prefs.scope,
        trackIndices,
        mode: prefs.mode,
        merge: prefs.merge,
        destIndex: prefs.destIndex,
        dspOptions: {
          targetDb: prefs.targetDb,
          peakDb: prefs.peakDb,
          noiseDb: prefs.noiseDb,
          highpassHz: prefs.highpassHz,
          gainLimitDb: prefs.gainLimitDb,
          downDbPerSec: prefs.downDbPerSec,
          riseSec: prefs.riseSec,
          ...advancedOpts,
        },
        language: lang,
        cancelToken,
        onProgress: (ev) => set({ etiquetteProgress: ev }),
        host: {
          planTargets: (payload) => hostApi.planEtiquetteTargets(payload),
          renderTracks: (payload) => hostApi.renderEtiquetteTracks(payload),
          placeLeveled: (payload) => hostApi.placeEtiquetteLeveled(payload),
        },
      });
      set({
        etiquetteRunning: false,
        etiquetteProgress: null,
        etiquetteSummary: summary,
        etiquetteError: null,
        statusMessage: pickLocale(
          lang,
          `Etiquette: ${summary.processedCount} segment(s) leveled on ${summary.destTrackName}.`,
          `Etiquette: ${summary.processedCount} trecho(s) nivelado(s) em ${summary.destTrackName}.`,
        ),
      });
      await get().refreshEtiquetteState();
    } catch (err) {
      const msg =
        err instanceof EtiquetteCancelledError
          ? err.message
          : err instanceof Error
            ? err.message
            : String(err);
      set({
        etiquetteRunning: false,
        etiquetteProgress: null,
        etiquetteError: msg,
      });
    } finally {
      if (activeEtiquetteCancelToken === cancelToken) {
        activeEtiquetteCancelToken = null;
      }
    }
  },

  cancelEtiquetteLeveling: () => {
    if (activeEtiquetteCancelToken) {
      activeEtiquetteCancelToken.cancelled = true;
    }
  },

  openEtiquetteOutputFolder: (dir) => {
    const target =
      dir ||
      get().etiquetteSummary?.outputDir ||
      resolveEtiquetteOutputDir(
        get().etiquetteState?.projectPath,
        get().etiquetteState?.sequenceName,
      );
    if (target) {
      openDirectoryInExplorer(target);
    }
  },

  refreshFolioWorkspace: async (opts) => {
    const scope = opts?.scope ?? get().folioScope;
    let projectState = get().folioProjectState;
    if (isRunningInCep()) {
      try {
        projectState = await hostApi.getFolioProjectState();
      } catch {
        // Keep last known projectState
      }
    }

    if (!isNodeAvailable()) {
      set({ folioScope: scope, folioProjectState: projectState });
      return;
    }

    const resolved = resolveFolioNotebookDir(
      scope,
      projectState?.projectPath,
      projectState?.projectName,
    );
    if (resolved.unsavedProject || !resolved.dir) {
      set({
        folioScope: scope,
        folioProjectState: projectState,
        folioUnsavedProject: true,
        folioNotebookDir: null,
        folioNotes: [],
        folioActiveNote: null,
      });
      return;
    }

    try {
      const notes = listFolioNotes(resolved.dir);
      const prevActiveFile = opts?.preserveActive !== false ? get().folioActiveNote?.file : undefined;
      const targetFile =
        prevActiveFile && notes.some((n) => n.file === prevActiveFile)
          ? prevActiveFile
          : notes[0]?.file;
      const activeNote = targetFile ? readFolioNoteFile(resolved.dir, targetFile) : null;
      set({
        folioScope: scope,
        folioProjectState: projectState,
        folioUnsavedProject: false,
        folioNotebookDir: resolved.dir,
        folioNotes: notes,
        folioActiveNote: activeNote,
        folioError: null,
      });
    } catch (err) {
      set({ folioError: err instanceof Error ? err.message : String(err) });
    }
  },

  setFolioScope: async (scope) => {
    set({ folioScope: scope });
    await get().refreshFolioWorkspace({ scope, preserveActive: false });
  },

  selectFolioNote: (file) => {
    const dir = get().folioNotebookDir;
    if (!dir || !isNodeAvailable()) return;
    try {
      const note = readFolioNoteFile(dir, file);
      set({ folioActiveNote: note, folioError: null });
    } catch (err) {
      set({ folioError: err instanceof Error ? err.message : String(err) });
    }
  },

  createFolioNote: (title) => {
    const dir = get().folioNotebookDir;
    if (!dir || !isNodeAvailable()) return null;
    try {
      const resolvedTitle = title ?? pickLocale(get().config.language, 'Untitled', 'Sem título');
      const created = createFolioNoteFile(dir, resolvedTitle);
      const notes = listFolioNotes(dir);
      set({ folioNotes: notes, folioActiveNote: created, folioError: null });
      return created;
    } catch (err) {
      set({ folioError: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  saveFolioActiveNote: (markdown, opts) => {
    const dir = get().folioNotebookDir;
    const active = get().folioActiveNote;
    if (!dir || !active || !isNodeAvailable()) return null;
    try {
      const res = saveFolioNoteFile(dir, active.file, markdown, active.mtimeMs, opts);
      const notes = listFolioNotes(dir);
      set({
        folioNotes: notes,
        folioActiveNote: res.note,
        folioError: null,
        ...(res.conflictBackupFile
          ? {
              folioStatus: pickLocale(
                get().config.language,
                `Conflict saved to: ${res.conflictBackupFile}`,
                `Conflito salvo em: ${res.conflictBackupFile}`,
              ),
            }
          : {}),
      });
      return { conflictBackupFile: res.conflictBackupFile };
    } catch (err) {
      set({ folioError: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  renameFolioNote: (oldFile, newTitle) => {
    const dir = get().folioNotebookDir;
    if (!dir || !isNodeAvailable()) return;
    try {
      const renamed = renameFolioNoteFile(dir, oldFile, newTitle);
      const notes = listFolioNotes(dir);
      set({ folioNotes: notes, folioActiveNote: renamed, folioError: null });
    } catch (err) {
      set({ folioError: err instanceof Error ? err.message : String(err) });
    }
  },

  trashFolioNote: (file) => {
    const dir = get().folioNotebookDir;
    if (!dir || !isNodeAvailable()) return;
    try {
      const title = get().folioNotes.find((n) => n.file === file)?.title || file;
      const trashed = trashFolioNoteFile(dir, file);
      const notes = listFolioNotes(dir);
      const nextActive =
        get().folioActiveNote?.file === file
          ? notes[0]
            ? readFolioNoteFile(dir, notes[0].file)
            : null
          : get().folioActiveNote;
      set({
        folioNotes: notes,
        folioActiveNote: nextActive,
        folioTrashToast: {
          trashedName: trashed.trashedName,
          originalFile: trashed.originalFile,
          dir,
          title,
        },
        folioError: null,
      });
    } catch (err) {
      set({ folioError: err instanceof Error ? err.message : String(err) });
    }
  },

  undoFolioTrash: () => {
    const toast = get().folioTrashToast;
    if (!toast || !isNodeAvailable()) return;
    try {
      const restored = restoreFolioNoteFile(toast.dir, toast.trashedName, toast.originalFile);
      const notes = listFolioNotes(toast.dir);
      set({
        folioNotes: notes,
        folioActiveNote: restored,
        folioTrashToast: null,
        folioError: null,
      });
    } catch (err) {
      set({ folioError: err instanceof Error ? err.message : String(err), folioTrashToast: null });
    }
  },

  dismissFolioTrashToast: () => set({ folioTrashToast: null }),

  toggleFolioTask: (file, line, checked) => {
    const dir = get().folioNotebookDir;
    if (!dir || !isNodeAvailable()) return;
    try {
      const updated = toggleFolioTaskInFile(dir, file, line, checked);
      const notes = listFolioNotes(dir);
      const isActive = get().folioActiveNote?.file === file;
      set({
        folioNotes: notes,
        ...(isActive ? { folioActiveNote: updated } : {}),
        folioError: null,
      });
    } catch (err) {
      set({ folioError: err instanceof Error ? err.message : String(err) });
    }
  },

  importFolioNotesFromDialog: async () => {
    const dir = get().folioNotebookDir;
    const lang = get().config.language;
    if (!dir) {
      set({
        folioError: pickLocale(
          lang,
          'Folio directory unavailable.',
          'Diretório do Folio não disponível.',
        ),
      });
      return;
    }
    if (!isNodeAvailable()) {
      set({
        folioError: pickLocale(
          lang,
          'Local import unavailable outside CEP/Node environment.',
          'Importação local indisponível fora do ambiente CEP/Node.',
        ),
      });
      return;
    }
    try {
      const picked = await pickLocalFilesDialogAsync({
        title: pickLocale(lang, 'Import Markdown notes (.md)', 'Importar notas Markdown (.md)'),
        fileTypes: ['md'],
        allowMultiple: true,
      });
      const files = picked.map(normalizeLocalFilePath).filter(Boolean);
      if (files.length === 0) return;
      const imported = importFolioMarkdownFiles(dir, files);
      const notes = listFolioNotes(dir);
      set({
        folioNotes: notes,
        ...(imported[0] ? { folioActiveNote: imported[0] } : {}),
        folioStatus: pickLocale(
          lang,
          `${imported.length} note(s) imported.`,
          `${imported.length} nota(s) importada(s).`,
        ),
        folioError: null,
      });
    } catch (err) {
      set({ folioError: err instanceof Error ? err.message : String(err) });
    }
  },

  importFolioImageFromDialog: async () => {
    const dir = get().folioNotebookDir;
    const lang = get().config.language;
    if (!dir) {
      set({
        folioError: pickLocale(
          lang,
          'Folio directory unavailable.',
          'Diretório do Folio não disponível.',
        ),
      });
      return null;
    }
    if (!isNodeAvailable()) {
      set({
        folioError: pickLocale(
          lang,
          'Image import unavailable outside CEP/Node environment.',
          'Importação de imagem indisponível fora do ambiente CEP/Node.',
        ),
      });
      return null;
    }
    try {
      const picked = await pickLocalFilesDialogAsync({
        title: pickLocale(lang, 'Insert image into Folio', 'Inserir imagem no Folio'),
        fileTypes: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'],
        allowMultiple: false,
      });
      const files = picked.map(normalizeLocalFilePath).filter(Boolean);
      if (files.length === 0) return null;
      return get().importFolioImageFromUrlOrFile(files[0]);
    } catch (err) {
      set({ folioError: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  importFolioImageFromUrlOrFile: async (src, slug) => {
    const dir = get().folioNotebookDir;
    if (!dir || !isNodeAvailable()) return null;
    try {
      const saved = await importFolioImageFromUrlOrData(dir, src, slug);
      return saved.relativePath;
    } catch (err) {
      set({ folioError: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  openFolioFolderInExplorer: () => {
    const dir = get().folioNotebookDir;
    if (dir) openDirectoryInExplorer(dir);
  },

  listFolioSequences: async () => {
    if (!isRunningInCep()) return get().folioSequences;
    try {
      const seqs = await hostApi.listFolioSequences();
      set({ folioSequences: seqs });
      return seqs;
    } catch {
      return get().folioSequences;
    }
  },

  getFolioPlayheadForChip: async () => {
    if (!isRunningInCep()) return null;
    try {
      return await hostApi.getFolioPlayhead();
    } catch (err) {
      set({ folioError: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  jumpToFolioChip: async (chip) => {
    if (!isRunningInCep()) return false;
    try {
      const res = await hostApi.goToFolioLocation(chip);
      if (res.relinked) {
        set({
          folioStatus: pickLocale(
            get().config.language,
            `Chip automatically relinked to sequence "${res.name}".`,
            `Chip religado automaticamente à sequência "${res.name}".`,
          ),
        });
      }
      return true;
    } catch (err) {
      set({ folioError: err instanceof Error ? err.message : String(err) });
      return false;
    }
  },


  setValetEditMode: (enabled) => set({ valetEditMode: enabled }),

  loadValetProfiles: () => {
    const store = getValetStore();
    if (!store) return;
    try {
      const profiles = store.loadProfiles();
      const cfgActive = get().config.activeValetProfileId;
      const currentActive = get().activeValetProfileId;
      const activeId =
        profiles.find((p) => p.id === currentActive)?.id ??
        profiles.find((p) => p.id === cfgActive)?.id ??
        profiles[0]?.id ??
        'default';
      set({ valetProfiles: profiles, activeValetProfileId: activeId, valetError: null, valetWarning: null });
    } catch (err) {
      set({ valetError: err instanceof Error ? err.message : String(err), valetWarning: null });
    }
  },

  clearValetFeedback: () => set({ valetError: null, valetWarning: null, valetStatus: null }),

  setActiveValetProfile: (profileId) => {
    const found = get().valetProfiles.find((p) => p.id === profileId);
    if (!found) return;
    set({ activeValetProfileId: found.id, valetError: null, valetWarning: null });
    get().updateConfig({ activeValetProfileId: found.id });
  },

  createValetProfile: (name, opts) => {
    const store = getValetStore();
    const lang = get().config.language;
    if (!store) {
      set({
        valetError: pickLocale(
          lang,
          'Valet local storage unavailable in this environment.',
          'Armazenamento local do Valet indisponível neste ambiente.',
        ),
        valetStatus: null,
        valetWarning: null,
      });
      return null;
    }
    try {
      const created = store.createProfile(name, opts);
      const profiles = store.loadProfiles();
      set({
        valetProfiles: profiles,
        activeValetProfileId: created.id,
        valetStatus: pickLocale(
          lang,
          `Valet profile "${created.name}" created.`,
          `Perfil Valet "${created.name}" criado.`,
        ),
        valetError: null,
        valetWarning: null,
      });
      get().updateConfig({ activeValetProfileId: created.id });
      return created;
    } catch (err) {
      set({
        valetError: err instanceof Error ? err.message : String(err),
        valetStatus: null,
        valetWarning: null,
      });
      return null;
    }
  },

  deleteValetProfile: (profileId) => {
    const store = getValetStore();
    const lang = get().config.language;
    if (!store) {
      set({
        valetError: pickLocale(
          lang,
          'Valet local storage unavailable in this environment.',
          'Armazenamento local do Valet indisponível neste ambiente.',
        ),
        valetStatus: null,
        valetWarning: null,
      });
      return;
    }
    try {
      const profiles = store.deleteProfile(profileId);
      const nextActive =
        profiles.find((p) => p.id === get().activeValetProfileId)?.id ?? profiles[0]?.id ?? 'default';
      set({
        valetProfiles: profiles,
        activeValetProfileId: nextActive,
        valetStatus: pickLocale(lang, 'Valet profile deleted.', 'Perfil Valet excluído.'),
        valetError: null,
        valetWarning: null,
      });
      get().updateConfig({ activeValetProfileId: nextActive });
    } catch (err) {
      set({
        valetError: err instanceof Error ? err.message : String(err),
        valetStatus: null,
        valetWarning: null,
      });
    }
  },

  setValetProfileColumns: (profileId, columns) => {
    const store = getValetStore();
    const lang = get().config.language;
    if (!store) {
      set({
        valetError: pickLocale(
          lang,
          'Valet local storage unavailable in this environment.',
          'Armazenamento local do Valet indisponível neste ambiente.',
        ),
        valetStatus: null,
        valetWarning: null,
      });
      return;
    }
    const existing = get().valetProfiles.find((p) => p.id === profileId);
    if (!existing) {
      set({
        valetError: pickLocale(
          lang,
          `Valet profile not found: ${profileId}`,
          `Perfil do Valet não encontrado: ${profileId}`,
        ),
        valetWarning: null,
      });
      return;
    }
    try {
      store.upsertProfile({ ...existing, columns });
      set({ valetProfiles: store.loadProfiles(), valetError: null, valetWarning: null });
    } catch (err) {
      set({ valetError: err instanceof Error ? err.message : String(err), valetWarning: null });
    }
  },

  upsertValetButton: (button) => {
    const store = getValetStore();
    const lang = get().config.language;
    if (!store) {
      set({
        valetError: pickLocale(
          lang,
          'Valet local storage unavailable in this environment.',
          'Armazenamento local do Valet indisponível neste ambiente.',
        ),
        valetStatus: null,
        valetWarning: null,
      });
      return false;
    }
    try {
      const profileId = get().activeValetProfileId || get().valetProfiles[0]?.id || 'default';
      store.upsertButton(profileId, button);
      set({
        valetProfiles: store.loadProfiles(),
        valetStatus: pickLocale(
          lang,
          `Button "${button.normal.label || button.normal.iconValue}" saved.`,
          `Botão "${button.normal.label || button.normal.iconValue}" salvo.`,
        ),
        valetError: null,
        valetWarning: null,
      });
      return true;
    } catch (err) {
      set({
        valetError: err instanceof Error ? err.message : String(err),
        valetStatus: null,
        valetWarning: null,
      });
      return false;
    }
  },

  removeValetButton: (buttonId) => {
    const store = getValetStore();
    const lang = get().config.language;
    if (!store) {
      set({
        valetError: pickLocale(
          lang,
          'Valet local storage unavailable in this environment.',
          'Armazenamento local do Valet indisponível neste ambiente.',
        ),
        valetStatus: null,
        valetWarning: null,
      });
      return;
    }
    try {
      const profileId = get().activeValetProfileId || get().valetProfiles[0]?.id;
      if (!profileId) {
        set({
          valetError: pickLocale(
            lang,
            'No active Valet profile selected.',
            'Nenhum perfil do Valet ativo selecionado.',
          ),
          valetWarning: null,
        });
        return;
      }
      store.removeButton(profileId, buttonId);
      set({
        valetProfiles: store.loadProfiles(),
        valetStatus: pickLocale(
          lang,
          'Button removed from Valet profile.',
          'Botão removido do perfil Valet.',
        ),
        valetError: null,
        valetWarning: null,
      });
    } catch (err) {
      set({ valetError: err instanceof Error ? err.message : String(err), valetWarning: null });
    }
  },

  reorderValetButtons: (orderedIds) => {
    const store = getValetStore();
    const lang = get().config.language;
    if (!store) {
      set({
        valetError: pickLocale(
          lang,
          'Valet local storage unavailable in this environment.',
          'Armazenamento local do Valet indisponível neste ambiente.',
        ),
        valetWarning: null,
      });
      return;
    }
    try {
      const profileId = get().activeValetProfileId || get().valetProfiles[0]?.id;
      if (!profileId) {
        set({
          valetError: pickLocale(
            lang,
            'No active Valet profile selected.',
            'Nenhum perfil do Valet ativo selecionado.',
          ),
          valetWarning: null,
        });
        return;
      }
      store.reorderButtons(profileId, orderedIds);
      set({ valetProfiles: store.loadProfiles(), valetError: null, valetWarning: null });
    } catch (err) {
      set({ valetError: err instanceof Error ? err.message : String(err), valetWarning: null });
    }
  },

  importValetProfileFromFile: async (filePath, rawJsonOverride) => {
    const lang = get().config.language;
    try {
      let rawJson = '';
      if (typeof rawJsonOverride === 'string') {
        rawJson = rawJsonOverride.replace(/^\uFEFF/, '');
        if (!rawJson.trim()) {
          throw new Error(
            pickLocale(lang, 'Valet profile JSON is empty.', 'JSON do perfil Valet vazio.'),
          );
        }
        try {
          JSON.parse(rawJson);
        } catch {
          throw new Error(
            pickLocale(
              lang,
              'Valet profile JSON is malformed.',
              'JSON do perfil Valet malformado.',
            ),
          );
        }
      }

      const store = getValetStore();
      if (!store) {
        throw new Error(
          pickLocale(
            lang,
            'Valet local storage unavailable in this environment.',
            'Armazenamento local do Valet indisponível neste ambiente.',
          ),
        );
      }

      if (typeof rawJsonOverride !== 'string') {
        let chosen = filePath ? normalizeLocalFilePath(filePath) : '';
        if (!chosen) {
          const picked = await pickLocalFilesDialogAsync({
            title: pickLocale(lang, 'Import Valet Profile (.json)', 'Importar Perfil Valet (.json)'),
            fileTypes: ['json'],
            allowMultiple: false,
          });
          chosen = picked[0] ? normalizeLocalFilePath(picked[0]) : '';
        }
        if (!chosen) return;
        const fs = getNodeModule('fs');
        rawJson = fs.readFileSync(chosen, 'utf8').replace(/^\uFEFF/, '');
        if (!rawJson.trim()) {
          throw new Error(
            pickLocale(lang, 'Valet profile JSON is empty.', 'JSON do perfil Valet vazio.'),
          );
        }
        try {
          JSON.parse(rawJson);
        } catch {
          throw new Error(
            pickLocale(
              lang,
              'Valet profile JSON is malformed.',
              'JSON do perfil Valet malformado.',
            ),
          );
        }
      }

      const imported = store.importProfileJson(rawJson);
      set({
        valetProfiles: store.loadProfiles(),
        activeValetProfileId: imported.id,
        valetStatus: pickLocale(
          lang,
          `Profile "${imported.name}" imported.`,
          `Perfil "${imported.name}" importado.`,
        ),
        valetError: null,
        valetWarning: null,
      });
      get().updateConfig({ activeValetProfileId: imported.id });
    } catch (err) {
      set({
        valetError: err instanceof Error ? err.message : String(err),
        valetStatus: null,
        valetWarning: null,
      });
    }
  },

  exportValetProfileToFile: (profileId, outPath) => {
    const store = getValetStore();
    const lang = get().config.language;
    if (!store) {
      set({
        valetError: pickLocale(
          lang,
          'Valet local storage unavailable in this environment.',
          'Armazenamento local do Valet indisponível neste ambiente.',
        ),
        valetStatus: null,
        valetWarning: null,
      });
      return null;
    }
    try {
      const json = store.exportProfileJson(profileId);
      const fs = getNodeModule('fs');
      const pathMod = getNodeModule('path');
      const safeStem = profileId.replace(/[^a-zA-Z0-9._-]+/g, '-') || 'valet-profile';
      const resolved = resolveProfileExportTarget(
        outPath,
        pickLocale(lang, 'Export Valet Profile (.json)', 'Exportar Perfil Valet (.json)'),
        store.dataDir,
        `${safeStem}.valet.json`,
      );
      if (resolved.cancelled || !resolved.path) {
        set({ valetError: null, valetWarning: null });
        return null;
      }
      fs.mkdirSync(pathMod.dirname(resolved.path), { recursive: true });
      writeAtomicUtf8(resolved.path, json);
      set({
        valetStatus: pickLocale(
          lang,
          `Profile exported to ${resolved.path}`,
          `Perfil exportado em ${resolved.path}`,
        ),
        valetError: null,
        valetWarning: null,
      });
      return resolved.path;
    } catch (err) {
      set({
        valetError: err instanceof Error ? err.message : String(err),
        valetStatus: null,
        valetWarning: null,
      });
      return null;
    }
  },

  openValetSlotEditor: (opts) =>
    set({
      valetEditorOpen: true,
      valetEditingButton: opts?.button ?? null,
      valetPrefillSlot: opts?.prefillSlot ?? null,
    }),

  closeValetSlotEditor: () =>
    set({
      valetEditorOpen: false,
      valetEditingButton: null,
      valetPrefillSlot: null,
    }),

  captureSequenceFrameDataUrl: async (stepFrames) => {
    try {
      return await hostApi.captureSequenceFramePreview(
        typeof stepFrames === 'number' ? { stepFrames } : undefined,
      );
    } catch (err) {
      return {
        ok: false,
        errorCode: 'CAPTURE_ERROR',
        message: err instanceof Error ? err.message : String(err),
      };
    }
  },

  runValetSlotAction: async (action, slotLabel) => {
    const lang = get().config.language;
    const placement = get().config.valetInsertPlacement ?? 'above-selection';
    const dataDir = getBackend()?.cfg.dataDir || getDefaultDataDir();
    const cacheDir = getBackend()?.cfg.getCacheDir() || `${dataDir}/cache`;
    set({ valetBusy: true, valetError: null });
    try {
      if (action.kind === 'tool') {
        if (action.toolId === 'adj-layer' || action.toolId === 'solid') {
          const snap = await hostApi.getSequenceSnapshotInfo();
          if (!snap.hasSequence) {
            throw new Error(
              pickLocale(
                lang,
                'Open an active sequence in Premiere Pro.',
                'Abra uma sequência ativa no Premiere Pro.',
              ),
            );
          }
          const syntheticPrprojPath = ensureSyntheticMediaPrprojFile(cacheDir, {
            kind: action.toolId === 'adj-layer' ? 'adjustment' : 'solid',
            width: snap.width || 1920,
            height: snap.height || 1080,
            frameRate: snap.frameRate || 30,
            pixelAspectRatio: {
              num: snap.pixelAspectNum || 1,
              den: snap.pixelAspectDen || 1,
            },
            colorHex: action.colorHex || '#000000',
            name:
              slotLabel ||
              (action.toolId === 'adj-layer'
                ? pickLocale(lang, 'Adjustment Layer', 'Camada de Ajuste')
                : pickLocale(lang, 'Solid', 'Sólido')),
          });
          const res = await hostApi.executeValetTool({
            toolId: action.toolId,
            variant: action.variant,
            placement,
            syntheticPrprojPath,
            colorHex: action.colorHex,
            itemName: slotLabel,
          });
          if (!res.ok) {
            throw new Error(
              res.message ||
                pickLocale(
                  lang,
                  'Failed to insert synthetic media.',
                  'Falha ao inserir mídia sintética.',
                ),
            );
          }
        } else if (action.toolId === 'freeze-frame') {
          const snap = await hostApi.getSequenceSnapshotInfo();
          if (!snap.hasSequence) {
            throw new Error(
              pickLocale(
                lang,
                'Open an active sequence in Premiere Pro.',
                'Abra uma sequência ativa no Premiere Pro.',
              ),
            );
          }
          const outputPath = resolvePortableFreezePngPath(snap.projectPath || '', cacheDir);
          const res = await hostApi.executeValetTool({
            toolId: 'freeze-frame',
            variant: action.variant ?? 'default',
            placement,
            outputPath,
          });
          if (!res.ok) {
            throw new Error(
              res.message || pickLocale(lang, 'Failed to freeze frame.', 'Falha ao congelar frame.'),
            );
          }
          if (action.variant === 'shift' && res.data?.pngPath) {
            const clipCopy = await copyPngToClipboard(String(res.data.pngPath));
            if (!clipCopy.ok) {
              throw new Error(
                clipCopy.error ||
                  pickLocale(
                    lang,
                    'Failed to copy frozen frame.',
                    'Falha ao copiar frame congelado.',
                  ),
              );
            }
            set({
              valetStatus: pickLocale(
                lang,
                'Frame copied to clipboard.',
                'Frame copiado para a área de transferência.',
              ),
            });
          }
        } else if (action.toolId === 'paste-image') {
          const snap = await hostApi.getSequenceSnapshotInfo();
          if (!snap.hasSequence) {
            throw new Error(
              pickLocale(
                lang,
                'Open an active sequence in Premiere Pro.',
                'Abra uma sequência ativa no Premiere Pro.',
              ),
            );
          }
          const clipRead = await readClipboardImageToPng(snap.projectPath || '', cacheDir);
          if (!clipRead.ok || !clipRead.pngPath) {
            throw new Error(
              clipRead.error ||
                pickLocale(
                  lang,
                  'No image found in clipboard.',
                  'Nenhuma imagem encontrada na área de transferência.',
                ),
            );
          }
          const res = await hostApi.executeValetTool({
            toolId: 'paste-image',
            placement,
            pngPath: clipRead.pngPath,
          });
          if (!res.ok) {
            throw new Error(
              res.message || pickLocale(lang, 'Failed to paste image.', 'Falha ao colar imagem.'),
            );
          }
        } else if (action.toolId === 'text-mogrt') {
          const configuredMogrtPath = get().config.valetTextMogrtPath || '';
          const mogrtPath = isNodeAvailable()
            ? resolveDefaultTextMogrtPath(configuredMogrtPath) || ''
            : configuredMogrtPath;
          const res = await hostApi.executeValetTool({
            toolId: 'text-mogrt',
            variant: action.variant,
            placement,
            mogrtPath,
          });
          if (!res.ok) {
            throw new Error(
              res.message ||
                pickLocale(
                  lang,
                  'Configure the text MOGRT in Settings.',
                  'Configure o MOGRT de texto em Configurações.',
                ),
            );
          }
        } else if (action.toolId === 'stagger-clips') {
          const res = await hostApi.executeValetTool({
            toolId: 'stagger-clips',
            variant: action.variant,
            frames: action.frames ?? get().config.valetStaggerFrames ?? 3,
          });
          if (!res.ok) {
            throw new Error(
              res.message ||
                pickLocale(lang, 'Failed to stagger clips.', 'Falha ao escalonar clipes.'),
            );
          }
        } else if (action.toolId === 'marker') {
          const res = await hostApi.executeValetTool({
            toolId: 'marker',
            variant: action.variant,
            colorIndex: 0,
            markerName: slotLabel || undefined,
          });
          if (!res.ok) {
            throw new Error(
              res.message ||
                pickLocale(lang, 'Failed to create marker.', 'Falha ao criar marcador.'),
            );
          }
        } else {
          const res = await hostApi.executeValetTool({
            toolId: action.toolId,
            variant: action.variant,
            placement,
            frames: action.frames,
            colorHex: action.colorHex,
          });
          if (!res.ok) {
            throw new Error(
              res.message ||
                pickLocale(lang, `Failed in ${action.toolId}.`, `Falha em ${action.toolId}.`),
            );
          }
        }
        void get().refreshClipEffects();
        void get().refreshAnimatedProperties();
      } else if (action.kind === 'effect') {
        await get().applyInstalledEffect(
          action.effectName,
          action.isAudio ? 'audioEffect' : 'videoEffect',
        );
      } else if (action.kind === 'prfpset') {
        const lowerPath = action.presetPath.toLowerCase();
        const found = get().premiereEffectPresets.find(
          (p) =>
            p.id === action.presetId ||
            (p.sourceFile && p.sourceFile.toLowerCase() === lowerPath) ||
            p.name.toLowerCase() === action.presetName.toLowerCase(),
        );
        if (!found) {
          throw new Error(
            pickLocale(
              lang,
              `.prfpset preset not found: ${action.presetName}`,
              `Preset .prfpset não encontrado: ${action.presetName}`,
            ),
          );
        }
        const edge = get().transitionEdge;
        const effectsBusy = applyEffectsInFlight || get().applyingEffects;
        await executeGuardedEffectsApply(set, get, () =>
          applyEffectStackWithReport(
            get,
            found.name,
            {
              components: found.components,
              ...(edge !== 'auto' ? { transitionEdge: edge } : {}),
              ...(action.curveMode === 'exact' ? { exactCurve: true } : {}),
            },
            found,
          ),
        );
        // the guarded runner reports failures through errorMessage (it clears it first, unless it skipped because busy)
        if (!effectsBusy && get().errorMessage) throw new Error(get().errorMessage as string);
      } else if (action.kind === 'plate') {
        const found = get().albertEffectPresets.find((p) => p.id === action.plateId);
        if (!found) {
          throw new Error(
            pickLocale(lang, `Plate not found: ${action.plateId}`, `Plate não encontrado: ${action.plateId}`),
          );
        }
        await get().applyEffectStackPreset(found);
      } else if (action.kind === 'mogrt') {
        const lowerPath = action.assetPath.toLowerCase();
        const foundItem = get().items.find((it) => it.path.toLowerCase() === lowerPath);
        const pathMod = getNodeModule('path');
        const fileName = pathMod.basename(action.assetPath);
        const assetItem: AssetItem = foundItem ?? {
          id: `valet-mogrt-${action.assetPath}`,
          name: slotLabel || pathMod.basename(action.assetPath, '.mogrt'),
          fileName,
          ext: pathMod.extname(action.assetPath) || '.mogrt',
          kind: 'mogrt',
          path: action.assetPath,
          rootId: 'valet',
          folderPath: pathMod.dirname(action.assetPath),
          relativeFolder: '',
          sizeBytes: 0,
          mtimeMs: 0,
          durationSeconds: action.durationSec,
        };
        await get().insertAsset(assetItem);
      } else if (action.kind === 'tray') {
        let trayItem = get().traysItems.find((t) => t.id === action.trayId);
        if (!trayItem) {
          const ts = getTrayStore();
          if (ts) {
            for (const sc of ['general', 'project'] as TrayScope[]) {
              const profs = ts.listProfiles(sc, get().traysProjectPath, get().traysProjectName);
              for (const pr of profs) {
                const hit = pr.items.find((it) => it.id === action.trayId);
                if (hit) {
                  trayItem = hit;
                  break;
                }
              }
              if (trayItem) break;
            }
          }
        }
        if (!trayItem) {
          throw new Error(
            pickLocale(lang, `Tray not found: ${action.trayId}`, `Tray não encontrado: ${action.trayId}`),
          );
        }
        await get().insertTrayItem(trayItem, action.mode ? { action: action.mode } : undefined);
        const trayErr = get().traysError;
        if (trayErr) {
          throw new Error(trayErr);
        }
      }

      if (slotLabel) {
        set((s) => ({
          valetStatus:
            s.valetStatus ||
            pickLocale(s.config.language, `${slotLabel} executed.`, `${slotLabel} executado.`),
        }));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ valetError: msg, errorMessage: msg });
    } finally {
      set({ valetBusy: false });
    }
  },

  refreshTrays: async (opts) => {
    const store = getTrayStore();
    if (!store) return;
    const scope = opts?.scope ?? get().traysScope;
    const preserveActive = opts?.preserveActive ?? true;
    try {
      let projectPath = get().traysProjectPath;
      let projectName = get().traysProjectName;
      if (isRunningInCep()) {
        try {
          const snap = await hostApi.getSequenceSnapshotInfo();
          if (snap?.projectPath) {
            projectPath = snap.projectPath;
            const pathMod = getNodeModule('path');
            projectName = pathMod.basename(snap.projectPath, pathMod.extname(snap.projectPath));
          } else if (snap && (snap.hasProject === false || snap.projectPath === null || snap.projectPath === '')) {
            projectPath = null;
            projectName = null;
          }
        } catch {
          // keep last known project path if host query fails
        }
      }
      const profiles = store.listProfiles(scope, projectPath, projectName);
      const currentActive = preserveActive ? get().activeTraysProfileId : '';
      const activeProfile =
        profiles.find((p) => p.id === currentActive) ?? profiles[0] ?? null;
      set({
        traysScope: scope,
        traysProjectPath: projectPath,
        traysProjectName: projectName,
        traysProfiles: profiles,
        activeTraysProfileId: activeProfile?.id ?? '',
        traysItems: activeProfile?.items ?? [],
        traysError: null,
        traysWarning: null,
      });
    } catch (err) {
      set({ traysError: err instanceof Error ? err.message : String(err), traysWarning: null });
    }
  },

  setTraysScope: async (scope) => {
    set({ traysScope: scope });
    await get().refreshTrays({ scope, preserveActive: false });
  },

  setActiveTraysProfile: (profileId) => {
    const found = get().traysProfiles.find((p) => p.id === profileId);
    if (!found) return;
    set({
      activeTraysProfileId: found.id,
      traysItems: found.items,
      traysError: null,
      traysWarning: null,
    });
  },

  createTraysProfile: (name) => {
    const store = getTrayStore();
    const lang = get().config.language;
    if (!store) {
      set({
        traysError: pickLocale(
          lang,
          'Trays local storage unavailable in this environment.',
          'Armazenamento local de Trays indisponível neste ambiente.',
        ),
        traysStatus: null,
        traysWarning: null,
      });
      return null;
    }
    try {
      const { traysScope, traysProjectPath, traysProjectName } = get();
      const created = store.createProfile(traysScope, traysProjectPath, traysProjectName, name);
      const profiles = store.listProfiles(traysScope, traysProjectPath, traysProjectName);
      set({
        traysProfiles: profiles,
        activeTraysProfileId: created.id,
        traysItems: created.items,
        traysStatus: pickLocale(
          lang,
          `Trays profile "${created.name}" created.`,
          `Perfil de Trays "${created.name}" criado.`,
        ),
        traysError: null,
        traysWarning: null,
      });
      return created;
    } catch (err) {
      set({
        traysError: err instanceof Error ? err.message : String(err),
        traysStatus: null,
        traysWarning: null,
      });
      return null;
    }
  },

  deleteTraysProfile: (profileId) => {
    const store = getTrayStore();
    const lang = get().config.language;
    if (!store) {
      set({
        traysError: pickLocale(
          lang,
          'Trays local storage unavailable in this environment.',
          'Armazenamento local de Trays indisponível neste ambiente.',
        ),
        traysStatus: null,
        traysWarning: null,
      });
      return;
    }
    try {
      const { traysScope, traysProjectPath, traysProjectName } = get();
      const profiles = store.deleteProfile(traysScope, traysProjectPath, traysProjectName, profileId);
      const activeProfile =
        profiles.find((p) => p.id === get().activeTraysProfileId) ?? profiles[0] ?? null;
      set({
        traysProfiles: profiles,
        activeTraysProfileId: activeProfile?.id ?? '',
        traysItems: activeProfile?.items ?? [],
        traysStatus: pickLocale(lang, 'Trays profile deleted.', 'Perfil de Trays excluído.'),
        traysError: null,
        traysWarning: null,
      });
    } catch (err) {
      set({
        traysError: err instanceof Error ? err.message : String(err),
        traysStatus: null,
        traysWarning: null,
      });
    }
  },

  captureTrayFromTimeline: async (opts) => {
    const store = getTrayStore();
    const lang = get().config.language;
    if (!store) {
      set({
        traysError: pickLocale(
          lang,
          'Trays local storage unavailable in this environment.',
          'Armazenamento local de Trays indisponível neste ambiente.',
        ),
        traysStatus: null,
        traysWarning: null,
      });
      return null;
    }
    const generatedId =
      opts?.id?.trim() ||
      `tray-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    set({ traysBusy: true, traysError: null, traysWarning: null });
    try {
      const capturePayload = {
        ...(opts ?? {}),
        id: generatedId,
      };
      const res = await hostApi.captureTraySelection(
        capturePayload as NonNullable<Parameters<typeof hostApi.captureTraySelection>[0]>,
      );
      if (!res.ok || !res.capture) {
        throw new Error(
          res.message ||
            pickLocale(
              lang,
              'Failed to capture selection to Tray.',
              'Falha ao capturar seleção para Tray.',
            ),
        );
      }
      const nowIso = new Date().toISOString();
      const resolvedId =
        res.capture.id && res.capture.id !== 'tray-capture' ? res.capture.id : generatedId;
      const item: TrayItem = {
        ...res.capture,
        id: resolvedId,
        createdAt: res.capture.createdAt || nowIso,
        updatedAt: res.capture.updatedAt || nowIso,
      };
      if (item.clips.some((c) => buildTrayComponentsHaveKeyframes(c.effects))) {
        const uxpClips = await inspectActiveSelectionKeyframesViaUxp();
        if (uxpClips.length > 0) {
          enrichTrayItemWithUxpKeyframes(item, uxpClips);
        }
      }
      const { traysScope, traysProjectPath, traysProjectName } = get();
      const profilesBefore =
        get().traysProfiles.length > 0
          ? get().traysProfiles
          : store.listProfiles(traysScope, traysProjectPath, traysProjectName);
      const profileId =
        profilesBefore.find((p) => p.id === get().activeTraysProfileId)?.id ??
        profilesBefore[0]?.id;
      if (!profileId) {
        throw new Error(
          pickLocale(
            lang,
            'No Tray profile available to save.',
            'Nenhum perfil de Tray disponível para salvar.',
          ),
        );
      }
      const updatedProfile = store.upsertTrayItem(
        traysScope,
        traysProjectPath,
        traysProjectName,
        profileId,
        item,
      );
      const savedItem = updatedProfile.items.find((it) => it.id === item.id) ?? item;
      const profiles = store.listProfiles(traysScope, traysProjectPath, traysProjectName);
      set({
        traysProfiles: profiles,
        activeTraysProfileId: updatedProfile.id,
        traysItems: updatedProfile.items,
        traysStatus: pickLocale(
          lang,
          `Tray "${savedItem.name}" saved (${savedItem.clips.length} clip(s)).`,
          `Tray "${savedItem.name}" salvo (${savedItem.clips.length} clipe(s)).`,
        ),
        traysError: null,
        traysWarning: null,
      });
      return savedItem;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ traysError: msg, traysStatus: null, traysWarning: null });
      return null;
    } finally {
      set({ traysBusy: false });
    }
  },

  clearTraysFeedback: () => set({ traysError: null, traysWarning: null, traysStatus: null }),

  insertTrayItem: async (tray, opts) => {
    const mergedOpts: TrayInsertOptions = {
      ...tray.defaultInsertOptions,
      ...opts,
    };
    await executeTrayHostAction(set, get, {
      tray,
      insertOpts: mergedOpts,
      invoke: (payload) => hostApi.insertTraySelection(payload),
      failFallback: pickLocale(
        get().config.language,
        `Failed to apply Tray "${tray.name}".`,
        `Falha ao aplicar Tray "${tray.name}".`,
      ),
    });
  },

  prepareTrayBricksDrag: (source) => {
    const { config } = get();
    if (!canDragPlaceholders(get)) return null;
    const tray = trayForInsert(source, config.includeAudioOnInsert);
    const backend = getBackend();
    if (!backend) return null;
    const hasVideo = tray.videoClipCount > 0 || tray.clips.some((c) => !c.isAudio);
    const hasAudio = tray.audioClipCount > 0 || tray.clips.some((c) => c.isAudio);
    if (!hasVideo && !hasAudio) return null;
    return createBricksTempFile({
      tempDir: backend.cfg.getTempDir(),
      label: tray.name || 'AlbertTray',
      durationSeconds: Math.max(0.034, Number(tray.totalDurationTicks) / TICKS_PER_SECOND || 0),
      hasVideo,
      hasAudio,
    });
  },

  finishTrayBricksDrop: async ({ tray, tempBricksPath, droppedInsideAlbert }) => {
    try {
      if (droppedInsideAlbert) return;
      const mergedOpts: TrayInsertOptions = {
        ...tray.defaultInsertOptions,
        action: 'insert',
      };
      await executeTrayHostAction(set, get, {
        tray,
        insertOpts: mergedOpts,
        invoke: (payload) =>
          payload.isDropContext && typeof payload.forcedAnchorTicks === 'number'
            ? hostApi.insertTraySelection(payload)
            : hostApi.dropBricksTray(payload),
        failFallback: pickLocale(
          get().config.language,
          `Failed to drop Tray "${tray.name}" onto timeline.`,
          `Falha ao soltar Tray "${tray.name}" na timeline.`,
        ),
        isDrop: true,
      });
    } finally {
      removeBricksTempFileSafe(tempBricksPath);
    }
  },

  startAssetWatch: async ({ removeAfter }) => {
    if (!isRunningInCep() || assetWatchTimer || get().assetWatch.active) return;
    const session = ++assetWatchSession;
    repairGenericTrayNames(get);
    const info = await hostApi.listSequenceClips();
    if (session !== assetWatchSession || assetWatchTimer) return;
    assetWatchSequenceId = info.sequenceId;
    assetWatchKnown = new Set(info.clips.map((c) => c.nodeId));
    assetWatchLastSig = '';
    assetWatchBusy = false;
    set({
      assetWatch: { active: true, removeAfter, captured: 0, skipped: 0, failed: 0, lastName: null, message: null },
    });
    assetWatchTimer = setInterval(() => void assetWatchTick(set, get), ASSET_WATCH_POLL_MS);
  },

  repairAssetTrays: () => repairGenericTrayNames(get),

  generateMissingTrayPreviews: async () => {
    if (!isRunningInCep() || trayPreviewRunning) return;
    const todo = get().traysItems.filter(trayNeedsPreview);
    if (todo.length === 0) return;
    trayPreviewRunning = true;
    try {
      const seq = await hostApi.listSequenceClips();
      if (!seq.hasSequence) return;
      for (const tray of todo) {
        const range = trayTimelineRange(tray, seq.clips, isGenericAssetName);
        if (!range) continue; // its clips are no longer on the timeline: nothing to render
        await generateTrayPreview(get, tray.id, range.startTicks, range.endTicks);
      }
    } catch {
      // previews are a convenience; try again next session
    } finally {
      trayPreviewRunning = false;
    }
  },

  stopAssetWatch: () => {
    assetWatchSession += 1;
    if (assetWatchTimer) clearInterval(assetWatchTimer);
    assetWatchTimer = null;
    assetWatchPatch(set, get, { active: false });
  },

  updateTrayItem: (item) => {
    const store = getTrayStore();
    const lang = get().config.language;
    if (!store) {
      set({
        traysError: pickLocale(
          lang,
          'Trays local storage unavailable in this environment.',
          'Armazenamento local de Trays indisponível neste ambiente.',
        ),
        traysStatus: null,
        traysWarning: null,
      });
      return;
    }
    try {
      const { traysScope, traysProjectPath, traysProjectName, activeTraysProfileId } = get();
      const updated = store.upsertTrayItem(
        traysScope,
        traysProjectPath,
        traysProjectName,
        activeTraysProfileId,
        item,
      );
      const profiles = store.listProfiles(traysScope, traysProjectPath, traysProjectName);
      set({
        traysProfiles: profiles,
        traysItems: updated.items,
        traysStatus: pickLocale(
          lang,
          `Tray "${item.name}" updated.`,
          `Tray "${item.name}" atualizado.`,
        ),
        traysError: null,
        traysWarning: null,
      });
    } catch (err) {
      set({ traysError: err instanceof Error ? err.message : String(err), traysStatus: null });
    }
  },

  duplicateTrayItem: (itemId) => {
    const store = getTrayStore();
    const lang = get().config.language;
    if (!store) {
      set({
        traysError: pickLocale(
          lang,
          'Trays local storage unavailable in this environment.',
          'Armazenamento local de Trays indisponível neste ambiente.',
        ),
        traysStatus: null,
        traysWarning: null,
      });
      return;
    }
    try {
      const { traysScope, traysProjectPath, traysProjectName, activeTraysProfileId } = get();
      const updated = store.duplicateTrayItem(
        traysScope,
        traysProjectPath,
        traysProjectName,
        activeTraysProfileId,
        itemId,
      );
      const profiles = store.listProfiles(traysScope, traysProjectPath, traysProjectName);
      set({
        traysProfiles: profiles,
        traysItems: updated.items,
        traysStatus: pickLocale(lang, 'Tray duplicated.', 'Tray duplicado.'),
        traysError: null,
        traysWarning: null,
      });
    } catch (err) {
      set({ traysError: err instanceof Error ? err.message : String(err), traysStatus: null });
    }
  },

  deleteTrayItem: (itemId) => {
    const store = getTrayStore();
    const lang = get().config.language;
    if (!store) {
      set({
        traysError: pickLocale(
          lang,
          'Trays local storage unavailable in this environment.',
          'Armazenamento local de Trays indisponível neste ambiente.',
        ),
        traysStatus: null,
        traysWarning: null,
      });
      return;
    }
    try {
      const { traysScope, traysProjectPath, traysProjectName, activeTraysProfileId } = get();
      const updated = store.removeTrayItem(
        traysScope,
        traysProjectPath,
        traysProjectName,
        activeTraysProfileId,
        itemId,
      );
      const profiles = store.listProfiles(traysScope, traysProjectPath, traysProjectName);
      set({
        traysProfiles: profiles,
        traysItems: updated.items,
        traysStatus: pickLocale(lang, 'Tray deleted.', 'Tray excluído.'),
        traysError: null,
        traysWarning: null,
      });
    } catch (err) {
      set({ traysError: err instanceof Error ? err.message : String(err), traysStatus: null });
    }
  },

  importTraysProfileFromFile: async (filePath, rawJsonOverride) => {
    const lang = get().config.language;
    try {
      let rawJson = '';
      if (typeof rawJsonOverride === 'string') {
        rawJson = rawJsonOverride.replace(/^\uFEFF/, '');
        if (!rawJson.trim()) {
          throw new Error(
            pickLocale(lang, 'Trays profile JSON is empty.', 'JSON do perfil de Trays vazio.'),
          );
        }
        try {
          JSON.parse(rawJson);
        } catch {
          throw new Error(
            pickLocale(
              lang,
              'Trays profile JSON is malformed.',
              'JSON do perfil de Trays malformado.',
            ),
          );
        }
      }

      const store = getTrayStore();
      if (!store) {
        throw new Error(
          pickLocale(
            lang,
            'Trays local storage unavailable in this environment.',
            'Armazenamento local de Trays indisponível neste ambiente.',
          ),
        );
      }

      if (typeof rawJsonOverride !== 'string') {
        let chosen = filePath ? normalizeLocalFilePath(filePath) : '';
        if (!chosen) {
          const picked = await pickLocalFilesDialogAsync({
            title: pickLocale(
              lang,
              'Import Trays Profile (.json)',
              'Importar Perfil de Trays (.json)',
            ),
            fileTypes: ['json'],
            allowMultiple: false,
          });
          chosen = picked[0] ? normalizeLocalFilePath(picked[0]) : '';
        }
        if (!chosen) return;
        const fs = getNodeModule('fs');
        rawJson = fs.readFileSync(chosen, 'utf8').replace(/^\uFEFF/, '');
        if (!rawJson.trim()) {
          throw new Error(
            pickLocale(lang, 'Trays profile JSON is empty.', 'JSON do perfil de Trays vazio.'),
          );
        }
        try {
          JSON.parse(rawJson);
        } catch {
          throw new Error(
            pickLocale(
              lang,
              'Trays profile JSON is malformed.',
              'JSON do perfil de Trays malformado.',
            ),
          );
        }
      }

      const { traysScope, traysProjectPath, traysProjectName } = get();
      const imported = store.importTrayProfileJson(
        traysScope,
        traysProjectPath,
        traysProjectName,
        rawJson,
      );
      const profiles = store.listProfiles(traysScope, traysProjectPath, traysProjectName);
      set({
        traysProfiles: profiles,
        activeTraysProfileId: imported.id,
        traysItems: imported.items,
        traysStatus: pickLocale(
          lang,
          `Profile "${imported.name}" imported.`,
          `Perfil "${imported.name}" importado.`,
        ),
        traysError: null,
        traysWarning: null,
      });
    } catch (err) {
      set({
        traysError: err instanceof Error ? err.message : String(err),
        traysStatus: null,
        traysWarning: null,
      });
    }
  },

  exportTraysProfileToFile: (profileId, outPath) => {
    const store = getTrayStore();
    const lang = get().config.language;
    if (!store) {
      set({
        traysError: pickLocale(
          lang,
          'Trays local storage unavailable in this environment.',
          'Armazenamento local de Trays indisponível neste ambiente.',
        ),
        traysStatus: null,
        traysWarning: null,
      });
      return null;
    }
    try {
      const { traysScope, traysProjectPath, traysProjectName } = get();
      const json = store.exportTrayProfileJson(
        traysScope,
        traysProjectPath,
        traysProjectName,
        profileId,
      );
      const fs = getNodeModule('fs');
      const pathMod = getNodeModule('path');
      const baseDir = store.generalDataDir?.trim() || getDefaultDataDir();
      const safeStem = profileId.replace(/[^a-zA-Z0-9._-]+/g, '-') || 'trays-profile';
      const resolved = resolveProfileExportTarget(
        outPath,
        pickLocale(lang, 'Export Trays Profile (.json)', 'Exportar Perfil de Trays (.json)'),
        baseDir,
        `${safeStem}.trays.json`,
      );
      if (resolved.cancelled || !resolved.path) {
        set({ traysError: null, traysWarning: null });
        return null;
      }
      fs.mkdirSync(pathMod.dirname(resolved.path), { recursive: true });
      writeAtomicUtf8(resolved.path, json);
      set({
        traysStatus: pickLocale(
          lang,
          `Trays profile exported to ${resolved.path}`,
          `Perfil de Trays exportado em ${resolved.path}`,
        ),
        traysError: null,
        traysWarning: null,
      });
      return resolved.path;
    } catch (err) {
      set({
        traysError: err instanceof Error ? err.message : String(err),
        traysStatus: null,
        traysWarning: null,
      });
      return null;
    }
  },

  updateUpdaterConfig: (patch) => {
    const cur = get().config.updater ?? {
      manifestUrl: DEFAULT_UPDATER_MANIFEST_URL,
      allowedHosts: [...DEFAULT_UPDATER_ALLOWED_HOSTS],
      autoCheckOnStartup: false,
    };
    get().updateConfig({ updater: { ...cur, ...patch } });
  },

  checkForAlbertUpdates: async () => {
    if (!isNodeAvailable()) return;
    const cfg = get().config.updater ?? {
      manifestUrl: DEFAULT_UPDATER_MANIFEST_URL,
      allowedHosts: [...DEFAULT_UPDATER_ALLOWED_HOSTS],
      autoCheckOnStartup: false,
    };
    const currentVersion = readInstalledAlbertVersion(resolveExtensionRootDir());
    set((s) => ({
      updaterState: {
        ...s.updaterState,
        currentVersion,
        checking: true,
        lastError: null,
      },
    }));
    try {
      const res = await checkRemoteManifest(cfg, currentVersion);
      get().updateUpdaterConfig({ lastCheckedAt: new Date().toISOString() });
      set((s) => ({
        updaterState: {
          ...s.updaterState,
          currentVersion: res.currentVersion,
          checking: false,
          availableManifest: res.hasUpdate ? res.manifest : null,
          lastError: null,
        },
        statusMessage: res.hasUpdate
          ? pickLocale(
              get().config.language,
              `New version available: v${res.manifest.version}`,
              `Nova versão disponível: v${res.manifest.version}`,
            )
          : pickLocale(
              get().config.language,
              `Albert is up to date (v${res.currentVersion}).`,
              `Albert está atualizado (v${res.currentVersion}).`,
            ),
      }));
    } catch (err) {
      set((s) => ({
        updaterState: {
          ...s.updaterState,
          checking: false,
          availableManifest: null,
          lastError: err instanceof Error ? err.message : String(err),
        },
      }));
    }
  },

  downloadAndStageAlbertUpdate: async () => {
    const manifest = get().updaterState.availableManifest;
    if (!manifest || !isNodeAvailable()) return false;
    const cfg = get().config.updater ?? {
      manifestUrl: DEFAULT_UPDATER_MANIFEST_URL,
      allowedHosts: [...DEFAULT_UPDATER_ALLOWED_HOSTS],
      autoCheckOnStartup: false,
    };
    // A package staged earlier must never be armed after this download fails.
    set((s) => ({
      updaterStagedDir: null,
      updaterStagedVersion: null,
      updaterState: { ...s.updaterState, downloading: true, lastError: null },
    }));
    try {
      const staged = await downloadAndStageUpdate(manifest, cfg, {
        dataDir: getBackend()?.cfg.dataDir || getDefaultDataDir(),
      });
      set((s) => ({
        updaterStagedDir: staged.stagedDir,
        updaterStagedVersion: staged.version,
        updaterState: { ...s.updaterState, downloading: false, lastError: null },
        statusMessage: pickLocale(
          get().config.language,
          `Update v${staged.version} ready to install.`,
          `Atualização v${staged.version} pronta para instalação.`,
        ),
      }));
      return true;
    } catch (err) {
      set((s) => ({
        updaterState: {
          ...s.updaterState,
          downloading: false,
          lastError: err instanceof Error ? err.message : String(err),
        },
      }));
      return false;
    }
  },

  armAlbertUpdateInstall: async () => {
    const stagedDir = get().updaterStagedDir;
    const version = get().updaterStagedVersion;
    if (!stagedDir || !version || !isNodeAvailable()) return;
    const extRoot = resolveExtensionRootDir();
    if (!extRoot) {
      set((s) => ({
        updaterState: {
          ...s.updaterState,
          lastError: pickLocale(
            s.config.language,
            'CEP extension directory not identified for automatic swap.',
            'Diretório da extensão CEP não identificado para troca automática.',
          ),
        },
      }));
      return;
    }
    try {
      armDetachedSwap({
        stagedDir,
        version,
        targetDir: extRoot,
        extRootDir: extRoot,
        dataDir: getBackend()?.cfg.dataDir || getDefaultDataDir(),
      });
      set((s) => ({
        updaterState: {
          ...s.updaterState,
          pendingResult: { status: 'pending', version },
          lastError: null,
        },
        statusMessage: pickLocale(
          get().config.language,
          `Update v${version} armed: will be installed when Premiere Pro closes.`,
          `Atualização v${version} armada: será instalada ao fechar o Premiere Pro.`,
        ),
      }));
    } catch (err) {
      set((s) => ({
        updaterState: {
          ...s.updaterState,
          lastError: err instanceof Error ? err.message : String(err),
        },
      }));
    }
  },

  installLocalUpdatePackage: async (zipPath) => {
    const lang = get().config.language;
    if (!isNodeAvailable()) {
      set((s) => ({
        updaterState: {
          ...s.updaterState,
          lastError: pickLocale(
            lang,
            'Local package installation unavailable outside CEP/Node environment.',
            'Instalação local de pacotes indisponível fora do ambiente CEP/Node.',
          ),
        },
      }));
      return;
    }
    try {
      let chosen = zipPath ? normalizeLocalFilePath(zipPath) : '';
      if (!chosen) {
        const picked = await pickLocalFilesDialogAsync({
          title: pickLocale(
            lang,
            'Select Albert package (.zip / .zxp)',
            'Selecionar pacote do Albert (.zip / .zxp)',
          ),
          fileTypes: ['zip', 'zxp'],
          allowMultiple: false,
        });
        chosen = picked[0] ? normalizeLocalFilePath(picked[0]) : '';
      }
      if (!chosen) return;
      // A package staged earlier must not stay armable while a new one is being validated (or after it fails).
      set((s) => ({
        updaterStagedDir: null,
        updaterStagedVersion: null,
        updaterState: { ...s.updaterState, downloading: true, lastError: null },
      }));
      const dataDir = getBackend()?.cfg.dataDir || getDefaultDataDir();
      const staged = await stageUpdateFromPackage(chosen, { dataDir });
      const extRoot = resolveExtensionRootDir();
      if (extRoot) {
        armDetachedSwap({
          stagedDir: staged.stagedDir,
          version: staged.version,
          targetDir: extRoot,
          extRootDir: extRoot,
          dataDir,
        });
      }
      set((s) => ({
        updaterStagedDir: staged.stagedDir,
        updaterStagedVersion: staged.version,
        updaterState: {
          ...s.updaterState,
          downloading: false,
          pendingResult: extRoot ? { status: 'pending', version: staged.version } : s.updaterState.pendingResult,
          lastError: null,
        },
        statusMessage: extRoot
          ? pickLocale(
              s.config.language,
              `Package v${staged.version} validated and armed to install when Premiere closes.`,
              `Pacote v${staged.version} validado e armado para instalação ao fechar o Premiere.`,
            )
          : pickLocale(
              s.config.language,
              `Package v${staged.version} validated at ${staged.stagedDir}.`,
              `Pacote v${staged.version} validado em ${staged.stagedDir}.`,
            ),
      }));
    } catch (err) {
      set((s) => ({
        updaterState: {
          ...s.updaterState,
          downloading: false,
          lastError: err instanceof Error ? err.message : String(err),
        },
      }));
    }
  },

  dismissUpdaterBanner: () =>
    set((s) => ({
      updaterState: {
        ...s.updaterState,
        availableManifest: null,
        pendingResult: null,
        lastError: null,
      },
    })),

  refreshPendingUpdaterStatus: () => {
    if (!isNodeAvailable()) return;
    const pending = readPendingUpdaterResult(getBackend()?.cfg.dataDir || getDefaultDataDir());
    set((s) => ({
      updaterState: {
        ...s.updaterState,
        currentVersion: readInstalledAlbertVersion(resolveExtensionRootDir()),
        pendingResult: pending,
      },
    }));
  },
}));

useAlbertStore.subscribe((state, prevState) => {
  if (state.config.language !== prevState.config.language) {
    setCepBridgeLanguage(state.config.language);
  }
});
