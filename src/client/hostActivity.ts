import { isClipCreatingHostAction } from '../shared/assetWatch';

let inFlight = 0;
let lastEndAt = 0;

/** Runs a host call, remembering when Albert itself is (or just was) adding clips to the timeline. */
export function trackHostCall<T>(method: string, run: () => Promise<T>): Promise<T> {
  if (!isClipCreatingHostAction(method)) return run();
  return run().finally(trackOwnInsert());
}

/** Same, for a drag that Premiere itself turns into a clip. Call the result once the drag is over. */
export function trackOwnInsert(): () => void {
  let running = true;
  inFlight += 1;
  return () => {
    if (!running) return;
    running = false;
    inFlight -= 1;
    lastEndAt = Date.now();
  };
}

/** True when an Albert action or drag that creates clips is running or finished at/after `sinceMs`. */
export function albertCreatedClipsSince(sinceMs: number): boolean {
  return inFlight > 0 || lastEndAt >= sinceMs;
}
