'use strict';
const coverRefPicker=(()=>{
 const aspects={layout:'排版',type:'字体',color:'配色',accents:'装饰'};
 let dialog=null,records=[],picks=new Map(),accept=null,uploading=false,zoom='',query='',session=0;
 const copy=value=>structuredClone(Array.isArray(value)?value:[]);
 const thumb=(id,large=false)=>'/api/cover-references/'+encodeURIComponent(id)+'/'+(large?'image':'thumb');
 function bind(button,get,set){
   if(!button)return;
   const label=()=>{const n=(get()||[]).length;button.textContent=n?'封面参考 · '+n+' 张':'＋ 封面参考'};
   const choose=files=>open(get(),next=>{set(next);label()},files);
   label();button.onclick=()=>choose([]);bindFileDrop(button,choose);
 }
 function create(){
   dialog=document.createElement('dialog');dialog.className='cover-ref-dialog';dialog.setAttribute('aria-labelledby','crTitle');
   document.body.append(dialog);
   dialog.innerHTML='<div class="cr-shell"><header class="cr-header"><h2 id="crTitle">封面参考</h2><button type="button" class="small" data-cr-close aria-label="关闭封面参考">关闭</button></header>'+
     '<div class="cr-scroll"><p id="crHint" class="hint"></p><input type="file" accept="image/png,image/jpeg,image/webp,image/bmp,image/gif,image/avif" multiple hidden id="crFiles">'+
     '<button type="button" class="cr-drop" id="crDrop"><strong>＋ 上传封面参考</strong><span>也可以把图片拖到这里，或直接粘贴截图</span></button>'+
     '<p class="cr-status" id="crStatus" role="status"></p><input id="crSearch" type="search" aria-label="搜索封面参考" placeholder="搜索参考图" hidden>'+
     '<div id="crGrid" class="cr-grid"></div><div id="crSettings"></div></div>'+
     '<footer class="cr-footer"><span id="crCount"></span><button type="button" class="primary" id="crApply"></button></footer></div>'+
     '<div class="cr-zoom" hidden><button class="small" type="button" data-cr-back>返回图库</button><img alt="参考图大图"></div>';
   const files=dialog.querySelector('#crFiles'),drop=dialog.querySelector('#crDrop');
   drop.onclick=()=>files.click();files.onchange=async()=>{await upload(files.files);files.value=''};
   bindFileDrop(drop,upload);
   dialog.onpaste=ev=>{const images=Array.from(ev.clipboardData?.items||[]).filter(x=>x.kind==='file'&&x.type.startsWith('image/')).map(x=>x.getAsFile()).filter(Boolean);
     if(images.length){ev.preventDefault();upload(images)}};
   dialog.querySelector('#crSearch').oninput=ev=>{query=ev.target.value.trim().toLowerCase();render()};
   dialog.onclick=ev=>{
     const b=ev.target.closest('button');if(!b)return;const d=b.dataset;
     if('crBack' in d){preview('');return}
     if('crClose' in d){dialog.close();return}
     if('crZoom' in d){preview(d.crZoom);return}
     if('crPick' in d){toggle(d.crPick);return}
     if('crAspect' in d){const pick=picks.get(d.id);if(!pick)return;
       const a=d.crAspect;pick.aspects=!a?[]:pick.aspects.includes(a)?pick.aspects.filter(v=>v!==a):Object.keys(aspects).filter(v=>v===a||pick.aspects.includes(v));
       render();return}
   };
   dialog.oninput=ev=>{const id=ev.target.dataset.crNote;if(id&&picks.has(id))picks.get(id).note=ev.target.value};
   dialog.querySelector('#crApply').onclick=()=>{if(uploading)return;const save=accept,result=copy([...picks.values()]);dialog.close();if(save)save(result)};
   dialog.addEventListener('cancel',ev=>{if(zoom){ev.preventDefault();preview('')}});
   window.addEventListener('hashchange',()=>{if(dialog.open)dialog.close()});
 }
 function preview(id){
   zoom=id;const box=dialog.querySelector('.cr-zoom');box.hidden=!id;
   if(id){box.querySelector('img').src=thumb(id,true);box.querySelector('button').focus()}
   else {box.querySelector('img').removeAttribute('src');dialog.querySelector('#crDrop').focus()}
 }
 function toggle(id){
   if(!accept){preview(id);return}
   if(picks.has(id))picks.delete(id);else picks.set(id,{id,aspects:[],note:''});
   render();
 }
 function render(){
   const apply=dialog.querySelector('#crApply'),count=dialog.querySelector('#crCount');
   apply.textContent=accept?'使用所选参考':'完成';apply.disabled=uploading;dialog.querySelector('#crDrop').disabled=uploading;
   count.textContent=accept?'本次已选 '+picks.size+' 张':'共 '+records.length+' 张';
   const search=dialog.querySelector('#crSearch');search.hidden=records.length<9&&!query;
   const shown=records.filter(m=>!query||m.name.toLowerCase().includes(query));
   dialog.querySelector('#crGrid').innerHTML=shown.map(m=>'<article class="cr-card'+(picks.has(m.id)?' picked':'')+'">'+
     '<button type="button" class="cr-image" data-cr-pick="'+m.id+'" aria-label="'+(accept?'选用 ':'查看 ')+e(m.name)+'" '+(accept?'aria-pressed="'+picks.has(m.id)+'"':'')+'>'+
     '<img loading="lazy" src="'+thumb(m.id)+'" alt="">'+(accept?'<span aria-hidden="true">'+(picks.has(m.id)?'✓':'+')+'</span>':'')+'</button>'+
     '<div><strong title="'+e(m.name)+'">'+e(m.name)+'</strong><button class="textbtn" type="button" data-cr-zoom="'+m.id+'" aria-label="放大 '+e(m.name)+'">放大</button></div></article>').join('')+
     (query&&!shown.length?'<p class="hint">没有匹配的参考图。</p>':'');
   const options=dialog.querySelector('#crSettings');
   if(!accept||!picks.size){options.replaceChildren();return}
   options.innerHTML='<h3>每张图参考什么</h3>'+[...picks.values()].map(p=>{
     const name=records.find(m=>m.id===p.id)?.name||'参考图';
     const buttons=Object.entries({'':'AI 自选',...aspects}).map(([k,v])=>'<button type="button" data-id="'+p.id+'" data-cr-aspect="'+k+'" aria-pressed="'+(k?p.aspects.includes(k):!p.aspects.length)+'">'+v+'</button>').join('');
     return '<div class="cr-choice"><img src="'+thumb(p.id)+'" alt=""><div><strong>'+e(name)+'</strong><div class="cr-aspects">'+buttons+'</div>'+
       '<input type="text" maxlength="300" data-cr-note="'+p.id+'" aria-label="'+e(name)+' 的参考要求" placeholder="想学哪处细节？选填" value="'+e(p.note)+'"></div></div>';
   }).join('');
 }
 async function open(initial=[],callback=null,dropped=[]){
   if(!dialog)create();const ticket=++session;accept=callback;zoom='';query='';uploading=false;records=[];
   picks=new Map(copy(initial).map(p=>[p.id,{id:p.id,aspects:p.aspects||[],note:p.note||''}]));
   dialog.querySelector('.cr-zoom').hidden=true;dialog.querySelector('#crSearch').value='';
   dialog.querySelector('#crTitle').textContent=accept?'选择封面参考':'封面参考库';
   dialog.querySelector('#crHint').textContent=accept?'从喜欢的封面借鉴设计，主画面和细节图取自这条成片。':'上传喜欢的封面，做片时可以反复选用。';
   const status=dialog.querySelector('#crStatus');status.textContent='正在读取参考图库…';render();if(!dialog.open)dialog.showModal();
   try{const rows=await api('/api/cover-references');if(ticket!==session)return;
     const added=new Set(records.map(x=>x.id));records=[...records,...rows.filter(m=>!added.has(m.id))];status.textContent='';render()}
   catch(err){if(ticket===session)status.textContent=err.message}
   if(dropped.length&&ticket===session&&dialog.open)await upload(dropped);
 }
 async function upload(files){
   if(uploading)return;const all=Array.from(files||[]);if(!all.length)return;
   const ticket=session,status=dialog.querySelector('#crStatus');uploading=true;render();let ok=0;const errors=[];
   for(const [i,file] of all.entries()){
     if(ticket!==session||!dialog.open)break;
     status.textContent='正在收录 '+(i+1)+' / '+all.length+' · '+file.name;
     try{
       const item=await uploadFile('/api/cover-references?'+new URLSearchParams({name:file.name}),file);
       if(ticket!==session)break;records=[item,...records.filter(x=>x.id!==item.id)];
       if(accept&&!picks.has(item.id))picks.set(item.id,{id:item.id,aspects:[],note:''});
       ok++;
     }catch(err){errors.push(file.name+'：'+err.message)}
   }
   if(ticket!==session)return;
   uploading=false;query='';dialog.querySelector('#crSearch').value='';render();
   status.textContent=(ok?'已收录 '+ok+' 张。':'')+errors.join(' ');
 }
 return {open,bind,copy,aspects};
})();
