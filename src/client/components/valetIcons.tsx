import React from 'react';
import {
  Activity,
  AlignStartVertical,
  Archive,
  Bookmark,
  Camera,
  ClipboardPaste,
  Crosshair,
  Film,
  FlipHorizontal,
  FolderKanban,
  Layers,
  Maximize2,
  Package,
  Play,
  Plus,
  Scissors,
  Sparkles,
  Square,
  Type,
  Wand2,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { ValetButtonSlot, ValetToolId } from '../../shared/types';

export interface ValetToolMeta {
  id: ValetToolId;
  label: string;
  badge: string;
  icon: string;
  description: string;
}

export const VALET_TOOLS_META: readonly ValetToolMeta[] = [
  {
    id: 'new-seq',
    label: 'Nova Sequência',
    badge: 'SEQ',
    icon: 'Film',
    description: 'Cria sequência pelo clipe selecionado (Alt: 1080p vertical)',
  },
  {
    id: 'adj-layer',
    label: 'Camada de Ajuste',
    badge: 'ADJ',
    icon: 'Layers',
    description: 'Cria Camada de Ajuste acima da seleção ou na agulha',
  },
  {
    id: 'solid',
    label: 'Sólido de Cor',
    badge: 'SOL',
    icon: 'Square',
    description: 'Cria Color Matte / Sólido sintético com cor escolhida',
  },
  {
    id: 'text-mogrt',
    label: 'MOGRT de Texto',
    badge: 'TXT',
    icon: 'Type',
    description: 'Insere seu MOGRT de texto padrão acima da seleção',
  },
  {
    id: 'nest',
    label: 'Aninhar Seleção (Nest)',
    badge: 'NEST',
    icon: 'FolderKanban',
    description: 'Agrupa os clipes selecionados em uma Nested Sequence',
  },
  {
    id: 'freeze-frame',
    label: 'Congelar Frame',
    badge: 'FRZ',
    icon: 'Camera',
    description: 'Insere frame congelado (Alt: até o fim do clipe; Shift: copia PNG)',
  },
  {
    id: 'paste-image',
    label: 'Colar Imagem da Área',
    badge: 'PASTE',
    icon: 'ClipboardPaste',
    description: 'Cola imagem PNG do Clipboard direto na timeline',
  },
  {
    id: 'flip',
    label: 'Espelhar (Flip)',
    badge: 'FLIP',
    icon: 'FlipHorizontal',
    description: 'Espelha horizontalmente (Alt: espelha verticalmente)',
  },
  {
    id: 'remove-ease',
    label: 'Remover Curvas / Linear',
    badge: 'LIN',
    icon: 'Activity',
    description: 'Converte keyframes dos clipes selecionados para interpolação linear',
  },
  {
    id: 'fill-frame',
    label: 'Preencher Quadro (Cover)',
    badge: 'FILL',
    icon: 'Maximize2',
    description: 'Escala o clipe para preencher toda a proporção da sequência',
  },
  {
    id: 'close-gaps',
    label: 'Fechar Lacunas (Gaps)',
    badge: 'GAP',
    icon: 'Scissors',
    description: 'Remove espaços vazios entre os clipes selecionados',
  },
  {
    id: 'marker',
    label: 'Adicionar Marcador',
    badge: 'MK',
    icon: 'Bookmark',
    description: 'Adiciona marcador na sequência (Alt: marcador no clipe)',
  },
  {
    id: 'anchor-center',
    label: 'Centralizar Ponto Âncora',
    badge: 'ANC',
    icon: 'Crosshair',
    description: 'Move Anchor Point compensando Posição sem deslocar o quadro',
  },
  {
    id: 'stagger-clips',
    label: 'Escalonar Clipes (Stagger)',
    badge: 'STAG',
    icon: 'AlignStartVertical',
    description: 'Cria escadinha de entrada entre os clipes selecionados',
  },
];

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

export function getValetSlotTitle(slot: ValetButtonSlot): string {
  const base = slot.label?.trim();
  if (base) return base;
  if (slot.action.kind === 'tool') {
    const toolId = slot.action.toolId;
    const tool = VALET_TOOLS_META.find((t) => t.id === toolId);
    return tool?.label ?? toolId;
  }
  if (slot.action.kind === 'effect') return slot.action.effectName;
  if (slot.action.kind === 'prfpset') return slot.action.presetName;
  if (slot.action.kind === 'plate') return 'Plate';
  if (slot.action.kind === 'mogrt') return 'MOGRT';
  return 'Tray';
}
