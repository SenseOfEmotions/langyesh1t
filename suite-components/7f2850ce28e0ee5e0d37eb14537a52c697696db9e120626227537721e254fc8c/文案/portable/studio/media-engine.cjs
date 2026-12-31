const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url');
async function engine() {
  const dir=path.join(__dirname,'ui','engine');
  globalThis.self={location:{href:pathToFileURL(path.join(dir,'core.js')).href}};
  const parts=await Promise.all(Array.from({length:6},(_,i)=>fs.promises.readFile(path.join(dir,'core.'+i+'.bin'))));
  return require(path.join(dir,'core.js'))({wasmBinary:Buffer.concat(parts)});
}
// FFmpeg seeks into the local source directly; large videos need not be copied into WebAssembly memory.
function mountFile(ff,name,file,mode='r') {
  const fd=fs.openSync(file,mode),size=fs.fstatSync(fd).size;
  try {
    ff.FS.writeFile(name,new Uint8Array());
    const node=ff.FS.lookupPath(name).node,original=node.stream_ops;
    node.usedBytes=size;
    node.stream_ops={...original,read(_stream,buffer,offset,length,position){
      return fs.readSync(fd,buffer,offset,Math.max(0,Math.min(length,node.usedBytes-position)),position);
    }};
    // Let the muxer seek, rewrite headers and move the MP4 index without holding the film in WASM memory.
    if(mode==='w+')node.stream_ops.write=(_stream,buffer,offset,length,position)=>{
      const count=fs.writeSync(fd,buffer,offset,length,position);
      node.usedBytes=Math.max(node.usedBytes,position+count);
      return count;
    };
  }catch(error){fs.closeSync(fd);throw error}
  return ()=>fs.closeSync(fd);
}
module.exports={engine,mountFile};
