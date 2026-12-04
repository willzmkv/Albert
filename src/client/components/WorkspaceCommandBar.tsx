import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Terminal, X } from 'lucide-react';
import { useAlbertStore } from '../state/useAlbertStore';
import {
  BUILTIN_WORKSPACE_COMMANDS,
  parseWorkspaceCommand,
} from '../workspace/workspaceCommands';

function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!target || !(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return Boolean(target.isContentEditable);
}

export const WorkspaceCommandBar: React.FC = () => {
  const commandBarOpen = useAlbertStore((s) => s.commandBarOpen);
  const setCommandBarOpen = useAlbertStore((s) => s.setCommandBarOpen);
  const executeWorkspaceCommand = useAlbertStore((s) => s.executeWorkspaceCommand);
  const workspacePresets = useAlbertStore((s) => s.workspacePresets);
  const applyCustomWorkspacePreset = useAlbertStore((s) => s.applyCustomWorkspacePreset);

  const [query, setQuery] = useState('');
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
      const modKey = e.ctrlKey || e.metaKey;
      if (modKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setFeedback(null);
        setQuery('');
        setSelectedIdx(0);
        setCommandBarOpen(!useAlbertStore.getState().commandBarOpen);
        return;
      }

      if (modKey && e.shiftKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setFeedback(null);
        setQuery('');
        setSelectedIdx(0);
        setCommandBarOpen(true);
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
      if (useAlbertStore.getState().settingsOpen) return;

      // Kubik / Pop!_Shell style Tab-cycle inside stack (Ctrl+Alt+Tab) & Resize (Ctrl+Alt+Arrows)
      if (e.altKey && modKey) {
        if (e.key === 'Tab') {
          e.preventDefault();
          executeWorkspaceCommand({ type: 'cycle-tab', delta: e.shiftKey ? -1 : 1 });
          return;
        }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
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

      // Kubik + Linux tmux ergonomic Alt-shortcuts when focused inside Albert workspace
      if (e.altKey && !modKey) {
        const keyLower = e.key.toLowerCase();
        if (e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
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
  }, [executeWorkspaceCommand, setCommandBarOpen]);

  useEffect(() => {
    if (commandBarOpen) {
      setQuery('');
      setFeedback(null);
      setSelectedIdx(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [commandBarOpen]);

  const items = useMemo(() => {
    const customItems = workspacePresets.map((p) => ({
      id: `custom-${p.id}`,
      label: `Layout Salvo: ${p.name}`,
      commandText: p.name,
      hint: 'custom',
      customPresetId: p.id,
    }));
    const all = [
      ...BUILTIN_WORKSPACE_COMMANDS.map((c) => ({ ...c, customPresetId: undefined as string | undefined })),
      ...customItems,
    ];
    const needle = query.trim().toLowerCase();
    if (!needle) return all;
    return all.filter(
      (item) =>
        item.label.toLowerCase().includes(needle) ||
        item.commandText.toLowerCase().includes(needle),
    );
  }, [query, workspacePresets]);

  useEffect(() => {
    if (selectedIdx >= items.length) {
      setSelectedIdx(Math.max(0, items.length - 1));
    }
  }, [items.length, selectedIdx]);

  if (!commandBarOpen) return null;

  const runSelection = (rawText: string, customPresetId?: string) => {
    if (customPresetId) {
      applyCustomWorkspacePreset(customPresetId);
      setCommandBarOpen(false);
      setQuery('');
      setFeedback(null);
      return;
    }
    const parsed = parseWorkspaceCommand(rawText);
    if (!parsed) {
      setFeedback('Comando não reconhecido. Ex.: split r curves | hs effects:controls | preset studio | zoom');
      return;
    }
    executeWorkspaceCommand(parsed, measureWorkspaceViewport());
    setCommandBarOpen(false);
    setQuery('');
    setFeedback(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const direct = parseWorkspaceCommand(query);
    if (direct) {
      runSelection(query);
      return;
    }
    const chosen = items[selectedIdx];
    if (chosen) {
      runSelection(chosen.commandText, chosen.customPresetId);
      return;
    }
    setFeedback('Comando inválido. Tente: split r curves | hs browse | zoom | unstack | close');
  };

  return (
    <div
      className="ws-cmd-backdrop"
      role="dialog"
      aria-label="Comandos de Workspace"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) setCommandBarOpen(false);
      }}
    >
      <div className="ws-cmd-modal">
        <form className="ws-cmd-input-row" onSubmit={handleSubmit}>
          <Terminal size={13} className="ws-cmd-icon" />
          <span className="ws-cmd-prompt">albert ❯</span>
          <input
            ref={inputRef}
            type="text"
            className="ws-cmd-input"
            value={query}
            placeholder="split r curves | hs effects:controls | unstack | zoom | preset studio..."
            onChange={(e) => {
              setQuery(e.target.value);
              setFeedback(null);
              setSelectedIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIdx((i) => (items.length === 0 ? 0 : (i + 1) % items.length));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIdx((i) =>
                  items.length === 0 ? 0 : (i - 1 + items.length) % items.length,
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
            aria-label="Fechar command bar"
            onClick={() => setCommandBarOpen(false)}
          >
            <X size={12} />
          </button>
        </form>

        {feedback && <div className="ws-cmd-feedback">{feedback}</div>}

        <div className="ws-cmd-list">
          {items.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              className={`ws-cmd-item ${idx === selectedIdx ? 'active' : ''}`}
              onMouseEnter={() => setSelectedIdx(idx)}
              onClick={() => runSelection(item.commandText, item.customPresetId)}
            >
              <span className="ws-cmd-item-label">{item.label}</span>
              <span className="ws-cmd-item-right">
                <code className="ws-cmd-code">{item.commandText}</code>
                <span className="ws-cmd-hint">{item.hint}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
