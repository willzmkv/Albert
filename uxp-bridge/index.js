(function () {
  'use strict';

  var PLUGIN_VERSION = '0.1.0';
  var PROTOCOL_VERSION = 1;
  var TICKS_PER_SEC = 254016000000;
  var HEARTBEAT_INTERVAL_MS = 5000;
  var POLL_TIMEOUT_MS = 12000;
  var QUEUE_ACTIVE_MS = 60;
  var QUEUE_IDLE_MS = 150;
  var MAX_TRACKED_REQ_IDS = 500;

  var networkDisabledForSession = false;
  var cachedEndpoint = null;
  var lastEndpointReadAt = 0;
  var lastHeartbeatAt = 0;
  var lastWorkAt = 0;
  var lastHttpFailureAt = 0;
  var lastFailedEndpointKey = '';
  var HTTP_FAILURE_COOLDOWN_MS = 10000;
  var handledIdsList = [];
  var handledIdsSet = new Set();

  function getPremiereApp() {
    try {
      return require('premierepro');
    } catch (err) {
      return null;
    }
  }

  function getUxpStorage() {
    try {
      var uxp = require('uxp');
      return uxp && uxp.storage ? uxp.storage : null;
    } catch (err) {
      return null;
    }
  }

  function isWindowsPath(p) {
    return /^[A-Za-z]:[\\/]/.test(String(p || '')) || /^\\\\/.test(String(p || ''));
  }

  function normalizeSlashes(p) {
    return String(p || '').replace(/\\/g, '/');
  }

  function pathJoin(base) {
    var sep = isWindowsPath(base) ? '\\' : '/';
    var parts = [String(base || '').replace(/[\\/]+$/, '')];
    for (var i = 1; i < arguments.length; i++) {
      var seg = String(arguments[i] || '').replace(/^[\\/]+|[\\/]+$/g, '');
      if (seg) parts.push(seg);
    }
    return parts.join(sep);
  }

  function pathDirname(p) {
    var s = String(p || '').replace(/[\\/]+$/, '');
    var idx = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
    if (idx < 0) return '';
    if (idx === 2 && /^[A-Za-z]:/.test(s)) return s.slice(0, 3);
    if (idx === 0) return '/';
    return s.slice(0, idx);
  }

  function pathBasename(p) {
    var s = String(p || '').replace(/[\\/]+$/, '');
    var idx = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
    return idx >= 0 ? s.slice(idx + 1) : s;
  }

  function toFileUrl(nativePath) {
    var raw = String(nativePath || '');
    if (/^file:\/\//i.test(raw)) return raw;
    var norm = normalizeSlashes(raw);
    if (/^[A-Za-z]:\//.test(norm)) {
      return encodeURI('file:///' + norm).replace(/#/g, '%23');
    }
    if (norm.charAt(0) === '/') {
      return encodeURI('file://' + norm).replace(/#/g, '%23');
    }
    return encodeURI('file:///' + norm).replace(/#/g, '%23');
  }

  function normalizeGuid(rawGuid) {
    if (rawGuid == null) return '';
    try {
      var s = typeof rawGuid.toString === 'function' ? String(rawGuid.toString()) : String(rawGuid);
      return s.replace(/^\{+|\}+$/g, '').trim().toLowerCase();
    } catch (err) {
      return '';
    }
  }

  async function toPproGuid(ppro, rawValue) {
    if (!rawValue) return { guidObj: null, mode: 'empty' };
    if (typeof rawValue === 'object') return { guidObj: rawValue, mode: 'object' };
    var rawStr = String(rawValue).trim();
    if (!rawStr) return { guidObj: null, mode: 'empty' };
    var norm = normalizeGuid(rawStr);
    var guidCls = ppro && ppro.Guid ? ppro.Guid : null;
    if (guidCls && typeof guidCls.fromString === 'function') {
      var candidates = [rawStr];
      if (norm && norm !== rawStr) candidates.push(norm);
      if (norm) candidates.push('{' + norm + '}');
      for (var i = 0; i < candidates.length; i++) {
        try {
          var parsed = guidCls.fromString(candidates[i]);
          if (parsed && typeof parsed.then === 'function') parsed = await parsed;
          if (parsed) {
            return { guidObj: parsed, mode: i === 2 ? 'fromString-braced' : 'fromString' };
          }
        } catch (errGuidParse) {}
      }
      return { guidObj: null, mode: 'fromString-failed' };
    }
    return { guidObj: null, mode: 'no-Guid.fromString' };
  }

  async function runLockedTransaction(project, buildFn, label) {
    var txResult;
    var hasLockedAccess = project && typeof project.lockedAccess === 'function';
    var exec = function () {
      txResult = project.executeTransaction(buildFn, label);
      return txResult;
    };
    if (hasLockedAccess) {
      await project.lockedAccess(exec);
    } else {
      exec();
    }
    if (txResult && typeof txResult.then === 'function') {
      txResult = await txResult;
    }
    return txResult;
  }

  function readTickTimeTicks(tObj) {
    if (!tObj) return null;
    try {
      if (tObj.ticks != null && String(tObj.ticks).trim() !== '') {
        return String(tObj.ticks).trim();
      }
      if (typeof tObj.ticksNumber === 'number' && Number.isFinite(tObj.ticksNumber)) {
        return String(Math.round(tObj.ticksNumber));
      }
      if (typeof tObj.seconds === 'number' && Number.isFinite(tObj.seconds)) {
        return String(Math.round(tObj.seconds * TICKS_PER_SEC));
      }
    } catch (err) {}
    return null;
  }

  function isPermissionNetworkError(err) {
    var msg = err && err.message ? String(err.message) : String(err || '');
    return /permission|not\s*allowed|not\s*permitted|denied|whitelist|manifest|security/i.test(msg);
  }

  function trackHandledRequestId(reqId) {
    if (!reqId) return;
    if (handledIdsSet.has(reqId)) return;
    handledIdsSet.add(reqId);
    handledIdsList.push(reqId);
    if (handledIdsList.length > MAX_TRACKED_REQ_IDS) {
      var oldest = handledIdsList.shift();
      handledIdsSet.delete(oldest);
    }
  }

  async function resolveBridgeDirNative(lfs) {
    try {
      if (typeof process !== 'undefined' && process && process.env && process.env.LOCALAPPDATA) {
        return pathJoin(process.env.LOCALAPPDATA, 'Albert', 'uxp-bridge');
      }
    } catch (errEnv) {}

    var candidateBase = '';
    try {
      if (lfs && typeof lfs.getPluginFolder === 'function') {
        var pluginFolder = await lfs.getPluginFolder();
        if (pluginFolder && pluginFolder.nativePath) {
          candidateBase = String(pluginFolder.nativePath);
        }
      }
    } catch (errPlugin) {}

    if (!candidateBase) {
      try {
        if (lfs && typeof lfs.getDataFolder === 'function') {
          var dataFolder = await lfs.getDataFolder();
          if (dataFolder && dataFolder.nativePath) {
            candidateBase = String(dataFolder.nativePath);
          }
        }
      } catch (errData) {}
    }

    if (candidateBase) {
      if (/[\\/]AppData[\\/]Roaming[\\/].*$/i.test(candidateBase)) {
        return candidateBase.replace(
          /[\\/]AppData[\\/]Roaming[\\/].*$/i,
          '\\AppData\\Local\\Albert\\uxp-bridge'
        );
      }
      if (/\/Library\/Application Support\/.*$/i.test(candidateBase)) {
        return candidateBase.replace(
          /\/Library\/Application Support\/.*$/i,
          '/Library/Application Support/Albert/uxp-bridge'
        );
      }
      return pathJoin(candidateBase, 'albert-uxp-bridge');
    }

    try {
      if (typeof process !== 'undefined' && process && process.env) {
        if (process.env.USERPROFILE) {
          return pathJoin(process.env.USERPROFILE, 'AppData', 'Local', 'Albert', 'uxp-bridge');
        }
        if (process.env.HOME) {
          return pathJoin(process.env.HOME, '.albert', 'uxp-bridge');
        }
      }
    } catch (errFallback) {}

    return 'albert-uxp-bridge';
  }

  async function ensureFolderRecursive(lfs, nativeDirPath) {
    var url = toFileUrl(nativeDirPath);
    try {
      var existing = await lfs.getEntryWithUrl(url);
      if (existing && existing.isFolder) return existing;
    } catch (errNotFound) {}

    var parentPath = pathDirname(nativeDirPath);
    var leafName = pathBasename(nativeDirPath);
    if (!parentPath || parentPath === nativeDirPath || !leafName) {
      return await lfs.getEntryWithUrl(url);
    }

    var parentFolder = await ensureFolderRecursive(lfs, parentPath);
    try {
      return await parentFolder.createFolder(leafName);
    } catch (errCreate) {
      return await lfs.getEntryWithUrl(url);
    }
  }

  async function readJsonFileSafe(lfs, storage, filePath) {
    try {
      var entry = await lfs.getEntryWithUrl(toFileUrl(filePath));
      if (!entry || entry.isFolder) return null;
      var readOpts = storage && storage.formats ? { format: storage.formats.utf8 } : undefined;
      var raw = await entry.read(readOpts);
      if (!raw || typeof raw !== 'string') return null;
      return JSON.parse(raw.replace(/^\uFEFF/, ''));
    } catch (err) {
      return null;
    }
  }

  async function writeJsonAtomic(lfs, folderEntry, fileName, dataObj) {
    var payloadStr = JSON.stringify(dataObj);
    var tmpName = '.tmp-' + Date.now() + '-' + Math.random().toString(16).slice(2) + '.json';
    var tmpFile = await folderEntry.createFile(tmpName, { overwrite: true });
    await tmpFile.write(payloadStr);
    try {
      if (typeof tmpFile.moveTo === 'function') {
        await tmpFile.moveTo(folderEntry, { newName: fileName, overwrite: true });
        return;
      }
    } catch (errMove) {}

    var directFile = await folderEntry.createFile(fileName, { overwrite: true });
    await directFile.write(payloadStr);
    try {
      if (typeof tmpFile.delete === 'function') await tmpFile.delete();
    } catch (errDel) {}
  }

  async function resolveActiveAppVersion() {
    try {
      var ppro = getPremiereApp();
      if (ppro && ppro.AppInfo && typeof ppro.AppInfo.getAppVersion === 'function') {
        return String(await ppro.AppInfo.getAppVersion());
      }
      var uxp = require('uxp');
      if (uxp && uxp.host && uxp.host.version) {
        return String(uxp.host.version);
      }
    } catch (err) {}
    return '';
  }

  async function findOrCreateBinSegments(ppro, project, rootFolder, segments) {
    var segList = Array.isArray(segments) && segments.length > 0 ? segments : ['Trays'];
    var curFolder = rootFolder;
    for (var i = 0; i < segList.length; i++) {
      var segName = String(segList[i] || '').trim();
      if (!segName) continue;
      var items = (await curFolder.getItems()) || [];
      var foundFolder = null;
      for (var k = 0; k < items.length; k++) {
        var it = items[k];
        if (!it || String(it.name || '') !== segName) continue;
        var castFolder =
          ppro.FolderItem && typeof ppro.FolderItem.cast === 'function'
            ? ppro.FolderItem.cast(it)
            : typeof it.getItems === 'function'
              ? it
              : null;
        if (castFolder) {
          foundFolder = castFolder;
          break;
        }
      }
      if (!foundFolder) {
        if (typeof curFolder.createBin === 'function') {
          foundFolder = await curFolder.createBin(segName, false);
        } else if (typeof curFolder.createBinAction === 'function') {
          await runLockedTransaction(
            project,
            function (compound) {
              compound.addAction(curFolder.createBinAction(segName, false));
            },
            'Albert UXP Create Bin'
          );
          var retryItems = (await curFolder.getItems()) || [];
          for (var r = 0; r < retryItems.length; r++) {
            var rit = retryItems[r];
            if (rit && String(rit.name || '') === segName && typeof rit.getItems === 'function') {
              foundFolder = rit;
              break;
            }
          }
        }
      }
      if (foundFolder) curFolder = foundFolder;
    }
    return curFolder;
  }

  function readProjectItemDiag(ppro, item) {
    if (!item) return { name: '', isFolder: false, isSequence: false };
    var name = '';
    try {
      name = item.name != null ? String(item.name) : '';
    } catch (eN) {}
    var folderCast = ppro && ppro.FolderItem && typeof ppro.FolderItem.cast === 'function' ? ppro.FolderItem.cast : null;
    var asFolder = null;
    try {
      asFolder = (folderCast && folderCast(item)) || (typeof item.getItems === 'function' ? item : null);
    } catch (eF) {}
    return {
      name: name,
      isFolder: Boolean(asFolder),
      item: item,
      asFolder: asFolder
    };
  }

  function snapshotFolderItemsMeta(items) {
    var set = new Set();
    var nameCounts = {};
    var arr = Array.isArray(items) ? items : [];
    for (var i = 0; i < arr.length; i++) {
      var it = arr[i];
      if (!it) continue;
      set.add(it);
      var key = '';
      try {
        if (it.guid != null) key = 'g:' + normalizeGuid(it.guid);
        else if (it.nodeId != null) key = 'n:' + String(it.nodeId);
        else if (it.treePath != null) key = 't:' + String(it.treePath);
      } catch (eK) {}
      if (key) set.add(key);
      var nm = '';
      try {
        nm = it.name != null ? String(it.name) : '';
      } catch (eNm) {}
      if (nm) nameCounts[nm] = (nameCounts[nm] || 0) + 1;
    }
    return { refsAndIds: set, nameCounts: nameCounts };
  }

  function filterNewFolderItems(items, snapshot, excludeItems) {
    var arr = Array.isArray(items) ? items : [];
    var seenNames = {};
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      var it = arr[i];
      if (!it) continue;
      var excluded = false;
      if (Array.isArray(excludeItems)) {
        for (var ex = 0; ex < excludeItems.length; ex++) {
          if (excludeItems[ex] && it === excludeItems[ex]) {
            excluded = true;
            break;
          }
        }
      }
      if (excluded) continue;

      if (snapshot && snapshot.refsAndIds && snapshot.refsAndIds.has(it)) continue;
      var key = '';
      try {
        if (it.guid != null) key = 'g:' + normalizeGuid(it.guid);
        else if (it.nodeId != null) key = 'n:' + String(it.nodeId);
        else if (it.treePath != null) key = 't:' + String(it.treePath);
      } catch (eK) {}
      if (key && snapshot && snapshot.refsAndIds && snapshot.refsAndIds.has(key)) continue;

      var nm = '';
      try {
        nm = it.name != null ? String(it.name) : '';
      } catch (eNm) {}
      if (!key && nm && snapshot && snapshot.nameCounts) {
        var prevCnt = snapshot.nameCounts[nm] || 0;
        var curSeen = seenNames[nm] || 0;
        seenNames[nm] = curSeen + 1;
        if (curSeen < prevCnt) continue;
      }
      out.push(it);
    }
    return out;
  }

  async function inspectClipSequenceFlag(ppro, item) {
    if (!item) return { isSequence: false, clipItem: null };
    try {
      var clipCast = ppro && ppro.ClipProjectItem && typeof ppro.ClipProjectItem.cast === 'function'
        ? ppro.ClipProjectItem.cast(item)
        : item;
      var target = clipCast || item;
      if (target && typeof target.isSequence === 'function') {
        return { isSequence: Boolean(await target.isSequence()), clipItem: target };
      }
    } catch (errSeqFlag) {}
    return { isSequence: false, clipItem: item };
  }

  async function collectFolderTreeDiag(ppro, folderItem, depth) {
    var out = [];
    if (!folderItem || typeof folderItem.getItems !== 'function' || depth > 4) return out;
    try {
      var items = (await folderItem.getItems()) || [];
      for (var i = 0; i < items.length; i++) {
        var info = readProjectItemDiag(ppro, items[i]);
        var seqCheck = info.isFolder ? { isSequence: false } : await inspectClipSequenceFlag(ppro, items[i]);
        out.push({ name: info.name, isFolder: info.isFolder, isSequence: seqCheck.isSequence });
        if (info.asFolder) {
          var sub = await collectFolderTreeDiag(ppro, info.asFolder, depth + 1);
          for (var s = 0; s < sub.length; s++) out.push(sub[s]);
        }
      }
    } catch (eDiag) {}
    return out;
  }

  async function scanFolderTreeForSequence(ppro, project, folderItem, beforeSeqIds, wantSeqName, wantSeqGuid, depth) {
    if (!folderItem || typeof folderItem.getItems !== 'function' || depth > 4) return null;
    try {
      var items = (await folderItem.getItems()) || [];
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        var info = readProjectItemDiag(ppro, it);
        if (info.asFolder) {
          var nested = await scanFolderTreeForSequence(
            ppro,
            project,
            info.asFolder,
            beforeSeqIds,
            wantSeqName,
            wantSeqGuid,
            depth + 1
          );
          if (nested) return nested;
          continue;
        }
        var seqMeta = await inspectClipSequenceFlag(ppro, it);
        if (seqMeta.isSequence) {
          if (seqMeta.clipItem && typeof seqMeta.clipItem.getSequence === 'function') {
            try {
              var directSeq = await seqMeta.clipItem.getSequence();
              if (directSeq) return directSeq;
            } catch (eGetSeq) {}
          }
          if (wantSeqGuid && typeof project.getSequence === 'function') {
            try {
              var parsedSub = await toPproGuid(ppro, wantSeqGuid);
              var byGuid = parsedSub.guidObj ? await project.getSequence(parsedSub.guidObj) : null;
              if (!byGuid && parsedSub.mode === 'no-Guid.fromString') {
                byGuid = await project.getSequence(wantSeqGuid);
              }
              if (byGuid) return byGuid;
            } catch (eByG) {}
          }
          var curSeqs = (await project.getSequences()) || [];
          for (var c = 0; c < curSeqs.length; c++) {
            var sq = curSeqs[c];
            if (!sq) continue;
            var sg = normalizeGuid(sq.guid);
            if ((sg && !beforeSeqIds.has(sg)) || (info.name && String(sq.name || '') === info.name)) {
              return sq;
            }
          }
        }
      }
    } catch (errScan) {}
    return null;
  }

  async function findImportedSequenceOnce(ppro, project, beforeSeqIds, wantSeqName, rawSeqGuid, searchFolders) {
    var wantGuidNorm = normalizeGuid(rawSeqGuid);
    try {
      var afterSeqs = (await project.getSequences()) || [];
      var fallbackCandidate = null;
      for (var a = 0; a < afterSeqs.length; a++) {
        var cand = afterSeqs[a];
        if (!cand) continue;
        var cg = normalizeGuid(cand.guid);
        if (cg && !beforeSeqIds.has(cg)) {
          if (wantGuidNorm && cg === wantGuidNorm) return cand;
          if (wantSeqName && String(cand.name || '') === wantSeqName) return cand;
          if (!fallbackCandidate) fallbackCandidate = cand;
        }
      }
      if (fallbackCandidate) return fallbackCandidate;
    } catch (eSeqList) {}

    if (rawSeqGuid && typeof project.getSequence === 'function') {
      var parsedLookup = await toPproGuid(ppro, rawSeqGuid);
      var lookupArgs = [];
      if (parsedLookup.guidObj) {
        lookupArgs.push(parsedLookup.guidObj);
      } else if (parsedLookup.mode === 'no-Guid.fromString') {
        lookupArgs.push(String(rawSeqGuid));
        if (wantGuidNorm) {
          lookupArgs.push(wantGuidNorm);
          lookupArgs.push('{' + wantGuidNorm + '}');
        }
      }
      for (var g = 0; g < lookupArgs.length; g++) {
        try {
          var directSeq = await project.getSequence(lookupArgs[g]);
          if (directSeq) {
            var dg = normalizeGuid(directSeq.guid);
            if (!dg || !beforeSeqIds.has(dg)) return directSeq;
          }
        } catch (eGetS) {}
      }
    }

    if (Array.isArray(searchFolders)) {
      for (var f = 0; f < searchFolders.length; f++) {
        if (!searchFolders[f]) continue;
        var hit = await scanFolderTreeForSequence(
          ppro,
          project,
          searchFolders[f],
          beforeSeqIds,
          wantSeqName,
          rawSeqGuid ? String(rawSeqGuid) : '',
          0
        );
        if (hit) return hit;
      }
    }
    return null;
  }

  function safeSummaryValue(val) {
    if (val === undefined) return 'undef';
    if (val === null) return null;
    if (typeof val === 'boolean' || typeof val === 'number' || typeof val === 'string') return val;
    if (Array.isArray(val)) return 'arr:' + val.length;
    if (typeof val === 'object') {
      try {
        if (typeof val.toString === 'function' && val.toString !== Object.prototype.toString) {
          return String(val.toString());
        }
        return 'obj:' + Object.keys(val).slice(0, 6).join(',');
      } catch (eObj) {}
    }
    return String(val);
  }

  async function moveNonSequenceItemsToBin(ppro, project, srcFolderItem, destBin, depth) {
    if (!srcFolderItem || typeof srcFolderItem.getItems !== 'function' || depth > 4) return;
    var items = (await srcFolderItem.getItems()) || [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!it) continue;
      var info = readProjectItemDiag(ppro, it);
      if (info.asFolder) {
        if (destBin && info.asFolder === destBin) continue;
        await moveNonSequenceItemsToBin(ppro, project, info.asFolder, destBin, depth + 1);
        var remSub = [];
        try {
          remSub = (await info.asFolder.getItems()) || [];
        } catch (eRemS) {}
        if (remSub.length === 0 && typeof srcFolderItem.createRemoveItemAction === 'function') {
          try {
            await runLockedTransaction(
              project,
              function (compound) {
                compound.addAction(srcFolderItem.createRemoveItemAction(info.asFolder));
              },
              'Albert UXP Remove Subfolder'
            );
          } catch (eRmSub) {}
        }
        continue;
      }

      var seqMeta = await inspectClipSequenceFlag(ppro, it);
      if (seqMeta.isSequence) continue;
      if (destBin && typeof srcFolderItem.createMoveItemAction === 'function') {
        try {
          await runLockedTransaction(
            project,
            function (compound) {
              compound.addAction(srcFolderItem.createMoveItemAction(it, destBin));
            },
            'Albert UXP Move Tray Asset'
          );
        } catch (errMove) {}
      }
    }
  }

  async function cleanupImportedArtifacts(
    ppro,
    project,
    rootFolder,
    beforeRootSnapshot,
    tempBin,
    importedSeq,
    openedTempSeq,
    activeSeq,
    targetBinSegments
  ) {
    try {
      if (openedTempSeq && importedSeq && typeof project.closeSequence === 'function') {
        try {
          await project.closeSequence(importedSeq);
        } catch (errCloseSeq) {}
      }
      if (openedTempSeq && activeSeq && typeof project.setActiveSequence === 'function') {
        try {
          await project.setActiveSequence(activeSeq);
        } catch (errSetActive) {}
      }

      var folderCast = ppro.FolderItem && typeof ppro.FolderItem.cast === 'function' ? ppro.FolderItem.cast : null;
      var rootFolderItem = (folderCast && folderCast(rootFolder)) || rootFolder;
      var tempFolderItem = tempBin ? ((folderCast && folderCast(tempBin)) || tempBin) : null;
      var destBin = await findOrCreateBinSegments(ppro, project, rootFolderItem, targetBinSegments);
      var firstTraySeg =
        Array.isArray(targetBinSegments) && targetBinSegments.length > 0 && targetBinSegments[0]
          ? String(targetBinSegments[0]).trim()
          : 'Trays';

      if (tempFolderItem) {
        await moveNonSequenceItemsToBin(ppro, project, tempFolderItem, destBin, 0);
      }

      var newRootItemsBeforeDel = filterNewFolderItems(
        rootFolderItem ? await rootFolderItem.getItems() : [],
        beforeRootSnapshot,
        tempFolderItem ? [tempFolderItem, destBin] : [destBin]
      );
      var newRootFoldersToPrune = [];
      for (var nr = 0; nr < newRootItemsBeforeDel.length; nr++) {
        var nrItem = newRootItemsBeforeDel[nr];
        var nrInfo = readProjectItemDiag(ppro, nrItem);
        if (nrInfo.asFolder) {
          if (nrInfo.name && nrInfo.name === firstTraySeg) continue;
          await moveNonSequenceItemsToBin(ppro, project, nrInfo.asFolder, destBin, 0);
          newRootFoldersToPrune.push(nrInfo.asFolder);
        } else {
          var nrSeqMeta = await inspectClipSequenceFlag(ppro, nrItem);
          if (!nrSeqMeta.isSequence && destBin && rootFolderItem && typeof rootFolderItem.createMoveItemAction === 'function') {
            try {
              await runLockedTransaction(
                project,
                function (compound) {
                  compound.addAction(rootFolderItem.createMoveItemAction(nrItem, destBin));
                },
                'Albert UXP Move Root Tray Asset'
              );
            } catch (errMoveRoot) {}
          }
        }
      }

      if (importedSeq && typeof project.deleteSequence === 'function') {
        try {
          await project.deleteSequence(importedSeq);
        } catch (errDelSeq) {}
      }

      if (openedTempSeq && activeSeq && typeof project.setActiveSequence === 'function') {
        try {
          await project.setActiveSequence(activeSeq);
        } catch (errRestoreActive) {}
      }

      if (tempFolderItem) {
        try {
          var remainingTemp = (await tempFolderItem.getItems()) || [];
          if (remainingTemp.length === 0 && rootFolderItem && typeof rootFolderItem.createRemoveItemAction === 'function') {
            await runLockedTransaction(
              project,
              function (compound) {
                compound.addAction(rootFolderItem.createRemoveItemAction(tempFolderItem));
              },
              'Albert UXP Remove Temp Bin'
            );
          }
        } catch (errRmTemp) {}
      }

      for (var pf = 0; pf < newRootFoldersToPrune.length; pf++) {
        var pruneFolder = newRootFoldersToPrune[pf];
        try {
          var remWrap = (await pruneFolder.getItems()) || [];
          if (remWrap.length === 0 && rootFolderItem && typeof rootFolderItem.createRemoveItemAction === 'function') {
            await runLockedTransaction(
              project,
              function (compound) {
                compound.addAction(rootFolderItem.createRemoveItemAction(pruneFolder));
              },
              'Albert UXP Remove Wrapper Bin'
            );
          }
        } catch (errRmWrap) {}
      }
    } catch (errCleanup) {}
  }

  async function cloneAdjustmentSequenceClip(payload) {
    var ppro = getPremiereApp();
    if (!ppro || !ppro.Project) {
      return { ok: false, code: 'UXP_PPRO_UNAVAILABLE', message: 'API UXP do Premiere indisponivel.' };
    }
    if (!payload || !payload.sequencePrprojPath) {
      return { ok: false, code: 'INVALID_PAYLOAD', message: 'sequencePrprojPath ausente.' };
    }

    var project = await ppro.Project.getActiveProject();
    if (!project) {
      return { ok: false, code: 'NO_PROJECT', message: 'Nenhum projeto aberto no Premiere.' };
    }
    var activeSeq = await project.getActiveSequence();
    if (!activeSeq) {
      return { ok: false, code: 'NO_SEQUENCE', message: 'Nenhuma sequencia ativa no Premiere.' };
    }

    var reqGuid = normalizeGuid(payload.targetSequenceGuid);
    if (reqGuid) {
      var activeGuid = normalizeGuid(activeSeq.guid);
      if (activeGuid && activeGuid !== reqGuid) {
        return {
          ok: false,
          code: 'SEQUENCE_MISMATCH',
          message: 'Sequencia ativa divergente (' + activeGuid + ' != ' + reqGuid + ').'
        };
      }
    }

    var targetVIdx = Number(payload.targetVideoTrackIndex);
    var trackCount = Number(await activeSeq.getVideoTrackCount());
    if (!Number.isFinite(targetVIdx) || targetVIdx < 0 || targetVIdx >= trackCount) {
      return {
        ok: false,
        code: 'TRACK_OUT_OF_RANGE',
        message: 'Trilha de video alvo fora dos limites: ' + String(payload.targetVideoTrackIndex)
      };
    }

    var folderCast = ppro.FolderItem && typeof ppro.FolderItem.cast === 'function' ? ppro.FolderItem.cast : null;
    var rootFolder = await project.getRootItem();
    var rootFolderItem = (folderCast && folderCast(rootFolder)) || rootFolder;
    var beforeRootItems = rootFolderItem && typeof rootFolderItem.getItems === 'function'
      ? (await rootFolderItem.getItems()) || []
      : [];
    var beforeRootSnapshot = snapshotFolderItemsMeta(beforeRootItems);

    var beforeSeqs = (await project.getSequences()) || [];
    var beforeSeqIds = new Set();
    for (var s = 0; s < beforeSeqs.length; s++) {
      var sg = normalizeGuid(beforeSeqs[s] && beforeSeqs[s].guid);
      if (sg) beforeSeqIds.add(sg);
    }

    var wantSeqName = payload.sequenceName ? String(payload.sequenceName) : '';
    var rawSeqGuid = payload.sequenceGuid ? String(payload.sequenceGuid) : '';
    var parsedSeqGuid = rawSeqGuid ? await toPproGuid(ppro, rawSeqGuid) : { guidObj: null, mode: 'empty' };
    var impSeqRes = 'not-attempted';
    var impFilesRes = 'not-attempted';
    var tempBin = null;
    var importedSeq = null;
    var openedTempSeq = false;

    try {
      if (rawSeqGuid && typeof project.importSequences === 'function') {
        try {
          var importGuidArg = parsedSeqGuid.guidObj || rawSeqGuid;
          impSeqRes = await project.importSequences(String(payload.sequencePrprojPath), [importGuidArg]);
        } catch (errImpSeq) {
          impSeqRes = 'err:' + (errImpSeq && errImpSeq.message ? String(errImpSeq.message) : String(errImpSeq));
        }

        var postSeqRootItems = rootFolderItem && typeof rootFolderItem.getItems === 'function'
          ? (await rootFolderItem.getItems()) || []
          : [];
        var postSeqNewRoots = filterNewFolderItems(postSeqRootItems, beforeRootSnapshot, null);
        importedSeq = await findImportedSequenceOnce(
          ppro,
          project,
          beforeSeqIds,
          wantSeqName,
          rawSeqGuid,
          postSeqNewRoots
        );
        for (var pollIdx = 0; pollIdx < 4 && !importedSeq; pollIdx++) {
          await delayMs(40);
          var pollRoots = rootFolderItem && typeof rootFolderItem.getItems === 'function'
            ? filterNewFolderItems((await rootFolderItem.getItems()) || [], beforeRootSnapshot, null)
            : [];
          importedSeq = await findImportedSequenceOnce(
            ppro,
            project,
            beforeSeqIds,
            wantSeqName,
            rawSeqGuid,
            pollRoots
          );
        }
      }

      if (!importedSeq) {
        var tempBinName = '_AlbertUxpTmp_' + Date.now() + '_' + Math.floor(Math.random() * 10000);
        if (typeof rootFolder.createBin === 'function') {
          tempBin = await rootFolder.createBin(tempBinName, true);
        } else if (typeof rootFolder.createBinAction === 'function') {
          await runLockedTransaction(
            project,
            function (compound) {
              compound.addAction(rootFolder.createBinAction(tempBinName, true));
            },
            'Albert UXP Create Temp Bin'
          );
        }
        if (!tempBin && rootFolderItem && typeof rootFolderItem.getItems === 'function') {
          var rootScan = (await rootFolderItem.getItems()) || [];
          for (var ri = 0; ri < rootScan.length; ri++) {
            if (rootScan[ri] && String(rootScan[ri].name || '') === tempBinName) {
              tempBin = rootScan[ri];
              break;
            }
          }
        }

        if (tempBin && typeof project.importFiles === 'function') {
          try {
            impFilesRes = await project.importFiles([String(payload.sequencePrprojPath)], true, tempBin, false);
          } catch (errImpFiles) {
            impFilesRes = 'err:' + (errImpFiles && errImpFiles.message ? String(errImpFiles.message) : String(errImpFiles));
          }
        }

        var postFilesNewRoots = rootFolderItem && typeof rootFolderItem.getItems === 'function'
          ? filterNewFolderItems((await rootFolderItem.getItems()) || [], beforeRootSnapshot, tempBin ? [tempBin] : null)
          : [];
        var tempFolderForScan = tempBin ? ((folderCast && folderCast(tempBin)) || tempBin) : null;
        var scanList = tempFolderForScan ? [tempFolderForScan].concat(postFilesNewRoots) : postFilesNewRoots;
        importedSeq = await findImportedSequenceOnce(
          ppro,
          project,
          beforeSeqIds,
          wantSeqName,
          rawSeqGuid,
          scanList
        );
      }

      if (!importedSeq) {
        var diagAfterSeqs = [];
        try {
          diagAfterSeqs = (await project.getSequences()) || [];
        } catch (eDiagSeq) {}
        var diagRootNew = rootFolderItem && typeof rootFolderItem.getItems === 'function'
          ? filterNewFolderItems((await rootFolderItem.getItems()) || [], beforeRootSnapshot, tempBin ? [tempBin] : null)
          : [];
        var diagNewRootList = [];
        for (var dr = 0; dr < diagRootNew.length; dr++) {
          var drInfo = readProjectItemDiag(ppro, diagRootNew[dr]);
          var drSeq = drInfo.isFolder ? { isSequence: false } : await inspectClipSequenceFlag(ppro, diagRootNew[dr]);
          diagNewRootList.push({ name: drInfo.name, isFolder: drInfo.isFolder, isSequence: drSeq.isSequence });
        }
        var diagTempBinItems = tempBin
          ? await collectFolderTreeDiag(ppro, (folderCast && folderCast(tempBin)) || tempBin, 0)
          : [];

        await cleanupImportedArtifacts(
          ppro,
          project,
          rootFolder,
          beforeRootSnapshot,
          tempBin,
          null,
          false,
          activeSeq,
          payload.targetBinSegments
        );
        return {
          ok: false,
          code: 'IMPORTED_SEQUENCE_NOT_FOUND',
          message:
            'Sequencia sintetica importada nao encontrada. diag=' +
            JSON.stringify({
              seqGuid: rawSeqGuid,
              guidMode: parsedSeqGuid.mode,
              impSeqRes: safeSummaryValue(impSeqRes),
              impFilesRes: safeSummaryValue(impFilesRes),
              beforeSeqCount: beforeSeqs.length,
              afterSeqCount: diagAfterSeqs.length,
              newRootItems: diagNewRootList,
              tempBinItems: diagTempBinItems
            })
        };
      }

      var clipConst = ppro.Constants && ppro.Constants.TrackItemType ? ppro.Constants.TrackItemType.CLIP : 1;
      var srcTrack = await importedSeq.getVideoTrack(0);
      var srcItems = srcTrack ? (await srcTrack.getTrackItems(clipConst, false)) || [] : [];
      if ((!srcTrack || srcItems.length === 0) && typeof project.openSequence === 'function') {
        try {
          await project.openSequence(importedSeq);
          openedTempSeq = true;
          srcTrack = await importedSeq.getVideoTrack(0);
          srcItems = srcTrack ? (await srcTrack.getTrackItems(clipConst, false)) || [] : [];
        } catch (errOpenSeq) {}
      }

      var srcTrackItem = srcItems.length > 0 ? srcItems[0] : null;
      if (!srcTrackItem) {
        await cleanupImportedArtifacts(
          ppro,
          project,
          rootFolder,
          beforeRootSnapshot,
          tempBin,
          importedSeq,
          openedTempSeq,
          activeSeq,
          payload.targetBinSegments
        );
        return {
          ok: false,
          code: 'SOURCE_TRACK_ITEM_MISSING',
          message: 'Clipe template nao encontrado em V1 da sequencia importada.'
        };
      }

      var srcIsAdj = Boolean(await srcTrackItem.isAdjustmentLayer());
      if (!srcIsAdj) {
        await cleanupImportedArtifacts(
          ppro,
          project,
          rootFolder,
          beforeRootSnapshot,
          tempBin,
          importedSeq,
          openedTempSeq,
          activeSeq,
          payload.targetBinSegments
        );
        return {
          ok: false,
          code: 'NOT_ADJUSTMENT_LAYER',
          message: 'Clipe importado no template nao preservou isAdjustmentLayer.'
        };
      }

      if (openedTempSeq && typeof project.setActiveSequence === 'function') {
        try {
          await project.setActiveSequence(activeSeq);
        } catch (errSwitchBack) {}
      }

      var destTrack = await activeSeq.getVideoTrack(targetVIdx);
      var beforeDestItems = destTrack ? (await destTrack.getTrackItems(clipConst, false)) || [] : [];
      var beforeSigCounts = {};
      for (var b = 0; b < beforeDestItems.length; b++) {
        var bi = beforeDestItems[b];
        if (!bi) continue;
        var bStart = readTickTimeTicks(typeof bi.getStartTime === 'function' ? await bi.getStartTime() : null) || '';
        var bEnd = readTickTimeTicks(typeof bi.getEndTime === 'function' ? await bi.getEndTime() : null) || '';
        var bSig = bStart + '|' + bEnd;
        beforeSigCounts[bSig] = (beforeSigCounts[bSig] || 0) + 1;
      }

      var targetStartNum = Number(payload.targetStartTicks || 0);
      var srcStartTicks = readTickTimeTicks(
        typeof srcTrackItem.getStartTime === 'function' ? await srcTrackItem.getStartTime() : null
      );
      var srcStartNum = srcStartTicks !== null && Number.isFinite(Number(srcStartTicks)) ? Number(srcStartTicks) : 0;
      var startDeltaNum = Math.round(targetStartNum - srcStartNum);
      var srcTrackIdxRaw = typeof srcTrackItem.getTrackIndex === 'function' ? await srcTrackItem.getTrackIndex() : 0;
      var srcTrackIdx = Number.isFinite(Number(srcTrackIdxRaw)) ? Number(srcTrackIdxRaw) : 0;
      var vTrackOffset = targetVIdx - srcTrackIdx;

      var editor = ppro.SequenceEditor.getEditor(activeSeq);
      var startTime = ppro.TickTime.createWithTicks(String(startDeltaNum));
      var cloneTxOk = true;

      var resTx = await runLockedTransaction(
        project,
        function (compound) {
          compound.addAction(
            editor.createCloneTrackItemAction(srcTrackItem, startTime, vTrackOffset, 0, true, false)
          );
        },
        'Albert Tray Adjustment Clone'
      );
      if (resTx === false) cloneTxOk = false;
      if (!cloneTxOk) {
        await cleanupImportedArtifacts(
          ppro,
          project,
          rootFolder,
          beforeRootSnapshot,
          tempBin,
          importedSeq,
          openedTempSeq,
          activeSeq,
          payload.targetBinSegments
        );
        return {
          ok: false,
          code: 'CLONE_TX_FAILED',
          message: 'executeTransaction retornou false ao clonar clipe de ajuste.'
        };
      }

      var afterDestItems = destTrack ? (await destTrack.getTrackItems(clipConst, false)) || [] : [];
      var tolTicks = Math.max(2000, Number(payload.frameRateTicks) || 8500000000);
      var clonedItem = null;
      var bestDist = Infinity;
      for (var d = 0; d < afterDestItems.length; d++) {
        var di = afterDestItems[d];
        if (!di) continue;
        var stTk = readTickTimeTicks(typeof di.getStartTime === 'function' ? await di.getStartTime() : null);
        var enTk = readTickTimeTicks(typeof di.getEndTime === 'function' ? await di.getEndTime() : null);
        var sig = (stTk || '') + '|' + (enTk || '');
        if ((beforeSigCounts[sig] || 0) > 0) {
          beforeSigCounts[sig] -= 1;
          continue;
        }
        var dist = stTk !== null ? Math.abs(Number(stTk) - targetStartNum) : 0;
        if (stTk === null || dist <= tolTicks) {
          if (dist < bestDist) {
            bestDist = dist;
            clonedItem = di;
          }
        }
      }
      if (!clonedItem) {
        for (var d2 = 0; d2 < afterDestItems.length; d2++) {
          var di2 = afterDestItems[d2];
          if (!di2) continue;
          var stTk2 = readTickTimeTicks(await di2.getStartTime());
          if (stTk2 !== null && Math.abs(Number(stTk2) - targetStartNum) <= tolTicks) {
            clonedItem = di2;
            break;
          }
        }
      }
      if (!clonedItem) {
        await cleanupImportedArtifacts(
          ppro,
          project,
          rootFolder,
          beforeRootSnapshot,
          tempBin,
          importedSeq,
          openedTempSeq,
          activeSeq,
          payload.targetBinSegments
        );
        return {
          ok: false,
          code: 'CLONED_ITEM_NOT_FOUND',
          message: 'Clipe clonado nao localizado na trilha destino.'
        };
      }

      var clonedStart = await clonedItem.getStartTime();
      var clonedEnd = await clonedItem.getEndTime();
      var clonedIsAdj = Boolean(await clonedItem.isAdjustmentLayer());
      var clonedStartTicks = readTickTimeTicks(clonedStart) || String(Math.round(targetStartNum));
      var clonedEndTicks = readTickTimeTicks(clonedEnd) || clonedStartTicks;

      await cleanupImportedArtifacts(
        ppro,
        project,
        rootFolder,
        beforeRootSnapshot,
        tempBin,
        importedSeq,
        openedTempSeq,
        activeSeq,
        payload.targetBinSegments
      );

      return {
        ok: true,
        trackIndex: targetVIdx,
        startTicks: clonedStartTicks,
        endTicks: clonedEndTicks,
        isAdjustmentLayer: clonedIsAdj
      };
    } catch (errClone) {
      await cleanupImportedArtifacts(
        ppro,
        project,
        rootFolder,
        beforeRootSnapshot,
        tempBin,
        importedSeq,
        openedTempSeq,
        activeSeq,
        payload.targetBinSegments
      );
      return {
        ok: false,
        code: 'UXP_CLONE_FAILED',
        message: errClone && errClone.message ? String(errClone.message) : String(errClone)
      };
    }
  }

  function mapTemporalInterpModeValue(rawMode) {
    if (typeof rawMode === 'number' && Number.isFinite(rawMode)) {
      return Math.round(rawMode);
    }
    var s = String(rawMode == null ? '' : rawMode).trim().toUpperCase();
    if (!s) return null;
    if (/^-?\d+$/.test(s)) return Number(s);
    if (s.indexOf('HOLD') >= 0) return 4;
    if (s.indexOf('BEZIER') >= 0) return 5;
    if (s.indexOf('LINEAR') >= 0) return 0;
    if (s.indexOf('TIME_TRANSITION_START') >= 0) return 7;
    if (s.indexOf('TIME_TRANSITION_END') >= 0) return 8;
    if (s.indexOf('TIME') >= 0) return 6;
    return null;
  }

  function readPointXY(rawPt) {
    if (!rawPt || typeof rawPt !== 'object') return null;
    if (Array.isArray(rawPt) && rawPt.length >= 2) {
      var ax = Number(rawPt[0]);
      var ay = Number(rawPt[1]);
      return Number.isFinite(ax) && Number.isFinite(ay) ? [ax, ay] : null;
    }
    var ox = rawPt.x !== undefined ? Number(rawPt.x) : NaN;
    var oy = rawPt.y !== undefined ? Number(rawPt.y) : NaN;
    return Number.isFinite(ox) && Number.isFinite(oy) ? [ox, oy] : null;
  }

  function readUxpNumericVector(rawVal) {
    if (rawVal === null || rawVal === undefined) return null;
    var v = rawVal;
    if (typeof v === 'object' && !Array.isArray(v) && 'value' in v && v.x === undefined && v.y === undefined) {
      v = v.value;
    }
    if (typeof v === 'number') {
      return Number.isFinite(v) ? [v] : null;
    }
    if (typeof v === 'boolean') {
      return [v ? 1 : 0];
    }
    var pt = readPointXY(v);
    if (pt) return pt;
    if (Array.isArray(v) && v.length > 0) {
      var nums = [];
      for (var i = 0; i < v.length; i++) {
        var n = Number(v[i]);
        if (!Number.isFinite(n)) return null;
        nums.push(n);
      }
      return nums;
    }
    return null;
  }

  function uxpVectorsMatch(a, b, eps) {
    if (!a || !b || a.length === 0 || a.length !== b.length) return false;
    var tol = eps > 0 ? eps : 1e-4;
    for (var i = 0; i < a.length; i++) {
      if (Math.abs(a[i] - b[i]) > tol) return false;
    }
    return true;
  }

  function uxpLerpVector(a, b, frac) {
    var out = [];
    for (var i = 0; i < a.length; i++) {
      out.push(a[i] + (b[i] - a[i]) * frac);
    }
    return out;
  }

  async function sampleParamVectorAtTicks(ppro, param, ticksNum) {
    if (!param || typeof param.getValueAtTime !== 'function') return null;
    if (!ppro || !ppro.TickTime || typeof ppro.TickTime.createWithTicks !== 'function') return null;
    try {
      var tt = ppro.TickTime.createWithTicks(String(Math.round(ticksNum)));
      var raw = await param.getValueAtTime(tt);
      return readUxpNumericVector(raw);
    } catch (eSample) {
      return null;
    }
  }

  async function inferTemporalInterpsViaGetValueAtTime(ppro, param, collected) {
    if (!Array.isArray(collected) || collected.length < 2) return;
    if (!param || typeof param.getValueAtTime !== 'function') return;
    if (!ppro || !ppro.TickTime || typeof ppro.TickTime.createWithTicks !== 'function') return;

    for (var i = 0; i < collected.length - 1; i++) {
      var cur = collected[i];
      var nxt = collected[i + 1];
      if (cur.interp !== null) continue;
      var t0 = Number(cur.ticks);
      var t1 = Number(nxt.ticks);
      if (!Number.isFinite(t0) || !Number.isFinite(t1) || t1 - t0 <= 1000) continue;

      var v0 = cur.valVec || (await sampleParamVectorAtTicks(ppro, param, t0));
      var v1 = nxt.valVec || (await sampleParamVectorAtTicks(ppro, param, t1));
      if (!v0 || !v1 || uxpVectorsMatch(v0, v1, 1e-4)) continue;

      var fracs = [0.25, 0.5, 0.85];
      var allMatchStart = true;
      var allMatchLinear = true;
      var readCount = 0;
      for (var fIdx = 0; fIdx < fracs.length; fIdx++) {
        var frac = fracs[fIdx];
        var sVec = await sampleParamVectorAtTicks(ppro, param, t0 + (t1 - t0) * frac);
        if (!sVec) {
          allMatchStart = false;
          allMatchLinear = false;
          break;
        }
        readCount += 1;
        if (!uxpVectorsMatch(sVec, v0, 1e-4)) {
          allMatchStart = false;
        }
        if (!uxpVectorsMatch(sVec, uxpLerpVector(v0, v1, frac), 1e-3)) {
          allMatchLinear = false;
        }
      }
      if (readCount === fracs.length) {
        if (allMatchStart) {
          cur.interp = 4;
        } else if (allMatchLinear) {
          cur.interp = 0;
        } else {
          cur.interp = 5;
        }
      }
    }

    var resolvedHold = 0;
    var resolvedOther = 0;
    for (var r = 0; r < collected.length; r++) {
      if (collected[r].interp === 4) resolvedHold += 1;
      else if (collected[r].interp !== null) resolvedOther += 1;
    }
    if (resolvedHold > 0 && resolvedOther === 0) {
      for (var p = 0; p < collected.length; p++) {
        if (collected[p].interp === null) {
          collected[p].interp = 4;
        }
      }
    } else if (resolvedOther > 0) {
      for (var p2 = 0; p2 < collected.length; p2++) {
        if (collected[p2].interp === null) {
          collected[p2].interp = 0;
        }
      }
    }
  }

  async function inspectSingleTrackItemKeyframes(ppro, trackItem, fallbackTrackType, fallbackTrackIdx) {
    if (!trackItem || typeof trackItem.getComponentChain !== 'function') return null;
    var mediaRaw = '';
    try {
      if (typeof trackItem.getMediaType === 'function') {
        mediaRaw = String((await trackItem.getMediaType()) || '').toLowerCase();
      } else if (trackItem.mediaType !== undefined) {
        mediaRaw = String(trackItem.mediaType || '').toLowerCase();
      }
    } catch (eMedia) {}
    var trackType = mediaRaw === 'audio' ? 'audio' : fallbackTrackType || 'video';
    var trackIndex = fallbackTrackIdx;
    try {
      if (typeof trackItem.getTrackIndex === 'function') {
        var tiRaw = Number(await trackItem.getTrackIndex());
        if (Number.isFinite(tiRaw) && tiRaw >= 0) trackIndex = tiRaw;
      }
    } catch (eTi) {}
    var startTicks = '0';
    try {
      if (typeof trackItem.getStartTime === 'function') {
        var st = readTickTimeTicks(await trackItem.getStartTime());
        if (st !== null) startTicks = st;
      }
    } catch (eSt) {}
    var clipName = '';
    try {
      if (typeof trackItem.getName === 'function') {
        clipName = String((await trackItem.getName()) || '');
      } else if (trackItem.name !== undefined) {
        clipName = String(trackItem.name || '');
      }
    } catch (eNm) {}

    var chain = await trackItem.getComponentChain();
    if (!chain || typeof chain.getComponentCount !== 'function' || typeof chain.getComponentAtIndex !== 'function') {
      return null;
    }
    var compCount = Number(await chain.getComponentCount());
    if (!Number.isFinite(compCount) || compCount <= 0) return null;

    var occMap = {};
    var compsOut = [];
    for (var c = 0; c < compCount; c++) {
      var comp = await chain.getComponentAtIndex(c);
      if (!comp) continue;
      var matchName = '';
      var displayName = '';
      try {
        if (typeof comp.getMatchName === 'function') {
          matchName = String((await comp.getMatchName()) || '');
        }
      } catch (eMn) {}
      try {
        if (typeof comp.getDisplayName === 'function') {
          displayName = String((await comp.getDisplayName()) || '');
        }
      } catch (eDn) {}

      var keyForOcc = (matchName || displayName).trim().toLowerCase();
      var occurrence = occMap[keyForOcc] || 0;
      if (keyForOcc) occMap[keyForOcc] = occurrence + 1;

      var paramCount = typeof comp.getParamCount === 'function' ? Number(await comp.getParamCount()) : 0;
      if (!Number.isFinite(paramCount) || paramCount <= 0) continue;

      var paramsOut = [];
      for (var p = 0; p < paramCount; p++) {
        var param = typeof comp.getParam === 'function' ? await comp.getParam(p) : null;
        if (!param) continue;
        var tickTimes = [];
        try {
          if (typeof param.getKeyframeListAsTickTimes === 'function') {
            tickTimes = (await param.getKeyframeListAsTickTimes()) || [];
          }
        } catch (eKl) {
          tickTimes = [];
        }
        if (!Array.isArray(tickTimes) || tickTimes.length === 0) continue;

        var pName = '';
        try {
          if (typeof param.displayName === 'function') {
            pName = String((await param.displayName()) || '');
          } else if (param.displayName !== undefined) {
            pName = String((await Promise.resolve(param.displayName)) || '');
          }
        } catch (ePn) {}

        var collected = [];
        for (var k = 0; k < tickTimes.length; k++) {
          var tt = tickTimes[k];
          var kTicks = readTickTimeTicks(tt);
          if (kTicks === null) continue;
          var kf = null;
          try {
            if (typeof param.getKeyframePtr === 'function') {
              kf = await param.getKeyframePtr(tt);
            }
          } catch (eKf) {
            kf = null;
          }
          if (!kf) continue;

          var rawMode = null;
          try {
            if (typeof kf.getTemporalInterpolationMode === 'function') {
              rawMode = await kf.getTemporalInterpolationMode();
            } else if (kf.temporalInterpolationMode !== undefined) {
              rawMode = kf.temporalInterpolationMode;
            }
          } catch (eMode) {}
          var interp = mapTemporalInterpModeValue(rawMode);

          var valVec = null;
          try {
            if (kf.value !== undefined) {
              valVec = readUxpNumericVector(kf.value);
            }
          } catch (eValProp) {}

          var kfEntry = { ticks: kTicks, interp: interp };
          try {
            if (kf.temporalFlags !== undefined) {
              var tf = Number(kf.temporalFlags);
              if (Number.isFinite(tf)) kfEntry.temporalFlags = tf;
            }
          } catch (eTf) {}
          try {
            if (typeof kf.getTemporalEaseVelocity === 'function') {
              var inV = Number(await kf.getTemporalEaseVelocity(0));
              var outV = Number(await kf.getTemporalEaseVelocity(1));
              if (Number.isFinite(inV)) kfEntry.inVelocity = inV;
              if (Number.isFinite(outV)) kfEntry.outVelocity = outV;
            }
            if (typeof kf.getTemporalEaseInfluence === 'function') {
              var inInf = Number(await kf.getTemporalEaseInfluence(0));
              var outInf = Number(await kf.getTemporalEaseInfluence(1));
              if (Number.isFinite(inInf)) kfEntry.inInfluence = inInf;
              if (Number.isFinite(outInf)) kfEntry.outInfluence = outInf;
            }
          } catch (eEase) {}

          try {
            var pkf =
              ppro.PointKeyframe && typeof ppro.PointKeyframe.queryCast === 'function'
                ? await ppro.PointKeyframe.queryCast(kf)
                : kf;
            if (!pkf) pkf = kf;
            if (!valVec && pkf && pkf.value !== undefined) {
              valVec = readUxpNumericVector(pkf.value);
            }
            var rawSpatial =
              pkf.spatialInterpolationMode !== undefined
                ? pkf.spatialInterpolationMode
                : typeof pkf.getSpatialInterpolationMode === 'function'
                  ? await pkf.getSpatialInterpolationMode()
                  : null;
            var sInterp = mapTemporalInterpModeValue(rawSpatial);
            if (sInterp !== null) kfEntry.spatialInterp = sInterp;
            if (pkf.spatialFlags !== undefined) {
              var sf = Number(pkf.spatialFlags);
              if (Number.isFinite(sf)) kfEntry.spatialFlags = sf;
            }
            if (typeof pkf.getSpatialTangent === 'function') {
              var inTan = readPointXY(await pkf.getSpatialTangent(0));
              var outTan = readPointXY(await pkf.getSpatialTangent(1));
              if (inTan) {
                kfEntry.inTanX = inTan[0];
                kfEntry.inTanY = inTan[1];
              }
              if (outTan) {
                kfEntry.outTanX = outTan[0];
                kfEntry.outTanY = outTan[1];
              }
            }
          } catch (ePt) {}

          collected.push({ ticks: kTicks, interp: interp, valVec: valVec, entry: kfEntry });
        }

        collected.sort(function (a, b) {
          return Number(a.ticks) - Number(b.ticks);
        });
        var needsInfer = false;
        for (var ci = 0; ci < collected.length; ci++) {
          if (collected[ci].interp === null) {
            needsInfer = true;
            break;
          }
        }
        if (needsInfer) {
          await inferTemporalInterpsViaGetValueAtTime(ppro, param, collected);
        }

        var kfsOut = [];
        for (var ko = 0; ko < collected.length; ko++) {
          if (collected[ko].interp === null) continue;
          collected[ko].entry.interp = collected[ko].interp;
          kfsOut.push(collected[ko].entry);
        }

        if (kfsOut.length > 0) {
          paramsOut.push({
            paramIndex: p,
            displayName: pName,
            keyframes: kfsOut
          });
        }
      }

      if (paramsOut.length > 0) {
        compsOut.push({
          chainIndex: c,
          displayName: displayName,
          matchName: matchName,
          occurrence: occurrence,
          params: paramsOut
        });
      }
    }

    return {
      trackType: trackType,
      trackIndex: trackIndex,
      startTicks: startTicks,
      clipName: clipName,
      components: compsOut
    };
  }

  async function inspectClipKeyframes(payload) {
    var ppro = getPremiereApp();
    if (!ppro || !ppro.Project) {
      return { ok: false, code: 'UXP_PPRO_UNAVAILABLE', message: 'API UXP do Premiere indisponivel.', clips: [] };
    }
    var project = await ppro.Project.getActiveProject();
    if (!project) {
      return { ok: false, code: 'NO_PROJECT', message: 'Nenhum projeto aberto no Premiere.', clips: [] };
    }
    var activeSeq = await project.getActiveSequence();
    if (!activeSeq) {
      return { ok: false, code: 'NO_SEQUENCE', message: 'Nenhuma sequencia ativa no Premiere.', clips: [] };
    }

    var targets = payload && Array.isArray(payload.targets) ? payload.targets : [];
    var itemsToInspect = [];
    var clipConst = ppro.Constants && ppro.Constants.TrackItemType ? ppro.Constants.TrackItemType.CLIP : 1;
    var videoTrackCount = Infinity;
    var audioTrackCount = Infinity;
    try {
      if (typeof activeSeq.getVideoTrackCount === 'function') {
        var vcRaw = Number(await activeSeq.getVideoTrackCount());
        if (Number.isFinite(vcRaw) && vcRaw >= 0) videoTrackCount = vcRaw;
      }
    } catch (eVc) {}
    try {
      if (typeof activeSeq.getAudioTrackCount === 'function') {
        var acRaw = Number(await activeSeq.getAudioTrackCount());
        if (Number.isFinite(acRaw) && acRaw >= 0) audioTrackCount = acRaw;
      }
    } catch (eAc) {}

    if (targets.length > 0) {
      for (var t = 0; t < targets.length; t++) {
        var tgt = targets[t];
        if (!tgt) continue;
        var tType = tgt.trackType === 'audio' ? 'audio' : 'video';
        var tIdx = Number(tgt.trackIndex);
        if (!Number.isFinite(tIdx) || tIdx < 0) continue;
        if (tType === 'audio' && tIdx >= audioTrackCount) continue;
        if (tType === 'video' && tIdx >= videoTrackCount) continue;
        var track = tType === 'audio'
          ? (typeof activeSeq.getAudioTrack === 'function' ? await activeSeq.getAudioTrack(tIdx) : null)
          : (typeof activeSeq.getVideoTrack === 'function' ? await activeSeq.getVideoTrack(tIdx) : null);
        if (!track || typeof track.getTrackItems !== 'function') continue;
        var trackItems = (await track.getTrackItems(clipConst, false)) || [];
        var wantStart = tgt.startTicks !== undefined ? Number(tgt.startTicks) : NaN;
        for (var j = 0; j < trackItems.length; j++) {
          var cand = trackItems[j];
          if (!cand) continue;
          if (Number.isFinite(wantStart)) {
            var stStr = readTickTimeTicks(typeof cand.getStartTime === 'function' ? await cand.getStartTime() : null);
            var stNum = stStr !== null ? Number(stStr) : NaN;
            if (!Number.isFinite(stNum) || Math.abs(stNum - wantStart) > 2000) continue;
          }
          itemsToInspect.push({ item: cand, trackType: tType, trackIndex: tIdx });
        }
      }
    } else if (typeof activeSeq.getSelection === 'function') {
      var selObj = await activeSeq.getSelection();
      var selItems = [];
      if (selObj && typeof selObj.getItems === 'function') {
        selItems = (await selObj.getItems()) || [];
      } else if (Array.isArray(selObj)) {
        selItems = selObj;
      }

      var scanTracksForSelection = [];
      var needsTrackScan = false;
      for (var siCheck = 0; siCheck < selItems.length; siCheck++) {
        var sChk = selItems[siCheck];
        if (!sChk) continue;
        var hasIdxFn = typeof sChk.getTrackIndex === 'function';
        if (!hasIdxFn) {
          needsTrackScan = true;
          break;
        }
      }
      if (needsTrackScan && Number.isFinite(videoTrackCount) && Number.isFinite(audioTrackCount)) {
        for (var vt = 0; vt < videoTrackCount; vt++) {
          try {
            var vTrk = typeof activeSeq.getVideoTrack === 'function' ? await activeSeq.getVideoTrack(vt) : null;
            var vItems = vTrk && typeof vTrk.getTrackItems === 'function' ? (await vTrk.getTrackItems(clipConst, false)) || [] : [];
            for (var vi = 0; vi < vItems.length; vi++) {
              if (!vItems[vi]) continue;
              var vSt = readTickTimeTicks(typeof vItems[vi].getStartTime === 'function' ? await vItems[vi].getStartTime() : null) || '';
              var vNm = typeof vItems[vi].getName === 'function' ? String((await vItems[vi].getName()) || '') : '';
              scanTracksForSelection.push({ ref: vItems[vi], trackType: 'video', trackIndex: vt, startTicks: vSt, name: vNm });
            }
          } catch (eScanV) {}
        }
        for (var at = 0; at < audioTrackCount; at++) {
          try {
            var aTrk = typeof activeSeq.getAudioTrack === 'function' ? await activeSeq.getAudioTrack(at) : null;
            var aItems = aTrk && typeof aTrk.getTrackItems === 'function' ? (await aTrk.getTrackItems(clipConst, false)) || [] : [];
            for (var ai = 0; ai < aItems.length; ai++) {
              if (!aItems[ai]) continue;
              var aSt = readTickTimeTicks(typeof aItems[ai].getStartTime === 'function' ? await aItems[ai].getStartTime() : null) || '';
              var aNm = typeof aItems[ai].getName === 'function' ? String((await aItems[ai].getName()) || '') : '';
              scanTracksForSelection.push({ ref: aItems[ai], trackType: 'audio', trackIndex: at, startTicks: aSt, name: aNm });
            }
          } catch (eScanA) {}
        }
      }

      for (var si = 0; si < selItems.length; si++) {
        var selIt = selItems[si];
        if (!selIt) continue;
        var resolvedType = 'video';
        var resolvedIdx = 0;
        try {
          if (typeof selIt.getMediaType === 'function') {
            var mRaw = String((await selIt.getMediaType()) || '').toLowerCase();
            if (mRaw === 'audio') resolvedType = 'audio';
          }
          if (typeof selIt.getTrackIndex === 'function') {
            var tiRaw = Number(await selIt.getTrackIndex());
            if (Number.isFinite(tiRaw) && tiRaw >= 0) resolvedIdx = tiRaw;
          } else if (scanTracksForSelection.length > 0) {
            var selSt = readTickTimeTicks(typeof selIt.getStartTime === 'function' ? await selIt.getStartTime() : null) || '';
            var selNm = typeof selIt.getName === 'function' ? String((await selIt.getName()) || '') : '';
            for (var scIdx = 0; scIdx < scanTracksForSelection.length; scIdx++) {
              var sc = scanTracksForSelection[scIdx];
              if (sc.used) continue;
              if (sc.ref === selIt || (sc.trackType === resolvedType && sc.startTicks === selSt && sc.name === selNm)) {
                sc.used = true;
                resolvedType = sc.trackType;
                resolvedIdx = sc.trackIndex;
                break;
              }
            }
          }
        } catch (eResSel) {}
        itemsToInspect.push({ item: selIt, trackType: resolvedType, trackIndex: resolvedIdx });
      }
    }

    var clipsOut = [];
    for (var ii = 0; ii < itemsToInspect.length; ii++) {
      var entry = itemsToInspect[ii];
      var inspected = await inspectSingleTrackItemKeyframes(
        ppro,
        entry.item,
        entry.trackType,
        entry.trackIndex
      );
      if (inspected) clipsOut.push(inspected);
    }

    return {
      ok: true,
      clips: clipsOut
    };
  }

  /**
   * Exports PNG frames of the active sequence at the given ticks (Premiere 27 removed the QE exportFramePNG path).
   * payload: { dir, prefix, ticks: string[], width, height }. Result: { ok, exported: number, errors: string[] };
   * the caller checks the files on disk.
   */
  async function exportSequenceFrames(payload) {
    var ppro = getPremiereApp();
    if (!ppro || !ppro.Exporter || typeof ppro.Exporter.exportSequenceFrame !== 'function') {
      return { ok: false, code: 'UXP_EXPORTER_UNAVAILABLE', message: 'Exporter.exportSequenceFrame indisponivel.' };
    }
    var ticks = payload && Array.isArray(payload.ticks) ? payload.ticks : [];
    var dir = payload && payload.dir ? String(payload.dir).replace(/[\\/]+$/, '') : '';
    if (!dir || ticks.length === 0) {
      return { ok: false, code: 'INVALID_PAYLOAD', message: 'dir ou ticks ausentes.' };
    }
    var prefix = payload.prefix ? String(payload.prefix) : 'f';
    var width = Math.max(16, Math.round(Number(payload.width) || 320));
    var height = Math.max(16, Math.round(Number(payload.height) || 180));

    var project = await ppro.Project.getActiveProject();
    var seq = project ? await project.getActiveSequence() : null;
    if (!seq) {
      return { ok: false, code: 'NO_SEQUENCE', message: 'Nenhuma sequencia ativa no Premiere.' };
    }

    var exported = 0;
    var errors = [];
    var files = [];
    // Premiere rejects some path spellings with a numeric error, so the first frame tries each combination of
    // directory style and extension and the winner is reused for the rest.
    var winDir = dir.replace(/\//g, '\\');
    var dirStyles = [winDir, winDir + '\\', dir, dir + '/'];
    var extensions = ['.png', '.jpg'];
    var working = null;
    for (var i = 0; i < ticks.length; i++) {
      var base = prefix + (i < 10 ? '0' + i : String(i));
      var t = ppro.TickTime.createWithTicks(String(Math.round(Number(ticks[i]))));
      var combos = [];
      if (working) {
        combos.push(working);
      } else {
        for (var d = 0; d < dirStyles.length; d++) {
          for (var e = 0; e < extensions.length; e++) combos.push({ d: dirStyles[d], e: extensions[e] });
        }
      }
      var done = false;
      for (var c = 0; c < combos.length && !done; c++) {
        var combo = combos[c];
        try {
          var ok = await ppro.Exporter.exportSequenceFrame(seq, t, base + combo.e, combo.d, width, height);
          if (ok) {
            done = true;
            working = combo;
            files.push(dir + '/' + base + combo.e);
          } else {
            errors.push(base + combo.e + ' @' + combo.d + ': false');
          }
        } catch (errFrame) {
          errors.push(base + combo.e + ' @' + combo.d + ': ' + (errFrame && errFrame.message ? errFrame.message : String(errFrame)));
        }
      }
      if (done) exported++;
    }
    return { ok: exported > 0, exported: exported, files: files, errors: errors, warnings: errors };
  }

  // ---- probeApiSurface: read-only map of the Premiere UXP API, used to find out what the host lets a plugin do -------
  // (e.g. whether transition parameters or effect presets are reachable). Only names and zero-argument getters
  // (get*/is*/has*) are touched; nothing that creates, sets, adds, moves or removes is ever called.
  var PROBE_SAFE_CALL = /^(get|is|has)[A-Z0-9]/;
  var PROBE_UNSAFE_NAME = /(create|set|add|remove|delete|move|clear|insert|overwrite|import|export|save|close|open|undo|redo|execute|lock|start|stop|render|encode)/i;

  function probeOwnNames(obj) {
    try {
      return Object.getOwnPropertyNames(obj).filter(function (n) {
        return n !== 'constructor' && n !== 'prototype' && n !== 'length' && n !== 'name' && n !== 'caller' && n !== 'arguments';
      });
    } catch (err) {
      return [];
    }
  }

  function probeChainNames(obj) {
    var seen = {};
    var out = [];
    var cur = null;
    try {
      cur = Object.getPrototypeOf(obj);
    } catch (err) {
      cur = null;
    }
    var depth = 0;
    while (cur && cur !== Object.prototype && depth < 8) {
      var names = probeOwnNames(cur);
      for (var i = 0; i < names.length; i++) {
        if (!seen[names[i]]) {
          seen[names[i]] = true;
          out.push(names[i]);
        }
      }
      try {
        cur = Object.getPrototypeOf(cur);
      } catch (err2) {
        cur = null;
      }
      depth++;
    }
    var own = probeOwnNames(obj);
    for (var j = 0; j < own.length; j++) {
      if (!seen[own[j]]) {
        seen[own[j]] = true;
        out.push(own[j]);
      }
    }
    return out;
  }

  function probeTimeout(promise, ms) {
    return new Promise(function (resolve) {
      var done = false;
      var timer = setTimeout(function () {
        if (!done) {
          done = true;
          resolve({ __timeout: true });
        }
      }, ms);
      Promise.resolve(promise).then(
        function (v) {
          if (!done) {
            done = true;
            clearTimeout(timer);
            resolve(v);
          }
        },
        function (e) {
          if (!done) {
            done = true;
            clearTimeout(timer);
            resolve({ __error: e && e.message ? String(e.message) : String(e) });
          }
        }
      );
    });
  }

  function probeTypeName(v) {
    if (v === null) return 'null';
    if (v === undefined) return 'undefined';
    if (Array.isArray(v)) return 'array(' + v.length + ')';
    var t = typeof v;
    if (t !== 'object') return t;
    try {
      return v.constructor && v.constructor.name ? v.constructor.name : 'object';
    } catch (err) {
      return 'object';
    }
  }

  // Describes an object: member names, then the value of each safe getter; objects returned are described one level deeper.
  async function probeDescribe(obj, depth, budget) {
    var desc = { type: probeTypeName(obj), members: probeChainNames(obj), values: {} };
    if (depth <= 0 || !obj || typeof obj !== 'object') return desc;
    for (var i = 0; i < desc.members.length && budget.calls > 0; i++) {
      var name = desc.members[i];
      if (!PROBE_SAFE_CALL.test(name) || PROBE_UNSAFE_NAME.test(name)) continue;
      var fn;
      try {
        fn = obj[name];
      } catch (errGet) {
        continue;
      }
      if (typeof fn !== 'function') continue;
      budget.calls--;
      var res = await probeTimeout(Promise.resolve().then(function () { return fn.call(obj); }), 1500);
      if (res && res.__timeout) {
        desc.values[name] = '<timeout>';
      } else if (res && res.__error) {
        desc.values[name] = '<error ' + res.__error + '>';
      } else if (res === null || typeof res !== 'object') {
        desc.values[name] = res === undefined ? '<undefined>' : res;
      } else if (Array.isArray(res)) {
        var arr = { type: 'array', length: res.length, items: [] };
        for (var k = 0; k < Math.min(res.length, 4); k++) {
          arr.items.push(res[k] && typeof res[k] === 'object' ? await probeDescribe(res[k], depth - 1, budget) : res[k]);
        }
        desc.values[name] = arr;
      } else {
        desc.values[name] = await probeDescribe(res, depth - 1, budget);
      }
    }
    return desc;
  }

  async function probeApiSurface(payload) {
    var ppro = getPremiereApp();
    if (!ppro) {
      return { ok: false, code: 'NO_PREMIEREPRO', message: 'Modulo premierepro indisponivel.' };
    }
    var report = { ok: true, pluginVersion: PLUGIN_VERSION, appVersion: await resolveActiveAppVersion(), exports: {}, live: {} };

    var keys = probeOwnNames(ppro);
    for (var i = 0; i < keys.length; i++) {
      var key = keys[i];
      var v;
      try {
        v = ppro[key];
      } catch (errKey) {
        report.exports[key] = { type: 'inaccessible' };
        continue;
      }
      var entry = { type: typeof v };
      if (typeof v === 'function') {
        entry.static = probeOwnNames(v);
        entry.proto = v.prototype ? probeOwnNames(v.prototype) : [];
      } else if (v && typeof v === 'object') {
        var inner = probeOwnNames(v);
        entry.keys = {};
        for (var j = 0; j < inner.length; j++) {
          var iv;
          try {
            iv = v[inner[j]];
          } catch (errIn) {
            continue;
          }
          entry.keys[inner[j]] = typeof iv === 'function' ? 'fn' : typeof iv === 'object' && iv !== null ? 'object' : iv;
        }
      } else {
        entry.value = v;
      }
      report.exports[key] = entry;
    }

    // live objects: project -> active sequence -> tracks -> every kind of track item (transitions included)
    try {
      var budget = { calls: 400 };
      var project = await ppro.Project.getActiveProject();
      report.live.project = await probeDescribe(project, 1, budget);
      var seq = await project.getActiveSequence();
      if (seq) {
        report.live.sequence = await probeDescribe(seq, 1, budget);
        var vCount = await probeTimeout(Promise.resolve().then(function () { return seq.getVideoTrackCount(); }), 1500);
        report.live.videoTrackCount = vCount;
        var itemTypes = ppro.Constants && ppro.Constants.TrackItemType ? ppro.Constants.TrackItemType : {};
        report.live.trackItemTypeConstants = itemTypes;
        report.live.tracks = [];
        for (var t = 0; t < Math.min(Number(vCount) || 0, 3); t++) {
          var track = await seq.getVideoTrack(t);
          var trackReport = { index: t, track: await probeDescribe(track, 1, budget), itemsByType: {} };
          var typeNames = Object.keys(itemTypes);
          for (var q = 0; q < typeNames.length; q++) {
            var tv = itemTypes[typeNames[q]];
            var items = await probeTimeout(Promise.resolve().then(function () { return track.getTrackItems(tv, true); }), 2000);
            if (!items || items.__error || items.__timeout) {
              trackReport.itemsByType[typeNames[q]] = items;
              continue;
            }
            var described = [];
            for (var m = 0; m < Math.min(items.length, 3); m++) {
              described.push(await probeDescribe(items[m], 5, budget));
            }
            trackReport.itemsByType[typeNames[q]] = { count: items.length, described: described };
          }
          report.live.tracks.push(trackReport);
        }
      } else {
        report.live.sequence = null;
      }
    } catch (errLive) {
      report.live.error = errLive && errLive.message ? String(errLive.message) : String(errLive);
    }
    return report;
  }

  // ---- probeTransitionWrite: finds out whether a plugin can write the parameters of a transition on the timeline. Narrow on
  // purpose: it needs {allowWrite:true, sequenceName:<exact name of the active sequence>} (meant for the scratch sequence),
  // touches only the first parameter of the first transition on video track 1 whose value is a number or boolean, writes
  // the same value, then a changed one, and always puts the original value back.
  function probePick(obj, patterns) {
    var names = probeChainNames(obj);
    for (var p = 0; p < patterns.length; p++) {
      for (var i = 0; i < names.length; i++) {
        if (patterns[p].test(names[i]) && typeof obj[names[i]] === 'function') return names[i];
      }
    }
    return null;
  }

  async function probeCall(obj, name, args) {
    var res = await probeTimeout(
      Promise.resolve().then(function () {
        return obj[name].apply(obj, args || []);
      }),
      3000
    );
    if (res && res.__timeout) throw new Error(name + ' timeout');
    if (res && res.__error) throw new Error(name + ': ' + res.__error);
    return res;
  }

  async function probeTransitionWrite(payload) {
    var ppro = getPremiereApp();
    var steps = [];
    var note = function (what, detail) {
      steps.push(detail === undefined ? what : what + ': ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)));
    };
    if (!ppro) return { ok: false, code: 'NO_PREMIEREPRO', message: 'Modulo premierepro indisponivel.' };
    if (!payload || payload.allowWrite !== true || !payload.sequenceName) {
      return { ok: false, code: 'WRITE_NOT_ALLOWED', message: 'Precisa de allowWrite:true e sequenceName.' };
    }
    try {
      var project = await ppro.Project.getActiveProject();
      var seq = await project.getActiveSequence();
      var seqName = seq && (await probeCall(seq, probePick(seq, [/^getName$/]) || 'getName'));
      if (!seq || String(seqName) !== String(payload.sequenceName)) {
        return { ok: false, code: 'WRONG_SEQUENCE', message: 'Sequencia ativa: ' + String(seqName), steps: steps };
      }
      var itemTypes = ppro.Constants && ppro.Constants.TrackItemType ? ppro.Constants.TrackItemType : {};
      var transitionType = itemTypes.TRANSITION !== undefined ? itemTypes.TRANSITION : itemTypes.Transition;
      note('transitionTypeConstant', transitionType === undefined ? 'missing' : transitionType);
      var track = await seq.getVideoTrack(0);
      var items = await probeCall(track, 'getTrackItems', [transitionType, true]);
      note('transitionCount', items && items.length);
      if (!items || items.length === 0) return { ok: true, wrote: false, steps: steps };
      var item = items[0];
      note('itemMembers', probeChainNames(item));

      var chainName = probePick(item, [/^getComponentChain$/, /^getComponents$/]);
      note('chainAccessor', chainName || 'none');
      if (!chainName) return { ok: true, wrote: false, steps: steps };
      var chain = await probeCall(item, chainName);
      note('chainMembers', probeChainNames(chain));
      var countName = probePick(chain, [/^getComponentCount$/, /^getCount$/]);
      var atName = probePick(chain, [/^getComponentAtIndex$/, /^getComponentAt$/, /^getComponent$/]);
      note('chainAccessors', { count: countName, at: atName });
      if (!countName || !atName) return { ok: true, wrote: false, steps: steps };
      var compCount = Number(await probeCall(chain, countName));
      note('componentCount', compCount);

      var target = null;
      for (var c = 0; c < compCount && !target; c++) {
        var comp = await probeCall(chain, atName, [c]);
        var pcName = probePick(comp, [/^getParamCount$/]);
        var pgName = probePick(comp, [/^getParam$/, /^getParamAtIndex$/]);
        note('component ' + c + ' members', probeChainNames(comp));
        if (!pcName || !pgName) continue;
        var pc = Number(await probeCall(comp, pcName));
        for (var q = 0; q < pc && !target; q++) {
          var param = await probeCall(comp, pgName, [q]);
          var current = await probeCall(param, probePick(param, [/^getValue$/, /^getStartValue$/]) || 'getValue');
          var raw = current && typeof current === 'object' && 'value' in current ? current.value : current;
          note('param ' + c + '.' + q, { value: raw, members: probeChainNames(param) });
          if (typeof raw === 'number' || typeof raw === 'boolean') target = { param: param, value: raw };
        }
      }
      if (!target) return { ok: true, wrote: false, steps: steps };

      var param2 = target.param;
      var keyframeName = probePick(param2, [/^createKeyframe$/]);
      var actionName = probePick(param2, [/^createSetValueAction$/]);
      note('writeAccessors', { createKeyframe: keyframeName, createSetValueAction: actionName });
      if (!keyframeName || !actionName) return { ok: true, wrote: false, steps: steps };
      var readName = probePick(param2, [/^getValue$/, /^getStartValue$/]);
      var readBack = async function () {
        var v = await probeCall(param2, readName);
        return v && typeof v === 'object' && 'value' in v ? v.value : v;
      };
      var writeValue = async function (value, label) {
        var kf = await probeCall(param2, keyframeName, [value]);
        var action = await probeCall(param2, actionName, [kf, true]);
        await runLockedTransaction(
          project,
          function (compound) {
            compound.addAction(action);
          },
          'Albert probe: ' + label
        );
        return await readBack();
      };
      var changed = typeof target.value === 'boolean' ? !target.value : target.value + 1;
      note('sameValueWrite', await writeValue(target.value, 'same'));
      note('changedValueWrite', await writeValue(changed, 'changed'));
      note('revert', await writeValue(target.value, 'revert'));
      return { ok: true, wrote: true, original: target.value, changed: changed, steps: steps };
    } catch (err) {
      return { ok: false, code: 'PROBE_FAILED', message: err && err.message ? String(err.message) : String(err), steps: steps };
    }
  }

  async function dispatchCommand(commandName, payload) {
    if (commandName === 'probeTransitionWrite') {
      return await probeTransitionWrite(payload);
    }
    if (commandName === 'probeApiSurface') {
      return await probeApiSurface(payload);
    }
    if (commandName === 'exportSequenceFrames') {
      return await exportSequenceFrames(payload);
    }
    if (commandName === 'cloneAdjustmentSequenceClip') {
      return await cloneAdjustmentSequenceClip(payload);
    }
    if (commandName === 'inspectClipKeyframes') {
      return await inspectClipKeyframes(payload);
    }
    if (commandName === 'ping') {
      return {
        ok: true,
        pluginVersion: PLUGIN_VERSION,
        protocolVersion: PROTOCOL_VERSION,
        appVersion: await resolveActiveAppVersion()
      };
    }
    return {
      ok: false,
      code: 'UNKNOWN_COMMAND',
      message: 'Comando UXP desconhecido: ' + String(commandName || '')
    };
  }

  function endpointKey(ep) {
    return ep ? String(ep.port) + ':' + String(ep.token || '') : '';
  }

  function isEndpointInHttpCooldown(ep) {
    if (!ep) return true;
    var key = endpointKey(ep);
    if (!key || key !== lastFailedEndpointKey) return false;
    return Date.now() - lastHttpFailureAt < HTTP_FAILURE_COOLDOWN_MS;
  }

  function markEndpointHttpFailed(ep) {
    lastFailedEndpointKey = endpointKey(ep);
    lastHttpFailureAt = Date.now();
    cachedEndpoint = null;
  }

  function clearEndpointHttpFailure() {
    lastFailedEndpointKey = '';
    lastHttpFailureAt = 0;
  }

  async function getFreshEndpoint(lfs, storage, bridgeDir) {
    var now = Date.now();
    if (cachedEndpoint && now - lastEndpointReadAt < 2000) {
      return cachedEndpoint;
    }
    lastEndpointReadAt = now;
    var ep = await readJsonFileSafe(lfs, storage, pathJoin(bridgeDir, 'endpoint.json'));
    if (ep && Number.isFinite(Number(ep.port)) && Number(ep.port) > 0) {
      var nextEp = {
        port: Number(ep.port),
        token: ep.token ? String(ep.token) : '',
        pid: ep.pid
      };
      if (endpointKey(nextEp) !== lastFailedEndpointKey) {
        clearEndpointHttpFailure();
      }
      cachedEndpoint = nextEp;
      return cachedEndpoint;
    }
    cachedEndpoint = null;
    return null;
  }

  /**
   * fetch that gives up after `ms`: when the panel's local server restarts, a request on the dead connection never
   * settles and would freeze the heartbeat/queue loops for good.
   */
  function fetchWithTimeout(url, opts, ms) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        reject(new Error('fetch timeout'));
      }, ms);
      fetch(url, opts).then(
        function (resp) {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve(resp);
        },
        function (err) {
          if (done) return;
          done = true;
          clearTimeout(timer);
          reject(err);
        }
      );
    });
  }

  async function postEndpointJson(ep, routePath, bodyObj) {
    var headers = { 'Content-Type': 'application/json' };
    if (ep.token) headers['x-albert-token'] = ep.token;
    return await fetchWithTimeout(
      'http://localhost:' + ep.port + routePath,
      {
        method: 'POST',
        headers: headers,
        body: JSON.stringify(bodyObj)
      },
      5000
    );
  }

  async function sendHeartbeats(lfs, storage, bridgeDir, bridgeFolder) {
    var now = Date.now();
    if (now - lastHeartbeatAt < HEARTBEAT_INTERVAL_MS) return;
    lastHeartbeatAt = now;
    var appVersion = await resolveActiveAppVersion();
    var hbPayload = {
      connected: true,
      pluginId: 'com.albert.bridge',
      hostName: 'premierepro',
      hostVersion: appVersion,
      updatedAt: new Date(now).toISOString(),
      updatedAtMs: now,
      protocolVersion: PROTOCOL_VERSION,
      pluginVersion: PLUGIN_VERSION,
      appVersion: appVersion
    };
    try {
      await writeJsonAtomic(lfs, bridgeFolder, 'heartbeat.json', hbPayload);
    } catch (errHbFile) {}

    if (!networkDisabledForSession && typeof fetch === 'function') {
      var ep = await getFreshEndpoint(lfs, storage, bridgeDir);
      if (ep && !isEndpointInHttpCooldown(ep)) {
        try {
          await postEndpointJson(ep, '/heartbeat', hbPayload);
          clearEndpointHttpFailure();
        } catch (errFetch) {
          if (isPermissionNetworkError(errFetch)) {
            networkDisabledForSession = true;
          } else {
            markEndpointHttpFailed(ep);
          }
        }
      }
    }
  }

  async function processSingleRequest(req, sourceKind, ep, lfs, queueFolder) {
    if (!req || typeof req !== 'object') return false;
    var reqId = req.id ? String(req.id) : '';
    if (reqId && handledIdsSet.has(reqId)) return false;
    if (reqId) trackHandledRequestId(reqId);
    lastWorkAt = Date.now();

    var cmdName = req.type || req.command || req.action || '';
    var resBody;
    try {
      resBody = await dispatchCommand(cmdName, req.payload || req.args || req);
    } catch (errDispatch) {
      resBody = {
        ok: false,
        code: 'COMMAND_ERROR',
        message: errDispatch && errDispatch.message ? String(errDispatch.message) : String(errDispatch)
      };
    }

    var envelope = Object.assign({ id: reqId, type: cmdName, command: cmdName, result: resBody }, resBody);
    if (sourceKind === 'http' && ep && !networkDisabledForSession && typeof fetch === 'function') {
      try {
        await postEndpointJson(ep, '/result', envelope);
      } catch (errPost) {
        if (isPermissionNetworkError(errPost)) {
          networkDisabledForSession = true;
        }
      }
    }
    if (sourceKind === 'queue' && reqId && queueFolder) {
      try {
        await writeJsonAtomic(lfs, queueFolder, 'res-' + reqId + '.json', envelope);
      } catch (errResFile) {}
    }
    return true;
  }

  async function drainFileQueue(lfs, storage, queueFolder) {
    var entries = [];
    try {
      entries = (await queueFolder.getEntries()) || [];
    } catch (errEntries) {
      return false;
    }
    var reqEntries = [];
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i];
      if (!e || e.isFolder) continue;
      if (/^req-.*\.json$/i.test(String(e.name || ''))) {
        reqEntries.push(e);
      }
    }
    if (reqEntries.length === 0) return false;

    reqEntries.sort(function (a, b) {
      return String(a.name || '').localeCompare(String(b.name || ''));
    });

    var didWork = false;
    for (var r = 0; r < reqEntries.length; r++) {
      var reqEntry = reqEntries[r];
      var parsed = null;
      try {
        var readOpts = storage && storage.formats ? { format: storage.formats.utf8 } : undefined;
        var raw = await reqEntry.read(readOpts);
        parsed = JSON.parse(String(raw || '').replace(/^\uFEFF/, ''));
      } catch (errRead) {}
      if (parsed) {
        try {
          if (typeof reqEntry.delete === 'function') await reqEntry.delete();
        } catch (errDel) {}
        var worked = await processSingleRequest(parsed, 'queue', null, lfs, queueFolder);
        if (worked) didWork = true;
      }
    }
    return didWork;
  }

  function delayMs(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  async function runHttpPollLoop(lfs, storage, bridgeDir, queueFolder) {
    while (!networkDisabledForSession && typeof fetch === 'function') {
      var ep = await getFreshEndpoint(lfs, storage, bridgeDir);
      if (!ep || isEndpointInHttpCooldown(ep)) {
        await delayMs(1000);
        continue;
      }
      try {
        var headers = {};
        if (ep.token) headers['x-albert-token'] = ep.token;
        var resp = await fetchWithTimeout(
          'http://localhost:' + ep.port + '/poll?timeoutMs=' + POLL_TIMEOUT_MS,
          { method: 'GET', headers: headers },
          POLL_TIMEOUT_MS + 5000
        );
        clearEndpointHttpFailure();
        if (resp && resp.status === 200) {
          var data = null;
          try {
            data = await resp.json();
          } catch (errJson) {}
          if (data) {
            if (Array.isArray(data.requests)) {
              for (var i = 0; i < data.requests.length; i++) {
                await processSingleRequest(data.requests[i], 'http', ep, lfs, queueFolder);
              }
            } else if (data.command && typeof data.command === 'object') {
              await processSingleRequest(data.command, 'http', ep, lfs, queueFolder);
            } else if (data.request && typeof data.request === 'object') {
              await processSingleRequest(data.request, 'http', ep, lfs, queueFolder);
            } else if (data.id && (data.type || data.command || data.action)) {
              await processSingleRequest(data, 'http', ep, lfs, queueFolder);
            }
          }
          await delayMs(1);
          continue;
        }
        await delayMs(resp && resp.status === 204 ? 1 : 500);
      } catch (errPoll) {
        if (isPermissionNetworkError(errPoll)) {
          networkDisabledForSession = true;
          break;
        }
        markEndpointHttpFailed(ep);
        await delayMs(1500);
      }
    }
  }

  async function runQueueAndHeartbeatLoop(lfs, storage, bridgeDir, bridgeFolder, queueFolder) {
    while (true) {
      try {
        await drainFileQueue(lfs, storage, queueFolder);
      } catch (errQueueLoop) {}
      try {
        await sendHeartbeats(lfs, storage, bridgeDir, bridgeFolder);
      } catch (errHbLoop) {}
      var activeRecently = Date.now() - lastWorkAt < 3000 || cachedEndpoint !== null;
      await delayMs(activeRecently ? QUEUE_ACTIVE_MS : QUEUE_IDLE_MS);
    }
  }

  async function startBridge() {
    var storage = getUxpStorage();
    var lfs = storage && storage.localFileSystem ? storage.localFileSystem : null;
    if (!lfs) return;

    var bridgeDir = await resolveBridgeDirNative(lfs);
    var bridgeFolder = await ensureFolderRecursive(lfs, bridgeDir);
    var queueFolder = await ensureFolderRecursive(lfs, pathJoin(bridgeDir, 'queue'));

    lastWorkAt = Date.now();
    await sendHeartbeats(lfs, storage, bridgeDir, bridgeFolder);

    runQueueAndHeartbeatLoop(lfs, storage, bridgeDir, bridgeFolder, queueFolder);
    runHttpPollLoop(lfs, storage, bridgeDir, queueFolder);
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      cloneAdjustmentSequenceClip: cloneAdjustmentSequenceClip,
      dispatchCommand: dispatchCommand,
      probeApiSurface: probeApiSurface,
      probeTransitionWrite: probeTransitionWrite,
      toFileUrl: toFileUrl,
      resolveBridgeDirNative: resolveBridgeDirNative
    };
  }

  if (typeof window !== 'undefined' || typeof document !== 'undefined') {
    try {
      startBridge();
    } catch (errBoot) {}
  }
})();
