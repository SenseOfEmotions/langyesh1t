const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require(process.env.LANGYE_PLAYWRIGHT || path.join(process.env.USERPROFILE, ".cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright"));

function mediaFree(route) {
  const req = route.request();
  const url = new URL(req.url());
  const asset = ["document", "stylesheet", "script"].includes(req.resourceType());
  const metadata = ["xhr", "fetch"].includes(req.resourceType()) && /(^|\.)douyin\.com$/.test(url.hostname)
    && /aweme\/(?:v\d+\/)?(?:web\/)?(?:aweme\/(?:detail|post)|user\/profile)|\/open\/auth\/embed_video\/|\/player\/|\/subtitle\/|\/caption\//.test(url.pathname);
  if ((!asset && !metadata) || /\/play(?:wm)?\/|\.mp4\b|\.m4[avs]\b|\.m3u8\b|\.mp3\b/i.test(url.pathname) || /douyinvod\.com$/.test(url.hostname)) return route.abort();
  return route.continue();
}

function card(item) {
  return {id:String(item.aweme_id||""),title:(item.desc||item.item_title||"").slice(0,140),
    owner:item.author?.sec_uid||"",author:item.author?.nickname||"",published:Number(item.create_time)||0};
}

async function playerItem(page,id) {
  const details = page.waitForResponse(r=>{
    const url = new URL(r.url()), requested = url.searchParams.get("aweme_id");
    return url.pathname==="/aweme/v1/web/aweme/detail/" && (!requested || requested===id);
  },{timeout:14000});
  const [res] = await Promise.all([details,page.goto("https://open.douyin.com/player/video?vid="+id,{waitUntil:"domcontentloaded",timeout:15000})]);
  const item=(await res.json()).aweme_detail;
  return String(item?.aweme_id)===id ? item : null;
}

async function work(page,id,audioOnly=false) {
  const item=await playerItem(page,id);
  if(!item)return {};
  const source="https://www.douyin.com/video/"+id;
  const info={...card(item),body:"",evidence:source};
  if(audioOnly){
    const tracks=(item.video?.bit_rate_audio||[]).map(t=>t.audio_meta).filter(t=>t?.media_type==="audio" && t.fps===0 && t.size>0);
    tracks.sort((a,b)=>a.size-b.size);
    for(const t of tracks){
      const list=t.url_list||{},urls=Array.isArray(list)?list:[list.main_url,list.backup_url,list.fallback_url];
      const valid=urls.filter(x=>typeof x==="string" && /^https:\/\//.test(x));
      if(valid.length)return {id,size:t.size,urls:valid,duration:item.video.duration/1000};
    }
    return {};
  }
  for(const text of [item.asr_text,item.asrText,item.subtitle_text]){
    if(typeof text==="string" && text.trim() && text!==item.desc){info.body=text.trim();return info;}
  }
  let model={};
  try {model=JSON.parse(item.video?.video_model||"{}");} catch {}
  const tracks=[...(item.video?.caption_infos||[]),...(model.subtitle_infos||[])];
  for(const track of tracks.sort((a,b)=>Number(/zh|cmn/i.test(b.language_code||""))-Number(/zh|cmn/i.test(a.language_code||"")))){
    const raw=track.url||track.Url;
    if(typeof raw!=="string") continue;
    const u=new URL(raw);
    if(u.protocol!=="https:" || !/(^|\.)(douyin\.com|bytecdn\.cn|byteimg\.com|douyinvod\.com|volccdn\.com)$/.test(u.hostname) || /\/play\/|\.mp4/i.test(u.pathname)) continue;
    try{
      const res=await page.request.get(u.href,{maxRedirects:0,timeout:5500,headers:{Range:"bytes=0-499999"}});
      if(!res.ok()||!/(json|text|vtt|subrip)/i.test(res.headers()["content-type"]||""))continue;
      const rawText=await res.text();
      if(/^WEBVTT\b/.test(rawText)){
        info.body=rawText.split(/\r?\n/).filter(s=>s.trim()&&!/^(WEBVTT|\d+$|.*-->)/.test(s)).join("\n"); 
      }else{
        const data=JSON.parse(rawText),lines=data.utterances||data.body||data.subtitles||[];
        info.body=lines.map(l=>l.text||l.content||"").filter(Boolean).join("\n");
      }
      if(info.body) return info;
    }catch{}
  }
  return info;
}

function reportDirectoryPage(update){
  if(process.argv.includes("--progress"))process.stdout.write(JSON.stringify({page:update})+"\n");
}

async function profile(page,owner,interactive=false){
  const works=new Map();let author="",complete=false,reportedTotal=null,blocked="";
  const source="https://www.douyin.com/user/"+owner;
  page.on("response",async res=>{
    const url=new URL(res.url());
    if(!/(^|\.)douyin\.com$/.test(url.hostname)||!url.pathname.endsWith("/aweme/post/")||
      (url.searchParams.get("sec_user_id")||url.searchParams.get("sec_uid"))!==owner)return;
    try{
      const data=await res.json();if(data.status_code!==0||!Array.isArray(data.aweme_list))return;
      const batch=[];
      for(const item of data.aweme_list){
        const w=card(item);if(w.owner!==owner||!/^\d{16,19}$/.test(w.id))continue;
        if(!works.get(w.id)?.published)batch.push(w);
        works.set(w.id,w);author=w.author;
      }
      if(batch.length)reportDirectoryPage({works:batch,author,source,reportedTotal});
      if(data.has_more===0||data.has_more===false)complete=true;
    }catch{}
  });
  await page.goto(source,{waitUntil:"commit",timeout:15000});
  const readVisible=async()=>{
    const url=new URL(page.url());
    if(url.origin!=="https://www.douyin.com"||url.pathname!=="/user/"+owner)return;
    const visible=await page.evaluate(owner=>{
      const grid=document.querySelector('[data-e2e="user-post-list"]');
      const tab=[...document.querySelectorAll('[role="tab"],[data-e2e*="tab"]')].map(n=>n.innerText?.trim()).find(s=>/^作品\s*[\d,，]+$/.test(s||""));
      const rows=[];
      for(const a of grid?.querySelectorAll('a[href]')||[]){
        const url=new URL(a.href);
        if(url.hostname!=="www.douyin.com")continue;
        const id=url.pathname.match(/^\/video\/(\d{16,19})\/?$/)?.[1]||(url.pathname==="/user/"+owner&&url.searchParams.get("modal_id"));
        if(!/^\d{16,19}$/.test(id||""))continue;
        const caption=a.querySelector('img[alt]')?.alt||a.getAttribute("title")||"";
        rows.push({id,title:caption.slice(0,140)});
      }
      const blocked=/登录后查看更多作品/.test(grid?.innerText||"") || !rows.length && /登录后(?:才可|可以|可)?查看(?:该用户的)?作品|请完成(?:安全|滑块)验证|该(?:账|帐)号已设置为私密/.test(document.body?.innerText||"");
      return {rows,total:tab?Number(tab.replace(/[^\d]/g,"")):null,blocked};
    },owner);
    if(Number.isSafeInteger(visible.total)&&(visible.total>0||complete))reportedTotal=visible.total;
    const batch=[];
    for(const row of visible.rows)if(!works.has(row.id)){const work={...row,owner};works.set(row.id,work);batch.push(work);}
    if(batch.length)reportDirectoryPage({works:batch,author,reportedTotal,source});
    blocked=visible.blocked?"抖音主页提示需要登录、验证或作品未公开":"";
  };
  const stop=Date.now()+(interactive?260000:125000);
  let idle=0;
  while(!page.isClosed()&&Date.now()<stop && idle<(interactive?90:reportedTotal!==null&&works.size<reportedTotal?14:7)){
    const count=works.size;
    try{
      await readVisible();
      if(!interactive && blocked)break;
      if(reportedTotal!==null&&works.size>=reportedTotal)break;
      if(complete&&works.size&&reportedTotal===null)break;
      const last=page.locator('[data-e2e="user-post-list"] a[href]').last();
      if(await last.count()) await last.scrollIntoViewIfNeeded({timeout:1500}).catch(()=>{});
      if(!interactive||await last.count()){
        const bounds=await last.boundingBox({timeout:500}).catch(()=>null);
        if(bounds){const viewport=page.viewportSize();await page.mouse.move(Math.max(1,Math.min(viewport.width-2,bounds.x+bounds.width/2)),Math.max(1,Math.min(viewport.height-2,bounds.y+bounds.height/2)))}
        else await page.mouse.move(680,480);
        await page.mouse.wheel(0,2400);
      }
      await page.waitForTimeout(1500);
    }catch{if(page.isClosed())break;await new Promise(r=>setTimeout(r,300));}
    idle=works.size===count?idle+1:0;
  }
  if(!page.isClosed()&&!author && new URL(page.url()).href.split("?")[0]===source){
    const name=page.locator('[data-e2e="user-info"] h1,[data-e2e="user-title"]').first();
    author=(await name.innerText({timeout:1200}).catch(()=>"")).trim().slice(0,100);
  }
  if(!page.isClosed())await readVisible().catch(()=>{});
  return {works:[...works.values()],author,reportedTotal,source,blocked,complete:complete&&(reportedTotal===null?works.size>0:works.size>=reportedTotal)};
}

async function visibleScript(page,id){
  const source="https://www.douyin.com/video/"+id;
  await page.goto(source,{waitUntil:"domcontentloaded",timeout:13000});
  if(new URL(page.url()).pathname!=="/video/"+id)return {};
  const open=page.getByText(/^(?:查看|展开)?\s*AI\s*文稿$/i).first();
  try{await open.click({timeout:4000});}catch{return {};}
  const transcript=page.locator('[data-e2e*="transcript"],[data-e2e*="subtitle-content"],[class*="transcript-content" i], [role="dialog"]').filter({hasText:/文稿|字幕/}).first();
  try{
    const lines=(await transcript.innerText({timeout:2800})).split(/\n/).map(s=>s.trim()).filter(s=>s&&!/^(?:查看|展开|收起|复制|关闭|全文|AI\s*文稿|\d+:\d+)$/.test(s));
    const body=lines.join("\n");
    if(body.length>15&&!/扫码登录|登录后查看|暂无文稿|暂无字幕|暂不支持|文稿生成中/.test(body))return {id,title:await page.title(),body,evidence:source};
  }catch{}
  return {};
}

module.exports={mediaFree,playerItem,profile,reportDirectoryPage};
if(require.main===module)(async()=>{
  const [mode,id]=process.argv.slice(2);
  if(["work","page","audio"].includes(mode)?!/^\d{16,19}$/.test(id):!["profile","profile-window"].includes(mode)||!/^[\w-]{8,160}$/.test(id))throw Error("Invalid link");
  const executablePath=["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe","C:/Program Files/Google/Chrome/Application/chrome.exe"].find(fs.existsSync);
  if(mode==="profile-window"){
    const ctx=await chromium.launchPersistentContext(process.argv[4],{executablePath,headless:false,locale:"zh-CN"});
    try{
      const page=ctx.pages()[0]||await ctx.newPage();
      const data=await profile(page,id,true);
      process.stdout.write(JSON.stringify(data));
    }finally{await ctx.close().catch(()=>{});}
    return;
  }
  const browser=await chromium.launch({executablePath});
  try{
    const ctx=await browser.newContext({serviceWorkers:"block",locale:"zh-CN"});
    await ctx.route("**/*",mediaFree);
    const p=await ctx.newPage();
    const result=mode==="profile"?await profile(p,id):mode==="page"?await visibleScript(p,id):await work(p,id,mode==="audio");
    process.stdout.write(JSON.stringify(result));
  }finally{await browser.close();}
})().catch(()=>process.stdout.write("{}"));
