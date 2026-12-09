import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createFolioNote,
  importFolioImageFromUrlOrData,
  importFolioMarkdownFiles,
  listFolioNotes,
  readFolioNote,
  renameFolioNote,
  resolveFolioNotebookDir,
  restoreFolioNote,
  sanitizeFolioFileStem,
  saveFolioNote,
  toggleFolioTaskInFile,
  trashFolioNote,
} from '../src/node/folioStore';

describe('folioStore', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-folio-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('resolves portable per-project and Geral directories and sanitizes Windows filenames', () => {
    expect(sanitizeFolioFileStem('PRN')).toBe('_PRN');
    expect(sanitizeFolioFileStem('Notas: Cut * 01?.md')).toBe('Notas_ Cut _ 01_');

    const docsRoot = path.join(tmpDir, 'Docs');
    expect(resolveFolioNotebookDir('general', null, null, docsRoot)).toEqual({
      scope: 'general',
      dir: path.join(docsRoot, 'Folio', 'Geral'),
      unsavedProject: false,
    });

    const projDir = path.join(tmpDir, 'DocFilm');
    expect(
      resolveFolioNotebookDir('project', path.join(projDir, 'Cut.prproj'), 'Doc Film', docsRoot),
    ).toEqual({
      scope: 'project',
      dir: path.join(projDir, 'Folio', 'Doc Film'),
      unsavedProject: false,
    });

    expect(resolveFolioNotebookDir('project', '', '', docsRoot).unsavedProject).toBe(true);
  });

  it('supports create, conflict rescue save, case-only rename, trash/restore, task toggle, and image saving', async () => {
    const nbDir = path.join(tmpDir, 'Folio', 'Demo');
    const created = createFolioNote(nbDir, 'Notas Cut', '# Notas Cut\n- [ ] Limpar áudio\n');
    expect(created.file).toBe('Notas Cut.md');
    expect(created.todoOpenCount).toBe(1);

    // Toggle task cleanly on disk
    const toggled = toggleFolioTaskInFile(nbDir, created.file, 1, true);
    expect(toggled.todoDoneCount).toBe(1);
    expect(toggled.todoOpenCount).toBe(0);

    // Simulate external disk edit after our stale knownMtimeMs -> saves conflict backup
    const staleMtime = toggled.mtimeMs - 5000;
    const savedConflict = saveFolioNote(
      nbDir,
      created.file,
      '# Versão do editor\n',
      staleMtime,
    );
    expect(savedConflict.conflictBackupFile).toBeTruthy();
    expect(listFolioNotes(nbDir)).toHaveLength(2);

    // Case-only Windows NTFS rename dance
    const caseRenamed = renameFolioNote(nbDir, 'Notas Cut.md', 'notas cut');
    expect(caseRenamed.file).toBe('notas cut.md');

    // Trash & restore
    const trashed = trashFolioNote(nbDir, caseRenamed.file);
    expect(fs.existsSync(path.join(nbDir, caseRenamed.file))).toBe(false);
    const restored = restoreFolioNote(nbDir, trashed.trashedName, trashed.originalFile);
    expect(restored.file).toBe('notas cut.md');
    expect(readFolioNote(nbDir, restored.file).markdown).toContain('Versão do editor');

    // Save data: URL image into imagens/
    const pngBase64 =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const savedImg = await importFolioImageFromUrlOrData(nbDir, pngBase64, 'frame');
    expect(savedImg.relativePath).toMatch(/^imagens\/img-\d{8}-\d{6}-frame\.png$/);
    expect(fs.existsSync(savedImg.fullPath)).toBe(true);
  });

  it('strips UTF-8 BOM, preserves intentionally empty markdown files, and isolates import failures', () => {
    const nbDir = path.join(tmpDir, 'Folio', 'ImportTest');
    const srcDir = path.join(tmpDir, 'src');
    fs.mkdirSync(srcDir, { recursive: true });

    const bomMd = path.join(srcDir, 'WithBom.md');
    const emptyMd = path.join(srcDir, 'EmptyNote.md');
    const dirAsFile = path.join(srcDir, 'NotAFile.md');
    fs.writeFileSync(bomMd, '\uFEFF# Bom Header\nContent\n', 'utf8');
    fs.writeFileSync(emptyMd, '', 'utf8');
    fs.mkdirSync(dirAsFile);

    const imported = importFolioMarkdownFiles(nbDir, [bomMd, emptyMd, dirAsFile]);
    expect(imported).toHaveLength(2);
    expect(imported[0].markdown.startsWith('# Bom Header')).toBe(true);
    expect(imported[1].markdown).toBe('');

    // toggleFolioTaskInFile strips UTF-8 BOM cleanly on line-0 task without spurious conflict
    const bomTaskNote = path.join(nbDir, 'BomTask.md');
    fs.writeFileSync(bomTaskNote, '\uFEFF- [ ] Line zero task\n', 'utf8');
    const toggledBom = toggleFolioTaskInFile(nbDir, 'BomTask.md', 0, true);
    expect(toggledBom.todoDoneCount).toBe(1);
    expect(readFolioNote(nbDir, 'BomTask.md').markdown).toBe('- [x] Line zero task\n');
    expect(fs.readdirSync(nbDir).some((f) => f.includes('versao de fora'))).toBe(false);
  });

  it('rejects path traversal on note/trash filenames across read, save, rename, trash, restore, and task toggle (A-07)', () => {
    const nbDir = path.join(tmpDir, 'Folio', 'Traversal');
    const created = createFolioNote(nbDir, 'SafeNote', '# Safe\n- [ ] Task\n');
    const secretOutside = path.join(tmpDir, 'outside-secret.md');
    fs.writeFileSync(secretOutside, '# Secret Outside\n- [ ] Secret Task\n', 'utf8');

    expect(() => readFolioNote(nbDir, '../outside-secret.md')).toThrow();
    expect(() => readFolioNote(nbDir, '..\\outside-secret.md')).toThrow();
    expect(() => readFolioNote(nbDir, 'sub/note.md')).toThrow();
    expect(() => saveFolioNote(nbDir, '../escaped.md', '# Escaped')).toThrow();
    expect(() => renameFolioNote(nbDir, '../outside-secret.md', 'Renamed')).toThrow();
    expect(() => trashFolioNote(nbDir, '../outside-secret.md')).toThrow();
    expect(() => restoreFolioNote(nbDir, '../../outside-secret.md', 'safe.md')).toThrow();
    const trashedStub = path.join(nbDir, '.lixeira', 'safe-trashed.md');
    fs.writeFileSync(trashedStub, '# Trashed\n', 'utf8');
    expect(() => restoreFolioNote(nbDir, 'safe-trashed.md', '../escaped.md')).toThrow();
    expect(fs.existsSync(trashedStub)).toBe(true);
    expect(() => toggleFolioTaskInFile(nbDir, '../outside-secret.md', 0, true)).toThrow();

    // Outside file must remain completely untouched, and normal notes continue working.
    expect(fs.readFileSync(secretOutside, 'utf8')).toBe('# Secret Outside\n- [ ] Secret Task\n');
    expect(readFolioNote(nbDir, created.file).file).toBe(created.file);
  });

  it('aborts oversized image downloads via Content-Length or streaming byte cap before buffering full payload (A-07)', async () => {
    const nbDir = path.join(tmpDir, 'Folio', 'ImgLimit');
    const origFetch = globalThis.fetch;

    try {
      // 1. Oversized Content-Length header must reject without pulling body stream or arrayBuffer
      let getReaderCalled = false;
      let arrayBufferCalled = false;
      const cancelSpy = vi.fn(async () => {});
      globalThis.fetch = vi.fn(async () => ({
        ok: true,
        status: 200,
        headers: new Headers({
          'content-type': 'image/png',
          'content-length': String(30 * 1024 * 1024),
        }),
        body: {
          getReader: () => {
            getReaderCalled = true;
            throw new Error('should not read body when Content-Length exceeds limit');
          },
          cancel: cancelSpy,
        },
        arrayBuffer: async () => {
          arrayBufferCalled = true;
          return new ArrayBuffer(0);
        },
      })) as unknown as typeof fetch;

      await expect(
        importFolioImageFromUrlOrData(nbDir, 'https://example.com/huge-header.png', 'huge'),
      ).rejects.toThrow();
      expect(getReaderCalled).toBe(false);
      expect(arrayBufferCalled).toBe(false);
      expect(cancelSpy).toHaveBeenCalledTimes(1);

      // 2. Missing Content-Length: streaming reader must abort once chunks exceed 25 MiB (before trailing chunks)
      let chunkIndex = 0;
      let pulledPastCap = false;
      let streamCancelled = false;
      const pngChunk = new Uint8Array(6 * 1024 * 1024);
      pngChunk.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
      const chunkedStream = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            chunkIndex += 1;
            if (chunkIndex <= 5) {
              controller.enqueue(chunkIndex === 1 ? pngChunk : new Uint8Array(6 * 1024 * 1024));
              return;
            }
            pulledPastCap = true;
            controller.close();
          },
          cancel() {
            streamCancelled = true;
          },
        },
        new CountQueuingStrategy({ highWaterMark: 0 }),
      );

      globalThis.fetch = vi.fn(async () => ({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'image/png' }),
        body: chunkedStream,
      })) as unknown as typeof fetch;

      await expect(
        importFolioImageFromUrlOrData(nbDir, 'https://example.com/huge-stream.png', 'stream'),
      ).rejects.toThrow();
      expect(streamCancelled).toBe(true);
      expect(pulledPastCap).toBe(false);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
