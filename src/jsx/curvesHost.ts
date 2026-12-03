declare var app: any;
declare var Time: any;

var TICKS_PER_SEC = 254016000000;
var KF_INTERP_LINEAR = 0;

function pad2(n: number): string {
  var s = String(Math.floor(n));
  return s.length < 2 ? '0' + s : s;
}

function ticksToTc(ticksNum: number, fps: number): string {
  var safeFps = fps > 0 ? Math.round(fps) : 30;
  var totalFrames = Math.max(0, Math.round((ticksNum / TICKS_PER_SEC) * safeFps));
  var f = totalFrames % safeFps;
  var totalSec = Math.floor(totalFrames / safeFps);
  var s = totalSec % 60;
  var totalMin = Math.floor(totalSec / 60);
  var m = totalMin % 60;
  var h = Math.floor(totalMin / 60);
  return pad2(h) + ':' + pad2(m) + ':' + pad2(s) + ':' + pad2(f);
}

function resolveSequenceFps(seq: any): { fps: number; ticksPerFrame: number } {
  var ticksPerFrame = 0;
  try {
    var settings = seq.getSettings ? seq.getSettings() : null;
    if (settings && settings.videoFrameRate && settings.videoFrameRate.ticks) {
      ticksPerFrame = Number(settings.videoFrameRate.ticks);
    }
  } catch (e) {}
  if (!ticksPerFrame || ticksPerFrame <= 0) {
    ticksPerFrame = Number(seq.timebase || Math.round(TICKS_PER_SEC / 30));
  }
  var fps = ticksPerFrame > 0 ? TICKS_PER_SEC / ticksPerFrame : 30;
  return { fps: fps, ticksPerFrame: ticksPerFrame };
}

function findClipByIdOrFirst(seq: any, clipNodeId?: string): any {
  var sel = seq.getSelection ? seq.getSelection() : [];
  if (clipNodeId) {
    for (var i = 0; i < sel.length; i++) {
      if (String(sel[i].nodeId || '') === clipNodeId) return sel[i];
    }
    for (var v = 0; v < seq.videoTracks.numTracks; v++) {
      var tr = seq.videoTracks[v];
      for (var c = 0; c < tr.clips.numItems; c++) {
        if (String(tr.clips[c].nodeId || '') === clipNodeId) return tr.clips[c];
      }
    }
  }
  return sel.length > 0 ? sel[0] : null;
}

function getInterpSafe(prop: any, keyTime: any): number {
  try {
    if (prop.getInterpolationTypeAtKey) {
      return Number(prop.getInterpolationTypeAtKey(keyTime));
    }
  } catch (e) {}
  return 0;
}

function setInterpSafe(prop: any, keyTime: any, mode: number): void {
  try {
    if (prop.setInterpolationTypeAtKey) {
      prop.setInterpolationTypeAtKey(keyTime, mode, true);
    }
  } catch (e) {}
}

export function getAnimatedPropertiesAction(): Record<string, unknown> {
  var seq = app.project ? app.project.activeSequence : null;
  if (!seq) {
    return { hasSequence: false, clipNodeId: null, clipName: null, fps: 30, ticksPerFrame: 8467200000, properties: [] };
  }

  var timing = resolveSequenceFps(seq);
  var clip = findClipByIdOrFirst(seq);
  if (!clip || !clip.components) {
    return {
      hasSequence: true,
      clipNodeId: null,
      clipName: null,
      fps: timing.fps,
      ticksPerFrame: timing.ticksPerFrame,
      properties: [],
    };
  }

  var propsOut: Record<string, unknown>[] = [];
  for (var c = 0; c < clip.components.numItems; c++) {
    var comp = clip.components[c];
    if (!comp || !comp.properties) continue;
    var compName = String(comp.displayName || comp.matchName || 'Component ' + c);

    for (var p = 0; p < comp.properties.length; p++) {
      var prop = comp.properties[p];
      if (!prop || !prop.isTimeVarying || !prop.getKeys) continue;
      if (!prop.isTimeVarying()) continue;
      var rawKeys = prop.getKeys();
      if (!rawKeys || rawKeys.length < 2) continue;

      var keys: Record<string, unknown>[] = [];
      var readable = true;
      for (var k = 0; k < rawKeys.length; k++) {
        var kt = rawKeys[k];
        var val: unknown;
        try {
          val = prop.getValueAtKey(kt);
        } catch (e) {
          readable = false;
          break;
        }
        var tNum = Number(kt.ticks);
        keys.push({
          ticks: String(kt.ticks),
          ticksNum: tNum,
          seconds: Number(kt.seconds),
          timecode: ticksToTc(tNum, timing.fps),
          value: val,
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
    }
  }

  return {
    hasSequence: true,
    clipNodeId: String(clip.nodeId || ''),
    clipName: String(clip.name || ''),
    fps: timing.fps,
    ticksPerFrame: timing.ticksPerFrame,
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

  var existingKeys = prop.getKeys() || [];
  var originalKeys: Array<{ ticks: string; value: unknown; interp: number }> = [];
  var toRemove: any[] = [];

  for (var i = 0; i < existingKeys.length; i++) {
    var k = existingKeys[i];
    var kt = Number(k.ticks);
    if (kt >= minT && kt <= maxT) {
      originalKeys.push({
        ticks: String(k.ticks),
        value: prop.getValueAtKey(k),
        interp: getInterpSafe(prop, k),
      });
      if (kt > innerMin && kt < innerMax) {
        toRemove.push(k);
      } else {
        setInterpSafe(prop, k, KF_INTERP_LINEAR);
      }
    }
  }

  for (var r = toRemove.length - 1; r >= 0; r--) {
    prop.removeKey(toRemove[r]);
  }

  for (var s = 0; s < opts.samples.length; s++) {
    var sample = opts.samples[s];
    var tObj = new Time();
    tObj.ticks = String(sample.ticks);
    prop.addKey(tObj);
    prop.setValueAtKey(tObj, sample.value, true);
    setInterpSafe(prop, tObj, KF_INTERP_LINEAR);
  }

  var afterKeys = prop.getKeys() || [];
  return {
    ok: true,
    originalKeys: originalKeys,
    bakedCount: opts.samples.length,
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

  for (var i = current.length - 1; i >= 0; i--) {
    var kt = Number(current[i].ticks);
    if (kt >= minT && kt <= maxT) {
      prop.removeKey(current[i]);
    }
  }

  for (var j = 0; j < opts.originalKeys.length; j++) {
    var orig = opts.originalKeys[j];
    var tObj = new Time();
    tObj.ticks = String(orig.ticks);
    prop.addKey(tObj);
    prop.setValueAtKey(tObj, orig.value, true);
    setInterpSafe(prop, tObj, orig.interp);
  }

  var afterKeys = prop.getKeys() || [];
  return { ok: true, totalKeys: afterKeys.length };
}
