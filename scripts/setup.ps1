param([string]$Prefix = (npm.cmd prefix -g))
$ErrorActionPreference = 'Stop'
if (!$Prefix) { throw 'Missing npm prefix' }
npm.cmd install --global --prefix $Prefix --install-links --offline --ignore-scripts (Split-Path -Parent $PSScriptRoot)
if ($LASTEXITCODE) { exit $LASTEXITCODE }

# Replace only npm's own PowerShell entry for this package.
$entry = Join-Path $Prefix 'ekko.ps1'
if (!(Get-Content -LiteralPath $entry -Raw).Contains('/node_modules/@yogsoth-ai/ekko/bin/ekko.mjs')) {
    throw "Unexpected npm entry at $entry"
}
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'ekko.ps1') -Destination $entry
