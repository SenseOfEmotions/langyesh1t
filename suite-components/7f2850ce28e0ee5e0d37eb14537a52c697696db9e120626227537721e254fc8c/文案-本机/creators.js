"use strict";
let activeCreator="",creatorTimer,creatorRequest=0,creatorStamp="";
const creatorChoices=new Map();
const creatorMetrics=["点赞","收藏","评论"];
function creatorImage(photo,alt,lazy){
 if(!photo?.key)return null;
 const image=document.createElement("img");
 image.alt=alt;image.decoding="async";image.loading=lazy?"lazy":"eager";
 image.width=photo.width;image.height=photo.height;
 image.src="/api/creator-image?key="+encodeURIComponent(photo.key)+"&v="+encodeURIComponent(photo.rev);
 image.addEventListener("error",()=>image.remove(),{once:true});
 return image;
}
function observedAt(stamp){
 return new Date(stamp*1000).toLocaleString("zh-CN",{month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false});
}
function displayCount(value){
 return value>=10000?Number((value/10000).toFixed(1))+"万":value.toLocaleString("zh-CN");
}
function creatorCard(w,p,pref,onSelect,run){
 const card=w.card||{},title=shortTitle(w.title),source="https://www.douyin.com/video/"+w.uid;
 const article=el("article","","creator-video-card"),top=el("div","","poster-wrap");
 const preview=actionButton("",async()=>{
  const dlg=$("previewDlg");$("previewTitle").textContent=title;
  const times=[...new Set(Object.values(card.metrics||{}).map(s=>s.at))];
  const readings=creatorMetrics.map(k=>{const n=card.metrics?.[k];return k+" "+(n?n.value.toLocaleString("zh-CN")+(times.length>1?"（"+observedAt(n.at)+"）":""):"—");});
  const time=times.length===1?"抖音采集 "+observedAt(times[0]):times.length?"抖音公开数据":"暂无公开计数";
  $("previewMeta").textContent=[p.name,...readings,time].join(" · ");
  $("previewAnalyze").hidden=true;dlg.showModal();await embedVideo($("previewVideo"),source);
 },"poster-preview");
 preview.setAttribute("aria-label","预览 "+title);
 const placeholder=el("span","","poster-empty");placeholder.append(nativeIcon("\uEB9F"),el("span",p.cardsUpdating?"正在更新封面":"暂无封面"));
 const image=creatorImage(card.cover,title+"的抖音封面",true);
 if(image){
  preview.append(image);
  image.addEventListener("error",()=>preview.prepend(placeholder),{once:true});
 }else preview.append(placeholder);
 const overlay=el("span","","poster-overlay");
 overlay.append(nativeIcon("\uE768","poster-play"));if(card.duration)overlay.append(el("span",clock(card.duration),"poster-duration"));
 preview.append(overlay);top.append(preview);
 if(!w.note){
  const label=el("label","","poster-pick"),box=document.createElement("input");
  box.type="checkbox";box.checked=pref.ids.has(w.uid);box.setAttribute("aria-label","选取 "+title);
  box.onchange=()=>{if(box.checked)pref.ids.add(w.uid);else pref.ids.delete(w.uid);onSelect();};
  label.append(box);top.append(label);
 }
 const content=el("div","","creator-card-info"),heading=el("h4",title);heading.title=w.title;
 const stats=el("dl","","creator-card-metrics");
 for(const name of creatorMetrics){
  const sample=card.metrics?.[name],pair=el("div","");
  pair.title=sample?name+" "+sample.value.toLocaleString("zh-CN")+" · 抖音公开播放器 · "+observedAt(sample.at):name+" · 暂未取得";
  pair.append(el("dt",name),el("dd",sample?displayCount(sample.value):"—"));stats.append(pair);
 }
 const footer=el("div","","creator-card-actions");
 const stateLabel=w.note?"已入库":(w.status||"").startsWith("正在")?"提取中":w.status==="待提取"?"待提取":"待重试";
 const status=el("span",stateLabel,"poster-state"+(w.note?" saved":""));status.title=w.status;
 if(!w.note && w.status!=="待提取")top.append(status);
 article.dataset.state=stateLabel;
 if(w.note)footer.append(actionButton("读稿",async()=>{const r=await api("creators?owner="+encodeURIComponent(p.owner)+"&work="+w.uid);detail(title,p.name+" · "+p.category,r.text);obsidianLink(w.note);},"card-main-action saved-action"));
 else footer.append(actionButton("提取文案",()=>run("selected",{ids:[w.uid]}),"card-main-action"));
 footer.append(actionButton("复制链接",async()=>{await navigator.clipboard.writeText(source);toast("已复制作品链接。");},"card-source-action"));
 footer.firstElementChild.title=w.status;
 content.append(heading,stats,footer);article.append(top,content);
 return article;
}

function preferences(owner){
 if(!creatorChoices.has(owner))creatorChoices.set(owner,{ids:new Set(),audio:localStorage.getItem("creatorAudio:"+owner)!=="off",paste:"",expanded:false,settings:false,filter:"全部作品",query:"",sort:"点赞",page:1});
 return creatorChoices.get(owner);
}
function shareLinks(value){return [...new Set(value.match(/https?:\/\/[a-zA-Z0-9./?=&_%#+~-]+/g)||[])];}
async function loadCreators(){
 clearTimeout(creatorTimer);
 const version=++creatorRequest,profiles=await api("creators");
 if(version!==creatorRequest||selectedView!=="creators")return;
 const root=$("creatorDetail"),crumbs=$("creatorCrumbs");
 const chosen=profiles.find(p=>p.owner===activeCreator);
 if(activeCreator&&!chosen){setView("creators","replace");return;}
 pathBar(crumbs,chosen?[{name:"参考主播",open:()=>setView("creators")},{name:chosen.name}]:[{name:"已添加 "+profiles.length+" 位主播"}]);
 if(!chosen){
  if(profiles.some(p=>p.status==="处理中"))creatorTimer=setTimeout(()=>loadCreators().catch(e=>toast(e.message)),4500);
  const stamp="folders:"+JSON.stringify(profiles);if(creatorStamp===stamp)return;creatorStamp=stamp;
  root.replaceChildren();
  const tiles=profiles.map(p=>{
   const portrait=el("span","","creator-avatar");portrait.textContent=[...p.name][0]||"播";
   const photo=typeof p.avatar==="string"?JSON.parse(p.avatar||"{}"):p.avatar,img=creatorImage(photo,p.name+"的头像",true);
   if(img){portrait.replaceChildren(img);img.addEventListener("error",()=>portrait.textContent=[...p.name][0]||"播",{once:true});}
   const catalog=p.reported_total!=null?"已发现 "+p.total+" / 主页 "+p.reported_total+" 条":"已发现 "+p.total+" 条";
  return folderTile(p.name,p.category+" · "+catalog+" · 已入库 "+p.saved+" 篇"+(p.status==="处理中"?" · "+(p.progress||p.status):"")+(p.reportStatus==="已完成"?" · 有学习报告":""),()=>setView("creators/"+p.owner),portrait);
  });
  folderSection(root,"",tiles);
  if(!tiles.length)root.append(el("p","还没有参考主播。","empty"),labelButton("添加第一个主播",createCreatorDialog,"secondary"));return;
 }
 const p=await api("creators?owner="+encodeURIComponent(activeCreator));
 if(version!==creatorRequest||selectedView!=="creators")return;
 if(p.status==="处理中" || p.cardsUpdating)creatorTimer=setTimeout(()=>loadCreators().catch(e=>toast(e.message)),3000);
 const stamp="detail:"+JSON.stringify(p);
 if(stamp===creatorStamp)return;
 creatorStamp=stamp;
 const focus=root.contains(document.activeElement)?document.activeElement:null;
 const restore=focus?.id&&["creatorQuery","creatorPaste"].includes(focus.id)?[focus.id,focus.selectionStart,focus.selectionEnd]:null;
 const pref=preferences(p.owner),saved=p.works.filter(w=>w.note),missing=p.works.filter(w=>!w.note);
 const available=new Set(missing.map(w=>w.uid));
 for(const id of pref.ids)if(!available.has(id))pref.ids.delete(id);
 async function run(action,extra={}){
  await api("creators",{action,owner:p.owner,audio:pref.audio,...extra});creatorStamp="";await loadCreators();
 }
 const band=el("div","","creator-profile"),intro=el("div","","creator-identity"),who=el("div","");
 const initial=[...p.name][0]||"播",portrait=el("span","","creator-avatar");
 const avatar=creatorImage(p.avatar,p.name+"的抖音头像",false);
 if(avatar){portrait.append(avatar);avatar.addEventListener("error",()=>{portrait.textContent=initial;},{once:true});}
 else portrait.textContent=initial;
 intro.append(portrait,who);
 const stage=p.status==="处理中"?(p.progress||"等待处理"):p.status;
 who.append(el("h3",p.name),el("p",p.category+" · "+stage+(p.queue?" · "+p.queue+" 批排队中":""),"meta"));band.append(intro);
 const learn=el("div","","button-line");
 const refresh=actionButton(p.status==="处理中"?"正在处理…":"刷新作品目录",()=>run("catalog"),"secondary compact");refresh.disabled=p.status==="处理中";learn.append(refresh);
 const sync=actionButton(p.cardsUpdating?"正在更新封面和数据…":"更新封面和数据",()=>run("refresh-cards"),"link");
 sync.disabled=!!p.cardsUpdating;learn.append(sync);
 if(saved.length)learn.append(actionButton("归纳已入库稿件",async()=>{const j=await api("creators",{action:"summary",owner:p.owner});await loadCreators();await jobDetail(j.id);},"secondary compact"));
 if(p.report)learn.append(actionButton("查看学习报告",()=>jobDetail(p.report)));
 band.append(learn);
 const tabBar=el("div","","creator-filters"),tabs=el("div","","scope-switch"),search=document.createElement("input");
 tabs.setAttribute("role","group");tabs.setAttribute("aria-label","主播作品状态");
 search.type="search";search.id="creatorQuery";search.placeholder="搜主播作品";search.setAttribute("aria-label","搜索主播作品");search.value=pref.query;
 const find=el("div","","creator-find"),order=document.createElement("select");
 order.setAttribute("aria-label","作品排序");
 for(const sort of ["点赞","收藏","评论","最新发布"])order.append(new Option(sort==="最新发布"?sort:sort+"最多",sort));
 order.value=pref.sort;order.onchange=()=>{pref.sort=order.value;pref.page=1;showWorks();};
 find.append(search,order);tabBar.append(tabs,find);
 const selectBar=el("div","","batch-bar"),pickAll=el("label","","check"),master=document.createElement("input");master.type="checkbox";pickAll.append(master,"全选筛出的待提取作品");
 const batch=actionButton("提取所选",()=>run("selected",{ids:[...pref.ids]}),"primary compact");
 const clear=labelButton("清空已选",()=>{pref.ids.clear();showWorks();});
 const bulk=actionButton("全部提取到 Obsidian",()=>run("all"),"secondary compact");bulk.disabled=!missing.length;
 selectBar.append(pickAll,batch,clear,bulk);
 const settings=el("details","","quiet-disclosure creator-tools");settings.open=pref.settings;settings.ontoggle=()=>pref.settings=settings.open;
 settings.append(el("summary","更新、自动收录与作品目录"));
 const actions=el("div","","button-line");const homepage=el("a","查看抖音主页 ↗","link");homepage.href="https://www.douyin.com/user/"+p.owner;homepage.target="_blank";homepage.rel="noopener";
 actions.append(homepage,actionButton("联网补查更多作品",()=>run("search"),"secondary compact"));
 if(p.folder){const a=el("a","在 Obsidian 打开作品目录 ↗","link");linkObsidianNote(a,"10-文稿库/参考主播/"+p.folder+" · 作品目录.md");actions.append(a);}
 settings.append(actions);
 const options=el("label","","check"),audio=document.createElement("input");audio.type="checkbox";
 function saveAudio(value){pref.audio=value;localStorage.setItem("creatorAudio:"+p.owner,value?"on":"off");}
 audio.checked=p.follow?!!p.follow.audio:pref.audio;if(p.follow)pref.audio=audio.checked;
 audio.onchange=async()=>{const previous=pref.audio;saveAudio(audio.checked);if(p.follow){try{await run("follow",{enabled:true});}catch(e){audio.checked=previous;saveAudio(previous);toast(e.message);}}};
 options.append(audio,"缺少公开稿时，读取独立音轨听写");
 const followLabel=el("label","","check"),follow=document.createElement("input");follow.type="checkbox";follow.checked=!!p.follow;
 follow.onchange=async()=>{follow.disabled=true;try{await run("follow",{enabled:follow.checked});}catch(e){follow.checked=!!p.follow;toast(e.message);}finally{follow.disabled=false;}};
 followLabel.append(follow,"自动收录新作（工作台运行时每天检查）");settings.append(options,followLabel);
 const extra=el("details","","quiet-disclosure");extra.open=pref.expanded;extra.ontoggle=()=>pref.expanded=extra.open;
 const area=document.createElement("textarea");area.id="creatorPaste";area.rows=3;area.placeholder="粘贴同一主播的一条或多条分享链接";area.value=pref.paste;area.oninput=()=>pref.paste=area.value;
 extra.append(el("summary","粘贴作品链接批量提取"),area,actionButton("提取这批链接",async()=>{const links=shareLinks(area.value);if(!links.length)throw Error("请先粘贴作品链接。");await run("links",{links});},"secondary compact"));
 const works=el("div","","creator-works"),pager=el("div","","pager"),tools=el("div","","creator-options");tools.append(extra,settings);
 const dates=p.works.flatMap(w=>Object.values(w.card?.metrics||{}).map(n=>n.at));
 const origin=el("p",dates.length?"抖音公开数据 · 最近采集 "+observedAt(dates.reduce((a,b)=>Math.max(a,b),0)):"", "creator-data-origin");
 if(p.works.some(w=>creatorMetrics.some(k=>!w.card?.metrics?.[k]))){
  origin.textContent+=(origin.textContent?" · ":"")+"— 表示尚未取得";
 }
 const covers=p.works.map(w=>w.card?.cover).filter(c=>c?.width);
 if(covers.length && covers.filter(c=>c.width>c.height).length>covers.length/2)works.classList.add("wide-posters");
 const coverage=el("div","","catalog-coverage");
 coverage.append(el("strong",p.reported_total!=null?"主页显示 "+p.reported_total+" 条":"主页总数待核实"),el("span","已发现 "+p.works.length+" 条"),el("span","已入库 "+saved.length+" 篇"));
 if(p.scope)coverage.append(el("small",p.scope+(p.catalog_checked?" · "+observedAt(p.catalog_checked):"")));
 if(p.reported_total!=null?p.works.length<p.reported_total:!p.scope?.includes("已读到末页")){
  const browser=actionButton("从浏览器主页补查",async()=>{await run("browser");toast("请在打开的抖音主页查看作品。首次可能需要登录，关闭窗口会保存已读到的作品。");},"link");
  browser.disabled=p.status==="处理中";coverage.append(browser);
 }
 root.replaceChildren(band,coverage,tabBar,selectBar,origin,works,pager,tools);
 const counts={"全部作品":p.works.length,"待提取":missing.length,"已入库":saved.length};
 for(const name of Object.keys(counts)){
  const button=labelButton((name==="全部作品"?"已发现":name)+" "+counts[name],()=>{pref.filter=name;pref.page=1;showWorks();});
  button.dataset.scope=name;tabs.append(button);
 }
 search.oninput=()=>{pref.query=search.value;pref.page=1;showWorks();};
 function showWorks(){
  const matches=p.works.filter(w=>(pref.filter==="全部作品"||(pref.filter==="已入库")===Boolean(w.note))&&searchable([w.title],pref.query));
  const published=w=>w.card?.published||w.published||0;
  const score=w=>pref.sort==="最新发布"?published(w):(w.card?.metrics?.[pref.sort]?.value??-1);
  matches.sort((a,b)=>score(b)-score(a)||published(b)-published(a)||b.uid.localeCompare(a.uid));
  const targets=matches.filter(w=>!w.note),result=pageSlice(matches,pref.page,8);pref.page=result.page;
  for(const b of tabs.children)b.setAttribute("aria-pressed",String(b.dataset.scope===pref.filter));
  function count(){
   const visibleSelected=targets.filter(w=>pref.ids.has(w.uid)).length;
   selectBar.hidden=!missing.length||(!targets.length&&!pref.ids.size);
   master.disabled=!targets.length;master.checked=!!targets.length&&visibleSelected===targets.length;master.indeterminate=visibleSelected>0&&!master.checked;
   batch.textContent="提取所选"+(pref.ids.size?"（"+pref.ids.size+"）":"");batch.disabled=!pref.ids.size;clear.hidden=!pref.ids.size;
  }
  master.onchange=()=>{for(const w of targets){if(master.checked)pref.ids.add(w.uid);else pref.ids.delete(w.uid);}showWorks();};
  const rows=result.items.map(w=>creatorCard(w,p,pref,count,run));
  const empty=!p.works.length?(p.status==="处理中"?stage:p.reported_total===0&&p.scope?.includes("末页")?"主页显示当前没有公开作品。":"尚未取得作品，可从浏览器主页补查，或粘贴具体作品链接。"):
   pref.filter==="待提取"&&!missing.length?"已发现的作品都已入库。":"没有符合条件的作品。";
  list(works,rows,empty);
  pageControls(pager,result,page=>{pref.page=page;showWorks();});count();
 }
 showWorks();
 if(restore){const field=$(restore[0]);field.focus({preventScroll:true});field.setSelectionRange(restore[1],restore[2]);}
}
document.addEventListener("visibilitychange",()=>{if(!document.hidden && selectedView==="creators" && state)loadCreators().catch(e=>toast(e.message));});
$("creatorForm").onsubmit=async e=>{
 e.preventDefault();const automatic=e.submitter===$("creatorAddAll"),buttons=[$("creatorAdd"),$("creatorAddAll")];buttons.forEach(b=>b.disabled=true);
 $("creatorMessage").textContent="正在核对作者…";
 try{
  const links=shareLinks($("creatorLink").value);if(!links.length)throw Error("请粘贴抖音链接。");
  const audio=$("creatorAddAudio").checked;
  const p=await api("creators",{action:"add",link:links[0],links:links.length>1?links:[],category:$("creatorCat").value,name:$("creatorName").value,all:automatic,audio});
  activeCreator=p.owner;preferences(p.owner).audio=audio;localStorage.setItem("creatorAudio:"+p.owner,audio?"on":"off");creatorStamp="";$("creatorLink").value=$("creatorName").value="";
  if($("creatorDlg").open)$("creatorDlg").close();toast(automatic?"已提交提取，稿件会写入 Obsidian。":"已添加主播，可以选择作品。");setView("creators/"+p.owner);
 }catch(e){$("creatorMessage").textContent=e.message;}finally{buttons.forEach(b=>b.disabled=false);}
};
