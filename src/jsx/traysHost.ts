import {
  applyComponentsToHostClip,
  captureClipComponentsForHost,
} from './effectsHost';
import { jsonParse, jsonStringify } from './jsonPolyfill';
import { type ClipInterval } from './trackUtils';

declare var app: any;
declare var qe: any;
declare var Time: any;
declare var ProjectItemType: any;
declare var File: any;

var TRAY_TICKS_PER_SEC = 254016000000;
var TRACK_OVERLAP_EPS = 1e-6;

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
  alignAt: 'playhead' | 'selection-start' | 'selection-center' | 'saved-time';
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

function makeTrayError(code: string, message: string): Error {
  var err: any = new Error(code + ': ' + message);
  err.code = code;
  return err;
}

function trimStr(val: unknown): string {
  return String(val == null ? '' : val).replace(/^\s+|\s+$/g, '');
}

function isArrayVal(val: unknown): boolean {
  return Boolean(
    val &&
      typeof val === 'object' &&
      (Object.prototype.toString.call(val) === '[object Array]' ||
        typeof (val as any).length === 'number'),
  );
}

function colLen(col: any): number {
  if (!col) return 0;
  if (typeof col.numItems === 'number') return col.numItems;
  if (typeof col.numTracks === 'number') return col.numTracks;
  if (typeof col.length === 'number') return col.length;
  return 0;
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

function normalizePath(p: unknown): string {
  return String(p || '').replace(/\\/g, '/').toLowerCase();
}

function pathBasename(p: string): string {
  var norm = String(p || '').replace(/\\/g, '/');
  var idx = norm.lastIndexOf('/');
  return idx >= 0 ? norm.substring(idx + 1) : norm;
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

function parseArgObj(rawArg: unknown): { ok: boolean; obj: Record<string, any> } {
  if (!rawArg) return { ok: true, obj: {} };
  if (typeof rawArg === 'string') {
    var trimmed = trimStr(rawArg);
    if (!trimmed) return { ok: true, obj: {} };
    try {
      var parsed = jsonParse(trimmed);
      if (parsed && typeof parsed === 'object') {
        return { ok: true, obj: parsed as Record<string, any> };
      }
      return { ok: false, obj: {} };
    } catch (eParse) {
      return { ok: false, obj: {} };
    }
  }
  if (typeof rawArg === 'object') {
    return { ok: true, obj: rawArg as Record<string, any> };
  }
  return { ok: false, obj: {} };
}

function failTrayResult(code: string, message: string): Record<string, unknown> {
  return {
    ok: false,
    code: code,
    message: message,
  };
}

function readTimeSecondsSafe(tObj: any): number | null {
  if (!tObj) return null;
  if (typeof tObj.seconds === 'number' && isFinite(tObj.seconds)) {
    return Number(tObj.seconds);
  }
  if (tObj.ticks != null && trimStr(tObj.ticks) !== '') {
    var tk = Number(tObj.ticks);
    if (isFinite(tk)) return tk / TRAY_TICKS_PER_SEC;
  }
  return null;
}

function readTimeTicksSafe(tObj: any): number | null {
  if (!tObj) return null;
  if (tObj.ticks != null && trimStr(tObj.ticks) !== '') {
    var tk = Number(tObj.ticks);
    if (isFinite(tk)) return tk;
  }
  var sec = readTimeSecondsSafe(tObj);
  if (sec !== null) return Math.round(sec * TRAY_TICKS_PER_SEC);
  return null;
}

function makeTimeTicks(ticksNum: number): any {
  var safeTicks = typeof ticksNum === 'number' && isFinite(ticksNum) ? Math.round(ticksNum) : 0;
  var t: any = typeof Time !== 'undefined' ? new Time() : { ticks: '0', seconds: 0 };
  t.seconds = safeTicks / TRAY_TICKS_PER_SEC;
  t.ticks = String(safeTicks);
  return t;
}

function enableQeSafe(): void {
  try {
    if (typeof app !== 'undefined' && app && typeof app.enableQE === 'function') {
      app.enableQE();
    }
  } catch (eQe) {}
}

function getActiveQeSeqSafe(explicitQeSeq?: any): any {
  if (explicitQeSeq) return explicitQeSeq;
  enableQeSafe();
  try {
    if (typeof qe !== 'undefined' && qe && qe.project && typeof qe.project.getActiveSequence === 'function') {
      return qe.project.getActiveSequence();
    }
  } catch (eQeSeq) {}
  return null;
}

function isSameDomClip(a: any, b: any): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  var idA = a.nodeId ? String(a.nodeId) : '';
  var idB = b.nodeId ? String(b.nodeId) : '';
  if (idA && idB && idA === idB) return true;
  return false;
}

function isSameProjectNode(a: any, b: any): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  var idA = a.nodeId ? String(a.nodeId) : '';
  var idB = b.nodeId ? String(b.nodeId) : '';
  if (idA && idB) return idA === idB;
  var pathA = a.treePath ? String(a.treePath) : '';
  var pathB = b.treePath ? String(b.treePath) : '';
  if (pathA && pathB) return pathA === pathB;
  return false;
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

function getSeqDimensions(seq: any): { width: number; height: number } {
  var width = 1920;
  var height = 1080;
  var settings: any = null;
  try {
    if (seq && typeof seq.getSettings === 'function') {
      settings = seq.getSettings();
    }
  } catch (eSt) {}
  if (seq && typeof seq.frameSizeHorizontal === 'number' && isFinite(seq.frameSizeHorizontal) && seq.frameSizeHorizontal > 0) {
    width = Number(seq.frameSizeHorizontal);
  } else if (settings && typeof settings.videoFrameWidth === 'number' && isFinite(settings.videoFrameWidth) && settings.videoFrameWidth > 0) {
    width = Number(settings.videoFrameWidth);
  }
  if (seq && typeof seq.frameSizeVertical === 'number' && isFinite(seq.frameSizeVertical) && seq.frameSizeVertical > 0) {
    height = Number(seq.frameSizeVertical);
  } else if (settings && typeof settings.videoFrameHeight === 'number' && isFinite(settings.videoFrameHeight) && settings.videoFrameHeight > 0) {
    height = Number(settings.videoFrameHeight);
  }
  return { width: width, height: height };
}

function readClipDimensionsSafe(clip: any, seqDims: { width: number; height: number }): { width: number; height: number } {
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

function classifyCapturedClip(
  clip: any,
  trackType: 'video' | 'audio',
  seqDims: { width: number; height: number },
): {
  kind: TrayClipKind;
  isAudio: boolean;
  mediaPath?: string;
  mogrtPath?: string;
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

  if (isAdjustmentLayerClip(clip, pi, rawMediaPath, combinedName)) {
    var adjDims = readClipDimensionsSafe(clip, seqDims);
    return {
      kind: 'adjustment',
      isAudio: false,
      syntheticSpec: {
        kind: 'adjustment',
        width: adjDims.width,
        height: adjDims.height,
      },
    };
  }

  var hasMgt = false;
  try {
    if (clip && typeof clip.getMGTComponent === 'function' && clip.getMGTComponent() != null) {
      hasMgt = true;
    }
  } catch (eMgt) {}
  if (!hasMgt && clip && clip.isMGT === true) hasMgt = true;
  if (!hasMgt && /\.mogrt$/i.test(rawMediaPath)) hasMgt = true;

  if (hasMgt) {
    var mogrtPath = trimStr((clip && clip.mogrtPath) || (pi && pi.mogrtPath) || '');
    if (!mogrtPath && rawMediaPath && !/^\d+$/.test(rawMediaPath)) {
      mogrtPath = rawMediaPath;
    }
    var mgtOut: { kind: TrayClipKind; isAudio: boolean; mogrtPath?: string } = {
      kind: 'mogrt',
      isAudio: false,
    };
    if (mogrtPath) mgtOut.mogrtPath = mogrtPath;
    return mgtOut;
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

  // Safe fallback if clip lacks standard Premiere time/component methods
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
    r.alignAt === 'saved-time'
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

  var resolvedQeSeq = getActiveQeSeqSafe(qeSeq);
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
  var trayId = isSafeRecordKey(rawOptsId) ? rawOptsId : 'tray-capture';
  var trayName =
    (opts && opts.name ? trimStr(opts.name) : '') ||
    (clipsOut.length > 0 ? clipsOut[0].clipName : 'Tray');
  var trayFolder = opts && opts.folder ? trimStr(opts.folder) : '';
  var defaultInsertOptions = sanitizeTrayOptionsObj(opts && opts.defaultInsertOptions);

  return {
    id: trayId,
    name: trayName,
    folder: trayFolder,
    host: 'PPRO',
    savedStartTicks: ticksToNonNegIntStr(Math.max(0, minStartTicks)),
    totalDurationTicks: ticksToNonNegIntStr(Math.max(0, maxEndTicks - minStartTicks)),
    videoClipCount: videoClipCount,
    audioClipCount: audioClipCount,
    defaultInsertOptions: defaultInsertOptions,
    clips: clipsOut,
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
  var qeSeq = getActiveQeSeqSafe();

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

function collectTrackIntervalsSec(tracksObj: any): ClipInterval[][] {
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

function ensureSequenceTracks(seq: any, vNeeded: number, aNeeded: number): void {
  if (vNeeded <= 0 && aNeeded <= 0) return;
  var qeSeq = getActiveQeSeqSafe();
  if (!qeSeq || typeof qeSeq.addTracks !== 'function') {
    throw makeTrayError('QE_UNAVAILABLE', 'Active QE sequence unavailable for addTracks');
  }
  var vCount = seq && seq.videoTracks ? colLen(seq.videoTracks) : 0;
  var aCount = seq && seq.audioTracks ? colLen(seq.audioTracks) : 0;
  qeSeq.addTracks(vNeeded, vCount, aNeeded, 1, aCount, 0, 0);
}

function removeTempAudioTrackSafe(tempTrackIndex: number): void {
  try {
    var qeSeq = getActiveQeSeqSafe();
    if (qeSeq && typeof qeSeq.removeAudioTrack === 'function') {
      qeSeq.removeAudioTrack(tempTrackIndex);
    }
  } catch (eRem) {}
}

function removeTempVideoTrackSafe(tempTrackIndex: number): void {
  try {
    var qeSeq = getActiveQeSeqSafe();
    if (qeSeq && typeof qeSeq.removeVideoTrack === 'function') {
      qeSeq.removeVideoTrack(tempTrackIndex);
    }
  } catch (eRemV) {}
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

function isExplicitAlbertSyntheticName(name: string): boolean {
  return /^Albert (Adjustment|Solid)\s+(?:#[0-9a-f]{6}\s+)?\d+x\d+/i.test(trimStr(name));
}
function isBinProjectItem(item: any): boolean {
  if (!item) return false;
  var binVal =
    typeof ProjectItemType !== 'undefined' && ProjectItemType && ProjectItemType.BIN != null
      ? ProjectItemType.BIN
      : 2;
  if (item.type === binVal) return true;
  if (typeof item.getMediaPath !== 'function' && item.children) return true;
  return false;
}

function getOrCreateBinChain(rootItem: any, names: string[]): any {
  var cur = rootItem;
  for (var i = 0; i < names.length; i++) {
    var wantName = names[i];
    if (!wantName) continue;
    var found: any = null;
    if (cur && cur.children) {
      var n = colLen(cur.children);
      for (var c = 0; c < n; c++) {
        var child = cur.children[c];
        if (child && String(child.name || '') === wantName && isBinProjectItem(child)) {
          found = child;
          break;
        }
      }
    }
    if (!found && cur && typeof cur.createBin === 'function') {
      found = cur.createBin(wantName);
    }
    if (found) {
      cur = found;
    }
  }
  return cur;
}

function findFirstNonBinItem(node: any): any {
  if (!node) return null;
  if (!isBinProjectItem(node)) return node;
  if (!node.children) return null;
  var count = colLen(node.children);
  for (var i = 0; i < count; i++) {
    var hit = findFirstNonBinItem(node.children[i]);
    if (hit) return hit;
  }
  return null;
}

function findProjectItemByPath(bin: any, targetPath: string): any {
  if (!bin || !bin.children || !targetPath) return null;
  var norm = normalizePath(targetPath);
  var count = colLen(bin.children);
  for (var i = 0; i < count; i++) {
    var ch = bin.children[i];
    if (!ch) continue;
    if (isBinProjectItem(ch)) {
      var nested = findProjectItemByPath(ch, targetPath);
      if (nested) return nested;
    } else {
      try {
        if (typeof ch.getMediaPath === 'function' && normalizePath(ch.getMediaPath()) === norm) {
          return ch;
        }
      } catch (eMp) {}
    }
  }
  return null;
}

function findImportedClipInBin(
  bin: any,
  filePath: string,
  fileBaseName: string,
  nameHint: string,
): any {
  if (!bin || !bin.children) return null;
  var normTarget = normalizePath(filePath);
  var stemNoExt = fileBaseName.replace(/\.prproj$/i, '');
  var count = colLen(bin.children);
  for (var i = 0; i < count; i++) {
    var ch = bin.children[i];
    if (!ch) continue;
    if (isBinProjectItem(ch)) {
      var chName = String(ch.name || '');
      if (chName === fileBaseName || (stemNoExt && chName === stemNoExt)) {
        var insideStem = findFirstNonBinItem(ch);
        if (insideStem) return insideStem;
      }
      var nested = findImportedClipInBin(ch, filePath, fileBaseName, nameHint);
      if (nested) return nested;
    } else {
      try {
        if (typeof ch.getMediaPath === 'function' && normalizePath(ch.getMediaPath()) === normTarget) {
          return ch;
        }
      } catch (eMp) {}
      if (nameHint && isExplicitAlbertSyntheticName(nameHint) && String(ch.name || '') === nameHint) {
        return ch;
      }
    }
  }
  return null;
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

function ensureBinItemWithProjectReuse(
  project: any,
  binSegments: string[],
  filePath: string,
  allowBinFallback: boolean,
  nameHint?: string,
): any {
  if (!project || !project.rootItem || !filePath) return null;
  var existingGlobal = findProjectItemByPath(project.rootItem, filePath);
  if (existingGlobal) return existingGlobal;

  var targetBin = getOrCreateBinChain(project.rootItem, binSegments) || project.rootItem;
  var baseName = pathBasename(filePath);
  var hint = nameHint ? String(nameHint) : '';

  if (allowBinFallback) {
    var existingSynthetic = findImportedClipInBin(targetBin, filePath, baseName, hint);
    if (existingSynthetic) return existingSynthetic;
  }

  if (typeof project.importFiles !== 'function') return null;

  var beforeRefs: any[] = [];
  var prevCount = targetBin && targetBin.children ? colLen(targetBin.children) : 0;
  for (var b = 0; b < prevCount; b++) {
    beforeRefs.push(targetBin.children[b]);
  }

  var impOk = project.importFiles([filePath], true, targetBin, false);
  if (impOk === false) return null;

  var afterByPath = findProjectItemByPath(targetBin, filePath) || findProjectItemByPath(project.rootItem, filePath);
  if (afterByPath) return afterByPath;

  if (allowBinFallback) {
    var afterSynth = findImportedClipInBin(targetBin, filePath, baseName, hint);
    if (afterSynth) return afterSynth;
  }

  if (targetBin && targetBin.children) {
    var afterCount = colLen(targetBin.children);
    for (var i = 0; i < afterCount; i++) {
      var cand = targetBin.children[i];
      var seen = false;
      for (var r = 0; r < beforeRefs.length; r++) {
        if (isSameProjectNode(beforeRefs[r], cand)) {
          seen = true;
          break;
        }
      }
      if (!seen) {
        var foundNew = findFirstNonBinItem(cand);
        if (foundNew) return foundNew;
      }
    }
  }

  return null;
}

function resolveSyntheticPrprojPath(
  entry: TrayClipEntry,
  syntheticPathsByKey: Record<string, string> | undefined,
  seqDims: { width: number; height: number },
): string {
  if (!syntheticPathsByKey || typeof syntheticPathsByKey !== 'object') return '';
  var spec = entry.syntheticSpec;
  var sKind: 'adjustment' | 'solid' = entry.kind === 'adjustment' ? 'adjustment' : 'solid';
  if (spec && (spec.kind === 'adjustment' || spec.kind === 'solid')) {
    sKind = spec.kind;
  }
  var rawColor = spec && spec.colorHex ? trimStr(spec.colorHex) : '';
  var colorLower = rawColor.toLowerCase();
  var colorUpper = rawColor.toUpperCase();
  var colorNoHash = colorLower.replace(/^#/, '');
  var w = spec && typeof spec.width === 'number' && spec.width > 0 ? Math.round(spec.width) : seqDims.width;
  var h = spec && typeof spec.height === 'number' && spec.height > 0 ? Math.round(spec.height) : seqDims.height;

  var candidateKeys: string[] = [
    entry.id,
    sKind + ':' + colorLower + ':' + w + ':' + h,
    sKind + ':' + colorUpper + ':' + w + ':' + h,
    sKind + ':' + colorNoHash + ':' + w + ':' + h,
    sKind + '::' + w + ':' + h,
    sKind + ':' + w + ':' + h,
    sKind + ':' + colorLower,
    sKind,
  ];
  for (var i = 0; i < candidateKeys.length; i++) {
    var key = candidateKeys[i];
    if (!isSafeRecordKey(key)) continue;
    if (
      Object.prototype.hasOwnProperty.call(syntheticPathsByKey, key) &&
      typeof syntheticPathsByKey[key] === 'string' &&
      trimStr(syntheticPathsByKey[key]) !== ''
    ) {
      return trimStr(syntheticPathsByKey[key]);
    }
  }
  return '';
}

function deduplicateTrayClipEntries(rawClips: any[]): TrayClipEntry[] {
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
    out.push(cl as TrayClipEntry);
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

  // 'first-free': find lowest baseTrack starting at 0 with zero collisions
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

function findPlacedClipOnTrack(
  track: any,
  returnedClip: any,
  targetStartTicks: number,
  prevCount: number,
): any {
  if (!track || !track.clips) return returnedClip && typeof returnedClip === 'object' ? returnedClip : null;
  var count = colLen(track.clips);
  var i: number;
  if (returnedClip && typeof returnedClip === 'object') {
    for (i = count - 1; i >= 0; i--) {
      if (isSameDomClip(track.clips[i], returnedClip)) {
        return track.clips[i];
      }
    }
  }
  for (i = count - 1; i >= 0; i--) {
    var cand = track.clips[i];
    if (!cand) continue;
    var sTk = readTimeTicksSafe(cand.start);
    if (sTk !== null && Math.abs(sTk - targetStartTicks) <= 2000) {
      return cand;
    }
  }
  if (count > prevCount) {
    return track.clips[count - 1];
  }
  return returnedClip && typeof returnedClip === 'object' ? returnedClip : null;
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
      if (!isProtected && loc.clip && typeof loc.clip.remove === 'function') {
        loc.clip.remove(false, false);
      }
    }
  } catch (eClean) {}
}

function computeEntryTimings(
  entry: TrayClipEntry,
  anchorTicks: number,
  trimToSelection: boolean,
  selectionSpanTicks: number,
): {
  startOffsetTicks: number;
  savedDurationTicks: number;
  effectiveDurationTicks: number;
  isTrimmed: boolean;
  inPointTicks: number;
  rawOutTicks: number;
  outPointTicks: number;
  targetStartTicks: number;
} {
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
  videoTiming: {
    startOffsetTicks: number;
    savedDurationTicks: number;
    inPointTicks: number;
    rawOutTicks: number;
  },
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
  isTrimmed: boolean,
  exactCurve: boolean,
  warnings: string[],
): void {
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
      exactCurve,
    );
    if (fxRes && isArrayVal(fxRes.skippedComponents)) {
      for (var sk = 0; sk < fxRes.skippedComponents.length; sk++) {
        warnings.push(entry.clipName + ': ' + fxRes.skippedComponents[sk]);
      }
    }
  }
}

function resolveProjectItemForEntry(
  proj: any,
  binSegments: string[],
  entry: TrayClipEntry,
  syntheticPathsByKey: Record<string, string> | undefined,
  seqDims: { width: number; height: number },
): any {
  var projectItem: any = null;
  if (entry.kind === 'adjustment' || entry.kind === 'solid') {
    var synthPath = resolveSyntheticPrprojPath(entry, syntheticPathsByKey, seqDims);
    if (synthPath) {
      projectItem = ensureBinItemWithProjectReuse(
        proj,
        binSegments,
        synthPath,
        true,
        entry.clipName,
      );
    }
  } else if (entry.kind === 'nested') {
    var nestPath = trimStr(entry.mediaPath);
    if (nestPath) {
      projectItem = ensureBinItemWithProjectReuse(proj, binSegments, nestPath, false, entry.clipName);
    }
    if (!projectItem) {
      projectItem = findNestedItemByName(proj, proj.rootItem, entry.clipName);
    }
  } else {
    var mediaPath = trimStr(entry.mediaPath);
    if (mediaPath) {
      projectItem = ensureBinItemWithProjectReuse(proj, binSegments, mediaPath, false, entry.clipName);
    }
  }
  return projectItem;
}

function applyProjectItemInOutTicks(projectItem: any, inPointTicks: number, outPointTicks: number): void {
  try {
    if (typeof projectItem.clearInPoint === 'function') projectItem.clearInPoint();
    if (typeof projectItem.clearOutPoint === 'function') projectItem.clearOutPoint();
  } catch (eClr) {}
  try {
    if (typeof projectItem.setInPoint === 'function') {
      projectItem.setInPoint(String(inPointTicks), 4);
    }
    if (typeof projectItem.setOutPoint === 'function') {
      projectItem.setOutPoint(String(outPointTicks), 4);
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
      exactCurve,
    );
    if (vRes.appliedComponents > 0) appliedClips += 1;
    for (var vs = 0; vs < vRes.skippedComponents.length; vs++) {
      skippedComponents.push(vRes.skippedComponents[vs]);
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
      exactCurve,
    );
    if (aRes.appliedComponents > 0) appliedClips += 1;
    for (var asIdx = 0; asIdx < aRes.skippedComponents.length; asIdx++) {
      skippedComponents.push(aRes.skippedComponents[asIdx]);
    }
  }

  return {
    ok: true,
    mode: 'apply',
    appliedClips: appliedClips,
    skippedComponents: skippedComponents,
  };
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
  var opts = parsed.obj;

  try {
    var trayObj: any = opts.tray || null;
    var fileOptions: any = null;
    var fileProfileName = '';
    var fileSyntheticMap: Record<string, string> | undefined = undefined;

    var trayFilePath = trimStr(opts.trayFilePath);
    if (trayFilePath) {
      var rawText = readUtf8TextFile(trayFilePath, opts.deleteTempFile === true);
      var parsedFile = jsonParse(rawText) as Record<string, any>;
      if (!parsedFile || typeof parsedFile !== 'object') {
        return failTrayResult('INVALID_TRAY_PAYLOAD', 'Payload JSON da Tray inv\u00e1lido.');
      }
      if (parsedFile.tray && typeof parsedFile.tray === 'object') {
        trayObj = parsedFile.tray;
        fileOptions = parsedFile.options || null;
        if (parsedFile.profileName) fileProfileName = trimStr(parsedFile.profileName);
        if (parsedFile.syntheticPathsByKey && typeof parsedFile.syntheticPathsByKey === 'object') {
          fileSyntheticMap = parsedFile.syntheticPathsByKey;
        }
      } else {
        trayObj = parsedFile;
      }
    }

    if (!trayObj || !isArrayVal(trayObj.clips) || trayObj.clips.length === 0) {
      return failTrayResult('EMPTY_TRAY', 'Tray sem clipes para inserir.');
    }

    var clips = deduplicateTrayClipEntries(trayObj.clips);
    if (clips.length === 0) {
      return failTrayResult('EMPTY_TRAY', 'Tray sem clipes v\u00e1lidos para inserir.');
    }

    var proj = typeof app !== 'undefined' && app && app.project ? app.project : null;
    var seq = proj ? proj.activeSequence || null : null;
    if (!proj || !seq) {
      return failTrayResult('NO_SEQUENCE', 'Nenhuma sequ\u00eancia aberta no Premiere.');
    }

    var qeSeq = getActiveQeSeqSafe();
    var mergedOpts = sanitizeTrayOptionsObj(trayObj.defaultInsertOptions);
    if (fileOptions) mergedOpts = sanitizeTrayOptionsObj(fileOptions, mergedOpts);
    if (opts.options) mergedOpts = sanitizeTrayOptionsObj(opts.options, mergedOpts);
    if (!opts.options && (opts.action === 'apply' || opts.action === 'insert')) {
      mergedOpts.action = opts.action;
    }

    var exactCurve = Boolean(opts.exactCurve);

    if (mergedOpts.action === 'apply') {
      return applyTrayModeToSelection(seq, qeSeq, clips, exactCurve);
    }

    // Collect current selection span & track indices
    var dedupedSel = collectDeduplicatedSelection(seq);
    var selMinTicks = Infinity;
    var selMaxTicks = -Infinity;
    var selectedVideoTracks: number[] = [];
    var selectedAudioTracks: number[] = [];

    for (var s = 0; s < dedupedSel.length; s++) {
      var loc = dedupedSel[s];
      var st = readTimeTicksSafe(loc.clip.start);
      var en = readTimeTicksSafe(loc.clip.end);
      if (st !== null && st < selMinTicks) selMinTicks = st;
      if (en !== null && en > selMaxTicks) selMaxTicks = en;
      if (loc.trackType === 'audio') selectedAudioTracks.push(loc.trackIndex);
      else selectedVideoTracks.push(loc.trackIndex);
    }

    var hasSelectionSpan = isFinite(selMinTicks) && isFinite(selMaxTicks) && selMaxTicks > selMinTicks;
    var selectionSpanTicks = hasSelectionSpan ? Math.round(selMaxTicks - selMinTicks) : 0;

    var playheadTicks = 0;
    try {
      var pos = typeof seq.getPlayerPosition === 'function' ? seq.getPlayerPosition() : null;
      var pTk = readTimeTicksSafe(pos);
      if (pTk !== null && pTk >= 0) playheadTicks = Math.round(pTk);
    } catch (ePos) {}

    var anchorTicks = playheadTicks;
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
    if (!isFinite(anchorTicks) || anchorTicks < 0) anchorTicks = 0;
    anchorTicks = Math.round(anchorTicks);
    var anchorSec = anchorTicks / TRAY_TICKS_PER_SEC;

    var trimToSelection = mergedOpts.durationMode === 'trim-to-selection' && selectionSpanTicks > 0;
    var activeClips: TrayClipEntry[] = [];
    var skippedClips: string[] = [];
    var warnings: string[] = [];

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

    if (activeClips.length === 0) {
      return {
        ok: true,
        mode: 'insert',
        insertedCount: 0,
        skippedClips: skippedClips,
        warnings: warnings,
      };
    }

    var existingVideoTracks = collectTrackIntervalsSec(seq.videoTracks);
    var existingAudioTracks = collectTrackIntervalsSec(seq.audioTracks);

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
        isAudio: Boolean(ac.isAudio),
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

    if (placementPlan.neededExtraVideoTracks > 0 || placementPlan.neededExtraAudioTracks > 0) {
      ensureSequenceTracks(
        seq,
        placementPlan.neededExtraVideoTracks,
        placementPlan.neededExtraAudioTracks,
      );
      qeSeq = getActiveQeSeqSafe(qeSeq);
    }

    var profileName = trimStr(opts.profileName) || fileProfileName;
    var binSegments = profileName ? ['Trays', profileName] : ['Trays'];
    var syntheticPathsByKey = opts.syntheticPathsByKey || fileSyntheticMap;
    var seqDims = getSeqDimensions(seq);

    // Process non-audio entries before audio entries so video+audio link groups coordinate regardless of order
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

    var insertedCount = 0;
    var placedClips: any[] = [];
    var handledClipIds: string[] = [];

    for (var idx = 0; idx < orderedClips.length; idx++) {
      var entry = orderedClips[idx];
      if (indexOfStr(handledClipIds, entry.id) >= 0) {
        continue;
      }

      var timing = computeEntryTimings(entry, anchorTicks, trimToSelection, selectionSpanTicks);
      var targetStartTicks = timing.targetStartTicks;
      var targetTrack = entry.isAudio
        ? placementPlan.resolvedAudioTracks[entry.id]
        : placementPlan.resolvedVideoTracks[entry.id];
      if (typeof targetTrack !== 'number' || !isFinite(targetTrack) || targetTrack < 0) {
        targetTrack = entry.isAudio ? baseAudioTrack : baseVideoTrack;
      }

      var rawLinkedPartner =
        !entry.isAudio && entry.linkGroupId && isSafeRecordKey(entry.linkGroupId)
          ? audioByLinkGroup[entry.linkGroupId]
          : null;
      var linkedAudioPartner =
        rawLinkedPartner && indexOfStr(handledClipIds, rawLinkedPartner.id) < 0
          ? rawLinkedPartner
          : null;

      var placedClip: any = null;

      if (entry.kind === 'mogrt') {
        var mogrtPath = trimStr(entry.mogrtPath || entry.mediaPath);
        if (!mogrtPath || typeof seq.importMGT !== 'function') {
          skippedClips.push(entry.clipName || entry.id);
          warnings.push((entry.clipName || entry.id) + ': caminho de MOGRT ausente ou importMGT indispon\u00edvel.');
          continue;
        }
        var vTrForMgt = seq.videoTracks ? seq.videoTracks[targetTrack] : null;
        var prevMgtCount = vTrForMgt && vTrForMgt.clips ? colLen(vTrForMgt.clips) : 0;

        if (linkedAudioPartner) {
          var mgtAudioIdx = placementPlan.resolvedAudioTracks[linkedAudioPartner.id];
          if (typeof mgtAudioIdx !== 'number' || !isFinite(mgtAudioIdx) || mgtAudioIdx < 0) {
            mgtAudioIdx = baseAudioTrack;
          }
          var aTrForMgt = seq.audioTracks ? seq.audioTracks[mgtAudioIdx] : null;
          var prevMgtACount = aTrForMgt && aTrForMgt.clips ? colLen(aTrForMgt.clips) : 0;
          var rawLinkedMgtClip: any = null;
          try {
            rawLinkedMgtClip = seq.importMGT(mogrtPath, String(targetStartTicks), targetTrack, mgtAudioIdx);
          } catch (eMgtLinked) {
            rawLinkedMgtClip = null;
          }
          placedClip = findPlacedClipOnTrack(vTrForMgt, rawLinkedMgtClip, targetStartTicks, prevMgtCount);
          if (!placedClip) {
            skippedClips.push(entry.clipName || entry.id);
            warnings.push((entry.clipName || entry.id) + ': falha ao importar MOGRT.');
            continue;
          }
          handledClipIds.push(entry.id);
          handledClipIds.push(linkedAudioPartner.id);
          finalizePlacedTrayClip(
            seq,
            qeSeq,
            placedClip,
            entry,
            targetTrack,
            targetStartTicks,
            timing.effectiveDurationTicks,
            timing.isTrimmed,
            exactCurve,
            warnings,
          );
          insertedCount += 1;
          placedClips.push(placedClip);

          var placedMgtAudio = findLinkedPartnerOnTrack(
            placedClip,
            aTrForMgt,
            targetStartTicks,
            prevMgtACount,
            'audio',
            mgtAudioIdx,
            seq,
          );
          if (placedMgtAudio) {
            var aMgtTiming = computeEntryTimings(
              linkedAudioPartner,
              anchorTicks,
              trimToSelection,
              selectionSpanTicks,
            );
            finalizePlacedTrayClip(
              seq,
              qeSeq,
              placedMgtAudio,
              linkedAudioPartner,
              mgtAudioIdx,
              aMgtTiming.targetStartTicks,
              aMgtTiming.effectiveDurationTicks,
              aMgtTiming.isTrimmed,
              exactCurve,
              warnings,
            );
            insertedCount += 1;
            placedClips.push(placedMgtAudio);
          }
          continue;
        }

        var canTempAudio = Boolean(
          qeSeq &&
            typeof qeSeq.addTracks === 'function' &&
            typeof qeSeq.removeAudioTrack === 'function',
        );

        var rawMgtClip: any = null;
        if (canTempAudio) {
          var tempMgtAIdx = seq.audioTracks ? colLen(seq.audioTracks) : 0;
          ensureSequenceTracks(seq, 0, 1);
          try {
            rawMgtClip = seq.importMGT(mogrtPath, String(targetStartTicks), targetTrack, tempMgtAIdx);
          } catch (eMgtImp) {
            clearScratchTrackClips(seq.audioTracks ? seq.audioTracks[tempMgtAIdx] : null);
            removeTempAudioTrackSafe(tempMgtAIdx);
            rawMgtClip = null;
          }
          clearScratchTrackClips(seq.audioTracks ? seq.audioTracks[tempMgtAIdx] : null);
          removeTempAudioTrackSafe(tempMgtAIdx);
        } else {
          try {
            rawMgtClip = seq.importMGT(mogrtPath, String(targetStartTicks), targetTrack, 0);
          } catch (eMgtDirect) {
            rawMgtClip = null;
          }
        }

        placedClip = findPlacedClipOnTrack(vTrForMgt, rawMgtClip, targetStartTicks, prevMgtCount);
        if (!placedClip) {
          skippedClips.push(entry.clipName || entry.id);
          warnings.push((entry.clipName || entry.id) + ': falha ao importar MOGRT.');
          continue;
        }
        handledClipIds.push(entry.id);
        finalizePlacedTrayClip(
          seq,
          qeSeq,
          placedClip,
          entry,
          targetTrack,
          targetStartTicks,
          timing.effectiveDurationTicks,
          timing.isTrimmed,
          exactCurve,
          warnings,
        );
        insertedCount += 1;
        placedClips.push(placedClip);
        continue;
      }

      var projectItem = resolveProjectItemForEntry(
        proj,
        binSegments,
        entry,
        syntheticPathsByKey,
        seqDims,
      );
      if (!projectItem) {
        skippedClips.push(entry.clipName || entry.id);
        warnings.push((entry.clipName || entry.id) + ': item de projeto n\u00e3o encontrado ou falha ao importar.');
        continue;
      }

      applyProjectItemInOutTicks(projectItem, timing.inPointTicks, timing.outPointTicks);
      var startTimeObj = makeTimeTicks(targetStartTicks);

      // Coordinated linked A/V pair insertion in a single seq.overwriteClip call
      if (linkedAudioPartner && canCoordinateLinkedAvPair(entry, linkedAudioPartner, timing, seq)) {
        var partnerATrack = placementPlan.resolvedAudioTracks[linkedAudioPartner.id];
        if (typeof partnerATrack !== 'number' || !isFinite(partnerATrack) || partnerATrack < 0) {
          partnerATrack = baseAudioTrack;
        }
        var coordVTrack = seq.videoTracks ? seq.videoTracks[targetTrack] : null;
        var coordATrack = seq.audioTracks ? seq.audioTracks[partnerATrack] : null;
        var prevCoordVCount = coordVTrack && coordVTrack.clips ? colLen(coordVTrack.clips) : 0;
        var prevCoordACount = coordATrack && coordATrack.clips ? colLen(coordATrack.clips) : 0;

        var coordRaw = seq.overwriteClip(projectItem, startTimeObj, targetTrack, partnerATrack);
        placedClip = findPlacedClipOnTrack(coordVTrack, coordRaw, targetStartTicks, prevCoordVCount);
        if (!placedClip) {
          skippedClips.push(entry.clipName || entry.id);
          warnings.push((entry.clipName || entry.id) + ': clipe n\u00e3o localizado na trilha ap\u00f3s inser\u00e7\u00e3o.');
          continue;
        }

        handledClipIds.push(entry.id);
        handledClipIds.push(linkedAudioPartner.id);
        finalizePlacedTrayClip(
          seq,
          qeSeq,
          placedClip,
          entry,
          targetTrack,
          targetStartTicks,
          timing.effectiveDurationTicks,
          timing.isTrimmed,
          exactCurve,
          warnings,
        );
        insertedCount += 1;
        placedClips.push(placedClip);

        var placedPartnerAudio = findLinkedPartnerOnTrack(
          placedClip,
          coordATrack,
          targetStartTicks,
          prevCoordACount,
          'audio',
          partnerATrack,
          seq,
        );
        if (placedPartnerAudio) {
          var pATiming = computeEntryTimings(
            linkedAudioPartner,
            anchorTicks,
            trimToSelection,
            selectionSpanTicks,
          );
          finalizePlacedTrayClip(
            seq,
            qeSeq,
            placedPartnerAudio,
            linkedAudioPartner,
            partnerATrack,
            pATiming.targetStartTicks,
            pATiming.effectiveDurationTicks,
            pATiming.isTrimmed,
            exactCurve,
            warnings,
          );
          insertedCount += 1;
          placedClips.push(placedPartnerAudio);
        }
        continue;
      }

      // Standalone single-stream clip (or unaligned split clip)
      var tracksCol = entry.isAudio ? seq.audioTracks : seq.videoTracks;
      var trackObj = tracksCol ? tracksCol[targetTrack] : null;
      var prevTrackCount = trackObj && trackObj.clips ? colLen(trackObj.clips) : 0;
      var insertedRaw: any = null;

      var canScratchAudio = Boolean(
        !entry.isAudio &&
          typeof seq.overwriteClip === 'function' &&
          qeSeq &&
          typeof qeSeq.addTracks === 'function' &&
          typeof qeSeq.removeAudioTrack === 'function',
      );
      var canScratchVideo = Boolean(
        entry.isAudio &&
          typeof seq.overwriteClip === 'function' &&
          qeSeq &&
          typeof qeSeq.addTracks === 'function' &&
          typeof qeSeq.removeVideoTrack === 'function',
      );

      if (canScratchAudio) {
        var tempAIdx = seq.audioTracks ? colLen(seq.audioTracks) : 0;
        ensureSequenceTracks(seq, 0, 1);
        try {
          insertedRaw = seq.overwriteClip(projectItem, startTimeObj, targetTrack, tempAIdx);
        } catch (eScratchA) {
          clearScratchTrackClips(seq.audioTracks ? seq.audioTracks[tempAIdx] : null);
          removeTempAudioTrackSafe(tempAIdx);
          throw eScratchA;
        }
        clearScratchTrackClips(seq.audioTracks ? seq.audioTracks[tempAIdx] : null);
        removeTempAudioTrackSafe(tempAIdx);
      } else if (canScratchVideo) {
        var tempVIdx = seq.videoTracks ? colLen(seq.videoTracks) : 0;
        ensureSequenceTracks(seq, 1, 0);
        try {
          insertedRaw = seq.overwriteClip(projectItem, startTimeObj, tempVIdx, targetTrack);
        } catch (eScratchV) {
          clearScratchTrackClips(seq.videoTracks ? seq.videoTracks[tempVIdx] : null);
          removeTempVideoTrackSafe(tempVIdx);
          throw eScratchV;
        }
        clearScratchTrackClips(seq.videoTracks ? seq.videoTracks[tempVIdx] : null);
        removeTempVideoTrackSafe(tempVIdx);
      } else {
        var prevOppositeRefs = snapshotAllTrackClipRefs(
          entry.isAudio ? seq.videoTracks : seq.audioTracks,
        );
        if (trackObj && typeof trackObj.overwriteClip === 'function') {
          insertedRaw = trackObj.overwriteClip(projectItem, String(targetStartTicks));
        } else if (trackObj && typeof trackObj.insertClip === 'function') {
          insertedRaw = trackObj.insertClip(projectItem, String(targetStartTicks));
        } else if (typeof seq.overwriteClip === 'function') {
          insertedRaw = entry.isAudio
            ? seq.overwriteClip(projectItem, startTimeObj, 0, targetTrack)
            : seq.overwriteClip(projectItem, startTimeObj, targetTrack, 0);
        } else if (typeof seq.insertClip === 'function') {
          insertedRaw = entry.isAudio
            ? seq.insertClip(projectItem, startTimeObj, 0, targetTrack)
            : seq.insertClip(projectItem, startTimeObj, targetTrack, 0);
        }

        placedClip = findPlacedClipOnTrack(trackObj, insertedRaw, targetStartTicks, prevTrackCount);
        if (placedClip) {
          cleanupStrayOppositeMediaPartners(
            placedClip,
            entry.isAudio,
            prevOppositeRefs,
            placedClips,
            seq,
          );
        }
      }

      if (!placedClip) {
        placedClip = findPlacedClipOnTrack(trackObj, insertedRaw, targetStartTicks, prevTrackCount);
      }
      if (!placedClip) {
        skippedClips.push(entry.clipName || entry.id);
        warnings.push((entry.clipName || entry.id) + ': clipe n\u00e3o localizado na trilha ap\u00f3s inser\u00e7\u00e3o.');
        continue;
      }

      handledClipIds.push(entry.id);
      finalizePlacedTrayClip(
        seq,
        qeSeq,
        placedClip,
        entry,
        targetTrack,
        targetStartTicks,
        timing.effectiveDurationTicks,
        timing.isTrimmed,
        exactCurve,
        warnings,
      );
      insertedCount += 1;
      placedClips.push(placedClip);
    }

    if (placedClips.length > 0 && typeof seq.setSelection === 'function') {
      try {
        seq.setSelection(placedClips);
      } catch (eSel) {}
    }

    return {
      ok: true,
      mode: 'insert',
      insertedCount: insertedCount,
      skippedClips: skippedClips,
      warnings: warnings,
    };
  } catch (err) {
    var code = err && (err as any).code ? String((err as any).code) : 'INSERT_FAILED';
    var msg = err && (err as Error).message ? String((err as Error).message) : String(err);
    return failTrayResult(code, msg || 'Erro inesperado ao inserir Tray.');
  }
}
