import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Search,
  Sparkles,
  Star,
  Terminal,
  Wand2,
  Wrench,
  X,
} from 'lucide-react';
import type {
  ConciergeFilterMode,
  TrayItem,
} from '../../shared/types';
import {
  createConciergeSearcher,
} from '../../shared/conciergeSearch';
import {
  DEFAULT_CONCIERGE_COMMAND_SHORTCUT,
  DEFAULT_CONCIERGE_SHORTCUT,
  matchesShortcutEvent,
  resolveEffectiveShortcut,
} from '../../shared/shortcuts';
import { focusAlbertExtensionPanel } from '../cepBridge';
import {
  isWithinConciergeTriggerDebounce,
  markConciergeTriggeredNow,
  useAlbertStore,
} from '../state/useAlbertStore';
import {
  parseWorkspaceCommand,
} from '../workspace/workspaceCommands';
import {
  buildConciergeCandidates,
  type ConciergeCandidateMeta,
} from '../workspace/conciergeItems';
import {
  attachEffectDragToDataTransfer,
  clearInternalEffectDrag,
  getActiveInternalEffectDrag,
  type EffectDragPayload,
} from '../workspace/effectDragBridge';
import { useI18n } from '../useI18n';
import { disabledModulesFor } from '../../shared/features';

const FILTER_TABS: ReadonlyArray<{ id: ConciergeFilterMode; labelEn: string; labelPt: string }> = [
  { id: 'all', labelEn: 'All', labelPt: 'Tudo' },
  { id: 'fx', labelEn: 'Effects', labelPt: 'Efeitos' },
  { id: 'tr', labelEn: 'Transitions', labelPt: 'Transições' },
  { id: 'pre', labelEn: 'Presets & Plates', labelPt: 'Presets & Plates' },
  { id: 'audio', labelEn: 'Audio', labelPt: 'Áudio' },
  { id: 'fav', labelEn: 'Favorites', labelPt: 'Favoritos' },
  { id: 'cmd', labelEn: '> Commands', labelPt: '> Comandos' },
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
  const { lang, isPt, tx } = useI18n();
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
  const valetProfiles = useAlbertStore((s) => s.valetProfiles);
  const activeValetProfileId = useAlbertStore((s) => s.activeValetProfileId);
  const traysItems = useAlbertStore((s) => s.traysItems);
  const traysScope = useAlbertStore((s) => s.traysScope);
  const runValetSlotAction = useAlbertStore((s) => s.runValetSlotAction);
  const insertTrayItem = useAlbertStore((s) => s.insertTrayItem);
  const recordConciergeUse = useAlbertStore((s) => s.recordConciergeUse);
  const applyingEffects = useAlbertStore((s) => s.applyingEffects);
  const bricksEnabled = useAlbertStore((s) => s.config.bricksEnabled);
  const experimentalPanels = useAlbertStore((s) => s.config.experimentalPanels);
  const prepareEffectBricksDrag = useAlbertStore((s) => s.prepareEffectBricksDrag);
  const finishEffectBricksDrop = useAlbertStore((s) => s.finishEffectBricksDrop);
  const prepareTrayBricksDrag = useAlbertStore((s) => s.prepareTrayBricksDrag);
  const finishTrayBricksDrop = useAlbertStore((s) => s.finishTrayBricksDrop);

  const [query, setQuery] = useState('');
  const [filterMode, setFilterMode] = useState<ConciergeFilterMode>('all');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [isDraggingItem, setIsDraggingItem] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const dragGhostRef = useRef<HTMLDivElement | null>(null);
  const dragPassthroughRafRef = useRef<number | null>(null);
  const suppressClickUntilRef = useRef<number>(0);
  const activeEffectDragRef = useRef<{
    payload: EffectDragPayload;
    tempBricksPath: string | null;
    itemId: string;
  } | null>(null);
  const activeTrayDragRef = useRef<{
    tray: TrayItem;
    tempBricksPath: string;
    droppedInsideAlbert: boolean;
    itemId: string;
  } | null>(null);

  // A tray dropped back onto Albert itself is not a drop on the timeline: mark it so dragend does not call dropBricksTray,
  // and never leave the temp .albertbricks behind if the bar unmounts mid-drag.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleDocumentDrop = () => {
      if (activeTrayDragRef.current) {
        activeTrayDragRef.current.droppedInsideAlbert = true;
      }
    };
    document.addEventListener('drop', handleDocumentDrop, true);
    return () => {
      document.removeEventListener('drop', handleDocumentDrop, true);
      if (dragPassthroughRafRef.current && typeof window !== 'undefined') {
        window.cancelAnimationFrame(dragPassthroughRafRef.current);
        dragPassthroughRafRef.current = null;
      }
      const pending = activeTrayDragRef.current;
      activeTrayDragRef.current = null;
      if (pending) {
        void finishTrayBricksDrop({
          tray: pending.tray,
          tempBricksPath: pending.tempBricksPath,
          droppedInsideAlbert: true,
        }).catch(() => {});
      }
    };
  }, [finishTrayBricksDrop]);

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
        e.stopPropagation();
        if (isWithinConciergeTriggerDebounce(260)) return;
        markConciergeTriggeredNow();
        focusAlbertExtensionPanel();
        setFeedback(null);
        setQuery('');
        setSelectedIdx(0);
        setFilterMode('cmd');
        openConcierge('cmd');
        return;
      }

      // Concierge Spotlight shortcut (default Ctrl+Alt+K, customizable)
      if (matchesShortcutEvent(e, conciergeShortcut)) {
        e.preventDefault();
        e.stopPropagation();
        if (isWithinConciergeTriggerDebounce(260)) return;
        markConciergeTriggeredNow();
        focusAlbertExtensionPanel();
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

    window.addEventListener('keydown', onGlobalKeyDown, true);
    return () => window.removeEventListener('keydown', onGlobalKeyDown, true);
  }, [executeWorkspaceCommand, openConcierge, setCommandBarOpen]);

  // Autofocus & pre-select search text whenever Concierge becomes active or Premiere switches tabs
  useEffect(() => {
    if (!commandBarOpen) {
      setIsDraggingItem(false);
      return;
    }
    setFeedback(null);
    setSelectedIdx(0);
    setFilterMode(commandBarMode === 'cmd' ? 'cmd' : 'all');

    const focusInputNow = (selectAll: boolean) => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      if (selectAll) el.select();
    };

    const scheduleMultiTickFocus = () => {
      const timers: Array<ReturnType<typeof setTimeout>> = [];
      let rafId = 0;
      timers.push(setTimeout(() => focusInputNow(true), 0));
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        rafId = window.requestAnimationFrame(() => focusInputNow(true));
      }
      timers.push(setTimeout(() => focusInputNow(false), 60));
      timers.push(setTimeout(() => focusInputNow(false), 180));
      return () => {
        timers.forEach((t) => clearTimeout(t));
        if (rafId && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
          window.cancelAnimationFrame(rafId);
        }
      };
    };

    let cleanupTicks = scheduleMultiTickFocus();
    const onConciergeFocusEvent = () => {
      cleanupTicks();
      const mode = useAlbertStore.getState().commandBarMode;
      setFeedback(null);
      setSelectedIdx(0);
      setFilterMode(mode === 'cmd' ? 'cmd' : 'all');
      cleanupTicks = scheduleMultiTickFocus();
    };
    window.addEventListener('albert:concierge-focus', onConciergeFocusEvent);
    return () => {
      cleanupTicks();
      window.removeEventListener('albert:concierge-focus', onConciergeFocusEvent);
    };
  }, [commandBarOpen, commandBarMode]);

  const effectiveFilter: ConciergeFilterMode = query.trimStart().startsWith('>')
    ? 'cmd'
    : commandBarMode === 'cmd' && filterMode === 'all' && !query
      ? 'cmd'
      : filterMode;

  const effectiveQuery = query.trimStart().startsWith('>')
    ? query.trimStart().slice(1).trimStart()
    : query;

  const searcher = useMemo(
    () =>
      createConciergeSearcher(
        buildConciergeCandidates({
          language: lang,
          effectsCatalog,
          albertEffectPresets,
          premiereEffectPresets,
          workspacePresets,
          valetProfiles,
          activeValetProfileId,
          traysItems,
          traysScope,
          disabledModules: disabledModulesFor({ experimentalPanels }),
        }),
      ),
    [
      lang,
      effectsCatalog,
      albertEffectPresets,
      premiereEffectPresets,
      workspacePresets,
      valetProfiles,
      activeValetProfileId,
      traysItems,
      traysScope,
      experimentalPanels,
    ],
  );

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
      // 'all' prioritizes effects/transitions/presets when query empty, and includes commands/Valet/Trays when searching
      if (
        !effectiveQuery.trim() &&
        (item.category === 'command' || item.category === 'valet' || item.category === 'tray')
      ) {
        return false;
      }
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
        setFeedback(tx('Unrecognized command.', 'Comando não reconhecido.'));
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
      return;
    }

    if (hitMeta.itemKind === 'valet') {
      setCommandBarOpen(false);
      recordConciergeUse(itemId);
      void runValetSlotAction(hitMeta.action, hitMeta.slotLabel);
      return;
    }

    if (hitMeta.itemKind === 'tray') {
      setCommandBarOpen(false);
      recordConciergeUse(itemId);
      void insertTrayItem(hitMeta.tray);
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
    setFeedback(
      tx(
        'No result selected. Try another query or use > command.',
        'Nenhum resultado selecionado. Tente buscar outro nome ou usar > comando.',
      ),
    );
  };

  const cycleFilter = (delta: number) => {
    const curIdx = FILTER_TABS.findIndex((t) => t.id === effectiveFilter);
    const nextIdx = (curIdx + delta + FILTER_TABS.length) % FILTER_TABS.length;
    setFilterMode(FILTER_TABS[nextIdx].id);
    setSelectedIdx(0);
  };

  const isCmdMode = effectiveFilter === 'cmd';

  const buildDragPayloadForHit = (hitMeta: ConciergeCandidateMeta): EffectDragPayload | null => {
    if (hitMeta.itemKind === 'effect') {
      return {
        payloadKind: 'catalog',
        label: hitMeta.effectName,
        hasVideo:
          hitMeta.effectKind === 'videoEffect' || hitMeta.effectKind === 'videoTransition',
        hasAudio:
          hitMeta.effectKind === 'audioEffect' || hitMeta.effectKind === 'audioTransition',
        effects: [{ effectName: hitMeta.effectName, effectKind: hitMeta.effectKind }],
      };
    }
    if (hitMeta.itemKind === 'preset') {
      const hasAudio = hitMeta.preset.components.some((c) => c.mediaType === 'audio');
      const hasVideo =
        hitMeta.preset.components.some((c) => c.mediaType !== 'audio') || !hasAudio;
      return {
        payloadKind: 'preset',
        label: hitMeta.preset.name,
        hasVideo,
        hasAudio,
        components: hitMeta.preset.components,
        presets: [hitMeta.preset],
      };
    }
    return null;
  };

  const scheduleDragPassthrough = () => {
    if (
      typeof window !== 'undefined' &&
      typeof window.requestAnimationFrame === 'function'
    ) {
      if (dragPassthroughRafRef.current) {
        window.cancelAnimationFrame(dragPassthroughRafRef.current);
      }
      dragPassthroughRafRef.current = window.requestAnimationFrame(() => {
        dragPassthroughRafRef.current = null;
        setIsDraggingItem(true);
      });
    } else {
      setIsDraggingItem(true);
    }
  };

  const clearDragPassthrough = () => {
    if (
      dragPassthroughRafRef.current &&
      typeof window !== 'undefined' &&
      typeof window.cancelAnimationFrame === 'function'
    ) {
      window.cancelAnimationFrame(dragPassthroughRafRef.current);
      dragPassthroughRafRef.current = null;
    }
    setIsDraggingItem(false);
  };

  const handleConciergeItemDragStart = (
    e: React.DragEvent,
    hitMeta: ConciergeCandidateMeta,
    itemId: string,
  ) => {
    e.stopPropagation();
    if (applyingEffects) {
      e.preventDefault();
      return;
    }
    if (hitMeta.itemKind === 'tray') {
      if (!bricksEnabled) {
        e.preventDefault();
        return;
      }
      const tempBricksPath = prepareTrayBricksDrag(hitMeta.tray);
      if (!tempBricksPath) {
        e.preventDefault();
        return;
      }
      if (e.dataTransfer?.setData) {
        e.dataTransfer.setData('com.adobe.cep.dnd.file.0', tempBricksPath);
        e.dataTransfer.effectAllowed = 'copy';
        e.dataTransfer.dropEffect = 'copy';
      }
      if (dragGhostRef.current && e.dataTransfer?.setDragImage) {
        dragGhostRef.current.textContent = hitMeta.tray.name || 'Tray';
        e.dataTransfer.setDragImage(dragGhostRef.current, 10, 10);
      }
      activeTrayDragRef.current = {
        tray: hitMeta.tray,
        tempBricksPath,
        droppedInsideAlbert: false,
        itemId,
      };
      scheduleDragPassthrough();
      return;
    }

    const payload = buildDragPayloadForHit(hitMeta);
    if (!payload) {
      e.preventDefault();
      return;
    }
    const bricksPath = bricksEnabled
      ? prepareEffectBricksDrag({
          label: payload.label,
          hasVideo: payload.hasVideo,
          hasAudio: payload.hasAudio,
        })
      : null;
    attachEffectDragToDataTransfer(e.dataTransfer, payload, bricksPath, dragGhostRef.current);
    activeEffectDragRef.current = { payload, tempBricksPath: bricksPath, itemId };
    scheduleDragPassthrough();
  };

  const handleConciergeItemDragEnd = () => {
    clearDragPassthrough();
    suppressClickUntilRef.current = Date.now() + 200;

    const fxDrag = activeEffectDragRef.current;
    if (fxDrag) {
      activeEffectDragRef.current = null;
      const internalState = getActiveInternalEffectDrag();
      clearInternalEffectDrag();
      const droppedInsideAlbert = Boolean(internalState?.droppedInsideAlbert);
      if (droppedInsideAlbert || fxDrag.tempBricksPath) {
        recordConciergeUse(fxDrag.itemId);
        void finishEffectBricksDrop({
          payloadKind: fxDrag.payload.payloadKind,
          label: fxDrag.payload.label,
          effects: fxDrag.payload.effects,
          components: fxDrag.payload.components,
          tempBricksPath: fxDrag.tempBricksPath,
          droppedInsideAlbert,
        }).catch(() => {});
        if (droppedInsideAlbert) {
          setCommandBarOpen(false);
        }
      }
    }

    const trayDrag = activeTrayDragRef.current;
    if (trayDrag) {
      activeTrayDragRef.current = null;
      recordConciergeUse(trayDrag.itemId);
      void finishTrayBricksDrop({
        tray: trayDrag.tray,
        tempBricksPath: trayDrag.tempBricksPath,
        droppedInsideAlbert: trayDrag.droppedInsideAlbert,
      }).catch(() => {});
    }
  };

  return (
    <div
      className={`ws-cmd-backdrop ${isDraggingItem ? 'is-dragging' : ''}`}
      role="dialog"
      aria-label={
        isCmdMode
          ? tx('Workspace Commands', 'Comandos de Workspace')
          : tx('Concierge — Search & Commands', 'Concierge — Busca & Comandos')
      }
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
                : tx(
                    'Search effects, transitions, Plates, presets or > command...',
                    'Buscar efeitos, transições, Plates, presets ou > comando...',
                  )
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
            aria-label={tx('Close Concierge', 'Fechar Concierge')}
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
              {isPt ? tab.labelPt : tab.labelEn}
            </button>
          ))}
        </div>

        {feedback && <div className="ws-cmd-feedback">{feedback}</div>}

        <div ref={dragGhostRef} className="effects-drag-ghost" />

        <div className="ws-cmd-list" role="listbox">
          {hits.length === 0 ? (
            <div className="concierge-empty">
              <Search size={14} />
              <span>
                {tx(
                  'No results found for this search.',
                  'Nenhum resultado encontrado para esta busca.',
                )}
              </span>
            </div>
          ) : (
            hits.map((hit, idx) => {
              const meta = hit.item.meta;
              const isFav = favoriteEffects.has(hit.item.id);
              const isRowDraggable =
                !applyingEffects &&
                (meta.itemKind === 'effect' ||
                  meta.itemKind === 'preset' ||
                  (meta.itemKind === 'tray' && bricksEnabled));
              return (
                <div
                  key={hit.item.id}
                  role="option"
                  aria-selected={idx === selectedIdx}
                  tabIndex={-1}
                  draggable={isRowDraggable}
                  className={`ws-cmd-item ${idx === selectedIdx ? 'active' : ''}`}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onDragStart={
                    isRowDraggable
                      ? (e) => handleConciergeItemDragStart(e, meta, hit.item.id)
                      : undefined
                  }
                  onDragEnd={isRowDraggable ? handleConciergeItemDragEnd : undefined}
                  onClick={() => {
                    if (Date.now() < suppressClickUntilRef.current) return;
                    activateHit(meta, hit.item.id);
                  }}
                >
                  <span className="ws-cmd-item-left">
                    {meta.itemKind === 'command' ? (
                      <Terminal size={11} className="concierge-item-icon" />
                    ) : meta.itemKind === 'valet' ? (
                      <Wrench size={11} className="concierge-item-icon" />
                    ) : meta.itemKind === 'tray' ? (
                      <Archive size={11} className="concierge-item-icon" />
                    ) : (
                      <Wand2 size={11} className="concierge-item-icon" />
                    )}
                    <span className="ws-cmd-item-label" title={hit.item.name}>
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
                </div>
              );
            })
          )}
        </div>

        <div className="concierge-footer">
          <span className="concierge-target-badge">
            {conciergeTargetState
              ? conciergeTargetState.mode === 'selection'
                ? tx(
                    `${conciergeTargetState.selectedCount} clip(s) selected`,
                    `${conciergeTargetState.selectedCount} clipe(s) selecionado(s)`,
                  )
                : conciergeTargetState.mode === 'playhead'
                  ? tx(
                      'Target: under playhead on target tracks',
                      'Alvo: sob a agulha nas trilhas alvo',
                    )
                  : tx(
                      'No clip under playhead/selected',
                      'Sem clipe sob a agulha/selecionado',
                    )
              : tx('Concierge active · Enter to apply', 'Concierge ativo · Enter para aplicar')}
          </span>
          <span className="concierge-shortcuts">
            {tx(
              'Tab filter · Ctrl+D favorite · Enter apply · Esc close',
              'Tab filtro · Ctrl+D favorito · Enter aplicar · Esc fechar',
            )}
          </span>
        </div>
      </div>
    </div>
  );
};
