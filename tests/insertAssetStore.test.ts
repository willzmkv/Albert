import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as cepBridge from '../src/client/cepBridge';
import { useAlbertStore } from '../src/client/state/useAlbertStore';

describe('insertAsset (store action)', () => {
  const restore: Array<() => void> = [];
  const item = (over: Record<string, unknown> = {}) =>
    ({ id: 'a1', kind: 'mogrt', name: 'Title', path: 'C:\\t\\Title.mogrt', durationSeconds: 6, ...over }) as never;

  const mocks = () => {
    const insertMogrt = vi.spyOn(cepBridge.hostApi, 'insertMogrt').mockResolvedValue({ clipNodeId: 'n1' } as never);
    const replaceMogrt = vi.spyOn(cepBridge.hostApi, 'replaceMogrt').mockResolvedValue({} as never);
    const insertMedia = vi.spyOn(cepBridge.hostApi, 'insertMedia').mockResolvedValue({} as never);
    const selection = vi.spyOn(cepBridge.hostApi, 'getSelectionState').mockResolvedValue({
      hasSequence: false,
      editableClips: [],
    } as never);
    restore.push(() => [insertMogrt, replaceMogrt, insertMedia, selection].forEach((s) => s.mockRestore()));
    return { insertMogrt, replaceMogrt, insertMedia };
  };

  beforeEach(() => {
    const cep = vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(false);
    restore.push(() => cep.mockRestore());
    const cfg = useAlbertStore.getState().config;
    useAlbertStore.getState().updateConfig({
      includeAudioOnInsert: true,
      transitionCutMode: false,
      keepTextsOnReplace: true,
      keepColorsOnReplace: false,
    });
    restore.push(() => useAlbertStore.getState().updateConfig(cfg));
    useAlbertStore.setState({ errorMessage: null });
  });
  afterEach(() => {
    while (restore.length) restore.pop()!();
  });

  it('inserts a MOGRT with the configured options and half its duration as the cut offset', async () => {
    const { insertMogrt, replaceMogrt } = mocks();
    useAlbertStore.getState().updateConfig({ transitionCutMode: true });
    await useAlbertStore.getState().insertAsset(item());
    expect(replaceMogrt).not.toHaveBeenCalled();
    expect(insertMogrt).toHaveBeenCalledWith({
      mogrtPath: 'C:\\t\\Title.mogrt',
      withAudio: true,
      asTransition: true,
      durationSeconds: 6,
      cutOffsetSeconds: 3,
      replaceSelected: false,
      keepTexts: true,
      keepColors: false,
      keepTransform: false,
    });
  });

  it('defaults to 4 seconds when the MOGRT has no known duration', async () => {
    const { insertMogrt } = mocks();
    await useAlbertStore.getState().insertAsset(item({ durationSeconds: undefined }));
    expect(insertMogrt.mock.calls[0][0]).toMatchObject({ durationSeconds: 4, cutOffsetSeconds: 2 });
  });

  it('replaces the selected clip instead of inserting when asked', async () => {
    const { insertMogrt, replaceMogrt } = mocks();
    await useAlbertStore.getState().insertAsset(item(), true);
    expect(insertMogrt).not.toHaveBeenCalled();
    expect(replaceMogrt.mock.calls[0][0]).toMatchObject({ replaceSelected: true, keepTexts: true, keepColors: false });
  });

  it('inserts other media through insertMedia', async () => {
    const { insertMogrt, insertMedia } = mocks();
    useAlbertStore.getState().updateConfig({ transitionCutMode: true });
    await useAlbertStore.getState().insertAsset(item({ kind: 'video', path: 'C:\\m\\clip.mp4' }));
    expect(insertMogrt).not.toHaveBeenCalled();
    expect(insertMedia).toHaveBeenCalledWith({ filePath: 'C:\\m\\clip.mp4', kind: 'video', asTransition: true });
  });

  it('shows the host error and clears it on the next insert', async () => {
    const { insertMogrt } = mocks();
    insertMogrt.mockRejectedValueOnce(new Error('Nenhuma sequência aberta'));
    await useAlbertStore.getState().insertAsset(item());
    expect(useAlbertStore.getState().errorMessage).toBe('Nenhuma sequência aberta');
    await useAlbertStore.getState().insertAsset(item());
    expect(useAlbertStore.getState().errorMessage).toBeNull();
  });
});
