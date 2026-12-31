'use strict';
let textUse='通用文字',libraryTextUse='全部文字',lastManualScope=0,lastManualSegment=-1;
const autoEditing=()=>p.editMode==='auto';
function stylePart(){return scope<0?p:(activeSegment()||p.chapters[scope])}
function styleLayers(){return scope<0?[p]:[p,p.chapters[scope],...(activeSegment()?[activeSegment()]:[])]}
function listed(field,key,parts=styleLayers()){
 let values=[];for(const part of parts){
  if(field==='mix'&&part.refs?.[key])values=[part.refs[key]];
  if(part[field]&&key in part[field])values=part[field][key];
 }
 return Array.isArray(values)?values:[]
}
function useTextSlots(){return role==='文字'&&textUse!=='通用文字'}
function chosenFor(r){return r==='文字'&&useTextSlots()?listed('textStyles',textUse):listed('mix',r)}
function updateStyleList(field,key,value,enabled,part=stylePart()){
 const values=listed(field,key).filter(x=>x!=='off'),next=values.filter(x=>x!==value);
 if(enabled??!values.includes(value))next.push(value);
 part[field]??={};part[field][key]=next;
 if(field==='mix'){part.refs??={};if(next.length)part.refs[key]=next[0];else delete part.refs[key]}
}
function addReference(m,enabled){
 if(!m)return;
 if(useTextSlots()&&m.role==='文字')updateStyleList('textStyles',textUse,m.id,enabled);
 else updateStyleList('mix',m.role,m.id,enabled);
 persist();updateScopes();
}
function resetStyleRole(){
 const part=stylePart(),field=useTextSlots()?'textStyles':'mix',key=useTextSlots()?textUse:role;
 if(part[field])delete part[field][key];
 const tech=useTextSlots()?'textTechniques':'techniques';if(part[tech])delete part[tech][key];
 if(field==='mix')delete part.refs[role];if(role==='音效')delete part.sfxVolume;persist();updateScopes()
}
function styleRecipe(){
 const recipe={mix:{},techniques:{},textStyles:{},textTechniques:{},motionMix:'combine'};
 for(const part of styleLayers()){
  for(const [r,id] of Object.entries(part.refs||{}))if(id)recipe.mix[r]=[id];
  for(const k of ['mix','techniques','textStyles','textTechniques'])Object.assign(recipe[k],structuredClone(part[k]||{}));
  if(part.sfxVolume!=null)recipe.sfxVolume=part.sfxVolume;if(part.motionMix)recipe.motionMix=part.motionMix;if(part.openingTypes)recipe.openingTypes=part.openingTypes.slice();
 }
 stripExcluded(recipe,picksOf());return recipe
}
function applyStyle(pr){
 if(pr.recipe){
   const target=stylePart();
   for(const k of ['mix','techniques','textStyles','textTechniques','motionMix'])target[k]=structuredClone(pr.recipe[k]??(k==='motionMix'?'combine':{}));
   target.openingTypes=structuredClone(pr.recipe.openingTypes||[]);if(pr.recipe.sfxVolume!=null)target.sfxVolume=pr.recipe.sfxVolume;else delete target.sfxVolume;
   target.refs=Object.fromEntries(Object.entries(target.mix).filter(([,ids])=>ids.length).map(([r,ids])=>[r,ids[0]]));
 }
 p.profileId=pr.id;p.personal=true;persist()
}
function styleProfiles(){
 const existing=data.profiles||[];
 modal('我的风格档案','<div class="form">'+(existing.length?'<label>查找已存风格<input id="findMix" placeholder="输入名称或 P 码"></label>':'')+'<div class="profile-options">'+existing.map(x=>'<button class="small" data-load-mix="'+e(x.id)+'">'+e(x.name)+' <small>'+e(x.id)+'</small></button>').join('')+'</div><label>保存当前搭配<input id="mixName" maxlength="50" placeholder="给这套风格起个名字"></label><p class="hint">保存选中的参考、文字用途和技法，下次可换素材继续用。</p><div class="formfooter"><span id="mixMsg" class="formstatus"></span><button class="primary" id="saveMix">保存为风格档案</button></div></div>');
 if($('#findMix'))$('#findMix').oninput=ev=>{const q=ev.target.value.trim().toLowerCase();$('#modalBody').querySelectorAll('[data-load-mix]').forEach(b=>{b.hidden=!b.textContent.toLowerCase().includes(q)})};
 $('#modalBody').querySelectorAll('[data-load-mix]').forEach(b=>b.onclick=()=>{const pr=existing.find(x=>x.id===b.dataset.loadMix);applyStyle(pr);close();studio();toast('已套用「'+pr.name+'」')});
 $('#saveMix').onclick=async ev=>{const b=ev.target,msg=$('#mixMsg');b.disabled=true;try{
  data.profiles=await api('/api/profile',{name:$('#mixName').value,recipe:styleRecipe()});const pr=data.profiles[0];p.profileId=pr.id;p.personal=true;persist();close();studio();toast('已保存「'+pr.name+'」 · '+pr.id)
 }catch(err){msg.textContent=err.message}finally{b.disabled=false}}
}
function setEditorMode(next){
 if(next===p.editMode)return;
 if(!autoEditing()){lastManualScope=scope;lastManualSegment=segmentIndex}
 p.editMode=next;
 if(autoEditing()){scope=-1;segmentIndex=-1;role=autoRole()}
 else if(p.chapters.length){scope=Math.max(0,Math.min(lastManualScope,p.chapters.length-1));segmentIndex=p.chapters[scope].segments?.[lastManualSegment]?lastManualSegment:-1;role=p.chapters[scope].type}
 persist();studio()
}
function autoRole(){return limitedScope()?(picksOf()[0]||'整体风格'):data.items.find(m=>m.kind==='参考'&&m.role==='整体风格')?'整体风格':'片头'}
function useForTarget(m){
 if(!picksOf().length||!visibleRole(m.role)||!visibleText(m.textUse)){toast('请先在「制作章节」勾选这项参考对应的章节。');return false}
 if(!autoEditing()&&!allowed().includes(m.role)){
  const i=p.chapters.findIndex(c=>c.type===m.role);
  if(i<0){toast('先添加对应章节，或切换到自动模式选用。');return false}
  scope=i;segmentIndex=-1
 }
 role=m.role;return true
}
const ROLE_COPY={'整体风格':'多选会综合用色、明暗和质感。','片头':'单选锁定一种开场，多选可融合不同的画面和动势。','正文动效':'可将动效叠在同一镜，也可以按镜头轮换。','片尾':'选定收尾的画面和退场方式。','转场':'多个转场按选择顺序分配到不同切点。','文字':'先选文字用途，再选它的字效或参考。','叠层':'选择光效、纹理等画面点缀，多层可以一起使用。','音效':'单个音效在所选范围开头播放；多选会按顺序落在开头和切点，切点不足时在段内分开播放。'};
 let tuningOpen=false;
 function styleControls(){
 const box=$('#styleControls');if(!box)return;
 if(!visibleText(textUse))textUse='通用文字';
 const use=useTextSlots(),key=use?textUse:role,field=use?'textTechniques':'techniques';
 const chosen=listed(field,key),options=data.techniques?.[role]||{};
 const uses=['通用文字',...(data.textUses||[]).filter(visibleText)];const mix=styleRecipe(),names=[];
 for(const [r,ids] of Object.entries(mix.mix))for(const id of ids){const m=item(id);if(m)names.push([r,m.name,id])}
 for(const [k,ids] of Object.entries(mix.textStyles))for(const id of ids){const m=item(id);if(m)names.push([k,m.name,id])}
 const techNames=[];for(const [r,items] of Object.entries(mix.techniques))for(const id of items)if(data.techniques?.[r]?.[id])techNames.push(data.techniques[r][id]);
 for(const [use,items] of Object.entries(mix.textTechniques))for(const id of items)if(data.techniques?.文字?.[id])techNames.push(use+' · '+data.techniques.文字[id]);
 $('#styleSummary').innerHTML=names.length||techNames.length?'<div class="recipe-strip"><strong>当前搭配</strong>'+names.map(([r,name,id])=>'<span><img src="/api/poster/'+id+'" alt="">'+e(r)+' · '+e(name)+'</span>').join('')+techNames.map(t=>'<span>'+e(t)+'</span>').join('')+'</div>':'';
 const useButtons=role==='文字'?'<div class="use-row" aria-label="文字用途">'+uses.map(t=>'<button data-text-use="'+t+'" aria-pressed="'+(textUse===t)+'" class="'+(textUse===t?'on':'')+'">'+t+'</button>').join('')+'</div>':'';
 const textInput=use?'<label class="use-copy">'+e(textUse)+'内容 <input id="useWords" maxlength="2000" placeholder="选填，留空按本片文案编排"></label>':'';
 const policy=['片头','正文动效','片尾'].includes(role)?'<div class="motion-policy"><span>多选动效</span><button data-motion-policy="combine" class="'+(mix.motionMix==='combine'?'on':'')+'">同镜融合</button><button data-motion-policy="sequence" class="'+(mix.motionMix==='sequence'?'on':'')+'">分镜使用</button></div>':'';
 const tech=Object.keys(options).length?'<div class="tech-list"><span>'+({片头:'片头类型',片尾:'收尾类型',叠层:'画面点缀'}[role]||'技法')+'</span>'+Object.entries(options).map(([id,name])=>'<button data-tech="'+id+'" aria-pressed="'+chosen.includes(id)+'" class="'+(chosen.includes(id)?'on':'')+'">'+e(name)+'</button>').join('')+'</div>':'';
 const hasTuning=!!(tech||policy);
 const activeSummary=[];
 if(chosen.length)activeSummary.push('已选 '+chosen.length+' 项');
 if(policy&&mix.motionMix==='sequence')activeSummary.push('分镜使用');
 const openAttr=(tuningOpen||chosen.length||mix.motionMix==='sequence')?' open':'';
 const tuningBox=hasTuning?'<details class="advanced-tuning"'+openAttr+'><summary><span>高级技法与动效微调</span><small>'+(activeSummary.length?activeSummary.join(' · '):'默认自动')+'</small></summary><div class="tuning-body">'+tech+policy+'<p class="role-note">'+ROLE_COPY[role]+'</p></div></details>':'<p class="role-note">'+ROLE_COPY[role]+'</p>';
 const volume=mix.sfxVolume??45;
 const gain=role==='音效'?'<label class="sfx-level">音效音量 <input id="sfxLevel" type="range" min="0" max="100" value="'+volume+'"><output id="sfxPercent">'+volume+'%</output></label>':'';
 box.innerHTML=useButtons+textInput+tuningBox+gain;
 if(role==='音效')$('#sfxLevel').oninput=ev=>{stylePart().sfxVolume=Number(ev.target.value);$('#sfxPercent').textContent=ev.target.value+'%';persist()};
 const det=box.querySelector('.advanced-tuning');
 if(det)det.ontoggle=()=>{tuningOpen=det.open};
 if(use){const input=$('#useWords');let str='';for(const part of styleLayers())if(part.textCopy&&textUse in part.textCopy)str=part.textCopy[textUse];input.value=str;input.oninput=()=>{const target=stylePart();target.textCopy??={};target.textCopy[textUse]=input.value;persist()}}
 box.querySelectorAll('[data-text-use]').forEach(b=>b.onclick=()=>{textUse=b.dataset.textUse;renderRefs()});
 box.querySelectorAll('[data-tech]').forEach(b=>b.onclick=()=>{updateStyleList(field,key,b.dataset.tech);persist();updateScopes()});
 box.querySelectorAll('[data-motion-policy]').forEach(b=>b.onclick=()=>{stylePart().motionMix=b.dataset.motionPolicy;persist();updateScopes()})
}

function originalMotionReport(ch,offset){
 const cues=ch.originalMotion||[];
 const names={emphasis:'关键词强调',compare:'对比揭示',focus:'画面聚焦',composition:'图形动画',route:'路径指引',style:'模板动效',authored:'原创画面动画'};
 if(ch.sentences?.length){
   const rows=ch.sentences.map(s=>{
     const start=offset+s.start,seek=offset+(s.cues[0]?.start??s.start);
     const treatment=s.cues.map(c=>names[c.kind]||'动效').join('、')||(ch.styleSource==='对话原创动画轨'?'随动画轨合成':s.reason?.startsWith('延续')?'延续动画':'保留原画');
     return '<li><button type="button" class="textbtn" data-motion-seek="'+seek.toFixed(3)+'">'+chapterClock(start)+'–'+chapterClock(offset+s.end)+'</button>　'+e(s.text)+'<br><strong>'+e(treatment)+'</strong>　'+e(s.reason)+'</li>';
   });
   return '<details class="style-report"><summary>逐句剪辑 · '+e(ch.styleSource||'原创')+' · '+cues.length+' 处动画</summary><ul>'+rows.join('')+'</ul></details>';
 }
 if(!cues.length)return '';
 const rows=cues.map(c=>{
   const wording=[c.label,c.first,c.last].filter(Boolean).join(' · ');
   const time=offset+c.start;
   return '<li><button type="button" class="textbtn" data-motion-seek="'+time.toFixed(3)+'" aria-label="播放 '+e(wording||names[c.kind]||'动效')+'">'+chapterClock(time)+'–'+chapterClock(offset+c.end)+'</button>　'+e(names[c.kind]||'动效')+(wording?'　'+e(wording):'')+'</li>';
 });
 return '<details class="style-report"><summary>正文动画 · '+cues.length+' 处</summary><ul>'+rows.join('')+'</ul></details>';
}

document.addEventListener('click',event=>{
 const cue=event.target.closest('[data-motion-seek]');
 if(!cue)return;
 const player=cue.closest('.resultsheet')?.querySelector('video.viewer');
 if(!player)return;
 const seek=()=>{player.currentTime=Number(cue.dataset.motionSeek);player.play().catch(()=>{});};
 if(player.readyState>=1)seek();else player.addEventListener('loadedmetadata',seek,{once:true});
});

function styleReport(ch){
 const cuts=ch.transitions||[],text=ch.textUses||[],shots=ch.shotEffects||[],dec=ch.techniques?.['叠层']||[];
 if(!ch.soundEffects?.length&&!cuts.length&&!text.length&&!dec.length&&!Object.values(ch.mix||{}).some(ids=>ids.length>1)&&!Object.values(ch.techniques||{}).some(ids=>ids.length))return '';
 const modeName=k=>Object.values(data.techniques||{}).flatMap(Object.entries).find(([id])=>id===k)?.[1]||({source:'沿用素材',assembled:'原组片'}[k]||k);
 const assigned=Object.entries(ch.mix||{}).filter(([r,ids])=>ids.length&&r!=='转场').map(([r,ids])=>r+' · '+ids.map(id=>item(id)?.name||(id==='off'?'关闭':'已收起的参考')).join(' ＋ '));
 return '<details class="style-report"><summary>查看本段风格用法</summary>'+assigned.map(x=>'<p>'+e(x)+'</p>').join('')+(shots.length&&shots.some(v=>v.modes.some(x=>x!=='source'))?'<p>'+e(ch.motionMix==='sequence'?'分镜使用':'同镜融合')+' · '+Array.from(new Set(shots.flatMap(v=>v.modes).filter(x=>x!=='source'))).map(k=>e(modeName(k))).join(' ＋ ')+'</p>':'')+(text.length?'<p>文字用途 · '+text.map(e).join(' / ')+'</p>':'')+(dec.length?'<p>画面点缀 · '+dec.map(k=>e(modeName(k))).join(' ＋ ')+'</p>':'')+(cuts.length?'<ul>'+cuts.map(t=>'<li>'+secLabel(t.at)+'　'+e(t.name)+'</li>').join('')+'</ul>':'')+(ch.soundEffects?.length?'<p>音效落点 · '+ch.soundEffects.map(f=>secLabel(f.at)+' '+e(f.name)+'（'+f.volume+'%）').join(' / ')+'</p>':'')+'</details>'
}
