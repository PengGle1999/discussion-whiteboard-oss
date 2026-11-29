param([switch]$Status)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$repo = Split-Path $PSScriptRoot -Parent
$url = 'http://127.0.0.1:4173/'
$listeners = @(Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object LocalPort -eq 4173)
if ($listeners.Count) {
    Write-Output "Port 4173 is already listening. No process was started or replaced."
    $listeners | Select-Object LocalAddress, LocalPort, OwningProcess
    Write-Output "Whiteboard entry (verify in browser): $url"
    return
}
if ($Status) { Write-Output 'Port 4173 has no listener.'; return }
$node = (Get-Command node -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
$vite = Join-Path $repo 'node_modules\vite\bin\vite.js'
if (!(Test-Path -LiteralPath $vite -PathType Leaf)) { throw 'Existing Vite dependency missing. No packages were installed.' }
$logDir = Join-Path $repo '.runtime\preview'
New-Item -ItemType Directory -Path $logDir -Force | Out-Null
$stamp = (Get-Date).ToString('yyyyMMdd-HHmmss-fff') + '-' + [guid]::NewGuid().ToString('N').Substring(0,8)
$outLog = Join-Path $logDir "$stamp.stdout.log"
$errLog = Join-Path $logDir "$stamp.stderr.log"
$process = Start-Process -FilePath $node -ArgumentList @(('"' + $vite + '"'), '--host', '127.0.0.1', '--port', '4173', '--strictPort') -WorkingDirectory $repo -WindowStyle Hidden -RedirectStandardOutput $outLog -RedirectStandardError $errLog -PassThru
for ($attempt = 0; $attempt -lt 20; $attempt++) {
    Start-Sleep -Milliseconds 250
    $process.Refresh()
    if ($process.HasExited) { throw "Preview exited ($($process.ExitCode)). Check $errLog and $outLog" }
    $ready = @(Get-NetTCPConnection -State Listen -ErrorAction Stop | Where-Object { $_.LocalPort -eq 4173 -and $_.OwningProcess -eq $process.Id })
    if ($ready.Count) {
        Write-Output "Listening: $url (PID $($process.Id))"
        Write-Output "Output log: $outLog"
        Write-Output "Error log: $errLog"
        return
    }
}
throw "Startup not confirmed; process $($process.Id) was not stopped. Check $outLog and $errLog before retrying."
