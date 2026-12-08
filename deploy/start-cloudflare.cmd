@echo off
rem Wrapper for start-cloudflare.ps1 (avoids execution policy errors).
rem Usage: deploy\start-cloudflare.cmd   (run as Administrator)
setlocal
set SCRIPT=%~dp0start-cloudflare.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT%" %*
endlocal
