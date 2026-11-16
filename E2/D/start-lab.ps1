$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$pythonCommand = Get-Command python,python3 -ErrorAction SilentlyContinue | Where-Object { $_.Source -notlike '*WindowsApps*' } | Select-Object -First 1
$bundledPython = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe'
if ($pythonCommand) { $labPython = $pythonCommand.Source }
elseif (Test-Path -LiteralPath $bundledPython) { $labPython = $bundledPython }
else { throw 'Python 3.12+ is required. Install Python and run start-lab.cmd again.' }
& $labPython (Join-Path $PSScriptRoot 'serve.py')
