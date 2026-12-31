'use strict';
window.coverWorkshop=(()=>{
 const post=body=>studioChat.post('/api/cover-desk',body);
 const tags=['全部','创作台','剪辑台','击杀秀'];
 let tab='全部',editorRows=[],lastEditorRead=0,loading=false,watch;
 const el=(tag,cls,text)=>Object.assign(document.createElement(tag),{className:cls||'',textContent:text||''});
 const btn=(text,cls='small')=>Object.assign(el('button',cls,text),{type:'button'});
 const stamp=t=>Math.floor(t/60)+':'+(t%60).toFixed(3).padStart(6,'0');
 function paint(){
   const list=$('#cwFilms');if(!list)return;
   const selected=coverJobs.filter(j=>tab==='全部'||j.coverWorkspace===tab);
   const tabs=$('#cwTabs');
   for(const b of tabs.querySelectorAll('button')){
     b.setAttribute('aria-pressed',String(tab===b.dataset.tag));
     b.textContent=b.dataset.tag+' '+(b.dataset.tag==='全部'?coverJobs.length:coverJobs.filter(j=>j.coverWorkspace===b.dataset.tag).length)
   }
   watch?.disconnect();list.replaceChildren();
   watch=new IntersectionObserver(entries=>{
     for(const {target:v,isIntersecting} of entries){
       if(!isIntersecting)continue;
       watch.unobserve(v);
       v.onloadedmetadata=()=>{v.currentTime=Math.min(.3,v.duration/4)};
       v.onerror=()=>v.replaceWith(el('span','cw-empty-image','剪辑台成片'));
       v.src=v.dataset.src
     }
   },{rootMargin:'160px'});
   if(!selected.length)list.append(el('p','cw-empty',tab==='剪辑台'?'点「从剪辑台选」，直接用工程、片段或原视频做封面。':'这里还没有成片。也可以从下方的素材单独制作。'));
   for(const job of selected){
     const card=btn('','cw-film');card.dataset.editCover=job.id;
     const cover=job.result?.cover;
     const frame=el('span','cw-thumb');
     if(job.editorId){
       const v=el('video');v.muted=true;v.playsInline=true;v.preload='metadata';v.dataset.src='/api/editor-preview/'+job.editorId;
       frame.append(v);watch.observe(v)
     }else{
       const img=el('img');img.alt='';img.loading='lazy';
       img.src=cover?'/api/job-cover/'+job.id+'?v='+cover.revision:'/api/job-still/'+job.id;
       frame.append(img)
     }
     frame.append(el('span','cw-badge',job.coverWorkspace));
     card.title=job.name;card.setAttribute('aria-label',job.coverWorkspace+' · '+job.name+' · 制作封面');
     card.append(frame,el('strong','',job.name),el('span','cw-meta',cover?'查看或重做封面':job.editorId?'导入并制作封面':'制作封面'));
     list.append(card)
   }
 }
 async function gallery(quiet=false){
   if(loading)return;
   const area=$('#workspace'),token=++coverRead;
   const prior=area.querySelector('#cwGallery');
   if(!quiet&&!prior)area.replaceChildren(el('p','loading-tip','正在读取成片…'));
   let error='';
   try{
     const readEditor=!quiet||Date.now()-lastEditorRead>30000;
     const [normal,high,editor]=await Promise.all([api('/api/jobs'),api('/api/jobs?workspace=highlights'),
       readEditor?post({action:'list'}).catch(err=>{error=err.message;return editorRows}):editorRows]);
     if(page!=='covers'||token!==coverRead||loading)return;
     if(readEditor){lastEditorRead=Date.now();editorRows=editor}
     const marked=(rows,coverWorkspace)=>rows.filter(j=>j.status==='已完成'&&j.result).map(j=>({...j,coverWorkspace}));
     const jobs=[...marked(normal,'创作台'),...editor,...marked(high,'击杀秀')].sort((a,b)=>b.created-a.created);
     const version=JSON.stringify(jobs.map(j=>[j.id,!!j.editorId,j.name,j.result?.cover?.revision]));
     if(quiet&&version===coverListVersion&&prior&&!error)return;
     coverJobs=jobs;coverListVersion=version;
     if(!prior){
       area.innerHTML=h2('作品封面','选择一条成片，制作横版 4:3 和竖版 3:4 封面。','<button type="button" class="subtle" data-cover-ref-library>封面参考库</button>');
       area.insertAdjacentHTML('beforeend','<section class="covers-hub" id="cwGallery"><div class="cw-top"><div id="cwTabs" role="group" aria-label="成片来源"></div><button class="small" id="cwRefresh" type="button">刷新成片</button></div><div id="cwState" role="status"></div><div id="cwFilms"></div></section>'+
         '<details class="surface-card covers-hub cover-secondary"><summary>从素材单独制作</summary><div class="formfooter"><button class="small" data-material-cover="studio">选择创作台素材</button><button class="small" data-material-cover="highlights">选择击杀秀素材</button></div></details>');
       for(const name of tags){
         const button=btn(name);button.dataset.tag=name;
         button.onclick=()=>{tab=name;paint()};
         $('#cwTabs').append(button)
       }
       const choose=btn('从剪辑台选');choose.id='cwPickEditor';
       choose.onclick=safe(()=>filmDesk.pickEditor({single:true,videoOnly:true,title:'从剪辑台选封面画面',verb:'去做封面',
         commit:async([item],active,report)=>{
           report('正在准备封面画面…');
           const row=await post({action:'project-source',editorId:item.id});
           if(active.project===item.project&&item.category==='timeline'&&Number.isFinite(active.playhead))row.editorCue=active.playhead;
           if(active.project===item.project&&item.category==='clip'&&active.playhead>=item.at&&active.playhead<item.at+item.duration)
             row.editorCue=active.playhead-item.at;
           return ()=>{if(page==='covers'){lastEditorRead=0;coverEditor(row)}}
         }}));
       $('#cwRefresh').before(choose);
       $('#cwRefresh').onclick=()=>gallery()
     }
     $('#cwState').textContent=error?'剪辑台成片暂时无法读取。'+error:'';
     paint()
   }catch(err){
     if(!quiet&&page==='covers'&&token===coverRead)area.textContent='封面载入失败。'+err.message
   }
 }
 async function importFilm(job,button){
   if(loading)return;
   loading=true;button.disabled=true;
   const seq=++coverRead,state=$('#cwState');
   state.textContent='正在导入「'+job.name+'」的副本，原成片保留。';
   try{
     const row=await post({action:'import',editorId:job.editorId});
     if(page!=='covers'||seq!==coverRead||!button.isConnected)return;
     editorRows=editorRows.map(j=>j.id===job.id?row:j);
     coverJobs=coverJobs.map(j=>j.id===job.id?row:j);paint();
     if(!$('#modal').open)coverEditor(row)
   }finally{loading=false;button.disabled=false;state.textContent='';if(page==='covers'&&!state.isConnected)gallery()}
 }
 function openProject(url){
   const sheet=el('dialog','cw-project'),bar=el('div','cw-project-bar');
   sheet.setAttribute('aria-label','分层封面编辑器');
   const close=btn('返回封面'),nav=el('div','cw-modes'),actions=el('div','cw-modes');
   const folder=btn('打开工程目录'),status=el('p','cw-project-foot','编辑副本，原封面保持不变。导出的图片和参数会保存在工程目录。');
   const [, , ,workId,version]=url.split('/');
   status.setAttribute('role','status');
   let exportsReady=false;
   folder.onclick=async()=>{
     try{
       const r=await post({action:'reveal-project',workId,version,exports:exportsReady});
       status.textContent=r.path
     }catch(err){status.textContent=err.message}
   };
   const work=el('iframe'),proof=el('img'),area=el('div','cw-project-area');
   work.title='横竖版分层封面';work.setAttribute('sandbox','allow-scripts allow-downloads allow-modals');
   work.src=url+'edit';proof.hidden=true;area.append(work,proof);
   let modified=false,live=false,selected='edit';
   const switchView=()=>{
     if(live){
       work.hidden=false;proof.hidden=true;
       work.contentWindow.postMessage({type:'cover-preview',mode:selected},'*')
     }else{
       work.hidden=selected!=='edit';proof.hidden=!work.hidden;
       if(!proof.hidden){proof.alt=selected==='phone'?'手机小图':'精修对比';proof.src=url+selected}
     }
   };
   const save=async m=>{
     const answer={type:'cover-result',id:m.id};
     try{
       if(!['4x3','3x4'].includes(m.ratio)||!['base','final'].includes(m.mode)||!['png','jpg','json'].includes(m.ext)||
          !(m.blob instanceof Blob)||!m.blob.size||m.blob.size>24*1024*1024)throw Error('导出文件规格不正确。');
       const send=()=>fetch(url+'export/'+m.ratio+'/'+m.mode+'/'+m.ext,
         {method:'POST',headers:{'X-Studio-Chat':data.chatToken||''},body:m.blob});
       let r=await send();
       if(r.status===403){data.chatToken=(await api('/api/state')).chatToken;r=await send()}
       const result=await r.json();
       if(!r.ok||!result.saved)throw Error(result.error||'没有收到保存回执。');
       exportsReady=true;folder.textContent='查看导出文件';
       answer.text='已保存到「我的导出」';
       status.textContent=answer.text+' · '+result.file+'　可在右上角查看'
     }catch(e){answer.error=e.message;status.textContent='导出失败，'+e.message}
     work.contentWindow?.postMessage(answer,'*')
   };
   const message=ev=>{
     if(ev.source!==work.contentWindow)return;
     if(live&&ev.data?.type==='cover-save'&&Number.isSafeInteger(ev.data.id))save(ev.data);
     if(ev.data?.type==='cover-dirty')modified=ev.data.dirty===true;
     if(ev.data?.type==='cover-ready'){live=true;switchView()}
   };
   window.addEventListener('message',message);
   for(const [mode,name] of [['edit','分层编辑'],['phone','手机小图'],['compare','精修对比']]){
     const b=btn(name);nav.append(b);b.setAttribute('aria-pressed',String(mode==='edit'));
     b.onclick=()=>{
       for(const tab of nav.children)tab.setAttribute('aria-pressed',String(tab===b));
       selected=mode;switchView()
     }
   }
   for(const [part,label] of [['download','离线改字'],['project','下载工程']]){
     const a=el('a','small',label);a.href=url+part;a.download='';
     a.title='下载打开时的版本。修改后请在编辑区导出或保存参数。';actions.append(a)
   }
   const leave=()=>{if(!modified||confirm('当前修改还没有保存参数。要离开分层编辑吗？'))sheet.close()};
   close.onclick=leave;sheet.oncancel=e=>{e.preventDefault();leave()};
   sheet.onclose=()=>{window.removeEventListener('message',message);sheet.remove()};
   actions.append(folder);
   bar.append(close,nav,actions);
   sheet.append(bar,area,status);
   document.body.append(sheet);sheet.showModal()
 }
 function editor({form,job,ai,video,status,submitDesign,cover,refs}){
   const workId=job.id,key='langye.cover.brief.v1.'+workId;
   const frame=$('#coverFrameBox'),adjust=form.querySelector('.cover-adjust'),output=$('#coverOutput');
   const controls=el('div','cw-controls'),automatic=btn('AI 选帧'),manual=btn('自己选一帧');
   const line=el('div','cw-top'),modes=el('div','cw-modes'),stampLabel=el('output','cw-time');
   const previous=btn('上一帧'),next=btn('下一帧'),frames=el('div','cw-steps');
   const title=form.elements.title,mode=form.elements.mode;
   const note=el('textarea','cw-description');
   note.placeholder='例如，英雄放右边，标题留在左上角。参考图只借鉴配色，保留原片的队标。';
   note.maxLength=1500;note.rows=3;note.id='cwDescription';
   const say=msg=>{status.textContent=msg};
   const mic=btn('语音输入'),dictate=el('div','cw-top'),prompt=el('label','','封面要求（选填）');
   prompt.htmlFor=note.id;
   let saved={};try{saved=JSON.parse(localStorage.getItem(key))||{}}catch{}
   if(saved.revision!==(cover()?.revision||0))saved={};
   const fromEditor=Number.isFinite(job.editorCue);
   let isManual=fromEditor||(saved.manual??false),selection=fromEditor?job.editorCue:saved.at??cover()?.at??0,voice,stepping=false,seekOnLoad=fromEditor;
   const remember=()=>{
     try{localStorage.setItem(key,JSON.stringify({revision:cover()?.revision||0,manual:isManual,at:selection,note:note.value}))}catch{}
   };
   note.value=saved.note??cover()?.coverDirection??'';
   note.oninput=remember;
   mic.id='cwMic';mic.title='说完后可编辑，再提交给 AI';
   dictate.append(prompt,mic);modes.append(automatic,manual);line.append(modes,stampLabel);
   frames.append(previous,next);
   const hint=frame.querySelector('p');
   hint.textContent='拖动或暂停选帧，发送时锁定这张主画面。';
   frame.append(frames);
   video.preload='metadata';video.playsInline=true;
   controls.append(line,frame);
   output.before(controls);
   const refsRow=form.querySelector('.cr-work-settings'),refThumbs=el('div','cw-references');
   const editBar=el('div','cw-brief');editBar.append(dictate,note);
   refsRow.after(refThumbs,editBar);
   const showRefs=()=>{
     refThumbs.replaceChildren();
     for(const entry of refs()){
       const img=el('img');img.src='/api/cover-references/'+encodeURIComponent(entry.id)+'/thumb';
       img.alt='封面参考';img.title=(entry.aspects||[]).map(a=>coverRefPicker.aspects[a]).join('、')||'AI 自选参考元素';
       refThumbs.append(img)
     }
   };
   const refObserver=new MutationObserver(showRefs);
   refObserver.observe($('#workCoverRefs'),{childList:true,subtree:true});showRefs();
   const oldMode=mode.closest('label');oldMode.hidden=true;
   adjust.querySelector('summary').textContent='标题、位置与单独调整';
   const submit=form.querySelector('[type=submit]');
   const originalStatus=el('small','cw-note','文字和语音描述只用于设计。说完可先修改，再发给 AI。');
   editBar.append(originalStatus);
   const clock=()=>{
     if(!isManual){stampLabel.textContent='由 AI 从成片挑选';return}
     if(!seekOnLoad&&(!video.paused||!video.seeking))selection=video.currentTime;
     stampLabel.textContent=(video.paused?'选中 ':'播放中 ')+stamp(selection)
   };
   const seek=at=>{
     selection=Math.max(0,Number(at)||0);
     if(video.readyState>=1){
       video.currentTime=Math.min(selection,Math.max(0,video.duration-.0005));
       seekOnLoad=false
     }else seekOnLoad=true
   };
   const toggle=(on,restore=false)=>{
     isManual=on;mode.value=on?'manual':'keep';frame.hidden=!on;output.hidden=on;
     manual.setAttribute('aria-pressed',String(on));automatic.setAttribute('aria-pressed',String(!on));
     if(!on)video.pause();
     if(on&&restore)seek(selection);
     clock();remember()
   };
   const write=()=>{if(isManual){clock();remember()}};
   automatic.onclick=()=>toggle(false);manual.onclick=()=>toggle(true,true);
   video.onloadedmetadata=()=>{if(seekOnLoad||isManual)seek(selection)};
   video.ontimeupdate=clock;video.onpause=write;video.onseeked=write;
   video.onerror=()=>{if(isManual)say('无法播放这条成片，请检查原视频。')};
   async function step(direction){
     if(stepping||video.seeking||video.readyState<1)return;
     video.pause();stepping=previous.disabled=next.disabled=true;
     try{
       const r=await post({action:'step',workId,at:video.currentTime,step:direction});
       if(form.isConnected&&isManual)seek(r.at)
     }catch(e){say(e.message)}
     finally{stepping=previous.disabled=next.disabled=false}
   }
   previous.onclick=()=>step(-1);next.onclick=()=>step(1);
   form.addEventListener('cover-display',()=>{
     saved={};showRefs();selection=cover()?.at??0;toggle(false);remember()
   });
   form.elements.variant.addEventListener('change',()=>toggle(isManual,true));
   toggle(isManual,true);
   const modal=$('#modal');
   const layers=btn('分层改字与导出','subtle cw-layers');
   layers.title='本机生成可编辑的双版副本。要按参考图或语音设计，请先发给 AI。';
   form.querySelector('.formfooter').after(layers);
   layers.onclick=async()=>{
     if(layers.disabled)return;
     const revision=cover()?.revision||0;
     try{
       video.pause();ready();write();
       const view=cover()?.variants?.[form.elements.variant.value]||cover();
       const edits={};
       if(isManual)edits.at=video.currentTime;
       if(title.value!==(view?.title||''))edits.title=title.value;
       if(form.elements.position.value)edits.position=form.elements.position.value;
       layers.disabled=true;layers.textContent='正在准备图层…';
       say('正在读取成片、排版并检查横竖封面。只生成本地副本，新参考和描述通过 AI 设计。');
       const r=await post({action:'project',workId,revision,...edits});
       if(!form.isConnected||!modal.open)return;
       if((cover()?.revision||0)!==revision)throw Error('封面已更新，请重新打开分层编辑。');
       if(!new RegExp('^/api/code-cover/'+workId+'/[a-f0-9]{32}/$').test(r.url))throw Error('没有收到有效的工程地址。');
       say('');openProject(r.url)
     }catch(err){say(err.message)}
     finally{layers.disabled=false;layers.textContent='分层改字与导出'}
   };
   const cleanup=()=>{
     voice?.cancel();refObserver.disconnect();video.pause();
     modal.removeEventListener('close',cleanup);observer.disconnect()
   };
   const observer=new MutationObserver(()=>{if(!form.isConnected)cleanup()});
   observer.observe($('#modalBody'),{childList:true});modal.addEventListener('close',cleanup);
   mic.disabled=true;
   if(typeof window.suiteCoverDictate==='function'){
     import('/cover-voice.js').then(({agentVoice})=>{
       if(!form.isConnected)return;
       voice=agentVoice(mic,note,(_url,_method,blob)=>window.suiteCoverDictate(blob),()=>form.isConnected?workId:null,say);
       const reflect=()=>{mic.textContent=mic.dataset.state==='recording'?'停止并转写':mic.dataset.state==='working'?'转写中…':'语音输入'};
       const changes=new MutationObserver(reflect);changes.observe(mic,{attributes:true,attributeFilter:['data-state']});
       modal.addEventListener('close',()=>changes.disconnect(),{once:true})
     }).catch(()=>{mic.title='语音模块加载失败，请直接输入要求。'})
   }else{
     mic.title='请在联合工作台使用本机语音输入';originalStatus.textContent='可使用系统语音输入。联合工作台内支持直接录音转写。'
   }
   function ready(){
     if(voice?.active)throw Error('请先结束录音，等转写完成后核对再发送。');
     if(isManual&&(stepping||video.readyState<2||video.seeking||video.error))throw Error('请等选中画面载入后再发送。')
   }
   function request(){
     ready();
     const route=sendModes.get();
     return {coverDirection:note.value.trim(),coverFrameMode:isManual?'manual':'auto',
       ...(['dedicated','current','copy'].includes(route)?{creatorTuning:window.creatorModels.snapshot('codex')}:{})}
   }
   ai.onclick=()=>{
     try{
       video.pause();ready();write();
       const edits={};
       if(isManual)edits.at=video.currentTime;
       if(title.value!==(cover()?.title||''))edits.title=title.value;
       if(form.elements.position.value)edits.position=form.elements.position.value;
       return submitDesign(edits)
     }catch(err){say(err.message)}
   };
   form.addEventListener('submit',ev=>{
     try{ready()}catch(error){ev.preventDefault();ev.stopImmediatePropagation();say(error.message)}
   },true);
   submit.title='只保存手动调整。使用设计描述时，请点击上方发送给 AI 的按钮。';
   return {request}
 }
 return {gallery,editor,importFilm}
})();
