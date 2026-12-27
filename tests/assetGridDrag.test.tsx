// @vitest-environment jsdom
import './domSetup';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { AssetGrid } from '../src/client/components/AssetGrid';
import { useAlbertStore } from '../src/client/state/useAlbertStore';
import { albertCreatedClipsSince } from '../src/client/hostActivity';
import { hostApi } from '../src/client/cepBridge';
import { resetNativeAssetDragForTests, silentDefinition } from '../src/client/workspace/assetDragBridge';
import type { AssetItem } from '../src/shared/types';

// B-04: a MOGRT dragged inside Albert (dropped on a tray, a Valet slot, the search box...) must never be placed on the
// timeline, and its temporary .albertbricks file must be removed in every ending of the drag.

const nativeStatus = vi.hoisted(() => ({ current: null as { native?: string; pid?: number } | null }));
vi.mock('../src/node/controlSurfaceClient', async (original) => ({
  ...(await original<object>()),
  readControlSurfaceStatus: () => nativeStatus.current,
}));

vi.mock('../src/node/zipEntry', () => ({ readZipEntrySync: (file: string) => (file.includes('Lower Third') ? '{"def":1,"hasaudio":true}' : null) }));

const mogrt = { id: 'm1', kind: 'mogrt', name: 'Lower Third', path: 'C:\\lib\\Lower Third.mogrt', durationSeconds: 5 } as unknown as AssetItem;
const video = { id: 'v1', kind: 'video', name: 'Clip', path: 'C:\\lib\\clip.mp4' } as unknown as AssetItem;

describe('AssetGrid drag and drop', () => {
  let prepare: ReturnType<typeof vi.fn>;
  let finish: ReturnType<typeof vi.fn>;
  let insert: ReturnType<typeof vi.fn>;
  let prev: Record<string, unknown>;

  beforeEach(() => {
    nativeStatus.current = null;
    resetNativeAssetDragForTests();
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        disconnect() {}
        unobserve() {}
      },
    );
    prepare = vi.fn(() => 'C:\\tmp\\drag.albertbricks');
    finish = vi.fn(async () => undefined);
    insert = vi.fn(async () => undefined);
    const s = useAlbertStore.getState() as unknown as Record<string, unknown>;
    const patch: Record<string, unknown> = {
      prepareBricksDrag: prepare,
      finishBricksDrop: finish,
      insertAsset: insert,
      requestPreview: async () => undefined,
      config: { ...(s.config as object), bricksEnabled: true },
      previews: {},
    };
    prev = {};
    for (const k of Object.keys(patch)) prev[k] = s[k];
    useAlbertStore.setState(patch as never);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    useAlbertStore.setState(prev as never);
  });

  const card = (name: string) => screen.getByText(name).closest('.asset-card') as HTMLElement;
  const dt = () => ({ setData: vi.fn(), dropEffect: '' });
  const start = (el: HTMLElement, data = dt()) => {
    const ev = createEvent.dragStart(el, { dataTransfer: data });
    fireEvent(el, ev);
    return { data, prevented: ev.defaultPrevented };
  };

  it('hands Premiere the temporary bricks file for a MOGRT and the plain path for other media', () => {
    render(<AssetGrid filteredItemsOverride={[mogrt, video]} />);
    const m = start(card('Lower Third'));
    expect(prepare).toHaveBeenCalledWith(mogrt);
    expect(m.data.setData).toHaveBeenCalledWith('com.adobe.cep.dnd.file.0', 'C:\\tmp\\drag.albertbricks');
    const v = start(card('Clip'));
    expect(v.data.setData).toHaveBeenCalledWith('com.adobe.cep.dnd.file.0', 'C:\\lib\\clip.mp4');
    expect(prepare).toHaveBeenCalledTimes(1);
  });

  it('cancels the drag when the bricks file could not be prepared', () => {
    prepare.mockReturnValue(null);
    render(<AssetGrid filteredItemsOverride={[mogrt]} />);
    const { prevented, data } = start(card('Lower Third'));
    expect(prevented).toBe(true);
    expect(data.setData).not.toHaveBeenCalled();
    fireEvent.dragEnd(card('Lower Third'));
    // nothing was prepared, so nothing to clean; the host side still gets the chance to see "no drop inside"
    expect(finish.mock.calls.every(([, o]) => o.tempBricksPath === null)).toBe(true);
  });

  it('reports a drop that happened inside Albert so the host does not place the clip', () => {
    render(<AssetGrid filteredItemsOverride={[mogrt]} />);
    start(card('Lower Third'));
    fireEvent.drop(document.body); // e.g. onto a tray or a Valet slot
    fireEvent.dragEnd(card('Lower Third'));
    expect(finish).toHaveBeenCalledTimes(1);
    expect(finish).toHaveBeenCalledWith(mogrt, { tempBricksPath: 'C:\\tmp\\drag.albertbricks', droppedInsideAlbert: true });
  });

  it('reports a drag that ended outside Albert (into Premiere) as not dropped inside', () => {
    render(<AssetGrid filteredItemsOverride={[mogrt]} />);
    start(card('Lower Third'));
    fireEvent.dragEnd(card('Lower Third'));
    expect(finish).toHaveBeenCalledWith(mogrt, { tempBricksPath: 'C:\\tmp\\drag.albertbricks', droppedInsideAlbert: false });
  });

  it('a drop from an earlier gesture does not leak into the next drag', () => {
    render(<AssetGrid filteredItemsOverride={[mogrt]} />);
    fireEvent.drop(document.body); // nothing is being dragged: ignored
    start(card('Lower Third'));
    fireEvent.dragEnd(card('Lower Third'));
    expect(finish).toHaveBeenLastCalledWith(mogrt, expect.objectContaining({ droppedInsideAlbert: false }));
    finish.mockClear();
    start(card('Lower Third'));
    fireEvent.drop(document.body);
    fireEvent.dragEnd(card('Lower Third'));
    expect(finish).toHaveBeenLastCalledWith(mogrt, expect.objectContaining({ droppedInsideAlbert: true }));
  });

  it('cleans the temporary file when the card unmounts in the middle of a drag, and never places the clip', () => {
    const { unmount } = render(<AssetGrid filteredItemsOverride={[mogrt]} />);
    start(card('Lower Third'));
    unmount();
    expect(finish).toHaveBeenCalledTimes(1);
    expect(finish).toHaveBeenCalledWith(mogrt, { tempBricksPath: 'C:\\tmp\\drag.albertbricks', droppedInsideAlbert: true });
  });

  it('does not ask the host to finish anything for non-MOGRT media', () => {
    render(<AssetGrid filteredItemsOverride={[video]} />);
    start(card('Clip'));
    fireEvent.dragEnd(card('Clip'));
    expect(finish).not.toHaveBeenCalled();
  });

  it('makes MOGRT cards non-draggable when the Bricks drag is off', () => {
    useAlbertStore.setState({ config: { ...useAlbertStore.getState().config, bricksEnabled: false } });
    render(<AssetGrid filteredItemsOverride={[mogrt, video]} />);
    expect(card('Lower Third').getAttribute('draggable')).toBe('false');
    expect(card('Clip').getAttribute('draggable')).toBe('true');
  });

  it('hands library files to the native module, with or without Bricks', () => {
    nativeStatus.current = { native: 'ready, library drag', pid: process.pid };
    const free = vi.spyOn(hostApi, 'freeSourceTracks').mockResolvedValue({ ok: true });
    for (const bricksEnabled of [false, true]) {
      useAlbertStore.setState({ config: { ...useAlbertStore.getState().config, bricksEnabled } });
      render(<AssetGrid filteredItemsOverride={[mogrt, video]} />);
      expect(card('Lower Third').getAttribute('draggable')).toBe('true');
      const m = start(card('Lower Third'));
      expect(m.prevented).toBe(false);
      expect(m.data.setData.mock.calls).toEqual([
        ['application/x-albert-definition', '{"def":1,"hasaudio":true}'],
        ['application/x-albert-asset', 'template\nC:\\lib\\Lower Third.mogrt'],
      ]);
      fireEvent.dragEnd(card('Lower Third'));
      const v = start(card('Clip'));
      expect(v.data.setData).toHaveBeenCalledWith('application/x-albert-asset', 'media\nC:\\lib\\clip.mp4');
      cleanup();
    }
    expect(free).toHaveBeenCalledTimes(4);
    free.mockRestore();
    // Premiere placed the clip by itself: the Bricks route would insert it a second time.
    expect(prepare).not.toHaveBeenCalled();
    expect(finish).not.toHaveBeenCalled();
  });

  it('leaves the sound of a MOGRT out when "With Audio" is off', () => {
    nativeStatus.current = { native: 'ready, library drag', pid: process.pid };
    vi.spyOn(hostApi, 'freeSourceTracks').mockResolvedValue({ ok: true });
    useAlbertStore.setState({ config: { ...useAlbertStore.getState().config, includeAudioOnInsert: false } });
    render(<AssetGrid filteredItemsOverride={[mogrt]} />);
    const { data } = start(card('Lower Third'));
    expect(data.setData).toHaveBeenCalledWith('application/x-albert-definition', '{"def":1,"hasaudio":false}');
  });

  it('leaves the sound of a video out when "With Audio" is off, but not a sound itself', () => {
    nativeStatus.current = { native: 'ready, library drag', pid: process.pid };
    vi.spyOn(hostApi, 'freeSourceTracks').mockResolvedValue({ ok: true });
    useAlbertStore.setState({ config: { ...useAlbertStore.getState().config, includeAudioOnInsert: false } });
    const sound = { id: 'a1', kind: 'audio', name: 'Whoosh', path: 'C:\\lib\\whoosh.wav' } as unknown as AssetItem;
    render(<AssetGrid filteredItemsOverride={[video, sound]} />);
    expect(start(card('Clip')).data.setData).toHaveBeenCalledWith('application/x-albert-asset', 'media-silent\nC:\\lib\\clip.mp4');
    expect(start(card('Whoosh')).data.setData).toHaveBeenCalledWith('application/x-albert-asset', 'media\nC:\\lib\\whoosh.wav');
  });

  it('opens videos and sounds in the Source Monitor from the right-click menu', async () => {
    const open = vi.spyOn(hostApi, 'openInSourceMonitor').mockResolvedValue({ ok: true });
    render(<AssetGrid filteredItemsOverride={[mogrt, video]} />);
    fireEvent.contextMenu(card('Lower Third'));
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.contextMenu(card('Clip'));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.contextMenu(card('Clip'));
    fireEvent.click(screen.getByRole('menuitem'));
    expect(open).toHaveBeenCalledWith({ filePath: 'C:\\lib\\clip.mp4' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(insert).not.toHaveBeenCalled();
    open.mockRestore();
  });

  it('changes only the sound in the definition of a silent MOGRT', () => {
    const rest = '"duration":{"scale":25,"value":9007199254740993},"text":"é \\"x\\""';
    expect(
      silentDefinition(
        `{"audiochannellayout":[{"channellabel":100},{"channellabel":101}],"audiosamplerate":{"ticksperframe":5292000},"hasaudio" : true,${rest}}`,
      ),
    ).toBe(`{"audiochannellayout":[],"audiosamplerate":{"ticksperframe":9223372036854775807},"hasaudio" : false,${rest}}`);
  });

  it('tells the import watch that the clip of a drag is Albert\'s own, also when the card goes away', () => {
    nativeStatus.current = { native: 'ready, library drag', pid: process.pid };
    vi.spyOn(hostApi, 'freeSourceTracks').mockResolvedValue({ ok: true });
    const future = Date.now() + 60_000;
    const { unmount } = render(<AssetGrid filteredItemsOverride={[mogrt, video]} />);
    for (const name of ['Lower Third', 'Clip']) {
      start(card(name));
      expect(albertCreatedClipsSince(future)).toBe(true);
      fireEvent.dragEnd(card(name));
      expect(albertCreatedClipsSince(future)).toBe(false);
      expect(albertCreatedClipsSince(Date.now() - 1000)).toBe(true);
    }
    start(card('Clip'));
    unmount();
    expect(albertCreatedClipsSince(future)).toBe(false);
  });

  it('does not start a MOGRT drag when the file cannot be read and Bricks is off', () => {
    nativeStatus.current = { native: 'ready, library drag', pid: process.pid };
    prepare.mockReturnValue(null);
    useAlbertStore.setState({ config: { ...useAlbertStore.getState().config, bricksEnabled: false } });
    render(<AssetGrid filteredItemsOverride={[{ ...mogrt, name: 'Broken', path: 'C:\\lib\\broken.mogrt' } as AssetItem]} />);
    const { prevented, data } = start(card('Broken'));
    expect(prevented).toBe(true);
    expect(data.setData).not.toHaveBeenCalled();
  });

  it.each([
    ['the module took no drags', { native: 'ready', pid: process.pid }],
    ['Premiere is gone and left its status file', { native: 'ready, library drag', pid: 2 ** 30 }],
  ])('keeps the previous MOGRT behavior when %s', (_why, status) => {
    nativeStatus.current = status;
    useAlbertStore.setState({ config: { ...useAlbertStore.getState().config, bricksEnabled: false } });
    render(<AssetGrid filteredItemsOverride={[mogrt]} />);
    expect(card('Lower Third').getAttribute('draggable')).toBe('false');
  });

  it('inserts on double click and filters through the labelled search box', () => {
    const onSearch = vi.fn();
    render(<AssetGrid filteredItemsOverride={[video]} inlineSearchQuery="clip" onChangeInlineSearch={onSearch} />);
    fireEvent.doubleClick(card('Clip'));
    expect(insert).toHaveBeenCalledWith(video, false);
    fireEvent.change(screen.getByRole('textbox', { name: /Buscar no Browse|Search Browse/ }), { target: { value: 'novo' } });
    expect(onSearch).toHaveBeenCalledWith('novo');
    fireEvent.click(screen.getByRole('button', { name: /Limpar busca|Clear search/ }));
    expect(onSearch).toHaveBeenLastCalledWith('');
  });
});
