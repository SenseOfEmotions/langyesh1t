"use strict";

let draftAccount="默认账号",pickScopes={},attached=new Set(),assetCatalog=[],uploading=false;
let plan=null,planScope="",styleScope="",styleMenu=null,lastRead=null;
let editing=null,role="voice",tab="library",filterTrack="",filterAuthor="",stylePoll,modalBusy=false;
const writingAccount=()=>$("writeAccount").value.trim()||"默认账号";
const scopeKey=(cat,account)=>JSON.stringify([cat,account]);
const activeKey=()=>scopeKey($("writeCat").value,writingAccount());
const uniq=list=>[...new Set(list)];
const voiceModes={track:"一个赛道的本人稿",all:"整个账号的本人口吻",pick:"只用我选的样稿",off:"本次不用口吻样稿"};
const caseModes={auto:"按选题推荐",track:"按赛道取案例",pick:"只用我选的案例",off:"本次不用案例"};

function currentPicks(cat=$("writeCat").value,account=writingAccount()){
 const key=scopeKey(cat,account);
 return pickScopes[key]||(pickScopes[key]={});
}
function hasWritingChoices(){
 const picks=currentPicks();
 return Boolean($("brief").value.trim()||picks.rankedTopic||picks.contentMode||picks.voiceMode||picks.assets?.length||picks.platform||picks.styleId&&styleMenu&&picks.styleId!==styleMenu.default);
}
function rows(){
 const notes=(state?.notes||[]).filter(n=>canReference(n)&&(n.kind==="本人作品"||n.kind==="同行参考"||n.approved));
 return [...notes,...assetCatalog.map(a=>({id:"asset:"+a.id,title:a.name,kind:a.account?"本人作品":"同行参考",
  account:a.account||"",author:a.author||"",category:a.category||"未分类",spoken:a.chars>0,origin:a.origin||"video",frames:a.frames,hasOriginal:!!a.hasOriginal}))];
}
function ownRows(){return rows().filter(n=>(n.kind==="本人作品"||n.approved)&&n.account===writingAccount()&&n.spoken!==false);}
function authorOf(n){return n.kind==="同行参考"?(n.author||"未标作者"):(n.account||"默认账号");}
function renderAccounts(){
 const names=uniq(["默认账号",writingAccount(),...rows().filter(n=>n.kind==="本人作品"||n.approved).map(n=>n.account||"默认账号"),...Object.keys(pickScopes).map(k=>JSON.parse(k)[1])]);
 $("writerAccounts").replaceChildren(...names.map(a=>new Option(a,a)));
}
function activateScope(){
 plan=null;planScope="";styleScope="";attached=new Set(currentPicks().assets||[]);
 drawTopic();
 $("editorPrefs").hidden=true;
 $("voiceSummary").textContent="正在读取这个账号的样稿…";$("caseSummary").textContent="正在匹配案例…";
 renderRefs(state.notes);
}
$("writeAccount").onchange=()=>{$("writeAccount").value=writingAccount();activateScope();rememberDraft();recoverVideos().catch(e=>uploadMessage(e.message));};
$("writePlatform").onchange=()=>{currentPicks().platform=$("writePlatform").value;rememberDraft();};
function drawTopic(){
 const scope=currentPicks(),lead=scope.rankedTopic,box=$("rankedTopic");
 $("writePlatform").value=scope.platform||"抖音";box.hidden=!lead;box.replaceChildren();
 if(!lead)return;
 const info=el("div","");info.append(el("strong",lead.title),el("small",lead.caption||"来自高赞作品榜 · 选题线索"));
 box.append(info,labelButton("移除选题",()=>{delete scope.rankedTopic;drawTopic();rememberDraft();scheduleSources();}));
}
function startFromRank(item,job){
 // Keep the creator's active brief and its choices together when another topic is brought in.
 if(!hasWritingChoices()&&state.categories.includes(job.category))$("writeCat").value=job.category;
 const dest=currentPicks();
 if(dest.rankedTopic&&dest.rankedTopic.work!==item.id&&!confirm("用这条作品替换本次榜单选题？已写的创作想法会保留。"))return;
 dest.rankedTopic={job:job.id,work:item.id,title:item.title,caption:[item.platform,item.author,item.metrics.点赞.toLocaleString("zh-CN")+" 赞",item.at?.slice(0,10)+" 记录"].filter(Boolean).join(" · ")};
 setView("desk");$("writeKind").value="按我口吻写稿";$("writeKind").onchange();activateScope();rememberDraft();$("brief").focus();
}
$("useIntakeLink").onclick=async()=>{
 const share=$("dyUrl").value.trim();
 if(!share){$("dyUrl").focus();$("dyFeedback").textContent="先粘贴要参考的作品链接。";return;}
 if(!hasWritingChoices())$("writeCat").value=$("dyCat").value;
 setView("desk");activateScope();await openPicker("content","link");
 if($("refDlg").open){$("quickLink").value=share;$("linkHot").checked=true;$("extractCopy").click();}
};

async function getPlan(){
 const version=++sourceVersion,cat=$("writeCat").value,account=writingAccount(),scope=activeKey();
 const picks=currentPicks();
 if(styleScope!==scope){
  const q=new URLSearchParams({account,category:cat});
  const menu=await api("writing/styles?"+q);
  if(scope!==activeKey())throw Error("创作账号或赛道已切换，请重试。");
  styleMenu=menu;styleScope=scope;
  if(!menu.profiles.some(p=>p.id===picks.styleId))picks.styleId=menu.default;
  $("styleSelect").replaceChildren(...menu.profiles.map(p=>new Option(p.name,p.id)));$("styleSelect").value=picks.styleId;
 }
 const result=await api("writing/preview",{category:cat,account,brief:$("brief").value,selection:picks,assets:picks.assets||[]});
 if(scope===activeKey()&&version===sourceVersion){plan=result;planScope=scope;drawOverview();}
 return result;
}
function scheduleSources(){
 clearTimeout(sourceTimer);sourceVersion++;
 sourceTimer=setTimeout(()=>getPlan().catch(e=>{$("voiceSummary").textContent=e.message;}),220);
}
function drawOverview(){
 if(!plan)return;
 drawTopic();
 const notes=plan.editorFeedback||[],panel=$("editorPrefs"),body=$("editorPrefsBody");
 panel.hidden=!notes.length;
 if(body.dataset.snapshot!==JSON.stringify(notes)){
  body.dataset.snapshot=JSON.stringify(notes);body.replaceChildren();
  for(const note of notes){
   const title=el("strong",note.scope),link=el("a","在 Obsidian 编辑");
   linkObsidianNote(link,note.note);
   body.append(title,el("p",note.text.replace(/^## /gm,"")),link);
  }
 }
 $("styleSelect").value=plan.card.id;
 const v=plan.voice.length;
 $("writeKind").options[0].textContent=v?"按我口吻写稿":"写口播稿";
 $("voiceSummary").textContent=v?"本次按 "+v+" 篇本人样稿的语气写。":plan.recipe.voiceMode==="off"?"本次用自然口语写。":"还没有选中本人样稿。可以直接用自然口语写。";
 const picks=currentPicks(),mode=picks.contentMode||(Array.isArray(picks.content)?"pick":"auto");
 $("caseMode").textContent=caseModes[mode]||caseModes.auto;
 $("caseCount").textContent=plan.content.length+" 篇"+(plan.hot.length?" · "+plan.hot.length+" 条热点":"");
 const chosen=new Set(plan.content);
 const chosenRows=rows().filter(n=>chosen.has(n.id));
 const groups=new Map();
 for(const n of chosenRows){const who=n.origin==="video"?"原片 "+n.title:authorOf(n);groups.set(who,(groups.get(who)||0)+1);}
 $("caseSummary").textContent=groups.size?[...groups].map(([who,n])=>who+" × "+n).join(" · "):mode==="auto"?($("brief").value.trim()?"库中暂未匹配到相关案例，可以自己选。":"写下选题后，自动匹配本赛道案例。"):"本次未选案例。";
 if(chosenRows.length){
  const list=el("details","","case-titles");list.append(el("summary","看这 "+chosenRows.length+" 篇"));
  for(const n of chosenRows)list.append(el("small",authorOf(n)+" · "+shortTitle(n.title)));
  $("caseSummary").append(list);
 }
 const track=$("writeCat").value,counts=new Map();
 for(const n of chosenRows.filter(n=>n.kind==="同行参考"&&n.origin!=="video"))counts.set(n.category,(counts.get(n.category)||0)+1);
 const majority=[...counts].sort((a,b)=>b[1]-a[1])[0];
 if(majority&&majority[0]!==track&&majority[1]>chosenRows.length/2){
  const target=majority[0],next=labelButton("按「"+target+"」写",()=>{
   const selection=currentPicks(),dest=currentPicks(target,writingAccount());
   for(const key of ["content","assets","hot","contentMode","contentTrack","contentAuthor"]){if(key in selection)dest[key]=structuredClone(selection[key]);}
   if(selection.voiceMode){for(const key of ["voice","voiceMode","voiceTrack"]){if(key in selection)dest[key]=structuredClone(selection[key]);}}
   $("writeCat").value=target;$("writeCat").onchange();
  },"link");
  $("caseSummary").append(el("small","当前创作赛道为"+track+"，所选案例中有 "+majority[1]+" 篇来自"+target+"。"),next);
 }
}
$("styleSelect").onchange=()=>{
 const p=currentPicks();p.styleId=$("styleSelect").value;
 for(const key of ["voiceMode","voiceTrack","voice"])delete p[key];
 rememberDraft();scheduleSources();
};
function visibleMode(){
 if(role==="voice")return editing.voiceMode||plan?.recipe.voiceMode||"track";
 return editing.contentMode||(Array.isArray(editing.content)?"pick":"auto");
}
function idsFor(r){
 const opts=editing||currentPicks();
 if(r==="voice"){
  const recipe=opts.voiceMode?opts:(plan?.recipe||{voiceMode:"track",voiceTrack:$("writeCat").value});
  if(recipe.voiceMode==="all")return ownRows().map(n=>n.id);
  if(recipe.voiceMode==="track")return ownRows().filter(n=>n.category===(recipe.voiceTrack||$("writeCat").value)).map(n=>n.id);
  return recipe.voiceMode==="off"?[]:recipe.voice||[];
 }
 const mode=opts.contentMode||(Array.isArray(opts.content)?"pick":"auto");
 if(mode==="off")return [];
 if(mode==="track")return rows().filter(n=>n.category===(opts.contentTrack||$("writeCat").value)&&(!opts.contentAuthor||authorOf(n)===opts.contentAuthor)).map(n=>n.id);
 if(mode==="pick")return opts.content||[];
 return plan?.content||[];
}
function selectIds(r,ids,opts=editing){
 opts[r+"Mode"]="pick";opts[r]=uniq(ids);
 if(r==="content"){opts.assets=[];opts.hot=(opts.hot||[]).filter(id=>opts.content.includes(id));}
}
function rowNode(n,ids,passage){
 const line=el("div","","pick-line"),label=el("label",""),box=document.createElement("input");
 box.type="checkbox";box.checked=ids.includes(n.id);box.setAttribute("aria-label","选用 "+n.title);
 box.onchange=()=>{selectIds(role,box.checked?[...ids,n.id]:ids.filter(id=>id!==n.id));drawPicker();};
 const text=el("span",shortTitle(n.title));text.append(el("small",authorOf(n)+" · "+n.category+(n.origin==="video"?" · "+n.frames+" 帧":"")));
 if(passage)text.append(el("small",passage,"matched-passage"));
 label.append(box,text);line.append(label);
 if(role==="content"){
  const hot=(editing.hot||[]).includes(n.id),btn=el("button",hot?"已作热点":"热点","link"+(hot?" hot-on":""));
  btn.type="button";btn.setAttribute("aria-pressed",String(hot));
  btn.onclick=()=>{const selected=idsFor(role);if(!selected.includes(n.id))selectIds(role,[...selected,n.id]);editing.hot=hot?(editing.hot||[]).filter(x=>x!==n.id):uniq([...(editing.hot||[]),n.id]);drawPicker();};line.append(btn);
 }
 if(n.spoken!==false){const read=el("button","读稿","link");read.type="button";read.onclick=()=>readRef(n).catch(e=>toast(e.message));line.append(read);}
 if(n.hasOriginal){
  const remove=el("button","清理副本","link");remove.type="button";remove.title="清理工作台里的原片副本，保留口播与画面";
  remove.onclick=async()=>{
   if(!confirm("清理工作台里的原片副本？你选择的原始文件、已提取的口播和画面都会保留。"))return;
   try{await api("writing/upload/release",{id:n.id.slice(6)});await refreshAssets();uploadMessage("已清理原片副本，口播与画面仍可参考。");}
   catch(e){uploadMessage(e.message);}
  };
  line.append(remove);
 }
 return line;
}
function drawPicker(){
 if(!editing)return;
 const voice=role==="voice",mode=visibleMode(),pool=voice?ownRows():rows();
 $("refMode").value=mode;
 for(const [t,id] of [["library","tabLibrary"],["link","tabLink"],["media","tabMedia"]])$(id).setAttribute("aria-pressed",String(t===tab));
 $("libraryPanel").hidden=tab!=="library";$("linkPanel").hidden=tab!=="link";$("mediaPanel").hidden=tab!=="media";
 $("linkHotLabel").hidden=voice;$("saveSelectionStyle").hidden=!voice;
 $("linkLabel").textContent=voice?"这个账号的本人作品链接":"案例或热点作品链接";
 $("refCategory").replaceChildren(new Option("全部赛道",""),...state.categories.map(c=>new Option(c,c)));
 const track=mode==="track"?(editing[role+"Track"]||(voice&&plan?.recipe.voiceTrack)||$("writeCat").value):filterTrack;
 $("refCategory").value=track;
 const filtered=pool.filter(n=>!track||n.category===track);
 const authors=uniq(filtered.map(authorOf));if(!authors.includes(filterAuthor))filterAuthor="";
 $("refAuthor").replaceChildren(new Option("全部作者 / 账号",""),...authors.map(a=>new Option(a,a)));$("refAuthor").value=filterAuthor;
 const query=$("refSearch").value.trim().toLowerCase();
 const passages=pickerSearch.find(query);
 const shown=filtered.filter(n=>(!filterAuthor||filterAuthor===authorOf(n))&&(searchable([n.title,authorOf(n)],query)||Object.hasOwn(passages.hits,n.id)));
 const ids=idsFor(role),fromLibrary=shown.filter(n=>n.origin!=="video"),videos=shown.filter(n=>n.origin==="video");
 const library=$("refs");library.replaceChildren(...fromLibrary.map(n=>rowNode(n,ids,passages.hits[n.id])));
 if(!fromLibrary.length)library.append(el("p",passages.pending?"正在查找正文…":query?"没有找到这句话，可以换个词或放宽赛道筛选。":voice?"这里还没有本人的稿子，可以贴作品链接或添加有口播的视频。":"还没有符合筛选条件的案例。","hint"));
 const media=$("assetList");media.replaceChildren(...videos.map(n=>rowNode(n,ids,passages.hits[n.id])));
 if(!videos.length)media.append(el("p",voice?"选择本人的讲解视频，会把口播作为口吻样本。":"把视频拖进来。写稿时会提供原片位置、口播和实际抽帧。","hint"));
 $("pickHint").textContent=passages.pending?"正在查找正文…":passages.error?"正文搜索失败 · "+passages.error:"当前筛出 "+fromLibrary.length+" 篇";
 $("pickedTotal").textContent=(voice?"口吻":"内容")+"已选 "+ids.length+" 篇";
 $("refAll").disabled=passages.pending||!fromLibrary.length;
 $("refAll").onclick=()=>{selectIds(role,[...(visibleMode()==="pick"?ids:[]),...fromLibrary.map(n=>n.id)]);drawPicker();};
}
async function openPicker(r,which="library"){
 if(modalBusy)return;
 try{
  await getPlan();role=r;tab=which;editing=structuredClone(currentPicks());
  if(r==="voice"&&!editing.voiceMode)Object.assign(editing,plan.recipe);
  filterTrack=r==="voice"&&visibleMode()==="all"?"":$("writeCat").value;filterAuthor=r==="content"&&visibleMode()==="track"?(editing.contentAuthor||""):"";
  $("refSearch").value="";$("extractStatus").textContent="";$("quickLink").value="";$("linkHot").checked=false;
  $("refTitle").textContent=r==="voice"?"选择本人口吻样稿":"选择案例或热点";
  const options=r==="voice"?voiceModes:caseModes;
  $("refMode").replaceChildren(...Object.entries(options).map(([value,label])=>new Option(label,value)));
  drawPicker();$("refDlg").showModal();
 }catch(e){toast(e.message);}
}
function commitPicker(){
 if(!editing)return;
 const p=currentPicks();
 for(const k of (role==="voice"?["voiceMode","voiceTrack","voice"]:["contentMode","contentTrack","contentAuthor","content","hot","assets"])){
  if(k in editing)p[k]=editing[k];else delete p[k];
 }
 attached=new Set(p.assets||[]);rememberDraft();scheduleSources();
}
$("voiceRole").onclick=()=>openPicker("voice");$("contentRole").onclick=()=>openPicker("content");
$("voiceLink").onclick=()=>openPicker("voice","link");$("caseLink").onclick=()=>openPicker("content","link");
$("applyRefs").onclick=()=>{commitPicker();$("refDlg").close();};
$("refDlg").addEventListener("close",()=>{editing=null;});
$("refMode").onchange=()=>{
 const mode=$("refMode").value;editing[role+"Mode"]=mode;editing[role+"Track"]=$("writeCat").value;filterTrack=mode==="all"?"":$("writeCat").value;filterAuthor="";
 if(mode==="pick"){editing[role]=[];if(role==="content"){editing.hot=[];editing.assets=[];}}
 drawPicker();
};
$("refCategory").onchange=()=>{
 filterTrack=$("refCategory").value;filterAuthor="";
 if(visibleMode()==="track"){
  if(filterTrack)editing[role+"Track"]=filterTrack;
  else if(role==="voice")editing.voiceMode="all";
  else{selectIds("content",rows().map(n=>n.id));}
  if(role==="content")delete editing.contentAuthor;
 }
 drawPicker();
};
$("refAuthor").onchange=()=>{filterAuthor=$("refAuthor").value;if(visibleMode()==="track"&&role==="content")editing.contentAuthor=filterAuthor;drawPicker();};
$("refSearch").oninput=drawPicker;
$("refNone").onclick=()=>{selectIds(role,[]);drawPicker();};
for(const [id,t] of [["tabLibrary","library"],["tabLink","link"],["tabMedia","media"]])$(id).onclick=()=>{tab=t;drawPicker();};
async function addSource(key,hot=false){
 const ids=idsFor(role);
 selectIds(role,[...ids,key]);if(hot)editing.hot=uniq([...(editing.hot||[]),key]);
 await refreshAssets();drawPicker();
}
function importData(){return {account:writingAccount(),category:$("writeCat").value,role};}
async function importedKey(value){
 if(!value.note)return "asset:"+value.id;
 await refreshNotes();return value.note;
}
$("extractCopy").onclick=async()=>{
 const links=uniq($("quickLink").value.match(/https?:\/\/[a-zA-Z0-9./?=&_%#+~-]+/g)||[]);
 if(!links.length){$("extractStatus").textContent="先粘贴作品分享链接。";return;}
 modalBusy=true;$("extractCopy").disabled=true;$("applyRefs").disabled=true;
 const ctx=editing,scope=importData(),errors=[];let count=0,lastKey="";
 try{
  for(const link of links){try{
   $("extractStatus").textContent="读取第 "+(count+errors.length+1)+" / "+links.length+" 条作品…";
   const a=await api("writing/link",{...scope,link});
   if(ctx!==editing)break;
   lastKey=await importedKey(a);await addSource(lastKey,role==="content"&&$("linkHot").checked);count++;
  }catch(e){errors.push(e.message);}}
  $("extractStatus").textContent="已加入 "+count+" 条"+(errors.length?"。"+errors.join("；"):"，点「使用这些参考」带入本稿。");
  const latest=rows().find(n=>n.id===lastKey);
  if(latest)$("extractStatus").append(labelButton(count===1?"看提取的口播":"看最后一条口播",()=>readRef(latest).catch(e=>toast(e.message))));
  if(!errors.length)$("quickLink").value="";
 }finally{modalBusy=false;$("extractCopy").disabled=false;$("applyRefs").disabled=false;}
};
$("addPasted").onclick=async()=>{
 try{const text=$("pasteText").value.trim(),title=$("pasteTitle").value.trim()||text.split(/\r?\n/)[0]?.slice(0,55);
  const a=await api("writing/text",{...importData(),title,text});await addSource(await importedKey(a),role==="content"&&$("linkHot").checked);
  $("pasteText").value=$("pasteTitle").value="";$("extractStatus").textContent="已加入这篇稿。";
 }catch(e){$("extractStatus").textContent=e.message;}
};
async function readRef(n){
 const r=await api("writing/ref?"+new URLSearchParams({id:n.id}));
 const readable=r.source&&n.coverage!=="手动录入"?readableCaptions(r.text):r.text;
 lastRead={n,...r,readable};$("refReadTitle").textContent=shortTitle(r.title);$("refReadText").value=readable;
 $("rawCaptions").hidden=readable===r.text;$("rawCaptions").open=false;$("rawCaptionText").textContent=readable===r.text?"":r.text;
 $("readMsg").textContent=readable===r.text?"":"已合并字幕换行，原词可在「核对逐行字幕」查看。";
 if(isDyLink(r.source)||biliId(r.source)){
  const source=el("a","查看原作");source.href=r.source;source.target="_blank";source.rel="noopener noreferrer";$("readMsg").append(" ",source);
 }
 $("refReadDlg").showModal();
}
$("copyRef").onclick=async()=>{try{await navigator.clipboard.writeText($("refReadText").value);}catch{$("refReadText").select();} };
$("toVault").onclick=async()=>{try{
 const r=lastRead,edited=$("refReadText").value;await api("notes",{title:r.title,text:edited===r.readable?r.text:edited,source:r.source,category:r.n.category,kind:r.n.kind==="本人作品"||r.n.approved?"本人作品":"同行参考",account:r.n.account,author:r.n.author||""});
 $("readMsg").textContent="已存入文案库。";await refreshNotes();
}catch(e){$("readMsg").textContent=e.message;}};
$("useEdited").onclick=async()=>{try{
 const r=lastRead;const a=await api("writing/text",{...importData(),title:r.title,text:$("refReadText").value,author:r.n.author||""});
 selectIds(role,idsFor(role).filter(id=>id!==r.n.id));await addSource(await importedKey(a));$("refReadDlg").close();
}catch(e){$("readMsg").textContent=e.message;}};

function styleView(card){
 $("styleMeta").textContent=card.id+" · v"+card.version+" · "+card.account+" · 已积累 "+card.count+" 篇样稿";
 const blocks=[];
 if(card.examples.length){const first=card.examples[0];blocks.push("样稿里的开场\n“"+first.opening+"”　《"+shortTitle(first.title)+"》");}
 if(card.recurring.length)blocks.push("跨作品出现的说法\n"+card.recurring.map(x=>x.word+"（"+x.works+" 篇）").join("、"));
 if(card.edits.length){const edit=card.edits[0];blocks.push("你确认的改法\n“"+edit.original+"” → “"+edit.accepted+"”");}
 $("styleEvidence").textContent=blocks.join("\n\n")||"加入本人作品，或在稿纸上确认定稿，这里会出现实际用过的表达。";
 $("styleGuide").textContent=card.guide||"";linkObsidianNote($("openStyleNote"),card.note);
 $("learnStyle").disabled=!card.count||card.status==="归纳中";
}
async function openStyle(asNew=false){
 try{
  const result=await getPlan(),card=result.card;
  $("styleName").value=asNew?card.name+" · 自选":card.name;$("styleFeedback").value=card.feedback;
  $("styleMsg").textContent=result.custom?"本稿调整了取样范围。可以另存风格，或更新当前档案。":card.status;
  styleView(card);$("styleDlg").showModal();if(card.status==="归纳中")watchStyle();
 }catch(e){toast(e.message);}
}
$("styleDetails").onclick=()=>openStyle();
$("saveSelectionStyle").onclick=()=>{commitPicker();$("refDlg").close();openStyle(true);};
async function saveStyle(asNew){
 const r=await getPlan(),account=writingAccount();
 const card=await api("writing/style/save",{...r.recipe,id:asNew?"":r.card.id,account,category:$("writeCat").value,name:$("styleName").value,feedback:$("styleFeedback").value});
 const p=currentPicks();p.styleId=card.id;delete p.voice;delete p.voiceMode;delete p.voiceTrack;
 styleScope="";rememberDraft();await getPlan();styleView(card);$("styleName").value=card.name;$("styleMsg").textContent="已保存。下次可在「谁的口吻」直接选用。";return card;
}
$("saveStyleAs").onclick=()=>saveStyle(true).catch(e=>$("styleMsg").textContent=e.message);
$("saveStyle").onclick=()=>saveStyle(false).catch(e=>$("styleMsg").textContent=e.message);
$("learnStyle").onclick=async()=>{try{
 const card=await saveStyle(false);$("learnStyle").disabled=true;
 await api("writing/style/learn",{id:card.id,account:card.account});watchStyle();
}catch(e){$("styleMsg").textContent=e.message;$("learnStyle").disabled=false;}};
function watchStyle(){
 $("styleMsg").textContent="朗夜帧 AI 正在对照样稿和改稿记录…";
 async function poll(){if(!$("styleDlg").open)return;
  try{const r=await getPlan();styleView(r.card);
   if(r.card.status==="归纳中")stylePoll=setTimeout(poll,3000);else $("styleMsg").textContent=r.card.status||"表达习惯已归档，下一次写稿会使用。";
  }catch(e){$("styleMsg").textContent=e.message;}
 }
 clearTimeout(stylePoll);stylePoll=setTimeout(poll,1800);
}
$("styleDlg").addEventListener("close",()=>clearTimeout(stylePoll));

async function refreshAssets(){assetCatalog=await api("writing/assets");renderAssets();}
function renderAssets(){if(editing)drawPicker();}

// The upload receipt is based on the whole file, while memory stays bounded to one chunk.
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function uploadMessage(message){$("uploadState").textContent=message;$("modalUpload").textContent=message;}
async function fingerprint(file){
 const step=8*1024*1024,hashes=[];
 for(let pos=0;pos<file.size;pos+=step){
  const bytes=await file.slice(pos,pos+step).arrayBuffer();
  hashes.push(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)));
 }
 const combined=new Uint8Array(hashes.length*32);
 hashes.forEach((hash,index)=>combined.set(hash,index*32));
 return [...new Uint8Array(await crypto.subtle.digest("SHA-256",combined))].map(n=>n.toString(16).padStart(2,"0")).join("");
}
async function durationOf(file){
 const v=document.createElement("video"),url=URL.createObjectURL(file);
 try{return await new Promise(resolve=>{
  const finish=n=>{clearTimeout(timer);resolve(Number.isFinite(n)?n:0);};
  const timer=setTimeout(()=>finish(0),2500);v.onloadedmetadata=()=>finish(v.duration);v.onerror=()=>finish(0);v.preload="metadata";v.src=url;
 });}finally{v.removeAttribute("src");v.load();URL.revokeObjectURL(url);}
}
async function uploadOne(file,ctx){
 uploadMessage("核对文件 · "+file.name);
 const [hash,duration]=await Promise.all([fingerprint(file),durationOf(file)]);
 let s=await api("writing/upload/begin",{...ctx,name:file.name,size:file.size,fingerprint:hash,duration});
 rememberUpload(s.id,file.name,ctx);
 let attempts=0;
 while(s.received<s.total){
  const offset=s.received,chunk=file.slice(offset,Math.min(s.total,offset+s.chunkSize));
  uploadMessage("接收 "+file.name+" · "+Math.floor(100*offset/s.total)+"%");
  try{s=await api("writing/upload/chunk?"+new URLSearchParams({id:s.id,offset}),chunk,true);attempts=0;}
  catch(e){
   if(++attempts>3)throw e;
   await delay(350*attempts);s=await api("writing/upload?id="+s.id);
  }
 }
 s=await api("writing/upload/finish",{id:s.id});
 while(s.status!=="已就绪"){
  if(s.status==="可重试")throw Error(s.detail||"未能解析。重新选择同一文件可重试。");
  uploadMessage("原片已接收 · 正在提取 "+file.name+" 的口播和画面…");await delay(1200);
  s=await api("writing/upload?id="+s.id);
  if(s.status==="待处理")s=await api("writing/upload/finish",{id:s.id});
 }
 await refreshAssets();return assetCatalog.find(a=>a.id===s.id);
}
let fileIntent="content";
function chooseFile(r){fileIntent=r;$("writerFiles").click();}
async function addFiles(files,r){
 if(uploading||!files.length)return;
 const account=writingAccount(),category=$("writeCat").value,ctx={account,category,role:r},editor=editing;
 let initial=idsFor(r);
 uploading=true;const failed=[];let done=0;
 try{
  for(const f of files){try{
   const a=await uploadOne(f,ctx),id="asset:"+a.id;
   if(r==="voice"&&!a.chars)throw Error("没有可用口播，可在内容案例里使用实际画面。");
   const p=editor&&editor===editing?editing:currentPicks(category,account);
   const ids=p[r+"Mode"]==="pick"?p[r]||[]:initial;
   selectIds(r,[...ids,id],p);initial=p[r];done++;
   if(p===editing)drawPicker();else{rememberDraft();scheduleSources();}
   forgetUpload(a.id,ctx);
  }catch(e){failed.push(f.name+" · "+e.message);}}
  uploadMessage("已加入 "+done+" 条"+(r==="voice"?"口吻样本":"视频案例")+(failed.length?"。"+failed.join("；"):"。"));
 }finally{uploading=false;$("writerFiles").value="";}
}
function uploadKey(){return "langye-pending-videos:"+state.vault;}
function pendingUploads(){try{return JSON.parse(localStorage.getItem(uploadKey())||"[]");}catch{return [];}}
function rememberUpload(id,name,ctx){
 const old=pendingUploads().filter(p=>p.id!==id||p.account!==ctx.account||p.role!==ctx.role);
 localStorage.setItem(uploadKey(),JSON.stringify([...old,{id,name,...ctx}]));
}
function forgetUpload(id,ctx){
 localStorage.setItem(uploadKey(),JSON.stringify(pendingUploads().filter(p=>p.id!==id||p.account!==ctx.account||p.role!==ctx.role)));
}
function hasPendingVideo(category,account){return pendingUploads().some(p=>p.category===category&&p.account===account);}
let recoveringVideos=false,recoveryTimer=0;
async function recoverVideos(){
 if(!state||recoveringVideos||uploading)return;
 recoveringVideos=true;clearTimeout(recoveryTimer);
 try{
  let watch=false;
  for(const p of pendingUploads().filter(p=>p.category===$("writeCat").value&&p.account===writingAccount())){
   let receipt=await api("writing/upload?id="+encodeURIComponent(p.id));
   if(receipt.status==="待处理"||(receipt.status==="接收中"&&receipt.received===receipt.total))receipt=await api("writing/upload/finish",{id:p.id});
   if(receipt.status==="已就绪"){
    await refreshAssets();const a=assetCatalog.find(a=>a.id===p.id);
    if(a&&(p.role!=="voice"||a.chars)){
     const picks=currentPicks(p.category,p.account),existing=picks[p.role+"Mode"]==="pick"?picks[p.role]||[]:idsFor(p.role);
     selectIds(p.role,[...existing,"asset:"+p.id],picks);rememberDraft();scheduleSources();uploadMessage("已加入本稿 · "+a.name);
    }else uploadMessage("已收到 "+p.name+"，没有识别到可用口播。");
    forgetUpload(p.id,p);continue;
   }
   $("uploadState").replaceChildren(document.createTextNode(p.name+" · "+(receipt.status==="接收中"?"重新选择同一文件可续传":receipt.detail||receipt.status)+"　"),
    labelButton("取消本次引用",()=>{forgetUpload(p.id,p);uploadMessage("");},"link"));
   if(receipt.status==="解析中")watch=true;
  }
  if(watch)recoveryTimer=setTimeout(()=>recoverVideos().catch(e=>uploadMessage(e.message)),2500);
 }finally{recoveringVideos=false;}
}
$("selectVideo").onclick=()=>chooseFile("content");$("modalVideo").onclick=()=>chooseFile(role);
$("writerFiles").onchange=e=>addFiles([...e.target.files],fileIntent);
for(const [target,r] of [[$("videoDrop"),"content"],[document.querySelector(".voice-box"),"voice"],[document.querySelector(".case-box"),"content"],[$("mediaPanel"),null]]){
 target.ondragover=e=>{e.preventDefault();target.classList.add("dragging");};
 target.ondragleave=()=>target.classList.remove("dragging");
 target.ondrop=e=>{e.preventDefault();target.classList.remove("dragging");addFiles([...e.dataTransfer.files],r||role);};
}
