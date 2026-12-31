'use strict';
let segmentIndex=-1, planningRequest=null, planningNote='';
const effectRequests=new WeakMap();
const effectErrors=new WeakMap();
function activeSegment(){return scope>=0&&segmentIndex>=0?p.chapters[scope]?.segments?.[segmentIndex]:null}
function arrangementDraftKey(){const fields=[p.seconds,p.script,p.refs,p.chapters,p.media,p.openingAudio,p.personal,p.profileId];if(picksOf().includes('正文动效')&&p.bodyDirection)fields.push(['bodyDirection',p.bodyDirection]);if(p.packagingSkill)fields.push(['packagingSkill',p.packagingSkill]);if(picksOf().includes('正文动效')&&p.bodyShots?.length)fields.push(['bodyShots',p.bodyShots]);fields.push(picksOf(),p.durationSource||'',picksOf().includes('正文动效')?p.bodyAudio||'':'');for(const k of ['mix','techniques','textStyles','textTechniques','textCopy','motionMix','openingTypes'])if(k in p)fields.push([k,p[k]]);return JSON.stringify(fields,(key,v)=>key==='effectPick'?undefined:v)}
function allParts(){return p.chapters.flatMap(ch=>[ch,...(ch.segments||[])])}
function wantsAI(){return allParts().some(n=>n.durationMode==='ai'||(!('effectPick' in n)&&n.effectMode==='ai'))}
function segmentPick(seg,choice){return 'effectPick' in seg?seg.effectPick:(seg.effectMode==='ai'?choice:null)}
function segmentUsesAI(seg){return 'effectPick' in seg?seg.effectPick!=null:seg.effectMode==='ai'}
function appliedEffects(seg,ch,choice){
 const result=[];
 for(const r of ['整体风格','正文动效','转场','文字','叠层','音效']){
   const locked=seg.refs?.[r]||ch.refs?.[r]||p.refs?.[r];
   const id=locked||choice?.refs?.[r],operation=data.segmentOperations?.[r]?.[choice?.operations?.[r]];
   const name=id==='off'?'已关闭':item(id)?.name||(!locked&&operation);
   if(name)result.push(r+' · '+name+(locked?'（手选）':''));
 }
 return result
}
function effectStatus(seg,ch,choice){
 const error=effectErrors.get(seg);
 if(effectRequests.has(seg))return '<p class="hint" role="status">AI 正在为「'+e(seg.name)+'」选效果…</p>';
 const names=appliedEffects(seg,ch,choice);
 const status=choice?'<div class="segment-fx-result" role="status"><span>本段已用</span> '+(names.length?names.map(e).join('　/　'):'沿用素材原貌')+'</div>':'';
 return status+(choice?.reason?'<p class="hint">'+e(choice.reason)+'</p>':'')+(error?'<p class="hint problem" role="alert">'+e(error)+'</p>':'');
}
function chooseSegmentEffects(ch,seg){
 if(effectRequests.has(seg))return effectRequests.get(seg);
 const ci=p.chapters.indexOf(ch),si=ch.segments.indexOf(seg),basis=arrangementDraftKey();
 const project=studioRequest();
 const pending=(async()=>{
   try{
     const result=await studioChat.decision('segment-effects',{project,chapter:ci,segment:si});
     if(effectRequests.get(seg)!==pending)return;
     if(p.chapters[ci]!==ch||ch.segments[si]!==seg||arrangementDraftKey()!==basis)throw Error('草稿已修改，请按新内容重新选本段效果。');
     seg.effectPick=result;persist();toast('已为「'+seg.name+'」选好效果');
   }catch(err){
     if(effectRequests.get(seg)!==pending)return;
     effectErrors.set(seg,err.message);throw err
   }finally{
     if(effectRequests.get(seg)===pending){effectRequests.delete(seg);if(page==='studio')updateScopes()}
   }
 })();
 effectErrors.delete(seg);effectRequests.set(seg,pending);updateScopes();return pending
}
function partMode(n){return n.durationMode||(n.durationSeconds==null?'auto':'manual')}
function secLabel(n){const t=Math.round(n*100);return Math.floor(t/6000)+':'+String(Math.floor(t/100)%60).padStart(2,'0')+(t%100?'.'+String(t%100).padStart(2,'0').replace(/0$/,''):'')}
function readTime(raw){const s=raw.trim();if(!s)return null;if(/^\d+(\.\d+)?$/.test(s))return Number(s);const m=s.match(/^(\d+):([0-5]?\d(?:\.\d+)?)$/);if(m)return +m[1]*60+Number(m[2]);throw Error('请填秒数或分:秒，例如 10 或 1:20。')}
function bounds(node,minimum){
 let fixed=partMode(node)==='manual'?Math.round(Number(node.durationSeconds)*24):null;
 if(fixed!==null&&(!Number.isFinite(fixed)||fixed<minimum))throw Error('章节至少一秒，正文分段至少一帧。');
 if(node.segments?.length){
  const kids=node.segments.map(s=>bounds(s,1)),needed=kids.reduce((a,b)=>a+(b.fixed??b.minimum),0);
  minimum=Math.max(minimum,needed);
  if(kids.every(k=>k.fixed!=null)){if(fixed==null)fixed=needed;else if(fixed!==needed)throw Error('所有分段的时长合计必须等于正文时长。')}
 }
 if(fixed!==null&&fixed<minimum)throw Error('正文章节容不下已设定的分段。');
 return {minimum,fixed}
}
function timedFrames(list,total,prefix,isSegment=false){
 const minimum=isSegment||total<24*list.length?1:24;let limits=list.map(n=>bounds(n,minimum)),scaled=null;
 const occupied=limits.reduce((v,l)=>v+(l.fixed??l.minimum),0);
 if(matchingDraft(p,data.items)&&(occupied>total||occupied!==total&&limits.every(l=>l.fixed!=null))){
  scaled=limits.map(l=>l.fixed??l.minimum);limits=list.map(n=>({minimum:Math.max(minimum,n.segments?.length||0),fixed:null}));
 }
 const frames=limits.map(x=>x.fixed??x.minimum);
 const flex=list.map((_,i)=>i).filter(i=>limits[i].fixed==null),sum=()=>frames.reduce((a,b)=>a+b,0),delta=total-sum(),label=isSegment?'正文分段':'章节';
 if(delta<0)throw Error(label+'超过可用时长 '+(Math.abs(delta)/24).toFixed(2)+' 秒。');
 if(!flex.length){if(delta)throw Error(label+'还差 '+(delta/24).toFixed(2)+' 秒，可调长一段或释放成自动分配。');return frames}
 const budget=total-limits.reduce((a,b)=>a+(b.fixed||0),0),weight=flex.reduce((a,i)=>a+(scaled?scaled[i]:(+list[i].weight||1)),0);
 const choices=p.arrangement?.choices||{},target=list.map((n,i)=>!scaled&&partMode(n)==='ai'&&choices[prefix+i]?.seconds>0?Math.max(1,choices[prefix+i].seconds*24):budget*(scaled?scaled[i]:(+n.weight||1))/weight);
 let free=flex.slice();while(free.length){
  const open=new Set(free),left=total-frames.reduce((a,v,i)=>a+(open.has(i)?0:v),0),den=free.reduce((a,i)=>a+target[i],0);
  const ideal=target.map(v=>left*v/den),low=free.filter(i=>ideal[i]<limits[i].minimum);
  if(low.length){free=free.filter(i=>!low.includes(i));continue}
  free.forEach(i=>frames[i]=Math.floor(ideal[i]));
  free.sort((a,b)=>(ideal[b]-frames[b])-(ideal[a]-frames[a])).slice(0,total-sum()).forEach(i=>frames[i]++);break
 }
 return frames
}
function timeLayout(){
 const result={frames:[],ranges:[],segments:{},error:''};try{
  result.frames=timedFrames(p.chapters,Math.round(p.seconds*24),'c');
  let at=0;result.ranges=result.frames.map(n=>{const a=at;at+=n;return [a/24,at/24]});
  p.chapters.forEach((ch,i)=>{if(ch.segments?.length)result.segments[i]=timedFrames(ch.segments,result.frames[i],'c'+i+'s',true)});
 }catch(err){result.error=err.message}
 return result
}
function timeInputs(node,seconds,part){
 const mode=partMode(node),label=part==='seg'?'分段':'章节';
 return '<div class="chapter-time"><label>'+label+'时长 <input data-time-part="'+part+'" aria-label="'+label+'时长" placeholder="分:秒 或 秒数" value="'+e(mode==='manual'?secLabel(node.durationSeconds):seconds==null?'':secLabel(seconds))+'"></label><div class="time-modes" aria-label="'+label+'时长模式">'+[['manual','手动锁定'],['auto','按余量分配'],['ai','AI 智选']].map(([type,name])=>'<button data-tmode="'+type+'" data-part="'+part+'" class="'+(type===mode?'on':'')+'" aria-pressed="'+(type===mode)+'">'+name+'</button>').join('')+'</div></div>'
}
function selectedAudio(ch){
 const key=ch.audioId||(ch.type==='片头'?(ch.openingAudio||p.openingAudio):null);return key?item(key):null
}
function drawChapterSettings(layout){
 const panel=$('#chapterSettings');if(!panel)return;
 const planButton=$('#draftPlan');if(planButton){planButton.disabled=!!planningRequest;planButton.textContent=planningRequest?'AI 规划中…':wantsAI()?'预览 AI 方案':'AI 分配未锁时长'}
 const note=$('#timingMessage');note.textContent=layout.error||planningNote||(wantsAI()?(p.arrangement?'已采用 AI 方案，手动项已锁定。':'已启用 AI 智选，可先预览方案。'):'');note.classList.toggle('problem',!!layout.error);
 const review=$('#planReview');if(review){
  const choices=p.arrangement?.choices||{},entries=[];
  p.chapters.forEach((ch,i)=>{
   const describe=(node,key,frames,label)=>{
    const ai=choices[key];
    const actual=node===ch?ai:segmentPick(node,ai);
    const modes=node===ch?[]:appliedEffects(node,ch,actual);
    entries.push('<li><b>'+e(label)+'</b>　'+(frames==null?'待调整':secLabel(frames/24))+' · '+(partMode(node)==='manual'?'已锁定':partMode(node)==='ai'?'AI 智选':'按余量分配')+(modes.length?' · '+modes.map(e).join(' / '):'')+(ai?.reason&&(!('effectPick' in node)||partMode(node)==='ai')?'<p class="hint">'+e(ai.reason)+'</p>':'')+'</li>');
   };
   describe(ch,'c'+i,layout.frames[i],ch.name);(ch.segments||[]).forEach((seg,j)=>describe(seg,'c'+i+'s'+j,layout.segments[i]?.[j],ch.name+' / '+seg.name));
  });
  review.innerHTML=p.arrangement&&!layout.error?'<details class="plan-review"><summary>查看各章与各段的 AI 方案</summary><ul>'+entries.join('')+'</ul></details>':'';
 }
 if(scope<0){panel.hidden=true;panel.replaceChildren();return}panel.hidden=false;
 const ch=p.chapters[scope],sub=activeSegment(),chapterSeconds=layout.frames[scope]==null?null:layout.frames[scope]/24,track=selectedAudio(ch);
 const tracks=data.items.filter(m=>['片头音轨','章节音轨'].includes(m.kind));
 let html='<div class="chapter-options">'+(sub?'<details class="parent-options"><summary>'+e(ch.name)+'共用设置 · '+(chapterSeconds==null?'待调整':secLabel(chapterSeconds))+(track?' · '+e(track.name):'')+'</summary>':'')+timeInputs(ch,chapterSeconds,'chapter')+
 '<div class="chapter-audio" data-drop-input="chapterUpload"><label>'+e(p.bodyAudio&&ch.type==='正文动效'?'本章底音':ch.name+'音频')+' <select id="chapterTrack" aria-label="章节音频"><option value="">'+(ch.type==='片头'?'跟随素材或片头设置':'使用素材原声')+'</option>'+tracks.map(m=>'<option value="'+m.id+'" '+(ch.audioId===m.id?'selected':'')+'>'+e(m.name)+' · '+secLabel(m.seconds)+'</option>').join('')+'</select></label><label class="upload-track">拖入或选择音频<input id="chapterUpload" type="file" accept="audio/*,video/*,.m4a,.flac,.mkv"></label>'+(track?'<button class="textbtn" id="fitAudio">采用音频时长</button>':'')+'</div>';
 if(track)html+='<audio class="chapter-listen" controls preload="none" src="/api/clip/'+track.id+'"></audio><p class="hint">从本章开头播放，超出章尾的部分裁掉，音频较短时余下留静音。</p>';
 html+='<label class="part-copy"><span>'+e(ch.name)+'文案 <small>选填</small></span><textarea id="parentCopy" placeholder="留空时沿用全片文案">'+e(ch.script||'')+'</textarea></label>';
 if(sub)html+='</details>';
 if(ch.type==='正文动效'){
   const nums=layout.segments[scope]||[];let cursor=0;
   const hasBar=ch.segments?.length>=2&&nums.length===ch.segments.length;
   html+='<div class="segment-head"><div class="segment-title-group"><strong>正文分段</strong>'+(ch.segments?.length?'<button class="seg-shared-pill '+(!sub?'on':'')+'" data-segment="-1">正文共用设置</button>':'')+'</div><div class="segment-head-actions"><button class="small smart-seg-btn" id="smartSegment">✦ AI 智能分段</button><button class="textbtn" id="addSegment">＋ 添加分段</button></div></div>';
   if(hasBar){
    const segTotal=nums.reduce((a,b)=>a+b,0)||1,parts=[];
    ch.segments.forEach((s,i)=>{
     const f=nums[i]||1,pct=Math.max(5,Math.round((f/segTotal)*100)),sec=f/24;
     const durStr=sec>=60?secLabel(sec):sec.toFixed(sec%1?1:0)+'s';
     parts.push('<button class="nle-seg '+(sub&&segmentIndex===i?'on':'')+'" data-segment="'+i+'" style="flex-grow:'+f+'" title="'+e(s.name)+' · '+durStr+' ('+pct+'%)"><b>'+e(s.name)+'</b><small'+(pct>=14?'':' hidden')+'>'+durStr+'</small></button>');
     if(i<ch.segments.length-1)parts.push('<div class="nle-handle" data-seg-handle="'+i+'" role="separator" aria-orientation="vertical" tabindex="0" aria-label="拖动调整'+e(s.name)+'与'+e(ch.segments[i+1].name)+'时长" title="左右拖动分配分段时长"><i></i></div>');
    });
    html+='<div class="nle-timeline nle-sub-timeline" id="segmentTimeline" aria-label="正文分段比例轨"><div class="nle-ruler"><span>0:00</span><span class="nle-tip-hint">↔ 点击切段 · 拖动分割条调时长</span><span>本章 '+secLabel(segTotal/24)+'</span></div><div class="nle-track">'+parts.join('')+'</div></div>';
   }
   if(ch.segments?.length&&!hasBar){
    html+='<div class="segment-tabs">'+ch.segments.map((s,i)=>{const a=cursor;cursor+=nums[i]||0;return '<button data-segment="'+i+'" class="'+(sub&&segmentIndex===i?'on':'')+'">'+e(s.name)+' <small>'+(nums[i]!=null?secLabel(a/24)+'–'+secLabel(cursor/24):'待调整')+'</small></button>'}).join('')+'</div>';
   }
   if(!sub)html+='<p class="hint">'+(ch.segments?.length?'点选上方比例轨中的任意分段，即可单独配置文案与参考效果。':'点击「✦ AI 智能分段」可按文案、音频或时长一键拆段，也可手动添加分段。')+'</p>';
   if(sub){const ai=segmentUsesAI(sub),choice=segmentPick(sub,p.arrangement?.choices?.['c'+scope+'s'+segmentIndex]);
    html+='<div class="segment-edit"><div class="segment-head"><input id="segmentName" aria-label="分段名称" maxlength="40" value="'+e(sub.name)+'"><div><button class="textbtn" data-move-seg="-1" '+(segmentIndex===0?'disabled':'')+'>上移</button> <button class="textbtn" data-move-seg="1" '+(segmentIndex===ch.segments.length-1?'disabled':'')+'>下移</button> <button id="dropSegment" class="textbtn danger-txt">移除本段</button></div></div>'+timeInputs(sub,nums[segmentIndex]==null?null:nums[segmentIndex]/24,'seg')+
    '<label class="part-copy">本段文案<textarea id="segmentCopy" placeholder="写下只在这段出现的文字">'+e(sub.script||'')+'</textarea></label><div class="effect-choice"><strong>本段效果</strong><button class="pill '+(!ai?'on':'')+'" data-emode="manual" aria-pressed="'+(!ai)+'">自己选择</button><button class="pill segment-fx-action '+(ai?'on':'')+'" data-emode="ai" aria-pressed="'+ai+'" '+(effectRequests.has(sub)?'disabled':'')+'>'+(effectRequests.has(sub)?'正在选效…':choice?'✦ AI 重新选本段效果':'✦ AI 选本段效果')+'</button></div>'+effectStatus(sub,ch,choice)+'</div>';
   }
 }
 const plan=p.arrangement?.choices?.['c'+scope];if(plan&&partMode(ch)==='ai')html+='<p class="hint">'+e(plan.reason)+'</p>';
 panel.innerHTML=html+'</div>';
 const saveTimes=()=>{if(p.chapters.length===1&&partMode(ch)==='manual'&&p.durationSource==='manual'&&ch.durationSeconds!==p.seconds){manualDuration(p,ch.durationSeconds);durationUI()}planningNote='';persist();updateScopes()};
 for(const input of panel.querySelectorAll('[data-time-part]'))input.onchange=()=>{try{const node=input.dataset.timePart==='seg'?sub:ch;const t=readTime(input.value);if(t==null){node.durationMode='auto';delete node.durationSeconds}else{if(t<=0||t>1800)throw Error('时长需在 0 至 1800 秒内。');node.durationMode='manual';node.durationSeconds=t}saveTimes()}catch(err){toast(err.message);updateScopes()}};
 for(const btn of panel.querySelectorAll('[data-tmode]'))btn.onclick=()=>{const isSeg=btn.dataset.part==='seg',n=isSeg?sub:ch;n.durationMode=btn.dataset.tmode;if(n.durationMode==='manual')n.durationSeconds=n.durationSeconds??((isSeg?layout.segments[scope]?.[segmentIndex]:layout.frames[scope])||24)/24;else delete n.durationSeconds;saveTimes()};
 $('#chapterTrack').onchange=ev=>{ch.audioId=ev.target.value;syncMatchedSeconds(p,data.items);durationUI();sectionControls();saveTimes()};
 if($('#fitAudio'))$('#fitAudio').onclick=()=>{ch.durationMode='manual';ch.durationSeconds=Math.max(1,Math.round(track.seconds*24)/24);if(p.chapters.length===1){manualDuration(p,ch.durationSeconds);durationUI()}saveTimes()};
 $('#chapterUpload').onchange=async ev=>{const input=ev.target,file=input.files[0];if(!file)return;input.disabled=true;const lbl=input.parentElement;try{const q=new URLSearchParams({kind:'章节音轨',workspace:'studio',name:file.name});const m=await uploadFile('/api/upload?'+q,file,info=>{if(lbl)lbl.dataset.pct=info.phase==='processing'?'分析中…':info.pct+'%'});data.items.push(m);ch.audioId=m.id;syncMatchedSeconds(p,data.items);persist();if(page==='studio'){durationUI();sectionControls();updateScopes()}toast('音频已绑定「'+ch.name+'」')}catch(err){toast(err.message)}finally{input.disabled=false;if(lbl)delete lbl.dataset.pct}};
 $('#parentCopy').oninput=ev=>{ch.script=ev.target.value;persist()};
 if($('#smartSegment'))$('#smartSegment').onclick=safe(async ev=>{
  const btn=ev.currentTarget;btn.disabled=true;btn.textContent='AI 分析分段中…';
  try{
   const prevSegs=structuredClone(ch.segments||[]),prevIdx=segmentIndex;
   const res=await api('/api/smart-segments',{project:studioRequest(),chapter:scope});
   ch.segments=res.segments||[];segmentIndex=ch.segments.length?0:-1;role='正文动效';
   saveTimes();
   toast(res.summary||'已完成 AI 智能分段',8000);
   const undo=document.createElement('button');undo.textContent='撤回';undo.className='notice-action';
   undo.onclick=()=>{ch.segments=prevSegs;segmentIndex=prevIdx;saveTimes();toast('已恢复原来的分段')};
   $('#notice').append(undo);
  }finally{if(btn.isConnected){btn.disabled=false;btn.textContent='✦ AI 智能分段'}}
 });
 if($('#addSegment'))$('#addSegment').onclick=()=>{
   if(!ch.segments?.length){
    const available=chapterSeconds??Math.max(1,p.seconds/p.chapters.length),first=Math.min(10,Math.floor(available*12)/24);
    ch.segments=[{name:'第1段',weight:1,refs:{},effectMode:'manual',durationMode:'manual',durationSeconds:Math.max(1/24,first)},{name:'第2段',weight:1,refs:{},effectMode:'manual'}];segmentIndex=0;
   }else{const names=new Set(ch.segments.map(x=>x.name));let i=ch.segments.length+1;while(names.has('第'+i+'段'))i++;ch.segments.push({name:'第'+i+'段',weight:1,refs:{},effectMode:'manual'});segmentIndex=ch.segments.length-1}
   role='正文动效';saveTimes()};
 panel.querySelectorAll('[data-segment]').forEach(btn=>btn.onclick=()=>{segmentIndex=Number(btn.dataset.segment);role='正文动效';updateScopes()});
 const segTrack=panel.querySelector('#segmentTimeline');
 if(segTrack&&ch.segments?.length>=2&&layout.segments[scope]?.length===ch.segments.length){
  const bar=segTrack.querySelector('.nle-track'),segs=Array.from(segTrack.querySelectorAll('.nle-seg'));
  const nums=layout.segments[scope].slice();
  const fmtFixed=sec=>{const s=Math.max(0,Math.round(sec*10)/10),m=Math.floor(s/60),r=(s-m*60).toFixed(1).padStart(4,'0');return m+':'+r};
  segTrack.querySelectorAll('[data-seg-handle]').forEach(handle=>{
   const idx=Number(handle.dataset.segHandle);
   handle.onpointerdown=ev=>{
    if(ev.button&&ev.button!==0)return;
    ev.preventDefault();
    const L=ch.segments[idx],R=ch.segments[idx+1];if(!L||!R)return;
    const orig=nums.slice(),combined=orig[idx]+orig[idx+1],minF=Math.min(12,Math.max(1,Math.floor(combined/4)));
    if(combined<=minF*2){toast('相邻两段已达到最短时长');return}
    if(handle.setPointerCapture)try{handle.setPointerCapture(ev.pointerId)}catch{}
    const barRect=bar.getBoundingClientRect(),segWidths=segs.map(s=>s.getBoundingClientRect().width);
    const startWL=segWidths[idx],startWR=segWidths[idx+1],pairW=startWL+startWR;
    const minPxL=Math.max(36,(minF/combined)*pairW),minPxR=Math.max(36,(minF/combined)*pairW);
    const startHandleX=handle.offsetLeft+handle.offsetWidth/2,startX=ev.clientX;
    segs.forEach((s,k)=>{s.style.flex='0 0 '+segWidths[k].toFixed(2)+'px';s.style.minWidth='0'});
    let curDx=0,curL=orig[idx],curR=orig[idx+1],rafId=0,dirty=false;
    const tip=document.createElement('div');tip.className='nle-drag-tip';bar.append(tip);
    handle.classList.add('dragging');bar.classList.add('is-dragging');document.body.classList.add('nle-resizing');
    const paintLive=()=>{
     rafId=0;const wL=startWL+curDx,wR=pairW-wL;
     segs[idx].style.flexBasis=wL.toFixed(2)+'px';segs[idx+1].style.flexBasis=wR.toFixed(2)+'px';
     tip.textContent=fmtFixed(curL/24)+'  /  '+fmtFixed(curR/24);
     const tipX=Math.max(66,Math.min(barRect.width-66,startHandleX+curDx));
     tip.style.transform='translate3d('+tipX.toFixed(1)+'px,0,0) translateX(-50%)';
    };
    paintLive();
    const onMove=mv=>{
     const clamped=Math.max(minPxL-startWL,Math.min(pairW-minPxR-startWL,mv.clientX-startX));
     if(Math.abs(clamped-curDx)<0.4)return;curDx=clamped;
     const ratio=(startWL+curDx)/pairW,snapSec=mv.shiftKey?0.1:0.5;
     let nextL=Math.round(((ratio*combined)/24)/snapSec)*snapSec*24;
     nextL=Math.round(Math.max(minF,Math.min(combined-minF,nextL)));
     curL=nextL;curR=combined-curL;dirty=true;
     if(!rafId)rafId=requestAnimationFrame(paintLive);
    };
    const finish=()=>{
     if(rafId){cancelAnimationFrame(rafId);rafId=0}
     window.removeEventListener('pointermove',onMove);window.removeEventListener('pointerup',finish);window.removeEventListener('pointercancel',finish);
     handle.classList.remove('dragging');bar.classList.remove('is-dragging');document.body.classList.remove('nle-resizing');tip.remove();
     if(!dirty||curL===orig[idx]){updateScopes();return}
     const nextNums=orig.slice();nextNums[idx]=curL;nextNums[idx+1]=curR;
     const mL=partMode(L),mR=partMode(R);
     if(mL==='manual'&&mR==='manual'){L.durationSeconds=+(curL/24).toFixed(2);R.durationSeconds=+(curR/24).toFixed(2)}
     else if(mL==='manual'){L.durationSeconds=+(curL/24).toFixed(2);if(mR==='ai')R.durationMode='auto';ch.segments.forEach((s,k)=>{if(partMode(s)!=='manual')s.weight=Math.max(0.1,+(nextNums[k]/24).toFixed(3))})}
     else if(mR==='manual'){R.durationSeconds=+(curR/24).toFixed(2);if(mL==='ai')L.durationMode='auto';ch.segments.forEach((s,k)=>{if(partMode(s)!=='manual')s.weight=Math.max(0.1,+(nextNums[k]/24).toFixed(3))})}
     else{if(mL==='ai')L.durationMode='auto';if(mR==='ai')R.durationMode='auto';ch.segments.forEach((s,k)=>{if(partMode(s)!=='manual')s.weight=Math.max(0.1,+(nextNums[k]/24).toFixed(3))})}
     saveTimes();
    };
    window.addEventListener('pointermove',onMove,{passive:true});window.addEventListener('pointerup',finish);window.addEventListener('pointercancel',finish);
   };
   handle.onkeydown=ev=>{
    if(ev.key!=='ArrowLeft'&&ev.key!=='ArrowRight')return;ev.preventDefault();
    const dir=ev.key==='ArrowRight'?1:-1,step=ev.shiftKey?24:12,orig=nums.slice(),combined=orig[idx]+orig[idx+1];
    const L=ch.segments[idx],R=ch.segments[idx+1],nextL=Math.max(12,Math.min(combined-12,orig[idx]+dir*step));
    if(nextL===orig[idx])return;const nextNums=orig.slice();nextNums[idx]=nextL;nextNums[idx+1]=combined-nextL;
    if(partMode(L)==='manual')L.durationSeconds=+(nextL/24).toFixed(2);if(partMode(R)==='manual')R.durationSeconds=+((combined-nextL)/24).toFixed(2);
    ch.segments.forEach((s,k)=>{if(partMode(s)!=='manual')s.weight=Math.max(0.1,+(nextNums[k]/24).toFixed(3))});
    saveTimes();
   };
  });
 }
 if(sub){
  $('#segmentName').onchange=ev=>{sub.name=ev.target.value.trim()||'分段';saveTimes()};$('#segmentCopy').oninput=ev=>{sub.script=ev.target.value;persist()};
  $('#dropSegment').onclick=()=>{ch.segments.splice(segmentIndex,1);segmentIndex=Math.min(segmentIndex,ch.segments.length-1);saveTimes()};
  panel.querySelectorAll('[data-move-seg]').forEach(b=>b.onclick=()=>{const j=segmentIndex+Number(b.dataset.moveSeg);[ch.segments[segmentIndex],ch.segments[j]]=[ch.segments[j],sub];segmentIndex=j;saveTimes()});
  panel.querySelector('[data-emode="ai"]').onclick=()=>chooseSegmentEffects(ch,sub).catch(err=>toast(err.message));
  panel.querySelector('[data-emode="manual"]').onclick=()=>{studioChat.stopSegment(scope,segmentIndex);effectRequests.delete(sub);effectErrors.delete(sub);sub.effectPick=null;persist();updateScopes()};
 }
}
async function suggestArrangement(mark=false){
 if(planningRequest)return planningRequest;
 if(mark&&!wantsAI()){
  for(const ch of p.chapters)if(partMode(ch)!=='manual')ch.durationMode='ai';
  if(!wantsAI())throw Error('各章时长都已锁定。先把需要调整的章节切到 AI 智选。');
  persist()
 }
 const layout=timeLayout();if(layout.error)throw Error(layout.error);
 if(!wantsAI())return;
 const basis=arrangementDraftKey();
 planningNote=sendModes.get()==='copy'?'指令复制后，在聊天发送即可开始规划。':'等待 AI 根据素材、文案和指定时长规划…';
 const request=(async()=>{const result=await studioChat.decision('arrangement',studioRequest());
  if(arrangementDraftKey()!==basis)throw Error('草稿在规划中已修改，请按新设置重新预览。');
  p.arrangement={...result,draftKey:basis};persist();planningNote='AI 方案已就绪，可查看各章和各段的时长与效果。';
 })();planningRequest=request;if(page==='studio')updateScopes();
 try{await request}catch(err){planningNote=err.message;throw err}finally{planningRequest=null;if(page==='studio')updateScopes()}
}
