export type MediaKind = 'mogrt' | 'video' | 'audio' | 'image';

export const ASSET_EXTENSIONS: Record<string, MediaKind> = {
  '.mogrt': 'mogrt',
  '.mp4': 'video',
  '.mov': 'video',
  '.webm': 'video',
  '.avi': 'video',
  '.mkv': 'video',
  '.wav': 'audio',
  '.mp3': 'audio',
  '.aac': 'audio',
  '.m4a': 'audio',
  '.ogg': 'audio',
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.webp': 'image',
  '.psd': 'image',
};

export const IGNORED_DIR_NAMES = new Set<string>([
  '(footage)',
  '_tools',
  '_albertpreviews',
  '_previews',
  '_mister horse previews',
  'adobe after effects auto-save',
  'adobe premiere pro auto-save',
  'adobe premiere pro preview files',
  'adobe premiere pro captured audio',
  'adobe premiere pro video previews',
  '__pycache__',
  'node_modules',
  '.git',
  '.thumbs',
]);

export interface LibraryRootConfig {
  id: string;
  name: string;
  path: string;
  enabled: boolean;
}

export interface AssetItem {
  id: string;
  name: string;
  fileName: string;
  ext: string;
  kind: MediaKind;
  path: string;
  rootId: string;
  folderPath: string;
  relativeFolder: string;
  sizeBytes: number;
  mtimeMs: number;
  capsuleId?: string;
  capsuleName?: string;
  durationSeconds?: number;
  width?: number;
  height?: number;
}

export interface FolderNode {
  id: string;
  name: string;
  path: string;
  rootId: string;
  totalCount: number;
  directCount: number;
  children: FolderNode[];
}

export enum MogrtControlType {
  Checkbox = 1,
  Slider = 2,
  Angle = 3,
  Color = 4,
  Point2D = 5,
  Text = 6,
  Comment = 8,
  Point2DExt = 9,
  Group = 10,
  Dropdown = 13,
  Media = 14,
}

export interface MogrtControlDef {
  id: string;
  index: number;
  type: MogrtControlType;
  name: string;
  defaultValue: unknown;
  sliderMin?: number;
  sliderMax?: number;
  options?: string[];
  childrenIds?: string[];
  comment?: string;
  canEditFont?: boolean;
  canEditFontSize?: boolean;
  canEditFontStyle?: boolean;
  isDuration?: boolean;
}

export const CURRENT_MOGRT_DEFINITION_SCHEMA_VERSION = 2;

export interface MogrtDefinition {
  schemaVersion?: number;
  key: string;
  capsuleId: string;
  capsuleName: string;
  sourcePath: string;
  width: number;
  height: number;
  durationSeconds: number;
  frameRate: number;
  hasAudio: boolean;
  controls: MogrtControlDef[];
  usedFonts: string[];
  hasThumbPng: boolean;
  hasThumbMp4: boolean;
}

export interface PreviewAssets {
  schemaVersion?: number;
  posterPath: string | null;
  previewVideoPath: string | null;
  previewWebpPath: string | null;
  waveformPeaks: number[] | null;
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
}

export interface TextPropertyValue {
  text: string;
  fontFamily: string;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  variant: 'normal' | 'all_caps' | 'small_caps';
  canEditFont: boolean;
  canEditSize: boolean;
  canEditStyle: boolean;
}

export type RgbaColor01 = [number, number, number]; // [r, g, b] in 0..1

export interface RawClipParam {
  index: number;
  displayName: string;
  value: unknown;
  colorValue?: [number, number, number, number] | null; // [a,r,g,b] 0..255
  isColor: boolean;
  isTextJson: boolean;
}

export interface RawSelectedClipInfo {
  clipNodeId: string;
  clipName: string;
  mediaPath: string;
  projectItemName: string;
  startSeconds: number;
  endSeconds: number;
  durationSeconds: number;
  trackIndex: number;
  clipIndex: number;
  params: RawClipParam[];
}

export interface RawSelectionState {
  hasSequence: boolean;
  sequenceId: string | null;
  sequenceName: string | null;
  sequenceWidth: number;
  sequenceHeight: number;
  frameRate: number;
  totalSelectedClips: number;
  editableClips: RawSelectedClipInfo[];
  truncatedCount: number;
}

export interface EnrichedPropertyNode {
  id: string;
  name: string;
  kind: 'section' | 'group' | 'property';
  controlType?: MogrtControlType;
  paramIndex?: number;
  rawDisplayName?: string;
  value?: unknown;
  defaultValue?: unknown;
  sliderMin?: number;
  sliderMax?: number;
  options?: string[];
  comment?: string;
  graphicWidth?: number;
  graphicHeight?: number;
  isDuration?: boolean;
  children: EnrichedPropertyNode[];
}

export interface PresetRecord {
  id: string;
  name: string;
  templateKey: string;
  createdAt: string;
  valuesByParamName: Record<string, unknown>;
}

export interface PaletteRecord {
  id: string;
  name: string;
  colors: RgbaColor01[];
}

export type AlbertLanguage = 'en' | 'pt-BR';

export interface AlbertConfig {
  language?: AlbertLanguage;
  libraries: LibraryRootConfig[];
  bricksEnabled: boolean;
  ffmpegPath: string;
  ffprobePath: string;
  transitionCutMode: boolean;
  includeAudioOnInsert: boolean;
  keepTextsOnReplace: boolean;
  keepColorsOnReplace: boolean;
  prfpsetPaths?: string[];
  conciergePlayheadFallback?: boolean;
  conciergeExactCurve?: boolean;
  conciergeShortcut?: string;
  conciergeCommandShortcut?: string;
  activeValetProfileId?: string;
  valetInsertPlacement?: ValetInsertPlacement;
  valetTextMogrtPath?: string;
  valetStaggerFrames?: number;
  valetPinnedBottom?: boolean;
  /** The Valet pane takes the height of its buttons when it is the only tab of a stacked pane (default on). */
  valetFitHeight?: boolean;
  /** Dev branch only: show the Effects and Effect Controls panels (see shared/features.ts). */
  experimentalPanels?: boolean;
  valetPinnedHeight?: number;
  pinnedEffectFolders?: string[];
  /** The user's own folders for the effects captured in Trays (Plates panel): Tray id to folder name. Never touches the Tray itself. */
  trayEffectFolders?: Record<string, string>;
  updater?: UpdaterConfig;
}

export interface InsertMogrtPayload {
  mogrtPath: string;
  withAudio: boolean;
  asTransition: boolean;
  cutOffsetSeconds?: number;
  replaceSelected?: boolean;
  keepTexts?: boolean;
  keepColors?: boolean;
  keepTransform?: boolean;
}

export interface InsertMediaPayload {
  filePath: string;
  kind: Exclude<MediaKind, 'mogrt'>;
  asTransition?: boolean;
  /** False leaves the sound of a video out. */
  withAudio?: boolean;
}

export interface AnimatedKeyframeSnapshot {
  ticks: string;
  ticksNum?: number;
  seconds?: number;
  timecode?: string;
  value: unknown;
  interp: number;
}

export interface AnimatedSegmentInfo {
  index: number;
  startTicks: string;
  endTicks: string;
  startTimecode: string;
  endTimecode: string;
}

export interface AnimatedPropertyInfo {
  componentIndex: number;
  componentName: string;
  paramIndex: number;
  displayName: string;
  keyCount: number;
  keys: AnimatedKeyframeSnapshot[];
  segments: AnimatedSegmentInfo[];
}

export interface AnimatedPropertiesState {
  hasSequence: boolean;
  clipNodeId: string | null;
  clipName: string | null;
  fps: number;
  ticksPerFrame: number;
  properties: AnimatedPropertyInfo[];
}

export function isValidMediaExtension(ext: string): boolean {
  return ext.toLowerCase() in ASSET_EXTENSIONS;
}

export function classifyExtension(ext: string): MediaKind | null {
  return ASSET_EXTENSIONS[ext.toLowerCase()] ?? null;
}

export function isIgnoredDirName(name: string): boolean {
  return IGNORED_DIR_NAMES.has(name.toLowerCase());
}

const WAVEFORM_SIDECAR_RE = /\.(wav|wave|mp3|aif|aiff|flac|ogg|aac|m4a)\.(png|jpe?g|webp)$/i;

export function isWaveformSidecarFile(fileName: string): boolean {
  return WAVEFORM_SIDECAR_RE.test(fileName);
}

// ============================================================================
// Effects, Third-Party Plugins & Multi-Effect Stack Presets (.prfpset + Albert)
// ============================================================================

export type InstalledEffectCategory =
  | 'videoEffect'
  | 'audioEffect'
  | 'videoTransition'
  | 'audioTransition';

export interface InstalledEffectsCatalog {
  videoEffects: string[];
  audioEffects: string[];
  videoTransitions: string[];
  audioTransitions: string[];
}

export type ClipEffectParamKind = 'number' | 'boolean' | 'color' | 'point2d' | 'opaque';

export interface ClipEffectKeyframeSpec {
  ticks?: string;
  offsetRatio: number;
  relSeconds: number;
  outOffsetSeconds?: number;
  presetSpanSeconds?: number;
  value: unknown;
  interp: number;
  temporalFlags?: number;
  inVelocity?: number;
  inInfluence?: number;
  outVelocity?: number;
  outInfluence?: number;
  spatialInterp?: number;
  spatialFlags?: number;
  inTanX?: number;
  inTanY?: number;
  outTanX?: number;
  outTanY?: number;
}

export interface ClipEffectParamInfo {
  paramIndex: number;
  displayName: string;
  kind: ClipEffectParamKind;
  value: unknown;
  colorValue?: [number, number, number, number];
  isTimeVarying: boolean;
  keyCount: number;
  minValue?: number;
  maxValue?: number;
  keyframes?: ClipEffectKeyframeSpec[];
}

export interface ClipEffectComponentInfo {
  componentIndex: number;
  displayName: string;
  matchName: string;
  mediaType: 'video' | 'audio';
  isIntrinsic: boolean;
  properties: ClipEffectParamInfo[];
}

export interface ClipEffectsSelectionState {
  hasSequence: boolean;
  clipNodeId: string | null;
  clipName: string | null;
  trackLabel?: string | null;
  mediaType: 'video' | 'audio' | null;
  durationSeconds: number;
  fps: number;
  ticksPerFrame?: number;
  playheadRatio?: number;
  playheadSequenceTimecode?: string | null;
  sequenceWidth?: number;
  sequenceHeight?: number;
  components: ClipEffectComponentInfo[];
}

export interface EffectPresetParamSnapshot {
  paramIndex: number;
  displayName: string;
  kind: ClipEffectParamKind;
  value: unknown;
  colorValue?: [number, number, number, number];
  isTimeVarying?: boolean;
  keyframes?: ClipEffectKeyframeSpec[];
}

export type TransitionPlacement = 'auto' | 'start' | 'end' | 'both';

export const PLATES_FOLDER_NAME = 'Plates';
export const LEGACY_STACKS_FOLDER_NAME = 'Albert Stacks';

export function isPlatesFolderName(folderPath: string | undefined): boolean {
  const norm = String(folderPath ?? '').trim().toLowerCase();
  return norm === 'plates' || norm === 'albert stacks';
}

export interface EffectPresetComponentSnapshot {
  displayName: string;
  matchName: string;
  instanceName?: string;
  mediaType: 'video' | 'audio';
  effectKind?: InstalledEffectCategory;
  transitionDurationTicks?: number;
  transitionEdge?: 'start' | 'end' | 'auto';
  anchorType?: number;
  hasArbitraryData?: boolean;
  maskLost?: boolean;
  channelType?: number;
  channelCount?: number;
  params: EffectPresetParamSnapshot[];
}

export interface EffectStackPreset {
  id: string;
  name: string;
  folderPath: string;
  source: 'albert' | 'prfpset';
  sourceFile?: string;
  createdAt: string;
  components: EffectPresetComponentSnapshot[];
  maskLostEffects?: string[];
}

// ============================================================================
// Concierge Usage & Favorites
// ============================================================================

export type ConciergeFilterMode = 'all' | 'fx' | 'tr' | 'pre' | 'audio' | 'fav' | 'cmd';

export interface ConciergeUsageEntry {
  count: number;
  lastUsedMs: number;
}

export type ConciergeUsageMap = Record<string, ConciergeUsageEntry>;

// ============================================================================
// Etiquette (Audio Leveling & Loudness)
// ============================================================================

export type EtiquetteScope = 'track' | 'selection';
export type EtiquetteDestMode = 'safe' | 'replace' | 'track';
export type EtiquetteMergeMode = 'separate' | 'merge';

export interface EtiquetteDspOptions {
  targetDb: number;
  peakDb: number;
  highpassHz?: number;
  highpassQ?: number;
  noiseDb?: number;
  windowSec?: number;
  riseSec?: number;
  riseLeadSec?: number;
  downDbPerSec?: number;
  lookaheadSec?: number;
  gainLimitDb?: number;
  burstAboveDb?: number;
  burstBinMs?: number;
  burstLookaheadMs?: number;
  burstAttackMs?: number;
  burstReleaseMs?: number;
}

export interface EtiquettePrefs {
  scope: EtiquetteScope;
  mode: EtiquetteDestMode;
  merge: EtiquetteMergeMode;
  destIndex: number | null;
  targetDb: number;
  peakDb: number;
  noiseDb: number;
  highpassHz: number;
  gainLimitDb: number;
  downDbPerSec: number;
  riseSec: number;
}

export interface EtiquetteTrackInfo {
  index: number;
  name: string;
  clips: number;
  muted: boolean;
  locked: boolean;
  targeted: boolean;
}

export interface EtiquetteHostState {
  hasSequence: boolean;
  sequenceID: string | null;
  sequenceName: string | null;
  projectPath: string | null;
  selectedAudioClips: number;
  selectedClipsLocked: number;
  tracks: EtiquetteTrackInfo[];
}

export interface EtiquetteRenderTarget {
  label: string;
  kind: 'track' | 'selection';
  trackIndex?: number;
  startTicks: string;
  endTicks: string;
  clipNodeIds?: string[];
  wavPath: string;
}

export interface EtiquettePlacementSpan {
  startTicks: string;
  endTicks: string;
  outPath: string;
  trackIndex?: number;
  sourceTrackIndex?: number;
  replaced?: boolean;
  skippedForeign?: boolean;
}

export interface EtiquetteRunStats {
  measuredDb: number;
  finalDb: number;
  peakAfterDb: number;
  avgGainDb: number;
  minGainDb: number;
  maxGainDb: number;
  speechPct: number;
  activeSec: number;
  totalSec: number;
  dualMono: boolean;
}

export interface EtiquetteRunSummary {
  outputDir: string;
  processedCount: number;
  replacedCount: number;
  skippedForeignCount: number;
  destTrackName: string;
  notRestored: string[];
  stats: EtiquetteRunStats[];
  completedAt: string;
}

// ============================================================================
// Folio (Markdown Notes & Premiere Timecode/Sequence Chips)
// ============================================================================

export type FolioScope = 'project' | 'general';
export type FolioDrawerView = 'notes' | 'tasks' | 'links';

export interface FolioSequenceInfo {
  id: string;
  name: string;
  bin: string;
}

export interface FolioProjectState {
  hasProject: boolean;
  projectPath: string;
  projectName: string;
  activeSequence: { id: string; name: string } | null;
}

export interface FolioPlayheadInfo {
  sequenceID: string;
  name: string;
  ticks: string;
  timecode: string;
}

export interface FolioTaskItem {
  line: number;
  blockIndex: number;
  checked: boolean;
  text: string;
}

export interface FolioLinkItem {
  blockIndex: number;
  text: string;
  href: string;
}

export interface FolioChipRef {
  kind: 'time' | 'seq';
  seqId: string;
  ticks?: string;
  label: string;
}

export interface FolioNoteSummary {
  file: string;
  title: string;
  mtimeMs: number;
  sizeBytes: number;
  preview: string;
  todoOpenCount: number;
  todoDoneCount: number;
  tasks: FolioTaskItem[];
  links: FolioLinkItem[];
}

export interface FolioNoteDocument extends FolioNoteSummary {
  dir: string;
  markdown: string;
}

// ============================================================================
// Curves Panel Presets & Non-Destructive Baked Segment Metadata
// ============================================================================

export interface SavedCurvePreset {
  id: string;
  name: string;
  curve: [number, number, number, number];
  createdAt: string;
}

export interface CurveSegmentAnchorSnapshot {
  ticks: string;
  value: unknown;
  interp?: number;
}

export interface CurveSegmentMetaSpec {
  startTicks: string;
  endTicks: string;
  curve: [number, number, number, number];
  samples: number;
  bakedSampleCount?: number;
  startValue: unknown;
  endValue: unknown;
}

export interface CurveSegmentMetaRecord {
  key: string;
  clipNodeId: string;
  componentIndex: number;
  paramIndex: number;
  anchors: CurveSegmentAnchorSnapshot[];
  segments: Record<string, CurveSegmentMetaSpec>;
  updatedAt: string;
}

// ============================================================================
// Valet, Trays & Auto-Updater
// ============================================================================

export type AlbertHostKind = 'PPRO' | 'AEFT';

export type ValetModifierPage = 'normal' | 'alt' | 'shift';
export type ValetInsertPlacement = 'above-selection' | 'top' | 'first-free';

export type ValetToolId =
  | 'new-seq'
  | 'adj-layer'
  | 'solid'
  | 'text-mogrt'
  | 'nest'
  | 'freeze-frame'
  | 'paste-image'
  | 'flip'
  | 'remove-ease'
  | 'fill-frame'
  | 'close-gaps'
  | 'marker'
  | 'anchor-center'
  | 'stagger-clips';

export type ValetSlotAction =
  | {
      kind: 'tool';
      toolId: ValetToolId;
      variant?: 'default' | 'alt' | 'shift';
      colorHex?: string;
      frames?: number;
    }
  | { kind: 'effect'; effectName: string; isAudio?: boolean }
  | {
      kind: 'prfpset';
      presetId: string;
      presetPath: string;
      presetName: string;
      anchorType?: 'in' | 'out' | 'scale';
      curveMode?: 'baked' | 'exact';
    }
  | { kind: 'plate'; plateId: string }
  | { kind: 'mogrt'; assetPath: string; durationSec?: number }
  | { kind: 'tray'; trayId: string; mode?: 'insert' | 'apply' };

export interface ValetButtonSlot {
  label?: string;
  iconType: 'lucide' | 'badge';
  iconValue: string;
  accentColor?: string;
  action: ValetSlotAction;
}

export interface ValetButtonDef {
  id: string;
  order: number;
  normal: ValetButtonSlot;
  alt?: ValetButtonSlot;
  shift?: ValetButtonSlot;
}

export interface ValetProfile {
  id: string;
  name: string;
  host: AlbertHostKind;
  columns?: number;
  buttons: ValetButtonDef[];
  updatedAt: string;
}

export type TrayClipKind =
  | 'video'
  | 'audio'
  | 'nested'
  | 'adjustment'
  | 'mogrt'
  | 'still'
  | 'solid';

export interface TrayClipEffectSnapshot {
  effectName: string;
  matchName: string;
  isAudio?: boolean;
  enabled?: boolean;
  properties: EffectPresetParamSnapshot[];
}

export interface TrayClipEntry {
  id: string;
  linkGroupId?: string;
  clipName: string;
  kind: TrayClipKind;
  isAudio: boolean;
  startOffsetTicks: string;
  durationTicks: string;
  inPointTicks: string;
  outPointTicks: string;
  videoTrackOffset: number;
  audioTrackOffset: number;
  mediaPath?: string;
  mogrtPath?: string;
  isAdjustmentLayer?: boolean;
  syntheticSpec?: {
    kind: 'adjustment' | 'solid';
    colorHex?: string;
    width?: number;
    height?: number;
  };
  speed?: number;
  enabled?: boolean;
  effects: TrayClipEffectSnapshot[];
}

export interface TrayInsertOptions {
  action: 'insert' | 'apply';
  alignAt: 'playhead' | 'selection-start' | 'selection-center' | 'saved-time' | 'transition-cut';
  durationMode: 'saved' | 'trim-to-selection';
  trackPlacement: 'relative' | 'top' | 'first-free';
  collisionMode: 'stack-up' | 'overwrite';
}

/** Animated preview of a saved Tray: PNG frames (absolute paths) played back at `fps`. */
export interface TrayPreview {
  frames: string[];
  fps: number;
}

export interface TrayItem {
  id: string;
  name: string;
  folder: string;
  preview?: TrayPreview;
  host: AlbertHostKind;
  createdAt: string;
  updatedAt: string;
  totalDurationTicks: string;
  videoClipCount: number;
  audioClipCount: number;
  savedStartTicks: string;
  transitionCutOffsetTicks?: string;
  defaultInsertOptions: TrayInsertOptions;
  clips: TrayClipEntry[];
}

export interface TrayProfile {
  id: string;
  name: string;
  host: AlbertHostKind;
  items: TrayItem[];
  updatedAt: string;
}

export interface UpdaterConfig {
  manifestUrl: string;
  allowedHosts: string[];
  autoCheckOnStartup: boolean;
  lastCheckedAt?: string;
  lastSkippedVersion?: string;
}

export interface UpdaterManifest {
  version: string;
  releasedAt: string;
  notes: string[];
  minHostVersion?: string;
  packageUrl: string;
  sha256: string;
}

export interface UpdaterStateSnapshot {
  currentVersion: string;
  checking: boolean;
  downloading: boolean;
  availableManifest: UpdaterManifest | null;
  pendingResult: {
    status: 'pending' | 'installed' | 'failed';
    version?: string;
    message?: string;
  } | null;
  lastError: string | null;
}

export const DEFAULT_UPDATER_MANIFEST_URL =
  'https://github.com/willzmkv/Albert/releases/latest/download/albert-update.json';
export const DEFAULT_UPDATER_ALLOWED_HOSTS: string[] = [
  'github.com',
  '*.githubusercontent.com',
];

export interface SequenceFramePreviewResult {
  ok: boolean;
  dataUrl?: string;
  width?: number;
  height?: number;
  timecode?: string;
  errorCode?: string;
  message?: string;
}

export interface CurveBackupRecord {
  rangeStartTicks: string;
  rangeEndTicks: string;
  originalKeys: AnimatedKeyframeSnapshot[];
}

export interface CurvesKeyframeSnapshot {
  ticks: string;
  value: unknown;
  colorValue?: [number, number, number, number];
  interp: number;
}

export interface CurvesParamSnapshot {
  paramIndex: number;
  kind: string;
  value: unknown;
  colorValue?: [number, number, number, number];
  isTimeVarying: boolean;
  keyframes: CurvesKeyframeSnapshot[];
}

export interface CurvesHistoryState {
  clipNodeId: string;
  componentIndex: number;
  transformExisted: boolean;
  params: CurvesParamSnapshot[];
  curveMetaEntries: Record<string, CurveSegmentMetaRecord | null>;
  curveBackupEntries: Record<string, CurveBackupRecord | null>;
  curveStatusReadout: string | null;
}

export interface CurvesUndoEntry {
  clipNodeId: string;
  componentIndex: number;
  label: string;
  before: CurvesHistoryState;
  after: CurvesHistoryState;
}
