import http from 'node:http';
import {createStock} from './local-stock.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';

import {createDiscovery} from './discovery.mjs';
import {findRepositories} from './providers/github-media.mjs';
import { createSkinService } from './skins.mjs';
import { referenceRoute } from './reference-video.mjs';
import {saveRoute} from './providers/download-store.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(root, 'dist');
const host = '127.0.0.1';
const port = Number(process.env.LY_SUITE_LIBRARY_PORT || 39763);
const address = 'http://' + host + ':' + port;
const libraryId = createHash('sha256').update(root).digest('hex').slice(0, 16);
const skins=createSkinService(root);
const discovery=createDiscovery(root);
let localStock;
const mime = {
  '.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.gif':'image/gif','.avif':'image/avif',
  '.mp4':'video/mp4','.webm':'video/webm','.mov':'video/quicktime','.m4v':'video/mp4','.mkv':'video/x-matroska',
  '.mp3':'audio/mpeg','.wav':'audio/wav','.ogg':'audio/ogg','.m4a':'audio/mp4','.flac':'audio/flac',
  '.aac':'audio/aac','.opus':'audio/ogg','.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8'
};
function json(res,code,value) {
  res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  res.end(JSON.stringify(value));
}
function sendFile(req,res,file) {
  const stat = fs.statSync(file);
  const headers = {'Content-Type':mime[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'X-Content-Type-Options':'nosniff','Accept-Ranges':'bytes','Cache-Control':'no-cache'};
  let start=0, end=stat.size-1, code=200;
  if (req.headers.range) {
    const m=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if (!m || (!m[1]&&!m[2])) { res.writeHead(416,{'Content-Range':'bytes */'+stat.size}); return res.end(); }
    start=m[1] ? Number(m[1]) : Math.max(0,stat.size-Number(m[2]));
    end=m[1]&&m[2] ? Math.min(Number(m[2]),end):end;
    if (start>end || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)) { res.writeHead(416,{'Content-Range':'bytes */'+stat.size}); return res.end(); }
    headers['Content-Range']='bytes '+start+'-'+end+'/'+stat.size; code=206;
  }
  headers['Content-Length']=Math.max(0,end-start+1);
  res.writeHead(code,headers);
  if (req.method==='HEAD'||!stat.size) return res.end();
  const stream=fs.createReadStream(file,{start,end});
  stream.on('error',()=>res.destroy());
  res.on('close',()=>stream.destroy());
  stream.pipe(res);
}
const server=http.createServer(async(req,res)=>{
  try {
    if(req.headers.host!==host+':'+port) return json(res,403,{error:'无效的本机地址'});
    const url=new URL(req.url,address);
    const route=decodeURIComponent(url.pathname);
    if(route.startsWith('/api/local-stock/')){
      localStock??=createStock(root);
      return await localStock.route(req,res,url,address,json,sendFile);
    }
    if(['/api/library/save','/api/library/folder','/api/library/browser'].includes(route))return await saveRoute(req,res,url,address,json);
    if(route.startsWith('/api/references/'))return await referenceRoute(req,res,url,address,json);
    if(req.method==='POST'&&route==='/api/skins/cutout'){
      if(req.headers['x-library-action']!=='download'||(req.headers.origin&&req.headers.origin!==address))return json(res,403,{error:'请在网页点击下载'});
      const result=await skins.cutout(url.searchParams.get('catalog'),url.searchParams.get('key'));
      res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'no-store','Content-Length':result.bytes.length,
        'Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(result.filename)});
      return res.end(result.bytes);
    }
    if(!['GET','HEAD'].includes(req.method)) return json(res,405,{error:'不支持此操作'});
    if(route==='/api/asset-links'){
      const p=url.searchParams;
      const data=p.has('catalog')?await skins.links(p.get('catalog'),p.get('key')):await discovery.links(p.get('feed'),p.get('key'));
      return json(res,200,data);
    }
    if(route==='/api/discover')return json(res,200,await discovery.search(url.searchParams));
    if(route==='/api/github-repositories')return json(res,200,{items:await findRepositories(url.searchParams.get('q')||'',url.searchParams.get('game')||'')});
    if(route==='/api/discover/stream'||route==='/api/discover/download')return await discovery.stream(url.searchParams.get('feed'),url.searchParams.get('key'),req,res,route.endsWith('/download'));
    if(route==='/api/ping') return json(res,200,{libraryId});
    if(route==='/api/skins')return json(res,200,await skins.search(url.searchParams));
    if(route==='/api/skins/image'||route==='/api/skins/original'){
      const load=route.endsWith('/original')?skins.original:skins.preview;
      const image=await load(url.searchParams.get('catalog'),url.searchParams.get('key'));
      if(route.endsWith('/original'))res.setHeader('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(image.filename));
      res.writeHead(200,{'Content-Type':image.type,'Content-Length':image.bytes.length,'Cache-Control':'private, max-age=3600','X-Content-Type-Options':'nosniff'});
      return res.end(req.method==='HEAD'?undefined:image.bytes);
    }
    const file=path.resolve(dist,'.'+(route==='/'?'/index.html':route));
    if(!file.startsWith(dist+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()||!fs.realpathSync(file).startsWith(fs.realpathSync(dist)+path.sep)) return json(res,404,{error:'文件不存在'});
    return sendFile(req,res,file);
  } catch(e) {
    if(!res.headersSent&&!res.destroyed){res.removeHeader('Content-Disposition');json(res,400,{error:e.message});}
  }
});
function openBrowser() {
  spawn('rundll32.exe',['url.dll,FileProtocolHandler',address],{detached:true,stdio:'ignore',windowsHide:true}).unref();
}
server.on('error',async e=>{
  if(e.code==='EADDRINUSE') {
    try {
      if((await (await fetch(address+'/api/ping',{signal:AbortSignal.timeout(2000)})).json()).libraryId===libraryId) {
        if(process.argv.includes('--open')) openBrowser();
        return;
      }
    } catch {}
  }
  console.error('素材库启动失败：'+e.message); process.exitCode=1;
});
server.listen(port,host,()=>{
  console.log('游戏剪辑素材库已启动  '+address+'\n本窗口关闭后服务停止。');
  if(process.argv.includes('--open')) openBrowser();
});
