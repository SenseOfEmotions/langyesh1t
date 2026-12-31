import fs from 'node:fs';
import path from 'node:path';
import taxonomy from './dist/taxonomy.js';
import {publicResponse} from './providers/douyin-mp4.mjs';
import {imageReader} from './providers/library-images.mjs';
import {gzipSync,gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';

const providers={
  'web-assets':()=>import('./providers/web-assets.mjs'),
  'hok-media':()=>import('./providers/hok-media.mjs'),
  'hok-icons':()=>import('./providers/hok-icons.mjs'),
  'val-media':()=>import('./providers/val-media.mjs'),
  'delta-media':()=>import('./providers/delta-media.mjs'),
  'github':()=>import('./providers/github-media.mjs')
};
const games=new Set(['王者荣耀','无畏契约','三角洲行动','通用剪辑']);
const platforms=new Set(['手游','端游','跨端通用','版本待核']);
const types={mp3:'audio/mpeg',wav:'audio/wav',ogg:'audio/ogg',opus:'audio/ogg',m4a:'audio/mp4',aac:'audio/aac',flac:'audio/flac',
  mp4:'video/mp4',webm:'video/webm',mov:'video/quicktime',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',gif:'image/gif'};
const hash=s=>createHash('sha256').update(s).digest('hex').slice(0,32);
const fold=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[\s·・()（）【】《》「」_\-—:：的]/g,'');
const clean=s=>(String(s||'').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/^[ .]+|[ .]+$/g,'').slice(0,55)||'素材');
const friendly={'配音':'语音','台词':'语音','猴子':'孙悟空','香香':'孙尚香','凤求凤':'凤求凰','jett':'捷风','sage':'贤者','红狼':'红狼'};
function remoteURL(value){
  try{const u=new URL(value);if(u.protocol!=='https:'||u.port&&u.port!=='443'||u.username||u.password||!u.hostname.includes('.')||/^[\d.]+$|:|\.local$|\.localhost$/i.test(u.hostname))return null;return u;}catch{return null;}
}
const mediaDomains=['media.valorant-api.com','img1b.gamersky.com','a-ho-img.dtstatic.com','gtimg.cn','gtimg.com','honorofkings.com','gamereactor.eu','adquan.com','rgpub.io','buguoguo.cn','biligame.com','playdeltaforce.com','steamstatic.com','garena.com','itunes.apple.com','mzstatic.com','bilivideo.com','bilivideo.cn','raw.githubusercontent.com','qq.com','riotgames.com','riotcdn.net'];
function mediaURL(value){const u=remoteURL(value);return u&&mediaDomains.some(d=>u.hostname===d||u.hostname.endsWith('.'+d))?u:null;}
function encoded(record){
  const {key,name,owner,game,platform,category,kind,source,publisher,thumbnail,note,official,alpha,lang}=record;
  return {key,name,owner,game,platform,category,kind,group:record.group,source,publisher,thumbnail,note,official,alpha,lang,look:record.skin||'',ext:record.ext,mediaUrl:kind==='video'?record.media:undefined,sameImage:kind==='image'&&!!record.media&&record.media===thumbnail,canSave:!!record.media||['bili-audio','kenney-pack','tencent-video'].includes(record.transport)};
}
function verifyFile(bytes,kind){
  const a=bytes.toString('ascii',0,12),ftyp=a.slice(4,8)==='ftyp',riff=a.startsWith('RIFF');
  if(bytes[0]===137&&a.slice(1,4)==='PNG')return 'png';
  if(bytes[0]===255&&bytes[1]===216)return 'jpg';
  if(riff&&a.slice(8,12)==='WEBP')return 'webp';
  if(a.startsWith('GIF8'))return 'gif';
  if(riff&&a.slice(8,12)==='WAVE')return 'wav';
  if(a.startsWith('OggS'))return 'ogg';
  if(a.startsWith('fLaC'))return 'flac';
  if(ftyp)return kind==='audio'?'m4a':'mp4';
  if(bytes[0]===0x1a&&bytes[1]===0x45&&bytes[2]===0xdf&&bytes[3]===0xa3)return 'webm';
  if(a.startsWith('ID3'))return 'mp3';
  if(bytes[0]===255&&(bytes[1]&0xe0)===0xe0)return (bytes[1]&0xf6)===0xf0?'aac':'mp3';
  throw Error('来源未返回可用的媒体文件');
}
export function createDiscovery(root){
  const catalogs=new Map(), loading=new Map(), renewals=new Map();
  const indexDir=path.join(process.env.LANGYE_LIBRARY_DATA,'来源目录');
  async function catalog(feed,force=false){
    if(!Object.hasOwn(providers,feed))throw Error('未知来源');
    const old=catalogs.get(feed);
    if(!force&&old){
      if(Date.now()-old.time>=86400000&&!loading.has(feed)&&Date.now()-(renewals.get(feed)||0)>60000){
        renewals.set(feed,Date.now());void catalog(feed,true).catch(()=>{});
      }
      return old;
    }
    if(loading.has(feed))return loading.get(feed);
    const task=(async()=>{
      try{
        const {listMedia}=await providers[feed]();
        const persistent=feed==='hok-media'||feed==='delta-media';
        const file=path.join(indexDir,feed+'.json.gz');let rows,checked=0;
        const bundled=feed==='hok-media'?'hok-media-snapshot.json.gz':'delta-media.json';
        const baseline=path.join(root,'providers',bundled);
        const baselineTime=persistent&&fs.existsSync(baseline)?fs.statSync(baseline).mtimeMs:0;
        if(persistent&&!old&&!force){
          try{if(fs.statSync(file).mtimeMs>=baselineTime){const disk=JSON.parse(gunzipSync(fs.readFileSync(file)));rows=disk.rows;checked=disk.checked;}}catch{}
        }
        if(!rows){
          const live=force||!!old;rows=await listMedia({refresh:live});
          checked=live?Date.now():Date.parse(rows.updatedAt||'');
          if(!checked&&persistent)checked=baselineTime;
          if(!checked)checked=Date.now();
          if(live&&persistent&&rows.length&&!rows.notice){fs.mkdirSync(indexDir,{recursive:true});const tmp=file+'.tmp';fs.writeFileSync(tmp,gzipSync(JSON.stringify({checked,rows})));fs.renameSync(tmp,file);}
        }
        const data=new Map();
        for(const item of rows){
          if(!item.name||!item.id||!games.has(item.game)||!remoteURL(item.source))continue;
          const key=hash(feed+'|'+item.id),media=mediaURL(item.media)?.href;
          const row={...item,alpha:item.alpha??item.transparent,media,key,platform:platforms.has(item.platform)?item.platform:'版本待核',thumbnail:remoteURL(item.thumbnail)?.href};
          if(row.kind==='page'){
            const page=new URL(row.source);
            const delta=page.hostname==='df.qq.com'&&page.pathname.endsWith('/videodetail.html');
            const hok=page.hostname==='pvp.qq.com';
            const vid=delta?page.searchParams.get('id'):hok?(page.searchParams.get('vid')||row.id.match(/^hok-film-([a-z0-9]{11})$/i)?.[1]):null;
            if(/^[a-zA-Z0-9]{11}$/.test(vid||'')){
              Object.assign(row,{kind:'video',ext:'mp4',transport:'tencent-video',videoId:vid});
            }
          }
          row.group=taxonomy.group(row);
          row.direct=!!media||['bili-audio','kenney-pack','tencent-video'].includes(row.transport);
          row.ownerSearch=fold(row.owner);row.titleSearch=fold(row.name);
          row.lookup=fold([row.owner,row.name,row.owner,row.skin,row.category,row.game,row.platform,row.publisher,row.lang,...(row.tags||[])].join(' '));data.set(key,row);
        }
        if(!data.size)throw Error('来源目录暂未返回资料');
        const result={data,time:checked||Date.now(),notice:rows.notice||''};catalogs.set(feed,result);
        if(persistent&&!old&&!force&&Date.now()-result.time>=86400000)setImmediate(()=>{catalog(feed,true).catch(()=>{});});return result;
      }catch(e){if(old)return {...old,notice:'来源暂用已同步目录'};throw e;}
    })();
    loading.set(feed,task);try{return await task;}finally{loading.delete(feed);}
  }
  async function search(params){
    const feed=params.get('feed'),game=params.get('game'),platform=params.get('platform'),facet=params.get('type')||'all',owner=params.get('owner'),origin=params.get('origin');
    const words=(params.get('q')||'').trim().split(/\s+/).map(fold).filter(Boolean);
    const {data,notice}=await catalog(feed,params.get('refresh')==='1');
    const list=[],owners=new Set(),counts={};let index=0;const positions=new Map();
    const group=params.get('group'),lane=params.get('lane'),direct=params.get('direct')==='1';
    for(const r of data.values()){
      if(direct&&!r.direct&&!(r.kind==='page'&&['cg','video','voice','sound','music'].includes(r.group)))continue;
      if(game&&game!==r.game||platform&&platform!==r.platform||origin==='official'&&!r.official||origin==='community'&&r.official)continue;
      if(!taxonomy.matches(r,facet,r.group)||group&&r.group!==group||params.get('alpha')==='1'&&r.alpha!==true)continue;
      if(!taxonomy.characterMatches(r,owner,lane))continue;
      let score=0;
      const by=r.ownerSearch,title=r.titleSearch;
      for(const w of words){
        const subject=by&&w.startsWith(by)?w.slice(by.length):'';
        if(!r.lookup.includes(w)&&!r.lookup.includes(friendly[w]||w)&&!(subject&&r.lookup.includes(subject))){score=-1;break;}
        score+=title===w?20:by===w?10:title.includes(w)?7:2;
      }
      if(score<0)continue;
      if(r.owner)owners.add(r.owner);
      counts[r.group]=(counts[r.group]||0)+1;
      const pos=positions.get(r.owner)||0;positions.set(r.owner,pos+1);list.push({r,score,pos,index:index++});
    }
    list.sort((a,b)=>b.score-a.score||Number(b.r.direct)-Number(a.r.direct)||Number(!!b.r.official)-Number(!!a.r.official)||a.pos-b.pos||a.index-b.index);
    const limit=Math.max(1,Math.min(60,Number(params.get('limit'))||12)),offset=Math.max(0,Number(params.get('offset'))||0);
    const seen=new Map();
    const page=params.get('overview')==='1'?list.filter(({r})=>{const n=seen.get(r.group)||0;seen.set(r.group,n+1);return n<4;}):list.slice(offset,offset+limit);
    return {items:page.map(x=>encoded(x.r)),total:list.length,counts,owners:[...owners].sort((a,b)=>a.localeCompare(b,'zh-CN')),notice};
  }
  async function record(feed,key){const r=(await catalog(feed)).data.get(key);if(!r||(!r.media&&!['bili-audio','kenney-pack','tencent-video'].includes(r.transport)))throw Error('这个条目需前往来源页查看');return r;}
  async function download(r,range,signal){
    if(r.transport==='tencent-video'){
      const {downloadOfficialVideo}=await providers['delta-media']();
      return downloadOfficialVideo(r,range,signal);
    }
    let url=r.media;
    const git=url&&new URL(url);
    if(git?.hostname==='raw.githubusercontent.com'&&git.pathname.startsWith('/just-lum/wzry-holo-cards/')){
      const [,org,repo,rev,...parts]=git.pathname.split('/');
      if(/^[a-z0-9.-]+$/i.test(rev)&&parts.length){
        const headers={'User-Agent':'Game-Asset-Library',Accept:'application/vnd.github.raw+json'};
        if(range&&/^bytes=\d*-\d*$/.test(range))headers.Range=range;
        try{const resp=await fetch('https://api.github.com/repos/'+org+'/'+repo+'/contents/'+parts.join('/')+'?ref='+encodeURIComponent(rev),{headers,signal:AbortSignal.any([signal,AbortSignal.timeout(4500)])});if(resp.ok)return resp;await resp.body?.cancel();}catch(e){if(signal.aborted)throw e;}
      }
    }
    if(r.transport==='bili-audio'){const {resolveDeltaMedia}=await providers['delta-media']();url=await resolveDeltaMedia(r);if(!url)throw Error('平台暂未提供可用的播放地址，请查看出处');}
    for(let i=0;i<5;i++){
      if(!mediaURL(url))throw Error('来源地址已变化，请在出处查看');
      const headers={'User-Agent':'Mozilla/5.0',Referer:r.referer||(r.transport==='bili-audio'?'https://www.bilibili.com/video/'+r.bvid+'/':r.source),'Accept-Encoding':'identity'};if(range&&/^bytes=\d*-\d*$/.test(range))headers.Range=range;
      if(new URL(url).hostname==='a-ho-img.dtstatic.com')delete headers['User-Agent'];
      const response=await publicResponse(url,{headers,signal,redirect:'manual'}).catch(error=>{
        if(signal.aborted)throw error;
        throw Error('暂时无法连接素材来源，请稍后重试或查看原始发布页。');
      });
      if([301,302,303,307,308].includes(response.status)){const to=response.headers.get('location');await response.body?.cancel();if(!to)throw Error('媒体跳转地址缺失');url=new URL(to,url).href;continue;}
      if(!response.ok||/text\/html/i.test(response.headers.get('content-type')||'')){await response.body?.cancel();throw Error('来源暂未提供文件（'+response.status+'），可打开出处查看');}
      return response;
    }
    throw Error('来源跳转次数过多');
  }
  const decoded=new Map(),decoding=new Map();let audioBytes=0;
  async function wav(r){
    if(decoded.has(r.key))return decoded.get(r.key);
    if(decoding.has(r.key))return decoding.get(r.key);
    const work=(async()=>{
      const response=await download(r,null,AbortSignal.timeout(35000));const pieces=[];let size=0;
      for await(const b of response.body){size+=b.length;if(size>24*1024*1024)throw Error('单条语音文件过大');pieces.push(b);}
      const {decodeValWem}=await providers['val-media']();const bytes=Buffer.from(await decodeValWem(Buffer.concat(pieces)));
      if(verifyFile(bytes,'audio')!=='wav')throw Error('语音解码失败');
      while(decoded.size&&audioBytes+bytes.length>48*1024*1024){const k=decoded.keys().next().value;audioBytes-=decoded.get(k).length;decoded.delete(k);}
      if(bytes.length<48*1024*1024){decoded.set(r.key,bytes);audioBytes+=bytes.length;}return bytes;
    })();
    decoding.set(r.key,work);try{return await work;}finally{decoding.delete(r.key);}
  }
  const readMedia=imageReader(download,verifyFile);
  async function stream(feed,key,req,res,attachment=false){
    const r=await record(feed,key),abort=new AbortController();res.once('close',()=>abort.abort());
    if(attachment)res.setHeader('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(clean(r.name)+'.'+r.ext));
    if(r.transport==='wwise'||r.transport==='kenney-pack'){
      const bytes=r.transport==='wwise'?await wav(r):await (await providers['web-assets']()).readKenneySound(r,{signal:abort.signal});
      const m=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range||'');let start=0,end=bytes.length-1,code=200;const h={'Content-Type':types[r.ext],'Accept-Ranges':'bytes','Cache-Control':'private,max-age=3600'};
      if(m){start=m[1]?Number(m[1]):Math.max(0,bytes.length-Number(m[2]));if(m[1]&&m[2])end=Math.min(end,Number(m[2]));if(start>end){res.writeHead(416,{'Content-Range':'bytes */'+bytes.length});return res.end();}h['Content-Range']='bytes '+start+'-'+end+'/'+bytes.length;code=206;}
      h['Content-Length']=end-start+1;res.writeHead(code,h);return res.end(req.method==='HEAD'?undefined:bytes.subarray(start,end+1));}
    const response=await readMedia(r,req.headers.range,AbortSignal.any([abort.signal,AbortSignal.timeout(240000)]));
    const content=response.headers.get('content-type')||'';
    const headers={'Content-Type':types[r.ext]||(/^(audio|video|image)\//.test(content)?content:'application/octet-stream'),'X-Content-Type-Options':'nosniff','Cache-Control':'private, max-age=900'};
    for(const name of ['content-length','content-range','accept-ranges'])if(response.headers.has(name))headers[name]=response.headers.get(name);
    res.writeHead(response.status,headers);if(req.method==='HEAD'){await response.body.cancel();return res.end();}
    await pipeline(Readable.fromWeb(response.body),res);
  }
  async function links(feed,key){
    const r=(await catalog(feed)).data.get(key);
    if(!r)throw Error('素材已更新，请重新搜索');
    if(r.transport==='tencent-video'){
      const response=await download(r,'bytes=0-15',AbortSignal.timeout(18000));
      const url=response.url;await response.body?.cancel();
      return {links:[{url,label:'MP4 视频'}]};
    }
    if(r.transport==='bili-audio'){
      const url=await (await providers['delta-media']()).resolveDeltaMedia(r);
      if(url)return {links:[{url,label:'M4A 音轨'}]};
    }
    if(r.transport==='kenney-pack'){
      const url=(await providers['web-assets']()).soundArchive(r);
      return {links:[{url,label:'作者提供的原始音效包'}]};
    }
    if(r.media)return {links:[{url:r.media,label:r.transport==='wwise'?'游戏原始音频 WEM':(r.ext||'原文件').toUpperCase()}]};
    return {page:r.source};
  }
  return {search,stream,links};
}
