"use strict";
let trendId=new URL(location.href).searchParams.get("report")||"",trendStamp="",excludeWork="";
let trendFormTouched=false;
$("trendForm").addEventListener("input",()=>{trendFormTouched=true;});
function actionButton(text,handler,style="link"){
 const b=el("button",text,style);b.type="button";
 b.onclick=async()=>{
  b.disabled=true;
  try{await handler(b);}catch(e){toast(e.message);}
  finally{b.disabled=false;}
 };
 return b;
}
function renderLocal(apps){
 window.suiteWriterSetup?.(apps,openWorkbenchVault);
 for(const name of ["codex","obsidian"]){
  document.querySelector('[data-local="'+name+'"]').hidden=!apps?.[name];
  document.querySelector('[data-install="'+name+'"]').hidden=!!apps?.[name];
 }
}
let pendingVaultNote="";
async function openWorkbenchVault(action,note=""){
 const result=await api("local",{action,note});
 $("localStatus").textContent=result.message;
 const dialog=$("vaultPickerDlg");
 if(result.vaultPath){
  pendingVaultNote=note;
  $("vaultPickerPath").value=result.vaultPath;
  $("vaultPickerStatus").textContent=dialog.open?"Obsidian 还没有登记这个文件夹。请在仓库管理器中选好后重试。":"";
  if(!dialog.open)dialog.showModal();
 }else if(dialog.open){
  dialog.close();
 }
 if(action==="setup")renderLocal((await api("state")).apps);
}
$("copyVaultPath").onclick=async()=>{
 const input=$("vaultPickerPath");
 try{await navigator.clipboard.writeText(input.value);$("vaultPickerStatus").textContent="已复制，可以粘贴到文件夹选择窗口。";}
 catch{input.focus();input.select();$("vaultPickerStatus").textContent="路径已选中，按 Ctrl+C 复制。";}
};
$("retryVaultNote").onclick=async()=>{
 const button=$("retryVaultNote");
 button.disabled=true;
 try{await openWorkbenchVault("obsidian",pendingVaultNote);}
 catch(e){$("vaultPickerStatus").textContent=e.message;}
 finally{button.disabled=false;}
};
for(const b of all("[data-local]"))b.onclick=async()=>{
 const action=b.dataset.local;
 b.disabled=true;$("localStatus").textContent="处理中…";
 try{
  if(action==="setup"||action==="obsidian"){await openWorkbenchVault(action);return;}
  const result=await api("local",{action});
  $("localStatus").textContent=result.message;
  if(action==="backup"){await refreshNotes();toast("作品目录和本机备份已更新");}
 }catch(e){$("localStatus").textContent=e.message;toast(e.message);}
 finally{b.disabled=false;}
};
function downloadButton(link){
 const wrap=el("div","","playerActions");
 const msg=el("small","");
 const folder=actionButton("打开文件夹",()=>api("downloads",{}));folder.hidden=true;
 wrap.append(actionButton("↓ 下载视频",async b=>{
  msg.textContent="正在保存播放器提供的 MP4…";
  try{
   const title=b.closest("dialog")?.querySelector("h2")?.innerText||"抖音作品";
   const res=await api("download",{link,title});
   msg.textContent="已存到 下载 / 朗夜帧";msg.title=res.path;folder.hidden=false;
  }catch(e){msg.textContent=e.message;}
 },"secondary"),msg,folder);
 return wrap;
}
const biliId=link=>link?.match(/^https:\/\/www\.bilibili\.com\/video\/(BV[a-zA-Z0-9]{10})/)?.[1];
function biliPlayer(target,id){
 const player=document.createElement("iframe");
 player.title="B站作品";player.src="https://player.bilibili.com/player.html?bvid="+id+"&autoplay=0";
 player.allow="fullscreen";player.sandbox="allow-scripts allow-same-origin allow-presentation";
 player.className="biliPlayer";target.replaceChildren(player,downloadButton("https://www.bilibili.com/video/"+id));
}
function trendRow(item,idx,job){
 const row=el("article","","trendRow");
 const desc=el("div","");
 const preview=()=>{
  $("previewDlg").showModal();$("previewTitle").textContent=shortTitle(item.title);
  $("previewMeta").textContent=dySnapshots([item]);
  $("previewAnalyze").hidden=false;$("previewAnalyze").onclick=()=>{$("previewDlg").close();collect.click();};
  if(item.platform==="抖音")embedVideo($("previewVideo"),item.source);
  else biliPlayer($("previewVideo"),item.id);
 };
 const collect=actionButton("收录分析",async()=>{
  const task=await api("ranked/import",{job:job.id,work:item.id});
  dyActive=task.id;await refreshJobs();await jobDetail(task.id);
 },"secondary");
 const info=el("small",item.platform+" · "+item.author+" · "+item.day+" 发布");
 const title=el("a",shortTitle(item.title),"trendTitle");
 title.href=item.source;title.onclick=e=>{e.preventDefault();preview();};
 const tools=el("div","","rankTools");
 tools.append(actionButton("用这个选题写稿",()=>startFromRank(item,job),"secondary"),actionButton("▶ 预览",preview),collect,actionButton("复制链接",async()=>{await navigator.clipboard.writeText(item.source);toast("已复制");}));
 const count=el("strong",item.metrics.点赞.toLocaleString()+" 赞","likeCount");
 count.title=item.at;
 desc.append(info,title);if(item.reason)desc.append(el("p",clean(item.reason)));desc.append(tools);
 const metric=el("div","","rank-metric");metric.append(count);
 if(Number.isFinite(item.metrics.收藏))metric.append(el("small","收藏 "+item.metrics.收藏.toLocaleString("zh-CN")));
 if(Number.isFinite(item.metrics.评论))metric.append(el("small","评论 "+item.metrics.评论.toLocaleString("zh-CN")));
 if(item.at)metric.append(el("small",item.at.slice(0,16).replace("T"," ")+" 记录"));
 row.append(el("strong",String(idx+1).padStart(2,"0"),"position"),desc,metric);
 return row;
}
async function renderTrends(){
 const jobs=state.jobs.filter(j=>j.kind==="每日赛道爆款");
 const job=jobs.find(j=>j.id===trendId)||jobs.find(j=>/近(?:1|7|30)天/.test(j.request))||jobs[0];
 if(!job){$("trendHistory").hidden=true;$("trendNotes").hidden=true;$("trendStatus").textContent="还没有榜单。选好赛道后点「检索爆款」。";$("trendList").replaceChildren();$("trendPager").hidden=true;return;}
 const stamp=job.id+job.status+job.thread_id+jobs.length;
 if(stamp===trendStamp)return;
 trendStamp=stamp;trendId=job.id;
 const history=$("trendHistory");history.hidden=false;history.replaceChildren(...jobs.map(j=>new Option(j.created.slice(5,16).replace("T"," ")+" · "+j.request,j.id)));history.value=job.id;
 const status=$("trendStatus"),summary=$("trendSummary"),notes=$("trendNotes"),listBox=$("trendList");
 status.replaceChildren(el("span",job.status,"status-label "+(job.status==="已完成"?"ready":"pending")),el("span",job.request));
 if(job.thread_id)status.append(chatLink(job));
 listBox.replaceChildren();summary.replaceChildren();notes.hidden=true;notes.open=false;$("trendPager").hidden=true;
 if(["排队中","分析中","采集中"].includes(job.status)){listBox.append(el("p","正在核对原作与互动数据，榜单会自动更新。","empty"));return;}
 try{
  const full=await api("job?id="+job.id);if(stamp!==trendStamp)return;
  if(!full.ranking){listBox.append(el("p",full.result||"这次检索没有可显示的榜单。","rank-message"));return;}
  const rank=JSON.parse(full.ranking),minimum=rank.minLikes??10000;
  const items=rank.items.filter(r=>r.metrics?.点赞>=minimum).sort((a,b)=>b.metrics.点赞-a.metrics.点赞);
  if(!trendFormTouched){
   $("trendCat").value=job.category;$("trendTopic").value=rank.topic||"";$("trendPlatform").value=rank.platform;
   $("trendDays").value=String(rank.days);$("trendLikes").value=String(minimum);
  }
  const today=new Date(),queried=job.created.slice(0,10);
  const localDay=[today.getFullYear(),String(today.getMonth()+1).padStart(2,"0"),String(today.getDate()).padStart(2,"0")].join("-");
  status.replaceChildren(el("strong",items.length+" 条入榜"),el("span",(queried===localDay?"本日检索":"历史检索")+" · "+job.created.slice(0,16).replace("T"," ")),el("span",rank.since+" 至 "+rank.until+" 发布 · "+minimum.toLocaleString()+" 赞起"));
  if(job.thread_id)status.append(chatLink(job));
  if(rank.summary){summary.append(el("p",clean(rank.summary)));notes.hidden=false;}
  if(rank.nativeCount===0){
   const fallback=el("span","本次抖音样本来自公开网页。");
   const link=el("a","去抖音对照","link");link.href="https://www.douyin.com/search/"+encodeURIComponent(rank.topic||job.category);link.target="_blank";link.rel="noopener noreferrer";status.append(fallback,link);
  }
  function showPage(page){
   const result=pageSlice(items,page);
   list(listBox,result.items.map((n,i)=>trendRow(n,(result.page-1)*8+i,job)),"本次检索没有核实到达到门槛的作品。");
   pageControls($("trendPager"),result,showPage);
  }
  showPage(1);
 }catch(e){trendStamp="";listBox.replaceChildren(el("p","读取榜单失败："+e.message,"empty"));}
}
$("trendHistory").onchange=()=>{trendId=$("trendHistory").value;trendFormTouched=false;renderTrends();};
$("trendTopic").oninput=()=>excludeWork="";
$("trendForm").onsubmit=async e=>{
 e.preventDefault();$("trendSearch").disabled=true;
 const category=$("trendCat").value,platform=$("trendPlatform").value,days=Number($("trendDays").value),topic=$("trendTopic").value.trim();
 try{
  const minLikes=Number($("trendLikes").value);
  const label=[topic||category,platform,"近"+days+"天",minLikes.toLocaleString("en-US")+"赞起"].join(" · ");
  const ongoing=!excludeWork&&state.jobs.find(j=>j.category===category&&j.kind==="每日赛道爆款"&&["排队中","分析中"].includes(j.status)&&j.request===label);
  const job=ongoing||await api("tasks",{kind:"每日赛道爆款",category,platform,days,topic,minLikes,exclude:excludeWork});
  trendId=job.id;await refreshJobs();
 }catch(e){toast(e.message);}finally{$("trendSearch").disabled=false;}
};
function similar(n){
 $("detailDlg").close();setView("trends");
 $("trendCat").value=n.category;$("trendTopic").value=shortTitle(n.title).slice(0,90);
 excludeWork=n.source.split("/").filter(Boolean).at(-1);
 $("trendForm").requestSubmit();
}

function chapterView(root,text){
 root.append(el("h3","分段复盘"));
 root.append(el("small","分段依据口播和画面，时间取整。剪法是待测试的建议。","at"));
 for(const line of clean(text).split(/\n+/).filter(Boolean)){
  const parts=line.replace(/^[-*] /,"").split(/[｜|]/);
  const card=el("div","","chapter");
  card.append(el("strong",parts.shift()));
  parts.forEach((p,i)=>card.append(el("div",p,i===parts.length-1?"edit":"")));
  root.append(card);
 }
}
function speechView(root,n,data,sections,raw){
 const saved=data.report.match(/^## 口播整理[ \t]*\n([\s\S]*?)(?=^## |\s*$(?![\s\S]))/m)?.[1];
 const exact=["手动调整的提取文案","手动录入","导入文本或字幕","创作中","B站公开简介"].includes(n.coverage);
 const polished=!exact&&(saved||sections["口播整理"]);
 let text=raw;
 if(polished){
  text=clean(polished).replace(/^以下[^\n]*\n+/,"")
    .replace(/^\d\d:\d\d[–—-](?:\d\d:\d\d|片尾)(?:｜[^\n]*)?\s*/gm,"")
    .replace(/(。”|！”|？”)(?:此处画面|其中)[^\n]+/g,"$1").trim();
 }else if(!exact){
  const lines=raw.match(/^\[\d+:\d+\.\d+–[^\n]+/gm);
  if(lines?.length){
   text=lines.map(l=>l.replace(/^\[[^\]]+\]\s*/,"")).join("\n");
  }else text=raw.split(/^## /m)[0].trim();
  text=readableCaptions(text);
 }
 if(n.coverage==="B站公开简介")root.append(el("small","B站公开简介","at"));
 if(!polished&&!exact&&n.linkCard){
  const pending=state.jobs.find(j=>j.kind==="爆点分析"&&["排队中","分析中","采集中"].includes(j.status)&&JSON.parse(j.sources||"[]").includes(n.id));
  if(pending){
   const msg=el("p",text?"已提取口播，拆解完成后会更新整理稿。":"正在整理口播，完成后会在这里显示正文。");
   root.append(msg);
   async function poll(){
    if(!msg.isConnected||!$("detailDlg").open)return;
    const j=await api("job?id="+pending.id);
    if(["排队中","分析中","采集中"].includes(j.status)){setTimeout(()=>poll().catch(e=>toast(e.message)),4500);return;}
    const refreshed=await api("note?id="+encodeURIComponent(n.id));
    if(!msg.isConnected||!$("detailDlg").open)return;
    pending.status=j.status;
    root.replaceChildren();speechView(root,n,refreshed,sections,raw);
   }
   setTimeout(()=>poll().catch(e=>toast(e.message)),4500);
   if(!text)return;
  }
  root.append(el("small",n.coverage,"at"));
 }
 root.append(actionButton("复制全文",async()=>{await navigator.clipboard.writeText(text);toast("已复制正文");}));
 root.append(el("p",text||"没有取得口播正文。","copyBody"));
 if(!exact){
  const original=el("details","");
  original.append(el("summary","核对来源与时间点"));
  if(polished)prose(original,polished);
  prose(original,raw);root.append(original);
 }
}
function dataView(root,n,data,sections){
 const row=data.metrics.at(-1),m=row?.metrics||{};
 const rate=key=>Number.isFinite(m[key])&&m.播放>0?(100*m[key]/m.播放).toFixed(2)+"%":"—";
 if(row)metricStrip(root,{...row,metrics:{...m,播放:m.播放??"未取得"}});
 if(Number.isFinite(m.播放)&&m.播放>0){
  root.append(el("p","点赞率 "+rate("点赞")+"　 收藏率 "+rate("收藏")+"　 分享率 "+rate("分享")));
  root.append(el("small","分母为同次快照的 "+m.播放.toLocaleString("zh-CN")+" 次播放。","at"));
 }else{
  root.append(el("p",m.播放===0?"本次记录为 0 次播放，暂时无法计算转化率。":"本次没有可核对的播放量，暂时无法计算点赞率和收藏率。"));
 }
 if(Number.isFinite(m.收藏)&&Number.isFinite(m.点赞)&&m.点赞>0){
  root.append(el("small","同期每 100 个赞对应约 "+Number((100*m.收藏/m.点赞).toFixed(1))+" 次收藏，可与同赛道、同发布时长的作品对照。","at"));
 }
 if(isDyLink(n.source)||biliId(n.source)){
  root.append(actionButton("更新公开数据",async button=>{
   const row=await api("metrics",{id:n.id});data.metrics.push(row);
   if(button.isConnected){root.replaceChildren();dataView(root,n,data,sections);}
  }));
 }
 if(data.metrics.length>1){
  const prev=data.metrics.slice(0,-1).reverse().find(r=>r.source===row.source&&r.at<row.at);
  if(prev){
   const changes=Object.keys(m).filter(k=>Number.isFinite(m[k])&&Number.isFinite(prev.metrics[k])).map(k=>{
    const d=m[k]-prev.metrics[k];return k+(d>=0?" +":" ")+d;
   });
   if(changes.length)root.append(el("p","相比 "+prev.at.slice(0,16).replace("T"," ")+"　"+changes.join("　")));
  }
  const history=el("details","");history.append(el("summary","历次记录（"+data.metrics.length+"）"));
  for(const r of [...data.metrics].reverse())history.append(el("p",r.at.slice(0,16).replace("T"," ")+" · "+r.source+"\n"+dySnapshots([r])));
  root.append(history);
 }
 if(sections["数据怎么读"]){
  root.append(el("h3","拆解时的数据判断"));
  prose(root,sections["数据怎么读"].replace(/^\*\*抖音收藏 · [^\n]+\n+/,""));
 }
 root.append(el("h3","2 秒跳出 · 5 秒留存 · 流失区间"));
 if(data.retention)prose(root,data.retention.split("## 本次引用的本地素材")[0]);
 else root.append(el("small","公开作品页没有观众留存曲线。","at"));
 if(n.kind==="本人作品")retentionControls(root,n);
}
function retentionControls(root,n){
 const box=el("div","","shotDrop"),picker=el("input",""),info=el("p",""),files=[];
 box.tabIndex=0;picker.type="file";picker.multiple=true;picker.accept="image/*";
 const update=()=>{info.textContent=files.length?"已选 "+files.length+" 张截图":"";};
 function add(list){
  for(const file of list){
   if(!file.type.startsWith("image/")||file.size>20000000||files.length===6){toast("最多 6 张图片，每张不超过 20 MB。");break;}
   files.push(file);
  }
  update();
 }
 box.ondragover=e=>e.preventDefault();
 box.ondrop=e=>{e.preventDefault();add(e.dataTransfer.files);};
 box.onpaste=e=>add(e.clipboardData.files);
 picker.onchange=()=>{add(picker.files);picker.value="";};
 const send=actionButton("发给 Codex 复盘",async()=>{
  if(!files.length)throw Error("先选这条作品的数据截图。");
  const shots=[];
  for(const f of files){
   const bitmap=await createImageBitmap(f),canvas=document.createElement("canvas");
   const ratio=Math.min(1,2100/Math.max(bitmap.width,bitmap.height));
   canvas.width=bitmap.width*ratio;canvas.height=bitmap.height*ratio;
   canvas.getContext("2d").drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();
   shots.push(canvas.toDataURL("image/jpeg",.93).split(",")[1]);
  }
  const task=await api("retention",{id:n.id,category:n.category,shots});
  await refreshJobs();await jobDetail(task.id);
 },"primary");
 box.append(el("p","拖入或粘贴这条作品的创作者中心截图，包含统计周期、播放数据和留存曲线。"),picker,info,send,
  actionButton("清空",()=>{files.length=0;update();}));
 root.append(box);
}
