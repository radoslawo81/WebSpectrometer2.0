# Starts the Player One bridge in this window (used by the "Bridge Windows" button of the app)
Set-Location (Split-Path $PSScriptRoot -Parent)
if (Get-NetTCPConnection -LocalPort 8765 -State Listen -ErrorAction SilentlyContinue) {
  Write-Host 'Mostek juz dziala w innym oknie. / The bridge is already running in another window.'
  return
}
$dll = Get-ChildItem bridge\sdk -Recurse -Filter PlayerOneCamera.dll -ErrorAction SilentlyContinue |
  Where-Object FullName -match 'x64' | Select-Object -First 1 -ExpandProperty FullName
if (-not $dll) {
  Write-Host 'Brak SDK Player One w bridge\sdk: zobacz bridge\README.md, "Pierwsza instalacja", punkt 4.'
  Write-Host 'Player One SDK not found in bridge\sdk: see bridge\README.md, "First setup", step 4.'
  return
}
python bridge\poa_bridge.py --sdk "$dll"
