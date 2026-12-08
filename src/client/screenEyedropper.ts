import { normalizeHexColor } from '../shared/colorUtils';
import {
  isNativeScreenPickerAvailable,
  pickScreenColorNative,
  type NativePickResult,
} from '../node/screenPicker';

interface EyeDropperLike {
  open(options?: { signal?: AbortSignal }): Promise<{ sRGBHex: string }>;
}

type EyeDropperCtor = new () => EyeDropperLike;

export type ScreenPickResult =
  | { status: 'picked'; hex: string }
  | { status: 'cancelled' }
  | { status: 'unsupported' }
  | { status: 'timeout' }
  | { status: 'failed'; error: string };

const DEFAULT_TIMEOUT_MS = 60_000;
/**
 * CEF exposes `window.EyeDropper`, but `open()` rejects as "canceled" within a few milliseconds without showing
 * anything. A person cannot cancel that fast, so an AbortError we did not cause inside this window means the
 * picker is not implemented by the host.
 */
const INSTANT_CANCEL_MS = 300;

function getCtor(win: unknown): EyeDropperCtor | null {
  const ctor = (win as { EyeDropper?: unknown } | undefined)?.EyeDropper;
  return typeof ctor === 'function' ? (ctor as EyeDropperCtor) : null;
}

function currentWindow(): unknown {
  return typeof window === 'undefined' ? undefined : window;
}

/** True when some way of picking a color from the screen exists (native helper or the browser API). */
export function isScreenEyedropperSupported(win: unknown = currentWindow()): boolean {
  if (getCtor(win) !== null) return true;
  return win !== undefined && win === currentWindow() && isNativeScreenPickerAvailable();
}

type NativePicker = (options: { timeoutMs?: number }) => Promise<NativePickResult>;

/**
 * Lets the user click any pixel on screen (the Program Monitor, the timeline, other panels). The click is
 * swallowed by the picker, so nothing underneath receives it. Esc or right click cancels; an unanswered picker
 * gives up after `timeoutMs` so the panel never waits forever.
 *
 * Order: the native Windows helper first, then the browser EyeDropper. Anything that is not an answer from the
 * user (unsupported/failed) falls through so the caller can offer the video-frame picker instead.
 */
export async function pickScreenColor(
  options: { timeoutMs?: number; win?: unknown; native?: NativePicker | null } = {},
): Promise<ScreenPickResult> {
  const win = 'win' in options ? options.win : currentWindow();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const native: NativePicker | null =
    'native' in options
      ? (options.native ?? null)
      : win !== undefined && win === currentWindow() && isNativeScreenPickerAvailable()
        ? pickScreenColorNative
        : null;

  let nativeError: string | null = null;
  if (native) {
    const res = await native({ timeoutMs });
    if (res.status === 'picked') {
      const hex = normalizeHexColor(res.hex);
      if (hex) return { status: 'picked', hex };
      nativeError = 'Invalid color returned by the native picker';
    } else if (res.status === 'cancelled' || res.status === 'timeout') {
      return res;
    } else if (res.status === 'failed') {
      nativeError = res.error;
    }
  }

  const Ctor = getCtor(win);
  if (!Ctor) return nativeError ? { status: 'failed', error: nativeError } : { status: 'unsupported' };

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const startedAt = Date.now();

  try {
    const result = await new Ctor().open({ signal: controller.signal });
    const hex = normalizeHexColor(result?.sRGBHex);
    return hex ? { status: 'picked', hex } : { status: 'failed', error: 'Invalid color returned by the picker' };
  } catch (err) {
    if (timedOut) return { status: 'timeout' };
    const name = (err as { name?: string } | null)?.name;
    if (name === 'AbortError') {
      if (Date.now() - startedAt < INSTANT_CANCEL_MS) {
        return { status: 'failed', error: 'EyeDropper closed immediately: not implemented by this host' };
      }
      return { status: 'cancelled' };
    }
    return { status: 'failed', error: err instanceof Error ? `${err.name}: ${err.message}` : String(err) };
  } finally {
    clearTimeout(timer);
  }
}
