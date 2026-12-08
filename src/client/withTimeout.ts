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
