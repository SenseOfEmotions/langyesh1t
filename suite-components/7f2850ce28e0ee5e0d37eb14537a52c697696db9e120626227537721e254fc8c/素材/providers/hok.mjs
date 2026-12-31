import { readFileSync } from 'node:fs';

const historic = JSON.parse(readFileSync(new URL('./hok-historic.json', import.meta.url), 'utf8'));
const heroURL = 'https://pvp.qq.com/web201605/js/herolist.json';
const source = 'https://pvp.qq.com/web201605/wallpaper.shtml';
const service = 'https://apps.game.qq.com/cgi-bin/ams/module/ishow/V1.0/query/workList_inc.cgi';
const pageSize = 60;

async function getJSON(url) {
  const response = await fetch(url, {
    headers: { Referer: source, Accept: 'application/json' },
    signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) throw new Error('腾讯资料请求失败（' + response.status + '）');
  return response.json();
}

async function galleryPage(page) {
  const query = new URLSearchParams({
    activityId: '2735', sVerifyCode: 'ABCD', sDataType: 'JSON', iListNum: String(pageSize),
    page: String(page), iOrder: '0', iSortNumClose: '1', iAMSActivityId: '51991',
    _everyRead: 'true', iTypeId: '2', iFlowId: '267733', iActId: '2735', iModuleId: '2735'
  });
  const data = await getJSON(service + '?' + query);
  if (Number(data.iRet) !== 0 || !Array.isArray(data.List)) {
    throw new Error('腾讯壁纸站返回的目录格式无法识别');
  }
  return data;
}

function decode(value) {
  try { return decodeURIComponent(String(value || '')).trim(); }
  catch { return ''; }
}

function galleryImage(value, original = false) {
  try {
    const link = new URL(decode(value));
    if (!['http:', 'https:'].includes(link.protocol) || link.hostname !== 'shp.qpic.cn' || !link.pathname.startsWith('/ishow/')) return '';
    link.protocol = 'https:';
    if (original) link.pathname = link.pathname.replace(/\/200$/, '/0');
    return link.href;
  } catch { return ''; }
}

function namesFromGallery(value, owners) {
  const label = decode(value).replace(/\s*壁纸\s*$/, '').trim();
  if (/等身雕塑|闪光海报|周年庆壁纸|CG《/.test(label)) return [];
  // The gallery uses both "hero – skin" and the older "skin · hero".
  // Check exact hero names at the split so a skin's own middle dot survives.
  const positions = [...label.matchAll(/\s*[-—－·：:]\s*/g)];
  for (const match of positions) {
    const left = label.slice(0, match.index).trim();
    const right = label.slice(match.index + match[0].length).trim();
    if (!left || !right) continue;
    const team = left.split('&').map(x => x.trim());
    if (team.every(x => owners.has(x))) return team.map(owner => [owner, right]);
  }
  for (const match of positions.reverse()) {
    const left = label.slice(0, match.index).trim();
    const right = label.slice(match.index + match[0].length).trim();
    if (left && owners.has(right)) return [[right, left]];
  }
  return [];
}

const rowBase = { game: '王者荣耀', platform: '手游', transparent: false };
const key = (owner, name) => owner + '|' + name.normalize('NFKC').replace(/[\s·•\-]/g, '');

export async function listHokSkins() {
  // The live gallery owns the name-image associations. The archived detail
  // pages supplement older skins for which Tencent did not publish a wallpaper.
  const [first, heroes] = await Promise.all([
    galleryPage(0),
    getJSON(heroURL).catch(() => null)
  ]);
  const owners = new Set([...historic.map(r => r.owner), '苍', '成吉思汗', '元流之子', '马克波罗']);
  if (Array.isArray(heroes)) for (const hero of heroes) if (hero.cname) owners.add(hero.cname);
  const count = Number(first.iTotalPages) || Math.ceil(Number(first.iTotalLines) / pageSize);
  if (!Number.isSafeInteger(count) || count < 1 || !first.List.length) throw new Error('腾讯壁纸站没有返回皮肤记录');
  const pages = [first.List];
  let next = 1;
  async function downloadPages() {
    while (next < count) {
      const page = next++;
      pages[page] = (await galleryPage(page)).List;
      if (!pages[page].length) throw new Error('腾讯壁纸目录分页不完整，请重试');
    }
  }
  await Promise.all(Array.from({length: Math.min(5, count - 1)}, downloadPages));
  const collected = new Map();
  for (const entry of pages.flat()) {
    const image = galleryImage(entry.sProdImgNo_6 || entry.sProdImgNo_3, true);
    if (!image) continue;
    for (const [label, name] of namesFromGallery(entry.sProdName, owners)) {
      const owner = label === '马克波罗' ? '马可波罗' : label;
      const id = key(owner, name);
      if (!collected.has(id)) collected.set(id, {
        ...rowBase, id: 'hok-wall-' + entry.iProdId + '-' + owner, owner, name, image,
        thumbnail: galleryImage(entry.sThumbURL || entry.sProdImgNo_1), source,
        sourceNote: '腾讯官方壁纸站 · ' + decode(entry.sProdName) + ' · ' + decode(entry.dtInputDT).slice(0, 10)
      });
    }
  }
  if (!collected.size) throw new Error('腾讯在线目录没有可核对的人物皮肤');
  for (const { heroId, owner, skins } of historic) {
    // The official detail-page script maps its own data-imgname entries to 1-based image numbers.
    const base = 'https://game.gtimg.cn/images/yxzj/img201606/';
    skins.forEach((name, index) => {
      const id = key(owner, name);
      if (!collected.has(id)) collected.set(id, {
        ...rowBase, id: 'hok-detail-' + heroId + '-' + (index + 1), owner, name,
        source: 'https://pvp.qq.com/web201605/herodetail/' + heroId + '.shtml',
        image: base + 'skin/hero-info/' + heroId + '/' + heroId + '-bigskin-' + (index + 1) + '.jpg',
        thumbnail: base + 'heroimg/' + heroId + '/' + heroId + '-mobileskin-' + (index + 1) + '.jpg',
        sourceNote: '腾讯官网英雄资料页 · 已核对的历史名图对应记录'
      });
    });
  }
  const rows = [...collected.values()];
  if (!Array.isArray(heroes)) rows.notice = '英雄名单暂未更新，本次用已核对的英雄名匹配在线壁纸。';
  return rows;
}

