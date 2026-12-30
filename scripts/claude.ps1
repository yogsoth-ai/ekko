$OutputEncoding = [Text.UTF8Encoding]::new($false)
if ($args.Count -eq 1) { $args += ($input -join "`n") }
$encoded = ConvertTo-Json -InputObject ([string[]]$args) -Compress | node "$PSScriptRoot\session.mjs" claude
if (!$encoded) { exit 1 }
$reply = $OutputEncoding.GetString([Convert]::FromBase64String($encoded))
if ($LASTEXITCODE) { [Console]::Error.WriteLine($reply) } else { $reply }
exit $LASTEXITCODE
