import type { FolioNoteDocument, FolioNoteSummary, FolioScope } from '../shared/types';
import {
  extractMarkdownTitleAndPreview,
  scanMarkdownDocument,
  toggleMarkdownTaskLine,
} from '../shared/folioMarkdown';
import { sleepSyncMs } from './atomicFs';
import { getNodeBuffer, getNodeModule, getNodeProcess } from './fsBridge';

const WINDOWS_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const ALLOWED_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg']);

const noteScanCache = new Map<string, { mtimeMs: number; size: number; summary: FolioNoteSummary }>();

export function sanitizeFolioFileStem(
  name: string,
  fallback = 'Sem título',
  maxLen = 80,
): string {
  let clean = String(name ?? '')
    .replace(/\.md$/i, '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')
    .slice(0, maxLen)
    .replace(/[. ]+$/g, '');
  if (!clean) clean = fallback;
  if (WINDOWS_RESERVED_RE.test(clean)) clean = `_${clean}`;
  return clean;
}

export function resolveFolioDocumentsRoot(customDocumentsRoot?: string): string {
  if (customDocumentsRoot && customDocumentsRoot.trim()) return customDocumentsRoot.trim();
  const os = getNodeModule('os');
  const path = getNodeModule('path');
  const proc = getNodeProcess();
  const base = proc.env.USERPROFILE || os.homedir();
  return path.join(base, 'Documents');
}

export function resolveFolioNotebookDir(
  scope: FolioScope,
  projectPath?: string | null,
  projectName?: string | null,
  customDocumentsRoot?: string,
): { scope: FolioScope; dir: string | null; unsavedProject: boolean } {
  const path = getNodeModule('path');

  if (scope === 'general') {
    const docs = resolveFolioDocumentsRoot(customDocumentsRoot);
    return {
      scope: 'general',
      dir: path.join(docs, 'Folio', 'Geral'),
      unsavedProject: false,
    };
  }

  const trimmed = (projectPath ?? '').trim();
  if (!trimmed || !path.isAbsolute(trimmed)) {
    return { scope: 'project', dir: null, unsavedProject: true };
  }

  const projDir = path.dirname(trimmed);
  if (!projDir || projDir === '.' || projDir === trimmed) {
    return { scope: 'project', dir: null, unsavedProject: true };
  }

  const rawProjName =
    (projectName ?? '').trim() ||
    path.basename(trimmed).replace(/\.prproj$/i, '');
  const cleanProjName = sanitizeFolioFileStem(rawProjName, 'Projeto');
  return {
    scope: 'project',
    dir: path.join(projDir, 'Folio', cleanProjName),
    unsavedProject: false,
  };
}

export function ensureFolioNotebookDirs(notebookDir: string): void {
  const fs = getNodeModule('fs');
  const path = getNodeModule('path');
  fs.mkdirSync(notebookDir, { recursive: true });
  fs.mkdirSync(path.join(notebookDir, 'imagens'), { recursive: true });
  fs.mkdirSync(path.join(notebookDir, '.lixeira'), { recursive: true });
}

function isRetryableFsError(err: unknown): boolean {
  const code = (err as { code?: string })?.code;
  return code === 'EPERM' || code === 'EACCES' || code === 'EBUSY' || code === 'EEXIST';
}

function renameSyncWithRetry(fromPath: string, toPath: string): void {
  const fs = getNodeModule('fs');
  let lastErr: unknown;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      fs.renameSync(fromPath, toPath);
      return;
    } catch (err) {
      lastErr = err;
      if (!isRetryableFsError(err) || attempt === 4) break;
      sleepSyncMs(25 * (attempt + 1));
    }
  }
  throw lastErr;
}

function writeAtomicUtf8WithRetry(targetPath: string, content: string): void {
  const fs = getNodeModule('fs');
  const path = getNodeModule('path');
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  try {
    fs.writeFileSync(tmpPath, content, 'utf8');
    renameSyncWithRetry(tmpPath, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup errors
    }
    throw err;
  }
}

function writeAtomicBinaryWithRetry(targetPath: string, data: Uint8Array): void {
  const fs = getNodeModule('fs');
  const path = getNodeModule('path');
  const NodeBuf = getNodeBuffer();
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  try {
    fs.writeFileSync(tmpPath, NodeBuf.from(data));
    renameSyncWithRetry(tmpPath, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup errors
    }
    throw err;
  }
}

function resolveContainedFolioFile(baseDir: string, rawName: string, label = 'Arquivo'): string {
  const path = getNodeModule('path');
  const name = String(rawName ?? '');
  if (
    !name ||
    name === '.' ||
    name === '..' ||
    name.includes('\0') ||
    /[\\/]/.test(name) ||
    /^[a-zA-Z]:/.test(name) ||
    path.isAbsolute(name)
  ) {
    throw new Error(`${label} inválido no Folio.`);
  }
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, name);
  if (path.dirname(resolvedTarget) !== resolvedBase) {
    throw new Error(`${label} fora do diretório permitido no Folio.`);
  }
  return resolvedTarget;
}

function resolveUniqueMarkdownFileName(notebookDir: string, stem: string): string {
  const fs = getNodeModule('fs');
  const path = getNodeModule('path');
  const cleanStem = sanitizeFolioFileStem(stem);
  const direct = `${cleanStem}.md`;
  if (!fs.existsSync(path.join(notebookDir, direct))) return direct;

  for (let idx = 2; idx < 1000; idx += 1) {
    const cand = `${cleanStem} (${idx}).md`;
    if (!fs.existsSync(path.join(notebookDir, cand))) return cand;
  }
  return `${cleanStem}-${Date.now()}.md`;
}

function summarizeNoteFile(notebookDir: string, file: string): FolioNoteSummary {
  const fs = getNodeModule('fs');
  const path = getNodeModule('path');
  const fullPath = resolveContainedFolioFile(notebookDir, file, 'Nota');
  const stat = fs.statSync(fullPath);
  const cacheKey = `${path.resolve(fullPath).toLowerCase()}`;
  const cached = noteScanCache.get(cacheKey);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.summary;
  }

  const markdown = fs.readFileSync(fullPath, 'utf8').replace(/^\uFEFF/, '');
  const scan = scanMarkdownDocument(markdown);
  const meta = extractMarkdownTitleAndPreview(markdown, file.replace(/\.md$/i, ''));
  const todoDoneCount = scan.tasks.filter((t) => t.checked).length;
  const todoOpenCount = scan.tasks.length - todoDoneCount;

  const summary: FolioNoteSummary = {
    file,
    title: meta.title,
    mtimeMs: stat.mtimeMs,
    sizeBytes: stat.size,
    preview: meta.preview,
    todoOpenCount,
    todoDoneCount,
    tasks: scan.tasks,
    links: scan.links,
  };
  noteScanCache.set(cacheKey, { mtimeMs: stat.mtimeMs, size: stat.size, summary });
  return summary;
}

export function listFolioNotes(notebookDir: string): FolioNoteSummary[] {
  const fs = getNodeModule('fs');
  const path = getNodeModule('path');
  if (!fs.existsSync(notebookDir)) return [];

  const entries = fs
    .readdirSync(notebookDir, { withFileTypes: true })
    .filter(
      (d) =>
        d.isFile() &&
        !d.name.startsWith('.') &&
        d.name.toLowerCase().endsWith('.md'),
    );

  const list: FolioNoteSummary[] = [];
  for (const entry of entries) {
    try {
      list.push(summarizeNoteFile(notebookDir, entry.name));
    } catch {
      // Skip transient / unreadable note files cleanly
    }
  }

  list.sort((a, b) => b.mtimeMs - a.mtimeMs || a.file.localeCompare(b.file));
  return list;
}

export function readFolioNote(notebookDir: string, file: string): FolioNoteDocument {
  const fs = getNodeModule('fs');
  const fullPath = resolveContainedFolioFile(notebookDir, file, 'Nota');
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Nota não encontrada: ${file}`);
  }
  const markdown = fs.readFileSync(fullPath, 'utf8').replace(/^\uFEFF/, '');
  const summary = summarizeNoteFile(notebookDir, file);
  return {
    ...summary,
    dir: notebookDir,
    markdown,
  };
}

export function createFolioNote(
  notebookDir: string,
  desiredTitle = 'Sem título',
  initialBody?: string,
): FolioNoteDocument {
  const path = getNodeModule('path');
  ensureFolioNotebookDirs(notebookDir);
  const file = resolveUniqueMarkdownFileName(notebookDir, desiredTitle);
  const heading = sanitizeFolioFileStem(desiredTitle, 'Sem título');
  const content = initialBody !== undefined ? initialBody : `# ${heading}\n\n`;
  writeAtomicUtf8WithRetry(path.join(notebookDir, file), content);
  return readFolioNote(notebookDir, file);
}

export function saveFolioNote(
  notebookDir: string,
  file: string,
  markdown: string,
  knownMtimeMs?: number,
  options?: { overwriteExternal?: boolean },
): { note: FolioNoteDocument; conflictBackupFile?: string } {
  const fs = getNodeModule('fs');
  const path = getNodeModule('path');
  const fullPath = resolveContainedFolioFile(notebookDir, file, 'Nota');
  ensureFolioNotebookDirs(notebookDir);
  let conflictBackupFile: string | undefined;

  if (
    !options?.overwriteExternal &&
    typeof knownMtimeMs === 'number' &&
    knownMtimeMs > 0 &&
    fs.existsSync(fullPath)
  ) {
    const stat = fs.statSync(fullPath);
    if (stat.mtimeMs > knownMtimeMs + 250) {
      const diskContent = fs.readFileSync(fullPath, 'utf8').replace(/^\uFEFF/, '');
      if (diskContent !== markdown) {
        const stamp = formatTimestampSlug();
        const stem = file.replace(/\.md$/i, '');
        conflictBackupFile = resolveUniqueMarkdownFileName(
          notebookDir,
          `${stem} (versao de fora ${stamp})`,
        );
        writeAtomicUtf8WithRetry(path.join(notebookDir, conflictBackupFile), diskContent);
      }
    }
  }

  writeAtomicUtf8WithRetry(fullPath, markdown);
  noteScanCache.delete(path.resolve(fullPath).toLowerCase());
  return {
    note: readFolioNote(notebookDir, file),
    ...(conflictBackupFile ? { conflictBackupFile } : {}),
  };
}

export function renameFolioNote(
  notebookDir: string,
  oldFile: string,
  newDesiredTitle: string,
): FolioNoteDocument {
  const fs = getNodeModule('fs');
  const path = getNodeModule('path');
  const oldPath = resolveContainedFolioFile(notebookDir, oldFile, 'Nota');
  if (!fs.existsSync(oldPath)) {
    throw new Error(`Nota não encontrada: ${oldFile}`);
  }

  const cleanStem = sanitizeFolioFileStem(newDesiredTitle);
  const desiredFile = `${cleanStem}.md`;
  if (desiredFile === oldFile) {
    return readFolioNote(notebookDir, oldFile);
  }

  // Case-only rename on Windows NTFS requires a temporary intermediate hop
  if (desiredFile.toLowerCase() === oldFile.toLowerCase()) {
    const tmpHop = path.join(notebookDir, `${cleanStem}.${Date.now()}.renomeando.md`);
    const targetPath = path.join(notebookDir, desiredFile);
    renameSyncWithRetry(oldPath, tmpHop);
    renameSyncWithRetry(tmpHop, targetPath);
    noteScanCache.delete(path.resolve(oldPath).toLowerCase());
    noteScanCache.delete(path.resolve(targetPath).toLowerCase());
    return readFolioNote(notebookDir, desiredFile);
  }

  const finalFile = resolveUniqueMarkdownFileName(notebookDir, cleanStem);
  const finalPath = path.join(notebookDir, finalFile);
  renameSyncWithRetry(oldPath, finalPath);
  noteScanCache.delete(path.resolve(oldPath).toLowerCase());
  return readFolioNote(notebookDir, finalFile);
}

export function trashFolioNote(
  notebookDir: string,
  file: string,
): { trashedName: string; originalFile: string } {
  const fs = getNodeModule('fs');
  const path = getNodeModule('path');
  const srcPath = resolveContainedFolioFile(notebookDir, file, 'Nota');
  ensureFolioNotebookDirs(notebookDir);
  if (!fs.existsSync(srcPath)) {
    throw new Error(`Nota não encontrada: ${file}`);
  }
  const trashedName = `${Date.now()}__${file}`;
  const destPath = resolveContainedFolioFile(path.join(notebookDir, '.lixeira'), trashedName, 'Item da lixeira');
  renameSyncWithRetry(srcPath, destPath);
  noteScanCache.delete(path.resolve(srcPath).toLowerCase());
  return { trashedName, originalFile: file };
}

export function restoreFolioNote(
  notebookDir: string,
  trashedName: string,
  originalFile: string,
): FolioNoteDocument {
  const fs = getNodeModule('fs');
  const path = getNodeModule('path');
  const srcPath = resolveContainedFolioFile(
    path.join(notebookDir, '.lixeira'),
    trashedName,
    'Item da lixeira',
  );
  if (originalFile) {
    resolveContainedFolioFile(notebookDir, originalFile, 'Nota original');
  }
  ensureFolioNotebookDirs(notebookDir);
  if (!fs.existsSync(srcPath)) {
    throw new Error('Item não encontrado na lixeira do Folio.');
  }
  const restoredFile = resolveUniqueMarkdownFileName(
    notebookDir,
    originalFile.replace(/\.md$/i, ''),
  );
  renameSyncWithRetry(srcPath, path.join(notebookDir, restoredFile));
  return readFolioNote(notebookDir, restoredFile);
}

export function toggleFolioTaskInFile(
  notebookDir: string,
  file: string,
  lineIndex: number,
  checked: boolean,
): FolioNoteDocument {
  const fs = getNodeModule('fs');
  const fullPath = resolveContainedFolioFile(notebookDir, file, 'Nota');
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Nota não encontrada: ${file}`);
  }
  const stat = fs.statSync(fullPath);
  const raw = fs.readFileSync(fullPath, 'utf8').replace(/^\uFEFF/, '');
  const updated = toggleMarkdownTaskLine(raw, lineIndex, checked);
  if (updated === null) {
    throw new Error('Linha de tarefa alterada ou não encontrada.');
  }
  const { note } = saveFolioNote(notebookDir, file, updated, stat.mtimeMs, {
    overwriteExternal: true,
  });
  return note;
}

function formatTimestampSlug(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

export function saveFolioImageBuffer(
  notebookDir: string,
  bytes: Uint8Array,
  extOrFileName = '.png',
  slug?: string,
): { relativePath: string; fullPath: string } {
  const fs = getNodeModule('fs');
  const path = getNodeModule('path');
  const NodeBuf = getNodeBuffer();

  if (bytes.byteLength > MAX_IMAGE_BYTES) {
    throw new Error('Imagem excede o limite de 25 MB.');
  }

  ensureFolioNotebookDirs(notebookDir);
  let ext = path.extname(extOrFileName).toLowerCase();
  if (!ext && extOrFileName.startsWith('.')) ext = extOrFileName.toLowerCase();
  if (!ALLOWED_IMAGE_EXTS.has(ext)) ext = '.png';

  const cleanSlug = slug
    ? '-' +
      sanitizeFolioFileStem(slug, 'img', 24)
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '-')
    : '';
  const stamp = formatTimestampSlug();
  let fileName = `img-${stamp}${cleanSlug}${ext}`;
  let idx = 2;
  while (fs.existsSync(path.join(notebookDir, 'imagens', fileName))) {
    fileName = `img-${stamp}${cleanSlug}-${idx}${ext}`;
    idx += 1;
  }

  const fullPath = path.join(notebookDir, 'imagens', fileName);
  writeAtomicBinaryWithRetry(fullPath, bytes);
  return {
    relativePath: `imagens/${fileName}`,
    fullPath,
  };
}

async function readImageResponseBytesBounded(res: Response, maxBytes: number): Promise<Uint8Array> {
  const contentLengthHeader = res.headers?.get?.('content-length');
  if (contentLengthHeader) {
    const declaredLen = Number(contentLengthHeader);
    if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
      try {
        await res.body?.cancel?.();
      } catch {
        // Ignore stream cancel error
      }
      throw new Error('Imagem excede o limite de 25 MB.');
    }
  }

  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          try {
            await reader.cancel();
          } catch {
            // Ignore cancel error
          }
          throw new Error('Imagem excede o limite de 25 MB.');
        }
        chunks.push(value);
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // Ignore lock release error
      }
    }

    const combined = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return combined;
  }

  const arr = new Uint8Array(await res.arrayBuffer());
  if (arr.byteLength > maxBytes) {
    throw new Error('Imagem excede o limite de 25 MB.');
  }
  return arr;
}

export function importFolioLocalImage(
  notebookDir: string,
  sourcePath: string,
): { relativePath: string; fullPath: string } {
  const fs = getNodeModule('fs');
  const path = getNodeModule('path');
  if (!fs.existsSync(sourcePath)) {
    throw new Error(`Imagem não encontrada: ${sourcePath}`);
  }
  const stat = fs.statSync(sourcePath);
  if (stat.size > MAX_IMAGE_BYTES) {
    throw new Error('Imagem excede o limite de 25 MB.');
  }
  const buf = fs.readFileSync(sourcePath);
  const stem = path.basename(sourcePath, path.extname(sourcePath));
  return saveFolioImageBuffer(notebookDir, new Uint8Array(buf), path.extname(sourcePath), stem);
}

export async function importFolioImageFromUrlOrData(
  notebookDir: string,
  urlOrData: string,
  slug?: string,
): Promise<{ relativePath: string; fullPath: string }> {
  const raw = String(urlOrData ?? '').trim();
  const dataMatch = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(raw);
  if (dataMatch) {
    if (dataMatch[2].length > MAX_IMAGE_BYTES * 2) {
      throw new Error('Imagem excede o limite de 25 MB.');
    }
    const NodeBuf = getNodeBuffer();
    const mime = dataMatch[1].toLowerCase();
    const ext =
      mime.includes('jpeg') || mime.includes('jpg')
        ? '.jpg'
        : mime.includes('webp')
          ? '.webp'
          : mime.includes('gif')
            ? '.gif'
            : mime.includes('svg')
              ? '.svg'
              : '.png';
    const buf = NodeBuf.from(dataMatch[2], 'base64');
    return saveFolioImageBuffer(notebookDir, new Uint8Array(buf), ext, slug);
  }

  if (/^https?:\/\//i.test(raw)) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetch(raw, { signal: controller.signal });
      if (!res.ok) {
        throw new Error(`Falha ao baixar imagem (${res.status}).`);
      }
      const arr = await readImageResponseBytesBounded(res, MAX_IMAGE_BYTES);
      const urlPath = new URL(raw).pathname;
      return saveFolioImageBuffer(notebookDir, arr, urlPath || '.png', slug);
    } finally {
      clearTimeout(timer);
    }
  }

  return importFolioLocalImage(notebookDir, raw);
}

export function importFolioMarkdownFiles(
  notebookDir: string,
  sourcePaths: string[],
): FolioNoteDocument[] {
  const fs = getNodeModule('fs');
  const path = getNodeModule('path');
  ensureFolioNotebookDirs(notebookDir);
  const imported: FolioNoteDocument[] = [];
  for (const src of sourcePaths) {
    try {
      if (!fs.existsSync(src)) continue;
      const raw = fs.readFileSync(src, 'utf8').replace(/^\uFEFF/, '');
      const title = path.basename(src, path.extname(src));
      imported.push(createFolioNote(notebookDir, title, raw));
    } catch {
      // Isolate individual markdown import failures so valid files still import cleanly
    }
  }
  return imported;
}
