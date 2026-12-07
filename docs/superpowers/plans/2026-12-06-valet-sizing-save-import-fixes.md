# Valet Sizing + Save/Import Root-Cause Investigation & Fix Plan

**Created:** 2026-12-06  
**Status:** Completed — Built, Tested (41/41 files, 326/326 tests), Deployed & Verified (Ready for Live Premiere Pro 27 Testing)  

## Reported Bugs (Live Premiere Pro 27 Testing)
1. **Valet Panel Sizing & Responsiveness (`Botões` and `Trays`):**
   - Both `Botões` and `Trays` subviews are clipped/constrained to ~50–65% on the left side of the Valet workspace pane, leaving an empty dark void on the right instead of adapting fluidly across window/pane sizes.
2. **Save & Import Errors (`Salvar e Importar`):**
   - Observed warning/error in Trays insert of `Simple Shapes 1 (4004ab0a)` + `Map - Random Rotating Stripes (ae64f693)`:
     `Simple Shapes 1 (4004ab0a): Unknown error exception | Map - Random Rotating Stripes (ae64f693): Graphic Parameters`
   - Only 1 of 2 clips inserted (`Map` on V3 via `.prproj` fallback, while `Simple Shapes 1` threw `Unknown error exception` on `importMGT`, and `Map` skipped `"Graphic Parameters"`).
   - Also audit all other save, capture, export, and import paths across Client, Node, and ExtendScript/CEP layers, plus transition-cut alignment accuracy observed in timeline (`00;00;13;15` vs cut `00;00;13;05` / CTI `00;00;14;05`).

---

## Agent Tracking Log (Updated on Every Completion)

| Agent | Terminal | Phase | Scope | Status |
|---|---|---|---|---|
| `Agente 007` | `maquina-2-agente-007/t3` | Phase 1 Audit | UI/CSS sizing & responsiveness (`ValetPanel`, `TraysSubView`, `WorkspaceGroupPane`, `theme.css`) + client save/import handlers | Done (turn 8) |
| `Agente X` | `maquina-4-agente-x/t1` | Phase 1 Audit | Node packagers & stores (`mogrtPackager`, `mogrtParser`, `valetPrprojBuilder`, `trayStore`, `valetStore`, `presetStore`, real `.mogrt` vs cached `.mogrt`) | Done (turn 20) |
| `Agente 47` | `maquina-3-agente-47/t1` | Phase 1 Audit | ExtendScript/CEP hosts (`traysHost`, `effectsHost`, `valetHost`, `presetApplyHost`, `projectItemsHost`, `cepBridge`, `index`) | Done (turn 8) |

---

## Phase 1 Findings

### Agente 007 — UI/CSS Sizing & Client Save/Import Audit (Completed)
- **Valet half-width / cut-off root cause:** `.ws-pane-body` (`theme.css:2897-2904`) is a horizontal flex row, while `.valet-panel` (`theme.css:5704-5712`) lacks `flex: 1 1 0%; width: 100%; min-width: 0; overflow: hidden;` (unlike `.browse-panel`, `.etq-panel`, `.folio-panel`). This shrinks `.valet-panel` to `max-content` (~50%–65% of the pane), leaving an empty dark void on the right and putting the scrollbar down the middle.
- **Secondary layout/responsiveness bugs:**
  - `.valet-buttons-body` (`theme.css:5850`) and `.trays-subview` (`theme.css:6061`) lack `width: 100%; min-width: 0; box-sizing: border-box; overflow-x: hidden; overflow-y: auto;`; `.valet-toolbar`, `.valet-feedback`, `.trays-top-row`, `.trays-inline-form`, `.trays-capture-bar`, `.trays-filter-bar` lack `flex-shrink: 0`.
  - `theme.css:6318-6344` relies on `@container trays-pane` (unsupported in CEP 11 / Chromium 88 per `theme.css:3278`) and `@media (max-width: 310px)` (broken inside splits), instead of `.ws-group.ws-pane-narrow` (`<440px`) and `.ws-group.ws-pane-compact` (`<310px`) from `WorkspaceGroupPane.tsx:132-145`.
  - `.valet-grid` (`minmax(78px, 1fr)`) should clamp `minmax(min(78px, 100%), 1fr)` + cap/respond on ultra-narrow splits; `isRibbon` observer on `gridHostRef` with `height < 96 || width < 110` should observe `.valet-panel` height only (removing `|| width < 110` so narrow tall panes stay readable); `.trays-profile-row` `<select>` and `.tray-card` need `min-width: 0`.
- **Client / Store Save & Import bugs:**
  - `pickLocalFilesDialog` (`cepBridge.ts:484-510`) lacks `try/catch`, `file:///` URI normalization, ExtendScript `pickFileDialog` fallback (`src/jsx/index.ts:211-225`), and `<input type="file">` / `FileReader` fallback; `pickPrfpsetFileDialog` (`cepBridge.ts:442-482`) skips the `pickFileDialog` fallback when `showOpenDialogEx` returns `res.err !== 0`.
  - **Duplicate Tray ID on capture:** `TraysSubView.tsx:135-140` calls `captureTrayFromTimeline` without `id` -> `buildTrayCaptureFromSequence` (`traysHost.ts:1158-1159`) falls back to fixed `'tray-capture'`, overwriting previous timeline captures in `trayStore.upsertTrayItem`.
  - `ValetSlotEditorModal.tsx:178-188` closes unconditionally even when `upsertValetButton` throws; `handleActionKindChange` seeds empty strings when lists are empty; errors when pinned from `Trays` are hidden inside `subView === 'buttons'`.
  - `valetStore.importProfileJson` (`827-891`) & `trayStore.importTrayProfileJson` (`952-1042`) do not strip UTF-8 BOM `\uFEFF`, only accept strict `{ kind, version: 1, profile }` wrappers, `importValetProfileFromFile` (`useAlbertStore.ts:5749-5771`) doesn't persist `activeValetProfileId` via `updateConfig`, and Valet/Trays UIs lack Export (Valet/Trays) & Import (Trays) buttons; `.valet-panel` `newProfile` isn't a `<form onSubmit>`, and `.valet-feedback.error` lacks close `X`.
  - `useAlbertStore.ts`: silent returns when `!store`/`!backend`, missing `try/catch` around `importPrfpsetFile` / `saveCurrentPreset` / `savePalette` / `saveCustomCurvePreset` / `updateConfig` / `addFolderPath`, `captureTrayFromTimeline` not using `exportTrayPayloadToFile` for large payloads, `projectPath` not refreshing after saving an untitled `.prproj`, and `ConfigStore.writeJson` (`configStore.ts:697-701`) using non-atomic `writeFileSync` + `readJson` swallowing errors silently.

### Agente 47 — ExtendScript JSX Hosts & `cepBridge.ts` Audit (Completed)
- **Root Cause 1 — `Simple Shapes 1 (4004ab0a): Unknown error exception` (`src/jsx/traysHost.ts:373-453, 2378-2473, 2904-2926`):**
  - `insertTraySelectionCore` limits synthetic `.prproj` exclusively to `isAdjustmentLayer === true`, routing non-adjustment `.aegraphic` entries straight to `insertMogrtTrayEntry` -> `seq.importMGT(...)`.
  - Premiere Pro 27 threw `Unknown error exception` from `seq.importMGT` on the packaged `.mogrt` (exact `.mogrt` binary/schema defect under investigation by `Agente X`), AND `traysHost.ts:1601-1612, 2090-2104, 2905-2926` has no fallback to `insertProjectItemTrayEntry` (`.prproj` wrapper) for non-adjustment `.aegraphic` entries!
  - Also `insertMogrtTrayEntry` lacks `new File(mogrtPath).exists` validation, `fsName` normalization, `videoTracks` bounds check, and retry without QE scratch audio track when `tempMgtAIdx` fails (cf. `importer.ts:476-480`).
- **Root Cause 2 — `Map - Random Rotating Stripes (ae64f693): Graphic Parameters` (`AE.ADBE Capsule` in `skippedComponents`):**
  - `Map` inserted via synthetic `.prproj` (`valetPrprojBuilder.ts:282-363`), whose minimal `<VideoClip Version="11">` has no `<VideoComponentChain>` or `AE.ADBE Capsule` component, so `findNthComponent(..., 'AE.ADBE Capsule', 'Graphic Parameters', 0)` and `domClip.getMGTComponent()` (`effectsHost.ts:4383-4390`) both return `null` -> `skippedComponents.push('Graphic Parameters')` (`L4438-4441`).
  - Also `componentMatchesSpec` (`effectsHost.ts:3279-3287`) lacks cross-locale `isCapsuleDisplayName` fallback when `matchName` is empty, and `applyCapturedParamsToComponent` (`L4029`) silently ignores `prop.setValue` errors.
- **Root Cause 3 — Transition-cut placement offset (`00;00;13;15` in Screenshot 1):**
  - **Signed `transitionCutOffsetTicks` zeroed out:** `parseNonNegTicks` (`traysHost.ts:194-206`), `Math.max(0, cutOffsetTicks)` (`L946-949`), and `sanitizeTicksString` (`trayStore.ts:108-122`) clamp negative `transitionCutOffsetTicks` (like `-25401600000` / `-0.10s`) to `0`, shifting `anchorTicks` forward so `anchorTicks + Map.startOffsetTicks` misses the cut.
  - **29.97fps 1.001s snap-radius bug:** At 29.97fps (`ticksPerFrame = 8475667200`), 30 frames = `254270016000` ticks > `HOST_TICKS_PER_SEC` (`254016000000` ticks, `L2769`), causing 1-second distance snaps to miss by ~1ms!
  - **Track priority & frame-grid quantization:** `collectCutCandidatesFromTracks` (`L890-927`) mixes all `seq.videoTracks` equally (overlay edges on V2/V3 can beat base cuts on V1), and `anchorTicks`/`targetStartTicks` are not quantized to `resolveSequenceTicksPerFrame(seq)`.
- **Root Cause 4 — JSX / `cepBridge.ts` Save & Import bugs:**
  - `evalJsxOnce` (`cepBridge.ts:255`) does not escape `\u2028`/`\u2029` in JS string literals; `callTrayHostWithTempFallback` (`L573-594`) and `applyEffectStackPreset` (`L753-761`) only measure `payload.tray` / unescaped `serialized` against `>32768` ignoring `packagedMogrtPathsByKey`/`syntheticPathsByKey`/double-serialization expansion; `captureTraySelection` (`L851-857`) never passes temp `outputFilePath` (`traysHost.ts:1431-1443` already supports it!) and `captureClipEffectsPresetAction` (`effectsHost.ts:3235-3277`) lacks `outputFilePath`.
  - `ensureBinItemWithProjectReuse` (`hostUtils.ts:250-381`) collides on `nameHint` across resolutions/colors for synthetic items and `importFiles` calls (`hostUtils.ts:351`, `importer.ts:304`, `etiquetteHost.ts:625`) do not check `new File(filePath).exists`; `applyProjectItemInOutTicks` (`traysHost.ts:2130-2143`) mutates shared bin items.

### Agente X — Node Packagers, PRPROJ, Stores & Real `.mogrt`/`.prproj` Audit (Completed)
_(Verified against 122 real `aefx` `.mogrt` files across Premiere Pro 2027 Essential Graphics & `G:\Diolinux\Assets\`, `G:\Diolinux\Projetos\Finalizados\2026\Novembro\X - NAS Ugreen\Untitled.prproj`, and Premiere Pro 2027 binaries)_

- **Root Cause 1 — Why `mogrtPackager.ts` `.mogrt` threw `Unknown error exception` (`$$$/AELib/AEImportProjectError`) on `seq.importMGT`:**
  1. `sourceInfoLocalized.en_US` (`mogrtPackager.ts:468-485`) only outputs 4 keys instead of ~35 keys present in 122/122 real `aefx` `.mogrt`s: misses `hasvideo: true`, `ismedia: false`, `appspecificsourceinfo` (AELib config JSON), `capsuleparams: { capParams: [...] }`, `id`, `name`, `framesize.topleft`, `pixelaspectratio`, `colorSpace`, `fieldtype`, `nativefieldtype`, `alphachanneltype`, `pixelformatlist`, `starttime`, `currenttime`, `workinpoint`, `workoutpoint`, `inpoint`, `outpoint`, `supportsvideorenderingsessions`, `initialcontentstate`, `parentprojectfile`, `mediaproducerdescription`.
  2. Invalid `clientControls` schema (`mogrtPackager.ts:140-150, 240-250`):
     - `Point2D` (`type: 5`) emitted `[0, 0]` array — **777/777** real `aefx` `.mogrt` Point2D controls use `{ x, y }` object (`Simple Shapes 1`'s first control is `Position`!).
     - `Group` (`type: 8`) emitted `children` instead of `value` (array of UUIDs) + `groupexpanded`. Controls also omit `canAnimate`, `uiSuffix`, `uiToolTip`.
  3. Invalid top-level metadata (`mogrtPackager.ts:461-487`): hardcoded `apiVersion: "2.2"` (**0/122** real `aefx` `.mogrt`s use `"2.2"`; real range is `"1.4"`–`"2.1"`), missing `aelibCompliantVersion`, `platformSupport: ["ppro"]`, `typekitOnlyVersion`, `internalEffectsOnlyVersion`, `mobileCompatibilityVersion`, `responsiveDesignVersion`, `usedCompRenderers`, `usedEffects`, `usedFileTypes`, `capsuleTags`, `authorID`, `description`, and emits `usedFonts` instead of `usedFontsLocalized`.
  4. ZIP & NTSC issues (`mogrtPackager.ts:121-132, 402, 490-492`): **122/122** real `.mogrt`s include `thumb.png` and compress `project.aegraphic` with `DEFLATE` (`method: 8`), whereas `mogrtPackager.ts` omits `thumb.png` and uses `STORE` (`method: 0`). NTSC 29.97fps `ticksperframe` was `Math.round(254016000000 / 29.97) = 8475675676` instead of canonical `8475667200` (`254016000000 * 1001 / 30000`).
  5. Report regex (`mogrtPackager.ts:122`) only matches `*_exportReport.txt`, missing real AE reports ending with `*Report.txt`; `mogrtParser.ts:474-480` hardcodes 1920x1080/5s/30fps when reading `.aegraphic`.

- **Root Cause 2 — Why `Map` via `.prproj` skipped `Graphic Parameters` (`AE.ADBE Capsule`) + Bin Reuse Forensic Bug:**
  - In `Untitled.prproj`, the real `Map` clip has:
    - `<MasterClip>` with `<BlueprintVideoComponentChain>` -> `<VideoComponentChain>` -> `<VideoFilterComponent>` (`MatchName="AE.ADBE Capsule"`, `DisplayName="Graphic Parameters"`, `Intrinsic="true"`, `VideoFilterType="2"`, `<PremiereFilterPrivateData>` base64 UTF-16LE JSON of `capsuleparams.capParams` + `framesize`, `<Params>`), NO `<IsAdjustmentLayer>true</IsAdjustmentLayer>` on `<MasterClip>` (only `<AdjustmentLayer>true</AdjustmentLayer>` on `<VideoClip>`!), and `<Components>` on `<VideoClipTrackItem>`.
    - `<Media ImplementationID="ec341e53-...">` WITH base64 UTF-16LE `<ImporterPrefs>` (`{"applicationID":"AfterEffects",...,"useAELib":true,"version":10}`), `<TimeDisplay>`, `<ModificationState>`, `<FileKey>`, `<ContentAndMetadataState>`.
    - `<VideoStream>` WITHOUT `<IsStill>true</IsStill>` (has `Duration`, `CodecType`, `AlphaType`, `OriginalFieldType`, `OriginalColorSpace`).
  - `valetPrprojBuilder.ts:262-363` omits ALL component chains, `AE.ADBE Capsule` filter/private data, `.aegraphic` `<ImporterPrefs>`, and wrongly sets `<IsStill>true</IsStill>` on `.aegraphic` `<VideoStream>`.
  - **Forensic Bin Collision in `Untitled.prproj`:** Inside `<BinProjectItem>Trays`, `MasterClip f6823348` named `Map - Random Rotating Stripes (ae64f693)` pointed to **`Black Video` (`42008e7a-...`)**, caused by `ensureBinItemWithProjectReuse` matching `nameHint` inside the Trays bin before `importFiles` runs (`traysHost.ts:2097`, `hostUtils.ts:300-337`)!

- **Root Cause 3 — Backend / Cross-Layer Save & Import Bugs Found:**
  - UTF-8 BOM `\uFEFF` breaks `JSON.parse` / `.md` / `.prfpset` (`valetStore.ts:837`, `trayStore.ts:967`, `configStore.ts:316,691`, `atomicFs.ts:86`, `mogrtParser.ts:158`, `previewGenerator.ts:118`, `updaterStore.ts:403`, `folioStore.ts:497`, `prfpsetParser.ts:547` also missing UTF-16LE support & swallowing parse errors).
  - `ConfigStore` (`configStore.ts:587-591, 697-701`) uses non-atomic `fs.writeFileSync`; `Date.now()` ID collision in same-ms preset saves (`useAlbertStore.ts:1775, 3367`).
  - Direct `fs.writeFileSync` without `mkdirSync`/atomic write on Valet/Trays exports (`useAlbertStore.ts:5779, 6309`).
  - `trayStore.ts:1029-1041` deletes NTFS case-matching target (`fs.unlinkSync(oldPath)`) BEFORE `writeProfile`; case-sensitive vs case-insensitive ID mismatches in `trayStore.ts:681-788` and `valetStore.ts:893`; silent dropping of invalid buttons/clips/items on import (`valetStore.ts:375-380`, `trayStore.ts:520-591`).
  - `updaterStore.ts:69-85, 454` rejects `.zip`/`.zxp` local packages wrapped inside a single root folder; `atomicFs.ts:4,23-29` & `folioStore.ts:87-97` lack `EEXIST` retry & Atomics sleep.
  - `folioStore.ts:497-499,231`: does not isolate per-file errors in `importFolioMarkdownFiles` loop and overwrites intentionally empty `.md` files with `# <title>`.

---

## Phase 2 Fix Plan & Disjoint File Ownership

### Cross-Agent Contracts (Locked)
1. **Unique IDs:** Both client (`useAlbertStore.ts`) and host (`traysHost.ts:buildTrayCaptureFromSequence`) generate unique time+random IDs when `opts.id` is omitted (eliminating `'tray-capture'` overwrite and `Date.now()` same-ms collisions on presets).
2. **`.aegraphic` & Synthetic `.prproj` Capsule Contract:**
   - `mogrtPackager.ts` emits full AELib-compliant `definition.json` (`apiVersion` `"1.8"`, `aelibCompliantVersion`, `platformSupport`, `usedFontsLocalized`, 35-key `sourceInfoLocalized.en_US` with `hasvideo: true`, `ismedia: false`, `appspecificsourceinfo`, `capsuleparams`, canonical NTSC ticks, `{ x, y }` Point2D, `Group` `value`/`groupexpanded`, `*Report.txt`, `DEFLATE` `project.aegraphic`, and valid `thumb.png`).
   - `valetPrprojBuilder.ts` keeps `ensureSyntheticMediaPrprojFile(spec)` compatible, and when `spec.aegraphicMediaPath` is set (and exists on disk), embeds full `<ImporterPrefs>`, non-still `<VideoStream>`, `<BlueprintVideoComponentChain>` -> `AE.ADBE Capsule` (`Graphic Parameters`, `PremiereFilterPrivateData`, `<Params>`), and places `<AdjustmentLayer>true</AdjustmentLayer>` on `<VideoClip>` (not `<IsAdjustmentLayer>` on `<MasterClip>` when `aegraphicMediaPath` is present, matching real `Untitled.prproj`!). When the path does not exist (unit test mocks), safely falls back without ENOENT while preserving valid XML.
   - `traysHost.ts`: non-adjustment `.aegraphic` tries `insertMogrtTrayEntry` (`importMGT`) first, with clean fallback to `insertProjectItemTrayEntry` (`.prproj`) if `importMGT` fails (no duplicate `skippedClips`); `isAdjustmentLayer` `.aegraphic` uses `.prproj` first (now with Capsule + Adjustment) with `.mogrt` fallback.
3. **`cepBridge.ts` File Picker Contract (`Agente 47` owns `cepBridge.ts`, `Agente 007` calls it):**
   - `pickLocalFilesDialog` remains sync-compatible with `try/catch` + `file:///` URI normalization.
   - New `pickLocalFilesDialogAsync(options?: { title?: string; fileTypes?: string[]; allowMultiple?: boolean }): Promise<string[]>` normalizes `file:///` URIs and falls back to `callJsx('pickFileDialog', ...)` when CEP dialog is unavailable or `err !== 0` (NOT on user Cancel `err === 0`).
   - `pickPrfpsetFileDialog` normalizes `file:///` URIs and falls back to `callJsx('pickFileDialog')` on throw or `err !== 0` (not user Cancel).
   - Host/Bridge version bumped together: `'2026-12-05-v27'` in `src/jsx/index.ts`, `src/client/cepBridge.ts`, and `tests/jsxHostApi.test.ts`.

### Phase 2 Dispatches

| Agent | Exclusive Files Owned | Phase 2 Status |
|---|---|---|
| `Agente 007` (`maquina-2-agente-007/t3`) | `src/client/styles/theme.css`, `src/client/components/ValetPanel.tsx`, `src/client/components/TraysSubView.tsx`, `src/client/components/ValetSlotEditorModal.tsx`, `src/client/components/SettingsModal.tsx`, `src/client/state/useAlbertStore.ts`, `tests/traysLayout.test.ts`, `tests/useAlbertStore.test.ts` | Done (turn 9 — 57 tests pass; pending `cepBridge` & `effectsHost` TS alignment) |
| `Agente X` (`maquina-4-agente-x/t1`) | `src/node/mogrtPackager.ts`, `src/node/mogrtParser.ts`, `src/node/valetPrprojBuilder.ts`, `src/node/valetStore.ts`, `src/node/trayStore.ts`, `src/node/configStore.ts`, `src/node/atomicFs.ts`, `src/node/folioStore.ts`, `src/node/prfpsetParser.ts`, `src/node/previewGenerator.ts`, `src/node/updaterStore.ts`, and `tests/mogrt*.test.ts`, `tests/valetPrprojBuilder.test.ts`, `tests/trayStore.test.ts`, plus relevant Node tests | Done (turn 21 — 9 suites pass, 1 pre-existing ffmpeg ENOENT on previewGenerator, 0 errors in src/node/*) |
| `Agente 47` (`maquina-3-agente-47/t1`) | `src/jsx/traysHost.ts`, `src/jsx/effectsHost.ts`, `src/jsx/hostUtils.ts`, `src/jsx/importer.ts`, `src/jsx/valetToolsHost.ts`, `src/jsx/etiquetteHost.ts`, `src/jsx/index.ts`, `src/client/cepBridge.ts`, `tests/valetAndTraysHost.test.ts`, `tests/effectsHost.test.ts`, `tests/jsxHostApi.test.ts` | Done (turn 9 — `tsc` 0 erros, 49/49 `valetAndTraysHost`+`effectsHost`, ES3 ok; `jsxHostApi` aguardando `build:jsx` v27) |

### Phase 2 Implementation Notes

#### Agente 007 (Completed — turn 9)
- **CSS & Layout (`src/client/styles/theme.css`, `ValetPanel.tsx`, `TraysSubView.tsx`):**
  - `.valet-panel` updated to `flex: 1 1 0%; width: 100%; min-width: 0; overflow: hidden; box-sizing: border-box;` filling `.ws-pane-body` completely; `.valet-buttons-body` and `.trays-subview` given `width: 100%; min-width: 0; box-sizing: border-box; overflow-x: hidden; overflow-y: auto;`; `flex-shrink: 0` on toolbars/banners/top bars; `.valet-grid` uses `minmax(min(78px, 100%), 1fr)`.
  - Replaced CEP 11-incompatible `@container` reliance with `ResizeObserver` on `.valet-panel` (`isRibbon = height > 0 && height <= 115`, `.is-narrow` `< 440`, `.is-compact` `< 310`) plus `.ws-group.ws-pane-narrow`/`.ws-pane-compact`; clamped narrow manual column display cleanly without mutating saved profile preference.
  - Added `<form onSubmit>` for profile creation, Export/Import profile JSON buttons (plus Delete profile & inline rename/folder edit in `TraysSubView`), FileReader browser fallback when `!isNodeAvailable()`, dismiss `X` buttons on banners (shown even from `trays` view), and `focus`/`visibilitychange` `projectPath` refresh.
- **Client Save/Import/Modal Fixes (`ValetSlotEditorModal.tsx`, `SettingsModal.tsx`, `useAlbertStore.ts`):**
  - `ValetSlotEditorModal`: inline validation (`validateValetSlot`), blocks closing modal when validation/save fails, surfaces error inline without losing edits.
  - `useAlbertStore` & `SettingsModal`: migrated file pickers to `pickLocalFilesDialogAsync`; `writeAtomicUtf8` + `mkdirSync` in profile exports; stripped `\uFEFF` on JSON import and persisted `activeValetProfileId`; unique time+random IDs in `captureTrayFromTimeline`, `buildEffectStackPreset`, `saveCurrentPreset`, `savePalette`; prepared `.prproj` `syntheticPathsByKey` for ALL `.aegraphic` clips (`isAdjustmentLayer` preserved); validated non-empty `.prfpset` via `parsePrfpsetXml` before persisting config; `try/catch` + explicit error propagation across save/import paths.
- **Verification:** `useAlbertStore.test.ts` (42) + `traysLayout.test.ts` (9) + `WorkspaceShell.test.ts` (6) = 57/57 pass; `tsc --noEmit` showed only `pickLocalFilesDialogAsync` (awaiting `Agente 47`) and `effectsHost.ts(4082, 4114)` (from parallel `Agente 47` edit).

#### Agente X (Completed — turn 21)
- **MOGRT Packager & Parser (`src/node/mogrtPackager.ts`, `src/node/mogrtParser.ts`):**
  - Updated `definition.json` to full AELib/Premiere 27 compatibility (`apiVersion: "1.8"`, `aelibCompliantVersion: "201710"`, `platformSupport: ["ppro"]`, `usedCompRenderers: ["ADBE Escher"]`, `usedEffects` from report, `usedFontsLocalized: { en_US }`, full ~35-key `sourceInfoLocalized.en_US` with `hasvideo: true`, `ismedia: false`, `alphachanneltype: 1`, `appspecificsourceinfo`, `colorSpace`, `pixelformatlist`, `capsuleparams.capParams`).
  - Fixed `clientControls` + `capsuleparams`: `Point2D` emitted as `{ x, y }` (`capPropType: 6`), `Group` using `value` + `groupexpanded` (`mogrtParser.ts` strips UTF-8 BOM `\uFEFF` and accepts both `value`/`children` & `usedFontsLocalized`).
  - Canonical NTSC ticks (`8475667200` / `10594584000` / `4237833600`), compressed `project.aegraphic` with DEFLATE (`method: 8`), embedded valid minimal RGBA `thumb.png`, expanded report matching (`*_exportReport.txt` / `*Report.txt`), bumped cache seed (`pkg-v2`).
- **Synthetic `.prproj` AEGraphic + `AE.ADBE Capsule` (`src/node/valetPrprojBuilder.ts`):**
  - For `.aegraphic` media: emits UTF-16LE base64 `<ImporterPrefs>` (`useAELib: true`), `<TimeDisplay>102</TimeDisplay>`, `<FileKey>`, `<ContentAndMetadataState>`, canonical NTSC ticks, and non-still `<VideoStream Version="24">` (no `<IsStill>` or `<Infinite>`).
  - Omits `<IsAdjustmentLayer>true</IsAdjustmentLayer>` on `<MasterClip>` when `aegraphicMediaPath` is set (keeping `<AdjustmentLayer>true</AdjustmentLayer>` on `<VideoClip>`), preserving pure `'adjustment'` behavior cleanly.
  - When `aegraphicMediaPath` exists on disk, extracts `.aep` controls (`readAegraphicCapsuleParamsSync`) and embeds `<BlueprintVideoComponentChain>` -> `<VideoComponentChain>` -> `<VideoFilterComponent>` (`AE.ADBE Capsule` / `Graphic Parameters`, UTF-16LE base64 `<PremiereFilterPrivateData>`) + typed parameter tags, with `synth-v2` cache seed + file stat hash.
- **Node Stores Save/Import Fixes:**
  - `atomicFs.ts`: added `EEXIST`, `Atomics.wait` sleep backoff, `\uFEFF` strip in `readJsonSafe`.
  - `configStore.ts`: atomic `writeJson` and `saveCachedLibraryIndex` via `writeAtomicJson`, `\uFEFF` strip, `.corrupt.<timestamp>` backup before fallback.
  - `valetStore.ts` & `trayStore.ts`: case-insensitive profile ID lookup/dedup, `\uFEFF` strip, flexible direct-profile/array/item import formats, reject non-empty arrays where all items fail sanitization, safe post-write Windows NTFS case-collision cleanup, signed negative `transitionCutOffsetTicks` preserved.
  - `folioStore.ts`: `EEXIST` + `Atomics.wait`, `\uFEFF` strip, preserve `initialBody === ''`, per-file error isolation in `importFolioMarkdownFiles`.
  - `prfpsetParser.ts`: `decodePrfpsetBuffer` (UTF-8 BOM / UTF-16LE / UTF-16BE), BOM strip, strict validation helpers `parsePrfpsetXmlStrict` / `loadPremierePresetFileStrict`.
  - `previewGenerator.ts` & `updaterStore.ts`: BOM strip on manifests/meta/ffprobe; `updaterStore` unwraps single root wrapper directory in `.zip`/`.zxp` update packages.
- **Verification:** `9/10` edited Node test suites passed completely (`prfpsetParser` 7/7, `folioStore` 3/3, `valetPrprojBuilder` 7/7, `configStore` 11/11, `trayStore` 8/8, `updaterStore` 15/15, `valetStore` 9/9, `mogrtPackager` 5/5, `mogrtParser` 7/7; `previewGenerator` 3/4 with BOM pass and 1 pre-existing `ffmpeg ENOENT` on local `D:\MH_Export`); `tsc --noEmit` showed 0 errors in `src/node/*` & Node tests (only `tests/jsxHostApi.test.ts:1225-1248` where `Agente 47` is finishing edits).

#### Agente 47 (Completed — turn 9)
- **Bin Reuse & File Existence (`src/jsx/hostUtils.ts`, `valetToolsHost.ts`, `importer.ts`, `etiquetteHost.ts`):**
  - Added `fileExistsAtPath` + `fsName` normalization before `project.importFiles` with explicit `FILE_NOT_FOUND` / `IMPORT_FAILED` / `IMPORT_NOT_FOUND` error reporting.
  - Added `syntheticPrprojRegistry`, `syntheticItemMetaEntries`, and `isSyntheticCandidateCompatible` so generic `nameHint` reuse NEVER collides across Black Video (`1112293707`), Color Matte (`1129270354`), dimensions, hex colors, or distinct `.aegraphic` media paths, prioritizing newly imported children before bin fallback.
- **Capsule & Effects Capture (`src/jsx/effectsHost.ts`):**
  - Expanded `isCapsuleDisplayName` + `componentMatchesSpec` for EN/PT-BR/ES cross-locale `AE.ADBE Capsule` matching even with empty `matchName`.
  - Collects `setValue`/`setColorValue` write warnings into `paramWarningsOut` and propagates warnings cleanly; added `opts.outputFilePath` UTF-8 export to `captureClipEffectsPresetAction`.
- **Trays Host (`src/jsx/traysHost.ts`):**
  - `buildTrayCaptureFromSequence` generates unique timestamp+random ID when `opts.id` is omitted (never `'tray-capture'`).
  - Bidirectional fallback: non-adjustment `.aegraphic` tries `insertMogrtTrayEntry` first (`silentOnFailure: hasSynthPrproj`) with clean fallback to `insertProjectItemTrayEntry` (without duplicating `skippedClips`); `insertMogrtTrayEntry` validates bounds/file existence and retries once without scratch track on failure.
  - `transition-cut` alignment: `parseSignedTicks` preserves signed `transitionCutOffsetTicks`, `collectCutCandidatesFromTracks` prioritizes lower video tracks (V1 first), NTSC-safe `snapRadiusTicks` >= `HOST_TICKS_PER_SEC * 1.05` (covers 30f @ 29.97fps), frame-grid quantization via `resolveSequenceTicksPerFrame`, safer `applyProjectItemInOutTicks`, clear `Graphic Parameters` `.prproj` diagnostic warnings.
- **CEP Bridge & Index (`src/jsx/index.ts`, `src/client/cepBridge.ts`):**
  - Bumped `ALBERT_HOST_VERSION` & `EXPECTED_HOST_VERSION` to `'2026-12-05-v27'`.
  - Escaped `\u2028`/`\u2029` in `evalJsxOnce`; `24576`-char threshold checked against full double-serialized payload with auto temp file spill; automatic `outputFilePath` temp capture in `captureTraySelection` and `captureClipEffectsPreset`.
  - Exported `pickLocalFilesDialogAsync` + upgraded `pickLocalFilesDialog` / `pickPrfpsetFileDialog` (`file:///` URI normalization, distinguish `err === 0` user cancel from `err !== 0` fallback to `callJsx('pickFileDialog')`).
- **Verification:** `tsc --noEmit` = exit 0 across whole repo! `valetAndTraysHost.test.ts` + `effectsHost.test.ts` = 49/49 pass; ES3 in-memory check ok (note `jsxHostApi.test.ts` has 2 expected version-check failures until coordinator runs `npm run build:jsx` to refresh `dist/jsx/albert-ppro.jsx` from v26 to v27).

---

## Phase 3 Cross-Review Dispatches (Rotated Disjoint Ownership)

| Reviewer | Exclusive Files Reviewed & Hardened | Targets Original Work By | Status |
|---|---|---|---|
| `Agente 007` (`maquina-2-agente-007/t3`) -> `Node Cross-Review Finisher` (`6b17cbfd`) | `src/node/*.ts` & Node `tests/*.ts` (excluding `useAlbertStore`/`traysLayout`/`valetAndTraysHost`/`effectsHost`/`jsxHostApi`) | `Agente X` | Done — `tsc` 0 erros, 78/78 across 10 Node suites, real `Simple Shapes 1` 20/20 + 35/35 schema verified |
| `Agente X` (`maquina-4-agente-x/t1`) -> `JSX Bridge Cross-Review Finisher` (`52155f9d`) | `src/jsx/*.ts`, `src/client/cepBridge.ts`, `tests/valetAndTraysHost.test.ts`, `tests/effectsHost.test.ts`, `tests/jsxHostApi.test.ts` | `Agente 47` | Done — `tsc` 0 erros, 49/49 `valetAndTraysHost`+`effectsHost`, ES3 `ok=true` |
| `Agente 47` (`maquina-3-agente-47/t1`) | `src/client/styles/theme.css`, `src/client/components/*.tsx`, `src/client/state/useAlbertStore.ts`, `tests/traysLayout.test.ts`, `tests/useAlbertStore.test.ts`, `tests/WorkspaceShell.test.ts` | `Agente 007` | Done (turn 10 — `tsc` 0 erros, 58/58 tests pass) |

### Phase 3 Cross-Review Notes

#### Agente 47 reviewing Client / UI / Store (Completed — turn 10)
- **Layout & Responsiveness Fixes (`theme.css`, `ValetPanel.tsx`, `TraysSubView.tsx`):**
  - Tightened smooth column fallback (`minComfortTilePx = 56`, avoiding narrow 6/8-col squishing) and re-synced `ResizeObserver` when `isVisibleInWorkspace` toggles (`ValetPanel.tsx:95-115, 213-232`).
  - Added `flex-shrink: 0; white-space: nowrap` to icon/tab/action buttons, safe label ellipsis in `.trays-capture-bar > .valet-btn-primary span`, `overflow-wrap: break-word` on banners and `.tray-card-name` for long Windows paths, `flex: 1 1 100%` on `.trays-profile-row .valet-select` under `.is-compact`/`.ws-pane-compact`, and compact ribbon padding on `.valet-panel.is-ribbon .trays-subview`.
  - Disabled HTML5 card drag in `TraysSubView` while inline-renaming (`editingTrayId !== tray.id`).
- **Save / Import / Modal Hardening:**
  - Reset `e.currentTarget.value = ''` in `handleBrowserFileSelected` (allowing re-selecting the same `.json` twice) and gated `pickLocalFilesDialogAsync` on CEP presence (`showOpenDialogEx` / `__adobe_cep__`) before falling back to `<input type="file">`.
  - `ValetSlotEditorModal`: validated empty `Sigla` (`iconType === 'badge'`) across Normal/Alt/Shift tabs, initialized slot state directly for SSR/first render consistency, and cleared modal error on tab toggles.
  - `useAlbertStore.ts`: URI decode (`decodeURIComponent` with `decodeURI` fallback for `%23` etc.) in `normalizeLocalFilePath`, guarded `!isNodeAvailable()` before `path` in `resolveProfileExportTarget`, cleared prior errors on dialog cancel (`err === 0`), rejected empty `.prfpset` prior to `parsePrfpsetXml`, and validated empty/malformed JSON when importing from disk paths. Verified `prepareTrayInsertResources` matches `SyntheticMediaPrprojSpec` cleanly.
- **Verification:** `tsc --noEmit` = exit 0; `useAlbertStore.test.ts` (43) + `traysLayout.test.ts` (9) + `WorkspaceShell.test.ts` (6) = 58/58 pass.

#### `JSX Bridge Cross-Review Finisher` (`52155f9d`) reviewing `src/jsx/*` & `src/client/cepBridge.ts` (Completed)
- **Fixes Applied:**
  - `tests/jsxHostApi.test.ts:1343-1358`: fixed `TS18046` on `g.__adobe_cep__`.
  - `tests/valetAndTraysHost.test.ts:5304-5368`: fixed unfinished test mock (`seqShared` video track + `qe` mock) added prior to pause.
  - `src/jsx/effectsHost.ts:3287-3318` + `tests/effectsHost.test.ts:5109-5130`: added `typeof File === 'undefined'` guard and `outFile.write(...) === false` detection closing `outFile` cleanly before throw.
  - `src/jsx/traysHost.ts:242-248, 2096-2106, 2844-2855`: outer `Math.round(...)` in `quantizeTicksToSeqFrameGrid`, full cross-locale Capsule regex in `finalizePlacedTrayClip`, and `viaPrprojFallback` in linked A/V `insertProjectItemTrayEntry` branch.
- **Verification:** `npx tsc --noEmit` = 0 errors; ES3 simulated bundle & all 13 `src/jsx/*.ts` = `ok=true`, `nonAsciiCount=0`; `valetAndTraysHost.test.ts` + `effectsHost.test.ts` = 49/49 pass (`jsxHostApi.test.ts` 6/8 pass; 2 bundle version checks await Wave 4 `build:jsx`).

#### `Node Cross-Review Finisher` (`6b17cbfd`) reviewing `src/node/*` (Completed)
- **Fixes Applied:**
  - `src/node/trayStore.ts:124-137, 549-557` + `tests/trayStore.test.ts`: fixed `transitionCutOffsetTicks` coercion bug — `sanitizeTrayItem` previously clamped negative values to `'0'` via `sanitizeTicksString`; added `parseSignedTicksBigInt` preserving negative offsets.
  - `src/node/mogrtPackager.ts:41-44, 520-563`: added `Colorama` -> `APC Colorama`, `Fractal Noise` -> `ADBE Fractal Noise`, `Glow` -> `ADBE Glo2`, `Radial Shadow` -> `ADBE Radial Shadow` to `EFFECT_DISPLAY_TO_MATCH_NAME`; strengthened `isValidCachedMogrt` (PNG signature, `apiVersion !== '2.2'`, `hasvideo: true`, `ismedia: false`) and bumped cache seed to `pkg-v3`.
  - `src/node/atomicFs.ts:105-130`, `configStore.ts`, `valetStore.ts`, `trayStore.ts`, `folioStore.ts`: shared `backupCorruptFile` across `valetStore`/`trayStore`/`configStore`, reused `sleepSyncMs`, stripped leading `\uFEFF` in `toggleFolioTaskInFile` and `saveFolioNote` conflict checks.
  - `src/node/valetPrprojBuilder.ts:402-415` + `tests/valetPrprojBuilder.test.ts` + `tests/updaterStore.test.ts` + `tests/prfpsetParser.test.ts`: widened Slider bounds for out-of-range defaults, added tests for missing `aegraphicMediaPath`, traversal rejection in single-wrapper updates, UTF-16BE `.prfpset`, and isolated `USERPROFILE` in `prfpsetParser.test.ts`.
- **Verification:** `npx tsc --noEmit` = 0 errors; 10/10 Node suites = **78/78 tests pass**; real `Simple Shapes 1 (4004ab0a)` `.mogrt` matches 20/20 top-level and 35/35 `sourceInfoLocalized.en_US` keys + DEFLATE `project.aegraphic` + valid PNG chunks against `Gaming Background Loop.mogrt`.

---

## Wave 4 — Coordinator Build, Full Test Suite, Deploy & Verification
- `npm run deploy` (`tsc --noEmit` + Vite `vite build` + `node scripts/build-jsx.mjs` + `node scripts/deploy-cep.mjs`): exit code 0.
- Full post-deploy Vitest suite (`npx vitest run`): **41/41 test files passed, 326/326 tests passed** (6.66s), including `tests/jsxHostApi.test.ts` (8/8 with `2026-12-05-v27`), `tests/jsxEs3Build.test.ts` (3/3), and `tests/previewGenerator.test.ts` (4/4).
- Full SHA-256 parity verified between `D:\Albert\dist\` and `C:\Users\dejot\AppData\Roaming\Adobe\CEP\extensions\com.albert.premiere\`:
  - `jsx/albert-ppro.jsx`: `D5B57F03B88B9C9636EEA373A0101B484DE89DE1711A1412F9BFB0DF15F69CAB` (`MATCH: True`)
  - `client/index.html`: `0FD6BBE78E9E91DAD504E05E74E4B2703433D65DCE26A991CCB6074E6240654F` (`MATCH: True`)
- Workspace status: 40 modified files + this tracking plan document; zero leftover scratch/temp files inside `D:\Albert`. Remote terminals `maquina-2-agente-007/t3` and `maquina-4-agente-x/t1` remain cleanly paused on their pre-existing permission prompts without intervention.

---

## Round 2 — Live Premiere Pro 27 Test Analysis (`01:03` Screenshots)

**Confirmed Fixed in Live PPro 27:**
- Valet sizing (`Botões` & `Trays` subviews fill 100% of workspace pane width cleanly; banners/buttons/scrollbars aligned).
- Tray insertion improved from `1 clipe(s)` -> **`2 clipe(s)`** (`Simple Shapes 1` now inserts via `.prproj` fallback alongside `Map`).

**Remaining Failures Under Investigation:**
1. **`seq.importMGT` modal error on `Simple Shapes 1 (4004ab0a)` packaged `.mogrt`:** Premiere Pro 27 pops up native modal `Motion Graphics Template Import Error: Unknown error while loading the Motion Graphics template.` and throws exception.
2. **`AE.ADBE Capsule` (`Graphic Parameters`) skipped on BOTH clips when inserted via `.prproj`:** `Simple Shapes 1` and `Map` both report `Graphic Parameters` in `skippedComponents` (`domClip` lacks `AE.ADBE Capsule` after `app.project.importFiles` + `seq.overwriteClip`).

| Agent | Terminal | Round 2 Scope (Read-Only Forensic) | Status |
|---|---|---|---|
| `Agente X` | `maquina-4-agente-x/t1` | Binary/ZIP/AEP/`definition.json` diff between generated `simple-shapes-1-4004ab0a-a430831d140fd321.mogrt` vs working `aefx` `.mogrt`s + Premiere `AEImportProjectError` checks | Done (turn 24 — 5 binary root causes proved across 3,639 MOGRTs!) |
| `Agente 007` | `maquina-2-agente-007/t3` | XML diff between generated `.prproj` (`...aega1ca75658227.prproj` / `...adj0.prproj`) vs real `Untitled.prproj` (`Simple Shapes 1` / `Map` / `AE.ADBE Capsule` / `BinaryHash` / Versions / `importFiles` behavior) | Done (turn 12 — `BinaryHash` len+12 tail, `ModificationState`, comp hex prefix, schema versions, & Auto-Save check proved!) |
| `Agente 47` | `maquina-3-agente-47/t1` | Host JSX runtime trace (`traysHost.ts`, `effectsHost.ts`, `hostUtils.ts`): why `viaPrprojFallback` label differed between clip 1 & 2, `importMGT` behavior/args, bin reuse vs fresh import, and whether `.prproj` clip vs `importMGT` can preserve `AE.ADBE Capsule` | Done (turn 11 — dead stub `{ nodeId: "00000000" }`, double modal retry, `getMediaPath() === ""` Black Video shadowing, 32-bit MOGRT scale overflow, & cut arithmetic proved!) |

### Round 2 Forensic Findings

#### `Agente X` — `.mogrt` Binary/ZIP/AEP Forensic (Completed — turn 24)
_(Verified against Premiere Pro 27 `Adobe Premiere Pro.exe` @ `664121503`, `zdictionary_PPRO_en_US.dat:19580`, 17 native `[AE]` MOGRTs, Mister Horse `.mogrt`s, and a 3,639-MOGRT corpus)_
- **Primary Root Cause 1 — Hardcoded `sourceInfoLocalized.en_US.id` (`src/node/mogrtPackager.ts:671`):** Hardcoded `'000006f1-0000-0000-0000-000000000000'` (`itemId=1777` from `Gaming Background Loop.mogrt`), which does NOT exist in `Simple Shapes 1`'s `.aep` (`2140871275` -> `'7f9b1a6b-0000-0000-0000-000000000000'`) or `Map`'s `.aep` (`2140871348` -> `'7f9b1ab4-0000-0000-0000-000000000000'`). In 100% of real `.mogrt`s, `sourceInfoLocalized.en_US.id` is `<itemIdHex8>-0000-0000-0000-000000000000` of the target `.aep` composition (`idta` `itemType === 4` containing the EGP/CIF3 capsule). Failing to locate comp `0x06f1` in the `.aep` directly triggers `$$$/AELib/AEImportProjectError`.
- **Primary Root Cause 2 — External ZIP `verNeed = 0x0a` on DEFLATE entries (`mogrtPackager.ts:806-810`):** JSZip emitted `verNeed: 0x0a` (`PKZIP 1.0`) for `method: 8` (`DEFLATE`). In 3,639/3,639 real `.mogrt`s, `verNeed === 0x14` (`PKZIP 2.0`), required for `libzip.dll`/strict C++ ZIP readers with DEFLATE.
- **Root Cause 3 — `sourceInfoLocalized.en_US.name` (`mogrtPackager.ts:649-650, 767`):** Set to Tray clip label (`"Simple Shapes 1 (4004ab0a)"`) instead of the exact `.aep` composition UTF-8 name (`"Simple Shapes 1"`).
- **Root Cause 4 — `inpoint`/`outpoint` & `.aep` `cdta` comp timing/dimensions (`mogrtPackager.ts:759-772`, `mogrtParser.ts:519-522`):** 100% of real `.mogrt`s set `inpoint`/`outpoint` to `{ scale: 1, value: -400000 }` (using `[0, duration]` in `starttime`/`workinpoint`/`duration`/`workoutpoint`), and read `framesize`/`framerate`/`duration` from the target `.aep` `cdta` chunk (e.g. `Simple Shapes 1` is `3840x2160`, `29.97fps`, `4.004004s` = `96000/23976`, NOT sequence duration or hardcoded 5s).
- **Root Cause 5 — Hybrid `apiVersion: "1.8"` + `clientControls.name` + `1x1` `thumb.png`:** Emits `"apiVersion": "1.8"` with `1.4`-era `pixelformatlist` and missing `1.8` fields (`anywhereproductionrequestinfo`, `teamProjectName`, `licenseID`, `enableMenaIndic`), adds unexpected `"name"` property in `clientControls[]` (0/real MOGRTs), and generates 1x1 `68B` PNG (0/254 valid MOGRTs <100px; min valid >= 640x360 PNG).

#### `Agente 007` — `.prproj` XML & `BinaryHash` Forensic (Completed — turn 12)
_(Simulated exact generated XMLs matching `01:01` cache hashes against 18 working `.aegraphic` entries in `Untitled.prproj` and `X - NAS Ugreen_1.prproj`, plus Auto-Save `01-06-00.prproj`)_
- **Root Cause 1 — `BinaryHash` tail mismatch on `<ImporterPrefs>` and `<PremiereFilterPrivateData>` (`src/node/valetPrprojBuilder.ts:254-268`):** Across 194/194 inline binary blobs in real `.prproj`s (`PremiereFilterPrivateData`, `ImporterPrefs`, `ModificationState`, `COLR`), `BinaryHash` always ends with `uint32_be(decodedLen + 12)` (e.g. `00000014`, `0000001c`, `000002d2`, `00000408`, `00000652`). `buildUtf16Base64Payload` left a raw SHA-256 tail instead of `len + 12`.
- **Root Cause 2 — Missing sync metadata & outdated XML element versions (`valetPrprojBuilder.ts:589-758`):** Generated XML misses `<ModificationState BinaryHash="...-0000001c">` on `<Media>`, `<MarkerOwner>`/`<Markers Version="4">` with `LastMetadataState`/`LastContentState` on `<Clip Version="19">`, `<MasterClipChangeVersion>`, `<OriginalDuration>` on `<MediaSource Version="4">`, real `cdta` `<Duration>` on `<VideoStream>`, `<ClipLoggingInfo Version="10">` (`CaptureMode`, `TimecodeFormat`, `MediaInPoint`, `MediaOutPoint`, `MediaFrameRate`), and `<Project Version="46">` / `<ProjectSettings Version="21">` / `<VideoSettings Version="10">`, while emitting extra `<Node Version="1"/>` and `<ScaleToFrameSize>`.
- **Root Cause 3 — Hardcoded `AEGRAPHIC_IMPORTER_PREFIX_UID` & MasterClip `<AdjustmentLayer>` (`valetPrprojBuilder.ts:21, 590`):** Used Map's `7f9b1ab4` for Simple Shapes 1 (whose `.aep` comp ID is `7f9b1a6b`) and put `<AdjustmentLayer>true</AdjustmentLayer>` on the MasterClip's `<VideoClip>` instead of only on timeline SubClips.
- **Root Cause 4 — Cache naming & project reuse (`useAlbertStore.ts:1955-1974`, `hostUtils.ts:736-742`):** Non-solid `.aegraphic` clips got `adjustment-...-adj-...-adj0.prproj`, and `ensureBinItemWithProjectReuse` did not look up existing already-loaded native `.aegraphic` project items in the project via `opts.expectedMediaPath`.
- **Important Caveat Noted:** Even with fixed XML, Premiere `app.project.importFiles([singleMasterClipPrproj])` must be tested vs `seq.importMGT` because Premiere's importer may discard `<BlueprintVideoComponentChain>` when importing an isolated MasterClip without a Sequence/SubClip! Fixing `mogrtPackager.ts` (per `Agente X`) remains the primary native route for `AE.ADBE Capsule`.

#### `Agente 47` — Host JSX, Auto-Save Timeline & Cut Arithmetic Forensic (Completed — turn 11)
_(Verified against `Untitled.prproj`, Auto-Save `23-15-20.prproj`, Auto-Save `01-06-00.prproj`, `Motion Graphics Template Media\621e3a6d-...aegraphic`, and deployed `albert-ppro.jsx`)_
- **Root Cause 1 — Dead `importMGT` Stub Masked Failure & Skipped `.prproj` Fallback (`src/jsx/traysHost.ts:1849-1871, 2687-2753, 3239-3259`):**
  - When `seq.importMGT(...)` fails after showing Premiere's C++ modal, Premiere 27 returns a dead object stub `{ nodeId: "00000000", projectItem: null }` instead of `false` or throwing.
  - `findPlacedClipOnTrack` (`L1871`) returned `returnedClip` directly whenever `typeof returnedClip === 'object'`! Meanwhile `L2697` also retried `importMGT` a second time (triggering the modal twice!).
  - Consequently `mgtInserted` was falsely `true` (`viaPrprojFallback` stayed `false` -> no explanatory suffix, `insertedCount` incremented to 2 without placing `Simple Shapes 1`, and `.prproj` fallback never ran for clip 1!).
- **Root Cause 2 — `Black Video` (`getMediaPath() === ""`) Shadowed `.prproj` Import (`src/jsx/hostUtils.ts:559-582`, Auto-Save `01-06-00.prproj`):**
  - Legacy synthetic `Black Video` items (`1112293707`) loaded from saved `.prproj` bins often return `""` from `cand.getMediaPath()`. `isSyntheticCandidateCompatible` only rejected `'1112293707'` or non-empty mismatched paths, letting `Map` reuse legacy Black Video `f968080d` (`f6823348`)!
  - Furthermore `findImportedClipInBin` only searched `targetBin` (`"Trays"`), missing native `.aegraphic` items already loaded in `"Animation Composer > Packs > Assets"` (`4863509e`, `168e56b1`).
- **Root Cause 3 — Additional `.mogrt` 32-bit Overflow (`src/node/mogrtPackager.ts:607, 736-794`) & `apiVersion: "1.4"`:**
  - Across 77/77 native Premiere 2027 MOGRTs (17 AE + 60 PR), 100% use `"apiVersion": "1.4"` and compact 32-bit rational scales (`<= 4800`, `<= 400000`, e.g. `{ scale: 125, value: 1001 }`) rather than `scale: 254016000000` (38-bit integer > `INT32_MAX`).
- **Root Cause 4 — Transition Cut Radius & Isolated Clip Edge Stealing Snap (`src/jsx/traysHost.ts:965-966, 1013-1056, 3069`):**
  - With CTI at `00;00;14;05` (`425f`), real V1 cut (`393f`, `00;00;13;03`) is `32f` = `1.0677s` away, missing the `1.05s` (`31.47f`) snap radius by `0.53` frames while non-adjacent V2 end (`404f`, `0.7007s`) stole the snap.

---

## Round 2 Phase 4 Fix Plan & Disjoint File Ownership

### Cross-Agent Contract (`src/node/mogrtParser.ts` -> `mogrtPackager.ts` & `valetPrprojBuilder.ts`)
- `Agente X` exports from `src/node/mogrtParser.ts`:
  ```ts
  export interface AepTargetCompInfo {
    compId: number;
    compIdHex8: string;
    sourceIdUuid: string;
    compName: string;
    width: number;
    height: number;
    frameRate: number;
    frameRateTicks: number;
    durationSeconds: number;
    durationFrames: number;
    durationTicks: number;
    durationScale: number;
    durationValue: number;
    isDropFrame: boolean;
    controls: MogrtControlDef[];
  }
  export function extractAepTargetCompFromBytes(
    aepBytes: Uint8Array,
    preferredCompId?: number,
  ): AepTargetCompInfo | null;
  ```
- Keeps `extractAepControlsFromBytes` and `parseAegraphicBuffer` signatures intact (updating `parseAegraphicBuffer` `width`/`height`/`durationSeconds`/`frameRate` from `extractAepTargetCompFromBytes`).
- Host/Bridge version bumped together: `'2026-12-05-v28'` in `src/jsx/index.ts`, `src/client/cepBridge.ts`, and `tests/jsxHostApi.test.ts`.

| Agent | Exclusive Files Owned (Phase 4) | Status |
|---|---|---|
| `Agente X` (`maquina-4-agente-x/t1`) | `src/node/mogrtParser.ts`, `src/node/mogrtPackager.ts`, `tests/mogrtParser.test.ts`, `tests/mogrtPackager.test.ts` | Done (turn 25 — `tsc` 0 erros, 15/15 tests pass, `pkg-v4`, `0x14`, `cdta` real IDs/names/times, `apiVersion: '1.4'`) |
| `Agente 007` (`maquina-2-agente-007/t3`) | `src/node/valetPrprojBuilder.ts`, `src/client/state/useAlbertStore.ts`, `tests/valetPrprojBuilder.test.ts`, `tests/useAlbertStore.test.ts` | Done (turn 13 — `tsc` 0 erros, 52/52 tests pass, `BinaryHash` len+12, `<ModificationState>`, `46/21/10/19/4`, `synth-v4`) |
| `Agente 47` (`maquina-3-agente-47/t1`) | `src/jsx/traysHost.ts`, `src/jsx/hostUtils.ts`, `src/jsx/index.ts`, `src/client/cepBridge.ts`, `tests/valetAndTraysHost.test.ts`, `tests/jsxHostApi.test.ts` | Done (turn 12 — `tsc` 0 erros, 31/31 tests pass, ES3 bundle PASS, `v28`, dead stub reject + global reuse + `1.25s`) |

### Round 2 Phase 4 Implementation Notes

#### `Agente X` (Completed — turn 25)
- `src/node/mogrtParser.ts`: exported `AepTargetCompInfo` + `extractAepTargetCompFromBytes` (extracting `compId`, `compIdHex8`, `sourceIdUuid`, real `.aep` UTF-8 `compName`, `cdta` width/height/fps/NTSC/duration ticks & GCD-reduced INT32 rational `{ durationScale, durationValue }`); updated `parseAegraphicBuffer` to populate real `.aep` dimensions/fps/duration.
- `src/node/mogrtPackager.ts`: replaced hardcoded `'000006f1-...'` with `targetComp.sourceIdUuid` (`7f9b1a6b-...` for Simple Shapes 1, `7f9b1ab4-...` for Map); set `sourceInfoLocalized.en_US.name` to exact `.aep` `compName`; used compact INT32 rationals (`inpoint`/`outpoint` `-400000`, `duration`/`workoutpoint` from `cdta`); switched cleanly to `"apiVersion": "1.4"`; removed `"name"` from `clientControls[]`; patched ZIP LFH & CD `verNeed` from `0x0a` to `0x14` (`PKZIP 2.0`) on DEFLATE entries; generated valid 640x360 RGBA `thumb.png`; bumped cache seed to `'pkg-v4'` + strict `isValidCachedMogrt` checks.
- **Verification:** `mogrtParser.test.ts` (8/8) + `mogrtPackager.test.ts` (7/7) = **15/15 passed**; `tsc --noEmit` = exit `0`.

#### `Agente 007` (Completed — turn 13)
- `src/node/valetPrprojBuilder.ts`: updated `buildBinaryHashForBuffer` (`xxxxxxxx-xxxx-xxxx-xxxx-xxxx<hex8(len+12)>`), added `buildModificationStatePayload` (raw 16-byte UUID `<ContentAndMetadataState>`), wired `extractAepTargetCompFromBytes` (`sourceIdUuid`, `durationTicks`, `frameRateTicks`), updated `.aegraphic` XML schema (`Project 46`, `ProjectSettings 21`, `VideoSettings 10`, `MasterClipChangeVersion`, `Clip 19` + `MarkerOwner`/`Markers 4`, `ClipLoggingInfo 10`, `MediaSource 4`, removed `<Node Version="1"/>`, `<ScaleToFrameSize>`, and `<AdjustmentLayer>` inside MasterClip), changed non-adjustment `.aegraphic` cache filename prefix to `aegraphic-...` and seed to `synth-v4`.
- `src/client/state/useAlbertStore.ts`: normalized `clipName` cleanly in `prepareTrayInsertResources`.
- **Verification:** `valetPrprojBuilder.test.ts` (9/9) + `useAlbertStore.test.ts` (43/43) = **52/52 passed**; `tsc --noEmit` = exit `0`.

#### `Agente 47` (Completed — turn 12)
- `src/jsx/traysHost.ts`: hardened `findPlacedClipOnTrack` (`snapshotSingleTrackClips`, `isDeadSentinelNodeId`, `isLivePlacedTrackItem`) rejecting Premiere 27 `{ nodeId: '00000000', projectItem: null }` dead stubs; guarded `insertMogrtTrayEntry` with `didInvokeImportMgt` so failed `.mogrt` never triggers duplicate modal retries and cleanly invokes `.prproj` fallback (`viaPrprojFallback: true`); expanded `resolveTransitionCutAnchorTicks` / click `snapRadiusTicks` to `1.25 * HOST_TICKS_PER_SEC` and `isAdjacent` priority check.
- `src/jsx/hostUtils.ts`: hardened `isSyntheticCandidateCompatible` rejecting `getMediaPath() === ''` / `1112293707` / Black Video for `.aegraphic`, and added global exact-path reuse via `findProjectItemByPath(project.rootItem, opts.expectedMediaPath)`.
- `src/jsx/index.ts`, `src/client/cepBridge.ts`, `tests/jsxHostApi.test.ts`, `tests/valetAndTraysHost.test.ts`: bumped host version to `'2026-12-05-v28'` and added regression tests.
- **Verification:** `valetAndTraysHost.test.ts` = **31/31 passed**; `tsc --noEmit` = exit `0`; ES3 full bundle validation = PASS (`522210 chars`).

---

## Round 2 Final Build, Full Test Suite & Deploy (`v28` / `pkg-v4` / `synth-v4`)
- `npm run deploy` (`tsc --noEmit` + Vite `vite build` + `node scripts/build-jsx.mjs` + `node scripts/deploy-cep.mjs`): exit code `0`.
- Post-deploy full Vitest suite (`npx vitest run`): **`41/41` test files passed, `330/330` tests passed** (6.61s; zero failures, zero skips).
- Full SHA-256 parity verified between `D:\Albert\dist\` and `C:\Users\dejot\AppData\Roaming\Adobe\CEP\extensions\com.albert.premiere\`:
  - `jsx/albert-ppro.jsx`: `B0D0DB1C5B20BE9FB65A66517BE19D947D7E76CF92E05B10879EB774F12588AB` (`MATCH: True`)
  - `client/index.html`: `6BD4105C9FCE688D06BBE7D80EB0D96FF786F36BA8BEAE5AD75124B2C9867428` (`MATCH: True`)

---

## Round 3 — Solid Mask / Adjustment Layer Analysis (`04:04` Screenshots)

**Confirmed Working in `v28` Live Test:**
- Zero popups, zero yellow warnings, `Tray "Simple Shapes 1 (4004ab0a)" inserido (2 clipe(s)).`, both clips (`Simple Shapes 1` on V2 and `Map` on V3) inserted cleanly with `AE.ADBE Capsule` (`Graphic Parameters`).

**New Bug Observed (`04:04` Screenshots):**
- At `00;00;13;04` (original clips), `Map`/`Simple Shapes 1` masks/distorts cleanly via Adjustment Layer / blending / mask settings.
- At `00;00;14;29` (inserted by Albert at `00;00;15;00`), a solid white diagonal stripe shape renders opaquely over the Program Monitor ("a mask sai como shape sólida").

| Agent | Terminal | Round 3 Scope (Read-Only Forensic) | Status |
|---|---|---|---|
| `Agente 47` | `maquina-3-agente-47/t1` | Auto-Save XML diff (`ti=439`/`ti=440` at `13;00` vs new inserted clips at `15;00`) + `traysHost`/`effectsHost`/`hostUtils` trace (reused non-adjustment MasterClip, Blend Mode, Opacity, Capsule values) | **Done — turn 13** |
| `Agente 007` | `maquina-2-agente-007/t3` | `.prproj` AdjustmentLayer + `.aegraphic` mechanics (`valetPrprojBuilder.ts`, `Untitled.prproj` `VideoClip 521` vs `MasterClip dea799c1`, Sequence/TrackItem import vs MasterClip import) | **Done — turn 14** |
| `Agente X` | `maquina-4-agente-x/t1` | Binary / `.mogrt` / Premiere API forensic (`Adobe Premiere Pro.exe` / QE / `.mogrt` / `.aegraphic` flags for AdjustmentLayer + Blend Mode + Track Matte + Capsule defaults in `Map` vs `Simple Shapes 1`) | **Done — turn 26** |

#### Round 3 Forensic Findings So Far
- **`Agente 47` (`Done — turn 13`, Auto-Save `Untitled--f2c4b2ec-21b5-9058-3ff8-22d67a668e29-2026-12-06_04-07-17.prproj` vs `Untitled.prproj`):**
  - **Root cause of the solid diagonal white stripe (`ti=503`, `00;00;14;29`):**
    1. Inside `Map - Random Rotating Stripes (ae64f693) #9f22ad25_3840x2160.aegraphic`, layer `"Random Stripe"` literally draws an opaque white rectangle (`ADBE Vector Rect Size = [5000, 450] + random`, `ADBE Vector Fill Color = [255, 255, 255, 255]`, `ADBE Rotate Z = random(0, 360)`).
    2. On original V3 (`ti=451`, identical to `Untitled.prproj` `ti=440`), `MasterClip dea799c1` (bin `4863509e`) has **no** `<IsAdjustmentLayer>true</IsAdjustmentLayer>`, whereas timeline `VideoClip ObjectID="537"` **has** `<AdjustmentLayer>true</AdjustmentLayer>`, causing Premiere to discard the `.aegraphic` pixels and apply only `AE.ADBE Geometry2` (`Transform`) + chain effects over V2+V1.
    3. In Albert `v28`, `resolveProjectItemForEntry` (`src/jsx/traysHost.ts:2261`) set `expKind = 'aegraphic'` whenever `expMedia` was populated — ignoring `entry.isAdjustmentLayer === true` — so `ensureBinItemWithProjectReuse` (`src/jsx/hostUtils.ts:760-775`) globally reused bin item `4863509e` (`MasterClip dea799c1`, which lacks `<IsAdjustmentLayer>true</IsAdjustmentLayer>`), while `hostUtils.ts:511`'s `exp.kind === 'adjustment'` guard did not reject it. Because ExtendScript exposes no setter to flip `<AdjustmentLayer>` on an already-placed `VideoClip`, `VideoClip ObjectID="590"` (`ti=503`) was created without `<AdjustmentLayer>true</AdjustmentLayer>`, rendering the opaque white stripe.
  - **`Simple Shapes 1 (4004ab0a)` (`ti=502`, V2) verified clean:** entered via native `seq.importMGT` from packaged `.mogrt`, extracted identical `.aep` (`SHA-256 6b3dc06c...`), and restored identical `AE.ADBE Capsule` values (`Position=0:0`, `Scale=142.`, `Randomize=0.`, `Color=72337973781266176`). Both original and inserted chains have `<DefaultMotion>true</DefaultMotion>` and `<DefaultOpacity>true</DefaultOpacity>` (no custom Blend Mode or Track Matte Key involved).
  - **Keyframing note on `ti=503`:** `AE.ADBE Capsule` (`Randomize=22.`, `Time Posterization=10.`) and `AE.ADBE Geometry2` keyframes matched values, with linear keyframe flag `0` vs Bezier `4` on `ti=451` due to `exactCurve=false`; `valetPrprojBuilder.ts:675,784-793` also currently omits `<IsAdjustmentLayer>true</IsAdjustmentLayer>` / `<AdjustmentLayer>true</AdjustmentLayer>` when `hasAegraphic` is true, whereas `1112293707` `MasterClip f6823348` (`ti=504/505`) proved `<IsAdjustmentLayer>true</IsAdjustmentLayer>` propagates `<AdjustmentLayer>true</AdjustmentLayer>` to placed sequence clips.
- **`Agente 007` (`Done — turn 14`, Auto-Save `04:07:17` + `Untitled.prproj` + `X - NAS Ugreen_1.prproj` + `PremiereComposer` + Premiere 27 SDK):**
  - Confirmed `Simple Shapes 1` (`ti=502` / `SubClip 539` / `VideoClip 587`) has 100% XML parity with original `ti=450` (`AE.ADBE Capsule` values identical, `DefaultMotion=true`, `DefaultOpacity=true`).
  - Confirmed `Map` (`ti=503` / `VideoClip 590`) matches `ti=451` on `AE.ADBE Capsule` + `AE.ADBE Geometry2` with `0 skippedComponents` (`fixMogrtScale` touched only `AE.ADBE Motion`), differing ONLY in missing `<AdjustmentLayer>true</AdjustmentLayer>` on `VideoClip 590` (created via global reuse of `MasterClip dea799c1` without importing any synthetic `.prproj` into bin `Trays`).
  - Inspected `C:/Program Files/Common Files/Adobe/CEP/extensions/com.misterhorse.PremiereComposer/jsx/mh-browser-ppro.jsx`:
    - `SequenceImporter.prototype.copySequenceClips` imports a `.prproj` containing a `<Sequence>` whose sequence `TrackItem`s already return `clip.isAdjustmentLayer() === true`, then copies/pastes (`cmd.edit.copy`/`paste`), groups, and runs `fixAdjustmentLayerClips` -> `externalObject.doCommand("cmd.clip.adjustmentlayer")`.
    - `CorruptedClipsFixer.prototype.fixClips` specifically detects MGT clips where `e.isMGT()` and `!c.isAdjustmentLayer()` and invokes `externalObject.doCommand("cmd.clip.adjustmentlayer")` via `MHPC_ExternalObject.dll` + `MHPC_ControlSurface.acsrf` (`ADOBESDK_ControlSurfaceHostCommandSuite1::ExecuteCommand` in `native/bricks-importer/sdk/Premiere Pro 27.0 C++ SDK/Examples/Headers/adobesdk/controlsurface/host/ControlSurfaceHostCommandSuite.h:94`).
  - Also verified `Untitled.prproj` (`ti=440` `VideoClip 523`) and all 5 pairs in `X - NAS Ugreen_1.prproj` (`ti=2555` etc.): real `.prproj` files NEVER set `<IsAdjustmentLayer>true</IsAdjustmentLayer>` on `.aegraphic` `MasterClip` (`dea799c1`); only timeline `VideoClip` (SubClip) carries `<AdjustmentLayer>true</AdjustmentLayer>`.
- **`Agente X` (`Done — turn 26`, `Adobe Premiere Pro.exe` binary + `.aegraphic`/`.aep` + source projects):**
  - Confirmed across `Untitled.prproj` (`ti=439/440`) and all 5 pairs in `X - NAS Ugreen_1.prproj` (`ti=2554/2555`, `2560/2561`, `2562/2563`, `2981/2982`, `2987/2988`): zero custom Blend Modes (`DefaultOpacity=true`, `DefaultMotion=true`), zero Track Matte Key / Set Matte / Displacement Map.
  - Inside `Simple Shapes 1` `.aep`: small vector shapes + disabled guide layer `"Adjustments"` (`ldta[36] = 0x10286`, `renderguidelayers: false`). Inside `Map` `.aep`: `"Random Stripe"` rectangle `[5000, 450]` opaque white (`[255,255,255,255]`, `random(0,360)`). Verified in `Adobe Premiere Pro.exe` (`AdjustmentNode.cpp`, `AdjustmentLayerKernel`, `RenderableNode_AdjustmentImpl`, `AdjustmentNode::AdjustmentMediaIsOpaque`, `ML::AEPICA_IsOnAdjustmentLayer`): `<AdjustmentLayer>true</AdjustmentLayer>` turns the clip into `VideoAdjustmentNode`, discarding the `.aegraphic` white stripe fill and applying `Transform` (`AE.ADBE Geometry2`) to V2+V1 underneath.
  - Binary reverse engineering of `C:\Program Files\Adobe\Adobe Premiere Pro 2027\Adobe Premiere Pro.exe`:
    - **ExtendScript DOM & UXP have NO `setAdjustmentLayer` API:** `TrackItem.isAdjustmentLayer()` (`@0x26d8d810`) is read-only; neither `ScriptLayerPPro` nor UXP `TrackItem` exposes `setAdjustmentLayer` or `createSetAdjustmentLayerAction`.
    - `BE::SetAdjustmentLayerAction` (`MZ.ClipActions.SetAdjustmentLayer`, command `"cmd.clip.adjustmentlayer"` `@0x27be3cf8`) is an internal Commander action (`UIFCommander.invokeCommandByName` / `exo.invokeCommand`), accessible to plugins only via Control Surface `ExecuteCommand`.
    - `.prproj` XML schema (`BE::MasterClip` `@0x270af5fa`, `BE::DataClip`/`BE::VideoClip` `@0x27105d28`): `MasterClip` serializes `<IsAdjustmentLayer>` (`true`/`false`), and `VideoClip` serializes `<AdjustmentLayer>`. However, Premiere runtime propagation when importing `.aegraphic` `MasterClip` with `<IsAdjustmentLayer>true</IsAdjustmentLayer>` (vs `<Sequence>` import vs ControlSurface `cmd.clip.adjustmentlayer`) was not yet tested live against Premiere Pro 27.

### Round 3 Fix Implementation (`synth-v5` + `v29` — Dual-Layer Adjustment Guard & Auto-Fallback)

- **Design Prep Completed:**
  - `Agente 007` (`Done — turn 15`) designed `valetPrprojBuilder.ts` (`<IsAdjustmentLayer>true</IsAdjustmentLayer>` + `<AdjustmentLayer>true</AdjustmentLayer>` on `.aegraphic` `MasterClip`/`VideoClip`, explicit `-adj1` / `-adj0`, `synth-v5`) and `useAlbertStore.ts` (`adjfallback:<clip.id>` pure `1112293707` fallback key in `syntheticPathsByKey`).
  - `Agente 47` (`Done — turn 14`) designed `hostUtils.ts` (`expectedIsAdjustmentLayer`, `-adj1`/`-adj0` parsing, `markSyntheticItemNonAdjustment`, skipping global `.aegraphic` reuse when `exp.isAdjustmentLayer === true`) + `traysHost.ts` (post-placement `readPlacedClipAdjustmentStatus(placedClip) === false` detection, non-adjustment clip removal `remove(false, false)`, automatic retry via `adjfallback:<entry.id>` / `adjustment::w:h` pure `1112293707`, suppressing misleading `AE.ADBE Capsule` `.mogrt` warning on `usedPureAdjustmentFallback`).
  - `Agente X` (`Interrupted — turn 26`) completed PE XML/DOM verification; held cleanly for Cross-Review & Integration Verification after `007` and `47` complete.

| Agent | Terminal | Scope & Disjoint File Ownership | Status |
|---|---|---|---|
| `Agente 007` | `maquina-2-agente-007/t3` | `src/node/valetPrprojBuilder.ts`, `src/client/state/useAlbertStore.ts`, `tests/valetPrprojBuilder.test.ts`, `tests/useAlbertStore.test.ts` (`<IsAdjustmentLayer>`/`<AdjustmentLayer>`, `-adj1`/`-adj0`, `synth-v5`, `adjfallback:<id>`) | **Done — turn 16** (`52/52` tests + `tsc --noEmit` exit 0) |
| `Agente 47` | `maquina-3-agente-47/t1` | `src/jsx/hostUtils.ts`, `src/jsx/traysHost.ts`, `src/jsx/index.ts`, `src/client/cepBridge.ts`, `tests/valetAndTraysHost.test.ts`, `tests/jsxHostApi.test.ts` (anti-reuse for `isAdjustmentLayer: true`, `readPlacedClipAdjustmentStatus`, `1112293707` auto-fallback, `'2026-12-05-v29'`) | **Done — turn 15** (`31/31` + `tsc` exit 0 + ES3 pass `535513 chars`) |
| `Agente X` | `maquina-4-agente-x/t1` | Cross-review & full integration audit after `007` & `47` complete | **Done — turn 28** (`APROVADO`; `98/98` tests across 5 suites + `tsc` exit 0 + ES3 pass `535.438 bytes`) |

#### Round 3 Cross-Review & Minor Hardening Notes (`Agente X`)
- **Contract Verdict:** `APROVADO` — `.prproj` (`synth-v5`, `-adj1`/`-adj0`, `<IsAdjustmentLayer>true</IsAdjustmentLayer>`, `<AdjustmentLayer>true</AdjustmentLayer>`) <-> `hostUtils.ts` (blocking global non-adjustment reuse of `dea799c1` when `expectedIsAdjustmentLayer: true`, preserving non-adjustment `.aegraphic` reuse for `Simple Shapes 1`), and `useAlbertStore.ts` (`adjfallback:<clip.id>`) <-> `traysHost.ts` (`readPlacedClipAdjustmentStatus`, `remove(false, false)`, `1112293707` retry + repeat-insert skip via `hasConfirmedNonAdjustmentSynthPath`, selective suppression of `AE.ADBE Capsule` warning on pure adjustment fallback), plus version parity `'2026-12-05-v29'` all verified consistent.
- **Non-blocking hardening notes noted for backlog:** (1) restrict `-adj0`/`-adj1`/`^adj` heuristic in `hostUtils.ts` strictly to `.prproj`/synthetic targets; (2) allow relaxed dimension fallback for cross-resolution `.aegraphic` clips without `syntheticSpec`; (3) propagate `usedPureAdjustmentFallback` cleanly when skipping `.aegraphic` on missing disk `.aegraphic` or 2nd-insert `isPureAdjustmentFallback` path.

### Round 3 Build, Deploy & Final Post-Deploy Verification (`v29`)
- **`npm run deploy`:** exit `0` (`12s`):
  - `tsc --noEmit`: exit `0`
  - `vite build`: `../../dist/client/index.html` (`0.37 kB`), `../../dist/client/assets/index-BIFb8aZ5.js` (`1,043.77 kB`, `1676` modules)
  - `node scripts/build-jsx.mjs`: built ES3 ExtendScript bundle `D:\Albert\dist\jsx\albert-ppro.jsx`
  - `node scripts/deploy-cep.mjs`: staged in `D:\Albert\dist\cep-stage` and deployed to `C:\Users\dejot\AppData\Roaming\Adobe\CEP\extensions\com.albert.premiere`
- **Deployed SHA-256 Parity & Host Version:**
  - `albert-ppro.jsx`: `A6742A9F41F7AA46643E694CD5D779754E607919C34465610D468ADBB464ACD4` (`D:\Albert\dist\jsx\albert-ppro.jsx` == `C:\Users\dejot\AppData\Roaming\Adobe\CEP\extensions\com.albert.premiere\jsx\albert-ppro.jsx`; `ALBERT_HOST_VERSION = '2026-12-05-v29'` at line 13502)
  - `index.html`: `4651E15BE0EE367D097FDCAAEEB3728D2BD21BAAC31997EC62467F1D0203ED3B` (`D:\Albert\dist\client\index.html` == `C:\Users\dejot\AppData\Roaming\Adobe\CEP\extensions\com.albert.premiere\client\index.html`)
- **Full `npx vitest run` (post-deploy):** `Test Files  41 passed (41)`, `Tests  330 passed (330)` (`6.80s`), including `tests/jsxHostApi.test.ts` (8 tests), `tests/jsxEs3Build.test.ts` (3 tests), `tests/valetPrprojBuilder.test.ts` (9 tests), `tests/valetAndTraysHost.test.ts` (31 tests), `tests/useAlbertStore.test.ts` (43 tests), `tests/mogrtParser.test.ts` (8 tests), `tests/mogrtPackager.test.ts` (7 tests).
- **Workspace check:** `Get-ChildItem -Path 'D:\Albert' -Name` confirmed zero leftover scratch files; ready for live Premiere Pro 27 re-test (re-opening the Albert panel to load `2026-12-05-v29`).

---

## Round 4 Forensic Audit (`10:01` Screenshot / `10-03-55.prproj` Auto-Save) & Fix (`synth-v6` + `v30`)

- **Reported Symptom (`10:01` test of `v29`):**
  - Yellow warning: `Map - Random Rotating Stripes (ae64f693): inserção via .prproj sintético falhou; aplicando fallback MOGRT.`
  - Timeline placed `Simple Shapes 1` on V2 (`ti=513`) & V3 (`ti=515`, stacked up due to overlap with `ti=513`), and `Map` on V4 (`ti=519`, `mc=b80a66e1`, `adj=false`) via fallback MOGRT.
- **Root Causes Verified Across `Agente 47` (`turn 16`), `Agente 007` (`turn 17`), and `10-03-55.prproj` Auto-Save:**
  1. **`aegraphic-...-adj1.prproj` never imported via `project.importFiles`:** `Trays` bin (`9bdb5d04`) still contained only the working `1112293707` `Map` item `f968080d` (`MasterClip f6823348`, which succeeded with `<AdjustmentLayer>true</AdjustmentLayer>` on `ti=516` and `ti=520`); ZERO `-adj1` items were added to `Trays` because `valetPrprojBuilder.ts` emitted a stub `<Project Version="46">` / `<ProjectSettings Version="21">` missing required `v21`/`v46` child objects (`<AudioSettings>`, `<DefaultSequenceSettings>`, `<MovieCompileSettings>`, etc.), unlike the working `1112293707` template (`<Project Version="38">` / `<ProjectSettings Version="1">` / `<VideoSettings Version="9">`).
  2. **Early-exit flow bug in `src/jsx/traysHost.ts:3091`:** When `resolveProjectItemWithMeta` returned `item: null` (because `importFiles` failed on `-adj1.prproj`), `insertProjectItemTrayEntry` returned `false` immediately — bypassing `handleRejectedNonAdjustmentPlacement` and NEVER falling back to `adjfallback:<entry.id>` (`1112293707`), dropping straight into opaque `insertMogrtTrayEntry`.
- **Round 4 Fix Dispatch (`synth-v6` + `v30`):**

| Agent | Terminal | Scope & Disjoint File Ownership | Status |
|---|---|---|---|
| `Agente 47` | `maquina-3-agente-47/t1` | `src/jsx/hostUtils.ts`, `src/jsx/traysHost.ts`, `src/jsx/index.ts`, `src/client/cepBridge.ts`, `tests/valetAndTraysHost.test.ts`, `tests/jsxHostApi.test.ts` (retry `adjfallback:` on `!projectItem`/`!placedClip`/non-adj, poison failed synth paths, `isAegraphicSynthFilename` `-adj[01]` regex, `isPrprojTarget` heuristic guard, `'2026-12-05-v30'`) | **Done — turn 17** (`32/32` + `tsc` exit 0 + ES3 pass `540211 chars`) |
| `Agente 007` | `maquina-2-agente-007/t3` | `src/node/valetPrprojBuilder.ts`, `tests/valetPrprojBuilder.test.ts` (use proven auto-upgradable `<Project Version="38">`/`<ProjectSettings Version="1">`/`<VideoSettings Version="9">` header for `hasAegraphic` + bump cache seed `'synth-v6'`) | **Done — turn 18** (`52/52` tests + `tsc` exit 0) |
| `Agente X` | `maquina-4-agente-x/t1` | Cross-review & full contract/ES3 audit after `007` & `47` complete | **Done — turn 30** (`APROVADO`; `99/99` across 5 suites + `tsc` exit 0 + ES3 pass `540431 bytes`) |

### Round 4 Build, Deploy & Final Post-Deploy Verification (`synth-v6` + `v30`)
- **`npm run deploy`:** exit `0` (`20s`):
  - `tsc --noEmit`: exit `0`
  - `vite build`: `../../dist/client/index.html` (`0.37 kB`), `../../dist/client/assets/index-BrpOTv9J.js` (`1,042.73 kB`, `1676` modules) in `6.54s`
  - `node scripts/build-jsx.mjs`: built ES3 ExtendScript bundle `D:\Albert\dist\jsx\albert-ppro.jsx`
  - `node scripts/deploy-cep.mjs`: staged in `D:\Albert\dist\cep-stage` and deployed to `C:\Users\dejot\AppData\Roaming\Adobe\CEP\extensions\com.albert.premiere`
- **Deployed SHA-256 Parity & Host Version:**
  - `albert-ppro.jsx`: `9EBD35A7AF2F7CF7CCD08FA1C171527C77C2E2636DC16F9F0B657E83D4D50824` (`D:\Albert\dist\jsx\albert-ppro.jsx` == `C:\Users\dejot\AppData\Roaming\Adobe\CEP\extensions\com.albert.premiere\jsx\albert-ppro.jsx`; `ALBERT_HOST_VERSION = '2026-12-05-v30'` at line 13578)
  - `index.html`: `7C3628E5C360109C50523387AD3DAC11622E134163BCCC18D980CEB4AC7A11FC` (`D:\Albert\dist\client\index.html` == `C:\Users\dejot\AppData\Roaming\Adobe\CEP\extensions\com.albert.premiere\client\index.html`)
- **Full `npx vitest run` (post-deploy):** `Test Files  41 passed (41)`, `Tests  331 passed (331)` (`7.14s` Vitest duration, `18s` task duration), including `tests/valetAndTraysHost.test.ts` (32 tests), `tests/valetPrprojBuilder.test.ts` (9 tests), `tests/useAlbertStore.test.ts` (43 tests), `tests/jsxHostApi.test.ts` (8 tests), `tests/jsxEs3Build.test.ts` (3 tests), `tests/mogrtParser.test.ts` (8 tests), and `tests/mogrtPackager.test.ts` (7 tests).
- **Workspace Check:** `Get-ChildItem -Path 'D:\Albert' -Name` confirmed zero leftover scratch files. Ready for live Premiere Pro 27 test (`2026-12-05-v30`).

---

## Round 5 Forensic Trace (`11:35` Screenshot / `11-39-49.prproj` Auto-Save) & Fix (`synth-v7` + `v31`)

- **Reported Symptom (`11:35` test of `v30`):**
  - `v30` loaded (`Map - Random Rotating Stripes (ae64f693): inserção via Adjustment Layer sintético falhou; fallback MOGRT opaco ignorado para preservar composição.`) and blocked the opaque white MOGRT (`V2` `Simple Shapes 1` inserted cleanly at `11;08` / `ti=505`), **but even the pure `1112293707` `adjfallback` failed inside `insertProjectItemTrayEntry`** (leaving `Trays` bin `9bdb5d04` with only pre-existing `f968080d` in `11-39-49.prproj`).
- **Root Causes Identified Across `Agente 47` (`turn 18`), `Agente 007` (`turn 19`), and `valetToolsHost.ts` Comparison:**
  1. **`traysHost.ts` forced QE `runWithScratchTrack` + `seq.overwriteClip(..., targetTrack, tempAIdx)` for pure video-only synthetics (`1112293707`) with NO fallback to `trackObj.overwriteClip`:** Unlike `valetToolsHost.ts:902-930` (which calls `track.overwriteClip(item, String(startTicks))` directly for Adjustment Layers and still scans `track.clips`), `traysHost.ts:3296-3393` ran QE `addTracks` + `seq.overwriteClip(..., tempAIdx)` + `removeAudioTrack` right after `Simple Shapes 1`'s scratch cycle and also aborted early on `returnedClip === false` (`L1942`).
  2. **`applyProjectItemInOutTicks` received non-zero clip `inPointTicks` (`8475667200..76281004800`) on `1112293707`:** Whereas `valetToolsHost.ts:890-891` always sets `inPoint='0'` and `outPoint=durationTicksStr`, `f968080d` (`VideoClip 148`, `<OutPoint>67805405408</OutPoint>`) could fail/clamp when applying `inPoint=8475667200` before `outPoint=76281004800`.
  3. **`hostUtils.ts:757-764` (`candMetaXml` `/black\s*video/i` guard) + deterministic-UID import deadlock:** Renamed `1112293707` bin item `f968080d` (`Map - Random Rotating Stripes (ae64f693)`) already in `Trays` gets rejected before import if runtime XMP `getProjectMetadata()` mentions `"Black Video"` without `"Adjustment Layer"`; subsequent `importFiles` deduplicates the identical `MasterClip f6823348` UID, and `findImportedClipInBin` rejects `f968080d` again -> `null` (`IMPORT_NOT_FOUND`).
  4. **`silentOnFailure: true` hid the concrete `1112293707` retry reason:** `traysHost.ts:3695` -> `3048` suppressed the actual step/error from `resolveProjectItemWithMeta` / `overwriteClip`.
  5. **`valetPrprojBuilder.ts` (`synth-v6`) schema mismatch:** Combined `<Project Version="38">` / `<ProjectSettings Version="1">` / `<VideoSettings Version="9">` header with `v46` child versions (`MasterClip v12`, `Clip v19`, `MediaSource v4`, `Media v31`, `VideoStream v24`) and emitted `<AdjustmentLayer>true</AdjustmentLayer>` inside MasterClip's `<VideoClip ObjectID="2">` (absent from all real MasterClips including `c8184fec` and `f6823348`).
- **Round 5 Fix Dispatch (`synth-v7` + `v31`):**

| Agent | Terminal | Scope & Disjoint File Ownership | Status |
|---|---|---|---|
| `Agente 47` | `maquina-3-agente-47/t1` | `src/jsx/hostUtils.ts`, `src/jsx/traysHost.ts`, `src/jsx/index.ts`, `src/client/cepBridge.ts`, `tests/valetAndTraysHost.test.ts`, `tests/jsxHostApi.test.ts` (direct `trackObj.overwriteClip` + fallback for video-only synthetics, `0..effectiveDurationTicks` In/Out for synthetics, allow `f968080d`/`1112293707` in-bin match by `nameHint` over `Black Video` XMP string, tolerate `returnedClip === false` if new clip landed, surface exact failure reason via `failReasonOut`, `'2026-12-05-v31'`) | **Done — turn 19** (`33/33` + `tsc` exit 0 + ES3 bundle `ok: true`) |
| `Agente 007` | `maquina-2-agente-007/t3` | `src/node/valetPrprojBuilder.ts`, `tests/valetPrprojBuilder.test.ts` (consistent `Version="38"` schema across `.aegraphic` children matching working `1112293707` envelope, remove `<AdjustmentLayer>` from MasterClip's `<VideoClip ObjectID="2">`, bump `'synth-v7'`) | **Done — turn 20** (`52/52` tests + `tsc` exit 0) |
| `Agente X` | `maquina-4-agente-x/t1` | Cross-review & full integration/ES3 audit after `47` & `007` complete | **Done — turn 32** (`APROVADO`; `100/100` across 5 suites + `tsc` exit 0 + ES3 pass `545465 bytes`) |

### Round 5 Build, Deploy & Final Post-Deploy Verification (`synth-v7` + `v31`)
- **`npm run deploy`:** exit `0` (`13s`):
  - `tsc --noEmit`: exit `0`
  - `vite build`: `../../dist/client/index.html` (`0.37 kB`), `../../dist/client/assets/index-l5RWKFx5.js` (`1,042.36 kB`, `1676` modules) in `3.04s`
  - `node scripts/build-jsx.mjs`: built ES3 ExtendScript bundle `D:\Albert\dist\jsx\albert-ppro.jsx`
  - `node scripts/deploy-cep.mjs`: staged in `D:\Albert\dist\cep-stage` and deployed to `C:\Users\dejot\AppData\Roaming\Adobe\CEP\extensions\com.albert.premiere`
- **Deployed SHA-256 Parity & Host Version:**
  - `albert-ppro.jsx`: `CAF643C19E523768BF1C58A45899FC4DABAE5784021B80EB3A891BA6C07C7BB6` (`D:\Albert\dist\jsx\albert-ppro.jsx` == `C:\Users\dejot\AppData\Roaming\Adobe\CEP\extensions\com.albert.premiere\jsx\albert-ppro.jsx`; `ALBERT_HOST_VERSION = '2026-12-05-v31'` at line 13693)
  - `index.html`: `F36242C3B5E941EE5008875C2B08B87CA1DB9C268E82BDFD8BD75DA828F0F854` (`D:\Albert\dist\client\index.html` == `C:\Users\dejot\AppData\Roaming\Adobe\CEP\extensions\com.albert.premiere\client\index.html`)
- **Full `npx vitest run` (post-deploy):** `Test Files  41 passed (41)`, `Tests  332 passed (332)` (`7.22s`), including `tests/valetAndTraysHost.test.ts` (33 tests), `tests/valetPrprojBuilder.test.ts` (9 tests), `tests/useAlbertStore.test.ts` (43 tests), `tests/jsxHostApi.test.ts` (8 tests), `tests/jsxEs3Build.test.ts` (3 tests), `tests/mogrtParser.test.ts` (8 tests), and `tests/mogrtPackager.test.ts` (7 tests).
- **Workspace Check:** `Get-ChildItem -Path 'D:\Albert' -Name` confirmed zero leftover scratch files. Ready for live Premiere Pro 27 test (`2026-12-05-v31`).

---

### Round 6 Findings (`v31` -> `12:59` live test -> `IMPORT_NOT_FOUND`) & `v32` Plan

**Live Test Observation (`12:59` screenshot):**
- `Simple Shapes 1 (4004ab0a)` on `V2` succeeded natively (`.aegraphic` `synth-v7` works end-to-end when `isAdjustmentLayer === false`).
- `Map - Random Rotating Stripes (ae64f693)` (`isAdjustmentLayer: true`) showed `failReasonOut`:
  `Map - Random Rotating Stripes (ae64f693): inserção via Adjustment Layer sintético falhou (Item importado não encontrado na bin: adjustment-3840x2160-29.97-adj-n681d5467.prproj); fallback MOGRT opaco ignorado para preservar composição.`

**Root-Cause Matrix (confirmed across `Agente X`, `Agente 47`, `Agente 007`):**

| ID | Smoking Gun | Evidence & Source |
|----|-------------|-------------------|
| `R6-1` (**Primary Root Cause**) | `ClipProjectItem.isAdjustmentLayer()` (`0x1584de0b0` in `Adobe Premiere Pro.exe`, verified by `Agente X`) exists as a method, initializes return `r14b = false`, and only sets it via `BE::IEAProjectItem` when `BE::IEAProject != null` (Team Projects). In ALL local `.prproj` projects, **`ClipProjectItem.isAdjustmentLayer()` ALWAYS returns `false`**, even for valid `Adjustment Layer` items (`f968080d`, `7cc552ed`, newly imported `.prproj`). Mock `ProjectItem`s in `valetAndTraysHost.test.ts:6487-6555` omitted `.isAdjustmentLayer()`, returning `null` in tests instead of `false`! | `hostUtils.ts:578-590, 651-655, 1032-1039` rejected `false !== true` in BOTH pre-import reuse (`f968080d`) AND post-`importFiles` `!seen` acceptance for BOTH `aegraphic-...-adj1.prproj` AND `adjustment-...-adj.prproj`! |
| `R6-2` | Empty `getMediaPath()` (`""`) + `!fromFreshImport` veto (`hostUtils.ts:780`): if Premiere returns `""` for synthetic `1112293707` `ClipProjectItem`, `isSyntheticCandidateCompatible` skips `mp === '1112293707'` and hits `!fromFreshImport && exp.kind === 'adjustment'` (`L780`) both before and after (`L1048`) `importFiles`. | `hostUtils.ts:752-783, 1047-1052` |
| `R6-3` | `parseCandidateDimensions` unanchored regex (`L607`): `/(\d{2,5})\s*[xX\u00d7]\s*(\d{2,5})/` scanned all `getProjectMetadata()` XML instead of anchoring `Column.Intrinsic.VideoInfo` first. | `hostUtils.ts:592-619` |
| `R6-4` | Bin/root lookup & sub-bin gap + secondary session fallback flag: `importFiles` sub-bins / root deduplication missed if only direct `targetBin.children` scanned; `resolvedMeta.isPureAdjustmentFallback` not synced into `forcePureAdjustmentFallback` on 2nd session click; `primaryFailReason` hidden behind fallback reason. | `hostUtils.ts:938-1058`, `traysHost.ts:2346-2359, 3040-3166, 3695` |

**Round 6 Disjoint Execution Dispatch (`v32`):**
| Agent | Terminal | Exclusive Scope | Status |
|-------|----------|-----------------|--------|
| `Agente 47` | `maquina-3-agente-47/t1` | `src/jsx/hostUtils.ts`, `src/jsx/traysHost.ts`, `src/jsx/index.ts`, `src/client/cepBridge.ts`, `tests/valetAndTraysHost.test.ts`, `tests/jsxHostApi.test.ts` (`ClipProjectItem.isAdjustmentLayer() === false` local-project handling, empty `getMediaPath()` adjustment matching, `Column.Intrinsic.VideoInfo`-anchored dimension parsing, sub-bin/root fallback + `IMPORT_NOT_FOUND` telemetry, `resolvedMeta.isPureAdjustmentFallback` sync & composite `[primário; fallback]` error, `'2026-12-05-v32'`) | **Done — turn 21** (`34/34` `valetAndTraysHost.test.ts`, `tsc` exit 0, ES3 in-memory `ok: true`, `nonAscii: 0`) |
| `Agente X` | `maquina-4-agente-x/t1` | Cross-review + full suite + ES3 verification | **Done — turn 35** (`APROVADO`; `101/101` across 5 suites + `tsc` exit 0 + ES3 pass `549114 bytes`, `nonAsciiCount: 0`) |

### Round 6 Build, Deploy & Final Post-Deploy Verification (`2026-12-05-v32`)
- **`npm run deploy`:** exit `0` (`12s`):
  - `tsc --noEmit`: exit `0`
  - `vite build`: `../../dist/client/index.html` (`0.37 kB`), `../../dist/client/assets/index-BAomXnFI.js` (`1,042.36 kB`, `1676` modules) in `2.77s`
  - `node scripts/build-jsx.mjs`: built ES3 ExtendScript bundle `D:\Albert\dist\jsx\albert-ppro.jsx`
  - `node scripts/deploy-cep.mjs`: staged in `D:\Albert\dist\cep-stage` and deployed to `C:\Users\dejot\AppData\Roaming\Adobe\CEP\extensions\com.albert.premiere`
- **Deployed SHA-256 Parity & Host Version:**
  - `albert-ppro.jsx`: `7D3C305B52D947EC3285B675A01CA71207404E89232E051CA3A1D43D787A625C` (`D:\Albert\dist\jsx\albert-ppro.jsx` == `C:\Users\dejot\AppData\Roaming\Adobe\CEP\extensions\com.albert.premiere\jsx\albert-ppro.jsx`; `var ALBERT_HOST_VERSION = '2026-12-05-v32';` at line 13755)
  - `index.html`: `259552EF083331990C8F309718DC6025D2AF2D35F45EE6E509B7917C98D777DF` (`D:\Albert\dist\client\index.html` == `C:\Users\dejot\AppData\Roaming\Adobe\CEP\extensions\com.albert.premiere\client\index.html`)
- **Full `npx vitest run` (post-deploy):** `Test Files  41 passed (41)`, `Tests  333 passed (333)` (`6.07s`), including `tests/valetAndTraysHost.test.ts` (34 tests), `tests/jsxHostApi.test.ts` (8 tests), `tests/jsxEs3Build.test.ts` (3 tests), `tests/useAlbertStore.test.ts` (43 tests), `tests/valetPrprojBuilder.test.ts` (9 tests), `tests/mogrtParser.test.ts` (8 tests), and `tests/mogrtPackager.test.ts` (7 tests).
- **Workspace Check:** `Get-ChildItem -Path 'D:\Albert' -Name` confirmed zero leftover scratch files. Ready for live Premiere Pro 27 test (`2026-12-05-v32`).

---

### Round 7 Findings (`v32` -> `13:46` live test / `13-48-37.prproj` Auto-Save) & `v33` Plan

**Live Test Observations (`13:46` screenshots + `13-48-37.prproj` Auto-Save):**
1. **Why `Map - Random Rotating Stripes (ae64f693)` turned into plain Zoom In/Out only (black thumbnail, zero warning):**
   - Original `TI#451` in `13-48-37.prproj` uses `.aegraphic` `MasterClip dea799c1` (NO `<IsAdjustmentLayer>true</IsAdjustmentLayer>` on MasterClip!) + **`<AdjustmentLayer>true</AdjustmentLayer>` on the timeline `SubClip -> VideoClip#535`** + `AE.ADBE Capsule` (`Randomize=22`, `Time Posterization=10`) + `AE.ADBE Geometry2` (`Transform` scale `120->130->115->100`).
   - In `v32`, `TI#503` inserted via `adjfallback:` (`MC=f6823348`, `1112293707` Black Video — ZERO `.aegraphic`, ZERO `AE.ADBE Capsule`!), leaving ONLY `AE.ADBE Geometry2` (`Transform` scale zoom), while `traysHost.ts:2220-2222` silently suppressed the `AE.ADBE Capsule` skip warning.
   - Binary scan of `Adobe Premiere Pro.exe` found Premiere Pro 27's command `cmd.clip.adjustmentlayer` (`MZ.ClipActions.SetAdjustmentLayer` / `BE::SetAdjustmentLayerAction`), `CommandScriptObject@scripting@exo` (`invokeCommand`, `isCommandChecked`, `isCommandEnabled` at `0x17de1631`, namespace `"exo"."command"`), `CommanderScriptObject@scripting@UIF` (`invokeCommandByName` at `0x180f7749`), and `ADOBESDK_ControlSurfaceHostCommandSuite1::ExecuteCommand` (`ControlSurfaceHostCommandSuite.h`).
2. **Why clicking `Inserir` jumped backward onto the captured transition (`00;00;13;00` V4/V5 instead of playhead `00;00;14;05`):**
   - In `insertTraySelectionCore` (`traysHost.ts:3695-3698`), `!isDropContext` passed `snapRadiusTicks = Math.max(Math.round(HOST_TICKS_PER_SEC * 1.25), trayTotalTicks)` (`1.25s`). With playhead at `00;00;14;05` (`~1.07s` after the V1 cut at `00;00;13;01`), `resolveTransitionCutAnchorTicks` snapped backward across 32 frames onto `00;00;13;01 - offset` and stacked onto V4/V5 over the captured clip.

**Round 7 Disjoint Execution Dispatch (`v33`):**
| Agent | Terminal | Exclusive Scope | Status |
|---|---|---|---|
| `Agente 47` | `maquina-3-agente-47/t1` | `src/jsx/traysHost.ts`, `src/jsx/index.ts`, `src/client/cepBridge.ts`, `tests/valetAndTraysHost.test.ts`, `tests/jsxHostApi.test.ts` (tighten `!isDropContext` click snap radius to `0.25s` so playhead `>7f` away from cut inserts at needle; add `tryMakePlacedClipAdjustmentLayer` probing `exo.command` / `Command` / `UIF.Commander` / `qe` with `cmd.clip.adjustmentlayer` + `importMGT`-first flow when `packagedMogrtPathsByKey` present; stop silencing `1112293707` fallback degradation & emit telemetry when command APIs fail; `'2026-12-05-v33'` + tests) | **Done — turn 24** (`37/37` `valetAndTraysHost.test.ts`, `tsc` exit 0, ES3 in-memory `ok: true`, `nonAsciiCount: 0`) |
| `Agente X` | `maquina-4-agente-x/t1` | Cross-review + full suite + ES3 verification | **Done — turn 39** (`APROVADO`; `104/104` across 5 suites + `tsc` exit 0 + ES3 pass `nonAsciiCount: 0`) |

### Round 7 Build, Deploy & Final Post-Deploy Verification (`2026-12-05-v33`)
- **`npm run deploy`:** exit `0` (`11s`):
  - `tsc --noEmit`: exit `0`
  - `vite build`: `../../dist/client/index.html` (`0.37 kB`), `../../dist/client/assets/index-Cor1MwXN.js` (`1,042.36 kB`, `1676` modules) in `2.86s`
  - `node scripts/build-jsx.mjs`: built ES3 ExtendScript bundle `D:\Albert\dist\jsx\albert-ppro.jsx`
  - `node scripts/deploy-cep.mjs`: staged in `D:\Albert\dist\cep-stage` and deployed to `C:\Users\dejot\AppData\Roaming\Adobe\CEP\extensions\com.albert.premiere`
- **Deployed SHA-256 Parity & Host Version:**
  - `albert-ppro.jsx`: `16F2F5FD67F0538260C1173A1CC4D3C38C602663CBBF8FB508A820EE8BFDCE70` (`D:\Albert\dist\jsx\albert-ppro.jsx` == `C:\Users\dejot\AppData\Roaming\Adobe\CEP\extensions\com.albert.premiere\jsx\albert-ppro.jsx`; `var ALBERT_HOST_VERSION = '2026-12-05-v33';` at line 14190)
  - `index.html`: `6D211081C06796074E4A069ABD1A34C6C80DD145A4A915C6F62CD877255496F2` (`D:\Albert\dist\client\index.html` == `C:\Users\dejot\AppData\Roaming\Adobe\CEP\extensions\com.albert.premiere\client\index.html`)
- **Full `npx vitest run` (post-deploy):** `Test Files  41 passed (41)`, `Tests  336 passed (336)` (`5.85s`), including `tests/valetAndTraysHost.test.ts` (37 tests), `tests/jsxHostApi.test.ts` (8 tests), `tests/jsxEs3Build.test.ts` (3 tests), `tests/useAlbertStore.test.ts` (43 tests), `tests/valetPrprojBuilder.test.ts` (9 tests), `tests/mogrtParser.test.ts` (8 tests), and `tests/mogrtPackager.test.ts` (7 tests).
- **Workspace Check:** `Get-ChildItem -Path 'D:\Albert' -Name` confirmed zero leftover scratch files. Tested live in Premiere Pro 27 (`14:54` video): playhead insertion & `Simple Shapes 1` animation succeeded, while CEP ExtendScript reported `[exo=undef;UIF=undef;qeCmd=undef]` so `Map` fell back to `1112293707` (Zoom In/Out transform only).

---

## Round 8 (`2026-12-05-v34`): Native Premiere 27 UXP Bridge (`com.albert.bridge`) + `<Sequence>` Template Clone

### Verified Premiere Pro 27 Architecture Findings
1. Inspected `Adobe Premiere Pro.exe` UXP runtime JS (`0x27bd2400..0x27be2000`) & C++ reflection:
   - `TrackItem` exposes read-only `isAdjustmentLayer()`, with no `setAdjustmentLayer` setter in UXP or DOM.
   - `SequenceEditor.prototype.createCloneTrackItemAction(srcTrackItem, insertOffset, vTrackOffset, aTrackOffset, isVideo, isInsert)` wraps `TrackItemSelection.createEmptySelection` + `createAddItemsAction(...)` to clone an existing `VideoClipTrackItem` (preserving `<VideoClip><AdjustmentLayer>true</AdjustmentLayer>` + `.aegraphic` `AE.ADBE Capsule`) directly onto `activeSequence`.
   - `Project.importFiles([seqPrprojPath], true, tempBin, false)` imports a synthetic `<Sequence>` `.prproj` cleanly, and `Project.deleteSequence(importedSeq)` + `FolderItem.createMoveItemAction` + `FolderItem.createRemoveItemAction` clean up temporary items while keeping the cloned `.aegraphic` `MasterClip` intact in `Trays`.
2. Verified `C:\Users\dejot\AppData\Roaming\Adobe\UXP\PluginsInfo\v1\premierepro.json` already enables `com.albert.bridge` (`$localPlugins\External\com.albert.bridge_0.1.0`, `0.1.0`), and Torq `dynamic-torqnative.dll` supports `manifestVersion: 5` headless startup (`"loadEvent": "startup"`, `"entrypoints": []`, `"localFileSystem": "fullAccess"`, `"domains"` with `localhost`).
3. Verified `Untitled-2026-12-06_13-48-37.prproj` (`Version="46"`) & `Standard Template Project.prproj` minimal `<Sequence>` + `<VideoClipTrackItem>` (`Start=0`, Track `Index=0`) + `<SubClip>` + `<VideoClip><AdjustmentLayer>true</AdjustmentLayer>` + `<InPoint>`/`<OutPoint>` + `<VideoComponentChain>` (`AE.ADBE Capsule`) graph.

### Disjoint Implementation Ownership
- **`Agente 007`**:
  - `src/node/valetPrprojBuilder.ts`: Add `AdjustmentSequenceTemplateSpec`, `buildAdjustmentSequencePrprojXml`, `ensureAdjustmentSequencePrprojFile` emitting Premiere Pro 27 `Version="46"` XML with `.aegraphic` `MasterClip` + 1-clip `<Sequence>` (`V1`, `Start=0`, `<AdjustmentLayer>true</AdjustmentLayer>`, `InPoint`/`OutPoint`, `AE.ADBE Capsule`).
  - `src/node/uxpBridgeServer.ts` (new): CEP Node HTTP long-poll (`localhost` ephemeral port) + atomic file-queue IPC (`%LOCALAPPDATA%\Albert\uxp-bridge\`).
  - `src/client/state/useAlbertStore.ts`: Pre-plan via `hostApi.resolveTrayPlacementPlan`, clone adjustment `.aegraphic` clips via `com.albert.bridge` when connected (graceful fallback + warning if offline), then pass `prePlacedByClipKey` + resolved drop anchors into `insertTraySelection`.
  - Tests: `tests/valetPrprojBuilder.test.ts`, `tests/uxpBridgeServer.test.ts`, `tests/useAlbertStore.test.ts`.
- **`Agente 47`**:
  - `uxp-bridge/manifest.json`, `uxp-bridge/index.html`, `uxp-bridge/index.js` (new): Headless startup Premiere Pro UXP bridge listening via HTTP long-poll + atomic file queue fallback and cloning via `SequenceEditor.createCloneTrackItemAction`.
  - `scripts/deploy-cep.mjs`: Deploy `uxp-bridge/` to `%APPDATA%\Adobe\UXP\Plugins\External\com.albert.bridge_0.1.0\` (and `dist/uxp-stage/`) + ensure `PluginsInfo\v1\premierepro.json` keeps `com.albert.bridge` enabled cleanly.
  - `src/jsx/traysHost.ts`, `src/jsx/index.ts`, `src/client/cepBridge.ts`: Add `resolveTrayPlacementPlanAction` (unified for click + Bricks drop), handle `prePlacedByClipKey` + `forcedAnchorTicks` + `forcedDropTracks` + `isDropContext` in `insertTraySelectionCore` (preserving spilled temp payload fields in `cepBridge.ts`), apply effects via `applyComponentsToHostClip`, and bump host/expected version to `'2026-12-05-v34'`.
  - Tests: `tests/valetAndTraysHost.test.ts`, `tests/jsxHostApi.test.ts`.
- **`Agente X`**:
  - Cross-review all `007` + `47` files for contract parity, ES3 compliance, typecheck, and Vitest verification before deploy (`4/4` files / `98/98` targeted tests, `tsc --noEmit` exit `0`, ES3 `nonAsciiCount: 0`).

### Round 8 Build, Deploy & Final Post-Deploy Verification (`2026-12-05-v34`)
- **Coordinator Wire-Contract Alignment Fixes Applied Pre-Deploy:**
  - `uxp-bridge/index.js`: aligned `GET /poll` `{ ok: true, command }` object envelope handling + `req.type || req.command || req.action` lookup, ISO + numeric `updatedAt`/`updatedAtMs` heartbeat payload, signature-based track item matching (`startTicks|endTicks`), `FolderItem.cast` before `createMoveItemAction`/`createRemoveItemAction`, `txOk` check on `lockedAccess`/`executeTransaction`, and `makeUnique = false` when creating `Trays` bin.
  - `src/node/uxpBridgeServer.ts`: accepted numeric `heartbeat.json.updatedAt` and raised `DEFAULT_MAX_HEARTBEAT_AGE_MS` to `25_000`.
  - `src/client/cepBridge.ts`: added `viaUxpBridge?: boolean` to `TrayPrePlacedClipInfo`.
  - `tests/uxpBridgeServer.test.ts`: added VM runtime end-to-end test covering `uxp-bridge/index.js` `dispatchCommand('cloneAdjustmentSequenceClip', ...)` and cleanup (`createCloneTrackItemAction`, move to `Trays`, `deleteSequence`, remove empty temp bin).
- **`npm run deploy`:** exit `0` (`12s`):
  - `tsc --noEmit`: exit `0`
  - `vite build`: `../../dist/client/index.html` (`0.37 kB`), `../../dist/client/assets/index-DACPM4TW.js` (`1,084.03 kB`, `1677` modules) in `3.08s`
  - `node scripts/build-jsx.mjs`: built ES3 ExtendScript bundle `D:\Albert\dist\jsx\albert-ppro.jsx`
  - `node scripts/deploy-cep.mjs`: staged in `D:\Albert\dist\cep-stage` & `D:\Albert\dist\uxp-stage`, deployed CEP to `C:\Users\dejot\AppData\Roaming\Adobe\CEP\extensions\com.albert.premiere`, deployed UXP to `C:\Users\dejot\AppData\Roaming\Adobe\UXP\Plugins\External\com.albert.bridge_0.1.0`, and updated `C:\Users\dejot\AppData\Roaming\Adobe\UXP\PluginsInfo\v1\premierepro.json` (`com.albert.bridge` enabled).
- **Deployed SHA-256 Parity & Host Version:**
  - `albert-ppro.jsx`: `5A4D39A6DBAD6B5522DFC20CBE821C40674C11475F1E18E07B9FDD0CA91A31A8` (`var ALBERT_HOST_VERSION = '2026-12-05-v34';` line `14647`)
  - `index.html` (CEP): `73568D0B809F4C087804704D3C1E1AC25DAB5DBE39419758D`
  - `uxp-bridge/manifest.json`: `BA4C0ADCF6225B1777175ED5895FC3402D2B4C45EEDC03A75B3303C93DDC7D1A`
  - `uxp-bridge/index.html`: `BBF7BF2C920F40FBD130D53E1CE6A2FCE5F4A35D44B3A36F54C7D7B0755D2200`
  - `uxp-bridge/index.js`: `FCEA2CDDC1B6B88C9B284108DE85234D2B58347023EBAAE84AFBF613D316AF58`
- **Full `npx vitest run` (post-deploy):** `Test Files  42 passed (42)`, `Tests  345 passed (345)` (`7.41s`).
- **Workspace Check:** root `D:\Albert` clean (`0` leftover scratch files). **Requires one Premiere Pro 27 restart** so Premiere loads `com.albert.bridge_0.1.0` (`"loadEvent": "startup"`) on startup.

---

## Round 9 (`2026-12-05-v35`): Switch UXP Sequence Import to `Project.importSequences` + Project GUID / Sequence Parity

### Root Cause Observed in Live Test (`15:47:51`)
1. Startup UXP plugin `com.albert.bridge_0.1.0` loaded on Premiere Pro 27 launch (`UXPLogs` confirmed `enabled`), connected over `http://localhost`, authenticated via `x-albert-token`, wrote `heartbeat.json` (`hostVersion: "27.0.0"`), generated `adjseq-3840x2160-29.97-589497aafaf0c9.prproj` (validated `missing_refs: []`, identical ClassID/Version attributes to `13-48-37.prproj`), and ran `cloneAdjustmentSequenceClip`.
2. `project.importFiles([adjseq], true, tempBin, false)` returned non-false without importing any sequence (`IMPORTED_SEQUENCE_NOT_FOUND`), because Premiere Pro `importFiles` with `suppressUI = true` suppresses the `.prproj` Project Import dialog (`MZ.SkipProjectImportSelectionDialog`) rather than importing sequences cleanly. `Adobe Premiere Pro.exe` exposes `Project.importSequences(projectPath, sequenceIds)` (`MessageNameForImportSequencesMessage`) for headless sequence import by Sequence `ObjectUID`.

### Round 9 Disjoint Ownership (`2026-12-05-v35`)
- **`Agente 007`**: `src/node/valetPrprojBuilder.ts` (export `computeAdjustmentSequenceGuid`, add `<MZ.Project.GUID>` / `<MZ.Project.ApplicationID>Pro</MZ.Project.ApplicationID>` / `<MZ.NextSequenceIndex>` / `<MZ.PrefixKey.OpenSequenceGuidList.1>` / `<PreviewFormatIdentifier>` / align `<Sequence>` child tags with `13-48-37.prproj`, bump `adjseq-v2`), `src/node/uxpBridgeServer.ts` (`sequenceGuid?: string`), `src/client/state/useAlbertStore.ts` (pass `sequenceGuid`), `tests/valetPrprojBuilder.test.ts`, `tests/uxpBridgeServer.test.ts`, `tests/useAlbertStore.test.ts`.
- **`Agente 47`**: `uxp-bridge/index.js` (`project.importSequences(sequencePrprojPath, [sequenceGuid])` primary + `importFiles` fallback + newly added root/bin cleanup moving `.aegraphic` item to `Trays` + `openSequence` track fallback + rich failure diagnostics), `src/jsx/index.ts`, `src/client/cepBridge.ts`, `tests/jsxHostApi.test.ts`, `tests/valetAndTraysHost.test.ts` (`'2026-12-05-v35'`).
- **`Agente X`**: Cross-review + verification before `npm run deploy`.
- **Coordinator Hardening & Verification (`2026-12-05-v35`)**:
  - `uxp-bridge/index.js`: wrapped `writeJsonAtomic` in `processSingleRequest` (`sourceKind === 'queue'`) and `sendHeartbeats`/`drainFileQueue` in `runQueueAndHeartbeatLoop` with `try/catch`, and standardized `await project.lockedAccess(() => project.executeTransaction(...))` across clone and cleanup actions.
  - `node --check uxp-bridge/index.js`: exit `0`; ES3 check (`nonAsciiCount: 0`).
  - `npm run deploy`: exit `0` (`15s`; `tsc --noEmit` exit `0`, `vite build` `1677` modules `1,084.66 kB` in `3.68s`, `build-jsx.mjs` OK, CEP + UXP deployed, `premierepro.json` updated).
  - Post-deploy SHA-256 parity (`True` across all 5 files):
    - `dist/jsx/albert-ppro.jsx` == CEP `jsx/albert-ppro.jsx`: `8103EC19D64579B35DB46823D5D3D89EEFEAD070FEC42D27A3EB7786518192CB` (`ALBERT_HOST_VERSION = '2026-12-05-v35'`)
    - `dist/client/index.html` == CEP `client/index.html`: `065E2B5512391178AF3231425603A95A83F039A7EE1319FB2EC61238319E1200`
    - `uxp-bridge/manifest.json` == UXP `manifest.json`: `BA4C0ADCF6225B1777175ED5895FC3402D2B4C45EEDC03A75B3303C93DDC7D1A`
    - `uxp-bridge/index.html` == UXP `index.html`: `BBF7BF2C920F40FBD130D53E1CE6A2FCE5F4A35D44B3A36F54C7D7B0755D2200`
    - `uxp-bridge/index.js` == UXP `index.js`: `C11289837BC26ACA335BB867D057E76676074CA3A86F20CB19F152303B2D9A34`
  - Post-deploy full suite (`npx vitest run`): `Test Files  42 passed (42)`, `Tests  346 passed (346)`, `Duration  7.16s` (mocked VM tests cover `uxp-bridge/index.js` `importSequences` + `createCloneTrackItemAction`; live Premiere Pro 27 verification requires restarting Premiere Pro 27 to reload `com.albert.bridge_0.1.0`).

### Round 10 Live Diagnostic & `ppro.Guid.fromString` Fix (`2026-12-05-v36`)
- **Live Premiere 27 Diagnostic (`v35`, 16:53)**: `diag={"seqGuid":"d71a3c74-3877-4897-9c25-c01d0154f16a","impSeqRes":"err:Illegal Parameter type","impFilesRes":true,"beforeSeqCount":1,"afterSeqCount":1,"newRootItems":[],"tempBinItems":[]}`.
- **Root cause verified in `Adobe Premiere Pro.exe` + UXP runtime shim (`0x26d564b8`, `0x27bd5a00+`, `0x27bd6c0b`)**:
  1. `project.importSequences(projectPath, sequenceIds)` (and `project.getSequence`) requires `ppro.Guid` instances (`ppro.Guid.fromString(uuidStr)`), throwing `Illegal Parameter type` when given plain JS strings.
  2. `Project.prototype.lockedAccess = function(e) { return Executor.scopeBackendAccess(() => { e(); }); }` discards `e()`'s return value, so `executeTransaction` results must be captured into an outer variable and awaited when thenable.
  3. `SequenceEditor.prototype.createCloneTrackItemAction(e, n, r, i, a, o)` applies `HorizontalOffset` and `VideoVerticalOffset` relative to `srcTrackItem`'s start time and track index.
- **Changes (`2026-12-05-v36`)**:
  - `uxp-bridge/index.js`: Added `toPproGuid` (`ppro.Guid.fromString`), `runLockedTransaction` (outer capture + thenable await across all bin/move/remove/clone transactions), relative `startDeltaNum = targetStartNum - srcStartNum` and `vTrackOffset = targetVIdx - srcTrackIdx` for `createCloneTrackItemAction`, `guidMode` in failure `diag=`, and `ppro.Guid` first in `project.getSequence`.
  - `src/jsx/index.ts`, `src/client/cepBridge.ts`, `tests/jsxHostApi.test.ts`, `tests/valetAndTraysHost.test.ts`: Bumped version `'2026-12-05-v36'` and added Round 10 strict VM test enforcing `ppro.Guid.fromString` (`Illegal Parameter type` on strings), void `lockedAccess`, and relative offsets.
- **Post-Deploy Verification (`2026-12-05-v36`)**:
  - `node --check uxp-bridge/index.js`: exit `0`; `ES3_NON_ASCII: 0`; `ALBERT_HOST_VERSION = '2026-12-05-v36'`.
  - `npm run deploy`: exit `0` (`16s`; `tsc --noEmit` exit `0`, `vite build` `1677` modules `1,084.66 kB` in `3.83s`, `build-jsx.mjs` OK).
  - Post-deploy SHA-256 parity (`True` across all 5 files):
    - `dist/jsx/albert-ppro.jsx` == CEP `jsx/albert-ppro.jsx`: `82ED590D1B86E62C3C3BAFBE6F07F64EB0722FD882120655D07EB464F152C785`
    - `dist/client/index.html` == CEP `client/index.html`: `462F2B48B59D8622FFC5716F3BFD31465ADDD8FD0EE753FEDBA05A0ECF217DFD`
    - `uxp-bridge/manifest.json` == UXP `manifest.json`: `BA4C0ADCF6225B1777175ED5895FC3402D2B4C45EEDC03A75B3303C93DDC7D1A`
    - `uxp-bridge/index.html` == UXP `index.html`: `BBF7BF2C920F40FBD130D53E1CE6A2FCE5F4A35D44B3A36F54C7D7B0755D2200`
    - `uxp-bridge/index.js` == UXP `index.js`: `B81359042AAAF485698441B0D49A223C017CD22164AE6FA98174C0C779D92C36`
  - Post-deploy full suite (`npx vitest run`): `Test Files  42 passed (42)`, `Tests  347 passed (347)`, `Duration  7.21s` (mocked VM tests cover strict `ppro.Guid.fromString`, `lockedAccess`, and `createCloneTrackItemAction`; live Premiere Pro 27 test awaits restarting Premiere Pro 27).

### Round 11 Hang Investigation (`AppHangB1`) & Trace Instrumentation (`2026-12-05-v37`)
- **Live Premiere 27 Failure (`v36`, 17:03:42 & 17:04:38)**: Windows Event Log recorded `Application Hang` / `AppHangB1` (`Adobe Premiere Pro.exe` `27.0.0.88`) ~26s after `heartbeat.json` (`20:04:11.732Z`). Every `ClassID` and `Version` in `adjseq-3840x2160-29.97-115b86f52e715c.prproj` (`803` lines) matched `Untitled.prproj` 100%, with zero `missing_refs`/`missing_urefs`.
- **Changes (`2026-12-05-v37`)**:
  - `uxp-bridge/index.js`: Added `writeBridgeTraceLines` flushing `trace.log` (`00_bridge_started`, `01_enter` .. `19_done`) into `%LOCALAPPDATA%\Albert\uxp-bridge\trace.log` before each Premiere UXP call so any UI hang pinpoints the exact step on NTFS.
  - `src/jsx/index.ts`, `src/client/cepBridge.ts`, `tests/jsxHostApi.test.ts`, `tests/valetAndTraysHost.test.ts`: Bumped version `'2026-12-05-v37'`.
- **Post-Deploy Verification (`2026-12-05-v37`)**:
  - `node --check uxp-bridge/index.js`: exit `0`; `ES3_NON_ASCII: 0`; `ALBERT_HOST_VERSION = '2026-12-05-v37'`.
  - `npm run deploy`: exit `0` (`15s`; `tsc --noEmit` exit `0`, `vite build` `1677` modules `1,084.66 kB` in `3.70s`, `build-jsx.mjs` OK).
  - Post-deploy SHA-256 parity (`True` across all 5 files):
    - `dist/jsx/albert-ppro.jsx` == CEP `jsx/albert-ppro.jsx`: `A0C832D93877F8BDC73FFA94CA366F5321520FE6458A594D7B5E3094A57B53E9`
    - `dist/client/index.html` == CEP `client/index.html`: `890E67F561DCA431800790A28A0101CC44045C47DACEF83EA4176E30EDF61EFB`
    - `uxp-bridge/manifest.json` == UXP `manifest.json`: `BA4C0ADCF6225B1777175ED5895FC3402D2B4C45EEDC03A75B3303C93DDC7D1A`
    - `uxp-bridge/index.html` == UXP `index.html`: `BBF7BF2C920F40FBD130D53E1CE6A2FCE5F4A35D44B3A36F54C7D7B0755D2200`
    - `uxp-bridge/index.js` == UXP `index.js`: `5DACACA21A7293E8C5C12D14FDE94586FE114F4FEEFC5F2F324F456F8A066FDA`
  - Post-deploy full suite (`npx vitest run`): `Test Files  42 passed (42)`, `Tests  347 passed (347)`, `Duration  6.81s`.
