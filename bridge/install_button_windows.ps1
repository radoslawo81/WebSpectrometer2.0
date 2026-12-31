# One-time setup of the "Bridge Windows" button: registers the address webspectrometer-bridge:// for
# the current user (no administrator rights) to start bridge\start_windows.ps1. The address itself is
# not passed on, so a web page can start the bridge but cannot hand anything to it.
# Run again after moving this folder. To remove: delete the registry key below.
$ErrorActionPreference = 'Stop'
$start = Join-Path $PSScriptRoot 'start_windows.ps1'
$shell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$key = 'HKCU:\Software\Classes\webspectrometer-bridge'
New-Item -Path "$key\shell\open\command" -Force | Out-Null
Set-ItemProperty -Path $key -Name '(default)' -Value 'URL:WebSpectrometer Bridge'
Set-ItemProperty -Path $key -Name 'URL Protocol' -Value ''
Set-ItemProperty -Path "$key\shell\open\command" -Name '(default)' -Value "`"$shell`" -NoProfile -NoExit -ExecutionPolicy Bypass -File `"$start`""
Write-Host 'Gotowe: w programie kliknij "Bridge Windows". / Ready: click "Bridge Windows" in the app.'
