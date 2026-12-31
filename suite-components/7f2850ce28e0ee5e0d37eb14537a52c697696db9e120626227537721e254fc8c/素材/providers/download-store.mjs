import {randomUUID} from 'node:crypto';
import {constants,createWriteStream} from 'node:fs';
import {copyFile,link,lstat,mkdir,open,unlink} from 'node:fs/promises';
import {homedir} from 'node:os';
import path from 'node:path';
import childProcess from 'node:child_process';
import {Readable,Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';

const LIMIT=2*1024**3;
const uuid=/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
const directory=path.join(process.env.LANGYE_SUITE_DATA||path.join(homedir(),'Downloads'),'朗夜帧下载素材');
const allowed=new Set(['mp4','m4a','webm','mov','png','jpg','gif','webp','mp3','wav','aac','ogg','flac']);
class Problem extends Error {}
const bad=()=>new Problem('这个文件需要在素材库重新获取。');

// Only existing local, user-selected assets can be saved. Never accept a
// remote address, a file path, a custom destination or a redirect here.
export function localDownload(value){
  if(typeof value!=='string'||value.length>250||!/^\/api\/[a-z]+\/[a-z]+\?[a-zA-Z0-9=&_-]+$/.test(value))throw bad();
  const {pathname,searchParams:p}=new URL(value,'http://localhost');
  if(p.size!==new Set(p.keys()).size)throw bad();
  const id=p.get('id');
  if(uuid.test(id)&&p.size<=2){
    if(pathname==='/api/references/track'&&p.get('save')==='1')return pathname+'?id='+id+'&save=1';
    if(pathname==='/api/references/file'&&(p.size===1||p.get('keep')==='1'))return pathname+'?id='+id+'&keep=1';
  }
  if(p.size===2&&/^[a-f\d]{32}$/i.test(p.get('key')||'')){
    if(pathname==='/api/skins/original'&&/^(hok|valpc|valmobile)$/.test(p.get('catalog')))return pathname+'?'+p;
    if(pathname==='/api/discover/download'&&/^[a-z0-9-]{1,48}$/.test(p.get('feed')||''))return pathname+'?'+p;
  }
  throw bad();
}

export function mediaName(value){
  const text=String(value||'').normalize('NFKC').replace(/[\x00-\x1f\x7f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]/g,' ')
    .replace(/\s+/g,' ').replace(/^[ .]+|[ .]+$/g,'').replace(/\.(?:m4a|mp4|webm|mov|jpe?g|png|webp|gif|mp3|wav|ogg|opus|aac|flac)$/i,'');
  const name=Array.from(text).slice(0,72).join('').replace(/[ .]+$/g,'')||'素材';
  return /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9]|conin\$|conout\$)\s*(?:\.|$)/i.test(name)?'_'+name:name;
}

function extension(bytes,type){
  const head=bytes.toString('latin1',0,12);
  if(bytes.length<12||!/^((video|audio|image)\/|application\/octet-stream)/i.test(type))throw new Problem('原站未提供可用的媒体文件，请刷新链接。');
  if(head.slice(4,8)==='ftyp')return /^audio\//.test(type)?'m4a':type==='video/quicktime'?'mov':'mp4';
  if(head.startsWith('RIFF')&&head.endsWith('WEBP'))return 'webp';
  if(head.startsWith('RIFF')&&head.endsWith('WAVE'))return 'wav';
  if(head.startsWith('\x89PNG\r\n\x1a\n'))return 'png';
  if(head.startsWith('\xff\xd8\xff'))return 'jpg';
  if(head.startsWith('GIF87a')||head.startsWith('GIF89a'))return 'gif';
  if(head.startsWith('OggS'))return 'ogg';
  if(head.startsWith('fLaC'))return 'flac';
  if(head.startsWith('\x1aE\xdf\xa3'))return 'webm';
  if(head.startsWith('ID3'))return 'mp3';
  if(bytes[0]===255&&(bytes[1]&224)===224)return (bytes[1]&246)===240?'aac':'mp3';
  throw new Problem('文件格式与预期不符，已停止保存。');
}

// Confirm MP4 top-level box bounds using a few random reads. A header or a
// thumbnail by itself is never a completed video, even without Content-Length.
async function checkMovie(file,size){
  const f=await open(file,'r'),buf=Buffer.alloc(16);
  try{
    let pos=0,movie=false,media=false;
    for(let i=0;pos<size&&i<200000;i++){
      const {bytesRead}=await f.read(buf,0,16,pos);
      if(bytesRead<8)break;
      let len=buf.readUInt32BE(0);
      const type=buf.toString('latin1',4,8),min=len===1?16:8;
      if(len===1){
        if(bytesRead<16)break;
        len=Number(buf.readBigUInt64BE(8));
      }else if(len===0)len=size-pos;
      if(!Number.isSafeInteger(len)||len<min||pos+len>size)break;
      if(type==='moov'&&len>min)movie=true;
      if(type==='mdat'&&len>min)media=true;
      pos+=len;
    }
    if(pos!==size||!movie||!media)throw new Problem('视频文件不完整，请重新获取。');
  }finally{await f.close()}
}

async function ensureFolder(folder){
  await mkdir(folder,{recursive:true});
  const info=await lstat(folder);
  if(!info.isDirectory()||info.isSymbolicLink())throw new Problem('下载目录不可用，请检查工作区。');
}

async function publish(temp,folder,name,ext){
  if(!allowed.has(ext))throw bad();
  for(let i=0;i<1000;i++){
    const file=name+(i?' ('+i+')':'')+'.'+ext;
    const dest=path.join(folder,file);
    try{
      try{await link(temp,dest)}
      catch(e){
        if(!['ENOTSUP','EPERM','EOPNOTSUPP','EINVAL','ENOSYS','EXDEV'].includes(e.code))throw e;
        await copyFile(temp,dest,constants.COPYFILE_EXCL);
      }
      return file;
    }catch(e){if(e.code!=='EEXIST')throw e}
  }
  throw new Problem('同名文件过多，请先整理下载目录。');
}

function upstreamName(header){
  try{return decodeURIComponent(header?.match(/filename\*=UTF-8''([^;]+)/i)?.[1]||'')}catch{return ''}
}

export async function saveMedia({source,name},address,{folder=directory,signal,progress=()=>{},request=fetch}={}){
  const route=localDownload(source);
  await ensureFolder(folder);
  const response=await request(address+route,{redirect:'error',signal,headers:{'Accept-Encoding':'identity'}});
  // A few CDNs deliver an entire object as one 206 response. A true slice,
  // an unknown total or an inconsistent Content-Length must never be saved.
  const range=response.headers.get('content-range')||'';
  const parts=/^bytes 0-(\d+)\/(\d+)$/i.exec(range);
  const full=response.status===206&&parts&&Number(parts[1])+1===Number(parts[2])&&
    (!response.headers.has('content-length')||Number(response.headers.get('content-length'))===Number(parts[2]));
  if(!(response.status===200&&!range||full)||!response.body){
    if(response.status===400||response.status===404){
      const error=(await response.json().catch(()=>null))?.error;
      if(error==='地址已过期，请重新获取')throw new Problem(error);
      if(error==='原站文件已变化，请刷新链接重新核对画质。')throw new Problem(error);
    }else await response.body?.cancel().catch(()=>{});
    throw new Problem('没能获取完整文件，建议刷新链接或打开原页检查。');
  }
  const type=(response.headers.get('content-type')||'').split(';')[0].toLowerCase();
  const total=Number(full?parts[2]:response.headers.get('content-length')||0);
  if(!Number.isSafeInteger(total)||total<0||total>LIMIT){
    await response.body.cancel().catch(()=>{});throw new Problem('文件大小异常或超过 2 GB，请选择其他画质。');
  }
  const title=mediaName(name||upstreamName(response.headers.get('content-disposition')));
  const temp=path.join(folder,'.langye-'+randomUUID()+'.part');
  let bytes=0,head=Buffer.alloc(0),last=0;
  const count=new Transform({transform(block,_,done){
    bytes+=block.length;
    if(bytes>LIMIT||total&&bytes>total)return done(new Problem('文件大小异常或超过 2 GB。'));
    if(head.length<16)head=Buffer.concat([head,block.subarray(0,16-head.length)]);
    if(Date.now()-last>=250){last=Date.now();progress({bytes,total})}
    done(null,block);
  }});
  try{
    await pipeline(Readable.fromWeb(response.body),count,createWriteStream(temp,{flags:'wx',mode:0o600}),{signal});
    if(!bytes||total&&total!==bytes)throw new Problem('文件不完整，已取消保存。');
    const ext=extension(head,type);
    if(['mp4','mov','m4a'].includes(ext))await checkMovie(temp,bytes);
    signal?.throwIfAborted();
    const file=await publish(temp,folder,title,ext);
    return {file,bytes,folder};
  }finally{await unlink(temp).catch(()=>{})}
}

export function officialPage(target){
  if(target==='aix')return 'https://aixdownloader.com/zh/';
  if(typeof target==='string'&&/^dy:\d{10,23}$/.test(target))return 'https://www.douyin.com/video/'+target.slice(3);
  throw bad();
}

async function openLocation(target){
  if(process.platform!=='win32'||!process.env.SystemRoot)throw new Problem('请在文件管理器或浏览器中打开。');
  await new Promise((resolve,reject)=>{
    // Explorer honors SW_HIDE even when it hands the folder to an existing shell.
    const child=childProcess.spawn(path.join(process.env.SystemRoot,'explorer.exe'),[target],
      {stdio:'ignore',windowsHide:target!==directory,detached:true});
    child.once('error',reject);child.once('spawn',()=>{child.unref();resolve()});
  });
}

function friendly(error){
  if(error instanceof Problem)return error.message;
  if(error?.code==='ENOSPC')return '磁盘空间不足，清理空间后再试。';
  if(['EACCES','EPERM','EROFS','ENAMETOOLONG'].includes(error?.code))return '请检查下载目录的写入权限和路径长度。';
  if(error?.name==='TimeoutError'||error?.name==='AbortError')return '下载超时或已取消。';
  return '文件保存中断，请检查网络和工作区磁盘空间。';
}

let active=0;
export async function saveRoute(req,res,url,address,json){
  if(req.method!=='POST'||req.headers.origin!==address||req.headers['x-library-action']!=='save')
    return json(res,403,{error:'请在素材库操作。'});
  if(url.pathname==='/api/library/folder'){
    try{await ensureFolder(directory);await openLocation(directory);return json(res,200,{folder:directory})}
    catch{return json(res,400,{error:'无法自动打开，请在文件管理器中打开下载目录。',folder:directory})}
  }
  if(url.pathname==='/api/library/browser'){
    try{
      // Only a fixed page or a public video number. No external URL argument.
      await openLocation(officialPage(url.searchParams.get('target')));
      return json(res,200,{ok:true});
    }catch{return json(res,400,{error:'请复制链接到浏览器打开。'})}
  }
  if(active>=3)return json(res,429,{error:'当前有三个文件正在保存，请稍后再试。'});
  let input;
  try{
    const parts=[];let length=0;
    for await(const block of req){length+=block.length;if(length>4096)throw bad();parts.push(block)}
    input=JSON.parse(Buffer.concat(parts).toString('utf8'));
    localDownload(input.source);
    if(input.name!==undefined&&typeof input.name!=='string')throw bad();
  }catch{return json(res,400,{error:'请选择刚刚获取的素材。'})}
  const stop=new AbortController(),signal=AbortSignal.any([stop.signal,AbortSignal.timeout(300000)]);
  res.once('close',()=>stop.abort());
  const send=v=>{if(!res.destroyed&&!res.writableEnded)res.write(JSON.stringify(v)+'\n')};
  if(active>=3)return json(res,429,{error:'当前有三个文件正在保存，请稍后再试。'});
  active++;
  try{
    res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    send({bytes:0,total:0});
    const result=await saveMedia(input,address,{signal,progress:send});
    send({...result,done:true});
  }catch(e){send({error:friendly(e)})}
  finally{active--;if(!res.destroyed)res.end()}
}
