#Requires -Version 5.1
param([string]$Root = (Split-Path -Parent $PSScriptRoot))

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $Root
$logDir = Join-Path $Root 'archive\incoming\auto-02-ops\registros'
[void](New-Item -ItemType Directory -Force -Path $logDir)
$runName = '{0}-{1}' -f (Get-Date -Format 'yyyyMMdd-HHmmssfff'), [guid]::NewGuid().ToString('N')
$history = Join-Path $logDir 'historial.log'
$alerts = Join-Path $logDir 'avisos.log'
$stdout = Join-Path $logDir "$runName.stdout.jsonl"
$stderr = Join-Path $logDir "$runName.stderr.log"

$auto01 = 2
try {
    $existing = Join-Path $Root 'archive\incoming\auto-01-ops\recoger.ps1'
    $arguments = @('-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned',
                   '-File', ('"{0}"' -f $existing))
    $process = Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList $arguments -WorkingDirectory $Root -WindowStyle Hidden -Wait -PassThru
    $auto01 = [int]$process.ExitCode
} catch {
    Add-Content -LiteralPath $alerts -Encoding UTF8 -Value "$runName AUTO-01 $($_.Exception.Message)"
}

$auto02 = 2
try {
    $env:Path = 'C:\Program Files\GitHub CLI;C:\Program Files\Git\cmd;' + $env:Path
    $env:PYTHONPATH = Join-Path $Root 'src'
    [Environment]::SetEnvironmentVariable('GH_TOKEN', $null, 'Process')
    [Environment]::SetEnvironmentVariable('GITHUB_TOKEN', $null, 'Process')
    $python = Join-Path $Root '.venv\Scripts\python.exe'
    $collector = Join-Path $Root 'scripts\collect_statistics_artifacts.py'
    $arguments = @('-B', '-X', 'utf8', ('"{0}"' -f $collector), '--auto-02')
    $process = Start-Process -FilePath $python -ArgumentList $arguments -WorkingDirectory $Root -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -Wait -PassThru
    $auto02 = [int]$process.ExitCode
} catch {
    Add-Content -LiteralPath $stderr -Encoding UTF8 -Value $_.Exception.Message
}

$record = '{0} | AUTO-01={1} AUTO-02={2} | {3}' -f (Get-Date -Format o), $auto01, $auto02, $runName
Add-Content -LiteralPath $history -Encoding UTF8 -Value $record
if ($auto02 -ne 0 -or ((Test-Path -LiteralPath $stderr) -and (Get-Item -LiteralPath $stderr).Length -gt 0)) {
    Add-Content -LiteralPath $alerts -Encoding UTF8 -Value $record
    if (Test-Path -LiteralPath $stderr) {
        Get-Content -LiteralPath $stderr | Add-Content -LiteralPath $alerts -Encoding UTF8
    }
    try {
        $shell = New-Object -ComObject WScript.Shell
        [void]$shell.Popup("La recogida de AUTO-02 requiere revision. $alerts", 12, 'InfoCS AUTO-02', 48)
    } catch {
        Add-Content -LiteralPath $alerts -Encoding UTF8 -Value 'El aviso se guardo en este archivo.'
    }
}
exit [Math]::Max($auto01, $auto02)
