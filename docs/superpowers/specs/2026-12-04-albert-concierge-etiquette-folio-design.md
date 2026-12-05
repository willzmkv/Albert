# Albert — Concierge, Etiquette, Folio e Plates Design Spec

**Date:** 2026-12-04  
**Target Platform:** Adobe Premiere Pro 27 (CEP 11 / Chromium 88 / Node.js `--mixed-context` / ExtendScript ES3)  
**Status:** Approved by user

---

## 1. Goals & Naming System

Unify three pro-grade Premiere Pro workflows natively inside Albert's single-extension tiling workspace architecture, keeping Albert's dark/blue visual language (`#19191b` / `#212124` / `#3d8bff`) and portable per-project disk organization:

| Internal Codename | New Name in Albert | Workspace Integration | Purpose |
|---|---|---|---|
| PrimeSearch | **Concierge** | Spotlight overlay (`Ctrl+K` auto-focused, `Ctrl+Shift+P` commands) + shared engine in `EffectsPanel` | Instant effect/transition/preset/Plate/command search, usage decay, playhead-targeted fallback, advanced `.prfpset` parity |
| Albert Stacks | **Plates** | Renamed across `Effects`, `Effect Controls`, and **Concierge** | Combined/custom multi-effect presets; backward-compatible with existing `"Albert Stacks"` presets on disk |
| PrimeLevel | **Etiquette** | Native workspace module `'etiquette'` (`EtiquettePanel`) | True 24-bit WAV RIFF/RF64 export, 1 ms two-pass loudness DSP, safe timeline re-insertion |
| PrimeNotes | **Folio** | Native workspace module `'folio'` (`FolioPanel`) | Portable project & general Markdown notebook with interactive Premiere timecode/sequence chips, task sync, image paste/drop |

---

## 2. Architectural Decisions & Constraints

1. **Single CEP Extension (No external `.exe` helper / secondary Modeless panel):**
   - **Concierge** runs directly inside Albert (`Ctrl+K` triggers Spotlight active with immediate input focus + text selection so typing starts right away; `Ctrl+Shift+P` opens Concierge pre-filtered to `>` commands).
2. **Unified Concierge Search Scope:**
   - Searches Effects (`fx`/`afx`), Transitions (`tr`/`atr`), Premiere `.prfpset` Presets, **Plates**, and Workspace Layout/Action Commands (`> Comandos`).
   - Quick filter tabs (`Tab`/`Shift+Tab`): `Tudo`, `Efeitos`, `Transições`, `Presets & Plates`, `Áudio`, `Favoritos`, `> Comandos`.
3. **Portable Per-Project Storage:**
   - **Etiquette:** `<prprojDir>/Etiquette/<sanitizedSequenceName>/` (fallback `%LOCALAPPDATA%/Albert/Etiquette/` if project is unsaved). Imported clips placed in Premiere bin `Etiquette`.
   - **Folio:** Project notebook `<prprojDir>/Folio/<sanitizedProjectName>/` (when `.prproj` path is saved); General notebook `<MyDocuments>/Folio/Geral/`. Subfolders `<notebook>/imagens/` and `<notebook>/.lixeira/`.
4. **Compatibility & Safety:**
   - All existing `%LOCALAPPDATA%/Albert/effect-presets.json` and `config.json` files remain untouched in structure; presets with `folderPath === "Albert Stacks"` remain readable seamlessly, while newly saved custom multi-effect presets default to `folderPath: "Plates"`.
   - ExtendScript files (`src/jsx/`) strictly adhere to Premiere ES3 rules (`var`, pure ASCII strings, no arrow functions, no `let`/`const`, no `try/finally` without `catch`, no trailing commas, no `.delete`/`.default`). Both `ALBERT_HOST_VERSION` and `EXPECTED_HOST_VERSION` bump together on JSX updates.
   - Workspace UI components strictly use PointerEvents (`draggable={false}` / `blockHtml5DragProps` on interactive controls inside split panes) for CEP 11 / Chromium 88 compatibility, with zero external CDN requests in CSS/HTML.

---

## 3. Component Designs

### 3.1 Concierge & Effects / `.prfpset` Engine (`src/shared/conciergeSearch.ts`, `src/node/prfpsetParser.ts`, `src/jsx/effectsHost.ts`)

#### Search Engine (`src/shared/conciergeSearch.ts`)
- Normalization pipeline:
  1. Split camelCase and letter/digit transitions (`GaussianBlur2` → `Gaussian Blur 2`).
  2. NFD decomposition & strip combining diacritics.
  3. Lowercase + replace punctuation/separators with single spaces.
- Per-item indexed fields: `n` (normalized name), `i` (word initials), `x` (normalized metadata/folder/category/effect names), `b` (base tie-breaker).
- Scoring weights per query token (first matching tier wins):
  - `exact`: `1000`, `prefix`: `600`, `word`: `400`, `initialsPrefix`: `350`, `inner`: `200`, `initials`: `150`, `extra`: `80`, `fuzzy` (token length `>= 3` subsequence): `40`.
  - Multi-token phrase bonus: `exact: +1000`, `phrasePrefix: +220`, `phrase: +120`.
  - Length penalty: `-0.5 * item.n.length`.
  - Usage decay (`21`-day half-life): `min(250, 60 * log2(1 + count) * 0.5 ^ ((now - lastUsed) / 21d))`, plus Favorite bonus `+150` (when querying) or sorted first (`1500`) on empty query in filtered views.
- Match highlight span extraction (`highlightConciergeMatch`) mapping folded lowercase matches back to original display string indices for `<mark>` highlights.
- Incremental LRU narrowing cache (size `8`), skipping narrowing cache if prior tokens had length `2` (since fuzzy activates at length `>= 3`).

#### `.prfpset` Parser Parity (`src/node/prfpsetParser.ts`)
- Skip items with `<EffectIsShorcut>true</EffectIsShorcut>`.
- Detect `<ArbVideoComponentParam>` matching `/mask|m[aá]scara|masque|maske/i` and record `hasArbitraryData` / `maskLost` notice instead of broken opaque params.
- Read audio `<AudioComponent>` (`<ChannelType>`) and `<AudioChannelLayout>` (`channellabel` count → `channelCount`) so effects tagged per channel layout select the variant matching the target clip's audio channel mapping (`pickAudioVariants`).
- Decode 64-bit integer ARGB (`ParameterControlType === 5` or `> 2^40`) using exact decimal division by `65536` (`Math.round(v / 257)`) without IEEE-754 precision loss.
- Preserve `<Type>` anchor mode (`0: scale`, `1: in`, `2: out`), `<AnchorInPoint>`, `<AnchorOutPoint>`, keyframe curves (temporal velocities/influences + spatial tangents).

#### ExtendScript Effect Application Upgrades (`src/jsx/effectsHost.ts`)
- **Large payload bridge:** add `applyEffectPayloadFileAction(path)` when serialized payload exceeds `32768` ASCII bytes, deleting temp JSON file safely after execution.
- **Playhead-targeted fallback (`applyInstalledEffect` / `applyEffectStackPreset`):** opt-in (`usePlayheadFallback: true`) so when no clip is selected, Concierge/Effects can target clips under `seq.getPlayerPosition()` on `track.isTargeted()` tracks (`NO_TARGETED` / `NO_SELECTION` contextual reporting + preview in Concierge footer).
- **Transitions:** in `playhead` mode, apply transition to cut nearest playhead (tie → clip start); in `selection` mode, deduplicate adjacent shared cuts when `auto` is chosen.
- **Preset multi-round apply + Blend Mode Guard + Color Keyframe Probing + Adaptive Curve Baking:**
  - Group duplicate effects into sequential rounds using component snapshots + new-instance diffing (`resolveNewComponentByDiff`).
  - Guard dual `Blend Mode` / `Modo de mesclagem` params on `AE.ADBE Opacity` via exact index + comparable name equality check.
  - Reverse-probe animated colors (`setColorValue(..., false)` + `getValue()`) before enabling `setTimeVarying(true)`.
  - Trim out-of-clip keyframes while retaining 1 bounding anchor outside `[0..span]` (`visibleKeys`) when `!anchorScale`.
  - Chord-error adaptive Bezier-to-linear baking option (`curveTolerancePx: 2` / `curveToleranceFrac: 0.01`, Hold `interp=4` steps, skipping unsafe interp modes `6`/`7`), deferring `updateUI = true` to the final write step per round.
  - Expose live non-effect filter constants (`NON_EFFECTS_VIDEO`, `NON_EFFECTS_AUDIO`) to hide pseudo-effects like `Mask`/`Vector Motion`/`ARRIRAW`.

---

### 3.2 Etiquette Audio Leveler (`src/shared/etiquetteWav.ts`, `src/shared/etiquetteDsp.ts`, `src/node/etiquetteRunner.ts`, `src/jsx/etiquetteHost.ts`, `src/client/components/EtiquettePanel.tsx`)

- **WAV Engine (`etiquetteWav.ts`):**
  - Read RIFF and RF64 (`ds64`) WAV headers; iterate subchunks safely; support PCM 16/24/32-bit LE, IEEE Float 32-bit LE, and WaveFormatExtensible (`0xFFFE`, subformat GUID offset `+24`); stream chunk writer emitting 24-bit PCM LE with `4 GB` size guard.
- **DSP Engine (`etiquetteDsp.ts`):**
  - Presets & defaults (`targetDb: -18`, `peakDb: -1`, `highpassHz: 63`, `highpassQ: 0.8`, `noiseDb: -42`, `windowSec: 2`, `riseSec: 3`, `downDbPerSec: 20`, `lookaheadSec: 0.2`, `gainLimitDb: 30`, `burstAboveDb: 2`, `burstBinMs: 50`, `burstAttackMs: 10`, `burstReleaseMs: 100`).
  - Pass 1 (`1 ms` blocks): `dualMono` similarity detector (`|L - R| <= 0.0001`), 2nd-order RBJ HPF biquad, energy + active peak envelope.
  - Curve computation: gated active loudness (`35 dB` relative gate), VAD speech mask (`noiseDb`), pause compression (`ratio = 10` on quiet gaps), centered 2s smoothing window, backward lookahead + `downDbPerSec` slew, forward `riseSec` rise limiter, burst transient attenuation, 2-iteration true-peak lookahead limiter (`5 ms` lookahead, `50 ms` release) with loudness convergence pass.
  - Pass 2: linearly interpolated sample gain application + RBJ HPF + hard ceiling clip (`peakDb`).
- **Node Orchestrator (`etiquetteRunner.ts`):**
  - Resolves built-in Premiere WAV preset path (`MediaIO/systempresets/3F3F3F3F_57415645`) with fallback detection; runs render → WAV read/DSP/write → timeline placement with progress callbacks & cooperative cancel flag.
- **Host JSX (`etiquetteHost.ts`):**
  - `getEtiquetteState`: active sequence, selected clips or track inventory (`audioTracks` with target/mute/lock/clipCount).
  - `renderEtiquetteTracks`: snapshots original track mute & clip disabled state; isolates target track/clips; sets sequence In/Out bounds; exports WAV (`ENCODE_IN_TO_OUT`) via native WAV `.epr` preset; **`try / catch`** guarantees full mute/disabled/in-out restoration even on failure (plus explicit `notRestored` diagnostic if Premiere blocks a locked item).
  - `placeEtiquetteLeveled`: creates/selects destination track (`safe` mode creates adaptive track or reuses labeled `Etiquette` track, `replace`, or explicit `trackIndex`), imports processed WAVs into bin `Etiquette`, trims `[mediaStart..mediaEnd]` with `±2 ms` validation, checks collision against non-replaced clips on destination track before `overwriteClip`, and safely mutes only verified replaced source spans in `safe` mode.
- **UI (`EtiquettePanel.tsx`):**
  - Clean two-section layout in Albert styling: Scope (`Clipes selecionados` / `Por trilha`), Destination (`Nova trilha segura` / `Substituir no lugar` / `Trilha específica`), Presets (`Diálogo -18 dBFS`, `Podcast -16 dBFS`, `Narração -20 dBFS`), Target/Peak/Noise quick sliders, collapsible Advanced DSP drawer, progress bar with cancel, and result summary card (`Ganho médio`, `Pico final`, `Trechos`, button `Abrir pasta Etiquette`).

---

### 3.3 Folio Markdown & Timecode Notebook (`src/shared/folioMarkdown.ts`, `src/node/folioStore.ts`, `src/jsx/folioHost.ts`, `src/client/components/FolioPanel.tsx`)

- **Markdown Engine (`folioMarkdown.ts`):**
  - Block syntax: headings `h1`–`h6`, paragraphs `p`, bullet lists `bullet` (`-`, `*`, `+`), numbered lists `number` (`1.`, `1)`), tasks `todo` (`- [ ]`, `- [x]`), blockquotes `quote`, fenced code blocks `` ``` `` / `~~~`, horizontal rules `---`. List indentation preserved up to depth `8`, line ending CRLF/LF preserved.
  - Inline syntax: bold `**`/`__`, italic `*`/`_`, strikethrough `~~`, inline code `` `...` ``, escaped punctuation, images `![alt](src)`, Markdown/bare/angle links, and custom chips:
    - `[timecode · Seq](albertfolio:time?seq=<id>&t=<ticks>)`
    - `[Seq](albertfolio:seq?id=<id>)`
    - (Also accepts `primenotes:` scheme seamlessly when opening imported `.md` files!)
  - Round-trip verification (`serializeMarkdown`) choosing delimiter styles to guarantee parse stability, task-line toggling helper (`toggleMarkdownTaskLine`), and scanner extracting `{ tasks, links, chips }`.
- **Portable Storage (`folioStore.ts`):**
  - Project notebook `<prprojDir>/Folio/<cleanProjectName>/`, General notebook `<documentsDir>/Folio/Geral/`.
  - Assets in `imagens/img-YYYYMMDD-HHMMSS[-slug].<ext>` (local pick, dropped file bytes, `data:` URLs, `http(s)` downloads up to 25 MB via Node).
  - Reversible soft-delete to `.lixeira/` + restore.
  - Atomic temp-file write + retry backoff (`EPERM`/`EACCES`/`EBUSY`) + external edit / conflict rescue (`(versão de fora ...).md` & `(não salvo ...).md`).
  - Windows filename sanitization (invalid chars, reserved names `CON`/`PRN`/..., 80-char cap, case-only rename dance via `.renomeando` temp step).
- **Host JSX (`folioHost.ts`):**
  - `getFolioProjectState()`: detects open project path/name and active sequence `{ id, name }`.
  - `getFolioPlayhead()`: reads `seq.getPlayerPosition()`, returns formatted timeline timecode (`time.getFormatted(settings.videoFrameRate, settings.videoDisplayFormat)` with nominal FPS fallback) + `ticks` string.
  - `listFolioSequences()`: lists sequences with bin breadcrumb paths from `seq.projectItem.treePath`.
  - `goToFolioLocation({ sequenceID, name, ticks })`: resolves by `sequenceID`, falls back cleanly to unique `name` (returning `relinked: true` on match or explicit `AMBIGUOUS`/`NOT_FOUND` error), opens sequence if inactive, and jumps playhead via `seq.setPlayerPosition(String(ticks))`.
- **UI (`FolioPanel.tsx`):**
  - Collapsible & resizable drawer (`Notas` | `Tarefas` | `Links` + `Projeto` | `Geral` scope tabs + live search).
  - Toolbar: **`Tempo`** (`Ctrl+Shift+T`, inserts clickable timecode chip), **`Sequência`** (`Ctrl+Shift+Q`, opens sequence picker popover), task toggle, bullet, bold, italic, link (`Ctrl+K`), image, format menu (`H1..H3`, numbered, quote, strike, code), **`.md` raw toggle**, **`Mais` popover** (new/import/copy/Explorer/trash).
  - Custom `contenteditable` rich block editor (`onBeforeInput`/`onInput` live `# `, `- [ ] `, `- `, `1. `, `> `, `` ``` ``, `---` triggers, `Tab` indent/outdent, `200`-step undo/redo, click chip → Premiere `goTo`, context menu → update chip to current playhead / copy timecode / remove).

---

## 4. Workspace & Config Integration

- Extend `WorkspaceModuleId` in [workspaceTree.ts](file:///D:/Albert/src/client/workspace/workspaceTree.ts): `'browse' | 'edit' | 'effects' | 'controls' | 'curves' | 'etiquette' | 'folio'`.
- Update `TopBar.tsx` + `WorkspaceGroupPane.tsx` + `WorkspaceCommandBar.tsx` (now `ConciergeModal` / `WorkspaceCommandBar`) with **Etiquette** and **Folio** modules + **Concierge** button (`Ctrl+K`).
- Extend `AlbertConfig` (`src/shared/types.ts` + `src/node/configStore.ts`) with Concierge settings (`playheadFallback`, `exactCurveBaking`), usage stats (`conciergeUsage`), and Etiquette last preset/options.
- Preserve existing `%LOCALAPPDATA%/Albert/effect-presets.json` entries untouched, seamlessly renaming `"Albert Stacks"` → `"Plates"` in display and new saves.

---

## 5. Verification Strategy

1. Unit tests per new pure engine: `conciergeSearch.test.ts`, `etiquetteWav.test.ts`, `etiquetteDsp.test.ts`, `folioMarkdown.test.ts`, `folioStore.test.ts`, plus expanded `prfpsetParser.test.ts` & `configStore.test.ts`.
2. ExtendScript JSX-VM tests (against compiled ES3 `dist/jsx/albert-ppro.jsx`): `etiquetteHost.test.ts`, `folioHost.test.ts`, expanded `effectsHost.test.ts` & `jsxHostApi.test.ts` & `jsxEs3Build.test.ts`.
3. Client/Store/UI SSR tests: expanded `useAlbertStore.test.ts` + `WorkspaceShell.test.ts` + `conciergeModal.test.ts`.
4. Full build + CEP deploy + SHA-256 verification + complete `npx vitest run` pass.
