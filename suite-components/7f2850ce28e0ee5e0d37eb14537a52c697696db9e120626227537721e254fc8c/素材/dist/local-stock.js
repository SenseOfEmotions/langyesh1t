'use strict';
window.LocalStock=(()=>{
 const E=(tag,cls='',text='')=>{const n=document.createElement(tag);n.className=cls;if(text)n.textContent=text;return n};
 const B=(label,cls,fn)=>{const b=E('button',cls,label);b.type='button';b.onclick=fn;return b};
 const by=id=>document.getElementById(id);
 const slot=E('main','ls-main');slot.id='localMain';slot.hidden=true;
 const tab=B('本地素材','',()=>enter());tab.id='localTab';tab.setAttribute('aria-current','false');
 by('allGames').after(tab);by('catalogMain').after(slot);
 slot.innerHTML='<div class="ls-tools"><h1>本地素材</h1><div class="ls-find"><input type="search" id="lsQuery" aria-label="搜索本地素材" placeholder="搜索文件、分类或标签"></div><div class="ls-actions"><button id="lsAddTop" title="创建独立的本地分类">＋ 新建大类</button><button id="lsFolders" title="关联已有的本机文件夹，不搬动原文件">关联目录</button><button id="lsImport" class="ls-mainbtn">＋ 导入素材</button></div></div>'+
 '<div class="ls-layout"><aside class="ls-rail"><div id="lsOrigins"></div><div class="ls-heading"><strong>我的分类</strong><button type="button" id="lsNew" title="新建大类" aria-label="在侧栏新建大类">＋</button></div><div id="lsTree"></div></aside>'+
 '<section class="ls-work"><header class="ls-line"><button id="lsToggle">分类</button><div class="ls-context"><h2 id="lsTitle"></h2><span id="lsCount"></span></div><div class="ls-bar" id="lsCommands"></div></header>'+
 '<div class="ls-line ls-filter"><div id="lsKinds"></div><div class="ls-bar"><button id="lsRecycle" hidden>已移出</button><button id="lsReload" title="重新读取素材库">刷新</button><select id="lsSort" aria-label="素材排序"><option value="time">最新导入</option><option value="name">按名称</option></select></div></div>'+
 '<div class="ls-line ls-selection" id="lsBulk" hidden><b id="lsSelected"></b><div class="ls-bar"><button id="lsMove">更改分类</button><button id="lsAuto">自动分类</button><button id="lsCancel">取消选择</button></div></div>'+
 '<div id="lsStatus" role="status" hidden></div><div id="lsGrid"></div><button id="lsMore" hidden>加载更多</button></section></div>';
 const them=by('lsQuery'),grid=by('lsGrid'),bulk=by('lsBulk'),status=by('lsStatus');
 const types={all:'全部',image:'图片',video:'视频',audio:'音频',font:'字体'};
 const sources={hero:'英雄图库',agent:'Agent 备料',directory:'已关联',import:'已导入'};
 const groups=[['all','全部本地'],['owned','我的导入'],['agent','关联目录'],['unfiled','未分类']];
 const norm=t=>String(t||'').normalize('NFKC').toLowerCase().replace(/[\s·_•（）().、/\\-]+/g,'');
 const match=(r,text)=>String(text||'').toLowerCase().trim().split(/\s+/u).map(norm).filter(Boolean).every(t=>r.words.some(w=>w.includes(t))||r.full.includes(t));
 const file=(a,save=false)=>'/api/local-stock/file/'+a.key+(save?'?save=1':'');
 const call=async(url,opts={})=>{
   const r=await fetch('/api/local-stock/'+url,{cache:'no-store',...opts}),data=await r.json();
   if(!r.ok)throw Error(data.error||'读取本机素材失败。');return data
 };
 let data=null,items=[],categories=[],current='all',kind='all',limit=48,loading=null,request=0,dragging=[],loaded=0,epoch=0;
 const selected=new Set(),collapsed=new Set();
 let shown=[];
 const catalog=async(force=false)=>{
   if(!force&&loading)return loading;
   if(!force&&data&&Date.now()-loaded<350)return data;
   const id=++request;
   const job=call('catalog'+(force?'?reload=1':'')).then(val=>{
     if(id!==request)return loading||data;
     data=val;loaded=Date.now();categories=data.folders;
     items=data.items.map(a=>{
       const words=[a.name,a.original,a.category,a.game,a.owner,a.platform,...a.terms,...a.tags].map(norm).filter(Boolean);
       const full=norm(a.category+' '+a.name+' '+a.tags.join(' '));
       Object.defineProperties(a,{words:{value:words},full:{value:full}});
       return a
     });
     const ids=new Set(items.map(r=>r.key));for(const k of selected)if(!ids.has(k))selected.delete(k);
     if(!groups.some(([k])=>k===current)&&!categories.some(c=>c.id===current))current='all';
     return data
   }).finally(()=>{if(request===id)loading=null});
   loading=job;return job
 };
 const perform=async form=>call('edit',{method:'POST',headers:{'Content-Type':'application/json','X-Ly-Stock':'manage'},body:JSON.stringify(form)});
 function notice(t,bad=false){
   status.hidden=!t;status.textContent=t||'';status.classList.toggle('is-error',bad)
 }
 const safe=fn=>async(...args)=>{try{await fn(...args)}catch(err){if(slot.hidden)toast(err.message);else notice(err.message,true)}};
 const labelFor=c=>c?.parent?(categories.find(v=>v.id===c.parent)?.name||'')+' / '+c.name:c?.name;
 const currentFolder=()=>categories.find(c=>c.id===current);
 function selectView(id,clear=true){
   current=id;selected.clear();if(clear){them.value='';kind='all'}
   limit=48;notice('');slot.classList.remove('ls-open-rail');draw()
 }
 function leave(){
   if(slot.hidden)return;
   slot.hidden=true;tab.setAttribute('aria-current','false');by('catalogMain').hidden=false;portal.dataset.last='';grid.replaceChildren();++epoch;
 }
 function enter(query){
   window.References?.leave();stopSound();
   for(const id of ['allGames','referenceTab','favorites'])by(id).setAttribute('aria-current','false');
   by('catalogMain').hidden=true;by('referenceMain').hidden=true;slot.hidden=false;
   tab.setAttribute('aria-current','page');window.scrollTo(0,0);
   if(typeof query==='string'){them.value=query;current='all';kind='all';limit=48;selected.clear()}
   return refresh(true);
 }
 for(const k of ['allGames','referenceTab','favorites','brand'])by(k)?.addEventListener('click',leave,true);
 async function refresh(force=false){
   const seq=++epoch;
   try{if(!data)notice('正在读取本地素材…');await catalog(force);if(!slot.hidden&&seq===epoch){notice('');draw()}}
   catch(e){notice('读取失败，可点刷新重试。'+e.message,true)}
 }
 const broadcast='langye.local.stock.changed';
 function notifyChange(){
   try{localStorage.setItem(broadcast,String(Date.now()))}catch{}
   if(!by('catalogMain').hidden)window.Discover?.reload();
 }
 window.addEventListener('storage',e=>{if(e.key===broadcast){loaded=0;if(slot.hidden){if(!by('catalogMain').hidden)window.Discover?.reload()}else refresh(true)}});
 let refreshTime=0;
 window.addEventListener('focus',()=>{if(Date.now()-refreshTime<3500)return;refreshTime=Date.now();loaded=0;if(!slot.hidden)refresh(false)});
 function folderChoice(value,opts=[]){
    const s=E('select','ls-choice');s.setAttribute('aria-label','目标分类');
    for(const [key,label]of opts)s.add(new Option(label,key));
    for(const parent of categories.filter(c=>!c.parent)){
      s.add(new Option(parent.name,parent.id));
      for(const child of categories.filter(c=>c.parent===parent.id))s.add(new Option('　'+parent.name+' / '+child.name,child.id));
    }
    s.value=value;return s
 }
 function dlg(title){
   const d=E('dialog','ls-dialog'),head=E('header'),body=E('div','ls-inside'),foot=E('footer'),info=E('output');
   const close=B('×','ls-close',()=>d.close());close.setAttribute('aria-label','关闭');
   head.append(E('h2','',title),close);d.append(head,body,info,foot);document.body.append(d);
   d.addEventListener('close',()=>{d.querySelectorAll('video,audio').forEach(e=>e.pause());d.remove()},{once:true});
   const action=(title,fn,cls='ls-mainbtn')=>{const b=B(title,cls,async()=>{
      if(b.disabled)return;b.disabled=true;info.textContent='';
      try{await fn()}catch(e){info.textContent=e.message}finally{b.disabled=false}
    });foot.append(b);return b};
   const input=(label,value,holder,max=42)=>{
     const f=E('input');f.value=value;f.maxLength=max;f.placeholder=holder;f.setAttribute('aria-label',label);
     const l=E('label','ls-label',label);l.append(f);body.append(l);return f
   };
   return {d,body,foot,info,action,input}
 }
 async function apply(form,next,reset=true){
   const result=await perform(form);
   loaded=0;await catalog(true);notifyChange();
   if(reset)selected.clear();
   if(!slot.hidden){
     if(next==='target')selectView(result.folder||'all');
     else if(next&&next!=='keep')selectView(next);
     else draw()
   }
   return result
 }
 function editFolder(item=null,parent=''){
   const {d,body,input,action}=dlg(item?'编辑分类':parent?'新建子分类':'新建大类');
   const title=input('分类名称',item?.name||'',parent?'例如 辅助英雄':'例如 产品实拍、课程素材、旅行记录');
   const where=E('label','ls-label','所属大类'),select=E('select');select.setAttribute('aria-label','所属大类');select.add(new Option('顶层大类',''));
   for(const x of categories)if(!x.parent&&x.id!==item?.id)select.add(new Option(x.name,x.id));
   select.value=item?.parent||parent;where.append(select);body.append(where);
   if(item&&categories.some(x=>x.parent===item.id))select.disabled=true;
   if(!item&&!parent)body.append(E('p','','可以按自己的题材命名，分类只保存在本机。'));
   action('取消',()=>d.close(),'ls-quiet');
   const go=action(item?'保存分类':parent?'新建分类':'创建大类',async()=>{
     if(select.value)collapsed.delete(select.value);
     await apply({op:item?'rename':'new',id:item?.id,name:title.value,parent:select.value},'target');d.close()
   });
   title.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)go.click()};
   d.showModal();title.focus();title.select()
 }
 function removeCategory(cat){
    const {d,body,action}=dlg('移除分类');body.append(E('p','',cat.parent?'移除「'+cat.name+'」后，里面的素材回到上一级。硬盘原件保留。':'移除「'+cat.name+'」和它的子分类后，素材回到「未分类」，文件仍然保留。'));
    action('取消',()=>d.close(),'ls-quiet');action('移除分类',async()=>{await apply({op:'dropCategory',id:cat.id},'target');d.close()});d.showModal()
 }
 async function moveTo(keys,folder){
    await apply({op:'move',keys,folder},'keep');notice('已将 '+keys.length+' 项归入「'+(labelFor(categories.find(c=>c.id===folder))||'未分类')+'」。');selected.clear();drawSelection()
 }
 function move(keys){
   if(!keys.length)return;
   const {d,body,action}=dlg('更改分类 · '+keys.length+' 项');
   const select=folderChoice(currentFolder()?.id||'',[['','未分类']]);
   body.append(select,E('p','','只更改素材库分类，硬盘上的文件保持原位。'));
   action('取消',()=>d.close(),'ls-quiet');action('移到此分类',async()=>{await moveTo(keys,select.value);d.close()});d.showModal()
 }
 const tree=by('lsTree');
 function mountTree(){
   const scroll=tree.scrollTop;
   tree.replaceChildren();by('lsOrigins').replaceChildren();
   const count=new Map();
   const plus=id=>count.set(id,(count.get(id)||0)+1);
   for(const a of items){if(a.folder)plus(a.folder);else plus('unfiled');if(a.parent)plus(a.parent);if(a.origin==='agent'||a.origin==='directory'||a.origin==='hero')plus('agent');if(a.origin==='import')plus('owned')}
   count.set('all',items.length);
   function branch(id,name,parent,group){
     const branch=E('div','ls-branch'+(parent?' ls-child':''));
     const has=!group&&!parent&&categories.some(c=>c.parent===id);
     if(!parent&&!group){
       const fold=B(has?(collapsed.has(id)?'›':'⌄'):'','ls-fold',()=>{collapsed.has(id)?collapsed.delete(id):collapsed.add(id);mountTree()});
       fold.disabled=!has;fold.setAttribute('aria-label','展开或收起 '+name);fold.setAttribute('aria-expanded',String(!collapsed.has(id)));branch.append(fold);
     }
     const b=B('','ls-dest',()=>selectView(id));b.dataset.folder=id;b.setAttribute('aria-pressed',String(id===current));
     b.title=name;b.setAttribute('aria-label',name);b.append(E('span','ls-folder-label',name),E('span','ls-number',String(count.get(id)||0)));
     branch.classList.toggle('active',id===current);branch.append(b);
     if(!parent&&!group){
       const plus=B('＋','ls-add-child',()=>editFolder(null,id));plus.title='新建子分类';plus.setAttribute('aria-label','在'+name+'下新建分类');branch.append(plus)
     }
     if(!group||id==='unfiled'){
       branch.ondragover=e=>{e.preventDefault();branch.classList.add('ls-over')};
       branch.ondragleave=()=>branch.classList.remove('ls-over');
       branch.ondrop=e=>{e.preventDefault();e.stopPropagation();branch.classList.remove('ls-over');grid.classList.remove('ls-wait');
         const key=id==='unfiled'?'':id;
         if(dragging.length){const selection=dragging.slice();dragging=[];safe(()=>moveTo(selection,key))()}
         else dropExternal(e,key||'none')
       }
     }
     (group?by('lsOrigins'):tree).append(branch)
   }
   for(const [id,label]of groups)branch(id,label,false,true);
   for(const c of categories.filter(x=>!x.parent)){
     branch(c.id,c.name,false,false);
     if(!collapsed.has(c.id))for(const child of categories.filter(x=>x.parent===c.id))branch(child.id,child.name,true,false)
   }
   if(!categories.length)tree.append(E('p','ls-muted','点 ＋ 创建第一个分类。'));
   tree.scrollTop=scroll;
   const active=tree.querySelector('.ls-branch.active');if(active&&active.offsetHeight){const r=active.getBoundingClientRect(),b=tree.getBoundingClientRect();if(r.top<b.top)tree.scrollTop-=b.top-r.top+4;else if(r.bottom>b.bottom)tree.scrollTop+=r.bottom-b.bottom+4}
 }

 const originLabel=a=>sources[a.origin]||'本地素材';
 function picture(a){
   const img=E('img');img.loading='lazy';img.decoding='async';img.alt=a.name;
   img.src='/api/local-stock/thumb/'+a.key+'?v='+a.date;
   img.onerror=()=>{if(img.isConnected)img.replaceWith(E('small','ls-absent','预览不可用'))};return img
 }
 function view(a){
   const {d,body,action,input}=dlg('本地素材');d.classList.add('ls-detail');
   const art=E('div','ls-viewer'),details=E('div','ls-read');
   const player=a.kind==='font'?picture(a):E(a.kind==='image'?'img':a.kind);
   if(a.kind!=='font')player.src=file(a);
   if(a.kind==='audio'||a.kind==='video'){player.controls=true;player.preload='metadata';player.playsInline=true}
   if(a.kind==='image')player.alt=a.name;
   player.onerror=()=>{if(art.isConnected)art.replaceChildren(E('p','','原件已移动或浏览器不支持预览，请检查来源。'))};
   art.append(player);
   details.append(E('small','',originLabel(a)+' · '+a.ext.toUpperCase()),E('strong','',a.name),E('span','',a.category));
   const tags=E('input');tags.placeholder='例如 大乔，辅助，团战';tags.value=a.tags.join('，');tags.setAttribute('aria-label','搜索标签');tags.maxLength=300;
   const title=E('input');title.value=a.name;title.setAttribute('aria-label','素材名称');title.maxLength=180;
   const label=E('label','ls-label','素材名称');label.append(title);
   const meta=E('label','ls-label','搜索标签');meta.append(tags);
   const which=E('label','ls-label','分类');const options=folderChoice(a.folder,[['','未分类']]);which.append(options);
   details.append(label,meta,which);
   details.append(E('p','ls-original','原文件 '+a.original));
   const link=E('a','file-act ls-download','保存到电脑');link.href=file(a,true);link.download=a.original;details.append(link);
   body.append(art,details);
   action('从列表移除',async()=>{
      if(!confirm('从本地素材列表移除这项？原文件会保留。'))return;
      await apply({op:'hide',keys:[a.key]},'keep');d.close();toast('已从本地列表移除，原文件保留。')
   },'ls-quiet');
   if(a.kind==='font')link.dataset.stockFont='true';
   action('保存修改',async()=>{
     await apply({op:'mark',keys:[a.key],title:title.value,tags:tags.value.split(/[，,；;\n]/).map(t=>t.trim()).filter(Boolean),folder:options.value},'keep');
     d.close();toast('已更新本地素材。')
   });d.showModal()
 }
 async function send(a){
    if(!window.suiteStockAdd)throw Error('请从联合工作台打开素材库。');
    await window.suiteStockAdd(a.key,a.original,a.kind);
    toast('已加入素材架 · '+a.name)
 }
 function card(a,discovery=false){
   const wrap=E('article','ls-card');wrap.dataset.localKey=a.key;wrap.dataset.kind=a.kind;
   wrap.draggable=!discovery;const open=B('','ls-open',()=>view(a));open.setAttribute('aria-label','预览 '+a.name);
   const art=E('div','ls-art ls-'+a.kind);art.append(picture(a),E('small','ls-ext',a.ext.toUpperCase()));
   const display=(a.owner&&/^\d/.test(a.name)&&a.automatic?a.owner+' · ':'')+a.name;const title=E('strong','ls-title',display);title.title=display;
   const sub=E('span','ls-sub',a.category);sub.title=a.category;open.append(art,title,sub);wrap.append(open);
   const mark=E('div','ls-card-foot');
   const badge=E('span','ls-note',discovery?'本地素材':originLabel(a));mark.append(badge);
   if(a.kind!=='font'){
     const add=B('＋ 素材架','ls-add',safe(async()=>{add.disabled=true;try{await send(a);add.textContent='已加入'}finally{add.disabled=false}}));
     add.setAttribute('aria-label','加入素材架 '+a.name);mark.append(add);
   }
   wrap.append(mark);
   const fav=B('','ls-star',()=>{
     toggleFavorite({...a,feed:'local',vault:true,canSave:true,publisher:'本地素材'});paintFav()
   });
   function paintFav(){
     const marked=!!favorites['local:'+a.key];
     fav.textContent=marked?'★':'☆';fav.setAttribute('aria-pressed',String(marked));
     fav.setAttribute('aria-label',(marked?'取消收藏 ':'收藏 ')+a.name)
   }
   paintFav();wrap.append(fav);
   if(!discovery){
     const check=E('input','ls-tick');check.type='checkbox';check.checked=selected.has(a.key);check.setAttribute('aria-label','选择 '+a.name);
     wrap.classList.toggle('checked',check.checked);
     check.onchange=()=>{check.checked?selected.add(a.key):selected.delete(a.key);wrap.classList.toggle('checked',check.checked);drawSelection()};
     wrap.append(check);
     wrap.ondragstart=e=>{dragging=selected.has(a.key)?[...selected]:[a.key];e.dataTransfer.setData('application/x-langye-local',a.key);e.dataTransfer.effectAllowed='move'};
     wrap.ondragend=()=>{dragging=[];slot.querySelectorAll('.ls-over').forEach(el=>el.classList.remove('ls-over'))}
   }
   return wrap
 }
 function drawSelection(){
   bulk.hidden=!selected.size;by('lsSelected').textContent='已选 '+selected.size+' 项'
 }
 function draw(){
   if(!data)return;
   const recycle=by('lsRecycle');recycle.hidden=!data.hidden?.length;recycle.textContent='已移出 '+(data.hidden?.length||0);
   mountTree();drawSelection();
   const folder=currentFolder(),label=folder?labelFor(folder):groups.find(([id])=>id===current)?.[1]||'全部本地';
   const title=by('lsTitle');title.textContent=label;title.title=label;
   const filtered=items.filter(a=>{
     if(current==='unfiled')return !a.folder;
     if(current==='owned')return a.origin==='import';
     if(current==='agent')return a.origin==='agent'||a.origin==='directory'||a.origin==='hero';
     return current==='all'||a.folder===current||a.parent===current
   }).filter(a=>match(a,them.value));
   const sections=by('lsKinds');sections.replaceChildren();
   for(const [id,name]of Object.entries(types)){
     const n=filtered.reduce((n,a)=>n+Number(id==='all'||a.kind===id),0);
     const btn=B(name+' '+n,'ls-kind',()=>{kind=id;selected.clear();limit=48;draw()});
     btn.setAttribute('aria-pressed',String(kind===id));btn.setAttribute('aria-label',name);sections.append(btn)
   }
   shown=filtered.filter(a=>kind==='all'||a.kind===kind);
   if(by('lsSort').value==='name')shown.sort((a,b)=>a.name.localeCompare(b.name,'zh-CN',{numeric:true}));
   by('lsCount').textContent=shown.length.toLocaleString()+' 项';
   const tools=by('lsCommands');tools.replaceChildren();
   if(folder){
     if(!folder.parent)tools.append(B('＋ 子分类','',()=>editFolder(null,current)));
     tools.append(B('编辑分类','',()=>editFolder(folder)),B('移除分类','',()=>removeCategory(folder)))
   }
   if(shown.length)tools.append(B('全选','',()=>{for(const r of shown)selected.add(r.key);draw()}));
   grid.replaceChildren(...shown.slice(0,limit).map(a=>card(a)));
   if(!shown.length){
     const empty=E('section','ls-empty'),filtered=Boolean(them.value.trim())||kind!=='all';
     empty.append(E('strong','',filtered?'没有匹配的素材':'这里还没有素材'),E('p','',filtered?'试试文件名、标签或分类名。':'拖入图片、视频、音频或字体，也可以直接导入文件夹。'));
     empty.append(B(filtered?'清除筛选':'选择素材','ls-mainbtn',()=>filtered?selectView(current):importer()));grid.append(empty)
   }
   by('lsMore').hidden=shown.length<=limit;
 }
 function importer(list=null,folder){
    const {d,body,action,info}=dlg('导入本地素材');
    const dest=folderChoice(folder||currentFolder()?.id||'auto',[['auto','自动分类 · 按游戏与类型'],['tree','按文件夹分组'],['none','先放入未分类']]);
    const label=E('label','ls-label','导入到');label.append(dest);body.append(label);
    body.append(E('p','','文件会复制到当前素材库，原件保留。已有大图库可用「关联目录」，无需复制。'));
    if(list){
      info.textContent='已选 '+list.length+' 个文件';
      action('取消',()=>d.close(),'ls-quiet');
      action('开始导入',()=>{d.close();return upload(list,dest.value)})
    }else{
      const pick=dirs=>{
        const f=E('input');f.type='file';f.multiple=true;f.hidden=true;
        if(dirs)f.webkitdirectory=true;
        else f.accept='.png,.jpeg,.jpg,.webp,.gif,.bmp,.avif,.mp4,.mov,.webm,.mkv,.m4v,.avi,.wav,.aac,.mp3,.flac,.ogg,.opus,.m4a,.ttf,.ttc,.otf';
        f.onchange=()=>{const files=Array.from(f.files).map(f=>({file:f,dirs:(f.webkitRelativePath||'').split('/').slice(0,-1)}));if(!files.length)return;d.close();safe(upload)(files,dest.value)};
        body.append(f);f.click()
      };
      action('选择文件夹',()=>pick(true),'ls-quiet');action('选择文件',()=>pick(false))
    }
    d.showModal()
 }
 let uploading=false;
 async function upload(list,folder){
   if(uploading)throw Error('上一批尚在导入，请稍候。');
   uploading=true;by('lsImport').disabled=true;
   const fails=[];let i=0,finished=0,dupes=0,last='';
   try{
     async function worker(){
       while(i<list.length){
          const {file,dirs}=list[i++];notice('正在导入 '+(finished+1)+' / '+list.length+' · '+file.name);
          try{
            const result=await call('import?'+new URLSearchParams({folder,name:file.name,dirs:dirs.join('/')}),{method:'POST',headers:{'X-Ly-Stock':'manage','Content-Type':'application/octet-stream'},body:file});
            if(result.duplicate)dupes++;
            last=result.id
          }catch(err){fails.push(file.name+' · '+err.message)}
          finished++
       }
     }
     await Promise.all(Array.from({length:Math.min(3,list.length)},worker));
     await catalog(true);notifyChange();
     if(last)selectView(categories.some(c=>c.id===folder)?folder:folder==='none'?'unfiled':'owned');
     notice('新增 '+(finished-fails.length-dupes)+' 项'+(dupes?' · 已有 '+dupes+' 项':'')+(fails.length?' · 跳过 '+fails.length+' 项　'+fails.slice(0,2).join('，'):''),!!fails.length)
   }finally{uploading=false;by('lsImport').disabled=false}
 }
 async function walk(entry,dirs,files){
   if(!entry||entry.name.startsWith('.'))return;
   if(entry.isFile){const f=await new Promise((ok,fail)=>entry.file(ok,fail));files.push({file:f,dirs});return}
   if(entry.isDirectory){
     const reader=entry.createReader();
     while(true){const part=await new Promise((ok,fail)=>reader.readEntries(ok,fail));if(!part.length)return;for(const sub of part)await walk(sub,[...dirs,entry.name],files)}
   }
 }
 const dropExternal=safe(async(e,dest)=>{
    const raw=Array.from(e.dataTransfer.files),tree=Array.from(e.dataTransfer.items||[]).map(i=>i.webkitGetAsEntry?.()).filter(Boolean),files=[];
    if(tree.length)for(const entry of tree)await walk(entry,[],files);
    else files.push(...raw.map(file=>({file,dirs:[]})));
    if(files.length)importer(files,dest)
 });
 slot.ondragover=e=>{if(e.dataTransfer.types.includes('Files')){e.preventDefault();grid.classList.add('ls-wait')}};
 slot.ondragleave=e=>{if(!slot.contains(e.relatedTarget))grid.classList.remove('ls-wait')};
 slot.ondrop=e=>{grid.classList.remove('ls-wait');if(e.dataTransfer.types.includes('Files')){e.preventDefault();dropExternal(e)}};
 by('lsNew').onclick=by('lsAddTop').onclick=()=>editFolder();
 by('lsToggle').onclick=()=>slot.classList.toggle('ls-open-rail');
 by('lsImport').onclick=()=>importer();
 by('lsFolders').onclick=safe(async()=>{
   if(!window.suiteStockFolders)throw Error('请在联合工作台里打开「关联目录」。');
   const result=await window.suiteStockFolders();
   if(result?.error)throw Error(result.error);
   await refresh(true);notifyChange()
 });
 by('lsRecycle').onclick=()=>{
    const {d,body}=dlg('已移出的本地素材');
    for(const a of data.hidden||[]){
      const line=E('div','ls-line');line.append(E('strong','ls-folder-label',a.name),B('恢复','ls-quiet',safe(async()=>{
        await apply({op:'restore',keys:[a.key]},'all');line.remove();if(!body.children.length)d.close()
      })));body.append(line)
    }
    d.showModal()
 };
 by('lsReload').onclick=()=>refresh(true);
 by('lsMore').onclick=()=>{limit+=48;draw()};
 by('lsSort').onchange=draw;
 by('lsCancel').onclick=()=>{selected.clear();draw()};
 by('lsMove').onclick=()=>move([...selected]);
 by('lsAuto').onclick=safe(async()=>{
    const keys=[...selected];if(!keys.length)return;
    if(!confirm('按游戏、文件夹和素材类型重新分类这 '+keys.length+' 项？仅调整分类，原文件不变。'))return;
    await apply({op:'auto',keys},'all');notice('已自动整理 '+keys.length+' 项。')
 });
 let filterTimer;
 them.oninput=()=>{clearTimeout(filterTimer);filterTimer=setTimeout(()=>{limit=48;selected.clear();draw()},95)};
 document.addEventListener('keydown',e=>{
   if(!slot.hidden&&e.key==='/'&&!document.querySelector('dialog[open]')&&!['INPUT','TEXTAREA'].includes(e.target.tagName)){
     e.preventDefault();e.stopImmediatePropagation();them.focus()
   }
 },true);
 async function discover(s){
   await catalog();
   const all=items.filter(a=>{
     const gameOK=!s.game||s.game===a.game||(!a.game&&match(a,s.game))||(!a.game&&a.owner&&s.owner===a.owner);
     if(!gameOK||s.platform&&a.platform&&s.platform!==a.platform||s.alpha&&!a.alpha||s.group&&a.group!==s.group)return false;
     if(!AssetTaxonomy.matches(a,s.kind,a.group))return false;
     if(s.owner&&!match(a,s.owner)||s.lane&&!AssetTaxonomy.characterMatches(a,'',s.lane))return false;
     return s.raw&&match(a,s.raw)||match(a,s.text||'')
   });
   const counts={};for(const row of all)counts[row.group]=(counts[row.group]||0)+1;
   return {items:all.slice(0,48).map(a=>({...a,vault:true,canSave:true,feed:'local'})),total:all.length,counts}
 }
 let lastMatch='',lastSection=null;
 function results(rows,count,s){
   const matchKey=JSON.stringify([s.raw,count,rows.slice(0,4).map(a=>[a.key,a.category,a.name,!!favorites['local:'+a.key]])]);
   if(lastSection&&lastMatch===matchKey)return lastSection;
   lastMatch=matchKey;
   const section=E('section','ls-found result-section'),head=E('div','section-title');
   head.append(E('h3','','本地素材 · '+count),B('查看全部本地素材','browse-group',()=>enter(s.raw||s.text||'')));
   const media=E('div','ls-found-grid');
   for(const a of rows.slice(0,4))media.append(card(a,true));
   section.append(head,media);lastSection=section;return section
 }
 const portal=E('section','ls-local-home');portal.id='lsHome';portal.hidden=true;
 by('platforms').after(portal);
 const homeReady=()=>!by('catalogMain').hidden&&slot.hidden&&page.game==='全部游戏'&&page.kind==='all'&&page.category==='全部素材'&&!page.group&&!page.owner&&!by('q').value.trim()&&page.origin==='all';
 async function openCategory(id){
   await enter('');if(data&&categories.some(c=>c.id===id))selectView(id)
 }
 async function home(){
    portal.hidden=!homeReady();
    if(portal.hidden)return;
    try{
       await catalog();
       if(!homeReady()){portal.hidden=true;return}
       const roots=categories.filter(c=>!c.parent&&c.custom);
       const signature=JSON.stringify([data.revision,roots.map(c=>[c.id,c.name]),items.length]);
       if(portal.dataset.last===signature)return;
       portal.dataset.last=signature;portal.classList.toggle('has-topics',roots.length>0);
       const label=E('strong','ls-topic-heading','本地大类');
       const add=B('＋ 新建本地大类','ls-home-add',safe(async()=>{
          await enter('');editFolder()
       }));
       const bar=E('div','ls-home-items');
       for(const c of roots){
         const list=items.filter(a=>a.parent===c.id||a.folder===c.id);
         const b=B('','ls-home-tile',()=>openCategory(c.id));b.setAttribute('aria-label','打开本地大类 '+c.name);
         const thumb=list.find(a=>a.kind==='image'||a.kind==='video');
         if(thumb)b.append(picture(thumb));
         else b.append(E('i','ls-home-folder'));
         const title=E('span','ls-local-title');title.append(E('strong','',c.name),E('small','','仅本机 · '+list.length+' 项'));b.append(title);bar.append(b)
       }
       if(!roots.length)bar.append(E('span','ls-home-message','按自己的项目或题材分类，仅在本机保存'));
       portal.replaceChildren(label,bar,add);
    }catch(e){portal.hidden=true}
 }
 new MutationObserver(()=>home()).observe(by('games'),{childList:true});
 by('q').addEventListener('input',()=>{if(by('q').value.trim())portal.hidden=true});
 window.addEventListener('hashchange',()=>{if(location.hash==='#local-stock')enter()});
 if(location.hash==='#local-stock')queueMicrotask(()=>enter());

 return {enter,leave,discover,results,card,refresh,home};
})();
