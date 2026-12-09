// @vitest-environment jsdom
import './domSetup';
import React, { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { FolioRichEditor, type FolioRichEditorProps } from '../src/client/components/FolioRichEditor';
import { chipHref } from '../src/shared/folioMarkdown';

afterEach(cleanup);

interface Harness {
  md: () => string;
  setMd: (md: string) => void;
  props: { onJumpChip: ReturnType<typeof vi.fn>; onRefreshPlayheadChip: ReturnType<typeof vi.fn>; onImportImageSrc: ReturnType<typeof vi.fn> };
  unmount: () => void;
  rerenderWith: (over: Partial<FolioRichEditorProps>) => void;
}

const mount = (initial: string, over: Partial<FolioRichEditorProps> = {}): Harness => {
  let current = initial;
  let setter: (md: string) => void = () => undefined;
  const props = {
    onJumpChip: vi.fn(async () => true),
    onRefreshPlayheadChip: vi.fn(async () => undefined),
    onImportImageSrc: vi.fn(async () => 'imagens/nova.png' as string | null),
  };
  let extra: Partial<FolioRichEditorProps> = over;
  const Wrapper: React.FC = () => {
    const [md, setMd] = useState(initial);
    setter = setMd;
    current = md;
    return (
      <FolioRichEditor
        markdown={md}
        rawMode={false}
        notebookDir={null}
        onChangeMarkdown={(next) => {
          current = next;
          setMd(next);
        }}
        {...props}
        {...extra}
      />
    );
  };
  const utils = render(<Wrapper />);
  return {
    md: () => current,
    setMd: (md) => act(() => setter(md)),
    props,
    unmount: utils.unmount,
    rerenderWith: (o) => {
      extra = { ...extra, ...o };
      utils.rerender(<Wrapper />);
    },
  };
};

const boxes = () => screen.getAllByRole('textbox') as HTMLTextAreaElement[];

describe('FolioRichEditor', () => {
  it('turns markdown shortcuts typed into a paragraph into headings, tasks, bullets, numbers and quotes', () => {
    const h = mount('');
    const type = (text: string) => fireEvent.change(boxes()[0], { target: { value: text } });
    type('## Título');
    expect(h.md()).toBe('## Título');
    h.setMd('');
    type('- [ ] ligar');
    expect(h.md()).toBe('- [ ] ligar');
    h.setMd('');
    type('- item');
    expect(h.md()).toBe('- item');
    h.setMd('');
    type('3. terceiro');
    expect(h.md()).toBe('3. terceiro');
    h.setMd('');
    type('> citação');
    expect(h.md()).toBe('> citação');
    h.setMd('');
    type('texto comum');
    expect(h.md()).toBe('texto comum');
  });

  it('flattens pasted newlines into one line instead of corrupting the structure', () => {
    const h = mount('');
    fireEvent.change(boxes()[0], { target: { value: 'linha 1\nlinha 2' } });
    expect(h.md()).toBe('linha 1 linha 2');
  });

  it('toggles a task from its checkbox button', () => {
    const h = mount('- [ ] pagar\n- [x] enviar');
    fireEvent.click(screen.getByRole('button', { name: /Marcar tarefa|Check task/ }));
    expect(h.md()).toBe('- [x] pagar\n- [x] enviar');
    fireEvent.click(screen.getAllByRole('button', { name: /Desmarcar tarefa|Uncheck task/ })[0]);
    expect(h.md()).toBe('- [ ] pagar\n- [x] enviar');
  });

  it('Enter splits into a new block of the same list type; Enter on an empty item leaves the list', () => {
    const h = mount('- a');
    fireEvent.keyDown(boxes()[0], { key: 'Enter' });
    expect(h.md()).toBe('- a\n-');
    expect(boxes()).toHaveLength(2);
    fireEvent.keyDown(boxes()[1], { key: 'Enter' });
    expect(boxes()).toHaveLength(2); // the empty bullet became a paragraph, not another bullet
    expect(h.md()).not.toMatch(/-\s*\n-/);
  });

  it('Shift+Enter does not split, Backspace on an empty paragraph removes it, Tab indents bullets', () => {
    const h = mount('um\n\ndois');
    const before = boxes().length;
    fireEvent.keyDown(boxes()[0], { key: 'Enter', shiftKey: true });
    expect(boxes()).toHaveLength(before);

    const empty = boxes().find((b) => b.value === '');
    if (empty) {
      fireEvent.keyDown(empty, { key: 'Backspace' });
      expect(boxes().length).toBeLessThan(before);
    }

    const b = mount('- item');
    fireEvent.keyDown(screen.getAllByRole('textbox').at(-1)!, { key: 'Tab' });
    expect(b.md()).toBe('  - item');
    fireEvent.keyDown(screen.getAllByRole('textbox').at(-1)!, { key: 'Tab', shiftKey: true });
    expect(b.md()).toBe('- item');
    void h;
  });

  it('inserts a toolbar snippet into the focused block, once per request id', () => {
    const h = mount('primeira');
    h.rerenderWith({ pendingInsertText: { id: 1, text: '**negrito**' } });
    expect(h.md()).toBe('primeira **negrito**');
    h.rerenderWith({ pendingInsertText: { id: 1, text: '**negrito**' } }); // same id: not applied again
    expect(h.md()).toBe('primeira **negrito**');
    h.rerenderWith({ pendingInsertText: { id: 2, text: '*x*' } });
    expect(h.md()).toBe('primeira **negrito** *x*');
  });

  it('shows images from the notebook folder with spaces and # in the folder name encoded, and leaves web/data sources alone', () => {
    mount('![a](imagens/img-20260101-foto.png)\n\n![b](https://exemplo.com/x.png)', { notebookDir: 'C:\\Notas #1\\Folio' });
    const imgs = document.querySelectorAll('img.folio-img-preview');
    expect(imgs).toHaveLength(2);
    expect(imgs[0].getAttribute('src')).toBe('file:///C:/Notas%20%231/Folio/imagens/img-20260101-foto.png');
    expect(imgs[1].getAttribute('src')).toBe('https://exemplo.com/x.png');
  });

  it('jumps to a chip on click and removes it from the context menu', () => {
    const href = chipHref({ kind: 'time', seqId: 'seq-9', ticks: '254016000000' });
    const h = mount(`antes [00:00:01 · Seq](${href}) depois`);
    const chip = document.querySelector('.folio-chip') as HTMLElement;
    fireEvent.click(chip);
    expect(h.props.onJumpChip).toHaveBeenCalledWith({ sequenceID: 'seq-9', ticks: '254016000000' });

    fireEvent.contextMenu(chip);
    fireEvent.click(screen.getByRole('button', { name: /Remover chip|Remove chip/ }));
    expect(h.md()).not.toContain('albertfolio');
    expect(h.md()).toContain('antes');
    expect(h.md()).toContain('depois');
    expect(document.querySelector('.folio-chip')).toBeNull();
  });

  it('asks the host to refresh a time chip from the playhead', () => {
    const href = chipHref({ kind: 'time', seqId: 's', ticks: '1' });
    const h = mount(`[t](${href})`);
    fireEvent.contextMenu(document.querySelector('.folio-chip') as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: /Atualizar p\/ agulha|Update to playhead/ }));
    expect(h.props.onRefreshPlayheadChip).toHaveBeenCalledTimes(1);
    expect(h.props.onRefreshPlayheadChip.mock.calls[0].slice(0, 2)).toEqual([0, 0]);
  });

  it('edits a fenced code block verbatim', () => {
    const h = mount('```\nlet a = 1;\n```');
    const code = document.querySelector('.folio-code-input') as HTMLTextAreaElement;
    fireEvent.change(code, { target: { value: 'let a = 2;\nlet b = 3;' } });
    expect(h.md()).toBe('```\nlet a = 2;\nlet b = 3;\n```');
  });

  describe('pasting an image (B-02)', () => {
    const pasteImage = () => {
      const file = new File([new Uint8Array([137, 80, 78, 71])], 'captura.png', { type: 'image/png' });
      fireEvent.paste(document.querySelector('.folio-rich-editor') as HTMLElement, { clipboardData: { files: [file] } });
    };

    it('adds the image after the focused block', async () => {
      const h = mount('um\n\ndois');
      pasteImage();
      await waitFor(() => expect(h.md()).toContain('![captura.png](imagens/nova.png)'));
      expect(h.props.onImportImageSrc.mock.calls[0][0]).toMatch(/^data:image\/png/);
      expect(h.props.onImportImageSrc.mock.calls[0][1]).toBe('captura');
      expect(h.md().startsWith('um')).toBe(true);
    });

    it('keeps text typed while the image was being saved', async () => {
      let release!: (p: string) => void;
      const h = mount('começo');
      h.props.onImportImageSrc.mockImplementation(() => new Promise<string>((r) => (release = r)));
      pasteImage();
      await waitFor(() => expect(h.props.onImportImageSrc).toHaveBeenCalled());
      fireEvent.change(boxes()[0], { target: { value: 'começo e continuei digitando' } });
      await act(async () => release('imagens/x.png'));
      await waitFor(() => expect(h.md()).toContain('![captura.png](imagens/x.png)'));
      expect(h.md()).toContain('começo e continuei digitando'); // the old snapshot would have reverted this
    });

    it('does nothing if the editor was closed before the save finished', async () => {
      let release!: (p: string) => void;
      const h = mount('começo');
      const changed = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      h.props.onImportImageSrc.mockImplementation(() => new Promise<string>((r) => (release = r)));
      pasteImage();
      await waitFor(() => expect(h.props.onImportImageSrc).toHaveBeenCalled());
      const before = h.md();
      h.unmount();
      await act(async () => release('imagens/x.png'));
      expect(h.md()).toBe(before);
      changed.mockRestore();
    });

    it('ignores non-image files and failed imports', async () => {
      const h = mount('texto');
      fireEvent.paste(document.querySelector('.folio-rich-editor') as HTMLElement, {
        clipboardData: { files: [new File(['x'], 'a.txt', { type: 'text/plain' })] },
      });
      expect(h.props.onImportImageSrc).not.toHaveBeenCalled();
      h.props.onImportImageSrc.mockResolvedValueOnce(null);
      pasteImage();
      await waitFor(() => expect(h.props.onImportImageSrc).toHaveBeenCalledTimes(1));
      await act(async () => undefined);
      expect(h.md()).toBe('texto');
    });
  });

  it('shows the raw markdown and edits it directly in raw mode', () => {
    const h = mount('# t\n\nbody', { rawMode: true });
    const raw = screen.getByRole('textbox') as HTMLTextAreaElement;
    expect(raw.value).toBe('# t\n\nbody');
    fireEvent.change(raw, { target: { value: '# novo\n\nbody' } });
    expect(h.md()).toBe('# novo\n\nbody');
  });
});
