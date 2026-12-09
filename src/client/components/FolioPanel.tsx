import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bold,
  CheckSquare,
  Clock,
  Code2,
  FileText,
  Film,
  FolderOpen,
  ImagePlus,
  Italic,
  Link2,
  List,
  NotebookPen,
  Plus,
  Search,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import type { FolioChipRef, FolioDrawerView } from '../../shared/types';
import {
  buildTimeChipLabel,
  chipHref,
  docToMarkdown,
  markdownToDoc,
} from '../../shared/folioMarkdown';
import { useAlbertStore } from '../state/useAlbertStore';
import { usePanelState } from '../state/usePanelState';
import { FolioRichEditor } from './FolioRichEditor';
import { useI18n } from '../useI18n';

const blockHtml5DragProps = {
  draggable: false as const,
  onDragStart: (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  },
};

export const FolioPanel: React.FC<{ isVisibleInWorkspace?: boolean }> = ({
  isVisibleInWorkspace = true,
}) => {
  const { isPt, tx } = useI18n();
  const scope = useAlbertStore((s) => s.folioScope);
  const unsavedProject = useAlbertStore((s) => s.folioUnsavedProject);
  const projectState = useAlbertStore((s) => s.folioProjectState);
  const notebookDir = useAlbertStore((s) => s.folioNotebookDir);
  const notes = useAlbertStore((s) => s.folioNotes);
  const activeNote = useAlbertStore((s) => s.folioActiveNote);
  const sequences = useAlbertStore((s) => s.folioSequences);
  const trashToast = useAlbertStore((s) => s.folioTrashToast);
  const folioStatus = useAlbertStore((s) => s.folioStatus);
  const folioError = useAlbertStore((s) => s.folioError);
  const inPremiere = useAlbertStore((s) => s.inPremiere);

  const refreshFolioWorkspace = useAlbertStore((s) => s.refreshFolioWorkspace);
  const setFolioScope = useAlbertStore((s) => s.setFolioScope);
  const selectFolioNote = useAlbertStore((s) => s.selectFolioNote);
  const createFolioNote = useAlbertStore((s) => s.createFolioNote);
  const saveFolioActiveNote = useAlbertStore((s) => s.saveFolioActiveNote);
  const renameFolioNote = useAlbertStore((s) => s.renameFolioNote);
  const trashFolioNote = useAlbertStore((s) => s.trashFolioNote);
  const undoFolioTrash = useAlbertStore((s) => s.undoFolioTrash);
  const dismissFolioTrashToast = useAlbertStore((s) => s.dismissFolioTrashToast);
  const toggleFolioTask = useAlbertStore((s) => s.toggleFolioTask);
  const importFolioNotesFromDialog = useAlbertStore((s) => s.importFolioNotesFromDialog);
  const importFolioImageFromDialog = useAlbertStore((s) => s.importFolioImageFromDialog);
  const importFolioImageFromUrlOrFile = useAlbertStore((s) => s.importFolioImageFromUrlOrFile);
  const openFolioFolderInExplorer = useAlbertStore((s) => s.openFolioFolderInExplorer);
  const listFolioSequences = useAlbertStore((s) => s.listFolioSequences);
  const getFolioPlayheadForChip = useAlbertStore((s) => s.getFolioPlayheadForChip);
  const jumpToFolioChip = useAlbertStore((s) => s.jumpToFolioChip);

  const [drawerView, setDrawerView] = usePanelState<FolioDrawerView>('folio.drawerView', 'notes');
  const [drawerOpen, setDrawerOpen] = usePanelState('folio.drawerOpen', true);
  const [searchText, setSearchText] = useState('');
  const [draftMd, setDraftMd] = useState('');
  const [rawMode, setRawMode] = usePanelState('folio.rawMode', false);
  const [seqMenuOpen, setSeqMenuOpen] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [insertCounter, setInsertCounter] = useState(0);
  const [pendingInsert, setPendingInsert] = useState<{ id: number; text: string } | null>(null);

  useEffect(() => {
    if (!isVisibleInWorkspace) return;
    void refreshFolioWorkspace();
  }, [isVisibleInWorkspace, inPremiere, refreshFolioWorkspace]);

  useEffect(() => {
    setDraftMd(activeNote?.markdown ?? '');
    setRenaming(false);
  }, [activeNote?.file, activeNote?.markdown]);

  // The debounced save below is cancelled by anything that changes the active note or unmounts the panel within 320 ms of
  // typing; those paths call flushDraft() first so the last edit is never dropped.
  const draftRef = useRef(draftMd);
  const activeNoteRef = useRef(activeNote);
  draftRef.current = draftMd;
  activeNoteRef.current = activeNote;
  const flushDraft = () => {
    const note = activeNoteRef.current;
    if (note && draftRef.current !== note.markdown) {
      saveFolioActiveNote(draftRef.current);
    }
  };
  const flushDraftRef = useRef(flushDraft);
  flushDraftRef.current = flushDraft;
  useEffect(() => () => flushDraftRef.current(), []);

  // Debounced autosave when editing
  useEffect(() => {
    if (!activeNote || draftMd === activeNote.markdown) return;
    const t = setTimeout(() => {
      saveFolioActiveNote(draftMd);
    }, 320);
    return () => clearTimeout(t);
  }, [draftMd, activeNote, saveFolioActiveNote]);

  const queueInsertMarkdownSnippet = (text: string) => {
    if (!activeNote) {
      createFolioNote(tx('New note', 'Nova nota'));
    }
    const nextId = insertCounter + 1;
    setInsertCounter(nextId);
    setPendingInsert({ id: nextId, text });
  };

  const handleInsertTimeChip = async () => {
    const ph = await getFolioPlayheadForChip();
    if (!ph) return;
    const label = buildTimeChipLabel(ph.ticks, ph.name);
    const href = chipHref({ kind: 'time', seqId: ph.sequenceID, ticks: ph.ticks });
    queueInsertMarkdownSnippet(`[${label}](${href})`);
  };

  const handleOpenSequencePicker = async () => {
    const nextOpen = !seqMenuOpen;
    setSeqMenuOpen(nextOpen);
    if (nextOpen) {
      await listFolioSequences();
    }
  };

  const handleInsertSeqChip = (seqId: string, name: string) => {
    const href = chipHref({ kind: 'seq', seqId });
    queueInsertMarkdownSnippet(`[${name}](${href})`);
    setSeqMenuOpen(false);
  };

  const handleInsertImage = async () => {
    const rel = await importFolioImageFromDialog();
    if (rel) {
      queueInsertMarkdownSnippet(`![${tx('Image', 'Imagem')}](${rel})`);
    }
  };

  const handleRefreshPlayheadChip = async (
    blockIndex: number,
    runIndex: number,
    _oldChip: FolioChipRef,
  ) => {
    const ph = await getFolioPlayheadForChip();
    if (!ph) return;
    const doc = markdownToDoc(draftMd);
    const blk = doc.blocks[blockIndex];
    if (!blk?.inline?.[runIndex]) return;
    const nextRuns = blk.inline.slice();
    nextRuns[runIndex] = {
      t: 'chip',
      kind: 'time',
      seqId: ph.sequenceID,
      ticks: ph.ticks,
      label: buildTimeChipLabel(ph.ticks, ph.name),
    };
    const nextBlocks = doc.blocks.slice();
    nextBlocks[blockIndex] = { ...blk, inline: nextRuns };
    const nextMd = docToMarkdown({ ...doc, blocks: nextBlocks });
    setDraftMd(nextMd);
    saveFolioActiveNote(nextMd);
  };

  const filteredNotes = useMemo(() => {
    const needle = searchText.trim().toLowerCase();
    if (!needle) return notes;
    return notes.filter(
      (n) =>
        n.title.toLowerCase().includes(needle) ||
        n.preview.toLowerCase().includes(needle) ||
        n.tasks.some((t) => t.text.toLowerCase().includes(needle)) ||
        n.links.some((l) => l.href.toLowerCase().includes(needle)),
    );
  }, [notes, searchText]);

  const aggregatedTasks = useMemo(() => {
    const out: Array<{
      file: string;
      noteTitle: string;
      line: number;
      checked: boolean;
      text: string;
    }> = [];
    for (const n of filteredNotes) {
      for (const t of n.tasks) {
        out.push({
          file: n.file,
          noteTitle: n.title,
          line: t.line,
          checked: t.checked,
          text: t.text,
        });
      }
    }
    return out;
  }, [filteredNotes]);

  const aggregatedLinks = useMemo(() => {
    const out: Array<{
      file: string;
      noteTitle: string;
      text: string;
      href: string;
    }> = [];
    for (const n of filteredNotes) {
      for (const l of n.links) {
        out.push({
          file: n.file,
          noteTitle: n.title,
          text: l.text,
          href: l.href,
        });
      }
    }
    return out;
  }, [filteredNotes]);

  return (
    <div className="folio-panel" {...blockHtml5DragProps}>
      <header className="folio-topbar">
        <div className="folio-brand">
          <NotebookPen size={13} className="etq-accent-icon" />
          <span className="folio-brand-title">Folio</span>
          {projectState?.projectName && scope === 'project' && (
            <span className="etq-seq-badge">{projectState.projectName}</span>
          )}
        </div>

        <div className="folio-scope-pills">
          <button
            type="button"
            className={`folio-scope-btn ${scope === 'project' ? 'active' : ''}`}
            onClick={() => setFolioScope('project')}
          >
            {tx('Project', 'Projeto')}
          </button>
          <button
            type="button"
            className={`folio-scope-btn ${scope === 'general' ? 'active' : ''}`}
            onClick={() => setFolioScope('general')}
          >
            {tx('General', 'Geral')}
          </button>
          <button
            type="button"
            className="icon-btn"
            title={drawerOpen ? tx('Collapse sidebar', 'Recolher barra lateral') : tx('Expand sidebar', 'Expandir barra lateral')}
            aria-label={drawerOpen ? tx('Collapse sidebar', 'Recolher barra lateral') : tx('Expand sidebar', 'Expandir barra lateral')}
            onClick={() => setDrawerOpen((v) => !v)}
          >
            <FileText size={12} />
          </button>
          {notebookDir && (
            <button
              type="button"
              className="icon-btn"
              title={tx('Open Folio folder in Explorer', 'Abrir pasta do Folio no Explorer')}
              aria-label={tx('Open Folio folder in Explorer', 'Abrir pasta do Folio no Explorer')}
              onClick={() => openFolioFolderInExplorer()}
            >
              <FolderOpen size={12} />
            </button>
          )}
        </div>
      </header>

      {folioError && <div className="etq-error-box">{folioError}</div>}
      {folioStatus && <div className="folio-status-bar">{folioStatus}</div>}

      {unsavedProject && scope === 'project' ? (
        <div className="folio-unsaved-box">
          <p>
            {isPt ? (
              <>
                Salve o projeto (.prproj) no Premiere para criar a pasta portátil{' '}
                <strong>Folio</strong> ao lado do projeto — ou use a aba Geral.
              </>
            ) : (
              <>
                Save your project (.prproj) in Premiere to create the portable{' '}
                <strong>Folio</strong> folder alongside the project — or use the General tab.
              </>
            )}
          </p>
          <button type="button" className="btn-primary" onClick={() => setFolioScope('general')}>
            {tx('Open General notebook', 'Abrir caderno Geral')}
          </button>
        </div>
      ) : (
        <div className="folio-workspace">
          {drawerOpen && (
            <aside className="folio-drawer">
              <div className="folio-drawer-tabs">
                <button
                  type="button"
                  className={drawerView === 'notes' ? 'active' : ''}
                  onClick={() => setDrawerView('notes')}
                >
                  {tx('Notes', 'Notas')} ({notes.length})
                </button>
                <button
                  type="button"
                  className={drawerView === 'tasks' ? 'active' : ''}
                  onClick={() => setDrawerView('tasks')}
                >
                  {tx('Tasks', 'Tarefas')} ({aggregatedTasks.filter((t) => !t.checked).length})
                </button>
                <button
                  type="button"
                  className={drawerView === 'links' ? 'active' : ''}
                  onClick={() => setDrawerView('links')}
                >
                  Links ({aggregatedLinks.length})
                </button>
              </div>

              <div className="folio-drawer-search">
                <Search size={11} />
                <input
                  type="text"
                  value={searchText}
                  placeholder={tx('Filter notes...', 'Filtrar notas...')}
                  onChange={(e) => setSearchText(e.target.value)}
                />
                <button
                  type="button"
                  className="icon-btn"
                  title={tx('New note', 'Nova nota')}
                  aria-label={tx('New note', 'Nova nota')}
                  onClick={() => {
                    flushDraft();
                    createFolioNote(tx('New note', 'Nova nota'));
                  }}
                >
                  <Plus size={12} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  title={tx('Import .md', 'Importar .md')}
                  aria-label={tx('Import .md', 'Importar .md')}
                  onClick={() => importFolioNotesFromDialog()}
                >
                  <Upload size={11} />
                </button>
              </div>

              <div className="folio-drawer-list">
                {drawerView === 'notes' &&
                  filteredNotes.map((note) => {
                    const isActive = activeNote?.file === note.file;
                    return (
                      <div
                        key={note.file}
                        className={`folio-note-item ${isActive ? 'active' : ''}`}
                      >
                        <button
                          type="button"
                          className="folio-note-select"
                          onClick={() => {
                            if (!isActive) flushDraft();
                            selectFolioNote(note.file);
                          }}
                        >
                          <div className="folio-note-title" title={note.title}>{note.title}</div>
                          {note.preview && (
                            <div className="folio-note-preview" title={note.preview}>{note.preview}</div>
                          )}
                          {(note.todoOpenCount > 0 || note.todoDoneCount > 0) && (
                            <div className="folio-note-counts">
                              {note.todoDoneCount}/{note.todoOpenCount + note.todoDoneCount}{' '}
                              {tx('tasks', 'tarefas')}
                            </div>
                          )}
                        </button>
                        <button
                          type="button"
                          className="folio-note-trash-btn"
                          title={tx('Move to trash', 'Mover para lixeira')}
                          aria-label={tx(`Move ${note.title} to trash`, `Mover ${note.title} para lixeira`)}
                          onClick={() => trashFolioNote(note.file)}
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                    );
                  })}

                {drawerView === 'tasks' &&
                  aggregatedTasks.map((t, idx) => (
                    <label key={`${t.file}:${t.line}:${idx}`} className="folio-task-agg-row">
                      <input
                        type="checkbox"
                        checked={t.checked}
                        onChange={(e) => toggleFolioTask(t.file, t.line, e.target.checked)}
                      />
                      <div className="folio-task-agg-info">
                        <span className={t.checked ? 'is-checked' : ''}>{t.text}</span>
                        <small>{t.noteTitle}</small>
                      </div>
                    </label>
                  ))}

                {drawerView === 'links' &&
                  aggregatedLinks.map((l, idx) => (
                    <a
                      key={`${l.file}:${idx}`}
                      className="folio-link-agg-row"
                      href={l.href}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <span>{l.text || l.href}</span>
                      <small>{l.noteTitle}</small>
                    </a>
                  ))}
              </div>
            </aside>
          )}

          <div className="folio-editor-col">
            <div className="folio-toolbar">
              <button
                type="button"
                className="folio-tool-btn accent"
                title={tx('Insert current timeline Timecode chip', 'Inserir chip com Timecode atual da timeline')}
                onClick={() => void handleInsertTimeChip()}
              >
                <Clock size={11} />
                <span>{tx('Time', 'Tempo')}</span>
              </button>

              <div className="folio-seq-picker-wrap">
                <button
                  type="button"
                  className="folio-tool-btn"
                  title={tx('Insert Sequence chip', 'Inserir chip de Sequência')}
                  onClick={() => void handleOpenSequencePicker()}
                >
                  <Film size={11} />
                  <span>{tx('Sequence', 'Sequência')}</span>
                </button>
                {seqMenuOpen && (
                  <div className="folio-seq-popover">
                    {sequences.length === 0 ? (
                      <div className="folio-seq-empty">
                        {tx('No sequence found', 'Nenhuma sequência encontrada')}
                      </div>
                    ) : (
                      sequences.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => handleInsertSeqChip(s.id, s.name)}
                        >
                          <span>{s.name}</span>
                          {s.bin && <small>{s.bin}</small>}
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                className="icon-btn"
                title={tx('Task list (- [ ])', 'Lista de tarefas (- [ ])')}
                aria-label={tx('Task list', 'Lista de tarefas')}
                onClick={() => queueInsertMarkdownSnippet('- [ ] ')}
              >
                <CheckSquare size={11} />
              </button>
              <button
                type="button"
                className="icon-btn"
                title={tx('Bullet list', 'Lista simples')}
                aria-label={tx('Bullet list', 'Lista simples')}
                onClick={() => queueInsertMarkdownSnippet('- ')}
              >
                <List size={11} />
              </button>
              <button
                type="button"
                className="icon-btn"
                title={tx('Bold (**text**)', 'Negrito (**texto**)')}
                aria-label={tx('Bold', 'Negrito')}
                onClick={() => queueInsertMarkdownSnippet(tx('**text**', '**texto**'))}
              >
                <Bold size={11} />
              </button>
              <button
                type="button"
                className="icon-btn"
                title={tx('Italic (*text*)', 'Itálico (*texto*)')}
                aria-label={tx('Italic', 'Itálico')}
                onClick={() => queueInsertMarkdownSnippet(tx('*text*', '*texto*'))}
              >
                <Italic size={11} />
              </button>
              <button
                type="button"
                className="icon-btn"
                title={tx('Markdown link', 'Link Markdown')}
                aria-label={tx('Markdown link', 'Link Markdown')}
                onClick={() => queueInsertMarkdownSnippet('[link](https://)')}
              >
                <Link2 size={11} />
              </button>
              <button
                type="button"
                className="icon-btn"
                title={tx('Insert image into images/', 'Inserir imagem em imagens/')}
                aria-label={tx('Insert image', 'Inserir imagem')}
                onClick={() => void handleInsertImage()}
              >
                <ImagePlus size={11} />
              </button>
              <button
                type="button"
                className={`folio-tool-btn ${rawMode ? 'active' : ''}`}
                title={tx('Toggle visual editor / raw Markdown (.md)', 'Alternar editor visual / Markdown bruto (.md)')}
                onClick={() => setRawMode((v) => !v)}
              >
                <Code2 size={11} />
                <span>.md</span>
              </button>
            </div>

            {activeNote ? (
              <>
                <div className="folio-note-header-bar">
                  {renaming ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (renameValue.trim()) {
                          flushDraft();
                          renameFolioNote(activeNote.file, renameValue);
                        }
                        setRenaming(false);
                      }}
                    >
                      <input
                        type="text"
                        className="prop-input"
                        value={renameValue}
                        autoFocus
                        onBlur={() => setRenaming(false)}
                        onChange={(e) => setRenameValue(e.target.value)}
                      />
                    </form>
                  ) : (
                    <button
                      type="button"
                      className="folio-note-file-btn"
                      title={tx('Click to rename .md file', 'Clique para renomear arquivo .md')}
                      onClick={() => {
                        setRenameValue(activeNote.file.replace(/\.md$/i, ''));
                        setRenaming(true);
                      }}
                    >
                      {activeNote.file}
                    </button>
                  )}
                </div>

                <FolioRichEditor
                  key={activeNote.file}
                  markdown={draftMd}
                  rawMode={rawMode}
                  notebookDir={notebookDir}
                  pendingInsertText={pendingInsert}
                  onChangeMarkdown={setDraftMd}
                  onJumpChip={jumpToFolioChip}
                  onRefreshPlayheadChip={handleRefreshPlayheadChip}
                  onImportImageSrc={importFolioImageFromUrlOrFile}
                />
              </>
            ) : (
              <div className="folio-empty-editor">
                <p>{tx('No note open.', 'Nenhuma nota aberta.')}</p>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => createFolioNote(tx('Editing Notes', 'Notas de Edição'))}
                >
                  <Plus size={12} /> {tx('Create first note', 'Criar primeira nota')}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {trashToast && (
        <div className="folio-trash-toast">
          <span>
            {tx(
              `“${trashToast.title}” moved to .lixeira.`,
              `“${trashToast.title}” movida para .lixeira.`,
            )}
          </span>
          <button type="button" onClick={() => undoFolioTrash()}>
            <Undo2 size={11} /> {tx('Undo', 'Desfazer')}
          </button>
          <button type="button" onClick={() => dismissFolioTrashToast()} aria-label={tx('Dismiss', 'Dispensar')}>
            ×
          </button>
        </div>
      )}
    </div>
  );
};
