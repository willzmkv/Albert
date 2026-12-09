import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as cepBridge from '../src/client/cepBridge';
import { trackHostCall } from '../src/client/hostActivity';
import { useAlbertStore } from '../src/client/state/useAlbertStore';
import type { TrayItem } from '../src/shared/types';

// The import watch turns clips that another panel (Animation Composer) put on the timeline into Trays. These tests drive
// the real timer loop with fake time and a fake timeline.

type Clip = { nodeId: string; name: string; kind: string; startTicks: string; endTicks: string };
const clip = (nodeId: string, name: string, kind = 'video', start = '0', end = '254016000000'): Clip => ({
  nodeId,
  name,
  kind,
  startTicks: start,
  endTicks: end,
});

describe('import watch (assetWatchTick)', () => {
  let timeline: Clip[];
  let sequenceId: string;
  let removed: string[][];
  let selected: string[][];
  let captured: Array<{ name: string }>;
  let updated: TrayItem[];
  let captureResult: TrayItem | null;
  const restore: Array<() => void> = [];

  const tray = (id: string, name: string, folder = 'Geral'): TrayItem =>
    ({ id, name, folder, clips: [{ clipName: name, kind: 'video', isAudio: false, effects: [] }] }) as never;

  let clockOffset = 0;
  beforeEach(() => {
    vi.useFakeTimers();
    // hostActivity remembers the last Albert insert by wall-clock time: give every test its own, later, clock
    clockOffset += 3_600_000;
    vi.setSystemTime(Date.now() + clockOffset);
    timeline = [clip('old-1', 'Existing')];
    sequenceId = 'seq-1';
    removed = [];
    selected = [];
    captured = [];
    updated = [];
    captureResult = null;
    const spies = [
      vi.spyOn(cepBridge, 'isRunningInCep').mockReturnValue(true),
      vi.spyOn(cepBridge.hostApi, 'listSequenceClips').mockImplementation(
        async () => ({ hasSequence: true, sequenceId, clips: timeline.map((c) => ({ ...c })) }) as never,
      ),
      vi.spyOn(cepBridge.hostApi, 'selectClipsByNodeIds').mockImplementation(async (ids) => {
        selected.push(ids);
        return { selected: ids.length };
      }),
      vi.spyOn(cepBridge.hostApi, 'removeClipsByNodeIds').mockImplementation(async (ids) => {
        removed.push(ids);
        return { removed: ids.length };
      }),
      vi.spyOn(cepBridge.hostApi, 'exportFramesAcrossRange').mockRejectedValue(new Error('no preview in tests')),
    ];
    restore.push(() => spies.forEach((s) => s.mockRestore()));
    const prev = useAlbertStore.getState();
    useAlbertStore.setState({
      traysItems: [],
      traysBusy: false,
      applyingEffects: false,
      traysError: null,
      captureTrayFromTimeline: (async (opts: { name: string }) => {
        captured.push({ name: opts.name });
        return captureResult;
      }) as never,
      updateTrayItem: ((item: TrayItem) => {
        updated.push(item);
        useAlbertStore.setState((s) => ({ traysItems: [...s.traysItems.filter((t) => t.id !== item.id), item] }));
      }) as never,
    });
    restore.push(() =>
      useAlbertStore.setState({
        captureTrayFromTimeline: prev.captureTrayFromTimeline,
        updateTrayItem: prev.updateTrayItem,
        traysItems: prev.traysItems,
      }),
    );
  });

  afterEach(() => {
    useAlbertStore.getState().stopAssetWatch();
    vi.useRealTimers();
    while (restore.length) restore.pop()!();
  });

  const start = async (removeAfter: boolean) => {
    await useAlbertStore.getState().startAssetWatch({ removeAfter });
    expect(useAlbertStore.getState().assetWatch.active).toBe(true);
  };
  const run = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  it('saves a new asset once its burst settled, names the tray after the clip, files it by type and removes it afterwards', async () => {
    captureResult = tray('t1', 'Graphic');
    await start(true);
    timeline.push(clip('n1', 'Light Leak 12 (a1b2)'), clip('n2', 'Graphic'));
    await run(1200); // first sight: signature recorded, not settled yet
    expect(captured).toHaveLength(0);
    await run(6000);
    expect(captured).toEqual([{ name: 'Light Leak 12 (a1b2)' }]);
    expect(selected).toEqual([['n1', 'n2']]);
    expect(updated[0]).toMatchObject({ id: 't1', name: 'Light Leak 12 (a1b2)' });
    expect(updated[0].folder.startsWith('AC - ')).toBe(true);
    expect(removed).toEqual([['n1', 'n2']]);
    const w = useAlbertStore.getState().assetWatch;
    expect(w.captured).toBe(1);
    expect(w.failed).toBe(0);
    // the same clips are never retried
    await run(10000);
    expect(captured).toHaveLength(1);
  });

  it('keeps the clips on the timeline when "remove after saving" is off', async () => {
    captureResult = tray('t1', 'Graphic');
    await start(false);
    timeline.push(clip('n1', 'Glitch 3 (c3d4)'));
    await run(8000);
    expect(captured).toHaveLength(1);
    expect(removed).toEqual([]);
  });

  it('waits while the burst is still growing', async () => {
    captureResult = tray('t1', 'Graphic');
    await start(true);
    timeline.push(clip('n1', 'Film 1 (e5f6)'));
    await run(1200);
    timeline.push(clip('n2', 'Graphic'));
    await run(1200);
    timeline.push(clip('n3', 'Film Sound.wav', 'audio'));
    await run(1200);
    expect(captured).toHaveLength(0);
    await run(6000);
    expect(captured).toHaveLength(1);
    expect(selected[0]).toEqual(['n1', 'n2', 'n3']);
  });

  it('counts an asset that was already saved as skipped, removing it only when asked', async () => {
    useAlbertStore.setState({ traysItems: [tray('prev', 'Film 1 (e5f6)', 'AC - Overlays')] });
    await start(true);
    timeline.push(clip('n1', 'Film 1 (e5f6)'));
    await run(8000);
    expect(captured).toHaveLength(0);
    expect(removed).toEqual([['n1']]);
    expect(useAlbertStore.getState().assetWatch.skipped).toBe(1);
  });

  it('never removes clips it failed to save', async () => {
    captureResult = null;
    await start(true);
    timeline.push(clip('n1', 'Broken 1 (aaaa)'));
    await run(8000);
    expect(captured).toHaveLength(1);
    expect(removed).toEqual([]);
    expect(useAlbertStore.getState().assetWatch.failed).toBe(1);
    await run(10000);
    expect(captured).toHaveLength(1); // no retry loop
  });

  it('ignores clips that Albert itself inserts (own-insert guard) and never removes them', async () => {
    captureResult = tray('t1', 'Graphic');
    await start(true);
    await trackHostCall('insertMogrt', async () => {
      timeline.push(clip('mine-1', 'My Title (9999)'));
    });
    await run(12000);
    expect(captured).toHaveLength(0);
    expect(removed).toEqual([]);
  });

  it('treats what appears while Trays or effects are busy as Albert\'s own work', async () => {
    captureResult = tray('t1', 'Graphic');
    await start(true);
    useAlbertStore.setState({ traysBusy: true });
    timeline.push(clip('mine-2', 'Inserted Tray Clip (1111)'));
    await run(3000);
    useAlbertStore.setState({ traysBusy: false });
    await run(12000);
    expect(captured).toHaveLength(0);
    expect(removed).toEqual([]);
  });

  it('takes the timeline of a newly active sequence as the baseline, not as an import', async () => {
    captureResult = tray('t1', 'Graphic');
    await start(true);
    sequenceId = 'seq-2';
    timeline = [clip('s2-a', 'Other Sequence Clip'), clip('s2-b', 'Another')];
    await run(12000);
    expect(captured).toHaveLength(0);
    expect(removed).toEqual([]);
    // a real import into the new sequence is still seen
    timeline.push(clip('n9', 'Real Import (7777)'));
    await run(8000);
    expect(captured).toHaveLength(1);
  });

  it('names a graphic without a meaningful clip name from its effects and keeps names unique', async () => {
    useAlbertStore.setState({ traysItems: [tray('x', 'Graphic - Mirror + Gaussian Blur', 'AC - Transições')] });
    captureResult = {
      ...tray('t1', 'Graphic'),
      clips: [{ clipName: 'Graphic', kind: 'video', isAudio: false, effects: [{ effectName: 'Mirror' }, { effectName: 'Gaussian Blur' }] }],
    } as never;
    await start(false);
    timeline.push(clip('n1', 'Graphic'));
    await run(8000);
    expect(updated[0].name).not.toBe('Graphic');
    expect(updated[0].name).not.toBe('Graphic - Mirror + Gaussian Blur'); // taken: made unique
  });

  it('stops polling once stopped', async () => {
    captureResult = tray('t1', 'Graphic');
    await start(false);
    useAlbertStore.getState().stopAssetWatch();
    timeline.push(clip('n1', 'Late (0000)'));
    await run(12000);
    expect(captured).toHaveLength(0);
    expect(useAlbertStore.getState().assetWatch.active).toBe(false);
  });
});
