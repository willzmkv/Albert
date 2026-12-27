import { computeTransitionStartSeconds, findFreeTracks, type ClipInterval } from './trackUtils';
import { jsonParse } from './jsonPolyfill';

declare var $: any;
declare var app: any;
declare var qe: any;
declare var Time: any;
declare var ProjectItemType: any;
declare var Folder: any;
declare var File: any;

function getTimeSecondsSafe(val: any): number {
  if (!val && val !== 0) return 0;
  if (typeof val === 'object' && typeof val.seconds === 'number' && isFinite(val.seconds)) {
    return val.seconds;
  }
  var num = Number(val);
  if (isFinite(num) && num > 0) return num / 254016000000;
  return 0;
}

function makeTimeSeconds(seconds: number): any {
  var t = new Time();
  t.seconds = seconds;
  return t;
}

function collectTrackIntervals(tracksObj: any): ClipInterval[][] {
  var result: ClipInterval[][] = [];
  for (var i = 0; i < tracksObj.numTracks; i++) {
    var tr = tracksObj[i];
    var list: ClipInterval[] = [];
    for (var c = 0; c < tr.clips.numItems; c++) {
      var clip = tr.clips[c];
      list.push({ start: clip.start.seconds, end: clip.end.seconds });
    }
    result.push(list);
  }
  return result;
}

function colLen(col: any): number {
  if (!col) return 0;
  if (typeof col.numItems === 'number') return col.numItems;
  if (typeof col.length === 'number') return col.length;
  return 0;
}

function enableQeSafe(): void {
  try {
    if (app && typeof app.enableQE === 'function') app.enableQE();
  } catch (e) {}
}

function ensureTracks(sequence: any, vNeeded: number, aNeeded: number): void {
  if (vNeeded <= 0 && aNeeded <= 0) return;
  enableQeSafe();
  var qeSeq = typeof qe !== 'undefined' && qe && qe.project ? qe.project.getActiveSequence() : null;
  if (!qeSeq) throw new Error('Active QE sequence unavailable');
  qeSeq.addTracks(vNeeded, sequence.videoTracks.numTracks, aNeeded, 1, sequence.audioTracks.numTracks, 0, 0);
}

function fixMogrtScale(clip: any): void {
  if (!clip || !clip.components) return;
  for (var i = 0; i < clip.components.numItems; i++) {
    var comp = clip.components[i];
    if (comp.matchName === 'AE.ADBE Motion') {
      var scaleProp = comp.properties[1];
      if (scaleProp && scaleProp.getValue() !== 100) {
        scaleProp.setValue(100, true);
      }
      break;
    }
  }
}

function getOrCreateAlbertBin(project: any): any {
  var root = project.rootItem;
  for (var i = 0; i < root.children.numItems; i++) {
    var ch = root.children[i];
    if (ch.type === ProjectItemType.BIN && ch.name === 'Albert Files') {
      return ch;
    }
  }
  return root.createBin('Albert Files');
}

function normalizePath(p: string): string {
  return String(p || '').replace(/\\/g, '/').toLowerCase();
}

function findProjectItemByPath(bin: any, targetPath: string): any {
  var norm = normalizePath(targetPath);
  for (var i = 0; i < bin.children.numItems; i++) {
    var ch = bin.children[i];
    if (ch.type === ProjectItemType.BIN) {
      var nested = findProjectItemByPath(ch, targetPath);
      if (nested) return nested;
    } else {
      try {
        if (normalizePath(ch.getMediaPath()) === norm) return ch;
      } catch (e) {}
    }
  }
  return null;
}

function isColorProp(prop: any): boolean {
  try {
    if (typeof prop.getValue() !== 'number') return false;
    prop.getColorValue();
    return true;
  } catch (e) {
    return false;
  }
}

function isTextJsonString(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  if (val.indexOf('textEditValue') < 0) return false;
  try {
    var obj = jsonParse(val) as Record<string, unknown>;
    return obj && typeof obj === 'object' && 'textEditValue' in obj;
  } catch (e) {
    return false;
  }
}

function removeTempAudioTrackSafe(tempTrackIndex: number): void {
  try {
    enableQeSafe();
    var qeSeq = typeof qe !== 'undefined' && qe && qe.project ? qe.project.getActiveSequence() : null;
    if (qeSeq && qeSeq.removeAudioTrack) {
      qeSeq.removeAudioTrack(tempTrackIndex);
    }
  } catch (eRem) {}
}

export function insertMogrtAction(opts: {
  mogrtPath: string;
  withAudio?: boolean;
  asTransition?: boolean;
  cutOffsetSeconds?: number;
  durationSeconds?: number;
}): { ok: boolean; clipNodeId: string | null } {
  var seq = app.project ? app.project.activeSequence : null;
  if (!seq) throw new Error('Nenhuma sequ\u00eancia aberta no Premiere');

  var withAudio = opts.withAudio !== false;
  var duration = opts.durationSeconds && opts.durationSeconds > 0 ? opts.durationSeconds : 4;
  var playhead = seq.getPlayerPosition();
  var cutOff = opts.cutOffsetSeconds != null ? opts.cutOffsetSeconds : duration / 2;
  var startSec = computeTransitionStartSeconds(playhead.seconds, cutOff, Boolean(opts.asTransition));
  var startTime = makeTimeSeconds(startSec);

  var vIntervals = collectTrackIntervals(seq.videoTracks);
  var aIntervals = collectTrackIntervals(seq.audioTracks);
  var free = findFreeTracks(vIntervals, aIntervals, startSec, duration, true, withAudio);
  ensureTracks(seq, free.neededVideoTracks, free.neededAudioTracks);

  var clip: any = null;
  if (withAudio) {
    clip = seq.importMGT(opts.mogrtPath, startTime.ticks, free.videoTrackIndex, free.audioTrackIndex);
  } else {
    var tempAIdx = seq.audioTracks.numTracks;
    ensureTracks(seq, 0, 1);
    try {
      clip = seq.importMGT(opts.mogrtPath, startTime.ticks, free.videoTrackIndex, tempAIdx);
    } catch (eImp) {
      removeTempAudioTrackSafe(tempAIdx);
      throw eImp;
    }
    removeTempAudioTrackSafe(tempAIdx);
  }

  if (!clip) throw new Error('Falha ao importar MOGRT: ' + opts.mogrtPath);
  fixMogrtScale(clip);
  try {
    seq.setSelection([clip]);
  } catch (e) {}

  return { ok: true, clipNodeId: clip.nodeId || null };
}

export function replaceSelectedMogrtAction(opts: {
  mogrtPath: string;
  withAudio?: boolean;
  keepTexts?: boolean;
  keepColors?: boolean;
  keepTransform?: boolean;
}): { ok: boolean } {
  var seq = app.project ? app.project.activeSequence : null;
  if (!seq) throw new Error('Nenhuma sequ\u00eancia aberta no Premiere');

  var rawMogrtPath =
    opts && opts.mogrtPath ? String(opts.mogrtPath).replace(/^\s+|\s+$/g, '') : '';
  if (!rawMogrtPath) {
    throw new Error('Caminho do MOGRT substituto n\u00e3o informado');
  }
  var importMogrtPath = rawMogrtPath;
  if (typeof File !== 'undefined') {
    var mogrtFile = new File(rawMogrtPath);
    if (!mogrtFile || !mogrtFile.exists) {
      throw new Error('MOGRT substituto n\u00e3o encontrado: ' + rawMogrtPath);
    }
    if (mogrtFile.fsName) {
      importMogrtPath = String(mogrtFile.fsName);
    }
  }

  var sel = seq.getSelection() || [];
  var target: any = null;
  var targetTrack = 0;

  for (var i = 0; i < sel.length; i++) {
    if (sel[i].getMGTComponent && sel[i].getMGTComponent() != null) {
      target = sel[i];
      break;
    }
  }
  if (!target) throw new Error('Selecione um MOGRT na timeline para substituir');

  for (var t = 0; t < seq.videoTracks.numTracks; t++) {
    var tr = seq.videoTracks[t];
    for (var c = 0; c < tr.clips.numItems; c++) {
      if (tr.clips[c] === target || (target.nodeId && tr.clips[c].nodeId === target.nodeId)) {
        targetTrack = t;
        break;
      }
    }
  }

  var savedTexts: Record<string, string> = {};
  var savedColors: Record<string, number[]> = {};
  var mgt = target.getMGTComponent();
  for (var p = 0; p < colLen(mgt.properties); p++) {
    try {
      var prop = mgt.properties[p];
      if (opts.keepColors && isColorProp(prop)) {
        savedColors[prop.displayName] = prop.getColorValue();
      } else if (opts.keepTexts) {
        var rawVal = prop.getValue();
        if (isTextJsonString(rawVal)) {
          savedTexts[prop.displayName] = rawVal;
        }
      }
    } catch (eProp) {}
  }

  var savedMotionScale: number | null = null;
  if (opts.keepTransform && target.components) {
    for (var cm = 0; cm < colLen(target.components); cm++) {
      if (target.components[cm].matchName === 'AE.ADBE Motion') {
        savedMotionScale = target.components[cm].properties[1].getValue();
      }
    }
  }

  var startTicks = target.start.ticks;
  var startSec = target.start ? Number(target.start.seconds) || 0 : 0;
  var durSec = target.end && target.start ? Math.max(0.1, Number(target.end.seconds) - startSec) : 4;

  var withAudio = opts.withAudio !== false;
  var baseAudioCount = seq.audioTracks ? seq.audioTracks.numTracks : 0;
  var addedAudioCount = 0;
  var targetAudioTrack = 0;
  if (withAudio) {
    var aIntervals = collectTrackIntervals(seq.audioTracks);
    var freeA = findFreeTracks([], aIntervals, startSec, durSec, false, true);
    addedAudioCount = freeA.neededAudioTracks;
    ensureTracks(seq, 0, addedAudioCount);
    targetAudioTrack = freeA.audioTrackIndex;
  } else {
    targetAudioTrack = baseAudioCount;
    addedAudioCount = 1;
    ensureTracks(seq, 0, 1);
  }

  function rollbackRemovedMogrt(): void {
    enableQeSafe();
    try {
      if (typeof qe !== 'undefined' && qe && qe.project && typeof qe.project.undo === 'function') {
        qe.project.undo();
      }
    } catch (eUndo) {}
    for (var aIdx = addedAudioCount - 1; aIdx >= 0; aIdx--) {
      removeTempAudioTrackSafe(baseAudioCount + aIdx);
    }
  }

  target.remove(false, false);

  var newClip: any = null;
  var importErr: any = null;
  try {
    newClip = seq.importMGT(importMogrtPath, startTicks, targetTrack, targetAudioTrack);
  } catch (eImp) {
    importErr = eImp;
  }
  if (importErr || !newClip) {
    rollbackRemovedMogrt();
    if (importErr) throw importErr;
    throw new Error('Falha ao importar MOGRT substituto');
  }
  if (!withAudio) {
    removeTempAudioTrackSafe(targetAudioTrack);
  }
  var newMgt = newClip.getMGTComponent();
  if (newMgt) {
    for (var np = 0; np < colLen(newMgt.properties); np++) {
      try {
        var nProp = newMgt.properties[np];
        if (opts.keepColors && savedColors[nProp.displayName] && isColorProp(nProp)) {
          var cArr = savedColors[nProp.displayName];
          nProp.setColorValue(cArr[0] != null ? cArr[0] : 255, cArr[1], cArr[2], cArr[3], true);
        } else if (opts.keepTexts && savedTexts[nProp.displayName]) {
          nProp.setValue(savedTexts[nProp.displayName], true);
        }
      } catch (eRestore) {}
    }
  }

  if (!opts.keepTransform || savedMotionScale === null) {
    fixMogrtScale(newClip);
  }
  try {
    seq.setSelection([newClip]);
  } catch (e) {}

  return { ok: true };
}

function audioClipIds(seq: any): Record<string, boolean> {
  var ids: Record<string, boolean> = {};
  for (var t = 0; t < seq.audioTracks.numTracks; t++) {
    var clips = seq.audioTracks[t].clips;
    for (var c = 0; c < clips.numItems; c++) ids[String(clips[c].nodeId)] = true;
  }
  return ids;
}

/** Inserting may also split clips of the user in two, so a new id alone does not make a clip ours. */
function removeInsertedAudio(seq: any, item: any, startTicks: string, before: Record<string, boolean>): void {
  for (var t = 0; t < seq.audioTracks.numTracks; t++) {
    var clips = seq.audioTracks[t].clips;
    for (var c = clips.numItems - 1; c >= 0; c--) {
      var clip = clips[c];
      if (before[String(clip.nodeId)] || String(clip.start.ticks) !== startTicks) continue;
      if (clip.projectItem && clip.projectItem.nodeId === item.nodeId) clip.remove(false, false);
    }
  }
}

/** Shows a file in the Source Monitor without adding it to the project. */
export function openInSourceMonitorAction(opts: { filePath: string }): { ok: boolean } {
  var file = new File(String(opts.filePath || ''));
  if (!file.exists) throw new Error('Arquivo n\u00e3o encontrado: ' + opts.filePath);
  if (!(app as any).sourceMonitor.openFilePath(String(file.fsName))) {
    throw new Error('O Premiere n\u00e3o abriu o arquivo no Source Monitor: ' + opts.filePath);
  }
  return { ok: true };
}

export function insertMediaAction(opts: {
  filePath: string;
  kind: 'video' | 'audio' | 'image';
  withAudio?: boolean;
}): { ok: boolean } {
  var project = app.project;
  var seq = project ? project.activeSequence : null;
  if (!project || !seq) throw new Error('Nenhuma sequ\u00eancia aberta no Premiere');

  var bin = getOrCreateAlbertBin(project);
  var item = findProjectItemByPath(bin, opts.filePath);
  if (!item) {
    var importTarget = String(opts.filePath || '');
    if (typeof File !== 'undefined') {
      var mediaFile = new File(importTarget);
      if (!mediaFile || !mediaFile.exists) {
        throw new Error('Arquivo n\u00e3o encontrado: ' + importTarget);
      }
      if (mediaFile.fsName) {
        importTarget = String(mediaFile.fsName);
      }
    }
    var okImport = project.importFiles([importTarget], true, bin, false);
    if (!okImport) throw new Error('Falha ao importar m\u00eddia: ' + importTarget);
    item = findProjectItemByPath(bin, opts.filePath) ||
      (importTarget !== opts.filePath ? findProjectItemByPath(bin, importTarget) : null);
  }
  if (!item) throw new Error('Item importado n\u00e3o localizado na bin');

  var pos = seq.getPlayerPosition();
  var vIntervals = collectTrackIntervals(seq.videoTracks);
  var aIntervals = collectTrackIntervals(seq.audioTracks);
  var needVideo = opts.kind !== 'audio';
  var needAudio = opts.kind !== 'image';
  var free = findFreeTracks(vIntervals, aIntervals, pos.seconds, 5, needVideo, needAudio);
  ensureTracks(seq, free.neededVideoTracks, free.neededAudioTracks);

  var vTrack = needVideo ? free.videoTrackIndex : 0;
  var aTrack = needAudio ? free.audioTrackIndex : 0;
  var silent = opts.kind === 'video' && opts.withAudio === false;
  var audioBefore = silent ? audioClipIds(seq) : {};
  var inserted = seq.insertClip(item, pos, vTrack, aTrack);
  if (!inserted) throw new Error('Falha ao inserir clipe na timeline');
  if (silent) {
    removeInsertedAudio(seq, item, String(pos.ticks), audioBefore);
    if (free.neededAudioTracks > 0) removeTempAudioTrackSafe(aTrack);
  }

  return { ok: true };
}

function safeClipMediaPath(clip: any): string {
  try {
    if (clip && clip.projectItem && typeof clip.projectItem.getMediaPath === 'function') {
      return String(clip.projectItem.getMediaPath() || '');
    }
  } catch (e) {}
  return '';
}

function findBricksClips(seq: any): Array<{ clip: any; trackIndex: number; startTicks: string; endTicks: string; isAudio: boolean }> {
  var hits: Array<{ clip: any; trackIndex: number; startTicks: string; endTicks: string; isAudio: boolean }> = [];
  if (seq.videoTracks) {
    for (var v = 0; v < seq.videoTracks.numTracks; v++) {
      var vTr = seq.videoTracks[v];
      for (var vc = 0; vc < vTr.clips.numItems; vc++) {
        var vClip = vTr.clips[vc];
        var mPath = safeClipMediaPath(vClip);
        if (/\.albertbricks$/i.test(mPath) || /\.albertbricks$/i.test(String(vClip.name || ''))) {
          hits.push({
            clip: vClip,
            trackIndex: v,
            startTicks: String(vClip.start.ticks),
            endTicks: String(vClip.end ? vClip.end.ticks : vClip.start.ticks),
            isAudio: false,
          });
        }
      }
    }
  }
  if (seq.audioTracks) {
    for (var a = 0; a < seq.audioTracks.numTracks; a++) {
      var aTr = seq.audioTracks[a];
      for (var ac = 0; ac < aTr.clips.numItems; ac++) {
        var aClip = aTr.clips[ac];
        var aPath = safeClipMediaPath(aClip);
        if (/\.albertbricks$/i.test(aPath) || /\.albertbricks$/i.test(String(aClip.name || ''))) {
          hits.push({
            clip: aClip,
            trackIndex: a,
            startTicks: String(aClip.start.ticks),
            endTicks: String(aClip.end ? aClip.end.ticks : aClip.start.ticks),
            isAudio: true,
          });
        }
      }
    }
  }
  return hits;
}

export function revertBricksDropAndLocateAnchor(seq: any): {
  hits: Array<{ clip: any; trackIndex: number; startTicks: string; endTicks: string; isAudio: boolean }>;
  foundVTrack: number;
  foundATrack: number;
  foundStartTicks: string;
  dropCenterTicks: number;
  hasVideoHit: boolean;
  hasAudioHit: boolean;
} | null {
  var hits = findBricksClips(seq);
  if (hits.length === 0) return null;

  var foundStartTicks: string = hits[0].startTicks;
  var foundEndTicks: string = hits[0].endTicks;
  var foundVTrack = 0;
  var foundATrack = 0;
  var hasVideoHit = false;
  var hasAudioHit = false;
  for (var h = 0; h < hits.length; h++) {
    if (!hits[h].isAudio) {
      foundVTrack = hits[h].trackIndex;
      foundStartTicks = hits[h].startTicks;
      foundEndTicks = hits[h].endTicks;
      hasVideoHit = true;
    } else {
      foundATrack = hits[h].trackIndex;
      if (!hasVideoHit) {
        foundStartTicks = hits[h].startTicks;
        foundEndTicks = hits[h].endTicks;
      }
      hasAudioHit = true;
    }
  }

  var prevVCount = seq.videoTracks ? seq.videoTracks.numTracks : 0;
  var prevACount = seq.audioTracks ? seq.audioTracks.numTracks : 0;
  enableQeSafe();
  try {
    if (typeof qe !== 'undefined' && qe && qe.project && qe.project.undo) {
      qe.project.undo();
    }
  } catch (eUndo) {}

  // Ensure no leftover .albertbricks placeholder remains if undo didn't clear it
  var leftover = findBricksClips(seq);
  for (var lf = leftover.length - 1; lf >= 0; lf--) {
    try {
      if (leftover[lf].clip && leftover[lf].clip.remove) {
        leftover[lf].clip.remove(false, false);
      }
    } catch (eRemClip) {}
  }

  var curV = seq.videoTracks ? seq.videoTracks.numTracks : 0;
  var curA = seq.audioTracks ? seq.audioTracks.numTracks : 0;
  var lostV = Math.max(0, prevVCount - curV);
  var lostA = Math.max(0, prevACount - curA);
  if (lostV > 0 || lostA > 0) {
    try {
      ensureTracks(seq, lostV, lostA);
    } catch (eTrk) {}
  }

  var dropCenterTicks = (Number(foundStartTicks) + Number(foundEndTicks)) / 2;
  return {
    hits: hits,
    foundVTrack: foundVTrack,
    foundATrack: foundATrack,
    foundStartTicks: foundStartTicks,
    dropCenterTicks: dropCenterTicks,
    hasVideoHit: hasVideoHit,
    hasAudioHit: hasAudioHit,
  };
}

/**
 * Lets the next file dragged into the timeline use every kind of track. Premiere takes the tracks from the item selected
 * in the Project panel, and each drop selects what it imported: after a sound, it refuses videos. Its own Media Browser
 * has the same problem. Selecting a sequence frees the tracks, and they stay free once nothing is selected.
 */
export function freeSourceTracksAction(): { ok: boolean } {
  var a = app as any;
  var seq = app.project ? app.project.activeSequence : null;
  if (!seq || !seq.projectItem || !a.getProjectViewIDs || !a.setProjectViewSelection) return { ok: false };
  var ids = a.getProjectViewIDs() || [];
  var done = false;
  for (var i = 0; i < ids.length; i++) {
    var project = a.getProjectFromViewID ? a.getProjectFromViewID(ids[i]) : null;
    if (project && project.documentID !== app.project.documentID) continue;
    if (a.setProjectViewSelection([seq.projectItem], ids[i])) done = true;
    a.setProjectViewSelection([], ids[i]);
  }
  return { ok: done };
}

export function dropBricksMogrtAction(opts: {
  mogrtPath: string;
  withAudio?: boolean;
}): { ok: boolean; clipNodeId?: string | null } {
  var seq = app.project ? app.project.activeSequence : null;
  if (!seq) return { ok: false, clipNodeId: null };

  var anchor = revertBricksDropAndLocateAnchor(seq);
  if (!anchor) {
    return { ok: false, clipNodeId: null };
  }

  var foundStartTicks = anchor.foundStartTicks;
  var foundVTrack = anchor.foundVTrack;
  var foundATrack = anchor.foundATrack;

  var clip: any = null;
  if (opts.withAudio !== false) {
    clip = seq.importMGT(opts.mogrtPath, foundStartTicks, foundVTrack, foundATrack);
  } else {
    var tempAIdx = seq.audioTracks.numTracks;
    var tempRemoved = false;
    try {
      ensureTracks(seq, 0, 1);
      clip = seq.importMGT(opts.mogrtPath, foundStartTicks, foundVTrack, tempAIdx);
    } catch (eImp) {
      removeTempAudioTrackSafe(tempAIdx);
      tempRemoved = true;
      clip = seq.importMGT(opts.mogrtPath, foundStartTicks, foundVTrack, foundATrack);
    }
    if (!tempRemoved) {
      removeTempAudioTrackSafe(tempAIdx);
    }
  }
  if (!clip) throw new Error('Falha ao substituir .albertbricks por MOGRT');
  fixMogrtScale(clip);
  try {
    seq.setSelection([clip]);
  } catch (eSel) {}
  return { ok: true, clipNodeId: clip.nodeId || null };
}

function findTimelineClipForPreview(seq: any, clipNodeId?: string): any {
  if (!seq) return null;
  if (clipNodeId && seq.videoTracks) {
    for (var v = 0; v < seq.videoTracks.numTracks; v++) {
      var tr = seq.videoTracks[v];
      for (var c = 0; c < tr.clips.numItems; c++) {
        if (String(tr.clips[c].nodeId || '') === clipNodeId) return tr.clips[c];
      }
    }
  }
  var sel = seq.getSelection ? seq.getSelection() || [] : [];
  for (var i = 0; i < sel.length; i++) {
    if (String(sel[i].mediaType || '').toLowerCase() !== 'audio') return sel[i];
  }
  return sel.length > 0 ? sel[0] : null;
}

function ensureFolderChain(targetFilePath: string): void {
  try {
    var f = new File(targetFilePath);
    if (f && f.parent && !f.parent.exists) {
      f.parent.create();
    }
  } catch (e) {}
}

function finalizeExportedPngTarget(expectedPath: string, altPngPath: string): boolean {
  try {
    var expectedFile = new File(expectedPath);
    if (expectedFile.exists && expectedFile.length > 0) {
      return true;
    }
    var doubledFile = new File(altPngPath);
    if (doubledFile.exists && doubledFile.length > 0) {
      try {
        if (expectedFile.exists) expectedFile.remove();
      } catch (eRm) {}
      if (doubledFile.copy(expectedPath)) {
        try {
          doubledFile.remove();
        } catch (eDel) {}
        return new File(expectedPath).exists;
      }
      return true;
    }
  } catch (eFile) {}
  return false;
}

function exportFrameAtCurrentCti(freshQeSeq: any, outputPath: string): boolean {
  var tc = freshQeSeq && freshQeSeq.CTI ? freshQeSeq.CTI.timecode : null;
  if (!tc) return false;
  var baseNoPng = String(outputPath).replace(/\.png$/i, '');
  try {
    freshQeSeq.exportFramePNG(tc, baseNoPng);
  } catch (e1) {}
  if (finalizeExportedPngTarget(outputPath, baseNoPng + '.png')) {
    return true;
  }
  try {
    freshQeSeq.exportFramePNG(tc, outputPath);
  } catch (e2) {}
  return finalizeExportedPngTarget(outputPath, outputPath + '.png');
}

function exportSequenceFramesAtTicks(
  seq: any,
  targetTicksList: string[],
  outputPaths: string[],
): string[] {
  enableQeSafe();
  var qeSeq = typeof qe !== 'undefined' && qe && qe.project ? qe.project.getActiveSequence() : null;
  if (!qeSeq || typeof qeSeq.exportFramePNG !== 'function') return [];

  var savedPos = seq.getPlayerPosition ? seq.getPlayerPosition() : null;
  var captured: string[] = [];
  for (var i = 0; i < targetTicksList.length && i < outputPaths.length; i++) {
    var outPath = outputPaths[i];
    ensureFolderChain(outPath);
    try {
      if (seq.setPlayerPosition) {
        seq.setPlayerPosition(targetTicksList[i]);
      }
      if (typeof $ !== 'undefined' && $ && typeof $.sleep === 'function') {
        $.sleep(45);
      }
      var freshQeSeq = qe.project.getActiveSequence();
      if (exportFrameAtCurrentCti(freshQeSeq, outPath)) {
        captured.push(outPath);
      }
    } catch (eStep) {}
  }
  try {
    if (savedPos && savedPos.ticks != null && seq.setPlayerPosition) {
      seq.setPlayerPosition(String(savedPos.ticks));
    }
  } catch (eRestore) {}
  return captured;
}

function exportSequenceFrameAtTicks(seq: any, targetTicksStr: string, outputPath: string): boolean {
  var res = exportSequenceFramesAtTicks(seq, [targetTicksStr], [outputPath]);
  return res.length > 0;
}

function removeTempVideoTrackSafe(tempTrackIndex: number): void {
  try {
    enableQeSafe();
    var qeSeq = typeof qe !== 'undefined' && qe && qe.project ? qe.project.getActiveSequence() : null;
    if (qeSeq && qeSeq.removeVideoTrack) {
      qeSeq.removeVideoTrack(tempTrackIndex);
    }
  } catch (eRemV) {}
}

function pickUnmutedFreeVideoTrack(
  seq: any,
  intervals: ClipInterval[][],
  startSec: number,
  durSec: number,
): { trackIndex: number; createdTrack: boolean } {
  var endSec = startSec + durSec;
  for (var v = 0; v < seq.videoTracks.numTracks; v++) {
    var tr = seq.videoTracks[v];
    var isMuted = false;
    try {
      isMuted = Boolean(tr && typeof tr.isMuted === 'function' && tr.isMuted());
    } catch (eMute) {}
    if (isMuted) continue;
    var list = v < intervals.length ? intervals[v] : [];
    var overlaps = false;
    for (var k = 0; k < list.length; k++) {
      if (list[k].start < endSec && list[k].end > startSec) {
        overlaps = true;
        break;
      }
    }
    if (!overlaps) return { trackIndex: v, createdTrack: false };
  }
  var newIdx = seq.videoTracks.numTracks;
  ensureTracks(seq, 1, 0);
  return { trackIndex: newIdx, createdTrack: true };
}

export function captureClipPreviewFrameAction(opts: {
  clipNodeId?: string;
  outputPath: string;
  sampleRatio?: number;
}): { ok: boolean; outputPath: string } {
  var seq = app.project ? app.project.activeSequence : null;
  if (!seq) return { ok: false, outputPath: opts.outputPath };
  var clip = findTimelineClipForPreview(seq, opts.clipNodeId);
  if (!clip) return { ok: false, outputPath: opts.outputPath };

  var startSec = clip.start ? Number(clip.start.seconds) || 0 : 0;
  var endSec = clip.end ? Number(clip.end.seconds) || startSec + 1 : startSec + 1;
  var ratio = opts.sampleRatio != null ? opts.sampleRatio : 0.45;
  if (ratio < 0.05) ratio = 0.05;
  if (ratio > 0.9) ratio = 0.9;
  var targetSec = startSec + Math.max(0.05, (endSec - startSec) * ratio);
  var tObj = makeTimeSeconds(targetSec);
  var ok = exportSequenceFrameAtTicks(seq, String(tObj.ticks), opts.outputPath);
  return { ok: ok, outputPath: opts.outputPath };
}

export function captureMogrtPreviewAction(opts: {
  mogrtPath: string;
  outputPath: string;
  durationSeconds?: number;
  sampleRatio?: number;
  outputPaths?: string[];
  sampleRatios?: number[];
}): { ok: boolean; outputPath: string; outputPaths: string[] } {
  var seq = app.project ? app.project.activeSequence : null;
  if (!seq) throw new Error('Nenhuma sequ\u00eancia aberta para capturar preview.');

  var dur = opts.durationSeconds && opts.durationSeconds > 0 ? opts.durationSeconds : 4;
  var endSec = getTimeSecondsSafe(seq.end);
  var insertSec = endSec + 2;
  var startTime = makeTimeSeconds(insertSec);

  var vIntervals = collectTrackIntervals(seq.videoTracks);
  var vPick = pickUnmutedFreeVideoTrack(seq, vIntervals, insertSec, dur);
  var vTrackIndex = vPick.trackIndex;
  var prevSel: any = null;
  try {
    prevSel = seq.getSelection ? seq.getSelection() : null;
  } catch (eSel) {}

  var tempAIdx = seq.audioTracks.numTracks;
  var tempAudioAdded = false;
  var tempClip: any = null;

  function cleanupCaptureState(): void {
    try {
      if (tempClip && tempClip.remove) tempClip.remove(false, false);
    } catch (eRm) {}
    if (tempAudioAdded) {
      removeTempAudioTrackSafe(tempAIdx);
      tempAudioAdded = false;
    }
    if (vPick.createdTrack) {
      removeTempVideoTrackSafe(vTrackIndex);
    }
    try {
      if (prevSel && prevSel.length > 0 && seq.setSelection) seq.setSelection(prevSel);
    } catch (eRestoreSel) {}
  }

  try {
    ensureTracks(seq, 0, 1);
    tempAudioAdded = true;
    tempClip = seq.importMGT(opts.mogrtPath, startTime.ticks, vTrackIndex, tempAIdx);
    removeTempAudioTrackSafe(tempAIdx);
    tempAudioAdded = false;

    if (!tempClip) {
      throw new Error('Falha ao importar MOGRT temporariamente para preview.');
    }

    fixMogrtScale(tempClip);

    var cStartSec = tempClip.start ? Number(tempClip.start.seconds) || insertSec : insertSec;
    var cEndSec = tempClip.end ? Number(tempClip.end.seconds) || cStartSec + dur : cStartSec + dur;
    var spanSec = Math.max(0.2, cEndSec - cStartSec);

    var ratios: number[] =
      opts.sampleRatios && opts.sampleRatios.length > 0
        ? opts.sampleRatios
        : [opts.sampleRatio != null ? opts.sampleRatio : 0.45];
    var targets: string[] =
      opts.outputPaths && opts.outputPaths.length === ratios.length
        ? opts.outputPaths
        : [opts.outputPath];

    var ticksList: string[] = [];
    for (var idx = 0; idx < ratios.length; idx++) {
      var r = ratios[idx];
      if (r < 0.05) r = 0.05;
      if (r > 0.92) r = 0.92;
      var tObj = makeTimeSeconds(cStartSec + Math.max(0.05, spanSec * r));
      ticksList.push(String(tObj.ticks));
    }

    var capturedPaths = exportSequenceFramesAtTicks(seq, ticksList, targets);
    cleanupCaptureState();

    return {
      ok: capturedPaths.length > 0,
      outputPath: capturedPaths.length > 0 ? capturedPaths[0] : opts.outputPath,
      outputPaths: capturedPaths,
    };
  } catch (eCap) {
    cleanupCaptureState();
    throw eCap;
  }
}
