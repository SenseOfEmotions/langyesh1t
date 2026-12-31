// Optional batch export. Use a local Playwright install and an existing Chromium/Edge/Chrome.
const fs=require('node:fs'), path=require('node:path'), {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
async function main(){
 const [src,out,mode='all']=process.argv.slice(2);
 if(!src||!out||!['all','draft','proofs'].includes(mode))throw Error('node render.cjs input.html new-output-folder [all|draft|proofs]');
 if(fs.existsSync(out))throw Error('Choose a new output folder');
 const executablePath=[process.env.COVER_BROWSER,chromium.executablePath(),
   'C:/Program Files/Google/Chrome/Application/chrome.exe','C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
   '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].find(f=>f&&fs.existsSync(f));
 const browser=await chromium.launch({executablePath,headless:true,args:['--disable-gpu','--force-color-profile=srgb']});
 try{
 const p=await browser.newPage({viewport:{width:1440,height:960}});
 const errors=[];
 p.on('pageerror',e=>errors.push(e.message));
 await p.goto(pathToFileURL(path.resolve(src)).href);
 const [ratios,scale]=await p.evaluate(async()=>{await ready;return [Object.keys(JOB.sizes),JOB.scale]});
 fs.mkdirSync(out,{recursive:true});
 for(const ratio of ratios){
   const label=ratio.replace(/[^a-z0-9]+/gi,'x');
   for(const polished of (mode==='all'?[false,true]:[true])){
     const data=await p.evaluate(([r,s,v])=>{
       const can=window.renderCover(r,s,{polish:v});
       return {png:can.toDataURL(),jpg:can.toDataURL('image/jpeg',.955),size:[can.width,can.height]};
     },[ratio,mode==='all'?scale:1,polished]);
     const file=path.join(out,label+(polished?'':'_base'));
     for(const ext of mode==='all'?(polished?['png','jpg']:['png']):['jpg']){
       if(!data[ext].startsWith('data:image/'))throw Error('Encoding failed');
       fs.writeFileSync(file+'.'+ext, Buffer.from(data[ext].split(',')[1],'base64'));
     }
     console.log(file,data.size);
   }
 }
 if(mode==='proofs'){
    const obj=await p.evaluate(()=>Object.fromEntries([...Studio.runs.entries()].map(([k,im])=>[k,im.toDataURL()])));
    if(!Object.keys(obj).length)throw Error('Remove proofs from project.json before rebuilding typeset masks.');
    fs.writeFileSync(path.join(out,'proofs.json'),JSON.stringify(obj));
 }
 if(errors.length)throw Error(errors.join('\n'));
 } finally {await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
