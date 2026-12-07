import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  SOLID_COLOR_PRESETS,
  hexToRgbBytes,
  hsvToRgb,
  mapNormalizedPointToPixel,
  normalizeHexColor,
  rgbBytesToHex,
  rgbToHsv,
} from '../src/shared/colorUtils';
import { ColorPickerField, ColorPickerPanel } from '../src/client/components/ColorPickerField';

describe('colorUtils & ColorPickerField', () => {
  it('normalizes 3-digit and 6-digit hex colors and rejects invalid inputs', () => {
    expect(normalizeHexColor(' #245B84 ')).toBe('#245b84');
    expect(normalizeHexColor('3D8BFF')).toBe('#3d8bff');
    expect(normalizeHexColor('#f0a')).toBe('#ff00aa');
    expect(normalizeHexColor('abc')).toBe('#aabbcc');
    expect(normalizeHexColor('')).toBeNull();
    expect(normalizeHexColor('#12')).toBeNull();
    expect(normalizeHexColor('#gggggg')).toBeNull();
  });

  it('converts between hex, RGB bytes, and HSV accurately', () => {
    expect(hexToRgbBytes('#245b84')).toEqual({ r: 36, g: 91, b: 132 });
    expect(rgbBytesToHex(36, 91, 132)).toBe('#245b84');
    expect(rgbBytesToHex(-10, 300, 12.6)).toBe('#00ff0d');

    const hsv = rgbToHsv(36, 91, 132);
    expect(Math.round(hsv.h)).toBe(206);
    const roundTrip = hsvToRgb(hsv.h, hsv.s, hsv.v);
    expect(rgbBytesToHex(roundTrip.r, roundTrip.g, roundTrip.b)).toBe('#245b84');

    expect(rgbToHsv(0, 0, 0)).toEqual({ h: 0, s: 0, v: 0 });
    expect(hsvToRgb(240, 1, 1)).toEqual({ r: 0, g: 0, b: 255 });
  });

  it('renders custom in-DOM ColorPickerField and ColorPickerPanel without native input[type=color]', () => {
    const fieldHtml = renderToStaticMarkup(
      React.createElement(ColorPickerField, {
        value: '#245b84',
        onChange: () => {},
      }),
    );
    expect(fieldHtml).toContain('albert-color-bar');
    expect(fieldHtml).toContain('#245B84');
    expect(fieldHtml).not.toContain('type="color"');

    const panelHtml = renderToStaticMarkup(
      React.createElement(ColorPickerPanel, {
        value: '#245b84',
        onChange: () => {},
        onClose: () => {},
      }),
    );
    expect(panelHtml).toContain('albert-color-sv');
    expect(panelHtml).toContain('albert-color-hue');
    expect(panelHtml).toContain('albert-color-rgb-row');
    expect(panelHtml).toContain('value="36"');
    expect(panelHtml).toContain('value="91"');
    expect(panelHtml).toContain('value="132"');
    for (const preset of SOLID_COLOR_PRESETS) {
      expect(panelHtml).toContain(preset.toUpperCase());
    }
    expect(panelHtml).not.toContain('type="color"');
  });

  it('maps normalized frame pointer coordinates to pixel coordinates and renders eyedropper controls', () => {
    expect(mapNormalizedPointToPixel(0, 0, 1920, 1080)).toEqual({ x: 0, y: 0 });
    expect(mapNormalizedPointToPixel(1, 1, 1920, 1080)).toEqual({ x: 1919, y: 1079 });
    expect(mapNormalizedPointToPixel(-0.2, 1.5, 1080, 1920)).toEqual({ x: 0, y: 1919 });
    expect(mapNormalizedPointToPixel(0.5, 0.5, 100, 50)).toEqual({ x: 50, y: 25 });

    const fieldWithCapture = renderToStaticMarkup(
      React.createElement(ColorPickerField, {
        value: '#245b84',
        onChange: () => {},
        onCaptureFrame: async () => ({ ok: true }),
      }),
    );
    expect(fieldWithCapture).toContain('albert-color-pipette-btn');

    const eyedropperPanelHtml = renderToStaticMarkup(
      React.createElement(ColorPickerPanel, {
        value: '#245b84',
        mode: 'eyedropper',
        onChange: () => {},
        onCaptureFrame: async () => ({ ok: true }),
      }),
    );
    expect(eyedropperPanelHtml).toContain('albert-color-frame-box');
    expect(eyedropperPanelHtml).toContain('-5f');
    expect(eyedropperPanelHtml).toContain('Capture Frame');
    expect(eyedropperPanelHtml).toContain('+5f');
    expect(eyedropperPanelHtml).not.toContain('type="color"');
  });
});
