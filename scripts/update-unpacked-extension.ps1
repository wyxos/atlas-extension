[CmdletBinding(SupportsShouldProcess, DefaultParameterSetName='Folders')]
param(
    [Parameter(Mandatory, ParameterSetName='Folders')]
    [uri] $CatalogUrl,

    [Parameter(Mandatory, ParameterSetName='Folders')]
    [string[]] $ExtensionPath,

    [Parameter(Mandatory, ParameterSetName='Config')]
    [string] $Configuration,
    [switch] $ReloadInBrowser
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

if ($Configuration) {
    $config = Get-Content -LiteralPath $Configuration -Raw | ConvertFrom-Json
    $CatalogUrl = [uri] $config.catalogUrl
    $ExtensionPath = $config.extensionPaths
}
if (-not $ExtensionPath -or @($ExtensionPath | Where-Object { $_ -notmatch '^[A-Za-z]:[\\/]' }).Count) {
    throw 'Specify absolute local Atlas extension folder paths.'
}

if ($CatalogUrl.Scheme -ne 'https' -or $CatalogUrl.UserInfo -or $CatalogUrl.Query -or $CatalogUrl.Fragment) {
    throw 'Specify the HTTPS base URL of the trusted extension catalog.'
}
$catalog = [uri]::new($CatalogUrl.AbsoluteUri.TrimEnd('/') + '/')
$latestVersion = $null

function Get-LatestAtlasVersion {
    if ($null -eq $script:latestVersion) {
        $feed = Invoke-WebRequest -Uri ([uri]::new($catalog, 'atlas/updates.xml')) -UseBasicParsing -MaximumRedirection 0 -TimeoutSec 20
        $xml = [System.Xml.XmlDocument]::new()
        $xml.XmlResolver = $null
        $xml.LoadXml($feed.Content)
        $updates = $xml.SelectNodes("/*[local-name()='gupdate']/*[local-name()='app']/*[local-name()='updatecheck']")
        if ($updates.Count -ne 1 -or $updates[0].GetAttribute('version') -notmatch '^\d{1,5}\.\d{1,5}\.\d{1,5}$') {
            throw 'The catalog did not return one valid Atlas release version.'
        }
        $script:latestVersion = [version] $updates[0].GetAttribute('version')
    }
    $script:latestVersion
}

function Read-AtlasManifest([string] $Directory) {
    $manifest = Get-Content -LiteralPath (Join-Path $Directory 'manifest.json') -Raw | ConvertFrom-Json
    $compatibility = Get-Content -LiteralPath (Join-Path $Directory 'atlas-desktop-compatibility.json') -Raw | ConvertFrom-Json
    if ($compatibility.channel -ne 'stable' -or $manifest.name -ne 'Atlas Extension' -or $manifest.manifest_version -ne 3 -or
        $manifest.version -notmatch '^\d{1,5}\.\d{1,5}\.\d{1,5}$') {
        throw "Expected a Stable Atlas Extension manifest in $Directory."
    }
    $manifest
}

function Update-AtlasFolder([string] $TargetPath, [string] $PackagePath) {
    $TargetPath = [IO.Path]::GetFullPath($TargetPath)
    if ($TargetPath -eq [IO.Path]::GetPathRoot($TargetPath)) {
        throw "Expected an Atlas folder inside $TargetPath."
    }
    $TargetPath = $TargetPath.TrimEnd([IO.Path]::DirectorySeparatorChar)
    $backup = $TargetPath + '.atlas-previous'
    if (-not (Test-Path -LiteralPath $TargetPath) -and (Test-Path -LiteralPath $backup)) {
        if (-not $PSCmdlet.ShouldProcess($TargetPath, 'Recover the previous Atlas folder')) {
            return
        }
        $recoveryLock = [IO.File]::Open($TargetPath + '.atlas-lock', 'OpenOrCreate', 'ReadWrite', 'None')
        try {
            if (-not (Test-Path -LiteralPath $TargetPath)) {
                $previous = Get-Item -LiteralPath $backup
                if ($previous.Attributes -band [IO.FileAttributes]::ReparsePoint) {
                    throw "Unexpected backup at $backup."
                }
                $null = Read-AtlasManifest $backup
                [IO.Directory]::Move($backup, $TargetPath)
            }
        }
        finally { $recoveryLock.Dispose() }
    }
    $target = Get-Item -LiteralPath $TargetPath
    if ($target.PSProvider.Name -ne 'FileSystem' -or -not $target.PSIsContainer -or -not $target.Parent -or
        ($target.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Expected an existing Atlas folder at $TargetPath."
    }

    $targetPath = $target.FullName
    $manifest = Read-AtlasManifest $targetPath
    $version = Get-LatestAtlasVersion
    if ([version] $manifest.version -ge $version) {
        Write-Host "$targetPath already has Atlas $($manifest.version)."
        return
    }
    if (-not $PSCmdlet.ShouldProcess($targetPath, "Stage Atlas $version for Brave Reload")) {
        return
    }
    if (-not (Test-Path -LiteralPath $PackagePath)) {
        $zip = [uri]::new($catalog, "releases/atlas-$version.zip")
        $partial = $PackagePath + '.partial'
        Invoke-WebRequest -Uri $zip -OutFile $partial -UseBasicParsing -MaximumRedirection 0 -TimeoutSec 60
        [IO.File]::Move($partial, $PackagePath)
    }

    $stage = Join-Path $target.Parent.FullName ('.atlas-stage-' + [guid]::NewGuid().ToString('N'))
    $lock = [IO.File]::Open($targetPath + '.atlas-lock', 'OpenOrCreate', 'ReadWrite', 'None')
    try {
        $manifest = Read-AtlasManifest $targetPath
        if ([version] $manifest.version -ge $version) {
            return
        }
        [IO.Compression.ZipFile]::ExtractToDirectory($PackagePath, $stage)
        $replacement = Read-AtlasManifest $stage
        if ($replacement.version -ne $version.ToString() -or $replacement.key -cne $manifest.key) {
            throw 'The package did not match the expected Stable version and extension identity.'
        }
        if (Test-Path -LiteralPath $backup) {
            $oldBackup = Get-Item -LiteralPath $backup
            if (-not $oldBackup.PSIsContainer -or ($oldBackup.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
                throw "Unexpected backup at $backup."
            }
            $null = Read-AtlasManifest $backup
            Remove-Item -LiteralPath $backup -Recurse -Force -Confirm:$false
        }
        [IO.Directory]::Move($targetPath, $backup)
        try {
            [IO.Directory]::Move($stage, $targetPath)
        }
        catch {
            [IO.Directory]::Move($backup, $targetPath)
            throw
        }
        Write-Host "Staged Atlas $version in $targetPath."
        if ($ReloadInBrowser) {
            & node.exe (Join-Path $PSScriptRoot 'reload-unpacked.mjs') $targetPath $version.ToString()
            if ($LASTEXITCODE -eq 0) { return }
        }
        Write-Host "Click Reload for Atlas in Brave."
    }
    finally {
        $lock.Dispose()
        if (Test-Path -LiteralPath $stage) {
            Remove-Item -LiteralPath $stage -Recurse -Force -Confirm:$false
        }
    }
}

$scratch = Join-Path ([IO.Path]::GetTempPath()) ('atlas-download-' + [guid]::NewGuid().ToString('N'))
try {
    if (-not $WhatIfPreference) {
        $null = [IO.Directory]::CreateDirectory($scratch)
    }
    $package = Join-Path $scratch 'atlas.zip'
    $failed = $false
    foreach ($folder in $ExtensionPath) {
        try {
            Update-AtlasFolder $folder $package
        }
        catch {
            $failed = $true
            Write-Error -ErrorRecord $_ -ErrorAction Continue
        }
    }
    if ($failed) {
        throw 'One or more Atlas folders could not be updated.'
    }
}
finally {
    if (Test-Path -LiteralPath $scratch) {
        Remove-Item -LiteralPath $scratch -Recurse -Force -Confirm:$false
    }
}
