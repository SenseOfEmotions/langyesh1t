'use strict';
const sectionNames={'片头':'片头','正文动效':'正文','片尾':'片尾'};
const sectionText={'片头文字':'片头','正文文字':'正文动效','片尾文字':'片尾'};
const sectionCaches=new WeakMap(),footageImports=new WeakMap(),pendingVideoLengths=new WeakMap();
function picksOf(project=p){return Array.isArray(project.selectedSections)?project.selectedSections:(project.outputScope==='body'?['正文动效']:Object.keys(sectionNames))}
function bodyOnly(project=p){const ids=picksOf(project);return ids.length===1&&ids[0]==='正文动效'}
function limitedScope(project=p){return picksOf(project).length<3}
function scopeLabel(project=p){return picksOf(project).map(k=>sectionNames[k]).join('＋')}
function setScopeFlag(project){
 const ids=picksOf(project);project.outputScope=bodyOnly(project)?'body':ids.length===3?'full':'sections';
}
function visibleRole(role){return !(role in sectionNames)||picksOf().includes(role)}
function visibleText(use){return !(use in sectionText)||picksOf().includes(sectionText[use])}
function stripExcluded(part,ids){
 for(const field of ['refs','mix','techniques'])if(part[field])part[field]=Object.fromEntries(Object.entries(part[field]).filter(([k])=>!(k in sectionNames)||ids.includes(k)));
 for(const field of ['textStyles','textTechniques','textCopy'])if(part[field])part[field]=Object.fromEntries(Object.entries(part[field]).filter(([u])=>!(u in sectionText)||ids.includes(sectionText[u])));
 if(!ids.includes('片头')){delete part.openingAudio;delete part.openingTypes}
 if(!ids.includes('正文动效')){delete part.bodyAudio;delete part.bodyFollowAudio;delete part.bodyDirection}
}
function stashFor(project){
 if(!sectionCaches.has(project)){sectionCaches.set(project,project._inactiveChapters||{});delete project._inactiveChapters}
 return sectionCaches.get(project);
}
function savedStudioDraft(){return JSON.stringify({...p,_inactiveChapters:stashFor(p)})}
const sectionOrder=k=>Object.keys(sectionNames).indexOf(k);
function insertChapters(project,kind,items){
 const at=project.chapters.findIndex(ch=>sectionOrder(ch.type)>sectionOrder(kind));
 project.chapters.splice(at<0?project.chapters.length:at,0,...items);
}
function scriptBlocks(text,project=p){
 const names={'开头':'片头','结尾':'片尾','正文':'正文动效',...Object.fromEntries(Object.keys(sectionNames).map(k=>[k,k]))};
 for(const ch of [...Object.values(stashFor(project)).flat(),...project.chapters])if(ch.name)names[ch.name]=ch.type;
 const blocks=[{tag:'',kind:'',lines:[]}];
 for(const line of (text||'').split(/\r?\n/)){
  const match=line.trim().match(/^(?:\[([^\]]+)\]|【([^】]+)】)$/),name=match&&(match[1]||match[2]).trim();
  if(name&&Object.hasOwn(names,name))blocks.push({tag:name,kind:names[name],lines:[]});
  else blocks[blocks.length-1].lines.push(line);
 }
 return blocks;
}
function blocksText(blocks,headings=true){
 return blocks.map(b=>((headings&&b.tag?'['+b.tag+']\n':'')+b.lines.join('\n')).trim()).filter(Boolean).join('\n');
}
function visibleCopy(project=p){
 const ids=picksOf(project);
 return blocksText(scriptBlocks(project.script,project).filter(b=>!b.kind||ids.includes(b.kind)),project.chapters.length>1);
}
function writeCopy(text){
 const ids=picksOf(),held=scriptBlocks(p.script).filter(b=>b.kind&&!ids.includes(b.kind));
 if(!held.length){p.script=text;return}
 const active=scriptBlocks(text).filter(b=>b.kind||b.lines.join('').trim());
 if(p.chapters.length===1&&active.length===1&&!active[0].kind){active[0].tag=p.chapters[0].name;active[0].kind=p.chapters[0].type}
 const all=[...active,...held].sort((a,b)=>(a.kind?sectionOrder(a.kind):-1)-(b.kind?sectionOrder(b.kind):-1));
 p.script=blocksText(all);
}
function migrateStudio(project,legacy=false){
 const stash=stashFor(project),all=Object.keys(sectionNames),oldBody=project.outputScope==='body';
 if(!Array.isArray(project.selectedSections)){
  project.selectedSections=oldBody?['正文动效']:project.editMode==='manual'&&project.chapters?.length?all.filter(k=>project.chapters.some(c=>c.type===k)):all.slice();
  if(legacy&&oldBody){
   let full;try{full=JSON.parse(localStorage.getItem('langye.standalone.studio.scope.full.1')||'null')}catch{}
   if(full){
    for(const k of ['片头','片尾']){
     stash[k]=(full.chapters||[]).filter(ch=>ch.type===k);
     for(const field of ['refs','mix','techniques'])if(full[field]?.[k]!==undefined)(project[field]??={})[k]=full[field][k];
     for(const field of ['textCopy','textStyles','textTechniques'])for(const [u,type] of Object.entries(sectionText))if(type===k&&full[field]?.[u]!==undefined)(project[field]??={})[u]=full[field][u];
    }
    for(const k of ['openingAudio','openingTypes'])if(full[k]!==undefined)project[k]=full[k];
    const other=scriptBlocks(full.script,project).filter(b=>b.kind&&b.kind!=='正文动效');
    if(other.length)project.script=blocksText([...(project.script?[{kind:'正文动效',tag:project.chapters[0]?.name||'正文',lines:[project.script]}]:[]),...other].sort((a,b)=>sectionOrder(a.kind)-sectionOrder(b.kind)));
   }
  }
 }
 project.selectedSections=all.filter(k=>project.selectedSections.includes(k));
 project.chapters=(project.chapters||[]).filter(ch=>project.selectedSections.includes(ch.type));
 for(const k of project.selectedSections)if(!project.chapters.some(c=>c.type===k))insertChapters(project,k,stash[k]?.length?stash[k]:defaultCh().filter(c=>c.type===k));
 for(const k of project.selectedSections)delete stash[k];
 project.durationSource??='media';
 project.manualSeconds??=project.seconds||15;
 setScopeFlag(project);
}
function studioRequest(){
 const draft=structuredClone(p);draft.script=visibleCopy();stripExcluded(draft,picksOf());
 videoPresets.applyTo(draft);
 if(!picksOf().includes('正文动效')||draft.engine==='local'){delete draft.packagingSkill;delete draft.bodyMap;delete draft.bodyShots;if(!draft.creative?.enabled){delete draft.bodyReferenceCuts;delete draft.bodyReferences;delete draft.bodyReference}}
 if(draft.bodyReferenceCuts)draft.bodyReferenceCuts=Object.fromEntries(Object.entries(draft.bodyReferenceCuts).filter(([id])=>benchmarkIds(draft).includes(id)));
 for(const ch of draft.chapters){stripExcluded(ch,picksOf());for(const seg of ch.segments||[])stripExcluded(seg,picksOf())}
 return draft;
}
function toggleSection(kind){
 if(!Object.hasOwn(sectionNames,kind))return;
 const stash=stashFor(p),ids=new Set(picksOf()),current=p.chapters[scope];
 if(ids.has(kind)){
  ids.delete(kind);stash[kind]=p.chapters.filter(c=>c.type===kind);p.chapters=p.chapters.filter(c=>c.type!==kind);
 }else{
  ids.add(kind);insertChapters(p,kind,stash[kind]?.length?stash[kind]:defaultCh().filter(c=>c.type===kind));delete stash[kind];
 }
 p.selectedSections=Object.keys(sectionNames).filter(k=>ids.has(k));setScopeFlag(p);
 if(p.durationSource==='voice'&&p.selectedSections.length!==1)p.durationSource='media';
 if(p.durationSource==='manual'&&!autoEditing()&&p.chapters.length&&p.chapters.every(ch=>partMode(ch)==='manual'&&ch.durationSeconds>0)){
   const n=p.chapters.reduce((sum,ch)=>sum+Math.round(ch.durationSeconds*24),0)/24;manualDuration(p,n);
 }
 delete p.arrangement;
 scope=autoEditing()||!ids.size?-1:Math.max(0,p.chapters.indexOf(current));segmentIndex=-1;lastManualScope=Math.max(0,scope);lastManualSegment=-1;
 role=scope>=0?p.chapters[scope].type:ids.has(kind)?kind:picksOf()[0]||'整体风格';textUse='通用文字';planningNote='';
 syncMatchedSeconds(p,data.items);persist();studio();
}
function projectOutputName(){
 return p.name.trim()||((limitedScope()?scopeLabel():(effective('整体风格',-1)?.name||'未命名作品'))+' · '+secLabel(p.seconds));
}
function selectedVideoSeconds(draft,items){
 const ids=new Set(draft.media||[]);
 const pending=Array.from(pendingVideoLengths.get(draft)?.values()||[]).reduce((a,b)=>a+b,0);
 return items.reduce((n,m)=>n+(ids.has(m.id)&&m.kind==='素材'&&Number.isFinite(m.seconds)&&m.seconds>0?m.seconds:0),pending);
}
function probeDroppedVideo(draft,file,notify){
 if(!file.type.startsWith('video/')&&!/\.(mp4|m4v|mov|mkv|webm|avi)$/i.test(file.name))return ()=>{};
 const player=document.createElement('video'),url=URL.createObjectURL(file),token=Symbol();
 let lengths=pendingVideoLengths.get(draft);if(!lengths){lengths=new Map();pendingVideoLengths.set(draft,lengths)}
 let released=false;
 const release=()=>{if(released)return;released=true;player.onloadedmetadata=player.onerror=null;player.removeAttribute('src');player.load();URL.revokeObjectURL(url)};
 player.preload='metadata';player.muted=true;
 player.onloadedmetadata=()=>{const t=player.duration;release();if(Number.isFinite(t)&&t>0){lengths.set(token,t);notify()}};
 player.onerror=release;player.src=url;
 return ()=>{release();lengths.delete(token)};
}
function matchingDraft(draft,items){
 return (draft.durationSource==='media'&&selectedVideoSeconds(draft,items)>0)||(['media','voice'].includes(draft.durationSource)&&!!sectionTrack(draft,items));
}
function sectionTrack(draft,items){
 const ids=picksOf(draft);if(ids.length!==1)return null;
 const ch=(draft.chapters||[]).find(c=>c.type===ids[0]);
 const key=(ids[0]==='正文动效'?draft.bodyAudio:'')||ch?.audioId||(ids[0]==='片头'?(ch?.openingAudio||draft.openingAudio):'');
 return items.find(m=>m.id===key&&['章节音轨','片头音轨'].includes(m.kind))||null;
}
function syncMatchedSeconds(draft,items){
 const mode=draft.durationSource||'media';
 let n=0;
 if(mode==='media'){
  const seconds=selectedVideoSeconds(draft,items);
  if(seconds>0)n=Math.max(1,Math.round(seconds*24))/24;
 }
 if(!n&&(mode==='voice'||mode==='media')){
  const track=sectionTrack(draft,items);if(track?.seconds)n=Math.max(1,Math.ceil(track.seconds*24-1e-6))/24;
 }
 const prior=draft.seconds;
 draft.seconds=n||draft.manualSeconds||prior||15;
 return draft.seconds!==prior;
}
function manualDuration(draft,n){
 draft.durationSource='manual';draft.bodyFollowAudio=false;draft.seconds=n;draft.manualSeconds=n;
}
function durationChanged(draft,state){
 syncMatchedSeconds(draft,state.items);
 if(draft===p){persist();if(page==='studio'){durationUI();updateScopes();sourceInfo()}}
 else if(draft===highlightDraft){saveHighlightDraft();if(page==='highlights')highlightDurationUI()}
}
function mediaChanged(draft,state){
 if(draft===p||draft===highlightDraft)durationChanged(draft,state);
}
function keepUpload(draft,work){
 const before=footageImports.get(draft)||Promise.resolve();
 const task=before.catch(()=>{}).then(work);footageImports.set(draft,task);
 return task.finally(()=>{if(footageImports.get(draft)===task)footageImports.delete(draft)});
}
async function waitFootage(draft){
 while(footageImports.has(draft))await footageImports.get(draft);
}
function lengthChoice(draft,value,items){
 if(value==='manual'){manualDuration(draft,draft.seconds)}
 else {draft.durationSource=value;draft.bodyFollowAudio=value==='voice';syncMatchedSeconds(draft,items)}
}
function chooseLengthSource(value){
 lengthChoice(p,value,data.items);custom=value==='manual'&&![15,60,180,480].includes(p.seconds);
 persist();durationUI();updateScopes();sourceInfo();
}
function sectionControls(){
 const ids=picksOf(),label=scopeLabel();
 for(const input of $$('[data-section-pick]')){
  input.checked=ids.includes(input.dataset.sectionPick);input.onchange=()=>toggleSection(input.dataset.sectionPick);
 }
 const direction=$('#bodyDirection');
 $('#bodyDirectionField').hidden=!ids.includes('正文动效');
 direction.value=p.bodyDirection||'';
 direction.oninput=()=>{p.bodyDirection=direction.value;persist()};
 const short=ids.length===1;
 if(limitedScope()&&ids.length){
  $('#studioHeading').textContent=short?label+'加工':label;
  $('#studioLead').textContent=short?'使用所选素材制作独立'+label+' MP4。':'将勾选的章节接成一条 MP4。';
  $('#targetLabel').textContent=short?label+'时长':'目标片长';$('#title').placeholder='未命名'+label;
 }
 $('#pickSectionsHint').hidden=!!ids.length;
 $('#sourceLabel').textContent=short?label+'素材':'正片素材';
 $('#copyLabel').textContent=bodyOnly()?'正文口播稿':short?label+'文案':'文案';
 $('#copy').placeholder=bodyOnly()?'写下要讲的话。只有稿件时会配音，AI 会按每句话和实际镜头决定是否加动画。':short?'写下'+label+'文案。':'填写文案，也可以按章节分段。';
 $('#seconds').min='0.04';$('#seconds').step='any';
 const boundary=short&&ids[0]!=='正文动效',name=boundary?label+'音频':'正文口播';
 const group=$('#bodyVoice');group.hidden=!ids.includes('正文动效')&&!boundary;if(group.hidden)return;
 const select=$('#bodyVoiceTrack'),upload=$('#bodyVoiceUpload');
 const tracks=data.items.filter(m=>['章节音轨','片头音轨'].includes(m.kind)),track=boundary?item(p.chapters[0]?.audioId):item(p.bodyAudio);
 $('#voiceRoleLabel').textContent=name;select.setAttribute('aria-label',name);$('#voiceUploadLabel').textContent=boundary?'拖入或选择音频':'拖入或选择口播';
 select.innerHTML='<option value="">'+(boundary&&ids[0]==='片头'?'跟随素材或片头设置':'使用素材原声')+'</option>'+tracks.map(m=>'<option value="'+e(m.id)+'">'+e(m.name)+' · '+secLabel(m.seconds)+'</option>').join('');
 select.value=track?.id||'';
 const player=$('#bodyVoicePlayer');player.hidden=!track;if(track)player.src='/api/clip/'+track.id;
 function change(id){
  if(boundary)p.chapters[0].audioId=id;else p.bodyAudio=id;
  durationChanged(p,data);sectionControls();
 }
 select.onchange=()=>change(select.value);
 upload.onchange=async ev=>{
  const f=ev.target.files[0];if(!f)return;const owner=p,target=boundary?p.chapters[0]:null;upload.disabled=true;const status=$('#bodyVoiceStatus');
  try{
   const q=new URLSearchParams({kind:'章节音轨',workspace:'studio',name:f.name});
   const m=await uploadFile('/api/upload?'+q,f,info=>{status.textContent=info.phase==='processing'?'正在读取口播…':'正在上传 '+info.pct+'%'});
   data.items.push(m);
   if(p===owner){
    if(target)target.audioId=m.id;else p.bodyAudio=m.id;
    durationChanged(p,data);if(page==='studio'){sectionControls();$('#bodyVoiceStatus').textContent='已绑定'+name+'。'}
   }else toast('音频已收录，可在相应章节选用。');
  }catch(err){status.textContent=err.message}finally{upload.disabled=false;upload.value=''}
 };
}
