'use strict';
window.aePolish=(()=>{
 const call=body=>studioChat.post('/api/ae-polish',body);
 const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e};
 const button=(text,fn,cls)=>{const b=el('button',text,cls);b.type='button';b.onclick=fn;return b};
 const clone=v=>structuredClone(v);
 const range=(n,a,b)=>Math.min(b,Math.max(a,n));
 const keyFor=s=>'langye.ae.v1.'+s.key+'.'+s.modified;
 const fixed=t=>Number(t).toFixed(3);
 let nextSource='',cleanup=()=>{};
 function offer(job){
   const area=document.querySelector('#modalBody .resultsheet');
   if(!area||area.querySelector('.ae-offer'))return;
   const b=button('AE 点缀',()=>{nextSource='creator-'+job.id;close();location.hash='ae'},'small ae-offer');
   (area.querySelector('.formfooter,.refinfo')||area).append(b)
 }
 const html='<header class="ap-head"><h1>AE 点缀</h1><div class="ap-switch" id="apMode"><button type="button">AI 自动点缀</button><button type="button">我自己选</button></div></header>'+
 '<div class="ap-layout"><section class="ap-main"><div class="ap-source"><select aria-label="选择成片" id="apSource"></select><button id="apEditor" type="button">从剪辑台选</button><button id="apChoose">导入本地成片</button><input type="file" id="apFile" hidden accept="video/*,.mov,.mp4,.mkv,.webm"></div>'+
 '<div class="ap-player"><div id="apCanvas"><video class="viewer" id="apMovie" playsinline preload="metadata"></video><div id="apOverlay"></div></div><p id="apBlank">选择或拖入已剪好的成片</p></div>'+
 '<div class="ap-transport"><button id="apPlay">播放</button><input type="range" aria-label="原片进度" min="0" step="any" value="0" id="apSeek"><output id="apClock">0.000 s</output><button id="apLoop" title="循环播放当前选段">循环选段</button></div>'+
 '<div id="apRange" hidden><div class="ap-scope"><b>点缀范围</b><button id="apAll">整片</button><button id="apFirst">前 10 秒</button><input type="number" id="apStart" step="0.001" min="0" aria-label="范围开始秒">至<input type="number" id="apEnd" step="0.001" min="0" aria-label="范围结束秒"><small id="apSpan"></small></div>'+
 '<div id="apRail"><div id="apCut" title="拖动整个选段"></div><button role="slider" aria-label="拖动范围开始" id="apStartHandle"></button><button role="slider" aria-label="拖动范围结束" id="apEndHandle"></button></div></div>'+
 '<details id="apPrecision" hidden><summary id="apPrecisionLabel">精细标记（选填）</summary><div id="apManual"><button id="apUseRange">用选段设置当前效果</button><div id="apTimes"></div><div id="apTools" class="ap-line"></div>'+
 '<div class="ap-line"><label for="apStrength">强度</label><input id="apStrength" type="range" min="1" max="150" value="80"><output id="apPower">80%</output><button id="apClear">清除当前框</button></div>'+
 '<div id="apEdit" class="ap-line"></div></div></details>'+
 '<div id="apTimeline"><div class="ap-line ap-tl-head"><h2>点缀时间线</h2><span id="apTotal"></span></div><div id="apTrack"></div><div id="apList"></div></div>'+
 '<div id="apPool" hidden><button type="button" id="apOnly" aria-pressed="false">★ 只用收藏</button><small id="apPoolInfo"></small></div>'+
 '<textarea id="apNote" maxlength="1500" aria-label="给 朗夜帧 AI 的说明" placeholder="补充要求（选填），例如只在角色身后闪过，避开脸和字幕"></textarea></section>'+
 '<aside class="ap-library"><div class="ap-lib-title"><h2>效果库</h2><button type="button" id="apFavorites" aria-pressed="false">☆ 收藏</button><button type="button" id="apAgent"><span>拖给 Agent</span></button></div><div id="apEdition" class="ap-switch"><button>AE 原生基础版</button><button>AE 精品插件点缀版</button></div>'+
 '<div class="ap-search"><input type="search" id="apQuery" aria-label="搜索效果" placeholder="编号、名称或插件"><select id="apFamily" aria-label="分类"></select></div>'+
 '<p id="apTips"></p><div id="apCards"></div><div id="apDetail"></div></aside></div>'+
 '<footer class="ap-footer"><div><div id="apStatus" role="status"></div><small id="apEnv"></small></div><button id="apExport">导出任务 JSON</button><button id="apCopy">复制指令</button><button id="apSend">发送给 朗夜帧 AI</button></footer>';
 async function mount(){
   cleanup();
   const host=document.querySelector('#workspace .ae-window');if(!host)return;
   const link=host.querySelector('a');
   host.className='ap-window';host.innerHTML=html;
   if(link)host.querySelector('header').append(link);
   window.creatorModels.ae(host);
   const q=id=>host.querySelector('#ap'+id);
   const video=q('Movie'),overlay=q('Overlay'),canvas=q('Canvas'),seek=q('Seek'),select=q('Source');
   host.querySelector('.ap-player').before(q('Range'));
   const say=msg=>q('Status').textContent=msg;
   let bank,source,meta,draft,tool='box',drawing=null,edit=-1,editingId='',loop=false,busy=false,tick=0,focus='',serial=0;
   const dispose=()=>{stopHover();cancelAnimationFrame(tick);video.pause();video.removeAttribute('src');video.load();observer.disconnect()};
   const observer=new MutationObserver(()=>{if(!host.isConnected)dispose()});
   observer.observe(document.getElementById('workspace'),{childList:true});
   cleanup=dispose;
   function save(){
     if(!source||!draft)return;
     try{localStorage.setItem(keyFor(source),JSON.stringify(draft));localStorage.setItem('langye.ae.last',source.key)}
     catch{say('当前浏览器未能保存草稿，可导出任务。')}
   }
   const run=fn=>async(...args)=>{try{await fn(...args)}catch(error){say(error.message||'操作失败，请重试。')}};
   const fresh=()=>({in:null,peak:null,out:null,box:null,endBox:null,strength:.8,protect:[],shape:'oval',attach:'guide',tilt:0,feather:.8,angle:0,sweep:360});
   const prefs=()=>({mode:'auto',edition:'native',note:'',events:[],current:fresh()});
   const rowFor=id=>Object.values(bank.effects).flat().find(r=>r.id===id);
   if(window.self!==window.top)host.classList.add('ap-embedded');
   function selectGroup(node,i){[...node.children].forEach((b,j)=>b.setAttribute('aria-pressed',String(i===j)))}
   const precise=()=>draft.mode==='manual'&&q('Precision').open;
   let savedView=false,savingStar=false;
   const restricted=()=>draft.mode==='auto'&&draft.favoritesOnly===true;
   const gallery=()=>savedView?bank.favorites.map(rowFor).filter(Boolean):bank.effects[draft.edition];
   function syncStars(){
     const ids=bank.favorites,n=ids.length;
     q('Favorites').textContent='★ 收藏 '+n;
     q('Favorites').title='只看两版收藏，不改变自动点缀范围';
     q('Favorites').setAttribute('aria-pressed',String(savedView));
     q('Only').setAttribute('aria-pressed',String(restricted()));
     q('PoolInfo').textContent=restricted()?(n?'两版收藏共 '+n+' 个':'先点卡片右上角的 ☆'):'当前用'+(draft.edition==='pro'?'插件版':'原生版');
     for(const b of host.querySelectorAll('.ap-star')){
       const id=b.dataset.id,on=ids.includes(id);
       b.textContent=(on?'★':'☆')+(b.closest('dialog')?(on?' 已收藏':' 收藏'):'');
       b.title=(on?'取消收藏 ':'收藏 ')+id;
       b.setAttribute('aria-label',b.title);b.setAttribute('aria-pressed',String(on));
       b.disabled=savingStar
     }
   }
   function star(id){
     const b=button('',run(async()=>{
       if(savingStar)return;
       savingStar=true;syncStars();
       try{
         const res=await call({action:'favorite',effectId:id,saved:!bank.favorites.includes(id)});
         bank.favorites=res.favorites;
         if(savedView)showGallery(true,true)
       }catch(e){toast(e.message||'收藏没有保存，请重试。')}
       finally{savingStar=false;syncStars()}
     }),'ap-star');
     b.dataset.id=id;return b
   }
   q('Favorites').onclick=()=>showGallery(!savedView);
   q('Only').onclick=()=>{
     draft.favoritesOnly=!restricted();save();
     showGallery(draft.favoritesOnly&&bank.favorites.length>0)
   };
   function modeLayout(){
     const manual=draft.mode==='manual',exact=precise();
     q('Pool').hidden=manual;syncStars();
     host.classList.toggle('ap-quick',manual&&!exact);
     host.classList.toggle('ap-exact',exact);
     q('Precision').hidden=!manual;
     q('Manual').hidden=!exact;
     q('Timeline').hidden=manual&&!exact||(!manual&&!draft.events.length);
     q('Note').hidden=manual&&!exact;
     host.querySelector('.ap-footer').hidden=manual&&!exact;
     overlay.style.pointerEvents=exact&&source?'auto':'none';video.controls=!exact;
     q('Loop').hidden=!source;cycle(false);paintBoxes();instructions();
     q('PrecisionLabel').textContent='精细标记（选填）'+(draft.events.length?' · '+draft.events.length+' 条':'');
     for(const b of q('Cards').querySelectorAll('.ap-add'))b.hidden=!exact;
   }
   function changeMode(i){
     draft.mode=i?'manual':'auto';selectGroup(q('Mode'),i);
     if(!i)q('Precision').open=false;
     modeLayout();save();paintList()
   }
   q('Precision').ontoggle=()=>{if(draft&&bank)modeLayout()};
   function instructions(){
     q('Tips').textContent=precise()?'悬停看变化，点击对照。标好位置后点「加入」。':
       window.suiteAECase?'悬停看变化，点击对照。拖给右上角 Agent，告诉它加在哪里。':'悬停看变化，点击对照。';
   }
   const agent=q('Agent');
   agent.hidden=!window.suiteOpenAEAgent;
   agent.onclick=run(async()=>{
     const res=await window.suiteOpenAEAgent();
     if(res?.note)toast(res.note)
   });
   function addEffect(r){
     if(!precise())return;
     if(edit>=0){editingId=r.id;paintTools();paintBoxes();say('已选择新效果，请保存修改。');return}
     commit(r.id)
   }
   async function toAgent(r){
     stopHover();video.pause();const text=reference(r);
     if(!window.suiteAECase){await copy(text);toast('已复制效果引用，粘贴到 Agent 后说明位置。');return}
     const result=await window.suiteAECase(r.id,text,false);
     toast(result.note||result.error||'请核对 Agent 草稿。')
   }
   let hover=null;
   function stopHover(){
     if(!hover)return;
     const v=hover;hover=null;
     v.pause();v.removeAttribute('src');v.load();v.remove()
   }
   function hoverCard(card,cover,r){
     if(!r.ready)return;
     const play=()=>{
       if(!host.isConnected||document.hidden||cover.contains(hover))return;
       stopHover();
       const v=hover=el('video');v.muted=true;v.playsInline=true;
       v.draggable=false;v.setAttribute('aria-hidden','true');
       const {start,end,zoom=1,x=.5,y=.5}=r.example||{};
       v.playbackRate=.6;v.loop=true;
       v.style.transform='scale('+zoom+')';v.style.transformOrigin=originFor(x,y,zoom);
       v.onloadedmetadata=()=>{
         if(hover!==v)return;
         const fps=r.example?.fps||1,lo=Math.max(0,(start||0)/fps-.08),hi=Math.min(v.duration,(end||Infinity)/fps+.08);
         v.currentTime=lo;
         v.ontimeupdate=()=>{if(v.currentTime>=hi-.015)v.currentTime=lo};
         v.onseeked=()=>v.classList.add('playing');
         v.play().catch(()=>{if(hover===v)stopHover()})
       };
       cover.prepend(v);v.src=r.after
     };
     const leave=()=>{if(hover&&cover.contains(hover))stopHover()};
     card.onpointerenter=e=>{if(e.pointerType!=='touch'&&!e.buttons)play()};
     card.onpointerleave=leave;card.onblur=leave;
     card.onfocus=()=>{if(card.matches(':focus-visible'))play()};
   }
   function setEdition(idx){
     draft.edition=idx?'pro':'native';save();showGallery(false)
   }
   function showGallery(saved,keep=false){
     savedView=saved;
     selectGroup(q('Edition'),saved?-1:Number(draft.edition==='pro'));
     if(!keep){q('Query').value='';q('Cards').scrollTop=0}
     focus='';q('Detail').replaceChildren();
     const rows=gallery(),opts=q('Family'),family=opts.value;opts.replaceChildren(new Option('全部 '+rows.length,''));
     for(const f of new Set(rows.map(r=>r.family)))opts.add(new Option(f,f));
     if(keep&&rows.some(r=>r.family===family))opts.value=family;
     paintCards()
   }

   function bounds(){
     const c=draft.current;
     return precise()&&c.in!=null&&c.out>c.in&&c.in>=draft.range.start&&c.out<=draft.range.end?{start:c.in,end:c.out}:draft.range
   }
   function setRange(a,b,where='both'){
     if(!meta)return;
     const duration=meta.duration,step=1/meta.fps,minimum=Math.min(duration,3*step);
     const snap=t=>t>=duration?duration:Number((Math.round(t*meta.fps)*step).toFixed(6));
     a=range(where==='both'?a:snap(a),0,duration-minimum);b=range(where==='both'?b:snap(b),minimum,duration);
     if(b-a<minimum){if(where==='start')a=Math.max(0,b-minimum);else b=Math.min(duration,a+minimum)}
     const c=draft.current,prior=draft.range;
     draft.range={start:a,end:b};
     if(edit<0&&!c.id&&(c.in==null||c.out==null||Math.abs(c.in-prior.start)<.001&&Math.abs(c.out-prior.end)<.001)){
       Object.assign(c,{in:a,out:b,peak:snap((a+b)/2)});fields()
     }
     cycle(false);video.pause();video.currentTime=where==='end'?Math.max(a,b-step):a;
     renderRange();save()
   }
   function renderRange(){
     q('Range').hidden=!meta;if(!meta)return;
     const {start,end}=draft.range,d=meta.duration;
     q('Cut').style.left=(100*start/d)+'%';q('Cut').style.width=(100*(end-start)/d)+'%';
     for(const [id,val] of [['Start',start],['End',end]]){
       const h=q(id+'Handle');h.style.left=(100*val/d)+'%';
       h.setAttribute('aria-valuemin','0');h.setAttribute('aria-valuemax',d);h.setAttribute('aria-valuenow',val);
       q(id).max=d;q(id).value=fixed(val)
     }
     q('Span').textContent='共 '+(end-start).toFixed(2)+' 秒';
     q('All').setAttribute('aria-pressed',String(start===0&&end===d));
     q('First').setAttribute('aria-pressed',String(start===0&&Math.abs(end-10)<.001&&d>10));
     q('First').hidden=d<=10;
   }
   q('All').onclick=()=>setRange(0,meta.duration);
   q('First').onclick=()=>setRange(0,Math.min(10,meta.duration));
   q('UseRange').onclick=()=>{
     const {start,end}=draft.range;
     Object.assign(draft.current,{in:start,peak:Math.round((start+end)*meta.fps/2)/meta.fps,out:end});
     fields();save();say('当前效果已采用所选时间。可再调整峰值。')
   };
   for(const k of ['start','end','move']){
     const id=k==='start'?'Start':'End';
     const target=k==='move'?q('Cut'):q(id+'Handle');
     function adjust(t){
       const s=draft.range;
       if(k==='start')setRange(t,s.end,k);else setRange(s.start,t,k)
     }
     if(k!=='move'){
       target.onkeydown=ev=>{
         if(!['ArrowLeft','ArrowRight'].includes(ev.key))return;
         ev.preventDefault();adjust(draft.range[k]+(ev.key==='ArrowRight'?1:-1)/meta.fps)
       };
       q(id).onchange=ev=>{if(Number.isFinite(ev.target.valueAsNumber))adjust(ev.target.valueAsNumber);else renderRange()};
     }
     target.onpointerdown=ev=>{
       if(!meta||ev.button!==0)return;ev.preventDefault();
       target.setPointerCapture(ev.pointerId);
       const x=ev.clientX,d=draft.range,w=q('Rail').getBoundingClientRect().width;
       target.onpointermove=e=>{
         const dt=(e.clientX-x)*meta.duration/w;
         if(k==='move'){
           const shift=range(dt,-d.start,meta.duration-d.end);
           setRange(d.start+shift,d.end+shift,k)
         }else adjust(d[k]+dt)
       };
       target.onlostpointercapture=()=>{target.onpointermove=null}
     }
   }

   function cycle(on){
     loop=on;q('Loop').setAttribute('aria-pressed',String(on));
     if(on){video.currentTime=bounds().start;video.play().catch(e=>{cycle(false);say(e.message)})}
   }
   function clock(){
     const now=video.currentTime||0;seek.value=now;q('Clock').textContent=fixed(now)+' / '+fixed(meta?.duration||0)+' s';
     if(loop&&now>=bounds().end){video.currentTime=bounds().start}
     if(!drawing)paintBoxes()
   }
   function animate(){clock();if(!video.paused)tick=requestAnimationFrame(animate)}
   video.onplay=()=>{q('Play').textContent='暂停';cancelAnimationFrame(tick);animate()};
   video.onpause=()=>{q('Play').textContent='播放';cancelAnimationFrame(tick);clock()};
   video.onended=()=>{if(loop)cycle(true)};
   video.onseeked=clock;
   video.onerror=()=>{if(video.hasAttribute('src'))say('浏览器不能打开这条视频，请换用可播放的 MP4 或 MOV。')};
   q('Play').onclick=run(async()=>{if(video.paused)await video.play();else video.pause()});
   seek.oninput=()=>{cycle(false);video.currentTime=Number(seek.value);clock()};
   q('Loop').onclick=()=>{if(meta)cycle(!loop)};
   function drawRect(box,cls,idx=-1){
     if(!box)return;const node=el('i',undefined,cls);
     Object.assign(node.style,{left:box[0]*100+'%',top:box[1]*100+'%',width:(box[2]-box[0])*100+'%',height:(box[3]-box[1])*100+'%'});
     if(cls==='ap-'+tool&&!drawing){
       node.classList.add('is-active');node.dataset.region=idx;
       const grip=el('span');grip.title='拖动调整大小';node.append(grip)
     }
     if(cls!=='ap-protect'&&rowFor(editingId||focus)?.requiresOrbit)node.classList.add('is-orbit');
     overlay.append(node)
   }
   function paintBoxes(){
     overlay.replaceChildren();if(!draft||!precise())return;
     const c=draft.current;
     if(c.box&&c.endBox&&c.out>c.in&&!video.paused){
       const k=range((video.currentTime-c.in)/(c.out-c.in),0,1);
       drawRect(c.box.map((a,i)=>a+(c.endBox[i]-a)*k),'ap-box')
     }else{drawRect(c.box,'ap-box');drawRect(c.endBox,'ap-endBox')}
     c.protect.forEach((box,n)=>drawRect(box,'ap-protect',n));
     if(drawing)drawRect(drawing.box,'ap-'+tool)
   }
   function position(ev){
     const b=overlay.getBoundingClientRect();
     return [range((ev.clientX-b.left)/b.width,0,1),range((ev.clientY-b.top)/b.height,0,1)]
   }
   overlay.onpointerdown=e=>{
     if(!meta||!e.isPrimary||e.button!==0)return;
     e.preventDefault();cycle(false);video.pause();overlay.setPointerCapture(e.pointerId);
     const active=e.target.closest('i.is-active'),index=active?Number(active.dataset.region):-1;
     const prior=active&&(tool==='protect'?draft.current.protect[index]:draft.current[tool]);
     drawing={start:position(e),id:e.pointerId,prior,index,resize:e.target.tagName==='SPAN'};
   };
   overlay.onpointermove=e=>{
     if(!drawing||drawing.id!==e.pointerId)return;
     const [x,y]=position(e),[a,b]=drawing.start;
     if(drawing.prior){
       const [l,t,r,bottom]=drawing.prior;
       const dx=range(x-a,-l,1-r),dy=range(y-b,-t,1-bottom);
       drawing.box=drawing.resize?[l,t,range(x,l+.006,1),range(y,t+.006,1)]:[l+dx,t+dy,r+dx,bottom+dy].map(v=>+v.toFixed(6));
       paintBoxes();return
     }
     drawing.box=[Math.min(a,x),Math.min(b,y),Math.max(a,x),Math.max(b,y)].map(v=>+v.toFixed(6));paintBoxes()
   };
   overlay.onpointerup=e=>{
     if(!drawing||drawing.id!==e.pointerId)return;
     overlay.onpointermove(e);const box=drawing.box,idx=drawing.index;drawing=null;
     if(box[2]-box[0]>.005&&box[3]-box[1]>.005){
       if(tool==='protect'&&idx>=0)draft.current.protect[idx]=box;
       else if(tool==='protect'){if(draft.current.protect.length<32)draft.current.protect.push(box);else say('最多添加 32 个保护区。')}
       else draft.current[tool]=box;
       save();paintTools()
     }else say('请在视频内按住拖出一个矩形。');
     paintBoxes()
   };
   overlay.onpointercancel=()=>{drawing=null;paintBoxes()};
   const fine=el('details',undefined,'ap-fine');
   fine.append(el('summary','轨迹与蒙版'));
   const settings=el('div',undefined,'ap-line');fine.append(settings);q('Edit').before(fine);
   function paintTools(){
     settings.replaceChildren();
     const attrs=[
       ['attach','跟随',[['guide','自定路径'],['edge','吸附亮边'],['flow','跟随特征']]],
       ['shape','形状',[['oval','椭圆'],['band','条带'],['outside','中心保护'],['frame','整幅']]],
       ['tilt','倾斜角',null,-360,360],['feather','羽化',null,0,1.5],
       ['angle','轨道起角',null,-360,360],['sweep','扫过角度',null,-720,720]];
     for(const [key,name,choices,low,high] of attrs){
       const label=el('label',name),field=el(choices?'select':'input');
       if(choices)for(const [v,s] of choices)field.add(new Option(s,v));
       else{field.type='number';field.min=low;field.max=high;field.step=key==='feather'?.05:1}
       field.value=draft.current[key]??fresh()[key];
       field.onchange=()=>{draft.current[key]=choices?field.value:range(+field.value,low,high);field.value=draft.current[key];save()};
       label.append(field);settings.append(label)
     }
     const c=draft.current;q('Tools').replaceChildren();
     for(const [k,name] of [['box','作用位置'],['endBox','结束位置'],['protect','保护区']]){
       const label=name+(k==='protect'?' '+c.protect.length:c[k]?' ✓':'');
       const b=button(label,()=>{
         tool=k;paintTools();
         if(canvas.getBoundingClientRect().top<70)canvas.scrollIntoView({block:'center'});
         say(k==='protect'?'在原片上框出要避开的区域，可连续添加。':'按住拖动，在原片上框选'+name+'。')
       });
       b.setAttribute('aria-pressed',String(k===tool));q('Tools').append(b)
     }
     q('Clear').textContent=tool==='protect'?'撤销上个保护区':'清除当前框';
     q('Strength').value=c.strength*100;q('Power').textContent=Math.round(c.strength*100)+'%';
     q('Edit').replaceChildren();
     if(edit!==-1)q('Edit').append(el('strong','编辑 '+editingId+' · '+rowFor(editingId).name),
       button('保存修改',()=>commit(editingId)),button('取消',reset));
   }
   q('Clear').onclick=()=>{if(tool==='protect')draft.current.protect.pop();else draft.current[tool]=null;save();paintTools();paintBoxes()};
   q('Strength').oninput=()=>{draft.current.strength=Number(q('Strength').value)/100;q('Power').textContent=q('Strength').value+'%';save()};
   function fields(){
     q('Times').replaceChildren();
     for(const [id,label] of [['in','入点'],['peak','峰值'],['out','出点']]){
       const box=el('div'),field=el('input');field.type='number';field.step='0.001';field.min=0;field.max=meta?.duration||0;
       field.setAttribute('aria-label',label+'秒');field.placeholder='秒';
       if(draft.current[id]!=null)field.value=fixed(draft.current[id]);
       const mark=()=>{if(!meta)return;video.pause();cycle(false);draft.current[id]=+fixed(video.currentTime);field.value=fixed(video.currentTime);save()};
       field.onchange=()=>{if(!meta)return;cycle(false);video.pause();const v=field.value===''?null:range(Number(field.value),0,meta.duration);
         draft.current[id]=v;if(v!==null){video.currentTime=v;field.value=fixed(v)}save()};
       const b=button(label,mark);b.title='用播放头位置设为'+label;box.append(b,field);q('Times').append(box)
     }
   }
   function reset(){
     draft.current=fresh();edit=-1;editingId='';tool='box';cycle(false);fields();paintTools();paintBoxes();save()
   }
   function commit(id){
     if(!source||!meta)return say('先选择成片。');
     const c=draft.current;
     if(![c.in,c.peak,c.out].every(Number.isFinite)||!(c.in<c.peak&&c.peak<c.out))return say('请依次设置入点、峰值和出点，可直接填秒数。');
     const [a,b,d]=[c.in,c.peak,c.out].map(t=>Math.round(t*meta.fps));
     if(a>=b||b>=d-1)return say('峰值前后各需要至少一帧。');
     if(c.in<draft.range.start-.0005||c.out>draft.range.end+.0005)return say('当前效果超出选段，请先调整点缀范围。');
     if(!c.box)return say('请在原片上框选点缀的位置。');
     if(edit!==-1&&draft.events[edit]?.locked)return say('请先解锁条目。');
     const entry={...clone(c),id,uid:edit<0?crypto.randomUUID():draft.events[edit].uid,enabled:edit<0?true:draft.events[edit].enabled,locked:false};
     if(edit===-1)draft.events.push(entry);else draft.events[edit]=entry;
     say(id+' · '+rowFor(id).name+' 已'+(edit===-1?'加入时间线':'更新'));
     reset();paintList()
   }

   function paintList(){
     const list=q('List'),track=q('Track');list.replaceChildren();track.replaceChildren();
     const events=draft.events;
     q('PrecisionLabel').textContent='精细标记（选填）'+(events.length?' · '+events.length+' 条':'');
     q('Total').textContent=events.filter(e=>e.enabled).length+' 条开启 · '+events.filter(e=>e.locked).length+' 条锁定';
     if(!events.length)list.append(el('p',draft.mode==='auto'?'由 朗夜帧 AI 根据成片安排点缀。':'先设入点、峰值和出点，框选画面，再点效果卡。'));
     for(const [i,e] of events.entries()){
       const row=rowFor(e.id),item=el('div',undefined,'ap-item'),jump=()=>{
         cycle(false);video.pause();video.currentTime=e.in;draft.current=clone(e);
         edit=e.locked?-1:i;editingId=e.id;tool='box';fields();paintTools();paintBoxes();
         q('Precision').open=true;if(draft.mode!=='manual')changeMode(1);
         if(e.locked)say('这条已锁定。可以查看选段，解锁后才能修改。');
         save()
       };
       const strip=el('div'),span=button('',jump);span.title=e.id+' '+row.name+' · '+fixed(e.in)+'–'+fixed(e.out);
       span.setAttribute('aria-label',span.title);span.style.left=100*e.in/meta.duration+'%';
       span.style.width=100*(e.out-e.in)/meta.duration+'%';span.style.setProperty('--peak',100*(e.peak-e.in)/(e.out-e.in)+'%');
       span.className=e.enabled?'enabled':'off';strip.append(span);track.append(strip);
       const toggle=el('input');toggle.type='checkbox';toggle.checked=e.enabled;toggle.disabled=e.locked;
       toggle.setAttribute('aria-label','启用 '+e.id+' 第'+(i+1)+'条');
       toggle.onchange=()=>{e.enabled=toggle.checked;save();paintList()};
       const name=button(e.id+' '+row.name,jump,'ap-item-name');
       name.append(el('small',[e.in,e.peak,e.out].map(fixed).join(' / ')+' 秒 · '+Math.round(e.strength*100)+'%'+(e.protect.length?' · 保护区 '+e.protect.length:'')));
       const lock=button(e.locked?'解锁':'锁定',()=>{e.locked=!e.locked;if(edit===i)reset();save();paintList()});
       lock.title=e.locked?'此条已锁定，禁止 AI 更改':'禁止 AI 更改此条';
       const remove=button('删除',()=>{events.splice(i,1);if(edit===i)reset();else if(edit>i)edit--;save();paintList()});
       remove.disabled=e.locked;
       const duplicate=button('复制',()=>{
         const copy={...clone(e),uid:crypto.randomUUID(),locked:false};
         events.push(copy);save();paintList();say('已追加副本。请修改副本时间或位置，避免重复叠加。')
       });
       const modify=button(e.locked?'查看':'修改',jump);item.append(toggle,name,modify,duplicate,lock,remove);list.append(item)
     }
   }
   const reference=r=>'【AE 点缀 '+r.id+'】'+r.name+(source?' · '+source.name.slice(0,22)+' · '+Number(fixed(draft.range.start))+'–'+Number(fixed(draft.range.end))+' 秒':'')+'。使用 '+r.skill+'，仅参考手法：'+r.purpose+
     ' 根据我描述的主体和前后层次定位，跟踪原片轮廓，保留原剪点、音乐和文案。禁止套用样片的坐标、时长和内容。'+
     (source?.path?' 当前成片引用：'+source.path+'。仅处理原片 '+fixed(draft.range.start)+' 至 '+fixed(draft.range.end)+' 秒。':'')+' 作用对象与位置按我的描述确定。';
   function paintCards(){
     stopHover();
     const area=q('Cards'),term=q('Query').value.trim().toLowerCase();area.replaceChildren();
     for(const r of gallery()){
       if(q('Family').value&&r.family!==q('Family').value)continue;
       if(![r.id,r.name,r.family,r.purpose,...r.plugins].join(' ').toLowerCase().includes(term))continue;
       const tile=el('article',undefined,'ap-tile'),card=button('',()=>detail(r),'ap-card');
       card.setAttribute('aria-label','预览 '+r.id+' '+r.name);
       card.setAttribute('aria-description',r.purpose);
       const cover=el('div',undefined,'ap-cover');
       if(r.thumb){const img=el('img');img.src=r.thumb;img.alt='';img.loading='lazy';img.draggable=false;cover.append(img)}
       else cover.append(el('span','样片待补'));
       cover.append(el('b',r.id));
       card.append(cover,el('div',r.example?.caption||r.purpose,'ap-what'),el('strong',r.name));
       hoverCard(card,cover,r);
       card.draggable=!window.suiteAECase;
       card.onpointerdown=e=>{
         if(!window.suiteAECase||e.button!==0||!e.isPrimary||e.pointerType==='touch')return;
         const x=e.clientX,y=e.clientY,pointer=e.pointerId,text=reference(r);
         let dragging=false;
         card.setPointerCapture(pointer);
         const relay=(ev,phase)=>{
           const overAgent=agent.contains(document.elementFromPoint(ev.clientX,ev.clientY));
           agent.classList.toggle('is-dragging',phase==='move');
           agent.classList.toggle('is-over',phase==='move'&&overAgent);
           window.suiteAECase(r.id,text,{x:ev.clientX,y:ev.clientY,phase,overAgent})
         };
         const move=ev=>{
           if(ev.pointerId!==pointer)return;
           if(!dragging&&Math.hypot(ev.clientX-x,ev.clientY-y)<6)return;
           stopHover();dragging=true;relay(ev,'move')
         };
         const end=ev=>{
           if(ev.pointerId!==pointer)return;
           card.onpointermove=card.onpointerup=card.onpointercancel=card.onlostpointercapture=null;
           if(!dragging)return;
           relay(ev,ev.type==='pointerup'?'drop':'cancel');
           const suppress=click=>{click.preventDefault();click.stopImmediatePropagation()};
           card.addEventListener('click',suppress,{once:true,capture:true});
           setTimeout(()=>card.removeEventListener('click',suppress,true),0)
         };
         card.onpointermove=move;card.onpointerup=card.onpointercancel=card.onlostpointercapture=end
       };
       card.ondragstart=e=>{
         if(window.suiteAECase){e.preventDefault();return}
         const text=reference(r);e.dataTransfer.effectAllowed='copy';
         e.dataTransfer.setData('text/plain',text);e.dataTransfer.setData('application/x-langye-ae',r.id);
       };
       const more=button(window.suiteAECase?'给 Agent':'复制',run(()=>toAgent(r)),'ap-more');
       more.setAttribute('aria-label',(window.suiteAECase?'放入全自动 Agent ':'复制给 Agent ')+r.id);
       const add=button('加入',()=>addEffect(r),'ap-add');
       add.hidden=!precise();add.setAttribute('aria-label','加入时间线 '+r.id);
       tile.append(card,star(r.id),add,more);area.append(tile)
     }
     if(!area.children.length)area.append(el('p',savedView&&!bank.favorites.length?'暂无收藏。打开原生版或插件版，点卡片右上角的 ☆ 收藏。':'没有匹配的手法。','ap-empty'));
     syncStars();
     area.onscroll=()=>{if(hover&&!hover.parentElement?.matches(':hover'))stopHover()}
   }

   function originFor(x,y,z){
     const at=n=>z>1?range((n*z-.5)/(z-1),0,1)*100:50;
     return at(x)+'% '+at(y)+'%'
   }
   function examples(r,dlg){
     const {fps=60,peak=0,zoom=1,x=.5,y=.5,start,end}=r.example||{};
     const wrap=el('div',undefined,'ap-pair'),pair=['before','after'].map((key,i)=>{
       const col=el('div'),v=el('video');
       v.muted=true;v.playsInline=true;v.preload='auto';v.src=r[key];v.poster=i?r.thumb||'':'';
       v.setAttribute('aria-label',i?'点缀后':'月标原片');
       col.append(v,el('b',i?'点缀后':'原片'));wrap.append(col);return v
     });
     const [a,b]=pair,slider=el('input'),bar=el('div',undefined,'ap-pair-controls');
     let playing=false,raf=0,full=false,lo=0,hi=0,rev=0;
     const seekBoth=t=>pair.forEach(v=>{v.currentTime=t});
     const pause=()=>{rev++;playing=false;cancelAnimationFrame(raf);pair.forEach(v=>v.pause());play.textContent='播放'};
     const sync=()=>{
       if(!playing||!dlg.open)return;
       if(a.currentTime>=hi-.015||a.ended||b.ended){seekBoth(lo);if(a.paused||b.paused){resume();return}}
       else if(Math.abs(a.currentTime-b.currentTime)>2/fps&&!a.seeking&&!b.seeking)b.currentTime=a.currentTime;
       slider.value=a.currentTime;
       if(playing)raf=requestAnimationFrame(sync)
     };
     async function resume(){
       const n=++rev;cancelAnimationFrame(raf);
       try{
         await Promise.all(pair.map(v=>v.play()));
         if(n!==rev)return;
         playing=true;play.textContent='暂停';raf=requestAnimationFrame(sync)
       }catch{if(n===rev){pause();play.textContent='重新播放'}}
     }
     const play=button('播放',()=>{if(playing)pause();else{if(a.currentTime>=hi-.015)seekBoth(lo);resume()}});
     const peakBtn=button('停在变化处',()=>{pause();slider.value=peak/fps;seekBoth(peak/fps)});
     const view=button('看完整样片',()=>{full=!full;applyView()});
     function applyView(){
       pause();
       const z=full?1:zoom;
       lo=full?0:Math.max(0,(start||0)/fps-.10);
       hi=full?a.duration:Math.min(a.duration,(end||Infinity)/fps+.10);
       for(const v of pair){
         v.style.transform='scale('+z+')';v.style.transformOrigin=originFor(x,y,z);
         v.playbackRate=full?1:.5
       }
       slider.min=lo;slider.max=hi;slider.value=lo;
       view.textContent=full?'看变化慢放':'看完整样片';
       label.textContent=full?'完整样片 · 原速':(zoom>1?'局部放大 '+zoom+' 倍 · ':'')+'变化段慢放';
       seekBoth(lo);resume()
     }
     const label=el('small','正在载入同帧对照…');
     slider.type='range';slider.min=0;slider.max=1;slider.step='any';slider.value=0;
     slider.setAttribute('aria-label','对照进度');slider.oninput=()=>{pause();seekBoth(+slider.value)};
     bar.append(play,slider,peakBtn,view);
     const note=el('div',undefined,'ap-watch');note.append(el('strong',r.example?.caption||r.purpose),label);
     dlg.append(note,wrap,bar);
     for(const c of bar.children)c.disabled=true;
     Promise.all(pair.map(v=>new Promise((resolve,reject)=>{
       if(v.readyState>=1)resolve();else{v.onloadedmetadata=resolve;v.onerror=reject}
     }))).then(()=>{
       if(!dlg.open)return;
       for(const c of bar.children)c.disabled=false;
       applyView()
     }).catch(()=>{label.textContent='样片未能载入，请检查案例库。'});
     dlg.onclose=()=>{pause();for(const v of pair){v.removeAttribute('src');v.load()}dlg.remove()}
   }
   function detail(r){
     stopHover();cycle(false);video.pause();
     const dlg=el('dialog',undefined,'ap-preview');
     dlg.setAttribute('aria-label',r.id+' '+r.name+' 样片');
     const head=el('header'),exit=button('关闭 ×',()=>dlg.close());
     head.append(el('h2',r.id+' · '+r.name),star(r.id),exit);dlg.append(head);
     if(r.ready)examples(r,dlg);
     else{dlg.append(el('p','样片待补'));dlg.onclose=()=>dlg.remove()}
     const actions=el('div',undefined,'ap-preview-actions');
     if(r.example?.caption)actions.append(el('p',r.purpose));
     if(precise())actions.append(button(edit>=0?'改用此效果':'加入时间线',()=>{dlg.close();addEffect(r)}));
     actions.append(button(window.suiteAECase?'放入全自动 Agent':'复制效果引用',run(async()=>{dlg.close();await toAgent(r)}),'ap-give'));
     dlg.append(actions);
     if(r.missing.length){
       const alt=rowFor(r.fallback);
       dlg.append(el('p','上次检测未找到 '+r.missing.join('、')+'，制作时需复核。'));
       if(alt)dlg.append(button('查看原生近似效果 '+alt.id,()=>{dlg.close();detail(alt)}))
     }
     const deps=el('details');deps.append(el('summary','效果依赖'),el('small',r.plugins.join('、')));dlg.append(deps);
     dlg.onclick=e=>{if(e.target!==dlg)return;const b=dlg.getBoundingClientRect();if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)dlg.close()};
     host.append(dlg);syncStars();dlg.showModal();
   }
   async function load(key){
     const mark=++serial;q('Precision').open=false;
     cycle(false);video.pause();drawing=null;edit=-1;tool='box';meta=null;
     source=bank.sources.find(s=>s.key===key);select.value=source?.key||'';
     draft=prefs();q('Track').replaceChildren();q('List').replaceChildren();overlay.replaceChildren();
     q('Blank').hidden=!!source;canvas.hidden=!source;
     if(source){
       try{const saved=JSON.parse(localStorage.getItem(keyFor(source)));if(saved)draft=saved}catch{}
       video.src=source.url;video.load();say('读取成片…');
       const m=await call({action:'meta',key});
       if(mark!==serial||!host.isConnected)return;
       meta=m;source.path=m.path;draft.range??={start:0,end:m.duration};canvas.style.setProperty('--aspect',m.width/m.height);
       seek.max=m.duration;seek.step=1/m.fps;
       say('已载入 '+source.origin+' · '+m.width+' × '+m.height+' · '+m.fps.toFixed(2)+' fps')
     }else{video.removeAttribute('src');video.load();say('请先选择或导入成片。')}
     renderRange();q('Note').value=draft.note;fields();paintTools();setEdition(Number(draft.edition==='pro'));
     changeMode(Number(draft.mode==='manual'));if(restricted()&&bank.favorites.length)showGallery(true);clock()
   }
   async function refresh(key){
     bank=await call({action:'desk'});if(!host.isConnected)return;
     bank.favorites??=[];
     const options=new Map();
     select.replaceChildren(new Option('选择成片',''));
     for(const s of bank.sources){
       if(!options.has(s.origin)){const group=el('optgroup');group.label=s.origin;select.append(group);options.set(s.origin,group)}
       options.get(s.origin).append(new Option(s.origin+' · '+s.name,s.key))
     }
     q('Env').textContent=[bank.ae||'本机未检测到 AE',bank.ff?'':'执行前需检查 FFmpeg 和 ffprobe',
        '仅提交任务，不会覆盖原片'].filter(Boolean).join(' · ');
     const target=bank.sources.find(s=>s.key===key)||bank.sources.find(s=>s.origin!=='本地视频')||bank.sources[0];
     await load(target?.key)
   }
   async function upload(file){
     if(!file||busy)return;
     if(!/\.(mp4|mov|webm|mkv|m4v|avi)$/i.test(file.name))throw Error('请选择视频成片。');
     busy=true;
     try{
       const query=new URLSearchParams({workspace:'studio',kind:'素材',name:file.name});
       const item=await uploadFile('/api/upload?'+query,file,i=>say('正在导入 '+i.pct+'%'));
       if(!data.items.some(x=>x.id===item.id))data.items.push(item);
       await refresh('local-'+item.id)
     }finally{busy=false}
   }
   function download(text,name){
     const url=URL.createObjectURL(new Blob([text],{type:'application/json;charset=utf-8'}));
     const a=el('a');a.download=name;a.href=url;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000)
   }
   async function copy(text){
     try{await navigator.clipboard.writeText(text)}
     catch{
       const t=el('textarea');t.value=text;host.append(t);t.select();
       const ok=document.execCommand('copy');if(ok)t.remove();
       if(!ok)throw Error('浏览器限制剪贴板，已选中指令，请按 Ctrl+C。')
     }
   }
   const sending=['Send','Export','Copy'];
   async function submit(kind){
     if(!meta||!source)return say('请先选择可用成片。');
     if(busy)return;
     if(savingStar)return say('正在保存收藏，请稍后再提交。');
     if(restricted()&&!bank.favorites.length)return say('还没有收藏，请先点卡片右上角的 ☆，或关闭「只用收藏」。');
     if(edit!==-1)return say('当前条目还在编辑，请先保存修改或取消。');
     if(draft.mode==='manual'&&!draft.events.some(e=>e.enabled))return say('请标记时间和位置，再点卡片加入一条效果。');
     if(draft.mode==='manual'&&draft.current.box&&!draft.current.id)return say('当前选框还没加入时间线，请点效果卡，或清除作用框后再提交。');
     busy=true;sending.forEach(k=>q(k).disabled=true);
     try{
       const creatorTuning=undefined;
       const prepared=await call({action:'prepare',key:source.key,modified:source.modified,creatorTuning,verifyModel:kind==='Send',
          ...(restricted()?{favoritesOnly:true,favoriteIds:bank.favorites}:{}),
          mode:draft.mode,edition:draft.edition,range:draft.range,items:draft.events.map(({in:start,out:end,id:effectId,...rest})=>({...rest,start,end,effectId})),notes:draft.note});
       const text=prepared.prompt+'\n\n'+JSON.stringify(prepared.task,null,2);
       const file='AE点缀-'+prepared.id.slice(0,10)+'.json';
       const exportJSON=()=>download(JSON.stringify({...prepared.task,prompt:prepared.prompt},null,2),file);
       if(kind==='Export'){exportJSON();return say('任务文件已生成，包含原片引用和点缀参数。')}
       if(kind==='Copy'){await copy(text);return say('已复制指令和任务参数。')}
       const receiptKey='ae.delivery.'+prepared.id;
       const prior=localStorage.getItem(receiptKey);
       if(prior&&!confirm('同一任务已有发送记录。请先核对工程聊天，确认要重新发送吗？'))return;
       let result={state:'not_sent',note:'独立窗口没有剪辑台发送通道。'};
       if(typeof window.suiteDispatchTask==='function'){
         localStorage.setItem(receiptKey,'pending');say('正在等待 朗夜帧 AI 通道回执…');
         try{
           const quote=await window.suitePoints.confirm('AE 点缀');
           const t=prepared.task,src=t.source;
           if(!/^\/api\/(?:clip|result|editor-preview)\/[\w.-]+$/.test(src.url))throw Error('请重新选择可用的成片。');
           const response=await fetch(src.url,{cache:'no-store'});
           if(!response.ok)throw Error('成片读取失败，请重新选择。');
           const video=await response.blob();
           if(!video.size||video.size!==src.bytes)throw Error('成片已变更，请再次选择。');
           const ext=src.path.match(/\.(mp4|mov|webm|mkv|m4v)$/i)?.[0]?.toLowerCase();
           if(!ext)throw Error('请先转为 MP4 后再发送。');
           const {mode,edition,range,items,notes,units,instructions,allowedEffects,favoritesOnly}=t;
           const text='请用 After Effects 对附件里的原片做 AE 动效精修并导出可编辑 AEP 工程与视频。按以下已确认的点缀参数执行，禁止修改原片。'+
              JSON.stringify({mode,edition,range,items,notes,units,instructions,allowedEffects,favoritesOnly});
           result=await window.suiteDispatchTask({id:prepared.id,mode:'opencode',action:'ae-polish',prompt:text,
             ae:{video,ext,name:src.name},expectedProject:quote.project,quoteRevision:quote.revision});
         }
         catch(error){localStorage.removeItem(receiptKey);return say(error.message||'尚未发送，请重新选择成片。')}
       }
       if(result?.state==='sent'){
         localStorage.setItem(receiptKey,'sent');say('已收到发送回执，请在剪辑台的全能 Agent中查看进度。')
       }else if(result?.state==='not_sent'){
         localStorage.removeItem(receiptKey);
         try{await copy(text);say((result.note||'发送通道不可用。')+' 未发送，已复制指令。')}
         catch{exportJSON();say('未发送，已生成任务文件。')}
       }else{
         localStorage.setItem(receiptKey,'uncertain');say('未收到明确回执，请先核对工程聊天，避免重复提交。')
       }
     }finally{busy=false;sending.forEach(k=>q(k).disabled=false)}
   }
   sending.forEach(kind=>q(kind).onclick=run(()=>submit(kind)));
   select.onchange=run(()=>load(select.value));
   q('Editor').onclick=run(async()=>{
     if(busy)return;
     await filmDesk.pickEditor({single:true,videoOnly:true,title:'从剪辑台选点缀画面',verb:'用于 AE 点缀',
       commit:async([row],active,report)=>{
         report('正在读取点缀画面…');
         const item=await api('/api/editor-media',{action:'import',workspace:'studio',id:row.id});
         if(!host.isConnected||page!=='ae')return false;
         if(!data.items.some(x=>x.id===item.id))data.items.push(item);
         await refresh('local-'+item.id);
         if(source?.key!=='local-'+item.id)throw Error('没有读取到所选视频，请刷新后再试。');
       }})
   });
   q('Choose').onclick=()=>q('File').click();q('File').onchange=run(e=>{const f=e.target.files[0];e.target.value='';return upload(f)});
   const drop=host.querySelector('.ap-player');
   drop.ondragover=e=>{if([...e.dataTransfer.types].includes('Files'))e.preventDefault()};
   drop.ondrop=run(e=>{e.preventDefault();e.stopPropagation();return upload(e.dataTransfer.files[0])});
   q('Query').oninput=paintCards;q('Family').onchange=paintCards;
   q('Note').oninput=e=>{draft.note=e.target.value;save()};
   [...q('Mode').children].forEach((b,i)=>b.onclick=()=>changeMode(i));
   [...q('Edition').children].forEach((b,i)=>b.onclick=()=>setEdition(i));
   let last='';try{last=localStorage.getItem('langye.ae.last')}catch{}
   const target=nextSource||last;nextSource='';
   draft=prefs();
   try{await refresh(target)}catch(e){say('无法加载成片或效果库。'+e.message)}
 }
 return {mount,offer}
})();
