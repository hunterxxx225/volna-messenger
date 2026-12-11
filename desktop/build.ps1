param(
    [switch]$Install
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$dist = Join-Path $root 'dist'
$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { $csc = 'C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe' }
if (-not (Test-Path $csc)) { throw 'Не найден csc.exe из .NET Framework' }

New-Item -ItemType Directory -Force $dist | Out-Null

# ---- иконка из PNG проекта ----
$png = Join-Path (Split-Path $root -Parent) 'messenger\static\icon-192.png'
$ico = Join-Path $root 'volna.ico'
if ((Test-Path $png) -and (-not (Test-Path $ico))) {
    $bytes = [System.IO.File]::ReadAllBytes($png)
    $ms = New-Object System.IO.MemoryStream
    $bw = New-Object System.IO.BinaryWriter($ms)
    $bw.Write([UInt16]0)      # reserved
    $bw.Write([UInt16]1)      # type: icon
    $bw.Write([UInt16]1)      # images
    $bw.Write([Byte]0)        # width 256
    $bw.Write([Byte]0)        # height 256
    $bw.Write([Byte]0)        # colors
    $bw.Write([Byte]0)        # reserved
    $bw.Write([UInt16]1)      # planes
    $bw.Write([UInt16]32)     # bpp
    $bw.Write([UInt32]$bytes.Length)
    $bw.Write([UInt32]22)     # offset
    $bw.Write($bytes)
    $bw.Flush()
    [System.IO.File]::WriteAllBytes($ico, $ms.ToArray())
    $bw.Close()
}

$exe = Join-Path $dist 'Volna.exe'
$args = @(
    '/nologo', '/target:winexe', '/platform:anycpu', '/optimize+',
    "/out:$exe",
    "/win32icon:$ico",
    '/r:System.Windows.Forms.dll',
    (Join-Path $root 'Volna.cs')
)
& $csc @args
if ($LASTEXITCODE -ne 0) { throw 'Сборка не удалась' }

Copy-Item (Join-Path $root 'volna.ini.example') $dist -Force -ErrorAction SilentlyContinue
Write-Host "Готово: $exe" -ForegroundColor Green

if ($Install) {
    $target = Join-Path $env:LOCALAPPDATA 'Volna'
    New-Item -ItemType Directory -Force $target | Out-Null
    Copy-Item $exe $target -Force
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
