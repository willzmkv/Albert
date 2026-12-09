import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EtiquetteCancelledError,
  processEtiquetteWavFile,
  resolveEtiquetteOutputDir,
  resolvePremiereWavPresetPath,
  runEtiquettePipeline,
  sanitizeEtiquetteSegment,
} from '../src/node/etiquetteRunner';
import { encodeWav24 } from '../src/shared/etiquetteWav';

describe('etiquetteRunner', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-etq-runner-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('resolves portable per-project Etiquette directories and sanitizes Windows reserved names', () => {
    expect(sanitizeEtiquetteSegment('CON')).toBe('_CON');
    expect(sanitizeEtiquetteSegment('Cena: 01 / Cut?')).toBe('Cena_ 01 _ Cut_');

    const projDir = path.join(tmpDir, 'ProjetoEp05');
    const prproj = path.join(projDir, 'Ep05.prproj');
    expect(resolveEtiquetteOutputDir(prproj, 'Cut: V2')).toBe(
      path.join(projDir, 'Etiquette', 'Cut_ V2'),
    );

    const fallback = path.join(tmpDir, 'LocalFallback');
    expect(resolveEtiquetteOutputDir(null, 'Seq 01', fallback)).toBe(
      path.join(fallback, 'Etiquette', 'Seq 01'),
    );
  });

  it('discovers Premiere built-in WAV .epr preset near executable ancestors', () => {
    const fakeAppRoot = path.join(tmpDir, 'Adobe Premiere Pro 2027');
    const binExe = path.join(fakeAppRoot, 'Plug-ins', 'CEP', 'CEPHtmlEngine.exe');
    const presetDir = path.join(fakeAppRoot, 'MediaIO', 'systempresets', '3F3F3F3F_57415645');
    fs.mkdirSync(path.dirname(binExe), { recursive: true });
    fs.mkdirSync(presetDir, { recursive: true });
    fs.writeFileSync(binExe, '');
    const epr48 = path.join(presetDir, '48kHz 24-bit.epr');
    const eprOther = path.join(presetDir, '44kHz 16-bit.epr');
    fs.writeFileSync(eprOther, '<epr/>');
    fs.writeFileSync(epr48, '<epr/>');

    expect(resolvePremiereWavPresetPath(binExe)).toBe(epr48);
  });

  it('runs end-to-end WAV leveling pipeline, reports progress, cleans temp files, and supports cancel', async () => {
    const projDir = path.join(tmpDir, 'Show');
    fs.mkdirSync(projDir, { recursive: true });
    const presetPath = path.join(tmpDir, 'wav.epr');
    fs.writeFileSync(presetPath, '<epr/>');

    const sr = 48000;
    const tone = new Float32Array(sr * 1);
    for (let i = 0; i < tone.length; i += 1) {
      tone[i] = 0.08 * Math.sin((2 * Math.PI * 440 * i) / sr);
    }
    const sampleWav = encodeWav24([tone], sr);

    const stages: string[] = [];
    let renderedTempPath = '';
    const placedPaths: string[] = [];

    const summary = await runEtiquettePipeline({
      projectPath: path.join(projDir, 'Show.prproj'),
      sequenceName: 'Ep 01',
      scope: 'track',
      trackIndices: [0],
      mode: 'safe',
      merge: 'separate',
      dspOptions: { targetDb: -18, peakDb: -1 },
      presetPathOverride: presetPath,
      onProgress: (ev) => stages.push(ev.stage),
      host: {
        planTargets: async () => ({
          ok: true,
          scope: 'track',
          targets: [
            {
              label: 'A1',
              kind: 'track',
              trackIndex: 0,
              startTicks: '0',
              endTicks: String(254016000000),
              clipNodeIds: ['c1'],
              wavPath: '',
            },
          ],
        }),
        renderTracks: async ({ targets }) => {
          renderedTempPath = targets[0].wavPath;
          fs.mkdirSync(path.dirname(renderedTempPath), { recursive: true });
          fs.writeFileSync(renderedTempPath, sampleWav);
          return { ok: true, renderedCount: 1, notRestored: [] };
        },
        placeLeveled: async ({ placements }) => {
          for (const p of placements) placedPaths.push(p.outPath);
          return {
            ok: true,
            placedCount: placements.length,
            skippedForeignCount: 0,
            destTrackIndex: 1,
            destTrackName: 'A2',
            placements,
            notRestored: [],
          };
        },
      },
    });

    expect(summary.outputDir).toBe(path.join(projDir, 'Etiquette', 'Ep 01'));
    expect(summary.processedCount).toBe(1);
    expect(summary.replacedCount).toBe(1);
    expect(summary.stats[0].finalDb).toBeGreaterThan(-19.5);
    expect(summary.stats[0].finalDb).toBeLessThan(-16.5);
    expect(fs.existsSync(placedPaths[0])).toBe(true);
    expect(fs.existsSync(renderedTempPath)).toBe(false); // Temp render cleaned!
    expect(stages).toContain('planning');
    expect(stages).toContain('analyzing');
    expect(stages).toContain('applying');
    expect(stages).toContain('placing');

    // Cooperative cancel aborts immediately before processing
    const cancelToken = { cancelled: true };
    await expect(
      runEtiquettePipeline({
        projectPath: path.join(projDir, 'Show.prproj'),
        sequenceName: 'Ep 01',
        scope: 'selection',
        mode: 'safe',
        merge: 'separate',
        dspOptions: { targetDb: -18, peakDb: -1 },
        presetPathOverride: presetPath,
        cancelToken,
        host: {
          planTargets: async () => ({ ok: true, scope: 'selection', targets: [] }),
          renderTracks: async () => ({ ok: true, renderedCount: 0, notRestored: [] }),
          placeLeveled: async () => ({
            ok: true,
            placedCount: 0,
            skippedForeignCount: 0,
            destTrackIndex: 0,
            destTrackName: 'A1',
            placements: [],
            notRestored: [],
          }),
        },
      }),
    ).rejects.toThrow(EtiquetteCancelledError);
  });

  it('preserves existing output WAV on rename EBUSY failure and retries transient Windows locks cleanly (A-05)', () => {
    const sr = 48000;
    const tone = new Float32Array(sr * 0.5);
    for (let i = 0; i < tone.length; i += 1) {
      tone[i] = 0.1 * Math.sin((2 * Math.PI * 440 * i) / sr);
    }
    const inputPath = path.join(tmpDir, 'in.wav');
    const outputPath = path.join(tmpDir, 'out_etiquette.wav');
    fs.writeFileSync(inputPath, encodeWav24([tone], sr));
    const oldSentinel = Buffer.from('OLD-WAV-DATA-KEEP-ON-FAILURE');
    fs.writeFileSync(outputPath, oldSentinel);

    const realRenameSync = fs.renameSync.bind(fs);
    const renameSpy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (String(to) === outputPath) {
        const err = new Error('EBUSY: destination locked') as NodeJS.ErrnoException;
        err.code = 'EBUSY';
        throw err;
      }
      return realRenameSync(from, to);
    });

    try {
      expect(() =>
        processEtiquetteWavFile(inputPath, outputPath, { targetDb: -18, peakDb: -1 }),
      ).toThrow();
    } finally {
      renameSpy.mockRestore();
    }

    // Old file must still exist intact, and failed temp file must be cleaned up
    expect(fs.existsSync(outputPath)).toBe(true);
    expect(fs.readFileSync(outputPath)).toEqual(oldSentinel);
    expect(fs.readdirSync(tmpDir).some((f) => f.endsWith('.tmp'))).toBe(false);

    // Transient 2-attempt EBUSY succeeds on retry and removes temp file
    let calls = 0;
    const transientSpy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (String(to) === outputPath && calls < 2) {
        calls += 1;
        const err = new Error('EBUSY: transient scanner lock') as NodeJS.ErrnoException;
        err.code = 'EBUSY';
        throw err;
      }
      return realRenameSync(from, to);
    });
    try {
      const stats = processEtiquetteWavFile(inputPath, outputPath, { targetDb: -18, peakDb: -1 });
      expect(stats.finalDb).toBeLessThan(-16);
      expect(calls).toBe(2);
    } finally {
      transientSpy.mockRestore();
    }
    expect(fs.readFileSync(outputPath).length).toBeGreaterThan(oldSentinel.length);
  });
});
