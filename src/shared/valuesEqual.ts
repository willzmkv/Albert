/**
 * Structural equality for parameter values (numbers, arrays, text/color objects).
 * Numbers compare with a tiny tolerance, and an object key missing on either side is ignored: the host reports
 * more fields for a live value than for the template default, and that must not make "Reset" look necessary.
 */
export function valuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-6;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => valuesEqual(item, b[index]));
  }
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const left = a as Record<string, unknown>;
    const right = b as Record<string, unknown>;
    const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
    for (const key of keys) {
      if (left[key] === undefined || right[key] === undefined) continue;
      if (!valuesEqual(left[key], right[key])) return false;
    }
    return true;
  }
  return false;
}
