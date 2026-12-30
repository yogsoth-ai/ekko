# PowerShell 5.1 strips embedded quotes and decodes native output with the console code page.
$basedir = $PSScriptRoot
function Invoke-EkkoCli($cli, $values) {
    $quoted = foreach ($argument in @($cli) + $values) {
        foreach ($value in $argument) {
            '"' + (($value -replace '(\\*)"', '$1$1\"') -replace '(\\+)$', '$1$1') + '"'
        }
    }
    $start = [Diagnostics.ProcessStartInfo]::new((Get-Command node.exe).Source, ($quoted -join ' '))
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.WorkingDirectory = $PWD.ProviderPath
    $start.RedirectStandardOutput = $start.RedirectStandardError = $true
    $start.StandardOutputEncoding = $start.StandardErrorEncoding = [Text.Encoding]::UTF8
    $child = [Diagnostics.Process]::Start($start)
    $errors = $child.StandardError.ReadToEndAsync()
    while ($null -ne ($line = $child.StandardOutput.ReadLine())) { $line }
    $child.WaitForExit()
    [Console]::Error.Write($errors.Result)
    exit $child.ExitCode
}

Invoke-EkkoCli "$basedir/node_modules/@yogsoth-ai/ekko/bin/ekko.mjs" $args
