$ErrorActionPreference = 'Stop'

$root     = 'C:\Users\pavel\AndroidBuild'
$appDir   = 'C:\Users\pavel\Documents\messenger\app'
$sdk      = Join-Path $root 'sdk'
$jdkZip   = Join-Path $root 'jdk17.zip'
$toolsZip = Join-Path $root 'cmdline-tools.zip'

New-Item -ItemType Directory -Force $root | Out-Null

Write-Host '== download JDK 17 =='
if (-not (Test-Path $jdkZip)) {
  curl.exe -L --retry 3 --retry-delay 2 -o $jdkZip 'https://api.adoptium.net/v3/binary/latest/17/ga/windows/x64/jdk/hotspot/normal/eclipse'
}
Write-Host ("jdk zip bytes: " + (Get-Item $jdkZip).Length)

Write-Host '== download Android cmdline-tools =='
if (-not (Test-Path $toolsZip)) {
  curl.exe -L --retry 3 --retry-delay 2 -o $toolsZip 'https://dl.google.com/android/repository/commandlinetools-win-13114758_latest.zip'
}
Write-Host ("tools zip bytes: " + (Get-Item $toolsZip).Length)

Write-Host '== extract JDK =='
$jdkRoot = Join-Path $root 'jdk'
if (-not (Test-Path $jdkRoot)) { New-Item -ItemType Directory $jdkRoot | Out-Null }
if (-not (Get-ChildItem $jdkRoot -Directory -ErrorAction SilentlyContinue)) {
  tar -xf $jdkZip -C $jdkRoot
}
$jdkHome = (Get-ChildItem $jdkRoot -Directory | Select-Object -First 1).FullName
Write-Host ("JAVA_HOME=" + $jdkHome)

Write-Host '== extract cmdline-tools =='
$tmpTools = Join-Path $root 'tmp-tools'
if (-not (Test-Path (Join-Path $sdk 'cmdline-tools\latest\bin\sdkmanager.bat'))) {
  if (Test-Path $tmpTools) { Remove-Item $tmpTools -Recurse -Force }
  New-Item -ItemType Directory $tmpTools | Out-Null
  tar -xf $toolsZip -C $tmpTools
  New-Item -ItemType Directory -Force (Join-Path $sdk 'cmdline-tools') | Out-Null
  Move-Item (Join-Path $tmpTools 'cmdline-tools') (Join-Path $sdk 'cmdline-tools\latest') -Force
}

$env:JAVA_HOME = $jdkHome
$env:ANDROID_HOME = $sdk
$env:ANDROID_SDK_ROOT = $sdk
$env:PATH = "$jdkHome\bin;$sdk\platform-tools;$env:PATH"

Write-Host '== java -version =='
& (Join-Path $jdkHome 'bin\java.exe') -version 2>&1

$sdkmanager = Join-Path $sdk 'cmdline-tools\latest\bin\sdkmanager.bat'

Write-Host '== install SDK packages =='
& $sdkmanager "--sdk_root=$sdk" 'platform-tools' 'platforms;android-36' 'build-tools;36.0.0' 2>&1

Write-Host '== accept licenses =='
$yes = (1..40 | ForEach-Object { 'y' }) -join "`n"
$yes | & $sdkmanager "--sdk_root=$sdk" --licenses 2>&1

Write-Host '== local.properties =='
$sdkEscaped = $sdk -replace '\\', '\\'
"sdk.dir=$sdkEscaped" | Set-Content (Join-Path $appDir 'android\local.properties') -Encoding ascii
Get-Content (Join-Path $appDir 'android\local.properties')

Write-Host '== gradle assembleRelease =='
Set-Location (Join-Path $appDir 'android')
& .\gradlew.bat assembleRelease --no-daemon 2>&1
Write-Host ("GRADLE_EXIT=" + $LASTEXITCODE)

Write-Host '== apk =='
Get-ChildItem (Join-Path $appDir 'android\app\build\outputs\apk') -Recurse -Filter *.apk -ErrorAction SilentlyContinue |
  ForEach-Object { Write-Host ($_.FullName + '  ' + [math]::Round($_.Length / 1MB, 1) + ' MB') }
