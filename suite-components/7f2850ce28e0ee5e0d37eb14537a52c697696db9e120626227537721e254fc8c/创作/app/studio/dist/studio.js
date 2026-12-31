'use strict';
const $=s=>document.querySelector(s), $$=s=>Array.from(document.querySelectorAll(s));
const e=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clock=x=>Math.floor(x/60)+':'+String(Math.floor(x%60)).padStart(2,'0');
const kinds=['片头','正文动效','片尾'], pages=['studio','highlights','ae','library','profile','covers','works'];
const defaultCh=()=>[{name:'片头',type:'片头',weight:1,refs:{}},{name:'正文',type:'正文动效',weight:4,refs:{}},{name:'片尾',type:'片尾',weight:1,refs:{}}];
function newStudioDraft(){return {outputScope:'full',editMode:'auto',name:'',seconds:15,aspect:'16:9',resolution:'1080p',versions:1,script:'',personal:true,engine:'ai',media:[],refs:{},chapters:defaultCh()}}
let data={items:[],likes:[],jobs:[],roles:[]},p=newStudioDraft(),page='studio',scope=-1,role='整体风格',librole='全部',libQuery='',libFamily='全部',libSort='default',mineOnly=false,compareIds=[],last='',timer,genBusy=false,objURL='',custom=false;
try{const draft=JSON.parse(localStorage.getItem('langye.standalone.studio.1')||'null');if(draft){Object.assign(p,draft);p.editMode=draft.editMode||'manual';p.aspect=draft.aspect||'16:9';p.resolution=draft.resolution||'1080p';p.versions=Math.max(1,Math.min(3,Number(draft.versions)||1))}last=localStorage.getItem('langye.standalone.last')||''}catch{}
const persist=()=>{if(p.arrangement&&p.arrangement.draftKey!==arrangementDraftKey()){delete p.arrangement;planningNote='设置已修改，AI 智选项将在下次预览或生成时重新规划。';if($('#planReview'))$('#planReview').replaceChildren();if($('#timingMessage'))$('#timingMessage').textContent=planningNote;}localStorage.setItem('langye.standalone.studio.1',savedStudioDraft())};
const item=id=>data.items.find(x=>x.id===id);
const getRef=()=>activeSegment()?.refs||(scope<0?p.refs:p.chapters[scope].refs);
function reconcileDraft(legacy=false){
 migrateStudio(p,legacy);
 p.media=(p.media||[]).filter(id=>item(id));syncMatchedSeconds(p,data.items);
 p.bodyReferences=benchmarkIds(p).filter(id=>item(id)&&!p.media.includes(id));delete p.bodyReference;
 for(const part of [p,...allParts()]){
   part.refs??={};
   for(const [r,id] of Object.entries(part.refs)){
     if(id!=='off'&&item(id)?.role!==r)delete part.refs[r];
   }
   if(part.effectPick){
     for(const [r,id] of Object.entries(part.effectPick.refs||{}))if(item(id)?.role!==r)delete part.effectPick.refs[r];
   }
 }
}
function toast(s,ms=3500){$('#notice').textContent=s;clearTimeout(timer);timer=setTimeout(()=>$('#notice').textContent='',ms)}
document.addEventListener('error',ev=>{
 const video=ev.target;
 if(!(video instanceof HTMLVideoElement)||!video.controls||!video.error||!video.getAttribute('src')||video.error.code===1)return;
 if(video.nextElementSibling?.classList.contains('playback-help'))return;
 const box=document.createElement('div');box.className='playback-help';box.setAttribute('role','alert');
 const message=document.createElement('p');
 message.textContent=video.error.code===2?'视频读取中断，请重新打开预览。':'此浏览器未能解码视频。可用系统 Edge、Chrome 或本地播放器观看。';
 box.append(message);const url=new URL(video.src,location.href),match=url.origin===location.origin&&url.pathname.match(/^\/api\/result\/([a-f0-9]{32})$/);
 if(match)for(const [name,route] of [['用系统浏览器播放','play-external'],['打开文件位置','reveal']]){
  const b=document.createElement('button');b.type='button';b.className='small';b.textContent=name;
  b.onclick=()=>api('/api/job/'+route,{id:match[1]}).catch(err=>{message.textContent=err.message});box.append(b)
 }
 video.after(box);video.addEventListener('loadeddata',()=>box.remove(),{once:true})
},true);
const fileDropHandlers=new WeakMap();
function bindFileDrop(el,fn){if(el){el.dataset.fileDrop='';fileDropHandlers.set(el,fn)}}
function dropIntoInput(input,files){
 if(!input||!files.length)return;
 const status=input.closest('form')?.querySelector('.formstatus');
 const message=text=>{if(status)status.textContent=text;else toast(text)};
 if(input.disabled){message('文件正在处理中，请稍后再拖入。');return}
 if(!input.multiple&&files.length>1){message('这里一次使用一个文件，请拖入一份。');return}
 const accepts=input.accept.toLowerCase().split(',').map(s=>s.trim()).filter(Boolean);
 const groups={video:['mp4','mov','webm','mkv','m4v','avi'],audio:['wav','mp3','m4a','aac','flac','ogg','opus','wma','aif','aiff'],image:['jpg','jpeg','png','webp','bmp']};
 for(const file of files){
  const ext=file.name.split('.').pop().toLowerCase(),mime=file.type.toLowerCase();
  if(accepts.length&&!accepts.some(rule=>rule==='.'+ext||rule===mime||
     (rule.endsWith('/*')&&(mime.startsWith(rule.slice(0,-1))||groups[rule.split('/')[0]]?.includes(ext))))){
   message('当前入口不支持「'+file.name+'」的格式。');return
  }
 }
 const selection=new DataTransfer();for(const file of files)selection.items.add(file);
 if(status)status.textContent='';
 input.files=selection.files;input.dispatchEvent(new Event('change',{bubbles:true}));
}
const dropAreas='[data-file-drop],[data-drop-input],[data-ref-drop],[data-action="import"],[data-h="import"],[data-fx-upload],[data-material-cover],[data-cover-ref-library],[data-action="media"],[data-h="media"]';
function dropArea(ev){
 if(ev.defaultPrevented||!Array.from(ev.dataTransfer?.types||[]).includes('Files'))return null;
 return ev.target.closest?.(dropAreas);
}
let activeFileDrop=null;
function markFileDrop(zone){
 if(activeFileDrop===zone)return;
 activeFileDrop?.classList.remove('file-drag-over');activeFileDrop=zone;
 zone?.classList.add('file-drag-over');
}
document.addEventListener('dragover',ev=>{
 const zone=dropArea(ev);markFileDrop(zone);if(!zone)return;
 ev.preventDefault();ev.dataTransfer.dropEffect='copy';
});
document.addEventListener('dragleave',ev=>{
 if(activeFileDrop&&(!(ev.relatedTarget instanceof Node)||!activeFileDrop.contains(ev.relatedTarget)))markFileDrop(null);
});
document.addEventListener('dragend',()=>markFileDrop(null));
document.addEventListener('drop',ev=>{
 const zone=dropArea(ev);markFileDrop(null);if(!zone)return;
 ev.preventDefault();ev.stopPropagation();
 const files=Array.from(ev.dataTransfer.files);if(!files.length)return;
 const d=zone.dataset,handler=fileDropHandlers.get(zone);
 (async()=>{
  if(handler)return handler(files);
  if(d.dropInput)return dropIntoInput(document.getElementById(d.dropInput),files);
  if('materialCover' in d)return materialCover(d.materialCover,files);
  if('coverRefLibrary' in d)return coverRefPicker.open([],null,files);
  if(d.action==='media'||d.h==='media')return mediaDialog(d.h==='media'?'highlights':'studio',files);
  if('fxUpload' in d||d.refDrop==='effects')return highlightFX.openImport(files);
  return importRef(d.h==='import'||d.refDrop==='highlights'?'highlights':'studio','',files);
 })().catch(err=>toast(err.message));
});
async function api(url,body,opts){const r=await fetch(url,opts||(body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}));const j=await r.json();if(!r.ok)throw Error(j.error||'请求失败');return j}
function safe(fn){return (...args)=>Promise.resolve().then(()=>fn(...args)).catch(x=>toast(x.message))}
function h2(s,sub,action='',kicker=''){return '<div class="pagehead"><div>'+(kicker?'<div class="hero-kicker"><span class="kicker-dot"></span>'+e(kicker)+'</div>':'')+'<h1>'+e(s)+'</h1><p>'+e(sub)+'</p></div>'+action+'</div>'}
function modal(title,body){releaseMaterialCovers();if(objURL){URL.revokeObjectURL(objURL);objURL=''}$('#modalTitle').textContent=title;$('#modalBody').innerHTML=body;if(!$('#modal').open)$('#modal').showModal()}
function close(){releaseMaterialCovers();if($('#modal').open)$('#modal').close();$('#modalBody').innerHTML='';if(objURL)URL.revokeObjectURL(objURL);objURL=''}
$('#closeModal').onclick=close;$('#modal').addEventListener('cancel',ev=>{ev.preventDefault();close()});
function effective(roleName,idx=scope){
  const sub=idx===scope?activeSegment():null,ch=idx>=0?p.chapters[idx]:null;
  const layers=idx<0?[p]:[p,ch,...(sub?[sub]:[])];
  const decision=sub?segmentPick(sub,p.arrangement?.choices?.['c'+idx+'s'+segmentIndex]):null;
  const chosenIds=listed('mix',roleName,layers);
  const aiRef=decision?.refs?.[roleName];
  const key=chosenIds[0]||aiRef,chosen=item(key);
  if(key==='off')return {id:'off',name:roleName==='正文动效'?'关闭正文包装':'关闭'+roleName};if(chosen)return chosen;
  if(sub){const name=data.segmentOperations?.[roleName]?.[decision?.operations?.[roleName]];return name?{name}:undefined}
  if(!chosenIds.length&&layers.some(x=>x?.mix&&Object.hasOwn(x.mix,roleName)))return undefined;
  if(roleName==='音效'||roleName==='正文动效')return undefined;
  const setting=data.profiles?.find(x=>x.id===p.profileId);const counts={},likes=new Set(p.personal?(setting?.likes||data.likes):[]);for(const id of likes){const m=item(id);if(m)counts[m.family]=(counts[m.family]||0)+1}
  const fam=roleName==='整体风格'?'':effective('整体风格',idx)?.family;
  const score=m=>(fam&&m.family===fam?6:0)+(likes.has(m.id)?5:0)+Math.min(3,counts[m.family]||0);
  return data.items.filter(m=>m.role===roleName&&(!p.editMode||likes.has(m.id))&&(!m.pickToApply||likes.has(m.id))).sort((a,b)=>score(b)-score(a))[0]
}
function analyzeTraits(m){
 const t=m?.traits;if(!t||m.role==='音效')return null;
 const lvl=(v,a,b)=>v<a?1:v<b?2:3;
 const lightLv=lvl(t.light??0.3,0.24,0.48),contrastLv=lvl(t.contrast??0.35,0.28,0.5),motionLv=lvl(t.motion??0.1,0.07,0.13),satLv=lvl(t.saturation??0.3,0.24,0.46);
 const rgb=Array.isArray(t.rgb)&&t.rgb.length===3?'rgb('+t.rgb.join(',')+')':null;
 return {
  rgb,
  rows:[
   {k:'明暗',lv:lightLv,tag:['暗调','均衡','明亮'][lightLv-1],pct:Math.min(100,Math.round((t.light||0)/0.75*100))},
   {k:'反差',lv:contrastLv,tag:['柔和','立体','硬朗'][contrastLv-1],pct:Math.min(100,Math.round((t.contrast||0)/0.75*100))},
   {k:'动势',lv:motionLv,tag:['舒缓','流畅','快切'][motionLv-1],pct:Math.min(100,Math.round((t.motion||0)/0.22*100))},
   {k:'色彩',lv:satLv,tag:['克制','自然','浓郁'][satLv-1],pct:Math.min(100,Math.round((t.saturation||0)/0.65*100))}
  ]
 };
}
function traitBlocks(lv){return '<span class="dna-bars" aria-hidden="true">'+[1,2,3].map(n=>'<i'+(n<=lv?' class="on"':'')+'></i>').join('')+'</span>'}
function renderTraitsCompact(m){
 const dna=analyzeTraits(m);if(!dna)return '';
 const swatch=dna.rgb?'<span class="dna-swatch" style="background:'+dna.rgb+'" title="画面主色调"></span>':'';
 return '<div class="card-dna" title="导演从该参考提取的画面特征">'+swatch+dna.rows.slice(0,3).map(r=>'<span class="dna-item"><em>'+r.k+'</em>'+traitBlocks(r.lv)+'<small>'+r.tag+'</small></span>').join('')+'</div>';
}
function renderTraitsPanel(m){
 const dna=analyzeTraits(m);if(!dna)return '';
 const swatch=dna.rgb?'<span class="dna-color-chip"><i style="background:'+dna.rgb+'"></i>主色调</span>':'';
 return '<div class="dna-panel"><div class="dna-panel-head"><span>导演提取的画面特征</span>'+swatch+'</div><div class="dna-grid">'+dna.rows.map(r=>'<div class="dna-metric"><div class="dna-metric-top"><span>'+r.k+'</span><b>'+r.tag+'</b></div><div class="dna-meter"><span style="width:'+Math.max(14,r.pct)+'%"></span></div></div>').join('')+'</div></div>';
}
function card(m,select=false){
 const seg=activeSegment(),aiChoice=select&&seg&&segmentPick(seg,p.arrangement?.choices?.['c'+scope+'s'+segmentIndex])?.refs?.[role]===m.id&&effective(role)?.id===m.id;
 const on=select&&(chosenFor(role).includes(m.id)||aiChoice),like=data.likes.includes(m.id),pack=false;
 const action=pack?'pack':select?'pick':'view';
 const sound=m.role==='音效',playLabel=sound?'试听':'播放';
 const heading=pack?'<button class="pack-title" data-pack="'+m.id+'"><strong>'+e(m.name)+'</strong></button>':'<strong>'+e(m.name)+'</strong>';
 const meta=pack?'片头 · 38 项预设 · 音频一键组片':e(m.role)+' · '+(m.mine?'我的参考':e(m.family))+' · '+m.seconds.toFixed(1)+'s';
 const tags=pack?['38 项预设','音频一键组片','硬朗电竞']:[m.role,m.mine?'我的参考':m.family,m.seconds.toFixed(1)+'s'];
 const showcaseBtns=pack?'<button class="showcase-cta" data-pack="'+m.id+'">打开预设组片台 ↗</button><button class="showcase-secondary '+(on?'on':'')+'" data-pick="'+m.id+'">'+(on?'✓ 已选用':'＋ 加入当前作品')+'</button>':(select?'<button class="showcase-cta '+(on?'on':'')+'" data-pick="'+m.id+'">'+(on?'✓ 已选用':'＋ 选用此参考')+'</button><button class="showcase-secondary" data-view="'+m.id+'">'+(sound?'试听音效 ♪':'播放预览 ▷')+'</button>':'<button class="showcase-cta" data-view="'+m.id+'">'+(sound?'试听音效 ♪':'播放预览 ▷')+'</button>');
 return '<article class="card"><button class="thumb '+(on?'pick':'')+'" data-media="'+(sound?'audio':'video')+'" data-'+action+'="'+m.id+'" aria-label="'+e((pack?'打开 ':select?'选用 ':playLabel+' ')+m.name)+'" '+(pack?'aria-haspopup="dialog"':select?'aria-pressed="'+on+'"':'')+'><img loading="lazy" src="/api/poster/'+m.id+'" alt="">'+(select&&!pack?'<span class="select-mark">'+(on?'✓':'＋')+'</span>':'')+'<span class="thumb-play-hint" aria-hidden="true">'+(sound?'♪':'▶')+'</span><span class="live-preview-badge" aria-hidden="true"><i></i><i></i><i></i><span>预览中</span></span></button>'+(select&&pack?'<button class="pack-select '+(on?'on':'')+'" data-pick="'+m.id+'" aria-pressed="'+on+'" aria-label="'+e((on?'移除 ':'选用 ')+m.name)+'">'+(on?'✓ 已选':'＋ 选用')+'</button>':'')+'<button class="heart '+(like?'on':'')+'" aria-label="'+e((like?'取消喜欢 ':'喜欢 ')+m.name)+'" aria-pressed="'+like+'" data-like="'+m.id+'">'+(like?'♥':'♡')+'</button><div class="card-body"><span class="card-kicker">'+(pack?'精选预设包':e(m.role))+'</span><div class="caption">'+heading+'<button class="preview" aria-label="'+playLabel+' '+e(m.name)+'" data-view="'+m.id+'">'+(sound?'♪':'▷')+'</button></div><div class="meta">'+meta+'</div><div class="card-tags">'+tags.map(t=>'<span>'+e(t)+'</span>').join('')+'</div>'+renderTraitsCompact(m)+(m.preferenceSummary?.length?'<details class="hint"><summary>这条作品的做法</summary><ul>'+m.preferenceSummary.map(line=>'<li>'+e(line)+'</li>').join('')+'</ul></details>':'')+'<div class="card-showcase-actions">'+showcaseBtns+(page==='profile'&&like&&m.fromReference?.agentDigest?'<button type="button" class="showcase-secondary" data-use="'+m.id+'">用于当前作品</button>':'')+'</div></div></article>'
}
function hovers(){
 const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
 if(reduced)return;
 $$('.thumb:not([data-media="audio"])').forEach(b=>{let timeout;
 b.onpointerenter=ev=>{if(ev.pointerType==='touch')return;timeout=setTimeout(()=>{if(!b.isConnected||!b.matches(':hover'))return;const v=document.createElement('video');v.muted=true;v.loop=true;v.playsInline=true;v.src=b.dataset.previewSrc||'/api/clip/'+(b.dataset.pick||b.dataset.view||b.dataset.pack);b.append(v);v.play().then(()=>{if(b.isConnected&&b.matches(':hover'))b.classList.add('previewing')}).catch(()=>{b.classList.remove('previewing');v.remove()})},220)};
 b.onpointerleave=()=>{clearTimeout(timeout);b.classList.remove('previewing');b.querySelector('video')?.remove()}})
}
function allowed(){return scope<0?data.roles.filter(visibleRole):['整体风格',p.chapters[scope].type,'转场','文字','叠层','音效']}
function renderFeature(){
 const m=effective('整体风格'),feature=$('#feature');
 feature.hidden=!m||role!=='整体风格';
 if(feature.hidden){feature.replaceChildren();return}
 const refs=listed('mix','整体风格').map(item).filter(Boolean);
 const art=refs.length>1?'<div class="mix-frames">'+refs.map(v=>'<img src="/api/poster/'+v.id+'" alt="">').join('')+'</div>':'<img src="/api/poster/'+m.id+'" alt="">';
 feature.innerHTML=art+'<div class="fcontent"><span class="eyebrow">'+e(scope<0?'全片':p.chapters[scope].name)+' / 整体风格</span><h2>'+e(refs.length>1?refs.map(v=>v.name).join(' × '):m.name)+'</h2><button class="play" data-view="'+m.id+'"><span>▶</span>　播放'+(refs.length>1?'首个参考':'参考')+'</button></div>'

}
function bodySkillOptions(){
 if(role!=='正文动效')return '';
 const off=listed('mix',role)[0]==='off';
 return (data.packagingSkills||[]).map(skill=>{
  const selected=!off&&videoPresets.hasExample(skill.id);
  const preview='data-skill-preview="'+e(skill.id)+'"';
  return '<article class="card skill-showcase">'+
   '<button type="button" class="thumb" '+preview+' data-preview-src="'+e(skill.preview)+'" aria-label="播放'+e(skill.name)+'小样" aria-haspopup="dialog"><img src="'+e(skill.poster)+'" alt="'+e(skill.name)+'示范片" ><span class="thumb-play-hint" aria-hidden="true">▶</span><span class="live-preview-badge" aria-hidden="true"><i></i><i></i><i></i><span>预览中</span></span></button>'+
   '<div class="card-body"><span class="card-kicker">通用视频预设</span><div class="caption"><strong>'+e(skill.name)+'</strong></div>'+
   '<div class="card-tags">'+(skill.tags||[]).map(t=>'<span>'+e(t)+'</span>').join('')+'</div>'+
   '<div class="card-showcase-actions"><button type="button" class="showcase-cta" '+preview+' aria-haspopup="dialog">播放有声小样 ▷</button>'+
   '<button type="button" class="showcase-secondary'+(selected?' on':'')+'" data-body-skill="'+e(skill.id)+'" aria-pressed="'+selected+'" aria-label="选用'+e(skill.name)+' Skill">'+(selected?'✓ 已选用':'＋ 加入当前作品')+'</button></div></div></article>';
 }).join('');
}
function toggleBodySkill(button){
 const id=button.dataset.bodySkill;
 if(button.getAttribute('aria-pressed')==='true')videoPresets.removeExample(id);
 else{
  videoPresets.addExample(id);
  if(p.engine==='local'){p.engine='ai';$('#engine').value='ai';toast('已切换为 AI 编排。')}
  if(listed('mix',role)[0]==='off'){
   const part=stylePart();
   if(part.refs?.[role]==='off')delete part.refs[role];
   if(part.mix?.[role]?.[0]==='off')delete part.mix[role];
   if(listed('mix',role)[0]==='off'){part.mix??={};part.mix[role]=[]}
  }
 }
 persist();sourceInfo();updateScopes();
 const replacement=$$('#cards [data-body-skill]').find(b=>b.dataset.bodySkill===id);
 replacement?.focus({preventScroll:true});
}
function clearBodySkillAtScope(){
 if(role==='正文动效'&&(scope<0||(!activeSegment()&&p.chapters.filter(ch=>ch.type===role).length===1)))delete p.packagingSkill;
}
function renderRefs(){
 videoPresets.refresh();
 if(!allowed().includes(role))role=picksOf()[0]||'整体风格';renderFeature();styleControls();
 let eligible=allowed();$('#roles').innerHTML=eligible.map(r=>'<button class="'+(r===role?'on':'')+'" data-role="'+e(r)+'">'+e(r)+'</button>').join('');
 const slot=useTextSlots(),list=slot?chosenFor(role):null;const ref=slot?(list[0]==='off'?{name:'关闭'+textUse}:item(list[0])):effective(role);const exact=slot?ref:(getRef()[role]==='off'?ref:item(getRef()[role]));
 $('#refheading').textContent=autoEditing()?(limitedScope()?'选择'+scopeLabel()+'参考':'选择风格参考'):activeSegment()?p.chapters[scope].name+' / '+activeSegment().name+'的参考':scope<0?'全片参考':p.chapters[scope].name+'的参考';
 const opt=document.querySelector('#offref');if(opt){opt.hidden=!['正文动效','转场','文字','叠层','音效'].includes(role);opt.textContent=role==='正文动效'?'关闭正文包装':role==='转场'?'直接切镜':'关闭'+(slot?textUse:role);opt.classList.toggle('on',slot?list[0]==='off':getRef()[role]==='off')}
 const cards=data.items.filter(m=>m.role===role&&visibleText(m.textUse)&&(!useTextSlots()||!m.textUse||m.textUse==='通用文字'||m.textUse===textUse||chosenFor(role).includes(m.id))).sort((a,b)=>(+b.mine)-(+a.mine)||['画册','行动','赛场','讲解'].indexOf(a.family)-['画册','行动','赛场','讲解'].indexOf(b.family));
 const skills=bodySkillOptions(),refs=cards.map(m=>card(m,true)).join('');
 if(skills){
  $('#cards').innerHTML=skills+refs+'<button type="button" class="textbtn skill-import" data-action="import">＋ 收录正文对标</button>';
 }else{
  $('#cards').innerHTML=refs||'<div class="empty refempty"><span>暂未收录'+e(role)+(role==='音效'?'':'参考')+'</span><button class="textbtn" data-action="import">'+(role==='音效'?'＋ 收录音效':role==='正文动效'?'＋ 收录正文对标':'＋ 收录参考')+'</button></div>';
 }
 $('[data-action="clearref"]').hidden=!skills&&!cards.length&&!Object.keys(data.techniques?.[role]||{}).length;
 const reset=$('[data-action="clearref"]');reset.textContent=role==='正文动效'?(scope<0?'恢复自动设计':'清除本级选择'):'恢复自动搭配';
 const note=activeSegment()?'只影响正文的这一段。':limitedScope()?'用于本次勾选的章节。':scope<0?'未单独指定的章节沿用全片搭配。':'只影响这一章，其余章节沿用各自设置。';
 const mixed=chosenFor(role).map(item).filter(Boolean);
 $('#chapterinfo').textContent=mixed.length>1?note+' 已选 '+mixed.length+' 个'+role+'参考。':ref?note+' '+role+' · '+(exact?'已指定 '+exact.name:(activeSegment()&&p.chapters[scope].refs[role]?'沿用正文 ':scope>=0&&p.refs[role]?'沿用全片 ':activeSegment()&&segmentUsesAI(activeSegment())?'AI 智选 ':'自动搭配 ')+ref.name):note+(role==='正文动效'?' 未选参考时按口播和画面设计原创动画。':role==='整体风格'?' 成片沿用素材原色。':'');
 hovers()
}
function chapterClock(t){const full=clock(t),fraction=Math.round((t%1)*10);return fraction>0&&fraction<10?full+'.'+fraction:full}
function bindTimelineDrag(track,layout){
 const handles=track.querySelectorAll('.nle-handle');if(!handles.length)return;
 const bar=track.querySelector('.nle-track');
 const segs=Array.from(track.querySelectorAll('.nle-seg'));
 const totalFrames=layout.frames.reduce((a,b)=>a+b,0)||1;
 const fmtFixed=sec=>{const s=Math.max(0,Math.round(sec*10)/10),m=Math.floor(s/60),r=(s-m*60).toFixed(1).padStart(4,'0');return m+':'+r};
 handles.forEach(handle=>{
  const idx=Number(handle.dataset.handle);
  const startDrag=ev=>{
   if(ev.button&&ev.button!==0)return;
   ev.preventDefault();
   const L=p.chapters[idx],R=p.chapters[idx+1];if(!L||!R)return;
   let minL=24,minR=24;
   try{const bL=bounds(L,24);minL=bL.fixed!=null&&L.segments?.length?bL.fixed:bL.minimum}catch{}
   try{const bR=bounds(R,24);minR=bR.fixed!=null&&R.segments?.length?bR.fixed:bR.minimum}catch{}
   const orig=layout.frames.slice(),combined=orig[idx]+orig[idx+1];
   if(combined<=minL+minR){toast('相邻两章已达到最短时长限制');return}
   if(handle.setPointerCapture)try{handle.setPointerCapture(ev.pointerId)}catch{}
   const barRect=bar.getBoundingClientRect();
   const segWidths=segs.map(s=>s.getBoundingClientRect().width);
   const startWL=segWidths[idx],startWR=segWidths[idx+1],pairW=startWL+startWR;
   const minPxL=Math.max(44,(minL/combined)*pairW),minPxR=Math.max(44,(minR/combined)*pairW);
   const startHandleX=handle.offsetLeft+handle.offsetWidth/2;
   const startX=ev.clientX;
   segs.forEach((s,k)=>{s.style.flex='0 0 '+segWidths[k].toFixed(2)+'px';s.style.minWidth='0'});
   let curDx=0,curL=orig[idx],curR=orig[idx+1],rafId=0,dirty=false;
   const tip=document.createElement('div');
   tip.className='nle-drag-tip';
   bar.append(tip);
   handle.classList.add('dragging');
   bar.classList.add('is-dragging');
   document.body.classList.add('nle-resizing');
   const paintLive=()=>{
    rafId=0;
    const wL=startWL+curDx,wR=pairW-wL;
    segs[idx].style.flexBasis=wL.toFixed(2)+'px';
    segs[idx+1].style.flexBasis=wR.toFixed(2)+'px';
    tip.textContent=fmtFixed(curL/24)+'  /  '+fmtFixed(curR/24);
    const tipX=Math.max(66,Math.min(barRect.width-66,startHandleX+curDx));
    tip.style.transform='translate3d('+tipX.toFixed(1)+'px,0,0) translateX(-50%)';
   };
   paintLive();
   const onMove=mv=>{
    const rawDx=mv.clientX-startX;
    const clampedDx=Math.max(minPxL-startWL,Math.min(pairW-minPxR-startWL,rawDx));
    if(Math.abs(clampedDx-curDx)<0.4)return;
    curDx=clampedDx;
    const ratio=(startWL+curDx)/pairW;
    const snapSec=mv.shiftKey?1:0.5;
    let nextL=Math.round(((ratio*combined)/24)/snapSec)*snapSec*24;
    nextL=Math.round(Math.max(minL,Math.min(combined-minR,nextL)));
    curL=nextL;curR=combined-curL;dirty=true;
    if(!rafId)rafId=requestAnimationFrame(paintLive);
   };
   const finish=()=>{
    if(rafId){cancelAnimationFrame(rafId);rafId=0}
    window.removeEventListener('pointermove',onMove);
    window.removeEventListener('pointerup',finish);
    window.removeEventListener('pointercancel',finish);
    handle.classList.remove('dragging');
    bar.classList.remove('is-dragging');
    document.body.classList.remove('nle-resizing');
    tip.remove();
    if(!dirty||curL===orig[idx]){updateScopes();return}
    const nextFrames=orig.slice();nextFrames[idx]=curL;nextFrames[idx+1]=curR;
    const modeL=partMode(L),modeR=partMode(R);
    if(modeL==='manual'&&modeR==='manual'){
     L.durationSeconds=+(curL/24).toFixed(2);R.durationSeconds=+(curR/24).toFixed(2);
    }else if(modeL==='manual'){
     L.durationSeconds=+(curL/24).toFixed(2);
     if(modeR==='ai')R.durationMode='auto';
     p.chapters.forEach((ch,k)=>{if(partMode(ch)!=='manual')ch.weight=Math.max(0.1,+(nextFrames[k]/24).toFixed(3))});
    }else if(modeR==='manual'){
     R.durationSeconds=+(curR/24).toFixed(2);
     if(modeL==='ai')L.durationMode='auto';
     p.chapters.forEach((ch,k)=>{if(partMode(ch)!=='manual')ch.weight=Math.max(0.1,+(nextFrames[k]/24).toFixed(3))});
    }else{
     if(modeL==='ai')L.durationMode='auto';if(modeR==='ai')R.durationMode='auto';
     p.chapters.forEach((ch,k)=>{if(partMode(ch)!=='manual')ch.weight=Math.max(0.1,+(nextFrames[k]/24).toFixed(3))});
    }
    planningNote='';persist();updateScopes();
   };
   window.addEventListener('pointermove',onMove,{passive:true});
   window.addEventListener('pointerup',finish);
   window.addEventListener('pointercancel',finish);
  };
  handle.onpointerdown=startDrag;
  handle.onkeydown=ev=>{
   if(ev.key!=='ArrowLeft'&&ev.key!=='ArrowRight')return;
   ev.preventDefault();
   const dir=ev.key==='ArrowRight'?1:-1,step=ev.shiftKey?24:12;
   const orig=layout.frames.slice(),combined=orig[idx]+orig[idx+1];
   const L=p.chapters[idx],R=p.chapters[idx+1];
   const nextL=Math.max(24,Math.min(combined-24,orig[idx]+dir*step));
   if(nextL===orig[idx])return;
   const nextFrames=orig.slice();nextFrames[idx]=nextL;nextFrames[idx+1]=combined-nextL;
   if(partMode(L)==='manual')L.durationSeconds=+(nextL/24).toFixed(2);
   if(partMode(R)==='manual')R.durationSeconds=+((combined-nextL)/24).toFixed(2);
   p.chapters.forEach((ch,k)=>{if(partMode(ch)!=='manual')ch.weight=Math.max(0.1,+(nextFrames[k]/24).toFixed(3))});
   planningNote='';persist();updateScopes();
  };
 });
}
function updateScopes(){
 const empty=!picksOf().length;
 $('#referenceBlock').hidden=empty;$('#chapterBlock').hidden=empty||autoEditing();
 $('[data-action="previewPlan"]').disabled=empty;$('.generate').disabled=empty||genBusy;
 if(empty){scope=-1;segmentIndex=-1;$('#feature').hidden=true;return}
 if(autoEditing()){scope=-1;segmentIndex=-1;renderRefs();return}
 if(scope<0||scope>=p.chapters.length){scope=0;segmentIndex=-1;role=p.chapters[0].type}
 const layout=timeLayout();
 const track=$('#timelineTrack');
 if(track){
  const total=layout.frames.reduce((a,b)=>a+b,0)||1;
  const parts=[];
  p.chapters.forEach((c,i)=>{
   const f=layout.frames[i]||Math.max(1,Math.round(total/p.chapters.length));
   const pct=Math.max(5,Math.round((f/total)*100));
   const sec=layout.frames[i]!=null?(layout.frames[i]/24):null;
   const durStr=sec==null?'':(sec>=60?secLabel(sec):sec.toFixed(sec%1?1:0)+'s');
   parts.push('<button class="nle-seg '+(scope===i?'on':'')+'" data-scope="'+i+'" style="flex-grow:'+f+'" title="'+e(c.name)+(durStr?' · '+durStr:'')+' ('+pct+'%)"><b>'+e(c.name)+'</b><small'+(durStr&&pct>=12?'':' hidden')+'>'+durStr+'</small></button>');
   if(i<p.chapters.length-1&&layout.frames.length===p.chapters.length){
    parts.push('<div class="nle-handle" data-handle="'+i+'" role="separator" aria-orientation="vertical" tabindex="0" aria-label="拖动调整'+e(c.name)+'与'+e(p.chapters[i+1].name)+'时长" title="左右拖动自由分配时长（按住 Shift 整秒吸附）"><i></i></div>');
   }
  });
  track.innerHTML='<div class="nle-ruler"><span>0:00</span><span class="nle-tip-hint">↔ 拖动分割条自由分配时长</span><span>总片长 '+clock(p.seconds)+'</span></div><div class="nle-track">'+parts.join('')+'</div>';
 }
 $('#scope').innerHTML=p.chapters.map((c,i)=>'<button class="scope '+(scope===i?'on':'')+'" data-scope="'+i+'"><b>'+e(c.name)+'</b><small>'+(layout.ranges[i]?secLabel(layout.ranges[i][0])+' – '+secLabel(layout.ranges[i][1]):'待调整')+'</small></button>').join('');
 if(track&&layout.frames.length===p.chapters.length)bindTimelineDrag(track,layout);
 drawChapterSettings(layout);renderRefs()
}
function durationUI(){
 const choice=$('#durationSource'),mode=p.durationSource||'media',list=[15,60,180,480];
 const voice=choice.querySelector('[value=voice]');voice.hidden=picksOf().length!==1;voice.disabled=voice.hidden;voice.textContent=bodyOnly()?'跟随正文口播':'跟随'+(scopeLabel()||'章节')+'音频';
 choice.value=mode;choice.onchange=()=>chooseLengthSource(choice.value);
 $('#durkeys').innerHTML=list.map(n=>'<button data-seconds="'+n+'" class="'+(mode==='manual'&&!custom&&n===p.seconds?'on':'')+'">'+(n<60?n+'秒':n/60+'分')+'</button>').join('')+'<button data-seconds="custom" class="'+(mode==='manual'&&custom?'on':'')+'">自定</button>';
 $('.customtime').classList.toggle('show',mode==='manual'&&custom);$('#seconds').value=p.seconds;
 $('#durdisplay').textContent=secLabel(p.seconds);
 const total=selectedVideoSeconds(p,data.items),track=sectionTrack(p,data.items);
 $('#durationBasis').textContent=mode==='media'?(total?'已选视频共 '+secLabel(total):track?'当前按音频 '+secLabel(track.seconds)+'，导入视频后跟随视频。':'导入或勾选视频后自动匹配片长。'):mode==='voice'?(track?'已选音频 '+secLabel(track.seconds):'选择章节音频后匹配片长。'):'';
}
function benchmarkIds(draft){
 const ids=Array.isArray(draft.bodyReferences)?draft.bodyReferences:draft.bodyReference?[draft.bodyReference]:[];
 return [...new Set(ids)];
}
function benchmarkField(){
 const field=$('#benchmarkField');if(!field)return;
 field.hidden=p.engine==='local'||(!picksOf().includes('正文动效')&&!videoPresets.active());if(field.hidden)return;
 const picker=$('#bodyBenchmark'),upload=$('#benchmarkUpload'),status=$('#benchmarkStatus');
 const options=$('#benchmarkOptions'),chosen=$('#benchmarkChosen');
 const eligible=data.items.filter(m=>(m.kind==='素材'||(m.kind==='参考'&&m.mine&&m.role!=='音效'))&&m.seconds>0&&!p.media.includes(m.id));
 const library=new Map(eligible.map(m=>[m.id,m]));
 $('#mapLibrary').onclick=()=>showMapLibrary().catch(err=>toast(err.message));
 const ids=benchmarkIds(p);p.bodyReferences=ids.filter(id=>library.has(id));delete p.bodyReference;
 if(p.bodyReferences.length!==ids.length)persist();
 function paintSelection(){
  const keys=p.bodyReferences;
  videoPresets.refresh();
  picker.querySelector('summary').textContent=keys.length?'已选 '+keys.length+' 条':'从已有视频选择';
  chosen.replaceChildren(...keys.map(id=>{
   const title=library.get(id).name,b=document.createElement('button');b.type='button';b.className='benchmark-chip';
   b.textContent=title+' ×';b.title='移除「'+title+'」';b.setAttribute('aria-label',b.title);
   const cut=p.bodyReferenceCuts?.[id],range=document.createElement('button');range.type='button';range.className='small';range.textContent=cut?cut.start+'–'+cut.end+' 秒'+(cut.note?' · 已写要求':''):'指定片段和要求';
   range.onclick=()=>editReferenceRange(library.get(id),paintSelection);
   b.onclick=()=>{p.bodyReferences=p.bodyReferences.filter(k=>k!==id);if(p.bodyReferenceCuts)delete p.bodyReferenceCuts[id];persist();paintSelection()};
   const pair=document.createElement('span');pair.className='ref-pair';pair.append(b,range);return pair
  }));
  for(const box of options.querySelectorAll('input'))box.checked=keys.includes(box.value);
 }
 options.replaceChildren(...eligible.map(m=>{
  const label=document.createElement('label'),box=document.createElement('input');
  box.type='checkbox';box.value=m.id;label.append(box,document.createTextNode(m.name));
  box.onchange=()=>{p.bodyReferences=p.bodyReferences.filter(k=>k!==m.id);if(box.checked)p.bodyReferences.push(m.id);persist();paintSelection()};
  return label
 }));
 if(!eligible.length)options.textContent='还没有可选视频，可先导入对标片。';
 paintSelection();
 async function importBenchmarks(files){
  if(!files.length)return;
  const draft=p,formats=upload.accept.split(',');
  const errors=[];let imported=0;
  await keepUpload(draft,async()=>{
   for(const [i,file] of files.entries()){
    try{
     if(!formats.includes(file.name.slice(file.name.lastIndexOf('.')).toLowerCase()))throw Error('请选择视频文件');
     const q=new URLSearchParams({workspace:'studio',kind:'参考',role:'整体风格',name:file.name});
     const m=await uploadFile('/api/upload?'+q,file,info=>renderUploadBar(status,'导入 '+(i+1)+'/'+files.length+' · '+file.name,info));
     if(!data.items.some(old=>old.id===m.id))data.items.push(m);
     draft.bodyReferences=[...new Set([...benchmarkIds(draft),m.id])];imported++;
     if(p===draft){persist();benchmarkField()}
    }catch(err){errors.push(file.name+'：'+err.message)}
   }
  });
  status.textContent='已导入 '+imported+' 条'+(errors.length?'。'+errors.join('；'):'。');
 }
 upload.onchange=()=>{
  const files=Array.from(upload.files);upload.value='';return importBenchmarks(files);
 };
 field.ondragover=ev=>{
  if(!Array.from(ev.dataTransfer.types).includes('Files'))return;
  ev.preventDefault();ev.stopPropagation();ev.dataTransfer.dropEffect='copy';field.classList.add('drag-over');
 };
 field.ondragleave=ev=>{
  if(!field.contains(ev.relatedTarget))field.classList.remove('drag-over');
 };
 field.ondrop=ev=>{
  field.classList.remove('drag-over');
  const files=Array.from(ev.dataTransfer.files);
  if(!files.length)return;
  ev.preventDefault();ev.stopPropagation();return importBenchmarks(files);
 };
}
async function editStudioFonts(){
 const library=await api('/api/studio-fonts'),selected=library.selected;
 const titles=new Set(selected.titles),options=library.installed.map(n=>'<option>'+e(n)+'</option>').join('');
 modal('常用字体','<form class="form" id="studioFontForm"><label>标题候选<input id="fontSearch" list="fontCandidates" placeholder="输入字体名称，如南征北战"></label><datalist id="fontCandidates">'+options+'</datalist><button type="button" class="small" id="addFont">加入标题候选</button><div id="titleFonts"></div><div class="fields"><label>中文正文<select id="bodyFont">'+options+'</select></label><label>数字与英文<select id="numberFont">'+options+'</select></label></div><p class="hint">AI 从勾选的标题字体中挑选。保存后用于本片及之后的新任务。</p><div class="formstatus" role="status"></div><div class="formfooter"><button class="primary">保存常用字体</button></div></form>');
 const form=$('#studioFontForm'),search=$('#fontSearch'),status=form.querySelector('.formstatus');
 const body=$('#bodyFont'),number=$('#numberFont'),list=$('#titleFonts');
 function showTitles(){
   list.replaceChildren();
   for(const name of titles){
     const label=document.createElement('label'),box=document.createElement('input');
     box.type='checkbox';box.checked=true;box.onchange=()=>{titles.delete(name);showTitles()};
     label.className='switch';label.append(box,document.createTextNode(name));list.append(label)
   }
 }
 body.value=selected.body;number.value=selected.number;showTitles();
 function add(){
   const name=search.value.trim();
   if(!library.installed.includes(name)){status.textContent='请从本机字体列表选一个名称。';return}
   titles.add(name);search.value='';status.textContent='';showTitles()
 }
 $('#addFont').onclick=add;search.onkeydown=ev=>{if(ev.key==='Enter'){ev.preventDefault();add()}};
 form.onsubmit=async ev=>{
   ev.preventDefault();if(!titles.size){status.textContent='请至少保留一种标题字体。';return}
   const submit=form.querySelector('.primary');submit.disabled=true;
   try{p.fontChoices=await api('/api/studio-fonts',{titles:[...titles],body:body.value,number:number.value});persist();close();toast('已保存常用字体')}
   catch(err){status.textContent=err.message}finally{submit.disabled=false}
 }
}
function sourceInfo(){videoPresets.mount();benchmarkField();
 $('#bodyDirectionHint').textContent=p.engine==='local'?'快速试剪沿用手选效果。要按文字要求设计镜头，请在高级编排设置选 AI 编排。':'给剪辑 AI 的说明，不会作为口播或字幕。';const sourceButton=$('#sourceButton');if(!sourceButton.classList.contains('is-uploading'))sourceButton.textContent=p.media.length?'已选 '+p.media.length+' 份素材　＋':'拖入或选择视频、图片';
 $('#engineinfo').textContent=(p.engine==='ai'?'当前对话里的 AI 将看素材、编排并回复 MP4。':'由当前对话执行快速试剪。')+(p.media.length?'成片使用你选的素材。' :(data.items.some(m=>m.kind==='参考')?'也可使用聊天里指定的素材。':'可在网页添加素材，也可用对话里指定的素材。'));
 videoPresets.sourceLabel(sourceButton);
 const files=p.media.map(item).filter(Boolean);const available=files.reduce((n,m)=>n+m.seconds,0);
 if(files.length&&files.every(m=>m.seconds>0)&&available+.2<p.seconds)$('#engineinfo').textContent+=' 视频共 '+available.toFixed(1)+' 秒，铺满目标片长会复用镜头。'}
let lastWorksSig='',lastAsideSig='';
const previewOnly=j=>['待返修','待复看'].includes(j?.status);
function jobStatusClass(s){return s==='已完成'?'done':['待返修','待复看'].includes(s)?'waiting':['失败','已中止','待调整','待重试'].includes(s)?'fail':['待发送','发送中','等你发送','等待当前对话','待核对'].includes(s)?'waiting':'live'}
function aspectUI(){
 p.aspect=p.aspect||'16:9';p.resolution=p.resolution||'1080p';p.versions=Math.max(1,Math.min(3,Number(p.versions)||1));
 const badge=$('#aspectBadge');
 if(badge)badge.textContent=p.aspect.replace(':','∶')+' · '+p.resolution+(sendModes.recipients().length>1?' · '+sendModes.recipients().length+' 版':p.versions>1?' · ×'+p.versions+'版':'')+' ⌄';
 $$('#aspectBar [data-aspect]').forEach(b=>b.classList.toggle('on',b.dataset.aspect===p.aspect));
 $$('#aspectBar [data-resolution]').forEach(b=>b.classList.toggle('on',b.dataset.resolution===p.resolution));
 $$('#aspectBar [data-versions]').forEach(b=>b.classList.toggle('on',Number(b.dataset.versions)===p.versions));
 const versionRow=document.querySelector('#aspectBar .ver-row');if(versionRow)versionRow.style.display=sendModes.recipients().length>1?'none':'';
 sendModes.bind($('[data-action=generate]'),'剪辑成片 · '+(scopeLabel()||'请选择制作章节')+(p.versions>1?' · '+p.versions+' 版':''));
}
async function previewPlan(){
 await waitFootage(p);if(!picksOf().length)throw Error('请至少勾选一个制作章节。');
 const validity=autoEditing()?{}:timeLayout();if(validity.error)throw Error(validity.error);
 const req=studioRequest();req.name=projectOutputName();
 const plan=await api('/api/preview-plan',req);
 const warns=plan.warnings?.length?'<div class="plan-warns">'+plan.warnings.map(w=>'<p>'+e(w)+'</p>').join('')+'</div>':'';
 const chHtml=plan.chapters.map((c,i)=>{
  const refList=Object.entries(c.refs||{}).map(([r,n])=>'<span><b>'+e(r)+'</b> '+e(n)+'</span>').join('');
  const techList=(c.techniques||[]).map(t=>'<span>'+e(t)+'</span>').join('');
  const lines=(c.script||[]).length?'<p class="plan-script">字幕：'+c.script.map(e).join(' / ')+'</p>':'';
  return '<div class="plan-card"><div class="plan-card-head"><strong>'+(i+1)+'. '+e(c.name)+'</strong><span class="plan-time">'+secLabel(c.start)+' – '+secLabel(c.end)+' ('+c.seconds.toFixed(1)+'s)</span></div>'+(refList||techList?'<div class="plan-chips">'+refList+techList+'</div>':'')+(c.audio?'<p class="hint">音轨：'+e(c.audio)+'</p>':'')+lines+'</div>';
 }).join('');
 modal('分镜与成片预检','<div class="plan-modal"><div class="plan-meta"><span>'+e(plan.aspect)+' · '+plan.width+'×'+plan.height+'</span><span>'+(plan.selectedSections?.length&&plan.selectedSections.length<3?plan.selectedSections.map(k=>sectionNames[k]).join('＋')+' MP4 · '+secLabel(plan.seconds):'总片长 '+secLabel(plan.seconds))+'</span>'+(plan.bodyAudioName?'<span>口播 · '+e(plan.bodyAudioName)+'</span>':'')+'<span>'+e(plan.frameRateLabel||'')+'</span><span>'+(plan.editMode==='auto'?'自动模式':'手动模式')+'</span><span>'+(plan.mediaCount?'正片素材 '+plan.mediaCount+' 份':'参考试剪')+'</span></div>'+(req.packagingSkill?'<p class="hint">视频包装 Skill　'+e(data.packagingSkills?.find(s=>s.id===req.packagingSkill)?.name)+'</p>':'')+(req.bodyDirection?'<p class="hint">正文制作要求　'+e(req.bodyDirection)+'</p>':'')+warns+'<div class="plan-chapters">'+chHtml+'</div><div class="formfooter"><button type="button" class="small" id="planBack">返回调整</button><button type="button" class="primary" id="planRun">确认并执行 ↗</button></div></div>');
 videoPresets.preflight(req);
 const saveShots=shotEditor(plan);
 $('#planBack').onclick=()=>{if(saveShots())close()};
 sendModes.bind($('#planRun'),'执行这个分镜方案');$('#planRun').onclick=()=>{if(!saveShots())return;close();generate().catch(err=>toast(err.message))};
}
const fmtBytes=b=>b>=1048576?(b/1048576).toFixed(1)+' MB':Math.max(1,Math.round(b/1024))+' KB';
function uploadFile(url,file,onProgress){
 return new Promise((resolve,reject)=>{
  const xhr=new XMLHttpRequest();
  xhr.open('POST',url,true);
  xhr.upload.onprogress=ev=>{
   if(!onProgress)return;
   const total=ev.lengthComputable?ev.total:(file.size||1);
   const pct=Math.min(99,Math.round((ev.loaded/Math.max(1,total))*100));
   onProgress({pct,loaded:ev.loaded,total,phase:ev.loaded>=total?'processing':'uploading'});
  };
  xhr.upload.onload=()=>{if(onProgress)onProgress({pct:100,loaded:file.size||0,total:file.size||0,phase:'processing'})};
  xhr.onload=()=>{
   let j={};try{j=JSON.parse(xhr.responseText||'{}')}catch{}
   if(xhr.status>=200&&xhr.status<300)resolve(j);
   else reject(Error(j.error||'上传失败（HTTP '+xhr.status+'）'));
  };
  xhr.onerror=()=>reject(Error('上传连接中断，请检查本机服务。'));
  xhr.send(file);
 });
}
function renderUploadBar(el,label,info){
 if(!el)return;
 const tail=info.phase==='processing'?'已传完，正在生成封面与分析…':info.pct+'% · '+fmtBytes(info.loaded)+' / '+fmtBytes(info.total);
 el.innerHTML='<div class="upload-meter"><div class="upload-meter-head"><span>'+e(label)+'</span><small>'+e(tail)+'</small></div><div class="work-progress-bar"><span style="width:'+Math.max(6,info.pct)+'%"></span></div></div>';
}
function confirmModal(title,message,confirmText,onConfirm){
 modal(title,'<div class="confirm-modal"><p class="confirm-msg">'+e(message)+'</p><div class="formfooter"><button type="button" class="small" id="confirmCancel">取消</button><button type="button" class="danger-solid" id="confirmOk">'+e(confirmText||'确定删除')+'</button></div></div>');
 $('#confirmCancel').onclick=close;
 $('#confirmOk').onclick=safe(async()=>{const btn=$('#confirmOk');btn.disabled=true;try{await onConfirm();close()}finally{btn.disabled=false}});
}
function renameModal(title,initial,onSubmit){
 modal(title,'<form class="form" id="renameForm"><label>新名称<input id="renameInput" maxlength="90" required value="'+e(initial)+'"></label><div class="formfooter"><button type="button" class="small" id="renameCancel">取消</button><button class="primary">保存名称</button></div></form>');
 const inp=$('#renameInput');inp.focus();inp.select();
 $('#renameCancel').onclick=close;
 $('#renameForm').onsubmit=safe(async ev=>{ev.preventDefault();const v=inp.value.trim();if(!v)return;await onSubmit(v);close()});
}
function workThumbHTML(j,attr='data-result'){
 const cls=jobStatusClass(j.status);
 if(j.result)return '<button class="work-thumb" '+attr+'="'+j.id+'" aria-label="播放 '+e(j.name)+'"><video muted loop playsinline preload="metadata" '+(j.result.cover?'poster="/api/job-cover/'+j.id+'?v='+j.result.cover.revision+'" ':'')+'src="/api/result/'+j.id+'#t=0.5"></video><span class="work-thumb-play" aria-hidden="true">▶</span><span class="work-thumb-dur">'+clock(j.result.seconds)+'</span></button>';
 if(cls==='waiting')return '<div class="work-thumb-state" aria-hidden="true"><span>…</span><small>'+e(j.status)+'</small></div>';
 if(cls==='fail')return '<div class="work-thumb-state fail" aria-hidden="true"><span>!</span><small>未完成</small></div>';
 return '<div class="work-thumb-state live" aria-hidden="true"><i></i><small>渲染中</small></div>';
}
function bindWorkHovers(root=document){
 if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
 root.querySelectorAll('.work-thumb').forEach(btn=>{
  const v=btn.querySelector('video');if(!v)return;
  btn.onpointerenter=ev=>{if(ev.pointerType==='touch')return;v.play().then(()=>btn.classList.add('playing')).catch(()=>{})};
  btn.onpointerleave=()=>{btn.classList.remove('playing');v.pause()};
 });
}
async function importFootage(files,workspace,onProgress,onAdded){
 const high=workspace==='highlights',draft=high?highlightDraft:p;
 return keepUpload(draft,async()=>{
   for(let i=0;i<files.length;i++){
     const f=files[i],q=new URLSearchParams({workspace,kind:'素材',name:f.name});
     const finishProbe=probeDroppedVideo(draft,f,()=>mediaChanged(draft,high?highlightData:data));
     let m;
     try{m=await uploadFile('/api/upload?'+q,f,info=>onProgress?.(f,i,info))}
     finally{finishProbe();if(!m)mediaChanged(draft,high?highlightData:data)}
     const state=high?highlightData:data;
     if(!state.items.some(x=>x.id===m.id))state.items.push(m);
     if(!draft.media.includes(m.id))draft.media.push(m.id);
     mediaChanged(draft,state);onAdded?.(m);
   }
 });
}
function bindDropUpload(el,workspace='studio'){
 if(!el||el.dataset.dropBound)return;el.dataset.dropBound='1';
 bindFileDrop(el,async files=>{
   if(el.disabled){toast('素材正在导入，请稍后再拖入。');return}
   el.disabled=true;el.classList.add('is-uploading');
   try{
     await importFootage(files,workspace,(f,i,info)=>{
       el.style.setProperty('--upload-pct',info.pct+'%');const text=info.phase==='processing'?'正在读取 '+f.name+' 的信息…':'正在导入 '+f.name+' · '+info.pct+'%';
       if(el.tagName==='BUTTON')el.textContent=text;
     });
     toast('已导入 '+files.length+' 份素材');
   }finally{
     el.disabled=false;el.classList.remove('is-uploading');el.style.removeProperty('--upload-pct');
     if(workspace==='highlights'&&page==='highlights')highlightSourceInfo();
     if(workspace==='studio'&&page==='studio')sourceInfo();
   }
 });
}
function progressBox(poll=false){
 const host=$('#latest');if(!host)return;
 const j=data.jobs.find(x=>x.id===last);
 const sig=j?JSON.stringify([j.id,j.name,j.status,j.msg,j.progress,!!j.result,j.executor]):'';
 if(poll&&sig===lastAsideSig)return;lastAsideSig=sig;
 if(!j){host.innerHTML='';return}
 if(videoPresets.progress(host,j))return;
 const cls=jobStatusClass(j.status),pct=j.progress||0;
 host.innerHTML='<div class="asidejob asidejob-'+cls+'"><div class="asidejob-head"><strong>'+e(j.name)+'</strong><span class="status-pill '+cls+'">'+e(j.status)+(cls==='live'&&pct?' · '+pct+'%':'')+'</span></div>'+(cls==='live'?'<div class="work-progress-bar"><span style="width:'+Math.max(12,pct)+'%"></span></div>':'')+'<p class="progressline">'+e(j.msg)+'</p><div class="asidejob-actions">'+(j.result?'<button class="small" data-result="'+j.id+'">'+(previewOnly(j)?'看预览与审片':'播放成片 ↗')+'</button>'+coverButton(j)+'<button class="textbtn" data-reveal-job="'+j.id+'">打开位置</button>':['current-chat','dedicated-chat'].includes(j.executor)?'<button class="small" data-chat-task="'+j.id+'">对话任务</button>':'')+(cls==='live'?'<button class="textbtn danger-txt" data-cancel-job="'+j.id+'">中止</button>':cls==='fail'?'<button class="textbtn" data-retry-job="'+j.id+'">重试</button>':'')+'</div></div>';
}
function studioCoverSettings(){
 coverRefPicker.bind($('#studioCoverRefs'),()=>p.coverReferences,next=>{p.coverReferences=next;persist()});
 const toggle=$('#studioCover'),refs=$('#studioCoverRefs');toggle.checked=p.generateCover===true;refs.hidden=!toggle.checked;
 toggle.onchange=()=>{p.generateCover=toggle.checked;refs.hidden=!toggle.checked;persist()};
}
function studio(){
 $('#workspace').innerHTML='';$('#workspace').append($('#project').content.cloneNode(true));
 sectionControls();
 if(!picksOf().length){scope=-1;segmentIndex=-1;role='整体风格'}
 else if(autoEditing()){scope=-1;segmentIndex=-1;if(!role||role==='整体风格'&&!data.items.some(m=>m.role===role))role=autoRole()}
 else if(scope<0||scope>=p.chapters.length){scope=0;segmentIndex=-1;role=p.chapters[0].type}
 $$('.mode-choice button').forEach(b=>{b.classList.toggle('on',b.dataset.editmode===p.editMode);b.setAttribute('aria-pressed',String(b.dataset.editmode===p.editMode));b.onclick=()=>setEditorMode(b.dataset.editmode)});
 $('[data-action="copyhelp"]').hidden=autoEditing();
 studioCoverSettings();
 $('#title').value=p.name;$('#copy').value=visibleCopy();$('#personal').checked=p.personal;const prof=data.profiles?.find(x=>x.id===p.profileId);$('.switch span').textContent=prof?'使用风格档案 · '+prof.name:'使用我的实时偏好';$('#engine').value=p.engine;
 $('#editStudioFonts').onclick=()=>editStudioFonts().catch(err=>toast(err.message));
 $('#title').oninput=ev=>{p.name=ev.target.value;persist()};$('#copy').oninput=ev=>{writeCopy(ev.target.value);persist()};
 $('#seconds').onchange=ev=>{const n=+ev.target.value,min=Math.max(1,p.chapters.length)/24;if(!Number.isFinite(n)||n<min){toast('请为每个章节至少保留一帧');durationUI();return}manualDuration(p,Math.round(n*24)/24);if(p.chapters.length===1&&partMode(p.chapters[0])==='manual')p.chapters[0].durationSeconds=p.seconds;persist();durationUI();updateScopes();sourceInfo()};
 $('#personal').onchange=ev=>{p.personal=ev.target.checked;persist();renderRefs()};$('#engine').onchange=ev=>{p.engine=ev.target.value;if(p.engine==='local')delete p.packagingSkill;persist();sourceInfo();updateScopes()};
 custom=custom||![15,60,180,480].includes(p.seconds);aspectUI();durationUI();updateScopes();sourceInfo();bindDropUpload($('#sourceButton'),'studio');progressBox()
}
function filteredLibraryItems(){
 const q=libQuery.trim().toLowerCase();
 let items=data.items.filter(m=>m.kind==='参考'&&(librole==='全部'||m.role===librole)&&(!mineOnly||m.mine)&&(libFamily==='全部'||(m.family||'自选')===libFamily)&&(librole!=='文字'||libraryTextUse==='全部文字'||(m.textUse||'通用文字')===libraryTextUse)&&(!q||(m.name+' '+m.role+' '+(m.family||'')+' '+(m.description||'')).toLowerCase().includes(q)));
 if(libSort==='short')items.sort((a,b)=>(a.seconds||0)-(b.seconds||0));
 else if(libSort==='long')items.sort((a,b)=>(b.seconds||0)-(a.seconds||0));
 else if(libSort==='name')items.sort((a,b)=>a.name.localeCompare(b.name,'zh-CN'));
 return items;
}
function paintLibraryCards(){
 const grid=$('#libGrid'),cnt=$('#libCount');if(!grid)return;
 const items=filteredLibraryItems();
 if(cnt)cnt.textContent='共 '+items.length+' 条';
 grid.innerHTML=items.length?items.map(m=>card(m)).join(''):'<div class="empty empty-rich"><strong>没有找到匹配的参考</strong><p>'+ (librole==='音效'?'可上传音频，或截取视频中的一段声音。':'试试清空搜索词、切换分类，或收录一段新参考。')+'</p><button class="subtle accent-soft" data-action="import">'+(librole==='音效'?'＋ 收录音效':'＋ 收录参考')+'</button></div>';
 hovers();
}
function libraryPage(){
 const allRefs=data.items.filter(m=>m.kind==='参考');
 const fams=['全部',...Array.from(new Set(allRefs.map(m=>m.family||'自选').filter(Boolean)))];
 if(!fams.includes(libFamily))libFamily='全部';
 $('#workspace').innerHTML=h2('参考片库','在这里预览、收藏和选用创作台参考。击杀秀参考在专区单独管理。','<button class="subtle" data-action="maps">地图素材库</button> <button class="subtle accent-soft" data-action="import">＋ 收录参考</button>','参考镜头资产库')+'<section class="surface-card"><div class="library-searchbar"><div class="search-wrap"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><input id="libSearch" type="search" placeholder="搜索参考名称、风格或分类…" value="'+e(libQuery)+'"></div><select id="libSort" aria-label="排序方式"><option value="default"'+(libSort==='default'?' selected':'')+'>默认排序</option><option value="short"'+(libSort==='short'?' selected':'')+'>时长从短到长</option><option value="long"'+(libSort==='long'?' selected':'')+'>时长从长到短</option><option value="name"'+(libSort==='name'?' selected':'')+'>按名称排序</option></select><button class="pill '+(mineOnly?'on':'')+'" data-action="mine">只看我的参考</button><span class="count" id="libCount"></span></div><div class="librarybar"><div class="tabs">'+['全部',...data.roles].map(r=>'<button data-librole="'+r+'" class="'+(r===librole?'on':'')+'">'+r+'</button>').join('')+'</div>'+(fams.length>2?'<div class="fam-pills">'+fams.map(f=>'<button data-lib-fam="'+e(f)+'" class="'+(f===libFamily?'on':'')+'">'+e(f)+'</button>').join('')+'</div>':'')+'</div>'+(librole==='文字'?'<div class="use-row">'+['全部文字','通用文字',...data.textUses].map(k=>'<button class="'+(libraryTextUse===k?'on':'')+'" data-lib-use="'+k+'">'+k+'</button>').join('')+'</div>':'')+'<div class="cards librarygrid" id="libGrid" data-ref-drop="studio"></div></section>';
 $('#libSearch').oninput=ev=>{libQuery=ev.target.value;paintLibraryCards()};
 $('#libSort').onchange=ev=>{libSort=ev.target.value;paintLibraryCards()};
 paintLibraryCards();
 const link=document.createElement('button');link.type='button';link.className='small';
 link.dataset.page='highlights';link.textContent='击杀秀参考 ↗';
 $('#workspace .pagehead > div:last-child')?.prepend(link);
}
function profile(){
 queueMicrotask(()=>{if(page==='profile')window.motionNotes?.mount($('#workspace .page-stack'))});
 const refs=data.items.filter(m=>m.kind==='参考'),liked=refs.filter(m=>data.likes.includes(m.id)),counts={};
 for(const m of liked)counts[m.family]=(counts[m.family]||0)+1;
 $('#workspace').innerHTML=h2('我的风格偏好','点击参考片上的爱心来收藏。手选参考优先，没有手选时会参考你的收藏。','<div class="head-actions"><button class="subtle" data-action="exportProfiles">导出档案 JSON</button><button class="subtle accent-soft" data-action="saveprofile">保存当前偏好档案</button></div>','审美画像与风格档案')+'<div class="page-stack"><section class="surface-card"><div class="sectionhead"><div class="section-title"><span class="section-badge">01</span><h2>本机风格档案</h2></div><span class="count">'+data.profiles.length+' 套档案</span></div><div class="snapshots"><button class="pill '+(!p.profileId?'on':'')+'" data-prof="">实时偏好</button>'+data.profiles.map(x=>'<div class="prof-chip '+(p.profileId===x.id?'on':'')+'"><button class="prof-select" data-prof="'+x.id+'">'+e(x.name)+' <small>'+x.likes.length+' 条</small></button><button class="icon-mini" data-rename-prof="'+x.id+'" title="重命名">✎</button><button class="icon-mini danger-ic" data-del-prof="'+x.id+'" title="删除">×</button></div>').join('')+'</div><p class="hint">选择档案后，本片将沿用当时保存的镜头口味。</p><div class="pbar">'+(Object.keys(counts).length?Object.entries(counts).sort((a,b)=>b[1]-a[1]).map(([k,n])=>'<span>'+e(k)+' · '+n+'</span>').join(''):'<span>还没有收藏的参考</span>')+'</div></section><section class="surface-card"><div class="sectionhead"><div class="section-title"><span class="section-badge">02</span><h2>挑选你喜欢的画面</h2></div><span class="count">已喜欢 '+liked.length+' 个参考</span></div><div class="cards librarygrid preference-grid">'+refs.map(m=>card(m)).join('')+'</div></section></div>';hovers();
 if(!refs.length){
   $('#workspace .preference-grid').innerHTML='<div class="empty empty-rich"><strong>先收录你喜欢的参考视频</strong><p>点爱心收藏，再把不同剪法保存成独立的风格档案。</p><button class="small" data-page="library">打开参考片库</button></div>';
 }
 $('[data-action=saveprofile]').disabled=!liked.length;
 $('[data-action=exportProfiles]').disabled=!data.profiles.length;
}
function compareWorks(idA,idB){
 const a=data.jobs.find(x=>x.id===idA),b=data.jobs.find(x=>x.id===idB);
 if(!a?.result||!b?.result){toast('请选择两份已完成的作品进行对比');return}
 modal('多版本并排对比','<div class="compare-modal"><div class="compare-grid">'+[a,b].map((j,i)=>'<div class="compare-col"><div class="compare-head"><strong>'+e(j.name)+'</strong><span class="spec-chip">'+e(j.aspect||'16:9')+' · '+clock(j.result.seconds)+'</span></div><video class="viewer compare-vid" id="cmpVid'+i+'" src="/api/result/'+j.id+'" controls playsinline preload="auto"></video><div class="compare-col-actions"><button type="button" class="small" data-reveal-job="'+j.id+'">打开位置</button><a class="primary small-cta" href="/api/result/'+j.id+'?download">保存此版 MP4</a></div></div>').join('')+'</div><div class="compare-controls"><button type="button" class="primary" id="cmpToggle">同步播放</button><button type="button" class="small" id="cmpRestart">同步重头播放</button><button type="button" class="small" id="cmpMute">静音对比</button></div></div>');
 const v0=$('#cmpVid0'),v1=$('#cmpVid1'),tog=$('#cmpToggle'),mut=$('#cmpMute');
 videoPresets.linkComparison(v0,v1,mut);
 const syncPlay=()=>{const paused=v0.paused&&v1.paused;if(paused){v0.play().catch(()=>{});v1.play().catch(()=>{});tog.textContent='同步暂停'}else{v0.pause();v1.pause();tog.textContent='同步播放'}};
 tog.onclick=syncPlay;
 $('#cmpRestart').onclick=()=>{v0.currentTime=0;v1.currentTime=0;v0.play().catch(()=>{});v1.play().catch(()=>{});tog.textContent='同步暂停'};
 // Comparison audio follows the selected version.
 v0.onended=v1.onended=()=>{if(v0.paused&&v1.paused)tog.textContent='同步播放'};
}
function works(poll=false){
 compareIds=compareIds.filter(id=>data.jobs.some(x=>x.id===id&&x.result));
 const sig=JSON.stringify([data.jobs,compareIds]);
 if(poll&&sig===lastWorksSig)return;lastWorksSig=sig;
 const visible=videoPresets.filterWorks(data.jobs);
 const doneJobs=visible.filter(j=>j.result);
 const batchCounts={};for(const j of doneJobs)if(j.batchId)batchCounts[j.batchId]=(batchCounts[j.batchId]||0)+1;
 const compareHeader=doneJobs.length>=2?(compareIds.length===2?'<button class="primary small-cta" data-action="openCompare">开始并排对比 (2/2) ↗</button>':'<span class="count">已选对比 '+compareIds.length+'/2</span>'):'';
 $('#workspace').innerHTML=h2('我的作品','在这里播放成片、并排对比多版本、打开文件位置或导出 MP4 文件。','<div class="head-actions">'+compareHeader+'<button class="subtle accent-soft" data-page="studio">＋ 创作新作品</button></div>','成片导出记录')+'<section class="surface-card">'+(visible.length?'<div class="works-list">'+visible.map(j=>{const cls=jobStatusClass(j.status),pct=j.original?0:j.progress||0,picked=compareIds.includes(j.id),canBatch=j.batchId&&batchCounts[j.batchId]>=2;return '<article class="workrow workrow-'+cls+(picked?' compare-picked':'')+'">'+workThumbHTML(j,'data-result')+'<div class="info"><div class="work-top"><span class="spec-chip">'+(j.workspace==='highlights'?'击杀秀':'创作台')+'</span><strong>'+e(j.name)+'</strong><span class="status-pill '+cls+'">'+e(j.status)+(cls==='live'&&pct?' · '+pct+'%':'')+'</span>'+(j.aspect?'<span class="spec-chip">'+e(j.aspect)+' · '+e(j.resolution||'1080p')+'</span>':'')+(j.takeCount>1?'<span class="spec-chip">版本 '+j.takeIndex+'/'+j.takeCount+'</span>':'')+'</div><p class="work-time">'+new Date(j.created*1000).toLocaleString('zh-CN')+'</p>'+(cls==='live'?'<div class="work-progress-bar"><span style="width:'+Math.max(12,pct)+'%"></span></div>':'')+'<p class="progressline">'+e(j.msg)+'</p></div><div class="work-actions">'+studioChat.workLink(j)+(j.result?(canBatch?'<button class="small" data-compare-batch="'+e(j.batchId)+'">同批对比</button>':'')+(doneJobs.length>=2?'<button class="small '+(picked?'on':'')+'" data-compare-pick="'+j.id+'">'+(picked?'✓ 已选对比':'对比')+'</button>':'')+'<button class="small" data-result="'+j.id+'">'+(previewOnly(j)?'看预览与审片':'播放成片')+'</button>'+coverButton(j)+'<button class="small" data-reveal-job="'+j.id+'" title="在资源管理器中定位该 MP4">打开位置</button><a class="primary small-cta" href="/api/result/'+j.id+'?download">'+(previewOnly(j)?'保存预览':'保存 MP4')+'</a>':['current-chat','dedicated-chat'].includes(j.executor)?'<button class="small" data-chat-task="'+j.id+'">对话任务</button>':'')+(j.original&&!j.result&&!['已中止','待重试','失败'].includes(j.status)?'<button class="small" data-cancel-job="'+j.id+'">停止接收</button>':cls==='live'?'<button class="small danger-btn" data-cancel-job="'+j.id+'">中止</button>':cls==='fail'&&j.status!=='已中止'?'<button class="small" data-retry-job="'+j.id+'">重试</button>':'')+'<button class="icon-mini" data-rename-job="'+j.id+'" title="重命名">✎</button><button class="icon-mini danger-ic" data-del-job="'+j.id+'" title="删除作品">×</button></div></article>'}).join('')+'</div>':'<div class="empty empty-rich"><strong>还没有生成作品</strong><p>普通作品和击杀秀都能在这里播放、对比和保存。</p><button class="primary" data-page="studio">前往创作台 ↗</button></div>')+'</section>';
 videoPresets.workFilters();bindWorkHovers($('#workspace'));
}
function route(){page=location.hash.slice(1)||'studio';if(!pages.includes(page))page='studio';$$('[data-page]').forEach(b=>b.classList.toggle('on',b.dataset.page===page));({studio,highlights:showHighlights,ae:()=>{
 const view=$('#aeWindow').content.cloneNode(true);
 if(window.self===window.top)view.querySelector('.ae-popout').remove();
 $('#workspace').replaceChildren(view)
},library:libraryPage,profile,covers:coversPage,works})[page]();$('#workspace').setAttribute('aria-busy','false');if(page==='ae')aePolish.mount();if(page==='works')refreshJobs().catch(err=>toast(err.message));}
function view(id){
 const m=item(id);if(!m)return;const target=scope>=0&&allowed().includes(m.role)?p.chapters[scope].name:(m.preset?'片头':'全片');
 const manage=!m.preset?'<button class="small" data-rename-ref="'+id+'">重命名</button><button class="small danger-btn" data-del-ref="'+id+'">删除</button>':'';
 const preview=m.role==='音效'?'<img class="sfx-wave" src="/api/poster/'+id+'" alt="音效波形"><audio class="sfx-audition" src="/api/clip/'+id+'" controls autoplay></audio>':'<video class="viewer" src="/api/clip/'+id+'" controls autoplay playsinline loop></video>';
 modal(m.name,preview+renderTraitsPanel(m)+'<div class="refinfo"><p>'+e(m.role)+' · '+(m.preset?'整套风格':e(m.family))+' · '+m.seconds.toFixed(1)+' 秒</p><div class="refinfo-actions">'+manage+'<button class="primary" data-use="'+id+'">用于'+e(target)+'</button></div></div>'+(m.description?'<p class="hint">'+e(m.description)+'</p>':''))
}
function reviewDetails(report,title='正文审片'){
 if(!report)return '';
 const issues=report.findings||[];
 const summary=report.status==='已完成'?(report.method==='AI 画面复核'?'抽查通过':'技术检查通过'):report.status;
 const facts=report.technical||{};
 const rows=issues.map(f=>'<li><button type="button" class="small" data-review-at="'+e(f.at)+'">跳到 '+e(secLabel(f.at))+'</button> '+e(f.chapter)+' · '+e(f.verdict)+'<p>'+e(f.observation)+'</p><p>处理建议　'+e(f.fix)+'</p></li>').join('');
 return '<details class="hint"'+(issues.length?' open':'')+'><summary>'+e(title)+' · '+e(summary)+'</summary><p>'+e(report.method)+' · '+(facts.frames?e(facts.frames)+' 帧已解码':'导出异常')+
   (report.method==='AI 画面复核'?' · '+e(report.windows)+' 段实际画面':'')+'</p>'+(rows?'<ol>'+rows+'</ol>':'')+'</details>'
}
function repairControls(j,workspace){
 const report=j.result.repairReview;
 if(workspace!=='highlights'&&!j.result.chapters.some(c=>c.type==='正文动效')&&!j.result.bodyReview&&!report)return '';
 const button='<p><button type="button" class="small" data-start-repair="'+e(j.id)+'" data-workspace="'+workspace+'">返修与复验</button></p>';
 if(!report)return button;
 const proof='/api/repair-proof/'+encodeURIComponent(j.id)+'/';
 const rows=report.items.map(r=>{
   const stamp=Number.isFinite(r.at)?'<button class="small" data-review-at="'+e(r.at)+'">'+(r.matched?'新版 ':'建议复看 ')+e(secLabel(r.at))+'</button>':'新版时间待定位';
   const images=r.oldImage&&r.newImage?'<details><summary>查看改前与改后画面</summary><div class="repair-proof">'+
     [[r.oldImage,'改前'],[r.newImage,'改后']].map(([file,label])=>'<figure><figcaption>'+label+'</figcaption><a href="'+proof+encodeURIComponent(file)+'" target="_blank" rel="noopener"><img loading="lazy" src="'+proof+encodeURIComponent(file)+'" alt="'+label+'连续画面"></a></figure>').join('')+'</div></details>':'';
   return '<li><b>'+e(r.id)+' · '+e(r.verdict)+'</b>　原版 '+e(secLabel(r.oldAt))+' → '+stamp+'<p>'+e(r.issue)+'</p>'+
     (r.before?'<p>改前　'+e(r.before)+'</p>':'')+(r.after?'<p>改后　'+e(r.after)+'</p>':'')+
     (r.verdict!=='通过'?'<p>下一步　'+e(r.fix)+'</p>':'')+images+'</li>';
 }).join('');
 const history=(report.rounds||[]).map(r=>'<li>第 '+e(r.number)+' 轮 · '+(r.accepted?'采用本轮修改':'保留上一版')+
   (r.checks?' · 已核对修改区外 '+e(r.checks.protectedFrames)+' 帧和原音轨':'')+
   '<p>'+e(r.reason||Object.values(r.attempts||{}).map(a=>typeof a==='string'?a:a.reason).join('；'))+'</p></li>').join('');
 return '<details open class="hint"><summary>返修逐项复验 · '+report.items.filter(r=>r.verdict==='通过').length+' / '+report.items.length+' 项通过</summary>'+
   (report.stopReason?'<p>'+e(report.stopReason)+'</p>':'')+'<ol>'+rows+'</ol>'+
   (history?'<details><summary>自动续修记录</summary><ol>'+history+'</ol></details>':'')+'</details>'+button;
}
async function openRepair(id,workspace){
 const jobs=await api('/api/jobs?workspace='+workspace),j=jobs.find(v=>v.id===id);
 if(!j?.result)throw Error('找不到原版成片，请刷新作品列表');
 const existing=[j.result.repairReview,j.result.bodyReview,j.result.highlightReview].flatMap(r=>r?.findings||[]);
 const choices=jobs.filter(v=>v.id!==id&&v.result?.chapters&&isReturned(v.status));
 modal('返修与复验','<p>'+e(j.name)+'</p>'+
   (existing.length?'<p>沿用上次的问题</p><ol>'+existing.map(r=>'<li>'+e(secLabel(r.at??r.oldAt))+'　'+e(r.issue||r.observation)+'</li>').join('')+'</ol>':'<p>这版没有已记录的问题。请填入要复验的时间和问题。</p>')+
   '<div id="repairNotes"></div><button class="small" id="addRepairNote">＋ 补充问题</button>'+
   '<p><label>新版来源 <select id="repairSource"><option value="">让 AI 按问题返修并自动复验</option>'+choices.map(v=>'<option value="'+e(v.id)+'">'+e(v.name)+' · '+new Date(v.created*1000).toLocaleString()+'</option>').join('')+'</select></label></p>'+
   '<p><label>交给 <select id="repairMode">'+Object.entries(sendModes.names).map(([k,v])=>'<option value="'+e(k)+'">'+e(v)+'</option>').join('')+'</select></label></p>'+
   '<p class="hint">开始后自动局部修改并复验，最多 3 轮。通过的镜头锁定；无法安全修改时保留已核验版本。</p>'+
   '<div class="formfooter"><button class="primary" id="submitRepair">开始自动返修</button></div>');
 const box=$('#repairNotes');
 function addNote(){const row=document.createElement('div');row.className='repair-note';
   row.innerHTML='<label>原版秒数 <input type="number" min="0" step="any" placeholder="例如 12.4"></label><label>要改的问题 <input placeholder="例如 装备名被字幕挡住"></label><button class="small" aria-label="删除这条问题">移除</button>';
   row.querySelector('button').onclick=()=>row.remove();box.append(row);}
 $('#addRepairNote').onclick=addNote;if(!existing.length)addNote();
 $('#repairMode').value=sendModes.get();
 $('#submitRepair').onclick=safe(async ev=>{
   const notes=[...box.children].map(row=>{
     const [time,note]=row.querySelectorAll('input');
     if(!time.value.trim()||!Number.isFinite(time.valueAsNumber)||time.valueAsNumber<0||!note.value.trim())throw Error('请填写原版秒数和具体问题');
     return {at:time.valueAsNumber,observation:note.value.trim()};
   });
   if(!existing.length&&!notes.length)throw Error('请先补充一条带时间的问题');
   const button=$('#submitRepair');button.disabled=true;
   try{await studioChat.submit('repair',{workspace,workId:id,revisedId:$('#repairSource').value,notes},undefined,$('#repairMode').value);
       if($('#submitRepair')===button)close();await refreshJobs();}
   finally{button.disabled=false}
 });
}
function result(id){
 const j=data.jobs.find(x=>x.id===id);if(!j?.result)return;
 if(j.workspace==='highlights')return highlightResult(id,j);
 const assembled=j.result.engine==='spaceport-audio';
 const sectionInfo=j.result.selectedSections?.map(k=>sectionNames[k]).join('＋');
 const info=sectionInfo&&j.result.selectedSections.length<3?sectionInfo+' MP4'+(j.result.bodyAudioName?' · 口播「'+j.result.bodyAudioName+'」':''):j.result.outputScope==='body'?'独立正文 MP4':assembled?'音频一键组片 · 720p60':(j.result.engine==='creative-agent'?'持续原创':j.result.engine==='ai'?'朗夜帧 AI 导演':'本机快速试剪')+' · '+(j.result.demo?'参考片段试剪':'使用正片素材');
 let chapterStart=0;
 const direction=j.result.originalDirection;
 const cast=Object.values(j.result.localArtUsed||{});
 const concept=direction?'<details class="hint"><summary>查看本片原创构思与素材</summary>'+[['讲给观众的变化',direction.takeaway],['关键画面',direction.keyFrame],['动作与口播',direction.motion],['选材',direction.assetChoice]].filter(row=>row[1]).map(row=>'<p><b>'+e(row[0])+'</b>　'+e(row[1])+'</p>').join('')+(cast.length?'<p>实际采用的本地贴图　'+cast.map(path=>e(String(path).split(/[\\/]/).pop())).join('、')+'</p>':'')+'</details>':'';
 const shots=j.result.chapters.map(c=>{
   const offset=chapterStart;chapterStart+=c.seconds;
   let html='<div class="jobdetail"><b>'+e(c.name)+'</b>　'+clock(c.seconds)+' · '+c.shots+' 镜<br>'+Object.values(c.refs).map(e).join(' / ');
   if(c.audioName)html+='<p>本章音频 · '+e(c.audioName)+'</p>';if(c.segments)html+='<div class="segment-output">'+c.segments.map(seg=>'<div><b>'+e(seg.name)+'</b>　'+secLabel(seg.startSeconds)+'–'+secLabel(seg.startSeconds+seg.seconds)+'　'+Object.values(seg.refs).map(e).join(' / ')+'<p>'+seg.captions.map(e).join('')+'</p>'+styleReport(seg)+originalMotionReport(seg,offset+seg.startSeconds)+'</div>').join('')+'</div>';
   if(c.assembly){const a=c.assembly;html+='<details><summary>查看这次调用的预设</summary><p>'+e(a.audioName)+' · '+e(a.analysis)+'</p>'+(a.unusedTypes?.length?'<p>当前镜位容纳有限，未使用 '+a.unusedTypes.map(e).join('、')+'。</p>':'')+'<ol>'+a.shots.map(v=>'<li>'+e(v.name)+(v.title?'　'+e(v.title):'')+(v.joinId!=='cut'?' → '+e(v.join):'')+'</li>').join('')+'</ol><a class="textbtn" href="/api/opening-plan/'+id+'/'+encodeURIComponent(a.planFile)+'?download" download>保存组片方案 JSON</a></details>'}
   return html+styleReport(c)+originalMotionReport(c,offset)+'</div>'
 }).join('');
 modal(j.name,'<div class="resultsheet"><video class="viewer" src="/api/result/'+id+'" controls autoplay playsinline></video><p class="hint">'+clock(j.result.seconds)+' · '+e(info)+(j.result.packagingSkill?' · '+e(j.result.packagingSkill.name):'')+(j.result.fps?' · '+e(String(j.result.fps))+' fps':'')+(j.result.sample?' · <a href="/api/body-sample/'+e(id)+'" target="_blank" rel="noopener">代表段小样</a>'+((j.result.bodyBenchmark?.sources||[]).length?' · <a href="/compare/'+e(id)+'" target="_blank" rel="noopener">小样与对标同步看</a>':''):'')+'</p>'+(j.result.sampleReview?.playbackCheck?'<p class="hint">小样需原速确认　'+e(j.result.sampleReview.playbackCheck)+'</p>':'')+reviewDetails(j.result.bodyReview)+concept+filmCoverBlock(j)+shots+(j.result.unusedTransitions?.length?'<p class="hint">当前时长的切点不足，未用到 '+j.result.unusedTransitions.map(e).join('、')+'。</p>':'')+'<div class="formfooter">'+(assembled?'':'')+'<button class="small" data-remix="'+id+'">沿用搭配再创作</button><a class="primary" href="/api/result/'+id+'?download">'+(previewOnly(j)?'保存预览':'保存 MP4')+'</a></div></div>')
 $('#modalBody .formfooter').insertAdjacentHTML('beforebegin',repairControls(j,'studio'));
 videoPresets.showReview(j);
 bindReviewJumps();
}
function bindReviewJumps(){
 const player=$('#modalBody video.viewer');
 $('#modalBody').querySelectorAll('[data-review-at]').forEach(btn=>btn.onclick=()=>{
   const t=Number(btn.dataset.reviewAt);if(!player||!Number.isFinite(t))return;
   const seek=()=>{player.currentTime=Math.min(t,Number.isFinite(player.duration)?player.duration:t);player.play().catch(()=>{})};
   if(player.readyState)seek();else player.addEventListener('loadedmetadata',seek,{once:true});
 });

}
function chapters(){
 let draft=structuredClone(p.chapters);
 function draw(){modal('编辑章节','<div class="form"><p class="hint">这里调整章节顺序和名称。选中章节后，可以填写准确时长、绑定音频或让 AI 分配时长。</p><div id="chRows">'+draft.map((ch,i)=>'<div class="chapterrow"><input aria-label="章节名称" maxlength="40" data-chname="'+i+'" value="'+e(ch.name)+'"><select aria-label="章节类型" data-chtype="'+i+'">'+picksOf().map(t=>'<option '+(t===ch.type?'selected':'')+'>'+t+'</option>').join('')+'</select><input title="自动分配时的比例" aria-label="自动分配比例" type="number" min="0.1" step="0.1" data-weight="'+i+'" value="'+ch.weight+'"><div class="moves"><button aria-label="上移" data-up="'+i+'">↑</button><button aria-label="下移" data-down="'+i+'">↓</button><button aria-label="移除" data-remove="'+i+'">×</button></div><input class="chapterbrief" data-brief="'+i+'" aria-label="章节内容提示" placeholder="这章要讲什么？选填" maxlength="800" value="'+e(ch.brief||'')+'"></div>').join('')+'</div><div class="formfooter"><button class="small" id="addChapter">＋ 添加章节</button><button class="primary" id="saveChapters">保存章节</button></div></div>');
 $('#modalBody').oninput=ev=>{const d=ev.target.dataset;if('chname'in d)draft[+d.chname].name=ev.target.value;if('chtype'in d)draft[+d.chtype].type=ev.target.value;if('brief'in d)draft[+d.brief].brief=ev.target.value;if('weight'in d)draft[+d.weight].weight=Number(ev.target.value)};
 $('#chRows').onclick=ev=>{const d=ev.target.dataset;for(const [k,step] of [['up',-1],['down',1]])if(k in d){const i=+d[k],j=i+step;if(j>=0&&j<draft.length){[draft[i],draft[j]]=[draft[j],draft[i]];draw()}return}if('remove'in d){if(draft.length===1)return toast('请至少保留一个章节');draft.splice(+d.remove,1);draw()}};
 $('#addChapter').onclick=()=>{draft.splice(draft.at(-1)?.type==='片尾'?draft.length-1:draft.length,0,{name:'新章节',type:picksOf().includes('正文动效')?'正文动效':picksOf()[0],weight:2,refs:{}});draw()};
 $('#saveChapters').onclick=()=>{if(draft.some(c=>!c.name.trim()||!Number.isFinite(c.weight)||c.weight<=0||c.weight>10000)||draft.length>p.seconds)return toast('请检查章节名称、比例及总时长，每章至少一秒');p.chapters=draft;p.selectedSections=Object.keys(sectionNames).filter(k=>draft.some(c=>c.type===k));setScopeFlag(p);scope=0;segmentIndex=-1;persist();close();studio()}}
 draw()
}


function importRef(workspace='studio',effectRole='',dropped=[]){
 const high=workspace==='highlights';const uploadRoles=high?(effectRole?['转场','叠层','文字','音效']:['击杀秀']):page==='studio'?data.roles.filter(visibleRole):data.roles;
 const initial=high?(effectRole||'击杀秀'):(page==='library'&&librole!=='全部')?librole:role;
 modal(high?(effectRole?'收录击杀秀效果':'收录击杀秀参考'):initial==='音效'?'收录音效':'收录参考','<form class="form" id="importForm"><label><span id="refFileLabel">选择参考视频</span><input id="refFile" type="file" accept="video/*,.mkv" required></label><video hidden class="viewer" id="refVideo" controls playsinline></video><audio class="sfx-audition" id="refAudio" controls hidden></audio><div class="fields"><label>收进哪一栏<select id="refRole">'+uploadRoles.map(r=>'<option '+(r===initial?'selected':'')+'>'+r+'</option>').join('')+'</select></label><label>参考名称 <small>选填</small><input maxlength="80" id="refName" placeholder="默认用文件名"></label></div><label id="refUseLabel" hidden>文字用途<select id="refUse">'+['通用文字',...(data.textUses||[])].map(k=>'<option>'+e(k)+'</option>').join('')+'</select></label><div class="fields"><label>从第几秒开始<input id="refBegin" type="number" min="0" step=".01" value="0"><button class="textbtn" type="button" id="fromPlay">取播放位置</button></label><label>到第几秒结束<input id="refEnd" type="number" min=".24" step=".01" placeholder="默认使用整条视频"><button class="textbtn" type="button" id="toPlay">取播放位置</button></label></div><p class="hint">生成时会参考这段的用色、镜头节奏和动效，并从现有动效中搭配。</p><div class="formstatus" id="importStatus"></div><div class="formfooter"><button class="primary">保存到参考片库</button></div></form>');
 $('#refUse').value=page==='library'&&libraryTextUse!=='全部文字'?libraryTextUse:textUse;
 const fileInput=$('#refFile'),roleInput=$('#refRole'),start=$('#refBegin'),end=$('#refEnd');
 const vid=$('#refVideo'),audio=$('#refAudio'),hint=$('#importForm .hint');
 function syncFile(){
  const sound=roleInput.value==='音效',player=sound?audio:vid,file=fileInput.files[0];
  $('#refUseLabel').hidden=roleInput.value!=='文字';
  $('#refFileLabel').textContent=sound?'拖入或选择音效、带声视频':'拖入或选择参考视频';
  fileInput.accept=sound?'audio/*,video/*,.m4a,.flac,.aac,.aif,.aiff,.wma,.opus,.mkv':'video/*,.mkv';
  hint.textContent=sound?'可试听并截取需要的声音。结束时间留空会收录到音轨末尾。':roleInput.value==='正文动效'?'截取能代表这种动效的一段。选用于正文后，导演参考它的排版和运动节奏，按你的口播设计动画。':'生成时会参考这段的用色、镜头节奏和动效。';
  start.step=end.step=sound?'.001':'.01';end.min=sound?'.001':'.24';end.placeholder=sound?'默认到音轨末尾':high?'默认截取 8 秒':'默认使用整条视频';
  start.value='0';end.value='';
  for(const el of [vid,audio]){el.pause();el.onloadedmetadata=null;el.removeAttribute('src');el.load();el.hidden=true}
  if(objURL){URL.revokeObjectURL(objURL);objURL=''}
  if(file){objURL=URL.createObjectURL(file);player.hidden=false;player.onloadedmetadata=()=>{if(!sound&&!end.value&&Number.isFinite(player.duration))end.value=Math.floor(100*(high?Math.min(8,player.duration):player.duration))/100};player.src=objURL}
  $('#fromPlay').onclick=()=>start.value=player.currentTime.toFixed(sound?3:2);
  $('#toPlay').onclick=()=>end.value=player.currentTime.toFixed(sound?3:2)
 }
 fileInput.onchange=roleInput.onchange=syncFile;syncFile();
 $('#importForm').dataset.dropInput='refFile';
 if(dropped.length){
  if(uploadRoles.includes('音效')&&dropped.length===1&&/\.(wav|mp3|m4a|aac|flac|ogg|opus|wma|aiff?)$/i.test(dropped[0].name)){roleInput.value='音效';syncFile()}
  dropIntoInput(fileInput,dropped);
 }
 $('#importForm').onsubmit=async ev=>{ev.preventDefault();const f=$('#refFile').files[0];if(!f)return;const roleName=$('#refRole').value,btn=ev.submitter,status=$('#importStatus');
 const chosenUse=$('#refUse').value||'通用文字';const q=new URLSearchParams({workspace,name:f.name,kind:'参考',role:roleName,textUse:chosenUse,title:$('#refName').value,begin:$('#refBegin').value,end:$('#refEnd').value});
 btn.disabled=true;renderUploadBar(status,'正在上传 '+f.name,{pct:6,loaded:0,total:f.size||1,phase:'uploading'});
 try{const m=await uploadFile('/api/upload?'+q,f,info=>renderUploadBar(status,'正在上传 '+f.name,info));if(high){highlightData.items.push(m);if(effectRole)highlightDraft.picked.push('media:'+m.id);else highlightDraft.reference=m.id;saveHighlightDraft();if($('#modal').open)close();if(page==='highlights')drawHighlights();toast('已收录并选用「'+m.name+'」');return}data.items.push(m);if($('#modal').open)close();if(page==='library'){librole=m.role;libraryPage()}else if(page==='studio'&&useForTarget(m)){if(m.role==='文字')textUse=chosenUse;addReference(m,true)}else route();toast('已收录「'+m.name+'」')}catch(err){status.textContent=err.message;btn.disabled=false}}
}
function mediaDialog(workspace='studio',dropped=[]){
 const high=workspace==='highlights',state=high?highlightData:data,draft=high?highlightDraft:p;
 const save=()=>mediaChanged(draft,state);
 const changed=high?()=>{if(page==='highlights')highlightSourceInfo()}:()=>{if(page==='studio')sourceInfo()};
 modal(high?'击杀秀素材':'正片素材','<div class="form"><p class="hint">勾选这条片可使用的视频和图片。参考样片在参考库中单独管理。</p><div id="mediaList"></div><label class="drop">拖入或选择本机文件<input type="file" multiple accept="image/*,video/*,.mkv" id="sourceFiles"></label><div class="formstatus" id="uploadStatus"></div><div class="formfooter"><button class="primary" id="mediaDone">完成</button></div></div>');
 const list=$('#mediaList'),status=$('#uploadStatus');
 let editingId='',deletingId='';
 function paint(){
  const excluded=high?[]:benchmarkIds(draft);
  const rows=state.items.filter(m=>m.kind==='素材'&&!excluded.includes(m.id));
  list.innerHTML=rows.length?rows.map(m=>{
   if(editingId===m.id)return '<div class="mediaitem media-inline-edit"><img alt="" src="/api/poster/'+m.id+'"><input class="inline-rename-input" data-rename-input="'+m.id+'" maxlength="100" value="'+e(m.name)+'"><div class="media-ops"><button type="button" class="small" data-media-save="'+m.id+'">保存</button><button type="button" class="small" data-media-cancel>取消</button></div></div>';
   if(deletingId===m.id)return '<div class="mediaitem media-confirm"><img alt="" src="/api/poster/'+m.id+'"><span>确认移除「'+e(m.name)+'」？</span><div class="media-ops"><button type="button" class="small danger-btn" data-media-del-ok="'+m.id+'">确认移除</button><button type="button" class="small" data-media-cancel>取消</button></div></div>';
   return '<div class="mediaitem"><label class="media-pick"><input type="checkbox" data-m="'+m.id+'" '+(draft.media.includes(m.id)?'checked':'')+'><img alt="" src="/api/poster/'+m.id+'"><span>'+e(m.name)+(m.seconds?' · '+secLabel(m.seconds):'')+'</span></label><div class="media-ops"><button type="button" class="icon-mini" data-media-rename="'+m.id+'" title="重命名">✎</button><button type="button" class="icon-mini danger-ic" data-media-del="'+m.id+'" title="删除">×</button></div></div>';
  }).join(''):'<p class="hint">还没有导入本机素材。</p>';
  if(editingId){const inp=list.querySelector('[data-rename-input]');if(inp){inp.focus();inp.select()}}
 }
 paint();list.onchange=ev=>{const id=ev.target.dataset.m;if(!id)return;draft.media=draft.media.filter(x=>x!==id);if(ev.target.checked)draft.media.push(id);save();changed()};
 list.onkeydown=ev=>{
  const inp=ev.target.closest('[data-rename-input]');if(!inp)return;
  if(ev.key==='Enter'){ev.preventDefault();list.querySelector('[data-media-save]')?.click()}
  if(ev.key==='Escape'){ev.preventDefault();ev.stopPropagation();editingId='';paint()}
 };
 list.onclick=safe(async ev=>{
  const b=ev.target.closest('button');if(!b)return;const d=b.dataset;
  if('mediaCancel'in d){editingId='';deletingId='';paint();return}
  if('mediaRename'in d){editingId=d.mediaRename;deletingId='';paint();return}
  if('mediaSave'in d){
   const id=d.mediaSave,m=state.items.find(x=>x.id===id),inp=list.querySelector('[data-rename-input="'+id+'"]');
   const next=inp?.value.trim();if(!m||!next)return;
   b.disabled=true;const upd=await api('/api/media/rename',{id,name:next});m.name=upd.name;editingId='';paint();changed();toast('已重命名为「'+upd.name+'」');return;
  }
  if('mediaDel'in d){deletingId=d.mediaDel;editingId='';paint();return}
  if('mediaDelOk'in d){
   const id=d.mediaDelOk;b.disabled=true;await api('/api/media/delete',{id});
   state.items=state.items.filter(x=>x.id!==id);draft.media=draft.media.filter(x=>x!==id);deletingId='';save();paint();changed();toast('已移除素材');
  }
 });
 const importFiles=async files=>{
   if(!files.length)return;const input=$('#sourceFiles');if(!input)return;input.disabled=true;
   try{
     await importFootage(files,workspace,(f,i,info)=>renderUploadBar(status,'正在导入 '+f.name,info),()=>{if(list.isConnected){paint();changed()}});
     status.textContent='已导入 '+files.length+' 份素材并加入本片。';
   }catch(err){status.textContent=err.message}finally{input.disabled=false;input.value=''}
 };
 const fileInput=$('#sourceFiles');
 fileInput.onchange=()=>importFiles(Array.from(fileInput.files||[]));
 bindFileDrop(fileInput.closest('.form'),files=>{
  if(fileInput.disabled){toast('素材正在导入，请稍后再拖入。');return}
  return importFiles(files)
 });
 if(dropped.length)importFiles(dropped);
 $('#mediaDone').onclick=()=>{close();changed()}
}
async function generate(){
 if(genBusy)return;genBusy=true;const b=$('.generate');b.disabled=true;videoPresets.working(b,true);
 try{
   await waitFootage(p);if(!picksOf().length)throw Error('请至少勾选一个制作章节。');
   const validity=autoEditing()?{}:timeLayout();if(validity.error)throw Error(validity.error);
   const count=sendModes.recipients().length===1?Math.max(1,Math.min(3,Number(p.versions)||1)):1;
   const baseName=projectOutputName();
   const batchId=count>1?'B-'+Date.now().toString(36):'',draft=studioRequest();
   for(let i=0;i<p.chapters.length;i++)for(let j=0;j<(p.chapters[i].segments||[]).length;j++){
     if(effectRequests.has(p.chapters[i].segments[j])){const seg=draft.chapters[i].segments[j];delete seg.effectPick;seg.effectMode='ai'}
   }
   videoPresets.ensureReady(draft);
   const requests=[];
   for(let t=0;t<count;t++){
     const req=structuredClone(draft);
     req.name=count>1?baseName+' · 版本 '+(t+1)+'/'+count:baseName;
     if(count>1){req.batchId=batchId;req.takeIndex=t+1;req.takeCount=count;req.takeVariant=t+1}
     requests.push(req);
   }
   const busy=draft.creative?.enabled?b.querySelector('.gen-label span'):null;
   const label=busy?.textContent;
   if(busy)busy.textContent='正在准备画面与原声…';
   try{await studioChat.submitFilms(requests)}
   finally{if(busy&&busy.textContent==='正在准备画面与原声…')busy.textContent=label}

 }finally{genBusy=false;videoPresets.working(b,false);b.disabled=false;if(page==='studio'&&$('.generate'))$('.generate').disabled=!picksOf().length}
}
async function refreshJobs(){if(page==='covers'){if(!$('#modal').open)await coversPage(true);return}if(page==='highlights'){await refreshHighlightJobs();return}const showAll=page==='works';
 const list=await videoPresets.jobs(showAll);
 if(showAll!==(page==='works'))return;
 data.jobs=list;if(page==='works'&&!$('#modal').open)works(true);if(page==='studio')progressBox(true)}
document.addEventListener('click',safe(async ev=>{
 const b=ev.target.closest('button');if(!b)return;const d=b.dataset;
 if('page'in d){if(page===d.page)route();else location.hash=d.page;return}
 if('skillPreview'in d){
  const skill=data.packagingSkills?.find(s=>s.id===d.skillPreview);if(!skill)return;
  modal(skill.name+' · 有声示范','<video class="viewer" controls autoplay playsinline poster="'+e(skill.poster)+'" src="'+e(skill.preview)+'" aria-label="播放有声小样"></video>');return
 }
 if('bodySkill'in d){toggleBodySkill(b);return}
 if('role'in d){role=d.role;renderRefs();return}
 if('scope'in d){segmentIndex=-1;scope=Number(d.scope);if(scope>=0)role=p.chapters[scope].type;else role='整体风格';updateScopes();return}
 if('pick'in d){const m=item(d.pick);if(m&&useForTarget(m))addReference(m);return}
 if('view'in d){view(d.view);return}
 if('chatTask'in d){await studioChat.inspect(d.chatTask);return}
 if('result'in d){result(d.result);return}
 if('startRepair'in d){await openRepair(d.startRepair,d.workspace);return}
 if('remix'in d){const mix=await api('/api/recipe/'+d.remix);localStorage.setItem('langye.standalone.previous',savedStudioDraft());p={editMode:'manual',...mix,profileId:mix.profileId||'',name:mix.name+' · 变奏'};reconcileDraft();if(p.arrangement)p.arrangement.draftKey=arrangementDraftKey();persist();role='整体风格';scope=-1;custom=false;close();if(page!=='studio')location.hash='studio';else studio();toast('已载入这条片的搭配。');const undo=document.createElement('button');undo.textContent='撤回';undo.className='textbtn';undo.onclick=()=>{const prev=localStorage.getItem('langye.standalone.previous');if(prev){p=JSON.parse(prev);reconcileDraft();persist();scope=-1;segmentIndex=-1;role='整体风格';custom=false;studio();toast('已恢复原来的草稿')}};$('#notice').append(undo);return}
 if('like'in d){b.disabled=true;try{data.likes=await api('/api/like',{id:d.like,on:!data.likes.includes(d.like)});if(page==='studio')renderRefs();else if(page==='profile')profile();else libraryPage()}finally{b.disabled=false}return}
 if('use'in d){const m=item(d.use);if(!useForTarget(m))return;updateStyleList('mix',m.role,m.id,true);persist();close();if(page!=='studio')location.hash='studio';else updateScopes();toast('已选用「'+m.name+'」');return}
 if('prof'in d){const pr=data.profiles.find(x=>x.id===d.prof);if(pr?.recipe)applyStyle(pr);p.profileId=d.prof;p.personal=true;persist();profile();toast('本片已采用'+(d.prof?'所选风格档案':'实时偏好'));return}
 if('libUse'in d){libraryTextUse=d.libUse;libraryPage();return}
 if('librole'in d){librole=d.librole;libraryPage();return}
 if('libFam'in d){libFamily=d.libFam;libraryPage();return}
 if('aspect'in d){p.aspect=d.aspect;persist();aspectUI();return}
 if('resolution'in d){p.resolution=d.resolution;persist();aspectUI();return}
 if('versions'in d){p.versions=Math.max(1,Math.min(3,Number(d.versions)||1));persist();aspectUI();return}
 if('compareBatch'in d){const takes=data.jobs.filter(x=>x.batchId===d.compareBatch&&x.result);if(takes.length>=2)compareWorks(takes[0].id,takes[1].id);return}
 if('comparePick'in d){const id=d.comparePick;if(compareIds.includes(id))compareIds=compareIds.filter(x=>x!==id);else{compareIds=[...compareIds.slice(-1),id];if(compareIds.length===2){works();compareWorks(compareIds[0],compareIds[1]);return}}works();return}
 if('renameRef'in d){const m=item(d.renameRef);if(!m)return;renameModal('重命名参考',m.name,async name=>{const upd=await api('/api/media/rename',{id:m.id,name});m.name=upd.name;route();toast('已重命名为「'+upd.name+'」')});return}
 if('delRef'in d){const m=item(d.delRef);if(!m)return;confirmModal('删除参考','确定删除参考「'+m.name+'」吗？删除后将从参考片库与当前草稿中移除。','确定删除',async()=>{await api('/api/media/delete',{id:m.id});data.items=data.items.filter(x=>x.id!==m.id);data.likes=data.likes.filter(x=>x!==m.id);reconcileDraft();persist();route();toast('已删除参考')});return}
 if('renameProf'in d){const pr=data.profiles.find(x=>x.id===d.renameProf);if(!pr)return;renameModal('重命名风格档案',pr.name,async name=>{data.profiles=await api('/api/profile/rename',{id:pr.id,name});profile();toast('档案已重命名')});return}
 if('delProf'in d){const pr=data.profiles.find(x=>x.id===d.delProf);if(!pr)return;confirmModal('删除风格档案','确定删除风格档案「'+pr.name+'」吗？此操作不可撤销。','确定删除',async()=>{data.profiles=await api('/api/profile/delete',{id:pr.id});if(p.profileId===pr.id){p.profileId='';persist()}profile();toast('已删除风格档案')});return}
 if('renameJob'in d){const list=page==='highlights'?highlightData.jobs:data.jobs,j=list.find(x=>x.id===d.renameJob);if(!j)return;renameModal('重命名作品',j.name,async name=>{await api('/api/job/rename',{id:j.id,name});lastWorksSig='';lastAsideSig='';await refreshJobs();if(page==='works')works();toast('作品已重命名')});return}
 if('delJob'in d){const list=page==='highlights'?highlightData.jobs:data.jobs,j=list.find(x=>x.id===d.delJob);if(!j)return;confirmModal('删除作品','确定删除作品「'+j.name+'」并清理本地导出的 MP4 和封面 JPG 吗？','删除并清理',async()=>{await api('/api/job/delete',{id:j.id});if(last===j.id)last='';lastWorksSig='';lastAsideSig='';await refreshJobs();if(page==='works')works();toast('作品已删除')});return}
 if('revealJob'in d){const r=await api('/api/job/reveal',{id:d.revealJob});toast('已打开文件位置：'+r.path);return}
 if('cancelJob'in d&&b.textContent==='停止接收'){
   confirmModal('停止接收这次作品','停止接收会阻止后续回传。若助手仍在制作，请在对应聊天中停止运行。','停止接收',async()=>{
     await api('/api/job/cancel',{id:d.cancelJob});lastWorksSig='';lastAsideSig='';await refreshJobs();
   });return
 }
 if('cancelJob'in d){await api('/api/job/cancel',{id:d.cancelJob});lastWorksSig='';lastAsideSig='';await refreshJobs();if(page==='works')works();toast('已中止任务');return}
 if('retryJob'in d){b.disabled=true;try{const res=await api('/api/job/retry',{id:d.retryJob});if(res.mode==='chat'){const task=await api('/api/chat-tasks/'+d.retryJob);if(sendModes.independent(task.mode)&&['not_sent','paused'].includes(task.delivery)){const next=await studioChat.dispatch(task);studioChat.announce(next.note,next.id,next);studioChat.watch(next)}else await studioChat.submit(res.action||'video',res.request,undefined,res.request.dispatchMode||'current')}else{last=res.id;localStorage.setItem('langye.standalone.last',last);lastWorksSig='';lastAsideSig='';await refreshJobs();if(page==='works')works();toast('已重新加入渲染队列')}}finally{b.disabled=false}return}
 if('seconds'in d){custom=d.seconds==='custom';manualDuration(p,custom?p.seconds:Number(d.seconds));if(!custom&&p.chapters.length===1&&partMode(p.chapters[0])==='manual')p.chapters[0].durationSeconds=p.seconds;persist();durationUI();updateScopes();sourceInfo();if(custom)$('#seconds').focus();return}
 if(!d.action)return;
 switch(d.action){case'toggleAspect':{const bar=$('#aspectBar'),btn=$('#aspectBadge');if(bar){bar.hidden=!bar.hidden;if(btn)btn.setAttribute('aria-expanded',String(!bar.hidden))}break}
 case'maps':await showMapLibrary();break;
 case'previewPlan':await previewPlan();break;
 case'openCompare':if(compareIds.length===2)compareWorks(compareIds[0],compareIds[1]);break;
 case'exportProfiles':{const blob=new Blob([JSON.stringify({exportedAt:new Date().toISOString(),profiles:data.profiles},null,2)],{type:'application/json'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='langye-style-profiles.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1500);toast('已导出风格档案 JSON');break}
 case'copyhelp':{const names=p.chapters.slice(0,3).map(c=>c.name);modal('按章节使用文案','<p class="hint">整段贴入时，会自动分配。要把某段话留在指定章节，把章节名单独写一行，并用方括号括起来。</p><pre class="copyexample">'+names.map((n,i)=>e('['+n+']')+'\n'+e(['第一句，从这里开始。','讲清这一章的内容。','留下一句收尾。'][i])).join('\n\n')+'</pre>');break}
 case'saveprofile':{
 if(!data.likes.length){toast('先在参考片库点击爱心收藏一条视频。');break}
 modal('保存风格档案','<form id="saveProfile" class="form"><label>档案名称<input id="profileName" maxlength="50" required placeholder="例如：我的电竞开场"></label><div class="formfooter"><button class="primary">保存并用于本片</button></div></form>');
 $('#saveProfile').onsubmit=safe(async ev=>{ev.preventDefault();data.profiles=await api('/api/profile',{name:$('#profileName').value});p.profileId=data.profiles[0].id;p.personal=true;persist();close();profile();toast('风格档案已保存')});break}
 case'plan':await suggestArrangement(true);break;case'media':mediaDialog();break;case'import':importRef();break;case'chapters':chapters();break;case'mine':mineOnly=!mineOnly;libraryPage();break;case'offref':{clearBodySkillAtScope();const t=stylePart();if(useTextSlots()){t.textStyles??={};t.textStyles[textUse]=['off'];if(t.textTechniques)delete t.textTechniques[textUse]}else{t.refs[role]='off';t.mix??={};t.mix[role]=['off'];if(t.techniques)delete t.techniques[role]}persist();updateScopes();break}case'clearref':clearBodySkillAtScope();resetStyleRole();break;case'mixProfiles':styleProfiles();break;case'generate':await generate();break}
}));
let pollTimer=null;
function tickPoll(){
 if(document.hidden)return;
 refreshJobs().catch(()=>{});
 if(typeof studioChat!=='undefined')studioChat.recover().catch(()=>{});
}
function syncPolling(){
 clearInterval(pollTimer);pollTimer=null;
 if(!document.hidden){
  tickPoll();
  pollTimer=setInterval(tickPoll,3000);
 }
}
document.addEventListener('visibilitychange',syncPolling);
window.addEventListener('hashchange',()=>{close();route();scrollTo(0,0)});
function revealBodySkill(){
 if(!picksOf().includes('正文动效'))return;
 if(!autoEditing()&&p.chapters[scope]?.type!=='正文动效'){scope=p.chapters.findIndex(ch=>ch.type==='正文动效');segmentIndex=-1}
 role='正文动效';updateScopes();const button=$('#cards [data-body-skill]');button?.closest('.skill-showcase')?.scrollIntoView({block:'center'});button?.focus({preventScroll:true})
}
async function init(){try{data=await api('/api/state');reconcileDraft(true);persist();route();syncPolling();if(page==='studio'&&new URLSearchParams(location.search).has('chooseSkill')){revealBodySkill()}if(new URLSearchParams(location.search).has('maps')){const url=new URL(location.href);url.searchParams.delete('maps');history.replaceState(null,'',url);await showMapLibrary()}}catch(err){
 const host=$('#workspace');host.textContent='工作区载入失败。'+err.message+' ';
 const retry=document.createElement('button');retry.type='button';retry.className='small';retry.textContent='重新载入';
 retry.onclick=()=>{retry.disabled=true;window.suiteStudioReady=init()};host.append(retry)
}}
window.suiteStudioReady=init();
