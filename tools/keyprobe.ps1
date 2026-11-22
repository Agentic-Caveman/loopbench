# Reference for keytest.mjs: same Win32 API and high bit, no Bun or chord classifier.
$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
    throw 'keyprobe is Windows-only.'
}

if (-not ('LoopBenchKeyProbe' -as [type])) {
    Add-Type -Name LoopBenchKeyProbe -Namespace '' -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll", ExactSpelling = true)]
public static extern short GetAsyncKeyState(int vKey);
'@
}

Write-Host 'Focus a scratch editor. At GO, hold Enter for a second, release it, then hold Ctrl+V for a second and release.'
Start-Sleep -Seconds 3
Write-Host 'GO (10 seconds)'
$clock = [Diagnostics.Stopwatch]::StartNew()
$previous = -1
while ($clock.ElapsedMilliseconds -lt 10000) {
    $ctrl  = (([LoopBenchKeyProbe]::GetAsyncKeyState(0x11) -band 0x8000) -ne 0)
    $shift = (([LoopBenchKeyProbe]::GetAsyncKeyState(0x10) -band 0x8000) -ne 0)
    $v     = (([LoopBenchKeyProbe]::GetAsyncKeyState(0x56) -band 0x8000) -ne 0)
    $enter = (([LoopBenchKeyProbe]::GetAsyncKeyState(0x0D) -band 0x8000) -ne 0)
    $state = ([int]$ctrl) + (2 * [int]$shift) + (4 * [int]$v) + (8 * [int]$enter)
    if ($state -ne $previous) {
        Write-Host ('{0,5} ms  Ctrl={1} Shift={2} V={3} Enter={4}' -f $clock.ElapsedMilliseconds, ([int]$ctrl), ([int]$shift), ([int]$v), ([int]$enter))
        $previous = $state
    }
    Start-Sleep -Milliseconds 10
}
Write-Host 'DONE'
