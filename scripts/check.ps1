# Six live model requests through the installed npm command.
$ErrorActionPreference = 'Stop'
$entry = (Get-Command ekko.ps1).Source
if (!(Get-Content -LiteralPath $entry -Raw).Contains('/node_modules/@yogsoth-ai/ekko/bin/ekko.mjs')) {
    throw 'Run npm run setup before this check.'
}

$expected = @()
$ids = @(& $entry --start codex cc pi)
if ($LASTEXITCODE) { throw 'Could not start all three agents' }
try {
    if ($ids.Count -ne 3 -or @($ids | Sort-Object -Unique).Count -ne 3) { throw 'Expected three unique IDs' }
    foreach ($id in $ids) {
        $word = [guid]::NewGuid().ToString('N').Substring(0, 10)
        $first = & $entry --send "Reply with just this code, exactly as written: $word" --to $id
        if ($LASTEXITCODE -or $first -cne $word) { throw "$id failed the first reply check" }
        $expected += "[$id] $word"
    }

    $answers = & $entry --send 'Repeat your last answer exactly. No other text.' --to $ids
    if ($LASTEXITCODE -or (Compare-Object $expected $answers -CaseSensitive)) {
        throw 'The replies did not match the three original codes.'
    }
    Write-Output 'PASS independent Codex, Claude and Pi conversations'
} finally {
    & $entry --close $ids
    if ($LASTEXITCODE) { throw 'Could not close all test sessions' }
}
