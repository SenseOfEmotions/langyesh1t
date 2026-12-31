'use strict';
const isReturned=status=>['已完成','待返修','待复看'].includes(status);
const studioChat={
 busy:new Map(),waiting:new Set(),cancelled:new Set(),watchers:new Map(),
 async post(path,body){
   const send=token=>fetch(path,{method:'POST',headers:{'Content-Type':'application/json','X-Studio-Chat':token||''},body:JSON.stringify(body)});
   let r=await send(data.chatToken);
   if(r.status===403){data.chatToken=(await api('/api/state')).chatToken;r=await send(data.chatToken)}
   const result=await r.json();if(!r.ok)throw Error(result.error||'未能提交对话任务。');return result
 },
 async key(action,req,mode=sendModes.get()){
   const data=mode==='current'?[action,req]:[mode,action,req];
   const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(data)));
   return 'langye.standalone.chat.'+Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('')
 },
 async dispatch(task){
   if(task.mode!=='copy'){
     if(typeof window.suiteDispatchTask!=='function')throw Error('请从联合工作台打开创作台。');
     const base='/api/chat-tasks/'+task.id;
     const claim=await this.post(base+'/suite-claim',{mode:task.mode});
     if(!claim.attempt)return claim;
     const result=await window.suiteDispatchTask(claim);
     return this.post(base+'/receipt',{attempt:claim.attempt,state:result.state,note:result.note});
   }
   if(task.mode==='copy')return (await this.copyTasks([task]))[0];
   if(!['prepared','not_sent'].includes(task.delivery))return task;
   if(typeof window.openai?.sendFollowUpMessage==='function'){
     const claim=await this.post('/api/chat-tasks/'+task.id+'/claim',{});
     if(!claim.attempt)return claim;
     try{await window.openai.sendFollowUpMessage({prompt:task.prompt,title:'朗夜帧 · '+sendModes.names.current})}
     catch{return this.post('/api/chat-tasks/'+task.id+'/receipt',{attempt:claim.attempt,state:'uncertain',note:'聊天未返回明确回执，请先查看当前聊天。'})}
     return this.post('/api/chat-tasks/'+task.id+'/receipt',{attempt:claim.attempt,state:'sent',note:'已发到当前 Codex 聊天。'})
   }
   return this.post('/api/chat-tasks/'+task.id+'/send',{})
 },
 async copyTasks(tasks){
   const prompt=tasks.map(t=>t.prompt).join('\n\n');let browserCopied=false;
   try{await navigator.clipboard.writeText(prompt);browserCopied=true}catch{}
   return this.post('/api/chat-tasks/copied',{ids:tasks.map(t=>t.id),browserCopied})
 },
 link(task){
   if(task?.mode!=='dedicated'||!/^[a-f0-9-]{36}$/i.test(task?.threadId||''))return null;
   const a=document.createElement('a');a.href='codex://threads/'+task.threadId;a.textContent='打开独立聊天';a.className='small';return a
 },
 announce(text,id,task=null){
   let bar=document.getElementById('chatReceipt');
   if(!bar){bar=document.createElement('aside');bar.id='chatReceipt';bar.setAttribute('aria-live','polite');document.body.append(bar)}
   bar.dataset.task=id||'';bar.replaceChildren();const msg=document.createElement('span');msg.textContent=text;bar.append(msg);
   const a=this.link(task);if(a)bar.append(a);
   if(id){const details=document.createElement('button');details.textContent='任务详情';details.onclick=()=>this.inspect(id).catch(err=>toast(err.message));bar.append(details)}
   const dismiss=document.createElement('button');dismiss.textContent='×';dismiss.setAttribute('aria-label','收起对话提示');dismiss.onclick=()=>bar.remove();bar.append(dismiss)
 },
 workLink(job){return job.dispatchMode==='dedicated'&&/^[a-f0-9-]{36}$/i.test(job.threadId||'')?'<a class="small" href="codex://threads/'+job.threadId+'">打开独立聊天</a>':''},
 async inspect(id){const task=await api('/api/chat-tasks/'+id);this.details(task);if(sendModes.independent(task.mode))this.watch(task)},
 details(task){
   let dialog=document.getElementById('chatDetails');if(!dialog){dialog=document.createElement('dialog');dialog.id='chatDetails';document.body.append(dialog)}
   dialog.dataset.task=task.id;
   dialog.innerHTML='<header><h2></h2><button class="icon" aria-label="关闭">×</button></header><p class="chat-note"></p><textarea class="chat-prompt" aria-label="发送给 Codex 的任务指令" readonly></textarea><div class="formfooter"></div>';
   dialog.querySelector('h2').textContent=sendModes.providers[task.mode]||sendModes.names[task.mode]||'对话任务';
   dialog.querySelector('.icon').onclick=()=>dialog.close();dialog.querySelector('.chat-note').textContent=task.status+' · '+(task.status==='制作中'?task.msg:task.note||task.msg);
   const box=dialog.querySelector('textarea');box.value=task.prompt;const actions=dialog.querySelector('.formfooter');
   const link=this.link(task);if(link)actions.append(link);
   if(task.sampleUrl){
     const player=document.createElement('video');player.controls=true;player.playsInline=true;player.preload='none';
     player.className='viewer';player.src=task.sampleUrl;player.setAttribute('aria-label','原速有声代表段');actions.before(player);
     const sample=document.createElement('a');sample.className='small';sample.textContent='单独打开小样';
     sample.href=task.sampleUrl;sample.target='_blank';sample.rel='noopener';actions.append(sample);
     if(task.canCompare){const compare=sample.cloneNode(false);compare.href='/compare/'+task.id;compare.textContent='小样与对标同步看';actions.append(compare)}
   }
   function button(text,handler){const b=document.createElement('button');b.type='button';b.className='small';b.textContent=text;b.onclick=handler;actions.append(b);return b}
   button('复制任务指令',async()=>{
     if(task.mode==='copy'){try{const [r]=await this.copyTasks([task]);this.details(r);this.announce(r.note,r.id,r);return}catch{}}
     try{await navigator.clipboard.writeText(box.value);toast('任务指令已复制。')}catch{box.focus();box.select();toast('已选中指令，按 Ctrl+C 复制')}
   });
   if(task.mode!=='copy'&&['prepared','not_sent','paused'].includes(task.delivery)&&task.status!=='已中止'&&!isReturned(task.status)){
     const retry=button(task.threadId?'继续独立任务':'重试发送',async()=>{retry.disabled=true;try{
       const r=await this.dispatch(task);this.details(r);this.announce(r.note,r.id,r);if(sendModes.independent(task.mode))this.watch(r);
     }catch(err){toast(err.message)}finally{retry.disabled=false}});retry.className='primary'
   }
   if(this.waiting.has(task.id))button('停止网页等待',()=>{this.cancelled.add(task.id);dialog.close()});
   if(!dialog.open)dialog.showModal()
 },
 watch(task,slot){
   if(this.watchers.has(task.id)||isReturned(task.status)||['已中止','失败','待重试'].includes(task.status))return;
   let old='';const key=task.id;
   const poll=async()=>{
     try{
       const r=await api('/api/chat-tasks/'+key);const sig=JSON.stringify([r.status,r.note,r.msg,r.threadId]);
       if(sig!==old){
         if(document.getElementById('chatReceipt')?.dataset.task===key)this.announce(r.status==='制作中'?r.msg:r.note||r.msg,key,r);
         const d=document.getElementById('chatDetails');if(d?.open&&d.dataset.task===key)this.details(r);old=sig;
       }
       if(isReturned(r.status)||['已中止','失败','待重试'].includes(r.status)||['paused','not_sent'].includes(r.delivery)){
          if(slot&&(isReturned(r.status)||r.status==='已中止')&&sessionStorage.getItem(slot)===key)sessionStorage.removeItem(slot);this.watchers.delete(key);return
       }
     }catch{this.watchers.delete(key);return}
     this.watchers.set(key,setTimeout(poll,1700))
   };
   this.watchers.set(key,setTimeout(poll,250))
 },
 async prepare(action,req,mode,onPrepared){
   const slot=await this.key(action,req,mode);const key=sessionStorage.getItem(slot)||(req.batchId&&req.aiRecipient?slot.slice(-32):crypto.randomUUID().replaceAll('-',''));
   sessionStorage.setItem(slot,key);
   let task=await this.post('/api/chat-tasks',{id:key,action,request:req,mode});
   if(action==='video'&&task.status==='已中止'){
     const fresh=crypto.randomUUID().replaceAll('-','');
     sessionStorage.setItem(slot,fresh);
     task=await this.post('/api/chat-tasks',{id:fresh,action,request:req,mode});
   }
   if(onPrepared)onPrepared(task,slot);
   if((action==='video'||action==='opening')&&req.workspace!=='highlights'){last=key;localStorage.setItem('langye.standalone.last',key)}
   return {slot,task}
 },
 async submitFilms(requests){
   const recipients=sendModes.recipients(),multi=recipients.length>1;
   const tunings=Object.fromEntries(recipients.map(w=>[w,window.creatorModels.snapshot(w)]));
   const onlyCopy=!multi&&recipients[0]==='codex'&&sendModes.get()==='copy';
   if(onlyCopy&&requests.length>1)return this.copyBatch('video',requests);
   const groupSlot=multi?await this.key('parallel-video',[recipients,requests,tunings],'group'):null;
   const batch=groupSlot?(sessionStorage.getItem(groupSlot)||crypto.randomUUID()):null;
   if(groupSlot)sessionStorage.setItem(groupSlot,batch);
   const results=await Promise.allSettled(recipients.map(async (provider,index)=>{
     const mode=provider==='codex'?(multi?'dedicated':sendModes.codexMode()):provider;
     for(const input of requests){
       const req={...input};
       if(multi){req.batchId=batch;req.takeIndex=index+1;req.takeCount=recipients.length;req.takeVariant=index+1;req.versions=1}
       req.aiRecipient=provider;
       req.creatorTuning=tunings[provider];
       const task=await this.submit('video',req,undefined,mode);
       if(!isReturned(task.status) && !['sent','copied'].includes(task.delivery))throw Error(task.note||'请查看任务详情');
     }
     return sendModes.providers[provider];
   }));
   const problems=results.flatMap((r,i)=>r.status==='rejected'?[sendModes.providers[recipients[i]]+'：'+r.reason.message]:[]);
   if(problems.length)throw Error(problems.join('；'));
   if(groupSlot)sessionStorage.removeItem(groupSlot);
   if(multi)this.announce('已为 '+recipients.map(k=>sendModes.providers[k]).join('、')+' 分别建立任务。请在作品列表查看各版状态。');
   return results
 },

 async copyBatch(action,requests){
   const prepared=[];for(const req of requests)prepared.push(await this.prepare(action,req,'copy'));
   const active=prepared.filter(p=>!isReturned(p.task.status));
   if(!active.length){this.announce('这些任务已有结果。',prepared[0].task.id);return prepared.map(x=>x.task)}
   try{
     const rs=await this.copyTasks(active.map(p=>p.task));this.announce(rs.length+' 项任务 · '+rs[0].note,rs[0].id);return rs
   }catch(err){this.announce('复制未完成。'+err.message,active[0].task.id);this.details(active[0].task);throw err}
 },
 async submit(action,req,onPrepared,mode=sendModes.get()){
   const slot=await this.key(action,req,mode);if(this.busy.has(slot))return this.busy.get(slot);
   const send=(async()=>{
     const {task}=await this.prepare(action,req,mode,onPrepared),key=task.id;
     if(isReturned(task.status)){sessionStorage.removeItem(slot);return task}
     this.announce({gemini:'正在连接 Gemini…',antigravity:'正在连接反重力…',claude:'正在连接 Claude Code…',current:'正在连接当前 Codex 聊天…',dedicated:'正在连接剪辑台的 Codex…',copy:'正在复制任务指令…'}[mode],key);
     let receipt;
     try{receipt=await this.dispatch(task)}
     catch(err){receipt=await api('/api/chat-tasks/'+key);this.announce(err.message||'请查看任务详情。',key,receipt);this.details(receipt);throw err}
     this.announce(receipt.note||receipt.msg,key,receipt);
     if(sendModes.independent(mode)){this.watch(receipt,slot);if(['not_sent','paused'].includes(receipt.delivery))this.details(receipt)}
     else if(receipt.delivery==='sent'){if(!['arrangement','segment-effects'].includes(action))sessionStorage.removeItem(slot)}
     else if(receipt.delivery!=='copied')this.details(receipt);
     if(page==='studio'||page==='works'||page==='highlights')await refreshJobs().catch(()=>{});
     return receipt
   })();this.busy.set(slot,send);try{return await send}finally{this.busy.delete(slot)}
 },
 async decision(action,req){
   const basis=arrangementDraftKey(),prior=action==='segment-effects'?JSON.stringify(req.project.chapters[req.chapter]?.segments?.[req.segment]?.effectPick??null):null;
   const mode=sendModes.get(),slot=await this.key(action,req,mode);
   let preparedId,task;
   try{task=await this.submit(action,req,(prepared)=>{
       preparedId=prepared.id;this.waiting.add(preparedId);this.cancelled.delete(preparedId);
       sessionStorage.setItem('langye.standalone.pending.'+preparedId,JSON.stringify({action,id:preparedId,basis,ci:req.chapter,si:req.segment,slot,prior}));
   },mode)}catch(err){if(preparedId)this.waiting.delete(preparedId);throw err}
   const pendingKey='langye.standalone.pending.'+task.id;
   try{
     let r=task;
     while(r.status!=='已完成'){
       if(this.cancelled.has(task.id))throw Error('网页已停止等待，任务可在对话里继续。');
       if(['失败','已中止','待重试','待调整'].includes(r.status))throw Error(r.msg||r.note||'任务未完成。');
       await new Promise(resolve=>setTimeout(resolve,1600));r=await api('/api/chat-tasks/'+task.id)
     }
     sessionStorage.removeItem(slot);return r.result
   }finally{this.waiting.delete(task.id);this.cancelled.delete(task.id);sessionStorage.removeItem(pendingKey)}
 },
 stopSegment(ci,si){
   for(const k of Object.keys(sessionStorage).filter(k=>k.startsWith('langye.standalone.pending.'))){
     const m=JSON.parse(sessionStorage.getItem(k)||'null');
     if(m?.action==='segment-effects'&&m.ci===ci&&m.si===si){
       this.cancelled.add(m.id);sessionStorage.removeItem(k);sessionStorage.removeItem(m.slot)
     }
   }
 },
 async recover(){
   for(const k of Object.keys(sessionStorage).filter(k=>k.startsWith('langye.standalone.pending.'))){
     const m=JSON.parse(sessionStorage.getItem(k)||'null');if(!m||this.waiting.has(m.id))continue;
     const r=await api('/api/chat-tasks/'+m.id);
     if(!['已完成','失败','已中止','待重试','待调整'].includes(r.status))continue;
     sessionStorage.removeItem(k);sessionStorage.removeItem(m.slot);
     if(r.status==='已完成'&&m.basis===arrangementDraftKey()){
       if(m.action==='arrangement')p.arrangement={...r.result,draftKey:m.basis};
       else{const seg=p.chapters[m.ci]?.segments?.[m.si];if(!seg||JSON.stringify(seg.effectPick??null)!==m.prior)continue;seg.effectPick=r.result}
       persist();if(page==='studio')updateScopes();toast('已同步当前对话的编排结果')
     }
   }
 }
};

async function loadStudioStandard(){
 if(!this.open||this.dataset.loaded)return;
 try{
   const response=await fetch('/animation-standard');
   if(!response.ok)return;
   const full=this.querySelector('[data-full-standard]');
   full.textContent=(await response.text()).replace(/^# .+\n+/,'').replaceAll('**','');
   full.hidden=false;
   this.querySelectorAll(':scope > div').forEach(el=>el.hidden=true);
   this.dataset.loaded='1';
 }catch{toast('完整标准暂时无法载入，请重新展开。')}
}
document.addEventListener('toggle',ev=>{
 if(ev.target.id==='studioAnimationStandard')loadStudioStandard.call(ev.target)
},true);
