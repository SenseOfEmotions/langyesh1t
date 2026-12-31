from pathlib import Path
import hashlib, json, sqlite3, sys, contextlib, time, uuid, shutil, subprocess
from functools import lru_cache
import av, imageio_ffmpeg
from PIL import Image, ImageOps
import stylemix
import soundfx
import highlight_fx

ROOT = Path(__file__).resolve().parent
import os
DATA = Path(os.environ['LANGYE_CREATOR_DATA'])
from taste_library import duration, samples, describe
FF = imageio_ffmpeg.get_ffmpeg_exe()
ROLES = ['整体风格','片头','正文动效','片尾','转场','文字','叠层','音效']
WORKSPACE_ROLES = {'studio': ROLES, 'highlights': ['击杀秀', *highlight_fx.SHARED]}
FAMILIES = ['画册','行动','赛场','讲解']
# Assistant-supplied examples and individually shelved records stay available on disk.
ACTIVE_MEDIA = """coalesce(json_extract(info,'$.shelved'),0)=0
    AND (json_extract(info,'$.kind') != '参考' OR coalesce(json_extract(info,'$.mine'),0)=1)"""
IMAGE_EXT = {'.jpg','.jpeg','.webp','.png','.bmp'}
VIDEO_EXT = {'.mp4','.mov','.webm','.mkv','.m4v','.avi'}
AUDIO_EXT = {'.wav','.mp3','.m4a','.aac','.flac','.ogg','.opus','.wma','.aif','.aiff'}
@contextlib.contextmanager
def db():
    with contextlib.closing(sqlite3.connect(DATA/'studio.sqlite',timeout=30)) as con:
        con.row_factory=sqlite3.Row
        with con: yield con
def initialize():
    for folder in ('media','covers','jobs','exports','cover-references'):
        (DATA/folder).mkdir(exist_ok=True, parents=True)
    with db() as c:
        c.executescript('''
        CREATE TABLE IF NOT EXISTS media(id TEXT PRIMARY KEY, info TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS likes(id TEXT PRIMARY KEY);
        CREATE TABLE IF NOT EXISTS profiles(id TEXT PRIMARY KEY, name TEXT NOT NULL, likes TEXT NOT NULL, recipe TEXT);
        CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, created REAL, req TEXT, status TEXT, msg TEXT, result TEXT);
        CREATE TABLE IF NOT EXISTS cover_references(id TEXT PRIMARY KEY, name TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, created REAL NOT NULL);
        ''')
        if 'recipe' not in {r[1] for r in c.execute('PRAGMA table_info(profiles)')}:
            c.execute('ALTER TABLE profiles ADD COLUMN recipe TEXT')
def uid(): return uuid.uuid4().hex
def ff(args,cwd=None):
    p=subprocess.run([FF,'-nostdin','-hide_banner','-loglevel','error','-y',*map(str,args)],capture_output=True,cwd=cwd,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    if p.returncode: raise ValueError(p.stderr.decode('utf8','replace')[-1400:] or '视频转换未完成')
def record(m):
    with db() as c: c.execute('INSERT OR REPLACE INTO media VALUES(?,?)',(m['id'],json.dumps(m,ensure_ascii=False)))
def load_media(workspace='studio'):
    with db() as c:
        sql=f'SELECT id,info FROM media WHERE {ACTIVE_MEDIA}'
        args=()
        if workspace=='highlights':
            shared=','.join('?' for _ in highlight_fx.SHARED)
            sql+=f""" AND (json_extract(info,'$.workspace')='highlights' OR
                    (coalesce(json_extract(info,'$.workspace'),'studio')='studio'
                    AND json_extract(info,'$.kind')='参考' AND json_extract(info,'$.role') IN ({shared})))"""
            args=highlight_fx.SHARED
        elif workspace is not None:
            sql+=" AND coalesce(json_extract(info,'$.workspace'),'studio')=?"
            args=(workspace,)
        rows=c.execute(sql+' ORDER BY rowid',args)
        return {key:json.loads(info) for key,info in rows}

def shelved_ids():
    with db() as c:
        return {r[0] for r in c.execute(f'SELECT id FROM media WHERE NOT ({ACTIVE_MEDIA})')}

def active_recipe(req):
    req=stylemix.scoped(req)
    hidden=shelved_ids()
    chapters=req.get('chapters',[])
    for section in [req,*chapters,*(seg for ch in chapters for seg in ch.get('segments',[]))]:
        stylemix.prune(section,lambda key:key not in hidden)
        if 'refs' in section:
            section['refs']={role:key for role,key in section['refs'].items() if key not in hidden}
        pick=section.get('effectPick')
        if isinstance(pick,dict) and 'refs' in pick:
            pick['refs']={role:key for role,key in pick['refs'].items() if key not in hidden}
    return req

def liked():
    hidden=shelved_ids()
    with db() as c:return [r[0] for r in c.execute('SELECT id FROM likes ORDER BY rowid DESC') if r[0] not in hidden]

def profiles():
    hidden=shelved_ids()
    with db() as c:
        out=[]
        for key,name,ids,raw in c.execute('SELECT id,name,likes,recipe FROM profiles ORDER BY rowid DESC'):
            p=dict(id=key,name=name,likes=[k for k in json.loads(ids) if k not in hidden])
            if raw:
                recipe=json.loads(raw);stylemix.prune(recipe,lambda k:k not in hidden);p['recipe']=recipe
            out.append(p)
        return out
def save_profile(name,recipe=None):
    ids=sorted(liked());name=str(name or '').strip()[:50]
    if not name:raise ValueError('请给风格档案起个名字。')
    if recipe is not None:
        recipe=stylemix.collect([recipe]);stylemix.validate(recipe,load_media(),ROLES)
        if not any(any(v for v in recipe[k].values()) for k in stylemix.STYLE_FIELDS[:-1]):raise ValueError('请先选参考或技法。')
    elif not ids:raise ValueError('先给喜欢的参考点心。')
    payload=json.dumps(ids);raw=json.dumps(recipe,ensure_ascii=False,sort_keys=True) if recipe is not None else None
    digest=json.dumps([ids,recipe],sort_keys=True,ensure_ascii=False) if raw else payload
    key='P-'+hashlib.sha256(digest.encode()).hexdigest()[:10].upper()
    with db() as c:c.execute('INSERT OR REPLACE INTO profiles(id,name,likes,recipe) VALUES(?,?,?,?)',(key,name,payload,raw))
    return profiles()

def rename_profile(key,name):
    name=str(name or '').strip()[:50]
    if not name:raise ValueError('请填写新的档案名称。')
    with db() as c:
        if not c.execute('SELECT 1 FROM profiles WHERE id=?',(key,)).fetchone():raise ValueError('找不到该风格档案。')
        c.execute('UPDATE profiles SET name=? WHERE id=?',(name,key))
    return profiles()

def delete_profile(key):
    with db() as c:
        if not c.execute('SELECT 1 FROM profiles WHERE id=?',(key,)).fetchone():raise ValueError('找不到该风格档案。')
        c.execute('DELETE FROM profiles WHERE id=?',(key,))
    return profiles()

def rename_media(key,name):
    name=str(name or '').strip()[:100]
    if not name:raise ValueError('请填写新的名称。')
    with db() as c:
        row=c.execute('SELECT info FROM media WHERE id=?',(key,)).fetchone()
        if not row:raise ValueError('找不到该素材或参考。')
        info=json.loads(row[0])
        if info.get('shelved'):raise ValueError('该项已被移除。')
        info['name']=name
        c.execute('UPDATE media SET info=? WHERE id=?',(json.dumps(info,ensure_ascii=False),key))
    return public(info)

def delete_media(key):
    with db() as c:
        row=c.execute('SELECT info FROM media WHERE id=?',(key,)).fetchone()
        if not row:raise ValueError('找不到该素材或参考。')
        info=json.loads(row[0])
        if info.get('preset'):raise ValueError('内置预设包不可删除。')
        info['shelved']=1
        c.execute('UPDATE media SET info=? WHERE id=?',(json.dumps(info,ensure_ascii=False),key))
        c.execute('DELETE FROM likes WHERE id=?',(key,))
    return True
def profile_likes(key):
    if not key:return liked()
    with db() as c:r=c.execute('SELECT likes FROM profiles WHERE id=?',(key,)).fetchone()
    if not r:raise ValueError('本机没有这份偏好档案，请重新选择。')
    hidden=shelved_ids()
    return [k for k in json.loads(r[0]) if k not in hidden]

def with_profile(req):
    if req.get('workspace','studio')!='studio' or not req.get('personal',True) or not req.get('profileId'):return req
    with db() as c:row=c.execute('SELECT recipe FROM profiles WHERE id=?',(req['profileId'],)).fetchone()
    if not row or not row[0]:return req
    saved=json.loads(row[0]);hidden=shelved_ids();stylemix.prune(saved,lambda k:k not in hidden)
    base=stylemix.collect([saved]);chosen=stylemix.collect([req])
    inherited=[key for role,keys in base['mix'].items() if role not in chosen['mix'] for key in keys]
    inherited.extend(key for use,keys in base['textStyles'].items() if use not in chosen['textStyles'] for key in keys)
    inherited_tech={r:v for r,v in base['techniques'].items() if r not in chosen['techniques']}
    inherited_tech.update({'文字:'+use:v for use,v in base['textTechniques'].items() if use not in chosen['textTechniques']})
    return stylemix.scoped({**req,**stylemix.collect([saved,req]),'_profileRefs':inherited,'_profileTechniques':inherited_tech})
def public_traits(stats):
    if not isinstance(stats,dict):return None
    out={}
    for k in ('light','motion','contrast','saturation','detail','transitionSeconds'):
        v=stats.get(k)
        if isinstance(v,(int,float)):out[k]=round(float(v),3)
    rgb=stats.get('rgb')
    if isinstance(rgb,(list,tuple)) and len(rgb)==3:
        out['rgb']=[max(0,min(255,int(round(x)))) for x in rgb]
    return out or None

def public(m):
    row={k:v for k,v in m.items() if k not in ('path','poster','stats')}
    traits=public_traits(m.get('stats'))
    if traits:row['traits']=traits
    return row
def cover_and_stats(key,path,poster=None):
    if path.suffix.lower() in IMAGE_EXT:
        with Image.open(path) as im: frames=[ImageOps.exif_transpose(im).convert('RGB')]
        seconds=0
    else:
        seconds=duration(path);frames=samples(path,0,seconds,5)
    dest=DATA/'covers'/f'{key}.jpg'
    frame=frames[len(frames)//2] if not poster else Image.open(poster)
    ImageOps.fit(frame.convert('RGB'),(768,432)).save(dest,quality=87)
    stats=describe(frames)[0]
    stats.update(stylemix.motion_traits(frames))
    return seconds,str(dest),stats
def upload_mode(role,path,seconds,stats):
    if role=='片尾':
        early=samples(path,seconds*.55,seconds*.62,1)[0].convert('L').resize((1,1))
        tail=samples(path,seconds*.97,seconds,1)[0].convert('L').resize((1,1))
        return 'fade' if tail.getpixel((0,0))<early.getpixel((0,0))*.65 else 'source'
    if role=='转场':
        duration_mode=stylemix.transition_motion(samples(path,0,seconds,13),seconds)
        if duration_mode:
            mode,span=duration_mode;stats['transitionSeconds']=span
            return mode
        return 'none' if stats['motion']>.19 else 'dissolve'
    if role=='叠层':
        return 'screen' if stats['light']<.18 else 'moving-light'
    return 'source'

def add_upload(temp,name,kind,role,begin,end,title,workspace='studio',text_use='通用文字',from_reference=None):
    key=uid();ext=Path(name).suffix.lower()
    if kind=='参考' and role==soundfx.ROLE:
        if workspace not in WORKSPACE_ROLES or ext not in AUDIO_EXT|VIDEO_EXT:raise ValueError('请选择音效文件或带声视频。')
        dest=DATA/'media'/(key+'.flac');cover=DATA/'covers'/(key+'.jpg')
        try:
            seconds=soundfx.import_clip(temp,dest,cover,begin,end,ff)
            m=dict(id=key,name=(title or Path(name).stem)[:100],kind=kind,role=role,workspace=workspace,
                   family='自选',mode='one-shot',mediaType='audio',seconds=seconds,path=str(dest),
                   poster=str(cover),stats={},mine=True)
            if from_reference:m['fromReference']=from_reference
            record(m);return public(m)
        except Exception:
            dest.unlink(missing_ok=True);cover.unlink(missing_ok=True);raise
    if kind in ('片头音轨','章节音轨'):
        if workspace!='studio' or ext not in AUDIO_EXT|VIDEO_EXT:raise ValueError('请选录音、音乐或带声视频。')
        dest=DATA/'media'/(key+'.flac')
        try:
            with av.open(str(temp)) as source:
                if not source.streams.audio:raise ValueError('这段视频没有音轨。')
            ff(['-i',temp,'-map','0:a:0','-vn','-c:a','flac','-compression_level','1',dest])
            with av.open(str(dest)) as clip:
                a=clip.streams.audio[0];seconds=float(a.duration*a.time_base) if a.duration else (clip.duration or 0)/1e6
            if seconds<=0:raise ValueError('音频时长无效。')
            m=dict(id=key,name=(title or Path(name).stem)[:100],kind=kind,role='',workspace='studio',mine=True,
                   family='',mode='',path=str(dest),poster='',seconds=seconds)
            record(m);return public(m)
        except Exception:
            dest.unlink(missing_ok=True);raise
    if ext not in VIDEO_EXT|IMAGE_EXT: raise ValueError('请选择视频或图片。')
    if workspace not in WORKSPACE_ROLES or kind not in ('参考','素材') or (kind=='参考' and role not in WORKSPACE_ROLES[workspace]):
        raise ValueError('请先选参考的用途。')
    if role=='文字' and text_use not in ('通用文字',*stylemix.TEXT_USES):raise ValueError('文字用途无效。')
    if kind=='参考' and ext in IMAGE_EXT: raise ValueError('动态参考请使用视频；图片可以加入正片素材。')
    dest=DATA/'media'/(key+('.mp4' if kind=='参考' else ext))
    try:
        if kind=='参考':
            length=duration(temp); a=float(begin or 0); z=float(end or min(length,a+8))
            if not 0<=a<z<=length+.08 or z-a<.24: raise ValueError('参考片段起止时间超出视频范围，或片段短于 0.24 秒。')
            ff(['-ss',a,'-i',temp,'-t',z-a,'-map','0:v:0','-map','0:a:0?','-vf','scale=960:540:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1','-c:v','libx264','-preset','veryfast','-pix_fmt','yuv420p','-c:a','aac','-movflags','+faststart',dest])
        else: shutil.move(str(temp),str(dest))
        seconds,poster,stats=cover_and_stats(key,dest)
        mode=upload_mode(role,dest,seconds,stats) if kind=='参考' else ''
        m=dict(id=key,name=(title or Path(name).stem)[:100],role=role if kind=='参考' else '',family='自选' if kind=='参考' else '',mode=mode,seconds=seconds if kind=='素材' else round(seconds,2),path=str(dest),poster=poster,stats=stats,kind=kind,mine=True)
        m['workspace']=workspace
        if from_reference:m['fromReference']=from_reference
        if kind=='参考' and role=='文字':m['textUse']=text_use
        record(m);return public(m)
    except Exception:
        dest.unlink(missing_ok=True);raise
