# Curves Panel Redesign & Transform Integration Plan

> **Execução etapa por etapa:** Este documento acompanha a reformulação da aba **Curves** do Albert conforme o mockup aprovado e a criação gerenciada do efeito nativo **Transform** (`AE.ADBE Geometry2`) no Premiere Pro 27. Cada etapa deve ser **implementada (`bug-fixer`), revisada (`code-reviewer`), testada e ter este `.MD` atualizado antes de iniciar a próxima.**

**Última atualização:** 2026-12-04 (Etapa 6 — Redesign do Setor Motion Estilo Effect Controls — APPROVED & Implantada)
**Status geral:** Todas as Etapas 1–6 concluídas e implantadas no CEP (`2026-12-03-v21`, `120/120` testes verdes, deploy CEP sincronizado).
**Baseline atual do repo:** `2026-12-03-v21` (`npm run typecheck`, `npm run build`, `npm run deploy` e `npx vitest run` com 18 arquivos / 120 testes verdes; `%LOCALAPPDATA%\Albert\effect-presets.json` preservado).

---

## Painel de Progresso

| Etapa | Descrição | Implementação | Revisão | Status |
|---|---|---|---|---|
| **Etapa 1** | Shared types, matemática/mapeamento `Transform` & `ConfigStore` (`curve-presets.json` + `curve-meta.json`) | Concluída | Aprovada | `[x]` Concluída |
| **Etapa 2** | Host ExtendScript ES3 (`src/jsx/`) & `cepBridge.ts` (telemetria `V1/V2`, `ensureTransform`, remoção pontual de keyframe, bump `v19`) | Concluída | Aprovada | `[x]` Concluída |
| **Etapa 3** | Orquestração no store Zustand (`useAlbertStore.ts`), âncoras não-destrutivas e scrub `Pré-visualizar` | Concluída | Aprovada | `[x]` Concluída |
| **Etapa 4** | Redesign completo da UI (`CurvesPanel.tsx` + `theme.css`) fiel ao mockup | Concluída | Aprovada | `[x]` Concluída |
| **Etapa 5** | Revisão final integrada, `deploy`, verificação SHA-256 CEP & regressão total | Concluída | Aprovada | `[x]` Concluída |
| **Etapa 6** | Redesign do setor **Motion** inspirado no **Effect Controls** nativo do Premiere (`fx Transform #1`, colunas fixas, `◀ ◆ ▶`, barra `○─────○`) | Concluída | Aprovada | `[x]` Concluída |

---

## Decisões Arquiteturais Fechadas

1. **Parâmetros `AE.ADBE Geometry2` (`Transform`) confirmados no Premiere Pro 27:**
   - `Position`: `paramIndex 1` (coordenadas normalizadas `[0..1]`, exibidas em pixels via `sequenceWidth` / `sequenceHeight`, padrão `[0.5, 0.5]`).
   - `Uniform Scale`: `paramIndex 2` (`boolean`, padrão `true`).
   - `Scale Height` (exibido como **Scale** quando `Uniform Scale = true`): `paramIndex 3` (`%`, padrão `100`).
   - `Scale Width`: `paramIndex 4` (`%`, padrão `100`, ignorado quando `Uniform Scale = true`; corrigir também reconhecimento PT-BR `'Dimensionar largura'`).
   - `Rotation`: `paramIndex 7` (`deg`, padrão `0`).
   - `Opacity`: `paramIndex 8` (`%`, padrão `100`).
2. **Gerenciamento direto de `Transform` sem duplicação:**
   - Antes de criar keyframes/ajustar valores no painel, a UI exibe os defaults neutros (`960 / 540`, `100`, `0,0°`, `100%`).
   - Ao ativar o cronômetro, criar o 1º keyframe, editar valor ou aplicar curva sem `Transform` alvo no clipe, o Albert cria **1 efeito `Transform`** via `addQeEffectAndFindDomTarget` e passa a gerenciá-lo diretamente.
   - Re-aplicar curvas (`Aplicar curva`) atualiza esse mesmo `Transform` gerenciado sem empilhar duplicados; o menu `Motion ▾` permite alternar entre instâncias existentes ou clicar em `+ Novo Transform`.
3. **Baking não-destrutivo na timeline da UI:**
   - O Premiere recebe samples lineares (`interp = 0`) no grid de frames para reproduzir fielmente o easing.
   - O Albert mantém o registro das chaves-âncora e da `CurveTuple` aplicada por segmento em `%LOCALAPPDATA%\Albert\curve-meta.json` (validado contra os timestamps/valores reais do DOM do Premiere). Assim, os losangos na régua permanecem limpos (`keyframes 2 → 3`) e re-editáveis sem perda.
4. **Ações do rodapé e da barra de segmento:**
   - **Sem animação da bolinha / Play-Pause visual no gráfico Bezier:** removidos `▶`/`Pause`, bolinha animada via `requestAnimationFrame` e trilho vertical lateral para manter apenas o gráfico limpo das curvas e reduzir custo no editor.
   - `Trash2` (`🗑` **Apagar curva aplicada**): remove os keyframes intermediários do intervalo aplicado (tanto curvas rastreadas em `curveMetaByClip` quanto runs densos legados/Smoothify via `findDenseCurveSpanToUnbake`, poupando keyframes esparsos) mantendo apenas os **2 keyframes originais** das pontas em todas as propriedades selecionadas. Exclusão individual de keyframe único segue nos botões `◆` de cada linha.
   - **Seleção simultânea multi-propriedade:** quando `>= 2` propriedades estão animadas, exibe pílulas toggle (`Position`, `Scale`, `Rotation`, `Opacity` e `Todas`) abaixo do cabeçalho do segmento para aplicar (`Aplicar curva (N)`) ou apagar (`🗑`) simultaneamente em várias propriedades.
   - `↶` / `↷`: `undo()` / `redo()` no Premiere com ressincronização automática da UI.
   - `↺` (barra da curva): restaura a curva do editor para o estado padrão (`Ease`); `↺` por linha reseta o parâmetro individual.
   - `Pré-visualizar` (rodapé): faz scrub contínuo na timeline do Premiere dentro do segmento selecionado (com alternância `Parar` e retorno do playhead).
   - `Aplicar curva` / `Aplicar curva (N)` (rodapé): garante a existência do `Transform` alvo e grava/atualiza o easing em lote nas propriedades selecionadas.
   - `+` (presets): abre entrada inline para salvar o preset atual em `%LOCALAPPDATA%\Albert\curve-presets.json` via `ConfigStore` (sem alterar `effect-presets.json`).

---

## Etapas de Implementação

### Etapa 1 — Shared Types, Matemática `Transform` & Persistência `ConfigStore`

**Escopo:** Definir os tipos compartilhados para presets salvos de curva, metadados de segmentos assados e campos extras de clipe (`trackLabel`, `playheadSequenceTimecode`), alinhar `CURVE_PRESETS` aos rótulos/curvas do mockup (`Ease`, `Out`, `In`, `Snappy`, `Overshoot`) e adicionar métodos de leitura/escrita em `ConfigStore`.

**Arquivos:**
- `src/shared/types.ts`
- `src/shared/curvesMath.ts`
- `src/node/configStore.ts`
- `tests/configStore.test.ts`, `tests/curvesMath.test.ts` (ou novo teste dedicado)

**Checklist:**
- [x] Adicionar tipos `SavedCurvePreset`, `CurveSegmentAnchorSnapshot`, `CurveSegmentMetaRecord` (com `CurveSegmentMetaSpec` + `bakedSampleCount`) e estender `ClipEffectsSelectionState` com `trackLabel?: string | null` e `playheadSequenceTimecode?: string | null` em `src/shared/types.ts`.
- [x] Atualizar `CURVE_PRESETS` em `src/shared/curvesMath.ts` (`easeInOut`: `Ease`, `easeOut`: `Out`, `easeIn`: `In`, `snappy`: `Snappy`, `overshoot`: `Overshoot`, preservando `smooth` e chaves legadas; exportado `CURVE_BUILTIN_PRESETS` e `isValidCurveTuple`) e criar `src/shared/curvesTransform.ts` com:
  - Mapeamento dos 4 controles (`Position`, `Scale`, `Rotation`, `Opacity`) ↔ índices de `AE.ADBE Geometry2`.
  - Conversão pixel ↔ normalizado `[0..1]` para `Position` (`parseFiniteCoord` com fallback seguro para `0.5`).
  - Reconciliação entre chaves reais do DOM e âncoras salvas em `CurveSegmentMetaRecord` (validação de amostras intermediárias contra a curva Bezier com tolerância float32 do Premiere, ordenação determinística e fallback limpo em edições externas).
- [x] Implementar `getCurvePresets`, `saveCurvePreset`, `deleteCurvePreset` (`curve-presets.json`) e `getCurveSegmentMetaMap`, `saveCurveSegmentMetaMap`, `upsertCurveSegmentMeta`, `deleteCurveSegmentMeta` (`curve-meta.json`) em `src/node/configStore.ts`, garantindo validações de escrita/leitura e preservação de `effect-presets.json`.
- [x] Escrever testes unitários cobrindo CRUD de presets customizados, persistência de `curve-meta.json`, conversão pixel ↔ normalizado, casos de borda/ordenação e reconciliação de segmentos assados (`tests/sharedTypes.test.ts`, `tests/curvesMath.test.ts`, `tests/curvesTransform.test.ts`, `tests/configStore.test.ts`).
- [x] Revisão de código da Etapa 1 (`APPROVED`) + `npm run typecheck`, `npm run build` e `npx vitest run` (`16` arquivos, `79` testes passando) + atualização deste `.MD`.

---

### Etapa 2 — Host ExtendScript ES3 (`src/jsx/`) & `cepBridge.ts`

**Escopo:** Atualizar a camada ExtendScript ES3 e a ponte CEP para fornecer `trackLabel` e timecode da sequência, criar `Transform` (`AE.ADBE Geometry2`) sob demanda sem duplicar, remover keyframe específico por `ticks`, corrigir timecode relativo em clipes trimados no `curvesHost.ts` e suportar PT-BR `'Dimensionar largura'`.

**Arquivos:**
- `src/jsx/effectsHost.ts`
- `src/jsx/curvesHost.ts`
- `src/jsx/index.ts`
- `src/client/cepBridge.ts`
- `tests/effectsHost.test.ts`, `tests/jsxHostApi.test.ts`

**Checklist:**
- [x] Estender `getClipEffectsStateAction` (`src/jsx/effectsHost.ts`) para retornar `trackLabel` (ex.: `'V1'`, `'V2'`, `'A1'`) e `playheadSequenceTimecode` formatado pelo frame rate / drop-frame SMPTE da sequência.
- [x] Adicionar `ensureTransformEffectAction` (`clipNodeId?`, `forceNew?`, `preferredComponentIndex?`) que reaproveita um `AE.ADBE Geometry2` existente/alvo quando `!forceNew` ou insere exatamente 1 via `addQeEffectAndFindDomTarget` retornando `componentIndex` e lista atualizada `transformIndices` (com desempate robusto no ordenamento DOM×QE para duplicatas).
- [x] Adicionar `removeClipEffectKeyframeAction` (`clipNodeId?`, `componentIndex`, `paramIndex`, `ticks`, `clearRangeStartTicks?`, `clearRangeEndTicks?`) para apagar um keyframe específico ou limpar chaves intermediárias assadas com segurança.
- [x] Ajustar `isUniformScaleParamSpec` / `applyCapturedParamsToComponent` em `src/jsx/effectsHost.ts` para reconhecer PT-BR `'Dimensionar uniformemente'` e `'Dimensionar largura'`, além de distinguir `AE.ADBE Motion` (`paramIndex === 3`) vs `AE.ADBE Geometry2` (`paramIndex === 2`) para `Uniform Scale`.
- [x] Corrigir cálculo de timecode em `getAnimatedPropertiesAction` (`src/jsx/curvesHost.ts`) usando `resolveClipTimeFrame` e helpers compartilhados para clipes com `inPoint > 0`.
- [x] Expor as novas actions em `src/jsx/index.ts` (`$.albert.*`) e `src/client/cepBridge.ts` (`hostApi.*`) e atualizar juntos `ALBERT_HOST_VERSION` e `EXPECTED_HOST_VERSION` (`2026-12-03-v19`).
- [x] Manter 100% compatibilidade com `scripts/build-jsx.mjs` e `tests/jsxEs3Build.test.ts`; adicionar/rodar testes unitários (`tests/effectsHost.test.ts`, `tests/curvesHost.test.ts`, `tests/jsxHostApi.test.ts`), validar SHA-256 no deploy e aprovar revisão da Etapa 2 (`APPROVED`, `16` arquivos / `84` testes) + atualizar este `.MD`.

---

### Etapa 3 — Orquestração Zustand (`useAlbertStore.ts`) para `Transform`, Presets e Prévia

**Escopo:** Conectar os 4 controles de movimento ao gerenciamento de `Transform` no `useAlbertStore`, preservando locks concorrentes, metadados não-destrutivos, presets customizados e scrub de pré-visualização na timeline do Premiere.

**Arquivos:**
- `src/client/state/useAlbertStore.ts`
- `tests/useAlbertStore.test.ts`

**Checklist:**
- [x] Carregar `curvePresets` e `curveMetaByClip` do `ConfigStore` na inicialização da store sem alterar outros arquivos JSON existentes (`%LOCALAPPDATA%\Albert\effect-presets.json` preservado).
- [x] Rastrear `selectedTransformByClip: Record<string, number>` (com fallback para a última instância `Transform` existente ou opção `+ Novo Transform` via `createAdditionalTransformForClip`).
- [x] Implementar actions e guards concorrentes no store respeitando `beginEffectsInteraction`/`endEffectsInteraction` e fila `enqueueLatestWins`:
  - `makeCurveMetaKey`, `resolveTargetTransformComponent` e lock por clipe `ensureManagedTransformForClip` (impedindo duplicação sob chamadas concorrentes).
  - `createAdditionalTransformForClip` e `selectTransformForClip`.
  - `setCurvesTransformParam`: garante criação lazy de `Transform` na 1ª interação e impõe `Uniform Scale [2] = true` serializado antes de editar `Scale Height [3]`.
  - `moveCurvesTransformKeyframe` e `removeCurvesTransformKeyframe`: reconciliam contra chaves reais do DOM via `reconcileParamKeyframesWithCurveMeta` preservando edições manuais externas no Premiere, limpam faixas assadas validadas e atualizam metadados pelo helper compartilhado `pruneSegmentsFromCurveMeta`.
  - `applyCurveToTransformSegment`: garante `Transform`, assa segmentos em frames lineares registrando `bakedSampleCount` por segmento e persiste em `curve-meta.json`.
  - `clearCurvesSegmentBaking`: restaura as duas chaves-âncora lineares originais do segmento no Premiere.
  - `saveCustomCurvePreset` / `deleteCustomCurvePreset`: valida e persiste presets customizados em `curve-presets.json` (com fallback em memória).
  - `previewSegmentOnPremiere` / `stopPreviewOnPremiere`: valida span finito/`startRatio < endRatio`, serializa chamadas passo + restauração via `previewInFlightPromise` evitando deadlock em reinício rápido e cancela em troca de aba/clipe/`undo`/`redo`.
- [x] Escrever testes em `tests/useAlbertStore.test.ts` (24/24 passando) + revisão da Etapa 3 (`APPROVED`) + `npm run typecheck`, `npm run build` e `npx vitest run` (`16` arquivos, `91` testes verdes) + atualizar este `.MD`.

---

### Etapa 4 — Redesign Completo da Aba Curves (`CurvesPanel.tsx` + `theme.css`)

**Escopo:** Reimplementar a interface visual e interativa de `CurvesPanel.tsx` fiel ao mockup, com cabeçalho `Clip · Track` + timecode, bloco superior `Motion ▾` + zoom `- / +` + régua/lanes interativos (`Position`, `Scale`, `Rotation`, `Opacity`), barra intermediária do segmento (`▶`, `[◁x]`, `↶`, `↷`, `↺`), gráfico Bezier escuro com alças verdes, grade de presets com mini-SVGs + `+` inline e rodapé `Pré-visualizar` + `Aplicar curva`.

**Arquivos:**
- `src/client/components/CurvesPanel.tsx` (e helper focado se útil para régua/conversões)
- `src/client/styles/theme.css`
- `tests/curvesPanel.test.ts` (ou `.tsx`)

**Checklist:**
- [x] Cabeçalho exibindo `Clip: <clipName> · <trackLabel>` à esquerda e timecode atual à direita (`resolveHeaderTimecode`, com estados vazios para sem clipe / clipe de áudio).
- [x] Header `Motion ▾` com popover/menu para listar instâncias de `Transform` do clipe + `+ Novo Transform`, e slider `- [===] +` controlando zoom horizontal (`1..8`) da régua/lanes com scroll sincronizado ao playhead.
- [x] Régua com ticks temporais adaptados ao zoom (`curvesTimelineHelpers.ts`), linha vertical azul contínua do playhead e scrub isolado via `PointerEvents` (`capturePointerSafe`, `pointercancel`, sem captura HTML5 de janela).
- [x] 4 linhas padrão (`Position` X/Y px, `Scale`, `Rotation` em `°`, `Opacity` em `%`) com cronômetro ativo/inativo + botão de keyframe condicional, `<ScrubbablePillInput />` (refs síncronas + `resolvePillEditOutcome` garantindo `Escape`/`Enter`/`blur`), botão individual `↺` e faixa horizontal com losangos clicáveis/arrastáveis e destaque azul no segmento selecionado (`k → k+1`).
- [x] Barra intermediária com `<Propriedade> · keyframes <i> → <j>` e os 5 ícones funcionais (`▶`/`Pause`, `[◁x]` via `resolveDeleteOrUnbakeAction`, `↶`, `↷`, `↺`).
- [x] Editor Bezier escuro com caixa `0..1`, diagonal pontilhada, margem superior/inferior para `Overshoot` (`y > 1`) e `Anticipation` (`y < 0`), curva azul, 2 handles verdes (`#2dd4bf` / `#34d399`) usando `d3.drag()` com refs (`scalesRef`, `curveRef`, sem teardown mid-drag), ponto/rail de prévia ao vivo e popover `<BufferedCoordInput />` para coordenadas (`x1, y1, x2, y2`) e amostragem (`8..60`).
- [x] Grade de presets (6 colunas) com `<PresetCurveCard />` compartilhado para `Ease`, `Out`, `In`, `Snappy`, `Overshoot`, presets customizados salvos e card `+` pontilhado com popover inline para nomear e salvar.
- [x] Rodapé com `Pré-visualizar` / `Parar` (timeline do Premiere) e botão primário `Aplicar curva`.
- [x] Estilização alinhada aos tokens de `theme.css` + cascata `@container albert-shell` decrescente (`360px` -> `300px` compatível com `MinSize 240px`).
- [x] Testes unitários/render (`tests/curvesTimelineHelpers.test.ts` e `tests/curvesPanel.test.ts`) + re-revisão da Etapa 4 (`APPROVED`) + `npm run typecheck`, `npm run build` e `npx vitest run` (`18` arquivos, `101` testes verdes) + atualização deste `.MD`.

---

### Etapa 5 — Revisão Final Integrada, Deploy & Verificação CEP

**Escopo:** Auditar toda a cadeia ponta-a-ponta, garantir conformidade total com `AGENT_GUIDE.md`, compilar, implantar na pasta CEP do Premiere e comprovar hashes e testes após a edição final.

**Checklist:**
- [x] Rodar `code-reviewer` cobrindo o diff consolidado das Etapas 1–4 (`APPROVED`).
- [x] Executar `npm run typecheck`, `npm run build` e `npm run deploy` (exit `0`).
- [x] Executar `npx vitest run` após a edição final e confirmar 100% dos testes passando sem skips (`18` arquivos / `101` testes passando).
- [x] Validar SHA-256 de `dist/client/index.html` (`D7BF298EB288F0594CAB6B8FA0A24937885ACA6A43C82B12EC3792F49DFD1F30`), `dist/client/assets/index-CeFhfzE0.js` (`D013F14CCAE2D47837DB1A49F536FB8E8396E2D60C800E6D639B34132D672BA9`) e `dist/jsx/albert-ppro.jsx` (`0B568FF88842830D9586004AAD2DD39827F7FF7299EEBCF624CBB1E56B1CF51D`) idênticos em `C:\Users\dejot\AppData\Roaming\Adobe\CEP\extensions\com.albert.premiere\`.
- [x] Confirmar que `C:\Users\dejot\AppData\Local\Albert\effect-presets.json` permanece intacto (`41514` bytes, `03/12/2026 14:53:55`).
- [x] Marcar todas as etapas como concluídas `[x]` neste `.MD`.

---

### Etapa 6 — Redesign do Setor Motion (Estilo Effect Controls Nativo do Premiere Pro)

> **Status:** Concluída, aprovada na re-revisão (`APPROVED`) e implantada no CEP em 2026-12-04.

**Escopo implementado & avaliação dos controles secundários:**
- Avaliado o conjunto de parâmetros de `AE.ADBE Geometry2` (`Transform`): mantidos os 4 controles principais de movimento (`Position`, `Scale`, `Rotation`, `Opacity`) na tabela do setor Motion sem poluir a grade vertical; `Uniform Scale` é gerenciado automaticamente como `true` por `setCurvesTransformParam` ao animar/editar `Scale` (evitando conflito com `Scale Width`), enquanto `Anchor Point` / `Uniform Scale` / `Scale Width` seguem acessíveis na sub-aba `Effects -> Effect Controls` — e o reset global `resetCurvesTransformEffect` restaura também `Anchor Point`, `Scale Width` (antes de travar `Uniform Scale = true`) e `Uniform Scale` quando modificados/animados.

**Contexto e motivação visual:**
- Comparando o setor **Motion** atual do Albert (`TRANSFORM #1` à esquerda da divisória) com o **Effect Controls** nativo do Premiere Pro (`fx Transform`), o painel nativo do Premiere apresenta hierarquia visual muito mais clara, escaneável e sem aperto:
  - No Albert atual, nomes como `Position` chegam a truncar (`Po...`), as pílulas escuras dos valores (`[1920] [1080]`) consomem muita largura útil e competem com o ícone de keyframe `◇` e o reset `↺`, apertando a área da régua/keyframes à direita.
  - No Premiere nativo, colunas alinhadas verticalmente, valores limpos em azul sem caixas pesadas e navegação completa de keyframes tornam leitura e edição imediatas.

**Diretrizes visuais e funcionais solicitadas para quando for implementada:**
1. **Organização em colunas fixas no Inspector (esquerda):**
   - **Coluna Cronômetro + Rótulo completo:** ícone de cronômetro + nome integral da propriedade (`Position`, `Scale`, `Rotation`, `Opacity` e possibilidade de agrupar/expandir subcontroles como `Anchor Point` / `Uniform Scale` conforme necessidade), sem truncamento (`Po...`).
   - **Coluna Valor estilo Premiere (texto azul scrubbable):** números alinhados em coluna limpa com tipografia azul do Premiere (`1920,0   1080,0`, `100,0`, `0,0`, `100,0`), sem bordas/pílulas escuras pesadas roubando largura horizontal, mantendo clique-para-editar e arraste horizontal.
   - **Coluna de Navegação de Keyframes (`◀ ◆ ▶`) + Reset (`⟲`):** alinhamento vertical consistente em coluna própria com botões **Keyframe anterior (`◀`)**, **Alternar keyframe no playhead (`◆`)** e **Próximo keyframe (`▶`)**, seguido pelo reset individual (`⟲`) encostado na divisória.
   - **Barra de cabeçalho estilo `fx Transform #1`:** barra superior do bloco mais limpa e compacta com ícone `fx`, título/seletor do `Transform` e reset global do efeito na própria barra.
2. **Área de Timeline à direita mais limpa e espaçosa:**
   - Linhas sutis estilo tabela estendendo cada propriedade até a área de keyframes, marcadores de losango nítidos e playhead azul vertical contínuo.
   - **Controle único de navegação e zoom (`○───○`) no rodapé da timeline (substituindo o slider `- [===] +` do topo):** assim como no Effect Controls nativo do Premiere, não há dois controles separados para zoom e deslocamento — tudo é feito na mesma barra horizontal inferior:
     - Arrastar o **corpo central da barra** move (scroll/pan) a janela visível da timeline esquerda/direita.
     - Arrastar qualquer uma das **duas alças circulares nas extremidades (`○`)** diminui ou amplia o alcance visível (encolher amplia/zoom-in; esticar reduz/zoom-out ancorado na ponta oposta), eliminando botões `-`/`+` e slider separados no cabeçalho.
3. **Preservação do layout lado a lado responsivo:**
   - Manter compatibilidade total com `CSXS 11.0` / Chromium 88 (`.curves-wide` `>= 640px` lado a lado e empilhamento em janelas estreitas), ajustando as proporções do split entre Motion (esquerda) e editor de curvas Bezier (direita) para comportar o novo inspector tabular sem esmagar o gráfico de curvas.

**Checklist da Etapa 6:**
- [x] Avaliar escopo dos parâmetros (`Position`, `Scale`, `Rotation`, `Opacity` na tabela sem poluir; `Anchor Point`/`Scale Width`/`Uniform Scale` preservados no reset global e no `Effect Controls`), comportamento de `◀ ◆ ▶` (`resolveRowKeyframeNavigation` + remoção segura via `removeCurvesTransformKeyframe`) e barra unificada pan+zoom `○─────○` (`TimelineViewportWindow`).
- [x] Refatorar HTML/CSS do bloco Motion em `CurvesPanel.tsx`, `curvesTimelineHelpers.ts`, `useAlbertStore.ts` (`resetCurvesTransformEffect`) e `theme.css` (mantendo `.curves-root.curves-wide` + `@media` para CEP 11 / Chromium 88 e zero truncamento de `Position`).
- [x] Adicionar/atualizar testes (`tests/curvesTimelineHelpers.test.ts`, `tests/curvesPanel.test.ts`, `tests/useAlbertStore.test.ts`), passar por re-revisão `code-reviewer` (`APPROVED`), validar `npm run typecheck`, `npx vitest run` (`18/18` arquivos, `120/120` testes verdes), `npm run deploy` e paridade SHA-256 no CEP.

---

## Diário de Progresso

- **2026-12-04:** Documento criado após investigação completa do Premiere Pro 27 (`AE.ADBE Geometry2`) e alinhamento dos requisitos de UX/fluxo com o usuário. Aguardando confirmação para iniciar a Etapa 1.
- **2026-12-04 (Etapa 1):** Implementada e aprovada na re-revisão (`APPROVED`). Criado `src/shared/curvesTransform.ts`, estendidos `src/shared/types.ts`, `src/shared/curvesMath.ts` e `src/node/configStore.ts`, com 14 novos testes (total `16` arquivos / `79` testes passando em `npx vitest run`, `npm run typecheck` e `npm run build` OK). Iniciando **Etapa 2**.
- **2026-12-04 (Etapa 2):** Implementada e aprovada (`APPROVED`). Atualizados `src/jsx/effectsHost.ts`, `src/jsx/curvesHost.ts`, `src/jsx/index.ts` e `src/client/cepBridge.ts` (`2026-12-03-v19`, SHA-256 `0B568FF88842830D9586004AAD2DD39827F7FF7299EEBCF624CBB1E56B1CF51D` sincronizado no deploy CEP; `16` arquivos / `84` testes passando em `npx vitest run`). Iniciando **Etapa 3**.
- **2026-12-04 (Etapa 3):** Implementada e aprovada na re-revisão (`APPROVED`). Orquestração completa de `Transform`, trava de concorrência, reconciliação segura antes de mover/remover keyframes, helper compartilhado `pruneSegmentsFromCurveMeta`, presets customizados e loop de pré-visualização serializado em `src/client/state/useAlbertStore.ts` + 7 novos testes em `tests/useAlbertStore.test.ts` (`16` arquivos / `91` testes verdes). Iniciando **Etapa 4**.
- **2026-12-04 (Etapa 4):** Implementada e aprovada na re-revisão (`APPROVED`). Criado `src/client/components/curvesTimelineHelpers.ts` (`resolvePillEditOutcome`, `resolveDeleteOrUnbakeAction`, régua com zoom, formatação/conversão px), redesign completo em `src/client/components/CurvesPanel.tsx` (controles síncronos, `d3.drag` estável com refs durante overshoot, `<PresetCurveCard />`, `<BufferedCoordInput />`, popover `Motion ▾`), CSS responsivo `@container` decrescente (`360px` -> `300px`) em `src/client/styles/theme.css`, e testes em `tests/curvesTimelineHelpers.test.ts` + `tests/curvesPanel.test.ts` (`18` arquivos / `101` testes verdes). Executando **Etapa 5**.
- **2026-12-04 (Etapa 5):** Revisão integrada final aprovada (`APPROVED`). `npm run typecheck`, `npm run build`, `npm run deploy` e `npx vitest run` (`18` arquivos / `101` testes passando, 0 skips). SHA-256 sincronizados entre `dist/` e `C:\Users\dejot\AppData\Roaming\Adobe\CEP\extensions\com.albert.premiere\`; `%LOCALAPPDATA%\Albert\effect-presets.json` preservado intacto (`41514` bytes).
- **2026-12-04 (Hotfix ES3 `v20`):** Corrigido erro `ERR:Inline L2008 SyntaxError` ao carregar no Premiere causado por `/` sem escape dentro de `[...]` na regex `/^.*[/\\]/` em `src/jsx/effectsHost.ts:405` (trocado por `lastIndexOf`/`substring`). Extraído validador compartilhado `scripts/es3Validator.mjs` (+ `scripts/es3Validator.d.mts`) integrado em `scripts/build-jsx.mjs` e `tests/jsxEs3Build.test.ts` para bloquear `/` sem escape em classes regex e demais construções não-ES3; versão pareada atualizada para `2026-12-03-v20`, revisão `APPROVED`, `npm run deploy` e `npx vitest run` (`18` arquivos / `104` testes passando).
- **2026-12-04 (Smoothify Frame-by-Frame + Correção `Scale = 100` `v21`):** Após estudo forense da extensão isolada `com.autocut.smoothify`, adotado baking **Frame a frame (Auto)** (`samples: 0` padrão com subdivisão segment-relative sem drift de grid `0`), limpeza atômica via `removeKeyRange` + batch `updateUI = isLast` em `src/jsx/curvesHost.ts`, avaliação interpolada de valores no playhead (`evaluatePropValueAtTicks` em `readParamSnapshot` e `evaluateCurrentPropAtPlayhead`, resolvendo o retorno estático `100` de `prop.getValue()`), limpeza do keyframe fantasma em `srcInTicks` ao ligar o cronômetro, `ticksPerFrame` em `ClipEffectsSelectionState`, atualização otimista de keyframes em `useAlbertStore.ts` e isolamento de `PendingPillState` (`scopeKey`, `resetToken`, `hasError`) em `CurvesPanel.tsx` / `curvesTimelineHelpers.ts`. Versão pareada `2026-12-03-v21`, revisão `APPROVED`, `npm run deploy` e `npx vitest run` (`18` arquivos / `110` testes passando, SHA-256 CEP sincronizado).
- **2026-12-04 (Layout Adaptativo Lado a Lado):** Implementado layout responsivo automático via `@container albert-shell (min-width: 640px)` em `src/client/styles/theme.css`, `src/client/components/CurvesPanel.tsx` e `src/client/components/curvesTimelineHelpers.ts` (`computeAdaptiveCanvasSize`, `computeCanvasHeightForWidth`): em janelas largas (`>= 640px`), Motion/keyframes ficam à esquerda, divisória `1px` ao centro, e barra de segmento + canvas Bezier (limitado por largura e altura disponível para manter os presets visíveis sem rolagem) + presets + rodapé `Pré-visualizar`/`Aplicar curva` à direita; abaixo de `640px` empilha verticalmente até `240px`. Revisão `APPROVED`, `npm run deploy` e `npx vitest run` (`18` arquivos / `112` testes passando, SHA-256 CEP sincronizado).
- **2026-12-04 (Compatibilidade CEP 11 / Chromium 88):** Confirmado no `CSXS/manifest.xml` (`CSXS 11.0` / Chromium 88) que `@container` era ignorado no runtime do Premiere Pro. Adicionada classe dinâmica `.curves-root.curves-wide` via `rootRef` + `ResizeObserver` em `CurvesPanel.tsx`, espelhados `@media (min-width: 640px)` e `@media (max-width: 360px)` / `@media (max-width: 300px)` em `theme.css`, e ajustado piso largo para `168px` em `curvesTimelineHelpers.ts`. Revisão `APPROVED`, `npm run deploy` e `npx vitest run` (`18` arquivos / `112` testes passando, bundle `index-o8J_Rk42.js` SHA-256 sincronizado no CEP).
- **2026-12-04 (Upgrades Smoothify — Apagar Curva, Multi-seleção & Gráfico Limpo):** Implementado botão `Trash2` (`🗑` Apagar curva aplicada mantendo apenas os 2 keyframes originais, com fallback inteligente em `useAlbertStore.ts` tanto para segmentos esparsos rastreados em `curveMetaByClip` quanto para bursts densos externos/Smoothify via `findDenseCurveSpanToUnbake` em `src/shared/curvesTransform.ts`); adicionadas pílulas toggle multi-propriedade (`Position`, `Scale`, `Rotation`, `Opacity`, `Todas` via `resolveSelectedTargetControls` + `pillScopeKey`) em `CurvesPanel.tsx` e `theme.css` permitindo `applyCurveToTransformTargets` (`Aplicar curva (N)`) e `clearAppliedCurvesToEndpoints` em lote com ressincronização em `finally` caso ocorra falha parcial; removidos completamente o loop `requestAnimationFrame` da bolinha animada, o trilho vertical lateral e os botões visuais `Play`/`Pause` do gráfico Bezier. Após apontamentos da 1ª revisão e 3 correções validadas (`clearSingleTransformControl` alinhado com `canEraseControlCurve` em múltiplos segmentos, fallback de rótulo/tooltip em `CurvesPanel.tsx`, e `finally` com refresh parcial em lote), re-revisão retornou **`APPROVED`**, `npm run typecheck`, `npm run build`, `npm run deploy` e `npx vitest run` (`18` arquivos / `117` testes passando, 0 skips), SHA-256 sincronizado no CEP (`index-Ci0ZW17z.js`: `7FDFE0F305961D278E29C748A935A8385DEFE5EDA115AE3DB7247535602CEC32`, `albert-ppro.jsx`: `369DA099350EA2026FA2512074617788A32CBE6EE8F29B861A416993CAA4F981`) e `effect-presets.json` preservado (`41514` bytes).
- **2026-12-04 (Documentação — Backlog Effect Controls):** A pedido do usuário (com capturas comparativas entre Albert e o **Effect Controls** nativo do Premiere Pro), registrada a **Etapa 6 (Planejada — Não Implementar Ainda)** detalhando a reorganização do setor Motion com colunas fixas sem truncamento, valores em azul estilo scrubber do Premiere, navegação `◀ ◆ ▶`, cabeçalho `fx Transform` e controle único no rodapé da timeline (`○───○`: centro move a janela, extremidades ampliam/reduzem o zoom, sem slider `- / +` separado). Nenhuma alteração de código realizada para esta futura etapa.
- **2026-12-04 (Etapa 6 — Redesign Effect Controls do Setor Motion):** Implementada a reorganização tabular do setor Motion em `CurvesPanel.tsx`, `curvesTimelineHelpers.ts`, `useAlbertStore.ts` e `theme.css`: cabeçalho `fx Transform #1` com chevron de recolhimento, seletor de instâncias/`+ Novo Transform` e reset global (`resetCurvesTransformEffect` com limpeza segura de `curveMetaByClip`, stop de preview e ordem `Scale Width` -> `Uniform Scale = true`); 4 colunas fixas alinhadas sem truncar `Position`, valores azuis scrubbable sem caixas pesadas (`curves-pill-input` / `curves-pill-coord`), coluna `◀ ◆ ▶` (`resolveRowKeyframeNavigation` com remoção limpa via `removeCurvesTransformKeyframe` e `revealRatioInTimelineWindow`) e reset individual `↺`; substituição do slider `- [===] +` pelo controle único inferior `○─────○` (`panTimelineWindow`, `resizeTimelineWindowStart`, `resizeTimelineWindowEnd`, `panTimelineWindowToCenter`, clique duplo 1x). Preservados `.curves-root.curves-wide` + `@media` (CEP 11 / Chromium 88), baking Auto `samples: 0`, pílulas multi-propriedade, botão `Trash2` (`findDenseCurveSpanToUnbake`) e gráfico Bezier limpo. Após apontamentos da 1ª revisão corrigidos (`◆` removendo via `removeCurvesTransformKeyframe`, adiamento/ordem segura em `resetCurvesTransformEffect`, ajuste `minmax(169px, 1.75fr)` em `max-width: 300px`, limpeza de `selectedAnchorTicks` por instância e novos testes de borda), re-revisão retornou **`APPROVED`**, `npm run typecheck`, `npx vitest run` (`18` arquivos / `120` testes verdes, 0 skips) e `npm run deploy` OK; SHA-256 sincronizados entre `dist/` e `C:\Users\dejot\AppData\Roaming\Adobe\CEP\extensions\com.albert.premiere\` (`index.html`: `EFCB450CB6A24B58903A53AAAB2518702A53F8D6EF583E4CFCE3BCEF0DB1EA2E`, `index-BKwmUO_-.js`: `649680A2B9016E2B8E0C33A9B8D922C6823B3B90BAD77673A7D508F683963659`, `albert-ppro.jsx`: `369DA099350EA2026FA2512074617788A32CBE6EE8F29B861A416993CAA4F981`) e `effect-presets.json` preservado intacto (`41514` bytes).
- **2026-12-04 (Follow-up UX — Painéis Móveis/Redimensionáveis + Colapso Smoothify + Multi-Seleção Marquee/Checkboxes):** Em resposta às capturas comparativas lado a lado (`Effect Controls` + `Smoothify`): (1) criado `reconcileWithExternalDenseCollapse` em `src/shared/curvesTransform.ts` (colapsando runs densos não-rastreados `>= 5` keyframes com espaçamento `<= 2.5` frames — inclusive âncoras Bezier `interp: 5` nos extremos — em 2 pontas `isExternalDense: true` exibindo `keyframes 1 → 2` em vez de `31 → 32`) e integrado em `buildTransformControlRows`, `bakeSingleTransformControl`, `clearSingleTransformControl`, `moveCurvesTransformKeyframe` e `removeCurvesTransformKeyframe`; (2) tornados os setores `Effect Controls` e `Curvas · Smoothify` móveis/intercambiáveis (drag-and-drop por `PointerEvents` sem HTML5 `draggable`, botão `⇄` e alternância lado a lado / empilhado em `localStorage` via `CurvesLayoutPrefs`), com divisória central e divisória interna `Inspector | Timeline` arrastáveis (`curves-pane-divider` / `curves-inspector-splitter`) e tabela Effect Controls em altura total com playhead contínuo + barra `○─────○` no rodapé; (3) reforçada aplicação simultânea multi-propriedade com checkboxes `Aplicar em: [✓ Position] [✓ Scale] [Todas]`, `Ctrl/Cmd+Click` / `Shift+Click` nas linhas do Effect Controls e seleção em caixa **Marquee 2D** (`computeMarqueeSelectedAnchors` / `.curves-marquee-box`) sincronizando múltiplas faixas e losangos; (4) gráfico Bezier edge-to-edge sem margens mortas laterais (`computeAdaptiveCanvasSize` independente em largura e altura), grid de presets `repeat(auto-fill, minmax(56px, 1fr))` sem truncar `"Overshoot"`, e rodapé `Pré-visualizar` / `Aplicar curva (N)` ancorado diretamente dentro do painel `Curvas · Smoothify`. Após corrigir os achados da revisão (`clearSingleTransformControl`/`move`/`remove` para `isExternalDense`, `minmax(198px/294px)` + `overflow: auto` evitando recorte/overflow, âncora Bezier inicial em `canMergeEdge`, remoção de `splitRatio` das deps do `ResizeObserver`, limpeza do marquee em click de losango/régua e novos testes mistos), re-revisão retornou **`APPROVED`**, `npm run typecheck`, `npx vitest run` (`18` arquivos / `124` testes verdes, 0 skips) e `npm run deploy` OK; SHA-256 sincronizados no CEP (`index.html`: `A4C5777DCD3B34ACC226BF0D434F3E9727CA864BB22D037BBC2E0BAF6CB97E4C`, `index-ANBTbmEY.js`: `01E2E4D71FA47B84ED7B061C62CA42E4ACE4C5A31006EE6AD90ECB1F716A0191`, `albert-ppro.jsx`: `369DA099350EA2026FA2512074617788A32CBE6EE8F29B861A416993CAA4F981`) e `effect-presets.json` preservado intacto (`41514` bytes).
