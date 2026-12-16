@echo off
setlocal
cd /d "%~dp0"
set "PULSE_SCRIPT=%~dp0Pulse-Service.ps1"
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; $cmd='-NoProfile -ExecutionPolicy RemoteSigned -File '+[char]34+$env:PULSE_SCRIPT+[char]34+' -Action Install'; $r=Start-Process powershell.exe -Verb RunAs -ArgumentList $cmd -WindowStyle Hidden -PassThru -Wait; exit $r.ExitCode"
if errorlevel 1 (
 echo Pulse Install failed. Check the package, administrator access, history folder and configured port.
 echo Run Pulse-Service.ps1 -Action Install from an administrator PowerShell for details.
 pause
 exit /b 1
)
echo Pulse Install completed.
powershell.exe -NoProfile -Command "$bin=Get-ItemPropertyValue -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Services\PulseMonitor' -Name ImagePath -ErrorAction SilentlyContinue; if($bin -match '(?<!\S)-listen\s+[0-9.]+:([0-9]+)(?=\s|$)'){$url='http://127.0.0.1:'+$Matches[1]+'/'; Write-Host ('Dashboard  '+$url); Start-Process $url}else{Write-Host 'Open the dashboard on its configured port.'}"
pause
