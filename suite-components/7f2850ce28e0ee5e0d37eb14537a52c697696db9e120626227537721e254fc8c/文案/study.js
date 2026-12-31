"use strict";
const selectedRefs=new Set();
function shortTitle(title){
 const label=title.split(/#(?=\S)/)[0].trim()||title;
 const first=label.split(/\s+/)[0];
 return first.length>=7&&label.length>32?first:label;
}
const canReference=n=>!["待补作品内容","仅抽帧，无可用口播"].includes(n.coverage);
const clean=text=>text.replace(/\*\*|__|\x60/g,"").replace(/\[([^\]\n]+)\]\(https?:\/\/[^)]+\)/g,"$1").trim();
const clock=s=>[Math.floor(s/60),s%60].map(x=>String(x).padStart(2,"0")).join(":");
function jobName(j){
 const ids=JSON.parse(j.sources||"[]");
 const n=state.notes.find(n=>ids.includes(n.id));
 if(j.kind==="爆点分析"&&n)return shortTitle(n.title);
 return j.kind==="按我口吻写稿"?j.request.slice(0,50):j.category+" · "+j.kind;
}
function referenceCheck(n){
 const box=el("input","");
 box.type="checkbox";box.value=n.id;box.checked=selectedRefs.has(n.id);
 box.setAttribute("aria-label","选择文案 "+shortTitle(n.title));
 box.onchange=()=>{
  if(box.checked)selectedRefs.add(n.id);else selectedRefs.delete(n.id);
  updateSelection();
 };
 return box;
}
function updateSelection(){
 for(const box of all("#catalog input[type=checkbox]"))box.checked=selectedRefs.has(box.value);
 const count=selectedRefs.size;
 $("selection").hidden=!count;
 $("selectCount").textContent="已选 "+count+" 条";
 const eligible=state?.notes.filter(n=>selectedRefs.has(n.id)&&canReference(n)&&(n.kind!=="创作草稿"||n.approved)).length||0;
 $("toWrite").disabled=!eligible||eligible!==count;
 $("toWrite").title=count!==eligible?"待补口播的作品或未确认的草稿可以归档，暂不能作写稿参考。":"";
}
function studyRow(n,passage){
 const item=el("article","","sourceCard");
 item.append(referenceCheck(n));
 const open=labelButton("",()=>noteDetail(n).catch(e=>toast(e.message)),"sourceOpen");
 const body=el("span","","work-label"),title=el("strong",shortTitle(n.title));title.title=n.title;
 body.append(title,el("small",[n.kind,n.category,notePerson(n)].join(" · ")));
 if(passage)body.append(el("small",passage,"matched-passage"));
 open.append(workMark(n),body);item.append(open);
 if(n.studied)item.append(el("span","有拆解","source-state"));
 const menu=el("details","","row-menu");menu.append(el("summary","管理"));
 menu.append(labelButton("移动到文件夹",()=>{menu.open=false;openShelfDialog("assign",[n.id]);}));
 if(n.kind!=="创作草稿")menu.append(labelButton("更改赛道",()=>{menu.open=false;classify(n);}));
 if(["本人作品","创作草稿"].includes(n.kind)){
  const label=el("label","所属账号"),field=document.createElement("input");
  field.setAttribute("aria-label","稿件所属账号");field.setAttribute("list","writerAccounts");field.maxLength=80;field.value=n.account||"默认账号";label.append(field);
  menu.append(label,actionButton("保存账号",async()=>{await api("writing/account",{id:n.id,account:field.value});await refreshNotes();},"secondary compact"));
 }
 item.append(menu);return item;
}
$("clearSelection").onclick=()=>{selectedRefs.clear();updateSelection();};
$("toWrite").onclick=()=>{
 const reference=state.notes.find(n=>selectedRefs.has(n.id));
 if(!reference)return;
 setView("desk");$("writeKind").value="按我口吻写稿";$("writeKind").onchange();
 $("writeCat").value=reference.category;const picks=currentPicks();
 const prior=picks.contentMode==="pick"?(picks.content||[]):[];
 picks.contentMode="pick";picks.content=[...new Set([...prior,...selectedRefs])];activateScope();rememberDraft();
 $("brief").focus();
};
$("writeKind").onchange=()=>$("writeBtn").textContent=$("writeKind").value==="今日选题"?"找选题":"开始写稿";
$("fromFav").onclick=()=>{localStorage.setItem("dyList","我的收藏");setView("mine/account");if(loadedKind&&loadedKind!=="我的收藏")dyWorks("我的收藏").catch(e=>toast(e.message));};

function readableCaptions(raw){
 const lines=raw.trim().split(/\r?\n/).map(line=>line.trim()),spoken=lines.filter(Boolean);
 if(spoken.length<6||spoken.filter(line=>[...line].length<=14).length<spoken.length*.75)return raw;
 if(spoken.some(line=>/^(?:#|[-*] |\d+[.)、]|\[\d+:)/.test(line)))return raw;
 const sections=[];let block="";
 for(const line of lines){
  if(!line){if(block)sections.push(block);block="";continue;}
  if(block.length>=70&&(/[。？！!?]$/.test(block)||/^(?:第[一二三四五六七八九十\d]+个|接下来|最后一个|再来看|然后我们)/.test(line))){
   sections.push(block);block="";
  }
  const gap=/[a-z\d]$/i.test(block)&&/^[a-z\d]/i.test(line)?" ":"";
  block+=gap+line;
 }
 if(block)sections.push(block);
 return sections.join("\n\n");
}
function prose(parent,content){
 for(const block of clean(content).split(/\n\s*\n/)){
  if(!block)continue;
  parent.append(el(/^(#+ |\d\d:\d\d[–—-]\d\d:\d\d)/.test(block)?"h3":"p",block.replace(/^#+ /,"")));
 }
}
function shotBoard(data,evidence){
 const cards=el("div","","shots");
 const matches=[...clean(evidence||"").matchAll(/^[^\d\n]*(\d{1,2}):(\d{2})[ \t：:｜|—–、\]-]*(.+)$/gm)];
 const captions=new Map(matches.map(m=>[Number(m[1])*60+Number(m[2]),m[3].trim()]));
 const selected=data.frames.filter(s=>captions.has(s));
 const times=selected.length?selected:data.frames.filter((s,i)=>i%Math.ceil(data.frames.length/5)===0);
 for(const s of times){
  const b=el("button",""),pic=el("img","");
  pic.src="/api/frame?folder="+data.folder+"&s="+s;
  pic.alt=clock(s)+" 原片截图";b.append(pic,el("strong",clock(s)),el("span",captions.get(s)||"放大画面"));
  b.onclick=()=>{$("still").src=pic.src;$("stillTime").textContent=clock(s);$("stillDlg").showModal();};
  cards.append(b);
 }
 return {cards,matched:selected.length};
}
function metricStrip(root,snapshot){
 if(!snapshot)return;
 const strip=el("div","","figures");
 for(const [name,value] of Object.entries(snapshot.metrics)){
  const stat=el("div","");
  stat.append(el("small",name),el("strong",typeof value==="number"?value.toLocaleString():value));
  strip.append(stat);
 }
 root.append(strip,el("small",snapshot.source+" · "+snapshot.at.slice(0,16).replace("T"," "),"at"));
}
function showStudy(n,data,report,job,initialTab=""){
 const main=$("detailText"), tabs=$("studyTabs");
 const title=shortTitle(n.title);
 detail(title,n.kind+" · "+n.category,"",canReference(n)?"用作写稿参考":null,()=>{
  selectedRefs.add(n.id);updateSelection();$("detailDlg").close();$("toWrite").click();
 });
 obsidianLink(n.id);
 if(job?.thread_id)$("detailMeta").append("　",chatLink(job));
 const analysis=report.split("## 本次引用的本地素材")[0].replace(/^# 爆点分析[^\n]*\n/,"").replace(/!\[\[.*?\]\]/g,"").trim();
 const sections={};
 for(const m of analysis.matchAll(/^##[ \t]+([^\n]+)\n([\s\S]*?)(?=^## |\s*$(?![\s\S]))/gm)){
  sections[clean(m[1])]=m[2].trim();
 }
 const raw=data.text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/,"").replace(/^# .+$/m,"")
  .split(/(?=^## )/m).filter(x=>!/^## (?:画面索引|互动数据)/.test(x)).join("\n")
  .replace(/\[\[[^\n]*\|(?:查看拆解|留存复盘)\]\]/g,"").replace(/^## 原始文案$/m,"").trim();
 main.classList.add("study");tabs.replaceChildren();tabs.hidden=false;
 function tab(label,draw){
  const b=el("button",label);
  b.onclick=()=>{
   main.replaceChildren();$("noteVideo").replaceChildren();
   for(const other of tabs.children)other.classList.toggle("chosen",b===other);
   draw();$("detailDlg").scrollTop=0;
  };
  tabs.append(b);
 }
 if(analysis||data.frames.length||data.metrics.length)tab("作品拆解",()=>{
  if(sections["一句话看点"])main.append(el("div",clean(sections["一句话看点"]),"takeaway"));
  main.append(actionButton("找同类高赞视频 →",()=>similar(n)));
  if(sections["章节拆解"])chapterView(main,sections["章节拆解"]);
  const points=sections["关键画面"];
  if(data.frames.length){
   main.append(el("h3","关键画面"));
   const {cards,matched}=shotBoard(data,points);
   main.append(cards);if(!matched&&points)prose(main,points);
  }else if(points)prose(main,points);
  if(sections["我可以怎么拍"]){
   main.append(el("h3","我可以怎么拍"));prose(main,sections["我可以怎么拍"]);
  }
  if(!sections["一句话看点"])prose(main,analysis||"这条作品还没有拆解报告。");
 });
 if(n.linkCard||data.metrics.length||n.kind==="本人作品")tab("数据复盘",()=>dataView(main,n,data,sections));
 tab(n.linkCard?"口播文案":"正文",()=>speechView(main,n,data,sections,raw));
 if(isDyLink(n.source))tab("▶ 原片",()=>embedVideo($("noteVideo"),n.source));
 if(biliId(n.source))tab("▶ 原片",()=>biliPlayer($("noteVideo"),biliId(n.source)));
 const analyze=el("button","更多分析");
 analyze.onclick=()=>{$("detailDlg").close();openTask(n);};tabs.append(analyze);
 ([...tabs.children].find(button=>button.textContent===initialTab)||tabs.firstChild).click();
}
