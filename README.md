# Albert — Adobe Premiere Pro CEP Extension (`com.albert.premiere`)

Extensão CEP pessoal e 100% original para **Adobe Premiere Pro** (React 18 + TypeScript + Zustand + d3 + bezier-easing + Node `--enable-nodejs` + ExtendScript ES3), reunindo:

1. **Browse:** Navegação recursiva em pastas locais (`D:\MH_Export_mogrt`, `D:\MH_Export`, `Common\Motion Graphics Templates` e pastas customizadas), thumbnails & previews animados gerados via `ffmpeg` (PNG/WebM/WebP) + waveforms e preview de áudio, favoritos, busca, Drag & Drop nativo CEP (`com.adobe.cep.dnd.file.0`), inserção automática no playhead (track livre + escala 100), modo **Transition** centralizado no corte e **Substituir MOGRT** preservando textos e cores.
2. **Edit:** Sincronização em tempo real com a seleção da Timeline (suporta até 8 MOGRTs simultâneos por interseção de controles), enriquecimento de schema via `definition.json`, edição completa (`Text` + fonte/tamanho/negrito/itálico/caps, `Color`, `Slider`, `Checkbox`, `Dropdown`, `Angle`, `Point2D`, `Duration`), Presets por template, Paletas de Cores e Undo/Redo.
3. **Curves (Bezier Baker):** Editor interativo **d3** de curvas `cubic-bezier(x1,y1,x2,y2)` com pontos de controle arrastáveis (permitindo *overshoot* com `y` fora de `[0,1]`), ponto de preview animado em ~1s + indicador vertical, campos numéricos editáveis, 6 presets (`Ease In/Out`, `Ease Out`, `Ease In`, `Smooth`, `Snappy`, `Overshoot`), controle de densidade (`samples` de `8` a `60`, padrão `24`), botão **Apply** e **Reset segment** com indicador `"baked / N keys"`.
4. **Módulos auxiliares incluídos:**
   - [`ae-tools/create_albert_starter_pack.jsx`](ae-tools/create_albert_starter_pack.jsx): script original para After Effects que cria 9 `.mogrt` iniciais em `D:\MH_Export_mogrt\` (*Transitions*, *Titles & Typography* e *Graphic Components*).
   - [`native/bricks-importer/`](native/bricks-importer/README.md): projeto CMake C++ desacoplado (`Albert_BricksImporter.prm`) pronto para compilar assim que o **Adobe Premiere Pro SDK** estiver disponível.

---

## Como o Curves funciona (Baking & Seleção no Premiere)

- **Limitação da API do Premiere Pro (Baking):** A API pública de ExtendScript do Premiere não permite configurar handles temporais Bezier de forma confiável. Por isso, o **Albert Curves** reproduz a curva por **baking**: cada segmento selecionado `A(tA, vA) -> B(tB, vB)` tem o progresso normalizado `p = (t - tA) / (tB - tA)` avaliado via `bezier-easing(x1, y1, x2, y2)(p)` e é preenchido com `N` keyframes amostrados (alinhados ao grid de frames via `videoFrameRate` / `254016000000` ticks/s, deduplicados no mesmo frame) em interpolação **Linear (`0`)**, mantendo os valores exatos de `A` e `B`. Funciona tanto para propriedades escalares (`Opacity`, sliders) quanto multidimensionais (`Position 2D`, `Scale`, etc.).
- **Limitação de seleção no ExtendScript:** O Premiere Pro não expõe via ExtendScript quais keyframes individuais o usuário destacou no painel *Effect Controls*. Para resolver isso de forma transparente na UI: selecione o **clipe** na timeline e escolha na aba **Curves** a propriedade animada (qualquer parâmetro com `2+` keyframes) e o escopo (`All segments` ou um segmento específico por índice e timecode).
- **Undo / Reset:** Antes de aplicar o baking, os keyframes originais (tempo, valor e tipo de interpolação) são serializados em memória para que **Reset segment** os restaure exatamente. `Cmd/Ctrl+Z` no Premiere também reverte o baking.

---

## Instalação em Desenvolvimento (Já Configurada)

```powershell
cd D:\Albert
npm install
npm test
npm run deploy
```

- `npm run deploy` compila TypeScript, cria o bundle client offline (IIFE em `dist/client`), compila o host ExtendScript ES3 (`dist/jsx/albert-ppro.jsx`), valida que não há URLs remotas no HTML e copia tudo para:
  - `dist/cep-stage/` (pacote pronto para assinar em `.zxp`)
  - `%APPDATA%\Adobe\CEP\extensions\com.albert.premiere\`
- Modo debug CEP (`PlayerDebugMode = 1` em `HKCU:\Software\Adobe\CSXS.9..13`) habilita o carregamento da extensão sem assinatura no **Premiere Pro > Window > Extensions > Albert**.

---

## Empacotamento Assinado `.zxp` (Quando Instalar o `ZXPSignCmd`)

O utilitário oficial da Adobe `ZXPSignCmd.exe` não vem pré-instalado neste sistema. Quando precisar gerar um instalador `.zxp` distribuível:

1. Baixe o **ZXPSignCmd** no repositório oficial da Adobe (`Adobe-CEP/CEP-Resources`).
2. Gere um certificado autoassinado (uma única vez) e assine `dist/cep-stage`:

```powershell
# 1. Gerar certificado
ZXPSignCmd -selfSignedCert BR SP Albert Dev dev@example.com "minha-senha" D:\Albert\dist\albert-cert.p12

# 2. Empacotar e assinar o .zxp a partir de dist/cep-stage
npm run deploy
ZXPSignCmd -sign D:\Albert\dist\cep-stage D:\Albert\dist\Albert.zxp D:\Albert\dist\albert-cert.p12 "minha-senha" -tsa http://timestamp.digicert.com
```

3. Instale o `Albert.zxp` usando **Aescripts ZXP Installer** ou **Anastasiy's Extension Manager**.

---

## Checklist de Validação Manual no Premiere Pro & After Effects (5 Itens Curves + Fluxo Albert)

1. **Curves — Opacity Ease In/Out + Undo (`Cmd/Ctrl+Z`):** Em um clipe com `Opacity` animada `0 -> 100`, aplique o preset **Ease In/Out** na aba **Curves**; verifique início/fim suaves no preview do monitor de programa e pressione `Ctrl+Z` (deve reverter para os 2 keyframes originais).
2. **Curves — Position 2D Overshoot:** Anime `Position` entre dois pontos, escolha **Overshoot** `[0.34, 1.56, 0.64, 1]` e clique **Apply**; confirme que os eixos `X` e `Y` ultrapassam o destino e assentam sem saltos de sub-frame, com badge `baked / N keys`.
3. **Curves — Curva Customizada no Editor d3:** Arraste manualmente os handles amarelo/ciano no gráfico d3 (observando o ponto branco de preview live) e confirme após **Apply** que a aceleração na timeline acompanha o preview.
4. **Curves — Escopo `All segments` (4 keyframes):** Crie 4 keyframes em uma propriedade, selecione **All segments** e clique **Apply**; confirme que todos os 3 intervalos foram suavizados em sequência.
5. **Curves — `Reset segment`:** Após qualquer **Apply**, clique em **Reset segment** e confirme que todos os keyframes intermediários são removidos e os keyframes originais (tempos, valores e interpolação) são restaurados exatamente.
6. **Albert Browse / Edit / AE Starter Pack:** Rode `ae-tools/create_albert_starter_pack.jsx` no After Effects, clique **Refresh** no Albert, teste busca/hover video/áudio, inserção na timeline, transição centralizada no corte e edição simultânea de MOGRTs na aba **Edit**.
