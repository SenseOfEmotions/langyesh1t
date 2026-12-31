'use strict';

window.videoPresets=(()=>{
  const sectionName={'片头':'片头','正文动效':'正文','片尾':'片尾'};
  function active(){
    return p.engine!=='local';
  }
  function settings(){
    if(!p.creative)p.creative={enabled:true,prompt:'',sections:{},name:''};
    if(p.engine!=='local')p.creative.enabled=true;
    return p.creative;
  }
  function exampleIds(project){
    return [...new Set([project.packagingSkill||project.creative?.example,...(project.creative?.examples||[])].filter(Boolean))];
  }
  function hasExample(id){
    return active()?exampleIds(p).includes(id):p.packagingSkill===id;
  }
  function changeExamples(ids){
    const cfg=settings();delete cfg.example;
    if(ids.length)p.packagingSkill=ids[0];else delete p.packagingSkill;
    cfg.examples=ids.slice(1);
  }
  function addExample(id){
    if(active())changeExamples([...new Set([...exampleIds(p),id])]);
    else p.packagingSkill=id;
  }
  function removeExample(id){
    if(active())changeExamples(exampleIds(p).filter(key=>key!==id));
    else delete p.packagingSkill;
  }
  function applyTo(draft){
    delete draft.presetKey;
    delete draft.matchSourceSize;
    if(!active()){delete draft.creative;return}
    const cfg=settings();
    draft.creative={...cfg,sections:Object.fromEntries(Object.entries(cfg.sections||{}).filter(([name])=>picksOf().includes(name)))};
    window.filmDesk?.apply(p,draft);
    draft.bodyDirection=p.bodyDirection||'';
    draft.bodyReferences=benchmarkIds(p);
    draft.bodyReferenceCuts=structuredClone(p.bodyReferenceCuts||{});
    if(!picksOf().includes('正文动效')&&p.packagingSkill)draft.creative.example=p.packagingSkill;
  }
  function provider(wrap,selected){
    const main=wrap.querySelector('.send-main');
    const high=main?.matches('[data-h="generate"]');
    if(!main||(!high&&!(main.matches('[data-action="generate"]')||main.id==='planRun')))return;
    const field=wrap.previousElementSibling;
    const original=high||active();
    const label=main.querySelector('.gen-label span')||main;
    const codex=selected.includes('codex');
    if(codex&&selected.length===1){
      label.textContent=original?'一键出片':'快速试剪';
    }
    if(field?.matches('.ai-recipients')){
      field.classList.add('original-provider');
      const legend=field.querySelector('legend');
      if(!legend.querySelector('button')){
        const toggle=document.createElement('button');toggle.type='button';toggle.className='textbtn';
        toggle.setAttribute('aria-expanded','false');toggle.textContent='更换';
        legend.append(toggle);
      }
      field.dataset.original=String(original);
      const direct=original&&((high?highlightDraft:p).productionStyle||'direct')==='direct';
      field.dataset.direct=String(direct);
      window.creatorModels.bind(field,selected);
      const note=wrap.parentElement.querySelector('.original-cost')||document.createElement('small');
      note.className='original-cost';
      note.textContent=codex?(direct?'自动备料，完成后检查音画。独立审片可在更多设置开启。':'未选聊天时自动新建。导演和独立审片分别使用模型额度。'):'按所选助手的设置创作';
      if(!note.isConnected)wrap.after(note);
    }
    if(main.getAttribute('aria-busy')==='true')label.textContent='正在准备素材…';
  }
  function working(button,busy){
    if(!button)return;
    if(busy){
      const label=button.querySelector('.gen-label span');
      button.dataset.previousLabel=label.textContent;button.disabled=true;
      button.setAttribute('aria-busy','true');label.textContent='正在准备素材…';
    }else{
      if(button.getAttribute('aria-busy')==='true'){
        button.querySelector('.gen-label span').textContent=button.dataset.previousLabel;
        button.removeAttribute('aria-busy');
      }
      button.disabled=false;
    }
  }
  function ensureReady(draft){
    if(!draft.creative?.enabled)return;
    if(draft.media?.length||draft.script?.trim()||draft.bodyDirection?.trim()||draft.openingAudio||
      draft.bodyAudio||draft.creative.prompt?.trim()||Object.values(draft.creative.sections||{}).some(x=>x.trim())||
      draft.bodyShots?.length||draft.chapters.some(c=>c.audioId||c.openingAudio||c.brief||c.textCopy))return;
    ($('#fdDrop')||$('#sourceButton'))?.focus();
    throw Error('先添加正片素材，或写下想创作的内容。参考视频只提供剪法。');
  }
  function progress(host,j,high=false){
    if(!j.original||!host)return false;
    const id=e(j.id),ready=!!j.result;
    const state=j.status==='等待当前对话'?'已发送':j.status;
    const retry=['失败','待重试'].includes(state);
    const since=Number(j.created);
    const elapsed=!ready&&!retry&&state!=='已中止'&&Number.isFinite(since)?
      '<time data-creator-start="'+since+'"></time>':'';
    const action=ready?'<button class="small" '+(high?'data-hresult':'data-result')+'="'+id+'">'+(previewOnly(j)?'复看候选':'播放成片')+'</button><button class="textbtn" data-reveal-job="'+id+'">打开位置</button>':
      '<button class="textbtn" data-chat-task="'+id+'">任务详情</button>'+
      (retry?'<button class="small" data-retry-job="'+id+'">重试</button>':state==='已中止'?'':'<button class="textbtn" data-cancel-job="'+id+'">停止接收</button>');
    host.innerHTML='<div class="original-progress"><div><strong>'+e(state)+'</strong><span>'+e(j.name)+'</span></div>'+
      '<p>'+e(j.msg)+elapsed+'</p><div>'+action+'</div></div>';
    updateClock();
    return true;
  }
  function updateClock(){
    if(document.hidden)return;
    for(const tag of document.querySelectorAll('time[data-creator-start]')){
      const seconds=Math.max(0,Math.floor(Date.now()/1000-Number(tag.dataset.creatorStart)));
      tag.textContent=' · 已用 '+Math.floor(seconds/60)+' 分 '+String(seconds%60).padStart(2,'0')+' 秒'
    }
  }
  window.setInterval(updateClock,1000);
  let workFilter='all';
  async function jobs(all){
    if(!all)return api('/api/jobs');
    const [normal,high]=await Promise.all([api('/api/jobs'),api('/api/jobs?workspace=highlights')]);
    return [...normal.map(x=>({...x,workspace:'studio'})),...high.map(x=>({...x,workspace:'highlights'}))]
      .sort((a,b)=>b.created-a.created);
  }
  function filterWorks(list){
    return workFilter==='all'?list:list.filter(x=>x.workspace===workFilter);
  }
  function workFilters(){
    const strip=document.createElement('div');strip.className='original-filters';
    for(const [key,name] of [['all','全部'],['studio','创作台'],['highlights','击杀秀']]){
      const btn=document.createElement('button');btn.className='small';btn.type='button';
      btn.textContent=name+' '+(key==='all'?data.jobs.length:data.jobs.filter(j=>j.workspace===key).length);
      btn.dataset.workFilter=key;btn.setAttribute('aria-pressed',String(workFilter===key));
      btn.onclick=()=>{workFilter=key;compareIds=[];works()};
      strip.append(btn)
    }
    $('#workspace .surface-card')?.prepend(strip)
  }
  function linkComparison(a,b,mute){
    b.muted=true;
    const control=document.createElement('button');control.type='button';control.className='small';
    let side=a,silent=false;
    function apply(){
      a.muted=silent||side!==a;b.muted=silent||side!==b;
      control.textContent=side===a?'听右版声音':'听左版声音';
      mute.textContent=silent?'恢复声音':'静音对比';
    }
    control.onclick=()=>{side=side===a?b:a;silent=false;apply()};
    mute.onclick=()=>{silent=!silent;apply()};
    mute.before(control);apply();
    for(const [current,other] of [[a,b],[b,a]]){
      current.addEventListener('volumechange',()=>{
        if(!current.muted){side=current;silent=false;apply()}
      });
      current.addEventListener('seeking',()=>{
        if(!other.readyState||Math.abs(current.currentTime-other.currentTime)<.09)return;
        if(current.currentTime<=other.duration)other.currentTime=current.currentTime;
      });
    }
    a.addEventListener('timeupdate',()=>{
      if(!a.paused&&!b.paused&&!a.seeking&&!b.seeking&&a.currentTime<b.duration&&Math.abs(b.currentTime-a.currentTime)>.16)
        b.currentTime=a.currentTime;
    });
  }
  function studioLaunch(){
    const bar=$('#aspectBar'),cta=$('.setup .cta-row');
    if(!bar||!cta)return;
    const setup=bar.closest('.setup');
    setup.classList.toggle('original-studio',active());
    if(!$('#studioQuick')){
      const quick=document.createElement('section');quick.id='studioQuick';
      const source=$('#sourceButton');
      bar.after(quick);
      quick.append($('#sourceLabel').closest('.labelrow'),source);
      if($('#suite-library-picker'))quick.append($('#suite-library-picker'));
      const readout=document.createElement('p');readout.className='original-summary';readout.id='studioReadout';
      quick.append(readout,cta,$('#latest'));
    }
    const count=benchmarkIds(p).length+exampleIds(p).length;
    const voice=p.bodyAudio&&item(p.bodyAudio),n=p.media.length+(voice?1:0);
    const length=voice&&!p.media.length&&p.durationSource!=='manual'?voice.seconds:p.seconds;
    const refs=count?count+' 条视频参考':p.referencePolicy==='none'?'只用本片素材':p.referencePolicy==='manual'?'不附加参考':'AI 挑选参考';
    $('#studioReadout').textContent=active()?(n||count?
      n+' 份素材 · '+refs+' · '+secLabel(length):'可只用正片，或直接写文案开始创作'):'';
  }
  function sourceLabel(button){
    if(!button||button.classList.contains('is-uploading'))return;
    const files=p.media.map(item).filter(Boolean);
    button.classList.toggle('original-source',!!files.length);
    if(!files.length){button.removeAttribute('title');return}
    const thumb=document.createElement('img'),label=document.createElement('span');
    thumb.src='/api/poster/'+encodeURIComponent(files[0].id);thumb.alt='';
    label.textContent=files[0].name;
    button.title=files.map(m=>m.name).join('、');
    const count=document.createElement('small');count.textContent='已选 '+files.length+' 份　＋';
    button.replaceChildren(thumb,label,count);
  }
  function current(){
    return (data.videoPresets||[]).find(row=>row.id===p.presetKey);
  }
  function referenceEditor(){
    const board=$('#videoPresetDesk');
    if(!board)return;
    const enabled=active();
    board.hidden=p.engine==='local'||!picksOf().length;
    board.querySelector('#creativeEnabled').checked=enabled;
    board.querySelector('.video-preset-body').hidden=!enabled;
    const lead=$('#studioLead');
    if(lead){
      lead.dataset.original??=lead.textContent;
    lead.textContent=enabled?(autoEditing()?'放入素材，点「一键出片」。AI 自动备料、编排和包装。':'你指定段落、剪法和保留项，其余交给 AI。'):lead.dataset.original;
      if(enabled&&!limitedScope())$('#studioHeading').textContent=autoEditing()?'自动出片':'手动编排';
    }
    const field=$('#benchmarkField');
    field.querySelector('summary')?.setAttribute('aria-label',enabled?'选择参考视频':'选择正文对标片');
    const drop=field.querySelector('.benchmark-drop');
    if(drop&&!field.querySelector('.ed-as-reference')){
      const btn=document.createElement('button');
      btn.type='button';btn.className='ed-as-reference';btn.textContent='从剪辑台选参考';
      btn.onclick=safe(event=>{event.stopPropagation();return window.filmDesk.pickReferences()});
      const place=field.querySelector('#benchmarkChosen')||drop;
      if(place.closest('label'))place.closest('label').after(btn);else place.before(btn);
    }
    if(drop?.firstChild?.nodeType===Node.TEXT_NODE)drop.firstChild.textContent=enabled?'拖入参考视频或点击选择，可多选':'把对标视频拖到这里，或点击选择';
    if(enabled){
      if(!board.contains(field))board.querySelector('.video-preset-input').append(field);
    }else if(board.contains(field)){
      $('#bodyVoice').before(field);
    }
    $('#bodyDirectionField').hidden=!enabled&&!picksOf().includes('正文动效');
    const text=$('label[for=bodyDirection]');
    if(text?.firstChild?.nodeType===Node.TEXT_NODE)text.firstChild.textContent=enabled?'本片要求 ':'正文制作要求 ';
    if(!enabled)return;
    const menu=$('#savedVideoPresets');
    menu.replaceChildren(new Option(current()?'新建搭配':'选择已保存的视频预设',''),...(data.videoPresets||[]).map(row=>new Option(row.name,row.id)));
    menu.value=current()?.id||'';
    $('#updateVideoPreset').hidden=!current();
    $('#manageVideoPreset').hidden=!current();
    const ch=board.querySelector('#chapterPrompts');
    ch.replaceChildren();
    const config=settings();
    const tabs=['通用',...picksOf()];
    for(const name of tabs){
      const label=document.createElement('label'),area=document.createElement('textarea');
      label.append(name==='通用'?'持续提示词':sectionName[name]+'要求');
      area.rows=name==='通用'?3:2;
      area.maxLength=name==='通用'?5000:1600;
      area.placeholder=name==='通用'?data.directorPrompt:'留空，由 AI 结合本片和参考决定';
      area.value=name==='通用'?config.prompt||'':config.sections?.[name]||'';
      area.oninput=()=>{
        if(name==='通用')config.prompt=area.value;
        else (config.sections||={})[name]=area.value;
        persist()
      };
      label.append(area);ch.append(label);
    }
  }
  function refresh(){
    const board=$('#videoPresetDesk');
    if(board)studioLaunch();
    if(!board||!active()||!board.querySelector('#selectedFilms'))return;
    const strip=board.querySelector('#selectedFilms');strip.replaceChildren();
    const selected=benchmarkIds(p).map(item).filter(Boolean);
    const demos=exampleIds(p).map(key=>data.packagingSkills?.find(s=>s.id===key)).filter(Boolean);
    selected.unshift(...demos.map(({id,name,preview,poster})=>({id,name,preview,poster})));
    for(const m of selected){
      const card=document.createElement('article'),image=document.createElement('img'),play=document.createElement('button');
      const remove=document.createElement('button'),title=document.createElement('span'),time=document.createElement('small');
      card.className='preset-film';play.type=remove.type='button';
      play.className='play-preset';play.setAttribute('aria-label','预览 '+m.name);
      play.title=m.preview?'播放示范片':'播放或指定参考片段';
      image.alt='';image.loading='lazy';image.src=m.poster||'/api/poster/'+encodeURIComponent(m.id);
      title.textContent=m.name;title.title=m.name;
      const cut=p.bodyReferenceCuts?.[m.id];
      time.textContent=m.preview?'预设示范':cut?cut.start+'–'+cut.end+' 秒':'完整视频 · '+secLabel(m.seconds);
      play.append(image,title,time);
      play.onclick=()=>{
        if(m.preview)modal(m.name,'<video class="viewer" controls autoplay playsinline src="'+e(m.preview)+'"></video>');
        else editReferenceRange(m,()=>{benchmarkField();refresh()})
      };
      remove.className='remove-preset';remove.textContent='×';remove.setAttribute('aria-label','移除 '+m.name);
      remove.onclick=()=>{
        if(m.preview){removeExample(m.id);updateScopes()}
        else{p.bodyReferences=benchmarkIds(p).filter(k=>k!==m.id);if(p.bodyReferenceCuts)delete p.bodyReferenceCuts[m.id]}
        persist();benchmarkField();refresh()
      };
      card.append(play,remove);strip.append(card);
    }
    $('#videoPresetCount').textContent=selected.length?'已选 '+selected.length+' 条':'';
    window.filmDesk?.status();
    $('#saveVideoPreset').disabled=!selected.length&&!current()&&!settings().prompt&&!Object.values(settings().sections||{}).some(Boolean);
  }
  function payload(name){
    const ids=benchmarkIds(p);
    return {name,creative:structuredClone(settings()),bodyReferences:ids,presetStyle:window.filmDesk?.presetStyle(p),
      packagingSkill:p.packagingSkill||'',
      bodyReferenceCuts:Object.fromEntries(Object.entries(p.bodyReferenceCuts||{}).filter(([k])=>ids.includes(k)))};
  }
  function load(id){
    const record=(data.videoPresets||[]).find(row=>row.id===id);
    if(!record){
      delete p.presetKey;
      p.creative={enabled:true,prompt:'',sections:{},name:''};
      p.bodyReferences=[];p.bodyReferenceCuts={};delete p.packagingSkill;
    }else{
      const missing=record.bodyReferences.filter(k=>!item(k)||p.media.includes(k));
      if(missing.length){
        toast('有 '+missing.length+' 条视频已移除或正在用作正片。请先核对素材。');
        $('#savedVideoPresets').value=current()?.id||'';return
      }
      if(exampleIds(record).some(key=>!data.packagingSkills?.some(s=>s.id===key))){
        toast('这套预设中的示范片暂时不可用。');$('#savedVideoPresets').value=current()?.id||'';return
      }
      p.presetKey=record.id;p.creative=structuredClone(record.creative);
      window.filmDesk?.restore(p,record);
      p.bodyReferences=record.bodyReferences.slice();p.bodyReferenceCuts=structuredClone(record.bodyReferenceCuts);
      if(record.packagingSkill)p.packagingSkill=record.packagingSkill;else delete p.packagingSkill;
    }
    persist();studio()
  }
  async function edit(update){
    await waitFootage(p);
    const original=update?current():null;
    const name=original?.name||item(benchmarkIds(p)[0])?.name||data.packagingSkills?.find(s=>s.id===p.packagingSkill)?.name||'我的视频预设';
    modal(update?'更新视频预设':'保存视频预设','<form class="form" id="videoPresetForm"><label>预设名称<input name="name" maxlength="60" required></label><p class="hint">保存参考、选段、创作要求、作品类型、字幕和配乐偏好。原片、分镜锁定和返修次数只用于这次制作。</p><div class="formstatus" role="status"></div><div class="formfooter"><button type="submit" class="primary">保存</button></div></form>');
    const form=$('#videoPresetForm'),field=form.elements.name;
    field.value=name.slice(0,60);field.focus();field.select();
    form.onsubmit=async ev=>{
      ev.preventDefault();const button=ev.submitter;button.disabled=true;
      try{
        const body=payload(field.value.trim());
        if(original)Object.assign(body,{id:original.id,revision:original.revision});
        const saved=await api('/api/video-presets/save',body);
        data.videoPresets=saved.presets;p.presetKey=saved.id;settings().name=current().name;
        persist();close();referenceEditor();refresh();toast('已保存「'+current().name+'」')
      }catch(err){form.querySelector('.formstatus').textContent=err.message}
      finally{button.disabled=false}
    }
  }
  function mount(){
    const board=$('#videoPresetDesk');if(!board)return;
    if(!board.querySelector('#creativeEnabled')){
      board.innerHTML='<div class="preset-header"><h2>参考视频 <small id="videoPresetCount"></small></h2>'+
      '<span class="preset-toggle"><input id="creativeEnabled" type="checkbox" hidden>自由原创</span></div>'+
        '<div class="video-preset-body"><div class="preset-bar"><select aria-label="选择视频预设" id="savedVideoPresets"></select>'+
        '<button type="button" class="small" id="commonFilmPresets">通用预设</button><button type="button" class="small" id="saveVideoPreset">存为预设</button><button type="button" class="small" id="updateVideoPreset">更新</button>'+
        '<button type="button" class="textbtn" id="manageVideoPreset">删除预设</button></div>'+
        '<div id="selectedFilms"></div><div class="video-preset-input"></div><p class="original-help">只借鉴剪法。点击已选视频可指定片段，存为预设后可以换素材再用。</p>'+
        '<details class="preset-prompts"><summary>追加要求 <small>选填</small></summary><div id="chapterPrompts"></div></details></div>';
      $('#commonFilmPresets').onclick=()=>window.filmDesk.catalogue();
      $('#savedVideoPresets').onchange=ev=>load(ev.target.value);
      $('#saveVideoPreset').onclick=safe(()=>edit(false));$('#updateVideoPreset').onclick=safe(()=>edit(true));
      $('#manageVideoPreset').onclick=()=>{
        const prior=current();if(!prior)return;
        confirmModal('删除视频预设','移除「'+prior.name+'」的搭配，素材仍留在库中。','删除预设',async()=>{
          data.videoPresets=await api('/api/video-presets/remove',{id:prior.id,revision:prior.revision});
          delete p.presetKey;settings().name='';persist();referenceEditor();refresh();
        });
      };
      $('#chapterPrompts').addEventListener('input',()=>{$('#saveVideoPreset').disabled=false})
    }
    referenceEditor();refresh();window.filmDesk?.mount()
  }
  function preflight(request){
    if(!request.creative?.enabled)return;
    const count=benchmarkIds(request).length+exampleIds(request).length;
    const note=document.createElement('p');note.className='hint';
    note.textContent=(count?'结合 '+count+' 条参考视频。':'')+
      (request.productionStyle==='direct'?'先按内容备料，成片后做本机音画检查。':'按选定的方式制作并独立复看。');
    $('#modalBody .plan-meta')?.after(note);
  }
  function showReview(job){
    if(job.result)window.aePolish?.offer(job);
    const review=job.result?.creativeReview;if(!review)return;
    const box=document.createElement('details');box.className='creative-review';
    const heading=document.createElement('summary');heading.textContent=['technical','opencode-technical'].includes(job.result.director?.verification)?'查看素材和剪辑取舍':'查看复看点和剪辑取舍';box.append(heading);
    const paragraph=(title,value)=>{
      if(!value)return;
      const line=document.createElement('p'),name=document.createElement('strong');
      name.textContent=title+'　';line.append(name,document.createTextNode(value));box.append(line)
    };
    const film=job.result.director;
    if(film){
      paragraph(film.verification==='opencode-technical'?(film.authorCheck?'创作助手自行复看':'本机音画检查'):
        film.verification==='technical'?'轻量直出 · 音画检查':'独立审片 · '+film.opinion.verdict,film.opinion.summary);
      if(film.supplies?.length){
        const names=xs=>xs.map(x=>x.name).join('、');
        paragraph('剪前备料',names(film.supplies.filter(x=>x.status!=='缺失')));
        paragraph('动画取用',names(film.supplies.filter(x=>x.used)));
        paragraph('未取到',names(film.supplies.filter(x=>x.status==='缺失')));
      }
      for(const row of film.opinion.issues||[])paragraph(row.at+' 秒 · '+row.severity,row.problem+'　'+row.fix);
      paragraph('实际用量',film.records.length+' 轮 · '+Math.round(film.seconds)+' 秒 · '+(film.totalTokens==null?'没有返回用量':(film.records.some(r=>!r.usage||r.usage.partial)?'已回报 ':'')+film.totalTokens.toLocaleString()+' Token'));
      const stages=new Map();
      for(const record of film.records){
        const role=record?.role||'本轮',n=record?.usage?.totalTokens;
        if(!Number.isSafeInteger(n)||n<0)continue;
        stages.set(role,(stages.get(role)||0)+n);
      }
      if(stages.size)paragraph('分步回报',Array.from(stages).sort((a,b)=>b[1]-a[1]).map(([k,n])=>k+' '+n.toLocaleString()+' Token').join('  ·  '));
      if(film.reusedEvidence>0)paragraph('本次返修','复用 '+film.reusedEvidence+' 份与上一轮一致的参考。');
      for(const [i,c] of film.concepts.entries())paragraph((i+1===film.winner?'已选 ':'方案 ')+(i+1)+' · '+c.concept,c.visual);
      paragraph('取舍',film.reason);
      paragraph('字幕',film.subtitleNote);
      paragraph('原声',film.audioLock);
      const renderer=film.rendering||film.runtime;
      if(renderer){
        const backend=renderer.acceleratedBoards||renderer.backend==='webgl2'&&renderer.meshes?'内置三维 · WebGL 2':renderer.backend==='layers'?'内置图层合成':
          renderer.meshes||renderer.softwareBoards?'内置三维 · 软件绘制':'内置逐帧绘制';
        paragraph('实际制作',backend+(renderer.fallback||film.runtime?.fallback?' · 已自动回退':''));
        if(renderer.reused)paragraph('局部替换','采用试镜原帧，共替换 '+renderer.replacedFrames+' 帧。');
      }
      paragraph('灵感来源',film.referenceStatus);
      for(const v of film.visualNotes||[])paragraph(v.state==='keep'?'供参考的做法':'提醒避开',v.name);
      for(const pass of film.passes||[]){
        for(const vote of pass.opinion?.trialChoices||[]){
          const span=pass.trials?.find(x=>x.index===vote.index);
          if(span)paragraph('试镜 '+secLabel(span.start)+'–'+secLabel(span.end),'审片倾向 '+vote.prefer+'　'+vote.reason);
        }
      }
      if(film.selectedTrials?.length)paragraph('选用局部 B',film.selectedTrials.map(k=>'第 '+(k+1)+' 处').join('、'));
      if(film.inspirations?.length)paragraph('参考片',film.inspirations.join('、'));
      if(film.passes?.length>1)for(const [index,turn] of film.passes.entries()){
        paragraph('第 '+(index+1)+' 轮 · '+turn.opinion.verdict,turn.opinion.summary)
      }
      for(const guide of film.presetUses||[])paragraph(guide.name+' · '+secLabel(guide.at),guide.use);
      const tools=document.createElement('div');tools.className='original-line';
      const status=document.createElement('p');status.setAttribute('role','status');
        for(const [action,label] of [['reveal','打开制作工程'],...(film.layerCount?[['blender','生成三维动字工程']]:[])]){
        const button=document.createElement('button');button.className='small';button.type='button';button.textContent=label;
        button.onclick=async()=>{
          button.disabled=true;status.textContent=action==='blender'?'正在本机生成 Blender 动字工程…':'正在打开…';
          try{
            const result=await api('/api/director-project',{id:job.id,action});
            status.textContent=action==='blender'?'已生成 '+result.name+'。点击「打开制作工程」查看。':film.openCreation?'已打开本片制作目录，可查看生成的工程和创作记录。':'根目录里有可编辑时间线。「制作」子目录中保留了剪点和文字的 AE 导入脚本。'
          }catch(err){status.textContent=err.message}finally{button.disabled=false}
        };
        tools.append(button)
      }
      window.motionNotes?.openWork(job,tools);
      box.append(tools,status);
    }
    for(const r of review.references||[])paragraph(r.id+' · '+r.at+' 秒',r.observed+'　'+r.adapted);
    for(const point of review.moments||[]){
      const row=document.createElement('p'),jump=document.createElement('button');
      jump.type='button';jump.className='small';jump.dataset.reviewAt=point.at;
      jump.textContent='▷ '+secLabel(point.at);
      row.append(jump,document.createTextNode(' '+point.seen+'　'+point.decision+(point.source?'（'+point.source+' · '+point.sourceAt+' 秒）':'')));
      jump.addEventListener('click',()=>$('#modalBody video.viewer')?.scrollIntoView({block:'center'}));
      box.append(row);
    }
    const compare=job.result.creativeComparison;
    if(compare){
      const img=document.createElement('img');
      img.src='/api/creator-comparison/'+encodeURIComponent(job.id);img.loading='lazy';
      img.alt='同一动作的两种剪法，上排为成片，下排为备选。';
      paragraph('剪法对照','上排 A 是成片，下排 B 是备选。');box.append(img)
    }
    paragraph('画面',review.picture);paragraph('声音',review.sound);paragraph('改动',review.changes);
    $('#modalBody .resultsheet video')?.after(box);
  }
  return {active,applyTo,provider,refresh,mount,preflight,showReview,hasExample,addExample,removeExample,
    working,ensureReady,progress,jobs,filterWorks,workFilters,linkComparison,sourceLabel}
})();
