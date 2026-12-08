$ErrorActionPreference = 'Continue'

$src = 'C:\Users\pavel\Documents\messenger\app'
$dst = 'C:\m\app'
$sdk = 'C:\Users\pavel\AndroidBuild\sdk'
$jdkHome = (Get-ChildItem 'C:\Users\pavel\AndroidBuild\jdk' -Directory | Select-Object -First 1).FullName

Write-Host '== copy project to short path =='
New-Item -ItemType Directory -Force 'C:\m' | Out-Null
robocopy $src $dst /E /MT:8 /NFL /NDL /NJH /NJS /R:1 /W:1 | Out-Null
Write-Host ("robocopy exit=" + $LASTEXITCODE)

Write-Host '== clean native caches from old paths =='
Remove-Item (Join-Path $dst 'android\app\build') -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $dst 'android\build') -Recurse -Force -ErrorAction SilentlyContinue
Get-ChildItem (Join-Path $dst 'node_modules') -Directory -ErrorAction SilentlyContinue | ForEach-Object {
  $cxx = Join-Path $_.FullName 'android\.cxx'
  if (Test-Path $cxx) { Remove-Item $cxx -Recurse -Force -ErrorAction SilentlyContinue }
}

Write-Host '== env =='
$env:JAVA_HOME = $jdkHome
$env:ANDROID_HOME = $sdk
$env:ANDROID_SDK_ROOT = $sdk
$env:PATH = "$jdkHome\bin;$sdk\platform-tools;$env:PATH"
"sdk.dir=" + ($sdk -replace '\\', '\\') | Set-Content (Join-Path $dst 'android\local.properties') -Encoding ascii

Write-Host ('longest cxx candidate path length: ' + ($dst + '\node_modules\react-native-worklets\android\.cxx\RelWithDebInfo\x\arm64-v8a\CMakeFiles\worklets.dir\C_\m\app\node_modules\react-native-worklets\Common\cpp\worklets\SharedItems\Serializable').Length)

Write-Host '== gradle assembleRelease =='
Set-Location (Join-Path $dst 'android')
& .\gradlew.bat assembleRelease --no-daemon 2>&1
Write-Host ("GRADLE_EXIT=" + $LASTEXITCODE)

Write-Host '== apk =='
Get-ChildItem (Join-Path $dst 'android\app\build\outputs\apk') -Recurse -Filter *.apk -ErrorAction SilentlyContinue |
  ForEach-Object { Write-Host ($_.FullName + '  ' + [math]::Round($_.Length / 1MB, 1) + ' MB') }
