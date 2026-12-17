@echo off
setlocal
set "PULSE_PREVIEW=%~dp0Pulse.exe"
powershell.exe -NoProfile -Command "if(Get-NetTCPConnection -State Listen -LocalPort 9610 -ErrorAction SilentlyContinue){Write-Host 'Pulse or another application is already running. Stop the preview first.'; exit 1}; Start-Process -FilePath $env:PULSE_PREVIEW -ArgumentList '-sensor-admin -listen 127.0.0.1:9610' -WindowStyle Hidden"
if errorlevel 1 pause
