"use strict";

const archiveState={kind:"本人作品",page:1,request:0,snapshots:new Map()};
let libraryPage=1,reportPage=1,reportSignature="";
const kindInfo={
 "本人作品":{icon:"\uE77B",tone:"own"},
 "同行参考":{icon:"\uE716",tone:"peer"},
 "创作草稿":{icon:"\uE70F",tone:"draft"}
};
const iconFor=kind=>kindInfo[kind]||{icon:"\uE8A5",tone:"other"};
function nativeIcon(icon,cls=""){
 const node=el("i",icon,"native-icon "+cls);node.setAttribute("aria-hidden","true");return node;
}
function labelButton(text,click,cls="link"){
 const b=el("button",text,cls);b.type="button";b.onclick=click;return b;
}
function humanDate(stamp){
 const date=new Date(stamp);
 if(!Number.isFinite(date.getTime()))return "";
 return date.toLocaleDateString("zh-CN",{year:"numeric",month:"2-digit",day:"2-digit"});
}
function notePerson(n){return n.kind==="同行参考"?(n.author||"未标作者"):(n.account||"默认账号");}
function sourcePlatform(n){
 const source=(n.source||"")+" "+(n.share||"");
 if(/(?:douyin|iesdouyin)\.com|抖音/i.test(source))return "抖音";
 if(/bilibili\.com|b23\.tv|哔哩哔哩|B站/i.test(source))return "B站";
 return /^https?:\/\//i.test(source.trim())?"其他链接":"本地稿件";
}
function searchable(values,key){return values.join(" ").toLocaleLowerCase().includes(key.trim().toLocaleLowerCase());}
function filterOptions(select,values,placeholder){
 const options=[...new Set(values.filter(Boolean))].sort((a,b)=>a.localeCompare(b,"zh-CN"));
 const signature=JSON.stringify([placeholder,...options]);
 if(select.dataset.options===signature)return;
 const previous=select.value;
 select.replaceChildren(new Option(placeholder,""),...options.map(v=>new Option(v,v)));
 select.value=options.includes(previous)?previous:"";select.dataset.options=signature;
}
function pageSlice(values,requested,size=8){
 const pages=Math.max(1,Math.ceil(values.length/size)),page=Math.min(pages,Math.max(1,requested));
 return {page,pages,items:values.slice((page-1)*size,page*size)};
}
function pageControls(root,result,change){
 root.replaceChildren();root.hidden=result.pages===1;
 if(root.hidden)return;
 const back=labelButton("上一页",()=>change(result.page-1),"secondary compact");
 const next=labelButton("下一页",()=>change(result.page+1),"secondary compact");
 back.disabled=result.page===1;next.disabled=result.page===result.pages;
 root.append(back,el("span",result.page+" / "+result.pages,"page-number"),next);
}
function listGroup(label,count){
 const head=el("h3","","list-group");head.append(document.createTextNode(label),el("small",String(count)));return head;
}
function workMark(n){
 if(n.cover){
  const thumb=el("img","","work-cover");thumb.src=n.cover;thumb.alt="";thumb.loading="lazy";return thumb;
 }
 const info=iconFor(n.kind);
 return nativeIcon(info.icon,"work-symbol "+info.tone);
}
function showDeskPane(pane){
 for(const section of all("[data-desk-section]"))section.hidden=section.dataset.deskSection!==pane;
 for(const b of all("[data-desk-pane]"))b.setAttribute("aria-pressed",String(b.dataset.deskPane===pane));
}
for(const b of all("[data-desk-pane]"))b.onclick=()=>setView("desk/"+b.dataset.deskPane);

function reportTitle(j){
 const name=jobName(j);
 if(j.kind==="按我口吻写稿"||j.kind==="爆点分析"&&!name.endsWith(" · 爆点分析"))return name;
 return j.request||name;
}
function renderReports(){
 const allJobs=state.jobs;
 filterOptions($("reportType"),allJobs.map(j=>j.kind),"所有任务类型");
 filterOptions($("reportStatus"),allJobs.map(j=>j.status),"所有状态");
 const kind=$("reportType").value,status=$("reportStatus").value,key=$("reportSearch").value;
 const jobs=allJobs.filter(j=>(!kind||j.kind===kind)&&(!status||j.status===status)&&searchable([reportTitle(j),j.request,j.category,j.kind],key));
 const result=pageSlice(jobs,reportPage);reportPage=result.page;
 const id=JSON.stringify([jobs.length,result.pages,reportPage,kind,status,key,...result.items.map(j=>[j.id,j.status,reportTitle(j)])]);
 if(id===reportSignature)return;reportSignature=id;
 const nodes=[];let last="";
 for(const j of result.items){
  const date=j.created.slice(0,10);
  if(date!==last){const head=el("h3",date.replaceAll("-"," / "),"list-group");nodes.push(head);last=date;}
  const b=row(reportTitle(j),j.kind+" · "+j.category+" · "+j.created.slice(11,16),j.status,()=>jobDetail(j.id));
  b.classList.add("record-row");b.dataset.state=j.status;nodes.push(b);
 }
 $("reportCount").textContent="共 "+jobs.length+" 条记录";
 list($("jobs"),nodes,allJobs.length?"没有符合条件的记录。":"还没有任务。可以从右上角发起分析。");
 pageControls($("reportPager"),result,p=>{reportPage=p;renderReports();});
}

function renderCollectionMenu(){
 const notes=state.notes;
 const kinds=[...new Set([...Object.keys(kindInfo),...notes.map(n=>n.kind||"待确认")])];
 const sig=JSON.stringify([archiveState.kind,...kinds.map(k=>[k,notes.filter(n=>n.kind===k).length])]);
 const root=$("archiveKinds");
 if(root.dataset.signature===sig)return;
 root.dataset.signature=sig;
 root.replaceChildren(...kinds.map(k=>{
  const info=iconFor(k),b=labelButton("",()=>{
   archiveState.kind=k;archiveState.page=1;
   for(const id of ["archiveCategory","archiveAuthor","archivePlatform","archiveSearch"])$(id).value="";
   renderArchive();
  },"collection "+info.tone);
  const total=notes.filter(n=>n.kind===k).length;
  b.setAttribute("aria-pressed",String(k===archiveState.kind));b.setAttribute("aria-label",k+" "+total+" 篇");
  b.append(nativeIcon(info.icon,"collection-icon"),el("span",k,"collection-name"),el("strong",String(total),"collection-value"));
  return b;
 }));
}
function observed(noteId,field){
 const records=archiveState.snapshots.get(noteId)||[];
 for(let i=records.length-1;i>=0;i--){
  const sample=records[i],value=sample.metrics?.[field];
  if(value!==null&&value!==undefined&&value!==""&&Number.isFinite(Number(value)))return {value:Number(value),at:sample.at,source:sample.source};
 }
 return null;
}
function archiveMetrics(n,field){
 const sample=observed(n.id,field),td=el("td",sample?sample.value.toLocaleString("zh-CN"):"—","metric-cell");
 td.dataset.label=field;
 if(sample)td.title=[sample.source,sample.at?.slice(0,16).replace("T"," ")].filter(Boolean).join(" · ");
 else td.setAttribute("aria-label",field+"暂无记录");
 return td;
}
function archiveTable(notes,drafts){
 const table=el("table","","archive-table"),thead=table.createTHead(),head=thead.insertRow();
 table.setAttribute("aria-label",archiveState.kind+"档案");
 const expanded=$("archiveColumns").getAttribute("aria-pressed")==="true";
 const fields=expanded?["点赞","收藏","评论","分享","播放"]:["点赞","收藏"];
 for(const label of (drafts?["稿件","最近更新","操作"]:["作品",...fields,"最近更新","操作"])){
  const th=el("th",label);th.scope="col";head.append(th);
 }
 const body=table.createTBody();
 for(const n of notes){
  const tr=body.insertRow(),title=tr.insertCell();title.className="work-cell";
  const open=labelButton("",()=>noteDetail(n).catch(e=>toast(e.message)),"work-title");
  const label=el("span","","work-label"),name=el("strong",shortTitle(n.title));name.title=n.title;
  label.append(name,el("small",[n.category,notePerson(n),sourcePlatform(n)].join(" · ")));
  open.append(workMark(n),label);title.append(open);
  if(!drafts)tr.append(...fields.map(field=>archiveMetrics(n,field)));
  const when=tr.insertCell();when.className="date-cell";when.dataset.label="最近更新";when.textContent=humanDate(n.stamp*1000)||"—";
  const actions=tr.insertCell();actions.className="archive-actions";
  const linkedJob=drafts?state.jobs.find(j=>j.note===n.id&&j.kind==="按我口吻写稿"):null;
  if(linkedJob)actions.append(actionButton("到稿纸修改",async()=>useDraft(await api("job?id="+linkedJob.id))));
  else if(drafts)actions.append(actionButton("读稿",()=>noteDetail(n)));
  else if(archiveState.snapshots.has(n.id)||n.kind==="本人作品")actions.append(actionButton("数据复盘",()=>noteDetail(n,"数据复盘")));
  else actions.append(actionButton("查看作品",()=>noteDetail(n)));
  if(archiveState.snapshots.has(n.id)&&(isDyLink(n.source)||biliId(n.source))){
   const more=el("details","","row-menu");
   const collect=isDyLink(n.source)?labelButton("重新采集分析",e=>runLink(n.source,n.kind,n.category,e.currentTarget)):
    actionButton("重新采集分析",async()=>{
     await api("metrics",{id:n.id});await dyBoard();
     const task=await api("tasks",{kind:"爆点分析",category:n.category,sources:[n.id],request:"结合刚采集的作品数据拆解这条内容。",showChat:true});
     await refreshJobs();await jobDetail(task.id);
    });
   more.append(el("summary","更多"),collect);actions.append(more);
  }
 }
 return table;
}
function renderArchive(){
 if(!state)return;
 renderCollectionMenu();
 const kind=archiveState.kind,allNotes=state.notes.filter(n=>n.kind===kind);
 filterOptions($("archiveCategory"),allNotes.map(n=>n.category),"全部赛道");
 filterOptions($("archiveAuthor"),allNotes.map(notePerson),kind==="同行参考"?"全部作者":"全部账号");
 filterOptions($("archivePlatform"),allNotes.map(sourcePlatform),"全部来源");
 for(const id of ["archiveCategory","archiveAuthor","archivePlatform"]){const input=$(id);input.hidden=input.options.length<=2&&!input.value;}
 const drafts=kind==="创作草稿";$("archiveOrder").hidden=drafts||allNotes.length<2;
 $("archiveColumns").hidden=drafts||!allNotes.length;
 const key=$("archiveSearch").value,sort=drafts?"recent":$("archiveOrder").value;
 const matches=allNotes.filter(n=>(!$("archiveCategory").value||n.category===$("archiveCategory").value)&&(!$("archiveAuthor").value||notePerson(n)===$("archiveAuthor").value)&&(!$("archivePlatform").value||sourcePlatform(n)===$("archivePlatform").value)&&searchable([n.title,notePerson(n),n.category],key));
 matches.sort((a,b)=>{
  if(sort!=="recent"){const diff=(observed(b.id,sort)?.value??-1)-(observed(a.id,sort)?.value??-1);if(diff)return diff;}
  return b.stamp-a.stamp;
 });
 const result=pageSlice(matches,archiveState.page,6);archiveState.page=result.page;
 $("archiveTitle").textContent=kind;$("archiveCount").textContent="共 "+allNotes.length+" 篇"+(matches.length!==allNotes.length?" · 筛出 "+matches.length+" 篇":"");
 const root=$("dyBoard");root.replaceChildren();
 if(result.items.length){
  root.append(archiveTable(result.items,drafts));
  if(!drafts)root.append(el("p","各项显示最近取得的数值，— 表示尚未取得。点「数据复盘」可看来源、采集时间和同次快照的转化率。","table-note"));
 }else root.append(el("p",allNotes.length?"没有符合条件的作品。":"这个分类还没有稿件。","empty"),
  allNotes.length?labelButton("清除筛选",()=>{for(const id of ["archiveSearch","archiveCategory","archiveAuthor","archivePlatform"])$(id).value="";renderArchive();}):
  labelButton(drafts?"去写新稿":"去录入作品",()=>{setView(drafts?"desk":"intake");if(!drafts){const next=kind==="本人作品"?"本人作品":"同行参考";if(next!==$("dyKind").value)$("linkAuthor").value=$("intakeAuthor").value="";setIntakeKind(next);}}));
 pageControls($("archivePager"),result,p=>{archiveState.page=p;renderArchive();});
}
function bindFilters(ids,update){
 for(const k of ids){const input=$(k);input.addEventListener(input.tagName==="INPUT"?"input":"change",update);}
}
$("archiveColumns").onclick=()=>{
 const ext=$("archiveColumns").getAttribute("aria-pressed")!=="true";
 $("archiveColumns").setAttribute("aria-pressed",String(ext));$("archiveColumns").textContent=ext?"收起更多指标":"展开更多指标";renderArchive();
};
$("archiveOrder").addEventListener("change",()=>{
 if(["评论","播放"].includes($("archiveOrder").value)){
  $("archiveColumns").setAttribute("aria-pressed","true");$("archiveColumns").textContent="收起更多指标";
 }
});
bindFilters(["archiveSearch","archiveCategory","archiveAuthor","archivePlatform","archiveOrder"],()=>{archiveState.page=1;renderArchive();});
bindFilters(["search","filterCat","filterOwner","libraryGroup"],()=>{libraryPage=1;showLibrary();});
bindFilters(["reportSearch","reportType","reportStatus"],()=>{reportPage=1;renderReports();});
function createCreatorDialog(){
 $("creatorMessage").textContent="";$("creatorDlg").showModal();$("creatorLink").focus();
}
