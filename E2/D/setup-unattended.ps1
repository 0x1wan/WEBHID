$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$venvPython = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
if (-not (Test-Path -LiteralPath $venvPython)) {
    $pythonCommand = Get-Command python,python3 -ErrorAction SilentlyContinue | Where-Object { $_.Source -notlike '*WindowsApps*' } | Select-Object -First 1
    $bundledPython = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe'
    if ($pythonCommand) { $labPython = $pythonCommand.Source }
    elseif (Test-Path -LiteralPath $bundledPython) { $labPython = $bundledPython }
    else { throw 'Python 3.12+ is required.' }
    & $labPython -m venv (Join-Path $PSScriptRoot '.venv')
    if ($LASTEXITCODE -ne 0) { throw 'venv creation failed' }
}
& $venvPython -m pip install -r (Join-Path $PSScriptRoot 'automation\requirements.txt')
if ($LASTEXITCODE -ne 0) { throw 'dependency installation failed' }
& $venvPython -m automation doctor
