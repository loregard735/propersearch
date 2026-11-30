# Builds dist/propersearch.xpi (a zip of the extension folder)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$dist = Join-Path $root 'dist'
New-Item -ItemType Directory -Force $dist | Out-Null
$xpi = Join-Path $dist 'propersearch.xpi'
if (Test-Path $xpi) { Remove-Item $xpi }
$zip = Join-Path $dist 'propersearch.zip'
if (Test-Path $zip) { Remove-Item $zip }
Compress-Archive -Path (Join-Path $root 'extension\*') -DestinationPath $zip
Move-Item $zip $xpi
Write-Host "OK: $xpi"
