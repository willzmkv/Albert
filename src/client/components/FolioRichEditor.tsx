import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Clock, Film, CheckSquare, Square, ExternalLink, RefreshCw, Trash2 } from 'lucide-react';
import type { FolioChipRef } from '../../shared/types';
import {
  docToMarkdown,
  markdownToDoc,
  parseInline,
  serializeInline,
  type FolioBlock,
  type FolioInlineRun,
} from '../../shared/folioMarkdown';
import { useI18n } from '../useI18n';

export interface FolioRichEditorProps {
  markdown: string;
  rawMode: boolean;
  notebookDir: string | null;
  pendingInsertText?: { id: number; text: string } | null;
  onChangeMarkdown: (nextMarkdown: string) => void;
  onJumpChip: (chip: { sequenceID?: string; name?: string; ticks?: string }) => Promise<boolean>;
  onRefreshPlayheadChip: (blockIndex: number, runIndex: number, chip: FolioChipRef) => Promise<void>;
  onImportImageSrc: (src: string, slug?: string) => Promise<string | null>;
}

function resolveImgSrc(notebookDir: string | null, rawSrc: string): string {
  const s = String(rawSrc ?? '').trim();
  if (/^(https?:|data:|file:)/i.test(s)) return s;
  if (!notebookDir) return s;
  const normBase = notebookDir.replace(/\\/g, '/').replace(/\/+$/, '');
  const cleanRel = s.replace(/\\/g, '/').replace(/^\/+/, '');
  return encodeURI(`file:///${normBase}/${cleanRel}`).replace(/#/g, '%23');
}

interface AutoWrapBlockTextareaProps {
  value: string;
  placeholder?: string;
  className: string;
  layoutTick: number;
  autoFocusTrigger?: number;
  textareaRef?: (el: HTMLTextAreaElement | null) => void;
  onFocus: () => void;
  onChange: (value: string) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
}

const AutoWrapBlockTextarea: React.FC<AutoWrapBlockTextareaProps> = ({
  value,
  placeholder,
  className,
  layoutTick,
  autoFocusTrigger,
  textareaRef,
  onFocus,
  onChange,
  onKeyDown,
}) => {
  const elRef = useRef<HTMLTextAreaElement | null>(null);

  const syncHeight = () => {
    const el = elRef.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${Math.max(22, el.scrollHeight)}px`;
  };

  useLayoutEffect(() => {
    syncHeight();
  }, [value, layoutTick]);

  useEffect(() => {
    if (autoFocusTrigger && elRef.current) {
      elRef.current.focus();
    }
  }, [autoFocusTrigger]);

  return (
    <textarea
      ref={(node) => {
        elRef.current = node;
        textareaRef?.(node);
      }}
      rows={1}
      wrap="soft"
      className={className}
      value={value}
      placeholder={placeholder}
      onFocus={onFocus}
      onChange={(e) => {
        onChange(e.target.value);
        syncHeight();
      }}
      onKeyDown={onKeyDown}
    />
  );
};

export const FolioRichEditor: React.FC<FolioRichEditorProps> = ({
  markdown,
  rawMode,
  notebookDir,
  pendingInsertText,
  onChangeMarkdown,
  onJumpChip,
  onRefreshPlayheadChip,
  onImportImageSrc,
}) => {
  const { tx } = useI18n();
  const [focusedBlock, setFocusedBlock] = useState<number>(0);
  const [editingDraft, setEditingDraft] = useState<{ blockIdx: number; text: string } | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ idx: number; seq: number }>({
    idx: -1,
    seq: 0,
  });
  const [layoutTick, setLayoutTick] = useState(0);
  const [chipMenu, setChipMenu] = useState<{
    blockIdx: number;
    runIdx: number;
    chip: FolioChipRef;
  } | null>(null);

  const editorRootRef = useRef<HTMLDivElement | null>(null);
  const blockRefs = useRef<Map<number, HTMLTextAreaElement>>(new Map());
  const doc = React.useMemo(() => markdownToDoc(markdown), [markdown]);
  // Image import awaits the disk: read the document/focus as they are when it finishes, not as they were at the drop.
  const docRef = useRef(doc);
  const focusedBlockRef = useRef(focusedBlock);
  const mountedRef = useRef(true);
  docRef.current = doc;
  focusedBlockRef.current = focusedBlock;
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Trigger textarea re-measure whenever container width changes (splits, window resize, sidebar toggle)
  useEffect(() => {
    const node = editorRootRef.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    let rafId = 0;
    const ro = new ResizeObserver(() => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => setLayoutTick((t) => t + 1));
    });
    ro.observe(node);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [rawMode]);

  useEffect(() => {
    if (!pendingInsertText) return;
    const blocks = doc.blocks.slice();
    const targetIdx = Math.max(0, Math.min(blocks.length - 1, focusedBlock));
    const blk = blocks[targetIdx];
    const insertRuns = parseInline(pendingInsertText.text);
    if (!blk || blk.type === 'code' || blk.type === 'hr') {
      blocks.splice(targetIdx + 1, 0, {
        type: 'p',
        inline: insertRuns,
        line: blocks.length,
      });
    } else {
      const existing = blk.inline ? blk.inline.slice() : [];
      if (existing.length > 0) {
        const last = existing[existing.length - 1];
        if (last.t === 'text' && last.text && !last.text.endsWith(' ')) {
          existing.push({ t: 'text', text: ' ' });
        }
      }
      blocks[targetIdx] = {
        ...blk,
        inline: [...existing, ...insertRuns],
      };
    }
    setEditingDraft(null);
    onChangeMarkdown(docToMarkdown({ ...doc, blocks }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingInsertText?.id]);

  const updateBlock = (blockIdx: number, updater: (blk: FolioBlock) => FolioBlock) => {
    const blocks = doc.blocks.slice();
    if (!blocks[blockIdx]) return;
    blocks[blockIdx] = updater(blocks[blockIdx]);
    onChangeMarkdown(docToMarkdown({ ...doc, blocks }));
  };

  const handleBlockTextInput = (blockIdx: number, rawValue: string) => {
    const blk = doc.blocks[blockIdx];
    if (!blk) return;

    // Flatten pasted newlines cleanly into separate blocks
    const rawLine = rawValue.replace(/\r?\n/g, ' ');
    setEditingDraft({ blockIdx, text: rawLine });

    if (blk.type === 'p') {
      const hMatch = /^(#{1,3})\s+(.*)$/.exec(rawLine);
      if (hMatch) {
        setEditingDraft({ blockIdx, text: hMatch[2] });
        updateBlock(blockIdx, () => ({
          ...blk,
          type: `h${hMatch[1].length}` as FolioBlock['type'],
          inline: parseInline(hMatch[2]),
        }));
        return;
      }
      const todoMatch = /^-\s+\[([ xX]?)\]\s+(.*)$/.exec(rawLine);
      if (todoMatch) {
        setEditingDraft({ blockIdx, text: todoMatch[2] });
        updateBlock(blockIdx, () => ({
          type: 'todo',
          checked: todoMatch[1].toLowerCase() === 'x',
          indent: 0,
          marker: '-',
          inline: parseInline(todoMatch[2]),
          line: blk.line,
        }));
        return;
      }
      const bulletMatch = /^[-*+]\s+(.*)$/.exec(rawLine);
      if (bulletMatch) {
        setEditingDraft({ blockIdx, text: bulletMatch[1] });
        updateBlock(blockIdx, () => ({
          type: 'bullet',
          indent: 0,
          marker: '-',
          inline: parseInline(bulletMatch[1]),
          line: blk.line,
        }));
        return;
      }
      const numMatch = /^(\d+)[.)]\s+(.*)$/.exec(rawLine);
      if (numMatch) {
        setEditingDraft({ blockIdx, text: numMatch[2] });
        updateBlock(blockIdx, () => ({
          type: 'number',
          indent: 0,
          numStart: Number(numMatch[1]),
          numMarker: '.',
          inline: parseInline(numMatch[2]),
          line: blk.line,
        }));
        return;
      }
      const quoteMatch = /^>\s+(.*)$/.exec(rawLine);
      if (quoteMatch) {
        setEditingDraft({ blockIdx, text: quoteMatch[1] });
        updateBlock(blockIdx, () => ({
          type: 'quote',
          inline: parseInline(quoteMatch[1]),
          line: blk.line,
        }));
        return;
      }
      if (/^---$/.test(rawLine.trim())) {
        setEditingDraft(null);
        updateBlock(blockIdx, () => ({ type: 'hr', line: blk.line }));
        return;
      }
    }

    updateBlock(blockIdx, (prev) => ({
      ...prev,
      inline: parseInline(rawLine),
    }));
  };

  const handleKeyDownBlock = (e: React.KeyboardEvent<HTMLTextAreaElement>, blockIdx: number) => {
    const blk = doc.blocks[blockIdx];
    if (!blk) return;

    if (e.key === 'Tab' && (blk.type === 'bullet' || blk.type === 'todo' || blk.type === 'number')) {
      e.preventDefault();
      const nextIndent = Math.max(0, Math.min(8, (blk.indent ?? 0) + (e.shiftKey ? -1 : 1)));
      updateBlock(blockIdx, (b) => ({ ...b, indent: nextIndent }));
      return;
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      setEditingDraft(null);
      const blocks = doc.blocks.slice();
      const nextType: FolioBlock['type'] =
        blk.type === 'todo' || blk.type === 'bullet' || blk.type === 'number' || blk.type === 'quote'
          ? blk.type
          : 'p';
      const isBlkEmpty = serializeInline(blk.inline ?? []).trim() === '';
      if (isBlkEmpty && nextType !== 'p') {
        blocks[blockIdx] = { type: 'p', inline: [], line: blk.line };
      } else {
        blocks.splice(blockIdx + 1, 0, {
          type: nextType,
          indent: nextType === 'bullet' || nextType === 'todo' || nextType === 'number' ? blk.indent ?? 0 : undefined,
          checked: nextType === 'todo' ? false : undefined,
          marker: blk.marker,
          inline: [],
          line: blk.line + 1,
        });
        const nextIdx = blockIdx + 1;
        setFocusedBlock(nextIdx);
        setFocusRequest((prev) => ({ idx: nextIdx, seq: prev.seq + 1 }));
      }
      onChangeMarkdown(docToMarkdown({ ...doc, blocks }));
      return;
    }

    if (
      e.key === 'Backspace' &&
      serializeInline(blk.inline ?? []) === '' &&
      doc.blocks.length > 1
    ) {
      e.preventDefault();
      setEditingDraft(null);
      const blocks = doc.blocks.slice();
      if (blk.type !== 'p') {
        blocks[blockIdx] = { type: 'p', inline: [], line: blk.line };
      } else {
        blocks.splice(blockIdx, 1);
        const prevIdx = Math.max(0, blockIdx - 1);
        setFocusedBlock(prevIdx);
        setFocusRequest((prev) => ({ idx: prevIdx, seq: prev.seq + 1 }));
      }
      onChangeMarkdown(docToMarkdown({ ...doc, blocks }));
      return;
    }

    if (e.key === 'ArrowUp' && e.currentTarget.selectionStart === 0 && blockIdx > 0) {
      const prevEl = blockRefs.current.get(blockIdx - 1);
      if (prevEl) {
        e.preventDefault();
        prevEl.focus();
      }
    } else if (
      e.key === 'ArrowDown' &&
      e.currentTarget.selectionEnd === e.currentTarget.value.length &&
      blockIdx < doc.blocks.length - 1
    ) {
      const nextEl = blockRefs.current.get(blockIdx + 1);
      if (nextEl) {
        e.preventDefault();
        nextEl.focus();
      }
    }
  };

  const handlePasteOrDrop = async (e: React.ClipboardEvent | React.DragEvent) => {
    const dt = 'clipboardData' in e ? e.clipboardData : e.dataTransfer;
    if (!dt) return;
    const files = dt.files;
    if (files && files.length > 0) {
      for (let i = 0; i < files.length; i += 1) {
        const file = files[i];
        if (!file.type.startsWith('image/')) continue;
        e.preventDefault();
        const reader = new FileReader();
        reader.onload = async () => {
          if (typeof reader.result !== 'string') return;
          const relPath = await onImportImageSrc(reader.result, file.name.replace(/\.[^.]+$/, ''));
          if (relPath && mountedRef.current) {
            const latestDoc = docRef.current;
            const blocks = latestDoc.blocks.slice();
            blocks.splice(Math.min(focusedBlockRef.current + 1, blocks.length), 0, {
              type: 'p',
              inline: [{ t: 'img', src: relPath, alt: file.name }],
              line: blocks.length,
            });
            onChangeMarkdown(docToMarkdown({ ...latestDoc, blocks }));
          }
        };
        reader.readAsDataURL(file);
        return;
      }
    }
  };

  const removeChip = (blockIdx: number, runIdx: number) => {
    updateBlock(blockIdx, (blk) => {
      const nextRuns = (blk.inline ?? []).slice();
      nextRuns.splice(runIdx, 1);
      return { ...blk, inline: nextRuns };
    });
    setChipMenu(null);
  };

  if (rawMode) {
    return (
      <textarea
        className="folio-raw-textarea"
        wrap="soft"
        value={markdown}
        onChange={(e) => onChangeMarkdown(e.target.value)}
        onPaste={handlePasteOrDrop}
        placeholder={tx(
          'Write in Markdown (# Headings, - [ ] Tasks, albertfolio:... chips)',
          'Escreva em Markdown (# Títulos, - [ ] Tarefas, chips albertfolio:...)',
        )}
        spellCheck={false}
      />
    );
  }

  return (
    <div
      ref={editorRootRef}
      className="folio-rich-editor"
      onPaste={handlePasteOrDrop}
      onDrop={handlePasteOrDrop}
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
      }}
    >
      {doc.blocks.map((blk, bIdx) => {
        if (blk.type === 'hr') {
          return (
            <div key={bIdx} className="folio-block folio-block-hr">
              <hr />
            </div>
          );
        }

        if (blk.type === 'code') {
          return (
            <div key={bIdx} className="folio-block folio-block-code">
              <textarea
                className="folio-code-input"
                wrap="soft"
                value={blk.text ?? ''}
                rows={Math.max(2, (blk.text ?? '').split('\n').length)}
                onChange={(e) => updateBlock(bIdx, (b) => ({ ...b, text: e.target.value }))}
              />
            </div>
          );
        }

        const inlineRuns: FolioInlineRun[] = blk.inline ?? [];
        const chipsAndMedia = inlineRuns
          .map((run, rIdx) => ({ run, rIdx }))
          .filter((entry) => entry.run.t === 'chip' || entry.run.t === 'img' || entry.run.t === 'link');
        const inlineMdText =
          editingDraft && editingDraft.blockIdx === bIdx
            ? editingDraft.text
            : serializeInline(inlineRuns);
        const padLeft = (blk.indent ?? 0) * 14;

        return (
          <div
            key={bIdx}
            className={`folio-block folio-block-${blk.type} ${focusedBlock === bIdx ? 'focused' : ''}`}
            style={{ paddingLeft: padLeft }}
            onFocus={() => setFocusedBlock(bIdx)}
          >
            <div className="folio-block-row">
              {blk.type === 'todo' && (
                <button
                  type="button"
                  className="folio-todo-check"
                  onClick={() => updateBlock(bIdx, (b) => ({ ...b, checked: !b.checked }))}
                  aria-label={
                    blk.checked
                      ? tx('Uncheck task', 'Desmarcar tarefa')
                      : tx('Check task', 'Marcar tarefa')
                  }
                >
                  {blk.checked ? <CheckSquare size={13} /> : <Square size={13} />}
                </button>
              )}
              {blk.type === 'bullet' && <span className="folio-bullet-dot">•</span>}
              {blk.type === 'number' && (
                <span className="folio-num-label">{(blk.numStart ?? bIdx + 1)}.</span>
              )}
              {blk.type === 'quote' && <span className="folio-quote-bar" />}

              <AutoWrapBlockTextarea
                className={`folio-block-input ${blk.checked ? 'is-checked' : ''}`}
                value={inlineMdText}
                layoutTick={layoutTick}
                autoFocusTrigger={focusRequest.idx === bIdx ? focusRequest.seq : undefined}
                textareaRef={(el) => {
                  if (el) blockRefs.current.set(bIdx, el);
                  else blockRefs.current.delete(bIdx);
                }}
                placeholder={
                  bIdx === 0
                    ? tx(
                        'Title or notes (# for heading, - [ ] task)...',
                        'Título ou anotações (# para título, - [ ] tarefa)...',
                      )
                    : ''
                }
                onFocus={() => {
                  setFocusedBlock(bIdx);
                  if (editingDraft && editingDraft.blockIdx !== bIdx) {
                    setEditingDraft(null);
                  }
                }}
                onChange={(val) => handleBlockTextInput(bIdx, val)}
                onKeyDown={(e) => handleKeyDownBlock(e, bIdx)}
              />
            </div>

            {chipsAndMedia.length > 0 && (
              <div className="folio-block-attachments">
                {chipsAndMedia.map(({ run, rIdx }) => {
                  if (run.t === 'chip') {
                    const chipRef: FolioChipRef = {
                      kind: run.kind ?? 'time',
                      seqId: run.seqId ?? '',
                      ticks: run.ticks,
                      label: run.label ?? '',
                    };
                    const isMenuOpen =
                      chipMenu?.blockIdx === bIdx && chipMenu.runIdx === rIdx;
                    return (
                      <div key={rIdx} className="folio-chip-wrap">
                        <button
                          type="button"
                          className={`folio-chip folio-chip-${chipRef.kind}`}
                          title={tx(
                            'Click to jump to this point in Premiere (right-click for options)',
                            'Clique para ir até este ponto no Premiere (botão direito para opções)',
                          )}
                          onClick={() =>
                            onJumpChip({
                              sequenceID: chipRef.seqId,
                              ticks: chipRef.ticks,
                            })
                          }
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setChipMenu(isMenuOpen ? null : { blockIdx: bIdx, runIdx: rIdx, chip: chipRef });
                          }}
                        >
                          {chipRef.kind === 'time' ? <Clock size={10} /> : <Film size={10} />}
                          <span>{chipRef.label}</span>
                        </button>
                        {isMenuOpen && (
                          <div className="folio-chip-popover">
                            {chipRef.kind === 'time' && (
                              <button
                                type="button"
                                onClick={() => {
                                  void onRefreshPlayheadChip(bIdx, rIdx, chipRef);
                                  setChipMenu(null);
                                }}
                              >
                                <RefreshCw size={10} /> {tx('Update to playhead', 'Atualizar p/ agulha')}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => removeChip(bIdx, rIdx)}
                            >
                              <Trash2 size={10} /> {tx('Remove chip', 'Remover chip')}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  }

                  if (run.t === 'link') {
                    return (
                      <a
                        key={rIdx}
                        className="folio-link-pill"
                        href={run.href}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <ExternalLink size={10} />
                        <span>{run.text || run.href}</span>
                      </a>
                    );
                  }

                  if (run.t === 'img') {
                    return (
                      <div key={rIdx} className="folio-img-preview-wrap">
                        <img
                          className="folio-img-preview"
                          src={resolveImgSrc(notebookDir, run.src ?? '')}
                          alt={run.alt ?? tx('Image', 'Imagem')}
                        />
                      </div>
                    );
                  }
                  return null;
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
