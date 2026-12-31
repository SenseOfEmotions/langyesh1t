'use strict';
const $=id=>document.getElementById(id);
const icons={
  layers:'M12 3 2 8l10 5 10-5z M3 12l9 5 9-5 M3 16l9 5 9-5',
  grid:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  hero:'M9 4l3-2 3 2 3 1v5c0 4-3 7-6 8-3-1-6-4-6-8V5z M3 21l4-4 M21 21l-4-4',
  diamond:'M12 2 22 12 12 22 2 12z M12 7l5 5-5 5-5-5z',
  overlay:'M12 2l2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5z',
  folder:'M3 6h7l2 2h9v12H3z',star:'m12 3 2.8 5.7 6.3.9-4.55 4.4 1.1 6.3L12 17.4l-5.65 2.9 1.1-6.3L2.9 9.6l6.3-.9z',
  guide:'M4 4h7l2 2h7v15h-7l-2-2H4z M8 9h3 M8 13h5',refresh:'M20 8a8 8 0 1 0 0 8 M20 3v5h-5',
  plus:'M12 5v14 M5 12h14',search:'M10.5 3a7.5 7.5 0 1 0 0 15 7.5 7.5 0 1 0 0-15 M16 16l5 5',
  checker:'M3 3h18v18H3z M9 3v18 M15 3v18 M3 9h18 M3 15h18',
  close:'M5 5l14 14 M19 5 5 19',download:'M12 3v12 M7 10l5 5 5-5 M4 16v5h16v-5',
  filter:'M3 7h9m4 0h5M3 17h3m4 0h11M12 4v6M7 14v6',
  menu:'M3 6h18 M3 12h18 M3 18h18',video:'M4 4h16v16H4z M10 8l6 4-6 4z'
};
function icon(name){const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');const p=document.createElementNS(svg.namespaceURI,'path');p.setAttribute('d',icons[name]||icons.layers);svg.append(p);return svg;}
function el(tag,cls,txt){const n=document.createElement(tag);if(cls)n.className=cls;if(txt!=null)n.textContent=txt;return n;}
document.querySelectorAll('[data-icon]').forEach(n=>n.append(icon(n.dataset.icon)));
const gameNames=['王者荣耀','无畏契约','三角洲行动'];
const editions=['手游','端游','跨端通用','版本待核'];
const splitGame=g=>gameNames.slice(1).includes(g);
const page={lane:'',group:'',platform:'',game:'全部游戏',category:'全部素材',origin:'all',owner:'',kind:'all',alpha:false,sort:'default',limit:36};
let connected=false,timer,lastResume=0;
const staticMode=location.protocol==='file:';
const favoriteKey='game-web-catalog-favorites-v1';
let favorites={};
try{favorites=JSON.parse(localStorage.getItem(favoriteKey)||'{}')||{};}catch{}
function toggleFavorite(a){
  const k=a.feed+':'+a.key;
  try{
    const next=JSON.parse(localStorage.getItem(favoriteKey)||'{}');
    if(!next||typeof next!=='object'||Array.isArray(next))throw Error();
    if(favorites[k])delete next[k];else next[k]=a;
    localStorage.setItem(favoriteKey,JSON.stringify(next));
    favorites=next;
  }catch{toast('收藏未保存，请检查浏览器存储空间。');return}
  render();
}
function toast(message,sticky=false){clearTimeout(timer);$('toast').textContent=message;$('toast').classList.add('show');if(!sticky)timer=setTimeout(()=>$('toast').classList.remove('show'),3600);}
async function api(route,opts){const response=await fetch(route,opts);const data=await response.json();if(!response.ok)throw Error(data.error||'操作失败');return data;}
async function refresh(announce=false){
  try{connected=!staticMode&&!!(await api('/api/ping')).libraryId;}catch{connected=false;}
  $('modeLabel').textContent=connected?'网页检索已连接':'请运行启动素材库.cmd';
  render();if(announce&&connected)toast('来源目录已刷新');
}
function selectGame(game){
  stopSound();page.game=game;page.platform='';page.owner='';page.lane='';page.group='';page.limit=36;render();
}
function gameShelf(){
  const box=$('games');box.replaceChildren();
  gameNames.forEach((game,i)=>{
    const b=el('button','game-tile game-'+i);b.setAttribute('aria-label',game+'素材库');b.setAttribute('aria-pressed',String(game===page.game));
    const covers=['https://game.gtimg.cn/images/yxzj/img201606/skin/hero-info/131/131-bigskin-1.jpg','https://game.gtimg.cn/images/codev/codevzlk2/illustration/3001.png','https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/a4/ab/10/a4ab10b5-f1f0-30b6-22d4-f077c984c644/_U8d5b_U5b63kv_2688x1242.jpg/640x0w.jpg'];
    b.style.setProperty('--scenery','url("'+covers[i]+'")');
    const t=el('span','game-text');t.append(el('strong','',game),el('small','',i?'手游 / 端游':'手游'));b.append(t,el('span','game-arrow',game===page.game?'✓':'↗'));b.onclick=()=>selectGame(page.game===game?'全部游戏':game);box.append(b);
  });
  const ports=$('platforms');ports.replaceChildren();ports.hidden=!splitGame(page.game);
  if(!ports.hidden)for(const p of ['',...editions]){const b=el('button','',p||'全部版本');b.setAttribute('aria-pressed',String(p===page.platform));b.onclick=()=>{page.platform=p;page.owner='';page.limit=36;render();};ports.append(b);}
}
function chooseCat(cat){stopSound();page.lane='';page.group='';page.category=cat;page.owner='';page.limit=36;render();}
function resetFilters(){page.group='';page.lane='';page.kind='all';page.alpha=false;page.limit=36;page.owner='';page.origin='all';page.category='全部素材';$('q').value='';page.sort='default';$('order').value='default';$('origin').value='all';}
function render(){
  if(document.getElementById('localMain')?.hidden===false)return;
  if(!$('referenceMain').hidden)return;
  $('findReferences').hidden=!($('q').value.trim()||page.game!=='全部游戏');
  gameShelf();
  const views={'我的收藏':'favorites'};for(const id of ['allGames','favorites'])$(id).setAttribute('aria-current',(views[page.category]||'allGames')===id?'page':'false');
  $('title').textContent=page.category==='我的收藏'?page.category:'发现素材';
  $('q').setAttribute('aria-label',page.category==='我的收藏'?'搜索我的收藏':'搜索全部素材');
  $('q').dataset.defaultHint||=$('q').placeholder;
  $('q').placeholder=page.category==='我的收藏'?'搜索已收藏的素材':$('q').dataset.defaultHint;
  const activeKind=page.kind==='all'?discoveryPhrases.interpret($('q').value).facet||'all':page.kind;
  for(const btn of $('kinds').children){const on=btn.dataset.kind===(activeKind==='cg'?'video':activeKind);btn.classList.toggle('active',on);btn.setAttribute('aria-pressed',String(on));}
  $('alpha').setAttribute('aria-pressed',String(page.alpha));$('origin').value=page.origin;
  $('clear').hidden=!($('q').value||page.alpha||page.kind!=='all'||page.origin!=='all'||page.platform||page.owner||page.lane||page.group||page.game!=='全部游戏'||page.category!=='全部素材');
  window.Discover?.update();
}
let activeAudio,activePlay;
function stopSound(){if(activeAudio)activeAudio.pause();if(activePlay){activePlay.textContent='▶';activePlay.setAttribute('aria-pressed','false');}activeAudio=null;activePlay=null;}
function previewSound(a,button){const same=activePlay===button;stopSound();if(same)return;const player=new Audio(a.src);activeAudio=player;activePlay=button;button.textContent='Ⅱ';button.setAttribute('aria-pressed','true');player.onended=()=>{if(activeAudio===player)stopSound();};player.play().catch(()=>{if(activeAudio===player){stopSound();toast('试听加载失败，可在详情中下载原文件。');}});}
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close());
$('guide').onclick=()=>{document.body.classList.remove('menu-open');$('help').showModal();};
const recipes=[
  ['王者荣耀','国标展示与击杀卡点','开场把国标、英雄和战力条分层。切到击杀帧时定格，用聚焦环或五杀字卡突出落点。',['国标','战力','英雄抠图','五杀','聚焦环'],'https://www.douyin.com/shipin/7307632602788808719','参考王者击杀卡点教程'],
  ['无畏契约','连杀集锦与残局收尾','开场用特工立绘交代角色，每次击杀推进一次计数。最后一个落点叠 ACE 或 CLUTCH 字卡和短提示音。',['特工立绘','连杀','ACE','CLUTCH','音效'],'https://www.douyin.com/video/7620279641630100779','参考击杀反馈设计'],
  ['三角洲行动','摸金出红与撤离结算','出货瞬间用物品框放大掉落物，估值条填本局价格，结尾用撤离结算框填实际带出金额。',['出红','物资','估值','撤离','音效'],'https://www.douyin.com/video/7505552427366616339','参考房卡收益挑战']
];
$('recipesBtn').onclick=()=>{
  document.body.classList.remove('menu-open');const box=$('recipeBody');box.replaceChildren();
  for(const [game,title,desc,terms,url,label] of recipes){
    const card=el('section','recipe');card.append(el('div','group-label',game),el('h2','',title),el('p','',desc));const pills=el('div','pills');
    for(const term of terms){const b=el('button','',term);b.onclick=()=>{$('recipes').close();selectGame(game);$('q').value=term;render();};pills.append(b);}
    const link=el('button','ref-link',label);link.onclick=()=>{$('recipes').close();if($('catalogMain').hidden)window.References.leave();window.References.home(url);$('homeVideo').scrollIntoView({block:'start'});};card.append(pills,link);box.append(card);
  }
  $('recipes').showModal();
};
function openView(category){window.References?.leave();stopSound();resetFilters();page.game='全部游戏';page.platform='';page.category=category;render();}
$('brand').onclick=e=>{e.preventDefault();openView('全部素材');};$('allGames').onclick=()=>openView('全部素材');
$('favorites').onclick=()=>openView('我的收藏');
$('filtersBtn').onclick=()=>{const panel=$('refine');panel.hidden=!panel.hidden;$('filtersBtn').setAttribute('aria-expanded',String(!panel.hidden));};
$('clear').onclick=()=>openView(page.category==='我的收藏'?'我的收藏':'全部素材');
window.addEventListener('storage',event=>{
  if(event.key!==favoriteKey&&event.key!==null)return;
  try{
    const next=JSON.parse(event.newValue||'{}');
    if(!next||typeof next!=='object'||Array.isArray(next))return;
    favorites=next;render();
  }catch{}
});$('q').oninput=e=>{if(window.References?.link($('q').value)){if(e.inputType==='insertFromPaste'||e.inputType==='insertFromDrop'){window.References.home($('q').value);$('q').value='';}return;}page.limit=36;render();};
$('searchForm').onsubmit=e=>{e.preventDefault();if(window.References?.link($('q').value))return window.References.home($('q').value);window.Discover.flush();};
$('origin').onchange=()=>{page.origin=$('origin').value;page.limit=36;render();};$('voiceOwner').onchange=()=>{page.owner=$('voiceOwner').value;page.limit=36;render();};
$('order').onchange=()=>{page.sort=$('order').value;render();};$('alpha').onclick=()=>{page.alpha=!page.alpha;page.limit=36;render();};
$('kinds').onclick=e=>{if(e.target.dataset.kind){stopSound();page.kind=e.target.dataset.kind;page.group='';page.limit=36;render();}};
$('more').onclick=()=>window.Discover.more();$('refresh').onclick=()=>{if(staticMode){toast('双击「启动素材库.cmd」即可连接本机索引');return;}window.Discover.reload();refresh(true);};
document.addEventListener('click',e=>{if(!$('utility').contains(e.target))$('utility').open=false;});
if(!staticMode)setInterval(async()=>{if(document.hidden)return;try{await api('/api/ping');if(!connected)await refresh();}catch{if(connected){connected=false;render();$('modeLabel').textContent='等待本机服务重连';}}},20000);
window.addEventListener('focus',()=>{if(!staticMode&&!connected&&Date.now()-lastResume>2500){lastResume=Date.now();refresh();}});
document.addEventListener('keydown',e=>{if(e.key==='/'&&!document.querySelector('dialog[open]')&&!['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName)){e.preventDefault();$($('referenceMain').hidden?'q':'refInput').focus();}});
