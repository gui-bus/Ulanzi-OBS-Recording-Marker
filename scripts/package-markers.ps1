$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$pluginName = 'com.ulanzi.obsrecordingmarkers.ulanziPlugin'
$source = Join-Path $projectRoot $pluginName
$output = Join-Path $projectRoot 'dist'
New-Item -ItemType Directory -Force -Path $output | Out-Null
$archive = Join-Path $output 'OBS-Recording-Markers-1.0.0.zip'
Compress-Archive -LiteralPath $source -DestinationPath $archive -Force
Copy-Item -LiteralPath (Join-Path $projectRoot 'scripts/install-markers.ps1') -Destination $output -Force
Write-Output "Package created: $archive"
