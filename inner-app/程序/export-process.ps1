param([Parameter(Mandatory=$true)][ValidateSet('find','pause','resume','cancel')] [string]$Action)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding = [Console]::OutputEncoding
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ExportProcess {
    [DllImport("ntdll.dll")] public static extern int NtSuspendProcess(IntPtr handle);
    [DllImport("ntdll.dll")] public static extern int NtResumeProcess(IntPtr handle);
    [DllImport("shell32.dll", CharSet=CharSet.Unicode)] static extern IntPtr CommandLineToArgvW(string line, out int length);
    [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr memory);
    public static string[] Arguments(string line) {
        int length; var block = CommandLineToArgvW(line, out length);
        if (block == IntPtr.Zero) return new string[0];
        try {
            var args = new string[length];
            for (int i=0; i<length; i++) args[i]=Marshal.PtrToStringUni(Marshal.ReadIntPtr(block,i*IntPtr.Size));
            return args;
        } finally { LocalFree(block); }
    }
}
'@
function Children([int]$parentId) {
    Get-CimInstance Win32_Process -Filter "ParentProcessId=$parentId"
}
function StartKey($process) { $process.StartTime.ToUniversalTime().Ticks.ToString() }
function Open-Member($member) {
    $process = Get-Process -Id ([int]$member.id) -ErrorAction SilentlyContinue
    if (!$process) { return }
    try {
        $null = $process.Handle
        $stamp = StartKey $process
        if (($member.start -and $member.start -ne $stamp) -or ($member.wmiStart -and [Math]::Abs([long]$member.wmiStart-[long]$stamp) -gt 10)) { $process.Dispose(); return }
    } catch {
        if ($process.HasExited) { $process.Dispose(); return }; throw
    }
    return $process
}
if ($Action -eq 'find') {
    $found = @(foreach ($item in Children $request.parent) {
        if ($item.Name -ne 'node.exe' -or !$item.CommandLine) { continue }
        $parts = [ExportProcess]::Arguments($item.CommandLine)
        if ($parts.Count -lt 4 -or $parts.Count -gt 5 -or $parts[1] -ine $request.script -or $parts[3] -ine $request.cache) { continue }
        if ([IO.Path]::GetDirectoryName($parts[2]) -ine $request.renders -or [IO.Path]::GetFileName($parts[2]) -notmatch '^\.work-[a-z0-9]{6}$') { continue }
        $worker = Get-Process -Id $item.ProcessId -ErrorAction SilentlyContinue
        if ($worker) {
            @{id=$item.ProcessId; start=(StartKey $worker); directory=$parts[2]; created=([DateTimeOffset]$worker.StartTime).ToUnixTimeMilliseconds()}
            $worker.Dispose()
        }
    })
    [Console]::Write((ConvertTo-Json -InputObject $found -Compress)); exit
}
function Release-Members($members,[bool]$terminate) {
    for ($i=$members.Count-1; $i -ge 0; $i--) {
        $process = Open-Member $members[$i]
        if (!$process) { continue }
        try {
            if ($terminate) { if (!$process.HasExited) { $process.Kill(); $null=$process.WaitForExit(4000) } }
            elseif ([ExportProcess]::NtResumeProcess($process.Handle) -ne 0 -and !$process.HasExited) { throw 'Could not resume the export process.' }
        } finally { $process.Dispose() }
    }
}
$known = @($request.members | Where-Object { $_ })
if ($Action -eq 'resume' -or ($Action -eq 'cancel' -and $known.Count)) {
    Release-Members $known ($Action -eq 'cancel')
    [Console]::Write('[]'); exit
}
# Stop each parent before enumerating its children so no encoder can start outside the snapshot.
$frozen = New-Object System.Collections.ArrayList
function Freeze-Tree($member) {
    $process = Open-Member $member
    if (!$process) { return }
    try {
        if ([ExportProcess]::NtSuspendProcess($process.Handle) -ne 0) {
            if ($process.HasExited) { return }; throw 'Could not pause the export process.'
        }
        $start = StartKey $process
        $null = $frozen.Add(@{id=$process.Id; start=$start})
        foreach ($child in Children $process.Id) {
            $childStart = $child.CreationDate.ToUniversalTime()
            # WMI rounds process creation times to microseconds.
            if ($childStart.Ticks+10 -ge [long]$start) { Freeze-Tree @{id=$child.ProcessId; wmiStart=$childStart.Ticks} }
        }
    } finally { $process.Dispose() }
}
try {
    $target = Get-CimInstance Win32_Process -Filter ("ProcessId="+[int]$request.id)
    if ($target -and $target.ParentProcessId -eq [int]$request.parent) {
        $born=([DateTimeOffset]$target.CreationDate).ToUnixTimeMilliseconds()
        if (!$request.launched -or ([Math]::Abs([long]$request.launched-$born) -lt 3500)) {
            Freeze-Tree @{id=$request.id; start=$request.start; wmiStart=$target.CreationDate.ToUniversalTime().Ticks}
        }
    }
    if ($Action -eq 'cancel') { Release-Members $frozen $true }
    [Console]::Write((ConvertTo-Json -InputObject $frozen.ToArray() -Compress))
} catch {
    if ($frozen.Count) { Release-Members $frozen $false }
    throw
}
