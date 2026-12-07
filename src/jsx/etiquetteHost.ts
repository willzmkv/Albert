import { jsonParse } from './jsonPolyfill';
import { ensureSequenceTracks, resolveActiveQeSequence } from './hostUtils';

declare var app: any;
declare var qe: any;
declare var Time: any;
declare var File: any;
declare var Folder: any;

var ETIQUETTE_TICKS_PER_SEC = 254016000000;
var ETIQUETTE_BIN_NAME = 'Etiquette';
var TRIM_TOLERANCE_TICKS = 508032000; // +/- 2 ms in ticks

function etqNormalizePath(p: unknown): string {
  var s = String(p || '');
  return s.replace(/\//g, '\\').toLowerCase();
}

function etqTicksNum(tObj: any): number {
  if (!tObj) return 0;
  if (tObj.ticks !== undefined && tObj.ticks !== null && String(tObj.ticks) !== '') {
    var n = Number(tObj.ticks);
    if (isFinite(n)) return n;
  }
  if (typeof tObj.seconds === 'number' && isFinite(tObj.seconds)) {
    return tObj.seconds * ETIQUETTE_TICKS_PER_SEC;
  }
  return 0;
}

function etqTicksString(tObj: any): string {
  if (!tObj) return '0';
  if (tObj.ticks !== undefined && tObj.ticks !== null && String(tObj.ticks) !== '') {
    return String(tObj.ticks);
  }
  if (typeof tObj.seconds === 'number' && isFinite(tObj.seconds)) {
    return String(Math.round(tObj.seconds * ETIQUETTE_TICKS_PER_SEC));
  }
  return '0';
}

function etqMakeTimeFromTicks(ticksStrOrNum: string | number): any {
  var t = new Time();
  var ticksStr = String(ticksStrOrNum);
  var ticksNum = Number(ticksStr);
  t.ticks = ticksStr;
  if (isFinite(ticksNum)) {
    t.seconds = ticksNum / ETIQUETTE_TICKS_PER_SEC;
  }
  return t;
}

function etqEnsureParentDir(filePath: string): void {
  try {
    var f = new File(filePath);
    if (f && f.parent && !f.parent.exists) {
      f.parent.create();
    }
  } catch (eDir) {}
}

function etqFindOrCreateBin(parentItem: any, binName: string): any {
  if (!parentItem) return null;
  var children = parentItem.children;
  if (children && typeof children.numItems === 'number') {
    for (var i = 0; i < children.numItems; i++) {
      var child = children[i];
      if (child && String(child.name || '') === binName) {
        return child;
      }
    }
  }
  if (typeof parentItem.createBin === 'function') {
    return parentItem.createBin(binName);
  }
  return null;
}

function etqFindProjectItemByPath(rootItem: any, targetPath: string): any {
  if (!rootItem) return null;
  var normTarget = etqNormalizePath(targetPath);
  var queue: any[] = [rootItem];
  var safety = 0;
  while (queue.length > 0 && safety < 4000) {
    safety++;
    var cur = queue.shift();
    if (!cur) continue;
    try {
      if (typeof cur.getMediaPath === 'function') {
        var mp = cur.getMediaPath();
        if (mp && etqNormalizePath(mp) === normTarget) {
          return cur;
        }
      }
    } catch (eMp) {}
    var ch = cur.children;
    if (ch && typeof ch.numItems === 'number') {
      for (var i = 0; i < ch.numItems; i++) {
        queue.push(ch[i]);
      }
    }
  }
  return null;
}

function etqTrackCount(tracksObj: any): number {
  if (!tracksObj) return 0;
  if (typeof tracksObj.numTracks === 'number') return tracksObj.numTracks;
  if (typeof tracksObj.numItems === 'number') return tracksObj.numItems;
  return 0;
}

function etqTrackClipCount(track: any): number {
  if (!track || !track.clips) return 0;
  var n = typeof track.clips.numItems === 'number' ? track.clips.numItems : 0;
  var count = 0;
  for (var i = 0; i < n; i++) {
    if (track.clips[i]) count++;
  }
  return count;
}

function etqParseArgObj(rawArg: unknown): Record<string, any> {
  if (!rawArg) return {};
  if (typeof rawArg === 'string') {
    var trimmed = rawArg.replace(/^\s+|\s+$/g, '');
    if (!trimmed) return {};
    var parsed = jsonParse(trimmed);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, any>) : {};
  }
  if (typeof rawArg === 'object') return rawArg as Record<string, any>;
  return {};
}

function etqReadTimeSecondsSafe(tObj: any): number | null {
  if (tObj === null || tObj === undefined) return null;
  if (typeof tObj === 'number') {
    return isFinite(tObj) ? tObj : null;
  }
  if (typeof tObj === 'string') {
    var trimmed = tObj.replace(/^\s+|\s+$/g, '');
    if (!trimmed) return null;
    var num = Number(trimmed);
    return isFinite(num) ? num : null;
  }
  if (typeof tObj === 'object') {
    if (typeof tObj.seconds === 'number' && isFinite(tObj.seconds)) {
      return tObj.seconds;
    }
    if (tObj.ticks !== undefined && tObj.ticks !== null && String(tObj.ticks) !== '') {
      var tk = Number(tObj.ticks);
      if (isFinite(tk)) return tk / ETIQUETTE_TICKS_PER_SEC;
    }
  }
  return null;
}

function etqBuildSelectionLookup(seq: any): { ids: Record<string, boolean>; refs: any[] } {
  var ids: Record<string, boolean> = {};
  var refs: any[] = [];
  try {
    var sel = seq && typeof seq.getSelection === 'function' ? seq.getSelection() || [] : [];
    var n = 0;
    if (sel && typeof sel.length === 'number') {
      n = sel.length;
    } else if (sel && typeof sel.numItems === 'number') {
      n = sel.numItems;
    }
    for (var i = 0; i < n; i++) {
      var sClip = sel[i];
      if (!sClip) continue;
      refs.push(sClip);
      try {
        if (sClip.nodeId !== undefined && sClip.nodeId !== null && String(sClip.nodeId) !== '') {
          ids[String(sClip.nodeId)] = true;
        }
      } catch (eNid) {}
    }
  } catch (eSel) {}
  return { ids: ids, refs: refs };
}

function etqIsClipSelected(clip: any, selLookup: { ids: Record<string, boolean>; refs: any[] }): boolean {
  if (!clip) return false;
  try {
    if (typeof clip.isSelected === 'function' && clip.isSelected()) return true;
    if (clip.selected) return true;
  } catch (eIso) {}
  try {
    if (clip.nodeId !== undefined && clip.nodeId !== null && selLookup.ids[String(clip.nodeId)] === true) {
      return true;
    }
  } catch (eId) {}
  for (var i = 0; i < selLookup.refs.length; i++) {
    if (selLookup.refs[i] === clip) return true;
  }
  return false;
}

function etqReadSeqInOutSaved(seq: any, asTimeFn: string, rawFn: string): { valid: boolean; restoreSec: number } {
  try {
    if (typeof seq[asTimeFn] === 'function') {
      var sc = etqReadTimeSecondsSafe(seq[asTimeFn]());
      if (sc !== null && sc >= 0 && sc < 86400000) {
        return { valid: true, restoreSec: sc };
      }
      if (sc !== null) {
        return { valid: false, restoreSec: -1 };
      }
    }
  } catch (eAsTime) {}
  try {
    if (typeof seq[rawFn] === 'function') {
      var raw = seq[rawFn]();
      var scRaw = etqReadTimeSecondsSafe(raw);
      if (scRaw !== null && scRaw >= 0 && scRaw < 86400000) {
        // Premiere's getInPoint() returns seconds; huge mock values like 10*TICKS convert from ticks
        var normalized = scRaw > 1000000 ? scRaw / ETIQUETTE_TICKS_PER_SEC : scRaw;
        return { valid: normalized >= 0, restoreSec: normalized };
      }
    }
  } catch (eRaw) {}
  return { valid: false, restoreSec: -1 };
}

function etqResolveSequenceEndSec(seq: any): number {
  var seqEnd = etqReadTimeSecondsSafe(seq ? seq.end : null);
  if (seqEnd !== null && isFinite(seqEnd) && seqEnd > 0) {
    return seqEnd;
  }
  var tracks = seq ? seq.audioTracks : null;
  var n = etqTrackCount(tracks);
  var maxEnd = 0;
  for (var i = 0; i < n; i++) {
    var tr = tracks[i];
    if (!tr || !tr.clips) continue;
    var cLen = typeof tr.clips.numItems === 'number' ? tr.clips.numItems : 0;
    for (var c = 0; c < cLen; c++) {
      var cl = tr.clips[c];
      if (!cl) continue;
      var e = etqReadTimeSecondsSafe(cl.end);
      if (e !== null && isFinite(e) && e > maxEnd) maxEnd = e;
    }
  }
  return maxEnd > 0 ? maxEnd : 10;
}

function etqRestoreSeqInOut(
  seq: any,
  savedIn: { valid: boolean; restoreSec: number },
  savedOut: { valid: boolean; restoreSec: number },
): void {
  var qeSeq = resolveActiveQeSequence();
  if (!savedIn.valid && !savedOut.valid) {
    try {
      if (qeSeq && typeof qeSeq.clearInAndOutPoints === 'function') {
        qeSeq.clearInAndOutPoints();
        return;
      }
    } catch (eQeClr) {}
    var clearedNative = false;
    try {
      if (typeof seq.clearInPoint === 'function' && typeof seq.clearOutPoint === 'function') {
        seq.clearInPoint();
        seq.clearOutPoint();
        clearedNative = true;
      }
    } catch (eNativeClr) {}
    if (clearedNative) return;
    try {
      if (
        qeSeq &&
        typeof qeSeq.clearInPoint === 'function' &&
        typeof qeSeq.clearOutPoint === 'function'
      ) {
        qeSeq.clearInPoint();
        qeSeq.clearOutPoint();
        return;
      }
    } catch (eQePair) {}
    // Never pass -1 to seq.setInPoint/setOutPoint (corrupts Premiere sequence In/Out tick bounds)
    var fullEnd = etqResolveSequenceEndSec(seq);
    try {
      if (typeof seq.setInPoint === 'function') seq.setInPoint(0);
      if (typeof seq.setOutPoint === 'function') seq.setOutPoint(fullEnd);
    } catch (eRangeClr) {}
    return;
  }

  var safeSeqEnd = etqResolveSequenceEndSec(seq);
  var resolvedInSec = savedIn.valid ? Math.max(0, savedIn.restoreSec) : 0;
  try {
    if (typeof seq.setInPoint === 'function') {
      if (savedIn.valid) {
        seq.setInPoint(resolvedInSec);
      } else if (typeof seq.clearInPoint === 'function') {
        seq.clearInPoint();
      } else if (qeSeq && typeof qeSeq.clearInPoint === 'function') {
        qeSeq.clearInPoint();
      } else {
        seq.setInPoint(0);
      }
    }
  } catch (eIn) {}
  try {
    if (typeof seq.setOutPoint === 'function') {
      if (savedOut.valid) {
        seq.setOutPoint(savedOut.restoreSec);
      } else if (typeof seq.clearOutPoint === 'function') {
        seq.clearOutPoint();
      } else if (qeSeq && typeof qeSeq.clearOutPoint === 'function') {
        qeSeq.clearOutPoint();
      } else {
        seq.setOutPoint(Math.max(safeSeqEnd, resolvedInSec + 1));
      }
    }
  } catch (eOut) {}
}

export function getEtiquetteStateAction(): Record<string, unknown> {
  var proj = typeof app !== 'undefined' && app && app.project ? app.project : null;
  var projPath = proj && proj.path ? String(proj.path) : null;
  var seq = proj ? proj.activeSequence : null;

  if (!seq) {
    return {
      hasSequence: false,
      sequenceID: null,
      sequenceName: null,
      projectPath: projPath,
      selectedAudioClips: 0,
      selectedClipsLocked: 0,
      tracks: []
    };
  }

  var tracksOut: Array<Record<string, unknown>> = [];
  var selectedCount = 0;
  var selectedLocked = 0;
  var selLookup = etqBuildSelectionLookup(seq);
  var audioTracks = seq.audioTracks;
  var trackLen = etqTrackCount(audioTracks);

  for (var ti = 0; ti < trackLen; ti++) {
    var tr = audioTracks[ti];
    if (!tr) continue;
    var isMuted = typeof tr.isMuted === 'function' ? !!tr.isMuted() : !!tr.muted;
    var isLocked = typeof tr.isLocked === 'function' ? !!tr.isLocked() : false;
    var isTargeted = typeof tr.isTargeted === 'function' ? !!tr.isTargeted() : false;
    var clips = tr.clips;
    var cLen = clips && typeof clips.numItems === 'number' ? clips.numItems : 0;
    var clipCount = 0;

    for (var ci = 0; ci < cLen; ci++) {
      var clip = clips[ci];
      if (!clip) continue;
      clipCount++;
      var isSel = etqIsClipSelected(clip, selLookup);
      if (isSel) {
        selectedCount++;
        if (isLocked) selectedLocked++;
      }
    }

    var trackName = tr.name ? String(tr.name) : 'A' + String(ti + 1);
    tracksOut.push({
      index: ti,
      name: trackName,
      clips: clipCount,
      muted: isMuted,
      locked: isLocked,
      targeted: isTargeted
    });
  }

  return {
    hasSequence: true,
    sequenceID: seq.sequenceID ? String(seq.sequenceID) : null,
    sequenceName: seq.name ? String(seq.name) : null,
    projectPath: projPath,
    selectedAudioClips: selectedCount,
    selectedClipsLocked: selectedLocked,
    tracks: tracksOut
  };
}

export function planEtiquetteTargetsAction(rawArg?: unknown): Record<string, unknown> {
  var opts = etqParseArgObj(rawArg);
  var seq = typeof app !== 'undefined' && app && app.project ? app.project.activeSequence : null;
  if (!seq) {
    throw new Error('Nenhuma sequ\u00eancia ativa.');
  }

  var scope = String(opts.scope || 'selection') === 'track' ? 'track' : 'selection';
  var filterIndices = opts.trackIndices && opts.trackIndices.length ? opts.trackIndices : null;
  var audioTracks = seq.audioTracks;
  var trackLen = etqTrackCount(audioTracks);
  var targets: Array<Record<string, unknown>> = [];

  if (scope === 'selection') {
    var planSelLookup = etqBuildSelectionLookup(seq);
    for (var ti = 0; ti < trackLen; ti++) {
      var tr = audioTracks[ti];
      if (!tr || !tr.clips) continue;
      var trLocked = typeof tr.isLocked === 'function' ? !!tr.isLocked() : false;
      var cLen = typeof tr.clips.numItems === 'number' ? tr.clips.numItems : 0;
      var selClips: any[] = [];

      for (var ci = 0; ci < cLen; ci++) {
        var clip = tr.clips[ci];
        if (!clip) continue;
        var isSel = etqIsClipSelected(clip, planSelLookup);
        if (isSel) {
          if (trLocked) {
            throw new Error('A trilha "' + String(tr.name || 'A' + String(ti + 1)) + '" est\u00e1 bloqueada.');
          }
          selClips.push(clip);
        }
      }

      if (selClips.length === 0) continue;
      selClips.sort(function (a, b) {
        return etqTicksNum(a.start) - etqTicksNum(b.start);
      });

      // Group touching/contiguous selected clips within 10ms
      var gapTol = 2540160000; // 10 ms
      var grpStart = etqTicksNum(selClips[0].start);
      var grpEnd = etqTicksNum(selClips[0].end);
      var grpStartStr = etqTicksString(selClips[0].start);
      var grpEndStr = etqTicksString(selClips[0].end);
      var grpIds: string[] = [String(selClips[0].nodeId || 'sel_' + ti + '_0')];

      for (var k = 1; k < selClips.length; k++) {
        var cur = selClips[k];
        var cs = etqTicksNum(cur.start);
        var ce = etqTicksNum(cur.end);
        var cid = String(cur.nodeId || 'sel_' + ti + '_' + k);
        if (cs <= grpEnd + gapTol) {
          if (ce > grpEnd) {
            grpEnd = ce;
            grpEndStr = etqTicksString(cur.end);
          }
          grpIds.push(cid);
        } else {
          targets.push({
            label: String(tr.name || 'A' + String(ti + 1)) + '_' + String(targets.length + 1),
            kind: 'selection',
            trackIndex: ti,
            startTicks: grpStartStr,
            endTicks: grpEndStr,
            clipNodeIds: grpIds,
            wavPath: ''
          });
          grpStart = cs;
          grpEnd = ce;
          grpStartStr = etqTicksString(cur.start);
          grpEndStr = etqTicksString(cur.end);
          grpIds = [cid];
        }
      }

      targets.push({
        label: String(tr.name || 'A' + String(ti + 1)) + '_' + String(targets.length + 1),
        kind: 'selection',
        trackIndex: ti,
        startTicks: grpStartStr,
        endTicks: grpEndStr,
        clipNodeIds: grpIds,
        wavPath: ''
      });
    }
  } else {
    for (var ti2 = 0; ti2 < trackLen; ti2++) {
      if (filterIndices) {
        var matched = false;
        for (var fi = 0; fi < filterIndices.length; fi++) {
          if (Number(filterIndices[fi]) === ti2) {
            matched = true;
            break;
          }
        }
        if (!matched) continue;
      }
      var tr2 = audioTracks[ti2];
      if (!tr2 || !tr2.clips) continue;
      var tr2Muted = typeof tr2.isMuted === 'function' ? !!tr2.isMuted() : !!tr2.muted;
      var tr2Locked = typeof tr2.isLocked === 'function' ? !!tr2.isLocked() : false;
      if (tr2Locked) continue;
      if (!filterIndices && tr2Muted) continue;

      var cLen2 = typeof tr2.clips.numItems === 'number' ? tr2.clips.numItems : 0;
      var minStart = Infinity;
      var maxEnd = -Infinity;
      var minStartStr = '0';
      var maxEndStr = '0';
      var ids2: string[] = [];

      for (var c2 = 0; c2 < cLen2; c2++) {
        var cl2 = tr2.clips[c2];
        if (!cl2) continue;
        var s2 = etqTicksNum(cl2.start);
        var e2 = etqTicksNum(cl2.end);
        if (s2 < minStart) {
          minStart = s2;
          minStartStr = etqTicksString(cl2.start);
        }
        if (e2 > maxEnd) {
          maxEnd = e2;
          maxEndStr = etqTicksString(cl2.end);
        }
        if (cl2.nodeId) ids2.push(String(cl2.nodeId));
      }

      if (ids2.length === 0 || maxEnd <= minStart) continue;
      targets.push({
        label: String(tr2.name || 'A' + String(ti2 + 1)),
        kind: 'track',
        trackIndex: ti2,
        startTicks: minStartStr,
        endTicks: maxEndStr,
        clipNodeIds: ids2,
        wavPath: ''
      });
    }
  }

  return {
    ok: true,
    scope: scope,
    targets: targets
  };
}

export function renderEtiquetteTracksAction(rawArg?: unknown): Record<string, unknown> {
  var opts = etqParseArgObj(rawArg);
  var seq = typeof app !== 'undefined' && app && app.project ? app.project.activeSequence : null;
  if (!seq) {
    throw new Error('Nenhuma sequ\u00eancia ativa.');
  }

  var targets = opts.targets && opts.targets.length ? opts.targets : [];
  if (targets.length === 0) {
    throw new Error('Nenhum clipe ou trilha alvo para renderizar.');
  }
  var presetPath = String(opts.presetPath || '');
  if (!presetPath) {
    throw new Error('Preset WAV (.epr) n\u00e3o informado.');
  }
  var presetFile = new File(presetPath);
  if (!presetFile.exists) {
    throw new Error('Preset WAV n\u00e3o encontrado: ' + presetPath);
  }

  var audioTracks = seq.audioTracks;
  var trackLen = etqTrackCount(audioTracks);

  var origTrackMutes: Array<{ track: any; name: string; muted: boolean }> = [];
  var origClipDisabled: Array<{ clip: any; label: string; disabled: boolean }> = [];
  var savedOrigIn = etqReadSeqInOutSaved(seq, 'getInPointAsTime', 'getInPoint');
  var savedOrigOut = etqReadSeqInOutSaved(seq, 'getOutPointAsTime', 'getOutPoint');

  for (var ti = 0; ti < trackLen; ti++) {
    var tr = audioTracks[ti];
    if (!tr) continue;
    var m = typeof tr.isMuted === 'function' ? !!tr.isMuted() : !!tr.muted;
    origTrackMutes.push({ track: tr, name: String(tr.name || 'A' + String(ti + 1)), muted: m });
    if (tr.clips && typeof tr.clips.numItems === 'number') {
      for (var ci = 0; ci < tr.clips.numItems; ci++) {
        var cl = tr.clips[ci];
        if (!cl) continue;
        try {
          if (typeof cl.disabled === 'boolean') {
            origClipDisabled.push({
              clip: cl,
              label: String(cl.name || cl.nodeId || 'Clip'),
              disabled: cl.disabled
            });
          }
        } catch (eDisRead) {}
      }
    }
  }

  var exportErr: Error | null = null;
  var renderedCount = 0;

  try {
    for (var tIdx = 0; tIdx < targets.length; tIdx++) {
      var target = targets[tIdx];
      var tTrackIndex = typeof target.trackIndex === 'number' ? target.trackIndex : -1;
      var wantIdMap: Record<string, boolean> = {};
      if (target.clipNodeIds && target.clipNodeIds.length) {
        for (var ni = 0; ni < target.clipNodeIds.length; ni++) {
          wantIdMap[String(target.clipNodeIds[ni])] = true;
        }
      }

      // Mute unrelated tracks, unmute target track
      for (var mi = 0; mi < trackLen; mi++) {
        var mTr = audioTracks[mi];
        if (!mTr || typeof mTr.setMute !== 'function') continue;
        try {
          mTr.setMute(mi === tTrackIndex ? 0 : 1);
        } catch (eMute) {}
      }

      // For selection scope, isolate only target clips on target track
      if (target.kind === 'selection' && tTrackIndex >= 0 && tTrackIndex < trackLen) {
        var sTr = audioTracks[tTrackIndex];
        if (sTr && sTr.clips && typeof sTr.clips.numItems === 'number') {
          for (var sci = 0; sci < sTr.clips.numItems; sci++) {
            var scl = sTr.clips[sci];
            if (!scl) continue;
            var sclId = String(scl.nodeId || '');
            var isTargetClip = wantIdMap[sclId] === true;
            try {
              if (typeof scl.disabled === 'boolean') {
                scl.disabled = !isTargetClip;
              }
            } catch (eDisSet) {}
          }
        }
      }

      var inSec = Number(target.startTicks) / ETIQUETTE_TICKS_PER_SEC;
      var outSec = Number(target.endTicks) / ETIQUETTE_TICKS_PER_SEC;
      if (!isFinite(inSec) || !isFinite(outSec) || outSec <= inSec) {
        throw new Error('Intervalo de tempo inv\u00e1lido para exporta\u00e7\u00e3o Etiquette.');
      }
      if (typeof seq.setInPoint === 'function') seq.setInPoint(inSec);
      if (typeof seq.setOutPoint === 'function') seq.setOutPoint(outSec);

      var outPath = String(target.wavPath || '');
      if (!outPath) {
        throw new Error('Caminho WAV de sa\u00edda inv\u00e1lido.');
      }
      etqEnsureParentDir(outPath);

      var outFile = new File(outPath);
      try {
        if (outFile.exists && typeof outFile.remove === 'function') {
          outFile.remove();
        }
      } catch (eRmOld) {}

      var okExport = false;
      if (typeof seq.exportAsMediaDirect === 'function') {
        var expRes = seq.exportAsMediaDirect(outPath, presetPath, 1);
        outFile = new File(outPath);
        okExport =
          expRes === 0 ||
          expRes === '0' ||
          expRes === true ||
          expRes === 'No Error' ||
          expRes === undefined ||
          (outFile.exists && Number(outFile.length || 0) > 44);
      } else if (typeof seq.exportDirect === 'function') {
        okExport = !!seq.exportDirect(outPath, presetPath, 1, 1);
        outFile = new File(outPath);
      } else {
        throw new Error('seq.exportAsMediaDirect indispon\u00edvel nesta vers\u00e3o do Premiere.');
      }

      if (!okExport || !outFile.exists || Number(outFile.length || 0) <= 44) {
        throw new Error('Falha ao exportar WAV tempor\u00e1rio para "' + String(target.label || 'Alvo') + '".');
      }
      renderedCount++;
    }
  } catch (eRun) {
    exportErr = eRun instanceof Error ? eRun : new Error(String(eRun));
  }

  // Always restore clip disabled state, track mutes, and sequence In/Out (no bare try/finally in ES3!)
  var notRestored: string[] = [];
  for (var rc = 0; rc < origClipDisabled.length; rc++) {
    var recC = origClipDisabled[rc];
    try {
      recC.clip.disabled = recC.disabled;
    } catch (eRecC) {
      notRestored.push('Clipe "' + recC.label + '"');
    }
  }

  for (var rt = 0; rt < origTrackMutes.length; rt++) {
    var recT = origTrackMutes[rt];
    try {
      if (typeof recT.track.setMute === 'function') {
        recT.track.setMute(recT.muted ? 1 : 0);
      }
    } catch (eRecT) {
      notRestored.push('Trilha "' + recT.name + '"');
    }
  }

  etqRestoreSeqInOut(seq, savedOrigIn, savedOrigOut);

  if (exportErr) {
    var suffix = notRestored.length > 0 ? ' (N\u00e3o restaurado: ' + notRestored.join(', ') + ')' : '';
    throw new Error(exportErr.message + suffix);
  }

  return {
    ok: true,
    renderedCount: renderedCount,
    notRestored: notRestored
  };
}

function etqSpansCollide(
  track: any,
  startTicks: number,
  endTicks: number,
): boolean {
  if (!track || !track.clips) return false;
  var n = typeof track.clips.numItems === 'number' ? track.clips.numItems : 0;
  for (var i = 0; i < n; i++) {
    var cl = track.clips[i];
    if (!cl) continue;
    var cs = etqTicksNum(cl.start);
    var ce = etqTicksNum(cl.end);
    if (startTicks + TRIM_TOLERANCE_TICKS < ce && cs + TRIM_TOLERANCE_TICKS < endTicks) {
      return true;
    }
  }
  return false;
}

export function placeEtiquetteLeveledAction(rawArg?: unknown): Record<string, unknown> {
  var opts = etqParseArgObj(rawArg);
  var proj = typeof app !== 'undefined' && app && app.project ? app.project : null;
  var seq = proj ? proj.activeSequence : null;
  if (!proj || !seq) {
    throw new Error('Nenhuma sequ\u00eancia ativa.');
  }

  var placements = opts.placements && opts.placements.length ? opts.placements : [];
  if (placements.length === 0) {
    throw new Error('Nenhum arquivo nivelado para posicionar na timeline.');
  }

  var mode = String(opts.mode || 'safe');
  var merge = String(opts.merge || 'separate');
  var explicitDestIndex =
    typeof opts.destIndex === 'number' && isFinite(opts.destIndex) ? opts.destIndex : null;
  var binName = String(opts.binName || ETIQUETTE_BIN_NAME);
  var audioTracks = seq.audioTracks;
  var trackLen = etqTrackCount(audioTracks);

  // Determine destination track index for safe or explicit track mode
  var destTrackIndex = -1;
  if (mode === 'track') {
    if (explicitDestIndex === null || explicitDestIndex < 0 || explicitDestIndex >= trackLen) {
      throw new Error('Trilha de destino inv\u00e1lida.');
    }
    var explicitTr = audioTracks[explicitDestIndex];
    if (explicitTr && typeof explicitTr.isLocked === 'function' && explicitTr.isLocked()) {
      throw new Error('A trilha de destino est\u00e1 bloqueada.');
    }
    destTrackIndex = explicitDestIndex;
  } else if (mode === 'safe') {
    // Prefer an existing unlocked 'Etiquette' track that has no collisions, else any collision-free unlocked track
    for (var pass = 0; pass < 2 && destTrackIndex < 0; pass++) {
      for (var ti = 0; ti < trackLen; ti++) {
        var tr = audioTracks[ti];
        if (!tr) continue;
        if (typeof tr.isLocked === 'function' && tr.isLocked()) continue;
        if (pass === 0 && String(tr.name || '') !== binName) continue;
        var collides = false;
        for (var pi = 0; pi < placements.length; pi++) {
          var p = placements[pi];
          if (etqSpansCollide(tr, Number(p.startTicks), Number(p.endTicks))) {
            collides = true;
            break;
          }
        }
        if (!collides) {
          destTrackIndex = ti;
          break;
        }
      }
    }

    if (destTrackIndex < 0) {
      var prevCount = trackLen;
      try {
        // Append 1 Standard (stereo-capable) audio track at the end without shifting existing indices
        ensureSequenceTracks(seq, 0, 1);
      } catch (eAdd) {}
      audioTracks = seq.audioTracks;
      trackLen = etqTrackCount(audioTracks);
      if (trackLen > prevCount) {
        destTrackIndex = trackLen - 1;
      }
    }
    if (destTrackIndex < 0 || destTrackIndex >= trackLen) {
      throw new Error('Falha ao criar trilha de destino para o Etiquette.');
    }
  }

  var etqBin = etqFindOrCreateBin(proj.rootItem, binName) || proj.rootItem;

  // Batch import unique paths not yet present in project
  var importList: string[] = [];
  var seenPath: Record<string, boolean> = {};
  for (var i = 0; i < placements.length; i++) {
    var outPath = String(placements[i].outPath || '');
    if (!outPath) continue;
    var norm = etqNormalizePath(outPath);
    if (!seenPath[norm]) {
      seenPath[norm] = true;
      if (!etqFindProjectItemByPath(proj.rootItem, outPath)) {
        var etqImportTarget = outPath;
        var etqMissing = false;
        try {
          if (typeof File !== 'undefined') {
            var ef = new File(outPath);
            if (!ef || !ef.exists) {
              etqMissing = true;
            } else if (ef.fsName) {
              etqImportTarget = String(ef.fsName);
            }
          }
        } catch (eEtqFile) {}
        if (!etqMissing) {
          importList.push(etqImportTarget);
        }
      }
    }
  }

  if (importList.length > 0 && typeof proj.importFiles === 'function') {
    proj.importFiles(importList, true, etqBin, false);
  }

  var placedCount = 0;
  var skippedForeignCount = 0;
  var notRestored: string[] = [];
  var updatedSpans: Array<Record<string, unknown>> = [];
  var lastDestTrackName = '';

  for (var si = 0; si < placements.length; si++) {
    var span = placements[si];
    var targetIdx = destTrackIndex;
    if (mode === 'replace') {
      targetIdx = typeof span.sourceTrackIndex === 'number' ? span.sourceTrackIndex : 0;
    }

    if (targetIdx < 0 || targetIdx >= trackLen) {
      updatedSpans.push({
        startTicks: String(span.startTicks),
        endTicks: String(span.endTicks),
        outPath: String(span.outPath || ''),
        trackIndex: targetIdx,
        sourceTrackIndex: span.sourceTrackIndex,
        replaced: false,
        skippedForeign: true
      });
      skippedForeignCount++;
      continue;
    }

    var targetTrack = audioTracks[targetIdx];
    lastDestTrackName = targetTrack && targetTrack.name ? String(targetTrack.name) : 'A' + String(targetIdx + 1);

    if (typeof targetTrack.isLocked === 'function' && targetTrack.isLocked()) {
      notRestored.push('Trilha "' + lastDestTrackName + '" bloqueada');
      updatedSpans.push({
        startTicks: String(span.startTicks),
        endTicks: String(span.endTicks),
        outPath: String(span.outPath || ''),
        trackIndex: targetIdx,
        sourceTrackIndex: span.sourceTrackIndex,
        replaced: false,
        skippedForeign: true
      });
      skippedForeignCount++;
      continue;
    }

    var startN = Number(span.startTicks);
    var endN = Number(span.endTicks);
    if (mode !== 'replace' && etqSpansCollide(targetTrack, startN, endN)) {
      updatedSpans.push({
        startTicks: String(span.startTicks),
        endTicks: String(span.endTicks),
        outPath: String(span.outPath || ''),
        trackIndex: targetIdx,
        sourceTrackIndex: span.sourceTrackIndex,
        replaced: false,
        skippedForeign: true
      });
      skippedForeignCount++;
      continue;
    }

    var projItem = etqFindProjectItemByPath(proj.rootItem, String(span.outPath || ''));
    if (!projItem) {
      throw new Error('Arquivo importado n\u00e3o encontrado no projeto: ' + String(span.outPath || ''));
    }

    var durTicks = Math.max(1, endN - startN);
    try {
      if (typeof projItem.clearInPoint === 'function') projItem.clearInPoint();
      if (typeof projItem.clearOutPoint === 'function') projItem.clearOutPoint();
    } catch (eClrTrim) {}
    try {
      if (typeof projItem.getOutPoint === 'function') {
        var mediaOutTk = etqTicksNum(projItem.getOutPoint(4));
        if (mediaOutTk > 0 && durTicks > mediaOutTk) {
          durTicks = Math.max(1, Math.floor(mediaOutTk));
        }
      }
    } catch (eMediaDur) {}
    var durTicksStr = String(Math.round(durTicks));
    try {
      if (typeof projItem.setInPoint === 'function') projItem.setInPoint('0', 4);
      if (typeof projItem.setOutPoint === 'function') projItem.setOutPoint(durTicksStr, 4);
    } catch (eTrim) {}

    if (typeof targetTrack.overwriteClip === 'function') {
      targetTrack.overwriteClip(projItem, String(span.startTicks));
    } else if (typeof targetTrack.insertClip === 'function') {
      targetTrack.insertClip(projItem, String(span.startTicks));
    }
    placedCount++;

    // Mute original source clips in safe mode only on verified placed spans
    if (mode === 'safe' && typeof span.sourceTrackIndex === 'number') {
      var srcTrack = audioTracks[span.sourceTrackIndex];
      if (srcTrack) {
        if (merge === 'separate' && etqTrackClipCount(srcTrack) > 0 && typeof srcTrack.setMute === 'function') {
          // Verify per-clip disabled first when exact span, else leave clean track mute when all spans replaced
          if (srcTrack.clips && typeof srcTrack.clips.numItems === 'number') {
            for (var sc = 0; sc < srcTrack.clips.numItems; sc++) {
              var sClip = srcTrack.clips[sc];
              if (!sClip) continue;
              var scS = etqTicksNum(sClip.start);
              var scE = etqTicksNum(sClip.end);
              if (startN - TRIM_TOLERANCE_TICKS <= scS && scE <= endN + TRIM_TOLERANCE_TICKS) {
                try {
                  sClip.disabled = true;
                } catch (eSrcDis) {}
              }
            }
          }
        }
      }
    }

    updatedSpans.push({
      startTicks: String(span.startTicks),
      endTicks: String(span.endTicks),
      outPath: String(span.outPath || ''),
      trackIndex: targetIdx,
      sourceTrackIndex: span.sourceTrackIndex,
      replaced: true,
      skippedForeign: false
    });
  }

  return {
    ok: true,
    placedCount: placedCount,
    skippedForeignCount: skippedForeignCount,
    destTrackIndex: destTrackIndex,
    destTrackName: lastDestTrackName || binName,
    placements: updatedSpans,
    notRestored: notRestored
  };
}
