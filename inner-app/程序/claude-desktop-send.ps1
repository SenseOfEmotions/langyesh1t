param([Parameter(Mandatory=$true)][string]$RequestFile)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
trap { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }
. (Join-Path $PSScriptRoot 'native-client.ps1')
$req=Get-Content -Encoding UTF8 -Raw -LiteralPath $RequestFile | ConvertFrom-Json
$ae=[Windows.Automation.AutomationElement]
$vt=[Windows.Automation.ValuePattern]::Pattern
$invoke=[Windows.Automation.InvokePattern]::Pattern
function Find-One($root,$type,$names) {
  $c=[Windows.Automation.PropertyCondition]::new($ae::ControlTypeProperty,$type)
  $items=@($root.FindAll([Windows.Automation.TreeScope]::Descendants,$c)|Where-Object {$names -contains $_.Current.Name -and $_.Current.IsEnabled})
  $visible=@($items|Where-Object {!$_.Current.IsOffscreen})
  if($visible.Count -eq 1){return $visible[0]}
  if(!$visible.Count -and $items.Count -eq 1 -and $req.quiet -and [LyComposerWindow]::IsIconic($hwnd)){return $items[0]}
}
function Get-Doc {
  $c=[Windows.Automation.PropertyCondition]::new($ae::ControlTypeProperty,[Windows.Automation.ControlType]::Document)
  foreach($d in $window.FindAll([Windows.Automation.TreeScope]::Descendants,$c)){
    $v=$null
    if($d.TryGetCurrentPattern($vt,[ref]$v) -and $v.Current.Value -match '^app://localhost/epitaxy(?:[/?#]|$)'){return $d}
  }
}
function Url($doc){($doc.GetCurrentPattern($vt).Current.Value -split '[?#]',2)[0]}
function Sync-BackgroundDocument {
  $d=Get-Doc
  if(!$req.backgroundOnly){return $d}
  if([LyComposerWindow]::GetForegroundWindow() -eq $hwnd){throw 'Claude 前台正在使用，消息未发送。'}
  # A minimized Chromium renderer may expose the *previous* draft and URL
  # even to a new UIA client. Request layout on the editor without focus.
  # A second pass lets ProseMirror update its send state after the DOM.
  if([LyComposerWindow]::IsIconic($hwnd)){
    foreach($pass in 1..2){
      $editor=Find-One $d ([Windows.Automation.ControlType]::Edit) @('Prompt','提示词','提示','指令')
      if(!$editor){throw 'Claude 后台输入框尚未就绪。'}
      $editor.GetCurrentPattern([Windows.Automation.ScrollItemPattern]::Pattern).ScrollIntoView()
      Start-Sleep -Milliseconds 260
      $d=Get-Doc
    }
  }
  return $d
}
function Assert-BackgroundDraft($d){
  if([LyComposerWindow]::GetForegroundWindow() -eq $hwnd){throw 'Claude 前台正在使用，消息未发送。'}
  $controls=$d.FindAll(4,[Windows.Automation.PropertyCondition]::new($ae::ControlTypeProperty,[Windows.Automation.ControlType]::Button))
  if(@($controls|Where-Object {$_.Current.Name -match '(remove|delete) (file|attachment|image)|移除(附件|文件|图片)|删除(附件|文件|图片)'}).Count){throw 'Claude 原稿里有附件。'}
  if(@($controls|Where-Object {$_.Current.Name -in @('Stop','Stop response','停止','停止回复')}).Count){throw 'Claude 正在处理上一条消息。'}
}
function Wait-For($work,$message='Claude 控件未就绪。',$seconds=12){
  $watch=[Diagnostics.Stopwatch]::StartNew()
  while($watch.Elapsed.TotalSeconds -lt $seconds){
    try{$found=& $work;if($found){return $found}}catch{}
    Start-Sleep -Milliseconds 180
  }
  throw $message
}
$lock=Enter-LyComposerLock
$previous=[LyComposerWindow]::GetForegroundWindow()
$hwnd=[IntPtr]::Zero
$returnMinimized=$false
try {
if($req.tuneOnly -and !(Get-LyClientWindows 'Claude')){@{deferred=$true}|ConvertTo-Json -Compress;return}
$startingForSend=$req.briefWindow -and !(Get-LyClientWindows 'Claude')
if($req.backgroundOnly){
 if(!$req.quiet -or $req.openClient -or $req.briefWindow -or $req.projectAction){throw '后台请求参数无效。'}
 $clients=@(Get-LyClientWindows 'Claude')
 if(!$clients.Count){throw 'Claude 桌面未运行。'}
}else{$clients=@(Wait-LyClientWindows 'Claude')}
if($req.openClient -and !$req.session){Show-LyClient $clients[0];@{opened=$true}|ConvertTo-Json -Compress;return}
if($clients.Count -gt 1 -and $req.session){
 $matching=@(foreach($candidate in $clients){$window=$ae::FromHandle($candidate.MainWindowHandle);$d=Get-Doc;if($d -and (Url $d) -eq $req.session){$candidate}})
 if($matching.Count -eq 1){$clients=$matching}
}
if($clients.Count -ne 1){throw '检测到多个 Claude 窗口，无法唯一确认目标聊天。'}
$client=$clients[0];$hwnd=$client.MainWindowHandle
$returnMinimized=$req.briefWindow -and ($startingForSend -or [LyComposerWindow]::IsIconic($hwnd))
if($req.openClient){Show-LyClient $client}
if([LyComposerWindow]::IsIconic($hwnd) -and !$req.quiet){Show-LyClient $client}
$window=$ae::FromHandle($hwnd)
if($req.backgroundOnly){
 if([LyComposerWindow]::GetForegroundWindow() -eq $hwnd){throw 'Claude 前台正在使用，消息未发送。'}
 $originalView=Sync-BackgroundDocument
 if(!$originalView){throw 'Claude Code 后台页面未就绪。'}
 Assert-BackgroundDraft $originalView
 if($req.commitOnly){
  if((Url $originalView).TrimEnd('/') -cne ([string]$req.expectedUrl).TrimEnd('/')){throw 'Claude 目标会话在提交前发生变化。'}
  $box=Find-One $originalView ([Windows.Automation.ControlType]::Edit) @('Prompt','提示词','提示','指令')
  $send=Find-One $originalView ([Windows.Automation.ControlType]::Button) @('Send message','Send','发送消息','发送','Submit','提交')
  $modelButtons=@($originalView.FindAll(4,[Windows.Automation.PropertyCondition]::new($ae::ControlTypeProperty,[Windows.Automation.ControlType]::Button))|Where-Object {$_.Current.Name -match '^(Model|模型)[:：]'})
  $modelLabel=([string]$req.settings.model -replace '^claude-','') -replace '(\d+)-(\d+)$','$1.$2' -replace '-',' '
  if($modelButtons.Count -ne 1 -or $modelButtons[0].Current.Name -notmatch ('[:：]\s*'+[regex]::Escape($modelLabel)+'(?=\s|$)')){throw 'Claude 后台模型与所选型号不符。'}
  $value=if($box){Read-LyComposer $box}else{''};$wanted=Normalize-LyText $req.text
  if(!$box -or !$send -or !$send.Current.IsEnabled -or $value -cne $wanted){@{ready=$false}|ConvertTo-Json -Compress;return}
  $range=$box.GetCurrentPattern([Windows.Automation.TextPattern]::Pattern).DocumentRange
  if((Url (Get-Doc)).TrimEnd('/') -cne ([string]$req.expectedUrl).TrimEnd('/') -or (Read-LyComposer $box) -cne $wanted -or (Normalize-LyText $range.GetText(-1)) -cne $wanted){throw '桌面草稿在提交前发生变化。'}
  Assert-BackgroundDraft (Get-Doc)
  Write-LySubmitMarker $req.submitFile
  $send.GetCurrentPattern($invoke).Invoke()
  @{invoked=$true;uncertain=$true}|ConvertTo-Json -Compress;return
 }
 $oldBox=Find-One $originalView ([Windows.Automation.ControlType]::Edit) @('Prompt','提示词','提示','指令')
 if(!$oldBox){throw 'Claude 输入框未就绪。'}
 $priorText=Read-LyComposer $oldBox
 $onTarget=if($req.session){(Url $originalView) -ceq $req.session}else{(Url $originalView).TrimEnd('/') -ceq 'app://localhost/epitaxy'}
 if($priorText -and (!$onTarget -or $priorText -cne (Normalize-LyText $req.text))){throw 'Claude 有未处理的草稿。'}
}
if($req.sameViewOnly){
 $doc=Get-Doc
 if(!$req.quiet -or !$req.session -or !$doc -or (Url $doc) -ne $req.session){throw 'Claude 原聊天没有提供可在后台使用的输入框。本次没有发送，草稿已保留。'}
 if([LyComposerWindow]::IsIconic($hwnd)){throw '这条 Claude 原聊天尚未接入后台连接器。窗口已最小化，消息未发送，原草稿已保留。'}
}
if($req.quiet -and !(Get-Doc) -and !(Find-One $window ([Windows.Automation.ControlType]::RadioButton) @('Code','代码'))){throw 'Claude 桌面暂未提供后台输入框。消息已保留，请确认 Claude Code 已登录。'}
$refreshWindow={
 $client.Refresh()
 $current=$client.MainWindowHandle
 if($current -eq [IntPtr]::Zero){return}
 $script:hwnd=$current
 $script:window=$ae::FromHandle($current)
}
$surface=Wait-For {
 & $refreshWindow
 $d=Get-Doc;if($d){return $d}
 Find-One $window ([Windows.Automation.ControlType]::RadioButton) @('Code','代码')
} 'Claude 已启动，尚未进入 Code 界面。请查看登录窗口。' 45
if($surface.Current.ControlType -eq [Windows.Automation.ControlType]::Document){$doc=$surface}
else{if($req.sameViewOnly){throw '原聊天已切换，本次未发送。'};if(!$req.quiet){Show-LyClient $client};$surface.GetCurrentPattern($invoke).Invoke();$doc=Wait-For {& $refreshWindow;Get-Doc} 'Claude 已打开，但本机 Code 页面尚未就绪。请确认桌面端 Code 页能打开工程。消息尚未发送。' 55}
if($req.session){
  if($req.session -notmatch '^app://localhost/epitaxy/local_[0-9a-f-]{36}$'){throw '工程没有有效的 Claude 会话编号。'}
  if((Url $doc) -ne $req.session){
    if($req.sameViewOnly){throw '原聊天已切换，本次未发送。'}
    function ById($id){
      $item=$window.FindFirst([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.PropertyCondition]::new($ae::AutomationIdProperty,$id))
      if($item -and $item.Current.IsEnabled -and (!$item.Current.IsOffscreen -or ($req.quiet -and [LyComposerWindow]::IsIconic($hwnd)))){return $item}
    }
    $searchBox=ById 'command-palette-input'
    if(!$searchBox){
      $search=Find-One $window ([Windows.Automation.ControlType]::Button) @('Search','搜索')
      if(!$search){
        $show=Find-One $window ([Windows.Automation.ControlType]::Button) @('Show sidebar','显示侧边栏')
        if($show){$show.GetCurrentPattern($invoke).Invoke()}
        $search=Wait-For {Find-One $window ([Windows.Automation.ControlType]::Button) @('Search','搜索')} '未找到 Claude 会话搜索。'
      }
      $search.GetCurrentPattern($invoke).Invoke()
      $searchBox=Wait-For {ById 'command-palette-input'} 'Claude 会话搜索没有打开。'
    }
    $rowId='command-palette-item-'+($req.session -split '/')[-1]
    $link=ById $rowId
    if(!$link -and $req.title){
      $searchBox.GetCurrentPattern($vt).SetValue($req.title)
    }
    $link=Wait-For {ById $rowId} '找不到这个工程保存的 Claude 会话，请确认该聊天仍在此电脑上。'
    $link.GetCurrentPattern($invoke).Invoke()
    $doc=Wait-For {$d=Sync-BackgroundDocument;if($d -and (Url $d) -eq $req.session){return $d}} '工程会话编号不匹配，已停止发送。'
  }
}else{
  if((Url $doc).TrimEnd('/') -ne 'app://localhost/epitaxy') {
    $new=Find-One $doc ([Windows.Automation.ControlType]::Button) @('New','新建','新建会话')
    if(!$new){throw '请在 Claude Code 中点「新建」，再从剪辑台发送。'}
    $new.GetCurrentPattern($invoke).Invoke()
    $doc=Wait-For {$d=Sync-BackgroundDocument;if($d -and (Url $d).TrimEnd('/') -eq 'app://localhost/epitaxy'){return $d}}
  }
}
if($req.openClient){@{opened=$true}|ConvertTo-Json -Compress;return}
$expectedUrl=Url $doc
if(!$req.session -and $req.workspace.key -eq 'active-folder'){
 . (Join-Path $PSScriptRoot 'native-projects.ps1')
 $currentFolder=ChosenKey 'claude' $doc
 if(!$currentFolder -or ![IO.Path]::IsPathRooted($currentFolder)){throw '需要打开客户端：请先在 Claude Code 选择一个工作文件夹。'}
 $binding=@{key=$currentFolder}
}elseif(!$req.session -and ($req.projectAction -or $req.workspace)){
 . (Join-Path $PSScriptRoot 'native-projects.ps1')
 $binding=Select-NativeProject 'claude' $doc $req.workspace ($req.projectAction -eq 'list')
 if($req.projectAction){$binding|ConvertTo-Json -Depth 4 -Compress;return}
}
function MenuControl($root,$type,$pattern){
 $filter=[Windows.Automation.PropertyCondition]::new($ae::ControlTypeProperty,$type)
 $matchesFound=@($root.FindAll(4,$filter)|Where-Object {$_.Current.Name -match $pattern})
 $onScreen=@($matchesFound|Where-Object {!$_.Current.IsOffscreen})
 if($onScreen.Count -eq 1){return $onScreen[0]};if($matchesFound.Count -eq 1){return $matchesFound[0]}
}
function ModelButton { MenuControl (Get-Doc) ([Windows.Automation.ControlType]::Button) '^(Model|模型)[:：]' }
$expand=[Windows.Automation.ExpandCollapsePattern]::Pattern
function Open-ModelMenu {
 $deadline=[Diagnostics.Stopwatch]::StartNew()
 while($deadline.Elapsed.TotalSeconds -lt 40){
  $opened=MenuControl (Get-Doc) ([Windows.Automation.ControlType]::Menu) '^(Model|模型)[:：]'
  if($opened -and !$opened.Current.IsOffscreen){return $opened}
  try{
   $trigger=ModelButton
   $ex=$trigger.GetCurrentPattern($expand)
   if($ex.Current.ExpandCollapseState -eq [Windows.Automation.ExpandCollapseState]::Expanded){$ex.Collapse()}
   if(!$req.quiet){try{$trigger.SetFocus()}catch{}};$ex.Expand()
   return Wait-For {MenuControl (Get-Doc) ([Windows.Automation.ControlType]::Menu) '^(Model|模型)[:：]'} '正在打开模型菜单。' 4
  }catch{$lastProblem=$_.Exception.Message;Start-Sleep -Milliseconds 500}
 }
 throw ('Claude 模型菜单没有打开：'+$lastProblem)
}
function Choose-Row($row){
 if(!$row){throw 'Claude 客户端没有提供所选模型或强度。'}
 $sc=$null;if($row.TryGetCurrentPattern([Windows.Automation.ScrollItemPattern]::Pattern,[ref]$sc)){$sc.ScrollIntoView()}
 $row.GetCurrentPattern($invoke).Invoke()
}
$settings=$req.settings
if($req.backgroundOnly -and $req.stageOnly -and !$settings.model){
  $label=(ModelButton).Current.Name
  if($label -notmatch '[:：]\s*(opus|sonnet|haiku|fable)\s+(\d+)(?:\.(\d+))?(?=\s|$)'){throw 'Claude 后台模型无法核实。'}
  $settings.model='claude-'+$Matches[1].ToLowerInvariant()+'-'+$Matches[2]
  if($Matches[3]){$settings.model+='-'+$Matches[3]}
}
if($settings.model -or $settings.effort){
 if((Url (Get-Doc)) -ne $expectedUrl){throw 'Claude 已切换聊天，设置没有应用。'}
 if($settings.model){
  $id=[string]$settings.model
  $modelName=if($id -match '^claude-(opus|sonnet|haiku|fable)-(\d+)(?:-(\d+))?$'){
   $family=$Matches[1];$version=$Matches[2];if($Matches[3]){$version+='.'+$Matches[3]};$family+' '+$version
  }else{$id}
  $modelRx='(?:'+[regex]::Escape($modelName)+'|'+[regex]::Escape($id)+')(?=\s|$)'
  $button=ModelButton
  if($button.Current.Name -notmatch ('[:：]\s*'+$modelRx)){
   if($req.backgroundOnly){throw 'Claude 后台模型与所选型号不符。'}
   if($req.sameViewOnly){throw 'Claude 原窗口没有确认所选模型，本次未发送。'}
   if(Find-One (Get-Doc) ([Windows.Automation.ControlType]::Button) @('Stop','停止')){throw 'Claude 正在执行任务，结束后再换模型。'}
   $menu=Open-ModelMenu
   $row=MenuControl $menu ([Windows.Automation.ControlType]::RadioButton) ('^'+$modelRx+'(?!\s*\()')
   Choose-Row $row
   $script:switchConfirmed=$false
   $null=Wait-For {
    $d=Get-Doc
    if((Url $d) -ne $expectedUrl){return}
    $b=ModelButton;if($b -and $b.Current.Name -match ('[:：]\s*'+$modelRx)){return $b}
    $confirm=Find-One $d ([Windows.Automation.ControlType]::Button) @('Switch model','切换模型')
    if($confirm -and !$script:switchConfirmed){
     $visible=$d.GetCurrentPattern([Windows.Automation.TextPattern]::Pattern).DocumentRange.GetText(-1)
     if($visible -match $modelRx){$script:switchConfirmed=$true;$confirm.GetCurrentPattern($invoke).Invoke()}
    }
   } 'Claude 未确认模型变更。'
  }
 }
 if($settings.effort){
  $efforts=@{low='Low|低';medium='Medium|中';high='High|高';xhigh='XHigh|Extra High|Extra-High|超高';max='Max|最大'}
  $choice=$efforts[[string]$settings.effort];if(!$choice){throw '未知 Claude 强度。'}
  $levelRx='(?:'+$choice+')'
  $button=ModelButton
  if($button.Current.Name -notmatch ('\s'+$levelRx+'$')){
   if($req.sameViewOnly){throw 'Claude 原窗口没有确认所选强度，本次未发送。'}
   $menu=Open-ModelMenu
   $item=MenuControl $menu ([Windows.Automation.ControlType]::MenuItem) '^(Effort|思考强度|强度)'
   if(!$item){throw '该模型没有可设置的思考强度。'}
   $item.GetCurrentPattern([Windows.Automation.ScrollItemPattern]::Pattern).ScrollIntoView()
   $ex=$item.GetCurrentPattern($expand);if($ex.Current.ExpandCollapseState -ne [Windows.Automation.ExpandCollapseState]::Expanded){$ex.Expand()}
   $sub=Wait-For {MenuControl (Get-Doc) ([Windows.Automation.ControlType]::Menu) '^(Effort|思考强度|强度)'} '强度菜单没有打开。'
   Choose-Row (MenuControl $sub ([Windows.Automation.ControlType]::RadioButton) ('^'+$levelRx+'(?:\s|$)'))
   $null=Wait-For {$b=ModelButton;if($b.Current.Name -match ('\s'+$levelRx+'$')){return $b}} 'Claude 未确认思考强度。'
  }
 }
 $button=ModelButton
 if(($settings.model -and $button.Current.Name -notmatch ('[:：]\s*'+$modelRx)) -or (Url (Get-Doc)) -ne $expectedUrl){throw 'Claude 模型或目标会话已更改。'}
 $ex=$button.GetCurrentPattern($expand);if($ex.Current.ExpandCollapseState -eq [Windows.Automation.ExpandCollapseState]::Expanded){$ex.Collapse()}
}
if($req.tuneOnly){@{applied=$true;session=$expectedUrl;selection=(ModelButton).Current.Name}|ConvertTo-Json -Compress;return}
function ClaudeEditor {Find-One (Get-Doc) ([Windows.Automation.ControlType]::Edit) @('Prompt','提示词','提示','指令')}
function ClaudeSend {Find-One (Get-Doc) ([Windows.Automation.ControlType]::Button) @('Send message','Send','发送消息','发送','Submit','提交')}
function Assert-PlainClaudeEditor {
  $buttons=(Get-Doc).FindAll(4,[Windows.Automation.PropertyCondition]::new($ae::ControlTypeProperty,[Windows.Automation.ControlType]::Button))
  if(@($buttons|Where-Object {$_.Current.Name -match '(remove|delete) (file|attachment|image)|移除(附件|文件|图片)|删除(附件|文件|图片)'}).Count){throw 'Claude 输入框里还有附件，请先处理原聊天的附件。'}
}
function Read-DraftValue {
  if((Url (Get-Doc)) -cne $expectedUrl){throw 'Claude 已切换聊天，草稿备份已保留。'}
  $box=ClaudeEditor
  $box.GetCurrentPattern($vt).Current.Value
}
function Set-DraftText([string]$before,[string]$after) {
  $box=ClaudeEditor
  if((Read-DraftValue) -cne $before){throw 'Claude 草稿刚刚被编辑，请稍后重试。'}
  Show-LyClient $client
  $box.SetFocus()
  $target=Wait-For {if($box.Current.HasKeyboardFocus -and [LyComposerWindow]::GetForegroundWindow() -eq $hwnd){$h=[LyComposerWindow]::Focus($hwnd);if($h -ne [IntPtr]::Zero){$h}}} 'Claude 输入框未取得焦点。' 3
  $range=$box.GetCurrentPattern([Windows.Automation.TextPattern]::Pattern).DocumentRange
  if((Read-DraftValue) -cne $before -or (Normalize-LyText $range.GetText(-1)) -cne (Normalize-LyText $before)){throw '无法安全选中这份草稿，原文已保留。'}
  $range.Select()
  if(!$after.Length){
    [LyComposerWindow]::Key($hwnd,$target,0x100,8)
    [LyComposerWindow]::Key($hwnd,$target,0x101,8)
  }else{
    $inputText=$after.Replace("`r`n","`n").Replace("`n",[string][char]0x2028)
    foreach($ch in $inputText.ToCharArray()){
      if(!$box.Current.HasKeyboardFocus){throw '输入焦点已变化，草稿备份已保留。'}
      [LyComposerWindow]::Key($hwnd,$target,0x102,[int]$ch)
    }
  }
}
function Restore-Draft($slot) {
  $bytes=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($slot),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
  $saved=[Text.Encoding]::UTF8.GetString($bytes)|ConvertFrom-Json
  if($saved.session -cne $expectedUrl){throw '草稿备份与当前会话不一致。'}
  $current=[string](Read-DraftValue)
  if($current -cne $saved.original){
    if((Normalize-LyText $current) -and (Normalize-LyText $current) -cne $saved.staged){throw 'Claude 输入框中出现新内容，原草稿备份已保留。'}
    Assert-PlainClaudeEditor
    Set-DraftText $current $saved.original
    $null=Wait-For {if([string]::Equals([string](Read-DraftValue),$saved.original,[StringComparison]::Ordinal)){return $true}} '草稿尚未逐字恢复，已保留本机备份。' 3
  }
  [IO.File]::Delete($slot)
}
if(Find-One (Get-Doc) ([Windows.Automation.ControlType]::Button) @('Stop','Stop response','停止','停止回复')){throw 'Claude 正在处理上一条消息，尚未发送。'}
$null=Wait-For {ClaudeEditor} 'Claude 输入框暂不能编辑。请查看客户端是否在等待授权。'
$wanted=Normalize-LyText $req.text
$inChat={ (Url (Get-Doc)) -eq $expectedUrl }
$draftSlot=$null
try {
if($req.briefWindow){
  Assert-PlainClaudeEditor
  $raw=[string](Read-DraftValue)
  if($req.session){
    Add-Type -AssemblyName System.Security
    $draftRoot=Join-Path $env:LOCALAPPDATA 'LangyeStudio\AgentBridge\claude-drafts'
    $slot=Join-Path $draftRoot (($req.session -split '/')[-1]+'.send.bin')
    if([IO.File]::Exists($slot)){Restore-Draft $slot;$raw=[string](Read-DraftValue)}
    if((Normalize-LyText $raw) -and (Normalize-LyText $raw) -cne $wanted){
      $original=@{session=$expectedUrl;original=$raw;staged=$wanted}|ConvertTo-Json -Compress
      $protected=[Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($original),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
      [void][IO.Directory]::CreateDirectory($draftRoot)
      $temp=Join-Path $draftRoot ([guid]::NewGuid().ToString('N')+'.tmp')
      try{[IO.File]::WriteAllBytes($temp,$protected);[IO.File]::Move($temp,$slot)}finally{if([IO.File]::Exists($temp)){[IO.File]::Delete($temp)}}
      $draftSlot=$slot
      Set-DraftText $raw ''
      $null=Wait-For {if(!(Normalize-LyText (Read-DraftValue))){return $true}} 'Claude 未确认已暂存原草稿。' 3
    }
  }
}
if($req.backgroundOnly){
 Assert-PlainClaudeEditor
 $priorText=Read-LyComposer (ClaudeEditor)
 if($priorText -and $priorText -cne $wanted){throw 'Claude 目标会话有未发送草稿。'}
}
if($req.stageOnly -and $req.backgroundOnly){
 Assert-BackgroundDraft (Get-Doc)
 if(!(& $inChat)){throw '目标会话已改变。'}
 $box=ClaudeEditor
 if((Read-LyComposer $box) -cne $wanted){
  $box.GetCurrentPattern($vt).SetValue($wanted.Replace([string][char]10,[string][char]0x2028))
 }
 @{staged=$true;view=$expectedUrl;model=$settings.model}|ConvertTo-Json -Compress;return
}
try{$send=Set-LyComposer $client {ClaudeEditor} {ClaudeSend} $inChat $wanted $req.previousDraft}
catch{
 if($req.backgroundOnly -and (& $inChat) -and (Read-LyComposer (ClaudeEditor)) -ceq $wanted){
   (ClaudeEditor).GetCurrentPattern($vt).SetValue(' ')
 }
 throw
}
if(!(& $inChat) -or (Read-LyComposer (ClaudeEditor)) -cne $wanted -or !$send.Current.IsEnabled){throw '目标聊天或草稿已变化，消息尚未发送。'}
if($binding -and !(SameProjectKey 'claude' (ChosenKey 'claude' (Get-Doc)) $binding.key)){throw '项目文件夹已切换，消息尚未发送。'}
# Send only through the confirmed Claude element; never type Enter into the foreground window.
try{
  Write-LySubmitMarker $req.submitFile
  $send.GetCurrentPattern($invoke).Invoke()
  if($req.backgroundOnly){
    # A minimized renderer may keep exposing its old URL after delivery.
    # The caller verifies the written native transcript, including the model.
    @{invoked=$true;uncertain=$true}|ConvertTo-Json -Compress;return
  }
  $session=Wait-For {
    $d=Get-Doc
    if(!$d){return}
    $urlNow=Url $d
    if($urlNow -notmatch '^app://localhost/epitaxy/local_[a-f0-9-]{36}$' -or ($req.session -and $urlNow -ne $req.session)){return}
    $after=Find-One $d ([Windows.Automation.ControlType]::Edit) @('Prompt','提示词','提示','指令')
    if($after -and !(Read-LyComposer $after)){return $urlNow}
  } '未确认发送。' 18
}catch{Write-Output '{"sent":false,"uncertain":true}';return}
Save-LySubmitReceipt $req.submitFile $session
@{sent=$true;session=$session}|ConvertTo-Json -Compress
}finally{if($draftSlot){Restore-Draft $draftSlot}}
}finally{
 if($req.backgroundOnly -and [LyComposerWindow]::HiddenRendererTookFocus($previous,$hwnd)){
  try{
   [void][LyComposerWindow]::SetForegroundWindow($previous)
   if([LyComposerWindow]::HiddenRendererTookFocus($previous,$hwnd)){
    $prior=$ae::FromHandle($previous)
    if(!$prior.Current.IsOffscreen -and [LyComposerWindow]::HiddenRendererTookFocus($previous,$hwnd)){$prior.SetFocus()}
   }
  }catch{}
 }
 if(!$req.openClient -and !$req.quiet -and $req.projectAction -ne 'openFolder'){Restore-LyWindow $previous $hwnd}
 if($returnMinimized -and [LyComposerWindow]::IsWindow($hwnd)){[void][LyComposerWindow]::ShowWindowAsync($hwnd,7)}
 $lock.ReleaseMutex();$lock.Dispose()
}
