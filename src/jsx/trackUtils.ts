export interface ClipInterval {
  start: number;
  end: number;
}

export interface FreeTrackResult {
  videoTrackIndex: number;
  audioTrackIndex: number;
  neededVideoTracks: number;
  neededAudioTracks: number;
}

export function isTrackIntervalFree(clips: ClipInterval[], startSec: number, durationSec: number): boolean {
  var endSec = startSec + durationSec;
  for (var i = 0; i < clips.length; i++) {
    var c = clips[i];
    if (startSec < c.end && c.start < endSec) {
      return false;
    }
  }
  return true;
}

export function findFreeTracks(
  videoTracksClips: ClipInterval[][],
  audioTracksClips: ClipInterval[][],
  startSec: number,
  durationSec: number,
  needVideo: boolean,
  needAudio: boolean,
): FreeTrackResult {
  var vIdx = -1;
  var aIdx = -1;
  var neededV = 0;
  var neededA = 0;

  if (needVideo) {
    for (var i = 0; i < videoTracksClips.length; i++) {
      if (isTrackIntervalFree(videoTracksClips[i], startSec, durationSec)) {
        vIdx = i;
        break;
      }
    }
    if (vIdx < 0) {
      vIdx = videoTracksClips.length;
      neededV = 1;
    }
  }

  if (needAudio) {
    for (var j = 0; j < audioTracksClips.length; j++) {
      if (isTrackIntervalFree(audioTracksClips[j], startSec, durationSec)) {
        aIdx = j;
        break;
      }
    }
    if (aIdx < 0) {
      aIdx = audioTracksClips.length;
      neededA = 1;
    }
  }

  return {
    videoTrackIndex: vIdx,
    audioTrackIndex: aIdx,
    neededVideoTracks: neededV,
    neededAudioTracks: neededA,
  };
}

export function computeTransitionStartSeconds(
  playheadSeconds: number,
  cutOffsetSeconds: number,
  asTransition: boolean,
): number {
  if (!asTransition || cutOffsetSeconds <= 0) return playheadSeconds;
  var res = playheadSeconds - cutOffsetSeconds;
  return res >= 0 ? res : 0;
}
