'use strict';

// Reuse the project template's controls and listeners. Presentation state never goes into a film request.
window.creatorWorkspace=(()=>{
  // A mode change can finish before the live button sizes have settled.
  // Watch the two actual buttons so the original sliding highlight follows them.
  let modeSize;
  function trackMode(chooser){
    modeSize?.disconnect();
    if(!chooser||typeof ResizeObserver==='undefined')return;
    const refresh=()=>{
      const glider=chooser.querySelector('.seg-glider');
      const on=chooser.querySelector('button[aria-pressed=true]');
      if(!chooser.isConnected||!glider||!on?.offsetWidth)return;
      glider.style.width=on.offsetWidth+'px';
      glider.style.height=on.offsetHeight+'px';
      glider.style.transform='translate('+on.offsetLeft+'px,'+on.offsetTop+'px)';
    };
    modeSize=new ResizeObserver(refresh);
    modeSize.observe(chooser);
    for(const button of chooser.querySelectorAll('button'))modeSize.observe(button);
  }
  const openPanels=new WeakMap();
  const node=(tag,cls='',text='')=>Object.assign(document.createElement(tag),{className:cls,textContent:text});
  const setText=(el,value)=>{if(el&&el.textContent!==value)el.textContent=value};
  const any=list=>Object.values(list||{}).some(v=>Array.isArray(v)?v.length:!!v);
  const label=k=>k==='正文动效'?'正文':k;
  // Only infer dimensions on new footage. Prior drafts keep their export choices.
  const frames=new WeakMap();
  function outputFor(width,height){
    if(!(width>0&&height>0))return null;
    const ratio=width/height;
    const choices=[['16:9',16/9],['9:16',9/16],['1:1',1],['4:5',4/5]];
    const distance=v=>Math.abs(Math.log(ratio/v[1]));
    const aspect=choices.reduce((best,v)=>distance(v)<distance(best)?v:best)[0];
    return {aspect,resolution:Math.min(width,height)>=1080?'1080p':'720p'}
  }
  function syncOutput(project){
    const button=$('#cxMatch');
    if(!button)return;
    const first=project.media.map(item).find(m=>m?.seconds>0&&m.kind==='素材');
    const active=!!project.matchSourceSize;
    button.setAttribute('aria-pressed',String(active));
    const old=frames.get(project);
    if(!active||!first){
      if(old)frames.delete(project);
      setText(button,active?'自动匹配 · 等待视频':'跟随首条视频的画幅和清晰度');
      return
    }
    if(first.id===old?.id){setText(button,old.caption);return}
    const intent={id:first.id,caption:'正在读取视频画幅…'};
    frames.set(project,intent);setText(button,intent.caption);
    // waitFootage waits for this same queue before preflight or submission.
    keepUpload(project,async()=>{
      if(frames.get(project)!==intent)return;
      const size=await new Promise(resolve=>{
        const video=document.createElement('video');
        const finish=out=>{
          clearTimeout(timer);video.onerror=video.onloadedmetadata=null;
          video.removeAttribute('src');video.load();resolve(out)
        };
        const timer=setTimeout(()=>finish(null),3500);
        video.preload='metadata';video.muted=true;
        video.onloadedmetadata=()=>finish(outputFor(video.videoWidth,video.videoHeight));
        video.onerror=()=>finish(null);
        video.src='/api/clip/'+encodeURIComponent(first.id)
      });
      if(frames.get(project)!==intent||!project.matchSourceSize||p!==project||!project.media.includes(first.id))return;
      intent.caption=size?'已跟随首条视频 · 点击改为固定':'未读到画幅，沿用当前设置';
      if(size){
        Object.assign(project,size);persist();
        if(page==='studio'&&$('#aspectBadge'))aspectUI()
      }
      if(page==='studio')setText($('#cxMatch'),intent.caption)
    }).catch(err=>toast(err.message))
  }
  function describe(project,parts,refs,profile,format){
    const chapters=(project.chapters||[]).filter(c=>parts.includes(c.type));
    const rows=chapters.flatMap(c=>[c,...(c.segments||[])]);
    const shots=parts.includes('正文动效')?project.bodyShots?.length||0:0;
    const fixed=rows.filter(c=>c.durationMode==='manual'||(!c.durationMode&&c.durationSeconds!=null)).length;
    const cuts=refs.filter(id=>project.bodyReferenceCuts?.[id]);
    const notes=[];
    if(cuts.length===1){
      const cut=project.bodyReferenceCuts[cuts[0]];
      notes.push('参考 '+format(cut.start)+'–'+format(cut.end))
    }else if(cuts.length)notes.push(cuts.length+' 个参考选段');
    if(fixed)notes.push('锁定 '+fixed+' 段时长');
    if(shots)notes.push('指定 '+shots+' 个分镜');
    if(project.keepSource||shots)notes.push('保留顺序');
    if(project.keepAudio)notes.push('锁定原声');
    if(!project.keepAudio&&project.allowMusic===false)notes.push('无配乐');
    if(!project.keepAudio&&project.allowFx===false)notes.push('无音效');
    if(project.subtitleMode==='keep')notes.push('保留现有字幕');
    if(project.productionStyle==='quick')notes.push('快速试剪');
    if((project.productionStyle||'direct')==='direct')notes.push('轻量直出');
    if(project.presetPolicy==='strict')notes.push('严格参考');
    if(project.filmType&&project.filmType!=='自动识别')notes.push(project.filmType);
    if(project.personal&&profile&&project.referencePolicy!=='none')notes.push(profile.name);
    if(!project.personal)notes.push('不用个人偏好');
    if(!refs.length&&!project.packagingSkill&&!project.creative?.examples?.length){
      if(project.referencePolicy==='none')notes.push('只看本次素材');
      else if(project.referencePolicy==='manual')notes.push('只用手选参考');
      else if(project.referencePolicy==='favorites')notes.push('只从收藏匹配');
      else if(project.referencePolicy==='explore')notes.push('跨题材找灵感')
    }
    const custom=[project,...rows].some(c=>any(c.mix)||any(c.refs)||any(c.textStyles)||any(c.techniques)||c.effectPick);
    if(custom)notes.push('已指定搭配');
    const scope=parts.length===3?'整片':parts.length?parts.map(label).join(' + '):'请选择章节';
    const duration=project.durationSource==='manual'?'自定 '+format(project.seconds):
      project.durationSource==='voice'?'跟随音频 · '+format(project.seconds):
      project.media?.length||project.bodyAudio?format(project.seconds):'跟随素材';
    const written=project.creative?.prompt?.trim()||parts.some(k=>project.creative?.sections?.[k]?.trim());
    const copy=[project.script?.trim()?'有文案':'',project.bodyAudio&&parts.includes('正文动效')?'有口播':'',
      project.generateCover===false?'不做封面':project.coverReferences?.length?'有封面参考':''].filter(Boolean);
    return {scope,duration,notes,written:!!written,copy:copy.join(' · ')}
  }
  // The same frame boundaries as the chapter ruler, including the selected body segment.
  function interval(layout,i,j){
    const range=layout?.ranges?.[i];
    if(!range||layout.error)return null;
    if(j<0)return range;
    const steps=layout.segments?.[i];
    if(!steps?.[j])return null;
    const start=range[0]+steps.slice(0,j).reduce((sum,v)=>sum+v,0)/24;
    return [start,start+steps[j]/24]
  }
  function mount(desk,project){
    if(desk.classList.contains('cx-desk'))return;
    document.documentElement.toggleAttribute('data-creator-embedded',window.self!==window.top);
    const manual=project.editMode==='manual',hero=desk.previousElementSibling;
    const aside=desk.querySelector('.setup'),left=desk.querySelector('.leftcol');
    const source=$('#fdSource'),board=$('#videoPresetDesk'),quick=$('#studioQuick');
    const mode=manual?'manual':'auto';
    if(project.matchSourceSize===undefined){
      project.matchSourceSize=!project.media.length&&!project.name&&project.aspect==='16:9'&&project.resolution==='1080p'
    }
    const barSize=$('#aspectBar');
    const match=node('button','small');match.type='button';match.id='cxMatch';
    match.onclick=()=>{project.matchSourceSize=!project.matchSourceSize;syncOutput(project);persist()};
    barSize.prepend(match);
    barSize.addEventListener('click',ev=>{
      if(ev.target.closest('[data-aspect],[data-resolution]')){
        project.matchSourceSize=false;syncOutput(project)
      }
    });
    if(!openPanels.has(project))openPanels.set(project,{auto:{},manual:{}});
    const states=openPanels.get(project)[mode];
    function remember(panel,key,initial=false){
      panel.open=states[key]??initial;
      panel.addEventListener('toggle',()=>{states[key]=panel.open});
      return panel
    }
    function group(key,title,initial=false){
      const panel=node('details','cx-options'),summary=node('summary');
      panel.id='cx'+key;
      summary.append(node('span','',title),node('small'));
      panel.append(summary);return remember(panel,key,initial)
    }
    desk.classList.add('cx-desk','cx-'+mode);hero.classList.add('cx-hero');
    trackMode(hero.querySelector('.mode-choice'));
    const head=hero.querySelector('.head-actions');
    const standard=$('#studioAnimationStandard');
    const picks=hero.querySelector('.output-range'),empty=$('#pickSectionsHint');
    const existing=source.querySelector('[data-action=media]');
    const sources=node('div','cx-sources');sources.id='cxSources';
    const imports=source.querySelector('.editor-import');
    const library=$('#suite-library-picker');
    existing.textContent='已导入素材';
    sources.append(existing);if(library)sources.prepend(library);
    if(imports)sources.append(imports);
    source.append(sources);
    source.querySelector('.sectionhead').append(node('small','cx-source-count'));
    const reference=node('button','textbtn cx-shortcut','参考视频 ↓');
    reference.type='button';
    reference.onclick=()=>board.scrollIntoView({block:'start'});
    source.querySelector('.sectionhead').append(reference);
    // Keep the independent film picker for legacy mode; both modern modes use the same active tray.
    quick.querySelector('#sourceButton').hidden=true;
    quick.querySelector('.labelrow').hidden=true;
    const brief=$('#bodyDirectionField');
    brief.classList.add('cx-brief');
    const input=$('#bodyDirection');input.rows=3;
    input.placeholder='例如，保留开场加载，讲转线时用地图演示。';
    quick.before(brief);
    const options=group('Length',manual?'片长与名称':'制作范围与片长');
    if(!manual)options.append(picks,empty);
    if(!picksOf().length)options.open=true;
    const length=$('#title').closest('.setup-group');
    options.append(length);brief.after(options);
    const scripts=group('Script','文案、口播与封面');
    const copy=$('#copy').closest('.setup-group');copy.before(scripts);scripts.append(copy);
    const advanced=aside.querySelector('.inspector-adv');
    advanced.querySelector('summary span').textContent='风格与编排方式';
    advanced.querySelector('summary small').textContent='';
    remember(advanced,'advanced');
    const tools=$('#fdDesk');
    const extra=tools.querySelector('.fd-more');
    remember(extra,'directing');
    extra.querySelector('summary').textContent='剪辑与审片';
    const kind=tools.querySelector('label');
    extra.querySelector('summary').after(kind);
    advanced.before(tools);
    advanced.querySelector('.adv-body').append(standard);
    const presets=group('Presets',manual?'预设与风格':'预设、风格与分章要求');
    const bar=board.querySelector('.preset-bar');
    const desc=board.querySelector('.original-help');
    head.querySelector('[data-action=import]').classList.remove('accent-soft');
    head.append($('#mapLibrary'));
    presets.append(bar,head,desc);
    const prompts=board.querySelector('.preset-prompts');
    prompts.querySelector('summary').firstChild.textContent='分章要求 ';
    remember(prompts,'prompts');
    prompts.before(presets);
    const optional=board.querySelector('.preset-toggle');
    optional.lastChild.textContent='选填';
    const fx=$('#referenceBlock').closest('details');
    fx.classList.add('cx-effects');
    remember(fx,'effects',manual);
    fx.querySelector('summary').textContent=manual?'当前章节的参考与效果':'指定风格与效果';
    fx.querySelector('summary').after($('#feature'));
    if(!manual){
      presets.append(prompts,fx);
      tools.querySelector('summary').textContent='更多设置';
      tools.querySelector('summary').append(node('small','','剪辑 · 审片 · 偏好'));
      extra.append(advanced)
    }
    if(manual){
      const chapters=$('#chapterBlock');
      const choose=node('div','cx-parts');
      choose.append(picks,empty);
      source.after(choose,chapters);
      const nav=node('div','cx-chapter-nav');
      chapters.before(nav);
      nav.hidden=!picksOf().length;
      nav.append($('#scope'));
      const cue=node('div','cx-cue');
      const play=node('button','small','原片对照');play.type='button';
      play.title='按当前章节或分段的时间查看原片';
      const close=node('button','small','收起对照');close.type='button';
      const preview=node('div','cx-original');
      const movie=node('video','viewer');movie.controls=true;movie.preload='metadata';movie.playsInline=true;
      const note=node('small','','按时间对照原片，实际剪辑以成片为准');
      const loop=node('button','small','循环这段');loop.type='button';
      preview.hidden=true;preview.append(movie,note,loop,close);
      cue.append(node('span'),play);$('#timelineTrack').after(cue,preview);
      const setLoop=on=>{
        loop.setAttribute('aria-pressed',String(on));
        setText(loop,on?'停止循环':'循环这段')
      };
      const hide=()=>{movie.pause();setLoop(false);preview.hidden=true;play.hidden=!cue.dataset.source};
      const seek=()=>{
        if(movie.readyState<1)return;
        const start=Number(cue.dataset.start);
        if(Number.isFinite(start))movie.currentTime=start
      };
      movie.onloadedmetadata=seek;
      const looping=()=>loop.getAttribute('aria-pressed')==='true';
      let frame=0;
      function checkEnd(){
        if(!movie.isConnected||preview.hidden){movie.pause();return}
        if(movie.paused||movie.seeking)return;
        if(movie.currentTime>=Number(cue.dataset.end)){
          if(looping())seek();
          else movie.pause()
        }
      }
      const watch=()=>{
        cancelAnimationFrame(frame);
        checkEnd();
        if(!movie.paused&&movie.isConnected)frame=requestAnimationFrame(watch)
      };
      movie.ontimeupdate=checkEnd;
      movie.onpause=()=>{cancelAnimationFrame(frame);if(!movie.ended)setLoop(false)};
      movie.onended=()=>{if(!preview.hidden&&looping()){seek();movie.play().catch(()=>setLoop(false))}};
      movie.onplay=()=>{
        if(movie.currentTime<Number(cue.dataset.start)||movie.currentTime>=Number(cue.dataset.end))seek();
        watch()
      };
      setLoop(false);
      loop.onclick=()=>{
        const on=!looping();
        setLoop(on);
        if(on){seek();movie.play().catch(()=>{setLoop(false);if(!preview.hidden)toast('请点击原片播放。')})}
        else movie.pause()
      };
      close.onclick=()=>{hide();play.focus()};
      play.onclick=()=>{
        if(!cue.dataset.source)return;
        if(movie.dataset.source!==cue.dataset.source){
          movie.dataset.source=cue.dataset.source;
          movie.src='/api/clip/'+encodeURIComponent(cue.dataset.source)
        }
        play.hidden=true;preview.hidden=false;seek();
        preview.scrollIntoView({block:'nearest'})
      };
      cue.update=()=>{
        const bounds=interval(timeLayout(),scope,segmentIndex),entry=activeSegment()||p.chapters[scope];
        const media=p.media.length===1&&item(p.media[0]);
        const valid=media&&bounds&&media.seconds>0&&Math.abs(p.seconds-media.seconds)<.06;
        const key=JSON.stringify([valid?media.id:null,bounds]);
        if(cue.dataset.key!==key){
          cue.dataset.key=key;cue.dataset.source=valid?media.id:'';
          cue.dataset.start=bounds?.[0]??'';cue.dataset.end=bounds?.[1]??'';
          if(!valid||movie.dataset.source!==media.id)hide();
          else if(!preview.hidden){movie.pause();setLoop(false);seek()}
        }
        cue.hidden=!entry||!bounds;play.hidden=!valid||!preview.hidden;
        setText(cue.firstChild,!bounds?'':(entry?.name||'当前段')+'　'+secLabel(bounds[0])+' – '+secLabel(bounds[1]))
      };
      // Chapter-specific controls stay ahead of whole-film examples.
      chapters.after(fx);
      const go=(target,title)=>{
        const jump=node('button','textbtn',title);jump.type='button';
        jump.onclick=()=>{
          if(target===fx)fx.open=true;
          target.scrollIntoView({block:'start'})
        };
        nav.append(jump)
      };
      go(chapters,'时间轴');go(fx,'效果');go(board,'参考');
      go(aside,'出片设置');
      nav.lastChild.classList.add('cx-shortcut');
      nav.addEventListener('click',ev=>{
        if(ev.target.closest('[data-scope]')&&chapters.getBoundingClientRect().top<0)
          chapters.scrollIntoView({block:'start'})
      })
    }
    quick.after(scripts,tools);
    if(manual)tools.after(advanced);
    const badges=node('div','cx-applied');
    badges.id='cxApplied';badges.hidden=true;
    options.after(badges);
    const promptLabel=brief.querySelector('label small');
    if(promptLabel)promptLabel.textContent='选填，不会作为字幕';
    const changed=()=>queueMicrotask(()=>{if(desk.isConnected)refresh()});
    desk.addEventListener('change',changed);
    desk.addEventListener('input',ev=>{
      if(ev.target.matches('textarea'))changed()
    });
    for(const panel of [scripts,tools.querySelector('details'),advanced,options]){
      panel.addEventListener('toggle',()=>{
        if(!panel.open||!desk.isConnected||aside.scrollHeight<=aside.clientHeight+1)return;
        const rect=panel.getBoundingClientRect(),frame=aside.getBoundingClientRect();
        if(rect.top>frame.bottom-125)aside.scrollTop+=rect.top-frame.top-12
      })
    }
    refresh()
  }
  // A cover represents the source bin, not a rendered shot. Reuse the local
  // poster endpoint. Never create decoders, seek the preview or alter a chapter.
  function chapterPosters(root, project){
    const rail=root.querySelector('#scope');
    if(!rail)return;
    const sources=(Array.isArray(project?.media)?project.media:[]).map(item).filter(m=>m?.kind==='素材'&&m.id);
    const cards=rail.querySelectorAll('button[data-scope]');
    cards.forEach((button,i)=>{
      const media=sources[Math.floor(i*sources.length/cards.length)];
      const current=button.querySelector('.cx-cover');
      if(!media){
        current?.remove();
        if(button.dataset.coverHint){delete button.dataset.coverHint;button.removeAttribute('title')}
        return
      }
      if(current?.dataset.poster===media.id)return;
      const cover=document.createElement('img');
      cover.className='cx-cover';cover.alt='';cover.draggable=false;
      cover.dataset.poster=media.id;cover.decoding='async';cover.loading='lazy';
      // Leave activation and the chapter's accessible name with the existing button.
      if(!button.title||button.dataset.coverHint){
        button.dataset.coverHint='1';
        button.title='素材封面 · '+(media.name||'原片')+'（实际剪辑以原片对照或成片为准）';
      }
      cover.addEventListener('error',()=>{cover.hidden=true},{once:true});
      cover.src='/api/poster/'+encodeURIComponent(media.id);
      current?.remove();button.prepend(cover)
    });
  }
  function refresh(){
    const root=document.querySelector('#workspace .cx-desk');
    if(!root||page!=='studio')return;
    const parts=picksOf(),ids=benchmarkIds(p);
    const profile=data.profiles?.find(row=>row.id===p.profileId);
    const state=describe(p,parts,ids,profile,secLabel);
    const manual=p.editMode==='manual';
    syncOutput(p);
    const count=p.media.length+Number(!!p.bodyAudio);
    setText(root.querySelector('.cx-source-count'),count?'已选 '+count+' 份':'');
    const jump=root.querySelector('#fdSource .cx-shortcut');
    jump.hidden=!parts.length;
    const picked=$('#selectedFilms').childElementCount;
    setText(jump,picked?'参考视频 · '+picked+' ↓':'参考视频 ↓');
    setText(root.querySelector('#cxLength summary small'),(manual?'':state.scope+' · ')+state.duration);
    setText(root.querySelector('#cxScript summary small'),state.copy);
    const preset=data.videoPresets?.find(r=>r.id===p.presetKey);
    setText(root.querySelector('#cxPresets summary small'),[preset?.name,!manual&&state.written?'已写要求':''].filter(Boolean).join(' · '));
    setText(root.querySelector('.preset-prompts summary small'),state.written?'已填写':'选填');
    const row=$('#cxApplied');
    row.hidden=!state.notes.length;
    setText(row,state.notes.join('  ·  '));
    const box=root.querySelector('.cx-cue');
    if(box)box.update();
    if(manual)chapterPosters(root,p);
    if(!parts.length&&!manual)$('#cxLength').open=true;
    if(new URLSearchParams(location.search).has('chooseSkill')){
      if(!manual)$('#cxPresets').open=true;
      root.querySelector('.cx-effects').open=true
    }
  }
  return {mount,refresh}
})();
