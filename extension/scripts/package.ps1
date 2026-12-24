$ErrorActionPreference = 'Stop'
$extension = Split-Path -Parent $PSScriptRoot
$repo = Split-Path -Parent $extension
$manifest = Get-Content -LiteralPath (Join-Path $extension 'package.json') -Raw | ConvertFrom-Json
$release = Join-Path $repo ('dist\v' + $manifest.version)
$stage = Join-Path $repo ('dist\stage-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $release -Force | Out-Null
New-Item -ItemType Directory -Path $stage | Out-Null
$vsix = 'ekko-win32-x64.vsix'
$archives = @($vsix)
try {
    foreach ($skill in 'ekko-init','ekko-chat') {
        $folder = Join-Path $stage $skill
        New-Item -ItemType Directory -Path (Join-Path $folder 'scripts') | Out-Null
        Copy-Item -LiteralPath (Join-Path $repo "skills\$skill\SKILL.md"),(Join-Path $repo 'LICENSE') -Destination $folder
        $script = if ($skill -eq 'ekko-init') { 'init.cjs' } else { 'ekko.cjs' }
        Copy-Item -LiteralPath (Join-Path $repo "skills\$skill\scripts\$script") -Destination (Join-Path $folder 'scripts')
        if ($skill -eq 'ekko-chat') {
            Copy-Item -LiteralPath (Join-Path $repo 'skills\ekko-chat\scripts\ekko-attach.cjs') -Destination (Join-Path $folder 'scripts')
        }
        tar.exe -a -cf (Join-Path $release "$skill.zip") -C $stage $skill
        if ($LASTEXITCODE) { throw "Failed to package $skill" }
        $archives += "$skill.zip"
    }
    $work = Join-Path $stage 'extension'
    New-Item -ItemType Directory -Path (Join-Path $work 'skills') | Out-Null
    Copy-Item -LiteralPath (Join-Path $stage 'ekko-chat') -Destination (Join-Path $work 'skills') -Recurse
    Copy-Item -LiteralPath (Join-Path $repo 'LICENSE') -Destination $work
    $files = @(
        'package.json','README.md','*.js','media\*.js','media\*.css',
        'node_modules\@lydell\node-pty\*.js','node_modules\@lydell\node-pty\shared\*.js',
        'node_modules\@lydell\node-pty\worker\*.js','node_modules\@lydell\node-pty\LICENSE',
        'node_modules\@lydell\node-pty-win32-x64\*.node',
        'node_modules\@vscode\codicons\dist\codicon.css','node_modules\@vscode\codicons\dist\codicon.ttf',
        'node_modules\@vscode\codicons\dist\metadata.json','node_modules\@vscode\codicons\LICENSE*',
        'node_modules\@xterm\xterm\LICENSE','node_modules\@xterm\xterm\css\xterm.css',
        'node_modules\@xterm\xterm\lib\xterm.js','node_modules\@xterm\headless\lib-headless\xterm-headless.js',
        'node_modules\@xterm\addon-fit\LICENSE','node_modules\@xterm\addon-fit\lib\addon-fit.js',
        'node_modules\@xterm\addon-serialize\lib\addon-serialize.js'
    )
    foreach ($pattern in 'transport\*.js','wrap-cli.cjs','transport\*.cjs') {
        if (Test-Path -Path (Join-Path $extension $pattern)) { $files += $pattern }
    }
    foreach ($package in @($manifest.dependencies.PSObject.Properties.Name) + '@lydell/node-pty-win32-x64') {
        $files += "node_modules\$package\package.json"
    }
    foreach ($pattern in $files) {
        $matchesFound = @(Get-ChildItem -File -Path (Join-Path $extension $pattern))
        if (!$matchesFound.Count) { throw "Missing $pattern. Run npm ci inside extension." }
        foreach ($file in $matchesFound) {
            $dest = Join-Path $work $file.FullName.Substring($extension.Length + 1)
            New-Item -ItemType Directory -Path (Split-Path -Parent $dest) -Force | Out-Null
            Copy-Item -LiteralPath $file.FullName -Destination $dest
        }
    }
    Push-Location -LiteralPath $work
    try {
        npx.cmd --yes @vscode/vsce@4.1.1 package --target win32-x64 --out (Join-Path $release $vsix)
        if ($LASTEXITCODE) { throw 'VSIX packaging failed' }
    } finally { Pop-Location }
    $sums = foreach ($name in $archives) {
        (Get-FileHash -LiteralPath (Join-Path $release $name) -Algorithm SHA256).Hash.ToLowerInvariant() + '  ' + $name
    }
    Set-Content -LiteralPath (Join-Path $release 'SHA256SUMS') -Value $sums -Encoding ASCII
    Write-Output $sums
} finally {
    $resolved = (Resolve-Path -LiteralPath $stage).Path
    if ((Split-Path -Parent $resolved) -eq (Join-Path $repo 'dist') -and (Split-Path -Leaf $resolved) -match '^stage-[a-f0-9]{32}$') {
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
