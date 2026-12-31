import { readFile } from 'node:fs/promises';

const snapshot = JSON.parse(await readFile(new URL('./delta-media.json', import.meta.url), 'utf8'));
const domesticCenter = 'https://df.qq.com/cp/a2026media/index.html';
const officialCatalog = 'https://apps.game.qq.com/cmc/cross?serviceId=423&source=ingame&typeids=2&filter=tag&sortby=sCreated&limit=50&start=0&tagids=143148,143150';
const operators = [...new Set(snapshot.filter(row => row.category === '干员立绘').map(row => row.owner))];
let current = snapshot;
let pendingRefresh;

export async function downloadOfficialVideo(record, range, signal) {
  if(!/^[A-Za-z0-9]{11}$/.test(record.videoId))throw Error('官方视频编号无效');
  for(const quality of ['shd','mp4']){
    const query=new URLSearchParams({vids:record.videoId,platform:'101001',otype:'json',defn:quality});
    const meta=await fetch('https://vv.video.qq.com/getinfo?'+query,{signal,redirect:'error'});
    if(!meta.ok)continue;
    const raw=await meta.text();
    let data;try{data=JSON.parse(raw.replace(/^\s*(?:QZOutputJson\s*=\s*)?/,'').replace(/;\s*$/,''));}catch{continue;}
    const v=data.vl?.vi?.[0];
    if(data.s!=='o'||!v||Number(v.drm)!==0||Number(v.cl?.fc)>1||!v.fvkey||!/^[\w.-]+\.mp4$/i.test(v.fn))continue;
    for(const server of v.ul?.ui||[]){
      let url;try{url=new URL(v.fn,server.url);}catch{continue;}
      if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.port||!url.hostname.endsWith('.qq.com'))continue;
      url.protocol='https:';url.searchParams.set('vkey',v.fvkey);
      const headers={Referer:new URL(record.source).origin+'/','Accept-Encoding':'identity'};
      if(range&&/^bytes=\d*-\d*$/.test(range))headers.Range=range;
      try{
        for(let hop=0;hop<5;hop++){
          const r=await fetch(url,{headers,signal,redirect:'manual'});
          if(r.status===416)return r;
          if(r.ok&&!/text\/|json|xml/i.test(r.headers.get('content-type')||''))return r;
          const loc=r.headers.get('location');await r.body?.cancel();
          if(!loc||![301,302,303,307,308].includes(r.status))break;
          url=new URL(loc,url);
          if(url.protocol!=='https:'||url.username||url.password||url.port||!/(?:\.qq\.com|\.smtcdns\.com)$/i.test(url.hostname))break;
        }
      }catch(e){if(signal.aborted)throw e;}
    }
  }
  throw Error('腾讯当前未提供可下载的完整 MP4');
}

function officialVideo(item) {
  const vid = item.sVID || '';
  const title = (item.sTitle || '').trim();
  if (!/^[a-zA-Z0-9]+$/.test(vid) || !/^\d+$/.test(item.iDocID) || !title || item.sAuthor !== '三角洲行动') return;
  const cinematic = /赛季故事短片|赛季CG/i.test(title);
  const profile = /干员档案/.test(title);
  const story = /干员故事短片/.test(title);
  if (!cinematic && !profile && !story) return;
  const source = new URL('https://df.qq.com/cp/a20240906main/videodetail.html');
  source.search = new URLSearchParams({
    from: '2', id: vid, idocId: item.iDocID, chanid: String(item.sChannel?.[0] || ''),
    totalPlay: String(item.iTotalPlay || 0), creatTime: String(item.sCreated || '').slice(0, 10), title
  });
  const owner = operators.find(name => title.includes('代号' + name)) || '三角洲行动';
  const tags = (item.sTagInfoList || []).filter(tag => tag.isLeaf && tag.name !== '视频').map(tag => tag.name);
  const category = cinematic ? '官方CG' : profile ? '干员档案' : '干员剧情短片';
  return {
    id: 'df-qq-' + vid, game: '三角洲行动', platform: '版本待核', name: title, kind: 'page',
    category, owner, official: true, publisher: '三角洲行动', tags: [...new Set(['国服', category, ...tags])],
    source: source.href, thumbnail: 'https://puui.qpic.cn/vpic_cover/' + vid + '/' + vid + '_hz.jpg/640',
    note: '国服媒体中心发布，详情页内可观看。' + (profile ? '内容为官方干员介绍。' : '')
  };
}

async function refreshDomestic() {
  try {
    const response = await fetch(officialCatalog, {
      headers: { Referer: domesticCenter }, signal: AbortSignal.timeout(6500)
    });
    if (!response.ok) return current;
    const { data } = await response.json();
    if (!Array.isArray(data?.items)) return current;
    const added = data.items.map(officialVideo).filter(Boolean);
    const known = new Set(added.map(row => row.id));
    current = [...added, ...current.filter(row => !known.has(row.id))];
  } catch { /* The local catalogue stays available when the official API is offline. */ }
  return current;
}

export async function listMedia({ refresh = false } = {}) {
  if (!refresh) return current;
  pendingRefresh ??= refreshDomestic().finally(() => { pendingRefresh = null; });
  return pendingRefresh;
}

function biliCDN(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      (url.hostname.endsWith('.bilivideo.com') || url.hostname.endsWith('.bilivideo.cn'))) return url;
  } catch { /* Invalid or unsupported media is left at its source page. */ }
}

async function probeAudio(url, referer) {
  for (let hop = 0; hop < 3 && url; hop++) {
    const response = await fetch(url, {
      headers: { Referer: referer, Range: 'bytes=0-8191' },
      redirect: 'manual', signal: AbortSignal.timeout(6500)
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const next = response.headers.get('location');
      await response.body?.cancel();
      url = next ? biliCDN(new URL(next, url).href) : null;
      continue;
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      return null;
    }
    const reader = response.body.getReader();
    const blocks = [];
    let length = 0;
    try {
      while (length < 8192) {
        const { value, done } = await reader.read();
        if (done) break;
        const block = Buffer.from(value.subarray(0, 8192 - length));
        blocks.push(block);
        length += block.length;
        const head = Buffer.concat(blocks);
        if (head.toString('ascii', 4, 8) === 'ftyp' && head.includes('mp4a') && head.includes('soun')) return url.href;
      }
    } finally { await reader.cancel(); }
    return null;
  }
  return null;
}

// Signed URLs are bound to the public playback session and expire. Only a
// sampler-confirmed audio response can be passed to the media proxy.
export async function resolveDeltaMedia(record) {
  if (record?.transport !== 'bili-audio' || !/^BV[A-Za-z0-9]{10}$/.test(record.bvid) || !/^\d{1,16}$/.test(record.cid)) return null;
  const referer = 'https://www.bilibili.com/video/' + record.bvid + '/';
  try {
    const url = new URL('https://api.bilibili.com/x/player/playurl');
    url.search = new URLSearchParams({ bvid: record.bvid, cid: String(record.cid), fnval: '16', qn: '16' });
    const response = await fetch(url, { headers: { Referer: referer }, redirect: 'error', signal: AbortSignal.timeout(6500) });
    if (!response.ok) return null;
    const { code, data } = await response.json();
    if (code !== 0 || !Array.isArray(data?.dash?.audio)) return null;
    const track = data.dash.audio.filter(audio => /^mp4a\./.test(audio.codecs || '') &&
      (audio.mimeType || audio.mime_type) === 'audio/mp4').sort((a, b) => a.bandwidth - b.bandwidth)[0];
    const cdn = biliCDN(track?.baseUrl || track?.base_url);
    return cdn ? await probeAudio(cdn, referer) : null;
  } catch { return null; }
}
