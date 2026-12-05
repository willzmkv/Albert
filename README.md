<div align="center">

<img src="docs/assets/albert-header.svg" alt="Albert: O mordomo particular da sua ilha de edição no Adobe Premiere Pro" width="100%" />

<p>
  <a href="#a-carta-de-servicos">Serviços da Casa</a> ·
  <a href="#comparativo-rapido">Comparativo</a> ·
  <a href="#na-pratica">Demonstrações</a> ·
  <a href="#bastidores-tecnicos">Arquitetura</a> ·
  <a href="#instalacao-e-desenvolvimento">Instalação</a> ·
  <a href="https://github.com/willzmkv/Albert/releases/tag/v1.0.0">Release v1.0.0</a>
</p>

</div>

Todo editor conhece aquele ritual cansativo no Premiere Pro: abrir várias janelas só para acertar uma curva de movimento, caçar um preset enterrado no fundo de uma pasta, editar oito MOGRTs um por um ou sair do projeto para normalizar uma voz em outro programa.

O **Albert** nasceu para tirar esse trabalho braçal da sua frente. Ele funciona como um mordomo particular dentro do próprio Premiere: discreto, sempre à mão no mesmo painel acoplável (`com.albert.premiere`), organizando a ilha em abas divisíveis e trocando certos fluxos nativos travados por ferramentas pensadas para o ritmo de quem edita todo dia.

Cada parte do painel segue essa ideia de casa bem cuidada. Você chama o **Concierge** pelo atalho quando precisa de algo na hora, deixa os pedidos recorrentes no bolso do **Valet**, serve conjuntos inteiros da timeline em **Trays**, guarda receitas de efeitos em **Plates**, trata o áudio no **Etiquette** e anota os recados do corte sem perder o timecode no **Folio**.

<div align="center">
  <img src="docs/assets/albert-studio.png" alt="Albert no modo Estúdio dentro do Premiere Pro" width="100%" />
  <br />
  <sub>Layout <b>Estúdio</b>: Browse à esquerda, Effects e Curves dividindo a direita em um único painel acoplado.</sub>
</div>

<p align="center"><img src="docs/assets/albert-divider.svg" alt="" width="100%" /></p>

## A Carta de Serviços

### Recepção e movimento rápido

- **Workspace Divisível e Layouts:** divida o painel quantas vezes quiser na horizontal ou vertical, arraste abas entre grupos e alterne entre arranjos prontos (*Estúdio*, *Effect Controls + Curves*, *Etiquette + Folio*) ou layouts salvos por você.
- **Concierge (`Ctrl+Alt+K` / `Ctrl+Shift+P`):** uma barra estilo Spotlight que entende iniciais, *camelCase* e erros de digitação para achar e executar efeitos, transições, *Plates*, botões do *Valet* e *Trays*, aprendendo o que você mais usa.
- **Valet e Trays:** uma grade ou barra compacta com três camadas (**Normal**, **Alt** e **Shift**), 14 ferramentas rápidas de timeline (`New Seq`, `Adj Layer`, `Solid`, `Text MOGRT`, `Nest`, `Freeze + Clipboard`, `Paste Image`, `Flip`, `Remove Ease`, `Fill Frame`, `Close Gaps`, `Marker`, `Anchor Center` e `Stagger`) e **Trays** portáteis para capturar conjuntos inteiros de clipes e devolvê-los à sequência em um clique.

### Bancada de imagem e motion

- **Browse Redimensionável:** navegue recursivamente por `.mogrt`, vídeos, imagens e áudios com splitter ajustável (lado a lado ou empilhado), previews e waveforms gerados por **FFmpeg**, drag-and-drop nativo na timeline e fixação direta de `.mogrt` no *Valet*.
- **Edit (MOGRTs com Dropdowns Reais):** edite até 8 MOGRTs selecionados ao mesmo tempo com fontes do sistema, sliders, cores, Point2D, presets salvos e menus **Dropdown** nativos lidos do `definition.json` ou diretamente do `.aegraphic`.
- **Effects, Effect Controls e Plates:** acesse efeitos e transições nativos ou de terceiros, importe `.prfpset` com canais de áudio e âncoras (*In / Out / Scale*), ajuste parâmetros e keyframes de forma granular e salve cadeias inteiras como **Plates**.
- **Curves (Bezier Baker):** troque os controles limitados de velocidade do Premiere por um editor visual em **d3** com curvas `cubic-bezier(x1, y1, x2, y2)`, *overshoot*, presets reutilizáveis, preview ao vivo e *baking* exato no grid de frames.

### Acabamento e caderno de bordo

- **Etiquette (Nivelador WAV 24-bit):** exporte em PCM 24-bit RIFF/RF64 e normalize em duas passadas (LUFS alvo, True Peak, filtro passa-alta e redução de ruído) em pastas portáteis dentro do próprio projeto (`<prproj>/Etiquette/`).
- **Folio (Caderno de Edição Portátil):** escreva notas em Markdown ligadas ao projeto (`<prproj>/Folio/`) ou gerais (`Documentos/Folio/Geral/`), em blocos visuais ou texto bruto, com listas de tarefas agregadas, imagens locais e chips clicáveis que levam direto ao timecode e à sequência no Premiere.
- **Albert Updater:** confere novidades no **GitHub Releases** com allowlist de hosts e checagem `SHA-256`, baixando o pacote para instalar de forma atômica assim que o Premiere for fechado.

<p align="center"><img src="docs/assets/albert-divider.svg" alt="" width="100%" /></p>

## Comparativo Rápido

| Tarefa na ilha | No fluxo padrão do Premiere | Com o Albert |
|---|---|---|
| Organizar ferramentas | Várias janelas soltas disputando espaço na tela | Um painel divisível com splits, abas arrastáveis e comando rápido (`Ctrl+K`) |
| Achar efeitos e ações | Navegar pastas no *Effects* e clicar item por item | **Concierge** no teclado + **Valet** em camadas (*Normal / Alt / Shift*) |
| Trabalhar curvas | Ajustar handles manualmente sem curva numérica salva | **Curves** com editor `cubic-bezier`, *overshoot* e reversão de segmento |
| Reaproveitar montagens | Presets `.prfpset` opacos ou copiar/colar manual | **Plates** legíveis e **Trays** portáteis com cálculo anti-colisão de trilhas |
| Ajustar MOGRTs em lote | Abrir clipe por clipe no *Essential Graphics* | **Edit** sincronizado para até 8 MOGRTs com dropdowns reais |
| Voz e anotações | Exportar para outro app e anotar timecodes fora | **Etiquette** (WAV 24-bit) e **Folio** com chips clicáveis de timecode |

<p align="center"><img src="docs/assets/albert-divider.svg" alt="" width="100%" /></p>

## Na Prática

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/albert-tiling.gif" alt="Workspace Divisível e Drag-and-Drop de Abas" width="100%" />
      <br />
      <strong>1. Workspace Divisível e Abas</strong><br />
      <sub>Splits horizontais e verticais com drag-and-drop entre grupos.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/albert-concierge.gif" alt="Concierge Spotlight" width="100%" />
      <br />
      <strong>2. Concierge (Spotlight)</strong><br />
      <sub>Busca instantânea para efeitos, Plates, ferramentas Valet e Trays.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/albert-valet-trays.gif" alt="Valet e Trays" width="100%" />
      <br />
      <strong>3. Valet e Trays</strong><br />
      <sub>Páginas Normal/Alt/Shift e inserção de bandas multi-clipe portáteis.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/albert-effects-plates.gif" alt="Effects, Effect Controls e Plates" width="100%" />
      <br />
      <strong>4. Effects, Controls e Plates</strong><br />
      <sub>Catálogo unificado, parser .prfpset, parâmetros e cadeias salvas.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/albert-curves.gif" alt="Editor Bezier Curves" width="100%" />
      <br />
      <strong>5. Curves (Bezier Baker)</strong><br />
      <sub>Curvas d3 com overshoot, preview em tempo real e baking no grid.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/albert-edit-dropdowns.gif" alt="Edit MOGRTs e Dropdowns" width="100%" />
      <br />
      <strong>6. Edit e Dropdowns Reais</strong><br />
      <sub>Edição sincronizada de MOGRTs com menus extraídos do .aegraphic.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/albert-browse-resizable.gif" alt="Browse Redimensionável" width="100%" />
      <br />
      <strong>7. Browse Redimensionável</strong><br />
      <sub>Divisor arrastável entre pastas e grade em modos largo e empilhado.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/albert-etiquette.gif" alt="Etiquette Nivelador WAV 24-bit" width="100%" />
      <br />
      <strong>8. Etiquette (WAV 24-bit)</strong><br />
      <sub>Normalização em duas passadas por LUFS/True Peak na timeline.</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/albert-folio.gif" alt="Folio Caderno Markdown" width="100%" />
      <br />
      <strong>9. Folio (Notas e Timecodes)</strong><br />
      <sub>Caderno Markdown portátil com chips clicáveis de sequência e tempo.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/albert-settings-updater.gif" alt="Configurações e Albert Updater" width="100%" />
      <br />
      <strong>10. Configurações e Updater</strong><br />
      <sub>Atalhos, preferências do Valet e atualização verificada por SHA-256.</sub>
    </td>
  </tr>
</table>

<details>
<summary>Ver mais capturas de layouts completos da estação de trabalho</summary>
<br />
<p align="center">
  <img src="docs/assets/albert-controls-curves.png" alt="Layout Effect Controls e Curves" width="100%" /><br />
  <sub>Preset <b>Effect Controls + Curves</b> em ação.</sub>
</p>
<p align="center">
  <img src="docs/assets/albert-etiquette-folio.png" alt="Layout Etiquette e Folio" width="100%" /><br />
  <sub>Preset <b>Etiquette + Folio</b> lado a lado.</sub>
</p>
</details>

<p align="center"><img src="docs/assets/albert-divider.svg" alt="" width="100%" /></p>

## Bastidores Técnicos

Extensão **Adobe CEP 11** offline para **Adobe Premiere Pro**, construída em **React 18**, **TypeScript**, **Zustand**, **d3**, `bezier-easing`, **Node.js** (`--enable-nodejs --mixed-context`) e **ExtendScript ES3**.

| Camada | Diretório | Responsabilidade |
|---|---|---|
| **Shared Engines** | `src/shared/` | Busca do **Concierge** (`conciergeSearch.ts`), matemática Bezier (`curvesMath.ts`, `curvesTransform.ts`), WAV 24-bit e DSP (`etiquetteWav.ts`, `etiquetteDsp.ts`), Markdown do **Folio** (`folioMarkdown.ts`), layout anti-colisão do **Trays** (`traysLayout.ts`), validação de updates (`updaterRules.ts`), atalhos (`shortcuts.ts`) e contratos compartilhados (`types.ts`). |
| **Node Backend** | `src/node/` | Persistência atômica e **Plates** (`configStore.ts`, `atomicFs.ts`), perfis **Valet** (`valetStore.ts`), perfis portáteis **Trays** (`trayStore.ts`), `.prproj` sintético (`valetPrprojBuilder.ts`), ponte clipboard PNG (`clipboardImageBridge.ts`), updater e staging (`updaterStore.ts`), parser `.prfpset` (`prfpsetParser.ts`), scanner e previews FFmpeg (`libraryScanner.ts`, `previewGenerator.ts`, `mogrtParser.ts`), **Etiquette** (`etiquetteRunner.ts`) e **Folio** (`folioStore.ts`). |
| **ExtendScript ES3** | `src/jsx/` | Módulos compilados para ES3 estrito em `dist/jsx/albert-ppro.jsx` com verificação AST (`scripts/es3Validator.mjs`): `importer.ts`, `selectionEditor.ts`, `curvesHost.ts`, `effectsHost.ts`, `etiquetteHost.ts`, `folioHost.ts`, `valetToolsHost.ts`, `traysHost.ts`, `hostUtils.ts` e ponto único `$.albert` (`index.ts`). |
| **Frontend CEP** | `src/client/` | UI React 18 + Zustand (`useAlbertStore.ts`), gerenciador BSP/splits e indexação Concierge (`workspace/`), painéis modulares (`components/`) e ponte CEP (`cepBridge.ts`) com checagem de versão sincronizada (`ALBERT_HOST_VERSION` == `EXPECTED_HOST_VERSION`). |
| **Release e Swap** | `scripts/` | Build ES3 (`build-jsx.mjs`, `es3Validator.mjs`), empacotamento release (`pack-zxp.mjs`), deploy CEP local (`deploy-cep.mjs`) e swap atômico desanexado no Windows (`albert-swap.ps1`). |
| **Extras** | `ae-tools/`, `native/` | `ae-tools/create_albert_starter_pack.jsx` (starter pack de 9 MOGRTs para After Effects) e `native/bricks-importer/` (projeto CMake C++ desacoplado). |

### Como o Curves funciona por dentro

- **Baking alinhado ao grid:** a API ExtendScript do Premiere não expõe controle programático confiável de handles Bezier em todos os parâmetros. O **Albert Curves** avalia `bezier-easing(x1, y1, x2, y2)` ao longo do segmento `A(tA, vA) -> B(tB, vB)`, alinhado ao grid de frames via `videoFrameRate` (`254016000000` ticks/s), preenchendo amostras lineares entre `A` e `B` em propriedades escalares e 2D (`Position`, `Scale`, `Rotation`, `Opacity`).
- **Metadados e reversão:** os keyframes originais (tempos, valores e interpolação) são guardados antes do baking para permitir restauração limpa via **Restaurar / Excluir Keyframes** ou `Ctrl+Z` no Premiere.

<p align="center"><img src="docs/assets/albert-divider.svg" alt="" width="100%" /></p>

## Instalação e Desenvolvimento

### Instalar a versão pronta (Release)

1. Baixe `Albert-1.0.0.zip` na página de [Releases](https://github.com/willzmkv/Albert/releases/latest) (ou use a seção **Atualizações** dentro de **Configurações** se já tiver o painel instalado).
2. Extraia o conteúdo para `%APPDATA%\Adobe\CEP\extensions\com.albert.premiere\`.
3. Caso use o pacote não assinado, habilite `PlayerDebugMode = 1` em `HKCU:\Software\Adobe\CSXS.9..13` e abra **Premiere Pro > Window > Extensions > Albert**.

### Rodar e compilar a partir do código

```powershell
cd D:\Albert
npm install
npm test          # Vitest (engines compartilhados, stores Node, client e validador ES3)
npm run typecheck # Verificação TypeScript estrita
npm run pack      # Gera dist/release/Albert-<versão>.zip, .sha256 e albert-update.json
npm run deploy    # Build offline + bundle ES3 + deploy no CEP do usuário
```

- `npm run deploy` compila TypeScript, empacota `dist/client/` garantindo zero URLs remotas no HTML, gera `dist/jsx/albert-ppro.jsx`, monta `dist/cep-stage/` e copia para `%APPDATA%\Adobe\CEP\extensions\com.albert.premiere\` (incluindo `scripts/albert-swap.ps1` e `package.json`, preservando eventuais binários em `vendor/`).
- `npm run pack` gera o ZIP versionado, o sidecar `.sha256` e o manifesto `albert-update.json` prontos para GitHub Releases ou instalação local.
- **FFmpeg:** recomendado no `PATH` (ou apontado em **Configurações**) para thumbnails e waveforms no Browse e normalização 24-bit no **Etiquette**.

<details>
<summary>Empacotamento assinado .zxp (opcional via ZXPSignCmd)</summary>

```powershell
# 1. Certificado autoassinado (uma única vez)
ZXPSignCmd -selfSignedCert BR SP Albert Dev dev@example.com "minha-senha" D:\Albert\dist\albert-cert.p12

# 2. Empacotar e assinar a partir de dist/cep-stage
npm run deploy
ZXPSignCmd -sign D:\Albert\dist\cep-stage D:\Albert\dist\Albert.zxp D:\Albert\dist\albert-cert.p12 "minha-senha" -tsa http://timestamp.digicert.com
```

</details>
