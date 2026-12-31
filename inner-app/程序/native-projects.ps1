# Run only on the native new-chat page. Existing chats keep their own project.
function ProjectButton($provider,$doc){
 $pattern=if($provider -eq 'claude'){'^(Folder:|文件夹[:：]|Select folder|选择文件夹)'}else{'^(Select project, current:|选择项目[，,:：])'}
 $allowHidden=$provider -eq 'claude' -and $req.quiet -and [LyComposerWindow]::IsIconic($hwnd)
 $matchesFound=@($doc.FindAll(4,[Windows.Automation.PropertyCondition]::new($ae::ControlTypeProperty,[Windows.Automation.ControlType]::Button))|Where-Object {$_.Current.Name -match $pattern -and $_.Current.IsEnabled -and ($allowHidden -or !$_.Current.IsOffscreen)})
 if($matchesFound.Count -eq 1){return $matchesFound[0]}
}
function ChosenKey($provider,$doc){
 if($provider -eq 'claude'){return ((ProjectButton $provider $doc).Current.Name -replace '^(Folder|文件夹)[:：]\s*','')}
 $url=$doc.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value
 if($url -match '[?&]project=([^&#]+)'){return [uri]::UnescapeDataString($Matches[1])}
}
function SameProjectKey($provider,$first,$second){
 if($provider -ne 'claude'){return $first -ceq $second}
 if(!$first -or !$second -or ![IO.Path]::IsPathRooted($first) -or ![IO.Path]::IsPathRooted($second)){return $false}
 try{return [StringComparer]::OrdinalIgnoreCase.Equals([IO.Path]::GetFullPath($first).TrimEnd('\'),[IO.Path]::GetFullPath($second).TrimEnd('\'))}catch{return $false}
}
function Select-NativeProject($provider,$doc,$choice,$list){
 $button=ProjectButton $provider $doc
 if(!$button){throw '未找到新聊天的项目选择器，请打开桌面端的新聊天页。'}
 $getDoc=if($provider -eq 'claude'){{Get-Doc}}else{{Doc}}
 $initial=ChosenKey $provider $doc
 $expand=$button.GetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern)
 if(!$list -and $choice.key -and (SameProjectKey $provider $initial $choice.key)){
   if($expand.Current.ExpandCollapseState -eq [Windows.Automation.ExpandCollapseState]::Expanded){$expand.Collapse()}
   return @{name=$choice.name;key=$initial}
 }
 if(!$list){
   $field=if($provider -eq 'claude'){Find-One $doc ([Windows.Automation.ControlType]::Edit) @('Prompt','提示词','提示','指令')}else{Editor}
   if($field -and $field.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value.Trim()){throw '新聊天已有草稿，请先处理后再切换项目。'}
 }
 if($expand.Current.ExpandCollapseState -ne [Windows.Automation.ExpandCollapseState]::Expanded){$expand.Expand()}
 try{
  if($provider -eq 'claude' -and $req.projectAction -eq 'openFolder'){
    $row=Wait-For {Find-One $doc ([Windows.Automation.ControlType]::MenuItem) @('Open folder…','Open folder...','打开文件夹…','打开文件夹...','打开文件夹')} '请在 Claude Code 的文件夹菜单中打开项目文件夹。'
    $row.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
    return @{opened=$true}
  }
  $watch=[Diagnostics.Stopwatch]::StartNew();$snapshot=$null;$stableSince=0;$match=@()
  do{
   $options=@();$match=@();$doc=& $getDoc
   if(!$doc){Start-Sleep -Milliseconds 180;continue}
   try{
   $kind=if($provider -eq 'claude'){[Windows.Automation.ControlType]::RadioButton}else{[Windows.Automation.ControlType]::MenuItem}
   foreach($el in $doc.FindAll(4,[Windows.Automation.PropertyCondition]::new($ae::ControlTypeProperty,$kind))){
    $name=$el.Current.Name;if(!$el.Current.IsEnabled -or ($el.Current.IsOffscreen -and !($provider -eq 'claude' -and $req.quiet -and [LyComposerWindow]::IsIconic($hwnd)))){continue}
    if($provider -eq 'claude'){
     $key=$el.Current.HelpText;if(!$key -or ![IO.Path]::IsPathRooted($key)){continue}
    }else{
     if($name -notmatch '\s+(Project Settings|项目设置)$'){continue};$name=$name -replace '\s+(Project Settings|项目设置)$','';$key=''
    }
    $options+=@{name=$name;key=$key;el=$el}
   }
   }catch [Windows.Automation.ElementNotAvailableException]{Start-Sleep -Milliseconds 180;continue}
   $match=@($options|Where-Object {if($provider -eq 'claude'){SameProjectKey $provider $_.key $choice.key}else{$_.name -ceq $choice.name -or ($choice.key -eq 'outside-of-project' -and $_.name -match '^(Outside of Project|Outside of projects|项目外|项目之外|不在项目中)$')}})
   $signature=($options|ForEach-Object {$_.name+'|'+$_.key}) -join [char]10
   if($signature -cne $snapshot){$snapshot=$signature;$stableSince=$watch.ElapsedMilliseconds}
   if($watch.ElapsedMilliseconds-$stableSince -ge 350 -and (($list -and $options.Count) -or (!$list -and $match.Count -eq 1))){break}
   Start-Sleep -Milliseconds 150
  }while($watch.Elapsed.TotalSeconds -lt 6)
  if($list){return @{projects=@($options|ForEach-Object {@{name=$_.name;key=$_.key}})}}
  if(!$match.Count){throw '桌面项目菜单未列出已保存的项目，请用「选择项目」刷新列表。'}
  if($match.Count -gt 1){throw '桌面菜单中有多个匹配的项目，请核对后重新选择。'}
  $match[0].el.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
  $watch.Restart()
  while($watch.Elapsed.TotalSeconds -lt 7){
   $d=& $getDoc;$selected=ChosenKey $provider $d
   if($provider -eq 'claude'){$ok=SameProjectKey $provider $selected $match[0].key}
   else{$label=(ProjectButton $provider $d).Current.Name;$ok=($label -replace '^.*?[:：]\s*','') -ceq $match[0].name -and ($selected -eq 'outside-of-project' -or $selected -match '^[a-f0-9-]{36}$') -and (!$choice.key -or $choice.key -ceq $selected)}
   if($ok){return @{name=$match[0].name;key=$selected}}
   Start-Sleep -Milliseconds 130
  }
  throw '桌面端未确认所选项目，消息尚未发送。'
 }finally{try{if($expand.Current.ExpandCollapseState -eq [Windows.Automation.ExpandCollapseState]::Expanded){$expand.Collapse()}}catch{}}
}

