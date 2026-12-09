import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isScreenEyedropperSupported, pickScreenColor } from '../src/client/screenEyedropper';
import {
  buildScreenPickerScript,
  parseScreenPickerOutput,
  type NativePickResult,
} from '../src/node/screenPicker';

const abortError = () => Object.assign(new Error('aborted'), { name: 'AbortError' });

function fakeWin(open: (opts?: { signal?: AbortSignal }) => Promise<{ sRGBHex: string }>) {
  return {
    EyeDropper: class {
      open(opts?: { signal?: AbortSignal }) {
        return open(opts);
      }
    },
  };
}

/** An EyeDropper that stays open for `afterMs` and then rejects the way a user pressing Esc would. */
const cancelledAfter = (afterMs: number) =>
  fakeWin(
    () =>
      new Promise((_, reject) => {
        setTimeout(() => reject(abortError()), afterMs);
      }),
  );

describe('browser EyeDropper path', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('reports support only when some picker exists', () => {
    expect(isScreenEyedropperSupported({})).toBe(false);
    expect(isScreenEyedropperSupported(undefined)).toBe(false);
    expect(isScreenEyedropperSupported(fakeWin(async () => ({ sRGBHex: '#000000' })))).toBe(true);
  });

  it('returns unsupported when there is neither a native picker nor an EyeDropper', async () => {
    expect(await pickScreenColor({ win: {}, native: null })).toEqual({ status: 'unsupported' });
  });

  it('returns the normalized hex that was picked', async () => {
    const win = fakeWin(async () => ({ sRGBHex: '#2F6BFF' }));
    expect(await pickScreenColor({ win, native: null })).toEqual({
      status: 'picked',
      hex: expect.stringMatching(/^#2f6bff$/i),
    });
  });

  it('treats an Esc after the picker really was open as a cancel', async () => {
    const pending = pickScreenColor({ win: cancelledAfter(1500), native: null });
    await vi.advanceTimersByTimeAsync(1600);
    expect(await pending).toEqual({ status: 'cancelled' });
  });

  it('treats an instant "canceled" (CEF: not implemented) as a failure so the caller can fall back', async () => {
    const win = fakeWin(async () => {
      throw abortError();
    });
    const res = await pickScreenColor({ win, native: null });
    expect(res.status).toBe('failed');
    expect((res as { error: string }).error).toContain('not implemented');
  });

  it('reports a real failure with its message so the caller can fall back', async () => {
    const win = fakeWin(async () => {
      throw Object.assign(new Error('not allowed here'), { name: 'NotAllowedError' });
    });
    expect(await pickScreenColor({ win, native: null })).toEqual({
      status: 'failed',
      error: 'NotAllowedError: not allowed here',
    });
  });

  it('rejects a picker that answers with garbage', async () => {
    const win = fakeWin(async () => ({ sRGBHex: 'not-a-color' }));
    expect((await pickScreenColor({ win, native: null })).status).toBe('failed');
  });

  it('aborts a picker that never answers after the timeout', async () => {
    let seenSignal: AbortSignal | undefined;
    const win = fakeWin(
      (opts) =>
        new Promise((_, reject) => {
          seenSignal = opts?.signal;
          opts?.signal?.addEventListener('abort', () => reject(abortError()));
        }),
    );
    const pending = pickScreenColor({ win, native: null, timeoutMs: 5000 });
    await vi.advanceTimersByTimeAsync(5001);
    expect(await pending).toEqual({ status: 'timeout' });
    expect(seenSignal?.aborted).toBe(true);
  });
});

describe('native picker first, browser API as fallback', () => {
  const never = fakeWin(async () => {
    throw new Error('the browser API must not be reached');
  });

  it('uses the native answer and never touches the browser API', async () => {
    const native = vi.fn(async (): Promise<NativePickResult> => ({ status: 'picked', hex: '#B98C66' }));
    const res = await pickScreenColor({ win: never, native });
    expect(res).toEqual({ status: 'picked', hex: expect.stringMatching(/^#b98c66$/i) });
    expect(native).toHaveBeenCalledOnce();
  });

  it.each(['cancelled', 'timeout'] as const)('a native "%s" is the final answer', async (status) => {
    const res = await pickScreenColor({ win: never, native: async () => ({ status }) });
    expect(res.status).toBe(status);
  });

  it('falls through to the browser API when the native helper fails or is unsupported', async () => {
    const win = fakeWin(async () => ({ sRGBHex: '#102030' }));
    for (const native of [
      async (): Promise<NativePickResult> => ({ status: 'failed', error: 'powershell missing' }),
      async (): Promise<NativePickResult> => ({ status: 'unsupported' }),
    ]) {
      expect(await pickScreenColor({ win, native })).toEqual({ status: 'picked', hex: expect.stringMatching(/^#102030$/i) });
    }
  });

  it('keeps the native error when there is no browser API either', async () => {
    const res = await pickScreenColor({
      win: {},
      native: async () => ({ status: 'failed', error: 'powershell missing' }),
    });
    expect(res).toEqual({ status: 'failed', error: 'powershell missing' });
  });
});

describe('native screen picker helper', () => {
  it('parses every kind of answer from the helper output', () => {
    expect(parseScreenPickerOutput('HEX:#B98C66\r\n')).toEqual({ status: 'picked', hex: '#b98c66' });
    expect(parseScreenPickerOutput('noise\nCANCEL\n')).toEqual({ status: 'cancelled' });
    expect(parseScreenPickerOutput('TIMEOUT')).toEqual({ status: 'timeout' });
    expect(parseScreenPickerOutput('').status).toBe('failed');
    expect(parseScreenPickerOutput('HEX:#12345').status).toBe('failed');
    expect(parseScreenPickerOutput('something else').status).toBe('failed');
  });

  it('builds a script that is DPI aware, freezes the screen, swallows the click and averages 3x3', () => {
    const script = buildScreenPickerScript(45_000);
    expect(script).toContain('SetProcessDpiAwarenessContext');
    expect(script).toContain('SetProcessDPIAware'); // fallback for older Windows
    expect(script).toContain('CopyFromScreen');
    expect(script).toContain('VirtualScreen');
    expect(script).toContain('TopMost');
    expect(script).toContain('-le 1'); // 3x3 average
    expect(script).toContain('$timer.Interval = 45000');
    expect(script).toContain('Escape');
    expect(script).toContain('MouseButtons]::Left');
  });
});
