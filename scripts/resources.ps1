param([Parameter(Mandatory=$true)][string]$Version,[string]$Node='node.exe')
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$sdk=Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Windows Kits\10\bin\*\x64\rc.exe'
$rc=Get-ChildItem -Path $sdk -ErrorAction SilentlyContinue | Sort-Object FullName -Descending | Select-Object -First 1
$cvt=(Get-ChildItem -Path "$env:ProgramFiles\Microsoft Visual Studio\*\*\VC\Tools\MSVC\*\bin\Hostx64\x64\cvtres.exe" -ErrorAction SilentlyContinue | Sort-Object FullName -Descending | Select-Object -First 1).FullName
$object=Join-Path $root 'apps\monitor\resource_windows_amd64.syso'
$icon=Join-Path $root 'dist\Pulse.ico'
function Confirm-PulseIcon([string]$File){
    $result=& $Node (Join-Path $PSScriptRoot 'windows-icons.mjs') $File $icon
    if($LASTEXITCODE -or $result -cne 'verified'){throw 'Windows icon mismatch. Refresh the tracked .syso with Windows SDK and Visual C++ build tools.'}
}
if($Version -cnotmatch '^([0-9]+\.[0-9]+\.[0-9]+)(-rc\.[1-9][0-9]*)?\z'){throw 'Expected a release or RC version.'}
# PE fixed fields are numeric. Retain the exact release in both string fields.
$nums=$Matches[1].Replace('.',',')+',0'
$flags=if($Matches[2]){'0x2L'}else{'0x0L'}
if(!$rc -or !$cvt){
    Confirm-PulseIcon $object
    Write-Host 'Windows resource tools unavailable. Reusing the tracked object with verified icons.'
    exit 0
}
# CVTRES writes absolute input, output, working directory and tool paths into
# CodeView. Keep the C13 signature only. Check the CVTRES x64 layout first so
# an unexpected compiler format cannot silently damage a resource or leak paths.
function Remove-PulseBuildPaths([byte[]]$Data) {
    $ascii=[Text.Encoding]::ASCII
    $symbols=[BitConverter]::ToUInt32($Data,8)
    $debug=[BitConverter]::ToUInt32($Data,40)
    $size=[BitConverter]::ToUInt32($Data,36)
    if ([BitConverter]::ToUInt16($Data,0) -ne 0x8664 -or
        [BitConverter]::ToUInt16($Data,2) -ne 3 -or [BitConverter]::ToUInt16($Data,16) -ne 0 -or
        $ascii.GetString($Data,20,8) -cne '.debug$S' -or
        $ascii.GetString($Data,60,8) -cne '.rsrc$01' -or
        $ascii.GetString($Data,100,8) -cne '.rsrc$02' -or
        $debug -ne 140 -or $size -lt 4 -or $debug+$size -ne [BitConverter]::ToUInt32($Data,80) -or
        [BitConverter]::ToUInt32($Data,$debug) -ne 4 -or
        $ascii.GetString($Data,$symbols+36,8) -cne '.debug$S' -or $Data[$symbols+53] -ne 1 -or
        [BitConverter]::ToUInt32($Data,$symbols+54) -ne $size) {
        throw 'Unexpected CVTRES COFF layout.'
    }

    $removed=$size-4
    $clean=[byte[]]::new($Data.Length-$removed)
    [Array]::Copy($Data,$clean,$debug+4)
    [Array]::Copy($Data,$debug+$size,$clean,$debug+4,$Data.Length-$debug-$size)
    # Adjust the COFF symbol table pointer and each resource section's file
    # offsets for raw data, relocations and line numbers. Zero means absent.
    foreach ($offset in 8,80,84,88,120,124,128) {
        $pos=[BitConverter]::ToUInt32($Data,$offset)
        if (!$pos) {continue}
        if ($pos -lt $debug+$size -or $pos -gt $Data.Length) {throw 'Unexpected CVTRES pointer.'}
        [BitConverter]::GetBytes([uint32]($pos-$removed)).CopyTo($clean,$offset)
    }
    # Both the section header and its auxiliary symbol record store the size.
    [BitConverter]::GetBytes(4).CopyTo($clean,36)
    [BitConverter]::GetBytes(4).CopyTo($clean,$symbols-$removed+54)
    return ,$clean
}

$candidate=Join-Path $root 'dist\Pulse.resource.tmp'
Push-Location -LiteralPath (Join-Path $root 'dist')
try {
 @"
1 ICON "Pulse.ico"
1 VERSIONINFO
 FILEVERSION $nums
 PRODUCTVERSION $nums
 FILEFLAGSMASK 0x3fL
 FILEFLAGS $flags
 FILEOS 0x40004L
 FILETYPE 1
BEGIN
 BLOCK "StringFileInfo"
 BEGIN
  BLOCK "040904b0"
  BEGIN
   VALUE "FileDescription", "Pulse - Compute Monitor\0"
   VALUE "FileVersion", "$Version\0"
   VALUE "OriginalFilename", "Pulse.exe\0"
   VALUE "ProductName", "Pulse\0"
   VALUE "ProductVersion", "$Version\0"
  END
 END
 BLOCK "VarFileInfo"
 BEGIN
  VALUE "Translation", 0x409, 1200
 END
END
"@ | Set-Content -LiteralPath '.\Pulse.rc' -Encoding Ascii
 & $rc.FullName /nologo /fo Pulse.res Pulse.rc
 if($LASTEXITCODE){throw 'rc failed'}
 & $cvt /NOLOGO /MACHINE:X64 "/OUT:$candidate" Pulse.res
 if($LASTEXITCODE){throw 'cvtres failed'}
 # CVTRES marks its compiler ID as absolute. Go accepts only @feat.00
 # there, so classify the compiler ID as debug metadata in our resource object.
 $obj=Remove-PulseBuildPaths ([IO.File]::ReadAllBytes($candidate))
 # Ignore the COFF creation time so repeated builds leave the tracked resource unchanged.
 [Array]::Clear($obj,4,4)
 $first=[BitConverter]::ToUInt32($obj,8)
 if ([Text.Encoding]::ASCII.GetString($obj,$first,8) -eq '@comp.id' -and [BitConverter]::ToInt16($obj,$first+12) -eq -1) {
    $obj[$first+12]=254
 }
 [IO.File]::WriteAllBytes($candidate,$obj)
 Confirm-PulseIcon $candidate
 if([IO.File]::Exists($object)){
    [IO.File]::Replace($candidate,$object,[NullString]::Value)
 }else{
    [IO.File]::Move($candidate,$object)
 }
}finally{
 Remove-Item -LiteralPath '.\Pulse.rc','.\Pulse.res',$candidate -ErrorAction SilentlyContinue
 Pop-Location
}
