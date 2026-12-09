// @vitest-environment jsdom
import './domSetup';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { AssetGrid } from '../src/client/components/AssetGrid';
import { useAlbertStore } from '../src/client/state/useAlbertStore';
import type { AssetItem } from '../src/shared/types';

// B-04: a MOGRT dragged inside Albert (dropped on a tray, a Valet slot, the search box...) must never be placed on the
// timeline, and its temporary .albertbricks file must be removed in every ending of the drag.

const mogrt = { id: 'm1', kind: 'mogrt', name: 'Lower Third', path: 'C:\\lib\\Lower Third.mogrt', durationSeconds: 5 } as unknown as AssetItem;
const video = { id: 'v1', kind: 'video', name: 'Clip', path: 'C:\\lib\\clip.mp4' } as unknown as AssetItem;

describe('AssetGrid drag and drop', () => {
  let prepare: ReturnType<typeof vi.fn>;
  let finish: ReturnType<typeof vi.fn>;
  let insert: ReturnType<typeof vi.fn>;
  let prev: Record<string, unknown>;

  beforeEach(() => {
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
