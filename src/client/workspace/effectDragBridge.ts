import { pickLocale } from '../../shared/i18n';
import type {
  AlbertLanguage,
  EffectPresetComponentSnapshot,
  EffectStackPreset,
  InstalledEffectCategory,
} from '../../shared/types';

export const ALBERT_EFFECT_DND_MIME = 'application/x-albert-effect';

export interface EffectDragPayload {
  payloadKind: 'catalog' | 'preset';
  label: string;
  hasVideo: boolean;
  hasAudio: boolean;
  effects?: Array<{ effectName: string; effectKind: InstalledEffectCategory }>;
  components?: EffectPresetComponentSnapshot[];
  presets?: EffectStackPreset[];
}

interface ActiveInternalDragState {
  payload: EffectDragPayload;
  droppedInsideAlbert: boolean;
}

let activeInternalDrag: ActiveInternalDragState | null = null;

export function setActiveInternalEffectDrag(payload: EffectDragPayload | null): void {
  activeInternalDrag = payload ? { payload, droppedInsideAlbert: false } : null;
}

export function getActiveInternalEffectDrag(): ActiveInternalDragState | null {
  return activeInternalDrag;
}

export function markInternalEffectDragDropped(): EffectDragPayload | null {
  if (!activeInternalDrag) return null;
  activeInternalDrag.droppedInsideAlbert = true;
  return activeInternalDrag.payload;
}

export function clearInternalEffectDrag(): void {
  activeInternalDrag = null;
}

export function hasEffectDragInDataTransfer(dt: DataTransfer | null | undefined): boolean {
  if (activeInternalDrag !== null) return true;
  if (!dt || !dt.types) return false;
  try {
    return Array.from(dt.types).includes(ALBERT_EFFECT_DND_MIME);
  } catch {
    return false;
  }
}

export function extractEffectDragPayload(dt: DataTransfer | null | undefined): EffectDragPayload | null {
  if (dt && typeof dt.getData === 'function') {
    try {
      const raw = dt.getData(ALBERT_EFFECT_DND_MIME);
      if (raw) {
        const parsed = JSON.parse(raw) as EffectDragPayload;
        if (parsed && (parsed.payloadKind === 'catalog' || parsed.payloadKind === 'preset')) {
          return parsed;
        }
      }
    } catch {
      // Fall through to in-memory active drag payload
    }
  }
  return activeInternalDrag?.payload ?? null;
}

export function attachEffectDragToDataTransfer(
  dt: DataTransfer | null | undefined,
  payload: EffectDragPayload,
  bricksPath: string | null,
  dragGhostEl: HTMLElement | null,
): void {
  setActiveInternalEffectDrag(payload);
  if (dt && typeof dt.setData === 'function') {
    try {
      dt.setData(
        ALBERT_EFFECT_DND_MIME,
        JSON.stringify({
          payloadKind: payload.payloadKind,
          label: payload.label,
          hasVideo: payload.hasVideo,
          hasAudio: payload.hasAudio,
          effects: payload.effects,
          components: payload.components,
        }),
      );
    } catch {
      // Ignore MIME write quirks
    }
    dt.effectAllowed = 'copy';
    dt.dropEffect = 'copy';
    if (bricksPath) {
      dt.setData('com.adobe.cep.dnd.file.0', bricksPath);
    }
  }
  if (dragGhostEl && dt && typeof dt.setDragImage === 'function') {
    dragGhostEl.textContent = payload.label;
    dt.setDragImage(dragGhostEl, 10, 10);
  }
}

/** The drag payload for one or more saved presets/plates. */
export function buildPresetDragPayload(presets: EffectStackPreset[], lang?: AlbertLanguage): EffectDragPayload {
  const components = presets.flatMap((p) => p.components);
  const hasAudio = components.some((c) => c.mediaType === 'audio');
  const hasVideo = components.some((c) => c.mediaType !== 'audio') || !hasAudio;
  return {
    payloadKind: 'preset',
    label:
      presets.length === 1
        ? presets[0].name
        : pickLocale(lang, `${presets.length} presets`, `${presets.length} presets`),
    hasVideo,
    hasAudio,
    components,
    presets,
  };
}
