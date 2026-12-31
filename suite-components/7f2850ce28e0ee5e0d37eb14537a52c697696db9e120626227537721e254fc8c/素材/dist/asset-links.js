'use strict';
window.AssetLinks=(()=>{
  let request;
  const dialog=$('linkDialog');
  dialog.addEventListener('close',()=>{request?.abort();$('linkPreview').replaceChildren();});
  function button(label,action){
    const b=el('button','file-act',label);b.onclick=action;return b;
  }
  function link(label,href,filename){
    const a=el('a','file-act',label);a.href=href;
    if(filename!==undefined)a.download=filename;
    else{a.target='_blank';a.rel='noopener noreferrer';}
    return a;
  }
  function renderFiles(list,box,files,{asset,previewUrl,auto=false,onError}={}){
    list.replaceChildren();
    let shown=false;
    for(const file of files){
      const row=el('div','resolved-link');
      const field=el('input');field.readOnly=true;field.value=file.url;field.setAttribute('aria-label',file.label+'的原站地址');
      field.onclick=()=>field.select();
      const address=el('details','file-address');
      address.append(el('summary','','原站地址'),field);
      const copy=button('复制链接',async()=>{try{await navigator.clipboard.writeText(file.url);copy.textContent='已复制';}catch{address.open=true;field.focus();field.select();toast('已选中地址，按 Ctrl + C 复制');}});
      row.append(el('strong','',file.label));
      if(file.stream)row.append(link('保存文件',file.stream+'&save=1',asset?.name||''));
      row.append(copy);
      if(MediaPreview.kind(file,asset)){
        const display=()=>MediaPreview.showFile(box,file,{asset,previewUrl,onError});
        if(auto&&!shown){display();shown=true;}
        if(files.length>1||!auto&&!box.querySelector('video,audio,img'))row.append(button('播放此文件',display));
      }
      row.append(address);
      list.append(row);
    }
  }
  async function show(asset,refresh=false){
    stopSound();
    document.querySelectorAll('#onlineStage video,#onlineStage audio,#refPlayer video,#refPlayer audio').forEach(media=>media.pause());
    request?.abort();
    const controller=new AbortController();request=controller;
    const {signal}=controller, list=$('linkResults'), options=$('linkOptions');
    list.replaceChildren();options.replaceChildren();$('linkPreview').replaceChildren();$('linkTitle').textContent=asset.name;
    $('linkStatus').textContent='正在从发布网站获取文件地址…';
    if(!dialog.open)dialog.showModal();
    const box=$('linkPreview');
    const params=new URLSearchParams({key:asset.key||''});
    params.set(asset.skin?'catalog':'feed',asset.feed||'');
    const previewUrl=asset.skin?'/api/skins/image?'+params:asset.canSave?'/api/discover/stream?'+params:null;
    const embed=MediaPreview.official(asset.source);
    if(asset.canSave||asset.skin){
      options.append(link('保存到电脑',(asset.skin?'/api/skins/original?':'/api/discover/download?')+params,asset.name));
    }
    if(previewUrl&&['audio','video','image'].includes(asset.kind)){
      if(asset.kind==='image' && asset.thumbnail){
        const thumb=new Image();thumb.alt=asset.name;thumb.src=asset.thumbnail;box.replaceChildren(thumb);
        const full=new Image();full.alt=asset.name;full.decoding='async';
        full.onload=()=>{if(!signal.aborted && box.contains(thumb))box.replaceChildren(full)};
        thumb.onerror=()=>{if(!signal.aborted && box.contains(thumb))MediaPreview.showFile(box,{url:previewUrl,kind:'image'},{asset,previewUrl})};
        full.src=previewUrl;
      }else MediaPreview.showFile(box,{url:asset.mediaUrl||previewUrl,kind:asset.kind},{asset,previewUrl});
    }else if(embed)MediaPreview.showEmbed(box,embed,asset.name);
    let page=asset.source;
    try{
      let data;
      if(asset.key&&asset.feed){
        data=await api('/api/asset-links?'+params,{signal});
        page=data.page||page;
      }
      if(!data?.links){
        data=await api('/api/references/links',{method:'POST',signal,headers:{'Content-Type':'application/json','X-Library-Action':'reference'},body:JSON.stringify({url:page,refresh:refresh===true})});
      }
      if(signal.aborted)return;
      const files=(data.links||[]).filter(f=>/^https?:\/\//i.test(f.url));
      const embedded=MediaPreview.official(data.embed);
      if(embedded&&!box.querySelector('video,audio,iframe'))MediaPreview.showEmbed(box,embedded,asset.name);
      if(data.quality){
        $('linkStatus').textContent=files.length?'已核对抖音文件画质。':'当前没有可独立保存的文件。';
        window.DouyinQuality.render(list,box,files,data.quality,{asset,title:asset.name,source:page});
        options.append(button('重新获取',()=>show(asset,true)));
        return;
      }
      if(!files.length)throw Error('该页面当前没有可用的公开媒体地址。');
      $('linkStatus').textContent='已取得原站地址。部分平台的链接有时效，到期可重新获取。';
      renderFiles(list,box,files,{asset,previewUrl,auto:!box.querySelector('video,audio,img,iframe')});
      if(!box.firstChild)box.append(el('p','preview-note','这个文件没有可播放的预览。'));
    }catch(e){
      if(signal.aborted)return;
      if(!box.firstChild && page && /^(v\.douyin\.com|b23\.tv|bili2233\.cn)$/.test(new URL(page).hostname)){
        try{
          const r=await api('/api/references/inspect',{method:'POST',signal,headers:{'Content-Type':'application/json','X-Library-Action':'reference'},body:JSON.stringify({url:page})});
          const src=MediaPreview.official(r.url);
          if(!signal.aborted&&src)MediaPreview.showEmbed(box,src,asset.name);
        }catch{}
      }
      if(signal.aborted)return;
      $('linkStatus').textContent=/^https?:\/\/(?:[\w-]+\.)*(?:ies)?douyin\.com(?:[\/?#]|$)/i.test(page)?window.DouyinQuality.problem(e,'暂时无法获取视频，请点重新获取。'):box.querySelector('video,audio,img,iframe')?'来源暂未返回独立下载文件。':'暂未取得可在库内预览的公开素材。';
    }
    if(!signal.aborted)options.append(button('重新获取',()=>show(asset,true)));
  }
  return {show,renderFiles};
})();
