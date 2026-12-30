$OutputEncoding = [Text.UTF8Encoding]::new($false)
if ($args.Count -eq 1) { $args += ($input -join "`n") }
ConvertTo-Json -InputObject ([string[]]$args) -Compress | node "$PSScriptRoot\session.mjs" claude
exit $LASTEXITCODE
