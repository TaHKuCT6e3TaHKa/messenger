$ErrorActionPreference = 'Continue'

$root   = 'C:\Users\pavel\AndroidBuild'
$appDir = 'C:\Users\pavel\Documents\messenger\app'
$sdk    = Join-Path $root 'sdk'
$jdkHome = (Get-ChildItem (Join-Path $root 'jdk') -Directory | Select-Object -First 1).FullName

$env:JAVA_HOME = $jdkHome
$env:ANDROID_HOME = $sdk
$env:ANDROID_SDK_ROOT = $sdk
$env:PATH = "$jdkHome\bin;$sdk\platform-tools;$env:PATH"

Write-Host ("JAVA_HOME=" + $jdkHome)

# Pre-accept licenses so sdkmanager/gradle never wait for input.
$licDir = Join-Path $sdk 'licenses'
New-Item -ItemType Directory -Force $licDir | Out-Null
@(
  '24333f8a63b6825ea9c5514f83c2829b004d1fee',
  '8933bad161af4178b1185d1a37fbf41ea5269c55',
  'd56f5187479451eabf01fb78af6dfcb131a6481e'
) | Set-Content (Join-Path $licDir 'android-sdk-license') -Encoding ascii
'84831b9409646a918e30573bab4c9c91346d8abd' | Set-Content (Join-Path $licDir 'android-sdk-preview-license') -Encoding ascii

$sdkmanager = Join-Path $sdk 'cmdline-tools\latest\bin\sdkmanager.bat'

Write-Host '== install packages =='
& $sdkmanager "--sdk_root=$sdk" 'platform-tools' 'platforms;android-36' 'build-tools;36.0.0' 2>&1
Write-Host ("SDK_EXIT=" + $LASTEXITCODE)

Write-Host '== licenses =='
$yes = (1..60 | ForEach-Object { 'y' }) -join "`n"
$yes | & $sdkmanager "--sdk_root=$sdk" --licenses 2>&1 | Select-Object -Last 5
Write-Host ("LIC_EXIT=" + $LASTEXITCODE)

Write-Host '== local.properties =='
"sdk.dir=" + ($sdk -replace '\\', '\\') | Set-Content (Join-Path $appDir 'android\local.properties') -Encoding ascii

Write-Host '== gradle assembleRelease =='
Set-Location (Join-Path $appDir 'android')
& .\gradlew.bat assembleRelease --no-daemon 2>&1
Write-Host ("GRADLE_EXIT=" + $LASTEXITCODE)

Write-Host '== apk =='
Get-ChildItem (Join-Path $appDir 'android\app\build\outputs\apk') -Recurse -Filter *.apk -ErrorAction SilentlyContinue |
  ForEach-Object { Write-Host ($_.FullName + '  ' + [math]::Round($_.Length / 1MB, 1) + ' MB') }
