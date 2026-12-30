# Six live model requests through the installed npm command.
$ErrorActionPreference = 'Stop'
$entry = (Get-Command ekko.ps1).Source
if (!(Get-Content -LiteralPath $entry -Raw).Contains('/node_modules/@yogsoth-ai/ekko/bin/ekko.mjs')) {
    throw 'Run npm run setup before this check.'
}

$names = @()
$expected = @()
try {
    foreach ($agent in 'codex', 'claude', 'pi') {
        $name = "$agent-" + [guid]::NewGuid().ToString('N').Substring(0, 8)
        $options = @(if ($agent -ne 'codex') { '--agent', $agent })
        & $entry --start $name @options
        if ($LASTEXITCODE) { throw "Could not start $name" }
        $names += $name

        $word = [guid]::NewGuid().ToString('N').Substring(0, 10)
        $first = & $entry --send "Reply with just this code, exactly as written: $word" --to $name
        if ($LASTEXITCODE -or $first -cne $word) { throw "$name failed the first reply check" }
        $expected += "[$name] $word"
    }

    $answers = & $entry --send 'Repeat your last answer exactly. No other text.' --to @names
    if ($LASTEXITCODE -or (Compare-Object $expected $answers -CaseSensitive)) {
        throw 'The replies did not match the three original codes.'
    }
    Write-Output 'PASS independent Codex, Claude and Pi conversations'
} finally {
    foreach ($name in $names) {
        & $entry --close $name
        if ($LASTEXITCODE) { Write-Warning "Could not close $name" }
    }
}
