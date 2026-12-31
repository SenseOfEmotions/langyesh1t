param([switch]$StartCodex)
# Windows PowerShell 5.1. Only interact with the installed client selected by the user.
function Get-LyClientWindows([string]$Provider) {
    $names = if ($Provider -eq 'Codex') { @('ChatGPT','Codex') } else { @($Provider) }
    Get-Process -Name $names -ErrorAction SilentlyContinue | Where-Object {
        $_.MainWindowHandle -ne 0 -and ($Provider -ne 'Codex' -or $_.ProcessName -eq 'Codex' -or $_.Path -like '*\OpenAI.Codex_*\app\ChatGPT.exe')
    }
}
function Start-LyAntigravity([string]$File) {
    # The desktop's model service is a child process. A stale Explorer environment may
    # omit the user's system HTTPS proxy even while the Electron UI itself can connect.
    $vars=[Collections.Hashtable]::new([Environment]::GetEnvironmentVariables(),[StringComparer]::OrdinalIgnoreCase)
    if (!$vars['HTTPS_PROXY'] -and !$vars['ALL_PROXY']) {
        $destination=[uri]'https://daily-cloudcode-pa.googleapis.com/'
        try {
            $policy=[Net.WebRequest]::GetSystemWebProxy()
            if (!$policy.IsBypassed($destination)) {
                $proxy=$policy.GetProxy($destination)
                if ($proxy -ne $destination -and $proxy.Scheme -in @('http','https') -and !$proxy.UserInfo) {
                    $vars['HTTPS_PROXY']=$proxy.AbsoluteUri
                    if (!$vars['HTTP_PROXY']) { $vars['HTTP_PROXY']=$proxy.AbsoluteUri }
                }
            }
        } catch { Write-Verbose 'Windows proxy policy unavailable' }
    }
    if ($vars['HTTP_PROXY'] -or $vars['HTTPS_PROXY'] -or $vars['ALL_PROXY']) {
        $local=@($vars['NO_PROXY'] -split ',' | Where-Object {$_})+@('localhost','127.0.0.1','::1')
        $vars['NO_PROXY']=($local | Select-Object -Unique) -join ','
    }
    [LyDesktopLauncher]::Start($File,$vars)
}
function Start-LyNativeClient([string]$Provider) {
    $ids = @{ Claude='Claude_pzs8sxrjxfjjc!Claude'; Antigravity='electron.app.Antigravity'; Codex='OpenAI.Codex_2p2nqsd0c76g0!App' }
    if (!$ids.ContainsKey($Provider)) { throw '未知客户端。' }
    if ($Provider -eq 'Antigravity') {
        $locations=@((Join-Path $env:LOCALAPPDATA 'Programs\antigravity\Antigravity.exe'),(Join-Path $env:ProgramFiles 'Antigravity\Antigravity.exe'))
        foreach ($programs in @([Environment]::GetFolderPath('Programs'),[Environment]::GetFolderPath('CommonPrograms'))) {
            foreach ($relative in @('Antigravity\Antigravity.lnk','Antigravity.lnk')) {
                $shortcut=Join-Path $programs $relative
                if (Test-Path -LiteralPath $shortcut -PathType Leaf) {
                    $target=(New-Object -ComObject WScript.Shell).CreateShortcut($shortcut).TargetPath
                    if ($target -and [IO.Path]::GetFileName($target) -ieq 'Antigravity.exe') { $locations+=$target }
                }
            }
        }
        foreach ($file in $locations) {
            if (Test-Path -LiteralPath $file -PathType Leaf) { Start-LyAntigravity $file; return $true }
        }
    }
    $app = Get-StartApps -ErrorAction SilentlyContinue | Where-Object AppID -eq $ids[$Provider] | Select-Object -First 1
    if ($app) {
        Start-Process -FilePath (Join-Path $env:SystemRoot 'explorer.exe') -ArgumentList ('shell:AppsFolder\'+$app.AppID) -ErrorAction Stop
        return $true
    }
    $locations = switch ($Provider) {
        'Claude' { (Join-Path $env:LOCALAPPDATA 'Programs\Claude\Claude.exe'); (Join-Path $env:LOCALAPPDATA 'AnthropicClaude\Claude.exe') }
    }
    foreach ($file in $locations) {
        if (Test-Path -LiteralPath $file -PathType Leaf) { Start-Process -FilePath $file -ErrorAction Stop; return $true }
    }
    return $false
}
function Wait-LyClientWindows([string]$Provider) {
    $windows = @(Get-LyClientWindows $Provider)
    if ($windows.Count) { return $windows }
    if ($req.quiet) { throw '需要打开客户端：客户端尚未运行。' }
    if (!(Start-LyNativeClient $Provider)) { throw "未找到已安装的 $Provider 客户端，请在此电脑安装并登录。" }
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
        Start-Sleep -Milliseconds 250
        $windows = @(Get-LyClientWindows $Provider)
        if ($windows.Count) { return $windows }
    } while ($timer.Elapsed.TotalSeconds -lt 45)
    throw "$Provider 已请求启动，45 秒内没有出现主窗口。请检查登录或启动提示。"
}
if ($StartCodex) {
    $ErrorActionPreference='Stop'
    if (!(Get-LyClientWindows 'Codex')) {
        # A CLI-only installation can still send via the local app-server.
        [void](Start-LyNativeClient 'Codex')
    }
    return
}

Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
if (!('LyComposerWindow' -as [type])) {
$composerSource = @'
using System;
using System.Runtime.InteropServices;
using System.Collections;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Text;

public static class LyDesktopLauncher {
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    private struct StartupInfo {
        public int size;
        public IntPtr reserved, desktop, title;
        public int x, y, width, height, charsX, charsY, fill, flags;
        public short show, reservedSize;
        public IntPtr reservedBytes, stdin, stdout, stderr;
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessInfo {
        public IntPtr process, thread;
        public int processId, threadId;
    }
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true, ExactSpelling=true)]
    private static extern bool CreateProcessW(string application, StringBuilder commandLine,
        IntPtr processSecurity, IntPtr threadSecurity, bool inheritHandles, uint flags,
        IntPtr environment, string directory, ref StartupInfo startup, out ProcessInfo result);
    [DllImport("kernel32.dll")]
    private static extern bool CloseHandle(IntPtr handle);

    public static void Start(string file, IDictionary environment) {
        var variables=new SortedDictionary<string,string>(StringComparer.OrdinalIgnoreCase);
        foreach(DictionaryEntry entry in environment) variables[(string)entry.Key]=(string)entry.Value;
        var block=new StringBuilder();
        foreach(var entry in variables) block.Append(entry.Key).Append('=').Append(entry.Value).Append('\0');
        // StringToHGlobalUni also appends the final terminator of the environment block.
        IntPtr data=Marshal.StringToHGlobalUni(block.ToString());
        try {
            var startup=new StartupInfo {size=Marshal.SizeOf(typeof(StartupInfo))};
            var command=new StringBuilder().Append('"').Append(file).Append('"');
            ProcessInfo child;
            // A persistent Electron process must not hold the workbench's acknowledgement pipes open.
            const uint CreateUnicodeEnvironment=0x400;
            if(!CreateProcessW(file,command,IntPtr.Zero,IntPtr.Zero,false,CreateUnicodeEnvironment,
                data,Path.GetDirectoryName(file),ref startup,out child)) {
                throw new Win32Exception(Marshal.GetLastWin32Error());
            }
            CloseHandle(child.thread);
            CloseHandle(child.process);
        } finally { Marshal.FreeHGlobal(data); }
    }
}

public static class LyComposerWindow {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll", EntryPoint="GetWindowThreadProcessId")] private static extern uint WindowPid(IntPtr hwnd, out uint process);
    // UIA can transfer foreground to a hidden Electron render child without
    // restoring its main window. Never activate a minimized or unrelated app.
    public static bool HiddenRendererTookFocus(IntPtr previous,IntPtr client) {
        var current=GetForegroundWindow();
        if(previous==IntPtr.Zero || client==IntPtr.Zero || current==IntPtr.Zero || previous==current ||
           !IsWindowVisible(previous) || IsIconic(previous) || GetAncestor(previous,2)!=previous ||
           GetAncestor(current,2)==current || IsWindowVisible(GetAncestor(current,2)))return false;
        uint pid,child,prior;
        if(WindowPid(client,out pid)==0 || WindowPid(current,out child)==0 ||
           WindowPid(previous,out prior)==0 || child!=pid || prior==pid)return false;
        return GetForegroundWindow()==current;
    }
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hwnd, int cmd);
    [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr value);
    [StructLayout(LayoutKind.Sequential)] struct Gui {
        public int size, flags;
        public IntPtr active, focus, capture, menu, move, caret;
        public int left, top, right, bottom;
    }
    [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref Gui info);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, IntPtr pid);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd, uint flag);
    [DllImport("user32.dll")] static extern IntPtr SendMessageTimeoutW(IntPtr hwnd, uint msg, IntPtr wp, IntPtr lp, uint flags, uint timeout, out UIntPtr result);
    public static IntPtr Focus(IntPtr window) {
        Gui gui=new Gui(); gui.size=Marshal.SizeOf(gui);
        if(!GetGUIThreadInfo(GetWindowThreadProcessId(window, IntPtr.Zero), ref gui) || GetAncestor(gui.focus,2)!=window) return IntPtr.Zero;
        return gui.focus;
    }
    public static void Key(IntPtr root, IntPtr target, uint message, int value) {
        if(target==IntPtr.Zero || GetForegroundWindow()!=root || Focus(root)!=target) throw new InvalidOperationException("目标窗口的焦点已改变。");
        UIntPtr result;
        if(SendMessageTimeoutW(target,message,new IntPtr(value),new IntPtr(1),2,750,out result)==IntPtr.Zero) throw new InvalidOperationException("目标窗口未响应。");
    }
}
'@
# Windows PowerShell's CodeDOM response file can lose non-ASCII TEMP paths.
# Pass Unicode argv directly to the framework compiler and load from memory.
if ($PSVersionTable.PSVersion.Major -lt 6) {
    $stem = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid().ToString('N'))
    $sourceFile = $stem + '.cs'
    $assemblyFile = $stem + '.dll'
    $compiler = Join-Path ([Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory()) 'csc.exe'
    try {
        [IO.File]::WriteAllText($sourceFile,$composerSource,[Text.UTF8Encoding]::new($true))
        & $compiler '/nologo' '/target:library' ('/out:'+$assemblyFile) $sourceFile | Out-Null
        if($LASTEXITCODE -ne 0){throw '编译本机窗口组件失败。'}
        [void][Reflection.Assembly]::Load([IO.File]::ReadAllBytes($assemblyFile))
    } finally {
        foreach($created in @($sourceFile,$assemblyFile)){
            if([IO.File]::Exists($created)){[IO.File]::Delete($created)}
        }
    }
} else { Add-Type -TypeDefinition $composerSource }
}
[void][LyComposerWindow]::SetThreadDpiAwarenessContext([IntPtr](-4))

function Enter-LyComposerLock {
    $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    $lock=[Threading.Mutex]::new($false,('Local\LangyeNativeComposer-'+$sid))
    try { $acquired=$lock.WaitOne($(if($req.quiet){1200}else{35000})) } catch [Threading.AbandonedMutexException] { $acquired=$true }
    if (!$acquired) { $lock.Dispose(); throw '另一个发送操作仍在使用客户端，消息尚未发送。' }
    return $lock
}
function Write-LySubmitMarker([string]$File) {
    if (!$File) { throw '缺少本次发送标记。' }
    $stream=[IO.File]::Open($File,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::Read)
    $stream.Dispose()
}
function Save-LySubmitReceipt([string]$File,[string]$Session) {
    [IO.File]::WriteAllText($File,$Session,[Text.UTF8Encoding]::new($false))
}
function Show-LyClient($Process) {
    if ($req.quiet) { throw '需要打开客户端：这一步需要窗口焦点，草稿已保留。' }
    $handle=$Process.MainWindowHandle
    if ([LyComposerWindow]::IsIconic($handle)) { [void][LyComposerWindow]::ShowWindowAsync($handle,9) }
    if ([LyComposerWindow]::GetForegroundWindow() -ne $handle) {
        [void][LyComposerWindow]::SetForegroundWindow($handle)
        if ([LyComposerWindow]::GetForegroundWindow() -ne $handle) {
            [void](New-Object -ComObject WScript.Shell).AppActivate($Process.Id)
        }
    }
}
function Restore-LyWindow($Previous,$Client) {
    if ($Previous -ne [IntPtr]::Zero -and $Client -ne [IntPtr]::Zero -and $Client -ne $Previous -and
        [LyComposerWindow]::GetForegroundWindow() -eq $Client -and [LyComposerWindow]::IsWindow($Previous)) {
        [void][LyComposerWindow]::SetForegroundWindow($Previous)
    }
}
function Normalize-LyText([string]$Text) {
    return ($Text -replace '\r\n?|\u2028|\u2029',[string][char]10).Trim()
}
function Read-LyComposer($Editor) {
    if (!$Editor) { throw '客户端输入框暂不可读。' }
    $v=$Editor.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
    return Normalize-LyText $v.Current.Value
}
function Wait-LySendButton($Editor,$Button,$InChat,[string]$Wanted,[int]$Milliseconds) {
    $timer=[Diagnostics.Stopwatch]::StartNew()
    do {
        if (!(& $InChat)) { throw '目标聊天已改变，消息尚未发送。' }
        $box=& $Editor
        if ($box -and (Read-LyComposer $box) -ceq $Wanted) {
            $send=& $Button
            if ($send -and $send.Current.IsEnabled) { return $send }
        }
        Start-Sleep -Milliseconds 100
    } while ($timer.ElapsedMilliseconds -lt $Milliseconds)
}
function Set-LyComposer($Process,$Editor,$Button,$InChat,[string]$Text,[string]$PreviousDraft) {
    $wanted=Normalize-LyText $Text
    if (!$wanted -or $wanted -match '[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]') { throw '消息含有无法输入的控制字符或内容为空。' }
    $inputText=$wanted.Replace([string][char]10,[string][char]0x2028)
    if (!(& $InChat)) { throw '当前窗口与目标聊天不一致。' }
    $box=& $Editor
    $initial=Read-LyComposer $box
    $prior=Normalize-LyText $PreviousDraft
    if ($initial -and $initial -cne $wanted -and $initial -cne $prior) { throw '目标聊天里有其他未发草稿，已为你保留。' }
    if ($initial -cne $wanted) {
        # Some Electron builds acknowledge SetValue without updating the composer.
        try { $box.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue($inputText) } catch {}
    }
    $waitMs=if($req.backgroundOnly){4000}else{850}
    $send=Wait-LySendButton $Editor $Button $InChat $wanted $waitMs
    if ($send) { return $send }

    if ($req.quiet) {
        if(!(& $InChat)){throw '目标聊天已切换，消息尚未发送。'}
        if((Read-LyComposer (& $Editor)) -cne $wanted){throw '后台输入框没有接收完整指令，消息尚未发送。'}
        throw '后台输入框已收到完整指令，但客户端没有启用发送按钮。消息尚未发送。'
    }
    Show-LyClient $Process
    $handle=$Process.MainWindowHandle
    $timer=[Diagnostics.Stopwatch]::StartNew()
    do {
        if (!(& $InChat)) { throw '目标聊天已切换。' }
        $box=& $Editor
        if ($box) {
            $box.SetFocus()
            Start-Sleep -Milliseconds 100
            $target=[LyComposerWindow]::Focus($handle)
            if ($box.Current.HasKeyboardFocus -and $target -ne [IntPtr]::Zero -and [LyComposerWindow]::GetForegroundWindow() -eq $handle) { break }
        }
        Start-Sleep -Milliseconds 100
    } while ($timer.Elapsed.TotalSeconds -lt 5)
    if (!$box -or !$box.Current.HasKeyboardFocus -or !$target -or $target -eq [IntPtr]::Zero -or [LyComposerWindow]::GetForegroundWindow() -ne $handle) {
        throw '系统没有把焦点交给目标输入框，消息尚未发送。'
    }
    $current=Read-LyComposer $box
    if ($current) {
        if ($current -cne $wanted -and $current -cne $prior) { throw '输入框里的草稿已更改，已为你保留。' }
        # Select only the contents of this exact editor. Never select a whole application window.
        $range=$box.GetCurrentPattern([Windows.Automation.TextPattern]::Pattern).DocumentRange
        if ((Normalize-LyText $range.GetText(-1)) -cne $current) { throw '无法核对已有草稿，消息尚未发送。' }
        $range.Select()
    }
    for ($i=0; $i -lt $inputText.Length; $i++) {
        if ($i % 32 -eq 0 -and (!(& $InChat) -or !$box.Current.HasKeyboardFocus)) { throw '输入过程中目标已变化，尚未发送。' }
        [LyComposerWindow]::Key($handle,$target,0x102,[int]$inputText[$i])
    }
    $send=Wait-LySendButton $Editor $Button $InChat $wanted 3500
    if (!$send) { throw '原生输入框或发送按钮未确认整条消息，请检查该会话是否正在生成或等待授权。' }
    return $send
}
