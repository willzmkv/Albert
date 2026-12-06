# Albert — Suporte a Transições do Animation Composer, `.aegraphic` e Drag & Drop no Trays

**Date:** 2026-12-05  
**Target Platform:** Adobe Premiere Pro 27 (CEP 11 / Chromium 88 / Node.js `--mixed-context` / ExtendScript ES3)  
**Scope:** Correção completa da captura, empacotamento, reinserção, alinhamento em corte e Drag & Drop de transições multi-camada do Animation Composer (`.aegraphic` + camadas de ajuste + áudio/efeitos) pela aba **Trays** e **Valet**.  
**Status:** Approved by user (Opção 1)

---

## 1. Diagnóstico dos Problemas Atuais

Ao capturar uma transição real do Animation Composer na timeline (ex.: `Simple Shapes 1 (4004ab0a)` + `Map - Random Rotating Stripes (ae64f693)` em `G:\...\Animation Composer\Packs\Assets\`) e clicar em **Inserir** no **Trays**, ocorrem 5 falhas encadeadas:

1. **`.aegraphic` rejeitado por `seq.importMGT()`:** O Animation Composer instancia arquivos `.aegraphic` (ZIP contendo `.aep` + `_exportReport.txt`, sem `definition.json`). `insertMogrtTrayEntry` passa o caminho `.aegraphic` diretamente para `seq.importMGT(...)`, que abre caixa de importação no Premiere e falha sem inserir nada na timeline.
2. **Classificação prematura como `adjustment` puro:** Em `src/jsx/traysHost.ts` (`classifyCapturedClip`), `isAdjustmentLayerClip()` roda *antes* de `hasMgt` (`getMGTComponent()` / extensão `.aegraphic`). Clipes `.aegraphic` marcados no Premiere com `<AdjustmentLayer>true</AdjustmentLayer>` (caso de `Map - Random Rotating Stripes`) perdem `mogrtPath` e são salvos apenas como `adjustment` sintético genérico.
3. **`strictSyntheticNameHint: true` bloqueia reuso/resolução:** Em `traysHost.ts` (`resolveProjectItemForEntry`), clipes `adjustment`/`solid` usam `strictSyntheticNameHint: true` com `nameHint: entry.clipName`, mas `isExplicitAlbertSyntheticName()` em `src/jsx/hostUtils.ts` só aceita `/^Albert (Adjustment|Solid)\s+.../i`. Nomes reais (como `Map - Random Rotating Stripes (ae64f693)`) são bloqueados em `findImportedClipInBin()`, retornando `null`.
4. **Descarte de `AE.ADBE Capsule` e parâmetros string:** Em `src/jsx/effectsHost.ts`, `isIntrinsicEffectMatchName` não inclui `'AE.ADBE Capsule'`, fazendo `applyStackSpecsToMatches` tentar adicioná-lo pelo QE (onde não existe) e descartar todos os `Graphic Parameters`. Além disso, parâmetros string/JSON (`textEditValue`) ficam como `'opaque'` e são ignorados.
5. **Falha silenciosa e falta de alinhamento/DnD de transição:** `useAlbertStore.ts` (`insertTrayItem`) não reporta `warnings`/`skippedClips` quando `insertedCount === 0`, `Trays` não detecta/preserva o ponto de corte central (`transitionCutOffsetTicks`) da transição e os cards de `TraysSubView.tsx` ainda não possuem Drag & Drop via `.albertbricks`.

---

## 2. Decisões Arquiteturais e Fluxo de Dados

### 2.1 Modelo de Dados (`src/shared/types.ts`, `src/shared/traysLayout.ts`, `src/node/trayStore.ts`)
- **`TrayClipEntry`:** adiciona `isAdjustmentLayer?: boolean` para preservar simultaneamente a origem `.aegraphic`/`.mogrt` (`mogrtPath`) e o comportamento de camada de ajuste na timeline.
- **`TrayInsertOptions['alignAt']`:** adiciona `'transition-cut'` ao lado de `'playhead' | 'selection-start' | 'selection-center' | 'saved-time'`.
- **`TrayItem`:** adiciona `transitionCutOffsetTicks?: string` (distância em ticks do início do Tray até o corte/meio da transição).
- **`traysLayout.ts`:** atualiza `computeTrayAnchorTimeSec` para aceitar `nearestCutSec?` e `transitionCutOffsetSec?`, calculando `Math.max(0, anchorPointSec - cutOffsetSec)`.
- **`trayStore.ts`:** adiciona `'transition-cut'` em `VALID_ALIGN_ATS`, sanitiza/preserva `isAdjustmentLayer` em `sanitizeTrayClipEntry` e `transitionCutOffsetTicks` (clamped a `[0, totalDurationTicks]`) em `sanitizeTrayItem`.

### 2.2 Captura na Timeline (`src/jsx/traysHost.ts`)
1. **Precedência em `classifyCapturedClip`:**
   - Calcula `var isAdj = isAdjustmentLayerClip(clip, pi, rawMediaPath, combinedName);` sem dar `return` antecipado.
   - Verifica `hasMgt` (`clip.getMGTComponent() != null`, `clip.isMGT === true`, ou `/\.(mogrt|aegraphic)$/i.test(rawMediaPath)`) **antes** de retornar `'adjustment'`.
   - Se `hasMgt`: retorna `{ kind: 'mogrt', isAudio: false, mogrtPath, isAdjustmentLayer: isAdj || undefined, syntheticSpec: isAdj ? { kind: 'adjustment', width, height } : undefined }`.
   - Só retorna `{ kind: 'adjustment', syntheticSpec }` quando `!hasMgt && isAdj`.
2. **Detecção automática de `transitionCutOffsetTicks` em `buildTrayCaptureFromSequence`:**
   - Varre trilhas de vídeo não selecionadas (priorizando trilhas imediatamente abaixo de `minVideoTrack`, ou todas se `minVideoTrack <= 0`) procurando pontos de corte estritamente dentro de `(minStartTicks + eps, maxEndTicks - eps)` (`eps = 2000` ticks).
   - Prioriza cortes adjacentes reais (`|prev.end - next.start| <= 2000` ticks) sobre bordas isoladas; desempata pelo playhead (se estiver dentro do span) ou pelo ponto médio `(minStartTicks + maxEndTicks) / 2`.
   - Se não houver corte nas trilhas subjacentes: usa `playheadTicks - minStartTicks` se o playhead estiver estritamente dentro do span; caso contrário, fallback `Math.round((maxEndTicks - minStartTicks) / 2)`.
   - Quando um corte subjacente real (ou playhead interno com `hasMgt`/`isAdjustmentLayer`) for detectado e `opts.defaultInsertOptions?.alignAt` não tiver sido forçado pelo usuário, define `defaultInsertOptions.alignAt = 'transition-cut'` automaticamente.

### 2.3 Empacotamento `.aegraphic → .mogrt` e XML Sintético (`src/node/mogrtPackager.ts`, `src/node/valetPrprojBuilder.ts`)
1. **`mogrtPackager.ts` (Node):**
   - Função `ensurePackagedMogrtFromAegraphic(cacheDir, opts: { aegraphicPath, clipName?, width?, height?, frameRate?, durationSeconds? })`:
     - Gera hash determinístico SHA-256 (caminho normalizado + mtime/size + dimensões/fps/duração + `capsuleName`) em `<cacheDir>/mogrts/<slug>-<hash>.mogrt`.
     - Se já existir arquivo ZIP válido no cache, reutiliza imediatamente.
     - Lê o `.aegraphic`, extrai os controles via `parseAegraphicBuffer()` (`src/node/mogrtParser.ts`), tenta extrair dimensões/comps de `*_exportReport.txt` ou usa as dimensões/fps/duração reais do clipe/sequência ativa.
     - Monta `definition.json` compatível com `parseMogrtBuffer()` e Premiere Pro 27 (`apiVersion: '2.2'`, `authorApp: 'aefx'`, `capsuleID` UUID determinístico, `capsuleName`, `capsuleNameLocalized`, `sourceInfoLocalized.en_US` com `framesize`, `framerate.ticksperframe`, `duration`, `hasaudio: false`, `clientControls` mapeados de `MogrtControlDef`).
     - Grava atomicamente (`.tmp` + rename) o ZIP contendo `definition.json` e `project.aegraphic` (bytes originais intactos).
2. **`valetPrprojBuilder.ts` (Node):**
   - Estende `SyntheticMediaPrprojSpec` com campo opcional `aegraphicMediaPath?: string` e `isAdjustmentLayer?: boolean` para que clipes `.aegraphic` marcados como Camada de Ajuste (`isAdjustmentLayer: true`, como `Map - Random Rotating Stripes`) possam ser importados como `.prproj` sintético referenciando o `.aegraphic` (`ImplementationID = ec341e53-60c2-4d89-abfc-bdb5c0ff2e0b`, `<IsAdjustmentLayer>true</IsAdjustmentLayer>`, `<AdjustmentLayer>true</AdjustmentLayer>`) quando necessário — mantendo compatibilidade 100% com `adjustment` e `solid` existentes.
3. **Resolução na Reinserção (`traysHost.ts`, `useAlbertStore.ts`):**
   - `useAlbertStore.ts` (em `insertTrayItem` e `finishTrayBricksDrop`), antes de chamar o host JSX:
     - Para clipes `kind === 'mogrt'` cujo `mogrtPath` termina em `.aegraphic` (e `!c.isAdjustmentLayer`), gera o `.mogrt` via `ensurePackagedMogrtFromAegraphic` e preenche `packagedMogrtPathsByKey[clip.id]`.
     - Para clipes `kind === 'mogrt'` com `isAdjustmentLayer === true` (ou `adjustment`/`solid`), gera o `.prproj` sintético em `syntheticPathsByKey[clip.id]` (passando `aegraphicMediaPath` quando houver `.aegraphic`) **e** também gera fallback em `packagedMogrtPathsByKey[clip.id]` caso o `.aegraphic` precise ser inserido via `importMGT`.
   - `traysHost.ts`:
     - Em `resolveProjectItemForEntry`, altera `strictSyntheticNameHint` para `false` (alinhado com `valetToolsHost.ts`), corrigindo o lookup de itens sintéticos com nome real.
     - Em `insertMogrtTrayEntry`, usa `packagedMogrtPathsByKey[entry.id]` quando disponível (em vez do `.aegraphic` cru), aplica `fixMogrtScale(placedClip)` antes dos efeitos, e em `finalizePlacedTrayClip` ajusta `inPoint` e `outPoint` do clipe quando salvos no Tray (não apenas `end`), preservando trim interno de clipes como `Map - Random Rotating Stripes` (`inPointTicks: 8475667200`).
     - Para `entry.isAdjustmentLayer === true` com `.aegraphic`: tenta primeiro `insertProjectItemTrayEntry` via `.prproj` sintético com `aegraphicMediaPath` + `<IsAdjustmentLayer>true</IsAdjustmentLayer>`; se não resolver no projeto, faz fallback limpo para `insertMogrtTrayEntry` com `packagedMogrtPathsByKey` e registra aviso claro.

### 2.4 Preservação de `AE.ADBE Capsule` e Efeitos (`src/jsx/effectsHost.ts`)
- **`isIntrinsicEffectMatchName`:** reconhece `'AE.ADBE Capsule'` (ou trata `spec.matchName === 'AE.ADBE Capsule'` em `applyStackSpecsToMatches`) para localizar o componente já presente no clipe MGT via `findNthComponent(domClip, 'AE.ADBE Capsule', spec.displayName, 0)` (fallback `domClip.getMGTComponent()`), sem chamar `resolveQeEffect`.
- **Parâmetros string/JSON:** `readParamSnapshot` já preserva `raw.value` como `string` sob `kind: 'opaque'` (e `trayStore.ts` já persiste `value`). Em `applyCapturedParamsToComponent`, quando `comp.matchName === 'AE.ADBE Capsule'` e `typeof paramSpec.value === 'string'`, gravar `prop.setValue(paramSpec.value, true)` em vez de pular `kind === 'opaque'`, restaurando textos (`textEditValue` JSON) sem alterar `ClipEffectParamKind`.
- **Deduplicação na reinserção:** quando um clipe `.aegraphic`/`.mogrt` recém-importado já traz efeitos não-intrínsecos embutidos além dos componentes salvos em `entry.effects`, `applyComponentsToHostClip` limpa/evita duplicar `Transform (AE.ADBE Geometry2)` antes de aplicar o snapshot salvo.

### 2.5 Alinhamento no Corte (`transition-cut`), Drag & Drop `.albertbricks` no Trays e UX (`TraysSubView.tsx`, `useAlbertStore.ts`, `traysHost.ts`, `index.ts`, `cepBridge.ts`)
1. **Snapping para o corte (`alignAt: 'transition-cut'`):**
   - Helper `resolveTransitionCutAnchorTicks(seq, fallbackTicks, cutOffsetTicks, trayTotalTicks, snapRadiusTicks)`:
     - Varre `seq.videoTracks` (fallback `seq.audioTracks` se não houver vídeo) coletando bordas de clipes, priorizando cortes reais entre clipes adjacentes (`|prev.end - next.start| <= 2000` ticks).
     - Escolhe o corte mais próximo de `fallbackTicks` dentro do raio de snap (padrão `Math.max(HOST_TICKS_PER_SEC, trayTotalTicks)` no clique; `Math.max(Math.round(0.6 * HOST_TICKS_PER_SEC), Math.round(trayTotalTicks / 2))` no DnD).
     - Se não encontrar corte dentro do raio, usa `fallbackTicks` diretamente (e adiciona aviso informativo leve se em modo DnD sem corte próximo).
     - Calcula `anchorTicks = Math.max(0, Math.round(targetCutTicks - cutOffsetTicks))`.
2. **Drag & Drop na aba `Trays`:**
   - **`useAlbertStore.ts`:** adiciona `prepareTrayBricksDrag(tray)` (cria `.albertbricks` de `0.034s` com `hasVideo`/`hasAudio` derivados de `tray.clips`) e `finishTrayBricksDrop({ tray, tempBricksPath, droppedInsideAlbert })` (prepara `packagedMogrtPathsByKey` e `syntheticPathsByKey`, envia via `hostApi.dropBricksTray` com arquivo temporário se `> 32768` bytes, e sempre limpa no `finally`).
   - **`src/jsx/traysHost.ts` + `src/jsx/index.ts` + `src/client/cepBridge.ts`:** novo endpoint `dropBricksTray` (`dropBricksTrayAction`) usando `revertBricksDropAndLocateAnchor(seq)`. Se `anchor === null`, retorna `{ ok: true, dropped: false, insertedCount: 0, skippedClips: [], warnings: [] }`. Caso contrário, ancora no corte mais próximo de `anchor.dropCenterTicks` (quando `alignAt === 'transition-cut'`) ou em `anchor.dropCenterTicks` diretamente, respeitando o fluxo compartilhado de `insertTraySelectionCore`.
   - **`ALBERT_HOST_VERSION` & `EXPECTED_HOST_VERSION`:** incrementados juntos para `'2026-12-05-v26'`.
   - **`TraysSubView.tsx`:** cards com `draggable={bricksEnabled && !busy}`, `onDragStart` chamando `e.stopPropagation()` antes de setar `com.adobe.cep.dnd.file.0` e `setDragImage` (`.effects-drag-ghost`), subcontroles internos protegidos com `blockHtml5DragProps`, ícone `GripVertical` quando `bricksEnabled`, opção `<option value="transition-cut">Corte mais próximo (Transição)</option>`, badge `Corte` no card e banner `.valet-feedback.warn` com botão fechar (`X`).
3. **Feedback de Erro Real:**
   - Em `insertTrayItem` e `finishTrayBricksDrop`: se `res.insertedCount === 0` (em modo `'insert'`) ou `res.appliedClips === 0` (em modo `'apply'`), definir `traysError` com os detalhes de `res.warnings` / `res.skippedClips` (sem marcar sucesso). Se inserção parcial (`insertedCount > 0` e `warnings.length > 0`), exibir `traysWarning`.

---

## 3. Escopo de Testes e Verificação

- **Testes unitários e ES3 VM (Vitest):**
  - `tests/mogrtPackager.test.ts`: empacotamento `.aegraphic → .mogrt`, roundtrip com `parseMogrtBuffer()`, caching determinístico e extração de metadados de `_exportReport.txt`.
  - `tests/valetPrprojBuilder.test.ts`: geração de XML `.prproj` sintético com `.aegraphic` + `<IsAdjustmentLayer>true</IsAdjustmentLayer>`.
  - `tests/traysLayout.test.ts` & `tests/trayStore.test.ts`: cálculo de âncora `'transition-cut'` e persistência de `isAdjustmentLayer` / `transitionCutOffsetTicks`.
  - `tests/effectsHost.test.ts`: restauração de `AE.ADBE Capsule` sem passar por `resolveQeEffect`, parâmetros string e deduplicação de efeitos.
  - `tests/valetAndTraysHost.test.ts`: `classifyCapturedClip` com `.aegraphic` + `isAdjustmentLayer`, detecção de `transitionCutOffsetTicks`, `strictSyntheticNameHint: false`, `alignAt: 'transition-cut'`, `dropBricksTrayAction` com `revertBricksDropAndLocateAnchor`, `inPoint`/`outPoint` trim e `fixMogrtScale`.
  - `tests/useAlbertStore.test.ts`: erro visível quando `insertedCount === 0`, preparação de `packagedMogrtPathsByKey` e ciclo `prepareTrayBricksDrag` / `finishTrayBricksDrop`.
- **Verificação final:**
  - `npx vitest run`, `npm run typecheck`, `npm run build`, `npm run deploy` + checagem de hash `SHA-256` + teste real no Premiere Pro 27 com `Simple Shapes 1` e `Map - Random Rotating Stripes`.
