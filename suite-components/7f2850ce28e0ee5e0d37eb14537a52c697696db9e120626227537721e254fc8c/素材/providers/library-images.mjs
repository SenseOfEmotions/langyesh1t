// Only share complete responses from the existing media resolver. A resized
// thumbnail, byte range or HTML landing page must never become a saved original.
export function imageReader(download,verify,{capacity=24*1024**2,limit=6*1024**2,ttl=300000}={}){
 const cache=new Map(),pending=new Map();
 let used=0;
 function drop(key){
   used-=cache.get(key).bytes.length;cache.delete(key);
 }
 function take(key){
   const hit=cache.get(key);
   if(!hit)return null;
   if(Date.now()>=hit.until){drop(key);return null}
   cache.delete(key);cache.set(key,hit);
   return new Response(hit.bytes,{headers:hit.headers});
 }
 async function read(record,signal,key,retry=true){
   const idle=new AbortController();
   const response=await download(record,null,AbortSignal.any([signal,idle.signal]));
   const length=Number(response.headers.get('content-length'));
   const control=response.headers.get('cache-control')||'';
   const seconds=Number(control.match(/\bmax-age=(\d+)/i)?.[1]??Infinity);
   if(response.status!==200||response.headers.has('content-range')||response.headers.has('content-encoding')||
     /no-store|no-cache/i.test(control)||!seconds||!(length>0&&length<=Math.min(capacity,limit)))return response;
   // A remote host can accept the request and then stop mid-file. No partial
   // response has reached the caller, so one fresh request is safe here.
   const chunks=[];let timer,size=0;
   function restart(){
     clearTimeout(timer);timer=setTimeout(()=>idle.abort(),14000);
   }
   try{
     restart();
     for await(const chunk of response.body){
       size+=chunk.length;
       if(size>length)throw Error('图片大小已变化，请刷新素材。');
       chunks.push(chunk);restart();
     }
   }catch(e){
     if(signal.aborted)throw signal.reason;
     if(!idle.signal.aborted&&e.name!=='TypeError')throw e;
     if(retry)return read(record,signal,key,false);
     throw Error('图片下载中断，请稍后重试。');
   }finally{clearTimeout(timer)}
   const bytes=Buffer.concat(chunks);
   if(length!==bytes.length)throw Error('图片未下载完整，请重新获取。');
   const format=verify(bytes,'image');
   if(!['png','webp','jpg','gif'].includes(format))throw Error('来源没有返回可用的图片。');
   while(used+length>capacity)drop(cache.keys().next().value);
   used+=length;
   cache.set(key,{bytes,headers:new Headers(response.headers),until:Date.now()+Math.min(ttl,seconds*1000)});
   return new Response(bytes,{headers:response.headers});
 }
 return async(record,range,signal)=>{
   if(record.kind!=='image'||!record.media||range||record.transport)return download(record,range,signal);
   const key=record.key+'|'+record.media;
   const other=pending.get(key);
   if(other){
     // If a thumbnail was removed while loading, a separate save can still run.
     try{await other}catch(error){if(error?.name!=='AbortError')throw error}
   }
   signal.throwIfAborted();
   const hit=take(key);
   if(hit)return hit;
   if(other||pending.size>=6)return download(record,range,signal);
   const job=read(record,signal,key);
   pending.set(key,job);
   try{return await job}finally{pending.delete(key)}
 };
}
