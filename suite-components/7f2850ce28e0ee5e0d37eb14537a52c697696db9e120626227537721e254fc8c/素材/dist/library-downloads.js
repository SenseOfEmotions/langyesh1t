'use strict';
window.LibraryDownloads=(()=>{
  const active=new Map();
  const create=(name,text,cls)=>{
    const node=document.createElement(name);
    if(name==='button')node.type='button';
    if(cls)node.className=cls;
    if(text)node.textContent=text;
    return node;
  };
  const byId=id=>document.getElementById(id);
  const pretty=n=>n>=1048576?(n/1048576).toFixed(1)+' MB':Math.ceil(n/1024)+' KB';
  function link(value){
    const text=String(value||'').replace(/[\u200b-\u200d\ufeff]/g,'');
    let raw=text.match(/https?:\/\/[^\s<>"'，。；！、【】（）《》“”‘’]+/i)?.[0]?.replace(/[)\].,;!]+$/,'');
    if(!raw){
      const short=text.match(/(?:^|[\s（【：])((?:v|www)\.douyin\.com\/[\w/?=&-]+)/i)?.[1];
      if(!short)return '';
      raw='https://'+short;
    }
    try{
      const u=new URL(raw);
      if(!u.hostname.includes('.')||u.username||u.password)return '';
      u.hash='';
      if(u.hostname==='v.douyin.com'){
        const found=raw.match(/^https?:\/\/v\.douyin\.com\/[A-Za-z0-9_-]{3,96}\/?(?=[^\x00-\x7f]|$)/i);
        if(found)return found[0];
      }
      return u.href;
    }catch{return ''}
  }

  function post(route,input,signal){
    return fetch('/api/library/'+route,{method:'POST',signal,redirect:'error',cache:'no-store',
      headers:{'X-Library-Action':'save','Content-Type':'application/json'},body:JSON.stringify(input)});
  }
  async function openFolder(button){
    button.disabled=true;
    try{
      const res=await post('folder',{},AbortSignal.timeout(7000));
      if(!res.ok)throw Error((await res.json()).folder||'');
    }catch(e){
      const msg=create('span',e.message?.includes('\\')?'下载位置  '+e.message:'无法打开下载目录，请检查工作区。','ly-folder-note');
      button.parentElement.querySelector('.ly-folder-note')?.remove();
      button.after(msg);
    }finally{button.disabled=false}
  }
  function folderButton(){
    const b=create('button','打开下载目录','ly-open-folder');
    b.addEventListener('click',()=>openFolder(b));return b;
  }
  function outputFor(anchor){
    const slot=anchor.closest('dialog')||anchor.closest('#refTask')||anchor.closest('#refResult')||byId('homeVideo');
    const container=slot.querySelector('#linkOptions')||slot;
    let group=container.querySelector('.ly-saved-list');
    if(!group){
      group=create('div','','ly-saved-list');
      const choices=container.querySelector('#refFiles');
      if(choices)choices.after(group);else container.append(group);
    }
    const finished=group.querySelectorAll('.ly-save-state:not([aria-busy=true])');
    for(const item of [...finished].slice(0,-1))item.remove();
    const card=create('div','','ly-save-state');
    const label=create('strong','连接文件中…'),hint=create('span','','ly-path');
    const meter=create('progress');meter.max=1;meter.setAttribute('aria-label','下载进度');
    const cancel=create('button','取消','ly-stop');
    label.setAttribute('role','status');card.setAttribute('aria-busy','true');
    card.append(label,cancel,meter,hint);group.prepend(card);
    return {card,label,hint,meter,cancel};
  }
  async function receive(source,name,signal,progress){
    const response=await post('save',{source,name},signal);
    if(!response.ok)throw Error((await response.json()).error||'文件未保存。');
    const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
    let pending='';
    try{
      while(true){
        const {value,done}=await reader.read();
        if(done)break;
        const lines=(pending+value).split('\n');pending=lines.pop();
        for(const line of lines){
          if(!line)continue;
          const event=JSON.parse(line);
          if(event.error)throw Error(event.error);
          if(event.done&&event.bytes&&event.file&&event.folder)return event;
          progress(event);
        }
      }
    }finally{reader.releaseLock()}
    throw Error('没有收到保存结果，请先检查下载目录。');
  }
  async function save(anchor,{renew}={}){
    const source=anchor.getAttribute('href');
    if(active.has(source)){active.get(source).scrollIntoView?.({block:'nearest'});return}
    const name=anchor.download||'';
    const {card,label,hint,meter,cancel}=outputFor(anchor);
    if(name)hint.textContent=name;
    active.set(source,card);anchor.setAttribute('aria-busy','true');
    const stop=new AbortController();
    cancel.onclick=()=>{cancel.disabled=true;stop.abort()};
    let started=Date.now(),bytes=0,total=0;
    const paint=()=>{
      const time=Math.floor((Date.now()-started)/1000);
      label.textContent=bytes?'正在保存  '+pretty(bytes)+(total?' / '+pretty(total):''):'正在连接文件  '+time+' 秒';
      if(total)meter.value=bytes/total;
    };
    const timer=setInterval(paint,1000);
    try{
      const progress=event=>{({bytes,total}=event);paint()};
      let info;
      try{info=await receive(source,name,stop.signal,progress)}
      catch(error){
        if(!renew||error.message!=='地址已过期，请重新获取'||stop.signal.aborted)throw error;
        hint.textContent='链接已过期，正在核对同一作品和画质…';
        const fresh=await renew(stop.signal);
        if(!fresh||stop.signal.aborted)throw Error('画质已变化，请刷新链接并重新选择。');
        info=await receive(fresh,name,stop.signal,progress);
      }
      label.textContent='已保存  '+pretty(info.bytes);
      hint.textContent=info.folder+'\\'+info.file;hint.title=hint.textContent;
      card.dataset.state='saved';cancel.replaceWith(folderButton());
      return info;
    }catch(error){
      card.dataset.state='failed';
      const message=String(error?.message||'');
      label.textContent=stop.signal.aborted?'已停止下载':'未能确认保存';
      hint.textContent=stop.signal.aborted?'如已写入完成，可在下载目录核对。':
        (/[\u4e00-\u9fa5]/.test(message)&&!message.includes('://')?message:'下载中断，请检查网络和磁盘空间后重试。');
      cancel.replaceWith(folderButton());
    }finally{
      clearInterval(timer);active.delete(source);meter.remove();
      card.removeAttribute('aria-busy');anchor.removeAttribute('aria-busy');
    }
  }

  // The same save path is used in WebView and in an ordinary browser.
  // Douyin handles expired, selected streams in its own click listener.
  window.addEventListener('click',event=>{
    const a=event.target.closest?.('a[download]');
    if(!a||a.closest('.dy-actions')||a.hidden||a.origin!==location.origin||
       !/^\/api\/(?:skins\/original|discover\/download|references\/(?:file|track))\?/.test(a.getAttribute('href')||''))return;
    event.preventDefault();event.stopImmediatePropagation();void save(a);
  },true);
  const links=byId('lyLibraryTools');
  if(links)links.prepend(folderButton());
  // The embedded WebView does not share the system browser's extensions.
  // An explicit click opens only the selected work or the extension homepage.
  window.addEventListener('click',async e=>{
    const a=e.target.closest?.('#lyOriginalPage,#lyLibraryTools a');
    if(!a||!e.isTrusted||window===parent||!navigator.userAgent.includes('Windows'))return;
    const id=a.href.match(/^https:\/\/www\.douyin\.com\/video\/(\d{10,23})$/)?.[1];
    const target=id?'dy:'+id:a.href==='https://aixdownloader.com/zh/'?'aix':'';
    if(!target)return;
    e.preventDefault();
    if(a.getAttribute('aria-busy'))return;
    a.setAttribute('aria-busy','true');
    try{
      const res=await post('browser?target='+encodeURIComponent(target),{},AbortSignal.timeout(7000));
      if(!res.ok)throw Error();
    }catch{
      a.parentElement.querySelector('.ly-folder-note')?.remove();
      a.after(create('span','请复制到浏览器打开  '+a.href,'ly-folder-note'));
    }finally{a.removeAttribute('aria-busy')}
  });
  function original(url){
    const a=byId('lyOriginalPage');
    if(!a)return;
    a.hidden=!url;a.removeAttribute('href');
    if(url)a.href=url;
    a.textContent=/^https:\/\/www\.douyin\.com\/video\/\d+$/.test(url)?'在浏览器打开抖音原页 ↗':'打开原页 ↗';
    a.title='在浏览器打开原页，已安装的 AIX 可在原页使用';
  }
  let tick;
  function activity(label,signal){
    const indicator=byId('lyLinkActivity');
    if(!indicator)return;
    const start=Date.now();
    clearInterval(tick);
    const update=()=>{
      if(signal?.aborted||!label){
        clearInterval(tick);indicator.hidden=true;indicator.textContent='';return;
      }
      const n=Math.floor((Date.now()-start)/1000);
      indicator.hidden=false;
      indicator.textContent=label+(n?' · '+n+' 秒':'');
    };
    if(label)tick=setInterval(update,1000);
    update();
  }
  return {save,link,original,activity};
})();
