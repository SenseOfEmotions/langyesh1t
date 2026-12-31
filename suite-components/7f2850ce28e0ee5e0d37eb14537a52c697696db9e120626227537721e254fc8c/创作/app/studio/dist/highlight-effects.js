'use strict';
const highlightFX=(()=>{
 const categories=['转场','通用效果','调色','文字','排版','音效'];
 const sources={library:'我的收录',reference:'参考片里的效果',selected:'已选'};
 const cueCache=new Map();
 let source='library',category='全部',search='',limit=6;
 const keyOf=(prefix,id)=>prefix+':'+id;
 const label=k=>k==='通用效果'?'画面效果':k;
 function shared(){return highlightData.items.filter(m=>m.kind==='参考'&&m.role!=='击杀秀')}
 function ref(){return highlightData.items.find(m=>m.role==='击杀秀'&&m.id===highlightDraft.reference)}
 function preference(){return highlightDraft.referenceChoices[highlightDraft.reference]??[]}
 function rows(){
   const selected=new Set(highlightDraft.picked);
   const uploads=shared().map(m=>({key:keyOf('media',m.id),name:m.name,kind:m.role==='叠层'?'通用效果':m.role,
     origin:m.fromReference?'截自 '+m.fromReference.name:m.workspace==='studio'?'创作台收录':'我的收录',refId:m.fromReference?.id,
     desc:m.name,poster:'/api/poster/'+m.id,video:'/api/clip/'+m.id,audio:m.role==='音效'}));
   const id=highlightDraft.reference, cues=cueCache.get(id)?.items||[], keep=preference();
   const measured=cues.map(c=>({key:keyOf('cue',c.id),name:c.name,kind:c.kind,origin:'参考片',refId:id,desc:c.name,
     poster:'/api/highlight-reference-poster/'+id+'/'+c.id,video:'/api/clip/'+id,begin:c.begin,end:c.end,chosen:keep==='auto'||keep.includes(c.id)}));
   return [...uploads].map(m=>({...m,chosen:selected.has(m.key)})).concat(measured);
 }
 function clean(){
   const valid=new Set([...shared().map(m=>keyOf('media',m.id))]);
   highlightDraft.picked=(Array.isArray(highlightDraft.picked)?highlightDraft.picked:[]).filter(k=>valid.has(k));
   if(!highlightDraft.referenceChoices||typeof highlightDraft.referenceChoices!=='object')highlightDraft.referenceChoices={};
 }
 function settings(){
   const selected=new Set(highlightDraft.picked),mix={};
   for(const m of shared())if(selected.has(keyOf('media',m.id)))(mix[m.role]??=[]).push(m.id);
   return {mix,
     referenceEffects:highlightDraft.reference?preference():[],highlightAuto:false};
 }
 async function loadCues(){
   const id=highlightDraft.reference;if(!id||cueCache.has(id))return;
   const state={};cueCache.set(id,state);
   try{state.items=await api('/api/highlight-reference-effects/'+id);
     const keep=highlightDraft.referenceChoices[id];
     if(Array.isArray(keep)){const valid=new Set(state.items.map(c=>c.id));highlightDraft.referenceChoices[id]=keep.filter(k=>valid.has(k));saveHighlightDraft()}
   }catch(err){state.error=err.message}
   if(page==='highlights'&&highlightDraft.reference===id)paint();
 }
 function section(){
   return '<section class="block surface-card high-effects" data-ref-drop="effects" aria-labelledby="hFxTitle"><div class="sectionhead"><div class="section-title"><span class="section-badge">03</span><h2 id="hFxTitle">转场与效果</h2></div><button class="textbtn" data-fx-upload>＋ 收录效果</button></div><div id="highFxPanel"></div></section>';
 }
 function paint(){
   const panel=$('#highFxPanel');if(!panel)return;
   if(typeof refreshHighlightEffects==='function')refreshHighlightEffects();
   const all=rows(),chosen=all.filter(m=>m.chosen),r=ref();
   const pool=all.filter(m=>source==='selected'?m.chosen:source==='reference'?r&&m.refId===r.id:m.key.startsWith('media:'));
   const q=search.trim().toLowerCase();
   const results=pool.filter(m=>(category==='全部'||m.kind===category)&&(!q||[m.name,m.desc,m.origin,m.group,m.tags].join(' ').toLowerCase().includes(q)));
   const buttons=Object.entries(sources).map(([id,title])=>'<button data-fx-source="'+id+'" aria-pressed="'+(source===id)+'">'+title+(id==='selected'?' · '+chosen.length:'')+'</button>').join('');
   const tabKinds=['全部',...categories.filter(k=>source==='library'||pool.some(m=>m.kind===k))];
   const tabs=tabKinds.map(k=>'<button data-fx-kind="'+k+'" aria-pressed="'+(category===k)+'">'+label(k)+'</button>').join('');
   let body='';
   if(source==='reference'&&!r)body='<p class="fx-empty">在上方选一条击杀秀参考，就能查看它里面的效果。</p>';
   else if(source==='reference'&&cueCache.get(r.id)?.error)body='<p class="fx-empty">参考片暂时读不出来。 <button class="textbtn" data-fx-retry>重试</button></p>';
   else if(source==='reference'&&!cueCache.get(r.id)?.items&&!pool.length)body='<p class="fx-empty" role="status">正在查看参考片的切点和画面变化…</p>';
   else if(!results.length)body='<p class="fx-empty">'+(q?'没有找到匹配的效果。':source==='selected'?'勾选的效果会显示在这里。':source==='reference'?'这段没有识别出可单独套用的效果，可以截取喜欢的片段。':'这一类暂时没有效果，可以从视频或音频收录。')+'</p>';
   else body='<div class="fx-grid">'+results.slice(0,limit).map(card).join('')+'</div>'+(limit<results.length?'<button class="fx-more" data-fx-more>再看 '+Math.min(6,results.length-limit)+' 项 <span>↓</span></button>':'');
   const refTools=source==='reference'&&r?'<div class="fx-refline"><span>'+e(r.name)+'</span><button class="textbtn" data-fx-excerpt>从这条参考截取</button></div>':'';
   panel.innerHTML='<div class="fx-sources" aria-label="效果来源">'+buttons+'</div>'+refTools+
     ((source==='reference'&&!r)?'':'<div class="fx-controls"><div class="fx-kinds" aria-label="效果分类">'+tabs+'</div><input id="hFxSearch" type="search" placeholder="搜效果" aria-label="搜索转场与效果"></div>')+
     body;
   const field=$('#hFxSearch');if(field){
     field.value=search;field.oninput=()=>{const pos=field.selectionStart;search=field.value;limit=6;paint();const next=$('#hFxSearch');next.focus();if(pos!==null)next.setSelectionRange(pos,pos)};
   }
   panel.querySelectorAll('[data-fx-thumb]').forEach(btn=>{
     const m=all.find(x=>x.key===btn.dataset.fxThumb);
     if(!m?.video||m.audio)return;
     btn.onpointerenter=ev=>{if(ev.pointerType==='touch'||matchMedia('(prefers-reduced-motion: reduce)').matches||btn.querySelector('video'))return;
       const v=document.createElement('video');v.playsInline=true;v.muted=true;btn.append(v);playRange(v,m)};
     btn.onpointerleave=()=>{const v=btn.querySelector('video');if(v){v.pause();v.removeAttribute('src');v.load();v.remove()}};
   });
 }
 function playRange(player,m){
   if(m.begin!==undefined){player.onloadedmetadata=()=>{player.currentTime=m.begin};player.ontimeupdate=()=>{if(player.currentTime>=m.end)player.currentTime=m.begin}}
   else player.loop=true;
   player.src=m.video+(m.begin!==undefined?'#t='+m.begin+','+m.end:'');player.play().catch(()=>{});
 }
 function card(m){
   const id=e(m.key),title=e(m.name),detail=m.begin!==undefined?m.begin.toFixed(1)+'–'+m.end.toFixed(1)+' 秒':e(m.origin);
   return '<article class="fx-card'+(m.chosen?' picked':'')+'"><div class="fx-image"><button type="button" data-fx-thumb="'+id+'" data-fx-preview="'+id+'" aria-label="预览 '+title+'">'+
    (m.poster?'<img loading="lazy" alt="" src="'+e(m.poster)+'">':'')+'<span aria-hidden="true">'+(m.audio?'♪':'▷')+'</span></button>'+
    '<button class="fx-check" data-fx-pick="'+id+'" aria-label="选用 '+title+'" aria-pressed="'+!!m.chosen+'">'+(m.chosen?'✓':'+')+'</button></div>'+
    '<button class="fx-caption" data-fx-pick="'+id+'" aria-pressed="'+!!m.chosen+'"><strong>'+title+'</strong><small>'+e(label(m.kind))+' · '+detail+'</small></button></article>';
 }
 function toggle(key){
   if(key.startsWith('cue:')){
     const id=highlightDraft.reference,selected=rows().filter(m=>m.key.startsWith('cue:')&&m.chosen).map(m=>m.key.slice(4)),k=key.slice(4);
     highlightDraft.referenceChoices[id]=selected.includes(k)?selected.filter(x=>x!==k):[...selected,k];
   }else {const picks=highlightDraft.picked;highlightDraft.picked=picks.includes(key)?picks.filter(k=>k!==key):[...picks,key]}
   saveHighlightDraft();paint();
 }
 function excerpt(){
   const r=ref();if(!r)return;
   modal('从击杀秀参考截取效果','<form class="form" id="hExcerpt"><video class="viewer" src="/api/clip/'+e(r.id)+'" controls playsinline></video><label>收为<select name="role">'+['转场','叠层','文字','音效'].map(k=>'<option>'+k+'</option>').join('')+'</select></label><label>名称 <small>选填</small><input name="name" maxlength="80"></label><div class="fields">'+[['begin','开始',0],['end','结束',r.seconds]].map(([k,t,v])=>'<label>'+t+'（秒）<input type="number" name="'+k+'" step=".001" min="0" max="'+r.seconds+'" value="'+v+'" required><button type="button" class="textbtn" data-at="'+k+'">取播放位置</button></label>').join('')+'</div><div class="formstatus" role="status"></div><button class="primary">收录并选用</button></form>');
   const f=$('#hExcerpt');
   for(const b of f.querySelectorAll('[data-at]'))b.onclick=()=>{f.elements[b.dataset.at].value=f.querySelector('video').currentTime.toFixed(3)};
   f.onsubmit=async ev=>{ev.preventDefault();const b=ev.submitter;b.disabled=true;
     try{const m=await api('/api/highlight-excerpt',{reference:r.id,...Object.fromEntries(new FormData(f))});highlightData.items.push(m);highlightDraft.picked.push(keyOf('media',m.id));saveHighlightDraft();close();source='reference';category='全部';paint();toast('已收录并选用「'+m.name+'」')}
     catch(err){f.querySelector('.formstatus').textContent=err.message;b.disabled=false}};
 }
 document.addEventListener('click',ev=>{
   if(ev.target.closest('[data-to-highfx]')){document.getElementById('hFxTitle')?.scrollIntoView({block:'start'});return}
   const b=ev.target.closest('.high-effects button');if(!b||page!=='highlights')return;
   const d=b.dataset;
   if(d.fxSource){source=d.fxSource;category='全部';search='';limit=6;paint();loadCues();return}
   if(d.fxKind){category=d.fxKind;limit=6;paint();return}
   if('fxMore' in d){limit+=6;paint();return}
   if('fxRetry' in d){cueCache.delete(highlightDraft.reference);loadCues();paint();return}
   if('fxExcerpt' in d){excerpt();return}
   if('fxUpload' in d){openImport();return}
   if(d.fxPick){toggle(d.fxPick);return}
   if(d.fxPreview){const m=rows().find(x=>x.key===d.fxPreview);if(!m)return;
     modal(m.name,(m.video?(m.audio?'<audio id="fxPlayer" class="sfx-audition" controls></audio>':'<video id="fxPlayer" class="viewer" controls playsinline></video>'):'')+'<div class="refinfo"><p>'+e(m.desc)+'</p><button class="small" id="fxUse">'+(m.chosen?'取消选用':'选用这个效果')+'</button></div>');
     const v=$('#fxPlayer');if(v)playRange(v,m);$('#fxUse').onclick=()=>{toggle(m.key);close()};
   }
 });
 function openImport(files=[]){return importRef('highlights',category==='通用效果'?'叠层':['转场','文字','音效'].includes(category)?category:'转场',files)}
 function mounted(){clean();paint();if(source==='reference'||source==='selected')loadCues()}
 return {section,mounted,paint,settings,clean,openImport};
})();
