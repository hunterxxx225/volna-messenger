$ErrorActionPreference = 'Stop'

# Публичная ссылка на мессенджер через туннель Serveo.
# Ссылка живёт, пока открыто это окно и включён компьютер.

$root = $PSScriptRoot
$port = 8765
$tools = Join-Path $root "tools"
New-Item -ItemType Directory -Force $tools | Out-Null

function Test-Port([int]$p) {
    $c = New-Object Net.Sockets.TcpClient
    try {
        $c.Connect('127.0.0.1', $p)
        $c.Close()
        return $true
    } catch {
        return $false
    }
}

if (-not (Test-Port $port)) {
    Write-Host "Запускаю сервер..." -ForegroundColor Cyan
    Start-Process -FilePath "cmd.exe" -ArgumentList "/c", "start.bat" -WorkingDirectory $root
    Start-Sleep -Seconds 3
}

$log = Join-Path $tools "serveo.log"
$err = Join-Path $tools "serveo.err"
Remove-Item $log, $err -ErrorAction SilentlyContinue

Write-Host "Открываю туннель..." -ForegroundColor Cyan
$ssh = Start-Process -FilePath "$env:WINDIR\System32\OpenSSH\ssh.exe" -PassThru -WindowStyle Hidden `
    -ArgumentList "-o", "StrictHostKeyChecking=no", "-o", "UserKnownHostsFile=NUL",
                  "-o", "ServerAliveInterval=30", "-o", "ExitOnForwardFailure=yes",
                  "-R", "80:127.0.0.1:$port", "serveo.net" `
    -RedirectStandardOutput $log -RedirectStandardError $err

$url = $null
for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Milliseconds 500
    if (Test-Path $log) {
        $m = Select-String -Path $log -Pattern 'https://[a-z0-9.-]+' -AllMatches -ErrorAction SilentlyContinue
        if ($m -and $m.Matches.Count -gt 0) {
            $url = $m.Matches[0].Value
            break
        }
    }
}

if (-not $url) {
    Write-Host "Ссылку получить не удалось." -ForegroundColor Red
    Write-Host "Лог: $err"
    if (Test-Path $err) { Get-Content $err | Select-Object -First 5 }
    Read-Host "Enter, чтобы закрыть"
    exit 1
}

Set-Clipboard $url

Write-Host ""
Write-Host "  Публичная ссылка:" -ForegroundColor Green
Write-Host "  $url" -ForegroundColor Cyan
Write-Host ""
Write-Host "  • ссылка скопирована в буфер обмена;"
Write-Host "  • первый заход в новом браузере — кнопка «Continue to Site»;"
Write-Host "  • в APK введите адрес целиком, вместе с https://;"
Write-Host "  • ссылка исчезнет, когда закроете это окно."
Write-Host ""
Read-Host "Enter — закрыть ссылку"

Stop-Process -Id $ssh.Id -Force -ErrorAction SilentlyContinue
