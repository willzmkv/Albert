// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as cepBridge from '../src/client/cepBridge';
import { EtiquettePanel } from '../src/client/components/EtiquettePanel';
import { createPlaybackGuard, type PlayheadSample } from '../src/client/state/playbackGuard';
import { useAlbertStore } from '../src/client/state/useAlbertStore';
import { getPlayheadSampleAction } from '../src/jsx/folioHost';

/** Runs the guard over [time in ms, playhead in seconds, sequence] steps. */
async function run(steps: Array<[number, number | null, string?]>): Promise<boolean[]> {
  let i = 0;
  const guard = createPlaybackGuard(
    async () => ({ seconds: steps[i][1], sequenceId: steps[i][2] ?? 'a' }),
    () => steps[i][0],
  );
  const out: boolean[] = [];
  for (i = 0; i < steps.length; i++) out.push(await guard.isPlaying());
  return out;
}

describe('playbackGuard', () => {
  it('sees playback in both directions and its end', async () => {
    expect(await run([[0, 10], [600, 10.6], [1200, 11.2], [1800, 11.2]])).toEqual([false, true, true, false]);
    expect(await run([[0, 10], [600, 9.4]])).toEqual([false, true]);
  });

  it('does not take a jump, a sequence change, an old sample or a missing playhead for playback', async () => {
    expect(await run([[0, 10], [600, 25]])).toEqual([false, false]);
    expect(await run([[0, 10], [600, 10.03]])).toEqual([false, false]);
    expect(await run([[0, 10], [600, 10.6, 'b']])).toEqual([false, false]);
    expect(await run([[0, 10], [9000, 19]])).toEqual([false, false]);
    expect(await run([[0, 10], [600, null], [1200, 11.2]])).toEqual([false, false, false]);
  });

  it('shares one reading between panels and behaves as paused when the host fails', async () => {
    let t = 0;
    const read = vi.fn(async (): Promise<PlayheadSample> => ({ sequenceId: 'a', seconds: t / 1000 }));
    const guard = createPlaybackGuard(read, () => t);
    await Promise.all([guard.isPlaying(), guard.isPlaying()]);
    t = 100;
    await guard.isPlaying();
    expect(read).toHaveBeenCalledTimes(1);
    t = 700;
    expect(await guard.isPlaying()).toBe(true);
    read.mockRejectedValueOnce(new Error('host down'));
    t = 1400;
    expect(await guard.isPlaying()).toBe(false);
  });
});

describe('getPlayheadSampleAction', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reads the active sequence, and survives without one', () => {
    vi.stubGlobal('app', { project: { activeSequence: { sequenceID: 's1', getPlayerPosition: () => ({ seconds: 2.5 }) } } });
    expect(getPlayheadSampleAction()).toEqual({ sequenceId: 's1', seconds: 2.5 });
    vi.stubGlobal('app', { project: { activeSequence: null } });
    expect(getPlayheadSampleAction()).toEqual({ sequenceId: null, seconds: null });
  });
});

describe('periodic host reads during playback', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('pauses clip effects and audio tracks while playing, and refreshes both when it stops', async () => {
    vi.useFakeTimers();
    vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(true);
    let playing = false;
    let head = 0;
    let since = Date.now();
    const position = () => (playing ? head + (Date.now() - since) / 1000 : head);
    vi.spyOn(cepBridge.hostApi, 'getPlayheadSample').mockImplementation(async () => ({ sequenceId: 'a', seconds: position() }));
    const effects = vi.spyOn(cepBridge.hostApi, 'getClipEffectsState').mockResolvedValue({
      hasSequence: false, clipNodeId: null, clipName: null, mediaType: null, durationSeconds: 0, fps: 30, components: [],
    } as never);
    const audio = vi.spyOn(cepBridge.hostApi, 'getEtiquetteState').mockResolvedValue({ hasSequence: false, tracks: [] } as never);
    useAlbertStore.setState({ inPremiere: true, etiquetteRunning: false });
    const stop = useAlbertStore.getState().registerClipEffectsSync();
    render(<EtiquettePanel />);
    const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    try {
      await wait(1600);
      expect(effects.mock.calls.length).toBeGreaterThanOrEqual(3);
      expect(audio.mock.calls.length).toBeGreaterThanOrEqual(3);

      playing = true;
      since = Date.now();
      await wait(1600);
      effects.mockClear();
      audio.mockClear();
      await wait(6000);
      expect(effects).not.toHaveBeenCalled();
      expect(audio).not.toHaveBeenCalled();

      head = position();
      playing = false;
      await wait(1600);
      expect(effects).toHaveBeenCalled();
      expect(audio).toHaveBeenCalled();
    } finally {
      stop();
      useAlbertStore.setState({ inPremiere: false });
    }
  });
});
