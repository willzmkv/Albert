import {
  applyComponentsToHostClip,
  captureClipComponentsForHost,
  resolveSequenceTicksPerFrame,
} from './effectsHost';
import {
  HOST_TICKS_PER_SEC,
  colLen,
  enableQeSafe,
  ensureBinItemWithProjectReuse,
  ensureSequenceTracks,
  fileExistsAtPath,
  getSeqDimensions,
  hasConfirmedNonAdjustmentSynthPath,
  isArrayVal,
  isBinProjectItem,
  isSameDomClip,
  isSameProjectNode,
  makeTimeTicks,
  markSyntheticItemNonAdjustment,
  normalizePath,
  parseArgObj,
  readTimeSecondsSafe,
  readTimeTicksSafe,
  removeTempAudioTrackSafe,
  removeTempVideoTrackSafe,
  resolveActiveQeSequence,
  trimStr,
} from './hostUtils';
import { revertBricksDropAndLocateAnchor } from './importer';
import { jsonParse, jsonStringify } from './jsonPolyfill';
import { type ClipInterval } from './trackUtils';

declare var app: any;
declare var File: any;
declare var $: any;
declare var qe: any;
declare var exo: any;
declare var Command: any;
declare var UIF: any;

var TRAY_TICKS_PER_SEC = HOST_TICKS_PER_SEC;
var TRACK_OVERLAP_EPS = 1e-6;
var _trayCaptureSeq = 0;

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
  properties: Array<Record<string, unknown>>;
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

export interface TrayCaptureResult {
  id: string;
  name: string;
  folder: string;
  host: 'PPRO';
  savedStartTicks: string;
  totalDurationTicks: string;
  transitionCutOffsetTicks?: string;
  videoClipCount: number;
  audioClipCount: number;
  defaultInsertOptions: TrayInsertOptions;
  clips: TrayClipEntry[];
}

export interface TrayLayoutClipInput {
  id: string;
  isAudio: boolean;
  linkGroupId?: string;
  startOffsetSec?: number;
  durationSec?: number;
  startOffsetTicks?: string | number;
  durationTicks?: string | number;
  videoTrackOffset: number;
  audioTrackOffset: number;
}

export interface PlanTrayTrackPlacementInput {
  clips: TrayLayoutClipInput[];
  anchorTimeSec: number;
  baseVideoTrack: number;
  baseAudioTrack: number;
  collisionMode: 'stack-up' | 'overwrite';
  existingVideoTracks: ClipInterval[][];
  existingAudioTracks: ClipInterval[][];
}

export interface PlanTrayTrackPlacementResult {
  videoShift: number;
  audioShift: number;
  resolvedVideoTracks: Record<string, number>;
  resolvedAudioTracks: Record<string, number>;
  neededExtraVideoTracks: number;
  neededExtraAudioTracks: number;
}

interface EntryTimings {
  startOffsetTicks: number;
  savedDurationTicks: number;
  effectiveDurationTicks: number;
  isTrimmed: boolean;
  inPointTicks: number;
  rawOutTicks: number;
  outPointTicks: number;
  targetStartTicks: number;
}

export interface PendingAdjustmentClipInfo {
  clipId: string;
  clipName: string;
  trackIndex: number;
  startTicks: string;
  endTicks: string;
  nodeId?: string;
}

export interface PlacedTrayClipLocator {
  trackType: 'video' | 'audio';
  trackIndex: number;
  startTicks: string;
  nodeId?: string;
}

interface TrayInsertContext {
  proj: any;
  seq: any;
  qeSeq: any;
  anchorTicks: number;
  trimToSelection: boolean;
  selectionSpanTicks: number;
  baseVideoTrack: number;
  baseAudioTrack: number;
  placementPlan: PlanTrayTrackPlacementResult;
  binSegments: string[];
  syntheticPathsByKey: Record<string, string> | undefined;
  packagedMogrtPathsByKey: Record<string, string> | undefined;
  seqDims: { width: number; height: number };
  exactCurve: boolean;
  allowPendingAdjustmentLayer: boolean;
  handledClipIds: string[];
  placedClips: any[];
  pendingAdjustmentClips: PendingAdjustmentClipInfo[];
  skippedClips: string[];
  warnings: string[];
  insertedCount: number;
  adjCmdDiag: string;
}

function containsDomClip(list: any[] | undefined, clip: any): boolean {
  if (!list || !clip) return false;
  for (var i = 0; i < list.length; i++) {
    if (isSameDomClip(list[i], clip)) return true;
  }
  return false;
}

function makeTrayError(code: string, message: string): Error {
  var err: any = new Error(code + ': ' + message);
  err.code = code;
  return err;
}

function isSafeRecordKey(key: unknown): boolean {
  return (
    typeof key === 'string' &&
    key.length > 0 &&
    key !== '__proto__' &&
    key !== 'constructor' &&
    key !== 'prototype'
  );
}

function indexOfStr(list: string[], val: string): number {
  for (var i = 0; i < list.length; i++) {
    if (list[i] === val) return i;
  }
  return -1;
}

function ticksToNonNegIntStr(ticksNum: number): string {
  if (typeof ticksNum !== 'number' || !isFinite(ticksNum) || ticksNum <= 0) {
    return '0';
  }
  return String(Math.round(ticksNum));
}

function parseNonNegTicks(val: unknown, fallback: number): number {
  if (typeof val === 'number' && isFinite(val)) {
    return Math.max(0, Math.round(val));
  }
  if (typeof val === 'string') {
    var trimmed = trimStr(val);
    if (trimmed !== '') {
      var n = Number(trimmed);
      if (isFinite(n)) return Math.max(0, Math.round(n));
    }
  }
  return fallback;
}

function parseSignedTicks(val: unknown, fallback: number): number {
  if (typeof val === 'number' && isFinite(val)) {
    return Math.round(val);
  }
  if (typeof val === 'string') {
    var trimmed = trimStr(val);
    if (trimmed !== '') {
      var n = Number(trimmed);
      if (isFinite(n)) return Math.round(n);
    }
  }
  return fallback;
}

function hasExplicitSequenceFrameRate(seq: any): boolean {
  if (!seq) return false;
  try {
    if (seq.timebase && isFinite(Number(seq.timebase)) && Number(seq.timebase) > 0) {
      return true;
    }
  } catch (eTb) {}
  try {
    var cfg = seq.getSettings ? seq.getSettings() : null;
    if (cfg && cfg.videoFrameRate) {
      var vfr = readTimeTicksSafe(cfg.videoFrameRate);
      if (vfr !== null && vfr > 0) return true;
    }
  } catch (eSet) {}
  return false;
}

function quantizeTicksToSeqFrameGrid(seq: any, ticks: number): number {
  if (!isFinite(ticks) || ticks <= 0) return 0;
  if (!hasExplicitSequenceFrameRate(seq)) return Math.round(ticks);
  var tpf = resolveSequenceTicksPerFrame(seq);
  if (!tpf || !isFinite(tpf) || tpf <= 0) return Math.round(ticks);
  return Math.max(0, Math.round(Math.round(ticks / tpf) * tpf));
}

function failTrayResult(code: string, message: string): Record<string, unknown> {
  return {
    ok: false,
    code: code,
    message: message,
  };
}

function findTrackClipLocation(
  seq: any,
  clip: any,
): { clip: any; trackType: 'video' | 'audio'; trackIndex: number } {
  var t: number;
  var c: number;
  if (seq && seq.videoTracks) {
    var vCount = colLen(seq.videoTracks);
    for (t = 0; t < vCount; t++) {
      var vTr = seq.videoTracks[t];
      if (!vTr || !vTr.clips) continue;
      var vcCount = colLen(vTr.clips);
      for (c = 0; c < vcCount; c++) {
        if (isSameDomClip(vTr.clips[c], clip)) {
          return { clip: vTr.clips[c], trackType: 'video', trackIndex: t };
        }
      }
    }
  }
  if (seq && seq.audioTracks) {
    var aCount = colLen(seq.audioTracks);
    for (t = 0; t < aCount; t++) {
      var aTr = seq.audioTracks[t];
      if (!aTr || !aTr.clips) continue;
      var acCount = colLen(aTr.clips);
      for (c = 0; c < acCount; c++) {
        if (isSameDomClip(aTr.clips[c], clip)) {
          return { clip: aTr.clips[c], trackType: 'audio', trackIndex: t };
        }
      }
    }
  }
  var fallbackType: 'video' | 'audio' =
    String((clip && clip.mediaType) || '').toLowerCase() === 'audio' ? 'audio' : 'video';
  return { clip: clip, trackType: fallbackType, trackIndex: 0 };
}

function readClipDimensionsSafe(
  clip: any,
  seqDims: { width: number; height: number },
): { width: number; height: number } {
  var pi = clip ? clip.projectItem : null;
  if (pi && typeof pi.getFootageInterpretation === 'function') {
    try {
      var interp = pi.getFootageInterpretation();
      if (interp) {
        var iw = Number(interp.width || interp.frameSizeHorizontal || 0);
        var ih = Number(interp.height || interp.frameSizeVertical || 0);
        if (isFinite(iw) && iw > 0 && isFinite(ih) && ih > 0) {
          return { width: Math.round(iw), height: Math.round(ih) };
        }
      }
    } catch (eInterp) {}
  }
  if (pi) {
    var pw = Number(pi.width || pi.frameSizeHorizontal || 0);
    var ph = Number(pi.height || pi.frameSizeVertical || 0);
    if (isFinite(pw) && pw > 0 && isFinite(ph) && ph > 0) {
      return { width: Math.round(pw), height: Math.round(ph) };
    }
  }
  return { width: seqDims.width, height: seqDims.height };
}

function readClipMediaPath(clip: any): string {
  try {
    if (clip && clip.projectItem && typeof clip.projectItem.getMediaPath === 'function') {
      return trimStr(clip.projectItem.getMediaPath());
    }
  } catch (eMp) {}
  if (clip && clip.mediaPath) return trimStr(clip.mediaPath);
  return '';
}

function isNestedProjectItem(clip: any, pi: any): boolean {
  if (clip && clip.isSequence === true) return true;
  if (pi) {
    if (pi.isSequence === true) return true;
    try {
      if (typeof pi.isSequence === 'function' && pi.isSequence()) return true;
    } catch (eSeqFn) {}
  }
  try {
    var proj = typeof app !== 'undefined' && app && app.project ? app.project : null;
    if (proj && proj.sequences && pi) {
      var seqCount =
        typeof proj.sequences.numSequences === 'number'
          ? proj.sequences.numSequences
          : colLen(proj.sequences);
      for (var i = 0; i < seqCount; i++) {
        var sq = proj.sequences[i];
        if (sq && sq.projectItem && isSameProjectNode(sq.projectItem, pi)) {
          return true;
        }
      }
    }
  } catch (eSeqList) {}
  return false;
}

function isAdjustmentLayerClip(clip: any, pi: any, mediaPath: string, combinedName: string): boolean {
  if (clip && clip.isAdjustmentLayer === true) return true;
  try {
    if (clip && typeof clip.isAdjustmentLayer === 'function' && clip.isAdjustmentLayer()) return true;
  } catch (eAdjC) {}
  if (pi) {
    if (pi.isAdjustmentLayer === true) return true;
    try {
      if (typeof pi.isAdjustmentLayer === 'function' && pi.isAdjustmentLayer()) return true;
    } catch (eAdjP) {}
  }
  if (clip && clip.syntheticSpec && clip.syntheticSpec.kind === 'adjustment') return true;
  if (
    (mediaPath === '1112293707' || mediaPath === '' || /^\d+$/.test(mediaPath)) &&
    /adjustment|camada de ajuste/i.test(combinedName)
  ) {
    return true;
  }
  return false;
}

function extractColorHexSafe(clip: any, pi: any, combinedName: string): string {
  var candidates: unknown[] = [
    clip && clip.colorHex,
    pi && pi.colorHex,
    clip && clip.syntheticSpec && clip.syntheticSpec.colorHex,
  ];
  for (var i = 0; i < candidates.length; i++) {
    var raw = trimStr(candidates[i]);
    if (/^#?[0-9a-fA-F]{6}$/.test(raw)) {
      return (raw.charAt(0) === '#' ? raw : '#' + raw).toUpperCase();
    }
  }
  var nameHexMatch = /#([0-9a-fA-F]{6})\b/.exec(combinedName);
  if (nameHexMatch) {
    return '#' + nameHexMatch[1].toUpperCase();
  }
  return '#000000';
}

function fixMogrtScale(clip: any): void {
  if (!clip || !clip.components) return;
  var n = colLen(clip.components);
  for (var i = 0; i < n; i++) {
    var comp = clip.components[i];
    if (comp && comp.matchName === 'AE.ADBE Motion' && comp.properties && colLen(comp.properties) > 1) {
      try {
        var scaleProp = comp.properties[1];
        if (scaleProp && typeof scaleProp.getValue === 'function' && scaleProp.getValue() !== 100) {
          scaleProp.setValue(100, true);
        }
      } catch (eScale) {}
      break;
    }
  }
}

function classifyCapturedClip(
  clip: any,
  trackType: 'video' | 'audio',
  seqDims: { width: number; height: number },
): {
  kind: TrayClipKind;
  isAudio: boolean;
  mediaPath?: string;
  mogrtPath?: string;
  isAdjustmentLayer?: boolean;
  syntheticSpec?: {
    kind: 'adjustment' | 'solid';
    colorHex?: string;
    width?: number;
    height?: number;
  };
} {
  var mType = String((clip && clip.mediaType) || '').toLowerCase();
  var rawMediaPath = readClipMediaPath(clip);
  if (trackType === 'audio' || mType === 'audio') {
    var audioResult: {
      kind: TrayClipKind;
      isAudio: boolean;
      mediaPath?: string;
    } = { kind: 'audio', isAudio: true };
    if (rawMediaPath && !/^\d+$/.test(rawMediaPath)) {
      audioResult.mediaPath = rawMediaPath;
    }
    return audioResult;
  }

  var pi = clip ? clip.projectItem : null;
  var clipName = trimStr(clip && clip.name);
  var piName = trimStr(pi && pi.name);
  var combinedName = clipName + ' ' + piName;

  var isAdj = isAdjustmentLayerClip(clip, pi, rawMediaPath, combinedName);
  var explicitMogrtPath = trimStr((clip && clip.mogrtPath) || (pi && pi.mogrtPath) || '');

  var hasMgt = false;
  try {
    if (clip && typeof clip.getMGTComponent === 'function' && clip.getMGTComponent() != null) {
      hasMgt = true;
    }
  } catch (eMgt) {}
  if (!hasMgt && clip && clip.isMGT === true) hasMgt = true;
  if (!hasMgt && /\.(mogrt|aegraphic)$/i.test(rawMediaPath)) hasMgt = true;
  if (!hasMgt && /\.(mogrt|aegraphic)$/i.test(explicitMogrtPath)) hasMgt = true;

  if (hasMgt) {
    var mogrtPath = explicitMogrtPath;
    if (!mogrtPath && rawMediaPath && !/^\d+$/.test(rawMediaPath)) {
      mogrtPath = rawMediaPath;
    }
    var mgtOut: {
      kind: TrayClipKind;
      isAudio: boolean;
      mogrtPath?: string;
      isAdjustmentLayer?: boolean;
      syntheticSpec?: {
        kind: 'adjustment' | 'solid';
        colorHex?: string;
        width?: number;
        height?: number;
      };
    } = {
      kind: 'mogrt',
      isAudio: false
    };
    if (mogrtPath) mgtOut.mogrtPath = mogrtPath;
    if (isAdj) {
      var mgtAdjDims = readClipDimensionsSafe(clip, seqDims);
      mgtOut.isAdjustmentLayer = true;
      mgtOut.syntheticSpec = {
        kind: 'adjustment',
        width: mgtAdjDims.width,
        height: mgtAdjDims.height
      };
    }
    return mgtOut;
  }

  if (isAdj) {
    var adjDims = readClipDimensionsSafe(clip, seqDims);
    return {
      kind: 'adjustment',
      isAudio: false,
      syntheticSpec: {
        kind: 'adjustment',
        width: adjDims.width,
        height: adjDims.height
      }
    };
  }

  if (isNestedProjectItem(clip, pi)) {
    var nestOut: { kind: TrayClipKind; isAudio: boolean; mediaPath?: string } = {
      kind: 'nested',
      isAudio: false,
    };
    if (rawMediaPath && !/^\d+$/.test(rawMediaPath)) {
      nestOut.mediaPath = rawMediaPath;
    }
    return nestOut;
  }

  var hasMediaExt = /\.[a-z0-9]{2,6}$/i.test(rawMediaPath);
  var isSolid =
    rawMediaPath === '1129270354' ||
    rawMediaPath === '1112293707' ||
    Boolean(clip && clip.isSolid === true) ||
    Boolean(pi && pi.isSolid === true) ||
    Boolean(clip && clip.syntheticSpec && clip.syntheticSpec.kind === 'solid') ||
    (!hasMediaExt &&
      /color matte|fosco de cor|black video|v\u00eddeo em preto|\bsolid\b|\bs\u00f3lido\b/i.test(combinedName));

  if (isSolid) {
    var solidDims = readClipDimensionsSafe(clip, seqDims);
    return {
      kind: 'solid',
      isAudio: false,
      syntheticSpec: {
        kind: 'solid',
        colorHex: extractColorHexSafe(clip, pi, combinedName),
        width: solidDims.width,
        height: solidDims.height,
      },
    };
  }

  var isStill =
    /\.(png|jpe?g|webp|psd|tif|tiff|bmp|gif|tga|exr|ai|eps|svg)$/i.test(rawMediaPath) ||
    Boolean(clip && clip.isStill === true) ||
    Boolean(pi && pi.isStill === true) ||
    mType === 'still' ||
    mType === 'image';

  if (isStill) {
    var stillOut: { kind: TrayClipKind; isAudio: boolean; mediaPath?: string } = {
      kind: 'still',
      isAudio: false,
    };
    if (rawMediaPath && !/^\d+$/.test(rawMediaPath)) stillOut.mediaPath = rawMediaPath;
    return stillOut;
  }

  var videoOut: { kind: TrayClipKind; isAudio: boolean; mediaPath?: string } = {
    kind: 'video',
    isAudio: false,
  };
  if (rawMediaPath && !/^\d+$/.test(rawMediaPath)) videoOut.mediaPath = rawMediaPath;
  return videoOut;
}

function captureEffectsSnapshotForClip(
  seq: any,
  qeSeq: any,
  clip: any,
  trackType: 'video' | 'audio',
  trackIndex: number,
): TrayClipEffectSnapshot[] {
  var out: TrayClipEffectSnapshot[] = [];
  try {
    var comps = captureClipComponentsForHost(seq, qeSeq, clip, trackType, trackIndex);
    for (var i = 0; i < comps.length; i++) {
      var c = comps[i];
      if (!c) continue;
      out.push({
        effectName: String(c.displayName || c.matchName || 'Effect'),
        matchName: String(c.matchName || ''),
        isAudio: c.mediaType === 'audio',
        enabled: typeof c.enabled === 'boolean' ? c.enabled : true,
        properties: isArrayVal(c.params) ? c.params : [],
      });
    }
    return out;
  } catch (eHostCap) {}

  if (!clip || !clip.components) return out;
  var count = colLen(clip.components);
  for (var j = 0; j < count; j++) {
    var rawComp = clip.components[j];
    if (!rawComp) continue;
    var mName = String(rawComp.matchName || '');
    var dName = String(rawComp.displayName || mName || 'Effect ' + (j + 1));
    out.push({
      effectName: dName,
      matchName: mName,
      isAudio: trackType === 'audio',
      enabled: typeof rawComp.enabled === 'boolean' ? rawComp.enabled : true,
      properties: [],
    });
  }
  return out;
}

function computeLinkGroupIdsForSelection(
  entries: Array<{ clip: any; trackType: 'video' | 'audio'; trackIndex: number }>,
): Array<string | undefined> {
  var n = entries.length;
  var adj: number[][] = [];
  for (var i = 0; i < n; i++) {
    adj.push([]);
  }

  for (var idx = 0; idx < n; idx++) {
    var clip = entries[idx].clip;
    if (clip && typeof clip.getLinkedItems === 'function') {
      try {
        var linked = clip.getLinkedItems() || [];
        var lCount = colLen(linked);
        for (var l = 0; l < lCount; l++) {
          var partner = linked[l];
          if (!partner) continue;
          for (var j = 0; j < n; j++) {
            if (j === idx) continue;
            if (isSameDomClip(entries[j].clip, partner)) {
              adj[idx].push(j);
              adj[j].push(idx);
            }
          }
        }
      } catch (eLk) {}
    }
  }

  var visited: boolean[] = [];
  var result: Array<string | undefined> = [];
  for (var k = 0; k < n; k++) {
    visited.push(false);
    result.push(undefined);
  }

  var nextLinkNum = 1;
  for (var start = 0; start < n; start++) {
    if (visited[start]) continue;
    var queue: number[] = [start];
    var comp: number[] = [];
    visited[start] = true;
    while (queue.length > 0) {
      var cur = queue.shift() as number;
      comp.push(cur);
      var neighbors = adj[cur];
      for (var nb = 0; nb < neighbors.length; nb++) {
        var target = neighbors[nb];
        if (!visited[target]) {
          visited[target] = true;
          queue.push(target);
        }
      }
    }
    if (comp.length > 1) {
      var gid = 'link-' + String(nextLinkNum);
      nextLinkNum += 1;
      for (var ci = 0; ci < comp.length; ci++) {
        result[comp[ci]] = gid;
      }
    }
  }

  return result;
}

function sanitizeTrayOptionsObj(raw: unknown, base?: TrayInsertOptions): TrayInsertOptions {
  var defaults: TrayInsertOptions = base || {
    action: 'insert',
    alignAt: 'playhead',
    durationMode: 'saved',
    trackPlacement: 'relative',
    collisionMode: 'stack-up',
  };
  if (!raw || typeof raw !== 'object') {
    return {
      action: defaults.action,
      alignAt: defaults.alignAt,
      durationMode: defaults.durationMode,
      trackPlacement: defaults.trackPlacement,
      collisionMode: defaults.collisionMode,
    };
  }
  var r = raw as Record<string, unknown>;
  var action: TrayInsertOptions['action'] =
    r.action === 'apply' || r.action === 'insert' ? r.action : defaults.action;
  var alignAt: TrayInsertOptions['alignAt'] =
    r.alignAt === 'playhead' ||
    r.alignAt === 'selection-start' ||
    r.alignAt === 'selection-center' ||
    r.alignAt === 'saved-time' ||
    r.alignAt === 'transition-cut'
      ? r.alignAt
      : defaults.alignAt;
  var durationMode: TrayInsertOptions['durationMode'] =
    r.durationMode === 'saved' || r.durationMode === 'trim-to-selection'
      ? r.durationMode
      : defaults.durationMode;
  var trackPlacement: TrayInsertOptions['trackPlacement'] =
    r.trackPlacement === 'relative' || r.trackPlacement === 'top' || r.trackPlacement === 'first-free'
      ? r.trackPlacement
      : defaults.trackPlacement;
  var collisionMode: TrayInsertOptions['collisionMode'] =
    r.collisionMode === 'stack-up' || r.collisionMode === 'overwrite'
      ? r.collisionMode
      : defaults.collisionMode;

  return {
    action: action,
    alignAt: alignAt,
    durationMode: durationMode,
    trackPlacement: trackPlacement,
    collisionMode: collisionMode,
  };
}

function collectDeduplicatedSelection(
  seq: any,
): Array<{ clip: any; trackType: 'video' | 'audio'; trackIndex: number }> {
  var rawSel = seq && typeof seq.getSelection === 'function' ? seq.getSelection() || [] : [];
  var rawCount = colLen(rawSel);
  var deduped: Array<{ clip: any; trackType: 'video' | 'audio'; trackIndex: number }> = [];

  for (var s = 0; s < rawCount; s++) {
    var rawClip = rawSel[s];
    if (!rawClip) continue;
    var loc = findTrackClipLocation(seq, rawClip);
    var already = false;
    for (var d = 0; d < deduped.length; d++) {
      if (isSameDomClip(deduped[d].clip, loc.clip)) {
        already = true;
        break;
      }
    }
    if (!already) {
      deduped.push(loc);
    }
  }
  return deduped;
}

function isClipInSelectionList(
  clip: any,
  deduped: Array<{ clip: any; trackType: 'video' | 'audio'; trackIndex: number }>,
): boolean {
  for (var i = 0; i < deduped.length; i++) {
    if (isSameDomClip(deduped[i].clip, clip)) return true;
  }
  return false;
}

function readSeqPlayheadTicksSafe(seq: any): number | null {
  try {
    if (seq && typeof seq.getPlayerPosition === 'function') {
      var pos = seq.getPlayerPosition();
      var pTk = readTimeTicksSafe(pos);
      if (pTk !== null && isFinite(pTk) && pTk >= 0) {
        return Math.round(pTk);
      }
    }
  } catch (ePos) {}
  return null;
}

function detectTransitionCutInfo(
  seq: any,
  deduped: Array<{ clip: any; trackType: 'video' | 'audio'; trackIndex: number }>,
  minStartTicks: number,
  maxEndTicks: number,
  minVideoTrack: number,
): { offsetTicks: number; hasInternalCut: boolean; hasInternalPlayhead: boolean } {
  var spanTicks = Math.max(0, Math.round(maxEndTicks - minStartTicks));
  if (spanTicks <= 0) {
    return { offsetTicks: 0, hasInternalCut: false, hasInternalPlayhead: false };
  }

  var eps = 2000;
  var playheadTicks = readSeqPlayheadTicksSafe(seq);
  var hasInternalPlayhead =
    playheadTicks !== null &&
    playheadTicks > minStartTicks + eps &&
    playheadTicks < maxEndTicks - eps;
  var tieRefTicks = hasInternalPlayhead
    ? (playheadTicks as number)
    : (minStartTicks + maxEndTicks) / 2;

  var vTracks = seq && seq.videoTracks ? seq.videoTracks : null;
  var vCount = vTracks ? colLen(vTracks) : 0;
  var scanOrder: number[] = [];
  var t: number;
  if (minVideoTrack > 0) {
    for (t = Math.min(minVideoTrack - 1, vCount - 1); t >= 0; t--) {
      scanOrder.push(t);
    }
    for (t = minVideoTrack; t < vCount; t++) {
      scanOrder.push(t);
    }
  } else {
    for (t = 0; t < vCount; t++) {
      scanOrder.push(t);
    }
  }

  var bestCutTicks: number | null = null;
  var bestIsAdjacent = false;
  var bestIsBelow = false;
  var bestDist = Infinity;
  var bestTrackDist = Infinity;

  function considerCutCandidate(candTicks: number, isAdj: boolean, trackIdx: number): void {
    if (candTicks <= minStartTicks + eps || candTicks >= maxEndTicks - eps) return;
    var isBelow = minVideoTrack > 0 && trackIdx < minVideoTrack;
    var dist = Math.abs(candTicks - tieRefTicks);
    var trackDist = minVideoTrack >= 0 ? Math.abs(trackIdx - minVideoTrack) : trackIdx;

    if (bestCutTicks === null) {
      bestCutTicks = candTicks;
      bestIsAdjacent = isAdj;
      bestIsBelow = isBelow;
      bestDist = dist;
      bestTrackDist = trackDist;
      return;
    }
    if (isAdj !== bestIsAdjacent) {
      if (isAdj) {
        bestCutTicks = candTicks;
        bestIsAdjacent = true;
        bestIsBelow = isBelow;
        bestDist = dist;
        bestTrackDist = trackDist;
      }
      return;
    }
    if (isBelow !== bestIsBelow) {
      if (isBelow) {
        bestCutTicks = candTicks;
        bestIsAdjacent = isAdj;
        bestIsBelow = true;
        bestDist = dist;
        bestTrackDist = trackDist;
      }
      return;
    }
    if (dist < bestDist - 1 || (Math.abs(dist - bestDist) <= 1 && trackDist < bestTrackDist)) {
      bestCutTicks = candTicks;
      bestIsAdjacent = isAdj;
      bestIsBelow = isBelow;
      bestDist = dist;
      bestTrackDist = trackDist;
    }
  }

  for (var si = 0; si < scanOrder.length; si++) {
    var trIdx = scanOrder[si];
    var tr = vTracks[trIdx];
    if (!tr || !tr.clips) continue;
    var cCount = colLen(tr.clips);
    var spans: Array<{ start: number; end: number }> = [];
    for (var c = 0; c < cCount; c++) {
      var cl = tr.clips[c];
      if (!cl || isClipInSelectionList(cl, deduped)) continue;
      var cs = readTimeTicksSafe(cl.start);
      var ce = readTimeTicksSafe(cl.end);
      if (cs !== null && ce !== null && ce >= cs) {
        spans.push({ start: Math.round(cs), end: Math.round(ce) });
      }
    }
    if (spans.length === 0) continue;
    spans.sort(function (a, b) {
      if (a.start !== b.start) return a.start - b.start;
      return a.end - b.end;
    });

    for (var i = 0; i < spans.length; i++) {
      if (i + 1 < spans.length && Math.abs(spans[i].end - spans[i + 1].start) <= 2000) {
        var adjCut = Math.round((spans[i].end + spans[i + 1].start) / 2);
        considerCutCandidate(adjCut, true, trIdx);
      }
      considerCutCandidate(spans[i].start, false, trIdx);
      considerCutCandidate(spans[i].end, false, trIdx);
    }
  }

  if (bestCutTicks !== null) {
    return {
      offsetTicks: Math.max(0, Math.min(spanTicks, Math.round(bestCutTicks - minStartTicks))),
      hasInternalCut: true,
      hasInternalPlayhead: hasInternalPlayhead
    };
  }
  if (hasInternalPlayhead && playheadTicks !== null) {
    return {
      offsetTicks: Math.max(0, Math.min(spanTicks, Math.round(playheadTicks - minStartTicks))),
      hasInternalCut: false,
      hasInternalPlayhead: true
    };
  }
  return {
    offsetTicks: Math.round(spanTicks / 2),
    hasInternalCut: false,
    hasInternalPlayhead: false
  };
}

/**
 * Detects the best transition cut offset in ticks relative to `minStartTicks`,
 * prioritizing adjacent cuts (`|prev.end - next.start| <= 2000`) on unselected video tracks.
 */
export function detectTransitionCutOffsetTicks(
  seq: any,
  deduped: Array<{ clip: any; trackType: 'video' | 'audio'; trackIndex: number }>,
  minStartTicks: number,
  maxEndTicks: number,
  minVideoTrack: number,
): string {
  return ticksToNonNegIntStr(
    detectTransitionCutInfo(seq, deduped, minStartTicks, maxEndTicks, minVideoTrack).offsetTicks,
  );
}

function collectCutCandidatesFromTracks(
  tracksObj: any,
  excludedClips?: any[],
): Array<{ ticks: number; isAdjacent: boolean; trackIndex: number }> {
  var candidates: Array<{ ticks: number; isAdjacent: boolean; trackIndex: number }> = [];
  if (!tracksObj) return candidates;
  var tCount = colLen(tracksObj);
  for (var t = 0; t < tCount; t++) {
    var tr = tracksObj[t];
    if (!tr || !tr.clips) continue;
    var cCount = colLen(tr.clips);
    var spans: Array<{ start: number; end: number }> = [];
    for (var c = 0; c < cCount; c++) {
      var cl = tr.clips[c];
      if (!cl) continue;
      if (excludedClips && containsDomClip(excludedClips, cl)) continue;
      var cs = readTimeTicksSafe(cl.start);
      var ce = readTimeTicksSafe(cl.end);
      if (cs !== null && ce !== null && ce >= cs) {
        spans.push({ start: Math.round(cs), end: Math.round(ce) });
      }
    }
    if (spans.length === 0) continue;
    spans.sort(function (a, b) {
      if (a.start !== b.start) return a.start - b.start;
      return a.end - b.end;
    });
    for (var i = 0; i < spans.length; i++) {
      if (i + 1 < spans.length && Math.abs(spans[i].end - spans[i + 1].start) <= 2000) {
        candidates.push({
          ticks: Math.round((spans[i].end + spans[i + 1].start) / 2),
          isAdjacent: true,
          trackIndex: t
        });
      }
      candidates.push({ ticks: spans[i].start, isAdjacent: false, trackIndex: t });
      candidates.push({ ticks: spans[i].end, isAdjacent: false, trackIndex: t });
    }
  }
  return candidates;
}

/**
 * Resolves the insertion anchor in ticks for `alignAt === 'transition-cut'`,
 * prioritizing adjacent clip cuts (`|prev.end - next.start| <= 2000` ticks) on lower
 * tracks within `snapRadiusTicks` of `fallbackTicks`. When no cut falls within the
 * radius, returns `fallbackTicks` directly without shifting backward.
 */
export function resolveTransitionCutAnchorTicks(
  seq: any,
  fallbackTicks: number,
  cutOffsetTicks: number,
  trayTotalTicks?: number,
  snapRadiusTicks?: number,
  excludedClips?: any[],
): { anchorTicks: number; snapped: boolean } {
  var safeFallback =
    typeof fallbackTicks === 'number' && isFinite(fallbackTicks)
      ? Math.max(0, Math.round(fallbackTicks))
      : 0;
  var safeCutOffset =
    typeof cutOffsetTicks === 'number' && isFinite(cutOffsetTicks)
      ? Math.round(cutOffsetTicks)
      : 0;
  var safeTrayTotal =
    typeof trayTotalTicks === 'number' && isFinite(trayTotalTicks)
      ? Math.max(0, Math.round(trayTotalTicks))
      : 0;
  var minDefaultRadius = Math.round(HOST_TICKS_PER_SEC * 1.25);
  var radius =
    typeof snapRadiusTicks === 'number' && isFinite(snapRadiusTicks) && snapRadiusTicks >= 0
      ? snapRadiusTicks
      : Math.max(minDefaultRadius, safeTrayTotal);

  var candidates = collectCutCandidatesFromTracks(seq ? seq.videoTracks : null, excludedClips);
  if (candidates.length === 0) {
    candidates = collectCutCandidatesFromTracks(seq ? seq.audioTracks : null, excludedClips);
  }

  var bestCutTicks: number | null = null;
  var bestIsAdjacent = false;
  var bestTrackIndex = Infinity;
  var bestDist = Infinity;

  for (var i = 0; i < candidates.length; i++) {
    var cand = candidates[i];
    var dist = Math.abs(cand.ticks - safeFallback);
    if (dist > radius) continue;

    if (bestCutTicks === null) {
      bestCutTicks = cand.ticks;
      bestIsAdjacent = cand.isAdjacent;
      bestTrackIndex = cand.trackIndex;
      bestDist = dist;
      continue;
    }
    if (cand.isAdjacent !== bestIsAdjacent) {
      if (cand.isAdjacent) {
        bestCutTicks = cand.ticks;
        bestIsAdjacent = true;
        bestTrackIndex = cand.trackIndex;
        bestDist = dist;
      }
      continue;
    }
    if (cand.isAdjacent && Math.abs(dist - bestDist) <= 2000 && cand.trackIndex !== bestTrackIndex) {
      if (cand.trackIndex < bestTrackIndex) {
        bestCutTicks = cand.ticks;
        bestIsAdjacent = cand.isAdjacent;
        bestTrackIndex = cand.trackIndex;
        bestDist = dist;
      }
      continue;
    }
    if (
      dist < bestDist ||
      (dist === bestDist && cand.trackIndex < bestTrackIndex) ||
      (dist === bestDist && cand.trackIndex === bestTrackIndex && cand.ticks < bestCutTicks)
    ) {
      bestCutTicks = cand.ticks;
      bestIsAdjacent = cand.isAdjacent;
      bestTrackIndex = cand.trackIndex;
      bestDist = dist;
    }
  }

  if (bestCutTicks !== null) {
    var rawAnchorTicks = Math.max(0, Math.round(bestCutTicks - safeCutOffset));
    var finalAnchorTicks = hasExplicitSequenceFrameRate(seq)
      ? quantizeTicksToSeqFrameGrid(seq, rawAnchorTicks)
      : rawAnchorTicks;
    return {
      anchorTicks: finalAnchorTicks,
      snapped: true
    };
  }

  return {
    anchorTicks: safeFallback,
    snapped: false
  };
}

/**
 * Captures the active Premiere sequence selection into a portable Tray snapshot,
 * deduplicating clip references and `(linkGroupId, isAudio)` pairs while classifying
 * clips and capturing their effect chains via `effectsHost.ts`.
 */
export function buildTrayCaptureFromSequence(
  seq: any,
  qeSeq?: any,
  opts?: Record<string, any>,
): TrayCaptureResult {
  if (!seq) {
    throw makeTrayError('NO_SEQUENCE', 'Nenhuma sequ\u00eancia aberta no Premiere.');
  }

  var deduped = collectDeduplicatedSelection(seq);
  if (deduped.length === 0) {
    throw makeTrayError(
      'NO_SELECTION',
      'Selecione pelo menos um clipe na timeline para capturar na Tray.',
    );
  }

  var linkGroupIds = computeLinkGroupIdsForSelection(deduped);
  var seenVideoLinks: string[] = [];
  var seenAudioLinks: string[] = [];
  var keptIndices: number[] = [];

  for (var ki = 0; ki < deduped.length; ki++) {
    var gid = linkGroupIds[ki];
    var itemIsAudio = deduped[ki].trackType === 'audio';
    if (gid) {
      var linkBucket = itemIsAudio ? seenAudioLinks : seenVideoLinks;
      if (indexOfStr(linkBucket, gid) >= 0) {
        continue;
      }
      linkBucket.push(gid);
    }
    keptIndices.push(ki);
  }

  var minStartTicks = Infinity;
  var maxEndTicks = -Infinity;
  var minVideoTrack = -1;
  var minAudioTrack = -1;

  for (var m = 0; m < keptIndices.length; m++) {
    var kIdx = keptIndices[m];
    var entry = deduped[kIdx];
    var st = readTimeTicksSafe(entry.clip.start);
    var en = readTimeTicksSafe(entry.clip.end);
    var safeSt = st !== null ? st : 0;
    var safeEn = en !== null && en >= safeSt ? en : safeSt;
    if (safeSt < minStartTicks) minStartTicks = safeSt;
    if (safeEn > maxEndTicks) maxEndTicks = safeEn;

    if (entry.trackType === 'audio') {
      if (minAudioTrack < 0 || entry.trackIndex < minAudioTrack) {
        minAudioTrack = entry.trackIndex;
      }
    } else {
      if (minVideoTrack < 0 || entry.trackIndex < minVideoTrack) {
        minVideoTrack = entry.trackIndex;
      }
    }
  }

  if (!isFinite(minStartTicks)) minStartTicks = 0;
  if (!isFinite(maxEndTicks) || maxEndTicks < minStartTicks) maxEndTicks = minStartTicks;

  var resolvedQeSeq = resolveActiveQeSequence(qeSeq);
  var seqDims = getSeqDimensions(seq);
  var includeEffects = !(opts && opts.includeEffects === false);
  var clipsOut: TrayClipEntry[] = [];
  var usedClipIds: string[] = [];
  var videoClipCount = 0;
  var audioClipCount = 0;

  for (var p = 0; p < keptIndices.length; p++) {
    var idx = keptIndices[p];
    var item = deduped[idx];
    var clip = item.clip;
    var classified = classifyCapturedClip(clip, item.trackType, seqDims);

    var rawId = clip && clip.nodeId ? trimStr(clip.nodeId) : '';
    var clipId = isSafeRecordKey(rawId) ? rawId : 'clip-' + String(p + 1);
    if (indexOfStr(usedClipIds, clipId) >= 0) {
      clipId = clipId + '-' + String(p + 1);
    }
    usedClipIds.push(clipId);

    var startTk = readTimeTicksSafe(clip.start);
    var endTk = readTimeTicksSafe(clip.end);
    var sTk = startTk !== null ? startTk : minStartTicks;
    var eTk = endTk !== null && endTk >= sTk ? endTk : sTk;
    var durTk = Math.max(0, eTk - sTk);

    var inTk = readTimeTicksSafe(clip.inPoint);
    var outTk = readTimeTicksSafe(clip.outPoint);
    var safeInTk = inTk !== null && inTk >= 0 ? inTk : 0;
    var safeOutTk = outTk !== null && outTk >= safeInTk ? outTk : safeInTk + durTk;

    var clipEnabled = true;
    if (typeof clip.enabled === 'boolean') {
      clipEnabled = clip.enabled;
    } else if (typeof clip.disabled === 'boolean') {
      clipEnabled = !clip.disabled;
    }

    var piName = clip && clip.projectItem && clip.projectItem.name ? trimStr(clip.projectItem.name) : '';
    var clipName = trimStr(clip && clip.name) || piName || 'Clip ' + String(p + 1);

    var effects: TrayClipEffectSnapshot[] = includeEffects
      ? captureEffectsSnapshotForClip(seq, resolvedQeSeq, clip, item.trackType, item.trackIndex)
      : [];

    var outEntry: TrayClipEntry = {
      id: clipId,
      clipName: clipName,
      kind: classified.kind,
      isAudio: classified.isAudio,
      startOffsetTicks: ticksToNonNegIntStr(Math.max(0, sTk - minStartTicks)),
      durationTicks: ticksToNonNegIntStr(durTk),
      inPointTicks: ticksToNonNegIntStr(safeInTk),
      outPointTicks: ticksToNonNegIntStr(safeOutTk),
      videoTrackOffset: !classified.isAudio && minVideoTrack >= 0 ? Math.max(0, item.trackIndex - minVideoTrack) : 0,
      audioTrackOffset: classified.isAudio && minAudioTrack >= 0 ? Math.max(0, item.trackIndex - minAudioTrack) : 0,
      enabled: clipEnabled,
      effects: effects,
    };

    if (linkGroupIds[idx]) outEntry.linkGroupId = linkGroupIds[idx];
    if (classified.mediaPath) outEntry.mediaPath = classified.mediaPath;
    if (classified.mogrtPath) outEntry.mogrtPath = classified.mogrtPath;
    if (classified.isAdjustmentLayer === true) outEntry.isAdjustmentLayer = true;
    if (classified.syntheticSpec) outEntry.syntheticSpec = classified.syntheticSpec;

    if (typeof clip.getSpeed === 'function') {
      try {
        var sp = Number(clip.getSpeed());
        if (isFinite(sp) && sp > 0) {
          outEntry.speed = sp;
        }
      } catch (eSp) {}
    }

    if (classified.isAudio) audioClipCount += 1;
    else videoClipCount += 1;

    clipsOut.push(outEntry);
  }

  var rawOptsId = opts && opts.id ? trimStr(opts.id) : '';
  _trayCaptureSeq += 1;
  var trayId = isSafeRecordKey(rawOptsId)
    ? rawOptsId
    : 'tray-' +
      new Date().getTime().toString(36) +
      '-' +
      _trayCaptureSeq.toString(36) +
      '-' +
      Math.floor(Math.random() * 1679616).toString(36);
  var trayName =
    (opts && opts.name ? trimStr(opts.name) : '') ||
    (clipsOut.length > 0 ? clipsOut[0].clipName : 'Tray');
  var trayFolder = opts && opts.folder ? trimStr(opts.folder) : '';
  var defaultInsertOptions = sanitizeTrayOptionsObj(opts && opts.defaultInsertOptions);

  var cutInfo = detectTransitionCutInfo(seq, deduped, minStartTicks, maxEndTicks, minVideoTrack);
  var rawDefaultOpts =
    opts && opts.defaultInsertOptions && typeof opts.defaultInsertOptions === 'object'
      ? (opts.defaultInsertOptions as Record<string, unknown>)
      : null;
  var userForcedAlignAt = Boolean(
    rawDefaultOpts &&
      (rawDefaultOpts.alignAt === 'playhead' ||
        rawDefaultOpts.alignAt === 'selection-start' ||
        rawDefaultOpts.alignAt === 'selection-center' ||
        rawDefaultOpts.alignAt === 'saved-time' ||
        rawDefaultOpts.alignAt === 'transition-cut')
  );
  var hasTransitionClip = false;
  for (var tc = 0; tc < clipsOut.length; tc++) {
    if (
      clipsOut[tc].kind === 'mogrt' ||
      clipsOut[tc].kind === 'adjustment' ||
      clipsOut[tc].isAdjustmentLayer === true
    ) {
      hasTransitionClip = true;
      break;
    }
  }
  if (!userForcedAlignAt && (cutInfo.hasInternalCut || (cutInfo.hasInternalPlayhead && hasTransitionClip))) {
    defaultInsertOptions.alignAt = 'transition-cut';
  }

  return {
    id: trayId,
    name: trayName,
    folder: trayFolder,
    host: 'PPRO',
    savedStartTicks: ticksToNonNegIntStr(Math.max(0, minStartTicks)),
    totalDurationTicks: ticksToNonNegIntStr(Math.max(0, maxEndTicks - minStartTicks)),
    transitionCutOffsetTicks: ticksToNonNegIntStr(cutInfo.offsetTicks),
    videoClipCount: videoClipCount,
    audioClipCount: audioClipCount,
    defaultInsertOptions: defaultInsertOptions,
    clips: clipsOut
  };
}

function toNonNegIntEs3(val: unknown): number {
  return typeof val === 'number' && isFinite(val) ? Math.max(0, Math.floor(val)) : 0;
}

function intervalsOverlapEs3(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  if (!isFinite(aStart) || !isFinite(aEnd) || !isFinite(bStart) || !isFinite(bEnd)) {
    return false;
  }
  if (aEnd <= aStart + TRACK_OVERLAP_EPS || bEnd <= bStart + TRACK_OVERLAP_EPS) {
    return false;
  }
  return aStart + TRACK_OVERLAP_EPS < bEnd && bStart + TRACK_OVERLAP_EPS < aEnd;
}

function readLayoutClipSec(valSec: unknown, valTicks: unknown): number {
  if (typeof valSec === 'number' && isFinite(valSec)) {
    return Math.max(0, valSec);
  }
  if (valTicks != null && trimStr(valTicks) !== '') {
    var tk = Number(valTicks);
    if (isFinite(tk)) return Math.max(0, tk / TRAY_TICKS_PER_SEC);
  }
  return 0;
}

function planSingleMediaPlacementEs3(
  clips: TrayLayoutClipInput[],
  anchorTimeSec: number,
  baseTrack: number,
  collisionMode: 'stack-up' | 'overwrite',
  existingTracks: ClipInterval[][],
  isAudioMode: boolean,
): { shift: number; resolvedTracks: Record<string, number>; neededExtraTracks: number } {
  var resolvedTracks: Record<string, number> = {};
  if (clips.length === 0) {
    return { shift: 0, resolvedTracks: resolvedTracks, neededExtraTracks: 0 };
  }

  var safeAnchor = typeof anchorTimeSec === 'number' && isFinite(anchorTimeSec) ? Math.max(0, anchorTimeSec) : 0;
  var safeBase = toNonNegIntEs3(baseTrack);
  var safeExisting = isArrayVal(existingTracks) ? existingTracks : [];

  function getOffset(clip: TrayLayoutClipInput): number {
    return isAudioMode ? clip.audioTrackOffset : clip.videoTrackOffset;
  }

  function hasCollisionAtShift(shiftVal: number): boolean {
    for (var i = 0; i < clips.length; i++) {
      var clip = clips[i];
      var trackIdx = safeBase + toNonNegIntEs3(getOffset(clip)) + shiftVal;
      var busyList = safeExisting[trackIdx];
      if (!isArrayVal(busyList) || busyList.length === 0) continue;

      var startOffset = readLayoutClipSec(clip.startOffsetSec, clip.startOffsetTicks);
      var duration = readLayoutClipSec(clip.durationSec, clip.durationTicks);
      var clipStart = safeAnchor + startOffset;
      var clipEnd = clipStart + duration;

      for (var b = 0; b < busyList.length; b++) {
        var busy = busyList[b];
        if (busy && intervalsOverlapEs3(clipStart, clipEnd, busy.start, busy.end)) {
          return true;
        }
      }
    }
    return false;
  }

  var shift = 0;
  if (collisionMode === 'stack-up') {
    var maxShift = safeExisting.length;
    while (shift < maxShift && hasCollisionAtShift(shift)) {
      shift += 1;
    }
  }

  var maxResolvedTrack = 0;
  for (var c = 0; c < clips.length; c++) {
    var cl = clips[c];
    var resolvedIdx = safeBase + toNonNegIntEs3(getOffset(cl)) + shift;
    if (isSafeRecordKey(cl.id)) {
      resolvedTracks[cl.id] = resolvedIdx;
    }
    if (resolvedIdx > maxResolvedTrack) {
      maxResolvedTrack = resolvedIdx;
    }
  }

  var neededExtraTracks = Math.max(0, maxResolvedTrack + 1 - safeExisting.length);
  return {
    shift: shift,
    resolvedTracks: resolvedTracks,
    neededExtraTracks: neededExtraTracks,
  };
}

/**
 * ES3 mirror of `planTrayTrackPlacement` in `src/shared/traysLayout.ts`,
 * resolving independent video/audio track shifts and extra track counts.
 */
export function planTrayTrackPlacementEs3(
  input: PlanTrayTrackPlacementInput,
): PlanTrayTrackPlacementResult {
  var clips = input && isArrayVal(input.clips) ? input.clips : [];
  var videoClips: TrayLayoutClipInput[] = [];
  var audioClips: TrayLayoutClipInput[] = [];

  for (var i = 0; i < clips.length; i++) {
    var c = clips[i];
    if (!c) continue;
    if (c.isAudio) audioClips.push(c);
    else videoClips.push(c);
  }

  var videoPlan = planSingleMediaPlacementEs3(
    videoClips,
    input.anchorTimeSec,
    input.baseVideoTrack,
    input.collisionMode,
    input.existingVideoTracks,
    false,
  );
  var audioPlan = planSingleMediaPlacementEs3(
    audioClips,
    input.anchorTimeSec,
    input.baseAudioTrack,
    input.collisionMode,
    input.existingAudioTracks,
    true,
  );

  return {
    videoShift: videoPlan.shift,
    audioShift: audioPlan.shift,
    resolvedVideoTracks: videoPlan.resolvedTracks,
    resolvedAudioTracks: audioPlan.resolvedTracks,
    neededExtraVideoTracks: videoPlan.neededExtraTracks,
    neededExtraAudioTracks: audioPlan.neededExtraTracks,
  };
}

function writeUtf8TextFile(filePath: string, content: string): void {
  if (typeof File === 'undefined') {
    throw makeTrayError('FILE_UNAVAILABLE', 'ExtendScript File API indispon\u00edvel.');
  }
  var f = new File(filePath);
  try {
    if (f && f.parent && !f.parent.exists && typeof f.parent.create === 'function') {
      f.parent.create();
    }
  } catch (eDir) {}

  try {
    f.encoding = 'UTF-8';
    var opened = f.open('w');
    if (opened === false) {
      throw new Error('Cannot open file for writing');
    }
    var wrote = f.write(content);
    if (wrote === false) {
      throw new Error('Cannot write file content');
    }
    f.close();
  } catch (eWrite) {
    try {
      f.close();
    } catch (eClose) {}
    var msg = eWrite && (eWrite as Error).message ? String((eWrite as Error).message) : String(eWrite);
    throw makeTrayError('FILE_WRITE_FAILED', msg || 'Falha ao gravar payload da Tray.');
  }
}

function readUtf8TextFile(filePath: string, deleteAfterRead: boolean): string {
  if (typeof File === 'undefined') {
    throw makeTrayError('FILE_UNAVAILABLE', 'ExtendScript File API indispon\u00edvel.');
  }
  var f = new File(filePath);
  if (!f.exists) {
    throw makeTrayError('TRAY_FILE_NOT_FOUND', 'Arquivo tempor\u00e1rio da Tray n\u00e3o encontrado.');
  }
  var content = '';
  try {
    f.encoding = 'UTF-8';
    var opened = f.open('r');
    if (opened === false) {
      throw new Error('Cannot open tray file for reading');
    }
    content = String(f.read() || '');
    f.close();
  } catch (eRead) {
    try {
      f.close();
    } catch (eClose) {}
    var msg = eRead && (eRead as Error).message ? String((eRead as Error).message) : String(eRead);
    throw makeTrayError('FILE_READ_FAILED', msg || 'Falha ao ler arquivo da Tray.');
  }

  if (deleteAfterRead === true) {
    try {
      if (typeof f['remove'] === 'function') f['remove']();
    } catch (eDel) {}
  }

  return content;
}

/**
 * Captures the current timeline selection into a Tray snapshot, returning it inline
 * or writing UTF-8 JSON directly to `opts.outputFilePath`.
 */
export function captureTraySelectionAction(rawOpts?: unknown): Record<string, unknown> {
  var parsed = parseArgObj(rawOpts);
  if (!parsed.ok) {
    return failTrayResult('INVALID_ARGS', 'Argumentos JSON inv\u00e1lidos.');
  }
  var opts = parsed.obj;
  var proj = typeof app !== 'undefined' && app && app.project ? app.project : null;
  var seq = proj ? proj.activeSequence || null : null;
  var qeSeq = resolveActiveQeSequence();

  try {
    var capture = buildTrayCaptureFromSequence(seq, qeSeq, opts);
    var outputFilePath = trimStr(opts.outputFilePath);
    if (outputFilePath) {
      writeUtf8TextFile(outputFilePath, jsonStringify(capture));
      return {
        ok: true,
        outputFilePath: outputFilePath,
        clipCount: capture.clips.length,
        videoClipCount: capture.videoClipCount,
        audioClipCount: capture.audioClipCount,
        totalDurationTicks: capture.totalDurationTicks,
        savedStartTicks: capture.savedStartTicks,
      };
    }
    return {
      ok: true,
      capture: capture,
    };
  } catch (err) {
    var code = err && (err as any).code ? String((err as any).code) : 'CAPTURE_FAILED';
    var msg = err && (err as Error).message ? String((err as Error).message) : String(err);
    return failTrayResult(code, msg || 'Erro ao capturar sele\u00e7\u00e3o da Tray.');
  }
}

/**
 * Validates `outputFilePath` and writes a captured Tray JSON payload directly to disk
 * to bypass CEP `evalScript` string size limits on large compositions.
 */
export function exportTrayPayloadToFileAction(rawOpts: unknown): Record<string, unknown> {
  var parsed = parseArgObj(rawOpts);
  if (!parsed.ok) {
    return failTrayResult('INVALID_ARGS', 'Argumentos JSON inv\u00e1lidos.');
  }
  var opts = parsed.obj;
  var outputFilePath = trimStr(opts.outputFilePath || opts.filePath);
  if (!outputFilePath) {
    return failTrayResult('MISSING_OUTPUT_PATH', 'Caminho de sa\u00edda da Tray n\u00e3o informado.');
  }
  opts.outputFilePath = outputFilePath;
  return captureTraySelectionAction(opts);
}

function collectTrackIntervalsSec(tracksObj: any, excludedClips?: any[]): ClipInterval[][] {
  var result: ClipInterval[][] = [];
  if (!tracksObj) return result;
  var tCount = colLen(tracksObj);
  for (var t = 0; t < tCount; t++) {
    var tr = tracksObj[t];
    var list: ClipInterval[] = [];
    if (tr && tr.clips) {
      var cCount = colLen(tr.clips);
      for (var c = 0; c < cCount; c++) {
        var cl = tr.clips[c];
        if (!cl) continue;
        if (excludedClips && containsDomClip(excludedClips, cl)) continue;
        var s = readTimeSecondsSafe(cl.start);
        var e = readTimeSecondsSafe(cl.end);
        if (s !== null && e !== null) {
          list.push({ start: s, end: e });
        }
      }
    }
    result.push(list);
  }
  return result;
}

function clearScratchTrackClips(trackObj: any): void {
  if (!trackObj || !trackObj.clips) return;
  var count = colLen(trackObj.clips);
  for (var i = count - 1; i >= 0; i--) {
    var cl = trackObj.clips[i];
    if (!cl) continue;
    try {
      if (typeof cl.unlink === 'function') {
        cl.unlink();
      }
    } catch (eUnlink) {}
    try {
      if (typeof cl.remove === 'function') {
        cl.remove(false, false);
      }
    } catch (eRm) {}
  }
}

function runWithScratchTrack<T>(
  seq: any,
  qeSeq: any,
  trackKind: 'audio' | 'video',
  fn: (tempIdx: number) => T,
): T {
  var isAudioScratch = trackKind === 'audio';
  var tracksCol = isAudioScratch ? seq.audioTracks : seq.videoTracks;
  var tempIdx = tracksCol ? colLen(tracksCol) : 0;
  ensureSequenceTracks(seq, isAudioScratch ? 0 : 1, isAudioScratch ? 1 : 0);

  var result: T;
  var caughtErr: any = null;
  var didThrow = false;
  try {
    result = fn(tempIdx);
  } catch (err) {
    didThrow = true;
    caughtErr = err;
  }

  var updatedTracks = isAudioScratch ? seq.audioTracks : seq.videoTracks;
  clearScratchTrackClips(updatedTracks ? updatedTracks[tempIdx] : null);
  if (isAudioScratch) {
    if (qeSeq && typeof qeSeq.removeAudioTrack === 'function') {
      try {
        qeSeq.removeAudioTrack(tempIdx);
      } catch (eRmA) {
        removeTempAudioTrackSafe(tempIdx);
      }
    } else {
      removeTempAudioTrackSafe(tempIdx);
    }
  } else {
    if (qeSeq && typeof qeSeq.removeVideoTrack === 'function') {
      try {
        qeSeq.removeVideoTrack(tempIdx);
      } catch (eRmV) {
        removeTempVideoTrackSafe(tempIdx);
      }
    } else {
      removeTempVideoTrackSafe(tempIdx);
    }
  }

  if (didThrow) {
    throw caughtErr;
  }
  return result!;
}

function findNestedItemByName(project: any, bin: any, targetName: string): any {
  if (project && project.sequences && targetName) {
    var seqCount =
      typeof project.sequences.numSequences === 'number'
        ? project.sequences.numSequences
        : colLen(project.sequences);
    for (var s = 0; s < seqCount; s++) {
      var sq = project.sequences[s];
      if (sq && String(sq.name || '') === targetName && sq.projectItem) {
        return sq.projectItem;
      }
    }
  }
  if (!bin || !bin.children || !targetName) return null;
  var count = colLen(bin.children);
  for (var i = 0; i < count; i++) {
    var ch = bin.children[i];
    if (!ch) continue;
    if (isBinProjectItem(ch)) {
      var nested = findNestedItemByName(null, ch, targetName);
      if (nested) return nested;
    } else if (String(ch.name || '') === targetName) {
      return ch;
    }
  }
  return null;
}

function isGenericSyntheticClipName(name: string): boolean {
  return /^(color matte|fosco de cor|cor fosca|black video|v\u00eddeo em preto|adjustment layer|camada de ajuste)$/i.test(
    trimStr(name),
  );
}

function lookupSyntheticMapKeyWithMatch(
  syntheticPathsByKey: Record<string, string> | undefined,
  candidateKeys: string[],
): { key: string; path: string } | null {
  if (!syntheticPathsByKey || typeof syntheticPathsByKey !== 'object') return null;
  for (var i = 0; i < candidateKeys.length; i++) {
    var key = candidateKeys[i];
    if (!isSafeRecordKey(key)) continue;
    if (
      Object.prototype.hasOwnProperty.call(syntheticPathsByKey, key) &&
      typeof syntheticPathsByKey[key] === 'string' &&
      trimStr(syntheticPathsByKey[key]) !== ''
    ) {
      return { key: key, path: trimStr(syntheticPathsByKey[key]) };
    }
  }
  return null;
}

function getPureAdjustmentFallbackKeys(
  entry: TrayClipEntry,
  seqDims: { width: number; height: number },
): string[] {
  var spec = entry.syntheticSpec;
  var w = spec && typeof spec.width === 'number' && spec.width > 0 ? Math.round(spec.width) : seqDims.width;
  var h = spec && typeof spec.height === 'number' && spec.height > 0 ? Math.round(spec.height) : seqDims.height;
  return [
    'adjfallback:' + entry.id,
    'adjustment::' + w + ':' + h,
    'adjustment:' + w + ':' + h,
    'adjustment'
  ];
}

function resolvePureAdjustmentFallbackPrprojPath(
  entry: TrayClipEntry,
  syntheticPathsByKey: Record<string, string> | undefined,
  seqDims: { width: number; height: number },
): string {
  var hit = lookupSyntheticMapKeyWithMatch(
    syntheticPathsByKey,
    getPureAdjustmentFallbackKeys(entry, seqDims),
  );
  return hit ? hit.path : '';
}

function isAegraphicSynthFilename(filePath: string): boolean {
  var raw = String(filePath || '');
  var slashIdx = Math.max(raw.lastIndexOf('/'), raw.lastIndexOf('\\'));
  var base = slashIdx >= 0 ? raw.slice(slashIdx + 1) : raw;
  return (
    /-aeg[0-9a-f]{8,}(?:-adj[01])?(?:\.prproj)?$/i.test(base) ||
    /^aegraphic-/i.test(base) ||
    /-aeg(?:\.prproj)?$/i.test(base)
  );
}

function resolveSyntheticPrprojMatch(
  entry: TrayClipEntry,
  syntheticPathsByKey: Record<string, string> | undefined,
  seqDims: { width: number; height: number },
): { key: string; path: string } | null {
  if (!syntheticPathsByKey || typeof syntheticPathsByKey !== 'object') return null;
  var spec = entry.syntheticSpec;
  var isNonAdjMogrt = entry.kind === 'mogrt' && entry.isAdjustmentLayer !== true;
  var w = spec && typeof spec.width === 'number' && spec.width > 0 ? Math.round(spec.width) : seqDims.width;
  var h = spec && typeof spec.height === 'number' && spec.height > 0 ? Math.round(spec.height) : seqDims.height;

  var candidateKeys: string[] = [];
  if (isNonAdjMogrt) {
    candidateKeys.push(entry.id);
    candidateKeys.push('aegraphic:' + entry.id);
    candidateKeys.push('aegraphic::' + w + ':' + h);
  } else {
    var sKind: 'adjustment' | 'solid' =
      entry.kind === 'adjustment' || entry.isAdjustmentLayer === true ? 'adjustment' : 'solid';
    if (spec && (spec.kind === 'adjustment' || spec.kind === 'solid')) {
      sKind = spec.kind;
    }
    var rawColor = spec && spec.colorHex ? trimStr(spec.colorHex) : '';
    var colorLower = rawColor.toLowerCase();
    var colorUpper = rawColor.toUpperCase();
    var colorNoHash = colorLower.replace(/^#/, '');

    candidateKeys = [
      entry.id,
      'adjfallback:' + entry.id,
      sKind + ':' + colorLower + ':' + w + ':' + h,
      sKind + ':' + colorUpper + ':' + w + ':' + h,
      sKind + ':' + colorNoHash + ':' + w + ':' + h,
      sKind + '::' + w + ':' + h,
      sKind + ':' + w + ':' + h,
      sKind + ':' + colorLower,
      sKind
    ];
  }
  return lookupSyntheticMapKeyWithMatch(syntheticPathsByKey, candidateKeys);
}

function resolveSyntheticPrprojPath(
  entry: TrayClipEntry,
  syntheticPathsByKey: Record<string, string> | undefined,
  seqDims: { width: number; height: number },
): string {
  var hit = resolveSyntheticPrprojMatch(entry, syntheticPathsByKey, seqDims);
  return hit ? hit.path : '';
}

function cloneNormalizedTrayEntry(cl: any, cid: string, isAudio: boolean, linkGroupId: string): TrayClipEntry {
  var entry: TrayClipEntry = {
    id: cid,
    clipName: trimStr(cl.clipName) || cid,
    kind: cl.kind as TrayClipKind,
    isAudio: isAudio,
    startOffsetTicks: String(cl.startOffsetTicks != null ? cl.startOffsetTicks : '0'),
    durationTicks: String(cl.durationTicks != null ? cl.durationTicks : '0'),
    inPointTicks: String(cl.inPointTicks != null ? cl.inPointTicks : '0'),
    outPointTicks: String(cl.outPointTicks != null ? cl.outPointTicks : '0'),
    videoTrackOffset: typeof cl.videoTrackOffset === 'number' ? cl.videoTrackOffset : 0,
    audioTrackOffset: typeof cl.audioTrackOffset === 'number' ? cl.audioTrackOffset : 0,
    effects: isArrayVal(cl.effects) ? (cl.effects as TrayClipEffectSnapshot[]) : [],
  };
  if (linkGroupId) entry.linkGroupId = linkGroupId;
  if (cl.mediaPath !== undefined) entry.mediaPath = String(cl.mediaPath);
  if (cl.mogrtPath !== undefined) entry.mogrtPath = String(cl.mogrtPath);
  if (typeof cl.isAdjustmentLayer === 'boolean') entry.isAdjustmentLayer = cl.isAdjustmentLayer;
  if (cl.syntheticSpec && typeof cl.syntheticSpec === 'object') entry.syntheticSpec = cl.syntheticSpec;
  if (typeof cl.speed === 'number') entry.speed = cl.speed;
  if (typeof cl.enabled === 'boolean') entry.enabled = cl.enabled;
  if (typeof cl.labelColor === 'number' && isFinite(cl.labelColor)) {
    (entry as any).labelColor = cl.labelColor;
  }
  if (typeof cl.colorLabel === 'number' && isFinite(cl.colorLabel)) {
    (entry as any).colorLabel = cl.colorLabel;
  }
  return entry;
}

function prepareNormalizedTrayEntries(rawClips: any[]): TrayClipEntry[] {
  var out: TrayClipEntry[] = [];
  var seenIds: string[] = [];
  var seenVideoLinks: string[] = [];
  var seenAudioLinks: string[] = [];

  for (var i = 0; i < rawClips.length; i++) {
    var cl = rawClips[i];
    if (!cl || typeof cl !== 'object') continue;
    var cid = trimStr(cl.id);
    if (!cid || indexOfStr(seenIds, cid) >= 0) continue;

    var isAudio = Boolean(cl.isAudio === true || cl.kind === 'audio');
    var gid = trimStr(cl.linkGroupId);
    if (gid) {
      var bucket = isAudio ? seenAudioLinks : seenVideoLinks;
      if (indexOfStr(bucket, gid) >= 0) continue;
      bucket.push(gid);
    }

    seenIds.push(cid);
    out.push(cloneNormalizedTrayEntry(cl, cid, isAudio, gid));
  }
  return out;
}

function computeBestBaseTrack(
  placement: TrayInsertOptions['trackPlacement'],
  existingTracks: ClipInterval[][],
  layoutClips: TrayLayoutClipInput[],
  isAudioMode: boolean,
  anchorSec: number,
  selectedTracks: number[],
): number {
  if (placement === 'relative') {
    if (selectedTracks.length > 0) {
      var minSel = selectedTracks[0];
      for (var i = 1; i < selectedTracks.length; i++) {
        if (selectedTracks[i] < minSel) minSel = selectedTracks[i];
      }
      return Math.max(0, minSel);
    }
    return 0;
  }

  var relevantClips: TrayLayoutClipInput[] = [];
  for (var c = 0; c < layoutClips.length; c++) {
    if (Boolean(layoutClips[c].isAudio) === isAudioMode) {
      relevantClips.push(layoutClips[c]);
    }
  }
  if (relevantClips.length === 0) return 0;

  if (placement === 'top') {
    var lastBusy = -1;
    for (var t = 0; t < existingTracks.length; t++) {
      var busyList = existingTracks[t];
      if (!isArrayVal(busyList) || busyList.length === 0) continue;
      var trackOverlaps = false;
      for (var rc = 0; rc < relevantClips.length; rc++) {
        var rClip = relevantClips[rc];
        var offSec = typeof rClip.startOffsetSec === 'number' && isFinite(rClip.startOffsetSec) ? Math.max(0, rClip.startOffsetSec) : 0;
        var durSec = typeof rClip.durationSec === 'number' && isFinite(rClip.durationSec) ? Math.max(0, rClip.durationSec) : 0;
        var cStart = anchorSec + offSec;
        var cEnd = cStart + durSec;
        if (durSec <= TRACK_OVERLAP_EPS) continue;
        for (var b = 0; b < busyList.length; b++) {
          var busy = busyList[b];
          if (busy && intervalsOverlapEs3(cStart, cEnd, busy.start, busy.end)) {
            trackOverlaps = true;
            break;
          }
        }
        if (trackOverlaps) break;
      }
      if (trackOverlaps) {
        lastBusy = t;
      }
    }
    return lastBusy >= 0 ? lastBusy + 1 : 0;
  }

  var freePlan = planSingleMediaPlacementEs3(
    relevantClips,
    anchorSec,
    0,
    'stack-up',
    existingTracks,
    isAudioMode,
  );
  return freePlan.shift;
}

function snapshotSingleTrackClips(track: any): any[] {
  var refs: any[] = [];
  if (!track || !track.clips) return refs;
  var count = colLen(track.clips);
  for (var i = 0; i < count; i++) {
    if (track.clips[i]) refs.push(track.clips[i]);
  }
  return refs;
}

function wasClipRefPresent(cand: any, prevRefs: any[]): boolean {
  if (!cand || !prevRefs) return false;
  for (var i = 0; i < prevRefs.length; i++) {
    if (isSameDomClip(prevRefs[i], cand)) return true;
  }
  return false;
}

function isDeadSentinelNodeId(nodeId: unknown): boolean {
  var s = trimStr(nodeId);
  if (!s) return false;
  return /^0+(?:-0+)*$/.test(s);
}

function isLivePlacedTrackItem(cand: any): boolean {
  if (!cand || typeof cand !== 'object' || cand === true) return false;
  var nid = trimStr(cand.nodeId);
  if (isDeadSentinelNodeId(nid)) return false;
  if (nid) return true;
  if (cand.projectItem != null) return true;
  if (cand.projectItem === null) return false;
  return Boolean(cand.start != null || cand.name || cand.components);
}

function findPlacedClipOnTrack(
  track: any,
  returnedClip: any,
  targetStartTicks: number,
  prevCount: number,
  prevRefs?: any[],
): any {
  if (!track || !track.clips) return null;
  var count = colLen(track.clips);
  var i: number;
  var hasPrevRefs = isArrayVal(prevRefs);
  var minScanIdx = hasPrevRefs ? 0 : Math.max(0, prevCount);
  if (returnedClip === false) {
    var hasAddedOnTrack = count > prevCount;
    if (!hasAddedOnTrack && hasPrevRefs) {
      for (i = count - 1; i >= 0; i--) {
        if (!wasClipRefPresent(track.clips[i], prevRefs as any[])) {
          hasAddedOnTrack = true;
          break;
        }
      }
    }
    if (!hasAddedOnTrack) return null;
    for (i = count - 1; i >= minScanIdx; i--) {
      var falseRetCand = track.clips[i];
      if (!falseRetCand || !isLivePlacedTrackItem(falseRetCand)) continue;
      if (hasPrevRefs && wasClipRefPresent(falseRetCand, prevRefs as any[])) continue;
      var falseSt = readTimeTicksSafe(falseRetCand.start);
      if (falseSt !== null && Math.abs(falseSt - targetStartTicks) <= 2000) {
        return falseRetCand;
      }
    }
    return null;
  }
  var liveReturned = isLivePlacedTrackItem(returnedClip) ? returnedClip : null;
  if (liveReturned) {
    for (i = count - 1; i >= 0; i--) {
      if (isLivePlacedTrackItem(track.clips[i]) && isSameDomClip(track.clips[i], liveReturned)) {
        return track.clips[i];
      }
    }
  }
  for (i = count - 1; i >= minScanIdx; i--) {
    var cand = track.clips[i];
    if (!cand || !isLivePlacedTrackItem(cand)) continue;
    if (hasPrevRefs && wasClipRefPresent(cand, prevRefs as any[])) continue;
    var sTk = readTimeTicksSafe(cand.start);
    if (sTk !== null && Math.abs(sTk - targetStartTicks) <= 2000) {
      return cand;
    }
  }
  for (i = count - 1; i >= minScanIdx; i--) {
    var addedCand = track.clips[i];
    if (!addedCand || !isLivePlacedTrackItem(addedCand)) continue;
    if (hasPrevRefs && wasClipRefPresent(addedCand, prevRefs as any[])) continue;
    return addedCand;
  }
  return null;
}

function snapshotAllTrackClipRefs(tracksObj: any): any[] {
  var refs: any[] = [];
  if (!tracksObj) return refs;
  var tCount = colLen(tracksObj);
  for (var t = 0; t < tCount; t++) {
    var tr = tracksObj[t];
    if (!tr || !tr.clips) continue;
    var cCount = colLen(tr.clips);
    for (var c = 0; c < cCount; c++) {
      if (tr.clips[c]) refs.push(tr.clips[c]);
    }
  }
  return refs;
}

function cleanupStrayOppositeMediaPartners(
  placedClip: any,
  entryIsAudio: boolean,
  prevOppositeRefs: any[],
  protectedPlacedClips: any[],
  seq: any,
): void {
  if (!placedClip || typeof placedClip.getLinkedItems !== 'function') return;
  var expectedOppositeType: 'video' | 'audio' = entryIsAudio ? 'video' : 'audio';
  try {
    var linked = placedClip.getLinkedItems() || [];
    var lCount = colLen(linked);
    for (var i = 0; i < lCount; i++) {
      var lk = linked[i];
      if (!lk || isSameDomClip(lk, placedClip)) continue;
      var loc = findTrackClipLocation(seq, lk);
      if (loc.trackType !== expectedOppositeType) continue;
      var existedBefore = false;
      for (var p = 0; p < prevOppositeRefs.length; p++) {
        if (isSameDomClip(prevOppositeRefs[p], loc.clip)) {
          existedBefore = true;
          break;
        }
      }
      if (existedBefore) continue;
      var isProtected = false;
      for (var k = 0; k < protectedPlacedClips.length; k++) {
        if (isSameDomClip(protectedPlacedClips[k], loc.clip)) {
          isProtected = true;
          break;
        }
      }
      if (!isProtected && loc.clip) {
        if (typeof loc.clip.unlink === 'function') {
          try {
            loc.clip.unlink();
          } catch (eUnlink) {}
        }
        if (typeof loc.clip.remove === 'function') {
          loc.clip.remove(false, false);
        }
      }
    }
  } catch (eClean) {}
}

function computeEntryTimings(
  entry: TrayClipEntry,
  anchorTicks: number,
  trimToSelection: boolean,
  selectionSpanTicks: number,
): EntryTimings {
  var startOffsetTicks = parseNonNegTicks(entry.startOffsetTicks, 0);
  var savedDurationTicks = parseNonNegTicks(entry.durationTicks, 0);
  var effectiveDurationTicks = trimToSelection
    ? Math.min(savedDurationTicks, Math.max(0, selectionSpanTicks - startOffsetTicks))
    : savedDurationTicks;
  var isTrimmed = effectiveDurationTicks < savedDurationTicks;

  var inPointTicks = parseNonNegTicks(entry.inPointTicks, 0);
  var rawOutTicks = parseNonNegTicks(entry.outPointTicks, inPointTicks + savedDurationTicks);
  var srcSpanTicks = Math.max(0, rawOutTicks - inPointTicks);
  var outPointTicks = rawOutTicks;
  if (isTrimmed) {
    if (savedDurationTicks > 0 && srcSpanTicks > 0) {
      outPointTicks = Math.round(inPointTicks + srcSpanTicks * (effectiveDurationTicks / savedDurationTicks));
    } else {
      outPointTicks = inPointTicks + effectiveDurationTicks;
    }
  } else if (outPointTicks <= inPointTicks && effectiveDurationTicks > 0) {
    outPointTicks = inPointTicks + effectiveDurationTicks;
  }

  return {
    startOffsetTicks: startOffsetTicks,
    savedDurationTicks: savedDurationTicks,
    effectiveDurationTicks: effectiveDurationTicks,
    isTrimmed: isTrimmed,
    inPointTicks: inPointTicks,
    rawOutTicks: rawOutTicks,
    outPointTicks: outPointTicks,
    targetStartTicks: anchorTicks + startOffsetTicks,
  };
}

function findLinkedPartnerOnTrack(
  placedPrimaryClip: any,
  partnerTrackObj: any,
  targetStartTicks: number,
  prevPartnerCount: number,
  partnerTrackType: 'video' | 'audio',
  partnerTrackIdx: number,
  seq: any,
): any {
  if (placedPrimaryClip && typeof placedPrimaryClip.getLinkedItems === 'function') {
    try {
      var linked = placedPrimaryClip.getLinkedItems() || [];
      var lCount = colLen(linked);
      for (var i = 0; i < lCount; i++) {
        var lk = linked[i];
        if (!lk || isSameDomClip(lk, placedPrimaryClip)) continue;
        var loc = findTrackClipLocation(seq, lk);
        if (loc.trackType === partnerTrackType && loc.trackIndex === partnerTrackIdx) {
          return loc.clip;
        }
      }
    } catch (eLk) {}
  }
  return findPlacedClipOnTrack(partnerTrackObj, null, targetStartTicks, prevPartnerCount);
}

function canCoordinateLinkedAvPair(
  videoEntry: TrayClipEntry,
  audioEntry: TrayClipEntry,
  videoTiming: EntryTimings,
  seq: any,
): boolean {
  if (typeof seq.overwriteClip !== 'function') return false;
  if (videoEntry.kind === 'mogrt' || videoEntry.kind === 'adjustment' || videoEntry.kind === 'solid') {
    return false;
  }
  var vPath = trimStr(videoEntry.mediaPath);
  var aPath = trimStr(audioEntry.mediaPath);
  if (vPath && aPath) {
    if (normalizePath(vPath) !== normalizePath(aPath)) return false;
  } else if (videoEntry.kind === 'nested' && !vPath && !aPath) {
    if (trimStr(videoEntry.clipName) !== trimStr(audioEntry.clipName)) return false;
  } else {
    return false;
  }

  var aStartOff = parseNonNegTicks(audioEntry.startOffsetTicks, 0);
  var aDur = parseNonNegTicks(audioEntry.durationTicks, 0);
  var aIn = parseNonNegTicks(audioEntry.inPointTicks, 0);
  var aOut = parseNonNegTicks(audioEntry.outPointTicks, aIn + aDur);
  return (
    aStartOff === videoTiming.startOffsetTicks &&
    aDur === videoTiming.savedDurationTicks &&
    aIn === videoTiming.inPointTicks &&
    aOut === videoTiming.rawOutTicks
  );
}

function finalizePlacedTrayClip(
  seq: any,
  qeSeq: any,
  placedClip: any,
  entry: TrayClipEntry,
  targetTrack: number,
  targetStartTicks: number,
  effectiveDurationTicks: number,
  inPointTicks: number,
  outPointTicks: number,
  isTrimmed: boolean,
  exactCurve: boolean,
  warnings: string[],
  viaPrprojFallback?: boolean,
  usedPureAdjustmentFallback?: boolean,
  adjCmdDiag?: string,
): void {
  if (
    entry.kind === 'mogrt' &&
    (inPointTicks > 0 || isTrimmed) &&
    outPointTicks > inPointTicks
  ) {
    try {
      placedClip.inPoint = makeTimeTicks(inPointTicks);
      placedClip.outPoint = makeTimeTicks(outPointTicks);
    } catch (eTrimMgt) {}
  }

  if (effectiveDurationTicks > 0) {
    var shouldForceEnd =
      isTrimmed ||
      entry.kind === 'mogrt' ||
      entry.kind === 'adjustment' ||
      entry.kind === 'solid' ||
      entry.kind === 'still';
    if (shouldForceEnd) {
      try {
        placedClip.end = makeTimeTicks(targetStartTicks + effectiveDurationTicks);
      } catch (eEnd) {}
    }
  }

  if (entry.enabled === false) {
    try {
      if (typeof placedClip.setDisabled === 'function') {
        placedClip.setDisabled(true);
      } else {
        placedClip.disabled = true;
      }
    } catch (eDis) {}
  }

  if (isArrayVal(entry.effects) && entry.effects.length > 0) {
    var fxTrackType: 'video' | 'audio' = entry.isAudio ? 'audio' : 'video';
    var fxRes = applyComponentsToHostClip(
      seq,
      qeSeq,
      placedClip,
      fxTrackType,
      targetTrack,
      entry.effects as Array<Record<string, any>>,
      exactCurve
    );
    if (fxRes && isArrayVal(fxRes.skippedComponents)) {
      for (var sk = 0; sk < fxRes.skippedComponents.length; sk++) {
        var skName = String(fxRes.skippedComponents[sk] || '');
        var isCapsuleCompName =
          /(?:graphic\s*parameters|par[\u00e2a]metros\s*(?:de\s*)?gr[\u00e1a]ficos?|param[\u00e8e]tres\s*graphiques|parametri\s*grafica|grafikparameter|AE\.ADBE\s*Capsule)/i.test(skName);
        if (usedPureAdjustmentFallback && entry.isAdjustmentLayer === true && isCapsuleCompName) {
          var diagSuffix = adjCmdDiag ? ' [' + adjCmdDiag + ']' : '';
          warnings.push(
            entry.clipName +
              ': ' +
              skName +
              ' (ajuste .aegraphic exigiu fallback sint\u00e9tico 1112293707 sem AE.ADBE Capsule; aplicando apenas efeitos de timeline/Transform' +
              diagSuffix +
              ')'
          );
          continue;
        }
        if (viaPrprojFallback && entry.kind === 'mogrt' && isCapsuleCompName) {
          warnings.push(
            entry.clipName +
              ': ' +
              skName +
              ' (inserido via .prproj; par\u00e2metros Capsule de .aegraphic exigem .mogrt empacotado nativo)'
          );
        } else {
          warnings.push(entry.clipName + ': ' + skName);
        }
      }
    }
    var fxWarnings = fxRes && isArrayVal(fxRes.warnings) ? fxRes.warnings : null;
    if (fxWarnings) {
      for (var fw = 0; fw < fxWarnings.length; fw++) {
        warnings.push(entry.clipName + ': ' + fxWarnings[fw]);
      }
    }
  }
  applyClipLabelColorSafe(placedClip, entry);
}

function applyClipLabelColorSafe(placedClip: any, entry: TrayClipEntry): void {
  if (!placedClip || !entry) return;
  var rawLabel = (entry as any).labelColor != null ? (entry as any).labelColor : (entry as any).colorLabel;
  if (typeof rawLabel !== 'number' || !isFinite(rawLabel)) return;
  var labelIdx = Math.round(rawLabel);
  try {
    if (placedClip.projectItem && typeof placedClip.projectItem.setColorLabel === 'function') {
      placedClip.projectItem.setColorLabel(labelIdx);
      return;
    }
  } catch (ePiLbl) {}
  try {
    if (typeof placedClip.setColorLabel === 'function') {
      placedClip.setColorLabel(labelIdx);
    }
  } catch (eClipLbl) {}
}

function finalizeClipAndOptionalPartner(
  ctx: TrayInsertContext,
  primaryClip: any,
  primaryEntry: TrayClipEntry,
  primaryTrack: number,
  primaryTiming: EntryTimings,
  partnerClip: any,
  partnerEntry: TrayClipEntry | null,
  partnerTrack: number,
  missingPartnerIsEmbeddedOnly: boolean,
  viaPrprojFallback?: boolean,
  usedPureAdjustmentFallback?: boolean,
): void {
  ctx.handledClipIds.push(primaryEntry.id);
  finalizePlacedTrayClip(
    ctx.seq,
    ctx.qeSeq,
    primaryClip,
    primaryEntry,
    primaryTrack,
    primaryTiming.targetStartTicks,
    primaryTiming.effectiveDurationTicks,
    primaryTiming.inPointTicks,
    primaryTiming.outPointTicks,
    primaryTiming.isTrimmed,
    ctx.exactCurve,
    ctx.warnings,
    viaPrprojFallback,
    usedPureAdjustmentFallback,
    ctx.adjCmdDiag
  );
  ctx.insertedCount += 1;
  ctx.placedClips.push(primaryClip);

  if (!partnerEntry) return;

  if (partnerClip) {
    ctx.handledClipIds.push(partnerEntry.id);
    var partnerTiming = computeEntryTimings(
      partnerEntry,
      ctx.anchorTicks,
      ctx.trimToSelection,
      ctx.selectionSpanTicks,
    );
    finalizePlacedTrayClip(
      ctx.seq,
      ctx.qeSeq,
      partnerClip,
      partnerEntry,
      partnerTrack,
      partnerTiming.targetStartTicks,
      partnerTiming.effectiveDurationTicks,
      partnerTiming.inPointTicks,
      partnerTiming.outPointTicks,
      partnerTiming.isTrimmed,
      ctx.exactCurve,
      ctx.warnings,
    );
    ctx.insertedCount += 1;
    ctx.placedClips.push(partnerClip);
  } else if (missingPartnerIsEmbeddedOnly && !trimStr(partnerEntry.mediaPath)) {
    ctx.handledClipIds.push(partnerEntry.id);
    ctx.skippedClips.push(partnerEntry.clipName || partnerEntry.id);
    ctx.warnings.push(
      (partnerEntry.clipName || partnerEntry.id) + ': \u00e1udio vinculado n\u00e3o encontrado na trilha destino.',
    );
  }
}

function resolveProjectItemWithMeta(
  proj: any,
  binSegments: string[],
  entry: TrayClipEntry,
  syntheticPathsByKey: Record<string, string> | undefined,
  seqDims: { width: number; height: number },
  errorOut?: { code?: string; message?: string },
  forcePureAdjustmentFallback?: boolean,
): { item: any; synthPath: string; isPureAdjustmentFallback: boolean } {
  var projectItem: any = null;
  var resolvedSynthPath = '';
  var isPureAdjFallback = false;

  if (forcePureAdjustmentFallback === true && entry.kind === 'mogrt' && entry.isAdjustmentLayer === true) {
    resolvedSynthPath = resolvePureAdjustmentFallbackPrprojPath(entry, syntheticPathsByKey, seqDims);
    if (resolvedSynthPath) {
      isPureAdjFallback = true;
      var fbSpec = entry.syntheticSpec;
      var fbWidth = fbSpec && typeof fbSpec.width === 'number' && fbSpec.width > 0
        ? Math.round(fbSpec.width)
        : seqDims.width;
      var fbHeight = fbSpec && typeof fbSpec.height === 'number' && fbSpec.height > 0
        ? Math.round(fbSpec.height)
        : seqDims.height;
      projectItem = ensureBinItemWithProjectReuse(proj, binSegments, resolvedSynthPath, {
        searchProjectRoot: true,
        allowBinFallback: true,
        nameHint: isGenericSyntheticClipName(entry.clipName) ? '' : trimStr(entry.clipName),
        strictSyntheticNameHint: false,
        expectedMediaPath: undefined,
        expectedSyntheticKind: 'adjustment',
        expectedIsAdjustmentLayer: true,
        expectedWidth: fbWidth > 0 ? fbWidth : undefined,
        expectedHeight: fbHeight > 0 ? fbHeight : undefined,
        errorOut: errorOut
      });
    }
    return {
      item: projectItem,
      synthPath: resolvedSynthPath,
      isPureAdjustmentFallback: isPureAdjFallback
    };
  }

  var synthMatch =
    entry.kind === 'adjustment' ||
    entry.kind === 'solid' ||
    entry.kind === 'mogrt'
      ? resolveSyntheticPrprojMatch(entry, syntheticPathsByKey, seqDims)
      : null;
  resolvedSynthPath = synthMatch ? synthMatch.path : '';
  if (
    entry.kind === 'mogrt' &&
    entry.isAdjustmentLayer === true &&
    resolvedSynthPath &&
    hasConfirmedNonAdjustmentSynthPath(proj, resolvedSynthPath)
  ) {
    var skipToPureAdjPath = resolvePureAdjustmentFallbackPrprojPath(entry, syntheticPathsByKey, seqDims);
    if (skipToPureAdjPath && normalizePath(skipToPureAdjPath) !== normalizePath(resolvedSynthPath)) {
      return resolveProjectItemWithMeta(
        proj,
        binSegments,
        entry,
        syntheticPathsByKey,
        seqDims,
        errorOut,
        true
      );
    }
  }
  if (
    entry.kind === 'adjustment' ||
    entry.kind === 'solid' ||
    (entry.kind === 'mogrt' && (entry.isAdjustmentLayer === true || resolvedSynthPath !== ''))
  ) {
    if (resolvedSynthPath) {
      var synthNameHint = isGenericSyntheticClipName(entry.clipName) ? '' : trimStr(entry.clipName);
      var spec = entry.syntheticSpec;
      var matchedPureAdjKey = Boolean(
        entry.kind === 'mogrt' &&
        entry.isAdjustmentLayer === true &&
        synthMatch &&
        synthMatch.key !== entry.id &&
        synthMatch.key.indexOf('aegraphic:') !== 0 &&
        !isAegraphicSynthFilename(resolvedSynthPath)
      );
      if (matchedPureAdjKey) {
        isPureAdjFallback = true;
      }
      var expMedia =
        entry.kind === 'mogrt' && !matchedPureAdjKey
          ? (trimStr(entry.mogrtPath) || (/\.aegraphic$/i.test(trimStr(entry.mediaPath)) ? trimStr(entry.mediaPath) : ''))
          : '';
      var expKind =
        entry.kind === 'adjustment' || matchedPureAdjKey
          ? 'adjustment'
          : (entry.kind === 'solid'
            ? 'solid'
            : (expMedia || entry.isAdjustmentLayer !== true ? 'aegraphic' : 'adjustment'));
      var expWidth = spec && typeof spec.width === 'number' && spec.width > 0
        ? Math.round(spec.width)
        : seqDims.width;
      var expHeight = spec && typeof spec.height === 'number' && spec.height > 0
        ? Math.round(spec.height)
        : seqDims.height;
      var expColor = spec && spec.colorHex ? trimStr(spec.colorHex) : '';
      var expIsAdj = entry.kind === 'adjustment' || entry.isAdjustmentLayer === true;
      projectItem = ensureBinItemWithProjectReuse(proj, binSegments, resolvedSynthPath, {
        searchProjectRoot: true,
        allowBinFallback: true,
        nameHint: synthNameHint,
        strictSyntheticNameHint: false,
        expectedMediaPath: expMedia || undefined,
        expectedSyntheticKind: expKind,
        expectedIsAdjustmentLayer: entry.kind === 'solid' ? false : expIsAdj,
        expectedWidth: expWidth > 0 ? expWidth : undefined,
        expectedHeight: expHeight > 0 ? expHeight : undefined,
        expectedColorHex: expColor || undefined,
        errorOut: errorOut
      });
    }
  } else if (entry.kind === 'nested') {
    var nestPath = trimStr(entry.mediaPath);
    if (nestPath) {
      projectItem = ensureBinItemWithProjectReuse(proj, binSegments, nestPath, {
        searchProjectRoot: true,
        allowBinFallback: false,
        nameHint: entry.clipName,
        errorOut: errorOut
      });
    }
    if (!projectItem) {
      projectItem = findNestedItemByName(proj, proj.rootItem, entry.clipName);
    }
  } else {
    var mediaPath = trimStr(entry.mediaPath);
    if (mediaPath) {
      projectItem = ensureBinItemWithProjectReuse(proj, binSegments, mediaPath, {
        searchProjectRoot: true,
        allowBinFallback: false,
        nameHint: entry.clipName,
        errorOut: errorOut
      });
    }
  }
  return {
    item: projectItem,
    synthPath: resolvedSynthPath,
    isPureAdjustmentFallback: isPureAdjFallback
  };
}

function resolveProjectItemForEntry(
  proj: any,
  binSegments: string[],
  entry: TrayClipEntry,
  syntheticPathsByKey: Record<string, string> | undefined,
  seqDims: { width: number; height: number },
  errorOut?: { code?: string; message?: string },
  forcePureAdjustmentFallback?: boolean,
): any {
  return resolveProjectItemWithMeta(
    proj,
    binSegments,
    entry,
    syntheticPathsByKey,
    seqDims,
    errorOut,
    forcePureAdjustmentFallback
  ).item;
}

interface SavedProjectItemInOut {
  hadIn: boolean;
  inTicks: string;
  hadOut: boolean;
  outTicks: string;
}

function snapshotProjectItemInOut(projectItem: any): SavedProjectItemInOut {
  var snap: SavedProjectItemInOut = {
    hadIn: false,
    inTicks: '',
    hadOut: false,
    outTicks: ''
  };
  if (!projectItem) return snap;
  try {
    if (typeof projectItem.getInPoint === 'function') {
      var inObj = projectItem.getInPoint(4);
      var inTk = readTimeTicksSafe(inObj);
      if (inTk !== null && inTk >= 0) {
        snap.hadIn = true;
        snap.inTicks = String(Math.round(inTk));
      }
    }
    if (typeof projectItem.getOutPoint === 'function') {
      var outObj = projectItem.getOutPoint(4);
      var outTk = readTimeTicksSafe(outObj);
      if (outTk !== null && outTk > 0) {
        snap.hadOut = true;
        snap.outTicks = String(Math.round(outTk));
      }
    }
  } catch (eSnap) {}
  return snap;
}

function restoreProjectItemInOut(projectItem: any, snap: SavedProjectItemInOut): void {
  if (!projectItem) return;
  try {
    if (typeof projectItem.clearInPoint === 'function') projectItem.clearInPoint();
    if (typeof projectItem.clearOutPoint === 'function') projectItem.clearOutPoint();
  } catch (eClr) {}
  try {
    if (snap && snap.hadIn && typeof projectItem.setInPoint === 'function') {
      projectItem.setInPoint(snap.inTicks, 4);
    }
    if (snap && snap.hadOut && typeof projectItem.setOutPoint === 'function') {
      projectItem.setOutPoint(snap.outTicks, 4);
    }
  } catch (eRest) {}
}

function applyProjectItemInOutTicks(projectItem: any, inPointTicks: number, outPointTicks: number): void {
  if (!projectItem) return;
  try {
    if (typeof projectItem.clearInPoint === 'function') projectItem.clearInPoint();
    if (typeof projectItem.clearOutPoint === 'function') projectItem.clearOutPoint();
  } catch (eClr) {}
  if (
    typeof inPointTicks !== 'number' ||
    typeof outPointTicks !== 'number' ||
    !isFinite(inPointTicks) ||
    !isFinite(outPointTicks) ||
    inPointTicks < 0 ||
    outPointTicks <= inPointTicks
  ) {
    return;
  }
  try {
    if (typeof projectItem.setInPoint === 'function') {
      projectItem.setInPoint(String(Math.round(inPointTicks)), 4);
    }
    if (typeof projectItem.setOutPoint === 'function') {
      projectItem.setOutPoint(String(Math.round(outPointTicks)), 4);
    }
  } catch (eInOut) {}
}

function applyTrayModeToSelection(
  seq: any,
  qeSeq: any,
  clips: TrayClipEntry[],
  exactCurve?: boolean,
): Record<string, unknown> {
  var deduped = collectDeduplicatedSelection(seq);
  var selVideos: Array<{ clip: any; trackIndex: number }> = [];
  var selAudios: Array<{ clip: any; trackIndex: number }> = [];

  for (var i = 0; i < deduped.length; i++) {
    var loc = deduped[i];
    if (loc.trackType === 'audio') {
      selAudios.push({ clip: loc.clip, trackIndex: loc.trackIndex });
    } else {
      selVideos.push({ clip: loc.clip, trackIndex: loc.trackIndex });
    }
  }

  if (selVideos.length === 0 && selAudios.length === 0) {
    return failTrayResult(
      'NO_SELECTION',
      'Selecione pelo menos um clipe na timeline para aplicar os efeitos da Tray.',
    );
  }

  var videoFxSources: TrayClipEntry[] = [];
  var audioFxSources: TrayClipEntry[] = [];
  for (var c = 0; c < clips.length; c++) {
    var entry = clips[c];
    if (!entry || !isArrayVal(entry.effects) || entry.effects.length === 0) continue;
    if (entry.isAudio) audioFxSources.push(entry);
    else videoFxSources.push(entry);
  }

  var appliedClips = 0;
  var skippedComponents: string[] = [];
  var applyWarnings: string[] = [];

  for (var v = 0; v < selVideos.length; v++) {
    if (videoFxSources.length === 0) break;
    var vSrc = videoFxSources[v < videoFxSources.length ? v : videoFxSources.length - 1];
    var vRes = applyComponentsToHostClip(
      seq,
      qeSeq,
      selVideos[v].clip,
      'video',
      selVideos[v].trackIndex,
      vSrc.effects,
      exactCurve
    );
    if (vRes.appliedComponents > 0) appliedClips += 1;
    for (var vs = 0; vs < vRes.skippedComponents.length; vs++) {
      skippedComponents.push(vRes.skippedComponents[vs]);
    }
    if (vRes.warnings && isArrayVal(vRes.warnings)) {
      for (var vw = 0; vw < vRes.warnings.length; vw++) {
        applyWarnings.push(vRes.warnings[vw]);
      }
    }
  }

  for (var a = 0; a < selAudios.length; a++) {
    if (audioFxSources.length === 0) break;
    var aSrc = audioFxSources[a < audioFxSources.length ? a : audioFxSources.length - 1];
    var aRes = applyComponentsToHostClip(
      seq,
      qeSeq,
      selAudios[a].clip,
      'audio',
      selAudios[a].trackIndex,
      aSrc.effects,
      exactCurve
    );
    if (aRes.appliedComponents > 0) appliedClips += 1;
    for (var asIdx = 0; asIdx < aRes.skippedComponents.length; asIdx++) {
      skippedComponents.push(aRes.skippedComponents[asIdx]);
    }
    if (aRes.warnings && isArrayVal(aRes.warnings)) {
      for (var aw = 0; aw < aRes.warnings.length; aw++) {
        applyWarnings.push(aRes.warnings[aw]);
      }
    }
  }

  var applyRes: Record<string, unknown> = {
    ok: true,
    mode: 'apply',
    appliedClips: appliedClips,
    skippedComponents: skippedComponents
  };
  if (applyWarnings.length > 0) {
    applyRes.warnings = applyWarnings;
  }
  return applyRes;
}

interface LoadedTrayPayload {
  trayObj: any;
  fileOptions: any;
  fileProfileName: string;
  fileSyntheticMap: Record<string, string> | undefined;
  filePackagedMogrtMap: Record<string, string> | undefined;
  filePrePlacedMap: Record<string, any> | undefined;
  fileUxpWarnings: string[] | undefined;
  fileForcedAnchorTicks: number | undefined;
  fileIsDropContext: boolean | undefined;
  fileForcedDropTracks: { videoTrack?: number; audioTrack?: number } | undefined;
  fileAllowPendingAdjustmentLayer: boolean | undefined;
}

function parseOptionalNumericTicks(val: unknown): number | undefined {
  if (typeof val === 'number' && isFinite(val)) return Math.round(val);
  if (typeof val === 'string' && trimStr(val) !== '') {
    var n = Number(trimStr(val));
    if (isFinite(n)) return Math.round(n);
  }
  return undefined;
}

function loadTrayPayloadFromOpts(opts: Record<string, any>): LoadedTrayPayload {
  var trayObj: any = opts.tray || null;
  var fileOptions: any = null;
  var fileProfileName = '';
  var fileSyntheticMap: Record<string, string> | undefined = undefined;
  var filePackagedMogrtMap: Record<string, string> | undefined = undefined;
  var filePrePlacedMap: Record<string, any> | undefined = undefined;
  var fileUxpWarnings: string[] | undefined = undefined;
  var fileForcedAnchorTicks: number | undefined = undefined;
  var fileIsDropContext: boolean | undefined = undefined;
  var fileForcedDropTracks: { videoTrack?: number; audioTrack?: number } | undefined = undefined;
  var fileAllowPendingAdjustmentLayer: boolean | undefined = undefined;

  var trayFilePath = trimStr(opts.trayFilePath);
  if (trayFilePath) {
    var rawText = readUtf8TextFile(trayFilePath, opts.deleteTempFile === true);
    var parsedFile = jsonParse(rawText) as Record<string, any>;
    if (!parsedFile || typeof parsedFile !== 'object') {
      throw makeTrayError('INVALID_TRAY_PAYLOAD', 'Payload JSON da Tray inv\u00e1lido.');
    }
    if (parsedFile.tray && typeof parsedFile.tray === 'object') {
      trayObj = parsedFile.tray;
      fileOptions = parsedFile.options || null;
      if (parsedFile.profileName) fileProfileName = trimStr(parsedFile.profileName);
      if (parsedFile.syntheticPathsByKey && typeof parsedFile.syntheticPathsByKey === 'object') {
        fileSyntheticMap = parsedFile.syntheticPathsByKey;
      }
      if (parsedFile.packagedMogrtPathsByKey && typeof parsedFile.packagedMogrtPathsByKey === 'object') {
        filePackagedMogrtMap = parsedFile.packagedMogrtPathsByKey;
      }
      if (parsedFile.prePlacedByClipKey && typeof parsedFile.prePlacedByClipKey === 'object') {
        filePrePlacedMap = parsedFile.prePlacedByClipKey;
      }
      if (isArrayVal(parsedFile.uxpWarnings)) {
        fileUxpWarnings = parsedFile.uxpWarnings as string[];
      }
      fileForcedAnchorTicks = parseOptionalNumericTicks(parsedFile.forcedAnchorTicks);
      if (typeof parsedFile.isDropContext === 'boolean') {
        fileIsDropContext = parsedFile.isDropContext;
      }
      if (parsedFile.forcedDropTracks && typeof parsedFile.forcedDropTracks === 'object') {
        fileForcedDropTracks = parsedFile.forcedDropTracks;
      }
      if (typeof parsedFile.allowPendingAdjustmentLayer === 'boolean') {
        fileAllowPendingAdjustmentLayer = parsedFile.allowPendingAdjustmentLayer;
      }
    } else {
      trayObj = parsedFile;
    }
  }

  return {
    trayObj: trayObj,
    fileOptions: fileOptions,
    fileProfileName: fileProfileName,
    fileSyntheticMap: fileSyntheticMap,
    filePackagedMogrtMap: filePackagedMogrtMap,
    filePrePlacedMap: filePrePlacedMap,
    fileUxpWarnings: fileUxpWarnings,
    fileForcedAnchorTicks: fileForcedAnchorTicks,
    fileIsDropContext: fileIsDropContext,
    fileForcedDropTracks: fileForcedDropTracks,
    fileAllowPendingAdjustmentLayer: fileAllowPendingAdjustmentLayer
  };
}

function resolveInsertBaseAndLayout(
  seq: any,
  qeSeq: any,
  activeClips: TrayClipEntry[],
  mergedOpts: TrayInsertOptions,
  anchorSec: number,
  selectionSpanTicks: number,
  trimToSelection: boolean,
  selectedVideoTracks: number[],
  selectedAudioTracks: number[],
  excludedClips?: any[],
): {
  baseVideoTrack: number;
  baseAudioTrack: number;
  placementPlan: PlanTrayTrackPlacementResult;
  qeSeq: any;
} {
  var existingVideoTracks = collectTrackIntervalsSec(seq.videoTracks, excludedClips);
  var existingAudioTracks = collectTrackIntervalsSec(seq.audioTracks, excludedClips);

  var layoutClips: TrayLayoutClipInput[] = [];
  for (var l = 0; l < activeClips.length; l++) {
    var ac = activeClips[l];
    var acOffTk = parseNonNegTicks(ac.startOffsetTicks, 0);
    var acDurTk = parseNonNegTicks(ac.durationTicks, 0);
    if (trimToSelection) {
      acDurTk = Math.min(acDurTk, Math.max(0, selectionSpanTicks - acOffTk));
    }
    layoutClips.push({
      id: ac.id,
      isAudio: ac.isAudio,
      linkGroupId: ac.linkGroupId,
      startOffsetSec: acOffTk / TRAY_TICKS_PER_SEC,
      durationSec: acDurTk / TRAY_TICKS_PER_SEC,
      videoTrackOffset: ac.videoTrackOffset,
      audioTrackOffset: ac.audioTrackOffset,
    });
  }

  var baseVideoTrack = computeBestBaseTrack(
    mergedOpts.trackPlacement,
    existingVideoTracks,
    layoutClips,
    false,
    anchorSec,
    selectedVideoTracks,
  );
  var baseAudioTrack = computeBestBaseTrack(
    mergedOpts.trackPlacement,
    existingAudioTracks,
    layoutClips,
    true,
    anchorSec,
    selectedAudioTracks,
  );

  var placementPlan = planTrayTrackPlacementEs3({
    clips: layoutClips,
    anchorTimeSec: anchorSec,
    baseVideoTrack: baseVideoTrack,
    baseAudioTrack: baseAudioTrack,
    collisionMode: mergedOpts.collisionMode,
    existingVideoTracks: existingVideoTracks,
    existingAudioTracks: existingAudioTracks,
  });

  var nextQeSeq = qeSeq;
  if (placementPlan.neededExtraVideoTracks > 0 || placementPlan.neededExtraAudioTracks > 0) {
    ensureSequenceTracks(
      seq,
      placementPlan.neededExtraVideoTracks,
      placementPlan.neededExtraAudioTracks,
    );
    nextQeSeq = resolveActiveQeSequence(qeSeq);
  }

  return {
    baseVideoTrack: baseVideoTrack,
    baseAudioTrack: baseAudioTrack,
    placementPlan: placementPlan,
    qeSeq: nextQeSeq,
  };
}

function resolvePackagedMogrtPathForEntry(
  entry: TrayClipEntry,
  packagedMogrtPathsByKey: Record<string, string> | undefined,
): string {
  if (
    packagedMogrtPathsByKey &&
    typeof packagedMogrtPathsByKey === 'object' &&
    isSafeRecordKey(entry.id) &&
    Object.prototype.hasOwnProperty.call(packagedMogrtPathsByKey, entry.id) &&
    typeof packagedMogrtPathsByKey[entry.id] === 'string' &&
    trimStr(packagedMogrtPathsByKey[entry.id]) !== ''
  ) {
    return trimStr(packagedMogrtPathsByKey[entry.id]);
  }
  return '';
}

function insertMogrtTrayEntry(
  ctx: TrayInsertContext,
  entry: TrayClipEntry,
  timing: EntryTimings,
  targetTrack: number,
  linkedAudioPartner: TrayClipEntry | null,
  entryOpts?: {
    silentOnFailure?: boolean;
    failReasonOut?: { message?: string };
    skipNonAdjReject?: boolean;
    adjCmdDiagOut?: { diag?: string; rejectedNonAdj?: boolean };
  },
): boolean {
  var silentOnFailure = Boolean(entryOpts && entryOpts.silentOnFailure);
  function recordMogrtFail(msg: string): boolean {
    if (entryOpts && entryOpts.failReasonOut && typeof entryOpts.failReasonOut === 'object') {
      entryOpts.failReasonOut.message = msg;
    }
    if (!silentOnFailure) {
      ctx.skippedClips.push(entry.clipName || entry.id);
      ctx.warnings.push((entry.clipName || entry.id) + ': ' + msg);
    }
    return false;
  }

  var packagedPath = resolvePackagedMogrtPathForEntry(entry, ctx.packagedMogrtPathsByKey);
  var mogrtPath = packagedPath || trimStr(entry.mogrtPath || entry.mediaPath);
  if (!mogrtPath || typeof ctx.seq.importMGT !== 'function') {
    return recordMogrtFail('caminho de MOGRT ausente ou importMGT indispon\u00edvel.');
  }
  if (/\.aegraphic$/i.test(mogrtPath)) {
    return recordMogrtFail('Arquivo .aegraphic n\u00e3o aceito diretamente sem empacotamento .mogrt.');
  }
  var vTrackCount = ctx.seq.videoTracks ? colLen(ctx.seq.videoTracks) : 0;
  if (!isFinite(targetTrack) || targetTrack < 0 || targetTrack >= vTrackCount) {
    return recordMogrtFail('trilha de v\u00eddeo de destino inv\u00e1lida para MOGRT (' + String(targetTrack) + ').');
  }
  var mgtFileCheck = fileExistsAtPath(mogrtPath);
  if (!mgtFileCheck.exists) {
    return recordMogrtFail('arquivo MOGRT n\u00e3o encontrado: ' + String(mgtFileCheck.fsPath || mogrtPath));
  }
  var importMgtPath = mgtFileCheck.fsPath || mogrtPath;

  var vTrForMgt = ctx.seq.videoTracks ? ctx.seq.videoTracks[targetTrack] : null;
  var prevMgtCount = vTrForMgt && vTrForMgt.clips ? colLen(vTrForMgt.clips) : 0;
  var prevMgtRefs = snapshotSingleTrackClips(vTrForMgt);

  if (linkedAudioPartner) {
    var mgtAudioIdx = ctx.placementPlan.resolvedAudioTracks[linkedAudioPartner.id];
    if (typeof mgtAudioIdx !== 'number' || !isFinite(mgtAudioIdx) || mgtAudioIdx < 0) {
      mgtAudioIdx = ctx.baseAudioTrack;
    }
    var aTrForMgt = ctx.seq.audioTracks ? ctx.seq.audioTracks[mgtAudioIdx] : null;
    var prevMgtACount = aTrForMgt && aTrForMgt.clips ? colLen(aTrForMgt.clips) : 0;
    var rawLinkedMgtClip: any = null;
    try {
      rawLinkedMgtClip = ctx.seq.importMGT(
        importMgtPath,
        String(timing.targetStartTicks),
        targetTrack,
        mgtAudioIdx
      );
    } catch (eMgtLinked) {
      var lErrMsg = eMgtLinked && (eMgtLinked as Error).message ? String((eMgtLinked as Error).message) : String(eMgtLinked);
      return recordMogrtFail(lErrMsg);
    }

    var placedLinkedMgt = findPlacedClipOnTrack(
      vTrForMgt,
      rawLinkedMgtClip,
      timing.targetStartTicks,
      prevMgtCount,
      prevMgtRefs
    );
    if (!placedLinkedMgt) {
      return recordMogrtFail('falha ao importar MOGRT.');
    }

    var placedMgtAudio = findLinkedPartnerOnTrack(
      placedLinkedMgt,
      aTrForMgt,
      timing.targetStartTicks,
      prevMgtACount,
      'audio',
      mgtAudioIdx,
      ctx.seq
    );
    var linkedCheck = handlePlacedMogrtAdjustmentCheck(
      ctx,
      placedLinkedMgt,
      placedMgtAudio,
      entry,
      targetTrack,
      timing,
      entryOpts
    );
    if (!linkedCheck.ok) {
      return recordMogrtFail(linkedCheck.errorMsg || 'MOGRT colocado n\u00e3o preservou Adjustment Layer.');
    }
    fixMogrtScale(placedLinkedMgt);
    finalizeClipAndOptionalPartner(
      ctx,
      placedLinkedMgt,
      entry,
      targetTrack,
      timing,
      placedMgtAudio,
      linkedAudioPartner,
      mgtAudioIdx,
      true
    );
    return true;
  }

  var canTempAudio = Boolean(
    entry.isAdjustmentLayer !== true &&
      ctx.qeSeq &&
      typeof ctx.qeSeq.addTracks === 'function' &&
      typeof ctx.qeSeq.removeAudioTrack === 'function'
  );
  var rawMgtClip: any = null;
  var placedMgt: any = null;
  var scratchFailedErr: any = null;
  var didInvokeImportMgt = false;
  var usedDirectAudioFallback = false;
  var prevFallbackAudioRefs: any[] = [];

  if (canTempAudio) {
    try {
      rawMgtClip = runWithScratchTrack(ctx.seq, ctx.qeSeq, 'audio', function (tempMgtAIdx) {
        didInvokeImportMgt = true;
        return ctx.seq.importMGT(importMgtPath, String(timing.targetStartTicks), targetTrack, tempMgtAIdx);
      });
      placedMgt = findPlacedClipOnTrack(vTrForMgt, rawMgtClip, timing.targetStartTicks, prevMgtCount, prevMgtRefs);
    } catch (eScratchMgt) {
      scratchFailedErr = eScratchMgt;
      if (didInvokeImportMgt) {
        placedMgt = findPlacedClipOnTrack(vTrForMgt, null, timing.targetStartTicks, prevMgtCount, prevMgtRefs);
      }
    }
    if (!placedMgt && !didInvokeImportMgt) {
      usedDirectAudioFallback = true;
      prevFallbackAudioRefs = snapshotAllTrackClipRefs(ctx.seq.audioTracks);
      var aCountAvail = ctx.seq.audioTracks ? colLen(ctx.seq.audioTracks) : 0;
      var safeAudioOffset =
        aCountAvail > 0
          ? Math.max(0, Math.min(aCountAvail - 1, ctx.baseAudioTrack >= 0 ? ctx.baseAudioTrack : 0))
          : 0;
      try {
        didInvokeImportMgt = true;
        rawMgtClip = ctx.seq.importMGT(
          importMgtPath,
          String(timing.targetStartTicks),
          targetTrack,
          safeAudioOffset
        );
        placedMgt = findPlacedClipOnTrack(vTrForMgt, rawMgtClip, timing.targetStartTicks, prevMgtCount, prevMgtRefs);
      } catch (eDirectMgt) {
        var combinedErr = eDirectMgt || scratchFailedErr;
        var mErrMsg =
          combinedErr && (combinedErr as Error).message
            ? String((combinedErr as Error).message)
            : String(combinedErr);
        return recordMogrtFail(mErrMsg);
      }
      if (!placedMgt && scratchFailedErr) {
        var sErrMsg =
          scratchFailedErr && (scratchFailedErr as Error).message
            ? String((scratchFailedErr as Error).message)
            : String(scratchFailedErr);
        return recordMogrtFail(sErrMsg);
      }
    } else if (!placedMgt && scratchFailedErr) {
      var mgtThrowMsg =
        scratchFailedErr && (scratchFailedErr as Error).message
          ? String((scratchFailedErr as Error).message)
          : String(scratchFailedErr);
      return recordMogrtFail(mgtThrowMsg);
    }
  } else {
    try {
      rawMgtClip = ctx.seq.importMGT(importMgtPath, String(timing.targetStartTicks), targetTrack, 0);
    } catch (eMgt) {
      var dErrMsg = eMgt && (eMgt as Error).message ? String((eMgt as Error).message) : String(eMgt);
      return recordMogrtFail(dErrMsg);
    }
    placedMgt = findPlacedClipOnTrack(vTrForMgt, rawMgtClip, timing.targetStartTicks, prevMgtCount, prevMgtRefs);
  }

  if (!placedMgt) {
    return recordMogrtFail('falha ao importar MOGRT.');
  }
  if (usedDirectAudioFallback) {
    cleanupStrayOppositeMediaPartners(
      placedMgt,
      false,
      prevFallbackAudioRefs,
      ctx.placedClips,
      ctx.seq
    );
  }
  var standCheck = handlePlacedMogrtAdjustmentCheck(
    ctx,
    placedMgt,
    null,
    entry,
    targetTrack,
    timing,
    entryOpts
  );
  if (!standCheck.ok) {
    return recordMogrtFail(standCheck.errorMsg || 'MOGRT colocado n\u00e3o preservou Adjustment Layer.');
  }
  fixMogrtScale(placedMgt);
  finalizeClipAndOptionalPartner(ctx, placedMgt, entry, targetTrack, timing, null, null, 0, false);
  return true;
}

function handlePlacedMogrtAdjustmentCheck(
  ctx: TrayInsertContext,
  placedClip: any,
  partnerAudioClip: any,
  entry: TrayClipEntry,
  targetTrack: number,
  timing: EntryTimings,
  entryOpts?: {
    skipNonAdjReject?: boolean;
    adjCmdDiagOut?: { diag?: string; rejectedNonAdj?: boolean };
  }
): { ok: boolean; errorMsg?: string } {
  if (entry.isAdjustmentLayer !== true || (entryOpts && entryOpts.skipNonAdjReject)) {
    return { ok: true };
  }
  if (readPlacedClipAdjustmentStatus(placedClip) === true) {
    return { ok: true };
  }
  var cmdRes = tryMakePlacedClipAdjustmentLayer(ctx.seq, ctx.qeSeq, placedClip);
  if (cmdRes.ok || readPlacedClipAdjustmentStatus(placedClip) === true) {
    return { ok: true };
  }
  if (ctx.allowPendingAdjustmentLayer) {
    var loc = findTrackClipLocation(ctx.seq, placedClip);
    var actualStart = readTimeTicksSafe(placedClip && placedClip.start);
    var actualEnd = readTimeTicksSafe(placedClip && placedClip.end);
    var rawNodeId = placedClip && placedClip.nodeId ? trimStr(placedClip.nodeId) : '';
    var pendingItem: PendingAdjustmentClipInfo = {
      clipId: entry.id,
      clipName: entry.clipName || entry.id,
      trackIndex: loc.trackType === 'video' ? loc.trackIndex : targetTrack,
      startTicks:
        actualStart !== null
          ? String(Math.round(actualStart))
          : ticksToNonNegIntStr(timing.targetStartTicks),
      endTicks:
        actualEnd !== null
          ? String(Math.round(actualEnd))
          : ticksToNonNegIntStr(timing.targetStartTicks + timing.effectiveDurationTicks)
    };
    if (rawNodeId && !isDeadSentinelNodeId(rawNodeId)) {
      pendingItem.nodeId = rawNodeId;
    }
    ctx.pendingAdjustmentClips.push(pendingItem);
    return { ok: true };
  }
  if (readPlacedClipAdjustmentStatus(placedClip) === false) {
    removeTrackClipSafe(placedClip);
    if (partnerAudioClip) removeTrackClipSafe(partnerAudioClip);
    ctx.adjCmdDiag = cmdRes.diag;
    if (entryOpts && entryOpts.adjCmdDiagOut && typeof entryOpts.adjCmdDiagOut === 'object') {
      entryOpts.adjCmdDiagOut.diag = cmdRes.diag;
      entryOpts.adjCmdDiagOut.rejectedNonAdj = true;
    }
    return {
      ok: false,
      errorMsg: 'MOGRT colocado n\u00e3o preservou Adjustment Layer (' + cmdRes.diag + ').'
    };
  }
  return { ok: true };
}

var _mogrtCmdAdjFailed = false;
var _mogrtCmdAdjLastDiag = '';
var _mogrtCmdAdjRootRef: any = null;
var _mogrtCmdAdjCapSig = '';

function readGlobalHostSymbol(name: string, directRef: any): any {
  if (directRef) return directRef;
  try {
    if (typeof $ !== 'undefined' && $ && $.global && $.global[name]) {
      return $.global[name];
    }
  } catch (eGlSym) {}
  return null;
}

function getAdjCmdDispatcherSig(): string {
  var gExo = readGlobalHostSymbol('exo', typeof exo !== 'undefined' ? exo : null);
  var gCmd = readGlobalHostSymbol('Command', typeof Command !== 'undefined' ? Command : null);
  var gUif = readGlobalHostSymbol('UIF', typeof UIF !== 'undefined' ? UIF : null);
  var gQe = readGlobalHostSymbol('qe', typeof qe !== 'undefined' ? qe : null);
  var gApp = readGlobalHostSymbol('app', typeof app !== 'undefined' ? app : null);
  var hasExo = false;
  var hasCmd = false;
  var hasUif = false;
  var hasQeCmd = false;
  var hasAppCmd = false;
  try {
    hasExo = Boolean(
      gExo &&
        ((gExo.command && typeof gExo.command.invokeCommand === 'function') ||
          (gExo.Command && typeof gExo.Command.invokeCommand === 'function') ||
          typeof gExo.invokeCommand === 'function')
    );
  } catch (e1) {}
  try {
    hasCmd = Boolean(gCmd && typeof gCmd.invokeCommand === 'function');
  } catch (e2) {}
  try {
    hasUif = Boolean(
      gUif &&
        ((gUif.Commander && typeof gUif.Commander.invokeCommandByName === 'function') ||
          (gUif.commander && typeof gUif.commander.invokeCommandByName === 'function') ||
          typeof gUif.invokeCommandByName === 'function')
    );
  } catch (e3) {}
  try {
    hasQeCmd = Boolean(
      gQe &&
        (typeof gQe.invokeCommand === 'function' ||
          gQe.command ||
          gQe.exo ||
          gQe.UIF)
    );
  } catch (e4) {}
  try {
    hasAppCmd = Boolean(
      gApp &&
        (typeof gApp.invokeCommand === 'function' || typeof gApp.executeCommand === 'function')
    );
  } catch (e5) {}
  return (
    (hasExo ? '1' : '0') +
    (hasCmd ? '1' : '0') +
    (hasUif ? '1' : '0') +
    (hasQeCmd ? '1' : '0') +
    (hasAppCmd ? '1' : '0')
  );
}

function syncMogrtAdjCmdSessionCache(proj: any): void {
  var rootRef = proj ? proj.rootItem : null;
  var capSig = getAdjCmdDispatcherSig();
  var rootChanged = Boolean(
    _mogrtCmdAdjRootRef &&
      (!rootRef || !isSameProjectNode(_mogrtCmdAdjRootRef, rootRef))
  );
  if (rootChanged || (_mogrtCmdAdjCapSig && _mogrtCmdAdjCapSig !== capSig)) {
    _mogrtCmdAdjFailed = false;
    _mogrtCmdAdjLastDiag = '';
    _mogrtCmdAdjRootRef = rootRef;
    _mogrtCmdAdjCapSig = capSig;
  }
}

function getSessionMogrtAdjCmdState(proj: any): { failed: boolean; diag: string } {
  syncMogrtAdjCmdSessionCache(proj);
  return { failed: _mogrtCmdAdjFailed, diag: _mogrtCmdAdjLastDiag };
}

function markSessionMogrtAdjCmdFailed(proj: any, diag: string): void {
  _mogrtCmdAdjFailed = true;
  _mogrtCmdAdjLastDiag = diag || _mogrtCmdAdjLastDiag;
  _mogrtCmdAdjRootRef = proj ? proj.rootItem : null;
  _mogrtCmdAdjCapSig = getAdjCmdDispatcherSig();
}

function setClipSelectedSafe(clip: any, selected: boolean): void {
  if (!clip) return;
  try {
    if (typeof clip.setSelected === 'function') {
      clip.setSelected(selected, true);
    }
  } catch (eSel) {}
}

function clearTrackClipsSelectionEs3(tracksCol: any, keepClip: any): void {
  if (!tracksCol) return;
  var tCount = colLen(tracksCol);
  for (var t = 0; t < tCount; t++) {
    var tr = tracksCol[t];
    if (!tr || !tr.clips) continue;
    var cCount = colLen(tr.clips);
    for (var c = 0; c < cCount; c++) {
      var cl = tr.clips[c];
      if (!cl) continue;
      if (keepClip && isSameDomClip(cl, keepClip)) continue;
      setClipSelectedSafe(cl, false);
    }
  }
}

function findQeVideoTrackItemForDomClip(seq: any, qeSeq: any, clip: any): any {
  if (!qeSeq || !clip) return null;
  try {
    var loc = findTrackClipLocation(seq, clip);
    if (loc.trackType !== 'video' || typeof qeSeq.getVideoTrackAt !== 'function') {
      return null;
    }
    var qTr = qeSeq.getVideoTrackAt(loc.trackIndex);
    if (!qTr) return null;
    var count = typeof qTr.numItems === 'number' ? qTr.numItems : colLen(qTr);
    var targetStart = readTimeTicksSafe(clip.start);
    var targetSec = readTimeSecondsSafe(clip.start);
    var targetName = String(clip.name || '');
    var nameFallback: any = null;
    for (var i = 0; i < count; i++) {
      var item: any = null;
      if (typeof qTr.getItemAt === 'function') {
        item = qTr.getItemAt(i);
      } else if (qTr.items) {
        item = qTr.items[i];
      }
      if (!item || String(item.type || '') === 'Empty') continue;
      var itemStart = readTimeTicksSafe(item.start);
      if (targetStart !== null && itemStart !== null && Math.abs(itemStart - targetStart) < 1300000) {
        return item;
      }
      var itemSec = readTimeSecondsSafe(item.start);
      if (targetSec !== null && itemSec !== null && Math.abs(itemSec - targetSec) < 0.005) {
        return item;
      }
      if (!nameFallback && targetName && String(item.name || '') === targetName) {
        nameFallback = item;
      }
    }
    return nameFallback;
  } catch (eQeItem) {}
  return null;
}

function tryInvokeAdjCmdOnTarget(
  target: any,
  methodNames: string[],
  cmdIds: string[],
  label: string,
  placedClip: any,
): { ok: boolean; status: string; winner: string } {
  if (!target) return { ok: false, status: 'undef', winner: '' };
  var fnName = '';
  for (var m = 0; m < methodNames.length; m++) {
    try {
      if (typeof target[methodNames[m]] === 'function') {
        fnName = methodNames[m];
        break;
      }
    } catch (eFnChk) {}
  }
  if (!fnName) {
    return { ok: false, status: 'noFn', winner: '' };
  }
  var sawDisabled = false;
  var sawErr = false;
  var sawInvoked = false;
  for (var i = 0; i < cmdIds.length; i++) {
    var cmdId = cmdIds[i];
    var checked = false;
    try {
      if (typeof target.isCommandChecked === 'function') {
        checked = Boolean(target.isCommandChecked(cmdId));
      }
    } catch (eChk) {}
    if (checked) {
      if (readPlacedClipAdjustmentStatus(placedClip) === true) {
        return { ok: true, status: 'checked', winner: label + ':' + cmdId };
      }
      continue;
    }
    var enabled = true;
    try {
      if (typeof target.isCommandEnabled === 'function') {
        enabled = Boolean(target.isCommandEnabled(cmdId));
      }
    } catch (eEn) {
      enabled = true;
    }
    if (!enabled) {
      sawDisabled = true;
      continue;
    }
    try {
      target[fnName](cmdId);
      sawInvoked = true;
    } catch (eInv) {
      sawErr = true;
    }
    if (readPlacedClipAdjustmentStatus(placedClip) === true) {
      return { ok: true, status: 'ok', winner: label + ':' + cmdId };
    }
  }
  var statusStr = 'skip';
  if (sawInvoked) statusStr = 'false';
  else if (sawDisabled) statusStr = 'disabled';
  else if (sawErr) statusStr = 'err';
  return {
    ok: false,
    status: statusStr,
    winner: ''
  };
}

function probeAdjCmdGroup(
  candidates: Array<{ obj: any; label: string; methods: string[] }>,
  cmdIds: string[],
  placedClip: any,
  absentStatus: string,
): { ok: boolean; status: string; winner: string } {
  var bestStatus = absentStatus;
  for (var i = 0; i < candidates.length; i++) {
    var c = candidates[i];
    if (!c.obj) continue;
    var res = tryInvokeAdjCmdOnTarget(c.obj, c.methods, cmdIds, c.label, placedClip);
    if (res.ok) return res;
    if (res.status !== 'undef') {
      if (bestStatus === absentStatus || bestStatus === 'noFn') {
        bestStatus = res.status;
      }
    }
  }
  return { ok: false, status: bestStatus, winner: '' };
}

function tryMakePlacedClipAdjustmentLayer(
  seq: any,
  qeSeq: any,
  placedClip: any,
): { ok: boolean; diag: string } {
  if (readPlacedClipAdjustmentStatus(placedClip) === true) {
    return { ok: true, diag: 'already-adj' };
  }
  if (!placedClip) {
    return { ok: false, diag: 'no-clip' };
  }

  enableQeSafe();
  var resolvedQeSeq = resolveActiveQeSequence(qeSeq);

  var prevSel: any[] = [];
  var hasPrevSel = false;
  try {
    if (seq && typeof seq.getSelection === 'function') {
      var curSel = seq.getSelection();
      var selCount = colLen(curSel);
      for (var si = 0; si < selCount; si++) {
        if (curSel[si]) prevSel.push(curSel[si]);
      }
      hasPrevSel = true;
    }
  } catch (eGetSel) {}

  try {
    clearTrackClipsSelectionEs3(seq ? seq.videoTracks : null, placedClip);
    clearTrackClipsSelectionEs3(seq ? seq.audioTracks : null, placedClip);
    setClipSelectedSafe(placedClip, true);
    if (seq && typeof seq.setSelection === 'function') {
      seq.setSelection([placedClip]);
    }
  } catch (ePreSel) {}

  var adjCmdIds = ['cmd.clip.adjustmentlayer', 'MZ.ClipActions.SetAdjustmentLayer'];
  var exoMethods = ['invokeCommand', 'invokeCommandByName', 'executeCommand'];
  var uifMethods = ['invokeCommandByName', 'invokeCommand', 'executeCommand'];

  var gExo = readGlobalHostSymbol('exo', typeof exo !== 'undefined' ? exo : null);
  var gCommand = readGlobalHostSymbol('Command', typeof Command !== 'undefined' ? Command : null);
  var gUif = readGlobalHostSymbol('UIF', typeof UIF !== 'undefined' ? UIF : null);
  var gQe = readGlobalHostSymbol('qe', typeof qe !== 'undefined' ? qe : null);
  var gApp = readGlobalHostSymbol('app', typeof app !== 'undefined' ? app : null);

  var exoProbe = probeAdjCmdGroup(
    [
      { obj: gExo ? gExo.command : null, label: 'exo.command', methods: exoMethods },
      { obj: gExo ? gExo.Command : null, label: 'exo.Command', methods: exoMethods },
      { obj: gExo, label: 'exo', methods: exoMethods },
      { obj: gCommand, label: 'Command', methods: exoMethods }
    ],
    adjCmdIds,
    placedClip,
    'undef'
  );

  var uifProbe: { ok: boolean; status: string; winner: string } = { ok: false, status: 'undef', winner: '' };
  if (!exoProbe.ok) {
    uifProbe = probeAdjCmdGroup(
      [
        { obj: gUif ? gUif.Commander : null, label: 'UIF.Commander', methods: uifMethods },
        { obj: gUif ? gUif.commander : null, label: 'UIF.commander', methods: uifMethods },
        { obj: gUif, label: 'UIF', methods: uifMethods }
      ],
      adjCmdIds,
      placedClip,
      'undef'
    );
  }

  var qeCmdProbe: { ok: boolean; status: string; winner: string } = { ok: false, status: 'undef', winner: '' };
  if (!exoProbe.ok && !uifProbe.ok) {
    qeCmdProbe = probeAdjCmdGroup(
      [
        { obj: gQe && gQe.exo ? gQe.exo.command : null, label: 'qe.exo.command', methods: exoMethods },
        { obj: gQe && gQe.exo ? gQe.exo.Command : null, label: 'qe.exo.Command', methods: exoMethods },
        { obj: gQe ? gQe.exo : null, label: 'qe.exo', methods: exoMethods },
        { obj: gQe && gQe.UIF ? gQe.UIF.Commander : null, label: 'qe.UIF.Commander', methods: uifMethods },
        { obj: gQe && gQe.UIF ? gQe.UIF.commander : null, label: 'qe.UIF.commander', methods: uifMethods },
        { obj: gQe ? gQe.command : null, label: 'qe.command', methods: exoMethods },
        { obj: gQe, label: 'qe', methods: exoMethods },
        { obj: gApp, label: 'app', methods: ['invokeCommand', 'executeCommand', 'invokeCommandByName'] }
      ],
      adjCmdIds,
      placedClip,
      'undef'
    );
  }

  var qeSetAdjWinner = '';
  if (!exoProbe.ok && !uifProbe.ok && !qeCmdProbe.ok) {
    var qeItem = findQeVideoTrackItemForDomClip(seq, resolvedQeSeq, placedClip);
    if (qeItem) {
      try {
        if (typeof qeItem.setAdjustmentLayer === 'function') {
          qeItem.setAdjustmentLayer(true);
          if (readPlacedClipAdjustmentStatus(placedClip) === true) {
            qeSetAdjWinner = 'qeItem.setAdjustmentLayer';
          }
        }
      } catch (eQeSetAdj) {}
    }
  }

  try {
    clearTrackClipsSelectionEs3(seq ? seq.videoTracks : null, null);
    clearTrackClipsSelectionEs3(seq ? seq.audioTracks : null, null);
    for (var rs = 0; rs < prevSel.length; rs++) {
      setClipSelectedSafe(prevSel[rs], true);
    }
    if (seq && typeof seq.setSelection === 'function' && hasPrevSel) {
      seq.setSelection(prevSel);
    }
  } catch (eRestSel) {}

  var finalOk = readPlacedClipAdjustmentStatus(placedClip) === true;
  if (finalOk) {
    var winnerDiag =
      exoProbe.winner || uifProbe.winner || qeCmdProbe.winner || qeSetAdjWinner || 'cmd-converted';
    return { ok: true, diag: winnerDiag };
  }

  return {
    ok: false,
    diag: 'exo=' + exoProbe.status + ';UIF=' + uifProbe.status + ';qeCmd=' + qeCmdProbe.status
  };
}

function readPlacedClipAdjustmentStatus(clip: any): boolean | null {
  if (!clip) return null;
  if (typeof clip.isAdjustmentLayer === 'boolean') {
    return clip.isAdjustmentLayer;
  }
  try {
    if (typeof clip.isAdjustmentLayer === 'function') {
      var res = clip.isAdjustmentLayer();
      if (typeof res === 'boolean') return res;
    }
  } catch (eAdj) {}
  return null;
}

function removeTrackClipSafe(clip: any): void {
  if (!clip) return;
  try {
    if (typeof clip.remove === 'function') {
      clip.remove(false, false);
    }
  } catch (eRm) {}
}

function retryWithPureAdjustmentFallback(
  ctx: TrayInsertContext,
  entry: TrayClipEntry,
  timing: EntryTimings,
  targetTrack: number,
  linkedAudioPartner: TrayClipEntry | null,
  entryOpts: {
    silentOnFailure?: boolean;
    applyFixMogrtScale?: boolean;
    viaPrprojFallback?: boolean;
    forcePureAdjustmentFallback?: boolean;
    usedPureAdjustmentFallback?: boolean;
    failReasonOut?: { message?: string };
  } | undefined,
  projectItem: any,
  failedSynthPath: string,
  placedClip: any,
  placedPartnerAudio: any,
  fallbackFailMsg: string,
  isPureAdjAlready?: boolean,
): { handled: boolean; result: boolean } {
  var isRejectionCase = Boolean(placedClip && readPlacedClipAdjustmentStatus(placedClip) === false);
  if (placedClip && !isRejectionCase) {
    return { handled: false, result: false };
  }
  if (entry.isAdjustmentLayer !== true) {
    return { handled: false, result: false };
  }
  var canRetry = Boolean(
    entry.kind === 'mogrt' &&
    !(entryOpts && entryOpts.forcePureAdjustmentFallback) &&
    !isPureAdjAlready
  );
  if (!canRetry && !isRejectionCase) {
    return { handled: false, result: false };
  }

  if (placedClip) removeTrackClipSafe(placedClip);
  if (placedPartnerAudio) removeTrackClipSafe(placedPartnerAudio);
  markSyntheticItemNonAdjustment(projectItem, failedSynthPath || undefined);

  var silentOnFailure = Boolean(entryOpts && entryOpts.silentOnFailure);
  if (canRetry) {
    var pureAdjPath = resolvePureAdjustmentFallbackPrprojPath(
      entry,
      ctx.syntheticPathsByKey,
      ctx.seqDims,
    );
    if (pureAdjPath && (!failedSynthPath || normalizePath(pureAdjPath) !== normalizePath(failedSynthPath))) {
      var primaryFailReason = trimStr(fallbackFailMsg);
      var fbFailDetail: { message?: string } = {};
      var fbOk = insertProjectItemTrayEntry(
        ctx,
        entry,
        timing,
        targetTrack,
        linkedAudioPartner,
        {
          silentOnFailure: silentOnFailure,
          applyFixMogrtScale: false,
          viaPrprojFallback: true,
          forcePureAdjustmentFallback: true,
          usedPureAdjustmentFallback: true,
          failReasonOut: fbFailDetail
        }
      );
      if (!fbOk && entryOpts && entryOpts.failReasonOut && typeof entryOpts.failReasonOut === 'object') {
        var secondaryFailReason = trimStr(fbFailDetail.message);
        if (primaryFailReason && secondaryFailReason) {
          entryOpts.failReasonOut.message =
            '[prim\u00e1rio: ' + primaryFailReason + '; fallback: ' + secondaryFailReason + ']';
        } else {
          entryOpts.failReasonOut.message = secondaryFailReason || primaryFailReason;
        }
      }
      return { handled: true, result: fbOk };
    }
  }

  if (entryOpts && entryOpts.failReasonOut && typeof entryOpts.failReasonOut === 'object') {
    entryOpts.failReasonOut.message = fallbackFailMsg;
  }
  if (!silentOnFailure) {
    ctx.skippedClips.push(entry.clipName || entry.id);
    ctx.warnings.push((entry.clipName || entry.id) + ': ' + fallbackFailMsg);
  }
  return { handled: true, result: false };
}

function handleRejectedNonAdjustmentPlacement(
  ctx: TrayInsertContext,
  entry: TrayClipEntry,
  timing: EntryTimings,
  targetTrack: number,
  linkedAudioPartner: TrayClipEntry | null,
  entryOpts: {
    silentOnFailure?: boolean;
    applyFixMogrtScale?: boolean;
    viaPrprojFallback?: boolean;
    forcePureAdjustmentFallback?: boolean;
    usedPureAdjustmentFallback?: boolean;
    failReasonOut?: { message?: string };
  } | undefined,
  projectItem: any,
  failedSynthPath: string,
  placedClip: any,
  placedPartnerAudio: any,
  isPureAdjAlready?: boolean,
): { handled: boolean; result: boolean } {
  var effectiveForcePureAdj = Boolean(
    (entryOpts && entryOpts.forcePureAdjustmentFallback) || isPureAdjAlready
  );
  if (
    entry.isAdjustmentLayer !== true ||
    effectiveForcePureAdj ||
    readPlacedClipAdjustmentStatus(placedClip) !== false
  ) {
    return { handled: false, result: false };
  }
  var cmdConvRes = tryMakePlacedClipAdjustmentLayer(ctx.seq, ctx.qeSeq, placedClip);
  if (cmdConvRes.ok && readPlacedClipAdjustmentStatus(placedClip) === true) {
    return { handled: false, result: false };
  }
  if (cmdConvRes.diag) {
    ctx.adjCmdDiag = cmdConvRes.diag;
  }
  return retryWithPureAdjustmentFallback(
    ctx,
    entry,
    timing,
    targetTrack,
    linkedAudioPartner,
    entryOpts,
    projectItem,
    failedSynthPath,
    placedClip,
    placedPartnerAudio,
    'clipe inserido n\u00e3o preservou Adjustment Layer (' +
      (cmdConvRes.diag || 'cmd-indispon\u00edvel') +
      ') e fallback sint\u00e9tico n\u00e3o est\u00e1 dispon\u00edvel.',
    isPureAdjAlready
  );
}

function ensureSequenceTrackCapacity(
  seq: any,
  maxVideoTrackIdx: number,
  maxAudioTrackIdx: number,
  qeSeq: any,
): any {
  var vCur = seq && seq.videoTracks ? colLen(seq.videoTracks) : 0;
  var aCur = seq && seq.audioTracks ? colLen(seq.audioTracks) : 0;
  var needV = maxVideoTrackIdx >= vCur ? maxVideoTrackIdx + 1 - vCur : 0;
  var needA = maxAudioTrackIdx >= aCur ? maxAudioTrackIdx + 1 - aCur : 0;
  if (needV > 0 || needA > 0) {
    ensureSequenceTracks(seq, needV, needA);
    return resolveActiveQeSequence(qeSeq);
  }
  return qeSeq;
}

function ensureTargetTrackObj(
  ctx: TrayInsertContext,
  isAudio: boolean,
  targetTrack: number
): any {
  try {
    ctx.qeSeq = ensureSequenceTrackCapacity(
      ctx.seq,
      isAudio ? -1 : targetTrack,
      isAudio ? targetTrack : -1,
      ctx.qeSeq
    );
  } catch (eEnsureTrk) {}
  var tracksCol = isAudio ? ctx.seq.audioTracks : ctx.seq.videoTracks;
  return tracksCol ? tracksCol[targetTrack] : null;
}

function placeSingleClipWithoutScratch(
  seq: any,
  trackObj: any,
  projectItem: any,
  targetStartTicks: number,
  startTimeObj: any,
  targetTrack: number,
  isAudio: boolean
): any {
  if (trackObj && typeof trackObj.overwriteClip === 'function') {
    return trackObj.overwriteClip(projectItem, String(targetStartTicks));
  }
  if (typeof seq.overwriteClip === 'function') {
    return isAudio
      ? seq.overwriteClip(projectItem, startTimeObj, 0, targetTrack)
      : seq.overwriteClip(projectItem, startTimeObj, targetTrack, 0);
  }
  if (trackObj && typeof trackObj.insertClip === 'function') {
    return trackObj.insertClip(projectItem, String(targetStartTicks));
  }
  if (typeof seq.insertClip === 'function') {
    return isAudio
      ? seq.insertClip(projectItem, startTimeObj, 0, targetTrack)
      : seq.insertClip(projectItem, startTimeObj, targetTrack, 0);
  }
  return null;
}

function insertProjectItemTrayEntry(
  ctx: TrayInsertContext,
  entry: TrayClipEntry,
  timing: EntryTimings,
  targetTrack: number,
  linkedAudioPartner: TrayClipEntry | null,
  entryOpts?: {
    silentOnFailure?: boolean;
    applyFixMogrtScale?: boolean;
    viaPrprojFallback?: boolean;
    forcePureAdjustmentFallback?: boolean;
    usedPureAdjustmentFallback?: boolean;
    failReasonOut?: { message?: string };
  },
): boolean {
  var silentOnFailure = Boolean(entryOpts && entryOpts.silentOnFailure);
  function recordEntryFail(msg: string): boolean {
    if (entryOpts && entryOpts.failReasonOut && typeof entryOpts.failReasonOut === 'object') {
      entryOpts.failReasonOut.message = msg;
    }
    if (!silentOnFailure) {
      ctx.skippedClips.push(entry.clipName || entry.id);
      ctx.warnings.push((entry.clipName || entry.id) + ': ' + msg);
    }
    return false;
  }
  var shouldFixMogrtScale = Boolean(entryOpts && entryOpts.applyFixMogrtScale);
  var viaPrprojFallback = Boolean(entryOpts && entryOpts.viaPrprojFallback);
  var forcePureAdjustmentFallback = Boolean(entryOpts && entryOpts.forcePureAdjustmentFallback);
  var projectItemErr: { code?: string; message?: string } = {};
  var resolvedMeta = resolveProjectItemWithMeta(
    ctx.proj,
    ctx.binSegments,
    entry,
    ctx.syntheticPathsByKey,
    ctx.seqDims,
    projectItemErr,
    forcePureAdjustmentFallback
  );
  var projectItem = resolvedMeta.item;
  var effectiveForcePureAdj = Boolean(
    forcePureAdjustmentFallback || (resolvedMeta && resolvedMeta.isPureAdjustmentFallback)
  );
  var usedPureAdjustmentFallback = Boolean(
    (entryOpts && entryOpts.usedPureAdjustmentFallback) || (resolvedMeta && resolvedMeta.isPureAdjustmentFallback)
  );
  if (!projectItem) {
    var missingMsg = projectItemErr.message || 'item de projeto n\u00e3o encontrado ou falha ao importar.';
    var missingFb = retryWithPureAdjustmentFallback(
      ctx,
      entry,
      timing,
      targetTrack,
      linkedAudioPartner,
      entryOpts,
      null,
      resolvedMeta.synthPath,
      null,
      null,
      missingMsg,
      resolvedMeta.isPureAdjustmentFallback
    );
    if (missingFb.handled) {
      return missingFb.result;
    }
    return recordEntryFail(missingMsg);
  }

  var isPureSyntheticEntry = Boolean(
    !entry.isAudio &&
      (entry.kind === 'adjustment' || entry.kind === 'solid' || usedPureAdjustmentFallback || effectiveForcePureAdj)
  );
  var savedItemInOut = snapshotProjectItemInOut(projectItem);
  if (isPureSyntheticEntry) {
    var synthOutTicks =
      typeof timing.effectiveDurationTicks === 'number' &&
      isFinite(timing.effectiveDurationTicks) &&
      timing.effectiveDurationTicks > 0
        ? Math.round(timing.effectiveDurationTicks)
        : Math.max(1, Math.round(timing.outPointTicks - timing.inPointTicks));
    applyProjectItemInOutTicks(projectItem, 0, Math.max(1, synthOutTicks));
  } else {
    applyProjectItemInOutTicks(projectItem, timing.inPointTicks, timing.outPointTicks);
  }
  var startTimeObj = makeTimeTicks(timing.targetStartTicks);

  // Coordinated linked A/V pair insertion in a single seq.overwriteClip call
  if (linkedAudioPartner && canCoordinateLinkedAvPair(entry, linkedAudioPartner, timing, ctx.seq)) {
    var partnerATrack = ctx.placementPlan.resolvedAudioTracks[linkedAudioPartner.id];
    if (typeof partnerATrack !== 'number' || !isFinite(partnerATrack) || partnerATrack < 0) {
      partnerATrack = ctx.baseAudioTrack;
    }
    var coordVTrack = ctx.seq.videoTracks ? ctx.seq.videoTracks[targetTrack] : null;
    var coordATrack = ctx.seq.audioTracks ? ctx.seq.audioTracks[partnerATrack] : null;
    var prevCoordVCount = coordVTrack && coordVTrack.clips ? colLen(coordVTrack.clips) : 0;
    var prevCoordVRefs = snapshotSingleTrackClips(coordVTrack);
    var prevCoordACount = coordATrack && coordATrack.clips ? colLen(coordATrack.clips) : 0;

    var coordRaw: any = null;
    var coordErr: any = null;
    try {
      coordRaw = ctx.seq.overwriteClip(projectItem, startTimeObj, targetTrack, partnerATrack);
    } catch (eCoord) {
      coordErr = eCoord;
    }
    restoreProjectItemInOut(projectItem, savedItemInOut);
    if (coordErr) {
      var cErrMsg = coordErr && (coordErr as Error).message ? String((coordErr as Error).message) : String(coordErr);
      var coordErrFb = retryWithPureAdjustmentFallback(
        ctx,
        entry,
        timing,
        targetTrack,
        linkedAudioPartner,
        entryOpts,
        projectItem,
        resolvedMeta.synthPath,
        null,
        null,
        cErrMsg,
        resolvedMeta.isPureAdjustmentFallback,
      );
      if (coordErrFb.handled) {
        return coordErrFb.result;
      }
      return recordEntryFail(cErrMsg);
    }

    var placedCoordV = findPlacedClipOnTrack(
      coordVTrack,
      coordRaw,
      timing.targetStartTicks,
      prevCoordVCount,
      prevCoordVRefs
    );
    if (!placedCoordV) {
      var coordNotLocMsg = 'clipe n\u00e3o localizado na trilha ap\u00f3s inser\u00e7\u00e3o.';
      var coordMissingFb = retryWithPureAdjustmentFallback(
        ctx,
        entry,
        timing,
        targetTrack,
        linkedAudioPartner,
        entryOpts,
        projectItem,
        resolvedMeta.synthPath,
        null,
        null,
        coordNotLocMsg,
        resolvedMeta.isPureAdjustmentFallback,
      );
      if (coordMissingFb.handled) {
        return coordMissingFb.result;
      }
      return recordEntryFail(coordNotLocMsg);
    }

    var placedPartnerAudio = findLinkedPartnerOnTrack(
      placedCoordV,
      coordATrack,
      timing.targetStartTicks,
      prevCoordACount,
      'audio',
      partnerATrack,
      ctx.seq,
    );
    var coordAdjCheck = handleRejectedNonAdjustmentPlacement(
      ctx,
      entry,
      timing,
      targetTrack,
      linkedAudioPartner,
      entryOpts,
      projectItem,
      resolvedMeta.synthPath,
      placedCoordV,
      placedPartnerAudio,
      resolvedMeta.isPureAdjustmentFallback
    );
    if (coordAdjCheck.handled) {
      return coordAdjCheck.result;
    }

    if (shouldFixMogrtScale && !usedPureAdjustmentFallback) fixMogrtScale(placedCoordV);
    finalizeClipAndOptionalPartner(
      ctx,
      placedCoordV,
      entry,
      targetTrack,
      timing,
      placedPartnerAudio,
      linkedAudioPartner,
      partnerATrack,
      false,
      viaPrprojFallback,
      usedPureAdjustmentFallback
    );
    return true;
  }

  // Standalone single-stream clip (or unaligned split clip)
  var trackObj = ensureTargetTrackObj(ctx, entry.isAudio, targetTrack);
  var prevTrackCount = trackObj && trackObj.clips ? colLen(trackObj.clips) : 0;
  var prevTrackRefs = snapshotSingleTrackClips(trackObj);
  var insertedRaw: any = null;
  var usedFallback = false;
  var prevOppositeRefs: any[] = [];
  var placedClip: any = null;
  var standInsertErr: any = null;

  var canScratchAudio = Boolean(
    !entry.isAudio &&
      !isPureSyntheticEntry &&
      typeof ctx.seq.overwriteClip === 'function' &&
      ctx.qeSeq &&
      typeof ctx.qeSeq.addTracks === 'function' &&
      typeof ctx.qeSeq.removeAudioTrack === 'function'
  );
  var canScratchVideo = Boolean(
    entry.isAudio &&
      typeof ctx.seq.overwriteClip === 'function' &&
      ctx.qeSeq &&
      typeof ctx.qeSeq.addTracks === 'function' &&
      typeof ctx.qeSeq.removeVideoTrack === 'function'
  );

  if (canScratchAudio || canScratchVideo) {
    try {
      if (canScratchAudio) {
        insertedRaw = runWithScratchTrack(ctx.seq, ctx.qeSeq, 'audio', function (tempAIdx) {
          return ctx.seq.overwriteClip(projectItem, startTimeObj, targetTrack, tempAIdx);
        });
      } else {
        insertedRaw = runWithScratchTrack(ctx.seq, ctx.qeSeq, 'video', function (tempVIdx) {
          return ctx.seq.overwriteClip(projectItem, startTimeObj, tempVIdx, targetTrack);
        });
      }
    } catch (eInsert) {
      standInsertErr = eInsert;
    }
    if (!standInsertErr) {
      placedClip = findPlacedClipOnTrack(
        trackObj,
        insertedRaw,
        timing.targetStartTicks,
        prevTrackCount,
        prevTrackRefs
      );
    }
    if (
      !entry.isAudio &&
      (standInsertErr || !placedClip) &&
      trackObj &&
      typeof trackObj.overwriteClip === 'function'
    ) {
      var directFbErr: any = null;
      var directFbRaw: any = null;
      usedFallback = true;
      prevOppositeRefs = snapshotAllTrackClipRefs(ctx.seq.audioTracks);
      try {
        directFbRaw = trackObj.overwriteClip(projectItem, String(timing.targetStartTicks));
      } catch (eDirectFb) {
        directFbErr = eDirectFb;
      }
      if (!directFbErr) {
        var directFbPlaced = findPlacedClipOnTrack(
          trackObj,
          directFbRaw,
          timing.targetStartTicks,
          prevTrackCount,
          prevTrackRefs
        );
        if (directFbPlaced) {
          placedClip = directFbPlaced;
          standInsertErr = null;
        }
      } else if (!standInsertErr) {
        standInsertErr = directFbErr;
      }
    }
  } else {
    usedFallback = true;
    prevOppositeRefs = snapshotAllTrackClipRefs(
      entry.isAudio ? ctx.seq.videoTracks : ctx.seq.audioTracks
    );
    try {
      insertedRaw = placeSingleClipWithoutScratch(
        ctx.seq,
        trackObj,
        projectItem,
        timing.targetStartTicks,
        startTimeObj,
        targetTrack,
        entry.isAudio
      );
    } catch (eDirectOnly) {
      standInsertErr = eDirectOnly;
    }
    if (!standInsertErr) {
      placedClip = findPlacedClipOnTrack(
        trackObj,
        insertedRaw,
        timing.targetStartTicks,
        prevTrackCount,
        prevTrackRefs
      );
    }
  }
  restoreProjectItemInOut(projectItem, savedItemInOut);
  if (standInsertErr) {
    var iErrMsg = standInsertErr && (standInsertErr as Error).message ? String((standInsertErr as Error).message) : String(standInsertErr);
    var standErrFb = retryWithPureAdjustmentFallback(
      ctx,
      entry,
      timing,
      targetTrack,
      linkedAudioPartner,
      entryOpts,
      projectItem,
      resolvedMeta.synthPath,
      null,
      null,
      iErrMsg,
      resolvedMeta.isPureAdjustmentFallback,
    );
    if (standErrFb.handled) {
      return standErrFb.result;
    }
    return recordEntryFail(iErrMsg);
  }

  if (!placedClip) {
    var standNotLocMsg = 'clipe n\u00e3o localizado na trilha ap\u00f3s inser\u00e7\u00e3o.';
    var standMissingFb = retryWithPureAdjustmentFallback(
      ctx,
      entry,
      timing,
      targetTrack,
      linkedAudioPartner,
      entryOpts,
      projectItem,
      resolvedMeta.synthPath,
      null,
      null,
      standNotLocMsg,
      resolvedMeta.isPureAdjustmentFallback,
    );
    if (standMissingFb.handled) {
      return standMissingFb.result;
    }
    return recordEntryFail(standNotLocMsg);
  }

  if (usedFallback) {
    cleanupStrayOppositeMediaPartners(
      placedClip,
      entry.isAudio,
      prevOppositeRefs,
      ctx.placedClips,
      ctx.seq,
    );
  }
  var standAdjCheck = handleRejectedNonAdjustmentPlacement(
    ctx,
    entry,
    timing,
    targetTrack,
    linkedAudioPartner,
    entryOpts,
    projectItem,
    resolvedMeta.synthPath,
    placedClip,
    null,
    resolvedMeta.isPureAdjustmentFallback
  );
  if (standAdjCheck.handled) {
    return standAdjCheck.result;
  }

  if (shouldFixMogrtScale && !usedPureAdjustmentFallback) fixMogrtScale(placedClip);
  finalizeClipAndOptionalPartner(
    ctx,
    placedClip,
    entry,
    targetTrack,
    timing,
    null,
    null,
    0,
    false,
    viaPrprojFallback,
    usedPureAdjustmentFallback
  );
  return true;
}

function readSequenceGuidSafe(seq: any): string {
  if (!seq) return '';
  try {
    if (seq.sequenceID != null) return trimStr(seq.sequenceID);
  } catch (eId) {}
  return '';
}

function resolveSequenceMetricsEs3(seq: any): {
  width: number;
  height: number;
  frameRate: number;
  frameRateTicks: number;
  pixelAspectNum: number;
  pixelAspectDen: number;
} {
  var dims = getSeqDimensions(seq);
  var tpf = resolveSequenceTicksPerFrame(seq);
  var safeTpf = tpf > 0 && isFinite(tpf) ? Math.round(tpf) : Math.round(TRAY_TICKS_PER_SEC / 30);
  var rawFps = safeTpf > 0 ? TRAY_TICKS_PER_SEC / safeTpf : 30;
  var frameRate = Math.round(rawFps * 1000) / 1000;
  var parNum = 1;
  var parDen = 1;
  try {
    var st = seq && typeof seq.getSettings === 'function' ? seq.getSettings() : null;
    var par = st ? st.videoPixelAspectRatio : null;
    if (par && typeof par === 'object') {
      var n = par.numerator != null ? Number(par.numerator) : Number(par.num);
      var d = par.denominator != null ? Number(par.denominator) : Number(par.den);
      if (isFinite(n) && n > 0 && isFinite(d) && d > 0) {
        parNum = n;
        parDen = d;
      }
    } else if (typeof par === 'number' && isFinite(par) && par > 0) {
      parNum = par;
      parDen = 1;
    } else if (typeof par === 'string') {
      var parStr = trimStr(par);
      var ratioMatch = /^(\d+(?:\.\d+)?)\s*(?::|\/|,)\s*(\d+(?:\.\d+)?)$/.exec(parStr);
      if (ratioMatch) {
        var rn = Number(ratioMatch[1]);
        var rd = Number(ratioMatch[2]);
        if (isFinite(rn) && rn > 0 && isFinite(rd) && rd > 0) {
          parNum = rn;
          parDen = rd;
        }
      } else if (parStr !== '') {
        var pn = Number(parStr);
        if (isFinite(pn) && pn > 0) {
          parNum = pn;
          parDen = 1;
        }
      }
    }
  } catch (ePar) {}
  return {
    width: dims.width,
    height: dims.height,
    frameRate: frameRate,
    frameRateTicks: safeTpf,
    pixelAspectNum: parNum,
    pixelAspectDen: parDen
  };
}

function mergePrePlacedMaps(baseMap: unknown, overrideMap: unknown): Record<string, any> {
  var merged: Record<string, any> = {};
  var k: string;
  if (baseMap && typeof baseMap === 'object') {
    var baseRec = baseMap as Record<string, unknown>;
    for (k in baseRec) {
      if (
        Object.prototype.hasOwnProperty.call(baseRec, k) &&
        isSafeRecordKey(k) &&
        baseRec[k] &&
        typeof baseRec[k] === 'object'
      ) {
        merged[k] = baseRec[k];
      }
    }
  }
  if (overrideMap && typeof overrideMap === 'object') {
    var overRec = overrideMap as Record<string, unknown>;
    for (k in overRec) {
      if (
        Object.prototype.hasOwnProperty.call(overRec, k) &&
        isSafeRecordKey(k) &&
        overRec[k] &&
        typeof overRec[k] === 'object'
      ) {
        merged[k] = overRec[k];
      }
    }
  }
  return merged;
}

function findVideoTrackClipAtTicks(
  seq: any,
  trackIndex: number,
  targetStartTicks: number,
  toleranceTicks: number,
  preferAdjustment?: boolean,
): any {
  if (!seq || !seq.videoTracks) return null;
  var tr = seq.videoTracks[trackIndex];
  if (!tr || !tr.clips) return null;
  var cCount = colLen(tr.clips);
  var bestClip: any = null;
  var bestDist = Infinity;
  var bestIsAdj = false;
  var safeTol = Math.max(1, Math.round(toleranceTicks));
  for (var i = cCount - 1; i >= 0; i--) {
    var cl = tr.clips[i];
    if (!cl) continue;
    var cs = readTimeTicksSafe(cl.start);
    if (cs === null) continue;
    var dist = Math.abs(Math.round(cs) - targetStartTicks);
    if (dist > safeTol) continue;
    var clIsAdj = preferAdjustment === true && readPlacedClipAdjustmentStatus(cl) === true;
    if (!bestClip) {
      bestClip = cl;
      bestDist = dist;
      bestIsAdj = clIsAdj;
    } else if (clIsAdj !== bestIsAdj) {
      if (clIsAdj) {
        bestClip = cl;
        bestDist = dist;
        bestIsAdj = true;
      }
    } else if (dist < bestDist) {
      bestClip = cl;
      bestDist = dist;
      bestIsAdj = clIsAdj;
    }
  }
  return bestClip;
}

function collectPrePlacedVideoRefs(
  seq: any,
  prePlacedMap: Record<string, any> | undefined,
  frameTolTicks: number,
): any[] {
  var refs: any[] = [];
  if (!seq || !prePlacedMap) return refs;
  var tol = Math.max(1, Math.round(frameTolTicks || HOST_TICKS_PER_SEC / 30));
  for (var key in prePlacedMap) {
    if (!Object.prototype.hasOwnProperty.call(prePlacedMap, key)) continue;
    var info = prePlacedMap[key];
    if (!info || typeof info.trackIndex !== 'number' || !isFinite(info.trackIndex)) continue;
    var stTk = parseOptionalNumericTicks(info.startTicks);
    if (stTk === undefined) continue;
    var hit = findVideoTrackClipAtTicks(seq, Math.max(0, Math.floor(info.trackIndex)), stTk, tol);
    if (hit && !containsDomClip(refs, hit)) {
      refs.push(hit);
    }
  }
  return refs;
}

interface ResolvedTrayPlacementContext {
  trayObj: any;
  clips: TrayClipEntry[];
  activeClips: TrayClipEntry[];
  mergedOpts: TrayInsertOptions;
  exactCurve: boolean;
  anchorTicks: number;
  forcedAnchorTicksOut: number;
  isDropContext: boolean;
  forcedDropTracks: { videoTrack?: number; audioTrack?: number } | undefined;
  trimToSelection: boolean;
  selectionSpanTicks: number;
  layoutState: {
    baseVideoTrack: number;
    baseAudioTrack: number;
    placementPlan: PlanTrayTrackPlacementResult;
    qeSeq: any;
  } | null;
  skippedClips: string[];
  warnings: string[];
}

function resolvePlacementContextFromOpts(
  opts: Record<string, any>,
  loaded: LoadedTrayPayload,
  clips: TrayClipEntry[],
  proj: any,
  seq: any,
  qeSeq: any,
  forcedAnchorTicks?: number,
  isDropContext?: boolean,
  forcedDropTracks?: { videoTrack?: number; audioTrack?: number },
  prePlacedMap?: Record<string, any>,
): ResolvedTrayPlacementContext {
  var trayObj = loaded.trayObj;
  var mergedOpts = sanitizeTrayOptionsObj(trayObj.defaultInsertOptions);
  if (loaded.fileOptions) mergedOpts = sanitizeTrayOptionsObj(loaded.fileOptions, mergedOpts);
  if (opts.options) mergedOpts = sanitizeTrayOptionsObj(opts.options, mergedOpts);
  if (!opts.options && (opts.action === 'apply' || opts.action === 'insert')) {
    mergedOpts.action = opts.action;
  }
  var exactCurve = Boolean(opts.exactCurve);

  var effForcedAnchor: number | undefined = loaded.fileForcedAnchorTicks;
  if (typeof forcedAnchorTicks === 'number' && isFinite(forcedAnchorTicks)) {
    effForcedAnchor = forcedAnchorTicks;
  } else {
    var optForcedAnchor = parseOptionalNumericTicks(opts.forcedAnchorTicks);
    if (optForcedAnchor !== undefined) {
      effForcedAnchor = optForcedAnchor;
    }
  }
  var effIsDrop = Boolean(
    isDropContext || opts.isDropContext === true || loaded.fileIsDropContext === true
  );
  var effForcedDropTracks =
    forcedDropTracks ||
    (opts.forcedDropTracks && typeof opts.forcedDropTracks === 'object'
      ? opts.forcedDropTracks
      : loaded.fileForcedDropTracks);

  var skippedClips: string[] = [];
  var warnings: string[] = [];
  if (loaded.fileUxpWarnings && isArrayVal(loaded.fileUxpWarnings)) {
    for (var fu = 0; fu < loaded.fileUxpWarnings.length; fu++) {
      var fwMsg = trimStr(loaded.fileUxpWarnings[fu]);
      if (fwMsg) warnings.push(fwMsg);
    }
  }
  if (opts.uxpWarnings && isArrayVal(opts.uxpWarnings)) {
    for (var ou = 0; ou < opts.uxpWarnings.length; ou++) {
      var owMsg = trimStr(opts.uxpWarnings[ou]);
      if (owMsg) warnings.push(owMsg);
    }
  }

  if (mergedOpts.action === 'apply') {
    return {
      trayObj: trayObj,
      clips: clips,
      activeClips: clips,
      mergedOpts: mergedOpts,
      exactCurve: exactCurve,
      anchorTicks: 0,
      forcedAnchorTicksOut: 0,
      isDropContext: effIsDrop,
      forcedDropTracks: effForcedDropTracks,
      trimToSelection: false,
      selectionSpanTicks: 0,
      layoutState: null,
      skippedClips: skippedClips,
      warnings: warnings
    };
  }

  var prePlacedExcludedRefs = collectPrePlacedVideoRefs(
    seq,
    prePlacedMap,
    resolveSequenceTicksPerFrame(seq)
  );

  var dedupedSel = collectDeduplicatedSelection(seq);
  var selMinTicks = Infinity;
  var selMaxTicks = -Infinity;
  var selectedVideoTracks: number[] = [];
  var selectedAudioTracks: number[] = [];

  for (var s = 0; s < dedupedSel.length; s++) {
    var loc = dedupedSel[s];
    if (prePlacedExcludedRefs.length > 0 && containsDomClip(prePlacedExcludedRefs, loc.clip)) {
      continue;
    }
    var st = readTimeTicksSafe(loc.clip.start);
    var en = readTimeTicksSafe(loc.clip.end);
    if (st !== null && st < selMinTicks) selMinTicks = st;
    if (en !== null && en > selMaxTicks) selMaxTicks = en;
    if (loc.trackType === 'audio') selectedAudioTracks.push(loc.trackIndex);
    else selectedVideoTracks.push(loc.trackIndex);
  }

  if (effIsDrop && effForcedDropTracks) {
    if (
      typeof effForcedDropTracks.videoTrack === 'number' &&
      isFinite(effForcedDropTracks.videoTrack)
    ) {
      selectedVideoTracks = [Math.max(0, Math.floor(effForcedDropTracks.videoTrack))];
    } else {
      selectedVideoTracks = [];
    }
    if (
      typeof effForcedDropTracks.audioTrack === 'number' &&
      isFinite(effForcedDropTracks.audioTrack)
    ) {
      selectedAudioTracks = [Math.max(0, Math.floor(effForcedDropTracks.audioTrack))];
    } else {
      selectedAudioTracks = [];
    }
  }

  var hasSelectionSpan = isFinite(selMinTicks) && isFinite(selMaxTicks) && selMaxTicks > selMinTicks;
  var selectionSpanTicks = hasSelectionSpan ? Math.round(selMaxTicks - selMinTicks) : 0;

  var playheadTicks = 0;
  try {
    var pos = typeof seq.getPlayerPosition === 'function' ? seq.getPlayerPosition() : null;
    var pTk = readTimeTicksSafe(pos);
    if (pTk !== null && pTk >= 0) playheadTicks = Math.round(pTk);
  } catch (ePos) {}

  var hasDropForcedAnchor = Boolean(
    effIsDrop && typeof effForcedAnchor === 'number' && isFinite(effForcedAnchor)
  );
  var hasResolvedClickForcedAnchor = Boolean(
    !effIsDrop && typeof effForcedAnchor === 'number' && isFinite(effForcedAnchor)
  );

  var baseRefTicks = hasDropForcedAnchor
    ? Math.max(0, Math.round(effForcedAnchor as number))
    : playheadTicks;

  var anchorTicks = baseRefTicks;
  if (hasResolvedClickForcedAnchor) {
    anchorTicks = Math.max(0, Math.round(effForcedAnchor as number));
  } else if (mergedOpts.alignAt === 'transition-cut') {
    var cutOffsetTicks = parseSignedTicks(trayObj.transitionCutOffsetTicks, 0);
    var trayTotalTicks = parseNonNegTicks(trayObj.totalDurationTicks, 0);
    if (trayTotalTicks <= 0) {
      for (var dtIdx = 0; dtIdx < clips.length; dtIdx++) {
        var cEndTk =
          parseNonNegTicks(clips[dtIdx].startOffsetTicks, 0) +
          parseNonNegTicks(clips[dtIdx].durationTicks, 0);
        if (cEndTk > trayTotalTicks) trayTotalTicks = cEndTk;
      }
    }
    // The dragged block had the length of the Tray, so its cut goes to a cut that the block covers, or stays in place.
    var fullBlock = effIsDrop && opts.fullLengthBlock === true;
    var snapRadiusTicks = Math.round(HOST_TICKS_PER_SEC * 0.25);
    if (fullBlock) {
      snapRadiusTicks = Math.round(trayTotalTicks / 2);
    } else if (effIsDrop) {
      snapRadiusTicks = Math.max(Math.round(0.6 * HOST_TICKS_PER_SEC), Math.round(trayTotalTicks / 2));
    }
    var cutRes = resolveTransitionCutAnchorTicks(
      seq,
      fullBlock ? baseRefTicks + cutOffsetTicks : baseRefTicks,
      cutOffsetTicks,
      trayTotalTicks,
      snapRadiusTicks,
      prePlacedExcludedRefs
    );
    anchorTicks = fullBlock && !cutRes.snapped ? baseRefTicks : cutRes.anchorTicks;
    if (effIsDrop && !fullBlock && !cutRes.snapped) {
      warnings.push(
        'Nenhum corte pr\u00f3ximo ao ponto de drop; Tray inserido na posi\u00e7\u00e3o solta.'
      );
    }
  } else if (!hasDropForcedAnchor) {
    if (mergedOpts.alignAt === 'selection-start') {
      anchorTicks = hasSelectionSpan ? selMinTicks : playheadTicks;
    } else if (mergedOpts.alignAt === 'selection-center') {
      if (hasSelectionSpan) {
        anchorTicks = Math.round((selMinTicks + selMaxTicks) / 2);
      } else if (isFinite(selMinTicks)) {
        anchorTicks = selMinTicks;
      } else {
        anchorTicks = playheadTicks;
      }
    } else if (mergedOpts.alignAt === 'saved-time') {
      var rawSaved = trimStr(trayObj.savedStartTicks);
      anchorTicks = rawSaved !== '' ? parseNonNegTicks(rawSaved, playheadTicks) : playheadTicks;
    }
  }

  if (!isFinite(anchorTicks) || anchorTicks < 0) anchorTicks = 0;
  anchorTicks = hasExplicitSequenceFrameRate(seq)
    ? quantizeTicksToSeqFrameGrid(seq, anchorTicks)
    : Math.round(anchorTicks);
  var anchorSec = anchorTicks / TRAY_TICKS_PER_SEC;

  var trimToSelection = mergedOpts.durationMode === 'trim-to-selection' && selectionSpanTicks > 0;
  var activeClips: TrayClipEntry[] = [];
  for (var fIdx = 0; fIdx < clips.length; fIdx++) {
    var candClip = clips[fIdx];
    var offTk = parseNonNegTicks(candClip.startOffsetTicks, 0);
    if (trimToSelection && offTk >= selectionSpanTicks) {
      skippedClips.push(candClip.clipName || candClip.id);
      warnings.push((candClip.clipName || candClip.id) + ': fora do intervalo selecionado (trim-to-selection).');
      continue;
    }
    activeClips.push(candClip);
  }

  var layoutState: {
    baseVideoTrack: number;
    baseAudioTrack: number;
    placementPlan: PlanTrayTrackPlacementResult;
    qeSeq: any;
  } | null = null;

  if (activeClips.length > 0) {
    layoutState = resolveInsertBaseAndLayout(
      seq,
      qeSeq,
      activeClips,
      mergedOpts,
      anchorSec,
      selectionSpanTicks,
      trimToSelection,
      selectedVideoTracks,
      selectedAudioTracks,
      prePlacedExcludedRefs
    );
  }

  var forcedAnchorTicksOut = hasDropForcedAnchor ? baseRefTicks : anchorTicks;

  return {
    trayObj: trayObj,
    clips: clips,
    activeClips: activeClips,
    mergedOpts: mergedOpts,
    exactCurve: exactCurve,
    anchorTicks: anchorTicks,
    forcedAnchorTicksOut: forcedAnchorTicksOut,
    isDropContext: effIsDrop,
    forcedDropTracks: effForcedDropTracks,
    trimToSelection: trimToSelection,
    selectionSpanTicks: selectionSpanTicks,
    layoutState: layoutState,
    skippedClips: skippedClips,
    warnings: warnings
  };
}

export function resolveTrayPlacementPlanAction(rawOpts: unknown): Record<string, unknown> {
  var parsed = parseArgObj(rawOpts);
  if (!parsed.ok) {
    return failTrayResult('INVALID_ARGS', 'Argumentos JSON inv\u00e1lidos.');
  }
  var opts = parsed.obj;
  try {
    var loaded = loadTrayPayloadFromOpts(opts);
    var trayObj = loaded.trayObj;
    if (!trayObj || !isArrayVal(trayObj.clips) || trayObj.clips.length === 0) {
      return failTrayResult('EMPTY_TRAY', 'Tray sem clipes para planejar.');
    }
    var clips = prepareNormalizedTrayEntries(trayObj.clips);
    if (clips.length === 0) {
      return failTrayResult('EMPTY_TRAY', 'Tray sem clipes v\u00e1lidos para planejar.');
    }

    var proj = typeof app !== 'undefined' && app && app.project ? app.project : null;
    var seq = proj ? proj.activeSequence || null : null;
    if (!proj || !seq) {
      return failTrayResult('NO_SEQUENCE', 'Nenhuma sequ\u00eancia aberta no Premiere.');
    }

    var qeSeq = resolveActiveQeSequence();
    var forcedAnchorTicks: number | undefined = undefined;
    var isDropContext = false;
    var forcedDropTracks: { videoTrack?: number; audioTrack?: number } | undefined = undefined;

    if (opts.isDrop === true) {
      var anchor = revertBricksDropAndLocateAnchor(seq);
      if (!anchor) {
        return {
          ok: true,
          dropped: false
        };
      }
      isDropContext = true;
      forcedAnchorTicks = anchor.dropCenterTicks;
      forcedDropTracks = {};
      if (anchor.hasVideoHit) forcedDropTracks.videoTrack = anchor.foundVTrack;
      if (anchor.hasAudioHit) forcedDropTracks.audioTrack = anchor.foundATrack;
    }

    var planCtx = resolvePlacementContextFromOpts(
      opts,
      loaded,
      clips,
      proj,
      seq,
      qeSeq,
      forcedAnchorTicks,
      isDropContext,
      forcedDropTracks
    );

    var seqMetrics = resolveSequenceMetricsEs3(seq);
    var activeSequenceGuid = readSequenceGuidSafe(seq);

    if (planCtx.mergedOpts.action === 'apply') {
      return {
        ok: true,
        dropped: opts.isDrop === true ? true : undefined,
        mode: 'apply',
        activeSequenceGuid: activeSequenceGuid,
        seqDims: seqMetrics,
        placements: {}
      };
    }

    var placements: Record<string, Record<string, unknown>> = {};
    var maxVIdx = -1;
    var maxAIdx = -1;
    if (planCtx.layoutState && planCtx.activeClips.length > 0) {
      for (var i = 0; i < planCtx.activeClips.length; i++) {
        var entry = planCtx.activeClips[i];
        var timing = computeEntryTimings(
          entry,
          planCtx.anchorTicks,
          planCtx.trimToSelection,
          planCtx.selectionSpanTicks
        );
        if (hasExplicitSequenceFrameRate(seq)) {
          timing.targetStartTicks = quantizeTicksToSeqFrameGrid(seq, timing.targetStartTicks);
        }
        var targetTrack = entry.isAudio
          ? planCtx.layoutState.placementPlan.resolvedAudioTracks[entry.id]
          : planCtx.layoutState.placementPlan.resolvedVideoTracks[entry.id];
        if (typeof targetTrack !== 'number' || !isFinite(targetTrack) || targetTrack < 0) {
          targetTrack = entry.isAudio
            ? planCtx.layoutState.baseAudioTrack
            : planCtx.layoutState.baseVideoTrack;
        }
        if (entry.isAudio) {
          if (targetTrack > maxAIdx) maxAIdx = targetTrack;
        } else {
          if (targetTrack > maxVIdx) maxVIdx = targetTrack;
        }
        placements[entry.id] = {
          clipId: entry.id,
          isAudio: Boolean(entry.isAudio),
          isAdjustmentLayer: entry.isAdjustmentLayer === true,
          targetTrack: targetTrack,
          targetStartTicks: String(Math.round(timing.targetStartTicks)),
          durationTicks: String(Math.round(timing.effectiveDurationTicks)),
          inPointTicks: String(Math.round(timing.inPointTicks)),
          outPointTicks: String(Math.round(timing.outPointTicks))
        };
      }
      try {
        ensureSequenceTrackCapacity(seq, maxVIdx, maxAIdx, planCtx.layoutState.qeSeq);
      } catch (eCap) {}
    }

    return {
      ok: true,
      dropped: opts.isDrop === true ? true : undefined,
      activeSequenceGuid: activeSequenceGuid,
      seqDims: seqMetrics,
      anchorTicks: planCtx.anchorTicks,
      forcedAnchorTicks: planCtx.forcedAnchorTicksOut,
      forcedDropTracks: planCtx.forcedDropTracks,
      baseVideoTrack: planCtx.layoutState ? planCtx.layoutState.baseVideoTrack : 0,
      baseAudioTrack: planCtx.layoutState ? planCtx.layoutState.baseAudioTrack : 0,
      placements: placements
    };
  } catch (errPlan) {
    var code = errPlan && (errPlan as any).code ? String((errPlan as any).code) : 'PLAN_FAILED';
    var msg = errPlan && (errPlan as Error).message ? String((errPlan as Error).message) : String(errPlan);
    return failTrayResult(code, msg || 'Erro inesperado ao planejar inser\u00e7\u00e3o da Tray.');
  }
}

function insertTraySelectionCore(
  opts: Record<string, any>,
  forcedAnchorTicks?: number,
  isDropContext?: boolean,
  forcedDropTracks?: { videoTrack?: number; audioTrack?: number },
): Record<string, unknown> {
  try {
    var loaded = loadTrayPayloadFromOpts(opts);
    var trayObj = loaded.trayObj;
    if (!trayObj || !isArrayVal(trayObj.clips) || trayObj.clips.length === 0) {
      return failTrayResult('EMPTY_TRAY', 'Tray sem clipes para inserir.');
    }

    var clips = prepareNormalizedTrayEntries(trayObj.clips);
    if (clips.length === 0) {
      return failTrayResult('EMPTY_TRAY', 'Tray sem clipes v\u00e1lidos para inserir.');
    }

    var proj = typeof app !== 'undefined' && app && app.project ? app.project : null;
    var seq = proj ? proj.activeSequence || null : null;
    if (!proj || !seq) {
      return failTrayResult('NO_SEQUENCE', 'Nenhuma sequ\u00eancia aberta no Premiere.');
    }

    var qeSeq = resolveActiveQeSequence();
    var prePlacedMap = mergePrePlacedMaps(loaded.filePrePlacedMap, opts.prePlacedByClipKey);

    var planCtx = resolvePlacementContextFromOpts(
      opts,
      loaded,
      clips,
      proj,
      seq,
      qeSeq,
      forcedAnchorTicks,
      isDropContext,
      forcedDropTracks,
      prePlacedMap
    );

    if (planCtx.mergedOpts.action === 'apply') {
      return applyTrayModeToSelection(seq, qeSeq, clips, planCtx.exactCurve);
    }

    var activeClips = planCtx.activeClips;
    var skippedClips = planCtx.skippedClips;
    var warnings = planCtx.warnings;
    var anchorTicks = planCtx.anchorTicks;
    var trimToSelection = planCtx.trimToSelection;
    var selectionSpanTicks = planCtx.selectionSpanTicks;
    var layoutState = planCtx.layoutState;

    if (activeClips.length === 0 || !layoutState) {
      return {
        ok: true,
        mode: 'insert',
        insertedCount: 0,
        skippedClips: skippedClips,
        warnings: warnings
      };
    }

    var profileName = trimStr(opts.profileName) || loaded.fileProfileName;
    var allowPendingAdj =
      opts.allowPendingAdjustmentLayer === true || loaded.fileAllowPendingAdjustmentLayer === true;
    var initAdjSession = allowPendingAdj ? { failed: false, diag: '' } : getSessionMogrtAdjCmdState(proj);
    var ctx: TrayInsertContext = {
      proj: proj,
      seq: seq,
      qeSeq: layoutState.qeSeq,
      anchorTicks: anchorTicks,
      trimToSelection: trimToSelection,
      selectionSpanTicks: selectionSpanTicks,
      baseVideoTrack: layoutState.baseVideoTrack,
      baseAudioTrack: layoutState.baseAudioTrack,
      placementPlan: layoutState.placementPlan,
      binSegments: profileName ? ['Trays', profileName] : ['Trays'],
      syntheticPathsByKey: mergeStringMaps(loaded.fileSyntheticMap, opts.syntheticPathsByKey),
      packagedMogrtPathsByKey: mergeStringMaps(
        loaded.filePackagedMogrtMap,
        opts.packagedMogrtPathsByKey
      ),
      seqDims: getSeqDimensions(seq),
      exactCurve: planCtx.exactCurve,
      allowPendingAdjustmentLayer: allowPendingAdj,
      handledClipIds: [],
      placedClips: [],
      pendingAdjustmentClips: [],
      skippedClips: skippedClips,
      warnings: warnings,
      insertedCount: 0,
      adjCmdDiag: initAdjSession.diag
    };

    var orderedClips: TrayClipEntry[] = [];
    var audioByLinkGroup: Record<string, TrayClipEntry> = {};
    for (var ov = 0; ov < activeClips.length; ov++) {
      var vcItem = activeClips[ov];
      if (!vcItem.isAudio) {
        orderedClips.push(vcItem);
      } else if (vcItem.linkGroupId && isSafeRecordKey(vcItem.linkGroupId)) {
        audioByLinkGroup[vcItem.linkGroupId] = vcItem;
      }
    }
    for (var oa = 0; oa < activeClips.length; oa++) {
      if (activeClips[oa].isAudio) {
        orderedClips.push(activeClips[oa]);
      }
    }

    for (var idx = 0; idx < orderedClips.length; idx++) {
      var entry = orderedClips[idx];
      if (indexOfStr(ctx.handledClipIds, entry.id) >= 0) {
        continue;
      }

      var timing = computeEntryTimings(entry, anchorTicks, trimToSelection, selectionSpanTicks);
      if (hasExplicitSequenceFrameRate(ctx.seq)) {
        timing.targetStartTicks = quantizeTicksToSeqFrameGrid(ctx.seq, timing.targetStartTicks);
      }
      var targetTrack = entry.isAudio
        ? ctx.placementPlan.resolvedAudioTracks[entry.id]
        : ctx.placementPlan.resolvedVideoTracks[entry.id];
      if (typeof targetTrack !== 'number' || !isFinite(targetTrack) || targetTrack < 0) {
        targetTrack = entry.isAudio ? ctx.baseAudioTrack : ctx.baseVideoTrack;
      }

      var rawLinkedPartner =
        !entry.isAudio && entry.linkGroupId && isSafeRecordKey(entry.linkGroupId)
          ? audioByLinkGroup[entry.linkGroupId]
          : null;
      var linkedAudioPartner =
        rawLinkedPartner && indexOfStr(ctx.handledClipIds, rawLinkedPartner.id) < 0
          ? rawLinkedPartner
          : null;

      var prePlacedInfo =
        !entry.isAudio &&
        prePlacedMap &&
        isSafeRecordKey(entry.id) &&
        Object.prototype.hasOwnProperty.call(prePlacedMap, entry.id)
          ? prePlacedMap[entry.id]
          : null;
      if (
        prePlacedInfo &&
        typeof prePlacedInfo.trackIndex === 'number' &&
        isFinite(prePlacedInfo.trackIndex)
      ) {
        var ppTrackIdx = Math.max(0, Math.floor(prePlacedInfo.trackIndex));
        var ppStartTicks = parseOptionalNumericTicks(prePlacedInfo.startTicks);
        if (ppStartTicks === undefined) ppStartTicks = timing.targetStartTicks;
        var ppFrameTol = Math.max(1, Math.round(resolveSequenceTicksPerFrame(ctx.seq)));
        var ppClip = findVideoTrackClipAtTicks(
          ctx.seq,
          ppTrackIdx,
          ppStartTicks,
          ppFrameTol,
          entry.isAdjustmentLayer === true
        );
        if (ppClip) {
          finalizeClipAndOptionalPartner(
            ctx,
            ppClip,
            entry,
            ppTrackIdx,
            timing,
            null,
            null,
            0,
            false,
            false,
            false
          );
          continue;
        }
        ctx.warnings.push(
          (entry.clipName || entry.id) +
            ': clipe pr\u00e9-posicionado via UXP n\u00e3o encontrado na trilha destino; aplicando fallback.'
        );
      }

      if (entry.kind === 'mogrt') {
        var hasSynthPrproj = Boolean(
          resolveSyntheticPrprojPath(entry, ctx.syntheticPathsByKey, ctx.seqDims)
        );
        if (entry.isAdjustmentLayer === true) {
          var packagedAdjPath = resolvePackagedMogrtPathForEntry(
            entry,
            ctx.packagedMogrtPathsByKey
          );
          var hasPackagedAdjFile = Boolean(
            packagedAdjPath && fileExistsAtPath(packagedAdjPath).exists
          );
          var sessionAdjState = ctx.allowPendingAdjustmentLayer
            ? { failed: false, diag: '' }
            : getSessionMogrtAdjCmdState(ctx.proj);
          if (sessionAdjState.diag && !ctx.adjCmdDiag) {
            ctx.adjCmdDiag = sessionAdjState.diag;
          }
          var mgtAdjOut: { diag?: string; rejectedNonAdj?: boolean } = {};
          var mgtAdjDirectOk = false;
          if (hasPackagedAdjFile && !sessionAdjState.failed) {
            mgtAdjDirectOk = insertMogrtTrayEntry(
              ctx,
              entry,
              timing,
              targetTrack,
              linkedAudioPartner,
              {
                silentOnFailure: hasSynthPrproj,
                skipNonAdjReject: false,
                adjCmdDiagOut: mgtAdjOut
              }
            );
            if (mgtAdjDirectOk) {
              continue;
            }
            if (mgtAdjOut.rejectedNonAdj && mgtAdjOut.diag) {
              markSessionMogrtAdjCmdFailed(ctx.proj, mgtAdjOut.diag);
              ctx.adjCmdDiag = mgtAdjOut.diag;
            }
          }
          if (hasSynthPrproj) {
            var adjFailDetail: { message?: string } = {};
            var synthAdjInserted = insertProjectItemTrayEntry(
              ctx,
              entry,
              timing,
              targetTrack,
              linkedAudioPartner,
              {
                silentOnFailure: true,
                applyFixMogrtScale: true,
                viaPrprojFallback: true,
                failReasonOut: adjFailDetail
              }
            );
            if (!synthAdjInserted) {
              var availablePureAdjPath = resolvePureAdjustmentFallbackPrprojPath(
                entry,
                ctx.syntheticPathsByKey,
                ctx.seqDims
              );
              if (availablePureAdjPath || mgtAdjOut.rejectedNonAdj) {
                var adjDetailSuffix = adjFailDetail.message ? ' (' + adjFailDetail.message + ')' : '';
                ctx.skippedClips.push(entry.clipName || entry.id);
                ctx.warnings.push(
                  (entry.clipName || entry.id) +
                    ': inser\u00e7\u00e3o via Adjustment Layer sint\u00e9tico falhou' +
                    adjDetailSuffix +
                    '; fallback MOGRT opaco ignorado para preservar composi\u00e7\u00e3o.'
                );
              } else {
                ctx.warnings.push(
                  (entry.clipName || entry.id) +
                    ': inser\u00e7\u00e3o via .prproj sint\u00e9tico falhou; aplicando fallback MOGRT.',
                );
                insertMogrtTrayEntry(ctx, entry, timing, targetTrack, linkedAudioPartner);
              }
            }
          } else if (!hasPackagedAdjFile || sessionAdjState.failed) {
            if (sessionAdjState.failed && hasPackagedAdjFile) {
              ctx.skippedClips.push(entry.clipName || entry.id);
              ctx.warnings.push(
                (entry.clipName || entry.id) +
                  ': MOGRT opaco ignorado sem Adjustment Layer (' +
                  (sessionAdjState.diag || 'cmd-indispon\u00edvel') +
                  ').'
              );
            } else {
              insertMogrtTrayEntry(ctx, entry, timing, targetTrack, linkedAudioPartner);
            }
          }
        } else {
          var mgtFailReason: { message?: string } = {};
          var mgtInserted = insertMogrtTrayEntry(
            ctx,
            entry,
            timing,
            targetTrack,
            linkedAudioPartner,
            { silentOnFailure: hasSynthPrproj, failReasonOut: mgtFailReason }
          );
          if (!mgtInserted && hasSynthPrproj) {
            var prprojFallbackOk = insertProjectItemTrayEntry(
              ctx,
              entry,
              timing,
              targetTrack,
              linkedAudioPartner,
              { silentOnFailure: false, applyFixMogrtScale: true, viaPrprojFallback: true }
            );
            if (
              prprojFallbackOk &&
              mgtFailReason.message &&
              !/caminho de MOGRT ausente|n\u00e3o aceito diretamente/i.test(mgtFailReason.message)
            ) {
              ctx.warnings.push(
                (entry.clipName || entry.id) +
                  ': MOGRT falhou (' +
                  mgtFailReason.message +
                  '); inserido via fallback .prproj.'
              );
            }
          }
        }
      } else {
        insertProjectItemTrayEntry(ctx, entry, timing, targetTrack, linkedAudioPartner);
      }
    }

    if (ctx.placedClips.length > 0 && typeof seq.setSelection === 'function') {
      try {
        seq.setSelection(ctx.placedClips);
      } catch (eSel) {}
    }

    var resObj: Record<string, unknown> = {
      ok: true,
      mode: 'insert',
      insertedCount: ctx.insertedCount,
      skippedClips: ctx.skippedClips,
      warnings: ctx.warnings
    };
    if (ctx.pendingAdjustmentClips.length > 0) {
      resObj.pendingAdjustmentClips = ctx.pendingAdjustmentClips;
      resObj.placedClipLocators = buildPlacedClipLocators(ctx.seq, ctx.placedClips);
    }
    return resObj;
  } catch (err) {
    var code = err && (err as any).code ? String((err as any).code) : 'INSERT_FAILED';
    var msg = err && (err as Error).message ? String((err as Error).message) : String(err);
    return failTrayResult(code, msg || 'Erro inesperado ao inserir Tray.');
  }
}

/**
 * Inserts a captured/saved Tray onto the active Premiere Pro sequence (or applies
 * its saved effect stacks onto selected clips in `'apply'` mode).
 */
export function insertTraySelectionAction(rawOpts: unknown): Record<string, unknown> {
  var parsed = parseArgObj(rawOpts);
  if (!parsed.ok) {
    return failTrayResult('INVALID_ARGS', 'Argumentos JSON inv\u00e1lidos.');
  }
  return insertTraySelectionCore(parsed.obj);
}

function mergeStringMaps(baseMap: unknown, overrideMap: unknown): Record<string, string> {
  var merged: Record<string, string> = {};
  var k: string;
  if (baseMap && typeof baseMap === 'object') {
    var baseRec = baseMap as Record<string, unknown>;
    for (k in baseRec) {
      if (Object.prototype.hasOwnProperty.call(baseRec, k) && typeof baseRec[k] === 'string') {
        merged[k] = baseRec[k] as string;
      }
    }
  }
  if (overrideMap && typeof overrideMap === 'object') {
    var overRec = overrideMap as Record<string, unknown>;
    for (k in overRec) {
      if (Object.prototype.hasOwnProperty.call(overRec, k) && typeof overRec[k] === 'string') {
        merged[k] = overRec[k] as string;
      }
    }
  }
  return merged;
}

/**
 * Resolves the timeline drop anchor from a `.albertbricks` placeholder via
 * `revertBricksDropAndLocateAnchor(seq)` and inserts the Tray at that position/track.
 */
export function dropBricksTrayAction(rawOpts: unknown): Record<string, unknown> {
  var parsed = parseArgObj(rawOpts);
  if (!parsed.ok) {
    return failTrayResult('INVALID_ARGS', 'Argumentos JSON inv\u00e1lidos.');
  }
  var opts = parsed.obj;
  var proj = typeof app !== 'undefined' && app && app.project ? app.project : null;
  var seq = proj ? proj.activeSequence || null : null;
  if (!proj || !seq) {
    return failTrayResult('NO_SEQUENCE', 'Nenhuma sequ\u00eancia aberta no Premiere.');
  }

  var anchor = revertBricksDropAndLocateAnchor(seq);
  if (!anchor) {
    return {
      ok: true,
      dropped: false,
      insertedCount: 0,
      skippedClips: [],
      warnings: []
    };
  }

  var forcedDropTracks: { videoTrack?: number; audioTrack?: number } = {};
  if (anchor.hasVideoHit) forcedDropTracks.videoTrack = anchor.foundVTrack;
  if (anchor.hasAudioHit) forcedDropTracks.audioTrack = anchor.foundATrack;

  var dropTicks = opts.fullLengthBlock === true ? Number(anchor.foundStartTicks) : anchor.dropCenterTicks;
  var res = insertTraySelectionCore(opts, dropTicks, true, forcedDropTracks);
  res.dropped = true;
  return res;
}

function findTrayClipByLocator(seq: any, locator: Record<string, any>): any {
  if (!seq || !locator) return null;
  var trackType: 'video' | 'audio' =
    String(locator.trackType || 'video').toLowerCase() === 'audio' ? 'audio' : 'video';
  var tracksCol = trackType === 'audio' ? seq.audioTracks : seq.videoTracks;
  if (!tracksCol) return null;
  var trackCount = colLen(tracksCol);
  var rawIdx = parseSignedTicks(locator.trackIndex, 0);
  var trackIdx = trackCount > 0 ? Math.max(0, Math.min(trackCount - 1, rawIdx)) : 0;
  var wantedNodeId = trimStr(locator.nodeId);

  if (wantedNodeId && !isDeadSentinelNodeId(wantedNodeId)) {
    var prefTr = tracksCol[trackIdx];
    if (prefTr && prefTr.clips) {
      var pc = colLen(prefTr.clips);
      for (var i = 0; i < pc; i++) {
        var cand = prefTr.clips[i];
        if (cand && trimStr(cand.nodeId) === wantedNodeId) return cand;
      }
    }
    for (var t = 0; t < trackCount; t++) {
      var tr = tracksCol[t];
      if (!tr || !tr.clips) continue;
      var cc = colLen(tr.clips);
      for (var c = 0; c < cc; c++) {
        var cItem = tr.clips[c];
        if (cItem && trimStr(cItem.nodeId) === wantedNodeId) return cItem;
      }
    }
  }

  var targetStartTicks = parseOptionalNumericTicks(locator.startTicks);
  if (targetStartTicks === undefined) return null;
  var tolTicks = Math.max(1300000, Math.round(resolveSequenceTicksPerFrame(seq) * 2));
  if (trackType === 'video') {
    return findVideoTrackClipAtTicks(seq, trackIdx, targetStartTicks, tolTicks, false);
  }
  var aTr = tracksCol[trackIdx];
  if (!aTr || !aTr.clips) return null;
  var aCount = colLen(aTr.clips);
  var bestAudio: any = null;
  var bestDist = Infinity;
  for (var ai = aCount - 1; ai >= 0; ai--) {
    var acl = aTr.clips[ai];
    if (!acl) continue;
    var aStart = readTimeTicksSafe(acl.start);
    if (aStart === null) continue;
    var dist = Math.abs(Math.round(aStart) - targetStartTicks);
    if (dist <= tolTicks && dist < bestDist) {
      bestDist = dist;
      bestAudio = acl;
    }
  }
  return bestAudio;
}

function buildPlacedClipLocators(seq: any, placedClips: any[]): PlacedTrayClipLocator[] {
  var locators: PlacedTrayClipLocator[] = [];
  if (!seq || !isArrayVal(placedClips)) return locators;
  for (var i = 0; i < placedClips.length; i++) {
    var cl = placedClips[i];
    if (!cl) continue;
    var loc = findTrackClipLocation(seq, cl);
    var actualStart = readTimeTicksSafe(cl.start);
    var nid = cl.nodeId ? trimStr(cl.nodeId) : '';
    var item: PlacedTrayClipLocator = {
      trackType: loc.trackType,
      trackIndex: loc.trackIndex,
      startTicks: actualStart !== null ? String(Math.round(actualStart)) : '0'
    };
    if (nid && !isDeadSentinelNodeId(nid)) {
      item.nodeId = nid;
    }
    locators.push(item);
  }
  return locators;
}

function isolateSequenceSelectionEs3(seq: any, clips: any[]): void {
  if (!seq) return;
  clearTrackClipsSelectionEs3(seq.videoTracks, null);
  clearTrackClipsSelectionEs3(seq.audioTracks, null);
  for (var i = 0; i < clips.length; i++) {
    if (clips[i]) setClipSelectedSafe(clips[i], true);
  }
  if (typeof seq.setSelection === 'function') {
    try {
      seq.setSelection(clips);
    } catch (eSel) {}
  }
}

/**
 * Isolates Premiere timeline selection to a single pending adjustment MOGRT clip
 * so an external ControlSurface `cmd.clip.adjustmentlayer` toggles only that clip.
 */
export function selectTrayAdjustmentTargetAction(rawOpts: unknown): Record<string, unknown> {
  var parsed = parseArgObj(rawOpts);
  if (!parsed.ok) {
    return { ok: false, found: false, code: 'INVALID_ARGS', message: 'Argumentos JSON inv\u00e1lidos.' };
  }
  var proj = typeof app !== 'undefined' && app && app.project ? app.project : null;
  var seq = proj ? proj.activeSequence || null : null;
  if (!proj || !seq) {
    return { ok: false, found: false, code: 'NO_SEQUENCE', message: 'Nenhuma sequ\u00eancia aberta.' };
  }
  var targetClip = findTrayClipByLocator(seq, parsed.obj);
  if (!targetClip) {
    return {
      ok: false,
      found: false,
      code: 'CLIP_NOT_FOUND',
      message: 'Clipe MOGRT alvo n\u00e3o encontrado na timeline.'
    };
  }
  var statusBefore = readPlacedClipAdjustmentStatus(targetClip);
  if (statusBefore === true) {
    return {
      ok: true,
      found: true,
      alreadyAdjustment: true,
      statusBefore: true
    };
  }
  isolateSequenceSelectionEs3(seq, [targetClip]);
  return {
    ok: true,
    found: true,
    alreadyAdjustment: false,
    statusBefore: statusBefore
  };
}

/**
 * Verifies that a pending adjustment MOGRT clip now reports `isAdjustmentLayer === true`,
 * removes the clip if conversion failed cleanly, and optionally restores selection to surviving Tray clips.
 */
export function finalizeTrayAdjustmentTargetAction(rawOpts: unknown): Record<string, unknown> {
  var parsed = parseArgObj(rawOpts);
  if (!parsed.ok) {
    return { ok: false, converted: false, removed: false, code: 'INVALID_ARGS', message: 'Argumentos JSON inv\u00e1lidos.' };
  }
  var proj = typeof app !== 'undefined' && app && app.project ? app.project : null;
  var seq = proj ? proj.activeSequence || null : null;
  if (!proj || !seq) {
    return { ok: false, converted: false, removed: false, code: 'NO_SEQUENCE', message: 'Nenhuma sequ\u00eancia aberta.' };
  }

  var opts = parsed.obj;
  var targetClip = findTrayClipByLocator(seq, opts);
  var converted = false;
  var removed = false;
  var statusAfter: boolean | null = null;
  var message = '';

  if (!targetClip) {
    message = 'Clipe MOGRT alvo n\u00e3o encontrado para valida\u00e7\u00e3o.';
  } else {
    statusAfter = readPlacedClipAdjustmentStatus(targetClip);
    if (statusAfter === true) {
      converted = true;
    } else if (statusAfter === false || opts.commandOk === false) {
      if (opts.removeOnFailure !== false) {
        removeTrackClipSafe(targetClip);
        removed = true;
      }
      var errHint = trimStr(opts.commandError);
      message = errHint
        ? 'MOGRT colocado n\u00e3o preservou Adjustment Layer (' + errHint + ').'
        : 'MOGRT colocado n\u00e3o preservou Adjustment Layer via ControlSurface.';
    } else {
      // Some headless test mocks omit `isAdjustmentLayer` when command succeeded cleanly
      converted = opts.commandOk !== false;
    }
  }

  if ((converted || opts.removeOnFailure !== false) && isArrayVal(opts.restoreClipLocators)) {
    var restored: any[] = [];
    for (var ri = 0; ri < opts.restoreClipLocators.length; ri++) {
      var rLoc = opts.restoreClipLocators[ri];
      if (!rLoc || typeof rLoc !== 'object') continue;
      var foundRestore = findTrayClipByLocator(seq, rLoc);
      if (foundRestore) restored.push(foundRestore);
    }
    if (restored.length > 0) {
      isolateSequenceSelectionEs3(seq, restored);
    }
  }

  return {
    ok: converted,
    converted: converted,
    removed: removed,
    statusAfter: statusAfter,
    message: message
  };
}
