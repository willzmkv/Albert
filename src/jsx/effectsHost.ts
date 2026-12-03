import { revertBricksDropAndLocateAnchor } from './importer';

declare var $: any;
declare var app: any;
declare var qe: any;
declare var Time: any;

var EFFECT_TICKS_PER_SEC = 254016000000;

var MATCHNAME_ALIASES: Record<string, string[]> = {
  'AE.ADBE Geometry2': ['Transform', 'Transformacao', 'Transforma\u00e7\u00e3o'],
  'AE.ADBE Gaussian Blur 2': ['Gaussian Blur', 'Desfoque gaussiano'],
  'AE.ADBE Lumetri': ['Lumetri Color', 'Cor de Lumetri'],
  'AE.ADBE Sharpen': ['Sharpen', 'Tornar nitido', 'Tornar n\u00edtido'],
  'AE.ADBE Unsharp Mask2': ['Unsharp Mask', 'M\u00e1scara de nitidez'],
  'AE.ADBE Ultra Key': ['Ultra Key', 'Chave ultra'],
  'AE.ADBE Tint': ['Tint', 'Matiz'],
  'AE.ADBE Black & White': ['Black & White', 'Preto e branco'],
  'AE.ADBE Crop': ['Crop', 'Cortar'],
  'AE.ADBE Mirror': ['Mirror', 'Espelhar'],
  'AE.ADBE Posterize Time': ['Posterize Time', 'Tempo de posteriza\u00e7\u00e3o'],
  'AE.ADBE Warp Stabilizer': ['Warp Stabilizer', 'Estabilizador de distor\u00e7\u00e3o'],
  'AE.AE_Impact_Push': ['Push', 'Impact Push', 'Push (Legacy)', 'Empurrar'],
  'AE.AE_Impact_Glitch': ['Glitch', 'Impact Glitch'],
  'AE.AE_Impact_Dissolve': ['Cross Dissolve', 'Dissolve'],
  'AE.AE_Impact_VHS_Damage': ['VHS Damage', 'Impact VHS Damage'],
  'AE.AE_Impact_Whip': ['Whip', 'Impact Whip'],
  'AE.AE_Impact_BlurDissolve': ['Blur Dissolve', 'Impact Blur Dissolve'],
  'AE.ADBE Push': ['Push', 'Push (Legacy)', 'Empurrar'],
  'AE.BCC Damaged TV DissolvePrTr': ['BCC Damaged TV Dissolve', 'BCC Damaged TV'],
  'AE.BCC_VIDEOGLITCHDISSOLVE': ['BCC+Video Glitch Dissolve', 'BCC Video Glitch Dissolve'],
  'AE.ADBE Cross Dissolve New': ['Cross Dissolve', 'Dissolu\u00e7\u00e3o cruzada'],
  'AE.ADBE Additive Dissolve': ['Additive Dissolve', 'Dissolu\u00e7\u00e3o aditiva'],
  'AE.ADBE Dip To Black': ['Dip to Black', 'Mergulhar para preto'],
  'AE.ADBE Dip To White': ['Dip to White', 'Mergulhar para branco'],
  'AE.ADBE Cross Zoom': ['Cross Zoom', 'Zoom cruzado'],
  'AE.ADBE Constant Power': ['Constant Power', 'Pot\u00eancia constante'],
  'AE.ADBE Constant Gain': ['Constant Gain', 'Ganho constante'],
  'AE.ADBE Exponential Fade': ['Exponential Fade', 'Fade exponencial'],
};

function ensureQeReady(): void {
  try {
    app.enableQE();
  } catch (e) {}
}

function toStringList(col: any): string[] {
  var out: string[] = [];
  if (!col) return out;
  var len = 0;
  if (typeof col.length === 'number') {
    len = col.length;
  } else if (typeof col.numItems === 'number') {
    len = col.numItems;
  }
  for (var i = 0; i < len; i++) {
    try {
      var val = col[i];
      if (typeof val === 'string' && val) {
        out.push(val);
      } else if (val && val.name) {
        out.push(String(val.name));
      }
    } catch (eItem) {}
  }
  return out;
}

function isArrayLike(val: any): boolean {
  return Boolean(val && typeof val === 'object' && typeof val.length === 'number');
}

function tryReadColor(prop: any): number[] | null {
  try {
    var val = prop.getValue();
    if (typeof val !== 'number') return null;
    if (typeof prop.getColorValue !== 'function') return null;
    var rgba = prop.getColorValue();
    if (isArrayLike(rgba) && rgba.length >= 4) {
      return [Number(rgba[0]), Number(rgba[1]), Number(rgba[2]), Number(rgba[3])];
    }
  } catch (e) {}
  return null;
}

function isIntrinsicEffectMatchName(matchName: string): boolean {
  var m = String(matchName || '');
  return (
    m === 'AE.ADBE Motion' ||
    m === 'AE.ADBE Opacity' ||
    m === 'AE.ADBE Time Remapping' ||
    m.indexOf('ADBE Volume') === 0 ||
    m.indexOf('ADBE Channel Mixer Intrinsic') === 0 ||
    m.indexOf('ADBE Pan') === 0
  );
}

function findDomClipWithTrack(
  seq: any,
  clipNodeId?: string,
  targetClipRef?: any,
): {
  clip: any;
  trackType: 'video' | 'audio';
  trackIndex: number;
} | null {
  if (!seq) return null;
  var targetId = clipNodeId ? String(clipNodeId) : '';
  var firstSelected = targetClipRef || null;
  try {
    var sel = seq.getSelection ? seq.getSelection() || [] : [];
    if (!targetId && !firstSelected && sel.length > 0) {
      // Prefer video track item if both linked video + audio are selected
      firstSelected = sel[0];
      for (var s = 0; s < sel.length; s++) {
        if (String(sel[s].mediaType || '').toLowerCase() !== 'audio') {
          firstSelected = sel[s];
          break;
        }
      }
      targetId = String(firstSelected.nodeId || '');
    }
  } catch (e) {}

  if (seq.videoTracks) {
    for (var vt = 0; vt < seq.videoTracks.numTracks; vt++) {
      var vTrack = seq.videoTracks[vt];
      for (var vc = 0; vc < vTrack.clips.numItems; vc++) {
        var vClip = vTrack.clips[vc];
        if (targetId && String(vClip.nodeId || '') === targetId) {
          return { clip: vClip, trackType: 'video', trackIndex: vt };
        }
        if (firstSelected && vClip === firstSelected) {
          return { clip: vClip, trackType: 'video', trackIndex: vt };
        }
      }
    }
  }

  if (seq.audioTracks) {
    for (var at = 0; at < seq.audioTracks.numTracks; at++) {
      var aTrack = seq.audioTracks[at];
      for (var ac = 0; ac < aTrack.clips.numItems; ac++) {
        var aClip = aTrack.clips[ac];
        if (targetId && String(aClip.nodeId || '') === targetId) {
          return { clip: aClip, trackType: 'audio', trackIndex: at };
        }
        if (firstSelected && aClip === firstSelected) {
          return { clip: aClip, trackType: 'audio', trackIndex: at };
        }
      }
    }
  }

  if (firstSelected) {
    return {
      clip: firstSelected,
      trackType: String(firstSelected.mediaType || '').toLowerCase() === 'audio' ? 'audio' : 'video',
      trackIndex: 0,
    };
  }
  return null;
}

function buildClipIdentityKey(
  clip: any,
  trackType: 'video' | 'audio',
  trackIndex: number,
): string {
  var nid = clip && clip.nodeId ? String(clip.nodeId) : '';
  var ticks = clip && clip.start && clip.start.ticks != null ? String(clip.start.ticks) : '';
  return trackType + ':' + trackIndex + ':' + nid + ':' + ticks;
}

function getAllSelectedClipMatches(seq: any, targetMedia?: 'video' | 'audio' | 'any'): Array<{
  clip: any;
  trackType: 'video' | 'audio';
  trackIndex: number;
}> {
  var result: Array<{ clip: any; trackType: 'video' | 'audio'; trackIndex: number }> = [];
  if (!seq || !seq.getSelection) return result;
  var sel = seq.getSelection() || [];
  var seenKeys: Record<string, boolean> = {};
  var seenClips: any[] = [];

  for (var i = 0; i < sel.length; i++) {
    var selClip = sel[i];
    if (!selClip) continue;
    var found = findDomClipWithTrack(seq, String(selClip.nodeId || ''), selClip);
    if (!found) continue;
    if (targetMedia && targetMedia !== 'any' && found.trackType !== targetMedia) {
      continue;
    }

    var idKey = buildClipIdentityKey(found.clip, found.trackType, found.trackIndex);
    var alreadySeenRef = false;
    for (var s = 0; s < seenClips.length; s++) {
      if (seenClips[s] === found.clip) {
        alreadySeenRef = true;
        break;
      }
    }
    if (seenKeys[idKey] || alreadySeenRef) continue;
    seenKeys[idKey] = true;
    seenClips.push(found.clip);
    result.push(found);
  }
  return result;
}

function getQeTrackItemAt(qeTrack: any, idx: number): any {
  if (!qeTrack) return null;
  if (typeof qeTrack.getItemAt === 'function') return qeTrack.getItemAt(idx);
  if (qeTrack.items) return qeTrack.items[idx];
  return null;
}

function readTimeSecondsSafe(tObj: any): number | null {
  if (!tObj) return null;
  if (typeof tObj.seconds === 'number' && isFinite(tObj.seconds)) return Number(tObj.seconds);
  if (typeof tObj.secs === 'number' && isFinite(tObj.secs)) return Number(tObj.secs);
  if (tObj.ticks != null) {
    var tk = Number(tObj.ticks);
    if (isFinite(tk)) return tk / EFFECT_TICKS_PER_SEC;
  }
  return null;
}

function findMatchingQeClip(
  qeSeq: any,
  domClip: any,
  trackType: 'video' | 'audio',
  trackIndex: number,
): any {
  if (!qeSeq || !domClip) return null;
  var qeTrack: any = null;
  if (trackType === 'audio') {
    if (qeSeq.getAudioTrackAt) qeTrack = qeSeq.getAudioTrackAt(trackIndex);
  } else if (qeSeq.getVideoTrackAt) {
    qeTrack = qeSeq.getVideoTrackAt(trackIndex);
  }
  if (!qeTrack) return null;

  var count = typeof qeTrack.numItems === 'number' ? qeTrack.numItems : 0;
  var domStartTicks = domClip.start && domClip.start.ticks != null ? Number(domClip.start.ticks) : NaN;
  var domStartSec = readTimeSecondsSafe(domClip.start);
  var domName = String(domClip.name || '');

  var fallbackByName = null;
  for (var i = 0; i < count; i++) {
    var item = getQeTrackItemAt(qeTrack, i);
    if (!item || String(item.type || '') === 'Empty') continue;
    if (isFinite(domStartTicks) && item.start && item.start.ticks != null) {
      var itemTicks = Number(item.start.ticks);
      if (isFinite(itemTicks) && Math.abs(itemTicks - domStartTicks) < 1300000) {
        return item;
      }
    }
    var itemSec = readTimeSecondsSafe(item.start);
    if (domStartSec !== null && itemSec !== null && Math.abs(itemSec - domStartSec) < 0.005) {
      return item;
    }
    if (!fallbackByName && String(item.name || '') === domName) {
      fallbackByName = item;
    }
  }
  return fallbackByName;
}

function trimSpaces(str: string): string {
  return String(str || '').replace(/^\s+|\s+$/g, '');
}

function normalizeLookupKey(str: string): string {
  return trimSpaces(str).replace(/\s+/g, ' ').toLowerCase();
}

function lookupQeItemWithFallbacks(
  getterName: string,
  listFnName: string,
  rawCandidates: string[],
): any {
  if (typeof qe === 'undefined' || !qe || !qe.project) return null;
  var getter = qe.project[getterName];
  if (typeof getter !== 'function') return null;

  var candidates: string[] = [];
  var seenCand: Record<string, boolean> = {};
  for (var i = 0; i < rawCandidates.length; i++) {
    var raw = String(rawCandidates[i] || '');
    if (raw && !seenCand[raw]) {
      seenCand[raw] = true;
      candidates.push(raw);
    }
    var trimmed = trimSpaces(raw);
    if (trimmed && !seenCand[trimmed]) {
      seenCand[trimmed] = true;
      candidates.push(trimmed);
    }
  }

  // 1. Prefer matching against Premiere's authoritative installed QE list first.
  // This avoids Adobe QE empty-stub objects returned by getter(wrongName) and also works
  // even when valid QEVideoTransition objects omit `.name`.
  if (typeof qe.project[listFnName] === 'function') {
    try {
      var list = toStringList(qe.project[listFnName]());
      for (var k = 0; k < candidates.length; k++) {
        var normCand = normalizeLookupKey(candidates[k]);
        if (!normCand) continue;
        for (var lIdx = 0; lIdx < list.length; lIdx++) {
          if (normalizeLookupKey(list[lIdx]) === normCand) {
            var matched = qe.project[getterName](list[lIdx]);
            if (matched) return matched;
          }
        }
      }
      // Second pass: allow category-prefixed list names like "Film Impact\\Push"
      for (var k2 = 0; k2 < candidates.length; k2++) {
        var normCand2 = normalizeLookupKey(candidates[k2]);
        if (!normCand2) continue;
        for (var l2 = 0; l2 < list.length; l2++) {
          var leaf = String(list[l2] || '').replace(/^.*[/\\]/, '');
          if (normalizeLookupKey(leaf) === normCand2) {
            var matchedLeaf = qe.project[getterName](list[l2]);
            if (matchedLeaf) return matchedLeaf;
          }
        }
      }
    } catch (eList) {}
  }

  // 2. Fallback to direct getter (e.g., hidden plugins or environments without listFn).
  // Adobe QE wrappers return empty stub objects ({ name: "" }) for missing plugins,
  // so direct.name must be non-empty here.
  for (var c = 0; c < candidates.length; c++) {
    try {
      var direct = qe.project[getterName](candidates[c]);
      if (direct && direct.name && trimSpaces(String(direct.name)) !== '') {
        return direct;
      }
    } catch (e) {}
  }

  return null;
}

function buildPluginLookupCandidates(
  displayName: string,
  matchName?: string,
  instanceName?: string,
): string[] {
  var candidates: string[] = [];
  var cleanDisp = trimSpaces(displayName);
  if (cleanDisp) candidates.push(cleanDisp);
  if (displayName && displayName !== cleanDisp) candidates.push(displayName);
  if (instanceName && instanceName !== displayName && instanceName !== cleanDisp) {
    candidates.push(instanceName);
  }
  if (matchName && MATCHNAME_ALIASES[matchName]) {
    var al = MATCHNAME_ALIASES[matchName];
    for (var a = 0; a < al.length; a++) {
      candidates.push(al[a]);
    }
  }
  if (matchName && matchName.indexOf('Impact') >= 0 && cleanDisp && cleanDisp.indexOf('Impact') !== 0) {
    candidates.push('Impact ' + cleanDisp);
  }
  if (matchName) {
    var noAe = matchName.replace(/^AE\./, '').replace(/PrTr$/i, '').replace(/_/g, ' ');
    candidates.push(noAe);
    candidates.push(matchName);
  }
  return candidates;
}

function resolveQeEffect(
  mediaType: 'video' | 'audio',
  displayName: string,
  matchName?: string,
  instanceName?: string,
): any {
  var getterName = mediaType === 'audio' ? 'getAudioEffectByName' : 'getVideoEffectByName';
  var listFnName = mediaType === 'audio' ? 'getAudioEffectList' : 'getVideoEffectList';
  var candidates = buildPluginLookupCandidates(displayName, matchName, instanceName);
  return lookupQeItemWithFallbacks(getterName, listFnName, candidates);
}

function resolveQeTransition(
  mediaType: 'video' | 'audio',
  displayName: string,
  matchName?: string,
  instanceName?: string,
): any {
  var getterName = mediaType === 'audio' ? 'getAudioTransitionByName' : 'getVideoTransitionByName';
  var listFnName = mediaType === 'audio' ? 'getAudioTransitionList' : 'getVideoTransitionList';
  var candidates = buildPluginLookupCandidates(displayName, matchName, instanceName);
  return lookupQeItemWithFallbacks(getterName, listFnName, candidates);
}

function resolveSequenceFpsForEffects(seq: any): number {
  try {
    var s = seq.getSettings ? seq.getSettings() : null;
    if (s && s.videoFrameRate && s.videoFrameRate.ticks) {
      return EFFECT_TICKS_PER_SEC / Number(s.videoFrameRate.ticks);
    }
  } catch (e) {}
  return 30;
}

function resolveClipTimeFrame(seq: any, clip: any): {
  seqStartTicks: number;
  seqEndTicks: number;
  seqSpanTicks: number;
  srcInTicks: number;
  srcOutTicks: number;
  srcSpanTicks: number;
  ticksPerFrame: number;
} {
  var seqStartTicks = clip && clip.start && clip.start.ticks != null ? Number(clip.start.ticks) : 0;
  var seqEndTicks = clip && clip.end && clip.end.ticks != null ? Number(clip.end.ticks) : seqStartTicks;
  var seqSpanTicks = seqEndTicks - seqStartTicks;
  var srcInTicks =
    clip && clip.inPoint && clip.inPoint.ticks != null ? Number(clip.inPoint.ticks) : seqStartTicks;
  var srcOutTicks =
    clip && clip.outPoint && clip.outPoint.ticks != null
      ? Number(clip.outPoint.ticks)
      : srcInTicks + seqSpanTicks;
  var srcSpanTicks = srcOutTicks - srcInTicks;
  if (!isFinite(srcSpanTicks) || srcSpanTicks <= 0) {
    srcSpanTicks = seqSpanTicks > 0 ? seqSpanTicks : 0;
  }

  var fps = resolveSequenceFpsForEffects(seq);
  var ticksPerFrame = fps > 0 ? EFFECT_TICKS_PER_SEC / fps : Math.round(EFFECT_TICKS_PER_SEC / 30);

  return {
    seqStartTicks: seqStartTicks,
    seqEndTicks: seqEndTicks,
    seqSpanTicks: seqSpanTicks,
    srcInTicks: srcInTicks,
    srcOutTicks: srcOutTicks,
    srcSpanTicks: srcSpanTicks,
    ticksPerFrame: ticksPerFrame,
  };
}

function resolveClipKeyTimeForPlayhead(
  seq: any,
  clip: any,
): { timeObj: any; ticksNum: number; halfFrameTicks: number } {
  var frame = resolveClipTimeFrame(seq, clip);
  var ratio = 0;
  try {
    var pos = seq && seq.getPlayerPosition ? seq.getPlayerPosition() : null;
    if (pos && pos.ticks != null) {
      var posTicks = Number(pos.ticks);
      if (isFinite(posTicks) && frame.seqSpanTicks > 0) {
        ratio = Math.max(0, Math.min(1, (posTicks - frame.seqStartTicks) / frame.seqSpanTicks));
      } else if (isFinite(posTicks) && frame.seqSpanTicks <= 0) {
        var relTicks = posTicks - frame.seqStartTicks;
        if (relTicks < 0) relTicks = 0;
        var directTime = new Time();
        directTime.ticks = String(Math.round(frame.srcInTicks + relTicks));
        return {
          timeObj: directTime,
          ticksNum: frame.srcInTicks + relTicks,
          halfFrameTicks: frame.ticksPerFrame * 0.55,
        };
      }
    }
  } catch (ePos) {}

  var keyTicks = frame.srcInTicks + frame.srcSpanTicks * ratio;
  var tObj = new Time();
  tObj.ticks = String(Math.round(keyTicks));
  return {
    timeObj: tObj,
    ticksNum: keyTicks,
    halfFrameTicks: frame.ticksPerFrame * 0.55,
  };
}

function readPropKeyframesSafe(
  prop: any,
  kind: string,
  fallbackValue: unknown,
  keyBaseTicks: number,
  keySpan: number,
): Array<Record<string, unknown>> {
  var kfsOut: Array<Record<string, unknown>> = [];
  if (!prop || !prop.getKeys) return kfsOut;
  try {
    var keys = prop.getKeys() || [];
    for (var k = 0; k < keys.length; k++) {
      var kt = keys[k];
      var kTicks = Number(kt.ticks);
      var kVal: unknown = fallbackValue;
      try {
        if (kind === 'color' && prop.getColorValueAtKey) {
          kVal = prop.getColorValueAtKey(kt);
        } else if (prop.getValueAtKey) {
          kVal = prop.getValueAtKey(kt);
        }
      } catch (eKv) {}
      if (isArrayLike(kVal)) {
        var arr: number[] = [];
        for (var idx = 0; idx < (kVal as any[]).length; idx++) {
          arr.push(Number((kVal as any[])[idx]));
        }
        kVal = arr;
      }
      var ratio = keySpan > 0 ? Math.max(0, Math.min(1, (kTicks - keyBaseTicks) / keySpan)) : 0;
      var relSec = (kTicks - keyBaseTicks) / EFFECT_TICKS_PER_SEC;
      var interp = 0;
      try {
        if (prop.getInterpolationTypeAtKey) interp = Number(prop.getInterpolationTypeAtKey(kt));
      } catch (e) {}
      kfsOut.push({
        ticks: String(kt.ticks || Math.round(kTicks)),
        offsetRatio: ratio,
        relSeconds: relSec,
        value: kVal,
        interp: interp,
      });
    }
  } catch (e) {}
  return kfsOut;
}

function readParamSnapshot(
  prop: any,
  paramIndex: number,
  clipStartTicks = 0,
  clipSpan = 0,
  includeKeyframes = false,
): Record<string, unknown> {
  var displayName = String(prop.displayName || 'Param ' + (paramIndex + 1));
  var colorVal = tryReadColor(prop);
  var rawVal: unknown = null;
  var kind = 'opaque';

  try {
    rawVal = prop.getValue();
  } catch (e) {
    rawVal = null;
  }

  if (colorVal !== null) {
    kind = 'color';
  } else if (typeof rawVal === 'boolean') {
    kind = 'boolean';
  } else if (typeof rawVal === 'number') {
    kind = 'number';
  } else if (isArrayLike(rawVal)) {
    kind = 'point2d';
    var arrOut: number[] = [];
    for (var k = 0; k < (rawVal as any[]).length; k++) {
      arrOut.push(Number((rawVal as any[])[k]));
    }
    rawVal = arrOut;
  }

  var isTV = false;
  var keyCount = 0;
  var keyframes: Array<Record<string, unknown>> | undefined = undefined;
  try {
    isTV = prop.isTimeVarying ? Boolean(prop.isTimeVarying()) : false;
    if (isTV && prop.getKeys) {
      if (includeKeyframes) {
        keyframes = readPropKeyframesSafe(prop, kind, rawVal, clipStartTicks, clipSpan);
        keyCount = keyframes.length;
      } else {
        var ks = prop.getKeys();
        keyCount = ks ? ks.length : 0;
      }
    }
  } catch (e) {}

  var minVal: number | undefined = undefined;
  var maxVal: number | undefined = undefined;
  try {
    if (kind === 'number') {
      if (typeof prop.getMinValue === 'function') {
        var mn = Number(prop.getMinValue());
        if (isFinite(mn)) minVal = mn;
      }
      if (typeof prop.getMaxValue === 'function') {
        var mx = Number(prop.getMaxValue());
        if (isFinite(mx)) maxVal = mx;
      }
    }
  } catch (eB) {}

  return {
    paramIndex: paramIndex,
    displayName: displayName,
    kind: kind,
    value: rawVal,
    colorValue: colorVal || undefined,
    isTimeVarying: isTV,
    keyCount: keyCount,
    minValue: minVal,
    maxValue: maxVal,
    keyframes: keyframes,
  };
}

export function getInstalledEffectsAction(): Record<string, unknown> {
  ensureQeReady();
  var proj = typeof qe !== 'undefined' && qe && qe.project ? qe.project : null;
  if (!proj) {
    return {
      videoEffects: [],
      audioEffects: [],
      videoTransitions: [],
      audioTransitions: [],
    };
  }

  var ve: string[] = [];
  var ae: string[] = [];
  var vt: string[] = [];
  var at: string[] = [];
  try {
    if (proj.getVideoEffectList) ve = toStringList(proj.getVideoEffectList());
  } catch (e1) {}
  try {
    if (proj.getAudioEffectList) ae = toStringList(proj.getAudioEffectList());
  } catch (e2) {}
  try {
    if (proj.getVideoTransitionList) vt = toStringList(proj.getVideoTransitionList());
  } catch (e3) {}
  try {
    if (proj.getAudioTransitionList) at = toStringList(proj.getAudioTransitionList());
  } catch (e4) {}

  ve.sort();
  ae.sort();
  vt.sort();
  at.sort();

  return {
    videoEffects: ve,
    audioEffects: ae,
    videoTransitions: vt,
    audioTransitions: at,
  };
}

function getOrderFlagMap(kind: 'dom' | 'qe'): Record<string, boolean> {
  var key = kind === 'qe' ? '__albertQeReverseNonIntrinsic' : '__albertDomReverseNonIntrinsic';
  if (typeof $ !== 'undefined' && $) {
    if (!$[key]) $[key] = {};
    return $[key];
  }
  return {};
}

function getDetectedReverseFlag(kind: 'dom' | 'qe', mediaType: 'video' | 'audio'): boolean | undefined {
  var map = getOrderFlagMap(kind);
  if (typeof map[mediaType] === 'boolean') return map[mediaType];
  return undefined;
}

function setDetectedReverseFlag(kind: 'dom' | 'qe', mediaType: 'video' | 'audio', val: boolean): void {
  var map = getOrderFlagMap(kind);
  map[mediaType] = val;
}

function qeCompMatchesDomSpec(qComp: any, compMatch: string, compDisp: string): boolean {
  if (!qComp) return false;
  var qMatch = String(qComp.matchName || '');
  var qName = String(qComp.name || qComp.displayName || '');
  if (compMatch && qMatch && qMatch === compMatch) return true;
  if (compDisp && (qName === compDisp || qMatch === compDisp)) return true;
  if (compMatch && MATCHNAME_ALIASES[compMatch]) {
    var als = MATCHNAME_ALIASES[compMatch];
    for (var aIdx = 0; aIdx < als.length; aIdx++) {
      if (als[aIdx] === qName || als[aIdx] === qMatch) return true;
    }
  }
  return false;
}

function snapshotQeList(qeItem: any): Array<{ qeIndex: number; matchName: string; displayName: string }> {
  var out: Array<{ qeIndex: number; matchName: string; displayName: string }> = [];
  if (!qeItem || typeof qeItem.numComponents !== 'number' || !qeItem.getComponentAt) return out;
  for (var q = 0; q < qeItem.numComponents; q++) {
    var qc = qeItem.getComponentAt(q);
    if (!qc) continue;
    var qMatch = String(qc.matchName || '');
    var qName = String(qc.name || qc.displayName || qMatch || '');
    out.push({ qeIndex: q, matchName: qMatch, displayName: qName });
  }
  return out;
}

function snapshotNonIntrinsicDomList(
  clip: any,
): Array<{ domIndex: number; matchName: string; displayName: string }> {
  var out: Array<{ domIndex: number; matchName: string; displayName: string }> = [];
  if (!clip || !clip.components) return out;
  for (var c = 0; c < clip.components.numItems; c++) {
    var comp = clip.components[c];
    var m = String(comp.matchName || '');
    if (isIntrinsicEffectMatchName(m)) continue;
    var d = String(comp.displayName || m || '');
    out.push({ domIndex: c, matchName: m, displayName: d });
  }
  return out;
}

function snapshotNonIntrinsicQeList(
  qeItem: any,
): Array<{ qeIndex: number; matchName: string; displayName: string }> {
  var all = snapshotQeList(qeItem);
  var out: Array<{ qeIndex: number; matchName: string; displayName: string }> = [];
  for (var i = 0; i < all.length; i++) {
    var item = all[i];
    if (
      isIntrinsicEffectMatchName(item.matchName) ||
      item.displayName === 'Motion' ||
      item.displayName === 'Opacity' ||
      item.displayName === 'Time Remapping' ||
      item.displayName === 'Volume'
    ) {
      continue;
    }
    out.push(item);
  }
  return out;
}

function metaMatchesEntry(
  a: { matchName: string; displayName: string },
  b: { matchName: string; displayName: string },
): boolean {
  if (a.matchName && b.matchName && a.matchName === b.matchName) return true;
  if (a.displayName && b.displayName && a.displayName === b.displayName) return true;
  return false;
}

function calibrateOrderFromInsertDiff(
  kind: 'dom' | 'qe',
  mediaType: 'video' | 'audio',
  beforeList: Array<{ matchName: string; displayName: string }>,
  afterList: Array<{ matchName: string; displayName: string }>,
  _addedMatchName: string,
  _addedDisplayName: string,
): 'prepend' | 'append' | null {
  var lenB = beforeList.length;
  var lenA = afterList.length;
  if (lenB === 0 || lenA !== lenB + 1) return null;

  var samePrefix = true;
  for (var p = 0; p < lenB; p++) {
    if (!metaMatchesEntry(afterList[p], beforeList[p])) {
      samePrefix = false;
      break;
    }
  }
  var sameSuffix = true;
  for (var s = 0; s < lenB; s++) {
    if (!metaMatchesEntry(afterList[s + 1], beforeList[s])) {
      sameSuffix = false;
      break;
    }
  }

  if (sameSuffix && !samePrefix) {
    setDetectedReverseFlag(kind, mediaType, true);
    return 'prepend';
  }
  if (samePrefix && !sameSuffix) {
    setDetectedReverseFlag(kind, mediaType, false);
    return 'append';
  }
  return null;
}

function getIntrinsicSortRank(matchName: string, displayName: string): number {
  var m = String(matchName || '');
  var d = String(displayName || '');
  if (m === 'AE.ADBE Motion' || d === 'Motion' || d === 'Movimento') return 0;
  if (m === 'AE.ADBE Opacity' || d === 'Opacity' || d === 'Opacidade') return 1;
  if (m === 'AE.ADBE Time Remapping' || d === 'Time Remapping') return 2;
  return 10;
}

function getOrderedClipComponents(
  clip: any,
  qeItem: any,
  trackType: 'video' | 'audio',
): Array<{
  comp: any;
  domIndex: number;
  matchName: string;
  displayName: string;
  isIntrinsic: boolean;
}> {
  var intrinsics: Array<{
    comp: any;
    domIndex: number;
    matchName: string;
    displayName: string;
    isIntrinsic: boolean;
  }> = [];
  var nonIntrinsics: Array<{
    comp: any;
    domIndex: number;
    matchName: string;
    displayName: string;
    isIntrinsic: boolean;
    qeIndex: number;
  }> = [];

  if (!clip || !clip.components) return [];

  var qeComps = snapshotQeList(qeItem);
  var usedQe: Record<number, boolean> = {};

  for (var c = 0; c < clip.components.numItems; c++) {
    var comp = clip.components[c];
    var m = String(comp.matchName || '');
    var d = String(comp.displayName || m || 'Effect ' + (c + 1));
    var intr = isIntrinsicEffectMatchName(m);
    if (intr) {
      intrinsics.push({
        comp: comp,
        domIndex: c,
        matchName: m,
        displayName: d,
        isIntrinsic: true,
      });
    } else {
      var matchedQ = -1;
      for (var qIdx = 0; qIdx < qeComps.length; qIdx++) {
        if (usedQe[qIdx]) continue;
        var qc = qeItem.getComponentAt(qeComps[qIdx].qeIndex);
        if (qeCompMatchesDomSpec(qc, m, d)) {
          usedQe[qIdx] = true;
          matchedQ = qeComps[qIdx].qeIndex;
          break;
        }
      }
      nonIntrinsics.push({
        comp: comp,
        domIndex: c,
        matchName: m,
        displayName: d,
        isIntrinsic: false,
        qeIndex: matchedQ,
      });
    }
  }

  if (trackType === 'video') {
    intrinsics.sort(function (a, b) {
      var ra = getIntrinsicSortRank(a.matchName, a.displayName);
      var rb = getIntrinsicSortRank(b.matchName, b.displayName);
      if (ra !== rb) return ra - rb;
      return a.domIndex - b.domIndex;
    });
  }

  var allQeMatched = nonIntrinsics.length >= 2;
  for (var chk = 0; chk < nonIntrinsics.length; chk++) {
    if (nonIntrinsics[chk].qeIndex < 0) {
      allQeMatched = false;
      break;
    }
  }

  if (allQeMatched) {
    nonIntrinsics.sort(function (a, b) {
      return a.qeIndex - b.qeIndex;
    });
    if (getDetectedReverseFlag('qe', trackType) === true) {
      nonIntrinsics.reverse();
    }
  } else if (getDetectedReverseFlag('dom', trackType) === true && nonIntrinsics.length >= 2) {
    nonIntrinsics.reverse();
  }

  var ordered: Array<{
    comp: any;
    domIndex: number;
    matchName: string;
    displayName: string;
    isIntrinsic: boolean;
  }> = [];
  for (var i = 0; i < intrinsics.length; i++) ordered.push(intrinsics[i]);
  for (var j = 0; j < nonIntrinsics.length; j++) {
    ordered.push({
      comp: nonIntrinsics[j].comp,
      domIndex: nonIntrinsics[j].domIndex,
      matchName: nonIntrinsics[j].matchName,
      displayName: nonIntrinsics[j].displayName,
      isIntrinsic: false,
    });
  }
  return ordered;
}

export function getClipEffectsStateAction(): Record<string, unknown> {
  ensureQeReady();
  var seq = app.project ? app.project.activeSequence : null;
  var qeSeq = typeof qe !== 'undefined' && qe && qe.project ? qe.project.getActiveSequence() : null;
  if (!seq) {
    return {
      hasSequence: false,
      clipNodeId: null,
      clipName: null,
      mediaType: null,
      durationSeconds: 0,
      fps: 30,
      components: [],
    };
  }

  var fps = resolveSequenceFpsForEffects(seq);
  var match = findDomClipWithTrack(seq);
  if (!match || !match.clip || !match.clip.components) {
    return {
      hasSequence: true,
      clipNodeId: null,
      clipName: null,
      mediaType: null,
      durationSeconds: 0,
      fps: fps,
      components: [],
    };
  }

  var clip = match.clip;
  var qeItem = qeSeq ? findMatchingQeClip(qeSeq, clip, match.trackType, match.trackIndex) : null;
  var clipFrame = resolveClipTimeFrame(seq, clip);
  var clipStartTicks = clipFrame.seqStartTicks;
  var clipSpan = clipFrame.seqSpanTicks;
  var keyBaseTicks = clipFrame.srcInTicks;
  var keySpan = clipFrame.srcSpanTicks;
  var durationSeconds = 0;
  try {
    durationSeconds = Number(clip.end.seconds) - Number(clip.start.seconds);
  } catch (e) {}

  var playheadRatio = 0;
  try {
    var pos = seq.getPlayerPosition ? seq.getPlayerPosition() : null;
    if (pos && pos.ticks != null && clipSpan > 0) {
      playheadRatio = Math.max(0, Math.min(1, (Number(pos.ticks) - clipStartTicks) / clipSpan));
    }
  } catch (ePos) {}

  var ordered = getOrderedClipComponents(clip, qeItem, match.trackType);
  var components: Array<Record<string, unknown>> = [];
  for (var idx = 0; idx < ordered.length; idx++) {
    var entry = ordered[idx];
    var propsOut: Array<Record<string, unknown>> = [];

    if (entry.comp.properties) {
      for (var p = 0; p < entry.comp.properties.numItems; p++) {
        propsOut.push(readParamSnapshot(entry.comp.properties[p], p, keyBaseTicks, keySpan, true));
      }
    }

    components.push({
      componentIndex: entry.domIndex,
      displayName: entry.displayName,
      matchName: entry.matchName,
      mediaType: match.trackType,
      isIntrinsic: entry.isIntrinsic,
      properties: propsOut,
    });
  }

  return {
    hasSequence: true,
    clipNodeId: String(clip.nodeId || ''),
    clipName: String(clip.name || 'Clip'),
    mediaType: match.trackType,
    durationSeconds: durationSeconds > 0 ? durationSeconds : 0,
    fps: fps,
    playheadRatio: playheadRatio,
    sequenceWidth: Number(seq.frameSizeHorizontal || 1920),
    sequenceHeight: Number(seq.frameSizeVertical || 1080),
    components: components,
  };
}

function resolveCatalogQeEffect(
  effectName: string,
  effectKind: 'videoEffect' | 'audioEffect' | 'videoTransition' | 'audioTransition',
  matchName?: string,
  instanceName?: string,
): any {
  if (effectKind === 'videoTransition') {
    return resolveQeTransition('video', effectName, matchName, instanceName);
  }
  if (effectKind === 'audioTransition') {
    return resolveQeTransition('audio', effectName, matchName, instanceName);
  }
  if (effectKind === 'audioEffect') {
    return resolveQeEffect('audio', effectName, matchName, instanceName);
  }
  return resolveQeEffect('video', effectName, matchName, instanceName);
}

function padTwoDigits(n: number): string {
  var x = Math.floor(Math.max(0, n));
  return x < 10 ? '0' + String(x) : String(x);
}

function countTransitionsCol(col: any): number {
  if (!col) return -1;
  if (typeof col.numItems === 'number') return col.numItems;
  if (typeof col.numTracks === 'number') return col.numTracks;
  if (typeof col.length === 'number') return col.length;
  return -1;
}

function getQeTrackForTransition(
  qeSeq: any,
  trackType: 'video' | 'audio',
  trackIndex: number,
): any {
  if (!qeSeq) return null;
  try {
    if (trackType === 'audio' && qeSeq.getAudioTrackAt) {
      return qeSeq.getAudioTrackAt(trackIndex);
    }
    if (trackType === 'video' && qeSeq.getVideoTrackAt) {
      return qeSeq.getVideoTrackAt(trackIndex);
    }
  } catch (e) {}
  return null;
}

function snapshotTrackTransitions(domTrack: any, qeTrack: any): {
  hasApi: boolean;
  count: number;
  items: any[];
} {
  var items: any[] = [];
  if (domTrack && domTrack.transitions) {
    var col = domTrack.transitions;
    var domCount = countTransitionsCol(col);
    if (domCount >= 0) {
      for (var i = 0; i < domCount; i++) {
        items.push(col[i]);
      }
      return { hasApi: true, count: domCount, items: items };
    }
  }
  if (qeTrack && typeof qeTrack.numTransitions === 'number') {
    var qeCount = Number(qeTrack.numTransitions);
    if (isFinite(qeCount) && qeCount >= 0) {
      if (typeof qeTrack.getTransitionAt === 'function') {
        for (var q = 0; q < qeCount; q++) {
          try {
            var qTr = qeTrack.getTransitionAt(q);
            if (qTr) items.push(qTr);
          } catch (eQtr) {}
        }
      }
      return { hasApi: true, count: qeCount, items: items };
    }
  }
  return { hasApi: false, count: -1, items: items };
}

function findNewlyAddedTransitionItem(
  beforeList: any[],
  domTrack: any,
  qeTrack: any,
  nearCutTicks: number,
): any {
  var afterSnap = snapshotTrackTransitions(domTrack, qeTrack);
  var afterList = afterSnap.items;
  if (afterList.length === 0) return null;

  var bestNew: any = null;
  var bestDist = Infinity;
  for (var i = 0; i < afterList.length; i++) {
    var tr = afterList[i];
    var seenBefore = false;
    for (var b = 0; b < beforeList.length; b++) {
      if (beforeList[b] === tr) {
        seenBefore = true;
        break;
      }
      if (beforeList[b] && tr && beforeList[b].nodeId && tr.nodeId && beforeList[b].nodeId === tr.nodeId) {
        seenBefore = true;
        break;
      }
    }
    if (!seenBefore) {
      var sTicks = tr && tr.start && tr.start.ticks != null ? Number(tr.start.ticks) : nearCutTicks;
      var dist = Math.abs(sTicks - nearCutTicks);
      if (!bestNew || dist < bestDist) {
        bestNew = tr;
        bestDist = dist;
      }
    }
  }
  if (bestNew) return bestNew;
  return afterList[afterList.length - 1];
}

function applyParamsToTransitionItem(
  seq: any,
  trItem: any,
  spec: { matchName: string; params: Array<Record<string, unknown>> },
): number {
  if (!trItem || !spec || !spec.params || spec.params.length === 0) return 0;
  if (trItem.components && trItem.components.numItems > 0) {
    return applyCapturedParamsToComponent(seq, trItem, trItem.components[0], spec);
  }
  if (typeof trItem.getComponentAt === 'function' && (trItem.numComponents || 0) > 0) {
    try {
      var qComp = trItem.getComponentAt(0);
      if (qComp && typeof qComp.setParamValue === 'function') {
        var qeNames: string[] =
          typeof qComp.getParamList === 'function' ? toStringList(qComp.getParamList()) : [];
        var wrote = 0;
        for (var i = 0; i < spec.params.length; i++) {
          var pSpec: any = spec.params[i];
          if (!pSpec || !pSpec.displayName || pSpec.value === null || pSpec.value === undefined) continue;
          if (qeNames.length > 0) {
            var matchedName = '';
            var targetKey = normalizeLookupKey(String(pSpec.displayName));
            for (var qn = 0; qn < qeNames.length; qn++) {
              if (normalizeLookupKey(qeNames[qn]) === targetKey) {
                matchedName = qeNames[qn];
                break;
              }
            }
            if (!matchedName) continue;
            qComp.setParamValue(matchedName, pSpec.value);
            wrote++;
          }
        }
        return wrote;
      }
    } catch (eQeP) {}
  }
  return 0;
}

function formatTransitionDurationTimecodes(
  seq: any,
  clip: any,
  durationTicks?: number,
): { primaryTc: string; altTc: string; shortAltTc: string; framesStr: string } {
  var fps = resolveSequenceFpsForEffects(seq);
  var safeFps = Math.max(1, Math.round(fps));

  var durSec = durationTicks && durationTicks > 0 ? Number(durationTicks) / EFFECT_TICKS_PER_SEC : 1.0;
  var totalFrames = Math.max(1, Math.round(durSec * safeFps));

  // Clamp to clip duration so short clips don't reject 1s default transitions
  try {
    var clipStartSec = clip && clip.start ? Number(clip.start.seconds) : 0;
    var clipEndSec = clip && clip.end ? Number(clip.end.seconds) : 0;
    var clipSec = clipEndSec - clipStartSec;
    if (isFinite(clipSec) && clipSec > 0) {
      var maxClipFrames = Math.max(1, Math.floor(clipSec * safeFps));
      if (totalFrames > maxClipFrames) totalFrames = maxClipFrames;
    }
  } catch (eDur) {}

  var ff = totalFrames % safeFps;
  var totalSec = Math.floor(totalFrames / safeFps);
  var ss = totalSec % 60;
  var mm = Math.floor(totalSec / 60) % 60;
  var hh = Math.floor(totalSec / 3600);

  var colonTc = padTwoDigits(hh) + ':' + padTwoDigits(mm) + ':' + padTwoDigits(ss) + ':' + padTwoDigits(ff);
  var semiTc = padTwoDigits(hh) + ';' + padTwoDigits(mm) + ';' + padTwoDigits(ss) + ';' + padTwoDigits(ff);
  var shortSemiTc = String(ss) + ';' + padTwoDigits(ff);
  var shortColonTc = String(ss) + ':' + padTwoDigits(ff);
  if (mm > 0 || hh > 0) {
    shortSemiTc = semiTc;
    shortColonTc = colonTc;
  }
  var framesStr = String(totalFrames);

  var useSemi = false;
  try {
    var s = seq && seq.getSettings ? seq.getSettings() : null;
    if (s && s.videoDisplayFormat !== undefined && s.videoDisplayFormat !== null) {
      var fmtStr = String(s.videoDisplayFormat);
      var fmtNum = Number(s.videoDisplayFormat);
      // 102 = 29.97 Drop, 110 = 59.94 Drop in Premiere Pro SDK
      if (fmtStr.indexOf('Drop') >= 0 || fmtNum === 102 || fmtNum === 110) {
        useSemi = true;
      }
    }
  } catch (eFmt) {}

  return {
    primaryTc: useSemi ? semiTc : colonTc,
    altTc: useSemi ? colonTc : semiTc,
    shortAltTc: useSemi ? shortColonTc : shortSemiTc,
    framesStr: framesStr,
  };
}

function invokeAddTransitionVariant(
  qeItem: any,
  fxObj: any,
  insertAtStart: boolean,
  variantIndex: number,
  tcs: { primaryTc: string; altTc: string; shortAltTc: string; framesStr: string },
): { called: boolean; ret: unknown } {
  var edgeAlign = insertAtStart ? 0 : 1;
  try {
    var res: unknown = undefined;
    if (variantIndex === 0) {
      res = qeItem.addTransition(fxObj, insertAtStart, tcs.primaryTc, '0', 0.5);
    } else if (variantIndex === 1) {
      res = qeItem.addTransition(fxObj, insertAtStart, tcs.altTc, '0', 0.5);
    } else if (variantIndex === 2) {
      res = qeItem.addTransition(fxObj, insertAtStart, tcs.primaryTc, '0', edgeAlign);
    } else if (variantIndex === 3) {
      res = qeItem.addTransition(fxObj, insertAtStart, tcs.altTc, '0', edgeAlign);
    } else if (variantIndex === 4) {
      res = qeItem.addTransition(fxObj, insertAtStart, tcs.primaryTc);
    } else if (variantIndex === 5) {
      res = qeItem.addTransition(fxObj, insertAtStart, tcs.altTc);
    } else if (variantIndex === 6) {
      res = qeItem.addTransition(fxObj, insertAtStart, tcs.shortAltTc);
    } else if (variantIndex === 7) {
      res = qeItem.addTransition(fxObj, insertAtStart);
    } else {
      res = qeItem.addTransition(fxObj);
    }
    return { called: true, ret: res };
  } catch (e) {
    return { called: false, ret: false };
  }
}

function applyTransitionToClipMatch(
  seq: any,
  qeSeq: any,
  clipInfo: { clip: any; trackType: 'video' | 'audio'; trackIndex: number },
  fxObj: any,
  edgeMode?: 'auto' | 'start' | 'end' | 'both',
  durationTicks?: number,
  specForParams?: { matchName: string; params: Array<Record<string, unknown>> },
): { applied: number; updatedParams: number } {
  if (!fxObj || !clipInfo || !clipInfo.clip) return { applied: 0, updatedParams: 0 };
  var domClip = clipInfo.clip;
  var qeItem = findMatchingQeClip(qeSeq, domClip, clipInfo.trackType, clipInfo.trackIndex);
  if (!qeItem || typeof qeItem.addTransition !== 'function') {
    return { applied: 0, updatedParams: 0 };
  }

  var insertFlags: boolean[] = [];
  if (edgeMode === 'both') {
    insertFlags = [true, false];
  } else if (edgeMode === 'start') {
    insertFlags = [true];
  } else if (edgeMode === 'end') {
    insertFlags = [false];
  } else {
    var insertAtStart = true;
    try {
      var clipStartTicks = domClip.start && domClip.start.ticks != null ? Number(domClip.start.ticks) : 0;
      var clipEndTicks = domClip.end && domClip.end.ticks != null ? Number(domClip.end.ticks) : clipStartTicks;
      var midTicks = (clipStartTicks + clipEndTicks) / 2;
      var pos = seq && seq.getPlayerPosition ? seq.getPlayerPosition() : null;
      if (pos && pos.ticks != null && clipEndTicks > clipStartTicks) {
        insertAtStart = Number(pos.ticks) <= midTicks;
      }
    } catch (eEdge) {}
    insertFlags = [insertAtStart];
  }

  var domTrack: any = null;
  if (clipInfo.trackType === 'audio' && seq.audioTracks) {
    domTrack = seq.audioTracks[clipInfo.trackIndex];
  } else if (clipInfo.trackType === 'video' && seq.videoTracks) {
    domTrack = seq.videoTracks[clipInfo.trackIndex];
  }
  var qeTrack = getQeTrackForTransition(qeSeq, clipInfo.trackType, clipInfo.trackIndex);

  var tcs = formatTransitionDurationTimecodes(seq, domClip, durationTicks);
  var applied = 0;
  var updatedParams = 0;

  for (var i = 0; i < insertFlags.length; i++) {
    var atStart = insertFlags[i];
    var beforeSnap = snapshotTrackTransitions(domTrack, qeTrack);
    var hasTransitionsApi = beforeSnap.hasApi;
    var countBefore = beforeSnap.count;

    var addedOk = false;
    for (var v = 0; v < 9; v++) {
      var inv = invokeAddTransitionVariant(qeItem, fxObj, atStart, v, tcs);
      if (!inv.called) continue;

      if (hasTransitionsApi) {
        var afterSnap = snapshotTrackTransitions(domTrack, qeTrack);
        if (afterSnap.count > countBefore) {
          addedOk = true;
          break;
        }
      } else if (inv.ret !== false) {
        addedOk = true;
        break;
      }
    }

    if (addedOk) {
      applied++;
      if (
        specForParams &&
        specForParams.params &&
        specForParams.params.length > 0 &&
        hasTransitionsApi
      ) {
        var targetCutTicks = 0;
        if (atStart && domClip.start && domClip.start.ticks != null) {
          targetCutTicks = Number(domClip.start.ticks);
        } else if (!atStart && domClip.end && domClip.end.ticks != null) {
          targetCutTicks = Number(domClip.end.ticks);
        }
        var newTr = findNewlyAddedTransitionItem(
          beforeSnap.items,
          domTrack,
          qeTrack,
          targetCutTicks,
        );
        updatedParams += applyParamsToTransitionItem(seq, newTr, specForParams);
      }
    }
  }

  return { applied: applied, updatedParams: updatedParams };
}

function applyCatalogListToMatches(
  seq: any,
  qeSeq: any,
  clips: Array<{ clip: any; trackType: 'video' | 'audio'; trackIndex: number }>,
  items: Array<{
    effectName: string;
    effectKind: 'videoEffect' | 'audioEffect' | 'videoTransition' | 'audioTransition';
  }>,
  transitionEdge?: 'auto' | 'start' | 'end' | 'both',
): {
  appliedEffects: number;
  appliedOperations: number;
  skippedEffects: string[];
} {
  var appliedEffects = 0;
  var appliedOperations = 0;
  var skippedEffects: string[] = [];

  for (var eIdx = 0; eIdx < items.length; eIdx++) {
    var entry = items[eIdx];
    var wantMedia: 'video' | 'audio' =
      entry.effectKind === 'audioEffect' || entry.effectKind === 'audioTransition' ? 'audio' : 'video';
    var fxObj = resolveCatalogQeEffect(entry.effectName, entry.effectKind);
    if (!fxObj) {
      skippedEffects.push(entry.effectName);
      continue;
    }

    var hitsForThisEffect = 0;
    var isTransition =
      entry.effectKind === 'videoTransition' || entry.effectKind === 'audioTransition';
    for (var cIdx = 0; cIdx < clips.length; cIdx++) {
      if (clips[cIdx].trackType !== wantMedia) continue;
      if (isTransition) {
        var tRes = applyTransitionToClipMatch(
          seq,
          qeSeq,
          clips[cIdx],
          fxObj,
          transitionEdge,
          undefined,
          undefined,
        );
        if (tRes.applied > 0) {
          hitsForThisEffect += tRes.applied;
          appliedOperations += tRes.applied;
        }
      } else {
        var addedCat = addQeEffectAndFindDomTarget(
          seq,
          qeSeq,
          clips[cIdx].clip,
          clips[cIdx].trackType,
          clips[cIdx].trackIndex,
          fxObj,
          '',
          entry.effectName,
        );
        if (addedCat.domClip) clips[cIdx].clip = addedCat.domClip;
        if (addedCat.targetComp) {
          hitsForThisEffect++;
          appliedOperations++;
        }
      }
    }

    if (hitsForThisEffect > 0) {
      appliedEffects++;
    } else {
      skippedEffects.push(entry.effectName);
    }
  }

  return {
    appliedEffects: appliedEffects,
    appliedOperations: appliedOperations,
    skippedEffects: skippedEffects,
  };
}

export function applyInstalledEffectAction(opts: {
  effectName: string;
  effectKind: 'videoEffect' | 'audioEffect' | 'videoTransition' | 'audioTransition';
  transitionEdge?: 'auto' | 'start' | 'end' | 'both';
}): { appliedCount: number } {
  ensureQeReady();
  var seq = app.project ? app.project.activeSequence : null;
  var qeSeq = typeof qe !== 'undefined' && qe && qe.project ? qe.project.getActiveSequence() : null;
  if (!seq || !qeSeq) throw new Error('Nenhuma sequencia ativa no Premiere Pro.');

  var wantMedia: 'video' | 'audio' =
    opts.effectKind === 'audioEffect' || opts.effectKind === 'audioTransition' ? 'audio' : 'video';
  var clips = getAllSelectedClipMatches(seq, wantMedia);
  if (clips.length === 0) {
    throw new Error(
      wantMedia === 'audio'
        ? 'Selecione pelo menos um clipe de áudio na timeline.'
        : 'Selecione pelo menos um clipe de vídeo na timeline.',
    );
  }

  var fxObj = resolveCatalogQeEffect(opts.effectName, opts.effectKind);
  if (!fxObj) {
    throw new Error('Efeito não encontrado no Premiere Pro: ' + opts.effectName);
  }

  var res = applyCatalogListToMatches(
    seq,
    qeSeq,
    clips,
    [{ effectName: opts.effectName, effectKind: opts.effectKind }],
    opts.transitionEdge,
  );
  if (res.appliedOperations === 0) {
    var isTrans =
      opts.effectKind === 'videoTransition' || opts.effectKind === 'audioTransition';
    if (isTrans) {
      throw new Error(
        'Não foi possível aplicar a transição "' +
          opts.effectName +
          '". Verifique se o clipe tem sobra/espaço suficiente na borda selecionada.',
      );
    }
    throw new Error('Não foi possível aplicar "' + opts.effectName + '" nos clipes selecionados.');
  }

  return { appliedCount: res.appliedOperations };
}

export function applyMultipleInstalledEffectsAction(opts: {
  effects: Array<{
    effectName: string;
    effectKind: 'videoEffect' | 'audioEffect' | 'videoTransition' | 'audioTransition';
  }>;
  transitionEdge?: 'auto' | 'start' | 'end' | 'both';
}): {
  appliedEffects: number;
  appliedOperations: number;
  skippedEffects: string[];
} {
  ensureQeReady();
  var seq = app.project ? app.project.activeSequence : null;
  var qeSeq = typeof qe !== 'undefined' && qe && qe.project ? qe.project.getActiveSequence() : null;
  if (!seq || !qeSeq) throw new Error('Nenhuma sequencia ativa no Premiere Pro.');

  var items = opts && opts.effects ? opts.effects : [];
  if (items.length === 0) {
    return { appliedEffects: 0, appliedOperations: 0, skippedEffects: [] };
  }

  var clips = getAllSelectedClipMatches(seq, 'any');
  if (clips.length === 0) {
    throw new Error('Selecione pelo menos um clipe na timeline para aplicar os efeitos.');
  }

  var res = applyCatalogListToMatches(seq, qeSeq, clips, items, opts.transitionEdge);
  if (res.appliedEffects === 0 && res.skippedEffects.length > 0) {
    throw new Error(
      'Nenhum efeito pôde ser aplicado nos clipes selecionados (' + res.skippedEffects.join(', ') + ').',
    );
  }

  return res;
}

function findExistingKeyNearTicks(
  prop: any,
  targetTicks: number,
  toleranceTicks: number,
): any {
  if (!prop || !prop.getKeys) return null;
  try {
    var keys = prop.getKeys() || [];
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (!k || k.ticks == null) continue;
      if (Math.abs(Number(k.ticks) - targetTicks) <= toleranceTicks) {
        return k;
      }
    }
  } catch (e) {}
  return null;
}

function writePropKeyValueSafe(
  prop: any,
  keyTime: any,
  kind: string,
  val: unknown,
  colorVal: number[] | null,
): void {
  if (kind === 'color' && colorVal && colorVal.length >= 4 && prop.setColorValueAtKey) {
    prop.setColorValueAtKey(
      keyTime,
      Number(colorVal[0]),
      Number(colorVal[1]),
      Number(colorVal[2]),
      Number(colorVal[3]),
      true,
    );
    return;
  }
  if (prop.setValueAtKey && val !== null && val !== undefined) {
    prop.setValueAtKey(keyTime, val, true);
    return;
  }
  if (prop.setValue && val !== null && val !== undefined) {
    prop.setValue(val, true);
  }
}

function readCurrentPropScalarAndColor(
  prop: any,
  kind: string,
): { val: unknown; colorVal: number[] | null } {
  var val: unknown = null;
  var colorVal: number[] | null = kind === 'color' ? tryReadColor(prop) : null;
  try {
    if (prop.getValue) val = prop.getValue();
  } catch (e) {}
  if (isArrayLike(val)) {
    var arr: number[] = [];
    for (var i = 0; i < (val as any[]).length; i++) {
      arr.push(Number((val as any[])[i]));
    }
    val = arr;
  }
  return { val: val, colorVal: colorVal };
}

export function setClipEffectParamAction(opts: {
  clipNodeId?: string;
  componentIndex: number;
  paramIndex: number;
  kind: string;
  value?: unknown;
  colorValue?: number[];
  setTimeVarying?: boolean;
  toggleKeyframeAtPlayhead?: boolean;
}): { ok: boolean } {
  var seq = app.project ? app.project.activeSequence : null;
  if (!seq) throw new Error('Nenhuma sequência ativa.');
  var match = findDomClipWithTrack(seq, opts.clipNodeId);
  if (!match || !match.clip || !match.clip.components) {
    throw new Error('Clipe não encontrado.');
  }
  var comp = match.clip.components[opts.componentIndex];
  if (!comp || !comp.properties) throw new Error('Componente inválido.');
  var prop = comp.properties[opts.paramIndex];
  if (!prop) throw new Error('Parâmetro inválido.');

  if (opts.toggleKeyframeAtPlayhead) {
    if (typeof prop.areKeyframesSupported === 'function' && !prop.areKeyframesSupported()) {
      throw new Error('Este parâmetro não suporta keyframes.');
    }
    if (!prop.setTimeVarying) {
      throw new Error('Parâmetro não expõe controle de keyframes no Premiere.');
    }
    var curPlay = readCurrentPropScalarAndColor(prop, opts.kind);
    var playKey = resolveClipKeyTimeForPlayhead(seq, match.clip);
    var alreadyTV = prop.isTimeVarying ? Boolean(prop.isTimeVarying()) : false;

    if (!alreadyTV) {
      prop.setTimeVarying(true);
      var autoKey = findExistingKeyNearTicks(prop, playKey.ticksNum, playKey.halfFrameTicks);
      var keyTarget = autoKey || playKey.timeObj;
      if (!autoKey && prop.addKey) {
        prop.addKey(keyTarget);
      }
      writePropKeyValueSafe(prop, keyTarget, opts.kind, curPlay.val, curPlay.colorVal);
      return { ok: true };
    }

    var nearKey = findExistingKeyNearTicks(prop, playKey.ticksNum, playKey.halfFrameTicks);
    if (nearKey && prop.removeKey) {
      prop.removeKey(nearKey);
      return { ok: true };
    }

    if (prop.addKey) {
      prop.addKey(playKey.timeObj);
    }
    writePropKeyValueSafe(prop, playKey.timeObj, opts.kind, curPlay.val, curPlay.colorVal);
    return { ok: true };
  }

  if (typeof opts.setTimeVarying === 'boolean') {
    if (opts.setTimeVarying && typeof prop.areKeyframesSupported === 'function' && !prop.areKeyframesSupported()) {
      throw new Error('Este parâmetro não suporta keyframes.');
    }
    if (!prop.setTimeVarying) {
      throw new Error('Parâmetro não expõe controle de keyframes no Premiere.');
    }

    var beforeSnap = readCurrentPropScalarAndColor(prop, opts.kind);
    if (opts.setTimeVarying) {
      prop.setTimeVarying(true);
      var firstKey = resolveClipKeyTimeForPlayhead(seq, match.clip);
      var existingAtPlayhead = findExistingKeyNearTicks(
        prop,
        firstKey.ticksNum,
        firstKey.halfFrameTicks,
      );
      var targetKt = existingAtPlayhead || firstKey.timeObj;
      if (!existingAtPlayhead && prop.addKey) {
        prop.addKey(targetKt);
      }
      writePropKeyValueSafe(prop, targetKt, opts.kind, beforeSnap.val, beforeSnap.colorVal);
    } else {
      if (prop.getKeys && prop.removeKey) {
        try {
          var existingKeys = prop.getKeys() || [];
          for (var k = existingKeys.length - 1; k >= 0; k--) {
            prop.removeKey(existingKeys[k]);
          }
        } catch (eRem) {}
      }
      prop.setTimeVarying(false);
      if (opts.kind === 'color' && beforeSnap.colorVal && prop.setColorValue) {
        prop.setColorValue(
          beforeSnap.colorVal[0],
          beforeSnap.colorVal[1],
          beforeSnap.colorVal[2],
          beforeSnap.colorVal[3],
          true,
        );
      } else if (prop.setValue && beforeSnap.val !== null && beforeSnap.val !== undefined) {
        prop.setValue(beforeSnap.val, true);
      }
    }
    return { ok: true };
  }

  var isAnimatedNow = prop.isTimeVarying ? Boolean(prop.isTimeVarying()) : false;
  if (isAnimatedNow) {
    var animKey = resolveClipKeyTimeForPlayhead(seq, match.clip);
    var matchedKey = findExistingKeyNearTicks(prop, animKey.ticksNum, animKey.halfFrameTicks);
    var editKt = matchedKey || animKey.timeObj;
    if (!matchedKey && prop.addKey) {
      prop.addKey(editKt);
    }
    var colorArr: number[] | null =
      opts.kind === 'color' && isArrayLike(opts.colorValue) ? (opts.colorValue as number[]) : null;
    writePropKeyValueSafe(prop, editKt, opts.kind, opts.value, colorArr);
    return { ok: true };
  }

  if (opts.kind === 'color' && isArrayLike(opts.colorValue) && prop.setColorValue) {
    var rgba = opts.colorValue as number[];
    prop.setColorValue(
      rgba[0] != null ? Number(rgba[0]) : 255,
      rgba[1] != null ? Number(rgba[1]) : 0,
      rgba[2] != null ? Number(rgba[2]) : 0,
      rgba[3] != null ? Number(rgba[3]) : 0,
      true,
    );
  } else if (prop.setValue) {
    prop.setValue(opts.value, true);
  }

  return { ok: true };
}

export function removeClipEffectAction(opts: {
  clipNodeId?: string;
  componentIndex: number;
}): { ok: boolean; removedName: string } {
  ensureQeReady();
  var seq = app.project ? app.project.activeSequence : null;
  var qeSeq = typeof qe !== 'undefined' && qe && qe.project ? qe.project.getActiveSequence() : null;
  if (!seq) throw new Error('Nenhuma sequência ativa.');

  var match = findDomClipWithTrack(seq, opts.clipNodeId);
  if (!match || !match.clip || !match.clip.components) {
    throw new Error('Clipe não encontrado.');
  }

  var comp = match.clip.components[opts.componentIndex];
  if (!comp) throw new Error('Componente não encontrado no clipe.');
  var compMatch = String(comp.matchName || '');
  var compDisp = String(comp.displayName || compMatch || 'Effect');
  if (isIntrinsicEffectMatchName(compMatch)) {
    throw new Error('Efeitos nativos do clipe (' + compDisp + ') não podem ser removidos.');
  }

  var nth = 0;
  for (var i = 0; i < opts.componentIndex; i++) {
    if (componentMatchesSpec(match.clip.components[i], compMatch, compDisp)) {
      nth++;
    }
  }
  var totalSameMatch = countMatchingComponents(match.clip, compMatch, compDisp);
  var targetQeOcc = nth;
  var domRevFlag = getDetectedReverseFlag('dom', match.trackType) === true;
  var qeRevFlag = getDetectedReverseFlag('qe', match.trackType) === true;
  if (domRevFlag !== qeRevFlag && totalSameMatch > 1) {
    targetQeOcc = totalSameMatch - 1 - nth;
  }

  var removed = false;
  if (qeSeq) {
    var qeItem = findMatchingQeClip(qeSeq, match.clip, match.trackType, match.trackIndex);
    if (qeItem) {
      var qCount = typeof qeItem.numComponents === 'number' ? qeItem.numComponents : 0;
      var seenQe = 0;
      for (var q = 0; q < qCount; q++) {
        var qComp = qeItem.getComponentAt ? qeItem.getComponentAt(q) : null;
        if (qeCompMatchesDomSpec(qComp, compMatch, compDisp)) {
          if (seenQe === targetQeOcc) {
            if (typeof qComp.remove === 'function') {
              qComp.remove();
              removed = true;
            }
            break;
          }
          seenQe++;
        }
      }
    }
  }

  if (!removed && typeof comp.remove === 'function') {
    comp.remove();
    removed = true;
  }

  if (!removed) {
    throw new Error('Premiere Pro não permitiu remover "' + compDisp + '" via QE/DOM.');
  }

  return { ok: true, removedName: compDisp };
}

function captureSingleComponentSnapshot(
  comp: any,
  keyBaseTicks: number,
  keySpan: number,
  mediaType: 'video' | 'audio',
): {
  displayName: string;
  matchName: string;
  mediaType: 'video' | 'audio';
  params: Array<Record<string, unknown>>;
} {
  var compMatch = String(comp.matchName || '');
  var compName = String(comp.displayName || compMatch || 'Effect');
  var paramsOut: Array<Record<string, unknown>> = [];

  if (comp.properties) {
    for (var p = 0; p < comp.properties.numItems; p++) {
      var rawProp = comp.properties[p];
      if (isSkippableInternalParamName(String(rawProp && rawProp.displayName ? rawProp.displayName : ''))) {
        continue;
      }
      var snap = readParamSnapshot(rawProp, p, keyBaseTicks, keySpan, true);
      paramsOut.push(snap);
    }
  }

  return {
    displayName: compName,
    matchName: compMatch,
    mediaType: mediaType,
    params: paramsOut,
  };
}

export function captureClipEffectsPresetAction(opts: {
  clipNodeId?: string;
  componentIndices: number[];
}): { components: Array<Record<string, unknown>> } {
  ensureQeReady();
  var seq = app.project ? app.project.activeSequence : null;
  var qeSeq = typeof qe !== 'undefined' && qe && qe.project ? qe.project.getActiveSequence() : null;
  if (!seq) throw new Error('Nenhuma sequência ativa.');
  var match = findDomClipWithTrack(seq, opts.clipNodeId);
  if (!match || !match.clip || !match.clip.components) {
    throw new Error('Selecione um clipe na timeline.');
  }

  var clip = match.clip;
  var qeItem = qeSeq ? findMatchingQeClip(qeSeq, clip, match.trackType, match.trackIndex) : null;
  var clipFrame = resolveClipTimeFrame(seq, clip);
  var keyBaseTicks = clipFrame.srcInTicks;
  var keySpan = clipFrame.srcSpanTicks;

  var wanted: Record<number, boolean> = {};
  for (var w = 0; w < opts.componentIndices.length; w++) {
    wanted[Number(opts.componentIndices[w])] = true;
  }

  // Capture components in Premiere Effect Controls order rather than raw DOM insertion order
  var ordered = getOrderedClipComponents(clip, qeItem, match.trackType);
  var out: Array<Record<string, unknown>> = [];
  for (var idx = 0; idx < ordered.length; idx++) {
    var entry = ordered[idx];
    if (!wanted[entry.domIndex]) continue;
    out.push(captureSingleComponentSnapshot(entry.comp, keyBaseTicks, keySpan, match.trackType));
  }

  return { components: out };
}

function componentMatchesSpec(comp: any, matchName: string, displayName: string): boolean {
  if (!comp) return false;
  var compMatch = String(comp.matchName || '');
  var compDisp = String(comp.displayName || '');
  if (matchName) {
    return compMatch === matchName || (displayName ? compDisp === displayName : false);
  }
  return Boolean(displayName && compDisp === displayName);
}

function countMatchingComponents(clip: any, matchName: string, displayName: string): number {
  var cnt = 0;
  if (!clip || !clip.components) return cnt;
  for (var i = 0; i < clip.components.numItems; i++) {
    if (componentMatchesSpec(clip.components[i], matchName, displayName)) {
      cnt++;
    }
  }
  return cnt;
}

function findNthComponent(clip: any, matchName: string, displayName: string, nth: number): any {
  if (!clip || !clip.components) return null;
  var seen = 0;
  for (var i = 0; i < clip.components.numItems; i++) {
    var comp = clip.components[i];
    if (componentMatchesSpec(comp, matchName, displayName)) {
      if (seen === nth) return comp;
      seen++;
    }
  }
  return null;
}

function isSkippableInternalParamName(displayName: string): boolean {
  var n = String(displayName || '');
  if (!n) return false;
  if (n === 'Error occurred') return true;
  if (n.indexOf('_ ') === 0) return true;
  return false;
}

function isGenericParamPlaceholder(name: string): boolean {
  return /^Param \d+$/.test(String(name || ''));
}

function findPropInComponent(comp: any, paramSnap: any, occurrenceIndex?: number): any {
  if (!comp || !comp.properties) return null;
  var wantedName = String(paramSnap.displayName || '');
  var idx = Number(paramSnap.paramIndex);
  // Prefer exact paramIndex first so duplicate displayNames (e.g. Rounded Crop "Left"/"Right") never overwrite earlier params
  if (isFinite(idx) && idx >= 0 && idx < comp.properties.numItems) {
    var byIdx = comp.properties[idx];
    var byIdxName = String(byIdx.displayName || '');
    if (
      !wantedName ||
      byIdxName === wantedName ||
      isGenericParamPlaceholder(wantedName) ||
      isGenericParamPlaceholder(byIdxName)
    ) {
      return byIdx;
    }
  }
  if (wantedName && !isGenericParamPlaceholder(wantedName)) {
    var targetNth = typeof occurrenceIndex === 'number' && occurrenceIndex >= 0 ? occurrenceIndex : 0;
    var seen = 0;
    var firstMatch: any = null;
    for (var i = 0; i < comp.properties.numItems; i++) {
      var pr = comp.properties[i];
      if (String(pr.displayName || '') === wantedName) {
        if (!firstMatch) firstMatch = pr;
        if (seen === targetNth) return pr;
        seen++;
      }
    }
    if (firstMatch) return firstMatch;
  }
  if (isFinite(idx) && idx >= 0 && idx < comp.properties.numItems) {
    return comp.properties[idx];
  }
  return null;
}

function makePresetKeyTime(ticksNumber: number): any {
  var t = new Time();
  t.ticks = String(Math.round(ticksNumber));
  return t;
}

function applyCapturedParamsToComponent(
  seq: any,
  domClip: any,
  targetComp: any,
  spec: {
    matchName: string;
    params: Array<Record<string, unknown>>;
  },
): number {
  var updatedParams = 0;
  var clipFrame = resolveClipTimeFrame(seq, domClip);
  var keyBaseTicks = clipFrame.srcInTicks;
  var keySpan = clipFrame.srcSpanTicks;

  var isMotionComp =
    spec.matchName === 'AE.ADBE Motion' || spec.matchName === 'AE.ADBE Geometry2';
  var uniformScaleEnabled = false;
  if (isMotionComp) {
    for (var uIdx = 0; uIdx < spec.params.length; uIdx++) {
      if (
        String(spec.params[uIdx].displayName || '') === 'Uniform Scale' &&
        Boolean(spec.params[uIdx].value)
      ) {
        uniformScaleEnabled = true;
        break;
      }
    }
  }

  var nameOccurrenceCounts: Record<string, number> = {};
  for (var pIdx = 0; pIdx < spec.params.length; pIdx++) {
    var paramSpec = spec.params[pIdx];
    var pName = String(paramSpec.displayName || '');
    var occ = nameOccurrenceCounts[pName] ? nameOccurrenceCounts[pName] : 0;
    if (pName) nameOccurrenceCounts[pName] = occ + 1;

    if (paramSpec.kind === 'opaque') continue;
    if (isSkippableInternalParamName(pName)) continue;
    if (uniformScaleEnabled && pName === 'Scale Width') continue;

    var prop = findPropInComponent(targetComp, paramSpec, occ);
    if (!prop) continue;

    try {
      if (paramSpec.isTimeVarying && isArrayLike(paramSpec.keyframes) && (paramSpec.keyframes as any[]).length > 0) {
        var kfs = paramSpec.keyframes as Array<{
          offsetRatio: number;
          value: unknown;
          interp: number;
        }>;
        if (prop.setTimeVarying) prop.setTimeVarying(true);
        for (var kIdx = 0; kIdx < kfs.length; kIdx++) {
          var kf = kfs[kIdx];
          var kfTicks = keyBaseTicks + keySpan * kf.offsetRatio;
          var tObj = makePresetKeyTime(kfTicks);
          if (prop.addKey) prop.addKey(tObj);
          if (paramSpec.kind === 'color' && isArrayLike(kf.value) && prop.setColorValueAtKey) {
            var cArr = kf.value as number[];
            prop.setColorValueAtKey(tObj, cArr[0], cArr[1], cArr[2], cArr[3], true);
          } else if (prop.setValueAtKey) {
            prop.setValueAtKey(tObj, kf.value, true);
          }
          if (prop.setInterpolationTypeAtKey) {
            try {
              prop.setInterpolationTypeAtKey(tObj, kf.interp, true);
            } catch (eInterp) {}
          }
        }
        updatedParams++;
      } else if (paramSpec.kind === 'color' && isArrayLike(paramSpec.colorValue) && prop.setColorValue) {
        var rgba = paramSpec.colorValue as number[];
        prop.setColorValue(rgba[0], rgba[1], rgba[2], rgba[3], true);
        updatedParams++;
      } else if (prop.setValue && paramSpec.value !== null && paramSpec.value !== undefined) {
        prop.setValue(paramSpec.value, true);
        updatedParams++;
      }
    } catch (eParam) {}
  }

  return updatedParams;
}

function addQeEffectAndFindDomTarget(
  seq: any,
  qeSeq: any,
  domClipIn: any,
  trackType: 'video' | 'audio',
  trackIndex: number,
  qeFx: any,
  matchName: string,
  displayName: string,
): { domClip: any; targetComp: any } {
  var qeItem = qeSeq ? findMatchingQeClip(qeSeq, domClipIn, trackType, trackIndex) : null;
  if (!qeItem || !qeFx) return { domClip: domClipIn, targetComp: null };

  var beforeDom = snapshotNonIntrinsicDomList(domClipIn);
  var beforeQe = snapshotNonIntrinsicQeList(qeItem);
  var beforeSame = countMatchingComponents(domClipIn, matchName, displayName);

  if (trackType === 'audio' && qeItem.addAudioEffect) {
    qeItem.addAudioEffect(qeFx);
  } else if (qeItem.addVideoEffect) {
    qeItem.addVideoEffect(qeFx);
  }

  var domClip = domClipIn;
  var refreshed = findDomClipWithTrack(seq, String(domClipIn.nodeId || ''), domClipIn);
  if (refreshed && refreshed.clip) {
    domClip = refreshed.clip;
  }

  var refreshedQeItem = qeSeq ? findMatchingQeClip(qeSeq, domClip, trackType, trackIndex) : qeItem;
  var afterDom = snapshotNonIntrinsicDomList(domClip);
  var afterQe = snapshotNonIntrinsicQeList(refreshedQeItem);

  var domMode = calibrateOrderFromInsertDiff('dom', trackType, beforeDom, afterDom, matchName, displayName);
  calibrateOrderFromInsertDiff('qe', trackType, beforeQe, afterQe, matchName, displayName);

  var targetNth = beforeSame;
  if (domMode === 'prepend' || (domMode === null && getDetectedReverseFlag('dom', trackType) === true)) {
    targetNth = 0;
  }

  var targetComp = findNthComponent(domClip, matchName, displayName, targetNth);
  return { domClip: domClip, targetComp: targetComp };
}

export function reorderClipEffectsAction(opts: {
  clipNodeId?: string;
  orderedComponentIndices: number[];
}): { ok: boolean; reorderedCount: number } {
  ensureQeReady();
  var seq = app.project ? app.project.activeSequence : null;
  var qeSeq = typeof qe !== 'undefined' && qe && qe.project ? qe.project.getActiveSequence() : null;
  if (!seq || !qeSeq) throw new Error('Nenhuma sequência ativa.');

  var match = findDomClipWithTrack(seq, opts.clipNodeId);
  if (!match || !match.clip || !match.clip.components) {
    throw new Error('Clipe não encontrado.');
  }

  var clip = match.clip;
  var qeItem = findMatchingQeClip(qeSeq, clip, match.trackType, match.trackIndex);
  if (!qeItem) {
    throw new Error('Item QE correspondente não encontrado para reordenar.');
  }

  // Build deduplicated target non-intrinsic DOM index order
  var orderedNow = getOrderedClipComponents(clip, qeItem, match.trackType);
  var validNonIntrinsic: Record<number, boolean> = {};
  for (var i = 0; i < orderedNow.length; i++) {
    if (!orderedNow[i].isIntrinsic) {
      validNonIntrinsic[orderedNow[i].domIndex] = true;
    }
  }

  var seenTarget: Record<number, boolean> = {};
  var targetDomIndices: number[] = [];
  var requested = opts && opts.orderedComponentIndices ? opts.orderedComponentIndices : [];
  for (var r = 0; r < requested.length; r++) {
    var dIdx = Number(requested[r]);
    if (validNonIntrinsic[dIdx] && !seenTarget[dIdx]) {
      seenTarget[dIdx] = true;
      targetDomIndices.push(dIdx);
    }
  }
  for (var f = 0; f < orderedNow.length; f++) {
    if (!orderedNow[f].isIntrinsic && !seenTarget[orderedNow[f].domIndex]) {
      seenTarget[orderedNow[f].domIndex] = true;
      targetDomIndices.push(orderedNow[f].domIndex);
    }
  }

  if (targetDomIndices.length < 2) {
    return { ok: true, reorderedCount: 0 };
  }

  // Preflight snapshot & QE lookup BEFORE deleting anything so we never destroy an unresolvable effect
  var clipFrame = resolveClipTimeFrame(seq, clip);
  var specsToRestore: Array<{
    displayName: string;
    matchName: string;
    mediaType: 'video' | 'audio';
    params: Array<Record<string, unknown>>;
    qeFx: any;
  }> = [];

  for (var s = 0; s < targetDomIndices.length; s++) {
    var comp = clip.components[targetDomIndices[s]];
    var snap = captureSingleComponentSnapshot(
      comp,
      clipFrame.srcInTicks,
      clipFrame.srcSpanTicks,
      match.trackType,
    );
    var qeFx = resolveQeEffect(match.trackType, snap.displayName, snap.matchName);
    if (!qeFx) {
      throw new Error(
        'Não foi possível resolver "' + snap.displayName + '" no QE para reordenar sem perda.',
      );
    }
    specsToRestore.push({
      displayName: snap.displayName,
      matchName: snap.matchName,
      mediaType: snap.mediaType,
      params: snap.params,
      qeFx: qeFx,
    });
  }

  // Remove existing non-intrinsic components backwards from QE first, then fallback to DOM
  var qCount = typeof qeItem.numComponents === 'number' ? qeItem.numComponents : 0;
  for (var q = qCount - 1; q >= 0; q--) {
    var qComp = qeItem.getComponentAt ? qeItem.getComponentAt(q) : null;
    if (!qComp) continue;
    var qMatch = String(qComp.matchName || '');
    var qName = String(qComp.name || qComp.displayName || '');
    if (
      isIntrinsicEffectMatchName(qMatch) ||
      qName === 'Motion' ||
      qName === 'Opacity' ||
      qName === 'Time Remapping' ||
      qName === 'Volume'
    ) {
      continue;
    }
    if (typeof qComp.remove === 'function') {
      try {
        qComp.remove();
      } catch (eRm) {}
    }
  }

  var afterRemove = findDomClipWithTrack(seq, String(clip.nodeId || ''), clip);
  var domClip = afterRemove && afterRemove.clip ? afterRemove.clip : clip;
  for (var d = domClip.components.numItems - 1; d >= 0; d--) {
    var remComp = domClip.components[d];
    if (isIntrinsicEffectMatchName(String(remComp.matchName || ''))) continue;
    if (typeof remComp.remove === 'function') {
      try {
        remComp.remove();
      } catch (eDomRm) {}
    }
  }

  var afterClean = findDomClipWithTrack(seq, String(domClip.nodeId || ''), domClip);
  if (afterClean && afterClean.clip) domClip = afterClean.clip;

  // Re-apply in the exact requested top-to-bottom order with all values & keyframes intact
  for (var a = 0; a < specsToRestore.length; a++) {
    var itemSpec = specsToRestore[a];
    var added = addQeEffectAndFindDomTarget(
      seq,
      qeSeq,
      domClip,
      match.trackType,
      match.trackIndex,
      itemSpec.qeFx,
      itemSpec.matchName,
      itemSpec.displayName,
    );
    domClip = added.domClip;
    if (added.targetComp) {
      applyCapturedParamsToComponent(seq, domClip, added.targetComp, itemSpec);
    }
  }

  return { ok: true, reorderedCount: specsToRestore.length };
}

interface StackComponentInput {
  displayName: string;
  matchName: string;
  instanceName?: string;
  mediaType: 'video' | 'audio';
  effectKind?: 'videoEffect' | 'audioEffect' | 'videoTransition' | 'audioTransition';
  transitionDurationTicks?: number;
  transitionEdge?: 'start' | 'end' | 'auto';
  params: Array<{
    paramIndex: number;
    displayName: string;
    kind: string;
    value: unknown;
    colorValue?: number[];
    isTimeVarying?: boolean;
    keyframes?: Array<{ offsetRatio: number; relSeconds: number; value: unknown; interp: number }>;
  }>;
}

function applyStackSpecsToMatches(
  seq: any,
  qeSeq: any,
  clips: Array<{ clip: any; trackType: 'video' | 'audio'; trackIndex: number }>,
  components: StackComponentInput[],
  explicitTransitionEdge?: 'auto' | 'start' | 'end' | 'both',
): {
  appliedComponents: number;
  skippedComponents: string[];
  updatedParams: number;
} {
  var appliedComponents = 0;
  var updatedParams = 0;
  var skippedComponents: string[] = [];

  for (var cIdx = 0; cIdx < clips.length; cIdx++) {
    var clipInfo = clips[cIdx];
    var domClip = clipInfo.clip;
    var qeItem = findMatchingQeClip(qeSeq, domClip, clipInfo.trackType, clipInfo.trackIndex);

    for (var sIdx = 0; sIdx < components.length; sIdx++) {
      var spec = components[sIdx];
      if (spec.mediaType !== clipInfo.trackType) continue;

      if (
        spec.effectKind === 'videoTransition' ||
        spec.effectKind === 'audioTransition'
      ) {
        var transFx = resolveCatalogQeEffect(
          spec.displayName,
          spec.effectKind,
          spec.matchName,
          spec.instanceName,
        );
        if (!transFx) {
          skippedComponents.push((spec.displayName || spec.matchName) + ' (n\u00e3o encontrado)');
          continue;
        }
        var resolvedEdge: 'auto' | 'start' | 'end' | 'both' = 'auto';
        if (explicitTransitionEdge && explicitTransitionEdge !== 'auto') {
          resolvedEdge = explicitTransitionEdge;
        } else if (spec.transitionEdge) {
          resolvedEdge = spec.transitionEdge;
        }
        var tRes = applyTransitionToClipMatch(
          seq,
          qeSeq,
          { clip: domClip, trackType: clipInfo.trackType, trackIndex: clipInfo.trackIndex },
          transFx,
          resolvedEdge,
          spec.transitionDurationTicks,
          spec,
        );
        if (tRes.applied > 0) {
          appliedComponents += tRes.applied;
          updatedParams += tRes.updatedParams;
        } else {
          skippedComponents.push((spec.displayName || spec.matchName) + ' (borda recusou transi\u00e7\u00e3o)');
        }
        continue;
      }

      var targetComp: any = null;
      if (isIntrinsicEffectMatchName(spec.matchName)) {
        targetComp = findNthComponent(domClip, spec.matchName, spec.displayName, 0);
      } else {
        var qeFx = resolveQeEffect(spec.mediaType, spec.displayName, spec.matchName, spec.instanceName);
        if (!qeFx || !qeItem) {
          skippedComponents.push(spec.displayName || spec.matchName);
          continue;
        }
        try {
          var addedRes = addQeEffectAndFindDomTarget(
            seq,
            qeSeq,
            domClip,
            clipInfo.trackType,
            clipInfo.trackIndex,
            qeFx,
            spec.matchName,
            spec.displayName,
          );
          domClip = addedRes.domClip;
          targetComp = addedRes.targetComp;
        } catch (e) {
          skippedComponents.push(spec.displayName || spec.matchName);
          continue;
        }
      }

      if (!targetComp) {
        skippedComponents.push(spec.displayName || spec.matchName);
        continue;
      }

      appliedComponents++;
      updatedParams += applyCapturedParamsToComponent(seq, domClip, targetComp, spec);
    }
  }

  return {
    appliedComponents: appliedComponents,
    skippedComponents: skippedComponents,
    updatedParams: updatedParams,
  };
}

export function applyEffectStackPresetAction(opts: {
  components: StackComponentInput[];
  transitionEdge?: 'auto' | 'start' | 'end' | 'both';
}): {
  appliedComponents: number;
  skippedComponents: string[];
  updatedParams: number;
} {
  ensureQeReady();
  var seq = app.project ? app.project.activeSequence : null;
  var qeSeq = typeof qe !== 'undefined' && qe && qe.project ? qe.project.getActiveSequence() : null;
  if (!seq || !qeSeq) throw new Error('Nenhuma sequencia ativa.');

  var clips = getAllSelectedClipMatches(seq, 'any');
  if (clips.length === 0) {
    throw new Error('Selecione pelo menos um clipe na timeline para aplicar o preset.');
  }

  return applyStackSpecsToMatches(seq, qeSeq, clips, opts.components, opts.transitionEdge);
}

function findTrackClipAtTicks(
  tracksObj: any,
  trackIndex: number,
  dropTicks: number,
): any {
  if (!tracksObj || trackIndex < 0 || trackIndex >= tracksObj.numTracks) return null;
  var track = tracksObj[trackIndex];
  if (!track || !track.clips) return null;

  var snapTolTicks = 0.6 * EFFECT_TICKS_PER_SEC;
  var nearestClip: any = null;
  var nearestDist = Infinity;

  for (var i = 0; i < track.clips.numItems; i++) {
    var cl = track.clips[i];
    if (!cl || !cl.start || !cl.end) continue;
    var sTicks = Number(cl.start.ticks);
    var eTicks = Number(cl.end.ticks);
    if (dropTicks >= sTicks - 2000 && dropTicks <= eTicks + 2000) {
      return cl;
    }
    var dist = 0;
    if (dropTicks < sTicks) dist = sTicks - dropTicks;
    else if (dropTicks > eTicks) dist = dropTicks - eTicks;
    if (dist <= snapTolTicks && dist < nearestDist) {
      nearestDist = dist;
      nearestClip = cl;
    }
  }
  return nearestClip;
}

function findBestClipAcrossTracksAtTicks(
  tracksObj: any,
  preferredTrackIdx: number,
  dropTicks: number,
): { clip: any; trackIndex: number } | null {
  if (!tracksObj || typeof tracksObj.numTracks !== 'number') return null;
  var direct = findTrackClipAtTicks(tracksObj, preferredTrackIdx, dropTicks);
  if (direct) return { clip: direct, trackIndex: preferredTrackIdx };

  var totalTracks = tracksObj.numTracks;
  var bestOrder: number[] = [];
  for (var t = totalTracks - 1; t >= 0; t--) {
    if (t !== preferredTrackIdx) bestOrder.push(t);
  }
  bestOrder.sort(function (a, b) {
    return Math.abs(a - preferredTrackIdx) - Math.abs(b - preferredTrackIdx);
  });

  for (var i = 0; i < bestOrder.length; i++) {
    var idx = bestOrder[i];
    var altClip = findTrackClipAtTicks(tracksObj, idx, dropTicks);
    if (altClip) return { clip: altClip, trackIndex: idx };
  }
  return null;
}

export function dropBricksEffectAction(opts: {
  payloadKind: 'catalog' | 'preset';
  effects?: Array<{
    effectName: string;
    effectKind: 'videoEffect' | 'audioEffect' | 'videoTransition' | 'audioTransition';
  }>;
  components?: StackComponentInput[];
}): {
  dropped: boolean;
  clipNodeId: string | null;
  clipName: string | null;
  appliedCount: number;
  updatedParams: number;
  skipped: string[];
} {
  ensureQeReady();
  var seq = app.project ? app.project.activeSequence : null;
  var qeSeq = typeof qe !== 'undefined' && qe && qe.project ? qe.project.getActiveSequence() : null;
  if (!seq || !qeSeq) {
    return {
      dropped: false,
      clipNodeId: null,
      clipName: null,
      appliedCount: 0,
      updatedParams: 0,
      skipped: [],
    };
  }

  var anchor = revertBricksDropAndLocateAnchor(seq);
  if (!anchor) {
    return {
      dropped: false,
      clipNodeId: null,
      clipName: null,
      appliedCount: 0,
      updatedParams: 0,
      skipped: [],
    };
  }

  var dropMatches: Array<{ clip: any; trackType: 'video' | 'audio'; trackIndex: number }> = [];
  if (anchor.hasVideoHit && seq.videoTracks) {
    var vBest = findBestClipAcrossTracksAtTicks(
      seq.videoTracks,
      anchor.foundVTrack,
      anchor.dropCenterTicks,
    );
    if (vBest) {
      dropMatches.push({ clip: vBest.clip, trackType: 'video', trackIndex: vBest.trackIndex });
    }
  }
  if (anchor.hasAudioHit && seq.audioTracks) {
    var aBest = findBestClipAcrossTracksAtTicks(
      seq.audioTracks,
      anchor.foundATrack,
      anchor.dropCenterTicks,
    );
    if (aBest) {
      dropMatches.push({ clip: aBest.clip, trackType: 'audio', trackIndex: aBest.trackIndex });
    }
  }

  if (dropMatches.length === 0) {
    throw new Error('Solte o efeito diretamente sobre um clipe existente na timeline.');
  }

  var primaryMatch = dropMatches[0];
  var cStart =
    primaryMatch.clip.start && primaryMatch.clip.start.ticks != null
      ? Number(primaryMatch.clip.start.ticks)
      : anchor.dropCenterTicks;
  var cEnd =
    primaryMatch.clip.end && primaryMatch.clip.end.ticks != null
      ? Number(primaryMatch.clip.end.ticks)
      : cStart;
  var dropEdge: 'start' | 'end' =
    anchor.dropCenterTicks <= (cStart + cEnd) / 2 ? 'start' : 'end';

  try {
    if (seq.setSelection) seq.setSelection([primaryMatch.clip]);
    if (primaryMatch.clip && typeof primaryMatch.clip.setSelected === 'function') {
      primaryMatch.clip.setSelected(true, true);
    }
  } catch (eSel) {}

  if (opts.payloadKind === 'catalog') {
    var catItems = opts.effects || [];
    var catRes = applyCatalogListToMatches(seq, qeSeq, dropMatches, catItems, dropEdge);
    if (catRes.appliedOperations === 0 && catRes.skippedEffects.length > 0) {
      throw new Error(
        'Não foi possível aplicar no clipe "' +
          String(primaryMatch.clip.name || 'Clip') +
          '" (' +
          catRes.skippedEffects.join(', ') +
          ').',
      );
    }
    return {
      dropped: true,
      clipNodeId: String(primaryMatch.clip.nodeId || '') || null,
      clipName: String(primaryMatch.clip.name || 'Clip'),
      appliedCount: catRes.appliedOperations,
      updatedParams: 0,
      skipped: catRes.skippedEffects,
    };
  }

  var comps = opts.components || [];
  var stRes = applyStackSpecsToMatches(seq, qeSeq, dropMatches, comps, dropEdge);
  if (stRes.appliedComponents === 0 && stRes.skippedComponents.length > 0) {
    throw new Error(
      'Nenhum componente do preset pôde ser aplicado em "' +
        String(primaryMatch.clip.name || 'Clip') +
        '" (' +
        stRes.skippedComponents.join(', ') +
        ').',
    );
  }
  return {
    dropped: true,
    clipNodeId: String(primaryMatch.clip.nodeId || '') || null,
    clipName: String(primaryMatch.clip.name || 'Clip'),
    appliedCount: stRes.appliedComponents,
    updatedParams: stRes.updatedParams,
    skipped: stRes.skippedComponents,
  };
}
