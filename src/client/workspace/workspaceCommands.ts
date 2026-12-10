import { pickLocale } from '../../shared/i18n';
import type { AlbertLanguage } from '../../shared/types';
import type {
  EffectsSubViewMode,
  SplitDirection,
  WorkspaceModuleId,
  WorkspacePresetId,
} from './workspaceTree';

export type WorkspaceCommand =
  | {
      type: 'split';
      direction: SplitDirection;
      placement: 'before' | 'after';
      module?: WorkspaceModuleId;
      effectsSubView?: EffectsSubViewMode;
    }
  | {
      type: 'split-auto';
      module?: WorkspaceModuleId;
      effectsSubView?: EffectsSubViewMode;
    }
  | {
      type: 'open-tab';
      module: WorkspaceModuleId;
      effectsSubView?: EffectsSubViewMode;
    }
  | { type: 'unstack' }
  | { type: 'rotate-split' }
  | { type: 'toggle-zoom' }
  | { type: 'close-tab' }
  | { type: 'swap-adjacent' }
  | { type: 'swap-dir'; direction: 'left' | 'right' | 'up' | 'down' }
  | { type: 'resize-dir'; direction: 'left' | 'right' | 'up' | 'down' }
  | { type: 'focus-dir'; direction: 'left' | 'right' | 'up' | 'down' }
  | { type: 'cycle-focus'; delta: 1 | -1 }
  | { type: 'cycle-tab'; delta: 1 | -1 }
  | { type: 'apply-preset'; presetId: WorkspacePresetId }
  | { type: 'save-preset'; name: string };

export interface CommandPaletteSuggestion {
  id: string;
  label: string;
  commandText: string;
  hint: string;
}

// built-in commands that open or arrange a panel that can be switched off (see shared/features.ts)
const COMMANDS_NEEDING: Partial<Record<WorkspaceModuleId, readonly string[]>> = {
  controls: ['cmd-split-r-controls', 'cmd-split-d-controls', 'cmd-preset-controls-curves', 'cmd-preset-fx-controls', 'cmd-preset-fx-curves'],
  effects: ['cmd-split-r-effects', 'cmd-preset-fx-controls', 'cmd-preset-fx-curves'],
};

export function getBuiltinWorkspaceCommands(
  language?: AlbertLanguage,
  disabledModules?: ReadonlySet<WorkspaceModuleId>,
): CommandPaletteSuggestion[] {
  const hidden = new Set<string>();
  disabledModules?.forEach((mod) => (COMMANDS_NEEDING[mod] ?? []).forEach((id) => hidden.add(id)));
  return getAllBuiltinWorkspaceCommands(language).filter((c) => !hidden.has(c.id));
}

function getAllBuiltinWorkspaceCommands(language?: AlbertLanguage): CommandPaletteSuggestion[] {
  return [
    {
      id: 'cmd-auto-tile',
      label: pickLocale(
        language,
        'Auto-Tile BSP (Split largest pane)',
        'Auto-Tile BSP (Divide maior painel)',
      ),
      commandText: 'auto curves',
      hint: 'Alt+T',
    },
    {
      id: 'cmd-rotate',
      label: pickLocale(
        language,
        'Rotate Split (Horizontal ↔ Vertical)',
        'Rotacionar Split (Horizontal ↔ Vertical)',
      ),
      commandText: 'rotate',
      hint: 'Alt+O',
    },
    {
      id: 'cmd-split-r-controls',
      label: pickLocale(
        language,
        'Split Right → Effect Controls',
        'Split Direito → Effect Controls',
      ),
      commandText: 'split r controls',
      hint: 'vs controls',
    },
    {
      id: 'cmd-split-d-controls',
      label: pickLocale(
        language,
        'Split Down ↓ Effect Controls',
        'Split Abaixo ↓ Effect Controls',
      ),
      commandText: 'split d controls',
      hint: 'hs controls',
    },
    {
      id: 'cmd-split-r-curves',
      label: pickLocale(language, 'Split Right → Curves', 'Split Direito → Curves'),
      commandText: 'split r curves',
      hint: 'Alt+\\',
    },
    {
      id: 'cmd-split-r-effects',
      label: pickLocale(language, 'Split Right → Effects', 'Split Direito → Effects'),
      commandText: 'split r effects:presets',
      hint: 'vs effects',
    },
    {
      id: 'cmd-split-d-curves',
      label: pickLocale(language, 'Split Down ↓ Curves', 'Split Abaixo ↓ Curves'),
      commandText: 'split d curves',
      hint: 'Alt+-',
    },
    {
      id: 'cmd-split-d-browse',
      label: pickLocale(language, 'Split Down ↓ Browse', 'Split Abaixo ↓ Browse'),
      commandText: 'split d browse',
      hint: 'hs browse',
    },
    {
      id: 'cmd-split-r-browse',
      label: pickLocale(language, 'Split Right → Browse #2', 'Split Direito → Browse #2'),
      commandText: 'split r browse',
      hint: '2x Browse',
    },
    {
      id: 'cmd-split-r-edit',
      label: pickLocale(language, 'Split Right → Edit', 'Split Direito → Edit'),
      commandText: 'split r edit',
      hint: 'vs edit',
    },
    {
      id: 'cmd-preset-controls-curves',
      label: 'Layout: Effect Controls + Curves',
      commandText: 'preset controls+curves',
      hint: 'EC + Curves',
    },
    {
      id: 'cmd-preset-fx-controls',
      label: 'Layout: Effects + Effect Controls',
      commandText: 'preset effects+controls',
      hint: 'FX + EC',
    },
    {
      id: 'cmd-preset-fx-curves',
      label: 'Layout: Effects + Curves',
      commandText: 'preset effects+curves',
      hint: pickLocale(language, '2 panes', '2 painéis'),
    },
    {
      id: 'cmd-preset-studio',
      label: pickLocale(
        language,
        'Layout: Studio (Browse | Effects / Curves)',
        'Layout: Estúdio (Browse | Effects / Curves)',
      ),
      commandText: 'preset studio',
      hint: pickLocale(language, '3 panes', '3 painéis'),
    },
    {
      id: 'cmd-preset-edit-curves',
      label: 'Layout: Edit + Curves',
      commandText: 'preset edit+curves',
      hint: 'MOGRT',
    },
    {
      id: 'cmd-preset-single',
      label: pickLocale(
        language,
        'Layout: Single Pane (Browse)',
        'Layout: Painel Único (Browse)',
      ),
      commandText: 'preset single',
      hint: pickLocale(language, '1 pane', '1 painel'),
    },
    {
      id: 'cmd-split-etiquette',
      label: pickLocale(
        language,
        'Open Etiquette on right (WAV Leveler)',
        'Abrir Etiquette à direita (Nivelador WAV)',
      ),
      commandText: 'split r etiquette',
      hint: pickLocale(language, 'audio', 'áudio'),
    },
    {
      id: 'cmd-split-folio',
      label: pickLocale(
        language,
        'Open Folio on right (Notes & Timecodes)',
        'Abrir Folio à direita (Notas & Timecodes)',
      ),
      commandText: 'split r folio',
      hint: pickLocale(language, 'notes', 'notas'),
    },
    {
      id: 'cmd-split-plates',
      label: pickLocale(
        language,
        'Open Plates on right (saved effect stacks)',
        'Abrir Plates à direita (pilhas de efeitos salvas)',
      ),
      commandText: 'split r plates',
      hint: pickLocale(language, 'plates', 'plates'),
    },
    {
      id: 'cmd-split-trays',
      label: pickLocale(
        language,
        'Open Trays on right (saved timeline snippets)',
        'Abrir Trays à direita (recortes salvos da timeline)',
      ),
      commandText: 'split r trays',
      hint: pickLocale(language, 'trays', 'trays'),
    },
    {
      id: 'cmd-split-valet',
      label: pickLocale(
        language,
        'Open Valet on right (Tools)',
        'Abrir Valet à direita (Ferramentas)',
      ),
      commandText: 'split r valet',
      hint: pickLocale(language, 'bar', 'barra'),
    },
    {
      id: 'cmd-preset-etq-folio',
      label: 'Layout: Etiquette + Folio',
      commandText: 'preset etiquette+folio',
      hint: pickLocale(language, '2 panes', '2 painéis'),
    },
    {
      id: 'cmd-unstack',
      label: pickLocale(
        language,
        'Unstack active tab to Split',
        'Desacoplar aba ativa para Split',
      ),
      commandText: 'unstack',
      hint: pickLocale(language, 'detach', 'separar'),
    },
    {
      id: 'cmd-zoom',
      label: pickLocale(
        language,
        'Maximize / Restore focused pane',
        'Maximizar / Restaurar painel focado',
      ),
      commandText: 'zoom',
      hint: 'Alt+Z',
    },
    {
      id: 'cmd-swap',
      label: pickLocale(
        language,
        'Swap position with adjacent pane',
        'Trocar posição com painel vizinho',
      ),
      commandText: 'swap',
      hint: pickLocale(language, 'swap', 'inverter'),
    },
    {
      id: 'cmd-close',
      label: pickLocale(language, 'Close focused tab/pane', 'Fechar aba/painel focado'),
      commandText: 'close',
      hint: 'Alt+W',
    },
  ];
}

export const BUILTIN_WORKSPACE_COMMANDS: readonly CommandPaletteSuggestion[] =
  getBuiltinWorkspaceCommands('en');

function parseModuleToken(raw?: string): {
  module: WorkspaceModuleId;
  effectsSubView?: EffectsSubViewMode;
} | null {
  if (!raw) return null;
  const clean = raw.trim().toLowerCase();
  const [modPart, subPart] = clean.split(':');
  let mod: WorkspaceModuleId | null = null;
  if (modPart === 'browse' || modPart === 'b' || modPart === 'midia' || modPart === 'mogrt') {
    mod = 'browse';
  } else if (modPart === 'edit' || modPart === 'e') {
    mod = 'edit';
  } else if (
    modPart === 'controls' ||
    modPart === 'control' ||
    modPart === 'ec' ||
    modPart === 'ctrl' ||
    modPart === 'effectcontrols' ||
    modPart === 'effect-controls' ||
    modPart === 'fxcontrols' ||
    modPart === 'controles'
  ) {
    mod = 'controls';
  } else if (modPart === 'curves' || modPart === 'curve' || modPart === 'c' || modPart === 'curvas') {
    mod = 'curves';
  } else if (modPart === 'effects' || modPart === 'fx' || modPart === 'effect' || modPart === 'efeitos') {
    mod = 'effects';
  } else if (
    modPart === 'etiquette' ||
    modPart === 'etq' ||
    modPart === 'leveler' ||
    modPart === 'nivelador' ||
    modPart === 'audio'
  ) {
    mod = 'etiquette';
  } else if (modPart === 'plates' || modPart === 'plate' || modPart === 'stacks') {
    mod = 'plates';
  } else if (modPart === 'trays' || modPart === 'tray' || modPart === 'bandejas') {
    mod = 'trays';
  } else if (
    modPart === 'folio' ||
    modPart === 'notes' ||
    modPart === 'notas' ||
    modPart === 'md'
  ) {
    mod = 'folio';
  } else if (
    modPart === 'valet' ||
    modPart === 'v' ||
    modPart === 'toolbar' ||
    modPart === 'tools'
  ) {
    mod = 'valet';
  }
  if (!mod) return null;

  if (mod === 'effects' && subPart === 'controls') {
    return { module: 'controls' };
  }
  if (
    mod === 'effects' &&
    (subPart === 'presets' || subPart === 'catalog' || subPart === 'plates')
  ) {
    return { module: mod, effectsSubView: subPart };
  }
  return { module: mod };
}

function parsePresetToken(raw: string): WorkspacePresetId | null {
  const normalized = raw.trim().toLowerCase().replace(/\s+/g, '');
  if (normalized === 'single' || normalized === '1' || normalized === 'browse') {
    return 'single';
  }
  if (
    normalized === 'controls+curves' ||
    normalized === 'controls-curves' ||
    normalized === 'ec+curves' ||
    normalized === 'effectcontrols+curves' ||
    normalized === 'curves'
  ) {
    return 'controls-curves';
  }
  if (
    normalized === 'effects+controls' ||
    normalized === 'effects-controls' ||
    normalized === 'fx+controls' ||
    normalized === 'fx+ec'
  ) {
    return 'effects-controls';
  }
  if (
    normalized === 'effects+curves' ||
    normalized === 'effects-curves' ||
    normalized === 'fx+curves' ||
    normalized === 'fx'
  ) {
    return 'effects-curves';
  }
  if (normalized === 'edit+curves' || normalized === 'edit-curves' || normalized === 'mogrt') {
    return 'edit-curves';
  }
  if (normalized === 'etiquette+folio' || normalized === 'etiquette-folio' || normalized === 'folio') {
    return 'etiquette-folio';
  }
  if (normalized === 'studio' || normalized === '3' || normalized === 'completo') {
    return 'studio';
  }
  return null;
}

/**
 * Parses tmux / vim / VS Code inspired workspace tiling commands into structured actions.
 */
export function parseWorkspaceCommand(rawInput: string): WorkspaceCommand | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;
  const stripped = trimmed.startsWith(':') || trimmed.startsWith('/') ? trimmed.slice(1).trim() : trimmed;
  if (!stripped) return null;

  const parts = stripped.split(/\s+/);
  const head = parts[0].toLowerCase();

  if (head === 'vs' || head === 'vsplit') {
    const target = parseModuleToken(parts[1]);
    if (parts[1] && !target) return null;
    return {
      type: 'split',
      direction: 'horizontal',
      placement: 'after',
      ...(target?.module ? { module: target.module } : {}),
      ...(target?.effectsSubView ? { effectsSubView: target.effectsSubView } : {}),
    };
  }

  if (head === 'hs' || head === 'hsplit') {
    const target = parseModuleToken(parts[1]);
    if (parts[1] && !target) return null;
    return {
      type: 'split',
      direction: 'vertical',
      placement: 'after',
      ...(target?.module ? { module: target.module } : {}),
      ...(target?.effectsSubView ? { effectsSubView: target.effectsSubView } : {}),
    };
  }

  if (head === 'split' || head === 'sp') {
    const dirArg = parts[1]?.toLowerCase();
    let direction: SplitDirection = 'horizontal';
    let placement: 'before' | 'after' = 'after';
    let modIdx = 2;

    if (dirArg === 'r' || dirArg === 'right' || dirArg === 'dir' || dirArg === 'v') {
      direction = 'horizontal';
      placement = 'after';
    } else if (dirArg === 'l' || dirArg === 'left' || dirArg === 'esq') {
      direction = 'horizontal';
      placement = 'before';
    } else if (dirArg === 'd' || dirArg === 'down' || dirArg === 'bottom' || dirArg === 'h' || dirArg === 'baixo') {
      direction = 'vertical';
      placement = 'after';
    } else if (dirArg === 'u' || dirArg === 'up' || dirArg === 'top' || dirArg === 'cima') {
      direction = 'vertical';
      placement = 'before';
    } else {
      modIdx = 1;
    }

    if (dirArg === 'auto') {
      const target = parseModuleToken(parts[modIdx]);
      if (parts[modIdx] && !target) return null;
      return {
        type: 'split-auto',
        ...(target?.module ? { module: target.module } : {}),
        ...(target?.effectsSubView ? { effectsSubView: target.effectsSubView } : {}),
      };
    }

    const target = parseModuleToken(parts[modIdx]);
    if (parts[modIdx] && !target) return null;
    return {
      type: 'split',
      direction,
      placement,
      ...(target?.module ? { module: target.module } : {}),
      ...(target?.effectsSubView ? { effectsSubView: target.effectsSubView } : {}),
    };
  }

  if (head === 'auto' || head === 'tile' || head === 'bsp') {
    const target = parseModuleToken(parts[1]);
    if (parts[1] && !target) return null;
    return {
      type: 'split-auto',
      ...(target?.module ? { module: target.module } : {}),
      ...(target?.effectsSubView ? { effectsSubView: target.effectsSubView } : {}),
    };
  }

  if (head === 'rotate' || head === 'rot' || head === 'flip') {
    return { type: 'rotate-split' };
  }

  if (head === 'open' || head === 'tab' || head === 'new') {
    const target = parseModuleToken(parts[1]);
    if (!target) return null;
    return {
      type: 'open-tab',
      module: target.module,
      ...(target.effectsSubView ? { effectsSubView: target.effectsSubView } : {}),
    };
  }

  if (head === 'unstack' || head === 'detach' || head === 'separar') {
    return { type: 'unstack' };
  }

  if (head === 'zoom' || head === 'max' || head === 'maximize') {
    return { type: 'toggle-zoom' };
  }

  if (head === 'close' || head === 'q' || head === 'fechar') {
    return { type: 'close-tab' };
  }

  if (head === 'swap' || head === 'inverter') {
    const dir = parts[1]?.toLowerCase();
    if (dir === 'left' || dir === 'right' || dir === 'up' || dir === 'down') {
      return { type: 'swap-dir', direction: dir };
    }
    return { type: 'swap-adjacent' };
  }

  if (head === 'resize') {
    const dir = parts[1]?.toLowerCase();
    if (dir === 'left' || dir === 'right' || dir === 'up' || dir === 'down') {
      return { type: 'resize-dir', direction: dir };
    }
    return null;
  }

  if (head === 'left' || head === 'right' || head === 'up' || head === 'down') {
    return { type: 'focus-dir', direction: head };
  }

  if (head === 'next') {
    return { type: 'cycle-focus', delta: 1 };
  }

  if (head === 'prev') {
    return { type: 'cycle-focus', delta: -1 };
  }

  if (head === 'preset' || head === 'layout') {
    const rest = parts.slice(1).join(' ');
    const presetId = parsePresetToken(rest);
    return presetId ? { type: 'apply-preset', presetId } : null;
  }

  if (head === 'save' || head === 'salvar') {
    const name = parts.slice(1).join(' ').trim();
    return name ? { type: 'save-preset', name } : null;
  }

  return null;
}
