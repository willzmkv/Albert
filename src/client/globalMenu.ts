import type { MenuEntry } from './components/PremiereMenu';
import {
  createWorkspacePreset,
  getGroupOrder,
  stripModules,
  type WorkspaceModuleId,
  type WorkspacePresetId,
} from './workspace/workspaceTree';

export interface GlobalMenuContext {
  tx: (en: string, ptBr: string) => string;
  openModules: ReadonlySet<WorkspaceModuleId>;
  /** Panels that are switched off (see shared/features.ts): neither listed nor used by the layouts offered. */
  disabledModules?: ReadonlySet<WorkspaceModuleId>;
  badgeCounts: Partial<Record<WorkspaceModuleId, number>>;
  paneCount: number;
  savedLayouts: ReadonlyArray<{ id: string; name: string }>;
  favoritesOnly: boolean;
  scanning: boolean;
  conciergeShortcut: string;
  actions: {
    focusModule: (mod: WorkspaceModuleId) => void;
    applyBuiltinLayout: (id: WorkspacePresetId) => void;
    saveLayout: (name: string) => boolean;
    applySavedLayout: (id: string) => void;
    deleteSavedLayout: (id: string) => void;
    openConcierge: () => void;
    setFavoritesOnly: (value: boolean) => void;
    addFolder: () => void;
    refreshLibraries: () => void;
    openSettings: () => void;
  };
}

const MODULES: ReadonlyArray<{ id: WorkspaceModuleId; label: string }> = [
  { id: 'browse', label: 'Browse' },
  { id: 'edit', label: 'Edit' },
  { id: 'effects', label: 'Effects' },
  { id: 'controls', label: 'Effect Controls' },
  { id: 'curves', label: 'Curves' },
  { id: 'etiquette', label: 'Etiquette' },
  { id: 'folio', label: 'Folio' },
  { id: 'plates', label: 'Plates' },
  { id: 'trays', label: 'Trays' },
  { id: 'valet', label: 'Valet' },
];

export function nextLayoutName(existing: ReadonlyArray<{ name: string }>): string {
  const taken = new Set(existing.map((l) => l.name));
  let n = existing.length + 1;
  while (taken.has(`Layout ${n}`)) n += 1;
  return `Layout ${n}`;
}

/**
 * Single source of truth for Albert's global actions. Rendered as the Premiere panel flyout (≡ next
 * to the "Albert" tab) when hosted, and as an in-panel menu in standalone preview.
 */
export function buildGlobalMenuEntries(ctx: GlobalMenuContext): MenuEntry[] {
  const { tx, actions } = ctx;

  const builtinLayouts: ReadonlyArray<{ id: WorkspacePresetId; label: string }> = [
    { id: 'controls-curves', label: 'Effect Controls + Curves' },
    { id: 'effects-controls', label: 'Effects + Effect Controls' },
    { id: 'effects-curves', label: 'Effects + Curves' },
    { id: 'studio', label: tx('Studio (Browse | Effects / Curves)', 'Estúdio (Browse | Effects / Curves)') },
    { id: 'edit-curves', label: 'Edit + Curves' },
    { id: 'etiquette-folio', label: 'Etiquette + Folio' },
    { id: 'single', label: tx('Single Pane (Browse)', 'Painel Único (Browse)') },
  ];

  const disabled = ctx.disabledModules ?? new Set<WorkspaceModuleId>();
  // a layout is offered while it still has at least two panes once the switched-off panels are removed
  const offeredLayouts = builtinLayouts.filter(
    (l) => l.id === 'single' || getGroupOrder(stripModules(createWorkspacePreset(l.id), disabled).root).length >= 2,
  );

  const layoutEntries: MenuEntry[] = offeredLayouts.map((l) => ({
    id: `layout-${l.id}`,
    label: l.label,
    onSelect: () => actions.applyBuiltinLayout(l.id),
  }));

  if (ctx.savedLayouts.length > 0) {
    layoutEntries.push({ type: 'separator' });
    for (const preset of ctx.savedLayouts) {
      layoutEntries.push({
        id: `layout-saved-${preset.id}`,
        label: preset.name,
        onSelect: () => actions.applySavedLayout(preset.id),
      });
    }
    layoutEntries.push({
      id: 'layout-delete',
      label: tx('Delete Saved Layout', 'Apagar Layout Salvo'),
      children: ctx.savedLayouts.map((preset) => ({
        id: `layout-delete-${preset.id}`,
        label: preset.name,
        onSelect: () => actions.deleteSavedLayout(preset.id),
      })),
    });
  }
  layoutEntries.push(
    { type: 'separator' },
    {
      id: 'layout-save',
      label: tx('Save Current Layout', 'Salvar Layout Atual'),
      onSelect: () => {
        actions.saveLayout(nextLayoutName(ctx.savedLayouts));
      },
    },
  );

  return [
    ...MODULES.filter((m) => !disabled.has(m.id)).map((m): MenuEntry => {
      const count = ctx.badgeCounts[m.id] ?? 0;
      return {
        id: `module-${m.id}`,
        label: count > 0 ? `${m.label} (${count})` : m.label,
        checked: ctx.openModules.has(m.id),
        onSelect: () => actions.focusModule(m.id),
      };
    }),
    { type: 'separator' },
    {
      id: 'layouts',
      label: ctx.paneCount > 1 ? tx(`Layouts (${ctx.paneCount} panes)`, `Layouts (${ctx.paneCount} painéis)`) : 'Layouts',
      children: layoutEntries,
    },
    {
      id: 'concierge',
      label: tx('Concierge…', 'Concierge…'),
      shortcut: ctx.conciergeShortcut,
      onSelect: actions.openConcierge,
    },
    {
      id: 'favorites-only',
      label: tx('Favorites Only', 'Apenas Favoritos'),
      checked: ctx.favoritesOnly,
      onSelect: () => actions.setFavoritesOnly(!ctx.favoritesOnly),
    },
    { type: 'separator' },
    { id: 'add-folder', label: tx('Add Folder…', 'Adicionar Pasta…'), onSelect: actions.addFolder },
    {
      id: 'reindex',
      label: tx('Reindex Libraries', 'Reindexar Bibliotecas'),
      disabled: ctx.scanning,
      onSelect: actions.refreshLibraries,
    },
    { type: 'separator' },
    { id: 'settings', label: tx('Settings…', 'Configurações…'), onSelect: actions.openSettings },
  ];
}
