const path = require('node:path');
const fs = require('node:fs');
const {chromium} = require(process.env.LANGYE_PLAYWRIGHT || path.join(process.env.USERPROFILE, '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'));

async function main(id) {
  if (!/^[1-9]\d{8,18}$/.test(id)) throw Error('Invalid work');
  const executablePath = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe'].find(fs.existsSync);
  const browser = await chromium.launch({executablePath, headless:true});
  try {
    const page = await browser.newPage();
    const url = 'https://open.douyin.com/player/video?vid=' + id;
    if(process.argv[3]==='--info'){
      await page.route('**/*',require('./text-page.cjs').mediaFree);
      const details=page.waitForResponse(r=>new URL(r.url()).pathname==='/aweme/v1/web/aweme/detail/',{timeout:13000});
      const [response]=await Promise.all([details,page.goto(url,{waitUntil:'domcontentloaded',timeout:13000})]);
      const item=(await response.json()).aweme_detail;
      if(String(item?.aweme_id)!==id)throw Error('Work mismatch');
      process.stdout.write(JSON.stringify({title:item.desc,published:item.create_time,author:item.author?.nickname,
        stats:item.statistics,duration:item.duration/1000}));
      return;
    }
    await page.goto(url, {waitUntil:'domcontentloaded',timeout:13000});
    await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2, null, {timeout:12000});
    if (page.url() !== url) return;
    const data = await page.locator('video').evaluate(v => ({
      media:v.currentSrc, duration:v.duration, title:document.body.innerText.split('\n')[1]
    }));
    if (!(data.duration > 0 && data.duration <= 1800)) throw Error('Duration');
    const media = new URL(data.media);
    if (media.protocol !== 'https:' || !media.hostname.endsWith('.douyinvod.com')) throw Error('Unsupported source');
    const stream = await page.evaluateHandle(async src => {
      const res = await fetch(src, {redirect:'error', signal:AbortSignal.timeout(85000)});
      if (res.status !== 200 || Number(res.headers.get('content-length')) > 240*1024**2) throw Error('Unavailable media');
      return res.body.getReader();
    }, data.media);
    const dest = fs.openSync(process.argv[3], 'wx');
    let size = 0;
    try {
      while (true) {
        const chunk = await stream.evaluate(async reader => {
          const {done,value} = await reader.read();
          if (done) return null;
          let bytes = '';
          for (let i=0; i<value.length; i+=16384) bytes += String.fromCharCode(...value.subarray(i,i+16384));
          return btoa(bytes);
        });
        if (chunk === null) break;
        const bytes = Buffer.from(chunk, 'base64');
        size += bytes.length;
        if (size > 240*1024**2) throw Error('Media size');
        fs.writeFileSync(dest, bytes);
      }
    } finally {
      fs.closeSync(dest);
    }
    process.stdout.write(JSON.stringify({duration:data.duration,title:data.title}));
  } finally {
    await browser.close();
  }
}
main(process.argv[2]).catch(()=>{process.exitCode=1;});
