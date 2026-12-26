import { jsonParse } from './jsonPolyfill';

declare var app: any;

var FOLIO_TICKS_PER_SEC = 254016000000;

function folioPadTwo(n: number): string {
  return n < 10 ? '0' + String(n) : String(n);
}

function folioFormatNominalTc(ticksNum: number, fps: number): string {
  var safeFps = fps > 0 && isFinite(fps) ? fps : 30;
  var totalFrames = Math.max(0, Math.round((ticksNum / FOLIO_TICKS_PER_SEC) * safeFps));
  var roundFps = Math.max(1, Math.round(safeFps));
  var ff = totalFrames % roundFps;
  var totalSec = Math.floor(totalFrames / roundFps);
  var ss = totalSec % 60;
  var mm = Math.floor(totalSec / 60) % 60;
  var hh = Math.floor(totalSec / 3600);
  return (
    folioPadTwo(hh) +
    ':' +
    folioPadTwo(mm) +
    ':' +
    folioPadTwo(ss) +
    ':' +
    folioPadTwo(ff)
  );
}

function folioReadFps(seq: any): number {
  try {
    var st = typeof seq.getSettings === 'function' ? seq.getSettings() : null;
    if (st && st.videoFrameRate && typeof st.videoFrameRate.seconds === 'number' && st.videoFrameRate.seconds > 0) {
      return 1 / st.videoFrameRate.seconds;
    }
  } catch (eFps) {}
  try {
    if (seq.timebase) {
      var tb = Number(seq.timebase);
      if (isFinite(tb) && tb > 0) return FOLIO_TICKS_PER_SEC / tb;
    }
  } catch (eTb) {}
  return 30;
}

function folioExtractBinPath(seq: any): string {
  try {
    var pi = seq ? seq.projectItem : null;
    var raw = pi && pi.treePath ? String(pi.treePath) : '';
    if (!raw) return '';
    // Normalize slashes and drop leading project filename component & trailing sequence leaf
    var cleaned = raw.replace(/\//g, '\\').replace(/^\\+/, '');
    var parts = cleaned.split('\\');
    if (parts.length > 0 && /\.prproj$/i.test(parts[0])) {
      parts.shift();
    }
    if (parts.length > 0) {
      parts.pop();
    }
    var outParts: string[] = [];
    for (var i = 0; i < parts.length; i++) {
      if (parts[i]) outParts.push(parts[i]);
    }
    return outParts.join(' / ');
  } catch (eBin) {
    return '';
  }
}

function folioParseArgObj(rawArg: unknown): Record<string, any> {
  if (!rawArg) return {};
  if (typeof rawArg === 'string') {
    var trimmed = rawArg.replace(/^\s+|\s+$/g, '');
    if (!trimmed) return {};
    var parsed = jsonParse(trimmed);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, any>) : {};
  }
  if (typeof rawArg === 'object') return rawArg as Record<string, any>;
  return {};
}

export function getFolioProjectStateAction(): Record<string, unknown> {
  var proj = typeof app !== 'undefined' && app && app.project ? app.project : null;
  if (!proj) {
    return {
      hasProject: false,
      projectPath: '',
      projectName: '',
      activeSequence: null
    };
  }
  var pPath = proj.path ? String(proj.path) : '';
  var pName = proj.name ? String(proj.name).replace(/\.prproj$/i, '') : '';
  var activeSeq = proj.activeSequence
    ? {
        id: String(proj.activeSequence.sequenceID || ''),
        name: String(proj.activeSequence.name || '')
      }
    : null;

  return {
    hasProject: true,
    projectPath: pPath,
    projectName: pName,
    activeSequence: activeSeq
  };
}

/** Read by the panels to notice playback, so it must stay cheap: no clip or track is touched. */
export function getPlayheadSampleAction(): Record<string, unknown> {
  var proj = typeof app !== 'undefined' && app && app.project ? app.project : null;
  var seq = proj ? proj.activeSequence : null;
  var pos = seq && typeof seq.getPlayerPosition === 'function' ? seq.getPlayerPosition() : null;
  var seconds = pos ? Number(pos.seconds) : NaN;
  return {
    sequenceId: seq ? String(seq.sequenceID || '') : null,
    seconds: isFinite(seconds) ? seconds : null
  };
}

export function getFolioPlayheadAction(): Record<string, unknown> {
  var proj = typeof app !== 'undefined' && app && app.project ? app.project : null;
  var seq = proj ? proj.activeSequence : null;
  if (!seq) {
    throw new Error('Nenhuma sequ\u00eancia ativa.');
  }

  var pos = typeof seq.getPlayerPosition === 'function' ? seq.getPlayerPosition() : null;
  var ticks = '0';
  if (pos && pos.ticks !== undefined && pos.ticks !== null) {
    ticks = String(pos.ticks);
  } else if (pos && typeof pos.seconds === 'number') {
    ticks = String(Math.round(pos.seconds * FOLIO_TICKS_PER_SEC));
  }
  var ticksNum = Number(ticks);
  if (!isFinite(ticksNum)) ticksNum = 0;

  var tc = '';
  try {
    if (pos && typeof pos.getFormatted === 'function' && typeof seq.getSettings === 'function') {
      var st = seq.getSettings();
      if (st && st.videoFrameRate) {
        tc = String(pos.getFormatted(st.videoFrameRate, st.videoDisplayFormat) || '');
      }
    }
  } catch (eFmt) {
    tc = '';
  }

  if (!tc) {
    tc = folioFormatNominalTc(ticksNum, folioReadFps(seq));
  }

  return {
    sequenceID: String(seq.sequenceID || ''),
    name: String(seq.name || ''),
    ticks: ticks,
    timecode: tc
  };
}

export function listFolioSequencesAction(): Array<Record<string, unknown>> {
  var proj = typeof app !== 'undefined' && app && app.project ? app.project : null;
  if (!proj || !proj.sequences) return [];
  var count = typeof proj.sequences.numSequences === 'number' ? proj.sequences.numSequences : 0;
  var list: Array<Record<string, unknown>> = [];

  for (var i = 0; i < count; i++) {
    var seq = proj.sequences[i];
    if (!seq) continue;
    list.push({
      id: String(seq.sequenceID || ''),
      name: String(seq.name || 'Sequence'),
      bin: folioExtractBinPath(seq)
    });
  }
  return list;
}

export function goToFolioLocationAction(rawArg?: unknown): Record<string, unknown> {
  var opts = folioParseArgObj(rawArg);
  var proj = typeof app !== 'undefined' && app && app.project ? app.project : null;
  if (!proj || !proj.sequences) {
    throw new Error('NOT_FOUND: Nenhum projeto aberto.');
  }

  var wantId = opts.sequenceID !== undefined && opts.sequenceID !== null ? String(opts.sequenceID) : '';
  var wantName =
    opts.name !== undefined && opts.name !== null
      ? String(opts.name).replace(/^\s+|\s+$/g, '').toLowerCase()
      : '';
  var count = typeof proj.sequences.numSequences === 'number' ? proj.sequences.numSequences : 0;

  var targetSeq: any = null;
  var relinked = false;

  if (wantId) {
    for (var i = 0; i < count; i++) {
      var cand = proj.sequences[i];
      if (cand && String(cand.sequenceID || '') === wantId) {
        targetSeq = cand;
        break;
      }
    }
  }

  if (!targetSeq && wantName) {
    var nameMatches: any[] = [];
    for (var j = 0; j < count; j++) {
      var cand2 = proj.sequences[j];
      if (!cand2) continue;
      var cName = String(cand2.name || '').replace(/^\s+|\s+$/g, '').toLowerCase();
      if (cName === wantName) {
        nameMatches.push(cand2);
      }
    }
    if (nameMatches.length === 1) {
      targetSeq = nameMatches[0];
      relinked = true;
    } else if (nameMatches.length > 1) {
      throw new Error('AMBIGUOUS: M\u00faltiplas sequ\u00eancias encontradas com o nome "' + String(opts.name || '') + '".');
    }
  }

  if (!targetSeq) {
    throw new Error('NOT_FOUND: Sequ\u00eancia n\u00e3o encontrada no projeto.');
  }

  var targetId = String(targetSeq.sequenceID || '');
  var currentSeqId = proj.activeSequence ? String(proj.activeSequence.sequenceID || '') : '';
  if (currentSeqId !== targetId) {
    if (typeof proj.openSequence === 'function') {
      proj.openSequence(targetId);
    }
    try {
      proj.activeSequence = targetSeq;
    } catch (eActive) {}
  }

  var active = proj.activeSequence || targetSeq;
  if (opts.ticks !== undefined && opts.ticks !== null && String(opts.ticks) !== '') {
    if (typeof active.setPlayerPosition === 'function') {
      active.setPlayerPosition(String(opts.ticks));
    }
  }

  return {
    ok: true,
    sequenceID: targetId,
    name: String(targetSeq.name || ''),
    relinked: relinked
  };
}
