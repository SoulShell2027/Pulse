param([Parameter(Mandatory=$true)][string]$Label, [switch]$Enhanced)
$ErrorActionPreference='Stop'
$dist=Join-Path (Split-Path -Parent $PSScriptRoot) 'dist'
$dir=Join-Path $dist $Label
# Keep the script ASCII-readable in Windows PowerShell 5.1.
$guide=[regex]::Unescape('\u4f7f\u7528\u8bf4\u660e.html')
$files=@('Pulse.exe','PulseTray.exe','Install.cmd','Uninstall.cmd','Stop-Preview.cmd','Start-Enhanced.cmd','sensors','Pulse-Service.ps1','README.txt',$guide,'SHA256SUMS.txt') | ForEach-Object {Join-Path $dir $_}
$manifest=Get-Content -Encoding UTF8 -LiteralPath (Join-Path $dir 'SHA256SUMS.txt')
$expected=@($manifest | Where-Object {$_ -match '^[a-f0-9]{64}  sensors/[^/]+$'} | ForEach-Object {$_.Substring(74)})
$actual=@((Get-ChildItem -LiteralPath (Join-Path $dir 'sensors') -Force).Name)
if(!$expected.Count -or (Compare-Object $actual $expected)){throw 'Unexpected files in sensor directory.'}
function New-PulseArchive([string[]]$Paths,[string]$Name) {
    # A newly linked executable may be held briefly by another reader.
    for($attempt=1;$attempt -le 4;$attempt++){
        try{
            Compress-Archive -LiteralPath $Paths -DestinationPath (Join-Path $dist $Name) -CompressionLevel Optimal -Force -ErrorAction Stop
            return
        }catch{
            if($attempt -eq 4 -or $_.Exception -isnot [IO.IOException]){throw}
            Start-Sleep -Milliseconds (500*$attempt)
        }
    }
}
New-PulseArchive $files ($Label+'.zip')

if(!$Enhanced){return}
# The signed installer remains separate from the monitor and CLR sensor files.
$root=Split-Path -Parent $PSScriptRoot
$cache=Join-Path $root 'output\lhm'
$setup=Join-Path $cache 'PawnIO_setup.exe'
$sha='1F519A22E47187F70A1379A48CA604981C4FCF694F4E65B734AAA74A9FBA3032'
if(!(Test-Path -LiteralPath $setup)){
    [IO.Directory]::CreateDirectory($cache) | Out-Null
    Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/namazso/PawnIO.Setup/releases/download/2.2.0/PawnIO_setup.exe' -OutFile $setup -TimeoutSec 90
}
if((Get-FileHash -LiteralPath $setup).Hash -ne $sha){throw 'Unexpected PawnIO 2.2.0 installer. Check output\lhm\PawnIO_setup.exe.'}
$sig=Get-AuthenticodeSignature -LiteralPath $setup
if($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Thumbprint -ne 'F380DCC9F706E2756A5047B832FFE719E1BC35F5'){throw 'Invalid PawnIO signature.'}

$extras=Join-Path $root 'output\enhanced-package'
$drivers=Join-Path $extras 'drivers'
[IO.Directory]::CreateDirectory($drivers) | Out-Null
$cmd=Join-Path $extras 'Install-Enhanced.cmd'
[IO.File]::WriteAllText($cmd,([IO.File]::ReadAllText((Join-Path $root 'deploy\Install-Enhanced.cmd')) -replace '\r?\n',"`r`n"),[Text.Encoding]::ASCII)
Copy-Item -LiteralPath $setup -Destination $drivers -Force
Copy-Item -LiteralPath (Join-Path $root 'deploy\PawnIO-NOTICE.txt') -Destination (Join-Path $drivers 'NOTICE.txt') -Force
if((Get-FileHash -LiteralPath (Join-Path $drivers 'PawnIO_setup.exe')).Hash -ne $sha){throw 'Unexpected installer copy.'}
if(Compare-Object @('PawnIO_setup.exe','NOTICE.txt') @((Get-ChildItem -LiteralPath $drivers -Force).Name)){throw 'Unexpected driver files.'}
$extraList=Join-Path $extras 'SHA256-ENHANCED.txt'
$hashes=foreach($name in 'Install-Enhanced.cmd','drivers/PawnIO_setup.exe','drivers/NOTICE.txt'){
    (Get-FileHash -LiteralPath (Join-Path $extras $name)).Hash.ToLowerInvariant()+'  '+$name
}
Set-Content -LiteralPath $extraList -Encoding ASCII -Value $hashes
New-PulseArchive ($files+@($cmd,$drivers,$extraList)) ($Label+'-enhanced.zip')
