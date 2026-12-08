import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getPanelStateSnapshot,
  resetPanelStateForTests,
  usePanelState,
} from '../src/client/state/usePanelState';

type Setter<T> = (next: T | ((prev: T) => T)) => void;

function captureSetter<T>(key: string, initial: T): Setter<T> {
  let setter: Setter<T> | null = null;
  const Probe: React.FC = () => {
    const [value, set] = usePanelState<T>(key, initial);
    setter = set;
    return React.createElement('i', null, JSON.stringify(value));
  };
  renderToStaticMarkup(React.createElement(Probe));
  if (!setter) throw new Error('setter not captured');
  return setter;
}

describe('usePanelState', () => {
  beforeEach(() => resetPanelStateForTests());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('renders the initial value when nothing is remembered', () => {
    const Probe: React.FC = () => {
      const [value] = usePanelState('test.initial', { open: false });
      return React.createElement('i', null, JSON.stringify(value));
    };
    expect(renderToStaticMarkup(React.createElement(Probe))).toContain('{&quot;open&quot;:false}');
  });

  it('keeps the value in the store so a remounted panel finds it', () => {
    const set = captureSetter<Record<string, boolean>>('ec.expanded', {});
    set({ Motion: true });
    expect(getPanelStateSnapshot()['ec.expanded']).toEqual({ Motion: true });
  });

  it('supports functional updates based on the remembered value', () => {
    const set = captureSetter<number>('test.count', 1);
    set((n) => n + 1);
    set((n) => n + 1);
    expect(getPanelStateSnapshot()['test.count']).toBe(3);
  });

  it('uses the initial value as the base of the first functional update', () => {
    const set = captureSetter<Record<string, boolean>>('test.base', { a: true });
    set((prev) => ({ ...prev, b: true }));
    expect(getPanelStateSnapshot()['test.base']).toEqual({ a: true, b: true });
  });

  it('persists to localStorage (debounced) and tolerates storage errors', () => {
    vi.useFakeTimers();
    const writes: Array<[string, string]> = [];
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: (k: string, v: string) => {
        writes.push([k, v]);
      },
    });
    const set = captureSetter<string>('test.persist', 'x');
    set('y');
    set('z');
    expect(writes).toHaveLength(0);
    vi.advanceTimersByTime(300);
    expect(writes).toHaveLength(1);
    expect(JSON.parse(writes[0][1])['test.persist']).toBe('z');

    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota');
      },
    });
    set('w');
    expect(() => vi.advanceTimersByTime(300)).not.toThrow();
  });
});
