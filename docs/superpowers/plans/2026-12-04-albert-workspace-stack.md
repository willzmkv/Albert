# Albert Workspace Stack Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Transform Albert into a self-contained tmux + Premiere-style tiling and docking workstation inside a single CEP 11 panel (`com.albert.premiere.panel`) with infinite horizontal/vertical splits, dockable tab stacks, drag-to-dock blue dropzones, Linux terminal split commands (`Ctrl+K`), saved workspace presets, independent module instances (`Browse`, `Edit`, `Curves`, `Effects`), and coordinated host polling.

**Architecture:** Build pure immutable workspace tree and command parser modules under `src/client/workspace/`, integrate coordinated single-host clip-effects polling and workspace preset persistence into Zustand (`useAlbertStore.ts`), isolate per-pane module state/responsiveness (`BrowsePanel`, `FolderTree`, `AssetGrid`, `EffectsPanel`, `CurvesPanel`) using CEP 11-safe `ResizeObserver` containers, and wire the recursive tiling shell (`WorkspaceRenderer`, `WorkspaceGroupPane`, `WorkspaceCommandBar`, `TopBar`, `App.tsx`, `theme.css`) without any HTML5 `draggable="true"` handlers.

**Tech Stack:** React 18, TypeScript 5, Zustand, D3, Lucide Icons, Vite 6 (IIFE CEP bundle), Vitest, CEP 11 / Chromium 88.

---

### Task 1: Pure Workspace Tree & Command Engine (TDD)

**Files:**
- Create: `src/client/workspace/workspaceTree.ts`
- Create: `src/client/workspace/workspaceCommands.ts`
- Test: `tests/workspaceTree.test.ts`

- [x] **Step 1: Write failing unit tests for `workspaceTree` and `workspaceCommands`**
  Cover `createSinglePaneWorkspace`, built-in presets (`effects-curves`, `edit-curves`, `studio`), `splitGroup` (horizontal/vertical), `addTabToGroup`, `closeTab` (collapsing empty split parents cleanly and blocking closing the last workspace tab), `moveTab` (same-group reorder, cross-group center stack/dock, edge split, and same-group unstack when `>= 2` tabs exist), `resizeSplitRatio` (`0.15..0.85`), `toggleMaximizeGroup`, `focusAdjacentGroup`/`cycleFocusedGroup`, `normalizeWorkspaceState`, and `parseWorkspaceCommand` (`split r effects:controls`, `vs curves`, `hs browse`, `unstack`, `zoom`, `close`, `swap`, `preset effects+curves`).
- [x] **Step 2: Run `npx vitest run tests/workspaceTree.test.ts` -> confirm FAIL (modules not created yet)**
- [x] **Step 3: Implement `src/client/workspace/workspaceTree.ts` and `src/client/workspace/workspaceCommands.ts`**
- [x] **Step 4: Run `npx vitest run tests/workspaceTree.test.ts` -> confirm PASS**

### Task 2: Store Coordinated Clip-Effects Polling & Active Workspace Sync

**Files:**
- Modify: `src/client/state/useAlbertStore.ts`
- Test: `tests/useAlbertStore.test.ts`

- [x] **Step 1: Check clip-effects polling coordination**
  Add lightweight reference-counted mounted-sync coordinator (`clipEffectsSyncSubscribers` + `registerClipEffectsSync` / shared 600ms single timer inside `useAlbertStore.ts` or helper) so any number of mounted visible `Curves` / `Effects (controls)` panes trigger strictly one serialized 600ms host poll instead of duplicate concurrent `evalScript` loops. Keep `activeTab` / `setActiveTab` syncing cleanly so store unit tests and cross-panel actions remain 100% compatible.
- [x] **Step 2: Add unit tests confirming single shared host poll when both `Curves` and `Effects` subscribe and clean teardown when all unmount.**

### Task 3: Modular Independent Panels (`BrowsePanel`, `FolderTree`, `AssetGrid`, `EffectsPanel`, `CurvesPanel`)

**Files:**
- Create: `src/client/components/BrowsePanel.tsx`
- Modify: `src/client/components/FolderTree.tsx`
- Modify: `src/client/components/AssetGrid.tsx`
- Modify: `src/client/components/EffectsPanel.tsx`
- Modify: `src/client/components/CurvesPanel.tsx`
- Modify: `src/client/styles/theme.css`

- [x] **Step 1: Extract `<BrowsePanel />` hosting `<FolderTree />` and `<AssetGrid />` with per-pane search/folder/kind/favorites state (optional props falling back to global store for single-pane backward compatibility), plus `ResizeObserver` stacking when pane width `< 470px` (CEP 11 safe) and TopBar active-Browse query synchronization.**
- [x] **Step 2: Update `EffectsPanel` & `CurvesPanel` to accept optional `initialSubView`, `isVisibleInWorkspace`, and `onOpenCurvesInWorkspace` props, registering into the coordinated `useAlbertStore` clip-effects sync instead of self-polling via `activeTab`.**

### Task 4: Recursive Workspace Shell, Drag-to-Dock Blue Zones, Command Bar & TopBar

**Files:**
- Create: `src/client/components/WorkspaceGroupPane.tsx`
- Create: `src/client/components/WorkspaceRenderer.tsx`
- Create: `src/client/components/WorkspaceCommandBar.tsx`
- Modify: `src/client/components/TopBar.tsx`
- Modify: `src/client/App.tsx`
- Modify: `src/client/styles/theme.css`

- [x] **Step 1: Build `WorkspaceGroupPane.tsx` & `WorkspaceRenderer.tsx` with pure `PointerEvents` tab drag-to-dock (`.ws-drop-overlay` highlighting `left`/`right`/`top`/`bottom`/`center` Premiere blue zones), draggable `.ws-splitter` dividers (clamped `0.15..0.85`, double-click `0.5`), tab stack reordering, unstack button, zoom maximize (`Alt+Z`), split H/V buttons, and close tab (`Alt+W`).**
- [x] **Step 2: Build `WorkspaceCommandBar.tsx` (`Ctrl+K` / `>_`) and keyboard shortcut listener (`Alt+\`, `Alt+-`, `Alt+Z`, `Alt+W`, `Alt+Arrow*`, `Alt+[`/`]`) that ignores Premiere/input focus safely.**
- [x] **Step 3: Upgrade `TopBar.tsx` & `App.tsx` with module launcher tabs (focus open module or `Alt+Click` to split), Layout Preset switcher (`Layouts ▾` + custom user-saved workspaces), `>_` Command Bar button, contextual Browse search bar, and clean `.workspace-host` layout.**

### Task 5: Comprehensive Verification, Code Review & CEP Deploy

**Files:**
- Create: `tests/WorkspaceShell.test.ts`
- Modify: `tests/curvesPanel.test.ts` (if any container CSS selector shifted from `.workspace` -> `.browse-panel`)
- Modify: `docs/superpowers/plans/2026-12-04-albert-workspace-stack.md`

- [x] **Step 1: Add SSR & store integration tests (`tests/WorkspaceShell.test.ts`) verifying simultaneous multi-pane `Effects + Curves` rendering, `2× Browse` isolated instance rendering, Command Bar open state, Premiere blue dropzones, and zero `draggable="true"` on workspace tabs/splitters.**
- [x] **Step 2: Run `npm run typecheck`, `npx vitest run` (100% pass, 0 skips), and `npm run deploy`.**
- [x] **Step 3: Dispatch `code-reviewer`, resolve any findings, re-verify typecheck/tests/deploy + SHA-256 parity in CEP extension directory + confirm `effect-presets.json` untouched, commit, and push `feat/workspace-stack` to GitHub.**

---

## Progresso & Conclusão (2026-12-04)

- **Status:** Concluído e deployado em `feat/workspace-stack`.
- **Arquitetura entregue + extensões Kubik:**
  - Motor imutável de árvore de splits/grupos (`src/client/workspace/workspaceTree.ts`) e interpretador Linux/tmux/Kubik (`src/client/workspace/workspaceCommands.ts`) com `splitAutoBsp` (`Alt+T` / `auto <mod>`), `rotateParentSplit` (`Alt+O` / `↻` / `rotate`), swap direcional (`Alt+Shift+Setas` / `swap <dir>`), resize direcional (`Ctrl+Alt+Setas` / `resize <dir>`), monocle zoom (`Alt+Z`/`Alt+M`), troca rápida de abas empilhadas (`Ctrl+Alt+Tab`), drag de swap pela alça `.ws-pane-grip-spacer` e middle-click close em abas.
  - Coordenador único `registerClipEffectsSync` em `useAlbertStore.ts` para polling único de host (`600ms`) quando múltiplos painéis `Curves` e `Effects` estão visíveis simultaneamente.
  - Responsividade CEP 11 / Chromium 88 via `ResizeObserver` em `BrowsePanel` (`browse-narrow`), `WorkspaceGroupPane` (`ws-pane-narrow` / `ws-pane-compact`) e `CurvesPanel` (`curves-wide` / `curves-narrow` / `curves-compact-360` / `curves-compact-300`), evitando colisões de `@media` em sub-painéis estreitos e preservando `dragstart` nativo do Premiere para `AssetCard` e `EffectsPanel`.
- **Validações após a edição final:**
  - `npm run typecheck` OK
  - `npx vitest run`: `20/20` arquivos, `137/137` testes passando (0 skips)
  - `npm run deploy`: Vite (`dist/client/assets/index-D0Qwgy7t.js`) + ES3 (`dist/jsx/albert-ppro.jsx`) + paridade SHA-256 100% em `C:\Users\dejot\AppData\Roaming\Adobe\CEP\extensions\com.albert.premiere\`
  - `code-reviewer`: Veredito **APPROVED**
  - `C:\Users\dejot\AppData\Local\Albert\effect-presets.json`: intacto (`41514 bytes`)
