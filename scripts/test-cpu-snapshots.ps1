# Windows PowerShell 5.1. Test the packaged .NET Framework implementation in
# an anonymous mapping. No service, driver, real hardware or global map access.
param([Parameter(Mandatory=$true)][string]$Path)
$ErrorActionPreference = 'Stop'
$assembly = [Reflection.Assembly]::LoadFrom((Resolve-Path -LiteralPath $Path).ProviderPath)
$bridge = $assembly.GetType('Pulse.Sensors.CpuSnapshots', $true)
$frame = $assembly.GetType('Pulse.Sensors.Program+Frame', $true)
$reading = $assembly.GetType('Pulse.Sensors.Program+Reading', $true)
$staticFlags = [Reflection.BindingFlags]'NonPublic,Static'
$instanceFlags = [Reflection.BindingFlags]'NonPublic,Instance'
$write = $bridge.GetMethod('Write', $staticFlags)
$read = $bridge.GetMethod('ReadFrame', $staticFlags)
$capacity = $bridge.GetField('Capacity', $staticFlags).GetRawConstantValue()
$list = $frame.GetField('Sensors', $instanceFlags)
$merge = $frame.GetMethod('MergeCpu', $instanceFlags)
function New-PulseReading([string]$Id, [string]$Name, [string]$Kind, [float]$Value) {
    $item = [Activator]::CreateInstance($reading)
    $item.id = $Id
    $item.name = $Name
    $item.device = 'Synthetic CPU'
    $item.kind = $Kind
    $item.value = $Value
    return $item
}
function Assert-PulseEmpty([string]$Scenario) {
    if ($read.Invoke($null, @($reader)).Length -ne 0) { throw "Invalid CPU sample accepted during $Scenario" }
}
$map = [IO.MemoryMappedFiles.MemoryMappedFile]::CreateNew([System.Management.Automation.Language.NullString]::Value, $capacity)
try {
    $view = $map.CreateViewAccessor(0, $capacity, 'Write')
    $reader = $map.CreateViewAccessor(0, $capacity, 'Read')
    Assert-PulseEmpty 'initialization'
    $items = $list.GetValue([Activator]::CreateInstance($frame, $true))
    $items.Add((New-PulseReading '/intelcpu/0/temperature/0' 'CPU Package' 'Temperature' 50.25))
    $items.Add((New-PulseReading '/intelcpu/0/power/0' 'CPU Package' 'Power' 62.5))
    $items.Add($items[0])
    $items.Add((New-PulseReading '/intelcpu/0/power/1' 'CPU Package' 'Power' 0))
    $items.Add((New-PulseReading '/gpu/0/temperature/0' 'GPU' 'Temperature' 52))
    $items.Add((New-PulseReading '/intelcpu/0/temperature/1' 'Core TjMax' 'Temperature' 64))
    $items.Add((New-PulseReading '/intelcpu/0/voltage/1' 'CPU' 'Voltage' ([float]::NaN)))
    $now = [Diagnostics.Stopwatch]::GetTimestamp()
    $delta = [long]6 * [Diagnostics.Stopwatch]::Frequency
    if (!$write.Invoke($null, @($view, $items, $now))) { throw 'Publish failed' }
    $view.Write(0, [long]($now - $delta))
    Assert-PulseEmpty 'expired timestamp'
    $view.Write(0, [long]($now + $delta))
    Assert-PulseEmpty 'future timestamp'
    $view.Write(0, [long]0)
    Assert-PulseEmpty 'incomplete write'
    $view.Write(0, $now)
    $rows = $read.Invoke($null, @($reader))
    if ($rows.Length -ne 2 -or $rows[0].value -ne 50.25 -or $rows[1].value -ne 62.5) {
        throw 'CPU snapshot round trip or sensor filtering failed'
    }
    Assert-PulseEmpty 'replaying one frame'
    $local = [Activator]::CreateInstance($frame, $true)
    $existing = $list.GetValue($local)
    $existing.Add((New-PulseReading $rows[0].id 'CPU Package' 'Temperature' 33))
    $existing.Add((New-PulseReading '/gpu/0/fan/0' 'Fan' 'Fan' 1234))
    $merge.Invoke($local, (, $rows))
    if ($existing.Count -ne 3 -or $existing[0].value -ne 50.25 -or $existing[2].value -ne 1234 -or
        !$frame.GetField('CpuTemperature', $instanceFlags).GetValue($local) -or
        !$frame.GetField('CpuPower', $instanceFlags).GetValue($local)) {
        throw 'CPU merge changed unrelated sensors or retained stale duplicates'
    }
    $view.Write(0, [Diagnostics.Stopwatch]::GetTimestamp())
    $view.Write(8, [int]$capacity)
    Assert-PulseEmpty 'oversize frame'
    $view.Write(8, [int]1)
    $view.Write(12, [byte]0xff)
    Assert-PulseEmpty 'invalid UTF-8'
    $view.Write(12, [byte]0x5b)
    Assert-PulseEmpty 'truncated JSON'
    Write-Host 'CPU snapshot encoding, freshness, filtering and merge passed'
} finally {
    if ($reader) { $reader.Dispose() }
    if ($view) { $view.Dispose() }
    $map.Dispose()
}
