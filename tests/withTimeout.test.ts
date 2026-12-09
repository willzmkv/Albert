import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OperationTimeoutError, releaseWhenSettled, withTimeout } from '../src/client/withTimeout';

describe('withTimeout', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('resolves with the value when the promise settles in time', async () => {
    const p = withTimeout(Promise.resolve(42), 1000, 'late');
    await expect(p).resolves.toBe(42);
  });

  it('passes the original rejection through', async () => {
    await expect(withTimeout(Promise.reject(new Error('boom')), 1000, 'late')).rejects.toThrow('boom');
  });

  it('rejects with a timeout error when the host never answers, releasing the caller', async () => {
    const never = new Promise<string>(() => {});
    const p = withTimeout(never, 5000, 'Premiere did not respond');
    const assertion = expect(p).rejects.toBeInstanceOf(OperationTimeoutError);
    await vi.advanceTimersByTimeAsync(5001);
    await assertion;
    await expect(p).rejects.toThrow('Premiere did not respond');
  });

  it('ignores a late answer after the timeout fired', async () => {
    let resolveLate: (v: string) => void = () => {};
    const slow = new Promise<string>((r) => (resolveLate = r));
    const p = withTimeout(slow, 100, 'late');
    const assertion = expect(p).rejects.toThrow('late');
    await vi.advanceTimersByTimeAsync(101);
    await assertion;
    expect(() => resolveLate('too late')).not.toThrow();
  });
});

describe('releaseWhenSettled', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('releases when the work settles, even if the caller already gave up waiting', async () => {
    let finish: () => void = () => {};
    const work = new Promise<void>((resolve) => (finish = resolve));
    const release = vi.fn();
    releaseWhenSettled(work, release);
    await vi.advanceTimersByTimeAsync(300_000); // far past any wait timeout
    expect(release).not.toHaveBeenCalled(); // the host call is still running: stay locked
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(release).toHaveBeenCalledOnce();
  });

  it('also releases when the work fails', async () => {
    const release = vi.fn();
    releaseWhenSettled(Promise.reject(new Error('boom')), release);
    await vi.advanceTimersByTimeAsync(0);
    expect(release).toHaveBeenCalledOnce();
  });

  it('releases after the last-resort limit when the call never returns, and only once', async () => {
    const release = vi.fn();
    releaseWhenSettled(new Promise(() => {}), release, 1000);
    await vi.advanceTimersByTimeAsync(1001);
    expect(release).toHaveBeenCalledOnce();
  });
});
