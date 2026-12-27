/** A run that never answers must not stop the ones after it. */
const GIVE_UP_MS = 15_000;

/**
 * Runs `task` one at a time, however often it is asked for: calls made during a run lead to one more run after it.
 * Premiere reports every single change of an edit, and answers nothing until the edit is over.
 */
export function coalesce(task: () => Promise<unknown>): () => void {
  let running = false;
  let again = false;
  const run = async () => {
    running = true;
    do {
      again = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const limit = new Promise((resolve) => {
        timer = setTimeout(resolve, GIVE_UP_MS);
      });
      await Promise.race([task().catch(() => undefined), limit]);
      clearTimeout(timer);
    } while (again);
    running = false;
  };
  return () => {
    if (running) again = true;
    else void run();
  };
}
