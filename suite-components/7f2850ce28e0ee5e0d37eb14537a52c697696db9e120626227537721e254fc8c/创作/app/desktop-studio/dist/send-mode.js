'use strict';
const sendModes=(()=>{
 const names={dedicated:'GPT（Codex）'};
 const help={dedicated:'使用剪辑台当前工程的聊天设置',current:'直接发给当前 Codex 聊天执行',copy:'将指令复制到剪贴板，检查聊天草稿后再发送'};
 Object.assign(names,{antigravity:'交给反重力',claude:'交给 Claude Code'});
 Object.assign(help,{antigravity:'使用剪辑台的反重力连接',claude:'使用剪辑台的 Claude Code 连接'});
 const storage='langye.standalone.ai.send-mode.1';let mode=localStorage.getItem(storage)||'dedicated',menu=null,anchor=null;
 if(!Object.hasOwn(names,mode))mode='dedicated';
 const providers={antigravity:'反重力',claude:'Claude Code',codex:'GPT（Codex）'};
 const choiceKey=storage+'.recipients';
 const codexMode=()=>['current','dedicated','copy'].includes(mode)?mode:'dedicated';
 let selected=['codex'];
 try{
   const saved=JSON.parse(localStorage.getItem(choiceKey));
   if(Array.isArray(saved)&&saved.some(k=>Object.hasOwn(providers,k)))selected=Object.keys(providers).filter(k=>saved.includes(k));
 }catch{}
 function refreshPickers(){
   for(const field of document.querySelectorAll('.ai-recipients')){
     const wrap=field.nextElementSibling;if(!wrap?.classList.contains('send-split'))continue;
     for(const input of field.querySelectorAll('input'))input.checked=selected.includes(input.value);
     const soloCodex=selected.length===1&&selected[0]==='codex';
     const toggle=wrap.querySelector('.send-toggle'),main=wrap.querySelector('.send-main');
     toggle.hidden=true;toggle.style.display='none';
     const label=main.querySelector('.gen-label span')||main;
     const count=selected.length;
     label.textContent='发给 '+(count===1?providers[selected[0]]:count+' 个 AI');
     main.title=selected.map(k=>providers[k]).join('、')+' · '+(soloCodex?names[codexMode()]:'各生成一版');
     main.setAttribute('aria-label',main.title);
     field.querySelector('output').textContent=count===1?'已选 1 个':'各出一版 · 共 '+count+' 版';
     window.videoPresets?.provider(wrap,selected);
   }
 }
 function addPicker(wrap){
   if(!wrap.previousElementSibling?.classList.contains('ai-recipients')){
     const field=document.createElement('fieldset');field.className='ai-recipients';
     const legend=document.createElement('legend');legend.textContent='交给哪个 AI';field.append(legend);
     const grid=document.createElement('div');grid.className='ai-recipient-options';field.append(grid);
     for(const [id,name] of Object.entries(providers)){
       const label=document.createElement('label'),input=document.createElement('input');
       input.type='checkbox';input.value=id;label.append(input,document.createTextNode(name));grid.append(label);
       input.onchange=()=>{
         const next=Object.keys(providers).filter(k=>k===id?input.checked:selected.includes(k));
         if(!next.length){input.checked=true;toast('请至少选择一个 AI');return}
         selected=next;localStorage.setItem(choiceKey,JSON.stringify(selected));
         refreshPickers();
         if(typeof page!=='undefined'&&page==='studio'&&typeof aspectUI==='function')aspectUI();
       };
     }
     field.append(document.createElement('output'));wrap.before(field);
   }
   refreshPickers()
 }

 function closeMenu(){
   if(anchor)anchor.setAttribute('aria-expanded','false');
   if(menu){menu.remove();menu=null}anchor=null;
 }
 function paint(wrap){
   const button=wrap.querySelector('.send-main'),label=button.querySelector('.gen-label span');
   if(label)label.textContent=(wrap.dataset.context.startsWith('剪辑成片')?'剪辑成片 · ':'')+names[mode];else button.textContent=names[mode];
   button.title=wrap.dataset.context+' · '+help[mode];button.setAttribute('aria-label',names[mode]+' · '+wrap.dataset.context);
 }
 function show(toggle){
   if(anchor===toggle){closeMenu();return}closeMenu();anchor=toggle;
   menu=document.createElement('div');menu.className='ai-send-menu';menu.setAttribute('role','menu');menu.setAttribute('aria-label','发给 AI 的方式');
   if(typeof menu.showPopover==='function')menu.setAttribute('popover','manual');
   const forFilm=toggle.closest('.send-split')?.previousElementSibling?.classList.contains('ai-recipients');
   for(const [k,name] of Object.entries(names)){
     if(forFilm&&Object.hasOwn(providers,k))continue;
     const b=document.createElement('button');b.type='button';b.setAttribute('role','menuitemradio');b.setAttribute('aria-checked',String(k===(forFilm?codexMode():mode)));b.dataset.sendChoice=k;
     b.title=help[k];b.textContent=name;b.onclick=()=>{
       mode=k;localStorage.setItem(storage,k);closeMenu();document.querySelectorAll('.send-split').forEach(paint);refreshPickers();toggle.focus();
     };menu.append(b);
   }
   (toggle.closest('dialog')||document.body).append(menu);if(menu.hasAttribute('popover'))menu.showPopover();
   const r=toggle.getBoundingClientRect(),items=[...menu.children],mw=menu.offsetWidth,mh=menu.offsetHeight;
   menu.style.left=Math.max(6,Math.min(innerWidth-mw-6,r.right-mw))+'px';
   menu.style.top=Math.max(6,r.bottom+mh+6<=innerHeight?r.bottom+4:r.top-mh-4)+'px';
   toggle.setAttribute('aria-expanded','true');menu.querySelector('[aria-checked=true]').focus();
   menu.onkeydown=ev=>{
     const i=items.indexOf(document.activeElement);
     if(ev.key==='Escape'){ev.preventDefault();ev.stopPropagation();closeMenu();toggle.focus()}
     else if(['ArrowDown','ArrowUp','Home','End'].includes(ev.key)){ev.preventDefault();items[ev.key==='Home'?0:ev.key==='End'?items.length-1:(i+(ev.key==='ArrowDown'?1:-1)+items.length)%items.length].focus()}
     else if(ev.key==='Tab')closeMenu();
   };
 }
 function bind(button,context){
   if(!button)return;
   let wrap=button.parentElement;
   if(!wrap.classList.contains('send-split')){
     wrap=document.createElement('div');wrap.className='send-split';button.before(wrap);wrap.append(button);button.classList.add('send-main');
     const toggle=document.createElement('button');toggle.type='button';toggle.className='send-toggle';toggle.setAttribute('aria-label','选择发送方式');
     toggle.setAttribute('aria-haspopup','menu');toggle.setAttribute('aria-expanded','false');toggle.title='选择发送方式';toggle.textContent='⌄';
     toggle.onclick=e=>{e.stopPropagation();show(toggle)};toggle.onkeydown=e=>{if(['ArrowDown','ArrowUp'].includes(e.key)){e.preventDefault();show(toggle)}};
     wrap.append(toggle);
   }
   wrap.dataset.context=context;paint(wrap);
   if(button.matches('[data-action="generate"],[data-h="generate"],#planRun'))addPicker(wrap);
 }
 document.addEventListener('pointerdown',e=>{if(menu&&!menu.contains(e.target)&&e.target!==anchor)closeMenu()},true);
 window.addEventListener('resize',closeMenu);window.addEventListener('hashchange',closeMenu);
 return {names,help,bind,providers,codexMode,recipients:()=>[...selected],independent:k=>k==='dedicated'||Object.hasOwn(providers,k)&&k!=='codex',get:()=>mode};
})();
