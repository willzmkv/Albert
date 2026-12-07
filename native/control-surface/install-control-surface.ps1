param(
  [string]$SourceAcsrf = ""
)

$ErrorActionPreference = "Stop"
$targetDir = "C:\Program Files\Adobe\Common\Plug-ins\ControlSurface"
$targetPath = Join-Path $targetDir "Albert_ControlSurface.acsrf"

if (-not $SourceAcsrf) {
  $candidates = @(
    (Join-Path $PSScriptRoot "Albert_ControlSurface.acsrf"),
    (Join-Path $PSScriptRoot "build\Release\Albert_ControlSurface.acsrf")
  )
  foreach ($cand in $candidates) {
    if (Test-Path -LiteralPath $cand) {
      $SourceAcsrf = $cand
      break
    }
  }
  if (-not $SourceAcsrf) {
    $SourceAcsrf = $candidates[0]
  }
}

if (-not (Test-Path -LiteralPath $SourceAcsrf)) {
  throw "Built plugin not found at: $SourceAcsrf"
}

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
  Write-Host "Solicitando elevacao UAC para copiar Albert_ControlSurface.acsrf para $targetDir..."
  $argList = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $PSCommandPath, '-SourceAcsrf', $SourceAcsrf)
  $proc = Start-Process -FilePath "powershell.exe" -ArgumentList $argList -Verb RunAs -Wait -PassThru
  if ($proc.ExitCode -ne 0) {
    throw "Instalacao falhou com ExitCode $($proc.ExitCode)."
  }
  exit 0
}

$prProc = Get-Process -Name "Adobe Premiere Pro" -ErrorAction SilentlyContinue
if ($prProc) {
  throw "Feche o Adobe Premiere Pro antes de atualizar Albert_ControlSurface.acsrf ($targetPath pode estar em uso)."
}

if (-not (Test-Path -LiteralPath $targetDir)) {
  New-Item -ItemType Directory -Path $targetDir -Force | Out-Null
}
Copy-Item -LiteralPath $SourceAcsrf -Destination $targetPath -Force
$hash = (Get-FileHash -LiteralPath $targetPath -Algorithm SHA256).Hash
Write-Host "Instalado com sucesso: $targetPath (SHA256=$hash)"
