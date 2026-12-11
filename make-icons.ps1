Add-Type -AssemblyName System.Drawing

function New-WaveIcon {
    param(
        [int]$Size,
        [string]$OutFile,
        [switch]$Maskable
    )

    $bmp = New-Object System.Drawing.Bitmap($Size, $Size)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.Clear([System.Drawing.Color]::Transparent)

    $c1 = [System.Drawing.ColorTranslator]::FromHtml('#7cc4ff')
    $c2 = [System.Drawing.ColorTranslator]::FromHtml('#1d4ed8')
    $rect = New-Object System.Drawing.Rectangle(0, 0, $Size, $Size)

    if ($Maskable) {
        # безопасная зона: фон на весь квадрат
        $brushBg = New-Object System.Drawing.Drawing2D.LinearGradientBrush($rect, $c1, $c2, 45.0)
        $g.FillRectangle($brushBg, $rect)
        $brushBg.Dispose()
    } else {
        $radius = [int]($Size * 0.28)
        $gp = New-Object System.Drawing.Drawing2D.GraphicsPath
        $d = $radius * 2
        $gp.AddArc(0, 0, $d, $d, 180, 90)
        $gp.AddArc($Size - $d, 0, $d, $d, 270, 90)
        $gp.AddArc($Size - $d, $Size - $d, $d, $d, 0, 90)
        $gp.AddArc(0, $Size - $d, $d, $d, 90, 90)
        $gp.CloseFigure()
        $brushBg = New-Object System.Drawing.Drawing2D.LinearGradientBrush($rect, $c1, $c2, 45.0)
        $g.FillPath($brushBg, $gp)
        $brushBg.Dispose()
        $gp.Dispose()
    }

    # полосы эквалайзера (координаты из SVG 64x64)
    $bars = @(
        @{ x = 13; y = 27; h = 10; a = 210 },
        @{ x = 22; y = 20; h = 24; a = 230 },
        @{ x = 31; y = 13; h = 38; a = 255 },
        @{ x = 40; y = 22; h = 20; a = 230 },
        @{ x = 49; y = 28; h = 8;  a = 210 }
    )
    $k = $Size / 64.0
    foreach ($b in $bars) {
        $w = 5 * $k
        $x = $b.x * $k
        $y = $b.y * $k
        $h = $b.h * $k
        $white = [System.Drawing.Color]::FromArgb([int]$b.a, 255, 255, 255)
        $brush = New-Object System.Drawing.SolidBrush($white)
        $r = $w / 2
        $p = New-Object System.Drawing.Drawing2D.GraphicsPath
        $p.AddArc($x, $y, $w, $w, 180, 180)
        $p.AddArc($x, $y + $h - $w, $w, $w, 0, 180)
        $p.CloseFigure()
        $g.FillPath($brush, $p)
        $p.Dispose()
        $brush.Dispose()
    }

    $g.Dispose()
    $bmp.Save($OutFile, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
}

$root = "C:\Users\sergey\Documents\MultiTool\HomeChats\Chat-13"
$static = Join-Path $root "messenger\static"

New-WaveIcon -Size 192 -OutFile (Join-Path $static "icon-192.png")
New-WaveIcon -Size 512 -OutFile (Join-Path $static "icon-512.png")
New-WaveIcon -Size 512 -OutFile (Join-Path $static "icon-maskable-512.png") -Maskable

$android = Join-Path $root "android\res\drawable"
New-WaveIcon -Size 192 -OutFile (Join-Path $android "ic_launcher.png")

# размеры для проверки
foreach ($f in @("icon-192.png", "icon-512.png", "icon-maskable-512.png")) {
    $img = [System.Drawing.Image]::FromFile((Join-Path $static $f))
    "$f -> $($img.Width)x$($img.Height), $((Get-Item (Join-Path $static $f)).Length) байт"
    $img.Dispose()
}
$img2 = [System.Drawing.Image]::FromFile((Join-Path $android "ic_launcher.png"))
"ic_launcher.png -> $($img2.Width)x$($img2.Height), $((Get-Item (Join-Path $android 'ic_launcher.png')).Length) байт"
$img2.Dispose()
