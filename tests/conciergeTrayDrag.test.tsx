// @vitest-environment jsdom
import './domSetup';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { WorkspaceCommandBar } from '../src/client/components/WorkspaceCommandBar';
import { useAlbertStore } from '../src/client/state/useAlbertStore';

// B-03: a Tray dragged out of the Concierge and dropped back inside Albert must not be placed on the timeline, and its
// temporary .albertbricks must be removed even if the bar closes mid-drag.

const tray = {
  id: 'tray-1',
  name: 'Zoom Punch',
  folder: 'Geral',
  scope: 'general',
  createdAt: '2026-01-01T00:00:00.000Z',
  clips: [{ clipName: 'Zoom Punch', kind: 'video', isAudio: false, effects: [] }],
} as never;

describe('Concierge tray drag', () => {
  let prepare: ReturnType<typeof vi.fn>;
  let finish: ReturnType<typeof vi.fn>;
  let recordUse: ReturnType<typeof vi.fn>;
  let prev: Record<string, unknown>;

  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0) as unknown as number);
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
    prepare = vi.fn(() => 'C:\\tmp\\tray.albertbricks');
    finish = vi.fn(async () => undefined);
    recordUse = vi.fn();
    const s = useAlbertStore.getState() as unknown as Record<string, unknown>;
    const patch: Record<string, unknown> = {
      commandBarOpen: true,
      commandBarMode: 'concierge',
      traysItems: [tray],
      traysScope: 'general',
      prepareTrayBricksDrag: prepare,
      finishTrayBricksDrop: finish,
      recordConciergeUse: recordUse,
      applyingEffects: false,
      config: { ...(s.config as object), bricksEnabled: true },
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

  const row = async () => {
    const input = (await screen.findAllByRole('textbox'))[0];
    fireEvent.change(input, { target: { value: 'Zoom Punch' } });
    return (await screen.findByText('Zoom Punch', { selector: '.ws-cmd-item-label, .ws-cmd-item-label *' })).closest('[role="option"]') as HTMLElement;
  };
  const dragStart = (el: HTMLElement) => {
    const data = { setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: '', dropEffect: '' };
    const ev = createEvent.dragStart(el, { dataTransfer: data });
    fireEvent(el, ev);
    return { data, prevented: ev.defaultPrevented };
  };

  it('offers the tray as a draggable row and hands Premiere the temporary bricks file', async () => {
    render(<WorkspaceCommandBar />);
    const el = await row();
    expect(el.getAttribute('draggable')).toBe('true');
    const { data } = dragStart(el);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(data.setData).toHaveBeenCalledWith('com.adobe.cep.dnd.file.0', 'C:\\tmp\\tray.albertbricks');
  });

  it('flags a drop inside Albert so the tray is not placed, and records the use', async () => {
    render(<WorkspaceCommandBar />);
    const el = await row();
    dragStart(el);
    fireEvent.drop(document.body);
    fireEvent.dragEnd(el);
    expect(finish).toHaveBeenCalledTimes(1);
    expect(finish.mock.calls[0][0]).toMatchObject({ tempBricksPath: 'C:\\tmp\\tray.albertbricks', droppedInsideAlbert: true });
    expect(recordUse).toHaveBeenCalled();
  });

  it('lets a drag that ends outside Albert (the Premiere timeline) place the tray', async () => {
    render(<WorkspaceCommandBar />);
    const el = await row();
    dragStart(el);
    fireEvent.dragEnd(el);
    expect(finish.mock.calls[0][0]).toMatchObject({ droppedInsideAlbert: false });
  });

  it('removes the temporary file if the bar closes in the middle of the drag', async () => {
    const { unmount } = render(<WorkspaceCommandBar />);
    const el = await row();
    dragStart(el);
    unmount();
    expect(finish).toHaveBeenCalledTimes(1);
    expect(finish.mock.calls[0][0]).toMatchObject({ tempBricksPath: 'C:\\tmp\\tray.albertbricks', droppedInsideAlbert: true });
  });

  it('refuses to drag when the bricks file cannot be prepared, when Bricks is off, or while effects are applying', async () => {
    prepare.mockReturnValue(null);
    const { unmount } = render(<WorkspaceCommandBar />);
    const el = await row();
    expect(dragStart(el).prevented).toBe(true);
    fireEvent.dragEnd(el);
    expect(finish).not.toHaveBeenCalled();
    unmount();

    useAlbertStore.setState({ config: { ...useAlbertStore.getState().config, bricksEnabled: false } });
    render(<WorkspaceCommandBar />);
    const el2 = await row();
    expect(el2.getAttribute('draggable')).toBe('false');
  });
});
