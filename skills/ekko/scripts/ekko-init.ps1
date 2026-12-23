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
            $zipHash = 'e526ed78f9b886b7a975ebd88393694db306be664cc2f3b0bc8a72b5e51cbb7d'
            $expected = 'afe385ba7505fd298c1d0835f31399da103880d1b8c97a412d2fddb38df61391'
        }
        'ARM64' {
            $zipHash = '31b31bf9b5af1e9caec817cfd9b537203cce1f056fce90f1066b468cea84edea'
            $expected = '936b6ebccc4515d61b1b30f13c0ae7774efa90175ac7af91cff867eeb6a83c40'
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
            $url = "https://github.com/yogsoth-ai/ekko/releases/download/v1.1.0/ekko-windows-$($arch.ToLowerInvariant()).zip"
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
