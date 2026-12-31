'use strict';
const get=id=>document.getElementById(id);
function toLibrary(url){chrome.tabs.create({url:'http://127.0.0.1:39763/#reference='+encodeURIComponent(url)});}
function detectMedia(){
  const media=new Map();
  function add(raw,label){
    try{const u=new URL(raw,location.href);if(!['https:','http:'].includes(u.protocol)||u.username||u.password||!u.hostname.includes('.')||media.has(u.href))return;
      media.set(u.href,{url:u.href,label});}catch{}
  }
  const nodes=[...document.querySelectorAll('video,audio')].filter(n=>n.getBoundingClientRect().width>0);
  const allowed=nodes.filter(n=>!n.mediaKeys&&!n.controlsList?.contains('nodownload'));
  for(const n of allowed){
    const label=n.tagName==='VIDEO'?'视频':'音频';
    const size=n.videoHeight?' · '+n.videoHeight+'p':'';
    for(const src of [n.currentSrc,n.src,...[...n.querySelectorAll('source')].map(s=>s.src)].filter(Boolean))
      add(src,label+size);
  }
  for(const a of document.querySelectorAll('a[download][href]')){
    if(a.getBoundingClientRect().width&&/\.(?:mp4|webm|mov|m4a|mp3|ogg|wav)(?:$|[?#])/i.test(a.href))
      add(a.href,'网页提供的下载文件');
  }
  if(allowed.length&&allowed.length===nodes.length){
    for(const r of performance.getEntriesByType('resource').slice(-250).reverse()){
      if(!['video','audio','fetch','xmlhttprequest'].includes(r.initiatorType))continue;
      const path=new URL(r.name,location.href).pathname;
      if(/\.m3u8$/i.test(path)){add(r.name,'HLS 播放列表');continue;}
      if(!/\.(?:mp4|webm|mov|m4a|mp3|ogg)(?:$|[?#])|mime_type=video_mp4/i.test(r.name))continue;
      add(r.name,/\.(?:m4a|mp3|ogg)$/i.test(path)||r.initiatorType==='audio'?'播放器音频':'播放器视频');
    }
  }
  return [...media.values()].slice(0,15);
}
(async()=>{
  try{
    const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
    if(!tab?.id||!/^https?:\/\//i.test(tab.url)||new URL(tab.url).hostname==='127.0.0.1')throw Error('请在正在播放视频的网页上打开助手。');
    get('title').textContent=tab.title||new URL(tab.url).hostname;get('page').disabled=false;get('page').onclick=()=>toLibrary(tab.url);
    const [{result}]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:detectMedia});
    for(const [index,item] of result.entries()){
      const div=document.createElement('section');div.className='item';const title=document.createElement('strong');title.textContent=item.label+' · '+new URL(item.url).hostname;
      const send=document.createElement('button');send.textContent='送到素材库';send.onclick=()=>toLibrary(item.url);
      const dl=document.createElement('button');dl.textContent='直接下载';dl.onclick=async()=>{try{await chrome.downloads.download({url:item.url,saveAs:true});get('status').textContent='已交给浏览器，可按 Ctrl + J 查看下载。';}catch{get('status').textContent='浏览器未开始下载，请使用网页提供的下载入口。';}};
      const copy=document.createElement('button');copy.textContent='复制地址';copy.onclick=async()=>{try{await navigator.clipboard.writeText(item.url);get('status').textContent='已复制媒体地址。';}catch{get('status').textContent=item.url;}};
      div.append(title,copy,send,dl);get('items').append(div);
    }
    get('status').textContent=result.length?'仅在点击下载后保存。':'暂未识别到独立媒体。可先播放视频再打开助手，或把当前页面送到素材库。';
  }catch(e){get('status').textContent=e.message?.includes('请在')?e.message:'这个页面无法读取媒体。可复制分享链接到素材库。';}
})();

