import { isValidCurveTuple } from '../shared/curvesMath';
import {
  DEFAULT_CONCIERGE_COMMAND_SHORTCUT,
  DEFAULT_CONCIERGE_SHORTCUT,
  resolveEffectiveShortcut,
} from '../shared/shortcuts';
import {
  DEFAULT_UPDATER_ALLOWED_HOSTS,
  DEFAULT_UPDATER_MANIFEST_URL,
  LEGACY_STACKS_FOLDER_NAME,
  PLATES_FOLDER_NAME,
  type AlbertConfig,
  type AssetItem,
  type ConciergeUsageMap,
  type CurveSegmentMetaRecord,
  type EffectStackPreset,
  type EtiquettePrefs,
  type FolderNode,
  type LibraryRootConfig,
  type MogrtDefinition,
  type PaletteRecord,
  type PresetRecord,
  type SavedCurvePreset,
  type UpdaterConfig,
  type ValetInsertPlacement,
} from '../shared/types';

function isLegacyStacksFolder(folderPath: unknown): boolean {
  return String(folderPath ?? '').trim().toLowerCase() === LEGACY_STACKS_FOLDER_NAME.toLowerCase();
}

export interface CachedLibraryIndex {
  tree: FolderNode[];
  items: AssetItem[];
  discoveredPrfpsets: string[];
  updatedAt: string;
}
import { backupCorruptFile, readJsonResilient, writeAtomicJson } from './atomicFs';
import { getNodeModule, getNodeProcess } from './fsBridge';
import { normalizeAlbertLanguage } from '../shared/i18n';

export interface AlbertUiState {
  workspaceLayout?: unknown;
  workspacePresets?: unknown[];
  browseSidebarWidth?: number;
  browseSidebarHeight?: number;
  curvesLayoutPrefs?: unknown;
}

export interface CandidateLibrary {
  id: string;
  name: string;
  path: string;
}

export interface ConfigStoreOptions {
  dataDir?: string;
  defaultLibraryCandidates?: CandidateLibrary[];
}

export function getDefaultDataDir(): string {
  const path = getNodeModule('path');
  const os = getNodeModule('os');
  const proc = getNodeProcess();
  const localAppData =
    proc.env.LOCALAPPDATA ||
    proc.env.LocalAppData ||
    path.join(os.homedir(), 'AppData', 'Local');
  return path.join(localAppData, 'Albert');
}

export function getDefaultLibraryCandidates(): CandidateLibrary[] {
  const path = getNodeModule('path');
  const os = getNodeModule('os');
  const proc = getNodeProcess();
  const appData = proc.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return [
    { id: 'mh-export-mogrt', name: 'MH Export (MOGRTs)', path: 'D:\\MH_Export_mogrt' },
    { id: 'mh-export', name: 'MH Export (Mídia)', path: 'D:\\MH_Export' },
    {
      id: 'adobe-common-mogrts',
      name: 'Motion Graphics Templates',
      path: path.join(appData, 'Adobe', 'Common', 'Motion Graphics Templates'),
    },
  ];
}

function normalizePathKey(p: string): string {
  const path = getNodeModule('path');
  return path.resolve(p).replace(/[\\\/]+$/, '').toLowerCase();
}

const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const VALID_VALET_INSERT_PLACEMENTS = new Set<ValetInsertPlacement>([
  'above-selection',
  'top',
  'first-free',
]);
const DEFAULT_VALET_INSERT_PLACEMENT: ValetInsertPlacement = 'above-selection';
const DEFAULT_VALET_STAGGER_FRAMES = 3;
const MIN_VALET_STAGGER_FRAMES = 1;
const MAX_VALET_STAGGER_FRAMES = 120;
const ALLOWED_HOST_PATTERN =
  /^(?:\*\.)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isSafeRecordKey(key: unknown): key is string {
  return typeof key === 'string' && key.length > 0 && !UNSAFE_OBJECT_KEYS.has(key);
}

function sanitizeOptionalTrimmedString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function sanitizeValetInsertPlacement(value: unknown): ValetInsertPlacement {
  return typeof value === 'string' &&
    VALID_VALET_INSERT_PLACEMENTS.has(value as ValetInsertPlacement)
    ? (value as ValetInsertPlacement)
    : DEFAULT_VALET_INSERT_PLACEMENT;
}

function sanitizeValetStaggerFrames(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_VALET_STAGGER_FRAMES;
  }
  const rounded = Math.round(value);
  if (rounded < MIN_VALET_STAGGER_FRAMES) return MIN_VALET_STAGGER_FRAMES;
  if (rounded > MAX_VALET_STAGGER_FRAMES) return MAX_VALET_STAGGER_FRAMES;
  return rounded;
}

function sanitizeAllowedHosts(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [...DEFAULT_UPDATER_ALLOWED_HOSTS];
  }
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    const host = entry.trim().toLowerCase();
    if (!host || !ALLOWED_HOST_PATTERN.test(host) || seen.has(host)) continue;
    seen.add(host);
    cleaned.push(host);
  }
  return cleaned.length > 0 ? cleaned : [...DEFAULT_UPDATER_ALLOWED_HOSTS];
}

function sanitizeUpdaterConfig(value: unknown): UpdaterConfig {
  if (!isPlainObject(value)) {
    return {
      manifestUrl: DEFAULT_UPDATER_MANIFEST_URL,
      allowedHosts: [...DEFAULT_UPDATER_ALLOWED_HOSTS],
      autoCheckOnStartup: true,
    };
  }
  const manifestUrl =
    typeof value.manifestUrl === 'string'
      ? value.manifestUrl.trim()
      : DEFAULT_UPDATER_MANIFEST_URL;
  const out: UpdaterConfig = {
    manifestUrl,
    allowedHosts: sanitizeAllowedHosts(value.allowedHosts),
    autoCheckOnStartup:
      typeof value.autoCheckOnStartup === 'boolean' ? value.autoCheckOnStartup : true,
  };
  const lastCheckedAt = sanitizeOptionalTrimmedString(value.lastCheckedAt);
  if (lastCheckedAt !== undefined) {
    out.lastCheckedAt = lastCheckedAt;
  }
  const lastSkippedVersion = sanitizeOptionalTrimmedString(value.lastSkippedVersion);
  if (lastSkippedVersion !== undefined) {
    out.lastSkippedVersion = lastSkippedVersion;
  }
  return out;
}

function sanitizeValetPinnedHeight(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return 96;
  return Math.max(64, Math.min(360, Math.round(n)));
}

export const MAX_TRAY_EFFECT_FOLDER_NAME = 80;
const MAX_TRAY_EFFECT_FOLDER_ENTRIES = 5000;

function sanitizeTrayEffectFolders(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  let count = 0;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!isSafeRecordKey(key) || typeof value !== 'string') continue;
    const folder = value.trim().slice(0, MAX_TRAY_EFFECT_FOLDER_NAME).trim();
    if (!folder) continue;
    out[key] = folder;
    if (++count >= MAX_TRAY_EFFECT_FOLDER_ENTRIES) break;
  }
  return out;
}

function sanitizePinnedEffectFolders(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || !isSafeRecordKey(trimmed) || seen.has(trimmed)) continue;
    seen.add(trimmed);
    cleaned.push(trimmed);
    if (cleaned.length >= 100) break;
  }
  return cleaned;
}

function sanitizeUiState(raw: unknown): AlbertUiState {
  if (!isPlainObject(raw)) return {};
  const out: AlbertUiState = {};
  if (isPlainObject(raw.workspaceLayout)) {
    out.workspaceLayout = raw.workspaceLayout;
  }
  if (Array.isArray(raw.workspacePresets)) {
    out.workspacePresets = raw.workspacePresets;
  }
  if (
    typeof raw.browseSidebarWidth === 'number' &&
    Number.isFinite(raw.browseSidebarWidth) &&
    raw.browseSidebarWidth >= 140 &&
    raw.browseSidebarWidth <= 520
  ) {
    out.browseSidebarWidth = Math.round(raw.browseSidebarWidth);
  }
  if (
    typeof raw.browseSidebarHeight === 'number' &&
    Number.isFinite(raw.browseSidebarHeight) &&
    raw.browseSidebarHeight >= 88 &&
    raw.browseSidebarHeight <= 520
  ) {
    out.browseSidebarHeight = Math.round(raw.browseSidebarHeight);
  }
  if (isPlainObject(raw.curvesLayoutPrefs)) {
    out.curvesLayoutPrefs = raw.curvesLayoutPrefs;
  }
  return out;
}

function sanitizeConfig(raw: unknown, defaults: AlbertConfig): AlbertConfig {
  if (!isPlainObject(raw)) {
    return defaults;
  }

  const merged: AlbertConfig = { ...defaults };
  for (const [k, v] of Object.entries(raw)) {
    if (isSafeRecordKey(k)) {
      (merged as unknown as Record<string, unknown>)[k] = v;
    }
  }

  merged.language = normalizeAlbertLanguage(raw.language);
  merged.libraries = Array.isArray(raw.libraries) ? raw.libraries : defaults.libraries;
  merged.conciergeShortcut = resolveEffectiveShortcut(
    merged.conciergeShortcut,
    DEFAULT_CONCIERGE_SHORTCUT,
  );
  merged.conciergeCommandShortcut = resolveEffectiveShortcut(
    merged.conciergeCommandShortcut,
    DEFAULT_CONCIERGE_COMMAND_SHORTCUT,
  );

  merged.valetInsertPlacement = sanitizeValetInsertPlacement(raw.valetInsertPlacement);
  merged.valetStaggerFrames = sanitizeValetStaggerFrames(raw.valetStaggerFrames);
  merged.valetPinnedBottom = raw.valetPinnedBottom === true;
  merged.valetFitHeight = raw.valetFitHeight !== false;
  merged.experimentalPanels = raw.experimentalPanels === true;
  merged.valetPinnedHeight = sanitizeValetPinnedHeight(raw.valetPinnedHeight);
  merged.pinnedEffectFolders = sanitizePinnedEffectFolders(raw.pinnedEffectFolders);
  merged.trayEffectFolders = sanitizeTrayEffectFolders(raw.trayEffectFolders);

  const activeValetProfileId = sanitizeOptionalTrimmedString(raw.activeValetProfileId);
  if (activeValetProfileId !== undefined) {
    merged.activeValetProfileId = activeValetProfileId;
  } else {
    delete merged.activeValetProfileId;
  }

  const valetTextMogrtPath = sanitizeOptionalTrimmedString(raw.valetTextMogrtPath);
  if (valetTextMogrtPath !== undefined) {
    merged.valetTextMogrtPath = valetTextMogrtPath;
  } else {
    delete merged.valetTextMogrtPath;
  }

  merged.updater = sanitizeUpdaterConfig(raw.updater);
  return merged;
}

function isValidSavedCurvePreset(value: unknown): value is SavedCurvePreset {
  if (!isPlainObject(value)) return false;
  return (
    isSafeRecordKey(value.id) &&
    typeof value.name === 'string' &&
    value.name.trim().length > 0 &&
    isValidCurveTuple(value.curve) &&
    typeof value.createdAt === 'string'
  );
}

function isValidCurveSegmentMetaRecord(value: unknown): value is CurveSegmentMetaRecord {
  if (!isPlainObject(value)) return false;
  if (
    !isSafeRecordKey(value.key) ||
    typeof value.clipNodeId !== 'string' ||
    typeof value.componentIndex !== 'number' ||
    !Number.isFinite(value.componentIndex) ||
    typeof value.paramIndex !== 'number' ||
    !Number.isFinite(value.paramIndex) ||
    !Array.isArray(value.anchors) ||
    !isPlainObject(value.segments) ||
    typeof value.updatedAt !== 'string'
  ) {
    return false;
  }

  for (const anchor of value.anchors) {
    if (!isPlainObject(anchor) || typeof anchor.ticks !== 'string') {
      return false;
    }
    if (
      anchor.interp !== undefined &&
      (typeof anchor.interp !== 'number' || !Number.isFinite(anchor.interp))
    ) {
      return false;
    }
  }

  for (const [segKey, seg] of Object.entries(value.segments)) {
    if (
      !isSafeRecordKey(segKey) ||
      !isPlainObject(seg) ||
      typeof seg.startTicks !== 'string' ||
      typeof seg.endTicks !== 'string' ||
      !isValidCurveTuple(seg.curve) ||
      typeof seg.samples !== 'number' ||
      !Number.isFinite(seg.samples)
    ) {
      return false;
    }
    if (
      seg.bakedSampleCount !== undefined &&
      (typeof seg.bakedSampleCount !== 'number' ||
        !Number.isFinite(seg.bakedSampleCount) ||
        seg.bakedSampleCount < 0)
    ) {
      return false;
    }
  }

  return true;
}

function sanitizeCurveSegmentMetaMap(raw: unknown): Record<string, CurveSegmentMetaRecord> {
  const safeMap: Record<string, CurveSegmentMetaRecord> = {};
  if (!isPlainObject(raw)) return safeMap;
  for (const [k, record] of Object.entries(raw)) {
    if (isSafeRecordKey(k) && isValidCurveSegmentMetaRecord(record)) {
      safeMap[k] = record;
    }
  }
  return safeMap;
}

export class ConfigStore {
  public readonly dataDir: string;
  private readonly candidates: CandidateLibrary[];
  private lastGoodConfig: AlbertConfig | null = null;
  private lastGoodJsonByFile = new Map<string, unknown>();

  constructor(options: ConfigStoreOptions = {}) {
    this.dataDir = options.dataDir ?? getDefaultDataDir();
    this.candidates = options.defaultLibraryCandidates ?? getDefaultLibraryCandidates();
    this.ensureDir(this.dataDir);
  }

  public getCacheDir(): string {
    const path = getNodeModule('path');
    const dir = path.join(this.dataDir, 'cache');
    this.ensureDir(dir);
    return dir;
  }

  public getTempDir(): string {
    const path = getNodeModule('path');
    const dir = path.join(this.dataDir, 'temp');
    this.ensureDir(dir);
    return dir;
  }

  public loadConfig(): AlbertConfig {
    const file = this.filePath('config.json');
    const defaults = this.buildDefaultConfig();
    const res = readJsonResilient(file);

    if (res.status === 'missing') {
      this.saveConfig(defaults);
      return defaults;
    }

    if (res.status === 'io-error') {
      // Preserve on-disk config.json intact during transient Windows/antivirus locks
      return this.lastGoodConfig ? sanitizeConfig(this.lastGoodConfig, defaults) : defaults;
    }

    if (res.status === 'corrupt' || !isPlainObject(res.data)) {
      this.backupCorruptFile(file);
      this.saveConfig(defaults);
      return defaults;
    }

    const sanitized = sanitizeConfig(res.data, defaults);
    this.lastGoodConfig = sanitized;
    return sanitized;
  }

  public saveConfig(config: AlbertConfig): void {
    const defaults = this.buildDefaultConfig();
    const sanitized = sanitizeConfig(config, defaults);
    this.writeJson('config.json', sanitized);
    this.lastGoodConfig = sanitized;
  }

  public updateConfig(patch: Partial<AlbertConfig>): AlbertConfig {
    const current = this.loadConfigForMutation();
    const merged: AlbertConfig = { ...current };
    for (const [k, v] of Object.entries(patch)) {
      if (!isSafeRecordKey(k) || v === undefined) continue;
      if (k === 'updater' && isPlainObject(v)) {
        const baseUpdater = current.updater ?? this.buildDefaultConfig().updater!;
        merged.updater = { ...baseUpdater, ...(v as unknown as UpdaterConfig) };
      } else {
        (merged as unknown as Record<string, unknown>)[k] = v;
      }
    }
    const defaults = this.buildDefaultConfig();
    const sanitized = sanitizeConfig(merged, defaults);
    this.saveConfig(sanitized);
    return sanitized;
  }

  public addLibraryFolder(folderPath: string, customName?: string): AlbertConfig {
    const path = getNodeModule('path');
    const crypto = getNodeModule('crypto');
    const config = this.loadConfigForMutation();
    const resolved = path.resolve(folderPath);
    const key = normalizePathKey(resolved);
    const exists = config.libraries.some((lib) => normalizePathKey(lib.path) === key);
    if (!exists) {
      const id = crypto.createHash('sha1').update(key).digest('hex').slice(0, 12);
      const entry: LibraryRootConfig = {
        id,
        name: customName || path.basename(resolved) || resolved,
        path: resolved,
        enabled: true,
      };
      config.libraries.push(entry);
      this.saveConfig(config);
    }
    return config;
  }

  public removeLibraryFolder(libraryId: string): AlbertConfig {
    const config = this.loadConfigForMutation();
    config.libraries = config.libraries.filter((lib) => lib.id !== libraryId);
    this.saveConfig(config);
    return config;
  }

  public getFavorites(): string[] {
    return this.readJson<string[]>('favorites.json', []);
  }

  public toggleFavorite(itemId: string): string[] {
    const current = new Set(this.readJson<string[]>('favorites.json', [], true));
    if (current.has(itemId)) {
      current.delete(itemId);
    } else {
      current.add(itemId);
    }
    const next = [...current];
    this.writeJson('favorites.json', next);
    return next;
  }

  public getAllPresets(): PresetRecord[] {
    return this.readJson<PresetRecord[]>('presets.json', []);
  }

  public getPresets(templateKey: string): PresetRecord[] {
    return this.getAllPresets().filter((p) => p.templateKey === templateKey);
  }

  public savePreset(preset: PresetRecord): PresetRecord[] {
    const all = this.readJson<PresetRecord[]>('presets.json', [], true).filter((p) => p.id !== preset.id);
    all.push(preset);
    this.writeJson('presets.json', all);
    return all;
  }

  public deletePreset(presetId: string): PresetRecord[] {
    const next = this.readJson<PresetRecord[]>('presets.json', [], true).filter((p) => p.id !== presetId);
    this.writeJson('presets.json', next);
    return next;
  }

  public getPalettes(): PaletteRecord[] {
    return this.readJson<PaletteRecord[]>('palettes.json', []);
  }

  public savePalette(palette: PaletteRecord): PaletteRecord[] {
    const all = this.readJson<PaletteRecord[]>('palettes.json', [], true).filter((p) => p.id !== palette.id);
    all.push(palette);
    this.writeJson('palettes.json', all);
    return all;
  }

  public deletePalette(paletteId: string): PaletteRecord[] {
    const next = this.readJson<PaletteRecord[]>('palettes.json', [], true).filter((p) => p.id !== paletteId);
    this.writeJson('palettes.json', next);
    return next;
  }

  public getEffectPresets(): EffectStackPreset[] {
    const all = this.readJson<EffectStackPreset[]>('effect-presets.json', []);
    if (!Array.isArray(all) || !all.some((p) => isLegacyStacksFolder(p?.folderPath))) return all;
    return this.migrateLegacyStacksFolder();
  }

  /**
   * Plates used to be called "Albert Stacks" and their folder was saved under that name. Move them into the Plates
   * folder once (after keeping a copy of the file as it was), so old and new plates are not split in two folders.
   */
  private migrateLegacyStacksFolder(): EffectStackPreset[] {
    const original = this.readJson<EffectStackPreset[]>('effect-presets.json', [], true);
    const backupName = 'effect-presets.before-plates-folder.json';
    if (readJsonResilient(this.filePath(backupName)).status === 'missing') {
      try {
        this.writeJson(backupName, original);
      } catch {
        // the backup is a courtesy; the migration below only renames a label
      }
    }
    const migrated = original.map((p) =>
      isLegacyStacksFolder(p?.folderPath) ? { ...p, folderPath: PLATES_FOLDER_NAME } : p,
    );
    this.writeJson('effect-presets.json', migrated);
    return migrated;
  }

  public saveEffectPreset(preset: EffectStackPreset): EffectStackPreset[] {
    const all = this.readJson<EffectStackPreset[]>('effect-presets.json', [], true).filter((p) => p.id !== preset.id);
    all.push(preset);
    this.writeJson('effect-presets.json', all);
    return all;
  }

  /** Replaces a saved effect preset (plate) where it is, so editing one does not move it to the end of the list. */
  public replaceEffectPreset(preset: EffectStackPreset): EffectStackPreset[] {
    const all = this.readJson<EffectStackPreset[]>('effect-presets.json', [], true);
    const next = all.some((p) => p.id === preset.id)
      ? all.map((p) => (p.id === preset.id ? preset : p))
      : [...all, preset];
    this.writeJson('effect-presets.json', next);
    return next;
  }

  public deleteEffectPreset(presetId: string): EffectStackPreset[] {
    const next = this.readJson<EffectStackPreset[]>('effect-presets.json', [], true).filter((p) => p.id !== presetId);
    this.writeJson('effect-presets.json', next);
    return next;
  }

  private readCurvePresets(forMutation = false): SavedCurvePreset[] {
    const raw = this.readJson<unknown>('curve-presets.json', [], forMutation);
    if (!Array.isArray(raw)) return [];
    return raw.filter(isValidSavedCurvePreset);
  }

  public getCurvePresets(): SavedCurvePreset[] {
    return this.readCurvePresets(false);
  }

  public saveCurvePreset(preset: SavedCurvePreset): SavedCurvePreset[] {
    if (!isValidSavedCurvePreset(preset)) {
      return this.getCurvePresets();
    }
    const all = this.readCurvePresets(true).filter((p) => p.id !== preset.id);
    all.push(preset);
    this.writeJson('curve-presets.json', all);
    return all;
  }

  public deleteCurvePreset(presetId: string): SavedCurvePreset[] {
    const next = this.readCurvePresets(true).filter((p) => p.id !== presetId);
    this.writeJson('curve-presets.json', next);
    return next;
  }

  private readCurveSegmentMetaMap(forMutation = false): Record<string, CurveSegmentMetaRecord> {
    const raw = this.readJson<unknown>('curve-meta.json', {}, forMutation);
    return sanitizeCurveSegmentMetaMap(raw);
  }

  public getCurveSegmentMetaMap(): Record<string, CurveSegmentMetaRecord> {
    return this.readCurveSegmentMetaMap(false);
  }

  public saveCurveSegmentMetaMap(
    map: Record<string, CurveSegmentMetaRecord>,
  ): Record<string, CurveSegmentMetaRecord> {
    const safeMap = sanitizeCurveSegmentMetaMap(map);
    this.writeJson('curve-meta.json', safeMap);
    return safeMap;
  }

  public upsertCurveSegmentMeta(
    record: CurveSegmentMetaRecord,
  ): Record<string, CurveSegmentMetaRecord> {
    if (!isValidCurveSegmentMetaRecord(record) || !isSafeRecordKey(record.key)) {
      return this.getCurveSegmentMetaMap();
    }
    const map = this.readCurveSegmentMetaMap(true);
    map[record.key] = record;
    return this.saveCurveSegmentMetaMap(map);
  }

  public deleteCurveSegmentMeta(key: string): Record<string, CurveSegmentMetaRecord> {
    if (!isSafeRecordKey(key)) {
      return this.getCurveSegmentMetaMap();
    }
    const map = this.readCurveSegmentMetaMap(true);
    delete map[key];
    return this.saveCurveSegmentMetaMap(map);
  }

  public getFavoriteEffects(): string[] {
    return this.readJson<string[]>('favorite-effects.json', []);
  }

  public toggleFavoriteEffect(effectKey: string): string[] {
    const current = new Set(this.readJson<string[]>('favorite-effects.json', [], true));
    if (current.has(effectKey)) current.delete(effectKey);
    else current.add(effectKey);
    const next = [...current];
    this.writeJson('favorite-effects.json', next);
    return next;
  }

  private readConciergeUsageMap(forMutation = false): ConciergeUsageMap {
    const raw = this.readJson<unknown>('concierge-usage.json', {}, forMutation);
    if (!isPlainObject(raw)) return {};
    const out: ConciergeUsageMap = {};
    for (const [key, entry] of Object.entries(raw)) {
      if (!isSafeRecordKey(key) || !isPlainObject(entry)) continue;
      if (
        typeof entry.count === 'number' &&
        Number.isFinite(entry.count) &&
        entry.count > 0 &&
        typeof entry.lastUsedMs === 'number' &&
        Number.isFinite(entry.lastUsedMs)
      ) {
        out[key] = { count: entry.count, lastUsedMs: entry.lastUsedMs };
      }
    }
    return out;
  }

  public getConciergeUsage(): ConciergeUsageMap {
    return this.readConciergeUsageMap(false);
  }

  public recordConciergeUsage(itemId: string, nowMs = Date.now()): ConciergeUsageMap {
    if (!isSafeRecordKey(itemId)) return this.getConciergeUsage();
    const map = this.readConciergeUsageMap(true);
    const prev = map[itemId];
    map[itemId] = {
      count: (prev?.count ?? 0) + 1,
      lastUsedMs: nowMs,
    };
    this.writeJson('concierge-usage.json', map);
    return map;
  }

  public getEtiquettePrefs(): EtiquettePrefs {
    const defaults: EtiquettePrefs = {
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
    const raw = this.readJson<unknown>('etiquette-prefs.json', {});
    if (!isPlainObject(raw)) return defaults;
    return {
      scope: raw.scope === 'selection' ? 'selection' : 'track',
      mode: raw.mode === 'replace' || raw.mode === 'track' ? raw.mode : 'safe',
      merge: raw.merge === 'merge' ? 'merge' : 'separate',
      destIndex: typeof raw.destIndex === 'number' && Number.isInteger(raw.destIndex) ? raw.destIndex : null,
      targetDb: typeof raw.targetDb === 'number' && Number.isFinite(raw.targetDb) ? raw.targetDb : defaults.targetDb,
      peakDb: typeof raw.peakDb === 'number' && Number.isFinite(raw.peakDb) ? raw.peakDb : defaults.peakDb,
      noiseDb: typeof raw.noiseDb === 'number' && Number.isFinite(raw.noiseDb) ? raw.noiseDb : defaults.noiseDb,
      highpassHz: typeof raw.highpassHz === 'number' && Number.isFinite(raw.highpassHz) ? raw.highpassHz : defaults.highpassHz,
      gainLimitDb: typeof raw.gainLimitDb === 'number' && Number.isFinite(raw.gainLimitDb) ? raw.gainLimitDb : defaults.gainLimitDb,
      downDbPerSec: typeof raw.downDbPerSec === 'number' && Number.isFinite(raw.downDbPerSec) ? raw.downDbPerSec : defaults.downDbPerSec,
      riseSec: typeof raw.riseSec === 'number' && Number.isFinite(raw.riseSec) ? raw.riseSec : defaults.riseSec,
    };
  }

  public saveEtiquettePrefs(prefs: EtiquettePrefs): EtiquettePrefs {
    this.writeJson('etiquette-prefs.json', prefs);
    return prefs;
  }

  public addPrfpsetPath(filePath: string): AlbertConfig {
    const path = getNodeModule('path');
    const config = this.loadConfigForMutation();
    const resolved = path.resolve(filePath);
    const list = config.prfpsetPaths ?? [];
    if (!list.some((p) => p.toLowerCase() === resolved.toLowerCase())) {
      config.prfpsetPaths = [...list, resolved];
      this.saveConfig(config);
    }
    return config;
  }

  public getUiState(): AlbertUiState {
    const raw = this.readJson<unknown>('ui-state.json', {});
    return sanitizeUiState(raw);
  }

  public saveUiState(state: AlbertUiState): void {
    this.writeJson('ui-state.json', sanitizeUiState(state));
  }

  public updateUiState(patch: Partial<AlbertUiState>): AlbertUiState {
    const current = sanitizeUiState(this.readJson<unknown>('ui-state.json', {}, true));
    const next: AlbertUiState = { ...current };
    if (patch.workspaceLayout !== undefined) next.workspaceLayout = patch.workspaceLayout;
    if (patch.workspacePresets !== undefined) next.workspacePresets = patch.workspacePresets;
    if (patch.browseSidebarWidth !== undefined) next.browseSidebarWidth = patch.browseSidebarWidth;
    if (patch.browseSidebarHeight !== undefined) next.browseSidebarHeight = patch.browseSidebarHeight;
    if (patch.curvesLayoutPrefs !== undefined) next.curvesLayoutPrefs = patch.curvesLayoutPrefs;
    const sanitized = sanitizeUiState(next);
    this.saveUiState(sanitized);
    return sanitized;
  }

  public getCachedLibraryIndex(): CachedLibraryIndex | null {
    const data = this.readJson<CachedLibraryIndex | null>('library-index.json', null);
    if (!data || !Array.isArray(data.items) || !Array.isArray(data.tree)) return null;
    return data;
  }

  public saveCachedLibraryIndex(index: CachedLibraryIndex): void {
    this.ensureDir(this.dataDir);
    writeAtomicJson(this.filePath('library-index.json'), index, false);
  }

  public getExpandedFolders(): Record<string, boolean> {
    return this.readJson<Record<string, boolean>>('folder-tree-state.json', {});
  }

  public saveExpandedFolders(state: Record<string, boolean>): void {
    this.writeJson('folder-tree-state.json', state);
  }

  public getDefinitionsMap(): Record<string, MogrtDefinition> {
    return this.readJson<Record<string, MogrtDefinition>>('definitions.json', {});
  }

  public cacheDefinitions(defs: MogrtDefinition[]): Record<string, MogrtDefinition> {
    const map = this.readJson<Record<string, MogrtDefinition>>('definitions.json', {}, true);
    for (const def of defs) {
      map[def.key] = def;
      if (def.capsuleId) {
        map[def.capsuleId] = def;
      }
    }
    this.writeJson('definitions.json', map);
    return map;
  }

  public findDefinition(keyOrId: string): MogrtDefinition | null {
    const map = this.getDefinitionsMap();
    return map[keyOrId] ?? null;
  }

  public findDefinitionByName(name: string): MogrtDefinition | null {
    const clean = name.replace(/\s+\d+x\d+$/, '').replace(/\.aegraphic$/i, '').replace(/\.mogrt$/i, '').trim().toLowerCase();
    const map = this.getDefinitionsMap();
    for (const def of Object.values(map)) {
      if (def.capsuleName.trim().toLowerCase() === clean) {
        return def;
      }
    }
    return null;
  }

  private buildDefaultLibraries(): LibraryRootConfig[] {
    const fs = getNodeModule('fs');
    const result: LibraryRootConfig[] = [];
    for (const candidate of this.candidates) {
      if (fs.existsSync(candidate.path)) {
        result.push({
          id: candidate.id,
          name: candidate.name,
          path: candidate.path,
          enabled: true,
        });
      }
    }
    return result;
  }

  private buildDefaultConfig(): AlbertConfig {
    return {
      language: 'en',
      libraries: this.buildDefaultLibraries(),
      bricksEnabled: false,
      ffmpegPath: '',
      ffprobePath: '',
      transitionCutMode: false,
      includeAudioOnInsert: true,
      keepTextsOnReplace: true,
      keepColorsOnReplace: true,
      prfpsetPaths: [],
      conciergePlayheadFallback: true,
      conciergeExactCurve: false,
      conciergeShortcut: DEFAULT_CONCIERGE_SHORTCUT,
      conciergeCommandShortcut: DEFAULT_CONCIERGE_COMMAND_SHORTCUT,
      valetInsertPlacement: DEFAULT_VALET_INSERT_PLACEMENT,
      valetStaggerFrames: DEFAULT_VALET_STAGGER_FRAMES,
      valetPinnedBottom: false,
      valetFitHeight: true,
      experimentalPanels: false,
      valetPinnedHeight: 96,
      pinnedEffectFolders: [],
      trayEffectFolders: {},
      updater: {
        manifestUrl: DEFAULT_UPDATER_MANIFEST_URL,
        allowedHosts: [...DEFAULT_UPDATER_ALLOWED_HOSTS],
        autoCheckOnStartup: true,
      },
    };
  }

  private ensureDir(dir: string): void {
    const fs = getNodeModule('fs');
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  private filePath(name: string): string {
    const path = getNodeModule('path');
    return path.join(this.dataDir, name);
  }

  private backupCorruptFile(file: string): void {
    backupCorruptFile(file);
  }

  private loadConfigForMutation(): AlbertConfig {
    const file = this.filePath('config.json');
    const defaults = this.buildDefaultConfig();
    const res = readJsonResilient(file);

    if (res.status === 'missing') {
      return defaults;
    }

    if (res.status === 'io-error') {
      if (this.lastGoodConfig) {
        return sanitizeConfig(this.lastGoodConfig, defaults);
      }
      throw res.error instanceof Error ? res.error : new Error('Could not read config.json');
    }

    if (res.status === 'corrupt' || !isPlainObject(res.data)) {
      this.backupCorruptFile(file);
      return defaults;
    }

    const sanitized = sanitizeConfig(res.data, defaults);
    this.lastGoodConfig = sanitized;
    return sanitized;
  }

  private readJson<T>(name: string, fallback: T, throwOnIoError = false): T {
    const file = this.filePath(name);
    const res = readJsonResilient(file);
    if (res.status === 'missing') {
      return fallback;
    }
    if (res.status === 'io-error') {
      if (throwOnIoError) {
        throw res.error instanceof Error ? res.error : new Error(`Could not read ${name}`);
      }
      return this.lastGoodJsonByFile.has(name)
        ? (this.lastGoodJsonByFile.get(name) as T)
        : fallback;
    }
    if (res.status === 'corrupt') {
      this.backupCorruptFile(file);
      this.lastGoodJsonByFile.delete(name);
      return fallback;
    }
    this.lastGoodJsonByFile.set(name, res.data);
    return res.data as T;
  }

  private writeJson(name: string, data: unknown): void {
    this.ensureDir(this.dataDir);
    writeAtomicJson(this.filePath(name), data, true);
    this.lastGoodJsonByFile.set(name, data);
  }
}
