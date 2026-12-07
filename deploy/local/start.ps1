[CmdletBinding()]
param(
    [ValidateRange(1, 65535)]
    [int] $Port = 3185,
    [string] $RuntimeRoot,
    [switch] $BrowserPicker,
    [switch] $Check
)

$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
if (-not $RuntimeRoot) { $RuntimeRoot = Join-Path $projectRoot '.dsh-local' }
$runtimePath = [System.IO.Path]::GetFullPath($RuntimeRoot, $projectRoot)
$homePath = Join-Path $runtimePath 'home'
$databasePath = Join-Path $runtimePath 'auth/accounts.sqlite'
$overlayPath = Join-Path $runtimePath 'password.overlay.yml'
$statePath = Join-Path $runtimePath 'runtime.json'
$publicUrl = "http://127.0.0.1:$Port/"
$pnpmPath = Join-Path $projectRoot 'node_modules/pnpm/bin/pnpm.cjs'
$authPath = Join-Path $projectRoot 'deploy/docker/auth/index.ts'

if (-not (Get-Command Start-Process).Parameters.ContainsKey('Environment')) {
    throw 'Use PowerShell 7.4 or newer to set a private child-process environment.'
}
if (-not (Test-Path -LiteralPath $pnpmPath -PathType Leaf)) {
    throw 'Install the repository dependencies before starting the local Web profile.'
}
if (-not (Test-Path -LiteralPath $databasePath -PathType Leaf)) {
    throw "Initialize the private SQLite account database before starting: $databasePath"
}

# 优先使用 PATH 中满足仓库版本要求的 Node，不修改调用者的 PATH。
$nodePath = $null
foreach ($candidate in (Get-Command node -All -CommandType Application | Select-Object -ExpandProperty Source -Unique)) {
    $versionText = (& $candidate --version 2>$null | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $versionText -notmatch '^v(\d+)\.(\d+)\.(\d+)$') { continue }
    $version = [version]::new([int]$Matches[1], [int]$Matches[2], [int]$Matches[3])
    if (($version.Major -eq 24 -and $version -ge [version]'24.22.3') -or $version -ge [version]'26.13.1') {
        $nodePath = $candidate
        break
    }
}
if (-not $nodePath) { throw 'No Node.js executable satisfies ^24.22.3 || >=26.13.1.' }

$environment = @{}
foreach ($entry in (Get-ChildItem Env:DSH_*)) { $environment[$entry.Name] = $null }
$environment.DSH_HOME = $homePath
$environment.DSH_AGENTS_HOME = Join-Path $runtimePath 'agents'
$environment.XDG_CACHE_HOME = Join-Path $runtimePath 'cache/xdg'
$environment.XDG_CONFIG_HOME = Join-Path $runtimePath 'config/xdg'
$environment.XDG_DATA_HOME = Join-Path $runtimePath 'data/xdg'
$environment.NODE_COMPILE_CACHE = Join-Path $runtimePath 'cache/node'
$environment.NARB_DISABLE_NATIVE_CACHE = '1'
$environment.TEMP = Join-Path $runtimePath 'tmp'
$environment.TMP = $environment.TEMP
$environment.TMPDIR = $environment.TEMP
$environment.npm_config_cache = Join-Path $runtimePath 'cache/npm'
$environment.npm_config_cache_dir = Join-Path $runtimePath 'cache/pnpm'
$environment.npm_config_store_dir = Join-Path $runtimePath 'cache/pnpm/store'
$environment.npm_config_state_dir = Join-Path $runtimePath 'state/pnpm'
$environment.npm_config_userconfig = Join-Path $runtimePath 'config/npmrc'
$environment.npm_config_globalconfig = Join-Path $runtimePath 'config/npm-globalrc'
$environment.PNPM_HOME = Join-Path $runtimePath 'tools/pnpm'
$environment.COREPACK_HOME = Join-Path $runtimePath 'cache/corepack'
$environment.TSX_TSCONFIG_PATH = Join-Path $projectRoot 'tsconfig.base.json'
$environment.NODE_OPTIONS = '--diagnostic-dir="' + (Join-Path $runtimePath 'logs/node') + '"'
$environment.Path = (Split-Path $nodePath) + [System.IO.Path]::PathSeparator + $env:Path

$arguments = @($pnpmPath, 'dsh', '--profile', 'web', '--patch', $overlayPath)
if ($BrowserPicker) {
    $arguments += @('--patch', (Join-Path $projectRoot 'apps/web/tests/pin-browse-picker.overlay.yml'))
}
$arguments += @(
    '--host', '127.0.0.1', '--port', [string]$Port,
    '--public-url', $publicUrl, '--trusted-host', "127.0.0.1:$Port", '--no-open'
)
$plan = [pscustomobject]@{
    ProjectRoot = $projectRoot
    RuntimeRoot = $runtimePath
    DatabasePath = $databasePath
    PublicUrl = $publicUrl
    NodePath = $nodePath
    Arguments = $arguments
    Environment = $environment
}
if ($Check) { return $plan }

# 端口检查只报告占用情况，停止操作由独立脚本核验所属进程。
$listeners = @(Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue)
if ($listeners.Count -gt 0) { throw "Port $Port is already occupied. No existing process was stopped." }
if (Test-Path -LiteralPath $statePath) {
    $previous = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json
    $previousProcess = Get-Process -Id $previous.launcherProcessId -ErrorAction SilentlyContinue
    if ($previousProcess -and $previousProcess.StartTime.ToUniversalTime().Ticks -eq ([DateTime]$previous.launcherStartTimeUtc).ToUniversalTime().Ticks) {
        throw "This runtime already has an active launcher. Use deploy/local/stop.ps1 for $runtimePath."
    }
}

$directories = @(
    $runtimePath, $homePath, (Join-Path $homePath 'skills'), $environment.DSH_AGENTS_HOME,
    (Join-Path $environment.DSH_AGENTS_HOME 'skills'), $environment.XDG_CACHE_HOME,
    $environment.XDG_CONFIG_HOME, $environment.XDG_DATA_HOME, $environment.NODE_COMPILE_CACHE,
    $environment.TEMP, $environment.npm_config_cache, $environment.npm_config_cache_dir,
    $environment.npm_config_store_dir, $environment.npm_config_state_dir,
    (Join-Path $runtimePath 'config'), $environment.PNPM_HOME, $environment.COREPACK_HOME,
    (Join-Path $runtimePath 'logs/node')
)
foreach ($directory in $directories) { [System.IO.Directory]::CreateDirectory($directory) | Out-Null }
foreach ($configuration in @($environment.npm_config_userconfig, $environment.npm_config_globalconfig)) {
    if (-not (Test-Path -LiteralPath $configuration)) { [System.IO.File]::WriteAllText($configuration, '') }
}
$overlay = @"
- id: authentication-token
  disabled: true
- id: remote-connection
  disabled: true
- insert:
    - id: local-password-authentication
      name: $($authPath | ConvertTo-Json -Compress)
      config:
        databasePath: $($databasePath | ConvertTo-Json -Compress)
        publicUrl: $($publicUrl | ConvertTo-Json -Compress)
"@
[System.IO.File]::WriteAllText($overlayPath, $overlay.TrimEnd() + "`n")
$stdoutPath = Join-Path $runtimePath 'logs/web.stdout.log'
$stderrPath = Join-Path $runtimePath 'logs/web.stderr.log'
$quotedArguments = @($arguments | ForEach-Object { '"' + $_.Replace('"', '\"') + '"' })
$launcher = Start-Process -FilePath $nodePath -ArgumentList $quotedArguments -WorkingDirectory $projectRoot `
    -Environment $environment -WindowStyle Hidden -RedirectStandardOutput $stdoutPath `
    -RedirectStandardError $stderrPath -PassThru
$state = [ordered]@{
    version = 1
    projectRoot = $projectRoot
    runtimeRoot = $runtimePath
    overlayPath = $overlayPath
    pnpmPath = $pnpmPath
    nodePath = $nodePath
    port = $Port
    publicUrl = $publicUrl
    launcherProcessId = $launcher.Id
    launcherStartTimeUtc = $launcher.StartTime.ToUniversalTime().ToString('o')
    listenerProcessId = $null
    listenerStartTimeUtc = $null
}
[System.IO.File]::WriteAllText($statePath, ($state | ConvertTo-Json) + "`n")

try {
    $deadline = [DateTime]::UtcNow.AddSeconds(60)
    while ([DateTime]::UtcNow -lt $deadline) {
        $launcher.Refresh()
        if ($launcher.HasExited) { throw "Local Web launcher exited. Inspect $stderrPath and $stdoutPath." }
        $listener = Get-NetTCPConnection -State Listen -LocalAddress '127.0.0.1' -LocalPort $Port -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($listener) {
            $cursor = [int]$listener.OwningProcess
            for ($depth = 0; $depth -lt 16 -and $cursor -gt 0; $depth++) {
                if ($cursor -eq $launcher.Id) { break }
                $ancestor = Get-CimInstance Win32_Process -Filter "ProcessId = $cursor"
                if (-not $ancestor) { break }
                $cursor = [int]$ancestor.ParentProcessId
            }
            if ($cursor -ne $launcher.Id) { throw 'The listening process is outside this launcher. Inspect runtime.json before retrying.' }
            $server = Get-Process -Id $listener.OwningProcess
            $state.listenerProcessId = $server.Id
            $state.listenerStartTimeUtc = $server.StartTime.ToUniversalTime().ToString('o')
            [System.IO.File]::WriteAllText($statePath, ($state | ConvertTo-Json) + "`n")
            $authenticationDeadline = [DateTime]::UtcNow.AddSeconds(10)
            do {
                $response = $null
                try {
                    $response = Invoke-WebRequest -Uri $publicUrl -SkipHttpErrorCheck -MaximumRedirection 0 -TimeoutSec 3 -NoProxy
                } catch [System.Net.Http.HttpRequestException] {
                    # 监听器绑定后，HTTP 路由仍可能正在初始化。
                }
                if ($response -and $response.StatusCode -eq 401 -and $response.Content -match 'type=["'']password["'']') {
                    return [pscustomobject]@{ PublicUrl = $publicUrl; ProcessId = $server.Id; RuntimeRoot = $runtimePath; StandardOutput = $stdoutPath; StandardError = $stderrPath }
                }
                Start-Sleep -Milliseconds 250
            } while ([DateTime]::UtcNow -lt $authenticationDeadline)
            throw "Password login is unavailable. Expected HTTP 401 with a password form. Inspect $stderrPath and $stdoutPath."
        }
        Start-Sleep -Milliseconds 500
    }
    throw "Local Web startup exceeded 60 seconds. Inspect $stderrPath and $stdoutPath."
} catch {
    $startupFailure = $_
    try {
        & (Join-Path $PSScriptRoot 'stop.ps1') -RuntimeRoot $runtimePath | Out-Null
    } catch {
        throw "Local startup failed and verified process cleanup failed. Startup: $($startupFailure.Exception.Message) Cleanup: $($_.Exception.Message)"
    }
    throw $startupFailure
}
