# Albert — Concierge, Etiquette, Folio & Plates Implementation Plan

> **For agentic workers:** Implementing in well-scoped modular phases. Use clean TDD/unit verification at every step, ES3 constraints on all files under `src/jsx/`, and PointerEvents-only UI interactions under `src/client/`.

**Goal:** Implement **Concierge** (unified `Ctrl+K` Spotlight + search engine + `.prfpset`/JSX enhancements), **Plates** (renaming "Albert Stacks" while preserving backward compatibility), **Etiquette** (24-bit WAV RIFF/RF64 loudness leveler + Premiere timeline export/replace), and **Folio** (portable Markdown notebook with interactive Premiere sequence/timecode chips and bidirectional checklists) cleanly inside Albert.

**Architecture:**
- **Shared Pure Engines (`src/shared/`):** `conciergeSearch.ts`, `etiquetteWav.ts`, `etiquetteDsp.ts`, `folioMarkdown.ts` (zero DOM/CEP dependencies, fast Vitest coverage).
- **Node Orchestration & Persistence (`src/node/`):** `prfpsetParser.ts` + `configStore.ts` upgrades, `etiquetteRunner.ts`, `folioStore.ts`.
- **ExtendScript ES3 Hosts (`src/jsx/`):** `etiquetteHost.ts`, `folioHost.ts`, `effectsHost.ts` upgrades, registered via `src/jsx/index.ts` (`ALBERT_HOST_VERSION` & `EXPECTED_HOST_VERSION` bumped identically to `'2026-12-04-v24'`).
- **Client UI & State (`src/client/`):** `workspaceTree.ts` + `TopBar.tsx` + `WorkspaceGroupPane.tsx` + `WorkspaceRenderer.tsx` + `useAlbertStore.ts` + `WorkspaceCommandBar.tsx` (Concierge) + `EffectsPanel.tsx` + `EffectControlsPanel.tsx` + `EtiquettePanel.tsx` + `FolioPanel.tsx` + `SettingsModal.tsx` + `theme.css`.

---

## File Map

### Create
- `src/shared/conciergeSearch.ts` + `tests/conciergeSearch.test.ts`
- `src/shared/etiquetteWav.ts` + `tests/etiquetteWav.test.ts`
- `src/shared/etiquetteDsp.ts` + `tests/etiquetteDsp.test.ts`
- `src/shared/folioMarkdown.ts` + `tests/folioMarkdown.test.ts`
- `src/node/etiquetteRunner.ts` + `tests/etiquetteRunner.test.ts`
- `src/node/folioStore.ts` + `tests/folioStore.test.ts`
- `src/jsx/etiquetteHost.ts` + `tests/etiquetteHost.test.ts`
- `src/jsx/folioHost.ts` + `tests/folioHost.test.ts`
- `src/client/components/EtiquettePanel.tsx`
- `src/client/components/FolioPanel.tsx`
- `src/client/components/FolioRichEditor.tsx`

### Modify
- `src/shared/types.ts` (Concierge usage stats/options, Plates folder label helper, Etiquette/Folio shared types, enhanced `.prfpset` channel/curve/mask fields)
- `src/node/prfpsetParser.ts` (`EffectIsShorcut` skip, `maskLost`, `AudioComponent`/`channelCount`, exact integer ARGB64 decoder, `anchorType` 0/1/2)
- `src/node/configStore.ts` (usage recording + decay, Concierge prefs `playheadFallback`/`exactCurveBaking`, Plates read/save compatibility, Etiquette prefs)
- `src/jsx/effectsHost.ts` (large-payload file apply, playhead-targeted fallback, multi-round preset application + `Blend Mode` guard + reverse color key probing + adaptive chord-error curve baking + `pickAudioVariants` + `NON_EFFECTS_VIDEO`/`AUDIO` filter list)
- `src/jsx/index.ts` & `src/client/cepBridge.ts` (expose Etiquette/Folio/large-payload methods, bump version `'2026-12-04-v24'`)
- `src/client/workspace/workspaceTree.ts` & `src/client/workspace/workspaceCommands.ts` (add `'etiquette'` & `'folio'` modules + workspace presets)
- `src/client/state/useAlbertStore.ts` (Concierge search/usage/apply, Plates rename + legacy compat, Etiquette & Folio state & actions)
- `src/client/components/TopBar.tsx`, `WorkspaceGroupPane.tsx`, `WorkspaceRenderer.tsx`
- `src/client/components/WorkspaceCommandBar.tsx` (evolved into unified **Concierge** `Ctrl+K` Spotlight + `Ctrl+Shift+P` commands)
- `src/client/components/EffectsPanel.tsx` & `EffectControlsPanel.tsx` & `SettingsModal.tsx`
- `src/client/styles/theme.css`

---

## Tasks

### Task 1: Shared Types, Plates Naming Helpers & ConfigStore Upgrades (`shared/types.ts`, `node/configStore.ts`, `node/prfpsetParser.ts`)
- Add shared interfaces for:
  - `ConciergeUsageEntry` (`count`, `lastUsedMs`), `ConciergeFilterMode` (`'all' | 'fx' | 'tr' | 'pre' | 'audio' | 'fav' | 'cmd'`), config fields `conciergePlayheadFallback?: boolean` (default `true`), `conciergeExactCurve?: boolean` (default `false`), `conciergeUsage?: Record<string, ConciergeUsageEntry>`.
  - `EtiquetteParams`, `EtiquetteScope`, `EtiquetteDestMode`, `EtiquetteMergeMode`, `EtiquetteStateInfo`, `EtiquetteTrackInfo`, `EtiquetteRunResult`, `EtiquetteProgressInfo`.
  - `FolioNoteSummary`, `FolioNoteDocument`, `FolioTaskItem`, `FolioLinkItem`, `FolioSequenceInfo`, `FolioPlayheadInfo`, `FolioProjectState`.
  - `.prfpset` component metadata extensions (`channelType`, `channelCount`, `maskLostEffects`, exact ARGB64 color conversion).
- Add constant `PLATES_FOLDER_NAME = 'Plates'` & `isPlatesFolder(path)` accepting both `'Plates'` and legacy `'Albert Stacks'`.
- Update `ConfigStore`: record/update `conciergeUsage`, support saving/deleting presets seamlessly across `'Plates'` and `'Albert Stacks'`.
- Upgrade `prfpsetParser.ts`: skip `EffectIsShorcut === "true"`, capture `maskLost`, capture `channelCount`/`channelType` on `AudioFilterComponent`, parse integer ARGB64 color string accurately, expose `anchorType` (`0` scale / `1` in / `2` out).
- Verify: `tests/prfpsetParser.test.ts`, `tests/configStore.test.ts`, `tests/sharedTypes.test.ts` pass.

### Task 2: Concierge Search Engine (`src/shared/conciergeSearch.ts` + `tests/conciergeSearch.test.ts`)
- Implement `normalizeConciergeText`, `splitCamelCaseAndDigits`, `indexConciergeFields`, `tokenizeConciergeQuery`, `scoreConciergeItem`, `usageBonus21DayHalfLife`, `highlightConciergeMatch`, and `createConciergeSearcher` with per-filter caching and 8-entry LRU incremental narrowing (guarding length-2 tokens before fuzzy length-3 expansion).
- Write thorough unit tests covering camelCase (`GaussianBlur2`), accents (`Transformação`), initials (`gb` -> `Gaussian Blur`), fuzzy (`gblur`), 21-day decay math, empty-query browse vs `all`, highlights `[start, end]`, and incremental narrowing cache.

### Task 3: Etiquette WAV Parser/Writer & Loudness DSP (`src/shared/etiquetteWav.ts`, `src/shared/etiquetteDsp.ts` + tests)
- Implement `readWavInfo`, `forEachWavChunk`, `createWavWriter` (RIFF + RF64 `ds64` + PCM 16/24/32 + IEEE Float32 + `0xFFFE` extensible, writing 24-bit PCM LE with 4GB guard).
- Implement `ETIQUETTE_DEFAULTS`, `ETIQUETTE_PRESETS` (`Alto -16`, `Padrão -18`, `Baixo -20`, `Broadcast -23`), `Peak` presets (`-1`, `-2`, `-3`), `HighPassFilter` (RBJ 2nd-order biquad), `EtiquetteAnalyzer` (1 ms blocks, `dualMono` detector), `planEtiquetteCurve` (gated loudness, VAD `noiseDb`, pause compression, 2s window, lookahead, down/up slew, burst attenuator, 2-iteration true-peak limiter + convergence), and `EtiquetteApplier` (interpolated sample gain + ceiling clip).
- Write tests synthesizing multi-dynamic WAV buffers (sine bursts + quiet speech + silence gaps + dual-mono stereo) verifying round-trip WAV RIFF/RF64 + loudness convergence to target `-18 dB` and ceiling `<= -1 dB` + burst control.

### Task 4: Folio Markdown Engine (`src/shared/folioMarkdown.ts` + `tests/folioMarkdown.test.ts`)
- Implement block parser/serializer (`p`, `h1`–`h6`, `bullet`, `number`, `todo`, `quote`, `code`, `hr`) with indent stack up to 8 and CRLF/LF tracking.
- Implement inline parser/serializer with escapes, code spans, `**`/`__`/`*`/`_`/`~~`, Markdown/bare/angle links, images, and Premiere chips (`albertfolio:time?seq=...&t=...` and `albertfolio:seq?id=...`, plus legacy read compatibility for `primenotes:`).
- Implement `scanMarkdownDocument` (tasks, links, chip refs), `toggleMarkdownTaskLine`, and `formatTicksCompact`.
- Verify round-trip fidelity across nested lists, ticks/checkboxes, code fences containing backticks, and chips with parentheses in sequence names.

### Task 5: ExtendScript ES3 Hosts (`src/jsx/etiquetteHost.ts`, `src/jsx/folioHost.ts`, `src/jsx/effectsHost.ts`, `src/jsx/index.ts`, `src/client/cepBridge.ts` + JSX-VM tests)
- Build `etiquetteHost.ts`: `getEtiquetteStateAction`, `renderEtiquetteTracksAction` (with `try/catch` mute/disabled/in-out restore & `notRestored` reporting), `placeEtiquetteLeveledAction` (adaptive safe track / replace / specific track, `Etiquette` bin import, `±2 ms` trim check, foreign clip collision prevention, safe source muting on verified spans).
- Build `folioHost.ts`: `getFolioProjectStateAction`, `getFolioPlayheadAction` (`getFormatted` + fallback), `listFolioSequencesAction` (with `binPath`), `goToFolioLocationAction` (`ID` match -> unique `name` relink -> `AMBIGUOUS`/`NOT_FOUND` -> activate + `setPlayerPosition`).
- Enhance `effectsHost.ts`:
  - `NON_EFFECTS_VIDEO` & `NON_EFFECTS_AUDIO` filter helpers.
  - `applyEffectPayloadFileAction` for >32KB payloads via temp JSON file.
  - `findTargetClipsWithPlayheadFallback` (`usePlayheadFallback` when selection empty -> targeted tracks at playhead, `NO_SELECTION` / `NO_TARGETED`).
  - `pickAudioVariants` channel-count matcher for stacked `.prfpset` audio presets.
  - Blend Mode guard (`AE.ADBE Opacity`), reverse color-keyframe probing (`setColorValue(..., false)` + `getValue()`), multi-round preset apply (`resolveNewComponentByDiff`), adaptive chord-error curve baking (`curveTolerancePx` / `curveToleranceFrac`), and single final `updateUI = true` batching.
- Bump `ALBERT_HOST_VERSION` & `EXPECTED_HOST_VERSION` to `'2026-12-04-v24'`, add VM tests `tests/etiquetteHost.test.ts` + `tests/folioHost.test.ts` + expanded `tests/effectsHost.test.ts` + `tests/jsxEs3Build.test.ts`.

### Task 6: Node Orchestrators (`src/node/etiquetteRunner.ts`, `src/node/folioStore.ts` + tests)
- `etiquetteRunner.ts`: resolve Premiere WAV `.epr` preset, compute portable output folder `<prprojDir>/Etiquette/<seqName>/` (fallback `%LOCALAPPDATA%/Albert/Etiquette/<seqName>/`), stream WAV through `EtiquetteDsp` with chunk progress callbacks and cancellation support, clean temp render WAVs cleanly.
- `folioStore.ts`: portable project dir `<prprojDir>/Folio/<projectName>/` & general dir `<MyDocuments>/Folio/Geral/`, atomic writes with Windows `EPERM`/`EACCES`/`EBUSY` retries, `.lixeira/` move/restore, `imagens/` asset copying + base64/remote image saving, conflict backup naming, scan cache, and `toggleTaskInFile`.
- Write unit tests `tests/etiquetteRunner.test.ts` & `tests/folioStore.test.ts` verifying portable path logic, atomic write/rename, task toggling, image saving, and WAV leveling end-to-end.

### Task 7: Store, Concierge Spotlight, EtiquettePanel, FolioPanel, Plates & Workspace UI (`src/client/`)
- Update `workspaceTree.ts` & `workspaceCommands.ts`: register `'etiquette'` (`Etiquette`) and `'folio'` (`Folio`), add workspace presets & commands.
- Update `useAlbertStore.ts`:
  - **Concierge & Plates:** catalog+preset+Plate+command unified search, usage tracking (`recordConciergeUse`), `playheadFallback` / `exactCurve` config setters, `>32KB` temp JSON payload offload, rename `"Albert Stacks"` save default to `"Plates"`, expose `applyConciergeResult`.
  - **Etiquette:** host state poll/refresh, `runEtiquetteLeveling` pipeline with live progress (`Analisando` / `Aplicando` / `Renderizando` / `Aplicando na timeline`), cancel token, result stats & `openEtiquetteFolder`.
  - **Folio:** notebook load/switch (`project` vs `general`), note CRUD/rename/trash/restore, `toggleTask`, `insertTimeChip`, `listSequences`, `jumpToChip`, image save/import/open, external edit polling.
- Build UI components strictly using Albert's CSS system & PointerEvents:
  - `WorkspaceCommandBar.tsx` -> **Concierge**: active-on-open autofocus (`Ctrl+K`), filter pills (`Tudo`, `Efeitos`, `Transições`, `Presets & Plates`, `Áudio`, `Favoritos`, `> Comandos`), `<mark>` highlights, `Alt+1..9` hints, star toggle (`Ctrl+D`), `Enter`/`Shift+Enter`, real-time target context badge (`N clipes` vs `Sob a agulha nas trilhas alvo`).
  - `EffectsPanel.tsx` & `EffectControlsPanel.tsx`: integrate `conciergeSearch` engine into Effects/Presets search, update labels `"Albert Stacks"` → `"Plates"`, show `maskLost` hint pill when applicable, toggle `"Sob a agulha s/ seleção"` / `"Curva exata"` in `SettingsModal.tsx`.
  - `EtiquettePanel.tsx`: scope switcher (`Por trilha` / `Selecionados`), track/selection picker, destination picker (`Nova trilha segura` / `Substituir` / `Trilha específica`), target `-16/-18/-20/-23 dB` & peak `-1/-2/-3 dB` selectors, separate/merge option, expandable Advanced DSP panel, live progress bar + Cancel, result metrics & open folder button.
  - `FolioPanel.tsx` & `FolioRichEditor.tsx`: collapsible drawer (`Notas`, `Tarefas`, `Links` + `Projeto`/`Geral` tabs + debounced search), formatting toolbar (`Tempo`, `Sequência`, checklist, bullet, bold/italic/link/image/format/raw `.md`/`Mais`), interactive `contenteditable` editor with Markdown input rules, `Tab` indent, click/context menu on timecode/sequence chips, toast with `"Desfazer"` on trash.
- Update `TopBar.tsx`, `WorkspaceGroupPane.tsx`, `WorkspaceRenderer.tsx`, `theme.css`.

### Task 8: Full Build, Verification & CEP Deployment
- Update/add React SSR & integration tests (`tests/conciergeModal.test.ts`, `tests/WorkspaceShell.test.ts`, `tests/useAlbertStore.test.ts`, `tests/jsxHostApi.test.ts`).
- Run `npm run build` (`tsc --noEmit` + Vite + ES3 JSX build).
- Run `npm run deploy` and verify identical SHA-256 hash between `dist/jsx/albert-ppro.jsx` and `%APPDATA%\Adobe\CEP\extensions\com.albert.premiere\jsx\albert-ppro.jsx`.
- Run full `npx vitest run` after final build and confirm 100% green suite.
