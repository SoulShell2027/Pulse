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
$receipt='Pulse.installed.sha256'
$sensorList='sensors/SHA256SUMS.txt'
$transaction=Join-Path $destination 'Pulse.upgrade'
function Invoke-PulseControl {
    & "$env:SystemRoot\System32\sc.exe" @args | Out-Host
    if($LASTEXITCODE -ne 0){throw "Service manager error $LASTEXITCODE"}
}
function Confirm-PulsePath([string]$Path) {
    # Inspect ancestors first. Test-Path alone can miss a dangling link.
    $full=[IO.Path]::GetFullPath($Path)
    $parent=[IO.Directory]::GetParent($full)
    if($parent){Confirm-PulsePath $parent.FullName}
    try {$attrs=[IO.File]::GetAttributes($full)}
    catch [IO.FileNotFoundException] {return}
    catch [IO.DirectoryNotFoundException] {return}
    if($attrs -band [IO.FileAttributes]::ReparsePoint){throw "Refusing to use a linked path: $full"}
}
function Get-PulseHash([string]$Path) {
    Confirm-PulsePath $Path
    if(!(Test-Path -LiteralPath $Path -PathType Leaf)){throw "Missing file: $Path"}
    return (Get-FileHash -Algorithm SHA256 -LiteralPath $Path).Hash.ToLowerInvariant()
}
function Read-PulseManifest([string]$Path,[string]$SensorHash='') {
    Confirm-PulsePath $Path
    if((Get-Item -LiteralPath $Path -Force).Length -gt 131072){throw "Oversized manifest: $Path"}
    $bytes=[IO.File]::ReadAllBytes($Path)
    $leaf='(Pulse\.Sensors\.exe(?:\.config)?|THIRD-PARTY-NOTICES\.txt|[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\.dll)'
    if($SensorHash){
        $sha=[Security.Cryptography.SHA256]::Create()
        try {$digest=[BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-','')}
        finally {$sha.Dispose()}
        if($digest -ne $SensorHash){throw "Sensor manifest checksum failed: $Path"}
        $allowed='^'+$leaf+'$'
        $required=@('Pulse.Sensors.exe','Pulse.Sensors.exe.config','LibreHardwareMonitorLib.dll','THIRD-PARTY-NOTICES.txt')
    }else{
        $allowed='^(Pulse\.exe|sensors/SHA256SUMS\.txt|Install\.cmd|Uninstall\.cmd|Stop-Preview\.cmd|Start-Enhanced\.cmd|Pulse-Service\.ps1|README\.txt|\u4f7f\u7528\u8bf4\u660e\.html|sensors/'+$leaf+')$'
        $required=@('Pulse.exe',$sensorList)
    }
    $entries=@{}
    $text=[Text.UTF8Encoding]::new($false,$true).GetString($bytes) -replace '\r?\n\z',''
    foreach($line in ($text -split '\r?\n')){
        if($line -cnotmatch '^([a-f0-9]{64})  (.+)$'){throw "Malformed checksum in $Path"}
        $name=$Matches[2]
        $hash=$Matches[1]
        # No alternate data streams, aliases, device names or path components.
        if($name -cnotmatch $allowed -or $name -match '^(sensors/)?(CON|PRN|AUX|NUL|COM\d|LPT\d)\.' -or $entries.ContainsKey($name)){
            throw "Invalid or duplicate file name in $Path"
        }
        $entries[$name]=$hash
    }
    foreach($name in $required){
        if($name -cnotin $entries.Keys){throw "Missing entry for $name in $Path"}
    }
    return $entries
}
function Get-PulseFiles([string]$Root,[switch]$Installed) {
    $manifest=Join-Path $Root 'SHA256SUMS.txt'
    if($Installed){
        $manifest=Join-Path $Root $receipt
        Confirm-PulsePath $manifest
        # Pre-4.1 services owned only Pulse.exe, never a sibling directory.
        if(!(Test-Path -LiteralPath $manifest)){return @{'Pulse.exe'=''}}
    }
    $bundle=Read-PulseManifest $manifest
    $files=@{'Pulse.exe'=$bundle['Pulse.exe']}
    $files[$sensorList]=$bundle[$sensorList]
    $sensors=Read-PulseManifest (Join-Path $Root $sensorList) $bundle[$sensorList]
    foreach($name in $sensors.Keys){$files['sensors/'+$name]=$sensors[$name]}
    if($Installed){
        $files[$receipt]=Get-PulseHash $manifest
    }else{
        foreach($name in $bundle.Keys){
            if($name.StartsWith('sensors/')){
                if($name -cnotin $files.Keys -or $files[$name] -ne $bundle[$name]){throw "Sensor checksums disagree: $name"}
            }elseif(!$files.ContainsKey($name) -and (Get-PulseHash (Join-Path $Root $name)) -ne $bundle[$name]){
                throw "Package checksum failed: $name"
            }
        }
        Confirm-PulseFiles $Root $files
    }
    return $files
}
function Confirm-PulseFiles([string]$Root,[hashtable]$Files) {
    foreach($name in $Files.Keys){
        $actual=Get-PulseHash (Join-Path $Root $name)
        if($Files[$name] -and $Files[$name] -ne $actual){throw "Checksum failed for $name in $Root"}
    }
}
function Remove-PulseEmptyDirectory([string]$Path) {
    Confirm-PulsePath $Path
    if((Test-Path -LiteralPath $Path -PathType Container) -and @(Get-ChildItem -LiteralPath $Path -Force).Count -eq 0){
        [IO.Directory]::Delete($Path)
    }
}
function Remove-PulseFiles([string]$Root,[hashtable]$Files) {
    foreach($name in $Files.Keys){
        $path=Join-Path $Root $name
        Confirm-PulsePath $path
        if(!(Test-Path -LiteralPath $path -PathType Leaf)){continue}
        if($Files[$name] -and (Get-PulseHash $path) -ne $Files[$name]){
            Write-Warning "Preserving modified file: $path"
            continue
        }
        Remove-Item -LiteralPath $path -Force
    }
    if($Files.ContainsKey($sensorList)){Remove-PulseEmptyDirectory (Join-Path $Root 'sensors')}
}
function Move-PulseFile([string]$Root,[string]$Target,[string]$Name) {
    $from=Join-Path $Root $Name
    $to=Join-Path $Target $Name
    Confirm-PulsePath $from
    Confirm-PulsePath $to
    # Atomic, same volume and never overwrite an existing file.
    [IO.File]::Move($from,$to)
}
function Copy-PulseRelease([string]$Root,[string]$Stage,[hashtable]$Files) {
    foreach($name in $Files.Keys){
        $from=Join-Path $Root $name
        $to=Join-Path $Stage $name
        Confirm-PulsePath $from
        Confirm-PulsePath $to
        [IO.File]::Copy($from,$to,$false)
    }
    $path=Join-Path $Stage $receipt
    Confirm-PulsePath $path
    $lines=@($Files['Pulse.exe']+'  Pulse.exe'; $Files[$sensorList]+'  '+$sensorList)
    $bytes=[Text.Encoding]::ASCII.GetBytes([string]::Join([Environment]::NewLine,[string[]]$lines))
    $file=[IO.File]::Open($path,[IO.FileMode]::CreateNew)
    try {$file.Write($bytes,0,$bytes.Length)}finally{$file.Dispose()}
    $Files[$receipt]=Get-PulseHash $path
    Confirm-PulseFiles $Stage $Files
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
$sensorDir=Join-Path $destination 'sensors'
foreach($path in @($destination,$exe,$sensorDir,$transaction,(Join-Path $destination $receipt),$history)){Confirm-PulsePath $path}
if(Test-Path -LiteralPath $transaction){throw "An update or rollback is pending. Inspect $transaction."}
$old=Get-CimInstance Win32_Service -Filter "Name='$service'"
if($old -and !$old.PathName.StartsWith(('"'+$exe+'" -service '),[StringComparison]::OrdinalIgnoreCase)){throw 'Another application owns the service name.'}
$current=@{}
if($old){$current=Get-PulseFiles $destination -Installed}
if($Action -eq 'Uninstall'){
    if(!$old){Write-Host 'Service not installed.';return}
    foreach($name in $current.Keys){Confirm-PulsePath (Join-Path $destination $name)}
    Stop-Service -Name $service -ErrorAction Stop
    Invoke-PulseControl delete $service
    $rule=Get-NetFirewallRule -Name $ruleName -ErrorAction SilentlyContinue
    if($rule){Remove-NetFirewallRule -Name $ruleName}
    Remove-PulseFiles $destination $current
    Remove-PulseEmptyDirectory $destination
    Write-Host "Removed Pulse. Existing history is preserved in $history."
    return
}
if(!$LanCIDR){$LanCIDR=Get-PulseNetwork}
if($LanCIDR -notmatch '^(192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})/(1[6-9]|2\d|3[0-2])$'){throw 'Use a private IPv4 CIDR from /16 to /32.'}
$null=[ipaddress]($LanCIDR.Split('/')[0])
$release=Get-PulseFiles $PSScriptRoot
Confirm-PulseFiles $destination $current
if(!$old -and ((Test-Path -LiteralPath $exe) -or (Test-Path -LiteralPath (Join-Path $destination $receipt)))){
    throw "Unmanaged files already exist at $destination"
}
# The loader requires a complete flat directory. Never replace user files.
if(Test-Path -LiteralPath $sensorDir){
    if(!$current.ContainsKey($sensorList)){throw "Unmanaged directory: $sensorDir"}
    foreach($item in (Get-ChildItem -LiteralPath $sensorDir -Force)){
        Confirm-PulsePath $item.FullName
        if(('sensors/'+$item.Name) -cnotin $current.Keys){throw "Unmanaged file in $sensorDir"}
    }
}
$busy=Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Where-Object {!$old -or $_.OwningProcess -ne $old.ProcessId}
if($busy){throw "Port $Port already in use. Stop the portable preview or select another port."}
$bin='"'+$exe+'" -service -listen 0.0.0.0:'+$Port+' -allow '+$LanCIDR
if(Test-Path -LiteralPath (Join-Path $destination 'Pulse.previous.exe')){throw "An earlier rollback copy exists in $destination."}
$stage=Join-Path $transaction 'new'
$backup=Join-Path $transaction 'previous'
$created=$false
$stopped=$false
$configured=$false
$resolved=$false
$saved=@()
$added=@()
[IO.Directory]::CreateDirectory($destination) | Out-Null
[IO.Directory]::CreateDirectory($history) | Out-Null
New-Item -ItemType Directory -Path $transaction | Out-Null
try {
    [IO.Directory]::CreateDirectory((Join-Path $stage 'sensors')) | Out-Null
    [IO.Directory]::CreateDirectory($backup) | Out-Null
    if($current.ContainsKey($sensorList)){[IO.Directory]::CreateDirectory((Join-Path $backup 'sensors')) | Out-Null}
    Copy-PulseRelease $PSScriptRoot $stage $release
    if($old){
        Stop-Service -Name $service
        $stopped=$true
        foreach($name in $current.Keys){
            Move-PulseFile $destination $backup $name
            $saved+=$name
        }
    }
    if(!$current.ContainsKey($sensorList)){New-Item -ItemType Directory -Path $sensorDir | Out-Null}
    foreach($name in $release.Keys){
        Move-PulseFile $stage $destination $name
        $added+=$name
    }
    Confirm-PulseFiles $destination $release
    if(!$old){
        New-Service -Name $service -BinaryPathName $bin -DisplayName 'Pulse Compute Monitor' -Description 'Local GPU and system metrics, read-only LAN dashboard' -StartupType Automatic | Out-Null
        $created=$true
    }else{
        $change=Invoke-CimMethod -InputObject $old -MethodName Change -Arguments @{PathName=$bin;StartMode='Automatic'}
        if($change.ReturnValue -ne 0){throw 'Service update failed.'}
        $configured=$true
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
    $resolved=$true
}catch{
    $failure=$_
    if($created -or $configured){Stop-Service -Name $service -ErrorAction Stop}
    if($created){Invoke-PulseControl delete $service}
    foreach($name in $added){Move-PulseFile $destination $stage $name}
    foreach($name in $saved){Move-PulseFile $backup $destination $name}
    if(!$current.ContainsKey($sensorList)){Remove-PulseEmptyDirectory $sensorDir}
    if($stopped){
        if($configured){
            $mode=if($old.StartMode -eq 'Auto'){'Automatic'}else{$old.StartMode}
            $restore=Invoke-CimMethod -InputObject $old -MethodName Change -Arguments @{PathName=$old.PathName;StartMode=$mode}
            if($restore.ReturnValue -ne 0){throw 'Could not restore service configuration.'}
        }
        if($old.State -eq 'Running'){Start-Service -Name $service}
    }
    $resolved=$true
    throw $failure
}finally{
    if($resolved){
        try {
            Remove-PulseFiles $stage $release
            Remove-PulseFiles $backup $current
            foreach($dir in @($stage,$backup,$transaction)){Remove-PulseEmptyDirectory $dir}
        }catch{Write-Warning "Check update files in $transaction. $_"}
    }else{Write-Warning "Rollback incomplete. Recovery files retained in $transaction."}
}
Write-Host "Pulse is ready on http://127.0.0.1:$Port/ and $LanCIDR."
