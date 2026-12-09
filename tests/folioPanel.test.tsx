// @vitest-environment jsdom
import './domSetup';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

// The rich editor is its own component (and heavy); here it is a plain textarea that reports typing like the real one.
vi.mock('../src/client/components/FolioRichEditor', () => ({
  FolioRichEditor: (props: { markdown: string; onChangeMarkdown: (md: string) => void }) => (
    <textarea aria-label="editor" value={props.markdown} onChange={(e) => props.onChangeMarkdown(e.target.value)} />
  ),
}));

import { FolioPanel } from '../src/client/components/FolioPanel';
import { useAlbertStore } from '../src/client/state/useAlbertStore';

// B-01: an edit made less than 320 ms before the panel changed note / renamed / created / unmounted used to be dropped.

const summary = (file: string, title: string) => ({
  file,
  title,
  mtimeMs: 1,
  sizeBytes: 1,
  preview: `prev ${title}`,
  todoOpenCount: 0,
  todoDoneCount: 0,
  tasks: [],
  links: [],
});
const doc = (file: string, markdown: string) => ({ ...summary(file, file.replace(/\.md$/, '')), dir: 'C:\\f', markdown });

describe('FolioPanel draft safety', () => {
  const calls: string[] = [];
  let save: ReturnType<typeof vi.fn>;
  let select: ReturnType<typeof vi.fn>;
  let create: ReturnType<typeof vi.fn>;
  let rename: ReturnType<typeof vi.fn>;
  let prev: Partial<ReturnType<typeof useAlbertStore.getState>>;

  beforeEach(() => {
    vi.useFakeTimers();
    calls.length = 0;
    save = vi.fn((md: string) => void calls.push(`save:${md}`));
    select = vi.fn((f: string) => void calls.push(`select:${f}`));
    create = vi.fn(() => void calls.push('create'));
    rename = vi.fn((f: string, n: string) => void calls.push(`rename:${f}>${n}`));
    const s = useAlbertStore.getState();
    prev = {
      refreshFolioWorkspace: s.refreshFolioWorkspace,
      saveFolioActiveNote: s.saveFolioActiveNote,
      selectFolioNote: s.selectFolioNote,
      createFolioNote: s.createFolioNote,
      renameFolioNote: s.renameFolioNote,
      folioNotes: s.folioNotes,
      folioActiveNote: s.folioActiveNote,
      folioUnsavedProject: s.folioUnsavedProject,
      folioScope: s.folioScope,
    };
    useAlbertStore.setState({
      refreshFolioWorkspace: (async () => undefined) as never,
      saveFolioActiveNote: save as never,
      selectFolioNote: select as never,
      createFolioNote: create as never,
      renameFolioNote: rename as never,
      folioNotes: [summary('A.md', 'A'), summary('B.md', 'B')] as never,
      folioActiveNote: doc('A.md', 'original') as never,
      folioUnsavedProject: false,
      folioScope: 'general',
      folioError: null,
      folioStatus: null,
    });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    useAlbertStore.setState(prev as never);
  });

  const type = (text: string) => fireEvent.change(screen.getByLabelText('editor'), { target: { value: text } });

  it('autosaves after the 320 ms pause, once', () => {
    render(<FolioPanel />);
    type('rascunho 1');
    expect(save).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(319));
    expect(save).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(2));
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith('rascunho 1');
  });

  it('keeps only the latest text when typing continues inside the pause', () => {
    render(<FolioPanel />);
    type('um');
    act(() => void vi.advanceTimersByTime(200));
    type('um dois');
    act(() => void vi.advanceTimersByTime(200));
    expect(save).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(200));
    expect(save.mock.calls).toEqual([['um dois']]);
  });

  it('saves the pending edit before switching to another note', () => {
    render(<FolioPanel />);
    type('editado rápido');
    fireEvent.click(screen.getByText('B').closest('button')!);
    expect(calls).toEqual(['save:editado rápido', 'select:B.md']);
  });

  it('does not save when the user only reselects the active note or has not edited', () => {
    render(<FolioPanel />);
    fireEvent.click(screen.getByText('B').closest('button')!);
    expect(calls).toEqual(['select:B.md']);
    calls.length = 0;
    type('mudou');
    fireEvent.click(screen.getByText('A').closest('button')!); // A is active: nothing to flush
    expect(calls).toEqual(['select:A.md']);
  });

  it('saves the pending edit before creating a new note', () => {
    render(<FolioPanel />);
    type('antes de criar');
    fireEvent.click(screen.getByRole('button', { name: /Nova nota|New note/ }));
    expect(calls).toEqual(['save:antes de criar', 'create']);
  });

  it('saves the pending edit before renaming', () => {
    render(<FolioPanel />);
    type('antes de renomear');
    fireEvent.click(screen.getByTitle(/renomear arquivo|rename \.md/i));
    const input = screen.getByDisplayValue('A');
    fireEvent.change(input, { target: { value: 'Novo nome' } });
    fireEvent.submit(input.closest('form')!);
    expect(calls).toEqual(['save:antes de renomear', 'rename:A.md>Novo nome']);
  });

  it('flushes the pending edit when the panel unmounts inside the pause', () => {
    const { unmount } = render(<FolioPanel />);
    type('último texto');
    expect(save).not.toHaveBeenCalled();
    unmount();
    expect(save).toHaveBeenCalledWith('último texto');
    act(() => void vi.advanceTimersByTime(1000));
    expect(save).toHaveBeenCalledTimes(1); // the cancelled debounce does not save twice
  });

  it('does not save on unmount when nothing changed', () => {
    const { unmount } = render(<FolioPanel />);
    unmount();
    expect(save).not.toHaveBeenCalled();
  });

  it('shows the empty state with a create button when no note is open', () => {
    useAlbertStore.setState({ folioActiveNote: null });
    render(<FolioPanel />);
    fireEvent.click(screen.getByRole('button', { name: /Criar primeira nota|Create first note/ }));
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('filters the note list by title, preview, task text and link', () => {
    useAlbertStore.setState({
      folioNotes: [
        { ...summary('A.md', 'Roteiro'), tasks: [{ line: 1, checked: false, text: 'gravar locução' }] },
        { ...summary('B.md', 'Ideias'), links: [{ text: 'ref', href: 'https://exemplo.com/x' }] },
      ] as never,
    });
    render(<FolioPanel />);
    const search = screen.getByPlaceholderText(/Filtrar notas|Filter notes/);
    fireEvent.change(search, { target: { value: 'locução' } });
    expect(screen.queryByText('Ideias')).toBeNull();
    expect(screen.getByText('Roteiro')).toBeTruthy();
    fireEvent.change(search, { target: { value: 'exemplo.com' } });
    expect(screen.getByText('Ideias')).toBeTruthy();
    expect(screen.queryByText('Roteiro')).toBeNull();
  });

  it('explains an unsaved project instead of showing the editor', () => {
    useAlbertStore.setState({ folioUnsavedProject: true, folioScope: 'project' });
    render(<FolioPanel />);
    expect(screen.queryByLabelText('editor')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Abrir caderno Geral|Open General notebook/ }));
    expect(useAlbertStore.getState().folioScope).toBe('general');
  });
});
