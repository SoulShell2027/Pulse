#Requires -RunAsAdministrator
[CmdletBinding()]
param(
    [ValidateSet('Install','Uninstall')][string]$Action='Install',
    [ValidateRange(1024,65535)][int]$Port=9610,
    [string]$LanCIDR='',
    [switch]$NoFirewallRule
)
$ErrorActionPreference='Stop'
$service='PulseMonitor'
$destination=Join-Path $env:ProgramFiles $service
$exe=Join-Path $destination 'Pulse.exe'
$history=Join-Path $env:ProgramData 'PulseMonitor\history'
$ruleName='PulseMonitor-LAN-ReadOnly'
$source=Join-Path $PSScriptRoot 'Pulse.exe'
function Invoke-PulseControl {
    & "$env:SystemRoot\System32\sc.exe" @args | Out-Host
    if($LASTEXITCODE -ne 0){throw "Service manager error $LASTEXITCODE"}
}
function Confirm-PulsePath([string]$Path) {
    if(Test-Path -LiteralPath $Path){
        $item=Get-Item -LiteralPath $Path -Force
        if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw "Refusing to use a linked installation path: $Path"}
    }
}
function Get-PulseNetwork {
    $addresses=Get-NetIPAddress -AddressFamily IPv4 -AddressState Preferred |
        Where-Object {$_.IPAddress -match '^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)' -and $_.PrefixLength -le 30}
    $physical=@((Get-NetAdapter -Physical | Where-Object Status -eq 'Up').ifIndex)
    $a=$addresses | Where-Object {$_.InterfaceIndex -in $physical} | Sort-Object InterfaceIndex | Select-Object -First 1
    if(!$a){throw 'No active private IPv4 adapter. Specify -LanCIDR, for example 192.168.0.0/24.'}
    $ip=([ipaddress]$a.IPAddress).GetAddressBytes()
    $prefix=[Math]::Max(24,[int]$a.PrefixLength)
    $ip[3]=$ip[3] -band (256-(1 -shl (32-$prefix)))
    return ($ip -join '.')+'/'+$prefix
}
function Wait-PulseHealthy {
    for($i=0;$i -lt 25;$i++){
        try {
            $client=New-Object Net.WebClient
            $client.Proxy=$null
            $status=$client.DownloadString("http://127.0.0.1:$Port/api/health") | ConvertFrom-Json
            if ($status.app -eq 'pulse'){return}
        }catch{Start-Sleep -Milliseconds 600}
        finally{if($client){$client.Dispose()}}
    }
    throw "Pulse did not respond. See $history\last-error.log"
}
foreach($path in @($destination,$exe,(Join-Path $env:ProgramData $service),$history)){Confirm-PulsePath $path}
$old=Get-CimInstance Win32_Service -Filter "Name='$service'"
if($old -and !$old.PathName.StartsWith(('"'+$exe+'" -service '),[StringComparison]::OrdinalIgnoreCase)){throw 'Another application owns the service name.'}
if($Action -eq 'Uninstall'){
    if(!$old){Write-Host 'Service not installed.';return}
    Stop-Service -Name $service -ErrorAction Stop
    Invoke-PulseControl delete $service
    $rule=Get-NetFirewallRule -Name $ruleName -ErrorAction SilentlyContinue
    if($rule){Remove-NetFirewallRule -Name $ruleName}
    if(Test-Path -LiteralPath $exe){Remove-Item -LiteralPath $exe}
    if((Test-Path -LiteralPath $destination) -and @(Get-ChildItem -LiteralPath $destination -Force).Count -eq 0){Remove-Item -LiteralPath $destination}
    Write-Host "Removed Pulse. Existing history is preserved in $history."
    return
}
if(!$LanCIDR){$LanCIDR=Get-PulseNetwork}
if($LanCIDR -notmatch '^(192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})/(1[6-9]|2\d|3[0-2])$'){throw 'Use a private IPv4 CIDR from /16 to /32.'}
$null=[ipaddress]($LanCIDR.Split('/')[0])
$hashLine=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'SHA256SUMS.txt') | Where-Object {$_ -match '^[a-f0-9]{64}  Pulse\.exe$'}
if(!$hashLine -or (Get-FileHash -LiteralPath $source).Hash -ne $hashLine.Substring(0,64)){throw 'Package checksum failed.'}
if(!$old -and (Test-Path -LiteralPath $exe)){throw "An unmanaged program exists at $exe"}
$busy=Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Where-Object {!$old -or $_.OwningProcess -ne $old.ProcessId}
if($busy){throw "Port $Port already in use. Stop the portable preview or select another port."}
$bin='"'+$exe+'" -service -listen 0.0.0.0:'+$Port+' -allow '+$LanCIDR
$previous=Join-Path $destination 'Pulse.previous.exe'
$created=$false
$backed=$false
if(Test-Path -LiteralPath $previous){throw "An earlier rollback copy exists. Please inspect $previous."}
[IO.Directory]::CreateDirectory($destination) | Out-Null
[IO.Directory]::CreateDirectory($history) | Out-Null
try {
    if($old){
        Stop-Service -Name $service
        Copy-Item -LiteralPath $exe -Destination $previous
        $backed=$true
    }
    Copy-Item -LiteralPath $source -Destination $exe -Force
    if((Get-FileHash -LiteralPath $exe).Hash -ne $hashLine.Substring(0,64)){throw 'Installed file differs from package.'}
    if(!$old){
        New-Service -Name $service -BinaryPathName $bin -DisplayName 'Pulse Compute Monitor' -Description 'Local GPU and system metrics, read-only LAN dashboard' -StartupType Automatic | Out-Null
        $created=$true
    }else{
        $change=Invoke-CimMethod -InputObject $old -MethodName Change -Arguments @{PathName=$bin;StartMode='Automatic'}
        if($change.ReturnValue -ne 0){throw 'Service update failed.'}
    }
    Invoke-PulseControl config $service 'obj=' 'NT AUTHORITY\LocalService'
    Invoke-PulseControl sidtype $service unrestricted
    Invoke-PulseControl failure $service 'reset=' 86400 'actions=' 'restart/5000/restart/15000/restart/60000'
    $account=New-Object Security.Principal.NTAccount("NT SERVICE\$service")
    $sid=$account.Translate([Security.Principal.SecurityIdentifier]).Value
    & "$env:SystemRoot\System32\icacls.exe" $history /grant:r ("*"+$sid+':(OI)(CI)M') | Out-Host
    if($LASTEXITCODE){throw 'Could not set the history directory ACL.'}
    Start-Service -Name $service
    Wait-PulseHealthy
    if(!$NoFirewallRule -and (Get-NetFirewallProfile | Where-Object Enabled -eq True)){
        if(Get-NetFirewallRule -Name $ruleName -ErrorAction SilentlyContinue){Remove-NetFirewallRule -Name $ruleName}
        New-NetFirewallRule -Name $ruleName -DisplayName 'Pulse - LAN read-only' -Direction Inbound -Action Allow -Profile Private,Domain -Program $exe -Protocol TCP -LocalPort $Port -RemoteAddress $LanCIDR | Out-Null
    }
    if($backed){Remove-Item -LiteralPath $previous}
    Write-Host "Pulse is ready on http://127.0.0.1:$Port/ and $LanCIDR."
}catch{
    $failure=$_
    if($created -or $backed){Stop-Service -Name $service -ErrorAction SilentlyContinue}
    if($created){Invoke-PulseControl delete $service}
    if($backed){
        Copy-Item -LiteralPath $previous -Destination $exe -Force
        $null=Invoke-CimMethod -InputObject $old -MethodName Change -Arguments @{PathName=$old.PathName}
        if($old.State -eq 'Running'){Start-Service -Name $service}
        Remove-Item -LiteralPath $previous
    }elseif(!$old -and (Test-Path -LiteralPath $exe)){
        if((Get-FileHash -LiteralPath $exe).Hash -eq $hashLine.Substring(0,64)){Remove-Item -LiteralPath $exe}
    }
    throw $failure
}
