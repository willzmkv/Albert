import {
  MogrtControlType,
  type AlbertLanguage,
  type EnrichedPropertyNode,
  type MogrtControlDef,
  type MogrtDefinition,
  type RawClipParam,
  type RawSelectedClipInfo,
  type RawSelectionState,
  type TextPropertyValue,
} from '../../shared/types';
import { pickLocale } from '../../shared/i18n';
import {
  decodeTextParamJson,
  dropdownToUi,
  intersectClipParamNames,
  pointNormalizedToPixels,
  premiere255ToColor01,
} from '../../jsx/mogrtCodecs';

function inferControlType(param: RawClipParam): MogrtControlType {
  if (param.isColor) return MogrtControlType.Color;
  if (param.isTextJson) return MogrtControlType.Text;
  if (typeof param.value === 'boolean') return MogrtControlType.Checkbox;
  if (Array.isArray(param.value) && param.value.length === 2) return MogrtControlType.Point2D;
  if (typeof param.value === 'number') return MogrtControlType.Slider;
  return MogrtControlType.Comment;
}

function decodeParamValue(
  param: RawClipParam,
  ctrl: MogrtControlDef | undefined,
  clip: RawSelectedClipInfo,
  def: MogrtDefinition | null,
): unknown {
  const cType = ctrl?.type ?? inferControlType(param);

  if (cType === MogrtControlType.Color && param.colorValue) {
    return premiere255ToColor01(param.colorValue);
  }
  if (cType === MogrtControlType.Text && typeof param.value === 'string') {
    try {
      const dec = decodeTextParamJson(param.value);
      const val: TextPropertyValue = {
        text: dec.text,
        fontFamily: dec.fontFamily,
        fontSize: dec.fontSize,
        bold: dec.bold,
        italic: dec.italic,
        variant: dec.variant,
        canEditFont: Boolean(ctrl?.canEditFont || dec.canEditFont),
        canEditSize: Boolean(ctrl?.canEditFontSize || dec.canEditSize),
        canEditStyle: Boolean(ctrl?.canEditFontStyle || dec.canEditStyle),
      };
      return val;
    } catch {
      return param.value;
    }
  }
  if (cType === MogrtControlType.Dropdown && typeof param.value === 'number') {
    return dropdownToUi(param.value);
  }
  if ((cType === MogrtControlType.Point2D || cType === MogrtControlType.Point2DExt) && Array.isArray(param.value)) {
    return pointNormalizedToPixels(
      param.value.map(Number),
      def?.width ?? 1920,
      def?.height ?? 1080,
    );
  }
  if (ctrl?.isDuration || param.displayName === 'Duration') {
    return clip.durationSeconds;
  }
  return param.value;
}

function matchControlToParam(
  ctrl: MogrtControlDef,
  clip: RawSelectedClipInfo,
  usedParamIndices: Set<number>,
  directAligned: boolean,
): RawClipParam | undefined {
  if (directAligned) {
    const direct = clip.params[ctrl.index];
    if (direct && !usedParamIndices.has(direct.index)) {
      usedParamIndices.add(direct.index);
      return direct;
    }
  }
  const exact = clip.params.find(
    (p) => !usedParamIndices.has(p.index) && p.displayName === ctrl.name,
  );
  if (exact) {
    usedParamIndices.add(exact.index);
    return exact;
  }
  const lowName = ctrl.name.trim().toLowerCase();
  const fuzzy = clip.params.find(
    (p) => !usedParamIndices.has(p.index) && p.displayName.trim().toLowerCase() === lowName,
  );
  if (fuzzy) {
    usedParamIndices.add(fuzzy.index);
    return fuzzy;
  }
  return undefined;
}

function buildSingleClipNodes(
  clip: RawSelectedClipInfo,
  def: MogrtDefinition | null,
): EnrichedPropertyNode[] {
  if (def && def.controls.length > 0) {
    const directAligned =
      def.controls.length === clip.params.length &&
      def.controls.every(
        (ctrl) =>
          ctrl.type === MogrtControlType.Group ||
          clip.params[ctrl.index]?.displayName === ctrl.name,
      );

    const nodeById = new Map<string, EnrichedPropertyNode>();
    const childIdSet = new Set<string>();
    const usedParamIndices = new Set<number>();

    for (const ctrl of def.controls) {
      if (ctrl.type === MogrtControlType.Group && ctrl.childrenIds) {
        for (const cid of ctrl.childrenIds) childIdSet.add(cid);
      }
    }

    for (const ctrl of def.controls) {
      if (ctrl.type === MogrtControlType.Group) {
        nodeById.set(ctrl.id, {
          id: `grp-${ctrl.id}`,
          name: ctrl.name,
          kind: 'group',
          children: [],
        });
        continue;
      }

      const param = matchControlToParam(ctrl, clip, usedParamIndices, directAligned);
      if (!param) {
        if (ctrl.type === MogrtControlType.Comment || ctrl.type === MogrtControlType.Media) {
          nodeById.set(ctrl.id, {
            id: `prop-${ctrl.index}-${ctrl.name}`,
            name: ctrl.name,
            kind: 'property',
            controlType: ctrl.type,
            value: ctrl.defaultValue,
            comment: ctrl.comment,
            children: [],
          });
        }
        continue;
      }

      nodeById.set(ctrl.id, {
        id: `prop-${param.index}-${ctrl.name}`,
        name: ctrl.name,
        kind: 'property',
        controlType: ctrl.type,
        paramIndex: param.index,
        rawDisplayName: param.displayName,
        value: decodeParamValue(param, ctrl, clip, def),
        defaultValue: ctrl.defaultValue,
        sliderMin: ctrl.sliderMin,
        sliderMax: ctrl.sliderMax,
        options: ctrl.options,
        comment: ctrl.comment,
        graphicWidth: def.width,
        graphicHeight: def.height,
        isDuration: ctrl.isDuration,
        children: [],
      });
    }

    for (const ctrl of def.controls) {
      if (ctrl.type === MogrtControlType.Group && ctrl.childrenIds) {
        const grp = nodeById.get(ctrl.id);
        if (!grp) continue;
        for (const cid of ctrl.childrenIds) {
          const child = nodeById.get(cid);
          if (child) grp.children.push(child);
        }
      }
    }

    const roots: EnrichedPropertyNode[] = [];
    for (const ctrl of def.controls) {
      if (!childIdSet.has(ctrl.id)) {
        const node = nodeById.get(ctrl.id);
        if (node) roots.push(node);
      }
    }

    for (const param of clip.params) {
      if (usedParamIndices.has(param.index)) continue;
      if (def.controls.some((c) => c.type === MogrtControlType.Group && c.name === param.displayName)) {
        continue;
      }
      const inferred = inferControlType(param);
      roots.push({
        id: `prop-${param.index}-${param.displayName}`,
        name: param.displayName,
        kind: 'property',
        controlType: inferred,
        paramIndex: param.index,
        rawDisplayName: param.displayName,
        value: decodeParamValue(param, undefined, clip, def),
        graphicWidth: def.width,
        graphicHeight: def.height,
        isDuration: param.displayName === 'Duration',
        children: [],
      });
    }

    if (roots.length > 0) {
      return roots;
    }
  }

  return clip.params.map((param) => {
    const inferred = inferControlType(param);
    return {
      id: `prop-${param.index}-${param.displayName}`,
      name: param.displayName,
      kind: 'property',
      controlType: inferred,
      paramIndex: param.index,
      rawDisplayName: param.displayName,
      value: decodeParamValue(param, undefined, clip, def),
      graphicWidth: def?.width ?? 1920,
      graphicHeight: def?.height ?? 1080,
      isDuration: param.displayName === 'Duration',
      children: [],
    };
  });
}

function filterTreeByAllowedNames(
  nodes: EnrichedPropertyNode[],
  allowed: Set<string>,
): EnrichedPropertyNode[] {
  const result: EnrichedPropertyNode[] = [];
  for (const node of nodes) {
    if (node.kind === 'group') {
      const children = filterTreeByAllowedNames(node.children, allowed);
      if (children.length > 0) {
        result.push({ ...node, children });
      }
    } else if (allowed.has(node.rawDisplayName ?? node.name)) {
      result.push(node);
    }
  }
  return result;
}

export function buildEnrichedPropertyTree(
  raw: RawSelectionState,
  resolveDef: (clip: RawSelectedClipInfo) => MogrtDefinition | null,
  language?: AlbertLanguage,
): EnrichedPropertyNode[] {
  if (raw.editableClips.length === 0) return [];

  const firstClip = raw.editableClips[0];
  const firstDef = resolveDef(firstClip);
  let nodes = buildSingleClipNodes(firstClip, firstDef);

  if (raw.editableClips.length > 1) {
    const nameLists = raw.editableClips.map((c) => c.params.map((p) => p.displayName));
    const common = new Set(intersectClipParamNames(nameLists));
    nodes = filterTreeByAllowedNames(nodes, common);
  }

  return [
    {
      id: 'section-controls',
      name: pickLocale(language, 'Template Controls', 'Controles do Template'),
      kind: 'section',
      children: nodes,
    },
  ];
}

export function patchPropertyTreeValue(
  nodes: EnrichedPropertyNode[],
  target: { paramIndex: number; rawDisplayName?: string },
  value: unknown,
  kind: string,
): EnrichedPropertyNode[] {
  let changed = false;
  const next = nodes.map((node) => {
    if (node.kind === 'property') {
      const sameIndex = node.paramIndex === target.paramIndex;
      const sameName =
        !target.rawDisplayName ||
        (node.rawDisplayName ?? node.name) === target.rawDisplayName;
      if (sameIndex && sameName) {
        changed = true;
        const patchedVal =
          kind === 'text' &&
          node.value &&
          typeof node.value === 'object' &&
          value &&
          typeof value === 'object'
            ? { ...(node.value as Record<string, unknown>), ...(value as Record<string, unknown>) }
            : value;
        return { ...node, value: patchedVal };
      }
      return node;
    }
    if (node.children.length > 0) {
      const nextChildren = patchPropertyTreeValue(node.children, target, value, kind);
      if (nextChildren !== node.children) {
        changed = true;
        return { ...node, children: nextChildren };
      }
    }
    return node;
  });
  return changed ? next : nodes;
}
