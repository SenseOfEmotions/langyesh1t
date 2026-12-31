// Read only the MP4 file type, movie header and track descriptions. A
// progressive file may store the movie atom after mdat, so skip by box size.
const firstRead=65536, maxMovie=1536*1024;

function boxAt(buf,start){
  if(start+8>buf.length)return null;
  const type=buf.toString('ascii',start+4,start+8);
  const wide=buf.readUInt32BE(start)===1,header=wide?16:8;
  if(start+header>buf.length)return null;
  const size=wide?Number(buf.readBigUInt64BE(start+8)):buf.readUInt32BE(start);
  if(size<header||!Number.isSafeInteger(size))return null;
  return {type,start,end:start+size,size,body:start+header};
}

function children(buf,parent,type){
  const items=[];let p=parent.body;
  while(p+8<=parent.end){
    const b=boxAt(buf,p);
    if(!b||b.end>parent.end)break;
    if(b.type===type)items.push(b);
    p=b.end;
  }
  return items;
}

export function movieInfo(buf){
  const moov=boxAt(buf,0);
  if(moov?.type!=='moov'||moov.end>buf.length)return null;
  const mvhd=children(buf,moov,'mvhd')[0];
  if(!mvhd||mvhd.body+20>mvhd.end)return null;
  const wide=buf[mvhd.body]===1,t=mvhd.body+(wide?20:12);
  if(t+(wide?12:8)>mvhd.end)return null;
  const scale=buf.readUInt32BE(t);
  const duration=(wide?Number(buf.readBigUInt64BE(t+4)):buf.readUInt32BE(t+4))/scale;
  if(!Number.isFinite(duration)||duration<=0||duration>604800)return null;
  let picture,hasAudio=false;
  for(const track of children(buf,moov,'trak')){
    const media=children(buf,track,'mdia')[0];
    const handler=media&&children(buf,media,'hdlr')[0];
    if(!handler||handler.body+12>handler.end)continue;
    const type=buf.toString('ascii',handler.body+8,handler.body+12);
    if(type==='soun')hasAudio=true;
    if(type!=='vide')continue;
    const tkhd=children(buf,track,'tkhd')[0];if(!tkhd)continue;
    const at=tkhd.body+(buf[tkhd.body]===1?12:0);
    if(at+84>tkhd.end)continue;
    let width=Math.round(buf.readUInt32BE(at+76)/65536),height=Math.round(buf.readUInt32BE(at+80)/65536);
    if(Math.abs(buf.readInt32BE(at+44))>Math.abs(buf.readInt32BE(at+40)))[width,height]=[height,width];
    if(width&&height&&(!picture||picture.width*picture.height<width*height))picture={width,height};
  }
  return picture?{...picture,duration,hasAudio}:null;
}

export function contentSize(headers,status){
  const range=headers.get('content-range')?.match(/^bytes \d+-\d+\/(\d+)$/i);
  const size=Number(range?.[1]||(status===200&&headers.get('content-length')));
  return Number.isSafeInteger(size)&&size>0?size:null;
}

// Retry only transient transport failures, and only for the same public URL.
// Expiry, access restrictions and interrupted requests must not be retried.
export async function publicResponse(url,options,request=fetch){
  for(let i=0;i<2;i++){
    try{
      const res=await request(url,options);
      if(i||![502,503,504].includes(res.status))return res;
      await res.body?.cancel().catch(()=>{});
    }catch(error){
      if(i||options.signal?.aborted||!['ECONNRESET','ETIMEDOUT','UND_ERR_SOCKET','UND_ERR_CONNECT_TIMEOUT','EAI_AGAIN'].includes(error.cause?.code))throw error;
    }
    await new Promise(resolve=>setTimeout(resolve,270));
    options.signal?.throwIfAborted();
  }
}

export async function inspectMp4(url,headers,request=fetch){
  let bytes;
  const signal=AbortSignal.timeout(9800);
  async function read(from,count){
    const resp=await publicResponse(url,{headers:{...headers,Range:'bytes='+from+'-'+(from+count-1)},
      signal,redirect:'error'},request);
    const reader=resp.body?.getReader();if(!reader)return null;
    try{
      if(![206,200].includes(resp.status)||!/^video\/mp4\b/i.test(resp.headers.get('content-type')||''))return null;
      if(from&&(resp.status!==206||!resp.headers.get('content-range')?.startsWith('bytes '+from+'-')))return null;
      const size=contentSize(resp.headers,resp.status);
      if(size&&bytes&&bytes!==size)return null;
      if(size)bytes=size;
      const blocks=[];let total=0;
      while(total<count){
        const {value,done}=await reader.read();if(done)break;
        const piece=Buffer.from(value.subarray(0,count-total));
        blocks.push(piece);total+=piece.length;
      }
      return Buffer.concat(blocks,total);
    } finally {await reader.cancel().catch(()=>{});reader.releaseLock()}
  }
  let buf=await read(0,firstRead);
  if(!buf||boxAt(buf,0)?.type!=='ftyp')return null;
  let offset=0,p=0;
  for(let i=0;i<12;i++){
    const box=boxAt(buf,p);if(!box)break;
    if(box.type==='moov'){
      if(box.size>maxMovie)break;
      const movie=box.end<=buf.length?buf.subarray(p,box.end):await read(offset+p,box.size);
      return {bytes,meta:movie&&movieInfo(movie)};
    }
    p=box.end;
    if(p+16>buf.length){
      offset+=p;
      if(!bytes||offset+8>bytes)break;
      buf=await read(offset,Math.min(bytes-offset,firstRead));if(!buf)break;
      p=0;
    }
  }
  return {bytes,meta:null};
}
