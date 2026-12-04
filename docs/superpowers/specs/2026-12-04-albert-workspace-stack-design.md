# Albert Workspace Stack — Design Specification

**Date:** 2026-12-04  
**Branch:** `feat/workspace-stack`  
**Selected Architecture:** Approach 2 — Self-Contained Tiling & Docking Workspace Stack inside single CEP 11 extension (`com.albert.premiere.panel`)

---

## 1. Goals & Constraints

- **Primary Goal:** Enable Albert to function as an all-in-one modular panel stack inside Premiere Pro (eliminating reliance on separate Premiere panels/extensions). Editors can split, dock, stack, maximize, swap, and navigate `Browse`, `Edit`, `Curves`, and `Effects` side-by-side (including multiple independent instances such as `Effects + Curves`, `2× Browse`, or `Effects (Presets) + Effects (Controls)`).
- **Controls:**
  - **Premiere-style visual drag-to-dock:** Drag any tab using pure `PointerEvents` to edge dropzones (`left`, `right`, `top`, `bottom` -> split) or `center` -> stack/merge into a tab group, plus drag-to-reorder tabs and drag split dividers.
  - **Linux terminal (`tmux` / `i3`) workflows:** Frame split controls (`Split →`, `Split ↓`, `Unstack`, `Zoom ⤢`, `Close ×`), keyboard shortcuts (`Ctrl+K`, `Alt+\`, `Alt+-`, `Alt+Z`, `Alt+W`, `Alt+Arrow*`, `Alt+[`/`]`), and an inline Command Bar (`>_`) supporting split/open/swap/zoom/preset commands.
  - **Workspace Presets:** Built-in one-click layouts plus custom user-saved workspaces persisted cleanly in `localStorage`.
- **Platform Constraints:**
  - Adobe Premiere Pro CEP 11 runs **Chromium 88** (no CSS `@container` support — use `ResizeObserver`-driven width classes alongside CSS rules).
  - Never use HTML5 `draggable="true"` on workspace tabs or splitters (`blockHtml5DragProps` + `PointerEvents` only) to preserve keyframes, MOGRT dragging, and Bricks drops.
  - No `src/jsx/` ExtendScript changes needed unless strictly necessary; if untouched, `ALBERT_HOST_VERSION` / `EXPECTED_HOST_VERSION` stay synced at `'2026-12-03-v21'`.
  - Never alter `C:\Users\dejot\AppData\Local\Albert\effect-presets.json`.

---

## 2. Core Architecture

### 2.1 Immutable Workspace Tree (`src/client/workspace/workspaceTree.ts`)

```ts
export type WorkspaceModuleId = 'browse' | 'edit' | 'curves' | 'effects';
export type SplitDirection = 'horizontal' | 'vertical';
export type WorkspaceDropZone = 'center' | 'left' | 'right' | 'top' | 'bottom';

export interface WorkspaceTabSpec {
  id: string;
  module: WorkspaceModuleId;
  title?: string;
  initialEffectsSubView?: 'presets' | 'catalog' | 'controls';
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
  ratio: number; // clamped 0.15..0.85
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
```

Pure immutable helpers handle:
- **`createSinglePaneWorkspace(module)`** & **`createWorkspacePreset(presetId)`**:
  - `single` (`Browse`)
  - `effects-curves` (`[Effects (Presets) | Curves]` side-by-side)
  - `edit-curves` (`[Edit | Curves]` side-by-side)
  - `studio` (`[Browse | [Effects / Curves]]` 3-pane studio layout)
- **`splitGroup(state, groupId, direction, tabSpec, placement?)`**: Replaces target group with a `WorkspaceSplitNode`, focusing the newly created group.
- **`addTabToGroup(state, groupId, tabSpec)`**: Adds/activates a new tab inside a stacked group.
- **`moveTab(state, { sourceGroupId, tabId, targetGroupId, zone, targetTabIndex? })`**:
  - `zone === 'center'` inside same group reorders tabs; onto another group docks/stacks the tab into target group and collapses `sourceGroupId` if emptied.
  - `zone === 'left' | 'right' | 'top' | 'bottom'` detaches `tabId` (even from the same group when `tabIds.length >= 2`, i.e., **Unstack / Split Out**) and splits the target group cleanly.
- **`closeTab(state, groupId, tabId)` / `closeGroup(state, groupId)`**: Collapses empty groups by promoting sibling nodes; refuses to delete the last remaining tab in the workspace.
- **`resizeSplitRatio(state, splitId, ratio)`**: Clamps ratio to `[0.15, 0.85]`.
- **`toggleMaximizeGroup(state, groupId)`**: Sets/clears `maximizedGroupId` (`tmux` zoom behavior).
- **`focusAdjacentGroup(state, direction)` / `cycleFocusedGroup(state, step)`**: Directional center/bounds traversal (`left`/`right`/`up`/`down`) and depth-first pane cycling.
- **`normalizeWorkspaceState(raw, fallbackModule?)`**: Sanitizes persisted JSON and migrates orphaned tab references safely.

### 2.2 Terminal Command Engine (`src/client/workspace/workspaceCommands.ts`)

Pure parser + dispatcher for `WorkspaceCommandBar` (`Ctrl+K` / `>_` button in `TopBar`):
- Split commands: `split r <mod>`, `vs <mod>` (horizontal split right), `split d <mod>`, `hs <mod>` (vertical split down); defaults to `'curves'` or `'effects'` smartly if `<mod>` omitted (e.g. from `Effects` defaults to `Curves`, from `Curves` defaults to `Effects`). Supports subviews: `effects:presets`, `effects:catalog`, `effects:controls`.
- Stack & tab commands: `open <mod>` / `tab <mod>` (add tab in focused group), `unstack` / `detach` (split active tab into sibling pane), `swap` (swap with adjacent pane), `zoom` / `max`, `close` / `q`.
- Focus commands: `left`, `right`, `up`, `down`, `next`, `prev`.
- Presets: `preset single`, `preset effects+curves`, `preset edit+curves`, `preset studio`, `save <name>`.

### 2.3 Panel Independence & Responsive Per-Pane Layout

1. **`BrowsePanel.tsx`:** Extracts `<FolderTree />` + `<AssetGrid />` into a dedicated per-pane component backed by `.browse-panel`.
   - `FolderTree` and `AssetGrid` accept optional local override props (`selectedFolderPath`, `onSelectFolder`, `searchQuery`, `favoritesOnly`, `expandedFolders`, `onToggleExpand`) defaulting to `useAlbertStore` selectors when omitted.
   - `2× Browse` instances maintain independent folder/filter/search state per `tabId`, with the focused `Browse` pane also reachable from the `TopBar` search box.
   - `.browse-panel` tracks its own width via `ResizeObserver` (`>= 470px` horizontal `[FolderTree | AssetGrid]`; `< 470px` vertical stack `[FolderTree / AssetGrid]` + compact grid), replacing the legacy global `.workspace` media/container flex-column override in `theme.css`.
2. **`EffectsPanel.tsx`:** Accepts optional `paneId`, `initialSubView?: EffectsSubView`, `isVisible?: boolean`, and `onOpenCurves?: () => void`.
   - Clicking `Curvas` from Effect Controls focuses an open `Curves` pane or opens/splits one cleanly without closing `Effects`.
3. **`CurvesPanel.tsx`:** Already uses `.curves-root` + `ResizeObserver` (`.curves-wide` >= `640px`, `.curves-narrow` < `640px`), so inside a narrower `320px–520px` split pane it automatically presents compact stacked mode while wider panes show side-by-side `Effect Controls | Curvas · Smoothify` automatically. Accepts optional `isVisible?: boolean`.
4. **Coordinated Host Polling (`useAlbertStore.ts`):**
   - Replaces isolated `if (activeTab !== ...)` `setInterval` timers in `CurvesPanel` and `EffectsPanel` with a reference-counted coordinated clip-effects polling coordinator (`registerClipEffectsSync()` / active mount set), so mounting `Effects (Controls)` and `Curves` side-by-side runs strictly **one** 600ms host poll instead of duplicate concurrent `evalScript` calls.

### 2.4 Workspace Shell UI (`WorkspaceRenderer.tsx`, `WorkspaceGroupPane.tsx`, `WorkspaceCommandBar.tsx`, `TopBar.tsx`)

- **`App.tsx`:** Hosts `WorkspaceProvider` / store-backed workspace state synced with `localStorage` (`albert.workspace.layout.v1` + `albert.workspace.presets.v1`), rendering `<WorkspaceRenderer />` inside `<main className="workspace workspace-host">`.
- **`TopBar.tsx`:** Keeps brand badge, quick module buttons (click = focus existing module tab or open in focused group; `Alt+Click` = split right immediately), Workspace Preset dropdown (`Layouts ▾`), `>_` Command Bar trigger (`Ctrl+K`), contextual Browse search input (synced to focused Browse pane), and utility actions.
- **Pane Chrome (`.ws-pane-bar`):** Compact `26px` tab bar per group with tab pills (clickable to focus, middle-click or `×` to close, pointer drag to dock across any group edge/center with translucent `#3d8bff` Premiere-style dropzones) plus compact split/unstack/zoom/close buttons on the right.

---

## 3. Verification & Quality Criteria

- Pure Vitest coverage for `workspaceTree` (all tree mutations, edge collapsing, unstacking, ratio clamping, focus traversal, JSON migration) and `workspaceCommands` (parser + executor).
- Component/SSR render tests (`WorkspaceShell.test.ts` + updated `curvesPanel.test.ts` & `useAlbertStore.test.ts`) verifying multi-pane simultaneous rendering (`Effects + Curves`), independent `2× Browse` props, single coordinated clip-effects poll when both panes mount, and zero HTML5 `draggable="true"` leaks.
- Full `npm run typecheck`, `npx vitest run` (0 skips), `code-reviewer` (`APPROVED`), `npm run deploy`, and SHA-256 parity in `C:\Users\dejot\AppData\Roaming\Adobe\CEP\extensions\com.albert.premiere\`.
