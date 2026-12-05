# Albert — Valet, Trays & Auto-Updater Design Spec (Fase 1: Premiere Pro)

**Date:** 2026-12-05  
**Target Platform:** Adobe Premiere Pro (CEP 11 / Chromium 88 / Node.js `--mixed-context` / ExtendScript ES3)  
**Scope:** Fase 1 — 100% Premiere Pro, código 100% autoral no padrão do Albert (zero código/binários de terceiros). Suporte ao After Effects (`AEFT`) fica planejado para uma Fase 2 separada.  
**Status:** Approved by user

---

## 1. Visão Geral e Nomenclatura

Integramos ao Albert três subsistemas inspirados nas capacidades funcionais analisadas, seguindo a metáfora coesa do mordomo:

| Conceito | Nome no Albert | Onde vive na UI | Papel |
|---|---|---|---|
| Painel de botões configuráveis + ferramentas rápidas | **Valet** | Novo módulo acoplável `'valet'` (`ValetPanel`) + indexado no **Concierge** | Grade de botões 1-clique com 3 páginas por modificador (`Normal`, `Alt`, `Shift`) para ferramentas de timeline, `.prfpset`, *Plates*, `.mogrt` e *Trays* |
| Salvar e colar trechos completos da timeline (multi-clipe) | **Trays** | Sub-visão integrada no `Valet` (e acoplável) + **Concierge** | Faz par com **Plates** (*Plates* = cadeia de efeitos em 1 clipe; *Trays* = bandeja inteira da timeline com vídeo, áudio, ajuste, títulos, cortes e keyframes) |
| Atualização automática / pacote offline | **Albert Updater** | Seção **Atualizações** em Configurações (`SettingsModal`) + banner discreto opcional na `TopBar` | Checagem de manifesto JSON remoto configurável (GitHub Releases / URL própria), instalação offline `.zip`/`.zxp`, validação `SHA-256` e troca desanexada pós-fechamento do Premiere |

---

## 2. Decisões Arquiteturais e Regras do Projeto

1. **Implementação 100% Autoral no Padrão Albert:**
   - Todos os novos recursos serão escritos do zero em TypeScript (`src/shared/`, `src/node/`, `src/jsx/`, `src/client/`) e PowerShell (`scripts/albert-swap.ps1`), utilizando a infraestrutura já validada do Albert (`effectsHost.ts`, `curvesHost.ts`, `importer.ts`, `trackUtils.ts`, `prfpsetParser.ts`, `configStore.ts`, `conciergeSearch.ts`).
   - Nenhum arquivo `.jsx`, `.prproj` ou binário `.exe` externo do KPrime é incorporado.
   - Geração de *Adjustment Layers* e *Solids* é feita sinteticamente em Node (`zlib.gzipSync` gerando XML minimalista de projeto Premiere compatível com dimensões/PAR/fps da sequência ativa).
   - Captura/leitura de imagens na área de transferência do Windows (`Freeze -> Clipboard` e `Paste Image`) utiliza um helper PowerShell STA headless com API nativa `.NET` (`System.Windows.Forms.Clipboard` + `System.Drawing.Bitmap`), sem `.exe` opaco de terceiros.

2. **Compatibilidade Rigorosa CEP 11 / ES3 / Offline:**
   - `src/client/index.html` permanece 100% offline (nenhuma URL `http/https` em tags HTML), preservando o invariante verificado por `scripts/deploy-cep.mjs`. Requisições remotas de manifesto/download ocorrem exclusivamente no backend Node (`src/node/updaterStore.ts`) mediante ação ou configuração explícita.
   - Todos os novos módulos `src/jsx/*.ts` são compilados por `scripts/build-jsx.mjs` em ES3 estrito e validados por `scripts/es3Validator.mjs` e `tests/jsxEs3Build.test.ts`, incrementando juntos `ALBERT_HOST_VERSION` (`src/jsx/index.ts`) e `EXPECTED_HOST_VERSION` (`src/client/state/useAlbertStore.ts`).
   - Interações de drag/reorder/drop nos painéis seguem o padrão PointerEvents do workspace (`draggable={false}` / `blockHtml5DragProps`) para evitar bugs do Chromium 88 no Windows.

3. **Preparação Limpa para Fase 2 (After Effects):**
   - Schemas persistidos (`ValetProfile`, `TrayItem`, `AlbertConfig`) incluem campo opcional `host?: 'PPRO' | 'AEFT'` com default `'PPRO'`, evitando migrações destrutivas no futuro sem implementar código específico de `AEFT` agora.

---

## 3. Subsistemas Detalhados

### 3.1 Valet — Módulo Acoplável de Botões Rápidos

#### Integração no Workspace (`src/client/workspace/workspaceTree.ts`)
- Adiciona `'valet'` a `WorkspaceModuleId` e um preset rápido opcional (ex.: `'valet-controls'` ou fixação livre em qualquer split horizontal/vertical).
- `ValetPanel.tsx` detecta automaticamente a proporção do grupo onde está encaixado:
  - **Modo Faixa Fina** (largura `< 160px` ou altura `< 90px`): botões compactos (ícone ou sigla + badge pequeno de modificador), ideal para encaixar na borda lateral ou topo do Premiere.
  - **Modo Painel Padrão**: grid responsivo com ícone + rótulo + indicadores de páginas (`Alt` / `Shift`) + abas **Botões** / **Trays**.
- **Modificadores em Tempo Real:** segurar `Alt` ou `Shift` com foco no módulo alterna ao vivo o ícone, cor de destaque e rótulo de cada botão que possuir ação configurada na página correspondente; clicar com `Alt`/`Shift` dispara diretamente o slot daquela página.

#### Modelo de Dados (`src/shared/types.ts` & `src/node/valetStore.ts`)
```ts
export type ValetModifierPage = 'normal' | 'alt' | 'shift';

export type ValetSlotAction =
  | { kind: 'tool'; toolId: ValetToolId; params?: Record<string, unknown> }
  | { kind: 'effect'; effectName: string; isAudio?: boolean }
  | { kind: 'prfpset'; presetId: string; presetPath: string; presetName: string; anchorType?: 'in' | 'out' | 'scale'; curveMode?: 'baked' | 'exact' }
  | { kind: 'plate'; plateId: string }
  | { kind: 'mogrt'; assetPath: string; durationSec?: number }
  | { kind: 'tray'; trayId: string; mode?: 'insert' | 'apply' };

export interface ValetButtonSlot {
  label?: string;
  iconType: 'lucide' | 'badge';
  iconValue: string; // nome Lucide ou sigla curta (<= 5 chars)
  accentColor?: string;
  action: ValetSlotAction;
}

export interface ValetButtonDef {
  id: string;
  order: number;
  normal: ValetButtonSlot;
  alt?: ValetButtonSlot;
  shift?: ValetButtonSlot;
}

export interface ValetProfile {
  id: string;
  name: string;
  host: 'PPRO';
  columns?: number; // 0 = auto-fit responsivo
  buttons: ValetButtonDef[];
  updatedAt: string;
}
```
- **Persistência:** `%LOCALAPPDATA%/Albert/valet-profiles.json` + backup/exportação/importação JSON via editor do `Valet`.
- **Regras de Vinculação:**
  - **Presets `.prfpset` nos botões:** o editor de botão abre o seletor direto do índice já escaneado pelo Albert (`discoveredPrfpsets` + `prfpsetParser.ts`), exibindo árvore/pastas do usuário e salvando `presetPath`, `presetId` e `anchorType` (`in`/`out`/`scale`). Ao clicar no botão, aplica diretamente no(s) clipe(s) selecionado(s) usando `applyEffectPayloadFileAction` / motor de efeitos do Albert (com casamento automático de canais de áudio mono/estéreo/5.1).
  - **Plates & MOGRTs nos botões:** qualquer **Plate** (`effect-presets.json`) ou `.mogrt` das bibliotecas configuradas pode ser fixado com 1 clique no menu de contexto (*"Fixar no Valet"*) ou pelo configurador do `Valet`.

#### Ferramentas Rápidas Nativas do Premiere (`src/jsx/valetToolsHost.ts`)
Todas respeitam preferência global de inserção de trilha (**Acima da seleção**, **Sempre no topo** ou **Primeiro espaço livre**), operando em único ponto limpo de undo e retornando resultado estruturado `{ ok, code, message, data }`:

1. `new-seq`: cria sequência a partir do clipe/item selecionado no painel Projeto (ou padrão 1920x1080 / 30fps). Modificador `Alt`: cria variação vertical invertendo largura/altura (9:16).
2. `adj-layer`: busca ou sintetiza `Albert Adjustment <W>x<H>` via `.prproj` mínimo gerado em Node matching dimensões/PAR/fps da sequência ativa (evita duplicatas na bin `Albert/Itens`), insere na trilha segura sobre a seleção ou playhead.
3. `solid`: gera/reaproveita `Albert Solid #<HEX> <W>x<H>` na cor configurada (padrão preto ou branco/hex escolhido no clique com `Alt`/picker) e insere na timeline.
4. `text-mogrt`: insere `.mogrt` padrão de texto (configurável em **Configurações -> Valet -> MOGRT de Texto**, com fallback para busca automática na biblioteca do Albert), ajustado ao intervalo da seleção (ou `5s` no playhead).
5. `nest`: aninha clipes selecionados via `seq.createSubsequence(true)` preservando o alinhamento na menor trilha de vídeo/áudio envolvida.
6. `freeze-frame`: exporta PNG no playhead usando `qe.project.getActiveSequence().exportFramePNG` para `<prprojDir>/Albert/Frames/` (ou `%LOCALAPPDATA%/Albert/Frames/` se projeto sem path). Default: importa e insere clipe de `0.5s` no playhead; `Alt`: estende até o fim do clipe sob o playhead; `Shift`: envia PNG direto para o Clipboard do Windows sem sujar a timeline.
7. `paste-image`: lê imagem ou arquivo de imagem do Clipboard do Windows via helper STA headless, grava PNG datado em `<prprojDir>/Albert/Clipboard/` (ou fallback local), importa para a bin `Albert/Clipboard` e insere na timeline.
8. `flip`: aplica/alterna `Horizontal Flip` (`Alt`: `Vertical Flip`) nos clipes selecionados.
9. `remove-ease`: remove suavização / zera interpolação de keyframes selecionados para linear nos clipes selecionados (reutilizando `curvesHost.ts`).
10. `fill-frame`: calcula escala necessária para preencher a sequência (`cover`; `Alt`: `fit`) respeitando razão de aspecto do clipe e da sequência.
11. `close-gaps`: fecha buracos vazios entre clipes respeitando vínculo A/V (`normal`: apenas no intervalo/trilhas selecionadas; `Alt`: na sequência inteira mantendo sincronia).
12. `marker`: adiciona marcador no playhead (ou no clipe selecionado com `Alt`, cores configuráveis).
13. `anchor-center`: reposiciona `Anchor Point` para o centro geométrico ou canto escolhido sem deslocar visualmente o clipe na tela (compensando `Position`).
14. `stagger-clips`: escalona em escada o início dos clipes selecionados na timeline por passo configurável de frames (padrão `3` frames, ajustável no popup rápido).

---

### 3.2 Trays — Captura e Colagem Multi-Clipe da Timeline (ex-KBind)

Em vez de guardar apenas efeitos de 1 clipe (papel dos **Plates**), uma **Tray** guarda um recorte inteiro de edição da timeline para reaplicar depois em qualquer projeto ou sequência.

#### Captura (`src/jsx/traysHost.ts` — `captureTraySelection`)
- Coleta todos os `trackItem` selecionados em vídeo e áudio na sequência ativa.
- **Deduplicação A/V linkado:** agrupa pares áudio/vídeo pertencentes ao mesmo clipe/média vinculados (`linkGroupId`), preservando um único timing base e flags de vínculo sem duplicar referências.
- **Classificação por item:** `'video' | 'audio' | 'nested' | 'adjustment' | 'mogrt' | 'still' | 'solid'`.
- **Snapshot capturado por clipe:**
  - Tempo relativo ao início da seleção (`startOffsetTicks`), `durationTicks`, `inPointTicks`, `outPointTicks`.
  - Índice relativo de trilha (`videoTrackOffset` / `audioTrackOffset`) em relação à base capturada + modo de canal de áudio.
  - Identidade da fonte: `mediaPath` (mídia/still), `mogrtPath` + valores de controles de texto/parâmetros se MOGRT, ou especificação sintética se `adjustment`/`solid`.
  - Cadeia de efeitos, valores estáticos e keyframes completos (tempos relativos em ticks, valores e amostragem densa de curvas quando aplicável, reutilizando a serialização de `effectsHost.ts`).
- **Limite explícito do DOM Premiere:** marcadores de sequência não são incluídos no snapshot da Tray.

#### Colagem / Aplicação (`insertTraySelection`)
Parâmetros configuráveis (padrão editável na Tray e ajustável na hora da colagem):
- `action`: `'insert'` (recria todos os clipes, fontes e efeitos) | `'apply'` (aplica apenas os efeitos/transformações salvos sobre os clipes atualmente selecionados).
- `alignAt`: `'playhead'` | `'selection-start'` | `'selection-center'` | `'saved-time'`.
- `durationMode`: `'saved'` | `'trim-to-selection'`.
- `trackPlacement`: `'relative'` | `'top'` | `'first-free'`.
- `collisionMode`: `'stack-up'` (nunca sobrescreve clipes existentes: desloca o bloco inteiro para cima preservando distâncias relativas entre trilhas) | `'overwrite'`.
- Reaproveita `ProjectItem` existente se `mediaPath` já estiver no projeto; caso contrário, importa para a bin `Trays/<Profile>`. Para *Adjustment Layer* e *Solid*, recria os itens sintéticos automaticamente na resolução da sequência destino.

#### Armazenamento e UI (`src/node/trayStore.ts`)
- **Escopo Portátil + Global:** espelha a UX aprovada no **Folio**:
  - **Geral:** `%LOCALAPPDATA%/Albert/trays/<profileId>.json`.
  - **Projeto:** `<prprojDir>/Trays/<sanitizedProjectName>/` quando o projeto estiver salvo (facilitando levar cenas/transições/assinaturas junto com a pasta do projeto).
- UI dentro da sub-aba **Trays** no `Valet` (ou guia dedicada): seletor de perfil/escopo (`Projeto` | `Geral`), árvore simples de pastas, busca instantânea, preview de resumo (*"3 clipes · 2 V / 1 A · 4.2s"*), botão **"Capturar Seleção"**, botões de colagem rápida (`Inserir` / `Só Efeitos`), edição de opções padrão e botão **"Fixar como Botão no Valet"**.
- Todas as **Trays** salvas aparecem também no **Concierge** para disparo rápido por teclado.

---

### 3.3 Concierge & Configurações
- **Concierge (`src/shared/conciergeSearch.ts` + `WorkspaceCommandBar.tsx`):**
  - Indexa botões ativos do `Valet`, todas as 14 ferramentas rápidas integradas e todas as `Trays` do escopo ativo (peso por uso recente exatamente como efeitos e comandos).
  - Permite filtrar/buscar por nome (ex.: `Freeze Frame`, `Adj Layer`, `Tray Intro`, `Valet: Cor Padrão`).
- **Configurações (`SettingsModal.tsx`):**
  - Preferência de inserção de trilha (`Acima da seleção` | `Topo` | `Primeiro livre`), `.mogrt` padrão do botão Texto, passo padrão de `Stagger (frames)` e seção **Atualizações**.

---

### 3.4 Auto-Updater & Empacotamento (`src/node/updaterStore.ts` + `scripts/albert-swap.ps1`)

#### Manifesto Remoto & Versão
- Versão corrente lida do bundle / `package.json` (`ALBERT_APP_VERSION`).
- `configStore.ts` adiciona em `AlbertConfig.updater`:
  ```ts
export interface UpdaterConfig {
  manifestUrl: string;          // default: 'https://github.com/willzmkv/Albert/releases/latest/download/albert-update.json'
  allowedHosts: string[];       // default: ['github.com', '*.githubusercontent.com']
  autoCheckOnStartup: boolean;  // default: true
  lastCheckedAt?: string;
  lastSkippedVersion?: string;
}
```
- Formato esperado de `albert-update.json` (anexado na Release pública em `https://github.com/willzmkv/Albert/releases`):
```json
{
  "version": "1.1.0",
  "releasedAt": "2026-12-05T12:00:00Z",
  "notes": ["..."],
  "packageUrl": "https://github.com/willzmkv/Albert/releases/download/v1.1.0/Albert-1.1.0.zip",
  "sha256": "<64-hex>"
}
```

#### Segurança e Modos de Instalação
1. **Remoto (Automático):**
   - `updaterStore.checkForUpdates()` baixa apenas JSON sob `https:` com host em `allowedHosts` (validação estrita de URL sem redirecionamentos fora da allowlist).
   - Comparação SemVer estrita (`1.1.0 > 1.0.0`).
   - Se houver atualização e o usuário clicar **Atualizar**: baixa `.zip`/`.zxp` para `%LOCALAPPDATA%/Albert/updates/downloads/`, verifica **SHA-256 exato** em stream, extrai para staging temporário e valida integridade mínima obrigatória (`CSXS/manifest.xml` com `ExtensionBundleId="com.albert.premiere"`, `client/index.html`, `jsx/albert-ppro.jsx`). Falhou qualquer verificação -> **fail-closed**, aborta e limpa staging sem tocar na extensão instalada.
2. **Offline por Arquivo Local:**
   - Botão **"Instalar pacote (.zip / .zxp)"** na aba **Configurações -> Atualizações**: seleciona um arquivo local no Windows, aplica exatamente o mesmo pipeline de validação estrutural + staging (`SHA-256` opcional quando fornecido em `.sha256` vizinho).

#### Troca Atômica Desanexada (`scripts/albert-swap.ps1`)
- No Windows dentro do Premiere Pro (CEP / Chromium `libuv`), processos filhos diretos herdam o job object do `CEPHtmlEngine` e são mortos quando o Premiere fecha — justamente quando os arquivos da extensão são destravados.
- Por isso, `updaterStore.armSwap()` gera um arquivo `job.json` validado e executa `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/albert-swap.ps1 -Job <job.json>`, que imediatamente se relança com `-Relaunched` via `Start-Process` para sair do job object.
- O processo desanexado:
  1. Grava `result.json` = `pending` em `%LOCALAPPDATA%/Albert/updates/`.
  2. Faz polling leve aguardando encerramento de `Adobe Premiere Pro` e `Adobe Media Encoder` (teto configurável, padrão 720 min).
  3. Renomeia `%APPDATA%\Adobe\CEP\extensions\com.albert.premiere` para `.bak-<timestamp>`, copia o staging verificado para o destino, preserva eventual pasta `vendor/` existente caso o novo pacote não embarque uma nova, remove `.bak` e grava `result.json` = `installed`.
  4. Em caso de erro de I/O na cópia, restaura automaticamente `.bak` (**rollback**) e grava `result.json` = `failed` com mensagem clara lida na próxima abertura do Albert.
  5. **Todos os dados do usuário permanecem intocados** fora da pasta da extensão (`%LOCALAPPDATA%/Albert/` + pastas portáteis `Folio/`, `Etiquette/`, `Trays/` nos projetos).

#### Script de Empacotamento (`scripts/pack-zxp.mjs`)
- Novo comando `npm run pack`: roda `npm run build`, monta `dist/cep-stage/`, empacota `dist/release/Albert-<version>.zip` (e `.zxp` se certificado configurado), calcula `SHA-256` e gera `dist/release/albert-update.json` pronto para upload no GitHub Releases ou distribuição offline.

---

## 4. Tratamento de Erros e UX de Feedback

- **Feedback não-bloqueante:** nenhuma operação ExtendScript chama `alert()`. Erros retornam códigos claros traduzidos em toasts/status discretos no `Valet` (ex.: nenhuma sequência aberta, nenhum clipe selecionado, efeito não encontrado no idioma do Premiere, extensão sendo atualizada após fechar o Premiere).
- **Segurança de dados:** escrita atômica (`write tmp -> rename` com retry contra lock de antivírus/Windows Defender) em `valetStore.ts`, `trayStore.ts` e `updaterStore.ts`, mantendo a mesma resiliência implementada no `folioStore.ts` e `configStore.ts`.

---

## 5. Plano de Verificação e Testes

1. **Testes Unitários (Vitest):**
   - `tests/valetStore.test.ts`: validação/sanitização de perfis e botões, páginas `normal`/`alt`/`shift`, pin de `.prfpset`, `Plates`, `.mogrt` e `Trays`.
   - `tests/valetPrprojBuilder.test.ts`: validação de XML + gzip de `Adjustment Layer` e `Solid` sintéticos para múltiplas resoluções e frame rates (`23.976`, `29.97`, `59.94`, vertical `1080x1920`).
   - `tests/trayStore.test.ts`: persistência escopo Geral vs Projeto portátil, deduplicação A/V, cálculo de colisão de trilhas (`stack-up` vs `overwrite`).
   - `tests/updaterStore.test.ts`: comparação SemVer, rejeição de host fora da allowlist, falha obrigatória por SHA-256 divergente (fail-closed), rejeição de `.zip` inválido sem `CSXS/manifest.xml` válido.
   - `tests/jsxEs3Build.test.ts`: validação estrita ES3 após adicionar `valetToolsHost.ts` e `traysHost.ts` + paridade `ALBERT_HOST_VERSION` == `EXPECTED_HOST_VERSION`.
   - `tests/swapScript.test.ts` (ou smoke PowerShell): teste isolado em diretório temporário validando backup + troca + preservação de `vendor/` + rollback em falha simulada.
2. **Build & Deploy Local:**
   - `npm run test`, `npm run typecheck`, `npm run deploy` com paridade `SHA-256` em `albert-ppro.jsx` + verificação de offline em `client/index.html`.
