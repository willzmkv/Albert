export interface ScrubRange {
  min?: number;
  max?: number;
  step: number;
}

/** Pixels the pointer must travel before a press on a value turns from "click to type" into "drag to scrub". */
export const SCRUB_DEAD_ZONE_PX = 3;

export function clampToRange(value: number, { min, max }: Pick<ScrubRange, 'min' | 'max'>): number {
  let v = value;
  if (typeof min === 'number' && v < min) v = min;
  if (typeof max === 'number' && v > max) v = max;
  return v;
}

/** Rounds to the step's decimals so repeated scrubs never accumulate 0.30000000000000004 style noise. */
export function roundToStep(value: number, step: number): number {
  const decimals = Math.min(6, Math.max(0, Math.ceil(-Math.log10(step > 0 ? step : 1))));
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
}

/**
 * Value after dragging `dx` pixels from `start`: one `step` per pixel, a tenth of that with Shift for fine
 * control and ten times with Ctrl/Cmd, like Premiere's own scrubbable numbers.
 */
export function scrubbedValue(
  start: number,
  dx: number,
  range: ScrubRange,
  modifiers: { fine?: boolean; coarse?: boolean } = {},
): number {
  const factor = modifiers.fine ? 0.1 : modifiers.coarse ? 10 : 1;
  return clampToRange(roundToStep(start + dx * range.step * factor, range.step * (modifiers.fine ? 0.1 : 1)), range);
}

/** Keyboard nudge from what is on screen (not a stale prop): one step, ten with Shift, rounded and clamped. */
export function steppedValue(current: number, direction: 1 | -1, range: ScrubRange, shift = false): number {
  return clampToRange(roundToStep(current + direction * range.step * (shift ? 10 : 1), range.step), range);
}

/** Parses what the user typed, accepting a decimal comma ("1,5"). Returns null when it is not a number. */
export function parseTypedNumber(text: string): number | null {
  const cleaned = text.trim().replace(/\s+/g, '').replace(',', '.');
  if (cleaned === '' || !/^[-+]?(\d+\.?\d*|\.\d+)$/.test(cleaned)) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

export function formatScrubValue(value: number, step: number): string {
  const decimals = Math.min(4, Math.max(0, Math.ceil(-Math.log10(step > 0 ? step : 1))));
  return Number.isFinite(value) ? String(Number(value.toFixed(decimals))) : '';
}
