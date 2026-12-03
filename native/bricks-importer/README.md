# Albert Bricks Importer (`Albert_BricksImporter.prm`)

Módulo nativo C++ desacoplado para permitir **arrastar e soltar (Drag & Drop)** arquivos `.mogrt` diretamente da aba **Browse** do Albert para a timeline do Premiere Pro.

Sem este `.prm` instalado, o restante do painel (inserção no playhead, modo Transition, Substituir MOGRT, Drag & Drop de `.mp4`/`.mov`/`.wav`/`.mp3`/`.png`/`.jpg`, abas Edit e Curves) continua funcionando normalmente.

## Compilado com Premiere Pro 27.0 C++ SDK
- SDK extraído em `native/bricks-importer/sdk/Premiere Pro 27.0 C++ SDK` (ignorado pelo `.gitignore`).
- Saída gerada: `native/bricks-importer/build/Release/Albert_BricksImporter.prm` (exportando `xImportEntry` e recurso `IMPT`).

## Como recompilar

```powershell
cd D:\Albert\native\bricks-importer
cmake -B build -A x64
cmake --build build --config Release
.\build\Release\albert_bricks_parser_test.exe
```

*(Caso queira apontar outro caminho de SDK, passe `-DPREMIERE_SDK_ROOT="C:/caminho/PremiereProSDK"` ao `cmake`.)*

## Instalação na pasta MediaCore (requer Administrador)

Copie `D:\Albert\native\bricks-importer\build\Release\Albert_BricksImporter.prm` pelo Windows Explorer (aceitando o UAC de Administrador) ou em um PowerShell aberto **Como Administrador**:

```powershell
Copy-Item "D:\Albert\native\bricks-importer\build\Release\Albert_BricksImporter.prm" "C:\Program Files\Adobe\Common\Plug-ins\7.0\MediaCore\Albert_BricksImporter.prm" -Force
```

Depois reinicie o Premiere Pro e marque **Habilitar Drag-and-Drop de MOGRTs** em **Albert > Configurações**.
