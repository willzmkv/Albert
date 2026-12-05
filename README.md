# Albert — Adobe Premiere Pro CEP Extension (`com.albert.premiere`)

Extensão CEP pessoal e 100% original para **Adobe Premiere Pro** (React 18 + TypeScript + Zustand + d3 + `bezier-easing` + Node `--enable-nodejs --mixed-context` + ExtendScript ES3), reunindo em um workspace divisível com tema escuro:

- **Workspace Divisível & Layouts:** painéis acopláveis em splits horizontais e verticais, drag-and-drop de abas entre grupos, presets prontos (*Estúdio*, *Effect Controls + Curves*, *Etiquette + Folio*, etc.) e salvamento de layouts personalizados.
- **Concierge (`Ctrl+Alt+K` / `Ctrl+Shift+P`):** Spotlight instantâneo com atalhos personalizáveis em **Configurações**, busca tolerante a *camelCase*, iniciais e erros de digitação, bônus temporal por frequência de uso e filtros por categoria (*Tudo*, *Efeitos*, *Transições*, *Presets & Plates*, *Áudio*, *Favoritos*, *> Comandos*).
- **Browse & Edit:** navegação recursiva de `.mogrt`, vídeos, imagens e áudios, geração de thumbnails/WebM/WebP/waveforms com **FFmpeg**, drag-and-drop CEP nativo, inserção em trilha livre, substituição preservando textos/cores e edição sincronizada de até 8 MOGRTs selecionados.
- **Effects, Effect Controls & Plates:** catálogo de efeitos/transições nativos e plug-ins de terceiros, importação/parser avançado de `.prfpset` (incluindo mapeamento de canais de áudio e âncoras), salvamento de cadeias de efeitos em **Plates** (retrocompatível com presets legados `"Albert Stacks"`), edição granular de parâmetros e remoção/restauração de keyframes.
- **Curves (Bezier Baker + Timeline):** editor visual **d3** de curvas `cubic-bezier(x1, y1, x2, y2)` com suporte a *overshoot*, baking determinístico alinhado ao grid de frames do Premiere, preview animado em tempo real, presets reutilizáveis, exclusão de keyframes e restauração de segmento (`Reset segment`).
- **Etiquette (Nivelador WAV 24-bit):** exportação PCM 24-bit RIFF/RF64 e normalização DSP em duas passadas (LUFS alvo configurável + True Peak, filtro passa-alta e supressão de ruído) com pastas portáteis por projeto (`<prproj>/Etiquette/`) e reinserção segura na timeline.
- **Folio (Caderno de Edição Portátil):** notas Markdown por projeto (`<prproj>/Folio/`) e gerais (`Documentos/Folio/Geral/`), edição visual em blocos ou `.md` bruto, chips clicáveis de timecode e sequência do Premiere, listas de tarefas agregadas e imagens locais em `imagens/`.

---

## Capturas Reais do Painel

### Workspace Divisível — Tiling Window Management (Splits, Drag & Dock, Zoom)
![Albert Tiling Window Management](docs/assets/albert-tiling.gif)

### Estúdio (Browse + Effects / Plates + Curves)
![Albert Estúdio — Workspace 3 Painéis](docs/assets/albert-studio.png)

### Concierge — Spotlight Instantâneo
![Albert Concierge — Busca Rápida Animada](docs/assets/albert-concierge.gif)

### Effect Controls + Curves lado a lado
![Albert Effect Controls e Curves](docs/assets/albert-controls-curves.png)

### Etiquette (Nivelador WAV 24-bit) + Folio (Caderno Portátil)
![Albert Etiquette e Folio](docs/assets/albert-etiquette-folio.png)

---

## Arquitetura Resumida

| Camada | Diretório | Responsabilidade |
|---|---|---|
| **Shared Engines** | `src/shared/` | Busca do **Concierge** (`conciergeSearch.ts`), matemática Bezier (`curvesMath.ts`, `curvesTransform.ts`), WAV 24-bit & DSP (`etiquetteWav.ts`, `etiquetteDsp.ts`), parser/serializador Markdown do **Folio** (`folioMarkdown.ts`), atalhos customizáveis (`shortcuts.ts`) e contratos compartilhados (`types.ts`). |
| **Node Backend** | `src/node/` | Persistência atômica de configurações, **Plates** e presets (`configStore.ts`), parser `.prfpset` (`prfpsetParser.ts`), scanner/previews FFmpeg (`libraryScanner.ts`, `previewGenerator.ts`, `mogrtParser.ts`), runner do **Etiquette** (`etiquetteRunner.ts`) e caderno portátil **Folio** (`folioStore.ts`). |
| **ExtendScript ES3** | `src/jsx/` | Módulos compilados para ES3 estrito em `dist/jsx/albert-ppro.jsx` com verificação AST (`scripts/es3Validator.mjs`): `importer.ts`, `selectionEditor.ts`, `effectsHost.ts`, `curvesHost.ts`, `etiquetteHost.ts`, `folioHost.ts` e ponto único `$.albert` (`index.ts`). |
| **Frontend CEP** | `src/client/` | UI React 18 + Zustand (`useAlbertStore.ts`), gerenciador BSP/splits do Workspace (`workspace/`), painéis modulares (`components/`) e ponte CEP (`cepBridge.ts`) com checagem de versão sincronizada (`ALBERT_HOST_VERSION` == `EXPECTED_HOST_VERSION`). |
| **Extras** | `ae-tools/`, `native/` | `ae-tools/create_albert_starter_pack.jsx` (starter pack de 9 MOGRTs para After Effects) e `native/bricks-importer/` (projeto CMake C++ desacoplado). |

---

## Como o Curves funciona (Baking & Seleção no Premiere)

- **Limitação da API do Premiere Pro (Baking):** a API ExtendScript do Premiere não expõe controle programático confiável de handles Bezier em todos os parâmetros. O **Albert Curves** avalia `bezier-easing(x1, y1, x2, y2)` ao longo do segmento `A(tA, vA) → B(tB, vB)`, alinhado ao grid de frames via `videoFrameRate` (`254016000000` ticks/s), preenchendo amostras lineares exatas entre `A` e `B` em propriedades escalares e 2D (`Position`, `Scale`, `Rotation`, `Opacity`).
- **Metadados & Restauração:** os keyframes originais (tempos, valores e interpolação) são preservados antes do baking para permitir reversão limpa tanto via **Restaurar / Excluir Keyframes** quanto via `Ctrl+Z` no Premiere.

---

## Desenvolvimento, Testes e Deploy Local

```powershell
cd D:\Albert
npm install
npm test          # Vitest (engines compartilhados, stores Node e validador ES3)
npm run typecheck # Verificação TypeScript estrita
npm run deploy    # Build offline + bundle ES3 + deploy no CEP do usuário
```

- `npm run deploy` compila TypeScript, empacota `dist/client/` (validando zero URLs remotas no HTML para funcionamento 100% offline), gera `dist/jsx/albert-ppro.jsx`, prepara `dist/cep-stage/` e implanta em `%APPDATA%\Adobe\CEP\extensions\com.albert.premiere\`.
- Habilite o modo debug CEP (`PlayerDebugMode = 1` em `HKCU:\Software\Adobe\CSXS.9..13`) para carregar a extensão sem assinatura em **Premiere Pro > Window > Extensions > Albert**.
- **FFmpeg:** recomendado no `PATH` (ou apontado em **Configurações**) para geração de thumbnails/waveforms no Browse e renderização/normalização 24-bit no **Etiquette**.

---

## Empacotamento Assinado `.zxp` (Manual via `ZXPSignCmd`)

```powershell
# 1. Certificado autoassinado (uma única vez)
ZXPSignCmd -selfSignedCert BR SP Albert Dev dev@example.com "minha-senha" D:\Albert\dist\albert-cert.p12

# 2. Empacotar e assinar a partir de dist/cep-stage
npm run deploy
ZXPSignCmd -sign D:\Albert\dist\cep-stage D:\Albert\dist\Albert.zxp D:\Albert\dist\albert-cert.p12 "minha-senha" -tsa http://timestamp.digicert.com
```

---

## Em Desenvolvimento (Fase 1 — Plano Aprovado)

Especificação e plano detalhado salvos em:
- [Spec: Valet, Trays & Albert Updater](docs/superpowers/specs/2026-12-05-valet-trays-updater-design.md)
- [Implementation Plan](docs/superpowers/plans/2026-12-05-valet-trays-updater.md)

Principais entregas planejadas para o **Premiere Pro** (código 100% autoral):
1. **Valet:** módulo acoplável de botões rápidos configuráveis com páginas (`Normal` / `Alt` / `Shift`), 14 ferramentas rápidas de timeline (`New Seq`, `Adj Layer` e `Solid` gerados sinteticamente, `Text MOGRT`, `Nest`, `Freeze + Clipboard`, `Paste Image`, `Flip`, `Remove Ease`, `Fill Frame`, `Close Gaps`, `Marker`, `Anchor Center`, `Stagger`) + fixação de `.prfpset`, **Plates** e `.mogrt`.
2. **Trays:** captura e colagem multi-clipe de trechos completos da timeline com escopo Geral + Portátil por projeto (`<prproj>/Trays/`), prevenção de sobrescrita e disparo pelo **Concierge**.
3. **Albert Updater:** verificação remota de manifesto JSON via **GitHub Releases** (`willzmkv/Albert`) + instalação local `.zip`/`.zxp` com checagem `SHA-256` e helper PowerShell desanexado (`albert-swap.ps1`).
