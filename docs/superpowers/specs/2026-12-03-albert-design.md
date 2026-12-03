# Albert — Design Spec (Premiere Pro Extension & MOGRT Ecosystem)

**Date:** 2026-12-03  
**Workspace:** `D:\Albert`  
**CEP Deploy Target:** `%APPDATA%\Adobe\CEP\extensions\com.albert.premiere`  
**Target Host:** Adobe Premiere Pro 2027 (CSXS 11+, compatible with PPRO 24.0+) & Adobe After Effects 2027 (optional MOGRT generator pack)

---

## 1. Goal & Scope

Build **Albert**, a personal Adobe Premiere Pro CEP extension inspired 1:1 by Animation Composer's daily workflow, completely independent of Mister Horse software/licensing:

1. **Asset & MOGRT Indexing:** Recursively index user-configured folders (`D:\MH_Export`, `D:\MH_Export_mogrt` when present, `%APPDATA%\Adobe\Common\Motion Graphics Templates`, plus any user-added folder). Automatically ignore internal/noise directories (`(Footage)`, `_tools`, `_AlbertPreviews`, `Adobe After Effects Auto-Save`, `__pycache__`, `node_modules`, `.git`).
2. **Thumbnails, Animated Previews & Audio Waveforms:**
   - Extract embedded `thumb.png` and `thumb.mp4` from `.mogrt` ZIP archives and transcode `thumb.mp4` via `ffmpeg` to CEP-safe **WebM VP8** (`libvpx`) and/or **animated WebP** (`libwebp`).
   - Generate PNG poster + WebM VP8 / animated WebP hover previews for `.mp4`/`.mov` video assets and thumbnails for `.png`/`.jpg` images.
   - Generate lightweight normalized amplitude peaks JSON (`.peaks.json`) for `.wav`/`.mp3` audio assets via `ffprobe`/`ffmpeg` or pure Node PCM decoding for instant Canvas waveform rendering and HTML5 Audio hover playback.
3. **Timeline Insertion & Replacement:**
   - **Media (`mp4`, `mov`, `wav`, `mp3`, `png`, `jpg`):** Native CEP drag-and-drop onto timeline (`com.adobe.cep.dnd.file.0`) AND single-click/double-click playhead insertion (`importFiles` into organized `Albert Files` bin + `insertClip` onto automatically detected free video/audio tracks).
   - **MOGRTs (`.mogrt`):**
     - Playhead insertion (`sequence.importMGT`) with automatic free track allocation, automatic scale reset (`AE.ADBE Motion` Scale -> `100`), optional audio inclusion/exclusion, and **Transition centering** (aligns clip center/cut point to playhead or shifts by `-duration/2` when "Transition Mode" is active).
     - **Replace Selected MOGRT:** Replaces selected timeline MOGRT(s) while optionally preserving text content, text styling, transforms, and matching parameters.
     - **Decoupled Drag-and-Drop Module (`native/bricks-importer`):** Standalone CMake C++ Premiere Pro SDK Importer (`Albert_BricksImporter.prm`) handling `.albertbricks` dummy files so when the user plugs in the Adobe Premiere Pro SDK and compiles it, CEP drag-and-drop generates a `.albertbricks` temp file and ExtendScript swaps it cleanly via `SequenceSnapshot` + `qe.project.undo()` + `importMGT`.
4. **Full MOGRT Live Editing (`Edit` Tab):**
   - Real-time timeline selection tracking via `onActiveSequenceSelectionChanged`, `onProjectChanged`, and `onSequenceActivated` (`CSXSEvent`).
   - Full schema enrichment by matching the selected clip's template identity (`clip.projectItem.name` / `.aegraphic` path / `capsuleID`) against cached `definition.json` parsed from `.mogrt` files — with automatic fallback to raw `clip.getMGTComponent().properties` for any unindexed MOGRT already in a project.
   - Supports **up to 8 selected MOGRTs simultaneously** via property-tree intersection (`getPropertyTreeIntersection`), displaying shared editable controls.
   - Complete parameter editing:
     - `Text`: text content + system font family selector + font size + faux bold / italic / normal / all-caps / small-caps (supporting both Premiere `fonteditinfo` and legacy array JSON formats).
     - `Color`: RGBA picker (`0..255` Premiere color API) + shared **Color Palettes** (save/apply/delete user palettes mapped by color or control name).
     - `Slider` (with min/max from `definition.json`), `Checkbox`, `Angle`, `Dropdown` (1-based UI <-> 0-based Premiere), `Point2D` (pixel coords <-> normalized `0..1`), `Duration` (updates `"Duration"` MOGRT param + `clip.end`), `Comment` (read-only info), `Media` (informs user to drop media in Premiere Properties panel).
   - **User Presets:** Save/apply/delete parameter presets per MOGRT template (`capsuleID` / template name) in `%LOCALAPPDATA%\Albert\presets.json`.
   - **Grouped Undo/Redo:** Debounced drag transactions + explicit Undo/Redo buttons (`qe.project.undo()` / `redo()`).
5. **Bezier Keyframe Curve Baking (`Curves` Tab):**
   - Original Smoothify-style easing engine (`bezier-easing` + interactive **d3** SVG curve editor with overshoot `y` outside `[0,1]`, draggable handles `(x1,y1)` / `(x2,y2)`, numeric fields, live ~1s loop preview dot, 6 presets `Ease In/Out`, `Ease Out`, `Ease In`, `Smooth`, `Snappy`, `Overshoot`, and `samples` slider `8..60`, default `24`).
   - Reproduces custom easing curves reliably despite Premiere ExtendScript lacking bezier temporal handle setters by **baking** dense frame-snapped, deduplicated Linear (`0`) keyframes across each selected segment (preserving endpoints A and B and supporting numbers + multi-dimensional arrays like 2D Position).
   - Handles Premiere ExtendScript's keyframe selection limitation explicitly in UI: lists the active selected clip's animated properties and segment timecodes so the user targets `"All segments"` or a specific segment, with one-click **Apply**, **Reset segment** (restores serialized original keys), and `"baked / N keys"` readout.
6. **Original AE Starter Generator (`ae-tools/`):**
   - Pure, original After Effects `.jsx` generator script (`create_albert_starter_pack.jsx`) creating ready-to-export sample MOGRTs across **Transitions**, **Titles & Typography**, and **Graphic Components** with standardized Essential Graphics controls.

---

## 2. Architecture & Component Boundaries

```text
D:\Albert\
├── CSXS\manifest.xml                 # CEP Extension Manifest (com.albert.premiere)
├── package.json                      # Dependencies, vitest, vite, build & deploy scripts
├── tsconfig.json                     # Strict TypeScript config
├── vite.config.ts                    # Builds client React app (CEP browser target)
├── scripts\
│   ├── build-jsx.mjs                 # Bundles/compiles src/jsx into dist/jsx/albert-ppro.jsx (ES3-safe)
│   └── deploy-cep.mjs                # Copies/syncs dist + CSXS to %APPDATA%\Adobe\CEP\extensions\com.albert.premiere
├── src\
│   ├── shared\
│   │   ├── types.ts                  # Shared types (Items, Folders, Controls, PropertyTree, Presets, Palettes, Curves, RPC)
│   │   └── curvesMath.ts             # Pure cubic-bezier easing, multi-dim interpolation, frame-grid snapping & segment baking
│   ├── node\                         # Runs inside CEP Chromium with --enable-nodejs (also unit-tested in Node)
│   │   ├── bridge.ts                 # Safe wrapper accessing Node require() inside CEP & Node test envs
│   │   ├── configStore.ts            # Persistent %LOCALAPPDATA%\Albert\{config,favorites,presets,palettes,definitions}.json
│   │   ├── mogrtParser.ts            # Reads .mogrt ZIP (jszip): extracts definition.json, thumb.png, thumb.mp4
│   │   ├── libraryScanner.ts         # Recursive folder scanner with ignore filters & search/favorites helpers
│   │   ├── previewGenerator.ts       # ffmpeg/ffprobe wrapper: PNG poster, WebM VP8 / WebP preview, WAV peaks JSON
│   │   ├── bricksBuilder.ts          # Writes .albertbricks JSON temp files for optional C++ drag-and-drop
│   │   └── fontEnumerator.ts         # Lists installed Windows fonts (registry/PowerShell/fc-list fallback)
│   ├── jsx\                          # Premiere Pro ExtendScript host (compiled to ES3-compatible JSX)
│   │   ├── jsonPolyfill.ts           # Minimal safe JSON parse/stringify for ExtendScript
│   │   ├── mogrtCodecs.ts            # Pure functions: Text JSON, Color 0..255, Point2D, Dropdown, ControlTree intersection
│   │   ├── trackUtils.ts             # Pure/host helpers: free track selection, time/ticks math, razor/cut alignment
│   │   ├── importer.ts               # insertMogrt, replaceMogrt, insertMedia, dropBricks (SequenceSnapshot + qe.undo)
│   │   ├── selectionEditor.ts        # Reads getSelection(), merges with cached definition.json, applies changes/presets/palettes
│   │   ├── curvesHost.ts             # Enumerates clip animated params (2+ keys), applies baked linear samples & resets segments
│   │   └── index.ts                  # Exports $.albert API namespace & registers Premiere event listeners -> CSXSEvent
│   └── client\                       # React 18 + TypeScript CEP UI
│       ├── index.html
│       ├── main.tsx
│       ├── cepBridge.ts              # Typed Promise wrapper over window.__adobe_cep__.evalScript & CSXSEvent
│       ├── state\useAlbertStore.ts   # Zustand store managing libraries, tree, selection, filters, edit state, presets, palettes
│       ├── styles\theme.css          # Premiere Pro dark-theme tokens, custom scrollbars, compact pro typography
│       └── components\
│           ├── TopBar.tsx            # Browse/Edit/Curves tabs, Search, Favorites filter, Add Folder, Settings/Bricks toggle
│           ├── FolderTree.tsx        # Collapsible directory sidebar with item counts
│           ├── AssetGrid.tsx         # Virtualized/paginated card grid with hover preview, audio waveform, DnD, Add/Replace
│           ├── EditPanel.tsx         # Multi-selection header, Presets bar, Palettes bar, Undo/Redo, Reset
│           ├── CurvesPanel.tsx       # Interactive d3 bezier editor, presets, samples slider, property/segment selector, Apply/Reset
│           ├── PropertyRenderer.tsx  # Renders Section, Group, ColorGroup, TextGroup, Slider, Checkbox, Angle, Dropdown, Point2D, Duration
│           └── SettingsModal.tsx     # Manage folders, preview cache location, ffmpeg path, C++ Bricks status
├── tests\                            # Vitest unit & integration tests
├── native\bricks-importer\           # Standalone CMake C++ Premiere Pro SDK Importer (.albertbricks)
└── ae-tools\                         # Original AE ExtendScript generators for Transitions, Titles & Graphic Components
```

---

## 3. Data Flow & Error Handling

1. **Startup & Indexing Flow:**
   - Panel loads -> `configStore` loads `%LOCALAPPDATA%\Albert\config.json` (creates defaults on first run with existing paths among `D:\MH_Export`, `D:\MH_Export_mogrt`, `%APPDATA%\Adobe\Common\Motion Graphics Templates`).
   - `libraryScanner` walks configured folders asynchronously, ignores `(Footage)`, `_tools`, `_AlbertPreviews`, `Adobe After Effects Auto-Save`, `node_modules`, `.git`, `.thumbs`.
   - For `.mogrt` files, `mogrtParser` caches parsed `definition.json` into `definitions.json` indexed by normalized template key (`capsuleID`, `capsuleName`, and file basename) and extracts `thumb.png`/`thumb.mp4` into `%LOCALAPPDATA%\Albert\cache\<hash>\`.
   - Visible cards lazily request `previewGenerator.ensurePreview(item)` (concurrency queue max 2 `ffmpeg` processes) so scanning 3,000+ assets stays instantaneous (<200ms UI block-free).

2. **Timeline Insertion Flow:**
   - **Media Drag-and-Drop:** `onDragStart` sets `dataTransfer.setData("com.adobe.cep.dnd.file.0", item.path)` directly.
   - **MOGRT Drag-and-Drop (when `.prm` enabled in Settings):** `onDragStart` generates `%LOCALAPPDATA%\Albert\temp\Preview_<ts>.albertbricks` with `{ streams: [{ hasVideo: true, hasAudio, videoFrameRate, videoFrameRateDivisor, videoFrameCount }] }` and sets `com.adobe.cep.dnd.file.0`. On `onDragEnd`, `$.albert.dropBricks(mogrtPath, ...)` reads `SequenceSnapshot`, calls `qe.project.undo()`, and calls `sequence.importMGT` at the exact dropped track & time.
   - **Click / Double-Click Insert:** Calls `$.albert.insertMogrt(opts)` or `$.albert.insertMedia(opts)`. If `asTransition: true`, shifts insert time back by `cutOffsetSeconds` (default `duration / 2`) so the transition centers on the cut/playhead.

3. **MOGRT Live Editing Flow:**
   - `albert-ppro.jsx` subscribes to `onActiveSequenceSelectionChanged`, `onProjectChanged`, `onSequenceActivated` -> emits `com.albert.selectionChanged`.
   - CEP panel fetches `$.albert.getSelectionState()` -> receives selected MOGRT identifiers & current raw `mgtComponent.properties[]`.
   - Panel enriches raw properties using cached `definition.json` (groups, slider min/max, dropdown options, default values, graphic dimensions) and sends/syncs edits via `$.albert.setPropertyValue(...)` (debounced undo groups).

4. **ExtendScript Compatibility Rules:**
   - Premiere ExtendScript runs ES3 (`var`, no `let`/`const`, no arrow functions, no `Object.defineProperty`, no `Array.prototype.map`/`filter`, no template literals, and reserved property names like `"default"` / `"delete"` must use bracket notation).
   - `src/jsx/` modules are authored cleanly in ES3-compatible TypeScript/JS (using helper functions instead of ES5 `Array.prototype` methods), bundled into `dist/jsx/albert-ppro.jsx` via `scripts/build-jsx.mjs` (using TypeScript `transpileModule` to ES3/ES5-safe output without `Object.defineProperty`), and validated by an automated ES3 syntax/API guard test.

---

## 4. Verification Strategy

- **Unit & Integration Tests (`vitest`):**
  - `mogrtParser.test.ts`: Validates against real `.mogrt` file (`C:\Users\dejot\AppData\Roaming\Adobe\Common\Motion Graphics Templates\(a) - Insert Sites.mogrt`) + synthetic ZIP edge cases.
  - `libraryScanner.test.ts`: Verifies real scanning of `D:\MH_Export` filters out `(Footage)`, `_tools`, `_exportReport.txt`, `.aep`, and indexes `.wav`, `.mp4`, `.png`, `.jpg`, `.mov`, `.mp3` cleanly.
  - `previewGenerator.test.ts`: Verifies real `ffmpeg` execution on a sample `.mp4` and `.wav` from `D:\MH_Export` producing valid PNG poster, WebM VP8 preview, and audio peaks JSON.
  - `mogrtCodecs.test.ts`: Verifies Text JSON (`fonteditinfo` + legacy format), Color `[a,r,g,b]` <-> hex/float, Point2D normalization, Dropdown 0/1-based conversion, multi-clip tree intersection, and Transition cut-offset math.
  - `configStore.test.ts` & `bricksBuilder.test.ts`: Verifies persistence and `.albertbricks` JSON output.
- **Build & Deploy Verification:**
  - `npx tsc --noEmit`, `npm test`, `npm run build`, `node scripts/build-jsx.mjs`, `node scripts/deploy-cep.mjs`.
  - Automated check that all deployed files exist in `%APPDATA%\Adobe\CEP\extensions\com.albert.premiere`.
- **Manual GUI Checks (for user tomorrow):**
  - Open Premiere Pro 2027 -> `Window > Extensions > Albert`.
  - Visually verify Browse grid, hover WebM/WebP previews, MOGRT timeline insertion, live Edit tab modifications, Curves keyframe baking/reset, and optional AE script / C++ `.prm` SDK compilation.
