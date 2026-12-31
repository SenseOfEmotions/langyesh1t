'use strict';
window.filmDesk=(()=>{
  // The independent creator has no parent to supply the suite palette.
  if(window.self===window.top&&document.documentElement.dataset.suitePage==='creator'){
    const root=document.documentElement;
    const sync=()=>{root.dataset.suiteSkin=root.dataset.theme==='dark'?'night':'day'};
    sync();
    new MutationObserver(sync).observe(root,{attributes:true,attributeFilter:['data-theme']});
  }
  const kinds=['自动识别','游戏教学','击杀秀','电竞宣传','创意动效','口播讲解'];
  // Style travels with a preset. Duration, cost, order and track locks belong to one film.
  const defaults={presetPolicy:'inspiration',subtitleMode:'auto',filmType:kinds[0],allowMusic:true,allowFx:true};
  function presetStyle(owner){
    return Object.fromEntries(Object.entries(defaults).map(([key,fallback])=>[key,owner[key]??fallback]))
  }
  function restore(owner,row){
    if(row?.presetStyle)Object.assign(owner,presetStyle(row.presetStyle))
  }
  const setup=(tag,props={})=>Object.assign(document.createElement(tag),props);
  function apply(owner,request){
    if(!request.creative?.enabled)return;
    request.directorVersion=owner.productionStyle==='quick'?3:4;
    request.productionStyle=owner.productionStyle||'direct';
    request.presetPolicy=owner.presetPolicy||'inspiration';
    request.subtitleMode=owner.subtitleMode||'auto';
    request.filmType=owner===highlightDraft?'击杀秀':owner.filmType||kinds[0];
    request.reviewBudget=request.productionStyle==='direct'?0:(owner.reviewBudget??1);
    request.referencePolicy=owner.bodyReferences?.length||owner.packagingSkill||owner.creative?.examples?.length?'manual':owner.referencePolicy||'smart';
    request.editMode=owner.editMode||'auto';
    for(const feature of ['keepAudio','keepSource','allowMusic','allowFx']){
      request[feature]=owner[feature]??feature.startsWith('allow');
    }
    if(owner.generateCover===undefined)request.generateCover=true;
  }
  function option(label,field,items,owner,box,save){
    const parent=setup('label',{textContent:label});
    const select=setup('select',{id:'fd-'+field});
    for(const [id,name] of items)select.add(new Option(name,id));
    select.value=String(owner[field]??items[0][0]);
    select.onchange=()=>{owner[field]=field==='reviewBudget'?Number(select.value):select.value;save();status()};
    parent.append(select);box.append(parent)
  }
  function toggle(label,field,owner,box,save){
    const parent=setup('label',{className:'fd-check'});
    const input=setup('input',{type:'checkbox',id:'fd-'+field,checked:owner[field]??field.startsWith('allow')});
    input.onchange=()=>{
      owner[field]=input.checked;
      if(field==='keepAudio'&&owner.keepAudio&&owner.highlightMusic){
        owner.keepAudio=input.checked=false;toast('已选择配乐。请先在「配乐」中切回游戏原声。');return
      }
      save();status();
    };
    parent.append(input,document.createTextNode(label));box.append(parent)
  }
  function status(){
    const high=page==='highlights',draft=high?highlightDraft:p;
    if(!$('#fdDesk'))return;
    const direct=(draft.productionStyle||'direct')==='direct';
    for(const [key,value] of Object.entries({...presetStyle(draft),productionStyle:draft.productionStyle||'direct',
        reviewBudget:draft.reviewBudget??1,keepAudio:!!draft.keepAudio,keepSource:!!draft.keepSource})){
      const field=$('#fd-'+key);
      if(!field)continue;
      if(field.type==='checkbox')field.checked=value;
      else field.value=String(value)
    }
    for(const id of ['allowMusic','allowFx']){
      const checkbox=$('#fd-'+id);
      if(!checkbox)continue;
      checkbox.disabled=!!draft.keepAudio;checkbox.checked=!draft.keepAudio&&(draft[id]??true)
    }
    const count=high?draft.bodyReferences.length:benchmarkIds(draft).length;
    const budget=$('#fd-reviewBudget')?.closest('label');
    if(budget)budget.hidden=direct;
    const label=setup('span',{textContent:(draft.editMode==='manual'?'手动指定优先':'AI 自动编排')+' · '+
      (direct?'轻量直出':draft.reviewBudget===0?'只复看，不返修':(draft.reviewBudget??1)+' 次返修上限')});
    for(const field of document.querySelectorAll('.ai-recipients[data-original="true"]')){
      field.dataset.direct=String(direct);
      const note=field.parentElement?.querySelector('.original-cost');
      if(note&&field._providers?.includes('codex'))note.textContent=direct?'自动备料，完成后检查音画。独立审片可在更多设置开启。':'导演和独立审片分别使用模型额度。'
    }
    window.dispatchEvent(new Event('creation-mode-change'));
    $('#fdState').replaceChildren(label);
    const policy=$('#fd-referencePolicy');
    if(policy){
      policy.disabled=!!count;
      if(count)policy.value='manual';
      else policy.value=draft.referencePolicy||'smart';
    }
    if(draft.keepAudio)$('#fdState').firstChild.textContent+=' · 原声锁定';
    if(!high)window.creatorWorkspace?.refresh()
  }
  function mount(high=false){
    if(!high&&page!=='studio')return;
    const draft=high?highlightDraft:p;
    const save=high?saveHighlightDraft:persist;
    const host=high?$('#hReadout'):$('#studioQuick');
    if(!host)return;
    if(high)editorButtons($('#hSourceDrop'),true);
    else editorButtons($('#sourceButton'),false,'manual');
    const enabled=high||window.videoPresets.active();
    const root=host.closest('.desk');
    root.classList.toggle('fd-auto',!high&&enabled&&autoEditing());
    const prior=$('#fdDesk');
    if(prior){
      prior.hidden=!enabled;
      if(!high&&window.creatorWorkspace&&root.classList.contains('cx-desk')!==enabled){
        // Engine changes rebuild the same template, keeping its existing project data.
        studio();return
      }
      status();updateMedia();return
    }
    const controls=setup('div',{id:'fdDesk'});
    controls.hidden=!enabled;
    if(!high){
      const before=$('#videoPresetDesk');
      const source=setup('section',{id:'fdSource',className:'surface-card'});
      source.innerHTML='<div class="sectionhead"><h2>我的素材</h2><button type="button" data-action="media" class="textbtn">从已导入里选</button></div>'+
        '<div class="film-rows" id="fdMedia"></div><button type="button" id="fdDrop" class="drop original-drop"><strong>＋ 选择或拖入视频、图片和口播</strong><span>可以一次放入多段，AI 会看画面、听原声，帮你安排节奏</span></button>'+
        '<input type="file" hidden multiple accept="image/*,video/*,audio/*,.mp4,.mov,.mkv,.m4a,.wav" id="fdFiles"><div id="fdUpload" role="status"></div>';
      before.before(source);
      editorButtons($('#fdDrop'),false);
      $('#fdDrop').onclick=()=>$('#fdFiles').click();
      $('#fdFiles').onchange=safe(ev=>{const files=Array.from(ev.target.files);ev.target.value='';return addMedia(draft,files)});
      bindFileDrop(source,files=>addMedia(draft,Array.from(files)));
      const details=setup('details',{className:'fd-more'});
      details.innerHTML='<summary>按章节指定参考和效果</summary>';
      const effects=$('#referenceBlock');
      if(effects){effects.before(details);details.append(effects);details.open=!autoEditing()||!enabled}
      option('想做什么','filmType',kinds.map(k=>[k,k]),draft,controls,save);
    }
    const extra=setup('details',{className:'fd-more',open:draft.editMode==='manual'});
    extra.innerHTML='<summary>剪辑和审片设置</summary>';
    option('制作方式','productionStyle',[['direct','轻量直出'],['open','自由原创 · 深度复看'],['quick','快速试剪']],draft,extra,save);
    option('参考怎么用','presetPolicy',[['inspiration','只借鉴，可舍弃'],['strict','遵循指定做法']],draft,extra,save);
    option('解说字幕','subtitleMode',[['auto','自动补缺'],['keep','保留现状']],draft,extra,save);
    option('没指定参考时','referencePolicy',[['smart','智能匹配'],['favorites','只从收藏匹配'],['explore','跨题材找灵感'],['manual','只用手选参考'],['none','只看本次素材']],draft,extra,save);
    option('审片后自动返修','reviewBudget',[[1,'最多 1 次'],[2,'最多 2 次'],[0,'只审片，先不修改']],draft,extra,save);
    toggle('保留素材顺序和原速','keepSource',draft,extra,save);
    toggle('锁定完整原声，不加配乐和音效','keepAudio',draft,extra,save);
    toggle('允许从本机匹配配乐','allowMusic',draft,extra,save);
    toggle('允许自动添加音效','allowFx',draft,extra,save);
    const manage=setup('button',{type:'button',className:'small',textContent:'素材目录与工具'});
    manage.onclick=safe(resources);extra.append(manage);
    const refs=setup('button',{type:'button',className:'small',textContent:'查看参考分析'});
    refs.onclick=safe(()=>styles(high));extra.append(refs);
    controls.append(extra,setup('small',{id:'fdState',className:'original-help'}));
    if(high)host.after(controls);else host.prepend(controls);
    if(draft.generateCover===undefined){
      draft.generateCover=true;
      const input=$(high?'#hCover':'#studioCover');
      if(input)input.checked=true;
      const button=$(high?'#hCoverRefs':'#studioCoverRefs');
      if(button)button.hidden=false;
    }
    if(!high&&enabled){
      window.creatorWorkspace?.mount(root,draft);
      const source=$('#fdSource'),header=source?.querySelector('.sectionhead');
      const pick=source?.querySelector('.ed-select-project'),whole=source?.querySelector('.ed-current-track');
      if(header&&pick&&whole&&!header.querySelector('.ed-project-tools')){
        const tools=setup('div',{className:'ed-project-tools'});
        tools.append(pick,whole);header.append(tools)
      }
    }
    status();updateMedia()
  }
  const editorApi=form=>api('/api/editor-media',form);
  let openingEditor=false;
  async function inventory(){
    const active=await window.suiteEditorChoice?.()||{};
    if(active.note)throw Error('暂时读不到当前工程，请先确认剪辑台已保存，再点刷新。');
    const rows=await editorApi({action:'browse'});
    for(const row of rows){
      row.picked=row.project===active.project&&(
        row.category==='clip'&&active.clipIds?.includes(row.clipId)||
        row.category==='source'&&active.mediaKeys?.includes(row.asset));
    }
    return {rows,active}
  }
  async function prepared(row){
    if(row.available===false)throw Error('请先在剪辑台重连原素材。');
    if(!['clip','timeline'].includes(row.category))return row;
    return {...row,...await editorApi({action:'prepare',id:row.id})};
  }
  async function pickEditor(opts={}){
    if(openingEditor||$('#modal')?.open)return;
    const currentPage=page;
    openingEditor=true;
    try{
      const {rows,active}=await inventory();
      if(page!==currentPage||$('#modal')?.open)return;
      let note='';
      if(opts.quick){
        const row=opts.quick==='latest'?rows.find(r=>r.category==='film'):
          rows.find(r=>r.category==='timeline'&&r.project===active.project);
        if(row){
          opts.progress?.((row.category==='film'?'正在读取成片':'正在读取当前时间线')+'…');
          const item=await prepared(row);
          if(page!==currentPage)return;
          return await opts.commit([item],active)
        }
        note=opts.quick==='latest'?'还没有成片，可以直接选时间线。':'当前工程还没有画面，请选择其他工程或原素材。';
      }
      showEditorMedia(opts.videoOnly?rows.filter(r=>r.type==='video'):rows,opts,active,note,currentPage)
    }finally{openingEditor=false}
  }
  function editorButtons(anchor,high,mode=''){
    if(!anchor||anchor.parentElement.querySelector('.editor-import'))return;
    const bar=setup('div',{className:'editor-import '+mode});
    const choose=setup('button',{type:'button',textContent:'从剪辑台选',title:'选择剪辑台工程、时间线、片段或原素材'});
    const use=setup('button',{type:'button',textContent:'用当前时间线',title:'按当前工程的剪辑效果取用，不需要先导出'});
    const last=setup('button',{type:'button',textContent:'一键导入最新成片',title:'使用已经导出的成片'});
    const hint=setup('small',{role:'status'});
    choose.className='ed-select-project';use.className='ed-current-track';
    const buttons=[choose,use,last];
    for(const b of buttons)b.onclick=safe(async()=>{
      const draft=high?highlightDraft:p;
      try{
        for(const el of buttons)el.disabled=true;
        hint.textContent='读取中…';
        await pickEditor({quick:b===use?'current':b===last?'latest':'',progress:text=>hint.textContent=text,
          commit:(items,context,progress)=>takeEditorMedia(items,high,draft,progress||((text)=>hint.textContent=text))})
      }finally{hint.textContent='';for(const el of buttons)el.disabled=false}
    });
    bar.append(...buttons,hint);anchor.after(bar)
  }
  async function pickReferences(){
    const draft=p;
    await pickEditor({videoOnly:true,title:'从剪辑台选参考视频',verb:'作为参考',commit:async(items,active,report)=>{
      if(p!==draft)throw Error('已经切换作品，请重新选择。');
      await keepUpload(draft,async()=>{
        for(const [i,row]of items.entries()){
          if(p!==draft)throw Error('已经切换作品，请重新选择。');
          report('正在添加参考 '+(i+1)+' / '+items.length);
          const m=await editorApi({action:'import',workspace:'studio',destination:'reference',id:row.id});
          if(p!==draft)throw Error('已经切换作品，请重新选择。');
          if(!data.items.some(x=>x.id===m.id))data.items.push(m);
          draft.bodyReferences=[...new Set([...benchmarkIds(draft),m.id])];persist();benchmarkField()
        }
      });
      toast('参考视频已添加。')
    }});
  }
  async function takeEditorMedia(rows,high,draft,progress=()=>{}){
    const workspace=high?'highlights':'studio';
    const voice=rows.filter(r=>r.type==='audio');
    if(voice.length>1)throw Error('一次只选一条音轨。');
    const current=()=>draft===(high?highlightDraft:p);
    const parts=high?[]:picksOf(draft),chapter=high?null:draft.chapters[scope]||(parts.length===1&&parts[0]!=='正文动效'?draft.chapters[0]:null);
    const track=high?'highlightMusic':chapter?'audioId':'bodyAudio',owner=chapter||draft;
    const before=owner[track];
    const target=high?'击杀秀配乐':chapter?(chapter.name||'当前章节')+'音轨':'正文口播';
    if(voice.length&&before&&!confirm('用「'+voice[0].name+'」替换当前'+target+'？'))return false;
    const summary={added:0,existing:0};
    await keepUpload(draft,async()=>{
      for(const [i,row] of rows.entries()){
        if(!current())throw Error('已经切换作品，已停止导入。');
        progress('正在导入 '+(i+1)+' / '+rows.length+' · '+row.name);
        const m=await api('/api/editor-media',{action:'import',workspace,id:row.id});
        if(!current())throw Error('已切换作品。文件已收录，请在目标作品中选用。');
        const state=high?highlightData:data;
        if(!state.items.some(x=>x.id===m.id))state.items.push(m);
        if(row.type==='audio'){
          if(owner[track]!==before||chapter&&!draft.chapters.includes(chapter))throw Error('音轨已经变化，文件已收录，未替换当前音轨。');
          if(before===m.id)summary.existing++;
          else{owner[track]=m.id;summary.added++;if(track==='bodyAudio'&&!draft.media.length)draft.durationSource='voice'}
        }else if(draft.media.includes(m.id))summary.existing++;
        else{draft.media.push(m.id);summary.added++}
        mediaChanged(draft,state);
        if(page===workspace){
          if(high){if(row.type==='audio')drawHighlights();else highlightSourceInfo()}
          else{sectionControls();sourceInfo();updateMedia()}
        }
      }
    });
    toast((summary.added?'已导入 '+summary.added+' 份':'素材已在本次作品中')+(summary.added&&summary.existing?'，已跳过 '+summary.existing+' 份重复素材':'')+(rows.length===1?' · '+rows[0].name:''));
    return true
  }
  function showEditorMedia(rows,opts,active,note,scopePage){
    modal(opts.title||'从剪辑台选','<div class="ed-picker ed-live"></div>');
    const root=$('#modalBody .ed-picker');
    const el=(tag,cls,text='')=>setup(tag,{className:cls,textContent:text});
    const btn=(cls,title)=>setup('button',{type:'button',className:cls,textContent:title});
    const top=el('div','ed-top'),tabs=el('div','ed-tabs'),list=el('div','ed-list'),stage=el('div','ed-stage');
    const project=el('select','ed-project');project.setAttribute('aria-label','选择剪辑工程');
    const search=setup('input',{type:'search',placeholder:'搜索素材或工程名'});search.setAttribute('aria-label','搜索剪辑台文件');
    const grid=el('div','ed-grid'),foot=el('div','ed-end'),hint=setup('small',{role:'status',textContent:note});
    const apply=btn('primary',opts.verb||'使用所选'),refresh=btn('ed-reload','刷新');
    const groups={timeline:'时间线',clip:'已剪片段',source:'工程素材',shelf:'素材架',film:'已导出'};
    const selected=new Map(),ready=new Map(),projects=new Map();
    const fmt=v=>String(Math.floor(v/60)).padStart(2,'0')+':'+(v%60).toFixed(2).padStart(5,'0');
    const info=row=>row.category==='timeline'?row.count+' 段 · '+fmt(row.duration):
      row.category==='clip'?row.lane+'　'+fmt(row.at)+' – '+fmt(row.at+row.duration):
      [row.type==='audio'?'音频':row.type==='image'?'图片':'视频',row.duration?fmt(row.duration):'',row.group].filter(Boolean).join(' · ');
    for(const r of rows)if(r.project&&r.project!=='shelf')projects.set(r.project,r.group);
    project.add(new Option('全部工程',''));
    for(const [id,name]of [...projects].sort(([a],[b])=>Number(b===active.project)-Number(a===active.project))){
      project.add(new Option((id===active.project?'当前 · ':'')+name,id));
    }
    project.value=projects.has(active.project)?active.project:'';
    let group='',busy=false,shown=null,paintSeq=0;
    const valid=()=>root.isConnected&&page===scopePage&&$('#modal')?.open;
    const inProject=r=>!project.value||r.category==='shelf'||r.project===project.value;
    const eligible=()=>rows.filter(inProject);
    const label=r=>r.category==='clip'?r.name.split(' · '+r.lane+' ').slice(0,-1).join(' · ')||r.name:r.name;
    const resolve=row=>{
      if(!ready.has(row.id))ready.set(row.id,prepared(row).catch(err=>{ready.delete(row.id);throw err}));
      return ready.get(row.id);
    };
    function update(){
      const count=selected.size,verb=opts.verb||'使用所选';
      apply.textContent=opts.single?verb:count?verb+'（'+count+'）':verb;
      apply.disabled=busy||!count;
      top.inert=tabs.inert=grid.inert=busy;
    }
    function stop(){stage.querySelector('video,audio')?.pause()}
    function display(r){
      stop();stage.replaceChildren();shown=r;
      const seq=++paintSeq;
      if(!r)return;
      const body=el('div','ed-player'),detail=el('div','ed-detail');
      const source=rows.find(v=>v.id===r.sourceId);
      const title=el('strong','ed-now',label(r));
      const caption=el('small','ed-note',info(r));
      stage.append(body,title,caption,detail);
      const message=el('small','ed-explain');
      if(r.available===false){body.append(el('small','ed-absent','素材已离线，请先在剪辑台重连。'));return}
      function play(item,start=0,end=null){
        if(!valid()||seq!==paintSeq)return;
        stop();body.replaceChildren();
        const player=setup(item.type==='image'?'img':item.type,{src:'/api/editor-preview/'+item.id});
        if(item.type==='image')player.alt=item.name;
        else{
          player.controls=true;player.preload='metadata';player.playsInline=true;
          player.onloadedmetadata=()=>{if(start>0&&start<player.duration)player.currentTime=start};
          if(end!==null){
            player.onplay=()=>{if(player.currentTime>=end-.015||player.currentTime<start)player.currentTime=start};
            player.ontimeupdate=()=>{if(player.currentTime>=end&&!player.paused){player.pause();player.currentTime=start}}
          }
        }
        player.onerror=()=>{if(player.isConnected)player.replaceWith(el('small','ed-absent','浏览器无法预览，请刷新列表或直接使用。'))};
        body.append(player);
      }
      if(['timeline','clip'].includes(r.category)){
        const cue=active.project===r.project?Number(active.playhead)||0:0;
        if(r.category==='clip'&&source){
          play(source,r.start,r.end);message.textContent='原片选段预览 · 仅取这一段，保留该片段调整。'
        }else{
          const linked=rows.filter(v=>v.project===r.project&&v.category==='clip'&&v.lane?.startsWith('V'));
          const at=linked.filter(v=>v.at<=cue&&cue<v.at+v.duration).sort((a,b)=>b.lane.localeCompare(a.lane))[0]||linked[0];
          const poster=rows.find(v=>v.id===(at?.sourceId||r.sourceId));
          if(poster)play(poster,(at?.start||0)+(at&&at.at<=cue&&cue<at.at+at.duration?cue-at.at:0),at?.end??null);
          else body.append(el('small','ed-absent','点击下方按钮预览剪辑结果。'));
          message.textContent='当前为原素材预览。使用时保留剪辑、字幕、叠层和声音。'
        }
        const inspect=btn('ed-inspect',r.category==='clip'?'预览剪后片段':'预览整条时间线');
        inspect.onclick=async()=>{
          if(busy)return;
          inspect.disabled=true;inspect.textContent='正在读取…';message.textContent='正在本机准备剪辑画面…';
          try{
            const item=await resolve(r);
            if(!valid()||seq!==paintSeq)return;
            play(item,r.category==='timeline'?cue:0);
            message.textContent='剪辑结果预览 · 使用后不会改动原工程';inspect.remove()
          }catch(e){inspect.disabled=false;inspect.textContent='重试预览';message.textContent=e.message}
        };
        detail.append(message,inspect)
      }else play(r);
    }
    async function submit(items){
      if(busy||!items.length||!valid())return;
      if(items.filter(r=>r.type==='audio').length>1){hint.textContent='一次只选一条音轨。';return}
      busy=true;update();stop();
      const progress=msg=>hint.textContent=msg;
      try{
        const chosen=[];
        for(const [i,item] of items.entries()){
          progress('本机读取 '+(i+1)+' / '+items.length+' · '+item.name);
          chosen.push(await resolve(item));if(!valid())return;
        }
        const done=await opts.commit(chosen,active,progress);
        if(done===false||!valid())return;
        if(typeof done==='function')$('#modal').addEventListener('close',()=>{if(page===scopePage&&!$('#modal').open)done()},{once:true});
        close();
      }catch(err){if(valid())hint.textContent=err.message;else toast(err.message)}
      finally{busy=false;update()}
    }
    function paint(reset=false){
      const pool=eligible();
      if(reset){
        selected.clear();
        const pinned=pool.find(r=>r.picked&&r.category==='clip')||pool.find(r=>r.picked);
        group=pinned?.category||Object.keys(groups).find(id=>pool.some(r=>r.category===id))||'timeline';
        if(!opts.single&&pinned)for(const r of pool.filter(r=>r.picked&&r.category===group&&r.available!==false))selected.set(r.id,r);
      }
      tabs.replaceChildren();
      for(const [id,name]of Object.entries(groups)){
        const count=pool.filter(r=>r.category===id).length;
        if(!count&&['shelf','film'].includes(id))continue;
        const b=btn('ed-group',name+' '+count);b.dataset.group=id;b.disabled=!count;
        b.setAttribute('aria-pressed',String(group===id));b.onclick=()=>{if(group!==id)selected.clear();group=id;paint()};tabs.append(b)
      }
      const q=search.value.trim().toLowerCase();
      const visible=pool.filter(r=>r.category===group&&[r.name,r.group].join(' ').toLowerCase().includes(q));
      visible.sort((a,b)=>Number(!!b.picked)-Number(!!a.picked)||Number(b.project===active.project)-Number(a.project===active.project)||(a.at??0)-(b.at??0));
      list.replaceChildren();
      if(!visible.length)list.append(el('p','',q?'未找到匹配的素材。':'先在剪辑台添加素材，或切换工程。'));
      const first=visible.find(r=>r.available!==false)||visible[0];
      if(opts.single){selected.clear();if(first&&first.available!==false)selected.set(first.id,first)}
      display(first);
      for(const r of visible){
        const entry=el('div','ed-row');entry.dataset.kind=r.category;
        const tick=setup('input',{type:'checkbox',checked:selected.has(r.id),disabled:r.available===false});
        tick.setAttribute('aria-label','选择 '+r.name);
        const name=btn('ed-file','');name.title=r.name;
        name.append(el('strong','',(r.picked?'剪辑台选中 · ':'')+label(r)),el('small','',info(r)));
        const focus=()=>{
          if(shown!==r)display(r);
          list.querySelector('.is-viewing')?.classList.remove('is-viewing');entry.classList.add('is-viewing');
          if(opts.single){selected.clear();if(r.available!==false)selected.set(r.id,r);update()}
        };
        name.onclick=focus;
        if(r===first)entry.classList.add('is-viewing');
        tick.onchange=()=>{if(tick.checked){selected.set(r.id,r);focus()}else selected.delete(r.id);update()};
        const take=btn('ed-take',r.available===false?'离线':'使用');take.disabled=r.available===false;
        take.setAttribute('aria-label','使用 '+r.name);take.onclick=()=>submit([r]);
        if(!opts.single)entry.append(tick);entry.append(name,take);list.append(entry)
      }
      update()
    }
    refresh.onclick=safe(async()=>{if(busy)return;stop();close();await pickEditor({...opts,quick:''})});
    project.onchange=()=>{search.value='';paint(true)};search.oninput=()=>paint();
    apply.onclick=()=>submit([...selected.values()]);
    top.append(project,search,refresh);grid.append(list,stage);foot.append(hint,apply);
    root.append(top,tabs,grid,foot);paint(true)
  }
  async function addMedia(draft,files){
    if(!files.length)return;
    const audio=files.filter(f=>f.type.startsWith('audio/')||/\.(mp3|m4a|aac|wav|ogg|flac|aiff?|opus)$/i.test(f.name));
    if(audio.length>1)throw Error('一次选择一条主口播，其他声音可以在手动模式按章节添加。');
    const footage=files.filter(f=>!audio.includes(f));
    const feedback=$('#fdUpload');
    const report=(name,pct)=>{if(feedback)feedback.textContent='正在导入 '+name+' · '+pct+'%'};
    try{
      if(footage.length)await importFootage(footage,'studio',(file,i,info)=>report(file.name,info.pct));
      if(audio.length){
        await keepUpload(draft,async()=>{
          const f=audio[0];
          const q=new URLSearchParams({kind:'章节音轨',workspace:'studio',name:f.name});
          const row=await uploadFile('/api/upload?'+q,f,info=>report(f.name,info.pct));
          data.items.push(row);draft.bodyAudio=row.id;
          if(!draft.media.length)draft.durationSource='voice'
        });
      }
    }finally{
      if(feedback)feedback.textContent='';
      if(p===draft){mediaChanged(draft,data);if(page==='studio'){sectionControls();sourceInfo()}}
    }
  }
  function updateMedia(){
    const area=$('#fdMedia');if(!area||page!=='studio')return;
    const files=[...p.media,p.bodyAudio].filter(Boolean).map(item).filter(Boolean);
    const sig=JSON.stringify(files.map(m=>[m.id,m.name]));
    if(area.dataset.state===sig)return;
    area.dataset.state=sig;
    area.replaceChildren();
    for(const m of files){
      const audio=m.id===p.bodyAudio;
      const card=setup('article',{className:'original-film'});
      const preview=setup('button',{type:'button',title:m.name});
      if(audio)preview.append(setup('span',{className:'fd-wave',textContent:'♫　主口播'}));
      else preview.append(setup('img',{src:'/api/poster/'+encodeURIComponent(m.id),alt:'',loading:'lazy'}));
      preview.append(setup('strong',{textContent:m.name}),setup('small',{textContent:m.seconds?secLabel(m.seconds):'图片'}));
      const tag=audio?'audio':'video';
      preview.onclick=()=>modal(m.name,m.seconds?'<'+tag+' class="viewer" controls autoplay src="/api/clip/'+e(m.id)+'"></'+tag+'>':'<img class="viewer" src="/api/clip/'+e(m.id)+'" alt="">');
      const remove=setup('button',{type:'button',className:'remove-film',textContent:'×'});
      remove.setAttribute('aria-label','从本次移除 '+m.name);
      remove.onclick=()=>{
        if(audio){delete p.bodyAudio;if(p.durationSource==='voice')p.durationSource='media'}
        else p.media=p.media.filter(k=>k!==m.id);
        mediaChanged(p,data);sectionControls();sourceInfo()
      };
      card.append(preview,remove);area.append(card)
    }
    $('#fdDrop strong').textContent=files.length?'＋ 继续添加素材':'＋ 选择或拖入视频、图片和口播';
    $('#fdDrop span').hidden=!!files.length
  }
  async function styles(high){
    const rows=await api('/api/film-references?workspace='+(high?'highlights':'studio'));
    modal('参考片分析','<div class="form"><p class="hint">自动记录画面变化和主色。被选入原创任务后，保存导演实际观察过的声音、动作和剪辑取舍。</p><div id="fdStyles"></div></div>');
    if(!rows.length)$('#fdStyles').textContent='还没有参考。添加一条视频，或直接用自己的素材开始创作。';
    for(const r of rows){
      const block=setup('details',{className:'fd-more'});
      block.append(setup('summary',{textContent:r.name+' · '+(r.method?'已学剪法':r.metrics?'已识别节奏':'本机分析中')}));
      if(r.metrics)block.append(setup('p',{textContent:'主色 '+r.metrics.color+'　较大画面变化 '+(r.metrics.changes.join(' / ')||'无')+' 秒'}));
      if(r.method)for(const [key,label] of Object.entries({focus:'主体',cut:'切点',movement:'动作',type:'文字',sound:'声音',palette:'色彩',transfer:'怎么借鉴',avoid:'注意'})){
        if(r.method[key])block.append(setup('p',{textContent:label+'　'+r.method[key]}))
      }
      const view=setup('button',{type:'button',className:'small',textContent:'播放参考'});
      view.onclick=()=>modal(r.name,'<video class="viewer" controls autoplay src="/api/clip/'+e(r.id)+'#t='+(r.method?.at||0)+'"></video>');
      block.append(view);$('#fdStyles').append(block)
    }
  }
  async function resources(){
    const bank=await api('/api/film-resources');
    modal('素材目录与工具','<div class="form" id="fdBank"><p class="hint">选填本机文件夹。只检索对应格式。选入本次作品的图像和声音会交给你选的模型。清空目录只解除关联，原文件会保留。</p></div>');
    const form=$('#fdBank');
    if(window.creatorStock){
      const manager=setup('div',{className:'original-line'}),button=setup('button',{type:'button',className:'small',textContent:'管理本地备料目录'});
      const count=setup('small',{textContent:'可添加多个目录'});
      const summary=async()=>{
        const saved=await window.creatorStock.send('material-folders',{op:'list'});
        if(form.isConnected)count.textContent='新增 '+saved.items.length+' 个目录 · '+saved.items.reduce((total,it)=>total+it.count,0)+' 个文件'
      };
      button.onclick=safe(async()=>{await window.creatorStock.stockDialog(document);await summary()});
      manager.append(button,count);form.append(manager,setup('small',{textContent:'也可以直接告诉全自动 Agent「把 D 盘里的英雄抠图文件夹加入本地备料库」。下方原有分类目录继续生效。'}));
      summary().catch(()=>{count.textContent='目录暂时无法读取'});
    }
    for(const item of ['图片','配乐','音效','人物','地图','字体']){
      const label=setup('label',{textContent:item==='图片'?'包装图片（按文件名和分类自动匹配）':item});
      const line=setup('div',{className:'original-line'}),entry=setup('input',{value:bank.roots[item]?.path||'',placeholder:'粘贴文件夹路径'});
      const apply=setup('button',{type:'button',textContent:'更新',className:'small'});
      const n=setup('small',{textContent:(bank.roots[item]?.count||0)+' 个文件'});
      apply.onclick=async()=>{
        apply.disabled=true;n.textContent='正在读取…';
        try{
          const result=await api('/api/film-resources',{role:item,path:entry.value});
          n.textContent=(result[item]?.count||0)+' 个文件，已保存'
        }catch(err){n.textContent=err.message}finally{apply.disabled=false}
      };
      line.append(entry,apply);label.append(line,n);form.append(label)
    }
    form.append(setup('p',{textContent:'图片按本片文案、段落要求和画内文字匹配。可按主题放入子文件夹，例如「相机／镜头结构.png」。优先使用本机素材，缺少游戏图标时从已接入的目录取图。选「只看本次素材」时关闭自动补充。'}));
    form.append(setup('p',{textContent:'可选外部软件（仅检测安装路径）　'+['ae','blender'].map(name=>name.toUpperCase()+(bank.tools[name]?' 已找到':' 未检测到')).join('　')}));
  }
  function catalogue(){
    const skills=data.packagingSkills||[];
    modal('通用视频预设','<div class="form"><p class="hint">可以组合多套。自动和手动都按本片设计，需要时可选深度复看。</p>'+
      '<div class="film-rows" id="filmCatalogue"></div><div class="formfooter"><button type="button" class="primary" id="filmApply">用于本片</button></div></div>');
    const chosen=new Set(skills.filter(s=>videoPresets.hasExample(s.id)).map(s=>s.id));
    const area=$('#filmCatalogue');
    for(const skill of skills){
      const card=setup('article',{className:'original-film'});
      const b=setup('button',{type:'button'});b.setAttribute('aria-pressed',String(chosen.has(skill.id)));
      b.dataset.selectExample=skill.id;
      b.append(setup('img',{src:skill.poster,alt:''}),setup('strong',{textContent:skill.name}),setup('small',{textContent:(skill.tags||[]).join(' · ')}));
      b.onclick=()=>{if(chosen.has(skill.id))chosen.delete(skill.id);else chosen.add(skill.id);b.setAttribute('aria-pressed',String(chosen.has(skill.id)))};
      const view=setup('button',{className:'textbtn',type:'button',textContent:'播放示范'});
      view.onclick=()=>{
        let v=$('#filmCataloguePreview');
        if(!v){v=setup('video',{id:'filmCataloguePreview',className:'viewer',controls:true});area.after(v)}
        v.src=skill.preview;v.play().catch(()=>toast('请点击播放器试看。'));
      };
      card.append(b,view);area.append(card);
    }
    $('#filmApply').onclick=()=>{
      for(const skill of skills)videoPresets.removeExample(skill.id);
      for(const key of chosen)videoPresets.addExample(key);
      persist();close();studio()
    };
  }
  return {pickEditor,pickReferences,apply,mount,updateMedia,status,styles,resources,catalogue,presetStyle,restore};
})();
