# Windows PowerShell 5.1. Test the packaged .NET Framework implementation in
# an anonymous mapping. No service, driver, real hardware or global map access.
param([Parameter(Mandatory=$true)][string]$Path)
$ErrorActionPreference = 'Stop'
$assembly = [Reflection.Assembly]::LoadFrom((Resolve-Path -LiteralPath $Path).ProviderPath)
$bridge = $assembly.GetType('Pulse.Sensors.HardwareSnapshots', $true)
$frame = $assembly.GetType('Pulse.Sensors.Program+Frame', $true)
$reading = $assembly.GetType('Pulse.Sensors.Program+Reading', $true)
$staticFlags = [Reflection.BindingFlags]'NonPublic,Static'
$instanceFlags = [Reflection.BindingFlags]'NonPublic,Instance'
$write = $bridge.GetMethod('Write', $staticFlags)
$read = $bridge.GetMethod('ReadFrame', $staticFlags)
$capacity = $bridge.GetField('Capacity', $staticFlags).GetRawConstantValue()
$list = $frame.GetField('Sensors', $instanceFlags)
$partial = $frame.GetField('Partial', $instanceFlags)
$cpuTemp = $frame.GetField('CpuTemperature', $instanceFlags)
$cpuPower = $frame.GetField('CpuPower', $instanceFlags)
function New-PulseReading([string]$Id, [string]$Name, [string]$Kind, [float]$Value, [string]$Device = 'Synthetic CPU') {
    $item = [Activator]::CreateInstance($reading)
    $item.id = $Id
    $item.name = $Name
    $item.device = $Device
    $item.kind = $Kind
    $item.value = $Value
    return $item
}
function Assert-PulseEmpty([string]$Scenario) {
    if ($null -ne $read.Invoke($null, @($reader))) { throw "Invalid hardware snapshot accepted during $Scenario" }
}
function Assert-PulseFrame($Sample, [bool]$Limited, [bool]$Temperature, [bool]$Power) {
    if ($null -eq $Sample -or $partial.GetValue($Sample) -ne $Limited -or
        $cpuTemp.GetValue($Sample) -ne $Temperature -or $cpuPower.GetValue($Sample) -ne $Power) {
        throw "Unexpected snapshot flags (expected partial=$Limited, CPU temperature=$Temperature, CPU power=$Power)"
    }
}
$map = [IO.MemoryMappedFiles.MemoryMappedFile]::CreateNew([System.Management.Automation.Language.NullString]::Value, $capacity)
try {
    $view = $map.CreateViewAccessor(0, $capacity, 'Write')
    $reader = $map.CreateViewAccessor(0, $capacity, 'Read')
    Assert-PulseEmpty 'initialization'
    $sample = [Activator]::CreateInstance($frame, $true)
    $items = $list.GetValue($sample)
    $board = @(
        New-PulseReading '/lpc/0/temperature/0' 'CPU Package' 'Temperature' 38 'Board'
        New-PulseReading '/lpc/0/voltage/0' '12V' 'Voltage' 12.125 'Board'
        New-PulseReading '/lpc/0/fan/1' 'CPU Fan' 'Fan' 0 'Board'
        New-PulseReading '/controller/0/fan/0' 'AIO Pump' 'Fan' 1570 'Cooler'
        New-PulseReading '/controller/0/flow/0' 'Water' 'Flow' 30.5 'Cooler'
        New-PulseReading '/memory/0/temperature/0' 'DIMM 1' 'Temperature' 44 'DDR5'
        New-PulseReading '/nvme/0/temperature/0' 'Temperature' 'Temperature' 42 'SSD'
        New-PulseReading '/gpu-nvidia/0/temperature/1' 'GPU Memory Junction' 'Temperature' 52 'GPU'
        New-PulseReading '/gpu-nvidia/0/power/0' 'GPU Package' 'Power' 79 'GPU'
        New-PulseReading '/gpu-intel/0/power/0' 'GPU Power' 'Power' 0 'iGPU'
    )
    $valid = $board + @(
        New-PulseReading '/intelcpu/0/temperature/0' 'CPU Package' 'Temperature' 50.25
        New-PulseReading '/intelcpu/0/power/0' 'CPU Package' 'Power' 62.5
        New-PulseReading '/intelcpu/0/clock/1' 'P-Core #1' 'Clock' 5420
    )
    foreach ($row in $valid) { $items.Add($row) }
    $items.Add($board[0])
    $items.Add((New-PulseReading '/lpc/0/fan/2' 'Fan' 'Fan' -1 'Board'))
    $items.Add((New-PulseReading '/controller/0/flow/1' 'Water' 'Flow' -1 'Cooler'))
    $items.Add((New-PulseReading '/gpu/PCI%2Ftest/temperature/0' 'GPU' 'Temperature' 45 'GPU'))
    $items.Add((New-PulseReading '/intelcpu/0/power/1' 'CPU Package' 'Power' 0))
    $items.Add((New-PulseReading '/intelcpu/0/clock/2' 'E-Core #1' 'Clock' 0))
    $items.Add((New-PulseReading '/gpu-nvidia/0/clock/1' 'GPU' 'Clock' 2250))
    $items.Add((New-PulseReading '/intelcpu/0/temperature/1' 'Core TjMax' 'Temperature' 64))
    $items.Add((New-PulseReading '/intelcpu/0/voltage/1' 'CPU' 'Voltage' ([float]::NaN)))
    $items.Add((New-PulseReading '/nvme/0/load/0' 'Load' 'Load' 55 'SSD'))
    $items.Add((New-PulseReading '/nvme/1/temperature/0' 'Composite Temperature' 'Temperature' 0 ([string][char]0)))
    $items.Add((New-PulseReading '/nvme/0/temperature/10' 'Warning Temperature' 'Temperature' 69 'SSD'))
    $items.Add((New-PulseReading '/nvme/0/temperature/11' 'Critical Temperature' 'Temperature' 74 'SSD'))
    $items.Add((New-PulseReading '/memory/dimm/0/temperature/1' 'Temperature Sensor Resolution' 'Temperature' 0.25 'DDR5'))
    $items.Add((New-PulseReading '/memory/dimm/0/temperature/5' 'Thermal Sensor Critical High Limit' 'Temperature' 85 'DDR5'))
    $now = [Diagnostics.Stopwatch]::GetTimestamp()
    $delta = [long]6 * [Diagnostics.Stopwatch]::Frequency
    if (!$write.Invoke($null, @($view, $sample, $now))) { throw 'Publish failed' }
    if ($reader.ReadInt32(12) -ne 1) { throw 'Partial collection flag missing in header' }
    $view.Write(0, [long]($now - $delta))
    Assert-PulseEmpty 'expired timestamp'
    $view.Write(0, [long]($now + $delta))
    Assert-PulseEmpty 'future timestamp'
    $view.Write(0, [long]0)
    Assert-PulseEmpty 'incomplete write'
    $view.Write(0, $now)
    $result = $read.Invoke($null, @($reader))
    Assert-PulseFrame $result $true $true $true
    $rows = $list.GetValue($result)
    if ($rows.Count -ne $valid.Count) { throw 'Invalid or duplicate readings were not filtered correctly' }
    foreach ($expected in $valid) {
        $matchesById = @($rows | Where-Object { $_.id -ceq $expected.id })
        if ($matchesById.Count -ne 1 -or $matchesById[0].value -ne $expected.value -or
            $matchesById[0].device -cne $expected.device -or $matchesById[0].kind -cne $expected.kind -or
            $matchesById[0].name -cne $expected.name) {
            throw "Missing or changed reading for $($expected.id)"
        }
    }
    Assert-PulseEmpty 'replaying one frame'

    # A CPU-labelled motherboard temperature and GPU power must not set CPU flags.
    # Test each actual CPU channel independently on subsequent shorter frames.
    foreach ($mode in @('board', 'temperature', 'power')) {
        $sample = [Activator]::CreateInstance($frame, $true)
        $limited = $mode -eq 'temperature'
        $partial.SetValue($sample, $limited)
        $items = $list.GetValue($sample)
        foreach ($row in $board) { $items.Add($row) }
        if ($mode -eq 'temperature') {
            $items.Add((New-PulseReading '/amdcpu/0/temperature/0' 'Core (Tctl/Tdie)' 'Temperature' 58))
        }
        if ($mode -eq 'power') {
            $items.Add((New-PulseReading '/cpu/0/power/0' 'CPU Package' 'Power' 78))
        }
        $at = [Diagnostics.Stopwatch]::GetTimestamp()
        if (!$write.Invoke($null, @($view, $sample, $at))) { throw "Publish failed for $mode" }
        if ($reader.ReadInt32(12) -ne [int]$limited) { throw 'Partial flag does not match this frame' }
        $result = $read.Invoke($null, @($reader))
        Assert-PulseFrame $result $limited ($mode -eq 'temperature') ($mode -eq 'power')
        if ($list.GetValue($result).Count -ne $items.Count) { throw "Stale or missing readings for $mode" }
    }
    $view.Write(0, [Diagnostics.Stopwatch]::GetTimestamp())
    $view.Write(12, [int]2)
    Assert-PulseEmpty 'invalid partial flag'
    $view.Write(12, [int]0)
    $view.Write(8, [int]$capacity)
    Assert-PulseEmpty 'oversize frame'
    $view.Write(8, [int]1)
    $view.Write(16, [byte]0xff)
    Assert-PulseEmpty 'invalid UTF-8'
    $view.Write(16, [byte]0x5b)
    Assert-PulseEmpty 'truncated JSON'
    Write-Host 'Hardware snapshot encoding, freshness, filtering and CPU flags passed'
} finally {
    if ($reader) { $reader.Dispose() }
    if ($view) { $view.Dispose() }
    $map.Dispose()
}

# Populate only the in-memory fields in the pinned LHM type. Running its
# controller constructor or Update() here would access actual hardware.
$asus = $assembly.GetType('Pulse.Sensors.AsusChipset', $true)
$matchBoard = $asus.GetMethod('Match', $staticFlags)
$cached = $asus.GetMethod('Cached', $staticFlags)
$named = $asus.GetMethod('AlreadyPresent', $staticFlags)
$lhm = [Reflection.Assembly]::LoadFrom((Join-Path (Split-Path -Parent $assembly.Location) 'LibreHardwareMonitorLib.dll'))
$nct = $lhm.GetType('LibreHardwareMonitor.Hardware.Motherboard.Lpc.Nct677X', $true)
$sourceType = $nct.GetNestedType('TemperatureSourceData', 'NonPublic')
$inputType = $nct.GetNestedType('SourceNct67Xxd', 'NonPublic')
$chipType = $nct.GetProperty('Chip').PropertyType
foreach ($case in @(
    @{product='PRIME Z890-P WIFI'; chip='NCT6701D'; slot=10}
    @{product='ROG STRIX Z790-A GAMING WIFI S'; chip='NCT6798D'; slot=13}
)) {
    $id = '/lpc/' + $case.chip.ToLowerInvariant() + '/0'
    if ($matchBoard.Invoke($null, @('ASUSTeK COMPUTER INC.', $case.product)) -cne $id -or
        $matchBoard.Invoke($null, @('Other', $case.product)) -or
        $matchBoard.Invoke($null, @('ASUS', ($case.product + ' II')))) { throw 'Wrong ASUS board match' }
    $controller = [Runtime.Serialization.FormatterServices]::GetUninitializedObject($nct)
    $nct.GetField('<Chip>k__BackingField', $instanceFlags).SetValue($controller, [Enum]::Parse($chipType, $case.chip))
    $sources = [Array]::CreateInstance($sourceType, 14)
    $values = [Nullable[single][]]::new(14)
    $nct.GetField('_temperaturesSource', $instanceFlags).SetValue($controller, $sources)
    $nct.GetField('<Temperatures>k__BackingField', $instanceFlags).SetValue($controller, $values)
    $entry = [Activator]::CreateInstance($sourceType)
    $values[$case.slot] = 42.5
    foreach ($source in @('PCH_CHIP_CPU_MAX_TEMP', 'AUXTIN0', 'PCH_CHIP_TEMP')) {
        $sourceType.GetField('Source').SetValue($entry, [Enum]::Parse($inputType, $source))
        $sources.SetValue($entry, $case.slot)
        $item = $cached.Invoke($null, @($id, $controller))
        if ($source -ne 'PCH_CHIP_TEMP' -and $item) { throw 'Wrong PCH source accepted' }
    }
    if (!$item -or $item.id -cne ($id + '/temperature/' + $case.slot) -or $item.name -cne 'PCH_CHIP_TEMP' -or
        $item.device -cne ('Nuvoton ' + $case.chip) -or $item.kind -cne 'Temperature' -or $item.value -ne 42.5) {
        throw "Missing PCH reading for $id"
    }
    $other = if ($case.slot -eq 10) { '/lpc/nct6798d/0' } else { '/lpc/nct6701d/0' }
    if ($cached.Invoke($null, @($other, $controller)) -or
        $cached.Invoke($null, @(($id -replace '/0$', '/1'), $controller)) -or $cached.Invoke($null, @($id, $null)) -or
        !$named.Invoke($null, @($item, $item.id)) -or
        !$named.Invoke($null, @((New-PulseReading '/board/1' 'Chipset' 'Temperature' 43), $item.id))) {
        throw 'Unexpected chipset fallback or duplicate'
    }
    foreach ($invalid in @($null, 0, -1, 126, [single]::NaN, [single]::PositiveInfinity)) {
        $values[$case.slot] = $invalid
        if ($cached.Invoke($null, @($id, $controller))) { throw 'Invalid PCH value accepted' }
    }
}
Write-Host 'ASUS PCH source, board matching, range and deduplication passed'
