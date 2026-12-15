@echo off
setlocal
cd /d "%~dp0"
echo Pulse - Install or update enhanced monitoring
echo.
echo The LAN dashboard runs as LocalService. Use a trusted private network.
echo A separate read-only hardware service runs locally as LocalSystem.
echo It reads supported CPU, board, fan, GPU, memory and storage sensors.
echo This service keeps its Windows name PulseCpuSensors and opens no port.
echo.
echo Setup installs the signed PawnIO 2.2.0 driver only if PawnIO is missing.
echo Updates briefly restart Pulse and keep your history, port, allowed
echo network and firewall settings. Setup never restarts Windows.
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
 echo Setup did not finish. Check the package, administrator access and TCP port.
 echo Run Pulse-Service.ps1 -Action Install -CpuService from an administrator PowerShell for details.
 pause
 exit /b 1
)
echo Enhanced monitoring is running. Allow a few samples for sensor readings.
powershell.exe -NoProfile -Command "$bin=Get-ItemPropertyValue -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Services\PulseMonitor' -Name ImagePath -ErrorAction SilentlyContinue; if($bin -match '-listen\s+[0-9.]+:([0-9]+)'){Write-Host ('Dashboard  http://127.0.0.1:'+$Matches[1]+'/')}else{Write-Host 'Open the dashboard on its configured port.'}"
pause
exit /b 0
