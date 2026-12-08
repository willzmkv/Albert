import React from 'react';
import {
  Activity,
  AlignStartVertical,
  Archive,
  ArrowLeftRight,
  Bookmark,
  BookmarkPlus,
  Box,
  Camera,
  Clapperboard,
  ClipboardPaste,
  Crosshair,
  Film,
  FlipHorizontal,
  FlipHorizontal2,
  FlipVertical2,
  FoldHorizontal,
  FolderKanban,
  Layers,
  Maximize2,
  Package,
  Play,
  Plus,
  PlusSquare,
  Scan,
  Scissors,
  Snowflake,
  Sparkles,
  Spline,
  Square,
  Type,
  Wand2,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { AlbertLanguage, ValetButtonSlot, ValetToolId } from '../../shared/types';
import { pickLocale } from '../../shared/i18n';

export interface ValetToolMeta {
  id: ValetToolId;
  label: string;
  labelEn: string;
  badge: string;
  icon: string;
  description: string;
  descriptionEn: string;
}

export const VALET_TOOLS_META: readonly ValetToolMeta[] = [
  {
    id: 'new-seq',
    label: 'Nova Sequência',
    labelEn: 'New Sequence',
    badge: 'SEQ',
    icon: 'Film',
    description: 'Cria sequência pelo clipe selecionado (Alt: 1080p vertical)',
    descriptionEn: 'Creates sequence from selected clip (Alt: 1080p vertical)',
  },
  {
    id: 'adj-layer',
    label: 'Camada de Ajuste',
    labelEn: 'Adjustment Layer',
    badge: 'ADJ',
    icon: 'Layers',
    description: 'Cria Camada de Ajuste acima da seleção ou na agulha',
    descriptionEn: 'Creates an Adjustment Layer above selection or at playhead',
  },
  {
    id: 'solid',
    label: 'Sólido de Cor',
    labelEn: 'Color Solid',
    badge: 'SOL',
    icon: 'Square',
    description: 'Cria Color Matte / Sólido sintético com cor escolhida',
    descriptionEn: 'Creates a synthetic Color Matte / Solid with chosen color',
  },
  {
    id: 'text-mogrt',
    label: 'MOGRT de Texto',
    labelEn: 'Text MOGRT',
    badge: 'TXT',
    icon: 'Type',
    description: 'Insere seu MOGRT de texto padrão acima da seleção',
    descriptionEn: 'Inserts your default text MOGRT above selection',
  },
  {
    id: 'nest',
    label: 'Aninhar Seleção (Nest)',
    labelEn: 'Nest Selection',
    badge: 'NEST',
    icon: 'FolderKanban',
    description: 'Agrupa os clipes selecionados em uma Nested Sequence',
    descriptionEn: 'Groups selected clips into a Nested Sequence',
  },
  {
    id: 'freeze-frame',
    label: 'Congelar Frame',
    labelEn: 'Freeze Frame',
    badge: 'FRZ',
    icon: 'Camera',
    description: 'Insere frame congelado (Alt: até o fim do clipe; Shift: copia PNG)',
    descriptionEn: 'Inserts freeze frame (Alt: to clip end; Shift: copy PNG)',
  },
  {
    id: 'paste-image',
    label: 'Colar Imagem da Área',
    labelEn: 'Paste Clipboard Image',
    badge: 'PASTE',
    icon: 'ClipboardPaste',
    description: 'Cola imagem PNG do Clipboard direto na timeline',
    descriptionEn: 'Pastes PNG image from clipboard directly onto the timeline',
  },
  {
    id: 'flip',
    label: 'Espelhar (Flip)',
    labelEn: 'Flip',
    badge: 'FLIP',
    icon: 'FlipHorizontal',
    description: 'Espelha horizontalmente (Alt: espelha verticalmente)',
    descriptionEn: 'Flips horizontally (Alt: flips vertically)',
  },
  {
    id: 'remove-ease',
    label: 'Remover Curvas / Linear',
    labelEn: 'Remove Ease / Linear',
    badge: 'LIN',
    icon: 'Activity',
    description: 'Converte keyframes dos clipes selecionados para interpolação linear',
    descriptionEn: 'Converts keyframes on selected clips to linear interpolation',
  },
  {
    id: 'fill-frame',
    label: 'Preencher Quadro (Cover)',
    labelEn: 'Fill Frame (Cover)',
    badge: 'FILL',
    icon: 'Maximize2',
    description: 'Escala o clipe para preencher toda a proporção da sequência',
    descriptionEn: 'Scales clip to fill the full sequence frame',
  },
  {
    id: 'close-gaps',
    label: 'Fechar Lacunas (Gaps)',
    labelEn: 'Close Gaps',
    badge: 'GAP',
    icon: 'Scissors',
    description: 'Remove espaços vazios entre os clipes selecionados',
    descriptionEn: 'Removes empty gaps between selected clips',
  },
  {
    id: 'marker',
    label: 'Adicionar Marcador',
    labelEn: 'Add Marker',
    badge: 'MK',
    icon: 'Bookmark',
    description: 'Adiciona marcador na sequência (Alt: marcador no clipe)',
    descriptionEn: 'Adds a sequence marker (Alt: clip marker)',
  },
  {
    id: 'anchor-center',
    label: 'Centralizar Ponto Âncora',
    labelEn: 'Center Anchor Point',
    badge: 'ANC',
    icon: 'Crosshair',
    description: 'Move Anchor Point compensando Posição sem deslocar o quadro',
    descriptionEn: 'Centers Anchor Point while compensating Position without shifting frame',
  },
  {
    id: 'stagger-clips',
    label: 'Escalonar Clipes (Stagger)',
    labelEn: 'Stagger Clips',
    badge: 'STAG',
    icon: 'AlignStartVertical',
    description: 'Cria escadinha de entrada entre os clipes selecionados',
    descriptionEn: 'Staggers in-points across selected clips',
  },
];

export function getValetToolsMeta(language?: AlbertLanguage): Array<{
  id: ValetToolId;
  label: string;
  badge: string;
  icon: string;
  description: string;
}> {
  return VALET_TOOLS_META.map((t) => ({
    id: t.id,
    label: pickLocale(language, t.labelEn, t.label),
    badge: t.badge,
    icon: t.icon,
    description: pickLocale(language, t.descriptionEn, t.description),
  }));
}

export const VALET_LUCIDE_ICON_MAP: Record<string, LucideIcon> = {
  Layers,
  Square,
  Type,
  Film,
  FolderKanban,
  Camera,
  ClipboardPaste,
  FlipHorizontal,
  Activity,
  Maximize2,
  Scissors,
  Bookmark,
  Crosshair,
  AlignStartVertical,
  Sparkles,
  Wand2,
  Package,
  Archive,
  Play,
  Plus,
  Wrench,
  // Icons used by the default Valet profile (valetStore.createDefaultValetProfiles).
  ArrowLeftRight,
  BookmarkPlus,
  Box,
  Clapperboard,
  FlipHorizontal2,
  FlipVertical2,
  FoldHorizontal,
  PlusSquare,
  Scan,
  Snowflake,
  Spline,
};

export const VALET_LUCIDE_ICON_NAMES = Object.keys(VALET_LUCIDE_ICON_MAP);

export function renderValetSlotVisual(slot: ValetButtonSlot, size = 15): React.ReactNode {
  if (slot.iconType === 'badge') {
    const text = (slot.iconValue || slot.label || 'FX').trim().slice(0, 5).toUpperCase();
    return <span className="valet-slot-sigla">{text}</span>;
  }
  const IconComp = VALET_LUCIDE_ICON_MAP[slot.iconValue] ?? Sparkles;
  return <IconComp size={size} />;
}

export function getValetSlotTitle(
  slot: ValetButtonSlot,
  language?: AlbertLanguage,
): string {
  const base = slot.label?.trim();
  if (base) return base;
  if (slot.action.kind === 'tool') {
    const toolId = slot.action.toolId;
    const tool = VALET_TOOLS_META.find((t) => t.id === toolId);
    return tool ? pickLocale(language, tool.labelEn, tool.label) : toolId;
  }
  if (slot.action.kind === 'effect') return slot.action.effectName;
  if (slot.action.kind === 'prfpset') return slot.action.presetName;
  if (slot.action.kind === 'plate') return 'Plate';
  if (slot.action.kind === 'mogrt') return 'MOGRT';
  return 'Tray';
}
