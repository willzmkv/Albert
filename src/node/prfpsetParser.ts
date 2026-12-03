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
    const parts = cleaned.split(':');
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

function parseParamBlock(
  obj: XmlObjectEntry,
  paramIndex: number,
  anchorInTicks: number,
  anchorOutTicks: number,
): EffectPresetParamSnapshot | null {
  if (obj.tag === 'ArbVideoComponentParam') {
    const name = extractTagText(obj.body, 'Name') || `Param ${paramIndex + 1}`;
    return {
      paramIndex,
      displayName: name,
      kind: 'opaque',
      value: null,
      isTimeVarying: false,
    };
  }

  const name = extractTagText(obj.body, 'Name') || `Param ${paramIndex + 1}`;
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
  if (isTimeVarying && keyframesRaw.length > 0) {
    const chunks = keyframesRaw
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean);
    const list: ClipEffectKeyframeSpec[] = [];
    for (const chunk of chunks) {
      const cols = parseKeyframeEntry(chunk);
      if (cols.length < 2) continue;
      const ticks = Number(cols[0]);
      if (!Number.isFinite(ticks)) continue;
      const valDecoded = parseParamValueByType(cols[1], obj.tag, pct);
      const interp = Number(cols[2] ?? '5');
      const offsetRatio =
        span > 0 ? Math.max(0, Math.min(1, (ticks - anchorInTicks) / span)) : 0;
      const relSeconds = (ticks - anchorInTicks) / TICKS_PER_SECOND;
      list.push({
        offsetRatio,
        relSeconds,
        value: valDecoded.kind === 'color' ? valDecoded.colorValue : valDecoded.value,
        interp: Number.isFinite(interp) ? interp : 5,
      });
    }
    if (list.length > 0) {
      keyframes = list;
    }
  }

  return {
    paramIndex,
    displayName: name,
    kind: decoded.kind,
    value: decoded.value,
    colorValue: decoded.colorValue,
    isTimeVarying,
    keyframes,
  };
}

export function parsePrfpsetXml(
  xml: string,
  sourceFile = 'Premiere.prfpset',
): EffectStackPreset[] {
  const objects = new Map<string, XmlObjectEntry>();
  const topRe = /<([A-Za-z0-9_]+)\s+ObjectID="(\d+)"[^>]*>([\s\S]*?)<\/\1>/g;
  let m: RegExpExecArray | null;
  while ((m = topRe.exec(xml)) !== null) {
    objects.set(m[2], { tag: m[1], body: m[3] });
  }

  const results: EffectStackPreset[] = [];
  const visited = new Set<string>();

  let rootBinId = extractObjectRef(xml, 'RootBin');
  if (!rootBinId) {
    // Fallback to ObjectID "2" if RootBin not matched
    if (objects.has('2')) rootBinId = '2';
  }
  if (!rootBinId) return results;

  function convertFilterPresetItem(
    presetName: string,
    folderPath: string,
    presetItemId: string,
    itemObj: XmlObjectEntry,
  ): void {
    const presetRefs = extractIndexedRefs(itemObj.body, 'FilterPresets', 'FilterPreset');
    if (presetRefs.length === 0) return;

    const components: EffectPresetComponentSnapshot[] = [];
    for (const fpRef of presetRefs) {
      const fpObj = objects.get(fpRef);
      if (!fpObj) continue;

      const matchName = extractTagText(fpObj.body, 'FilterMatchName') || '';
      const anchorIn = Number(extractTagText(fpObj.body, 'AnchorInPoint') ?? '0');
      const anchorOut = Number(extractTagText(fpObj.body, 'AnchorOutPoint') ?? '0');
      const anchorType = Number(extractTagText(fpObj.body, 'Type') ?? '1');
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

      const isTransition =
        compObj.tag === 'VideoTransitionComponent' ||
        compObj.tag === 'AudioTransitionComponent' ||
        (Number.isFinite(transitionDuration) && transitionDuration > 0);
      const effectKind = isTransition
        ? mediaType === 'audio'
          ? 'audioTransition'
          : 'videoTransition'
        : undefined;
      let transitionEdge: 'start' | 'end' | 'auto' | undefined;
      if (isTransition) {
        if (/\b(out|sa[íi]da|fim|end)\b/i.test(presetName)) {
          transitionEdge = 'end';
        } else if (/\b(in|entrada|in[íi]cio|start)\b/i.test(presetName)) {
          transitionEdge = 'start';
        } else {
          transitionEdge = 'auto';
        }
      }

      const paramRefs = extractIndexedRefs(compObj.body, 'Params', 'Param');
      const params: EffectPresetParamSnapshot[] = [];
      let hasArbitraryData = false;

      paramRefs.forEach((pRef, idx) => {
        const pObj = objects.get(pRef);
        if (!pObj) return;
        if (pObj.tag === 'ArbVideoComponentParam') {
          hasArbitraryData = true;
        }
        const parsed = parseParamBlock(pObj, idx, anchorIn, anchorOut);
        if (parsed) params.push(parsed);
      });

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
        params,
      });
    }

    if (components.length === 0) return;

    const crypto = getNodeModule('crypto');
    const idHash = crypto
      .createHash('sha1')
      .update(`${sourceFile}:${folderPath}:${presetName}:${presetItemId}`)
      .digest('hex')
      .slice(0, 14);

    results.push({
      id: `prfpset-${idHash}`,
      name: presetName,
      folderPath: folderPath || 'Premiere Presets',
      source: 'prfpset',
      sourceFile,
      createdAt: '',
      components,
    });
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
      const presetName = extractTagText(obj.body, 'Name') || 'Unnamed Preset';
      const dataRef = extractObjectRef(obj.body, 'Data');
      if (!dataRef) return;
      const dataObj = objects.get(dataRef);
      if (dataObj && dataObj.tag === 'FilterPresetItem') {
        convertFilterPresetItem(presetName, pathSegments.join(' / '), dataRef, dataObj);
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
    const versionDirs = fs
      .readdirSync(docsPpro, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort((a, b) => parseFloat(b) - parseFloat(a));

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

export function loadAllPremierePresets(extraPaths: string[] = []): EffectStackPreset[] {
  const fs = getNodeModule('fs');
  const files = discoverPremierePresetFiles(extraPaths);
  const all: EffectStackPreset[] = [];
  for (const f of files) {
    try {
      const xml = fs.readFileSync(f, 'utf8');
      all.push(...parsePrfpsetXml(xml, f));
    } catch {
      // Skip malformed preset files
    }
  }
  return all;
}
