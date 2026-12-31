import path from 'node:path';
import {desktopTranscript,normalizeClaudeText} from './claude-transcript.mjs';
import {prepareClaudeProject,sendBundledClaude} from './claude-plugin-bridge.mjs';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile,writeFile,mkdir,stat,lstat,realpath,rename,copyFile,unlink,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
const run=promisify(execFile);
const here=path.dirname(fileURLToPath(import.meta.url));
const ps=path.join(process.env.SystemRoot||'C:/Windows','System32/WindowsPowerShell/v1.0/powershell.exe');
const stateFile='Claude桌面制作.json',inbox='Claude制作';
const active=new Map(),timers=new Map();
let sending=false;
import {plainAgentMessage as isPlainAgentMessage,agentIntent} from './agent-intent.mjs';
export {isPlainAgentMessage};
export function isOriginalAnimation(job){
  return !job.reference&&!job.media?.length&&!job.timeline?.length&&!job.attachments?.length&&job.production?.kind!=='ae'&&/动画|动效|片头|motion graphics|\bMG\b/i.test(job.note||'');
}
async function read(file){try{return JSON.parse((await readFile(file,'utf8')).replace(/^\uFEFF/,''))}catch(e){if(e.code==='ENOENT')return null;throw e}}
async function put(file,data){const tmp=file+'.'+randomUUID()+'.tmp';await writeFile(tmp,JSON.stringify(data,null,2));await rename(tmp,file)}
const probe=String.raw`import av,sys,json
from PIL import ImageStat,ImageChops
p,dense,seconds,need_audio,size,rate=sys.argv[1:]
with av.open(p) as c:
 s=c.streams.video[0]; fps=float(s.average_rate); prev=None; changed=[]; n=0
 for f in c.decode(s):
  if n%max(1,round(fps/6))==0:
   im=f.to_image().convert('RGB').resize((80,45))
   if prev is not None and sum(ImageStat.Stat(ImageChops.difference(im,prev)).mean)/3>1:changed.append(n)
   prev=im
  n+=1
 duration=n/fps
 if not n or (float(seconds)>0 and abs(duration-float(seconds))>max(1.1/fps,.05)):raise ValueError('duration')
 if size and size!=str(s.width)+'x'+str(s.height):raise ValueError('dimensions')
 if rate and abs(fps-float(rate))>.05:raise ValueError('fps')
 if dense=='1' and (not changed or len(set(min(2,i*3//n) for i in changed))<3):raise ValueError('insufficient motion across requested scenes')
 audio=bool(c.streams.audio)
 if need_audio=='1':
  if not audio:raise ValueError('missing audio')
  c.seek(0);stream=c.streams.audio[0];loud=set()
  import array
  conv=av.AudioResampler(format='s16',layout='mono',rate=8000);pos=0
  for f in c.decode(stream):
   for frame in conv.resample(f):
    a=array.array('h',bytes(frame.planes[0])[:2*frame.samples])
    if a and max(a)>200:loud.add(min(2,int(3*pos/(8000*duration))))
    pos+=len(a)
  if not loud or (dense=='1' and len(loud)<2):raise ValueError('missing sound across requested scenes')
 print(json.dumps(dict(frames=n,seconds=duration,fps=fps,width=s.width,height=s.height,audio=audio)))`;
async function sessionMeta(session){
 const match=/^app:\/\/localhost\/epitaxy\/(local_[0-9a-f-]{36})$/i.exec(session||'');
 if(!match)return null;
 for(const base of [process.env.LOCALAPPDATA,process.env.APPDATA].filter(Boolean)){
  for(const app of ['Claude-3p','Claude']){
   const root=path.join(base,app,'claude-code-sessions');
   for(const account of await readdir(root,{withFileTypes:true}).catch(()=>[])){
    if(!account.isDirectory())continue;
    const parent=path.join(root,account.name);
    for(const profile of await readdir(parent,{withFileTypes:true}).catch(()=>[])){
     if(!profile.isDirectory())continue;
     const data=await read(path.join(parent,profile.name,match[1]+'.json')).catch(()=>null);
     if(data?.sessionId===match[1])return {title:data.title,cli:data.cliSessionId,cwd:data.originCwd||data.cwd,effort:data.effort,model:data.model};
    }
   }
  }
 }
 return null;
}
function options(job){
 const note=job.note||'',original=isOriginalAnimation(job);
 return {film:job.assetKind?job.assetKind==='video'||job.assetKind==='agent'&&/视频|动画|动效|片头|mp4|motion graphics|\bMG\b/i.test(note):job.production?.kind!=='ae'&&job.deliver!=='镜头表与文稿',
 dense:original&&/分镜|复杂|转场|粒子|多段|多层|分层|orbit|transition/i.test(note),
 seconds:original?Number(note.match(/(?:时长|总长|制作.{0,9}?|片头.{0,18}?|^).*?(\d+(?:\.\d+)?)\s*(?:秒|s\b)/i)?.[1]||0):0,
 audio:!/无声|不要音效|静音/.test(note)&&/音效|带声|同步声音|sound effects/i.test(note),
 size:(note.match(/\b(\d{2,5})\s*[x×*]\s*(\d{2,5})\b/i)||[]).slice(1).join('x'),
 fps:note.match(/(\d+(?:\.\d+)?)\s*(?:fps|帧每秒|帧\/秒)/i)?.[1]||note.match(/每秒\s*(\d+(?:\.\d+)?)\s*帧/)?.[1]||''};
}
async function hasScript(dir,depth=0){
 for(const item of await readdir(dir,{withFileTypes:true})){
  if(item.isFile()&&/\.(py|cs|js|mjs|jsx|ps1|lua|html|rs|cpp|sh|ffscript|glsl)$/i.test(item.name)&&(await stat(path.join(dir,item.name))).size>=128)return true;
  if(item.isDirectory()&&depth<2&&await hasScript(path.join(dir,item.name),depth+1))return true;
 }
 return false;
}
async function inspect(dir){
 const file=path.join(dir,stateFile),s=await read(file);if(!s)return null;
 const area=path.join(dir,inbox),result=await read(path.join(area,'回执.json')).catch(()=>null);
 if(!result||result.task!==s.id)return s;
 if(result.error){const msg=String(result.error).slice(0,900);if(s.message!==msg){s.status='failed';s.message=msg;await put(file,s)}return s}
 if(!s.options.film){if(result.summary){s.status='completed';s.message=String(result.summary).slice(0,1500);await put(file,s)}return s}
 const src=path.join(area,'待验收.mp4'),f=await lstat(src).catch(()=>null);
 if(!f?.isFile()||!f.size||Date.now()-f.mtimeMs<1100)return s;
 const stamp=f.size+':'+f.mtimeMs+':'+JSON.stringify(result.shots??null).slice(0,1600);
 if(s.stamp===stamp)return s;
 try{
  if((await realpath(src)).toLowerCase()!==path.join(await realpath(dir),inbox,'待验收.mp4').toLowerCase())throw Error('视频路径无效');
  if(s.options.dense&&(!Array.isArray(result.shots)||result.shots.length<2||result.shots.some(v=>typeof v!=='string'||!v.trim())))throw Error('缺少逐段抽帧核对记录');
  const o=s.options;
  if(o.dense&&!await hasScript(area))throw Error('未收到本次动画的制作脚本');
  const inspected=await run(path.join(here,'runtime/production/python.exe'),['-c',probe,src,o.dense?'1':'0',String(o.seconds),o.audio?'1':'0',o.size,o.fps],{windowsHide:true,timeout:240000,maxBuffer:32000});
  const check=JSON.parse(inspected.stdout.trim());
  const tmp=path.join(dir,'.claude-'+randomUUID()+'.mp4');
  try{await copyFile(src,tmp);const now=await stat(src);if(now.size!==f.size||now.mtimeMs!==f.mtimeMs)throw Error('文件正在更新');await rename(tmp,path.join(dir,s.output))}finally{await unlink(tmp).catch(()=>{})}
  if(s.output==='结果.mp4')await unlink(path.join(dir,'素材结果.json')).catch(e=>{if(e.code!=='ENOENT')throw e});
  s.check=check;s.status='completed';s.message='成片已回传 · '+check.frames+' 帧 · '+check.seconds.toFixed(2)+' 秒';s.summary=String(result.summary||'').slice(0,1500);s.revision=randomUUID();
 }catch(e){
   s.status='review';s.message='交付待修正：'+(e.stderr?.match(/ValueError: ([^\r\n]+)/)?.[1]||(!e.stderr&&e.message.length<140?e.message:'视频未通过解码检查'));
 }
 s.stamp=stamp;await put(file,s);return s;
}
function check(dir){if(!active.has(dir))active.set(dir,inspect(dir).finally(()=>active.delete(dir)));return active.get(dir)}
function watch(dir){
 if(timers.has(dir))return;
 const started=Date.now();
 const tick=async()=>{let s;try{s=await check(dir)}catch{}
  if(!s||Date.now()-started>6*3600000){timers.delete(dir);return}
  timers.set(dir,setTimeout(tick,s.status==='completed'?15000:2400).unref());
 };timers.set(dir,setTimeout(tick,1000).unref());
}
export async function desktopHistory(dir,withMessages=false){
 const s=await check(dir);if(!s)return null;watch(dir);
 const issued=withMessages?await read(path.join(s.transcriptRoot||dir,inbox,'发送.json')).catch(()=>null):null;
 const cli=s.cli||(withMessages?(await sessionMeta(s.session))?.cli:null);
 const history=issued?await desktopTranscript(issued.text,cli,s.imported===true).catch(()=>null):null;
 const messages=history?.historySynced?history.messages.slice():[{role:'user',text:s.note},...(s.summary?[{role:'assistant',text:s.summary}]:[])];
 const thisTurn=messages.some(row=>row.role==='user'&&normalizeClaudeText(row.text)===normalizeClaudeText(s.note)&&(!s.sentAfter||Date.parse(row.time)>=s.sentAfter));
 const answered=s.plain&&history?.historySynced&&thisTurn&&messages.at(-1)?.role==='assistant';
 if(s.plain&&history?.historySynced&&!thisTurn)messages.push({role:'user',text:s.note});
 return {conversation:s.session,plain:!!s.plain,historySynced:!!history?.historySynced,progress:history?.progress||[],desktop:true,revision:s.revision||null,resume:false,status:answered?'completed':s.status,message:answered?'Claude 已回复。':s.message,messages};
}
export async function desktopBinding(dir){
 const s=await read(path.join(dir,stateFile));return s?{session:s.session||null,cli:s.cli||(await sessionMeta(s.session))?.cli}:null;
}
async function runDesktop(request){
 const {stdout}=await run(ps,['-NoProfile','-NonInteractive','-STA','-ExecutionPolicy','RemoteSigned','-File',path.join(here,'claude-desktop-send.ps1'),'-RequestFile',request],{windowsHide:true,encoding:'utf8',timeout:200000});
 return JSON.parse(stdout.trim());
}
export async function claudeProjects(dir,request){
 if(sending)throw Error('Claude 正在处理另一项请求，请稍后再选项目。');
 sending=true;const file=path.join(dir,'项目选择-'+randomUUID()+'.json');
 try{await put(file,request);return await runDesktop(file)}catch(e){throw Error(e.stderr?.trim()||e.message)}
 finally{sending=false;await unlink(file).catch(()=>{})}
}
export async function tuneDesktop(dir,settings){
 const state=await read(path.join(dir,stateFile));
 if(!state?.session)throw Error('此工程还没有绑定 Claude 会话。');
 if(sending)throw Error('Claude 正在处理上一项操作，请稍后再试。');
 sending=true;
 const request=path.join(dir,inbox,'设置-'+randomUUID()+'.json');
 try{
  const meta=await sessionMeta(state.session);
  await put(request,{session:state.session,title:meta?.title||state.note?.slice(0,80),tuneOnly:true,quiet:true,settings});
  const result=await runDesktop(request);
  if(result.deferred)return result;
  if(!result.applied||result.session!==state.session)throw Error('Claude 没有确认设置。');
  return {selection:result.selection};
 }catch(e){throw Error(e.stderr?.trim()||e.message)}
 finally{sending=false;await unlink(request).catch(()=>{})}
}
async function saveConfirmedSession(dir,s,session){
 s.session=session;s.cli=(await sessionMeta(session))?.cli||s.cli||null;s.status=s.plain?'sent':'running';
 if(s.plain)s.message='已发送到 Claude，会话回复将自动同步。';
 await put(path.join(dir,stateFile),s);watch(dir);
}
export async function recoveredClaudeId(dir){
 const s=await read(path.join(dir,stateFile));if(!s)return false;
 if(s.session&&s.status!=='sending')return true;
 const marker=path.join(dir,inbox,'原生提交.txt');
 const native=await readFile(marker,'utf8').catch(e=>{if(e.code==='ENOENT')return null;throw e});
 if(native===null)return false;
 if(/^app:\/\/localhost\/epitaxy\/local_[a-f0-9-]{36}$/i.test(native)&&(!s.sendingTo||s.sendingTo===native)){
   await saveConfirmedSession(dir,s,native);return true;
 }
 if(!s.sendingTo||!s.sentAfter)return false;
 const cli=(await sessionMeta(s.sendingTo))?.cli;
 const issued=await read(path.join(dir,inbox,'发送.json')),root=await read(path.join(s.transcriptRoot||dir,inbox,'发送.json'));
 if(!cli||!issued?.text||!root?.text)return false;
 const history=await desktopTranscript(root.text,cli);
 if(history?.messages.filter(row=>row.role==='user'&&normalizeClaudeText(row.text)===normalizeClaudeText(issued.text)&&Date.parse(row.time)>=s.sentAfter).length!==1)return false;
 await saveConfirmedSession(dir,s,s.sendingTo);return true;
}
export async function dispatchDesktop(id,dir,job,prompt,session=null,previousDir=null,settings={},workspace=null,foreground=false,imported=null){
 const file=path.join(dir,stateFile);
 const receipt={mode:'claude',desktop:true,sessionId:id,host:id,message:'已交给 Claude 桌面客户端。'};
 const prior=await read(file);
 if(prior){if(prior.status==='sending'&&!await recoveredClaudeId(dir))throw Object.assign(Error('上次桌面发送尚未确认，请检查 Claude 后再继续。'),{uncertain:true});watch(dir);return receipt}
 if(sending)throw Error('另一个任务正在打开 Claude 聊天，请稍后发送。');
 sending=true;
 try{
  const o=options(job),area=path.join(dir,inbox);await mkdir(area,{recursive:true});
  const guide=[prompt,'本次任务编号 '+id,'请用当前 Claude Code 会话的工具完成制作，并将制作脚本及中间文件保存在 '+area+'。'];
  let filmRevision=false;
  if(previousDir&&/修改|调整|换成|改成|改为|改一下|重新渲染|重做|再快|再慢|延长|缩短|改色/.test(job.note||'')){
   const prior=await read(path.join(previousDir,stateFile));
   if(prior?.status==='completed'&&prior.options.film){
    o.film=true;filmRevision=true;guide.push('本次修改以先前成片 '+path.join(previousDir,prior.output)+' 和制作脚本目录 '+path.join(previousDir,inbox)+' 为基础。新文件写入本次目录。');
   }
  }
  if(o.film){
   if(isOriginalAnimation(job))guide.push('由你根据本轮创作要求设计并执行动画。先确定主体、构图和运动节奏；短片优先让一个视觉动作完整发生。只将用户明确要上屏的文案排进画面，风格评价不要变成标题。通过本会话编写和执行制作脚本，导出后查看关键时刻画面再交付。');
   guide.push('请在这条 Claude Code 会话里，用你的文件和命令工具制作并渲染。可自行选用电脑上可用的独立软件、Python 或标准 FFmpeg。不要调用剪辑台的自动制作接口、模板或 runtime/production 下的工具。缺少所需能力时在回执中说明。');
   guide.push('视频输出位置以此条为准：将完整 MP4 写到 '+path.join(area,'待验收.mp4')+'。工作台会检查后自动归档，勿直接写最终文件。请从成片按指定段落抽帧，检查运动和音效。');
  }
  guide.push('最后写入 UTF-8 '+path.join(area,'回执.json')+'，字段 task 为 "'+id+'"，summary 为实际交付摘要，shots 为逐段抽检结果的字符串数组。如果失败请写 task 和 error。');
  const brief=path.join(area,'制作指令.txt');await writeFile(brief,guide.join('\n'),'utf8');
  const req=path.join(area,'发送.json');
  const oldRequest=await read(req);
  const plain=!filmRevision&&isPlainAgentMessage(job);
  const text=plain?prompt.trim():agentIntent(job)==='reference'?prompt:'朗夜帧制作任务 '+id+'。请读取本地任务单「'+brief+'」，按单制作、检查并回传交付物。'+String(job.note||'').slice(0,800);
  const meta=await sessionMeta(session);
  const source=previousDir?await read(path.join(previousDir,stateFile)):null;
  const root=source?await read(path.join(source.transcriptRoot||previousDir,stateFile)):null;
  const submitFile=path.join(area,'原生提交.txt');
  await put(req,{session,settings,workspace,quiet:false,briefWindow:true,submitFile,title:meta?.title||imported?.title||root?.note?.slice(0,80),text,previousDraft:oldRequest?.text===text?oldRequest.previousDraft:oldRequest?.text});
  const s={id,plain,imported:!!imported||source?.imported===true,sendingTo:session,sentAfter:Date.now(),note:job.note,options:o,output:job.assetKind?'结果.mp4':'成片.mp4',status:'sending',message:'在 Claude 桌面制作，等待回执。'};
  if(imported?.cli)s.cli=imported.cli;
  if(previousDir)s.transcriptRoot=source?.transcriptRoot||previousDir;
  await put(file,s);
  let sent;
  try{
   if(!foreground&&session){
     try{sent=await sendBundledClaude({id,session,meta,text,settings,submitFile})}
     catch(e){
       if(e.code!=='CLAUDE_SESSION_NOT_BOUND')throw e;
       sent=await runDesktop(req);
     }
   }else{
    // Claude loads project hooks at session start. Install before the desktop
    // creates the chat so subsequent turns can arrive with the window minimized.
    if(!session&&process.platform==='win32'&&process.env.LOCALAPPDATA&&path.isAbsolute(workspace?.key||'')){
     try{await prepareClaudeProject(await realpath(workspace.key))}
     catch(e){if(e.code!=='CLAUDE_SESSION_NOT_BOUND')throw e}
    }
    sent=await runDesktop(req);
   }
  }catch(e){
   const clicked=await stat(submitFile).then(()=>true,err=>{if(err.code==='ENOENT')return false;throw err});
   if(!clicked){await unlink(file);throw Error((e.stderr?.trim()||e.message||'Claude 未就绪，消息尚未发送。').split(/\r?\n/)[0].slice(-300))}
  }
  if(!sent?.sent||!sent.session){
    if(await recoveredClaudeId(dir))return receipt;
    throw Object.assign(Error('Claude 已尝试提交，正在等待原生回执。再次核对不会重发。'),{uncertain:true});
  }
  await saveConfirmedSession(dir,s,sent.session);return receipt;
 }finally{sending=false}
}

