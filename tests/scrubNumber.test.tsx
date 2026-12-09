// @vitest-environment jsdom
import './domSetup';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ScrubNumber } from '../src/client/components/ScrubNumber';

afterEach(cleanup);

const setup = (props: Partial<React.ComponentProps<typeof ScrubNumber>> = {}) => {
  const onCommit = vi.fn();
  const utils = render(<ScrubNumber ariaLabel="Opacidade" value={50} onCommit={onCommit} min={0} max={100} commitIntervalMs={0} {...props} />);
  const el = () => screen.getByRole('spinbutton', { name: 'Opacidade' });
  return { onCommit, el, ...utils };
};

const drag = (el: HTMLElement, from: number, to: number, mods: Record<string, boolean> = {}) => {
  fireEvent.pointerDown(el, { button: 0, clientX: from, pointerId: 1 });
  fireEvent.pointerMove(el, { clientX: to, pointerId: 1, ...mods });
};

describe('ScrubNumber', () => {
  it('shows the value and exposes its range for assistive tech', () => {
    const { el } = setup({ suffix: '%' });
    expect(el().getAttribute('aria-valuenow')).toBe('50');
    expect(el().getAttribute('aria-valuemin')).toBe('0');
    expect(el().getAttribute('aria-valuemax')).toBe('100');
    expect(el().textContent).toContain('50');
    expect(el().textContent).toContain('%');
  });

  it('ignores movement inside the dead zone and treats it as a click that opens typing', () => {
    const { el, onCommit } = setup();
    drag(el(), 100, 101);
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.pointerUp(el());
    const input = screen.getByRole('textbox', { name: 'Opacidade' }) as HTMLInputElement;
    expect(input.value).toBe('50');
  });

  it('scrubs sideways, clamps to the range and commits the final value on release', () => {
    const { el, onCommit } = setup();
    drag(el(), 100, 100 + 1000);
    expect(onCommit).toHaveBeenCalled();
    fireEvent.pointerUp(el());
    const last = onCommit.mock.calls.at(-1)![0];
    expect(last).toBe(100); // clamped to max
    expect(screen.queryByRole('textbox')).toBeNull(); // a drag never opens typing
  });

  it('puts the start value back when the gesture is cancelled and never opens typing', () => {
    const { el, onCommit } = setup();
    drag(el(), 100, 160);
    const moved = onCommit.mock.calls.at(-1)![0];
    expect(moved).not.toBe(50);
    fireEvent.pointerCancel(el());
    expect(onCommit.mock.calls.at(-1)![0]).toBe(50);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('a cancel without a drag is harmless', () => {
    const { el, onCommit } = setup();
    fireEvent.pointerCancel(el());
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('commits typed numbers clamped, ignores garbage, and Escape discards', () => {
    const { el, onCommit } = setup();
    fireEvent.keyDown(el(), { key: 'Enter' });
    let input = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '250' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onCommit).toHaveBeenLastCalledWith(100);

    fireEvent.keyDown(el(), { key: 'Enter' });
    input = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'abc' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onCommit).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(el(), { key: 'Enter' });
    input = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '20' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(el()).toBeTruthy();
  });

  it('steps with the arrow keys from the value that is shown, not a stale one', () => {
    const { el, onCommit, rerender } = setup({ step: 1 });
    fireEvent.keyDown(el(), { key: 'ArrowUp' });
    expect(onCommit).toHaveBeenLastCalledWith(51);
    // host has not answered yet: the next press builds on the held value
    fireEvent.keyDown(el(), { key: 'ArrowUp' });
    expect(onCommit).toHaveBeenLastCalledWith(52);
    fireEvent.keyDown(el(), { key: 'ArrowLeft' });
    expect(onCommit).toHaveBeenLastCalledWith(51);
    // the host reports a value: it takes over
    rerender(<ScrubNumber ariaLabel="Opacidade" value={80} onCommit={onCommit} min={0} max={100} commitIntervalMs={0} />);
    expect(el().getAttribute('aria-valuenow')).toBe('80');
  });

  it('does not start a drag with a non-primary button', () => {
    const { el, onCommit } = setup();
    fireEvent.pointerDown(el(), { button: 2, clientX: 0, pointerId: 1 });
    fireEvent.pointerMove(el(), { clientX: 200, pointerId: 1 });
    expect(onCommit).not.toHaveBeenCalled();
  });
});
