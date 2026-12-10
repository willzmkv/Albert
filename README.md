<div align="center">

<img src="docs/assets/albert-header.svg" alt="Albert — O mordomo particular da sua ilha de edição no Adobe Premiere Pro" width="100%" />

<br />

> **O mordomo particular da sua ilha de edição no Adobe Premiere Pro.**
>
> *Painel divisível em árvore BSP · Trays Vault autocontido (independente de plugins terceiros) · Curvas Bezier não-destrutivas · Plates · Etiquette 24-bit · Folio · Valet acoplável com conta-gotas de frame · Bilíngue (`English` padrão + `Português (Brasil)`) · Instalador Windows dedicado.*

<br />

![Versão](https://img.shields.io/badge/vers%C3%A3o-2.0.0-3d8bff?style=for-the-badge&labelColor=18191f)
![Premiere Pro](https://img.shields.io/badge/Premiere%20Pro-22%E2%80%9327%2B%20%C2%B7%20CEP%2011%20%2B%20UXP-5aa0ff?style=for-the-badge&labelColor=18191f)
![Plataforma](https://img.shields.io/badge/Windows-x64%20Setup%20.exe-22d3a6?style=for-the-badge&labelColor=18191f)
![Idiomas](https://img.shields.io/badge/i18n-EN%20(Default)%20%C2%B7%20PT--BR-d8b77c?style=for-the-badge&labelColor=18191f)
![Privacidade](https://img.shields.io/badge/Offline--First-Zero%20Telemetria-10b981?style=for-the-badge&labelColor=18191f)

<br />

<img src="docs/assets/albert-studio.png" alt="Albert v2.0.0 Studio no Adobe Premiere Pro" width="100%" />

</div>

<p align="center">
  <img src="docs/assets/albert-divider.svg" alt="" width="100%" />
</p>

## Novidades da v2.0.0 · Na Prática

> **Aviso: Effects e Effect Controls desativados.** O Albert não consegue aplicar um preset de transição salvo no Premiere com os valores ajustados (o Premiere 27 não expõe isso a scripts, plug-ins UXP nem comandos), então esses dois painéis saíram da interface nesta versão. O código fica no repositório. Para transições salvas como preset, use o painel Effects do próprio Premiere. Para pilhas de efeitos de clipe, use o novo painel **Plates**. Detalhes e testes em [docs/releases/v2.0.0.md](docs/releases/v2.0.0.md).

- **Painel Plates:** crie Plates escolhendo quais efeitos do clipe selecionado entram, edite (renomear, pasta, reordenar, remover), aplique, fixe no Valet e arraste para a timeline (com Bricks ligado). Os antigos presets da pasta *Albert Stacks* foram migrados para *Plates*.
- **Shell no estilo do Premiere** com estado dos painéis persistente, **Browse/Edit com a aparência do Animation Composer** e a seção **Albert Transitions** com prévias animadas dos Trays.
- **Trays com importação automática**, conta-gotas de tela nativo, pausar/retomar efeitos individualmente e ordem correta de efeitos no Premiere 27.
- **Mais de 30 correções** de uso real (dados, painéis estreitos, Folio, atualizador, drag & drop) e **1051 testes automatizados**.

<details>
<summary>Novidades da v1.1.1</summary>

A linha **1.1.x** (**1.1.1**) consolida o Albert como uma estação de trabalho completa e portável dentro do Adobe Premiere Pro — e na **v1.1.1** traz melhorias estruturais de usabilidade, compatibilidade de presets/MOGRTs, atalhos globais e persistência:

- **Cabeçalho (`TopBar`) em linha única para qualquer aspect ratio:** nunca mais quebra em duas linhas (`flex-wrap: nowrap`), alterna automaticamente via `ResizeObserver` entre rótulos completos, modo compacto somente-ícones e botão overflow **`+`** em painéis estreitos, preservando sempre as opções ao lado das ferramentas e a aba ativa visível.
- **Concierge global entre painéis + Drag & Drop:** suporte a drag and drop direto de efeitos, transições, Plates/presets e Trays para a timeline (`.albertbricks`) ou **Effect Controls** interno; captura de atalho com foco garantido e listener `RegisterHotKey` no plug-in `Albert_ControlSurface.acsrf` restrito à janela ativa do Premiere para trazer a aba **Albert** à frente e abrir o Concierge mesmo a partir de outros painéis.
- **Transições `.prfpset` fiéis & edição segura de MOGRTs:** preservação de `Reverse`/`Direction`, pontos separados por vírgula, mapeamento bilíngue `EN ↔ PT-BR` para parâmetros de transições e filtros (`FILTER_PARAM_ALIAS_GROUPS`), avisos inline (`Default tr.` / `Tr. padrão`) em presets `.prfpset` de transição no painel Effects e no Concierge, fallback por `paramIndex` (`Param N`), desambiguação de `AE.AE_Impact_Push` vs `AE.ADBE Push`, e proteção em `selectionEditor.ts` / `selectionEnricher.ts` contra nomes duplicados entre grupos e parâmetros (`JSON parse error` em MOGRTs como *Universal Typewriter 01*; host JSX **`2026-12-07-v43`**).
- **Persistência resiliente & Instalador v1.1.1:** novo `ui-state.json` preservando layout de workspace, presets de workspace e dimensões do `Browse`/`Curves`, leitura/gravação atômica tolerante a `EBUSY` (`ConfigStore`/`atomicFs`), preservação de idioma no `Albert-Setup-1.1.1.exe` e staging local do `controlsurface` em `dist/controlsurface/`.

</details>

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/albert-trays-vault.png" alt="Trays Asset Vault e empacotamento autossuficiente de MOGRTs" width="100%" />
      <p><strong>Trays Vault &amp; Independência de Plugins (<code>.aegraphic</code> → <code>.mogrt</code>)</strong><br />
      Ao salvar qualquer Tray, o Albert internaliza arquivos <code>.aegraphic</code>, <code>.mogrt</code> e mídias (inclusive assets do <em>Animation Composer</em> e <em>Mister Horse</em>) para o cofre <code>&lt;trayDir&gt;/assets/</code> com endereçamento por SHA-256 e poda automática de órfãos. Na inserção, arquivos <code>.aegraphic</code> autônomos são empacotados de forma determinística em <code>.mogrt</code> completos (<code>definition.json</code> 1.4, <code>project.aegraphic</code> e miniatura <code>thumb.png</code> 640×360) — funcionando em outras máquinas sem depender do plugin original. Inclui alinhamento no corte (<code>transition-cut</code>) e anti-colisão por trilha (<code>stack-up</code> / <code>overwrite</code>).</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/albert-effects-pinned.png" alt="Painel unificado Effects com abas Effects, Plates, Presets, Trays e Pastas Fixadas" width="100%" />
      <p><strong>Unified <code>Effects</code> &amp; Pastas Fixadas no Topo</strong> <em>(painel Effects desativado na v2.0.0; veja o aviso acima)</em><br />
      As bibliotecas agora convivem em um único módulo com quatro sub-abas limpas: <strong>Effects</strong>, <strong>Plates</strong>, <strong>Presets</strong> (<code>.prfpset</code> + Plates) e <strong>Trays</strong>. Navegue na árvore de pastas no estilo Premiere Pro ou lista plana, fixe pastas frequentes no topo (<em>Pinned Folders</em>), filtre transições com escolha de borda (<code>auto</code> / <code>start</code> / <code>end</code> / <code>both</code>), aplique múltiplos efeitos em lote ou salve um novo <em>Plate</em> pela barra rápida.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/albert-valet-eyedropper.png" alt="Valet acoplado na base com Color Picker DOM e Frame Eyedropper" width="100%" />
      <p><strong>Valet Bottom Dock, Color Picker DOM &amp; Frame Eyedropper</strong><br />
      Ative o modo de ancoragem permanente na base da janela (<code>64–340 px</code> redimensionáveis, ocultando o cabeçalho de painel do workspace) e modo Ribbon automático quando compacto (<code>&lt;= 115 px</code>). Botões em 3 camadas (<code>Normal</code> / <code>Alt</code> / <code>Shift</code>) trazem agora um seletor de cor próprio em DOM (SV, Hue, RGB, Hex e swatches) integrado ao <strong>conta-gotas de frame do Premiere</strong> com avanço quadro a quadro (<code>-5f</code>, <code>-1f</code>, <code>Capture Frame</code>, <code>+1f</code>, <code>+5f</code>), upload de imagem de referência e lupa <code>9×9</code>.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/albert-controls-curves.png" alt="Effect Controls e Curves Bezier no Premiere Pro" width="100%" />
      <p><strong>Effect Controls &amp; Curves Bezier Não-Destrutivas</strong> <em>(Effect Controls desativado na v2.0.0; o Curves continua)</em><br />
      Inspecione efeitos intrínsecos e aplicados em sincronia com o clipe selecionado, manipule valores, cores e keyframes em lote e modele acelerações suaves no editor de curvas ligado ao efeito <code>Transform</code> (<code>AE.ADBE Geometry2</code>). O mecanismo de reconciliação separa pares de âncoras dos samples intermediários gerados na timeline, preserva curvas salvas por clipe, reage com segurança a edições externas no Premiere e limpa metadados ao resetar.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/albert-etiquette-folio.png" alt="Etiquette nivelador 24-bit e caderno Markdown Folio" width="100%" />
      <p><strong>Etiquette 24-bit &amp; Caderno Folio com Chips de Timecode</strong><br />
      <strong>Etiquette</strong> decodifica trilhas WAV (RIFF e RF64 até o limite de 4 GB), aplica máscara de atividade vocal, atenuação de rajadas e compressão suave de pausas (evitando bombeamento de ruído de sala), convergindo para o alvo LUFS e teto True-Peak em <strong>2 passagens</strong> com limitador lookahead (5 ms) e restauração do In/Out da sequência. Ao lado, <strong>Folio</strong> mantém notas Markdown Gerais ou do Projeto com autossave, anexos de imagem, listas de tarefas e chips de timecode clicáveis que movem o playhead do Premiere.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/albert-settings-i18n.png" alt="Configurações do Albert com troca de idioma EN e PT-BR, Valet e Updater" width="100%" />
      <p><strong>Interface Bilíngue (<code>EN</code> Padrão + <code>PT-BR</code>) &amp; Visual Minimalista Premiere</strong><br />
      Alterne instantaneamente entre <strong>English (US)</strong> (padrão a partir da v1.1.0) e <strong>Português (Brasil)</strong> em <em>Settings</em> — preferência sincronizada também com o instalador via <code>config.json</code>. A interface adota cantos retos no estilo Premiere (<code>2 px</code> / <code>3 px</code>), busca do <code>Browse</code> integrada dentro da <code>.filter-bar</code> para proteger o layout de painéis estreitos e verificador embutido de atualizações com validação SHA-256.</p>
    </td>
  </tr>
  <tr>
    <td colspan="2" valign="top">
      <p align="center"><img src="docs/assets/albert-installer.png" alt="Instalador Windows WPF Albert-Setup-2.0.0.exe com diagnóstico de sistema" width="440" /></p>
      <p><strong>Instalador Windows Dedicado (<code>Albert-Setup-2.0.0.exe</code>)</strong><br />
      Executável x64 nativo em .NET Framework 4 WPF com payload verificado por manifesto SHA-256 (<code>AlbertPayload.zip</code>), detecção automática de tema Claro/Escuro do Windows, troca de idioma ao vivo e fluxos de <strong>Instalar</strong>, <strong>Atualizar</strong>, <strong>Reparar</strong> e <strong>Desinstalar</strong> com backup e rollback atômico. Implanta automaticamente a extensão CEP, a <strong>UXP Bridge headless</strong> (<code>com.albert.bridge</code> v0.1.0), <code>PlayerDebugMode=1</code> (CSXS 9–14) e o plug-in nativo <code>Albert_ControlSurface.acsrf</code> (via elevação UAC), oferecendo ainda uma aba <strong>System &amp; Logs</strong> e flags de automação CLI.</p>
    </td>
  </tr>
</table>

<details>
<summary><strong>Demonstrações Animadas (GIFs de Fluxo)</strong></summary>

<br />

| Fluxo | Prévia |
| :--- | :--- |
| **Workspace Tiling (BSP)** | <img src="docs/assets/albert-tiling.gif" alt="Workspace Tiling" width="420" /> |
| **Concierge Quick Palette** | <img src="docs/assets/albert-concierge.gif" alt="Concierge Palette" width="420" /> |
| **Browse Redimensionável &amp; Busca Inline** | <img src="docs/assets/albert-browse-resizable.gif" alt="Browse Resizable" width="420" /> |
| **Edit (MOGRTs &amp; Dropdowns)** | <img src="docs/assets/albert-edit-dropdowns.gif" alt="Edit MOGRTs" width="420" /> |
| **Effects &amp; Plates** (Effects desativado na v2.0.0) | <img src="docs/assets/albert-effects-plates.gif" alt="Effects e Plates" width="420" /> |
| **Curves (Bezier Transform)** | <img src="docs/assets/albert-curves.gif" alt="Curves Editor" width="420" /> |
| **Valet &amp; Trays** (os Trays agora ficam no painel Plates) | <img src="docs/assets/albert-valet-trays.gif" alt="Valet e Trays" width="420" /> |
| **Etiquette (Nivelamento 24-bit)** | <img src="docs/assets/albert-etiquette.gif" alt="Etiquette Leveler" width="420" /> |
| **Folio (Markdown Notebook)** | <img src="docs/assets/albert-folio.gif" alt="Folio Notebook" width="420" /> |
| **Settings &amp; Self-Updater** | <img src="docs/assets/albert-settings-updater.gif" alt="Settings e Updater" width="420" /> |

</details>

<p align="center">
  <img src="docs/assets/albert-divider.svg" alt="" width="100%" />
</p>

## Suíte Completa de Módulos

### 1. Workspace em Árvore & Concierge
- **Layout multi-painel livre**: divida qualquer painel na horizontal, vertical ou em modo BSP automático; arraste abas entre grupos para acoplar, use a alça superior para trocar painéis de posição (*Swap*), feche abas com `Alt+W` e maximize qualquer grupo temporariamente.
- **Layouts prontos e salvos**: popover rápido **Layouts** na `TopBar` com presets embutidos (`3 panes`, `Edit + Curves`, `Etiquette + Folio`, `Single Pane`) e salvamento de layouts personalizados.
- **Concierge**: paleta de comandos instantânea para buscar efeitos, transições, Plates e ações sem tirar a atenção da timeline (atalho configurável em *Settings*).

### 2. Browse
- **Catálogo unificado de bibliotecas**: visualize presets, gráficos e mídia com busca integrada diretamente dentro da `.filter-bar` (`.browse-inline-search`), sem deformar a barra superior mesmo em painéis estreitos.
- **Organização tátil**: favoritos com estrela, filtro por tipo, toggle *With Audio*, seleção de *Transition Mode* e divisor inteligente que alterna entre divisão horizontal ou vertical conforme a largura do painel.

### 3. Edit (MOGRTs)
- **Edição individual ou em lote**: selecione até **8 MOGRTs** simultaneamente na sequência ativa para editar parâmetros compartilhados (texto, fontes, cores, sliders, dropdowns e duração).
- **Presets &amp; Paletas**: salve variações de parâmetros por template (`templateKey`) e reutilize paletas de cores diretamente sobre nós de cor do MOGRT, com botões dedicados de Desfazer (`Ctrl+Z`) e Refazer (`Ctrl+Y`).

### 4. Effects (`Effects` · `Plates` · `Presets` · `Trays`) e o painel Plates
> **v2.0.0:** o painel Effects está desativado (veja o aviso nas novidades). Os **Plates** têm agora painel próprio: criar a partir dos efeitos do clipe, editar, reordenar, aplicar, fixar no Valet e arrastar para a timeline (Bricks ligado).

- **4 bibliotecas sob o mesmo teto**: alterne sem trocar de painel entre o catálogo completo de **Effects** do Premiere, seus **Plates** (pilhas de efeitos reutilizáveis), **Presets** (`.prfpset` importáveis + Plates) e **Trays**.
- **Pastas fixadas &amp; produtividade**: fixe pastas importantes no topo da árvore de efeitos (`pinnedEffectFolders`), filtre por categoria/áudio/vídeo/transição na gaveta retrátil, escolha a borda de aplicação para transições (`auto`, `start`, `end`, `both`), selecione múltiplos itens em lote e crie novos *Plates* direto da barra rápida inline.

### 5. Trays Vault &amp; Portabilidade Sem Plugins
> Os Trays vivem na seção **Trays** do painel **Plates**: capturar a seleção da timeline, salvar importações automaticamente, perfis (Geral/Projeto, importar/exportar) e cada Tray como card com miniatura animada, em pastas que você organiza (selecionar, mover), com Inserir, Aplicar só efeitos, salvar os efeitos como plate, editar, fixar no Valet, duplicar, excluir e opções de inserção.
- **Escopos Geral e por Projeto**: salve recortes complexos da timeline no cofre global (`%LOCALAPPDATA%/Albert/Trays`) ou dentro da pasta do projeto (`<pasta_do_prproj>/Trays/<nome_do_projeto>`), organizados em pastas, busca e perfis exportáveis (`albert-tray-profile` v1 / `.albertbricks`).
- **Asset Vault (`trayAssetVault.ts`)**: copia de forma atômica arquivos `.aegraphic`, `.mogrt` e mídias de terceiros (incluindo estruturas do *Animation Composer* e *Mister Horse*) para `<trayDir>/assets/` com nomes baseados em hash SHA-256 de 12 caracteres (limites padrão de `256 MB` para MOGRTs/aegraphics e `150 MB` para mídias externas), removendo automaticamente arquivos sem referência ao excluir itens ou perfis.
- **Empacotador `.aegraphic` → `.mogrt` (`mogrtPackager.ts`)**: analisa chunks RIFX AEP (`cdta`, `targetComp`), mapeia efeitos (`EFFECT_DISPLAY_TO_MATCH_NAME`), monta `definition.json` (`apiVersion: "1.4"`), gera miniatura PNG `640×360` e grava um `.mogrt` padrão PKZIP 2.0 DEFLATE em cache — dispensando a instalação de plugins externos para reproduzir ou mover seus Trays entre ilhas de edição.
- **Ajustes finos na inserção**:
  - **Alinhamento**: `playhead`, `selection-start`, `selection-center`, `saved-time` ou **`transition-cut`** (calculado sobre o corte mais próximo menos o offset salvo).
  - **Camadas &amp; Colisão**: controle independente para Vídeo e Áudio (`stack-up` ou `overwrite`), deduplicação de clipes vinculados, modo **Apply** (somente efeitos) e preservação de cores de rótulo.
  - **Adjustment Layers em Trays**: convertidas nativamente via plug-in **`Albert_ControlSurface.acsrf`** (`cmd.clip.adjustmentlayer`) ou via `.prproj` sintético de contingência.

### 6. Effect Controls &amp; Curves
> **v2.0.0:** o painel Effect Controls está desativado; o **Curves** continua disponível.

- **Effect Controls**: espelha componentes intrínsecos e aplicados do clipe selecionado, com controles numéricos, cores, keyframes multi-selecionáveis, ordenação/arraste de efeitos, salvamento direto para *Plate* e atalho para abrir o **Curves** lado a lado.
- **Curves**: editor visual Bezier acoplado ao efeito **Transform** (`AE.ADBE Geometry2`), com presets de curva, `ScrubbablePillInput` com limpeza segura em cancelamento/desfoque, leitura auxiliar via **UXP Bridge** e reconciliação não-destrutiva (`reconcileParamKeyframesWithCurveMeta`) que preserva as alças Bezier sem confundir keyframes densos com pontos de controle do editor.

### 7. Valet &amp; Conta-Gotas de Frame
- **Barra de macro personalizável**: configure grade em colunas ou dock inferior permanente (`64–340 px`, ocultando o cabeçalho de painel do workspace e ativando modo *Ribbon* quando `<= 115 px`) numa barra compacta de uma linha, com os controles ao lado dos botões e a altura do painel ajustada ao conteúdo (opção nas Configurações). Os **Trays** não ficam mais numa sub-aba do Valet: moraram para o painel **Plates**.
- **3 camadas por botão**: cada slot aceita ações distintas em `Normal`, `Alt` e `Shift` — disparando ferramentas do Premiere (como sólidos/`solid`, Adjustment Layer e MOGRT de texto padrão), efeitos, `.prfpset`, *Plates*, MOGRTs ou *Trays* fixados.
- **Color Picker DOM &amp; Frame Eyedropper (`ColorPickerField.tsx`)**: seletor completo feito em DOM (sem janelas modais instáveis do sistema dentro do CEP), com conta-gotas direto sobre o frame atual da sequência do Premiere Pro, navegação rápida (`-5f`, `-1f`, `Capture Frame`, `+1f`, `+5f`), upload de imagem de referência e lupa de precisão `9×9`.

### 8. Etiquette
- **Nivelamento vocal em 2 passagens**: lê arquivos WAV RIFF e RF64 (protegido até o teto RIFF de 4 GB), mede loudness com gate vocal, atenua rajadas curtas, comprime ganhos em pausas silenciosas e executa até **2 passagens de convergência** (`planEtiquetteCurve`) combinando ganho por janela deslizante e limitador true-peak com lookahead de 5 ms e recuperação de 50 ms.
- **Saída limpa na timeline**: renderiza novos clipes WAV PCM **24-bit** sem destruir os arquivos originais, detectando automaticamente trilhas mudadas, travadas ou vazias e restaurando os pontos In/Out da sequência ao final (`etqRestoreSeqInOut`).

### 9. Folio
- **Caderno integrado à ilha**: notas em Markdown no escopo **Geral** ou vinculadas ao **Projeto** atual, com editor rico ou modo Markdown puro, salvamento automático (`320 ms`), pesquisa rápida, importação e aviso para desfazer exclusões.
- **Timecode Chips**: insira marcadores da sequência ativa ou de outras sequências do projeto diretamente no texto; ao clicar em qualquer chip, o Albert abre/foca a sequência e posiciona o playhead no frame exato.

<p align="center">
  <img src="docs/assets/albert-divider.svg" alt="" width="100%" />
</p>

## Instalação &amp; Atualização

### Opção 1 — Instalador Windows Dedicado (Recomendado)

1. Baixe o executável **`Albert-Setup-2.0.0.exe`** na página de **Releases**.
2. Execute o instalador (se o Premiere Pro estiver aberto, o instalador pode fechá-lo graciosamente quando autorizado).
3. Escolha o idioma desejado (**English** ou **Português (Brasil)** — aplicado tanto ao instalador quanto ao `config.json` do Albert) e clique em **Install** (ou **Update** / **Repair** caso já utilize versões anteriores).
4. Caso aceite a elevação UAC para o plug-in nativo de Control Surface, o instalador também configura o suporte completo a Adjustment Layers em Trays.

**O que o `Albert-Setup-2.0.0.exe` configura automaticamente:**

| Componente | Destino / Registro |
| :--- | :--- |
| **Extensão CEP (`com.albert.premiere`)** | `%APPDATA%\Adobe\CEP\extensions\com.albert.premiere` (preserva a pasta `vendor/` existente) |
| **UXP Bridge (`com.albert.bridge` v0.1.0)** | `%APPDATA%\Adobe\UXP\Plugins\External\com.albert.bridge_0.1.0` + `%APPDATA%\Adobe\UXP\PluginsInfo\v1\premierepro.json` (`minVersion: 25.0.0`) |
| **Plug-in ControlSurface Nativo** | `C:\Program Files\Adobe\Common\Plug-ins\ControlSurface\Albert_ControlSurface.acsrf` + registro em `ControlSurfaceSettings.xml` |
| **Depuração CEP (`PlayerDebugMode`)** | Valor `1` em `HKCU\Software\Adobe\CSXS.9` até `HKCU\Software\Adobe\CSXS.14` |
| **Diagnóstico &amp; Logs** | Verificação de integridade via manifesto SHA-256 e inspeção completa na aba **System &amp; Logs** |

> **Automação CLI para times e estúdios:** `Albert-Setup-2.0.0.exe` aceita `--headless-install`, `--headless-repair`, `--headless-uninstall`, `--inspect-json`, `--lang <en|pt-BR>`, `--close-premiere`, `--remove-user-data`, `--skip-uac` e `--sandbox-root <dir>`.

### Opção 2 — Atualização pelo App ou Pacote `Albert-2.0.0.zip`

- **Pelo próprio Albert**: abra **Settings → Updates**, clique para checar atualizações (`albert-update.json`) ou selecione manualmente um pacote local `.zip` / `.zxp`. O Albert valida o hash SHA-256 e aplica a troca atômica da extensão CEP e da UXP Bridge via `scripts/albert-swap.ps1`.
- **No Premiere Pro**: após instalar, acesse **Window → Extensions → Albert**.

<p align="center">
  <img src="docs/assets/albert-divider.svg" alt="" width="100%" />
</p>

## Arquitetura &amp; Engenharia

O Albert combina quatro processos integrados localmente (zero servidor externo, zero telemetria):

| Camada | Tecnologias &amp; Módulos Principais | Responsabilidade |
| :--- | :--- | :--- |
| **1. Interface CEP** | React, TypeScript, Zustand, D3, Lucide (`src/client/`) | Gerenciamento de workspace BSP, Browse, Edit, Plates, Curves (Unified Effects e Effect Controls desativados na v2.0.0), Valet/Eyedropper, Etiquette, Folio, i18n (`useI18n`) e Settings. |
| **2. Camada Node.js (CEP)** | `src/node/` (`trayAssetVault.ts`, `mogrtPackager.ts`, `mogrtParser.ts`, `trayStore.ts`, `valetPrprojBuilder.ts`, `etiquetteRunner.ts`, `uxpBridgeServer.ts`, `controlSurfaceClient.ts`, `configStore.ts`, `updaterStore.ts`) | Vault de assets com SHA-256, empacotamento AEP/RIFX → `.mogrt`, gerador `.prproj` sintético, engine DSP WAV 24-bit, servidor HTTP loopback autenticado, cliente de pipe nomeado e auto-updater. |
| **3. Host ExtendScript** | ES3 compilado em `jsx/albert-ppro.jsx` (`src/jsx/`: `index.ts` v`2026-12-07-v43`, `traysHost.ts`, `effectsHost.ts`, `selectionEditor.ts`, `curvesHost.ts`, `etiquetteHost.ts`, `valetToolsHost.ts`) | Manipulação direta do DOM e QE DOM do Premiere Pro (inserção de MOGRTs/Trays, captura de frames para o conta-gotas, aplicação de efeitos/transições e edição de propriedades). |
| **4. Ponte UXP &amp; ControlSurface** | `uxp-bridge/` (`com.albert.bridge` v0.1.0) &amp; `native/control-surface/` (`Albert_ControlSurface.acsrf`) | Ponte loopback (`127.0.0.1`, `x-albert-token`) + fila em `%LOCALAPPDATA%\Albert\uxp-bridge` para inspeção/clonagem no Premiere 25+, e pipe `AlbertControlSurface` para ações nativas como `cmd.clip.adjustmentlayer`. |
| **Empacotamento &amp; Setup** | `installer/` (`InstallerWindow.cs`, `InstallerCore.cs`) &amp; `scripts/` (`build-installer.mjs`, `pack-zxp.mjs`, `deploy-cep.mjs`, `albert-swap.ps1`) | Empacotamento offline verificado (`AlbertPayload.zip`), compilação do setup x64 WPF, geração de hashes SHA-256 e `albert-update.json`. |

<p align="center">
  <img src="docs/assets/albert-divider.svg" alt="" width="100%" />
</p>

## Desenvolvimento, Testes &amp; Build

```powershell
# Instalar dependências
npm install

# Desenvolvimento da UI (Vite)
npm run dev

# Checagem estrita de tipos (TypeScript)
npm run typecheck

# Suíte de testes automatizados (Vitest — 46 arquivos / 399 testes; teste de geração de mídia requer ffmpeg no PATH)
npm test

# Build completo (typecheck + cliente CEP + host ExtendScript)
npm run build

# Build + implantação direta nas pastas locais de CEP e UXP Bridge
npm run deploy

# Compilar exclusivamente o instalador Windows (dist/release/Albert-Setup-2.0.0.exe)
npm run pack:installer

# Empacotar release completa em dist/release/ (.zip, .exe, .sha256 e albert-update.json)
npm run pack
```

<p align="center">
  <img src="docs/assets/albert-divider.svg" alt="" width="100%" />
</p>

<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/albert-logo-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/albert-logo.svg" />
  <img src="docs/assets/albert-logo-dark.svg" alt="Emblema Albert" width="76" />
</picture>

<br />

**Albert v2.0.0** — Feito para editores que tratam a timeline como ofício.
<br />
*Comunicação 100% local · Zero telemetria · Offline-first.*

</div>
