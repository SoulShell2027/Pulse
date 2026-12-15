param([Parameter(Mandatory=$true)][string]$Label)
$ErrorActionPreference='Stop'
$dist=Join-Path (Split-Path -Parent $PSScriptRoot) 'dist'
$dir=Join-Path $dist $Label
$files=@('Pulse.exe','Install.cmd','Uninstall.cmd','Stop-Preview.cmd','Start-Enhanced.cmd','sensors','Pulse-Service.ps1','README.txt','SHA256SUMS.txt') | ForEach-Object {Join-Path $dir $_}
$manifest=Get-Content -LiteralPath (Join-Path $dir 'SHA256SUMS.txt')
$expected=@($manifest | Where-Object {$_ -match '^[a-f0-9]{64}  sensors/[^/]+$'} | ForEach-Object {$_.Substring(74)})
$actual=@((Get-ChildItem -LiteralPath (Join-Path $dir 'sensors') -Force).Name)
if(!$expected.Count -or (Compare-Object $actual $expected)){throw 'Unexpected files in sensor directory.'}
Compress-Archive -LiteralPath $files -DestinationPath (Join-Path $dist ($Label+'.zip')) -CompressionLevel Optimal -Force
