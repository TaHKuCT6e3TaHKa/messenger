# Start the messenger backend on this laptop and publish it via Tailscale Funnel.
#
# Usage (PowerShell as Administrator):
#   .\deploy\start-laptop.ps1
#   .\deploy\start-laptop.ps1 -CheckOnly     # only validate prerequisites
#
# What it does:
#   1) checks Node.js and Tailscale;
#   2) starts backend if /api/health is not responding;
#   3) waits for health;
#   4) publishes the port with `tailscale funnel --bg`;
#   5) prints the public API URL.

param(
  [int]$Port = 3000,
  [switch]$CheckOnly
)

$ErrorActionPreference = 'Stop'

function Find-Tailscale {
  $cmd = Get-Command tailscale -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  $default = 'C:\Program Files\Tailscale\tailscale.exe'
  if (Test-Path $default) { return $default }
  throw 'Tailscale not found. Install it: winget install tailscale.tailscale'
}

function Test-Health {
  try {
    $response = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/api/health" -UseBasicParsing -TimeoutSec 3
    return $response.StatusCode -eq 200
  } catch {
    return $false
  }
}

$tailscale = Find-Tailscale
Write-Host "Tailscale: $tailscale"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw 'Node.js not found. Install Node 22 LTS.'
}
Write-Host "Node: $(node -v)"

if ($CheckOnly) {
  Write-Host 'Prerequisites OK.'
  return
}

$isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator
)
if (-not $isAdmin) {
  Write-Warning 'Funnel needs Administrator rights. Restart PowerShell as Administrator.'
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

$funnelStatus = (& $tailscale funnel status 2>&1 | Out-String)
if ($funnelStatus -notmatch 'proxy') {
  Write-Host 'Publishing via Tailscale Funnel...'
  & $tailscale funnel --bg $Port | Out-Host
  $funnelStatus = (& $tailscale funnel status 2>&1 | Out-String)
}

Write-Host ''
Write-Host '--- Current publication ---'
Write-Host $funnelStatus

if ($funnelStatus -match 'https://([^\s/]+)') {
  $hostName = $Matches[1]
  Write-Host ''
  Write-Host "API URL:        https://$hostName"
  Write-Host "app/.env line:  EXPO_PUBLIC_API_URL=https://$hostName"
  Write-Host ''
  Write-Host 'Check from mobile data:'
  Write-Host "  https://$hostName/api/health"
} else {
  Write-Warning 'Funnel URL not detected. Run: tailscale funnel status'
}
