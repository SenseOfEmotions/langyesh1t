param([string]$RequestFile,[switch]$Inventory)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
trap {[Console]::Error.WriteLine($_.Exception.Message);exit 1}
if($Inventory){
 $apps=@(Get-StartApps -ErrorAction SilentlyContinue)
 $processes=@(Get-Process -ErrorAction SilentlyContinue|Where-Object MainWindowHandle -ne 0|ForEach-Object ProcessName)
 function Listed($name){[bool](@($apps|Where-Object {$_.Name -match $name}).Count -or @($processes|Where-Object {$_ -match $name}).Count)}
 $ag=(Listed '^Antigravity$') -or (Test-Path (Join-Path $env:LOCALAPPDATA 'Programs/antigravity/Antigravity.exe')) -or (Test-Path (Join-Path $env:ProgramFiles 'Antigravity/Antigravity.exe'))
 @{antigravity=$ag;claude=(Listed '^Claude(?: Desktop)?$');codex=((Listed '^(?:OpenAI[ .-]?)?Codex$') -or [bool](Get-AppxPackage -Name OpenAI.Codex -ErrorAction SilentlyContinue));deepseek=(Listed '^(?:DeepSeek(?:[ -]?(?:Harness|Desktop))?|深度求索)$')}|ConvertTo-Json -Compress;return
}
. (Join-Path $PSScriptRoot 'native-client.ps1')
$req=Get-Content -LiteralPath $RequestFile -Raw -Encoding UTF8|ConvertFrom-Json
$ae=[Windows.Automation.AutomationElement];$ct=[Windows.Automation.ControlType];$vt=[Windows.Automation.ValuePattern]::Pattern;$inv=[Windows.Automation.InvokePattern]::Pattern;$exp=[Windows.Automation.ExpandCollapsePattern]::Pattern
function WaitUi($fn,$problem,$seconds=10){$sw=[Diagnostics.Stopwatch]::StartNew();while($sw.Elapsed.TotalSeconds -lt $seconds){try{$found=& $fn;if($found){return $found}}catch{};Start-Sleep -Milliseconds 180};throw $problem}
function Els($root,$kind){$root.FindAll(4,[Windows.Automation.PropertyCondition]::new($ae::ControlTypeProperty,$kind))}
function One($root,$kind,$pattern){$list=@(Els $root $kind|Where-Object {!$_.Current.IsOffscreen -and $_.Current.Name -match $pattern});if($list.Count -eq 1){return $list[0]}}
function Val($el){$el.GetCurrentPattern($vt).Current.Value}
function Doc {foreach($d in (Els $window $ct::Document)){if((Val $d) -match '^https?://127\.0\.0\.1:\d+/(?:$|[^/].*)'){return $d}}}
function Url($d){([uri](Val $d)).GetLeftPart([UriPartial]::Path)}
function Link($addr){foreach($el in (Els (Doc) $ct::Hyperlink)){if((Url $el) -ceq $addr){return $el}}}
function Click($el){$el.GetCurrentPattern($inv).Invoke()}
function Editor {One (Doc) $ct::ComboBox '^(Message input|消息输入|消息输入框)$'}
function ModelButton {One (Doc) $ct::Button '^(Select model, current:|选择模型)'}
function Find-AgModel($familyRx) {
 $timer=[Diagnostics.Stopwatch]::StartNew();$nextRefresh=0;$refreshes=0;$optionsSince=$null
 while($timer.Elapsed.TotalSeconds -lt 45){
   $b=ModelButton
   if(!$b){Start-Sleep -Milliseconds 220;continue}
   $menu=One (Doc) $ct::Menu '^(Select model|Model|选择模型|模型)'
   if(!$menu){
     $pop=$b.GetCurrentPattern($exp)
     if($pop.Current.ExpandCollapseState -ne [Windows.Automation.ExpandCollapseState]::Expanded){$pop.Expand()}
   }else{
     if($familyRx){$row=One $menu $ct::MenuItem $familyRx;if($row){return $row}}
     $rows=@(Els $menu $ct::MenuItem|Where-Object {!$_.Current.IsOffscreen -and $_.Current.Name -match '^(Gemini|Claude|Orchestrator)\s'})
     if($rows.Count){
       if(!$familyRx){return $rows[0]}
       if($null -eq $optionsSince){$optionsSince=$timer.ElapsedMilliseconds}
       if($timer.ElapsedMilliseconds-$optionsSince -ge 1800){throw '反重力已加载模型列表，但当前账号没有所选模型。请在剪辑台重新选模型。'}
     }else{$optionsSince=$null}
     $refresh=One $menu $ct::Button '^(Refresh|Retry|刷新|重试)$'
     if(!$rows.Count -and $refresh -and $refresh.Current.IsEnabled -and $refreshes -lt 2 -and $timer.ElapsedMilliseconds -ge $nextRefresh){
       Click $refresh;$refreshes++;$nextRefresh=$timer.ElapsedMilliseconds+9000
     }
   }
   Start-Sleep -Milliseconds 220
 }
 throw '反重力暂时无法从模型服务加载列表，消息尚未发送。请查看客户端的网络连接或登录状态。'
}
function ActiveApp {Get-Process Antigravity -ErrorAction SilentlyContinue|Where-Object MainWindowHandle -ne 0}
$apps=@(ActiveApp)
$cold=$apps.Count -eq 0
if($req.inspectOnly){
 $permission=$false
 foreach($app in $apps){
   $window=$ae::FromHandle($app.MainWindowHandle);$doc=Doc
   if($doc -and ([uri](Val $doc)).AbsolutePath -eq ('/c/'+$req.id)){
    $permission=[bool](One $doc $ct::RadioButton '^(?:1\s*)?(?:Yes, allow this time|本次允许|仅允许本次|允许一次)')
    if($permission){break}
   }
 }
 @{permission=$permission}|ConvertTo-Json -Compress;return
}
$lock=Enter-LyComposerLock
$previous=[LyComposerWindow]::GetForegroundWindow()
$hwnd=[IntPtr]::Zero
try {
if($req.tuneOnly -and $req.quiet -and !$apps.Count){@{deferred=$true}|ConvertTo-Json -Compress;return}
if(!$apps.Count){$apps=@(Wait-LyClientWindows 'Antigravity')}
if($req.openClient -and !$req.id){Show-LyClient $apps[0];@{opened=$true}|ConvertTo-Json -Compress;return}
if($apps.Count -gt 1 -and $req.id){
 $matchesByChat=@(foreach($app in $apps){$window=$ae::FromHandle($app.MainWindowHandle);$d=Doc;if($d -and ([uri](Val $d)).AbsolutePath -eq ('/c/'+$req.id)){$app}})
 if($matchesByChat.Count -eq 1){$apps=$matchesByChat}
}
if($apps.Count -ne 1){throw '检测到多个反重力窗口，无法唯一确认目标。请保留本工程的窗口。'}
$client=$apps[0];$hwnd=$client.MainWindowHandle
$quiet=[bool]$req.quiet
function Use-AgWindow {
 if($req.tuneOnly -and $req.quiet){throw '后台未发送：模型设置将在下次发送时应用。'}
 if(!$req.quiet){Show-LyClient $client}
}
if(!$quiet){Use-AgWindow}
$window=$ae::FromHandle($hwnd)
if($quiet -and (!(Doc) -or !(Editor))){
 $view=Doc
 if($view -and (One $view $ct::ComboBox 'Search for conversations|搜索对话|搜索会话')){throw '反重力还停在会话搜索框。按 Esc 收起搜索后即可重试，草稿已保留。'}
 throw '反重力暂未提供后台聊天输入框，消息尚未发送。'
}
$d=WaitUi {$view=Doc;if($view -and (Editor)){return $view}} '反重力已启动，聊天界面仍未就绪。请查看客户端登录状态。' 45
$origin=([uri](Val $d)).GetLeftPart([UriPartial]::Authority)
$destination=$origin+'/'
if($req.id){if($req.id -notmatch '^[a-f0-9-]{36}$'){throw '工程会话编号无效。'};$destination+='c/'+$req.id}
if((Url $d) -cne $destination){
 $link=Link $destination
 if(!$link){
   if(!(Link ($origin+'/'))){
     $side=One $window $ct::Button '^(Toggle Sidebar|切换侧边栏)$';if($side){Click $side}
   }
   # The shell and blank composer become accessible before saved chats are hydrated.
   $seconds=if($cold){18}else{3}
   $hydrate=[Diagnostics.Stopwatch]::StartNew()
   do{$link=Link $destination;if($link){break};Start-Sleep -Milliseconds 220}while($hydrate.Elapsed.TotalSeconds -lt $seconds)
 }
 if(!$link -and $req.id){
   $expandTime=[Diagnostics.Stopwatch]::StartNew()
   do{
     $more=@(Els (Doc) $ct::Button | Where-Object {!$_.Current.IsOffscreen -and $_.Current.IsEnabled -and $_.Current.Name -match '^(?:Show \d+ More|显示另外\s*\d+\s*(?:个|项)|展开更多)$'})
     if(!$more.Count){break}
     foreach($b in $more){try{Click $b}catch{}}
     Start-Sleep -Milliseconds 300;$link=Link $destination
   }while(!$link -and $expandTime.Elapsed.TotalSeconds -lt 8)
 }
 if(!$link -and $req.id -and $req.title){
   $search=One $window $ct::Button '^(Search Conversations|搜索对话)$'
   if($search){
     Click $search
     $q=WaitUi {One (Doc) $ct::Edit 'Search|搜索'} '反重力的会话搜索未就绪。'
     $q.GetCurrentPattern($vt).SetValue(([string]$req.title -split '\r?\n')[0])
     $link=WaitUi {Link $destination} '没有找到工程绑定的聊天编号，请检查该聊天是否仍在当前账号。' 10
   }
 }
 if(!$link){throw '反重力尚未列出工程绑定的聊天编号。请核对原生聊天是否已归档。'}
 if($link.Current.IsOffscreen){$scroll=$null;if($link.TryGetCurrentPattern([Windows.Automation.ScrollItemPattern]::Pattern,[ref]$scroll)){$scroll.ScrollIntoView()}}
 Click $link
 $d=WaitUi {$d=Doc;if((Url $d) -ceq $destination){$d}} '反重力没有打开指定的会话。'
}
if($req.openClient){@{opened=$true}|ConvertTo-Json -Compress;return}
if(!$req.id -and ($req.projectAction -or $req.workspace)){
 . (Join-Path $PSScriptRoot 'native-projects.ps1')
 $binding=Select-NativeProject 'antigravity' (Doc) $req.workspace ($req.projectAction -eq 'list')
 if($req.projectAction){$binding|ConvertTo-Json -Depth 4 -Compress;return}
}
if($req.settings.model -or $req.settings.effort){
 $b=WaitUi {ModelButton} '未找到反重力模型菜单。'
 $current=$b.Current.Name -replace '^.*?[:：]\s*',''
 $family=if($req.settings.model){($req.settings.model -replace '-',' ') -replace '(\d) (\d)$','$1.$2'}else{$current -replace '\s+(Extra High|XHigh|Medium|High|Low|Max|超高|极高|中等|最高|最大|低|中|高)$',''}
 $efforts=@{low='Low|低';medium='Medium|中|中等';high='High|高';xhigh='Extra High|XHigh|超高|极高';max='Max|最高|最大'}
 $level=$efforts[[string]$req.settings.effort];$familyRx='^'+[regex]::Escape($family)+'(?:\s|$)'
 function MatchesModel($label){($label -match $familyRx) -and (!$level -or $label -match ('\s'+('(?:'+$level+')')+'$'))}
 if(!(MatchesModel $current)){
  Use-AgWindow
  $item=Find-AgModel $familyRx
  if($level){
   if($quiet){
    $expandable=$null
    if(!$item.TryGetCurrentPattern($exp,[ref]$expandable)){throw '反重力未提供后台切换此模型档位的控件，尚未发送。'}
    $expandable.Expand()
   }else{
    $item.SetFocus();Start-Sleep -Milliseconds 230
    $target=[LyComposerWindow]::Focus($hwnd)
    if($target -eq [IntPtr]::Zero -or $ae::FocusedElement.Current.ProcessId -ne $item.Current.ProcessId){throw '反重力模型菜单未获得焦点。'}
    [LyComposerWindow]::Key($hwnd,$target,0x100,39)
    [LyComposerWindow]::Key($hwnd,$target,0x101,39)
   }
   $option=WaitUi {$sub=@(Els (Doc) $ct::Menu|Where-Object {$_.Current.Name -match $familyRx});if($sub.Count -eq 1){$levels=@(Els $sub[0] $ct::RadioButton|Where-Object {$_.Current.Name -match ('^(?:'+$level+')$') -and $_.Current.IsEnabled});if($levels.Count -eq 1){$levels[0]}}} '所选模型未提供此强度。'
   Click $option
  }else{$item.GetCurrentPattern($exp).Expand()}
 }
 $b=WaitUi {$x=ModelButton;if($x -and (MatchesModel ($x.Current.Name -replace '^.*?[:：]\s*',''))){$x}} '反重力未确认模型或强度。'
}
$mb=ModelButton
if($mb -and $mb.Current.Name -match '(No Model Selected|未选择模型|尚未选择模型)'){
 Use-AgWindow
 $null=Find-AgModel $null
 $mb=ModelButton
 if($mb.Current.Name -match '(No Model Selected|未选择模型|尚未选择模型)'){throw '此客户端还没有默认模型，请在剪辑台为工程选择一个模型。'}
}
if($mb){try{$menu=$mb.GetCurrentPattern($exp);if($menu.Current.ExpandCollapseState -eq [Windows.Automation.ExpandCollapseState]::Expanded){$menu.Collapse()}}catch{}}
if((Url (Doc)) -cne $destination){throw '反重力的目标聊天已变化。'}
if($req.tuneOnly){@{applied=$true;selection=(ModelButton).Current.Name}|ConvertTo-Json -Compress;return}
if(One (Doc) $ct::Button '^(Stop generating|Stop response|Stop generation|停止生成|停止回复)$'){throw '反重力正在回复，请稍后续聊。'}
$null=WaitUi {Editor} '反重力输入框尚未就绪。'
$wanted=Normalize-LyText $req.text
$inChat={ (Url (Doc)) -ceq $destination }
$send=Set-LyComposer $client {Editor} {One (Doc) $ct::Button '^(Send message|发送消息|发送)$'} $inChat $wanted $null
if(!(& $inChat) -or (Read-LyComposer (Editor)) -cne $wanted -or !$send.Current.IsEnabled){throw '会话或草稿已变化，未发送。'}
if($binding -and (ChosenKey 'antigravity' (Doc)) -cne $binding.key){throw '项目已切换，消息尚未发送。'}
try{Write-LySubmitMarker $req.submitFile
 Click $send
 $id=WaitUi {$u=Url (Doc);if($u -match '/c/([0-9a-f-]{36})$'){ $candidate=$Matches[1];$ed=Editor;if((!$req.id -or $candidate -eq $req.id) -and $ed -and !(Val $ed).Trim()){return $candidate}}} '发送等待确认。' 22
 Save-LySubmitReceipt $req.submitFile $id
 @{sent=$true;id=$id}|ConvertTo-Json -Compress
}catch{Write-Output '{"sent":false,"uncertain":true}'}
}finally{
 if(!$req.openClient -and !$quiet){Restore-LyWindow $previous $hwnd}
 $lock.ReleaseMutex();$lock.Dispose()
}
