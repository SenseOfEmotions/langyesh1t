import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const pcURL = 'https://valorant-api.com/v1/weapons?language=zh-CN';
const mobileURL = 'https://router.gamersky.com/@/skinLib/Skin/GetSkinList';
const mobileSite = 'https://www.gamersky.com/tools/valmskin/';

async function json(url, body) {
  const headers = {'User-Agent': 'Mozilla/5.0', Accept: 'application/json'};
  if (body) Object.assign(headers, {'Content-Type': 'application/json', Referer: mobileSite, Origin: 'https://www.gamersky.com'});
  try {
    const response = await fetch(url, {headers, method: body ? 'POST' : 'GET', body, signal: AbortSignal.timeout(14000)});
    if (!response.ok) throw Error('资料源响应 ' + response.status);
    return await response.json();
  } catch (error) {
    if (process.platform !== 'win32') throw error;
    // Windows curl also uses the system network configuration on installations where Node cannot reach the origin.
    const args = ['--silent','--show-error','--fail','--max-time','25'];
    for (const [name, value] of Object.entries(headers)) args.push('--header', name + ': ' + value);
    if (body) args.push('--data-binary', body);
    const {stdout} = await execute('curl.exe', [...args,url], {windowsHide:true,timeout:28000,maxBuffer:32*1024*1024});
    return JSON.parse(stdout);
  }
}

async function pcSkins() {
  const payload = await json(pcURL);
  const rows = [];
  for (const weapon of payload.data ?? []) {
    for (const skin of weapon.skins) {
      if (!skin.displayName || /(?:随机|random)/i.test(skin.displayName)) continue;
      const chromas = skin.chromas?.length ? skin.chromas : [skin];
      for (const [index, chroma] of chromas.entries()) {
        // Only the default chroma can fall back to the base skin illustration.
        const image = chroma.fullRender || chroma.displayIcon || (!index && skin.displayIcon);
        if (!image) continue;
        const base = skin.displayName.replace(/\s+/g, ' ').trim();
        const label = (chroma.displayName || '').replace(/\s+/g, ' ').trim();
        const variant = !label || /^(?:standard|default|标准|默认)$/i.test(label) ? base : label;
        const name = variant === base && index ? base + ' · 炫彩 ' + (index+1) : variant;
        rows.push({id:'pc-'+chroma.uuid,game:'无畏契约',platform:'端游',owner:weapon.displayName,name,image,
          thumbnail:chroma.displayIcon || (!index && skin.displayIcon) || image,
          source:'https://valorant-api.com/v1/weaponskins/'+skin.uuid+'?language=zh-CN',
          transparent:true,tags:[base,weapon.displayName,weapon.shopData?.categoryText, '枪皮', index ? '炫彩' : '默认配色'].filter(Boolean),
          sourceNote:'Valorant-API 端游武器渲染图'});
      }
    }
  }
  if (!rows.length) throw Error('端游武器清单未返回渲染图');
  return rows;
}

async function mobileSkins() {
  const rows = new Map();
  let fetched=0;
  for (let page=1;page<=80;page++) {
    const body = JSON.stringify({pageIndex:page,pageSize:1000,weaponName:'全部',skinRarity:[],skinSort:0,keyword:'',RegionName:'ChianMainland'});
    const payload = await json(mobileURL,body);
    if (!Array.isArray(payload.skinList) || !Number.isInteger(payload.total)) throw Error('手游图鉴数据格式已变化');
    fetched+=payload.skinList.length;
    for (const skin of payload.skinList) {
      if (!skin.id || !skin.picUrl || !skin.name_SC || !skin.weaponName_SC || skin.isSetSkin || skin.weaponType===8) continue;
      const owner = skin.weaponName_SC === '近战' ? '近战武器' : skin.weaponName_SC;
      rows.set(skin.id,{id:'mobile-'+skin.id,game:'无畏契约',platform:'手游',owner,name:skin.name_SC,image:skin.picUrl,
        source:mobileSite+'detail.html?skinId='+encodeURIComponent(skin.id)+'&server=ChianMainland&skinServer=valorantMobileGame',
        transparent:false,tags:[skin.name_SC,skin.skinSetName,owner, '枪皮','源能行动'].filter(Boolean),
        sourceNote:'游民星空《无畏契约手游》国服皮肤图鉴。入库时检测原图透明通道。'});
    }
    if (fetched>=payload.total && rows.size) return [...rows.values()];
    if (!payload.skinList.length) break;
  }
  throw Error('手游图鉴清单不完整');
}

export async function listValSkins(platform) {
  if (platform==='端游') return pcSkins();
  if (platform==='手游') return mobileSkins();
  throw Error('请选择端游或手游');
}
