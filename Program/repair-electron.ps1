$ErrorActionPreference = 'Stop'
$projectDir = [System.IO.Path]::GetFullPath((Split-Path -Parent $MyInvocation.MyCommand.Path))
$version = (Get-Content -LiteralPath (Join-Path $projectDir 'node_modules\electron\package.json') -Raw | ConvertFrom-Json).version
$cache = Join-Path $env:LOCALAPPDATA 'electron\Cache'
$archiveName = "electron-v$version-win32-x64.zip"
$archive = Get-ChildItem -LiteralPath $cache -Filter $archiveName -Recurse -File | Select-Object -First 1
if (-not $archive) { throw "Electron runtime archive was not downloaded: $archiveName" }

$runtime = Join-Path $projectDir 'node_modules\electron\dist'
if (Test-Path -LiteralPath $runtime) { Remove-Item -LiteralPath $runtime -Recurse -Force }
Expand-Archive -LiteralPath $archive.FullName -DestinationPath $runtime

$exe = Join-Path $runtime 'electron.exe'
$installedVersion = Get-Content -LiteralPath (Join-Path $runtime 'version') -Raw
if (-not (Test-Path -LiteralPath $exe) -or $installedVersion.Trim() -ne $version) {
  throw 'Electron runtime extraction did not complete correctly.'
}
Set-Content -LiteralPath (Join-Path $projectDir 'node_modules\electron\path.txt') -Value 'electron.exe' -NoNewline
