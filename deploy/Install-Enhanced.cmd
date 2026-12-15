@echo off
setlocal
cd /d "%~dp0"
echo Pulse - Enhanced Windows service installation
echo.
echo This installs the LAN dashboard and a separate local CPU sensor service.
echo If missing, it installs the signed official PawnIO 2.2.0 kernel driver.
echo The dashboard uses LocalService. Only CPU sensing uses LocalSystem.
echo Use only on a trusted private network. No automatic restart.
echo.
choice /C YN /N /M "Continue with the enhanced installation? [Y/N] "
if errorlevel 2 exit /b 1
if not errorlevel 1 exit /b 1
set "PULSE_SCRIPT=%~dp0Pulse-Service.ps1"
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; $cmd='-NoProfile -ExecutionPolicy RemoteSigned -File '+[char]34+$env:PULSE_SCRIPT+[char]34+' -Action Install -CpuService'; $r=Start-Process powershell.exe -Verb RunAs -ArgumentList $cmd -WindowStyle Hidden -PassThru -Wait; exit $r.ExitCode"
set "INSTALL_EXIT=%ERRORLEVEL%"
if "%INSTALL_EXIT%"=="3010" (
 echo PawnIO requires a restart. Restart Windows when ready and run this installer again.
 pause
 exit /b 3010
)
if not "%INSTALL_EXIT%"=="0" (
 echo Installation failed. Check the package, administrator access and TCP port.
 echo Run Pulse-Service.ps1 -Action Install -CpuService from an administrator PowerShell for details.
 pause
 exit /b 1
)
echo Pulse enhanced services installed.
echo Open the dashboard using your service port. Default: http://127.0.0.1:9610/
pause
