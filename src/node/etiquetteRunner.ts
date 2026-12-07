import type {
  AlbertLanguage,
  EtiquetteDestMode,
  EtiquetteDspOptions,
  EtiquetteMergeMode,
  EtiquettePlacementSpan,
  EtiquetteRenderTarget,
  EtiquetteRunStats,
  EtiquetteRunSummary,
  EtiquetteScope,
} from '../shared/types';
import { pickLocale } from '../shared/i18n';
import {
  EtiquetteAnalyzer,
  EtiquetteApplier,
  planEtiquetteCurve,
} from '../shared/etiquetteDsp';
import {
  buildWavHeader24,
  decodeWavFrames,
  encodePcm24Block,
  readWavInfo,
  WAV_MAX_RIFF_BYTES,
} from '../shared/etiquetteWav';
import { getDefaultDataDir } from './configStore';
import { getNodeBuffer, getNodeModule, getNodeProcess } from './fsBridge';

const WINDOWS_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export class EtiquetteCancelledError extends Error {
  constructor() {
    super('Processamento do Etiquette cancelado pelo usu\u00e1rio.');
    this.name = 'EtiquetteCancelledError';
  }
}

export interface EtiquetteCancelToken {
  cancelled: boolean;
}

export interface EtiquetteProgressEvent {
  stage: 'planning' | 'rendering' | 'analyzing' | 'applying' | 'placing';
  percent: number;
  detail?: string;
}

export function sanitizeEtiquetteSegment(name: string, fallback = 'Etiquette', maxLen = 72): string {
  let clean = String(name ?? '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')
    .slice(0, maxLen)
    .replace(/[. ]+$/g, '');
  if (!clean) clean = fallback;
  if (WINDOWS_RESERVED_RE.test(clean)) clean = `_${clean}`;
  return clean;
}

export function resolveEtiquetteOutputDir(
  projectPath: string | null | undefined,
  sequenceName: string | null | undefined,
  customFallbackRoot?: string,
): string {
  const path = getNodeModule('path');
  const seqSeg = sanitizeEtiquetteSegment(sequenceName || 'Sequencia', 'Sequencia');
  const trimmedProj = (projectPath ?? '').trim();

  if (trimmedProj && path.isAbsolute(trimmedProj)) {
    const projDir = path.dirname(trimmedProj);
    if (projDir && projDir !== '.' && projDir !== trimmedProj) {
      return path.join(projDir, 'Etiquette', seqSeg);
    }
  }

  const baseFallback = customFallbackRoot || getDefaultDataDir();
  return path.join(baseFallback, 'Etiquette', seqSeg);
}

function findEprInsidePresetDir(presetDir: string): string | null {
  const fs = getNodeModule('fs');
  const path = getNodeModule('path');
  if (!fs.existsSync(presetDir)) return null;
  try {
    const entries = fs
      .readdirSync(presetDir, { withFileTypes: true })
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.epr'))
      .map((d) => d.name)
      .sort();
    if (entries.length === 0) return null;
    const preferred =
      entries.find((n) => /48.*24|24.*48/i.test(n)) ||
      entries.find((n) => /48/i.test(n)) ||
      entries[0];
    return path.join(presetDir, preferred);
  } catch {
    return null;
  }
}

export function resolvePremiereWavPresetPath(execPathOverride?: string): string | null {
  const fs = getNodeModule('fs');
  const path = getNodeModule('path');
  const proc = getNodeProcess();

  const relSuffix = path.join('MediaIO', 'systempresets', '3F3F3F3F_57415645');
  const startExec = execPathOverride || proc.execPath || '';

  if (startExec) {
    let dir = path.dirname(path.resolve(startExec));
    for (let depth = 0; depth < 6; depth += 1) {
      const hit = findEprInsidePresetDir(path.join(dir, relSuffix));
      if (hit) return hit;
      const parent = path.dirname(dir);
      if (!parent || parent === dir) break;
      dir = parent;
    }
  }

  const programFiles = proc.env.ProgramFiles || 'C:\\Program Files';
  const adobeDir = path.join(programFiles, 'Adobe');
  if (fs.existsSync(adobeDir)) {
    try {
      const dirs = fs
        .readdirSync(adobeDir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && /^adobe premiere pro/i.test(d.name))
        .map((d) => d.name)
        .sort()
        .reverse();
      for (const name of dirs) {
        const hit = findEprInsidePresetDir(path.join(adobeDir, name, relSuffix));
        if (hit) return hit;
      }
    } catch {
      // Ignore inaccessible Program Files dirs
    }
  }

  return null;
}

export function processEtiquetteWavFile(
  inputWavPath: string,
  outputWavPath: string,
  dspOpts: EtiquetteDspOptions,
  options?: {
    cancelToken?: EtiquetteCancelToken;
    onProgress?: (phase: 'analyzing' | 'applying', ratio: number) => void;
  },
): EtiquetteRunStats {
  const fs = getNodeModule('fs');
  const path = getNodeModule('path');
  const NodeBuf = getNodeBuffer();

  if (options?.cancelToken?.cancelled) throw new EtiquetteCancelledError();
  const rawBytes = new Uint8Array(fs.readFileSync(inputWavPath));
  const info = readWavInfo(rawBytes);

  const estimatedOutDataBytes = info.totalFrames * info.channels * 3;
  const estimatedPadByte = estimatedOutDataBytes & 1;
  if (36 + estimatedOutDataBytes + estimatedPadByte > WAV_MAX_RIFF_BYTES) {
    throw new Error('Áudio resultante excede o limite de 4 GB de arquivos WAV.');
  }

  const chunkFrames = 32768;
  const analyzer = new EtiquetteAnalyzer(info.channels, info.sampleRate, dspOpts);

  for (let start = 0; start < info.totalFrames; start += chunkFrames) {
    if (options?.cancelToken?.cancelled) throw new EtiquetteCancelledError();
    const count = Math.min(chunkFrames, info.totalFrames - start);
    const block = decodeWavFrames(rawBytes, info, start, count);
    analyzer.pushBlock(block, count);
    options?.onProgress?.(
      'analyzing',
      info.totalFrames > 0 ? Math.min(1, (start + count) / info.totalFrames) : 1,
    );
  }

  const analysis = analyzer.finish();
  const plan = planEtiquetteCurve(analysis, dspOpts);
  const applier = new EtiquetteApplier(
    info.channels,
    info.sampleRate,
    analysis.blockFrames,
    plan.gainDb,
    dspOpts,
  );

  fs.mkdirSync(path.dirname(outputWavPath), { recursive: true });
  const tmpOutPath = `${outputWavPath}.${Date.now()}.tmp`;
  const header = buildWavHeader24(info.channels, info.sampleRate, estimatedOutDataBytes);
  const fd = fs.openSync(tmpOutPath, 'w');

  try {
    fs.writeSync(fd, NodeBuf.from(header));
    for (let start = 0; start < info.totalFrames; start += chunkFrames) {
      if (options?.cancelToken?.cancelled) throw new EtiquetteCancelledError();
      const count = Math.min(chunkFrames, info.totalFrames - start);
      const block = decodeWavFrames(rawBytes, info, start, count);
      applier.processBlockInPlace(block, count);
      const pcmBytes = encodePcm24Block(block, count);
      fs.writeSync(fd, NodeBuf.from(pcmBytes));
      options?.onProgress?.(
        'applying',
        info.totalFrames > 0 ? Math.min(1, (start + count) / info.totalFrames) : 1,
      );
    }
    if (estimatedPadByte === 1) {
      fs.writeSync(fd, NodeBuf.from([0]));
    }
    fs.closeSync(fd);
    if (fs.existsSync(outputWavPath)) {
      try {
        fs.unlinkSync(outputWavPath);
      } catch {
        // Rename may overwrite directly
      }
    }
    fs.renameSync(tmpOutPath, outputWavPath);
  } catch (err) {
    try {
      fs.closeSync(fd);
    } catch {
      // Already closed
    }
    try {
      if (fs.existsSync(tmpOutPath)) fs.unlinkSync(tmpOutPath);
    } catch {
      // Ignore temp cleanup error
    }
    throw err;
  }

  return plan.stats;
}

export interface EtiquetteHostAdapter {
  planTargets: (payload: {
    scope: EtiquetteScope;
    trackIndices?: number[];
  }) => Promise<{ ok: boolean; scope: EtiquetteScope; targets: EtiquetteRenderTarget[] }>;
  renderTracks: (payload: {
    targets: EtiquetteRenderTarget[];
    presetPath: string;
  }) => Promise<{ ok: boolean; renderedCount: number; notRestored: string[] }>;
  placeLeveled: (payload: {
    placements: EtiquettePlacementSpan[];
    mode: EtiquetteDestMode;
    destIndex?: number | null;
    merge?: EtiquetteMergeMode;
    binName?: string;
  }) => Promise<{
    ok: boolean;
    placedCount: number;
    skippedForeignCount: number;
    destTrackIndex: number;
    destTrackName: string;
    placements: EtiquettePlacementSpan[];
    notRestored: string[];
  }>;
}

export interface RunEtiquettePipelineParams {
  projectPath: string | null;
  sequenceName: string | null;
  scope: EtiquetteScope;
  trackIndices?: number[];
  mode: EtiquetteDestMode;
  merge: EtiquetteMergeMode;
  destIndex?: number | null;
  dspOptions: EtiquetteDspOptions;
  host: EtiquetteHostAdapter;
  language?: AlbertLanguage;
  presetPathOverride?: string | null;
  fallbackRootDir?: string;
  cancelToken?: EtiquetteCancelToken;
  onProgress?: (ev: EtiquetteProgressEvent) => void;
}

export async function runEtiquettePipeline(
  params: RunEtiquettePipelineParams,
): Promise<EtiquetteRunSummary> {
  const fs = getNodeModule('fs');
  const os = getNodeModule('os');
  const path = getNodeModule('path');
  const lang = params.language;

  const presetPath = params.presetPathOverride || resolvePremiereWavPresetPath();
  if (!presetPath || !fs.existsSync(presetPath)) {
    throw new Error(
      pickLocale(
        lang,
        'Premiere native WAV preset (3F3F3F3F_57415645) was not found on this system.',
        'Preset WAV nativo do Premiere (3F3F3F3F_57415645) não foi encontrado no sistema.',
      ),
    );
  }

  params.onProgress?.({
    stage: 'planning',
    percent: 5,
    detail: pickLocale(lang, 'Analyzing tracks and clips...', 'Analisando trilhas e clipes...'),
  });
  if (params.cancelToken?.cancelled) throw new EtiquetteCancelledError();

  const planRes = await params.host.planTargets({
    scope: params.scope,
    trackIndices: params.trackIndices,
  });
  const targets = planRes.targets || [];
  if (targets.length === 0) {
    throw new Error(
      pickLocale(
        lang,
        'No valid audio clips or active tracks found for leveling.',
        'Nenhum trecho de áudio válido selecionado ou ativo nas trilhas escolhidas.',
      ),
    );
  }

  const outputDir = resolveEtiquetteOutputDir(
    params.projectPath,
    params.sequenceName,
    params.fallbackRootDir,
  );
  fs.mkdirSync(outputDir, { recursive: true });

  const tmpRenderDir = fs.mkdtempSync(path.join(os.tmpdir(), 'albert-etiquette-'));
  const targetsWithTemp = targets.map((t, idx) => ({
    ...t,
    wavPath: path.join(tmpRenderDir, `render_${idx + 1}_${sanitizeEtiquetteSegment(t.label)}.wav`),
  }));

  try {
    params.onProgress?.({
      stage: 'rendering',
      percent: 15,
      detail: pickLocale(
        lang,
        `Exporting ${targetsWithTemp.length} segment(s) from Premiere...`,
        `Renderizando ${targetsWithTemp.length} trecho(s) do Premiere...`,
      ),
    });
    if (params.cancelToken?.cancelled) throw new EtiquetteCancelledError();

    const renderRes = await params.host.renderTracks({
      targets: targetsWithTemp,
      presetPath,
    });
    if (params.cancelToken?.cancelled) throw new EtiquetteCancelledError();

    const statsList: EtiquetteRunStats[] = [];
    const placements: EtiquettePlacementSpan[] = [];
    const usedNames = new Map<string, number>();

    for (let i = 0; i < targetsWithTemp.length; i += 1) {
      const target = targetsWithTemp[i];
      const baseSeg = sanitizeEtiquetteSegment(target.label || `Audio_${i + 1}`);
      const prevCount = usedNames.get(baseSeg.toLowerCase()) ?? 0;
      usedNames.set(baseSeg.toLowerCase(), prevCount + 1);
      const fileStem = prevCount > 0 ? `${baseSeg}_${prevCount + 1}` : baseSeg;
      const outPath = path.join(outputDir, `${fileStem}_etiquette.wav`);

      const itemBasePct = 25 + (i / targetsWithTemp.length) * 60;
      const itemSpanPct = 60 / targetsWithTemp.length;

      const stats = processEtiquetteWavFile(target.wavPath, outPath, params.dspOptions, {
        cancelToken: params.cancelToken,
        onProgress: (phase, ratio) => {
          const offset = phase === 'analyzing' ? ratio * 0.5 : 0.5 + ratio * 0.5;
          params.onProgress?.({
            stage: phase,
            percent: Math.round(itemBasePct + offset * itemSpanPct),
            detail: `${target.label} (${
              phase === 'analyzing'
                ? pickLocale(lang, 'Analyzing', 'Analisando')
                : pickLocale(lang, 'Leveling', 'Nivelando')
            })`,
          });
        },
      });

      statsList.push(stats);
      placements.push({
        startTicks: target.startTicks,
        endTicks: target.endTicks,
        outPath,
        sourceTrackIndex: target.trackIndex,
      });
    }

    if (params.cancelToken?.cancelled) throw new EtiquetteCancelledError();
    params.onProgress?.({
      stage: 'placing',
      percent: 90,
      detail: pickLocale(
        lang,
        'Placing leveled audio on timeline...',
        'Posicionando áudio nivelado na timeline...',
      ),
    });

    const placeRes = await params.host.placeLeveled({
      placements,
      mode: params.mode,
      destIndex: params.destIndex,
      merge: params.merge,
      binName: 'Etiquette',
    });

    params.onProgress?.({
      stage: 'placing',
      percent: 100,
      detail: pickLocale(lang, 'Done', 'Concluído'),
    });

    return {
      outputDir,
      processedCount: statsList.length,
      replacedCount: placeRes.placedCount,
      skippedForeignCount: placeRes.skippedForeignCount,
      destTrackName: placeRes.destTrackName,
      notRestored: [...(renderRes.notRestored ?? []), ...(placeRes.notRestored ?? [])],
      stats: statsList,
      completedAt: new Date().toISOString(),
    };
  } finally {
    try {
      fs.rmSync(tmpRenderDir, { recursive: true, force: true });
    } catch {
      // Best-effort temp WAV cleanup
    }
  }
}
