const fs=require('node:fs');
const path=require('node:path');
const [studio,source,output]=process.argv.slice(2);
async function browserFrames(times){
 const {chromium}=require(process.env.LANGYE_PLAYWRIGHT||path.join(process.env.USERPROFILE,'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'));
 const browser=await chromium.launch({channel:'msedge',headless:true});
 try{
  const page=await browser.newPage();
  await page.setContent('<input type="file"><video muted></video>');
  await page.locator('input').setInputFiles(source);
  await page.evaluate(()=>{document.querySelector('video').src=URL.createObjectURL(document.querySelector('input').files[0]);});
  await page.waitForFunction(()=>document.querySelector('video').readyState>=2,null,{timeout:8000});
  for(const second of times){
   const encoded=await page.evaluate(async s=>{
    const video=document.querySelector('video');
    await new Promise((resolve,reject)=>{
     const timer=setTimeout(()=>reject(Error('Seek timeout')),5000);
     video.onseeked=()=>{clearTimeout(timer);resolve();};
     video.currentTime=s;
    });
    const canvas=document.createElement('canvas');
    const ratio=Math.min(1,1080/Math.max(video.videoWidth,video.videoHeight));
    canvas.width=video.videoWidth*ratio;
    canvas.height=video.videoHeight*ratio;
    canvas.getContext('2d').drawImage(video,0,0,canvas.width,canvas.height);
    return canvas.toDataURL('image/jpeg',.85).split(',')[1];
   },second);
   fs.writeFileSync(path.join(output,second+'.jpg'),Buffer.from(encoded,'base64'));
  }
 }finally{await browser.close();}
}
const {engine,mountFile}=require(path.join(studio,'media-engine.cjs'));
(async()=>{
 const duration=Number(process.argv[5]);
 const chapters=process.argv.slice(6).map(Number).filter(Number.isInteger);
 const times=duration>0
   ? [...new Set([1,4,...chapters,...Array.from({length:12},(_,i)=>Math.floor(duration*(i+.5)/12))])].filter(s=>s<duration).sort((a,b)=>a-b)
   : [0,2,5,10,20,40];
 if(duration>0){
  try{await browserFrames(times);return;}catch{}
 }
 const ff=await engine(),name='source'+path.extname(source).toLowerCase();
 const close=mountFile(ff,name,source);
 try{
  for(const second of times){
   const target='frame'+second+'.jpg';
   ff.exec('-hide_banner','-loglevel','error','-protocol_whitelist','file,pipe','-format_whitelist','mov,matroska,webm,mpegts,avi','-ss',String(second),'-i',name,'-map','0:v:0','-frames:v','1','-an','-sn','-vf','scale=960:960:force_original_aspect_ratio=decrease','-q:v','4',target);
   let frame;
   try{frame=ff.FS.readFile(target);}catch{break;}
   if(!frame.length)break;
   fs.writeFileSync(path.join(output,second+'.jpg'),frame);
  }
 }finally{close();}
})().catch(()=>{process.exitCode=1;});

