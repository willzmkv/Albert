// @vitest-environment jsdom
import './domSetup';
import React, { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useDialogBehavior } from '../src/client/useDialogBehavior';
import { SettingsModal } from '../src/client/components/SettingsModal';
import { useAlbertStore } from '../src/client/state/useAlbertStore';

afterEach(() => {
  cleanup();
  useAlbertStore.setState({ settingsOpen: false });
});

const Harness: React.FC<{ onClose?: () => void }> = ({ onClose }) => {
  const [open, setOpen] = useState(false);
  const ref = useDialogBehavior(open, () => {
    onClose?.();
    setOpen(false);
  });
  return (
    <>
      <button onClick={() => setOpen(true)}>open</button>
      {open && (
        <div ref={ref} tabIndex={-1} role="dialog" aria-label="dlg">
          <input aria-label="field" />
        </div>
      )}
    </>
  );
};

describe('useDialogBehavior', () => {
  it('moves focus into the dialog, closes on Escape from anywhere and gives focus back', () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    const opener = screen.getByText('open');
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole('dialog');
    expect(document.activeElement).toBe(dialog);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('closes when Escape is pressed inside a field of the dialog', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('open'));
    fireEvent.keyDown(screen.getByLabelText('field'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('leaves an Escape that something inside already handled alone', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('open'));
    const field = screen.getByLabelText('field');
    field.addEventListener('keydown', (e) => e.preventDefault()); // e.g. a shortcut recorder or an open dropdown
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeNull();
  });

  it('ignores other keys and stops listening once closed', () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    fireEvent.click(screen.getByText('open'));
    fireEvent.keyDown(document.body, { key: 'Enter' });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('SettingsModal keyboard', () => {
  it('opens with focus on the dialog and closes with Escape', () => {
    useAlbertStore.setState({ settingsOpen: true });
    render(<SettingsModal />);
    expect(document.activeElement).toBe(screen.getByRole('dialog'));
    act(() => void fireEvent.keyDown(document.body, { key: 'Escape' }));
    expect(useAlbertStore.getState().settingsOpen).toBe(false);
  });

  it('does not close while a shortcut is being recorded: Escape cancels the recording, the next one closes', () => {
    useAlbertStore.setState({ settingsOpen: true });
    render(<SettingsModal />);
    const recorder = screen.getByRole('button', { name: /Customize Concierge shortcut|Personalizar atalho do Concierge/ });
    fireEvent.click(recorder);
    expect(recorder.className).toContain('recording');
    fireEvent.keyDown(recorder, { key: 'Escape' });
    expect(useAlbertStore.getState().settingsOpen).toBe(true);
    expect(recorder.className).not.toContain('recording');
    act(() => void fireEvent.keyDown(document.body, { key: 'Escape' }));
    expect(useAlbertStore.getState().settingsOpen).toBe(false);
  });
});
