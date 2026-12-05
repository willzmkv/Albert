import { jsonParse } from './jsonPolyfill';

declare var app: any;
declare var qe: any;
declare var Time: any;
declare var ProjectItemType: any;

export var HOST_TICKS_PER_SEC = 254016000000;

export function trimStr(val: unknown): string {
  return String(val == null ? '' : val).replace(/^\s+|\s+$/g, '');
}

export function isArrayVal(val: unknown): boolean {
  return Boolean(
    val &&
      typeof val === 'object' &&
      (Object.prototype.toString.call(val) === '[object Array]' ||
        typeof (val as any).length === 'number'),
  );
}

export function colLen(col: any): number {
  if (!col) return 0;
  if (typeof col.numItems === 'number') return col.numItems;
  if (typeof col.numTracks === 'number') return col.numTracks;
  if (typeof col.length === 'number') return col.length;
  return 0;
}

export function normalizePath(p: unknown): string {
  return String(p || '').replace(/\\/g, '/').toLowerCase();
}

export function pathBasename(p: string): string {
  var norm = String(p || '').replace(/\\/g, '/');
  var idx = norm.lastIndexOf('/');
  return idx >= 0 ? norm.substring(idx + 1) : norm;
}

export function parseArgObj(rawArg: unknown): { ok: boolean; obj: Record<string, any> } {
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

export function readTimeSecondsSafe(tObj: any): number | null {
  if (!tObj) return null;
  if (typeof tObj.seconds === 'number' && isFinite(tObj.seconds)) {
    return Number(tObj.seconds);
  }
  if (tObj.ticks != null && trimStr(tObj.ticks) !== '') {
    var tk = Number(tObj.ticks);
    if (isFinite(tk)) return tk / HOST_TICKS_PER_SEC;
  }
  return null;
}

export function readTimeTicksSafe(tObj: any): number | null {
  if (!tObj) return null;
  if (tObj.ticks != null && trimStr(tObj.ticks) !== '') {
    var tk = Number(tObj.ticks);
    if (isFinite(tk)) return tk;
  }
  var sec = readTimeSecondsSafe(tObj);
  if (sec !== null) return Math.round(sec * HOST_TICKS_PER_SEC);
  return null;
}

export function makeTimeSeconds(seconds: number): any {
  var safeSec = typeof seconds === 'number' && isFinite(seconds) ? seconds : 0;
  var t: any = typeof Time !== 'undefined' ? new Time() : { ticks: '0', seconds: 0 };
  t.seconds = safeSec;
  t.ticks = String(Math.round(safeSec * HOST_TICKS_PER_SEC));
  return t;
}

export function makeTimeTicks(ticksNum: number): any {
  var safeTicks = typeof ticksNum === 'number' && isFinite(ticksNum) ? Math.round(ticksNum) : 0;
  var t: any = typeof Time !== 'undefined' ? new Time() : { ticks: '0', seconds: 0 };
  t.seconds = safeTicks / HOST_TICKS_PER_SEC;
  t.ticks = String(safeTicks);
  return t;
}

export function enableQeSafe(): void {
  try {
    if (typeof app !== 'undefined' && app && typeof app.enableQE === 'function') {
      app.enableQE();
    }
  } catch (eQe) {}
}

export function resolveActiveQeSequence(explicitQeSeq?: any): any {
  if (explicitQeSeq) return explicitQeSeq;
  enableQeSafe();
  try {
    if (typeof qe !== 'undefined' && qe && qe.project && typeof qe.project.getActiveSequence === 'function') {
      return qe.project.getActiveSequence();
    }
  } catch (eQeSeq) {}
  return null;
}

export function getSeqDimensions(seq: any): { width: number; height: number } {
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

export function ensureSequenceTracks(seq: any, vNeeded: number, aNeeded: number): void {
  if (vNeeded <= 0 && aNeeded <= 0) return;
  var qeSeq = resolveActiveQeSequence();
  if (!qeSeq || typeof qeSeq.addTracks !== 'function') {
    var err: any = new Error('QE_UNAVAILABLE: Active QE sequence unavailable');
    err.code = 'QE_UNAVAILABLE';
    throw err;
  }
  var vCount = seq && seq.videoTracks ? colLen(seq.videoTracks) : 0;
  var aCount = seq && seq.audioTracks ? colLen(seq.audioTracks) : 0;
  qeSeq.addTracks(vNeeded, vCount, aNeeded, 1, aCount, 0, 0);
}

export function removeTempAudioTrackSafe(tempTrackIndex: number): void {
  try {
    var qeSeq = resolveActiveQeSequence();
    if (qeSeq && typeof qeSeq.removeAudioTrack === 'function') {
      qeSeq.removeAudioTrack(tempTrackIndex);
    }
  } catch (eRem) {}
}

export function removeTempVideoTrackSafe(tempTrackIndex: number): void {
  try {
    var qeSeq = resolveActiveQeSequence();
    if (qeSeq && typeof qeSeq.removeVideoTrack === 'function') {
      qeSeq.removeVideoTrack(tempTrackIndex);
    }
  } catch (eRemV) {}
}

export function isSameDomClip(a: any, b: any): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  var idA = a.nodeId ? String(a.nodeId) : '';
  var idB = b.nodeId ? String(b.nodeId) : '';
  if (idA && idB && idA === idB) return true;
  return false;
}

export function isSameProjectNode(a: any, b: any): boolean {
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

export function isBinProjectItem(item: any): boolean {
  if (!item) return false;
  var binVal =
    typeof ProjectItemType !== 'undefined' && ProjectItemType && ProjectItemType.BIN != null
      ? ProjectItemType.BIN
      : 2;
  if (item.type === binVal) return true;
  if (typeof item.getMediaPath !== 'function' && item.children) return true;
  return false;
}

export function isExplicitAlbertSyntheticName(name: string): boolean {
  return /^Albert (Adjustment|Solid)\s+(?:#[0-9a-f]{6}\s+)?\d+x\d+/i.test(trimStr(name));
}

export function getOrCreateBinChain(rootItem: any, names: string[]): any {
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

export function findFirstNonBinItem(node: any): any {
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

export function findProjectItemByPath(bin: any, targetPath: string): any {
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

export function findImportedClipInBin(
  bin: any,
  filePath: string,
  fileBaseName: string,
  nameHint: string,
  strictSyntheticNameHint?: boolean,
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
      var nested = findImportedClipInBin(ch, filePath, fileBaseName, nameHint, strictSyntheticNameHint);
      if (nested) return nested;
    } else {
      try {
        if (typeof ch.getMediaPath === 'function' && normalizePath(ch.getMediaPath()) === normTarget) {
          return ch;
        }
      } catch (eMp) {}
      if (nameHint && String(ch.name || '') === nameHint) {
        if (!strictSyntheticNameHint || isExplicitAlbertSyntheticName(nameHint)) {
          return ch;
        }
      }
    }
  }
  return null;
}

export function ensureBinItemWithProjectReuse(
  project: any,
  binSegments: string[],
  filePath: string,
  opts?: {
    searchProjectRoot?: boolean;
    allowBinFallback?: boolean;
    nameHint?: string;
    strictSyntheticNameHint?: boolean;
  },
): any {
  if (!project || !project.rootItem || !filePath) return null;
  var searchProjectRoot = Boolean(opts && opts.searchProjectRoot);
  var allowBinFallback = opts && opts.allowBinFallback !== undefined ? Boolean(opts.allowBinFallback) : true;
  var strictHint = Boolean(opts && opts.strictSyntheticNameHint);
  var hint = opts && opts.nameHint ? String(opts.nameHint) : '';

  if (searchProjectRoot) {
    var existingGlobal = findProjectItemByPath(project.rootItem, filePath);
    if (existingGlobal) return existingGlobal;
  }

  var targetBin = getOrCreateBinChain(project.rootItem, binSegments) || project.rootItem;
  var baseName = pathBasename(filePath);

  if (allowBinFallback) {
    var existingBinItem = findImportedClipInBin(targetBin, filePath, baseName, hint, strictHint);
    if (existingBinItem) return existingBinItem;
  } else {
    var existingByPathInBin = findProjectItemByPath(targetBin, filePath);
    if (existingByPathInBin) return existingByPathInBin;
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
    var afterMatch = findImportedClipInBin(targetBin, filePath, baseName, hint, strictHint);
    if (afterMatch) return afterMatch;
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
