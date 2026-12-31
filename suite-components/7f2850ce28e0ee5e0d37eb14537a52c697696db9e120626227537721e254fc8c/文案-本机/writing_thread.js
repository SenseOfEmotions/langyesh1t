"use strict";

let paperVersion=0,talkVersion=0,talkSnapshot="",pendingMessage=null;
const nativeChecked=new Set();
const lastSync=new Map();

async function enterPaper(target){
 const version=++paperVersion;
 if(!target&&!writingJob)target=state.jobs.find(j=>j.kind==="按我口吻写稿")?.id||"";
 if(!target||target===writingJob){await refreshConversation();return;}
 const j=await api("job?id="+encodeURIComponent(target));
 if(!["按我口吻写稿","稿件对话","今日选题"].includes(j.kind))throw Error("这条记录没有写稿聊天。");
 if(version!==paperVersion)return;
 if($("draft").value.trim()&&(!draftRev||$("draftStatus").textContent.includes("待保存")))await persistDraft(approvedDraft);
 if(version!==paperVersion)return;
 let paper=j;
 if(j.kind==="稿件对话"){
  const c=await api("writing/conversation?job="+j.id),byJob=new Map(c.turns.map(t=>[t.job,t])),seen=new Set();
  let turn=byJob.get(j.id);
  while(turn?.kind==="稿件对话"&&turn.parent&&!seen.has(turn.job)){seen.add(turn.job);turn=byJob.get(turn.parent);}
  if(turn?.kind==="按我口吻写稿")paper=await api("job?id="+turn.job);
 }
 if(version!==paperVersion)return;
 writingJob=j.id;paperJobRecord=j;pendingDraft=null;talkSnapshot="";
 if(paper.kind==="按我口吻写稿"&&["已完成","稿件待保存"].includes(paper.status))await loadPaper(paper);
 else{
  $("draft").value=$("draftTitle").value="";draftKey=draftRev=draftStyleId="";draftCat=j.category;approvedDraft=false;
  if(j.kind==="按我口吻写稿"&&["分析中","排队中","等待 Codex"].includes(j.status))pendingDraft={job:j.id,text:"",title:""};
  $("draftStatus").textContent=pendingDraft?"正在写稿，下面可以看进度、继续留言。":"可在下方查看这条聊天。";
 }
 if(version!==paperVersion)return;
 rememberDraft();renderWriting();await refreshConversation();
}

function talkText(text){
 const p=el("p","");
 for(const part of text.split(/(https?:\/\/[^\s<>()\]）】。，]+)/g)){
  if(/^https?:\/\//i.test(part)){const link=el("a",part);link.href=part;link.target="_blank";link.rel="noopener noreferrer";p.append(link);}
  else p.append(document.createTextNode(part));
 }
 return p;
}
function talkLine(role,text,cls){
 const line=el("div","","talk-line "+(cls||""));line.append(el("strong",role),talkText(text));return line;
}
function renderConversation(c){
 const s=c.sources||{},log=$("talkLog");
 $("talkContext").textContent=["本人口吻 "+(s.voice||0)+" 篇"+(s.voice?"":"（自然口语）"),"内容参考 "+(s.content||0)+" 篇",...(s.authors||[]),"视频素材 "+(s.videos||0)+" 个"].join(" · ");
 if(c.title)$("talkContext").prepend(el("strong",c.folder+" › "+c.title,"talk-title"));
 const signature=JSON.stringify([!!c.hasOlder,c.turns]);if(talkSnapshot===signature)return;talkSnapshot=signature;
 const nearBottom=log.scrollHeight-log.scrollTop-log.clientHeight<35,oldScroll=log.scrollTop;
 const expanded=new Set([...log.querySelectorAll("details[open]")].map(e=>e.dataset.turn));
 log.replaceChildren();
 if(c.hasOlder)log.append(labelButton("加载更早的聊天",async()=>{
  try{await refreshConversation(true,true);}catch(e){$("talkState").textContent=e.message;}
 }));
 for(const t of c.turns){
  const box=el("article","","talk-turn");box.append(talkLine("你",t.request,"talk-user"));
  const steps=el("details","","talk-steps");steps.dataset.turn=t.job||t.turn;
  const actions=t.lines.filter(l=>!["答复","核查说明","任务状态"].includes(l.role));
  if(actions.length){
   steps.append(el("summary","查看过程 · "+actions.length+" 条"));
   for(const line of actions)steps.append(talkLine(line.role,line.text));
   const running=["分析中","进行中","排队中"].includes(t.status);
   steps.open=expanded.has(steps.dataset.turn)||running&&actions.length<4;
   box.append(steps);
   if(running&&!steps.open)box.append(el("small",actions.at(-1).role+" · "+actions.at(-1).text.slice(0,135),"hint"));
  }
  for(const line of t.lines.filter(l=>["答复","任务状态","核查说明"].includes(l.role))){
   if(line.role==="核查说明"){
    const info=el("details","","talk-steps");info.append(el("summary","核查资料与适用范围"),talkText(line.text));box.append(info);continue;
   }
   const msg=talkLine(line.role==="答复"?"Codex":line.role,line.text);
   if(line.role==="答复"&&t.kind==="按我口吻写稿"&&t.job){
    msg.append(labelButton("打开这版稿纸",async()=>{
     if($("draft").value.trim()&&$("draftStatus").textContent.includes("待保存"))await persistDraft(approvedDraft);
     const version=await api("job?id="+t.job);
     await loadPaper(version);writingJob=t.job;pendingDraft=null;rememberDraft();setView("desk/paper/"+t.job);$("draft").focus();
    },"link"));
   }else if(line.role==="答复"&&t.kind==="Codex 聊天"){
    msg.append(labelButton("带到稿纸编辑",async()=>{
     if($("draft").value.trim())await persistDraft(approvedDraft);
     draftKey=draftRev="";approvedDraft=false;$("draft").value=line.text;$("draftStatus").textContent="稿纸已修改，待保存";rememberDraft();
    },"link"));
   }
   box.append(msg);
  }
  if(!t.lines.length)box.append(el("small",t.status==="排队中"?"已排队，将在同一个聊天中处理。":t.status==="分析中"&&t.turn?"Codex 已收到本轮要求，正在读取所选资料。":t.status,"hint"));
  log.append(box);
 }
 log.scrollTop=nearBottom?log.scrollHeight:oldScroll;
}
async function refreshConversation(native=false,older=false){
 const id=writingJob,version=++talkVersion;
 $("syncTalk").disabled=!id;
 if(!id){talkSnapshot="";$("talkLog").replaceChildren();$("talkContext").textContent="写第一篇稿后，对话会留在这里。";return;}
 const c=native?await api("writing/sync",{job:id,older}):await api("writing/conversation?job="+encodeURIComponent(id));
 if(version!==talkVersion||id!==writingJob)return;
 renderConversation(c);$("syncTalk").disabled=!c.chat;
 if(c.chat&&!native&&(!nativeChecked.has(c.chat)||c.turns.some(t=>t.status==="等待 Codex")&&Date.now()-(lastSync.get(c.chat)||0)>15000)){
  nativeChecked.add(c.chat);lastSync.set(c.chat,Date.now());refreshConversation(true).catch(e=>{$("talkState").textContent=e.message;});
 }
}
$("syncTalk").onclick=async()=>{try{await refreshConversation(true);$("talkState").textContent="聊天记录已同步";}catch(e){$("talkState").textContent=e.message;}};
document.addEventListener("visibilitychange",()=>{
 if(document.hidden||selectedView!=="desk"||!writingJob||$("talkForm").closest("[data-desk-section]").hidden)return;
 const chat=state?.jobs.find(j=>j.id===writingJob)?.thread_id;
 if(chat&&Date.now()-(lastSync.get(chat)||0)>10000){
  lastSync.set(chat,Date.now());refreshConversation(true).catch(e=>{$("talkState").textContent=e.message;});
 }
});
$("messageMode").onchange=()=>{
 const mode=$("messageMode").value;
 $("feedbackScope").hidden=mode!=="remember";
 $("reviseDraft").textContent={chat:"发送讨论",revise:"生成修改稿",remember:"记住这条"}[mode];
 $("reviseBrief").placeholder={chat:"比如，第二段能举哪两种例子？",revise:"比如，把第一句换成学员会遇到的问题，保留后面的示范。",remember:"比如，以后这个赛道的开头先给学员看实际效果。"}[mode];
};
$("talkForm").onsubmit=async event=>{
 event.preventDefault();
 const id=writingJob,text=$("reviseBrief").value.trim(),mode=$("messageMode").value,base=$("draft").value.trim();
 if(!text){$("reviseBrief").focus();return;}
 if(mode==="revise"&&!base){$("talkState").textContent="先打开要改的稿件，或选「只讨论想法」发消息。";return;}
 $("reviseDraft").disabled=true;
 try{
  if(!id){if(mode==="revise"){await dispatchWriting("按我口吻写稿",text,base);return;}throw Error("先打开一条写稿记录，或到「写新稿」开始。");}
  const scope=$("feedbackScope").value,signature=JSON.stringify([id,mode,text,base,scope]);
  if(!pendingMessage||pendingMessage.signature!==signature)pendingMessage={signature,nonce:crypto.randomUUID().replaceAll("-","")};
  if(mode==="remember"){
   const saved=await api("writing/feedback",{job:id,text,scope,clientRequestId:pendingMessage.nonce});
   pendingMessage=null;if($("reviseBrief").value.trim()===text)$("reviseBrief").value="";
   $("talkState").textContent="已记到「"+saved.scope+"」，下次写稿和改稿会自动使用。";
   scheduleSources();return;
  }
  if(mode==="revise"&&base)await persistDraft(approvedDraft);
  const j=await api("writing/message",{job:id,text,mode,draftText:base,draftTitle:$("draftTitle").value,clientRequestId:pendingMessage.nonce});
  pendingMessage=null;if($("reviseBrief").value.trim()===text)$("reviseBrief").value="";
  $("talkState").textContent=j.remembered?"已发送，写稿反馈已记到「"+j.remembered.scope+"」。":"已发送到本稿的聊天";
  if(j.remembered)scheduleSources();
  if(mode==="revise"&&writingJob===id){
   writingJob=j.id;pendingDraft={job:j.id,text:$("draft").value,title:$("draftTitle").value};rememberDraft();setView("desk/paper/"+j.id);
  }
  await refreshJobs();await refreshConversation();
 }catch(e){$("talkState").textContent=e.message;}finally{$("reviseDraft").disabled=false;}
};
