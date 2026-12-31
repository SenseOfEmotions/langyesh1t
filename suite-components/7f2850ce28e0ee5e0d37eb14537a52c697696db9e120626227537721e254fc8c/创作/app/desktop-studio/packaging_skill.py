"""Optional video-making skill, with the same creative guidance in the studio and the portable package."""
from contextvars import ContextVar
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import tempfile
import threading
from zipfile import ZIP_DEFLATED,ZipFile

ROOT=Path(__file__).resolve().parent
ID='langye-video-packaging'
NAME='朗夜帧视频包装'
SKILL=ROOT/'skills'/ID
ARCHIVE=ROOT.parents[1]/'可分享技能'/(ID+'.zip')
_lock=threading.Lock()
_current=ContextVar('packaging_skill',default=None)

def selected(req):
    value=req.get('packagingSkill')
    if value is None or value=='':return False
    if value!=ID:
        import film_presets
        film_presets.available(value)
    if req.get('engine','ai')!='ai' or req.get('workspace','studio')!='studio':
        raise ValueError('视频包装 Skill 适用于创作台的 AI 编排。')
    return True

def snapshot(req):
    if not selected(req):return None
    if req['packagingSkill']!=ID:
        import film_presets
        return film_presets.resolve(req['packagingSkill'])
    document=(SKILL/'SKILL.md').read_text('utf8')
    def section(title):
        return document.split('\n## '+title+'\n',1)[1].split('\n## ',1)[0].strip()
    return dict(id=ID,name=NAME,revision=hashlib.sha256(document.encode()).hexdigest()[:12],
                direction=section('镜头取舍'),review=section('成片复核'))

@contextmanager
def using(chosen):
    token=_current.set(chosen)
    try:yield
    finally:_current.reset(token)

def guidance(tag):
    chosen=_current.get()
    if not chosen:return ''
    if tag in ('director','body-stage-plan','body-sentences','segment-effects','arrangement'):key='direction'
    elif tag in ('body-sample','body-review','body-review-detail'):key='review'
    else:return ''
    return chosen['name']+' · '+chosen[key]

def record(req,result):
    if selected(req):result['packagingSkill']=dict(id=ID,name=NAME)

def archive_files():
    sources={name:SKILL/name for name in ('SKILL.md','scripts/render.py','scripts/requirements.txt',
                                          'references/production.md','references/route-example.json','assets/catalog.json')}
    for name in ('stage_engine.py','video_metadata.py'):sources['scripts/'+name]=ROOT/name
    for name in ('render.js','terrain.js','metal.js','card.vert','card.frag','card-geometry.f32','studio.png'):
        sources['scripts/body-stage/'+name]=ROOT/'body-stage'/name
    for relative in json.loads(sources['assets/catalog.json'].read_text('utf8')).values():
        sources['assets/'+relative]=ROOT/'作品数据/舞台素材'/relative
    for name in ('NotoSansSC-OFL.txt','NotoSansSC-copyright.txt'):
        sources['assets/fonts/'+name]=ROOT.parent/'licenses'/name
    sources['assets/fonts/NotoSansSC-VF.ttf']=ROOT.parent/'fonts/NotoSansSC-VF.ttf'
    return sources

def archive():
    with _lock:
        files=archive_files()
        stamp=hashlib.sha256(json.dumps([(key,p.stat().st_size,p.stat().st_mtime_ns) for key,p in files.items()]).encode()).hexdigest().encode()
        if ARCHIVE.is_file():
            from zipfile import BadZipFile
            try:
                with ZipFile(ARCHIVE) as z:
                    if z.comment==stamp:return ARCHIVE
            except BadZipFile:pass
        ARCHIVE.parent.mkdir(parents=True,exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=ARCHIVE.parent,suffix='.zip',delete=False) as tmp:path=Path(tmp.name)
        try:
            with ZipFile(path,'w',ZIP_DEFLATED,compresslevel=4) as z:
                for key,p in files.items():z.write(p,ID+'/'+key)
                z.comment=stamp
            os.replace(path,ARCHIVE)
        finally:path.unlink(missing_ok=True)
        return ARCHIVE
