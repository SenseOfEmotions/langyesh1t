'use strict';
let coverJobs=[],coverListVersion='',coverRead=0;
const coverFormats={'4x3':{name:'横版 4:3',w:2400,h:1800},'3x4':{name:'竖版 3:4',w:1800,h:2400}};
let materialCoverURLs=[];
function releaseMaterialCovers(){for(const url of materialCoverURLs)URL.revokeObjectURL(url);materialCoverURLs=[]}
function hasCoverPair(c){return !!(c?.variants?.['4x3']&&c?.variants?.['3x4'])}
function workCoverURL(id,key,revision){return '/api/job-cover/'+encodeURIComponent(id)+'?format='+key+'&v='+encodeURIComponent(revision)}
function designNotes(meta){
 if(!meta)return '';
 const plan=meta.designPlan, frames=plan?.photos?.map(p=>(p.role==='main'?'主画面':'细节')+' '+Number(p.at).toFixed(2)+' 秒').join(' · ');
 const notes=(plan?.influences||[]).map(u=>'<li><strong>'+e(u.name)+'</strong> · '+u.aspects.map(a=>e(coverRefPicker.aspects[a])).join('、')+'<br>'+e(u.detail)+'</li>').join('');
 return '<details class="ratio-notes"><summary>查看构图</summary><p>'+e(meta.headline||meta.title||'')+'</p>'+
   '<p>'+e(frames||'成片 '+Number(meta.at).toFixed(2)+' 秒')+'</p><p>'+e(meta.reason||'')+'</p>'+(notes?'<ul>'+notes+'</ul>':'')+'</details>';
}
function coverPairHTML(entries){
 return '<div class="ratio-pair">'+Object.entries(coverFormats).map(([key,f])=>{
   const x=entries[key];
   return '<figure class="ratio-tile"><div class="ratio-image"><img src="'+e(x.url)+'" alt="'+f.name+'作品封面"></div><figcaption><strong>'+f.name+'</strong><span>'+(x.info?.width||f.w)+' × '+(x.info?.height||f.h)+'</span></figcaption>'+
     '<a class="small" href="'+e(x.download)+'" '+(x.filename?'download="'+e(x.filename)+'"':'')+' aria-label="下载'+f.name+' JPG">下载'+(key==='4x3'?'横版':'竖版')+' JPG</a>'+designNotes(x.info)+'</figure>';
 }).join('')+'</div>';
}
async function coversPage(quiet=false){return coverWorkshop.gallery(quiet)}
async function materialCover(workspace,dropped=[]){
 const state=await api('/api/state?workspace='+workspace),items=state.items.filter(m=>m.kind==='素材');
 const project=workspace==='highlights'?highlightDraft:p;
 modal('从素材制作双比例封面','<form class="form cover-form" id="materialCoverForm"><div id="mcPreview"></div><label>封面素材<select name="media"></select></label>'+
  '<label>拖入或选择封面图片、视频<input type="file" id="mcFile" accept="image/*,video/*,.mkv"></label><label>封面标题<input name="title" maxlength="80" placeholder="留空只保留画面"></label>'+
  '<label id="mcMode">选帧<select name="mode"><option value="auto">自动挑清晰画面</option><option value="manual">自己选一帧</option></select></label>'+
  '<video controls playsinline preload="metadata" hidden></video><div class="formstatus" role="status"></div><div class="formfooter"><button type="submit" class="primary">生成横版 4:3 和竖版 3:4</button></div></form>');
 const f=$('#materialCoverForm'),ui=f.elements,video=f.querySelector('video'),status=f.querySelector('.formstatus'),btn=f.querySelector('[type=submit]');
 f.dataset.dropInput='mcFile';
 ui.title.value=project.name||'';
 function fill(id){
   ui.media.innerHTML=items.length?items.map(m=>'<option value="'+e(m.id)+'">'+e(m.name)+'</option>').join(''):'<option value="">先导入一份素材</option>';
   if(items.some(m=>m.id===id))ui.media.value=id;
   sync();
 }
 function sync(){
   const m=items.find(x=>x.id===ui.media.value);$('#mcMode').hidden=!m?.seconds;
   video.hidden=!m?.seconds||ui.mode.value!=='manual';
   if(video.hidden){video.pause();video.removeAttribute('src');video.load()}else video.src='/api/clip/'+m.id;
   btn.disabled=!m;
 }
 ui.media.onchange=ui.mode.onchange=sync;fill(project.media?.[0]);
 $('#mcFile').onchange=async ev=>{
   const input=ev.target,file=input.files[0];if(!file)return;input.disabled=true;btn.disabled=true;status.textContent='正在导入素材…';
   try{const m=await uploadFile('/api/upload?'+new URLSearchParams({name:file.name,kind:'素材',workspace}),file);
     if(!f.isConnected)return;items.push(m);if(workspace==='studio'&&!data.items.some(x=>x.id===m.id))data.items.push(m);fill(m.id);status.textContent=''}
   catch(err){status.textContent=err.message;sync()}finally{input.disabled=false;input.value=''}
 };
 if(dropped.length)dropIntoInput($('#mcFile'),dropped);
 f.onsubmit=async ev=>{
   ev.preventDefault();btn.disabled=true;video.pause();status.textContent='正在生成封面…';
   try{
     if(!video.hidden&&video.readyState<1)throw Error('画面正在加载，请稍后再试。');
     const r=await fetch('/api/material-cover',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
       workspace,id:ui.media.value,title:ui.title.value,formats:'pair',at:video.hidden?null:video.currentTime})});
     if(!r.ok)throw Error((await r.json()).error||'封面生成失败。');const parts=await r.formData();if(!f.isConnected)return;
     if(!Object.keys(coverFormats).every(k=>parts.get(k) instanceof Blob))throw Error('两张封面接收不完整，请重试。');
     releaseMaterialCovers();const entries={};
     for(const [key,fmt] of Object.entries(coverFormats)){
       const url=URL.createObjectURL(parts.get(key));materialCoverURLs.push(url);
       entries[key]={url,download:url,filename:(ui.title.value||'作品封面').replace(/[<>:"/\\|?*]/g,'_')+'-'+fmt.name.replace(':','比')+'.jpg'};
     }
     $('#mcPreview').innerHTML=coverPairHTML(entries);status.textContent='两张封面已生成。';
   }catch(err){status.textContent=err.message}finally{btn.disabled=false}
 };
}
function coverButton(job){
 if(['待返修','待复看'].includes(job.status))return '';
 return '<button class="small" data-edit-cover="'+e(job.id)+'">'+(job.result?.cover?'查看封面':'按成片做封面')+'</button>';
}
function filmCoverBlock(job){
 if(['待返修','待复看'].includes(job.status))return '';
 const cover=job.result?.cover, id=e(job.id);
 if(!cover)return '<div class="film-cover-result"><div><strong>作品封面</strong></div>'+coverButton(job)+'</div>';
 const url='/api/job-cover/'+id+'?v='+encodeURIComponent(cover.revision);
 if(hasCoverPair(cover)){
   const actions=Object.keys(coverFormats).map(k=>'<a class="small" href="'+workCoverURL(id,k,cover.revision)+'&download">'+coverFormats[k].name+' JPG</a>').join('');
   return '<div class="film-cover-result dual-result"><button class="film-cover-thumb" data-edit-cover="'+id+'" aria-label="预览横竖封面"><img src="'+url+'" alt=""></button>'+
     '<div><small>横竖两张封面</small><strong>'+e(cover.headline||cover.title||job.name)+'</strong></div>'+actions+'</div>';
 }
 return '<div class="film-cover-result"><button class="film-cover-thumb" data-edit-cover="'+id+'" aria-label="查看成片封面"><img src="'+url+'" alt=""></button>'+
   '<div><small>这条成片的封面</small><strong>'+e(cover.headline||cover.title||job.name)+'</strong></div><a class="small" href="'+url+'&download">保存 JPG</a></div>';
}
function coverEditor(job){
 const id=job.id;
 let cover=job.result?.cover;
 const draftKey='langye.standalone.cover.refs.'+id;
 let refs=coverRefPicker.copy(cover?.coverReferences??job.coverReferences);
 try{const saved=JSON.parse(localStorage.getItem(draftKey));if(saved?.revision===(cover?.revision||0)&&Array.isArray(saved.refs))refs=saved.refs}catch{}
 modal(job.name+' · 封面','<form class="form cover-form" id="coverForm"><div id="coverOutput"></div>'+
  '<div class="cr-work-settings"><span>设计参考</span><button type="button" class="small" id="workCoverRefs">＋ 封面参考</button></div>'+
  '<div class="formfooter"><button class="primary" type="button" id="coverFromFilm"></button></div>'+
  '<div class="formstatus" id="coverStatus" role="status"></div><details class="cover-adjust"><summary>手动调整画面和标题</summary><label id="editCoverScope">调整范围<select name="variant"><option value="both">横竖两张</option><option value="4x3">仅横版 4:3</option><option value="3x4">仅竖版 3:4</option></select></label>'+
  '<label>封面标题<textarea name="title" rows="2" maxlength="80" placeholder="留空保留原片文字"></textarea></label>'+
  '<div class="fields"><label>主画面<select name="mode"><option value="keep">保留各版主画面</option><option value="manual">从成片选一帧</option></select></label>'+
  '<label>文字位置<select name="position"><option value="">保留各版位置</option><option value="top-left">左上</option><option value="top-right">右上</option><option value="bottom-left">左下</option><option value="bottom-right">右下</option></select></label></div>'+
  '<div id="coverFrameBox" hidden><video controls playsinline preload="metadata" src="/api/result/'+id+'"></video><p class="hint">暂停或拖动到想用的成片画面。</p></div>'+
  '<button class="small" type="submit">保存调整</button></details></form>');
 const form=$('#coverForm'),video=form.querySelector('video'),status=form.querySelector('.formstatus');
 const ai=$('#coverFromFilm'),pending='langye.standalone.cover.task.'+id;
 const sync=()=>{$('#coverFrameBox').hidden=form.elements.mode.value!=='manual';if($('#coverFrameBox').hidden)video.pause()};
 const editing=()=>cover?.variants?.[form.elements.variant.value==='both'?'4x3':form.elements.variant.value]||cover;
 const actionLabel=()=>refs.length?'发给 AI · 按参考做双版封面':'发给 AI · 做双版封面';
 function syncEdit(){
   const current=editing();form.elements.title.value=current?.title||'';form.elements.mode.value='keep';form.elements.position.value='';
   if(video.readyState>=1&&current)video.currentTime=current.at;sync();
 }
 const display=()=>{
   const figure=$('#coverOutput');sendModes.bind(ai,actionLabel());ai.textContent=actionLabel()+' · '+sendModes.names[sendModes.get()];
   $('#editCoverScope').hidden=!hasCoverPair(cover);if(!hasCoverPair(cover))form.elements.variant.value='both';
   if(hasCoverPair(cover)){
     const entries={};for(const key of Object.keys(coverFormats)){
       const url=workCoverURL(id,key,cover.revision);entries[key]={url,download:url+'&download',info:cover.variants[key]};
     }
     figure.innerHTML=coverPairHTML(entries);
   }else if(cover){
     const url='/api/job-cover/'+id+'?v='+cover.revision;
     figure.innerHTML='<figure><img src="'+url+'" alt="原版封面"><figcaption>原版封面 · '+cover.width+' × '+cover.height+' · '+e(cover.headline||cover.title||job.name)+'</figcaption></figure><a class="small" href="'+url+'&download">下载原版 JPG</a>';
   }else figure.innerHTML='<figure><img src="/api/job-still/'+id+'" alt="成片截图"><figcaption>'+e(job.name)+' · 成片截图</figcaption></figure>';
   syncEdit();
   form.dispatchEvent(new Event('cover-display'));
 };
 video.onloadedmetadata=()=>{const current=editing();if(current)video.currentTime=current.at};
 form.elements.variant.onchange=syncEdit;form.elements.mode.onchange=sync;display();
 coverRefPicker.bind($('#workCoverRefs'),()=>refs,next=>{
   refs=next;localStorage.setItem(draftKey,JSON.stringify({revision:cover?.revision||0,refs}));sendModes.bind(ai,actionLabel());ai.textContent=actionLabel()+' · '+sendModes.names[sendModes.get()];
 });
 function saved(next){
   cover=next;job.result.cover=next;delete job.result.coverError;
   if(JSON.stringify(refs)===JSON.stringify(next.coverReferences||[]))localStorage.removeItem(draftKey);
   else localStorage.setItem(draftKey,JSON.stringify({revision:next.revision,refs}));
   for(const list of [data.jobs,highlightData.jobs,coverJobs]){
     const entry=list?.find(x=>x.id===id);if(entry?.result)entry.result.cover=next;
   }
   if(form.isConnected)display();
   lastWorksSig='';lastAsideSig='';
   if(page==='highlights')paintHighlightJobs();else if(page==='works')works(true);else if(page==='studio')progressBox(true);else if(page==='covers')coversPage();
 }
 async function follow(taskId){
   if(!form.isConnected||sessionStorage.getItem(pending)!==taskId)return;
   try{
     const task=await api('/api/chat-tasks/'+taskId);
     if(!form.isConnected||sessionStorage.getItem(pending)!==taskId)return;
     if(task.result?.cover&&task.status==='已完成'){
       sessionStorage.removeItem(pending);ai.disabled=false;saved(task.result.cover);status.textContent='横版和竖版封面已保存。';return;
     }
     if(['待调整','失败','已中止','待重试','待核对'].includes(task.status))throw Error(task.note&&['待重试','待核对'].includes(task.status)?task.note:task.msg||'封面任务需要重试。');
     status.textContent=task.delivery==='copied'?'封面指令已复制，等你在聊天发送。':task.status==='制作中'?'正在根据成片和封面参考选画面、设计版面。':task.note||'等待 AI 接手封面任务。';
     setTimeout(()=>follow(taskId),1800);
   }catch(err){sessionStorage.removeItem(pending);ai.disabled=false;status.textContent=err.message}
 }
 async function submitDesign(edits){
   ai.disabled=true;status.textContent='正在准备封面任务…';
   try{
     const task=await studioChat.submit('cover',{...desk.request(),workId:id,coverRevision:cover?.revision||0,coverReferences:refs,...(edits?{coverEdits:edits}:{})},prepared=>sessionStorage.setItem(pending,prepared.id));
     if(form.isConnected)follow(task.id);
   }catch(err){sessionStorage.removeItem(pending);ai.disabled=false;status.textContent=err.message}
 }
 ai.onclick=()=>submitDesign();
 if(job.result.coverPending&&!cover&&Date.now()/1000-job.result.coverPending<300){
   const submit=form.querySelector('[type=submit]');
   ai.disabled=submit.disabled=true;status.textContent='正在根据成片生成横竖封面，完成后会自动显示。';
   async function followAutomatic(){
     if(!form.isConnected)return;
     try{
       const next=await api('/api/chat-tasks/'+id);
       if(!form.isConnected)return;
       if(next.result?.cover){
         ai.disabled=submit.disabled=false;
         saved(next.result.cover);status.textContent='横版和竖版封面已保存。';return
       }
       if(!next.result?.coverPending||Date.now()/1000-next.result.coverPending>=300){
         status.textContent=next.msg||'请重新制作封面。';ai.disabled=submit.disabled=false;return
       }
       setTimeout(followAutomatic,1200)
     }catch{status.textContent='暂未读到封面进度，可以关闭后重新查看。';ai.disabled=submit.disabled=false}
   }
   followAutomatic();
 }
 const desk=coverWorkshop.editor({form,job,ai,video,status,submitDesign,cover:()=>cover,refs:()=>refs});
 const previous=sessionStorage.getItem(pending);if(previous){ai.disabled=true;follow(previous)}
 form.onsubmit=async ev=>{
   ev.preventDefault();const btn=ev.submitter;btn.disabled=true;video.pause();status.textContent='正在生成封面…';
   try{
     const manual=form.elements.mode.value==='manual';
     if(manual&&video.readyState<1)throw Error('画面还在加载，请稍后再试。');
     const current=editing(),edits={variant:form.elements.variant.value,at:manual?video.currentTime:null,position:form.elements.position.value||null};
     if(form.elements.title.value!==(current?.title??''))edits.title=form.elements.title.value;
     if(!hasCoverPair(cover)&&current){if(edits.title===undefined)edits.title=current.title??'';if(edits.at===null)edits.at=current.at}
     if(refs.length&&(!cover?.designPlan||JSON.stringify(refs)!==JSON.stringify(cover.coverReferences))){await submitDesign(edits);return}
     const next=await api('/api/job/cover',{id,...edits,coverReferences:refs,coverRevision:cover?.revision||0});
     sessionStorage.removeItem(pending);ai.disabled=false;saved(next);status.textContent='封面已保存。';
   }catch(err){status.textContent=err.message}finally{btn.disabled=false}
 };
}
document.addEventListener('click',ev=>{
 if(ev.target.closest('[data-cover-ref-library]')){coverRefPicker.open();return}
 const m=ev.target.closest('[data-material-cover]');if(m){materialCover(m.dataset.materialCover).catch(err=>toast(err.message));return}
 const btn=ev.target.closest('[data-edit-cover]');if(!btn)return;
 const items=page==='covers'?coverJobs:page==='highlights'?highlightData.jobs:data.jobs;
 const job=items.find(x=>x.id===btn.dataset.editCover);
 if(job?.editorId){coverWorkshop.importFilm(job,btn).catch(err=>toast(err.message));return}
 if(job?.result)coverEditor(job);
});
