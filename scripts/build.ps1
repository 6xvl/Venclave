# Builds installer\VenclaveInstaller.exe from this folder.
$ErrorActionPreference = 'Stop'
$env:CGO_ENABLED = '1'
$env:PATH = "C:\Tools\w64devkit\bin;$env:PATH"
$project = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$here = Join-Path $project 'installer'
$dist = Join-Path $here 'dist'

go -C (Join-Path $project 'launcher') build -o (Join-Path $project 'src\hook\VenclaveDoor.exe') .
if ($LASTEXITCODE -ne 0) { throw 'launcher build failed' }

if (Test-Path $dist) { Remove-Item -LiteralPath $dist -Recurse -Force }   # built again here, so nothing old is packed
& (Join-Path $PSScriptRoot 'copy.ps1') -App (Join-Path $dist 'app') -Plugins (Join-Path $dist 'plugins') -Published
$sounds = Join-Path $dist 'sounds'
New-Item -ItemType Directory -Path $sounds | Out-Null
Copy-Item -Path (Join-Path $project 'assets\sounds\*.wav') -Destination $sounds

# Stamp venclave.rc from the single version source in update.go, so they never drift.
$verLine = Select-String -Path (Join-Path $here 'update.go') -Pattern 'venclaveVersion = "([0-9]+\.[0-9]+\.[0-9]+)"'
if (-not $verLine) { throw 'could not read venclaveVersion from update.go' }
$ver = $verLine.Matches[0].Groups[1].Value
$comma = ($ver -replace '\.', ',') + ',0'
$rcPath = Join-Path $here 'venclave.rc'
$rc = Get-Content -LiteralPath $rcPath -Raw
$rc = $rc -replace 'FILEVERSION [0-9,]+', "FILEVERSION $comma"
$rc = $rc -replace 'PRODUCTVERSION [0-9,]+', "PRODUCTVERSION $comma"
$rc = $rc -replace '"FileVersion", "[0-9.]+"', ('"FileVersion", "' + $ver + '"')
$rc = $rc -replace '"ProductVersion", "[0-9.]+"', ('"ProductVersion", "' + $ver + '"')
Set-Content -LiteralPath $rcPath -Value $rc -NoNewline -Encoding utf8

Push-Location $here   # windres reads the icon relative to where it runs
try { windres venclave.rc -O coff -o rsrc_windows_amd64.syso } finally { Pop-Location }
if ($LASTEXITCODE -ne 0) { throw 'icon build failed' }
go -C $here build -ldflags '-s -w -H windowsgui' -o (Join-Path $here 'VenclaveInstaller.exe') .
if ($LASTEXITCODE -ne 0) { throw 'installer build failed' }
Remove-Item -LiteralPath (Join-Path $here 'rsrc_windows_amd64.syso') -Force
Write-Output "built $(Join-Path $here 'VenclaveInstaller.exe')"
