param(
    [switch]$Install
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$dist = Join-Path $root 'dist'
$publish = Join-Path $root 'publish-tmp'
$proj = Join-Path $root 'VolnaWin\VolnaWin.csproj'
$zip = Join-Path $root 'Volna-PC.zip'

if (-not (Test-Path $proj)) { throw "Не найден проект: $proj" }
if (Test-Path $publish) { Remove-Item $publish -Recurse -Force }

& dotnet publish $proj -c Release -r win-x64 --self-contained false -o $publish
if ($LASTEXITCODE -ne 0) { throw 'Сборка ПК-приложения не удалась' }
if (-not (Test-Path (Join-Path $publish 'Volna.exe'))) { throw 'Volna.exe не создан' }

New-Item -ItemType Directory -Force $dist | Out-Null
Copy-Item (Join-Path $publish 'Volna.exe') $dist -Force
Copy-Item (Join-Path $root 'volna.ini.example') $dist -Force
Remove-Item $publish -Recurse -Force

$exe = Join-Path $dist 'Volna.exe'
Write-Host "Готово: $exe" -ForegroundColor Green

if (Test-Path $zip) { Remove-Item $zip -Force }
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($dist, $zip, [System.IO.Compression.CompressionLevel]::Optimal, $false)
Write-Host "Архив: $zip" -ForegroundColor Green

if ($Install) {
    $running = Get-Process Volna -ErrorAction SilentlyContinue
    if ($running) { throw 'Закройте запущенную «Волну» и повторите установку' }

    $target = Join-Path $env:LOCALAPPDATA 'Volna'
    New-Item -ItemType Directory -Force $target | Out-Null
    Copy-Item $exe $target -Force
    Copy-Item (Join-Path $dist 'volna.ini.example') $target -Force
    $exePath = Join-Path $target 'Volna.exe'

    $ws = New-Object -ComObject WScript.Shell
    $desktop = [Environment]::GetFolderPath('Desktop')
    $programs = [Environment]::GetFolderPath('Programs')

    foreach ($lnkPath in @((Join-Path $desktop 'Волна.lnk'), (Join-Path $programs 'Волна.lnk'))) {
        $lnk = $ws.CreateShortcut($lnkPath)
        $lnk.TargetPath = $exePath
        $lnk.WorkingDirectory = $target
        $lnk.IconLocation = "$exePath,0"
        $lnk.Description = 'Волна — мессенджер для своих'
        $lnk.Save()
    }
    Write-Host "Установлено: $exePath (ярлыки на рабочем столе и в меню Пуск)" -ForegroundColor Green
}
