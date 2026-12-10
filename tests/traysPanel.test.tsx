// @vitest-environment jsdom
import './domSetup';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { TraysPanel } from '../src/client/components/TraysPanel';
import { ValetPanel } from '../src/client/components/ValetPanel';
import { useAlbertStore } from '../src/client/state/useAlbertStore';

describe('TraysPanel (Trays as a tool of its own, apart from the Valet)', () => {
  let refreshTrays: ReturnType<typeof vi.fn>;
  let clearValetFeedback: ReturnType<typeof vi.fn>;
  let prev: Record<string, unknown>;

  beforeEach(() => {
    refreshTrays = vi.fn(async () => undefined);
    clearValetFeedback = vi.fn();
    const s = useAlbertStore.getState() as unknown as Record<string, unknown>;
    const patch: Record<string, unknown> = {
      refreshTrays,
      clearValetFeedback,
      valetError: null,
      valetWarning: null,
      valetStatus: null,
      traysItems: [],
      config: { ...(s.config as object), language: 'en' },
    };
    prev = {};
    for (const k of Object.keys(patch)) prev[k] = s[k];
    useAlbertStore.setState(patch as never);
  });
  afterEach(() => {
    cleanup();
    useAlbertStore.setState(prev as never);
  });

  it('shows the Trays tool and loads the Trays when it is on screen', () => {
    const { container } = render(<TraysPanel />);
    expect(container.querySelector('.trays-subview')).toBeTruthy();
    expect(refreshTrays).toHaveBeenCalled();
  });

  it('does not load the Trays while it is hidden behind another tab', () => {
    render(<TraysPanel isVisibleInWorkspace={false} />);
    expect(refreshTrays).not.toHaveBeenCalled();
  });

  it('shows the Valet messages about pinning Trays, each with a way to close it', () => {
    useAlbertStore.setState({ valetError: 'Erro ao fixar Tray' } as never);
    render(<TraysPanel />);
    expect(screen.getByRole('alert').textContent).toContain('Erro ao fixar Tray');
    fireEvent.click(screen.getByRole('button', { name: 'Close error' }));
    expect(clearValetFeedback).toHaveBeenCalledTimes(1);
  });

  it('shows a warning or a status, but an error wins over them', () => {
    useAlbertStore.setState({ valetWarning: 'Aviso', valetStatus: 'Pronto' } as never);
    const { rerender } = render(<TraysPanel />);
    expect(screen.getByText('Aviso')).toBeTruthy();
    expect(screen.getByText('Pronto')).toBeTruthy();
    useAlbertStore.setState({ valetError: 'Falhou' } as never);
    rerender(<TraysPanel />);
    expect(screen.getByText('Falhou')).toBeTruthy();
    expect(screen.queryByText('Aviso')).toBeNull();
    expect(screen.queryByText('Pronto')).toBeNull();
  });

  it('keeps the Trays out of the Valet, which is only the buttons', () => {
    const { container } = render(<ValetPanel />);
    expect(container.querySelector('.valet-subtab')).toBeNull();
    expect(container.querySelector('.trays-subview')).toBeNull();
    expect(screen.queryByRole('tab', { name: /Trays/ })).toBeNull();
  });
});
