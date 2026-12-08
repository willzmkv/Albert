import { describe, expect, it } from 'vitest';
import { deriveHostThemeTokens } from '../src/client/hostTheme';

describe('deriveHostThemeTokens', () => {
  it('maps the Premiere Dark panel color to layered Albert tokens', () => {
    const tokens = deriveHostThemeTokens({
      baseFontFamily: 'Adobe Clean',
      panelBackgroundColor: { color: { red: 35, green: 35, blue: 35 } },
    });
    expect(tokens).not.toBeNull();
    expect(tokens!['--bg-panel']).toBe('#232323');
    expect(tokens!['--bg-base']).toBe('#1d1d1d');
    expect(tokens!['--bg-elevated']).toBe('#313131');
    expect(tokens!['--bg-input']).toBe('#181818');
    expect(tokens!['--font-ui']).toContain("'Adobe Clean'");
    expect(tokens!['--font-ui']).toContain('Segoe UI');
  });

  it('keeps the built-in dark palette when the host theme is light', () => {
    expect(
      deriveHostThemeTokens({ panelBackgroundColor: { color: { red: 214, green: 214, blue: 214 } } }),
    ).toBeNull();
  });

  it('ignores missing or malformed skin info', () => {
    expect(deriveHostThemeTokens(null)).toBeNull();
    expect(deriveHostThemeTokens({})).toBeNull();
    expect(
      deriveHostThemeTokens({ panelBackgroundColor: { color: { red: NaN, green: 0, blue: 0 } } }),
    ).toBeNull();
  });

  it('clamps channel math at the 0-255 edges', () => {
    const tokens = deriveHostThemeTokens({
      panelBackgroundColor: { color: { red: 250, green: 5, blue: 5 } },
    });
    // luminance of a saturated red is low enough to count as dark
    expect(tokens!['--bg-hover']).toBe('#ff1f1f');
  });
});
