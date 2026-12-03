import { computeTransitionStartSeconds, findFreeTracks, type ClipInterval } from './trackUtils';
import { jsonParse } from './jsonPolyfill';

declare var app: any;
declare var qe: any;
declare var Time: any;
declare var ProjectItemType: any;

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

function ensureTracks(sequence: any, vNeeded: number, aNeeded: number): void {
  if (vNeeded <= 0 && aNeeded <= 0) return;
  var qeSeq = qe.project.getActiveSequence();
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

export function insertMogrtAction(opts: {
  mogrtPath: string;
  withAudio?: boolean;
  asTransition?: boolean;
  cutOffsetSeconds?: number;
  durationSeconds?: number;
}): { ok: boolean; clipNodeId: string | null } {
  var seq = app.project ? app.project.activeSequence : null;
  if (!seq) throw new Error('Nenhuma sequência aberta no Premiere');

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
    } finally {
      var qeSeq = qe.project.getActiveSequence();
      if (qeSeq && qeSeq.removeAudioTrack) {
        qeSeq.removeAudioTrack(tempAIdx);
      }
    }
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
  if (!seq) throw new Error('Nenhuma sequência aberta no Premiere');

  var sel = seq.getSelection();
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
      if (tr.clips[c].nodeId === target.nodeId) {
        targetTrack = t;
        break;
      }
    }
  }

  var savedTexts: Record<string, string> = {};
  var savedColors: Record<string, number[]> = {};
  var mgt = target.getMGTComponent();
  for (var p = 0; p < mgt.properties.length; p++) {
    var prop = mgt.properties[p];
    if (opts.keepColors && isColorProp(prop)) {
      savedColors[prop.displayName] = prop.getColorValue();
    } else if (opts.keepTexts) {
      var rawVal = prop.getValue();
      if (isTextJsonString(rawVal)) {
        savedTexts[prop.displayName] = rawVal;
      }
    }
  }

  var savedMotionScale: number | null = null;
  if (opts.keepTransform && target.components) {
    for (var cm = 0; cm < target.components.numItems; cm++) {
      if (target.components[cm].matchName === 'AE.ADBE Motion') {
        savedMotionScale = target.components[cm].properties[1].getValue();
      }
    }
  }

  var startTicks = target.start.ticks;
  target.remove(false, false);

  var aTrack = 0;
  var withAudio = opts.withAudio !== false;
  var newClip: any = null;
  if (withAudio) {
    newClip = seq.importMGT(opts.mogrtPath, startTicks, targetTrack, aTrack);
  } else {
    var tempA = seq.audioTracks.numTracks;
    ensureTracks(seq, 0, 1);
    try {
      newClip = seq.importMGT(opts.mogrtPath, startTicks, targetTrack, tempA);
    } finally {
      var qeSeq = qe.project.getActiveSequence();
      if (qeSeq && qeSeq.removeAudioTrack) qeSeq.removeAudioTrack(tempA);
    }
  }

  if (!newClip) throw new Error('Falha ao importar MOGRT substituto');
  var newMgt = newClip.getMGTComponent();
  if (newMgt) {
    for (var np = 0; np < newMgt.properties.length; np++) {
      var nProp = newMgt.properties[np];
      if (opts.keepColors && savedColors[nProp.displayName] && isColorProp(nProp)) {
        var cArr = savedColors[nProp.displayName];
        nProp.setColorValue(1, cArr[1], cArr[2], cArr[3], true);
      } else if (opts.keepTexts && savedTexts[nProp.displayName]) {
        nProp.setValue(savedTexts[nProp.displayName], true);
      }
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

export function insertMediaAction(opts: {
  filePath: string;
  kind: 'video' | 'audio' | 'image';
}): { ok: boolean } {
  var project = app.project;
  var seq = project ? project.activeSequence : null;
  if (!project || !seq) throw new Error('Nenhuma sequência aberta no Premiere');

  var bin = getOrCreateAlbertBin(project);
  var item = findProjectItemByPath(bin, opts.filePath);
  if (!item) {
    var okImport = project.importFiles([opts.filePath], true, bin, false);
    if (!okImport) throw new Error('Falha ao importar mídia: ' + opts.filePath);
    item = findProjectItemByPath(bin, opts.filePath);
  }
  if (!item) throw new Error('Item importado não localizado na bin');

  var pos = seq.getPlayerPosition();
  var vIntervals = collectTrackIntervals(seq.videoTracks);
  var aIntervals = collectTrackIntervals(seq.audioTracks);
  var needVideo = opts.kind !== 'audio';
  var needAudio = opts.kind !== 'image';
  var free = findFreeTracks(vIntervals, aIntervals, pos.seconds, 5, needVideo, needAudio);
  ensureTracks(seq, free.neededVideoTracks, free.neededAudioTracks);

  var vTrack = needVideo ? free.videoTrackIndex : 0;
  var aTrack = needAudio ? free.audioTrackIndex : 0;
  var inserted = seq.insertClip(item, pos, vTrack, aTrack);
  if (!inserted) throw new Error('Falha ao inserir clipe na timeline');

  return { ok: true };
}

export function dropBricksMogrtAction(opts: {
  mogrtPath: string;
  withAudio?: boolean;
}): { ok: boolean } {
  var seq = app.project ? app.project.activeSequence : null;
  if (!seq) return { ok: false };

  var foundStartTicks: string | null = null;
  var foundVTrack = 0;
  var foundATrack = 0;

  for (var v = 0; v < seq.videoTracks.numTracks; v++) {
    var vTr = seq.videoTracks[v];
    for (var vc = 0; vc < vTr.clips.numItems; vc++) {
      var vClip = vTr.clips[vc];
      if (vClip.projectItem && /\.albertbricks$/i.test(vClip.projectItem.getMediaPath())) {
        foundStartTicks = vClip.start.ticks;
        foundVTrack = v;
        break;
      }
    }
    if (foundStartTicks !== null) break;
  }

  for (var a = 0; a < seq.audioTracks.numTracks; a++) {
    var aTr = seq.audioTracks[a];
    for (var ac = 0; ac < aTr.clips.numItems; ac++) {
      var aClip = aTr.clips[ac];
      if (aClip.projectItem && /\.albertbricks$/i.test(aClip.projectItem.getMediaPath())) {
        foundATrack = a;
        if (foundStartTicks === null) foundStartTicks = aClip.start.ticks;
        break;
      }
    }
  }

  if (foundStartTicks === null) {
    return { ok: false };
  }

  var prevVCount = seq.videoTracks.numTracks;
  var prevACount = seq.audioTracks.numTracks;
  qe.project.undo();

  var lostV = Math.max(0, prevVCount - seq.videoTracks.numTracks);
  var lostA = Math.max(0, prevACount - seq.audioTracks.numTracks);
  ensureTracks(seq, lostV, lostA);

  var clip = seq.importMGT(opts.mogrtPath, foundStartTicks, foundVTrack, foundATrack);
  if (!clip) throw new Error('Falha ao substituir .albertbricks por MOGRT');
  fixMogrtScale(clip);
  return { ok: true };
}
