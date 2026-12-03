# Albert After Effects Starter Pack (`ae-tools`)

Script ExtendScript 100% original para o **Adobe After Effects** que gera automaticamente 9 templates `.mogrt` prontos para o dia a dia em `D:\MH_Export_mogrt\`, organizados nas 3 categorias solicitadas:

- **Transitions**:
  - `Albert Slide Push Left.mogrt`
  - `Albert Whip Zoom In.mogrt`
  - `Albert Glitch Flash Cut.mogrt`
- **Titles & Typography**:
  - `Albert Modern Lower Third.mogrt` (largura automática com `sourceRectAtTime()`)
  - `Albert Kinetic Big Title.mogrt`
  - `Albert Boxed Subtitle.mogrt` (caixa responsiva ao texto)
- **Graphic Components**:
  - `Albert Callout Pill.mogrt`
  - `Albert Accent Divider Bar.mogrt`
  - `Albert Highlight Badge.mogrt`

## Como executar amanhã (1 clique)
1. Abra o **Adobe After Effects** (com um projeto vazio ou qualquer projeto aberto — o script cria suas próprias composições em um único undo group).
2. Vá em **File > Scripts > Run Script File...** e selecione:
   `D:\Albert\ae-tools\create_albert_starter_pack.jsx`
3. Aguarde alguns segundos pelo alerta confirmando os `.mogrt` exportados em `D:\MH_Export_mogrt\`.
4. No **Premiere Pro > Window > Extensions > Albert**, clique no botão **Refresh** (ícone de recarregar) — os novos MOGRTs aparecerão imediatamente com thumbnails e controles completos na aba **Edit**.

> Dica: Se você também quiser converter `.aep` próprios em lote no futuro, mantenha o padrão do After Effects de expor controles de efeito (`Slider`, `Color`, `Checkbox`) e textos na **Essential Graphics Panel** antes de exportar `.mogrt`.
