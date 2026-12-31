"""Local reference index. Inputs stay inside the selected studio library or registered resource roots."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from threading import Lock
import hashlib
import json
import re
import time

import av
import cv2
import numpy as np
import library as lib
import local_folders
from PIL import Image
from video_metadata import metadata

CATEGORIES=('自动识别','游戏教学','击杀秀','电竞宣传','创意动效','口播讲解')
ASSETS={'配乐':('.mp3','.aac','.wav','.flac','.ogg','.m4a'),
        '音效':('.wav','.mp3','.flac','.ogg','.m4a'),
        '人物':('.webp','.png'), '地图':('.jpg','.png','.webp'), '字体':('.ttf','.otf','.ttc'),
        '图片':('.jpg','.jpeg','.webp','.png')}
INDEX_VERSION=2
_lock=Lock()
_running=set()
_pool=ThreadPoolExecutor(max_workers=1,thread_name_prefix='reference-index')


def initialize():
    local_folders.initialize(lib)
    with lib.db() as db:
        db.executescript("""
            CREATE TABLE IF NOT EXISTS film_references(
             id TEXT PRIMARY KEY, stamp TEXT NOT NULL, metrics TEXT NOT NULL, learned TEXT, updated REAL);
            CREATE TABLE IF NOT EXISTS film_resources(
             role TEXT PRIMARY KEY, root TEXT, files TEXT NOT NULL, updated REAL);
        """)


def token(path):
    p=Path(path)
    st=p.stat()
    return f'{INDEX_VERSION}.{st.st_mtime_ns}.{st.st_size}'


def rhythm(audio, start=0):
    """Return local energy accents, not BPM guesses. Times refer to the actual media."""
    if not audio or not Path(audio).is_file():
        return []
    with av.open(str(audio)) as file:
        if not file.streams.audio:
            return []
        frames=[]
        convert=av.AudioResampler(format='flt',layout='mono',rate=12000)
        for frame in file.decode(audio=0):
            for f in convert.resample(frame):
                frames.append(f.to_ndarray().ravel())
            if len(frames)>4500:
                break
    if not frames:
        return []
    a=np.concatenate(frames)
    if len(a)<3600:
        return []
    power=np.sqrt(np.mean(a[:len(a)//240*240].reshape(-1,240)**2,axis=1))
    score=power-np.convolve(power,np.ones(13)/13,'same')
    best=[]
    for i in np.argsort(-score):
        if score[i]<.012 or len(best)>=30:break
        if all(abs(i-j)>12 for j in best):best.append(int(i))
    return sorted(round(start+(i+.5)*.02,3) for i in best)


def analyse(path):
    info=metadata(path)
    duration=info['seconds']
    n=min(84,max(6,round(duration*3)))
    colors=[];changes=[];speeds=[];last=None
    with av.open(str(path)) as file:
        stream=file.streams.video[0]
        stream.thread_count=2
        origin=float((stream.start_time or 0)*stream.time_base)
        for i in range(n):
            t=duration*(i+.3)/n
            file.seek(round((origin+t)/stream.time_base),stream=stream)
            for frame in file.decode(stream):
                if frame.time is None or frame.time-origin+0.001<t:continue
                im=frame.reformat(width=96,height=54,format='bgr24').to_ndarray()
                colors.append(np.median(im.reshape(-1,3),axis=0))
                gray=cv2.cvtColor(im,cv2.COLOR_BGR2GRAY)
                if last is not None:
                    diff=float(np.mean(cv2.absdiff(last,gray)))
                    speeds.append(diff);changes.append((diff,round(t,3)))
                last=gray
                break
    if not colors:raise ValueError('参考片没有可读画面。')
    rgb=np.median(colors,axis=0)[::-1]
    changes=sorted(changes,reverse=True)
    return dict(seconds=round(duration,3),rate=str(info['rate']),wide=info['width']>info['height'],
                color='#%02x%02x%02x'%tuple(int(x) for x in rgb),
                motion=round(float(np.mean(speeds or [0])),2),audio=info['hasAudio'],
                changes=sorted(t for delta,t in changes[:10] if delta>16))


def subtitle_hints(evidence):
    """Look for a centred run of outlined glyphs, not the HUD at the sides.
    This is a location hint. The director still checks the pictures and the voice.
    """
    readings=[]
    for page in evidence.get('files',[]):
        with Image.open(page) as file:image=np.asarray(file.convert('L'))
        for y in range(0,image.shape[0],196):
            for x in range(0,image.shape[1],300):
                part=image[y+108:y+163,x+65:x+235]
                if part.shape!=(55,170):continue
                dark=cv2.dilate((part<93).astype('uint8'),np.ones((5,5),'uint8'))
                letters=(part>187)&(dark>0)
                edges=(np.diff(letters.astype('int16'),axis=1)>0).sum(axis=1)
                counts=np.convolve(edges,np.ones(4)/4,'same')
                at=int(counts.argmax())
                band=letters[max(0,at-2):at+3]
                seen=counts[at]>=9 and min(band[:,:85].sum(),band[:,85:].sum())>=34
                readings.append(at+108 if seen else None)
    if not readings:return {}
    hits=[k for k in readings if k is not None]
    count=len(readings)
    return dict(samples=count,likelyText=len(hits),row=round(float(np.median(hits))/168,3) if hits else None,
                assessment='已有连续字幕迹象' if len(hits)/count>.78 else '可能部分有字' if len(hits)/count>.08 else '未见连续解说字幕',
                gapSamples=[round(t,2) for t,seen in zip(evidence.get('frames',[]),readings) if seen is None][:18] if hits else [])


def fingerprint(row):
    key=row['id']
    try:
        path=Path(row['path']);stamp=token(path)
        with lib.db() as db:
            cached=db.execute('SELECT stamp FROM film_references WHERE id=?',(key,)).fetchone()
        if cached and cached[0]==stamp:return
        metrics=analyse(path)
        if token(path)!=stamp:return
        with lib.db() as db:
            db.execute('''INSERT INTO film_references VALUES(?,?,?,NULL,?)
                      ON CONFLICT(id) DO UPDATE SET stamp=excluded.stamp,metrics=excluded.metrics,
                      learned=CASE WHEN film_references.stamp=excluded.stamp THEN film_references.learned END,
                      updated=excluded.updated''',(key,stamp,json.dumps(metrics),time.time()))
    except (ValueError,OSError,RuntimeError,IndexError):
        return
    finally:
        with _lock:_running.discard(key)


def enqueue(key,workspace):
    row=lib.load_media(workspace).get(key)
    if not row or row.get('kind')!='参考' or row.get('role')=='音效' or not row.get('seconds'):return
    with _lock:
        if key in _running:return
        _running.add(key)
    _pool.submit(fingerprint,dict(row,id=key))


def records(media):
    with lib.db() as db:
        data=db.execute('SELECT id,stamp,metrics,learned FROM film_references').fetchall()
    result={}
    for key,stamp,metrics,learned in data:
        row=media.get(key)
        if not row:continue
        try:
            if token(row['path'])!=stamp:continue
            result[key]=dict(metrics=json.loads(metrics),method=json.loads(learned) if learned else None)
        except (ValueError,OSError):continue
    return result


def educate(manifest,observations):
    # Store only concrete observations linked to a selected, unmodified video.
    for ref in manifest.get('videoReferences',[]):
        note=next((n for n in observations if n.get('id')==ref['id']),None)
        if not note:continue
        key=ref.get('mediaId')
        if not key or note.get('id')!=ref['id']:continue
        item=manifest['media'].get(key,{})
        if item.get('kind')!='参考' or item.get('role')=='音效':continue
        if not (ref['start']<=note.get('at',-1)<ref['end']):continue
        try:
            if ref.get('stamp')!=token(ref['path']):continue
            item=dict(item,id=key)
            if key not in records({key:item}):fingerprint(item)
            saved=records({key:item}).get(key,{}).get('method') or {}
            fields={k:str(note.get(k) or saved.get(k) or '').strip()[:200] for k in
                    ('observed','focus','cut','movement','type','palette','sound','transfer','avoid')}
            fields.update(at=note['at'],start=ref['start'],end=ref['end'])
            if note.get('adapted'):fields['adapted']=str(note['adapted'])[:220]
            with lib.db() as db:
                db.execute('UPDATE film_references SET learned=?,updated=? WHERE id=? AND stamp=?',
                           (json.dumps(fields,ensure_ascii=False),time.time(),key,ref['stamp']))
        except (ValueError,OSError):continue


def catalog(workspace):
    if workspace not in ('studio','highlights'):raise ValueError('创作区无效。')
    media=lib.load_media(workspace)
    notes=records(media)
    result=[]
    for key,row in media.items():
        if row.get('kind')!='参考' or row.get('role')=='音效' or not row.get('seconds'):continue
        if key not in notes:enqueue(key,workspace)
        result.append(dict(id=key,name=row['name'],role=row['role'],**notes.get(key,{})))
    return result


def motion_cues(evidence,start,end):
    """Use the existing timed rows of four samples. Never treat the gap between rows as continuous motion."""
    stamps=evidence.get('frames') or []
    candidates=[]
    for page,name in enumerate(evidence.get('files',[])[:4]):
        try:
            with Image.open(name) as sheet:
                columns,rows=4,min(6,sheet.height//196)
                if sheet.width!=1200 or not rows:continue
                for row in range(rows):
                    n=page*24+row*columns
                    times=stamps[n:n+columns]
                    if len(times)<4 or times[0]<start-.001 or times[-1]>=end+.001:continue
                    if any(b<=a for a,b in zip(times,times[1:])):continue
                    # Caption strip containing the sample timestamp is outside the crop.
                    strip=sheet.crop((0,row*196,1200,row*196+168)).convert('L').resize((320,45))
                    frames=np.stack(np.split(np.asarray(strip,dtype=np.float32),4,axis=1))
                    diff=np.abs(np.diff(frames,axis=0))
                    energy=diff.mean(axis=(1,2))
                    y,x=np.unravel_index(int(diff.mean(axis=0).reshape(3,15,4,20).mean(axis=(1,3)).argmax()),(3,4))
                    if float(energy.max())<2:continue
                    candidates.append(dict(times=times,change=[round(float(a),1) for a in energy],
                        area=['上','中','下'][y]+['左','偏左','偏右','右'][x],page=page))
        except (OSError,ValueError,TypeError):continue
    # One burst per part where available. A hard cut alone need not dominate.
    best={}
    for row in candidates:
        part=int(3*(row['times'][0]-start)/max(.01,end-start))
        score=lambda v:sum(min(45,x) for x in v['change'])
        if part not in best or score(row)>score(best[part]):best[part]=row
    return [best[k] for k in sorted(best)][:3]


def category(req):
    if req.get('workspace')=='highlights':return '击杀秀'
    wanted=req.get('filmType','自动识别')
    if wanted not in CATEGORIES:raise ValueError('请选择创作类型。')
    if wanted!='自动识别':return wanted
    return wanted


def recent_works(req):
    """Use a few actual editing decisions. Never feed source paths, transcripts or old code back to the model."""
    if not req.get('personal',True) or req.get('referencePolicy')=='none':return []
    workspace=req.get('workspace','studio')
    with lib.db() as db:
        import motion_notes
        linked={r.get('source') for r in motion_notes._rows(db) if r['state'] in ('keep','avoid')}
        rows=db.execute("""SELECT json_extract(result,'$.director'),json_extract(req,'$.suggestedFilms'),id
                 FROM jobs WHERE status='已完成' AND result IS NOT NULL AND json_valid(result)
                 AND coalesce(json_extract(req,'$.shelved'),0)=0
                 AND coalesce(json_extract(req,'$.workspace'),'studio')=?
                 AND coalesce(json_extract(req,'$.chatAction'),'video')='video'
                 ORDER BY created DESC LIMIT 8""",(workspace,)).fetchall()
    recent=[]
    for doc,refs,key in rows:
        if key in linked:continue
        try:
            info=json.loads(doc or '{}')
            if not isinstance(info,dict):continue
            choices=info.get('concepts') or []
            n=int(info.get('winner') or 0)
            choice=choices[n-1] if 1<=n<=len(choices) else {}
            used=json.loads(refs or '[]')
            recent.append(dict(idea=str(choice.get('concept',''))[:60],
                     movement=str(choice.get('visual') or info.get('program',''))[:125],
                     refs=[x for x in used if isinstance(x,str)][:5]))
        except (TypeError,ValueError,KeyError,AttributeError):continue
    return recent


def discover(req,media):
    """Find complementary motion examples within the user's library, with an explicit no-match outcome."""
    policy=req.get('referencePolicy','smart')
    if policy in ('none','manual') or req.get('bodyReferences') or req.get('bodyReference'):return []
    creative=req.get('creative') or {}
    if req.get('packagingSkill') or creative.get('example') or creative.get('examples'):return []
    for section in [req,*req.get('chapters',[])]:
        for owner in [section,*(section.get('segments') or [])]:
            if any(owner.get(k) for k in ('refs','mix','textStyles','techniques','effectPick')):return []
    high=req.get('workspace')=='highlights'
    mode=category(req)
    notes=records(media)
    likes=set(lib.profile_likes(req.get('profileId'))) if not high and (req.get('personal',True) or policy=='favorites') else set()
    if high and policy=='favorites':likes=set(lib.liked())
    with lib.db() as db:
        origins=dict(db.execute('SELECT id,digest FROM creator_media_origin')) if db.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='creator_media_origin'").fetchone() else {}
    taken={origins[k] for k in req.get('media',[]) if origins.get(k)}
    paths={Path(media[k]['path']).resolve() for k in req.get('media',[]) if media.get(k,{}).get('path')}
    context=' '.join(str(req.get(k) or '') for k in ('name','script','bodyDirection'))+' '+str(creative.get('prompt',''))+' '+' '.join(
        media.get(k,{}).get('name','') for k in req.get('media',[]))
    keywords={'游戏教学':'教学|王者|讲解|对局|局内|中路|三人|分线|实战|打野|攻略|国标|国服|反蓝|沙盘',
              '击杀秀':'高光|集锦|击杀秀|反打|竞技|游戏实录','电竞宣传':'官宣|俱乐部|联动|宣传|首发|电竞',
              '创意动效':'动效|排版|动字|动画|创意','口播讲解':'教程|解说|讲解|口播|教学'}
    if mode=='自动识别':mode=next((k for k,v in keywords.items() if re.search(v,context)),mode)
    groups={'荣誉展示':'国标|国服|徽章|标志|荣誉|奖杯|加载|阵容|logo',
            '位置推演':'反蓝|地图|路线|视野|刷野|沙盘|战术|轨迹|转线|野区|入侵',
            '数值变化':'数字|增长|经济|收益|对比|数值|数据|比例',
            '文字节奏':'标题|字幕|动字|排版|口播|字体',
            '动作转折':'击杀|高光|卡点|冲刺|爆发|转场|反打|团战'}
    def groups_for(text):return {k for k,v in groups.items() if re.search(v,text,re.I)}
    wants=groups_for(context)
    words=lambda s:set(re.findall(r'[a-z]{3,}',s.lower())+re.findall(r'(?=([\u4e00-\u9fff]{2}))',s))
    overlap_words=words(context)
    sections=req.get('selectedSections') or []
    history=recent_works(req)
    ranked=[]
    for key,row in media.items():
        role=row.get('role')
        if row.get('kind')!='参考' or not row.get('seconds') or role=='音效' or row.get('mediaType')=='audio':continue
        if row.get('workspace',req.get('workspace','studio'))!=req.get('workspace','studio') or row.get('shelved'):continue
        if high and role!='击杀秀':continue
        if role in ('片头','正文动效','片尾') and sections and role not in sections:continue
        name=row.get('name') or ''
        if row.get('preset') or re.search('弃用|不采用|已淘汰|负面示例|反例|不再使用',name):continue
        if policy=='favorites' and key not in likes:continue
        path=Path(row.get('path') or '')
        if not path.is_file() or path.resolve() in paths or origins.get(key) in taken:continue
        doc=notes.get(key) or {};metrics=doc.get('metrics') or {};method=doc.get('method') or {}
        desc=name+' '+' '.join(str(method.get(k) or '') for k in ('observed','focus','movement','cut','type','transfer'))
        group=groups_for(desc);match=sorted(wants & group)
        count=len(overlap_words & words(desc));similar=mode in keywords and re.search(keywords[mode],desc)
        if not (key in likes or match or count or similar or high or
                policy=='explore' and method and group):continue
        score=5*(key in likes)+min(6,count*2)+6*bool(match)+3*bool(similar)+2*bool(method)
        if metrics.get('wide') is not None and (req.get('aspect','16:9')=='16:9')==metrics['wide']:score+=1
        score+=int(role in sections)+int(bool(metrics.get('changes')))
        repeats=sum((3 if i<2 else 1) for i,old in enumerate(history) if key in old['refs'])
        # An explicitly liked source stays eligible; reuse its idea without fixing the layout.
        if key not in likes:score-=min(7,repeats)
        intent=(match or sorted(group) or [role or '整体节奏'])[0]
        if policy=='explore' and not similar and group:score+=2
        ranked.append(dict(key=key,score=score,role=role,intent=intent,seen=0 if key in likes else repeats,
                           metric=metrics,method=method,digest=origins.get(key) or str(path.resolve())))
    chosen=[];seen=set()
    # Highest relevance first, then prefer an unused source, visual purpose and movement.
    while ranked and len(chosen)<(3 if policy=='explore' else 2):
        def weight(row):
            same=any(c['intent']==row['intent'] for c in chosen)
            familiar=any(c['role']==row['role'] for c in chosen)
            fast=float(row['metric'].get('motion',0))>10
            contrast=any((float(c['metric'].get('motion',0))>10)!=fast for c in chosen)
            return (row['score']-same*4-familiar+contrast, -row['seen'],row['key'])
        take=max(ranked,key=weight);ranked.remove(take)
        if take['digest'] in seen:continue
        if chosen and weight(take)[0]<=0:continue
        if take['seen']>=6 and take['score']<1 and policy!='favorites':continue
        chosen.append(take);seen.add(take['digest'])
    return chosen


def recommend(req,media):
    return [c['key'] for c in discover(req,media)]


def guided_window(row,seconds):
    """Bound only automatic, long references. User cuts remain untouched."""
    if seconds<=12:return None
    method=row['method'];metrics=row['metric']
    at=method.get('at')
    if not isinstance(at,(float,int)) or not 0<=at<seconds:
        times=metrics.get('changes') or []
        if not times:return None
        at=max(times,key=lambda t:sum(abs(s-t)<2 for s in times))
    start=round(max(0,min(at-2.5,seconds-6)),4)
    return dict(start=start,end=round(min(start+6,seconds),4),note='片库匹配 · '+row['intent']+'，只借鉴适用的做法。')


def roots():
    with lib.db() as db:
        return {r[0]:dict(path=r[1],count=len(json.loads(r[2]))) for r in
                db.execute('SELECT role,root,files FROM film_resources')}


def register(form):
    role=form.get('role')
    raw=form.get('path')
    if role not in ASSETS or not isinstance(raw,str):raise ValueError('请选择素材类型和文件夹。')
    if not raw.strip():
        with lib.db() as db:db.execute('DELETE FROM film_resources WHERE role=?',(role,))
        return roots()
    root=Path(raw.strip().strip('"')).expanduser()
    if not root.is_absolute() or str(root).startswith('\\\\') or not root.is_dir() or root==root.parent:
        raise ValueError('请选择本机的具体素材目录。')
    root=root.resolve()
    files=[]
    for path in root.rglob('*'):
        if path.suffix.lower() in ASSETS[role] and not path.is_symlink() and path.is_file() and path.resolve().is_relative_to(root):
            files.append(str(path.relative_to(root)))
    if not files:raise ValueError('未找到这一类素材，请核对目录。')
    with lib.db() as db:
        db.execute('INSERT OR REPLACE INTO film_resources VALUES(?,?,?,?)',
                   (role,str(root),json.dumps(sorted(files),ensure_ascii=False),time.time()))
    return roots()


def resource_choices(task,screen=''):
    req=task['request']
    words=' '.join([req.get('name') or '',req.get('bodyDirection') or '',req.get('script') or '',
                    *[m['name'] for m in task['media'].values() if m.get('kind')=='素材']])
    words+=' '+str((req.get('creative') or {}).get('prompt',''))+' '+screen[:3500]
    if req.get('workspace')=='highlights':words+=' 电竞 高燃 动作 高光'
    if req.get('referencePolicy')=='none':return {}
    grouped={}
    for role,folder,rel in local_folders.entries(lib, set(ASSETS)-{'图片'}):
        grouped.setdefault(role,[]).append((folder,rel))
    tokens=set(re.findall(r'[A-Za-z]{2,}|[\u4e00-\u9fa5]{2,}',words))
    result={}
    for role,items in grouped.items():
        def score(item):
            folder,rel=item
            name=str(Path(folder.name)/rel)
            match=sum(2 for v in tokens if v in name)
            stem=Path(rel).stem
            match+=sum(1 for i in range(len(stem)-1) if stem[i:i+2] in words and stem[i:i+2].strip())
            # Prefer named parent folders for generically named images and maps.
            if role in ('人物','地图'):
                names={t for t in re.split(r'[\\/ ._·()【】（）\-0-9]+',name) if len(t)>=2} - {'英雄抠图','人物','角色','素材','地图','英雄','头像','立绘','王者荣耀'}
                match+=sum(len(t)*3 for t in names if t in words)
            return -match,hashlib.sha1((task.get('id','')+str(folder/rel)).encode('utf8')).hexdigest()
        limit={'人物':8,'配乐':4,'地图':3,'字体':6,'音效':8}[role]
        found=[]
        for item in sorted(items,key=score):
            if role in ('人物','地图') and score(item)[0]==0:break
            path=local_folders.local_file(*item)
            if path:found.append(str(path))
            if len(found)>=limit:break
        result[role]=found
    return result
