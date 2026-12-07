param(
    [string]$Job = '',
    [string]$TargetDir = '',
    [string]$StagingDir = '',
    [string]$ResultFile = '',
    [string]$Version = '',
    [string[]]$HostProcesses = @('Adobe Premiere Pro', 'Adobe Media Encoder'),
    [int]$PostCloseDelaySeconds = 2,
    [int]$TimeoutMinutes = 720,
    [switch]$Relaunched,
    [Alias('AppDataRoot')]
    [string]$AppDataDir = '',
    [string]$LocalAppDataDir = '',
    [string]$ProgramFilesDir = '',
    [string]$UxpTargetDir = '',
    [switch]$DeploySideComponents,
    [switch]$SkipControlSurfaceInstall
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
    $jobProps = $jobData.PSObject.Properties.Name

    if ([string]::IsNullOrWhiteSpace($TargetDir) -and ($jobProps -contains 'targetDir')) {
        $TargetDir = [string]$jobData.targetDir
    }
    if ([string]::IsNullOrWhiteSpace($StagingDir) -and ($jobProps -contains 'stagedDir')) {
        $StagingDir = [string]$jobData.stagedDir
    }
    if ([string]::IsNullOrWhiteSpace($ResultFile) -and ($jobProps -contains 'resultFile')) {
        $ResultFile = [string]$jobData.resultFile
    }
    if ([string]::IsNullOrWhiteSpace($Version) -and ($jobProps -contains 'version')) {
        $Version = [string]$jobData.version
    }
    if (-not $hostProcessesProvided -and ($jobProps -contains 'hostProcesses') -and ($null -ne $jobData.hostProcesses)) {
        $HostProcesses = @($jobData.hostProcesses | ForEach-Object { [string]$_ } | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
    }
    if ([string]::IsNullOrWhiteSpace($AppDataDir) -and ($jobProps -contains 'appDataDir')) {
        $AppDataDir = [string]$jobData.appDataDir
    }
    if ([string]::IsNullOrWhiteSpace($LocalAppDataDir) -and ($jobProps -contains 'localAppDataDir')) {
        $LocalAppDataDir = [string]$jobData.localAppDataDir
    }
    if ([string]::IsNullOrWhiteSpace($ProgramFilesDir) -and ($jobProps -contains 'programFilesDir')) {
        $ProgramFilesDir = [string]$jobData.programFilesDir
    }
    if ([string]::IsNullOrWhiteSpace($UxpTargetDir) -and ($jobProps -contains 'uxpTargetDir')) {
        $UxpTargetDir = [string]$jobData.uxpTargetDir
    }
    if (-not $DeploySideComponents -and ($jobProps -contains 'deploySideComponents') -and [bool]$jobData.deploySideComponents) {
        $DeploySideComponents = $true
    }
    if (-not $SkipControlSurfaceInstall -and ($jobProps -contains 'skipControlSurfaceInstall') -and [bool]$jobData.skipControlSurfaceInstall) {
        $SkipControlSurfaceInstall = $true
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
    if (-not [string]::IsNullOrWhiteSpace($AppDataDir)) {
        $argList += @('-AppDataDir', ('"' + $AppDataDir + '"'))
    }
    if (-not [string]::IsNullOrWhiteSpace($LocalAppDataDir)) {
        $argList += @('-LocalAppDataDir', ('"' + $LocalAppDataDir + '"'))
    }
    if (-not [string]::IsNullOrWhiteSpace($ProgramFilesDir)) {
        $argList += @('-ProgramFilesDir', ('"' + $ProgramFilesDir + '"'))
    }
    if (-not [string]::IsNullOrWhiteSpace($UxpTargetDir)) {
        $argList += @('-UxpTargetDir', ('"' + $UxpTargetDir + '"'))
    }
    if ($DeploySideComponents) {
        $argList += '-DeploySideComponents'
    }
    if ($SkipControlSurfaceInstall) {
        $argList += '-SkipControlSurfaceInstall'
    }

    Start-Process -FilePath 'powershell.exe' -ArgumentList $argList -WindowStyle Hidden | Out-Null
    exit 0
}

function Write-Utf8NoBomFile {
    param(
        [string]$Path,
        [string]$Content
    )
    $parent = [System.IO.Path]::GetDirectoryName($Path)
    if (-not [string]::IsNullOrWhiteSpace($parent)) {
        [System.IO.Directory]::CreateDirectory($parent) | Out-Null
    }
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($Path, $Content, $utf8NoBom)
}

function Write-AtomicTextFile {
    param(
        [string]$Path,
        [string]$Content
    )
    $parent = [System.IO.Path]::GetDirectoryName($Path)
    if (-not [string]::IsNullOrWhiteSpace($parent)) {
        [System.IO.Directory]::CreateDirectory($parent) | Out-Null
    }
    $tmpPath = "$Path.tmp.$PID"
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText($tmpPath, $Content, $utf8NoBom)
    Move-Item -LiteralPath $tmpPath -Destination $Path -Force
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
    $payload = [ordered]@{
        status = $Status
        version = $Ver
    }
    if (-not [string]::IsNullOrWhiteSpace($Msg)) {
        $payload['message'] = $Msg
    }
    $json = $payload | ConvertTo-Json -Compress
    Write-Utf8NoBomFile -Path $ResultFile -Content $json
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

function Deploy-UxpBridgeAtomically {
    param(
        [string]$SourceDir,
        [string]$DestDir,
        [string]$Stamp
    )
    $requiredUxp = @('manifest.json', 'index.html', 'index.js')
    foreach ($f in $requiredUxp) {
        $srcFile = Join-Path $SourceDir $f
        if (-not (Test-Path -LiteralPath $srcFile -PathType Leaf)) {
            throw "Required UXP bridge file missing: $srcFile"
        }
    }

    $destParent = [System.IO.Path]::GetDirectoryName($DestDir)
    if (-not [string]::IsNullOrWhiteSpace($destParent)) {
        [System.IO.Directory]::CreateDirectory($destParent) | Out-Null
    }

    $uxpBakDir = "$DestDir.bak-$Stamp"
    $uxpMoved = $false
    try {
        if (Test-Path -LiteralPath $DestDir) {
            Move-Item -LiteralPath $DestDir -Destination $uxpBakDir -Force
            $uxpMoved = $true
        }
        New-Item -ItemType Directory -Path $DestDir -Force | Out-Null
        foreach ($f in $requiredUxp) {
            Copy-Item -LiteralPath (Join-Path $SourceDir $f) -Destination (Join-Path $DestDir $f) -Force
        }
        foreach ($f in $requiredUxp) {
            if (-not (Test-Path -LiteralPath (Join-Path $DestDir $f) -PathType Leaf)) {
                throw "Deployed UXP bridge file missing: $f"
            }
        }
        if ($uxpMoved -and (Test-Path -LiteralPath $uxpBakDir)) {
            Remove-Item -LiteralPath $uxpBakDir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
    catch {
        if ($uxpMoved -and (Test-Path -LiteralPath $uxpBakDir)) {
            try {
                if (Test-Path -LiteralPath $DestDir) {
                    Remove-Item -LiteralPath $DestDir -Recurse -Force -ErrorAction SilentlyContinue
                }
                Move-Item -LiteralPath $uxpBakDir -Destination $DestDir -Force
            }
            catch {
                # best-effort rollback
            }
        }
        throw
    }
}

function Update-UxpPremierePluginsInfo {
    param([string]$AppDataRoot)
    $pluginsInfoDir = Join-Path $AppDataRoot 'Adobe\UXP\PluginsInfo\v1'
    $pluginsInfoPath = Join-Path $pluginsInfoDir 'premierepro.json'
    [System.IO.Directory]::CreateDirectory($pluginsInfoDir) | Out-Null

    $albertEntry = [ordered]@{
        hostMinVersion = '25.0.0'
        name = 'Albert'
        path = '$localPlugins\External\com.albert.bridge_0.1.0'
        pluginId = 'com.albert.bridge'
        status = 'enabled'
        type = 'uxp'
        versionString = '0.1.0'
    }

    $mergeAlbertEntry = {
        param($ExistingItem)
        if ($null -eq $ExistingItem) {
            return [PSCustomObject]$albertEntry
        }
        $merged = [ordered]@{}
        foreach ($prop in $ExistingItem.PSObject.Properties) {
            $merged[$prop.Name] = $prop.Value
        }
        foreach ($key in $albertEntry.Keys) {
            $merged[$key] = $albertEntry[$key]
        }
        return [PSCustomObject]$merged
    }

    $doc = $null
    if (Test-Path -LiteralPath $pluginsInfoPath -PathType Leaf) {
        $raw = (Get-Content -LiteralPath $pluginsInfoPath -Raw -Encoding UTF8).TrimStart([char]0xFEFF)
        if (-not [string]::IsNullOrWhiteSpace($raw)) {
            $parsed = $raw | ConvertFrom-Json
            if ($parsed -is [System.Array]) {
                $list = New-Object System.Collections.ArrayList
                $found = $false
                foreach ($item in $parsed) {
                    $isAlbert = ($null -ne $item) -and ($item.PSObject.Properties.Name -contains 'pluginId') -and ($item.pluginId -eq 'com.albert.bridge')
                    if ($isAlbert) {
                        [void]$list.Add((& $mergeAlbertEntry $item))
                        $found = $true
                    } else {
                        [void]$list.Add($item)
                    }
                }
                if (-not $found) {
                    [void]$list.Add([PSCustomObject]$albertEntry)
                }
                $jsonOut = ConvertTo-Json -InputObject @($list.ToArray()) -Depth 10
                Write-AtomicTextFile -Path $pluginsInfoPath -Content $jsonOut
                return
            }
            elseif ($null -ne $parsed) {
                $list = New-Object System.Collections.ArrayList
                $found = $false
                if (($parsed.PSObject.Properties.Name -contains 'plugins') -and ($null -ne $parsed.plugins)) {
                    foreach ($item in @($parsed.plugins)) {
                        $isAlbert = ($null -ne $item) -and ($item.PSObject.Properties.Name -contains 'pluginId') -and ($item.pluginId -eq 'com.albert.bridge')
                        if ($isAlbert) {
                            [void]$list.Add((& $mergeAlbertEntry $item))
                            $found = $true
                        } else {
                            [void]$list.Add($item)
                        }
                    }
                }
                if (-not $found) {
                    [void]$list.Add([PSCustomObject]$albertEntry)
                }
                $outObj = [ordered]@{}
                foreach ($prop in $parsed.PSObject.Properties) {
                    if ($prop.Name -ne 'plugins') {
                        $outObj[$prop.Name] = $prop.Value
                    }
                }
                $outObj['plugins'] = @($list.ToArray())
                $jsonOut = ConvertTo-Json -InputObject ([PSCustomObject]$outObj) -Depth 10
                Write-AtomicTextFile -Path $pluginsInfoPath -Content $jsonOut
                return
            }
        }
    }

    $doc = [PSCustomObject]@{
        plugins = @([PSCustomObject]$albertEntry)
    }
    $jsonDefault = ConvertTo-Json -InputObject $doc -Depth 10
    Write-AtomicTextFile -Path $pluginsInfoPath -Content $jsonDefault
}

function Find-MatchingPropListBounds {
    param(
        [string]$Xml,
        [string]$KeyName
    )
    $keyMarker = "<key>$KeyName</key>"
    $keyIdx = $Xml.IndexOf($keyMarker, [System.StringComparison]::Ordinal)
    if ($keyIdx -lt 0) {
        return $null
    }

    $afterKeyIdx = $keyIdx + $keyMarker.Length
    $tagRegex = [regex]'</?prop\.list(?:\s*/)?>'
    $firstMatch = $tagRegex.Match($Xml, $afterKeyIdx)
    if (-not $firstMatch.Success -or $firstMatch.Value.StartsWith('</')) {
        return $null
    }
    if ($Xml.Substring($afterKeyIdx, $firstMatch.Index - $afterKeyIdx).Contains('</prop.pair>')) {
        return $null
    }

    $startTagStart = $firstMatch.Index
    $startTagEnd = $startTagStart + $firstMatch.Length
    if ($firstMatch.Value.EndsWith('/>')) {
        return [PSCustomObject]@{
            StartTagStart = $startTagStart
            StartTagEnd = $startTagEnd
            EndTagStart = $startTagEnd
            EndTagEnd = $startTagEnd
            SelfClosing = $true
        }
    }

    $depth = 1
    $match = $firstMatch.NextMatch()
    while ($match.Success) {
        if ($match.Value.StartsWith('</')) {
            $depth -= 1
            if ($depth -eq 0) {
                return [PSCustomObject]@{
                    StartTagStart = $startTagStart
                    StartTagEnd = $startTagEnd
                    EndTagStart = $match.Index
                    EndTagEnd = $match.Index + $match.Length
                    SelfClosing = $false
                }
            }
        }
        elseif (-not $match.Value.EndsWith('/>')) {
            $depth += 1
        }
        $match = $match.NextMatch()
    }
    return $null
}

function Build-ActivePluginPairXml {
    param([int]$Index, [string]$PluginId, [string]$Eol)
    return (@(
        '<prop.pair>',
        "<key>PluginID$Index</key>",
        "<ustring>$PluginId</ustring>",
        '</prop.pair>'
    ) -join $Eol)
}

function Build-PluginListPairXml {
    param([string]$AcsrfPath, [string]$PluginId, [string]$PluginName, [string]$Eol)
    return (@(
        '<prop.pair>',
        "<key>$AcsrfPath</key>",
        '<prop.list>',
        '<prop.pair>',
        '<key>ID</key>',
        "<ustring>$PluginId</ustring>",
        '</prop.pair>',
        '<prop.pair>',
        '<key>Name</key>',
        "<ustring>$PluginName</ustring>",
        '</prop.pair>',
        '</prop.list>',
        '</prop.pair>'
    ) -join $Eol)
}

function Build-DefaultControlSurfaceSettingsXml {
    param([string]$AcsrfPath)
    $eol = "`r`n"
    $pluginId = 'Albert.ControlSurface'
    $pluginName = 'Albert Control Surface'
    return ((@(
        '<?xml version="1.0"?>',
        '<prop.map version="4">',
        '<prop.list>',
        '<prop.pair>',
        '<key>ActivePluginIDs</key>',
        '<prop.list>',
        (Build-ActivePluginPairXml -Index 0 -PluginId $pluginId -Eol $eol),
        '</prop.list>',
        '</prop.pair>',
        '<prop.pair>',
        '<key>PluginList</key>',
        '<prop.list>',
        (Build-PluginListPairXml -AcsrfPath $AcsrfPath -PluginId $pluginId -PluginName $pluginName -Eol $eol),
        '</prop.list>',
        '</prop.pair>',
        '<prop.pair>',
        '<key>PluginSettingsList</key>',
        '<prop.list/>',
        '</prop.pair>',
        '<prop.pair>',
        '<key>SettingsVersion</key>',
        '<int size="32" type="unsigned">1</int>',
        '</prop.pair>',
        '</prop.list>',
        '</prop.map>'
    ) -join $eol) + $eol)
}

function Insert-IntoPropListBounds {
    param(
        [string]$Xml,
        $Bounds,
        [string]$EntryXml,
        [string]$Eol
    )
    if ($Bounds.SelfClosing) {
        return $Xml.Substring(0, $Bounds.StartTagStart) + "<prop.list>$Eol$EntryXml$Eol</prop.list>" + $Xml.Substring($Bounds.EndTagEnd)
    }
    $beforeEnd = $Xml.Substring(0, $Bounds.EndTagStart)
    $needsEolBefore = (-not $beforeEnd.EndsWith("`n")) -and (-not $beforeEnd.EndsWith("`r"))
    $sep = if ($needsEolBefore) { $Eol } else { '' }
    return $beforeEnd + $sep + $EntryXml + $Eol + $Xml.Substring($Bounds.EndTagStart)
}

function Patch-ControlSurfaceSettingsXml {
    param(
        [string]$RawXml,
        [string]$AcsrfPath
    )
    $pluginId = 'Albert.ControlSurface'
    $pluginName = 'Albert Control Surface'
    $trimmed = if ($null -eq $RawXml) { '' } else { $RawXml.Trim() }
    if ([string]::IsNullOrEmpty($trimmed) -or (-not $trimmed.Contains('<prop.map'))) {
        return [PSCustomObject]@{
            Xml = (Build-DefaultControlSurfaceSettingsXml -AcsrfPath $AcsrfPath)
            Changed = $true
        }
    }

    $eol = if ($RawXml.Contains("`r`n")) { "`r`n" } else { "`n" }
    $nextXml = $RawXml
    $changed = $false

    $insertRootSection = {
        param([string]$SectionXml)
        $mapIdx = $nextXml.IndexOf('<prop.map', [System.StringComparison]::Ordinal)
        $firstListOpen = if ($mapIdx -ge 0) { $nextXml.IndexOf('<prop.list>', $mapIdx, [System.StringComparison]::Ordinal) } else { -1 }
        if ($firstListOpen -ge 0) {
            $insertAt = $firstListOpen + '<prop.list>'.Length
            $script:csNextXmlTemp = $nextXml.Substring(0, $insertAt) + $eol + $SectionXml + $nextXml.Substring($insertAt)
            return $true
        }
        return $false
    }

    $activeBounds = Find-MatchingPropListBounds -Xml $nextXml -KeyName 'ActivePluginIDs'
    if ($null -ne $activeBounds) {
        $inner = if ($activeBounds.SelfClosing) { '' } else { $nextXml.Substring($activeBounds.StartTagEnd, $activeBounds.EndTagStart - $activeBounds.StartTagEnd) }
        $hasAlbertId = $inner.Contains("<ustring>$pluginId</ustring>")
        if (-not $hasAlbertId) {
            $maxIdx = -1
            $idxMatches = [regex]::Matches($inner, '<key>PluginID(\d+)</key>')
            foreach ($m in $idxMatches) {
                $parsedIdx = 0
                if ([int]::TryParse($m.Groups[1].Value, [ref]$parsedIdx) -and ($parsedIdx -gt $maxIdx)) {
                    $maxIdx = $parsedIdx
                }
            }
            $pairXml = Build-ActivePluginPairXml -Index ($maxIdx + 1) -PluginId $pluginId -Eol $eol
            $nextXml = Insert-IntoPropListBounds -Xml $nextXml -Bounds $activeBounds -EntryXml $pairXml -Eol $eol
            $changed = $true
        }
    }
    else {
        $sectionXml = (@(
            '<prop.pair>',
            '<key>ActivePluginIDs</key>',
            '<prop.list>',
            (Build-ActivePluginPairXml -Index 0 -PluginId $pluginId -Eol $eol),
            '</prop.list>',
            '</prop.pair>'
        ) -join $eol)
        if (& $insertRootSection $sectionXml) {
            $nextXml = $script:csNextXmlTemp
            $changed = $true
        }
    }

    $pluginListBounds = Find-MatchingPropListBounds -Xml $nextXml -KeyName 'PluginList'
    if ($null -ne $pluginListBounds) {
        $inner = if ($pluginListBounds.SelfClosing) { '' } else { $nextXml.Substring($pluginListBounds.StartTagEnd, $pluginListBounds.EndTagStart - $pluginListBounds.StartTagEnd) }
        $lowerInner = $inner.ToLowerInvariant()
        $hasAlbertPath = $lowerInner.Contains("<key>$($AcsrfPath.ToLowerInvariant())</key>")
        $hasAlbertId = $inner.Contains("<ustring>$pluginId</ustring>")
        if ((-not $hasAlbertPath) -and (-not $hasAlbertId)) {
            $pairXml = Build-PluginListPairXml -AcsrfPath $AcsrfPath -PluginId $pluginId -PluginName $pluginName -Eol $eol
            $nextXml = Insert-IntoPropListBounds -Xml $nextXml -Bounds $pluginListBounds -EntryXml $pairXml -Eol $eol
            $changed = $true
        }
        elseif ($hasAlbertId -and (-not $hasAlbertPath)) {
            $pattern = '(<prop\.pair>\s*)<key>[^<]*</key>(\s*<prop\.list>(?:(?!</prop\.list>)[\s\S])*?<ustring>Albert\.ControlSurface</ustring>(?:(?!</prop\.list>)[\s\S])*?</prop\.list>\s*</prop\.pair>)'
            $updatedInner = [regex]::Replace($inner, $pattern, {
                param($m)
                return $m.Groups[1].Value + "<key>$AcsrfPath</key>" + $m.Groups[2].Value
            })
            if ($updatedInner -ne $inner) {
                $nextXml = $nextXml.Substring(0, $pluginListBounds.StartTagEnd) + $updatedInner + $nextXml.Substring($pluginListBounds.EndTagStart)
                $changed = $true
            }
        }
    }
    else {
        $sectionXml = (@(
            '<prop.pair>',
            '<key>PluginList</key>',
            '<prop.list>',
            (Build-PluginListPairXml -AcsrfPath $AcsrfPath -PluginId $pluginId -PluginName $pluginName -Eol $eol),
            '</prop.list>',
            '</prop.pair>'
        ) -join $eol)
        if (& $insertRootSection $sectionXml) {
            $nextXml = $script:csNextXmlTemp
            $changed = $true
        }
    }

    return [PSCustomObject]@{
        Xml = $nextXml
        Changed = $changed
    }
}

function Update-PremiereControlSurfaceSettings {
    param(
        [string]$AppDataRoot,
        [string]$InstallAcsrfPath
    )
    $premiereRoot = Join-Path $AppDataRoot 'Adobe\Premiere Pro'
    $versions = New-Object 'System.Collections.Generic.HashSet[string]'
    [void]$versions.Add('27.0')

    if (Test-Path -LiteralPath $premiereRoot -PathType Container) {
        foreach ($dir in Get-ChildItem -LiteralPath $premiereRoot -Directory -ErrorAction SilentlyContinue) {
            if ($dir.Name -match '^\d+\.\d+$') {
                [void]$versions.Add($dir.Name)
            }
        }
    }

    $sortedVersions = @($versions) | Sort-Object
    foreach ($ver in $sortedVersions) {
        $xmlPath = Join-Path $premiereRoot "$ver\ControlSurface\ControlSurfaceSettings.xml"
        $exists = Test-Path -LiteralPath $xmlPath -PathType Leaf
        $existingXml = if ($exists) { [System.IO.File]::ReadAllText($xmlPath, [System.Text.Encoding]::UTF8) } else { '' }
        $patched = Patch-ControlSurfaceSettingsXml -RawXml $existingXml -AcsrfPath $InstallAcsrfPath
        if ($patched.Changed -or (-not $exists)) {
            Write-AtomicTextFile -Path $xmlPath -Content $patched.Xml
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
    $movedToBak = $false

    $uxpStagingDir = Join-Path $StagingDir 'uxp-bridge'
    $hasUxpInStaging = (Test-Path -LiteralPath (Join-Path $uxpStagingDir 'manifest.json') -PathType Leaf) -and
                       (Test-Path -LiteralPath (Join-Path $uxpStagingDir 'index.html') -PathType Leaf) -and
                       (Test-Path -LiteralPath (Join-Path $uxpStagingDir 'index.js') -PathType Leaf)
    $csStagingDir = Join-Path $StagingDir 'controlsurface'
    $stagedSourceAcsrf = Join-Path $csStagingDir 'Albert_ControlSurface.acsrf'
    $hasCsInStaging = Test-Path -LiteralPath $stagedSourceAcsrf -PathType Leaf

    $targetLooksLikeCep = ($TargetDir -match '(?i)[\\/]Adobe[\\/]CEP[\\/]extensions(?:[\\/]|$)')
    $hasExplicitOverride = (-not [string]::IsNullOrWhiteSpace($AppDataDir)) -or
                           (-not [string]::IsNullOrWhiteSpace($LocalAppDataDir)) -or
                           (-not [string]::IsNullOrWhiteSpace($UxpTargetDir)) -or
                           [bool]$DeploySideComponents

    $sideNotice = ''
    if (($hasUxpInStaging -or $hasCsInStaging) -and ($targetLooksLikeCep -or $hasExplicitOverride)) {
        $resolvedAppData = if (-not [string]::IsNullOrWhiteSpace($AppDataDir)) { $AppDataDir } else { $env:APPDATA }
        $resolvedLocalAppData = if (-not [string]::IsNullOrWhiteSpace($LocalAppDataDir)) { $LocalAppDataDir } else { $env:LOCALAPPDATA }
        $resolvedProgramFiles = if (-not [string]::IsNullOrWhiteSpace($ProgramFilesDir)) {
            $ProgramFilesDir
        } elseif (-not [string]::IsNullOrWhiteSpace($env:ProgramFiles)) {
            $env:ProgramFiles
        } else {
            'C:\Program Files'
        }
        $resolvedUxpTarget = if (-not [string]::IsNullOrWhiteSpace($UxpTargetDir)) {
            $UxpTargetDir
        } else {
            Join-Path $resolvedAppData 'Adobe\UXP\Plugins\External\com.albert.bridge_0.1.0'
        }
        $installAcsrfPath = Join-Path $resolvedProgramFiles 'Adobe\Common\Plug-ins\ControlSurface\Albert_ControlSurface.acsrf'

        if ($hasUxpInStaging) {
            Deploy-UxpBridgeAtomically -SourceDir $uxpStagingDir -DestDir $resolvedUxpTarget -Stamp $stamp
            Update-UxpPremierePluginsInfo -AppDataRoot $resolvedAppData
        }

        Update-PremiereControlSurfaceSettings -AppDataRoot $resolvedAppData -InstallAcsrfPath $installAcsrfPath

        if ($hasCsInStaging) {
            $stageCsDir = Join-Path $resolvedLocalAppData 'Albert\controlsurface'
            [System.IO.Directory]::CreateDirectory($stageCsDir) | Out-Null

            $stagedAcsrfDest = Join-Path $stageCsDir 'Albert_ControlSurface.acsrf'
            Copy-Item -LiteralPath $stagedSourceAcsrf -Destination $stagedAcsrfDest -Force

            $stagedInstallerSrc = Join-Path $csStagingDir 'install-control-surface.ps1'
            $stagedInstallerDest = Join-Path $stageCsDir 'install-control-surface.ps1'
            if (Test-Path -LiteralPath $stagedInstallerSrc -PathType Leaf) {
                Copy-Item -LiteralPath $stagedInstallerSrc -Destination $stagedInstallerDest -Force
            }

            $stagedSha = (Get-FileHash -LiteralPath $stagedAcsrfDest -Algorithm SHA256).Hash.ToUpperInvariant()
            $installedSha = ''
            if (Test-Path -LiteralPath $installAcsrfPath -PathType Leaf) {
                $installedSha = (Get-FileHash -LiteralPath $installAcsrfPath -Algorithm SHA256).Hash.ToUpperInvariant()
            }

            if ((-not $SkipControlSurfaceInstall) -and ($installedSha -ne $stagedSha)) {
                if (Test-Path -LiteralPath $stagedInstallerDest -PathType Leaf) {
                    try {
                        $csProc = Start-Process -FilePath 'powershell.exe' -ArgumentList @(
                            '-NoProfile',
                            '-ExecutionPolicy', 'Bypass',
                            '-File', ('"' + $stagedInstallerDest + '"'),
                            '-SourceAcsrf', ('"' + $stagedAcsrfDest + '"')
                        ) -Wait -PassThru -WindowStyle Hidden
                        if ($csProc.ExitCode -ne 0) {
                            $sideNotice = "ControlSurface update script exited with code $($csProc.ExitCode); run $stagedInstallerDest as Administrator if needed."
                        }
                    }
                    catch {
                        $sideNotice = "ControlSurface native update requires Administrator approval: $($_.Exception.Message)"
                    }
                }
            }
        }
    }

    Write-ResultFile -Status 'installed' -Ver $Version -Msg $sideNotice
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
