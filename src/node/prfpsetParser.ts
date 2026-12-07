import type {
  ClipEffectKeyframeSpec,
  ClipEffectParamKind,
  EffectPresetComponentSnapshot,
  EffectPresetParamSnapshot,
  EffectStackPreset,
} from '../shared/types';
import { getNodeModule, getNodeProcess } from './fsBridge';

const TICKS_PER_SECOND = 254016000000;

interface XmlObjectEntry {
  tag: string;
  body: string;
}

function unescapeXml(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function extractTagText(body: string, tagName: string): string | null {
  const re = new RegExp(`<${tagName}>([\\s\\S]*?)<\\/${tagName}>`);
  const m = re.exec(body);
  return m ? unescapeXml(m[1].trim()) : null;
}

function extractObjectRef(body: string, tagName: string): string | null {
  const re = new RegExp(`<${tagName}\\s+ObjectRef="(\\d+)"\\s*\\/?>`);
  const m = re.exec(body);
  return m ? m[1] : null;
}

function extractIndexedRefs(body: string, containerTag: string, itemTag: string): string[] {
  const contRe = new RegExp(`<${containerTag}[^>]*>([\\s\\S]*?)<\\/${containerTag}>`);
  const cm = contRe.exec(body);
  if (!cm) return [];
  const entries: Array<{ idx: number; ref: string }> = [];
  const itemRe = new RegExp(`<${itemTag}\\s+Index="(\\d+)"\\s+ObjectRef="(\\d+)"\\s*\\/?>`, 'g');
  let im: RegExpExecArray | null;
  while ((im = itemRe.exec(cm[1])) !== null) {
    entries.push({ idx: Number(im[1]), ref: im[2] });
  }
  entries.sort((a, b) => a.idx - b.idx);
  return entries.map((e) => e.ref);
}

function decodeArgb64(raw: string): [number, number, number, number] {
  try {
    const val = BigInt(raw.trim());
    const a = Number((val >> 48n) & 0xffffn) >> 8;
    const r = Number((val >> 32n) & 0xffffn) >> 8;
    const g = Number((val >> 16n) & 0xffffn) >> 8;
    const b = Number(val & 0xffffn) >> 8;
    return [a, r, g, b];
  } catch {
    return [255, 255, 255, 255];
  }
}

function parseParamValueByType(
  rawVal: string,
  tagName: string,
  controlType: number,
): { kind: ClipEffectParamKind; value: unknown; colorValue?: [number, number, number, number] } {
  const cleaned = rawVal.trim();
  if (tagName === 'PointComponentParam' || cleaned.includes(':')) {
    const parts = cleaned.includes(':') ? cleaned.split(':') : cleaned.split(',');
    const x = parseFloat(parts[0] ?? '0.5');
    const y = parseFloat(parts[1] ?? '0.5');
    return {
      kind: 'point2d',
      value: [Number.isFinite(x) ? x : 0.5, Number.isFinite(y) ? y : 0.5],
    };
  }
  if (controlType === 5) {
    const rgba = decodeArgb64(cleaned);
    return { kind: 'color', value: 0, colorValue: rgba };
  }
  if (
    controlType === 4 ||
    controlType === 11 ||
    controlType === 12 ||
    controlType === 16 ||
    cleaned === 'true' ||
    cleaned === 'false'
  ) {
    return { kind: 'boolean', value: cleaned === 'true' || cleaned === '1' };
  }
  const num = parseFloat(cleaned);
  if (Number.isFinite(num)) {
    return { kind: 'number', value: num };
  }
  return { kind: 'opaque', value: cleaned };
}

function parseKeyframeEntry(rawkf: string): string[] {
  return rawkf.split(',').map((s) => s.trim());
}

function parseOptFiniteNumber(raw: string | undefined): number | undefined {
  if (raw === undefined || raw === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

function resolveParamDisplayName(
  body: string,
  paramIndex: number,
  compMatchName?: string,
): string {
  const explicit = extractTagText(body, 'Name');
  if (explicit) return explicit;
  if (compMatchName === 'AE.ADBE Geometry2') {
    const paramId = extractTagText(body, 'ParameterID');
    if (paramId === '11' || paramIndex === 2) return 'Uniform Scale';
    if (paramId === '9' || paramIndex === 9) return "Use Composition's Shutter Angle";
  }
  return `Param ${paramIndex + 1}`;
}

function parseParamBlock(
  obj: XmlObjectEntry,
  paramIndex: number,
  anchorInTicks: number,
  anchorOutTicks: number,
  compMatchName?: string,
): { param: EffectPresetParamSnapshot | null; isMaskParam?: boolean } {
  if (obj.tag === 'ArbVideoComponentParam') {
    const name = resolveParamDisplayName(obj.body, paramIndex, compMatchName);
    if (/mask|m[aá]scara|masque|maske/i.test(name)) {
      return { param: null, isMaskParam: true };
    }
    return {
      param: {
        paramIndex,
        displayName: name,
        kind: 'opaque',
        value: null,
        isTimeVarying: false,
      },
    };
  }

  const name = resolveParamDisplayName(obj.body, paramIndex, compMatchName);
  const pct = Number(extractTagText(obj.body, 'ParameterControlType') ?? '0');
  const isTimeVarying = extractTagText(obj.body, 'IsTimeVarying') === 'true';
  const startKf = extractTagText(obj.body, 'StartKeyframe');
  const currentVal = extractTagText(obj.body, 'CurrentValue');
  const keyframesRaw = extractTagText(obj.body, 'Keyframes') || '';

  let rawBaseVal = currentVal ?? '0';
  if (startKf) {
    const parts = parseKeyframeEntry(startKf);
    if (parts.length >= 2) {
      rawBaseVal = parts[1];
    }
  }

  const decoded = parseParamValueByType(rawBaseVal, obj.tag, pct);

  let keyframes: ClipEffectKeyframeSpec[] | undefined;
  const span = anchorOutTicks - anchorInTicks;
  const presetSpanSeconds = span / TICKS_PER_SECOND;
  if (isTimeVarying && keyframesRaw.length > 0) {
    const chunks = keyframesRaw
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean);
    const list: Array<{ ticksNum: number; spec: ClipEffectKeyframeSpec }> = [];
    for (const chunk of chunks) {
      const cols = parseKeyframeEntry(chunk);
      if (cols.length < 2) continue;
      const ticks = Number(cols[0]);
      if (!Number.isFinite(ticks)) continue;
      const valDecoded = parseParamValueByType(cols[1], obj.tag, pct);
      const interp = parseOptFiniteNumber(cols[2]) ?? 5;
      const offsetRatio = span > 0 ? (ticks - anchorInTicks) / span : 0;
      const relSeconds = (ticks - anchorInTicks) / TICKS_PER_SECOND;
      const outOffsetSeconds = (anchorOutTicks - ticks) / TICKS_PER_SECOND;
      const spec: ClipEffectKeyframeSpec = {
        offsetRatio,
        relSeconds,
        outOffsetSeconds,
        presetSpanSeconds,
        value: valDecoded.kind === 'color' ? valDecoded.colorValue : valDecoded.value,
        interp,
      };
      const temporalFlags = parseOptFiniteNumber(cols[3]);
      const inVelocity = parseOptFiniteNumber(cols[4]);
      const inInfluence = parseOptFiniteNumber(cols[5]);
      const outVelocity = parseOptFiniteNumber(cols[6]);
      const outInfluence = parseOptFiniteNumber(cols[7]);
      const spatialInterp = parseOptFiniteNumber(cols[8]);
      const spatialFlags = parseOptFiniteNumber(cols[9]);
      const inTanX = parseOptFiniteNumber(cols[10]);
      const inTanY = parseOptFiniteNumber(cols[11]);
      const outTanX = parseOptFiniteNumber(cols[12]);
      const outTanY = parseOptFiniteNumber(cols[13]);

      if (temporalFlags !== undefined) spec.temporalFlags = temporalFlags;
      if (inVelocity !== undefined) spec.inVelocity = inVelocity;
      if (inInfluence !== undefined) spec.inInfluence = inInfluence;
      if (outVelocity !== undefined) spec.outVelocity = outVelocity;
      if (outInfluence !== undefined) spec.outInfluence = outInfluence;
      if (spatialInterp !== undefined) spec.spatialInterp = spatialInterp;
      if (spatialFlags !== undefined) spec.spatialFlags = spatialFlags;
      if (inTanX !== undefined) spec.inTanX = inTanX;
      if (inTanY !== undefined) spec.inTanY = inTanY;
      if (outTanX !== undefined) spec.outTanX = outTanX;
      if (outTanY !== undefined) spec.outTanY = outTanY;

      list.push({ ticksNum: ticks, spec });
    }
    if (list.length > 0) {
      list.sort((a, b) => a.ticksNum - b.ticksNum);
      keyframes = list.map((item) => item.spec);
    }
  }

  return {
    param: {
      paramIndex,
      displayName: name,
      kind: decoded.kind,
      value: decoded.value,
      colorValue: decoded.colorValue,
      isTimeVarying,
      keyframes,
    },
  };
}

export function decodePrfpsetBuffer(buf: Buffer): string {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.subarray(2).toString('utf16le').replace(/^\uFEFF/, '');
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.from(buf.subarray(2));
    for (let i = 0; i + 1 < swapped.length; i += 2) {
      const tmp = swapped[i];
      swapped[i] = swapped[i + 1];
      swapped[i + 1] = tmp;
    }
    return swapped.toString('utf16le').replace(/^\uFEFF/, '');
  }
  return buf.toString('utf8').replace(/^\uFEFF/, '');
}

export function parsePrfpsetXml(
  xml: string,
  sourceFile = 'Premiere.prfpset',
): EffectStackPreset[] {
  const normalizedXml = typeof xml === 'string' ? xml.replace(/^\uFEFF/, '') : '';
  const objects = new Map<string, XmlObjectEntry>();
  const topRe = /<([A-Za-z0-9_]+)\s+ObjectID="(\d+)"[^>]*>([\s\S]*?)<\/\1>/g;
  let m: RegExpExecArray | null;
  while ((m = topRe.exec(normalizedXml)) !== null) {
    objects.set(m[2], { tag: m[1], body: m[3] });
  }

  const results: EffectStackPreset[] = [];
  const visited = new Set<string>();

  let rootBinId = extractObjectRef(normalizedXml, 'RootBin');
  if (!rootBinId) {
    // Fallback to ObjectID "2" if RootBin not matched
    if (objects.has('2')) rootBinId = '2';
  }
  if (!rootBinId) return results;

  function inferTransitionEdge(presetName: string): 'start' | 'end' | 'auto' {
    if (/\b(out|sa[íi]da|fim|end)\b/i.test(presetName)) {
      return 'end';
    }
    if (/\b(in|entrada|in[íi]cio|start)\b/i.test(presetName)) {
      return 'start';
    }
    return 'auto';
  }

  function pushPreset(
    presetName: string,
    folderPath: string,
    itemId: string,
    components: EffectPresetComponentSnapshot[],
  ): void {
    if (components.length === 0) return;

    const crypto = getNodeModule('crypto');
    const idHash = crypto
      .createHash('sha1')
      .update(`${sourceFile}:${folderPath}:${presetName}:${itemId}`)
      .digest('hex')
      .slice(0, 14);

    const maskLostEffects = components
      .filter((c) => c.maskLost)
      .map((c) => c.displayName);

    results.push({
      id: `prfpset-${idHash}`,
      name: presetName,
      folderPath: folderPath || 'Premiere Presets',
      source: 'prfpset',
      sourceFile,
      createdAt: '',
      components,
      ...(maskLostEffects.length > 0 ? { maskLostEffects } : {}),
    });
  }

  function convertFilterPresetItem(
    presetName: string,
    folderPath: string,
    presetItemId: string,
    itemObj: XmlObjectEntry,
  ): void {
    if (extractTagText(itemObj.body, 'EffectIsShorcut') === 'true') {
      return;
    }
    const presetRefs = extractIndexedRefs(itemObj.body, 'FilterPresets', 'FilterPreset');
    if (presetRefs.length === 0) return;

    const components: EffectPresetComponentSnapshot[] = [];
    for (const fpRef of presetRefs) {
      const fpObj = objects.get(fpRef);
      if (!fpObj) continue;

      const matchName = extractTagText(fpObj.body, 'FilterMatchName') || '';
      const anchorIn = Number(extractTagText(fpObj.body, 'AnchorInPoint') ?? '0');
      const anchorOut = Number(extractTagText(fpObj.body, 'AnchorOutPoint') ?? '0');
      const rawAnchorType = extractTagText(fpObj.body, 'Type');
      const parsedAnchorType =
        rawAnchorType !== null && rawAnchorType !== '' ? Number(rawAnchorType) : NaN;
      const anchorType = Number.isFinite(parsedAnchorType) ? parsedAnchorType : 1;
      const transitionDuration = Number(extractTagText(fpObj.body, 'TransitionDuration') ?? '0');

      const compRef = extractObjectRef(fpObj.body, 'Component');
      const compObj = compRef ? objects.get(compRef) : undefined;
      if (!compObj) continue;

      const mediaType: 'video' | 'audio' =
        compObj.tag === 'AudioFilterComponent' || compObj.tag === 'AudioTransitionComponent'
          ? 'audio'
          : 'video';
      const rawDisplayName = extractTagText(compObj.body, 'DisplayName') || matchName || 'Effect';
      const displayName = rawDisplayName.trim() || rawDisplayName;
      const compMatchName = extractTagText(compObj.body, 'MatchName') || matchName;
      const instanceName = extractTagText(compObj.body, 'InstanceName') || undefined;

      let channelType: number | undefined;
      let channelCount: number | undefined;
      if (compObj.tag === 'AudioFilterComponent') {
        const audioCompRef = extractObjectRef(compObj.body, 'AudioComponent');
        const audioCompObj = audioCompRef ? objects.get(audioCompRef) : undefined;
        if (audioCompObj) {
          const ctRaw = extractTagText(audioCompObj.body, 'ChannelType');
          if (ctRaw !== null && ctRaw !== '') {
            const ctNum = Number(ctRaw);
            if (Number.isFinite(ctNum)) channelType = ctNum;
          }
          const layoutMatches = audioCompObj.body.match(/<channellabel\b/gi);
          if (layoutMatches && layoutMatches.length > 0) {
            channelCount = layoutMatches.length;
          }
        }
      }

      const isTransition =
        compObj.tag === 'VideoTransitionComponent' ||
        compObj.tag === 'AudioTransitionComponent' ||
        (Number.isFinite(transitionDuration) && transitionDuration > 0);
      const effectKind = isTransition
        ? mediaType === 'audio'
          ? 'audioTransition'
          : 'videoTransition'
        : undefined;
      const transitionEdge = isTransition ? inferTransitionEdge(presetName) : undefined;

      const paramRefs = extractIndexedRefs(compObj.body, 'Params', 'Param');
      const params: EffectPresetParamSnapshot[] = [];
      let hasArbitraryData = false;
      let maskLost = false;

      paramRefs.forEach((pRef, idx) => {
        const pObj = objects.get(pRef);
        if (!pObj) return;
        if (pObj.tag === 'ArbVideoComponentParam') {
          hasArbitraryData = true;
        }
        const parsed = parseParamBlock(pObj, idx, anchorIn, anchorOut, compMatchName);
        if (parsed.isMaskParam) maskLost = true;
        if (parsed.param) params.push(parsed.param);
      });

      if (isTransition) {
        const rawReverse = (extractTagText(compObj.body, 'Reverse') || '').trim().toLowerCase();
        if (
          (rawReverse === 'true' || rawReverse === 'false') &&
          !params.some((p) => /reverse|invert|revert/i.test(p.displayName))
        ) {
          params.push({
            paramIndex: params.length,
            displayName: 'Reverse',
            kind: 'boolean',
            value: rawReverse === 'true',
            isTimeVarying: false,
          });
        }
        const rawDirection = (
          extractTagText(compObj.body, 'Direction') ||
          extractTagText(compObj.body, 'TransitionDirection') ||
          ''
        ).trim();
        if (
          rawDirection &&
          !params.some((p) => /direction|direcao|direção|edge|orienta/i.test(p.displayName))
        ) {
          const dirNum = Number(rawDirection);
          params.push({
            paramIndex: params.length,
            displayName: 'Direction',
            kind: Number.isFinite(dirNum) ? 'number' : 'opaque',
            value: Number.isFinite(dirNum) ? dirNum : rawDirection,
            isTimeVarying: false,
          });
        }
      }

      components.push({
        displayName,
        matchName: compMatchName,
        instanceName,
        mediaType,
        effectKind,
        transitionDurationTicks:
          isTransition && Number.isFinite(transitionDuration) && transitionDuration > 0
            ? transitionDuration
            : undefined,
        transitionEdge,
        anchorType,
        hasArbitraryData,
        ...(maskLost ? { maskLost: true } : {}),
        ...(channelType !== undefined ? { channelType } : {}),
        ...(channelCount !== undefined ? { channelCount } : {}),
        params,
      });
    }

    pushPreset(presetName, folderPath, presetItemId, components);
  }

  function convertTransitionItem(
    presetName: string,
    folderPath: string,
    itemId: string,
    itemObj: XmlObjectEntry,
  ): void {
    const matchName = extractTagText(itemObj.body, 'MatchName') || '';
    if (!matchName) return;

    const rawMediaType = (extractTagText(itemObj.body, 'MediaType') || '').toLowerCase();
    const mediaType: 'video' | 'audio' =
      rawMediaType === 'audio' || rawMediaType === '80b8e3d5-6dca-4195-aefb-cb5f407ab009'
        ? 'audio'
        : 'video';
    const rawDisplayName = extractTagText(itemObj.body, 'DisplayName') || presetName || matchName;
    const displayName = rawDisplayName.trim() || rawDisplayName;
    const transitionDuration = Number(extractTagText(itemObj.body, 'TransitionDuration') ?? '0');

    const params: EffectPresetParamSnapshot[] = [];
    const compRef = extractObjectRef(itemObj.body, 'Component');
    const compObj = compRef ? objects.get(compRef) : undefined;
    const paramSourceBody = compObj ? compObj.body : itemObj.body;
    const paramRefs = extractIndexedRefs(paramSourceBody, 'Params', 'Param');
    paramRefs.forEach((pRef, idx) => {
      const pObj = objects.get(pRef);
      if (!pObj) return;
      const parsed = parseParamBlock(pObj, idx, 0, transitionDuration || 0, matchName);
      if (parsed.param) params.push(parsed.param);
    });
    const rawReverse = (
      extractTagText(paramSourceBody, 'Reverse') ||
      extractTagText(itemObj.body, 'Reverse') ||
      ''
    )
      .trim()
      .toLowerCase();
    if (
      (rawReverse === 'true' || rawReverse === 'false') &&
      !params.some((p) => /reverse|invert|revert/i.test(p.displayName))
    ) {
      params.push({
        paramIndex: params.length,
        displayName: 'Reverse',
        kind: 'boolean',
        value: rawReverse === 'true',
        isTimeVarying: false,
      });
    }

    pushPreset(presetName, folderPath, itemId, [
      {
        displayName,
        matchName,
        mediaType,
        effectKind: mediaType === 'audio' ? 'audioTransition' : 'videoTransition',
        transitionDurationTicks:
          Number.isFinite(transitionDuration) && transitionDuration > 0
            ? transitionDuration
            : undefined,
        transitionEdge: inferTransitionEdge(presetName),
        params,
      },
    ]);
  }

  function walkBin(objectId: string, pathSegments: string[]): void {
    if (visited.has(objectId)) return;
    visited.add(objectId);

    const obj = objects.get(objectId);
    if (!obj) return;

    if (obj.tag === 'BinTreeItem') {
      const binName = extractTagText(obj.body, 'Name') || '';
      const isStructuralRoot =
        binName === 'Root' ||
        binName === 'Presets' ||
        binName === 'Predefinições';
      const nextSegments = isStructuralRoot || !binName
        ? pathSegments
        : [...pathSegments, binName];

      const childRefs = extractIndexedRefs(obj.body, 'Items', 'Item');
      for (const childRef of childRefs) {
        walkBin(childRef, nextSegments);
      }
      return;
    }

    if (obj.tag === 'TreeItem') {
      const rawPresetName = extractTagText(obj.body, 'Name') || 'Unnamed Preset';
      const presetName = rawPresetName.trim() || rawPresetName;
      const dataRef = extractObjectRef(obj.body, 'Data');
      if (!dataRef) return;
      const dataObj = objects.get(dataRef);
      if (!dataObj) return;
      if (dataObj.tag === 'FilterPresetItem') {
        convertFilterPresetItem(presetName, pathSegments.join(' / '), dataRef, dataObj);
      } else if (dataObj.tag === 'TransitionItem') {
        convertTransitionItem(presetName, pathSegments.join(' / '), dataRef, dataObj);
      }
    }
  }

  walkBin(rootBinId, []);
  return results;
}

export function discoverPremierePresetFiles(extraPaths: string[] = []): string[] {
  const fs = getNodeModule('fs');
  const path = getNodeModule('path');
  const os = getNodeModule('os');
  const proc = getNodeProcess();

  const seen = new Set<string>();
  const found: string[] = [];

  const addIfExists = (filePath: string) => {
    const resolved = path.resolve(filePath);
    const key = resolved.toLowerCase();
    if (!seen.has(key) && fs.existsSync(resolved)) {
      seen.add(key);
      found.push(resolved);
    }
  };

  for (const extra of extraPaths) {
    if (extra) addIfExists(extra);
  }

  // Scan user's Premiere Pro profile folder (pick highest version first so we avoid duplicates)
  const userProfile = proc.env.USERPROFILE || os.homedir();
  const docsPpro = path.join(userProfile, 'Documents', 'Adobe', 'Premiere Pro');
  if (fs.existsSync(docsPpro)) {
    let versionDirs: string[] = [];
    try {
      versionDirs = fs
        .readdirSync(docsPpro, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort((a, b) => parseFloat(b) - parseFloat(a));
    } catch {
      versionDirs = [];
    }

    for (const ver of versionDirs) {
      const verPath = path.join(docsPpro, ver);
      let addedFromThisVer = false;
      try {
        for (const sub of fs.readdirSync(verPath, { withFileTypes: true })) {
          if (!sub.isDirectory()) continue;
          const prfpsetFile = path.join(
            verPath,
            sub.name,
            'Effect Presets and Custom Items.prfpset',
          );
          if (fs.existsSync(prfpsetFile)) {
            addIfExists(prfpsetFile);
            addedFromThisVer = true;
          }
        }
      } catch {
        // ignore unreadable directories
      }
      if (addedFromThisVer) break; // Highest Premiere version's profile presets already captured
    }
  }

  return found;
}

export function parsePrfpsetXmlStrict(
  xml: string,
  sourceFile = 'Premiere.prfpset',
): EffectStackPreset[] {
  const normalizedXml = typeof xml === 'string' ? xml.replace(/^\uFEFF/, '').trim() : '';
  if (!normalizedXml || !/<PremiereData\b/i.test(normalizedXml)) {
    throw new Error(`Invalid .prfpset XML (missing <PremiereData>): ${sourceFile}`);
  }
  const hasObjects = /<[A-Za-z0-9_]+\s+ObjectID="\d+"/.test(normalizedXml);
  if (!hasObjects) {
    throw new Error(`Invalid .prfpset XML (no indexed Premiere objects): ${sourceFile}`);
  }
  return parsePrfpsetXml(normalizedXml, sourceFile);
}

export function loadPremierePresetFileStrict(filePath: string): EffectStackPreset[] {
  const fs = getNodeModule('fs');
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing .prfpset file: ${filePath}`);
  }
  const rawBuf = fs.readFileSync(filePath);
  const xml = decodePrfpsetBuffer(rawBuf);
  return parsePrfpsetXmlStrict(xml, filePath);
}

export function loadAllPremierePresets(extraPaths: string[] = []): EffectStackPreset[] {
  const fs = getNodeModule('fs');
  const files = discoverPremierePresetFiles(extraPaths);
  const all: EffectStackPreset[] = [];
  for (const f of files) {
    try {
      const xml = decodePrfpsetBuffer(fs.readFileSync(f));
      all.push(...parsePrfpsetXml(xml, f));
    } catch {
      // Skip malformed preset files
    }
  }
  return all;
}
