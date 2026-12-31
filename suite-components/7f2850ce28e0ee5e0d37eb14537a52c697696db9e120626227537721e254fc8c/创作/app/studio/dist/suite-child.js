// UI shared by the signed editor and the independent workspace documents.
// Business logic stays with the original controls (including fee confirmation).
;(()=>{
  'use strict';
  const glyphs={
    opencode:'<circle cx="12" cy="12" r="8" fill="currentColor" fill-opacity=".22"/><path d="M4 14c-1-6 5-12 11-10m5 7c0 7-7 11-13 8M2 17Q10 16 21 7m-3 0h3v3"/>',
    codex:'<path fill="currentColor" fill-opacity=".19" d="m3 7 8-4 8 2 3 10-6 6-11-2-3-6Z"/><path d="m7 9 3 3-3 3m6 0h4"/>',
    claude:'<path stroke-width="2.75" d="M12 3v18M3 12h18M5.64 5.64l12.72 12.72m0-12.72L5.64 18.36M8.55 3.69l6.9 16.62M3.69 15.45l16.62-6.9M3.69 8.55l16.62 6.9M15.45 3.69l-6.9 16.62"/>',
    antigravity:'<path fill="currentColor" d="M2.5 19c4.8-3.6 5.3-15 9.5-15s4.7 11.4 9.5 15c-5.6-.4-6.1-7.1-9.5-7.1S8.6 18.6 2.5 19Z"/>',
    deepseek:'<path fill="currentColor" fill-opacity=".28" d="M2 10q4-7 12 1l3 2Q17 6 22 6l-1 5 2 2-5 1Q9 24 2 10Z"/><path d="M6 11h.3M4 8q3-6 10 0"/>',
    check:'<path d="m5 12 4 4 10-10"/>',
    chevron:'<path d="m6 9 6 6 6-6"/>',
    chat:'<path d="M6 5h12q3 0 3 3v7q0 3-3 3h-7l-5 3v-3q-3 0-3-3V8q0-3 3-3Zm2 5h8m-8 4h5"/>',
    new:'<path d="M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M9 15l1-4 8-8 3 3-8 8Z"/>',
    book:'<path d="M6 3h12v18H6a2 2 0 0 1-2-2V5q0-2 2-2Zm0 14h12M8 8h6m-6 4h4"/>',
    cut:'<rect x="3" y="4" width="18" height="16" rx="4"/><path d="M8 9v6m8-6v6m-8-3h8"/>',
    link:'<path d="M9 15 15 9M8 6l2-2a6 6 0 0 1 9 8l-2 2m-1 4-2 2a6 6 0 0 1-9-8l2-2"/>',
    image:'<rect x="3" y="4" width="18" height="16" rx="4"/><circle cx="9" cy="10" r="1.5"/><path d="m4 18 5-4 3 2 5-6 4 5"/>',
    video:'<rect x="2.5" y="5" width="19" height="14" rx="4"/><path d="m10 9 5 3-5 3z"/>',
    auto:'<path d="m10 4 2 6 6 2-6 2-2 6-2-6-6-2 6-2zM19 2v6m-3-3h6"/>',
    local:'<rect x="2.5" y="4" width="19" height="13" rx="3"/><path d="M12 17v3m-4 0h8"/>',
    other:'<path d="m12 3 2 6 6 3-6 2-2 6-2-6-6-2 6-3Z"/>'
  };
  function icon(doc,key) {
    const svg=doc.createElementNS('http://www.w3.org/2000/svg','svg');
    for(const [k,v] of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':'1.9',
      'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true',width:'16',height:'16'}))svg.setAttribute(k,v);
    svg.classList.add('ly-mark');
    svg.dataset.icon=key;
    svg.innerHTML=Object.hasOwn(glyphs,key)?glyphs[key]:glyphs.other;
    return svg;
  }
  function position(sheet,anchor,kind){
    const win=sheet.ownerDocument.defaultView;
    const rect=anchor.getBoundingClientRect();
    const above=rect.top-18,below=win.innerHeight-rect.bottom-18;
    const up=above>=(kind==='assistants'?320:395)||above>=below;
    const width=Math.min(kind==='assistants'?288:kind==='experience'?384:364,win.innerWidth-20);
    const avail=Math.max(up?above:below, Math.min(200,win.innerHeight-22));
    const rail=anchor.closest('.agent-session-bar')||anchor.closest(':is(#studio-conversation,#board-conversation) [data-composer]');
    const edge=rail?rail.getBoundingClientRect():null;
    const start=edge?Math.min(edge.left,edge.right-width):rect.right-width;
    const x=Math.min(win.innerWidth-width-10,Math.max(10,start));
    const gap=up?win.innerHeight-rect.top+7:rect.bottom+7;
    sheet.style.setProperty('--qp-width',width+'px');
    sheet.style.setProperty('--qp-left',x+'px');
    sheet.style.setProperty('--qp-gap',Math.min(gap,win.innerHeight-avail-10)+'px');
    sheet.style.setProperty('--qp-height',Math.min(avail,kind==='assistants'?402:500)+'px');
    sheet.style.setProperty('--qp-origin',(rect.left+rect.width/2-x)+'px '+(up?'bottom':'top'));
    sheet.dataset.side=up?'top':'bottom';
  }
  // Native modal lifecycle is retained for choices with async validation.
  // Direct user picks open beside the initiating button. Automatic prompts
  // and confirmations without a visible initiator keep their normal position.
  function anchorSheet(sheet,trigger,kind='thread'){
    const doc=sheet.ownerDocument;
    if(!trigger?.isConnected||trigger.ownerDocument!==doc||!trigger.getClientRects().length)return;
    const win=doc.defaultView;
    sheet.dataset.quickPick=kind;
    trigger.setAttribute('aria-expanded','true');
    const fit=()=>position(sheet,trigger,kind);
    fit();
    const inside=e=>{
      const r=sheet.getBoundingClientRect();
      return e.clientX>=r.left&&e.clientX<=r.right&&e.clientY>=r.top&&e.clientY<=r.bottom;
    };
    let down=false;
    const start=e=>{down=e.target===sheet&&!inside(e)};
    const finish=e=>{
      if(down&&e.target===sheet&&!inside(e)&&sheet.open){
        if(sheet.requestClose)sheet.requestClose();
        else if(sheet.dispatchEvent(new win.Event('cancel',{cancelable:true})))sheet.close();
      }
      down=false;
    };
    sheet.addEventListener('pointerdown',start);
    sheet.addEventListener('click',finish);
    win.addEventListener('resize',fit);
    const clear=()=>{
      sheet.removeEventListener('pointerdown',start);
      sheet.removeEventListener('click',finish);
      win.removeEventListener('resize',fit);
      trigger.setAttribute('aria-expanded','false');
      delete sheet.dataset.quickPick;delete sheet.dataset.side;
      for(const prop of ['width','left','gap','height','origin'])sheet.style.removeProperty('--qp-'+prop);
    };
    sheet.addEventListener('close',clear,{once:true});
  }
  const mirrors=new WeakMap();
  function mountPicker(select,opts={}){
    if(!select||mirrors.has(select)||!select.parentNode)return;
    const el=select.ownerDocument.createElement('button');
    const label=select.getAttribute('aria-label')||'选择助手';
    el.type='button';el.className='ly-assistant-trigger';
    if(opts.title)el.dataset.canvasPick=select.classList.contains('agent-mode')?'mode':'model';
    el.setAttribute('aria-haspopup','listbox');el.setAttribute('aria-expanded','false');
    select.after(el);select.classList.add('ly-mirrored');
    let prev='',menu=null;
    function sync(){
      const opt=select.selectedOptions[0];
      const k=opts.key?.(opt)||opt?.value||'other',name=opt?.textContent||'选助手';
      el.disabled=select.disabled;el.hidden=select.hidden;
      if(menu&&(el.disabled||el.hidden||!el.isConnected))menu.hidePopover();
      el.title=select.title||label;
      if(prev===k+':'+name)return;
      prev=k+':'+name;
      const doc=select.ownerDocument,span=doc.createElement('span');
      span.textContent=name;
      el.replaceChildren(icon(doc,k),span,icon(doc,'chevron'));
      el.setAttribute('aria-label',label+'，'+name);
    }
    function open(){
      if(select.disabled||select.hidden||!el.isConnected)return;
      if(menu){menu.hidePopover();return}
      const doc=el.ownerDocument,win=doc.defaultView;
      select.dispatchEvent(new win.Event('focus'));
      const list=doc.createElement('div');menu=list;
      list.popover='auto';list.className='ly-assistants';
      list.setAttribute('role','listbox');list.setAttribute('aria-label',label);
      const title=doc.createElement('div');title.className='ly-pick-title';title.textContent=opts.title||'选择助手';
      list.append(title);
      const enabled=[];
      for(const option of select.options){
        if(option.hidden)continue;
        const item=doc.createElement('button'),copy=doc.createElement('span'),desc=doc.createElement('small');
        item.type='button';item.setAttribute('role','option');item.disabled=option.disabled;
        item.dataset.provider=option.value;
        item.setAttribute('aria-selected',String(option.selected));
        item.tabIndex=-1;
        item.title=option.title;
        desc.textContent=opts.description?.(option)||({opencode:'使用平台积分',codex:'本机账号',claude:'桌面端',antigravity:'桌面端',deepseek:'API 服务'})[option.value]||'';
        copy.textContent=option.textContent;
        item.append(icon(doc,opts.key?.(option)||option.value),copy,desc);
        if(option.selected)item.append(icon(doc,'check'));
        item.onclick=()=>{
          if(select.disabled||option.disabled||option.hidden||!option.isConnected||!select.isConnected)return;
          list.hidePopover();el.focus({preventScroll:true});
          if(option.selected)return;
          select.value=option.value;
          select.dispatchEvent(new win.Event('change',{bubbles:true}));
          sync();
        };
        if(!item.disabled)enabled.push(item);
        list.append(item);
      }
      const fit=()=>position(list,el,'assistants');
      const done=()=>{
        win.removeEventListener('resize',fit);list.remove();
        if(menu===list){menu=null;el.setAttribute('aria-expanded','false')}
      };
      list.addEventListener('beforetoggle',e=>{
        if(e.newState==='closed')win.queueMicrotask(done);
      });
      list.onkeydown=e=>{
        const i=enabled.indexOf(doc.activeElement);
        const next=({ArrowDown:i+1,ArrowUp:i-1,Home:0,End:enabled.length-1})[e.key];
        if(typeof next==='number'){
          e.preventDefault();enabled[(next+enabled.length)%enabled.length]?.focus();
        }else if(e.key==='Escape'||e.key==='Tab'){
          list.hidePopover();el.focus({preventScroll:true});
          if(e.key==='Escape')e.preventDefault();
        }
        e.stopPropagation();
      };
      // A top-layer popover mounted outside the active canvas dialog stays
      // visible but is inert. Keep the list within the trigger's modal.
      (el.closest('dialog[open]')||doc.body).append(list);fit();
      win.addEventListener('resize',fit);list.showPopover();
      el.setAttribute('aria-expanded','true');
      (enabled.find(e=>e.getAttribute('aria-selected')==='true')||enabled[0])?.focus({preventScroll:true});
    }
    el.onclick=open;
    el.onkeydown=e=>{if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();open()}};
    const watch=new MutationObserver(sync);
    watch.observe(select,{attributes:true,childList:true,subtree:true,attributeFilter:['hidden','disabled','selected','title']});
    select.addEventListener('change',sync);
    mirrors.set(select,sync);sync();
  }
  const refresh=select=>mirrors.get(select)?.();
  // The canvas owns its own model catalogue, pricing confirmation and draft.
  // Enhance its actual selectors in place and keep the supplied event handlers.
  const mountedBoards=new WeakSet();
  function mountBoard(panel){
    if(!panel||mountedBoards.has(panel))return;
    const doc=panel.ownerDocument,win=doc.defaultView;
    const $=s=>panel.querySelector(s),provider=$('.film-pick'),thread=$('.film-choose'),fresh=$('.agent-new-chat');
    const mode=$('select.agent-mode'),model=$('select.agent-model'),menu=$('.film-chat');
    if(!provider||!thread||!fresh||!menu||!mode||!model)return;
    mountedBoards.add(panel);panel.dataset.lyCanvas='ready';
    const mark=(button,key)=>{if(button&&!button.querySelector('svg.ly-mark'))button.prepend(icon(doc,key))};
    mark(thread,'chat');thread.querySelector('span').textContent='当前工程聊天';thread.append(icon(doc,'chevron'));
    mark(fresh,'new');fresh.querySelector('span').textContent='新建聊天';
    mark($('[data-experiences]'),'book');mark($('.film-ref'),'link');
    function programme(){
      const wanted=provider.classList.contains('points')?'opencode':
        /claude/i.test(provider.textContent)?'claude':/codex/i.test(provider.textContent)?'codex':'other';
      const current=provider.querySelector('svg.ly-mark');
      if(current?.dataset.icon===wanted)return;
      const emblem=icon(doc,wanted);
      if(current)current.replaceWith(emblem);else provider.prepend(emblem);
    }
    programme();
    new MutationObserver(programme).observe(provider,{attributes:true,attributeFilter:['class'],childList:true,subtree:true,characterData:true});
    const modes={auto:'自动判断对话或创作',image:'可选择图片模型',video:'可选择视频模型',chat:'只回复消息',local:'本机制作流程'};
    mountPicker(mode,{title:'画布任务',description:option=>modes[option.value]||''});
    mountPicker(model,{title:'生成模型',key:()=>mode.value,description:option=>option.title||''});
    const sync=()=>{refresh(mode);refresh(model)};
    panel.addEventListener('click',()=>win.queueMicrotask(sync));
    mode.addEventListener('change',sync);model.addEventListener('change',sync);
    new MutationObserver(sync).observe($('.agent-policy'),{childList:true,characterData:true,subtree:true});
    const fit=()=>{if(!menu.hidden)position(menu,provider,'assistants')};
    menu.setAttribute('role','dialog');menu.setAttribute('aria-label','选择画布助手');
    provider.setAttribute('aria-expanded','false');
    const floats=typeof menu.showPopover==='function';
    if(floats)menu.popover='manual';
    function closeMenu(keep){
      if(menu.hidden)return;
      menu.hidden=true;
      if(keep)provider.focus({preventScroll:true});
    }
    const away=e=>{const path=e.composedPath();if(!path.includes(menu)&&!path.includes(provider))closeMenu(false)};
    function menuState(){
      const shown=!menu.hidden;
      provider.setAttribute('aria-expanded',String(shown));
      if(!shown){
        if(floats&&menu.matches(':popover-open'))menu.hidePopover();
        doc.removeEventListener('pointerdown',away,true);win.removeEventListener('resize',fit);
        return;
      }
      for(const b of menu.querySelectorAll('button:not(.film-chat-close)')){
        const key=b.title.includes('Codex')?'codex':b.title.includes('平台模型')?'opencode':'chat';
        mark(b,key);
      }
      if(!floats)return;
      fit();if(!menu.matches(':popover-open'))menu.showPopover();
      doc.addEventListener('pointerdown',away,true);win.addEventListener('resize',fit);
      menu.querySelector('button:not(.film-chat-close)')?.focus({preventScroll:true});
    }
    new MutationObserver(menuState).observe(menu,{attributes:true,attributeFilter:['hidden']});
    menu.addEventListener('keydown',e=>{
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeMenu(true)}
    },true);
    panel.closest('#gen-board')?.addEventListener('close',()=>closeMenu(false));
  }
  window.lyInteractions=Object.freeze({anchorSheet,mountPicker,mountBoard,refresh,icon});
})();

// Prioritize rendered rows. Give the next screen a small head start, but
// never let off-screen images consume every download slot.
;(()=>{
  if(!window.IntersectionObserver||!window.requestAnimationFrame)return;
  let watcher,visible,scheduled=0;
  const tasks=new Map(),active=new Set();
  function schedule(){
    if(!scheduled&&!document.hidden)scheduled=requestAnimationFrame(pump);
  }
  function forget(task){
    const {img}=task;
    clearTimeout(task.timer);
    img.onload=img.onerror=null;
    if(active.delete(task)&&!img.complete)img.removeAttribute('src');
    watcher.unobserve(img);visible.unobserve(img);tasks.delete(img);
  }
  function load(task){
    const {img}=task;
    active.add(task);
    img.fetchPriority=task.visible?'high':'low';
    img.dataset.lyThumb='loading';
    img.onerror=()=>{
      clearTimeout(task.timer);
      if(task.fallback&&img.isConnected&&task.fallback!==task.url){
        task.url=task.fallback;task.fallback='';
        active.delete(task);img.removeAttribute('src');schedule();
        return;
      }
      forget(task);
      const msg=document.createElement('span');
      msg.className='ly-preview-unavailable';
      msg.textContent='缩略图暂不可用';msg.title='点击卡片查看原素材';
      img.replaceWith(msg);schedule();
    };
    img.onload=()=>{forget(task);img.dataset.lyThumb='ready';schedule()};
    task.timer=setTimeout(()=>img.onerror?.(),task.fallback?8000:24000);
    img.src=task.url;
  }
  function pump(){
    scheduled=0;
    const queue=[];
    for(const task of tasks.values()){
      if(!task.img.isConnected){forget(task);continue}
      if(task.near&&!active.has(task))queue.push(task);
    }
    queue.sort((a,b)=>Number(b.visible)-Number(a.visible)||a.distance-b.distance);
    let warm=Array.from(active).filter(t=>!t.visible).length;
    for(const task of queue){
      if(active.size>=6)break;
      if(!task.visible&&(warm>=2||navigator.connection?.saveData))break;
      load(task);
      if(!task.visible)warm++;
    }
  }
  function init(){
    watcher=new IntersectionObserver(entries=>{
      for(const entry of entries){
        const f=tasks.get(entry.target);if(!f)continue;
        f.near=entry.isIntersecting;
        f.distance=Math.abs(entry.boundingClientRect.top-innerHeight*.35);
      }
      schedule();
    },{rootMargin:'65% 0px'});
    visible=new IntersectionObserver(entries=>{
      for(const entry of entries){
        const f=tasks.get(entry.target);if(!f)continue;
        f.visible=entry.isIntersecting;
        if(f.visible){f.near=true;if(active.has(f))f.img.fetchPriority='high'}
      }
      schedule();
    });
    const grid=document.getElementById('grid');
    if(grid)new MutationObserver(schedule).observe(grid,{childList:true});
    document.addEventListener('visibilitychange',schedule);
  }
  window.lyLibraryThumbnail=(url,fallback)=>{
    if(!watcher)init();
    const img=new Image();img.alt='';img.decoding='async';img.referrerPolicy='no-referrer';
    img.dataset.lyThumb='idle';
    tasks.set(img,{img,url,fallback,timer:0,visible:false,near:false,distance:Infinity});
    watcher.observe(img);visible.observe(img);return img;
  };
})();

/* Animate artwork only. The actual controls keep their hit area and events.
   The project launcher and dialogue use an open shadow tree. */
;(()=>{
  'use strict';
  if(!globalThis.document || !window.matchMedia)return;
  const doc=document,html=doc.documentElement;
  const reduced=window.matchMedia('(prefers-reduced-motion: reduce)');
  const brand='.appbar .identity,#langye-glass-home .brand,.dc-brand,.dc-orbit,.agent-orbit';
  const control='.appbar .desk-switch button,#studio-conversation .agent-new-chat,.ly-assistant-trigger,[data-experiences],.ly-day-toggle,.ly-task-switch,#asset-maker .am-tabs button,.mode-choice button,.nav-section button,.view-switch button';
  const pulses=new WeakMap();
  doc.addEventListener('pointerdown',e=>{
    if(e.button!==0||reduced.matches||html.dataset.motion==='still'||html.dataset.suiteMotion==='still'||doc.hidden)return;
    const target=e.composedPath?.()[0]||e.target;
    const hit=target?.closest?.(brand+','+control);
    if(!hit||hit.matches(':disabled')||target.closest('input,textarea,select,.dc-brand button'))return;
    const logo=hit.matches(brand);
    // The unified header paints the mark on ::before. The legacy canvas there is hidden.
    const emblem=hit.matches('.appbar .identity')&&getComputedStyle(hit,'::before').content!=='none';
    const icon=emblem?hit:logo?hit.querySelector('.identity-orbit,img,svg')||hit:hit.querySelector('.ly-mark,.ly-desk-icon,svg');
    if(!icon?.animate)return;
    pulses.get(icon)?.cancel();
    const spring=logo?
      [{scale:'1',rotate:'0deg'},{scale:'.88',rotate:'-12deg',offset:.18},
       {scale:'1.1',rotate:'23deg',offset:.49},{scale:'1',rotate:'-4deg',offset:.82},{scale:'1',rotate:'0deg'}]:
      [{scale:'1'},{scale:'.89',offset:.2},{scale:'1.08',offset:.61},{scale:'1'}];
    const timing={duration:logo?540:340,easing:'cubic-bezier(.21,.73,.35,1)'};
    if(emblem)timing.pseudoElement='::before';
    pulses.set(icon,icon.animate(spring,timing));
  },{capture:true,passive:true});
})();

// One highlight per window. Cards never move or capture input. No repaint loop when idle.
(()=>{
 const artwork='#media-list .media-row,#history .version,#studio-conversation [data-works] article,#inspector .skill-grid button,.archive-results .archive-item,.reference-box,.vc-card,.local-card,.project-card,.author-card,.sample-card,.preset-card,.home-project,.online-card,.game-card,.writer-card,.creator-band,.archive-card,.creator-video-card,.surface-card,.section-card,.ref-board,.game-tile,[data-suite-page=library] .card,.trend-card,.ranked-card,.source-card,.creator-card,.folder-tile,.topic-choice,.ly-picture-grid button';
 const surfaces=artwork+',.nav-section button[data-view],.intakeCard .tabs button,#home-create,.suite-home-nav button,#suite-shelf-button,.studio-inline,.skin-choices label,.studio-typefaces label,.ly-project-option';
 const protectedArea='#home-list,#timeline-panel,.screens,.track-shell,#cursor-card,input,textarea,select,video,canvas,[contenteditable=true],.agent-resize,[data-drag-handle],.desk-switch,.property-grip';
 const fine=matchMedia('(hover:hover) and (pointer:fine)'),reduced=matchMedia('(prefers-reduced-motion:reduce)');
 const fading=new Map(),root=document.documentElement;
 const enabled=()=>!reduced.matches&&root.dataset.motion!=='still'&&root.dataset.suiteMotion!=='still'&&!document.hidden;
 let current=null,lit=false,frame=0,x=0,y=0;
 function retire(el){
   clearTimeout(fading.get(el));fading.delete(el);
   el.removeAttribute('data-ly-glass');el.removeAttribute('data-ly-out');
   for(const key of ['x','y','px','py','rx','ry','sx'])el.style.removeProperty('--ly-'+key);
   el.removeAttribute('data-sidelight');
 }
 function leave(immediate=false){
   if(frame)cancelAnimationFrame(frame);frame=0;
   const old=current;current=null;
   if(!old)return;
   if(immediate||!old.isConnected){retire(old);return}
   old.dataset.lyOut='';
   fading.set(old,setTimeout(()=>retire(old),195));
 }
 function paint(){
   frame=0;const el=current;
   if(!el?.isConnected||!enabled())return leave(true);
   const r=el.getBoundingClientRect(),clamp=v=>Math.max(0,Math.min(1,v));
   const px=clamp((x-r.left)/Math.max(1,r.width)),py=clamp((y-r.top)/Math.max(1,r.height));
   if(!el.hasAttribute('data-ly-glass')){
     el.dataset.lyGlass=['normal','none'].includes(getComputedStyle(el,'::after').content)?getComputedStyle(el).position:'edge';
   }
   // Move the artwork at most once per frame. Labels, input boxes, controls,
   // timeline rectangles and drag targets keep their original hit geometry.
   if(lit){
     const dx=px*2-1,dy=py*2-1;
     if(!el.hasAttribute('data-sidelight'))el.setAttribute('data-sidelight','');
     for(const [key,value] of [['px',(dx*3.8).toFixed(1)+'px'],['py',(dy*3.2).toFixed(1)+'px'],['rx',(-dy*3.9).toFixed(1)+'deg'],['ry',(dx*4.5).toFixed(1)+'deg'],['sx',Math.round(-dx*6)+'px']]){
       if(el.style.getPropertyValue('--ly-'+key)!==value)el.style.setProperty('--ly-'+key,value);
     }
   }else if(el.dataset.lyGlass==='edge')return;
   const u=(px*100).toFixed(1)+'%',v=(py*100).toFixed(1)+'%';
   if(el.style.getPropertyValue('--ly-x')!==u)el.style.setProperty('--ly-x',u);
   if(el.style.getPropertyValue('--ly-y')!==v)el.style.setProperty('--ly-y',v);
 }
 document.addEventListener('pointermove',e=>{
   if(e.pointerType!=='mouse'||e.buttons||!fine.matches||!enabled())return;
   const t=e.target;
   if(!(t instanceof Element)||t.closest(protectedArea)){if(current)leave();return}
   const el=t.closest(surfaces);
   if(el!==current){
     leave();if(!el||el.matches(':disabled'))return;
     current=el;lit=el.matches(artwork);clearTimeout(fading.get(el));fading.delete(el);el.removeAttribute('data-ly-out');
   }
   if(el){x=e.clientX;y=e.clientY;if(!frame)frame=requestAnimationFrame(paint)}
 },{passive:true});
 function clear(){leave(true);for(const el of fading.keys())retire(el)}
 document.addEventListener('pointerleave',()=>leave());
 document.addEventListener('scroll',()=>{if(current)leave(true)},{passive:true,capture:true});
 document.addEventListener('pointerdown',()=>leave(true),{capture:true,passive:true});
 for(const type of ['pointercancel','dragstart','visibilitychange'])document.addEventListener(type,clear);
 window.addEventListener('blur',clear);window.addEventListener('studio-page-pause',clear);
 reduced.addEventListener('change',clear);
 new MutationObserver(clear).observe(root,{attributes:true,attributeFilter:['data-motion','data-suite-motion']});
})();

// Same library in the creator's preferences, the editor and Agent (including detached chat).
function experienceLibrary(request){
 const node=(tag,text,cls)=>{
   const e=document.createElement(tag);if(text)e.textContent=text;if(cls)e.className=cls;
   if(tag==='button')e.type='button';return e;
 };
 function send(action,fields={},files=[]){
   const meta=files.map(f=>({name:f.name,size:f.file.size}));
   return request(new Blob([JSON.stringify({action,...fields,files:meta})+'\n',...files.map(f=>f.file)],{type:'application/octet-stream'}));
 }
 const listen=(b,fn)=>{b.onclick=fn;return b};
 function open({box,source='',newEntry=false,valid=()=>true,onSaved,after,dropped,replies=[]}={}){
   const doc=box?.ownerDocument||document;
   const root=doc.createElement('dialog');root.className='ly-xp';root.setAttribute('aria-label','剪辑经验');
   const label=node('h2','剪辑经验'),top=node('header'),close=node('button','关闭');
   top.append(label,listen(close,()=>root.close()));
   const body=node('section'),status=node('output');status.setAttribute('role','status');
   const style=node('style');style.textContent=experienceStyles;
   root.append(style,top,body,status);doc.body.append(root);
   root.addEventListener('keydown',e=>{e.stopPropagation()});
   const entry=doc.activeElement?.closest?.('[data-experiences],#use-experience');
   if(entry&&!newEntry)window.lyInteractions?.anchorSheet(root,entry,'experience');
   root.onclose=()=>{root.remove();box?.focus()};root.showModal();
   let generation=0;
   function fail(error){status.textContent=error.message||'操作没有完成，请重试。'}
   async function list(){
     const epoch=++generation;label.textContent='剪辑经验';status.textContent='正在读取我的偏好…';
     const tools=node('div',null,'xp-line'),search=node('input'),rows=node('div',null,'xp-rows');
     search.type='search';search.placeholder='搜索名称、做法或附件';search.setAttribute('aria-label','搜索经验');
     tools.append(search,listen(node('button','＋ 添加经验','xp-main'),()=>edit('')));
     if(replies.length)tools.append(listen(node('button','从回复添加'),chooseReply));
     if(box?.value.trim())tools.append(listen(node('button','存下当前文字'),()=>edit(box.value.trim())));
     body.replaceChildren(tools,rows);
     if(box&&box.id!=='note')body.prepend(node('small','在对话中说「把刚才这套做法存成经验」，或输入「存为经验：具体做法」。'));
     try{
       const {items}=await send('list');if(!root.open||epoch!==generation)return;
       const render=()=>{
         rows.replaceChildren();const q=search.value.trim().toLowerCase();
         const matches=items.filter(it=>[it.name,it.text,...it.files].join(' ').toLowerCase().includes(q));
         status.textContent=matches.length?matches.length+' 条 · '+(box?'点击使用后会插入输入框，可修改后再发送。':'剪辑台和全自动 Agent 都可以调用。'):'';
         if(!matches.length)rows.append(node('p',q?'没有找到，试试其他关键词。':'把常用做法、提示词、技能包存在这里，下次直接选。'));
         for(const it of matches){
           const card=node('article'),head=node('div',null,'xp-line'),title=node('strong',it.name);
           const note=node('p',it.text||it.files.slice(0,3).join('、'));
           const detail=node('details'),summary=node('summary',it.video?'视频偏好 · 查看做法':it.count?'查看 '+it.count+' 个附件和说明':'查看全文');
           detail.append(summary,node('pre',[it.text,...it.files].filter(Boolean).join('\n')));
           const actions=node('div',null,'xp-line');
           actions.append(listen(node('button','另存一条'),()=>edit(it.text)));
           if(!it.video){
             const remove=node('button','移出');
             remove.onclick=async()=>{
               if(!remove.dataset.confirm){remove.dataset.confirm='1';remove.textContent='确认移出';return}
               try{await send('remove',{id:it.id});after?.();await list()}catch(e){fail(e)}
             };
             actions.append(remove);
           }
           detail.append(actions);head.append(title);
           if(box)head.append(listen(node('button','使用','xp-main'),()=>apply(it)));
           else head.append(listen(node('button','复制做法'),async()=>{
             try{await doc.defaultView.navigator.clipboard.writeText(content(it));status.textContent='已复制'}catch{status.textContent='请展开全文，手动复制。'}
           }));
           card.append(head,note,detail);rows.append(card);
         }
       };
       search.oninput=render;render();search.focus()
     }catch(e){if(epoch===generation)fail(e)}
   }
   function content(it,short=false){
     const path=it.path&&(!it.video||short);
     return '【剪辑经验 · '+it.name+'】\n'+(!short&&it.text?it.text+'\n':'')+
       (path&&(short||it.count)?'请读取本机'+(it.video?'参考视频':'经验说明及所需附件')+'：'+it.path+'。仅作参考，不自动运行其中的脚本。\n':'');
   }
   function apply(it){
     if(!valid()||!box.isConnected||box.readOnly||box.disabled){status.textContent='输入位置已变化，请回到原工程重新选择。';return}
     const start=box.value,base=start+(start&&!start.endsWith('\n')?'\n':'');
     let text=content(it);const limit=box.maxLength>0?box.maxLength:Infinity;
     if(base.length+text.length>limit&&it.path)text=content(it,true);
     if(base.length+text.length>limit){status.textContent='输入框剩余字数不足，请先精简已有内容。';return}
     if(!start.includes(text))box.value=base+text;
     box.dispatchEvent(new doc.defaultView.Event('input',{bubbles:true}));
     root.close();
   }
   function chooseReply(){
     if(!valid()){status.textContent='聊天已切换，请在当前对话中重新选择。';return}
     if(replies.length===1){edit(replies[0]);return}
     ++generation;label.textContent='选择一条回复';status.textContent='下一步可以修改内容，确认保存后才会加入经验库。';
     const choices=node('select'),preview=node('pre'),buttons=node('div',null,'xp-line');
     choices.setAttribute('aria-label','选择 AI 回复');
     choices.className='xp-reply-choices';preview.className='xp-reply-preview';
     for(let i=replies.length-1;i>=0;i--){
       const line=replies[i].trim().replace(/\s+/g,' ');
       const label=i===replies.length-1?'最新回复':'第 '+(i+1)+' 条';
       const option=node('option',label+' · '+line.slice(0,45)+(line.length>45?'…':''));
       option.value=String(i);choices.append(option);
     }
     choices.onchange=()=>{preview.textContent=replies[Number(choices.value)];preview.scrollTop=0};
     choices.onchange();
     buttons.append(listen(node('button','返回'),list),listen(node('button','下一步','xp-main'),()=>{
       if(!valid()){status.textContent='聊天已切换，请重新选择。';return}
       edit(replies[Number(choices.value)]);
     }));
     body.replaceChildren(choices,preview,buttons);choices.focus();
   }
   function edit(initial){
     ++generation;label.textContent='添加经验';status.textContent='';
     const name=node('input'),text=node('textarea'),files=node('input'),dir=node('input'),filesList=node('div','', 'xp-files');
     name.placeholder='经验名，例如「高光回放节奏」';name.maxLength=80;name.setAttribute('aria-label','经验名称');
     text.placeholder='写下希望 AI 以后怎么做，也可以只添加文件。';text.rows=6;text.maxLength=60000;text.value=initial;
     text.setAttribute('aria-label','经验内容');name.value=initial.split('\n')[0].trim().slice(0,25);
     files.type=dir.type='file';files.multiple=dir.multiple=true;dir.webkitdirectory=true;files.hidden=dir.hidden=true;
     const area=node('div',null,'xp-drop'),selected=[],buttons=node('div',null,'xp-line');
     const save=node('button','保存到我的偏好','xp-main'),back=node('button','返回');
     const queue=node('div','拖入 TXT、Markdown、ZIP 或文件夹，附件保存在本机');
     area.append(queue,listen(node('button','选文件'),()=>files.click()),listen(node('button','选文件夹'),()=>dir.click()),files,dir,filesList);
     function preview(){
       filesList.replaceChildren();
       selected.forEach((a,i)=>{
         const row=node('div',null,'xp-line');row.append(node('span',a.name),listen(node('button','移除'),()=>{selected.splice(i,1);preview()}));filesList.append(row)
       });
     }
     async function collect(items){
       save.disabled=true;
       try{
         const more=await items;
         if(!more.length)throw Error('没有读到文件，请点击「选文件夹」试试。');
         if(more.length+selected.length>1000||[...more,...selected].reduce((n,x)=>n+x.file.size,0)>512*1024**2)throw Error('每条经验最多 1000 个文件，合计 512 MB。');
         for(const f of more)if(!selected.some(item=>item.name===f.name))selected.push(f);
         if(!name.value)name.value=more[0].name.split('/')[0].replace(/\.[^.]+$/,'').slice(0,80);
         const md=more.find(x=>/(^|\/)SKILL\.md$/i.test(x.name))||more.find(x=>/\.(md|txt)$/i.test(x.name));
         if(!text.value&&md&&md.file.size<60000)text.value=await md.file.text();
         preview();status.textContent='已选 '+selected.length+' 个文件。保存后可复用，原文件不变。';
       }catch(e){fail(e)}finally{save.disabled=false}
     }
     async function tree(entry,prefix=''){
       if(entry.isFile)return [{name:prefix+entry.name,file:await new Promise((ok,no)=>entry.file(ok,no))}];
       const reader=entry.createReader(),list=[];
       for(;;){
         const batch=await new Promise((ok,no)=>reader.readEntries(ok,no));if(!batch.length)break;
         for(const item of batch)list.push(...await tree(item,prefix+entry.name+'/'));
       }
       return list;
     }
     for(const input of [files,dir])input.onchange=()=>{collect(Array.from(input.files,file=>({name:file.webkitRelativePath||file.name,file})));input.value=''};
     function collectDrop(data){
       collect(data.entries.length?Promise.all(data.entries.map(x=>tree(x))).then(a=>a.flat()):data.files.map(file=>({name:file.name,file})));
     }
     if(dropped){collectDrop(dropped);dropped=null}
     for(const event of ['dragover','drop'])root.addEventListener(event,ev=>{
       if(!area.isConnected||!ev.dataTransfer.types.includes('Files'))return;
       ev.preventDefault();ev.stopPropagation();
       if(event==='drop'){
         collectDrop(dropData(ev.dataTransfer));
       }
     },true);
     back.onclick=list;
     save.onclick=async()=>{
       if(!name.value.trim()||!text.value.trim()&&!selected.length){status.textContent='请填写名称，再写下做法或选文件。';return}
       save.disabled=true;status.textContent='正在保存…';
       try{const {item,duplicate}=await send('save',{name:name.value.trim(),text:text.value.trim()},selected);
         after?.();if(onSaved){onSaved(item);root.close()}else{await list();status.textContent=(duplicate?'已收录，无需重复保存「':'已保存「')+item.name+'」'}
       }catch(e){fail(e)}finally{save.disabled=false}
     };
     buttons.append(back,save);body.replaceChildren(name,text,area,buttons);name.focus();
   }
   if(newEntry)edit(source);else list();
 }
 async function remember(request,last,attachments){
   if(attachments)throw Error('请用「经验 → 添加经验」选择要保存的附件。');
   const text=request.content||last?.trim();
   if(!text)throw Error('还没有可保存的回复。可以输入「存为经验：具体做法」。');
   const name=request.name||text.split('\n')[0].replace(/^#+\s*/,'').slice(0,40).replace(/[。！？,，.]+$/,'')||'剪辑经验';
   return (await send('save',{name,text})).item;
 }
 function dropData(data){return {entries:Array.from(data.items,x=>x.webkitGetAsEntry?.()).filter(Boolean),files:[...data.files]}}
 function drop(data,box){
   const dropped=dropData(data);
   if(!dropped.entries.some(e=>e.isDirectory)&&!dropped.files.some(f=>/\.(?:txt|md|zip)$/i.test(f.name)))return false;
   open({box,dropped,newEntry:true});return true;
 }
 function stock(fields){
   return send('material-folders',fields);
 }
 const counts=item=>Object.entries(item.counts).map(([key,n])=>key+' '+n).join('、');
 function receipt(result){
   const it=result.item;
   return (result.state==='updated'?'已刷新本地备料':'已加入本地备料')+' · '+it.count+' 个文件（'+counts(it)+'）'+(it.skipped?'，跳过 '+it.skipped+' 个不支持或不可用的文件':'')+'。';
 }
 function styleDialog(doc,node){
   const style=doc.createElement('style');
   style.textContent=experienceStyles+'.ly-xp.ly-stock .stock-dir{display:grid;gap:5px;padding:12px;border:1px solid #8295ae55;border-radius:10px;overflow-wrap:anywhere}.ly-xp.ly-stock .stock-dir small,.ly-xp.ly-stock p{margin:0;line-height:1.5;color:inherit;opacity:.85}.ly-xp.ly-stock input,.ly-xp.ly-stock select{padding:9px;border-radius:8px;max-width:100%;min-width:0;font:inherit;background:transparent;color:inherit;border:1px solid #8295ae80}.ly-xp.ly-stock option{color:#172033;background:#f0f4fa}.ly-xp.ly-stock button{height:auto;white-space:normal;overflow-wrap:anywhere}.ly-xp.ly-stock .stock-path{direction:ltr;text-align:left}.ly-xp.ly-stock .xp-line input{flex:1 1 225px}.ly-xp.ly-stock .xp-line button{flex:none}.ly-xp.ly-stock output{white-space:normal;overflow-wrap:anywhere}';
   node.append(style)
 }
 function stockDialog(doc,details={}){
   return new Promise(resolve=>{
     const make=(tag,text,cls)=>{const n=doc.createElement(tag);if(tag==='button')n.type='button';if(text)n.textContent=text;if(cls)n.className=cls;return n};
     const modal=make('dialog','','ly-xp ly-stock'),title=make('header'),body=make('section'),status=make('output');
     const close=make('button','关闭');
     let result='',working=false;
     modal.setAttribute('aria-label','本地备料目录');status.setAttribute('role','status');
     title.append(make('h2','本地备料目录'),close);modal.append(title,body,status);
     styleDialog(doc,modal);doc.body.append(modal);
     modal.addEventListener('close',()=>{modal.remove();resolve(result)},{once:true});
     modal.oncancel=e=>{if(working)e.preventDefault()};
     close.onclick=()=>{if(!working)modal.close()};
     async function execute(fn){
       if(working)return;
       working=true;close.disabled=true;body.inert=true;status.textContent='正在读取本机目录…';
       try{await fn()}catch(err){status.textContent=err.message}
       finally{working=false;close.disabled=false;body.inert=false}
     }
     const explain=()=>make('p','只登记文件位置，不移动原件。之后剪辑时按内容匹配，实际选中的素材会交给所选模型。');
     function controls(){
       const bar=make('div','','xp-line'),file=make('input'),tag=make('select'),add=make('button','添加','xp-main');
       file.setAttribute('aria-label','本地素材文件夹');file.placeholder='粘贴完整文件夹路径';
       tag.setAttribute('aria-label','分类方式');
       for(const name of ['自动','图片','人物','配乐','音效','地图','字体']){
         const opt=make('option',name==='自动'?'自动分类':name);opt.value=name;tag.append(opt)
       }
       tag.value=details.role||'自动';
       const save=path=>execute(async()=>{
          const res=await stock({op:'add',role:tag.value,path});
          if(!res.item)throw Error('请填写文件夹路径。');
          result=receipt(res)+' '+res.item.path;
          if(details.choosing)modal.close();
          else await paint(result)
       });
       add.onclick=()=>save(file.value.trim());file.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();add.click()}};
       bar.append(file,tag,add);
       return {bar,file,save}
     }
     async function paint(note=''){
       const data=await stock({op:'list'});body.replaceChildren();
       const form=controls();
       body.append(explain(),form.bar,make('strong','新增目录 · '+data.items.length));
       if(!data.items.length)body.append(make('small','还没有新增目录。原有分类设置仍在「素材目录与工具」中。'));
       for(const item of data.items){
         const row=make('div','','stock-dir'),actions=make('div','','xp-line');
         const refresh=make('button','刷新目录'),remove=make('button','解除关联');
         refresh.onclick=()=>execute(async()=>{
           const r=await stock({op:'refresh',id:item.id,updated:item.updated});
           await paint(receipt(r))
         });
         remove.onclick=()=>{if(doc.defaultView.confirm('解除该目录的备料关联？原文件不会删除。\n'+item.path))execute(async()=>{
           await stock({op:'unlink',id:item.id,updated:item.updated});await paint('已解除该目录的关联，原文件保留。')
         })};
         actions.append(refresh,remove);
         row.append(make('strong',item.path),make('small',item.count+' 个文件 · '+counts(item)+(item.skipped?' · 已跳过 '+item.skipped+' 个':'')),actions);
         body.append(row)
       }
       status.textContent=note
     }
     modal.showModal();
     if(details.choosing){
       const form=controls();body.append(make('strong',details.note||'请填写本地素材路径。'),explain());
       for(const path of details.items||[]){
         const b=make('button',path,'stock-path');b.onclick=()=>form.save(path);body.append(b)
       }
       body.append(form.bar);if(!details.items?.length)form.file.focus()
     }else execute(()=>paint());
   })
 }
 async function material(command,box,hasFiles,valid=()=>true){
   if(hasFiles)throw Error('请单独发送本地目录指令。附件仍保留在草稿中。');
   const doc=box.ownerDocument;
   if(command.op==='list'){await stockDialog(doc);return '已查看本地备料目录。'}
   const data=command.needPath?{state:'select',items:[],note:command.note}:await stock(command);
   if(data.state==='select'){
     if(!valid())return '';
     return stockDialog(doc,{...data,role:command.role,choosing:true})
   }
   return receipt(data)+' '+data.item.path
 }
 return {open,send,remember,drop,folderRequest:localFolderRequest,material,stockDialog};
}

const experienceStyles='.ly-xp{box-sizing:border-box;width:min(600px,94vw);max-height:90vh;overflow:auto;margin:auto;padding:22px;border-radius:18px;border:1px solid #8295ae70;background:var(--glass-solid,var(--panel,#222b39));color:var(--glass-ink,var(--text,#e8eff9));box-shadow:0 24px 80px #0005;text-align:left;font:14px/1.6 "Microsoft YaHei UI",sans-serif}.ly-xp::backdrop{background:#08152788;backdrop-filter:blur(4px)}.ly-xp header,.ly-xp .xp-line{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}.ly-xp header{margin-bottom:14px}.ly-xp h2{font-size:20px;margin:0}.ly-xp section{display:grid;gap:12px}.ly-xp input,.ly-xp textarea{box-sizing:border-box;min-width:0;width:100%;padding:10px 12px;border:1px solid #8095ad75;background:#859ab314;color:inherit;border-radius:10px;font:inherit}.ly-xp input[type=search]{flex:1 1 175px}.ly-xp .xp-reply-choices{min-width:0;max-width:100%;width:100%;padding:9px 12px;font:inherit;color:inherit;background:transparent;border:1px solid #8295ae80;border-radius:9px}.ly-xp .xp-reply-choices option{color:#172033;background:#f0f4fa}.ly-xp .xp-reply-preview{min-width:0;max-height:40vh;overflow:auto;margin:0;padding:12px;background:#859ab314;border-radius:9px}.ly-xp button{font:inherit;border-radius:9px;min-height:32px;cursor:pointer;padding:5px 11px;background:#7a9bae20;color:inherit;border:1px solid #7ca0b64d}.ly-xp .xp-main{background:#385d9f;color:#fff}.ly-xp .xp-rows,.ly-xp .xp-files{max-height:49vh;overflow:auto}.ly-xp .xp-files{max-height:122px}.ly-xp article{padding:12px 4px;border-bottom:1px solid #8094b24d}.ly-xp article p{margin:7px 0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;opacity:.85}.ly-xp article strong,.ly-xp .xp-files span{flex:1;min-width:0;overflow-wrap:anywhere}.ly-xp summary{cursor:pointer;font-size:13px}.ly-xp pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}.ly-xp .xp-drop{border:1px dashed #7794bc;border-radius:12px;padding:12px;text-align:center}.ly-xp .xp-drop button{margin:8px 5px 0}.ly-xp output{display:block;margin-top:10px;font-size:13px}.ly-xp [hidden]{display:none!important}';

// Only direct local catalogue commands belong to this shortcut. Film instructions
// and questions must keep going to the normal conversation handler.
function localFolderRequest(input){
 const text=String(input||'').trim().replace(/^(?:(?:你好|请你?|麻烦你?|帮我|给我|我想要?|我需要)[，,\s]*)+/u,'').replace(/[。！!；;\s]+$/u,'');
 if(!text||text.length>4096||/[?？]|^(?:先别|别|不|请勿|能否|怎么|可否|如果|例如|比如|示例|假如|如何|能不能|可以|能帮我|存为经验|保存经验|撤销)/u.test(text))return null;
 if(/^(?:查看|打开|管理|列出|看看|检查)(?:一下)?(?:我的)?(?:本地|本机)?(?:备料(?:库|目录)?|素材目录|素材库目录|资料目录)$/u.test(text))return {op:'list'};
 const verb=/(?:加入|添加|加到|加进|导入|导进|收录|接入|登记|注册|纳入|放到|放进|放入|存进|存入|关联|绑定|追加|载入|设置为|设为|更新|刷新|加上|加)(?:一下|到|进|入|为)?/u;
 const dest=/(?:(?:本机|本地|自动|剪前)(?:的)?(?:(?:素材|资料)(?:库|目录)|备料(?:库|目录)?|图片库|图库|音效库|配乐库|人物库|地图库|字体库)|备料(?:库|目录)|素材目录|资料目录|包装图库|音效库|配乐库|人物库|地图库|字体库)/u;
 const pathRE=/[a-zA-Z][:：][\\/]/gu;
 const hasPath=pathRE.test(text);
 const nameSpec=/[a-zA-Z]\s*盘(?:根目录)?(?:下面|里面|目录下|底下|里|上|中|下|内)?(?:的)?/u;
 const primary=text.split(/[，,。\n；;]/u)[0];
 const direct=/^(?:(?:本地|本机)(?:备料(?:库|目录)?|资料库?|素材库?)|素材目录)\s*[:：]/u.test(text);
 const operand=/^(?:把|将|让|为我|我的|[A-Za-z]|["“「『]|\/)/u.test(text)||text.match(verb)?.index===0;
 if(!direct){
   if(!operand||!verb.test(text)||/(?:不要|暂不|别把|取消|不想|不需要|不用|不准|禁止|不要把|不让|无需|不许|先不|能否|行吗|可以吗|好吗|对吗|怎么|如何)/u.test(primary))return null;
   const local=dest.test(text)||/^(?:添加|接入|登记|导入)(?:一下)?(?:本地|本机)(?:素材|资料)(?:库)?(?:[：:\s]|$)/u.test(text);
   const folder=/(?:文件夹|目录|素材路径)/u.test(text);
   const describesTarget=/(?:加入|加到|导入|接入|登记到|放进|放入|添加到|收录到|绑定到|作为)(?:我的)?(?:本机|本地)(?:的)?(?:备料库?|素材库|资料库|素材目录|资料目录)/u.test(text);
   const short=/^(?:添加|导入|接入|收录|登记|更新|刷新)(?:一下)?(?:本机|本地)?(?:素材|资料)(?:库)?[\s:：]/u.test(text);
   const target=text.match(dest),v=text.match(verb);
   if(!local&&!short&&!(folder&&(hasPath||nameSpec.test(text))&&/(?:以后|自动调用|以后自动|备料|加进来|收录|加入素材库|导入素材库)/u.test(text)))return null;
   if(local&&v&&target&&v.index>target.index&&!hasPath&&!folder&&!nameSpec.test(text))return null;
   if(local&&v&&target&&v.index<target.index&&/(?:给|视频|片头|片尾|字幕|时间线|画面|镜头|音乐|这段|这一段)/u.test(text.slice(v.index+v[0].length,target.index))&&!hasPath&&!folder)return null;
   if(!hasPath&&!nameSpec.test(text)&&!folder&&!short&&!describesTarget&&!/^(?:添加|接入|登记|收录|导入|管理)(?:到)?(?:本地|本机)?(?:备料库?|素材目录|资料库?|素材库?)$/u.test(text))return null;
   if(/(从(?:我的)?(?:本地|本机)?(?:素材库|备料库)|(?:加到|放到|加入|放入|导入)(?:我的)?(?:这个)?(?:工程|时间线|视频|画面|片头|片尾|素材栏|当前作品))/u.test(text))return null;
 }
 let role='自动';
 const specific=text.match(/(?:分类为|归入|作为|按|设为|加入|加到|填到|存入|添加到|添加为|类别为)(?:我的)?(?:本地|本机)?(包装图片|人物|英雄抠图|图片|配乐|背景音乐|音效|字体|地图)(?:库|目录|类|素材|分类|收录|导入|[，,。；;\s]|$)/u);
 if(specific)role=({'包装图片':'图片','英雄抠图':'人物','背景音乐':'配乐'})[specific[1]]||specific[1];
 const result={op:'add',role};
 const paths=Array.from(text.matchAll(/[a-zA-Z][:：][\\/]/gu));
 if(paths.length>1)return {...result,needPath:true,note:'请一次选一个目录。可以选择包含多个分类的上层文件夹。'};
 if(paths.length){
   const offset=paths[0].index,part=text.slice(offset);
   const quote=({'"':'"','“':'”','「':'」','『':'』',"'":"'",'《':'》','【':'】','\u0060':'\u0060'})[text[offset-1]];
   const last=quote?part.indexOf(quote):-1;
   let value=last>1?part.slice(0,last):part.split(/(?:[\r\n，。；]|[,;]\s*(?:以后|之后|并|下次|自动|作为|按|这|就)|\s+(?:以后|后续|将来|以后剪辑|作为|并且|自动调用))/u)[0];
   const prefix=text.slice(0,offset);
   if(last<0&&!direct&&!(verb.test(prefix)&&dest.test(prefix)))value=value.replace(/\s*(?:(?:这个|该|下面的|里的|下的|内的|的|整个)\s*(?:文件夹|目录|全部素材|所有素材)?)?\s*(?:给我|帮我|都|直接|全部)?\s*(?:加(?:入|进|到|上)|添(?:加|到)|导入|接入|收录|登记|注册|追加|纳入|放到|放进|放入|存进|存入|关联|绑定|设为|设置为|归入|按(?:图片|配乐|音效|字体|人物|地图)|作为)(?:(?![\\/]).){0,120}$/u,'');
   result.path=value.trim().replace(/^([a-zA-Z])：/u,'$1:');
   return result;
 }
 const spec=text.match(nameSpec);
 if(spec){
   const rest=text.slice(spec.index+spec[0].length).trim();
   result.drive=spec[0][0].toUpperCase();
   let name=rest.split(/(?:这个|那个)?(?:文件夹|目录)|[，,。；;\n]/u)[0].trim();
   if(!/^(?:[“「『"])/u.test(name))name=name.split(verb)[0].trim();
   result.name=name.replace(/^[“「『"《【\s]+|[”」』"》】\s]+$/gu,'').trim();
   if(result.name)return result;
 }
 return {...result,needPath:true};
}

// Only explicit requests to remember something are handled locally.
function experienceRequest(input){
 const text=input.trim().replace(/^(?:请你?|帮我|麻烦你?)\s*/,'');
 const direct=/^(?:请|帮我)?(?:存为|存成|保存为|保存成|记为|记录|保存|记住|添加|记下|存入|存到)(?:一条|我的|剪辑)?经验[：:]\s*([\s\S]+)$/.exec(text);
 if(direct)return {content:direct[1].trim()};
 const quoted=/^(?:把|将)[「“](.+)[”」](?:存入|存到|保存到|存为|存成)(?:我的)?(?:经验库?|偏好)[。！!]*$/.exec(text);
 if(quoted)return {content:quoted[1]};
 if(text.length>160)return null;
 if(/^(?:把|将)?(?:这条|这个|刚才的)?经验(?:帮我)?(?:保存|存|收录)(?:进去|下来|起来)[。！!]*$/.test(text))return {};
 if(!text.includes('经验')&&!/(做法|方法|回复|流程|步骤|剪法)/.test(text))return null;
 const last=/^(?:请|帮我)?(?:把|将)?(?:刚才|刚刚|上面|这次|这个|这条|这段|上一条|上次|的|这套|这种|做法|方法|回复|回答|流程|效果|步骤|经验|内容|剪法|它|给我|帮我|\s)*(?:存|保存|收录|记|添加)(?:一下)?(?:成|为|作|入|进|到)(?:一条|我的|剪辑)?(?:经验(?:库)?|偏好)(?:里|里面)?[。！!，, ]*(?:(?:命名为|叫做|叫)\s*(.{1,60}))?[。！! ]*$/.exec(text);
 return last?{name:last[1]||''}:null;
}
if(document.documentElement.dataset.suitePage==='creator'){
 const library=experienceLibrary(async body=>{
   const res=await fetch('/api/experience',{method:'POST',body});
   const data=await res.json();if(!res.ok)throw Error(data.error||'无法保存经验。');return data;
 });
 window.creatorStock=library;
 const mount=()=>{
   const grid=document.querySelector('#workspace .preference-grid');
   if(!grid||document.getElementById('xp-library'))return;
   const area=document.createElement('section');area.id='xp-library';area.className='panel';
   area.innerHTML='<div><h2>剪辑经验</h2><p>保存做法、技能包和示例，在剪辑指令或全自动 Agent 里点「经验」调用。</p></div><button type="button" class="subtle">查看经验</button><button type="button" class="subtle accent-soft">＋ 添加经验</button>';
   const [view,add]=area.querySelectorAll('button');
   function refresh(){library.send('list').then(data=>{view.textContent='查看经验 · '+data.items.length}).catch(()=>{view.textContent='查看经验'})}
   view.onclick=()=>library.open({after:refresh});add.onclick=()=>library.open({after:refresh,newEntry:true});
   const workspace=document.getElementById('workspace');workspace.prepend(area);refresh()
 };
 const host=document.getElementById('workspace');
 if(host){new MutationObserver(mount).observe(host,{childList:true});mount()}
}

;(()=>{
if (!window.creatorModels) return;
// One transparent, short-lived layer above the menu. Nothing here chooses a model,
// commits a value, changes pointer capture or participates in keyboard navigation.
function dialogueEffortMotion({panel,menu,rail,range,fast,overlay=false,thumb=28,knob=rail.querySelector('span'),signal}){
  const doc=panel.ownerDocument,win=doc.defaultView,host=panel.getRootNode().host;
  const reduced=win.matchMedia('(prefers-reduced-motion: reduce)');
  const contrast=win.matchMedia('(forced-colors: active)');
  const clamp=t=>Math.min(1,Math.max(0,t));
  const ease=t=>1-(1-clamp(t))**3;
  const mix=(a,b,k)=>a+(b-a)*k;
  const active=()=>!doc.hidden&&!menu.hidden&&!panel.hidden&&!signal?.aborted&&
    !host?.hasAttribute('still')&&!reduced.matches&&!contrast.matches&&
    (overlay?doc.documentElement.dataset.motion!=='still'&&doc.documentElement.dataset.suiteMotion!=='still'&&
      rail.isConnected&&menu.isConnected:
      menu.dataset.type==='tune');
  let layer,ctx,animation=0,origin=0,job=null,kick=null,pointer=null;
  let watching;
  function stop(){
    watching?.abort();watching=null;
    pointer=null;
    if(animation)win.cancelAnimationFrame(animation);
    animation=0;job=null;
    kick?.cancel();kick=null;
    if(layer?.isConnected)layer.remove();
  }
  function polar(x,y,angle,r){return [x+Math.cos(angle)*r,y+Math.sin(angle)*r]}
  const tau=Math.PI*2;
  // Keep particles stable across frames even if the display refresh rate varies.
  function seeds(n,seed){
    const next=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
    return Array.from({length:n},(_,i)=>({u:(i+next())/n,v:next(),a:next(),b:next(),c:next()}));
  }
  function line(path,color,width,opacity){
    if(opacity<.009)return;
    ctx.globalAlpha=clamp(opacity);ctx.strokeStyle=color;ctx.lineWidth=width;
    ctx.beginPath();ctx.moveTo(...path[0]);
    for(let i=1;i<path.length;i++)ctx.lineTo(...path[i]);
    ctx.stroke();
  }
  function bloom(x,y,w,h,color,opacity){
    if(opacity<.008||w<.1||h<.1)return;
    ctx.save();ctx.translate(x,y);ctx.scale(w,h);ctx.globalAlpha=clamp(opacity);
    const g=ctx.createRadialGradient(0,0,0,0,0,1);
    g.addColorStop(0,color);g.addColorStop(.24,color+'a8');g.addColorStop(1,color+'00');
    ctx.fillStyle=g;ctx.fillRect(-1,-1,2,2);ctx.restore();
  }
  function star(x,y,size,color,a){
    if(a<.02)return;
    bloom(x,y,size*1.6,size,color,a*.64);
    line([[x-size,y],[x+size,y]],'#f4ffff',1,a);
    line([[x,y-size*.73],[x,y+size*.73]],color,.85,a);
  }
  function arc(x,y,r,start,end,color,w,opacity){
    if(opacity<.009||r<1)return;
    ctx.globalAlpha=clamp(opacity);ctx.strokeStyle=color;ctx.lineWidth=w;
    ctx.beginPath();ctx.arc(x,y,r,start,end);ctx.stroke();
  }
  function bolt(x,y,x2,y2,jitter,phase,color,alpha){
    if(alpha<.02)return;
    const dx=x2-x,dy=y2-y,len=Math.max(1,Math.hypot(dx,dy)),path=[[x,y]];
    for(let i=1;i<12;i++){
      const t=i/12,offset=jitter*Math.sin(Math.PI*t)*(.72*Math.sin(i*2.2+phase)+.48*Math.cos(i*4.92-phase));
      path.push([x+dx*t-offset*dy/len,y+dy*t+offset*dx/len]);
    }
    path.push([x2,y2]);
    line(path,color,5,alpha*.18);line(path,color,2.2,alpha*.9);line(path,'#f4ffff',.85,alpha);
  }
  function border(f,ms){
    const {left,top,w,h,hue,ice,energy,dust,x,boost}=f;
    const p=clamp(ms/(470+energy*360)),fade=(1-p)**1.32,amount=.36+.64*energy;
    if(p>=1)return;
    const rim=ctx.createLinearGradient(left,0,left+w,0);
    rim.addColorStop(0,hue+'10');rim.addColorStop(.17,hue+'a0');rim.addColorStop(.55,ice);
    rim.addColorStop(.83,hue+'d0');rim.addColorStop(1,hue+'15');
    ctx.globalAlpha=amount*fade;ctx.lineWidth=1.1;ctx.strokeStyle=rim;
    ctx.beginPath();ctx.roundRect(left+.5,top+.5,w-1,h-1,18);ctx.stroke();
    const center=boost?left+24:Math.min(left+w-24,Math.max(left+24,x));
    const gleam=fade*amount;
    bloom(center,top,68,6,hue,gleam*.68);
    // Pinpricks travel around the two upper corners, then fade down the sides.
    const walk=clamp((p-.17)*2.1);
    if(walk>0){
      const theta=clamp(walk*3)*tau/4;
      for(const side of [-1,1]){
        const ex=left+(side<0?18:w-18)+side*17.5*Math.sin(theta);
        const ey=top+18-17.5*Math.cos(theta)+Math.max(0,walk-.334)*(h-35);
        bloom(ex,ey,5,17,ice,gleam*.72);
        star(ex,ey,3.5,ice,gleam);
      }
    }
    for(const direction of [-1,1]){
      const sx=mix(center,direction<0?left+20:left+w-20,ease(p*1.38));
      bloom(sx,top,36,4,hue,fade*.66);star(sx,top,4.6,ice,fade);
    }
    // An upward drift of tiny glyphs and diffraction stars along the upper rim.
    for(let i=0;i<dust.length;i++){
      const d=dust[i],bx=left+17+(w-34)*d.u;
      const age=(p-.17*Math.abs(bx-center)/w-.09*d.b)/(.46+.34*d.c);
      if(age<0||age>=1)continue;
      const a=clamp(Math.min(1,age*16)*(1-age)**1.18*amount*1.16);
      const px=bx+(d.v-.5)*19*age,py=top-(2+d.a*30)*ease(age*.67);
      const tint=i%5===0?'#ffc790':i%3===0?ice:'#e7f6ff';
      if(i%7===0){
        if(i%3===0)bloom(px+.9,py-.7,4,2,'#ff91b5',a*.72);
        star(px,py,2.1+d.c*3.4,tint,a);continue;
      }
      ctx.globalAlpha=clamp(a*(.6+.52*d.v));ctx.fillStyle=tint;
      if(i%6===1&&energy>.56){
        ctx.font='bold 8px Consolas, monospace';ctx.fillText('01+×∗°'[Math.floor(i/6)%6],px,py);
      }else{
        const r=.6+d.b*1.18;ctx.fillRect(px,py,r,r+.24);
      }
    }
  }
  function impact(f,ms){
    const {y,hue,ice,energy,rays}=f;
    const x=f.full?f.x-30*f.dir:f.x;
    const p=clamp(ms/(370+260*energy)),fade=(1-p)**1.6,power=.49+.51*energy;
    if(p>=1)return;
    const r=14+(24+energy*53)*(1-(1-p)**2.35);
    // Short core flash followed by a slower double ring with bright broken edges.
    const flare=(1-clamp(ms/228))**1.7;
    if(f.full&&ms<265){
      // A single compressed starburst at ignition, just behind the ring.
      const flash=(1-ms/265)**2,span=1+1.15*ease(ms/170);
      bloom(x,y,52,54,'#456bff',flash);
      bloom(x,y,32,29,'#cfffff',flash*1.4);
      bloom(x,y,21,18,'#ffffff',flash*1.75);
      for(let i=0;i<8;i++){
        const angle=i*tau/8-.13,len=span*(i%2?19:36),r=i%2?2.4:5.2;
        ctx.fillStyle=i%2?'#6bd8ff':'#ffffff';ctx.globalAlpha=clamp(flash*(i%2?1:1.45));
        ctx.beginPath();ctx.moveTo(...polar(x,y,angle-1.57,r));
        ctx.lineTo(...polar(x,y,angle,len));
        ctx.lineTo(...polar(x,y,angle+1.57,r));ctx.closePath();ctx.fill();
      }
    }
    if(f.from!==x&&ms<185){
      const pathAge=clamp(ms/185),a=(1-pathAge)**1.65;
      for(const dy of [-5,0,5]){
        line([[mix(f.from,x,ease(pathAge)),y+dy],[x,y+dy*.21]],dy?ice:'#fafcff',dy?1.1:2,a*(dy ? .48 : .85));
      }
    }
    bloom(x,y,37+energy*18,31+energy*14,hue,.84*flare);
    bloom(x,y,39+energy*60,2.1,ice,.89*flare);
    arc(x,y,r,0,tau,hue,3.3,power*fade*.60);
    arc(x,y,r,0,tau,ice,1.05,power*fade*1.22);
    for(let i=0;i<5;i++){
      const a=i*1.257+.31+p*(i%2?-.18:.24),len=.35+(i%3)*.22;
      arc(x,y,r-1.7,a,a+len,'#f7ffff',1,power*fade*.94);
      const [sx,sy]=polar(x,y,a+len,r);
      star(sx,sy,3.8+energy*3,ice,fade*power*1.15);
    }
    const fly=clamp(ms/(235+energy*125));
    if(fly===1)return;
    for(const d of rays){
      const a=d.u*tau,dist=(14+d.a*28)*(1+.95*energy);
      const tip=15+dist*ease(fly),tail=13+dist*ease(fly*.83);
      line([polar(x,y,a,tail),polar(x,y,a,tip+6*d.c)],d.v>.45?ice:'#ffffff',.5+d.b,Math.pow(1-fly,1.38)*power);
    }
    if(energy>.54){
      const a=power*(1-fly)**1.45;
      for(let i=0;i<3;i++){
        const theta=[2.76,3.71,-.66][i]+.21*Math.sin(i+energy*4);
        bolt(...polar(x,y,theta,13),...polar(x,y,theta,25+(24+i*5)*energy+10*fly),5.4,ms*.016+i*2,hue,a);
      }
    }
    // The white native-sized thumb remains readable in the centre of the burst.
    arc(x,y,thumb/2+.5,0,tau,ice,2.1,flare);
  }
  // A small, reusable temperature map for the jet. Render at one sample per
  // logical pixel and let the main high-DPI canvas composite the glow, speed
  // lines and sparks. No GPU extension, image assets or synchronous readback.
  // Keep both tiny surfaces on the same software path. Accelerating just
  // one introduces a GPU upload stall at the first frame of a cold burst.
  const paintOptions={willReadFrequently:true};
  const jetLife=1180;
  let plume;
  function plumeBuffer(){
    const width=332,height=218;
    const surface=win.OffscreenCanvas?new win.OffscreenCanvas(width,height):doc.createElement('canvas');
    surface.width=width;surface.height=height;
    const ink=surface.getContext('2d',paintOptions);
    if(!ink)return null;
    const image=ink.createImageData(width,height);
    // Seamless, seeded noise. Carry it out from the throat instead of
    // replacing it each frame, so flame tongues shear and peel away.
    const noise=new Float32Array(256*128);
    let seed=3187;
    for(let n=4;n<=128;n*=2){
      const grid=new Float32Array(n*n);
      for(let k=0;k<grid.length;k++){
        seed=(Math.imul(seed,1664525)+1013904223)>>>0;
        grid[k]=(seed/2147483648-1)*Math.pow(4/n,.63);
      }
      for(let j=0;j<128;j++)for(let i=0;i<256;i++){
        const x=i*n/256,y=j*n/128,ix=x|0,iy=y|0,tx=x-ix,ty=y-iy;
        const x1=(ix+1)%n,a=iy*n,b=(iy+1)%n*n;
        noise[j*256+i]+=mix(mix(grid[a+ix],grid[a+x1],tx),mix(grid[b+ix],grid[b+x1],tx),ty);
      }
    }
    // White core, sea-green edge, cobalt fringe and optically thin blue halo.
    const stops=[[255,254,255,255],[234,255,255,255],[124,255,250,255],[33,253,249,255],
      [9,212,255,255],[1,151,255,251],[20,96,255,247],[21,67,250,235],
      [21,47,238,190],[18,44,217,108],[33,65,239,55],[39,59,254,23],[20,59,255,0]];
    const colors=new Uint8ClampedArray(256*4);
    for(let i=0;i<256;i++){
      const v=i/256*(stops.length-1),k=v|0;
      for(let j=0;j<4;j++)colors[i*4+j]=mix(stops[k][j],stops[k+1][j],v-k);
    }
    return {surface,ink,image,noise,colors,width,height};
  }
  function burn(length,ms,heat,fade,size){
    plume??=plumeBuffer();
    if(!plume)return;
    const {ink,image,noise,colors,width,height,surface}=plume,rgba=image.data;
    const neck=31,front=Math.max(8,length-neck);
    rgba.fill(0);
    for(let i=0;i<Math.ceil(length+48);i++){
      const x=i-48,u=clamp((x-neck)/front),eta=clamp(x/neck);
      // Close the white rim around the knob and ease it into the nozzle.
      const gap=20.2*(1-eta*eta*(3-2*eta))*(1+.04*eta*Math.sin(ms*.017));
      const spread=(17+size*u*(44+31*u))*(.57+.43*heat);
      const current=heat*size*u*(-17-22*u+5.5*Math.sin(10*u-ms*.015)+2.8*Math.sin(21*u-ms*.024));
      const amp=clamp((x-20)/52),roll=clamp((u-.29)/.71);
      const velocity=x-ms*.45,extent=gap+spread*1.64;
      const top=Math.max(0,Math.floor(143+current-extent));
      const bottom=Math.min(height,Math.ceil(143+current+extent));
      for(let j=top;j<bottom;j++){
        const y=j-143-current;
        const d=x<=0?Math.sqrt(x*x+y*y)-20.2:Math.abs(y)-gap;
        const r=d<0?-d/(7.8+.18*x):d/spread;
        if(r>=1.6)continue;
        let a=1,v=r;
        if(amp>0){
          const tx=512+velocity*.69+ms*.049*r,ty=256+y*1.26+ms*.019;
          const ix=Math.floor(tx),iy=Math.floor(ty),fx=tx-ix,fy=ty-iy;
          const l=ix&255,h=(ix+1)&255,m=(iy&127)<<8,n=((iy+1)&127)<<8;
          const cloud=mix(mix(noise[m+l],noise[m+h],fx),mix(noise[n+l],noise[n+h],fx),fy);
          const filaments=noise[(((iy*3)&127)<<8)+((ix*2)&255)];
          const turbulence=cloud*.84+filaments*.16;
          v+=amp*((.065+r*.25)*turbulence+.12*roll);
          const band=v*10;
          v+=amp*.048*(Math.round(band)-band);
          // A noisy front lets hot packets drift off the outer silhouette.
          const end=clamp((u-.505+roll*(r*.085+.193*turbulence))/.495);
          a=(1-end*end*(3-2*end))*clamp((1-u)*10);
          if(a===0)continue;
        }
        const k=(clamp(v*.77)*255|0)*4,at=(j*width+i)*4;
        rgba[at]=colors[k];rgba[at+1]=colors[k+1];rgba[at+2]=colors[k+2];
        rgba[at+3]=colors[k+3]*a;
      }
    }
    ink.putImageData(image,0,0);
    ctx.globalAlpha=fade;ctx.drawImage(surface,-48,-143);
  }
  function jet(f,ms){
    const {x,y,dir,limit,embers}=f;
    const rise=ease((ms-16)/174),release=clamp((ms-570)/(jetLife-570));
    const fade=clamp(ms/54)*(1-release*release*(3-2*release));
    if(fade<.002)return;
    const fire=rise*(1-.54*release*release);
    const length=limit*(.17+fire*.83);
    const size=clamp(limit/185),swirl=ms*.015;
    const heat=fire*(1+.041*Math.sin(swirl*1.19));
    ctx.save();ctx.translate(x,y);ctx.scale(dir,1);
    // A soft indigo surround keeps the cyan-white inner edge legible.
    bloom(8,0,98,65,'#3045fe',fade*.64);
    bloom(length*.40,-12,Math.max(1,length*.62),49,'#114bff',fade*.52);
    bloom(17,0,54,39,'#00caff',fade*.89);
    // Taper each streak to a point at both ends.
    function slash(ax,ay,bx,by,r,c,a){
      const dx=(ay-by)*r/Math.max(1,bx-ax);
      ctx.beginPath();ctx.moveTo(ax,ay);
      ctx.lineTo(mix(ax,bx,.34)+dx,mix(ay,by,.34)+r);
      ctx.lineTo(bx,by);ctx.lineTo(mix(ax,bx,.47)-dx*.56,mix(ay,by,.47)-r*.56);
      ctx.globalAlpha=fade*a;ctx.fillStyle=c;ctx.closePath();ctx.fill();
    }
    burn(length,ms,heat,fade,size);
    if(length>35){
      const t=.001*ms;
      const mid=u=>heat*size*u*(-12-26*u+4.3*Math.sin(10*u-swirl)+1.7*Math.sin(22*u-swirl*1.81));
      const radius=u=>(11+u*(33+29*u))*heat*(.36+.64*size);
      // Flame tips shear off the top and bottom of the expanding body.
      for(const d of embers){
        const side=d.v<.58?-1:1;
        const u=(d.u+t*(.78+.88*d.a))%1;
        const a=Math.sin(Math.PI*u)**1.7;
        const h=radius(u),v=side*(.55+.69*d.b),cx=30+u*(length-30),cy=mid(u)+h*v;
        const reach=Math.min(length-cx,(17+68*d.c)*fire*size);
        if(reach<2)continue;
        const tipY=cy+reach*(-.13+side*(.16+.24*d.b));
        const hue=d.c>.78?'#99faff':d.b<.4?'#40dfff':'#315aff';
        slash(cx,cy,cx+reach,tipY,.42+d.a*1.3,hue,a*.69);
        if(d.a>.76)star(cx,cy,1.2+1.2*d.c,hue,fade*a*.91);
      }
      for(let i=0;i<7;i++){
        const u=(i/7+t*1.45)%1,side=i%2?-1:1;
        const cx=31+u*(length-31),cy=mid(u)+side*radius(u)*(.055+.09*(i%4));
        const dx=Math.min(length-cx,(35+7*i)*fire*size);
        if(dx>6)slash(cx,cy,cx+dx,cy+dx*(-.15+side*.123),.9,i%3?'#104aa9':'#ffffff',Math.sin(u*Math.PI)*.94);
      }
      const spark=(1-clamp((ms-95)/335))*fade;
      if(spark>0)bolt(25,-8,length*.60,-61*fire,6,swirl,'#51f9ff',spark*.9);
      if(ms>95&&ms<575)bolt(27,11,length*.57,22*fire,4,swirl,'#47edff',.72*Math.sin((ms-95)*Math.PI/480));
    }
    bloom(35,0,34,9,'#f8ffff',fade*.83);
    if(ms<205){
      const spark=(1-ms/205)**1.4;
      bloom(-32,0,33,35,'#4aceff',spark);
      bloom(-32,0,26,23,'#e2fdff',spark*1.85);
      bloom(-32,0,18,14,'#ffffff',spark*2.32);
      bloom(-32,0,68,2.8,'#ffffff',spark*1.67);
    }
    ctx.globalCompositeOperation='destination-out';
    ctx.globalAlpha=1;ctx.beginPath();ctx.arc(0,0,thumb/2,0,tau);ctx.fill();
    ctx.restore();
  }
  function charge(f,ms){
    const p=clamp(ms/520),on=ease((ms-42)/213),alpha=(1-p*p)**1.8;
    if(p>=1)return;
    const {sx,sy,x,y}=f;
    bloom(sx,sy,33,33,'#ffb535',alpha*.81);
    star(sx+7,sy-6,7,'#fff0ac',alpha);
    if(f.solo)return;
    const knee=[sx+(x-sx)*.04,y-7],finish=[mix(knee[0],x,on),y-6+6*on];
    bolt(sx,sy+9,...knee,3,ms*.03,'#ffb428',alpha);
    bolt(...knee,...finish,5.2,ms*.025,'#ffbe48',alpha);
    bloom(...finish,18,15,'#fff494',alpha*.53);
  }
  // An inline price notice can re-center a modal during a drag. Keep the
  // aperture on the actual thumb, including during the picker's entry motion.
  function follow(f){
    const b=menu.getBoundingClientRect(),r=range.getBoundingClientRect();
    if(!b.width||!b.height||(!f.solo&&(!r.width||range.disabled||rail.hidden)))return false;
    if(f.boost||f.solo){
      const s=fast?.getBoundingClientRect()||r;
      f.sx=s.left+s.width/2-f.l;f.sy=s.top+s.height/2-f.t;
    }
    const x=f.solo?f.sx:r.left+thumb/2+(r.width-thumb)*f.fraction-f.l;
    f.from+=x-f.x;f.x=x;f.y=f.solo?f.sy:r.top+r.height/2-f.t;
    f.left=b.left-f.l;f.top=b.top-f.t;f.w=b.width;f.h=b.height;
    return true;
  }
  function paint(now){
    animation=0;
    if(!job||!active()||!menu.isConnected||!layer.isConnected)return stop();
    const f=job,ms=Math.max(0,now-origin);
    if(ms>=f.duration||(overlay&&!follow(f)))return stop();
    ctx.clearRect(0,0,f.width,f.height);
    border(f,ms);
    if(f.boost)charge(f,ms);
    const at=ms-(f.boost&&!f.solo?160:0);
    if(at>=0)impact(f,at);
    if(f.full)jet(f,ms);
    animation=win.requestAnimationFrame(paint);
  }
  function play(mode='step',fromIndex=+range.value){
    if(!active()||!win.CanvasRenderingContext2D)return stop();
    const solo=rail.hidden||range.disabled;
    if(solo&&(mode==='step'||!fast))return stop();
    const boost=mode==='boost',quiet=mode==='reset'||mode==='off';
    const fraction=+range.value/Math.max(1,+range.max);
    const full=mode==='step'&&fraction===1;
    const energy=quiet ? .16 : boost ? .84 : .19+.81*fraction;
    const a=overlay?{left:0,top:0,right:win.innerWidth,bottom:win.innerHeight}:panel.getBoundingClientRect();
    const b=menu.getBoundingClientRect(),r=range.getBoundingClientRect(),s=fast?.getBoundingClientRect()||r;
    if(!b.width||!b.height||(!r.width&&!solo))return stop();
    const sx=s.left+s.width/2,sy=s.top+s.height/2;
    const center=part=>r.left+thumb/2+(r.width-thumb)*part;
    const x=solo?sx:center(fraction),y=solo?sy:r.top+r.height/2;
    // A narrow dock may leave no room outside the right edge.
    const dir=a.right-x<(overlay?164:80)&&x-a.left>a.right-x?-1:1;
    const limit=Math.min(268,Math.max(34,(dir<0?x-a.left:a.right-x)-19));
    const margin=full?limit+26:0;
    // A stable buffer avoids reallocating the texture at every intermediate stop.
    const l=Math.floor(Math.max(a.left,b.left-Math.max(81,dir<0?margin:0)));
    const t=Math.floor(Math.max(a.top,Math.min(b.top-42,y-(full?155:94))));
    const w=Math.ceil(Math.min(a.right,b.right+Math.max(81,dir>0?margin:0))-l);
    const h=Math.ceil(Math.min(a.bottom,Math.max(b.bottom+30,y+94))-t);
    if(w<2||h<2)return stop();
    if(!layer){
      layer=doc.createElement('canvas');layer.className='dc-energy';layer.setAttribute('aria-hidden','true');
      if(overlay){
        layer.classList.add('ly-effort-burst');
        if(layer.showPopover)layer.popover='manual';
      }
      ctx=layer.getContext('2d',paintOptions);
    }
    if(!ctx||!ctx.roundRect)return;
    const scale=Math.min(win.devicePixelRatio||1,2);
    const bw=Math.ceil(w*scale),bh=Math.ceil(h*scale);
    if(layer.width!==bw)layer.width=bw;
    if(layer.height!==bh)layer.height=bh;
    layer.style.cssText='left:'+(l-a.left)+'px;top:'+(t-a.top)+'px;width:'+w+'px;height:'+h+'px';
    // Fade the outside of the shock wave where an embedded desk ends.
    // Keep the center and the slider itself completely clear of that fade.
    const edge=Math.min(20,a.right-x-thumb/2-2);
    if(overlay&&full&&dir<0&&a.right-x<105&&edge>=4){
      layer.style.maskImage='linear-gradient(to left,transparent,#000 '+edge+'px)';
    }
    if(!layer.isConnected){
      if(overlay){
        // Native model pickers sit in the top layer and clip their contents.
        // A manual popover leaves the picker open and the original input in focus.
        (rail.closest('dialog[open]')||doc.body).append(layer);
        try{layer.showPopover?.()}catch{return stop()}
        watching=new win.AbortController();
        watch(watching.signal);
      }else panel.append(layer);
    }
    ctx.setTransform(scale,0,0,scale,0,0);ctx.lineCap='round';ctx.lineJoin='round';
    const bright=boost?'#ffb22c':full?'#27c8ff':fraction>.78?'#af79ff':fraction>.46?'#5989ff':'#1eacff';
    const ice=boost?'#fff1ac':full?'#aafcff':fraction>.78?'#f0d7ff':'#b5f6ff';
    const seed=31+Number(range.value)*103;
    origin=win.performance.now();
    const from=solo?x:center(clamp(fromIndex/Math.max(1,+range.max)));
    job={l,t,fraction,x:x-l,y:y-t,from:from-l,sx:sx-l,sy:sy-t,left:b.left-l,top:b.top-t,w:b.width,h:b.height,width:w,height:h,
      energy,hue:bright,ice,full,boost,dir,limit,solo,duration:full?jetLife:boost?810:Math.ceil(470+energy*360),
      rays:seeds(8+Math.round(energy*15),seed+2),dust:seeds(18+Math.round(energy*60),seed),embers:full?seeds(38,seed+5):[]};
    kick?.cancel();
    const target=boost||solo?fast?.querySelector('svg'):knob;
    kick=target?.animate?.([{scale:'1'},{scale:'.84',offset:.18},{scale:'1.13',offset:.46},{scale:'.98',offset:.78},{scale:'1'}],
      {duration:quiet?160:265,easing:'ease-out'});
    if(!animation)animation=win.requestAnimationFrame(paint);
  }
  // A native range skips input if the chosen mark is already selected. Give
  // a direct press feedback too, without committing another model change.
  function hit(fromIndex){
    if(pointer)pointer.changed=true;
    play('step',fromIndex);
  }
  const owner=signal?{signal}:undefined;
  range.addEventListener('pointerdown',event=>{
    if(event.button===0&&event.isPrimary)pointer={id:event.pointerId,changed:false};
  },owner);
  range.addEventListener('pointerup',event=>{
    if(pointer?.id!==event.pointerId)return;
    if(!pointer.changed&&!range.disabled)play();
    pointer=null;
  },owner);
  range.addEventListener('pointercancel',()=>{pointer=null},owner);
  // Dynamic wallet rows and detached windows should hold no document listeners
  // while idle. The home dial lives for the entire page.
  function watch(signal){
    const options=signal?{signal}:undefined;
    win.addEventListener('resize',stop,options);
    win.addEventListener('pagehide',stop,options);
    doc.addEventListener('visibilitychange',stop,options);
    reduced.addEventListener('change',stop,options);
    contrast.addEventListener('change',stop,options);
    if(overlay){
      win.addEventListener('scroll',event=>{
        const el=event?.target;
        if(!el||el===doc||el===win||el.contains?.(range))stop();
      },{signal,capture:true,passive:true});
      menu.addEventListener('close',stop,options);
      menu.addEventListener('beforetoggle',stop,options);
    }else menu.addEventListener('scroll',stop,{passive:true});
  }
  signal?.addEventListener('abort',stop,{once:true});
  if(!overlay)watch();
  return {hit,play,stop};
}

// Included in the editor and the creator frame. The picker retains ownership
// of its model, allowed steps, commit timing, speed and billing decisions.
function connectEffortDial({menu,rail,range,fast,thumb=26,signal}){
  const doc=range.ownerDocument;
  const part=(tag,cls)=>{
    const el=doc.createElement(tag);
    el.className=cls;el.setAttribute('aria-hidden','true');rail.append(el);return el;
  };
  const marks=rail.querySelector('.ly-reason-marks,.ly-effort-marks')||part('div','ly-effort-marks');
  const knob=rail.querySelector(':scope > b')||part('b','ly-effort-thumb');
  rail.classList.add('ly-motion-rail');
  rail.style.setProperty('--ly-thumb',thumb+'px');
  const motion=dialogueEffortMotion({panel:doc.documentElement,menu,rail,range,fast,knob,thumb,overlay:true,signal});
  let previous=+range.value;
  function sync(){
    const n=+range.value,max=+range.max,fraction=max?n/max:0;
    const count=range.disabled?0:max+1;
    if(marks.childElementCount!==count){
      marks.replaceChildren(...Array.from({length:count},()=>doc.createElement('span')));
    }
    rail.style.setProperty('--ly-fill',fraction);
    rail.dataset.heat=range.disabled?'off':fraction===1?'full':fraction>=.76?'ultra':fraction>=.44?'high':'base';
    previous=n;
  }
  function hit(){
    const from=previous;
    sync();motion.hit(from);
  }
  function play(kind){sync();motion.play(kind)}
  sync();
  return {hit,play,sync,stop:motion.stop};
}

// Keep the native model-default choice and the original select available.
// The last unverified option in a stale catalogue is never a slider stop.
function connectEffortSelect(menu,label,select,commit){
  const doc=select.ownerDocument;
  const rail=doc.createElement('div'),range=doc.createElement('input');
  rail.className='ct-strength';range.type='range';range.min='0';range.max='1';range.step='1';
  rail.hidden=range.disabled=true;
  range.setAttribute('aria-label',select.getAttribute('aria-label')+'滑杆');
  rail.append(doc.createElement('i'),range);label.after(rail);
  let choices=[],saved='',previewing=false;
  const dial=connectEffortDial({menu,rail,range,thumb:24});
  function display(){
    const option=select.selectedOptions[0];
    range.setAttribute('aria-valuetext',option?.textContent||'模型默认');
    rail.querySelector('b').textContent=select.value==='persistent'?'∞':'';
  }
  function refresh(available){
    choices=['',...available];saved=select.value;previewing=false;
    const index=choices.indexOf(saved);
    rail.hidden=range.disabled=select.disabled||!available.length||index<0;
    range.max=String(Math.max(1,available.length));
    range.value=String(Math.max(0,index));
    display();dial.sync();
    if(rail.hidden)dial.stop();
  }
  function cancel(){
    if(!previewing)return;
    previewing=false;select.value=saved;range.value=String(Math.max(0,choices.indexOf(saved)));
    display();dial.sync();dial.stop();
  }
  range.addEventListener('input',()=>{
    if(range.disabled||select.disabled||!range.isConnected)return;
    previewing=true;select.value=choices[+range.value];display();dial.hit();
  });
  range.addEventListener('pointercancel',cancel);
  range.addEventListener('keydown',e=>{if(e.key==='Escape')cancel()});
  range.addEventListener('change',()=>{
    if(!previewing||!range.isConnected||range.disabled||select.disabled)return cancel();
    previewing=false;
    if(select.value!==saved)commit();
  });
  function choose(){
    const index=choices.indexOf(select.value);
    if(index<0||select.disabled)return;
    rail.hidden=range.disabled=false;range.value=String(index);
    display();dial.hit();
  }
  return {refresh,choose,stop:dial.stop,reset:()=>dial.play('reset')};
}
window.lyEffortMotion=Object.freeze({home:dialogueEffortMotion,connect:connectEffortDial,select:connectEffortSelect});

})();
// Both hosts use the same controls. A mode change never requests a cloud job.
function mountVoiceMode(host,{changed,tones,reference,restore,status}){
 const root=document.createElement('div');root.className='ly-clone';
 root.innerHTML=
 '<div class="ly-mode" role="group" aria-label="克隆方式"><button type="button" data-local aria-pressed="true">本地克隆 · 免费</button><button type="button" data-cloud aria-pressed="false">AI 克隆 · 积分</button></div>'+
 '<div class="ly-saved"><select data-tones aria-label="我的音色"><option value="">我的音色 · 本机</option></select><button type="button" data-save>保存音色</button><button type="button" data-remove hidden>移除</button></div>'+
 '<div class="ly-saved" data-naming hidden><input data-title placeholder="音色名称，仅保存在本机" aria-label="音色名称" maxlength="32"><button type="button" data-store>确认保存</button><button type="button" data-cancel>取消</button></div>'+
 '<div class="ly-ai" hidden><div class="ly-bar"><b>Seed Audio 1.5 · 单人干声</b><select data-style aria-label="演绎风格">'+['自然','沉稳','激昂','温柔','克制','悬疑'].map(x=>'<option>'+x+'</option>').join('')+'</select></div>'+
 '<input data-direction maxlength="100" aria-label="语气说明" placeholder="语气选填，如前半句轻声，最后三个字加重">'+
 '<details><summary>语速、音调、音量和去配乐</summary><div class="ly-range">'+
 [['speed','语速',-50,100],['pitch','音调',-12,12],['volume','音量',-50,100]].map(([k,name,min,max])=>'<label><span>'+name+' <b>0</b></span><input aria-label="'+name+'" data-'+k+' type="range" value="0" min="'+min+'" max="'+max+'"></label>').join('')+
 '</div><label class="ly-check"><input type="checkbox" data-cleanref>参考录音含配乐，上传前先在本机分离人声</label>'+
 '<label class="ly-check"><input type="checkbox" data-clean checked>生成后在本机去配乐（免费，可能改变音色）</label></details>'+
 '<div class="ly-info">125 积分 / 分钟，按方舟原始时长计费，整单向上取整。调快语速不减费。余额不足的差额会在充值时补扣。</div>'+
 '<label class="ly-check ly-agree"><input type="checkbox" data-consent>我有权使用这段人声，同意将选中片段、台词和语气说明发送到火山方舟。</label></div>';
 host.append(root);
 const q=name=>root.querySelector('[data-'+name+']');
 let cloud=false,locked=false,loading=false;
 const ai=()=>cloud&&!host.hidden;
 const busy=()=>locked||loading;
 const lock=value=>{locked=value;for(const el of root.querySelectorAll('input,select,button'))el.disabled=busy()};
 function toggle(v){
  if(busy())return;
  if(cloud!==v)status('');
  cloud=v;q('local').setAttribute('aria-pressed',String(!v));q('cloud').setAttribute('aria-pressed',String(v));
  root.querySelector('.ly-ai').hidden=!v;if(!v)q('consent').checked=false;
  changed();
 }
 q('local').onclick=()=>toggle(false);q('cloud').onclick=()=>toggle(true);
 q('consent').onchange=changed;
 root.querySelectorAll('[type=range]').forEach(el=>el.oninput=()=>el.closest('label').querySelector('b').textContent=(+el.value>0?'+':'')+el.value);
 const opted=()=>q('consent').checked;
 function options(){
   if(!ai())return null;
   if(!opted())throw Error('请先确认声音授权和云端处理。');
   return {style:q('style').value,direction:q('direction').value.trim(),speed:+q('speed').value,pitch:+q('pitch').value,
     volume:+q('volume').value,clean:q('clean').checked,cleanRef:q('cleanref').checked,consent:true};
 }
 function label(text){
   const s=text.trim(),cnt=Array.from(s.replace(/\s/g,'')).length;
   const seconds=Math.max(1,Math.ceil(cnt/4));
   return !s?'生成配音 · 按时长扣分':'生成配音 · 预计 '+Math.ceil(seconds*125/60)+' 积分';
 }
 async function load(id=''){
  const {rows}=await tones({action:'list'});
  q('tones').replaceChildren(new Option('我的音色 · 本机',''),...rows.map(item=>new Option(item.title,item.id)));
  q('tones').value=id;q('remove').hidden=!id;
 }
 async function guarded(fn){
  if(busy())return;
  loading=true;lock(locked);
  try{await fn()}catch(e){status(e.message,true)}
  finally{loading=false;lock(locked);changed()}
 }
 q('save').onclick=()=>{q('naming').hidden=false;q('title').focus()};
 q('cancel').onclick=()=>q('naming').hidden=true;
 q('store').onclick=()=>guarded(async()=>{
   if(!q('title').value.trim())throw Error('请填写音色名称。');
   const info=await reference();if(!info)throw Error('请先选择参考片段。');
   const row=await tones({action:'save',title:q('title').value,...info});
   q('naming').hidden=true;q('title').value='';await load(row.id);status('已保存到本机「我的音色」。');
 });
 q('tones').onchange=()=>guarded(async()=>{
  q('remove').hidden=!q('tones').value;
  if(!q('tones').value)return;
  const saved=await tones({action:'load',id:q('tones').value});
  const file=new File([Uint8Array.from(atob(saved.reference),c=>c.charCodeAt(0))],saved.title+'.wav',{type:'audio/wav'});
  q('consent').checked=false;
  await restore(file,saved.transcript);
  status('已载入本机音色。');
 });
 q('remove').onclick=()=>guarded(async()=>{
  if(!q('tones').value||!window.confirm('从本机「我的音色」移除这个音色？原始素材不变。'))return;
  await tones({action:'remove',id:q('tones').value});await load();status('已从本机音色列表移除。');
 });
 const refresh=()=>load(q('tones').value).catch(()=>{});
 q('tones').onfocus=()=>{if(!q('tones').value&&q('tones').options.length===1)refresh()};
 return {ai,options,label,lock,opted,busy,refresh,resetSample(){
   q('consent').checked=false;q('tones').value='';q('remove').hidden=true;
 }};
}

// ZipVoice drops many bare digits in Chinese sentences. Transform only the
// spoken copy, and expose the exact reading to the writer before generation.
function writerSpokenText(source){
  if(!/[\u3400-\u9fff]/.test(source))return source;
  const digits=s=>s.replace(/\d/g,n=>'零一二三四五六七八九'[+n]);
  function integer(s){
    if(s.length>4||s.startsWith('0'))return digits(s);
    let word='',zero=false;
    for(let i=0;i<s.length;i++){
      const unit=s.length-1-i;
      if(s[i]==='0'){zero=!!word;continue}
      if(zero)word+='零';
      zero=false;
      if(!(i===0&&unit===1&&s[i]==='1'))word+=digits(s[i]);
      word+=['','十','百','千'][unit];
    }
    return word;
  }
  return source.replace(/(?<![a-z])vs(?![a-z])/gi,'对战')
    .replace(/(\d+(?:\.\d+)*)([%％]?)/g,(all,value,percent,offset,original)=>{
      const after=original.slice(offset+all.length);
      const [first,...tail]=value.split('.');
      const byDigit=(first.length===4&&/^\s*年/.test(after))||
        (/^[1-4]{2,3}$/.test(first)&&/^\s*技能/.test(after))||tail.length>1;
      return (percent?'百分之':'')+(byDigit?digits(first):integer(first))+tail.map(v=>'点'+digits(v)).join('');
    });
}

// Loaded with the writer's classic scripts. One live panel moves between the
// paper and the independent page, keeping the recording and previous WAV.
function installWriterVoice(request) {
  const draft=document.querySelector('#draft'),home=document.querySelector('nav [data-view="desk"]');
  if(!draft||document.querySelector('#lyVoicePanel'))return;
  const nav=document.createElement('button'),page=document.createElement('section');
  const inline=document.createElement('details'),panel=document.createElement('section');
  const glyph=(path)=>'<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"><path d="'+path+'"/></svg>';
  const sound=glyph('M3 10v4m4.5-9v14M12 2v20m4.5-15v10M21 9v6');
  const mic=glyph('M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0ZM5 11v1a7 7 0 0 0 14 0v-1m-7 8v3m-4 0h8');
  const file=glyph('M3 7h7l2-3h7a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 10h18');
  nav.type='button';nav.dataset.view='voice';nav.innerHTML=sound+'声音克隆';
  page.id='voice';page.className='view';page.hidden=true;
  if(home&&typeof pages==='object'&&typeof setView==='function'){
    pages.voice=['声音克隆','选一段清晰的授权人声，用它朗读新台词。'];
    home.after(nav);
    document.querySelector('main').append(page);
    nav.onclick=()=>setView('voice');
  }
  inline.className='ly-voice-fold';
  inline.innerHTML='<summary>用此稿配音</summary>';
  (draft.closest('label')||draft).after(inline);
  panel.id='lyVoicePanel';panel.className='suite-voice';
  inline.append(panel);
  panel.innerHTML=[
    '<div class="vc-grid"><section class="vc-card vc-source">',
    '<div class="vc-row"><h2>'+sound+'声音</h2><select aria-label="声音来源"><option value="clone">声音克隆</option><option value="system">系统配音</option></select></div>',
    '<div data-host></div><div data-sample>',
    '<div class="vc-pick"><div class="vc-actions"><input type="file" accept="audio/*,video/*" aria-label="参考录音" hidden>',
    '<button type="button" data-pick>'+file+'选择录音</button><button type="button" data-record>'+mic+'开始录音</button><span class="vc-hint" data-length></span></div>',
    '<p class="vc-hint" data-tip>可以直接选长录音。超过 30 秒会先取前 12 秒，可再调整。</p>',
    '<div class="vc-cut" data-cut hidden>',
    '<div class="vc-row"><strong data-name></strong><span class="vc-hint" data-range></span></div>',
    '<input type="range" data-position min="0" max="0" value="0" step="0.1" aria-label="选择片段起点">',
    '<div class="vc-fields"><label>起点（秒）<input data-start type="number" min="0" step="0.1" value="0"></label>',
    '<label>时长（秒）<input data-seconds type="number" min="2" max="30" step="0.1" value="12"></label>',
    '<button type="button" data-cut-run>更新片段</button></div>',
    '<audio controls preload="metadata" aria-label="参考片段试听" data-reference hidden></audio></div></div>',
    '<div class="vc-words">',
    '<div class="vc-row"><label for="lyVoiceWords">录音中的原话</label><button type="button" class="vc-link" data-recognize disabled>重新识别</button></div>',
    '<textarea id="lyVoiceWords" rows="3" maxlength="1000" placeholder="选好录音后会自动识别。请对照试听，改正错字。"></textarea>',
    '<div class="vc-hint" data-asr role="status"></div>',
    '<small>请使用本人或已获授权的声音。ZipVoice 模型权重仅限非商业用途。</small></div>',
    '</div><p class="vc-hint" data-system hidden>使用 Windows 本机语音朗读，无需参考录音。</p></section>',
    '<section class="vc-card vc-copy" data-copy hidden><div class="vc-row"><h2><label for="lyVoiceScript">要朗读的台词</label></h2>',
    '<button type="button" class="vc-link" data-bring>带入当前稿</button></div>',
    '<textarea id="lyVoiceScript" rows="8" placeholder="输入新台词，或带入稿纸上的文字。这里的修改不会影响原稿。"></textarea>',
    '<small>只朗读选中的文字。未选中时朗读全文。</small></section></div>',
    '<div class="vc-bottom"><div class="vc-reading" data-reading hidden>',
    '<label><input type="checkbox" data-numbers checked>中文读数</label>',
    '<details><summary>查看朗读文本</summary><p data-preview></p></details></div>',
    '<button type="button" data-run>'+sound+'生成配音</button>',
    '<span class="vc-count" data-count></span><output role="status" aria-live="polite"></output></div>',
    '<section class="vc-result" data-result hidden><div class="vc-row"><strong data-take>已生成</strong>',
    '<div class="vc-actions"><a data-download download>保存 WAV</a><button type="button" data-to="auto">放入时间线</button>',
    '<button type="button" data-to="creator">送到创作台</button></div></div><audio controls aria-label="生成结果试听" data-output></audio></section>'
  ].join('');
  const q=sel=>panel.querySelector(sel), get=name=>q('[data-'+name+']');
  const mode=q('select'),picker=q('input[type=file]'),words=q('#lyVoiceWords'),script=q('#lyVoiceScript');
  const run=get('run'),record=get('record'),ref=get('reference'),audio=get('output'),notice=q('output');
  const start=get('start'),length=get('seconds'),slider=get('position'),asr=get('asr');
  const destinations=[...panel.querySelectorAll('[data-to]')];
  let source,sample,duration=0,recording,preparing=false,listening=false,working=false;
  let revision=0,manual=0,positionChanged=false,assetKey,playUrl,refUrl,spoken,lastMode='';
  const standalone=()=>!page.hidden;
  const clone=()=>mode.value==='clone';
  const activeText=()=>standalone()?script:draft;
  const selected=field=>(field.value.slice(field.selectionStart,field.selectionEnd)||field.value).trim();
  const clock=time=>{
    const ticks=Math.round(time*10),mm=Math.floor(ticks/600),ss=Math.floor(ticks/10)%60;
    return String(mm).padStart(2,'0')+':'+String(ss).padStart(2,'0')+(ticks%10?'.'+ticks%10:'');
  };
  function status(message,error=false){
    notice.textContent=message;
    notice.classList.toggle('vc-error',error);
  }
  const toneRequest=async body=>{
    const response=await request({type:'voice-tones',body});
    if(response.error)throw Error(response.error);
    return response.data;
  };
  const controls=mountVoiceMode(get('host'),{
    tones:toneRequest,status,changed:()=>{ready()},
    reference:async()=>sample&&!positionChanged?{file:sample,transcript:words.value}:null,
    restore:async(file,transcript)=>{
      await prepare(file,undefined,undefined,true);
      if(transcript&&sample){manual++;words.value=transcript;asr.textContent='已使用保存的原话。'}
    }
  });
  function count(){
    const field=activeText(),text=selected(field),n=text.length,max=clone()?450:3000;
    const normal=clone()&&n<=max?writerSpokenText(text):text;
    const reading=get('numbers').checked?normal:text;
    get('reading').hidden=normal===text;
    get('preview').textContent=normal===text?'':reading;
    get('count').textContent=(field.selectionStart!==field.selectionEnd?'选中 ':'')+(reading!==text?'朗读 ':'')+reading.length+' / '+max+' 字';
    get('count').classList.toggle('vc-error',reading.length>max);
    get('bring').disabled=!!script.value.trim()||!selected(draft);
    get('bring').title=script.value.trim()?'如需重新带入，请先清空独立台词。':'只复制稿纸当前选区或全文';
    if(!working)run.innerHTML=sound+(controls.ai()?controls.label(reading):clone()?'生成配音 · 免费':'生成配音');
    if(spoken)get('take').textContent=(spoken===reading?'生成结果':'上次配音')+' · '+lastMode;
  }
  function ready(){
    const locked=preparing||working||!!recording;
    for(const button of [mode,get('pick'),picker,start,length,slider,get('cut-run'),get('numbers')])button.disabled=locked;
    record.disabled=preparing||working||!!recording?.stopping;
    words.readOnly=preparing||working||!!recording||positionChanged;
    get('recognize').disabled=locked||!sample||listening||positionChanged;
    get('host').hidden=!clone();
    controls.lock(locked);
    q('.vc-words').hidden=controls.ai();
    run.disabled=locked||controls.busy()||(controls.ai()?!controls.opted():clone()&&listening&&!words.value.trim());
    for(const b of destinations)b.disabled=working||!assetKey;
    get('sample').hidden=!clone();get('system').hidden=clone();
    count();
  }
  function clearReference(){
    sample=null;words.value='';manual++;asr.textContent='';
    ref.pause();ref.removeAttribute('src');ref.load();ref.hidden=true;
    if(refUrl)URL.revokeObjectURL(refUrl);refUrl=null;
  }
  // Switching samples invalidates old text immediately, but the local voice
  // worker still owns its current request. Chain only the latest selection.
  let recognition=Promise.resolve();
  async function recognize(){
    if(!sample||listening||working)return;
    const stamp=revision,edits=manual;
    listening=true;asr.textContent='正在本机识别原话，也可以手动输入…';ready();
    try{
      const clip=sample;
      const response=recognition.then(()=>stamp===revision&&edits===manual
        ?request({type:'voice-dictate',file:clip}):{});
      recognition=response.catch(()=>{});
      const res=await response;
      if(stamp!==revision||edits!==manual)return;
      const text=res.text?.trim();
      if(!text||res.error)throw Error(res.error||'没有识别到原话。');
      words.value=text;
      asr.textContent='已识别 '+text.length+' 字，请对照录音校正人名、术语和数字。';
    }catch(err){
      if(stamp===revision&&edits===manual)asr.textContent=err.message+' 可以直接填写这段录音的原话。';
    }finally{if(stamp===revision){listening=false;ready()}}
  }
  function bounds(){
    const max=Math.max(0,Math.floor((duration-2)*10)/10);
    start.max=slider.max=String(max);
    slider.hidden=duration<=2;
    get('length').textContent=duration?'总长 '+clock(duration):'';
    get('range').textContent=sample?clock(+start.value)+' – '+clock(+start.value + +length.value):'';
  }
  async function prepare(file,from,seconds,restoring=false){
    if(!file||preparing||working||recording)return;
    if(!file.size||file.size>60*1024**2){status(!file.size?'录音是空的，请重新选择。':'请先将文件截到 60 MiB 以内。',true);return}
    if(!restoring)controls.resetSample();
    const stamp=++revision;
    preparing=true;listening=false;positionChanged=false;source=file;
    clearReference();get('cut').hidden=false;get('tip').hidden=true;
    get('name').textContent=file.name;get('name').title=file.name;
    start.value=from??0;length.value=seconds??12;duration=0;bounds();
    status('正在本机提取人声片段…');ready();
    try{
      const res=await request({type:'voice-sample',file,start:from,seconds});
      if(stamp!==revision)return;
      duration=res.duration||0;
      if(res.error||!res.file)throw Error(res.error||'没有提取到人声片段。');
      sample=res.file;
      start.value=Number(res.start.toFixed(3));length.value=Number(res.seconds.toFixed(3));
      ref.src=refUrl=URL.createObjectURL(sample);ref.hidden=false;
      status(duration>30?'已截取 '+clock(res.start)+' – '+clock(res.start+res.seconds)+'，可试听或调整。':'参考录音已就绪，可试听。');
    }catch(err){status(err.message,true)}
    finally{
      if(stamp===revision){
        preparing=false;bounds();slider.value=start.value;ready();
        if(sample&&!controls.ai())recognize();
      }
    }
  }
  function changePosition(event){
    if(preparing||working)return;
    if(event.target===slider)start.value=slider.value;
    else if(event.target===start)slider.value=start.value;
    if(!positionChanged){
      ++revision;listening=false;positionChanged=true;
      ref.pause();ref.hidden=true;get('range').textContent='待更新';
      status('位置已调整，请点“更新片段”后试听并校对原话。');
      asr.textContent='更新片段后会重新识别原话。';ready();
    }
  }
  for(const input of [start,length,slider])input.addEventListener('input',changePosition);
  get('cut-run').onclick=()=>{
    if(!source)return;
    const from=start.valueAsNumber,seconds=length.valueAsNumber;
    if(!Number.isFinite(from)||from<0||(duration&&from>duration-2+1e-5)){
      status('请设置有效起点，末尾至少保留 2 秒。',true);start.focus();return
    }
    if(!Number.isFinite(seconds)||seconds<2||seconds>30){
      status('片段长度应为 2–30 秒。',true);length.focus();return
    }
    prepare(source,from,seconds);
  };
  get('pick').onclick=()=>picker.click();
  picker.onchange=()=>{const file=picker.files[0];picker.value='';if(file)prepare(file)};
  words.oninput=()=>{manual++;asr.textContent=words.value.trim()?'已使用手动填写的原话。':'';ready()};
  get('recognize').onclick=recognize;
  get('numbers').onchange=count;
  get('bring').onclick=()=>{
    if(script.value.trim())return;
    script.value=selected(draft);
    count();script.focus();
  };
  function releaseMic(take){
    clearInterval(take.clock);clearTimeout(take.limit);
    for(const track of take.stream?.getTracks()||[])track.stop();
    if(recording!==take)return;
    recording=null;record.innerHTML=mic+'开始录音';
    record.classList.remove('is-recording');bounds();ready();
  }
  function stopMic(){
    const take=recording;
    if(!take||take.stopping)return;
    take.stopping=true;
    if(!take.recorder){
      releaseMic(take);status('已取消录音。');return
    }
    ready();status('正在保存录音…');
    if(take.recorder.state!=='inactive')take.recorder.stop();
    for(const track of take.stream.getTracks())track.stop();
  }
  record.onclick=async()=>{
    if(recording){stopMic();return}
    if(preparing||working)return;
    if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){
      status('当前窗口不支持麦克风录音，请先选择本机音频文件。',true);return
    }
    const take=recording={};
    ref.pause();audio.pause();ready();
    record.textContent='取消录音';status('请允许使用麦克风。');
    try{
      take.stream=await navigator.mediaDevices.getUserMedia({audio:true,video:false});
      if(recording!==take){releaseMic(take);return}
      const parts=[], recorder=take.recorder=new MediaRecorder(take.stream);
      recorder.ondataavailable=ev=>{if(ev.data.size)parts.push(ev.data)};
      recorder.onerror=()=>{
        if(recording!==take)return;
        releaseMic(take);status('录音中断，请检查麦克风连接并重试。',true);
      };
      recorder.onstop=()=>{
        if(recording!==take)return;
        const mime=(recorder.mimeType||parts[0]?.type||'audio/webm').split(';')[0];
        const suffix={'audio/mp4':'m4a','audio/ogg':'ogg','audio/wav':'wav'}[mime]||'webm';
        const elapsed=performance.now()-take.began;
        releaseMic(take);
        if(!parts.length||elapsed<2000){status('录音至少需要 2 秒，请重新录制。',true);return}
        prepare(new File(parts,'麦克风录音.'+suffix,{type:mime}),0,30);
      };
      recorder.start();
      take.began=performance.now();
      record.innerHTML=mic+'停止录音';record.classList.add('is-recording');
      const tick=()=>{get('length').textContent=clock((performance.now()-take.began)/1000)+' / 00:30'};
      tick();take.clock=setInterval(tick,200);take.limit=setTimeout(stopMic,30000);
      status('录音中，请读一段清晰的原话。30 秒后自动停止。');
    }catch(err){
      if(recording!==take)return;
      releaseMic(take);
      const reasons={NotAllowedError:'没有麦克风权限。请允许本应用使用麦克风，或改选本机录音。',NotFoundError:'没有找到麦克风。请连接麦克风，或选择音频文件。',NotReadableError:'麦克风正被占用或不可用，请检查输入设备后重试。'};
      status(reasons[err.name]||'无法开始录音，请检查麦克风或选择文件。',true);
    }
  };
  function pause(){stopMic();ref.pause();audio.pause()}
  ref.onplay=()=>audio.pause();audio.onplay=()=>ref.pause();
  inline.ontoggle=()=>{if(!inline.open&&!standalone())pause();if(inline.open)controls.refresh()};
  window.addEventListener('pagehide',()=>{
    if(recording)releaseMic(recording);
    for(const url of [playUrl,refUrl])if(url)URL.revokeObjectURL(url);
  });
  function result(res){
    if(res?.error||!res?.audio){status(res?.error||'没有收到生成结果，请重试。',true);return}
    audio.pause();
    if(playUrl)URL.revokeObjectURL(playUrl);
    assetKey=res.key;playUrl=URL.createObjectURL(res.audio);
    const link=get('download');link.href=playUrl;link.download=res.audio.name||'配音.wav';
    audio.src=playUrl;
    get('result').hidden=false;
    status([res.receipt,res.warning||'已收进共享素材架，可试听。'].filter(Boolean).join(' '),!!res.warning);
    ready();
  }
  run.onclick=async()=>{
    if(run.disabled||working)return;
    const field=activeText(),original=selected(field),limit=clone()?450:3000;
    const normalize=clone()&&get('numbers').checked;
    const text=normalize&&original.length<=limit?writerSpokenText(original):original;
    if(!text){status(standalone()?'请先输入要朗读的台词。':'请先写稿，或选中要朗读的一段。',true);field.focus();return}
    if(text.length>limit){status('本次朗读文本有 '+text.length+' 字，请选中更短的一段，最多 '+limit+' 字。',true);field.focus();return}
    if(clone()&&positionChanged){status('请先更新录音片段，再生成配音。',true);get('cut-run').focus();return}
    if(clone()&&!sample){status('请先选择参考录音或使用麦克风录制 2–30 秒人声。',true);get('pick').focus();return}
    const transcript=normalize?writerSpokenText(words.value.trim()):words.value.trim();
    if(clone()&&!controls.ai()&&!transcript){status('请填写“录音中的原话”，或点“重新识别”。',true);words.focus();return}
    if(clone()&&!controls.ai()&&transcript.length>1000){status('录音原话超过 1000 字，请核对所选片段对应的原话。',true);words.focus();return}
    const name=(standalone()?(controls.ai()?'AI克隆配音':clone()?'本地克隆配音':'系统配音'):document.querySelector('#draftTitle')?.value||'稿件配音')
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_').trim().slice(0,85);
    const ai=controls.options();
    working=true;ready();audio.pause();ref.pause();run.textContent='正在生成…';
    status(ai?'AI 克隆处理中，完成后会显示实际扣分。':'正在本机合成，请稍候…');
    try{
      // System narration and speech recognition share the same local worker.
      if(!clone())await recognition;
      const response=await request({type:'narrate',text,transcript:ai?'':transcript,sample:clone()?sample:null,name,ai});
      if(response.audio){spoken=text;lastMode=ai?'AI 克隆':clone()?'本地克隆':'系统配音'}
      result(response);
    }catch(error){status(error.message,true)}
    finally{working=false;ready()}
  };
  for(const b of destinations)b.onclick=async()=>{
    if(working||!assetKey)return;
    working=true;ready();
    const to=b.dataset.to,label=to==='auto'?'时间线':'创作台';
    status('正在送到'+label+'…');
    try{
      const res=await request({type:'send-key',key:assetKey,to});
      status(res.error||'配音已送到'+label+'。',!!res.error);
    }catch(error){status(error.message,true)}
    finally{working=false;ready()}
  };
  mode.onchange=()=>{ref.pause();status('');ready()};
  for(const field of [draft,script]){
    for(const event of ['input','select','keyup','pointerup'])field.addEventListener(event,count);
  }
  function move(){
    pause();
    const solo=standalone();
    (solo?page:inline).append(panel);
    if(solo)controls.refresh();
    get('copy').hidden=!solo;panel.classList.toggle('vc-solo',solo);
    if(!working&&!preparing&&!listening)status('');
    ready();
  }
  if(page.isConnected)new MutationObserver(move).observe(page,{attributes:true,attributeFilter:['hidden']});
  const paper=draft.closest('[data-desk-section]');
  if(paper)new MutationObserver(()=>{if(paper.hidden&&!standalone())pause();count()})
    .observe(paper,{attributes:true,attributeFilter:['hidden']});
  const desk=document.getElementById('desk');
  if(desk)new MutationObserver(()=>{if(desk.hidden&&!standalone())pause()})
    .observe(desk,{attributes:true,attributeFilter:['hidden']});
  ready();
  return {pause,result};
}

(()=>{
if(parent===window)return;
let port,canSelectEditor=false;
const receipts=new Map();
function requestReceipt(message){
 const note='未收到剪辑台回执，请先检查任务或素材架，避免重复发送。';
 return new Promise(resolve=>{
   const finish=result=>{clearTimeout(timer);receipts.delete(message.request);resolve(result||{state:'uncertain',note,error:note})};
   const timer=setTimeout(finish,['check-shelf','ae-open','ae-case','creator-catalogue','editor-choice'].includes(message.type)?15000:message.type==='creator-send'?120000:message.type==='narrate'&&message.ai?1610000:600000);
   receipts.set(message.request,finish);
   try{port.postMessage(message)}catch{finish()}
 });
}
let collectCard;
// @other-desks
window.suiteDeskSettled=()=>port?.postMessage({type:'desk-settled'});
window.suiteDeskOffer=issue=>port?requestReceipt({type:'desk-offer',issue,request:crypto.randomUUID()}):{note:'请从剪辑台打开工作台，等待平台积分连接。'};
window.suiteEditorChoice=()=>port&&canSelectEditor?requestReceipt({type:'editor-choice',request:crypto.randomUUID()}):{};
window.suiteCreatorCatalogue=provider=>port?requestReceipt({type:'creator-catalogue',provider,request:crypto.randomUUID()}):{note:'请从联合工作台打开创作台。'};
window.suiteCoverDictate=async blob=>{
 if(!port)throw Error('请从联合工作台打开封面页，或直接输入要求。');
 const result=await requestReceipt({type:'cover-dictate',blob,request:crypto.randomUUID()});
 if(!result.text)throw Error(result.note||'未识别到人声，请重试。');
 return {text:result.text}
};
window.suiteAETuning=creatorTuning=>port?.postMessage({type:'ae-tuning',creatorTuning});
window.suiteOpenAEAgent=()=>port?requestReceipt({type:'ae-open',request:crypto.randomUUID()}):{note:'请等待工作台连接。'};
window.suiteAECase=(id,text,drag)=>{
 if(!port)return {note:'Agent 尚未连接，请复制案例说明。'};
 const msg={type:'ae-case',id,text,drag,request:crypto.randomUUID(),creatorTuning:window.creatorModels.current('codex')};
 if(drag){port.postMessage(msg);return}
 return requestReceipt(msg)
};
window.suiteDispatchTask=task=>{
 if(window.suitePoints&&task.mode!=='opencode')return Promise.resolve({state:'not_sent',note:'请选择朗夜帧 AI 并使用平台积分。'});
 if(!['claude','antigravity','opencode','dedicated','current'].includes(task.mode))return Promise.resolve({state:'not_sent',note:'请在创作台选择朗夜帧 AI 助手、Codex、反重力或 Claude Code，重新提交。'});
 if(!port)return Promise.resolve({state:'not_sent',note:'剪辑台连接尚未就绪，请稍后重试。'});
 const request=crypto.randomUUID(),provider=['claude','antigravity','opencode'].includes(task.mode)?task.mode:'codex';
 const original=task.originalFilm===true&&task.action==='video';
 return requestReceipt({type:'creator-send',request,provider,taskId:task.id,prompt:task.prompt,creatorTuning:task.creatorTuning,
    ...(task.action==='delta-highlights'&&(provider==='codex'||provider==='opencode'&&window.suitePoints)?{skill:'delta-highlights'}:{}),
    ...(task.quoteRevision?{expectedProject:task.expectedProject,quoteRevision:task.quoteRevision}:{}),
    ...(task.action==='ae-polish'&&task.mode==='opencode'?{ae:task.ae}:{}),
    ...(original?{creatorLink:{id:task.id,attempt:task.attempt}}:{})});
};
// @end-desks
const suitePage=document.documentElement.dataset.suitePage;
if(suitePage==='creator'&&(
  !window.videoPresets||typeof studio!=='function'||typeof drawHighlights!=='function'||
  typeof studioChat==='undefined'||typeof sendModes==='undefined'||typeof coverRefPicker==='undefined'||
  typeof coversPage!=='function'||typeof highlightFX==='undefined'||typeof editReferenceRange!=='function'||
  typeof stylePart!=='function'||typeof activeSegment!=='function'||typeof studioRequest!=='function'
))return;
document.addEventListener('pointerdown',e=>{const b=e.target.closest('button,.suite-send');if(!b||matchMedia('(prefers-reduced-motion: reduce)').matches||document.documentElement.dataset.suiteMotion==='still')return;const r=b.getBoundingClientRect();b.style.setProperty('--light-x',(e.clientX-r.left)+'px');b.style.setProperty('--light-y',(e.clientY-r.top)+'px');b.animate([{boxShadow:'0 0 0 0 #8baafa65'},{boxShadow:'0 0 0 7px #8baafa00'}],{duration:360,easing:'ease-out'})},{passive:true});
const from=new URL(document.referrer||location.href);
function apply(m){
 const d=document.documentElement.dataset;
 d.suiteFinish=m.finish||m.skin;
 d.finish=d.suiteFinish;
 d.typeface=m.typeface==='harmony'?'harmony':'noto';
 d.suiteSkin=m.skin;
 if(suitePage==='creator')d.theme=m.skin==='day'?'light':'dark';
 d.suiteMotion=m.still?'still':'full'
}
window.addEventListener('message',ev=>{
 if(ev.source!==parent||ev.origin!==from.origin||from.hostname!=='127.0.0.1'||ev.data?.type!=='suite-connect'||!ev.ports[0])return;
 for(const finish of receipts.values())finish();
 port?.close();port=ev.ports[0];canSelectEditor=ev.data.editorChoice===true;apply(ev.data.theme);
 port.onmessage=async({data:m})=>{
  // Only inside the authenticated suite-connect port. Never accept a window
  // message, URL, filesystem path or executable instructions from another tab.
  if(m?.type==='home-focus'&&m.desk===suitePage){
    const hand=port.homeDraft;
    if(!hand||m.request!==hand.request)return;
    delete port.homeDraft;
    const field=document.getElementById(hand.id);
    if(!field||field.value!==hand.value)return;
    field.scrollIntoView({block:'center',behavior:'instant'});field.focus({preventScroll:true});
    if(hand.submit&&document.visibilityState==='visible'&&!document.querySelector('dialog[open]')){
      const submit=document.querySelector(hand.submit);
      if(submit&&!submit.disabled&&submit.getClientRects().length)submit.click();
    }
    return;
  }
  if(m?.type==='home-compose'&&m.reply instanceof MessagePort){
    const reply=m.reply,owner=port,d=m.packet;
    const ping=label=>reply.postMessage({state:'waiting',label});
    const ensure=()=>{
      if(owner!==port||owner.homeRunning!==d.request)throw Error('工作台连接已变化，请重新核对草稿。');
    };
    let pulse,started=false;
    try{
      const expected={creator:'create',writer:'copy',library:'library'}[suitePage];
      if(!expected||m.desk!==suitePage||d?.route!==expected||typeof d.request!=='string'||!d.request||
         typeof d.text!=='string'||!Array.isArray(d.files)||d.files.some(r=>!['main','ref'].includes(r.role)||
           !(r.file instanceof File)||!r.file.size))throw Error('无效的首页指令。');
      if(owner.homeRunning||owner.homeDraft?.request===d.request)throw Error('同一批指令已在处理。');
      owner.homeRunning=d.request;started=true;delete owner.homeDraft;
      let status='工作台正在读取文件…';
      pulse=setInterval(()=>ping(status),6000);
      const progress=text=>{status=text;ping(text)};
      const waiting=async ready=>{
        for(let i=0;i<100;i++){
          ensure();
          if(ready())return;
          await new Promise(r=>setTimeout(r,100));
        }
        throw Error('工作台未就绪，首页保留了原指令和文件。');
      };
      const hand={request:d.request};
      const combine=(old,limit)=>{
        if(old.trim()&&!d.append)throw Error('目标输入框已有草稿。可以选择追加到原草稿，或先去处理。');
        const value=old+(old&&d.text?'\n\n':'')+d.text;
        if(limit>0&&value.length>limit)throw Error('目标输入框最多接收 '+limit+' 字，请缩短指令。');
        return value;
      };
      const canSubmit=d.submit===true&&!d.append&&d.text.trim();
      if(suitePage==='writer'){
        await waiting(()=>document.readyState!=='loading'&&typeof state!=='undefined'&&state?.vault&&
          document.getElementById('writeCat')?.value&&document.querySelector('[data-desk-section="compose"]'));
        if(document.querySelector('dialog[open]')||uploading||editing)throw Error('文案库有未完成的操作，请先处理。');
        const field=document.getElementById('brief'),old=field.value,account=writingAccount();
        const category=document.getElementById('writeCat').value,scope=currentPicks(category,account);
        const receipt=[],ctx={account,category,role:'content'};
        const check=()=>{
          ensure();
          if(old!==field.value||account!==writingAccount()||category!==document.getElementById('writeCat').value||
             currentPicks(category,account)!==scope||editing)throw Error('写稿账号、分类或草稿已变化，未覆盖。');
        };
        const value=combine(old,field.maxLength);
        const bad=d.files.find(r=>!/[.](mp4|m4v|mov|mkv|webm|avi|ts|wav|mp3|m4a|aac|ogg|flac)$/i.test(r.file.name));
        if(bad)throw Error('写稿不支持 '+bad.file.name+'。可以在全能 Agent 中带着原文件讨论。');
        if(d.files.length){
          uploading=true;
          try{
            for(const [i,{file}] of d.files.entries()){
              check();progress('文案库正在提取口播和画面 '+(i+1)+' / '+d.files.length+' · '+file.name);
              const asset=await uploadOne(file,ctx);
              if(!asset?.id)throw Error(file.name+' 未完成解析。');
              receipt.push(asset.id);
            }
            check();
            const picked=scope.contentMode==='pick'?scope.content||[]:[];
            selectIds('content',[...picked,...receipt.map(id=>'asset:'+id)],scope);
            for(const id of receipt)forgetUpload(id,ctx);
            uploadMessage('从首页带入 '+receipt.length+' 份内容案例。');
          }finally{uploading=false}
        }
        check();
        setView('desk/compose');
        const kind=document.getElementById('writeKind');
        const requested=/今日选题|给我.{0,8}选题/.test(d.text)?'今日选题':'按我口吻写稿';
        if(kind.value!==requested&&[...kind.options].some(option=>option.value===requested)){
          kind.value=requested;kind.dispatchEvent(new Event('change',{bubbles:true}));
        }
        field.value=value;field.dispatchEvent(new Event('input',{bubbles:true}));
        rememberDraft();scheduleSources();
        Object.assign(hand,{id:'brief',value,submit:canSubmit?'#writeBtn':''});
      }else if(suitePage==='creator'){
        await window.suiteStudioReady;ensure();
        if(document.querySelector('dialog[open]')||typeof p==='undefined'||!p||!data.roles?.length)
          throw Error('请先完成创作台里的操作，或等待工程就绪。');
        if(!picksOf(p).includes('正文动效'))throw Error('当前创作只含片头或片尾，请先在创作台勾选正文。');
        const draft=p,old=p.bodyDirection||'',value=combine(old,0);
        const media=[],references=[],loaded=[],voice=[],fx=[];
        for(const row of d.files){
          const audio=/[.](wav|mp3|m4a|aac|flac|ogg|opus|wma|aif|aiff)$/i.test(row.file.name);
          if(!audio&&!/[.](mp4|mov|webm|mkv|m4v|avi|jpg|jpeg|webp|png|bmp)$/i.test(row.file.name))
            throw Error('创作台不支持 '+row.file.name+'，请选音视频、图片或文本。');
          if(audio)(row.role==='main'?voice:fx).push(row);
        }
        if(voice.length>1||fx.length>1||voice.length&&draft.bodyAudio||fx.length&&draft.refs?.['音效'])
          throw Error('创作台只接收一条正文音轨和一条音效参考。已有音轨不会被覆盖。');
        const check=()=>{
          ensure();
          if(p!==draft||(p.bodyDirection||'')!==old||!picksOf(p).includes('正文动效'))
            throw Error('创作台已切换作品或修改指令，请检查原草稿。');
        };
        await keepUpload(draft,async()=>{
          for(const [i,row] of d.files.entries()){
            check();
            const {file}=row;
            const kind=voice.includes(row)?'章节音轨':row.role==='main'?'素材':'参考';
            const params=new URLSearchParams({workspace:'studio',kind,name:file.name});
            if(kind==='参考')params.set('role',fx.includes(row)?'音效':'整体风格');
            progress('创作台正在接收 '+(i+1)+' / '+d.files.length+' · '+file.name);
            const item=await uploadFile('/api/upload?'+params,file);
            if(!item?.id)throw Error('未能带入 '+file.name);
            loaded.push(item);
            if(kind==='素材')media.push(item.id);
            else if(kind==='参考'&&!fx.includes(row))references.push(item.id);
          }
        });
        check();
        for(const item of loaded)if(!data.items.some(x=>x.id===item.id))data.items.push(item);
        draft.media=[...new Set([...draft.media,...media])];
        if(references.length)draft.bodyReferences=[...new Set([...benchmarkIds(draft),...references])];
        if(voice.length)draft.bodyAudio=loaded[d.files.indexOf(voice[0])].id;
        if(fx.length)draft.refs['音效']=loaded[d.files.indexOf(fx[0])].id;
        draft.bodyDirection=value;
        if(loaded.length)mediaChanged(draft,data);
        persist();
        if(page!=='studio')history.replaceState(null,'','#studio');
        route();
        const field=document.getElementById('bodyDirection');
        if(!field||field.value!==value)throw Error('创作指令已保留，请检查当前作品的正文设置。');
        Object.assign(hand,{id:'bodyDirection',value,submit:canSubmit?'[data-action="generate"]':''});
      }else{
        if(d.files.length)throw Error('素材库搜索接收关键词。要带文件找相似素材，请选全能 Agent。');
        await waiting(()=>!!document.getElementById('q'));
        const field=document.getElementById('q'),value=combine(field.value,field.maxLength);
        field.value=value;field.dispatchEvent(new Event('input',{bubbles:true}));
        Object.assign(hand,{id:'q',value});
      }
      ensure();owner.homeDraft=hand;
      reply.postMessage({state:'ready'});
    }catch(e){reply.postMessage({state:'error',note:e?.message||'带入失败，请核对原工作台。'})}
    finally{clearInterval(pulse);if(started)delete owner.homeRunning;reply.close()}
    return;
  }

  // @other-desks
  if(m.type==='editor-model-options'&&suitePage==='creator'&&m.reply instanceof MessagePort){
    const reply=m.reply;
    try{
      await window.suiteStudioReady;
      const rows=await window.creatorModels?.localCodexCatalogue?.();
      const models=Array.isArray(rows)?rows.map(({id,name,efforts,defaultEffort,fast,default:isDefault})=>({id,name,efforts,defaultEffort,...(fast===true?{fast:true}:{}),...(isDefault===true?{default:true}:{})})):[];
      reply.postMessage({models});
    }catch{reply.postMessage({models:[]})}finally{reply.close()}
    return;
  }
  // @end-desks
  if(m.type==='collected'||m.type==='converted-file'){receipts.get(m.request)?.(m);receipts.delete(m.request);return}
  if(m.type==='creator-receipt'||m.type==='voice-receipt'){receipts.get(m.request)?.(m);receipts.delete(m.request);return}
  if(m.type==='collect-card'&&suitePage==='library'){await collectCard?.(m.id);return}
  if(m.type==='theme')apply(m);
  if(m.type==='pause-preview'){
    if(suitePage==='writer')writerVoice?.pause();
    if(suitePage==='library'&&typeof stopSound==='function')stopSound();
    for(const player of document.querySelectorAll('video,audio'))player.pause();
    return;
  }
  // @other-desks
  if(m.type==='narrated'&&suitePage==='writer'){
    if(m.request)receipts.get(m.request)?.(m);else writerVoice?.result(m);
    return;
  }
  if(m.type==='preferences-updated'&&suitePage==='creator'){
    try{
      Object.assign(data,await api('/api/state'));
      if(m.open)location.hash='profile';
      if(page==='profile')profile();
    }catch(e){port.postMessage({type:'transfer-error',message:e.message})}
  }
  if(m.type==='materials-updated'&&suitePage==='creator'){
    const recipient=m.reply||port;
    try{
      await window.suiteStudioReady;
      if(m.workspace==='highlights'){
        await addShelfHighlight(m.id);
        recipient.postMessage({type:'added',id:m.id,target:'击杀秀'});return;
      }
      const owner=p,index=typeof scope==='number'?scope:-1;
      const parts=typeof picksOf==='function'?picksOf(p):[];
      const boundary=parts.length===1&&parts[0]!=='正文动效';
      const chapter=p.chapters[index]||(boundary?p.chapters[0]:null);
      const state=await api('/api/state');
      if(owner!==p||index!==(typeof scope==='number'?scope:-1)||chapter&&!p.chapters.includes(chapter))
        throw Error('创作台已切换作品或章节，文件已收录，请在目标章节选择。');
      Object.assign(data,state);
      const media=state.items.find(x=>x.id===m.id);if(!media)throw Error('创作台中未找到该素材');
      let target='素材库';
      if(media.kind==='素材'){
        if(!p.media.includes(media.id))p.media.push(media.id);
        target='正片素材';
      }else if(m.role&&media.kind==='参考'){
        if(m.role==='整体风格'&&window.videoPresets?.active()){
          p.bodyReferences=[...new Set([...benchmarkIds(p),media.id])];
        }else getRef()[m.role]=media.id;
        target=m.role+'参考';
      }else if(media.kind==='章节音轨'){
        if(chapter){chapter.audioId=media.id;target=(chapter.name||chapter.type||'当前章节')+'音轨'}
        else if(parts.length&&!parts.includes('正文动效'))throw Error('当前没有选中正文或单独章节，音频已收录，请选择使用位置。');
        else {p.bodyAudio=media.id;target='正文口播'}
      }
      syncMatchedSeconds(p,data.items);persist();
      if(page==='studio'&&document.querySelector('#sourceButton')){
        // Automatic editing has a body voice selector but no chapterTrack.
        if(typeof sectionControls==='function'&&media.kind==='章节音轨')sectionControls();
        if(typeof durationUI==='function')durationUI();
        if(typeof updateScopes==='function')updateScopes();
        sourceInfo();
      }
      if(page==='highlights')location.hash='studio';
      recipient.postMessage({type:'added',id:media.id,target});
    }catch(e){recipient.postMessage({type:'transfer-error',message:e.message})}
    finally{m.reply?.close()}
  }
  // @end-desks
 };
 port.postMessage({type:'suite-connected'});
 // @other-desks
 if(suitePage==='creator'){
  // This is a project overlay. Leave the creator's own data-page/hash route
  // and its current unsaved form intact when the user returns.
  const studioTab=document.querySelectorAll('.mast nav button[data-page="studio"]')[0];
  if(studioTab&&!document.getElementById('creator-video-board')){
    const board=document.createElement('button');
    board.id='creator-video-board';board.type='button';
    board.setAttribute('aria-haspopup','dialog');
    board.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M10 9v6l5-3zM3 9h2M3 15h2M19 9h2M19 15h2"/></svg><span>视频画布</span>';
    board.onclick=()=>port?.postMessage({type:'open-video-board'});
    studioTab.after(board);
  }
  const attach=()=>{const before=document.getElementById('sourceButton');if(!before||document.getElementById('suite-library-picker'))return;
   const b=document.createElement('button');b.id='suite-library-picker';b.type='button';b.className='suite-send';b.textContent='从素材库选';b.onclick=()=>port.postMessage({type:'pick-material'});
   const tools=document.getElementById('cxSources');if(tools)tools.prepend(b);else before.after(b)};
  new MutationObserver(attach).observe(document.body,{childList:true,subtree:true});attach();
 }
 // @end-desks
});
// @other-desks
if(suitePage==='writer'){
 let offered=false;
 window.suiteWriterSetup=(apps,setup)=>{
   if(offered||typeof apps?.obsidian!=='boolean'||apps.obsidian||localStorage.getItem('suite-obsidian-prompt'))return;
   offered=true;const d=document.createElement('dialog');d.className='suite-setup';
   d.innerHTML='<h2>连接 Obsidian 文稿库</h2><p>这台电脑尚未检测到 Obsidian。部署后可以在本机打开和管理写好的稿件。</p><button type="button">一键部署</button><button type="button">稍后</button><output aria-live="polite"></output>';
   const [install,later]=d.querySelectorAll('button'),status=d.querySelector('output');
   later.onclick=()=>d.close();install.onclick=async()=>{install.disabled=true;status.textContent='正在部署，请稍候…';try{await setup('setup');d.close()}catch(e){status.textContent=e.message;install.disabled=false}};
   d.onclose=()=>{localStorage.setItem('suite-obsidian-prompt','1');d.remove()};document.body.append(d);d.showModal()
 }
}
// @end-desks
if(suitePage==='library'){
 const limited=document.documentElement.dataset.lyEdition==='student';
 window.suiteStockFolders=()=>port?requestReceipt({type:'local-stock-folders',request:crypto.randomUUID()}):{error:'请先连接联合工作台。'};
 window.suiteStockAdd=async(key,name,kind)=>{
   if(!port||!/^[a-f0-9]{64}$/.test(key))throw Error('请从本地素材中重新选择。');
   const file=await readDownload('/api/local-stock/file/'+key,name,name,kind==='image');
   const result=await requestReceipt({type:'collect',request:crypto.randomUUID(),file});
   if(result.error||result.state==='uncertain')throw Error(result.error||'素材架没有确认，请稍后核对。');
   return result
 };
 const area=document.querySelector('.mast-inner')||document.querySelector('.mast');
 const f=document.createElement('input');f.type='file';f.hidden=true;f.accept='image/*,video/*,audio/*';
 const button=document.createElement('button');button.className='suite-send';button.textContent=limited?'本地素材送共享素材架':'本地素材送创作台';button.onclick=()=>f.click();area?.append(button,f);
 f.onchange=async()=>{
   const file=f.files[0];f.value='';if(!file)return;
   if(!port){toast('剪辑台尚未连接，请稍后重试。');return}
   button.disabled=true;
   try{
     const result=await requestReceipt({type:'convert-file',request:crypto.randomUUID(),file});
     if(result.error)throw Error(result.error);
     if(limited){
       const saved=await requestReceipt({type:'collect',request:crypto.randomUUID(),file:result.file});
       if(saved.error||saved.state==='uncertain')throw Error(saved.error||'请在共享素材架确认导入结果。');
       toast('已加入共享素材架');
     }else port.postMessage({type:'file',file:result.file});
   }catch(e){toast(e.message)}finally{button.disabled=false}
 };
 const downloadSelector='a.ls-download[href^="/api/local-stock/file/"]:not([data-stock-font]),a[href^="/api/skins/original?"],a[href^="/api/discover/download?"],a[href^="/api/references/track?"][href*="save=1"],a[href^="/api/references/file?"]';
 const decorated=new WeakMap();
 const suffixes={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','video/mp4':'mp4','video/webm':'webm','audio/mpeg':'mp3','audio/mp4':'m4a','audio/wav':'wav','audio/ogg':'ogg'};
 const pending=new Map(),savedCards=new Map();
 let lastDrag;
 window.suiteLibraryCard=(item,asset)=>{
   if(!asset.skin&&!asset.canSave)return;
   // The catalog invokes this hook just before constructing the card body.
   queueMicrotask(()=>{
     const footer=item.querySelector('.card-foot');
     if(!footer||footer.querySelector('.suite-collect'))return;
     const add=document.createElement('button');add.type='button';add.className='file-act suite-collect';
     add.textContent='＋ 素材架';add.title='直接将原素材加入共享素材架';
     add.setAttribute('aria-label','加入素材架 '+asset.name);
     add.onclick=async()=>{
       if(!port){toast('剪辑台尚未连接，请稍后再试。');return}
       if(add.disabled)return;
       add.disabled=true;add.textContent='收取中…';
       try{await collectAsset(asset)}finally{add.disabled=false;add.textContent='＋ 素材架'}
     };
     footer.append(add);
   });
   item.addEventListener('dragstart',e=>e.preventDefault());
   item.addEventListener('pointerdown',e=>{
     if(e.button!==0||!port||e.target.closest('button:not(.card-open),a,input,select'))return;
     const x=e.clientX,y=e.clientY,pointer=e.pointerId,origin=e.target;
     let dragging=false,id;origin.setPointerCapture(pointer);
     function move(ev){
       if(ev.pointerId!==pointer)return;
       if(!dragging){if(Math.hypot(ev.clientX-x,ev.clientY-y)<6)return;
         dragging=true;id=crypto.randomUUID();lastDrag={id,asset};item.classList.add('suite-dragging')
       }
       port.postMessage({type:'card-pointer',id,x:ev.clientX,y:ev.clientY,phase:'move'});
     }
     function finish(ev){
       if(ev.pointerId!==pointer)return;
       window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',finish);window.removeEventListener('pointercancel',finish);origin.removeEventListener('lostpointercapture',finish);
       if(!dragging)return;item.classList.remove('suite-dragging');
       port.postMessage({type:'card-pointer',id,x:ev.clientX,y:ev.clientY,phase:ev.type==='pointerup'?'drop':'cancel'});
       const suppress=event=>{event.preventDefault();event.stopImmediatePropagation()};origin.addEventListener('click',suppress,{once:true,capture:true});setTimeout(()=>origin.removeEventListener('click',suppress,true),0)
     }
     window.addEventListener('pointermove',move);window.addEventListener('pointerup',finish);window.addEventListener('pointercancel',finish);origin.addEventListener('lostpointercapture',finish);
   });
 };
 collectCard=async id=>{
   if(!lastDrag||lastDrag.id!==id)return;
   const {asset}=lastDrag;lastDrag=null;
   await collectAsset(asset);
 };
 async function collectAsset(asset){
   const params=new URLSearchParams({key:asset.key,[asset.skin?'catalog':'feed']:asset.feed});
   const href=(asset.skin?'/api/skins/original?':'/api/discover/download?')+params;
   if(pending.has(href))return;
   pending.set(href,true);
   try{
     const saved=savedCards.get(href);
     if(saved){const request=crypto.randomUUID(),reply=await requestReceipt({type:'check-shelf',request,key:saved});if(reply.error)throw Error(reply.error);if(reply.exists)return;savedCards.delete(href)}
     const file=await readDownload(href,asset.name,'',asset.skin||asset.kind==='image'),request=crypto.randomUUID();
     const result=await requestReceipt({type:'collect',request,file});
     if(result.error)throw Error(result.error);if(result.key)savedCards.set(href,result.key);
   }catch(e){port.postMessage({type:'transfer-error',message:e.message})}finally{pending.delete(href)}
 }
   async function readDownload(href,title,download,image=false){
     let r,blob;
     for(let attempt=0;attempt<2;attempt++){
       try{
         r=await fetch(href,image?{signal:AbortSignal.timeout(30000),cache:attempt?'reload':'default'}:{});
         if(!r.ok){
           const message=(await r.json().catch(()=>null))?.error;
           throw Error(message&&/[\u4e00-\u9fff]/.test(message)?String(message).slice(0,180):'下载失败，请稍后重试或查看原始发布页。');
         }
         blob=await r.blob();break;
       }catch(e){
         // A connection can drop after the upstream sent headers. Only repeat
         // small, public card images, never single-use references or HTTP errors.
         if(!['TypeError','NetworkError','TimeoutError'].includes(e.name))throw e;
         if(!image||attempt)throw Error('素材下载中断，请检查网络后重试。');
       }
     }
     if(!blob.size||/html|json/.test(blob.type))throw Error('来源没有返回媒体文件。');
     const header=r.headers.get('content-disposition')||'',encoded=header.match(/filename\*=UTF-8''([^;]+)/i)?.[1],plain=header.match(/filename="([^"]+)"/i)?.[1];
     let decoded='';
     try{if(encoded)decoded=decodeURIComponent(encoded)}catch{}
     let name=(download||title||decoded||plain||'素材').trim();
     const ext=suffixes[blob.type.split(';')[0]]||/\.(mp4|mov|m4v|mkv|webm|jpe?g|png|webp|wav|mp3|aac|m4a|ogg|flac)$/i.exec(decoded||plain||'')?.[1];
     if(!/\.(mp4|mov|m4v|mkv|webm|jpe?g|png|webp|wav|mp3|aac|m4a|ogg|flac)$/i.test(name)&&ext)name+='.'+ext;
     return new File([blob],name,{type:blob.type});
   }
 function decorate(a){
   const existing=decorated.get(a);
   if(!a.matches(downloadSelector)){if(existing)existing.hidden=true;return}
   if(existing?.isConnected){existing.hidden=a.hidden;return}
   const group=document.createElement('span');group.className='suite-destinations';group.hidden=a.hidden;
   const primary=document.createElement('button');primary.type='button';primary.className='suite-send';primary.textContent='送到素材架';
   const dest=document.createElement('select');dest.className='suite-send';dest.setAttribute('aria-label','其他发送位置');
   for(const [v,n] of [['','其他位置…'],['creator','创作台'],['bin','剪辑素材栏'],['auto','当前时间线']]){
     if(!limited||v!=='creator')dest.add(new Option(n,v));
   }
   const status=document.createElement('output');status.setAttribute('role','status');
   a.textContent=a.dataset.watermarked==='yes'?'保存带水印文件':'保存到电脑';a.after(group);group.append(primary,dest,status);decorated.set(a,group);
   let cacheURL='',prepared;
   function material(){
     const href=a.href,title=a.closest('#linkDialog')?document.querySelector('#linkTitle')?.textContent:document.querySelector(a.id==='refFile'?'#refTaskTitle':'#refTitle')?.textContent;
     if(a.id!=='refFile')return window.DouyinQuality?.material?.(a)??readDownload(href,title,a.download);
     if(cacheURL!==href||!prepared){cacheURL=href;prepared=readDownload(href,title,a.download).catch(error=>{if(cacheURL===href)prepared=null;throw error})}
     return prepared;
   }
   async function send(to){
     if(primary.disabled||dest.disabled)return;
     if(!port){status.textContent='正在连接剪辑台，请稍后再试。';return}
     primary.disabled=dest.disabled=true;status.textContent='正在读取素材…';
     const href=a.href;
     try{const file=await material(),request=crypto.randomUUID();
       if(a.href!==href||!a.isConnected||a.hidden)throw Error('素材已切换，本次未发送。');
       const result=await requestReceipt({type:'collect',request,file,to});
       if(a.href!==href)return;
       if(result.error)throw Error(result.error);status.textContent=to?'已发送':'已加入素材架';
     }catch(e){if(a.href===href)status.textContent=e.message}finally{primary.disabled=dest.disabled=false}
   }
   primary.onclick=()=>send('');dest.onchange=()=>{const to=dest.value;dest.value='';if(to)send(to)};
   // Prepared clips are single-use on the local service. Reuse the downloaded file for a subsequent Save.
   a.addEventListener('click',async e=>{if(a.id!=='refFile')return;e.preventDefault();e.stopImmediatePropagation();
     try{const file=await material(),link=document.createElement('a'),url=URL.createObjectURL(file);link.href=url;link.download=file.name;link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);status.textContent='已交给浏览器保存，可按 Ctrl + J 查看位置。'}catch(error){status.textContent=error.message}
   },true);
 }
 function scan(n){if(n.nodeType!==1)return;if(n.matches(downloadSelector))decorate(n);n.querySelectorAll(downloadSelector).forEach(decorate)}
 new MutationObserver(records=>{for(const r of records){if(r.type==='attributes'){if(r.target.tagName==='A')decorate(r.target)}else for(const n of r.addedNodes)scan(n)}}).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['href','hidden']});scan(document.body);
}
// @other-desks
let writerVoice;
if(suitePage==='writer'){
 const install=()=>{writerVoice=installWriterVoice(async message=>{
   if(!port)return {error:'剪辑台连接中，请稍后再试。'};
   return requestReceipt({...message,request:crypto.randomUUID()});
 })};
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install,{once:true});
 else install();
}
if(suitePage==='creator'){
 const extra=/\.(avi|ts|mts|m2ts|flv|mpg|mpeg|wmv|mxf|vob|3gp|3g2|ogv|gif|aif|aiff|opus|wma|amr|ac3|oga|bmp|tif|tiff|avif|heic|heif)$/i;
 async function adapt(e,files,replay){
   if(!files.some(f=>extra.test(f.name)))return;
   e.preventDefault();e.stopImmediatePropagation();const out=new DataTransfer();
   try{if(!port)throw Error('创作台尚未连接。');
     for(const f of files){if(!extra.test(f.name)){out.items.add(f);continue}
       const request=crypto.randomUUID(),r=await requestReceipt({type:'convert-file',request,file:f});
       if(r.error)throw Error(r.error);out.items.add(r.file);
     }replay(out)
   }catch(err){if(typeof toast==='function')toast(err.message);else alert(err.message)}
 }
 window.addEventListener('click',e=>{const f=e.target;if(f.matches?.('input[type=file]')&&/image|video|audio|\.mp4/.test(f.accept)&&!f.accept.includes('.mxf'))f.accept+=',.avi,.ts,.mts,.m2ts,.flv,.mpg,.mpeg,.wmv,.mxf,.vob,.3gp,.ogv,.gif,.bmp,.tif,.tiff,.avif,.heic,.aiff,.opus,.wma'},true);
 window.addEventListener('change',e=>{const f=e.target;if(f.matches?.('input[type=file]')&&f.files.length)adapt(e,[...f.files],dt=>{f.files=dt.files;f.dispatchEvent(new Event('change',{bubbles:true}))})},true);
 window.addEventListener('drop',e=>{if(e.dataTransfer?.files.length){const target=e.target;adapt(e,[...e.dataTransfer.files],dt=>target.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}))) }},true);
 const shareExport=a=>{if(a.dataset.shelfExport)return;a.dataset.shelfExport='1';const b=document.createElement('button');b.className='suite-send';b.textContent='收进共享素材架';a.after(b);b.onclick=async()=>{b.disabled=true;try{const r=await fetch(a.href);if(!r.ok)throw Error('读取成片失败');port.postMessage({type:'collect',file:new File([await r.blob()],(a.download||'创作台成片').replace(/\.mp4$/i,'')+'.mp4',{type:'video/mp4'})})}catch(e){b.textContent=e.message}finally{b.disabled=false}}};
 const selector='a[href^="/api/result/"][href*="download"]';
 new MutationObserver(records=>{for(const rec of records)for(const n of rec.addedNodes)if(n.nodeType===1){if(n.matches(selector))shareExport(n);n.querySelectorAll(selector).forEach(shareExport)}}).observe(document.body,{childList:true,subtree:true});
 document.querySelectorAll(selector).forEach(shareExport);
 const type='application/x-langye-shelf';
 for(const event of ['dragover','drop'])document.addEventListener(event,e=>{
   if(!e.dataTransfer.types.includes(type)&&!e.dataTransfer.types.includes('application/x-langye-work'))return;
   e.preventDefault();e.stopImmediatePropagation();
   const mode=page==='highlights'?(e.target.closest('#highReferenceDesk')?'highlightRef':'highlights'):
     e.target.closest('#fdSource,#sourceButton,#studioQuick')?'creator':'reference';
   if(event==='drop')port?.postMessage({type:'shelf-drop',mode,key:e.dataTransfer.getData(type),work:JSON.parse(e.dataTransfer.getData('application/x-langye-work')||'null')})
 },true);
}
// @end-desks
parent.postMessage({type:'suite-child-ready'},from.origin);
const reduced=matchMedia('(prefers-reduced-motion: reduce)');let raf=0;
document.addEventListener('pointermove',e=>{const el=e.target.closest('.mast,.pagehead,.brand');if(!el||raf||reduced.matches||document.documentElement.dataset.suiteMotion==='still')return;const x=e.clientX-el.getBoundingClientRect().left;raf=requestAnimationFrame(()=>{el.style.setProperty('--shine-x',x+'px');raf=0})},{passive:true});
})();

// The writer allows self-hosted images only. These static decorative paths are
// independent of project content and never become event or keyboard targets.
(() => {
  if (document.documentElement.dataset.suitePage !== 'writer') return;
  function decorate() {
    const marks = [
      [':is(.logo,[data-desk-pane=compose])', '<path d="m3.1 20.9 1.15-5.06 12.2-12.2q1.56-1.56 3.1 0l.9.9q1.55 1.55 0 3.1L8.26 19.83ZM14.5 5.65l3.85 3.85M12.5 21H21"/>'],
      ['[data-desk-pane=paper]', '<path d="M5.1 4.6q0-2 2-2H14l5.3 5.3v11.4q0 2-2 2H7q-2 0-2-2Zm8.5-1.8V8h5.3m-10 4.1h6.5m-6.5 4.3h5.2"/>'],
      ['[data-desk-pane=history]', '<path d="M3.4 10a8.8 8.8 0 1 1 1.85 7.9M2.8 4.3v6.3h6.1M12 7.4v5l3.2 1.9"/>'],
      ['.voice-box h3', '<path stroke-width="2.1" d="M3.1 10v4m4.5-8v12m4.5-15v18m4.5-14v10m4.5-7v4"/>'],
      ['.case-box h3', '<rect x="3" y="4" width="4.1" height="16" rx="1.1"/><rect x="8.6" y="4" width="4.1" height="16" rx="1.1"/><path d="m14.4 5 3.8-1 3.6 15-3.8 1Z"/>'],
      ['#writeBtn', '<path d="M11 2c0 6 3 9 9 9-6 0-9 3-9 10 0-7-3-10-9-10 6 0 9-3 9-9Z M19 2v5m-2.5-2.5h5"/>'],
      ['#roomName', '<path d="M3 7h3m5 0h10M3 17h11m5 0h2"/><circle cx="8.5" cy="7" r="2.5"/><circle cx="16.5" cy="17" r="2.5"/>'],
      ['#newShelf', '<path d="M19 19H4.4q-2 0-2-2V5.9q0-2 2-2h4.3l2.5 2.8h8q2 0 2 2v8.4q0 1.9-2.2 1.9ZM9.2 12.9h5.6m-2.8-2.8v5.6"/>']
    ];
    for (const [selector, drawing] of marks) {
      for (const node of document.querySelectorAll(selector)) {
        if (node.querySelector('.prism-pen')) continue;
        node.insertAdjacentHTML('afterbegin',
          '<svg xmlns="http://www.w3.org/2000/svg" class="prism-pen" aria-hidden="true" focusable="false" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" fill="none">' +
          drawing + '</svg>');
      }
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', decorate, {once:true});
  else decorate();
})();

// Only included in the platform student components.
(()=>{
 const area=document.documentElement.dataset.suitePage;
 if(!['writer','creator'].includes(area))return;
 let approved='',prompting=false;
 // Labels only. A quote is still selected and confirmed by its own revision.
 function modelName(q){
   if(q.alias==='GPT-6.3 Astra'||q.alias==='朗叶帧动效模型标准版')return '朗叶帧动效模型标准版';
   if(q.alias==='Claude Opus 5.6'||q.alias==='朗叶帧动效模型专业版')return '朗叶帧动效模型专业版';
   return '朗夜帧 AI';
 }
 function describe(q){
   if(q.balanceBilling)return '新任务可用 '+q.available+' 分 · 思考强度 '+q.effort+' · 按量结算';
   return '可用 '+q.available+' 分 · 思考强度 '+q.effort+' · '+(q.billing==='ratio'?'每单最多 ':'每单 ')+q.cap+' 分';
 }
 async function get(issue=false){
   if(!window.suiteDeskOffer)throw Error('请从剪辑台打开这里。');
   const result=await window.suiteDeskOffer(issue);
   if(!result?.offer)throw Error(result?.note||'剪辑台还在连接，请稍后再试。');
   return result.offer;
 }
 function ask(q,daily){
   return new Promise(resolve=>{
     const dialog=document.createElement('dialog');
     dialog.className='ly-desk-points';
     dialog.setAttribute('aria-label','平台积分确认');
     dialog.style.setProperty('height','fit-content','important');
     dialog.style.setProperty('min-height','0','important');
     Object.assign(dialog.style,{width:'min(400px, calc(100vw - 32px))',maxHeight:'90vh',padding:'22px',
       background:'#191c22',color:'#f1f3f7',border:'1px solid #414754',borderRadius:'18px',boxShadow:'0 20px 70px #0008',margin:'auto',textAlign:'left'});
     const add=(tag,text,css)=>{
       const el=document.createElement(tag);el.textContent=text;el.style.cssText=css;dialog.append(el);return el;
     };
     add('h2',daily?'确认启用每日任务':'使用平台积分','font-size:18px;margin:0 0 16px;color:inherit;font-weight:650');
     add('div',modelName(q),'font-size:16px;line-height:1.6;font-weight:600');
     add('p',describe(q),'font-size:14px;color:#b8c9ef;margin:6px 0 14px');
     const action=daily?'每日按设定的时间提交一次，关闭定时任务后停止。':area==='writer'?'写稿、改稿和分析会将本轮要求、所选参考与关键帧发给平台。':'创作和返修会将制作要求、所选素材说明与关键帧发给平台。';
     const usage=q.chargeOnUsage?'按实际用量扣分，取消或未完成也会结算已用部分。':q.payAfter?'完成后按实际用量结算。':'提交后按平台报价冻结积分，结束时结算。';
     add('p',action+usage+(daily?'':'仅浏览、保存和整理素材不扣分。'),'font-size:14px;line-height:1.7;color:#c5cad3;margin:0');
     const bar=add('div','','display:flex;justify-content:flex-end;gap:10px;margin-top:20px');
     for(const [label,ok] of [['取消',false],[daily?'确认启用':'确认并继续',true]]){
       const button=document.createElement('button');button.type='button';button.textContent=label;
       button.style.cssText='font:inherit;font-size:14px;min-height:36px;border-radius:10px;padding:8px 16px;border:1px solid #434b5b;'+(ok?'background:#dce5f7;color:#171b24;':'background:transparent;color:#f0f3fa;');
       button.onclick=()=>dialog.close(ok?'yes':'no');bar.append(button);
     }
     dialog.onclose=()=>{dialog.remove();resolve(dialog.returnValue==='yes')};
     document.body.append(dialog);dialog.showModal();
   });
 }
 window.suitePoints={
   describe,modelName,read:()=>get(),
   async confirm(label,daily=false){
     if(prompting)throw Error('请先完成上一次积分确认。');
     prompting=true;
     try{
       const q=await get(true);
       if(daily||approved!==q.revision){
         if(!await ask(q,daily))throw Error('已取消，未发送给平台。');
         const current=await get(true);
         if(current.revision!==q.revision)throw Error('工程或平台设置已变更，请重新提交。');
         if(!daily)approved=q.revision;
         return current;
       }
       return q;
     }finally{prompting=false}
   }
 };
})();
