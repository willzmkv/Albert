param(
    [string]$Job = '',
    [string]$TargetDir = '',
    [string]$StagingDir = '',
    [string]$ResultFile = '',
    [string]$Version = '',
    [string[]]$HostProcesses = @('Adobe Premiere Pro', 'Adobe Media Encoder'),
    [int]$PostCloseDelaySeconds = 2,
    [int]$TimeoutMinutes = 720,
    [switch]$Relaunched
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$hostProcessesProvided = $PSBoundParameters.ContainsKey('HostProcesses')

if (-not [string]::IsNullOrWhiteSpace($Job)) {
    if (-not (Test-Path -LiteralPath $Job)) {
        throw "Swap job file not found: $Job"
    }
    $jobRaw = Get-Content -LiteralPath $Job -Raw -Encoding UTF8
    $jobData = $jobRaw | ConvertFrom-Json

    if ([string]::IsNullOrWhiteSpace($TargetDir) -and ($jobData.PSObject.Properties.Name -contains 'targetDir')) {
        $TargetDir = [string]$jobData.targetDir
    }
    if ([string]::IsNullOrWhiteSpace($StagingDir) -and ($jobData.PSObject.Properties.Name -contains 'stagedDir')) {
        $StagingDir = [string]$jobData.stagedDir
    }
    if ([string]::IsNullOrWhiteSpace($ResultFile) -and ($jobData.PSObject.Properties.Name -contains 'resultFile')) {
        $ResultFile = [string]$jobData.resultFile
    }
    if ([string]::IsNullOrWhiteSpace($Version) -and ($jobData.PSObject.Properties.Name -contains 'version')) {
        $Version = [string]$jobData.version
    }
    if (-not $hostProcessesProvided -and ($jobData.PSObject.Properties.Name -contains 'hostProcesses') -and ($null -ne $jobData.hostProcesses)) {
        $HostProcesses = @($jobData.hostProcesses | ForEach-Object { [string]$_ } | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
    }
}

$HostProcesses = @($HostProcesses | ForEach-Object { [string]$_ } | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })

if (-not $Relaunched) {
    $argList = @(
        '-NoProfile',
        '-ExecutionPolicy', 'Bypass',
        '-File', ('"' + $PSCommandPath + '"'),
        '-Relaunched'
    )
    if (-not [string]::IsNullOrWhiteSpace($Job)) {
        $argList += @('-Job', ('"' + $Job + '"'))
    }
    if ($PSBoundParameters.ContainsKey('TargetDir') -and -not [string]::IsNullOrWhiteSpace($TargetDir)) {
        $argList += @('-TargetDir', ('"' + $TargetDir + '"'))
    }
    if ($PSBoundParameters.ContainsKey('StagingDir') -and -not [string]::IsNullOrWhiteSpace($StagingDir)) {
        $argList += @('-StagingDir', ('"' + $StagingDir + '"'))
    }
    if ($PSBoundParameters.ContainsKey('ResultFile') -and -not [string]::IsNullOrWhiteSpace($ResultFile)) {
        $argList += @('-ResultFile', ('"' + $ResultFile + '"'))
    }
    if ($PSBoundParameters.ContainsKey('Version') -and -not [string]::IsNullOrWhiteSpace($Version)) {
        $argList += @('-Version', ('"' + $Version + '"'))
    }
    if ($hostProcessesProvided) {
        if ($HostProcesses.Count -eq 0) {
            $argList += @('-HostProcesses', '""')
        } else {
            $quotedProcs = @($HostProcesses | ForEach-Object { '"' + $_ + '"' })
            $argList += @('-HostProcesses', ($quotedProcs -join ','))
        }
    }
    if ($PSBoundParameters.ContainsKey('PostCloseDelaySeconds')) {
        $argList += @('-PostCloseDelaySeconds', [string]$PostCloseDelaySeconds)
    }
    if ($PSBoundParameters.ContainsKey('TimeoutMinutes')) {
        $argList += @('-TimeoutMinutes', [string]$TimeoutMinutes)
    }

    Start-Process -FilePath 'powershell.exe' -ArgumentList $argList -WindowStyle Hidden | Out-Null
    exit 0
}

function Write-ResultFile {
    param(
        [string]$Status,
        [string]$Ver,
        [string]$Msg
    )
    if ([string]::IsNullOrWhiteSpace($ResultFile)) {
        return
    }
    $resultParent = [System.IO.Path]::GetDirectoryName($ResultFile)
    if (-not [string]::IsNullOrWhiteSpace($resultParent)) {
        [System.IO.Directory]::CreateDirectory($resultParent) | Out-Null
    }
    $payload = [ordered]@{
        status = $Status
        version = $Ver
    }
    if (-not [string]::IsNullOrWhiteSpace($Msg)) {
        $payload['message'] = $Msg
    }
    $json = $payload | ConvertTo-Json -Compress
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($ResultFile, $json, $utf8NoBom)
}

function Test-RequiredBundleFiles {
    param([string]$RootDir)
    $required = @(
        (Join-Path $RootDir 'CSXS\manifest.xml'),
        (Join-Path $RootDir 'client\index.html'),
        (Join-Path $RootDir 'jsx\albert-ppro.jsx')
    )
    foreach ($reqFile in $required) {
        if (-not (Test-Path -LiteralPath $reqFile -PathType Leaf)) {
            throw "Required bundle file missing: $reqFile"
        }
    }
}

$movedToBak = $false
$bakDir = ''

try {
    Write-ResultFile -Status 'pending' -Ver $Version -Msg ''

    if ([string]::IsNullOrWhiteSpace($StagingDir)) {
        throw 'StagingDir is required.'
    }
    if ([string]::IsNullOrWhiteSpace($TargetDir)) {
        throw 'TargetDir is required.'
    }

    Test-RequiredBundleFiles -RootDir $StagingDir

    if ($HostProcesses.Count -gt 0) {
        $deadline = (Get-Date).AddMinutes($TimeoutMinutes)
        while ($true) {
            $running = @(Get-Process -Name $HostProcesses -ErrorAction SilentlyContinue)
            if ($running.Count -eq 0) {
                break
            }
            if ((Get-Date) -gt $deadline) {
                throw "Timed out waiting for host processes to exit: $($HostProcesses -join ', ')"
            }
            Start-Sleep -Seconds 1
        }
    }

    if ($PostCloseDelaySeconds -gt 0) {
        Start-Sleep -Seconds $PostCloseDelaySeconds
    }

    $targetParent = [System.IO.Path]::GetDirectoryName($TargetDir)
    if (-not [string]::IsNullOrWhiteSpace($targetParent)) {
        [System.IO.Directory]::CreateDirectory($targetParent) | Out-Null
    }

    $stamp = Get-Date -Format 'yyyyMMddHHmmss'
    $bakDir = "$TargetDir.bak-$stamp"

    if (Test-Path -LiteralPath $TargetDir) {
        Move-Item -LiteralPath $TargetDir -Destination $bakDir -Force
        $movedToBak = $true
    }

    New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null
    foreach ($entry in [System.IO.Directory]::GetFileSystemEntries($StagingDir)) {
        Copy-Item -LiteralPath $entry -Destination $TargetDir -Recurse -Force
    }

    if ($movedToBak) {
        $bakVendor = Join-Path $bakDir 'vendor'
        $targetVendor = Join-Path $TargetDir 'vendor'
        if ((Test-Path -LiteralPath $bakVendor -PathType Container) -and -not (Test-Path -LiteralPath $targetVendor)) {
            Copy-Item -LiteralPath $bakVendor -Destination $targetVendor -Recurse -Force
        }
    }

    Test-RequiredBundleFiles -RootDir $TargetDir

    if ($movedToBak -and (Test-Path -LiteralPath $bakDir)) {
        Remove-Item -LiteralPath $bakDir -Recurse -Force -ErrorAction SilentlyContinue
    }

    Write-ResultFile -Status 'installed' -Ver $Version -Msg ''
    exit 0
}
catch {
    $errMsg = $_.Exception.Message
    if ($movedToBak -and -not [string]::IsNullOrWhiteSpace($bakDir) -and (Test-Path -LiteralPath $bakDir)) {
        try {
            if (Test-Path -LiteralPath $TargetDir) {
                Remove-Item -LiteralPath $TargetDir -Recurse -Force -ErrorAction SilentlyContinue
            }
            Move-Item -LiteralPath $bakDir -Destination $TargetDir -Force
        }
        catch {
            $errMsg = "$errMsg (Rollback failed: $($_.Exception.Message))"
        }
    }
    Write-ResultFile -Status 'failed' -Ver $Version -Msg $errMsg
    Write-Error $errMsg
    exit 1
}
