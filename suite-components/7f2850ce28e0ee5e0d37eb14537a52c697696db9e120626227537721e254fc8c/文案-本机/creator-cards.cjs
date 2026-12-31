"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { chromium } = require(process.env.LANGYE_PLAYWRIGHT || path.join(process.env.USERPROFILE, ".cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright"));
const { mediaFree, playerItem } = require("./text-page.cjs");

const maxInputBytes = 2 * 1024 * 1024;
const cdn = /(^|\.)(douyinpic\.com|douyincdn\.com|byteimg\.com|byteimg\.cn|pstatp\.com)$/i;

function imageUrl(value) {
  try {
    const url = new URL(value);
    if (!["https:", "http:"].includes(url.protocol) || !cdn.test(url.hostname) || url.port || url.username || url.password) return null;
    url.protocol = "https:";
    return url;
  } catch { return null; }
}

async function imageBytes(url) {
  const res = await fetch(url, {redirect:"error", signal:AbortSignal.timeout(7000),
    headers:{Referer:"https://open.douyin.com/", Range:"bytes=0-"+(maxInputBytes-1)}});
  const type = (res.headers.get("content-type") || "").split(";")[0];
  const total = Number((res.headers.get("content-range") || "").split("/")[1]);
  if (!res.ok || !/^image\/(?:jpeg|png|webp|avif)$/i.test(type) ||
      Number(res.headers.get("content-length")) > maxInputBytes || total > maxInputBytes) {
    await res.body?.cancel();
    throw Error("Thumbnail unavailable");
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > maxInputBytes) throw Error("Thumbnail too large");
    chunks.push(chunk);
  }
  return {type, bytes:Buffer.concat(chunks).toString("base64")};
}

async function thumbnail(page, options, known, edge) {
  for (const asset of options.filter(Boolean)) {
    const urls = (asset.url_list || []).map(imageUrl).filter(Boolean);
    if (!urls.length) continue;
    const source = crypto.createHash("sha256").update(String(asset.uri || urls[0].pathname)).digest("hex").slice(0,24);
    if (known && source === known) return {source};
    for (const url of urls.slice(0,2)) {
      try {
        const raw = await imageBytes(url);
        const packed = await page.evaluate(async ({raw, edge}) => {
          const bytes = Uint8Array.from(atob(raw.bytes), c => c.charCodeAt(0));
          const bitmap = await createImageBitmap(new Blob([bytes], {type:raw.type}));
          try {
            const ratio = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
            canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
            const ctx = canvas.getContext("2d", {alpha:false});
            ctx.fillStyle = "#fff"; ctx.fillRect(0,0,canvas.width,canvas.height);
            ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
            return {width:canvas.width, height:canvas.height, bytes:canvas.toDataURL("image/jpeg",0.78).split(",")[1]};
          } finally { bitmap.close(); }
        }, {raw,edge});
        if (packed.bytes.length <= 128 * 1024) return {source,...packed};
      } catch { /* Try the next published still or keep the last good thumbnail. */ }
    }
  }
  return null;
}

async function readPublicWork(context, id) {
  for (let attempt=0; attempt<2; attempt++) {
    const page=await context.newPage();
    try {
      return await playerItem(page,id);
    } catch (err) {
      if (attempt || err.name!=="TimeoutError" || await page.getByText(/安全验证|完成验证后|无权查看/).count()) return null;
    } finally { await page.close(); }
  }
  return null;
}

async function profilePortrait(context, owner) {
  const page = await context.newPage();
  try {
    const address = "https://www.douyin.com/user/"+owner;
    const reply = page.waitForResponse(r => {
      const url = new URL(r.url());
      return url.hostname.endsWith(".douyin.com") && url.pathname.includes("/user/profile/") && r.status()===200;
    },{timeout:8500}).then(r=>r.json()).catch(()=>null);
    await page.goto(address,{waitUntil:"domcontentloaded",timeout:13000});
    const data = await reply, user = data?.user || data?.user_info;
    if (user?.sec_uid===owner && user.avatar_thumb) return user.avatar_thumb;
    if (new URL(page.url()).pathname!=="/user/"+owner) return null;
    const img = page.locator('[data-e2e="user-info"] [data-e2e="user-avatar"] img, [data-e2e="user-info"] img[alt*="头像"]').first();
    if (await img.count()) return {url_list:[await img.getAttribute("src")]};
    return null;
  } finally { await page.close(); }
}

async function main() {
  const {owner, works, wantAvatar = true} = JSON.parse(fs.readFileSync(0,"utf8"));
  if (!/^[\w-]{8,160}$/.test(owner) || !Array.isArray(works) || works.length > 12 ||
      !works.every(w => /^\d{16,19}$/.test(w.uid))) throw Error("Invalid creator works");
  const executablePath = ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe","C:/Program Files/Google/Chrome/Application/chrome.exe"].find(fs.existsSync);
  const browser = await chromium.launch({executablePath,headless:true});
  try {
    const context = await browser.newContext({locale:"zh-CN",serviceWorkers:"block"});
    await context.route("**/*",mediaFree);
    const canvas = await context.newPage();
    const pending = [...works], items = [];
    let portrait;
    async function readWorks() {
      while (pending.length) {
        const w = pending.shift();
        try {
          const item = await readPublicWork(context,w.uid);
          if (!item || item.author?.sec_uid !== owner) continue;
          const at = Math.floor(Date.now()/1000), metrics = {}, stats = item.statistics || {};
          if (stats.aweme_id == null || String(stats.aweme_id) === w.uid) {
            for (const [label,key] of Object.entries({点赞:"digg_count",收藏:"collect_count",评论:"comment_count"})) {
              if (Number.isSafeInteger(stats[key]) && stats[key] >= 0) metrics[label] = stats[key];
            }
          }
          if (wantAvatar && !portrait && item.author.avatar_thumb) portrait = thumbnail(canvas,[item.author.avatar_thumb],null,112);
          const video = item.video || {};
          const cover = await thumbnail(canvas,[video.cover_original_scale,video.cover,video.origin_cover],w.known,400);
          items.push({uid:w.uid,at,metrics,cover,published:Number(item.create_time)||0,
            duration:Math.round(Number(video.duration || item.duration || 0)/1000)});
        } catch { /* Other public works can still be updated. */ }
      }
    }
    await Promise.all(Array.from({length:Math.min(2,works.length)},readWorks));
    let image = await portrait;
    if (wantAvatar && !image) {
      const photo = await profilePortrait(context,owner).catch(()=>null);
      if (photo) image = await thumbnail(canvas,[photo],null,112);
    }
    process.stdout.write(JSON.stringify({owner,items,avatar:image || null}));
  } finally { await browser.close(); }
}
main().catch(() => { process.exitCode=1; });