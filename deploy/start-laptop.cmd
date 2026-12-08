@echo off
rem Wrapper for start-laptop.ps1: avoids execution policy errors on unsigned scripts.
rem Usage: deploy\start-laptop.cmd   (run as Administrator)
setlocal
set SCRIPT=%~dp0start-laptop.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT%" %*
endlocal
