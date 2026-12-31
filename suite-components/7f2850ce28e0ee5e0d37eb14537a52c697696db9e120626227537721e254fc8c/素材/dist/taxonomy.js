'use strict';
const AssetTaxonomy = (() => {
  const lanes = typeof module === 'object' && module.exports ? require('./hok-lanes.js') : window.HokLanes;
  const labels = {
    cutout:'人物抠图', poster:'海报与原画', portrait:'角色头像', weapon:'武器外观',
    skill:'英雄技能图标', summon:'召唤师技能图标', equipment:'装备与物资图标', weaponIcon:'武器图标',
    honor:'荣耀称号与国标', rank:'段位徽章', icon:'其他图标', overlay:'剪辑贴图', map:'地图与实景', image:'其他图片',
    cg:'CG 与预告片', video:'视频与演示', voice:'角色语音', sound:'剪辑音效', music:'配乐与音轨', source:'资料与素材入口'
  };
  const iconGroups=['skill','summon','equipment','weaponIcon','honor','rank','icon'];
  const imageGroups=['cutout','poster','portrait','weapon',...iconGroups,'overlay','map','image'];
  function group(row) {
    const cat=row.category||'', tags=row.tags||[];
    if(/荣耀称号|国标|战力标/.test(cat))return 'honor';
    if(/徽章|段位/.test(cat))return 'rank';
    if(/语音|配音|台词/.test(cat))return 'voice';
    if(row.kind==='audio')return /配乐|音乐|音轨/.test(cat)?'music':'sound';
    if(row.kind==='video'||row.kind==='page') {
      if(/CG|动画|预告|宣传片|剧情短片/i.test(cat))return 'cg';
      return row.kind==='video'||/视频|短片|演示/.test(cat)?'video':'source';
    }
    if(/召唤师技能/.test(cat)||tags.includes('召唤师技能'))return 'summon';
    if(/技能图标/.test(cat))return 'skill';
    if(/武器图标/.test(cat))return 'weaponIcon';

    if(/物资|道具|装备/.test(cat)||tags.includes('装备图标'))return 'equipment';
    if(/图标/.test(cat))return 'icon';
    if(/贴图|叠加/.test(cat))return 'overlay';
    if(/地图|实景/.test(cat))return 'map';
    if(/头像/.test(cat))return 'portrait';
    if(/武器原画|武器外观|枪皮/.test(cat)||row.game==='无畏契约'&&/皮肤/.test(cat))return 'weapon';
    if(/海报|宣传图|角色卡|原图|原画|游戏皮肤/.test(cat))return 'poster';
    if(/抠图|立绘|肖像/.test(cat))return row.alpha===false?'poster':'cutout';
    return 'image';
  }
  function matches(row,kind,id=group(row)){
    switch(kind){
      case 'all': return true;
      case 'image': return imageGroups.includes(id);
      case 'icons': return iconGroups.includes(id);
      case 'skins': return /皮肤|武器原画|武器外观|枪皮/.test(row.category||'')&&row.kind==='image';
      case 'sounds': return id==='sound'||id==='music';
      case 'video': return id==='cg'||id==='video';
      default: return id===kind;
    }
  }
  function owners(row){
    const names=String(row.owner||row.hero||'').split(/[、,，/／&＆]/).map(s=>s.trim()).filter(Boolean);
    if(row.game==='王者荣耀')for(const tag of row.tags||[])if(Object.hasOwn(lanes,tag)&&!names.includes(tag))names.push(tag);
    return names;
  }
  function characterMatches(row,owner,lane) {
    if(!owner&&!lane)return true;
    return owners(row).some(name=>(!owner||owner===name)&&(!lane||row.game==='王者荣耀'&&lanes[name]?.includes(lane)));
  }
  return {labels,lanes,iconGroups,group,matches,owners,characterMatches};
})();
if(typeof module==='object'&&module.exports)module.exports=AssetTaxonomy;
