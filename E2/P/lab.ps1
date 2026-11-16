param([Parameter(Position=0)][ValidateSet('setup','doctor','prepare','run')][string]$Command='doctor',
      [string]$Python='python', [string]$Browsers='', [switch]$ConfirmBoard,
      [switch]$Hardware, [switch]$SavePaths)
$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
$labPython=Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
if ($Command -eq 'setup') {
    if (-not (Test-Path -LiteralPath $labPython)) {
        & $Python -m venv (Join-Path $PSScriptRoot '.venv')
        if ($LASTEXITCODE -ne 0) { throw 'Python 3.12+ is required.' }
    }
    & $labPython -m pip install -r (Join-Path $PSScriptRoot 'automation\requirements.txt')
    if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed.' }
    & $labPython -m automation doctor --save-paths
} else {
    if (-not (Test-Path -LiteralPath $labPython)) { throw 'Run lab.cmd setup first.' }
    $labArguments=@('-m','automation',$Command)
    if ($Browsers) { $labArguments+=@('--browsers',$Browsers) }
    if ($ConfirmBoard) { $labArguments+=@('--confirm-board','keychron/c2_pro_v2/ansi/non_light') }
    if ($Hardware) { $labArguments+='--hardware' }
    if ($SavePaths) { $labArguments+='--save-paths' }
    & $labPython @labArguments
}
if ($LASTEXITCODE -ne 0) { throw 'Stopped. Local evidence has been preserved.' }
