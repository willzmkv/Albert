// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initTooltips } from '../src/client/tooltips';

describe('in-page hints', () => {
  let stop: () => void;
  const tip = () => document.querySelector('.app-tooltip');
  const over = (el: Element) => el.dispatchEvent(new MouseEvent('pointerover', { bubbles: true, clientX: 5, clientY: 5 }));

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '<div title="Row"><button title="Delete"><i></i></button><b></b></div><p></p>';
    stop = initTooltips();
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('takes the native titles under the mouse, shows the nearest one, and gives them back', () => {
    const button = document.querySelector('button')!;
    over(document.querySelector('i')!);
    expect(document.querySelectorAll('[title]')).toHaveLength(0); // so the browser opens no window of its own
    vi.advanceTimersByTime(600);
    expect(tip()?.textContent).toBe('Delete');
    over(document.querySelector('b')!);
    expect(tip()).toBeNull();
    expect(button.getAttribute('title')).toBe('Delete');
    vi.advanceTimersByTime(600);
    expect(tip()?.textContent).toBe('Row');
    over(document.querySelector('p')!);
    expect(document.querySelectorAll('[title]')).toHaveLength(2);
  });

  it('hides on a press and follows a text that changes under the mouse', async () => {
    const button = document.querySelector('button')!;
    over(button);
    vi.advanceTimersByTime(600);
    button.setAttribute('title', 'Undo');
    await Promise.resolve();
    expect(button.hasAttribute('title')).toBe(false);
    expect(tip()?.textContent).toBe('Undo');
    button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(tip()).toBeNull();
  });
});
