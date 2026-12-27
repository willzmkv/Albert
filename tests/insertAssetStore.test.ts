import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as cepBridge from '../src/client/cepBridge';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as configStore from '../src/node/configStore';
import * as fsBridge from '../src/node/fsBridge';
import { PreviewGenerator } from '../src/node/previewGenerator';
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
    expect(insertMedia).toHaveBeenCalledWith({ filePath: 'C:\\m\\clip.mp4', kind: 'video', asTransition: true, withAudio: true });
  });

  it('leaves the sound out of videos only when audio is off', async () => {
    const { insertMedia } = mocks();
    useAlbertStore.getState().updateConfig({ includeAudioOnInsert: false });
    await useAlbertStore.getState().insertAsset(item({ kind: 'video', path: 'C:\\m\\clip.mp4' }));
    await useAlbertStore.getState().insertAsset(item({ kind: 'audio', path: 'C:\\m\\a.wav' }));
    expect(insertMedia.mock.calls.map(([p]) => p.withAudio)).toEqual([false, true]);
  });

  it('shows the host error and clears it on the next insert', async () => {
    const { insertMogrt } = mocks();
    insertMogrt.mockRejectedValueOnce(new Error('Nenhuma sequência aberta'));
    await useAlbertStore.getState().insertAsset(item());
    expect(useAlbertStore.getState().errorMessage).toBe('Nenhuma sequência aberta');
    await useAlbertStore.getState().insertAsset(item());
    expect(useAlbertStore.getState().errorMessage).toBeNull();
  });

  describe('poster capture after placing a MOGRT', () => {
    const poster = { posterPath: 'C:\cache\poster.png' } as never;
    let capture: ReturnType<typeof vi.fn>;
    let finalize: ReturnType<typeof vi.fn>;
    let tmp: string;

    beforeEach(() => {
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-poster-'));
      const spies: Array<{ mockRestore: () => void }> = [
        vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(true),
        vi.spyOn(fsBridge, 'isNodeAvailable').mockReturnValue(true),
        vi.spyOn(configStore, 'getDefaultDataDir').mockReturnValue(tmp),
        vi.spyOn(PreviewGenerator.prototype, 'getMogrtCaptureTargetPath').mockReturnValue('C:\cache\target.png'),
      ];
      finalize = vi.fn(async () => poster);
      spies.push(vi.spyOn(PreviewGenerator.prototype, 'finalizeCapturedMogrtPoster').mockImplementation(finalize as never));
      capture = vi.fn(async () => ({ ok: true }));
      spies.push(vi.spyOn(cepBridge.hostApi, 'captureClipPreviewFrame').mockImplementation(capture as never));
      spies.push(vi.spyOn(cepBridge.hostApi, 'dropBricks').mockResolvedValue({ clipNodeId: 'dropped-1' } as never));
      restore.push(() => {
        spies.forEach((sp) => sp.mockRestore());
        fs.rmSync(tmp, { recursive: true, force: true });
      });
      useAlbertStore.setState({ previews: {} });
    });

    const settle = () => vi.waitFor(() => expect(capture).toHaveBeenCalled());

    it('captures a frame of the inserted clip and stores it as the poster', async () => {
      mocks();
      await useAlbertStore.getState().insertAsset(item());
      await settle();
      await vi.waitFor(() => expect(useAlbertStore.getState().previews['a1']).toBe(poster));
      expect(capture.mock.calls[0][0]).toEqual({ clipNodeId: 'n1', outputPath: 'C:\cache\target.png', sampleRatio: 0.45 });
      expect(capture).toHaveBeenCalledTimes(1); // the first sample was good enough
    });

    it('tries the second sample point when the first capture fails, and gives up quietly when none decode', async () => {
      mocks();
      capture.mockResolvedValueOnce({ ok: false });
      await useAlbertStore.getState().insertAsset(item());
      await vi.waitFor(() => expect(capture).toHaveBeenCalledTimes(2));
      expect(capture.mock.calls[1][0].sampleRatio).toBe(0.72);
      await vi.waitFor(() => expect(useAlbertStore.getState().previews['a1']).toBe(poster));

      useAlbertStore.setState({ previews: {} });
      capture.mockClear();
      finalize.mockResolvedValue(null);
      await useAlbertStore.getState().insertAsset(item());
      await vi.waitFor(() => expect(capture).toHaveBeenCalledTimes(2));
      await new Promise((r) => setTimeout(r, 10));
      expect(useAlbertStore.getState().previews['a1']).toBeUndefined();
      expect(useAlbertStore.getState().errorMessage).toBeNull();
    });

    it('never turns a capture exception into an insertion error', async () => {
      mocks();
      capture.mockRejectedValue(new Error('host busy'));
      await useAlbertStore.getState().insertAsset(item());
      await settle();
      await new Promise((r) => setTimeout(r, 10));
      expect(useAlbertStore.getState().errorMessage).toBeNull();
    });

    it('does not capture when the MOGRT already has a poster or is not a MOGRT', async () => {
      mocks();
      useAlbertStore.setState({ previews: { a1: poster } as never });
      await useAlbertStore.getState().insertAsset(item());
      await useAlbertStore.getState().insertAsset(item({ id: 'v9', kind: 'video', path: 'C:\m\c.mp4' }));
      await new Promise((r) => setTimeout(r, 10));
      expect(capture).not.toHaveBeenCalled();
    });

    it('also captures from the clip created by a Bricks drop onto the timeline', async () => {
      mocks();
      await useAlbertStore.getState().finishBricksDrop(item(), { droppedInsideAlbert: false, tempBricksPath: null });
      await settle();
      expect(capture.mock.calls[0][0].clipNodeId).toBe('dropped-1');
      await vi.waitFor(() => expect(useAlbertStore.getState().previews['a1']).toBe(poster));
    });
  });
});
