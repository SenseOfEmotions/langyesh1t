const path=require('node:path');
const fs=require('node:fs');
const [id,out]=process.argv.slice(2);
async function main(){
 if(!/^[1-9]\d{8,18}$/.test(id))throw Error('invalid id');
 const runtime=path.join(process.env.USERPROFILE,'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
 const {chromium}=require(process.env.LANGYE_PLAYWRIGHT||runtime);
 const exe=['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','C:/Program Files/Google/Chrome/Application/chrome.exe'].find(fs.existsSync);
 const browser=await chromium.launch({executablePath:exe,headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1400,height:950},locale:'zh-CN'});
  await page.route('**/*',r=>r.request().resourceType()==='image'?r.continue():require('./text-page.cjs').mediaFree(r));
  const url='https://www.douyin.com/video/'+id;
  await page.goto(url,{waitUntil:'domcontentloaded',timeout:13000});
  if(new URL(page.url()).pathname!=='/video/'+id)return;
  const area=page.locator('[data-e2e="video-detail"], [data-e2e="video-player"], [data-e2e="feed-active-video"]').first();
  await area.waitFor({state:'visible',timeout:6500});
  const evidence=await page.evaluate(()=>{
   if(document.querySelector('iframe[src*="captcha"]')||document.body.innerText.includes('完成验证后即可继续访问'))return null;
   const find=selector=>[...document.querySelectorAll(selector)].find(n=>n.getBoundingClientRect().width&&n.getBoundingClientRect().height);
   const heading=find('[data-e2e="video-desc"],[data-e2e="detail-video-title"],h1');
   const title=(heading?.innerText||document.title.replace(/\s*[-–]\s*抖音.*$/,'')).trim();
   if(!title||/^(抖音|验证码|安全验证)$/.test(title))return null;
   const metrics={};
   for(const [k,t] of Object.entries({'点赞':'digg','收藏':'collect','评论':'comment','分享':'share'})){
    const node=find('[data-e2e="video-player-'+t+'"]');
    const s=node?.innerText?.trim();
    if(s&&/^(\d+|\d+(\.\d+)?[万亿])$/.test(s)) metrics[k]=s.includes('万')||s.includes('亿')?s:Number(s);
   }
   return {title:title.slice(0,140),metrics};
  });
  if(!evidence)return;
  await page.screenshot({path:path.join(out,'page.jpg'),type:'jpeg',quality:70,timeout:5000});
  process.stdout.write(JSON.stringify(evidence));
 }finally{await browser.close();}
}
main().catch(()=>{process.exitCode=1;});

