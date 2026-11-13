param(
    [string]$Sites = '',
    [string]$Output = '',
    [switch]$Headed,
    [switch]$Test,
    [int]$Workers = 2,
    [switch]$NoHeadedRetry,
    [string]$ResumeFrom = ''
)
$ErrorActionPreference = 'Stop'
$taskNode = (Get-Command node -ErrorAction SilentlyContinue).Source
$taskModules = ''
if ($taskNode) {
    $taskAdjacentModules = Join-Path (Split-Path (Split-Path $taskNode -Parent) -Parent) 'node_modules'
    if (Test-Path -LiteralPath (Join-Path $taskAdjacentModules 'playwright')) { $taskModules = $taskAdjacentModules }
}
if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'node_modules\playwright'))) {
    $taskRuntimeRoot = Join-Path $env:ProgramFiles 'WindowsApps'
    $taskRuntimes = Get-ChildItem -LiteralPath $taskRuntimeRoot -Directory -Filter 'OpenAI.CodexPrimaryRuntime.*' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending
    foreach ($taskRuntime in $taskRuntimes) {
        $taskCandidateNode = Join-Path $taskRuntime.FullName 'dependencies\node\bin\node.exe'
        $taskCandidateModules = Join-Path $taskRuntime.FullName 'dependencies\node\node_modules'
        if ((Test-Path -LiteralPath $taskCandidateNode) -and (Test-Path -LiteralPath (Join-Path $taskCandidateModules 'playwright'))) {
            $taskNode = $taskCandidateNode
            $taskModules = $taskCandidateModules
            break
        }
    }
}
if (-not $taskNode) { throw 'Node.js 20+ is required. Install Node.js, then run npm install in km_static_v3_2.' }
if ($Test) {
    if ($taskModules) { $env:WEBHID_NODE_MODULES = $taskModules }
    $taskTests = @(Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'test') -Filter '*.test.cjs' | ForEach-Object FullName)
    & $taskNode --test @taskTests
} else {
    $taskArgs = @((Join-Path $PSScriptRoot 'cli.cjs'))
    if ($taskModules) { $taskArgs += @('--module-dir', $taskModules) }
    if ($Sites) { $taskArgs += @('--sites', $Sites) }
    if ($Output) { $taskArgs += @('--output', $Output) }
    if ($Headed) { $taskArgs += '--headed' }
    $taskArgs += @('--workers', "$Workers")
    if ($NoHeadedRetry) { $taskArgs += '--no-headed-retry' }
    if ($ResumeFrom) { $taskArgs += @('--resume-from', $ResumeFrom) }
    & $taskNode @taskArgs
}
exit $LASTEXITCODE
