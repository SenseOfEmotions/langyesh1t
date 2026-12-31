import {spawn} from 'node:child_process';
import {createReadStream} from 'node:fs';
import {mkdtemp, readdir, rm, stat} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {pipeline} from 'node:stream/promises';
import {Readable} from 'node:stream';
import {fileURLToPath} from 'node:url';
import {contentSize,publicResponse} from './providers/douyin-mp4.mjs';
import {douyinId,douyinPlayerLinks} from './providers/douyin-player.mjs';

const worker = fileURLToPath(new URL('./providers/reference_video.py',import.meta.url));
const python = fileURLToPath(new URL('./运行环境/python/python.exe',import.meta.url));
import {publicFile as isDouyinFile,resolveDouyinShare} from './providers/douyin-player.mjs';
import {createResolver} from './providers/resolve-cache.mjs';
const lookup=createResolver(),resolveLinks=createResolver({limit:12,ttl:30000});
const shareCache=createResolver({limit:48,ttl:180000});
const expandShare=(url,refresh)=>shareCache(url,()=>resolveDouyinShare(url),{refresh});
const tempPrefix = 'game-reference-download-';
const tickets = new Map();
const jobs = new Map();
const tracks = new Map();
let inspecting = 0;

function publicURL(value) {
  if(typeof value !== 'string' || value.length > 10000) throw Error('请粘贴一条公开链接');
  let u;
  try { u=new URL(value); } catch { throw Error('没有识别到有效的网址'); }
  if(!['https:','http:'].includes(u.protocol)||u.username||u.password||(u.port&&!['80','443'].includes(u.port))||
     !u.hostname.includes('.')||/^(?:127\.|0\.|10\.|192\.168\.|169\.254\.)|(?:\.local|\.localhost)$/i.test(u.hostname))
    throw Error('请使用公开的网页或媒体地址');
  u.hash='';return u.href;
}
function stopWorker(child) {
  if(!child?.pid||child.exitCode!==null||child.signalCode!==null)return;
  if(process.platform==='win32'){
    const stop=spawn(path.join(process.env.SystemRoot,'System32','taskkill.exe'),['/pid',String(child.pid),'/t','/f'],{windowsHide:true,stdio:'ignore'});
    stop.on('error',()=>child.kill());
  } else child.kill('SIGKILL');
}
function run(payload, directory, deadline, onEvent, onStart) {
  return new Promise((resolve,reject)=>{
    const child=spawn(python,['-I','-B','-X','utf8',worker],{cwd:directory,windowsHide:true,stdio:['pipe','pipe','ignore']});
    onStart?.(child);
    let result, problem;
    const timeout=setTimeout(()=>{problem='来源响应超时，请重试或打开原页';stopWorker(child);},deadline);
    const lines=createInterface({input:child.stdout});
    lines.on('line',line=>{
      if(line.length>32000)return;
      let event;try{event=JSON.parse(line);}catch{return;}
      if(event.error)problem=event.error;
      else if(event.stage)onEvent?.(event);
      else result=event;
    });
    child.on('error',()=>{clearTimeout(timeout);reject(Error('视频组件无法启动，请完整解压压缩包'));});
    child.on('close',code=>{
      clearTimeout(timeout);
      if(code===0&&result&&!problem)resolve(result);
      else reject(Error(problem||'视频处理已中断，可重新尝试'));
    });
    child.stdin.on('error',()=>{});
    child.stdin.end(JSON.stringify(payload));
  });
}
async function cleanup(directory) {
  if(directory)await rm(directory,{recursive:true,force:true,maxRetries:4,retryDelay:200}).catch(()=>{});
}
const ttl=30*60*1000;
const timer=setInterval(()=>{
  const cutoff=Date.now()-ttl;
  for(const [id,r] of tracks)if(r.time<cutoff)tracks.delete(id);
  for(const [id,record] of tickets) if(record.time<cutoff) tickets.delete(id);
  for(const [id,job] of jobs)if(job.time<cutoff&&!['working','sending'].includes(job.state)){
    jobs.delete(id);void cleanup(job.dir);
  }
},60000);timer.unref();

// Remove expired temporary jobs from an interrupted previous session.
async function sweep() {
  for(const item of await readdir(tmpdir(),{withFileTypes:true})){
    if(!item.isDirectory()||!/^game-reference-download-[A-Za-z0-9]{6}$/.test(item.name))continue;
    const dir=path.join(tmpdir(),item.name);
    const s=await stat(dir).catch(()=>null);
    if(s&&Date.now()-s.mtimeMs>24*60*60*1000)await cleanup(dir);
  }
}
sweep().catch(()=>{});

async function inspect(value) {
  const url=publicURL(value);
  if(inspecting>=4)throw Error('正在解析其他链接，请稍后再试');
  inspecting++;
  try{
    const data=await run({action:'inspect',url},tmpdir(),55000);
    if(data.links)registerTracks(data);
    const source=publicURL(data.url||url);
    const id=randomUUID();
    if(tickets.size>=240)tickets.delete(tickets.keys().next().value);
    tickets.set(id,{time:Date.now(),source,data});
    return {...data,url:source,ticket:id};
  }finally{inspecting--;}
}
function registerTracks(data,douyinPlayer=false){
  for(const file of data.links||[]){
    const u=new URL(file.url);
    const douyin=douyinPlayer&&isDouyinFile(file.url);
    if(u.protocol!=='https:'||u.port||u.username||u.password||(!douyin&&!/(?:\.bilivideo\.com|\.bilivideo\.cn)$/i.test(u.hostname)))continue;
    const id=randomUUID();
    if(tracks.size>=256)tracks.delete(tracks.keys().next().value);
    tracks.set(id,{url:u.href,time:Date.now(),audio:file.label.startsWith('音频'),douyin,agent:douyin?data.userAgent:'Mozilla/5.0',
      referer:douyin&&file.origin==='page'?'https://www.douyin.com/':'https://open.douyin.com/',
      bytes:douyin?file.bytes:null,width:file.width,height:file.height});
    file.stream='/api/references/track?id='+id;
  }
}
function seconds(value){
  if(value==null)return null;
  if(!Number.isFinite(value)||value<0||value>7*86400)throw Error('时间点格式有误');
  return value;
}
function createJob(input) {
  const ticket=tickets.get(input.ticket);if(!ticket||Date.now()-ticket.time>ttl)throw Error('链接已过期，请重新解析');
  const {data,source:url}=ticket;
  if(!['best','720','audio'].includes(input.mode)||!(input.mode==='audio'?data.audio:input.mode==='720'?data.low:data.video))
    throw Error('来源没有所选格式');
  const start=seconds(input.start)||0, end=seconds(input.end);
  if((end!==null&&end<=start)||(data.duration&&(start>=data.duration||end!==null&&end>Math.ceil(data.duration))))throw Error('请检查片段起止时间和视频时长');
  if([...jobs.values()].filter(j=>j.state==='working').length>=2)throw Error('正在准备两个文件，完成后可继续下载');
  const id=randomUUID();
  const job={state:'working',stage:'正在连接来源',received:0,time:Date.now()};
  jobs.set(id,job);
  void (async()=>{
    try{
      job.dir=await mkdtemp(path.join(tmpdir(),tempPrefix));
      if(job.state==='cancelled')return;
      const result=await run({action:'download',url,mode:input.mode,start,end},job.dir,25*60*1000,event=>{
        if(job.state==='working'){job.stage=event.stage;job.received=event.received??job.received;}
      },child=>{job.child=child;});
      if(job.state==='cancelled')return;
      const file=input.mode==='audio'?'result.m4a':'result.mp4';
      if(result.file!==file)throw Error('下载结果格式异常');
      job.path=path.join(job.dir,file);job.bytes=(await stat(job.path)).size;
      if(!job.bytes)throw Error('来源返回了空文件');
      const title=String(data.title||'视频参考').replace(/[<>:"/\\|?*\u0000-\u001f]/g,' ').trim().slice(0,86)||'视频参考';
      job.name=title+(start||end!==null?' ('+start+'s-'+(end??'end')+'s)':'')+path.extname(file);
      job.state='ready';job.stage='文件已就绪';
    }catch(e){if(job.state!=='cancelled'){job.state='error';job.stage=e.message;}}
    finally{
      job.child=null;job.time=Date.now();
      if(job.state!=='ready')await cleanup(job.dir);
    }
  })();
  return {id};
}
async function body(req) {
  let n=0;const buffers=[];for await(const b of req){n+=b.length;if(n>24000)throw Error('链接文字过长');buffers.push(b);}
  try{return JSON.parse(Buffer.concat(buffers).toString('utf8'));}catch{throw Error('请求格式有误');}
}
export async function referenceRoute(req,res,url,address,json) {
  const route=url.pathname.slice('/api/references/'.length);
  if(req.method==='POST'){
    if(req.headers['x-library-action']!=='reference'||req.headers.origin&&req.headers.origin!==address)return json(res,403,{error:'请从素材库操作'});
    const input=await body(req);
    if(route==='resolve-share'){
      const source=publicURL(input.url);
      return json(res,200,{url:await expandShare(source,input.refresh===true)});
    }
    if(route==='links'){
      if(inspecting>=4)throw Error('正在解析其他素材，请稍后重试');
      inspecting++;
      try{
        let source=publicURL(input.url);
        if(new URL(source).hostname==='v.douyin.com'){
          source=await expandShare(source,input.refresh===true);
        }
        const vid=douyinId(source);
        const data=await resolveLinks(vid?'dy-'+vid:source,
          ()=>vid?douyinPlayerLinks(vid,input.refresh===true):run({action:'links',url:source},tmpdir(),50000),
          {refresh:input.refresh===true,valid:v=>!!v?.links?.length});
        registerTracks(data,!!vid);
        return json(res,200,{links:data.links,embed:data.embed,quality:data.quality});
      }
      finally{inspecting--;}
    }
    if(route==='inspect'){
      const key=publicURL(input.url);
      const item=await lookup(key,()=>inspect(key),{refresh:input.refresh===true,
        valid:data=>tickets.has(data.ticket)&&!!(data.video||data.audio)&&
          (!data.links||data.links.every(f=>!f.stream||tracks.has(f.stream.split('=')[1])))});
      return json(res,200,item);
    }
    if(route==='start')return json(res,202,createJob(input));
    if(route==='cancel'){
      const job=jobs.get(input.id);
      if(job?.state==='working'){job.state='cancelled';job.stage='已取消';stopWorker(job.child);}
      if(job?.state==='ready'){job.state='cancelled';job.stage='已取消';await cleanup(job.dir);}
      return json(res,200,{ok:true});
    }
  }
  if(req.method==='GET'){
    if(route==='track'){
      const track=tracks.get(url.searchParams.get('id'));
      if(!track||Date.now()-track.time>ttl)throw Error('地址已过期，请重新获取');
      const headers={'User-Agent':track.agent,'Accept-Encoding':'identity'};
      headers.Referer=track.douyin?track.referer:'https://www.bilibili.com/';
      if(/^bytes=\d*-\d*$/.test(req.headers.range||''))headers.Range=req.headers.range;
      const abort=new AbortController();res.once('close',()=>abort.abort());
      const upstream=await (track.douyin?publicResponse:fetch)(track.url,{headers,signal:AbortSignal.any([abort.signal,AbortSignal.timeout(240000)]),redirect:'error'});
      if(!upstream.ok){await upstream.body?.cancel();throw Error('媒体地址暂时不可用，请重新获取');}
      if(track.douyin){
        const size=contentSize(upstream.headers,upstream.status);
        if(!/^video\/mp4\b/i.test(upstream.headers.get('content-type')||'')||(track.bytes&&size&&track.bytes!==size)){
          await upstream.body?.cancel();throw Error('原站文件已变化，请刷新链接重新核对画质。');
        }
      }
      const out={'Content-Type':track.audio?'audio/mp4':'video/mp4','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
      if(url.searchParams.get('save')==='1')out['Content-Disposition']=track.douyin&&track.width?'attachment; filename="douyin_'+track.width+'x'+track.height+'.mp4"':'attachment; filename="reference.'+(track.audio?'m4a':'mp4')+'"';
      for(const k of ['content-length','content-range','accept-ranges'])if(upstream.headers.has(k))out[k]=upstream.headers.get(k);
      if(track.douyin&&!headers.Range&&track.bytes&&upstream.status===200)out['content-length']=String(track.bytes);
      res.writeHead(upstream.status,out);await pipeline(Readable.fromWeb(upstream.body),res);return;
    }
    const job=jobs.get(url.searchParams.get('id'));
    if(!job)return json(res,404,{error:'此任务已过期，请重新下载'});
    if(route==='status')return json(res,200,{state:job.state,stage:job.stage,received:job.received});
    if(route==='file'&&job.state==='ready'){
      if(url.searchParams.get('keep')==='1'){
        // Keep the verified job available to the shelf after a disk save,
        // and vice versa. The standard temporary-job timeout still applies.
        job.time=Date.now();
        res.writeHead(200,{'Content-Type':job.path.endsWith('.mp4')?'video/mp4':'audio/mp4','Content-Length':job.bytes,
          'X-Content-Type-Options':'nosniff','Cache-Control':'no-store','Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(job.name)});
        await pipeline(createReadStream(job.path),res);return;
      }
      job.state='sending';
      res.writeHead(200,{'Content-Type':job.path.endsWith('.mp4')?'video/mp4':'audio/mp4','Content-Length':job.bytes,
        'X-Content-Type-Options':'nosniff','Cache-Control':'no-store','Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(job.name)});
      try{await pipeline(createReadStream(job.path),res);job.state='sent';job.stage='已交给浏览器下载';await cleanup(job.dir);}
      catch{job.state='ready';}finally{job.time=Date.now();}
      return;
    }
  }
  return json(res,404,{error:'此下载当前不可用'});
}

