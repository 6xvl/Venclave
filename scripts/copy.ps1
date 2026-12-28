# Copies Venclave to where it runs. Without arguments that is your own installation, which picks up plugins
# at once and everything else at Claude's next start. Your settings and private files there are left alone.
param(
    [string]$App = (Join-Path $env:APPDATA 'Venclave'),
    [string]$Plugins = (Join-Path $env:APPDATA 'Venclave\plugins'),
    [switch]$Published   # without the plugins that say publish: false
)
$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$examples = Join-Path $Plugins '_examples'

# Only files that differ are written: Claude keeps some of the others open while it runs.
$local = @()
if ($Published) {
    [Console]::OutputEncoding = [Text.Encoding]::UTF8   # for a name with other letters
    $local = @(node (Join-Path $PSScriptRoot 'local.js') list | Where-Object { $_ } | ForEach-Object { Join-Path $project $_.Replace('/', '\') })
    if ($LASTEXITCODE -ne 0) { throw 'could not tell which plugins are published' }
}

function Copy-Changed($from, $to) {
    $from = (Resolve-Path -LiteralPath $from).Path
    foreach ($file in Get-ChildItem -LiteralPath $from -Recurse -File -Force) {
        if ($local | Where-Object { $file.FullName.StartsWith($_, 'OrdinalIgnoreCase') }) { continue }
        $target = Join-Path $to $file.FullName.Substring($from.Length)
        if ((Test-Path -LiteralPath $target) -and (Get-FileHash -LiteralPath $target).Hash -eq (Get-FileHash -LiteralPath $file.FullName).Hash) { continue }
        $null = New-Item -ItemType Directory -Force -Path (Split-Path -Parent $target)
        try { Copy-Item -LiteralPath $file.FullName -Destination $target -Force }
        catch { throw "$target is in use. Quit Claude and run this again. ($($_.Exception.Message))" }
        Write-Output "  $target"
    }
}
Copy-Changed (Join-Path $project 'src') $App
Copy-Changed (Join-Path $project 'plugins') $Plugins
Copy-Changed (Join-Path $project 'examples') $examples
$guide = Join-Path $Plugins 'README.md'
Copy-Item -LiteralPath (Join-Path $project 'docs\PLUGINS.md') -Destination $guide -Force
Write-Output "copied to $App"
