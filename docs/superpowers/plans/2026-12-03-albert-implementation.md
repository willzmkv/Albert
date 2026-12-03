# Albert Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build **Albert**, a personal Adobe Premiere Pro CEP extension (React + TypeScript + Node.js + ExtendScript) with full local folder scanning, thumbnail/preview generation via `ffmpeg`, `.mogrt` parsing and complete multi-clip timeline editing, presets/palettes, a decoupled CMake C++ `.albertbricks` importer module, and original After Effects starter MOGRT generators.

**Architecture:** The CEP panel runs React 18 + Zustand inside Chromium with `--enable-nodejs`, handling folder indexing (`D:\MH_Export`, `D:\MH_Export_mogrt`, `Common\Motion Graphics Templates`, custom folders), `.mogrt` ZIP extraction (`jszip`), `ffmpeg` WebM/WebP/PNG/waveform caching, and persistent JSON config in `%LOCALAPPDATA%\Albert`. Timeline manipulation and MOGRT inspection/editing run through `dist/jsx/albert-ppro.jsx` (compiled to strict ES3-safe ExtendScript) bridged via `window.__adobe_cep__`. A standalone CMake module in `native/bricks-importer/` holds the C++ Premiere SDK importer for MOGRT drag-and-drop.

**Tech Stack:** TypeScript 5, React 18, Zustand, Vite, Vitest, JSZip, `ffmpeg`/`ffprobe`, Adobe CEP 11 / ExtendScript ES3, CMake + MSVC C++ (optional SDK module).

---

### Task 1: Project Scaffold, Shared Types & Manifest

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `CSXS/manifest.xml`, `src/shared/types.ts`
- Test: `tests/sharedTypes.test.ts`

- [ ] **Step 1:** Initialize `package.json` with `react`, `react-dom`, `zustand`, `jszip`, `lucide-react`, `vite`, `@vitejs/plugin-react`, `typescript`, `vitest`, `@types/react`, `@types/react-dom`, `@types/node` and run `npm install`.
- [ ] **Step 2:** Create `tsconfig.json` and `vite.config.ts` targeting CEP Chromium (`base: "./"`, outputting to `dist/client`).
- [ ] **Step 3:** Create `CSXS/manifest.xml` (`ExtensionBundleId="com.albert.premiere"`, menu name `"Albert"`, `PPRO 24.0`, `CSXS 11.0`, `--enable-nodejs`, `--allow-file-access`, `--allow-file-access-from-files`, `ScriptPath="./jsx/albert-ppro.jsx"`).
- [ ] **Step 4:** Write `src/shared/types.ts` defining `MediaKind`, `LibraryRootConfig`, `AssetItem`, `FolderNode`, `MogrtControlType`, `MogrtControlDef`, `MogrtDefinition`, `PropertyNode`, `PresetRecord`, `PaletteRecord`, `SelectionEditorState`, `InsertOptions`, `AlbertConfig`.
- [ ] **Step 5:** Write `tests/sharedTypes.test.ts` verifying type constants & helper guards; run `npx vitest run tests/sharedTypes.test.ts`; commit.

---

### Task 2: Persistent Store (`configStore.ts`)

**Files:**
- Create: `src/node/fsBridge.ts`, `src/node/configStore.ts`
- Test: `tests/configStore.test.ts`

- [ ] **Step 1:** Write failing tests in `tests/configStore.test.ts` covering default folder auto-detection (only adding paths that exist, plus `createDefaultConfig` with custom base dir), saving/loading `favorites`, `presets`, `palettes`, `definitions`, and `addFolder`/`removeFolder`.
- [ ] **Step 2:** Run `npx vitest run tests/configStore.test.ts` and confirm FAIL.
- [ ] **Step 3:** Implement `src/node/fsBridge.ts` (safe Node `fs`/`path`/`os`/`crypto`/`child_process` resolution in both Vite/CEP `--enable-nodejs` and Vitest) and `src/node/configStore.ts` using atomic JSON writes under `%LOCALAPPDATA%\Albert` (or injected `baseDir` for tests).
- [ ] **Step 4:** Run `npx vitest run tests/configStore.test.ts` and confirm PASS.
- [ ] **Step 5:** Commit.

---

### Task 3: `.mogrt` ZIP Parser (`mogrtParser.ts`)

**Files:**
- Create: `src/node/mogrtParser.ts`
- Test: `tests/mogrtParser.test.ts`

- [ ] **Step 1:** Write failing tests in `tests/mogrtParser.test.ts`:
  - Parse a synthetic `.mogrt` ZIP containing `definition.json` (with Text, Color, Slider, Checkbox, Dropdown, Point2D, Angle, Group, Duration), `thumb.png`, `thumb.mp4`.
  - Parse a real `.mogrt` from `C:\Users\dejot\AppData\Roaming\Adobe\Common\Motion Graphics Templates\(a) - Insert Sites.mogrt` (skip gracefully only if missing) verifying `capsuleID`, `capsuleName`, `framesize`, `durationSeconds`, and `controls`.
  - Handle malformed/missing `definition.json` cleanly with descriptive error.
- [ ] **Step 2:** Run `npx vitest run tests/mogrtParser.test.ts` and confirm FAIL.
- [ ] **Step 3:** Implement `src/node/mogrtParser.ts` using `jszip`: extracts localized `uiName`/`capsuleName`, normalizes `clientControls` into `MogrtControlDef[]`, resolves `framesize` and `durationSeconds` (`duration.value / duration.scale`), extracts `thumb.png` and `thumb.mp4` bytes on demand.
- [ ] **Step 4:** Run `npx vitest run tests/mogrtParser.test.ts` and confirm PASS.
- [ ] **Step 5:** Commit.

---

### Task 4: Recursive Library Scanner (`libraryScanner.ts`)

**Files:**
- Create: `src/node/libraryScanner.ts`
- Test: `tests/libraryScanner.test.ts`

- [ ] **Step 1:** Write failing tests in `tests/libraryScanner.test.ts`:
  - Build a temp directory tree with `.mogrt`, `.mp4`, `.mov`, `.wav`, `.mp3`, `.png`, `.jpg`, plus ignored folders `(Footage)`, `_tools`, `_AlbertPreviews`, `Adobe After Effects Auto-Save`, `.git`, and `.aep`/`.txt` files.
  - Assert ignored folders and non-asset files (`.aep`, `.txt`) are excluded, item counts per folder roll up accurately, deterministic IDs (`sha1` of normalized path) are assigned, and search/favorites filtering works.
  - Add an integration test verifying real scan of `D:\MH_Export` excludes `_tools` and `(Footage)` and indexes `.wav`/`.mp4`/`.png`/`.jpg`/`.mov`/`.mp3`.
- [ ] **Step 2:** Run `npx vitest run tests/libraryScanner.test.ts` and confirm FAIL.
- [ ] **Step 3:** Implement `src/node/libraryScanner.ts` with async recursive traversal, `IGNORE_DIRS` set, extension classifier (`mogrt`, `video`, `audio`, `image`), and fast search helper.
- [ ] **Step 4:** Run `npx vitest run tests/libraryScanner.test.ts` and confirm PASS.
- [ ] **Step 5:** Commit.

---

### Task 5: Preview & Waveform Generator (`previewGenerator.ts`), Bricks Builder & Font Enumerator

**Files:**
- Create: `src/node/previewGenerator.ts`, `src/node/bricksBuilder.ts`, `src/node/fontEnumerator.ts`
- Test: `tests/previewGenerator.test.ts`, `tests/bricksBuilder.test.ts`

- [ ] **Step 1:** Write failing tests in `tests/previewGenerator.test.ts` and `tests/bricksBuilder.test.ts`:
  - Test `.albertbricks` temp file generation matching `{ streams: [{ hasVideo: true, hasAudio, videoFrameRate, videoFrameRateDivisor, videoFrameCount }] }`.
  - Test `previewGenerator` on real sample `.mp4` and `.wav` from `D:\MH_Export` and real `.mogrt` generating cached `poster.png`, `preview.webm` (VP8), `preview.webp`, and `waveform.json` (`peaks` normalized `0..1`), plus concurrency queue and cache hit reuse.
- [ ] **Step 2:** Run tests and confirm FAIL.
- [ ] **Step 3:** Implement `previewGenerator.ts` (using `ffmpeg` / `ffprobe` + `mogrtParser` embedded thumb extraction + bounded worker queue), `bricksBuilder.ts`, and `fontEnumerator.ts` (reads installed Windows font names from registry/system cleanly with cache).
- [ ] **Step 4:** Run tests and confirm PASS.
- [ ] **Step 5:** Commit.

---

### Task 6: ExtendScript Pure Codecs & ES3 Build Pipeline (`src/jsx/` + `scripts/build-jsx.mjs`)

**Files:**
- Create: `src/jsx/jsonPolyfill.ts`, `src/jsx/mogrtCodecs.ts`, `src/jsx/trackUtils.ts`, `scripts/build-jsx.mjs`
- Test: `tests/mogrtCodecs.test.ts`, `tests/jsxEs3Build.test.ts`

- [ ] **Step 1:** Write failing tests in `tests/mogrtCodecs.test.ts` covering:
  - Text JSON codec (both `fonteditinfo` format and flat array `fontEditValue[]` format: text, font family, font size, faux bold/italic, normal/allCaps/smallCaps).
  - Color codec (`[a,r,g,b]` 0..255 <-> `[r,g,b]` 0..1 <-> `#rrggbb`).
  - Point2D normalization (`[px, py]` <-> `[0..1, 0..1]`).
  - Dropdown index conversion (`1-based` <-> `0-based`).
  - Multi-clip property tree intersection (up to 8 clips).
  - Free-track finder & interval collision detection (`[start, end)` overlap checks).
  - Transition cut-offset time calculation (`cutOffsetSeconds`).
- [ ] **Step 2:** Run tests and confirm FAIL.
- [ ] **Step 3:** Implement `src/jsx/jsonPolyfill.ts`, `src/jsx/mogrtCodecs.ts`, `src/jsx/trackUtils.ts` using strict ES3-safe constructs (no `Object.defineProperty`, no `Array.prototype.map`/`filter`, bracket notation for `"default"`/`"delete"`). Write `scripts/build-jsx.mjs` using TypeScript Compiler API to bundle into `dist/jsx/albert-ppro.jsx`.
- [ ] **Step 4:** Write `tests/jsxEs3Build.test.ts` verifying `dist/jsx/albert-ppro.jsx` compiles cleanly with `vm.Script`, contains zero `Object.defineProperty`, arrow functions, or `let`/`const`, and runs pure codec exports inside `vm`. Run all tests and confirm PASS.
- [ ] **Step 5:** Commit.

---

### Task 7: Premiere Pro ExtendScript Host Runtime (`importer.ts`, `selectionEditor.ts`, `index.ts`)

**Files:**
- Create: `src/jsx/importer.ts`, `src/jsx/selectionEditor.ts`, `src/jsx/index.ts`
- Test: `tests/jsxHostApi.test.ts` (runs `dist/jsx/albert-ppro.jsx` in `vm` with mocked Premiere `app` & `qe` objects)

- [ ] **Step 1:** Write failing tests in `tests/jsxHostApi.test.ts` simulating Premiere `app.project.activeSequence`, `qe.project`, `sequence.importMGT`, `clip.getMGTComponent().properties`, testing:
  - `insertMogrt` (finds free tracks, calls `importMGT`, fixes scale 100, centers transition when `asTransition` + `cutOffsetSeconds` set).
  - `replaceMogrt` (captures existing texts/colors/transform, removes selected clip, inserts replacement, restores preserved values).
  - `insertMedia` (creates/reuses `Albert Files` bin, `importFiles`, `insertClip` at playhead).
  - `dropBricks` (finds `.albertbricks` clip, captures `trackIndex` & `start`, invokes `qe.project.undo()`, imports real MOGRT there).
  - `getSelectionState` & `setPropertyValue` / `applyPalette` / `applyPreset` / `capturePreset` across 1 and 2 selected MOGRT clips.
- [ ] **Step 2:** Run tests and confirm FAIL.
- [ ] **Step 3:** Implement `src/jsx/importer.ts`, `src/jsx/selectionEditor.ts`, `src/jsx/index.ts` (including `PlugPlugExternalObject` event dispatch `com.albert.selectionChanged`, `com.albert.sequenceActivated`, `undo`/`redo`, `setClipDuration`).
- [ ] **Step 4:** Rebuild JSX (`node scripts/build-jsx.mjs`) and run `npx vitest run` — confirm all tests PASS.
- [ ] **Step 5:** Commit.

---

### Task 8: React + TypeScript CEP UI (`src/client/`)

**Files:**
- Create: `src/client/index.html`, `src/client/main.tsx`, `src/client/cepBridge.ts`, `src/client/state/useAlbertStore.ts`, `src/client/styles/theme.css`, `src/client/components/TopBar.tsx`, `src/client/components/FolderTree.tsx`, `src/client/components/AssetGrid.tsx`, `src/client/components/EditPanel.tsx`, `src/client/components/PropertyRenderer.tsx`, `src/client/components/SettingsModal.tsx`
- Test: `tests/useAlbertStore.test.ts`

- [ ] **Step 1:** Write failing tests in `tests/useAlbertStore.test.ts` verifying store initialization, folder selection, search & kind/favorites filtering, preset save/apply flow, palette creation/apply flow, and selection enrichment merging cached `definition.json` with raw JSX property values.
- [ ] **Step 2:** Run `npx vitest run tests/useAlbertStore.test.ts` and confirm FAIL.
- [ ] **Step 3:** Implement `cepBridge.ts` (typed wrapper over `window.__adobe_cep__` + Node backend calls + safe browser-dev fallback), `useAlbertStore.ts`, `theme.css` (Premiere Pro dark UI), and all UI components (`TopBar`, `FolderTree`, `AssetGrid` with paginated rendering, hover video/WebP/audio waveform preview, `com.adobe.cep.dnd.file.0` DnD, Insert/Replace/Transition actions, `EditPanel`, `PropertyRenderer` supporting all MOGRT control types + grouped Undo on drag, `SettingsModal`).
- [ ] **Step 4:** Run `npx vitest run`, `npx tsc --noEmit`, and `npm run build` — confirm 0 errors and all tests PASS.
- [ ] **Step 5:** Commit.

---

### Task 8B: Curves Tab (`curvesMath.ts`, `curvesHost.ts`, `CurvesPanel.tsx`)

**Files:**
- Create: `src/shared/curvesMath.ts`, `src/jsx/curvesHost.ts`, `src/client/components/CurvesPanel.tsx`
- Modify: `src/shared/types.ts`, `src/jsx/index.ts`, `scripts/build-jsx.mjs`, `src/client/cepBridge.ts`, `src/client/state/useAlbertStore.ts`, `src/client/components/TopBar.tsx`, `src/client/App.tsx`, `src/client/styles/theme.css`
- Test: `tests/curvesMath.test.ts`, `tests/curvesHost.test.ts`, `tests/useAlbertStore.test.ts`

- [x] **Step 1:** Install `d3`, `bezier-easing`, `@types/d3`, `@types/bezier-easing` locally (100% offline bundle).
- [x] **Step 2:** Implement pure math & frame-snapped baking in `src/shared/curvesMath.ts` + host ExtendScript `getAnimatedProperties` / `applyBakedCurve` / `resetCurveSegment` in `src/jsx/curvesHost.ts`.
- [x] **Step 3:** Build interactive `d3` bezier curve editor (`CurvesPanel.tsx`) with draggable handles (allowing overshoot `y` outside `[0,1]`), live preview dot, 6 presets, `samples` slider (`8..60`), explicit ExtendScript selection banner, property & segment scope pickers, Apply, Reset segment, and `"baked / N keys"` readout.
- [x] **Step 4:** Verify `tsc --noEmit`, `npm run build`, and `npx vitest run`.

---

### Task 9: Decoupled C++ Bricks Importer (`native/bricks-importer/`), Original AE Starter MOGRT Generator (`ae-tools/`), & CEP Deploy

**Files:**
- Create: `native/bricks-importer/CMakeLists.txt`, `native/bricks-importer/src/AlbertBricksImporter.cpp`, `native/bricks-importer/README.md`
- Create: `ae-tools/create_albert_starter_pack.jsx`, `ae-tools/README.md`
- Create: `scripts/deploy-cep.mjs`

- [ ] **Step 1:** Write `native/bricks-importer/` CMake project + C++ Premiere Pro SDK importer reading `.albertbricks` JSON and synthesizing silent/transparent video & audio frames, documenting exact build commands once `PREMIERE_SDK_ROOT` is provided.
- [ ] **Step 2:** Write `ae-tools/create_albert_starter_pack.jsx` — 100% original After Effects generator creating starter MOGRTs for **Transitions** (Slide Push, Whip Blur, Glitch Cut), **Titles & Typography** (Modern Lower Third, Kinetic Big Title, Clean Boxed Subtitle), and **Graphic Components** (Animated Callout Pill, Accent Divider Bar, Highlight Badge) with standardized Essential Graphics controls and exporting directly as `.mogrt`.
- [ ] **Step 3:** Write `scripts/deploy-cep.mjs` to copy `CSXS/manifest.xml`, `dist/client/*`, `dist/jsx/*` cleanly into `%APPDATA%\Adobe\CEP\extensions\com.albert.premiere`.
- [ ] **Step 4:** Run full build + deploy (`npm run deploy`) and verify all deployed files and `CSXS/manifest.xml` paths exist.
- [ ] **Step 5:** Commit.

---

### Task 10: Final End-to-End Verification

- [ ] **Step 1:** Run full test suite (`npx vitest run`), TypeScript check (`npx tsc --noEmit`), client build (`npm run build`), JSX ES3 build (`node scripts/build-jsx.mjs`), and CEP deploy (`node scripts/deploy-cep.mjs`).
- [ ] **Step 2:** Verify `C:\Users\dejot\AppData\Roaming\Adobe\CEP\extensions\com.albert.premiere` layout matches `CSXS/manifest.xml` (`MainPath`, `ScriptPath`) and `PlayerDebugMode` is enabled.
- [ ] **Step 3:** Summarize verified results, deployed paths, and exact manual checks for the user tomorrow.
