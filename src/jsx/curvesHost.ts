import {
  clearPropKeysSafe,
  formatTicksToTimecode,
  pickKeyNearTicks,
  resolveClipTimeFrame,
  resolveSequenceTicksPerFrame,
  writePropKeyValueSafe,
} from './effectsHost';

declare var app: any;
declare var Time: any;

var TICKS_PER_SEC = 254016000000;
var KF_INTERP_LINEAR = 0;

function curvesColLen(col: any): number {
  if (!col) return 0;
  if (typeof col.numItems === 'number') return col.numItems;
  if (typeof col.length === 'number') return col.length;
  return 0;
}

function normalizeKeyValue(val: unknown): unknown {
  if (val && typeof val === 'object' && typeof (val as any).length === 'number') {
    var arr: number[] = [];
    for (var i = 0; i < (val as any).length; i++) {
      arr.push(Number((val as any)[i]));
    }
    return arr;
  }
  return val;
}

function clipHasAnimatedKeys(clip: any): boolean {
  if (!clip || !clip.components) return false;
  for (var c = 0; c < curvesColLen(clip.components); c++) {
    var comp = clip.components[c];
    if (!comp || !comp.properties) continue;
    for (var p = 0; p < curvesColLen(comp.properties); p++) {
      try {
        var prop = comp.properties[p];
        if (prop && prop.isTimeVarying && prop.isTimeVarying() && prop.getKeys) {
          var ks = prop.getKeys();
          if (ks && ks.length >= 2) return true;
        }
      } catch (e) {}
    }
  }
  return false;
}

function findClipByIdOrFirst(seq: any, clipNodeId?: string): any {
  var sel = seq.getSelection ? seq.getSelection() || [] : [];
  if (clipNodeId) {
    for (var i = 0; i < sel.length; i++) {
      if (String(sel[i].nodeId || '') === clipNodeId) return sel[i];
    }
    if (seq.videoTracks) {
      for (var v = 0; v < seq.videoTracks.numTracks; v++) {
        var tr = seq.videoTracks[v];
        for (var c = 0; c < tr.clips.numItems; c++) {
          if (String(tr.clips[c].nodeId || '') === clipNodeId) return tr.clips[c];
        }
      }
    }
    if (seq.audioTracks) {
      for (var a = 0; a < seq.audioTracks.numTracks; a++) {
        var atr = seq.audioTracks[a];
        for (var ac = 0; ac < atr.clips.numItems; ac++) {
          if (String(atr.clips[ac].nodeId || '') === clipNodeId) return atr.clips[ac];
        }
      }
    }
  }
  if (!sel || sel.length === 0) return null;
  // Prefer a selected clip that actually has animated keyframes (handles linked Video+Audio selections)
  for (var sIdx = 0; sIdx < sel.length; sIdx++) {
    if (clipHasAnimatedKeys(sel[sIdx])) return sel[sIdx];
  }
  for (var vIdx = 0; vIdx < sel.length; vIdx++) {
    if (String(sel[vIdx].mediaType || '').toLowerCase() !== 'audio') return sel[vIdx];
  }
  return sel[0];
}

function getInterpSafe(prop: any, keyTime: any): number {
  try {
    if (prop.getInterpolationTypeAtKey) {
      return Number(prop.getInterpolationTypeAtKey(keyTime));
    }
  } catch (e) {}
  return 0;
}

function setInterpSafe(prop: any, keyTime: any, mode: number, updateUI?: boolean): void {
  try {
    if (prop.setInterpolationTypeAtKey) {
      prop.setInterpolationTypeAtKey(
        keyTime,
        mode,
        updateUI === undefined ? true : Boolean(updateUI),
      );
    }
  } catch (e) {}
}

function removeKeysFastSafe(prop: any, keysToRemove: any[]): void {
  if (!keysToRemove || keysToRemove.length === 0) return;
  keysToRemove.sort(function (a, b) {
    return Number(a.ticks) - Number(b.ticks);
  });
  if (keysToRemove.length >= 2 && typeof prop.removeKeyRange === 'function') {
    try {
      prop.removeKeyRange(keysToRemove[0], keysToRemove[keysToRemove.length - 1], true);
      return;
    } catch (eRange) {}
  }
  for (var r = keysToRemove.length - 1; r >= 0; r--) {
    prop.removeKey(keysToRemove[r]);
  }
}

function findCachedInterpByTicks(
  keyInterps: Array<{ ticks: string; interp: number }> | undefined,
  ticksStr: string,
): number {
  if (!keyInterps || keyInterps.length === 0) return 0;
  var wantNum = Number(ticksStr);
  for (var i = 0; i < keyInterps.length; i++) {
    var item = keyInterps[i];
    if (!item) continue;
    if (String(item.ticks) === ticksStr && isFinite(Number(item.interp))) {
      return Number(item.interp);
    }
  }
  if (!isFinite(wantNum)) return 0;
  for (var j = 0; j < keyInterps.length; j++) {
    var cand = keyInterps[j];
    var cNum = cand ? Number(cand.ticks) : NaN;
    if (isFinite(cNum) && Math.abs(cNum - wantNum) <= 2000 && isFinite(Number(cand.interp))) {
      return Number(cand.interp);
    }
  }
  return 0;
}

function readKeyValueSafe(prop: any, keyTime: any): { ok: boolean; value: unknown } {
  try {
    if (typeof prop.getValueAtKey === 'function') {
      return { ok: true, value: prop.getValueAtKey(keyTime) };
    }
  } catch (eVal) {}
  if (typeof prop.getValueAtTime === 'function') {
    try {
      return { ok: true, value: prop.getValueAtTime(keyTime) };
    } catch (eVal2) {}
  }
  return { ok: false, value: null };
}

export function getAnimatedPropertiesAction(): Record<string, unknown> {
  var seq = app.project ? app.project.activeSequence : null;
  if (!seq) {
    return { hasSequence: false, clipNodeId: null, clipName: null, fps: 30, ticksPerFrame: 8467200000, properties: [] };
  }

  var ticksPerFrame = resolveSequenceTicksPerFrame(seq);
  var fps = ticksPerFrame > 0 ? TICKS_PER_SEC / ticksPerFrame : 30;
  var clip = findClipByIdOrFirst(seq);
  if (!clip || !clip.components) {
    return {
      hasSequence: true,
      clipNodeId: null,
      clipName: null,
      fps: fps,
      ticksPerFrame: ticksPerFrame,
      properties: [],
    };
  }

  var clipFrame = resolveClipTimeFrame(seq, clip);
  var propsOut: Record<string, unknown>[] = [];
  for (var c = 0; c < curvesColLen(clip.components); c++) {
    var comp = clip.components[c];
    if (!comp || !comp.properties) continue;
    var compName = String(comp.displayName || comp.matchName || 'Component ' + c);

    for (var p = 0; p < curvesColLen(comp.properties); p++) {
      try {
        var prop = comp.properties[p];
        if (!prop || !prop.isTimeVarying || !prop.getKeys) continue;
        if (!prop.isTimeVarying()) continue;
        var rawKeys = prop.getKeys();
        if (!rawKeys || rawKeys.length < 2) continue;

        var keys: Record<string, unknown>[] = [];
        var readable = true;
        for (var k = 0; k < rawKeys.length; k++) {
          var kt = rawKeys[k];
          var kv = readKeyValueSafe(prop, kt);
          if (!kv.ok) {
            readable = false;
            break;
          }
          var val = kv.value;
          var tNum = Number(kt.ticks);
          var relTicks = tNum - clipFrame.srcInTicks;
          keys.push({
            ticks: String(kt.ticks),
            ticksNum: tNum,
            seconds: relTicks / TICKS_PER_SEC,
            timecode: formatTicksToTimecode(seq, relTicks, false),
            value: normalizeKeyValue(val),
            interp: getInterpSafe(prop, kt),
          });
        }
        if (!readable || keys.length < 2) continue;

        keys.sort(function (a, b) {
          return (a.ticksNum as number) - (b.ticksNum as number);
        });

        var segments: Record<string, unknown>[] = [];
        for (var s = 0; s < keys.length - 1; s++) {
          segments.push({
            index: s,
            startTicks: keys[s].ticks,
            endTicks: keys[s + 1].ticks,
            startTimecode: keys[s].timecode,
            endTimecode: keys[s + 1].timecode,
          });
        }

        propsOut.push({
          componentIndex: c,
          componentName: compName,
          paramIndex: p,
          displayName: String(prop.displayName || 'Param ' + p),
          keyCount: keys.length,
          keys: keys,
          segments: segments,
        });
      } catch (ePropRead) {}
    }
  }

  return {
    hasSequence: true,
    clipNodeId: String(clip.nodeId || ''),
    clipName: String(clip.name || ''),
    fps: fps,
    ticksPerFrame: ticksPerFrame,
    properties: propsOut,
  };
}

export function applyBakedCurveAction(opts: {
  clipNodeId: string;
  componentIndex: number;
  paramIndex: number;
  rangeStartTicks: string | number;
  rangeEndTicks: string | number;
  samples: Array<{ ticks: string; value: unknown }>;
  keyInterps?: Array<{ ticks: string; interp: number }>;
}): Record<string, unknown> {
  var seq = app.project ? app.project.activeSequence : null;
  if (!seq) throw new Error('Nenhuma sequência aberta');
  var clip = findClipByIdOrFirst(seq, opts.clipNodeId);
  if (!clip) throw new Error('Clipe não encontrado na sequência');

  var comp = clip.components[opts.componentIndex];
  var prop = comp ? comp.properties[opts.paramIndex] : null;
  if (!prop) throw new Error('Propriedade animada não encontrada');

  if (!prop.isTimeVarying()) {
    prop.setTimeVarying(true);
  }

  var minT = Number(opts.rangeStartTicks) - 100;
  var maxT = Number(opts.rangeEndTicks) + 100;
  var innerMin = Number(opts.rangeStartTicks) + 100;
  var innerMax = Number(opts.rangeEndTicks) - 100;

  var samples = opts.samples || [];
  var existingKeys = prop.getKeys() || [];
  var originalKeys: Array<{ ticks: string; value: unknown; interp: number }> = [];
  var toRemove: any[] = [];

  for (var i = 0; i < existingKeys.length; i++) {
    var k = existingKeys[i];
    var kt = Number(k.ticks);
    if (kt >= minT && kt <= maxT) {
      var origKv = readKeyValueSafe(prop, k);
      if (!origKv.ok) {
        throw new Error('Falha ao ler valor do keyframe original');
      }
      var rawInterp = getInterpSafe(prop, k);
      var resolvedInterp =
        rawInterp !== 0 ? rawInterp : findCachedInterpByTicks(opts.keyInterps, String(k.ticks));
      originalKeys.push({
        ticks: String(k.ticks),
        value: normalizeKeyValue(origKv.value),
        interp: resolvedInterp,
      });
      if (kt > innerMin && kt < innerMax) {
        toRemove.push(k);
      } else {
        setInterpSafe(prop, k, KF_INTERP_LINEAR, samples.length === 0);
      }
    }
  }

  removeKeysFastSafe(prop, toRemove);

  for (var s = 0; s < samples.length; s++) {
    var isLast = s === samples.length - 1;
    var sample = samples[s];
    var tObj = new Time();
    tObj.ticks = String(sample.ticks);
    prop.addKey(tObj);
    prop.setValueAtKey(tObj, sample.value, isLast);
    setInterpSafe(prop, tObj, KF_INTERP_LINEAR, isLast);
  }

  var afterKeys = prop.getKeys() || [];
  return {
    ok: true,
    originalKeys: originalKeys,
    bakedCount: samples.length,
    totalKeys: afterKeys.length,
  };
}

export function resetCurveSegmentAction(opts: {
  clipNodeId: string;
  componentIndex: number;
  paramIndex: number;
  rangeStartTicks: string | number;
  rangeEndTicks: string | number;
  originalKeys: Array<{ ticks: string; value: unknown; interp: number }>;
}): Record<string, unknown> {
  var seq = app.project ? app.project.activeSequence : null;
  if (!seq) throw new Error('Nenhuma sequência aberta');
  var clip = findClipByIdOrFirst(seq, opts.clipNodeId);
  if (!clip) throw new Error('Clipe não encontrado na sequência');

  var comp = clip.components[opts.componentIndex];
  var prop = comp ? comp.properties[opts.paramIndex] : null;
  if (!prop) throw new Error('Propriedade animada não encontrada');

  var minT = Number(opts.rangeStartTicks) - 100;
  var maxT = Number(opts.rangeEndTicks) + 100;
  var current = prop.getKeys() || [];
  var toRemove: any[] = [];

  for (var i = 0; i < current.length; i++) {
    var kt = Number(current[i].ticks);
    if (kt >= minT && kt <= maxT) {
      toRemove.push(current[i]);
    }
  }

  removeKeysFastSafe(prop, toRemove);

  var origKeys = opts.originalKeys || [];
  for (var j = 0; j < origKeys.length; j++) {
    var isLast = j === origKeys.length - 1;
    var orig = origKeys[j];
    var tObj = new Time();
    tObj.ticks = String(orig.ticks);
    prop.addKey(tObj);
    prop.setValueAtKey(tObj, orig.value, isLast);
    setInterpSafe(prop, tObj, orig.interp, isLast);
  }

  var afterKeys = prop.getKeys() || [];
  return { ok: true, totalKeys: afterKeys.length };
}

function writePropStaticValueSafe(
  prop: any,
  kind: string,
  val: unknown,
  colorVal: number[] | null,
): void {
  if (kind === 'color' && colorVal && colorVal.length >= 4 && prop.setColorValue) {
    prop.setColorValue(
      Number(colorVal[0]),
      Number(colorVal[1]),
      Number(colorVal[2]),
      Number(colorVal[3]),
      true,
    );
    return;
  }
  if (prop.setValue && val !== null && val !== undefined) {
    prop.setValue(val, true);
  }
}

function sortSnapshotKeyframesAsc(rawKfs: any): any[] {
  var list: any[] = [];
  if (!rawKfs || typeof rawKfs.length !== 'number') return list;
  for (var i = 0; i < rawKfs.length; i++) {
    if (rawKfs[i] && rawKfs[i].ticks != null) {
      list.push(rawKfs[i]);
    }
  }
  list.sort(function (a, b) {
    return Number(a.ticks) - Number(b.ticks);
  });
  return list;
}

/**
 * Atomically restores a Transform component's parameter values, time-varying state,
 * keyframes, and keyframe interpolation modes for Curves Undo/Redo.
 */
export function restoreCurvesTransformSnapshotAction(opts: {
  clipNodeId?: string;
  componentIndex: number;
  params: Array<{
    paramIndex: number;
    kind: string;
    value: unknown;
    colorValue?: number[];
    isTimeVarying: boolean;
    keyframes?: Array<{
      ticks: string;
      value: unknown;
      colorValue?: number[];
      interp?: number;
    }>;
  }>;
}): { ok: boolean; restoredCount: number } {
  var safeOpts = opts || ({} as any);
  var seq = app.project ? app.project.activeSequence : null;
  if (!seq) throw new Error('Nenhuma sequ\u00eancia aberta');

  var clip = findClipByIdOrFirst(seq, safeOpts.clipNodeId);
  if (!clip || !clip.components) throw new Error('Clipe n\u00e3o encontrado na sequ\u00eancia');

  var comp = clip.components[safeOpts.componentIndex];
  if (!comp || !comp.properties) throw new Error('Componente n\u00e3o encontrado no clipe');

  var paramList =
    safeOpts.params && typeof safeOpts.params.length === 'number' ? safeOpts.params : [];
  var restoredCount = 0;

  for (var pIdx = 0; pIdx < paramList.length; pIdx++) {
    var spec = paramList[pIdx];
    if (!spec || typeof spec.paramIndex !== 'number') continue;
    var prop = comp.properties[spec.paramIndex];
    if (!prop) continue;

    var paramKind = String(spec.kind || 'number');
    var staticColor =
      spec.colorValue && typeof spec.colorValue.length === 'number' ? spec.colorValue : null;
    var sortedKfs = sortSnapshotKeyframesAsc(spec.keyframes);

    clearPropKeysSafe(prop);

    if (spec.isTimeVarying) {
      if (typeof prop.setTimeVarying === 'function') {
        prop.setTimeVarying(true);
      }
      // Premiere inserts an implicit playhead keyframe when enabling time-varying; remove it first.
      clearPropKeysSafe(prop);

      if (sortedKfs.length > 0) {
        for (var kIdx = 0; kIdx < sortedKfs.length; kIdx++) {
          var kf = sortedKfs[kIdx];
          var tObj = new Time();
          tObj.ticks = String(kf.ticks);
          if (typeof prop.addKey === 'function') {
            prop.addKey(tObj);
          }
          var kfColor =
            kf.colorValue && typeof kf.colorValue.length === 'number' ? kf.colorValue : null;
          writePropKeyValueSafe(prop, tObj, paramKind, kf.value, kfColor);
        }
        // Listing the keys is slow, so their modes are set together, once all of them are written.
        var writtenKeys = (prop.getKeys && prop.getKeys()) || [];
        for (var mIdx = 0; mIdx < sortedKfs.length; mIdx++) {
          var mKf = sortedKfs[mIdx];
          var mTime = new Time();
          mTime.ticks = String(mKf.ticks);
          setInterpSafe(
            prop,
            pickKeyNearTicks(writtenKeys, Number(mKf.ticks), 100, String(mKf.ticks)) || mTime,
            typeof mKf.interp === 'number' ? mKf.interp : KF_INTERP_LINEAR,
            mIdx === sortedKfs.length - 1,
          );
        }
      } else {
        writePropStaticValueSafe(prop, paramKind, spec.value, staticColor);
      }
    } else {
      if (typeof prop.setTimeVarying === 'function') {
        prop.setTimeVarying(false);
      }
      clearPropKeysSafe(prop);
      writePropStaticValueSafe(prop, paramKind, spec.value, staticColor);
    }

    restoredCount++;
  }

  return { ok: true, restoredCount: restoredCount };
}
