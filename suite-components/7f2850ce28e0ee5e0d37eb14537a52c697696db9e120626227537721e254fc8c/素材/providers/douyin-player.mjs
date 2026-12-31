import {inspectMp4} from './douyin-mp4.mjs';
// The share player often serves a smaller copy. Look for public, directly
// playable MP4s on the work page as well. Never turn a playback-only stream
// into a download or infer a higher quality by modifying a source URL.
const active = new Map();
const hosts = new Set(['www.douyin.com','douyin.com','m.douyin.com','www.iesdouyin.com','open.douyin.com']);

export function douyinId(value){
  let u;
  try {u=new URL(value)} catch {return null}
  if(!hosts.has(u.hostname)||!/^https?:$/.test(u.protocol)||u.username||u.password||u.port)return null;
  const id=u.searchParams.get('modal_id')||u.pathname.match(/\/(?:video|shipin)\/(\d+)\/?$/)?.[1]||
    (u.pathname==='/player/video'&&u.searchParams.get('vid'));
  return /^\d{10,23}$/.test(id||'')?id:null;
}

// Read a short link's public redirect only. We need the work ID, not the
// tracking parameters, a second page fetch or a user's logged-in profile.
export async function resolveDouyinShare(value,request=fetch){
  let next=new URL(value);
  const signal=AbortSignal.timeout(8500),seen=new Set();
  for(let i=0;i<4;i++){
    const id=douyinId(next);
    if(id)return 'https://www.douyin.com/video/'+id;
    if(next.hostname!=='v.douyin.com'||next.username||next.password||next.port||
       !/^https?:$/.test(next.protocol)||!/^\/[A-Za-z0-9_-]{3,96}\/?$/.test(next.pathname)||
       seen.has(next.href))break;
    seen.add(next.href);
    const response=await request(next.href,{signal,redirect:'manual'});
    await response.body?.cancel().catch(()=>{});
    const dest=response.headers.get('location');
    if(!dest||![301,302,303,307,308].includes(response.status))break;
    next=new URL(dest,next);
    if(next.protocol!=='https:')break;
  }
  throw Error('分享链接没有指向一条公开视频，请复制作品页地址后重试。');
}

export function publicFile(value){
  try{
    const url=new URL(value);
    return url.protocol==='https:'&&!url.port&&!url.username&&!url.password&&
      (url.hostname.endsWith('.douyinvod.com')||
       /^v\d{1,5}-(?:dy|hl)-[a-z0-9-]{1,48}\.zjcdn\.com$/i.test(url.hostname));
  }catch{return false}
}

// Read only explicit source hints. Neither URL parameters nor signed paths
// may be changed. An unmarked URL is not proof of a clean picture.
export function hasWatermarkHint(value){
  const url=new URL(value);
  if(/\/(?:playwm|watermarked)(?:\/|$)/i.test(url.pathname))return true;
  for(const [name,v] of url.searchParams){
    if(/^(?:wm|watermark|is_watermark|with_watermark)$/i.test(name)&&/^(?:1|yes|true)$/i.test(v))return true;
  }
  return false;
}

export function sameWork(a,b){
  if(!a||!b||!(a.duration>0&&b.duration>0))return false;
  return Math.abs(a.duration-b.duration)<=Math.min(1.5,Math.max(.24,Math.min(a.duration,b.duration)*.004))&&
    Math.abs(Math.log((a.width/a.height)/(b.width/b.height)))<.055;
}

export function rankFiles(candidates){
  // Short edge is the resolution for both horizontal and vertical video.
  const sorted=candidates.filter(f=>publicFile(f.url)&&!f.restricted&&f.width>0&&f.height>0&&f.duration>0)
    .map(f=>({...f,watermarked:!!f.watermarked||hasWatermarkHint(f.url)}))
    .sort((a,b)=>Number(a.watermarked)-Number(b.watermarked)||
      Number(a.hasAudio===false)-Number(b.hasAudio===false)||Math.min(b.width,b.height)-Math.min(a.width,a.height)||
      b.width*b.height-a.width*a.height||Number(b.origin==='page')-Number(a.origin==='page')||
      (b.bitrate||0)-(a.bitrate||0));
  const seen=new Set();
  return sorted.filter(f=>{
    const key=[f.width,f.height,f.bitrate,f.hasAudio===false,f.watermarked,f.origin].join('/');
    if(seen.has(key))return false;
    seen.add(key);return true;
  });
}

export function describeSelection(verified,observed){
  const choices=rankFiles(verified);
  const playback=observed.filter(v=>v&&!v.restricted&&v.width>0&&v.height>0)
    .sort((a,b)=>b.width*b.height-a.width*a.height)[0];
  const best=choices[0];
  const quality={
    playback:playback?{width:playback.width,height:playback.height}:null,
    low:!!best&&Math.min(best.width,best.height)<720,
    higherPreview:!!(best&&playback&&Math.min(playback.width,playback.height)>Math.min(best.width,best.height))
  };
  const links=choices.map((f,i)=>({
    ...f,kind:'video',preferred:i===0,
    label:[choices.length===1?'MP4 视频':i===0?'推荐 MP4':'备选 MP4',f.width+' × '+f.height,
      f.bitrate?(f.bitrate/1000).toFixed(2)+' Mbps':'码率未知',
      f.bytes?(f.bytes/1048576).toFixed(1)+' MB':'',f.hasAudio===false?'无声画面':'',
      f.origin==='page'?'作品页':f.origin==='embed'?'分享播放器':'',f.watermarked?'来源标有水印':''].filter(Boolean).join(' · ')
  }));
  return {quality,links};
}

async function readVisiblePlayer(browser,id,kind,again=false,thorough=false){
  const direct=kind==='page';
  const target=direct?'https://www.douyin.com/video/'+id:
    'https://open.douyin.com/player/video?vid='+id+'&autoplay=0';
  const page=await browser.newPage({acceptDownloads:false,locale:'zh-CN',viewport:{width:1600,height:950}});
  try{
    const end=Date.now()+(again?6500:direct?8300:11000);
    const response=await page.goto(target,{waitUntil:'commit',timeout:again?5500:8000});
    if([401,403,451].includes(response?.status()))return {restricted:true};
    if(!response?.ok())return null;
    const ready=await page.waitForFunction(({direct,quick})=>{
      // A page can also contain a 10x10 helper video, ads and other items.
      const visible=[];
      for(const v of document.querySelectorAll('video')){
        const r=v.getBoundingClientRect();
        const w=Math.min(innerWidth,r.right)-Math.max(0,r.left);
        const h=Math.min(innerHeight,r.bottom)-Math.max(0,r.top);
        if(w<140||h<110||getComputedStyle(v).visibility==='hidden')continue;
        visible.push({v,area:w*h});
      }
      visible.sort((a,b)=>b.area-a.area);
      const v=visible[0]?.v;
      if(!v)return false;
      if(v.mediaKeys||v.controlsList?.contains('nodownload'))return {restricted:true};
      // Some works only render an inert placeholder on the first page.
      // Do not spend the full deadline waiting for a player with no source.
      // Refresh, low resolution and missing-file retries still use the full budget.
      if(quick&&direct&&!v.currentSrc&&!v.src&&!v.srcObject&&!v.querySelector('source[src]')&&!v.readyState){
        const now=performance.now();
        v.dataset.lyEmptyAt||=String(now);
        if(now-Number(v.dataset.lyEmptyAt)>1550)return {empty:true};
      }else if(v.dataset.lyEmptyAt)delete v.dataset.lyEmptyAt;
      if(!direct&&v.paused&&v.dataset.libraryStart!=='1'){
        v.dataset.libraryStart='1';v.muted=true;v.play().catch(()=>{});
      }
      if(!v.videoWidth||!v.videoHeight||!Number.isFinite(v.duration)||v.duration<=0||v.readyState<2)return false;
      return {width:v.videoWidth,height:v.videoHeight,duration:v.duration,agent:navigator.userAgent,
        urls:[...new Set([v.currentSrc,...Array.from(v.querySelectorAll('source[src]'),s=>s.src)])]};
    },{direct,quick:!again&&!thorough},{polling:100,timeout:Math.max(250,end-Date.now())});
    if(douyinId(page.url())!==id)return null;
    const data=await ready.jsonValue();
    if(data.empty)return null;
    return {...data,kind,referer:new URL(target).origin+'/'};
  }finally{await page.close().catch(()=>{})}
}

async function verifyFile(source,url){
  if(!publicFile(url)||source.restricted)return null;
  const probe=await inspectMp4(url,{'User-Agent':source.agent,Referer:source.referer,'Accept-Encoding':'identity'});
  if(!probe)return null;
  const {bytes}=probe;
  // If the container has no usable header, the player's measured dimensions
  // apply only to the current URL, never to an unplayed alternative.
  const meta=probe.meta||(url===source.urls[0]?{width:source.width,height:source.height,duration:source.duration}:null);
  if(!sameWork(meta,source))return null;
  return {...meta,url,bytes,bitrate:bytes?Math.round(bytes*8/meta.duration/1000):null,
    origin:source.kind,referer:source.referer};
}

export async function chooseFiles(players,verify){
  const observed=players.filter(Boolean);
  if(observed.some(v=>v.restricted))throw Error('该作品仅供播放，未提供可保存的视频。');
  const anchor=observed.find(x=>x.kind==='embed')||observed[0];
  const matching=observed.filter(x=>sameWork(x,anchor));
  const seen=new Set(),work=[];
  for(const source of matching){
    for(const url of (source.urls||[]).filter(publicFile).slice(0,3)){
      if(!publicFile(url)||seen.has(url))continue;
      seen.add(url);
      work.push(verify(source,url).catch(()=>null));
    }
  }
  const verified=(await Promise.all(work)).filter(f=>f&&sameWork(f,anchor));
  return describeSelection(verified,matching);
}

// Each resolution gets at most one further look at the same public pages.
// Keep the first working link if the second attempt yields less, and do
// not re-probe files that have already passed verification in this request.
export async function resolveQuality(load,verify){
  const success=new Map();
  async function cached(player,url){
    if(success.has(url))return success.get(url);
    const result=await verify(player,url);
    if(result)success.set(url,result);
    return result;
  }
  const loadOne=async(kind,again=false)=>{try{return await load(kind,again)}catch{return null}};
  const players=await Promise.all(['page','embed'].map(kind=>loadOne(kind)));
  let result=await chooseFiles(players,cached);
  const retry=[];
  if(!result.links.length){
    retry.push('page','embed');
  }else if(result.quality.higherPreview||(!players[0]&&(result.quality.low||result.links[0]?.watermarked))){
    retry.push('page');
  }
  if(retry.length){
    players.push(...await Promise.all(retry.map(kind=>loadOne(kind,true))));
    result=await chooseFiles(players,cached);
  }
  if(!players.some(Boolean))throw Error('暂时没能读到这条作品的画面，请稍后刷新。');
  return {...result,userAgent:players.find(p=>p?.agent)?.agent};
}

async function readPlayer(id,thorough){
  const {default:{chromium}}=await import('../运行环境/playwright-core/index.js');
  let browser;
  for(const channel of ['msedge','chrome']){
    try{browser=await chromium.launch({channel,headless:true,timeout:9000});break}catch{}
  }
  if(!browser)throw Error('获取抖音公开文件需要安装 Edge 或 Chrome。');
  try{
    return await resolveQuality((kind,again)=>readVisiblePlayer(browser,id,kind,again,thorough),verifyFile);
  }finally{await browser.close()}
}

export function douyinPlayerLinks(id,thorough=false){
  if(!/^\d{10,23}$/.test(id))throw Error('抖音作品编号无效。');
  if(active.has(id))return active.get(id);
  if(active.size>=2)throw Error('正在检查其他视频的画质，请稍后刷新链接。');
  const job=readPlayer(id,thorough).catch(error=>{
    if(!/[\u4e00-\u9fff]/.test(error.message))throw Error('暂未确认可用画质，请重新获取。');
    throw error;
  }).finally(()=>active.delete(id));
  active.set(id,job);
  return job;
}
