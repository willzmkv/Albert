import { jsonParse, jsonStringify } from './jsonPolyfill';
import {
  captureClipPreviewFrameAction,
  captureMogrtPreviewAction,
  dropBricksMogrtAction,
  freeSourceTracksAction,
  insertMediaAction,
  insertMogrtAction,
  openInSourceMonitorAction,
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
  restoreCurvesTransformSnapshotAction,
} from './curvesHost';
import {
  applyEffectPayloadFileAction,
  applyEffectStackPresetAction,
  applyInstalledEffectAction,
  applyMultipleInstalledEffectsAction,
  captureClipEffectsPresetAction,
  dropBricksEffectAction,
  ensureTransformEffectAction,
  getClipEffectsStateAction,
  getConciergeTargetStateAction,
  getInstalledEffectsAction,
  moveClipEffectKeyframeAction,
  removeClipEffectAction,
  removeClipEffectKeyframeAction,
  reorderClipEffectsAction,
  resetClipEffectComponentAction,
  setClipEffectParamAction,
  setClipPlayheadRatioAction,
} from './effectsHost';
import {
  getEtiquetteStateAction,
  placeEtiquetteLeveledAction,
  planEtiquetteTargetsAction,
  renderEtiquetteTracksAction,
} from './etiquetteHost';
import {
  getFolioPlayheadAction,
  getFolioProjectStateAction,
  goToFolioLocationAction,
  listFolioSequencesAction,
} from './folioHost';
import {
  captureSequenceFramePreviewAction,
  exportFramesAcrossRangeAction,
  executeValetToolAction,
  getSequenceSnapshotInfoAction,
} from './valetToolsHost';
import {
  listSequenceClipsAction,
  removeClipsByNodeIdsAction,
  selectClipsByNodeIdsAction,
} from './assetWatchHost';
import {
  captureTraySelectionAction,
  dropBricksTrayAction,
  exportTrayPayloadToFileAction,
  finalizeTrayAdjustmentTargetAction,
  insertTraySelectionAction,
  resolveTrayPlacementPlanAction,
  selectTrayAdjustmentTargetAction,
} from './traysHost';

declare var $: any;
declare var app: any;
declare var qe: any;
declare var Folder: any;
declare var ExternalObject: any;
declare var CSXSEvent: any;

function dispatchCepEvent(type: string, data?: unknown): void {
  if (!$.__albertPlugPlugLoaded) {
    try {
      new ExternalObject('lib:PlugPlugExternalObject');
      $.__albertPlugPlugLoaded = true;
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
  if (typeof $.__albertDispatchEvent === 'function') {
    $.__albertDispatchEvent('com.albert.selectionChanged', {});
  }
}

function onSequenceActivated(): void {
  if (typeof $.__albertDispatchEvent === 'function') {
    $.__albertDispatchEvent('com.albert.sequenceActivated', {});
  }
}

function onProjectChanged(): void {
  if (typeof $.__albertDispatchEvent === 'function') {
    $.__albertDispatchEvent('com.albert.selectionChanged', {});
  }
}

var ALBERT_HOST_VERSION = '2026-12-09-v49';

function enableQeIfPresent(): void {
  try {
    if (typeof app !== 'undefined' && app && typeof app.enableQE === 'function') app.enableQE();
  } catch (e) {}
}

export function initializeHost(): { ok: boolean; hostVersion: string; jsxStamp: string } {
  enableQeIfPresent();
  $.__albertDispatchEvent = dispatchCepEvent;
  if (!$.__albertEventsBound) {
    $.__albertEventsBound = true;
    try {
      if (typeof app !== 'undefined' && app && typeof app.addEventListener === 'function') {
        app.addEventListener('onActiveSequenceSelectionChanged', onSelectionChanged);
        app.addEventListener('onSequenceActivated', onSequenceActivated);
        app.addEventListener('onProjectChanged', onProjectChanged);
      }
    } catch (e) {}
  }
  return {
    ok: true,
    hostVersion: ALBERT_HOST_VERSION,
    jsxStamp: String($.__albertJsxStamp || ''),
  };
}

$.albert = {
  initialize: wrapCall(function () {
    return initializeHost();
  }),
  getSelectionState: wrapCall(function () {
    return getSelectionStateAction();
  }),
  listSequenceClips: wrapCall(function () {
    return listSequenceClipsAction();
  }),
  selectClipsByNodeIds: wrapCall(function (opts) {
    return selectClipsByNodeIdsAction(opts);
  }),
  removeClipsByNodeIds: wrapCall(function (opts) {
    return removeClipsByNodeIdsAction(opts);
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
  openInSourceMonitor: wrapCall(function (opts) {
    return openInSourceMonitorAction(opts);
  }),
  freeSourceTracks: wrapCall(function () {
    return freeSourceTracksAction();
  }),
  dropBricks: wrapCall(function (opts) {
    return dropBricksMogrtAction(opts);
  }),
  captureClipPreviewFrame: wrapCall(function (opts) {
    return captureClipPreviewFrameAction(opts);
  }),
  captureMogrtPreview: wrapCall(function (opts) {
    return captureMogrtPreviewAction(opts);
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
  restoreCurvesTransformSnapshot: wrapCall(function (opts) {
    return restoreCurvesTransformSnapshotAction(opts);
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
    var allowMultiple = Boolean(opts && opts.allowMultiple);
    var start = opts && opts.initialPath ? new Folder(String(opts.initialPath)) : null;
    var filter = opts && opts.filter ? String(opts.filter) : '*.*';
    var promptText = opts && opts.title ? String(opts.title) : 'Selecionar arquivo';
    var selected: any = null;
    try {
      if (start && start.exists && typeof start.openDlg === 'function') {
        selected = start.openDlg(promptText, filter, allowMultiple);
      } else {
        var ExtendFile: any = File;
        selected = ExtendFile.openDialog(promptText, filter, allowMultiple);
      }
    } catch (e) {}
    var paths: string[] = [];
    if (selected) {
      if (
        selected instanceof Array ||
        (typeof selected.length === 'number' && typeof selected !== 'string')
      ) {
        for (var i = 0; i < selected.length; i++) {
          var selItem = selected[i];
          if (selItem && selItem.fsName) {
            paths.push(String(selItem.fsName));
          } else if (typeof selItem === 'string' && selItem) {
            paths.push(selItem);
          }
        }
      } else if (selected.fsName) {
        paths.push(String(selected.fsName));
      } else if (typeof selected === 'string' && selected) {
        paths.push(selected);
      }
    }
    return {
      path: paths.length > 0 ? paths[0] : null,
      paths: paths
    };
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
  applyMultipleInstalledEffects: wrapCall(function (opts) {
    return applyMultipleInstalledEffectsAction(opts);
  }),
  setClipEffectParam: wrapCall(function (opts) {
    return setClipEffectParamAction(opts);
  }),
  setClipPlayheadRatio: wrapCall(function (opts) {
    return setClipPlayheadRatioAction(opts);
  }),
  moveClipEffectKeyframe: wrapCall(function (opts) {
    return moveClipEffectKeyframeAction(opts);
  }),
  removeClipEffectKeyframe: wrapCall(function (opts) {
    return removeClipEffectKeyframeAction(opts);
  }),
  ensureTransformEffect: wrapCall(function (opts) {
    return ensureTransformEffectAction(opts);
  }),
  removeClipEffect: wrapCall(function (opts) {
    return removeClipEffectAction(opts);
  }),
  reorderClipEffects: wrapCall(function (opts) {
    return reorderClipEffectsAction(opts);
  }),
  resetClipEffectComponent: wrapCall(function (opts) {
    return resetClipEffectComponentAction(opts);
  }),
  captureClipEffectsPreset: wrapCall(function (opts) {
    return captureClipEffectsPresetAction(opts);
  }),
  applyEffectStackPreset: wrapCall(function (opts) {
    return applyEffectStackPresetAction(opts);
  }),
  applyEffectPayloadFile: wrapCall(function (opts) {
    return applyEffectPayloadFileAction(opts);
  }),
  getConciergeTargetState: wrapCall(function () {
    return getConciergeTargetStateAction();
  }),
  dropBricksEffect: wrapCall(function (opts) {
    return dropBricksEffectAction(opts);
  }),
  getEtiquetteState: wrapCall(function () {
    return getEtiquetteStateAction();
  }),
  planEtiquetteTargets: wrapCall(function (opts) {
    return planEtiquetteTargetsAction(opts);
  }),
  renderEtiquetteTracks: wrapCall(function (opts) {
    return renderEtiquetteTracksAction(opts);
  }),
  placeEtiquetteLeveled: wrapCall(function (opts) {
    return placeEtiquetteLeveledAction(opts);
  }),
  getFolioProjectState: wrapCall(function () {
    return getFolioProjectStateAction();
  }),
  getFolioPlayhead: wrapCall(function () {
    return getFolioPlayheadAction();
  }),
  listFolioSequences: wrapCall(function () {
    return listFolioSequencesAction();
  }),
  goToFolioLocation: wrapCall(function (opts) {
    return goToFolioLocationAction(opts);
  }),
  getSequenceSnapshotInfo: wrapCall(function () {
    return getSequenceSnapshotInfoAction();
  }),
  executeValetTool: wrapCall(function (opts) {
    return executeValetToolAction(opts);
  }),
  captureSequenceFramePreview: wrapCall(function (opts) {
    return captureSequenceFramePreviewAction(opts);
  }),
  exportFramesAcrossRange: wrapCall(function (opts) {
    return exportFramesAcrossRangeAction(opts);
  }),
  captureTraySelection: wrapCall(function (opts) {
    return captureTraySelectionAction(opts);
  }),
  insertTraySelection: wrapCall(function (opts) {
    return insertTraySelectionAction(opts);
  }),
  dropBricksTray: wrapCall(function (opts) {
    return dropBricksTrayAction(opts);
  }),
  exportTrayPayloadToFile: wrapCall(function (opts) {
    return exportTrayPayloadToFileAction(opts);
  }),
  resolveTrayPlacementPlan: wrapCall(function (opts) {
    return resolveTrayPlacementPlanAction(opts);
  }),
  selectTrayAdjustmentTarget: wrapCall(function (opts) {
    return selectTrayAdjustmentTargetAction(opts);
  }),
  finalizeTrayAdjustmentTarget: wrapCall(function (opts) {
    return finalizeTrayAdjustmentTargetAction(opts);
  }),
};
