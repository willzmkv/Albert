import { jsonParse } from './jsonPolyfill';
import {
  color01ToPremiere255,
  dropdownToPremiere,
  encodeTextParamJson,
  pointPixelsToNormalized,
  type TextPatch,
} from './mogrtCodecs';

declare var app: any;
declare var Time: any;

function getPropCount(col: any): number {
  if (!col) return 0;
  if (typeof col.numItems === 'number') return col.numItems;
  if (typeof col.length === 'number') return col.length;
  return 0;
}

function checkIsColor(prop: any): boolean {
  try {
    if (typeof prop.getValue() !== 'number') return false;
    prop.getColorValue();
    return true;
  } catch (e) {
    return false;
  }
}

function checkIsTextJson(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  if (val.indexOf('textEditValue') < 0) return false;
  try {
    var obj = jsonParse(val) as Record<string, unknown>;
    return obj && typeof obj === 'object' && 'textEditValue' in obj;
  } catch (e) {
    return false;
  }
}

function findClipLocation(seq: any, clipNodeId: string): { trackIndex: number; clipIndex: number } {
  for (var t = 0; t < seq.videoTracks.numTracks; t++) {
    var tr = seq.videoTracks[t];
    for (var c = 0; c < tr.clips.numItems; c++) {
      if (tr.clips[c].nodeId === clipNodeId) {
        return { trackIndex: t, clipIndex: c };
      }
    }
  }
  return { trackIndex: 0, clipIndex: 0 };
}

export function getSelectionStateAction(): Record<string, unknown> {
  var project = app.project;
  var seq = project ? project.activeSequence : null;
  if (!seq) {
    return {
      hasSequence: false,
      sequenceId: null,
      sequenceName: null,
      sequenceWidth: 1920,
      sequenceHeight: 1080,
      frameRate: 30,
      totalSelectedClips: 0,
      editableClips: [],
      truncatedCount: 0,
    };
  }

  var sel = seq.getSelection ? seq.getSelection() || [] : [];
  var editableClips: Record<string, unknown>[] = [];
  var maxClips = 8;
  var truncated = 0;

  for (var i = 0; i < sel.length; i++) {
    var clip = sel[i];
    if (!clip || !clip.getMGTComponent) continue;
    var mgt = clip.getMGTComponent();
    if (!mgt) continue;

    if (editableClips.length >= maxClips) {
      truncated++;
      continue;
    }

    var loc = findClipLocation(seq, clip.nodeId);
    var params: Record<string, unknown>[] = [];
    for (var p = 0; p < getPropCount(mgt.properties); p++) {
      try {
        var prop = mgt.properties[p];
        var isCol = checkIsColor(prop);
        var val = isCol ? null : prop.getValue();
        var colVal = isCol ? prop.getColorValue() : null;
        var isTxt = !isCol && checkIsTextJson(val);

        params.push({
          index: p,
          displayName: String(prop.displayName || 'Param ' + p),
          value: val,
          colorValue: colVal,
          isColor: isCol,
          isTextJson: isTxt,
        });
      } catch (eParam) {}
    }

    var mediaPath = '';
    var projItemName = '';
    try {
      if (clip.projectItem) {
        mediaPath = String(clip.projectItem.getMediaPath() || '');
        projItemName = String(clip.projectItem.name || '');
      }
    } catch (e) {}

    editableClips.push({
      clipNodeId: String(clip.nodeId || ''),
      clipName: String(clip.name || ''),
      mediaPath: mediaPath,
      projectItemName: projItemName,
      startSeconds: clip.start.seconds,
      endSeconds: clip.end.seconds,
      durationSeconds: clip.duration.seconds,
      trackIndex: loc.trackIndex,
      clipIndex: loc.clipIndex,
      params: params,
    });
  }

  var fps = 30;
  try {
    var tb = Number(seq.timebase);
    if (tb > 0) fps = Math.round((254016000000 / tb) * 100) / 100;
  } catch (e) {}

  return {
    hasSequence: true,
    sequenceId: String(seq.sequenceID || ''),
    sequenceName: String(seq.name || ''),
    sequenceWidth: Number(seq.frameSizeHorizontal || 1920),
    sequenceHeight: Number(seq.frameSizeVertical || 1080),
    frameRate: fps,
    totalSelectedClips: sel.length,
    editableClips: editableClips,
    truncatedCount: truncated,
  };
}

function getTargetMgtClips(seq: any): any[] {
  var sel = seq.getSelection ? seq.getSelection() || [] : [];
  var out: any[] = [];
  for (var i = 0; i < sel.length && out.length < 8; i++) {
    if (sel[i] && sel[i].getMGTComponent && sel[i].getMGTComponent() != null) {
      out.push(sel[i]);
    }
  }
  return out;
}

export function setPropertyValueAction(opts: {
  paramIndex: number;
  paramName?: string;
  kind: 'plain' | 'color' | 'point2d' | 'dropdown' | 'text' | 'duration';
  value: unknown;
  graphicWidth?: number;
  graphicHeight?: number;
  maxDuration?: number;
}): { ok: boolean } {
  var seq = app.project ? app.project.activeSequence : null;
  if (!seq) throw new Error('Nenhuma sequência aberta');

  var clips = getTargetMgtClips(seq);
  for (var i = 0; i < clips.length; i++) {
    var clip = clips[i];
    var mgt = clip.getMGTComponent();
    var prop = null;
    if (opts.paramName) {
      for (var p = 0; p < getPropCount(mgt.properties); p++) {
        if (mgt.properties[p].displayName === opts.paramName) {
          prop = mgt.properties[p];
          break;
        }
      }
    }
    if (!prop) {
      prop = mgt.properties[opts.paramIndex];
    }
    if (!prop) continue;

    if (opts.kind === 'color') {
      var rgba = color01ToPremiere255(opts.value as number[]);
      prop.setColorValue(rgba[0], rgba[1], rgba[2], rgba[3], true);
    } else if (opts.kind === 'point2d') {
      var norm = pointPixelsToNormalized(
        opts.value as number[],
        opts.graphicWidth || 1920,
        opts.graphicHeight || 1080,
      );
      prop.setValue(norm, true);
    } else if (opts.kind === 'dropdown') {
      prop.setValue(dropdownToPremiere(Number(opts.value)), true);
    } else if (opts.kind === 'text') {
      var currentRaw = String(prop.getValue() || '{}');
      var nextJson = encodeTextParamJson(currentRaw, opts.value as TextPatch);
      prop.setValue(nextJson, true);
    } else if (opts.kind === 'duration') {
      var newDur = Number(opts.value);
      if (!isFinite(newDur) || newDur <= 0.04) newDur = 0.04;
      var inSec = clip.inPoint ? clip.inPoint.seconds : 0;
      prop.setValue(newDur + inSec, true);
      var endTime = new Time();
      endTime.seconds = clip.start.seconds + newDur;
      clip.end = endTime;
    } else {
      prop.setValue(opts.value, true);
    }
  }

  return { ok: true };
}

function containsNameEs3(arr: string[] | undefined, target: string): boolean {
  if (!arr || !arr.length) return false;
  for (var i = 0; i < arr.length; i++) {
    if (arr[i] === target) return true;
  }
  return false;
}

export function applyPresetAction(opts: {
  valuesByParamName: Record<string, unknown>;
  dropdownParamNames?: string[];
  graphicWidth?: number;
  graphicHeight?: number;
}): { ok: boolean } {
  var seq = app.project ? app.project.activeSequence : null;
  if (!seq) throw new Error('Nenhuma sequência aberta');

  var clips = getTargetMgtClips(seq);
  for (var i = 0; i < clips.length; i++) {
    var mgt = clips[i].getMGTComponent();
    for (var p = 0; p < getPropCount(mgt.properties); p++) {
      try {
        var prop = mgt.properties[p];
        var name = String(prop.displayName || '');
        if (!(name in opts.valuesByParamName)) continue;
        var val = opts.valuesByParamName[name];
        if (checkIsColor(prop) && Object.prototype.toString.call(val) === '[object Array]') {
          var rgba = color01ToPremiere255(val as number[]);
          prop.setColorValue(rgba[0], rgba[1], rgba[2], rgba[3], true);
        } else if (checkIsTextJson(prop.getValue()) && val && typeof val === 'object') {
          prop.setValue(encodeTextParamJson(String(prop.getValue()), val as TextPatch), true);
        } else if (containsNameEs3(opts.dropdownParamNames, name) && typeof val === 'number') {
          prop.setValue(dropdownToPremiere(Number(val)), true);
        } else {
          prop.setValue(val, true);
        }
      } catch (ePre) {}
    }
  }
  return { ok: true };
}

export function applyPaletteAction(opts: { colors: number[][] }): { ok: boolean } {
  var seq = app.project ? app.project.activeSequence : null;
  if (!seq) throw new Error('Nenhuma sequência aberta');
  if (!opts.colors || opts.colors.length === 0) return { ok: true };

  var clips = getTargetMgtClips(seq);
  for (var i = 0; i < clips.length; i++) {
    var mgt = clips[i].getMGTComponent();
    var colorIdx = 0;
    for (var p = 0; p < getPropCount(mgt.properties); p++) {
      try {
        var prop = mgt.properties[p];
        if (!checkIsColor(prop)) continue;
        var paletteColor = opts.colors[colorIdx % opts.colors.length];
        var rgba = color01ToPremiere255(paletteColor);
        prop.setColorValue(rgba[0], rgba[1], rgba[2], rgba[3], true);
        colorIdx++;
      } catch (ePal) {}
    }
  }
  return { ok: true };
}
