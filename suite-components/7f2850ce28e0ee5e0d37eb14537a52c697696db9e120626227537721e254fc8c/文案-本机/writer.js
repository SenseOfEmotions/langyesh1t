"use strict";
let activePane="archive", writingJob="", draftKey="", draftRev="", draftCat="",draftStyleId="",paperJobRecord=null,pendingDispatch=null;
function chatLink(j){
 const link=el("a","打开 Codex 聊天 ↗","chatlink");
 link.href="codex://threads/"+j.thread_id;
 link.onclick=e=>{e.preventDefault();api("job/open",{id:j.id}).catch(err=>toast(err.message));};return link;
}
function showPane(pane){
 activePane=pane;
 for(const p of all("#mine .pane"))p.hidden=p.id!==pane;
 for(const b of all("[data-pane]"))b.setAttribute("aria-pressed",String(b.dataset.pane===pane));
 if(pane==="archive"){renderArchive();dyBoard();}
 if(pane==="account")checkAccount().catch(e=>{$("dyState").textContent="连接异常";$("dyMessage").textContent=e.message;});
 if(pane==="reports"){renderReports();refreshJobs().catch(e=>toast(e.message));}
}
for(const b of all("[data-pane]"))b.onclick=()=>setView("mine/"+b.dataset.pane);
function renderRefs(notes){
 scheduleSources();renderAccounts();
}
let writingPage=1,writingSignature="";
$("writingSearch").oninput=()=>{writingPage=1;renderWriting();};
function renderWriting(){
 const query=$("writingSearch").value;
 const jobs=state.jobs.filter(j=>["按我口吻写稿","今日选题","稿件对话"].includes(j.kind)&&searchable([j.request,j.category,j.kind],query));
 const result=pageSlice(jobs,writingPage);writingPage=result.page;
 const signature=JSON.stringify([query,jobs.length,result.page,...result.items.map(j=>[j.id,j.status])]);
 if(signature!==writingSignature){
  writingSignature=signature;
  list($("recentWriting"),result.items.map(j=>row(j.request||j.kind,j.category+" · "+j.created.slice(5,16).replace("T"," "),j.status,()=>jobDetail(j.id))),query?"没有符合条件的稿件。":"写过的稿件和选题会留在这里。");
  pageControls($("writingPager"),result,p=>{writingPage=p;renderWriting();});
 }
 const j=state.jobs.find(j=>j.id===writingJob)||(paperJobRecord?.id===writingJob?paperJobRecord:null);
 const progress=$("paperProgress");progress.hidden=!j;
 if(j){const status=j.kind==="按我口吻写稿"&&j.status==="分析中"?"正在写稿":j.status;progress.replaceChildren(el("span",j.category+" · "+status));if(j.thread_id)progress.append(chatLink(j));
  if(j.kind==="按我口吻写稿"&&j.status==="失败"&&!j.thread_id)progress.append(labelButton("重新提交本稿",async()=>{
   try{await api("writing/retry",{job:j.id});pendingDraft={job:j.id,text:$("draft").value,title:$("draftTitle").value};rememberDraft();await refreshJobs();}catch(e){toast(e.message);}
  }));
 }
 if(j){
  if(selectedView==="desk"&&!$("talkForm").closest("[data-desk-section]").hidden)refreshConversation().catch(e=>{$("talkState").textContent=e.message;});
  $("writeStatus").replaceChildren(document.createTextNode("上次任务 · "+j.status+"　"));
  if(j.thread_id){$("writeStatus").append(chatLink(j));if(!roomState.chat&&j.status==="分析中")refreshRoom().catch(()=>{});}
  updatePending(j).catch(e=>{$("draftStatus").textContent=e.message;});
  if(["已完成","报告待入库","稿件待保存","失败"].includes(j.status)){
   const b=el("button","查看结果","link");b.type="button";b.onclick=()=>jobDetail(j.id);$("writeStatus").append(b);
  }
 }
}
function spokenText(text){
 const output=[];
 for(let line of text.split(/\r?\n/)){
  if(/^\s*<!--写稿核查-->/.test(line))break;
  line=line.replace(/^\s*【(?:原片(?:\s[^】]*)?|(?:镜头提示|画面提示|剪辑提示)[：:][^】]*)】\s*/,"");
  if(/^\s*(?:#{1,6}\s+|【(?:镜头提示|画面提示|剪辑提示)】|(?:镜头提示|画面提示|剪辑提示)[：:])/.test(line))continue;
  output.push(line.replace(/^\s*(?:【口播】|口播[：:])\s*/,""));
 }
 return output.join("\n").replace(/\n{3,}/g,"\n\n").trim();
}
function updateReading(){
 const body=spokenText($("draft").value);
 const units=(body.match(/[\p{Script=Latin}\p{N}]+|\p{L}/gu)||[]).length;
 $("words").textContent=units?$("draft").value.trim().length+" 字 · 口播约 "+Math.ceil(units/5)+"–"+Math.ceil(units/3.5)+" 秒":"0 字口播";
 $("words").title="按每秒约 3.5 至 5 个汉字或词估算，实际以试读为准。";
 $("copySpoken").disabled=!body;
}
$("copySpoken").onclick=async()=>{
 const body=spokenText($("draft").value);if(!body)return;
 try{await navigator.clipboard.writeText(body);toast("口播已复制，可以直接试读。");}
 catch{$("spokenCopyText").value=body;$("spokenCopyDlg").showModal();$("spokenCopyText").select();}
};
function rememberDraft(){
 const draft=$("draft").value,brief=$("brief").value;
 updateReading();
 try{localStorage.setItem("langye-writing-v2:"+state.vault,JSON.stringify({draft,brief,title:$("draftTitle").value,key:draftKey,rev:draftRev,cat:draftCat,job:writingJob,pending:pendingDraft,account:writingAccount(),draftAccount,draftStyleId,pickScopes,attached:[...attached],category:$("writeCat").value,approved:approvedDraft}));}
 catch{$("draftStatus").textContent="浏览器草稿缓存已满，请保存到文案库。";}
}
let pendingDraft=null,approvedDraft=false,restoredCategory="",loadingResult=false,nextWriteChoice=null;
async function useDraft(j){
 if($("draft").value.trim()&&!window.confirm("打开这份稿件？当前稿纸会先保存。"))return;
 if($("draft").value.trim())await persistDraft(approvedDraft);
 if($("detailDlg").open)$("detailDlg").close();
 setView("desk/paper");await loadPaper(j);writingJob=j.id;pendingDraft=null;rememberDraft();$("draft").focus();
}
async function loadPaper(j){
 let d={text:j.result,title:(j.request||j.kind).slice(0,48),category:j.category,key:"",rev:"",approved:false};
 if(j.note?.endsWith("/工作台草稿-"+j.id+".md"))d=await api("writing/draft?job="+j.id);
 draftAccount=d.account||writingAccount();draftStyleId=d.settings?.styleId||"";
 $("draft").value=d.text;$("draftTitle").value=d.title;draftKey=d.key;draftRev=d.rev;draftCat=d.category;approvedDraft=d.approved;
 $("draftStatus").textContent=d.key?"已保存到 Obsidian":"可编辑并保存这版";rememberDraft();
}
async function updatePending(j){
 if(!pendingDraft||pendingDraft.job!==j.id||loadingResult)return;
 loadingResult=true;
 try{
 if(j.status==="分析中")return;
  if(!["已完成","稿件待保存","失败","中断"].includes(j.status))return;
  const result=await api("job?id="+j.id);
  if(pendingDraft?.job!==j.id)return;
  $("writeLive").textContent="";
  if(j.status==="失败"||j.status==="中断"){$("draftStatus").textContent=result.result;pendingDraft=null;}
  else if(pendingDraft.text===$("draft").value&&pendingDraft.title===$("draftTitle").value){await loadPaper(result);pendingDraft=null;}
  else{$("draftStatus").textContent="新稿已返回。你正在编辑的内容已保留，可点「查看结果」打开新稿。";pendingDraft=null;}
  rememberDraft();await refreshRoom();
 }finally{loadingResult=false;}
}
function restoreWriting(){
 try{
 $("revealWriting").checked=localStorage.getItem("langye-reveal:"+state.vault)==="true";
 const scoped="langye-writing-v2:"+state.vault;
 let record=localStorage.getItem(scoped);
 if(!record&&localStorage.getItem("langye-writing-v1")&&!localStorage.getItem("langye-writing-migrated")){
  record=localStorage.getItem("langye-writing-v1");localStorage.setItem(scoped,record);localStorage.setItem("langye-writing-migrated",state.vault);
 }
 if(!record){
  const latest=state.jobs.find(j=>j.kind==="按我口吻写稿"&&(j.note?.endsWith("/工作台草稿-"+j.id+".md")||["排队中","分析中"].includes(j.status)));
  if(latest){writingJob=latest.id;pendingDraft={job:latest.id,text:"",title:""};}
  return;
 }
 const saved=JSON.parse(record);
 $("writeAccount").value=saved.account||"默认账号";draftAccount=saved.draftAccount||saved.account||"默认账号";
 pickScopes=saved.pickScopes||{};attached=new Set(saved.attached||[]);draftStyleId=saved.draftStyleId||"";
 $("brief").value=saved.brief||"";$("draft").value=saved.draft||"";$("draftTitle").value=saved.title||"";draftKey=saved.key||"";draftRev=saved.rev||"";draftCat=saved.cat||"";writingJob=saved.job||"";pendingDraft=saved.pending||null;restoredCategory=saved.category||"";approvedDraft=!!saved.approved;$("words").textContent=$("draft").value.trim().length+" 字";
 updateReading();
}catch{}
}
for(const id of ["draft","draftTitle","brief"])$(id).oninput=()=>{if(id==="brief")scheduleSources();else{approvedDraft=false;$("draftStatus").textContent="稿纸已修改，待保存";}rememberDraft();};
$("briefForm").onsubmit=async e=>{
 e.preventDefault();$("writeBtn").disabled=true;
 try{
  const kind=$("writeKind").value;
  const using=await getPlan();
  const topic=currentPicks().rankedTopic;
  const request=$("brief").value.trim()||(kind==="今日选题"?"给我今天和明天的教学选题。":topic?"参考榜单选题《"+topic.title+"》，给我写一条原创教学口播。":using.content.length?"用我选的案例，写一篇符合本次口吻的原创口播。":"");
  await dispatchWriting(kind,request,"");
 }catch(err){$("writeStatus").textContent=err.message;toast(err.message);}finally{$("writeBtn").disabled=false;}
};
async function persistDraft(approved,confirmStyle=""){
 const text=$("draft").value.trim(),title=$("draftTitle").value.trim()||text.split(/\r?\n/)[0].slice(0,48);
 if(!text)throw Error("请先填写正文。");
 if(!draftKey)draftAccount=writingAccount();
 const cat=draftCat||$("writeCat").value;
 const result=await api("draft",{title,text,category:cat,key:draftKey,rev:draftRev,approved,account:draftAccount,confirmStyle});
 draftKey=result.key;draftRev=result.rev;draftCat=cat;approvedDraft=approved;rememberDraft();
 $("draftStatus").textContent=approved?"已确认 · "+draftAccount+" 的"+cat+"样稿"+(result.learning==="归纳中"?"，Codex 正在更新口吻档案。":""):"已保存到 Obsidian 文案库";
}
for(const [id,approve] of [["saveDraft",false],["approveDraft",true]])$(id).onclick=async()=>{
 $(id).disabled=true;try{const cat=draftCat||$("writeCat").value,account=draftKey?draftAccount:writingAccount();
 const context=approve&&!draftStyleId?await api("writing/preview",{category:cat,account,selection:currentPicks(cat,account)}):null;
 await persistDraft(approve||approvedDraft,draftStyleId||context?.card.id||"");await refreshNotes();}catch(e){$("draftStatus").textContent=e.message;}finally{$(id).disabled=false;}
};
async function dispatchWriting(kind,request,base){
 if(!request){$("brief").focus();throw Error("写一句你想教什么，或选一个内容案例。");}
 if(pendingDraft&&state.jobs.some(j=>j.id===pendingDraft.job&&["分析中","排队中"].includes(j.status)))throw Error("这篇还在写，返回后可以继续改。");
 if(uploading)throw Error("素材正在接收或解析，请在就绪后写稿。");
 const category=base?draftCat||$("writeCat").value:$("writeCat").value;
 const account=base&&draftKey?draftAccount:writingAccount();
 const parent=base?draftKey:"";
 await refreshRoom();
 let routeChoice=roomState.configured?null:nextWriteChoice;
 if(!roomState.configured&&!(parent&&state.jobs.some(j=>j.id===parent&&j.thread_id))){
  routeChoice=routeChoice||await routeDialog(true);
  if(!routeChoice){$("writeStatus").textContent="已保留创作想法，尚未派稿。";return false;}
  nextWriteChoice=routeChoice;
 }
 if($("draft").value.trim())await persistDraft(approvedDraft);
 const pick=currentPicks(category,account);
 if(hasPendingVideo(category,account))throw Error("还有参考视频待加入这篇稿。请先完成接收，或取消本次引用。");
 const signature=JSON.stringify([kind,request,category,account,pick,routeChoice,parent,base]);
 if(pendingDispatch?.signature!==signature)pendingDispatch={signature,id:crypto.randomUUID().replaceAll("-","")};
 const task=await api("tasks",{kind,request,category,account,selection:pick,assets:pick.assets||[],desk:true,composerVersion:3,routeChoice,
  clientRequestId:pendingDispatch.id,needsVideo:/这[个段条份]视频素材|照着(?:这个|这段)?画面|按(?:照)?这[个段条份](?:视频|原片)|根据(?:这段|这个)原片/.test(request),
  showChat:$("revealWriting").checked,draftText:base,parentDraft:parent,draftTitle:base?$("draftTitle").value:""});
 pendingDispatch=null;
 if(!base&&kind==="按我口吻写稿"){$("draft").value=$("draftTitle").value="";draftKey=draftRev="";draftCat=category;draftAccount=account;draftStyleId=pick.styleId||"";approvedDraft=false;$("draftStatus").textContent="正在写稿，进度在下方的本稿聊天。";}
 nextWriteChoice=null;writingJob=task.id;pendingDraft=kind==="按我口吻写稿"?{job:task.id,text:$("draft").value,title:$("draftTitle").value}:null;
 rememberDraft();$("writeStatus").textContent="已提交到所选 Codex 聊天";if(selectedView==="desk"&&kind==="按我口吻写稿")setView("desk/paper/"+task.id);await refreshJobs();return true;
}

let sourceTimer=0,sourceVersion=0,roomDirectory=null,roomState={};
const incomingChat=new URLSearchParams(location.search).get("chat");
if(incomingChat&&/^[0-9a-f-]{36}$/i.test(incomingChat))sessionStorage.setItem("langye-opening-chat",incomingChat);
const openingChat=()=>sessionStorage.getItem("langye-opening-chat")||roomDirectory?.opening||"";
$("writeCat").onchange=()=>{activateScope();rememberDraft();recoverVideos().catch(e=>uploadMessage(e.message));};
async function refreshRoom(){
 roomState=await api("writing/room");
 $("roomName").textContent=roomState.configured?"聊天设置 · "+({each:"每稿新建",reuse:"沿用新建聊天",existing:"已连接聊天"}[roomState.strategy]||"已设置"):"聊天设置";
}
let roomResolve=null,roomRequest=0;
function showChatOptions(){
 if(!roomDirectory)return;
 const project=$("roomProject").value,folder=roomDirectory.projects.find(p=>p.id===project)?.cwd;
 const chats=roomDirectory.chats.filter(t=>project==="*"||t.project===project||folder&&t.cwd.replace(/^\\\\\?\\/,"").toLowerCase()===folder.replace(/^\\\\\?\\/,"").toLowerCase());
 $("roomChat").replaceChildren(...chats.map(t=>new Option(t.name+" · "+t.id.slice(-6),t.id)));
 if(chats.some(t=>t.id===roomState.chat))$("roomChat").value=roomState.chat;
 const existing=$("roomMode").value==="existing";
 $("roomChatLabel").hidden=!existing;
 $("roomApply").disabled=existing?!chats.length:project==="*";
 $("roomCurrent").hidden=!roomDirectory.chats.some(c=>c.id===openingChat());
}
function routeDialog(sending){
 if($("roomDlg").open)return Promise.resolve(null);
 const version=++roomRequest,dlg=$("roomDlg");
 $("roomTitle").textContent=sending?"这篇稿子在哪个聊天写？":"聊天设置";
 $("roomApply").textContent=sending?"确认并开始写稿":"保存选择";
 $("rememberRoom").parentElement.hidden=!sending;$("rememberRoom").checked=true;
 $("roomMode").value=roomState.strategy||"reuse";$("roomMsg").textContent="正在读取 Codex 项目和聊天…";
 $("roomApply").disabled=true;$("roomCurrent").hidden=true;roomDirectory=null;dlg.showModal();
 api("writing/directory").then(d=>{
  if(version!==roomRequest||!dlg.open)return;
  roomDirectory=d;
  $("roomProject").replaceChildren(new Option("当前文案工程",""),...d.projects.map(p=>new Option(p.name,p.id)),new Option("所有项目的聊天","*"));
  $("roomProject").value=roomState.project||d.defaultProject||"";
  if(roomState.strategy==="existing"&&!roomState.project)$("roomProject").value="*";
  showChatOptions();$("roomMsg").textContent="";
 }).catch(e=>{if(version===roomRequest)$("roomMsg").textContent=e.message;});
 return new Promise(resolve=>{roomResolve=resolve;});
}
$("roomMode").onchange=()=>{if($("roomMode").value!=="existing"&&$("roomProject").value==="*")$("roomProject").value=roomDirectory?.defaultProject||"";showChatOptions();};
$("roomProject").onchange=showChatOptions;
$("roomDlg").addEventListener("close",()=>{roomRequest++;if(roomResolve){roomResolve(null);roomResolve=null;}});
$("roomApply").onclick=()=>{const resolve=roomResolve;roomResolve=null;
 const choice={strategy:$("roomMode").value,project:$("roomProject").value,chat:$("roomChat").value,remember:$("rememberRoom").checked};
 $("roomDlg").close();if(resolve)resolve(choice);
};
$("roomCurrent").onclick=()=>{$("roomMode").value="existing";$("roomProject").value="*";showChatOptions();$("roomChat").value=openingChat();};
$("roomName").onclick=async()=>{try{const c=await routeDialog(false);if(c){await api("writing/room",c);nextWriteChoice=null;await refreshRoom();toast("已保存聊天选择");}}catch(e){toast(e.message);}};
$("revealWriting").onchange=()=>localStorage.setItem("langye-reveal:"+state.vault,String($("revealWriting").checked));
