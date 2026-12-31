'use strict';
// Only the current effect inspector uses 'reference'. The film always uses the ordered selection.
const highlightKey='langye.standalone.highlights.1';
let highlightData={items:[],jobs:[],highlightPresets:[]};
let highlightSubmitting=false,lastHighJobsSig='',highlightImportMessage='';
const blankHighlights=()=>({name:'',seconds:20,durationSource:'highlights',manualSeconds:20,aspect:'16:9',
  resolution:'1080p',brief:'',script:'',prompt:'',engine:'ai',media:[],reference:'',bodyReferences:[],
  bodyReferenceCuts:{},referenceChoices:{},picked:[],highlightMusic:'',generateCover:true,coverReferences:[]});
let highlightDraft=blankHighlights();
try{
  const saved=JSON.parse(localStorage.getItem(highlightKey)||'{}');
  Object.assign(highlightDraft,saved,{engine:'ai'});
  if(!Array.isArray(saved.bodyReferences))highlightDraft.bodyReferences=saved.reference?[saved.reference]:[];
  if(saved.seconds&&!saved.manualSeconds)highlightDraft.manualSeconds=saved.seconds;
}catch{}
function saveHighlightDraft(){localStorage.setItem(highlightKey,JSON.stringify(highlightDraft))}
async function addShelfHighlight(id){
  if(!highlightRooms.active)highlightRooms.select('highlights');
  if(!highlightRooms.active.manual)return highlightRooms.shelf(id);
  await waitFootage(highlightDraft);
  highlightData=await api('/api/state?workspace=highlights');
  const item=hItem(id),d=highlightDraft;
  if(!item)throw Error('未找到传入的击杀秀素材，请重新打开专区。');
  if(item.kind==='素材')d.media=[...new Set([...d.media,id])];
  else if(item.role==='音效')d.highlightMusic=id;
  else if(item.role==='击杀秀')d.bodyReferences=[...new Set([...d.bodyReferences,id])];
  reconcileHighlights();
  if(page==='highlights')drawHighlights();else location.hash='highlights';
  toast('击杀秀已选用「'+item.name+'」')
}
const hItem=id=>highlightData.items.find(m=>m.id===id);
const hPreset=()=>highlightData.highlightPresets.find(row=>row.id===highlightDraft.presetKey);
const hReferences=()=>highlightData.items.filter(m=>m.kind==='参考'&&m.role==='击杀秀');
function reconcileHighlights(){
  const d=highlightDraft,available=new Set(hReferences().map(m=>m.id));
  const keep=(list,test)=>[...new Set(Array.isArray(list)?list.filter(test):[])];
  d.media=keep(d.media,k=>hItem(k)?.kind==='素材');
  d.bodyReferences=keep(d.bodyReferences,k=>available.has(k));
  if(!d.bodyReferences.includes(d.reference))d.reference=d.bodyReferences[0]||'';
  if(hItem(d.highlightMusic)?.role!=='音效')d.highlightMusic='';
  if(!d.bodyReferenceCuts||typeof d.bodyReferenceCuts!=='object')d.bodyReferenceCuts={};
  if(!['highlights','media','manual'].includes(d.durationSource))d.durationSource='highlights';
  highlightFX.clean();
  d.referenceChoices=Object.fromEntries(Object.entries(d.referenceChoices).filter(([k,v])=>available.has(k)&&Array.isArray(v)));
  if(!hPreset())delete d.presetKey;
  saveHighlightDraft();
}
async function showHighlights(){
  highlightRooms.select('highlights');
  if(!highlightRooms.active.manual)return highlightRooms.mount();
  $('#workspace').innerHTML=h2('击杀秀专区','正在读取录像和作品…');
  try{
    const state=await api('/api/state?workspace=highlights');
    if(page!=='highlights'||!highlightRooms.active.manual)return;
    highlightData=state;reconcileHighlights();drawHighlights();
  }catch(err){
    if(page!=='highlights'||!highlightRooms.active.manual)return;
    $('#workspace').textContent='没有载入击杀秀。'+err.message;
    const retry=document.createElement('button');retry.className='small';retry.textContent='重新加载';retry.onclick=showHighlights;$('#workspace').append(retry);
  }
}
const kingManualNotes=[
  ['完整连招','保留进场、连招和离场，动作收势时再慢放。'],
  ['连续收割','追击时微加速，同一波连杀不中断，在最后一次本人击败处卡点。'],
  ['高光收尾','保留最后一波完整操作，把慢放和冲击留给尾拍。']
];
function drawHighlights(){
  if(page!=='highlights'||!highlightRooms.active?.manual)return;
  const d=highlightDraft;
  $('#workspace').innerHTML='<div class="kill-room hr-studio hr-manual-top" data-game="hok"><div class="hr-top"><div class="hr-title"><h1>击杀秀专区</h1>'+
    highlightRooms.gameTabs('hok')+'</div><div class="hr-actions">'+highlightRooms.kingModes(true)+'<button class="small" data-highlight-standard>剪辑标准</button><button class="small" data-h="works">本区作品 ↓</button></div></div></div>'+
  '<div class="desk highlights original-desk hr-king-manual" id="hr-board" role="tabpanel" aria-labelledby="hr-tab-hok"><div class="leftcol">'+
    '<section class="surface-card" id="hFootage"><div class="sectionhead"><div class="section-title"><h2>我的游戏录像</h2><small id="hSourceCount"></small></div><button class="textbtn" data-h="media">管理素材</button></div>'+
    '<button id="hFromQuick" type="button" class="small" hidden></button><div id="highSources"></div><input type="file" multiple accept="video/*,.mkv,image/*" hidden id="hFiles">'+
    '<button class="drop original-drop" id="hSourceDrop" data-h="footage"><strong>＋ 添加游戏录像</strong><span>可以拖入多条录像，图片可作辅助素材</span></button></section>'+
    '<section class="surface-card" id="highReferenceDesk"><div class="sectionhead"><div class="section-title"><h2>参考视频</h2><small id="hRefCount"></small></div><button class="textbtn" data-h="clear">清空选择</button></div>'+
    '<div id="hPresetBar" class="original-line"><select aria-label="击杀秀视频预设" id="hPresets"></select><button class="small" data-h="save">存为预设</button><button class="small" data-h="update">更新</button><button class="textbtn" data-h="delete">删除预设</button></div>'+
    '<div id="highRefs" class="film-rows"></div><input type="file" multiple accept="video/*,.mkv" hidden id="hRefsInput">'+
    '<div class="original-line"><button class="drop original-drop" id="hRefDrop" data-h="add">＋ 拖入或选择参考视频，可多选</button><button type="button" class="small" data-h="library">从已收录里选</button></div>'+
    '<p class="original-help">只借鉴剪法。点缩略图可以指定片段、节奏或转场，留空就看整条。</p>'+
    '<details class="preset-prompts"><summary>保存到预设的创作要求 <small>选填</small></summary><textarea id="hPrompt" aria-label="预设创作要求" placeholder="例如，先听原声，再让画面跟着鼓点切换。"></textarea></details></section>'+
    '<details class="h-advanced surface-card" id="highEffects"><summary>指定转场与效果 <small id="hEffectCount"></small></summary>'+
    '<label id="hFocusWrap">查看哪条参考的效果<select id="hFocus"></select></label>'+highlightFX.section()+'</details>'+
    '<section class="surface-card" id="hResults"><div class="sectionhead"><h2>本区作品</h2></div><div id="highJobs" aria-live="polite"></div></section></div>'+
    '<aside class="setup"><div class="sectionhead"><div class="section-title"><h2>成片设定</h2></div><span class="aspect" id="hSpec"></span></div>'+
    '<div id="hReadout" class="original-summary" aria-live="polite"></div><div class="original-launch"><button class="primary generate" data-h="generate"><span class="gen-label"><span>一键原创</span></span><b>↗</b></button></div>'+
    '<div id="highLatest" aria-live="polite"></div><div class="setup-group">'+
    '<label class="duration-source"><span>目标片长</span><select id="hDurationSource"><option value="highlights">自动精选</option><option value="media">跟随所选视频</option><option value="manual">自定秒数</option></select></label>'+
    '<div class="hr-manual-chips" role="group" aria-label="常用片长">'+[15,30,45,60].map(n=>'<button type="button" data-king-duration="'+n+'">'+n+' 秒</button>').join('')+'</div>'+
    '<input aria-label="自定秒数" type="number" min="0.001" id="hSeconds" step="any"><small class="hint" id="hDurDisplay"></small>'+
    '<div class="fields"><label>画幅<select id="hAspect"><option value="16:9">16∶9 横屏</option><option value="9:16">9∶16 竖屏</option><option value="1:1">1∶1 方形</option><option value="4:5">4∶5 社媒</option></select></label>'+
    '<label>清晰度<select id="hResolution"><option value="1080p">1080p</option><option value="720p">720p</option></select></label></div></div>'+
    '<div class="setup-group"><label for="hMusic">配乐 <small>选填</small></label><div class="original-line"><select id="hMusic"></select><input hidden type="file" id="hSong" accept="audio/*,video/*,.mkv,.flac,.m4a"><button type="button" class="small" data-h="music">添加配乐</button></div><audio id="hPlayer" controls hidden preload="none"></audio>'+
    '<label for="hBrief">王者剪法 <small>选填，可直接点选</small></label><div class="hr-manual-chips" role="group" aria-label="王者剪法">'+
    kingManualNotes.map(([title],i)=>'<button type="button" data-king-note="'+i+'">'+title+'</button>').join('')+'</div>'+
    '<textarea id="hBrief" placeholder="可以再补充具体要求，如保留这波回身反打。"></textarea>'+
    '<details class="preset-prompts" id="highExtra"><summary>作品名称、字幕和封面</summary><label for="hName">作品名称</label><input id="hName" maxlength="70" placeholder="默认使用第一条录像名">'+
    '<label for="hScript">字幕文案</label><textarea id="hScript" placeholder="填写需要出现在画面里的文字"></textarea>'+
    '<div class="cover-options"><label class="fx-auto make-cover"><input type="checkbox" id="hCover"><span>成片通过后生成横竖两张封面</span></label><button type="button" id="hCoverRefs" class="small">＋ 封面参考</button></div></details></div></aside></div>';
  highlightRooms.bindGames($('#workspace .kill-room'),highlightRooms.active);
  $('#hrBackToPanel').onclick=()=>{highlightRooms.active.manual=false;showHighlights()};
  $('#hFromQuick').onclick=()=>{
    if(highlightDraft!==d||!highlightRooms.active?.manual)return;
    const extra=quickKingMedia(d);
    if(!extra.length)return;
    d.media.push(...extra);saveHighlightDraft();highlightSourceInfo();
    toast('已加入 '+extra.length+' 条快剪录像，原来的选择已保留。');
  };
  document.querySelectorAll('#hr-board [data-king-duration]').forEach(b=>b.onclick=()=>{
    d.durationSource='manual';d.manualSeconds=Number(b.dataset.kingDuration);
    highlightDurationUI();saveHighlightDraft();
  });
  document.querySelectorAll('#hr-board [data-king-note]').forEach(b=>b.onclick=()=>{
    const text=kingManualNotes[Number(b.dataset.kingNote)][1],brief=$('#hBrief').value;
    const lines=brief?brief.split('\n'):[];
    const kept=lines.filter(line=>!kingManualNotes.some(([,note])=>note===line));
    if(!lines.includes(text))kept.push(text);
    d.brief=kept.join('\n');$('#hBrief').value=d.brief;
    saveHighlightDraft();highlightSummary();
  });
  for(const [id,key] of [['hName','name'],['hBrief','brief'],['hPrompt','prompt'],['hScript','script'],['hAspect','aspect'],['hResolution','resolution']]){
    const field=$('#'+id);field.value=d[key]||'';
    field.oninput=()=>{d[key]=field.value;saveHighlightDraft();highlightSummary()};
  }
  $('#highExtra').open=!!(d.name||d.script||d.generateCover);
  coverRefPicker.bind($('#hCoverRefs'),()=>d.coverReferences,next=>{d.coverReferences=next;saveHighlightDraft()});
  $('#hCover').checked=d.generateCover;$('#hCoverRefs').hidden=!d.generateCover;
  $('#hCover').onchange=ev=>{d.generateCover=ev.target.checked;$('#hCoverRefs').hidden=!d.generateCover;saveHighlightDraft()};
  for(const [selector,kind,targets] of [['#hFiles','media',['#hSourceDrop','#hFootage']],['#hRefsInput','reference',['#hRefDrop','#highReferenceDesk']],['#hSong','music',['[data-h=music]']]]){
    const field=$(selector);
    field.onchange=safe(()=>{const files=Array.from(field.files);field.value='';return importHighlights(kind,files)});
    for(const target of targets)bindFileDrop($(target),files=>importHighlights(kind,Array.from(files)));
  }
  $('#hDurationSource').onchange=ev=>{
    d.durationSource=ev.target.value;
    if(d.durationSource==='manual')d.manualSeconds=d.seconds>0?d.seconds:20;
    highlightDurationUI();saveHighlightDraft()
  };
  $('#hSeconds').oninput=ev=>{d.manualSeconds=ev.target.valueAsNumber;highlightDurationUI(true);saveHighlightDraft()};
  $('#hFocus').onchange=ev=>{d.reference=ev.target.value;saveHighlightDraft();highlightFX.mounted()};
  $('#hMusic').onchange=ev=>{d.highlightMusic=ev.target.value;saveHighlightDraft();highlightMusic()};
  $('#hPresets').onchange=ev=>loadHighlightPreset(ev.target.value);
  $('#highEffects').ontoggle=()=>{if($('#highEffects')?.open)highlightFX.mounted()};
  sendModes.bind($('[data-h=generate]'),'击杀秀原创');
  window.filmDesk?.mount(true);
  highlightSourceInfo();highlightMusic();paintHighlightReferences();paintHighlightJobs();
  videoPresets.working($('[data-h=generate]'),highlightSubmitting);
}
function highlightSummary(){
  if(!$('#hReadout'))return;
  const d=highlightDraft,files=d.media.map(hItem).filter(m=>m?.seconds);
  document.querySelectorAll('#hr-board [data-king-note]').forEach(b=>{
    b.setAttribute('aria-pressed',String(String(d.brief||'').split('\n').includes(kingManualNotes[Number(b.dataset.kingNote)][1])));
  });
  $('#hSpec').textContent=d.aspect+' · '+d.resolution;
  const duration=d.seconds>0?(d.durationSource==='highlights'?'最多 ':'')+secLabel(d.seconds):'检查片长';
  $('#hReadout').textContent=highlightImportMessage||(files.length?files.length+' 条录像 · '+(d.bodyReferences.length?d.bodyReferences.length+' 条参考':'自主设计')+' · '+duration:'先添加你的游戏录像，参考和提示词都可以留空');
  $('[data-h=save]').disabled=!d.bodyReferences.length&&!d.picked.length&&!d.prompt.trim();
}
function highlightDurationUI(typing=false){
  if(!$('#hDurationSource'))return;
  const d=highlightDraft,total=d.media.reduce((n,k)=>n+(Number(hItem(k)?.seconds)||0),0);
  const manual=d.durationSource==='manual',auto=d.durationSource==='highlights';
  d.seconds=manual?d.manualSeconds:total;
  $('#hDurationSource').value=d.durationSource;$('#hSeconds').hidden=!manual;
  document.querySelectorAll('#hr-board [data-king-duration]').forEach(b=>
    b.setAttribute('aria-pressed',String(manual&&d.seconds===Number(b.dataset.kingDuration))));
  if(!typing)$('#hSeconds').value=manual&&Number.isFinite(d.seconds)?d.seconds:'';
  $('#hDurDisplay').textContent=auto?'AI 按高光内容决定片长，可用完整录像。':manual?'按你指定的片长制作。':'按所有录像合计时长制作。';
  if(manual&&total&&d.seconds>total+.12)$('#hDurDisplay').textContent='已超过录像总长 '+secLabel(total)+'，建议缩短，避免重复镜头。';
  highlightSummary();
}
function quickKingMedia(d){
  const room=highlightRooms.active;
  if(room?.game!=='hok'||!room.manual)return [];
  return room.clips.map(m=>m.id).filter(id=>{
    const item=hItem(id);
    return item?.kind==='素材'&&item.seconds>0&&!d.media.includes(id)&&!d.bodyReferences.includes(id);
  });
}
function highlightSourceInfo(){
  if(!$('#highSources'))return;
  const incoming=quickKingMedia(highlightDraft),reuse=$('#hFromQuick');
  reuse.hidden=!incoming.length;reuse.textContent='＋ 沿用快剪的 '+incoming.length+' 条录像';
  const selected=highlightDraft.media.map(hItem).filter(Boolean);
  $('#hSourceCount').textContent=selected.length?'已选 '+selected.length+' 份':'';
  $('#highSources').innerHTML=selected.length?'<div class="film-rows">'+selected.map(m=>filmCard(m,false)).join('')+'</div>':'';
  $('#hSourceDrop').classList.toggle('compact',!!selected.length);
  $('#hSourceDrop strong').textContent=selected.length?'＋ 继续添加录像':'＋ 添加游戏录像';
  highlightDurationUI();
}
function filmCard(m,ref){
  const cut=ref&&highlightDraft.bodyReferenceCuts[m.id];
  const tag=cut?cut.start+'–'+cut.end+' 秒':m.seconds?secLabel(m.seconds):'图片';
  const action=ref?'data-range':'data-hview';
  return '<article class="original-film"><button '+action+'="'+e(m.id)+'" title="'+e(m.name)+'"><img loading="lazy" alt="" src="/api/poster/'+encodeURIComponent(m.id)+'"><strong>'+e(m.name)+'</strong><small>'+e(tag)+(ref?' · '+(cut?.note?'已写要求':'选片段'):'')+'</small></button>'+
    '<button class="remove-film" aria-label="移除 '+e(m.name)+'" '+(ref?'data-hpick':'data-unpick')+'="'+e(m.id)+'">×</button></article>';
}
function highlightMusic(){
  const d=highlightDraft,player=$('#hPlayer');
  $('#hMusic').replaceChildren(new Option('以游戏原声为主',''),...highlightData.items.filter(m=>m.role==='音效').map(m=>new Option(m.name,m.id)));
  $('#hMusic').value=d.highlightMusic;
  player.pause();player.hidden=!d.highlightMusic;
  if(d.highlightMusic)player.src='/api/clip/'+encodeURIComponent(d.highlightMusic);else player.removeAttribute('src');
}

function paintHighlightReferences(){
  const d=highlightDraft;
  $('#hRefCount').textContent=d.bodyReferences.length?'已选 '+d.bodyReferences.length+' 条':'可选';
  $('#highRefs').innerHTML=d.bodyReferences.map(hItem).filter(Boolean).map(m=>filmCard(m,true)).join('');
  $('[data-h=clear]').hidden=!d.bodyReferences.length;
  const menu=$('#hPresets');
  menu.replaceChildren(new Option(highlightData.highlightPresets.length?'选择已保存的剪法':'还没有保存的预设',''),
    ...highlightData.highlightPresets.map(x=>new Option(x.name,x.id)));
  menu.disabled=!highlightData.highlightPresets.length;menu.value=hPreset()?.id||'';
  $('[data-h=update]').hidden=$('[data-h=delete]').hidden=!hPreset();
  $('[data-h=library]').hidden=!hReferences().length;
  if(!d.bodyReferences.includes(d.reference))d.reference=d.bodyReferences[0]||'';
  $('#hFocusWrap').hidden=d.bodyReferences.length<2;
  $('#hFocus').replaceChildren(...d.bodyReferences.map(hItem).filter(Boolean).map(m=>new Option(m.name,m.id)));
  $('#hFocus').value=d.reference;
  $('#hPrompt').value=d.prompt;
  refreshHighlightEffects();if($('#highEffects').open)highlightFX.mounted();
  saveHighlightDraft();highlightSummary();
}
function refreshHighlightEffects(){
  if(!$('#hEffectCount'))return;
  const d=highlightDraft;
  const n=d.picked.length+d.bodyReferences.reduce((count,k)=>count+(d.referenceChoices[k]?.length||0),0);
  $('#hEffectCount').textContent=n?'已指定 '+n+' 项':'按动作自动设计';
  highlightSummary();
}
function highlightLibrary(){
  const selected=new Set(highlightDraft.bodyReferences);
  modal('选择参考视频','<div class="form"><p>可多选。勾选后按选择顺序加入本片。</p><div class="film-rows">'+hReferences().map(m=>
    '<article class="original-film"><button aria-pressed="'+selected.has(m.id)+'" data-library-pick="'+e(m.id)+'"><img loading="lazy" alt="" src="/api/poster/'+encodeURIComponent(m.id)+'"><strong>'+e(m.name)+'</strong><small>'+e(secLabel(m.seconds))+'</small></button></article>'
  ).join('')+'</div><div class="formfooter"><button class="primary" id="hConfirmRefs"></button></div></div>');
  const apply=$('#hConfirmRefs'),paint=()=>{apply.textContent='使用选中的 '+selected.size+' 条'};
  paint();
  for(const b of $$('[data-library-pick]'))b.onclick=()=>{
    const key=b.dataset.libraryPick;
    if(selected.has(key))selected.delete(key);else selected.add(key);
    b.setAttribute('aria-pressed',selected.has(key));paint()
  };
  apply.onclick=()=>{highlightDraft.bodyReferences=[...selected];close();paintHighlightReferences()}
}
async function importHighlights(kind,files){
  if(!files.length)return;
  if(kind==='music'&&files.length>1)throw Error('一次请选择一首配乐。');
  const draft=highlightDraft,errors=[];
  const status=text=>{highlightImportMessage=text;if(page==='highlights')highlightSummary()};
  const update=(file,i,info)=>status('正在导入 '+(i+1)+' / '+files.length+' · '+(info.phase==='processing'?'读取文件中':info.pct+'%'));
  try{
    status('正在准备 '+files.length+' 个文件…');
    if(kind==='media'){
      await importFootage(files,'highlights',update);
    }else{
      await keepUpload(draft,async()=>{
        for(const [i,file] of files.entries()){
          try{
            const q=new URLSearchParams({workspace:'highlights',name:file.name,kind:'参考',role:kind==='music'?'音效':'击杀秀'});
            const m=await uploadFile('/api/upload?'+q,file,info=>update(file,i,info));
            if(!hItem(m.id))highlightData.items.push(m);
            if(kind==='music')draft.highlightMusic=m.id;
            else if(!draft.bodyReferences.includes(m.id))draft.bodyReferences.push(m.id);
            saveHighlightDraft();
          }catch(error){errors.push(file.name+' · '+error.message)}
        }
        if(errors.length)throw Error(errors.join('。'));
      });
    }
  }finally{
    status('');
    if(page==='highlights'&&$('#hSourceDrop')){
      highlightSourceInfo();highlightMusic();paintHighlightReferences();
    }
  }
}
function highlightSelection(){
  const d=highlightDraft,keys=d.bodyReferences;
  const picked=map=>Object.fromEntries(keys.filter(k=>map[k]).map(k=>[k,map[k]]));
  return {workspace:'highlights',creative:{enabled:true,prompt:d.prompt},bodyReferences:[...keys],
    bodyReferenceCuts:picked(d.bodyReferenceCuts),referenceChoices:picked(d.referenceChoices),mix:highlightFX.settings().mix};
}
function loadHighlightPreset(key){
  const row=highlightData.highlightPresets.find(x=>x.id===key),d=highlightDraft;
  const shared=Object.values(row?.mix||{}).flat();
  if(row&&[...row.bodyReferences,...shared].some(id=>!hItem(id))){
    $('#hPresets').value=hPreset()?.id||'';
    toast('预设中有已移除的参考或效果，请重新收录。当前选择已保留。');return
  }
  d.bodyReferences=[...row?.bodyReferences||[]];d.reference=d.bodyReferences[0]||'';
  window.filmDesk?.restore(d,row);
  d.bodyReferenceCuts=structuredClone(row?.bodyReferenceCuts||{});
  d.referenceChoices=structuredClone(row?.referenceChoices||{});
  d.picked=shared.map(id=>'media:'+id);d.prompt=row?.creative?.prompt||'';d.presetKey=key;
  paintHighlightReferences();window.filmDesk?.status();
}
async function saveHighlightPreset(update){
  await waitFootage(highlightDraft);
  const prev=update?hPreset():null;
  modal(update?'更新击杀秀预设':'保存击杀秀预设','<form class="form" id="hSave"><label>预设名称<input name="name" required maxlength="60"></label>'+
    '<p class="hint">保存参考片段、手选效果、预设要求、字幕和配乐偏好。录像、指定的曲目和本次原声锁定只用于这条作品。</p>'+
    '<div role="status"></div><div class="formfooter"><button class="primary">保存</button></div></form>');
  const form=$('#hSave'),input=form.elements.name;
  input.value=(prev?.name||hItem(highlightDraft.bodyReferences[0])?.name||'我的击杀秀剪法').slice(0,60);input.select();
  form.onsubmit=async ev=>{
    ev.preventDefault();const b=ev.submitter;b.disabled=true;
    try{
      const out=await api('/api/video-presets/save',{...highlightSelection(),presetStyle:window.filmDesk?.presetStyle(highlightDraft),name:input.value.trim(),id:prev?.id,revision:prev?.revision});
      highlightData.highlightPresets=out.presets;highlightDraft.presetKey=out.id;
      close();paintHighlightReferences();toast('击杀秀预设已保存。')
    }catch(error){form.querySelector('[role=status]').textContent=error.message}
    finally{b.disabled=false}
  };
}
function deleteHighlightPreset(){
  const row=hPreset();if(!row)return;
  confirmModal('删除击杀秀预设','只移除「'+row.name+'」这套搭配，保留参考、作品和当前选择。','删除预设',async()=>{
    highlightData.highlightPresets=await api('/api/video-presets/remove',{workspace:'highlights',id:row.id,revision:row.revision});
    delete highlightDraft.presetKey;paintHighlightReferences()
  });
}
function paintHighlightJobs(poll=false){
  const area=$('#highJobs');if(!area)return;
  const jobs=highlightData.jobs,sig=JSON.stringify(jobs);
  if(poll&&sig===lastHighJobsSig)return;
  lastHighJobsSig=sig;
  const latest=$('#highLatest');
  if(!jobs.length||!videoPresets.progress(latest,jobs[0],true))latest.replaceChildren();
  area.innerHTML=jobs.length?'<div class="works-list">'+jobs.map(j=>{
    const cls=jobStatusClass(j.status),id=e(j.id);
    const actions=j.result?'<button class="small" data-hresult="'+id+'">'+(previewOnly(j)?'复看候选':'播放成片')+'</button>'+
       coverButton(j)+'<button class="small" data-reveal-job="'+id+'">打开位置</button><a class="primary small-cta" href="/api/result/'+id+'?download">保存 MP4</a>':
       '<button class="small" data-chat-task="'+id+'">任务详情</button>';
    return '<article class="workrow workrow-'+cls+'">'+workThumbHTML(j,'data-hresult')+'<div class="info"><div class="work-top"><strong>'+e(j.name)+'</strong><span class="status-pill '+cls+'">'+e(j.status)+'</span></div><p class="progressline">'+e(j.msg)+'</p></div><div class="work-actions">'+actions+
      (!j.result&&['待重试','失败'].includes(j.status)?'<button class="small" '+(j.original?'data-retry-job':'data-hreuse')+'="'+id+'">'+(j.original?'重试':'用新版重做')+'</button>':'')+
      (!j.result&&!['失败','待重试','已中止'].includes(j.status)?'<button class="small" data-cancel-job="'+id+'">停止接收</button>':'')+
      '<button class="icon-mini" data-rename-job="'+id+'" aria-label="重命名">✎</button><button class="icon-mini danger-ic" data-del-job="'+id+'" aria-label="删除作品">×</button></div></article>'
  }).join('')+'</div>':'<p class="empty">作品会保存在这里。制作时可以切到其他页面。</p>';
  bindWorkHovers(area)
}
async function refreshHighlightJobs(){
  if(!highlightRooms.active?.manual)return;
  const jobs=await api('/api/jobs?workspace=highlights');
  if(page!=='highlights'||!highlightRooms.active?.manual)return;
  highlightData.jobs=jobs;if(!$('#modal').open)paintHighlightJobs(true);
}
async function generateHighlights(){
  if(highlightSubmitting)return;
  highlightSubmitting=true;
  const button=$('[data-h=generate]');
  videoPresets.working(button,true);
  try{
    const d=highlightDraft;
    await waitFootage(d);
    if(page!=='highlights'||highlightDraft!==d||!highlightRooms.active?.manual)return;
    highlightDurationUI();
    const videos=d.media.map(hItem).filter(m=>m?.seconds);
    if(!videos.length){
      $('#hSourceDrop').focus();throw Error('请添加自己的游戏录像。参考视频只用来学习剪法。')
    }
    if(!Number.isFinite(d.seconds)||d.seconds<1/24){
      $('#hSeconds').focus();throw Error('请输入有效片长，至少一帧。')
    }
    const request={...highlightSelection(),name:d.name.trim()||(videos[0].name+' · 高光').slice(0,70),nameWasTyped:!!d.name.trim(),
      seconds:d.seconds,durationSource:d.durationSource,manualSeconds:d.manualSeconds,aspect:d.aspect,resolution:d.resolution,
      engine:'ai',personal:false,media:[...d.media],highlightMusic:d.highlightMusic,generateCover:!!d.generateCover,
      coverReferences:d.coverReferences||[],script:d.script,chapters:[{type:'击杀秀',name:'击杀秀',weight:1,refs:{},brief:d.brief}]};
    window.filmDesk?.apply(d,request);
    await studioChat.submitFilms([structuredClone(request)]);
  }finally{
    highlightSubmitting=false;
    if(page==='highlights'&&highlightRooms.active?.manual){
      videoPresets.working($('[data-h=generate]'),false);
      await refreshHighlightJobs().catch(()=>{})
    }
  }
}
function highlightResult(id,job=highlightData.jobs.find(x=>x.id===id)){
  if(!job?.result)return;
  modal(job.name,'<div class="resultsheet"><video class="viewer" src="/api/result/'+e(id)+'" controls autoplay playsinline></video>'+
    '<div class="refinfo"><p>击杀秀 · '+e(secLabel(job.result.seconds))+'</p>'+reviewDetails(job.result.highlightReview,'击杀秀审片')+
    '<button class="small" data-hreuse="'+e(id)+'">调整后再做一版</button>'+
    highlightEffectReport(job.result)+filmCoverBlock(job)+'<a class="primary" href="/api/result/'+e(id)+'?download">保存 MP4</a></div></div>');
  videoPresets.showReview(job);bindReviewJumps()
}
async function reuseHighlight(id){
  await waitFootage(highlightDraft);
  if(page==='works')highlightData=await api('/api/state?workspace=highlights');
  const r=await api('/api/recipe/'+id);
  if(r.workspace!=='highlights')throw Error('这条作品不在击杀秀专区。');
  const keys=[...(r.media||[]),...(r.bodyReferences||[]),r.refs?.['击杀秀'],...Object.values(r.mix||{}).flat(),r.highlightMusic].filter(Boolean);
  if(keys.some(k=>!hItem(k)))throw Error('原作品有素材已移除，当前草稿已保留。');
  const next={...blankHighlights(),media:r.media||[],bodyReferences:r.bodyReferences||[r.refs?.['击杀秀']].filter(Boolean),bodyReferenceCuts:r.bodyReferenceCuts||{},
     referenceChoices:r.referenceChoices||{},prompt:r.creative?.prompt||'',brief:r.chapters[0]?.brief||'',
     picked:Object.values(r.mix||{}).flat().map(k=>'media:'+k),name:(r.name||'高光').slice(0,62)+' · 新版'};
  for(const key of ['seconds','durationSource','manualSeconds','aspect','resolution','script','highlightMusic','generateCover','coverReferences',
                    'productionStyle','presetPolicy','subtitleMode','reviewBudget','keepSource','keepAudio','allowFx','allowMusic','referencePolicy']){
    if(r[key]!==undefined)next[key]=r[key]
  }
  if(r.highlightLength)next.durationSource=r.highlightLength;
  highlightRooms.select('highlights-hok');
  highlightRooms.active.manual=true;
  highlightDraft=next;reconcileHighlights();close();
  if(page==='works')location.hash='highlights';else{drawHighlights();$('#hBrief').focus()}
  toast('已载入剪法和原始录像。修改要求后再点击一键出片，旧作品会保留。')
}
function highlightEffectReport(result){
 const sources={library:'手选预设','ai-library':'AI 补选',reference:'参考片',film:'八血反打同款'};
 const events=[...(result.highlightEffects||[])];
 let offset=0;
 for(const ch of result.chapters||[]){
   for(const x of ch.soundEffects||[])events.push({name:x.name,at:x.timelineAt??x.at,source:'音效'});
   for(const x of ch.transitions||[])if(!x.id.startsWith('catalog:')&&!x.id.startsWith('ref-'))events.push({name:x.name,at:offset+x.at,source:'收录转场'});
   for(const role of ['文字','叠层'])if(ch.refs?.[role])events.push({name:ch.refs[role],at:offset,source:role+'参考'});
   offset+=ch.seconds||0;
 }
 const remaining=(result.unusedTransitions||[]).map(([,name])=>name);
 if(!events.length&&!remaining.length)return '';
 return '<details class="fx-report"><summary>查看成片用了哪些效果</summary>'+events.sort((a,b)=>a.at-b.at).map(x=>'<p>'+Number(x.at).toFixed(1)+' 秒 · '+e(x.name)+(x.skipped?'（跳过） '+e(x.skipped):'')+' <small>'+e(sources[x.source]||x.source)+(x.freezeAt!==undefined?' · '+Number(x.freezeAt).toFixed(2)+' 秒定格及快门':'')+'</small></p>').join('')+
   (remaining.length?'<p>可用切点不足，本次未使用 '+e(remaining.join('、'))+'</p>':'')+'</details>';
}
async function handleHighlightClick(ev){
  const button=ev.target.closest('button');if(!button||(page!=='highlights'&&!(page==='works'&&button.dataset.hreuse)))return;
  const d=button.dataset,h=highlightDraft;
  if('highlightStandard' in d){
    const content=(highlightData.productionStandard||$('#highlight-standard-text').textContent).trim().split(/\r?\n\s*\r?\n/).filter(line=>!line.startsWith('# '));
    modal('击杀秀剪辑标准','<article class="highlight-standard-copy"><p>逐条看录像和参考，试两种剪法。交付时可查看对应秒数、对照画面和最终取舍。</p>'+
      content.map(line=>line.startsWith('## ')?'<h3>'+e(line.slice(3))+'</h3>':'<p>'+e(line)+'</p>').join('')+'</article>');return
  }
  if(d.hreuse){
    const id=d.hreuse;
    return confirmModal('载入原作品','将替换当前击杀秀草稿，原作品和已存预设都会保留。','载入草稿',()=>reuseHighlight(id))
  }
  if(d.hresult)return highlightResult(d.hresult);
  if(d.hview){
    const m=hItem(d.hview);
    if(m)modal(m.name,m.seconds?'<video class="viewer" src="/api/clip/'+e(m.id)+'" controls autoplay playsinline></video>':'<img class="viewer" src="/api/clip/'+e(m.id)+'" alt="">');
    return
  }
  if(d.unpick){h.media=h.media.filter(k=>k!==d.unpick);mediaChanged(h,highlightData);highlightSourceInfo();return}
  if(d.hpick){h.bodyReferences=h.bodyReferences.filter(k=>k!==d.hpick);paintHighlightReferences();return}
  if(d.range){editReferenceRange(hItem(d.range),paintHighlightReferences,h);return}
  switch(d.h){
    case 'footage':return $('#hFiles').click();
    case 'media':return mediaDialog('highlights');
    case 'add':return $('#hRefsInput').click();
    case 'music':return $('#hSong').click();
    case 'library':return highlightLibrary();
    case 'clear':h.bodyReferences=[];paintHighlightReferences();return;
    case 'save':return saveHighlightPreset(false);
    case 'update':return saveHighlightPreset(true);
    case 'delete':return deleteHighlightPreset();
    case 'works':return $('#hResults').scrollIntoView({block:'center'});
    case 'generate':return generateHighlights()
  }
}
document.addEventListener('click',ev=>handleHighlightClick(ev).catch(error=>toast(error.message)));
