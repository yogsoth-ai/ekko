# Windows PowerShell strips quotes and misreads trailing slashes in quoted arguments.
if (!$PSNativeCommandArgumentPassing -or $PSNativeCommandArgumentPassing -eq 'Legacy') {
    $args = @(foreach ($item in $args) {
        $value = $item -replace '(\\*)"', '$1$1\"'
        if ($value -match '\s') { $value = $value -replace '(\\+)$', '$1$1' }
        $value
    })
}
$basedir = $PSScriptRoot
& node "$basedir/node_modules/ekko/bin/ekko.js" $args
exit $LASTEXITCODE
