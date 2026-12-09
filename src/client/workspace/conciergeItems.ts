import type { ConciergeSearchableInput } from '../../shared/conciergeSearch';
import { isTransitionPresetWithParams } from '../../shared/effectsUtils';
import { normalizeAlbertLanguage, pickLocale } from '../../shared/i18n';
import type {
  AlbertLanguage,
  EffectStackPreset,
  InstalledEffectCategory,
  InstalledEffectsCatalog,
  TrayItem,
  ValetProfile,
  ValetSlotAction,
  ValetToolId,
} from '../../shared/types';
import { VALET_TOOLS_META } from '../components/valetIcons';
import { getBuiltinWorkspaceCommands } from './workspaceCommands';
import type { WorkspaceModuleId } from './workspaceTree';

export type ConciergeCandidateMeta =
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
      itemKind: 'valet';
      action: ValetSlotAction;
      slotLabel: string;
      subtitle: string;
    }
  | {
      itemKind: 'tray';
      tray: TrayItem;
      subtitle: string;
    }
  | {
      itemKind: 'command';
      commandText: string;
      customPresetId?: string;
      hint: string;
    };

export interface BuildConciergeCandidatesInput {
  language?: AlbertLanguage;
  effectsCatalog: InstalledEffectsCatalog;
  albertEffectPresets: EffectStackPreset[];
  premiereEffectPresets: EffectStackPreset[];
  workspacePresets: Array<{ id: string; name: string }>;
  valetProfiles: ValetProfile[];
  activeValetProfileId: string;
  traysItems: TrayItem[];
  traysScope: 'general' | 'project';
  /** Panels that are switched off: their workspace commands are not offered. */
  disabledModules?: ReadonlySet<WorkspaceModuleId>;
}

const TOOL_ENGLISH_LABELS: Record<ValetToolId, string> = {
  'new-seq': 'New Sequence',
  'adj-layer': 'Adjustment Layer',
  solid: 'Color Matte',
  'text-mogrt': 'Text MOGRT',
  nest: 'Nest Selection',
  'freeze-frame': 'Freeze Frame',
  'paste-image': 'Paste Clipboard Image',
  flip: 'Flip',
  'remove-ease': 'Remove Ease / Linear',
  'fill-frame': 'Fill Frame (Cover)',
  'close-gaps': 'Close Gaps',
  marker: 'Add Marker',
  'anchor-center': 'Center Anchor Point',
  'stagger-clips': 'Stagger Clips',
};

const TOOL_ENGLISH_ALIASES: Record<ValetToolId, string> = {
  'new-seq': 'New Sequence from Clip',
  'adj-layer': 'Adjustment Layer',
  solid: 'Color Matte Solid',
  'text-mogrt': 'Text Title MOGRT',
  nest: 'Nest Selection Sequence',
  'freeze-frame': 'Freeze Frame Hold Clipboard',
  'paste-image': 'Paste Clipboard Image PNG',
  flip: 'Horizontal Vertical Flip',
  'remove-ease': 'Remove Ease Linear Keyframes',
  'fill-frame': 'Fill Frame Scale Fit Cover',
  'close-gaps': 'Close Gaps Ripple Delete',
  marker: 'Add Timeline Sequence Clip Marker',
  'anchor-center': 'Center Anchor Point',
  'stagger-clips': 'Stagger Step Waterfall Clips',
};

export function buildConciergeCandidates(
  input: BuildConciergeCandidatesInput,
): ConciergeSearchableInput<ConciergeCandidateMeta>[] {
  const raw: ConciergeSearchableInput<ConciergeCandidateMeta>[] = [];
  const {
    language,
    effectsCatalog,
    albertEffectPresets,
    premiereEffectPresets,
    workspacePresets,
    valetProfiles,
    activeValetProfileId,
    traysItems,
    traysScope,
  } = input;
  const lang = normalizeAlbertLanguage(language);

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
        subtitle: pickLocale(lang, 'Video Effect', 'Efeito de Vídeo'),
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
        subtitle: pickLocale(lang, 'Audio Effect', 'Efeito de Áudio'),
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
        subtitle: pickLocale(lang, 'Video Transition', 'Transição de Vídeo'),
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
        subtitle: pickLocale(lang, 'Audio Transition', 'Transição de Áudio'),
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
        subtitle: pickLocale(
          lang,
          `Plate · ${p.components.length} effect(s)`,
          `Plate · ${p.components.length} efeito(s)`,
        ),
      },
    });
  }
  for (const p of premiereEffectPresets) {
    const baseSubtitle = p.folderPath ? `Preset · ${p.folderPath}` : '.prfpset';
    const trWarnSuffix = isTransitionPresetWithParams(p)
      ? pickLocale(lang, ' · Default transition only', ' · Só transição padrão')
      : '';
    raw.push({
      id: `preset:${p.id}`,
      name: p.name,
      extra: `Premiere Preset ${p.folderPath} ${p.components.map((c) => c.displayName).join(' ')}`,
      category: 'prfpset',
      meta: {
        itemKind: 'preset',
        preset: p,
        subtitle: `${baseSubtitle}${trWarnSuffix}`,
      },
    });
  }

  const seenToolIds = new Set<ValetToolId>();
  const activeProfile =
    valetProfiles.find((p) => p.id === activeValetProfileId) ?? valetProfiles[0] ?? null;

  if (activeProfile) {
    for (const btn of activeProfile.buttons) {
      const label = btn.normal.label?.trim() || btn.normal.iconValue;
      const isSimpleTool =
        btn.normal.action.kind === 'tool' &&
        (!btn.normal.action.variant || btn.normal.action.variant === 'default');
      if (isSimpleTool && btn.normal.action.kind === 'tool') {
        seenToolIds.add(btn.normal.action.toolId);
      }
      const toolAlias =
        btn.normal.action.kind === 'tool' ? TOOL_ENGLISH_ALIASES[btn.normal.action.toolId] ?? '' : '';
      raw.push({
        id: `valetBtn:${activeProfile.id}:${btn.id}`,
        name: toolAlias ? `${label} (${toolAlias})` : label,
        extra: `Valet Perfil ${activeProfile.name} ${btn.normal.iconValue} ${toolAlias}`,
        category: 'valet',
        meta: {
          itemKind: 'valet',
          action: btn.normal.action,
          slotLabel: label,
          subtitle: `Valet · ${activeProfile.name}`,
        },
      });
    }
  }

  for (const tool of VALET_TOOLS_META) {
    if (seenToolIds.has(tool.id)) continue;
    const enAlias = TOOL_ENGLISH_ALIASES[tool.id] ?? '';
    const displayLabel = pickLocale(lang, TOOL_ENGLISH_LABELS[tool.id] ?? tool.label, tool.label);
    raw.push({
      id: `valetTool:${tool.id}`,
      name:
        lang === 'pt-BR' && enAlias
          ? `${displayLabel} (${enAlias})`
          : enAlias && enAlias !== displayLabel
            ? `${displayLabel} (${enAlias})`
            : displayLabel,
      extra: `Valet ${tool.id} ${tool.badge} ${tool.label} ${tool.description} ${enAlias}`,
      category: 'valet',
      meta: {
        itemKind: 'valet',
        action: { kind: 'tool', toolId: tool.id },
        slotLabel: displayLabel,
        subtitle: pickLocale(lang, 'Valet · Quick Tool', 'Valet · Ferramenta rápida'),
      },
    });
  }

  for (const tray of traysItems) {
    raw.push({
      id: `tray:${tray.id}`,
      name: tray.name,
      extra: `Tray Bandeja ${tray.folder} ${tray.clips.map((c) => c.clipName).join(' ')}`,
      category: 'tray',
      baseBoost: 10,
      meta: {
        itemKind: 'tray',
        tray,
        subtitle: pickLocale(
          lang,
          `Tray (${traysScope === 'project' ? 'Project' : 'General'}) · ${tray.clips.length} clip(s)`,
          `Tray (${traysScope === 'project' ? 'Projeto' : 'Geral'}) · ${tray.clips.length} clipe(s)`,
        ),
      },
    });
  }

  for (const cmd of getBuiltinWorkspaceCommands(lang, input.disabledModules)) {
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
      name: pickLocale(lang, `Saved Layout: ${p.name}`, `Layout Salvo: ${p.name}`),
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

  return raw;
}
