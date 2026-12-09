import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as cepBridge from '../src/client/cepBridge';
import * as fsBridge from '../src/node/fsBridge';
import * as etiquetteRunner from '../src/node/etiquetteRunner';
import { useAlbertStore } from '../src/client/state/useAlbertStore';

const state = (over: Record<string, unknown> = {}) =>
  ({ hasSequence: true, projectPath: 'C:\\p\\Demo.prproj', sequenceName: 'Seq', selectedAudioClips: 2, ...over }) as never;

describe('runEtiquetteLeveling (store action)', () => {
  const restore: Array<() => void> = [];
  const setPrefs = (over: Record<string, unknown>) =>
    useAlbertStore.setState((s) => ({ etiquettePrefs: { ...s.etiquettePrefs, ...over } }));

  beforeEach(() => {
    const spies = [
      vi.spyOn(fsBridge, 'isNodeAvailable').mockReturnValue(true),
      vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(true),
    ];
    restore.push(() => spies.forEach((s) => s.mockRestore()));
    const prev = useAlbertStore.getState().etiquettePrefs;
    useAlbertStore.setState({ etiquetteRunning: false, etiquetteError: null, etiquetteSummary: null, etiquetteProgress: null });
    setPrefs({ scope: 'selection', mode: 'safe', merge: 'separate', destIndex: null });
    restore.push(() => useAlbertStore.setState({ etiquettePrefs: prev, etiquetteRunning: false, etiquetteError: null }));
  });
  afterEach(() => {
    while (restore.length) restore.pop()!();
  });

  const hostState = (s: unknown) => {
    const spy = vi.spyOn(cepBridge.hostApi, 'getEtiquetteState').mockResolvedValue(s as never);
    restore.push(() => spy.mockRestore());
    return spy;
  };
  const pipeline = (impl: () => Promise<unknown>) => {
    const spy = vi.spyOn(etiquetteRunner, 'runEtiquettePipeline').mockImplementation(impl as never);
    restore.push(() => spy.mockRestore());
    return spy;
  };
  const error = () => useAlbertStore.getState().etiquetteError;

  it('explains each missing precondition and never starts the pipeline', async () => {
    const run = pipeline(async () => ({}));

    hostState(state({ hasSequence: false }));
    await useAlbertStore.getState().runEtiquetteLeveling([]);
    expect(error()).toMatch(/sequên|sequence/i);

    hostState(state({ selectedAudioClips: 0 }));
    await useAlbertStore.getState().runEtiquetteLeveling([]);
    expect(error()).toMatch(/clipes de áudio|audio clips/i);

    setPrefs({ scope: 'track' });
    hostState(state());
    await useAlbertStore.getState().runEtiquetteLeveling([]);
    expect(error()).toMatch(/trilha|track/i);

    setPrefs({ scope: 'selection', mode: 'track', destIndex: null });
    await useAlbertStore.getState().runEtiquetteLeveling([]);
    expect(error()).toMatch(/trilha destino|target track/i);

    expect(run).not.toHaveBeenCalled();
    expect(useAlbertStore.getState().etiquetteRunning).toBe(false);
  });

  it('reports a host failure while reading the state', async () => {
    const spy = vi.spyOn(cepBridge.hostApi, 'getEtiquetteState').mockRejectedValue(new Error('host down'));
    restore.push(() => spy.mockRestore());
    await useAlbertStore.getState().runEtiquetteLeveling([]);
    expect(error()).toBe('host down');
  });

  it('refuses without the Node runtime', async () => {
    vi.spyOn(fsBridge, 'isNodeAvailable').mockReturnValue(false);
    await useAlbertStore.getState().runEtiquetteLeveling([]);
    expect(error()).toMatch(/Node/);
  });

  it('runs the pipeline with the preferences, stores the summary and refreshes the state', async () => {
    const hs = hostState(state());
    setPrefs({ scope: 'track', mode: 'safe', merge: 'merge', targetDb: -16 });
    const run = pipeline(async () => ({ processedCount: 3, destTrackName: 'A3', outputDir: 'C:\\out' }));
    await useAlbertStore.getState().runEtiquetteLeveling([0, 1], { gainLimitDb: 9 });
    expect(run).toHaveBeenCalledTimes(1);
    const params = (run.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(params).toMatchObject({ scope: 'track', trackIndices: [0, 1], mode: 'safe', merge: 'merge', sequenceName: 'Seq' });
    expect((params.dspOptions as Record<string, unknown>).targetDb).toBe(-16);
    expect((params.dspOptions as Record<string, unknown>).gainLimitDb).toBe(9); // advanced options override the prefs
    const s = useAlbertStore.getState();
    expect(s.etiquetteSummary).toMatchObject({ processedCount: 3 });
    expect(s.etiquetteRunning).toBe(false);
    expect(s.etiquetteProgress).toBeNull();
    expect(s.etiquetteError).toBeNull();
    expect(s.statusMessage).toMatch(/3/);
    expect(hs.mock.calls.length).toBeGreaterThanOrEqual(2); // once to check, once to refresh afterwards
  });

  it('surfaces pipeline failures and cancellation, and stays usable afterwards', async () => {
    hostState(state());
    pipeline(async () => {
      throw new Error('ffmpeg exploded');
    });
    await useAlbertStore.getState().runEtiquetteLeveling([]);
    expect(error()).toBe('ffmpeg exploded');
    expect(useAlbertStore.getState().etiquetteRunning).toBe(false);

    vi.restoreAllMocks();
    vi.spyOn(fsBridge, 'isNodeAvailable').mockReturnValue(true);
    vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(true);
    hostState(state());
    pipeline(async () => {
      throw new etiquetteRunner.EtiquetteCancelledError();
    });
    await useAlbertStore.getState().runEtiquetteLeveling([]);
    expect(error()).toMatch(/cancelad/i);
    expect(useAlbertStore.getState().etiquetteRunning).toBe(false);
  });

  it('ignores a second run while one is in progress and lets cancel flip the token', async () => {
    hostState(state());
    let release!: () => void;
    let token: { cancelled: boolean } | undefined;
    const run = pipeline(
      (...args: unknown[]) =>
        new Promise((resolve) => {
          token = (args[0] as { cancelToken: { cancelled: boolean } }).cancelToken;
          release = () => resolve({ processedCount: 1, destTrackName: 'A2' });
        }),
    );
    const first = useAlbertStore.getState().runEtiquetteLeveling([]);
    await vi.waitFor(() => expect(token).toBeDefined());
    expect(useAlbertStore.getState().etiquetteRunning).toBe(true);
    await useAlbertStore.getState().runEtiquetteLeveling([]); // ignored
    expect(run).toHaveBeenCalledTimes(1);
    useAlbertStore.getState().cancelEtiquetteLeveling();
    expect(token!.cancelled).toBe(true);
    release();
    await first;
    useAlbertStore.getState().cancelEtiquetteLeveling(); // no active run: harmless
  });
});
