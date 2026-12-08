$ErrorActionPreference = 'Continue'

$root   = 'C:\m\app'
$sdk    = 'C:\Users\pavel\AndroidBuild\sdk'
$jdkHome = (Get-ChildItem 'C:\Users\pavel\AndroidBuild\jdk' -Directory | Select-Object -First 1).FullName

Write-Host '== long paths registry =='
try {
  $v = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem' -Name LongPathsEnabled -ErrorAction Stop).LongPathsEnabled
  Write-Host "LongPathsEnabled=$v"
} catch {
  Write-Host "cannot read: $($_.Exception.Message)"
}

$env:JAVA_HOME = $jdkHome
$env:ANDROID_HOME = $sdk
$env:ANDROID_SDK_ROOT = $sdk
$env:PATH = "$jdkHome\bin;$sdk\platform-tools;$env:PATH"

Write-Host '== clean native dirs =='
Remove-Item (Join-Path $root 'android\app\.cxx') -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $root 'android\app\build') -Recurse -Force -ErrorAction SilentlyContinue

Set-Location (Join-Path $root 'android')

Write-Host '== gradle assembleRelease (arm64-v8a only) =='
& .\gradlew.bat assembleRelease --no-daemon "-PreactNativeArchitectures=arm64-v8a" 2>&1
Write-Host ("GRADLE_EXIT=" + $LASTEXITCODE)

Write-Host '== apk =='
Get-ChildItem (Join-Path $root 'android\app\build\outputs\apk') -Recurse -Filter *.apk -ErrorAction SilentlyContinue |
  ForEach-Object { Write-Host ($_.FullName + '  ' + [math]::Round($_.Length / 1MB, 1) + ' MB') }
