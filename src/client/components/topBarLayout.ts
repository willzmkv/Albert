import type { WorkspaceModuleId } from '../workspace/workspaceTree';

export interface TopBarModuleSpec {
  id: WorkspaceModuleId;
  label: string;
  fullWidthPx: number;
}

export const TOPBAR_MODULES: readonly TopBarModuleSpec[] = [
  { id: 'browse', label: 'Browse', fullWidthPx: 72 },
  { id: 'edit', label: 'Edit', fullWidthPx: 54 },
  { id: 'effects', label: 'Effects', fullWidthPx: 64 },
  { id: 'controls', label: 'Effect Controls', fullWidthPx: 108 },
  { id: 'curves', label: 'Curves', fullWidthPx: 68 },
  { id: 'etiquette', label: 'Etiquette', fullWidthPx: 78 },
  { id: 'folio', label: 'Folio', fullWidthPx: 56 },
  { id: 'valet', label: 'Valet', fullWidthPx: 58 },
];

export type TopBarOverflowOptionId = 'layouts' | 'favorites' | 'addFolder' | 'refresh';

export type TopBarDensityMode = 'full' | 'icons' | 'overflow';

export interface TopBarResponsiveLayout {
  mode: TopBarDensityMode;
  showBrandText: boolean;
  showTabLabels: boolean;
  showLayoutsText: boolean;
  visibleModules: WorkspaceModuleId[];
  overflowModules: WorkspaceModuleId[];
  overflowOptions: TopBarOverflowOptionId[];
}

function estimateBadgePx(count: number | undefined): number {
  if (!count || count <= 0) return 0;
  return count >= 10 ? 22 : 17;
}

export function computeTopBarLayout(
  containerWidth: number,
  activeTab: WorkspaceModuleId,
  badgeCounts: Partial<Record<WorkspaceModuleId, number>>,
  paneCount: number,
): TopBarResponsiveLayout {
  const allModuleIds = TOPBAR_MODULES.map((m) => m.id);

  // Before measurement (SSR or first layout frame), keep full layout intact
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) {
    return {
      mode: 'full',
      showBrandText: true,
      showTabLabels: true,
      showLayoutsText: true,
      visibleModules: allModuleIds,
      overflowModules: [],
      overflowOptions: [],
    };
  }

  let totalBadgePx = 0;
  for (const mod of TOPBAR_MODULES) {
    totalBadgePx += estimateBadgePx(badgeCounts[mod.id]);
  }

  const outerChromePx = 30;
  const fullBrandPx = 74;
  const fullTabsPx =
    TOPBAR_MODULES.reduce((sum, m) => sum + m.fullWidthPx, 6) + totalBadgePx;
  const fullToolsPx = 248;
  const fullRequiredPx = outerChromePx + fullBrandPx + fullTabsPx + fullToolsPx;

  if (containerWidth >= fullRequiredPx) {
    return {
      mode: 'full',
      showBrandText: true,
      showTabLabels: true,
      showLayoutsText: true,
      visibleModules: allModuleIds,
      overflowModules: [],
      overflowOptions: [],
    };
  }

  const iconTabBasePx = 28;
  const allIconTabsPx =
    TOPBAR_MODULES.length * iconTabBasePx + 6 + totalBadgePx;
  const layoutsFullToolsPx = 244;
  const layoutsCompactToolsPx = paneCount > 1 ? 196 : 190;
  const iconBrandOnlyPx = 26;

  // Compact icon-tabs + labeled brand/Layouts when space allows
  if (containerWidth >= outerChromePx + fullBrandPx + allIconTabsPx + layoutsFullToolsPx) {
    return {
      mode: 'icons',
      showBrandText: true,
      showTabLabels: false,
      showLayoutsText: true,
      visibleModules: allModuleIds,
      overflowModules: [],
      overflowOptions: [],
    };
  }

  if (containerWidth >= outerChromePx + iconBrandOnlyPx + allIconTabsPx + layoutsCompactToolsPx) {
    return {
      mode: 'icons',
      showBrandText: containerWidth >= outerChromePx + fullBrandPx + allIconTabsPx + layoutsCompactToolsPx,
      showTabLabels: false,
      showLayoutsText: false,
      visibleModules: allModuleIds,
      overflowModules: [],
      overflowOptions: [],
    };
  }

  // Narrow overflow '+' mode: keep single-line with options right beside tools + '+' overflow button
  const collapseSecondaryOptions = containerWidth < 340;
  const overflowOptions: TopBarOverflowOptionId[] = collapseSecondaryOptions
    ? ['layouts', 'favorites', 'addFolder', 'refresh']
    : [];
  const toolsPx = collapseSecondaryOptions ? 72 : layoutsCompactToolsPx;
  const overflowBtnPx = 30;
  const tabsBudget = Math.max(
    44,
    containerWidth - outerChromePx - iconBrandOnlyPx - toolsPx - overflowBtnPx - 6,
  );

  const widthForModule = (id: WorkspaceModuleId): number =>
    iconTabBasePx + estimateBadgePx(badgeCounts[id]);

  const visible: WorkspaceModuleId[] = [];
  let usedPx = 0;
  for (const mod of TOPBAR_MODULES) {
    const w = widthForModule(mod.id);
    if (visible.length === 0 || usedPx + w <= tabsBudget) {
      visible.push(mod.id);
      usedPx += w;
    } else {
      break;
    }
  }

  // Guarantee the active module stays directly visible on the bar instead of hidden in '+'
  if (!visible.includes(activeTab) && allModuleIds.includes(activeTab) && visible.length > 0) {
    const activeW = widthForModule(activeTab);
    while (visible.length > 1 && usedPx + activeW > tabsBudget) {
      const removed = visible.pop()!;
      usedPx -= widthForModule(removed);
    }
    if (visible.length > 0 && usedPx + activeW > tabsBudget) {
      const popped = visible.pop()!;
      usedPx -= widthForModule(popped);
    }
    visible.push(activeTab);
  }

  const visibleSet = new Set(visible);
  const overflowModules = allModuleIds.filter((id) => !visibleSet.has(id));

  return {
    mode: 'overflow',
    showBrandText: false,
    showTabLabels: false,
    showLayoutsText: false,
    visibleModules: visible,
    overflowModules,
    overflowOptions,
  };
}
