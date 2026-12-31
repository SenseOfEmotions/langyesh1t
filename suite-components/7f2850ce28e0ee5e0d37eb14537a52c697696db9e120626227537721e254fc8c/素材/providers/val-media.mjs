import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import vm from 'node:vm';

const mobileLaunch = 'https://valm.qq.com/act/a20250805launch/';
const languageLabel = {'en-US':'英文', 'zh-CN':'中文'};
let snapshot;

const filmPages = [
  ['端游','双界 · 宇宙故事','BV1Y64y1W7oG','无畏契约'],
  ['端游','夺还 · 宇宙故事','BV1mf4y1c7td','无畏契约'],
  ['端游','决斗 · 宇宙故事','BV1u34y1S7i4','无畏契约'],
  ['端游','热身战 · 宇宙故事','BV1bY41187Bc','无畏契约'],
  ['端游','破碎 · 宇宙故事','BV1rS4y1v7N5','无畏契约'],
  ['手游','源能行动 · 上线首支 CG','BV1UcYxzWESq','无畏契约'],
  ['手游','In My Zone · 上线特别单曲 CG 预告','BV1BsYWzFEsH','拳头游戏音乐'],
  ['手游','奇点 · 枪皮 CG','BV18NfVBYExF','无畏契约手游'],
  ['手游','青瓷龙韵 · 枪皮 CG','BV1f3myBzEng','无畏契约手游']
];

async function readSnapshot() {
  const [compressed, mp3json, scenesManifest, posterJson, promoJson, mobileSkillsJson] = await Promise.all([
    readFile(new URL('./val-voice-scenes.json.gz',import.meta.url)),
    readFile(new URL('./val-voices-zh.json',import.meta.url),'utf8'),
    readFile(new URL('../dist/ability-scenes.js',import.meta.url),'utf8'),
    readFile(new URL('./val-film-posters.json',import.meta.url),'utf8'),
    readFile(new URL('./val-promos.json',import.meta.url),'utf8'),
    readFile(new URL('./val-mobile-skills.json',import.meta.url),'utf8')
  ]);
  const owners=new Map();
  const scenes=JSON.parse(gunzipSync(compressed).toString()).map(([slug,owner,lang,group,event,number,hash])=>{
    owners.set(slug.replace(/[^a-z]/g,''),owner);
    return {id:'val-voice-'+slug+'-'+lang+'-'+hash,game:'无畏契约',platform:'端游',kind:'audio',category:'英雄语音',
      name:owner+' · '+event+(number>1?' #'+number:'')+' · '+languageLabel[lang],owner,lang,official:false,
      publisher:'布锅锅无畏协议库',source:'https://v.buguoguo.cn/voice/'+slug+'/?lang='+lang,
      media:'https://val-cdn.buguoguo.cn/voice/wem/sha256/'+hash.slice(0,2)+'/'+hash.slice(2,4)+'/'+hash+'.wem',
      transport:'wwise',ext:'wav',tags:[owner,slug,group,event,languageLabel[lang],'角色台词'],
      note:'游戏原声，按触发事件收录。试听和保存时转换为 PCM WAV。'};
  });
  const mp3=JSON.parse(mp3json.replace(/^\uFEFF/,'')).map(([id,filename,media])=>{
    const [slug,num]=filename.split(' ');
    const owner=owners.get(slug.toLowerCase()) || slug;
    return {id:'val-bwiki-'+id,name:owner+' · 中文原声 '+num,game:'无畏契约',platform:'端游',
      kind:'audio',category:'英雄语音',owner,lang:'zh-CN',official:false,publisher:'无畏契约 BWIKI',
      source:'https://wiki.biligame.com/valorant/index.php?curid='+id,media,ext:'mp3',tags:[owner,slug,'中文','原声','MP3'],
      note:'百科原始音频编号 '+num+'，可直接收听。'};
  });
  const posters=JSON.parse(posterJson);
  const films=filmPages.map(([platform,name,bvid,publisher])=>({id:'val-film-'+bvid,name,game:'无畏契约',platform,kind:'page',category:'官方CG',
    owner:'',source:'https://www.bilibili.com/video/'+bvid+'/',publisher:posters[bvid].publisher||publisher,thumbnail:posters[bvid].thumbnail,
    official:true,tags:['动画','宣传片','CG',name],note:'官方账号发布的完整视频页面。'}));
  const skills=['电音脉冲','共振谐律','声波帷幕','音脉强袭'].map((name,i)=>{
    const key=['c','q','e','x'][i];
    return {id:'valm-miks-'+key,name:'迷核 · '+name,game:'无畏契约',platform:'手游',kind:'video',category:'官方技能演示',owner:'迷核',source:mobileLaunch,
      publisher:'无畏契约手游官网',official:true,tags:['技能','教学','新频共振',key.toUpperCase(),name],ext:'mp4',
      media:'https://game.gtimg.cn/images/codev/act/a20250805launch/v261126/haishen/'+key+'.mp4',
      note:'腾讯《无畏契约：源能行动》新频共振专题内的原始技能演示。'};
  });
  const pcVideos=JSON.parse(scenesManifest.replace(/^\s*window\.ABILITY_SCENES\s*=\s*/,'').replace(/;\s*$/,''))
    .filter(row=>row.platform==='端游' && row.source?.startsWith('https://cmsassets.rgpub.io/') && row.sourcePage)
    .map(row=>({id:'valpc-skill-'+new URL(row.source).pathname.split('/').pop(),name:row.name.replace(/ · 彩色实景$/,' · 技能演示'),
      game:'无畏契约',platform:'端游',kind:'video',category:'官方技能演示',owner:row.hero,source:row.sourcePage,
      media:row.source,ext:'mp4',publisher:'Riot Games',official:true,tags:[row.hero,'官方技能演示',...row.tags],
      note:'Riot 英雄资料页原始演示，可搭配库内的同技能实景截帧。'}));
  return [...films,...JSON.parse(promoJson),...skills,...JSON.parse(mobileSkillsJson),...pcVideos,...scenes,...mp3];
}

export async function listMedia({refresh=false}={}) {
  if (refresh || !snapshot) snapshot=readSnapshot().catch(err=>{snapshot=undefined;throw err;});
  return snapshot;
}

// The upstream CLI runs in WebAssembly with an in-memory filesystem. Each decode has an
// independent worker, so memory is reclaimed and a corrupt stream cannot stall the local server.
export async function decodeValWem(input) {
  const bytes=Buffer.from(input);
  if (bytes.length<64 || bytes.length>12*1024*1024 || bytes.toString('ascii',0,4)!=='RIFF' ||
      bytes.toString('ascii',8,12)!=='WAVE') throw Error('无效的 Wwise 语音文件');
  // In the 0x42 Wwise Vorbis format the sample count is 24 bytes into the format body.
  if (bytes.toString('ascii',12,16)==='fmt ' && bytes.readUInt32LE(16)===0x42 && bytes.readUInt16LE(20)===0xffff &&
      bytes.readUInt32LE(44)*bytes.readUInt16LE(22)*2>64*1024*1024) throw Error('语音解码长度超限');
  const copy=Uint8Array.from(bytes);
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL(import.meta.url),{workerData:{task:'val-voice',bytes:copy},transferList:[copy.buffer],execArgv:[]});
    const timer=setTimeout(()=>{worker.terminate();reject(Error('语音解码超时'));},22000);
    worker.once('message',message=>{
      clearTimeout(timer);
      if(message.error)reject(Error(message.error));
      else resolve(Buffer.from(message.wav));
      worker.terminate();
    });
    worker.once('error',error=>{clearTimeout(timer);reject(error);});
    worker.once('exit',code=>{clearTimeout(timer);if(code!==0) reject(Error('语音解码器退出'));});
  });
}

async function renderWav(bytes) {
  const [script,wasmBinary]=await Promise.all([
    readFile(new URL('./val-vgmstream/vgmstream-cli.js',import.meta.url),'utf8'),
    readFile(new URL('./val-vgmstream/vgmstream-cli.wasm',import.meta.url))
  ]);
  let ready,failed;
  const initialized=new Promise((resolve,reject)=>{ready=resolve;failed=reject;});
  const scope=vm.createContext({TextDecoder,TextEncoder,setTimeout,clearTimeout,performance,crypto:globalThis.crypto,
    console:{log(){},warn(){},error(){}}, Module:{wasmBinary,noInitialRun:true,print(){},printErr(){},onRuntimeInitialized:ready,onAbort:failed}});
  new vm.Script(script).runInContext(scope);
  await initialized;
  scope.FS.writeFile('/voice.wem',bytes);
  const code=scope.callMain(['-i','-o','/voice.wav','/voice.wem']);
  if(code!==0)throw Error('Wwise 语音编码不受支持');
  const wav=Buffer.from(scope.FS.readFile('/voice.wav'));
  if(wav.length<45 || wav.length>64*1024*1024 || wav.toString('ascii',8,12)!=='WAVE')throw Error('语音解码未生成有效 WAV');
  return Uint8Array.from(wav);
}

if(!isMainThread && workerData?.task==='val-voice'){
  try {const wav=await renderWav(workerData.bytes);parentPort.postMessage({wav},[wav.buffer]);}
  catch(error){parentPort.postMessage({error:'无法解码这条语音。'+String(error.message||error).slice(0,150)});}
}
