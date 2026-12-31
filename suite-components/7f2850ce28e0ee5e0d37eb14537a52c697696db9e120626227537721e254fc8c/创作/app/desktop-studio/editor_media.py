"""Read only published local editor assets. The browser receives opaque IDs, never paths."""
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import tempfile

_ID = re.compile(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}',re.I)
_KEY = re.compile(r'[a-f0-9]{64}\.[a-z0-9]{2,5}',re.I)
_SECRET = secrets.token_bytes(32)
TYPES = {'.'+ext:kind for kind,extensions in (
    ('video','mp4 mov mkv webm m4v avi'),('image','png jpg jpeg webp bmp'),
    ('audio','wav mp3 m4a flac ogg aac opus aif aiff wma')) for ext in extensions.split()}

def regular(p):
    return not p.is_symlink() and not getattr(p,'is_junction',lambda:False)()

def read(p):
    try:
        if regular(p) and p.stat().st_size < 32*1024**2:
            return json.loads(p.read_text('utf-8-sig'))
    except (ValueError,OSError):
        pass
    return None

def config(p):
    value=read(p)
    return value if isinstance(value,dict) else {}

def entries(folder):
    try:
        if regular(folder) and folder.is_dir():return list(folder.iterdir())
    except OSError:
        pass
    return []

def project_directory(home,settings):
    if settings.get('custom'):
        other=settings.get('directory')
        return Path(other) if isinstance(other,str) and Path(other).is_absolute() else None
    if 'namedFolder' not in settings:return home
    label=settings['namedFolder']
    if (not isinstance(label,str) or not label or len(label)>80 or label.startswith(('.', ' '))
            or label.endswith((' ','.')) or re.search(r'[\\/:<>|?*"\x00-\x1f]',label)):return None
    root=home.parent/'工程文件'
    result=root/label
    if not regular(root) or not regular(result):return None
    check=config(result/'.朗夜帧工程.json')
    if check.get('layout')!=1 or check.get('project')!=home.name:return None
    return result

def catalogue():
    location=os.environ.get('LANGYE_SUITE_DATA')
    if not location or not Path(location).is_absolute():return {}
    suite=Path(location)
    tasks=suite.parent/'我的剪辑任务'
    base=tasks/'剪辑工程'
    cache=suite.parent/'本地素材缓存'
    rows={}
    def add(file,name,group,project,category):
        ext=file.suffix.lower()
        if ext not in TYPES or file.name.startswith('.') or not regular(file.parent):return
        try:
            if not regular(file) or not file.is_file():return
            st=file.stat()
        except OSError:return
        if not st.st_size:return
        sig=f'{file}\0{st.st_mtime_ns}\0{st.st_size}'
        uid=hmac.new(_SECRET,sig.encode('utf8'),'sha256').hexdigest()
        if uid in rows:return
        title=Path(str(name or file.name)).name
        if Path(title).suffix.lower()!=ext:title+=ext
        rows[uid]=(file,dict(id=uid,name=title,category=category,group=group,project=project,
            type=TYPES[ext],size=st.st_size,modified=st.st_mtime_ns//1000000))
    def materials(doc,folder,project,title):
        media=doc.get('media',[])
        if not isinstance(media,list):return
        for m in media:
            key=m.get('key') if isinstance(m,dict) else ''
            if not isinstance(key,str) or not _KEY.fullmatch(key):continue
            file=cache/key
            if not file.is_file():file=folder/'素材'/key
            add(file,m.get('name') or m.get('title') or key,title,project,'source')
    def task(d,project,title):
        if not _ID.fullmatch(d.name) or not regular(d):return
        job=config(d/'工作台.json')
        if not job or job.get('project',project)!=project or job.get('id',d.name)!=d.name:return
        label=str(job.get('title') or title)
        phase=config(d/'原创进度.json').get('stage')
        if phase and phase!='approved':return
        if job.get('creatorLink'):
            topic=config(d/'创作记录.json').get('topic')
            label=str(topic or '剪辑台成片')[:58]
        for name in ('成片.mp4','结果.mp4','final.mp4','结果.png','结果.wav'):
            if (d/name).is_file():
                category='film' if name.endswith('.mp4') and job.get('assetKind') in ('agent',None,'') else 'source'
                add(d/name,label,title,project,category)
                break
        materials(job,d,project,title)
    if regular(tasks) and regular(base):
        active=config(base/'当前草稿.json')
        for home in entries(base):
            if not _ID.fullmatch(home.name) or not regular(home) or not home.is_dir():continue
            settings=config(home/'工程设置.json')
            folder=project_directory(home,settings)
            if not folder or not regular(folder) or not folder.is_dir():continue
            draft=config(folder/'草稿.json')
            if active.get('project')==home.name and not draft:draft=active
            title=str(draft.get('title') or settings.get('title') or '剪辑工程 '+home.name[:6])
            for file in entries(folder/'导出'):
                if TYPES.get(file.suffix.lower())=='video':add(file,file.name,title,home.name,'film')
            materials(draft,folder,home.name,title)
            for d in entries(folder/'制作任务'):task(d,home.name,title)
        for d in entries(tasks):
            if _ID.fullmatch(d.name):task(d,None,'独立任务')
    shelf=read(suite/'共享素材架.json')
    for item in shelf if isinstance(shelf,list) else []:
        if not isinstance(item,dict):continue
        key=item.get('key')
        if isinstance(key,str) and _KEY.fullmatch(key):
            add(cache/key,item.get('name'),'共享素材架','shelf','shelf')
    return rows

def lookup(uid):
    import editor_timeline
    record=editor_timeline.lookup(uid)
    if record:return record
    if isinstance(uid,str) and re.fullmatch('[0-9a-f]{64}',uid):
        found=catalogue().get(uid)
        if found:return found
    raise ValueError('这份素材已移动或更新，请重新打开列表。')

def handle(form):
    if form.get('action')=='browse':
        import editor_timeline
        fresh=editor_timeline.browse()
        # Project entries remain distinct even if both use the same source file.
        known={(r['project'],r['name'])for r in fresh if r['category']=='source'}
        prior=[row for _,row in catalogue().values() if row['category']!='source' or
               (row['project'],row['name']) not in known]
        return sorted(fresh+prior,key=lambda r:r['modified'],reverse=True)
    if form.get('action')=='prepare':
        import editor_timeline
        return editor_timeline.prepare(form.get('id'))
    if form.get('action')=='list':
        return sorted((row for _,row in catalogue().values()),key=lambda r:r['modified'],reverse=True)
    workspace=form.get('workspace')
    if form.get('action')!='import' or workspace not in ('studio','highlights'):
        raise ValueError('请选择有效的导入位置。')
    file,row=lookup(form.get('id'))
    import library as lib
    import suite_imports
    import creator_original
    audio=row['type']=='audio'
    kind,role=('参考','音效') if audio and workspace=='highlights' else ('章节音轨','') if audio else ('素材','')
    if form.get('destination')=='reference':
        if workspace!='studio' or row['type']!='video':raise ValueError('参考片需要视频。')
        kind,role='参考','整体风格'
    q=dict(workspace=workspace,kind=kind,role=role)
    digest=hashlib.sha256()
    tmp=None
    try:
        with file.open('rb') as src,tempfile.NamedTemporaryFile(dir=lib.DATA/'media',suffix=file.suffix.lower(),delete=False) as dest:
            tmp=Path(dest.name)
            for buf in iter(lambda:src.read(1024*1024),b''):
                digest.update(buf)
                dest.write(buf)
        if tmp.stat().st_size!=row['size'] or lookup(row['id'])[0]!=file:
            raise ValueError('剪辑台文件有变动，请重新选择。')
        if form.get('destination')=='reference':
            # A whole-file request must not inherit the library's short sample default.
            q['end']=lib.duration(tmp)
        def create():
            return lib.add_upload(tmp,row['name'],kind,role,None,q.get('end'),'',workspace)
        item=suite_imports.receive(digest.hexdigest(),q,create)
        if row['type']=='video':creator_original.record_origin(item['id'],digest.hexdigest())
        return item
    finally:
        if tmp:tmp.unlink(missing_ok=True)
