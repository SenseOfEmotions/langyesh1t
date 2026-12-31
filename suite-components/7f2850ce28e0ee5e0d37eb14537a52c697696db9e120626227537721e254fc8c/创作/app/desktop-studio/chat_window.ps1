param([ValidateSet('probe','send','draft','copy')][string]$Action='probe')
$ErrorActionPreference='Stop'
[Console]::InputEncoding=[Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
function Reply([string]$state,[string]$message) {
    [Console]::WriteLine((@{state=$state;message=$message} | ConvertTo-Json -Compress))
}
$attempted=$false
$clipboardWritten=$false
$dtop=$null
try {
    if($Action -eq 'copy'){
        $dtop=[Console]::In.ReadToEnd()
        if([string]::IsNullOrWhiteSpace($dtop)){Reply 'not_sent' '没有可复制的指令。';exit}
        Add-Type -AssemblyName System.Windows.Forms
        [Windows.Forms.Clipboard]::SetText($dtop)
        if([Windows.Forms.Clipboard]::GetText() -cne $dtop){Reply 'not_sent' '剪贴板写入未确认。';exit}
        $clipboardWritten=$true
    }
    $lib=Join-Path $env:USERPROFILE '.codex\skills\video-effect-presets\scripts\SideLibrary.exe'
    $sender=[Reflection.Assembly]::LoadFrom($lib).GetType('ChatRequestSender',$true)
    $flags=[Reflection.BindingFlags]'Static, NonPublic'
    $valid=$sender.GetMethod('IsCodex',$flags)
    $find=$sender.GetMethod('FindEditor',$flags)
    $send=$sender.GetMethod('Send',$flags)
    Add-Type -AssemblyName UIAutomationClient
    Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class StudioChatWindows {
    delegate bool Callback(IntPtr window, IntPtr param);
    [DllImport("user32.dll")] static extern bool EnumWindows(Callback f, IntPtr p);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr w);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr w);
    public static IntPtr[] Visible() {
        var windows=new List<IntPtr>();
        EnumWindows(delegate(IntPtr w,IntPtr p){if(IsWindowVisible(w)&&!IsIconic(w))windows.Add(w);return true;},IntPtr.Zero);
        return windows.ToArray();
    }
}
"@
    function IsHost([IntPtr]$window) {
        try {return [bool]$valid.Invoke($null,@($window))} catch {return $false}
    }
    function Editor([IntPtr]$window) {
        try {$arguments=[object[]]@($window,$null);return $find.Invoke($null,$arguments)} catch {return $null}
    }
    $foreground=[StudioChatWindows]::GetForegroundWindow()
    $window=[IntPtr]::Zero
    if(IsHost $foreground){$window=$foreground}
    else {
        $candidates=@([StudioChatWindows]::Visible() | Where-Object {(IsHost $_) -and $null -ne (Editor $_)})
        if($candidates.Count -eq 1){$window=$candidates[0]}
    }
    if($Action -eq 'probe'){
        if($window -ne [IntPtr]::Zero -and $null -ne (Editor $window)) {Reply 'ready' '已识别 Codex 对话输入框。'}
        else {Reply 'not_ready' '请在 Codex 打开接收任务的聊天。'}
        exit
    }
    $prompt=if($clipboardWritten){$dtop}else{[Console]::In.ReadToEnd()}
    if([string]::IsNullOrWhiteSpace($prompt)){Reply 'not_sent' '缺少对话任务。';exit}
    if($Action -eq 'draft' -or $clipboardWritten){
        if($window -eq [IntPtr]::Zero -or $window -ne [StudioChatWindows]::GetForegroundWindow()){Reply 'clipboard' '任务已复制。';exit}
        $editor=Editor $window
        if($null -eq $editor){Reply 'clipboard' '任务已复制。';exit}
        $pattern=$null
        if(-not $editor.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern,[ref]$pattern) -or $pattern.Current.IsReadOnly){Reply 'clipboard' '任务已复制。';exit}
        $reader=$sender.GetMethod('Read',$flags)
        if($reader.Invoke($null,@($editor,$pattern)) -ne ''){Reply 'clipboard' '任务已复制。';exit}
        $inputText=$sender.GetMethod('AsInput',$flags).Invoke($null,@($prompt))
        if($window -ne [StudioChatWindows]::GetForegroundWindow()){Reply 'clipboard' '任务已复制。';exit}
        $pattern.SetValue($inputText)
        if($reader.Invoke($null,@($editor,$pattern)) -eq $inputText.Replace([char]0x00a0,' ')){Reply 'drafted' '任务已填入聊天草稿。'}
        else{Reply 'clipboard' '任务已复制。'}
        exit
    }
    if($window -ne [IntPtr]::Zero -and $foreground -ne $window) {
        $null=[StudioChatWindows]::SetForegroundWindow($window)
    }
    $until=[DateTime]::UtcNow.AddSeconds(18)
    do {
        $front=[StudioChatWindows]::GetForegroundWindow()
        if((IsHost $front) -and ($window -eq [IntPtr]::Zero -or $window -eq $front)){
            $window=$front
            if($null -ne (Editor $window)){break}
        }
        Start-Sleep -Milliseconds 300
    }while([DateTime]::UtcNow -lt $until)
    if($window -eq [IntPtr]::Zero -or [StudioChatWindows]::GetForegroundWindow() -ne $window -or $null -eq (Editor $window)){
        Reply 'not_sent' '请打开要接收任务的 Codex 聊天，重试发送后切回该窗口。';exit
    }
    $attempted=$true
    $problem=$send.Invoke($null,@($window,$prompt))
    if($null -eq $problem){Reply 'sent' '已发到当前 Codex 对话。'}
    elseif($problem -like '*没有确认提交*'){Reply 'uncertain' $problem}
    else{Reply 'not_sent' $problem}
} catch {
    if($Action -eq 'draft' -or $clipboardWritten){Reply 'clipboard' '任务已复制。';exit}
    if($attempted){Reply 'uncertain' '未能确认发送结果。请先查看当前对话。'}
    else{Reply 'not_sent' '无法连接本机 Codex 对话。可以复制这份任务指令到聊天。'}
}