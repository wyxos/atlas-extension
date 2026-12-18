function Get-AtlasChoiceMarker($owner, $lockPath) {
    $scriptPath = [regex]::Escape((Join-Path $PSScriptRoot 'smart-rebuild.mjs'))
    if ($owner.Name -ne 'node.exe' -or -not $owner.ExecutablePath -or -not $owner.CreationDate -or
        $owner.CommandLine -notmatch ('^"?' + [regex]::Escape($owner.ExecutablePath) + '"?\s+"?' + $scriptPath + '"?\s*$')) { return }
    $lock = Get-Item -LiteralPath $lockPath -ErrorAction Stop
    if ($owner.CreationDate -gt $lock.LastWriteTime) { return }
    $markers = @(Get-ChildItem -LiteralPath $lock.DirectoryName -File -Filter "choice-$($owner.ProcessId)-*.waiting" |
        Where-Object { $_.Name -match '^choice-\d+-[a-f0-9-]{36}\.waiting$' -and $_.CreationTime -ge $lock.LastWriteTime })
    if ($markers.Count -eq 1) { return $markers[0].FullName }
}

function Get-AtlasDevHosts($processes) {
    # Cargo run stays alive while the Dev window is open. Only exclude the
    # verified Tauri dev -> cargo run -> managed debug executable chain.
    $desktop = Join-Path (Split-Path (Split-Path $PSScriptRoot)) 'atlas-desktop'
    $resources = [regex]::Escape((Join-Path $desktop '.cache\atlas-build\resources'))
    $cli = [regex]::Escape((Join-Path $desktop 'node_modules\@tauri-apps\cli\tauri.js'))
    $byId = @{}
    foreach ($item in $processes) { $byId[$item.ProcessId] = $item }
    foreach ($app in $processes) {
        if ($app.Name -ne 'atlas-desktop.exe' -or
            $app.ExecutablePath -notmatch "^$resources\\[a-f0-9-]{36}\\debug\\atlas-desktop\.exe$") { continue }
        $child = $app
        $hosts = @()
        while ($child.ParentProcessId -and $hosts.Count -lt 2) {
            $parent = $byId[$child.ParentProcessId]
            if ($parent.Name -ne 'cargo.exe' -or $parent.CreationDate -gt $child.CreationDate -or
                $parent.CommandLine -notmatch '^"?(?:[^"]*\\)?cargo(?:\.exe)?"? run --no-default-features --color always --\s*$') { break }
            $hosts += $parent.ProcessId
            $child = $parent
        }
        if (-not $child.ParentProcessId) { continue }
        $launcher = $byId[$child.ParentProcessId]
        if ($launcher.Name -eq 'node.exe' -and $launcher.CreationDate -le $child.CreationDate -and
            $launcher.CommandLine -match ('\s"?' + $cli + '"? dev\s')) { $hosts }
    }
}

function Test-ScheduledOllamaHost($shell, $processes) {
    # Task Scheduler exposes the engine PID even when the service account's
    # command line is private. An unrelated opaque shell must still block.
    if ($shell.Name -ne 'pwsh.exe' -or $shell.SessionId -ne 0 -or $shell.CommandLine) { return $false }
    $children = @($processes | Where-Object ParentProcessId -eq $shell.ProcessId)
    if ($children.Name -notcontains 'ollama.exe' -or
        ($children | Where-Object { $_.Name -notin 'ollama.exe','conhost.exe' -or $_.SessionId -ne 0 })) { return $false }
    try {
        $scheduler = New-Object -ComObject Schedule.Service -ErrorAction Stop
        $scheduler.Connect()
        foreach ($instance in $scheduler.GetRunningTasks(1)) {
            if ($instance.EnginePID -ne $shell.ProcessId -or $instance.CurrentAction -notmatch '\\pwsh\.exe$') { continue }
            $task = $scheduler.GetFolder('\').GetTask($instance.Path)
            $actions = @($task.Definition.Actions)
            return ($actions.Count -eq 1 -and $actions[0].Path -eq $instance.CurrentAction -and
                $actions[0].Arguments -match '(?i)(?:^|\s)-File\s+"?[^"]*ollama\.ps1"?$')
        }
    } catch { return $false }
    return $false
}

function Assert-RecoverySafe($processes, $ownerId, $waitingOwner) {
    $buildRoot = [regex]::Escape((Join-Path $env:LOCALAPPDATA 'AtlasBuild'))
    # An updater child can outlive its parent, and generic helpers need not mention
    # Atlas in their arguments. Keep the stale owner as an ancestry root too.
    $atlasProcesses = [Collections.Generic.HashSet[int]]::new()
    [void]$atlasProcesses.Add($ownerId)
    foreach ($process in $processes) {
        if ($process.CommandLine -match "$buildRoot[\\/](workspaces|cache)([\\/]|\b)" -or
            $process.CommandLine -match 'smart-rebuild\.mjs|rebuild-and-run-installer\.ps1' -or
            $process.Name -match '^Atlas.*setup\.exe$') {
            [void]$atlasProcesses.Add([int]$process.ProcessId)
        }
    }
    do {
        $added = $false
        foreach ($process in $processes) {
            if ($atlasProcesses.Contains([int]$process.ParentProcessId)) {
                if ($atlasProcesses.Add([int]$process.ProcessId)) { $added = $true }
            }
        }
    } while ($added)

    # Atlas uses NSIS. The system Windows Installer service can stay alive after
    # unrelated MSI work, with an unreadable command line under a normal user token.
    # Exempt only the service PID attested by SCM, not other opaque MSI processes.
    $installerServiceId = 0
    if ($processes.Name -contains 'msiexec.exe') {
        try {
            $service = Get-CimInstance Win32_Service -Filter "Name='msiserver'" -ErrorAction Stop
            $systemInstaller = [regex]::Escape((Join-Path $env:SystemRoot 'system32/msiexec.exe').Replace('/', '\'))
            if ($service.Name -eq 'msiserver' -and $service.State -eq 'Running' -and
                $service.StartName -eq 'LocalSystem' -and
                $service.PathName -match "^\s*`"?$systemInstaller`"?\s+/[Vv]\s*$") {
                $serviceProcess = $processes | Where-Object {
                    $_.ProcessId -eq $service.ProcessId -and $_.Name -eq 'msiexec.exe' -and $_.SessionId -eq 0
                } | Select-Object -First 1
                $parent = $processes | Where-Object {
                    $_.ProcessId -eq $serviceProcess.ParentProcessId -and $_.Name -eq 'services.exe' -and $_.SessionId -eq 0
                } | Select-Object -First 1
                if ($serviceProcess -and $parent) { $installerServiceId = [int]$serviceProcess.ProcessId }
            }
        }
        catch { $installerServiceId = 0 } # Uncertain service ownership remains blocked.
    }

    # Git read operations from editors/agents do not represent an active build. Keep
    # an explicit command allowlist; mutations, unrecognized arguments, opaque Git
    # processes and any Atlas descendant still block recovery.
    $gitExecutable = '^(?:"(?:[^"\r\n]*[\\/])?git(?:\.exe)?"|(?:[^\s"]*[\\/])?git(?:\.exe)?)\s+'
    $gitOptions = '(?:(?:--no-optional-locks|--no-pager|--literal-pathspecs)\s+|-c\s+(?:"[^"\r\n]+"|[^\s"]+)\s+)*'
    $gitRead = $gitExecutable + $gitOptions + '(?:status|log|rev-parse|for-each-ref|show-ref|ls-files|ls-tree)(?:\s|$)'
    $devHosts = @(Get-AtlasDevHosts $processes)
    $blocking = @($processes | Where-Object {
        if ($_.ProcessId -eq $PID) { return $false }
        if ($waitingOwner -and $_.ProcessId -eq $ownerId) { return $false }
        if ($atlasProcesses.Contains([int]$_.ProcessId)) { return $true }
        if ($_.ProcessId -in $devHosts) { return $false }
        if ($_.Name -eq 'pwsh.exe' -and (Test-ScheduledOllamaHost $_ $processes)) { return $false }
        if ($_.ProcessId -eq $installerServiceId) { return $false }
        if ($_.Name -eq 'git.exe' -and $_.CommandLine -match $gitRead -and
            $_.CommandLine -notmatch '(?:^|[\s"])--output(?:=|[\s"]|$)') { return $false }
        $_.Name -match '^(cargo|rustc|git|link|lld-link|makensis|msiexec)\.exe$' -or
            ($_.Name -match '^(node|pwsh|powershell)\.exe$' -and -not $_.CommandLine)
    })
    if ($blocking.Count) {
        $details = ($blocking | ForEach-Object {
            $reason = if ($atlasProcesses.Contains([int]$_.ProcessId)) { 'Atlas update' }
                elseif (-not $_.CommandLine) { 'process details unavailable' } else { 'build/installer tool' }
            "PID $($_.ProcessId) $($_.Name) ($reason)"
        }) -join ', '
        throw "Recovery stopped: build/installer processes remain or cannot be inspected ($details)."
    }
}
