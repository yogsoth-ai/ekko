# Live check: two real model requests per provider, using fresh sessions.
$ErrorActionPreference = 'Stop'
$name = 'check-' + [guid]::NewGuid().ToString('N').Substring(0, 10)
$started = @()
$replies = @{}
try {
    foreach ($provider in 'codex', 'claude', 'pi') {
        $script = Join-Path $PSScriptRoot "$provider.ps1"
        & $script -Start $name
        if ($LASTEXITCODE) { throw "Could not start $provider" }
        $started += $provider

        $word = [guid]::NewGuid().ToString('N').Substring(0, 10)
        $prompt = "Reply now with just $word. When I send a second code next turn, reply only with the first code, a slash, and the second code."
        $replies[$provider] = (& $script $name $prompt) -join "`n"
        if ($LASTEXITCODE -or $replies[$provider] -cne $word) { throw "$provider failed the first reply check" }
    }

    $previous = $started[-1]
    foreach ($provider in $started) {
        $next = ($replies[$previous] | & "$PSScriptRoot\$provider.ps1" $name) -join "`n"
        $expected = "$($replies[$provider])/$($replies[$previous])"
        if ($LASTEXITCODE -or $next -cne $expected) { throw "$previous -> $provider expected $expected, got $next" }
        Write-Output "PASS $previous -> $provider"
        $previous = $provider
    }
} finally {
    foreach ($provider in $started) {
        & "$PSScriptRoot\$provider.ps1" -Stop $name
        if ($LASTEXITCODE) { Write-Warning "Could not stop $provider $name" }
    }
}
