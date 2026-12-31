'use strict';
const discoveryPhrases=(()=>{
  const games=[['王者荣耀',/王者荣耀|王者|honor of kings/i],['无畏契约',/无畏契约|瓦罗兰特|无畏手游|源能行动|valorant/i],['三角洲行动',/三角洲行动|三角洲|delta force/i]];
  function expand(raw){
    return String(raw||'').normalize('NFKC')
      .replace(/(?:20)?(2[1-9])\s*年?\s*(?:全球|世界)?\s*(?:冠军(?:赛|套)?|champions?)/gi,' 20$1全球冠军赛 ')
      .replace(/(?:全球|世界)?(?:冠军(?:赛|套)?|champions?)\s*(?:20)?(2[1-9])(?:年)?/gi,' 20$1全球冠军赛 ')
      .replace(/冠军赛\s*刀/g,'冠军赛 近战').trim();
  }
  function interpret(raw){
    let q=expand(raw);
    const game=games.find(([,pattern])=>pattern.test(q));
    const platform=/手游|移动端|手机版|手机端|源能行动/i.test(q)?'手游':/端游|PC版|电脑端|电脑版/i.test(q)?'端游':'';
    if(game)q=q.replace(game[1],' ');
    const laneMatch=(!game||game[0]==='王者荣耀')&&q.match(/(?:对抗路|打野|中路|发育路|游走)(?=英雄|分路|位置|$)/);
    const lane=laneMatch?laneMatch[0]:'';
    if(lane)q=q.replace(new RegExp(lane+'(?:英雄|分路|位置)?'),' ');
    const facet=/语音|配音|台词|voice\s?lines?/i.test(q)?'voice':/CG|动画短片|宣传片|预告片/i.test(q)?'cg':/海报|壁纸/.test(q)?'poster':/人物抠图|英雄抠图|立绘|抠图|免抠/.test(q)&&!/枪|武器|皮肤|图标|徽章|国标/.test(q)?'cutout':/皮肤|枪皮/.test(q)?'skins':/图标|徽章/.test(q)?'icons':'';
    const github=/github/i.test(q),official=/官网|官方/.test(q);
    if(facet==='cutout')q=q.replace(/(?:透明\s*)?PNG|人物抠图|英雄抠图|透明抠图|抠图|免抠|立绘/gi,' ');
    if(facet==='poster')q=q.replace(/海报|壁纸/g,' ');
    if(facet==='icons')q=q.replace(/图标|徽章/g,' ');
    q=q.replace(/全网|官网|官方/g,' ').replace(/手机端|手游|移动端|手机版|端游|PC版|电脑端|电脑版|源能行动|github/gi,' ')
      .replace(/(?:帮我|给我|我想)(?:搜一下|找一下|搜|找|查)|^(?:搜索|搜一下|查一下)/g,' ')
      .replace(/英雄语音|角色语音|干员语音|特工语音|配音|语音|台词|voice\s?lines?|官方CG|CG|动画短片|宣传片|预告片|皮肤|枪皮|透明抠图/gi,' ')
      .replace(/\s+/g,' ').replace(/的\s*$/,'').trim();
    return {text:q,game:game?.[0]||(lane?'王者荣耀':''),lane,platform,facet,github,official};
  }
  return {expand,interpret};
})();
if(typeof module==='object'&&module.exports)module.exports=discoveryPhrases;

