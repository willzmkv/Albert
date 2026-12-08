import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

function makeClip(nodeId: string, startTicks: string) {
  return {
    nodeId,
    name: `Clip ${nodeId}`,
    mediaType: 'Video',
    start: { ticks: startTicks, seconds: Number(startTicks) / 254016000000 },
    end: { ticks: String(Number(startTicks) + 254016000000), seconds: 1 },
    components: Object.assign([], { numItems: 0 }),
  };
}

function loadHost(selection: unknown[], clips: unknown[]) {
  const jsxCode = fs.readFileSync(
    path.resolve(import.meta.dirname, '..', 'dist', 'jsx', 'albert-ppro.jsx'),
    'utf8',
  );
  const seq = {
    name: 'Seq',
    sequenceID: 'seq-1',
    getSelection: () => selection,
    videoTracks: Object.assign(
      [{ clips: Object.assign([...clips], { numItems: clips.length }) }],
      { numTracks: 1 },
    ),
    audioTracks: Object.assign([], { numTracks: 0 }),
  };
  const sandbox: Record<string, unknown> = {
    $: {},
    Time: class {
      ticks = '0';
      seconds = 0;
    },
    app: { enableQE: () => {}, project: { activeSequence: seq } },
    qe: {
      project: {
        getActiveSequence: () => ({
          getVideoTrackAt: () => ({ numItems: clips.length, getItemAt: () => null }),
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

describe('applyEffectStackPreset onlyClipNodeId guard', () => {
  const clipA = makeClip('A', '0');
  const clipB = makeClip('B', '254016000000');

  it('refuses to apply when the requested clip is not part of the selection', () => {
    const albert = loadHost([clipB], [clipA, clipB]);
    const reply = JSON.parse(
      albert.applyEffectStackPreset(JSON.stringify({ components: [], onlyClipNodeId: 'A' })),
    );
    expect(String(reply.error ?? '')).toContain('CLIP_NOT_SELECTED');
  });

  it('still refuses when nothing at all is selected', () => {
    const albert = loadHost([], [clipA, clipB]);
    const reply = JSON.parse(
      albert.applyEffectStackPreset(JSON.stringify({ components: [], onlyClipNodeId: 'A' })),
    );
    expect(String(reply.error ?? '')).toContain('NO_SELECTION');
  });

  it('accepts the clip when it is selected, even if another clip is selected too', () => {
    const albert = loadHost([clipA, clipB], [clipA, clipB]);
    const reply = JSON.parse(
      albert.applyEffectStackPreset(JSON.stringify({ components: [], onlyClipNodeId: 'A' })),
    );
    expect(reply.error).toBeUndefined();
    expect(reply.result.appliedComponents).toBe(0);
  });
});
