// Invoked by the local creator only. Use the material library's anonymous resolver,
// never a logged-in browser, arbitrary user URL, shell command or supplier-supplied path.
import {open,unlink} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

const maxBytes=256*1024*1024;
const check=(ok,code)=>{if(!ok)throw Object.assign(Error(code),{reason:code})};

export async function fetchReference(url,provider,fetcher=fetch){
  check(typeof url==='string'&&url.length<=160&&
    /^https:\/\/(?:v\.douyin\.com\/[A-Za-z0-9_-]{3,96}\/|www\.douyin\.com\/video\/[0-9]{10,23})$/.test(url),'format');
  const id=provider.douyinId(await provider.resolveDouyinShare(url));
  check(/^[0-9]{10,23}$/.test(id||''),'format');
  let result;
  try{result=await provider.douyinPlayerLinks(id)}
  catch(e){
    const reason=/仅供播放|受限|保存的视频/.test(e.message)?'restricted':/Edge|Chrome/.test(e.message)?'browser':'unavailable';
    check(false,reason);
  }
  const publicClips=(result.links||[]).filter(x=>x.kind==='video'&&provider.publicFile(x.url)&&!x.restricted&&
    Number.isFinite(x.duration)&&x.duration>0&&x.width>0&&x.height>0);
  check(publicClips.length,'unavailable');
  const choices=publicClips.filter(x=>x.duration<=300&&(!x.bytes||x.bytes<=maxBytes))
    .sort((a,b)=>Math.abs(Math.min(a.width,a.height)-720)-Math.abs(Math.min(b.width,b.height)-720)||a.bytes-b.bytes);
  check(choices.length,'size');
  const signal=AbortSignal.timeout(60000);
  for(const candidate of choices.slice(0,2)){
    let response,out,owned=false;
    try{
      const referer=candidate.origin==='embed'?'https://open.douyin.com/':'https://www.douyin.com/';
      const headers={Referer:referer,'Accept-Encoding':'identity'};
      if(typeof result.userAgent==='string'&&/^[\x20-\x7e]{5,512}$/.test(result.userAgent))headers['User-Agent']=result.userAgent;
      response=await fetcher(candidate.url,{redirect:'error',signal,credentials:'omit',headers});
      check(response.status===200&&!response.redirected&&/^video\/mp4\b/i.test(response.headers.get('content-type')||''),'unavailable');
      const length=Number(response.headers.get('content-length')||candidate.bytes);
      check(Number.isSafeInteger(length)&&length>0&&length<=maxBytes,'size');
      check(!candidate.bytes||candidate.bytes===length,'incomplete');
      out=await open('source.mp4','wx');owned=true;
      let total=0;
      for await(const chunk of response.body){
        total+=chunk.length;
        check(total<=length&&total<=maxBytes,'size');
        await out.writeFile(chunk);
      }
      check(total===length,'incomplete');
      await out.close();out=null;
      return {id,duration:candidate.duration};
    }catch(err){
      if(out)await out.close().catch(()=>{});
      if(owned)await unlink('source.mp4');
      if(err.reason==='size'||signal.aborted)throw err;
    }finally{await response?.body?.cancel().catch(()=>{})}
  }
  check(false,'incomplete');
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    let text='';
    for await(const buf of process.stdin){text+=buf;check(text.length<2048,'format')}
    const provider=await import('../../../素材/providers/douyin-player.mjs');
    const info=await fetchReference(JSON.parse(text).url,provider);
    process.stdout.write(JSON.stringify(info));
  }catch(e){
    process.stdout.write(JSON.stringify({reason:e.reason||'unavailable'}));
    process.exitCode=1;
  }
}
