import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createFolioNote,
  importFolioLocalImage,
  importFolioMarkdownFiles,
  listFolioNotes,
  readFolioNote,
  renameFolioNote,
  resolveFolioNotebookDir,
  restoreFolioNote,
  saveFolioImageBuffer,
  saveFolioNote,
  toggleFolioTaskInFile,
  trashFolioNote,
} from '../src/node/folioStore';

describe('folioStore edge cases', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-folio-edges-'));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('numbers a note created with a title that already exists', () => {
    const a = createFolioNote(dir, 'Roteiro');
    const b = createFolioNote(dir, 'Roteiro');
    const c = createFolioNote(dir, 'Roteiro');
    expect([a.file, b.file, c.file]).toEqual(['Roteiro.md', 'Roteiro (2).md', 'Roteiro (3).md']);
    expect(a.markdown).toBe('# Roteiro\n\n');
    expect(createFolioNote(dir, 'Com corpo', 'só o corpo').markdown).toBe('só o corpo');
  });

  it('renames to a free name, numbers on collision, and keeps the content', () => {
    createFolioNote(dir, 'Alvo');
    const src = createFolioNote(dir, 'Origem', 'conteúdo');
    const renamed = renameFolioNote(dir, src.file, 'Alvo');
    expect(renamed.file).toBe('Alvo (2).md');
    expect(renamed.markdown).toBe('conteúdo');
    expect(fs.existsSync(path.join(dir, 'Origem.md'))).toBe(false);
    expect(renameFolioNote(dir, renamed.file, 'Alvo (2)').file).toBe('Alvo (2).md'); // same name: no-op
    expect(() => renameFolioNote(dir, 'Inexistente.md', 'x')).toThrow(/não encontrada/);
  });

  it('shows a clear error for missing notes everywhere', () => {
    expect(() => readFolioNote(dir, 'nope.md')).toThrow(/não encontrada/);
    expect(() => trashFolioNote(dir, 'nope.md')).toThrow(/não encontrada/);
    expect(() => restoreFolioNote(dir, 'nope.md', 'nope.md')).toThrow(/lixeira/);
    expect(() => toggleFolioTaskInFile(dir, 'nope.md', 0, true)).toThrow(/não encontrada/);
  });

  it('refuses a line that is not a task and toggles the right one', () => {
    const note = createFolioNote(dir, 'Tarefas', 'título\n- [ ] primeira\n- [ ] segunda');
    expect(() => toggleFolioTaskInFile(dir, note.file, 0, true)).toThrow(/tarefa/i);
    expect(() => toggleFolioTaskInFile(dir, note.file, 9, true)).toThrow(/tarefa/i);
    const ok = toggleFolioTaskInFile(dir, note.file, 2, true);
    expect(ok.markdown).toBe('título\n- [ ] primeira\n- [x] segunda');
  });

  it('keeps an outside edit as a separate note when saving over a newer file, and not when the content is the same', () => {
    const note = createFolioNote(dir, 'Conflito', 'versão do painel');
    const full = path.join(dir, note.file);
    const known = note.mtimeMs;
    fs.writeFileSync(full, 'editado fora');
    fs.utimesSync(full, new Date(Date.now() + 5000), new Date(Date.now() + 5000));
    const res = saveFolioNote(dir, note.file, 'nova versão do painel', known);
    expect(res.conflictBackupFile).toMatch(/versao de fora/);
    expect(fs.readFileSync(path.join(dir, res.conflictBackupFile!), 'utf8')).toBe('editado fora');
    expect(res.note.markdown).toBe('nova versão do painel');

    const same = saveFolioNote(dir, note.file, 'nova versão do painel', known);
    expect(same.conflictBackupFile).toBeUndefined();
    const forced = saveFolioNote(dir, note.file, 'forçado', 1, { overwriteExternal: true });
    expect(forced.conflictBackupFile).toBeUndefined();
  });

  it('lists newest first and skips non-markdown and hidden files', () => {
    const a = createFolioNote(dir, 'A');
    createFolioNote(dir, 'B');
    fs.writeFileSync(path.join(dir, '.oculta.md'), 'x');
    fs.writeFileSync(path.join(dir, 'texto.txt'), 'x');
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(path.join(dir, a.file), old, old);
    expect(listFolioNotes(dir).map((n) => n.file)).toEqual(['B.md', 'A.md']);
    expect(listFolioNotes(path.join(dir, 'missing'))).toEqual([]);
  });

  it('trash then restore returns the note, numbering if the name was taken meanwhile', () => {
    const note = createFolioNote(dir, 'Volta', 'texto');
    const trashed = trashFolioNote(dir, note.file);
    createFolioNote(dir, 'Volta', 'outro');
    const restored = restoreFolioNote(dir, trashed.trashedName, trashed.originalFile);
    expect(restored.file).toBe('Volta (2).md');
    expect(restored.markdown).toBe('texto');
  });

  it('saves images with a numbered unique name, rejects oversize data and imports local files', () => {
    const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const first = saveFolioImageBuffer(dir, png, '.png', 'captura');
    const second = saveFolioImageBuffer(dir, png, '.png', 'captura');
    expect(first.relativePath).not.toBe(second.relativePath);
    expect(first.relativePath.startsWith('imagens/')).toBe(true);
    expect(fs.readFileSync(first.fullPath)).toEqual(png);
    expect(() => saveFolioImageBuffer(dir, new Uint8Array(25 * 1024 * 1024 + 1), '.png')).toThrow(/25 MB/);

    const outside = path.join(dir, 'fora.png');
    fs.writeFileSync(outside, png);
    const imported = importFolioLocalImage(dir, outside);
    expect(imported.relativePath.startsWith('imagens/')).toBe(true);
    expect(() => importFolioLocalImage(dir, path.join(dir, 'ausente.png'))).toThrow(/não encontrada/);
  });

  it('imports markdown files without overwriting existing notes', () => {
    createFolioNote(dir, 'Existente', 'meu');
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-folio-src-'));
    try {
      fs.writeFileSync(path.join(other, 'Existente.md'), 'de fora');
      fs.writeFileSync(path.join(other, 'Novo.md'), 'novo');
      importFolioMarkdownFiles(dir, [path.join(other, 'Existente.md'), path.join(other, 'Novo.md')]);
      expect(fs.readFileSync(path.join(dir, 'Existente.md'), 'utf8')).toBe('meu');
      expect(listFolioNotes(dir).map((n) => n.file).sort()).toEqual(['Existente (2).md', 'Existente.md', 'Novo.md']);
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
  });

  it('resolves the notebook of a saved project and flags an unsaved one', () => {
    expect(resolveFolioNotebookDir('project', null, null, dir).unsavedProject).toBe(true);
    const project = path.join(dir, 'Meu Projeto.prproj');
    const res = resolveFolioNotebookDir('project', project, 'Meu Projeto.prproj', dir);
    expect(res.unsavedProject).toBe(false);
    expect(res.dir).toContain('Meu Projeto');
  });
});
