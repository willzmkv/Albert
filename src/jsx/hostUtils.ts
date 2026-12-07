import { jsonParse } from './jsonPolyfill';

declare var app: any;
declare var qe: any;
declare var Time: any;
declare var File: any;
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

export interface EnsureBinItemOptions {
  searchProjectRoot?: boolean;
  allowBinFallback?: boolean;
  nameHint?: string;
  strictSyntheticNameHint?: boolean;
  expectedMediaPath?: string;
  expectedSyntheticKind?: string;
  expectedIsAdjustmentLayer?: boolean;
  expectedWidth?: number;
  expectedHeight?: number;
  expectedColorHex?: string;
  errorOut?: { code?: string; message?: string };
}

interface SyntheticRegistryEntry {
  pathKey: string;
  item: any;
  kind: string;
  width: number;
  height: number;
  colorHex: string;
  mediaPathKey: string;
  isAdjustmentLayer?: boolean;
  importFailed?: boolean;
}

var syntheticPrprojRegistry: Record<string, SyntheticRegistryEntry> = {};
var syntheticItemMetaEntries: SyntheticRegistryEntry[] = [];

export function fileExistsAtPath(filePath: string): { exists: boolean; fsPath: string } {
  var raw = String(filePath || '');
  if (!raw) return { exists: false, fsPath: '' };
  try {
    if (typeof File !== 'undefined') {
      var f = new File(raw);
      var fsPath = f && f.fsName ? String(f.fsName) : raw;
      if (f && !f.exists) {
        return { exists: false, fsPath: fsPath };
      }
      return { exists: true, fsPath: fsPath };
    }
  } catch (eFile) {}
  return { exists: true, fsPath: raw };
}

function normalizeColorToken(val: any): string {
  var s = String(val || '').replace(/^\s+|\s+$/g, '');
  if (!s) return '';
  if (s.charAt(0) === '#') s = s.slice(1);
  if (/^[0-9a-fA-F]{6}$/.test(s)) {
    return '#' + s.toLowerCase();
  }
  return '';
}

function parseSyntheticMetaExpectation(
  filePath: string,
  opts?: EnsureBinItemOptions,
): {
  kind: string;
  width: number;
  height: number;
  colorHex: string;
  mediaPathKey: string;
  isAegraphic: boolean;
  isAdjustmentLayer?: boolean;
} {
  var base = pathBasename(filePath || '');
  var isPrprojTarget = /\.prproj$/i.test(filePath || '') || Boolean(opts && opts.expectedSyntheticKind);
  var hasAegToken = isPrprojTarget && /-aeg[0-9a-f]{8,}/i.test(base);
  var kind = opts && opts.expectedSyntheticKind ? String(opts.expectedSyntheticKind).toLowerCase() : '';
  if (!kind && isPrprojTarget) {
    if (/^aegraphic-/i.test(base) || /-ae(?:\.prproj)?$/i.test(base) || hasAegToken) kind = 'aegraphic';
    else if (/^adj/i.test(base) || /-adj(?:\.prproj)?$/i.test(base)) kind = 'adjustment';
    else if (/^solid-/i.test(base)) kind = 'solid';
  }
  var width = opts && typeof opts.expectedWidth === 'number' && opts.expectedWidth > 0
    ? Math.round(opts.expectedWidth)
    : 0;
  var height = opts && typeof opts.expectedHeight === 'number' && opts.expectedHeight > 0
    ? Math.round(opts.expectedHeight)
    : 0;
  if (width <= 0 || height <= 0) {
    var dimM = /(\d{2,5})\s*[xX]\s*(\d{2,5})/.exec(base);
    if (dimM) {
      var pw = parseInt(dimM[1], 10);
      var ph = parseInt(dimM[2], 10);
      if (!isNaN(pw) && !isNaN(ph) && pw > 0 && ph > 0) {
        width = pw;
        height = ph;
      }
    }
  }
  var colorHex = normalizeColorToken(opts && opts.expectedColorHex ? opts.expectedColorHex : '');
  if (!colorHex && (kind === 'solid' || (isPrprojTarget && /^solid-/i.test(base)))) {
    var colM = /-([0-9a-fA-F]{6})(?:[-.]|$)/.exec(base);
    if (colM) colorHex = '#' + colM[1].toLowerCase();
  }
  var mediaPathKey = opts && opts.expectedMediaPath ? normalizePath(String(opts.expectedMediaPath)) : '';
  var isAegraphic =
    kind === 'aegraphic' ||
    hasAegToken ||
    (Boolean(mediaPathKey) && /\.aegraphic$/i.test(mediaPathKey));
  var isAdjustmentLayer: boolean | undefined = undefined;
  if (opts && typeof opts.expectedIsAdjustmentLayer === 'boolean') {
    isAdjustmentLayer = opts.expectedIsAdjustmentLayer;
  } else if (isPrprojTarget && /-adj1(?=\.prproj$|-|$)/i.test(base)) {
    isAdjustmentLayer = true;
  } else if (isPrprojTarget && /-adj0(?=\.prproj$|-|$)/i.test(base)) {
    isAdjustmentLayer = false;
  } else if (kind === 'adjustment') {
    isAdjustmentLayer = true;
  } else if (kind === 'solid') {
    isAdjustmentLayer = false;
  }
  return {
    kind: kind,
    width: width,
    height: height,
    colorHex: colorHex,
    mediaPathKey: mediaPathKey,
    isAegraphic: isAegraphic,
    isAdjustmentLayer: isAdjustmentLayer
  };
}

function isGenericSyntheticItemName(name: string): boolean {
  var low = String(name || '').replace(/^\s+|\s+$/g, '').toLowerCase();
  return (
    low === 'adjustment layer' ||
    low === 'camada de ajuste' ||
    low === 'color matte' ||
    low === 'matte de cor' ||
    low === 'black video' ||
    low === 'v\u00eddeo preto' ||
    low === 'video preto' ||
    low === 'solid' ||
    low === 's\u00f3lido' ||
    low === 'solido'
  );
}

function isProjectNodePresent(root: any, target: any, depth?: number): boolean {
  if (!root || !target) return false;
  var curDepth = typeof depth === 'number' ? depth : 0;
  if (curDepth > 24) return false;
  if (isSameProjectNode(root, target)) return true;
  if (!root.children) return false;
  var count = colLen(root.children);
  for (var i = 0; i < count; i++) {
    if (isProjectNodePresent(root.children[i], target, curDepth + 1)) {
      return true;
    }
  }
  return false;
}

function findSyntheticMetaForItem(item: any): SyntheticRegistryEntry | null {
  if (!item) return null;
  for (var i = syntheticItemMetaEntries.length - 1; i >= 0; i--) {
    var entry = syntheticItemMetaEntries[i];
    if (entry && entry.item && isSameProjectNode(entry.item, item)) {
      return entry;
    }
  }
  return null;
}

function recordSyntheticItemMeta(
  filePath: string,
  item: any,
  opts?: EnsureBinItemOptions,
): void {
  if (!item || !filePath) return;
  if (!/\.prproj$/i.test(filePath) && !(opts && opts.expectedSyntheticKind)) return;
  var normPath = normalizePath(filePath);
  if (!normPath) return;
  var exp = parseSyntheticMetaExpectation(filePath, opts);
  var rec: SyntheticRegistryEntry = {
    pathKey: normPath,
    item: item,
    kind: exp.kind,
    width: exp.width,
    height: exp.height,
    colorHex: exp.colorHex,
    mediaPathKey: exp.mediaPathKey
  };
  if (typeof exp.isAdjustmentLayer === 'boolean') {
    rec.isAdjustmentLayer = exp.isAdjustmentLayer;
  }
  syntheticPrprojRegistry[normPath] = rec;
  var replaced = false;
  for (var i = syntheticItemMetaEntries.length - 1; i >= 0; i--) {
    if (isSameProjectNode(syntheticItemMetaEntries[i].item, item)) {
      syntheticItemMetaEntries[i] = rec;
      replaced = true;
      break;
    }
  }
  if (!replaced) {
    syntheticItemMetaEntries.push(rec);
    if (syntheticItemMetaEntries.length > 200) {
      syntheticItemMetaEntries.shift();
    }
  }
}

export function markSyntheticItemNonAdjustment(item: any, filePath?: string): void {
  var normFilePath = filePath ? normalizePath(filePath) : '';
  if (item) {
    var foundMeta = false;
    for (var i = syntheticItemMetaEntries.length - 1; i >= 0; i--) {
      var entry = syntheticItemMetaEntries[i];
      if (entry && entry.item && isSameProjectNode(entry.item, item)) {
        entry.isAdjustmentLayer = false;
        if (entry.kind === 'adjustment') entry.kind = 'aegraphic';
        foundMeta = true;
      }
    }
    for (var regKey in syntheticPrprojRegistry) {
      if (!Object.prototype.hasOwnProperty.call(syntheticPrprojRegistry, regKey)) continue;
      var regEntry = syntheticPrprojRegistry[regKey];
      if (regEntry && regEntry.item && isSameProjectNode(regEntry.item, item)) {
        regEntry.isAdjustmentLayer = false;
        if (regEntry.kind === 'adjustment') regEntry.kind = 'aegraphic';
        foundMeta = true;
      }
    }
    if (!foundMeta) {
      var mp = '';
      try {
        if (typeof item.getMediaPath === 'function') {
          mp = String(item.getMediaPath() || '');
        }
      } catch (eMp) {}
      syntheticItemMetaEntries.push({
        pathKey: normFilePath,
        item: item,
        kind: /\.aegraphic$/i.test(mp) ? 'aegraphic' : '',
        width: 0,
        height: 0,
        colorHex: '',
        mediaPathKey: mp ? normalizePath(mp) : '',
        isAdjustmentLayer: false
      });
      if (syntheticItemMetaEntries.length > 200) {
        syntheticItemMetaEntries.shift();
      }
    }
    if (normFilePath && /\.prproj$/i.test(normFilePath)) {
      if (Object.prototype.hasOwnProperty.call(syntheticPrprojRegistry, normFilePath)) {
        var existingReg = syntheticPrprojRegistry[normFilePath];
        if (existingReg) {
          existingReg.isAdjustmentLayer = false;
          if (existingReg.kind === 'adjustment') existingReg.kind = 'aegraphic';
        }
      } else {
        syntheticPrprojRegistry[normFilePath] = {
          pathKey: normFilePath,
          item: item,
          kind: 'aegraphic',
          width: 0,
          height: 0,
          colorHex: '',
          mediaPathKey: '',
          isAdjustmentLayer: false
        };
      }
    }
    return;
  }

  if (normFilePath && /\.prproj$/i.test(normFilePath)) {
    syntheticPrprojRegistry[normFilePath] = {
      pathKey: normFilePath,
      item: null,
      kind: 'aegraphic',
      width: 0,
      height: 0,
      colorHex: '',
      mediaPathKey: '',
      isAdjustmentLayer: false,
      importFailed: true
    };
  }
}

export function hasConfirmedNonAdjustmentSynthPath(project: any, filePath: string): boolean {
  if (!project || !project.rootItem || !filePath) return false;
  var normTarget = normalizePath(filePath);
  if (!normTarget || !Object.prototype.hasOwnProperty.call(syntheticPrprojRegistry, normTarget)) {
    return false;
  }
  var reg = syntheticPrprojRegistry[normTarget];
  if (!reg) return false;
  if (reg.importFailed === true && reg.isAdjustmentLayer === false) {
    return true;
  }
  if (!reg.item) return false;
  if (!isProjectNodePresent(project.rootItem, reg.item)) {
    delete syntheticPrprojRegistry[normTarget];
    return false;
  }
  return reg.isAdjustmentLayer === false;
}

function readCandidateAdjustmentFlag(cand: any): boolean | null {
  if (!cand) return null;
  if (typeof cand.isAdjustmentLayer === 'boolean') {
    return cand.isAdjustmentLayer;
  }
  try {
    if (typeof cand.isAdjustmentLayer === 'function') {
      var res = cand.isAdjustmentLayer();
      if (typeof res === 'boolean') return res;
    }
  } catch (eAdj) {}
  return null;
}

function parseCandidateDimensions(cand: any): { width: number; height: number } | null {
  if (!cand) return null;
  var candName = String(cand.name || '');
  var nameM = /(\d{3,5})\s*[xX\u00d7]\s*(\d{3,5})/.exec(candName);
  if (nameM) {
    var nw = parseInt(nameM[1], 10);
    var nh = parseInt(nameM[2], 10);
    if (!isNaN(nw) && !isNaN(nh) && nw > 0 && nh > 0) {
      return { width: nw, height: nh };
    }
  }
  try {
    if (typeof cand.getProjectMetadata === 'function') {
      var metaXml = String(cand.getProjectMetadata() || '');
      if (metaXml) {
        var videoInfoM =
          /<[^>]*Column\.Intrinsic\.VideoInfo[^>]*>[^<]*?(\d{3,5})\s*[xX\u00d7]\s*(\d{3,5})/i.exec(metaXml) ||
          /<[^>]*VideoInfo[^>]*>[^<]*?(\d{3,5})\s*[xX\u00d7]\s*(\d{3,5})/i.exec(metaXml) ||
          /Column\.Intrinsic\.VideoInfo[^0-9]{0,40}(\d{3,5})\s*[xX\u00d7]\s*(\d{3,5})/i.exec(metaXml);
        var metaM = videoInfoM || /(\d{3,5})\s*[xX\u00d7]\s*(\d{3,5})/.exec(metaXml);
        if (metaM) {
          var mw = parseInt(metaM[1], 10);
          var mh = parseInt(metaM[2], 10);
          if (!isNaN(mw) && !isNaN(mh) && mw > 0 && mh > 0) {
            return { width: mw, height: mh };
          }
        }
      }
    }
  } catch (eMeta) {}
  return null;
}

function readCandidateProjectMetadataSafe(cand: any): string {
  if (!cand) return '';
  try {
    if (typeof cand.getProjectMetadata === 'function') {
      return String(cand.getProjectMetadata() || '');
    }
  } catch (eMd) {}
  return '';
}

function isBlackVideoLiteralName(name: string): boolean {
  var low = String(name || '').replace(/^\s+|\s+$/g, '').toLowerCase();
  return (
    low === 'black video' ||
    low === 'v\u00eddeo preto' ||
    low === 'video preto' ||
    low === 'schwarzvideo' ||
    low === 'vid\u00e9o noir' ||
    low === 'v\u00eddeo negro' ||
    low === 'video nero'
  );
}

function isSyntheticCandidateCompatible(
  cand: any,
  filePath: string,
  opts?: EnsureBinItemOptions,
  fromFreshImport?: boolean,
): boolean {
  if (!cand) return false;
  var isPrprojTarget = /\.prproj$/i.test(filePath) || Boolean(opts && opts.expectedSyntheticKind);
  var normTarget = normalizePath(filePath);
  var exp = parseSyntheticMetaExpectation(filePath, opts);
  var normExpectedMedia = exp.mediaPathKey;

  var mp = '';
  try {
    if (typeof cand.getMediaPath === 'function') {
      mp = String(cand.getMediaPath() || '');
    }
  } catch (eMp) {}
  var normMp = mp ? normalizePath(mp) : '';

  var candIsAdj = readCandidateAdjustmentFlag(cand);
  var expExplicitNonAdj = exp.isAdjustmentLayer === false || exp.kind === 'solid';
  if (candIsAdj === true && expExplicitNonAdj) {
    return false;
  }

  if (!isPrprojTarget) {
    if (normExpectedMedia && normMp && normMp !== normTarget && normMp !== normExpectedMedia) {
      return false;
    }
    return true;
  }

  var trackedMeta = findSyntheticMetaForItem(cand);
  if (trackedMeta) {
    if (trackedMeta.pathKey && trackedMeta.pathKey !== normTarget) {
      var sameUnderlyingMedia = Boolean(
        normExpectedMedia &&
        trackedMeta.mediaPathKey &&
        trackedMeta.mediaPathKey === normExpectedMedia &&
        (!exp.kind || !trackedMeta.kind || exp.kind === trackedMeta.kind) &&
        (typeof exp.isAdjustmentLayer !== 'boolean' ||
          trackedMeta.isAdjustmentLayer === exp.isAdjustmentLayer)
      );
      if (!sameUnderlyingMedia) {
        return false;
      }
    }
    if (exp.kind && trackedMeta.kind && trackedMeta.kind !== exp.kind) {
      return false;
    }
    if (typeof exp.isAdjustmentLayer === 'boolean' && typeof trackedMeta.isAdjustmentLayer === 'boolean') {
      if (trackedMeta.isAdjustmentLayer !== exp.isAdjustmentLayer) {
        return false;
      }
    }
    if (exp.width > 0 && exp.height > 0 && trackedMeta.width > 0 && trackedMeta.height > 0) {
      if (trackedMeta.width !== exp.width || trackedMeta.height !== exp.height) {
        return false;
      }
    }
    if (exp.colorHex && trackedMeta.colorHex && trackedMeta.colorHex !== exp.colorHex) {
      return false;
    }
  }

  var isAeCandidate = Boolean(
    exp.kind === 'aegraphic' ||
    exp.isAegraphic ||
    normExpectedMedia ||
    (normMp && /\.aegraphic$/i.test(normMp))
  );
  if (
    !fromFreshImport &&
    exp.isAdjustmentLayer === true &&
    candIsAdj !== true &&
    isAeCandidate
  ) {
    if (!trackedMeta || trackedMeta.isAdjustmentLayer !== true) {
      return false;
    }
  }

  var candName = String(cand.name || '');
  var candMetaXml = '';
  var isBlackVideoName = isBlackVideoLiteralName(candName);
  var isGenericSynName = isGenericSyntheticItemName(candName);

  if (exp.kind === 'aegraphic' || exp.isAegraphic || normExpectedMedia) {
    if (mp === '1112293707' || mp === '1129270354') {
      return false;
    }
    if (!normMp) {
      return false;
    }
    if (isBlackVideoName || isGenericSynName) {
      return false;
    }
    candMetaXml = readCandidateProjectMetadataSafe(cand);
    if (
      candMetaXml &&
      /black\s*video/i.test(candMetaXml) &&
      !/\.aegraphic/i.test(candMetaXml)
    ) {
      return false;
    }
    if (normMp !== normTarget && (!normExpectedMedia || normMp !== normExpectedMedia)) {
      return false;
    }
  } else if (mp === '1112293707' || (!normMp && exp.kind === 'adjustment')) {
    if (exp.kind === 'solid') return false;
    if (isBlackVideoName) {
      return false;
    }
    var matchesTrackedAdj = Boolean(trackedMeta && trackedMeta.isAdjustmentLayer === true);
    var matchesNameHint = Boolean(opts && opts.nameHint && candName === String(opts.nameHint));
    var matchesExplicitAlbert = isExplicitAlbertSyntheticName(candName);
    var allowAdjReuseWithBlackMeta = Boolean(
      exp.kind === 'adjustment' &&
      (matchesTrackedAdj || matchesNameHint || matchesExplicitAlbert || fromFreshImport === true)
    );
    if (!allowAdjReuseWithBlackMeta) {
      candMetaXml = readCandidateProjectMetadataSafe(cand);
      if (
        candMetaXml &&
        /black\s*video/i.test(candMetaXml) &&
        !/adjustment\s*layer/i.test(candMetaXml)
      ) {
        return false;
      }
      if (!normMp) {
        return false;
      }
    }
  } else if (mp === '1129270354') {
    if (exp.kind === 'adjustment') return false;
  } else if (normMp) {
    if (normMp !== normTarget) {
      return false;
    }
  } else if (!fromFreshImport && (exp.kind === 'adjustment' || exp.kind === 'solid')) {
    return false;
  }

  if (exp.width > 0 && exp.height > 0) {
    var dims = parseCandidateDimensions(cand);
    if (dims && (dims.width !== exp.width || dims.height !== exp.height)) {
      return false;
    }
  }

  if (exp.colorHex) {
    var nameHexM = /#([0-9a-fA-F]{6})/.exec(candName);
    if (nameHexM) {
      var candHex = '#' + nameHexM[1].toLowerCase();
      if (candHex !== exp.colorHex) {
        return false;
      }
    }
  }

  return true;
}

function findFirstCompatibleNonBinItem(
  node: any,
  filePath: string,
  opts?: EnsureBinItemOptions,
  fromFreshImport?: boolean,
): any {
  if (!node) return null;
  if (!isBinProjectItem(node)) {
    return isSyntheticCandidateCompatible(node, filePath, opts, fromFreshImport) ? node : null;
  }
  if (!node.children) return null;
  var count = colLen(node.children);
  for (var i = 0; i < count; i++) {
    var found = findFirstCompatibleNonBinItem(node.children[i], filePath, opts, fromFreshImport);
    if (found) return found;
  }
  return null;
}

function collectProjectTreeNodes(root: any, out: any[], excludeNode?: any, depth?: number): void {
  if (!root || !root.children) return;
  var curDepth = typeof depth === 'number' ? depth : 0;
  if (curDepth > 24) return;
  var count = colLen(root.children);
  for (var i = 0; i < count; i++) {
    var ch = root.children[i];
    if (!ch) continue;
    if (excludeNode && isSameProjectNode(ch, excludeNode)) continue;
    out.push(ch);
    if (ch.children && isBinProjectItem(ch)) {
      collectProjectTreeNodes(ch, out, excludeNode, curDepth + 1);
    }
  }
}

function wasNodeInSnapshot(snapshot: any[], node: any): boolean {
  for (var i = 0; i < snapshot.length; i++) {
    if (isSameProjectNode(snapshot[i], node)) {
      return true;
    }
  }
  return false;
}

function resolveFreshImportCandidate(
  cand: any,
  filePath: string,
  opts: EnsureBinItemOptions | undefined,
  expMeta: ReturnType<typeof parseSyntheticMetaExpectation>,
  normTarget: string,
  hint: string,
): any {
  var foundCompatNew = findFirstCompatibleNonBinItem(cand, filePath, opts, true);
  if (foundCompatNew) {
    return foundCompatNew;
  }
  var foundNew = findFirstNonBinItem(cand);
  if (foundNew && isSyntheticCandidateCompatible(foundNew, filePath, opts, true)) {
    return foundNew;
  }
  if (!foundNew) return null;

  var freshCandAdj = readCandidateAdjustmentFlag(foundNew);
  var freshRejectedAsTrueAdj = Boolean(
    freshCandAdj === true && (expMeta.isAdjustmentLayer === false || expMeta.kind === 'solid')
  );
  if (freshRejectedAsTrueAdj) return null;

  var freshMp = '';
  try {
    if (typeof foundNew.getMediaPath === 'function') {
      freshMp = String(foundNew.getMediaPath() || '');
    }
  } catch (eFMp) {}
  var normFreshMp = freshMp ? normalizePath(freshMp) : '';
  var freshName = String(foundNew.name || '');
  var freshIsBlackLit = isBlackVideoLiteralName(freshName);
  var isAeFreshRequest = Boolean(
    (opts && opts.expectedSyntheticKind && String(opts.expectedSyntheticKind).toLowerCase() === 'aegraphic') ||
    expMeta.isAegraphic ||
    (opts && opts.expectedMediaPath)
  );
  if (!isAeFreshRequest) {
    if (!freshIsBlackLit) {
      return foundNew;
    }
    return null;
  }
  if (
    freshMp !== '1112293707' &&
    freshMp !== '1129270354' &&
    !freshIsBlackLit &&
    !isGenericSyntheticItemName(freshName)
  ) {
    var aeFreshMatches =
      (normFreshMp &&
        ((expMeta.mediaPathKey && normFreshMp === expMeta.mediaPathKey) ||
          normFreshMp === normTarget)) ||
      (!normFreshMp && hint && freshName === hint);
    if (aeFreshMatches) {
      return foundNew;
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
  opts?: EnsureBinItemOptions,
): any {
  if (!bin || !bin.children) return null;
  var normTarget = normalizePath(filePath);
  var normExpectedMedia = opts && opts.expectedMediaPath ? normalizePath(String(opts.expectedMediaPath)) : '';
  var isPrprojTarget = /\.prproj$/i.test(filePath) || Boolean(opts && opts.expectedSyntheticKind);
  var expMeta = parseSyntheticMetaExpectation(filePath, opts);
  var stemNoExt = fileBaseName.replace(/\.prproj$/i, '');
  var count = colLen(bin.children);

  for (var i = 0; i < count; i++) {
    var ch = bin.children[i];
    if (!ch) continue;
    if (isBinProjectItem(ch)) {
      var chName = String(ch.name || '');
      if (chName === fileBaseName || (stemNoExt && chName === stemNoExt)) {
        var insideStem = findFirstCompatibleNonBinItem(ch, filePath, opts);
        if (insideStem) return insideStem;
        var insideAny = findFirstNonBinItem(ch);
        if (insideAny && isSyntheticCandidateCompatible(insideAny, filePath, opts)) {
          return insideAny;
        }
      }
      if (isPrprojTarget && /\.prproj$/i.test(chName) && chName !== fileBaseName) {
        continue;
      }
      var nested = findImportedClipInBin(ch, filePath, fileBaseName, nameHint, strictSyntheticNameHint, opts);
      if (nested) return nested;
    } else {
      var mp = '';
      try {
        if (typeof ch.getMediaPath === 'function') {
          mp = String(ch.getMediaPath() || '');
        }
      } catch (eMp) {}
      var normMp = mp ? normalizePath(mp) : '';

      if (normMp && mp !== '1112293707' && mp !== '1129270354') {
        if (normMp === normTarget && isSyntheticCandidateCompatible(ch, filePath, opts)) {
          return ch;
        }
        if (normExpectedMedia && normMp === normExpectedMedia && isSyntheticCandidateCompatible(ch, filePath, opts)) {
          return ch;
        }
      }

      var chNameStr = String(ch.name || '');
      var isSolidColorMatteMatch = Boolean(
        isPrprojTarget &&
        expMeta.kind === 'solid' &&
        mp === '1129270354' &&
        ((nameHint && chNameStr === nameHint) || isGenericSyntheticItemName(chNameStr))
      );
      if (isSolidColorMatteMatch && isSyntheticCandidateCompatible(ch, filePath, opts)) {
        return ch;
      }

      if (nameHint && chNameStr === nameHint) {
        if (!isSyntheticCandidateCompatible(ch, filePath, opts)) {
          continue;
        }
        if (isPrprojTarget) {
          if (isGenericSyntheticItemName(chNameStr)) {
            continue;
          }
          if (strictSyntheticNameHint && !isExplicitAlbertSyntheticName(chNameStr)) {
            continue;
          }
          if (!strictSyntheticNameHint || isExplicitAlbertSyntheticName(chNameStr)) {
            return ch;
          }
        } else {
          if (!strictSyntheticNameHint || isExplicitAlbertSyntheticName(nameHint)) {
            return ch;
          }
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
  opts?: EnsureBinItemOptions,
): any {
  if (!project || !project.rootItem || !filePath) return null;
  var searchProjectRoot = Boolean(opts && opts.searchProjectRoot);
  var allowBinFallback = opts && opts.allowBinFallback !== undefined ? Boolean(opts.allowBinFallback) : true;
  var strictHint = Boolean(opts && opts.strictSyntheticNameHint);
  var hint = opts && opts.nameHint ? String(opts.nameHint) : '';
  var normTarget = normalizePath(filePath);
  var isPrprojTarget = /\.prproj$/i.test(filePath) || Boolean(opts && opts.expectedSyntheticKind);

  var targetBin = getOrCreateBinChain(project.rootItem, binSegments) || project.rootItem;
  var baseName = pathBasename(filePath);

  if (
    isPrprojTarget &&
    normTarget &&
    Object.prototype.hasOwnProperty.call(syntheticPrprojRegistry, normTarget)
  ) {
    var reg = syntheticPrprojRegistry[normTarget];
    if (
      reg &&
      reg.item &&
      (isProjectNodePresent(targetBin, reg.item) ||
        (searchProjectRoot && isProjectNodePresent(project.rootItem, reg.item))) &&
      isSyntheticCandidateCompatible(reg.item, filePath, opts)
    ) {
      return reg.item;
    }
    if (reg && reg.item && !isProjectNodePresent(project.rootItem, reg.item)) {
      delete syntheticPrprojRegistry[normTarget];
    }
  }

  var expMeta = parseSyntheticMetaExpectation(filePath, opts);
  if (searchProjectRoot) {
    var existingGlobal = findProjectItemByPath(project.rootItem, filePath);
    if (existingGlobal && isSyntheticCandidateCompatible(existingGlobal, filePath, opts)) {
      recordSyntheticItemMeta(filePath, existingGlobal, opts);
      return existingGlobal;
    }
    var expectedMediaOpt = opts && opts.expectedMediaPath ? trimStr(opts.expectedMediaPath) : '';
    if (expectedMediaOpt && /\.aegraphic$/i.test(expectedMediaOpt) && expMeta.isAdjustmentLayer !== true) {
      var normExpectedAe = normalizePath(expectedMediaOpt);
      var existingNativeAe = findProjectItemByPath(project.rootItem, expectedMediaOpt);
      if (
        existingNativeAe &&
        !isBinProjectItem(existingNativeAe) &&
        typeof existingNativeAe.getMediaPath === 'function' &&
        normalizePath(existingNativeAe.getMediaPath()) === normExpectedAe &&
        isSyntheticCandidateCompatible(existingNativeAe, filePath, opts)
      ) {
        recordSyntheticItemMeta(filePath, existingNativeAe, opts);
        return existingNativeAe;
      }
    }
  }

  if (allowBinFallback) {
    var existingBinItem = findImportedClipInBin(targetBin, filePath, baseName, hint, strictHint, opts);
    if (existingBinItem) {
      recordSyntheticItemMeta(filePath, existingBinItem, opts);
      return existingBinItem;
    }
  } else {
    var existingByPathInBin = findProjectItemByPath(targetBin, filePath);
    if (existingByPathInBin && isSyntheticCandidateCompatible(existingByPathInBin, filePath, opts)) {
      recordSyntheticItemMeta(filePath, existingByPathInBin, opts);
      return existingByPathInBin;
    }
  }

  if (typeof project.importFiles !== 'function') return null;

  var fileCheck = fileExistsAtPath(filePath);
  if (!fileCheck.exists) {
    if (opts && opts.errorOut && typeof opts.errorOut === 'object') {
      opts.errorOut.code = 'FILE_NOT_FOUND';
      opts.errorOut.message = 'Arquivo n\u00e3o encontrado: ' + String(fileCheck.fsPath || filePath);
    }
    return null;
  }

  var beforeTargetAll: any[] = [];
  collectProjectTreeNodes(targetBin, beforeTargetAll, null, 0);
  var beforeRootAll: any[] = [];
  var hasSeparateRoot = Boolean(project.rootItem && !isSameProjectNode(targetBin, project.rootItem));
  if (hasSeparateRoot) {
    collectProjectTreeNodes(project.rootItem, beforeRootAll, targetBin, 0);
  }

  var importTarget = fileCheck.fsPath || filePath;
  var impOk = project.importFiles([importTarget], true, targetBin, false);
  if (impOk === false) {
    if (opts && opts.errorOut && typeof opts.errorOut === 'object') {
      opts.errorOut.code = 'IMPORT_FAILED';
      opts.errorOut.message = 'Falha ao importar arquivo no Premiere: ' + importTarget;
    }
    return null;
  }

  var afterByPath = findProjectItemByPath(targetBin, filePath) ||
    (importTarget !== filePath ? findProjectItemByPath(targetBin, importTarget) : null) ||
    findProjectItemByPath(project.rootItem, filePath);
  if (afterByPath && isSyntheticCandidateCompatible(afterByPath, filePath, opts, true)) {
    recordSyntheticItemMeta(filePath, afterByPath, opts);
    return afterByPath;
  }

  var afterCountForDiag = targetBin && targetBin.children ? colLen(targetBin.children) : 0;
  var candSeenCount = 0;

  var afterTargetAll: any[] = [];
  collectProjectTreeNodes(targetBin, afterTargetAll, null, 0);
  for (var i = 0; i < afterTargetAll.length; i++) {
    var cand = afterTargetAll[i];
    if (wasNodeInSnapshot(beforeTargetAll, cand)) continue;
    candSeenCount += 1;
    var resolvedTarget = resolveFreshImportCandidate(cand, filePath, opts, expMeta, normTarget, hint);
    if (resolvedTarget) {
      recordSyntheticItemMeta(filePath, resolvedTarget, opts);
      return resolvedTarget;
    }
  }

  if (hasSeparateRoot) {
    var afterRootAll: any[] = [];
    collectProjectTreeNodes(project.rootItem, afterRootAll, targetBin, 0);
    for (var rIdx = 0; rIdx < afterRootAll.length; rIdx++) {
      var rootCand = afterRootAll[rIdx];
      if (wasNodeInSnapshot(beforeRootAll, rootCand)) continue;
      candSeenCount += 1;
      var resolvedRoot = resolveFreshImportCandidate(rootCand, filePath, opts, expMeta, normTarget, hint);
      if (resolvedRoot) {
        try {
          if (typeof resolvedRoot.moveBin === 'function') {
            resolvedRoot.moveBin(targetBin);
          } else if (typeof rootCand.moveBin === 'function') {
            rootCand.moveBin(targetBin);
          }
        } catch (eMove) {}
        recordSyntheticItemMeta(filePath, resolvedRoot, opts);
        return resolvedRoot;
      }
    }
  }

  if (allowBinFallback) {
    var afterMatch = findImportedClipInBin(targetBin, filePath, baseName, hint, strictHint, opts);
    if (afterMatch) {
      recordSyntheticItemMeta(filePath, afterMatch, opts);
      return afterMatch;
    }
    if (searchProjectRoot && project.rootItem && !isSameProjectNode(targetBin, project.rootItem)) {
      var rootAfterMatch = findImportedClipInBin(
        project.rootItem,
        filePath,
        baseName,
        hint,
        strictHint,
        opts
      );
      if (rootAfterMatch) {
        recordSyntheticItemMeta(filePath, rootAfterMatch, opts);
        return rootAfterMatch;
      }
    }
  }

  if (opts && opts.errorOut && typeof opts.errorOut === 'object' && !opts.errorOut.code) {
    opts.errorOut.code = 'IMPORT_NOT_FOUND';
    opts.errorOut.message =
      'Item importado n\u00e3o encontrado na bin: ' +
      baseName +
      ' [binChildren=' +
      String(afterCountForDiag) +
      ', importRet=' +
      String(impOk) +
      ', candSeen=' +
      String(candSeenCount) +
      ']';
  }
  return null;
}
