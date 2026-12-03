import { jsonParse, jsonStringify } from './jsonPolyfill';
import {
  dropBricksMogrtAction,
  insertMediaAction,
  insertMogrtAction,
  replaceSelectedMogrtAction,
} from './importer';
import {
  applyPaletteAction,
  applyPresetAction,
  getSelectionStateAction,
  setPropertyValueAction,
} from './selectionEditor';
import {
  applyBakedCurveAction,
  getAnimatedPropertiesAction,
  resetCurveSegmentAction,
} from './curvesHost';
import {
  applyEffectStackPresetAction,
  applyInstalledEffectAction,
  captureClipEffectsPresetAction,
  getClipEffectsStateAction,
  getInstalledEffectsAction,
  setClipEffectParamAction,
} from './effectsHost';

declare var $: any;
declare var app: any;
declare var qe: any;
declare var Folder: any;
declare var ExternalObject: any;
declare var CSXSEvent: any;

var initialized = false;
var plugPlugLoaded = false;

function dispatchCepEvent(type: string, data?: unknown): void {
  if (!plugPlugLoaded) {
    try {
      new ExternalObject('lib:PlugPlugExternalObject');
      plugPlugLoaded = true;
    } catch (e) {
      return;
    }
  }
  try {
    var ev = new CSXSEvent();
    ev.type = type;
    if (data !== undefined) ev.data = jsonStringify(data);
    ev.dispatch();
  } catch (e) {}
}

function wrapCall(fn: (arg: any) => unknown): (raw?: string) => string {
  return function (raw?: string): string {
    try {
      var parsed = raw ? jsonParse(raw) : {};
      var res = fn(parsed);
      return jsonStringify({ result: res });
    } catch (err) {
      var msg = err && (err as Error).message ? (err as Error).message : String(err);
      return jsonStringify({ error: msg });
    }
  };
}

function onSelectionChanged(): void {
  dispatchCepEvent('com.albert.selectionChanged', {});
}

function onSequenceActivated(): void {
  dispatchCepEvent('com.albert.sequenceActivated', {});
}

function onProjectChanged(): void {
  dispatchCepEvent('com.albert.selectionChanged', {});
}

export var ALBERT_HOST_VERSION = '2026-12-03-v6';

function enableQeIfPresent(): void {
  try {
    if (app && typeof app.enableQE === 'function') app.enableQE();
  } catch (e) {}
}

export function initializeHost(): { ok: boolean; hostVersion: string } {
  try {
    app.enableQE();
  } catch (e) {}
  if (!initialized) {
    initialized = true;
    try {
      app.addEventListener('onActiveSequenceSelectionChanged', onSelectionChanged);
      app.addEventListener('onSequenceActivated', onSequenceActivated);
      app.addEventListener('onProjectChanged', onProjectChanged);
    } catch (e) {}
  }
  return { ok: true, hostVersion: ALBERT_HOST_VERSION };
}

$.albert = {
  initialize: wrapCall(function () {
    return initializeHost();
  }),
  getSelectionState: wrapCall(function () {
    return getSelectionStateAction();
  }),
  setPropertyValue: wrapCall(function (opts) {
    return setPropertyValueAction(opts);
  }),
  applyPreset: wrapCall(function (opts) {
    return applyPresetAction(opts);
  }),
  applyPalette: wrapCall(function (opts) {
    return applyPaletteAction(opts);
  }),
  insertMogrt: wrapCall(function (opts) {
    return insertMogrtAction(opts);
  }),
  replaceMogrt: wrapCall(function (opts) {
    return replaceSelectedMogrtAction(opts);
  }),
  insertMedia: wrapCall(function (opts) {
    return insertMediaAction(opts);
  }),
  dropBricks: wrapCall(function (opts) {
    return dropBricksMogrtAction(opts);
  }),
  undo: wrapCall(function () {
    enableQeIfPresent();
    if (typeof qe !== 'undefined' && qe && qe.project && qe.project.undo) qe.project.undo();
    return { ok: true };
  }),
  redo: wrapCall(function () {
    enableQeIfPresent();
    if (typeof qe !== 'undefined' && qe && qe.project && qe.project.redo) qe.project.redo();
    return { ok: true };
  }),
  getAnimatedProperties: wrapCall(function () {
    return getAnimatedPropertiesAction();
  }),
  applyBakedCurve: wrapCall(function (opts) {
    return applyBakedCurveAction(opts);
  }),
  resetCurveSegment: wrapCall(function (opts) {
    return resetCurveSegmentAction(opts);
  }),
  pickFolderDialog: wrapCall(function (opts) {
    var start = opts && opts.initialPath ? new Folder(String(opts.initialPath)) : null;
    var selected = null;
    try {
      if (start && start.exists && typeof start.selectDlg === 'function') {
        selected = start.selectDlg('Selecionar pasta de assets');
      } else {
        selected = Folder.selectDialog('Selecionar pasta de assets');
      }
    } catch (e) {}
    return { path: selected ? String(selected.fsName) : null };
  }),
  pickFileDialog: wrapCall(function (opts) {
    var start = opts && opts.initialPath ? new Folder(String(opts.initialPath)) : null;
    var filter = opts && opts.filter ? String(opts.filter) : '*.*';
    var promptText = opts && opts.title ? String(opts.title) : 'Selecionar arquivo';
    var selected = null;
    try {
      if (start && start.exists && typeof start.openDlg === 'function') {
        selected = start.openDlg(promptText, filter, false);
      } else {
        var ExtendFile: any = File;
        selected = ExtendFile.openDialog(promptText, filter, false);
      }
    } catch (e) {}
    return { path: selected ? String(selected.fsName) : null };
  }),
  getInstalledEffects: wrapCall(function () {
    return getInstalledEffectsAction();
  }),
  getClipEffectsState: wrapCall(function () {
    return getClipEffectsStateAction();
  }),
  applyInstalledEffect: wrapCall(function (opts) {
    return applyInstalledEffectAction(opts);
  }),
  setClipEffectParam: wrapCall(function (opts) {
    return setClipEffectParamAction(opts);
  }),
  captureClipEffectsPreset: wrapCall(function (opts) {
    return captureClipEffectsPresetAction(opts);
  }),
  applyEffectStackPreset: wrapCall(function (opts) {
    return applyEffectStackPresetAction(opts);
  }),
};
