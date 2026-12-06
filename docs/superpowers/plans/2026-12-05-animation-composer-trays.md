# Albert — Transições Animation Composer, `.aegraphic` e Drag & Drop no Trays (Implementation Plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Corrigir captura e reinserção de transições multi-camada do Animation Composer (arquivos `.aegraphic`, inclusive `.aegraphic` com `AdjustmentLayer=true`), preservar `AE.ADBE Capsule` + `Transform`, detectar e alinhar pelo ponto de corte (`transition-cut`), adicionar Drag & Drop via `.albertbricks` nos cards do **Trays** e exibir erros reais na UI.

**Architecture:**
- **Wave 1 (Shared Contracts — Coordenator):** Atualiza `src/shared/types.ts` e `src/shared/traysLayout.ts` (com testes em `tests/traysLayout.test.ts`), travando todas as interfaces antes do fan-out paralelo.
- **Wave 2 (3 Workstreams Paralelos e Disjuntos):**
  - **Agente 007 (`maquina-2-agente-007`):** `src/node/mogrtPackager.ts`, `src/node/valetPrprojBuilder.ts`, `src/jsx/effectsHost.ts` e seus testes (`tests/mogrtPackager.test.ts`, `tests/valetPrprojBuilder.test.ts`, `tests/effectsHost.test.ts`).
  - **Agente 47 (`maquina-3-agente-47`):** `src/node/trayStore.ts`, `src/jsx/traysHost.ts`, `src/jsx/index.ts`, `src/client/cepBridge.ts` e seus testes (`tests/trayStore.test.ts`, `tests/valetAndTraysHost.test.ts`).
  - **Agente X (`maquina-4-agente-x`):** `src/client/state/useAlbertStore.ts`, `src/client/components/TraysSubView.tsx`, `src/client/styles/theme.css` e `tests/useAlbertStore.test.ts`.
- **Wave 3 (Integração, Build & Deploy — Coordenator):** Executa suíte completa Vitest, `npm run build`, `npm run deploy`, checagem SHA-256 e revisão final do diff.

**Tech Stack:** TypeScript 5.7, React 18, Zustand 5, JSZip, Node.js (`crypto`, `fs`, `path`, `zlib`), Vitest 2.1, Adobe CEP 11 (ExtendScript ES3).

---

## File Map

### Create
- `src/node/mogrtPackager.ts`
- `tests/mogrtPackager.test.ts`

### Modify
- `src/shared/types.ts`
- `src/shared/traysLayout.ts`
- `tests/traysLayout.test.ts`
- `src/node/valetPrprojBuilder.ts`
- `tests/valetPrprojBuilder.test.ts`
- `src/node/trayStore.ts`
- `tests/trayStore.test.ts`
- `src/jsx/effectsHost.ts`
- `tests/effectsHost.test.ts`
- `src/jsx/traysHost.ts`
- `src/jsx/index.ts`
- `src/client/cepBridge.ts`
- `tests/valetAndTraysHost.test.ts`
- `src/client/state/useAlbertStore.ts`
- `src/client/components/TraysSubView.tsx`
- `src/client/styles/theme.css`
- `tests/useAlbertStore.test.ts`

---

## Wave 1 — Shared Types & Layout Contracts (Coordenator)

### Task 1: Shared Types & `traysLayout.ts` (`'transition-cut'`, `isAdjustmentLayer`, `transitionCutOffsetTicks`)

**Files:**
- Modify: `src/shared/types.ts:740-786`
- Modify: `src/shared/traysLayout.ts:175-213`
- Test: `tests/traysLayout.test.ts`

- [ ] **Step 1: Escrever testes que falham em `tests/traysLayout.test.ts`**

Adicionar casos cobrindo `computeTrayAnchorTimeSec('transition-cut', ...)` com `nearestCutSec` e `transitionCutOffsetSec` (incluindo fallback para `playheadSec` quando não há corte e clamp `>= 0`).

- [ ] **Step 2: Rodar o teste para confirmar falha**

Run: `npx vitest run tests/traysLayout.test.ts`
Expected: FAIL porque `'transition-cut'` / `nearestCutSec` / `transitionCutOffsetSec` ainda não existem.

- [ ] **Step 3: Atualizar `src/shared/types.ts` e `src/shared/traysLayout.ts`**

Em `src/shared/types.ts`:
- Em `TrayClipEntry`: adicionar `isAdjustmentLayer?: boolean;`.
- Em `TrayInsertOptions['alignAt']`: adicionar `'transition-cut'` (`'playhead' | 'selection-start' | 'selection-center' | 'saved-time' | 'transition-cut'`).
- Em `TrayItem`: adicionar `transitionCutOffsetTicks?: string;`.

Em `src/shared/traysLayout.ts`:
- Estender o parâmetro `ctx` de `computeTrayAnchorTimeSec` com `nearestCutSec?: number; transitionCutOffsetSec?: number;`:
```ts
    case 'transition-cut': {
      const hasCut = typeof ctx.nearestCutSec === 'number' && Number.isFinite(ctx.nearestCutSec);
      const cutOffset =
        typeof ctx.transitionCutOffsetSec === 'number' && Number.isFinite(ctx.transitionCutOffsetSec)
          ? Math.max(0, ctx.transitionCutOffsetSec)
          : 0;
      raw = (hasCut ? ctx.nearestCutSec! : playhead) - cutOffset;
      break;
    }
```

- [ ] **Step 4: Rodar `npx vitest run tests/traysLayout.test.ts`**

Expected: PASS.

- [ ] **Step 5: Commit da Wave 1**

```powershell
git add src/shared/types.ts src/shared/traysLayout.ts tests/traysLayout.test.ts
git commit -m "feat(shared): add transition-cut align mode and isAdjustmentLayer tray fields"
```

---

## Wave 2 — Execução Paralela nos 3 Agentes (Arquivos Disjuntos)

### Task 2 (Agente 007): Empacotamento `.aegraphic → .mogrt` (`mogrtPackager.ts`)

**Files:**
- Create: `src/node/mogrtPackager.ts`
- Test: `tests/mogrtPackager.test.ts`

- [ ] **Step 1: Escrever teste unitário em `tests/mogrtPackager.test.ts`**

Criar um `.aegraphic` sintético em memória com JSZip contendo um `.aep` mínimo (usando o mesmo builder binário de `tests/mogrtParser.test.ts` ou fixture controlada com `CCtl`) + `_exportReport.txt` contendo `Collected comps:` / metadata; chamar `ensurePackagedMogrtFromAegraphic(cacheDir, { aegraphicPath, width: 3840, height: 2160, frameRate: 29.97, durationSeconds: 0.5005, clipName: 'Simple Shapes 1 (4004ab0a)' })`, abrir o `.mogrt` gerado com `parseMogrtFile()` (`src/node/mogrtParser.ts`), verificar:
  - `definition.json` e `project.aegraphic` existem no ZIP;
  - `project.aegraphic` é idêntico byte-a-byte ao `.aegraphic` original;
  - `width === 3840`, `height === 2160`, `frameRate` compatível (~29.97), `durationSeconds` preservado, `capsuleName` e `controls` preenchidos;
  - Segunda chamada retorna o mesmo caminho em cache sem regravar se arquivo já existe e é válido.

- [ ] **Step 2: Rodar `npx vitest run tests/mogrtPackager.test.ts`**

Expected: FAIL (módulo `mogrtPackager.ts` não existe).

- [ ] **Step 3: Implementar `src/node/mogrtPackager.ts`**

Exportar `ensurePackagedMogrtFromAegraphic(cacheDir: string, opts: PackageAegraphicOptions): Promise<string>`:
- Valida `cacheDir` e `fs.existsSync(opts.aegraphicPath)`.
- Lê o `.aegraphic`, chama `parseAegraphicBuffer(buf, opts.aegraphicPath)` para extrair `controls`, `capsuleId`, `capsuleName`.
- Tenta extrair o primeiro nome sob `Collected comps:` em `*_exportReport.txt` dentro do ZIP como fallback de `capsuleName` (preferindo `opts.clipName` / nome do arquivo).
- Calcula `ticksPerFrame = Math.round(254016000000 / frameRate)` e `duration = { scale: 254016000000, value: Math.max(1, Math.round(durationSeconds * 254016000000)) }`.
- Converte `MogrtControlDef[]` para `clientControls` compatível com `parseMogrtBuffer`:
  - `Group (10)`: `children`
  - `Text (6)`: `value: { strDB: [{ localeString: 'en_US', str }] }` + `fonteditinfo`
  - `Slider (2) / Angle (3)`: `value`, `min`, `max`
  - `Checkbox (1)`: `value: boolean`
  - `Color (4)`: `value: [r, g, b, 1]`
  - `Dropdown (13)`: `menucontent` (`strDB`) + `value: number`
  - `Point2D (5) / Point2DExt (9)`: `value: [x, y]`
  - `Comment (8)`: `value: { strDB: [...] }`
- Gera UUID v4 determinístico via SHA-256 caso `capsuleId` esteja vazio.
- Grava ZIP (`definition.json` + `project.aegraphic`) em `<cacheDir>/mogrts/<slug>-<hash>.mogrt` via escrita atômica (`.tmp` + rename com retry).

- [ ] **Step 4: Rodar `npx vitest run tests/mogrtPackager.test.ts`**

Expected: PASS.

---

### Task 3 (Agente 007): Suporte a `.aegraphic` + `IsAdjustmentLayer` em `valetPrprojBuilder.ts`

**Files:**
- Modify: `src/node/valetPrprojBuilder.ts:31-53,160-325,386-450`
- Test: `tests/valetPrprojBuilder.test.ts`

- [ ] **Step 1: Escrever teste em `tests/valetPrprojBuilder.test.ts`**

Testar `buildSyntheticMediaPrprojXml` e `ensureSyntheticMediaPrprojFile` quando `aegraphicMediaPath` é fornecido junto com `kind: 'adjustment'`:
- `<IsAdjustmentLayer>true</IsAdjustmentLayer>` presente no `<MasterClip>`;
- `<AdjustmentLayer>true</AdjustmentLayer>` presente no `<VideoClip>`;
- `<FilePath>` e `<ActualMediaFilePath>` apontam para `aegraphicMediaPath` escapado em XML;
- `<ImplementationID>ec341e53-60c2-4d89-abfc-bdb5c0ff2e0b</ImplementationID>` (importer nativo `aegraphic` do Premiere);
- Hash/nome de arquivo de cache inclui `aegraphicMediaPath` para não colidir com Adjustment Layer preto genérico.

- [ ] **Step 2: Rodar `npx vitest run tests/valetPrprojBuilder.test.ts`**

Expected: FAIL.

- [ ] **Step 3: Implementar em `src/node/valetPrprojBuilder.ts`**

Estender `SyntheticMediaPrprojSpec` com `aegraphicMediaPath?: string`.
Quando `aegraphicMediaPath` não estiver vazio:
- Usar `AEGRAPHIC_IMPLEMENTATION_ID = 'ec341e53-60c2-4d89-abfc-bdb5c0ff2e0b'` e `<FilePath>${escapeXml(aePath)}</FilePath>` / `<ActualMediaFilePath>${escapeXml(aePath)}</ActualMediaFilePath>`, sem `<Infinite>true</Infinite>` (ou mantendo apenas para sintéticos `1112293707`/`1129270354`).
- Incluir `<AdjustmentLayer>true</AdjustmentLayer>` dentro de `<VideoClip>` quando `norm.kind === 'adjustment'` e `aegraphicMediaPath` estiver presente (além de `<IsAdjustmentLayer>true</IsAdjustmentLayer>` no `<MasterClip>`).
- Incluir `aegraphicMediaPath` no `seedBase` e no hash do `buildCacheFileName`.

- [ ] **Step 4: Rodar `npx vitest run tests/valetPrprojBuilder.test.ts`**

Expected: PASS.

---

### Task 4 (Agente 007): Preservar `AE.ADBE Capsule`, Parâmetros String e Deduplicação em `effectsHost.ts`

**Files:**
- Modify: `src/jsx/effectsHost.ts:91-101,3920-3980,4294-4404`
- Test: `tests/effectsHost.test.ts`

- [ ] **Step 1: Escrever teste ES3 VM em `tests/effectsHost.test.ts`**

Adicionar caso testando `applyComponentsToHostClip`:
- Clipe já possui `AE.ADBE Capsule` (`Graphic Parameters`) com um slider `Randomize` e um parâmetro string (`kind: 'opaque'`, `value: '{"textEditValue":"Teste"}'`), além de `AE.ADBE Geometry2` (`Transform`).
- `applyComponentsToHostClip` NÃO chama `qe.project.getVideoEffectByName('AE.ADBE Capsule')` nem adiciona `AE.ADBE Capsule` a `skippedComponents`.
- Atualiza `Randomize` e o parâmetro string (`prop.setValue('{"textEditValue":"Teste"}', true)`).
- Se o clipe importado já contiver `AE.ADBE Geometry2` nativo antes de aplicar `entry.effects`, reutiliza ou evita duplicar `Transform`.

- [ ] **Step 2: Rodar `npx vitest run tests/effectsHost.test.ts`**

Expected: FAIL.

- [ ] **Step 3: Implementar em `src/jsx/effectsHost.ts` (estrito ES3)**

1. Criar helper `isBuiltInHostComponentMatchName(matchName: string): boolean` retornando `isIntrinsicEffectMatchName(matchName) || String(matchName || '') === 'AE.ADBE Capsule'`.
2. Em `applyStackSpecsToMatches` (linha ~4296): usar `isBuiltInHostComponentMatchName(spec.matchName)`. Quando `spec.matchName === 'AE.ADBE Capsule'`, tentar `findNthComponent(domClip, spec.matchName, spec.displayName, 0)` e fallback `typeof domClip.getMGTComponent === 'function' ? domClip.getMGTComponent() : null`.
3. Em `reorderClipEffectsAction` (linhas ~4135, 4154) e `removeClipEffectAction` (linha ~3052): preservar `'AE.ADBE Capsule'` usando `isBuiltInHostComponentMatchName(...)` para nunca remover o componente MGT ao reordenar efeitos.
4. Em `applyCapturedParamsToComponent` (linha ~3921): permitir parâmetros `paramSpec.kind === 'opaque'` quando `spec.matchName === 'AE.ADBE Capsule' && typeof paramSpec.value === 'string' && paramSpec.value !== ''`, aplicando `prop.setValue(paramSpec.value, true)` quando estático.
5. Em `applyComponentsToHostClip` / `applyStackSpecsToMatches`: quando `specs` for aplicado sobre um clipe que já veio com ocorrências de efeito não-built-in (ex.: `AE.ADBE Geometry2`), contar ocorrências existentes vs necessárias por `(matchName, displayName)` (ou reutilizar a n-ésima ocorrência já presente no clipe quando `existingCount > occ`) para não duplicar `Transform` sem necessidade.

- [ ] **Step 4: Rodar `npx vitest run tests/effectsHost.test.ts`**

Expected: PASS.

---

### Task 5 (Agente 47): Persistência `trayStore.ts` (`'transition-cut'`, `isAdjustmentLayer`, `transitionCutOffsetTicks`)

**Files:**
- Modify: `src/node/trayStore.ts:47-52,317-349,536-549`
- Test: `tests/trayStore.test.ts`

- [ ] **Step 1: Escrever teste em `tests/trayStore.test.ts`**

Verificar roundtrip de `upsertTrayItem` / `listProfiles` / `importTrayProfileJson`:
- `isAdjustmentLayer: true` preservado em `TrayClipEntry` com `kind: 'mogrt'`;
- `defaultInsertOptions.alignAt = 'transition-cut'` aceito sem reverter para `'playhead'`;
- `transitionCutOffsetTicks` sanitizado e limitado (`<= totalDurationTicks`), mantendo compatibilidade com Trays antigos sem o campo.

- [ ] **Step 2: Rodar `npx vitest run tests/trayStore.test.ts`**

Expected: FAIL.

- [ ] **Step 3: Atualizar `src/node/trayStore.ts`**

- Incluir `'transition-cut'` em `VALID_ALIGN_ATS`.
- Em `sanitizeTrayClipEntry`: preservar `if (typeof raw.isAdjustmentLayer === 'boolean') out.isAdjustmentLayer = raw.isAdjustmentLayer;`.
- Em `sanitizeTrayItem`: sanitizar `raw.transitionCutOffsetTicks` com `sanitizeTicksString`, aplicando clamp `[0n, BigInt(totalDurationTicks)]` quando informado.

- [ ] **Step 4: Rodar `npx vitest run tests/trayStore.test.ts`**

Expected: PASS.

---

### Task 6 (Agente 47): Host `traysHost.ts`, Endpoint `dropBricksTray`, `index.ts` & `cepBridge.ts` (`v26`)

**Files:**
- Modify: `src/jsx/traysHost.ts`
- Modify: `src/jsx/index.ts:57-60,117,306-315`
- Modify: `src/client/cepBridge.ts:66,93-125,811-857`
- Test: `tests/valetAndTraysHost.test.ts`

- [ ] **Step 1: Escrever testes em `tests/valetAndTraysHost.test.ts`**

Adicionar testes rodando contra `dist/jsx/albert-ppro.jsx` no `vm.runInNewContext`:
1. `captureTraySelectionAction` com 2 clipes do Animation Composer (`Simple Shapes 1` + `Map - Random Rotating Stripes` tendo `getMGTComponent()` + `isAdjustmentLayer() === true` + `.aegraphic`) sobre dois clipes adjacentes em `V1` com corte no meio:
   - `Map` é capturado com `kind: 'mogrt'`, `mogrtPath` `.aegraphic` preservado e `isAdjustmentLayer: true`;
   - `transitionCutOffsetTicks` é detectado igual à distância até o corte em `V1`;
   - `defaultInsertOptions.alignAt` vira `'transition-cut'`.
2. `insertTraySelectionAction` com:
   - `packagedMogrtPathsByKey` para `.aegraphic` normal → passa o `.mogrt` em cache para `seq.importMGT(...)`, chama `fixMogrtScale`, e ajusta `placedClip.inPoint`/`outPoint`/`end`;
   - `syntheticPathsByKey` com `isAdjustmentLayer: true` e `strictSyntheticNameHint: false` → localiza item no bin mesmo com nome real (`Map - Random Rotating Stripes (ae64f693)`);
   - `alignAt: 'transition-cut'` → posiciona `targetStartTicks` relativo ao corte mais próximo do playhead (`targetCutTicks - cutOffsetTicks`), com fallback seguro ao playhead se nenhum corte estiver dentro do raio de snap.
3. `dropBricksTrayAction` → chama `revertBricksDropAndLocateAnchor(seq)`:
   - retorna `{ ok: true, dropped: false, insertedCount: 0, ... }` quando não há `.albertbricks`;
   - quando há drop perto de um corte, faz snap no corte mais próximo e insere os clipes alinhados por `transitionCutOffsetTicks` (ou no `dropCenterTicks` se `alignAt !== 'transition-cut'` / sem corte próximo).

- [ ] **Step 2: Rodar `npx vitest run tests/valetAndTraysHost.test.ts`**

Expected: FAIL.

- [ ] **Step 3: Implementar alterações em `src/jsx/traysHost.ts`, `src/jsx/index.ts` e `src/client/cepBridge.ts`**

Em `src/jsx/traysHost.ts` (estrito ES3):
1. Importar `revertBricksDropAndLocateAnchor` de `./importer` e `HOST_TICKS_PER_SEC` já importado de `./hostUtils`.
2. `classifyCapturedClip`: avaliar `isAdj` sem retorno antecipado; checar `hasMgt` (ampliando regex para `/\.(mogrt|aegraphic)$/i`) antes de retornar `'adjustment'`; preservar `isAdjustmentLayer: true` e `syntheticSpec` opcional quando `hasMgt && isAdj`.
3. `detectTransitionCutOffsetTicks(seq, deduped, minStartTicks, maxEndTicks, minVideoTrack)`: detectar corte interno prioritário (`|prev.end - next.start| <= 2000`), senão playhead interno, senão metade do span; em `buildTrayCaptureFromSequence`, preencher `transitionCutOffsetTicks` e ajustar `defaultInsertOptions.alignAt = 'transition-cut'` quando um corte real ou playhead interno for detectado (e `opts.defaultInsertOptions?.alignAt` não tiver sido explicitamente informado).
4. `sanitizeTrayOptionsObj`: aceitar `'transition-cut'`.
5. `resolveProjectItemForEntry`: usar `strictSyntheticNameHint: false` em `adjustment`/`solid`.
6. `insertTraySelectionCore(opts, forcedAnchorTicks?, isDropContext?)`:
   - Suportar `packagedMogrtPathsByKey?: Record<string, string>` (além de `syntheticPathsByKey`).
   - Em `alignAt === 'transition-cut'`, usar `resolveTransitionCutAnchorTicks(seq, baseRefTicks, cutOffsetTicks, trayTotalTicks, snapRadiusTicks)`.
   - Em `insertMogrtTrayEntry`: usar `packagedMogrtPathsByKey[entry.id]` quando presente; se `entry.mogrtPath` terminar em `.aegraphic` sem `.mogrt` empacotado, gerar aviso claro em vez de falhar silenciosamente; chamar `fixMogrtScale(placedClip)` antes de `finalizeClipAndOptionalPartner`.
   - Para entrada `entry.kind === 'mogrt' && entry.isAdjustmentLayer === true`: se `syntheticPathsByKey[entry.id]` existir, tentar primeiro `insertProjectItemTrayEntry` (`.prproj` sintético com `.aegraphic` + `<IsAdjustmentLayer>true</IsAdjustmentLayer>`); se falhar, fazer fallback para `insertMogrtTrayEntry`.
   - Em `finalizePlacedTrayClip`: para `kind === 'mogrt'`, quando `inPointTicks > 0` ou `isTrimmed`, tentar aplicar `placedClip.inPoint = makeTimeTicks(timing.inPointTicks)` e `placedClip.outPoint = makeTimeTicks(timing.outPointTicks)` (protegido em `try/catch (eTrimMgt) {}`) antes de ajustar `placedClip.end`.
7. Exportar `dropBricksTrayAction(rawOpts: unknown)` usando `revertBricksDropAndLocateAnchor(seq)` e delegando a `insertTraySelectionCore`.
8. Incrementar juntos `ALBERT_HOST_VERSION` (`src/jsx/index.ts:117`) e `EXPECTED_HOST_VERSION` (`src/client/cepBridge.ts:66`) para `'2026-12-05-v26'`, registrar `dropBricksTray` em `$.albert` e expor `hostApi.dropBricksTray` + `packagedMogrtPathsByKey` em `src/client/cepBridge.ts`.

- [ ] **Step 4: Recompilar JSX e rodar `npx vitest run tests/valetAndTraysHost.test.ts tests/jsxEs3Build.test.ts`**

Run: `npm run build:jsx; npx vitest run tests/valetAndTraysHost.test.ts tests/jsxEs3Build.test.ts`
Expected: PASS.

---

### Task 7 (Agente X): Client Store (`useAlbertStore.ts`) + UI/DnD (`TraysSubView.tsx`, `theme.css`)

**Files:**
- Modify: `src/client/state/useAlbertStore.ts`
- Modify: `src/client/components/TraysSubView.tsx`
- Modify: `src/client/styles/theme.css`
- Test: `tests/useAlbertStore.test.ts`

- [ ] **Step 1: Escrever testes em `tests/useAlbertStore.test.ts`**

Cobrir:
1. `insertTrayItem`:
   - Quando `res.ok === true` mas `res.insertedCount === 0` (em modo `'insert'`), grava `traysError` com os detalhes de `res.warnings`/`res.skippedClips` (não `traysError: null`);
   - Quando `res.insertedCount > 0` com `res.warnings.length > 0`, preenche `traysWarning` mantendo `traysError: null`;
   - Pré-empacota `.aegraphic` via `ensurePackagedMogrtFromAegraphic` preenchendo `packagedMogrtPathsByKey` e passa `aegraphicMediaPath` em `ensureSyntheticMediaPrprojFile` quando `isAdjustmentLayer === true`.
2. `prepareTrayBricksDrag` & `finishTrayBricksDrop`:
   - Cria `.albertbricks` (`0.034s`) quando `config.bricksEnabled === true`;
   - Pula execução quando `droppedInsideAlbert === true`, sempre chamando cleanup do arquivo `.albertbricks`;
   - Quando `hostApi.dropBricksTray` retorna `dropped: false`, não define `traysError`;
   - Quando `dropped: true` e `insertedCount === 0`, exibe `traysError`.

- [ ] **Step 2: Rodar `npx vitest run tests/useAlbertStore.test.ts`**

Expected: FAIL.

- [ ] **Step 3: Atualizar `src/client/state/useAlbertStore.ts`, `src/client/components/TraysSubView.tsx` e `src/client/styles/theme.css`**

Em `src/client/state/useAlbertStore.ts`:
- Adicionar `traysWarning: string | null` e `clearTraysFeedback: () => void` no estado.
- Extrair helper `prepareTrayInsertResources(tray, cacheDir)` compartilhado por `insertTrayItem` e `finishTrayBricksDrop` para gerar `syntheticPathsByKey` (passando `aegraphicMediaPath` quando `c.mogrtPath` for `.aegraphic` e `c.isAdjustmentLayer === true`) e `packagedMogrtPathsByKey` (via `ensurePackagedMogrtFromAegraphic` para clipes `mogrt` com `.aegraphic`).
- Implementar `prepareTrayBricksDrag(tray)` e `finishTrayBricksDrop({ tray, tempBricksPath, droppedInsideAlbert })`.
- Em `insertTrayItem` e `finishTrayBricksDrop`: tratar `insertedCount === 0` (`'insert'`) / `appliedClips === 0` (`'apply'`) como `traysError` com `warnings`/`skippedClips`, e inserção parcial como `traysWarning`.

Em `src/client/components/TraysSubView.tsx` e `src/client/styles/theme.css`:
- Ler `bricksEnabled`, `traysWarning`, `clearTraysFeedback`, `prepareTrayBricksDrag`, `finishTrayBricksDrop`.
- No `<article className="tray-card">`: habilitar `draggable={bricksEnabled && !busy}`, `onDragStart` chamando `e.stopPropagation()`, setando `com.adobe.cep.dnd.file.0` e `setDragImage` (`.effects-drag-ghost`), e `onDragEnd` chamando `finishTrayBricksDrop` (protegendo `<button>`, `<select>`, `<input>` internos com `blockHtml5DragProps`).
- Exibir ícone `GripVertical` quando `bricksEnabled` estiver ativo, badge `Corte` quando `alignAt === 'transition-cut'`, opção `<option value="transition-cut">Corte mais próximo (Transição)</option>` em `Alinhar em`, e banners `.valet-feedback.error` / `.valet-feedback.warn` com botão fechar (`X`).

- [ ] **Step 4: Rodar `npx vitest run tests/useAlbertStore.test.ts`**

Expected: PASS.

---

## Wave 3 — Integração, Verificação Final & Deploy (Coordenator)

### Task 8: Verificação Completa, Build, Deploy e Validação no Premiere

- [ ] **Step 1: Rodar toda a suíte Vitest, Typecheck e Build**

```powershell
Set-Location D:\Albert
npx vitest run
npm run typecheck
npm run build
```
Expected: todos os testes passando, zero erros TS e build ES3/Vite limpo.

- [ ] **Step 2: Executar `npm run deploy` e validar paridade SHA-256**

```powershell
npm run deploy
(Get-FileHash "D:\Albert\dist\jsx\albert-ppro.jsx" -Algorithm SHA256).Hash
(Get-FileHash "$env:APPDATA\Adobe\CEP\extensions\com.albert.premiere\jsx\albert-ppro.jsx" -Algorithm SHA256).Hash
```
Expected: hashes idênticos e zero URLs externas no HTML.

- [ ] **Step 3: Commitar spec, plano e implementação**

Verificar `git status` / `git diff` garantindo código limpo, sem duplicação e sem arquivos temporários.
