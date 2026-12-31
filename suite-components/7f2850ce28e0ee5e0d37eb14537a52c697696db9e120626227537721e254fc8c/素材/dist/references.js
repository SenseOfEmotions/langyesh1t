'use strict';
window.References=(()=>{
  const storage='game-video-reference-notes-v1';
  let saved=[], current, generation=0, task=null, polling, probe;
  try{const rows=JSON.parse(localStorage.getItem(storage)||'[]');if(Array.isArray(rows))saved=rows.filter(r=>link(r.url)&&Array.isArray(r.marks));}catch{}
  function link(text){return window.LibraryDownloads.link(text)}
  function stamp(n){
    const ms=Math.max(0,Math.round((Number(n)||0)*1000)),s=Math.floor(ms/1000);
    const two=value=>String(value).padStart(2,'0');
    return (s>=3600?Math.floor(s/3600)+':':'')+two(Math.floor(s/60)%60)+':'+two(s%60)
      +(ms%1000?'.'+String(ms%1000).padStart(3,'0'):'');
  }
  function seconds(text){
    const s=text.trim();if(!s)return null;
    if(!/^\d{1,6}(?::[0-5]?\d){0,2}(?:\.\d{1,3})?$/.test(s))throw Error('时间请写成 00:18、01:02:30 或秒数');
    const n=s.split(':').reduce((v,t)=>v*60+Number(t),0);
    if(n>604800)throw Error('时间点超出范围');return n;
  }
  function platform(url){
    const u=new URL(url), h=u.hostname;
    if(/(?:^|\.)bilibili\.com$|^b23\.tv$|^bili2233\.cn$/.test(h))return 'B 站';
    if(/(?:^|\.)(?:ies)?douyin\.com$/.test(h))return '抖音';
    return h.replace(/^www\./,'');
  }
  function external(url,label,cls=''){
    const a=el('a',cls,label);a.href=url;a.target='_blank';a.rel='noopener noreferrer';return a;
  }
  function storeRows(rows){
    try{localStorage.setItem(storage,JSON.stringify(rows));saved=rows;return true;}
    catch{toast('浏览器存储空间不足，参考单未保存');return false;}
  }
  function remember(marks){
    const old=saved.find(r=>r.url===current.url);
    const record={url:current.url,origin:current.origin||current.url,title:current.title,game:current.game||old?.game||'',marks:marks??old?.marks??[]};
    return storeRows([record,...saved.filter(r=>r.url!==record.url)]);
  }
  const post=(name,data,signal)=>api('/api/references/'+name,{method:'POST',headers:{'Content-Type':'application/json','X-Library-Action':'reference'},body:JSON.stringify(data),signal});
  function queryFromCatalog(){return [...new Set([page.game==='全部游戏'?'':page.game,page.platform,page.owner,$('q').value.trim()].filter(Boolean))].join(' ');}
  function open(value,inspect=false,meta={}){
    if($('homeVideoResult').contains($('refResult'))){
      $('refWork').append($('refResult'),$('refTask'));$('homeVideoResult').hidden=true;
    }
    $('refMarkers').open=true;stopSound();$('catalogMain').hidden=true;$('referenceMain').hidden=false;
    for(const id of ['allGames','favorites','referenceTab'])$(id).setAttribute('aria-current',id==='referenceTab'?'page':'false');
    if(value!==undefined){$('refInput').value=value;if(inspect)load(value,meta);else browse();}
    else if(current&&!$('refPlayer').firstChild)load(current.url,current);
    renderBoard();window.scrollTo({top:0});$('refInput').focus({preventScroll:true});
  }
  function home(value,meta={}){
    const url=link(value),error=$('homeVideoError');
    if(!url){error.textContent='请粘贴含有网址的分享文案，或完整的视频链接。';error.hidden=false;return;}
    error.hidden=true;$('refMarkers').open=false;stopSound();
    const slot=$('homeVideoResult');slot.append($('refResult'),$('refTask'));slot.hidden=false;
    $('homeVideoInput').value=value;
    load(value,meta);
  }
  function closeHome(){
    generation++;probe?.abort();current=null;
    $('refPlayer').replaceChildren();$('refResult').hidden=true;$('homeVideoResult').hidden=true;
    $('refWork').append($('refResult'),$('refTask'));
  }
  function leave(){
    if($('homeVideoResult').contains($('refResult')))closeHome();
    generation++;probe?.abort();
    $('referenceMain').hidden=true;$('catalogMain').hidden=false;$('referenceTab').setAttribute('aria-current','false');
    $('refPlayer').replaceChildren();
  }
  function browse(){
    generation++;probe?.abort();current=null;$('refPlayer').replaceChildren();$('refResult').hidden=true;$('refSearch').hidden=false;
    const raw=$('refInput').value.trim();
    const term=raw||'游戏剪辑';
    $('refGo').textContent=link(raw)?'解析链接':'查找参考';
    const links=$('refPlatforms');links.replaceChildren();
    for(const [name,host,href] of [
      ['抖音','douyin.com','https://www.douyin.com/search/'+encodeURIComponent(term)+'?type=video'],
      ['B 站','bilibili.com','https://search.bilibili.com/video?keyword='+encodeURIComponent(term)]
    ]){
      const a=external(href,'','ref-platform');const words=el('span','ref-platform-label');
      words.append(el('strong','',name),el('small','',host));a.append(words,el('span','ref-platform-action','搜索视频 ↗'));links.append(a);
    }
    const topics=$('refTopics');topics.replaceChildren();
    for(const name of ['击杀卡点','英雄出场','残局集锦','撤离高光','音效转场']){
      const b=el('button','',name);b.type='button';b.onclick=()=>{const game=page.game==='全部游戏'?'':page.game+' ';$('refInput').value=game+name;browse();};topics.append(b);
    }
  }
  function showResult(){
    const r=current;$('refSearch').hidden=true;$('refResult').hidden=false;
    $('refPlatform').textContent=platform(r.origin||r.url);$('refTitle').textContent=r.title;
    $('refMeta').textContent=[r.author,r.duration?stamp(r.duration):'',r.heights?.length?'最高 '+r.heights.at(-1)+'p':''].filter(Boolean).join(' · ');
    $('refMessage').textContent=r.message||'';$('refMessage').hidden=!r.message||r.message==='正在解析公开视频…';
    $('refSave').textContent=saved.some(x=>x.url===r.url)?'已收藏参考':'收藏参考';
    window.LibraryDownloads.original(r.url);
    $('refDownload').hidden=!r.ticket||!r.video&&!r.audio||(platform(r.url)==='抖音'&&!r.canSave);
    const select=$('refFormat'),before=select.value;select.replaceChildren();
    if(r.video)select.add(new Option(platform(r.url)==='抖音'?'视频 MP4 · 上方所选画质':'视频 MP4 · 推荐画质','best'));
    if(r.low)select.add(new Option('视频 MP4 · 最高 720p','720'));
    if(r.audio)select.add(new Option('仅音频 M4A','audio'));
    if([...select.options].some(o=>o.value===before))select.value=before;
    $('refDownloadBtn').disabled=!!task?.active;
    renderMarks();
  }
  async function load(value,meta={},refresh=false){
    const url=link(value);if(!url)return;
    const seq=++generation;probe?.abort();probe=new AbortController();
    const old=saved.find(r=>r.url===url);
    current={url,origin:link(meta.origin)||old?.origin||url,title:meta.title||old?.title||platform(url)+' 视频',game:meta.game||old?.game||'',message:'正在解析公开视频…'};
    $('refInput').value=url;$('refGo').textContent='重新解析';$('refClip').open=false;
    $('refTime').value='00:00';$('refText').value='';$('refStart').value='';$('refEnd').value='';$('refPlayer').replaceChildren();
    $('refFiles').replaceChildren();$('refLinkStatus').textContent='';$('refOnlineLinks').hidden=true;showResult();
    const dy=platform(url)==='抖音';
    window.LibraryDownloads.activity(dy?'正在识别抖音作品':'正在解析媒体',probe.signal);
    if(!dy&&playerSource(current))preview();
    if(dy){
      try{
        $('refLinkStatus').textContent='正在识别抖音分享链接…';
        const resolved=await post('resolve-share',{url,refresh},probe.signal);
        if(seq!==generation)return;
        current.url=resolved.url;
        window.LibraryDownloads.original(current.url);
        void fetchLinks(seq,null,refresh);
      }catch(e){
        if(seq!==generation)return;
        current.message='没有识别到单条公开作品。请检查分享链接，或粘贴作品页地址。';
        window.LibraryDownloads.activity('');
        $('refLinkStatus').textContent='';showResult();return;
      }
    }
    try{
      const data=await post('inspect',{url:current.url,refresh},probe.signal);if(seq!==generation)return;
      // Use the canonical URL for shared short links, retaining a catalog item's original source.
      const canonical=link(data.url)||url;
      const original=meta.origin||old?.origin;
      const former=saved.find(r=>r.url===url), prior=saved.find(r=>r.url===canonical);
      if(former&&url!==canonical){
        const marks=[...(former.marks||[]),...(prior?.marks||[])].filter((m,i,all)=>all.findIndex(x=>x.id===m.id)===i);
        storeRows([{...former,marks,url:canonical,origin:original===url||!original?canonical:original},...saved.filter(r=>r.url!==url&&r.url!==canonical)]);
      }
      Object.assign(current,data,{url:canonical,origin:original&&original!==url?original:canonical,title:meta.title||data.title||current.title,message:data.notice||''});
    }catch(e){if(seq!==generation)return;current.message='暂未取得作品信息';}
    if(seq===generation){
      showResult();renderBoard();
      if(platform(current.url)!=='抖音'&&!$('refPlayer').firstChild&&playerSource(current))preview();
      if(!dy)fetchLinks(seq,current.links,refresh);
    }
  }
  async function fetchLinks(seq,known,force=false){
    current.canSave=false;
    window.LibraryDownloads.activity(platform(current.url)==='抖音'?'正在核对画质和可保存文件':'正在核对文件',probe.signal);
    if(platform(current.url)==='抖音')$('refDownload').hidden=true;
    const status=$('refLinkStatus'),list=$('refFiles'),refresh=$('refOnlineLinks');
    const dy=platform(current.url)==='抖音';
    list.replaceChildren();refresh.hidden=true;
    status.textContent=dy?'正在核对作品页和播放器的可保存画质…':'正在获取文件链接…';
    const box=$('refPlayer');
    const showFallback=()=>{if(seq===generation&&!box.querySelector('video,audio,iframe')&&playerSource(current))preview();};
    const fallbackTimer=setTimeout(showFallback,6500);
    try{
      const data=known?.length?{links:known}:await post('links',{url:current.url,refresh:force},probe.signal);
      if(seq!==generation)return;
      const files=(data.links||[]).filter(f=>/^https?:\/\//i.test(f.url));
      const embedded=MediaPreview.official(data.embed);
      if(embedded&&!box.querySelector('video,audio,iframe'))MediaPreview.showEmbed(box,embedded,current.title);
      if(dy&&data.quality){
        current.canSave=files.some(f=>f.stream);
        showResult();
        status.textContent=current.canSave?'已核对文件画质 · 链接过期可刷新':'仅供预览';
        if(!files.length)showFallback();
        window.DouyinQuality.render(list,box,files,data.quality,{title:current.title,source:current.url});
        return;
      }
      if(!files.length)throw Error('原站暂未提供公开文件链接。');
      status.textContent='原站文件链接 · 到期可刷新';
      window.AssetLinks.renderFiles(list,box,files,{auto:!box.querySelector('iframe,video,audio,img'),onError:()=>{
        box.replaceChildren();
        const embed=MediaPreview.official(current.url);
        if(embed)MediaPreview.showEmbed(box,embed,current.title);
        if(!box.firstChild)box.append(el('p','preview-note','来源暂未提供可播放的格式。'));
      }});
    }catch(e){
      if(seq!==generation)return;
      showFallback();status.textContent=dy?window.DouyinQuality.problem(e,'暂时无法获取视频，请刷新链接或在原页核对作品。'):box.querySelector('iframe,video,audio')?'来源暂未提供独立下载文件。':'原站未返回可播放的公开媒体，请稍后重试。';
    }finally{clearTimeout(fallbackTimer);if(seq===generation){window.LibraryDownloads.activity('');refresh.hidden=false;}}
  }
  function playerSource(r,at=0){
    const u=new URL(r.url);
    const embed=MediaPreview.official(r.url,at);
    if(embed)return {kind:'iframe',url:embed};
    if(/\.(?:mp4|webm|mov|m4v|m3u8)$/i.test(u.pathname))return {kind:'video',url:u.href};
    if(/\.(?:mp3|m4a|ogg|wav|flac|aac)$/i.test(u.pathname))return {kind:'audio',url:u.href};
    return null;
  }
  function preview(at=0){
    const box=$('refPlayer'),active=box.querySelector('video,audio');
    if(active&&active.readyState>=1){active.currentTime=at;return;}
    const p=playerSource(current,at);if(!p)return;
    if(p.kind==='iframe')MediaPreview.showEmbed(box,p.url,current.title);
    else MediaPreview.showFile(box,{url:p.url,kind:p.kind});
  }
  $('refPlayer').addEventListener('timeupdate',e=>{
    if(!current||!$('refPlayer').contains(e.target)||$('refText').value.trim()||
       [$('refTime'),$('refText')].includes(document.activeElement))return;
    $('refTime').value=stamp(e.target.currentTime);
  },true);
  function renderMarks(){
    const box=$('refMarkList');box.replaceChildren();
    const rec=saved.find(r=>r.url===current.url);
    for(const m of [...rec?.marks||[]].sort((a,b)=>a.time-b.time)){
      const row=el('div','ref-mark');
      const time=el('button','ref-code',stamp(m.time));time.title='查看这个时间点';time.onclick=()=>{const isDouyin=platform(current.url)==='抖音';$('refTime').value=stamp(m.time);preview(m.time);if(isDouyin&&$('refPlayer').querySelector('iframe'))toast('请在抖音播放器中拖到 '+stamp(m.time));};
      const remove=el('button','ref-remove','移除');remove.setAttribute('aria-label','移除笔记 '+stamp(m.time));remove.onclick=()=>{if(remember(rec.marks.filter(i=>i.id!==m.id))){renderMarks();renderBoard();}};
      row.append(time,el('span','',m.text),remove);box.append(row);
    }
  }
  function renderBoard(){
    const box=$('refList');box.replaceChildren();$('refExport').hidden=!saved.length;
    if(!saved.length){box.append(el('p','ref-empty','收藏参考或记下时间点后，可以在这里回看。'));return;}
    for(const r of saved){
      const row=el('div','ref-saved');const b=el('button','ref-saved-open');
      b.append(el('strong','',r.title),el('small','',[r.game,platform(r.origin||r.url),r.marks.length+' 个时间点'].filter(Boolean).join(' · ')));
      b.onclick=()=>open(r.url,true,r);
      const remove=el('button','ref-remove','移除');remove.setAttribute('aria-label','移除参考 '+r.title);
      remove.onclick=()=>{if(storeRows(saved.filter(item=>item.url!==r.url))){renderBoard();if(current)showResult();}};
      row.append(b,remove);box.append(row);
    }
  }
  function exportCSV(){
    const rows=[['游戏','标题','平台','来源','时间点','备注']];
    for(const r of saved)for(const m of r.marks.length?r.marks:[null])rows.push([r.game,r.title,platform(r.origin||r.url),r.origin||r.url,m?stamp(m.time):'',m?.text||'']);
    const cell=v=>{let s=String(v??'');if(/^[\s]*[=+@\-\t\r]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
    const url=URL.createObjectURL(new Blob(['\ufeff'+rows.map(r=>r.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
    const a=el('a');a.href=url;a.download='视频参考单.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  function updateTask(message,active){
    task.active=active;$('refTask').hidden=false;$('refTaskTitle').textContent=task.title;$('refTaskStatus').textContent=message;
    $('refCancel').hidden=!active||!task.id;$('refDownloadBtn').disabled=active;
  }
  async function poll(){
    const job=task;
    try{
      const s=await api('/api/references/status?id='+job.id);if(task!==job||!job.active)return;
      job.misses=0;
      if(s.state==='working'){updateTask(s.stage+(s.received?' · '+(s.received/1048576).toFixed(1)+' MB':''),true);polling=setTimeout(poll,900);return;}
      if(s.state==='ready'){
        updateTask('已完成转换，正在保存到电脑…',true);
        $('refCancel').hidden=true;
        const a=$('refFile');a.href='/api/references/file?id='+job.id+'&keep=1';a.hidden=false;
        const result=await window.LibraryDownloads.save(a);
        if(task===job)updateTask(result?'文件已保存，可继续发送到素材架。':'请检查下载目录，也可以再次保存。',false);
        return;
      }
      updateTask(s.stage||'下载任务已结束',false);
    }catch(e){if(task===job&&job.active){
      if(++job.misses<5){updateTask('正在重新连接下载任务…',true);polling=setTimeout(poll,1800);}
      else updateTask(e.message,false);
    }}
  }
  async function start(){
    if(!current?.ticket||task?.active)return;
    if(platform(current.url)==='抖音'&&$('refFormat').value==='best'&&!$('refClip').open){
      const file=$('refFiles').querySelector('.dy-actions a[download]');
      if(file){file.click();return}
      toast('请先选择已核对的公开文件。');return;
    }
    let start=null,end=null;
    try{if($('refClip').open){start=seconds($('refStart').value);end=seconds($('refEnd').value);
      if(end!==null&&end<=(start||0))throw Error('终点需要晚于起点');}}
    catch(e){toast(e.message);return;}
    task={title:current.title,active:true,misses:0};$('refFile').hidden=true;updateTask('正在准备…',true);
    try{const job=await post('start',{ticket:current.ticket,mode:$('refFormat').value,start,end});task.id=job.id;await poll();}
    catch(e){updateTask(e.message,false);}
  }
  $('refCancel').onclick=async()=>{
    const job=task;if(!job?.active||!job.id||job.cancelling)return;
    job.cancelling=true;
    try{
      await post('cancel',{id:job.id});
      if(task!==job||!job.active)return;
      clearTimeout(polling);updateTask('已取消',false);
    }catch(e){if(task===job&&job.active)toast(e.message)}
    finally{job.cancelling=false}
  };
  $('refFile').onclick=()=>{setTimeout(()=>{if(task?.id)api('/api/references/status?id='+task.id).then(s=>{if(s.state==='sent'){$('refFile').hidden=true;updateTask('已交给浏览器下载，可按 Ctrl + J 查看位置。',false);}}).catch(()=>{});},1800);};
  $('homeVideoForm').onsubmit=e=>{e.preventDefault();home($('homeVideoInput').value);};
  $('homeVideoClose').onclick=()=>{closeHome();$('homeVideoInput').focus();};
  $('refForm').onsubmit=e=>{e.preventDefault();const value=$('refInput').value;if(link(value))load(value,{},true);else{browse();$('refPlatforms').querySelector('a')?.focus();}};
  $('refInput').oninput=()=>{browse();if(link($('refInput').value)){$('refSearch').hidden=true;$('refGo').textContent='解析链接';}};
  $('refMarkForm').onsubmit=e=>{e.preventDefault();if(!current)return;
    try{const time=seconds($('refTime').value)??0, note=$('refText').value.trim();
      if(!note)return;if(current.duration&&time>current.duration)throw Error('时间点超出了视频时长');
      const marks=saved.find(r=>r.url===current.url)?.marks||[];
      if(remember([...marks,{id:crypto.randomUUID(),time,text:note}])){$('refText').value='';showResult();renderBoard();}
    }catch(e){toast(e.message);}
  };
  $('refOnlineLinks').onclick=()=>{if(current)fetchLinks(generation,null,true);};
  $('refSave').onclick=()=>{if(!current)return;if(remember()){showResult();renderBoard();toast('已保存到我的参考单');}};
  $('refDownloadBtn').onclick=start;$('refExport').onclick=exportCSV;
  $('refHelper').onclick=()=>$('refHelp').showModal();
  $('referenceTab').onclick=()=>{const q=queryFromCatalog();if(q&&!link(q)&&$('referenceMain').hidden)open(q);else if(!current&&!$('refInput').value)open('');else open();};
  $('findReferences').onclick=()=>open(queryFromCatalog());
  function fromAsset(a){open(a.mediaUrl||a.source,true,{title:a.name,origin:a.source,game:a.game});}
  function fromHelper(){if(!location.hash.startsWith('#reference='))return;const value=new URLSearchParams(location.hash.slice(1)).get('reference');history.replaceState(null,'',location.pathname+location.search);if(link(value)){if($('catalogMain').hidden)leave();home(value);}}
  window.addEventListener('hashchange',fromHelper);fromHelper();
  return {open,home,leave,link,fromAsset};
})();

