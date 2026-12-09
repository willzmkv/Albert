/**
 * Host side of the asset watch ("import mode"): lets the panel see which clips exist in the active sequence,
 * select a set of them (so the Tray capture sees exactly those) and remove them again.
 */

declare var app: any;

interface WatchClipInfo {
  nodeId: string;
  name: string;
  track: string;
  kind: 'video' | 'audio';
  startTicks: string;
  endTicks: string;
}

function clipIdOf(clip: any, kind: string, trackIndex: number): string {
  var id = clip && clip.nodeId ? String(clip.nodeId) : '';
  if (id) return id;
  // Fallback when the host exposes no node id: stable enough to tell clips apart within one session.
  var start = clip && clip.start ? String(clip.start.ticks) : '';
  return kind + String(trackIndex) + ':' + start + ':' + String(clip && clip.name ? clip.name : '');
}

function eachSequenceClip(
  seq: any,
  visit: (clip: any, kind: 'video' | 'audio', trackIndex: number) => void,
): void {
  var kinds: Array<'video' | 'audio'> = ['video', 'audio'];
  for (var k = 0; k < kinds.length; k++) {
    var tracks = kinds[k] === 'video' ? seq.videoTracks : seq.audioTracks;
    if (!tracks) continue;
    for (var t = 0; t < tracks.numTracks; t++) {
      var track = tracks[t];
      if (!track || !track.clips) continue;
      for (var c = 0; c < track.clips.numItems; c++) {
        var clip = track.clips[c];
        if (clip) visit(clip, kinds[k], t);
      }
    }
  }
}

export function listSequenceClipsAction(): {
  hasSequence: boolean;
  sequenceId: string;
  clips: WatchClipInfo[];
} {
  var seq = typeof app !== 'undefined' && app && app.project ? app.project.activeSequence : null;
  if (!seq) return { hasSequence: false, sequenceId: '', clips: [] };
  var clips: WatchClipInfo[] = [];
  eachSequenceClip(seq, function (clip, kind, trackIndex) {
    clips.push({
      nodeId: clipIdOf(clip, kind, trackIndex),
      name: String(clip.name || ''),
      track: (kind === 'video' ? 'V' : 'A') + String(trackIndex + 1),
      kind: kind,
      startTicks: clip.start ? String(clip.start.ticks) : '0',
      endTicks: clip.end ? String(clip.end.ticks) : '0',
    });
  });
  return { hasSequence: true, sequenceId: String(seq.sequenceID || ''), clips: clips };
}

function wantedIds(opts: any): { [id: string]: boolean } {
  var wanted: { [id: string]: boolean } = {};
  var list = opts && opts.nodeIds ? opts.nodeIds : [];
  for (var i = 0; i < list.length; i++) wanted[String(list[i])] = true;
  return wanted;
}

/** Selects exactly the clips with the given node ids (everything else is deselected). */
export function selectClipsByNodeIdsAction(opts: any): { selected: number } {
  var seq = typeof app !== 'undefined' && app && app.project ? app.project.activeSequence : null;
  if (!seq) throw new Error('Nenhuma sequencia ativa.');
  var wanted = wantedIds(opts);
  var selected = 0;
  eachSequenceClip(seq, function (clip, kind, trackIndex) {
    var hit = wanted[clipIdOf(clip, kind, trackIndex)] === true;
    try {
      clip.setSelected(hit, true);
      if (hit) selected++;
    } catch (e) {}
  });
  return { selected: selected };
}

/** Removes the clips with the given node ids without rippling the timeline. */
export function removeClipsByNodeIdsAction(opts: any): { removed: number } {
  var seq = typeof app !== 'undefined' && app && app.project ? app.project.activeSequence : null;
  if (!seq) throw new Error('Nenhuma sequencia ativa.');
  var wanted = wantedIds(opts);
  var victims: any[] = [];
  eachSequenceClip(seq, function (clip, kind, trackIndex) {
    if (wanted[clipIdOf(clip, kind, trackIndex)] === true) victims.push(clip);
  });
  var removed = 0;
  for (var i = 0; i < victims.length; i++) {
    try {
      victims[i].remove(false, false);
      removed++;
    } catch (e) {}
  }
  return { removed: removed };
}
