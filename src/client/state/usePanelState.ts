import { useCallback } from 'react';
import { create } from 'zustand';

const STORAGE_KEY = 'albert.panelState.v1';
const PERSIST_DELAY_MS = 250;

interface PanelStateStore {
  values: Record<string, unknown>;
}

function readPersisted(): Record<string, unknown> {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

const usePanelStateStore = create<PanelStateStore>(() => ({ values: readPersisted() }));

let persistTimer: ReturnType<typeof setTimeout> | null = null;

usePanelStateStore.subscribe((state) => {
  if (typeof localStorage === 'undefined') return;
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.values));
    } catch {
      // Panel layout memory is a convenience; ignore blocked/full storage.
    }
  }, PERSIST_DELAY_MS);
});

/**
 * `useState` whose value outlives the component. Panels unmount when their tab is not active, so plain
 * state is lost on every tab switch; this keeps things like expanded groups or tree folds, and restores
 * them after a reload. Values must be JSON-serializable.
 */
export function usePanelState<T>(
  key: string,
  initial: T,
): readonly [T, (next: T | ((prev: T) => T)) => void] {
  // Select the raw stored value (stable reference) and fall back outside the selector, so an
  // unstable `initial` literal can never trigger a re-render loop.
  const stored = usePanelStateStore((s) => s.values[key]);
  const value = (stored === undefined ? initial : (stored as T)) as T;

  const setValue = useCallback(
    (next: T | ((prev: T) => T)) => {
      usePanelStateStore.setState((s) => {
        const prev = (s.values[key] === undefined ? initial : s.values[key]) as T;
        const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
        if (Object.is(resolved, prev) && s.values[key] !== undefined) return s;
        return { values: { ...s.values, [key]: resolved } };
      });
    },
    // `initial` is only a fallback for the first write; the key identifies the slot.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  );

  return [value, setValue] as const;
}

/** Test helper: clears remembered panel state. */
export function resetPanelStateForTests(): void {
  usePanelStateStore.setState({ values: {} });
}

/** Test helper: current remembered values. */
export function getPanelStateSnapshot(): Record<string, unknown> {
  return usePanelStateStore.getState().values;
}
