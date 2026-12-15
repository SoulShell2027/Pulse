param([Parameter(Mandatory=$true)][string]$Label)
$ErrorActionPreference='Stop'
$dist=Join-Path (Split-Path -Parent $PSScriptRoot) 'dist'
$dir=Join-Path $dist $Label
$files=@('Pulse.exe','Install.cmd','Uninstall.cmd','Stop-Preview.cmd','Pulse-Service.ps1','README.txt','SHA256SUMS.txt') | ForEach-Object {Join-Path $dir $_}
Compress-Archive -LiteralPath $files -DestinationPath (Join-Path $dist ($Label+'.zip')) -CompressionLevel Optimal -Force
