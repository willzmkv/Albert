import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OperationTimeoutError, withTimeout } from '../src/client/withTimeout';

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
