import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Sparkles,
  Star,
  Terminal,
  Wand2,
  X,
} from 'lucide-react';
import type {
  ConciergeFilterMode,
  EffectStackPreset,
  InstalledEffectCategory,
} from '../../shared/types';
import {
  createConciergeSearcher,
  type ConciergeSearchableInput,
} from '../../shared/conciergeSearch';
import {
  DEFAULT_CONCIERGE_COMMAND_SHORTCUT,
  DEFAULT_CONCIERGE_SHORTCUT,
  matchesShortcutEvent,
  resolveEffectiveShortcut,
} from '../../shared/shortcuts';
import { useAlbertStore } from '../state/useAlbertStore';
import {
  BUILTIN_WORKSPACE_COMMANDS,
  parseWorkspaceCommand,
} from '../workspace/workspaceCommands';

type ConciergeCandidateMeta =
  | {
      itemKind: 'effect';
      effectName: string;
      effectKind: InstalledEffectCategory;
      subtitle: string;
    }
  | {
      itemKind: 'preset';
      preset: EffectStackPreset;
      subtitle: string;
    }
  | {
      itemKind: 'command';
      commandText: string;
      customPresetId?: string;
      hint: string;
    };

const FILTER_TABS: ReadonlyArray<{ id: ConciergeFilterMode; label: string }> = [
  { id: 'all', label: 'Tudo' },
  { id: 'fx', label: 'Efeitos' },
  { id: 'tr', label: 'Transições' },
  { id: 'pre', label: 'Presets & Plates' },
  { id: 'audio', label: 'Áudio' },
  { id: 'fav', label: 'Favoritos' },
  { id: 'cmd', label: '> Comandos' },
];

function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!target || !(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return Boolean(target.isContentEditable);
}

function renderHighlightedText(text: string, ranges: Array<[number, number]>): React.ReactNode {
  if (!ranges || ranges.length === 0) return text;
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  for (let i = 0; i < ranges.length; i += 1) {
    const [start, end] = ranges[i];
    if (start > cursor) {
      parts.push(text.slice(cursor, start));
    }
    if (end > start) {
      parts.push(
        <mark key={`${start}-${end}`} className="concierge-mark">
          {text.slice(start, end)}
        </mark>,
      );
    }
    cursor = Math.max(cursor, end);
  }
  if (cursor < text.length) {
    parts.push(text.slice(cursor));
  }
  return <>{parts}</>;
}

export const WorkspaceCommandBar: React.FC = () => {
  const commandBarOpen = useAlbertStore((s) => s.commandBarOpen);
  const commandBarMode = useAlbertStore((s) => s.commandBarMode);
  const setCommandBarOpen = useAlbertStore((s) => s.setCommandBarOpen);
  const openConcierge = useAlbertStore((s) => s.openConcierge);
  const executeWorkspaceCommand = useAlbertStore((s) => s.executeWorkspaceCommand);
  const workspacePresets = useAlbertStore((s) => s.workspacePresets);
  const applyCustomWorkspacePreset = useAlbertStore((s) => s.applyCustomWorkspacePreset);

  const effectsCatalog = useAlbertStore((s) => s.effectsCatalog);
  const albertEffectPresets = useAlbertStore((s) => s.albertEffectPresets);
  const premiereEffectPresets = useAlbertStore((s) => s.premiereEffectPresets);
  const favoriteEffects = useAlbertStore((s) => s.favoriteEffects);
  const toggleFavoriteEffect = useAlbertStore((s) => s.toggleFavoriteEffect);
  const conciergeUsage = useAlbertStore((s) => s.conciergeUsage);
  const conciergeTargetState = useAlbertStore((s) => s.conciergeTargetState);
  const applyConciergeCatalogEffect = useAlbertStore((s) => s.applyConciergeCatalogEffect);
  const applyConciergePreset = useAlbertStore((s) => s.applyConciergePreset);

  const [query, setQuery] = useState('');
  const [filterMode, setFilterMode] = useState<ConciergeFilterMode>('all');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [feedback, setFeedback] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const measureWorkspaceViewport = () => {
    const hostEl =
      typeof document !== 'undefined'
        ? (document.querySelector('.workspace-host') as HTMLElement | null)
        : null;
    return {
      width: hostEl?.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 960),
      height: hostEl?.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 640),
    };
  };

  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if (useAlbertStore.getState().settingsOpen) return;

      const cfg = useAlbertStore.getState().config;
      const conciergeShortcut = resolveEffectiveShortcut(
        cfg.conciergeShortcut,
        DEFAULT_CONCIERGE_SHORTCUT,
      );
      const commandShortcut = resolveEffectiveShortcut(
        cfg.conciergeCommandShortcut,
        DEFAULT_CONCIERGE_COMMAND_SHORTCUT,
      );

      // Command Mode shortcut (default Ctrl+Shift+P, customizable)
      if (matchesShortcutEvent(e, commandShortcut)) {
        e.preventDefault();
        setFeedback(null);
        setQuery('');
        setSelectedIdx(0);
        setFilterMode('cmd');
        openConcierge('cmd');
        return;
      }

      // Concierge Spotlight shortcut (default Ctrl+Alt+K to avoid Premiere Ctrl+K cut conflict)
      if (matchesShortcutEvent(e, conciergeShortcut)) {
        e.preventDefault();
        const isOpen = useAlbertStore.getState().commandBarOpen;
        if (isOpen && useAlbertStore.getState().commandBarMode === 'concierge') {
          setCommandBarOpen(false);
        } else {
          setFeedback(null);
          setSelectedIdx(0);
          setFilterMode('all');
          openConcierge('concierge');
        }
        return;
      }

      if (useAlbertStore.getState().commandBarOpen) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setCommandBarOpen(false);
        }
        return;
      }

      if (isEditableEventTarget(e.target)) return;
      const modKey = e.ctrlKey || e.metaKey;

      if (e.altKey && modKey) {
        if (e.key === 'Tab') {
          e.preventDefault();
          executeWorkspaceCommand({ type: 'cycle-tab', delta: e.shiftKey ? -1 : 1 });
          return;
        }
        if (
          e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight' ||
          e.key === 'ArrowUp' ||
          e.key === 'ArrowDown'
        ) {
          e.preventDefault();
          const dir =
            e.key === 'ArrowLeft'
              ? 'left'
              : e.key === 'ArrowRight'
                ? 'right'
                : e.key === 'ArrowUp'
                  ? 'up'
                  : 'down';
          executeWorkspaceCommand({ type: 'resize-dir', direction: dir });
          return;
        }
      }

      if (e.altKey && !modKey) {
        const keyLower = e.key.toLowerCase();
        if (
          e.shiftKey &&
          (e.key === 'ArrowLeft' ||
            e.key === 'ArrowRight' ||
            e.key === 'ArrowUp' ||
            e.key === 'ArrowDown')
        ) {
          e.preventDefault();
          const dir =
            e.key === 'ArrowLeft'
              ? 'left'
              : e.key === 'ArrowRight'
                ? 'right'
                : e.key === 'ArrowUp'
                  ? 'up'
                  : 'down';
          executeWorkspaceCommand({ type: 'swap-dir', direction: dir });
        } else if (keyLower === 't') {
          e.preventDefault();
          executeWorkspaceCommand({ type: 'split-auto' }, measureWorkspaceViewport());
        } else if (keyLower === 'o') {
          e.preventDefault();
          executeWorkspaceCommand({ type: 'rotate-split' });
        } else if (e.key === '\\' || (e.shiftKey && keyLower === 'v')) {
          e.preventDefault();
          executeWorkspaceCommand({ type: 'split', direction: 'horizontal', placement: 'after' });
        } else if (e.key === '-' || e.key === '_' || (e.shiftKey && keyLower === 'h')) {
          e.preventDefault();
          executeWorkspaceCommand({ type: 'split', direction: 'vertical', placement: 'after' });
        } else if (keyLower === 'z' || keyLower === 'm') {
          e.preventDefault();
          executeWorkspaceCommand({ type: 'toggle-zoom' });
        } else if (keyLower === 'w') {
          e.preventDefault();
          executeWorkspaceCommand({ type: 'close-tab' });
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          executeWorkspaceCommand({ type: 'focus-dir', direction: 'left' });
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          executeWorkspaceCommand({ type: 'focus-dir', direction: 'right' });
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          executeWorkspaceCommand({ type: 'focus-dir', direction: 'up' });
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          executeWorkspaceCommand({ type: 'focus-dir', direction: 'down' });
        } else if (e.key === '[') {
          e.preventDefault();
          executeWorkspaceCommand({ type: 'cycle-focus', delta: -1 });
        } else if (e.key === ']') {
          e.preventDefault();
          executeWorkspaceCommand({ type: 'cycle-focus', delta: 1 });
        }
      }
    };

    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, [executeWorkspaceCommand, openConcierge, setCommandBarOpen]);

  // Autofocus & pre-select search text whenever Concierge becomes active
  useEffect(() => {
    if (!commandBarOpen) return;
    setFeedback(null);
    setSelectedIdx(0);
    setFilterMode(commandBarMode === 'cmd' ? 'cmd' : 'all');
    const timer = setTimeout(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        el.select();
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [commandBarOpen, commandBarMode]);

  const effectiveFilter: ConciergeFilterMode = query.trimStart().startsWith('>')
    ? 'cmd'
    : commandBarMode === 'cmd' && filterMode === 'all' && !query
      ? 'cmd'
      : filterMode;

  const effectiveQuery = query.trimStart().startsWith('>')
    ? query.trimStart().slice(1).trimStart()
    : query;

  const searcher = useMemo(() => {
    const raw: ConciergeSearchableInput<ConciergeCandidateMeta>[] = [];

    for (const fx of effectsCatalog.videoEffects) {
      raw.push({
        id: `videoEffect:${fx}`,
        name: fx,
        extra: 'Video Effect Efeito Vídeo',
        category: 'videoEffect',
        meta: {
          itemKind: 'effect',
          effectName: fx,
          effectKind: 'videoEffect',
          subtitle: 'Efeito de Vídeo',
        },
      });
    }
    for (const fx of effectsCatalog.audioEffects) {
      raw.push({
        id: `audioEffect:${fx}`,
        name: fx,
        extra: 'Audio Effect Efeito Áudio',
        category: 'audioEffect',
        meta: {
          itemKind: 'effect',
          effectName: fx,
          effectKind: 'audioEffect',
          subtitle: 'Efeito de Áudio',
        },
      });
    }
    for (const tr of effectsCatalog.videoTransitions) {
      raw.push({
        id: `videoTransition:${tr}`,
        name: tr,
        extra: 'Video Transition Transição Vídeo',
        category: 'videoTransition',
        meta: {
          itemKind: 'effect',
          effectName: tr,
          effectKind: 'videoTransition',
          subtitle: 'Transição de Vídeo',
        },
      });
    }
    for (const tr of effectsCatalog.audioTransitions) {
      raw.push({
        id: `audioTransition:${tr}`,
        name: tr,
        extra: 'Audio Transition Transição Áudio',
        category: 'audioTransition',
        meta: {
          itemKind: 'effect',
          effectName: tr,
          effectKind: 'audioTransition',
          subtitle: 'Transição de Áudio',
        },
      });
    }

    for (const p of albertEffectPresets) {
      raw.push({
        id: `preset:${p.id}`,
        name: p.name,
        extra: `Plates Albert ${p.folderPath} ${p.components.map((c) => c.displayName).join(' ')}`,
        category: 'plate',
        baseBoost: 15,
        meta: {
          itemKind: 'preset',
          preset: p,
          subtitle: `Plate · ${p.components.length} efeito(s)`,
        },
      });
    }
    for (const p of premiereEffectPresets) {
      raw.push({
        id: `preset:${p.id}`,
        name: p.name,
        extra: `Premiere Preset ${p.folderPath} ${p.components.map((c) => c.displayName).join(' ')}`,
        category: 'prfpset',
        meta: {
          itemKind: 'preset',
          preset: p,
          subtitle: p.folderPath ? `Preset · ${p.folderPath}` : '.prfpset',
        },
      });
    }

    for (const cmd of BUILTIN_WORKSPACE_COMMANDS) {
      raw.push({
        id: cmd.id,
        name: cmd.label,
        extra: `${cmd.commandText} ${cmd.hint}`,
        category: 'command',
        meta: {
          itemKind: 'command',
          commandText: cmd.commandText,
          hint: cmd.hint,
        },
      });
    }
    for (const p of workspacePresets) {
      raw.push({
        id: `custom-${p.id}`,
        name: `Layout Salvo: ${p.name}`,
        extra: p.name,
        category: 'command',
        meta: {
          itemKind: 'command',
          commandText: p.name,
          customPresetId: p.id,
          hint: 'custom',
        },
      });
    }

    return createConciergeSearcher(raw);
  }, [effectsCatalog, albertEffectPresets, premiereEffectPresets, workspacePresets]);

  const hits = useMemo(() => {
    const predicate = (item: { id: string; category?: string }) => {
      if (effectiveFilter === 'cmd') return item.category === 'command';
      if (effectiveFilter === 'fav') return favoriteEffects.has(item.id);
      if (effectiveFilter === 'fx') return item.category === 'videoEffect';
      if (effectiveFilter === 'tr') {
        return item.category === 'videoTransition' || item.category === 'audioTransition';
      }
      if (effectiveFilter === 'pre') {
        return item.category === 'plate' || item.category === 'prfpset';
      }
      if (effectiveFilter === 'audio') {
        return item.category === 'audioEffect' || item.category === 'audioTransition';
      }
      // 'all' prioritizes effects/transitions/presets when query empty, and includes commands when searching
      if (!effectiveQuery.trim() && item.category === 'command') return false;
      return true;
    };

    return searcher.search(effectiveQuery, {
      filterKey: effectiveFilter,
      predicate,
      usageMap: conciergeUsage,
      favoriteIds: favoriteEffects,
      limit: effectiveFilter === 'cmd' ? 60 : 80,
    });
  }, [searcher, effectiveFilter, effectiveQuery, conciergeUsage, favoriteEffects]);

  useEffect(() => {
    if (selectedIdx >= hits.length) {
      setSelectedIdx(Math.max(0, hits.length - 1));
    }
  }, [hits.length, selectedIdx]);

  if (!commandBarOpen) return null;

  const activateHit = (hitMeta: ConciergeCandidateMeta, itemId: string) => {
    if (hitMeta.itemKind === 'command') {
      if (hitMeta.customPresetId) {
        applyCustomWorkspacePreset(hitMeta.customPresetId);
        setCommandBarOpen(false);
        return;
      }
      const parsed = parseWorkspaceCommand(hitMeta.commandText);
      if (!parsed) {
        setFeedback('Comando não reconhecido.');
        return;
      }
      executeWorkspaceCommand(parsed, measureWorkspaceViewport());
      setCommandBarOpen(false);
      return;
    }

    if (hitMeta.itemKind === 'effect') {
      setCommandBarOpen(false);
      void applyConciergeCatalogEffect(hitMeta.effectName, hitMeta.effectKind, itemId);
      return;
    }

    if (hitMeta.itemKind === 'preset') {
      setCommandBarOpen(false);
      void applyConciergePreset(hitMeta.preset, itemId);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const directCmd = parseWorkspaceCommand(effectiveQuery);
    if (effectiveFilter === 'cmd' && directCmd) {
      executeWorkspaceCommand(directCmd, measureWorkspaceViewport());
      setCommandBarOpen(false);
      return;
    }
    const chosen = hits[selectedIdx];
    if (chosen) {
      activateHit(chosen.item.meta, chosen.item.id);
      return;
    }
    if (directCmd) {
      executeWorkspaceCommand(directCmd, measureWorkspaceViewport());
      setCommandBarOpen(false);
      return;
    }
    setFeedback('Nenhum resultado selecionado. Tente buscar outro nome ou usar > comando.');
  };

  const cycleFilter = (delta: number) => {
    const curIdx = FILTER_TABS.findIndex((t) => t.id === effectiveFilter);
    const nextIdx = (curIdx + delta + FILTER_TABS.length) % FILTER_TABS.length;
    setFilterMode(FILTER_TABS[nextIdx].id);
    setSelectedIdx(0);
  };

  const isCmdMode = effectiveFilter === 'cmd';

  return (
    <div
      className="ws-cmd-backdrop"
      role="dialog"
      aria-label={isCmdMode ? 'Comandos de Workspace' : 'Concierge — Busca & Comandos'}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) setCommandBarOpen(false);
      }}
    >
      <div className="ws-cmd-modal concierge-modal">
        <form className="ws-cmd-input-row" onSubmit={handleSubmit}>
          {isCmdMode ? (
            <>
              <Terminal size={13} className="ws-cmd-icon" />
              <span className="ws-cmd-prompt">albert ❯</span>
            </>
          ) : (
            <>
              <Sparkles size={13} className="ws-cmd-icon" />
              <span className="ws-cmd-prompt concierge-badge">Concierge</span>
            </>
          )}
          <input
            ref={inputRef}
            type="text"
            className="ws-cmd-input"
            value={query}
            placeholder={
              isCmdMode
                ? 'split r curves | hs effects:controls | unstack | zoom | preset studio...'
                : 'Buscar efeitos, transições, Plates, presets ou > comando...'
            }
            onChange={(e) => {
              setQuery(e.target.value);
              setFeedback(null);
              setSelectedIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Tab') {
                e.preventDefault();
                cycleFilter(e.shiftKey ? -1 : 1);
              } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
                e.preventDefault();
                const hit = hits[selectedIdx];
                if (hit && hit.item.meta.itemKind !== 'command') {
                  toggleFavoriteEffect(hit.item.id);
                }
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIdx((i) => (hits.length === 0 ? 0 : (i + 1) % hits.length));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIdx((i) =>
                  hits.length === 0 ? 0 : (i - 1 + hits.length) % hits.length,
                );
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setCommandBarOpen(false);
              }
            }}
          />
          <button
            type="button"
            className="icon-btn ws-cmd-close-btn"
            aria-label="Fechar Concierge"
            onClick={() => setCommandBarOpen(false)}
          >
            <X size={12} />
          </button>
        </form>

        <div className="concierge-filter-tabs">
          {FILTER_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`concierge-filter-pill ${effectiveFilter === tab.id ? 'active' : ''}`}
              onClick={() => {
                setFilterMode(tab.id);
                if (tab.id !== 'cmd' && query.trimStart().startsWith('>')) {
                  setQuery('');
                }
                setSelectedIdx(0);
                inputRef.current?.focus();
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {feedback && <div className="ws-cmd-feedback">{feedback}</div>}

        <div className="ws-cmd-list">
          {hits.length === 0 ? (
            <div className="concierge-empty">
              <Search size={14} />
              <span>Nenhum resultado encontrado para esta busca.</span>
            </div>
          ) : (
            hits.map((hit, idx) => {
              const meta = hit.item.meta;
              const isFav = favoriteEffects.has(hit.item.id);
              return (
                <button
                  key={hit.item.id}
                  type="button"
                  className={`ws-cmd-item ${idx === selectedIdx ? 'active' : ''}`}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => activateHit(meta, hit.item.id)}
                >
                  <span className="ws-cmd-item-left">
                    {meta.itemKind === 'command' ? (
                      <Terminal size={11} className="concierge-item-icon" />
                    ) : (
                      <Wand2 size={11} className="concierge-item-icon" />
                    )}
                    <span className="ws-cmd-item-label">
                      {renderHighlightedText(hit.item.name, hit.highlights)}
                    </span>
                  </span>
                  <span className="ws-cmd-item-right">
                    {meta.itemKind === 'command' ? (
                      <>
                        <code className="ws-cmd-code">{meta.commandText}</code>
                        <span className="ws-cmd-hint">{meta.hint}</span>
                      </>
                    ) : (
                      <>
                        <span className="ws-cmd-hint">{meta.subtitle}</span>
                        {isFav && <Star size={10} className="concierge-fav-star" fill="currentColor" />}
                      </>
                    )}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="concierge-footer">
          <span className="concierge-target-badge">
            {conciergeTargetState
              ? conciergeTargetState.mode === 'selection'
                ? `${conciergeTargetState.selectedCount} clipe(s) selecionado(s)`
                : conciergeTargetState.mode === 'playhead'
                  ? 'Alvo: sob a agulha nas trilhas alvo'
                  : 'Sem clipe sob a agulha/selecionado'
              : 'Concierge ativo · Enter para aplicar'}
          </span>
          <span className="concierge-shortcuts">
            Tab filtro · Ctrl+D favorito · Enter aplicar · Esc fechar
          </span>
        </div>
      </div>
    </div>
  );
};
