param([Parameter(Position=0)][ValidateSet('doctor','probe','prepare','run','native-cycle')][string]$Command = 'doctor',
      [string]$Browsers = '', [switch]$ConfirmBoard, [string]$Case = 'S00', [switch]$Hardware, [switch]$SavePaths)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$labPython = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
if (-not (Test-Path -LiteralPath $labPython)) { throw 'Run setup-unattended.ps1 first.' }
$labArguments = @('-m','automation',$Command)
if ($Browsers) { $labArguments += @('--browsers',$Browsers) }
if ($ConfirmBoard) { $labArguments += @('--confirm-board','keychron/c2_pro_v2/ansi/non_light') }
if ($Hardware) { $labArguments += '--hardware' }
if ($SavePaths) { $labArguments += '--save-paths' }
if ($Command -eq 'native-cycle') { $labArguments += @('--case',$Case) }
& $labPython @labArguments
if ($LASTEXITCODE -ne 0) { throw 'Experiment did not complete. Inspect the preserved evidence.' }
