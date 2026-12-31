// Local-only personal catalogue. File references in the browser are opaque IDs.
// Group edits never rename, move or delete the user's original files.
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {pipeline} from 'node:stream/promises';
import {Transform} from 'node:stream';
import {spawn} from 'node:child_process';

const exts={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',bmp:'image/bmp',gif:'image/gif',avif:'image/avif',
 mp4:'video/mp4',m4v:'video/mp4',mov:'video/quicktime',mkv:'video/x-matroska',webm:'video/webm',avi:'video/x-msvideo',
 mp3:'audio/mpeg',wav:'audio/wav',flac:'audio/flac',ogg:'audio/ogg',m4a:'audio/mp4',aac:'audio/aac',opus:'audio/ogg',
 ttf:'font/ttf',otf:'font/otf',ttc:'font/collection'};
const sha=x=>createHash('sha256').update(x).digest('hex');
const identify=x=>process.platform==='win32'?path.normalize(x).toLowerCase():path.normalize(x);
const keyRE=/^[0-9a-f]{64}$/;
const extOf=n=>path.extname(n).slice(1).toLowerCase();
const kindOf=ext=>Object.hasOwn(exts,ext)?exts[ext].split('/')[0]:'';
const names=['王者荣耀','三角洲行动','无畏契约','和平精英','英雄联盟','原神','永劫无间','第五人格'];
const classes={cutout:'英雄抠图',map:'地图',music:'配乐',sound:'音效',video:'视频',font:'字体',image:'图片',honor:'国标与称号',equipment:'装备',skill:'技能图标',portrait:'头像',poster:'海报',overlay:'贴图'};
function requireValue(ok,message){if(!ok)throw Error(message)}
function nameOf(value,maximum=42){
 const name=String(value||'').normalize('NFC').trim();
 requireValue(name&&name.length<=maximum&&!/[\u0000-\u001f\\\/]/u.test(name)&&name!=='.'&&name!=='..','请填写有效名称，不能包含路径分隔符。');
 return name;
}
const inside=(base,p)=>{const rel=path.relative(base,p);return !!rel&&!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep)};
export function inferAsset({file='',dirs=[],role='',game='',group='',kind},roots=[]){
 const words=[...dirs,file].join('/'),specific=[file,...dirs.slice().reverse()];
 game=game||names.find(n=>words.includes(n))||(/王者峡谷|王者[\/_·-]|王者农药/.test(words)?'王者荣耀':/三角洲[\/_·-]/.test(words)?'三角洲行动':'');
 if(!group){
   if(kind==='font')group='font';
   else if(kind==='video')group='video';
   else if(kind==='audio')group=role==='音效'||/音效|拟音|提示音|sfx|whoosh|impact|转场音/i.test(words)?'sound':'music';
   else if(role==='地图')group='map';
   else if(role==='人物')group='cutout';
   else for(const name of specific){
     if(/地图|地形|沙盘|战术图|map\b/i.test(name)){group='map';break}
     if(/召唤师技能|技能图标|技能图/.test(name)){group='skill';break}
     if(/装备|道具/.test(name)){group='equipment';break}
     if(/国标|徽章|称号/.test(name)){group='honor';break}
     if(/头像/.test(name)){group='portrait';break}
     if(/人物|抠图|英雄|立绘|角色|透明人像|^[A-Za-z][-_.][\u4e00-\u9fa5]{1,8}$/.test(name)){group='cutout';break}
     if(/海报|设定集|原画/.test(name)){group='poster';break}
   }
 }
 group||='image';
 const owner=specific.map(x=>/^([A-Za-z])[._-]([\u4e00-\u9fff]{1,8})(?:[._ -]|$)/.exec(x)?.[2]).find(Boolean)||'';
 const home=roots.filter(t=>t&&!t.parent&&t.name!=='通用素材'&&words.includes(t.name)).sort((a,b)=>b.name.length-a.name.length)[0];
 return {game,owner,group,main:(home?.custom?home.name:game||home?.name)||'通用素材',sub:classes[group]||'图片'};
}
function database(file){
 const db=new DatabaseSync(file);db.exec('PRAGMA busy_timeout=3500; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;');
 db.exec('CREATE TABLE IF NOT EXISTS folders(id TEXT PRIMARY KEY,parent TEXT NOT NULL,name TEXT NOT NULL,stamp INTEGER NOT NULL,UNIQUE(parent,name COLLATE NOCASE));'+
  'CREATE TABLE IF NOT EXISTS media(id TEXT PRIMARY KEY,name TEXT NOT NULL,ext TEXT NOT NULL,dirs TEXT NOT NULL,size INTEGER NOT NULL,stamp INTEGER NOT NULL);'+
  "CREATE TABLE IF NOT EXISTS labels(id TEXT PRIMARY KEY,folder TEXT NOT NULL,title TEXT NOT NULL DEFAULT '',tags TEXT NOT NULL DEFAULT '[]',hidden INTEGER NOT NULL DEFAULT 0,manual INTEGER NOT NULL DEFAULT 0);");
 if(!db.prepare('PRAGMA table_info(folders)').all().some(c=>c.name==='custom'))db.exec('ALTER TABLE folders ADD COLUMN custom INTEGER NOT NULL DEFAULT 0');
 return db
}
function renameFile(v){return nameOf(v,240).replace(/[<>:"|?*]/g,'_')}
function safeFile(base,file){
 if(!inside(base,file))throw Error('无效的素材位置。');
 const real=fs.realpathSync.native(file),realBase=fs.realpathSync.native(base);
 if(identify(real)!==identify(file)||!inside(realBase,real)||!fs.statSync(real).isFile())throw Error('原文件已移动或不可用。');
 return real
}
function body(req){
 return (async()=>{const parts=[];let size=0;for await(const buf of req){size+=buf.length;requireValue(size<2*1024*1024,'一次操作的素材过多，请分批选择。');parts.push(buf)}
 const val=JSON.parse(Buffer.concat(parts).toString());requireValue(val&&typeof val==='object'&&!Array.isArray(val),'参数无效。');return val})()
}
const fileTypes={image:'图片',audio:'音频',video:'视频',font:'字体'};
function looksLike(b,kind,ext){
 if(b.length<4)return false;
 const sig=b.toString('latin1',0,80);
 if(/^\s*(<|[\[{])/u.test(sig))return false;
 if(kind==='image')return b.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))||b[0]===255&&b[1]===216||sig.startsWith('RIFF')&&sig.includes('WEBP')||sig.startsWith('GIF8')||sig.startsWith('BM')||sig.includes('ftypavi');
 if(kind==='font')return ['OTTO','ttcf','true','\x00\x01\x00\x00'].includes(sig.slice(0,4));
 if(kind==='video')return sig.includes('ftyp')||sig.startsWith('RIFF')||/\x1aE\xdf\xa3/.test(sig)||sig.includes('moov')||sig.includes('mdat');
 return ['ID3','RIFF','fLaC','OggS','FORM','RF64'].some(s=>sig.startsWith(s))||sig.includes('ftyp')||b[0]===255
}
function makePreviews(base,cache){
 const python=path.join(base,'..','创作','app','runtime','python','python.exe');
 const worker=path.join(base,'stock_thumbs.py');
 const queued=new Map(),pending=[],workers=new Set();
 function finish(job){
   if(!job)return;
   queued.delete(job.file);job.done(fs.existsSync(job.file)?job.file:null)
 }
 function launch(){
   const child=spawn(python,['-B','-u','-X','utf8',worker],{cwd:base,windowsHide:true,stdio:['pipe','pipe','ignore']});
   const unit={child,job:null,timer:null,buffer:''};workers.add(unit);
   const end=()=>{if(!workers.delete(unit))return;clearTimeout(unit.timer);finish(unit.job);pump()};
   child.on('error',end);child.on('close',end);child.stdin.on('error',()=>{});
   child.stdout.setEncoding('utf8').on('data',part=>{
     if(!workers.has(unit))return;
     unit.buffer+=part;
     if(!unit.buffer.includes('\n'))return;
     unit.buffer='';clearTimeout(unit.timer);finish(unit.job);unit.job=null;
     unit.timer=setTimeout(()=>{workers.delete(unit);child.stdin.end()},17000);
     unit.timer.unref();pump()
   });return unit
 }
 function pump(){
   while(pending.length){
     let unit=[...workers].find(w=>!w.job);
     if(!unit&&workers.size<2)unit=launch();
     if(!unit)return;
     clearTimeout(unit.timer);
     const job=pending.pop();unit.job=job;
     unit.timer=setTimeout(()=>unit.child.kill(),24000);unit.timer.unref();
     unit.child.stdin.write(JSON.stringify([job.input,job.file,job.kind])+'\n')
   }
 }
 return (input,key,kind)=>{
   const st=fs.statSync(input);
   const file=path.join(cache,sha([key,st.size,st.mtimeMs].join('.'))+'.webp');
   if(fs.existsSync(file))return Promise.resolve(file);
   if(!queued.has(file)){
     let done;const result=new Promise(resolve=>done=resolve);queued.set(file,result);
     pending.push({input,file,kind,done});pump()
   }
   return queued.get(file)
 }
}
export function createStock(root,opts={}){
 const index=opts.index||process.env.LANGYE_LIBRARY_DATA||path.join(root,'索引');
 const creator=opts.creator||process.env.LANGYE_CREATOR_DATA;
 const store=path.join(index,'本地素材库'),media=path.join(store,'素材'),cache=path.join(store,'缩略图');
 for(const folder of [store,media,cache])fs.mkdirSync(folder,{recursive:true});
 const db=database(path.join(store,'分类.sqlite')),preview=makePreviews(root,cache);
 let sourceStamp='',lastCheck=0,snapshot=null,revision=0;
 const getCats=()=>db.prepare('SELECT id,parent,name,custom FROM folders ORDER BY stamp,rowid').all();
 const normalize=s=>String(s||'').normalize('NFKC').toLowerCase().trim();
 const insertClass=db.prepare('INSERT INTO folders(id,parent,name,stamp,custom) VALUES(?,?,?,?,?)');
 const putLabel=db.prepare('INSERT INTO labels(id,folder,manual) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET folder=excluded.folder,manual=excluded.manual,hidden=0');
 const fresh=()=>{snapshot=null;revision++};
 function change(fn){db.exec('BEGIN IMMEDIATE');try{const value=fn();db.exec('COMMIT');fresh();return value}catch(error){db.exec('ROLLBACK');throw error}}
 function ensure(cats,parent,name,custom=0){
  let c=cats.find(c=>c.parent===parent&&normalize(c.name)===normalize(name));
  if(!c){c={id:randomUUID(),parent,name,custom};insertClass.run(c.id,parent,name,Date.now(),custom);cats.push(c)}
  return c.id
 }
 function autoFolder(cats,row){
   const c=inferAsset(row,cats),rootId=ensure(cats,'',c.main);
   const direct=cats.filter(q=>q.parent===rootId&&!Object.values(classes).includes(q.name)&&q.name.length>1&&(row.dirs.includes(q.name)||row.file.includes(q.name))).sort((a,b)=>b.name.length-a.name.length)[0];
   return direct?.id||ensure(cats,rootId,c.sub)
 }
 function registered(force){
   const data=creator&&path.join(creator,'studio.sqlite');
   if(!data||!fs.existsSync(data))return {signature:'none',rows:force||!snapshot||sourceStamp!=='none'?[]:null};
   const con=new DatabaseSync(data,{readOnly:true});con.exec('PRAGMA busy_timeout=1500;');
   try{
     const names=new Set(con.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('local_stock_dirs','film_resources')").all().map(x=>x.name));
     const newer=names.has('local_stock_dirs'),older=names.has('film_resources');
     const signature=JSON.stringify([newer?con.prepare('SELECT id,modified FROM local_stock_dirs ORDER BY id').all():[],older?con.prepare('SELECT role,updated FROM film_resources ORDER BY role').all():[]]);
     if(!force&&snapshot&&signature===sourceStamp)return {signature};
     const rows=[];
     if(newer)for(const entry of con.prepare('SELECT root,groups_json,modified FROM local_stock_dirs ORDER BY modified DESC').all()){
       const groups=JSON.parse(entry.groups_json);
       for(const [role,items]of Object.entries(groups))rows.push([entry.root,role,items,Math.floor(entry.modified/1000),'agent'])
     }
     if(older)for(const entry of con.prepare('SELECT role,root,files,updated FROM film_resources').all())rows.push([entry.root,entry.role,JSON.parse(entry.files),Math.floor(entry.updated*1000),'directory']);
     return {signature,rows}
   }finally{con.close()}
 }
 function heroSource(){
   const configured=opts.hero??process.env.LYF_HERO_ART_DIR;
   if(!configured||!path.isAbsolute(configured)||configured.startsWith('\\\\'))return null;
   let base;
   try{base=fs.realpathSync.native(configured)}catch{return null}
   if(!base||path.parse(base).root===base||base.startsWith('\\\\'))return null;
   const todo=[base],photos=[];
   while(todo.length){
     const folder=todo.pop();
     let entries;
     try{entries=fs.readdirSync(folder,{withFileTypes:true})}catch{continue}
     for(const entry of entries){
       if(entry.isSymbolicLink()||entry.name.startsWith('.')||/弃用|废弃|旧版|淘汰/.test(entry.name))continue;
       const f=path.join(folder,entry.name);
       if(entry.isDirectory())todo.push(f);
       else if(entry.isFile()&&/\.(?:webp|png)$/i.test(entry.name))photos.push(path.relative(base,f))
     }
   }
   return [base,'人物',photos,1,'hero']
 }
 function catalog(force=false){
   if(snapshot&&!force&&Date.now()-lastCheck<350)return snapshot;
   const linked=registered(force);lastCheck=Date.now();
   if(!linked.rows&&snapshot&&linked.signature===sourceStamp)return snapshot;
   const cats=getCats(),meta=new Map(db.prepare('SELECT * FROM labels').all().map(x=>[x.id,x])),all=new Map(),visible=[];
   const unseen=[];
   function add(rec){
     if(!keyRE.test(rec.key)||!rec.kind||all.has(rec.key))return;
     const label=meta.get(rec.key);
     if(!label)unseen.push(rec);
     all.set(rec.key,rec)
   }
   const existingHeroes=heroSource();
   for(const [base,role,files,date,origin]of [...(linked.rows||[]),...(existingHeroes?[existingHeroes]:[])]){
     if(!base||!path.isAbsolute(base)||path.parse(base).root===base||!Array.isArray(files)||base.startsWith('\\\\'))continue;
     for(const rel of files){
       if(typeof rel!=='string'||path.isAbsolute(rel)||rel.split(/[\\/]/).includes('..'))continue;
       const file=path.resolve(base,rel);if(!inside(base,file))continue;
       const ext=extOf(file),kind=kindOf(ext);if(!kind)continue;
       const key=sha('linked\0'+identify(file)),parts=rel.split(/[\\/]/),title=parts.pop();
       add({key,path:file,base,name:path.parse(title).name,file:title,dirs:[path.basename(base),...parts],kind,ext,origin,role,date})
     }
   }
   for(const m of db.prepare('SELECT * FROM media ORDER BY stamp DESC').all()){
     if(!keyRE.test(m.id)||!kindOf(m.ext))continue;
     add({key:m.id,path:path.join(media,m.id+'.'+m.ext),base:media,name:path.parse(m.name).name,file:m.name,dirs:JSON.parse(m.dirs),ext:m.ext,kind:kindOf(m.ext),origin:'import',size:m.size,date:m.stamp})
   }
   if(unseen.length)change(()=>{
     for(const rec of unseen){
       const id=autoFolder(cats,rec);putLabel.run(rec.key,id,0);meta.set(rec.key,{folder:id,manual:0,tags:'[]'})
     }
   });
   const byId=new Map(cats.map(c=>[c.id,c]));const hidden=[];
   for(const [key,r]of all){
     const label=meta.get(key),category=byId.get(label.folder);
     const parent=byId.get(category?.parent),trail=[parent?.name,category?.name].filter(Boolean);
     if(label.hidden){hidden.push({key,name:label.title||r.name,original:r.file});continue}
     const assign=inferAsset(r,cats),tags=JSON.parse(label.tags);
     const group=assign.group;
     visible.push({key,name:label.title||r.name,original:r.file,ext:r.ext,kind:r.kind,group,owner:r.owner||assign.owner||'',date:r.date,
       category:trail.join(' / ')||'未分类',folder:category?.id||'',parent:category?.parent||'',origin:r.origin,automatic:!label.manual,
       game:names.includes(trail[0])?trail[0]:assign.game,platform:assign.game==='王者荣耀'?'手游':'',tags,alpha:!!r.alpha||group==='cutout'&&['webp','png'].includes(r.ext),
       terms:[...new Set([...r.dirs,...(r.tags||[]),r.role,classes[group],fileTypes[r.kind]].filter(Boolean))],size:r.size||0})
   }
   visible.sort((a,b)=>b.date-a.date||Number(/^\d/.test(a.name))-Number(/^\d/.test(b.name))||a.name.localeCompare(b.name,'zh-CN'));
   sourceStamp=linked.signature;
   return snapshot={all,public:{folders:cats,items:visible,revision,hidden}}
 }

 function fileFor(id){
   const v=catalog().all.get(id);
   if(db.prepare('SELECT hidden FROM labels WHERE id=?').get(id)?.hidden)throw Error('素材已被移出。');
   requireValue(v,'已移出素材库，或关联目录已解除。');
   try{return [v,safeFile(v.base,v.path)]}catch{throw Error('原文件不可用，请检查文件夹或刷新目录。')}
 }
 function edit(data){
   const state=catalog(true),cats=state.public.folders.map(c=>({...c})),folders=new Map(cats.map(c=>[c.id,c]));
   const op=data.op;
   const destination=id=>{requireValue(id===''||folders.has(id),'分类已改变，请刷新后再试。');return id};
   return change(()=>{
     if(['new','rename','dropCategory'].includes(op)){
       const old=folders.get(data.id);
       if(op!=='new')requireValue(old,'找不到这个分类。');
       if(op==='dropCategory'){
         const children=cats.filter(c=>c.parent===old.id).map(c=>c.id);
         const move=db.prepare('UPDATE labels SET folder=?,manual=1 WHERE folder=?');
         for(const k of [old.id,...children])move.run(old.parent,k);
         db.prepare('DELETE FROM folders WHERE id=? OR parent=?').run(old.id,old.id);
         return {folder:old.parent}
       }
       const name=nameOf(data.name),parent=destination(data.parent??old?.parent??'');
       requireValue(!parent||!folders.get(parent).parent,'子分类只能放在大类下。');
       requireValue(!parent||parent!==old?.id&&!cats.some(c=>c.parent===old?.id),'请先整理已有的子分类。');
       requireValue(!cats.some(c=>c.parent===parent&&normalize(c.name)===normalize(name)&&c.id!==old?.id),'这个位置已有同名分类。');
       if(op==='rename'){db.prepare('UPDATE folders SET name=?,parent=?,custom=1 WHERE id=?').run(name,parent,old.id);return {folder:old.id}}
       return {folder:ensure(cats,parent,name,1)}
     }
     requireValue(Array.isArray(data.keys)&&data.keys.length&&data.keys.every(id=>state.all.has(id)),'请重新选择有效素材。');
     const keys=[...new Set(data.keys)];
     if(op==='mark'){
        const title=nameOf(data.title,180);
        requireValue(keys.length===1&&Array.isArray(data.tags)&&data.tags.length<=40,'请核对素材名称和标签。');
        const tags=[...new Set(data.tags.map(v=>nameOf(v,45)))];
        if(data.folder!==undefined){destination(data.folder);const prev=db.prepare('SELECT folder FROM labels WHERE id=?').get(keys[0]);if(prev.folder!==data.folder)putLabel.run(keys[0],data.folder,1)}
        db.prepare('UPDATE labels SET title=?,tags=? WHERE id=?').run(title,JSON.stringify(tags),keys[0]);
     }else if(op==='move'){
        const id=destination(data.folder);
        for(const key of keys)putLabel.run(key,id,1)
     }else if(op==='auto'){
        for(const key of keys)putLabel.run(key,autoFolder(cats,state.all.get(key)),0)
     }else if(op==='restore'){
        const restore=db.prepare('UPDATE labels SET hidden=0 WHERE id=?');for(const k of keys)restore.run(k);
     }else if(op==='hide'){
        const hide=db.prepare('UPDATE labels SET hidden=1 WHERE id=?');
        for(const key of keys)hide.run(key)
     }else throw Error('未知的素材操作。');
     return {count:keys.length}
   })
 }
 async function addFile(req,url){
   const file=renameFile(url.searchParams.get('name')||''),ext=extOf(file),kind=kindOf(ext);
   requireValue(kind,'暂不支持这种格式，请选图片、音频、视频或字体。');
   const size=Number(req.headers['content-length']);requireValue(Number.isSafeInteger(size)&&size>0,'未收到完整文件。');
   const folder=url.searchParams.get('folder')||'auto';
   const route=(url.searchParams.get('dirs')||'').split('/').filter(Boolean).slice(0,30).map(v=>nameOf(v,168));
   const temp=path.join(media,'.receiving-'+randomUUID()),hash=createHash('sha256');let len=0,head=Buffer.alloc(0);
   try{
     await pipeline(req,new Transform({transform(chunk,enc,next){
       if(head.length<120)head=Buffer.concat([head,chunk.subarray(0,120-head.length)]);
       len+=chunk.length;hash.update(chunk);next(null,chunk)
     }}),fs.createWriteStream(temp,{flags:'wx'}));
     requireValue(len===size&&looksLike(head,kind,ext),'文件不完整或内容和格式不符。');
     const id=hash.digest('hex');
     const cats=getCats();
     if(!['tree','auto','none'].includes(folder))requireValue(cats.some(c=>c.id===folder),'目标分类已删除，请重新选择。');
     const prior=db.prepare('SELECT * FROM media WHERE id=?').get(id);
     const dst=path.join(media,id+'.'+(prior?.ext||ext));
     if(!fs.existsSync(dst))fs.renameSync(temp,dst);
     const result=change(()=>{
        const old=db.prepare('SELECT * FROM labels WHERE id=?').get(id);
        if(!prior)db.prepare('INSERT INTO media VALUES(?,?,?,?,?,?)').run(id,file,ext,JSON.stringify(route),len,Date.now());
        let dest=folder,manual=1;
        if(folder==='auto'){
          if(old&&!old.hidden)return {id,folder:old.folder,duplicate:true};
          dest=old?.folder??autoFolder(cats,{file,dirs:route,kind});manual=old?.manual||0;
        }else if(folder==='tree'){
          if(route.length){
             dest=ensure(cats,'',route[0].slice(0,42),1);
             if(route[1])dest=ensure(cats,dest,route[1].slice(0,42))
          }else{dest=autoFolder(cats,{file,dirs:route,kind});manual=0}
        }else if(folder==='none')dest='';
        putLabel.run(id,dest,manual);return {id,folder:dest,duplicate:!!old&&!old.hidden}
     });
     return result
   }finally{await fs.promises.unlink(temp).catch(()=>{})}
 }
 async function route(req,res,url,address,json,sendFile){
   if(!url.pathname.startsWith('/api/local-stock/'))return false;
   try{
     if(req.headers.host!==new URL(address).host||req.headers.origin&&req.headers.origin!==address||!['same-origin','none',undefined].includes(req.headers['sec-fetch-site'])){
       json(res,403,{error:'请从本机素材库操作。'});return true
     }
     const action=url.pathname.slice('/api/local-stock/'.length);
     if(req.method==='POST'){
       requireValue(req.headers['x-ly-stock']==='manage'&&req.headers.origin===address,'请在本机素材库操作。');
       if(action==='edit')json(res,200,edit(await body(req)));
       else if(action==='import')json(res,201,await addFile(req,url));
       else json(res,404,{error:'没有这项操作。'});
       return true
     }
     if(!['GET','HEAD'].includes(req.method)){json(res,405,{error:'不支持此操作。'});return true}
     if(action==='catalog'){
       const snap=catalog(url.searchParams.get('reload')==='1');
       json(res,200,snap.public);return true
     }
     const match=/^(file|thumb)\/([a-f0-9]{64})$/.exec(action);
     if(!match){json(res,404,{error:'素材地址已过期。'});return true}
     const [row,file]=fileFor(match[2]);
     let location=file;
     if(match[1]==='thumb'){
       location=await preview(file,row.key,row.kind);
       if(!location)throw Error('当前素材无法生成缩略图。');
       if(!catalog().all.has(row.key))throw Error('该素材已经移出。')
     }else if(url.searchParams.has('save')){
       res.setHeader('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(row.file).replace(/'/g,'%27'))
     }
     res.setHeader('Cross-Origin-Resource-Policy','same-origin');
     res.setHeader('Content-Security-Policy',"default-src 'none'; media-src 'self'; img-src 'self'");
     sendFile(req,res,location);
   }catch(e){
     if(res.headersSent){res.destroy();return true}
     res.removeHeader('Content-Disposition');
     const safe=/^[\p{Script=Han} ，、。；！“”]{2,120}$/u.test(e.message);
     json(res,req.method==='POST'?400:404,{error:safe?e.message:'本机素材暂时无法读取，请检查目录或磁盘空间。'})
   }
   return true;
 }
 return {route,catalog,edit,addFile,close(){db.close()}}
}
