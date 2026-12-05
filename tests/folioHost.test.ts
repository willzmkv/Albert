import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

const TICKS = 254016000000;

function createFolioSandbox(options?: { duplicateName?: boolean; failFormatted?: boolean }) {
  const jsxCode = fs.readFileSync(path.resolve('dist/jsx/albert-ppro.jsx'), 'utf8');

  let posTicks1 = String(Math.round(65 * TICKS));
  let posTicks2 = String(Math.round(12 * TICKS));

  const seq1: any = {
    sequenceID: 'seq-1',
    name: 'Episode 01',
    timebase: String(Math.round(TICKS / 30)),
    projectItem: { treePath: '\\Proj.prproj\\Edits\\Final\\Episode 01' },
    getSettings: () => ({
      videoFrameRate: { seconds: 1 / 30 },
      videoDisplayFormat: 100,
    }),
    getPlayerPosition: () => ({
      ticks: posTicks1,
      seconds: Number(posTicks1) / TICKS,
      getFormatted: () => {
        if (options?.failFormatted) throw new Error('broken getFormatted');
        return '00:01:05:00';
      },
    }),
    setPlayerPosition: (t: string) => {
      posTicks1 = String(t);
    },
  };

  const seq2: any = {
    sequenceID: 'seq-2-new',
    name: options?.duplicateName ? 'Episode 01' : 'B-Roll Assembly',
    projectItem: { treePath: '\\Proj.prproj\\B-Roll Assembly' },
    getSettings: () => ({ videoFrameRate: { seconds: 1 / 24 }, videoDisplayFormat: 100 }),
    getPlayerPosition: () => ({
      ticks: posTicks2,
      seconds: Number(posTicks2) / TICKS,
      getFormatted: () => '00:00:12:00',
    }),
    setPlayerPosition: (t: string) => {
      posTicks2 = String(t);
    },
  };

  const seqArr: any[] = [seq1, seq2];
  const project: any = {
    path: 'D:\\Projects\\Ep01\\Edit.prproj',
    name: 'Edit.prproj',
    activeSequence: seq1,
    sequences: Object.assign(seqArr, { numSequences: seqArr.length }),
    openSequence: (id: string) => {
      const found = seqArr.find((s) => s.sequenceID === id);
      if (found) project.activeSequence = found;
    },
  };

  const sandbox: Record<string, unknown> = {
    $: {},
    app: {
      enableQE: () => {},
      addEventListener: () => {},
      project,
    },
  };
  vm.runInNewContext(jsxCode, sandbox);
  const albert = (sandbox.$ as { albert: Record<string, (arg?: string) => string> }).albert;
  return { albert, project, getPos1: () => posTicks1, getPos2: () => posTicks2 };
}

describe('folioHost ExtendScript bundle', () => {
  it('returns project state, formatted playhead with nominal fallback, and sequence bin paths', () => {
    const env = createFolioSandbox();
    const state = JSON.parse(env.albert.getFolioProjectState()).result;
    expect(state).toEqual({
      hasProject: true,
      projectPath: 'D:\\Projects\\Ep01\\Edit.prproj',
      projectName: 'Edit',
      activeSequence: { id: 'seq-1', name: 'Episode 01' },
    });

    const ph = JSON.parse(env.albert.getFolioPlayhead()).result;
    expect(ph).toEqual({
      sequenceID: 'seq-1',
      name: 'Episode 01',
      ticks: String(Math.round(65 * TICKS)),
      timecode: '00:01:05:00',
    });

    const seqs = JSON.parse(env.albert.listFolioSequences()).result;
    expect(seqs).toEqual([
      { id: 'seq-1', name: 'Episode 01', bin: 'Edits / Final' },
      { id: 'seq-2-new', name: 'B-Roll Assembly', bin: '' },
    ]);

    // Fallback nominal timecode when getFormatted throws
    const fallbackEnv = createFolioSandbox({ failFormatted: true });
    const phFb = JSON.parse(fallbackEnv.albert.getFolioPlayhead()).result;
    expect(phFb.timecode).toBe('00:01:05:00');
  });

  it('navigates by ID, relinks uniquely by name, and rejects AMBIGUOUS/NOT_FOUND targets', () => {
    const env = createFolioSandbox();

    // Unique name fallback when old sequenceID is missing (relink: true)
    const relinkRes = JSON.parse(
      env.albert.goToFolioLocation(
        JSON.stringify({
          sequenceID: 'old-deleted-id',
          name: 'B-Roll Assembly',
          ticks: String(99 * TICKS),
        }),
      ),
    ).result;
    expect(relinkRes).toEqual({
      ok: true,
      sequenceID: 'seq-2-new',
      name: 'B-Roll Assembly',
      relinked: true,
    });
    expect(env.project.activeSequence.sequenceID).toBe('seq-2-new');
    expect(env.getPos2()).toBe(String(99 * TICKS));

    // Not found error
    const missing = JSON.parse(
      env.albert.goToFolioLocation(JSON.stringify({ sequenceID: 'none', name: 'Missing Seq' })),
    );
    expect(missing.error).toContain('NOT_FOUND:');

    // Ambiguous duplicate sequence names error
    const dupEnv = createFolioSandbox({ duplicateName: true });
    const amb = JSON.parse(
      dupEnv.albert.goToFolioLocation(JSON.stringify({ sequenceID: 'none', name: 'Episode 01' })),
    );
    expect(amb.error).toContain('AMBIGUOUS:');
  });
});
