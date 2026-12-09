import type {
  AlbertHostKind,
  ValetButtonDef,
  ValetButtonSlot,
  ValetProfile,
  ValetSlotAction,
  ValetToolId,
} from '../shared/types';
import { backupCorruptFile, isPlainObject, isSafeRecordKey, readJsonResilient, writeAtomicJson } from './atomicFs';
import { getDefaultDataDir } from './configStore';
import { getNodeModule } from './fsBridge';

const VALET_PROFILES_FILE = 'valet-profiles.json';
const EXPORT_SCHEMA_KIND = 'albert-valet-profile';
const EXPORT_SCHEMA_VERSION = 1;

const MAX_LABEL_CHARS = 40;
const MAX_BADGE_CHARS = 5;
const BADGE_FALLBACK = 'FX';
const MIN_TOOL_FRAMES = 1;
const MAX_TOOL_FRAMES = 120;
const MAX_COLUMNS = 16;

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const VALID_HOSTS = new Set<AlbertHostKind>(['PPRO', 'AEFT']);
const VALID_VARIANTS = new Set<'default' | 'alt' | 'shift'>(['default', 'alt', 'shift']);
const VALID_ANCHOR_TYPES = new Set<'in' | 'out' | 'scale'>(['in', 'out', 'scale']);
const VALID_CURVE_MODES = new Set<'baked' | 'exact'>(['baked', 'exact']);
const VALID_TRAY_MODES = new Set<'insert' | 'apply'>(['insert', 'apply']);

const VALID_TOOL_IDS = new Set<ValetToolId>([
  'new-seq',
  'adj-layer',
  'solid',
  'text-mogrt',
  'nest',
  'freeze-frame',
  'paste-image',
  'flip',
  'remove-ease',
  'fill-frame',
  'close-gaps',
  'marker',
  'anchor-center',
  'stagger-clips',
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

function sanitizeHexColor(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return HEX_COLOR_RE.test(trimmed) ? trimmed : undefined;
}

function clampToolFrames(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const rounded = Math.round(value);
  return Math.max(MIN_TOOL_FRAMES, Math.min(MAX_TOOL_FRAMES, rounded));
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
    if (UNSAFE_KEYS.has(key)) return true;
    const child = (value as Record<string, unknown>)[key];
    if (hasUnsafeKeysDeep(child, seen)) return true;
  }
  return false;
}

function cloneAction(action: ValetSlotAction): ValetSlotAction {
  return { ...action };
}

function cloneSlot(slot: ValetButtonSlot): ValetButtonSlot {
  return {
    ...(slot.label !== undefined ? { label: slot.label } : {}),
    iconType: slot.iconType,
    iconValue: slot.iconValue,
    ...(slot.accentColor !== undefined ? { accentColor: slot.accentColor } : {}),
    action: cloneAction(slot.action),
  };
}

function cloneButton(button: ValetButtonDef): ValetButtonDef {
  return {
    id: button.id,
    order: button.order,
    normal: cloneSlot(button.normal),
    ...(button.alt ? { alt: cloneSlot(button.alt) } : {}),
    ...(button.shift ? { shift: cloneSlot(button.shift) } : {}),
  };
}

function cloneProfile(profile: ValetProfile): ValetProfile {
  return {
    id: profile.id,
    name: profile.name,
    host: profile.host,
    ...(profile.columns !== undefined ? { columns: profile.columns } : {}),
    buttons: profile.buttons.map(cloneButton),
    updatedAt: profile.updatedAt,
  };
}

function cloneProfiles(profiles: ValetProfile[]): ValetProfile[] {
  return profiles.map(cloneProfile);
}

function compactButtonOrders(buttons: ValetButtonDef[]): ValetButtonDef[] {
  return buttons.map((button, index) => ({
    ...cloneButton(button),
    order: index,
  }));
}

function slugifyProfileName(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!base || !isSafeRecordKey(base)) {
    return 'perfil';
  }
  return base;
}

function generateUniqueProfileId(name: string, existing: ValetProfile[]): string {
  const used = new Set(existing.map((p) => p.id.toLowerCase()));
  const base = slugifyProfileName(name);
  if (!used.has(base.toLowerCase())) return base;
  let suffix = 2;
  while (used.has(`${base}-${suffix}`.toLowerCase())) {
    suffix += 1;
  }
  return `${base}-${suffix}`;
}

function sanitizeTargetProfileId(value: unknown): string | undefined {
  const cleaned = sanitizeRequiredSafeId(value);
  if (!cleaned || /[\x00-\x1f\s]/.test(cleaned)) return undefined;
  return cleaned;
}

/** Validates and normalizes a `ValetSlotAction` discriminant, returning `null` if invalid. */
export function sanitizeValetSlotAction(raw: unknown): ValetSlotAction | null {
  if (!isPlainObject(raw)) return null;

  switch (raw.kind) {
    case 'tool': {
      if (typeof raw.toolId !== 'string' || !VALID_TOOL_IDS.has(raw.toolId as ValetToolId)) {
        return null;
      }
      const out: Extract<ValetSlotAction, { kind: 'tool' }> = {
        kind: 'tool',
        toolId: raw.toolId as ValetToolId,
      };
      if (
        typeof raw.variant === 'string' &&
        VALID_VARIANTS.has(raw.variant as 'default' | 'alt' | 'shift')
      ) {
        out.variant = raw.variant as 'default' | 'alt' | 'shift';
      }
      const colorHex = sanitizeHexColor(raw.colorHex);
      if (colorHex !== undefined) {
        out.colorHex = colorHex;
      }
      const frames = clampToolFrames(raw.frames);
      if (frames !== undefined) {
        out.frames = frames;
      }
      return out;
    }

    case 'effect': {
      const effectName = sanitizeRequiredString(raw.effectName);
      if (!effectName) return null;
      const out: Extract<ValetSlotAction, { kind: 'effect' }> = {
        kind: 'effect',
        effectName,
      };
      if (typeof raw.isAudio === 'boolean') {
        out.isAudio = raw.isAudio;
      }
      return out;
    }

    case 'prfpset': {
      const presetId = sanitizeRequiredSafeId(raw.presetId);
      const presetPath = sanitizeRequiredString(raw.presetPath);
      const presetName = sanitizeRequiredString(raw.presetName);
      if (!presetId || !presetPath || !presetName) return null;
      const out: Extract<ValetSlotAction, { kind: 'prfpset' }> = {
        kind: 'prfpset',
        presetId,
        presetPath,
        presetName,
      };
      if (
        typeof raw.anchorType === 'string' &&
        VALID_ANCHOR_TYPES.has(raw.anchorType as 'in' | 'out' | 'scale')
      ) {
        out.anchorType = raw.anchorType as 'in' | 'out' | 'scale';
      }
      if (
        typeof raw.curveMode === 'string' &&
        VALID_CURVE_MODES.has(raw.curveMode as 'baked' | 'exact')
      ) {
        out.curveMode = raw.curveMode as 'baked' | 'exact';
      }
      return out;
    }

    case 'plate': {
      const plateId = sanitizeRequiredSafeId(raw.plateId);
      if (!plateId) return null;
      return { kind: 'plate', plateId };
    }

    case 'mogrt': {
      const assetPath = sanitizeRequiredString(raw.assetPath);
      if (!assetPath) return null;
      const out: Extract<ValetSlotAction, { kind: 'mogrt' }> = {
        kind: 'mogrt',
        assetPath,
      };
      if (
        typeof raw.durationSec === 'number' &&
        Number.isFinite(raw.durationSec) &&
        raw.durationSec > 0
      ) {
        out.durationSec = raw.durationSec;
      }
      return out;
    }

    case 'tray': {
      const trayId = sanitizeRequiredSafeId(raw.trayId);
      if (!trayId) return null;
      const out: Extract<ValetSlotAction, { kind: 'tray' }> = {
        kind: 'tray',
        trayId,
      };
      if (typeof raw.mode === 'string' && VALID_TRAY_MODES.has(raw.mode as 'insert' | 'apply')) {
        out.mode = raw.mode as 'insert' | 'apply';
      }
      return out;
    }

    default:
      return null;
  }
}

/** Validates and normalizes a `ValetButtonSlot`, returning `null` if invalid. */
export function sanitizeValetButtonSlot(raw: unknown): ValetButtonSlot | null {
  if (!isPlainObject(raw)) return null;
  if (raw.iconType !== 'lucide' && raw.iconType !== 'badge') return null;

  const action = sanitizeValetSlotAction(raw.action);
  if (!action) return null;

  let iconValue: string;
  if (raw.iconType === 'badge') {
    const trimmed =
      typeof raw.iconValue === 'string'
        ? raw.iconValue.trim().slice(0, MAX_BADGE_CHARS).trim()
        : '';
    iconValue = trimmed.length > 0 ? trimmed : BADGE_FALLBACK;
  } else {
    const lucide = sanitizeRequiredString(raw.iconValue);
    if (!lucide) return null;
    iconValue = lucide;
  }

  const out: ValetButtonSlot = {
    iconType: raw.iconType,
    iconValue,
    action,
  };

  if (typeof raw.label === 'string') {
    const label = raw.label.trim().slice(0, MAX_LABEL_CHARS).trim();
    if (label.length > 0) {
      out.label = label;
    }
  }

  const accentColor = sanitizeHexColor(raw.accentColor);
  if (accentColor !== undefined) {
    out.accentColor = accentColor;
  }

  return out;
}

/** Validates and normalizes a `ValetButtonDef`, returning `null` if `id` or `normal` is invalid. */
export function sanitizeValetButtonDef(raw: unknown, fallbackOrder = 0): ValetButtonDef | null {
  if (!isPlainObject(raw)) return null;

  const id = sanitizeRequiredSafeId(raw.id);
  if (!id) return null;

  const normal = sanitizeValetButtonSlot(raw.normal);
  if (!normal) return null;

  const order =
    typeof raw.order === 'number' && Number.isFinite(raw.order) && raw.order >= 0
      ? Math.round(raw.order)
      : Math.max(0, Math.round(fallbackOrder));

  const out: ValetButtonDef = {
    id,
    order,
    normal,
  };

  if (raw.alt !== undefined) {
    const alt = sanitizeValetButtonSlot(raw.alt);
    if (alt) out.alt = alt;
  }

  if (raw.shift !== undefined) {
    const shift = sanitizeValetButtonSlot(raw.shift);
    if (shift) out.shift = shift;
  }

  return out;
}

/** Validates and normalizes a `ValetProfile`, compacting sequential button `order` `0..n-1`. */
export function sanitizeValetProfile(raw: unknown): ValetProfile | null {
  if (!isPlainObject(raw)) return null;

  const id = sanitizeRequiredSafeId(raw.id);
  const name = sanitizeRequiredString(raw.name);
  if (!id || !name) return null;

  let host: AlbertHostKind = 'PPRO';
  if (raw.host !== undefined) {
    if (typeof raw.host !== 'string' || !VALID_HOSTS.has(raw.host as AlbertHostKind)) {
      return null;
    }
    host = raw.host as AlbertHostKind;
  }

  if (!Array.isArray(raw.buttons)) return null;

  const seenButtonIds = new Set<string>();
  const validButtons: ValetButtonDef[] = [];
  for (let i = 0; i < raw.buttons.length; i += 1) {
    const button = sanitizeValetButtonDef(raw.buttons[i], i);
    if (!button || seenButtonIds.has(button.id)) continue;
    seenButtonIds.add(button.id);
    validButtons.push(button);
  }

  validButtons.sort((a, b) => a.order - b.order);
  const buttons = compactButtonOrders(validButtons);

  let columns: number | undefined;
  if (typeof raw.columns === 'number' && Number.isFinite(raw.columns)) {
    columns = Math.max(0, Math.min(MAX_COLUMNS, Math.round(raw.columns)));
  }

  const updatedAt = sanitizeRequiredString(raw.updatedAt) ?? new Date().toISOString();

  return {
    id,
    name,
    host,
    ...(columns !== undefined ? { columns } : {}),
    buttons,
    updatedAt,
  };
}

function sanitizeProfileList(raw: unknown): ValetProfile[] {
  if (!Array.isArray(raw)) return [];
  const seenIds = new Set<string>();
  const profiles: ValetProfile[] = [];
  for (const entry of raw) {
    const profile = sanitizeValetProfile(entry);
    if (!profile || seenIds.has(profile.id)) continue;
    seenIds.add(profile.id);
    profiles.push(profile);
  }
  return profiles;
}

/** Creates the seeded default Valet profile list (`default-albert`) with all 14 native tools. */
export function createDefaultValetProfiles(): ValetProfile[] {
  const now = new Date().toISOString();
  const buttons: ValetButtonDef[] = [
    {
      id: 'tool-new-seq',
      order: 0,
      normal: {
        label: 'Nova Seq.',
        iconType: 'lucide',
        iconValue: 'Clapperboard',
        action: { kind: 'tool', toolId: 'new-seq' },
      },
      alt: {
        label: 'Seq. Custom',
        iconType: 'lucide',
        iconValue: 'PlusSquare',
        action: { kind: 'tool', toolId: 'new-seq', variant: 'alt' },
      },
    },
    {
      id: 'tool-adj-layer',
      order: 1,
      normal: {
        label: 'Ajuste',
        iconType: 'lucide',
        iconValue: 'Layers',
        action: { kind: 'tool', toolId: 'adj-layer' },
      },
    },
    {
      id: 'tool-solid',
      order: 2,
      normal: {
        label: 'Sólido',
        iconType: 'lucide',
        iconValue: 'Square',
        action: { kind: 'tool', toolId: 'solid' },
      },
      alt: {
        label: 'Sólido Branco',
        iconType: 'lucide',
        iconValue: 'Square',
        accentColor: '#FFFFFF',
        action: { kind: 'tool', toolId: 'solid', variant: 'alt', colorHex: '#FFFFFF' },
      },
    },
    {
      id: 'tool-text-mogrt',
      order: 3,
      normal: {
        label: 'Texto',
        iconType: 'lucide',
        iconValue: 'Type',
        action: { kind: 'tool', toolId: 'text-mogrt' },
      },
    },
    {
      id: 'tool-nest',
      order: 4,
      normal: {
        label: 'Aninhar',
        iconType: 'lucide',
        iconValue: 'Box',
        action: { kind: 'tool', toolId: 'nest' },
      },
    },
    {
      id: 'tool-freeze-frame',
      order: 5,
      normal: {
        label: 'Congelar',
        iconType: 'lucide',
        iconValue: 'Snowflake',
        action: { kind: 'tool', toolId: 'freeze-frame' },
      },
      alt: {
        label: 'Congelar Fim',
        iconType: 'lucide',
        iconValue: 'Camera',
        action: { kind: 'tool', toolId: 'freeze-frame', variant: 'alt' },
      },
      shift: {
        label: 'Frame Hold',
        iconType: 'lucide',
        iconValue: 'Film',
        action: { kind: 'tool', toolId: 'freeze-frame', variant: 'shift' },
      },
    },
    {
      id: 'tool-paste-image',
      order: 6,
      normal: {
        label: 'Colar Img.',
        iconType: 'lucide',
        iconValue: 'ClipboardPaste',
        action: { kind: 'tool', toolId: 'paste-image' },
      },
    },
    {
      id: 'tool-flip',
      order: 7,
      normal: {
        label: 'Espelhar H',
        iconType: 'lucide',
        iconValue: 'FlipHorizontal2',
        action: { kind: 'tool', toolId: 'flip' },
      },
      alt: {
        label: 'Espelhar V',
        iconType: 'lucide',
        iconValue: 'FlipVertical2',
        action: { kind: 'tool', toolId: 'flip', variant: 'alt' },
      },
    },
    {
      id: 'tool-remove-ease',
      order: 8,
      normal: {
        label: 'Sem Ease',
        iconType: 'lucide',
        iconValue: 'Spline',
        action: { kind: 'tool', toolId: 'remove-ease' },
      },
    },
    {
      id: 'tool-fill-frame',
      order: 9,
      normal: {
        label: 'Preencher',
        iconType: 'lucide',
        iconValue: 'Maximize2',
        action: { kind: 'tool', toolId: 'fill-frame' },
      },
      alt: {
        label: 'Ajustar',
        iconType: 'lucide',
        iconValue: 'Scan',
        action: { kind: 'tool', toolId: 'fill-frame', variant: 'alt' },
      },
    },
    {
      id: 'tool-close-gaps',
      order: 10,
      normal: {
        label: 'Fechar Vãos',
        iconType: 'lucide',
        iconValue: 'FoldHorizontal',
        action: { kind: 'tool', toolId: 'close-gaps' },
      },
      alt: {
        label: 'Vãos Selec.',
        iconType: 'lucide',
        iconValue: 'ArrowLeftRight',
        action: { kind: 'tool', toolId: 'close-gaps', variant: 'alt' },
      },
    },
    {
      id: 'tool-marker',
      order: 11,
      normal: {
        label: 'Marcador',
        iconType: 'lucide',
        iconValue: 'Bookmark',
        action: { kind: 'tool', toolId: 'marker' },
      },
      alt: {
        label: 'Marc. Nota',
        iconType: 'lucide',
        iconValue: 'BookmarkPlus',
        action: { kind: 'tool', toolId: 'marker', variant: 'alt' },
      },
    },
    {
      id: 'tool-anchor-center',
      order: 12,
      normal: {
        label: 'Âncora Centro',
        iconType: 'lucide',
        iconValue: 'Crosshair',
        action: { kind: 'tool', toolId: 'anchor-center' },
      },
    },
    {
      id: 'tool-stagger-clips',
      order: 13,
      normal: {
        label: 'Escalonar',
        iconType: 'lucide',
        iconValue: 'AlignStartVertical',
        action: { kind: 'tool', toolId: 'stagger-clips' },
      },
    },
  ];

  return [
    {
      id: 'default-albert',
      name: 'Padrão Albert',
      host: 'PPRO',
      columns: 0,
      buttons,
      updatedAt: now,
    },
  ];
}

export interface ValetStoreOptions {
  dataDir?: string;
}

/** Manages Valet profiles, button pinning, ordering, and profile import/export on disk. */
export class ValetStore {
  public readonly dataDir: string;
  private lastGoodProfiles: ValetProfile[] | null = null;

  constructor(options: ValetStoreOptions = {}) {
    this.dataDir = options.dataDir ?? getDefaultDataDir();
  }

  private filePath(): string {
    const path = getNodeModule('path');
    return path.join(this.dataDir, VALET_PROFILES_FILE);
  }

  private loadProfilesInternal(forMutation: boolean): ValetProfile[] {
    const file = this.filePath();
    const res = readJsonResilient(file);

    if (res.status === 'missing') {
      const defaults = createDefaultValetProfiles();
      writeAtomicJson(file, defaults);
      this.lastGoodProfiles = cloneProfiles(defaults);
      return cloneProfiles(defaults);
    }

    if (res.status === 'io-error') {
      if (forMutation) {
        throw res.error instanceof Error
          ? res.error
          : new Error('Could not read valet-profiles.json');
      }
      return this.lastGoodProfiles
        ? cloneProfiles(this.lastGoodProfiles)
        : cloneProfiles(createDefaultValetProfiles());
    }

    if (res.status === 'corrupt') {
      backupCorruptFile(file);
      const defaults = createDefaultValetProfiles();
      writeAtomicJson(file, defaults);
      this.lastGoodProfiles = cloneProfiles(defaults);
      return cloneProfiles(defaults);
    }

    const sanitized = sanitizeProfileList(res.data);
    if (sanitized.length === 0) {
      if (!(Array.isArray(res.data) && res.data.length === 0)) {
        backupCorruptFile(file);
      }
      const defaults = createDefaultValetProfiles();
      writeAtomicJson(file, defaults);
      this.lastGoodProfiles = cloneProfiles(defaults);
      return cloneProfiles(defaults);
    }

    this.lastGoodProfiles = cloneProfiles(sanitized);
    return cloneProfiles(sanitized);
  }

  public loadProfiles(): ValetProfile[] {
    return this.loadProfilesInternal(false);
  }

  private loadProfilesForMutation(): ValetProfile[] {
    return this.loadProfilesInternal(true);
  }

  public saveProfiles(profiles: ValetProfile[]): ValetProfile[] {
    const sanitized = sanitizeProfileList(profiles);
    const next = sanitized.length > 0 ? sanitized : createDefaultValetProfiles();
    writeAtomicJson(this.filePath(), next);
    this.lastGoodProfiles = cloneProfiles(next);
    return cloneProfiles(next);
  }

  private findProfileById(profiles: ValetProfile[], profileId: string): ValetProfile | undefined {
    const exact = profiles.find((p) => p.id === profileId);
    if (exact) return exact;
    const lower = profileId.toLowerCase();
    return profiles.find((p) => p.id.toLowerCase() === lower);
  }

  private findProfileIndexById(profiles: ValetProfile[], profileId: string): number {
    const exactIdx = profiles.findIndex((p) => p.id === profileId);
    if (exactIdx >= 0) return exactIdx;
    const lower = profileId.toLowerCase();
    return profiles.findIndex((p) => p.id.toLowerCase() === lower);
  }

  public createProfile(
    name: string,
    opts?: { copyFromProfileId?: string; host?: AlbertHostKind; columns?: number },
  ): ValetProfile {
    const cleanName = sanitizeRequiredString(name);
    if (!cleanName) {
      throw new Error('Nome do perfil do Valet nao pode ser vazio.');
    }

    const profiles = this.loadProfilesForMutation();
    const source = opts?.copyFromProfileId
      ? this.findProfileById(profiles, opts.copyFromProfileId)
      : undefined;

    const host: AlbertHostKind =
      opts?.host && VALID_HOSTS.has(opts.host) ? opts.host : source?.host ?? 'PPRO';
    const columns =
      typeof opts?.columns === 'number' && Number.isFinite(opts.columns)
        ? Math.max(0, Math.min(MAX_COLUMNS, Math.round(opts.columns)))
        : source?.columns ?? 0;

    const created: ValetProfile = {
      id: generateUniqueProfileId(cleanName, profiles),
      name: cleanName,
      host,
      columns,
      buttons: source ? compactButtonOrders(source.buttons) : [],
      updatedAt: new Date().toISOString(),
    };

    const saved = this.saveProfiles([...profiles, created]);
    return cloneProfile(this.findProfileById(saved, created.id) ?? created);
  }

  public upsertProfile(profile: ValetProfile): ValetProfile {
    const sanitized = sanitizeValetProfile({
      ...profile,
      updatedAt: new Date().toISOString(),
    });
    if (!sanitized) {
      throw new Error('Perfil do Valet invalido.');
    }

    const profiles = this.loadProfilesForMutation();
    const idx = this.findProfileIndexById(profiles, sanitized.id);
    if (idx >= 0) {
      profiles[idx] = { ...sanitized, id: profiles[idx].id };
    } else {
      profiles.push(sanitized);
    }

    const saved = this.saveProfiles(profiles);
    return cloneProfile(this.findProfileById(saved, sanitized.id) ?? sanitized);
  }

  public deleteProfile(profileId: string): ValetProfile[] {
    const profiles = this.loadProfilesForMutation();
    const matched = this.findProfileById(profiles, profileId);
    if (!matched) {
      throw new Error(`Perfil do Valet nao encontrado: ${profileId}`);
    }
    if (profiles.length <= 1) {
      throw new Error('Nao e possivel excluir o ultimo perfil do Valet.');
    }

    const next = profiles.filter((p) => p.id !== matched.id);
    return this.saveProfiles(next);
  }

  public upsertButton(profileId: string, button: ValetButtonDef): ValetProfile {
    const profiles = this.loadProfilesForMutation();
    const profile = this.findProfileById(profiles, profileId);
    if (!profile) {
      throw new Error(`Perfil do Valet nao encontrado: ${profileId}`);
    }

    const sanitizedButton = sanitizeValetButtonDef(button, profile.buttons.length);
    if (!sanitizedButton) {
      throw new Error('Botao do Valet invalido.');
    }

    const nextButtons = [...profile.buttons];
    const existingIdx = nextButtons.findIndex((b) => b.id === sanitizedButton.id);
    if (existingIdx >= 0) {
      nextButtons[existingIdx] = sanitizedButton;
    } else {
      nextButtons.push(sanitizedButton);
    }

    nextButtons.sort((a, b) => a.order - b.order);
    profile.buttons = compactButtonOrders(nextButtons);
    profile.updatedAt = new Date().toISOString();

    const saved = this.saveProfiles(profiles);
    return cloneProfile(this.findProfileById(saved, profile.id) ?? profile);
  }

  public removeButton(profileId: string, buttonId: string): ValetProfile {
    const profiles = this.loadProfilesForMutation();
    const profile = this.findProfileById(profiles, profileId);
    if (!profile) {
      throw new Error(`Perfil do Valet nao encontrado: ${profileId}`);
    }

    profile.buttons = compactButtonOrders(profile.buttons.filter((b) => b.id !== buttonId));
    profile.updatedAt = new Date().toISOString();

    const saved = this.saveProfiles(profiles);
    return cloneProfile(this.findProfileById(saved, profile.id) ?? profile);
  }

  public reorderButtons(profileId: string, orderedIds: string[]): ValetProfile {
    const profiles = this.loadProfilesForMutation();
    const profile = this.findProfileById(profiles, profileId);
    if (!profile) {
      throw new Error(`Perfil do Valet nao encontrado: ${profileId}`);
    }

    const byId = new Map(profile.buttons.map((b) => [b.id, b]));
    const seen = new Set<string>();
    const reordered: ValetButtonDef[] = [];

    for (const id of orderedIds) {
      if (typeof id !== 'string' || seen.has(id)) continue;
      const match = byId.get(id);
      if (!match) continue;
      seen.add(id);
      reordered.push(match);
    }

    for (const button of profile.buttons) {
      if (!seen.has(button.id)) {
        reordered.push(button);
      }
    }

    profile.buttons = compactButtonOrders(reordered);
    profile.updatedAt = new Date().toISOString();

    const saved = this.saveProfiles(profiles);
    return cloneProfile(this.findProfileById(saved, profile.id) ?? profile);
  }

  public exportProfileJson(profileId: string): string {
    const profiles = this.loadProfiles();
    const profile = this.findProfileById(profiles, profileId);
    if (!profile) {
      throw new Error(`Perfil do Valet nao encontrado: ${profileId}`);
    }

    return JSON.stringify(
      {
        version: EXPORT_SCHEMA_VERSION,
        kind: EXPORT_SCHEMA_KIND,
        profile: cloneProfile(profile),
      },
      null,
      2,
    );
  }

  public importProfileJson(
    rawJson: string,
    opts?: { targetProfileId?: string; name?: string },
  ): ValetProfile {
    if (typeof rawJson !== 'string' || !rawJson.trim()) {
      throw new Error('JSON do perfil Valet invalido.');
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson.replace(/^\uFEFF/, '')) as unknown;
    } catch {
      throw new Error('JSON do perfil Valet malformado.');
    }

    if (hasUnsafeKeysDeep(parsed)) {
      throw new Error('JSON do perfil Valet contem chaves inseguras.');
    }

    if (!isPlainObject(parsed)) {
      throw new Error('Esquema do perfil Valet invalido.');
    }

    let rawProfile: Record<string, unknown>;
    if (
      parsed.version === EXPORT_SCHEMA_VERSION &&
      parsed.kind === EXPORT_SCHEMA_KIND &&
      isPlainObject(parsed.profile)
    ) {
      rawProfile = parsed.profile;
    } else if (
      parsed.kind === undefined &&
      parsed.version === undefined &&
      Array.isArray(parsed.buttons)
    ) {
      rawProfile = parsed;
    } else if (
      parsed.kind === undefined &&
      parsed.version === undefined &&
      Array.isArray(parsed.profiles) &&
      parsed.profiles.length > 0 &&
      isPlainObject(parsed.profiles[0])
    ) {
      rawProfile = parsed.profiles[0];
    } else {
      throw new Error('Esquema do perfil Valet invalido.');
    }

    if (
      rawProfile.id !== undefined &&
      !sanitizeRequiredSafeId(rawProfile.id)
    ) {
      throw new Error('Identificador do perfil Valet invalido.');
    }
    if (!Array.isArray(rawProfile.buttons)) {
      throw new Error('Lista de botoes do perfil Valet invalida.');
    }

    const sourceName = sanitizeRequiredString(rawProfile.name);
    if (!sourceName) {
      throw new Error('Nome do perfil Valet invalido.');
    }
    const rawName = sanitizeRequiredString(opts?.name) ?? sourceName;

    let explicitTargetId: string | undefined;
    if (opts?.targetProfileId !== undefined) {
      explicitTargetId = sanitizeTargetProfileId(opts.targetProfileId);
      if (!explicitTargetId) {
        throw new Error('targetProfileId do perfil Valet invalido.');
      }
    }

    // Validate full profile schema BEFORE loading/seeding default profiles on disk.
    const now = new Date().toISOString();
    const preValidated = sanitizeValetProfile({
      ...rawProfile,
      id: explicitTargetId ?? 'import-preview',
      name: rawName,
      updatedAt: now,
    });
    if (!preValidated) {
      throw new Error('Perfil Valet importado invalido.');
    }
    if (rawProfile.buttons.length > 0 && preValidated.buttons.length === 0) {
      throw new Error('Nenhum botao valido encontrado no perfil Valet importado.');
    }

    const profiles = this.loadProfilesForMutation();
    const existingIdx = explicitTargetId
      ? this.findProfileIndexById(profiles, explicitTargetId)
      : -1;
    const assignedId =
      existingIdx >= 0
        ? profiles[existingIdx].id
        : explicitTargetId ?? generateUniqueProfileId(rawName, profiles);

    const sanitized: ValetProfile = {
      ...preValidated,
      id: assignedId,
    };

    if (existingIdx >= 0) {
      profiles[existingIdx] = sanitized;
    } else {
      profiles.push(sanitized);
    }

    const saved = this.saveProfiles(profiles);
    return cloneProfile(this.findProfileById(saved, sanitized.id) ?? sanitized);
  }
}
