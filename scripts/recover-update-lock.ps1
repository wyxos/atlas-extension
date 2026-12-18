[CmdletBinding()]
param([scriptblock]$ConfirmStop)
$ErrorActionPreference = 'Stop'
$lockPath = Join-Path $env:LOCALAPPDATA 'AtlasBuild/update.lock'
if (-not (Test-Path -LiteralPath $lockPath)) { return }
$original = [IO.File]::ReadAllText($lockPath)
$ownerId = 0
if (-not [int]::TryParse($original.Trim(), [ref]$ownerId) -or $ownerId -le 0) {
    throw 'Update lock is unreadable; manual inspection is required.'
}
. (Join-Path $PSScriptRoot 'update-processes.ps1')
$processes = @(Get-CimInstance Win32_Process -ErrorAction Stop)
$owner = $processes | Where-Object ProcessId -eq $ownerId
if ($owner) {
    $marker = Get-AtlasChoiceMarker $owner $lockPath
    if (-not $ConfirmStop -or -not $marker) {
        throw "Update lock owner PID $ownerId is still running. Close that update before recovery."
    }
    Assert-RecoverySafe $processes $ownerId $true
    Write-Host "Atlas updater PID $ownerId is waiting for input. No build or installation is running."
    $answer = [string](& $ConfirmStop)
    if ($answer.Trim() -notmatch '^(?i:y|yes)$') { throw 'Previous update left running.' }

    $handle = Get-Process -Id $ownerId -ErrorAction Stop
    $null = $handle.Handle
    $processes = @(Get-CimInstance Win32_Process -ErrorAction Stop)
    $current = $processes | Where-Object ProcessId -eq $ownerId
    if (-not $current -or $current.CreationDate -ne $owner.CreationDate -or
        (Get-AtlasChoiceMarker $current $lockPath) -cne $marker -or
        [IO.File]::ReadAllText($lockPath) -cne $original) {
        throw 'Previous update changed during confirmation. Retry recovery.'
    }
    Assert-RecoverySafe $processes $ownerId $true
    Remove-Item -LiteralPath $marker -ErrorAction Stop
    if (-not $handle.WaitForExit(10000) -or (Test-Path -LiteralPath $lockPath)) {
        throw 'Previous updater has not released the lock. Retry recovery.'
    }
    Write-Host 'Previous update stopped. Ready to rebuild.' -ForegroundColor Green
    return
}
Assert-RecoverySafe $processes $ownerId $false
# Recheck immediately before deletion; never remove a replacement owner's lock.
if ([IO.File]::ReadAllText($lockPath) -cne $original -or (Get-Process -Id $ownerId -ErrorAction SilentlyContinue)) {
    throw 'Update lock changed during inspection. Retry recovery.'
}
Remove-Item -LiteralPath $lockPath
Write-Host 'Recovered interrupted update. Ready to rebuild.' -ForegroundColor Green
