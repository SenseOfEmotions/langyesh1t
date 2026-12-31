import { readFile } from 'node:fs/promises';

const snapshot = new URL('./hok-skill-icons.json', import.meta.url);
const iconRoot = 'https://game.gtimg.cn/images/yxzj/img201606/heroimg/';
const academy = 'https://app.ingame.qq.com/pvp_proxy/zlkdatasys/zsbd_herolist/';

export async function listMedia() {
  const { heroes } = JSON.parse(await readFile(snapshot, 'utf8'));
  return heroes.flatMap(({ id, owner, web, skills }) => {
    const source = web ? 'https://pvp.qq.com/web201605/herodetail/' + id + '.shtml' : academy + id + '.json';
    return skills.map(skill => {
      const media = skill.url || iconRoot + id + '/' + skill.id + '.png';
      const tags = [owner, skill.name, '技能图标', '技能原图'];
      if (skill.slot === 1) tags.push('被动');
      if (skill.slot >= 2 && skill.slot <= 5) tags.push(['一技能', '二技能', '三技能', '四技能'][skill.slot - 2]);
      return {
        id: 'hok-skill-' + id + '-' + skill.slot + '-' + skill.id,
        game: '王者荣耀', platform: '手游', category: '技能图标', kind: 'image',
        name: owner + ' · ' + skill.name, owner, tags, media, thumbnail: media, ext: skill.ext,
        publisher: '腾讯 · 王者荣耀', official: true, source
      };
    });
  });
}
