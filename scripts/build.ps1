# Builds installer\VenclaveInstaller.exe from this folder.
$ErrorActionPreference = 'Stop'
$env:CGO_ENABLED = '1'
$env:PATH = "C:\Tools\w64devkit\bin;$env:PATH"
$project = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$here = Join-Path $project 'installer'
$dist = Join-Path $here 'dist'

go -C (Join-Path $project 'injector') build -o (Join-Path $project 'src\hook\VenclaveDoor.exe') .
if ($LASTEXITCODE -ne 0) { throw 'injector build failed' }

if (Test-Path $dist) { Remove-Item -LiteralPath $dist -Recurse -Force }   # built again here, so nothing old is packed
& (Join-Path $PSScriptRoot 'copy.ps1') -App (Join-Path $dist 'app') -Plugins (Join-Path $dist 'plugins') -Published
$sounds = Join-Path $dist 'sounds'
New-Item -ItemType Directory -Path $sounds | Out-Null
Copy-Item -Path (Join-Path $project 'assets\sounds\*.wav') -Destination $sounds

Push-Location $here   # windres reads the icon relative to where it runs
try { windres venclave.rc -O coff -o rsrc_windows_amd64.syso } finally { Pop-Location }
if ($LASTEXITCODE -ne 0) { throw 'icon build failed' }
go -C $here build -ldflags '-s -w -H windowsgui' -o (Join-Path $here 'VenclaveInstaller.exe') .
if ($LASTEXITCODE -ne 0) { throw 'installer build failed' }
Write-Output "built $(Join-Path $here 'VenclaveInstaller.exe')"
