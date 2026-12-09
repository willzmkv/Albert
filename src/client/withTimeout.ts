export class OperationTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OperationTimeoutError';
  }
}

/**
 * Rejects after `ms` if `promise` has not settled. The panel talks to Premiere through `evalScript`, which
 * has no timeout of its own: when Premiere never calls back (busy, modal dialog), the awaiting code would
 * hang forever and keep its lock closed. The underlying call is not cancelled, only no longer awaited.
 */
export function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new OperationTimeoutError(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/**
 * Calls `release` once `work` settles. A timeout stops the panel from WAITING, but the call is still queued in
 * Premiere, so the guard that prevents a second mutation on the same clip must stay closed until that call is
 * really over (or `maxMs` passed, as a last resort so a call that never returns cannot lock the panel forever).
 */
export function releaseWhenSettled(work: Promise<unknown>, release: () => void, maxMs = 600_000): void {
  let released = false;
  const once = () => {
    if (released) return;
    released = true;
    clearTimeout(timer);
    release();
  };
  const timer = setTimeout(once, maxMs);
  work.then(once, once);
}
