# Albert — O Mordomo Particular da Sua Ilha de Edição

> *"A mesa está posta, as ferramentas estão polidas e o primeiro corte já pode começar."*

Todo grande ofício fica melhor quando existe alguém atento nos bastidores para preparar o terreno antes mesmo de você pedir. O **Albert** nasceu exatamente dessa ideia: ser um **mordomo pessoal dentro do Adobe Premiere Pro** — discreto, rápido, incansável e equipado para cuidar das tarefas repetitivas ou travadas do dia a dia enquanto você foca no ritmo, na narrativa e na montagem.

Em vez de obrigar o editor a caçar presets em listas intermináveis, brigar com controles engessados de MOGRT, desenhar curvas quadro a quadro na mão ou espalhar dez painéis soltos pela tela, o Albert reúne tudo em uma **única suíte acolchoada, acoplável e divisível**, substituindo fluxos nativos limitados por ferramentas feitas sob medida para quem vive na timeline.

Cada ala do Albert carrega o vocabulário e o cuidado de uma casa bem servida:

- **Concierge (`Ctrl+Alt+K` / `Ctrl+Shift+P`) — O Mordomo na Recepção:** basta chamá-lo pelo atalho para pedir qualquer coisa em voz baixa. Busca instantânea com tolerância a erros e *camelCase* que localiza efeitos, transições, *Plates*, ações do *Valet* e *Trays* — priorizando o que você mais costuma pedir.
- **Valet & Trays — A Equipe de Linha de Frente e as Bandejas Prontas:** botões configuráveis em páginas **Normal / Alt / Shift** com 14 ferramentas cirúrgicas de timeline (`New Seq`, `Adj Layer`, `Solid`, `Text MOGRT`, `Nest`, `Freeze + Clipboard`, `Paste Image`, `Flip`, `Remove Ease`, `Fill Frame`, `Close Gaps`, `Marker`, `Anchor Center`, `Stagger`), além de **Trays** portáteis que capturam conjuntos inteiros de clipes e efeitos para servi-los de volta com um clique.
- **Browse — A Biblioteca com Lupa e Vitrine Viva:** navegação recursiva de `.mogrt`, vídeos, imagens e áudios em layout largo ou empilhado com splitter redimensionável, thumbnails animados/waveforms gerados via **FFmpeg**, drag-and-drop nativo e fixação direta de `.mogrt` no *Valet*.
- **Edit, Effect Controls & Plates — Alfaiataria de Precisão:** edição sincronizada de até 8 MOGRTs selecionados na timeline (incluindo menus **Dropdown** nativos extraídos do `definition.json` / `.aegraphic`), ajuste granular de parâmetros e keyframes no *Effect Controls* e cadeias inteiras de efeitos servidas em **Plates** — inclusive importando `.prfpset` nativos do Premiere.
- **Curves — O Ateliê de Movimento:** onde a interface padrão de velocidade do Premiere exige paciência artesanal, o Albert entrega um editor visual **d3** de curvas `cubic-bezier` com suporte a *overshoot*, preview animado em tempo real e *baking* determinístico alinhado ao grid de frames.
- **Etiquette — Tratamento Acústico de Gala:** exportação WAV PCM 24-bit e normalização DSP em duas passadas (LUFS alvo, True Peak, filtro passa-alta e supressão de ruído) em pastas portáteis por projeto, devolvendo o áudio tratado direto para a timeline.
- **Folio — O Caderno de Anotações da Ilha:** notas em Markdown portáteis (por projeto e gerais), edição em blocos visuais ou `.md` bruto, listas de tarefas agregadas, imagens locais e chips clicáveis de timecode que levam você direto ao frame e à sequência no Premiere.
- **Albert Updater — Sempre Impecável sem Parar o Expediente:** checagem de novas versões via **GitHub Releases** com validação `SHA-256` e troca atômica offline após o encerramento do Premiere, preservando todos os seus dados e configurações.

---

## Onde o Albert Eleva o Fluxo Nativo do Premiere

| Necessidade na Edição | Fluxo Nativo Comum | Como o Albert Serve Melhor |
|---|---|---|
| **Organização de Painéis** | Janelas soltas ocupando espaço fixo no workspace do Premiere | **Workspace Divisível** interno (splits H/V ilimitados, drag-and-drop de abas, layouts salvos e paleta de comandos `Ctrl+K`) |
| **Acesso a Efeitos & Ações** | Navegação manual em pastas do *Effects* e múltiplos cliques | **Concierge** estilo Spotlight + **Valet** com 3 camadas (*Normal / Alt / Shift*) |
| **Animação & Curvas** | Ajuste manual de handles no *Effect Controls* sem curva numérica reutilizável | **Curves** com editor `cubic-bezier`, presets, *overshoot*, *baking* exato por frame e reversão limpa |
| **Presets & Reuso de Timeline** | `.prfpset` opacos ou copiar/colar manual entre sequências | **Plates** estruturados + **Trays** portáteis por projeto com cálculo anti-colisão de trilhas |
| **Edição em Lote de MOGRTs** | Editar texto/controles um clipe por vez no *Essential Graphics* | **Edit** sincronizado para até 8 MOGRTs simultâneos com dropdowns reais e presets salvos |
| **Diálogos & Notas de Corte** | Softwares externos para tratar voz e anotar revisões | **Etiquette** (DSP WAV 24-bit integrado) + **Folio** com timecode chips clicáveis |

---

## Demonstrações Funcionais

### 1. Workspace Divisível & Drag-and-Drop de Abas
![Albert Workspace Tiling](docs/assets/albert-tiling.gif)

### 2. Browse Redimensionável (Split Horizontal & Empilhado)
![Albert Browse Resizable](docs/assets/albert-browse-resizable.gif)

### 3. Edit — Controles de MOGRT & Menus Dropdown
![Albert Edit e Menus Dropdown](docs/assets/albert-edit-dropdowns.gif)

### 4. Effects, Effect Controls & Plates
![Albert Effects e Plates](docs/assets/albert-effects-plates.gif)

### 5. Curves — Editor Bezier & Transform Baking
![Albert Curves Editor](docs/assets/albert-curves.gif)

### 6. Concierge — Busca Spotlight (Efeitos, Plates, Valet & Trays)
![Albert Concierge Spotlight](docs/assets/albert-concierge.gif)

### 7. Etiquette — Nivelador WAV 24-bit em Duas Passadas
![Albert Etiquette Nivelador](docs/assets/albert-etiquette.gif)

### 8. Folio — Caderno Markdown Portátil & Timecode Chips
![Albert Folio Notas e Timecodes](docs/assets/albert-folio.gif)

### 9. Valet & Trays — Botões Configuráveis (Normal/Alt/Shift) & Bandas Multi-Clipe
![Albert Valet e Trays](docs/assets/albert-valet-trays.gif)

### 10. Configurações, Atalhos & Albert Updater
![Albert Configurações e Updater](docs/assets/albert-settings-updater.gif)

---

## Especificações Técnicas & Arquitetura (`com.albert.premiere`)

Extensão **Adobe CEP 11** pessoal e 100% original para **Adobe Premiere Pro** (React 18 + TypeScript + Zustand + d3 + `bezier-easing` + Node `--enable-nodejs --mixed-context` + ExtendScript ES3):

| Camada | Diretório | Responsabilidade |
|---|---|---|
| **Shared Engines** | `src/shared/` | Busca do **Concierge** (`conciergeSearch.ts`), matemática Bezier (`curvesMath.ts`, `curvesTransform.ts`), WAV 24-bit & DSP (`etiquetteWav.ts`, `etiquetteDsp.ts`), Markdown do **Folio** (`folioMarkdown.ts`), layout anti-colisão do **Trays** (`traysLayout.ts`), validação de updates (`updaterRules.ts`), atalhos (`shortcuts.ts`) e contratos compartilhados (`types.ts`). |
| **Node Backend** | `src/node/` | Persistência atômica e **Plates** (`configStore.ts`, `atomicFs.ts`), perfis **Valet** (`valetStore.ts`), perfis portáteis **Trays** (`trayStore.ts`), `.prproj` sintético (`valetPrprojBuilder.ts`), ponte clipboard PNG (`clipboardImageBridge.ts`), updater/staging (`updaterStore.ts`), parser `.prfpset` (`prfpsetParser.ts`), scanner/previews FFmpeg (`libraryScanner.ts`, `previewGenerator.ts`, `mogrtParser.ts`), **Etiquette** (`etiquetteRunner.ts`) e **Folio** (`folioStore.ts`). |
| **ExtendScript ES3** | `src/jsx/` | Módulos compilados para ES3 estrito em `dist/jsx/albert-ppro.jsx` com verificação AST (`scripts/es3Validator.mjs`): `importer.ts`, `selectionEditor.ts`, `curvesHost.ts`, `effectsHost.ts`, `etiquetteHost.ts`, `folioHost.ts`, `valetToolsHost.ts`, `traysHost.ts`, `hostUtils.ts` e ponto único `$.albert` (`index.ts`). |
| **Frontend CEP** | `src/client/` | UI React 18 + Zustand (`useAlbertStore.ts`), gerenciador BSP/splits e indexação Concierge (`workspace/`), painéis modulares (`components/`) e ponte CEP (`cepBridge.ts`) com checagem de versão sincronizada (`ALBERT_HOST_VERSION` == `EXPECTED_HOST_VERSION`). |
| **Release & Swap** | `scripts/` | Build ES3 (`build-jsx.mjs`, `es3Validator.mjs`), empacotamento release (`pack-zxp.mjs`), deploy CEP local (`deploy-cep.mjs`) e swap atômico desanexado Windows (`albert-swap.ps1`). |
| **Extras** | `ae-tools/`, `native/` | `ae-tools/create_albert_starter_pack.jsx` (starter pack de 9 MOGRTs para After Effects) e `native/bricks-importer/` (projeto CMake C++ desacoplado). |

---

## Como o Curves Funciona (Baking & Seleção no Premiere)

- **Limitação da API do Premiere Pro (Baking):** a API ExtendScript do Premiere não expõe controle programático confiável de handles Bezier em todos os parâmetros. O **Albert Curves** avalia `bezier-easing(x1, y1, x2, y2)` ao longo do segmento `A(tA, vA) → B(tB, vB)`, alinhado ao grid de frames via `videoFrameRate` (`254016000000` ticks/s), preenchendo amostras lineares exatas entre `A` e `B` em propriedades escalares e 2D (`Position`, `Scale`, `Rotation`, `Opacity`).
- **Metadados & Restauração:** os keyframes originais (tempos, valores e interpolação) são preservados antes do baking para permitir reversão limpa tanto via **Restaurar / Excluir Keyframes** quanto via `Ctrl+Z` no Premiere.

---

## Instalação, Desenvolvimento, Testes & Deploy

### Instalação Rápida (Release)
1. Baixe `Albert-1.0.0.zip` na página de [Releases](https://github.com/willzmkv/Albert/releases/latest) (ou use a seção **Atualizações** em **Configurações** quando o Albert já estiver instalado).
2. Extraia o conteúdo para `%APPDATA%\Adobe\CEP\extensions\com.albert.premiere\`.
3. Habilite o modo debug CEP (`PlayerDebugMode = 1` em `HKCU:\Software\Adobe\CSXS.9..13`) caso utilize o pacote não assinado e abra **Premiere Pro > Window > Extensions > Albert**.

### Desenvolvimento a partir do Código-Fonte

```powershell
cd D:\Albert
npm install
npm test          # Vitest (engines compartilhados, stores Node, client e validador ES3)
npm run typecheck # Verificação TypeScript estrita
npm run pack      # Gera dist/release/Albert-<versão>.zip, .sha256 e albert-update.json
npm run deploy    # Build offline + bundle ES3 + deploy no CEP do usuário
```

- `npm run deploy` compila TypeScript, empacota `dist/client/` (validando zero URLs remotas no HTML para funcionamento 100% offline), gera `dist/jsx/albert-ppro.jsx`, prepara `dist/cep-stage/` e implanta em `%APPDATA%\Adobe\CEP\extensions\com.albert.premiere\` (incluindo `scripts/albert-swap.ps1` e `package.json`, preservando eventuais binários em `vendor/`).
- `npm run pack` gera o pacote ZIP versionado, sidecar `.sha256` e manifesto `albert-update.json` prontos para publicação em GitHub Releases ou instalação local pela seção **Atualizações** em **Configurações**.
- **FFmpeg:** recomendado no `PATH` (ou apontado em **Configurações**) para geração de thumbnails/waveforms no Browse e renderização/normalização 24-bit no **Etiquette**.

---

## Empacotamento Assinado `.zxp` (Opcional via `ZXPSignCmd`)

```powershell
# 1. Certificado autoassinado (uma única vez)
ZXPSignCmd -selfSignedCert BR SP Albert Dev dev@example.com "minha-senha" D:\Albert\dist\albert-cert.p12

# 2. Empacotar e assinar a partir de dist/cep-stage
npm run deploy
ZXPSignCmd -sign D:\Albert\dist\cep-stage D:\Albert\dist\Albert.zxp D:\Albert\dist\albert-cert.p12 "minha-senha" -tsa http://timestamp.digicert.com
```
