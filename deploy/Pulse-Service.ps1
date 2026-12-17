#Requires -RunAsAdministrator
[CmdletBinding()]
param(
    [ValidateSet('Install','Uninstall')][string]$Action='Install',
    [ValidateRange(1024,65535)][int]$Port=9610,
    [string]$LanCIDR='',
    [switch]$NoFirewallRule,
    [switch]$CpuService
)
$ErrorActionPreference='Stop'
$service='PulseMonitor'
$cpuName='PulseCpuSensors'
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
        $allowed='^(Pulse\.exe|PulseTray\.exe|sensors/SHA256SUMS\.txt|Install\.cmd|Uninstall\.cmd|Stop-Preview\.cmd|Start-Enhanced\.cmd|Pulse-Service\.ps1|README\.txt|\u4f7f\u7528\u8bf4\u660e\.html|sensors/'+$leaf+')$'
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
    # A stopped CLR service can hold its image for a little longer. Retry
    # transient sharing violations only. A destination is never overwritten.
    for($attempt=0;;$attempt++){
        try {[IO.File]::Move($from,$to);return}
        catch [IO.IOException] {
            if($attempt -ge 30 -or ($_.Exception.HResult -band 65535) -notin 32,33){throw}
            Start-Sleep -Milliseconds 100
        }
    }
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
function Read-PulseRecommendation([string]$OutputText,[int]$ExitCode) {
    # Only an explicit empty line means "no LAN". A failed process or
    # malformed output must never silently drop the firewall ceiling.
    if($ExitCode -ne 0 -or $OutputText -cnotmatch '^(([0-9.]+)/(2[4-9]|30))?\r?\n\z'){
        throw 'Could not read the recommended Pulse network.'
    }
    if(!$Matches[1]){return ''}
    $range=$Matches[1]
    $ip=[ipaddress]$Matches[2]
    $mask=(1 -shl (32-[int]$Matches[3]))-1
    if($ip.ToString() -cne $Matches[2] -or ($ip.GetAddressBytes()[3] -band $mask)){
        throw 'Unexpected recommended Pulse network.'
    }
    return $range
}
function Get-PulseNetwork {
    # Use the dashboard's own routing and virtual-adapter checks. Pulse.exe
    # has a GUI subsystem, so explicitly redirect its one-line CLI output.
    $probe=New-Object System.Diagnostics.Process
    try {
        $probe.StartInfo.FileName=Join-Path $PSScriptRoot 'Pulse.exe'
        $probe.StartInfo.WorkingDirectory=$PSScriptRoot
        $probe.StartInfo.Arguments='-recommended-lan'
        $probe.StartInfo.UseShellExecute=$false
        $probe.StartInfo.CreateNoWindow=$true
        $probe.StartInfo.RedirectStandardOutput=$true
        $probe.StartInfo.StandardOutputEncoding=[Text.Encoding]::ASCII
        if(!$probe.Start()){throw 'Cannot start the Pulse network check.'}
        $result=$probe.StandardOutput.ReadToEndAsync()
        if(!$probe.WaitForExit(15000)){
            $probe.Kill()
            throw 'Pulse network check timed out.'
        }
        return Read-PulseRecommendation ($result.GetAwaiter().GetResult()) $probe.ExitCode
    }finally{$probe.Dispose()}
}
function Wait-PulseHealthy {
    $message="Pulse did not respond. See $history\last-error.log"
    for($i=0;$i -lt 25;$i++){
        try {
            $client=New-Object Net.WebClient
            $client.Proxy=$null
            # Pulse serves UTF-8 JSON. Windows PowerShell otherwise uses the
            # system code page, which can corrupt non-ASCII sensor names.
            $client.Encoding=[Text.Encoding]::UTF8
            $status=$client.DownloadString("http://127.0.0.1:$Port/api/health") | ConvertFrom-Json
            if ($status.app -eq 'pulse'){
                $snapshot=$client.DownloadString("http://127.0.0.1:$Port/api/snapshot?range=5m") | ConvertFrom-Json
                if($snapshot.persistent -eq $true -and $snapshot.live.time -gt 0){return}
                $message="Pulse cannot persist samples. Check free space and service account permissions on $history."
            }
        }catch{}
        finally{if($client){$client.Dispose()}}
        Start-Sleep -Milliseconds 600
    }
    throw $message
}
function Install-PulsePawnIO {
    # Only the explicit enhanced installation can add a driver. Never update,
    # remove or change the access policy of an existing PawnIO installation.
    if(Get-CimInstance Win32_SystemDriver -Filter "Name='PawnIO'"){return 0}
    $source=Join-Path $PSScriptRoot 'drivers\PawnIO_setup.exe'
    $expected='1F519A22E47187F70A1379A48CA604981C4FCF694F4E65B734AAA74A9FBA3032'
    if((Get-PulseHash $source) -ne $expected){throw 'Use the verified PawnIO 2.2.0 enhanced package.'}
    # Verify and launch the exact same copy in a fresh protected directory
    # rather than loading the installer or its dependencies from Downloads.
    $setup=Join-Path $transaction 'PawnIO_setup.exe'
    Confirm-PulsePath $setup
    [IO.File]::Copy($source,$setup,$false)
    try {
        if((Get-PulseHash $setup) -ne $expected){throw 'Invalid PawnIO installer checksum.'}
        $signature=Get-AuthenticodeSignature -LiteralPath $setup
        if($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Thumbprint -ne 'F380DCC9F706E2756A5047B832FFE719E1BC35F5'){
            throw 'Untrusted PawnIO installer signature.'
        }
        $result=Start-Process -FilePath $setup -WorkingDirectory $transaction -ArgumentList '-install','-silent' -PassThru -Wait -WindowStyle Hidden
        if($result.ExitCode -eq 3010){return 3010}
        if($result.ExitCode -ne 0){throw "PawnIO installation failed ($($result.ExitCode))."}
        if(!(Get-CimInstance Win32_SystemDriver -Filter "Name='PawnIO'")){throw 'PawnIO driver was not registered.'}
        return 0
    }finally{
        Confirm-PulsePath $setup
        Remove-Item -LiteralPath $setup
    }
}
$sensorDir=Join-Path $destination 'sensors'
$cpuBin='"'+(Join-Path $sensorDir 'Pulse.Sensors.exe')+'" --cpu-service'
foreach($path in @($destination,$exe,$sensorDir,$transaction,(Join-Path $destination $receipt),$history)){Confirm-PulsePath $path}
if(Test-Path -LiteralPath $transaction){throw "An update or rollback is pending. Inspect $transaction."}
$old=Get-CimInstance Win32_Service -Filter "Name='$service'"
if($old -and !$old.PathName.StartsWith(('"'+$exe+'" -service '),[StringComparison]::OrdinalIgnoreCase)){throw 'Another application owns the service name.'}
$current=@{}
if($old){$current=Get-PulseFiles $destination -Installed}
$oldCpu=Get-CimInstance Win32_Service -Filter "Name='$cpuName'"
if($oldCpu){
    if(!$old -or $oldCpu.PathName -ne $cpuBin -or $oldCpu.StartName -ne 'LocalSystem' -or !$current.ContainsKey('sensors/Pulse.Sensors.exe')){
        throw 'Unrecognized hardware sensor service. Check the registered path, account and Pulse installation receipt.'
    }
    Confirm-PulseFiles $destination $current
}
$useCpu=$CpuService -or $null -ne $oldCpu
if($Action -eq 'Uninstall'){
    if(!$old){Write-Host 'Service not installed.';return}
    foreach($name in $current.Keys){Confirm-PulsePath (Join-Path $destination $name)}
    if($oldCpu){Stop-Service -Name $cpuName -ErrorAction Stop}
    Stop-Service -Name $service -ErrorAction Stop
    if($oldCpu){Invoke-PulseControl delete $cpuName}
    Invoke-PulseControl delete $service
    $rule=Get-NetFirewallRule -Name $ruleName -ErrorAction SilentlyContinue
    if($rule){Remove-NetFirewallRule -Name $ruleName}
    Remove-PulseFiles $destination $current
    Remove-PulseEmptyDirectory $destination
    Write-Host "Removed Pulse. Existing history is preserved in $history. PawnIO is managed separately."
    return
}
# Verify the full package, including Pulse.exe, before running its network check.
$release=Get-PulseFiles $PSScriptRoot
# Defaults and automatic adapter selection apply only to first installation.
# An update with no networking options must also preserve the absence of a
# firewall rule (for example after an earlier -NoFirewallRule installation).
$setPort=$PSBoundParameters.ContainsKey('Port')
$setRange=$PSBoundParameters.ContainsKey('LanCIDR')
$localOnly=$false
if($old){
    $bin=$old.PathName
    $listenPattern='(?<!\S)(-listen\s+(?:0\.0\.0\.0|127\.0\.0\.1):)([0-9]{1,5})(?=\s|$)'
    $allowPattern='(?<!\S)(-allow\s+)([0-9.]+/[0-9]{1,2})(?=\s|$)'
    $listener=[regex]::Matches($bin,$listenPattern)
    $allowed=[regex]::Matches($bin,$allowPattern)
    $localOnly=$listener.Count -eq 1 -and $listener[0].Groups[1].Value.EndsWith('127.0.0.1:')
    # Only this exact command belongs to a first install without a private
    # adapter. On upgrade do not infer a new firewall grant from a new NIC.
    $autoLAN=$bin.Substring($exe.Length+2) -cmatch '^ -service -listen 0\.0\.0\.0:[0-9]{1,5} -network-ui\z'
    if($listener.Count -ne 1 -or ($allowed.Count -ne 1 -and !$autoLAN -and !($localOnly -and $allowed.Count -eq 0 -and !$setRange))){
        throw 'Cannot safely determine the installed Pulse port and subnet. Check the service command line.'
    }
    if($setPort){$bin=$bin -replace $listenPattern,('${1}'+$Port)}
    else{$Port=[int]$listener[0].Groups[2].Value}
    if($setRange -and $autoLAN){$bin=$bin -replace ' -network-ui\z',(' -allow '+$LanCIDR+' -network-ui')}
    elseif($setRange){$bin=$bin -replace $allowPattern,('${1}'+$LanCIDR)}
    elseif($allowed.Count){$LanCIDR=$allowed[0].Groups[2].Value}
}else{
    if(!$setRange){$LanCIDR=Get-PulseNetwork}
    $bin='"'+$exe+'" -service -listen 0.0.0.0:'+$Port
    if($LanCIDR){$bin+=' -allow '+$LanCIDR}
    else{$bin+=' -network-ui'}
}
# Changing only the UI capability must never create or rewrite a firewall rule.
$changeNetwork=$old -and !$localOnly -and $LanCIDR -and $bin -cne $old.PathName
if($LanCIDR -or $setRange){
    if($LanCIDR -notmatch '^(192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})/(1[6-9]|2\d|3[0-2])\z'){throw 'Use a private IPv4 CIDR from /16 to /32.'}
    $null=[ipaddress]($LanCIDR.Split('/')[0])
}
# Match only our exact installer arguments after the quoted executable. Leave
# discovery, loopback, already managed and administrator-defined flags intact.
if($bin.Substring($exe.Length+2) -ceq (' -service -listen 0.0.0.0:'+$Port+' -allow '+$LanCIDR)){
    $bin+=' -network-ui'
}
$changeCommand=$old -and $bin -cne $old.PathName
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
if(Test-Path -LiteralPath (Join-Path $destination 'Pulse.previous.exe')){throw "An earlier rollback copy exists in $destination."}
$stage=Join-Path $transaction 'new'
$backup=Join-Path $transaction 'previous'
$created=$false
$stopped=$false
$configured=$false
$cpuCreated=$false
$cpuStopped=$false
$webStarting=$false
$cpuStarting=$false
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
    if($CpuService -and (Install-PulsePawnIO) -eq 3010){
        $resolved=$true
        Write-Warning 'PawnIO requires a restart. Please restart Windows when convenient, then run enhanced installation again.'
        exit 3010
    }
    if($oldCpu){
        Stop-Service -Name $cpuName -ErrorAction Stop
        $cpuStopped=$true
    }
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
        # Only newly created dashboards need an account, service SID,
        # recovery policy and history directory access grant.
        Invoke-PulseControl config $service 'obj=' 'NT AUTHORITY\LocalService'
        Invoke-PulseControl sidtype $service unrestricted
        Invoke-PulseControl failure $service 'reset=' 86400 'actions=' 'restart/5000/restart/15000/restart/60000'
        $account=New-Object Security.Principal.NTAccount("NT SERVICE\$service")
        $sid=$account.Translate([Security.Principal.SecurityIdentifier]).Value
        & "$env:SystemRoot\System32\icacls.exe" $history /grant:r ("*"+$sid+':(OI)(CI)M') | Out-Host
        if($LASTEXITCODE){throw 'Could not set the history directory ACL.'}
    }elseif($changeCommand){
        $change=Invoke-CimMethod -InputObject $old -MethodName Change -Arguments @{PathName=$bin}
        if($change.ReturnValue -ne 0){throw 'Service update failed.'}
        $configured=$true
    }
    if($useCpu){
        # Keep the original 4.2.1 service name and command line. Only this
        # local hardware reader uses LocalSystem, without a network port.
        if(!$oldCpu){
            New-Service -Name $cpuName -BinaryPathName $cpuBin -DisplayName 'Pulse Hardware Sensors' -Description 'Read-only local hardware sensors for Pulse, including CPU, motherboard, fans, GPU, memory and storage' -StartupType Automatic | Out-Null
            $cpuCreated=$true
            Invoke-PulseControl failure $cpuName 'reset=' 86400 'actions=' 'restart/5000/restart/15000/restart/60000'
        }
        $cpuStarting=$true
        Start-Service -Name $cpuName -ErrorAction Stop
    }
    $webStarting=$true
    Start-Service -Name $service -ErrorAction Stop
    Wait-PulseHealthy
    if($useCpu -and (Get-Service -Name $cpuName).Status -ne 'Running'){throw 'Hardware sensor service did not stay running.'}
    if(!$NoFirewallRule -and $LanCIDR -and ($created -or $changeNetwork) -and (Get-NetFirewallProfile | Where-Object Enabled -eq True)){
        if(Get-NetFirewallRule -Name $ruleName -ErrorAction SilentlyContinue){
            Set-NetFirewallRule -Name $ruleName -Program $exe -Protocol TCP -LocalPort $Port -RemoteAddress $LanCIDR
        }else{
            New-NetFirewallRule -Name $ruleName -DisplayName 'Pulse - LAN read-only' -Direction Inbound -Action Allow -Profile Private,Domain -Program $exe -Protocol TCP -LocalPort $Port -RemoteAddress $LanCIDR | Out-Null
        }
    }
    $resolved=$true
}catch{
    $failure=$_
    # Even a file-only update may already have started both new binaries.
    if($webStarting){Stop-Service -Name $service -ErrorAction Stop}
    if($cpuStarting){Stop-Service -Name $cpuName -ErrorAction Stop}
    if($cpuCreated){Invoke-PulseControl delete $cpuName}
    if($created){Invoke-PulseControl delete $service}
    foreach($name in $added){Move-PulseFile $destination $stage $name}
    foreach($name in $saved){Move-PulseFile $backup $destination $name}
    if(!$current.ContainsKey($sensorList)){Remove-PulseEmptyDirectory $sensorDir}
    if($cpuStopped -and $oldCpu.State -eq 'Running'){Start-Service -Name $cpuName}
    if($stopped){
        if($configured){
            $restore=Invoke-CimMethod -InputObject $old -MethodName Change -Arguments @{PathName=$old.PathName}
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
Write-Host "Pulse is ready on http://127.0.0.1:$Port/"
if(!$localOnly -and $LanCIDR){Write-Host "Configured LAN limit: $LanCIDR."}
elseif(!$localOnly){Write-Host 'Automatic private LAN selection. No firewall rule added.'}
