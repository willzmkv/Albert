import type {
  AlbertHostKind,
  ClipEffectKeyframeSpec,
  ClipEffectParamKind,
  EffectPresetParamSnapshot,
  TrayClipEffectSnapshot,
  TrayClipEntry,
  TrayClipKind,
  TrayInsertOptions,
  TrayItem,
  TrayPreview,
  TrayProfile,
} from '../shared/types';
import { deduplicateLinkedTrayClips } from '../shared/traysLayout';
import { backupCorruptFile, isPlainObject, isSafeRecordKey, readJsonResilient, sleepSyncMs, writeAtomicJson } from './atomicFs';
import { getDefaultDataDir } from './configStore';
import { getNodeModule } from './fsBridge';
import { pruneTrayPreviewFrames } from './trayPreviewVault';
import {
  internalizeTrayItemAssets,
  internalizeTrayProfileAssets,
  pruneUnreferencedTrayVaultAssets,
  resolveTrayAssetsDir,
} from './trayAssetVault';

export type TrayScope = 'general' | 'project';

const WINDOWS_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const EXPORT_SCHEMA_KIND = 'albert-tray-profile';
const EXPORT_SCHEMA_VERSION = 1;
const DEFAULT_GENERAL_PROFILE_ID = 'default-trays';
const DEFAULT_PROJECT_PROFILE_ID = 'project-trays';
const MAX_PROFILE_ID_LENGTH = 120;

const VALID_HOSTS = new Set<AlbertHostKind>(['PPRO', 'AEFT']);
const VALID_CLIP_KINDS = new Set<TrayClipKind>([
  'video',
  'audio',
  'nested',
  'adjustment',
  'mogrt',
  'still',
  'solid',
]);
const VALID_PARAM_KINDS = new Set<ClipEffectParamKind>([
  'number',
  'boolean',
  'color',
  'point2d',
  'opaque',
]);
const VALID_ACTIONS = new Set<TrayInsertOptions['action']>(['insert', 'apply']);
const VALID_ALIGN_ATS = new Set<TrayInsertOptions['alignAt']>([
  'playhead',
  'selection-start',
  'selection-center',
  'saved-time',
  'transition-cut',
]);
const VALID_DURATION_MODES = new Set<TrayInsertOptions['durationMode']>([
  'saved',
  'trim-to-selection',
]);
const VALID_TRACK_PLACEMENTS = new Set<TrayInsertOptions['trackPlacement']>([
  'relative',
  'top',
  'first-free',
]);
const VALID_COLLISION_MODES = new Set<TrayInsertOptions['collisionMode']>([
  'stack-up',
  'overwrite',
]);

function sanitizeRequiredString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function sanitizeRequiredSafeId(value: unknown): string | undefined {
  const trimmed = sanitizeRequiredString(value);
  return trimmed && isSafeRecordKey(trimmed) ? trimmed : undefined;
}

function isSafeProfileId(value: unknown): value is string {
  if (!isSafeRecordKey(value)) return false;
  if (value.length > MAX_PROFILE_ID_LENGTH) return false;
  if (/[<>:"/\\|?*\x00-\x1f\s]/.test(value)) return false;
  if (value.startsWith('.') || value.endsWith('.') || value.includes('..')) return false;
  const stem = value.split('.')[0];
  return !WINDOWS_RESERVED_RE.test(stem);
}

function pickEnum<T extends string>(value: unknown, valid: Set<T>, fallback: T): T {
  return typeof value === 'string' && valid.has(value as T) ? (value as T) : fallback;
}

function sanitizeHost(value: unknown): AlbertHostKind | null {
  if (value === undefined) return 'PPRO';
  if (typeof value !== 'string' || !VALID_HOSTS.has(value as AlbertHostKind)) return null;
  return value as AlbertHostKind;
}

function sanitizeFolderPath(value: unknown): string {
  if (typeof value !== 'string') return '';
  const parts = value
    .replace(/\\/g, '/')
    .split('/')
    .map((seg) => seg.replace(/[<>:"|?*\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim())
    .filter((seg) => seg.length > 0 && seg !== '.' && seg !== '..' && isSafeRecordKey(seg));
  return parts.join('/');
}

function sanitizeTicksString(value: unknown, fallback = '0'): string {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^-?\d+$/.test(trimmed)) {
      const parsed = BigInt(trimmed);
      return parsed < 0n ? fallback : parsed.toString();
    }
    return fallback;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    const rounded = Math.round(value);
    return rounded < 0 ? fallback : BigInt(rounded).toString();
  }
  return fallback;
}

function parseSignedTicksBigInt(value: unknown): bigint | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^-?\d+$/.test(trimmed)) {
      return BigInt(trimmed);
    }
    return null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return BigInt(Math.round(value));
  }
  return null;
}

function sanitizeNonNegInt(value: unknown, fallback = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.round(value));
}

function hasUnsafeKeysDeep(value: unknown, seen = new Set<object>()): boolean {
  if (typeof value !== 'object' || value === null) return false;
  if (seen.has(value)) return false;
  seen.add(value);

  if (Array.isArray(value)) {
    for (const item of value) {
      if (hasUnsafeKeysDeep(item, seen)) return true;
    }
    return false;
  }

  for (const key of Object.getOwnPropertyNames(value)) {
    if (key.length > 0 && !isSafeRecordKey(key)) return true;
    if (hasUnsafeKeysDeep((value as Record<string, unknown>)[key], seen)) return true;
  }
  return false;
}

function cloneSafeJsonValue(value: unknown, ancestors = new WeakSet<object>()): unknown {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (typeof value !== 'object') return undefined;
  if (ancestors.has(value)) return undefined;

  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((entry) => cloneSafeJsonValue(entry, ancestors));
    }
    if (!isPlainObject(value)) return undefined;

    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (!isSafeRecordKey(k)) continue;
      const cloned = cloneSafeJsonValue(v, ancestors);
      if (cloned !== undefined) {
        out[k] = cloned;
      }
    }
    return out;
  } finally {
    ancestors.delete(value);
  }
}

function sanitizeColorTuple(value: unknown): [number, number, number, number] | undefined {
  if (!Array.isArray(value) || value.length !== 4) return undefined;
  if (!value.every((n) => typeof n === 'number' && Number.isFinite(n))) return undefined;
  return [value[0], value[1], value[2], value[3]];
}

function sanitizeKeyframeSpec(raw: unknown): ClipEffectKeyframeSpec | null {
  if (!isPlainObject(raw)) return null;
  if (
    typeof raw.offsetRatio !== 'number' ||
    !Number.isFinite(raw.offsetRatio) ||
    typeof raw.relSeconds !== 'number' ||
    !Number.isFinite(raw.relSeconds) ||
    typeof raw.interp !== 'number' ||
    !Number.isFinite(raw.interp)
  ) {
    return null;
  }

  const out: ClipEffectKeyframeSpec = {
    offsetRatio: raw.offsetRatio,
    relSeconds: raw.relSeconds,
    value: cloneSafeJsonValue(raw.value),
    interp: raw.interp,
  };
  if (typeof raw.ticks === 'string' && /^-?\d+$/.test(raw.ticks.trim())) {
    out.ticks = raw.ticks.trim();
  }
  const optionalNumericFields = [
    'outOffsetSeconds',
    'presetSpanSeconds',
    'temporalFlags',
    'inVelocity',
    'inInfluence',
    'outVelocity',
    'outInfluence',
    'spatialInterp',
    'spatialFlags',
    'inTanX',
    'inTanY',
    'outTanX',
    'outTanY',
  ] as const;
  for (const field of optionalNumericFields) {
    const num = raw[field];
    if (typeof num === 'number' && Number.isFinite(num)) {
      out[field] = num;
    }
  }
  return out;
}

function sanitizeEffectParamSnapshot(raw: unknown): EffectPresetParamSnapshot | null {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.paramIndex !== 'number' || !Number.isFinite(raw.paramIndex) || raw.paramIndex < 0) {
    return null;
  }
  if (typeof raw.displayName !== 'string') return null;
  if (typeof raw.kind !== 'string' || !VALID_PARAM_KINDS.has(raw.kind as ClipEffectParamKind)) {
    return null;
  }

  const out: EffectPresetParamSnapshot = {
    paramIndex: Math.round(raw.paramIndex),
    displayName: raw.displayName.trim(),
    kind: raw.kind as ClipEffectParamKind,
    value: cloneSafeJsonValue(raw.value),
  };

  const colorValue = sanitizeColorTuple(raw.colorValue);
  if (colorValue) out.colorValue = colorValue;
  if (typeof raw.isTimeVarying === 'boolean') out.isTimeVarying = raw.isTimeVarying;
  if (Array.isArray(raw.keyframes)) {
    const keyframes = raw.keyframes
      .map(sanitizeKeyframeSpec)
      .filter((k): k is ClipEffectKeyframeSpec => k !== null);
    if (keyframes.length > 0) out.keyframes = keyframes;
  }
  return out;
}

function sanitizeTrayClipEffectSnapshot(raw: unknown): TrayClipEffectSnapshot | null {
  if (!isPlainObject(raw)) return null;
  const effectName = sanitizeRequiredString(raw.effectName);
  const matchName = sanitizeRequiredString(raw.matchName);
  if (!effectName || !matchName) return null;

  const properties = Array.isArray(raw.properties)
    ? raw.properties
        .map(sanitizeEffectParamSnapshot)
        .filter((p): p is EffectPresetParamSnapshot => p !== null)
    : [];

  const out: TrayClipEffectSnapshot = {
    effectName,
    matchName,
    properties,
  };
  if (typeof raw.isAudio === 'boolean') out.isAudio = raw.isAudio;
  if (typeof raw.enabled === 'boolean') out.enabled = raw.enabled;
  return out;
}

function sanitizeSyntheticSpec(raw: unknown): TrayClipEntry['syntheticSpec'] | undefined {
  if (!isPlainObject(raw)) return undefined;
  if (raw.kind !== 'adjustment' && raw.kind !== 'solid') return undefined;

  const out: NonNullable<TrayClipEntry['syntheticSpec']> = { kind: raw.kind };
  if (typeof raw.colorHex === 'string' && HEX_COLOR_RE.test(raw.colorHex.trim())) {
    out.colorHex = raw.colorHex.trim();
  }
  if (typeof raw.width === 'number' && Number.isFinite(raw.width) && raw.width > 0) {
    out.width = Math.round(raw.width);
  }
  if (typeof raw.height === 'number' && Number.isFinite(raw.height) && raw.height > 0) {
    out.height = Math.round(raw.height);
  }
  return out;
}

function sanitizeTrayClipEntry(raw: unknown): TrayClipEntry | null {
  if (!isPlainObject(raw)) return null;
  const id = sanitizeRequiredSafeId(raw.id);
  const clipName = sanitizeRequiredString(raw.clipName);
  if (!id || !clipName) return null;
  if (typeof raw.kind !== 'string' || !VALID_CLIP_KINDS.has(raw.kind as TrayClipKind)) {
    return null;
  }

  const kind = raw.kind as TrayClipKind;
  const isAudio = typeof raw.isAudio === 'boolean' ? raw.isAudio : kind === 'audio';
  const effects = Array.isArray(raw.effects)
    ? raw.effects
        .map(sanitizeTrayClipEffectSnapshot)
        .filter((e): e is TrayClipEffectSnapshot => e !== null)
    : [];

  const out: TrayClipEntry = {
    id,
    clipName,
    kind,
    isAudio,
    startOffsetTicks: sanitizeTicksString(raw.startOffsetTicks),
    durationTicks: sanitizeTicksString(raw.durationTicks),
    inPointTicks: sanitizeTicksString(raw.inPointTicks),
    outPointTicks: sanitizeTicksString(raw.outPointTicks),
    videoTrackOffset: sanitizeNonNegInt(raw.videoTrackOffset, 0),
    audioTrackOffset: sanitizeNonNegInt(raw.audioTrackOffset, 0),
    effects,
  };

  const linkGroupId = sanitizeRequiredSafeId(raw.linkGroupId);
  if (linkGroupId) out.linkGroupId = linkGroupId;

  const mediaPath = sanitizeRequiredString(raw.mediaPath);
  if (mediaPath) out.mediaPath = mediaPath;

  const mogrtPath = sanitizeRequiredString(raw.mogrtPath);
  if (mogrtPath) out.mogrtPath = mogrtPath;

  if (typeof raw.isAdjustmentLayer === 'boolean') {
    out.isAdjustmentLayer = raw.isAdjustmentLayer;
  }

  const syntheticSpec = sanitizeSyntheticSpec(raw.syntheticSpec);
  if (syntheticSpec) out.syntheticSpec = syntheticSpec;

  if (typeof raw.speed === 'number' && Number.isFinite(raw.speed) && raw.speed > 0) {
    out.speed = raw.speed;
  }
  if (typeof raw.enabled === 'boolean') {
    out.enabled = raw.enabled;
  }

  return out;
}

function computeTotalDurationTicks(clips: TrayClipEntry[]): string {
  let maxEnd = 0n;
  for (const clip of clips) {
    const end = BigInt(clip.startOffsetTicks) + BigInt(clip.durationTicks);
    if (end > maxEnd) maxEnd = end;
  }
  return maxEnd.toString();
}

function cloneClipEntry(clip: TrayClipEntry): TrayClipEntry {
  return {
    ...clip,
    ...(clip.syntheticSpec ? { syntheticSpec: { ...clip.syntheticSpec } } : {}),
    effects: clip.effects.map((eff) => ({
      ...eff,
      properties: eff.properties.map((prop) => ({
        ...prop,
        ...(prop.colorValue ? { colorValue: [...prop.colorValue] as [number, number, number, number] } : {}),
        value: cloneSafeJsonValue(prop.value),
        ...(prop.keyframes
          ? {
              keyframes: prop.keyframes.map((kf) => ({
                ...kf,
                value: cloneSafeJsonValue(kf.value),
              })),
            }
          : {}),
      })),
    })),
  };
}

function cloneTrayItem(item: TrayItem): TrayItem {
  return {
    ...item,
    defaultInsertOptions: { ...item.defaultInsertOptions },
    clips: item.clips.map(cloneClipEntry),
  };
}

function cloneTrayProfile(profile: TrayProfile): TrayProfile {
  return {
    ...profile,
    items: profile.items.map(cloneTrayItem),
  };
}

function slugifyId(name: string, fallback = 'perfil'): string {
  const base = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  if (!base || !isSafeProfileId(base)) return fallback;
  return base;
}

function makeUniqueId(
  base: string,
  existingIds: Iterable<string>,
  caseInsensitive = false,
): string {
  const used = new Set<string>();
  for (const id of existingIds) {
    used.add(caseInsensitive ? id.toLowerCase() : id);
  }
  const normalize = (candidate: string) => (caseInsensitive ? candidate.toLowerCase() : candidate);
  if (!used.has(normalize(base))) return base;
  let suffix = 2;
  while (used.has(normalize(`${base}-${suffix}`))) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
}

/** Sanitizes a Windows-safe folder or file stem, escaping Windows reserved device names. */
export function sanitizeTrayFileStem(
  name: string,
  fallback = 'Projeto',
  maxLen = 80,
): string {
  let clean = String(name ?? '')
    .replace(/\.prproj$/i, '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')
    .slice(0, maxLen)
    .replace(/[. ]+$/g, '');
  if (!clean) clean = fallback;
  if (WINDOWS_RESERVED_RE.test(clean)) clean = `_${clean}`;
  return clean;
}

/**
 * Resolves the directory where Tray profile JSON files are stored for a given scope.
 * Returns `null` when `scope === 'project'` and the project has not been saved yet.
 */
export function resolveTrayDirectory(
  scope: TrayScope,
  projectPath?: string | null,
  projectName?: string | null,
  generalDataDir?: string,
): string | null {
  const path = getNodeModule('path');

  if (scope === 'general') {
    const base = generalDataDir?.trim() || getDefaultDataDir();
    return path.join(base, 'Trays');
  }

  const trimmed = (projectPath ?? '').trim();
  if (!trimmed || !path.isAbsolute(trimmed)) {
    return null;
  }

  const projDir = path.dirname(trimmed);
  if (!projDir || projDir === '.' || projDir === trimmed) {
    return null;
  }

  const rawProjName =
    (projectName ?? '').trim() ||
    path.basename(trimmed).replace(/\.prproj$/i, '');
  const cleanProjName = sanitizeTrayFileStem(rawProjName, 'Projeto');
  return path.join(projDir, 'Trays', cleanProjName);
}

/** Normalizes `TrayInsertOptions`, filling missing or invalid fields with safe defaults. */
export function sanitizeTrayInsertOptions(raw: unknown): TrayInsertOptions {
  const defaults: TrayInsertOptions = {
    action: 'insert',
    alignAt: 'playhead',
    durationMode: 'saved',
    trackPlacement: 'relative',
    collisionMode: 'stack-up',
  };
  if (!isPlainObject(raw)) return defaults;

  return {
    action: pickEnum(raw.action, VALID_ACTIONS, defaults.action),
    alignAt: pickEnum(raw.alignAt, VALID_ALIGN_ATS, defaults.alignAt),
    durationMode: pickEnum(raw.durationMode, VALID_DURATION_MODES, defaults.durationMode),
    trackPlacement: pickEnum(raw.trackPlacement, VALID_TRACK_PLACEMENTS, defaults.trackPlacement),
    collisionMode: pickEnum(raw.collisionMode, VALID_COLLISION_MODES, defaults.collisionMode),
  };
}

/** Keeps only plain string paths (at most 24) and a sane frame rate; anything else drops the preview. */
export function sanitizeTrayPreview(raw: unknown): TrayPreview | undefined {
  if (!isPlainObject(raw) || !Array.isArray(raw.frames)) return undefined;
  const frames = raw.frames
    .filter((f): f is string => typeof f === 'string' && f.trim().length > 0 && f.length < 1024)
    .slice(0, 24);
  if (frames.length === 0) return undefined;
  const fps = typeof raw.fps === 'number' && Number.isFinite(raw.fps) ? Math.max(1, Math.min(30, raw.fps)) : 10;
  return { frames, fps };
}

/** Validates and normalizes a `TrayItem`, returning `null` if required metadata is invalid. */
export function sanitizeTrayItem(raw: unknown): TrayItem | null {
  if (!isPlainObject(raw)) return null;

  const id = sanitizeRequiredSafeId(raw.id);
  const name = sanitizeRequiredString(raw.name);
  const host = sanitizeHost(raw.host);
  if (!id || !name || !host) return null;

  if (raw.clips !== undefined && !Array.isArray(raw.clips)) {
    return null;
  }

  const sanitizedClips = Array.isArray(raw.clips)
    ? raw.clips.map(sanitizeTrayClipEntry).filter((c): c is TrayClipEntry => c !== null)
    : [];
  const clips = deduplicateLinkedTrayClips(sanitizedClips);

  const now = new Date().toISOString();
  const createdAt = sanitizeRequiredString(raw.createdAt) ?? now;
  const updatedAt = sanitizeRequiredString(raw.updatedAt) ?? now;
  const explicitDuration = sanitizeTicksString(raw.totalDurationTicks, '');
  const totalDurationTicks =
    explicitDuration && explicitDuration !== '0'
      ? explicitDuration
      : computeTotalDurationTicks(clips);

  let transitionCutOffsetTicks: string | undefined;
  if (raw.transitionCutOffsetTicks !== undefined && raw.transitionCutOffsetTicks !== null) {
    const parsedCut = parseSignedTicksBigInt(raw.transitionCutOffsetTicks);
    if (parsedCut !== null) {
      const maxCut = BigInt(totalDurationTicks);
      transitionCutOffsetTicks = (parsedCut > maxCut ? maxCut : parsedCut).toString();
    }
  }

  let videoClipCount = 0;
  let audioClipCount = 0;
  for (const clip of clips) {
    if (clip.isAudio) audioClipCount += 1;
    else videoClipCount += 1;
  }

  const preview = sanitizeTrayPreview(raw.preview);
  return {
    id,
    name,
    folder: sanitizeFolderPath(raw.folder),
    ...(preview ? { preview } : {}),
    host,
    createdAt,
    updatedAt,
    totalDurationTicks,
    videoClipCount,
    audioClipCount,
    savedStartTicks: sanitizeTicksString(raw.savedStartTicks),
    ...(transitionCutOffsetTicks !== undefined ? { transitionCutOffsetTicks } : {}),
    defaultInsertOptions: sanitizeTrayInsertOptions(raw.defaultInsertOptions),
    clips,
  };
}

/** Validates and normalizes a `TrayProfile`, returning `null` if invalid or unsafe. */
export function sanitizeTrayProfile(raw: unknown): TrayProfile | null {
  if (!isPlainObject(raw)) return null;

  const id = isSafeProfileId(raw.id) ? raw.id : undefined;
  const name = sanitizeRequiredString(raw.name);
  const host = sanitizeHost(raw.host);
  if (!id || !name || !host || !Array.isArray(raw.items)) return null;

  const seenItemIds = new Set<string>();
  const items: TrayItem[] = [];
  for (const entry of raw.items) {
    const item = sanitizeTrayItem(entry);
    if (!item || seenItemIds.has(item.id)) continue;
    seenItemIds.add(item.id);
    items.push(item);
  }

  return {
    id,
    name,
    host,
    items,
    updatedAt: sanitizeRequiredString(raw.updatedAt) ?? new Date().toISOString(),
  };
}

export interface TrayStoreOptions {
  generalDataDir?: string;
}

/** Portable per-profile storage manager for General (`%LOCALAPPDATA%/Albert/Trays`) and Project Trays. */
export class TrayStore {
  public readonly generalDataDir?: string;
  private lastGoodProfilesByDir = new Map<string, Map<string, TrayProfile>>();

  constructor(opts: TrayStoreOptions = {}) {
    this.generalDataDir = opts.generalDataDir;
  }

  private resolveWritableDir(
    scope: TrayScope,
    projectPath?: string | null,
    projectName?: string | null,
  ): string {
    const dir = resolveTrayDirectory(scope, projectPath, projectName, this.generalDataDir);
    if (!dir) {
      throw new Error('Projeto não salvo: salve o projeto .prproj antes de usar Trays do projeto.');
    }
    return dir;
  }

  private resolveProfilePath(trayDir: string, profileId: string): string {
    const path = getNodeModule('path');
    if (!isSafeProfileId(profileId)) {
      throw new Error(`Identificador de perfil de Trays inválido: ${String(profileId)}`);
    }
    const baseDir = path.resolve(trayDir);
    const resolved = path.resolve(baseDir, `${profileId}.json`);
    if (path.dirname(resolved) !== baseDir) {
      throw new Error(`Caminho de perfil de Trays inválido: ${profileId}`);
    }
    return resolved;
  }

  private writeProfile(trayDir: string, profile: TrayProfile): void {
    const filePath = this.resolveProfilePath(trayDir, profile.id);
    writeAtomicJson(filePath, profile);
    let dirMap = this.lastGoodProfilesByDir.get(trayDir);
    if (!dirMap) {
      dirMap = new Map<string, TrayProfile>();
      this.lastGoodProfilesByDir.set(trayDir, dirMap);
    }
    dirMap.set(profile.id.toLowerCase(), cloneTrayProfile(profile));
  }

  private createSeedProfile(scope: TrayScope): TrayProfile {
    return {
      id: scope === 'general' ? DEFAULT_GENERAL_PROFILE_ID : DEFAULT_PROJECT_PROFILE_ID,
      name: scope === 'general' ? 'Padrão' : 'Projeto',
      host: 'PPRO',
      items: [],
      updatedAt: new Date().toISOString(),
    };
  }

  /**
   * The vault is pruned against the profiles that loaded. A profile file that is on disk but did not load (invalid or
   * mismatched content) would have its assets deleted for good, so pruning is skipped while any such file exists.
   */
  private allProfileFilesLoaded(trayDir: string, loaded: TrayProfile[]): boolean {
    try {
      const fs = getNodeModule('fs');
      if (!fs.existsSync(trayDir)) return true;
      const onDisk = fs
        .readdirSync(trayDir, { withFileTypes: true })
        .filter((d) => d.isFile() && !d.name.startsWith('.') && d.name.toLowerCase().endsWith('.json'))
        .filter((d) => isSafeProfileId(d.name.slice(0, -5))).length;
      return onDisk <= loaded.length;
    } catch {
      return false;
    }
  }

  private listProfilesInternal(
    scope: TrayScope,
    projectPath?: string | null,
    projectName?: string | null,
    throwOnIoError = false,
  ): TrayProfile[] {
    const trayDir = resolveTrayDirectory(scope, projectPath, projectName, this.generalDataDir);
    if (!trayDir) {
      return [];
    }

    const fs = getNodeModule('fs');
    const path = getNodeModule('path');
    const profiles: TrayProfile[] = [];
    const cachedDirMap = this.lastGoodProfilesByDir.get(trayDir);
    let sawIoError = false;

    if (fs.existsSync(trayDir)) {
      const entries = fs
        .readdirSync(trayDir, { withFileTypes: true })
        .filter((d) => d.isFile() && !d.name.startsWith('.') && d.name.toLowerCase().endsWith('.json'))
        .sort((a, b) => a.name.localeCompare(b.name));

      const seenLowerIds = new Set<string>();
      for (const entry of entries) {
        const stem = entry.name.slice(0, -5);
        if (!isSafeProfileId(stem)) continue;
        const fullEntryPath = path.join(trayDir, entry.name);
        const res = readJsonResilient(fullEntryPath);
        if (res.status === 'missing') continue;
        if (res.status === 'io-error') {
          sawIoError = true;
          if (throwOnIoError) {
            throw res.error instanceof Error
              ? res.error
              : new Error(`Could not read tray profile: ${entry.name}`);
          }
          const cached = cachedDirMap?.get(stem.toLowerCase());
          if (cached && !seenLowerIds.has(cached.id.toLowerCase())) {
            seenLowerIds.add(cached.id.toLowerCase());
            profiles.push(cloneTrayProfile(cached));
          }
          continue;
        }
        if (res.status === 'corrupt') {
          backupCorruptFile(fullEntryPath);
          continue;
        }
        const profile = sanitizeTrayProfile(res.data);
        if (!profile || profile.id.toLowerCase() !== stem.toLowerCase()) continue;
        const lowerId = profile.id.toLowerCase();
        if (seenLowerIds.has(lowerId)) continue;
        seenLowerIds.add(lowerId);
        profiles.push(profile);
      }
    }

    if (profiles.length === 0 && !sawIoError) {
      const seeded = this.createSeedProfile(scope);
      this.writeProfile(trayDir, seeded);
      return [cloneTrayProfile(seeded)];
    }

    const assetsDir = resolveTrayAssetsDir(trayDir);
    const defaultId =
      scope === 'general' ? DEFAULT_GENERAL_PROFILE_ID : DEFAULT_PROJECT_PROFILE_ID;
    profiles.sort((a, b) => {
      if (a.id === defaultId && b.id !== defaultId) return -1;
      if (b.id === defaultId && a.id !== defaultId) return 1;
      return a.id.localeCompare(b.id);
    });

    const migratedProfiles = profiles.map((p) => {
      const migrated = internalizeTrayProfileAssets(p, assetsDir);
      if (migrated.changed) {
        try {
          this.writeProfile(trayDir, migrated.profile);
        } catch {
          // Non-fatal: still return migrated profile paths in memory
        }
      }
      return migrated.profile;
    });

    if (!sawIoError) {
      const nextMap = new Map<string, TrayProfile>();
      for (const p of migratedProfiles) {
        nextMap.set(p.id.toLowerCase(), cloneTrayProfile(p));
      }
      this.lastGoodProfilesByDir.set(trayDir, nextMap);
    }

    return migratedProfiles.map(cloneTrayProfile);
  }

  /** Lists all valid Tray profiles for the given scope, seeding a default profile when empty. */
  public listProfiles(
    scope: TrayScope,
    projectPath?: string | null,
    projectName?: string | null,
  ): TrayProfile[] {
    return this.listProfilesInternal(scope, projectPath, projectName, false);
  }

  private findProfileById(profiles: TrayProfile[], profileId: string): TrayProfile | undefined {
    const exact = profiles.find((p) => p.id === profileId);
    if (exact) return exact;
    const lower = profileId.toLowerCase();
    return profiles.find((p) => p.id.toLowerCase() === lower);
  }

  /** Loads the requested profile (or first available profile), throwing if project scope is unsaved. */
  public loadActiveProfile(
    scope: TrayScope,
    projectPath?: string | null,
    projectName?: string | null,
    profileId?: string,
  ): TrayProfile {
    this.resolveWritableDir(scope, projectPath, projectName);
    const profiles = this.listProfiles(scope, projectPath, projectName);
    const match = profileId ? this.findProfileById(profiles, profileId) : undefined;
    return cloneTrayProfile(match ?? profiles[0]);
  }

  /** Creates and atomically saves a new Tray profile with a unique slug ID. */
  public createProfile(
    scope: TrayScope,
    projectPath: string | null | undefined,
    projectName: string | null | undefined,
    name: string,
    opts?: { host?: AlbertHostKind; copyFromProfileId?: string },
  ): TrayProfile {
    const trayDir = this.resolveWritableDir(scope, projectPath, projectName);
    const cleanName = sanitizeRequiredString(name);
    if (!cleanName) {
      throw new Error('Nome do perfil de Trays não pode ser vazio.');
    }

    const profiles = this.listProfilesInternal(scope, projectPath, projectName, true);
    const source = opts?.copyFromProfileId
      ? this.findProfileById(profiles, opts.copyFromProfileId)
      : undefined;

    const host: AlbertHostKind =
      opts?.host && VALID_HOSTS.has(opts.host) ? opts.host : source?.host ?? 'PPRO';

    const created: TrayProfile = {
      id: makeUniqueId(slugifyId(cleanName), profiles.map((p) => p.id), true),
      name: cleanName,
      host,
      items: source ? source.items.map(cloneTrayItem) : [],
      updatedAt: new Date().toISOString(),
    };

    this.writeProfile(trayDir, created);
    return cloneTrayProfile(created);
  }

  /** Deletes a Tray profile on disk, blocking deletion of missing or last remaining profiles. */
  public deleteProfile(
    scope: TrayScope,
    projectPath: string | null | undefined,
    projectName: string | null | undefined,
    profileId: string,
  ): TrayProfile[] {
    const trayDir = this.resolveWritableDir(scope, projectPath, projectName);
    this.resolveProfilePath(trayDir, profileId);
    const profiles = this.listProfilesInternal(scope, projectPath, projectName, true);
    const matched = this.findProfileById(profiles, profileId);

    if (!matched) {
      throw new Error(`Perfil de Trays não encontrado: ${profileId}`);
    }
    if (profiles.length <= 1) {
      throw new Error('Não é possível excluir o último perfil de Trays.');
    }

    const targetPath = this.resolveProfilePath(trayDir, matched.id);
    const fs = getNodeModule('fs');
    if (fs.existsSync(targetPath)) {
      fs.unlinkSync(targetPath);
    }

    const remainingProfiles = profiles.filter((p) => p.id !== matched.id);
    try {
      if (this.allProfileFilesLoaded(trayDir, remainingProfiles)) {
        pruneUnreferencedTrayVaultAssets(remainingProfiles, resolveTrayAssetsDir(trayDir));
      }
    } catch {
      // Non-fatal cleanup
    }

    return remainingProfiles.map(cloneTrayProfile);
  }

  private requireMutableProfile(
    scope: TrayScope,
    projectPath: string | null | undefined,
    projectName: string | null | undefined,
    profileId: string,
  ): { trayDir: string; profile: TrayProfile } {
    const trayDir = this.resolveWritableDir(scope, projectPath, projectName);
    this.resolveProfilePath(trayDir, profileId);
    const profiles = this.listProfilesInternal(scope, projectPath, projectName, true);
    const profile = this.findProfileById(profiles, profileId);
    if (!profile) {
      throw new Error(`Perfil de Trays não encontrado: ${profileId}`);
    }
    return { trayDir, profile };
  }

  /** Inserts or replaces a `TrayItem` inside the specified profile and persists atomically. */
  public upsertTrayItem(
    scope: TrayScope,
    projectPath: string | null | undefined,
    projectName: string | null | undefined,
    profileId: string,
    item: TrayItem,
  ): TrayProfile {
    const { trayDir, profile } = this.requireMutableProfile(
      scope,
      projectPath,
      projectName,
      profileId,
    );

    const now = new Date().toISOString();
    const sanitized = sanitizeTrayItem({ ...item, updatedAt: now });
    if (!sanitized) {
      throw new Error('Item de Tray inválido.');
    }
    const internalized = internalizeTrayItemAssets(sanitized, resolveTrayAssetsDir(trayDir));
    const readyItem = sanitizeTrayItem(internalized.item) ?? internalized.item;

    const idx = profile.items.findIndex((it) => it.id === readyItem.id);
    if (idx >= 0) {
      profile.items[idx] = readyItem;
    } else {
      profile.items.push(readyItem);
    }
    profile.updatedAt = now;

    this.writeProfile(trayDir, profile);
    return cloneTrayProfile(profile);
  }

  /** Removes a `TrayItem` by ID from the specified profile and persists atomically. */
  public removeTrayItem(
    scope: TrayScope,
    projectPath: string | null | undefined,
    projectName: string | null | undefined,
    profileId: string,
    trayId: string,
  ): TrayProfile {
    const { trayDir, profile } = this.requireMutableProfile(
      scope,
      projectPath,
      projectName,
      profileId,
    );

    const removedItem = profile.items.find((it) => it.id === trayId);
    profile.items = profile.items.filter((it) => it.id !== trayId);
    profile.updatedAt = new Date().toISOString();

    this.writeProfile(trayDir, profile);
    try {
      const allProfiles = this.listProfilesInternal(scope, projectPath, projectName, true);
      if (this.allProfileFilesLoaded(trayDir, allProfiles)) {
        pruneUnreferencedTrayVaultAssets(allProfiles, resolveTrayAssetsDir(trayDir));
      }
      if (removedItem) pruneTrayPreviewFrames(removedItem, allProfiles);
    } catch {
      // Non-fatal cleanup
    }
    return cloneTrayProfile(profile);
  }

  /** Duplicates an existing `TrayItem` within the profile with a unique ID and optional new name. */
  public duplicateTrayItem(
    scope: TrayScope,
    projectPath: string | null | undefined,
    projectName: string | null | undefined,
    profileId: string,
    trayId: string,
    newName?: string,
  ): TrayProfile {
    const { trayDir, profile } = this.requireMutableProfile(
      scope,
      projectPath,
      projectName,
      profileId,
    );

    const source = profile.items.find((it) => it.id === trayId);
    if (!source) {
      throw new Error(`Tray não encontrado: ${trayId}`);
    }

    const now = new Date().toISOString();
    const cloned = cloneTrayItem(source);
    cloned.id = makeUniqueId(
      `${source.id}-copy`,
      profile.items.map((it) => it.id),
      false,
    );
    cloned.name = sanitizeRequiredString(newName) ?? `${source.name} (cópia)`;
    cloned.createdAt = now;
    cloned.updatedAt = now;

    profile.items.push(cloned);
    profile.updatedAt = now;

    this.writeProfile(trayDir, profile);
    return cloneTrayProfile(profile);
  }

  /**
   * Searches Tray items using case-insensitive substring matching across `name`, `folder`,
   * and clip names, optionally constrained by `folder` prefix and/or `profileId`.
   */
  public searchTrayItems(
    scope: TrayScope,
    projectPath: string | null | undefined,
    projectName: string | null | undefined,
    query: string,
    folder?: string,
    profileId?: string,
  ): TrayItem[] {
    const profiles = this.listProfiles(scope, projectPath, projectName);
    const targetProfile = profileId ? this.findProfileById(profiles, profileId) : undefined;
    const targetProfiles = profileId ? (targetProfile ? [targetProfile] : []) : profiles;

    const cleanFolder = sanitizeFolderPath(folder).toLowerCase();
    const q = (query ?? '').trim().toLowerCase();

    const matches: TrayItem[] = [];
    for (const profile of targetProfiles) {
      for (const item of profile.items) {
        if (cleanFolder) {
          const itemFolder = item.folder.toLowerCase();
          if (itemFolder !== cleanFolder && !itemFolder.startsWith(`${cleanFolder}/`)) {
            continue;
          }
        }
        if (q) {
          const hit =
            item.name.toLowerCase().includes(q) ||
            item.folder.toLowerCase().includes(q) ||
            item.clips.some((clip) => clip.clipName.toLowerCase().includes(q));
          if (!hit) continue;
        }
        matches.push(cloneTrayItem(item));
      }
    }
    return matches;
  }

  /** Serializes a Tray profile in the versioned Albert export envelope (`version: 1`). */
  public exportTrayProfileJson(
    scope: TrayScope,
    projectPath: string | null | undefined,
    projectName: string | null | undefined,
    profileId: string,
  ): string {
    const { profile } = this.requireMutableProfile(scope, projectPath, projectName, profileId);
    return JSON.stringify(
      {
        kind: EXPORT_SCHEMA_KIND,
        version: EXPORT_SCHEMA_VERSION,
        profile: cloneTrayProfile(profile),
      },
      null,
      2,
    );
  }

  /**
   * Validates and imports an exported Tray profile JSON envelope, rejecting malformed schemas,
   * prototype-pollution keys anywhere in the payload, and unsafe `targetProfileId` values.
   */
  public importTrayProfileJson(
    scope: TrayScope,
    projectPath: string | null | undefined,
    projectName: string | null | undefined,
    rawJson: string,
    opts?: { targetProfileId?: string; name?: string },
  ): TrayProfile {
    const trayDir = this.resolveWritableDir(scope, projectPath, projectName);

    if (typeof rawJson !== 'string' || !rawJson.trim()) {
      throw new Error('JSON do perfil de Trays inválido.');
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson.replace(/^\uFEFF/, '')) as unknown;
    } catch {
      throw new Error('JSON do perfil de Trays malformado.');
    }

    if (hasUnsafeKeysDeep(parsed)) {
      throw new Error('JSON do perfil de Trays contém chaves inseguras.');
    }

    if (!isPlainObject(parsed)) {
      throw new Error('Esquema do perfil de Trays inválido.');
    }

    let rawProfile: Record<string, unknown>;
    if (
      parsed.kind === EXPORT_SCHEMA_KIND &&
      parsed.version === EXPORT_SCHEMA_VERSION &&
      isPlainObject(parsed.profile)
    ) {
      rawProfile = parsed.profile;
    } else if (parsed.kind === undefined && parsed.version === undefined && Array.isArray(parsed.items)) {
      rawProfile = parsed;
    } else if (
      parsed.kind === undefined &&
      parsed.version === undefined &&
      Array.isArray(parsed.profiles) &&
      parsed.profiles.length > 0 &&
      isPlainObject(parsed.profiles[0])
    ) {
      rawProfile = parsed.profiles[0];
    } else if (
      parsed.kind === undefined &&
      parsed.version === undefined &&
      Array.isArray(parsed.clips) &&
      typeof parsed.name === 'string'
    ) {
      rawProfile = {
        name: sanitizeRequiredString(opts?.name) ?? parsed.name,
        host: sanitizeHost(parsed.host) ?? 'PPRO',
        items: [parsed],
      };
    } else {
      throw new Error('Esquema do perfil de Trays inválido.');
    }

    if (rawProfile.id !== undefined && !isSafeProfileId(rawProfile.id)) {
      throw new Error('Identificador do perfil de Trays inválido.');
    }
    if (!Array.isArray(rawProfile.items)) {
      throw new Error('Lista de itens do perfil de Trays inválida.');
    }

    const sourceName = sanitizeRequiredString(rawProfile.name);
    if (!sourceName) {
      throw new Error('Nome do perfil de Trays inválido.');
    }
    const assignedName = sanitizeRequiredString(opts?.name) ?? sourceName;

    let explicitTargetId: string | undefined;
    if (opts?.targetProfileId !== undefined) {
      if (!isSafeProfileId(opts.targetProfileId)) {
        throw new Error('targetProfileId do perfil de Trays inválido.');
      }
      explicitTargetId = opts.targetProfileId;
    }

    // Validate full profile schema (e.g. host, items) BEFORE touching disk or seeding defaults.
    const now = new Date().toISOString();
    const preValidated = sanitizeTrayProfile({
      ...rawProfile,
      id: explicitTargetId ?? 'import-preview',
      name: assignedName,
      updatedAt: now,
    });
    if (!preValidated) {
      throw new Error('Perfil de Trays importado inválido.');
    }
    if (rawProfile.items.length > 0 && preValidated.items.length === 0) {
      throw new Error('Nenhum item válido encontrado no perfil de Trays importado.');
    }

    const profiles = this.listProfilesInternal(scope, projectPath, projectName, true);
    const assignedId =
      explicitTargetId ??
      makeUniqueId(slugifyId(assignedName), profiles.map((p) => p.id), true);

    const finalizedRaw: TrayProfile = {
      ...preValidated,
      id: assignedId,
    };
    const finalized = internalizeTrayProfileAssets(finalizedRaw, resolveTrayAssetsDir(trayDir)).profile;

    const caseMatch = explicitTargetId
      ? profiles.find((p) => p.id.toLowerCase() === explicitTargetId.toLowerCase() && p.id !== explicitTargetId)
      : undefined;

    this.writeProfile(trayDir, finalized);

    // After atomic write succeeds, normalize case-insensitive collisions on POSIX vs Windows NTFS
    if (caseMatch) {
      const fs = getNodeModule('fs');
      const path = getNodeModule('path');
      const expectedFileName = `${finalized.id}.json`;
      const oldFileName = `${caseMatch.id}.json`;
      const entries = fs.readdirSync(trayDir);
      const hasNewExact = entries.includes(expectedFileName);
      const hasOldExact = entries.includes(oldFileName);
      if (hasNewExact && hasOldExact) {
        fs.unlinkSync(path.join(trayDir, oldFileName));
      } else if (!hasNewExact && hasOldExact) {
        const oldFullPath = path.join(trayDir, oldFileName);
        const newFullPath = path.join(trayDir, expectedFileName);
        let lastRenameErr: unknown;
        let renamed = false;
        for (let attempt = 0; attempt < 5; attempt += 1) {
          try {
            fs.renameSync(oldFullPath, newFullPath);
            renamed = true;
            break;
          } catch (err) {
            lastRenameErr = err;
            const code = (err as { code?: string } | null)?.code;
            if (
              attempt === 4 ||
              (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES' && code !== 'EEXIST')
            ) {
              break;
            }
            sleepSyncMs(25 * (attempt + 1));
          }
        }
        if (!renamed) {
          throw lastRenameErr;
        }
      }
    }

    return cloneTrayProfile(finalized);
  }
}
