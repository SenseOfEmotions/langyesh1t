import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createServer} from 'node:net';
import {mkdir,readFile,writeFile,link,unlink,rename,realpath} from 'node:fs/promises';
import {claudeCli} from './claude-chat.mjs';

const run=promisify(execFile);
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const plugin='langye-studio@langye-studio-local';
const assets=['.claude-plugin/marketplace.json','plugins/langye-studio/.claude-plugin/plugin.json',
 'plugins/langye-studio/hooks/hooks.json','plugins/langye-studio/hooks/studio.ts'];
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function read(file){
 try{return await readFile(file,'utf8')}catch(e){if(e.code==='ENOENT')return null;throw e}
}
async function write(file,text){
 const tmp=file+'.'+randomUUID()+'.tmp';
 try{await writeFile(tmp,text,{flag:'wx'});await rename(tmp,file)}
 finally{await unlink(tmp).catch(()=>{})}
}
const samePath=(a,b)=>typeof a==='string'&&typeof b==='string'&&path.resolve(a).toLowerCase()===path.resolve(b).toLowerCase();
function desktopRequired(message){
 return Object.assign(Error(message),{code:'CLAUDE_SESSION_NOT_BOUND'});
}
const bridgeRoot=()=>path.join(process.env.LOCALAPPDATA,'LangyeStudio','AgentBridge');
export async function prepareClaudeProject(cwd){
 const root=bridgeRoot();
 const cli=await claudeCli();if(!cli)throw desktopRequired('本机未找到支持插件的 Claude Code，将使用 Claude 桌面会话发送。');
 const catalog=path.join(root,'claude-catalog');
 const bundle=JSON.parse(await readFile(new URL('./LangyeClaudePlugin.json',import.meta.url),'utf8'));
 if(Object.keys(bundle).length!==assets.length||!assets.every(name=>typeof bundle[name]==='string'))throw Error('安装包中的 Claude 连接器不完整。');
 const files=Object.fromEntries(assets.map(name=>[name,bundle[name]]));
 files['plugins/langye-studio/location.json']=JSON.stringify({directory:path.join(root,'claude').replaceAll('\\','/')});
 for(const [name,value] of Object.entries(files)){
  const file=path.join(catalog,name);await mkdir(path.dirname(file),{recursive:true});
  if(await read(file)!==value)await write(file,value);
 }
 const invoke=async args=>{
  try{return (await run(cli,args,{cwd,windowsHide:true,timeout:25000,maxBuffer:1024*1024})).stdout}
  catch(error){
   if(error.code==='ENOENT'||/unknown (?:command|option)|unrecognized (?:command|option)|unexpected argument/i.test(error.stderr||''))
    throw desktopRequired('此版本的 Claude Code 不支持所需插件命令，将使用桌面会话发送。');
   throw error;
  }
 };
 const markets=JSON.parse(await invoke(['plugin','marketplace','list','--json']));
 const market=markets.find(m=>m.name==='langye-studio-local');
 if(market&&!samePath(market.path||market.source?.path||market.source?.source,catalog))throw Error('同名 Claude 插件源已存在，请核对来源。');
 if(!market)await invoke(['plugin','marketplace','add',catalog,'--scope','local']);
 const installed=JSON.parse(await invoke(['plugin','list','--json']));
 const entry=installed.find(it=>it.id===plugin&&it.scope==='local'&&samePath(it.projectPath,cwd));
 if(entry&&!entry.enabled)throw Error('此项目已停用朗夜帧 Claude 连接器。');
 if(!entry)await invoke(['plugin','install',plugin,'--scope','local']);
 else if(entry.version!==JSON.parse(bundle[assets[1]]).version)await invoke(['plugin','update',plugin,'--scope','local']);
}

// Only the instance of the official client hosting this exact session may claim
// the instruction. A sleeping or closed chat never receives a queued resend.
export async function sendBundledClaude({id,session,meta,text,settings,submitFile}){
 if(!uuid.test(id))throw Error('Claude 任务编号无效。');
 if(!uuid.test(meta?.cli)||!path.isAbsolute(meta?.cwd||'')||!process.env.LOCALAPPDATA||settings?.effort&&settings.effort!==meta.effort)
   throw Object.assign(Error('需要在 Claude 原聊天确认工程与设置。'),{code:'CLAUDE_SESSION_NOT_BOUND'});
 const root=bridgeRoot();
 const cwd=await realpath(meta.cwd);
 await prepareClaudeProject(cwd);
 const room=path.join(root,'claude',meta.cli),binding=path.join(room,'binding.json'),ticket=path.join(room,'next.json');
 await mkdir(room,{recursive:true});
 const nonce=randomUUID(),expires=Date.now()+30000;
 const lock=createServer(socket=>socket.destroy());
 try{await new Promise((ok,fail)=>{lock.once('error',fail);lock.listen('\\\\.\\pipe\\langye-claude-session-'+meta.cli,ok)})}
 catch(e){if(e.code==='EADDRINUSE')throw Error('这个 Claude 聊天正在核对上次发送，请稍后再试。');throw e}
 const staged=path.join(room,nonce+'.tmp');
 const status=path.join(room,id+'-'+nonce);
 let bound=false,queued=false;
 try{
  const old=await read(binding);
  if(old){
   const prior=JSON.parse(old);
   if(prior.session===meta.cli&&uuid.test(prior.nonce)&&prior.expires<Date.now()){
    const pending=await read(ticket);
    if(pending&&JSON.parse(pending).nonce===prior.nonce)await unlink(ticket);
    await unlink(binding);
   }
  }
  await writeFile(staged,JSON.stringify({session:meta.cli,nonce,expires}),{flag:'wx'});
  try{await link(staged,binding);bound=true}catch(e){if(e.code==='EEXIST')throw Error('这个 Claude 聊天正在核对上次发送，请稍后再试。');throw e}
  const timeout=Date.now()+6500;
  let ready;
  do{
   const raw=await read(path.join(room,'ready.json'));
   if(raw){try{ready=JSON.parse(raw)}catch{}}
   if(ready?.session===meta.cli&&ready.nonce===nonce)break;
   await wait(150);
  }while(Date.now()<timeout);
  if(ready?.session!==meta.cli||ready.nonce!==nonce)throw Object.assign(Error('这条 Claude 桌面聊天尚未载入随剪辑台安装的连接器。'),{code:'CLAUDE_SESSION_NOT_BOUND'});
  if(settings?.model&&settings.model!==ready.model)throw Object.assign(Error('需要在 Claude 原聊天切换模型。'),{code:'CLAUDE_SESSION_NOT_BOUND'});
  if(ready.protocol!==2||text.length>32000)throw desktopRequired('这条聊天需要用桌面输入框发送。');
  await writeFile(ticket,JSON.stringify({id,session:meta.cli,nonce,expires}),{flag:'wx'});queued=true;
  const claimBy=Date.now()+4000;
  while(await read(status+'.claimed')!==nonce){
   if(Date.now()>=claimBy)throw desktopRequired('后台连接器尚未接单，改用原聊天发送。');
   await wait(100);
  }
  await writeFile(submitFile,'',{flag:'wx'});
  await write(status+'.send.json',JSON.stringify({nonce,text}));
  while(Date.now()<expires){
   const raw=await read(status+'.reply');
   if(raw){
    const reply=JSON.parse(raw);
    if(reply.nonce!==nonce)throw Error('收到的 Claude 回执与本次提交不匹配。');
    if(reply.accepted&&reply.session===meta.cli)return {sent:true,session};
    if(reply.accepted===false&&reply.session===meta.cli){
     await unlink(submitFile);
     throw Error('Claude 原聊天暂未接收这条消息。请等上一轮回复结束后再发送。');
    }
    throw Error('Claude 没有确认提交，请在原聊天核对。');
   }
   await wait(180);
  }
  return {sent:false};
 }finally{
  if(queued){
   await unlink(ticket).catch(()=>{});
   for(const suffix of ['.send.json','.reply','.claimed'])await unlink(status+suffix).catch(()=>{});
  }
  if(bound)await unlink(binding).catch(()=>{});
  await unlink(staged).catch(()=>{});
  await new Promise(resolve=>lock.close(resolve));
 }
}
