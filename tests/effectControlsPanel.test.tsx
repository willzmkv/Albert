// @vitest-environment jsdom
import './domSetup';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { EffectControlsPanel } from '../src/client/components/EffectControlsPanel';
import { useAlbertStore } from '../src/client/state/useAlbertStore';

// B-10: Delete/Backspace on the panel reached both the React handler and the window listener, so removing the selected
// effect was attempted twice (the second call hit a shifted component index and could remove the wrong effect).

const comp = (componentIndex: number, displayName: string, isIntrinsic = false) => ({
  componentIndex,
  displayName,
  matchName: `AE.${displayName}`,
  mediaType: 'video' as const,
  isIntrinsic,
  properties: [],
});

describe('EffectControlsPanel keyboard handling', () => {
  let removeClipEffect: ReturnType<typeof vi.fn>;
  let reorderClipEffects: ReturnType<typeof vi.fn>;
  let prev: Record<string, unknown>;

  beforeEach(() => {
    removeClipEffect = vi.fn(async () => undefined);
    reorderClipEffects = vi.fn(async () => undefined);
    const s = useAlbertStore.getState() as unknown as Record<string, unknown>;
    prev = {};
    const patch: Record<string, unknown> = {
      registerClipEffectsSync: () => () => undefined,
      refreshClipEffects: async () => undefined,
      removeClipEffect,
      reorderClipEffects,
      removeClipEffectKeyframes: vi.fn(async () => undefined),
      clipEffectsState: {
        hasSequence: true,
        clipNodeId: 'clip-1',
        clipName: 'Clip A',
        mediaType: 'video',
        durationSeconds: 5,
        fps: 30,
        playheadRatio: 0.2,
        components: [comp(0, 'Motion', true), comp(1, 'Blur'), comp(2, 'Glow'), comp(3, 'Sharpen')],
      },
      applyingEffects: false,
      effectsError: null,
      effectsStatusNote: null,
      pausedEffects: [],
      activeTab: 'controls',
    };
    for (const k of Object.keys(patch)) prev[k] = s[k];
    useAlbertStore.setState(patch as never);
  });
  afterEach(() => {
    cleanup();
    useAlbertStore.setState(prev as never);
  });

  const panel = () => document.querySelector('.effect-controls-panel') as HTMLElement;
  const card = (name: string) => screen.getByText(name).closest('.prop-group') as HTMLElement;
  const select = (name: string) => fireEvent.click(screen.getByText(name));

  it('removes the selected effect exactly once per Delete press', () => {
    render(<EffectControlsPanel isVisibleInWorkspace />);
    select('Glow');
    expect(card('Glow').className).toContain('ec-card-selected');
    panel().focus();
    fireEvent.keyDown(panel(), { key: 'Delete' });
    expect(removeClipEffect).toHaveBeenCalledTimes(1);
    expect(removeClipEffect).toHaveBeenCalledWith(2);
  });

  it('also reacts to a key pressed on a focused child (event bubbles to both listeners)', () => {
    render(<EffectControlsPanel isVisibleInWorkspace />);
    select('Blur');
    const child = card('Blur').querySelector('button') as HTMLElement;
    child.focus();
    fireEvent.keyDown(child, { key: 'Backspace' });
    expect(removeClipEffect).toHaveBeenCalledTimes(1);
    expect(removeClipEffect).toHaveBeenCalledWith(1);
  });

  it('selecting a keyframe unselects the effect, so that a second Delete cannot remove it', () => {
    const blur = {
      ...comp(1, 'Blur'),
      properties: [
        {
          paramIndex: 0,
          displayName: 'Amount',
          kind: 'number' as const,
          value: 5,
          isTimeVarying: true,
          keyCount: 1,
          keyframes: [{ ticks: '1000', offsetRatio: 0.5, relSeconds: 2.5, value: 5, interp: 0 }],
        },
      ],
    };
    useAlbertStore.setState({
      scrubClipPlayhead: async () => undefined,
      clipEffectsState: { ...useAlbertStore.getState().clipEffectsState!, components: [blur] },
    } as never);
    render(<EffectControlsPanel isVisibleInWorkspace />);
    select('Blur');
    expect(card('Blur').className).toContain('ec-card-selected');
    if (!document.querySelector('.ec-kf-diamond')) select('Blur');
    const kf = document.querySelector('.ec-kf-diamond') as HTMLElement;
    fireEvent.pointerDown(kf, { button: 0, clientX: 5, clientY: 5 });
    fireEvent.pointerUp(window, { button: 0, clientX: 5, clientY: 5 });
    expect(document.activeElement).toBe(panel());
    fireEvent.keyDown(panel(), { key: 'Delete' });
    fireEvent.keyDown(panel(), { key: 'Delete' });
    expect(useAlbertStore.getState().removeClipEffectKeyframes).toHaveBeenCalledTimes(1);
    expect(removeClipEffect).not.toHaveBeenCalled();
    const field = document.querySelector('.ec-val-input') as HTMLInputElement;
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: '' } });
    expect(field.value).toBe('');
    fireEvent.blur(field);
    expect(field.value).toBe('5');
  });

  it('never deletes a built-in effect (Motion)', () => {
    render(<EffectControlsPanel isVisibleInWorkspace />);
    select('Motion');
    panel().focus();
    fireEvent.keyDown(panel(), { key: 'Delete' });
    expect(removeClipEffect).not.toHaveBeenCalled();
  });

  it('does nothing without a selection, and Escape clears the selection', () => {
    render(<EffectControlsPanel isVisibleInWorkspace />);
    panel().focus();
    fireEvent.keyDown(panel(), { key: 'Delete' });
    expect(removeClipEffect).not.toHaveBeenCalled();
    select('Glow');
    fireEvent.keyDown(panel(), { key: 'Escape' });
    expect(card('Glow').className).not.toContain('ec-card-selected');
    fireEvent.keyDown(panel(), { key: 'Delete' });
    expect(removeClipEffect).not.toHaveBeenCalled();
  });

  it('ignores Delete typed into a text field', () => {
    render(<EffectControlsPanel isVisibleInWorkspace />);
    select('Glow');
    const input = document.createElement('input');
    panel().appendChild(input);
    input.focus();
    fireEvent.keyDown(input, { key: 'Delete' });
    expect(removeClipEffect).not.toHaveBeenCalled();
  });

  it('ignores keys when the focus is outside this panel', () => {
    render(
      <>
        <EffectControlsPanel isVisibleInWorkspace />
        <button id="outside">outside</button>
      </>,
    );
    select('Glow');
    const outside = document.getElementById('outside')!;
    outside.focus();
    fireEvent.keyDown(outside, { key: 'Delete' });
    expect(removeClipEffect).not.toHaveBeenCalled();
  });

  it('stops listening to the window once unmounted', () => {
    const { unmount } = render(<EffectControlsPanel isVisibleInWorkspace />);
    select('Glow');
    panel().focus();
    unmount();
    fireEvent.keyDown(window, { key: 'Delete' });
    expect(removeClipEffect).not.toHaveBeenCalled();
  });

  it('reorders only non-built-in effects with the move buttons, sending the full new order', () => {
    render(<EffectControlsPanel isVisibleInWorkspace />);
    const down = screen.getAllByRole('button', { name: /Mover .* para baixo|Move .* down/i });
    const up = screen.getAllByRole('button', { name: /Mover .* para cima|Move .* up/i });
    expect(down.length).toBeGreaterThan(0);
    expect(up.length).toBeGreaterThan(0);
    // first movable effect (Blur) has no "up"; moving it down swaps with Glow
    const blurDown = within(card('Blur')).getByRole('button', { name: /down|baixo/i });
    fireEvent.click(blurDown);
    expect(reorderClipEffects).toHaveBeenCalledWith([2, 1, 3]);
  });
});

