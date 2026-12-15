@echo off
setlocal
cd /d "%~dp0"
set "PULSE_SCRIPT=%~dp0Pulse-Service.ps1"
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; $cmd='-NoProfile -ExecutionPolicy RemoteSigned -File '+[char]34+$env:PULSE_SCRIPT+[char]34+' -Action Uninstall'; $r=Start-Process powershell.exe -Verb RunAs -ArgumentList $cmd -WindowStyle Hidden -PassThru -Wait; exit $r.ExitCode"
if errorlevel 1 (
 echo Pulse Uninstall failed. Check the package, administrator access and TCP 9610.
 echo Run Pulse-Service.ps1 -Action Uninstall from an administrator PowerShell for details.
 pause
 exit /b 1
)
echo Pulse Uninstall completed.
echo History was preserved.
pause
