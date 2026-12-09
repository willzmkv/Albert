import {
  applyInstalledEffectAction,
  formatTicksToTimecode,
  removeClipEffectAction,
  resolveClipTimeFrame,
  resolveSequenceTicksPerFrame,
} from './effectsHost';
import {
  colLen,
  enableQeSafe,
  ensureBinItemWithProjectReuse,
  ensureSequenceTracks,
  fileExistsAtPath,
  getSeqDimensions,
  isArrayVal,
  isSameDomClip,
  makeTimeSeconds,
  makeTimeTicks,
  parseArgObj,
  readTimeSecondsSafe,
  readTimeTicksSafe,
  removeTempAudioTrackSafe,
  trimStr,
} from './hostUtils';
import { isTrackIntervalFree, type ClipInterval } from './trackUtils';

declare var app: any;
declare var qe: any;
declare var File: any;
declare var $: any;

var VALET_TICKS_PER_SEC = 254016000000;
var TRACK_EPS_SEC = 1e-9;

export type ValetPlacementMode = 'above-selection' | 'top' | 'first-free';

export interface AnchorCompensationResult {
  anchor: [number, number];
  position: [number, number];
}

export interface StaggerClipInput {
  id: string;
  startTicks: number | string;
  endTicks?: number | string;
  trackIndex: number;
}

export interface StaggerClipPositionResult {
  id: string;
  deltaTicks: number;
  targetStartTicks: number;
}

export interface CloseGapsClipInput {
  id: string;
  startTicks: number;
  endTicks: number;
  linkGroupId?: string;
  selected?: boolean;
}

export interface CloseGapsMovementResult {
  id: string;
  trackIndex: number;
  deltaTicks: number;
  targetStartTicks: number;
}

function normalizeZero(n: number): number {
  return n === 0 ? 0 : n;
}

/**
 * Computes uniform Motion scale percentage to cover (`fitInside=false`) or
 * fit inside (`fitInside=true`) the target sequence dimensions.
 */
export function computeFillFrameScale(
  clipWidth: number,
  clipHeight: number,
  seqWidth: number,
  seqHeight: number,
  fitInside?: boolean,
): number {
  if (
    typeof clipWidth !== 'number' ||
    !isFinite(clipWidth) ||
    clipWidth <= 0 ||
    typeof clipHeight !== 'number' ||
    !isFinite(clipHeight) ||
    clipHeight <= 0 ||
    typeof seqWidth !== 'number' ||
    !isFinite(seqWidth) ||
    seqWidth <= 0 ||
    typeof seqHeight !== 'number' ||
    !isFinite(seqHeight) ||
    seqHeight <= 0
  ) {
    return 100;
  }

  var scaleX = (seqWidth / clipWidth) * 100;
  var scaleY = (seqHeight / clipHeight) * 100;
  var res = fitInside ? Math.min(scaleX, scaleY) : Math.max(scaleX, scaleY);
  if (!isFinite(res) || res <= 0) return 100;
  return res;
}

function trackIntervalFreeWithEps(clips: ClipInterval[] | undefined, startSec: number, durationSec: number): boolean {
  if (!clips || clips.length === 0) return true;
  if (durationSec <= 2 * TRACK_EPS_SEC) {
    return isTrackIntervalFree(clips, startSec, durationSec);
  }
  var endSec = startSec + durationSec;
  for (var i = 0; i < clips.length; i++) {
    var c = clips[i];
    if (!c) continue;
    if (startSec + TRACK_EPS_SEC < c.end && c.start + TRACK_EPS_SEC < endSec) {
      return false;
    }
  }
  return true;
}

/**
 * Resolves the target video track index for inserting a clip according to
 * `'above-selection'`, `'top'`, or `'first-free'` placement strategy.
 */
export function resolveValetVideoTrack(
  busyTracks: ClipInterval[][],
  startSec: number,
  durationSec: number,
  placement: ValetPlacementMode | string,
  highestSelectedTrack: number,
): number {
  var tracks = busyTracks || [];
  var safeStart = typeof startSec === 'number' && isFinite(startSec) ? startSec : 0;
  var safeDur = typeof durationSec === 'number' && isFinite(durationSec) && durationSec > 0 ? durationSec : 0.001;

  if (placement === 'top') {
    var lastBusy = -1;
    for (var tTop = 0; tTop < tracks.length; tTop++) {
      if (!trackIntervalFreeWithEps(tracks[tTop], safeStart, safeDur)) {
        lastBusy = tTop;
      }
    }
    return lastBusy >= 0 ? lastBusy + 1 : 0;
  }

  var startIdx = 0;
  if (placement === 'above-selection') {
    var safeSel = typeof highestSelectedTrack === 'number' && isFinite(highestSelectedTrack) ? Math.floor(highestSelectedTrack) : -1;
    startIdx = safeSel >= 0 ? safeSel + 1 : 0;
  }

  for (var t = startIdx; t < tracks.length; t++) {
    if (trackIntervalFreeWithEps(tracks[t], safeStart, safeDur)) {
      return t;
    }
  }
  return tracks.length;
}

/**
 * Computes compensated normalized Position and Anchor Point so changing a clip's
 * Anchor Point keeps its visual placement invariant under non-uniform scale and rotation.
 */
export function computeAnchorCompensation(
  oldAnchor: number[],
  newAnchor: number[],
  currentPos: number[],
  scalePctX: number,
  scalePctY: number,
  rotationDeg?: number,
): AnchorCompensationResult {
  var oldX = oldAnchor && isFinite(Number(oldAnchor[0])) ? Number(oldAnchor[0]) : 0.5;
  var oldY = oldAnchor && isFinite(Number(oldAnchor[1])) ? Number(oldAnchor[1]) : 0.5;
  var newX = newAnchor && isFinite(Number(newAnchor[0])) ? Number(newAnchor[0]) : 0.5;
  var newY = newAnchor && isFinite(Number(newAnchor[1])) ? Number(newAnchor[1]) : 0.5;
  var posX = currentPos && isFinite(Number(currentPos[0])) ? Number(currentPos[0]) : 0.5;
  var posY = currentPos && isFinite(Number(currentPos[1])) ? Number(currentPos[1]) : 0.5;

  var sx = (typeof scalePctX === 'number' && isFinite(scalePctX) ? scalePctX : 100) / 100;
  var sy = (typeof scalePctY === 'number' && isFinite(scalePctY) ? scalePctY : 100) / 100;
  var rotDeg = typeof rotationDeg === 'number' && isFinite(rotationDeg) ? rotationDeg : 0;

  var dx = (newX - oldX) * sx;
  var dy = (newY - oldY) * sy;

  var offX = dx;
  var offY = dy;
  if (rotDeg !== 0) {
    var rad = (rotDeg * Math.PI) / 180;
    var cosA = Math.cos(rad);
    var sinA = Math.sin(rad);
    offX = dx * cosA - dy * sinA;
    offY = dx * sinA + dy * cosA;
  }

  return {
    anchor: [normalizeZero(newX), normalizeZero(newY)],
    position: [normalizeZero(posX + offX), normalizeZero(posY + offY)],
  };
}

/**
 * Computes deterministic staircase stagger timeline positions anchored at the
 * earliest clip start and stepping by `clamp(stepFrames, 1, 120) * ticksPerFrame`.
 */
export function computeStaggerTimelinePositions(
  clips: StaggerClipInput[],
  stepFrames: number,
  ticksPerFrame: number,
): StaggerClipPositionResult[] {
  if (!clips || clips.length === 0) return [];

  var safeStepFrames = 3;
  if (typeof stepFrames === 'number' && isFinite(stepFrames)) {
    safeStepFrames = Math.max(1, Math.min(120, Math.round(stepFrames)));
  }

  var safeTpf =
    typeof ticksPerFrame === 'number' && isFinite(ticksPerFrame) && ticksPerFrame > 0
      ? ticksPerFrame
      : Math.round(VALET_TICKS_PER_SEC / 30);

  var normalized: Array<{ id: string; startTicks: number; trackIndex: number }> = [];
  for (var i = 0; i < clips.length; i++) {
    var c = clips[i];
    if (!c) continue;
    var sTicks = Number(c.startTicks);
    var trIdx = Number(c.trackIndex);
    normalized.push({
      id: String(c.id || ''),
      startTicks: isFinite(sTicks) ? sTicks : 0,
      trackIndex: isFinite(trIdx) ? trIdx : 0,
    });
  }
  if (normalized.length === 0) return [];

  normalized.sort(function (a, b) {
    if (a.startTicks !== b.startTicks) return a.startTicks - b.startTicks;
    if (a.trackIndex !== b.trackIndex) return a.trackIndex - b.trackIndex;
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
  });

  var baseStart = normalized[0].startTicks;
  var out: StaggerClipPositionResult[] = [];
  for (var k = 0; k < normalized.length; k++) {
    var targetStart = Math.round(baseStart + k * safeStepFrames * safeTpf);
    var delta = Math.round(targetStart - normalized[k].startTicks);
    out.push({
      id: normalized[k].id,
      deltaTicks: normalizeZero(delta),
      targetStartTicks: normalizeZero(targetStart),
    });
  }
  return out;
}

interface InternalGapClip {
  id: string;
  trackIndex: number;
  clipIndex: number;
  startTicks: number;
  endTicks: number;
  newStart: number;
  newEnd: number;
  linkGroupId: string;
  inScope: boolean;
  groupKey: string;
}

/**
 * Computes leftward gap-closing movements per clip across tracks, grouping by
 * `linkGroupId` when present so linked A/V clips stay synced and shift by the
 * smallest valid leftward gap across their linked tracks. Returns only clips
 * with non-zero leftward shifts (`deltaTicks < 0`).
 */
export function computeCloseGapsMovements(
  tracksClips: CloseGapsClipInput[][],
  scopeSelectionOnly: boolean,
  selectionStartTicks?: number,
  selectionEndTicks?: number,
): CloseGapsMovementResult[] {
  if (!tracksClips || tracksClips.length === 0) return [];

  var hasExplicitSelectionFlags = false;
  for (var tChk = 0; tChk < tracksClips.length; tChk++) {
    var listChk = tracksClips[tChk] || [];
    for (var cChk = 0; cChk < listChk.length; cChk++) {
      if (listChk[cChk] && typeof listChk[cChk].selected === 'boolean') {
        hasExplicitSelectionFlags = true;
        break;
      }
    }
    if (hasExplicitSelectionFlags) break;
  }

  var hasRange =
    typeof selectionStartTicks === 'number' &&
    isFinite(selectionStartTicks) &&
    typeof selectionEndTicks === 'number' &&
    isFinite(selectionEndTicks) &&
    selectionEndTicks > selectionStartTicks;

  var parsedTracks: InternalGapClip[][] = [];
  var minInScopeStart = Infinity;

  for (var t = 0; t < tracksClips.length; t++) {
    var rawTrack = tracksClips[t] || [];
    var items: InternalGapClip[] = [];
    for (var i = 0; i < rawTrack.length; i++) {
      var rc = rawTrack[i];
      if (!rc) continue;
      var st = Number(rc.startTicks);
      var en = Number(rc.endTicks);
      if (!isFinite(st)) st = 0;
      if (!isFinite(en) || en < st) en = st;

      var inScope = true;
      if (scopeSelectionOnly) {
        if (hasExplicitSelectionFlags) {
          inScope = rc.selected === true;
        } else if (hasRange) {
          inScope =
            st >= (selectionStartTicks as number) - 100 &&
            en <= (selectionEndTicks as number) + 100;
        }
      }

      if (inScope && st < minInScopeStart) {
        minInScopeStart = st;
      }

      items.push({
        id: String(rc.id || ''),
        trackIndex: t,
        clipIndex: i,
        startTicks: st,
        endTicks: en,
        newStart: st,
        newEnd: en,
        linkGroupId: rc.linkGroupId ? String(rc.linkGroupId) : '',
        inScope: inScope,
        groupKey: '',
      });
    }

    items.sort(function (a, b) {
      if (a.startTicks !== b.startTicks) return a.startTicks - b.startTicks;
      if (a.endTicks !== b.endTicks) return a.endTicks - b.endTicks;
      if (a.id < b.id) return -1;
      if (a.id > b.id) return 1;
      return 0;
    });

    for (var j = 0; j < items.length; j++) {
      items[j].clipIndex = j;
      if (items[j].inScope && items[j].linkGroupId) {
        items[j].groupKey = 'link:' + items[j].linkGroupId;
      } else {
        items[j].groupKey = 'single:' + t + ':' + j;
      }
    }
    parsedTracks.push(items);
  }

  var globalFloor = 0;
  if (scopeSelectionOnly) {
    if (typeof selectionStartTicks === 'number' && isFinite(selectionStartTicks)) {
      globalFloor = selectionStartTicks;
    } else if (isFinite(minInScopeStart)) {
      globalFloor = minInScopeStart;
    }
  }

  // Group all in-scope clips by groupKey
  var groupKeys: string[] = [];
  var groupClips: Record<string, InternalGapClip[]> = {};
  var groupMinStart: Record<string, number> = {};
  var groupProcessed: Record<string, boolean> = {};

  for (var gt = 0; gt < parsedTracks.length; gt++) {
    var gTrack = parsedTracks[gt];
    for (var gi = 0; gi < gTrack.length; gi++) {
      var clip = gTrack[gi];
      if (!clip.inScope) continue;
      if (!groupClips[clip.groupKey]) {
        groupClips[clip.groupKey] = [];
        groupKeys.push(clip.groupKey);
        groupMinStart[clip.groupKey] = clip.startTicks;
      }
      groupClips[clip.groupKey].push(clip);
      if (clip.startTicks < groupMinStart[clip.groupKey]) {
        groupMinStart[clip.groupKey] = clip.startTicks;
      }
    }
  }

  if (groupKeys.length === 0) return [];

  function findPrecedingOtherClip(c: InternalGapClip): InternalGapClip | null {
    var tr = parsedTracks[c.trackIndex];
    for (var k = c.clipIndex - 1; k >= 0; k--) {
      if (tr[k].groupKey !== c.groupKey) {
        return tr[k];
      }
    }
    return null;
  }

  // Dependency-respecting order: process groups whose in-scope track predecessors are all processed
  var remainingCount = groupKeys.length;
  var movements: CloseGapsMovementResult[] = [];

  while (remainingCount > 0) {
    var readyKey: string | null = null;
    var bestReadyStart = Infinity;
    var fallbackKey: string | null = null;
    var bestFallbackStart = Infinity;

    for (var gIdx = 0; gIdx < groupKeys.length; gIdx++) {
      var key = groupKeys[gIdx];
      if (groupProcessed[key]) continue;

      var minS = groupMinStart[key];
      if (minS < bestFallbackStart) {
        bestFallbackStart = minS;
        fallbackKey = key;
      }

      var members = groupClips[key];
      var isReady = true;
      for (var m = 0; m < members.length; m++) {
        var prev = findPrecedingOtherClip(members[m]);
        if (prev && prev.inScope && !groupProcessed[prev.groupKey]) {
          isReady = false;
          break;
        }
      }

      if (isReady && minS < bestReadyStart) {
        bestReadyStart = minS;
        readyKey = key;
      }
    }

    var nextKey = readyKey !== null ? readyKey : fallbackKey;
    if (!nextKey) break;

    groupProcessed[nextKey] = true;
    remainingCount--;

    var curMembers = groupClips[nextKey];
    var minShift = Infinity;

    for (var cm = 0; cm < curMembers.length; cm++) {
      var mem = curMembers[cm];
      var prevClip = findPrecedingOtherClip(mem);
      var boundary = globalFloor;
      if (prevClip) {
        boundary = scopeSelectionOnly ? Math.max(globalFloor, prevClip.newEnd) : prevClip.newEnd;
      }
      var avail = mem.startTicks - boundary;
      if (avail < 0) avail = 0;
      if (avail < minShift) {
        minShift = avail;
      }
    }

    if (!isFinite(minShift) || minShift <= 0) {
      minShift = 0;
    }

    var deltaTicks = minShift > 0 ? -Math.round(minShift) : 0;
    for (var um = 0; um < curMembers.length; um++) {
      var uClip = curMembers[um];
      uClip.newStart = Math.round(uClip.startTicks + deltaTicks);
      uClip.newEnd = Math.round(uClip.endTicks + deltaTicks);
      if (deltaTicks < 0) {
        movements.push({
          id: uClip.id,
          trackIndex: uClip.trackIndex,
          deltaTicks: normalizeZero(deltaTicks),
          targetStartTicks: normalizeZero(uClip.newStart),
        });
      }
    }
  }

  movements.sort(function (a, b) {
    if (a.trackIndex !== b.trackIndex) return a.trackIndex - b.trackIndex;
    if (a.targetStartTicks !== b.targetStartTicks) return a.targetStartTicks - b.targetStartTicks;
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
  });

  return movements;
}

/**
 * Reads active project & sequence metadata, playhead position, and selection
 * counts cleanly for Valet and Tray coordination.
 */
export function getSequenceSnapshotInfoAction(): Record<string, unknown> {
  var proj = typeof app !== 'undefined' && app && app.project ? app.project : null;
  if (!proj) {
    return {
      hasProject: false,
      hasSequence: false,
      sequenceID: null,
      sequenceName: null,
      width: 1920,
      height: 1080,
      frameRate: 30,
      pixelAspectNum: 1,
      pixelAspectDen: 1,
      projectPath: null,
      playheadTicks: '0',
      playheadSeconds: 0,
      hasSelection: false,
      selectedCount: 0,
    };
  }

  var projectPath = proj.path ? String(proj.path) : null;
  var seq = proj.activeSequence || null;
  if (!seq) {
    return {
      hasProject: true,
      hasSequence: false,
      sequenceID: null,
      sequenceName: null,
      width: 1920,
      height: 1080,
      frameRate: 30,
      pixelAspectNum: 1,
      pixelAspectDen: 1,
      projectPath: projectPath,
      playheadTicks: '0',
      playheadSeconds: 0,
      hasSelection: false,
      selectedCount: 0,
    };
  }

  var dims = getSeqDimensions(seq);
  var tpf = resolveSequenceTicksPerFrame(seq);
  var rawFps = tpf > 0 ? VALET_TICKS_PER_SEC / tpf : 30;
  var frameRate = Math.round(rawFps * 1000) / 1000;

  var parNum = 1;
  var parDen = 1;
  try {
    var st = typeof seq.getSettings === 'function' ? seq.getSettings() : null;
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
      var ratioMatch = /^(\d+(?:\.\d+)?)\s*[:\/,]\s*(\d+(?:\.\d+)?)$/.exec(parStr);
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

  var playheadTicks = '0';
  var playheadSeconds = 0;
  try {
    var pos = typeof seq.getPlayerPosition === 'function' ? seq.getPlayerPosition() : null;
    if (pos) {
      var tk = readTimeTicksSafe(pos);
      var sc = readTimeSecondsSafe(pos);
      if (tk !== null) playheadTicks = String(Math.round(tk));
      if (sc !== null) playheadSeconds = sc;
    }
  } catch (ePos) {}

  var selectedCount = 0;
  try {
    var sel = typeof seq.getSelection === 'function' ? seq.getSelection() || [] : [];
    selectedCount = colLen(sel);
  } catch (eSel) {}

  return {
    hasProject: true,
    hasSequence: true,
    sequenceID: seq.sequenceID ? String(seq.sequenceID) : null,
    sequenceName: seq.name ? String(seq.name) : null,
    width: dims.width,
    height: dims.height,
    frameRate: frameRate,
    pixelAspectNum: parNum,
    pixelAspectDen: parDen,
    projectPath: projectPath,
    playheadTicks: playheadTicks,
    playheadSeconds: playheadSeconds,
    hasSelection: selectedCount > 0,
    selectedCount: selectedCount,
  };
}

function failResult(toolId: string, code: string, message: string): Record<string, unknown> {
  return {
    ok: false,
    toolId: toolId,
    code: code,
    message: message,
  };
}

function collectVideoTrackIntervals(seq: any): ClipInterval[][] {
  var result: ClipInterval[][] = [];
  if (!seq || !seq.videoTracks) return result;
  var count = colLen(seq.videoTracks);
  for (var v = 0; v < count; v++) {
    var tr = seq.videoTracks[v];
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

function indexOfDomClip(list: any[], clip: any): number {
  if (!list || !clip) return -1;
  for (var i = 0; i < list.length; i++) {
    if (isSameDomClip(list[i], clip)) return i;
  }
  return -1;
}

function isSameSequence(a: any, b: any): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  var idA = a.sequenceID ? String(a.sequenceID) : '';
  var idB = b.sequenceID ? String(b.sequenceID) : '';
  if (idA && idB) return idA === idB;
  return false;
}

function findTrackClipMatch(tracksObj: any, clip: any): { trackIndex: number; clip: any } | null {
  if (!tracksObj || !clip) return null;
  var tCount = colLen(tracksObj);
  for (var t = 0; t < tCount; t++) {
    var tr = tracksObj[t];
    if (!tr || !tr.clips) continue;
    var cCount = colLen(tr.clips);
    for (var c = 0; c < cCount; c++) {
      var cand = tr.clips[c];
      if (isSameDomClip(cand, clip)) {
        return { trackIndex: t, clip: cand };
      }
    }
  }
  return null;
}

function findTrackClipIndex(tracksObj: any, clip: any): number {
  var match = findTrackClipMatch(tracksObj, clip);
  return match ? match.trackIndex : -1;
}

function resolveValetSpanAndVideoTrack(
  seq: any,
  placement: ValetPlacementMode | string,
  defaultDurationSec: number,
  fixedStartSec?: number,
  fixedDurationSec?: number,
): { startSec: number; durationSec: number; targetTrack: number } {
  var selInfo = getSelectionSpanAndHighestTrack(seq);
  var startSec: number;
  if (typeof fixedStartSec === 'number' && isFinite(fixedStartSec)) {
    startSec = fixedStartSec;
  } else {
    startSec = selInfo.hasSpan ? selInfo.startSec : getPlayheadSeconds(seq);
  }

  var durationSec: number;
  if (typeof fixedDurationSec === 'number' && isFinite(fixedDurationSec) && fixedDurationSec > 0) {
    durationSec = fixedDurationSec;
  } else {
    durationSec = selInfo.hasSpan ? selInfo.durationSec : defaultDurationSec;
  }

  var busy = collectVideoTrackIntervals(seq);
  var targetTrack = resolveValetVideoTrack(busy, startSec, durationSec, placement, selInfo.highestVideoTrack);
  return {
    startSec: startSec,
    durationSec: durationSec,
    targetTrack: targetTrack,
  };
}

function restoreActiveSequence(project: any, seq: any): void {
  if (!project || !seq || project.activeSequence === seq) return;
  try {
    project.activeSequence = seq;
  } catch (eAct) {}
  if (typeof project.openSequence === 'function' && seq.sequenceID && project.activeSequence !== seq) {
    try {
      project.openSequence(String(seq.sequenceID));
    } catch (eOpen) {}
  }
}

function getSelectedVideoClipsWithTracks(seq: any): Array<{ clip: any; trackIndex: number }> {
  var out: Array<{ clip: any; trackIndex: number }> = [];
  if (!seq || typeof seq.getSelection !== 'function') return out;
  var sel = seq.getSelection() || [];
  var selLen = colLen(sel);
  if (selLen === 0) return out;

  var vTracks = seq.videoTracks;
  var seenClips: any[] = [];

  for (var s = 0; s < selLen; s++) {
    var sClip = sel[s];
    if (!sClip) continue;
    var mType = String(sClip.mediaType || '').toLowerCase();
    if (mType === 'audio') continue;

    var vMatch = findTrackClipMatch(vTracks, sClip);
    var foundTrackIdx = vMatch ? vMatch.trackIndex : -1;
    var resolvedClip = vMatch && vMatch.clip ? vMatch.clip : sClip;

    if (foundTrackIdx < 0 && mType === '') {
      // Check if it lives on an audio track; if so skip it
      if (findTrackClipIndex(seq.audioTracks, sClip) >= 0) {
        continue;
      }
    }

    if (indexOfDomClip(seenClips, resolvedClip) < 0) {
      seenClips.push(resolvedClip);
      out.push({ clip: resolvedClip, trackIndex: foundTrackIdx >= 0 ? foundTrackIdx : 0 });
    }
  }

  return out;
}

function getSelectionSpanAndHighestTrack(seq: any): {
  hasSpan: boolean;
  startSec: number;
  durationSec: number;
  highestVideoTrack: number;
} {
  var sel = seq && typeof seq.getSelection === 'function' ? seq.getSelection() || [] : [];
  var selLen = colLen(sel);
  var minStart = Infinity;
  var maxEnd = -Infinity;
  for (var i = 0; i < selLen; i++) {
    var cl = sel[i];
    if (!cl) continue;
    var s = readTimeSecondsSafe(cl.start);
    var e = readTimeSecondsSafe(cl.end);
    if (s !== null && s < minStart) minStart = s;
    if (e !== null && e > maxEnd) maxEnd = e;
  }

  var vMatches = getSelectedVideoClipsWithTracks(seq);
  var highestTrack = -1;
  for (var v = 0; v < vMatches.length; v++) {
    if (vMatches[v].trackIndex > highestTrack) {
      highestTrack = vMatches[v].trackIndex;
    }
  }

  var hasSpan = isFinite(minStart) && isFinite(maxEnd) && maxEnd > minStart;
  return {
    hasSpan: hasSpan,
    startSec: hasSpan ? minStart : 0,
    durationSec: hasSpan ? maxEnd - minStart : 0,
    highestVideoTrack: highestTrack,
  };
}

function ensureImportedBinItem(
  project: any,
  binPath: string[],
  filePath: string,
  nameHint?: string,
  extraOpts?: {
    expectedSyntheticKind?: string;
    expectedWidth?: number;
    expectedHeight?: number;
    expectedColorHex?: string;
    expectedMediaPath?: string;
    strictSyntheticNameHint?: boolean;
    errorOut?: { code?: string; message?: string };
  },
): any {
  return ensureBinItemWithProjectReuse(project, binPath, filePath, {
    searchProjectRoot: true,
    allowBinFallback: true,
    nameHint: nameHint,
    strictSyntheticNameHint: extraOpts && typeof extraOpts.strictSyntheticNameHint === 'boolean'
      ? extraOpts.strictSyntheticNameHint
      : false,
    expectedSyntheticKind: extraOpts ? extraOpts.expectedSyntheticKind : undefined,
    expectedWidth: extraOpts ? extraOpts.expectedWidth : undefined,
    expectedHeight: extraOpts ? extraOpts.expectedHeight : undefined,
    expectedColorHex: extraOpts ? extraOpts.expectedColorHex : undefined,
    expectedMediaPath: extraOpts ? extraOpts.expectedMediaPath : undefined,
    errorOut: extraOpts ? extraOpts.errorOut : undefined
  });
}

function insertVideoItemAtSpan(
  seq: any,
  item: any,
  startSec: number,
  durationSec: number,
  targetTrack: number,
): any {
  var existingTracks = seq && seq.videoTracks ? colLen(seq.videoTracks) : 0;
  if (targetTrack >= existingTracks) {
    ensureSequenceTracks(seq, targetTrack + 1 - existingTracks, 0);
  }

  var startTicks = Math.round(startSec * VALET_TICKS_PER_SEC);
  var durationTicks = Math.max(1, Math.round(durationSec * VALET_TICKS_PER_SEC));
  var durationTicksStr = String(durationTicks);
  var endTicks = startTicks + durationTicks;

  var savedOrigInOut: { hadIn: boolean; inTicks: string; hadOut: boolean; outTicks: string } = {
    hadIn: false,
    inTicks: '',
    hadOut: false,
    outTicks: ''
  };
  try {
    if (typeof item.getInPoint === 'function') {
      var gIn = item.getInPoint(4);
      var gInTk = readTimeTicksSafe(gIn);
      if (gInTk !== null && gInTk >= 0) {
        savedOrigInOut.hadIn = true;
        savedOrigInOut.inTicks = String(Math.round(gInTk));
      }
    }
    if (typeof item.getOutPoint === 'function') {
      var gOut = item.getOutPoint(4);
      var gOutTk = readTimeTicksSafe(gOut);
      if (gOutTk !== null && gOutTk > 0) {
        savedOrigInOut.hadOut = true;
        savedOrigInOut.outTicks = String(Math.round(gOutTk));
      }
    }
  } catch (eReadIo) {}

  try {
    if (typeof item.clearInPoint === 'function') item.clearInPoint();
    if (typeof item.clearOutPoint === 'function') item.clearOutPoint();
  } catch (eClr) {}
  try {
    if (typeof item.setInPoint === 'function') item.setInPoint('0', 4);
    if (typeof item.setOutPoint === 'function') item.setOutPoint(durationTicksStr, 4);
  } catch (eTrim) {}

  var startTime = makeTimeTicks(startTicks);
  var endTime = makeTimeTicks(endTicks);
  var track = seq.videoTracks ? seq.videoTracks[targetTrack] : null;
  var prevCount = track && track.clips ? colLen(track.clips) : 0;

  var inserted: any = null;
  var insertErr: any = null;
  try {
    if (track && typeof track.overwriteClip === 'function') {
      inserted = track.overwriteClip(item, String(startTicks));
    } else if (typeof seq.overwriteClip === 'function') {
      inserted = seq.overwriteClip(item, startTime, targetTrack, 0);
    } else if (track && typeof track.insertClip === 'function') {
      inserted = track.insertClip(item, String(startTicks));
    } else if (typeof seq.insertClip === 'function') {
      inserted = seq.insertClip(item, startTime, targetTrack, 0);
    }
  } catch (eIns) {
    insertErr = eIns;
  }

  try {
    if (typeof item.clearInPoint === 'function') item.clearInPoint();
    if (typeof item.clearOutPoint === 'function') item.clearOutPoint();
    if (savedOrigInOut.hadIn && typeof item.setInPoint === 'function') {
      item.setInPoint(savedOrigInOut.inTicks, 4);
    }
    if (savedOrigInOut.hadOut && typeof item.setOutPoint === 'function') {
      item.setOutPoint(savedOrigInOut.outTicks, 4);
    }
  } catch (eRestIo) {}
  if (insertErr) throw insertErr;

  var placedClip: any = inserted && typeof inserted === 'object' ? inserted : null;
  if (!placedClip) {
    placedClip = findPlacedClipNearTicks(track, startTicks, prevCount);
  }

  if (placedClip) {
    try {
      placedClip.end = endTime;
    } catch (eEnd) {}
  }
  return placedClip;
}

function fixMogrtScaleIfNeeded(clip: any): void {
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

function ensureFolderForFile(targetFilePath: string): void {
  try {
    if (typeof File === 'undefined') return;
    var f = new File(targetFilePath);
    if (f && f.parent && !f.parent.exists) {
      f.parent.create();
    }
  } catch (eDir) {}
}

/** Premiere on Windows rejects forward slashes in exportFramePNG ("Unknown error exception"); it wants backslashes. */
function toNativeExportPath(p: string): string {
  var isWindows = typeof $ !== 'undefined' && $ && typeof $.os === 'string' && $.os.indexOf('Windows') >= 0;
  return isWindows ? p.replace(/\//g, '\\') : p;
}

function exportFramePngAtTimecode(qeSeq: any, tc: string, outputPath: string): boolean {
  var baseNoPng = toNativeExportPath(outputPath.replace(/\.png$/i, ''));
  var exportedOk = false;
  try {
    var expRet1 = qeSeq.exportFramePNG(tc, baseNoPng);
    exportedOk = typeof File === 'undefined' ? expRet1 !== false : finalizeExportedPng(outputPath, baseNoPng + '.png');
  } catch (eExp1) {}

  if (!exportedOk) {
    try {
      var expRet2 = qeSeq.exportFramePNG(tc, toNativeExportPath(outputPath));
      exportedOk = typeof File === 'undefined' ? expRet2 !== false : finalizeExportedPng(outputPath, outputPath + '.png');
    } catch (eExp2) {}
  }

  return exportedOk;
}

/**
 * Exports `count` PNG frames spread evenly across [startTicks, endTicks] of the active sequence, without moving the
 * playhead. Used to build the animated preview of a saved transition (what the whole sequence shows at those times).
 */
export function exportFramesAcrossRangeAction(rawOpts: unknown): Record<string, unknown> {
  var parsed = parseArgObj(rawOpts);
  if (!parsed.ok) {
    return { ok: false, errorCode: 'INVALID_ARGS', message: 'Argumentos JSON inv\u00e1lidos.' };
  }
  var opts = parsed.obj;
  var dir = trimStr(opts.dir).replace(/\\/g, '/').replace(/\/+$/, '');
  var prefix = trimStr(opts.prefix) || 'f';
  var startTicks = Number(opts.startTicks);
  var endTicks = Number(opts.endTicks);
  var rawCount = Number(opts.count);
  var count = Math.max(2, Math.min(24, isFinite(rawCount) ? Math.round(rawCount) : 12));
  if (!dir || !isFinite(startTicks) || !isFinite(endTicks) || endTicks <= startTicks) {
    return { ok: false, errorCode: 'INVALID_RANGE', message: 'Trecho ou pasta de sa\u00edda inv\u00e1lidos.' };
  }

  var proj = typeof app !== 'undefined' && app && app.project ? app.project : null;
  var seq = proj ? proj.activeSequence || null : null;
  if (!seq) {
    return { ok: false, errorCode: 'NO_SEQUENCE', message: 'Nenhuma sequ\u00eancia ativa.' };
  }
  enableQeSafe();
  var qeSeq = typeof qe !== 'undefined' && qe && qe.project ? qe.project.getActiveSequence() : null;
  if (!qeSeq || typeof qeSeq.exportFramePNG !== 'function') {
    return { ok: false, errorCode: 'QE_UNAVAILABLE', message: 'QE exportFramePNG indispon\u00edvel no Premiere.' };
  }

  var frames: string[] = [];
  for (var i = 0; i < count; i++) {
    var ticks = Math.round(startTicks + ((endTicks - startTicks) * (i + 0.5)) / count);
    var tc = formatTicksToTimecode(seq, ticks, true);
    var index = i < 10 ? '0' + String(i) : String(i);
    var outputPath = dir + '/' + prefix + index + '.png';
    ensureFolderForFile(outputPath);
    if (exportFramePngAtTimecode(qeSeq, tc, outputPath)) frames.push(outputPath);
  }
  var dims = getSeqDimensions(seq);
  return {
    ok: frames.length > 0,
    frames: frames,
    requested: count,
    width: dims.width,
    height: dims.height,
  };
}

export function captureSequenceFramePreviewAction(rawOpts: unknown): Record<string, unknown> {
  var parsed = parseArgObj(rawOpts);
  if (!parsed.ok) {
    return {
      ok: false,
      errorCode: 'INVALID_ARGS',
      message: 'Argumentos JSON inv\u00e1lidos.',
    };
  }

  var opts = parsed.obj;
  var outputPath = trimStr(opts.outputPath);
  if (!outputPath) {
    return {
      ok: false,
      errorCode: 'MISSING_OUTPUT_PATH',
      message: 'Caminho de sa\u00edda do frame PNG n\u00e3o informado.',
    };
  }

  var proj = typeof app !== 'undefined' && app && app.project ? app.project : null;
  var seq = proj ? proj.activeSequence || null : null;
  if (!proj || !seq) {
    return {
      ok: false,
      errorCode: 'NO_SEQUENCE',
      message: 'Nenhuma sequ\u00eancia aberta no Premiere Pro.',
    };
  }

  var parsedStep = typeof opts.stepFrames === 'number' ? opts.stepFrames : Number(opts.stepFrames);
  var rawStep = isFinite(parsedStep) ? Math.round(parsedStep) : 0;
  var stepFrames = Math.max(-600, Math.min(600, rawStep));
  if (stepFrames !== 0 && typeof seq.setPlayerPosition === 'function') {
    try {
      var pos = typeof seq.getPlayerPosition === 'function' ? seq.getPlayerPosition() : null;
      var curTicks = pos ? readTimeTicksSafe(pos) : null;
      var tpf = resolveSequenceTicksPerFrame(seq);
      var baseTicks =
        curTicks !== null ? curTicks : Math.round(getPlayheadSeconds(seq) * VALET_TICKS_PER_SEC);
      var nextTicks = Math.max(0, Math.round(baseTicks + stepFrames * tpf));
      seq.setPlayerPosition(String(nextTicks));
    } catch (eStep) {}
  }

  enableQeSafe();
  var qeSeq = typeof qe !== 'undefined' && qe && qe.project ? qe.project.getActiveSequence() : null;
  if (!qeSeq || typeof qeSeq.exportFramePNG !== 'function') {
    return {
      ok: false,
      errorCode: 'QE_UNAVAILABLE',
      message: 'QE exportFramePNG indispon\u00edvel no Premiere.',
    };
  }

  ensureFolderForFile(outputPath);
  var finalTicks: number | null = null;
  try {
    var finalPos = typeof seq.getPlayerPosition === 'function' ? seq.getPlayerPosition() : null;
    if (finalPos) finalTicks = readTimeTicksSafe(finalPos);
  } catch (eFinalPos) {}
  var fallbackSec = getPlayheadSeconds(seq);
  var computedTc = formatTicksToTimecode(
    seq,
    finalTicks !== null ? finalTicks : Math.round(fallbackSec * VALET_TICKS_PER_SEC),
    true,
  );
  var tc =
    stepFrames === 0 && qeSeq.CTI && qeSeq.CTI.timecode
      ? String(qeSeq.CTI.timecode)
      : computedTc;

  var exportedOk = exportFramePngAtTimecode(qeSeq, tc, outputPath);
  if (!exportedOk) {
    return {
      ok: false,
      errorCode: 'EXPORT_FRAME_FAILED',
      message: 'Falha ao capturar frame PNG na agulha.',
    };
  }

  var dims = getSeqDimensions(seq);
  return {
    ok: true,
    outputPath: outputPath,
    width: dims.width,
    height: dims.height,
    timecode: tc,
  };
}

function finalizeExportedPng(expectedPath: string, altPngPath: string): boolean {
  if (typeof File === 'undefined') return true;
  try {
    var expectedFile = new File(expectedPath);
    if (expectedFile.exists && expectedFile.length > 0) {
      return true;
    }
    var doubledFile = new File(altPngPath);
    if (doubledFile.exists && doubledFile.length > 0) {
      try {
        if (expectedFile.exists && typeof expectedFile['remove'] === 'function') {
          expectedFile['remove']();
        }
      } catch (eRm) {}
      if (typeof doubledFile.copy === 'function' && doubledFile.copy(expectedPath)) {
        try {
          if (typeof doubledFile['remove'] === 'function') doubledFile['remove']();
        } catch (eDel) {}
        return Boolean(new File(expectedPath).exists);
      }
      return true;
    }
  } catch (eFile) {}
  return false;
}

function resolveAnchorCornerTarget(opts: Record<string, any>): [number, number] {
  var rawPt = opts.anchorPoint || opts.anchorCorner;
  if (isArrayVal(rawPt) && rawPt.length >= 2) {
    var px = Number(rawPt[0]);
    var py = Number(rawPt[1]);
    if (isFinite(px) && isFinite(py)) return [px, py];
  }
  var key = trimStr(opts.anchorCorner).toLowerCase();
  if (key === 'top-left') return [0, 0];
  if (key === 'top-center' || key === 'top') return [0.5, 0];
  if (key === 'top-right') return [1, 0];
  if (key === 'center-left' || key === 'left') return [0, 0.5];
  if (key === 'center-right' || key === 'right') return [1, 0.5];
  if (key === 'bottom-left') return [0, 1];
  if (key === 'bottom-center' || key === 'bottom') return [0.5, 1];
  if (key === 'bottom-right') return [1, 1];
  return [0.5, 0.5];
}

function readClipPixelDimensions(
  clip: any,
  seqWidth: number,
  seqHeight: number,
): { width: number; height: number } {
  var pi = clip ? clip.projectItem : null;

  // 1. Check getFootageInterpretation()
  if (pi && typeof pi.getFootageInterpretation === 'function') {
    try {
      var interp = pi.getFootageInterpretation();
      if (interp) {
        var iw = Number(interp.width || interp.frameSizeHorizontal || 0);
        var ih = Number(interp.height || interp.frameSizeVertical || 0);
        if (isFinite(iw) && iw > 0 && isFinite(ih) && ih > 0) {
          return { width: iw, height: ih };
        }
      }
    } catch (eInterp) {}
  }

  // 2. Direct properties on projectItem
  if (pi) {
    var pw = Number(pi.width || pi.frameSizeHorizontal || 0);
    var ph = Number(pi.height || pi.frameSizeVertical || 0);
    if (isFinite(pw) && pw > 0 && isFinite(ph) && ph > 0) {
      return { width: pw, height: ph };
    }
  }

  // 3. Project metadata / XMP metadata
  if (pi && typeof pi.getProjectMetadata === 'function') {
    try {
      var meta = String(pi.getProjectMetadata() || '');
      var videoInfoMatch = /VideoInfo[^>]*>([^<]*)</i.exec(meta);
      var searchText = videoInfoMatch ? videoInfoMatch[1] : meta;
      var dimMatch = /(\d+)\s*[xX]\s*(\d+)/.exec(searchText);
      if (dimMatch) {
        var mw = Number(dimMatch[1]);
        var mh = Number(dimMatch[2]);
        if (isFinite(mw) && mw > 0 && isFinite(mh) && mh > 0) {
          return { width: mw, height: mh };
        }
      }
    } catch (eMeta) {}
  }

  if (pi && typeof pi.getXMPMetadata === 'function') {
    try {
      var xmp = String(pi.getXMPMetadata() || '');
      var xwMatch = /tiff:ImageWidth[^>]*>(\d+)</i.exec(xmp) || /exif:PixelXDimension[^>]*>(\d+)</i.exec(xmp);
      var xhMatch = /tiff:ImageLength[^>]*>(\d+)</i.exec(xmp) || /exif:PixelYDimension[^>]*>(\d+)</i.exec(xmp);
      if (xwMatch && xhMatch) {
        var xw = Number(xwMatch[1]);
        var xh = Number(xhMatch[1]);
        if (isFinite(xw) && xw > 0 && isFinite(xh) && xh > 0) {
          return { width: xw, height: xh };
        }
      }
    } catch (eXmp) {}
  }

  // 4. Direct properties on clip
  if (clip) {
    var cw = Number(clip.width || clip.videoWidth || 0);
    var ch = Number(clip.height || clip.videoHeight || 0);
    if (isFinite(cw) && cw > 0 && isFinite(ch) && ch > 0) {
      return { width: cw, height: ch };
    }
  }

  return { width: seqWidth, height: seqHeight };
}

function findMotionComponent(clip: any): any {
  if (!clip || !clip.components) return null;
  var count = colLen(clip.components);
  for (var i = 0; i < count; i++) {
    var comp = clip.components[i];
    if (!comp) continue;
    var m = String(comp.matchName || '');
    var d = String(comp.displayName || '').toLowerCase();
    if (m === 'AE.ADBE Motion' || d === 'motion' || d === 'movimento') {
      return comp;
    }
  }
  return null;
}

function findPropByIdxOrNames(comp: any, idx: number, names: string[]): any {
  if (!comp || !comp.properties) return null;
  var count = colLen(comp.properties);
  if (idx >= 0 && idx < count && comp.properties[idx]) {
    return comp.properties[idx];
  }
  for (var i = 0; i < count; i++) {
    var pr = comp.properties[i];
    if (!pr) continue;
    var dn = String(pr.displayName || '').toLowerCase();
    for (var n = 0; n < names.length; n++) {
      if (dn === names[n]) return pr;
    }
  }
  return null;
}

function readPoint2DValue(prop: any, fallback: [number, number]): [number, number] {
  if (!prop) return fallback;
  try {
    var v = typeof prop.getValue === 'function' ? prop.getValue() : null;
    if (isArrayVal(v) && v.length >= 2) {
      var x = Number(v[0]);
      var y = Number(v[1]);
      if (isFinite(x) && isFinite(y)) return [x, y];
    }
  } catch (ePt) {}
  return fallback;
}

function readScalarNumberValue(prop: any, fallback: number): number {
  if (!prop) return fallback;
  try {
    var v = typeof prop.getValue === 'function' ? prop.getValue() : null;
    if (typeof v === 'number' && isFinite(v)) return v;
  } catch (eNum) {}
  return fallback;
}

function writePropValueOrKeyAtPlayhead(seq: any, clip: any, prop: any, val: unknown): void {
  if (!prop) return;
  var isTV = false;
  try {
    isTV = typeof prop.isTimeVarying === 'function' ? Boolean(prop.isTimeVarying()) : false;
  } catch (eTv) {}

  if (isTV && typeof prop.addKey === 'function' && typeof prop.setValueAtKey === 'function') {
    var frame = resolveClipTimeFrame(seq, clip);
    var posTicks = frame.srcInTicks;
    try {
      var pos = typeof seq.getPlayerPosition === 'function' ? seq.getPlayerPosition() : null;
      var pTk = readTimeTicksSafe(pos);
      if (pTk !== null) {
        posTicks = frame.srcInTicks + (pTk - frame.seqStartTicks);
        if (posTicks < frame.srcInTicks) posTicks = frame.srcInTicks;
        if (frame.srcOutTicks >= frame.srcInTicks && posTicks > frame.srcOutTicks) {
          posTicks = frame.srcOutTicks;
        }
      }
    } catch (ePos) {}
    var tObj = makeTimeTicks(posTicks);
    prop.addKey(tObj);
    prop.setValueAtKey(tObj, val, true);
    return;
  }

  if (typeof prop.setValue === 'function') {
    prop.setValue(val, true);
  }
}

function isMoveResultSuccess(res: unknown): boolean {
  if (res === false) return false;
  if (typeof res === 'number' && res !== 0) return false;
  return true;
}

function shiftClipByTicks(clip: any, deltaTicks: number, targetStartTicks: number): boolean {
  if (!clip || deltaTicks === 0) return false;
  var oldStart = readTimeTicksSafe(clip.start);
  var oldEnd = readTimeTicksSafe(clip.end);
  var durTicks = oldStart !== null && oldEnd !== null ? Math.max(0, oldEnd - oldStart) : 0;

  if (typeof clip.move === 'function') {
    var moveTime = makeTimeTicks(deltaTicks);
    var moveSucceeded = false;
    try {
      var res1 = clip.move(moveTime);
      if (isMoveResultSuccess(res1)) {
        moveSucceeded = true;
      }
    } catch (eMoveTime) {
      try {
        var res2 = clip.move(deltaTicks / VALET_TICKS_PER_SEC);
        if (isMoveResultSuccess(res2)) {
          moveSucceeded = true;
        }
      } catch (eMoveNum) {}
    }
    if (moveSucceeded) return true;
  }

  var nextStart = Math.round(targetStartTicks);
  var nextEnd = Math.round(nextStart + durTicks);
  try {
    if (deltaTicks > 0) {
      if (durTicks > 0 || clip.end) {
        clip.end = makeTimeTicks(nextEnd);
      }
      clip.start = makeTimeTicks(nextStart);
    } else {
      clip.start = makeTimeTicks(nextStart);
      if (durTicks > 0 || clip.end) {
        clip.end = makeTimeTicks(nextEnd);
      }
    }
    return true;
  } catch (eDirect) {}
  return false;
}

function getClipStableId(clip: any, prefix: string, trackIdx: number, clipIdx: number): string {
  if (clip && clip.nodeId) return String(clip.nodeId);
  return prefix + ':' + trackIdx + ':' + clipIdx;
}

function getPlayheadSeconds(seq: any): number {
  try {
    var pos = typeof seq.getPlayerPosition === 'function' ? seq.getPlayerPosition() : null;
    var sec = readTimeSecondsSafe(pos);
    if (sec !== null) return sec;
  } catch (e) {}
  return 0;
}

function handleNewSeq(project: any, opts: Record<string, any>, variant: string): Record<string, unknown> {
  if (!project) {
    return failResult('new-seq', 'NO_PROJECT', 'Nenhum projeto aberto no Premiere.');
  }

  var seqName = 'Nova Sequ\u00eancia';
  if (opts.name) {
    seqName = String(opts.name);
  } else if (variant === 'alt') {
    seqName = 'Sequ\u00eancia 9x16';
  }

  var prevSeqs: any[] = [];
  if (project.sequences) {
    var prevCount = typeof project.sequences.numSequences === 'number' ? project.sequences.numSequences : colLen(project.sequences);
    for (var s = 0; s < prevCount; s++) {
      if (project.sequences[s]) prevSeqs.push(project.sequences[s]);
    }
  }

  var createdSeq: any = null;

  // 1. Selected project items -> createNewSequenceFromClips
  try {
    var projSel =
      typeof app !== 'undefined' && app && typeof app.getCurrentProjectViewSelection === 'function'
        ? app.getCurrentProjectViewSelection()
        : null;
    if (projSel && colLen(projSel) > 0 && typeof project.createNewSequenceFromClips === 'function') {
      createdSeq = project.createNewSequenceFromClips(seqName, projSel);
      if (!createdSeq && project.rootItem) {
        createdSeq = project.createNewSequenceFromClips(seqName, projSel, project.rootItem);
      }
    }
  } catch (eFromClips) {}

  // 2. Clone active sequence
  var activeSeq = project.activeSequence || null;
  if (!createdSeq && activeSeq && typeof activeSeq.clone === 'function') {
    try {
      var cloneRes = activeSeq.clone();
      if (cloneRes && typeof cloneRes === 'object') {
        createdSeq = cloneRes;
      } else if (cloneRes) {
        if (project.activeSequence && !isSameSequence(project.activeSequence, activeSeq)) {
          createdSeq = project.activeSequence;
        } else if (project.sequences) {
          var afterCount = typeof project.sequences.numSequences === 'number' ? project.sequences.numSequences : colLen(project.sequences);
          for (var ai = afterCount - 1; ai >= 0; ai--) {
            var cand = project.sequences[ai];
            var wasPrev = false;
            for (var pi = 0; pi < prevSeqs.length; pi++) {
              if (isSameSequence(prevSeqs[pi], cand)) {
                wasPrev = true;
                break;
              }
            }
            if (!wasPrev && cand) {
              createdSeq = cand;
              break;
            }
          }
        }
      }
    } catch (eClone) {}
  }

  // 3. QE newSequence fallback
  if (!createdSeq) {
    enableQeSafe();
    if (typeof qe !== 'undefined' && qe && qe.project && typeof qe.project.newSequence === 'function') {
      try {
        var presetPath = opts.presetPath ? String(opts.presetPath) : '';
        if (presetPath) {
          qe.project.newSequence(seqName, presetPath);
        } else {
          qe.project.newSequence(seqName);
        }
        createdSeq = project.activeSequence || null;
      } catch (eQeSeq) {}
    }
  }

  // 4. DOM createNewSequence fallback
  if (!createdSeq && typeof project.createNewSequence === 'function') {
    try {
      createdSeq = project.createNewSequence(seqName, 'albert-seq-' + String(new Date().getTime()));
    } catch (eDomSeq) {}
  }

  if (!createdSeq) {
    return failResult('new-seq', 'CANNOT_CREATE_SEQUENCE', 'N\u00e3o foi poss\u00edvel criar uma nova sequ\u00eancia.');
  }

  if (opts.name) {
    try {
      createdSeq.name = seqName;
    } catch (eNm) {}
  }

  var finalWidth = 1920;
  var finalHeight = 1080;
  try {
    if (typeof createdSeq.getSettings === 'function') {
      var settings = createdSeq.getSettings();
      if (settings) {
        var curW = Number(settings.videoFrameWidth || 0);
        var curH = Number(settings.videoFrameHeight || 0);
        if (variant === 'alt' && curW > 0 && curH > 0 && typeof createdSeq.setSettings === 'function') {
          if (curW > curH) {
            settings.videoFrameWidth = curH;
            settings.videoFrameHeight = curW;
            createdSeq.setSettings(settings);
            curW = settings.videoFrameWidth;
            curH = settings.videoFrameHeight;
          }
        }
        if (curW > 0) finalWidth = curW;
        if (curH > 0) finalHeight = curH;
      }
    }
  } catch (eSet) {}

  try {
    project.activeSequence = createdSeq;
  } catch (eAct) {}

  return {
    ok: true,
    toolId: 'new-seq',
    data: {
      sequenceID: createdSeq.sequenceID ? String(createdSeq.sequenceID) : null,
      sequenceName: createdSeq.name ? String(createdSeq.name) : seqName,
      width: finalWidth,
      height: finalHeight,
    },
  };
}

function handleSyntheticInsert(
  toolId: 'adj-layer' | 'solid',
  project: any,
  seq: any,
  opts: Record<string, any>,
  placement: ValetPlacementMode | string,
): Record<string, unknown> {
  if (!project || !seq) {
    return failResult(toolId, 'NO_SEQUENCE', 'Nenhuma sequ\u00eancia aberta no Premiere.');
  }
  var prprojPath = trimStr(opts.syntheticPrprojPath);
  if (!prprojPath) {
    return failResult(toolId, 'MISSING_SYNTHETIC_PRPROJ', 'Caminho do .prproj sint\u00e9tico n\u00e3o informado.');
  }

  var synthHint = '';
  if (opts.itemName) {
    synthHint = String(opts.itemName);
  } else if (opts.name) {
    synthHint = String(opts.name);
  }
  var expectedKind = toolId === 'adj-layer' ? 'adjustment' : 'solid';
  var expWidth = typeof opts.width === 'number' && opts.width > 0 ? Math.round(opts.width) : 0;
  var expHeight = typeof opts.height === 'number' && opts.height > 0 ? Math.round(opts.height) : 0;
  if ((expWidth <= 0 || expHeight <= 0) && seq) {
    try {
      if (typeof seq.getSettings === 'function') {
        var seqCfg = seq.getSettings();
        if (seqCfg) {
          var sw = Number(seqCfg.videoFrameWidth || 0);
          var sh = Number(seqCfg.videoFrameHeight || 0);
          if (sw > 0 && sh > 0) {
            expWidth = Math.round(sw);
            expHeight = Math.round(sh);
          }
        }
      }
    } catch (eSeqCfg) {}
  }
  var expColor = opts.colorHex ? String(opts.colorHex) : (opts.color ? String(opts.color) : '');
  var importErr: { code?: string; message?: string } = {};
  var item = ensureImportedBinItem(
    project,
    ['Albert', 'Itens'],
    prprojPath,
    synthHint,
    {
      expectedSyntheticKind: expectedKind,
      expectedWidth: expWidth > 0 ? expWidth : undefined,
      expectedHeight: expHeight > 0 ? expHeight : undefined,
      expectedColorHex: expColor || undefined,
      strictSyntheticNameHint: false,
      errorOut: importErr
    },
  );
  if (!item) {
    return failResult(
      toolId,
      importErr.code || 'IMPORT_FAILED',
      importErr.message || 'Falha ao importar item sint\u00e9tico para Albert/Itens.',
    );
  }

  var defaultDur = typeof opts.durationSeconds === 'number' && isFinite(opts.durationSeconds) && opts.durationSeconds > 0 ? opts.durationSeconds : 5;
  var placementInfo = resolveValetSpanAndVideoTrack(seq, placement, defaultDur);
  var startSec = placementInfo.startSec;
  var durationSec = placementInfo.durationSec;
  var targetTrack = placementInfo.targetTrack;
  var placed = insertVideoItemAtSpan(seq, item, startSec, durationSec, targetTrack);

  return {
    ok: true,
    toolId: toolId,
    data: {
      trackIndex: targetTrack,
      startSeconds: startSec,
      durationSeconds: durationSec,
      clipNodeId: placed && placed.nodeId ? String(placed.nodeId) : null,
    },
  };
}

function handleTextMogrt(
  seq: any,
  opts: Record<string, any>,
  placement: ValetPlacementMode | string,
): Record<string, unknown> {
  if (!seq) {
    return failResult('text-mogrt', 'NO_SEQUENCE', 'Nenhuma sequ\u00eancia aberta no Premiere.');
  }
  var mogrtPath = trimStr(opts.mogrtPath);
  if (!mogrtPath) {
    return failResult('text-mogrt', 'MISSING_MOGRT_PATH', 'Caminho do MOGRT de texto n\u00e3o configurado.');
  }
  if (typeof seq.importMGT !== 'function') {
    return failResult('text-mogrt', 'IMPORT_MOGRT_FAILED', 'importMGT indispon\u00edvel no Premiere.');
  }
  var mgtFileCheck = fileExistsAtPath(mogrtPath);
  if (!mgtFileCheck.exists) {
    return failResult(
      'text-mogrt',
      'FILE_NOT_FOUND',
      'Arquivo MOGRT de texto n\u00e3o encontrado: ' + String(mgtFileCheck.fsPath || mogrtPath),
    );
  }
  var importMogrtPath = mgtFileCheck.fsPath || mogrtPath;

  var defaultDur = typeof opts.durationSeconds === 'number' && isFinite(opts.durationSeconds) && opts.durationSeconds > 0 ? opts.durationSeconds : 5;
  var placementInfo = resolveValetSpanAndVideoTrack(seq, placement, defaultDur);
  var startSec = placementInfo.startSec;
  var durationSec = placementInfo.durationSec;
  var targetTrack = placementInfo.targetTrack;
  var vCount = seq.videoTracks ? colLen(seq.videoTracks) : 0;
  if (targetTrack >= vCount) {
    ensureSequenceTracks(seq, targetTrack + 1 - vCount, 0);
  }

  var targetVTrack = seq.videoTracks ? seq.videoTracks[targetTrack] : null;
  var prevVCount = targetVTrack && targetVTrack.clips ? colLen(targetVTrack.clips) : 0;
  var startTime = makeTimeSeconds(startSec);
  var tempAIdx = seq.audioTracks ? colLen(seq.audioTracks) : 0;
  var addedTempAudio = false;
  try {
    ensureSequenceTracks(seq, 0, 1);
    addedTempAudio = true;
  } catch (eAddAudio) {
    tempAIdx = 0;
  }

  var clip: any = null;
  var impErr: any = null;
  try {
    clip = seq.importMGT(importMogrtPath, startTime.ticks, targetTrack, tempAIdx);
  } catch (eImp) {
    impErr = eImp;
  }
  if ((!clip || (typeof clip === 'object' && String(clip.nodeId || '') === '00000000')) && importMogrtPath !== mogrtPath) {
    try {
      impErr = null;
      clip = seq.importMGT(mogrtPath, startTime.ticks, targetTrack, tempAIdx);
    } catch (eImpAlt) {
      impErr = eImpAlt;
    }
  }
  if (addedTempAudio) {
    removeTempAudioTrackSafe(tempAIdx);
  }

  if (clip && typeof clip === 'object' && String(clip.nodeId || '') === '00000000') {
    clip = null;
  }
  if (!clip && targetVTrack && targetVTrack.clips && colLen(targetVTrack.clips) > prevVCount) {
    clip = findPlacedClipNearTicks(targetVTrack, Math.round(startSec * VALET_TICKS_PER_SEC), prevVCount);
  }

  if (impErr || !clip) {
    return failResult('text-mogrt', 'IMPORT_MOGRT_FAILED', 'Falha ao importar MOGRT de texto: ' + importMogrtPath);
  }

  fixMogrtScaleIfNeeded(clip);
  try {
    clip.end = makeTimeSeconds(startSec + durationSec);
  } catch (eEnd) {}

  try {
    if (typeof seq.setSelection === 'function') seq.setSelection([clip]);
  } catch (eSel) {}

  return {
    ok: true,
    toolId: 'text-mogrt',
    data: {
      trackIndex: targetTrack,
      startSeconds: startSec,
      durationSeconds: durationSec,
      clipNodeId: clip.nodeId ? String(clip.nodeId) : null,
    },
  };
}

function readSeqInOutSaved(seq: any, asTimeFn: string, rawFn: string): { valid: boolean; restoreVal: any } {
  try {
    if (typeof seq[asTimeFn] === 'function') {
      var tObj = seq[asTimeFn]();
      var sc = readTimeSecondsSafe(tObj);
      if (sc !== null) {
        return { valid: sc >= 0, restoreVal: sc >= 0 ? sc : tObj };
      }
    }
  } catch (eTime) {}
  try {
    if (typeof seq[rawFn] === 'function') {
      var raw = seq[rawFn]();
      if (typeof raw === 'number' && isFinite(raw)) {
        return { valid: raw >= 0, restoreVal: raw };
      }
      if (raw && typeof raw === 'object') {
        var objSc = readTimeSecondsSafe(raw);
        if (objSc !== null) {
          return { valid: objSc >= 0, restoreVal: objSc >= 0 ? objSc : raw };
        }
      }
      var s = trimStr(raw);
      if (s !== '') {
        var n = Number(s);
        if (isFinite(n)) {
          return { valid: n >= 0, restoreVal: raw };
        }
      }
    }
  } catch (eRaw) {}
  return { valid: false, restoreVal: null };
}

function restoreSeqInOut(
  seq: any,
  savedIn: { valid: boolean; restoreVal: any },
  savedOut: { valid: boolean; restoreVal: any },
): void {
  if (!savedIn.valid && !savedOut.valid) {
    enableQeSafe();
    var qeSeq = typeof qe !== 'undefined' && qe && qe.project ? qe.project.getActiveSequence() : null;
    if (qeSeq && typeof qeSeq.clearInAndOutPoints === 'function') {
      try {
        qeSeq.clearInAndOutPoints();
        return;
      } catch (eClrQe) {}
    }
  }
  try {
    if (typeof seq.setInPoint === 'function') {
      if (savedIn.valid && savedIn.restoreVal !== null) {
        seq.setInPoint(savedIn.restoreVal);
      } else if (typeof seq.clearInPoint === 'function') {
        seq.clearInPoint();
      } else {
        seq.setInPoint(savedIn.restoreVal !== null ? savedIn.restoreVal : -1);
      }
    }
  } catch (eIn) {}
  try {
    if (typeof seq.setOutPoint === 'function') {
      if (savedOut.valid && savedOut.restoreVal !== null) {
        seq.setOutPoint(savedOut.restoreVal);
      } else if (typeof seq.clearOutPoint === 'function') {
        seq.clearOutPoint();
      } else {
        seq.setOutPoint(savedOut.restoreVal !== null ? savedOut.restoreVal : -1);
      }
    }
  } catch (eOut) {}
}

function findPlacedClipNearTicks(track: any, targetTicks: number, prevCount: number): any {
  if (!track || !track.clips) return null;
  var afterCount = colLen(track.clips);
  for (var c = afterCount - 1; c >= 0; c--) {
    var cand = track.clips[c];
    if (!cand) continue;
    var cStart = readTimeTicksSafe(cand.start);
    if (cStart !== null && Math.abs(cStart - targetTicks) <= 2000) {
      return cand;
    }
  }
  if (afterCount > prevCount) {
    return track.clips[afterCount - 1];
  }
  return null;
}

function handleNest(project: any, seq: any): Record<string, unknown> {
  if (!seq) {
    return failResult('nest', 'NO_SEQUENCE', 'Nenhuma sequ\u00eancia aberta no Premiere.');
  }
  var sel = typeof seq.getSelection === 'function' ? seq.getSelection() || [] : [];
  var selLen = colLen(sel);
  if (selLen === 0) {
    return failResult('nest', 'NO_SELECTION', 'Selecione pelo menos um clipe para aninhar.');
  }
  if (typeof seq.createSubsequence !== 'function') {
    return failResult('nest', 'UNSUPPORTED_NEST', 'Aninhamento via createSubsequence n\u00e3o suportado nesta vers\u00e3o do Premiere.');
  }

  var selClips: any[] = [];
  var minStartTicks = Infinity;
  var maxEndTicks = -Infinity;
  var minVideoTrack = -1;
  var minAudioTrack = -1;
  var hasVideo = false;
  var hasAudio = false;

  for (var i = 0; i < selLen; i++) {
    var sClip = sel[i];
    if (!sClip) continue;
    if (indexOfDomClip(selClips, sClip) >= 0) continue;
    selClips.push(sClip);

    var stTicks = readTimeTicksSafe(sClip.start);
    var enTicks = readTimeTicksSafe(sClip.end);
    if (stTicks !== null && stTicks < minStartTicks) minStartTicks = stTicks;
    if (enTicks !== null && enTicks > maxEndTicks) maxEndTicks = enTicks;

    var vIdx = findTrackClipIndex(seq.videoTracks, sClip);
    if (vIdx >= 0) {
      hasVideo = true;
      if (minVideoTrack < 0 || vIdx < minVideoTrack) minVideoTrack = vIdx;
    } else {
      var aIdx = findTrackClipIndex(seq.audioTracks, sClip);
      if (aIdx >= 0) {
        hasAudio = true;
        if (minAudioTrack < 0 || aIdx < minAudioTrack) minAudioTrack = aIdx;
      } else {
        var mType = String(sClip.mediaType || '').toLowerCase();
        if (mType === 'audio') {
          hasAudio = true;
          if (minAudioTrack < 0) minAudioTrack = 0;
        } else {
          hasVideo = true;
          if (minVideoTrack < 0) minVideoTrack = 0;
        }
      }
    }
  }

  if (selClips.length === 0 || !isFinite(minStartTicks) || !isFinite(maxEndTicks) || maxEndTicks <= minStartTicks) {
    return failResult('nest', 'NO_SELECTION', 'Sele\u00e7\u00e3o sem intervalo v\u00e1lido para aninhar.');
  }

  var minStartSec = minStartTicks / VALET_TICKS_PER_SEC;
  var maxEndSec = maxEndTicks / VALET_TICKS_PER_SEC;
  var targetVTrack = minVideoTrack >= 0 ? minVideoTrack : 0;
  var targetATrack = minAudioTrack >= 0 ? minAudioTrack : 0;

  var savedIn = readSeqInOutSaved(seq, 'getInPointAsTime', 'getInPoint');
  var savedOut = readSeqInOutSaved(seq, 'getOutPointAsTime', 'getOutPoint');

  var sub: any = null;
  var nestErr: any = null;
  try {
    if (typeof seq.setInPoint === 'function') seq.setInPoint(minStartSec);
    if (typeof seq.setOutPoint === 'function') seq.setOutPoint(maxEndSec);
    sub = seq.createSubsequence(true);
  } catch (eNest) {
    nestErr = eNest;
  }

  restoreActiveSequence(project, seq);
  restoreSeqInOut(seq, savedIn, savedOut);

  if (nestErr || !sub) {
    return failResult('nest', 'UNSUPPORTED_NEST', 'Falha ao aninhar sele\u00e7\u00e3o.');
  }
  if (!sub.projectItem) {
    return failResult('nest', 'UNSUPPORTED_NEST', 'Subsequ\u00eancia criada sem projectItem associado.');
  }

  for (var r = 0; r < selClips.length; r++) {
    try {
      if (typeof selClips[r].remove === 'function') {
        selClips[r].remove(false, false);
      }
    } catch (eRm) {}
  }

  var vTrack = seq.videoTracks ? seq.videoTracks[targetVTrack] : null;
  var aTrack = seq.audioTracks ? seq.audioTracks[targetATrack] : null;
  var prevVCount = vTrack && vTrack.clips ? colLen(vTrack.clips) : 0;
  var prevACount = aTrack && aTrack.clips ? colLen(aTrack.clips) : 0;
  var nestStartTime = makeTimeTicks(minStartTicks);
  var placedNested: any = null;

  if (typeof seq.overwriteClip === 'function') {
    placedNested = seq.overwriteClip(sub.projectItem, nestStartTime, targetVTrack, targetATrack);
  } else if (typeof seq.insertClip === 'function') {
    placedNested = seq.insertClip(sub.projectItem, nestStartTime, targetVTrack, targetATrack);
  } else if (hasVideo && vTrack && typeof vTrack.overwriteClip === 'function') {
    placedNested = vTrack.overwriteClip(sub.projectItem, String(minStartTicks));
  } else if (hasAudio && aTrack && typeof aTrack.overwriteClip === 'function') {
    placedNested = aTrack.overwriteClip(sub.projectItem, String(minStartTicks));
  }

  if (!placedNested || typeof placedNested !== 'object') {
    if (hasVideo) {
      placedNested = findPlacedClipNearTicks(vTrack, minStartTicks, prevVCount);
    } else if (hasAudio) {
      placedNested = findPlacedClipNearTicks(aTrack, minStartTicks, prevACount);
    }
  }

  if (placedNested && typeof seq.setSelection === 'function') {
    try {
      seq.setSelection([placedNested]);
    } catch (eSel) {}
  }

  restoreActiveSequence(project, seq);

  return {
    ok: true,
    toolId: 'nest',
    data: {
      sequenceID: sub && sub.sequenceID ? String(sub.sequenceID) : null,
      sequenceName: sub && sub.name ? String(sub.name) : null,
      trackIndex: hasVideo ? targetVTrack : targetATrack,
      startSeconds: minStartSec,
      durationSeconds: maxEndSec - minStartSec,
      clipNodeId: placedNested && placedNested.nodeId ? String(placedNested.nodeId) : null,
    },
  };
}

function findEndSecondsOfClipUnderPlayhead(seq: any, playheadSec: number): number | null {
  if (!seq) return null;
  var eps = 1e-4;
  var selVideos = getSelectedVideoClipsWithTracks(seq);
  for (var s = 0; s < selVideos.length; s++) {
    var sc = selVideos[s].clip;
    var cs = readTimeSecondsSafe(sc.start);
    var ce = readTimeSecondsSafe(sc.end);
    if (cs !== null && ce !== null && playheadSec >= cs - eps && playheadSec < ce - eps) {
      return ce;
    }
  }
  if (seq.videoTracks) {
    var vCount = colLen(seq.videoTracks);
    for (var v = vCount - 1; v >= 0; v--) {
      var tr = seq.videoTracks[v];
      if (!tr || !tr.clips) continue;
      for (var c = 0; c < colLen(tr.clips); c++) {
        var cl = tr.clips[c];
        if (!cl) continue;
        var st = readTimeSecondsSafe(cl.start);
        var en = readTimeSecondsSafe(cl.end);
        if (st !== null && en !== null && playheadSec >= st - eps && playheadSec < en - eps) {
          return en;
        }
      }
    }
  }
  return null;
}

function handleFreezeFrame(
  project: any,
  seq: any,
  opts: Record<string, any>,
  variant: string,
  placement: ValetPlacementMode | string,
): Record<string, unknown> {
  if (!project || !seq) {
    return failResult('freeze-frame', 'NO_SEQUENCE', 'Nenhuma sequ\u00eancia aberta no Premiere.');
  }
  var outputPath = trimStr(opts.outputPath);
  if (!outputPath) {
    return failResult('freeze-frame', 'MISSING_OUTPUT_PATH', 'Caminho de sa\u00edda do frame PNG n\u00e3o informado.');
  }

  enableQeSafe();
  var qeSeq = typeof qe !== 'undefined' && qe && qe.project ? qe.project.getActiveSequence() : null;
  if (!qeSeq || typeof qeSeq.exportFramePNG !== 'function') {
    return failResult('freeze-frame', 'QE_UNAVAILABLE', 'QE exportFramePNG indispon\u00edvel no Premiere.');
  }

  ensureFolderForFile(outputPath);
  var playheadSec = getPlayheadSeconds(seq);
  var tc = qeSeq.CTI && qeSeq.CTI.timecode ? String(qeSeq.CTI.timecode) : '';
  if (!tc) {
    tc = formatTicksToTimecode(seq, Math.round(playheadSec * VALET_TICKS_PER_SEC), true);
  }

  var exportedOk = exportFramePngAtTimecode(qeSeq, tc, outputPath);

  if (!exportedOk) {
    return failResult('freeze-frame', 'EXPORT_FRAME_FAILED', 'Falha ao exportar frame PNG na agulha.');
  }

  if (variant === 'shift') {
    return {
      ok: true,
      toolId: 'freeze-frame',
      data: {
        pngPath: outputPath,
        clipboardOnly: true,
      },
    };
  }

  var durationSec =
    typeof opts.durationSeconds === 'number' && isFinite(opts.durationSeconds) && opts.durationSeconds > 0
      ? opts.durationSeconds
      : 0.5;
  if (variant === 'alt') {
    var clipEndSec = findEndSecondsOfClipUnderPlayhead(seq, playheadSec);
    if (clipEndSec !== null && clipEndSec > playheadSec) {
      durationSec = clipEndSec - playheadSec;
    }
  }

  var item = ensureImportedBinItem(project, ['Albert', 'Frames'], outputPath);
  if (!item) {
    return failResult('freeze-frame', 'IMPORT_FAILED', 'Falha ao importar PNG congelado para Albert/Frames.');
  }

  var placementInfo = resolveValetSpanAndVideoTrack(seq, placement, durationSec, playheadSec, durationSec);
  var targetTrack = placementInfo.targetTrack;
  var placed = insertVideoItemAtSpan(seq, item, playheadSec, durationSec, targetTrack);

  return {
    ok: true,
    toolId: 'freeze-frame',
    data: {
      pngPath: outputPath,
      clipboardOnly: false,
      trackIndex: targetTrack,
      startSeconds: playheadSec,
      durationSeconds: durationSec,
      clipNodeId: placed && placed.nodeId ? String(placed.nodeId) : null,
    },
  };
}

function handlePasteImage(
  project: any,
  seq: any,
  opts: Record<string, any>,
  placement: ValetPlacementMode | string,
): Record<string, unknown> {
  if (!project || !seq) {
    return failResult('paste-image', 'NO_SEQUENCE', 'Nenhuma sequ\u00eancia aberta no Premiere.');
  }
  var pngPath = trimStr(opts.pngPath);
  if (!pngPath) {
    return failResult('paste-image', 'MISSING_PNG_PATH', 'Caminho da imagem PNG n\u00e3o informado.');
  }

  var item = ensureImportedBinItem(project, ['Albert', 'Clipboard'], pngPath);
  if (!item) {
    return failResult('paste-image', 'IMPORT_FAILED', 'Falha ao importar imagem para Albert/Clipboard.');
  }

  var playheadSec = getPlayheadSeconds(seq);
  var defaultDur =
    typeof opts.durationSeconds === 'number' && isFinite(opts.durationSeconds) && opts.durationSeconds > 0
      ? opts.durationSeconds
      : 5;

  var placementInfo = resolveValetSpanAndVideoTrack(seq, placement, defaultDur, playheadSec, defaultDur);
  var durationSec = placementInfo.durationSec;
  var targetTrack = placementInfo.targetTrack;
  var placed = insertVideoItemAtSpan(seq, item, playheadSec, durationSec, targetTrack);

  return {
    ok: true,
    toolId: 'paste-image',
    data: {
      pngPath: pngPath,
      trackIndex: targetTrack,
      startSeconds: playheadSec,
      durationSeconds: durationSec,
      clipNodeId: placed && placed.nodeId ? String(placed.nodeId) : null,
    },
  };
}

function getFlipEffectSpec(isVertical: boolean): {
  matchName: string;
  primaryName: string;
  qeNames: string[];
  lowerAltNames: string[];
} {
  if (isVertical) {
    return {
      matchName: 'AE.ADBE Vertical Flip',
      primaryName: 'Vertical Flip',
      qeNames: ['Vertical Flip', 'Virar verticalmente', 'Invers\u00e3o vertical'],
      lowerAltNames: ['vertical flip', 'invers\u00e3o vertical', 'inversao vertical', 'virar verticalmente'],
    };
  }
  return {
    matchName: 'AE.ADBE Horizontal Flip',
    primaryName: 'Horizontal Flip',
    qeNames: ['Horizontal Flip', 'Virar horizontalmente', 'Invers\u00e3o horizontal'],
    lowerAltNames: ['horizontal flip', 'invers\u00e3o horizontal', 'inversao horizontal', 'virar horizontalmente'],
  };
}

function findFlipComponentIndex(clip: any, isVertical: boolean): number {
  if (!clip || !clip.components) return -1;
  var spec = getFlipEffectSpec(isVertical);
  var targetMatch = spec.matchName;
  var altNames = spec.lowerAltNames;

  var count = colLen(clip.components);
  for (var i = 0; i < count; i++) {
    var comp = clip.components[i];
    if (!comp) continue;
    if (String(comp.matchName || '') === targetMatch) return i;
    var disp = String(comp.displayName || '').toLowerCase();
    for (var n = 0; n < altNames.length; n++) {
      if (disp === altNames[n]) return i;
    }
  }
  return -1;
}

function resolveFlipQeEffect(isVertical: boolean): any {
  if (typeof qe === 'undefined' || !qe || !qe.project || typeof qe.project.getVideoEffectByName !== 'function') {
    return null;
  }
  var spec = getFlipEffectSpec(isVertical);
  var matchName = spec.matchName;
  var names = spec.qeNames;

  try {
    var byMatch = qe.project.getVideoEffectByName(matchName, true);
    if (byMatch && (byMatch.name || byMatch.matchName)) return byMatch;
  } catch (eM) {}

  for (var i = 0; i < names.length; i++) {
    try {
      var byDisp = qe.project.getVideoEffectByName(names[i]);
      if (byDisp && (byDisp.name || byDisp.matchName)) return byDisp;
    } catch (eD) {}
  }

  if (typeof qe.project.getVideoEffectList === 'function') {
    try {
      var list = qe.project.getVideoEffectList(false) || [];
      var lLen = colLen(list);
      for (var nIdx = 0; nIdx < names.length; nIdx++) {
        var wantLower = names[nIdx].toLowerCase();
        for (var l = 0; l < lLen; l++) {
          var rawName = String(list[l] || '');
          var slashIdx = Math.max(rawName.lastIndexOf('/'), rawName.lastIndexOf('\\'));
          var leaf = slashIdx >= 0 ? rawName.substring(slashIdx + 1) : rawName;
          if (leaf.toLowerCase() === wantLower || rawName.toLowerCase() === wantLower) {
            var fromList = qe.project.getVideoEffectByName(rawName);
            if (fromList && (fromList.name || fromList.matchName)) return fromList;
          }
        }
      }
    } catch (eList) {}
  }
  return null;
}

function findQeItemForClip(qeSeq: any, clip: any, trackIndex: number): any {
  if (!qeSeq || typeof qeSeq.getVideoTrackAt !== 'function') return null;
  var qTr = qeSeq.getVideoTrackAt(trackIndex);
  if (!qTr) return null;
  var count = typeof qTr.numItems === 'number' ? qTr.numItems : 0;
  var targetStart = readTimeTicksSafe(clip && clip.start);
  var targetSec = readTimeSecondsSafe(clip && clip.start);
  var targetName = String((clip && clip.name) || '');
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
}

function handleFlip(seq: any, variant: string): Record<string, unknown> {
  if (!seq) {
    return failResult('flip', 'NO_SEQUENCE', 'Nenhuma sequ\u00eancia aberta no Premiere.');
  }
  var videos = getSelectedVideoClipsWithTracks(seq);
  if (videos.length === 0) {
    return failResult('flip', 'NO_SELECTION', 'Selecione pelo menos um clipe de v\u00eddeo na timeline.');
  }

  enableQeSafe();
  var isVertical = variant === 'alt';
  var flipSpec = getFlipEffectSpec(isVertical);
  var matchName = flipSpec.matchName;
  var primaryName = flipSpec.primaryName;
  var fallbackNames = flipSpec.qeNames;
  var qeSeq = typeof qe !== 'undefined' && qe && qe.project ? qe.project.getActiveSequence() : null;

  var appliedCount = 0;
  var removedCount = 0;
  var needAddClips: Array<{ clip: any; trackIndex: number }> = [];

  for (var i = 0; i < videos.length; i++) {
    var entry = videos[i];
    var existingIdx = findFlipComponentIndex(entry.clip, isVertical);
    if (existingIdx >= 0) {
      var removed = false;
      try {
        removeClipEffectAction({
          clipNodeId: entry.clip.nodeId ? String(entry.clip.nodeId) : undefined,
          componentIndex: existingIdx,
        });
        removed = true;
      } catch (eRemAct) {
        try {
          var comp = entry.clip.components[existingIdx];
          if (comp && typeof comp['remove'] === 'function') {
            comp['remove']();
            removed = true;
          }
        } catch (eDomRem) {}
      }
      if (removed) removedCount++;
    } else {
      needAddClips.push(entry);
    }
  }

  if (needAddClips.length > 0) {
    var remainingToAdd: Array<{ clip: any; trackIndex: number }> = [];
    var fxObj = resolveFlipQeEffect(isVertical);
    for (var j = 0; j < needAddClips.length; j++) {
      var addedDirect = false;
      if (fxObj && qeSeq) {
        var qeItem = findQeItemForClip(qeSeq, needAddClips[j].clip, needAddClips[j].trackIndex);
        if (qeItem && typeof qeItem.addVideoEffect === 'function') {
          try {
            qeItem.addVideoEffect(fxObj);
            appliedCount++;
            addedDirect = true;
          } catch (eAdd) {}
        }
      }
      if (!addedDirect) {
        remainingToAdd.push(needAddClips[j]);
      }
    }

    if (remainingToAdd.length > 0) {
      var origSel: any = null;
      var changedSel = false;
      if (remainingToAdd.length < videos.length && typeof seq.setSelection === 'function') {
        try {
          origSel = typeof seq.getSelection === 'function' ? seq.getSelection() || [] : null;
          var subClips: any[] = [];
          for (var sc = 0; sc < remainingToAdd.length; sc++) {
            subClips.push(remainingToAdd[sc].clip);
          }
          seq.setSelection(subClips);
          changedSel = true;
        } catch (eSelSub) {}
      }

      var appliedViaAction = 0;
      if (remainingToAdd.length === videos.length || changedSel) {
        for (var fn = 0; fn < fallbackNames.length; fn++) {
          try {
            var fxRes = applyInstalledEffectAction({
              effectName: fallbackNames[fn],
              effectKind: 'videoEffect',
            });
            appliedViaAction = fxRes.appliedCount || 0;
            if (appliedViaAction > 0) {
              appliedCount += appliedViaAction;
              break;
            }
          } catch (eFx) {}
        }
      }

      if (changedSel && origSel !== null && typeof seq.setSelection === 'function') {
        try {
          seq.setSelection(origSel);
        } catch (eSelRestore) {}
      }
    }

    if (appliedCount < needAddClips.length) {
      return failResult('flip', 'EFFECT_NOT_FOUND', 'Efeito "' + primaryName + '" n\u00e3o encontrado no Premiere.');
    }
  }

  return {
    ok: true,
    toolId: 'flip',
    data: {
      matchName: matchName,
      appliedCount: appliedCount,
      removedCount: removedCount,
    },
  };
}

function handleRemoveEase(seq: any): Record<string, unknown> {
  if (!seq) {
    return failResult('remove-ease', 'NO_SEQUENCE', 'Nenhuma sequ\u00eancia aberta no Premiere.');
  }
  var sel = typeof seq.getSelection === 'function' ? seq.getSelection() || [] : [];
  var selLen = colLen(sel);
  if (selLen === 0) {
    return failResult('remove-ease', 'NO_SELECTION', 'Selecione pelo menos um clipe com keyframes.');
  }

  var updatedKeyframes = 0;
  for (var i = 0; i < selLen; i++) {
    var clip = sel[i];
    if (!clip || !clip.components) continue;
    var compCount = colLen(clip.components);
    for (var c = 0; c < compCount; c++) {
      var comp = clip.components[c];
      if (!comp || !comp.properties) continue;
      var propCount = colLen(comp.properties);
      for (var p = 0; p < propCount; p++) {
        try {
          var prop = comp.properties[p];
          if (!prop || typeof prop.getKeys !== 'function' || typeof prop.setInterpolationTypeAtKey !== 'function') {
            continue;
          }
          if (typeof prop.isTimeVarying === 'function' && !prop.isTimeVarying()) {
            continue;
          }
          var keys = prop.getKeys() || [];
          var kLen = colLen(keys);
          for (var k = 0; k < kLen; k++) {
            prop.setInterpolationTypeAtKey(keys[k], 0, true);
            updatedKeyframes++;
          }
        } catch (eEase) {}
      }
    }
  }

  return {
    ok: true,
    toolId: 'remove-ease',
    data: {
      clipCount: selLen,
      updatedKeyframes: updatedKeyframes,
    },
  };
}

function handleFillFrame(seq: any, variant: string): Record<string, unknown> {
  if (!seq) {
    return failResult('fill-frame', 'NO_SEQUENCE', 'Nenhuma sequ\u00eancia aberta no Premiere.');
  }
  var videos = getSelectedVideoClipsWithTracks(seq);
  if (videos.length === 0) {
    return failResult('fill-frame', 'NO_SELECTION', 'Selecione pelo menos um clipe de v\u00eddeo na timeline.');
  }

  var dims = getSeqDimensions(seq);
  var fitInside = variant === 'alt';
  var updatedCount = 0;
  var lastScale = 100;

  for (var i = 0; i < videos.length; i++) {
    var clip = videos[i].clip;
    var motionComp = findMotionComponent(clip);
    if (!motionComp || !motionComp.properties) continue;

    var scaleProp = findPropByIdxOrNames(motionComp, 1, ['scale', 'scale height', 'escala', 'altura da escala']);
    if (!scaleProp) continue;

    var uniformProp =
      colLen(motionComp.properties) > 3
        ? findPropByIdxOrNames(motionComp, 3, ['uniform scale', 'escala uniforme', 'dimensionar uniformemente'])
        : null;
    if (uniformProp && typeof uniformProp.getValue === 'function' && uniformProp.getValue() === false) {
      try {
        uniformProp.setValue(true, false);
      } catch (eUni) {}
    }

    var clipDims = readClipPixelDimensions(clip, dims.width, dims.height);
    var targetScale = computeFillFrameScale(clipDims.width, clipDims.height, dims.width, dims.height, fitInside);
    writePropValueOrKeyAtPlayhead(seq, clip, scaleProp, targetScale);
    lastScale = targetScale;
    updatedCount++;
  }

  if (updatedCount === 0) {
    return failResult('fill-frame', 'MOTION_COMPONENT_NOT_FOUND', 'Componente Motion n\u00e3o encontrado nos clipes selecionados.');
  }

  return {
    ok: true,
    toolId: 'fill-frame',
    data: {
      updatedCount: updatedCount,
      scale: lastScale,
      fitInside: fitInside,
    },
  };
}

function handleCloseGaps(seq: any, variant: string): Record<string, unknown> {
  if (!seq) {
    return failResult('close-gaps', 'NO_SEQUENCE', 'Nenhuma sequ\u00eancia aberta no Premiere.');
  }
  var scopeSelectionOnly = variant !== 'alt';
  var sel = typeof seq.getSelection === 'function' ? seq.getSelection() || [] : [];
  var selLen = colLen(sel);
  if (scopeSelectionOnly && selLen === 0) {
    return failResult('close-gaps', 'NO_SELECTION', 'Selecione clipes na timeline para fechar v\u00e3os.');
  }

  var clipRefById: Record<string, any> = {};
  var assignedClipList: any[] = [];
  var assignedIdList: string[] = [];

  function registerClipId(cl: any, prefix: string, tIdx: number, cIdx: number): string {
    var existingIdx = indexOfDomClip(assignedClipList, cl);
    if (existingIdx >= 0) return assignedIdList[existingIdx];
    var cid = getClipStableId(cl, prefix, tIdx, cIdx);
    if (clipRefById[cid]) {
      cid = prefix + ':' + tIdx + ':' + cIdx + ':' + assignedClipList.length;
    }
    assignedClipList.push(cl);
    assignedIdList.push(cid);
    clipRefById[cid] = cl;
    return cid;
  }

  function lookupClipId(cl: any): string {
    var idx = indexOfDomClip(assignedClipList, cl);
    return idx >= 0 ? assignedIdList[idx] : '';
  }

  function isSelectedClip(cl: any): boolean {
    try {
      if (typeof cl.isSelected === 'function' && cl.isSelected()) return true;
    } catch (eIsSel) {}
    for (var i = 0; i < selLen; i++) {
      if (isSameDomClip(sel[i], cl)) {
        return true;
      }
    }
    return false;
  }

  // First pass: register all unlocked video + audio track clips so getLinkedItems can build deterministic linkGroupIds
  var rawTrackEntries: Array<{ clips: any[]; prefix: string; trackIndex: number }> = [];
  if (seq.videoTracks) {
    for (var v = 0; v < colLen(seq.videoTracks); v++) {
      var vTr = seq.videoTracks[v];
      if (!vTr || !vTr.clips) continue;
      if (typeof vTr.isLocked === 'function' && vTr.isLocked()) continue;
      var vList: any[] = [];
      for (var vc = 0; vc < colLen(vTr.clips); vc++) {
        if (vTr.clips[vc]) {
          registerClipId(vTr.clips[vc], 'v', v, vc);
          vList.push(vTr.clips[vc]);
        }
      }
      rawTrackEntries.push({ clips: vList, prefix: 'v', trackIndex: v });
    }
  }
  if (seq.audioTracks) {
    for (var a = 0; a < colLen(seq.audioTracks); a++) {
      var aTr = seq.audioTracks[a];
      if (!aTr || !aTr.clips) continue;
      if (typeof aTr.isLocked === 'function' && aTr.isLocked()) continue;
      var aList: any[] = [];
      for (var ac = 0; ac < colLen(aTr.clips); ac++) {
        if (aTr.clips[ac]) {
          registerClipId(aTr.clips[ac], 'a', a, ac);
          aList.push(aTr.clips[ac]);
        }
      }
      rawTrackEntries.push({ clips: aList, prefix: 'a', trackIndex: a });
    }
  }

  var tracksInput: CloseGapsClipInput[][] = [];
  var selMinTicks = Infinity;
  var selMaxTicks = -Infinity;

  for (var rt = 0; rt < rawTrackEntries.length; rt++) {
    var entry = rawTrackEntries[rt];
    var trackArr: CloseGapsClipInput[] = [];
    for (var rc = 0; rc < entry.clips.length; rc++) {
      var cl = entry.clips[rc];
      var cid = lookupClipId(cl);
      var stTicks = readTimeTicksSafe(cl.start);
      var enTicks = readTimeTicksSafe(cl.end);
      if (stTicks === null) stTicks = 0;
      if (enTicks === null) enTicks = stTicks;

      var linkGroupId = cl.linkGroupId ? String(cl.linkGroupId) : '';
      if (!linkGroupId && typeof cl.getLinkedItems === 'function') {
        try {
          var linked = cl.getLinkedItems() || [];
          var lCount = colLen(linked);
          if (lCount > 1) {
            var linkedIds: string[] = [];
            for (var li = 0; li < lCount; li++) {
              var lid = lookupClipId(linked[li]);
              if (lid) linkedIds.push(lid);
            }
            if (linkedIds.length > 1) {
              linkedIds.sort();
              linkGroupId = linkedIds[0];
            }
          }
        } catch (eLink) {}
      }

      var isSel = isSelectedClip(cl);
      if (isSel) {
        if (stTicks < selMinTicks) selMinTicks = stTicks;
        if (enTicks > selMaxTicks) selMaxTicks = enTicks;
      }

      trackArr.push({
        id: cid,
        startTicks: stTicks,
        endTicks: enTicks,
        linkGroupId: linkGroupId || undefined,
        selected: scopeSelectionOnly ? isSel : undefined,
      });
    }
    tracksInput.push(trackArr);
  }

  var movements = computeCloseGapsMovements(
    tracksInput,
    scopeSelectionOnly,
    isFinite(selMinTicks) ? selMinTicks : undefined,
    isFinite(selMaxTicks) ? selMaxTicks : undefined,
  );

  // Apply leftward shifts left-to-right (ascending targetStartTicks)
  movements.sort(function (a, b) {
    if (a.targetStartTicks !== b.targetStartTicks) return a.targetStartTicks - b.targetStartTicks;
    return a.trackIndex - b.trackIndex;
  });

  var movedCount = 0;
  for (var m = 0; m < movements.length; m++) {
    var mv = movements[m];
    var targetClip = clipRefById[mv.id];
    if (targetClip && shiftClipByTicks(targetClip, mv.deltaTicks, mv.targetStartTicks)) {
      movedCount++;
    }
  }

  return {
    ok: true,
    toolId: 'close-gaps',
    data: {
      scopeSelectionOnly: scopeSelectionOnly,
      movedCount: movedCount,
    },
  };
}

function handleMarker(seq: any, opts: Record<string, any>, variant: string): Record<string, unknown> {
  if (!seq) {
    return failResult('marker', 'NO_SEQUENCE', 'Nenhuma sequ\u00eancia aberta no Premiere.');
  }

  var playheadSec = getPlayheadSeconds(seq);
  var marker: any = null;
  var targetKind = 'sequence';
  var markerTime = playheadSec;

  if (variant === 'alt') {
    var sel = typeof seq.getSelection === 'function' ? seq.getSelection() || [] : [];
    if (colLen(sel) > 0 && sel[0]) {
      var clip = sel[0];
      if (clip.projectItem && typeof clip.projectItem.getMarkers === 'function') {
        try {
          var clipMarkers = clip.projectItem.getMarkers();
          if (clipMarkers && typeof clipMarkers.createMarker === 'function') {
            var inSec = readTimeSecondsSafe(clip.inPoint);
            markerTime = inSec !== null ? inSec : 0;
            marker = clipMarkers.createMarker(markerTime);
            targetKind = 'clip';
          }
        } catch (eClipMk) {}
      }
      if (!marker && seq.markers && typeof seq.markers.createMarker === 'function') {
        var clipStart = readTimeSecondsSafe(clip.start);
        markerTime = clipStart !== null ? clipStart : playheadSec;
        marker = seq.markers.createMarker(markerTime);
        targetKind = 'clip';
      }
    }
  }

  if (!marker) {
    if (!seq.markers || typeof seq.markers.createMarker !== 'function') {
      return failResult('marker', 'MARKERS_UNAVAILABLE', 'Marcadores da sequ\u00eancia indispon\u00edveis.');
    }
    markerTime = playheadSec;
    marker = seq.markers.createMarker(markerTime);
    targetKind = 'sequence';
  }

  if (!marker) {
    return failResult('marker', 'MARKER_CREATE_FAILED', 'Falha ao criar marcador.');
  }

  var mName = '';
  if (opts.markerName) {
    mName = String(opts.markerName);
  } else if (opts.name) {
    mName = String(opts.name);
  }
  if (mName) {
    try {
      marker.name = mName;
    } catch (eName) {}
  }
  if (opts.comments) {
    try {
      marker.comments = String(opts.comments);
    } catch (eCom) {}
  }

  var appliedColorIndex: number | null = null;
  if (typeof opts.colorIndex === 'number' && isFinite(opts.colorIndex)) {
    appliedColorIndex = Math.max(0, Math.round(opts.colorIndex));
    if (typeof marker.setColorByIndex === 'function') {
      try {
        marker.setColorByIndex(appliedColorIndex);
      } catch (eCol) {}
    }
  }

  return {
    ok: true,
    toolId: 'marker',
    data: {
      target: targetKind,
      timeSeconds: markerTime,
      colorIndex: appliedColorIndex,
    },
  };
}

function handleAnchorCenter(seq: any, opts: Record<string, any>): Record<string, unknown> {
  if (!seq) {
    return failResult('anchor-center', 'NO_SEQUENCE', 'Nenhuma sequ\u00eancia aberta no Premiere.');
  }
  var videos = getSelectedVideoClipsWithTracks(seq);
  if (videos.length === 0) {
    return failResult('anchor-center', 'NO_SELECTION', 'Selecione pelo menos um clipe de v\u00eddeo na timeline.');
  }

  var targetAnchor = resolveAnchorCornerTarget(opts);
  var updatedCount = 0;

  for (var i = 0; i < videos.length; i++) {
    var clip = videos[i].clip;
    var motionComp = findMotionComponent(clip);
    if (!motionComp || !motionComp.properties) continue;

    var posProp = findPropByIdxOrNames(motionComp, 0, ['position', 'posi\u00e7\u00e3o', 'posicao']);
    var scaleProp = findPropByIdxOrNames(motionComp, 1, ['scale', 'scale height', 'escala', 'altura da escala']);
    var scaleWidthProp =
      colLen(motionComp.properties) > 2
        ? findPropByIdxOrNames(motionComp, 2, ['scale width', 'largura da escala'])
        : null;
    var uniformProp =
      colLen(motionComp.properties) > 3
        ? findPropByIdxOrNames(motionComp, 3, ['uniform scale', 'escala uniforme'])
        : null;
    var rotProp =
      colLen(motionComp.properties) > 4
        ? findPropByIdxOrNames(motionComp, 4, ['rotation', 'rota\u00e7\u00e3o', 'rotacao'])
        : null;
    var anchorProp =
      colLen(motionComp.properties) > 5
        ? findPropByIdxOrNames(motionComp, 5, ['anchor point', 'ponto de ancoragem'])
        : findPropByIdxOrNames(motionComp, -1, ['anchor point', 'ponto de ancoragem']);

    if (!posProp || !anchorProp) continue;

    var curAnchor = readPoint2DValue(anchorProp, [0.5, 0.5]);
    var curPos = readPoint2DValue(posProp, [0.5, 0.5]);
    var scaleY = readScalarNumberValue(scaleProp, 100);
    var isUniform = true;
    if (uniformProp && typeof uniformProp.getValue === 'function') {
      try {
        isUniform = Boolean(uniformProp.getValue());
      } catch (eUni) {}
    }
    var scaleX = !isUniform && scaleWidthProp ? readScalarNumberValue(scaleWidthProp, scaleY) : scaleY;
    var rotDeg = readScalarNumberValue(rotProp, 0);

    var compRes = computeAnchorCompensation(curAnchor, targetAnchor, curPos, scaleX, scaleY, rotDeg);

    var anchorIsTv = typeof anchorProp.isTimeVarying === 'function' ? Boolean(anchorProp.isTimeVarying()) : false;
    var posIsTv = typeof posProp.isTimeVarying === 'function' ? Boolean(posProp.isTimeVarying()) : false;

    writePropValueOrKeyAtPlayhead(seq, clip, anchorProp, compRes.anchor);

    if (!anchorIsTv && posIsTv && typeof posProp.getKeys === 'function' && typeof posProp.getValueAtKey === 'function' && typeof posProp.setValueAtKey === 'function') {
      var dPosX = compRes.position[0] - curPos[0];
      var dPosY = compRes.position[1] - curPos[1];
      var pKeys = posProp.getKeys() || [];
      for (var k = 0; k < colLen(pKeys); k++) {
        try {
          var kt = pKeys[k];
          var kv = posProp.getValueAtKey(kt);
          if (isArrayVal(kv) && kv.length >= 2) {
            posProp.setValueAtKey(
              kt,
              [Number(kv[0]) + dPosX, Number(kv[1]) + dPosY],
              k === colLen(pKeys) - 1,
            );
          }
        } catch (ePk) {}
      }
    } else {
      writePropValueOrKeyAtPlayhead(seq, clip, posProp, compRes.position);
    }
    updatedCount++;
  }

  if (updatedCount === 0) {
    return failResult('anchor-center', 'MOTION_COMPONENT_NOT_FOUND', 'Componente Motion com Anchor Point n\u00e3o encontrado.');
  }

  return {
    ok: true,
    toolId: 'anchor-center',
    data: {
      updatedCount: updatedCount,
      anchor: targetAnchor,
    },
  };
}

function handleStaggerClips(seq: any, opts: Record<string, any>): Record<string, unknown> {
  if (!seq) {
    return failResult('stagger-clips', 'NO_SEQUENCE', 'Nenhuma sequ\u00eancia aberta no Premiere.');
  }
  var sel = typeof seq.getSelection === 'function' ? seq.getSelection() || [] : [];
  var selLen = colLen(sel);
  if (selLen === 0) {
    return failResult('stagger-clips', 'NO_SELECTION', 'Selecione pelo menos um clipe para escalonar.');
  }

  var stepFrames = 3;
  if (typeof opts.frames === 'number' && isFinite(opts.frames)) {
    stepFrames = Math.max(1, Math.min(120, Math.round(opts.frames)));
  }

  var vMatches = getSelectedVideoClipsWithTracks(seq);
  var clipById: Record<string, any> = {};
  var linkedAudioMap: Record<string, any[]> = {};
  var staggerInputs: StaggerClipInput[] = [];
  var seenClipObjs: any[] = [];

  function markSeen(cl: any): void {
    if (indexOfDomClip(seenClipObjs, cl) < 0) {
      seenClipObjs.push(cl);
    }
  }
  function isSeen(cl: any): boolean {
    return indexOfDomClip(seenClipObjs, cl) >= 0;
  }

  for (var v = 0; v < vMatches.length; v++) {
    var vc = vMatches[v].clip;
    if (isSeen(vc)) continue;
    markSeen(vc);

    var vid = getClipStableId(vc, 'v', vMatches[v].trackIndex, v);
    if (clipById[vid]) vid = 'v:' + vMatches[v].trackIndex + ':' + v + ':' + staggerInputs.length;
    clipById[vid] = vc;

    var vStart = readTimeTicksSafe(vc.start);
    var vEnd = readTimeTicksSafe(vc.end);
    if (vStart === null) vStart = 0;
    if (vEnd === null) vEnd = vStart;

    staggerInputs.push({
      id: vid,
      startTicks: vStart,
      endTicks: vEnd,
      trackIndex: vMatches[v].trackIndex,
    });

    if (typeof vc.getLinkedItems === 'function') {
      try {
        var linked = vc.getLinkedItems() || [];
        for (var li = 0; li < colLen(linked); li++) {
          var lClip = linked[li];
          if (!lClip || isSameDomClip(lClip, vc)) continue;
          markSeen(lClip);
          if (!linkedAudioMap[vid]) linkedAudioMap[vid] = [];
          if (indexOfDomClip(linkedAudioMap[vid], lClip) < 0) {
            linkedAudioMap[vid].push(lClip);
          }
        }
      } catch (eLk) {}
    }
  }

  // Also include any unlinked selected audio clips (or all audio clips when only audio is selected)
  var vTrackCount = seq.videoTracks ? colLen(seq.videoTracks) : 0;
  for (var s = 0; s < selLen; s++) {
    var sClip = sel[s];
    if (!sClip || isSeen(sClip)) continue;
    markSeen(sClip);

    var foundATrack = findTrackClipIndex(seq.audioTracks, sClip);
    var aTrackIdx = vTrackCount + (foundATrack >= 0 ? foundATrack : 0);

    var aid = getClipStableId(sClip, 'a', aTrackIdx, s);
    if (clipById[aid]) aid = 'a:' + aTrackIdx + ':' + s + ':' + staggerInputs.length;
    clipById[aid] = sClip;

    var aStart = readTimeTicksSafe(sClip.start);
    var aEnd = readTimeTicksSafe(sClip.end);
    if (aStart === null) aStart = 0;
    if (aEnd === null) aEnd = aStart;

    staggerInputs.push({
      id: aid,
      startTicks: aStart,
      endTicks: aEnd,
      trackIndex: aTrackIdx,
    });
  }

  var tpf = resolveSequenceTicksPerFrame(seq);
  var positions = computeStaggerTimelinePositions(staggerInputs, stepFrames, tpf);
  var movedCount = 0;

  // Apply rightward shifts in reverse order so earlier clips never collide with later unshifted clips
  for (var p = positions.length - 1; p >= 0; p--) {
    var pos = positions[p];
    if (pos.deltaTicks === 0) continue;
    var mainClip = clipById[pos.id];
    if (mainClip && shiftClipByTicks(mainClip, pos.deltaTicks, pos.targetStartTicks)) {
      movedCount++;
    }
    var extras = linkedAudioMap[pos.id];
    if (extras) {
      for (var ex = 0; ex < extras.length; ex++) {
        var exClip = extras[ex];
        var exStart = readTimeTicksSafe(exClip.start);
        var exTarget = (exStart !== null ? exStart : 0) + pos.deltaTicks;
        shiftClipByTicks(exClip, pos.deltaTicks, exTarget);
      }
    }
  }

  return {
    ok: true,
    toolId: 'stagger-clips',
    data: {
      movedCount: movedCount,
      frames: stepFrames,
      totalClips: positions.length,
    },
  };
}

/**
 * Executes one of the 14 native Valet tools against the active Premiere Pro
 * project/sequence, returning a structured `{ ok, toolId, ... }` result without
 * throwing uncaught exceptions or calling `alert()`.
 */
export function executeValetToolAction(rawOpts: unknown): Record<string, unknown> {
  var parsed = parseArgObj(rawOpts);
  if (!parsed.ok) {
    return failResult('', 'INVALID_ARGS', 'Argumentos JSON inv\u00e1lidos.');
  }

  var opts = parsed.obj;
  var toolId = trimStr(opts.toolId);
  var variant = opts.variant === 'alt' || opts.variant === 'shift' ? String(opts.variant) : 'default';
  var placement: string =
    opts.placement === 'top' || opts.placement === 'first-free' || opts.placement === 'above-selection'
      ? String(opts.placement)
      : 'above-selection';

  var proj = typeof app !== 'undefined' && app && app.project ? app.project : null;
  var seq = proj ? proj.activeSequence || null : null;

  try {
    if (toolId === 'new-seq') return handleNewSeq(proj, opts, variant);
    if (toolId === 'adj-layer') return handleSyntheticInsert('adj-layer', proj, seq, opts, placement);
    if (toolId === 'solid') return handleSyntheticInsert('solid', proj, seq, opts, placement);
    if (toolId === 'text-mogrt') return handleTextMogrt(seq, opts, placement);
    if (toolId === 'nest') return handleNest(proj, seq);
    if (toolId === 'freeze-frame') return handleFreezeFrame(proj, seq, opts, variant, placement);
    if (toolId === 'paste-image') return handlePasteImage(proj, seq, opts, placement);
    if (toolId === 'flip') return handleFlip(seq, variant);
    if (toolId === 'remove-ease') return handleRemoveEase(seq);
    if (toolId === 'fill-frame') return handleFillFrame(seq, variant);
    if (toolId === 'close-gaps') return handleCloseGaps(seq, variant);
    if (toolId === 'marker') return handleMarker(seq, opts, variant);
    if (toolId === 'anchor-center') return handleAnchorCenter(seq, opts);
    if (toolId === 'stagger-clips') return handleStaggerClips(seq, opts);

    return failResult(toolId, 'UNKNOWN_TOOL', 'Ferramenta do Valet desconhecida: ' + toolId);
  } catch (err) {
    var msg = err && (err as Error).message ? String((err as Error).message) : String(err);
    return failResult(toolId, 'EXECUTION_FAILED', msg || 'Erro inesperado ao executar ferramenta.');
  }
}
