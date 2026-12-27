import { resolveActiveQeSequence } from './hostUtils';
import { revertBricksDropAndLocateAnchor } from './importer';
import { jsonParse, jsonStringify } from './jsonPolyfill';

declare var $: any;
declare var app: any;
declare var qe: any;
declare var Time: any;
declare var File: any;

var EFFECT_TICKS_PER_SEC = 254016000000;

var MATCHNAME_ALIASES: Record<string, string[]> = {
  'AE.ADBE Geometry2': ['Transform', 'Transformar', 'Transformacao', 'Transforma\u00e7\u00e3o'],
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
  'AE.AE_Impact_Push': ['Impact Push', 'FI: Push', 'Push', 'Push (Legacy)', 'Empurrar'],
  'AE.AE_Impact_Glitch': ['Glitch', 'Impact Glitch', 'FI: Glitch 2.0 Impacts'],
  'AE.AE_Impact_Dissolve': ['Cross Dissolve', 'Dissolve'],
  'AE.AE_Impact_VHS_Damage': ['VHS Damage', 'Impact VHS Damage'],
  'AE.AE_Impact_Whip': ['Whip', 'Impact Whip'],
  'AE.AE_Impact_BlurDissolve': ['Blur Dissolve', 'Impact Blur Dissolve'],
  'AE.ADBE Push': ['Push', 'Push (Legacy)', 'Empurrar'],
  'AE.BCC_FLUTTERCUT': ['BCC+Flutter Cut', 'BCC Flutter Cut'],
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
  return Boolean(
    val &&
      typeof val === 'object' &&
      typeof val.length === 'number' &&
      Object.prototype.toString.call(val) !== '[object String]'
  );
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

function isBuiltInHostComponentMatchName(matchName: string): boolean {
  return isIntrinsicEffectMatchName(matchName) || String(matchName || '') === 'AE.ADBE Capsule';
}

function isCapsuleDisplayName(displayName: string): boolean {
  var n = normalizeLookupKey(String(displayName || ''));
  return (
    n === 'graphic parameters' ||
    n === 'par\u00e2metros gr\u00e1ficos' ||
    n === 'parametros graficos' ||
    n === 'par\u00e2metros de gr\u00e1fico' ||
    n === 'parametros de grafico' ||
    n === 'par\u00e1metros gr\u00e1ficos' ||
    n === 'param\u00e8tres graphiques' ||
    n === 'parametri grafica' ||
    n === 'grafikparameter'
  );
}

function isBuiltInHostComponentDisplayName(displayName: string): boolean {
  var n = normalizeLookupKey(String(displayName || ''));
  return (
    n === 'motion' ||
    n === 'movimento' ||
    n === 'opacity' ||
    n === 'opacidade' ||
    n === 'time remapping' ||
    n === 'remapeamento de tempo' ||
    n === 'volume' ||
    isCapsuleDisplayName(displayName)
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

function trimSpaces(str: string): string {
  return String(str || '').replace(/^\s+|\s+$/g, '');
}

function readTimeTicksSafe(tObj: any): number | null {
  if (!tObj) return null;
  if (tObj.ticks != null) {
    if (typeof tObj.ticks === 'number' || trimSpaces(String(tObj.ticks)) !== '') {
      var tk = Number(tObj.ticks);
      if (isFinite(tk)) return tk;
    }
  }
  var sec = readTimeSecondsSafe(tObj);
  if (sec !== null) return sec * EFFECT_TICKS_PER_SEC;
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

function normalizeLookupKey(str: string): string {
  return trimSpaces(str).replace(/\s+/g, ' ').toLowerCase();
}

function isEmptyQeStub(item: any): boolean {
  if (!item) return true;
  if (typeof item.name === 'string' && trimSpaces(item.name) === '') {
    if (!item.matchName || trimSpaces(String(item.matchName)) === '') {
      return true;
    }
  }
  return false;
}

function isValidDirectQeResult(item: any): boolean {
  if (!item) return false;
  if (item.name && trimSpaces(String(item.name)) !== '') return true;
  if (item.matchName && trimSpaces(String(item.matchName)) !== '') return true;
  return false;
}

function lookupQeItemWithMeta(
  getterName: string,
  listFnName: string,
  rawCandidates: string[],
  matchName?: string,
): { item: any; via: string } {
  if (typeof qe === 'undefined' || !qe || !qe.project) return { item: null, via: 'none' };
  var getter = qe.project[getterName];
  if (typeof getter !== 'function') return { item: null, via: 'none' };

  var matchCandidates: string[] = [];
  var seenMatch: Record<string, boolean> = {};
  var cleanMatch = trimSpaces(matchName || '');
  if (cleanMatch) {
    seenMatch[cleanMatch] = true;
    matchCandidates.push(cleanMatch);
  }
  if (matchName && !seenMatch[matchName]) {
    seenMatch[matchName] = true;
    matchCandidates.push(matchName);
  }
  if (matchCandidates.length === 0 && rawCandidates.length > 0) {
    var firstCand = trimSpaces(String(rawCandidates[0] || ''));
    if (firstCand.indexOf('AE.') === 0) {
      seenMatch[firstCand] = true;
      matchCandidates.push(firstCand);
    }
  }

  // 1. Prefer useMatchName=true when matchName is provided (avoids localized/legacy displayName ambiguity)
  if (matchCandidates.length > 0) {
    if (typeof qe.project[listFnName] === 'function') {
      try {
        var matchList = toStringList(qe.project[listFnName](true));
        for (var mcIdx = 0; mcIdx < matchCandidates.length; mcIdx++) {
          var mcNorm = normalizeLookupKey(matchCandidates[mcIdx]);
          if (!mcNorm) continue;
          for (var mlIdx = 0; mlIdx < matchList.length; mlIdx++) {
            if (normalizeLookupKey(matchList[mlIdx]) === mcNorm) {
              var matchedByM = qe.project[getterName](matchList[mlIdx], true);
              if (matchedByM && !isEmptyQeStub(matchedByM)) {
                return { item: matchedByM, via: 'matchName' };
              }
            }
          }
        }
      } catch (eMatchList) {}
    }

    for (var md = 0; md < matchCandidates.length; md++) {
      try {
        var directByM = qe.project[getterName](matchCandidates[md], true);
        if (isValidDirectQeResult(directByM)) {
          return { item: directByM, via: 'matchName' };
        }
      } catch (eMatchDirect) {}
    }
  }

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

  // 2. Fallback to displayName / leaf matching via installed QE list(false), then direct getter(cand)
  var vendorToken = '';
  if (matchName) {
    if (matchName.indexOf('Impact') >= 0) vendorToken = 'impact';
    else if (matchName.indexOf('BCC') >= 0) vendorToken = 'bcc';
  }
  var isAdobeBuiltinMatch = Boolean(matchName && matchName.indexOf('AE.ADBE ') === 0);

  if (typeof qe.project[listFnName] === 'function') {
    try {
      var list = toStringList(qe.project[listFnName](false));
      // Pass 0: for third-party plugins (e.g. AE.AE_Impact_Push), prefer vendor-qualified list entries first
      // so Film Impact\Push is never overshadowed by Adobe's built-in "Push".
      if (vendorToken) {
        for (var kv = 0; kv < candidates.length; kv++) {
          var normCandV = normalizeLookupKey(candidates[kv]);
          if (!normCandV) continue;
          for (var lv = 0; lv < list.length; lv++) {
            var rawV = String(list[lv] || '');
            var slashV = Math.max(rawV.lastIndexOf('/'), rawV.lastIndexOf('\\'));
            var leafV = slashV >= 0 ? rawV.substring(slashV + 1) : rawV;
            if (
              normalizeLookupKey(rawV).indexOf(vendorToken) >= 0 &&
              (normalizeLookupKey(rawV) === normCandV || normalizeLookupKey(leafV) === normCandV)
            ) {
              var matchedV = qe.project[getterName](list[lv]);
              if (matchedV && !isEmptyQeStub(matchedV)) {
                return { item: matchedV, via: 'displayName' };
              }
            }
          }
        }
      }
      for (var k = 0; k < candidates.length; k++) {
        var normCand = normalizeLookupKey(candidates[k]);
        if (!normCand) continue;
        for (var lIdx = 0; lIdx < list.length; lIdx++) {
          if (normalizeLookupKey(list[lIdx]) === normCand) {
            var matched = qe.project[getterName](list[lIdx]);
            if (matched && !isEmptyQeStub(matched)) {
              return { item: matched, via: 'displayName' };
            }
          }
        }
      }
      // Second pass: allow category-prefixed list names like "Film Impact\\Push"
      for (var k2 = 0; k2 < candidates.length; k2++) {
        var normCand2 = normalizeLookupKey(candidates[k2]);
        if (!normCand2) continue;
        for (var l2 = 0; l2 < list.length; l2++) {
          var rawListEntry = String(list[l2] || '');
          var slashIdx = Math.max(rawListEntry.lastIndexOf('/'), rawListEntry.lastIndexOf('\\'));
          var leaf = slashIdx >= 0 ? rawListEntry.substring(slashIdx + 1) : rawListEntry;
          if (slashIdx >= 0 && isAdobeBuiltinMatch) {
            var prefixKey = normalizeLookupKey(rawListEntry.substring(0, slashIdx));
            if (
              prefixKey.indexOf('impact') >= 0 ||
              prefixKey.indexOf('bcc') >= 0 ||
              prefixKey.indexOf('boris') >= 0 ||
              prefixKey.indexOf('sapphire') >= 0 ||
              prefixKey.indexOf('universe') >= 0
            ) {
              continue;
            }
          }
          if (normalizeLookupKey(leaf) === normCand2) {
            var matchedLeaf = qe.project[getterName](list[l2]);
            if (matchedLeaf && !isEmptyQeStub(matchedLeaf)) {
              return { item: matchedLeaf, via: 'displayName' };
            }
          }
        }
      }
    } catch (eList) {}
  }

  for (var c = 0; c < candidates.length; c++) {
    try {
      var direct = qe.project[getterName](candidates[c]);
      if (isValidDirectQeResult(direct)) {
        return { item: direct, via: 'displayName' };
      }
    } catch (e) {}
  }

  return { item: null, via: 'none' };
}

function lookupQeItemWithFallbacks(
  getterName: string,
  listFnName: string,
  rawCandidates: string[],
  matchName?: string,
): any {
  return lookupQeItemWithMeta(getterName, listFnName, rawCandidates, matchName).item;
}

function buildPluginLookupCandidates(
  displayName: string,
  matchName?: string,
  instanceName?: string,
): string[] {
  var candidates: string[] = [];
  var cleanDisp = trimSpaces(displayName);
  var lowDisp = cleanDisp.toLowerCase();
  var isImpactMatch = Boolean(matchName && matchName.indexOf('Impact') >= 0);
  var deferGenericDisp = isImpactMatch && lowDisp.indexOf('impact') < 0;

  if (!deferGenericDisp) {
    if (cleanDisp) candidates.push(cleanDisp);
    if (displayName && displayName !== cleanDisp) candidates.push(displayName);
  }
  if (instanceName && instanceName !== displayName && instanceName !== cleanDisp) {
    candidates.push(instanceName);
  }
  if (matchName && MATCHNAME_ALIASES[matchName]) {
    var al = MATCHNAME_ALIASES[matchName];
    for (var a = 0; a < al.length; a++) {
      candidates.push(al[a]);
    }
  }
  if (isImpactMatch && cleanDisp && lowDisp.indexOf('impact') < 0) {
    candidates.push('Impact ' + cleanDisp);
  }
  if (deferGenericDisp) {
    if (cleanDisp) candidates.push(cleanDisp);
    if (displayName && displayName !== cleanDisp) candidates.push(displayName);
  }
  if (matchName) {
    var rawNoAe = matchName.replace(/^AE\./, '');
    var strippedSpaces = rawNoAe.replace(/^AE_/, '').replace(/PrTr$/i, '').replace(/_/g, ' ');
    var noAeSpaces = rawNoAe.replace(/PrTr$/i, '').replace(/_/g, ' ');
    if (strippedSpaces) candidates.push(strippedSpaces);
    if (noAeSpaces && noAeSpaces !== strippedSpaces) candidates.push(noAeSpaces);
    if (rawNoAe) candidates.push(rawNoAe);
    candidates.push(matchName);
  }
  return candidates;
}

function resolveQeEffectWithMeta(
  mediaType: 'video' | 'audio',
  displayName: string,
  matchName?: string,
  instanceName?: string,
): { item: any; via: string } {
  var getterName = mediaType === 'audio' ? 'getAudioEffectByName' : 'getVideoEffectByName';
  var listFnName = mediaType === 'audio' ? 'getAudioEffectList' : 'getVideoEffectList';
  var candidates = buildPluginLookupCandidates(displayName, matchName, instanceName);
  return lookupQeItemWithMeta(getterName, listFnName, candidates, matchName);
}

function resolveQeEffect(
  mediaType: 'video' | 'audio',
  displayName: string,
  matchName?: string,
  instanceName?: string,
): any {
  return resolveQeEffectWithMeta(mediaType, displayName, matchName, instanceName).item;
}

function resolveQeTransitionWithMeta(
  mediaType: 'video' | 'audio',
  displayName: string,
  matchName?: string,
  instanceName?: string,
): { item: any; via: string } {
  var getterName = mediaType === 'audio' ? 'getAudioTransitionByName' : 'getVideoTransitionByName';
  var listFnName = mediaType === 'audio' ? 'getAudioTransitionList' : 'getVideoTransitionList';
  var candidates = buildPluginLookupCandidates(displayName, matchName, instanceName);
  return lookupQeItemWithMeta(getterName, listFnName, candidates, matchName);
}

function resolveQeTransition(
  mediaType: 'video' | 'audio',
  displayName: string,
  matchName?: string,
  instanceName?: string,
): any {
  return resolveQeTransitionWithMeta(mediaType, displayName, matchName, instanceName).item;
}

export function resolveSequenceTicksPerFrame(seq: any): number {
  try {
    var s = seq && seq.getSettings ? seq.getSettings() : null;
    if (s && s.videoFrameRate) {
      var vfrTicks = readTimeTicksSafe(s.videoFrameRate);
      if (vfrTicks !== null && vfrTicks > 0) return vfrTicks;
    }
  } catch (e) {}
  try {
    if (seq && seq.timebase) {
      var tb = Number(seq.timebase);
      if (isFinite(tb) && tb > 0) return tb;
    }
  } catch (e2) {}
  return Math.round(EFFECT_TICKS_PER_SEC / 30);
}

function resolveSequenceFpsForEffects(seq: any): number {
  return EFFECT_TICKS_PER_SEC / resolveSequenceTicksPerFrame(seq);
}

function isDropFrameSequence(seq: any): boolean {
  try {
    var rawFmt: unknown = undefined;
    var s = seq && seq.getSettings ? seq.getSettings() : null;
    if (s && s.videoDisplayFormat !== undefined && s.videoDisplayFormat !== null) {
      rawFmt = s.videoDisplayFormat;
    } else if (seq && seq.videoDisplayFormat !== undefined && seq.videoDisplayFormat !== null) {
      rawFmt = seq.videoDisplayFormat;
    }
    if (rawFmt !== undefined && rawFmt !== null) {
      var fmtStr = String(rawFmt);
      var fmtNum = Number(rawFmt);
      var isDropName =
        fmtStr.indexOf('Drop') >= 0 &&
        fmtStr.indexOf('NonDrop') < 0 &&
        fmtStr.indexOf('Non-Drop') < 0;
      // 102 = 29.97 Drop, 110 = 59.94 Drop in Premiere Pro SDK
      if (isDropName || fmtNum === 102 || fmtNum === 110) {
        return true;
      }
    }
  } catch (eFmt) {}
  return false;
}

function computeTimecodeParts(
  totalFrames: number,
  nominalFps: number,
  applyDropFrameSkip: boolean,
): { hh: number; mm: number; ss: number; ff: number } {
  var safeFps = Math.max(1, Math.round(nominalFps));
  var frames = Math.max(0, Math.round(totalFrames));
  if (applyDropFrameSkip && (safeFps === 30 || safeFps === 60)) {
    var dropCount = safeFps === 60 ? 4 : 2;
    var framesPer10Min = safeFps * 600 - dropCount * 9;
    var framesPerMin = safeFps * 60 - dropCount;
    var d = Math.floor(frames / framesPer10Min);
    var m = frames % framesPer10Min;
    frames = frames + dropCount * 9 * d;
    if (m >= dropCount) {
      frames += dropCount * Math.floor((m - dropCount) / framesPerMin);
    }
  }
  var ff = frames % safeFps;
  var totalSec = Math.floor(frames / safeFps);
  var ss = totalSec % 60;
  var mm = Math.floor(totalSec / 60) % 60;
  var hh = Math.floor(totalSec / 3600);
  return { hh: hh, mm: mm, ss: ss, ff: ff };
}

export function formatTicksToTimecode(
  seq: any,
  ticksNum: number,
  applyDropFrameSkip?: boolean,
): string {
  var tpf = resolveSequenceTicksPerFrame(seq);
  var rawFps = tpf > 0 ? EFFECT_TICKS_PER_SEC / tpf : 30;
  var safeFps = Math.max(1, Math.round(rawFps));
  var totalFrames = isFinite(ticksNum) ? Math.max(0, Math.round(ticksNum / tpf)) : 0;
  var useSemi = isDropFrameSequence(seq);
  var parts = computeTimecodeParts(totalFrames, safeFps, Boolean(applyDropFrameSkip && useSemi));
  var sep = useSemi ? ';' : ':';
  return (
    padTwoDigits(parts.hh) +
    sep +
    padTwoDigits(parts.mm) +
    sep +
    padTwoDigits(parts.ss) +
    sep +
    padTwoDigits(parts.ff)
  );
}

function resolvePlayheadSequenceTimecode(seq: any): string | null {
  if (!seq || typeof seq.getPlayerPosition !== 'function') return null;
  try {
    var pos = seq.getPlayerPosition();
    var posTicks = readTimeTicksSafe(pos);
    if (posTicks === null) return null;
    return formatTicksToTimecode(seq, posTicks, true);
  } catch (ePos) {}
  return null;
}

export function resolveClipTimeFrame(seq: any, clip: any): {
  seqStartTicks: number;
  seqEndTicks: number;
  seqSpanTicks: number;
  srcInTicks: number;
  srcOutTicks: number;
  srcSpanTicks: number;
  ticksPerFrame: number;
} {
  var parsedStart = readTimeTicksSafe(clip && clip.start);
  var seqStartTicks = parsedStart !== null ? parsedStart : 0;
  var parsedEnd = readTimeTicksSafe(clip && clip.end);
  var seqEndTicks = parsedEnd !== null ? parsedEnd : seqStartTicks;
  var seqSpanTicks = seqEndTicks - seqStartTicks;
  var parsedIn = readTimeTicksSafe(clip && clip.inPoint);
  var srcInTicks = parsedIn !== null ? parsedIn : seqStartTicks;
  var parsedOut = readTimeTicksSafe(clip && clip.outPoint);
  var srcOutTicks = parsedOut !== null ? parsedOut : srcInTicks + seqSpanTicks;
  var srcSpanTicks = srcOutTicks - srcInTicks;
  if (!isFinite(srcSpanTicks) || srcSpanTicks <= 0) {
    srcSpanTicks = seqSpanTicks > 0 ? seqSpanTicks : 0;
  }

  var ticksPerFrame = resolveSequenceTicksPerFrame(seq);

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
  var keyTicks = frame.srcInTicks;
  var hasPos = false;
  var posTicks = 0;
  try {
    var pos = seq && seq.getPlayerPosition ? seq.getPlayerPosition() : null;
    if (pos && pos.ticks != null) {
      posTicks = Number(pos.ticks);
      if (isFinite(posTicks)) {
        hasPos = true;
      }
    }
  } catch (ePos) {}

  if (hasPos) {
    if (frame.seqSpanTicks > 0) {
      var is1x = Math.abs(frame.srcSpanTicks - frame.seqSpanTicks) <= frame.ticksPerFrame;
      if (is1x) {
        keyTicks = frame.srcInTicks + (posTicks - frame.seqStartTicks);
        if (keyTicks < frame.srcInTicks) keyTicks = frame.srcInTicks;
        if (frame.srcOutTicks >= frame.srcInTicks && keyTicks > frame.srcOutTicks) {
          keyTicks = frame.srcOutTicks;
        }
      } else {
        var ratio = Math.max(0, Math.min(1, (posTicks - frame.seqStartTicks) / frame.seqSpanTicks));
        keyTicks = frame.srcInTicks + frame.srcSpanTicks * ratio;
      }
      if (frame.ticksPerFrame > 0) {
        keyTicks = snapClipTicksToFrameGrid(keyTicks, frame.srcInTicks, frame.ticksPerFrame);
      }
    } else {
      var relTicks = posTicks - frame.seqStartTicks;
      if (relTicks < 0) relTicks = 0;
      keyTicks = frame.srcInTicks + relTicks;
      if (frame.ticksPerFrame > 0) {
        keyTicks = snapClipTicksToFrameGrid(keyTicks, frame.srcInTicks, frame.ticksPerFrame);
      }
    }
  }

  var roundedTicks = Math.round(keyTicks);
  var tObj = new Time();
  tObj.ticks = String(roundedTicks);
  return {
    timeObj: tObj,
    ticksNum: roundedTicks,
    halfFrameTicks: frame.ticksPerFrame * 0.55,
  };
}

function evaluatePropValueAtTicks(
  kind: string,
  keyframes: Array<Record<string, unknown>>,
  targetTicks: number,
  fallbackValue: unknown,
): unknown {
  if (!keyframes || keyframes.length === 0 || !isFinite(targetTicks)) {
    return fallbackValue;
  }
  if (kind === 'opaque') {
    return fallbackValue;
  }

  var first = keyframes[0];
  var last = keyframes[keyframes.length - 1];
  var firstTicks = Number(first.ticks);
  var lastTicks = Number(last.ticks);
  if (!isFinite(firstTicks) || !isFinite(lastTicks)) {
    return fallbackValue;
  }
  if (targetTicks <= firstTicks || Math.abs(targetTicks - firstTicks) <= 100) {
    return first.value;
  }
  if (targetTicks >= lastTicks || Math.abs(targetTicks - lastTicks) <= 100) {
    return last.value;
  }

  for (var i = 0; i < keyframes.length - 1; i++) {
    var kLeft = keyframes[i];
    var kRight = keyframes[i + 1];
    var tLeft = Number(kLeft.ticks);
    var tRight = Number(kRight.ticks);
    if (!isFinite(tLeft) || !isFinite(tRight)) continue;

    if (Math.abs(targetTicks - tLeft) <= 100) {
      return kLeft.value;
    }
    if (Math.abs(targetTicks - tRight) <= 100) {
      return kRight.value;
    }
    if (targetTicks > tLeft && targetTicks < tRight) {
      var interpLeft = Number(kLeft.interp);
      if (interpLeft === 4 || kind === 'boolean') {
        return kLeft.value;
      }
      var span = tRight - tLeft;
      var u = span > 0 ? (targetTicks - tLeft) / span : 0;
      if (
        kind === 'number' &&
        typeof kLeft.value === 'number' &&
        typeof kRight.value === 'number'
      ) {
        return (kLeft.value as number) + ((kRight.value as number) - (kLeft.value as number)) * u;
      }
      if (
        (kind === 'point2d' || kind === 'color') &&
        isArrayLike(kLeft.value) &&
        isArrayLike(kRight.value)
      ) {
        var arrL = kLeft.value as any[];
        var arrR = kRight.value as any[];
        var arrLen = Math.min(arrL.length, arrR.length);
        if (arrLen >= 2) {
          var outArr: number[] = [];
          for (var c = 0; c < arrLen; c++) {
            var aVal = Number(arrL[c]);
            var bVal = Number(arrR[c]);
            if (!isFinite(aVal)) aVal = 0;
            if (!isFinite(bVal)) bVal = aVal;
            var interpVal = aVal + (bVal - aVal) * u;
            outArr.push(kind === 'color' ? clampColorChannel(interpVal) : interpVal);
          }
          return outArr;
        }
      }
      return kLeft.value;
    }
  }

  return fallbackValue;
}

function toNumericVecEs3(val: unknown, kind: string): number[] | null {
  if (kind !== 'number' && kind !== 'point2d') return null;
  if (typeof val === 'number' && isFinite(val)) return [val];
  if (isArrayLike(val)) {
    var out: number[] = [];
    for (var i = 0; i < (val as any[]).length; i++) {
      var n = Number((val as any[])[i]);
      if (!isFinite(n)) return null;
      out.push(n);
    }
    return out.length > 0 ? out : null;
  }
  return null;
}

function numericVecsCloseEs3(a: number[], b: number[], tol: number): boolean {
  if (!a || !b || a.length === 0 || a.length !== b.length) return false;
  for (var i = 0; i < a.length; i++) {
    if (Math.abs(a[i] - b[i]) > tol) return false;
  }
  return true;
}

function lerpNumericVecEs3(a: number[], b: number[], frac: number): number[] {
  var out: number[] = [];
  for (var i = 0; i < a.length; i++) {
    out.push(a[i] + (b[i] - a[i]) * frac);
  }
  return out;
}

function inferMissingInterpFromSamplesEs3(
  prop: any,
  kind: string,
  kfsOut: Array<Record<string, unknown>>,
): void {
  if (!prop || typeof prop.getValueAtTime !== 'function' || typeof Time === 'undefined') return;
  if ((kind !== 'number' && kind !== 'point2d') || kfsOut.length < 2) return;

  var tolMatch = kind === 'point2d' ? 1e-5 : 1e-4;
  var tolLinear = kind === 'point2d' ? 5e-5 : 1e-3;
  // Premiere jumps over a step of a fraction of a pixel, which would read as Hold.
  var tolStep = kind === 'point2d' ? 3e-4 : tolMatch;
  var fracs = [0.25, 0.5, 0.85];
  var holdSegments = 0;
  var otherSegments = 0;

  // Premiere ExtendScript lacks getInterpolationTypeAtKey on PPRO 27+, and UXP PointKeyframe
  // hides temporal interpolation on Position; sampling getValueAtTime cleanly detects Hold segments.
  for (var i = 0; i < kfsOut.length - 1; i++) {
    var cur = kfsOut[i];
    var nxt = kfsOut[i + 1];
    var t0 = Number(cur.ticks);
    var t1 = Number(nxt.ticks);
    if (!isFinite(t0) || !isFinite(t1) || t1 - t0 <= 1000) continue;

    var v0 = toNumericVecEs3(cur.value, kind);
    var v1 = toNumericVecEs3(nxt.value, kind);
    if (!v0 || !v1 || numericVecsCloseEs3(v0, v1, tolStep)) continue;

    var allMatchStart = true;
    var allMatchLinear = true;
    var sampleOkCount = 0;
    for (var fi = 0; fi < fracs.length; fi++) {
      var f = fracs[fi];
      try {
        var sTime = new Time();
        sTime.ticks = String(Math.round(t0 + (t1 - t0) * f));
        var sVec = toNumericVecEs3(prop.getValueAtTime(sTime), kind);
        if (!sVec) {
          allMatchStart = false;
          allMatchLinear = false;
          break;
        }
        sampleOkCount += 1;
        if (!numericVecsCloseEs3(sVec, v0, tolMatch)) {
          allMatchStart = false;
        }
        if (!numericVecsCloseEs3(sVec, lerpNumericVecEs3(v0, v1, f), tolLinear)) {
          allMatchLinear = false;
        }
      } catch (eSample) {
        allMatchStart = false;
        allMatchLinear = false;
        break;
      }
    }

    if (sampleOkCount === fracs.length) {
      if (allMatchStart) {
        cur.interp = 4;
        holdSegments += 1;
      } else if (allMatchLinear) {
        cur.interp = 0;
        otherSegments += 1;
      } else {
        cur.interp = 5;
        otherSegments += 1;
      }
    }
  }

  if (holdSegments > 0 && otherSegments === 0) {
    for (var j = 0; j < kfsOut.length; j++) {
      var kj = kfsOut[j];
      if (Number(kj.interp || 0) === 0) {
        kj.interp = 4;
      }
    }
  }
}

function readPropKeyframesSafe(
  prop: any,
  kind: string,
  fallbackValue: unknown,
  keyBaseTicks: number,
  keySpan: number,
  keyOutTicks?: number,
): Array<Record<string, unknown>> {
  var kfsOut: Array<Record<string, unknown>> = [];
  if (!prop || !prop.getKeys) return kfsOut;
  try {
    var keys = prop.getKeys() || [];
    var effectiveOutTicks =
      typeof keyOutTicks === 'number' && isFinite(keyOutTicks)
        ? keyOutTicks
        : keyBaseTicks + keySpan;
    var presetSpanSec = keySpan > 0 ? keySpan / EFFECT_TICKS_PER_SEC : 0;
    var hasNativeInterp = false;
    for (var k = 0; k < keys.length; k++) {
      var kt = keys[k];
      var kTicks = Number(kt.ticks);
      var kVal: unknown = fallbackValue;
      try {
        var readKVal: unknown = undefined;
        if (kind === 'color' && prop.getColorValueAtKey) {
          readKVal = prop.getColorValueAtKey(kt);
        } else if (prop.getValueAtKey) {
          readKVal = prop.getValueAtKey(kt);
        }
        if (readKVal !== undefined && readKVal !== null) {
          kVal = readKVal;
        }
      } catch (eKv) {}
      if (isArrayLike(kVal)) {
        var arr: number[] = [];
        for (var idx = 0; idx < (kVal as any[]).length; idx++) {
          arr.push(Number((kVal as any[])[idx]));
        }
        kVal = arr;
      }
      var ratio = keySpan > 0 ? (kTicks - keyBaseTicks) / keySpan : 0;
      var relSec = (kTicks - keyBaseTicks) / EFFECT_TICKS_PER_SEC;
      var outOffsetSec = (effectiveOutTicks - kTicks) / EFFECT_TICKS_PER_SEC;
      var interp = 0;
      try {
        if (prop.getInterpolationTypeAtKey) {
          var rawInterp = Number(prop.getInterpolationTypeAtKey(kt));
          if (isFinite(rawInterp)) {
            interp = rawInterp;
            hasNativeInterp = true;
          }
        }
      } catch (e) {}
      kfsOut.push({
        ticks: String(kt.ticks || Math.round(kTicks)),
        offsetRatio: ratio,
        relSeconds: relSec,
        outOffsetSeconds: outOffsetSec,
        presetSpanSeconds: presetSpanSec,
        value: kVal,
        interp: interp,
      });
    }
    kfsOut.sort(function (a, b) {
      return Number(a.ticks) - Number(b.ticks);
    });
    if (!hasNativeInterp) {
      inferMissingInterpFromSamplesEs3(prop, kind, kfsOut);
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
  clipOutTicks?: number,
  playheadSrcTicks?: number,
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
  if (rawVal === undefined) {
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
        keyframes = readPropKeyframesSafe(prop, kind, rawVal, clipStartTicks, clipSpan, clipOutTicks);
        keyCount = keyframes.length;
        if (keyframes.length > 0 && typeof playheadSrcTicks === 'number' && isFinite(playheadSrcTicks)) {
          if (kind === 'color') {
            var evalColor = evaluatePropValueAtTicks('color', keyframes, playheadSrcTicks, colorVal);
            if (isArrayLike(evalColor) && (evalColor as any[]).length >= 4) {
              colorVal = [
                clampColorChannel(Number((evalColor as any[])[0])),
                clampColorChannel(Number((evalColor as any[])[1])),
                clampColorChannel(Number((evalColor as any[])[2])),
                clampColorChannel(Number((evalColor as any[])[3])),
              ];
            }
          } else if (kind !== 'opaque') {
            rawVal = evaluatePropValueAtTicks(kind, keyframes, playheadSrcTicks, rawVal);
          }
        }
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

  ve = filterNonEffectCatalogNames(ve, 'video');
  ae = filterNonEffectCatalogNames(ae, 'audio');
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

/**
 * Premiere 27 lists a newly applied video effect right after the intrinsic ones in BOTH the DOM and QE
 * component arrays, while the Effect Controls panel shows it at the bottom of the stack (verified live on
 * 27.0.0 build 88). Until a real insert has calibrated the flags, assume that direction so the list is not
 * shown upside down on first read. Older versions and audio stay undetected (calibrated by the first insert).
 */
function getPlatformDefaultReverseFlag(mediaType: 'video' | 'audio'): boolean | undefined {
  if (mediaType !== 'video') return undefined;
  try {
    if (typeof app !== 'undefined' && app && app.version) {
      var major = parseInt(String(app.version).split('.')[0], 10);
      if (major >= 27) return true;
    }
  } catch (e) {}
  return undefined;
}

function getDetectedReverseFlag(kind: 'dom' | 'qe', mediaType: 'video' | 'audio'): boolean | undefined {
  var map = getOrderFlagMap(kind);
  if (typeof map[mediaType] === 'boolean') return map[mediaType];
  return getPlatformDefaultReverseFlag(mediaType);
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
  var domReversedRelToQe =
    getDetectedReverseFlag('dom', trackType) === true &&
    getDetectedReverseFlag('qe', trackType) !== true;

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
      nonIntrinsics.push({
        comp: comp,
        domIndex: c,
        matchName: m,
        displayName: d,
        isIntrinsic: false,
        qeIndex: -1,
      });
    }
  }

  var niLen = nonIntrinsics.length;
  for (var nStep = 0; nStep < niLen; nStep++) {
    var niIdx = domReversedRelToQe ? niLen - 1 - nStep : nStep;
    var niItem = nonIntrinsics[niIdx];
    for (var qIdx = 0; qIdx < qeComps.length; qIdx++) {
      if (usedQe[qIdx]) continue;
      var qc = qeItem.getComponentAt(qeComps[qIdx].qeIndex);
      if (qeCompMatchesDomSpec(qc, niItem.matchName, niItem.displayName)) {
        usedQe[qIdx] = true;
        niItem.qeIndex = qeComps[qIdx].qeIndex;
        break;
      }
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
      trackLabel: null,
      mediaType: null,
      durationSeconds: 0,
      fps: 30,
      ticksPerFrame: Math.round(EFFECT_TICKS_PER_SEC / 30),
      playheadSequenceTimecode: null,
      components: [],
    };
  }

  var seqTpf = resolveSequenceTicksPerFrame(seq);
  var fps = seqTpf > 0 ? EFFECT_TICKS_PER_SEC / seqTpf : 30;
  var playheadSequenceTimecode = resolvePlayheadSequenceTimecode(seq);
  var match = findDomClipWithTrack(seq);
  if (!match || !match.clip || !match.clip.components) {
    return {
      hasSequence: true,
      clipNodeId: null,
      clipName: null,
      trackLabel: null,
      mediaType: null,
      durationSeconds: 0,
      fps: fps,
      ticksPerFrame: seqTpf,
      playheadSequenceTimecode: playheadSequenceTimecode,
      components: [],
    };
  }

  var clip = match.clip;
  var trackPrefix = match.trackType === 'audio' ? 'A' : 'V';
  var trackLabel = trackPrefix + String(match.trackIndex + 1);
  var qeItem = qeSeq ? findMatchingQeClip(qeSeq, clip, match.trackType, match.trackIndex) : null;
  var clipFrame = resolveClipTimeFrame(seq, clip);
  var playKey = resolveClipKeyTimeForPlayhead(seq, clip);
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
        propsOut.push(
          readParamSnapshot(
            entry.comp.properties[p],
            p,
            keyBaseTicks,
            keySpan,
            true,
            clipFrame.srcOutTicks,
            playKey.ticksNum,
          ),
        );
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
    trackLabel: trackLabel,
    mediaType: match.trackType,
    durationSeconds: durationSeconds > 0 ? durationSeconds : 0,
    fps: fps,
    ticksPerFrame: clipFrame.ticksPerFrame,
    playheadRatio: playheadRatio,
    playheadSequenceTimecode: playheadSequenceTimecode,
    sequenceWidth: Number(seq.frameSizeHorizontal || 1920),
    sequenceHeight: Number(seq.frameSizeVertical || 1080),
    components: components,
  };
}

function resolveCatalogQeEffectWithMeta(
  effectName: string,
  effectKind: 'videoEffect' | 'audioEffect' | 'videoTransition' | 'audioTransition',
  matchName?: string,
  instanceName?: string,
): { item: any; via: string } {
  if (effectKind === 'videoTransition') {
    return resolveQeTransitionWithMeta('video', effectName, matchName, instanceName);
  }
  if (effectKind === 'audioTransition') {
    return resolveQeTransitionWithMeta('audio', effectName, matchName, instanceName);
  }
  if (effectKind === 'audioEffect') {
    return resolveQeEffectWithMeta('audio', effectName, matchName, instanceName);
  }
  return resolveQeEffectWithMeta('video', effectName, matchName, instanceName);
}

function resolveCatalogQeEffect(
  effectName: string,
  effectKind: 'videoEffect' | 'audioEffect' | 'videoTransition' | 'audioTransition',
  matchName?: string,
  instanceName?: string,
): any {
  return resolveCatalogQeEffectWithMeta(effectName, effectKind, matchName, instanceName).item;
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

function describeTransitionItem(tr: any): {
  nodeId: string;
  name: string;
  startTicks: string;
  endTicks: string;
} {
  var nodeId = tr && tr.nodeId != null ? String(tr.nodeId) : '';
  var name = '';
  if (tr && tr.name) {
    name = String(tr.name);
  } else if (tr && tr.matchName) {
    name = String(tr.matchName);
  } else if (tr && tr.components && tr.components.numItems > 0 && tr.components[0]) {
    name = String(tr.components[0].displayName || tr.components[0].matchName || '');
  }
  var startTicks = tr && tr.start && tr.start.ticks != null ? String(tr.start.ticks) : '';
  var endTicks = tr && tr.end && tr.end.ticks != null ? String(tr.end.ticks) : '';
  return {
    nodeId: nodeId,
    name: name,
    startTicks: startTicks,
    endTicks: endTicks,
  };
}

function transitionDescsEqual(
  a: { nodeId: string; name: string; startTicks: string; endTicks: string },
  b: { nodeId: string; name: string; startTicks: string; endTicks: string },
): boolean {
  if (a.nodeId || b.nodeId) {
    return a.nodeId === b.nodeId && a.name === b.name;
  }
  return a.name === b.name && a.startTicks === b.startTicks && a.endTicks === b.endTicks;
}

function transitionCoversCut(tr: any, cutTicks: number, tolTicks: number): boolean {
  var sTicks = tr ? readTimeTicksSafe(tr.start) : null;
  var eTicks = tr ? readTimeTicksSafe(tr.end) : null;
  if (sTicks !== null && eTicks !== null) {
    return sTicks - tolTicks <= cutTicks && cutTicks <= eTicks + tolTicks;
  }
  if (sTicks !== null) {
    return Math.abs(sTicks - cutTicks) <= Math.max(EFFECT_TICKS_PER_SEC, tolTicks);
  }
  if (eTicks !== null) {
    return Math.abs(eTicks - cutTicks) <= Math.max(EFFECT_TICKS_PER_SEC, tolTicks);
  }
  return true;
}

function didReplaceTransitionAtCut(
  beforeList: any[],
  afterList: any[],
  cutTicks: number,
  ticksPerFrame: number,
): boolean {
  var tolTicks = Math.max(2 * ticksPerFrame, 10000);
  var beforeDescs: Array<{ nodeId: string; name: string; startTicks: string; endTicks: string }> = [];
  for (var b = 0; b < beforeList.length; b++) {
    beforeDescs.push(describeTransitionItem(beforeList[b]));
  }
  for (var a = 0; a < afterList.length; a++) {
    var afterTr = afterList[a];
    if (!transitionCoversCut(afterTr, cutTicks, tolTicks)) continue;
    var aDesc = describeTransitionItem(afterTr);
    var matchedBefore = false;
    for (var j = 0; j < beforeDescs.length; j++) {
      if (transitionDescsEqual(aDesc, beforeDescs[j])) {
        matchedBefore = true;
        break;
      }
    }
    if (!matchedBefore) return true;
  }
  return false;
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

  var beforeDescs: Array<{ nodeId: string; name: string; startTicks: string; endTicks: string }> = [];
  for (var bd = 0; bd < beforeList.length; bd++) {
    beforeDescs.push(describeTransitionItem(beforeList[bd]));
  }

  var bestNew: any = null;
  var bestDist = Infinity;
  for (var i = 0; i < afterList.length; i++) {
    var tr = afterList[i];
    var trDesc = describeTransitionItem(tr);
    var seenBefore = false;
    for (var b = 0; b < beforeList.length; b++) {
      if (beforeList[b] === tr || transitionDescsEqual(trDesc, beforeDescs[b])) {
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
  if (afterList.length > beforeList.length) {
    return afterList[afterList.length - 1];
  }

  var bestNear: any = null;
  var bestNearDist = Infinity;
  for (var k = 0; k < afterList.length; k++) {
    var cur = afterList[k];
    var curTicks = readTimeTicksSafe(cur && cur.start);
    var d = curTicks !== null ? Math.abs(curTicks - nearCutTicks) : Infinity;
    if (!bestNear || d < bestNearDist) {
      bestNear = cur;
      bestNearDist = d;
    }
  }
  return bestNear || afterList[afterList.length - 1];
}

var TRANS_PARAM_ALIAS_GROUPS: string[][] = [
  ['direction', 'direcao', 'orientacao', 'orientation', 'edge', 'borda', 'push edge', 'borda do empurrao', 'lado', 'side'],
  ['reverse', 'inverter', 'reverter', 'invert', 'swap', 'trocar'],
  ['alignment', 'alinhamento'],
  ['border width', 'largura da borda', 'espessura da borda', 'stroke width'],
  ['border color', 'cor da borda', 'stroke color'],
  ['start', 'inicio', 'comeco'],
  ['end', 'fim', 'final'],
  ['angle', 'angulo'],
  ['motion blur', 'desfoque de movimento', 'motionblur'],
  ['ease', 'suavidade', 'suavizacao', 'easing', 'smoothness'],
  ['softness', 'feather', 'difusao', 'maciez'],
  ['show actual sources', 'mostrar origens reais', 'mostrar fontes reais', 'actual sources'],
  ['speed', 'velocidade', 'rate', 'taxa'],
  ['intensity', 'intensidade', 'strength', 'forca', 'amount', 'quantidade'],
  ['center', 'centro', 'origin', 'origem', 'point', 'ponto'],
  ['scale', 'escala', 'zoom'],
  ['slide', 'deslizar'],
];

var FILTER_PARAM_ALIAS_GROUPS: string[][] = [
  ['position', 'posicao'],
  ['scale', 'escala'],
  ['scale height', 'altura da escala'],
  ['scale width', 'largura da escala'],
  ['uniform scale', 'escala uniforme', 'escala proporcional'],
  ['rotation', 'rotacao'],
  ['anchor point', 'ponto de ancoragem'],
  ['anti-flicker filter', 'filtro anticintilacao'],
  ['opacity', 'opacidade'],
  ['blend mode', 'modo de mesclagem'],
  ['blurriness', 'desfoque'],
  ['blur dimensions', 'dimensoes do desfoque'],
  ['repeat edge pixels', 'repetir pixels da borda'],
  ['direction', 'direcao'],
  ['blur length', 'comprimento do desfoque'],
  ['softness', 'suavidade', 'maciez', 'suavizacao'],
  ['amount', 'quantidade'],
  ['threshold', 'limiar'],
  ['radius', 'raio'],
  ['intensity', 'intensidade'],
  ['angle', 'angulo'],
  ['center', 'centro'],
  ['feather', 'difusao'],
  ['expansion', 'expansao'],
  ['left', 'esquerda'],
  ['top', 'superior', 'topo'],
  ['right', 'direita'],
  ['bottom', 'inferior'],
  ['width', 'largura'],
  ['height', 'altura'],
  ['color', 'cor'],
  ['brightness', 'brilho'],
  ['contrast', 'contraste'],
  ['saturation', 'saturacao'],
  ['exposure', 'exposicao'],
  ['highlights', 'realces'],
  ['shadows', 'sombras'],
  ['whites', 'brancos'],
  ['blacks', 'pretos'],
  ['temperature', 'temperatura'],
  ['tint', 'tonalidade'],
  ['vibrance', 'vibratilidade'],
  ['shutter angle', 'angulo do obturador'],
  ["use composition's shutter angle", 'usar angulo do obturador da composicao'],
  ['skew', 'inclinacao'],
  ['skew axis', 'eixo de inclinacao'],
  ['level', 'nivel'],
  ['gain', 'ganho'],
  ['bypass', 'ignorar'],
  ['mix', 'mistura'],
];

function foldLatinDiacritics(str: string): string {
  return String(str || '')
    .replace(/[\u00e0-\u00e5\u00c0-\u00c5]/g, 'a')
    .replace(/[\u00e8-\u00eb\u00c8-\u00cb]/g, 'e')
    .replace(/[\u00ec-\u00ef\u00cc-\u00cf]/g, 'i')
    .replace(/[\u00f2-\u00f6\u00d2-\u00d6]/g, 'o')
    .replace(/[\u00f9-\u00fc\u00d9-\u00dc]/g, 'u')
    .replace(/[\u00e7\u00c7]/g, 'c')
    .replace(/[\u00f1\u00d1]/g, 'n');
}

function normalizeAliasKey(str: string): string {
  return foldLatinDiacritics(normalizeLookupKey(str));
}

function getParamCandidateKeysFromGroups(displayName: string, groups: string[][]): string[] {
  var base = normalizeAliasKey(displayName);
  var out: string[] = [];
  if (base) out.push(base);
  for (var g = 0; g < groups.length; g++) {
    var grp = groups[g];
    var hit = false;
    for (var i = 0; i < grp.length; i++) {
      if (grp[i] === base) {
        hit = true;
        break;
      }
    }
    if (hit) {
      for (var j = 0; j < grp.length; j++) {
        if (grp[j] !== base) out.push(grp[j]);
      }
    }
  }
  return out;
}

function getTransParamCandidateKeys(displayName: string): string[] {
  return getParamCandidateKeysFromGroups(displayName, TRANS_PARAM_ALIAS_GROUPS);
}

function getFilterParamCandidateKeys(displayName: string): string[] {
  return getParamCandidateKeysFromGroups(displayName, FILTER_PARAM_ALIAS_GROUPS);
}

function doesParamNameMatchKeys(candidateName: string, targetKeys: string[]): boolean {
  var candKey = normalizeAliasKey(candidateName);
  if (!candKey) return false;
  for (var i = 0; i < targetKeys.length; i++) {
    if (candKey === targetKeys[i]) return true;
  }
  return false;
}

function isReverseTransParamKey(name: string): boolean {
  var k = normalizeAliasKey(name);
  return k === 'reverse' || k === 'inverter' || k === 'reverter' || k === 'invert';
}

function findMatchingQeTransitionParamName(pSpec: any, qeNames: string[]): string {
  var rawDisp = String(pSpec.displayName || '');
  var targetKeys = getTransParamCandidateKeys(rawDisp);

  // 1. Exact normalized match (with diacritics folded)
  var baseKey = normalizeAliasKey(rawDisp);
  for (var qn = 0; qn < qeNames.length; qn++) {
    if (normalizeAliasKey(qeNames[qn]) === baseKey) {
      return qeNames[qn];
    }
  }

  // 2. Bilingual EN <-> PT-BR alias match
  for (var k = 0; k < targetKeys.length; k++) {
    for (var qn2 = 0; qn2 < qeNames.length; qn2++) {
      if (normalizeAliasKey(qeNames[qn2]) === targetKeys[k]) {
        return qeNames[qn2];
      }
    }
  }

  // 3. Positional fallback when .prfpset omitted <Name> and recorded generic "Param N"
  if (isGenericParamPlaceholder(rawDisp) && isFiniteNumber(pSpec.paramIndex)) {
    var idx = Math.round(Number(pSpec.paramIndex));
    if (idx >= 0 && idx < qeNames.length && !isSkippableInternalParamName(qeNames[idx])) {
      return qeNames[idx];
    }
  }

  return '';
}

function trySetQeParamCall(fn: (...args: any[]) => any, ctx: any, args: any[]): boolean {
  try {
    var res = fn.apply(ctx, args);
    return res !== false;
  } catch (e) {
    return false;
  }
}

function invokeQeSetParamValue(
  target: any,
  qName: string,
  pSpec: Record<string, unknown>,
  trItem: any,
): boolean {
  if (!target || typeof target.setParamValue !== 'function') return false;
  var pKind = String(pSpec.kind || 'number');
  if (
    trItem &&
    typeof trItem.setReverse === 'function' &&
    (isReverseTransParamKey(qName) || isReverseTransParamKey(String(pSpec.displayName || '')))
  ) {
    try {
      trItem.setReverse(Boolean(pSpec.value));
    } catch (eRev) {}
  }

  if (pKind === 'color' && isArrayLike(pSpec.colorValue) && (pSpec.colorValue as any[]).length >= 4) {
    var c = pSpec.colorValue as number[];
    if (trySetQeParamCall(target.setParamValue, target, [qName, [Number(c[0]), Number(c[1]), Number(c[2]), Number(c[3])]])) {
      return true;
    }
    if (trySetQeParamCall(target.setParamValue, target, [qName, Number(c[0]), Number(c[1]), Number(c[2]), Number(c[3])])) {
      return true;
    }
    return trySetQeParamCall(target.setParamValue, target, [qName, Number(c[1]), Number(c[2]), Number(c[3]), Number(c[0])]);
  }

  if (pKind === 'point2d' && isArrayLike(pSpec.value) && (pSpec.value as any[]).length >= 2) {
    var pt = pSpec.value as number[];
    var px = Number(pt[0]);
    var py = Number(pt[1]);
    if (trySetQeParamCall(target.setParamValue, target, [qName, [px, py]])) {
      return true;
    }
    if (trySetQeParamCall(target.setParamValue, target, [qName, px, py])) {
      return true;
    }
    return trySetQeParamCall(target.setParamValue, target, [qName, String(px) + ':' + String(py)]);
  }

  if (pKind === 'boolean') {
    var bVal = Boolean(pSpec.value);
    if (trySetQeParamCall(target.setParamValue, target, [qName, bVal])) {
      return true;
    }
    return trySetQeParamCall(target.setParamValue, target, [qName, bVal ? 1 : 0]);
  }

  return trySetQeParamCall(target.setParamValue, target, [qName, pSpec.value]);
}

function isWritableTransitionParamSpec(pSpec: any): boolean {
  if (!pSpec || !pSpec.displayName) return false;
  if (pSpec.kind === 'opaque') return false;
  if (isSkippableInternalParamName(String(pSpec.displayName))) return false;
  if (pSpec.value === null || pSpec.value === undefined) {
    return Boolean(pSpec.kind === 'color' && isArrayLike(pSpec.colorValue));
  }
  return true;
}

function hasWritableTransitionParams(spec: any): boolean {
  if (!spec || !spec.params) return false;
  for (var i = 0; i < spec.params.length; i++) {
    if (isWritableTransitionParamSpec(spec.params[i])) return true;
  }
  return false;
}

function applySpecToQeTarget(
  target: any,
  spec: { matchName: string; params: Array<Record<string, unknown>> },
  trItem: any,
): number {
  if (!target || typeof target.setParamValue !== 'function') return 0;
  var qeNames: string[] =
    typeof target.getParamList === 'function' ? toStringList(target.getParamList()) : [];
  var wrote = 0;
  for (var i = 0; i < spec.params.length; i++) {
    var pSpec: any = spec.params[i];
    if (!isWritableTransitionParamSpec(pSpec)) continue;
    var disp = String(pSpec.displayName || '');
    if (qeNames.length > 0) {
      var matchedName = findMatchingQeTransitionParamName(pSpec, qeNames);
      if (!matchedName) continue;
      if (invokeQeSetParamValue(target, matchedName, pSpec, trItem)) {
        wrote++;
      }
      continue;
    }

    // Fallback when getParamList() is absent or returns empty:
    // probe getParamValue if available or apply non-generic displayName directly.
    if (!isGenericParamPlaceholder(disp)) {
      if (typeof target.getParamValue === 'function') {
        var probedOk = false;
        try {
          if (target.getParamValue(disp) !== undefined) {
            probedOk = invokeQeSetParamValue(target, disp, pSpec, trItem);
          }
        } catch (eProbe) {}
        if (probedOk) {
          wrote++;
          continue;
        }
      } else if (invokeQeSetParamValue(target, disp, pSpec, trItem)) {
        wrote++;
      }
    }
  }
  return wrote;
}

function applyParamsToTransitionItem(
  seq: any,
  trItem: any,
  spec: { matchName: string; displayName?: string; params: Array<Record<string, unknown>> },
): number {
  if (!trItem || !spec || !spec.params || spec.params.length === 0) return 0;
  var wrote = 0;
  try {
    if (trItem.components && trItem.components.numItems > 0) {
      var domComp = trItem.components[0];
      for (var dc = 0; dc < trItem.components.numItems; dc++) {
        if (componentMatchesSpec(trItem.components[dc], spec.matchName, spec.displayName || '')) {
          domComp = trItem.components[dc];
          break;
        }
      }
      wrote += applyCapturedParamsToComponent(seq, trItem, domComp, spec);
      if (wrote > 0) return wrote;
    }

    if (typeof trItem.getComponentAt === 'function') {
      // Do NOT gate on numComponents > 0: real Premiere QE transitions often omit numComponents
      // even though getComponentAt(0) returns a valid configurable component.
      var compCount =
        typeof trItem.numComponents === 'number' && trItem.numComponents > 0
          ? trItem.numComponents
          : 1;
      for (var c = 0; c < compCount; c++) {
        try {
          var qComp = trItem.getComponentAt(c);
          if (qComp && typeof qComp.setParamValue === 'function') {
            wrote += applySpecToQeTarget(qComp, spec, trItem);
          }
        } catch (eQComp) {}
      }
      if (wrote > 0) return wrote;
    }

    if (typeof trItem.setParamValue === 'function') {
      wrote += applySpecToQeTarget(trItem, spec, trItem);
      if (wrote > 0) return wrote;
    }

    if (typeof trItem.setReverse === 'function') {
      for (var rp = 0; rp < spec.params.length; rp++) {
        var rSpec: any = spec.params[rp];
        if (rSpec && rSpec.displayName && isReverseTransParamKey(String(rSpec.displayName))) {
          try {
            trItem.setReverse(Boolean(rSpec.value));
            wrote++;
            break;
          } catch (eRevOnly) {}
        }
      }
    }
  } catch (eTr) {}
  return wrote;
}

function formatTransitionDurationTimecodes(
  seq: any,
  clip: any,
  durationTicks?: number,
): {
  primaryTc: string;
  altTc: string;
  shortPrimaryTc: string;
  shortAltTc: string;
  framesStr: string;
} {
  var fps = resolveSequenceFpsForEffects(seq);
  var safeFps = Math.max(1, Math.round(fps));

  var durSec = durationTicks && durationTicks > 0 ? Number(durationTicks) / EFFECT_TICKS_PER_SEC : 1.0;
  var totalFrames = Math.max(1, Math.round(durSec * safeFps));

  // Clamp to clip duration so short clips don't reject 1s default transitions
  try {
    var clipStartSec = readTimeSecondsSafe(clip && clip.start);
    var clipEndSec = readTimeSecondsSafe(clip && clip.end);
    if (clipStartSec !== null && clipEndSec !== null) {
      var clipSec = clipEndSec - clipStartSec;
      if (isFinite(clipSec) && clipSec > 0) {
        var maxClipFrames = Math.max(1, Math.floor(clipSec * safeFps));
        if (totalFrames > maxClipFrames) totalFrames = maxClipFrames;
      }
    }
  } catch (eDur) {}

  var parts = computeTimecodeParts(totalFrames, safeFps, false);
  var colonTc =
    padTwoDigits(parts.hh) +
    ':' +
    padTwoDigits(parts.mm) +
    ':' +
    padTwoDigits(parts.ss) +
    ':' +
    padTwoDigits(parts.ff);
  var semiTc =
    padTwoDigits(parts.hh) +
    ';' +
    padTwoDigits(parts.mm) +
    ';' +
    padTwoDigits(parts.ss) +
    ';' +
    padTwoDigits(parts.ff);
  var shortSemiTc = String(parts.ss) + ';' + padTwoDigits(parts.ff);
  var shortColonTc = String(parts.ss) + ':' + padTwoDigits(parts.ff);
  if (parts.mm > 0 || parts.hh > 0) {
    shortSemiTc = semiTc;
    shortColonTc = colonTc;
  }
  var framesStr = String(totalFrames);
  var useSemi = isDropFrameSequence(seq);

  return {
    primaryTc: useSemi ? semiTc : colonTc,
    altTc: useSemi ? colonTc : semiTc,
    shortPrimaryTc: useSemi ? shortSemiTc : shortColonTc,
    shortAltTc: useSemi ? shortColonTc : shortSemiTc,
    framesStr: framesStr,
  };
}

function hasAdjacentClipAtEdge(
  domTrack: any,
  domClip: any,
  atStart: boolean,
  ticksPerFrame: number,
): boolean {
  if (!domTrack || !domTrack.clips || !domClip) return false;
  var cStart = readTimeTicksSafe(domClip.start);
  var cEnd = readTimeTicksSafe(domClip.end);
  if (cStart === null || cEnd === null) return false;
  var cutTicks = atStart ? cStart : cEnd;
  var tolTicks = Math.max(2.1 * ticksPerFrame, 10000);
  var domId = domClip.nodeId ? String(domClip.nodeId) : '';
  var numClips = typeof domTrack.clips.numItems === 'number' ? domTrack.clips.numItems : 0;

  for (var i = 0; i < numClips; i++) {
    var other = domTrack.clips[i];
    if (!other || other === domClip) continue;
    if (domId && other.nodeId && String(other.nodeId) === domId) continue;
    var oStart = readTimeTicksSafe(other.start);
    var oEnd = readTimeTicksSafe(other.end);
    if (oStart === null || oEnd === null) continue;
    if (atStart) {
      if (Math.abs(oEnd - cutTicks) <= tolTicks && oStart < cutTicks) return true;
    } else {
      if (Math.abs(oStart - cutTicks) <= tolTicks && oEnd > cutTicks) return true;
    }
  }
  return false;
}

function dedupeStringValues(values: string[]): string[] {
  var out: string[] = [];
  var seen: Record<string, boolean> = {};
  for (var i = 0; i < values.length; i++) {
    var val = values[i];
    if (val && !seen[val]) {
      seen[val] = true;
      out.push(val);
    }
  }
  return out;
}

function invokeAddTransitionAttempt(
  qeItem: any,
  argCount: number,
  fxObj: any,
  atStart: boolean,
  tc: string,
  align: number,
  forceSingle: boolean,
  isVideo: boolean,
): { called: boolean; ret: unknown } {
  try {
    var res: unknown = undefined;
    if (argCount === 5) {
      res = qeItem.addTransition(fxObj, atStart, tc, '0', align);
    } else if (argCount === 6) {
      res = qeItem.addTransition(fxObj, atStart, tc, '0', align, forceSingle);
    } else if (argCount === 7) {
      res = qeItem.addTransition(fxObj, atStart, tc, '0', align, forceSingle, isVideo);
    } else if (argCount === 3) {
      res = qeItem.addTransition(fxObj, atStart, tc);
    } else if (argCount === 2) {
      res = qeItem.addTransition(fxObj, atStart);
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
  specForParams?: { matchName: string; displayName?: string; params: Array<Record<string, unknown>> },
  lookupVia?: string,
): { applied: number; updatedParams: number; diag: string; warning?: string } {
  var viaTag = lookupVia || 'unknown';
  if (!fxObj || !clipInfo || !clipInfo.clip) {
    return { applied: 0, updatedParams: 0, diag: 'via=' + viaTag + '; clip=missing' };
  }
  var domClip = clipInfo.clip;
  var qeItem = findMatchingQeClip(qeSeq, domClip, clipInfo.trackType, clipInfo.trackIndex);
  if (!qeItem || typeof qeItem.addTransition !== 'function') {
    return {
      applied: 0,
      updatedParams: 0,
      diag: 'via=' + viaTag + '; qeItem=' + (qeItem ? 'no-addTransition' : 'missing'),
    };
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
  var initialQeTrack = getQeTrackForTransition(qeSeq, clipInfo.trackType, clipInfo.trackIndex);

  var fps = resolveSequenceFpsForEffects(seq);
  var ticksPerFrame = fps > 0 ? EFFECT_TICKS_PER_SEC / fps : Math.round(EFFECT_TICKS_PER_SEC / 30);
  var tcs = formatTransitionDurationTimecodes(seq, domClip, durationTicks);
  var tcList = dedupeStringValues([
    tcs.primaryTc,
    tcs.altTc,
    tcs.shortPrimaryTc,
    tcs.shortAltTc,
    tcs.framesStr,
  ]);
  var isVideoBool = clipInfo.trackType !== 'audio';

  var applied = 0;
  var updatedParams = 0;
  var failDiags: string[] = [];

  for (var i = 0; i < insertFlags.length; i++) {
    var atStart = insertFlags[i];
    var edgeLabel = atStart ? 'start' : 'end';
    var hasAdj = hasAdjacentClipAtEdge(domTrack, domClip, atStart, ticksPerFrame);
    var insideAlign = atStart ? 1 : 0;
    var outsideAlign = atStart ? 0 : 1;
    var alignList = hasAdj
      ? [0.5, insideAlign, outsideAlign]
      : [insideAlign, 0.5, outsideAlign];

    var targetCutTicks = 0;
    if (atStart) {
      var stTk = readTimeTicksSafe(domClip.start);
      if (stTk !== null) targetCutTicks = stTk;
    } else {
      var enTk = readTimeTicksSafe(domClip.end);
      if (enTk !== null) targetCutTicks = enTk;
    }

    var currentQeTrack =
      getQeTrackForTransition(qeSeq, clipInfo.trackType, clipInfo.trackIndex) || initialQeTrack;
    var beforeSnap = snapshotTrackTransitions(domTrack, currentQeTrack);
    var hasTransitionsApi = beforeSnap.hasApi;
    var countBefore = beforeSnap.count;

    // Build ordered attempts: 5-arg & 6-arg across tcList x alignList, then 7-arg, 3-arg, 2-arg, 1-arg
    var attempts: Array<{ args: number; tc: string; align: number; forceSingle: boolean }> = [];
    for (var tIdx = 0; tIdx < tcList.length; tIdx++) {
      for (var aIdx = 0; aIdx < alignList.length; aIdx++) {
        attempts.push({ args: 5, tc: tcList[tIdx], align: alignList[aIdx], forceSingle: false });
        attempts.push({ args: 6, tc: tcList[tIdx], align: alignList[aIdx], forceSingle: true });
      }
    }
    var sevenTcCount = Math.min(2, tcList.length);
    for (var t7 = 0; t7 < sevenTcCount; t7++) {
      for (var a7 = 0; a7 < alignList.length; a7++) {
        attempts.push({ args: 7, tc: tcList[t7], align: alignList[a7], forceSingle: !hasAdj });
        if (hasAdj) {
          attempts.push({ args: 7, tc: tcList[t7], align: alignList[a7], forceSingle: true });
        }
      }
    }
    for (var t3 = 0; t3 < tcList.length; t3++) {
      attempts.push({ args: 3, tc: tcList[t3], align: 0.5, forceSingle: false });
    }
    attempts.push({ args: 2, tc: tcList[0], align: 0.5, forceSingle: false });
    attempts.push({ args: 1, tc: tcList[0], align: 0.5, forceSingle: false });

    var addedOk = false;
    var tries = 0;
    var lastAfterCount = countBefore;
    var lastRet: unknown = undefined;
    var activeQeTrack = currentQeTrack;

    for (var k = 0; k < attempts.length; k++) {
      var att = attempts[k];
      tries++;
      var inv = invokeAddTransitionAttempt(
        qeItem,
        att.args,
        fxObj,
        atStart,
        att.tc,
        att.align,
        att.forceSingle,
        isVideoBool,
      );
      if (!inv.called) {
        lastRet = 'throw';
        continue;
      }
      lastRet = inv.ret;

      var liveQeSeq = resolveActiveQeSequence(qeSeq);
      var postSnapTrack =
        getQeTrackForTransition(liveQeSeq, clipInfo.trackType, clipInfo.trackIndex) || activeQeTrack;
      if (hasTransitionsApi) {
        activeQeTrack = postSnapTrack;
        var afterSnap = snapshotTrackTransitions(domTrack, postSnapTrack);
        lastAfterCount = afterSnap.count;
        if (afterSnap.count > countBefore) {
          addedOk = true;
          break;
        }
        if (
          inv.ret === true &&
          didReplaceTransitionAtCut(beforeSnap.items, afterSnap.items, targetCutTicks, ticksPerFrame)
        ) {
          addedOk = true;
          break;
        }
      } else if (inv.ret !== false) {
        activeQeTrack = postSnapTrack;
        addedOk = true;
        break;
      }
    }

    if (addedOk) {
      applied++;
      if (specForParams && specForParams.params && specForParams.params.length > 0) {
        try {
          var finalQeSeq = resolveActiveQeSequence(qeSeq);
          var finalQeTrack =
            getQeTrackForTransition(finalQeSeq, clipInfo.trackType, clipInfo.trackIndex) || activeQeTrack;
          var newTr = findNewlyAddedTransitionItem(
            beforeSnap.items,
            domTrack,
            finalQeTrack,
            targetCutTicks,
          );
          if (newTr) {
            updatedParams += applyParamsToTransitionItem(seq, newTr, specForParams);
          }
        } catch (eTrParam) {}
      }
    } else {
      failDiags.push(
        'borda=' +
          edgeLabel +
          '; via=' +
          viaTag +
          '; adj=' +
          (hasAdj ? '1' : '0') +
          '; tries=' +
          tries +
          '; before=' +
          countBefore +
          '; after=' +
          lastAfterCount +
          '; ret=' +
          String(lastRet),
      );
    }
  }

  var trWarning: string | undefined = undefined;
  if (applied > 0 && hasWritableTransitionParams(specForParams) && updatedParams === 0) {
    trWarning =
      'Transi\u00e7\u00e3o "' +
      String((specForParams && (specForParams.displayName || specForParams.matchName)) || 'Transition') +
      '" inserida no modo padr\u00e3o (a API do Premiere bloqueia dire\u00e7\u00f5es/ajustes salvos de presets de transi\u00e7\u00e3o; para manter a dire\u00e7\u00e3o, aplique pelo painel Effects do Premiere)';
  }

  var outTr: { applied: number; updatedParams: number; diag: string; warning?: string } = {
    applied: applied,
    updatedParams: updatedParams,
    diag: failDiags.join(' | '),
  };
  if (trWarning) {
    outTr.warning = trWarning;
  }
  return outTr;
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
    var resolved = resolveCatalogQeEffectWithMeta(entry.effectName, entry.effectKind);
    var fxObj = resolved.item;
    if (!fxObj) {
      skippedEffects.push(entry.effectName + ' (n\u00e3o encontrado)');
      continue;
    }

    var hitsForThisEffect = 0;
    var isTransition =
      entry.effectKind === 'videoTransition' || entry.effectKind === 'audioTransition';
    var lastTransDiag = '';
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
          resolved.via,
        );
        if (tRes.applied > 0) {
          hitsForThisEffect += tRes.applied;
          appliedOperations += tRes.applied;
        } else if (tRes.diag) {
          lastTransDiag = tRes.diag;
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
    } else if (isTransition && lastTransDiag) {
      skippedEffects.push(entry.effectName + ' (' + lastTransDiag + ')');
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
  usePlayheadFallback?: boolean;
}): { appliedCount: number } {
  ensureQeReady();
  var seq = app.project ? app.project.activeSequence : null;
  var qeSeq = typeof qe !== 'undefined' && qe && qe.project ? qe.project.getActiveSequence() : null;
  if (!seq || !qeSeq) throw new Error('Nenhuma sequencia ativa no Premiere Pro.');

  var wantMedia: 'video' | 'audio' =
    opts.effectKind === 'audioEffect' || opts.effectKind === 'audioTransition' ? 'audio' : 'video';
  var clips = getAllSelectedClipMatches(seq, wantMedia);
  var usedPlayheadFallback = false;
  if (clips.length === 0) {
    if (opts.usePlayheadFallback) {
      clips = getPlayheadClipsOnTargetedTracks(seq, wantMedia);
      usedPlayheadFallback = true;
    } else {
      throw new Error(
        wantMedia === 'audio'
          ? 'NO_SELECTION: Selecione pelo menos um clipe de \u00e1udio na timeline.'
          : 'NO_SELECTION: Selecione pelo menos um clipe de v\u00eddeo na timeline.',
      );
    }
  }

  var effectiveEdge = opts.transitionEdge;
  if (
    usedPlayheadFallback &&
    (!effectiveEdge || effectiveEdge === 'auto') &&
    (opts.effectKind === 'videoTransition' || opts.effectKind === 'audioTransition') &&
    clips.length > 0
  ) {
    effectiveEdge = resolvePlayheadTransitionEdge(seq, clips[0].clip);
  }

  var fxObj = resolveCatalogQeEffect(opts.effectName, opts.effectKind);
  if (!fxObj) {
    throw new Error('Efeito n\u00e3o encontrado no Premiere Pro: ' + opts.effectName);
  }

  var res = applyCatalogListToMatches(
    seq,
    qeSeq,
    clips,
    [{ effectName: opts.effectName, effectKind: opts.effectKind }],
    effectiveEdge,
  );
  if (res.appliedOperations === 0) {
    var isTrans =
      opts.effectKind === 'videoTransition' || opts.effectKind === 'audioTransition';
    if (isTrans) {
      var detail = res.skippedEffects.length > 0 ? ' [' + res.skippedEffects.join(', ') + ']' : '';
      throw new Error(
        'N\u00e3o foi poss\u00edvel aplicar a transi\u00e7\u00e3o "' +
          opts.effectName +
          '". Verifique se o clipe tem sobra/espa\u00e7o suficiente na borda selecionada.' +
          detail,
      );
    }
    throw new Error('N\u00e3o foi poss\u00edvel aplicar "' + opts.effectName + '" nos clipes selecionados.');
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
      'Nenhum efeito p\u00f4de ser aplicado nos clipes selecionados (' + res.skippedEffects.join(', ') + ').',
    );
  }

  return res;
}

export function findExistingKeyNearTicks(
  prop: any,
  targetTicks: number,
  toleranceTicks: number,
  exactTicksStr?: string,
): any {
  if (!prop || !prop.getKeys) return null;
  try {
    return pickKeyNearTicks(prop.getKeys() || [], targetTicks, toleranceTicks, exactTicksStr);
  } catch (e) {}
  return null;
}

export function pickKeyNearTicks(keys: any[], targetTicks: number, toleranceTicks: number, exactTicksStr?: string): any {
  try {
    var bestKey: any = null;
    var bestDist = toleranceTicks + 1;
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (!k || k.ticks == null) continue;
      if (exactTicksStr && String(k.ticks) === exactTicksStr) {
        return k;
      }
      var d = Math.abs(Number(k.ticks) - targetTicks);
      if (d <= toleranceTicks && d < bestDist) {
        bestDist = d;
        bestKey = k;
      }
    }
    return bestKey;
  } catch (e) {}
  return null;
}

export function writePropKeyValueSafe(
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

function evaluateCurrentPropAtPlayhead(
  prop: any,
  seq: any,
  clip: any,
  kind: string,
  playTicksNum: number,
): { val: unknown; colorVal: number[] | null } {
  var cur = readCurrentPropScalarAndColor(prop, kind);
  var isTV = prop.isTimeVarying ? Boolean(prop.isTimeVarying()) : false;
  if (!isTV) return cur;
  var clipFrame = resolveClipTimeFrame(seq, clip);
  var kfs = readPropKeyframesSafe(
    prop,
    kind,
    cur.val,
    clipFrame.srcInTicks,
    clipFrame.srcSpanTicks,
    clipFrame.srcOutTicks,
  );
  if (kfs.length === 0) return cur;
  if (kind === 'color') {
    var evalCol = evaluatePropValueAtTicks('color', kfs, playTicksNum, cur.colorVal);
    if (isArrayLike(evalCol) && (evalCol as any[]).length >= 4) {
      cur.colorVal = [
        clampColorChannel(Number((evalCol as any[])[0])),
        clampColorChannel(Number((evalCol as any[])[1])),
        clampColorChannel(Number((evalCol as any[])[2])),
        clampColorChannel(Number((evalCol as any[])[3])),
      ];
    }
  } else if (kind !== 'opaque') {
    cur.val = evaluatePropValueAtTicks(kind, kfs, playTicksNum, cur.val);
  }
  return cur;
}

function enableTimeVaryingWithCleanPlayheadKey(
  prop: any,
  playKey: { timeObj: any; ticksNum: number; halfFrameTicks: number },
  kind: string,
): void {
  var beforeSnap = readCurrentPropScalarAndColor(prop, kind);
  prop.setTimeVarying(true);
  clearPropKeysSafe(prop);
  if (prop.addKey) {
    prop.addKey(playKey.timeObj);
  }
  writePropKeyValueSafe(prop, playKey.timeObj, kind, beforeSnap.val, beforeSnap.colorVal);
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
  if (!seq) throw new Error('Nenhuma sequ\u00eancia ativa.');
  var match = findDomClipWithTrack(seq, opts.clipNodeId);
  if (!match || !match.clip || !match.clip.components) {
    throw new Error('Clipe n\u00e3o encontrado.');
  }
  var comp = match.clip.components[opts.componentIndex];
  if (!comp || !comp.properties) throw new Error('Componente inv\u00e1lido.');
  var prop = comp.properties[opts.paramIndex];
  if (!prop) throw new Error('Par\u00e2metro inv\u00e1lido.');

  if (opts.toggleKeyframeAtPlayhead) {
    if (typeof prop.areKeyframesSupported === 'function' && !prop.areKeyframesSupported()) {
      throw new Error('Este par\u00e2metro n\u00e3o suporta keyframes.');
    }
    if (!prop.setTimeVarying) {
      throw new Error('Par\u00e2metro n\u00e3o exp\u00f5e controle de keyframes no Premiere.');
    }
    var playKey = resolveClipKeyTimeForPlayhead(seq, match.clip);
    var alreadyTV = prop.isTimeVarying ? Boolean(prop.isTimeVarying()) : false;

    if (!alreadyTV) {
      enableTimeVaryingWithCleanPlayheadKey(prop, playKey, opts.kind);
      return { ok: true };
    }

    var nearKey = findExistingKeyNearTicks(prop, playKey.ticksNum, playKey.halfFrameTicks);
    if (nearKey && prop.removeKey) {
      prop.removeKey(nearKey);
      return { ok: true };
    }

    var evaluated = evaluateCurrentPropAtPlayhead(prop, seq, match.clip, opts.kind, playKey.ticksNum);
    if (prop.addKey) {
      prop.addKey(playKey.timeObj);
    }
    writePropKeyValueSafe(prop, playKey.timeObj, opts.kind, evaluated.val, evaluated.colorVal);
    return { ok: true };
  }

  if (typeof opts.setTimeVarying === 'boolean') {
    if (opts.setTimeVarying && typeof prop.areKeyframesSupported === 'function' && !prop.areKeyframesSupported()) {
      throw new Error('Este par\u00e2metro n\u00e3o suporta keyframes.');
    }
    if (!prop.setTimeVarying) {
      throw new Error('Par\u00e2metro n\u00e3o exp\u00f5e controle de keyframes no Premiere.');
    }

    var firstKey = resolveClipKeyTimeForPlayhead(seq, match.clip);
    var wasTV = prop.isTimeVarying ? Boolean(prop.isTimeVarying()) : false;
    if (opts.setTimeVarying) {
      if (!wasTV) {
        enableTimeVaryingWithCleanPlayheadKey(prop, firstKey, opts.kind);
      } else {
        var existingAtPlayhead = findExistingKeyNearTicks(
          prop,
          firstKey.ticksNum,
          firstKey.halfFrameTicks,
        );
        if (!existingAtPlayhead) {
          var evalTv = evaluateCurrentPropAtPlayhead(prop, seq, match.clip, opts.kind, firstKey.ticksNum);
          if (prop.addKey) {
            prop.addKey(firstKey.timeObj);
          }
          writePropKeyValueSafe(prop, firstKey.timeObj, opts.kind, evalTv.val, evalTv.colorVal);
        }
      }
    } else {
      var hasExplicitValue =
        (opts.kind === 'color' && isArrayLike(opts.colorValue)) ||
        (opts.value !== undefined && opts.value !== null);
      var beforeSnap = hasExplicitValue
        ? { val: null as unknown, colorVal: null as number[] | null }
        : evaluateCurrentPropAtPlayhead(prop, seq, match.clip, opts.kind, firstKey.ticksNum);
      clearPropKeysSafe(prop);
      prop.setTimeVarying(false);
      if (opts.kind === 'color' && isArrayLike(opts.colorValue) && prop.setColorValue) {
        var explicitCol = opts.colorValue as number[];
        prop.setColorValue(
          explicitCol[0] != null ? Number(explicitCol[0]) : 255,
          explicitCol[1] != null ? Number(explicitCol[1]) : 0,
          explicitCol[2] != null ? Number(explicitCol[2]) : 0,
          explicitCol[3] != null ? Number(explicitCol[3]) : 0,
          true,
        );
      } else if (opts.value !== undefined && opts.value !== null && prop.setValue) {
        prop.setValue(opts.value, true);
      } else if (opts.kind === 'color' && beforeSnap.colorVal && prop.setColorValue) {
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

export function setClipPlayheadRatioAction(opts: {
  clipNodeId?: string;
  ratio: number;
}): { ok: boolean; playheadRatio: number; clipNodeId: string | null } {
  var seq = app.project ? app.project.activeSequence : null;
  if (!seq) throw new Error('Nenhuma sequ\u00eancia ativa.');
  var match = findDomClipWithTrack(seq, opts ? opts.clipNodeId : undefined);
  if (!match || !match.clip) {
    throw new Error('Clipe n\u00e3o encontrado.');
  }
  var clip = match.clip;
  var clipFrame = resolveClipTimeFrame(seq, clip);
  var rawRatio = opts && typeof opts.ratio === 'number' ? opts.ratio : 0;
  if (!isFinite(rawRatio)) rawRatio = 0;
  var clampedRatio = Math.max(0, Math.min(1, rawRatio));
  var safeSpan = clipFrame.seqSpanTicks > 0 ? clipFrame.seqSpanTicks : 0;
  var targetTicks = clipFrame.seqStartTicks + clampedRatio * safeSpan;
  if (targetTicks < 0) targetTicks = 0;

  if (typeof seq.setPlayerPosition !== 'function') {
    throw new Error('Sequ\u00eancia n\u00e3o suporta setPlayerPosition.');
  }
  seq.setPlayerPosition(String(Math.round(targetTicks)));

  var actualRatio = clampedRatio;
  try {
    var pos = seq.getPlayerPosition ? seq.getPlayerPosition() : null;
    if (pos && pos.ticks != null && safeSpan > 0) {
      actualRatio = Math.max(
        0,
        Math.min(1, (Number(pos.ticks) - clipFrame.seqStartTicks) / safeSpan),
      );
    }
  } catch (ePos) {}

  return {
    ok: true,
    playheadRatio: actualRatio,
    clipNodeId: String(clip.nodeId || '') || null,
  };
}

export function moveClipEffectKeyframeAction(opts: {
  clipNodeId?: string;
  componentIndex: number;
  paramIndex: number;
  kind: string;
  oldTicks: string;
  newOffsetRatio: number;
  newValue?: unknown;
  interp?: number;
}): { ok: boolean; ticks: string; offsetRatio: number } {
  var seq = app.project ? app.project.activeSequence : null;
  if (!seq) throw new Error('Nenhuma sequ\u00eancia ativa.');
  var match = findDomClipWithTrack(seq, opts.clipNodeId);
  if (!match || !match.clip || !match.clip.components) {
    throw new Error('Clipe n\u00e3o encontrado.');
  }
  var comp = match.clip.components[opts.componentIndex];
  if (!comp || !comp.properties) throw new Error('Componente inv\u00e1lido.');
  var prop = comp.properties[opts.paramIndex];
  if (!prop) throw new Error('Par\u00e2metro inv\u00e1lido.');
  if (typeof prop.removeKey !== 'function' || typeof prop.addKey !== 'function') {
    throw new Error('Par\u00e2metro n\u00e3o suporta movimenta\u00e7\u00e3o de keyframes.');
  }

  var clipFrame = resolveClipTimeFrame(seq, match.clip);
  var oldTicksStr = trimSpaces(String(opts.oldTicks == null ? '' : opts.oldTicks));
  var oldTicksNum = Number(oldTicksStr);
  if (!oldTicksStr || !isFinite(oldTicksNum)) {
    throw new Error('Timestamp do keyframe original inv\u00e1lido.');
  }
  var halfFrameTicks = clipFrame.ticksPerFrame * 0.55;
  var oldKey = findExistingKeyNearTicks(prop, oldTicksNum, halfFrameTicks, oldTicksStr);
  if (!oldKey) {
    throw new Error('Keyframe original n\u00e3o encontrado.');
  }
  var oldKeyTicks = oldKey.ticks != null ? Number(oldKey.ticks) : oldTicksNum;

  var oldInterp = 0;
  if (typeof opts.interp === 'number' && isFinite(opts.interp)) {
    oldInterp = Math.round(opts.interp);
  } else {
    try {
      if (typeof prop.getInterpolationTypeAtKey === 'function') {
        var rawInterp = Number(prop.getInterpolationTypeAtKey(oldKey));
        if (isFinite(rawInterp)) oldInterp = rawInterp;
      }
    } catch (eInterp) {}
  }
  if (oldInterp < 0 || oldInterp > 5) oldInterp = 0;

  var curSnap = readCurrentPropScalarAndColor(prop, opts.kind);
  var keyVal: unknown = curSnap.val;
  var keyColorVal: number[] | null = curSnap.colorVal;

  if (opts.kind === 'color') {
    try {
      if (typeof prop.getColorValueAtKey === 'function') {
        var readCol = prop.getColorValueAtKey(oldKey);
        if (isArrayLike(readCol) && readCol.length >= 4) {
          keyColorVal = [
            Number(readCol[0]),
            Number(readCol[1]),
            Number(readCol[2]),
            Number(readCol[3]),
          ];
        }
      }
    } catch (eCol) {}
  } else {
    var hasValidOverride = false;
    if (opts.newValue !== undefined && opts.newValue !== null) {
      if (opts.kind === 'point2d' && isArrayLike(opts.newValue) && (opts.newValue as any[]).length >= 2) {
        var rawX = (opts.newValue as any[])[0];
        var rawY = (opts.newValue as any[])[1];
        if (
          typeof rawX === 'number' &&
          typeof rawY === 'number' &&
          isFinite(rawX) &&
          isFinite(rawY)
        ) {
          keyVal = [rawX, rawY];
          hasValidOverride = true;
        }
      } else if (opts.kind === 'boolean' && typeof opts.newValue === 'boolean') {
        keyVal = opts.newValue;
        hasValidOverride = true;
      } else if (opts.kind === 'number' && typeof opts.newValue === 'number' && isFinite(opts.newValue)) {
        keyVal = opts.newValue;
        hasValidOverride = true;
      }
    }
    if (!hasValidOverride) {
      try {
        if (typeof prop.getValueAtKey === 'function') {
          var readVal = prop.getValueAtKey(oldKey);
          if (readVal !== undefined && readVal !== null) {
            if (isArrayLike(readVal)) {
              var arrOut: number[] = [];
              for (var a = 0; a < (readVal as any[]).length; a++) {
                arrOut.push(Number((readVal as any[])[a]));
              }
              keyVal = arrOut;
            } else {
              keyVal = readVal;
            }
          }
        }
      } catch (eVal) {}
    }
  }

  var rawRatio = typeof opts.newOffsetRatio === 'number' && isFinite(opts.newOffsetRatio) ? opts.newOffsetRatio : 0;
  var clampedRatio = Math.max(0, Math.min(1, rawRatio));
  var rawTargetTicks = clipFrame.srcInTicks + clampedRatio * clipFrame.srcSpanTicks;
  var targetTicks = snapClipTicksToFrameGrid(rawTargetTicks, clipFrame.srcInTicks, clipFrame.ticksPerFrame);
  var targetTicksStr = String(Math.round(targetTicks));

  var existingAtTarget = findExistingKeyNearTicks(prop, targetTicks, halfFrameTicks, targetTicksStr);
  var isSameFrame =
    existingAtTarget === oldKey ||
    (!existingAtTarget && Math.abs(oldKeyTicks - targetTicks) <= halfFrameTicks);

  if (isSameFrame) {
    writePropKeyValueSafe(prop, oldKey, opts.kind, keyVal, keyColorVal);
    if (typeof prop.setInterpolationTypeAtKey === 'function') {
      try {
        prop.setInterpolationTypeAtKey(oldKey, oldInterp, true);
      } catch (eSameInterp) {}
    }
    var keptTicksStr = oldKey.ticks != null ? String(oldKey.ticks) : String(Math.round(oldKeyTicks));
    var keptRatio = clipFrame.srcSpanTicks > 0
      ? (oldKeyTicks - clipFrame.srcInTicks) / clipFrame.srcSpanTicks
      : 0;
    return {
      ok: true,
      ticks: keptTicksStr,
      offsetRatio: keptRatio,
    };
  }

  var resolvedTicks = targetTicks;
  var resolvedTicksStr = targetTicksStr;

  if (existingAtTarget && existingAtTarget !== oldKey) {
    var stepTicks = clipFrame.ticksPerFrame > 0 ? clipFrame.ticksPerFrame : Math.round(EFFECT_TICKS_PER_SEC / 30);
    var minBound = clipFrame.srcInTicks;
    var maxBound = clipFrame.srcOutTicks >= clipFrame.srcInTicks ? clipFrame.srcOutTicks : clipFrame.srcInTicks;
    var dirs = oldKeyTicks < targetTicks ? [-1, 1] : [1, -1];
    var foundFree = false;

    for (var d = 1; d <= 120 && !foundFree; d++) {
      for (var dirIdx = 0; dirIdx < dirs.length; dirIdx++) {
        var candTicks = Math.round(targetTicks + dirs[dirIdx] * d * stepTicks);
        if (minBound >= 0 && candTicks < 0) continue;
        if (candTicks < Math.round(minBound) - 1 || candTicks > Math.round(maxBound) + 1) continue;
        var candStr = String(candTicks);
        if (!findExistingKeyNearTicks(prop, candTicks, halfFrameTicks, candStr)) {
          resolvedTicks = candTicks;
          resolvedTicksStr = candStr;
          foundFree = true;
          break;
        }
      }
    }

    if (!foundFree) {
      throw new Error('J\u00e1 existe outro keyframe nesta posi\u00e7\u00e3o.');
    }
  }

  var newTimeObj = new Time();
  newTimeObj.ticks = resolvedTicksStr;
  prop.addKey(newTimeObj);
  writePropKeyValueSafe(prop, newTimeObj, opts.kind, keyVal, keyColorVal);

  if (typeof prop.setInterpolationTypeAtKey === 'function') {
    try {
      var newKeyHandle = findExistingKeyNearTicks(prop, resolvedTicks, 100, resolvedTicksStr) || newTimeObj;
      prop.setInterpolationTypeAtKey(newKeyHandle, oldInterp, true);
    } catch (eSetInterp) {}
  }

  prop.removeKey(oldKey);

  var actualRatio = clipFrame.srcSpanTicks > 0
    ? (resolvedTicks - clipFrame.srcInTicks) / clipFrame.srcSpanTicks
    : 0;

  return {
    ok: true,
    ticks: resolvedTicksStr,
    offsetRatio: actualRatio,
  };
}

function isTransformEffectComponent(comp: any): boolean {
  if (!comp) return false;
  var m = trimSpaces(String(comp.matchName || ''));
  if (m === 'AE.ADBE Geometry2') return true;
  if (isIntrinsicEffectMatchName(m)) return false;
  var d = normalizeLookupKey(String(comp.displayName || ''));
  return (
    d === 'transform' ||
    d === 'transformar' ||
    d === 'transformacao' ||
    d === 'transforma\u00e7\u00e3o'
  );
}

function collectTransformComponentIndices(
  clip: any,
  qeItem: any,
  trackType: 'video' | 'audio',
): number[] {
  var ordered = getOrderedClipComponents(clip, qeItem, trackType);
  var indices: number[] = [];
  for (var i = 0; i < ordered.length; i++) {
    if (isTransformEffectComponent(ordered[i].comp)) {
      indices.push(ordered[i].domIndex);
    }
  }
  return indices;
}

export function ensureTransformEffectAction(opts?: {
  clipNodeId?: string;
  forceNew?: boolean;
  preferredComponentIndex?: number;
}): {
  ok: boolean;
  created: boolean;
  clipNodeId: string | null;
  componentIndex: number;
  transformIndices: number[];
} {
  ensureQeReady();
  var safeOpts = opts || {};
  var seq = app.project ? app.project.activeSequence : null;
  if (!seq) throw new Error('Nenhuma sequ\u00eancia ativa.');

  var match = findDomClipWithTrack(seq, safeOpts.clipNodeId);
  if (!match || !match.clip || !match.clip.components) {
    throw new Error('Clipe n\u00e3o encontrado.');
  }
  if (match.trackType !== 'video') {
    throw new Error('Selecione um clipe de v\u00eddeo na timeline para usar o efeito Transform.');
  }

  var qeSeq = typeof qe !== 'undefined' && qe && qe.project ? qe.project.getActiveSequence() : null;
  var qeItem = qeSeq ? findMatchingQeClip(qeSeq, match.clip, match.trackType, match.trackIndex) : null;
  var existingIndices = collectTransformComponentIndices(match.clip, qeItem, match.trackType);

  if (!safeOpts.forceNew && existingIndices.length > 0) {
    var chosenIndex = existingIndices[existingIndices.length - 1];
    if (
      typeof safeOpts.preferredComponentIndex === 'number' &&
      isFinite(safeOpts.preferredComponentIndex) &&
      Math.floor(safeOpts.preferredComponentIndex) === safeOpts.preferredComponentIndex
    ) {
      for (var t = 0; t < existingIndices.length; t++) {
        if (existingIndices[t] === safeOpts.preferredComponentIndex) {
          chosenIndex = safeOpts.preferredComponentIndex;
          break;
        }
      }
    }
    return {
      ok: true,
      created: false,
      clipNodeId: String(match.clip.nodeId || '') || null,
      componentIndex: chosenIndex,
      transformIndices: existingIndices,
    };
  }

  if (!qeSeq || !qeItem) {
    throw new Error('Item QE correspondente n\u00e3o encontrado para adicionar o efeito Transform.');
  }
  var resolved = resolveCatalogQeEffectWithMeta('Transform', 'videoEffect', 'AE.ADBE Geometry2');
  if (!resolved.item) {
    throw new Error('Efeito Transform (AE.ADBE Geometry2) n\u00e3o encontrado no Premiere Pro.');
  }

  var beforeRefs: any[] = [];
  for (var b = 0; b < match.clip.components.numItems; b++) {
    beforeRefs.push(match.clip.components[b]);
  }

  var added = addQeEffectAndFindDomTarget(
    seq,
    qeSeq,
    match.clip,
    match.trackType,
    match.trackIndex,
    resolved.item,
    'AE.ADBE Geometry2',
    'Transform',
  );
  var updatedClip = added.domClip || match.clip;
  var refreshedQe = findMatchingQeClip(qeSeq, updatedClip, match.trackType, match.trackIndex);
  var updatedIndices = collectTransformComponentIndices(updatedClip, refreshedQe, match.trackType);

  var newByRef: number[] = [];
  if (updatedClip && updatedClip.components) {
    for (var uc = 0; uc < updatedClip.components.numItems; uc++) {
      var cand = updatedClip.components[uc];
      if (!isTransformEffectComponent(cand)) continue;
      var seenBefore = false;
      for (var br = 0; br < beforeRefs.length; br++) {
        if (beforeRefs[br] === cand) {
          seenBefore = true;
          break;
        }
      }
      if (!seenBefore) newByRef.push(uc);
    }
  }

  var createdIdx = -1;
  if (newByRef.length === 1) {
    createdIdx = newByRef[0];
  } else if (added.targetComp && updatedClip && updatedClip.components) {
    for (var tc = 0; tc < updatedClip.components.numItems; tc++) {
      if (updatedClip.components[tc] === added.targetComp) {
        createdIdx = tc;
        break;
      }
    }
  }
  if (createdIdx < 0 && updatedIndices.length > existingIndices.length) {
    createdIdx = updatedIndices[updatedIndices.length - 1];
  }
  if (createdIdx < 0) {
    throw new Error('N\u00e3o foi poss\u00edvel adicionar o efeito Transform ao clipe.');
  }

  return {
    ok: true,
    created: true,
    clipNodeId: String(updatedClip.nodeId || '') || null,
    componentIndex: createdIdx,
    transformIndices: updatedIndices,
  };
}

export function removeClipEffectKeyframeAction(opts: {
  clipNodeId?: string;
  componentIndex: number;
  paramIndex: number;
  ticks?: string;
  ticksList?: string[];
  clearRangeStartTicks?: string;
  clearRangeEndTicks?: string;
  clearRanges?: Array<{ startTicks: string; endTicks: string }>;
  turnOffIfEmpty?: boolean;
}): {
  ok: boolean;
  removedCount: number;
  remainingKeys: number;
} {
  var safeOpts = opts || ({} as any);
  var seq = app.project ? app.project.activeSequence : null;
  if (!seq) throw new Error('Nenhuma sequ\u00eancia ativa.');

  var match = findDomClipWithTrack(seq, safeOpts.clipNodeId);
  if (!match || !match.clip || !match.clip.components) {
    throw new Error('Clipe n\u00e3o encontrado.');
  }
  var comp = match.clip.components[safeOpts.componentIndex];
  if (!comp || !comp.properties) throw new Error('Componente inv\u00e1lido.');
  var prop = comp.properties[safeOpts.paramIndex];
  if (!prop) throw new Error('Par\u00e2metro inv\u00e1lido.');
  if (typeof prop.removeKey !== 'function') {
    throw new Error('Par\u00e2metro n\u00e3o suporta remo\u00e7\u00e3o de keyframes.');
  }

  var requestedList: string[] = [];
  var isBatchList = isArrayLike(safeOpts.ticksList) && (safeOpts.ticksList as any[]).length > 0;
  if (isBatchList) {
    for (var tl = 0; tl < (safeOpts.ticksList as any[]).length; tl++) {
      var ts = trimSpaces(String((safeOpts.ticksList as any[])[tl] == null ? '' : (safeOpts.ticksList as any[])[tl]));
      var tn = Number(ts);
      if (ts && isFinite(tn)) requestedList.push(ts);
    }
  } else {
    var singleStr = trimSpaces(String(safeOpts.ticks == null ? '' : safeOpts.ticks));
    var singleNum = Number(singleStr);
    if (!singleStr || !isFinite(singleNum)) {
      throw new Error('Timestamp do keyframe inv\u00e1lido.');
    }
    requestedList.push(singleStr);
  }
  if (requestedList.length === 0) {
    throw new Error('Timestamp do keyframe inv\u00e1lido.');
  }

  var clipFrame = resolveClipTimeFrame(seq, match.clip);
  var halfFrameTicks = clipFrame.ticksPerFrame * 0.55;
  var playKey = resolveClipKeyTimeForPlayhead(seq, match.clip);
  var kindGuess = 'number';
  var colorTest = tryReadColor(prop);
  if (colorTest !== null) {
    kindGuess = 'color';
  } else {
    try {
      var sampleV = prop.getValue ? prop.getValue() : null;
      if (typeof sampleV === 'boolean') kindGuess = 'boolean';
      else if (isArrayLike(sampleV)) kindGuess = 'point2d';
    } catch (eKg) {}
  }
  var preRemoveSnap = evaluateCurrentPropAtPlayhead(prop, seq, match.clip, kindGuess, playKey.ticksNum);

  var keysToRemove: any[] = [];
  var seenKeyTicks: Record<string, boolean> = {};
  for (var rq = 0; rq < requestedList.length; rq++) {
    var rqStr = requestedList[rq];
    var rqNum = Number(rqStr);
    var foundKey = findExistingKeyNearTicks(prop, rqNum, halfFrameTicks, rqStr);
    if (foundKey) {
      var fkId = foundKey.ticks != null ? String(foundKey.ticks) : rqStr;
      if (!seenKeyTicks[fkId]) {
        seenKeyTicks[fkId] = true;
        keysToRemove.push(foundKey);
      }
    }
  }
  if (keysToRemove.length === 0) {
    throw new Error('Keyframe n\u00e3o encontrado no timestamp especificado.');
  }

  keysToRemove.sort(function (a, b) {
    return Number(a.ticks) - Number(b.ticks);
  });
  for (var kr = keysToRemove.length - 1; kr >= 0; kr--) {
    prop.removeKey(keysToRemove[kr]);
  }
  var removedCount = keysToRemove.length;

  var clearRanges: any[] = isArrayLike(safeOpts.clearRanges) ? (safeOpts.clearRanges as any[]) : [];
  if (clearRanges.length === 0) {
    clearRanges = [{ startTicks: safeOpts.clearRangeStartTicks, endTicks: safeOpts.clearRangeEndTicks }];
  }
  for (var cr = 0; cr < clearRanges.length; cr++) {
    var startStr = trimSpaces(String(clearRanges[cr].startTicks == null ? '' : clearRanges[cr].startTicks));
    var endStr = trimSpaces(String(clearRanges[cr].endTicks == null ? '' : clearRanges[cr].endTicks));
    if (!startStr || !endStr) continue;
    var startNum = Number(startStr);
    var endNum = Number(endStr);
    if (!isFinite(startNum) || !isFinite(endNum) || endNum <= startNum) continue;
    var endpointTol = endNum - startNum >= 1000 ? 100 : 0;
    var innerMin = startNum + endpointTol;
    var innerMax = endNum - endpointTol;
    var currentKeys = prop.getKeys ? prop.getKeys() || [] : [];
    for (var i = currentKeys.length - 1; i >= 0; i--) {
      var k = currentKeys[i];
      if (!k || k.ticks == null) continue;
      var kt = Number(k.ticks);
      if (!isFinite(kt)) continue;
      if (kt > innerMin && kt < innerMax) {
        prop.removeKey(k);
        removedCount++;
      }
    }
  }

  var afterKeys = prop.getKeys ? prop.getKeys() || [] : [];
  var remainingKeys = 0;
  if (typeof afterKeys.length === 'number') {
    remainingKeys = afterKeys.length;
  } else if (typeof afterKeys.numItems === 'number') {
    remainingKeys = afterKeys.numItems;
  }

  if (remainingKeys === 0 && safeOpts.turnOffIfEmpty !== false && typeof prop.setTimeVarying === 'function') {
    try {
      prop.setTimeVarying(false);
      if (kindGuess === 'color' && preRemoveSnap.colorVal && prop.setColorValue) {
        prop.setColorValue(
          preRemoveSnap.colorVal[0],
          preRemoveSnap.colorVal[1],
          preRemoveSnap.colorVal[2],
          preRemoveSnap.colorVal[3],
          true,
        );
      } else if (prop.setValue && preRemoveSnap.val !== null && preRemoveSnap.val !== undefined) {
        prop.setValue(preRemoveSnap.val, true);
      }
    } catch (eEmptyTv) {}
  }

  return {
    ok: true,
    removedCount: removedCount,
    remainingKeys: remainingKeys,
  };
}

export function resetClipEffectComponentAction(opts: {
  clipNodeId?: string;
  componentIndex: number;
  params: Array<{
    paramIndex: number;
    kind: string;
    value?: unknown;
    colorValue?: number[];
  }>;
}): { ok: boolean; resetCount: number } {
  var safeOpts = opts || ({} as any);
  var seq = app.project ? app.project.activeSequence : null;
  if (!seq) throw new Error('Nenhuma sequ\u00eancia ativa.');

  var match = findDomClipWithTrack(seq, safeOpts.clipNodeId);
  if (!match || !match.clip || !match.clip.components) {
    throw new Error('Clipe n\u00e3o encontrado.');
  }
  var comp = match.clip.components[safeOpts.componentIndex];
  if (!comp || !comp.properties) {
    throw new Error('Componente inv\u00e1lido.');
  }

  var paramList = isArrayLike(safeOpts.params) ? (safeOpts.params as any[]) : [];
  var resetCount = 0;
  for (var pIdx = 0; pIdx < paramList.length; pIdx++) {
    var spec = paramList[pIdx];
    if (!spec || typeof spec.paramIndex !== 'number') continue;
    var prop = comp.properties[spec.paramIndex];
    if (!prop) continue;
    var isLast = pIdx === paramList.length - 1;
    try {
      var isTV = prop.isTimeVarying ? Boolean(prop.isTimeVarying()) : false;
      if (isTV) {
        clearPropKeysSafe(prop);
        if (typeof prop.setTimeVarying === 'function') {
          prop.setTimeVarying(false);
        }
      }
      if (spec.kind === 'color' && isArrayLike(spec.colorValue) && prop.setColorValue) {
        var c = spec.colorValue as number[];
        prop.setColorValue(
          c[0] != null ? Number(c[0]) : 255,
          c[1] != null ? Number(c[1]) : 255,
          c[2] != null ? Number(c[2]) : 255,
          c[3] != null ? Number(c[3]) : 255,
          isLast,
        );
        resetCount++;
      } else if (prop.setValue && spec.value !== undefined && spec.value !== null) {
        prop.setValue(spec.value, isLast);
        resetCount++;
      }
    } catch (eRst) {}
  }

  return { ok: true, resetCount: resetCount };
}

export function removeClipEffectAction(opts: {
  clipNodeId?: string;
  componentIndex: number;
}): { ok: boolean; removedName: string } {
  ensureQeReady();
  var seq = app.project ? app.project.activeSequence : null;
  var qeSeq = typeof qe !== 'undefined' && qe && qe.project ? qe.project.getActiveSequence() : null;
  if (!seq) throw new Error('Nenhuma sequ\u00eancia ativa.');

  var match = findDomClipWithTrack(seq, opts.clipNodeId);
  if (!match || !match.clip || !match.clip.components) {
    throw new Error('Clipe n\u00e3o encontrado.');
  }

  var comp = match.clip.components[opts.componentIndex];
  if (!comp) throw new Error('Componente n\u00e3o encontrado no clipe.');
  var compMatch = String(comp.matchName || '');
  var compDisp = String(comp.displayName || compMatch || 'Effect');
  if (
    isBuiltInHostComponentMatchName(compMatch) ||
    (!compMatch && isBuiltInHostComponentDisplayName(compDisp))
  ) {
    throw new Error('Efeitos nativos do clipe (' + compDisp + ') n\u00e3o podem ser removidos.');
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
    throw new Error('Premiere Pro n\u00e3o permitiu remover "' + compDisp + '" via QE/DOM.');
  }

  return { ok: true, removedName: compDisp };
}

function captureSingleComponentSnapshot(
  comp: any,
  keyBaseTicks: number,
  keySpan: number,
  mediaType: 'video' | 'audio',
  keyOutTicks?: number,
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
      var snap = readParamSnapshot(rawProp, p, keyBaseTicks, keySpan, true, keyOutTicks);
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

export function captureClipComponentsForHost(
  seq: any,
  qeSeq: any,
  clip: any,
  trackType: 'video' | 'audio',
  trackIndex: number,
): Array<{
  displayName: string;
  matchName: string;
  mediaType: 'video' | 'audio';
  isIntrinsic: boolean;
  enabled: boolean;
  params: Array<Record<string, unknown>>;
}> {
  if (!seq || !clip || !clip.components) return [];
  var resolvedQeSeq = resolveActiveQeSequence(qeSeq);

  var qeItem = resolvedQeSeq ? findMatchingQeClip(resolvedQeSeq, clip, trackType, trackIndex) : null;
  var clipFrame = resolveClipTimeFrame(seq, clip);
  var ordered = getOrderedClipComponents(clip, qeItem, trackType);
  var out: Array<{
    displayName: string;
    matchName: string;
    mediaType: 'video' | 'audio';
    isIntrinsic: boolean;
    enabled: boolean;
    params: Array<Record<string, unknown>>;
  }> = [];

  for (var i = 0; i < ordered.length; i++) {
    var entry = ordered[i];
    var snap = captureSingleComponentSnapshot(
      entry.comp,
      clipFrame.srcInTicks,
      clipFrame.srcSpanTicks,
      trackType,
      clipFrame.srcOutTicks,
    );
    var compEnabled = true;
    try {
      if (typeof entry.comp.enabled === 'boolean') {
        compEnabled = entry.comp.enabled;
      } else if (typeof entry.comp.disabled === 'boolean') {
        compEnabled = !entry.comp.disabled;
      }
    } catch (eCompEn) {}
    out.push({
      displayName: snap.displayName,
      matchName: snap.matchName,
      mediaType: snap.mediaType,
      isIntrinsic: entry.isIntrinsic,
      enabled: compEnabled,
      params: snap.params,
    });
  }
  return out;
}

export function captureClipEffectsPresetAction(opts: {
  clipNodeId?: string;
  componentIndices: number[];
  outputFilePath?: string;
}): {
  components?: Array<Record<string, unknown>>;
  outputFilePath?: string;
  componentCount?: number;
} {
  ensureQeReady();
  var seq = app.project ? app.project.activeSequence : null;
  var qeSeq = typeof qe !== 'undefined' && qe && qe.project ? qe.project.getActiveSequence() : null;
  if (!seq) throw new Error('Nenhuma sequ\u00eancia ativa.');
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
    out.push(
      captureSingleComponentSnapshot(
        entry.comp,
        keyBaseTicks,
        keySpan,
        match.trackType,
        clipFrame.srcOutTicks,
      ),
    );
  }

  var outPath = opts && opts.outputFilePath ? String(opts.outputFilePath).replace(/^\s+|\s+$/g, '') : '';
  if (outPath) {
    if (typeof File === 'undefined') {
      throw new Error('ExtendScript File API indispon\u00edvel.');
    }
    var outFile = new File(outPath);
    try {
      if (outFile.parent && !outFile.parent.exists) {
        outFile.parent.create();
      }
    } catch (eMk) {}
    outFile.encoding = 'UTF-8';
    if (!outFile.open('w')) {
      throw new Error('Falha ao gravar preset capturado em arquivo tempor\u00e1rio: ' + outPath);
    }
    var writeErr: any = null;
    try {
      var wrote = outFile.write(jsonStringify({ components: out }));
      if (wrote === false) {
        writeErr = new Error('Falha ao gravar preset capturado em arquivo tempor\u00e1rio: ' + outPath);
      }
    } catch (eWrite) {
      writeErr = eWrite;
    }
    try {
      outFile.close();
    } catch (eClose) {}
    if (writeErr) throw writeErr;
    return {
      outputFilePath: outFile.fsName ? String(outFile.fsName) : outPath,
      componentCount: out.length
    };
  }

  return { components: out };
}

function componentMatchesSpec(comp: any, matchName: string, displayName: string): boolean {
  if (!comp) return false;
  var compMatch = String(comp.matchName || '');
  var compDisp = String(comp.displayName || '');
  var specIsCapsule =
    matchName === 'AE.ADBE Capsule' || (!matchName && isCapsuleDisplayName(displayName));
  var compIsCapsule =
    compMatch === 'AE.ADBE Capsule' || (!compMatch && isCapsuleDisplayName(compDisp));
  if (specIsCapsule && compIsCapsule) {
    return true;
  }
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

function findNthComponentIndex(clip: any, matchName: string, displayName: string, nth: number): number {
  if (!clip || !clip.components) return -1;
  var seen = 0;
  for (var i = 0; i < clip.components.numItems; i++) {
    if (componentMatchesSpec(clip.components[i], matchName, displayName)) {
      if (seen === nth) return i;
      seen++;
    }
  }
  return -1;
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

function findNthMatchingProp(
  props: any,
  targetNth: number,
  exactName: string,
  candidateKeys: string[] | null,
): any {
  var seen = 0;
  var firstMatch: any = null;
  for (var i = 0; i < props.numItems; i++) {
    var pr = props[i];
    var prName = String(pr.displayName || '');
    var matched = candidateKeys
      ? doesParamNameMatchKeys(prName, candidateKeys)
      : prName === exactName;
    if (matched) {
      if (!firstMatch) firstMatch = pr;
      if (seen === targetNth) return pr;
      seen++;
    }
  }
  return firstMatch;
}

function findPropInComponent(comp: any, paramSnap: any, occurrenceIndex?: number): any {
  if (!comp || !comp.properties) return null;
  var wantedName = String(paramSnap.displayName || '');
  var idx = Number(paramSnap.paramIndex);
  var candidateKeys =
    wantedName && !isGenericParamPlaceholder(wantedName)
      ? getFilterParamCandidateKeys(wantedName)
      : [];
  // Prefer exact paramIndex first so duplicate displayNames (e.g. Rounded Crop "Left"/"Right") never overwrite earlier params
  if (isFinite(idx) && idx >= 0 && idx < comp.properties.numItems) {
    var byIdx = comp.properties[idx];
    var byIdxName = String(byIdx.displayName || '');
    if (
      !wantedName ||
      byIdxName === wantedName ||
      isGenericParamPlaceholder(wantedName) ||
      isGenericParamPlaceholder(byIdxName) ||
      doesParamNameMatchKeys(byIdxName, candidateKeys)
    ) {
      return byIdx;
    }
  }
  if (wantedName && !isGenericParamPlaceholder(wantedName)) {
    var targetNth = typeof occurrenceIndex === 'number' && occurrenceIndex >= 0 ? occurrenceIndex : 0;
    var exactMatch = findNthMatchingProp(comp.properties, targetNth, wantedName, null);
    if (exactMatch) return exactMatch;

    if (candidateKeys.length > 0) {
      var aliasMatch = findNthMatchingProp(comp.properties, targetNth, '', candidateKeys);
      if (aliasMatch) return aliasMatch;
    }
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

function isFiniteNumber(v: unknown): boolean {
  return typeof v === 'number' && isFinite(v);
}

function clampUnit(val: number): number {
  if (val < 0) return 0;
  if (val > 1) return 1;
  return val;
}

function clampColorChannel(val: number): number {
  var r = Math.round(val);
  if (r < 0) return 0;
  if (r > 255) return 255;
  return r;
}

export function clearPropKeysSafe(prop: any): void {
  if (!prop || !prop.getKeys || !prop.removeKey) return;
  try {
    var existingKeys = prop.getKeys() || [];
    var sortable: any[] = [];
    for (var s = 0; s < existingKeys.length; s++) {
      sortable.push(existingKeys[s]);
    }
    sortable.sort(function (a, b) {
      return Number(a && a.ticks ? a.ticks : 0) - Number(b && b.ticks ? b.ticks : 0);
    });
    if (sortable.length >= 2 && typeof prop.removeKeyRange === 'function') {
      try {
        prop.removeKeyRange(sortable[0], sortable[sortable.length - 1], false);
      } catch (eRange) {}
    }
    var remaining = prop.getKeys() || [];
    for (var remIdx = remaining.length - 1; remIdx >= 0; remIdx--) {
      prop.removeKey(remaining[remIdx]);
    }
  } catch (eClear) {}
}

function snapClipTicksToFrameGrid(
  rawTicks: number,
  srcInTicks: number,
  ticksPerFrame: number,
): number {
  var safeTpf = ticksPerFrame > 0 ? ticksPerFrame : Math.round(EFFECT_TICKS_PER_SEC / 30);
  var snapped = srcInTicks + Math.round((rawTicks - srcInTicks) / safeTpf) * safeTpf;
  if (srcInTicks >= 0 && snapped < 0) {
    snapped = 0;
  }
  return Math.round(snapped);
}

function computeTargetKeyframeTicks(
  kf: Record<string, unknown>,
  anchorType: number | undefined,
  clipFrame: {
    srcInTicks: number;
    srcOutTicks: number;
    srcSpanTicks: number;
    ticksPerFrame: number;
  },
): number {
  var rawTicks = clipFrame.srcInTicks;
  if (anchorType === 1) {
    if (isFiniteNumber(kf.relSeconds)) {
      rawTicks = clipFrame.srcInTicks + (kf.relSeconds as number) * EFFECT_TICKS_PER_SEC;
    } else {
      var ratio1 = isFiniteNumber(kf.offsetRatio) ? (kf.offsetRatio as number) : 0;
      rawTicks = clipFrame.srcInTicks + clipFrame.srcSpanTicks * ratio1;
    }
  } else if (anchorType === 2) {
    if (isFiniteNumber(kf.outOffsetSeconds)) {
      rawTicks = clipFrame.srcOutTicks - (kf.outOffsetSeconds as number) * EFFECT_TICKS_PER_SEC;
    } else if (isFiniteNumber(kf.presetSpanSeconds) && isFiniteNumber(kf.relSeconds)) {
      var derivedOut = (kf.presetSpanSeconds as number) - (kf.relSeconds as number);
      rawTicks = clipFrame.srcOutTicks - derivedOut * EFFECT_TICKS_PER_SEC;
    } else {
      var ratio2 = isFiniteNumber(kf.offsetRatio) ? (kf.offsetRatio as number) : 0;
      rawTicks = clipFrame.srcInTicks + clipFrame.srcSpanTicks * ratio2;
    }
  } else {
    var ratio0 = isFiniteNumber(kf.offsetRatio) ? (kf.offsetRatio as number) : 0;
    var zeroPresetSpan =
      kf.presetSpanSeconds !== undefined &&
      isFiniteNumber(kf.presetSpanSeconds) &&
      (kf.presetSpanSeconds as number) <= 0;
    if (zeroPresetSpan && isFiniteNumber(kf.relSeconds)) {
      rawTicks = clipFrame.srcInTicks + (kf.relSeconds as number) * EFFECT_TICKS_PER_SEC;
    } else if (clipFrame.srcSpanTicks > 0 || !isFiniteNumber(kf.relSeconds)) {
      rawTicks = clipFrame.srcInTicks + clipFrame.srcSpanTicks * ratio0;
    } else {
      rawTicks = clipFrame.srcInTicks + (kf.relSeconds as number) * EFFECT_TICKS_PER_SEC;
    }
  }
  return snapClipTicksToFrameGrid(rawTicks, clipFrame.srcInTicks, clipFrame.ticksPerFrame);
}

function isBezierInterpMode(mode: number): boolean {
  return mode === 5 || mode === 1 || mode === 2 || mode === 3;
}

function resolveSegmentSpatialTangents(
  kf0: Record<string, unknown>,
  kf1: Record<string, unknown>,
): { outTanX: number; outTanY: number; inTanX: number; inTanY: number } {
  var outSpatial = kf0.spatialInterp;
  var inSpatial = kf1.spatialInterp;
  var outTanX = outSpatial === 0 || !isFiniteNumber(kf0.outTanX) ? 0 : (kf0.outTanX as number);
  var outTanY = outSpatial === 0 || !isFiniteNumber(kf0.outTanY) ? 0 : (kf0.outTanY as number);
  var inTanX = inSpatial === 0 || !isFiniteNumber(kf1.inTanX) ? 0 : (kf1.inTanX as number);
  var inTanY = inSpatial === 0 || !isFiniteNumber(kf1.inTanY) ? 0 : (kf1.inTanY as number);
  return {
    outTanX: outTanX,
    outTanY: outTanY,
    inTanX: inTanX,
    inTanY: inTanY,
  };
}

function hasNonZeroTangents(tangents: {
  outTanX: number;
  outTanY: number;
  inTanX: number;
  inTanY: number;
}): boolean {
  return (
    Math.abs(tangents.outTanX) > 1e-7 ||
    Math.abs(tangents.outTanY) > 1e-7 ||
    Math.abs(tangents.inTanX) > 1e-7 ||
    Math.abs(tangents.inTanY) > 1e-7
  );
}

function isCurvedSpatialSegment(
  kf0: Record<string, unknown>,
  kf1: Record<string, unknown>,
): boolean {
  if (kf0.spatialInterp === 0 && kf1.spatialInterp === 0) return false;
  return hasNonZeroTangents(resolveSegmentSpatialTangents(kf0, kf1));
}

function evalCubicBezier1D(p0: number, p1: number, p2: number, p3: number, u: number): number {
  var m = 1 - u;
  return m * m * m * p0 + 3 * m * m * u * p1 + 3 * m * u * u * p2 + u * u * u * p3;
}

function solveCubicTimeU(x1: number, x2: number, tau: number): number {
  if (tau <= 0) return 0;
  if (tau >= 1) return 1;
  var lo = 0;
  var hi = 1;
  for (var iter = 0; iter < 32; iter++) {
    var mid = 0.5 * (lo + hi);
    var m = 1 - mid;
    var x = 3 * m * m * mid * x1 + 3 * m * mid * mid * x2 + mid * mid * mid;
    if (Math.abs(x - tau) < 1e-7) return mid;
    if (x < tau) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

function evalScalarBezierSegmentAtTau(
  v0: number,
  v1: number,
  kf0: Record<string, unknown>,
  kf1: Record<string, unknown>,
  dtPreset: number,
  tau: number,
): number {
  var interp0 = isFiniteNumber(kf0.interp) ? (kf0.interp as number) : 0;
  var interp1 = isFiniteNumber(kf1.interp) ? (kf1.interp as number) : 0;
  var defaultOutInf = interp0 === 0 ? 1 / 6 : 1 / 3;
  var defaultInInf = interp1 === 0 ? 1 / 6 : 1 / 3;
  var outInf = isFiniteNumber(kf0.outInfluence)
    ? clampUnit(kf0.outInfluence as number)
    : defaultOutInf;
  var inInf = isFiniteNumber(kf1.inInfluence)
    ? clampUnit(kf1.inInfluence as number)
    : defaultInInf;

  var fallbackSlope = dtPreset > 0 ? (v1 - v0) / dtPreset : 0;
  var outVel = 0;
  if (isFiniteNumber(kf0.outVelocity)) {
    outVel = kf0.outVelocity as number;
  } else if (interp0 === 0) {
    outVel = fallbackSlope;
  }
  var inVel = 0;
  if (isFiniteNumber(kf1.inVelocity)) {
    inVel = kf1.inVelocity as number;
  } else if (interp1 === 0) {
    inVel = fallbackSlope;
  }

  var x1 = outInf;
  var x2 = 1 - inInf;
  var y1 = v0 + outVel * outInf * dtPreset;
  var y2 = v1 - inVel * inInf * dtPreset;
  var u = solveCubicTimeU(x1, x2, tau);
  return evalCubicBezier1D(v0, y1, y2, v1, u);
}

function buildPoint2DSegmentEvaluator(
  p0: number[],
  p1: number[],
  kf0: Record<string, unknown>,
  kf1: Record<string, unknown>,
  dtPreset: number,
): (tau: number) => number[] {
  var x0 = Number(p0[0]);
  var y0 = Number(p0[1]);
  var x1 = Number(p1[0]);
  var y1 = Number(p1[1]);
  var tangents = resolveSegmentSpatialTangents(kf0, kf1);
  var outTanX = tangents.outTanX;
  var outTanY = tangents.outTanY;
  var inTanX = tangents.inTanX;
  var inTanY = tangents.inTanY;
  var hasTangents = hasNonZeroTangents(tangents);

  var c0x = x0 + outTanX;
  var c0y = y0 + outTanY;
  var c1x = x1 + inTanX;
  var c1y = y1 + inTanY;

  var lutSteps = 64;
  var arcLut: number[] = [0];
  var totalLen = 0;

  if (hasTangents) {
    var prevX = x0;
    var prevY = y0;
    for (var s = 1; s <= lutSteps; s++) {
      var u = s / lutSteps;
      var px = evalCubicBezier1D(x0, c0x, c1x, x1, u);
      var py = evalCubicBezier1D(y0, c0y, c1y, y1, u);
      var dx = px - prevX;
      var dy = py - prevY;
      totalLen += Math.sqrt(dx * dx + dy * dy);
      arcLut.push(totalLen);
      prevX = px;
      prevY = py;
    }
  } else {
    var ddx = x1 - x0;
    var ddy = y1 - y0;
    totalLen = Math.sqrt(ddx * ddx + ddy * ddy);
  }

  var interp0 = isFiniteNumber(kf0.interp) ? (kf0.interp as number) : 0;
  var interp1 = isFiniteNumber(kf1.interp) ? (kf1.interp as number) : 0;
  var temporalBezier = isBezierInterpMode(interp0) || isBezierInterpMode(interp1);

  return function (tau: number): number[] {
    if (tau <= 0) return [x0, y0];
    if (tau >= 1) return [x1, y1];
    if (totalLen <= 1e-12) return [x0, y0];

    var targetS = tau * totalLen;
    if (temporalBezier) {
      var sVal = evalScalarBezierSegmentAtTau(0, totalLen, kf0, kf1, dtPreset, tau);
      if (sVal < 0) sVal = 0;
      if (sVal > totalLen) sVal = totalLen;
      targetS = sVal;
    }

    if (!hasTangents) {
      var ratio = targetS / totalLen;
      return [x0 + (x1 - x0) * ratio, y0 + (y1 - y0) * ratio];
    }

    var lo = 0;
    var hi = lutSteps;
    while (lo + 1 < hi) {
      var mid = (lo + hi) >> 1;
      if (arcLut[mid] <= targetS) lo = mid;
      else hi = mid;
    }
    var segLen = arcLut[hi] - arcLut[lo];
    var frac = segLen > 1e-12 ? (targetS - arcLut[lo]) / segLen : 0;
    var spatialU = (lo + frac) / lutSteps;
    return [
      evalCubicBezier1D(x0, c0x, c1x, x1, spatialU),
      evalCubicBezier1D(y0, c0y, c1y, y1, spatialU),
    ];
  };
}

function applyKeyframeSpecListToProp(
  prop: any,
  kind: string,
  rawKfs: Array<Record<string, unknown>>,
  anchorType: number | undefined,
  clipFrame: {
    srcInTicks: number;
    srcOutTicks: number;
    srcSpanTicks: number;
    ticksPerFrame: number;
  },
  exactCurve?: boolean,
): void {
  // Reverse probe color parameter statically before enabling time-varying animation
  if (kind === 'color' && rawKfs.length > 0 && prop.setColorValue && isArrayLike(rawKfs[0].value)) {
    try {
      var probeC = rawKfs[0].value as number[];
      prop.setColorValue(probeC[0], probeC[1], probeC[2], probeC[3], false);
      if (typeof prop.getValue === 'function') prop.getValue();
    } catch (eColorProbe) {}
  }

  if (prop.setTimeVarying) prop.setTimeVarying(true);
  clearPropKeysSafe(prop);

  var items: Array<{ targetTicks: number; origIndex: number; kf: Record<string, unknown> }> = [];
  for (var i = 0; i < rawKfs.length; i++) {
    var kfObj = rawKfs[i];
    items.push({
      targetTicks: computeTargetKeyframeTicks(kfObj, anchorType, clipFrame),
      origIndex: i,
      kf: kfObj,
    });
  }
  items.sort(function (a, b) {
    if (a.targetTicks !== b.targetTicks) return a.targetTicks - b.targetTicks;
    var aRel = isFiniteNumber(a.kf.relSeconds) ? (a.kf.relSeconds as number) : a.origIndex;
    var bRel = isFiniteNumber(b.kf.relSeconds) ? (b.kf.relSeconds as number) : b.origIndex;
    if (aRel !== bRel) return aRel - bRel;
    return a.origIndex - b.origIndex;
  });

  var writtenTicks: Record<string, boolean> = {};
  // Listing the keys of a parameter is slow, so they get their modes together, once all of them are written. Only the
  // first hold key is set at once, to find out whether this parameter takes hold keys.
  var modeByTick: Record<string, number> = {};
  var holdWorks = false;
  function setKeyModes(): void {
    if (!prop.setInterpolationTypeAtKey) return;
    var keys: any[] = [];
    try {
      keys = (prop.getKeys && prop.getKeys()) || [];
    } catch (eKeys) {}
    for (var tk in modeByTick) {
      if (!Object.prototype.hasOwnProperty.call(modeByTick, tk)) continue;
      try {
        var modeKey = pickKeyNearTicks(keys, Number(tk), 100, tk) || makePresetKeyTime(Number(tk));
        prop.setInterpolationTypeAtKey(modeKey, modeByTick[tk], true);
      } catch (eMode) {}
    }
  }
  function writeKeyAtTick(tickNum: number, val: unknown, interpMode: number): boolean {
    var roundedTick = Math.round(tickNum);
    var tickKey = String(roundedTick);
    var tObj = makePresetKeyTime(roundedTick);
    if (!writtenTicks[tickKey]) {
      if (prop.addKey) prop.addKey(tObj);
      writtenTicks[tickKey] = true;
    }
    var colorArr = kind === 'color' && isArrayLike(val) ? (val as number[]) : null;
    var safeInterp = isFiniteNumber(interpMode) ? Math.round(interpMode) : 0;
    if (safeInterp < 0 || safeInterp > 5) safeInterp = 0;
    writePropKeyValueSafe(prop, tObj, kind, val, colorArr);
    modeByTick[tickKey] = safeInterp;
    if (safeInterp === 0 || (safeInterp === 4 && holdWorks)) return Boolean(prop.setInterpolationTypeAtKey);
    if (prop.setInterpolationTypeAtKey) {
      try {
        var keyForInterp = findExistingKeyNearTicks(prop, roundedTick, 100, tickKey) || tObj;
        var setRes = prop.setInterpolationTypeAtKey(keyForInterp, safeInterp, true);
        if (setRes !== false) {
          if (safeInterp === 4) holdWorks = true;
          return true;
        }
      } catch (eSetInterp) {}
    }
    return false;
  }

  if (items.length === 1) {
    var singleRawInterp = isFiniteNumber(items[0].kf.interp) ? (items[0].kf.interp as number) : 0;
    var singleWriteInterp = singleRawInterp === 4 ? 4 : 0;
    writeKeyAtTick(items[0].targetTicks, items[0].kf.value, singleWriteInterp);
    setKeyModes();
    return;
  }

  var safeTpf =
    clipFrame.ticksPerFrame > 0 ? clipFrame.ticksPerFrame : Math.round(EFFECT_TICKS_PER_SEC / 30);

  for (var seg = 0; seg < items.length - 1; seg++) {
    var isLastSeg = seg === items.length - 2;
    var item0 = items[seg];
    var item1 = items[seg + 1];
    var t0 = item0.targetTicks;
    var t1 = item1.targetTicks;
    var kf0 = item0.kf;
    var kf1 = item1.kf;
    var interp0 = isFiniteNumber(kf0.interp) ? (kf0.interp as number) : 0;
    var interp1 = isFiniteNumber(kf1.interp) ? (kf1.interp as number) : 0;
    var rightEndpointInterp = interp1 === 4 ? 4 : 0;

    if (t1 <= t0) {
      writeKeyAtTick(t0, kf0.value, interp0 === 4 ? 4 : 0);
      if (isLastSeg) {
        writeKeyAtTick(t1, kf1.value, rightEndpointInterp);
      }
      continue;
    }

    if (interp0 === 4) {
      var holdSupported = writeKeyAtTick(t0, kf0.value, 4);
      if (!holdSupported && kind !== 'opaque') {
        var stepTick = Math.round(t1 - safeTpf);
        if (stepTick <= t0) stepTick = t1 - 1;
        if (stepTick > t0 && stepTick < t1) {
          writeKeyAtTick(stepTick, kf0.value, 0);
        }
      }
      if (isLastSeg) {
        writeKeyAtTick(t1, kf1.value, rightEndpointInterp);
      }
      continue;
    }

    var needsBake = false;
    if (kind !== 'boolean' && kind !== 'opaque') {
      if (isBezierInterpMode(interp0) || isBezierInterpMode(interp1)) {
        needsBake = true;
      } else if (kind === 'point2d' && isCurvedSpatialSegment(kf0, kf1)) {
        needsBake = true;
      }
    }

    if (!needsBake) {
      writeKeyAtTick(t0, kf0.value, 0);
      if (isLastSeg) {
        writeKeyAtTick(t1, kf1.value, rightEndpointInterp);
      }
      continue;
    }

    var presetDt =
      isFiniteNumber(kf0.relSeconds) && isFiniteNumber(kf1.relSeconds)
        ? (kf1.relSeconds as number) - (kf0.relSeconds as number)
        : 0;
    var targetDt = (t1 - t0) / EFFECT_TICKS_PER_SEC;
    var dtPreset = presetDt > 0 ? presetDt : targetDt;

    writeKeyAtTick(t0, kf0.value, 0);

    var spanTicks = t1 - t0;
    var frameCount = Math.round(spanTicks / safeTpf);
    if (exactCurve === false && frameCount >= 4) {
      if (kind === 'point2d' && isArrayLike(kf0.value) && isArrayLike(kf1.value)) {
        var evalAdaptivePt = buildPoint2DSegmentEvaluator(
          kf0.value as number[],
          kf1.value as number[],
          kf0,
          kf1,
          dtPreset,
        );
        var pts = bakeAdaptiveCurveSamples(
          t0,
          t1,
          function (tau) {
            return evalAdaptivePt(tau);
          },
          0.005,
        );
        for (var ap = 0; ap < pts.length; ap++) {
          writeKeyAtTick(pts[ap].tick, pts[ap].val, 0);
        }
      } else if (
        kind === 'number' &&
        typeof kf0.value === 'number' &&
        typeof kf1.value === 'number'
      ) {
        var nv0 = kf0.value as number;
        var nv1 = kf1.value as number;
        var scaleTol = Math.max(0.05, Math.abs(nv1 - nv0) * 0.01);
        var nPts = bakeAdaptiveCurveSamples(
          t0,
          t1,
          function (tau) {
            return evalScalarBezierSegmentAtTau(nv0, nv1, kf0, kf1, dtPreset, tau);
          },
          scaleTol,
        );
        for (var an = 0; an < nPts.length; an++) {
          writeKeyAtTick(nPts[an].tick, nPts[an].val, 0);
        }
      }
    } else if (frameCount >= 2) {
      var frameStep = frameCount > 600 ? Math.ceil(frameCount / 600) : 1;
      if (kind === 'point2d' && isArrayLike(kf0.value) && isArrayLike(kf1.value)) {
        var evalPoint = buildPoint2DSegmentEvaluator(
          kf0.value as number[],
          kf1.value as number[],
          kf0,
          kf1,
          dtPreset,
        );
        for (var fp = frameStep; fp < frameCount; fp += frameStep) {
          var sampleTickP = Math.round(t0 + fp * safeTpf);
          if (sampleTickP <= t0 || sampleTickP >= t1) continue;
          var tauP = (sampleTickP - t0) / spanTicks;
          writeKeyAtTick(sampleTickP, evalPoint(tauP), 0);
        }
      } else if (
        kind === 'number' &&
        typeof kf0.value === 'number' &&
        typeof kf1.value === 'number'
      ) {
        var v0 = kf0.value as number;
        var v1 = kf1.value as number;
        for (var fn = frameStep; fn < frameCount; fn += frameStep) {
          var sampleTickN = Math.round(t0 + fn * safeTpf);
          if (sampleTickN <= t0 || sampleTickN >= t1) continue;
          var tauN = (sampleTickN - t0) / spanTicks;
          writeKeyAtTick(
            sampleTickN,
            evalScalarBezierSegmentAtTau(v0, v1, kf0, kf1, dtPreset, tauN),
            0,
          );
        }
      } else if (kind === 'color' && isArrayLike(kf0.value) && isArrayLike(kf1.value)) {
        var c0 = kf0.value as number[];
        var c1 = kf1.value as number[];
        var cKf0: Record<string, unknown> = { interp: interp0, outInfluence: kf0.outInfluence };
        var cKf1: Record<string, unknown> = { interp: interp1, inInfluence: kf1.inInfluence };
        for (var fc = frameStep; fc < frameCount; fc += frameStep) {
          var sampleTickC = Math.round(t0 + fc * safeTpf);
          if (sampleTickC <= t0 || sampleTickC >= t1) continue;
          var tauC = (sampleTickC - t0) / spanTicks;
          var fac = clampUnit(evalScalarBezierSegmentAtTau(0, 1, cKf0, cKf1, dtPreset, tauC));
          writeKeyAtTick(
            sampleTickC,
            [
              clampColorChannel(Number(c0[0]) + (Number(c1[0]) - Number(c0[0])) * fac),
              clampColorChannel(Number(c0[1]) + (Number(c1[1]) - Number(c0[1])) * fac),
              clampColorChannel(Number(c0[2]) + (Number(c1[2]) - Number(c0[2])) * fac),
              clampColorChannel(Number(c0[3]) + (Number(c1[3]) - Number(c0[3])) * fac),
            ],
            0,
          );
        }
      }
    }

    if (isLastSeg) {
      writeKeyAtTick(t1, kf1.value, rightEndpointInterp);
    }
  }

  for (var fpIdx = 0; fpIdx < items.length; fpIdx++) {
    if (items[fpIdx].kf.interp === 4) modeByTick[String(Math.round(items[fpIdx].targetTicks))] = 4;
  }
  setKeyModes();
}

function isUniformScaleParamSpec(
  paramSpec: Record<string, unknown>,
  compMatchName: string,
): boolean {
  var name = String(paramSpec.displayName || '');
  if (
    name === 'Uniform Scale' ||
    name === 'Escala uniforme' ||
    name === 'Dimensionar uniformemente'
  ) {
    return true;
  }
  var isMotionLike =
    compMatchName === 'AE.ADBE Motion' || compMatchName === 'AE.ADBE Geometry2';
  if (!isMotionLike) return false;
  var expectedIdx = compMatchName === 'AE.ADBE Motion' ? 3 : 2;
  if (
    Number(paramSpec.paramIndex) === expectedIdx &&
    String(paramSpec.kind || '') === 'boolean'
  ) {
    return true;
  }
  return false;
}

function pushUniqueEffectWarning(outList: string[] | undefined, msg: string): void {
  if (!outList || !msg) return;
  for (var i = 0; i < outList.length; i++) {
    if (outList[i] === msg) return;
  }
  outList.push(msg);
}

function isScaleWidthParamSpec(
  paramSpec: Record<string, unknown>,
  compMatchName: string,
): boolean {
  var name = String(paramSpec.displayName || '');
  if (
    name === 'Scale Width' ||
    name === 'Largura da escala' ||
    name === 'Dimensionar largura'
  ) {
    return true;
  }
  var isMotionLike =
    compMatchName === 'AE.ADBE Motion' || compMatchName === 'AE.ADBE Geometry2';
  if (!isMotionLike) return false;
  var expectedIdx = compMatchName === 'AE.ADBE Motion' ? 2 : 4;
  if (
    Number(paramSpec.paramIndex) === expectedIdx &&
    String(paramSpec.kind || '') === 'number'
  ) {
    return true;
  }
  return false;
}

function applyCapturedParamsToComponent(
  seq: any,
  domClip: any,
  targetComp: any,
  spec: {
    matchName: string;
    anchorType?: number;
    params: Array<Record<string, unknown>>;
  },
  exactCurve?: boolean,
  paramWarningsOut?: string[],
): number {
  var updatedParams = 0;
  var clipFrame = resolveClipTimeFrame(seq, domClip);
  var lastStaticProp: any = null;
  var lastStaticVal: unknown = null;
  var lastStaticColor: number[] | null = null;

  var isMotionComp =
    spec.matchName === 'AE.ADBE Motion' || spec.matchName === 'AE.ADBE Geometry2';
  var uniformScaleEnabled = false;
  if (isMotionComp) {
    for (var uIdx = 0; uIdx < spec.params.length; uIdx++) {
      if (isUniformScaleParamSpec(spec.params[uIdx], spec.matchName) && Boolean(spec.params[uIdx].value)) {
        uniformScaleEnabled = true;
        break;
      }
    }
  }

  var isCapsuleComp =
    String(spec.matchName || '') === 'AE.ADBE Capsule' ||
    String((targetComp && targetComp.matchName) || '') === 'AE.ADBE Capsule' ||
    isCapsuleDisplayName(String((targetComp && targetComp.displayName) || ''));
  var nameOccurrenceCounts: Record<string, number> = {};
  var uniformEntries: Array<{ paramSpec: Record<string, unknown>; occ: number; origIdx: number }> = [];
  var normalEntries: Array<{ paramSpec: Record<string, unknown>; occ: number; origIdx: number }> = [];
  for (var countIdx = 0; countIdx < spec.params.length; countIdx++) {
    var rawSpec = spec.params[countIdx];
    var rawName = String(rawSpec.displayName || '');
    var rawOcc = nameOccurrenceCounts[rawName] ? nameOccurrenceCounts[rawName] : 0;
    if (rawName) nameOccurrenceCounts[rawName] = rawOcc + 1;
    var entry = { paramSpec: rawSpec, occ: rawOcc, origIdx: countIdx };
    if (isMotionComp && isUniformScaleParamSpec(rawSpec, spec.matchName)) {
      uniformEntries.push(entry);
    } else {
      normalEntries.push(entry);
    }
  }
  var orderedEntries = uniformEntries.concat(normalEntries);

  for (var pIdx = 0; pIdx < orderedEntries.length; pIdx++) {
    var paramSpec = orderedEntries[pIdx].paramSpec;
    var pName = String(paramSpec.displayName || '');
    var occ = orderedEntries[pIdx].occ;

    var allowOpaqueCapsuleString =
      paramSpec.kind === 'opaque' &&
      isCapsuleComp &&
      typeof paramSpec.value === 'string' &&
      paramSpec.value !== '';
    if (paramSpec.kind === 'opaque' && !allowOpaqueCapsuleString) continue;
    if (isSkippableInternalParamName(pName)) continue;
    if (uniformScaleEnabled && isScaleWidthParamSpec(paramSpec, spec.matchName)) {
      continue;
    }

    var prop = findPropInComponent(targetComp, paramSpec, occ);
    if (!prop) continue;
    if (isOpacityBlendGuardFail(spec.matchName, paramSpec, prop)) continue;

    try {
      var supportsKeys =
        typeof prop.areKeyframesSupported !== 'function' || Boolean(prop.areKeyframesSupported());
      if (
        supportsKeys &&
        paramSpec.isTimeVarying &&
        isArrayLike(paramSpec.keyframes) &&
        (paramSpec.keyframes as any[]).length > 0
      ) {
        applyKeyframeSpecListToProp(
          prop,
          String(paramSpec.kind || 'number'),
          paramSpec.keyframes as Array<Record<string, unknown>>,
          spec.anchorType,
          clipFrame,
          exactCurve,
        );
        updatedParams++;
      } else {
        if (paramSpec.isTimeVarying === false && prop.isTimeVarying && prop.isTimeVarying()) {
          clearPropKeysSafe(prop);
          if (prop.setTimeVarying) {
            try {
              prop.setTimeVarying(false);
            } catch (eTvOff) {}
          }
        }
        if (paramSpec.kind === 'color' && isArrayLike(paramSpec.colorValue) && prop.setColorValue) {
          var rgba = paramSpec.colorValue as number[];
          prop.setColorValue(rgba[0], rgba[1], rgba[2], rgba[3], false);
          lastStaticProp = prop;
          lastStaticVal = null;
          lastStaticColor = rgba;
          updatedParams++;
        } else if (prop.setValue && paramSpec.value !== null && paramSpec.value !== undefined) {
          if (allowOpaqueCapsuleString) {
            prop.setValue(paramSpec.value, true);
            updatedParams++;
          } else {
            prop.setValue(paramSpec.value, false);
            lastStaticProp = prop;
            lastStaticVal = paramSpec.value;
            lastStaticColor = null;
            updatedParams++;
          }
        }
      }
    } catch (eParam) {
      if (isCapsuleComp && paramWarningsOut) {
        var errMsg = '';
        try {
          errMsg =
            eParam && (eParam as any).message
              ? String((eParam as any).message)
              : String(eParam || '');
        } catch (eErrStr) {}
        var paramLabel = pName || ('#' + String(pIdx));
        pushUniqueEffectWarning(
          paramWarningsOut,
          'Par\u00e2metro de Graphic Parameters "' +
            paramLabel +
            '" n\u00e3o p\u00f4de ser aplicado' +
            (errMsg ? ': ' + errMsg : '.'),
        );
      }
    }
  }

  // Batch UI flush once at the end of component parameter writes
  if (lastStaticProp) {
    try {
      if (lastStaticColor && lastStaticProp.setColorValue) {
        lastStaticProp.setColorValue(
          lastStaticColor[0],
          lastStaticColor[1],
          lastStaticColor[2],
          lastStaticColor[3],
          true,
        );
      } else if (lastStaticProp.setValue && lastStaticVal !== null && lastStaticVal !== undefined) {
        lastStaticProp.setValue(lastStaticVal, true);
      }
    } catch (eFlush) {
      if (isCapsuleComp && paramWarningsOut) {
        var flushErrMsg = '';
        try {
          flushErrMsg =
            eFlush && (eFlush as any).message
              ? String((eFlush as any).message)
              : String(eFlush || '');
        } catch (eFlushStr) {}
        pushUniqueEffectWarning(
          paramWarningsOut,
          'Falha ao confirmar par\u00e2metro de Graphic Parameters' +
            (flushErrMsg ? ': ' + flushErrMsg : '.'),
        );
      }
    }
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
): { domClip: any; targetComp: any; targetIndex: number } {
  var qeItem = qeSeq ? findMatchingQeClip(qeSeq, domClipIn, trackType, trackIndex) : null;
  if (!qeItem || !qeFx) return { domClip: domClipIn, targetComp: null, targetIndex: -1 };

  var beforeDom = snapshotNonIntrinsicDomList(domClipIn);
  var beforeQe = snapshotNonIntrinsicQeList(qeItem);
  var beforeSame = countMatchingComponents(domClipIn, matchName, displayName);

  if (trackType === 'audio' && qeItem.addAudioEffect) {
    qeItem.addAudioEffect(qeFx);
  } else if (qeItem.addVideoEffect) {
    qeItem.addVideoEffect(qeFx);
  }

  // The clip objects normally show the new effect at once. Only when they do not are they searched for again, which
  // reads every clip of the sequence.
  var domClip = domClipIn;
  var afterDom = snapshotNonIntrinsicDomList(domClip);
  if (afterDom.length <= beforeDom.length) {
    var refreshed = findDomClipWithTrack(seq, String(domClipIn.nodeId || ''), domClipIn);
    if (refreshed && refreshed.clip) {
      domClip = refreshed.clip;
    }
    afterDom = snapshotNonIntrinsicDomList(domClip);
  }
  var afterQe = snapshotNonIntrinsicQeList(qeItem);
  if (afterQe.length <= beforeQe.length) {
    afterQe = snapshotNonIntrinsicQeList(qeSeq ? findMatchingQeClip(qeSeq, domClip, trackType, trackIndex) : qeItem);
  }

  var domMode = calibrateOrderFromInsertDiff('dom', trackType, beforeDom, afterDom, matchName, displayName);
  calibrateOrderFromInsertDiff('qe', trackType, beforeQe, afterQe, matchName, displayName);

  var targetNth = beforeSame;
  if (domMode === 'prepend' || (domMode === null && getDetectedReverseFlag('dom', trackType) === true)) {
    targetNth = 0;
  }

  var targetComp = findNthComponent(domClip, matchName, displayName, targetNth);
  var targetIndex = findNthComponentIndex(domClip, matchName, displayName, targetNth);
  return { domClip: domClip, targetComp: targetComp, targetIndex: targetIndex };
}

function applyCachedInterpOverridesToParam(
  paramSpec: Record<string, unknown>,
  cachedList: Array<{ ticks: string; interp: number }> | undefined,
): void {
  if (!cachedList || cachedList.length === 0 || !isArrayLike(paramSpec.keyframes)) return;
  var kfs = paramSpec.keyframes as Array<Record<string, unknown>>;
  for (var i = 0; i < kfs.length; i++) {
    var kf = kfs[i];
    if (!kf || kf.ticks === undefined || kf.ticks === null) continue;
    var kStr = String(kf.ticks);
    var kNum = Number(kStr);
    for (var j = 0; j < cachedList.length; j++) {
      var cand = cachedList[j];
      if (!cand || !isFiniteNumber(cand.interp)) continue;
      if (String(cand.ticks) === kStr) {
        kf.interp = Math.round(Number(cand.interp));
        break;
      }
      var cNum = Number(cand.ticks);
      if (isFinite(kNum) && isFinite(cNum) && Math.abs(cNum - kNum) <= 2000) {
        kf.interp = Math.round(Number(cand.interp));
        break;
      }
    }
  }
}

export function reorderClipEffectsAction(opts: {
  clipNodeId?: string;
  orderedComponentIndices: number[];
  cachedInterps?: Record<string, Array<{ ticks: string; interp: number }>>;
}): { ok: boolean; reorderedCount: number } {
  ensureQeReady();
  var seq = app.project ? app.project.activeSequence : null;
  var qeSeq = typeof qe !== 'undefined' && qe && qe.project ? qe.project.getActiveSequence() : null;
  if (!seq || !qeSeq) throw new Error('Nenhuma sequ\u00eancia ativa.');

  var match = findDomClipWithTrack(seq, opts.clipNodeId);
  if (!match || !match.clip || !match.clip.components) {
    throw new Error('Clipe n\u00e3o encontrado.');
  }

  var clip = match.clip;
  var qeItem = findMatchingQeClip(qeSeq, clip, match.trackType, match.trackIndex);
  if (!qeItem) {
    throw new Error('Item QE correspondente n\u00e3o encontrado para reordenar.');
  }

  // Build deduplicated target non-intrinsic DOM index order
  var orderedNow = getOrderedClipComponents(clip, qeItem, match.trackType);
  var validNonIntrinsic: Record<number, boolean> = {};
  for (var i = 0; i < orderedNow.length; i++) {
    if (
      !isBuiltInHostComponentMatchName(orderedNow[i].matchName) &&
      !(!orderedNow[i].matchName && isBuiltInHostComponentDisplayName(orderedNow[i].displayName))
    ) {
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
    if (
      !isBuiltInHostComponentMatchName(orderedNow[f].matchName) &&
      !(!orderedNow[f].matchName && isBuiltInHostComponentDisplayName(orderedNow[f].displayName)) &&
      !seenTarget[orderedNow[f].domIndex]
    ) {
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
    var domIdx = targetDomIndices[s];
    var comp = clip.components[domIdx];
    var snap = captureSingleComponentSnapshot(
      comp,
      clipFrame.srcInTicks,
      clipFrame.srcSpanTicks,
      match.trackType,
      clipFrame.srcOutTicks,
    );
    if (opts && opts.cachedInterps && isArrayLike(snap.params)) {
      for (var cp = 0; cp < snap.params.length; cp++) {
        var cParam = snap.params[cp];
        var cacheKey = String(domIdx) + ':' + String(cParam.paramIndex);
        applyCachedInterpOverridesToParam(cParam, opts.cachedInterps[cacheKey]);
      }
    }
    var qeFx = resolveQeEffect(match.trackType, snap.displayName, snap.matchName);
    if (!qeFx) {
      throw new Error(
        'N\u00e3o foi poss\u00edvel resolver "' + snap.displayName + '" no QE para reordenar sem perda.',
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
      isBuiltInHostComponentMatchName(qMatch) ||
      isBuiltInHostComponentDisplayName(qName)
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
    var remMatch = String(remComp.matchName || '');
    var remDisp = String(remComp.displayName || '');
    if (
      isBuiltInHostComponentMatchName(remMatch) ||
      (!remMatch && isBuiltInHostComponentDisplayName(remDisp))
    ) {
      continue;
    }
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
  anchorType?: number;
  channelType?: number;
  channelCount?: number;
  params: Array<{
    paramIndex: number;
    displayName: string;
    kind: string;
    value: unknown;
    colorValue?: number[];
    isTimeVarying?: boolean;
    keyframes?: Array<{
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
    }>;
  }>;
}

function applyStackSpecsToMatches(
  seq: any,
  qeSeq: any,
  clips: Array<{ clip: any; trackType: 'video' | 'audio'; trackIndex: number }>,
  components: StackComponentInput[],
  explicitTransitionEdge?: 'auto' | 'start' | 'end' | 'both',
  exactCurve?: boolean,
  reuseExistingNonBuiltIn?: boolean,
): {
  appliedComponents: number;
  skippedComponents: string[];
  updatedParams: number;
  warnings?: string[];
  createdDomIndices?: number[];
} {
  var appliedComponents = 0;
  var updatedParams = 0;
  var skippedComponents: string[] = [];
  var paramWarnings: string[] = [];
  var createdDomIndices: number[] = [];

  for (var cIdx = 0; cIdx < clips.length; cIdx++) {
    var clipInfo = clips[cIdx];
    var domClip = clipInfo.clip;
    var qeItem = findMatchingQeClip(qeSeq, domClip, clipInfo.trackType, clipInfo.trackIndex);
    var scopedComponents =
      clipInfo.trackType === 'audio' ? pickAudioVariantsForClip(components, domClip) : components;
    var preExistingNonBuiltIn: any[] = [];
    var usedPreExisting: any[] = [];
    if (reuseExistingNonBuiltIn && domClip && domClip.components) {
      for (var peIdx = 0; peIdx < domClip.components.numItems; peIdx++) {
        var peComp = domClip.components[peIdx];
        if (!peComp) continue;
        var peMatch = String(peComp.matchName || '');
        var peDisp = String(peComp.displayName || '');
        if (
          isBuiltInHostComponentMatchName(peMatch) ||
          (!peMatch && isCapsuleDisplayName(peDisp))
        ) {
          continue;
        }
        preExistingNonBuiltIn.push(peComp);
      }
    }

    for (var sIdx = 0; sIdx < scopedComponents.length; sIdx++) {
      var spec = scopedComponents[sIdx];
      if (spec.mediaType !== clipInfo.trackType) continue;

      if (
        spec.effectKind === 'videoTransition' ||
        spec.effectKind === 'audioTransition'
      ) {
        var resolvedTrans = resolveCatalogQeEffectWithMeta(
          spec.displayName,
          spec.effectKind,
          spec.matchName,
          spec.instanceName,
        );
        var transFx = resolvedTrans.item;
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
          resolvedTrans.via,
        );
        if (tRes.applied > 0) {
          appliedComponents += tRes.applied;
          updatedParams += tRes.updatedParams;
          if (tRes.warning) {
            paramWarnings.push(tRes.warning);
          }
        } else {
          var diagSuffix = tRes.diag ? ' (' + tRes.diag + ')' : ' (borda recusou transi\u00e7\u00e3o)';
          skippedComponents.push((spec.displayName || spec.matchName) + diagSuffix);
        }
        continue;
      }

      var targetComp: any = null;
      var createdIndex = -1;
      var isCapsuleSpec =
        String(spec.matchName || '') === 'AE.ADBE Capsule' ||
        (!spec.matchName && isCapsuleDisplayName(spec.displayName));
      if (isBuiltInHostComponentMatchName(spec.matchName) || isCapsuleSpec) {
        targetComp = findNthComponent(domClip, spec.matchName, spec.displayName, 0);
        if (!targetComp && isCapsuleSpec) {
          try {
            if (typeof domClip.getMGTComponent === 'function') {
              targetComp = domClip.getMGTComponent();
            }
          } catch (eMgtComp) {}
        }
      } else {
        if (reuseExistingNonBuiltIn && preExistingNonBuiltIn.length > 0) {
          for (var pc = 0; pc < preExistingNonBuiltIn.length; pc++) {
            var candComp = preExistingNonBuiltIn[pc];
            if (!componentMatchesSpec(candComp, spec.matchName, spec.displayName)) {
              continue;
            }
            var alreadyUsed = false;
            for (var uc = 0; uc < usedPreExisting.length; uc++) {
              if (usedPreExisting[uc] === candComp) {
                alreadyUsed = true;
                break;
              }
            }
            if (!alreadyUsed) {
              usedPreExisting.push(candComp);
              targetComp = candComp;
              break;
            }
          }
        }
        if (!targetComp) {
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
            createdIndex = addedRes.targetIndex;
          } catch (e) {
            skippedComponents.push(spec.displayName || spec.matchName);
            continue;
          }
        }
      }

      if (!targetComp) {
        skippedComponents.push(spec.displayName || spec.matchName);
        continue;
      }

      appliedComponents++;
      if (createdIndex >= 0) createdDomIndices.push(createdIndex);
      updatedParams += applyCapturedParamsToComponent(
        seq,
        domClip,
        targetComp,
        spec,
        exactCurve,
        paramWarnings,
      );
    }
  }

  var stackRes: {
    appliedComponents: number;
    skippedComponents: string[];
    updatedParams: number;
    warnings?: string[];
    createdDomIndices?: number[];
  } = {
    appliedComponents: appliedComponents,
    skippedComponents: skippedComponents,
    updatedParams: updatedParams,
  };
  if (createdDomIndices.length > 0) {
    stackRes.createdDomIndices = createdDomIndices;
  }
  if (paramWarnings.length > 0) {
    stackRes.warnings = paramWarnings;
  }
  return stackRes;
}

export function applyComponentsToHostClip(
  seq: any,
  qeSeq: any,
  clip: any,
  trackType: 'video' | 'audio',
  trackIndex: number,
  components: Array<Record<string, any>>,
  exactCurve?: boolean,
): {
  appliedComponents: number;
  skippedComponents: string[];
  updatedParams: number;
  warnings?: string[];
} {
  if (!seq || !clip || !isArrayLike(components) || components.length === 0) {
    return { appliedComponents: 0, skippedComponents: [], updatedParams: 0 };
  }
  var resolvedQeSeq = resolveActiveQeSequence(qeSeq);

  var specs: StackComponentInput[] = [];
  for (var i = 0; i < components.length; i++) {
    var raw = components[i];
    if (!raw || typeof raw !== 'object') continue;
    var disp = String(raw.displayName || raw.effectName || raw.matchName || '');
    var mName = String(raw.matchName || '');
    var mType: 'video' | 'audio' = trackType;
    if (raw.mediaType === 'audio' || raw.mediaType === 'video') {
      mType = raw.mediaType;
    } else if (typeof raw.isAudio === 'boolean') {
      mType = raw.isAudio ? 'audio' : 'video';
    }
    var rawParams: any[] = [];
    if (isArrayLike(raw.params)) {
      rawParams = raw.params;
    } else if (isArrayLike(raw.properties)) {
      rawParams = raw.properties;
    }
    specs.push({
      displayName: disp,
      matchName: mName,
      instanceName: raw.instanceName ? String(raw.instanceName) : undefined,
      mediaType: mType,
      effectKind: raw.effectKind,
      transitionDurationTicks: raw.transitionDurationTicks,
      transitionEdge: raw.transitionEdge,
      anchorType: raw.anchorType,
      channelType: raw.channelType,
      channelCount: raw.channelCount,
      params: rawParams,
    });
  }

  if (specs.length === 0) {
    return { appliedComponents: 0, skippedComponents: [], updatedParams: 0 };
  }

  return applyStackSpecsToMatches(
    seq,
    resolvedQeSeq,
    [{ clip: clip, trackType: trackType, trackIndex: trackIndex }],
    specs,
    undefined,
    exactCurve,
    true,
  );
}

export function applyEffectStackPresetAction(opts: {
  components: StackComponentInput[];
  transitionEdge?: 'auto' | 'start' | 'end' | 'both';
  usePlayheadFallback?: boolean;
  exactCurve?: boolean;
  /** When set, ONLY this clip receives the effects; refused if it is not part of the selection. */
  onlyClipNodeId?: string;
}): {
  appliedComponents: number;
  skippedComponents: string[];
  updatedParams: number;
  warnings?: string[];
  createdDomIndices?: number[];
} {
  ensureQeReady();
  var seq = app.project ? app.project.activeSequence : null;
  var qeSeq = typeof qe !== 'undefined' && qe && qe.project ? qe.project.getActiveSequence() : null;
  if (!seq || !qeSeq) throw new Error('Nenhuma sequencia ativa.');

  var clips = getAllSelectedClipMatches(seq, 'any');
  if (clips.length === 0) {
    if (opts.usePlayheadFallback) {
      clips = getPlayheadClipsOnTargetedTracks(seq, 'any');
    } else {
      throw new Error('NO_SELECTION: Selecione pelo menos um clipe na timeline para aplicar o preset.');
    }
  }

  if (opts.onlyClipNodeId) {
    var wantedNodeId = String(opts.onlyClipNodeId);
    var onlyThatClip: Array<{ clip: any; trackType: 'video' | 'audio'; trackIndex: number }> = [];
    for (var oc = 0; oc < clips.length; oc++) {
      if (String(clips[oc].clip.nodeId || '') === wantedNodeId) onlyThatClip.push(clips[oc]);
    }
    if (onlyThatClip.length === 0) {
      throw new Error('CLIP_NOT_SELECTED: O clipe de origem nao esta selecionado na timeline.');
    }
    clips = onlyThatClip;
  }

  return applyStackSpecsToMatches(
    seq,
    qeSeq,
    clips,
    opts.components,
    opts.transitionEdge,
    opts.exactCurve,
  );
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
        'N\u00e3o foi poss\u00edvel aplicar no clipe "' +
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
      'Nenhum componente do preset p\u00f4de ser aplicado em "' +
        String(primaryMatch.clip.name || 'Clip') +
        '" (' +
        stRes.skippedComponents.join(', ') +
        ').',
    );
  }
  var dropRes: {
    dropped: boolean;
    clipNodeId: string | null;
    clipName: string | null;
    appliedCount: number;
    updatedParams: number;
    skipped: string[];
    warnings?: string[];
  } = {
    dropped: true,
    clipNodeId: String(primaryMatch.clip.nodeId || '') || null,
    clipName: String(primaryMatch.clip.name || 'Clip'),
    appliedCount: stRes.appliedComponents,
    updatedParams: stRes.updatedParams,
    skipped: stRes.skippedComponents,
  };
  if (stRes.warnings && stRes.warnings.length > 0) {
    dropRes.warnings = stRes.warnings;
  }
  return dropRes;
}

var NON_EFFECTS_VIDEO: Record<string, boolean> = {
  motion: true,
  movimento: true,
  opacity: true,
  opacidade: true,
  'time remapping': true,
  'remapeamento de tempo': true,
  'vector motion': true,
  'movimento de vetor': true,
  'graphic parameters': true,
  shape: true,
  forma: true,
  text: true,
  texto: true,
  'master clip effects': true,
  mask: true,
  'm\u00e1scara': true,
  'lumetri scope': true,
  'lumetri scopes': true,
  arriraw: true,
  'sony raw': true,
  'red source settings': true,
  'canon raw': true
};

var NON_EFFECTS_AUDIO: Record<string, boolean> = {
  volume: true,
  panner: true,
  balance: true,
  'channel volume': true,
  'volume de canal': true
};

function filterNonEffectCatalogNames(list: string[], mediaType: 'video' | 'audio'): string[] {
  var map = mediaType === 'audio' ? NON_EFFECTS_AUDIO : NON_EFFECTS_VIDEO;
  var out: string[] = [];
  for (var i = 0; i < list.length; i++) {
    var name = String(list[i] || '');
    var lower = name.toLowerCase();
    if (map[lower]) continue;
    out.push(name);
  }
  return out;
}

function isOpacityBlendGuardFail(
  compMatchName: string,
  paramSpec: Record<string, unknown>,
  domProp: any,
): boolean {
  if (compMatchName !== 'AE.ADBE Opacity') return false;
  var wantKey = normalizeLookupKey(String(paramSpec.displayName || ''));
  if (wantKey !== 'blendmode' && wantKey !== 'mododemesclagem') return false;
  var gotKey = normalizeLookupKey(String((domProp && domProp.displayName) || ''));
  return gotKey !== 'blendmode' && gotKey !== 'mododemesclagem';
}

function pickAudioVariantsForClip(
  components: StackComponentInput[],
  domClip: any,
): StackComponentInput[] {
  if (components.length <= 1) return components;
  var clipChannels = 2;
  try {
    if (domClip && domClip.projectItem && typeof domClip.projectItem.getAudioChannelMapping === 'function') {
      var mapping = domClip.projectItem.getAudioChannelMapping();
      if (mapping && typeof mapping.audioChannelsType === 'number') {
        if (mapping.audioChannelsType === 0) clipChannels = 1;
        else if (mapping.audioChannelsType === 2) clipChannels = 6;
        else clipChannels = 2;
      }
    }
  } catch (eChMap) {}

  // Group audio components by matchName + displayName; if variants exist with explicit channelCount, pick best match
  var groups: Record<string, StackComponentInput[]> = {};
  for (var i = 0; i < components.length; i++) {
    var c = components[i];
    if (c.mediaType !== 'audio' || !c.channelCount) continue;
    var key = String(c.matchName || '') + '\0' + String(c.displayName || '');
    if (!groups[key]) groups[key] = [];
    groups[key].push(c);
  }

  var chosenSet: Record<number, boolean> = {};
  var hasGroups = false;
  for (var gk in groups) {
    if (!Object.prototype.hasOwnProperty.call(groups, gk)) continue;
    var list = groups[gk];
    if (list.length <= 1) continue;
    hasGroups = true;
    var best = list[0];
    var bestDiff = Math.abs((best.channelCount || 2) - clipChannels);
    for (var li = 1; li < list.length; li++) {
      var d = Math.abs((list[li].channelCount || 2) - clipChannels);
      if (d < bestDiff) {
        best = list[li];
        bestDiff = d;
      }
    }
    for (var allIdx = 0; allIdx < components.length; allIdx++) {
      if (components[allIdx] === best) {
        chosenSet[allIdx] = true;
        break;
      }
    }
  }

  if (!hasGroups) return components;
  var filtered: StackComponentInput[] = [];
  for (var ci = 0; ci < components.length; ci++) {
    var cur = components[ci];
    if (cur.mediaType === 'audio' && cur.channelCount) {
      var gKey = String(cur.matchName || '') + '\0' + String(cur.displayName || '');
      if (groups[gKey] && groups[gKey].length > 1) {
        if (chosenSet[ci]) filtered.push(cur);
        continue;
      }
    }
    filtered.push(cur);
  }
  return filtered;
}

function getPlayheadClipsOnTargetedTracks(
  seq: any,
  wantMedia: 'video' | 'audio' | 'any',
): Array<{ clip: any; trackType: 'video' | 'audio'; trackIndex: number }> {
  var posTicks = 0;
  try {
    var pos = typeof seq.getPlayerPosition === 'function' ? seq.getPlayerPosition() : null;
    if (pos && pos.ticks !== undefined && pos.ticks !== null) {
      posTicks = Number(pos.ticks);
    } else if (pos && typeof pos.seconds === 'number') {
      posTicks = Math.round(pos.seconds * EFFECT_TICKS_PER_SEC);
    }
  } catch (ePos) {}

  var results: Array<{ clip: any; trackType: 'video' | 'audio'; trackIndex: number }> = [];
  var anyTargeted = false;
  var tol = 10000;

  function scanTrackList(tracksObj: any, trackType: 'video' | 'audio'): void {
    if (!tracksObj) return;
    var trackCount = -1;
    if (typeof tracksObj.numTracks === 'number') {
      trackCount = tracksObj.numTracks;
    } else if (typeof tracksObj.numItems === 'number') {
      trackCount = tracksObj.numItems;
    }
    if (trackCount < 0) return;
    for (var ti = 0; ti < trackCount; ti++) {
      var tr = tracksObj[ti];
      if (!tr) continue;
      var targeted = typeof tr.isTargeted === 'function' ? !!tr.isTargeted() : true;
      if (!targeted) continue;
      anyTargeted = true;
      if (!tr.clips || typeof tr.clips.numItems !== 'number') continue;
      for (var ci = 0; ci < tr.clips.numItems; ci++) {
        var cl = tr.clips[ci];
        if (!cl) continue;
        var sT = readTimeTicksSafe(cl.start);
        var eT = readTimeTicksSafe(cl.end);
        if (sT === null || eT === null) continue;
        if (posTicks >= sT - tol && posTicks <= eT + tol) {
          results.push({ clip: cl, trackType: trackType, trackIndex: ti });
          break;
        }
      }
    }
  }

  if (wantMedia === 'video' || wantMedia === 'any') scanTrackList(seq.videoTracks, 'video');
  if (wantMedia === 'audio' || wantMedia === 'any') scanTrackList(seq.audioTracks, 'audio');

  if (!anyTargeted) {
    throw new Error('NO_TARGETED: Selecione um clipe ou ative uma trilha alvo (V1/A1) na timeline.');
  }
  if (results.length === 0) {
    throw new Error('NO_SELECTION: Nenhum clipe selecionado ou sob a agulha nas trilhas alvo.');
  }
  return results;
}

function resolvePlayheadTransitionEdge(seq: any, clip: any): 'start' | 'end' {
  try {
    var pos = typeof seq.getPlayerPosition === 'function' ? seq.getPlayerPosition() : null;
    var posT = pos && pos.ticks != null ? Number(pos.ticks) : 0;
    var sT = readTimeTicksSafe(clip && clip.start);
    var eT = readTimeTicksSafe(clip && clip.end);
    if (sT !== null && eT !== null) {
      var dStart = Math.abs(posT - sT);
      var dEnd = Math.abs(eT - posT);
      return dEnd < dStart ? 'end' : 'start';
    }
  } catch (eEdge) {}
  return 'start';
}

export function getConciergeTargetStateAction(): Record<string, unknown> {
  var proj = typeof app !== 'undefined' && app && app.project ? app.project : null;
  var seq = proj ? proj.activeSequence : null;
  if (!seq) {
    return {
      hasSequence: false,
      selectedCount: 0,
      playheadCount: 0,
      hasTargetedTrack: false,
      mode: 'none'
    };
  }
  var sel = getAllSelectedClipMatches(seq, 'any');
  if (sel.length > 0) {
    return {
      hasSequence: true,
      selectedCount: sel.length,
      playheadCount: 0,
      hasTargetedTrack: true,
      mode: 'selection'
    };
  }
  try {
    var ph = getPlayheadClipsOnTargetedTracks(seq, 'any');
    return {
      hasSequence: true,
      selectedCount: 0,
      playheadCount: ph.length,
      hasTargetedTrack: true,
      mode: 'playhead'
    };
  } catch (ePh) {
    var msg = ePh instanceof Error ? ePh.message : String(ePh);
    return {
      hasSequence: true,
      selectedCount: 0,
      playheadCount: 0,
      hasTargetedTrack: msg.indexOf('NO_TARGETED:') !== 0,
      mode: 'none'
    };
  }
}

function bakeAdaptiveCurveSamples(
  t0: number,
  t1: number,
  evalFn: (tau: number) => unknown,
  tol: number,
): Array<{ tick: number; val: unknown }> {
  var results: Array<{ tick: number; val: unknown }> = [];
  var maxDepth = 7;

  function distBetween(a: unknown, b: unknown): number {
    if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b);
    if (isArrayLike(a) && isArrayLike(b)) {
      var aa = a as number[];
      var bb = b as number[];
      var maxD = 0;
      for (var i = 0; i < aa.length && i < bb.length; i++) {
        var d = Math.abs(Number(aa[i]) - Number(bb[i]));
        if (d > maxD) maxD = d;
      }
      return maxD;
    }
    return 0;
  }

  function lerpVal(a: unknown, b: unknown, t: number): unknown {
    if (typeof a === 'number' && typeof b === 'number') return a + (b - a) * t;
    if (isArrayLike(a) && isArrayLike(b)) {
      var aa = a as number[];
      var bb = b as number[];
      var out: number[] = [];
      for (var i = 0; i < aa.length && i < bb.length; i++) {
        out.push(Number(aa[i]) + (Number(bb[i]) - Number(aa[i])) * t);
      }
      return out;
    }
    return a;
  }

  function subdivide(tauA: number, vA: unknown, tauB: number, vB: unknown, depth: number): void {
    if (depth >= maxDepth) return;
    var spanTau = tauB - tauA;
    var tauQ1 = tauA + spanTau * 0.25;
    var tauM = tauA + spanTau * 0.5;
    var tauQ3 = tauA + spanTau * 0.75;
    var tickM = Math.round(t0 + (t1 - t0) * tauM);
    if (tickM <= t0 || tickM >= t1) return;
    var vM = evalFn(tauM);
    var err = Math.max(
      distBetween(vM, lerpVal(vA, vB, 0.5)),
      distBetween(evalFn(tauQ1), lerpVal(vA, vB, 0.25)),
      distBetween(evalFn(tauQ3), lerpVal(vA, vB, 0.75)),
    );
    if (err > tol) {
      subdivide(tauA, vA, tauM, vM, depth + 1);
      results.push({ tick: tickM, val: vM });
      subdivide(tauM, vM, tauB, vB, depth + 1);
    }
  }

  subdivide(0, evalFn(0), 1, evalFn(1), 0);
  return results;
}

export function applyEffectPayloadFileAction(rawPathOrArg: unknown): Record<string, unknown> {
  var filePath = '';
  if (typeof rawPathOrArg === 'string') {
    var trimmed = rawPathOrArg.replace(/^\s+|\s+$/g, '');
    if (trimmed.charAt(0) === '{') {
      var parsedPathObj = jsonParse(trimmed) as Record<string, unknown>;
      filePath = String((parsedPathObj && parsedPathObj.filePath) || '');
    } else {
      filePath = trimmed;
    }
  } else if (rawPathOrArg && typeof rawPathOrArg === 'object') {
    filePath = String((rawPathOrArg as Record<string, unknown>).filePath || '');
  }
  if (!filePath) {
    throw new Error('Caminho do payload tempor\u00e1rio n\u00e3o informado.');
  }

  var f = new File(filePath);
  if (!f.exists) {
    throw new Error('Payload tempor\u00e1rio n\u00e3o encontrado.');
  }
  var content = '';
  try {
    f.encoding = 'UTF-8';
    f.open('r');
    content = String(f.read() || '');
    f.close();
  } catch (eRead) {
    try {
      f.close();
    } catch (eClose) {}
    throw new Error('Falha ao ler payload tempor\u00e1rio.');
  }

  try {
    f['remove']();
  } catch (eDel) {}

  var payload = jsonParse(content) as Record<string, any>;
  if (!payload || typeof payload !== 'object') {
    throw new Error('Payload tempor\u00e1rio inv\u00e1lido.');
  }
  var action = String(payload.action || 'applyEffectStackPreset');
  if (action === 'applyInstalledEffect') {
    return applyInstalledEffectAction(payload.opts || payload);
  }
  return applyEffectStackPresetAction(payload.opts || payload);
}
