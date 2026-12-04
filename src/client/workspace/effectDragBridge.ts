import type {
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
