"use strict";
const dyFields=["点赞","收藏","评论","分享","播放"];
let dyActive="",authTimer,authPending=false,accountBusy=false,loadedKind="",worksRequest=0;
const visibleWorks=new Map();
function isDyLink(value){
 return /^https?:\/\/(?:v\.douyin\.com\/|(?:(?:www|m)\.)?(?:ies)?douyin\.com\/(?:(?:share\/)?(?:video|note)\/\d+|.*[?&]modal_id=\d+))/i.test(value||"");
}
async function embedVideo(target,link){
 const status=el("p","加载抖音预览…","hint");
 target.replaceChildren(status);
 try{
  const {id}=await api("dy/resolve",{link});
  if(!status.isConnected)return;
  if(!id)throw Error("这条短链接未能识别出作品。");
  const player=document.createElement("iframe");
  player.title="抖音作品预览";
  player.sandbox="allow-scripts allow-same-origin allow-presentation";
  player.allow="autoplay; fullscreen";
  player.referrerPolicy="origin";
  player.src="https://open.douyin.com/player/video?vid="+id+"&autoplay=1";
  const retry=el("button","重新载入","link");
  retry.type="button";retry.onclick=()=>embedVideo(target,link);
  const controls=el("div","","playerHelp");
  controls.append(downloadButton(link),retry);
  const stage=el("div","","playerStage");
  stage.append(player);
  target.replaceChildren(stage,controls);
 }catch(e){status.textContent=e.message;}
}
async function previewWork(link,work){
 $("previewTitle").textContent=shortTitle(work?.title||"视频预览");
 $("previewMeta").textContent=work?dySnapshots([work]):"";
 const action=$("previewAnalyze");
 action.hidden=!work;
 action.onclick=()=>{
  $("previewDlg").close();
  runLink(link,work.origin==="本人作品"?"本人作品":"同行参考",$("dyCat").value,action);
 };
 $("previewDlg").showModal();
 await embedVideo($("previewVideo"),link);
}
$("previewDlg").onclose=()=>$("previewVideo").replaceChildren();
$("previewLink").onclick=()=>{if($("dyUrl").reportValidity())previewWork($("dyUrl").value);};
function dySnapshots(records){
 const latest={};for(const r of records)Object.assign(latest,r.metrics);
 return dyFields.filter(f=>latest[f]!=null).map(f=>f+" "+latest[f]).join("　");
}
async function dyBoard(){
 const generation=++archiveState.request;
 try{
  const items=await api("dy/board");
  if(generation!==archiveState.request)return;
  archiveState.snapshots=new Map(items.map(n=>[n.id,[...(n.snapshots||[])].sort((a,b)=>String(a.at).localeCompare(String(b.at)))]));
  $("archiveNotice").textContent="";renderArchive();
 }catch(e){if(generation===archiveState.request)$("archiveNotice").textContent="暂时无法读取互动数据："+e.message;}
}
function renderAuth(s){
 const pending=s.status==="等待扫码";authPending=pending;
 $("dyState").textContent=s.status;$("dyBegin").hidden=s.status==="已授权";$("dyBegin").textContent=pending?"刷新二维码":"抖音扫码登录";
 if(pending&&s.qr){$("dyQr").src=s.qr;$("dyQr").hidden=false;}
 else if(!pending){$("dyQr").removeAttribute("src");$("dyQr").hidden=true;}
 clearTimeout(authTimer);
 if(pending){
  $("dyMessage").textContent="用抖音 App 扫码并在手机确认，这里会自动更新。";
  authTimer=setTimeout(()=>checkAccount("complete").catch(e=>{$("dyMessage").textContent=e.message;checkAgain();}),Math.max(3,Number(s.retry)||4)*1000);
 }
}
function checkAgain(){clearTimeout(authTimer);if(authPending)authTimer=setTimeout(()=>checkAccount("complete").catch(e=>{$("dyMessage").textContent=e.message;checkAgain();}),6000);}
async function checkAccount(action="status"){
 if(accountBusy)return;
 accountBusy=true;
 try{
  const s=await api("dy/auth",{action});renderAuth(s);
  if(s.status==="已授权"&&!loadedKind)await dyWorks(localStorage.getItem("dyList")==="我的收藏"?"我的收藏":"本人作品");
  if(s.status!=="已授权"&&s.status!=="等待扫码"){
   loadedKind="";worksRequest++;visibleWorks.clear();$("dyMore").hidden=$("dyListTools").hidden=$("dyPager").hidden=true;
   $("dyWorks").replaceChildren();$("dyMessage").textContent="扫码后即可读取作品。";
  }
 }finally{accountBusy=false;}
}
let dyListPage=1;
function showDyList(){
 const key=$("dySearch").value,order=$("dyOrder").value;
 const values=[...visibleWorks.values()].filter(n=>searchable([n.title,n.id],key));
 if(order!=="native")values.sort((a,b)=>(Number(b.metrics?.[order]??-1))-(Number(a.metrics?.[order]??-1)));
 const result=pageSlice(values,dyListPage,6);dyListPage=result.page;
 $("dyListTools").hidden=!visibleWorks.size;
 const rows=result.items.map(n=>{
  const link="https://www.douyin.com/video/"+n.id,title=shortTitle(n.title||"抖音作品 "+n.id);
  const line=el("article","","workLine"),open=labelButton("",()=>previewWork(link,n).catch(e=>toast(e.message)),"live-title");
  const strong=el("strong",title);strong.title=n.title||title;
  open.append(strong,el("small",dySnapshots([n])));
  const actions=el("div","","record-actions");
  actions.append(actionButton("预览",()=>previewWork(link,n)),labelButton("收录分析",e=>runLink(link,n.origin==="本人作品"?"本人作品":"同行参考",$("dyCat").value,e.currentTarget),"secondary compact"));
  line.append(open,actions);return line;
 });
 list($("dyWorks"),rows,visibleWorks.size?"没有符合条件的作品。":"这次没有返回作品。");
 pageControls($("dyPager"),result,p=>{dyListPage=p;showDyList();});
}
$("dySearch").oninput=$("dyOrder").onchange=()=>{dyListPage=1;showDyList();};
async function dyWorks(kind,cursor=null){
 const sequence=++worksRequest;
 loadedKind=kind;
 localStorage.setItem("dyList",kind);
 $("dyMine").setAttribute("aria-pressed",kind==="本人作品");
 $("dyFav").setAttribute("aria-pressed",kind==="我的收藏");
 $("reviewMine").hidden=kind==="我的收藏";
 const listBox=$("dyWorks"), more=$("dyMore");
 if(!cursor){visibleWorks.clear();listBox.replaceChildren();dyListPage=1;$("dySearch").value="";$("dyListTools").hidden=$("dyPager").hidden=true;}
 more.hidden=true;
 $("dyMessage").textContent="正在读取"+kind+"…";
 try{
  const page=await api("dy/page",{kind,cursor});
  if(sequence!==worksRequest)return;
  const previous=visibleWorks.size;
  for(const n of page.items)if(!visibleWorks.has(n.id))visibleWorks.set(n.id,n);
  if(cursor&&visibleWorks.size>previous&&$("dyOrder").value==="native"&&!$("dySearch").value)dyListPage=Math.floor(previous/6)+1;
  showDyList();
  more.hidden=!page.cursor;
  more.onclick=()=>dyWorks(kind,page.cursor);
  $("dyMessage").textContent=kind+" · 已显示 "+visibleWorks.size+" 条"+(page.items.length?"":" · 抖音这页未返回作品详情");
 }catch(e){
  if(sequence!==worksRequest)return;
  more.hidden=!cursor;
  $("dyMessage").textContent=kind+"读取失败 · "+e.message;
 }
}
async function runLink(link,kind,category,button){
 if(selectedView==="mine"){
  const archived=state.notes.find(n=>n.source===link);
  if(archived)category=archived.category;
 }
 if(button.disabled)return;
 button.disabled=true;
 try{
  const res=await api("dy/import",{link,kind,category,account:$("linkAuthor").value.trim()||writingAccount(),author:$("linkAuthor").value.trim(),showChat:true,inspectVideo:button===$("dySave")&&$("inspectVideo").checked});
  dyActive=res.id;$("dyFeedback").textContent="正在采集，结果将交回「我的档案」。";
  await refreshJobs();await jobDetail(res.id);
 }catch(e){toast(e.message);$("dyFeedback").textContent=e.message;}finally{button.disabled=false;}
}
$("dyForm").onsubmit=e=>{e.preventDefault();runLink($("dyUrl").value,$("dyKind").value,$("dyCat").value,$("dySave"));};
$("dyBegin").onclick=()=>checkAccount("begin").catch(e=>toast(e.message));
$("dyMine").onclick=()=>dyWorks("本人作品").catch(e=>toast(e.message));
$("dyFav").onclick=()=>dyWorks("我的收藏").catch(e=>toast(e.message));
$("dyReload").onclick=async()=>{const b=$("dyReload");b.disabled=true;try{await refreshNotes();await dyBoard();}catch(e){toast(e.message);}finally{b.disabled=false;}};
window.addEventListener("focus",()=>{if(state&&selectedView==="mine"&&activePane==="account"&&!authPending)checkAccount().catch(e=>toast(e.message));});
setInterval(async()=>{if(!dyActive)return;try{const j=await api("job?id="+dyActive);$("dyFeedback").textContent=j.status+" · "+j.kind;if(!["排队中","采集中","分析中"].includes(j.status)){dyActive="";await refreshNotes();if(selectedView==="mine")await dyBoard();}}catch{}},4500);
$("reviewMine").onclick=async()=>{
 const btn=$("reviewMine");btn.disabled=true;
 try{
  const j=await api("tasks",{showChat:true,kind:"本人数据复盘",category:$("dyCat").value,request:"复盘这次官方实际返回的本人作品，结合教学方向给出下一条可拍的选题，列明证据与观察范围。"});
  setView("mine/reports");await jobDetail(j.id);
 }catch(e){toast(e.message);}finally{btn.disabled=false;}
};
