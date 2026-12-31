'use strict';
window.MediaPreview=(()=>{
  let hlsScript;
  const active=new Map();
  // Closing a dialog or replacing a result must also release its network stream.
  new MutationObserver(()=>{
    for(const [media,dispose] of active)if(!media.isConnected){active.delete(media);dispose();}
  }).observe(document.body,{childList:true,subtree:true});

  function official(value,at=0){
    let u;try{u=new URL(value);}catch{return '';}
    if(!['https:','http:'].includes(u.protocol))return '';
    if(/(^|\.)bilibili\.com$/.test(u.hostname)){
      const id=u.pathname.match(/\/video\/(BV[a-z0-9]+)/i)?.[1]||(u.hostname==='player.bilibili.com'&&u.searchParams.get('bvid'));
      if(/^BV[a-z0-9]{10}$/i.test(id||''))return 'https://player.bilibili.com/player.html?'+new URLSearchParams({bvid:id,p:u.searchParams.get('p')||'1',t:String(Math.floor(at)),autoplay:'0',danmaku:'0'});
    }
    if(/(^|\.)(ies)?douyin\.com$/.test(u.hostname)){
      const id=u.pathname.match(/\/(?:video|shipin)\/(\d+)/)?.[1]||u.searchParams.get('modal_id')||(u.hostname==='open.douyin.com'&&u.searchParams.get('vid'));
      if(/^\d{10,23}$/.test(id||''))return 'https://open.douyin.com/player/video?vid='+id+'&autoplay=0';
    }
    if(['pvp.qq.com','df.qq.com','v.qq.com'].includes(u.hostname)){
      const id=u.searchParams.get('vid')||(u.hostname==='df.qq.com'&&u.searchParams.get('id'))||u.pathname.match(/\/([a-z0-9]{11})\.html$/i)?.[1];
      if(/^[a-z0-9]{11}$/i.test(id||''))return 'https://v.qq.com/txp/iframe/player.html?vid='+id+'&autoplay=0';
    }
    return '';
  }
  function showEmbed(box,src,title){
    const frame=el('iframe');
    frame.title=title||'视频预览';frame.allow='autoplay; fullscreen; picture-in-picture';frame.allowFullscreen=true;
    frame.setAttribute('sandbox','allow-scripts allow-same-origin allow-presentation');
    const player=new URL(src);player.searchParams.set('autoplay','1');
    frame.referrerPolicy='strict-origin-when-cross-origin';frame.src=player.href;box.replaceChildren(frame);
  }
  function kind(file,asset){
    if(['audio','image','video'].includes(file.kind))return file.kind;
    const hint=(file.label||'')+' '+new URL(file.url,location.href).pathname;
    if(/音效包/.test(hint)&&asset?.kind==='audio'&&asset.canSave)return 'audio';
    if(/\.(zip|rar|7z|psd|ai)$|压缩包/i.test(hint))return '';
    if(/audio\/|音频|音轨|音效|\b(mp3|m4a|wav|ogg|flac|aac|opus|wem)\b/i.test(hint))return 'audio';
    if(/video\/|HLS|视频|画面轨|\b(mp4|webm|m4v|mov|m3u8)\b/i.test(hint))return 'video';
    if(/image\/|原图|\b(png|jpe?g|webp|gif|svg|avif)\b/i.test(hint))return 'image';
    return ['audio','video','image'].includes(asset?.kind)?asset.kind:'';
  }
  function loadHls(){
    if(!hlsScript)hlsScript=new Promise((resolve,reject)=>{
      const script=el('script');script.src='vendor/hls-1.6.13.min.js';script.onload=()=>resolve(window.Hls);
      script.onerror=()=>{hlsScript=null;script.remove();reject(Error());};document.head.append(script);
    });
    return hlsScript;
  }
  function showFile(box,file,{asset,previewUrl,onError}={}){
    const type=kind(file,asset);if(!type)return false;
    const sources=[...new Set([file.stream,previewUrl,file.url].filter(Boolean))];
    const fallback=official(asset?.source);
    const attempt=()=>{
      const src=sources.shift();
      const media=el(type==='image'?'img':type);
      const failed=()=>{if(!box.contains(media))return;
        if(sources.length)attempt();
        else if(fallback)showEmbed(box,fallback,asset.name);
        else if(onError)onError();
        else box.replaceChildren(el('p','preview-note','此来源未提供浏览器可播放的格式。'));
      };
      media.onerror=failed;box.replaceChildren(media);
      if(type==='image'){media.alt=asset?.name||file.label;media.src=src;return;}
      media.controls=true;media.preload='metadata';media.playsInline=true;
      if(type==='video')media.addEventListener('loadedmetadata',()=>{
        media.play().catch(e=>{
          if(e.name==='NotAllowedError'&&box.contains(media)){media.muted=true;media.play().catch(()=>{});}
        });
      },{once:true});
      let hls;
      active.set(media,()=>{media.onerror=null;hls?.destroy();media.pause();media.removeAttribute('src');media.load();});
      if(!/HLS|m3u8/i.test(file.label+' '+src)||media.canPlayType('application/vnd.apple.mpegurl')){media.src=src;return;}
      loadHls().then(Hls=>{
        if(!box.contains(media))return;
        if(!Hls.isSupported()){failed();return;}
        hls=new Hls({maxBufferLength:20});hls.on(Hls.Events.ERROR,(_,e)=>{if(e.fatal)failed();});
        hls.loadSource(src);hls.attachMedia(media);
      }).catch(failed);
    };
    attempt();return true;
  }
  return {official,showEmbed,showFile,kind};
})();
