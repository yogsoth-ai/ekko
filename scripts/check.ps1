# Live check: two real model requests per provider, using fresh sessions.
$ErrorActionPreference = 'Stop'
$name = 'check-' + [guid]::NewGuid().ToString('N').Substring(0, 10)
$started = @()
try {
    foreach ($provider in 'codex', 'claude', 'pi') {
        $script = Join-Path $PSScriptRoot "$provider.ps1"
        & $script -Start $name
        if ($LASTEXITCODE) { throw "Could not start $provider" }
        $started += $script

        $word = [guid]::NewGuid().ToString('N').Substring(0, 10)
        $first = (& $script $name "Reply with only this code, exactly as written: $word") -join "`n"
        if ($LASTEXITCODE -or $first -cne $word) { throw "$provider failed the first reply check" }

        $next = ('Repeat your last answer exactly. Nothing else.' | & $script $name) -join "`n"
        if ($LASTEXITCODE -or $next -cne $word) { throw "$provider lost the conversation" }
        Write-Output "PASS $provider"
    }
} finally {
    foreach ($script in $started) {
        & $script -Stop $name
        if ($LASTEXITCODE) { Write-Warning "Could not stop $script $name" }
    }
}
