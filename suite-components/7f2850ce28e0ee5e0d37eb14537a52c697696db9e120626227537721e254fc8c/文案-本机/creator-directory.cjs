// Read the creator's public share page and the public collections linked by their works.
const fs=require("node:fs");
const path=require("node:path");
const {chromium,devices}=require(process.env.LANGYE_PLAYWRIGHT||path.join(process.env.USERPROFILE,".cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright"));
const {playerItem,mediaFree,reportDirectoryPage}=require("./text-page.cjs");
const videoId=value=>typeof value==="string"&&/^\d{16,19}$/.test(value);
const validOwner=value=>typeof value==="string"&&/^[\w-]{8,160}$/.test(value);

async function parallel(items,operation){
 const iterator=items[Symbol.iterator]();
 await Promise.all([0,1,2].map(async()=>{for(const item of iterator)await operation(item);}));
}
async function firstListing(page,url,matches){
 const wait=page.waitForResponse(r=>matches(new URL(r.url())),{timeout:19000});
 const [response]=await Promise.all([wait,page.goto(url,{waitUntil:"commit",timeout:19000})]);
 return response;
}
async function pages(context,initial,cursorKey,read,deadline){
 let data=await initial.json(),url=new URL(initial.url());
 const seen=new Set([url.searchParams.get(cursorKey)||"0"]);
 while(Date.now()<deadline){
  if(data.status_code!==0||!Array.isArray(data.aweme_list))return false;
  read(data.aweme_list);
  if(data.has_more===false||data.has_more===0)return true;
  const next=String(data[cursorKey]??"");
  if(!data.has_more||!data.aweme_list.length||!/^\d+$/.test(next)||seen.has(next))return false;
  seen.add(next);url.searchParams.set(cursorKey,next);
  const res=await context.request.get(url.href,{timeout:8500,maxRedirects:0});
  try{if(!res.ok())return false;data=await res.json();}finally{await res.dispose();}
 }
 return false;
}
async function readDirectory(owner,known){
 const executablePath=["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe","C:/Program Files/Google/Chrome/Application/chrome.exe"].find(fs.existsSync);
 const browser=await chromium.launch({executablePath});
 const works=new Map(),albums=new Set(),hints=new Map(),members=new Set(),changed=new Set();
 let author="",reported=null,source="",uid="",ended=false;
 const deadline=Date.now()+145000;
 for(const seed of known)if(videoId(seed.id)){
  if(typeof seed.mix==="string"){hints.set(seed.id,seed.mix);if(videoId(seed.mix))albums.add(seed.mix);}
 }
 const add=(id,title,stamp,mix)=>{
  if(!videoId(id))return;
  const old=works.get(id);
  works.set(id,{id,owner,author,title:String(title||old?.title||"").slice(0,140),published:Number(stamp)||old?.published||0});
  changed.add(id);
  if(mix!==undefined){hints.set(id,mix);if(videoId(mix))albums.add(mix);}
 };
 const flush=()=>{
  if(changed.size)reportDirectoryPage({works:[...changed].map(id=>({...works.get(id),mix:hints.get(id)})),author,reportedTotal:reported,source});
  changed.clear();
 };
 const result=()=>({works:[...works.values()].map(w=>({...w,author,mix:hints.get(w.id)})),author,reportedTotal:reported,source,
                     complete:ended&&(reported===null?members.size>0:members.size>=reported),profileSeen:members.size});
 try{
  const mobile=await browser.newContext({...devices["Pixel 7"],locale:"zh-CN"});
  await mobile.route("**/*",route=>{
   const r=route.request(),u=new URL(r.url());
   return ["media","image","font"].includes(r.resourceType())||u.hostname.endsWith(".douyinvod.com")?route.abort():route.continue();
  });
  const page=await mobile.newPage(),share="https://www.iesdouyin.com/share/user/"+owner;
  try{
   const first=await firstListing(page,share,url=>url.origin==="https://www.iesdouyin.com"&&url.pathname==="/web/api/v2/aweme/post/"&&url.searchParams.get("sec_uid")===owner);
   await page.waitForFunction(()=>Boolean(window._ROUTER_DATA?.loaderData),null,{timeout:4000}).catch(()=>{});
   const profile=await page.evaluate(key=>{
    function find(x){if(!x||typeof x!=="object")return null;if(x.sec_uid===key&&typeof x.nickname==="string")return {name:x.nickname,count:x.aweme_count,uid:x.uid||x.user_id};for(const v of Object.values(x)){const r=find(v);if(r)return r;}return null;}
    return find(window._ROUTER_DATA?.loaderData);
   },owner);
   if(profile){author=profile.name;uid=String(profile.uid||"");if(Number.isSafeInteger(profile.count)&&profile.count>=0){reported=profile.count;source=share;}}
   ended=await pages(mobile,first,"max_cursor",items=>{
    for(const w of items){
     if(w.author?.sec_uid&&w.author.sec_uid!==owner)continue;
     // This public author feed omits author on some cards. Its URL is scoped to the exact sec_uid.
     if(!profile&&w.author?.sec_uid!==owner)continue;
     if(w.author?.sec_uid===owner && w.author.nickname)author=w.author.nickname;
     add(w.aweme_id,w.desc,w.create_time);members.add(w.aweme_id);
    }
    flush();
   },deadline);
  }catch{/* Other public surfaces can still return verified items. */}
  if(result().complete && known.every(seed=>members.has(seed.id)))return result();
  const player=await browser.newContext({locale:"zh-CN"});
  await player.route("**/*",mediaFree);
  const seeds=[...new Set([...works.keys(),...known.map(s=>s.id).filter(videoId)])];
  const inspect=async id=>{
   if(Date.now()>=deadline)return;
   const tab=await player.newPage();
   try{
    const w=await playerItem(tab,id);if(w?.author?.sec_uid!==owner)return;
    uid=String(w.author.uid||uid);author=w.author.nickname||author;
    add(id,w.desc,w.create_time,String(w.mix_info?.mix_id||""));
    flush();
   }catch{}finally{await tab.close();}
  };
  if(!/^\d+$/.test(uid)&&seeds.length)await inspect(seeds[0]);
  if(/^\d+$/.test(uid)){
   const publicPage="https://jingxuan.douyin.com/m/user/"+uid;
   try{
    await page.goto(publicPage,{waitUntil:"domcontentloaded",timeout:10000});
    const data=await page.evaluate(()=>{
     const p=window._SSR_DATA?.data?.storeState?.["user-page"];
     return p?{info:p.userInfo?.result,items:p.videoList?.result||[]}:null;
    });
    if(String(data?.info?.id)===uid){
     author=data.info.name||author;
     if(Number.isSafeInteger(data.info.videoTotalCount)&&data.info.videoTotalCount>=0){reported=data.info.videoTotalCount;source=publicPage;}
     for(const w of data.items)add(w.gid,w.title,w.publishTime);
     flush();
    }
   }catch{}
  }
  await parallel([...new Set([...seeds,...works.keys()])].filter(id=>!hints.has(id)),inspect);
  await parallel([...albums],async album=>{
   if(Date.now()>=deadline)return;
   const tab=await mobile.newPage();
   try{
    const resp=await firstListing(tab,"https://www.iesdouyin.com/share/mix/detail/"+album+"/",url=>url.origin==="https://www.iesdouyin.com"&&url.pathname==="/aweme/v1/mix/aweme/"&&url.searchParams.get("mix_id")===album);
    await pages(mobile,resp,"cursor",items=>{for(const w of items)if(w.author?.sec_uid===owner)add(w.aweme_id,w.desc,w.create_time,album);flush();},deadline);
   }catch{}finally{await tab.close();}
  });
  return result();
 }finally{await browser.close();}
}
if(require.main===module){
 const owner=process.argv[2];
 if(!validOwner(owner))throw Error("Invalid creator");
 readDirectory(owner,JSON.parse(fs.readFileSync(0,"utf8")||"[]")).then(x=>process.stdout.write(JSON.stringify(x))).catch(()=>process.stdout.write("{}"));
}
