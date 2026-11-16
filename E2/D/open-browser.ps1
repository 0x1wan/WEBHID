param([ValidateSet('Chrome','Edge')][string]$Browser = 'Chrome')
$ErrorActionPreference = 'Stop'
$paths = if ($Browser -eq 'Chrome') {
    @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe")
} else {
    @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe")
}
$executable = $paths | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (-not $executable) { throw "$Browser executable not found" }
$profile = Join-Path $PSScriptRoot ('local-results\profiles\' + $Browser + '-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0,8))
New-Item -ItemType Directory -Path $profile -Force | Out-Null
# The browser is an interactive window for the operator's permission dialogs.
Start-Process -FilePath $executable -ArgumentList @('--user-data-dir="' + $profile + '"','--no-first-run','http://localhost:8765/')
