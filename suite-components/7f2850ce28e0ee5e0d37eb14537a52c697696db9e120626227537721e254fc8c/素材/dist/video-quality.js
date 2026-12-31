'use strict';
window.DouyinQuality=(()=>{
  const size=f=>f.width+' × '+f.height;
  const short=f=>Math.min(f.width,f.height);
  const bitrate=f=>f.bitrate?(f.bitrate/1000).toFixed(2)+' Mbps':'码率未知';
  function create(tag,cls,text){
    const el=document.createElement(tag);
    if(cls)el.className=cls;
    if(text)el.textContent=text;
    return el;
  }

  const transfers=new WeakMap();

  function problem(error,fallback='下载中断，请检查网络后点击“刷新链接”。'){
    // Show only known public-facing messages. Never expose a signed media URL,
    // request headers, browser diagnostics or third-party response bodies.
    const text=String(error?.message||'');
    if(/仅供播放|不允许下载|无法独立保存/.test(text))return '这条作品仅供播放，原站没有开放独立文件。';
    if(/安装 Edge 或 Chrome|视频组件无法启动/.test(text))return '未能启动视频组件，请确认 Edge 或 Chrome 可以正常打开，再重试。';
    if(/正在检查其他|正在解析其他/.test(text))return '正在解析其他作品，请等当前任务完成后再刷新链接。';
    if(/没能读到/.test(text))return '暂时读不到作品画面，请确认原页能播放，再刷新链接。';
    if(/超时/.test(text)||error?.name==='TimeoutError')return '读取超时，请检查网络，再刷新链接。';
    if(/地址已过期|原站文件已变化|画质已变化/.test(text))return '链接已过期或画质已变化，请刷新链接并重新选择画质。';
    if(/媒体地址暂时不可用|原站暂未提供/.test(text))return '原站暂未提供可保存的文件，请在原页检查作品状态。';
    if(/文件不完整/.test(text))return '收到的视频不完整，已停止保存。请刷新链接后重试。';
    if(/切换/.test(text))return '已切换作品或画质，本次保存已取消。';
    return fallback;
  }

  function attachDownload(button,original,source,panel){
    if(!original.stream||!button)return;
    const report=create('p','dy-transfer');
    report.setAttribute('role','status');report.hidden=true;panel.append(report);
    const active=()=>button.isConnected&&panel.contains(button);
    const say=text=>{if(active()){report.hidden=false;report.textContent=text}};
    let selected=original,inflight,saving=false;

    async function refresh(signal){
      if(!source)throw Error('地址已过期');
      say('链接已过期，正在重新核对同一作品和画质…');
      const r=await fetch('/api/references/links',{method:'POST',headers:{
        'Content-Type':'application/json','X-Library-Action':'reference'},
        body:JSON.stringify({url:source,refresh:true}),signal:signal?AbortSignal.any([signal,AbortSignal.timeout(85000)]):AbortSignal.timeout(85000),redirect:'error'});
      const data=await r.json();
      if(!r.ok)throw Error(data.error||'地址已过期');
      if(!active())throw Error('已切换');
      const match=(data.links||[]).find(f=>f.stream&&f.width===original.width&&f.height===original.height&&
        (original.hasAudio===false||f.hasAudio!==false)&&(!f.watermarked||original.watermarked)&&
        (!original.origin||original.origin===f.origin)&&
        Number.isFinite(f.duration)&&Number.isFinite(original.duration)&&Math.abs(f.duration-original.duration)<.25);
      if(!match)throw Error('画质已变化');
      selected=match;
      // Shelf requests verify that the original selection has not changed.
      // Keep the anchor stable during that transfer.
      return selected.stream+'&save=1';
    }

    async function read(){
      for(let i=0;i<2;i++){
        if(!active())throw Error('已切换');
        if(!/^\/api\/references\/track\?id=[a-f0-9-]{36}$/i.test(selected.stream))throw Error('地址已过期');
        say('正在下载并核对视频，请稍候…');
        const r=await fetch(selected.stream+'&save=1',{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(250000)});
        if(!r.ok){
          const message=(await r.json().catch(()=>null))?.error;
          if(i===0&&r.status===400&&message==='地址已过期，请重新获取'){
            await refresh();continue;
          }
          throw Error(message||'下载中断');
        }
        if(r.status!==200||!/^video\/mp4\b/i.test(r.headers.get('content-type')||'')){
          await r.body?.cancel();throw Error('文件不完整');
        }
        const blob=await r.blob(),length=Number(r.headers.get('content-length'));
        if(!active())throw Error('已切换');
        if(blob.size<12||(length&&length!==blob.size)||(selected.bytes&&selected.bytes!==blob.size)||
           await blob.slice(4,8).text()!=='ftyp')throw Error('文件不完整');
        say('视频已核对。');
        return new File([blob],button.download||'抖音视频.mp4',{type:'video/mp4'});
      }
    }
    function material(){
      if(!inflight)inflight=read().catch(e=>{
        const message=problem(e);say(message);throw Error(message);
      }).finally(()=>{inflight=null});
      return inflight;
    }
    transfers.set(button,material);
    button.addEventListener('click',async e=>{
      e.preventDefault();
      if(saving||!active())return;
      saving=true;button.setAttribute('aria-busy','true');
      try{
        if(window.LibraryDownloads){
          const saved=await window.LibraryDownloads.save(button,{renew:refresh});
          if(active()&&saved)say('文件已核对，已保存到电脑。');
          else if(active())report.hidden=true;
          return;
        }
        const file=await material();
        if(!active())return;
        const a=document.createElement('a'),url=URL.createObjectURL(file);
        a.href=url;a.download=file.name;
        try {a.click();say('已交给系统保存，请查看下载列表。')}
        catch {say('未能打开保存窗口，请检查可用空间和下载位置。')}
        finally{setTimeout(()=>URL.revokeObjectURL(url),60000)}
      }catch(e){if(active()&&report.hidden)say(problem(e))}
      finally{saving=false;button.removeAttribute('aria-busy')}
    });
  }

  function render(list,box,files,quality,options={}){
    const {playback}=quality;
    const panel=create('section','dy-quality');
    list.replaceChildren(panel);
    if(!files.length){
      panel.classList.add('dy-unavailable');
      panel.append(create('strong','',playback?'作品页可播放 '+size(playback):'没有可保存的清晰度'),
        create('p','','暂未取得可独立保存的公开视频文件。可刷新重试或在原站查看。'));
      return;
    }
    const header=create('div','dy-head');
    const title=create('strong','dy-title','保存画质');
    const choice=create('select','dy-choice');
    choice.setAttribute('aria-label','选择抖音下载画质');
    for(const [index,f] of files.entries()){
      const note=[short(f)+'p',f.watermarked?'标有水印':index?'':'推荐',f.origin==='page'?'作品页':'分享播放器',
        f.hasAudio===false?'无声':'',bitrate(f)].filter(Boolean).join(' · ');
      choice.append(new Option(note,String(index)));
    }
    const facts=create('div','dy-details');
    const warning=create('p','dy-notice');
    warning.setAttribute('role','status');
    const actions=create('div','dy-actions');
    header.append(title);
    if(files.length>1)header.append(choice);
    else header.append(create('span','dy-only',size(files[0])));
    panel.append(header,facts,warning,actions);
    function show(){
      panel.querySelector('.dy-transfer')?.remove();
      const index=Number(choice.value)||0,file=files[index];
      title.textContent='保存画质 · '+short(file)+'p';
      facts.textContent=[file.origin==='page'?'作品页文件':'分享播放器文件','MP4',size(file),bitrate(file),file.bytes?(file.bytes/1048576).toFixed(1)+' MB':'',
        file.duration?Number(file.duration.toFixed(2))+' 秒':''].filter(Boolean).join('  ·  ');
      facts.title='平均总码率按实际文件大小和时长计算，包含音轨。';
      const hints=[];
      if(file.watermarked)hints.push('来源标注了水印。请查看其他画质，或获取作者原片。');
      else hints.push('请先预览画面，文件中已有的水印会保留。');
      if(file.hasAudio===false)hints.push('此文件没有音轨。');
      if(index)hints.push('已手选备选文件。');
      if(short(file)<720)hints.push('当前文件低于 720p，放大剪辑时可能模糊。');
      if(quality.higherPreview&&playback&&short(playback)>short(file)){
        hints.push('网页可播放 '+size(playback)+'，暂未取得对应的独立高清 MP4。');
      }else if(files.length===1&&short(file)<1080&&short(file)>=720){
        hints.push('本次仅找到这一档可保存文件。');
      }
      warning.textContent=hints.join(' ');warning.hidden=!hints.length;
      panel.classList.toggle('dy-low',short(file)<720);
      const playing=box.querySelector('video,audio');
      if(playing){playing.pause();playing.removeAttribute('src');playing.load()}
      box.replaceChildren();
      window.AssetLinks.renderFiles(actions,box,[file],{...options,auto:true});
      const button=actions.querySelector('a[download]');
      if(button){
        if(file.watermarked)button.dataset.watermarked='yes';
        button.textContent=file.watermarked?'保存带水印文件':'保存到电脑';
        const name=String(options.title||'抖音视频').replace(/[<>:"/\\|?*\u0000-\u001f]/g,' ').trim().slice(0,72);
        button.download=(name||'抖音视频')+'_'+file.width+'x'+file.height+'.mp4';
        button.dataset.height=String(file.height);
        attachDownload(button,file,options.source,panel);
        button.title='保存 '+size(file)+' 的原站文件，不放大、不重新压缩';
      }
    }
    choice.onchange=show;
    show();
  }
  return {render,problem,material:button=>transfers.get(button)?.()};
})();
