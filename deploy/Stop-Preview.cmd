@echo off
setlocal
set "PULSE_PREVIEW=%~dp0Pulse.exe"
powershell.exe -NoProfile -Command "Get-Process -Name Pulse -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $env:PULSE_PREVIEW } | Stop-Process"
