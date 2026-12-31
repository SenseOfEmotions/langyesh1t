import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';

const official = { game: '王者荣耀', platform: '手游', official: true };
const universe = 'https://pvp.qq.com/zlkdatasys/yuzhouzhan/';
const biliView = 'https://api.bilibili.com/x/web-interface/view?bvid=BV1zmJ96zERW';
const globalSite = 'https://www.honorofkings.com/global-en/';
const snapshotURL = new URL('./hok-media-snapshot.json.gz', import.meta.url);
const list = value => Array.isArray(value) ? value : value && typeof value === 'object' ? [value] : [];
const clean = value => typeof value === 'string' ? value.trim() : '';
const terms = value => clean(value).split(/[,，/、]/).map(x => x.trim()).filter(Boolean);
const unique = values => [...new Set(values.filter(Boolean))];
const key = value => value.normalize('NFKC').replace(/[\p{P}\p{Z}\s]/gu, '').toLowerCase();

function mediaURL(value, hosts) {
  if (!value) return '';
  try {
    const u = new URL(value.startsWith('//') ? 'https:' + value : value);
    if (!['http:', 'https:'].includes(u.protocol) || !hosts.includes(u.hostname) || u.username || u.password || u.port) return '';
    u.protocol = 'https:';
    return u.href;
  } catch { return ''; }
}

const tencentCDN = value => mediaURL(value, ['game.gtimg.cn', 'ossweb-img.qq.com']);

// Tencent serializes a single skin or line as an object instead of an array.
function voiceSet(hero, data) {
  const skins = list(data.dqpfyy_5403).map(skin => ({
    skin: clean(skin.pfmczt_7754), thumbnail: tencentCDN(skin.pffmic_4237 || skin.pffmtz_2425),
    lines: list(skin.yylbzt_9132).flatMap(line => {
      const url = tencentCDN(line.yywjzt_5304);
      const text = clean(line.yywbzt_1517);
      if (!text || !/\.(?:wav|mp3)$/i.test(url)) return [];
      return [[text, url, clean(line.yygn_8632), clean(line.ssjqmc_1356)]];
    })
  })).filter(skin => skin.lines.length);
  return { id: String(hero.yzzyxi_2602), name: clean(hero.yzzyxm_4588), skins };
}

function voiceRows(hero) {
  const output = new Map();
  const source = 'https://pvp.qq.com/zlkdatasys/ip/hero/' + hero.id + '.html';
  for (const { skin, thumbnail, lines } of hero.skins) {
    for (const [name, media, cue, plot] of lines) {
      const digest = createHash('sha256').update(JSON.stringify([skin, name, media])).digest('hex').slice(0, 20);
      const id = 'hok-voice-' + hero.id + '-' + digest;
      output.set(id, { ...official, id, name, owner: hero.name, skin, source, media, thumbnail,
        kind: 'audio', category: '英雄语音', publisher: '王者荣耀官网', ext: media.split('.').pop().toLowerCase(),
        tags: unique([hero.name, skin, cue, plot, '台词', '中文配音']) });
    }
  }
  return [...output.values()];
}

function universeVideo(video) {
  const id = clean(video.dhspvi_6518);
  const title = clean(video.dhspvi_7072).replace(/^《(.*)》$/, '$1');
  if (!/^[a-zA-Z0-9]{8,15}$/.test(id) || !title) return null;
  return { id, title, owners: terms(video.yzzyxm_4588), groups: terms(video.dhspdh_1541), region: terms(video.dhspqy_7121),
    poster: tencentCDN(video.dhspfm_2227), date: clean(video.spfbsj_4795), author: clean(video.spzz_7346),
    mentionsCG: /CG/i.test(title + ' ' + clean(video.dhspsp_6851)) };
}

function biliEpisodes(data) {
  const season = data?.data?.ugc_season;
  if (data.code !== 0 || Number(season?.mid) !== 57863910 || Number(season.id) !== 328285) {
    throw new Error('王者荣耀官方 CG 合集暂不可用');
  }
  return list(season.sections).flatMap(section => list(section.episodes)).filter(ep =>
    Number(ep.arc?.author?.mid) === 57863910 && /^BV[a-zA-Z0-9]{10}$/.test(ep.bvid) && ep.arc.state === 0 && clean(ep.title)
  ).map(ep => ({ id: ep.bvid, title: clean(ep.title),
    poster: mediaURL(ep.arc.pic, ['i0.hdslb.com', 'i1.hdslb.com', 'i2.hdslb.com']),
    date: ep.arc.pubdate ? new Date(ep.arc.pubdate * 1000).toISOString().slice(0, 10) : '' }));
}

function officialPages(data) {
  const pages = new Map();
  const archived = new Map(data.archive.map(video => [video[1], video]));
  const names = data.heroes.map(hero => hero.name);
  const titleIndex = new Map();
  for (const video of data.videos) {
    if (pages.has(video.id)) continue;
    const authors = video.author && video.author !== '王者荣耀' ? '王者荣耀官网 · ' + video.author : '王者荣耀官网';
    const row = { ...official, id: 'hok-film-' + video.id, name: video.title, owner: video.owners.join('、'), kind: 'page',
      category: archived.has(video.id) || video.groups.includes('CG') || video.mentionsCG ? '官方CG' : '官方视频',
      publisher: authors, source: 'https://pvp.qq.com/ip/animation-detail.html?vid=' + video.id, thumbnail: video.poster,
      tags: unique([...video.owners, ...video.groups, ...video.region, '宇宙站', video.date]),
      note: '王者荣耀宇宙站播放页' };
    pages.set(video.id, row);
    titleIndex.set(key(video.title), row);
  }
  for (const [name, id, poster, path] of data.archive) {
    if (pages.has(id) || !id) continue;
    const route = path.split('/34169/')[1]?.replace(/\.shtml$/, '').replaceAll('/', '-');
    if (!route) continue;
    const row = { ...official, id: 'hok-film-' + id, name, owner: '', kind: 'page', category: '官方CG',
      publisher: '王者荣耀官网', thumbnail: tencentCDN(poster), tags: ['CG', '故事站'],
      source: 'https://pvp.qq.com/story201904/index.html#/videoDetail/' + route, note: '王者荣耀故事站 CG 播放页' };
    pages.set(id, row);
    titleIndex.set(key(name), row);
  }
  for (const ep of data.episodes) {
    const isCG = /CG/i.test(ep.title);
    const title = ep.title.match(/《([^《》]+)》/)?.[1] || ep.title;
    const match = titleIndex.get(key(title));
    if (match) {
      if (isCG) match.category = '官方CG';
      match.tags = unique([...match.tags, ep.title]);
      continue;
    }
    const owners = names.filter(name => name.length > 1 ? ep.title.includes(name) :
      ['【' + name + '】', name + '英雄', name + '皮肤', name + '·', '《' + name + '》'].some(label => ep.title.includes(label)));
    pages.set(ep.id, { ...official, id: 'hok-bili-' + ep.id, name: ep.title, owner: owners.join('、'), kind: 'page',
      category: isCG ? '官方CG' : '官方视频', publisher: '王者荣耀官方（哔哩哔哩）',
      source: 'https://www.bilibili.com/video/' + ep.id + '/', thumbnail: ep.poster,
      tags: unique([...owners, 'CG与动画合集', ep.date]), note: '王者荣耀官方账号作品播放页' });
  }
  return [...pages.values()];
}

function globalClips() {
  const root = 'https://www.honorofkings.com/img/';
  const maps = ['基地', '野怪', '防御塔', '河道', '水晶'];
  const heroes = ['澜', '狂铁', '米莱狄', '莱西奥', '朵莉亚'];
  return [...maps, ...heroes].map((label, ix) => {
    const map = ix < maps.length;
    const number = ix % 5 + 1;
    const slug = (map ? 'map' : '') + number;
    const category = map ? '峡谷场景' : '英雄展示';
    return { ...official, id: 'hok-global-video-' + slug, name: label + (map ? ' · 峡谷场景展示' : ' · 英雄动态展示'),
      kind: 'video', category, owner: map ? '' : label, publisher: 'Honor of Kings 国际服官网',
      source: globalSite, media: root + slug + '.mp4', ext: 'mp4',
      thumbnail: map ? root + 'map_bigimg' + number + '.jpg' : globalSite + 'img/' + number + '.jpg',
      tags: ['国际服', '官网展示', category, label], note: '国际服官网循环展示片段' };
  });
}

function releaseTrailers() {
  const trailers = [
    { id: '695413', title: '国际服上线日期预告', slug: 'Launch_Date_Trailer', original: '3S8vurb7BWM' },
    { id: '695423', title: '欢迎来到王者荣耀 · 国际服上线宣传片', slug: 'Welcome_to_Honor_of_Kings', original: 'dF9WPvRtKJw' }
  ];
  return trailers.map(({id, title, slug, original}) => ({
    ...official, official: false, id: 'hok-trailer-' + id, name: title, owner: '', kind: 'video',
    category: '官方预告片', publisher: 'Honor of Kings 官方发行 · Gamereactor 提供视频',
    source: 'https://www.gamereactor.eu/video/' + id + '/Honor+of+Kings+-+' + slug.replaceAll('_', '+') + '/',
    originalSource: 'https://www.youtube.com/watch?v=' + original,
    media: 'https://media.gamereactor.eu/default/t_Honor_of_Kings_' + slug + '_' + id + '.mp4', ext: 'mp4',
    thumbnail: 'https://www.gamereactor.eu/media/grtv/54/' + id + '_w926.jpg',
    tags: ['国际服', '官方发行预告', '宣传片', '全球上线', '2024'],
    note: 'Honor of Kings 官方频道首发，当前可下载的 MP4 由游戏媒体 Gamereactor 公开提供。'
  }));
}

function domesticFilms(pages) {
  const files = [
    { id: '300111', title: '目标', original: 'k3210y4351w', file: 'https://file.adquan.com/uploads_img/bn12y1607588442.mp4',
      tags: ['澜', '蔡文姬', '可可豆动画', '英雄CG'], length: '08:59' },
    { id: '355424', title: '冰雪奇迹', original: 'h3575v0faij', file: 'https://file.adquan.com/ccma_video/20250225/1740453196714916_bak.mp4',
      tags: ['冰雪奇缘', '迪士尼', '甄姬', '西施', '点维文化', '皮肤CG'], length: '02:01' },
    { id: '356202', title: '瞳', original: 'h3175dqm4fa', file: 'https://oss.adquan.com/uploads_img/q1njt1760698428.mp4',
      tags: ['三星堆', '十周年', '张艺谋', '女娲', '后羿', '杨戬', '少司缘', '皮肤CG'], length: '03:51' },
    { id: '302018', title: '盛世开局', original: '', file: 'https://file.adquan.com/uploads_img/1653994638eiv4o.mp4',
      tags: ['春节', '真人CG', '新春贺岁', '长安', '点维文化'], length: '' }
  ];
  return files.map(({id, title, original, file, tags, length}) => {
    const studioPage = pages.find(p => p.id === 'hok-film-' + original);
    return { ...official, official: false, id: 'hok-cg-file-' + id, name: title, kind: 'video', category: '官方CG',
      owner: studioPage?.owner || '', publisher: '王者荣耀项目组 · 广告门案例供片', tags,
      source: 'https://m.adquan.com/case2/detail-' + id,
      originalSource: studioPage?.source || 'https://www.adquan.com/article/311230',
      media: file, ext: 'mp4', thumbnail: studioPage?.thumbnail || file + '?x-oss-process=video/snapshot,t_0,f_jpg,w_0,h_0,m_fast',
      note: length ? '国服官方 CG · ' + length + '。MP4 来自广告门公开案例，与腾讯宇宙站片名、时长对应。'
        : '王者荣耀春节真人 CG 贺岁片，MP4 来自创作团队公开案例。' };
  });
}

let baseline;
async function readSnapshot() {
  if (!baseline) baseline = JSON.parse(gunzipSync(await readFile(snapshotURL)).toString('utf8'));
  return baseline;
}

async function json(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(14000), headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error('官方素材目录返回 HTTP ' + response.status);
  return response.json();
}

async function refreshed(base) {
  const [roster, video, bili] = await Promise.allSettled([
    json(universe + 'list/heroList.json'), json(universe + 'video/list.json'), json(biliView).then(biliEpisodes)
  ]);
  const next = { ...base };
  const issues = [];
  let updated = 0;
  if (video.status === 'fulfilled' && list(video.value.yzzdhs_6406).length) {
    next.videos = list(video.value.yzzdhs_6406).map(universeVideo).filter(Boolean);
    if (next.videos.length) updated++;
    else { next.videos = base.videos; issues.push('宇宙站动画'); }
  } else issues.push('宇宙站动画');
  if (bili.status === 'fulfilled' && bili.value.length) { next.episodes = bili.value; updated++; }
  else issues.push('官方 CG 合集');
  const heroes = roster.status === 'fulfilled' ? list(roster.value.yzzyxs_4880) : [];
  if (heroes.length) {
    const stored = new Map(base.heroes.map(h => [h.id, h]));
    const sets = [];
    let cursor = 0, failures = 0;
    async function worker() {
      while (cursor < heroes.length) {
        const i = cursor++;
        const h = heroes[i], id = String(h.yzzyxi_2602);
        if (!/^\d+$/.test(id)) continue;
        try {
          const data = await json(universe + 'herovoice/' + id + '.json');
          if (!Object.hasOwn(data, 'dqpfyy_5403')) throw new Error('语音目录格式异常');
          sets[i] = voiceSet(h, data);
          updated++;
        } catch { failures++; sets[i] = stored.get(id); }
      }
    }
    await Promise.all(Array.from({length: Math.min(5, heroes.length)}, worker));
    next.heroes = sets.filter(Boolean);
    if (failures) issues.push(failures + ' 位英雄语音');
  } else issues.push('英雄语音');
  if (!updated) throw new Error('王者官方素材目录未能联网更新');
  next.checkedAt = new Date().toISOString();
  next.notice = issues.length ? '以下目录未完成更新，已保留可用的随库记录：' + issues.join('、') : '';
  return next;
}

export async function listMedia({ refresh = false } = {}) {
  const saved = await readSnapshot();
  const data = refresh ? await refreshed(saved) : saved;
  const pages = officialPages(data);
  const rows = [...domesticFilms(pages), ...releaseTrailers(), ...pages, ...globalClips(), { ...official, id: 'hok-firefly-library', name: '荣耀萤火开放素材库',
    owner: '', kind: 'page', category: '官方素材库', publisher: '腾讯游戏', source: 'https://pvp.icreate.qq.com/',
    tags: ['萤火计划', '素材库', '海报', '游戏CG', '角色模型', '创作者'], note: '腾讯创作者素材库。查看完整素材目录需在官网登录。' },
    ...data.heroes.flatMap(voiceRows)];
  rows.updatedAt = data.checkedAt;
  if (data.notice) rows.notice = data.notice;
  return rows;
}
