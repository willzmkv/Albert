import { afterEach, describe, expect, it, vi } from 'vitest';
import { coalesce } from '../src/client/coalesce';

describe('coalesce', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('turns any number of calls made during a run into one more run', async () => {
    const ends: Array<() => void> = [];
    const task = vi.fn(() => new Promise<void>((resolve) => ends.push(resolve)));
    const ask = coalesce(task);
    for (let i = 0; i < 70; i++) ask();
    expect(task).toHaveBeenCalledTimes(1);
    ends[0]();
    await vi.waitFor(() => expect(task).toHaveBeenCalledTimes(2));
    ends[1]();
    await new Promise((r) => setTimeout(r, 0));
    expect(task).toHaveBeenCalledTimes(2);
    ask();
    expect(task).toHaveBeenCalledTimes(3);
  });

  it('goes on after a run that fails, and after one that never answers', async () => {
    vi.useFakeTimers();
    const task = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error('x')).mockReturnValueOnce(new Promise(() => {})).mockResolvedValue();
    const ask = coalesce(task);
    ask();
    await vi.advanceTimersByTimeAsync(0);
    ask();
    ask();
    expect(task).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(task).toHaveBeenCalledTimes(3);
  });
});
