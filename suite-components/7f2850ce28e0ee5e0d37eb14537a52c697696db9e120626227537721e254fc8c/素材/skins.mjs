import fs from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';


import phrases from './dist/phrases.js';
import taxonomy from './dist/taxonomy.js';

const sources = {
  hok: {game:'王者荣耀', platform:'手游', fetch:async()=> (await import('./providers/hok.mjs')).listHokSkins()},
  valpc: {game:'无畏契约', platform:'端游', fetch:async()=> (await import('./providers/valorant.mjs')).listValSkins('端游')},
  valmobile: {game:'无畏契约', platform:'手游', fetch:async()=> (await import('./providers/valorant.mjs')).listValSkins('手游')}
};
const hash = value => createHash('sha256').update(value).digest('hex').slice(0,32);
const keyFor = row => hash(JSON.stringify([String(row.id),row.owner,row.name,row.image]));
const normal = s => String(s||'').normalize('NFKC').toLowerCase().replace(/[\s·•()（）【】《》「」_\-—:：]/g,'');
const clean = s => (s.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/^[ .]+|[ .]+$/g,'').slice(0,55)||'皮肤');
function publicImage(s){
  try{const u=new URL(s);return /^https?:$/.test(u.protocol)&&!u.username&&!u.password&&u.hostname.includes('.')&&!/^(localhost|127\.|10\.|192\.168\.|169\.254\.|\[)/i.test(u.hostname);}
  catch{return false;}
}
export function createSkinService(root){
  const store=path.join(process.env.LANGYE_LIBRARY_DATA,'皮肤目录');
  fs.mkdirSync(store,{recursive:true});
  const memory=new Map(), inflight=new Map(), preparing=new Map(), pictures=new Map();
  let pictureBytes=0;
  const previous=new Map();
  const seed=path.join(root,'索引','皮肤目录');
  function catalogue(parts,code,network,updatedAt,notice=''){
    const rows=new Map();
    for(const r of parts){
      if(!r||!r.name||!r.owner||!r.id||!publicImage(r.image)||!publicImage(r.source))continue;
      if(r.game!==sources[code].game||r.platform!==sources[code].platform)continue;
      const key=keyFor(r);rows.set(key,{...r,key});
    }
    if(!rows.size)throw Error('资料源没有返回可核对的皮肤');
    const cat={rows,network,updatedAt,notice,checked:Date.now()};
    const past=memory.get(code);
    if(past&&network==='live')previous.set(code,{rows:past.rows,expires:Date.now()+10*60000});
    cat.owners=[...new Set([...rows.values()].map(r=>r.owner))].sort((a,b)=>a.localeCompare(b,'zh-CN'));
    cat.tokens=new Map();
    memory.set(code,cat);return cat;
  }
  async function getCatalog(code,force=false){
    if(!Object.hasOwn(sources,code))throw Error('未知皮肤资料库');
    const old=memory.get(code);
    if(!force){
      if(old){
        if(Date.now()-old.checked>=(old.network==='offline'?30000:10*60000)&&!inflight.has(code)){
          void getCatalog(code,true).catch(()=>{});
        }
        return old;
      }
      // A new profile has no writable cache. Serve the packaged catalogue
      // immediately, even when the provider is slow or temporarily offline.
      for(const folder of new Set([store,seed])){
        try{
          const disk=JSON.parse(fs.readFileSync(path.join(folder,code+'.json'),'utf8'));
          const cached=catalogue(disk.rows,code,'cached',disk.updatedAt);
          if(folder!==store||!(Date.now()-Date.parse(disk.updatedAt)<10*60000)){
            void getCatalog(code,true).catch(()=>{});
          }
          return cached;
        }catch{}
      }
    }
    if(inflight.has(code))return !force&&old?old:inflight.get(code);
    const task=(async()=>{
      const file=path.join(store,code+'.json');
      try{
        const rows=await sources[code].fetch();
        const updatedAt=new Date().toISOString();
        const cat=catalogue(rows,code,'live',updatedAt,rows.notice||'');
        const tmp=file+'.'+randomUUID()+'.tmp';
        fs.writeFileSync(tmp,JSON.stringify({updatedAt,rows:[...cat.rows.values()]}));
        fs.renameSync(tmp,file);return cat;
      }catch(e){
        const message='当前资料源未完成联网更新';
        if(old){Object.assign(old,{checked:Date.now(),network:'offline',notice:message});return old;}
        for(const folder of new Set([store,seed])){
          try{
            const disk=JSON.parse(fs.readFileSync(path.join(folder,code+'.json'),'utf8'));
            return catalogue(disk.rows,code,'offline',disk.updatedAt,message);
          }catch{}
        }
        throw Error(message+'，请稍后重试。'+String(e.message||'').slice(0,160));
      }
    })();
    inflight.set(code,task);try{return await task;}finally{inflight.delete(code);}
  }
  const aliases={'暴徒':'狂徒','ak':'狂徒','vandal':'狂徒','幻象':'幻影','phantom':'幻影','大狙':'冥驹','operator':'冥驹','猴子':'孙悟空','大小姐':'孙尚香','小鲁班':'鲁班七号'};
  async function search(params){
    const code=params.get('catalog')||'hok';
    const cat=await getCatalog(code,params.get('refresh')==='1');
    const owner=params.get('owner')||'', q=(params.get('q')||'').trim().slice(0,150);
    const requested=q.replace(/^(?:请|帮我|我想|我要|给我|搜一下|查一下|搜索|找一下|找一款|找一张|看看|找|搜|查|要|看|王者荣耀|无畏契约|源能行动|手游|端游|的|\s)+/u,'').replace(/(?:的?(?:皮肤原图|皮肤抠图|皮肤|枪皮|原图|抠图|透明图))$/u,'').trim();
    const words=phrases.expand(requested).split(/[\s,，]+/).map(normal).filter(Boolean);
    const items=[];
    const group=code==='hok'?'poster':'weapon',lane=params.get('lane');
    for(const r of cat.rows.values()){
      if(params.get('group')&&params.get('group')!==group||!taxonomy.characterMatches(r,owner,lane))continue;
      let tokens=cat.tokens.get(r.key);
      if(!tokens){
        const title=normal(r.name),by=normal(r.owner);
        const text=[by+title,title+by,...(r.tags||[]).map(normal)].join('|');
        tokens={title,by,text,folded:text.replaceAll('的','')};cat.tokens.set(r.key,tokens);
      }
      const {title,by,text,folded}=tokens;
      let rank=0,matched=true;
      for(const w of words){const alt=aliases[w]||w;if(!text.includes(w)&&!text.includes(alt)&&!folded.includes(alt.replaceAll('的',''))){matched=false;break;}
        rank+=title===w?12:title.includes(w)?7:by===alt?4:1;}
      if(matched)items.push({r,rank});
    }
    items.sort((a,b)=>b.rank-a.rank);
    const limit=Math.max(1,Math.min(60,parseInt(params.get('limit')||'16',10)||16));const page=Math.max(0,Math.min(Math.max(0,Math.ceil(items.length/limit)-1),parseInt(params.get('page')||'0',10)||0));
    return {network:cat.network,notice:cat.notice,updatedAt:cat.updatedAt,total:items.length,counts:{[group]:items.length},catalogTotal:cat.rows.size,page,pages:Math.ceil(items.length/limit),
      owners:cat.owners,
      items:items.slice(page*limit,page*limit+limit).map(({r})=>({key:r.key,name:r.name,owner:r.owner,game:r.game,platform:r.platform,source:r.source,
        image:'/api/skins/image?catalog='+code+'&key='+r.key,...(r.sourceNote?{sourceNote:r.sourceNote}:{})}))};
  }
  async function entry(code,key){
    const cat=memory.get(code)||await getCatalog(code);
    const past=previous.get(code);
    const r=cat.rows.get(key)||(past&&past.expires>Date.now()&&past.rows.get(key));
    if(!r)throw Error('这条皮肤资料已更新，请重新搜索');return r;
  }
  async function image(r,small=false){
    const url=small&&publicImage(r.thumbnail)?r.thumbnail:r.image;
    if(pictures.has(url))return pictures.get(url);
    const headers={'User-Agent':'Mozilla/5.0','Referer':r.source};
    const response=await fetch(url,{headers,signal:AbortSignal.timeout(40000)});
    if(!response.ok)throw Error('原图服务器返回 '+response.status);
    const chunks=[];let length=0;
    for await(const chunk of response.body){
      length+=chunk.length;if(length>32*1024*1024)throw Error('原图超过 32 MB');chunks.push(chunk);
    }
    const bytes=Buffer.concat(chunks);
    const ext=bytes.subarray(1,4).toString()==='PNG'?'png':bytes[0]===255&&bytes[1]===216?'jpg':bytes.subarray(8,12).toString()==='WEBP'?'webp':'';
    if(!ext)throw Error('来源未返回可读取的图片');
    const asset={bytes,ext,type:ext==='jpg'?'image/jpeg':'image/'+ext};
    while(pictureBytes+length>64*1024*1024&&pictures.size){
      const oldest=pictures.keys().next().value;pictureBytes-=pictures.get(oldest).bytes.length;pictures.delete(oldest);
    }
    pictures.set(url,asset);pictureBytes+=length;return asset;
  }
  async function cutout(code,key){
    const id=code+':'+key;
    if(preparing.has(id))return preparing.get(id);
    const work=(async()=>{
      const row=await entry(code,key),source=await image(row);
      const dir=await fs.promises.mkdtemp(path.join(tmpdir(),'game-cutout-'));
      try{
        const input=path.join(dir,'original.'+source.ext),output=path.join(dir,'cutout.png');
        await fs.promises.writeFile(input,source.bytes);
        const {cutoutImage}=await import('./providers/cutout.mjs');
        await cutoutImage(input,output);
        return {bytes:await fs.promises.readFile(output),filename:clean(row.owner)+' - '+clean(row.name)+' - 透明.png'};
      }finally{await fs.promises.rm(dir,{recursive:true,force:true});}
    })();
    preparing.set(id,work);try{return await work;}finally{preparing.delete(id);}
  }
  return {search,cutout,links:async(code,key)=>({links:[{url:(await entry(code,key)).image,label:'皮肤原图'}]}),preview:async(code,key)=>image(await entry(code,key),true),original:async(code,key)=>{
    const row=await entry(code,key),asset=await image(row);return {...asset,filename:clean(row.owner)+' - '+clean(row.name)+'.'+asset.ext};
  }};
}
