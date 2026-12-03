# Albert — Guia Técnico Completo de Arquitetura e Investigação

Este documento descreve a arquitetura interna, os fluxos de dados, as restrições técnicas, os comandos de build/testes e o playbook prático de investigação de bugs da extensão CEP **Albert** (`com.albert.premiere`) para **Adobe Premiere Pro 27**. Foi escrito para servir como referência completa para agentes de engenharia atuando neste repositório (`D:\Albert`).

---

## 1. Visão Geral do Sistema

O **Albert** é uma extensão **Adobe CEP 11** offline para Adobe Premiere Pro (React 18 + TypeScript + Zustand + d3 + Node.js embutido via `--enable-nodejs` + ExtendScript ES3 + plugin nativo C++ `.prm`). Ele integra quatro áreas principais na UI:

1. **Browse:** Varredura recursiva de bibliotecas locais de `.mogrt`, vídeos, áudios e imagens; geração/cache de thumbnails animados e waveforms via `ffmpeg`/`ffprobe`; favoritos; busca/árvore de pastas; inserção inteligente no playhead (trilha livre e reset de escala); modo **Transition** centralizado no corte; substituição de MOGRTs preservando textos/cores; e Drag & Drop direto para a timeline via `Albert_BricksImporter.prm`.
2. **Edit:** Leitura e edição em tempo real de até 8 MOGRTs selecionados simultaneamente na timeline (interseção de parâmetros), enriquecimento por `definition.json` cacheado (`Min/Max`, dropdowns, grupos hierárquicos, propriedades de texto/fonte), presets por template, paletas de cores e Undo/Redo.
3. **Curves (Bezier Baker):** Editor visual `d3` de curvas `cubic-bezier(x1, y1, x2, y2)` com suporte a seleção simultânea de múltiplas propriedades animadas (ex.: `Position` + `Scale`), overshoot (`y` fora de `[0, 1]`), 6 presets e *baking* determinístico alinhado ao grid de frames.
4. **Effects & Plug-ins:** Navegação do catálogo completo instalado no Premiere (`Presets`, `Efeitos`, `Effect Controls`), parser de `.prfpset` nativos do Premiere + Stacks multi-efeito do Albert, edição ao vivo de sliders/cores/Point2D X-Y/keyframes no playhead, captura preservando parâmetros com nomes repetidos, reordenação direta da cadeia de efeitos, suporte a transições e Drag & Drop para clipes da timeline.

---

## 2. Arquitetura em 4 Camadas

```mermaid
flowchart TB
  subgraph Client["1. UI Client (CEF / Chrome + React 18 + Zustand)"]
    App["App.tsx / TopBar.tsx / SettingsModal.tsx"]
    Panels["AssetGrid / EditPanel / CurvesPanel / EffectsPanel"]
    Store["useAlbertStore.ts + selectionEnricher.ts"]
  end

  subgraph Bridge["2. Ponte & Runtime Local"]
    CEP["cepBridge.ts (window.__adobe_cep__.evalScript)"]
    Node["src/node/* (--enable-nodejs via fsBridge.ts)"]
  end

  subgraph Host["3. Host ExtendScript ES3 (dist/jsx/albert-ppro.jsx)"]
    Entry["index.ts ($.albert + wrapCall + eventos PPRO)"]
    Modules["importer / selectionEditor / curvesHost / effectsHost / mogrtCodecs / trackUtils / jsonPolyfill"]
  end

  subgraph Premiere["4. Adobe Premiere Pro 27 & Nativo"]
    DOM["ScriptLayerPPro (app.project.*)"]
    QE["ScriptLayerPProQE (qe.project.*)"]
    PRM["Albert_BricksImporter.prm (MediaCore C++ SDK)"]
  end

  App --> Panels --> Store
  Store --> CEP
  Store --> Node
  Node -->|"Gera .albertbricks / lê .prfpset / ffmpeg / ConfigStore"| Store
  CEP -->|"evalScript + $.evalFile reload"| Entry --> Modules
  Modules --> DOM
  Modules --> QE
  Panels -->|"com.adobe.cep.dnd.file.0 (.albertbricks)"| PRM
```

### Mapa Completo de Arquivos

| Camada | Arquivo | Responsabilidade Principal |
|---|---|---|
| **Manifest / Build** | [`CSXS/manifest.xml`](file:///D:/Albert/CSXS/manifest.xml) | Manifesto CEP 11 (`com.albert.premiere`, `--enable-nodejs`, `--mixed-context`, **sem `<ScriptPath>`**). |
| | [`package.json`](file:///D:/Albert/package.json) | Scripts `dev`, `test`, `typecheck`, `build:client`, `build:jsx`, `build`, `deploy`. |
| | [`vite.config.ts`](file:///D:/Albert/vite.config.ts) | Gera bundle cliente **IIFE clássico** (sem `type="module"` ou `crossorigin`, offline). |
| | [`scripts/build-jsx.mjs`](file:///D:/Albert/scripts/build-jsx.mjs) | Compila `src/jsx/*.ts` para ES3 CommonJS inline em `dist/jsx/albert-ppro.jsx` e valida AST ES3 estrita. |
| | [`scripts/deploy-cep.mjs`](file:///D:/Albert/scripts/deploy-cep.mjs) | Valida ausência de URLs `http(s)` no HTML e copia para `dist/cep-stage` e `%APPDATA%\Adobe\CEP\extensions\com.albert.premiere`. |
| **Shared** | [`src/shared/types.ts`](file:///D:/Albert/src/shared/types.ts) | Tipos compartilhados (`AssetItem`, `AlbertConfig`, `EffectStackPreset`, `ClipEffectsSelectionState`, `TransitionPlacement`, etc.). |
| | [`src/shared/curvesMath.ts`](file:///D:/Albert/src/shared/curvesMath.ts) | `bakeCurveSegment` (`bezier-easing`, grid de frames a `254016000000` ticks/s, interpolação escalar e vetorial). |
| | [`src/shared/effectsUtils.ts`](file:///D:/Albert/src/shared/effectsUtils.ts) | `classifyEffectVendor`, `flattenCatalogEffects` e construção da árvore de pastas (`buildCatalogFolderTree`). |
| **Client UI / Store** | [`src/client/App.tsx`](file:///D:/Albert/src/client/App.tsx) | Shell principal, banners globais e roteamento entre abas. |
| | [`src/client/cepBridge.ts`](file:///D:/Albert/src/client/cepBridge.ts) | IPC `callJsx`, inicialização/hot-reload de JSX (`EXPECTED_HOST_VERSION` + `jsxStamp`), diálogos nativos e assinatura de eventos. |
| | [`src/client/state/useAlbertStore.ts`](file:///D:/Albert/src/client/state/useAlbertStore.ts) | Store Zustand, filas *latest-wins* para sliders, locks de aplicação (`executeGuardedEffectsApply`), DnD `.albertbricks`, estado de presets/efeitos. |
| | [`src/client/state/selectionEnricher.ts`](file:///D:/Albert/src/client/state/selectionEnricher.ts) | Enriquecimento de controles MOGRT via `MogrtDefinition` + interseção multi-clipe. |
| | [`src/client/components/`](file:///D:/Albert/src/client/components) | `TopBar`, `FolderTree`, `AssetGrid`, `EditPanel`, `PropertyRenderer`, `CurvesPanel`, `EffectsPanel`, `SettingsModal`. |
| | [`src/client/styles/theme.css`](file:///D:/Albert/src/client/styles/theme.css) | Estilos completos com `@container albert-shell` para painéis estreitos (`<= 300px`). |
| **Node.js Backend** | [`src/node/fsBridge.ts`](file:///D:/Albert/src/node/fsBridge.ts) | Carregamento seguro de builtins (`cep_node.require`, `require`, `process.getBuiltinModule`). |
| | [`src/node/configStore.ts`](file:///D:/Albert/src/node/configStore.ts) | Persistência em `%LOCALAPPDATA%\Albert\` (`config.json`, `effect-presets.json`, `definitions.json`, `library-index.json`, `cache/`, `temp/`). |
| | [`src/node/libraryScanner.ts`](file:///D:/Albert/src/node/libraryScanner.ts) | Scan assíncrono das bibliotecas + descoberta de `.prfpset`. |
| | [`src/node/mogrtParser.ts`](file:///D:/Albert/src/node/mogrtParser.ts) | Parse de `.mogrt` via `jszip` (`definition.json` + thumbnails). |
| | [`src/node/previewGenerator.ts`](file:///D:/Albert/src/node/previewGenerator.ts) | Geração de posters PNG, previews WebM/WebP e peaks Float32 via `ffmpeg`/`ffprobe`. |
| | [`src/node/prfpsetParser.ts`](file:///D:/Albert/src/node/prfpsetParser.ts) | Parser XML de `.prfpset` (inclui `<TransitionDuration>`, `effectKind`, `transitionEdge` e *trim* de display names). |
| | [`src/node/bricksBuilder.ts`](file:///D:/Albert/src/node/bricksBuilder.ts) | Cria/remove arquivos temporários `.albertbricks` (streams vídeo/áudio) para Drag & Drop na timeline. |
| | [`src/node/fontEnumerator.ts`](file:///D:/Albert/src/node/fontEnumerator.ts) | Enumeração de fontes do sistema para edição de textos MOGRT. |
| **ExtendScript ES3** | [`src/jsx/index.ts`](file:///D:/Albert/src/jsx/index.ts) | Ponto de entrada `$.albert`, `ALBERT_HOST_VERSION`, handlers de eventos e `wrapCall`. |
| | [`src/jsx/jsonPolyfill.ts`](file:///D:/Albert/src/jsx/jsonPolyfill.ts) | `jsonParse` e `jsonStringify` compatíveis com ES3. |
| | [`src/jsx/trackUtils.ts`](file:///D:/Albert/src/jsx/trackUtils.ts) | Alocação de trilhas livres e cálculo de corte centralizado em transições. |
| | [`src/jsx/mogrtCodecs.ts`](file:///D:/Albert/src/jsx/mogrtCodecs.ts) | Codecs de texto (`fonteditinfo`/legado), cor RGBA `[0..255]`, `Point2D` e dropdowns. |
| | [`src/jsx/importer.ts`](file:///D:/Albert/src/jsx/importer.ts) | Inserção de MOGRTs/mídia, preview frame capture e `revertBricksDropAndLocateAnchor`. |
| | [`src/jsx/selectionEditor.ts`](file:///D:/Albert/src/jsx/selectionEditor.ts) | Leitura e escrita em `clip.getMGTComponent()`. |
| | [`src/jsx/curvesHost.ts`](file:///D:/Albert/src/jsx/curvesHost.ts) | Inspeção e baking de keyframes (`setInterpolationTypeAtKey(t, 0)`). |
| | [`src/jsx/effectsHost.ts`](file:///D:/Albert/src/jsx/effectsHost.ts) | Catálogo QE, *Effect Controls*, presets/stacks, calibração de ordem, transições e `dropBricksEffectAction`. |
| **Nativo C++** | [`native/bricks-importer/`](file:///D:/Albert/native/bricks-importer/README.md) | Importer SDK Premiere 27 (`Albert_BricksImporter.prm`), instalado em `C:\Program Files\Adobe\Common\Plug-ins\7.0\MediaCore\`. |
| **Testes** | [`tests/*.test.ts`](file:///D:/Albert/tests) | 14 suítes Vitest (`environment: 'node'`), incluindo validação em `vm.runInNewContext` e checagem ES3. |

---

## 3. Como Cada Fluxo Trabalha na Prática

### 3.1. Ciclo de Vida CEP & Hot-Reload do ExtendScript
1. **Sem `<ScriptPath>` no `CSXS/manifest.xml`:** Declarar `<ScriptPath>` no CEP do Premiere Pro causava travamentos (*PlugPlug deadlock*). Por isso, o painel abre apenas `./client/index.html` em IIFE clássico (`vite.config.ts`).
2. **Carga sob demanda em [`cepBridge.ts`](file:///D:/Albert/src/client/cepBridge.ts):**
   - `App.tsx` chama `store.initialize()` → `ensureHostInitialized()`.
   - `ensureHostInitialized()` executa `$.albert.initialize()` para ler `{ ok, hostVersion, jsxStamp }`.
   - Se `$.albert` não existir (`EvalScript error`), ou `hostVersion !== EXPECTED_HOST_VERSION`, ou `jsxStamp` (`size:mtimeMs` de `jsx/albert-ppro.jsx`) divergir do arquivo em disco, chama `forceReloadHostJsx()`.
   - `forceReloadHostJsx()` tenta `$.evalFile(file)` e, se falhar, lê o arquivo UTF-8 pelo Node e injeta via `eval(decodeURIComponent(...))`, gravando `$.__albertJsxStamp`.
3. **Atenção crítica sobre persistência em memória:** O motor ExtendScript (`$`) do Premiere **permanece vivo** mesmo quando o usuário fecha e reabre o painel. Se você editar qualquer arquivo em `src/jsx/` e rodar `npm run deploy`, **sempre incremente juntos** `ALBERT_HOST_VERSION` em `src/jsx/index.ts` e `EXPECTED_HOST_VERSION` em `src/client/cepBridge.ts`.

### 3.2. Padrão de Concorrência: Filas *Latest-Wins* & Guardas
- **Sliders em `Edit` e `Effect Controls`:** Para não inundar a ponte `evalScript` durante o arraste de sliders, `useAlbertStore.ts` mantém uma fila `enqueueLatestWins` por canal (`edit:...`, `fx:...`). Enquanto uma chamada `evalScript` está em voo, atualizações intermediárias ficam apenas no estado otimista e só a última é enviada quando a anterior resolve.
- **Aplicação de Efeitos (`executeGuardedEffectsApply`):** Usa o lock booleano `applyingEffects` para impedir cliques duplos ou eventos paralelos de aplicar o mesmo efeito 2x–3x seguidas.

### 3.3. Como Funcionam `Effects`, `.prfpset`, Ordem e Transições
- **Descoberta de `.prfpset`:** `prfpsetParser.ts` lê `Effect Presets and Custom Items.prfpset` do perfil ativo do Premiere (`Documents\Adobe\Premiere Pro\<versão>\Profile-*\`).
  - Importante: no XML do Premiere, presets de transição muitas vezes ficam em `<FilterPreset>` apontando para `<VideoFilterComponent>`, identificados por `<TransitionDuration>` > `0` ou tags de transição. Display names às vezes têm espaços à esquerda (ex.: `" BCC+Video Glitch Dissolve"`), exigindo `.trim()`.
- **Parâmetros repetidos e mapeamento de tempo:**
  - Plugins como **Rounded Crop** têm propriedades diferentes com o mesmo `displayName` (`Left`, `Right`, `Top`, `Bottom` aparecem duas vezes). O `effectsHost.ts` indexa e preserva `paramIndex` em vez de agrupar por nome.
  - Keyframes em efeitos respeitam o tempo de fonte (`inPoint` + `(playhead - clip.start)` para clipes cortados) em ticks (`254016000000` ticks/s).
- **Ordem no *Effect Controls*:**
  - Em alguns runtimes DOM/QE do Premiere, `qeItem.addVideoEffect(fx)` insere o novo componente no **topo** da pilha não-intrínseca (logo após `Motion`/`Opacity`/`Time Remapping`) em vez do final.
  - `effectsHost.ts` calibra em tempo de execução (`__albertDomReverseNonIntrinsic` e `__albertQeReverseNonIntrinsic`) e reordena via `reorderClipEffectsAction` (removendo e reaplicando efeitos em lote com parâmetros/keyframes capturados, abortando antes de remover qualquer efeito caso algum componente do clipe não seja resolvível no QE).
- **Transições (`resolveQeTransition` + `applyTransitionToClipMatch`):**
  - **Importante sobre Film Impact no Premiere 27:** Plugins Film Impact passaram a ser nativos em `C:\Program Files\Adobe\Adobe Premiere Pro 2027\PlugIns\Common\FilmImpact\`. Por exemplo, `AE.AE_Impact_Push` possui display name **`"Push"`** (`"$$$/FilmImpact/Plugin/Push=Push"` em `zdictionary_FI_en_US.dat`), enquanto o Push nativo legado virou `"Push (Legacy)"`.
  - **Importante sobre stubs QE do Premiere:** Chamar `qe.project.getVideoTransitionByName("NomeInexistente")` no Premiere pode retornar um objeto wrapper válido (`typeof === 'object'`) com `.name` vazio em vez de `null`. Por isso `lookupQeItemWithFallbacks` prioriza busca normalizada em `getVideoTransitionList()` / `getAudioTransitionList()` / `getVideoEffectList()` e exige `.name` não vazio no fallback direto.
  - **DOM vs QE Track para transições:** O objeto DOM `VideoTrack` (`seq.videoTracks[i]`) **não** possui `.transitions` (apenas `.clips`). A contagem e inspeção reais ficam em **`QETrack`** (`qeTrack.numTransitions` e `qeTrack.getTransitionAt(i)`). `applyTransitionToClipMatch` tenta variantes de `qeItem.addTransition(...)` (5 args centrado `0.5`, alinhamento de borda `0`/`1`, 3 args, 2 args, 1 arg) até `numTransitions` aumentar.

### 3.4. Drag & Drop para a Timeline via `.albertbricks`
Painéis CEP não suportam Drag & Drop nativo de efeitos ou `.mogrt` diretamente; aceitam apenas arquivos (`com.adobe.cep.dnd.file.0`). A solução no Albert funciona assim:
1. Em `onDragStart` (`AssetGrid.tsx` ou `EffectsPanel.tsx`), o cliente cria um arquivo JSON `.albertbricks` minúsculo em `%LOCALAPPDATA%\Albert\temp\` via `bricksBuilder.ts` (`durationSeconds: 0.034` para efeitos/transições — 1 frame; `hasVideo`/`hasAudio` adequados) e coloca o caminho em `e.dataTransfer.setData('com.adobe.cep.dnd.file.0', bricksPath)`.
2. O plugin nativo [`Albert_BricksImporter.prm`](file:///D:/Albert/native/bricks-importer/src/AlbertBricksImporter.cpp) faz o Premiere aceitar o drop na timeline como um clipe transparente/silencioso temporário.
3. Assim que o usuário solta o mouse, o navegador dispara `onDragEnd` no painel CEP → `finishBricksDrop` ou `finishEffectBricksDrop` chama o ExtendScript (`dropBricks` ou `dropBricksEffect`):
   - Localiza o clipe `.albertbricks` na timeline (`findBricksClips`), anota trilha + `foundStartTicks` / `endTicks` / `dropCenterTicks`.
   - Chama `qe.project.undo()` (e limpa sobras caso necessário) para remover o placeholder sem sujar o histórico.
   - Para MOGRTs: importa o `.mogrt` exato na posição/trilha (`seq.importMGT`).
   - Para efeitos/transições: busca o clipe subjacente no `dropCenterTicks` (com fallback para trilhas adjacentes caso caia numa trilha vazia logo acima), seleciona o clipe e aplica os efeitos/presets (usando esquerda/direita do ponto médio do clipe para definir borda `start`/`end` de transições).
4. O bloco `finally` no cliente apaga o arquivo `.albertbricks` temporário via `removeBricksTempFileSafe`.

---

## 4. Regras Rígidas de Código & Armadilhas Conhecidas

### 4.1. ExtendScript ES3 (`src/jsx/*.ts`)
O bundler [`scripts/build-jsx.mjs`](file:///D:/Albert/scripts/build-jsx.mjs) e o teste [`tests/jsxEs3Build.test.ts`](file:///D:/Albert/tests/jsxEs3Build.test.ts) **bloqueiam** o build se existir qualquer item abaixo no bundle `dist/jsx/albert-ppro.jsx`:
- Zero diagnósticos de parse em `ScriptTarget.ES3`.
- Zero *trailing commas* em objetos ou arrays.
- Zero `try { ... } finally { ... }` sem cláusula `catch` (o motor ExtendScript do Premiere lança erro de sintaxe!).
- Zero operadores ternários aninhados (`a ? b : c ? d : e`).
- Zero palavras reservadas ES3 usadas como nome de variável ou propriedade literal (`.delete`, `.default`, `.export`, etc. — usar `['delete']` ou renomear).
- Zero bytes não-ASCII no arquivo final (strings com acentos devem passar por `escapeNonAsciiStrings` ou `\uXXXX`).
- Nunca usar `JSON.parse`/`JSON.stringify` nativos (usar `jsonParse`/`jsonStringify` de `jsonPolyfill.ts`), `Object.keys`, `Array.map/filter/find`, `let`/`const`, arrow functions `=>` ou `class` dentro de `src/jsx/`.
- Nunca usar `Math.random()` ou `Date.now()` em lógica determinística por frame.

### 4.2. CEP & Ambiente Local
- **`manifest.xml`:** Nunca inserir `<ScriptPath>` (deadlock conhecido no PlugPlug).
- **Dados do Usuário:** Arquivos reais do usuário vivem em `%LOCALAPPDATA%\Albert\` (`config.json`, `effect-presets.json`, etc.). **Nunca apagar ou sobrescrever `effect-presets.json`** durante testes automatizados ou scripts de debug!
- **Caliber / Workspaces:** `C:\Users\dejot\AGENTS.md` refere-se a outro projeto (`my-video`), não ao `D:\Albert`. Não execute `caliber refresh` dentro de `D:\Albert`.

---

## 5. Comandos de Build, Deploy e Testes

```powershell
Set-Location D:\Albert

# Typecheck + build client (Vite IIFE) + build JSX ES3
npm run build

# Build completo + cópia para dist/cep-stage e %APPDATA%\Adobe\CEP\extensions\com.albert.premiere
npm run deploy

# Suíte completa Vitest (14 arquivos, 49 testes em environment: 'node')
npx vitest run
```

**Verificação recomendada após todo `npm run deploy`:**
```powershell
# Confirmar que dist/jsx e o diretório instalado no CEP têm exatamente o mesmo hash
(Get-FileHash "D:\Albert\dist\jsx\albert-ppro.jsx" -Algorithm SHA256).Hash
(Get-FileHash "$env:APPDATA\Adobe\CEP\extensions\com.albert.premiere\jsx\albert-ppro.jsx" -Algorithm SHA256).Hash
```

**Recompilação do Importer Nativo C++ (só se alterar `native/bricks-importer/src/`):**
```powershell
cd D:\Albert\native\bricks-importer
cmake -B build -A x64
cmake --build build --config Release
.\build\Release\albert_bricks_parser_test.exe
# Requer PowerShell Administrador para copiar para MediaCore:
# C:\Program Files\Adobe\Common\Plug-ins\7.0\MediaCore\Albert_BricksImporter.prm
```

---

## 6. Playbook de Investigação para Agentes de Debug

Quando o usuário reportar um bug que ocorre **dentro do Premiere Pro** (e os testes unitários mockados em `tests/` estiverem passando), siga este protocolo em vez de chutar APIs:

### Passo 1 — Conferir Versão Real Carregada no Premiere (Client × Host)
- Compare o texto exato do banner/erro no print do usuário com o texto atual em `src/client/` e `src/jsx/`.
- **Caso real já ocorrido neste repo:** Se o banner da UI mostra mensagem nova de `useAlbertStore.ts`, mas a string vinda do ExtendScript (`skippedComponents`) não tem sufixo novo adicionado em `effectsHost.ts`, significa que o client atualizado ainda está falando com um **host JSX em cache** na memória do Premiere, ou `ensureHostInitialized()` falhou no boot deixando o `$` anterior ativo e `hostReady = false` (sintoma típico: aba **Efeitos** mostra **`Efeitos (0)`** mesmo conectado).
- Cheque também todas as pastas de extensões CEP da máquina para garantir que não haja instalação duplicada conflitante:
  - `%APPDATA%\Adobe\CEP\extensions\` (onde o `deploy-cep.mjs` instala)
  - `C:\Program Files (x86)\Common Files\Adobe\CEP\extensions\`
  - `C:\Program Files\Common Files\Adobe\CEP\extensions\`
  - `C:\Program Files\Adobe\Adobe Premiere Pro 2027\CEP\extensions\`

### Passo 2 — Verificar APIs Reais do Premiere Pro 27 no Binário e Dicionários
A documentação pública de ExtendScript da Adobe é incompleta/desatualizada para Premiere 27 (especialmente após a integração nativa do Film Impact e novas camadas UXP). **Antes de assumir nomes de métodos, propriedades ou nomes de plugins**, inspecione localmente:

1. **Dicionários e Plugins de Efeitos/Transições:**
   - Film Impact integrado: `C:\Program Files\Adobe\Adobe Premiere Pro 2027\PlugIns\Common\FilmImpact\`
   - Nomes localizados reais (chave `$$$/FilmImpact/Plugin/...`): `C:\Program Files\Adobe\Adobe Premiere Pro 2027\Dictionaries\en_US\zdictionary_FI_en_US.dat` e `zdictionary_PPRO_en_US.dat`
   - Plugins terceiros (Boris/BCC, Sapphire, Red Giant, etc.): `C:\Program Files\Adobe\Common\Plug-ins\7.0\MediaCore\`
2. **Reflexão C++ das classes `ScriptLayerPPro` (DOM) e `ScriptLayerPProQE` (QE):**
   Busque strings em `C:\Program Files\Adobe\Adobe Premiere Pro 2027\Adobe Premiere Pro.exe` em blocos com Node (`Buffer.indexOf`) — já validado nesta investigação:
   - **DOM `Track`:** tem `clips`, `isTargeted`, `setTargeted`, `insertClip`, `overwriteClip` (não tem `transitions`).
   - **DOM `TrackItem`:** tem `parentTrackIndex`, `isSelected`, `setSelected`, `ComponentCollection`, `getLinkedItems`, `isMGT`, `getMGTComponent`.
   - **`QETrack`:** tem `getItemAt`, **`getTransitionAt`**, **`numTransitions`**, `getComponentAt`, `numComponents`, `razor`, `setLock`, `setSyncLock`.
   - **`QETrackItem`:** tem `addVideoEffect`, `addTransition` (strings default adjacentes `"0"` e `"2;00"`), `removeEffects`, `remove`, `setStartPosition`, `setEndPosition`, `startPercent`, `setStartPercent`, `endPercent`, `setEndPercent`, `reverse`, `setReverse`.
   - **`QEComponent`:** tem `getParamList`, `getParamKeyframes`, `getParamValue`, `getParamControlValue`, `setParamValue`.
   - **Nota:** Classes descritas como `VideoTransitionTrackItem`, `createAddVideoTransitionAction` no executável pertencem à API **UXP (`premierepro`)**, não ao ExtendScript CEP (`app`/`qe`) — não misturar as duas APIs ao escrever código para `src/jsx/`.

### Passo 3 — Isolar Falha em `.prfpset` vs QE Lookup vs `addTransition`
1. Inspecione o preset problemático direto em `C:\Users\dejot\Documents\Adobe\Premiere Pro\27.0\Profile-dejot\Effect Presets and Custom Items.prfpset` usando Node para ver `<Name>`, `<MatchName>`, `<FilterMatchName>`, `<TransitionDuration>` e `<DisplayName>` exatos.
2. Em `tests/effectsHost.test.ts`, adicione um cenário reproduzindo o comportamento exato do Premiere (ex.: `domTrack.transitions === undefined`, `QETrack` com `numTransitions`, retorno `{ name: "" }` em lookups inválidos, ou rejeição de assinatura no `addTransition`) rodando contra o bundle real `dist/jsx/albert-ppro.jsx` via `vm.runInNewContext`.
3. Se o comportamento real do Premiere ainda estiver opaco (ex.: exatamente o que `qe.project.getVideoTransitionList()` ou `qeItem.addTransition(...)` retorna/recusa em tempo de execução), exponha diagnósticos explícitos no erro retornado à UI (ou um campo de debug temporário no retorno JSON de `initialize` / `applyEffectStackPreset`) para que o print do usuário mostre os valores vivos sem precisar adivinhar.

---

## 7. Status Atual do Repositório e Investigação Aberta

Últimos commits verificados em `main`:
- `5232a64`: Parser de transições em `.prfpset`, suporte inicial a `addTransition`, seletor de borda e Drag & Drop `.albertbricks` para efeitos/presets.
- `fa6f0c3`: Rejeição de wrappers QE vazios `{ name: "" }`, contagem via `QETrack.numTransitions` / `getTransitionAt`, fallback cross-track no drop e drag pill compacto (`0.034s`).
- `899df88`: Bump do host para `2026-12-03-v15`, auto-reload por `jsxStamp` (`size:mtimeMs`), chamada de `ensureHostInitialized()` em `refreshEffectsCatalog` e busca prioritária pela lista do QE (`getVideoTransitionList`) antes de fallback direto.

**Suite verificada no estado atual:** `14/14` arquivos de teste e `49/49` testes passando (`npx vitest run`), `npm run deploy` limpo, SHA-256 sincronizado (`DF5ED12DD3D1411DECA6B1EB5F3858BBE3CB6F06CE82F4B0F2EC9A3F1851B588`).

### Problema Aberto Registrado nos Prints Mais Recentes
Mesmo após o commit `899df88`, os prints enviados pelo usuário em sequência mostraram dois sintomas críticos ao tentar aplicar/arrastar o preset **`Push UP`** no clipe `"asnimação.mp4"`:
1. A aba **Efeitos** apareceu zerada como **`Efeitos (0)`** (indicando que `refreshEffectsCatalog()` falhou ou não chegou a popular após inicialização do host).
2. Ambos os caminhos exibiram mensagens sem o sufixo diagnóstico adicionado em `fa6f0c3`/`899df88`:
   - Clique em **Aplicar**: `Preset "Push UP": nenhum efeito aplicado (Push).`
   - Drag & Drop: `Nenhum componente do preset pôde ser aplicado em "asnimação.mp4" (Push).`

**O que o próximo agente deve verificar imediatamente:**
1. **Por que o host `v15` não refletiu os sufixos `(não encontrado)` / `(borda recusou transição)` e por que `Efeitos` zerou para `(0)`:**
   - Investigar [`cepBridge.ts`](file:///D:/Albert/src/client/cepBridge.ts) (`forceReloadHostJsx`, `ensureHostInitialized`, `resolveExtensionJsxFile`) e [`useAlbertStore.ts`](file:///D:/Albert/src/client/state/useAlbertStore.ts) (`initialize`, `refreshEffectsCatalog`) durante um reload real no Premiere:
     - Verificar se `forceReloadHostJsx()` falha silenciosamente quando `$.evalFile` / fallback inline encontra algum objeto pré-existente no `$` ou erro de path CEP (`getSystemPath('extension')` retornando encoding/barras específicas no Windows).
     - Verificar se `$.evalFile` dentro do Premiere estava lançando erro ou retornando algo inesperado e deixando `hostReady = false` (o que explicaria `Efeitos (0)`), enquanto uma instância antiga (`v14`) permanecia ativa em `$.albert` e respondia normalmente às chamadas subsequentes de `callJsx` (`!first.evalError`).
   - Adicionar telemetria/indicador visível na UI (ex.: versão e `jsxStamp` ativos do host no `SettingsModal` ou rodapé/status banner + erro completo caso `forceReloadHostJsx` ou `getInstalledEffects` falhem) para confirmar em 1 print se `v15+` realmente executou dentro do Premiere.
2. **Testar em runtime real a assinatura exata de `addTransition` para `Push` (Film Impact integrado no Premiere 27):**
   - Confirmado o carregamento real do host atualizado no Premiere, capturar e exibir em erro/log diagnóstico:
     - Os itens reais retornados por `qe.project.getVideoTransitionList()` contendo `Push` / `Impact`.
     - O retorno real de `qe.project.getVideoTransitionByName(...)` (se `.name` existe ou não).
     - Qual variante de `qeItem.addTransition(...)` realmente cria item em `qeTrack.numTransitions` para transições integradas Film Impact e nativas (incluindo bordas de clipe único sem adjacência vs cortes entre dois clipes).
   - Se a API ExtendScript QE do Premiere 27 não suportar aplicar transições Film Impact via `QETrackItem.addTransition` (por restrição interna da engine do Premiere com efeitos/transições novas), investigar a ponte UXP (`createAddVideoTransitionAction` vista no binário) ou alternativas suportadas pelo Premiere 27.
