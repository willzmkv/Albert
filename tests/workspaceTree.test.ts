import { describe, expect, it } from 'vitest';
import {
  addTabToGroup,
  closeGroup,
  closeTab,
  collectGroupTabs,
  computeGroupNormalizedRects,
  createSinglePaneWorkspace,
  createTabSpec,
  createWorkspacePreset,
  createWorkspaceTabForState,
  cycleFocusedGroup,
  cycleGroupTab,
  findGroup,
  focusAdjacentGroup,
  getGroupOrder,
  getPaneTitleForTab,
  isWorkspaceModuleId,
  MODULE_DEFAULT_TITLES,
  moveTab,
  normalizeWorkspaceState,
  resizeSplitByDirection,
  resizeSplitRatio,
  rotateParentSplit,
  splitAutoBsp,
  splitGroup,
  swapAdjacentInDirection,
  swapGroups,
  toggleMaximizeGroup,
  type WorkspaceLayoutState,
} from '../src/client/workspace/workspaceTree';
import {
  BUILTIN_WORKSPACE_COMMANDS,
  parseWorkspaceCommand,
} from '../src/client/workspace/workspaceCommands';

describe('workspaceTree', () => {
  it('creates single pane and built-in multi-pane presets cleanly', () => {
    const single = createSinglePaneWorkspace('browse');
    expect(getGroupOrder(single.root)).toHaveLength(1);
    const onlyGroup = getGroupOrder(single.root)[0];
    expect(onlyGroup.tabIds).toHaveLength(1);
    expect(single.tabsById[onlyGroup.activeTabId].module).toBe('browse');
    expect(single.focusedGroupId).toBe(onlyGroup.id);
    expect(single.maximizedGroupId).toBeNull();

    const fxCurves = createWorkspacePreset('effects-curves');
    expect(fxCurves.root.kind).toBe('split');
    const fxGroups = getGroupOrder(fxCurves.root);
    expect(fxGroups).toHaveLength(2);
    expect(fxCurves.tabsById[fxGroups[0].activeTabId]).toMatchObject({
      module: 'effects',
      initialEffectsSubView: 'presets',
    });
    expect(fxCurves.tabsById[fxGroups[1].activeTabId].module).toBe('curves');

    const ctrlCurves = createWorkspacePreset('controls-curves');
    const ctrlGroups = getGroupOrder(ctrlCurves.root);
    expect(ctrlGroups.map((g) => ctrlCurves.tabsById[g.activeTabId].module)).toEqual([
      'controls',
      'curves',
    ]);

    const fxCtrl = createWorkspacePreset('effects-controls');
    const fxCtrlGroups = getGroupOrder(fxCtrl.root);
    expect(fxCtrlGroups.map((g) => fxCtrl.tabsById[g.activeTabId].module)).toEqual([
      'effects',
      'controls',
    ]);

    const studio = createWorkspacePreset('studio');
    const studioGroups = getGroupOrder(studio.root);
    expect(studioGroups).toHaveLength(3);
    expect(studioGroups.map((g) => studio.tabsById[g.activeTabId].module)).toEqual([
      'browse',
      'effects',
      'curves',
    ]);
  });

  it('splits groups horizontally and vertically, adds stacked tabs, and labels duplicate instances', () => {
    let state = createSinglePaneWorkspace('browse');
    const g1 = getGroupOrder(state.root)[0];

    const secondBrowse = createTabSpec('browse');
    state = splitGroup(state, g1.id, 'horizontal', secondBrowse, 'after');
    const afterHoriz = getGroupOrder(state.root);
    expect(afterHoriz).toHaveLength(2);
    expect(state.focusedGroupId).toBe(afterHoriz[1].id);
    expect(getPaneTitleForTab(state, afterHoriz[0].activeTabId)).toBe('Browse #1');
    expect(getPaneTitleForTab(state, afterHoriz[1].activeTabId)).toBe('Browse #2');

    // Split second pane vertically before (top) with Curves
    state = splitGroup(state, afterHoriz[1].id, 'vertical', createTabSpec('curves'), 'before');
    const afterVert = getGroupOrder(state.root);
    expect(afterVert).toHaveLength(3);
    expect(state.tabsById[afterVert[1].activeTabId].module).toBe('curves');
    expect(state.focusedGroupId).toBe(afterVert[1].id);

    // Stack Effect Controls as another tab inside group 0
    const ctrlTab = createTabSpec('controls');
    state = addTabToGroup(state, afterVert[0].id, ctrlTab);
    const updatedG0 = findGroup(state.root, afterVert[0].id)!;
    expect(updatedG0.tabIds).toHaveLength(2);
    expect(updatedG0.activeTabId).toBe(ctrlTab.id);
    expect(state.focusedGroupId).toBe(afterVert[0].id);
  });

  it('closes tabs and collapses empty split nodes cleanly while protecting the final tab', () => {
    let state = createWorkspacePreset('effects-curves');
    const groups = getGroupOrder(state.root);
    const gLeft = groups[0];
    const gRight = groups[1];

    // Trying to close last tab in workspace leaves single pane safe
    let single = createSinglePaneWorkspace('curves');
    const onlyG = getGroupOrder(single.root)[0];
    single = closeTab(single, onlyG.id, onlyG.activeTabId);
    expect(getGroupOrder(single.root)).toHaveLength(1);

    // Closing right group promotes left group cleanly to root
    state = toggleMaximizeGroup(state, gRight.id);
    expect(state.maximizedGroupId).toBe(gRight.id);
    state = closeTab(state, gRight.id, gRight.activeTabId);
    expect(state.root.kind).toBe('group');
    expect(getGroupOrder(state.root)).toHaveLength(1);
    expect(state.focusedGroupId).toBe(gLeft.id);
    expect(state.maximizedGroupId).toBeNull();
    expect(Object.keys(state.tabsById)).toHaveLength(1);

    // Closing whole multi-tab group drops its tabs cleanly
    let multi = createWorkspacePreset('effects-curves');
    const multiGroups = getGroupOrder(multi.root);
    multi = addTabToGroup(multi, multiGroups[0].id, createTabSpec('browse'));
    multi = closeGroup(multi, multiGroups[0].id);
    expect(getGroupOrder(multi.root)).toHaveLength(1);
    expect(Object.keys(multi.tabsById)).toHaveLength(1);
  });

  it('moves tabs for same-group reordering, cross-group center stacking, edge splitting, and same-group unstacking', () => {
    let state = createWorkspacePreset('effects-curves');
    let [gLeft, gRight] = getGroupOrder(state.root);
    const editTab = createTabSpec('edit');
    state = addTabToGroup(state, gLeft.id, editTab);
    gLeft = findGroup(state.root, gLeft.id)!;
    const origLeftTab = gLeft.tabIds[0];

    // 1. Same-group center drop reorders tab
    state = moveTab(state, {
      sourceGroupId: gLeft.id,
      tabId: editTab.id,
      targetGroupId: gLeft.id,
      zone: 'center',
      targetTabIndex: 0,
    });
    expect(findGroup(state.root, gLeft.id)!.tabIds).toEqual([editTab.id, origLeftTab]);

    // 2. Unstack from multi-tab group by dropping onto same group bottom edge
    state = moveTab(state, {
      sourceGroupId: gLeft.id,
      tabId: editTab.id,
      targetGroupId: gLeft.id,
      zone: 'bottom',
    });
    expect(getGroupOrder(state.root)).toHaveLength(3);
    expect(findGroup(state.root, gLeft.id)!.tabIds).toEqual([origLeftTab]);

    // 3. Dock/stack into gRight center (collapsing newly emptied group!)
    const unstackedGroup = getGroupOrder(state.root).find((g) => g.activeTabId === editTab.id)!;
    state = moveTab(state, {
      sourceGroupId: unstackedGroup.id,
      tabId: editTab.id,
      targetGroupId: gRight.id,
      zone: 'center',
    });
    expect(getGroupOrder(state.root)).toHaveLength(2);
    expect(findGroup(state.root, gRight.id)!.tabIds).toContain(editTab.id);

    // 4. Move onto target left edge splits target cleanly
    gRight = findGroup(state.root, gRight.id)!;
    const curvesTab = gRight.tabIds[0];
    state = moveTab(state, {
      sourceGroupId: gRight.id,
      tabId: curvesTab,
      targetGroupId: gLeft.id,
      zone: 'left',
    });
    const order = getGroupOrder(state.root);
    expect(order).toHaveLength(3);
    expect(state.tabsById[order[0].activeTabId].module).toBe('curves');
  });

  it('clamps split ratios, swaps group contents, computes geometric rects, and navigates focus', () => {
    let state = createWorkspacePreset('studio');
    if (state.root.kind !== 'split') throw new Error('Expected split root');
    state = resizeSplitRatio(state, state.root.id, 0.99);
    expect((state.root as { ratio: number }).ratio).toBe(0.85);
    state = resizeSplitRatio(state, state.root.id, Number.NaN);
    expect((state.root as { ratio: number }).ratio).toBe(0.85);

    const groups = getGroupOrder(state.root);
    const rects = computeGroupNormalizedRects(state.root);
    expect(rects[groups[0].id].x2).toBeCloseTo(0.85, 4);
    expect(rects[groups[1].id].x1).toBeCloseTo(0.85, 4);

    // Focus navigation right from left Browse lands in top-right group; down goes to bottom-right Curves
    state = { ...state, focusedGroupId: groups[0].id };
    state = focusAdjacentGroup(state, 'right');
    expect([groups[1].id, groups[2].id]).toContain(state.focusedGroupId);
    state = { ...state, focusedGroupId: groups[1].id };
    state = focusAdjacentGroup(state, 'down');
    expect(state.focusedGroupId).toBe(groups[2].id);

    // Cycle wraps around
    state = cycleFocusedGroup(state, 1);
    expect(state.focusedGroupId).toBe(groups[0].id);

    // Swap contents between two panes
    const m0 = state.tabsById[groups[0].activeTabId].module;
    const m2 = state.tabsById[groups[2].activeTabId].module;
    state = swapGroups(state, groups[0].id, groups[2].id);
    expect(state.tabsById[findGroup(state.root, groups[0].id)!.activeTabId].module).toBe(m2);
    expect(state.tabsById[findGroup(state.root, groups[2].id)!.activeTabId].module).toBe(m0);

    // Maximize toggle
    state = toggleMaximizeGroup(state, groups[0].id);
    expect(state.maximizedGroupId).toBe(groups[0].id);
    state = toggleMaximizeGroup(state, groups[0].id);
    expect(state.maximizedGroupId).toBeNull();
    expect(collectGroupTabs(state, groups[0].id)).toHaveLength(1);
  });

  it('normalizes corrupted or orphaned workspace JSON safely', () => {
    expect(getGroupOrder(normalizeWorkspaceState(null, 'curves').root)[0]).toBeTruthy();

    const broken = {
      version: 1,
      root: {
        kind: 'split',
        id: 's1',
        direction: 'horizontal',
        ratio: 99,
        first: { kind: 'group', id: 'g1', tabIds: ['missing-1', 't1'], activeTabId: 'missing-1' },
        second: { kind: 'group', id: 'g2', tabIds: ['t1', 'missing-2'], activeTabId: 't1' },
      },
      tabsById: {
        t1: { id: 't1', module: 'effects' },
        orphan: { id: 'orphan', module: 'edit' },
      },
      focusedGroupId: 'nonexistent',
      maximizedGroupId: 'nonexistent',
    };

    const norm = normalizeWorkspaceState(broken);
    const groups = getGroupOrder(norm.root);
    // g2 had duplicate 't1' removed and collapsed cleanly leaving g1 as single root
    expect(groups).toHaveLength(1);
    expect(groups[0].id).toBe('g1');
    expect(groups[0].activeTabId).toBe('t1');
    expect(norm.focusedGroupId).toBe('g1');
    expect(norm.maximizedGroupId).toBeNull();
    expect(norm.tabsById.orphan).toBeUndefined();
  });

  it('parses Linux/tmux split, open, unstack, zoom, navigation, and preset commands cleanly', () => {
    expect(BUILTIN_WORKSPACE_COMMANDS.length).toBeGreaterThanOrEqual(8);
    expect(parseWorkspaceCommand('split r curves')).toEqual({
      type: 'split',
      direction: 'horizontal',
      placement: 'after',
      module: 'curves',
    });
    expect(parseWorkspaceCommand('vs effects:controls')).toEqual({
      type: 'split',
      direction: 'horizontal',
      placement: 'after',
      module: 'controls',
    });
    expect(parseWorkspaceCommand('split r controls')).toEqual({
      type: 'split',
      direction: 'horizontal',
      placement: 'after',
      module: 'controls',
    });
    expect(parseWorkspaceCommand('preset controls+curves')).toEqual({
      type: 'apply-preset',
      presetId: 'controls-curves',
    });
    expect(parseWorkspaceCommand('preset effects+controls')).toEqual({
      type: 'apply-preset',
      presetId: 'effects-controls',
    });
    expect(parseWorkspaceCommand('hs browse')).toEqual({
      type: 'split',
      direction: 'vertical',
      placement: 'after',
      module: 'browse',
    });
    expect(parseWorkspaceCommand('split l edit')).toEqual({
      type: 'split',
      direction: 'horizontal',
      placement: 'before',
      module: 'edit',
    });
    expect(parseWorkspaceCommand('open effects:presets')).toEqual({
      type: 'open-tab',
      module: 'effects',
      effectsSubView: 'presets',
    });
    expect(parseWorkspaceCommand('open effects:plates')).toEqual({
      type: 'open-tab',
      module: 'effects',
      effectsSubView: 'plates',
    });
    expect(parseWorkspaceCommand('unstack')).toEqual({ type: 'unstack' });
    expect(parseWorkspaceCommand('zoom')).toEqual({ type: 'toggle-zoom' });
    expect(parseWorkspaceCommand('close')).toEqual({ type: 'close-tab' });
    expect(parseWorkspaceCommand('swap')).toEqual({ type: 'swap-adjacent' });
    expect(parseWorkspaceCommand('left')).toEqual({ type: 'focus-dir', direction: 'left' });
    expect(parseWorkspaceCommand('preset effects+curves')).toEqual({
      type: 'apply-preset',
      presetId: 'effects-curves',
    });
    expect(parseWorkspaceCommand('preset studio')).toEqual({
      type: 'apply-preset',
      presetId: 'studio',
    });
    expect(parseWorkspaceCommand('save Color + Motion')).toEqual({
      type: 'save-preset',
      name: 'Color + Motion',
    });
    expect(parseWorkspaceCommand('auto curves')).toEqual({
      type: 'split-auto',
      module: 'curves',
    });
    expect(parseWorkspaceCommand('rotate')).toEqual({ type: 'rotate-split' });
    expect(parseWorkspaceCommand('swap right')).toEqual({
      type: 'swap-dir',
      direction: 'right',
    });
    expect(parseWorkspaceCommand('resize left')).toEqual({
      type: 'resize-dir',
      direction: 'left',
    });
    expect(parseWorkspaceCommand('   ')).toBeNull();
    expect(parseWorkspaceCommand('unknown gibberish')).toBeNull();
  });

  it('implements Kubik-inspired Auto-BSP tiling, parent split rotation, directional swap/resize, and tab cycling', () => {
    // 1. Wide 1000x500 viewport: 1 pane -> horizontal split; 2nd split -> vertical quarter because 500x500 ties with >= -> horizontal, or 480x500 splits vertically!
    let ws = createSinglePaneWorkspace('browse');
    ws = splitAutoBsp(ws, createTabSpec('effects'), { width: 1000, height: 600 });
    expect(ws.root.kind).toBe('split');
    if (ws.root.kind !== 'split') throw new Error('Expected root split');
    expect(ws.root.direction).toBe('horizontal');

    // Make left group larger (0.65) so Auto-BSP splits left (650x600 -> horizontal)
    ws = resizeSplitRatio(ws, ws.root.id, 0.65);
    ws = splitAutoBsp(ws, createTabSpec('curves'), { width: 1000, height: 600 });
    expect(getGroupOrder(ws.root)).toHaveLength(3);

    // Tall narrow 400x800 viewport -> splits vertically automatically
    let tall = createSinglePaneWorkspace('effects');
    tall = splitAutoBsp(tall, createTabSpec('curves'), { width: 400, height: 800 });
    expect(tall.root.kind === 'split' && tall.root.direction).toBe('vertical');

    // Rotate parent split flips orientation cleanly
    const [tallTop, tallBottom] = getGroupOrder(tall.root);
    tall = rotateParentSplit(tall, tallBottom.id);
    expect(tall.root.kind === 'split' && tall.root.direction).toBe('horizontal');

    // Directional swap swaps focused pane with neighbor
    tall = { ...tall, focusedGroupId: tallTop.id };
    tall = swapAdjacentInDirection(tall, 'right');
    expect(tall.tabsById[findGroup(tall.root, tallTop.id)!.activeTabId].module).toBe('curves');

    // Keyboard directional resize shifts ancestor split ratio by 0.06
    const beforeRatio = tall.root.kind === 'split' ? tall.root.ratio : 0.5;
    tall = resizeSplitByDirection(tall, tall.focusedGroupId, 'right', 0.06);
    expect((tall.root as { ratio: number }).ratio).toBeCloseTo(beforeRatio + 0.06, 4);

    // Cycle stacked tabs inside group wraps cleanly
    const extraEdit = createTabSpec('edit');
    tall = addTabToGroup(tall, tallTop.id, extraEdit);
    tall = cycleGroupTab(tall, tallTop.id, 1);
    expect(findGroup(tall.root, tallTop.id)!.activeTabId).not.toBe(extraEdit.id);
  });

  it('tracks isolated secondary browse tabs, migrates maximizedGroupId on swap, reorders stacked tabs, and guards normalizeWorkspaceState', () => {
    // 1. Secondary browse isolation via createWorkspaceTabForState
    let ws = createSinglePaneWorkspace('browse');
    const firstBrowse = ws.tabsById[getGroupOrder(ws.root)[0].activeTabId];
    expect(firstBrowse.isolated).toBeUndefined();
    const secondBrowse = createWorkspaceTabForState(ws, 'browse');
    expect(secondBrowse.isolated).toBe(true);
    expect(createWorkspaceTabForState(ws, 'curves').isolated).toBeUndefined();

    ws = splitGroup(ws, getGroupOrder(ws.root)[0].id, 'horizontal', secondBrowse, 'after');
    const [gA, gB] = getGroupOrder(ws.root);

    // 2. swapGroups migrates maximizedGroupId onto counterpart group holding the maximized pane
    ws = toggleMaximizeGroup(ws, gA.id);
    expect(ws.maximizedGroupId).toBe(gA.id);
    const swapped = swapGroups(ws, gA.id, gB.id);
    expect(swapped.maximizedGroupId).toBe(gB.id);
    expect(findGroup(swapped.root, gB.id)!.activeTabId).toBe(firstBrowse.id);

    // 3. Same-group moveTab reorder places moved tab accurately with post-removal insertion indices
    const tabA = createTabSpec('browse');
    const tabB = createTabSpec('edit');
    const tabC = createTabSpec('curves');
    let stacked: WorkspaceLayoutState = {
      ...createSinglePaneWorkspace('browse'),
      tabsById: { [tabA.id]: tabA, [tabB.id]: tabB, [tabC.id]: tabC },
      root: {
        kind: 'group' as const,
        id: 'g-stack',
        tabIds: [tabA.id, tabB.id, tabC.id],
        activeTabId: tabA.id,
      },
      focusedGroupId: 'g-stack',
    };
    stacked = moveTab(stacked, {
      sourceGroupId: 'g-stack',
      tabId: tabA.id,
      targetGroupId: 'g-stack',
      zone: 'center',
      targetTabIndex: 1,
    });
    expect(findGroup(stacked.root, 'g-stack')!.tabIds).toEqual([tabB.id, tabA.id, tabC.id]);

    // 4. normalizeWorkspaceState rejects Object.prototype key spoofing and migrates legacy effects:controls
    const normalized = normalizeWorkspaceState({
      tabsById: {
        'tab-safe': { id: 'wrong-id', module: 'curves', isolated: true },
        'tab-legacy': { id: 'tab-legacy', module: 'effects', initialEffectsSubView: 'controls' },
      },
      root: {
        kind: 'split',
        id: 'split-1',
        direction: 'horizontal',
        ratio: 0.5,
        first: {
          kind: 'group',
          id: 'g-1',
          tabIds: ['toString', 'constructor', 'tab-safe'],
          activeTabId: 'toString',
        },
        second: {
          kind: 'group',
          id: 'g-2',
          tabIds: ['tab-legacy'],
          activeTabId: 'tab-legacy',
        },
      },
      focusedGroupId: 'g-1',
    });
    expect(Object.keys(normalized.tabsById)).toEqual(['tab-safe', 'tab-legacy']);
    expect(normalized.tabsById['tab-safe'].id).toBe('tab-safe');
    expect(normalized.tabsById['tab-safe'].isolated).toBe(true);
    expect(normalized.tabsById['tab-legacy']).toEqual({ id: 'tab-legacy', module: 'controls' });
    expect(findGroup(normalized.root, 'g-1')!.tabIds).toEqual(['tab-safe']);
  });

  it('registers valet as a valid dockable WorkspaceModuleId and command target', () => {
    expect(isWorkspaceModuleId('valet')).toBe(true);
    expect(MODULE_DEFAULT_TITLES.valet).toBe('Valet');

    const ws = createSinglePaneWorkspace('valet');
    const [grp] = getGroupOrder(ws.root);
    expect(ws.tabsById[grp.activeTabId].module).toBe('valet');

    expect(parseWorkspaceCommand('split r valet')).toEqual({
      type: 'split',
      direction: 'horizontal',
      placement: 'after',
      module: 'valet',
    });
    expect(parseWorkspaceCommand('tab valet')).toEqual({
      type: 'open-tab',
      module: 'valet',
    });
    expect(BUILTIN_WORKSPACE_COMMANDS.some((c) => c.commandText.includes('valet'))).toBe(true);
  });

  it('has no module of its own for Trays: they live in Plates, and the old words open Plates', () => {
    expect(isWorkspaceModuleId('trays')).toBe(false);
    for (const word of ['trays', 'tray', 'bandejas']) {
      expect(parseWorkspaceCommand(`split l ${word}`)).toEqual({ type: 'split', direction: 'horizontal', placement: 'before', module: 'plates' });
    }
    expect(parseWorkspaceCommand('tab trays')).toEqual({ type: 'open-tab', module: 'plates' });
    expect(parseWorkspaceCommand('split r valet')).toMatchObject({ module: 'valet' }); // not swallowed by the trays words
    expect(BUILTIN_WORKSPACE_COMMANDS.find((c) => c.commandText === 'split r valet')?.label).not.toMatch(/Trays/);
  });

  it('drops a saved Trays tab (the old separate panel) instead of resetting the whole layout', () => {
    const saved = {
      version: 1,
      root: {
        kind: 'split', id: 'sp', direction: 'horizontal', ratio: 0.5,
        first: { kind: 'group', id: 'g1', tabIds: ['t1'], activeTabId: 't1' },
        second: { kind: 'group', id: 'g2', tabIds: ['t2', 't3'], activeTabId: 't2' },
      },
      tabsById: { t1: { id: 't1', module: 'browse' }, t2: { id: 't2', module: 'trays' }, t3: { id: 't3', module: 'plates' } },
    };
    const ws = normalizeWorkspaceState(saved);
    const modules = Object.values(ws.tabsById).map((t) => t.module).sort();
    expect(modules).toEqual(['browse', 'plates']);
  });
});
