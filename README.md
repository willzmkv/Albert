# Albert — Adobe Premiere Pro CEP Extension (`com.albert.premiere`)

Extensão CEP pessoal e 100% original para **Adobe Premiere Pro** (React 18 + TypeScript + Zustand + d3 + `bezier-easing` + Node `--enable-nodejs --mixed-context` + ExtendScript ES3), reunindo em um workspace divisível com tema escuro:

- **Workspace Divisível & Layouts:** painéis acopláveis em splits horizontais e verticais, drag-and-drop de abas entre grupos, presets prontos (*Estúdio*, *Effect Controls + Curves*, *Etiquette + Folio*, etc.) e salvamento de layouts personalizados.
- **Browse Redimensionável:** navegação recursiva de `.mogrt`, vídeos, imagens e áudios com splitter redimensionável em layouts largos e empilhados, geração de thumbnails/WebM/WebP/waveforms com **FFmpeg**, drag-and-drop CEP nativo, inserção em trilha livre e fixação direta de `.mogrt` no **Valet**.
- **Edit (MOGRTs + Dropdowns Reais):** edição sincronizada de até 8 MOGRTs selecionados na timeline com texto/fontes do sistema, sliders, cores, Point2D, presets salvos e menus **Dropdown** nativos extraídos via `menucontent` do `definition.json` ou fallback direto do `.aegraphic` (RIFX/CCtl).
- **Effects, Effect Controls & Plates:** catálogo de efeitos/transições nativos e plug-ins de terceiros, importação/parser avançado de `.prfpset` (canais de áudio e âncoras *In* / *Out* / *Scale*), salvamento de cadeias de efeitos em **Plates** (retrocompatível com presets legados `"Albert Stacks"`), edição granular de parâmetros, remoção de keyframes e botão *"Fixar no Valet"*.
- **Curves (Bezier Baker + Timeline):** editor visual **d3** de curvas `cubic-bezier(x1, y1, x2, y2)` com suporte a *overshoot*, baking determinístico alinhado ao grid de frames do Premiere, preview animado em tempo real, presets reutilizáveis, exclusão de keyframes e restauração de segmento (`Reset segment`).
- **Concierge (`Ctrl+Alt+K` / `Ctrl+Shift+P`):** Spotlight instantâneo com atalhos personalizáveis em **Configurações**, busca tolerante a *camelCase*, iniciais e erros de digitação, bônus temporal por frequência de uso e execução direta de efeitos, transições, **Plates**, ferramentas do **Valet** e **Trays**.
- **Etiquette (Nivelador WAV 24-bit):** exportação PCM 24-bit RIFF/RF64 e normalização DSP em duas passadas (LUFS alvo configurável + True Peak, filtro passa-alta e supressão de ruído) com pastas portáteis por projeto (`<prproj>/Etiquette/`) e reinserção segura na timeline.
- **Folio (Caderno de Edição Portátil):** notas Markdown por projeto (`<prproj>/Folio/`) e gerais (`Documentos/Folio/Geral/`), edição visual em blocos ou `.md` bruto, chips clicáveis de timecode e sequência do Premiere, listas de tarefas agregadas e imagens locais em `imagens/`.
- **Valet & Trays (Ações Rápidas e Bandas Reutilizáveis):** grade ou barra compacta acoplável com páginas dinâmicas **Normal** / **Alt** / **Shift**, 14 ferramentas rápidas de timeline (`New Seq`, `Adj Layer` e `Solid` via `.prproj` sintético, `Text MOGRT`, `Nest`, `Freeze + Clipboard`, `Paste Image`, `Flip`, `Remove Ease`, `Fill Frame`, `Close Gaps`, `Marker`, `Anchor Center`, `Stagger`), fixação de efeitos/presets/Plates/MOGRTs/Trays e captura + inserção multi-clipe portátil (**Trays** Gerais e por Projeto).
- **Albert Updater:** verificação remota de manifesto `albert-update.json` via **GitHub Releases** (`willzmkv/Albert`) com allowlist de hosts + validação `SHA-256` contra *zip-slip*, empacotamento via `npm run pack` e instalação atômica offline via helper PowerShell desanexado (`scripts/albert-swap.ps1`) com preservação de `vendor/` e rollback automático.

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

## Arquitetura Resumida

| Camada | Diretório | Responsabilidade |
|---|---|---|
| **Shared Engines** | `src/shared/` | Busca do **Concierge** (`conciergeSearch.ts`), matemática Bezier (`curvesMath.ts`, `curvesTransform.ts`), WAV 24-bit & DSP (`etiquetteWav.ts`, `etiquetteDsp.ts`), Markdown do **Folio** (`folioMarkdown.ts`), layout anti-colisão do **Trays** (`traysLayout.ts`), validação de updates (`updaterRules.ts`), atalhos (`shortcuts.ts`) e contratos compartilhados (`types.ts`). |
| **Node Backend** | `src/node/` | Persistência atômica e **Plates** (`configStore.ts`, `atomicFs.ts`), perfis **Valet** (`valetStore.ts`), perfis portáteis **Trays** (`trayStore.ts`), `.prproj` sintético (`valetPrprojBuilder.ts`), ponte clipboard PNG (`clipboardImageBridge.ts`), updater/staging (`updaterStore.ts`), parser `.prfpset` (`prfpsetParser.ts`), scanner/previews FFmpeg (`libraryScanner.ts`, `previewGenerator.ts`, `mogrtParser.ts`), **Etiquette** (`etiquetteRunner.ts`) e **Folio** (`folioStore.ts`). |
| **ExtendScript ES3** | `src/jsx/` | Módulos compilados para ES3 estrito em `dist/jsx/albert-ppro.jsx` com verificação AST (`scripts/es3Validator.mjs`): `importer.ts`, `selectionEditor.ts`, `curvesHost.ts`, `effectsHost.ts`, `etiquetteHost.ts`, `folioHost.ts`, `valetToolsHost.ts`, `traysHost.ts`, `hostUtils.ts` e ponto único `$.albert` (`index.ts`). |
| **Frontend CEP** | `src/client/` | UI React 18 + Zustand (`useAlbertStore.ts`), gerenciador BSP/splits e indexação Concierge (`workspace/`), painéis modulares (`components/`) e ponte CEP (`cepBridge.ts`) com checagem de versão sincronizada (`ALBERT_HOST_VERSION` == `EXPECTED_HOST_VERSION`). |
| **Release & Swap** | `scripts/` | Build ES3 (`build-jsx.mjs`, `es3Validator.mjs`), empacotamento release (`pack-zxp.mjs`), deploy CEP local (`deploy-cep.mjs`) e swap atômico desanexado Windows (`albert-swap.ps1`). |
| **Extras** | `ae-tools/`, `native/` | `ae-tools/create_albert_starter_pack.jsx` (starter pack de 9 MOGRTs para After Effects) e `native/bricks-importer/` (projeto CMake C++ desacoplado). |

---

## Como o Curves funciona (Baking & Seleção no Premiere)

- **Limitação da API do Premiere Pro (Baking):** a API ExtendScript do Premiere não expõe controle programático confiável de handles Bezier em todos os parâmetros. O **Albert Curves** avalia `bezier-easing(x1, y1, x2, y2)` ao longo do segmento `A(tA, vA) → B(tB, vB)`, alinhado ao grid de frames via `videoFrameRate` (`254016000000` ticks/s), preenchendo amostras lineares exatas entre `A` e `B` em propriedades escalares e 2D (`Position`, `Scale`, `Rotation`, `Opacity`).
- **Metadados & Restauração:** os keyframes originais (tempos, valores e interpolação) são preservados antes do baking para permitir reversão limpa tanto via **Restaurar / Excluir Keyframes** quanto via `Ctrl+Z` no Premiere.

---

## Desenvolvimento, Testes, Empacotamento e Deploy Local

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
- Habilite o modo debug CEP (`PlayerDebugMode = 1` em `HKCU:\Software\Adobe\CSXS.9..13`) para carregar a extensão sem assinatura em **Premiere Pro > Window > Extensions > Albert**.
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
