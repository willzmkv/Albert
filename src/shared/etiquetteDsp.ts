import type { EtiquetteDspOptions, EtiquetteRunStats } from './types';
import { decodeWavFrames, encodeWav24, readWavInfo } from './etiquetteWav';

export interface EtiquetteTargetPreset {
  id: 'loud' | 'standard' | 'quiet' | 'broadcast';
  label: string;
  targetDb: number;
}

export const ETIQUETTE_TARGET_PRESETS: ReadonlyArray<EtiquetteTargetPreset> = [
  { id: 'loud', label: 'Alto (-16 dB)', targetDb: -16 },
  { id: 'standard', label: 'Padrão (-18 dB)', targetDb: -18 },
  { id: 'quiet', label: 'Baixo (-20 dB)', targetDb: -20 },
  { id: 'broadcast', label: 'Broadcast (-23 dB)', targetDb: -23 },
];

export const ETIQUETTE_PEAK_PRESETS: ReadonlyArray<number> = [-1, -2, -3];

export const ETIQUETTE_DEFAULTS: Required<EtiquetteDspOptions> = {
  targetDb: -18,
  peakDb: -1,
  highpassHz: 63,
  highpassQ: 0.8,
  noiseDb: -42,
  windowSec: 2,
  riseSec: 3,
  riseLeadSec: 0.2,
  downDbPerSec: 20,
  lookaheadSec: 0.2,
  gainLimitDb: 30,
  burstAboveDb: 2,
  burstBinMs: 50,
  burstLookaheadMs: 50,
  burstAttackMs: 10,
  burstReleaseMs: 100,
};

export function resolveEtiquetteOptions(
  opts?: EtiquetteDspOptions,
): Required<EtiquetteDspOptions> {
  return {
    targetDb: clampFinite(opts?.targetDb, -40, -6, ETIQUETTE_DEFAULTS.targetDb),
    peakDb: clampFinite(opts?.peakDb, -12, -0.1, ETIQUETTE_DEFAULTS.peakDb),
    highpassHz: clampFinite(opts?.highpassHz, 0, 500, ETIQUETTE_DEFAULTS.highpassHz),
    highpassQ: clampFinite(opts?.highpassQ, 0.2, 4, ETIQUETTE_DEFAULTS.highpassQ),
    noiseDb: clampFinite(opts?.noiseDb, -80, -15, ETIQUETTE_DEFAULTS.noiseDb),
    windowSec: clampFinite(opts?.windowSec, 0.2, 8, ETIQUETTE_DEFAULTS.windowSec),
    riseSec: clampFinite(opts?.riseSec, 0.1, 12, ETIQUETTE_DEFAULTS.riseSec),
    riseLeadSec: clampFinite(opts?.riseLeadSec, 0, 2, ETIQUETTE_DEFAULTS.riseLeadSec),
    downDbPerSec: clampFinite(opts?.downDbPerSec, 1, 80, ETIQUETTE_DEFAULTS.downDbPerSec),
    lookaheadSec: clampFinite(opts?.lookaheadSec, 0, 2, ETIQUETTE_DEFAULTS.lookaheadSec),
    gainLimitDb: clampFinite(opts?.gainLimitDb, 1, 48, ETIQUETTE_DEFAULTS.gainLimitDb),
    burstAboveDb: clampFinite(opts?.burstAboveDb, 0, 12, ETIQUETTE_DEFAULTS.burstAboveDb),
    burstBinMs: clampFinite(opts?.burstBinMs, 10, 250, ETIQUETTE_DEFAULTS.burstBinMs),
    burstLookaheadMs: clampFinite(
      opts?.burstLookaheadMs,
      0,
      250,
      ETIQUETTE_DEFAULTS.burstLookaheadMs,
    ),
    burstAttackMs: clampFinite(opts?.burstAttackMs, 1, 100, ETIQUETTE_DEFAULTS.burstAttackMs),
    burstReleaseMs: clampFinite(opts?.burstReleaseMs, 10, 500, ETIQUETTE_DEFAULTS.burstReleaseMs),
  };
}

function clampFinite(val: number | undefined, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function ampToDb(amp: number): number {
  return 20 * Math.log10(Math.max(amp, 1e-6));
}

function energyToDb(energy: number): number {
  return 10 * Math.log10(Math.max(energy, 1e-12));
}

function dbToAmp(db: number): number {
  return Math.pow(10, db / 20);
}

/**
 * 2nd-order RBJ High-Pass biquad filter (Direct Form II Transposed per channel).
 */
export class EtiquetteHighPassFilter {
  private readonly active: boolean;
  private readonly b0: number;
  private readonly b1: number;
  private readonly b2: number;
  private readonly a1: number;
  private readonly a2: number;
  private readonly z1: Float64Array;
  private readonly z2: Float64Array;

  constructor(channels: number, sampleRate: number, cutoffHz: number, q: number) {
    this.z1 = new Float64Array(channels);
    this.z2 = new Float64Array(channels);

    if (cutoffHz <= 0 || cutoffHz >= sampleRate * 0.45 || sampleRate <= 0) {
      this.active = false;
      this.b0 = 1;
      this.b1 = 0;
      this.b2 = 0;
      this.a1 = 0;
      this.a2 = 0;
      return;
    }

    this.active = true;
    const w0 = (2 * Math.PI * cutoffHz) / sampleRate;
    const cosW0 = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * Math.max(0.1, q));
    const a0 = 1 + alpha;

    this.b0 = ((1 + cosW0) / 2) / a0;
    this.b1 = -(1 + cosW0) / a0;
    this.b2 = ((1 + cosW0) / 2) / a0;
    this.a1 = (-2 * cosW0) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  processSample(channel: number, x: number): number {
    if (!this.active) return x;
    const y = this.b0 * x + this.z1[channel];
    this.z1[channel] = this.b1 * x - this.a1 * y + this.z2[channel];
    this.z2[channel] = this.b2 * x - this.a2 * y;
    return y;
  }
}

export interface EtiquetteAnalysisResult {
  sampleRate: number;
  channels: number;
  totalFrames: number;
  blockFrames: number;
  blockCount: number;
  blockEnergy: Float32Array;
  blockPeak: Float32Array;
  dualMono: boolean;
}

export class EtiquetteAnalyzer {
  private readonly channels: number;
  private readonly sampleRate: number;
  private readonly blockFrames: number;
  private readonly hpf: EtiquetteHighPassFilter;

  private readonly energies: number[] = [];
  private readonly peaks: number[] = [];
  private accEnergy = 0;
  private accPeak = 0;
  private accCount = 0;
  private totalFrames = 0;

  private dualMonoSuspect = true;
  private nonSilentCompared = 0;

  constructor(channels: number, sampleRate: number, opts?: EtiquetteDspOptions) {
    const resolved = resolveEtiquetteOptions(opts);
    this.channels = Math.max(1, channels);
    this.sampleRate = Math.max(1, sampleRate);
    this.blockFrames = Math.max(1, Math.round(this.sampleRate * 0.001));
    this.hpf = new EtiquetteHighPassFilter(
      this.channels,
      this.sampleRate,
      resolved.highpassHz,
      resolved.highpassQ,
    );
  }

  pushBlock(channelSamples: Float32Array[], frameCount?: number): void {
    const count = frameCount ?? (channelSamples[0]?.length ?? 0);
    for (let f = 0; f < count; f += 1) {
      if (this.channels === 2 && this.dualMonoSuspect) {
        const lRaw = channelSamples[0][f];
        const rRaw = channelSamples[1][f];
        const mag = Math.max(Math.abs(lRaw), Math.abs(rRaw));
        if (mag > 1e-4) {
          this.nonSilentCompared += 1;
          if (Math.abs(lRaw - rRaw) > 0.0001) {
            this.dualMonoSuspect = false;
          }
        }
      }

      let frameEnergy = 0;
      let framePeak = 0;
      const evalChannels = this.channels === 2 && this.dualMonoSuspect ? 1 : this.channels;
      for (let ch = 0; ch < this.channels; ch += 1) {
        const y = this.hpf.processSample(ch, channelSamples[ch][f]);
        if (ch < evalChannels) {
          const ay = Math.abs(y);
          if (ay > framePeak) framePeak = ay;
          frameEnergy += y * y;
        }
      }
      frameEnergy /= evalChannels;

      this.accEnergy += frameEnergy;
      if (framePeak > this.accPeak) this.accPeak = framePeak;
      this.accCount += 1;
      this.totalFrames += 1;

      if (this.accCount >= this.blockFrames) {
        this.energies.push(this.accEnergy / this.accCount);
        this.peaks.push(this.accPeak);
        this.accEnergy = 0;
        this.accPeak = 0;
        this.accCount = 0;
      }
    }
  }

  finish(): EtiquetteAnalysisResult {
    if (this.accCount > 0) {
      this.energies.push(this.accEnergy / this.accCount);
      this.peaks.push(this.accPeak);
      this.accEnergy = 0;
      this.accPeak = 0;
      this.accCount = 0;
    }

    return {
      sampleRate: this.sampleRate,
      channels: this.channels,
      totalFrames: this.totalFrames,
      blockFrames: this.blockFrames,
      blockCount: this.energies.length,
      blockEnergy: Float32Array.from(this.energies),
      blockPeak: Float32Array.from(this.peaks),
      dualMono: this.channels === 2 && this.dualMonoSuspect && this.nonSilentCompared > 0,
    };
  }
}

export interface EtiquetteGainPlan {
  gainDb: Float32Array;
  stats: EtiquetteRunStats;
}

function buildSpeechMask(
  blockEnergy: Float32Array,
  noiseDb: number,
  blockMs: number,
): Uint8Array {
  const n = blockEnergy.length;
  const mask = new Uint8Array(n);
  const rawMask = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    rawMask[i] = energyToDb(blockEnergy[i]) >= noiseDb ? 1 : 0;
  }

  const pad = Math.max(1, Math.round(80 / blockMs));
  let countdown = 0;
  for (let i = 0; i < n; i += 1) {
    if (rawMask[i]) countdown = pad;
    else if (countdown > 0) countdown -= 1;
    if (rawMask[i] || countdown > 0) mask[i] = 1;
  }
  countdown = 0;
  for (let i = n - 1; i >= 0; i -= 1) {
    if (rawMask[i]) countdown = pad;
    else if (countdown > 0) countdown -= 1;
    if (countdown > 0) mask[i] = 1;
  }
  return mask;
}

function measureGatedLoudness(
  energies: Float32Array,
  gainsDb?: Float32Array,
): { db: number; activeBlocks: number } {
  const n = energies.length;
  if (n === 0) return { db: -90, activeBlocks: 0 };

  let totalE = 0;
  let peakE = 0;
  const scaled = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const gAmp = gainsDb ? dbToAmp(gainsDb[i]) : 1;
    const e = energies[i] * gAmp * gAmp;
    scaled[i] = e;
    totalE += e;
    if (e > peakE) peakE = e;
  }
  if (peakE <= 1e-11) return { db: -90, activeBlocks: 0 };

  const gateFloor = Math.max((totalE / n) * Math.pow(10, -35 / 10), 1e-8);
  let gatedSum = 0;
  let gatedCount = 0;
  for (let i = 0; i < n; i += 1) {
    if (scaled[i] >= gateFloor) {
      gatedSum += scaled[i];
      gatedCount += 1;
    }
  }
  if (gatedCount === 0) return { db: -90, activeBlocks: 0 };
  return { db: energyToDb(gatedSum / gatedCount), activeBlocks: gatedCount };
}

function applyPeakLimiter(
  gainDb: Float32Array,
  blockPeak: Float32Array,
  peakDb: number,
  blockMs: number,
  gainLimitDb: number,
): void {
  const n = gainDb.length;
  const maxRequired = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const pDb = ampToDb(blockPeak[i]);
    maxRequired[i] = peakDb - pDb;
  }

  // Backward lookahead (~5 ms) so transients are ducked smoothly right before peak
  const lookBlocks = Math.max(1, Math.round(5 / blockMs));
  const limiterCeiling = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    let minAllowed = gainLimitDb;
    const end = Math.min(n - 1, i + lookBlocks);
    for (let j = i; j <= end; j += 1) {
      if (maxRequired[j] < minAllowed) minAllowed = maxRequired[j];
    }
    limiterCeiling[i] = minAllowed;
  }

  // Smooth recovery (~50 ms) after a limiting dip
  const recoverStepDb = (12 / 0.05) * (blockMs / 1000);
  for (let i = 1; i < n; i += 1) {
    const maxRise = limiterCeiling[i - 1] + recoverStepDb;
    if (limiterCeiling[i] > maxRise) {
      limiterCeiling[i] = maxRise;
    }
  }

  for (let i = 0; i < n; i += 1) {
    if (gainDb[i] > limiterCeiling[i]) {
      gainDb[i] = limiterCeiling[i];
    }
    gainDb[i] = clamp(gainDb[i], -gainLimitDb, gainLimitDb);
  }
}

export function planEtiquetteCurve(
  analysis: EtiquetteAnalysisResult,
  opts?: EtiquetteDspOptions,
): EtiquetteGainPlan {
  const resolved = resolveEtiquetteOptions(opts);
  const { blockCount, blockEnergy, blockPeak, blockFrames, sampleRate, dualMono } = analysis;
  const blockMs = (blockFrames / Math.max(1, sampleRate)) * 1000;
  const totalSec = analysis.totalFrames / Math.max(1, sampleRate);

  if (blockCount === 0) {
    return {
      gainDb: new Float32Array(0),
      stats: {
        measuredDb: -90,
        finalDb: -90,
        peakAfterDb: -90,
        avgGainDb: 0,
        minGainDb: 0,
        maxGainDb: 0,
        speechPct: 0,
        activeSec: 0,
        totalSec,
        dualMono,
      },
    };
  }

  const initialMeasured = measureGatedLoudness(blockEnergy);
  const gainDb = new Float32Array(blockCount);

  if (initialMeasured.db < -80) {
    return {
      gainDb,
      stats: {
        measuredDb: initialMeasured.db,
        finalDb: initialMeasured.db,
        peakAfterDb: -90,
        avgGainDb: 0,
        minGainDb: 0,
        maxGainDb: 0,
        speechPct: 0,
        activeSec: 0,
        totalSec,
        dualMono,
      },
    };
  }

  const speechMask = buildSpeechMask(blockEnergy, resolved.noiseDb, blockMs);
  let speechCount = 0;
  for (let i = 0; i < blockCount; i += 1) {
    if (speechMask[i]) speechCount += 1;
  }

  // Fallback to gated activity mask if fixed noise threshold found almost nothing
  const activeMask = new Uint8Array(blockCount);
  if (speechCount > 0) {
    activeMask.set(speechMask);
  } else {
    const activeFloor = Math.pow(10, Math.max(-75, initialMeasured.db - 20) / 10);
    for (let i = 0; i < blockCount; i += 1) {
      if (blockEnergy[i] >= activeFloor) {
        activeMask[i] = 1;
        speechCount += 1;
      }
    }
  }

  // Prefix sums of active speech energy & active counts for O(N) centered 2s window
  const prefixE = new Float64Array(blockCount + 1);
  const prefixC = new Float64Array(blockCount + 1);
  for (let i = 0; i < blockCount; i += 1) {
    prefixE[i + 1] = prefixE[i] + (activeMask[i] ? blockEnergy[i] : 0);
    prefixC[i + 1] = prefixC[i] + activeMask[i];
  }

  const halfWin = Math.max(1, Math.round((resolved.windowSec * 1000) / (2 * blockMs)));
  const rawGain = new Float32Array(blockCount);
  const staticGain = clamp(
    resolved.targetDb - initialMeasured.db,
    -resolved.gainLimitDb,
    resolved.gainLimitDb,
  );

  for (let i = 0; i < blockCount; i += 1) {
    const lo = Math.max(0, i - halfWin);
    const hi = Math.min(blockCount, i + halfWin + 1);
    const cnt = prefixC[hi] - prefixC[lo];
    if (cnt > 0) {
      const localDb = energyToDb((prefixE[hi] - prefixE[lo]) / cnt);
      let g = resolved.targetDb - localDb;
      if (!activeMask[i]) {
        // Pause compression: gently attenuate silence recovery so room noise doesn't pump
        g = g / 10 + staticGain * 0.25;
      }
      rawGain[i] = clamp(g, -resolved.gainLimitDb, resolved.gainLimitDb);
    } else {
      rawGain[i] = clamp(staticGain * 0.25, -resolved.gainLimitDb, resolved.gainLimitDb);
    }
  }

  // Backward lookahead & down-slew limiting
  const lookBlocks = Math.max(0, Math.round((resolved.lookaheadSec * 1000) / blockMs));
  const maxDownStep = (resolved.downDbPerSec * blockMs) / 1000;
  gainDb.set(rawGain);

  for (let i = blockCount - 2; i >= 0; i -= 1) {
    const targetNext = gainDb[i + 1];
    if (lookBlocks > 0) {
      const aheadIdx = Math.min(blockCount - 1, i + lookBlocks);
      if (rawGain[aheadIdx] < gainDb[i]) {
        gainDb[i] = Math.min(gainDb[i], rawGain[aheadIdx] + lookBlocks * maxDownStep * 0.5);
      }
    }
    if (gainDb[i] > targetNext + maxDownStep) {
      gainDb[i] = targetNext + maxDownStep;
    }
  }

  // Forward rise-rate smoothing
  const maxRisePerSec = Math.max(2, resolved.gainLimitDb / Math.max(0.1, resolved.riseSec));
  const maxRiseStep = (maxRisePerSec * blockMs) / 1000;
  for (let i = 1; i < blockCount; i += 1) {
    if (gainDb[i] > gainDb[i - 1] + maxRiseStep) {
      gainDb[i] = gainDb[i - 1] + maxRiseStep;
    }
  }

  // Burst transient attenuator over burstBinMs bins
  const binBlocks = Math.max(1, Math.round(resolved.burstBinMs / blockMs));
  const binCount = Math.ceil(blockCount / binBlocks);
  const binAtten = new Float32Array(binCount);
  const burstCeilDb = resolved.targetDb + resolved.burstAboveDb;

  for (let b = 0; b < binCount; b += 1) {
    const start = b * binBlocks;
    const end = Math.min(blockCount, start + binBlocks);
    let eSum = 0;
    for (let i = start; i < end; i += 1) {
      const gAmp = dbToAmp(gainDb[i]);
      eSum += blockEnergy[i] * gAmp * gAmp;
    }
    const levelDb = energyToDb(eSum / Math.max(1, end - start));
    binAtten[b] = levelDb > burstCeilDb ? levelDb - burstCeilDb : 0;
  }

  // Envelope follow attack/release on burst attenuation (with optional lookahead bins)
  const lookBins = Math.max(0, Math.round(resolved.burstLookaheadMs / Math.max(1, resolved.burstBinMs)));
  const attAlpha = 1 - Math.exp(-resolved.burstBinMs / Math.max(1, resolved.burstAttackMs));
  const relAlpha = 1 - Math.exp(-resolved.burstBinMs / Math.max(1, resolved.burstReleaseMs));
  let env = 0;
  for (let b = 0; b < binCount; b += 1) {
    let target = binAtten[b];
    if (lookBins > 0) {
      const aheadEnd = Math.min(binCount - 1, b + lookBins);
      for (let k = b + 1; k <= aheadEnd; k += 1) {
        if (binAtten[k] > target) target = binAtten[k];
      }
    }
    env += (target > env ? attAlpha : relAlpha) * (target - env);
    const start = b * binBlocks;
    const end = Math.min(blockCount, start + binBlocks);
    for (let i = start; i < end; i += 1) {
      gainDb[i] = clamp(gainDb[i] - env, -resolved.gainLimitDb, resolved.gainLimitDb);
    }
  }

  // 2-pass true-peak limiter + gated loudness convergence to targetDb
  for (let iter = 0; iter < 2; iter += 1) {
    applyPeakLimiter(gainDb, blockPeak, resolved.peakDb, blockMs, resolved.gainLimitDb);
    const currentLoudness = measureGatedLoudness(blockEnergy, gainDb);
    if (currentLoudness.activeBlocks === 0) break;
    const trimDb = resolved.targetDb - currentLoudness.db;
    if (Math.abs(trimDb) < 0.05) break;
    for (let i = 0; i < blockCount; i += 1) {
      gainDb[i] = clamp(gainDb[i] + trimDb, -resolved.gainLimitDb, resolved.gainLimitDb);
    }
  }
  applyPeakLimiter(gainDb, blockPeak, resolved.peakDb, blockMs, resolved.gainLimitDb);

  const finalLoudness = measureGatedLoudness(blockEnergy, gainDb);
  let minG = Infinity;
  let maxG = -Infinity;
  let sumG = 0;
  let sumGCount = 0;
  let peakAfterAmp = 0;

  for (let i = 0; i < blockCount; i += 1) {
    const g = gainDb[i];
    if (activeMask[i]) {
      if (g < minG) minG = g;
      if (g > maxG) maxG = g;
      sumG += g;
      sumGCount += 1;
    }
    const postPeak = blockPeak[i] * dbToAmp(g);
    if (postPeak > peakAfterAmp) peakAfterAmp = postPeak;
  }

  if (sumGCount === 0) {
    minG = gainDb[0] ?? 0;
    maxG = minG;
    sumG = minG;
    sumGCount = 1;
  }

  const ceilingAmp = dbToAmp(resolved.peakDb);
  const clampedPeakAfter = Math.min(peakAfterAmp, ceilingAmp);
  const activeSec = (speechCount * blockFrames) / Math.max(1, sampleRate);

  return {
    gainDb,
    stats: {
      measuredDb: initialMeasured.db,
      finalDb: finalLoudness.db,
      peakAfterDb: ampToDb(clampedPeakAfter),
      avgGainDb: sumG / sumGCount,
      minGainDb: minG,
      maxGainDb: maxG,
      speechPct: blockCount > 0 ? (speechCount / blockCount) * 100 : 0,
      activeSec,
      totalSec,
      dualMono,
    },
  };
}

export class EtiquetteApplier {
  private readonly channels: number;
  private readonly blockFrames: number;
  private readonly gainDb: Float32Array;
  private readonly hpf: EtiquetteHighPassFilter;
  private readonly ceilingAmp: number;
  private frameCursor = 0;

  constructor(
    channels: number,
    sampleRate: number,
    blockFrames: number,
    gainDb: Float32Array,
    opts?: EtiquetteDspOptions,
  ) {
    const resolved = resolveEtiquetteOptions(opts);
    this.channels = Math.max(1, channels);
    this.blockFrames = Math.max(1, blockFrames);
    this.gainDb = gainDb;
    this.hpf = new EtiquetteHighPassFilter(
      this.channels,
      Math.max(1, sampleRate),
      resolved.highpassHz,
      resolved.highpassQ,
    );
    this.ceilingAmp = dbToAmp(resolved.peakDb);
  }

  private gainAtFrame(frameIdx: number): number {
    if (this.gainDb.length === 0) return 1;
    const pos = frameIdx / this.blockFrames;
    const i0 = Math.min(this.gainDb.length - 1, Math.floor(pos));
    const i1 = Math.min(this.gainDb.length - 1, i0 + 1);
    const frac = pos - i0;
    const gDb = this.gainDb[i0] + (this.gainDb[i1] - this.gainDb[i0]) * frac;
    return dbToAmp(gDb);
  }

  processBlockInPlace(channelSamples: Float32Array[], frameCount?: number): void {
    const count = frameCount ?? (channelSamples[0]?.length ?? 0);
    for (let f = 0; f < count; f += 1) {
      const gainAmp = this.gainAtFrame(this.frameCursor);
      for (let ch = 0; ch < this.channels; ch += 1) {
        const y = this.hpf.processSample(ch, channelSamples[ch][f]) * gainAmp;
        channelSamples[ch][f] = clamp(y, -this.ceilingAmp, this.ceilingAmp);
      }
      this.frameCursor += 1;
    }
  }
}

export function levelWavBuffer(
  inputWav: Uint8Array,
  opts?: EtiquetteDspOptions,
): { wav: Uint8Array; stats: EtiquetteRunStats } {
  const info = readWavInfo(inputWav);
  const analyzer = new EtiquetteAnalyzer(info.channels, info.sampleRate, opts);
  const chunkFrames = 16384;

  for (let start = 0; start < info.totalFrames; start += chunkFrames) {
    const count = Math.min(chunkFrames, info.totalFrames - start);
    const block = decodeWavFrames(inputWav, info, start, count);
    analyzer.pushBlock(block, count);
  }

  const analysis = analyzer.finish();
  const plan = planEtiquetteCurve(analysis, opts);
  const applier = new EtiquetteApplier(
    info.channels,
    info.sampleRate,
    analysis.blockFrames,
    plan.gainDb,
    opts,
  );

  const outChannels: Float32Array[] = [];
  for (let ch = 0; ch < info.channels; ch += 1) {
    outChannels.push(new Float32Array(info.totalFrames));
  }

  for (let start = 0; start < info.totalFrames; start += chunkFrames) {
    const count = Math.min(chunkFrames, info.totalFrames - start);
    const block = decodeWavFrames(inputWav, info, start, count);
    applier.processBlockInPlace(block, count);
    for (let ch = 0; ch < info.channels; ch += 1) {
      outChannels[ch].set(block[ch], start);
    }
  }

  return {
    wav: encodeWav24(outChannels, info.sampleRate),
    stats: plan.stats,
  };
}
