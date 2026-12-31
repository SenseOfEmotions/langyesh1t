import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
const repo='just-lum/wzry-holo-cards';
const snapshot=fileURLToPath(new URL('../索引/github-files.json',import.meta.url));
const headers={'User-Agent':'Game-Asset-Library','Accept':'application/vnd.github+json'};
async function request(url){
  const response=await fetch(url,{headers,signal:AbortSignal.timeout(9000)});
  if(!response.ok)throw Error('GitHub 返回 '+response.status);
  return response.json();
}
export async function listMedia({refresh=false}={}){
  let previous;
  try{previous=JSON.parse(await fs.readFile(snapshot,'utf8'));}catch{}
  if(!refresh&&previous?.rows?.length){previous.rows.updatedAt=new Date(previous.checked).toISOString();return previous.rows;}
  try{
    const {tree,sha}=await request('https://api.github.com/repos/'+repo+'/git/trees/main?recursive=1');
    const rows=[];
    for(const file of tree){
      const match=/^assets\/(cutout|splash)\/\d+_([^/]+)\.(png|jpe?g)$/i.exec(file.path);
      if(!match||file.type!=='blob')continue;
      const [,type,owner,ext]=match,encoded=file.path.split('/').map(encodeURIComponent).join('/');
      const media='https://raw.githubusercontent.com/'+repo+'/'+sha+'/'+encoded;
      const category=type==='cutout'?'英雄抠图':'英雄海报';
      rows.push({id:file.path,name:owner+' · '+category,game:'王者荣耀',platform:'手游',kind:'image',category,owner,source:'https://github.com/'+repo+'/blob/'+sha+'/'+encoded,
        media,thumbnail:media,ext,publisher:'GitHub · just-lum',official:false,alpha:type==='cutout',tags:[owner,'GitHub','原皮',category]});
    }
    if(!rows.length)throw Error('GitHub 素材目录暂时为空');
    const tmp=snapshot+'.'+randomUUID()+'.tmp';await fs.writeFile(tmp,JSON.stringify({checked:Date.now(),rows}));await fs.rename(tmp,snapshot);
    return rows;
  }catch(e){if(previous?.rows?.length){previous.rows.notice='GitHub 暂用已同步目录';return previous.rows;}throw e;}
}
const repositories=new Map();
export async function findRepositories(query,game){
  const term=[game,query].filter(Boolean).join(' ').trim().slice(0,110);
  if(!term)return [];
  const old=repositories.get(term);if(old&&Date.now()-old.time<900000)return old.rows;
  const p=new URLSearchParams({q:term+' in:name,description,readme',per_page:'8'});
  const data=await request('https://api.github.com/search/repositories?'+p);
  const rows=(data.items||[]).map(r=>({key:'gh-'+r.id,name:r.full_name,game:game||'',kind:'page',category:'公开仓库',publisher:'GitHub',source:r.html_url,note:r.description||'',official:false}));
  if(repositories.size>=100)repositories.delete(repositories.keys().next().value);
  repositories.set(term,{time:Date.now(),rows});return rows;
}

