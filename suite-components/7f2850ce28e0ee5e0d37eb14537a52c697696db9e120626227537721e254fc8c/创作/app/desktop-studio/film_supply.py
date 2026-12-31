from PIL import Image,ImageOps
import subprocess
from pathlib import Path
import json,os,tempfile,re,sys,time

HERE=Path(__file__).resolve().parent

def read_cards(src,cues=None):
    """Read existing contact sheets in one local OCR call. Never run a model or upload frames."""
    if os.name!='nt':return ''
    cmd=Path(os.environ.get('SystemRoot','C:/Windows'))/'System32/WindowsPowerShell/v1.0/powershell.exe'
    script=HERE/'read-film-text.ps1'
    if not cmd.is_file() or not script.is_file():return ''
    with tempfile.TemporaryDirectory(prefix='langye-ocr-') as temp:
        strips=[];paths=[];page_data=[]
        for source in src[:6]:
            evidence=source.get('evidence',{}).get('files',[])[:4]
            pages=[] if not evidence else [Path(evidence[0]).parent/f'文字取样-{i}.png' for i in range(4)]
            existing=[str(p) for p in pages if p.is_file() and not p.is_symlink()]
            if existing:
                paths.extend(existing)
                times=source['evidence'].get('textTimes') or []
                for file in existing:
                    i=int(Path(file).stem.rsplit('-',1)[1])
                    page_data.append((source.get('id',''),times[12*i:12*(i+1)]))
                continue
            for file in evidence:
                with Image.open(file) as board:
                    if board.width<1200:continue
                    for row in range(min(6,board.height//196)):
                        x,y=300,row*196
                        # Sample the centre frame from each burst and include the top HUD at the opening.
                        crop=board.crop((x+6,y+114,x+294,y+168))
                        crop=ImageOps.autocontrast(ImageOps.grayscale(crop))
                        strips.append(crop.resize((780,146),Image.Resampling.BICUBIC))
            if len(strips)>=40:break
        for i in range(0,min(48,len(strips)),12):
            group=strips[i:i+12]
            panel=Image.new('RGB',(800,164*len(group)),'#222222')
            for j,crop in enumerate(group):panel.paste(crop,(10,j*164+7))
            dest=Path(temp)/('sample%d.png'%i);panel.save(dest,compress_level=1);paths.append(str(dest))
        if not paths:return ''
        # Give each source one page before spending the remaining OCR budget on its other pages.
        groups={}
        for i,filename in enumerate(paths):
            meta=page_data[i] if i<len(page_data) else ('',[])
            groups.setdefault(meta[0],[]).append((filename,meta))
        chosen=[]
        for i in range(6):
            for group in groups.values():
                if i<len(group):chosen.append(group[i])
        paths=[p for p,_ in chosen[:6]]
        page_data=[d for _,d in chosen[:6]]
        run=subprocess.run([str(cmd),'-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',str(script)],
              input=json.dumps(paths).encode(),capture_output=True,timeout=8,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        if run.returncode:return ''
        texts=[]
        for raw in run.stdout.decode('utf8','replace').splitlines():
            cols=raw.split('\t',2)
            text=re.sub(r'\s+','',cols[-1])
            if not text:continue
            texts.append(text)
            if cues is not None and len(cols)==3 and cols[0].isdigit() and cols[1].isdigit():
                page=int(cols[0]);idx=int(cols[1])
                if page>=len(page_data):continue
                source,stamps=page_data[page]
                if source and idx<len(stamps):cues.append((source,stamps[idx],_normal(text)))
        return '\n'.join(texts)[:4200]

import hashlib
import io
import urllib.request
import urllib.parse
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4


def _json(path, fallback):
    try:
        return json.loads(path.read_text('utf-8-sig'))
    except (OSError,UnicodeError,ValueError):
        return fallback


def _save(path, data):
    tmp=path.with_name(uuid4().hex+'.tmp')
    try:
        tmp.write_bytes(data)
        os.replace(tmp,path)
    finally:
        tmp.unlink(missing_ok=True)


def _terms(task):
    req=task.get('request',{})
    notes=req.get('creative') or {}
    lines=[req.get(k) for k in ('name','script','bodyDirection','filmType')]
    lines.extend([notes.get('prompt'),*(notes.get('sections') or {}).values()])
    lines.extend(v.get('name') for v in task.get('sourceVideos',[]))
    lines.extend(v.get('name') for v in task.get('media',{}).values() if v.get('kind')=='素材')
    if isinstance(req.get('textCopy'),dict):lines.extend(req['textCopy'].values())
    lines.extend(v.get('note') for v in req.get('bodyShots',[]) if isinstance(v,dict))
    for ch in req.get('chapters',[]):
        for item in (ch,*ch.get('segments',[])):
            lines.extend([item.get('script'),item.get('name'),item.get('direction'),item.get('brief')])
    return '\n'.join(str(x)[:3500] for x in lines if x)


def _normal(text):
    return re.sub(r'[\s._·\-]+','',text).casefold()


def game_context(text):
    # Game-specific assets need more than a common word like "国标" or "打野".
    return bool(re.search(r'王者荣耀|王者峡谷|王者教学|王者打野|王者高光|王者实战|王者排位|大国标|巅峰赛|honorofkings|对抗路.{0,20}发育路',text,re.I))


def other_game(text):
    return bool(re.search(r'英雄联盟|召唤师峡谷|三角洲行动|原神|无畏契约|和平精英|绝地求生|leagueoflegends|valorant|dota[2Ⅱ]?|(?:^|[^a-z])(?:lol|pubg|cs2|csgo)(?![a-z])',text,re.I))


def honor_catalog_applies(explicit,screen,heroes):
    if other_game(explicit) and not re.search('王者荣耀|honorofkings',explicit,re.I):return False
    if game_context(explicit):return True
    if other_game(screen):return False
    if game_context(screen):return True
    words=explicit+'\n'+screen
    hits={_normal(h['owner']) for h in heroes if len(h.get('owner',''))>=2 and _normal(h['owner']) in words}
    if len(hits)>=2 and re.search('游戏|打野|国服|中野|对抗路|发育路|英雄|团战|技能|兵线|推塔|野区|反蓝|刷野',words):return True
    if any(len(v)>=3 and (v in explicit or v in screen.splitlines()) for v in hits):
        if re.search('历史|古诗|文学|旅行|诗词|神话|旅游|产品评测',explicit):return False
        return True
    return bool(hits and re.search('国服|反蓝|中野|打野|对抗路|推塔|发育路|双猪|刷野',words))


def _catalog(root,index):
    """Resolve the same local index and game records used by the material library."""
    items=[]
    for item in _json(root/'dist/local-assets/index.json',[]):
        key=item.get('key','')
        if not re.fullmatch('[a-f0-9]{64}',key) or item.get('kind')!='image':continue
        name=item.get('name','')
        if re.search('弃用|废弃|旧版',name):continue
        path=next((root/'dist/local-assets'/(key+s) for s in ('.png','.jpg','.webp')
                   if (root/'dist/local-assets'/(key+s)).is_file()),None)
        if path and not path.is_symlink():
            terms=[name,*item.get('tags',[])]
            if item.get('group')=='honor':terms.extend(['国服','国标'])
            items.append(dict(name=name,terms=terms,role='图片',local=path,kind=item.get('category','本地图片'),game=item.get('game',''),
                              origin='素材库 · 本机',key=key))
    heroes=_json(root/'providers/hok-skill-icons.json',{}).get('heroes',[])
    evidence={}
    for row in _json(index/'github-files.json',{}).get('rows',[]) + _json(root/'索引/github-files.json',{}).get('rows',[]):
        if row.get('kind')=='image' and row.get('category')=='英雄抠图':
            evidence[row.get('owner')]=row
    return items,heroes,evidence


def extra_catalog(lib):
    """Only use explicitly registered folders. Revalidate files at selection time."""
    import local_folders
    items=[]
    for _,base,rel in local_folders.entries(lib,{'图片'}):
        if re.search(r'弃用|废弃|旧版|淘汰',rel):continue
        file=local_folders.local_file(base,rel)
        if not file or file.suffix.lower() not in ('.png','.webp','.jpg','.jpeg'):continue
        words=[file.stem,*re.split(r'[\s._\-·（）()【】、]+',file.stem),*Path(rel).parts[:-1],base.name]
        terms=list(dict.fromkeys(w for w in words if len(w)>1 and w not in
                    {'素材','照片','图片','新建文件夹','原图','副本','导出','透明','图标','截图','背景','免抠','高清','原版','下载','本地素材','包装图片'}))
        if terms:items.append(dict(name=file.stem[:72],terms=terms,local=file,role='图片',kind='包装图片',origin='本机 · 已选图片目录'))
    return items


def plan(task, root, index, screen,extra=(),context_out=None):
    """Rank by direct mention, then by titles spotted in the source. Do not search reference text."""
    explicit=_normal(_terms(task));ocr=_normal(screen)
    text=explicit+'\n'+ocr
    items,heroes,art=_catalog(root,index)
    matches=[]
    routed=honor_catalog_applies(explicit,ocr,heroes)
    if context_out is not None:context_out['honorContext']=routed
    for item in [*items,*extra]:
        row=dict(item)
        tags=[_normal(t) for t in row.pop('terms') if len(_normal(t))>=2]
        hits=[t for t in tags if t in text]
        if not hits:continue
        if row.get('game')=='王者荣耀' and not routed:continue
        score=max((6 if t in explicit else 3)+min(len(t),6) for t in hits)
        if row['kind']=='包装图片':score+=3
        matches.append(dict(row,hint=max(hits,key=len),priority=score))
    targets=[]
    for hero in heroes:
        name=hero.get('owner','');code=str(hero.get('id',''))
        if not name or not re.fullmatch('[1-9][0-9]{1,5}',code):continue
        word=_normal(name)
        # Avoid single-character homonyms and incidental fragments in ordinary prose.
        if word not in text or not routed:continue
        if len(word)==1 and not any(k in text for k in (word+'的技能',word+'打野',word+'头像',word+'立绘',word+'连招')):continue
        priority=(16 if word in explicit else 9)+min(4,text.count(word))
        targets.append((priority,text.index(word),name,code,hero))
    for priority,_,name,code,hero in sorted(targets,key=lambda x:(-x[0],x[1]))[:5]:
        matches.append(dict(name=name+' · 头像',hint=name,role='图片',kind='英雄头像',priority=priority,
            origin='素材库 · 王者英雄目录',url='https://game.gtimg.cn/images/yxzj/img201606/heroimg/'+code+'/'+code+'.jpg'))
        cut=art.get(name,{})
        url=cut.get('media','')
        if url and (priority>=11 or '立绘' in explicit or '抠图' in explicit):
            matches.append(dict(name=name+' · 透明立绘',hint=name,role='人物',kind='英雄抠图',priority=priority-3,
                                origin='素材库 · 英雄抠图',url=url))
        for ability in hero.get('skills',[]):
            title=ability.get('name') or ''
            if len(title)<2 or _normal(title) not in text:continue
            ident=str(ability.get('id',''))
            if not ident.isdigit():continue
            url=ability.get('url') or f'https://game.gtimg.cn/images/yxzj/img201606/heroimg/{code}/{ident}.png'
            matches.append(dict(name=name+' · '+title,hint=title,role='图片',kind='技能图标',
                                priority=priority,origin='素材库 · 技能图标',url=url))
    return sorted(matches,key=lambda x:-x['priority'])[:12]


def verified_url(url):
    """Only catalog media endpoints. Never use brief text or OCR as a network address."""
    u=urllib.parse.urlsplit(url)
    if u.scheme!='https' or u.query or u.fragment:return False
    if u.netloc=='game.gtimg.cn':
        return re.fullmatch(r'/images/yxzj/img201606/heroimg/[0-9]+/[0-9]+\.(?:png|jpe?g)',u.path) is not None
    if u.netloc=='raw.githubusercontent.com':
        return re.fullmatch(r'/just-lum/wzry-holo-cards/[0-9a-f]{40}/assets/cutout/[0-9]+_[\w%.\-]+\.png',u.path) is not None
    return False


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):
        return None


def _load_image(raw):
    if not raw or len(raw)>12*1024**2:raise ValueError('素材大小不符')
    with Image.open(io.BytesIO(raw),formats=['PNG','JPEG','WEBP']) as im:
        if min(im.size)<32 or im.width*im.height>20_000_000 or getattr(im,'n_frames',1)!=1:
            raise ValueError('图片像素或帧数异常')
        im.load()
        tile=ImageOps.exif_transpose(im).convert('RGBA')
    if not tile.getchannel('A').getbbox():raise ValueError('图片完全透明')
    if max(hi-lo for lo,hi in tile.convert('RGB').getextrema())<9:raise ValueError('图片没有可见内容')
    tile.thumbnail((2048,2048),Image.Resampling.LANCZOS)
    return tile


def _acquire(row,cache,project):
    base={k:row[k] for k in ('name','hint','kind','role','origin')}
    try:
        if 'local' in row:
            source=row['local']
            if source.is_symlink() or source.stat().st_size>12*1024**2:raise ValueError('目录异常')
            raw=source.read_bytes()
            ident=hashlib.sha256(raw).hexdigest()
            if row.get('key') and ident!=row['key']:raise ValueError('源文件已变化')
            base.update(providerId=ident,status='本机')
            tile=_load_image(raw)
        else:
            url=row['url']
            if not verified_url(url):raise ValueError('不在当前来源清单')
            key=hashlib.sha256(url.encode()).hexdigest()
            entry=cache/(key+'.image')
            base.update(providerId=key,source=url)
            tile=None
            if entry.is_file() and not entry.is_symlink() and entry.stat().st_size<=12*1024**2:
                try:tile=_load_image(entry.read_bytes())
                except (OSError,ValueError):pass
            if tile is None:
                req=urllib.request.Request(url,headers={'User-Agent':'LangyeStudio/1.0','Accept':'image/*'})
                with urllib.request.build_opener(_NoRedirect).open(req,timeout=4) as response:
                    raw=response.read(12*1024**2+1)
                tile=_load_image(raw)
                _save(entry,raw)
                base['status']='下载'
            else:base['status']='复用'
        out=io.BytesIO();tile.save(out,'PNG',compress_level=2)
        data=out.getvalue();digest=hashlib.sha256(data).hexdigest()
        file=project/(digest+'.png')
        if not file.is_file() or file.is_symlink() or hashlib.sha256(file.read_bytes()).hexdigest()!=digest:
            _save(file,data)
        return dict(base,file=str(file),sha256=digest,width=tile.width,height=tile.height)
    except (ValueError,OSError,Image.DecompressionBombError) as exc:
        return dict(base,status='缺失',reason=str(exc)[:140])


def prepare(task,folder,root,index,*,include_screen=False,extra=()):
    folder=Path(folder)
    material=folder/'选用素材'
    material.mkdir(exist_ok=True,parents=True)
    cache=Path(index)/'创作取材缓存'
    cache.mkdir(exist_ok=True,parents=True)
    started=time.monotonic()
    cues=[]
    try:screen=read_cards(task.get('sourceVideos',[]),cues)
    except (OSError,ValueError,subprocess.SubprocessError):screen=''
    scope={}
    needs=plan(task,Path(root),Path(index),screen,extra,scope)
    # Keep the intention and the completed download receipt separate from the rendering decision.
    _save(material/'检索计划.json',json.dumps([{k:r[k] for k in ('name','kind','hint')} for r in needs],
                                      ensure_ascii=False,indent=2).encode())
    with ThreadPoolExecutor(max_workers=6) as pool:
        rows=list(pool.map(lambda r:_acquire(r,cache,material),needs))
    for row in rows:
        times=[]
        for source,sec,line in cues:
            if _normal(row['hint']) not in line:continue
            if times and times[-1]['source']==source and abs(times[-1]['at']-sec)<1:continue
            times.append(dict(source=source,at=round(sec,2)))
            if len(times)==3:break
        if times:row['cues']=times
    report={'seconds':round(time.monotonic()-started,3),'items':rows}
    _save(material/'备料结果.json',json.dumps(report,ensure_ascii=False,indent=2).encode())
    if include_screen:report.update(scope,screen=screen)
    return report


def source_roots(app,store):
    package=Path(app).resolve().parents[2]/'素材'
    data=Path(os.environ.get('LANGYE_LIBRARY_DATA') or (Path(store).parent/'素材索引'))
    return package,data
