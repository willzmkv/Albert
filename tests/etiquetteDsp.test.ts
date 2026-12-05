import { describe, expect, it } from 'vitest';
import {
  ETIQUETTE_DEFAULTS,
  EtiquetteAnalyzer,
  EtiquetteHighPassFilter,
  levelWavBuffer,
  planEtiquetteCurve,
} from '../src/shared/etiquetteDsp';
import { decodeWavFrames, encodeWav24, readWavInfo } from '../src/shared/etiquetteWav';

function synthTone(
  sampleRate: number,
  sec: number,
  amp: number,
  freq = 440,
): Float32Array {
  const n = Math.round(sampleRate * sec);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    out[i] = amp * Math.sin((2 * Math.PI * freq * i) / sampleRate);
  }
  return out;
}

describe('etiquetteDsp', () => {
  it('attenuates sub-bass rumble with RBJ HighPassFilter while preserving 1 kHz speech', () => {
    const sr = 48000;
    const hpf = new EtiquetteHighPassFilter(1, sr, 63, 0.8);
    const rumble = synthTone(sr, 0.5, 0.8, 18);
    const tone = synthTone(sr, 0.5, 0.5, 1000);

    let rumbleOutSq = 0;
    let toneOutSq = 0;
    const hpf2 = new EtiquetteHighPassFilter(1, sr, 63, 0.8);
    for (let i = 0; i < rumble.length; i += 1) {
      const y1 = hpf.processSample(0, rumble[i]);
      const y2 = hpf2.processSample(0, tone[i]);
      if (i > sr * 0.1) {
        rumbleOutSq += y1 * y1;
        toneOutSq += y2 * y2;
      }
    }
    const rumbleRms = Math.sqrt(rumbleOutSq / (sr * 0.4));
    const toneRms = Math.sqrt(toneOutSq / (sr * 0.4));
    expect(rumbleRms).toBeLessThan(0.08);
    expect(toneRms).toBeGreaterThan(0.32);
  });

  it('detects dualMono vs true stereo channels', () => {
    const sr = 48000;
    const monoSig = synthTone(sr, 0.3, 0.2, 440);
    const dualAnalyzer = new EtiquetteAnalyzer(2, sr);
    dualAnalyzer.pushBlock([monoSig, monoSig]);
    expect(dualAnalyzer.finish().dualMono).toBe(true);

    const diffSig = synthTone(sr, 0.3, 0.2, 660);
    const stereoAnalyzer = new EtiquetteAnalyzer(2, sr);
    stereoAnalyzer.pushBlock([monoSig, diffSig]);
    expect(stereoAnalyzer.finish().dualMono).toBe(false);
  });

  it('levels multi-dynamic WAV toward targetDb (-18 dB) and enforces peak ceiling (-1 dB)', () => {
    const sr = 48000;
    // 2s loud (-8 dBFS RMS), 1s silence, 2s quiet (-30 dBFS RMS), + sharp burst
    const loud = synthTone(sr, 2.0, 0.55, 350);
    const silence = new Float32Array(sr * 1.0);
    const quiet = synthTone(sr, 2.0, 0.045, 500);
    // Add sharp 15 ms burst in quiet section
    for (let i = sr * 0.5; i < sr * 0.515; i += 1) {
      quiet[i] = 0.85 * Math.sin((2 * Math.PI * 1000 * i) / sr);
    }

    const total = new Float32Array(loud.length + silence.length + quiet.length);
    total.set(loud, 0);
    total.set(silence, loud.length);
    total.set(quiet, loud.length + silence.length);

    const inputWav = encodeWav24([total], sr);
    const { wav, stats } = levelWavBuffer(inputWav, {
      ...ETIQUETTE_DEFAULTS,
      targetDb: -18,
      peakDb: -1,
    });

    expect(stats.finalDb).toBeGreaterThan(-19.5);
    expect(stats.finalDb).toBeLessThan(-16.5);
    expect(stats.peakAfterDb).toBeLessThanOrEqual(-0.95);

    const outInfo = readWavInfo(wav);
    const outFrames = decodeWavFrames(wav, outInfo);
    const ceilAmp = Math.pow(10, -1 / 20) + 1e-4;
    let maxSample = 0;
    for (let i = 0; i < outFrames[0].length; i += 1) {
      const a = Math.abs(outFrames[0][i]);
      if (a > maxSample) maxSample = a;
    }
    expect(maxSample).toBeLessThanOrEqual(ceilAmp);

    // Silence gap stays quiet (not pumped to full scale)
    let silEnergy = 0;
    const silStart = loud.length + Math.round(sr * 0.25);
    const silEnd = loud.length + Math.round(sr * 0.75);
    for (let i = silStart; i < silEnd; i += 1) {
      silEnergy += outFrames[0][i] * outFrames[0][i];
    }
    expect(silEnergy / (silEnd - silStart)).toBeLessThan(1e-6);
  });

  it('keeps unity gain on completely silent input without boosting noise floor', () => {
    const sr = 48000;
    const silent = new Float32Array(sr * 0.5);
    const analyzer = new EtiquetteAnalyzer(1, sr);
    analyzer.pushBlock([silent]);
    const analysis = analyzer.finish();
    const plan = planEtiquetteCurve(analysis);
    expect(plan.stats.avgGainDb).toBe(0);
    expect(plan.stats.measuredDb).toBe(-90);
  });
});
