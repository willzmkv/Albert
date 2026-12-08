import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const TICKS = 254016000000;

/**
 * Mirrors Premiere 27.0.0 as observed live: a newly applied effect shows up right after Opacity/Motion in BOTH the
 * DOM and the QE component arrays (the Effect Controls panel shows it at the bottom of the stack).
 */
function loadHost(appVersion: string | undefined) {
  const jsxCode = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', 'dist', 'jsx', 'albert-ppro.jsx'),
    'utf8',
  );
  const names = ['Opacity', 'Motion', 'Mirror', 'Gaussian Blur', 'Drop Shadow'];
  const matchByName: Record<string, string> = {
    Opacity: 'AE.ADBE Opacity',
    Motion: 'AE.ADBE Motion',
    Mirror: 'AE.ADBE Mirror',
    'Gaussian Blur': 'AE.ADBE Gaussian Blur 2',
    'Drop Shadow': 'AE.ADBE Drop Shadow',
  };
  const domComps: any = Object.assign(
    names.map((n) => ({
      displayName: n,
      matchName: matchByName[n],
      properties: Object.assign([], { numItems: 0 }),
    })),
    { numItems: names.length },
  );
  const clip = {
    nodeId: 'clip-27',
    name: 'test.mp4',
    start: { ticks: '0', seconds: 0 },
    end: { ticks: String(5 * TICKS), seconds: 5 },
    inPoint: { ticks: '0', seconds: 0 },
    outPoint: { ticks: String(5 * TICKS), seconds: 5 },
    components: domComps,
  };
  const seq = {
    frameSizeHorizontal: 3840,
    frameSizeVertical: 2160,
    getSettings: () => ({ videoFrameRate: { ticks: String(Math.round(TICKS / 30)) } }),
    getPlayerPosition: () => ({ ticks: String(TICKS), seconds: 1 }),
    getSelection: () => [clip],
    videoTracks: Object.assign([{ clips: Object.assign([clip], { numItems: 1 }) }], { numTracks: 1 }),
    audioTracks: Object.assign([], { numTracks: 0 }),
  };
  const qeItem: any = {
    type: 'Clip',
    name: 'test.mp4',
    start: clip.start,
    numComponents: names.length,
    getComponentAt: (i: number) => ({ name: names[i], matchName: matchByName[names[i]], remove: () => {} }),
  };
  const sandbox: Record<string, unknown> = {
    $: {},
    Time: class {
      ticks = '0';
      seconds = 0;
    },
    app: {
      ...(appVersion ? { version: appVersion } : {}),
      enableQE: () => {},
      project: { activeSequence: seq },
    },
    qe: {
      project: {
        getActiveSequence: () => ({
          getVideoTrackAt: () => ({ numItems: 1, getItemAt: () => qeItem }),
          getAudioTrackAt: () => null,
        }),
      },
    },
    ExternalObject: class {},
    CSXSEvent: class {
      dispatch() {}
    },
  };
  vm.runInNewContext(jsxCode, sandbox);
  return (sandbox.$ as { albert: Record<string, (arg?: string) => string> }).albert;
}

describe('effect stack direction before any calibration', () => {
  it('shows applied order (bottom of the stack last) on Premiere 27 even before an insert calibrated the flags', () => {
    const albert = loadHost('27.0.0');
    const state = JSON.parse(albert.getClipEffectsState()).result;
    expect(state.components.map((c: any) => c.displayName)).toEqual([
      'Motion',
      'Opacity',
      'Drop Shadow',
      'Gaussian Blur',
      'Mirror',
    ]);
  });

  it('keeps the previous behaviour on versions that were not verified', () => {
    const albert = loadHost('25.0.0');
    const state = JSON.parse(albert.getClipEffectsState()).result;
    expect(state.components.map((c: any) => c.displayName)).toEqual([
      'Motion',
      'Opacity',
      'Mirror',
      'Gaussian Blur',
      'Drop Shadow',
    ]);
  });

  it('does not guess when the host exposes no version', () => {
    const albert = loadHost(undefined);
    const state = JSON.parse(albert.getClipEffectsState()).result;
    expect(state.components.map((c: any) => c.displayName).slice(2)).toEqual([
      'Mirror',
      'Gaussian Blur',
      'Drop Shadow',
    ]);
  });
});
