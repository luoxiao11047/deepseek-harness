param(
    [Parameter(Mandatory = $true)]
    [string] $PackageArchive
)

$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$packagePath = (Resolve-Path -LiteralPath $PackageArchive).Path
$buildDirectory = Join-Path $projectRoot 'dist/deploy/password-addon'
$releaseName = 'password-' + (Get-Date -Format 'yyyyMMdd-HHmmss')
$contextDirectory = Join-Path $projectRoot "dist/deploy/docker-$releaseName"
$contextArchive = Join-Path $projectRoot "dist/deploy/dsh-team-$releaseName-context.tar.gz"
$archiveTemporary = "$contextArchive.partial"

if (Test-Path -LiteralPath $contextDirectory) {
    throw "Build directory already exists: $contextDirectory"
}

Push-Location $projectRoot
try {
    $nodeVersion = (& node --version).Trim()
    if ($LASTEXITCODE -ne 0 -or [version]($nodeVersion.TrimStart('v')) -lt [version]'24.22.3') {
        throw 'Use Node.js 24.22.3 or newer to build the deployment addon.'
    }

    $typecheckScript = @'
import ts from 'typescript'
import { spawnSync } from 'node:child_process'
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'

const root = process.cwd()
const require = createRequire(resolve(root, 'package.json'))
const parsed = ts.readConfigFile(resolve(root, 'tsconfig.base.json'), ts.sys.readFile)
if (parsed.error) throw new Error(ts.flattenDiagnosticMessageText(parsed.error.messageText, '\n'))
const paths = Object.fromEntries(Object.entries(parsed.config.compilerOptions.paths).map(([name, entries]) => [
  name,
  entries.map(entry => resolve(root, entry.replace(/\/src(?=\/|$)/, '/lib/types').replace(/\.ts$/, '.d.ts'))),
]))
const generated = resolve(root, `dist/deploy/password-tsconfig-${process.pid}.json`)
mkdirSync(dirname(generated), { recursive: true })
writeFileSync(generated, JSON.stringify({
  extends: resolve(root, 'tsconfig.base.json'),
  compilerOptions: { composite: false, incremental: false, noEmit: true, rootDir: root, paths },
  include: [resolve(root, 'deploy/docker/auth/*.ts'), resolve(root, 'deploy/docker/verify-deployment.ts')],
}))
try {
  const result = spawnSync(process.execPath, [require.resolve('typescript/bin/tsc'), '--project', generated], { stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) process.exitCode = result.status ?? 1
} finally {
  unlinkSync(generated)
}
'@
    & node --input-type=module --eval $typecheckScript
    if ($LASTEXITCODE -ne 0) { throw 'Deployment addon type checking failed.' }

    $bundleScript = @'
import { build } from 'tsdown'
await build({
  config: false,
  entry: {
    'password-auth': 'deploy/docker/auth/index.ts',
    provision: 'deploy/docker/auth/provision.ts',
    'verify-deployment': 'deploy/docker/verify-deployment.ts',
  },
  deps: { neverBundle: [/^@deepseek-ai\//], onlyBundle: false },
  platform: 'node',
  target: 'node24',
  format: 'esm',
  fixedExtension: false,
  dts: false,
  sourcemap: false,
  outDir: 'dist/deploy/password-addon',
  clean: true,
})
'@
    & node --input-type=module --eval $bundleScript
    if ($LASTEXITCODE -ne 0) { throw 'Deployment addon bundling failed.' }
    foreach ($entry in @('password-auth.js', 'provision.js', 'verify-deployment.js')) {
        if (-not (Test-Path -LiteralPath (Join-Path $buildDirectory $entry) -PathType Leaf)) {
            throw "Bundled addon entry is missing: $entry"
        }
    }

    New-Item -ItemType Directory -Path $contextDirectory | Out-Null
    & tar -xzf $packagePath -C $contextDirectory app linux-node revision.txt
    if ($LASTEXITCODE -ne 0) { throw 'Extracting the locally built Linux package failed.' }
    $addonDirectory = Join-Path $contextDirectory 'addon'
    New-Item -ItemType Directory -Path $addonDirectory | Out-Null
    Get-ChildItem -LiteralPath $buildDirectory | Copy-Item -Destination $addonDirectory -Recurse
    foreach ($name in @('Dockerfile', 'compose.yaml', 'container-entrypoint.sh', 'password.overlay.yml', 'deploy.sh')) {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination $contextDirectory
    }
    & tar -czf $archiveTemporary --options 'gzip:compression-level=1' -C $contextDirectory app linux-node revision.txt addon Dockerfile compose.yaml container-entrypoint.sh password.overlay.yml deploy.sh
    if ($LASTEXITCODE -ne 0) { throw 'Packing the Docker build context failed.' }
    & tar -tzf $archiveTemporary | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'The Docker build context archive failed integrity validation.' }
    Move-Item -LiteralPath $archiveTemporary -Destination $contextArchive

    Get-FileHash -LiteralPath $contextArchive -Algorithm SHA256
    Write-Output "Docker build context: $contextDirectory"
    Write-Output "Upload archive: $contextArchive"
} finally {
    Pop-Location
}
