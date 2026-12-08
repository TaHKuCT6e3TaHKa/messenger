# Start backend + Cloudflare quick tunnel for the messenger.
#
# Usage (PowerShell as Administrator):
#   .\deploy\start-cloudflare.cmd
#
# The script:
#   1) starts backend if /api/health is not responding;
#   2) starts `cloudflared tunnel --url http://localhost:3000`;
#   3) waits for the public https://<random>.trycloudflare.com URL;
#   4) prints it and keeps cloudflared running in the background.
#
# Note: quick tunnel URL changes on every restart. For a stable URL use a
# named tunnel with your own domain (see DEPLOY.md).

param(
  [int]$Port = 3000,
  [switch]$CheckOnly,
  # auto — как решит cloudflared, http2 — надёжнее при блокировке UDP/QUIC
  [ValidateSet('auto', 'http2', 'quic')]
  [string]$Protocol = 'http2'
)

$ErrorActionPreference = 'Stop'

function Find-Cloudflared {
  $cmd = Get-Command cloudflared -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }

  $candidates = @(
    'C:\Program Files\cloudflared\cloudflared.exe',
    'C:\Program Files (x86)\cloudflared\cloudflared.exe',
    (Join-Path $env:LOCALAPPDATA 'cloudflared\cloudflared.exe')
  )
  foreach ($path in $candidates) {
    if (Test-Path $path) { return $path }
  }
  throw 'cloudflared not found. Install it: winget install --id Cloudflare.cloudflared -e'
}

function Test-Health {
  try {
    $response = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/api/health" -UseBasicParsing -TimeoutSec 3
    return $response.StatusCode -eq 200
  } catch {
    return $false
  }
}

$cloudflared = Find-Cloudflared
Write-Host "cloudflared: $cloudflared"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw 'Node.js not found. Install Node 22 LTS.'
}
Write-Host "Node: $(node -v)"

if ($CheckOnly) {
  Write-Host 'Prerequisites OK.'
  return
}

$backend = Join-Path (Split-Path -Parent $PSScriptRoot) 'backend'

if (-not (Test-Health)) {
  Write-Host 'Starting backend in a minimized window...'
  Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', 'npm start' -WorkingDirectory $backend -WindowStyle Minimized

  $ready = $false
  for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep -Seconds 1
    if (Test-Health) { $ready = $true; break }
  }
  if (-not $ready) {
    throw 'Backend did not answer /api/health within 40s. Check .env and the backend window.'
  }
}

Write-Host 'Backend is up (/api/health OK).'

# Останавливаем предыдущий cloudflared этого скрипта, если он ещё жив.
Get-Process cloudflared -ErrorAction SilentlyContinue | ForEach-Object {
  Write-Host "Stopping previous cloudflared (PID $($_.Id))..."
  Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue
}

$logFile = Join-Path $env:TEMP 'messenger-cloudflared.log'
if (Test-Path $logFile) { Remove-Item $logFile -Force }

Write-Host "Starting Cloudflare quick tunnel (protocol=$Protocol, IPv4)..."
$arguments = @('tunnel', '--url', "http://localhost:$Port", '--edge-ip-version', '4')
if ($Protocol -ne 'auto') { $arguments += @('--protocol', $Protocol) }

Start-Process -FilePath $cloudflared `
  -ArgumentList $arguments `
  -RedirectStandardError $logFile `
  -RedirectStandardOutput (Join-Path $env:TEMP 'messenger-cloudflared.out.log') `
  -WindowStyle Hidden

$url = $null
$registered = $false
for ($i = 0; $i -lt 60; $i++) {
  Start-Sleep -Seconds 1
  if (Test-Path $logFile) {
    $content = Get-Content -LiteralPath $logFile -Raw -ErrorAction SilentlyContinue
    if ($content) {
      if ($content -match 'https://[a-z0-9-]+\.trycloudflare\.com') { $url = $Matches[0] }
      if ($content -match 'Registered tunnel connection') { $registered = $true }
      if ($url -and $registered) { break }
    }
  }
}

if (-not $url) {
  Write-Host ''
  Write-Host '--- cloudflared log ---'
  if (Test-Path $logFile) { Get-Content -LiteralPath $logFile -Tail 40 }
  throw 'Public URL not found in cloudflared output. See log above.'
}

if (-not $registered) {
  Write-Host ''
  Write-Host '--- cloudflared log ---'
  if (Test-Path $logFile) { Get-Content -LiteralPath $logFile -Tail 40 }
  throw 'Tunnel did not register (no "Registered tunnel connection"). Common cause: QUIC/UDP is blocked — retry with -Protocol http2 (default) or another network.'
}

Write-Host ''
Write-Host "Public API URL: https://$url"
Write-Host "app/.env line:  EXPO_PUBLIC_API_URL=https://$url"
Write-Host ''
Write-Host 'cloudflared keeps running in background. To stop it:'
Write-Host '  Get-Process cloudflared | Stop-Process -Force'
Write-Host ''
Write-Host 'Check from mobile data:'
Write-Host "  https://$url/api/health"
