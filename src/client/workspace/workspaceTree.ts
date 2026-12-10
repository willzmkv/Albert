import { pickLocale } from '../../shared/i18n';
import type { AlbertLanguage } from '../../shared/types';

export type WorkspaceModuleId =
  | 'browse'
  | 'edit'
  | 'effects'
  | 'controls'
  | 'curves'
  | 'etiquette'
  | 'folio'
  | 'plates'
  | 'trays'
  | 'valet';
export type SplitDirection = 'horizontal' | 'vertical';
export type WorkspaceDropZone = 'center' | 'left' | 'right' | 'top' | 'bottom';
export type EffectsSubViewMode = 'presets' | 'catalog' | 'plates';
export type WorkspacePresetId =
  | 'single'
  | 'controls-curves'
  | 'effects-controls'
  | 'effects-curves'
  | 'edit-curves'
  | 'etiquette-folio'
  | 'studio';

export interface WorkspaceTabSpec {
  id: string;
  module: WorkspaceModuleId;
  title?: string;
  initialEffectsSubView?: EffectsSubViewMode;
  isolated?: boolean;
}

export interface WorkspaceGroupNode {
  kind: 'group';
  id: string;
  tabIds: string[];
  activeTabId: string;
}

export interface WorkspaceSplitNode {
  kind: 'split';
  id: string;
  direction: SplitDirection;
  ratio: number;
  first: WorkspaceNode;
  second: WorkspaceNode;
}

export type WorkspaceNode = WorkspaceGroupNode | WorkspaceSplitNode;

export interface WorkspaceLayoutState {
  version: 1;
  root: WorkspaceNode;
  tabsById: Record<string, WorkspaceTabSpec>;
  focusedGroupId: string;
  maximizedGroupId: string | null;
}

export interface NormalizedRect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export const MODULE_DEFAULT_TITLES: Record<WorkspaceModuleId, string> = {
  browse: 'Browse',
  edit: 'Edit',
  effects: 'Effects',
  controls: 'Effect Controls',
  curves: 'Curves',
  etiquette: 'Etiquette',
  folio: 'Folio',
  plates: 'Plates',
  trays: 'Trays',
  valet: 'Valet',
};

export function getModuleLabel(
  module: WorkspaceModuleId,
  language?: AlbertLanguage,
): string {
  switch (module) {
    case 'browse':
      return pickLocale(language, 'Browse', 'Browse');
    case 'edit':
      return pickLocale(language, 'Edit', 'Edit');
    case 'effects':
      return pickLocale(language, 'Effects', 'Effects');
    case 'controls':
      return pickLocale(language, 'Effect Controls', 'Effect Controls');
    case 'curves':
      return pickLocale(language, 'Curves', 'Curves');
    case 'etiquette':
      return pickLocale(language, 'Etiquette', 'Etiquette');
    case 'folio':
      return pickLocale(language, 'Folio', 'Folio');
    case 'plates':
      return pickLocale(language, 'Plates', 'Plates');
    case 'trays':
      return pickLocale(language, 'Trays', 'Trays');
    case 'valet':
      return pickLocale(language, 'Valet', 'Valet');
  }
}

let uidCounter = 1;

function nextId(prefix: string, used?: Set<string>): string {
  while (true) {
    const candidate = `${prefix}-${uidCounter++}`;
    if (!used || !used.has(candidate)) {
      used?.add(candidate);
      return candidate;
    }
  }
}

function collectAllNodeIds(node: WorkspaceNode, out = new Set<string>()): Set<string> {
  out.add(node.id);
  if (node.kind === 'split') {
    collectAllNodeIds(node.first, out);
    collectAllNodeIds(node.second, out);
  }
  return out;
}

export function isWorkspaceModuleId(val: unknown): val is WorkspaceModuleId {
  return (
    val === 'browse' ||
    val === 'edit' ||
    val === 'effects' ||
    val === 'controls' ||
    val === 'curves' ||
    val === 'etiquette' ||
    val === 'folio' ||
    val === 'plates' ||
    val === 'trays' ||
    val === 'valet'
  );
}

export function clampSplitRatio(ratio: number, fallback = 0.5): number {
  if (!Number.isFinite(ratio)) return fallback;
  return Math.max(0.15, Math.min(0.85, Number(ratio.toFixed(4))));
}

export function createTabSpec(
  module: WorkspaceModuleId,
  opts?: {
    id?: string;
    title?: string;
    initialEffectsSubView?: EffectsSubViewMode;
    isolated?: boolean;
  },
): WorkspaceTabSpec {
  return {
    id: opts?.id ?? nextId('tab'),
    module,
    ...(opts?.title ? { title: opts.title } : {}),
    ...(opts?.initialEffectsSubView ? { initialEffectsSubView: opts.initialEffectsSubView } : {}),
    ...(opts?.isolated ? { isolated: true } : {}),
  };
}

/**
 * Creates a tab spec for `module` inside an existing workspace, marking duplicate `browse`
 * instances as `isolated: true` so secondary Browse splits keep independent filters.
 */
export function createWorkspaceTabForState(
  state: WorkspaceLayoutState,
  module: WorkspaceModuleId,
  opts?: {
    title?: string;
    initialEffectsSubView?: EffectsSubViewMode;
  },
): WorkspaceTabSpec {
  const hasExistingBrowse =
    module === 'browse' &&
    Object.values(state.tabsById).some((t) => t.module === 'browse');
  return createTabSpec(module, {
    ...opts,
    ...(hasExistingBrowse ? { isolated: true } : {}),
  });
}

export function createSinglePaneWorkspace(
  module: WorkspaceModuleId = 'browse',
  initialEffectsSubView?: EffectsSubViewMode,
): WorkspaceLayoutState {
  const tabId = 'tab-1';
  const groupId = 'grp-1';
  return {
    version: 1,
    root: {
      kind: 'group',
      id: groupId,
      tabIds: [tabId],
      activeTabId: tabId,
    },
    tabsById: {
      [tabId]: {
        id: tabId,
        module,
        ...(initialEffectsSubView ? { initialEffectsSubView } : {}),
      },
    },
    focusedGroupId: groupId,
    maximizedGroupId: null,
  };
}

export function createWorkspacePreset(presetId: WorkspacePresetId): WorkspaceLayoutState {
  if (presetId === 'single') {
    return createSinglePaneWorkspace('browse');
  }

  if (presetId === 'etiquette-folio') {
    return {
      version: 1,
      root: {
        kind: 'split',
        id: 'split-main',
        direction: 'horizontal',
        ratio: 0.45,
        first: {
          kind: 'group',
          id: 'grp-etiquette',
          tabIds: ['tab-etiquette'],
          activeTabId: 'tab-etiquette',
        },
        second: {
          kind: 'group',
          id: 'grp-folio',
          tabIds: ['tab-folio'],
          activeTabId: 'tab-folio',
        },
      },
      tabsById: {
        'tab-etiquette': { id: 'tab-etiquette', module: 'etiquette' },
        'tab-folio': { id: 'tab-folio', module: 'folio' },
      },
      focusedGroupId: 'grp-folio',
      maximizedGroupId: null,
    };
  }

  if (presetId === 'controls-curves') {
    return {
      version: 1,
      root: {
        kind: 'split',
        id: 'split-main',
        direction: 'horizontal',
        ratio: 0.48,
        first: {
          kind: 'group',
          id: 'grp-controls',
          tabIds: ['tab-controls'],
          activeTabId: 'tab-controls',
        },
        second: {
          kind: 'group',
          id: 'grp-curves',
          tabIds: ['tab-curves'],
          activeTabId: 'tab-curves',
        },
      },
      tabsById: {
        'tab-controls': {
          id: 'tab-controls',
          module: 'controls',
        },
        'tab-curves': {
          id: 'tab-curves',
          module: 'curves',
        },
      },
      focusedGroupId: 'grp-curves',
      maximizedGroupId: null,
    };
  }

  if (presetId === 'effects-controls') {
    return {
      version: 1,
      root: {
        kind: 'split',
        id: 'split-main',
        direction: 'horizontal',
        ratio: 0.44,
        first: {
          kind: 'group',
          id: 'grp-effects',
          tabIds: ['tab-effects'],
          activeTabId: 'tab-effects',
        },
        second: {
          kind: 'group',
          id: 'grp-controls',
          tabIds: ['tab-controls'],
          activeTabId: 'tab-controls',
        },
      },
      tabsById: {
        'tab-effects': {
          id: 'tab-effects',
          module: 'effects',
          initialEffectsSubView: 'presets',
        },
        'tab-controls': {
          id: 'tab-controls',
          module: 'controls',
        },
      },
      focusedGroupId: 'grp-controls',
      maximizedGroupId: null,
    };
  }

  if (presetId === 'effects-curves') {
    return {
      version: 1,
      root: {
        kind: 'split',
        id: 'split-main',
        direction: 'horizontal',
        ratio: 0.48,
        first: {
          kind: 'group',
          id: 'grp-effects',
          tabIds: ['tab-effects'],
          activeTabId: 'tab-effects',
        },
        second: {
          kind: 'group',
          id: 'grp-curves',
          tabIds: ['tab-curves'],
          activeTabId: 'tab-curves',
        },
      },
      tabsById: {
        'tab-effects': {
          id: 'tab-effects',
          module: 'effects',
          initialEffectsSubView: 'presets',
        },
        'tab-curves': {
          id: 'tab-curves',
          module: 'curves',
        },
      },
      focusedGroupId: 'grp-curves',
      maximizedGroupId: null,
    };
  }

  if (presetId === 'edit-curves') {
    return {
      version: 1,
      root: {
        kind: 'split',
        id: 'split-main',
        direction: 'horizontal',
        ratio: 0.45,
        first: {
          kind: 'group',
          id: 'grp-edit',
          tabIds: ['tab-edit'],
          activeTabId: 'tab-edit',
        },
        second: {
          kind: 'group',
          id: 'grp-curves',
          tabIds: ['tab-curves'],
          activeTabId: 'tab-curves',
        },
      },
      tabsById: {
        'tab-edit': { id: 'tab-edit', module: 'edit' },
        'tab-curves': { id: 'tab-curves', module: 'curves' },
      },
      focusedGroupId: 'grp-edit',
      maximizedGroupId: null,
    };
  }

  // 'studio': Browse left | (Effects presets top-right / Curves bottom-right)
  return {
    version: 1,
    root: {
      kind: 'split',
      id: 'split-root',
      direction: 'horizontal',
      ratio: 0.38,
      first: {
        kind: 'group',
        id: 'grp-browse',
        tabIds: ['tab-browse'],
        activeTabId: 'tab-browse',
      },
      second: {
        kind: 'split',
        id: 'split-right',
        direction: 'vertical',
        ratio: 0.44,
        first: {
          kind: 'group',
          id: 'grp-effects',
          tabIds: ['tab-effects'],
          activeTabId: 'tab-effects',
        },
        second: {
          kind: 'group',
          id: 'grp-curves',
          tabIds: ['tab-curves'],
          activeTabId: 'tab-curves',
        },
      },
    },
    tabsById: {
      'tab-browse': { id: 'tab-browse', module: 'browse' },
      'tab-effects': {
        id: 'tab-effects',
        module: 'effects',
        initialEffectsSubView: 'presets',
      },
      'tab-curves': { id: 'tab-curves', module: 'curves' },
    },
    focusedGroupId: 'grp-effects',
    maximizedGroupId: null,
  };
}

export function getGroupOrder(node: WorkspaceNode, out: WorkspaceGroupNode[] = []): WorkspaceGroupNode[] {
  if (node.kind === 'group') {
    out.push(node);
    return out;
  }
  getGroupOrder(node.first, out);
  getGroupOrder(node.second, out);
  return out;
}

export function findGroup(node: WorkspaceNode, groupId: string): WorkspaceGroupNode | null {
  if (node.kind === 'group') {
    return node.id === groupId ? node : null;
  }
  return findGroup(node.first, groupId) ?? findGroup(node.second, groupId);
}

export function findGroupContainingTab(
  node: WorkspaceNode,
  tabId: string,
): WorkspaceGroupNode | null {
  if (node.kind === 'group') {
    return node.tabIds.includes(tabId) ? node : null;
  }
  return findGroupContainingTab(node.first, tabId) ?? findGroupContainingTab(node.second, tabId);
}

export function collectGroupTabs(
  state: WorkspaceLayoutState,
  groupId: string,
): WorkspaceTabSpec[] {
  const group = findGroup(state.root, groupId);
  if (!group) return [];
  return group.tabIds
    .map((id) => state.tabsById[id])
    .filter((t): t is WorkspaceTabSpec => Boolean(t));
}

export function getPaneTitleForTab(
  state: WorkspaceLayoutState,
  tabId: string,
  language?: AlbertLanguage,
): string {
  const tab = state.tabsById[tabId];
  if (!tab) return pickLocale(language, 'Pane', 'Painel');
  if (tab.title) return tab.title;
  const groups = getGroupOrder(state.root);
  const sameModuleIds: string[] = [];
  for (const g of groups) {
    for (const id of g.tabIds) {
      if (state.tabsById[id]?.module === tab.module) {
        sameModuleIds.push(id);
      }
    }
  }
  const baseLabel = getModuleLabel(tab.module, language);
  if (sameModuleIds.length <= 1) return baseLabel;
  const idx = sameModuleIds.indexOf(tabId);
  return idx >= 0 ? `${baseLabel} #${idx + 1}` : baseLabel;
}

function mapNode(
  node: WorkspaceNode,
  fn: (n: WorkspaceNode) => WorkspaceNode,
): WorkspaceNode {
  if (node.kind === 'group') {
    return fn(node);
  }
  const nextFirst = mapNode(node.first, fn);
  const nextSecond = mapNode(node.second, fn);
  if (nextFirst === node.first && nextSecond === node.second) {
    return fn(node);
  }
  return fn({
    ...node,
    first: nextFirst,
    second: nextSecond,
  });
}

function pruneEmptyGroups(node: WorkspaceNode): WorkspaceNode | null {
  if (node.kind === 'group') {
    return node.tabIds.length > 0 ? node : null;
  }
  const first = pruneEmptyGroups(node.first);
  const second = pruneEmptyGroups(node.second);
  if (!first && !second) return null;
  if (!first) return second;
  if (!second) return first;
  if (first === node.first && second === node.second) return node;
  return {
    ...node,
    first,
    second,
  };
}

function ensureUniqueTabSpec(
  state: WorkspaceLayoutState,
  tabSpec: WorkspaceTabSpec,
): WorkspaceTabSpec {
  if (!state.tabsById[tabSpec.id]) return tabSpec;
  const used = new Set(Object.keys(state.tabsById));
  return {
    ...tabSpec,
    id: nextId('tab', used),
  };
}

export function splitGroup(
  state: WorkspaceLayoutState,
  groupId: string,
  direction: SplitDirection,
  tabSpec: WorkspaceTabSpec,
  placement: 'before' | 'after' = 'after',
  ratio = 0.5,
): WorkspaceLayoutState {
  const target = findGroup(state.root, groupId);
  if (!target) return state;

  const uniqueTab = ensureUniqueTabSpec(state, tabSpec);
  const usedNodeIds = collectAllNodeIds(state.root);
  const newGroupId = nextId('grp', usedNodeIds);
  const newSplitId = nextId('split', usedNodeIds);
  const newGroup: WorkspaceGroupNode = {
    kind: 'group',
    id: newGroupId,
    tabIds: [uniqueTab.id],
    activeTabId: uniqueTab.id,
  };

  const nextRoot = mapNode(state.root, (node) => {
    if (node.kind === 'group' && node.id === groupId) {
      return {
        kind: 'split',
        id: newSplitId,
        direction,
        ratio: clampSplitRatio(ratio, 0.5),
        first: placement === 'before' ? newGroup : node,
        second: placement === 'before' ? node : newGroup,
      };
    }
    return node;
  });

  return {
    ...state,
    root: nextRoot,
    tabsById: {
      ...state.tabsById,
      [uniqueTab.id]: uniqueTab,
    },
    focusedGroupId: newGroupId,
    maximizedGroupId: null,
  };
}

export function addTabToGroup(
  state: WorkspaceLayoutState,
  groupId: string,
  tabSpec: WorkspaceTabSpec,
  activate = true,
): WorkspaceLayoutState {
  const target = findGroup(state.root, groupId);
  if (!target) return state;

  const uniqueTab = ensureUniqueTabSpec(state, tabSpec);
  const nextRoot = mapNode(state.root, (node) => {
    if (node.kind === 'group' && node.id === groupId) {
      return {
        ...node,
        tabIds: [...node.tabIds, uniqueTab.id],
        activeTabId: activate ? uniqueTab.id : node.activeTabId,
      };
    }
    return node;
  });

  return {
    ...state,
    root: nextRoot,
    tabsById: {
      ...state.tabsById,
      [uniqueTab.id]: uniqueTab,
    },
    focusedGroupId: groupId,
    maximizedGroupId: state.maximizedGroupId === groupId ? state.maximizedGroupId : null,
  };
}

export function activateTab(
  state: WorkspaceLayoutState,
  groupId: string,
  tabId: string,
): WorkspaceLayoutState {
  const target = findGroup(state.root, groupId);
  if (!target || !target.tabIds.includes(tabId)) return state;

  const nextRoot =
    target.activeTabId === tabId
      ? state.root
      : mapNode(state.root, (node) =>
          node.kind === 'group' && node.id === groupId
            ? { ...node, activeTabId: tabId }
            : node,
        );

  return {
    ...state,
    root: nextRoot,
    focusedGroupId: groupId,
  };
}

export function closeTab(
  state: WorkspaceLayoutState,
  groupId: string,
  tabId: string,
): WorkspaceLayoutState {
  if (Object.keys(state.tabsById).length <= 1) return state;
  const target = findGroup(state.root, groupId);
  if (!target || !target.tabIds.includes(tabId)) return state;

  const prevIdx = target.tabIds.indexOf(tabId);
  const nextTabIds = target.tabIds.filter((id) => id !== tabId);
  const nextActive =
    target.activeTabId === tabId
      ? (nextTabIds[Math.max(0, prevIdx - 1)] ?? nextTabIds[0] ?? '')
      : target.activeTabId;

  const updatedRoot = mapNode(state.root, (node) =>
    node.kind === 'group' && node.id === groupId
      ? { ...node, tabIds: nextTabIds, activeTabId: nextActive }
      : node,
  );

  const prunedRoot = pruneEmptyGroups(updatedRoot);
  if (!prunedRoot) return state;

  const nextTabs = { ...state.tabsById };
  delete nextTabs[tabId];

  const remainingGroups = getGroupOrder(prunedRoot);
  const fallbackGroupId = remainingGroups[0]?.id ?? '';
  const focusedStillExists = Boolean(findGroup(prunedRoot, state.focusedGroupId));
  const maximizedStillExists = Boolean(
    state.maximizedGroupId && findGroup(prunedRoot, state.maximizedGroupId),
  );

  return {
    ...state,
    root: prunedRoot,
    tabsById: nextTabs,
    focusedGroupId: focusedStillExists ? state.focusedGroupId : fallbackGroupId,
    maximizedGroupId: maximizedStillExists ? state.maximizedGroupId : null,
  };
}

/**
 * Removes every tab whose module is in `disabled` (panels that are switched off), closing groups that end up empty and
 * collapsing the splits around them. A layout made only of disabled panels becomes a single Browse pane.
 */
export function stripModules(
  state: WorkspaceLayoutState,
  disabled: ReadonlySet<WorkspaceModuleId>,
): WorkspaceLayoutState {
  if (disabled.size === 0) return state;
  const doomed = new Set(
    Object.values(state.tabsById)
      .filter((tab) => disabled.has(tab.module))
      .map((tab) => tab.id),
  );
  if (doomed.size === 0) return state;
  if (doomed.size >= Object.keys(state.tabsById).length) return createSinglePaneWorkspace('browse');

  const stripped = mapNode(state.root, (node) => {
    if (node.kind !== 'group') return node;
    const tabIds = node.tabIds.filter((id) => !doomed.has(id));
    if (tabIds.length === node.tabIds.length) return node;
    return {
      ...node,
      tabIds,
      activeTabId: tabIds.includes(node.activeTabId) ? node.activeTabId : (tabIds[0] ?? ''),
    };
  });
  const pruned = pruneEmptyGroups(stripped);
  if (!pruned) return createSinglePaneWorkspace('browse');

  const tabsById = { ...state.tabsById };
  for (const id of doomed) delete tabsById[id];
  const firstGroupId = getGroupOrder(pruned)[0]?.id ?? '';
  return {
    ...state,
    root: pruned,
    tabsById,
    focusedGroupId: findGroup(pruned, state.focusedGroupId) ? state.focusedGroupId : firstGroupId,
    maximizedGroupId:
      state.maximizedGroupId && findGroup(pruned, state.maximizedGroupId) ? state.maximizedGroupId : null,
  };
}

export function closeGroup(state: WorkspaceLayoutState, groupId: string): WorkspaceLayoutState {
  const groups = getGroupOrder(state.root);
  if (groups.length <= 1) return state;
  const target = groups.find((g) => g.id === groupId);
  if (!target) return state;

  const updatedRoot = mapNode(state.root, (node) =>
    node.kind === 'group' && node.id === groupId ? { ...node, tabIds: [] } : node,
  );
  const prunedRoot = pruneEmptyGroups(updatedRoot);
  if (!prunedRoot) return state;

  const nextTabs = { ...state.tabsById };
  for (const tid of target.tabIds) {
    delete nextTabs[tid];
  }

  const remainingGroups = getGroupOrder(prunedRoot);
  const focusedStillExists = Boolean(findGroup(prunedRoot, state.focusedGroupId));
  const maximizedStillExists = Boolean(
    state.maximizedGroupId && findGroup(prunedRoot, state.maximizedGroupId),
  );

  return {
    ...state,
    root: prunedRoot,
    tabsById: nextTabs,
    focusedGroupId: focusedStillExists ? state.focusedGroupId : (remainingGroups[0]?.id ?? ''),
    maximizedGroupId: maximizedStillExists ? state.maximizedGroupId : null,
  };
}

export function moveTab(
  state: WorkspaceLayoutState,
  opts: {
    sourceGroupId: string;
    tabId: string;
    targetGroupId: string;
    zone: WorkspaceDropZone;
    targetTabIndex?: number;
  },
): WorkspaceLayoutState {
  const { sourceGroupId, tabId, targetGroupId, zone, targetTabIndex } = opts;
  const sourceGroup = findGroup(state.root, sourceGroupId);
  const targetGroup = findGroup(state.root, targetGroupId);
  if (!sourceGroup || !targetGroup || !sourceGroup.tabIds.includes(tabId) || !state.tabsById[tabId]) {
    return state;
  }

  // Same-group operations
  if (sourceGroupId === targetGroupId) {
    if (zone === 'center') {
      const fromIdx = sourceGroup.tabIds.indexOf(tabId);
      const nextIds = sourceGroup.tabIds.filter((id) => id !== tabId);
      const rawInsertIdx =
        typeof targetTabIndex === 'number' && Number.isFinite(targetTabIndex)
          ? Math.max(0, Math.min(nextIds.length, Math.round(targetTabIndex)))
          : nextIds.length;
      if (rawInsertIdx === fromIdx) {
        return activateTab(state, sourceGroupId, tabId);
      }
      nextIds.splice(rawInsertIdx, 0, tabId);
      const nextRoot = mapNode(state.root, (node) =>
        node.kind === 'group' && node.id === sourceGroupId
          ? { ...node, tabIds: nextIds, activeTabId: tabId }
          : node,
      );
      return {
        ...state,
        root: nextRoot,
        focusedGroupId: sourceGroupId,
      };
    }

    // Same-group edge zone = unstack/split tab out into sibling pane when group has >= 2 tabs
    if (sourceGroup.tabIds.length < 2) {
      return state;
    }
  }

  // Extract tabId from sourceGroup
  const srcIdx = sourceGroup.tabIds.indexOf(tabId);
  const remainingSrcIds = sourceGroup.tabIds.filter((id) => id !== tabId);
  const nextSrcActive =
    sourceGroup.activeTabId === tabId
      ? (remainingSrcIds[Math.max(0, srcIdx - 1)] ?? remainingSrcIds[0] ?? '')
      : sourceGroup.activeTabId;

  const afterExtractRoot = mapNode(state.root, (node) =>
    node.kind === 'group' && node.id === sourceGroupId
      ? { ...node, tabIds: remainingSrcIds, activeTabId: nextSrcActive }
      : node,
  );
  const prunedRoot = pruneEmptyGroups(afterExtractRoot);
  if (!prunedRoot) return state;

  const usedNodeIds = collectAllNodeIds(prunedRoot);

  if (zone === 'center') {
    const nextRoot = mapNode(prunedRoot, (node) => {
      if (node.kind !== 'group' || node.id !== targetGroupId) return node;
      const filtered = node.tabIds.filter((id) => id !== tabId);
      const insertIdx =
        typeof targetTabIndex === 'number' && Number.isFinite(targetTabIndex)
          ? Math.max(0, Math.min(filtered.length, Math.round(targetTabIndex)))
          : filtered.length;
      filtered.splice(insertIdx, 0, tabId);
      return {
        ...node,
        tabIds: filtered,
        activeTabId: tabId,
      };
    });
    return {
      ...state,
      root: nextRoot,
      focusedGroupId: targetGroupId,
      maximizedGroupId: null,
    };
  }

  // Edge split into targetGroup
  const direction: SplitDirection =
    zone === 'left' || zone === 'right' ? 'horizontal' : 'vertical';
  const placement: 'before' | 'after' =
    zone === 'left' || zone === 'top' ? 'before' : 'after';
  const newGroupId = nextId('grp', usedNodeIds);
  const newSplitId = nextId('split', usedNodeIds);
  const newGroup: WorkspaceGroupNode = {
    kind: 'group',
    id: newGroupId,
    tabIds: [tabId],
    activeTabId: tabId,
  };

  const nextRoot = mapNode(prunedRoot, (node) => {
    if (node.kind !== 'group' || node.id !== targetGroupId) return node;
    return {
      kind: 'split',
      id: newSplitId,
      direction,
      ratio: 0.5,
      first: placement === 'before' ? newGroup : node,
      second: placement === 'before' ? node : newGroup,
    };
  });

  return {
    ...state,
    root: nextRoot,
    focusedGroupId: newGroupId,
    maximizedGroupId: null,
  };
}

export function resizeSplitRatio(
  state: WorkspaceLayoutState,
  splitId: string,
  ratio: number,
): WorkspaceLayoutState {
  if (!Number.isFinite(ratio)) return state;
  const clamped = clampSplitRatio(ratio);
  let changed = false;
  const nextRoot = mapNode(state.root, (node) => {
    if (node.kind === 'split' && node.id === splitId && Math.abs(node.ratio - clamped) > 1e-5) {
      changed = true;
      return { ...node, ratio: clamped };
    }
    return node;
  });
  return changed ? { ...state, root: nextRoot } : state;
}

export function swapGroups(
  state: WorkspaceLayoutState,
  groupAId: string,
  groupBId: string,
): WorkspaceLayoutState {
  if (groupAId === groupBId) return state;
  const groupA = findGroup(state.root, groupAId);
  const groupB = findGroup(state.root, groupBId);
  if (!groupA || !groupB) return state;

  const nextRoot = mapNode(state.root, (node) => {
    if (node.kind !== 'group') return node;
    if (node.id === groupAId) {
      return { ...node, tabIds: groupB.tabIds, activeTabId: groupB.activeTabId };
    }
    if (node.id === groupBId) {
      return { ...node, tabIds: groupA.tabIds, activeTabId: groupA.activeTabId };
    }
    return node;
  });

  return {
    ...state,
    root: nextRoot,
    focusedGroupId:
      state.focusedGroupId === groupAId
        ? groupBId
        : state.focusedGroupId === groupBId
          ? groupAId
          : state.focusedGroupId,
    maximizedGroupId:
      state.maximizedGroupId === groupAId
        ? groupBId
        : state.maximizedGroupId === groupBId
          ? groupAId
          : state.maximizedGroupId,
  };
}

export function toggleMaximizeGroup(
  state: WorkspaceLayoutState,
  groupId: string,
): WorkspaceLayoutState {
  if (!findGroup(state.root, groupId)) return state;
  const nextMax = state.maximizedGroupId === groupId ? null : groupId;
  return {
    ...state,
    focusedGroupId: groupId,
    maximizedGroupId: nextMax,
  };
}

export function cycleFocusedGroup(
  state: WorkspaceLayoutState,
  delta: 1 | -1,
): WorkspaceLayoutState {
  const groups = getGroupOrder(state.root);
  if (groups.length <= 1) return state;
  const idx = groups.findIndex((g) => g.id === state.focusedGroupId);
  const nextIdx =
    idx < 0
      ? 0
      : (idx + delta + groups.length) % groups.length;
  return {
    ...state,
    focusedGroupId: groups[nextIdx].id,
    ...(state.maximizedGroupId ? { maximizedGroupId: groups[nextIdx].id } : {}),
  };
}

export function computeGroupNormalizedRects(
  node: WorkspaceNode,
  bounds: NormalizedRect = { x1: 0, y1: 0, x2: 1, y2: 1 },
  out: Record<string, NormalizedRect> = {},
): Record<string, NormalizedRect> {
  if (node.kind === 'group') {
    out[node.id] = bounds;
    return out;
  }
  const ratio = clampSplitRatio(node.ratio, 0.5);
  if (node.direction === 'horizontal') {
    const midX = bounds.x1 + (bounds.x2 - bounds.x1) * ratio;
    computeGroupNormalizedRects(node.first, { ...bounds, x2: midX }, out);
    computeGroupNormalizedRects(node.second, { ...bounds, x1: midX }, out);
  } else {
    const midY = bounds.y1 + (bounds.y2 - bounds.y1) * ratio;
    computeGroupNormalizedRects(node.first, { ...bounds, y2: midY }, out);
    computeGroupNormalizedRects(node.second, { ...bounds, y1: midY }, out);
  }
  return out;
}

export function focusAdjacentGroup(
  state: WorkspaceLayoutState,
  direction: 'left' | 'right' | 'up' | 'down',
): WorkspaceLayoutState {
  const rects = computeGroupNormalizedRects(state.root);
  const current = rects[state.focusedGroupId];
  if (!current) return cycleFocusedGroup(state, 1);

  const curCx = (current.x1 + current.x2) / 2;
  const curCy = (current.y1 + current.y2) / 2;

  let bestId: string | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const [id, r] of Object.entries(rects)) {
    if (id === state.focusedGroupId) continue;
    const cx = (r.x1 + r.x2) / 2;
    const cy = (r.y1 + r.y2) / 2;
    const eps = 1e-4;

    let primaryGap = Number.POSITIVE_INFINITY;
    let secondaryPenalty = 0;

    if (direction === 'left') {
      if (r.x2 > current.x1 + eps && cx >= curCx - eps) continue;
      primaryGap = Math.max(0, current.x1 - r.x2);
      const overlapY = Math.max(0, Math.min(current.y2, r.y2) - Math.max(current.y1, r.y1));
      secondaryPenalty = overlapY > eps ? Math.abs(cy - curCy) * 0.1 : Math.abs(cy - curCy) + 1;
    } else if (direction === 'right') {
      if (r.x1 < current.x2 - eps && cx <= curCx + eps) continue;
      primaryGap = Math.max(0, r.x1 - current.x2);
      const overlapY = Math.max(0, Math.min(current.y2, r.y2) - Math.max(current.y1, r.y1));
      secondaryPenalty = overlapY > eps ? Math.abs(cy - curCy) * 0.1 : Math.abs(cy - curCy) + 1;
    } else if (direction === 'up') {
      if (r.y2 > current.y1 + eps && cy >= curCy - eps) continue;
      primaryGap = Math.max(0, current.y1 - r.y2);
      const overlapX = Math.max(0, Math.min(current.x2, r.x2) - Math.max(current.x1, r.x1));
      secondaryPenalty = overlapX > eps ? Math.abs(cx - curCx) * 0.1 : Math.abs(cx - curCx) + 1;
    } else {
      if (r.y1 < current.y2 - eps && cy <= curCy + eps) continue;
      primaryGap = Math.max(0, r.y1 - current.y2);
      const overlapX = Math.max(0, Math.min(current.x2, r.x2) - Math.max(current.x1, r.x1));
      secondaryPenalty = overlapX > eps ? Math.abs(cx - curCx) * 0.1 : Math.abs(cx - curCx) + 1;
    }

    const score = primaryGap * 10 + secondaryPenalty;
    if (score < bestScore) {
      bestScore = score;
      bestId = id;
    }
  }

  if (!bestId) return state;
  return {
    ...state,
    focusedGroupId: bestId,
    ...(state.maximizedGroupId ? { maximizedGroupId: bestId } : {}),
  };
}

export function normalizeWorkspaceState(
  raw: unknown,
  fallbackModule: WorkspaceModuleId = 'browse',
): WorkspaceLayoutState {
  if (!raw || typeof raw !== 'object') {
    return createSinglePaneWorkspace(fallbackModule);
  }
  const obj = raw as Record<string, unknown>;
  const rawTabs = obj.tabsById;
  if (!rawTabs || typeof rawTabs !== 'object' || !obj.root || typeof obj.root !== 'object') {
    return createSinglePaneWorkspace(fallbackModule);
  }

  const validTabs: Record<string, WorkspaceTabSpec> = {};
  for (const [k, v] of Object.entries(rawTabs as Record<string, unknown>)) {
    if (!v || typeof v !== 'object') continue;
    const tv = v as Record<string, unknown>;
    if (!isWorkspaceModuleId(tv.module)) continue;
    // Migrate legacy persisted `{ module: 'effects', initialEffectsSubView: 'controls' }` tabs
    const isLegacyControlsTab =
      tv.module === 'effects' && tv.initialEffectsSubView === 'controls';
    const resolvedModule: WorkspaceModuleId = isLegacyControlsTab ? 'controls' : tv.module;
    const subView =
      resolvedModule === 'effects' &&
      (tv.initialEffectsSubView === 'presets' ||
        tv.initialEffectsSubView === 'catalog' ||
        tv.initialEffectsSubView === 'plates')
        ? tv.initialEffectsSubView
        : undefined;
    validTabs[k] = {
      id: k,
      module: resolvedModule,
      ...(typeof tv.title === 'string' && tv.title.trim() ? { title: tv.title.trim() } : {}),
      ...(subView ? { initialEffectsSubView: subView } : {}),
      ...(tv.isolated === true ? { isolated: true } : {}),
    };
  }

  const seenTabs = new Set<string>();
  const usedNodeIds = new Set<string>();

  const sanitizeNode = (nodeRaw: unknown): WorkspaceNode | null => {
    if (!nodeRaw || typeof nodeRaw !== 'object') return null;
    const nr = nodeRaw as Record<string, unknown>;
    let nodeId =
      typeof nr.id === 'string' && nr.id.trim() && !usedNodeIds.has(nr.id.trim())
        ? nr.id.trim()
        : nextId(nr.kind === 'split' ? 'split' : 'grp', usedNodeIds);
    usedNodeIds.add(nodeId);

    if (nr.kind === 'group') {
      const ids = Array.isArray(nr.tabIds)
        ? nr.tabIds.filter(
            (id): id is string =>
              typeof id === 'string' &&
              Object.prototype.hasOwnProperty.call(validTabs, id) &&
              !seenTabs.has(id),
          )
        : [];
      for (const id of ids) seenTabs.add(id);
      if (ids.length === 0) return null;
      const activeTabId =
        typeof nr.activeTabId === 'string' && ids.includes(nr.activeTabId)
          ? nr.activeTabId
          : ids[0];
      return {
        kind: 'group',
        id: nodeId,
        tabIds: ids,
        activeTabId,
      };
    }

    if (nr.kind === 'split') {
      const direction: SplitDirection = nr.direction === 'vertical' ? 'vertical' : 'horizontal';
      const first = sanitizeNode(nr.first);
      const second = sanitizeNode(nr.second);
      if (!first && !second) return null;
      if (!first) return second;
      if (!second) return first;
      return {
        kind: 'split',
        id: nodeId,
        direction,
        ratio: clampSplitRatio(typeof nr.ratio === 'number' ? nr.ratio : 0.5, 0.5),
        first,
        second,
      };
    }

    return null;
  };

  const sanitizedRoot = sanitizeNode(obj.root);
  if (!sanitizedRoot) {
    return createSinglePaneWorkspace(fallbackModule);
  }

  const prunedTabs: Record<string, WorkspaceTabSpec> = {};
  for (const tid of seenTabs) {
    prunedTabs[tid] = validTabs[tid];
  }

  const groups = getGroupOrder(sanitizedRoot);
  if (groups.length === 0 || Object.keys(prunedTabs).length === 0) {
    return createSinglePaneWorkspace(fallbackModule);
  }

  const focusedGroupId =
    typeof obj.focusedGroupId === 'string' && findGroup(sanitizedRoot, obj.focusedGroupId)
      ? obj.focusedGroupId
      : groups[0].id;
  const maximizedGroupId =
    typeof obj.maximizedGroupId === 'string' && findGroup(sanitizedRoot, obj.maximizedGroupId)
      ? obj.maximizedGroupId
      : null;

  return {
    version: 1,
    root: sanitizedRoot,
    tabsById: prunedTabs,
    focusedGroupId,
    maximizedGroupId,
  };
}

/**
 * Resolves Premiere-style edge/center docking dropzones from normalized [0..1] pointer offsets inside a pane.
 */
export function resolveDropZoneFromPoint(
  relX: number,
  relY: number,
  allowCenter = true,
): WorkspaceDropZone {
  const rx = Math.max(0, Math.min(1, Number.isFinite(relX) ? relX : 0.5));
  const ry = Math.max(0, Math.min(1, Number.isFinite(relY) ? relY : 0.5));
  const edgeThreshold = 0.24;
  const edges: Array<{ zone: WorkspaceDropZone; dist: number }> = [
    { zone: 'left', dist: rx },
    { zone: 'right', dist: 1 - rx },
    { zone: 'top', dist: ry },
    { zone: 'bottom', dist: 1 - ry },
  ];
  edges.sort((a, b) => a.dist - b.dist);
  if (edges[0].dist < edgeThreshold || !allowCenter) {
    return edges[0].zone;
  }
  return 'center';
}

/**
 * Pop!_Shell / Kubik-inspired Auto-BSP split: finds the largest group by pixel area
 * (breaking ties in favor of the focused group) and splits it along its longest dimension.
 */
export function splitAutoBsp(
  state: WorkspaceLayoutState,
  tabSpec: WorkspaceTabSpec,
  viewport: { width: number; height: number } = { width: 960, height: 640 },
): WorkspaceLayoutState {
  const safeW = Number.isFinite(viewport.width) && viewport.width > 0 ? viewport.width : 960;
  const safeH = Number.isFinite(viewport.height) && viewport.height > 0 ? viewport.height : 640;
  const rects = computeGroupNormalizedRects(state.root);
  const groups = getGroupOrder(state.root);
  if (groups.length === 0) return state;

  let chosen = groups[0];
  let bestArea = -1;
  let chosenW = safeW;
  let chosenH = safeH;

  for (const g of groups) {
    const r = rects[g.id];
    if (!r) continue;
    const pw = (r.x2 - r.x1) * safeW;
    const ph = (r.y2 - r.y1) * safeH;
    const area = pw * ph;
    const isFocused = g.id === state.focusedGroupId;
    const bestIsFocused = chosen.id === state.focusedGroupId;
    const eps = 1e-2;
    if (area > bestArea + eps || (Math.abs(area - bestArea) <= eps && isFocused && !bestIsFocused)) {
      bestArea = area;
      chosen = g;
      chosenW = pw;
      chosenH = ph;
    }
  }

  const direction: SplitDirection = chosenW >= chosenH ? 'horizontal' : 'vertical';
  return splitGroup(state, chosen.id, direction, tabSpec, 'after', 0.5);
}

/**
 * Rotates the immediate parent split node of `groupId` between horizontal and vertical (`Meta+O` / Kubik style).
 */
export function rotateParentSplit(
  state: WorkspaceLayoutState,
  groupId: string,
): WorkspaceLayoutState {
  let targetParentSplitId: string | null = null;
  const walk = (node: WorkspaceNode, parentSplitId: string | null): boolean => {
    if (node.kind === 'group') {
      if (node.id === groupId) {
        targetParentSplitId = parentSplitId;
        return true;
      }
      return false;
    }
    return walk(node.first, node.id) || walk(node.second, node.id);
  };
  walk(state.root, null);
  if (!targetParentSplitId) return state;

  const nextRoot = mapNode(state.root, (node) => {
    if (node.kind === 'split' && node.id === targetParentSplitId) {
      return {
        ...node,
        direction: node.direction === 'horizontal' ? 'vertical' : 'horizontal',
      };
    }
    return node;
  });

  return { ...state, root: nextRoot };
}

/**
 * Resizes the closest ancestor split along `direction`'s axis relative to `groupId` by `step`.
 */
export function resizeSplitByDirection(
  state: WorkspaceLayoutState,
  groupId: string,
  direction: 'left' | 'right' | 'up' | 'down',
  step = 0.06,
): WorkspaceLayoutState {
  const neededAxis: SplitDirection =
    direction === 'left' || direction === 'right' ? 'horizontal' : 'vertical';
  const ancestorSplits: WorkspaceSplitNode[] = [];

  const findPath = (node: WorkspaceNode): boolean => {
    if (node.kind === 'group') {
      return node.id === groupId;
    }
    if (findPath(node.first) || findPath(node.second)) {
      ancestorSplits.push(node);
      return true;
    }
    return false;
  };
  findPath(state.root);

  const matchingSplit = ancestorSplits.find((s) => s.direction === neededAxis);
  if (!matchingSplit) return state;

  const delta = direction === 'right' || direction === 'down' ? step : -step;
  return resizeSplitRatio(state, matchingSplit.id, matchingSplit.ratio + delta);
}

/**
 * Swaps the currently focused group with its geometric neighbor in `direction` (`Alt+Shift+Arrows` / Kubik style).
 */
export function swapAdjacentInDirection(
  state: WorkspaceLayoutState,
  direction: 'left' | 'right' | 'up' | 'down',
): WorkspaceLayoutState {
  const movedFocus = focusAdjacentGroup(state, direction);
  const targetId = movedFocus.focusedGroupId;
  if (!targetId || targetId === state.focusedGroupId) return state;
  return swapGroups(state, state.focusedGroupId, targetId);
}

/**
 * Cycles active tab inside `groupId` (`Ctrl+Alt+Tab` / Kubik stacked tab cycling).
 */
export function cycleGroupTab(
  state: WorkspaceLayoutState,
  groupId: string,
  delta: 1 | -1,
): WorkspaceLayoutState {
  const group = findGroup(state.root, groupId);
  if (!group || group.tabIds.length <= 1) return state;
  const idx = group.tabIds.indexOf(group.activeTabId);
  const nextIdx =
    idx < 0
      ? 0
      : (idx + delta + group.tabIds.length) % group.tabIds.length;
  return activateTab(state, groupId, group.tabIds[nextIdx]);
}
