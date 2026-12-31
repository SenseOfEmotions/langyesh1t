import fs from 'node:fs/promises';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {setTimeout as sleep} from 'node:timers/promises';

const exec=promisify(execFile);
const digest=/^[a-f0-9]{64}$/;
const regular=async file=>(await fs.lstat(file)).isFile()&&path.relative(file,await fs.realpath(file))==='';

// Never run the updater before both readiness probes. A mismatched older
// updater would interpret an unknown flag as an interactive startup check.
export async function afterStartup({app,workRoot,editor,base,healthy,wait=sleep,run=exec}){
  if(!app||!workRoot||!path.isAbsolute(app)||!path.isAbsolute(workRoot)||
     path.basename(app)!=='LangyeStudio.exe'||!healthy())return;
  await wait(12000,undefined,{ref:false});
  const cache=path.join(workRoot,'程序缓存'),core=path.basename(path.dirname(editor));
  const pkg=JSON.parse(await fs.readFile(path.join(editor,'suite-package.json'),'utf8'));
  const version=/^LangyeSuite-(\d+\.\d+\.\d+)\.zip$/.exec(pkg.name)?.[1];
  if(!version||!digest.test(core)||!digest.test(pkg.sha256)||
     path.relative(editor,path.join(cache,core,'程序'))!==''||
     path.relative(base,path.join(cache,'联合工作台组件',pkg.sha256))!=='')return;
  const marker=path.join(base,'.ready'),updater=path.join(path.dirname(app),'LangyeUpdate.exe');
  if(!await regular(marker)||await fs.readFile(marker,'utf8')!==pkg.sha256||
     !await regular(updater)||(await fs.stat(updater)).size>16*1024**2)return;
  const bytes=await fs.readFile(updater);
  if(!bytes.includes('LY-Healthy-1|'+version+'|')||!bytes.includes('|'+core+'|'+pkg.sha256+'|'))return;
  const service=healthy();
  if(!Number.isSafeInteger(service?.pid)||service.pid<=0)return;
  const result=await run(updater,['--retire',String(process.pid),String(service.pid)],{
    windowsHide:true,cwd:path.dirname(app),maxBuffer:4096
  }).catch(e=>{if(e.code!==3)throw e;return e});
  const report=String(result.stdout||'').trim().slice(0,150);
  if(!/^retired=\d+ bytes=\d+ deferred=\d+$/.test(report))return;
  return {report};
}
