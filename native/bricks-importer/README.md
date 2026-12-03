# Albert Bricks Importer (`Albert_BricksImporter.prm`)

Módulo nativo C++ desacoplado (opcional) para permitir **arrastar e soltar (Drag & Drop)** arquivos `.mogrt` diretamente da aba **Browse** do Albert para a timeline do Premiere Pro.

Sem este `.prm` instalado, você usa os botões **Inserir no Playhead**, **Transition** e **Substituir** (ou arrasta `.mp4`/`.mov`/`.wav`/`.mp3`/`.png`/`.jpg` nativamente via CEP).

## Como funciona
1. Ao arrastar um `.mogrt` (com a opção ativada em Settings), o Albert grava um pequeno JSON temporário `.albertbricks` em `%LOCALAPPDATA%\Albert\temp\`.
2. Este plugin `.prm` informa ao Premiere Pro que o `.albertbricks` é um clipe válido transparente/silencioso com a duração exata e presença/ausência de áudio do MOGRT.
3. No evento `onDragEnd`, o host ExtendScript (`$.albert.dropBricks`) captura a track e o tempo exato do placeholder, executa `qe.project.undo()` para removê-lo e chama `sequence.importMGT(...)` exatamente naquela posição.

## Como compilar quando você tiver o Adobe Premiere Pro SDK

1. Baixe o **Adobe Premiere Pro SDK** no Adobe Developer Portal e extraia em (por exemplo) `C:\SDKs\PremiereProSDK`.
2. Abra o **Developer PowerShell for VS 2022/2026** e execute:

```powershell
cd D:\Albert\native\bricks-importer
cmake -B build -G Ninja -DPREMIERE_SDK_ROOT="C:/SDKs/PremiereProSDK"
cmake --build build --config Release
```

3. *(Se a versão do seu SDK exigir recurso PiPL explícito para descoberta do Importer)*, inclua o `.r` compilado via `PiPLTool.exe` do próprio SDK no `CMakeLists.txt`.
4. Copie o `build/Albert_BricksImporter.prm` para:
   `C:\Program Files\Adobe\Common\Plug-ins\7.0\MediaCore\Albert_BricksImporter.prm`
5. Reinicie o Premiere Pro e habilite **Usar Albert_BricksImporter.prm** em **Albert > Settings**.

## Teste local do parser `.albertbricks` (sem Premiere SDK)

Mesmo sem o SDK da Adobe instalado, o teste unitário do parser C++ pode ser compilado localmente com CMake + Ninja + MSVC:

```powershell
cmake -B build -G Ninja
cmake --build build
.\build\albert_bricks_parser_test.exe
```
