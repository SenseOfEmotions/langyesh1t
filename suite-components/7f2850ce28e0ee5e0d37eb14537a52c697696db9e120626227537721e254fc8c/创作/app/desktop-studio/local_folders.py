"""Agent additions to the local pre-production library.

Only catalogue the paths the user chose. Keep old single-role directories and
the new multi-directory index independent. No source file is moved or changed.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import time
import threading
from collections import deque

_LOCK = threading.RLock()
_HIDDEN = {'.git','.svn','node_modules','__pycache__','__macosx','$recycle.bin',
           'system volume information','appdata','windows','program files','program files (x86)',
           'programdata','recovery','windows.old','$windows.~bt','program files (arm)'}
_EXCLUDE = re.compile(r'弃用|废弃|旧版|淘汰')
_MAP = re.compile(r'地图|地形|小地图|战术图|沙盘|(?:^|[-_ .\\/])maps?(?:$|[-_ .\\/])', re.I)
_PERSON = re.compile(r'英雄抠图|英雄立绘|英雄头像|人物|人像|角色|立绘|头像|英雄图|英雄素材|英雄库|皮肤原画|(?:^|[-_ .\\/])(?:heroes|hero|portrait|character)s?(?:$|[-_ .\\/])',re.I)
_FX = re.compile(r'音效|音色|拟音|提示音|环境音|特效音|转场音|打击音|按键音|(?:^|[-_ .\\/])(?:sfx|fx|whoosh|impact)(?:[-_ .\\/]|$)',re.I)
_BGM = re.compile(r'配乐|歌曲|伴奏|乐曲|纯音乐|音乐|bgm|music|soundtrack',re.I)
_DOCUMENTS = {'.txt','.md','.pdf','.zip','.doc','.docx'}
_FILMS = {'.mov','.mkv','.mp4','.avi','.webm','.m4v'}
_TABLE = """CREATE TABLE IF NOT EXISTS local_stock_dirs (
    id TEXT PRIMARY KEY, root TEXT NOT NULL, role TEXT NOT NULL, groups_json TEXT NOT NULL,
    modified INTEGER NOT NULL, skipped INTEGER NOT NULL DEFAULT 0)"""
def initialize(lib):
    with lib.db() as db:db.execute(_TABLE)

def _fail(text):
    raise ValueError(text)

def _hash(folder):
    return hashlib.sha256(os.path.normcase(str(folder)).encode('utf8')).hexdigest()

def _regular(path):
    try:return not (path.is_symlink() or getattr(path,'is_junction',lambda:False)() or getattr(path.lstat(),'st_file_attributes',0)&0x400)
    except OSError:return False

def _disk(drive):
    if os.name!='nt':return True
    import ctypes
    return ctypes.windll.kernel32.GetDriveTypeW(str(drive)) in (2,3,6)  # removable, local, RAM disk

def _root(raw):
    if not isinstance(raw,str) or not raw.strip() or len(raw)>32760 or any(ord(t)<32 for t in raw):
        _fail('请填写本地素材文件夹的完整路径。')
    path=Path(raw.strip().strip('"').strip())
    if (not path.is_absolute() or str(path).startswith(('\\\\','//')) or '..' in path.parts or
            path==path.parent or not _disk(path.anchor)):
        _fail('请选择本机的具体素材文件夹，不能使用整块磁盘或网络路径。')
    if not path.is_dir():_fail('没找到该文件夹。请核对路径，或接回移动硬盘后重试。')
    # A chosen Windows junction may point to a library moved to another local drive.
    # Bind its resolved directory once. Never descend into links found inside it.
    if not _regular(path) and not getattr(path,'is_junction',lambda:False)():
        _fail('请选择本机的实际文件夹。')
    try:out=path.resolve(strict=True)
    except (OSError,RuntimeError):_fail('目录目标暂时无法读取，请核对路径。')
    if out==out.parent or not _regular(out) or not _disk(out.anchor) or str(out).startswith(('\\\\','//')):_fail('请选择本机的具体素材文件夹。')
    return out

def _entries(folder):
    with os.scandir(folder)as it:
        for child in it:
            try:
                if child.name.startswith('.') or child.name.casefold()in _HIDDEN or child.is_symlink():continue
                attr=getattr(child.stat(follow_symlinks=False),'st_file_attributes',0)
                if attr & (0x2|0x4|0x400):continue  # hidden, system or reparse point
                yield child
            except OSError:continue

def _rows(lib):
    with lib.db() as db:
        try:return db.execute('SELECT id,root,role,groups_json,modified,skipped FROM local_stock_dirs ORDER BY modified DESC,id').fetchall()
        except sqlite3.OperationalError as e:
            if 'no such table' not in str(e):raise
            return []

def _summary(ident,root,role,group,modified,skipped):
    counts={k:len(v) for k,v in group.items() if v}
    return dict(id=ident,path=str(root),role=role,counts=counts,count=sum(counts.values()),updated=modified,skipped=skipped)

def folders(lib):
    return [_summary(i,path,role,json.loads(groups),stamp,skipped) for i,path,role,groups,stamp,skipped in _rows(lib)]

def entries(lib,roles=None):
    """Legacy manual and Agent directories share a de-duplicated file list."""
    with lib.db() as db:
        rows=list(db.execute('SELECT role,root,files FROM film_resources'))
    sources=[(k,root,json.loads(names))for k,root,names in rows if roles is None or k in roles]
    for _,root,_,groups,_,_ in _rows(lib):
        sources.extend((k,root,names)for k,names in json.loads(groups).items() if roles is None or k in roles)
    seen=set()
    for role,base,files in sources:
        folder=Path(base)
        if not folder.is_absolute()or folder.parent==folder or not folder.is_dir() or not _regular(folder):continue
        folder=folder.resolve()
        for rel in files:
            if not isinstance(rel,str)or Path(rel).is_absolute()or '..' in Path(rel).parts:continue
            source=folder/rel
            key=(role,os.path.normcase(str(source)))
            if key in seen:continue
            seen.add(key)
            yield role,folder,rel

def local_file(folder,relative):
    """Do not follow a link substituted for a file or directory after indexing."""
    p=folder/relative
    try:
        if not p.is_file() or not _regular(p)or p.resolve()!=p or not p.is_relative_to(folder):return None
        return p
    except (OSError,RuntimeError):return None

def _classify(name,requested,formats):
    ext=Path(name).suffix.casefold()
    if requested!='自动':return requested if ext in formats[requested] else None
    if ext in formats['字体']:return '字体'
    if ext in formats['图片']:
        for part in reversed(Path(name).parts):
            if _MAP.search(part) and ext in formats['地图']:return '地图'
            if (_PERSON.search(part) or re.fullmatch(r'[a-zA-Z]-[\u4e00-\u9fff]{1,8}',part)) and ext in formats['人物']:return '人物'
        return '图片'
    if ext in formats['音效']or ext in formats['配乐']:
        for part in reversed(Path(name).parts):
            if _FX.search(part) and ext in formats['音效']:return '音效'
            if _BGM.search(part):return '配乐'
        return '配乐'
    return None

def scan(folder,role,formats):
    if role!='自动' and role not in formats:_fail('请选择有效的素材分类。')
    waiting=[folder];groups={};skipped=0;movies=0;docs=0
    while waiting:
        path=waiting.pop()
        try:
            for obj in _entries(path):
                if _EXCLUDE.search(obj.name):continue
                try:
                    if obj.is_dir(follow_symlinks=False):waiting.append(Path(obj.path));continue
                    if not obj.is_file(follow_symlinks=False):continue
                    item=Path(obj.path)
                    rel=item.relative_to(folder)
                    tag=_classify(str(Path(folder.name)/rel),role,formats)
                    if not tag or not obj.stat(follow_symlinks=False).st_size:
                        skipped+=1;movies+=item.suffix.lower()in _FILMS;docs+=item.suffix.lower()in _DOCUMENTS
                        continue
                    groups.setdefault(tag,[]).append(str(rel))
                except OSError:skipped+=1
        except OSError:
            if path==folder:_fail('该文件夹暂时无法读取，原登记保持不变。')
            skipped+=1
    if not groups:
        reason='未找到这一类可用素材。' if role!='自动'else'没有找到可用的图片、声音或字体。'
        if movies:reason+='视频请在「我的素材」中导入。'
        if docs:reason+='经验文件请用「经验 → 添加经验」。'
        _fail(reason+'原目录不变。')
    return {key:sorted(names,key=str.casefold)for key,names in groups.items()},skipped

def _preferred(lib,drive,name):
    # A configured library is a more precise starting point than an unrelated disk folder.
    previous=[item['path'] for item in folders(lib)]
    with lib.db() as db:previous.extend(r[0]for r in db.execute('SELECT root FROM film_resources'))
    previous.append(os.getenv('LYF_HERO_ART_DIR') or '')
    for raw in previous:
        if not raw:continue
        known=Path(raw)
        if known.drive.casefold()!=drive.drive.casefold():continue
        for parent in (known,*known.parents):
            if parent.name.casefold()==name and parent.is_dir():yield parent

def _find(lib,base,name,seconds=3.5):
    if not isinstance(name,str)or not name.strip()or len(name)>180 or any(c in name for c in '\\/:*?"<>|')or name in ('.','..'):
        _fail('请说清要添加的文件夹名，或提供完整路径。')
    target=name.strip().casefold()
    if not _disk(base.anchor)or not base.is_dir():_fail('找不到这个本地磁盘，请检查盘符。')
    matches={}
    def accept(candidate):
        try:resolved=_root(str(candidate))
        except (OSError,ValueError):return
        matches.setdefault(_hash(resolved),candidate)
    for p in _preferred(lib,base,target):accept(p)
    deadline=time.monotonic()+seconds;queue=deque([base]);complete=True
    while queue:
        if time.monotonic()>=deadline or len(matches)>=24:
            complete=False;break
        where=queue.popleft()
        try:
            with os.scandir(where) as entries:
                for obj in entries:
                    if obj.name.startswith('.')or obj.name.casefold()in _HIDDEN or not obj.is_dir(follow_symlinks=False):continue
                    if time.monotonic()>=deadline:complete=False;break
                    attr=getattr(obj.stat(follow_symlinks=False),'st_file_attributes',0)
                    if attr&(0x2|0x4):continue
                    if obj.name.casefold()==target:
                        accept(Path(obj.path))
                        if len(matches)>=24:complete=False;break
                    elif not (attr & 0x400 or obj.is_symlink()):queue.append(Path(obj.path))
        except OSError:continue
    return list(matches.values()),complete

def _save(lib,folder,role,formats,expected=None):
    key=_hash(folder)
    before=next((r for r in _rows(lib) if r[0]==key),None)
    if before and role=='自动':role=before[2]
    if expected is not None and (not before or expected!=before[4]):_fail('目录状态已经改变，请刷新后重试。')
    groups,skipped=scan(folder,role,formats)
    stamp=time.time_ns()//1000
    with lib.db() as db:
        db.execute(_TABLE)
        db.execute('BEGIN IMMEDIATE')
        old=db.execute('SELECT modified FROM local_stock_dirs WHERE id=?',(key,)).fetchone()
        if (old[0] if old else None)!=(before[4] if before else None):_fail('此目录刚被更新，请刷新后再试。')
        db.execute('INSERT OR REPLACE INTO local_stock_dirs VALUES (?,?,?,?,?,?)',
                   (key,str(folder),role,json.dumps(groups,ensure_ascii=False),stamp,skipped))
    return dict(state='updated'if before else 'added',item=_summary(key,folder,role,groups,stamp,skipped))

def manage(lib,form,formats):
    op=form.get('op')
    if op=='list':return dict(state='list',items=folders(lib))
    if op=='add':
        if form.get('path'):folder=_root(form['path'])
        else:
            drive=form.get('drive')
            if not isinstance(drive,str)or not re.fullmatch('[a-zA-Z]',drive)or os.name!='nt':
                return dict(state='select',items=[],note='请填写素材文件夹的完整本地路径。')
            found,complete=_find(lib,Path(drive.upper()+':/'),form.get('name'))
            if len(found)!=1 or not complete:
                note=('有同名目录，请选一个。'if len(found)>1 else '请核对找到的目录。'if found else '未找到唯一的文件夹，请填写完整路径。')
                return dict(state='select',items=[str(f)for f in found],note=note)
            folder=_root(str(found[0]))
        with _LOCK:return _save(lib,folder,form.get('role','自动'),formats)
    if op not in ('refresh','unlink'):_fail('不支持的素材目录操作。')
    key=form.get('id')
    with _LOCK:
        current=next((r for r in _rows(lib)if r[0]==key),None)
        if not current or current[4]!=form.get('updated'):_fail('目录已变更，请刷新后重试。')
        if op=='refresh':return _save(lib,_root(current[1]),current[2],formats,current[4])
        with lib.db() as db:
            cur=db.execute('DELETE FROM local_stock_dirs WHERE id=? AND modified=?',(key,current[4]))
            if cur.rowcount!=1:_fail('目录已变更，请刷新后重试。')
        return dict(state='unlinked')

def mentioned_people(lib,text,mention):
    # Recognize e.g. D-大乔/皮肤.png, 大乔/立绘.png and 大乔-海报.webp, not just absolute filenames.
    candidates={}
    for role,folder,rel in entries(lib,{'人物'}):
        f=Path(rel)
        words=[*reversed(f.parts[:-1]),f.stem,folder.name]
        for term in words:
            value=re.sub(r'^[A-Za-z][._ -]+','',term)
            for part in re.split(r'[\s._·()【】（）\-\d]+',value):
                if not part or len(part)>18 or part not in text:continue
                if part in {'人物','图片','头像','角色','角色抠图','英雄抠图','英雄','抠图','立绘','游戏','原图','高清','透明','王者荣耀','示例','壁纸','设定图集','素材'}:continue
                if len(part)==1 and not re.match(r'^[A-Za-z][._ -]',term):continue
                candidates.setdefault(part,[]).append((folder,rel))
    for name in mention(text,candidates):
        pool=[]
        for folder,rel in candidates.get(name,[]):
            path=local_file(folder,rel)
            if path and path not in pool:pool.append(path)
            if len(pool)>=16:break
        if pool:yield name,pool
