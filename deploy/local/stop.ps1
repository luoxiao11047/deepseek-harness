[CmdletBinding()]
param([string] $RuntimeRoot)

$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
if (-not $RuntimeRoot) { $RuntimeRoot = Join-Path $projectRoot '.dsh-local' }
$runtimePath = [System.IO.Path]::GetFullPath($RuntimeRoot, $projectRoot)
$statePath = Join-Path $runtimePath 'runtime.json'
if (-not (Test-Path -LiteralPath $statePath)) { return 'No local runtime record exists.' }
$state = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
if ($state.version -ne 1 -or $state.projectRoot -ne $projectRoot -or $state.runtimeRoot -ne $runtimePath) {
    throw 'The runtime record does not belong to this project and directory.'
}

# PID 与开始时间共同核验，避免停止复用了旧 PID 的其他进程。
$launcher = Get-Process -Id $state.launcherProcessId -ErrorAction SilentlyContinue
if (-not $launcher) { return 'The recorded local launcher has already stopped.' }
if ($launcher.StartTime.ToUniversalTime().Ticks -ne ([DateTime]$state.launcherStartTimeUtc).ToUniversalTime().Ticks) {
    throw 'The launcher PID has been reused. No process was stopped.'
}
$facts = Get-CimInstance Win32_Process -Filter "ProcessId = $($launcher.Id)"
$command = $facts.CommandLine.Replace('\', '/')
if ($facts.ExecutablePath -ne $state.nodePath -or
    -not $command.Contains($state.pnpmPath.Replace('\', '/')) -or
    -not $command.Contains($state.overlayPath.Replace('\', '/'))) {
    throw 'The launcher executable or command does not match the private runtime.'
}
$listeners = @(Get-NetTCPConnection -State Listen -LocalPort $state.port -ErrorAction SilentlyContinue)
if ($state.listenerProcessId) {
    $server = Get-Process -Id $state.listenerProcessId -ErrorAction SilentlyContinue
    if ($server -and $server.StartTime.ToUniversalTime().Ticks -ne ([DateTime]$state.listenerStartTimeUtc).ToUniversalTime().Ticks) {
        throw 'The listener PID has been reused. No process was stopped.'
    }
    if ($listeners | Where-Object OwningProcess -NE $state.listenerProcessId) {
        throw 'The port is owned by another process. No process was stopped.'
    }
} elseif ($listeners.Count -gt 0) {
    throw 'An unrecorded listener occupies the port. No process was stopped.'
}

# 只结束已核验的本项目启动器及其子进程。
& taskkill.exe /PID $launcher.Id /T /F | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Stopping the verified local process tree failed.' }
'Stopped the private local Web runtime.'
