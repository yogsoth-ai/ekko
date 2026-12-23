$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
# A parent PowerShell 7 process can pass a module path without Windows PowerShell's utilities.
Import-Module "$PSHOME\Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1"
$jsonRequested = $args -ccontains '--json'
trap {
    if ($jsonRequested) {
        [Console]::Out.WriteLine((@{error = $_.Exception.Message} | ConvertTo-Json -Compress))
    } else {
        [Console]::Error.WriteLine($_.Exception.Message)
    }
    exit 1
}
$root = $env:EKKO_ROOT
$flags = @()
for ($i = 0; $i -lt $args.Count; $i++) {
    switch -CaseSensitive ($args[$i]) {
        '--json' { $flags = @('--json') }
        '--root' {
            $i++
            if (!$args[$i]) { throw 'Expected a path after --root' }
            $root = $args[$i]
        }
        default { throw 'Usage: ekko-init.cmd [--root PATH] [--json]' }
    }
}
if (!$root) { $root = (Get-Location).Path }
$root = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($root)
$channel = Join-Path $root 'channel'
$program = Join-Path $channel 'ekko.exe'
$ignore = Join-Path $channel '.gitignore'
$bundle = Join-Path $PSScriptRoot 'ekko.exe'

function Assert-RegularPath($path, $directory) {
    $item = Get-Item -Force -LiteralPath $path -ErrorAction SilentlyContinue
    if ($item -and (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $item.PSIsContainer -ne $directory)) {
        throw "Unexpected file type at $path"
    }
}

Assert-RegularPath $channel $true
[void][IO.Directory]::CreateDirectory($channel)
Assert-RegularPath $program $false
Assert-RegularPath $ignore $false

if ([IO.File]::Exists($bundle)) {
    $expected = (Get-FileHash -LiteralPath $bundle).Hash
} else {
    $arch = $env:PROCESSOR_ARCHITEW6432
    if (!$arch) { $arch = $env:PROCESSOR_ARCHITECTURE }
    switch ($arch) {
        'AMD64' {
            $zipHash = '0358f2c992bdc95bd96d9b150baf25e6cc7ff28a67c0790749a4108c87f566b7'
            $expected = '9f988f0fa7f5a36afa9c1b44acbbe8ab059f8a64b9c1b23898a5420c6d57c378'
        }
        'ARM64' {
            $zipHash = 'cc559d37cd1a7514525c46745197c424105bc622fb0a3f30575a672a12c2e64e'
            $expected = '2ab90bc6dab26c9f50c2587adfdc9202d345a3134dc8bc4499d49211bfe09d6a'
        }
        default { throw "Unsupported Windows CPU: $arch" }
    }
}

if (![IO.File]::Exists($program)) {
    $stage = Join-Path $channel ('.ekko-' + [guid]::NewGuid().ToString('N'))
    [void][IO.Directory]::CreateDirectory($stage)
    try {
        $candidate = Join-Path $stage 'ekko.exe'
        if ([IO.File]::Exists($bundle)) {
            [IO.File]::Copy($bundle, $candidate)
        } else {
            $zip = Join-Path $stage 'release.zip'
            $url = "https://github.com/yogsoth-ai/ekko/releases/download/v1.0.0/ekko-windows-$($arch.ToLowerInvariant()).zip"
            Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $zip -TimeoutSec 120
            if ((Get-FileHash -LiteralPath $zip).Hash -ne $zipHash) { throw 'Release SHA256 mismatch' }
            Add-Type -AssemblyName System.IO.Compression.FileSystem
            $archive = [IO.Compression.ZipFile]::OpenRead($zip)
            try {
                $entry = $archive.GetEntry('ekko/scripts/ekko.exe')
                [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $candidate)
            } finally {
                $archive.Dispose()
            }
        }
        if ((Get-FileHash -LiteralPath $candidate).Hash -ne $expected) { throw 'Binary SHA256 mismatch' }
        [IO.File]::Move($candidate, $program)
    } finally {
        Remove-Item -LiteralPath $stage -Recurse -Force
    }
}
if ((Get-FileHash -LiteralPath $program).Hash -ne $expected) { throw "SHA256 mismatch at $program" }
$rules = @()
if ([IO.File]::Exists($ignore)) { $rules = [IO.File]::ReadAllLines($ignore) }
if ($rules -cnotcontains '/ekko.exe') {
    [IO.File]::AppendAllText($ignore, "`n/ekko.exe`n")
}
& $program @flags --root $root init
exit $LASTEXITCODE
