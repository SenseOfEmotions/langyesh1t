"use strict";
const $ = id => document.getElementById(id);
const all = selector => [...document.querySelectorAll(selector)];
let state, token, selectedView="desk", fileMode=false, toastTimer, detailTimer, busy=false;
const pages = {
 creators:["参考主播","选一位主播，查看作品、已入库的文案和学习报告。"],
 trends:["每日赛道爆款","按已核实的累计点赞，从高到低查看作品。"],
 desk:["创作台","从一个选题开始，写成能直接开录的口播。"],
 intake:["文案录入","选择录入方式，稿件会按归属和赛道存入 Obsidian。"],
 library:["文案库","打开文件夹找稿，勾选几篇就能带到创作台。"],
 mine:["我的档案","按归属查看作品，比较互动数据。"]
};
const el = (tag, value, cls) => { const node=document.createElement(tag); node.textContent=value; if(cls) node.className=cls; return node; };
function toast(message){ $("toast").textContent=message; $("toast").hidden=false; clearTimeout(toastTimer); toastTimer=setTimeout(()=>$("toast").hidden=true,4500); }
async function api(path, body, raw=false){
 const options=body===undefined?{}:{method:"POST",headers:{"X-Desk-Token":token,"Content-Type":raw?"application/octet-stream":"application/json"},body:raw?body:JSON.stringify(body)};
 if(body!==undefined){
   const url=new URL("/api/"+path,location.href),kind=url.pathname.slice(5);
   const daily=kind==="schedule"&&body.enabled;
   const analysis=kind==="media"&&!url.searchParams.has("writer")&&(url.searchParams.get("link")||url.searchParams.get("analyze")==="1");
   if(daily||analysis||["tasks","writing/message","writing/retry","writing/style/learn","retention","ranked/import","dy/import"].includes(kind)||kind==="creators"&&body.action==="summary"){
     const quote=await window.suitePoints.confirm(daily?"启用每日任务":body.kind||"文案分析与创作",daily);
     options.headers["X-Ly-Offer"]=quote.ticket;
   }
 }
 let res=await fetch("/api/"+path,options), data=await res.json();
 if(body!==undefined&&res.status===403&&data.error==="页面连接已过期，请刷新。"){
  const fresh=await api("state");
  if(fresh.vault===state.vault&&fresh.token!==options.headers["X-Desk-Token"]){
   token=options.headers["X-Desk-Token"]=fresh.token;
   res=await fetch("/api/"+path,options);data=await res.json();
  }
 }
 if(!res.ok)throw Error(data.error||"本机连接失败。");return data;
}
function setView(target,change="push"){
 const [route,...parts]=String(target||"desk").split("/"),section=parts[0];
 const aliases={reports:"reports",settings:"settings",douyin:"account"};
 const view=aliases[route]?"mine":(Object.hasOwn(pages,route)?route:"desk");
 let pane="";
 if(view==="mine")pane=aliases[route]||(["archive","account","reports","settings"].includes(section)?section:"archive");
 if(view==="desk")pane=["compose","paper","history"].includes(section)?section:"compose";
 if(view==="creators")activeCreator=/^[\w-]{8,160}$/.test(section||"")?section:"";
 if(view==="library")setShelfLocation(parts);
 const paperId=pane==="paper"&&/^[a-f0-9]{32}$/.test(parts[1]||"")?parts[1]:"";
 const inner=view==="creators"?activeCreator:view==="library"?shelfRoute():paperId?"paper/"+paperId:"";
 const hash="#"+view+(inner?"/"+inner:pane&&!["archive","compose"].includes(pane)?"/"+pane:"");
 if(location.hash!==hash&&change!=="none")history[change==="replace"?"replaceState":"pushState"](null,"",hash);
 selectedView=view;
 for(const item of all(".view"))item.hidden=item.id!==view;
 for(const button of all("nav [data-view]")){
  const active=button.dataset.view===view;button.classList.toggle("active",active);
  if(active)button.setAttribute("aria-current","page");else button.removeAttribute("aria-current");
 }
 $("heading").textContent=pages[view][0];$("subtitle").textContent=pages[view][1];
 const action={library:"录入文案",mine:"发起分析",creators:"添加参考主播"}[view];
 $("headAction").textContent=action||"";$("headAction").hidden=!action;
 if(view==="desk"){showDeskPane(pane);if(pane==="paper"&&state)enterPaper(paperId).catch(e=>toast(e.message));}
 if(view==="mine"&&state){
  showPane(pane);
  if(pane==="settings")api("speech-device").then(renderConnections).catch(()=>{});
 }
 if(view==="trends"&&state)renderTrends();
 if(view==="library"&&state)showLibrary();
 if(view==="creators"&&state)loadCreators().catch(e=>toast(e.message));
 window.scrollTo(0,0);
}
window.addEventListener("hashchange",()=>{if(state)setView(location.hash.slice(1),"none");});
function setMode(file){
 updateAuthorLabels();
 fileMode=file===true;$("textFields").hidden=fileMode;$("fileFields").hidden=!fileMode;
 $("dyForm").hidden=file!=="link";$("entry").hidden=file==="link";$("linkTab").classList.toggle("selected",file==="link");
 $("textTab").classList.toggle("selected",file===false);$("fileTab").classList.toggle("selected",fileMode);
 for(const tab of [$("linkTab"),$("textTab"),$("fileTab")])tab.setAttribute("aria-pressed",String(tab.classList.contains("selected")));
 $("save").textContent=file?"开始批量入库 ↗":"保存到文稿库 ↗";$("saveStatus").textContent="";
}
function row(title,sub,badge,fn){
 const n=el("button","","row");n.type="button";n.append(el("strong",title),el("small",sub),el("span",badge,"pill"));n.onclick=()=>fn().catch(e=>toast(e.message));return n;
}
function list(target,entries,empty){
 target.replaceChildren(...(entries.length?entries:[el("p",empty,"empty")]));
}
function render(){
 const notes=state.notes;
 renderRefs(notes);
 list($("recent"),notes.slice(0,5).map(n=>row(shortTitle(n.title),n.category+" · "+humanDate(n.stamp*1000),n.kind,()=>noteDetail(n))),"还没有入库的作品。");
 showLibrary();
 if(selectedView==="mine"&&activePane==="archive")renderArchive();
 renderJobs();
}
function renderJobs(){
 if(selectedView==="trends")renderTrends();
 renderWriting();
 if(selectedView==="mine"&&activePane==="reports")renderReports();
}
async function refreshJobs(){
 if(!state)return;
 const previous=new Map(state.jobs.map(j=>[j.id,j.status])), latest=await api("jobs");
 for(const j of latest){
  if(previous.get(j.id)!==j.status&&["已完成","报告待入库","失败"].includes(j.status))toast(j.kind==="按我口吻写稿"&&j.status==="已完成"?"文案已写好，可在创作台查看。":j.kind+" · "+j.status+"，可在「我的档案」查看。");
 }
 if(latest.some(j=>previous.get(j.id)!==j.status&&["已完成","报告待入库","失败","稿件待保存","中断"].includes(j.status)))window.suiteDeskSettled?.();
 state.jobs=latest;renderJobs();
}
function syncCategories(names){
 state.categories=names;
 for(const select of [...all(".categories"),$("filterCat")]){
  const existing=new Set([...select.options].map(o=>o.value));
  for(const name of names)if(!existing.has(name))select.add(new Option(name,name));
 }
}
async function refreshNotes(){const data=await api("state");state.notes=data.notes;state.jobs=data.jobs;state.shelves=data.shelves;token=data.token;syncCategories(data.categories);librarySearch.reset();pickerSearch.reset();render();if(editing)drawPicker();}
let categoryTarget;
for(const b of all("[data-add-cat]"))b.onclick=()=>{
 categoryTarget=$(b.dataset.addCat);
 $("catName").value=$("catError").textContent="";
 $("catDlg").showModal();$("catName").focus();
};
$("catForm").onsubmit=async e=>{
 e.preventDefault();
 const target=categoryTarget;
 $("catSubmit").disabled=true;
 try{
  const result=await api("categories",{name:$("catName").value});
  syncCategories(result.categories);target.value=result.name;
  target.dispatchEvent(new Event("change"));
  $("catDlg").close();
 }catch(err){$("catError").textContent=err.message;}
 finally{$("catSubmit").disabled=false;}
};
$("dyCat").onchange=()=>$("category").value=$("dyCat").value;
$("category").onchange=()=>$("dyCat").value=$("category").value;
function updateAuthorLabels(){
 const own=$("dyKind").value==="本人作品";
 for(const [field,label] of [["linkAuthor","linkAuthorLabel"],["intakeAuthor","intakeAuthorLabel"]]){
  $(label).textContent=own?"我的创作账号":"原作者";
  $(field).placeholder=own?"留空使用当前创作账号":"可选，填主播名字方便查找";
 }
}
function setIntakeKind(kind){
 $("dyKind").value=$("owner").value=kind;updateAuthorLabels();
}
for(const [field,other] of [["linkAuthor","intakeAuthor"],["intakeAuthor","linkAuthor"]]){
 $(field).oninput=()=>{$(other).value=$(field).value;};
}
for(const id of ["dyKind","owner"])$(id).onchange=()=>{
 // A peer name and a personal account have different meanings.
 $("intakeAuthor").value=$("linkAuthor").value="";setIntakeKind($(id).value);
};

function classify(n){
 $("classTitle").textContent=shortTitle(n.title);
 $("classCat").value=n.category;
 $("classError").textContent="";
 $("classDlg").showModal();
 $("classForm").onsubmit=async e=>{
  e.preventDefault();
  try{
   const category=$("classCat").value;
   await api("classify",{id:n.id,category,previous:n.category});
   $("classDlg").close();
   await refreshNotes();
   toast("已归入「"+category+"」");
  }catch(err){$("classError").textContent=err.message;}
 };
}
function detail(title,meta,text,action,fn){
 $("noteVideo").replaceChildren();
 $("studyTabs").hidden=true;
 $("detailText").classList.remove("study");
 clearTimeout(detailTimer);$("detailTitle").textContent=title;$("detailMeta").textContent=meta;$("detailText").replaceChildren();
 for(const part of text.split(/(https?:\/\/[^\s<>()\]）】]+)/g)){
  if(isDyLink(part)){
   const b=el("button","▶ 预览作品","link");
   b.onclick=()=>{embedVideo($("noteVideo"),part);$("detailDlg").scrollTop=0;};
   $("detailText").append(b);
  }
  else if(/^https?:\/\//.test(part)){const a=el("a",part);a.href=part;a.target="_blank";a.rel="noopener noreferrer";$("detailText").append(a);}
  else $("detailText").append(document.createTextNode(part));
 }
 $("detailAction").hidden=!action;$("detailAction").textContent=action||"";$("detailAction").onclick=fn;
 if(!$("detailDlg").open)$("detailDlg").showModal();
}
async function noteDetail(n,tab=""){
 const data=await api("note?id="+encodeURIComponent(n.id));
 const recent=state.jobs.find(j=>j.kind==="爆点分析"&&j.status==="已完成"&&JSON.parse(j.sources||"[]").includes(n.id));
 const report=data.report||(recent?(await api("job?id="+recent.id)).result:"");
 showStudy(n,data,report,recent,tab);
}
function linkObsidianNote(link,file){
 link.href="obsidian://open?path="+encodeURIComponent(state.vault+"/"+file);
 link.onclick=event=>{
  event.preventDefault();
  openWorkbenchVault("obsidian",file).catch(e=>toast(e.message));
 };
}
function obsidianLink(file){
 const a=el("a","在 Obsidian 打开 ↗");linkObsidianNote(a,file);$("detailMeta").append(document.createTextNode("　"),a);
}
async function jobDetail(id){
 const j=await api("job?id="+encodeURIComponent(id));
 if(["按我口吻写稿","稿件对话"].includes(j.kind)){if($("detailDlg").open)$("detailDlg").close();setView("desk/paper/"+id);return;}
 if(j.kind==="每日赛道爆款"){
  if($("detailDlg").open)$("detailDlg").close();
  trendId=j.id;setView("trends");return;
 }
 if(j.kind==="爆点分析"&&j.status==="已完成"){
  const ids=JSON.parse(j.sources);
  if(ids.length===1){
   if(!state.notes.some(n=>n.id===ids[0]))await refreshNotes();
   const n=state.notes.find(n=>n.id===ids[0]);
   if(n){
    const data=await api("note?id="+encodeURIComponent(n.id));
    const latest=state.jobs.find(x=>x.status==="已完成"&&x.kind===j.kind&&JSON.parse(x.sources||"[]").includes(n.id));
    return showStudy(n,data,latest?.id===j.id&&data.report?data.report:j.result,j);
   }
  }
 }
 const canEdit=j.kind==="按我口吻写稿"&&["已完成","报告待入库","稿件待保存"].includes(j.status);
 detail(jobName(j),j.kind+" · "+j.status,j.result||({采集中:"正在读取音轨、截取画面和记录互动数据。",分析中:"朗夜帧 AI 正在整理内容。你可以关闭这里，稍后到分析记录查看。"}[j.status]||"等待上一条任务完成。"),canEdit?"带到稿纸上修改":null,()=>useDraft(j));
 if(j.thread_id)$("detailMeta").append(document.createTextNode("　"),chatLink(j));
 if(j.note)obsidianLink(j.note);
 if(["分析中","排队中","采集中"].includes(j.status))detailTimer=setTimeout(()=>{if($("detailDlg").open)jobDetail(id).catch(e=>toast(e.message))},4000);
}
function checks(selected=[]){
 const cat=$("taskCat").value, notes=[...state.notes].sort((a,b)=>Number(b.category===cat)-Number(a.category===cat));
 const nodes=notes.map(n=>{const l=el("label","","check"),box=el("input","");box.type="checkbox";box.value=n.id;box.checked=selected.includes(n.id);l.append(box,document.createTextNode(n.title+" · "+n.kind+" · "+n.category));return l;});
 list($("checks"),nodes,"此赛道暂无作品。可先做选题，或返回工作台录入文案。");
}
function openTask(note){
 if(!state)return;
 $("taskCat").value=note?.category||$("category").value;$("taskKind").value=note||state.notes.some(n=>n.category===$("taskCat").value)?"文案拆解":"今日选题";
 checks(note?[note.id]:[]);$("taskError").textContent="";$("taskDlg").showModal();
}
async function saveEntry(e){
 e.preventDefault();if(busy||!state)return;busy=true;
 const input={kind:$("owner").value,category:$("category").value,author:$("intakeAuthor").value.trim(),account:$("intakeAuthor").value.trim()||writingAccount()}, messages=[];
 const mode=fileMode, batch=[...$("files").files];$("save").disabled=true;$("fileTab").disabled=$("textTab").disabled=true;
 try{
  if(!mode){
   const copy=$("copy").value.trim();
   const result=await api("notes",{...input,title:copy.split(/\r?\n/)[0].slice(0,55),text:copy});
   messages.push(result.duplicate?"此文案已存在。":"已写入 Obsidian。");if(!result.duplicate)$("copy").value="";
  }else{
   if(!batch.length)throw Error("请先选择文件。");
   let failed=0;
   for(const [index,file] of batch.entries()){
    $("saveStatus").textContent=(index+1)+"/"+batch.length+"　"+file.name+" 处理中…";
    const ext=file.name.split(".").pop().toLowerCase(), title=file.name.replace(/\.[^.]+$/,"");
    try{
     let result;
     if(["txt","md","srt","vtt"].includes(ext)){
      if(file.size>1000000)throw Error("文本文件过大。");
      const buffer=await file.arrayBuffer();let text;
      try{text=new TextDecoder("utf-8",{fatal:true}).decode(buffer);}catch{text=new TextDecoder("gb18030").decode(buffer);}
      result=await api("notes",{...input,title,text,coverage:"导入文本或字幕",source:file.name});
     }else{
      if(!state.media)throw Error("本机转写组件未连接。");
      const query=new URLSearchParams({...input,ext,title,source:file.name,analyze:$("analyzeMedia").checked?"1":"0"});result=await api("media?"+query,file,true);
     }
     messages.push(file.name+"　"+(result.duplicate?"已存在":"已入库")+(result.task?"，已提交爆点分析":""));
    }catch(err){failed++;messages.push(file.name+"　"+err.message);}
   }
   if(!failed)$("files").value="";
  }
  await refreshNotes();
 }catch(err){messages.push(err.message);}
 finally{busy=false;$("save").disabled=false;$("fileTab").disabled=$("textTab").disabled=false;$("saveStatus").textContent=messages.join("\n");}
}
async function startTask(e){
 e.preventDefault();$("run").disabled=true;
 try{
  const job=await api("tasks",{showChat:true,kind:$("taskKind").value,category:$("taskCat").value,request:$("ask").value,sources:all("#checks input:checked").map(n=>n.value)});
  $("taskDlg").close();setView("reports");await jobDetail(job.id);
 }catch(err){$("taskError").textContent=err.message;}finally{$("run").disabled=false;}
}
function renderConnections(device){
 $("connections").textContent="Obsidian　"+state.vault+"\n写稿助手　朗夜帧 AI · 平台积分"+"\n中文音视频转写　"+(device||(state.media?"本机组件已就绪":"未找到本机组件"));
}
async function init(){
 state=await api("state");token=state.token;
 renderLocal(state.apps);
 syncCategories(state.categories);
 $("profile").value=state.profile;$("daily").checked=state.schedule.enabled;$("dailyCat").value=state.schedule.category;$("dailyKind").value=state.schedule.kind||"今日选题";$("at").value=state.schedule.at;$("dailyAsk").value=state.schedule.request;
 $("connection").textContent=state.vault.split(/[\\/]/).pop()+" · 已连接";
 renderConnections(state.speechDevice);
 restoreWriting();
 if(restoredCategory&&state.categories.includes(restoredCategory))$("writeCat").value=restoredCategory;
 await Promise.all([refreshRoom(),refreshAssets()]);
 recoverVideos().catch(e=>uploadMessage(e.message));
 render();
 setView(location.hash.slice(1)||"desk","replace");
 const workId=new URLSearchParams(location.search).get("work");
 if(workId){
  const note=state.notes.find(n=>n.source==="https://www.douyin.com/video/"+workId);
  if(note){setView("library");await noteDetail(note);}
  history.replaceState(null,"",location.pathname+location.hash);
 }
}
for(const b of all("[data-view]"))b.onclick=()=>setView(b.dataset.view);
$("date").textContent=new Date().toLocaleDateString("zh-CN",{month:"long",day:"numeric",weekday:"long"});
$("textTab").onclick=()=>setMode(false);$("fileTab").onclick=()=>setMode(true);
$("entry").onsubmit=saveEntry;$("taskForm").onsubmit=startTask;$("linkTab").onclick=()=>setMode("link");
$("headAction").onclick=()=>{if(selectedView==="library"){setView("intake");setMode("link");$("dyUrl").focus();}else if(selectedView==="creators")createCreatorDialog();else openTask();};
$("taskCat").onchange=()=>checks();
$("refreshJobs").onclick=()=>refreshJobs().catch(e=>toast(e.message));
for(const b of all(".close"))b.onclick=()=>b.closest("dialog").close();
$("detailDlg").onclose=()=>{clearTimeout(detailTimer);$("noteVideo").replaceChildren();};
$("saveProfile").onclick=async()=>{try{await api("profile",{text:$("profile").value,rev:state.revision});const data=await api("state");state.revision=data.revision;toast("创作需求已写入 Obsidian。");}catch(e){toast(e.message);}};
$("saveDaily").onclick=async()=>{try{await api("schedule",{enabled:$("daily").checked,kind:$("dailyKind").value,category:$("dailyCat").value,at:$("at").value,request:$("dailyAsk").value});toast("每日选题设置已保存。");}catch(e){toast(e.message);}};
window.addEventListener("focus",()=>{if(state&&!busy)refreshNotes().catch(e=>toast(e.message));});
window.addEventListener("DOMContentLoaded",()=>init().catch(e=>{$("connection").textContent="连接失败";toast(e.message);}));
setInterval(()=>{if(!document.hidden)refreshJobs().catch(()=>{});},4000);

