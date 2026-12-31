'use strict';
// One highlights workspace. Each game has its own recordings and instructions.
const highlightRooms=(()=>{
  const games={
    delta:{label:'三角洲',name:'三角洲行动',example:'例如，保留脚步声，最后一刀卡尾拍。'},
    hok:{label:'王者荣耀',name:'王者荣耀',example:'例如，保留完整连招，最后一次击杀卡重拍。'},
    other:{label:'其他游戏',name:'其他游戏',example:'有特殊要求可以补充，游戏和风格会根据画面判断。'}
  };
  const presets={
    clean:{label:'干净慢放',hint:'原速交火 · 动作放慢',slow:1,heavy:0,speed:false,blur:false,shake:false},
    pulse:{label:'节奏卡点',hint:'轻快提速 · 战果冲击',slow:2,heavy:1,speed:true,blur:true,shake:false},
    cinema:{label:'高燃特效',hint:'多段震动 · 强化光效',slow:3,heavy:3,speed:true,blur:true,shake:true}
  };
  const kingLooks={
    clean:{...presets.clean,label:'完整连招',hint:'原速衔接 · 收势慢放',slowFocus:'skill',
      sample:'镜阵入场',story:'从进场看到技能收势，连招中间保留原速。'},
    pulse:{...presets.pulse,label:'连续收割',hint:'追击提速 · 末击卡点',slowFocus:'wave',
      sample:'双杀追击',story:'两次击败之间保持追击节奏，等这一波的最后一击再放慢。'},
    cinema:{...presets.cinema,label:'高光收尾',hint:'尾击慢放 · 连续震动',slowFocus:'wave',slow:1,heavy:1,
      sample:'刃光收尾',story:'把重拍和慢放留给最后一击。示例来自原作者的 AE 成片，实际特效按素材和引擎调整。'}
  };
  const kingFocus=[['auto','智能选择'],['skill','技能收势'],['wave','每波最后一击']];
  const looksFor=game=>game==='hok'?kingLooks:presets;
  const durations=['auto','15-30','30-60','60-90','90-120'];
  const comparisons={
    slow:['慢动作','正常速度','局部慢放','看《镜》的技能动作。放慢关键瞬间，交火部分依旧保持节奏。'],
    finish:['重特效','简单慢动作','AE 特效版','《小半》同一段切刀的两版成片。右侧为原作者 AE 工程效果，自动制作会按你的素材适配。'],
    tempo:['微加速','原速 1.0×','轻快 1.12×','《镜》同一波团战。微加速缩短移动和等待时间。'],
    blur:['运动模糊','清晰画面','运动模糊','留意《小半》快速转向时的边缘，运动模糊会让镜头更连贯。'],
    shake:['多次震动','单次冲击','连续震动','看《小半》的命中瞬间。多次震动会有逐渐减轻的余震。']
  };
  const kingComparisons={
    slow:['慢动作','原速连招','收势慢放','看镜进场后最后一次挥刃。前半段同步，右侧在收势时放慢。'],
    finish:['重特效','基础慢放','原作 AE 精剪','同一击败的慢放底片和原作者成片。选风格不会打开 AE，要用本机 AE 请单独勾选。'],
    tempo:['微加速','原速 1.0×','微加速 1.12×','看同一波追击。右侧会更快贴近目标，左侧保留原始操作节奏。'],
    blur:['运动模糊','保持清晰','运动模糊','看快速位移时地面和技能边缘的变化。需要看清操作细节时可关闭。'],
    shake:['多次震动','单次冲击','连续震动','留意命中瞬间画面的位移，右侧的余震逐渐减弱。']
  };
  const asset=id=>'/montage-examples/'+id+'.webp';
  const countValue=(v,otherwise)=>Number.isInteger(v)&&v>=-1&&v<=5?v:otherwise;
  function settings(saved={},game='delta'){
    if(!saved||typeof saved!=='object')saved={};
    const looks=looksFor(game),style=Object.hasOwn(looks,saved.style)?saved.style:'pulse',p=looks[style];
    const flag=k=>typeof saved[k]==='boolean'?saved[k]:p[k];
    return {style,duration:durations.includes(saved.duration)?saved.duration:'auto',
      ...(game==='hok'?{slowFocus:kingFocus.some(([id])=>id===saved.slowFocus)?saved.slowFocus:p.slowFocus}:{}),
      slow:countValue(saved.slow,p.slow),heavy:countValue(saved.heavy,p.heavy),
      speed:flag('speed'),blur:flag('blur'),shake:flag('shake')};
  }
  function estimate(room){
    const input=room.clips.reduce((t,v)=>t+v.seconds,0);
    if(!input)return null;
    const reference=room.refs.reduce((t,v)=>t+v.seconds,0),o=room.options;
    const ceiling=o.duration==='auto'?60:Number(o.duration.split('-')[1]);
    const output=Math.min(ceiling,input/(o.speed?1.12:1));
    // Broad, local estimate only. A quote, queueing and manual review have their own clocks.
    const minutes=1.4+(input+reference)*.074+.12*(room.clips.length+room.refs.length)
      +output*(.055+(o.blur?.028:0))+.42*(o.heavy<0?2:o.heavy)+.38*(o.slow<0?2:o.slow)
      +(room.useAE?3+output*.11:0);
    return {low:Math.max(1,Math.floor(minutes*.63)),high:Math.ceil(minutes*1.5)};
  }
  function shareLink(value){
    const text=String(value||'').slice(0,4096).replace(/[\u200b-\u200d\ufeff]/g,'').replace(/(https?)\\:\/\//gi,'$1://');
    const m=text.match(/(?:^|[^a-z0-9_.@:/-])((?:https?:\/\/)?(?:(?:v|www|m|open)\.douyin\.com|douyin\.com|www\.iesdouyin\.com)\/[A-Za-z0-9_/?&=.!%+~-]+)/i);
    if(!m)return '';
    try{
      const url=new URL(/^https?:/i.test(m[1])?m[1]:'https://'+m[1]);
      if(url.hostname==='v.douyin.com'){
        const id=url.pathname.match(/^\/([A-Za-z0-9_-]{3,96})\/?\.?$/)?.[1];
        return id?'https://v.douyin.com/'+id+'/':'';
      }
      const id=url.pathname.match(/\/(?:video|shipin)\/(\d{10,23})\/?\.?$/)?.[1]||
        url.searchParams.get('modal_id')||(url.pathname==='/player/video'&&url.searchParams.get('vid'));
      return /^\d{10,23}$/.test(id||'')?'https://www.douyin.com/video/'+id:'';
    }catch{return ''}
  }
  const icons={
    other:'<path d="M7 6h10c3 0 4 4 5 11 0 3-3 4-5 1l-2-2H9l-2 2c-2 3-5 2-5-1C3 10 4 6 7 6zM6 11h4m-2-2v4m7-1h.1m2-2h.1"/>',
    play:'<circle cx="12" cy="12" r="9"/><path d="m10 8 6 4-6 4z"/>',
    check:'<path d="m5 12 5 5 9-10"/>',
    time:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    upload:'<path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3M12 16V3M7 8l5-5 5 5"/>',
    link:'<path d="m9 15 6-6M7 10l-3 3a5 5 0 1 0 7 7l3-3m-4-10 3-3a5 5 0 1 1 7 7l-3 3"/>',
    song:'<path d="M9 17V5l11-2v12M9 9l11-2"/><ellipse cx="6" cy="17" rx="3" ry="3"/><ellipse cx="17" cy="15" rx="3" ry="3"/>',
    blur:'<path d="M3 8h6m-8 4h6m-4 4h6"/><circle cx="15" cy="12" r="6"/>',
    shake:'<path d="M2 12h3l3-7 4 14 4-15 3 8h3"/>',
    speed:'<path d="M5 18a9 9 0 1 1 14 0M12 13l5-5m-12 10h14"/><circle cx="12" cy="13" r="1"/>',
    ae:'<rect x="2" y="3" width="20" height="18" rx="4"/><path d="m6 15 3-7 3 7m-5-2h4m7 1a2.2 2.2 0 1 1-1-3c1 .3 1.3 1 1.3 1.6h-4"/>',
    sliders:'<path d="M3 6h6m4 0h8M3 12h11m4 0h3M3 18h3m4 0h11"/><circle cx="11" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="8" cy="18" r="2"/>',
    sparkle:'<path d="m10 3 2.5 6L19 12l-6.5 3-2.5 6-2.5-6L1 12l6.5-3zM19 2v6m-3-3h6"/>',
    hok:'<path d="m3 6 5 4 4-7 4 7 5-4-2 11H5L3 6Zm3 14h12M12 11v3"/>',
    delta:'<circle cx="12" cy="12" r="8"/><path d="M12 1v5m0 12v5M1 12h5m12 0h5"/><circle cx="12" cy="12" r="1"/>',
    add:'<path d="M12 5v14M5 12h14"/>',
    film:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m10 9 5 3-5 3zM7 5v14M17 5v14"/>',
    up:'<path d="m6 15 6-6 6 6"/>',down:'<path d="m6 9 6 6 6-6"/>',
    remove:'<path d="m6 6 12 12M6 18 18 6"/>',
    cut:'<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8 8l12 12M8 16 20 4"/>'
  };
  const icon=k=>'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+icons[k]+'</svg>';
  const key='langye.skill-highlights.v1.';
  const rooms=new Map();
  let active;
  const clock=seconds=>{
    const n=Math.round(seconds),two=x=>String(x).padStart(2,'0');
    return (n>=3600?Math.floor(n/3600)+':':'')+two(Math.floor(n/60)%60)+':'+two(n%60);
  };
  function clip(m){
    if(!m||typeof m.id!=='string'||!/^[a-f0-9]{32}$/.test(m.id)||!Number.isFinite(m.seconds)||m.seconds<=0)return null;
    return {id:m.id,name:String(m.name||'游戏录像'),seconds:m.seconds};
  }
  function get(game){
    if(!rooms.has(game)){
      let saved={};
      try{saved=JSON.parse(localStorage.getItem(key+game))||{}}catch{}
      const rows=Array.isArray(saved.clips)?saved.clips.map(clip).filter(Boolean):[];
      const clips=[...new Map(rows.map(m=>[m.id,m])).values()];
      const selected=clips.some(m=>m.id===saved.selected)?saved.selected:clips[0]?.id;
      const refs=Array.isArray(saved.refs)?saved.refs.map(clip).filter(m=>m&&!clips.some(c=>c.id===m.id)):[];
      const songs=[...new Map((Array.isArray(saved.songs)?saved.songs:[saved.music]).map(clip).filter(Boolean).map(s=>[s.id,s])).values()].slice(0,3);
      rooms.set(game,{game,clips,selected,refs:[...new Map(refs.map(m=>[m.id,m])).values()],brief:typeof saved.brief==='string'?saved.brief.slice(0,1200):'',
        songs,songCount:Math.max(songs.length,[1,2,3].includes(saved.songCount)?saved.songCount:0),
        options:settings(game==='hok'&&saved.options&&!Object.hasOwn(saved.options,'slowFocus')
          ?{...saved.options,slowFocus:'auto'}:saved.options,game),
        pending:0,queue:Promise.resolve(),busy:false,status:'',progress:0,error:'',
        delegate:game!=='delta'||clips.length===0,askedToChoose:false,
        imports:new Map(),useAE:false,aeCheck:null,aeBusy:false,aeNative:true,aeNote:'',delivery:null});
    }
    return rooms.get(game)
  }
  function save(room){
    const {clips,brief,selected,songs,songCount,refs,options}=room;
    try{localStorage.setItem(key+room.game,JSON.stringify({clips,brief,selected,music:songs[0],songs,songCount,refs,options}))}
    catch{if(!room.warned){room.warned=true;toast('本机草稿保存失败，刷新前请先保留你的剪辑要求。')}}
  }
  function select(hash){
    document.querySelectorAll('.kill-room video,.kill-room audio').forEach(el=>el.pause());
    if(!['highlights','highlights-hok','highlights-delta','highlights-other'].includes(hash))return '';
    let game=hash==='highlights'?active?.game:hash.slice('highlights-'.length);
    if(!game)try{game=sessionStorage.getItem(key+'selected')}catch{}
    if(!Object.hasOwn(games,game))game='delta';
    active=get(game);
    if(hash!=='highlights')active.manual=false;
    try{sessionStorage.setItem(key+'selected',game)}catch{}
    return 'highlights';
  }
  function gameTabs(game){
    return '<div class="hr-games" role="tablist" aria-label="游戏板块">'+Object.entries(games).map(([id,g])=>
      '<button type="button" role="tab" id="hr-tab-'+id+'" data-hr-game="'+id+'" aria-controls="hr-board" aria-selected="'+(game===id)+'" tabindex="'+(game===id?'0':'-1')+'">'+
      icon(id)+g.label+'</button>').join('')+'</div>'
  }
  function bindGames(root,room){
    const tabs=root.querySelector('.hr-games');
    async function choose(game){
      if(!Object.hasOwn(games,game)||active!==room||page!=='highlights'||!root.isConnected||game===room.game&&!room.manual)return;
      select('highlights-'+game);
      await showHighlights();
      document.getElementById('hr-tab-'+game)?.focus({preventScroll:true});
    }
    tabs.onclick=ev=>choose(ev.target.closest('[data-hr-game]')?.dataset.hrGame);
    tabs.onkeydown=ev=>{
      const keys=Object.keys(games),i=keys.indexOf(room.game);
      const next={ArrowLeft:(i+keys.length-1)%keys.length,ArrowRight:(i+1)%keys.length,Home:0,End:keys.length-1};
      if(!Object.hasOwn(next,ev.key))return;
      ev.preventDefault();choose(keys[next[ev.key]]);
    };
  }
  function current(room){
    // The manual toolbar also has game tabs. Late checks must never paint into it.
    return !room.manual&&active===room&&page==='highlights'&&document.querySelector('.kill-room[data-game="'+room.game+'"]')
  }
  function sampleButton(which,label='对比'){
    return '<button type="button" class="hr-demo-link" data-hr="demo" data-kind="'+which+'" aria-label="查看'+comparisons[which][0]+'示例">'+icon('play')+label+'</button>';
  }
  function optionRow(key,title,values,demo){
    return '<div class="hr-option"><div class="hr-option-title"><b>'+title+'</b>'+(demo?sampleButton(demo):'')+'</div>'+
      '<div role="group" aria-label="'+title+'" class="hr-segments hr-'+key+'">'+values.map(([id,label])=>
      '<button type="button" data-hr="option" data-setting="'+key+'" data-value="'+id+'" aria-pressed="false">'+label+'</button>').join('')+'</div></div>';
  }
  function toggle(name,title,sub,example){
    const ae=name==='ae';
    return '<div class="hr-switchbox"><div class="hr-sicon">'+icon(name)+'</div><div class="hr-stext"><label for="'+(ae?'hrAe':'hr-'+name)+'">'+title+'</label>'+
      (example?sampleButton(example,sub):'<small>'+sub+'</small>')+'</div><input type="checkbox" class="hr-switch" id="'+(ae?'hrAe" aria-controls="hrAeSetup':'hr-'+name+'" data-option="'+name)+'" aria-label="'+title+'"></div>';
  }
  function kingModes(manual){
    return '<div class="hr-modes" role="group" aria-label="王者制作方式">'+
      '<button type="button" '+(manual?'id="hrBackToPanel" aria-label="回到风格面板"':'disabled')+
      ' aria-pressed="'+!manual+'">'+icon('sparkle')+'风格快剪</button>'+
      '<button type="button" '+(manual?'disabled':'data-hr="manual" aria-label="王者手动编排"')+
      ' aria-pressed="'+manual+'">'+icon('sliders')+'手动编排</button></div>';
  }
  function kingStage(){
    return '<button type="button" class="hr-king-cover" data-hr="reel" aria-label="播放当前剪法的王者示例">'+
      '<img alt=""><span class="hr-king-tag">剪法示例</span><span class="hr-king-play">'+icon('play')+'</span>'+
      '<b></b><small>仅供预览</small></button>';
  }
  function styleCards(game){
    const king=game==='hok';
    return Object.entries(looksFor(game)).map(([id,p])=>{
      const card='<button type="button" data-hr="preset" data-preset="'+id+'" class="hr-look" aria-pressed="false"><img src="'+asset(id+(king?'-hok':''))+'" alt="" draggable="false">'+
        '<span class="hr-look-name"><b>'+p.label+'</b><small>'+p.hint+'</small></span><i>'+icon('check')+'</i></button>';
      if(!king)return card;
      return '<div class="hr-king-style">'+card+'<button class="hr-reel-link" type="button" data-hr="reel" data-look="'+id+'" aria-label="预览'+p.label+'">'+icon('play')+'</button></div>';
    }).join('');
  }
  function materials(room){
    const name=games[room.game].name,king=room.game==='hok';
    return '<section class="hr-sheet hr-inputs" aria-label="制作素材"><div class="hr-section-head"><h2>我的录像 <small class="hr-total"></small></h2>'+
      '<button data-hr="clear" class="hr-link" hidden>清空</button></div>'+
      '<input hidden type="file" multiple accept="video/*,.mkv,.m4v,.avi" aria-label="添加'+name+'录像">'+
      '<div class="hr-stage">'+(king?kingStage():'<button type="button" class="hr-drop" data-hr="local">'+icon('upload')+'<strong>拖入你的游戏录像</strong><small>或点击此处添加，支持多段</small></button>')+
      '<div class="hr-preview" hidden></div></div><div class="hr-caption" hidden><b></b><span></span></div>'+
      '<div class="hr-tools"><button type="button" data-hr="local">'+icon('add')+'添加录像</button><button type="button" data-hr="editor">'+icon('film')+'从剪辑台选</button></div>'+
      (king?'<button type="button" class="hr-link hr-reuse" data-hr="reuseKing" hidden>沿用手动编排里的录像</button>':'')+
      '<div class="hr-list" aria-label="录像顺序"></div><div class="hr-import" role="status" hidden></div>'+
      '<div class="hr-refzone"><div class="hr-section-head"><h2>剪法参考 <small>'+(room.game==='other'?'必选':'选填')+'</small></h2>'+
      '<div class="hr-links"><button type="button" data-hr="refEditor">剪辑台</button><button type="button" data-hr="refLocal">'+icon('add')+'本地</button></div></div>'+
      '<input id="hrRefs" type="file" hidden multiple aria-label="添加剪法参考" accept="video/*,.mkv,.m4v,.avi">'+
      '<div class="hr-url">'+icon('link')+'<input id="hrLink" placeholder="粘贴抖音链接或整段分享文字" aria-label="抖音作品链接或整段分享文字" maxlength="4096" autocomplete="off" spellcheck="false">'+
      '<button type="button" data-hr="link">读取</button></div>'+
      '<p class="hr-ref-note" role="status"></p><div class="hr-refs"></div></div>'+
      '<div class="hr-songzone"><div class="hr-section-head"><h2>配乐 <small class="hr-music-amount"></small></h2>'+
      '<div class="hr-links"><button data-hr="librarySong" type="button">用过的配乐</button><button data-hr="music" type="button">'+icon('add')+'添加</button></div></div>'+
      '<input id="hrSong" multiple type="file" hidden aria-label="选择配乐" accept="audio/*,video/*,.mkv,.flac,.m4a">'+
      optionRow('songs','配乐数量',[[0,'仅原声'],[1,'1 首'],[2,'2 首'],[3,'3 首']])+
      '<div class="hr-music" hidden></div></div></section>';
  }
  function layout(room){
    const g=games[room.game],king=room.game==='hok';
    const examples=king?
      [['slow','clean-hok','镜 · 镜阵入场','原速与收势慢放'],['finish','cinema-hok','镜 · 刃光收尾','基础慢放与 AE 精剪']]:
      [['finish','cinema','小半 · 三角洲','慢放与 AE 特效'],['slow','pulse-hok','镜 · 王者荣耀','原速与局部慢放']];
    const count=[[-1,'自动'],[0,'无'],...[1,2,3,4,5].map(x=>[x,x+' 次'])];
    return '<div class="kill-room hr-studio" data-game="'+room.game+'"><div class="hr-top"><div class="hr-title"><h1>击杀秀专区</h1>'+gameTabs(room.game)+'</div>'+
      '<div class="hr-actions">'+(king?kingModes(false):'')+sampleButton('finish','效果对比')+'</div></div>'+
      '<div class="hr-body" role="tabpanel" id="hr-board" aria-labelledby="hr-tab-'+room.game+'">'+materials(room)+
      '<section class="hr-sheet hr-custom" aria-label="剪辑设置"><div class="hr-section-head"><h2>选择风格</h2><span class="hr-style-meta"></span></div>'+
      '<div class="hr-looks" role="group" aria-label="选择风格">'+styleCards(room.game)+'</div>'+
      '<div class="hr-section-head hr-finetitle"><h2>'+icon('sliders')+'成片设置</h2><button type="button" data-hr="reset" class="hr-link">恢复风格默认值</button></div>'+
      '<div class="hr-preferences">'+optionRow('duration','成片时长',durations.map(v=>[v,v==='auto'?'自动':v.replace('-','–')+' 秒']))+
      optionRow('slow','慢动作',count,'slow')+(king?optionRow('slowFocus','慢放落点',kingFocus):'')+optionRow('heavy','重特效',count,'finish')+'</div>'+
      '<div class="hr-switches">'+toggle('speed','微加速','1.12 倍对比','tempo')+toggle('blur','运动模糊','查看对比','blur')+
      toggle('shake','多次震动','查看对比','shake')+toggle('ae','调用 AE','本机精剪')+'</div>'+
      '<div id="hrAeSetup" class="hr-ae" hidden><div class="hr-ae-info"><span role="status"></span><button type="button" data-hr="aeChoose">选择 AE</button><button type="button" data-hr="aeCheck">重新检测</button></div>'+
      '<label class="hr-delegate"><input type="checkbox" id="hrPlugins">已确认授权，启用检测到的第三方插件</label>'+
      '<div class="hr-ae-options"></div><div class="hr-ae-note" role="status"></div></div>'+
      '<div class="hr-footnotes"><label class="hr-delegate"'+(room.game==='delta'?'':' hidden')+'><input type="checkbox" id="hrDelegate">由 AI 选切刀和慢放位置</label>'+
      '<span class="hr-limit-note">次数为上限，按有效镜头安排</span><button type="button" data-hr="notes" class="hr-link" aria-controls="hrBrief" aria-expanded="false">'+icon('add')+'补充要求</button></div>'+
      '<textarea id="hrBrief" aria-label="补充剪辑要求" rows="2" maxlength="1200" placeholder="'+e(g.example)+'" hidden></textarea>'+
      '<div class="hr-cases" aria-label="实拍案例对比">'+
      examples.map(([id,cover,name,detail])=>
        '<button type="button" data-hr="demo" data-kind="'+id+'"><img alt="" src="'+asset(cover)+'"><span><b>'+name+'</b><small>'+detail+'</small></span>'+icon('play')+'</button>').join('')+'</div>'+
      '<div class="hr-submit"><div class="hr-planline"><b>'+icon('time')+'<span class="hr-estimate"></span></b><small class="hr-summary"></small></div>'+
      '<button type="button" class="hr-run" data-hr="run" aria-describedby="hrState" disabled>'+icon('sparkle')+'确认制作</button></div>'+
      '<div id="hrState" role="status"></div><div class="hr-receipt" hidden><button data-hr="copy" type="button">复制任务指令</button><button data-hr="export" type="button">导出任务</button></div>'+
      '</section></div></div>';
  }
  function mount(){
    const room=active;
    if(!room||room.manual)return;
    $('#workspace').innerHTML=layout(room);
    const root=current(room),file=root.querySelector('input[type=file]'),brief=root.querySelector('textarea');
    brief.hidden=!room.brief;
    root.querySelector('[data-hr=notes]').setAttribute('aria-expanded',String(!brief.hidden));
    const link=root.querySelector('#hrLink');
    link.onpaste=ev=>{
      const text=ev.clipboardData?.getData('text/plain');
      if(!text||!shareLink(text))return;
      ev.preventDefault();link.value=shareLink(text);importLink(room,link);
    };
    link.oninput=()=>{room.linkError='';status(room)};
    link.onkeydown=ev=>{if(ev.key==='Enter'&&!ev.isComposing){ev.preventDefault();importLink(room,link)}};
    root.querySelectorAll('[data-option]').forEach(el=>el.onchange=()=>{
      room.options[el.dataset.option]=el.checked;save(room);status(room)
    });
    brief.value=room.brief;brief.oninput=()=>{room.brief=brief.value;save(room);status(room)};
    file.onchange=()=>{const files=[...file.files];file.value='';importFiles(room,files)};
    const refs=root.querySelector('#hrRefs'),song=root.querySelector('#hrSong'),delegate=root.querySelector('#hrDelegate');
    refs.onchange=()=>{const files=[...refs.files];refs.value='';importFiles(room,files,true)};
    bindFileDrop(root.querySelector('.hr-refzone'),files=>importFiles(room,files,true));
    song.onchange=()=>{const files=[...song.files];song.value='';importSong(room,files)};
    bindFileDrop(root.querySelector('.hr-songzone'),files=>importSong(room,files));
    delegate.onchange=()=>{room.delegate=delegate.checked;room.askedToChoose=!delegate.checked;status(room)};
    root.querySelector('#hrAe').onchange=safe(async ev=>{
      room.useAE=ev.target.checked;room.aeNote='';room.aeCheck=null;room.aeNative=true;
      if(room.useAE)await checkAe(room);
      else status(room);
    });
    root.querySelector('#hrPlugins').onchange=ev=>{room.aeNative=!ev.target.checked;status(room)};
    bindFileDrop(root,files=>importFiles(room,files));
    bindGames(root,room);
    root.onclick=safe(ev=>click(room,root,file,ev));
    bindSort(room,root.querySelector('.hr-list'));
    render(room);
  }
  function render(room){
    const root=current(room);if(!root)return;
    const clips=room.clips,index=clips.findIndex(m=>m.id===room.selected),m=clips[index];
    const stage=root.querySelector('.hr-preview'),caption=root.querySelector('.hr-caption');
    root.querySelector('.hr-drop,.hr-king-cover').hidden=!!m;
    if(room.game==='hok'){
      const reuse=root.querySelector('[data-hr=reuseKing]');
      reuse.hidden=!!clips.length||!manualKeys().length;
      reuse.disabled=room.busy||!!room.pending;
    }
    stage.hidden=caption.hidden=!m;
    if(stage.dataset.current!==(m?.id||'')){
      stage.querySelector('video')?.pause();stage.replaceChildren();stage.dataset.current=m?.id||'';
      if(m){
        const video=document.createElement('video');
        video.controls=true;video.preload='metadata';video.playsInline=true;
        video.poster='/api/poster/'+m.id;video.src='/api/clip/'+m.id;video.setAttribute('aria-label','预览 '+m.name);
        stage.append(video)
      }
    }
    if(m){
      caption.querySelector('b').textContent=m.name;
      caption.querySelector('span').textContent=(index+1)+' / '+clips.length+'　'+clock(m.seconds)
    }
    root.querySelector('.hr-total').textContent=clips.length?clips.length+' 条 · '+clock(clips.reduce((sum,row)=>sum+row.seconds,0)):'';
    root.querySelector('[data-hr=clear]').hidden=!clips.length;
    root.querySelector('[data-hr=clear]').disabled=!!room.pending||room.busy;
    const list=root.querySelector('.hr-list');
    const examples=root.querySelector('.hr-cases'),target=root.querySelector(clips.length?'.hr-submit':'.hr-refzone');
    if(examples.nextElementSibling!==target)target.before(examples);
    const action=(k,title,disabled)=>'<button type="button" data-hr="'+k+'" aria-label="'+title+'" title="'+title+'"'+(disabled?' disabled':'')+'>'+icon(k)+'</button>';
    list.innerHTML=clips.length?clips.map((row,i)=>'<div class="hr-row" draggable="true" data-id="'+row.id+'">'+
      '<button type="button" class="hr-choose" data-hr="select" aria-pressed="'+(row===m)+'" title="'+e(row.name)+'">'+
      '<span class="hr-no">'+String(i+1).padStart(2,'0')+'</span><img alt="" draggable="false" loading="lazy" src="/api/poster/'+row.id+'"><span><b>'+e(row.name)+'</b><small>'+clock(row.seconds)+'</small></span></button>'+
      action('up','上移第'+(i+1)+'条',!i)+action('down','下移第'+(i+1)+'条',i===clips.length-1)+action('remove','移除第'+(i+1)+'条',false)+'</div>').join(''):
      '<div class="hr-blank">'+icon('film')+'<span>点选录像可预览<br>拖动可调整顺序</span></div>';
    list.hidden=!clips.length;
    root.querySelector('.hr-refs').innerHTML=room.refs.map((r,i)=>'<div data-id="'+r.id+'">'+
      '<button type="button" data-hr="refPreview" title="'+e(r.name)+'"><img src="/api/poster/'+r.id+'" alt=""><span>'+e(r.name)+'</span><small>'+clock(r.seconds)+'</small></button>'+
      '<button type="button" data-hr="refRemove" aria-label="移除参考 '+(i+1)+'">'+icon('remove')+'</button></div>').join('');
    const music=root.querySelector('.hr-music');
    music.hidden=!room.songs.length;
    const queue=room.songs.map(m=>m.id).join(':');
    if(music.dataset.current!==queue){
      music.dataset.current=queue;
      music.innerHTML=room.songs.map((song,i)=>'<div class="hr-audio" data-id="'+song.id+'">'+
        '<button type="button" data-hr="listen" aria-label="试听 '+e(song.name)+'">'+icon('play')+'<b>'+e(song.name)+'</b><small>'+clock(song.seconds)+'</small></button>'+
        '<button type="button" data-hr="unmusic" aria-label="移除第 '+(i+1)+' 首">'+icon('remove')+'</button>'+
        '<audio controls hidden preload="none" src="/api/clip/'+song.id+'"></audio></div>').join('')
    }
    status(room)
  }
  function paintOptions(room,root){
    const options=room.options,n=room.songs.length;
    const chosen=looksFor(room.game)[options.style];
    if(room.game==='hok'){
      const cover=root.querySelector('.hr-king-cover');
      if(cover.dataset.look!==options.style){
        cover.dataset.look=options.style;
        cover.querySelector('img').src=asset(options.style+'-hok');
        cover.querySelector('b').textContent='镜 · '+chosen.sample;
        cover.setAttribute('aria-label','预览镜的'+chosen.label+'剪法');
      }
      root.querySelector('.hr-slowFocus').closest('.hr-option').hidden=options.slow===0;
      root.querySelector('[data-hr=reuseKing]').disabled=!!room.pending||room.busy;
      root.querySelector('[data-hr=manual]').disabled=!!room.pending||room.busy;
    }
    root.querySelectorAll('[data-setting]').forEach(b=>{
      const key=b.dataset.setting;
      b.setAttribute('aria-pressed',String(b.dataset.value===String(key==='songs'?room.songCount:options[key])));
      b.disabled=room.busy;
    });
    root.querySelectorAll('[data-preset]').forEach(b=>{
      b.setAttribute('aria-pressed',String(b.dataset.preset===options.style));
      b.disabled=room.busy;
    });
    root.querySelectorAll('[data-option]').forEach(b=>{b.checked=options[b.dataset.option];b.disabled=room.busy});
    root.querySelector('.hr-music-amount').textContent=room.songCount?n+' / '+room.songCount+' 首':'';
    root.querySelector('[data-hr=music]').disabled=n>=3||!!room.pending||room.busy;
    root.querySelector('[data-hr=librarySong]').disabled=n>=3||!!room.pending||room.busy;
    root.querySelector('#hrLink').disabled=!!room.fetching||room.busy;
    root.querySelector('[data-hr=link]').disabled=!!room.fetching||room.busy;
    root.querySelector('[data-hr=link]').textContent=room.fetching?'读取中…':'读取';
    const note=root.querySelector('.hr-ref-note');
    note.classList.toggle('hr-error',!!room.linkError);
    note.textContent=room.linkError||room.fetching&&'正在读取公开画面，完成后可预览…'||
      (room.refs.length?'已添加 '+room.refs.length+' 条参考。只学剪法，不进正片。':
       room.game==='other'?'先加一条有权使用的参考，自动识别游戏和剪法。':'仅参考有权使用的公开视频，不会剪入成片。');
    const changed=['slow','heavy','speed','blur','shake','slowFocus'].some(k=>options[k]!==chosen[k]);
    root.querySelector('.hr-style-meta').textContent=(changed?'已微调':'已套用')+' · '+chosen.label;
    const time=estimate(room);
    const minutes=time?time.low+'–'+time.high+' 分钟':'';
    const eta=root.querySelector('.hr-estimate');
    eta.textContent=time?'预计制作 '+minutes:'添加录像后估算制作时间';
    eta.title='按素材时长和效果粗估，实际受网络、模型和电脑性能影响，不含排队与等待确认。';
    const remaining=room.songCount-n;
    root.querySelector('.hr-summary').textContent=remaining>0?'再选 '+remaining+' 首配乐':
      (room.useAE?'AE 精剪':'本地代码')+' · '+(options.duration==='auto'?'智能定长':options.duration.replace('-','–')+' 秒')+' · '+
      (n?n+' 首配乐':'游戏原声');
  }
  function choosePreset(room,id){
    if(!Object.hasOwn(looksFor(room.game),id))return;
    room.options=settings({style:id,duration:room.options.duration},room.game);
    room.delegate=room.game!=='delta'||!room.askedToChoose;
    save(room);status(room);
  }
  function showReel(room,style){
    const root=current(room);
    if(!root||room.game!=='hok'||!Object.hasOwn(kingLooks,style))return;
    root.querySelectorAll('video,audio').forEach(v=>v.pause());
    const d=document.createElement('dialog');
    d.className='hr-samples hr-reel';
    d.setAttribute('aria-label','王者剪法预览');
    d.innerHTML='<div class="hr-section-head"><h2>镜 · 四波六杀</h2><button type="button" data-close aria-label="关闭">'+icon('remove')+'</button></div>'+
      '<div class="hr-sample-tabs" role="group" aria-label="切换剪法示例">'+Object.entries(kingLooks).map(([key,p])=>
        '<button type="button" data-preview="'+key+'">'+p.label+'</button>').join('')+'</div>'+
      '<div class="hr-reel-screen"></div><p></p><div class="hr-sample-footer"><button type="button" data-close>返回</button>'+
      '<button type="button" data-apply></button></div>';
    const paint=id=>{
      style=id;
      const p=kingLooks[id],img=document.createElement('img');
      d.querySelectorAll('[data-preview]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.preview===id)));
      img.alt=p.sample+' · '+p.label;img.src=asset('reel-'+id+'-hok');
      d.querySelector('.hr-reel-screen').replaceChildren(img);
      d.querySelector('p').textContent=p.story;
      d.querySelector('[data-apply]').textContent='套用'+p.label;
      d.querySelector('[data-apply]').disabled=room.busy;
    };
    d.addEventListener('close',()=>d.remove(),{once:true});
    d.onclick=ev=>{
      const target=ev.target.closest('button');
      if(!target)return;
      if(target.hasAttribute('data-close'))return d.close();
      if(Object.hasOwn(kingLooks,target.dataset.preview))return paint(target.dataset.preview);
      if(target.hasAttribute('data-apply')&&!room.busy&&root===current(room)){choosePreset(room,style);d.close()}
    };
    root.append(d);paint(style);d.showModal();
  }
  function showDemo(room,which){
    const root=current(room);
    const king=room.game==='hok',examples=king?kingComparisons:comparisons;
    if(!root||!Object.hasOwn(examples,which))return;
    const d=document.createElement('dialog');
    d.className='hr-samples';d.setAttribute('aria-label','剪辑效果对比');
    root.querySelectorAll('video,audio').forEach(v=>v.pause());
    d.innerHTML='<div class="hr-section-head"><h2>效果对比</h2><button type="button" data-sample="close" aria-label="关闭">'+icon('remove')+'</button></div>'+
      '<div class="hr-sample-tabs">'+Object.entries(examples).map(([id,row])=>'<button type="button" data-sample="'+id+'">'+row[0]+'</button>').join('')+'</div>'+
      '<div class="hr-sample-labels"><b></b><b></b></div><div class="hr-sample-film"></div>'+
      '<p></p><div class="hr-sample-footer"><button type="button" data-sample="left"></button><button type="button" data-sample="right"></button></div>';
    root.append(d);
    function paint(id){
      which=id;
      const [,left,right,caption]=examples[id];
      d.querySelectorAll('.hr-sample-tabs button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.sample===id)));
      d.querySelectorAll('.hr-sample-labels b').forEach((b,i)=>{b.textContent=i?right:left});
      const image=document.createElement('img');image.alt=left+' 与 '+right+' 动态对比';
      image.src=asset(king?id+'-hok':id);d.querySelector('.hr-sample-film').replaceChildren(image);
      d.querySelector('p').textContent=caption;
      d.querySelector('[data-sample=left]').textContent=id==='finish'?(king?'选完整连招':'选干净慢放'):'用左边的效果';
      d.querySelector('[data-sample=right]').textContent=id==='finish'?(king?'选高光收尾':'选高燃风格'):'用右边的效果';
    }
    d.addEventListener('close',()=>d.remove(),{once:true});
    d.addEventListener('click',ev=>{
      const k=ev.target.closest('[data-sample]')?.dataset.sample;
      if(k==='close')return d.close();
      if(Object.hasOwn(examples,k))return paint(k);
      if(!['left','right'].includes(k)||room.busy)return;
      const apply=k==='right',o=room.options;
      if(which==='finish')choosePreset(room,apply?'cinema':'clean');
      else if(which==='slow'){
        o.slow=apply?Math.max(o.slow,1):0;
        if(king&&apply)o.slowFocus='skill';
      }
      else o[which==='tempo'?'speed':which]=apply;
      save(room);status(room);d.close();
    });
    paint(which);d.showModal();
  }
  function manualKeys(){
    if(typeof highlightDraft==='undefined'||!Array.isArray(highlightDraft?.media))return [];
    return [...new Set(highlightDraft.media.filter(id=>typeof id==='string'&&/^[a-f0-9]{32}$/.test(id)))];
  }
  async function reuseKing(room,root){
    if(room.game!=='hok'||room.pending||room.busy||room.clips.length)return;
    const keys=manualKeys();
    room.pending++;status(room);
    try{
      const {items}=await api('/api/state?workspace=highlights');
      if(current(room)!==root||room.busy||room.clips.length)return;
      const available=new Map(items.filter(m=>m.kind==='素材'&&m.role!=='音效'&&m.role!=='击杀秀').map(m=>[m.id,m]));
      const valid=keys.map(id=>clip(available.get(id))).filter(m=>m&&!room.refs.some(r=>r.id===m.id));
      if(!valid.length)throw Error('没有可沿用的游戏录像，请添加本机录像。');
      room.clips=valid;room.selected=valid[0].id;room.error='';save(room);render(room);
      toast('已沿用 '+valid.length+' 条录像，手动编排草稿已保留。');
    }finally{room.pending--;status(room)}
  }
  async function importLink(room,input){
    if(room.busy||room.fetching)return;
    const url=shareLink(input.value);
    if(!url){room.linkError='没有识别到抖音视频，请粘贴单条作品链接或分享文字。';status(room);return}
    if(room.imports.has(url)&&room.refs.some(m=>m.id===room.imports.get(url))){
      input.value='';room.linkError='';status(room);toast('这条视频已在剪法参考中。');return;
    }
    room.fetching=true;room.pending++;room.linkError='';status(room);
    try{
      const item=await studioChat.post('/api/highlight-reference',{url});
      if(!clip(item)||item.kind!=='参考'||item.role!=='击杀秀')throw Error('参考视频读取未完成，请重试。');
      add(room,item,true);room.imports.set(url,item.id);input.value='';
      const here=current(room);
      if(here)here.querySelector('#hrLink').value='';
    }catch(e){room.linkError=e.message||'无法读取该作品，请重试或选择本地视频。'}
    finally{room.pending--;room.fetching=false;status(room)}
  }
  function recentMusic(){
    try{
      const ids=JSON.parse(localStorage.getItem(key+'recentMusic'));
      if(Array.isArray(ids))return ids.filter(id=>typeof id==='string'&&/^[0-9a-f]{32}$/.test(id)).slice(0,12);
    }catch{}
    return [];
  }
  function rememberMusic(ids){
    try{localStorage.setItem(key+'recentMusic',JSON.stringify([...new Set([...ids,...recentMusic()])].slice(0,12)))}catch{}
  }
  async function selectCount(room,root,n){
    if(room.pending||room.busy||![0,1,2,3].includes(n))return;
    if(room.songs.length)rememberMusic(room.songs.map(m=>m.id));
    room.songCount=n;room.songs=room.songs.slice(0,n);save(room);render(room);
    if(n<=room.songs.length)return;
    const ids=recentMusic().filter(id=>!room.songs.some(s=>s.id===id));
    if(!ids.length){root.querySelector('#hrSong').click();return}
    // Only reuse music previously selected for this tool and still owned locally.
    room.pending++;status(room);
    try{
      const {items}=await api('/api/state?workspace=highlights');
      if(current(room)!==root||room.busy||room.songCount!==n)return;
      const byId=new Map((items||[]).filter(r=>r.mine!==false&&r.kind==='参考'&&r.role==='音效'&&clip(r)).map(r=>[r.id,r]));
      const candidates=ids.map(id=>byId.get(id)).filter(Boolean);
      const old=room.songs.length;
      for(const row of candidates.slice(0,n-old))add(room,row);
      if(room.songs.length>old)toast('已选用最近的配乐，可试听或更换。');
      if(room.songs.length<n)toast('还有 '+(n-room.songs.length)+' 首待选，请点「添加」或「用过的配乐」。');
    }catch{toast('配乐列表暂时不可用，可以点「添加」选取本地音乐。')}
    finally{room.pending--;status(room)}
  }
  async function songLibrary(room){
    const response=await api('/api/state?workspace=highlights');
    const root=current(room);if(!root)return;
    const choices=(response.items||[]).filter(r=>r.role==='音效'&&r.kind==='参考'&&clip(r)&&
      r.mine!==false&&!room.songs.some(row=>row.id===r.id));
    if(!choices.length){toast('还没有其他可选配乐，请用「添加」选择本地音乐。');return}
    const d=document.createElement('dialog');d.className='hr-samples hr-songs-dialog';
    d.setAttribute('aria-label','选择用过的配乐');
    d.innerHTML='<div class="hr-section-head"><h2>用过的配乐</h2><button type="button" aria-label="关闭">'+icon('remove')+'</button></div>'+
      '<div class="hr-song-choices">'+choices.map((v,i)=>'<button type="button" data-index="'+i+'">'+icon('song')+'<b>'+e(v.name)+'</b><span>'+clock(v.seconds)+'</span></button>').join('')+'</div>';
    d.onclick=ev=>{
      const b=ev.target.closest('button');if(!b)return;
      if(b.hasAttribute('data-index')&&!room.busy&&room.songs.length<3)add(room,choices[Number(b.dataset.index)]);
      d.close();
    };
    root.append(d);d.addEventListener('close',()=>d.remove(),{once:true});d.showModal();
  }
  function status(room){
    const root=current(room);if(!root)return;
    const progress=root.querySelector('.hr-import'),run=root.querySelector('.hr-run');
    progress.hidden=!(room.status||room.error);progress.textContent=room.status||room.error;
    progress.classList.toggle('hr-error',!room.status&&!!room.error);
    progress.style.setProperty('--hr-pct',room.status?room.progress+'%':'0%');
    root.querySelector('[data-hr=clear]').disabled=!!room.pending||room.busy;
    run.disabled=!room.clips.length||!!room.pending||room.busy||room.aeBusy||
      (room.useAE&&!room.aeCheck?.installed)||(room.game==='other'&&!room.refs.length)||room.songs.length!==room.songCount||!!root.querySelector('#hrLink').value.trim();
    const message=root.querySelector('#hrState');
    paintOptions(room,root);
    const delegate=root.querySelector('#hrDelegate');
    delegate.checked=room.delegate;
    delegate.disabled=room.busy||!!room.pending;
    const choice=root.querySelector('#hrAe'),setup=root.querySelector('#hrAeSetup');
    choice.checked=room.useAE;choice.disabled=room.busy||room.aeBusy;
    setup.hidden=!room.useAE;
    if(room.useAE){
      const info=room.aeCheck,installed=info?.installed;
      setup.querySelector('.hr-ae-info span').textContent=room.aeBusy?'正在检测本机组件…':
        installed?info.version:'未找到可用的 AE，可取消勾选继续本地剪辑。';
      const plugins=setup.querySelector('#hrPlugins');
      plugins.checked=!room.aeNative;
      plugins.closest('label').hidden=!installed||!info.plugins?.length;
      plugins.disabled=room.busy||room.aeBusy;
      const missing=['sapphire','rsmb'].filter(id=>!info?.plugins?.includes(id));
      const box=setup.querySelector('.hr-ae-options');
      box.innerHTML=!installed?'':missing.length?
        '<p>可用 AE 原生效果完成。需要以下插件时，可查询 LookAE 并安装厂商授权版。</p>'+
        missing.map(id=>'<div class="hr-ae-plugin"><span>'+(id==='sapphire'?'Sapphire':'RSMB Pro')+'</span>'+
        ['catalog','download','install'].map((act,j)=>'<button type="button" data-hr="aeSetup" data-product="'+id+'" data-do="'+act+'">'+
          ['LookAE','厂商下载','校验安装'][j]+'</button>').join('')+'</div>').join(''):
        '<p>'+(room.aeNative?'默认用 AE 原生效果，不需要另装插件。':'将使用 Sapphire 和 RSMB Pro，请确认许可有效，避免试用水印。')+'</p>';
      setup.querySelector('.hr-ae-note').textContent=room.aeNote||'';
      setup.querySelectorAll('button').forEach(b=>{b.disabled=room.busy||room.aeBusy});
    }
    const receipt=room.delivery?.signature===JSON.stringify(snapshot(room))?room.delivery:null;
    const direct=canSendDelta(),platform=!!window.suitePoints&&direct;
    const label=room.busy?'正在准备…':!direct?'生成本机剪辑任务':room.delegate?'确认制作':'先看切刀候选';
    if(run.textContent!==label)run.innerHTML=icon('sparkle')+label;
    root.querySelector('.hr-receipt').hidden=platform||!receipt?.task||room.busy;
    message.textContent=room.busy?'正在核对录像和任务状态…':room.pending?'正在准备素材…':
      !room.clips.length?'请先添加游戏录像，或从剪辑台直接选取。':
      root.querySelector('#hrLink').value.trim()?'请读取参考链接或先清空链接。':
      room.game==='other'&&!room.refs.length?'其他游戏需要一条剪法参考，可以直接粘贴抖音分享。':
      room.songs.length!==room.songCount?'请补选配乐，或切换到「仅原声」。':receipt?.note||
      (!direct?'当前通道可以生成本机任务，复制到 Codex 后再执行。':
        (room.delegate?'自动选点并出片，成片在工程聊天查看。':'先在工程聊天看实帧，确认位置后再制作。')+
        (platform?'提交前确认平台积分。':''));
  }
  function add(room,item,reference=false){
    const m=clip(item);
    if(!m)throw Error('这份文件没有可用的视频时长，请换一条录像。');
    if(reference){
      if(item.kind!=='素材'&&item.role!=='击杀秀')throw Error('请用视频作为参考。');
      if(room.clips.some(x=>x.id===m.id))throw Error('这条已用于正片，请先从我的录像移除。');
      if(!room.refs.some(x=>x.id===m.id))room.refs.push(m);
      room.linkError='';
      const field=current(room)?.querySelector?.('#hrLink');
      if(field)field.value='';
    }else if(item.role==='音效'){
      if(room.songs.some(s=>s.id===m.id))return;
      if(room.songs.length>=3)throw Error('最多选择三首配乐，请先移除一首。');
      room.songs.push(m);room.songCount=Math.max(room.songCount,room.songs.length);
      rememberMusic(room.songs.map(s=>s.id));
    }
    else{
      if(item.kind!=='素材')throw Error('这里只接收游戏录像。');
      if(room.refs.some(x=>x.id===m.id))throw Error('这条已作为剪法参考，请先从参考视频移除。');
      if(!room.clips.some(x=>x.id===m.id)){room.clips.push(m)}
      room.selected||=m.id;
    }
    save(room);render(room);
  }
  function enqueue(room,rows,load,notify,reference=false){
    if(!rows.length)return Promise.resolve(false);
    room.pending++;status(room);
    const task=room.queue.then(async()=>{
      room.error='';
      const errors=[];
      for(const [i,row] of rows.entries()){
        const report=(pct=0,phase='')=>{
          room.progress=(i+pct/100)/rows.length*100;
          room.status='导入 '+(i+1)+' / '+rows.length+' · '+(phase==='processing'?'正在读取':pct+'%')+' · '+row.name;
          status(room);notify?.(room.status)
        };
        try{
          report();
          const item=await load(row,info=>report(info.pct,info.phase));
          add(room,item,reference)
        }catch(error){errors.push(row.name+' · '+error.message)}
      }
      room.error=errors.length?errors.length+' 份未导入。'+errors[0]:'';
      if(room.error&&notify)throw Error(room.error);
      return errors.length<rows.length
    }).finally(()=>{room.pending--;room.status='';status(room)});
    room.queue=task.catch(()=>{});
    return task
  }
  function importFiles(room,files,reference=false){
    if(!reference&&files.length===1&&/\.(mp3|wav|m4a|aac|flac|ogg|opus|wma|aiff?)$/i.test(files[0].name)){
      return importSong(room,files)
    }
    return enqueue(room,files,(file,report)=>{
      if(!/\.(mp4|mov|webm|mkv|m4v|avi)$/i.test(file.name))throw Error('请选择 MP4、MOV、WebM、MKV、M4V 或 AVI 录像。');
      const q=new URLSearchParams({workspace:'highlights',kind:'素材',name:file.name,highlightGame:room.game});
      if(reference){q.set('kind','参考');q.set('role','击杀秀')}
      return uploadFile('/api/upload?'+q,file,report)
    },null,reference).catch(err=>toast(err.message))
  }
  function importSong(room,files){
    if(!files.length)return;
    if(files.length+room.songs.length>3){toast('最多选择三首配乐。');return}
    return enqueue(room,files,(file,report)=>{
      const q=new URLSearchParams({workspace:'highlights',kind:'参考',role:'音效',name:file.name,highlightGame:room.game});
      return uploadFile('/api/upload?'+q,file,report)
    }).catch(err=>toast(err.message))
  }
  async function pickEditor(room,button,reference=false){
    if(!window.filmDesk?.pickEditor)throw Error('剪辑台未连接，请先添加本地录像。');
    button.disabled=true;
    try{
      await window.filmDesk.pickEditor({title:reference?'从剪辑台选参考视频':'从剪辑台选录像',videoOnly:true,verb:reference?'仅用作参考':'添加到我的录像',
        commit:(rows,context,notify)=>{
          if(!current(room))throw Error('已切换游戏，请在当前专区重新选录像。');
          return enqueue(room,rows,row=>api('/api/editor-media',
            {action:'import',workspace:'highlights',id:row.id,highlightGame:room.game}),notify,reference)
        }})
    }finally{button.disabled=false}
  }
  function move(room,id,index){
    const clips=room.clips,from=clips.findIndex(m=>m.id===id);
    if(from===index||from<0||index<0||index>=clips.length)return;
    clips.splice(index,0,clips.splice(from,1)[0]);save(room);render(room)
  }
  function bindSort(room,list){
    let moving='';
    const reset=()=>list.querySelectorAll('.hr-target').forEach(row=>row.classList.remove('hr-target'));
    list.ondragstart=ev=>{
      moving=ev.target.closest('[data-id]')?.dataset.id||'';
      if(moving){ev.dataTransfer.setData('application/x-langye-highlight',moving);ev.dataTransfer.effectAllowed='move'}
    };
    list.ondragover=ev=>{
      if(!moving)return;
      ev.preventDefault();reset();ev.target.closest('[data-id]')?.classList.add('hr-target');
    };
    list.ondrop=ev=>{
      if(!moving)return;
      ev.preventDefault();reset();
      const id=ev.target.closest('[data-id]')?.dataset.id;
      move(room,moving,room.clips.findIndex(m=>m.id===id));moving=''
    };
    list.ondragend=()=>{moving='';reset()};
  }
  async function checkAe(room,action='check'){
    room.aeBusy=true;room.aeNative=true;room.aeNote='';status(room);
    try{room.aeCheck=await studioChat.post('/api/delta-ae',{action})}
    catch(e){room.aeCheck=null;room.aeNote=e.message||'检测失败，请重试。'}
    finally{room.aeBusy=false;status(room)}
  }
  function snapshot(room){
    const songs=room.songs||(room.music?[room.music]:[]);
    const editOptions=room.options&&{...room.options};
    // A legacy automatic anchor and an inactive control must not change the task ID.
    if(editOptions&&(editOptions.slowFocus==='auto'||editOptions.slow===0))delete editOptions.slowFocus;
    return {workspace:'highlights',highlightGame:room.game,gameName:games[room.game].name,
      useAE:room.useAE===true,aePlugins:room.useAE&&!room.aeNative?[...(room.aeCheck?.plugins||[])].sort():[],
      aeHost:room.useAE?room.aeCheck?.host||'':'',
      knifePolicy:room.delegate?'delegate':'confirm',references:room.refs.map(r=>r.id),
      media:room.clips.map(m=>m.id),highlightMusic:songs[0]?.id||'',soundtracks:songs.map(s=>s.id),
      ...(editOptions?{editOptions}:{}),brief:room.brief.trim()}
  }
  function canSendDelta(){
    return typeof window.suiteDispatchTask==='function'&&
      (!window.suitePoints||typeof window.suitePoints.confirm==='function')
  }
  async function submitDelta(request,room){
    const signature=JSON.stringify(request);
    if(request.useAE){
      const info=await studioChat.post('/api/delta-ae',{action:'check'});
      if(!info.installed||info.host!==request.aeHost||request.aePlugins.some(p=>!info.plugins?.includes(p))){
        room.aeCheck=info;throw Error('AE 或插件发生变化，请核对后再提交。')
      }
      if(!current(room)||signature!==JSON.stringify(snapshot(room)))return;
    }
    const task=await studioChat.post('/api/delta-highlights',request);
    const receipt={signature,task,note:'任务已保存到本机，尚未发送。可复制指令到本机 Codex。'};
    room.delivery=receipt;
    if(!canSendDelta())return;
    if(!current(room)||signature!==JSON.stringify(snapshot(room))){
      receipt.note='已切换板块或修改了要求，这次未发送。';return
    }
    const tracking=key+'receipt.'+task.id;
    let previous;
    try{previous=localStorage.getItem(tracking)}catch{}
    if(previous&&!confirm('请先查看工程聊天。若上次已中断，会核对并沿用有效审片记录，新增调用按量计费。若上次已完成，将重新制作。确认继续吗？')){
      receipt.note='没有重复提交，请在工程聊天查看上次记录。';return
    }
    const platform=!!window.suitePoints;
    const title=(games[room.game].label||games[room.game].name)+'击杀秀';
    const q=platform?await window.suitePoints.confirm(title):null;
    if(platform&&!q){receipt.note='已取消本次制作，保留面板选择。';return}
    if(!current(room)||signature!==JSON.stringify(snapshot(room))||platform!==!!window.suitePoints){
      receipt.note='已切换板块、助手或修改了要求，这次未发送。';return
    }
    const choice=platform?{mode:'opencode',quoteRevision:q.revision,expectedProject:q.project,
      prompt:title+(request.editOptions?' · '+looksFor(room.game)[request.editOptions.style].label:'')+' · '+(room.delegate?'一键剪辑':'先看切刀')+(request.brief?' · '+request.brief:'')}:
      {mode:'current',prompt:task.prompt,creatorTuning:window.creatorModels?.snapshot('codex')};
    const mark=state=>{
      try{if(state)localStorage.setItem(tracking,state);else localStorage.removeItem(tracking)}catch{}
    };
    mark('pending');
    let result;
    try{result=await window.suiteDispatchTask({action:'delta-highlights',id:task.id,...choice})}
    catch{result={state:'uncertain'}}
    if(result?.state==='sent'){
      mark('sent');
      receipt.note=platform?(room.delegate?'已交给朗夜帧 AI，请在工程聊天查看进度和成片。':
        '已交给朗夜帧 AI，请到工程聊天看候选实帧并确认慢放。'):request.knifePolicy==='delegate'?'已发给 Codex，请在工程聊天查看剪辑进度。':
        '已发给 Codex，请在工程聊天查看候选，确认切刀位置和慢放。'
    }else if(result?.state==='not_sent'){
      mark(previous);
      receipt.note='未发送。'+(result.note||(platform?'请核对工程和积分设置。':'可复制任务指令到本机 Codex。'))
    }else{
      mark('uncertain');
      receipt.note='未收到明确回执，请先核对工程聊天，避免重复提交。'
    }
  }
  async function transferTask(room,action){
    if(!room.delivery||room.delivery.signature!==JSON.stringify(snapshot(room)))return;
    const {task}=room.delivery;
    if(action==='copy'){
      try{await navigator.clipboard.writeText(task.prompt);toast('已复制本机任务指令。');return}
      catch{
        modal('复制任务指令','<textarea class="hr-instruction-copy" readonly aria-label="三角洲任务指令" rows="8" style="width:100%"></textarea>');
        const area=$('.hr-instruction-copy');area.value=task.prompt;area.select();return
      }
    }
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([JSON.stringify(task,null,2)],{type:'application/json'}));
    a.download=games[room.game].label+'击杀秀-'+task.id.slice(0,8)+'.json';a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1500);
    toast('已导出本机任务引用，不包含录像文件。')
  }
  async function click(room,root,file,ev){
    const b=ev.target.closest('[data-hr]');if(!b||b.disabled||current(room)!==root)return;
    const action=b.dataset.hr,id=b.closest('[data-id]')?.dataset.id,i=room.clips.findIndex(m=>m.id===id);
    switch(action){
      case 'aeCheck':return checkAe(room);
      case 'aeChoose':return checkAe(room,'choose');
      case 'aeSetup':{
        if(!room.useAE||room.aeBusy||room.busy)return;
        const action=b.dataset.do,product=b.dataset.product;
        if(action==='install'&&!confirm('请选择厂商原版 Windows 安装程序。系统会先校验签名与产品名，再由你确认打开安装向导。请先保存 AE 工程。'))return;
        room.aeBusy=true;status(room);
        try{
          const answer=await studioChat.post('/api/delta-ae',{action,product});
          if(action==='install'){room.aeNative=true;room.aeCheck=await studioChat.post('/api/delta-ae',{action:'check'})}
          room.aeNote=answer.message;
        }catch(e){room.aeNote=e.message||'操作未完成，请核对后再试。'}
        finally{room.aeBusy=false;status(room)}
        return;
      }
      case 'manual':
        if(room.game!=='hok'||room.pending||room.busy)return;
        room.manual=true;return showHighlights();
      case 'demo':return showDemo(room,b.dataset.kind);
      case 'reel':return showReel(room,b.dataset.look||room.options.style);
      case 'reuseKing':return reuseKing(room,root);
      case 'librarySong':return songLibrary(room);
      case 'link':return importLink(room,root.querySelector('#hrLink'));
      case 'notes':{
        const notes=root.querySelector('#hrBrief');notes.hidden=!notes.hidden;
        b.setAttribute('aria-expanded',String(!notes.hidden));
        if(!notes.hidden)notes.focus();return;
      }
      case 'reset':return choosePreset(room,room.options.style);
      case 'preset':return choosePreset(room,b.dataset.preset);
      case 'option':{
        const {setting:k,value:v}=b.dataset;
        if(k==='songs')return selectCount(room,root,Number(v));
        if(['slow','heavy','duration'].includes(k)||k==='slowFocus'&&room.game==='hok'){
          room.options=settings({...room.options,[k]:['duration','slowFocus'].includes(k)?v:Number(v)},room.game);save(room);status(room);
        }
        return;
      }
      case 'listen':{
        const audio=b.closest('.hr-audio').querySelector('audio');
        root.querySelectorAll('audio,video').forEach(v=>{if(v!==audio){v.pause();if(v.tagName==='AUDIO')v.hidden=true}});
        if(!audio.paused){audio.pause();audio.hidden=true;return}
        audio.hidden=false;await audio.play();return;
      }
      case 'local':file.click();return;
      case 'editor':return pickEditor(room,b);
      case 'refLocal':return root.querySelector('#hrRefs').click();
      case 'refEditor':return pickEditor(room,b,true);
      case 'refRemove':room.refs=room.refs.filter(m=>m.id!==id);break;
      case 'refPreview':{
        const ref=room.refs.find(m=>m.id===id);
        if(!ref)return;
        root.querySelectorAll('video,audio').forEach(el=>el.pause());
        return modal('剪法参考 · '+ref.name,'<video class="viewer" controls autoplay playsinline src="/api/clip/'+ref.id+'"></video>')
      }
      case 'music':return root.querySelector('#hrSong')?.click();
      case 'copy':case 'export':return transferTask(room,action);
      case 'clear':return confirmModal('清空本次录像','只从'+games[room.game].label+'板块移除这 '+room.clips.length+' 条录像，保留原文件和剪辑要求。','清空录像',()=>{
        room.clips=[];room.selected='';room.error='';room.delegate=true;room.askedToChoose=false;room.useAE=false;room.aeCheck=null;save(room);render(room)
      });
      case 'unmusic':room.songs=room.songs.filter(s=>s.id!==id);room.songCount=room.songs.length;break;
      case 'run':
        if(room.pending||!room.clips.length||room.busy||room.aeBusy||room.useAE&&!room.aeCheck?.installed||
           room.game==='other'&&!room.refs.length||room.songs.length!==room.songCount||root.querySelector('#hrLink').value.trim())return;
        room.busy=true;room.delivery=null;status(room);
        try{await submitDelta(snapshot(room),room)}
        catch(error){room.delivery={signature:JSON.stringify(snapshot(room)),note:error.message||'任务未准备好。'}}
        finally{room.busy=false;status(room)}
        return;
      case 'select':if(i<0||room.selected===id)return;room.selected=id;break;
      case 'up':case 'down':
        move(room,id,i+(action==='up'?-1:1));
        root.querySelector('[data-id="'+id+'"] .hr-choose')?.focus({preventScroll:true});return;
      case 'remove':
        if(i<0)return;
        room.clips.splice(i,1);
        if(room.selected===id)room.selected=room.clips[Math.min(i,room.clips.length-1)]?.id||'';
        break;
      default:return;
    }
    save(room);render(room);
    if(action==='select')root.querySelector('[data-id="'+id+'"] .hr-choose')?.focus({preventScroll:true})
  }
  async function shelf(id){
    const room=active||get('delta');
    const response=await api('/api/state?workspace=highlights');
    const item=response.items.find(m=>m.id===id);
    if(!item)throw Error('未找到刚才传入的录像，请重试。');
    if(item.role==='击杀秀'||item.role==='音效'||item.kind==='素材')add(room,item,item.role==='击杀秀');
    else throw Error('仅可加入游戏录像、剪法参考或配乐。');
    if(!current(room)&&(!active||active===room)){active=room;location.hash='highlights'}
    toast('已加入'+games[room.game].label+'板块 · '+item.name);
  }
  return {select,mount,shelf,gameTabs,bindGames,kingModes,get active(){return active}};
})();
