/**
 * Tells whether the sequence is playing, so the panels can pause their periodic host reads.
 *
 * ExtendScript runs on Premiere's main thread, and the periodic reads (clip effects, audio tracks)
 * walk many objects. Premiere has no "is playing" property, so playback is inferred from the
 * playhead: it moves forward or back at about real time. A drag of the playhead rarely keeps that
 * pace, and paused means no movement, so both keep the normal refresh.
 */
export interface PlayheadSample {
  sequenceId: string | null;
  seconds: number | null;
}

/** Two panels poll on their own timers: within this time they share one reading. */
const SAMPLE_REUSE_MS = 400;
/** An older previous sample says nothing about what is happening now. */
const SAMPLE_MAX_AGE_MS = 3000;
const MIN_PLAY_RATE = 0.5;
const MAX_PLAY_RATE = 1.5;

export function createPlaybackGuard(
  readPlayhead: () => Promise<PlayheadSample>,
  now: () => number = () => Date.now(),
): { isPlaying: () => Promise<boolean> } {
  let last: { sample: PlayheadSample; at: number } | null = null;
  let playing = false;
  let inFlight: Promise<boolean> | null = null;

  const read = async (): Promise<boolean> => {
    try {
      const sample = await readPlayhead();
      const at = now();
      const prev = last;
      last = { sample, at };
      playing = false;
      if (
        prev &&
        prev.sample.sequenceId === sample.sequenceId &&
        typeof prev.sample.seconds === 'number' &&
        typeof sample.seconds === 'number'
      ) {
        const elapsed = at - prev.at;
        if (elapsed > 0 && elapsed <= SAMPLE_MAX_AGE_MS) {
          const rate = (Math.abs(sample.seconds - prev.sample.seconds) * 1000) / elapsed;
          playing = rate >= MIN_PLAY_RATE && rate <= MAX_PLAY_RATE;
        }
      }
    } catch {
      // An unreadable playhead must not freeze the panels: behave as if paused.
      last = null;
      playing = false;
    }
    return playing;
  };

  return {
    isPlaying: () => {
      if (inFlight) return inFlight;
      if (last && now() - last.at < SAMPLE_REUSE_MS) return Promise.resolve(playing);
      inFlight = read().finally(() => {
        inFlight = null;
      });
      return inFlight;
    },
  };
}
