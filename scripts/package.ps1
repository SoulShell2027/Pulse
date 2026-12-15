param([Parameter(Mandatory=$true)][string]$Label)
$ErrorActionPreference='Stop'
$dist=Join-Path (Split-Path -Parent $PSScriptRoot) 'dist'
$dir=Join-Path $dist $Label
# Keep the script ASCII-readable in Windows PowerShell 5.1.
$guide=[regex]::Unescape('\u4f7f\u7528\u8bf4\u660e.html')
$files=@('Pulse.exe','Install.cmd','Uninstall.cmd','Stop-Preview.cmd','Start-Enhanced.cmd','sensors','Pulse-Service.ps1','README.txt',$guide,'SHA256SUMS.txt') | ForEach-Object {Join-Path $dir $_}
$manifest=Get-Content -Encoding UTF8 -LiteralPath (Join-Path $dir 'SHA256SUMS.txt')
$expected=@($manifest | Where-Object {$_ -match '^[a-f0-9]{64}  sensors/[^/]+$'} | ForEach-Object {$_.Substring(74)})
$actual=@((Get-ChildItem -LiteralPath (Join-Path $dir 'sensors') -Force).Name)
if(!$expected.Count -or (Compare-Object $actual $expected)){throw 'Unexpected files in sensor directory.'}
Compress-Archive -LiteralPath $files -DestinationPath (Join-Path $dist ($Label+'.zip')) -CompressionLevel Optimal -Force
