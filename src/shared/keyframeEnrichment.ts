import type {
  AnimatedPropertiesState,
  ClipEffectKeyframeSpec,
  ClipEffectsSelectionState,
  EffectPresetComponentSnapshot,
  TrayClipEffectSnapshot,
  TrayItem,
} from './types';

export interface UxpInspectedKeyframeMeta {
  ticks: string;
  interp: number;
  temporalFlags?: number;
  inVelocity?: number;
  inInfluence?: number;
  outVelocity?: number;
  outInfluence?: number;
  spatialInterp?: number;
  spatialFlags?: number;
  inTanX?: number;
  inTanY?: number;
  outTanX?: number;
  outTanY?: number;
}

export interface UxpInspectedParamMeta {
  paramIndex: number;
  displayName: string;
  keyframes: UxpInspectedKeyframeMeta[];
}

export interface UxpInspectedComponentMeta {
  chainIndex: number;
  displayName: string;
  matchName: string;
  occurrence: number;
  params: UxpInspectedParamMeta[];
}

export interface UxpInspectedClipMeta {
  trackType: 'video' | 'audio';
  trackIndex: number;
  startTicks: string;
  clipName: string;
  components: UxpInspectedComponentMeta[];
}

const KEYFRAME_TICK_MATCH_TOLERANCE = 2000;

function normalizeTextKey(raw: string | undefined | null): string {
  return String(raw || '').trim().toLowerCase();
}

function findMatchingUxpKeyframe(
  uxpKeyframes: UxpInspectedKeyframeMeta[],
  targetTicks: string | number | undefined,
): UxpInspectedKeyframeMeta | null {
  if (!uxpKeyframes || uxpKeyframes.length === 0 || targetTicks === undefined || targetTicks === null) {
    return null;
  }
  const targetStr = String(targetTicks).trim();
  if (!targetStr) return null;

  for (const uk of uxpKeyframes) {
    if (String(uk.ticks).trim() === targetStr) return uk;
  }

  const targetNum = Number(targetStr);
  if (!Number.isFinite(targetNum)) return null;

  let best: UxpInspectedKeyframeMeta | null = null;
  let bestDist = Infinity;
  for (const uk of uxpKeyframes) {
    const ukNum = Number(uk.ticks);
    if (!Number.isFinite(ukNum)) continue;
    const dist = Math.abs(ukNum - targetNum);
    if (dist <= KEYFRAME_TICK_MATCH_TOLERANCE && dist < bestDist) {
      best = uk;
      bestDist = dist;
    }
  }
  return best;
}

function normalizeScaleAlias(name: string): string {
  const n = normalizeTextKey(name);
  if (n === 'scale height' || n === 'escala' || n === 'altura da escala') return 'scale';
  return n;
}

function findMatchingUxpParam(
  uxpParams: UxpInspectedParamMeta[],
  paramIndex: number,
  displayName: string,
): UxpInspectedParamMeta | null {
  if (!uxpParams || uxpParams.length === 0) return null;
  const wantName = normalizeTextKey(displayName);
  if (wantName) {
    const exactBoth = uxpParams.find(
      (p) => p.paramIndex === paramIndex && normalizeTextKey(p.displayName) === wantName,
    );
    if (exactBoth) return exactBoth;

    const nameMatches = uxpParams.filter((p) => normalizeTextKey(p.displayName) === wantName);
    if (nameMatches.length === 1) return nameMatches[0];
    if (nameMatches.length > 1) {
      return nameMatches.reduce((best, cur) =>
        Math.abs(cur.paramIndex - paramIndex) < Math.abs(best.paramIndex - paramIndex) ? cur : best,
      );
    }

    const wantAlias = normalizeScaleAlias(wantName);
    const aliasMatches = uxpParams.filter((p) => normalizeScaleAlias(p.displayName) === wantAlias);
    if (aliasMatches.length === 1) return aliasMatches[0];
    if (aliasMatches.length > 1) {
      return aliasMatches.reduce((best, cur) =>
        Math.abs(cur.paramIndex - paramIndex) < Math.abs(best.paramIndex - paramIndex) ? cur : best,
      );
    }
  }
  return uxpParams.find((p) => p.paramIndex === paramIndex) ?? null;
}

function findMatchingUxpComponent(
  uxpComponents: UxpInspectedComponentMeta[],
  matchName: string | undefined,
  displayName: string | undefined,
  occurrence: number,
): UxpInspectedComponentMeta | null {
  if (!uxpComponents || uxpComponents.length === 0) return null;
  const wantMatch = normalizeTextKey(matchName);
  const wantDisp = normalizeTextKey(displayName);

  if (wantMatch) {
    const byMatch = uxpComponents.filter((c) => normalizeTextKey(c.matchName) === wantMatch);
    if (byMatch.length > 0) {
      return byMatch.find((c) => c.occurrence === occurrence) ?? byMatch[occurrence] ?? byMatch[0];
    }
  }
  if (wantDisp) {
    const byDisp = uxpComponents.filter((c) => normalizeTextKey(c.displayName) === wantDisp);
    if (byDisp.length > 0) {
      return byDisp[occurrence] ?? byDisp[0];
    }
  }
  return null;
}

function assignOptionalKeyframeMeta(
  target: Partial<ClipEffectKeyframeSpec>,
  uxpKf: UxpInspectedKeyframeMeta,
): void {
  if (typeof uxpKf.interp === 'number' && Number.isFinite(uxpKf.interp)) {
    target.interp = uxpKf.interp;
  }
  const numericFields = [
    'temporalFlags',
    'inVelocity',
    'inInfluence',
    'outVelocity',
    'outInfluence',
    'spatialInterp',
    'spatialFlags',
    'inTanX',
    'inTanY',
    'outTanX',
    'outTanY',
  ] as const;
  for (const field of numericFields) {
    const v = uxpKf[field];
    if (typeof v === 'number' && Number.isFinite(v)) {
      target[field] = v;
    }
  }
}

export function mergeUxpClipIntoComponents<
  TComp extends {
    displayName?: string;
    effectName?: string;
    matchName?: string;
    params?: Array<{
      paramIndex: number;
      displayName: string;
      keyframes?: Array<Pick<ClipEffectKeyframeSpec, 'ticks' | 'interp'> & Partial<ClipEffectKeyframeSpec>>;
    }>;
    properties?: Array<{
      paramIndex: number;
      displayName: string;
      keyframes?: Array<Pick<ClipEffectKeyframeSpec, 'ticks' | 'interp'> & Partial<ClipEffectKeyframeSpec>>;
    }>;
  },
>(components: TComp[], uxpClip: UxpInspectedClipMeta | null | undefined): number {
  if (!uxpClip || !Array.isArray(uxpClip.components) || uxpClip.components.length === 0) {
    return 0;
  }
  let enrichedCount = 0;
  const occByKey = new Map<string, number>();

  for (const comp of components) {
    const compName = comp.displayName ?? comp.effectName;
    const compKey = normalizeTextKey(comp.matchName) || normalizeTextKey(compName);
    const occ = occByKey.get(compKey) ?? 0;
    if (compKey) occByKey.set(compKey, occ + 1);

    const uxpComp = findMatchingUxpComponent(uxpClip.components, comp.matchName, compName, occ);
    if (!uxpComp) continue;

    const paramList = Array.isArray(comp.params)
      ? comp.params
      : Array.isArray(comp.properties)
        ? comp.properties
        : null;
    if (!paramList) continue;

    for (const param of paramList) {
      if (!Array.isArray(param.keyframes) || param.keyframes.length === 0) continue;
      const uxpParam = findMatchingUxpParam(uxpComp.params, param.paramIndex, param.displayName);
      if (!uxpParam) continue;

      for (const kf of param.keyframes) {
        const uxpKf = findMatchingUxpKeyframe(uxpParam.keyframes, kf.ticks);
        if (!uxpKf) continue;
        assignOptionalKeyframeMeta(kf, uxpKf);
        enrichedCount += 1;
      }
    }
  }
  return enrichedCount;
}

export function findMatchingUxpClipForEntry(
  uxpClips: UxpInspectedClipMeta[],
  opts: {
    trackType: 'video' | 'audio';
    absTrackIndex?: number;
    relTrackOffset?: number;
    baseTrackIndex?: number;
    startTicks?: string;
    clipName?: string;
  },
): UxpInspectedClipMeta | null {
  const candidates = uxpClips.filter((c) => c.trackType === opts.trackType);
  if (candidates.length === 0) return null;

  const targetStartNum = opts.startTicks !== undefined ? Number(opts.startTicks) : NaN;
  const expectedTrackIndex =
    typeof opts.absTrackIndex === 'number'
      ? opts.absTrackIndex
      : typeof opts.relTrackOffset === 'number' && typeof opts.baseTrackIndex === 'number'
        ? opts.baseTrackIndex + opts.relTrackOffset
        : NaN;

  let best: UxpInspectedClipMeta | null = null;
  let bestScore = Infinity;
  for (const c of candidates) {
    if (Number.isFinite(expectedTrackIndex) && c.trackIndex !== expectedTrackIndex) continue;
    const cStart = Number(c.startTicks);
    const startDiff =
      Number.isFinite(targetStartNum) && Number.isFinite(cStart)
        ? Math.abs(cStart - targetStartNum)
        : 0;
    if (Number.isFinite(targetStartNum) && startDiff > 5000) continue;
    const namePenalty =
      opts.clipName && normalizeTextKey(opts.clipName) !== normalizeTextKey(c.clipName) ? 1000 : 0;
    const score = startDiff + namePenalty;
    if (score < bestScore) {
      bestScore = score;
      best = c;
    }
  }
  if (best) return best;

  if (candidates.length === 1 && !Number.isFinite(expectedTrackIndex)) {
    return candidates[0];
  }
  return null;
}

export function enrichTrayItemWithUxpKeyframes(
  tray: Omit<TrayItem, 'createdAt' | 'updatedAt'> & { createdAt?: string; updatedAt?: string },
  uxpClips: UxpInspectedClipMeta[],
): number {
  if (!Array.isArray(uxpClips) || uxpClips.length === 0) return 0;
  const videoIndices = uxpClips.filter((c) => c.trackType === 'video').map((c) => c.trackIndex);
  const audioIndices = uxpClips.filter((c) => c.trackType === 'audio').map((c) => c.trackIndex);
  const minVideoTrack = videoIndices.length > 0 ? Math.min(...videoIndices) : 0;
  const minAudioTrack = audioIndices.length > 0 ? Math.min(...audioIndices) : 0;
  const savedStartNum = Number(tray.savedStartTicks || 0);

  let total = 0;
  for (const clip of tray.clips) {
    if (!Array.isArray(clip.effects) || clip.effects.length === 0) continue;
    const startOffsetNum = Number(clip.startOffsetTicks || 0);
    const expectedStart =
      Number.isFinite(savedStartNum) && Number.isFinite(startOffsetNum)
        ? String(Math.round(savedStartNum + startOffsetNum))
        : undefined;
    const trackType: 'video' | 'audio' = clip.isAudio ? 'audio' : 'video';
    const uxpClip = findMatchingUxpClipForEntry(uxpClips, {
      trackType,
      relTrackOffset: clip.isAudio ? clip.audioTrackOffset : clip.videoTrackOffset,
      baseTrackIndex: clip.isAudio ? minAudioTrack : minVideoTrack,
      startTicks: expectedStart,
      clipName: clip.clipName,
    });
    if (!uxpClip) continue;
    total += mergeUxpClipIntoComponents(
      clip.effects as TrayClipEffectSnapshot[],
      uxpClip,
    );
  }
  return total;
}

export function enrichPresetComponentsWithUxpKeyframes(
  components: EffectPresetComponentSnapshot[],
  uxpClips: UxpInspectedClipMeta[],
): number {
  if (!Array.isArray(uxpClips) || uxpClips.length === 0) return 0;
  const primaryClip = uxpClips.find((c) => c.trackType === 'video') ?? uxpClips[0];
  return mergeUxpClipIntoComponents(components, primaryClip);
}

export function enrichClipEffectsStateWithUxpKeyframes(
  state: ClipEffectsSelectionState,
  uxpClips: UxpInspectedClipMeta[],
): number {
  if (!state.clipNodeId || !Array.isArray(uxpClips) || uxpClips.length === 0) return 0;
  const wantType: 'video' | 'audio' = state.mediaType === 'audio' ? 'audio' : 'video';
  const uxpClip =
    findMatchingUxpClipForEntry(uxpClips, {
      trackType: wantType,
      clipName: state.clipName ?? undefined,
    }) ??
    uxpClips.find((c) => c.trackType === wantType) ??
    uxpClips[0];
  return mergeUxpClipIntoComponents(state.components, uxpClip);
}

export function enrichAnimatedPropertiesWithUxpKeyframes(
  state: AnimatedPropertiesState,
  uxpClips: UxpInspectedClipMeta[],
): number {
  if (!state.clipNodeId || !Array.isArray(uxpClips) || uxpClips.length === 0 || state.properties.length === 0) {
    return 0;
  }
  const uxpClip = uxpClips[0];
  let enriched = 0;

  // Group AnimatedPropertyInfo items by componentIndex so component matching uses occurrence order
  const compOrder: number[] = [];
  const byComp = new Map<number, typeof state.properties>();
  for (const prop of state.properties) {
    if (!byComp.has(prop.componentIndex)) {
      compOrder.push(prop.componentIndex);
      byComp.set(prop.componentIndex, []);
    }
    byComp.get(prop.componentIndex)!.push(prop);
  }

  const pseudoComponents = compOrder.map((cIdx) => {
    const props = byComp.get(cIdx)!;
    return {
      displayName: props[0].componentName,
      matchName: '',
      properties: props.map((p) => ({
        paramIndex: p.paramIndex,
        displayName: p.displayName,
        keyframes: p.keys.map((k) => ({
          ticks: k.ticks,
          offsetRatio: 0,
          relSeconds: typeof k.seconds === 'number' ? k.seconds : 0,
          value: k.value,
          interp: k.interp,
          _origKeyRef: k,
        })),
      })),
    };
  });

  enriched = mergeUxpClipIntoComponents(pseudoComponents, uxpClip);
  if (enriched > 0) {
    for (const comp of pseudoComponents) {
      for (const prop of comp.properties) {
        for (const kf of prop.keyframes) {
          if (typeof kf.interp === 'number' && Number.isFinite(kf.interp)) {
            kf._origKeyRef.interp = kf.interp;
          }
        }
      }
    }
  }
  return enriched;
}

export function buildTrayComponentsHaveKeyframes(
  components:
    | Array<{
        params?: Array<{ keyframes?: unknown[] }>;
        properties?: Array<{ keyframes?: unknown[] }>;
      }>
    | undefined,
): boolean {
  if (!Array.isArray(components)) return false;
  for (const comp of components) {
    const list = Array.isArray(comp?.params)
      ? comp.params
      : Array.isArray(comp?.properties)
        ? comp.properties
        : null;
    if (!list) continue;
    for (const p of list) {
      if (Array.isArray(p?.keyframes) && p.keyframes.length > 0) return true;
    }
  }
  return false;
}

export function lookupCachedKeyframeInterp(
  state: ClipEffectsSelectionState | null | undefined,
  componentIndex: number,
  paramIndex: number,
  oldTicks: string,
): number | undefined {
  if (!state) return undefined;
  const comp = state.components.find((c) => c.componentIndex === componentIndex);
  if (!comp) return undefined;
  const param = comp.properties.find((p) => p.paramIndex === paramIndex);
  if (!param || !Array.isArray(param.keyframes)) return undefined;
  const want = String(oldTicks).trim();
  const exact = param.keyframes.find((k) => String(k.ticks ?? '').trim() === want);
  if (exact && typeof exact.interp === 'number' && Number.isFinite(exact.interp)) {
    return exact.interp;
  }
  const wantNum = Number(want);
  if (!Number.isFinite(wantNum)) return undefined;
  for (const k of param.keyframes) {
    const kt = Number(k.ticks);
    if (Number.isFinite(kt) && Math.abs(kt - wantNum) <= KEYFRAME_TICK_MATCH_TOLERANCE) {
      if (typeof k.interp === 'number' && Number.isFinite(k.interp)) {
        return k.interp;
      }
    }
  }
  return undefined;
}
