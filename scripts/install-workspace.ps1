param([Parameter(Mandatory)][string]$Workspace)
$ErrorActionPreference = 'Stop'
$root = Get-Item -LiteralPath $Workspace
if (!$root.PSIsContainer -or $root.FullName.Contains(';')) { throw 'Expected a workspace directory usable in PATH' }
$folder = $root.FullName
foreach ($part in '.vscode', 'extensions', 'ekko-terminals') {
    $folder = Join-Path $folder $part
    if ((Test-Path -LiteralPath $folder) -and ((Get-Item -Force -LiteralPath $folder).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Refusing to install through a link at $folder"
    }
}
$manifest = Join-Path $folder 'package.json'
$entry = './cli/node_modules/@yogsoth-ai/ekko/vscode/extension.cjs'
if (Test-Path -LiteralPath $folder) {
    $old = Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json
    if ($old.publisher -ne 'yogsoth-ai' -or $old.name -ne 'ekko-terminals' -or $old.main -ne $entry) {
        throw "Another extension already exists at $folder"
    }
} else {
    [IO.Directory]::CreateDirectory($folder) | Out-Null
    [IO.File]::WriteAllText((Join-Path $folder '.gitignore'), '*')
}
$prefix = Join-Path $folder 'cli'
& (Join-Path $PSScriptRoot 'setup.ps1') -Prefix $prefix
if ($LASTEXITCODE) { throw 'Local npm install failed' }

$package = Get-Content -LiteralPath (Join-Path $prefix 'node_modules/@yogsoth-ai/ekko/vscode/package.json') -Raw | ConvertFrom-Json
$package.main = $entry
[IO.File]::WriteAllText($manifest, ($package | ConvertTo-Json -Depth 8))
Write-Output "Prepared Ekko Terminals $($package.version) at $folder"
Write-Output 'In this workspace, open Extensions, search @recommended:workspace and install Ekko Terminals. Then open a new terminal.'
