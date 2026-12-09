// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useI18n } from '../src/client/useI18n';
import { useAlbertStore } from '../src/client/state/useAlbertStore';

afterEach(() => {
  cleanup();
  useAlbertStore.getState().updateConfig({ language: 'en' });
});

describe('useI18n', () => {
  it('keeps the same tx between renders so effects listing it do not re-run (frame eyedropper re-decoded on every hover)', () => {
    useAlbertStore.getState().updateConfig({ language: 'en' });
    const { result, rerender } = renderHook(() => useI18n());
    const first = result.current.tx;
    rerender();
    rerender();
    expect(result.current.tx).toBe(first);
  });

  it('switches language and translates', () => {
    useAlbertStore.getState().updateConfig({ language: 'en' });
    const { result } = renderHook(() => useI18n());
    const en = result.current.tx;
    expect(en('Save', 'Salvar')).toBe('Save');
    act(() => useAlbertStore.getState().updateConfig({ language: 'pt-BR' }));
    expect(result.current.isPt).toBe(true);
    expect(result.current.tx('Save', 'Salvar')).toBe('Salvar');
    expect(result.current.tx).not.toBe(en);
  });
});
