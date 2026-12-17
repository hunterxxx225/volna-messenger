param([switch]$Cloud)

$ErrorActionPreference = 'Stop'

# Сборка APK без Gradle: javac + d8 + aapt2 + zipalign + apksigner
# Ключ -Cloud собирает версию, которая работает через Supabase (нужен заполненный cloud/config.js)
$SDK = "$env:LOCALAPPDATA\Android\Sdk"
$BT = Join-Path $SDK "build-tools\36.0.0"
$ANDROID_JAR = Join-Path $SDK "platforms\android-36.1\android.jar"
$JDK = "C:\Program Files\Java\jdk-18.0.2.1"
if (-not (Test-Path $JDK)) { $JDK = (Get-ChildItem "C:\Program Files\Java" -Directory |
    Where-Object { $_.Name -like 'jdk-*' } | Sort-Object Name -Descending | Select-Object -First 1).FullName }

$env:JAVA_HOME = $JDK
$env:PATH = "$JDK\bin;$BT;$env:PATH"

$root = $PSScriptRoot
$web = Join-Path (Split-Path $root -Parent) "messenger\static"
if ($Cloud) { $web = Join-Path (Split-Path $root -Parent) "docs" }
$out = Join-Path $root "build"
$dist = Join-Path $root "dist"

foreach ($p in @($ANDROID_JAR, (Join-Path $BT "aapt2.exe"), (Join-Path $BT "d8.bat"))) {
    if (-not (Test-Path $p)) { throw "Не найден: $p" }
}

Write-Host "1/7 Очистка..." -ForegroundColor Cyan
if (Test-Path $out) { Remove-Item $out -Recurse -Force }
New-Item -ItemType Directory -Force $out, $dist | Out-Null

Write-Host "2/7 Интерфейс в assets..." -ForegroundColor Cyan
$assets = Join-Path $out "assets\www"
New-Item -ItemType Directory -Force $assets | Out-Null
Copy-Item (Join-Path $web "*") $assets -Recurse -Force
$dlAssets = Join-Path $assets "downloads"
if (Test-Path $dlAssets) { Remove-Item $dlAssets -Recurse -Force }

# версия сборки для проверки обновлений (совпадает с hash из build-pages.py по смыслу)
$md5 = [System.Security.Cryptography.MD5]::Create()
$bytes = [System.IO.File]::ReadAllBytes((Join-Path $web "app.js")) +
         [System.IO.File]::ReadAllBytes((Join-Path $web "index.html"))
$verHash = ([BitConverter]::ToString($md5.ComputeHash($bytes)) -replace "-", "").ToLower().Substring(0, 8)
$gen = Join-Path $out "gen\com\volna\app"
New-Item -ItemType Directory -Force $gen | Out-Null
$verSrc = Join-Path $gen "AppVersion.java"
$builtMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
$verText = "package com.volna.app;`r`npublic final class AppVersion { public static final String V = `"$verHash`"; public static final long BUILT = ${builtMs}L; }`r`n"
[System.IO.File]::WriteAllText($verSrc, $verText, (New-Object System.Text.UTF8Encoding($false)))
Write-Host "   версия приложения: $verHash" -ForegroundColor DarkGray

Write-Host "3/7 Компиляция Java..." -ForegroundColor Cyan
$classes = Join-Path $out "classes"
New-Item -ItemType Directory -Force $classes | Out-Null
$srcs = @(Get-ChildItem (Join-Path $root "java") -Recurse -Filter *.java | ForEach-Object { $_.FullName })
$srcs += $verSrc
& javac -nowarn -source 8 -target 8 -bootclasspath $ANDROID_JAR -d $classes $srcs
if ($LASTEXITCODE -ne 0) { throw "javac упал" }

Write-Host "4/7 dex..." -ForegroundColor Cyan
$dexDir = Join-Path $out "dex"
New-Item -ItemType Directory -Force $dexDir | Out-Null
$cls = Get-ChildItem $classes -Recurse -Filter *.class | ForEach-Object { $_.FullName }
& d8.bat --lib $ANDROID_JAR --min-api 24 --output $dexDir $cls
if ($LASTEXITCODE -ne 0) { throw "d8 упал" }

Write-Host "5/7 Ресурсы и манифест..." -ForegroundColor Cyan
$resZip = Join-Path $out "res.zip"
& aapt2.exe compile --dir (Join-Path $root "res") -o $resZip
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile упал" }
$baseApk = Join-Path $out "base.apk"
& aapt2.exe link -o $baseApk -I $ANDROID_JAR --manifest (Join-Path $root "AndroidManifest.xml") `
    -A (Join-Path $out "assets") --min-sdk-version 24 --target-sdk-version 34 `
    --version-code 7 --version-name 2.1 $resZip
if ($LASTEXITCODE -ne 0) { throw "aapt2 link упал" }

Write-Host "6/7 Добавляю classes.dex, zipalign..." -ForegroundColor Cyan
$unsigned = Join-Path $out "unsigned.apk"
$py = @"
import shutil, zipfile, sys
shutil.copy(r'$baseApk', r'$unsigned')
with zipfile.ZipFile(r'$unsigned', 'a', zipfile.ZIP_DEFLATED) as z:
    z.write(r'$(Join-Path $dexDir "classes.dex")', 'classes.dex')
"@
$py | Out-File (Join-Path $out "add-dex.py") -Encoding UTF8
& py -3 (Join-Path $out "add-dex.py")
if ($LASTEXITCODE -ne 0) { throw "не удалось добавить dex" }

$aligned = Join-Path $out "aligned.apk"
& zipalign.exe -f -p 4 $unsigned $aligned
if ($LASTEXITCODE -ne 0) { throw "zipalign упал" }

Write-Host "7/7 Подпись..." -ForegroundColor Cyan
$ks = Join-Path $root "volna.jks"
if (-not (Test-Path $ks)) {
    & keytool -genkeypair -v -keystore $ks -alias volna -keyalg RSA -keysize 2048 `
        -validity 10000 -storepass volna123 -keypass volna123 `
        -dname "CN=Volna, O=Volna, C=RU" | Out-Null
}
$apkName = if ($Cloud) { "Volna-cloud.apk" } else { "Volna.apk" }
$final = Join-Path $dist $apkName
& apksigner.bat sign --ks $ks --ks-pass pass:volna123 --key-pass pass:volna123 `
    --out $final $aligned
if ($LASTEXITCODE -ne 0) { throw "apksigner sign упал" }
& apksigner.bat verify --verbose $final | Select-Object -First 6

Write-Host ""
Write-Host "Готово: $final" -ForegroundColor Green
Write-Host ("Размер: {0:N1} МБ" -f ((Get-Item $final).Length / 1MB))

# копия в корень проекта — так APK видно сразу в репозитории на GitHub
Copy-Item $final (Join-Path (Split-Path $root -Parent) $apkName) -Force
Write-Host "Копия: $(Join-Path (Split-Path $root -Parent) $apkName)"
