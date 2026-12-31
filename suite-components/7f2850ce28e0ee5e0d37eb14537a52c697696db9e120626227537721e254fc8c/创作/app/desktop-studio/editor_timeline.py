"""Read the editor's persisted scene after its own save queue drains.
The picker exposes opaque, revision-specific choices, never user-provided paths.
A plain source is read as-is. Only an explicitly requested edit is composed.
"""
from collections import OrderedDict
from pathlib import Path
import copy
import hashlib
import hmac
import json
import math
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time

import editor_media as files

_access=threading.RLock()
_render=threading.Lock()
_tokens=OrderedDict()
_MAX=30000
_VIDEO=re.compile('V[1-9][0-9]*')
_AUDIO=re.compile('A[1-9][0-9]*')

def stamp(p):
    if p is None or not files.regular(p) or not files.regular(p.parent):return None
    try:
        q=p.stat()
        if q.st_size>0 and p.is_file():return (q.st_size,q.st_mtime_ns)
    except OSError:pass

def token(*args):
    packed=json.dumps(args,ensure_ascii=False,separators=(',',':')).encode('utf8')
    return hmac.new(files._SECRET,packed,'sha256').hexdigest()

def remember(ident,entry):
    with _access:
        _tokens[ident]=entry
        _tokens.move_to_end(ident)
        while len(_tokens)>_MAX:_tokens.popitem(last=False)

def verify(entry):
    if any(stamp(p)!=s for p,s in entry['watches']):
        raise ValueError('剪辑台内容刚有变动，请刷新列表后重新选择。')
    if not entry['available']:
        raise ValueError('这个片段的原素材不在本机，请先在剪辑台重连素材。')

def lookup(uid):
    if not isinstance(uid,str) or not re.fullmatch('[a-f0-9]{64}',uid):return None
    with _access:entry=_tokens.get(uid)
    if not entry:return None
    verify(entry)
    if entry.get('path') is None:
        raise ValueError('请先读取所选时间线或片段。')
    return entry['path'],entry['row']

def num(x):
    return isinstance(x,(int,float)) and math.isfinite(x) and x>=0

def clean(title):
    return re.sub(r'[\x00-\x1f\\/:*?"<>|]+',' ',str(title)).strip('. ')[:98]or'未命名工程'

def browse():
    location=os.environ.get('LANGYE_SUITE_DATA','')
    if not Path(location).is_absolute():return []
    root=Path(location).parent
    home=root/'我的剪辑任务'/'剪辑工程'
    cache=root/'本地素材缓存'
    if not files.regular(home.parent) or not files.regular(home):return []
    items=[]
    active=home/'当前草稿.json'
    current=files.config(active)
    for folder in files.entries(home):
        if not files._ID.fullmatch(folder.name) or not files.regular(folder) or not folder.is_dir():continue
        pid=folder.name
        prefs=folder/'工程设置.json'
        setup=files.config(prefs)
        work=files.project_directory(folder,setup)
        if not work or not files.regular(work) or not work.is_dir():continue
        src=work/'草稿.json'
        if not src.exists()and current.get('project')==pid:src=active
        version=stamp(src)
        if not version:continue
        draft=files.config(src)
        if version!=stamp(src)or draft.get('project',pid)!=pid:continue
        media=draft.get('media',[]);clips=draft.get('clips',[])
        if not isinstance(media,list) or not isinstance(clips,list) or not all(isinstance(m,dict)for m in media):continue
        group=clean(draft.get('title')or setup.get('title')or'未命名工程')
        revision=token('scene',pid,str(work),version)
        sources={};originals={}
        watches=((src,version),(prefs,stamp(prefs)))
        def put(cat,name,kind,duration,keys,ref='',path=None,**extra):
            watch=watches+tuple((sources[k],stamp(sources[k])) for k in sorted(keys) if k in sources)
            ok=bool(keys)and all(k in sources and stamp(sources[k]) for k in keys)
            # A project may be edited again after this list is open. Bind each entry to that revision.
            uid=token(revision,cat,ref,[(str(a),s)for a,s in watch])
            row=dict(id=uid,name=name,project=pid,group=group,type=kind,category=cat,
                     duration=round(duration,6),modified=version[1]//1000000,available=ok,
                     direct=bool(path),size=stamp(path)[0] if stamp(path) else 0,**extra)
            remember(uid,dict(row=row,watches=watch,available=ok,path=path,src=src,
                refs={k:sources[k]for k in keys if k in sources},clip=ref if cat=='clip'else None))
            items.append(row)
            return row
        for m in media:
            if not isinstance(m,dict):continue
            key=m.get('key')
            if not isinstance(key,str) or not files._KEY.fullmatch(key) or key in sources:continue
            suffix=Path(key).suffix.lower()
            if suffix not in files.TYPES:continue
            path=cache/key
            if not stamp(path):path=work/'素材'/key
            sources[key]=path
            name=clean(m.get('name')or m.get('title')or key[:12])
            if not name.lower().endswith(suffix):name+=suffix
            duration=m.get('duration',0)
            originals[key]=put('source',name,files.TYPES[suffix],duration if num(duration)else 0,
                {key},key,path,asset=key)
        usable=[];end=0
        for i,c in enumerate(clips):
            if not isinstance(c,dict)or not isinstance(c.get('key'),str)or not isinstance(c.get('lane'),str):continue
            k=c['key'];lane=c['lane']
            if not (_VIDEO.fullmatch(lane)or _AUDIO.fullmatch(lane)):continue
            if not all(num(c.get(v))for v in ('in','out','at'))or c['out']<=c['in']:continue
            length=c['out']-c['in'];start=c['at'];end=max(end,start+length)
            row=originals.get(k,{})
            usable.append(c)
            if not row:continue
            sound=bool(_AUDIO.fullmatch(lane))or row['type']=='audio'
            kind='audio'if sound else 'video'
            name=clean(Path(row['name']).stem)+' · '+lane+' '+str(round(start,3))+'–'+str(round(start+length,3))+' 秒'
            put('clip',name,kind,length,{k},i,clipId=str(c.get('id','')),lane=lane,at=start,
                start=c['in'],end=c['out'],sourceId=row['id'],sourceType=row['type'])
        if not usable or len(usable)!=len(clips):continue
        for mark in (draft.get('captions') if isinstance(draft.get('captions'),list) else []):
            if isinstance(mark,dict)and num(mark.get('end')):end=max(end,mark['end'])
        video=any(_VIDEO.fullmatch(c['lane'])for c in usable)
        if not video:continue
        used={c['key']for c in usable}
        first=next((c for c in usable if _VIDEO.fullmatch(c['lane'])),{})
        put('timeline',group+' · 完整时间线','video',end,used,'all',count=len(usable),
            sourceId=originals.get(first.get('key'),{}).get('id',''),at=0)
    return items

def render(entry,directory,cache):
    # All input files are known editor assets. No client-provided scene or filesystem name is accepted.
    draft=files.config(entry['src'])
    verify(entry)
    if draft.get('project')!=entry['row']['project']:raise ValueError('工程已更换，请刷新。')
    index=entry['clip']
    if index is not None:
        c=copy.deepcopy(draft['clips'][index]);c['at']=0
        if entry['row']['type']=='audio':
            import library
            dest=directory/'film.wav'
            library.ff(['-i',entry['refs'][c['key']],'-ss',str(c['in']),'-t',str(c['out']-c['in']),
                        '-map','0:a:0','-vn','-af','volume='+str(float(c.get('gain',1))),'-c:a','pcm_s16le',dest])
            return dest
        for k in ('transition','transitionIn','transitionOut'):c.pop(k,None)
        c['lane']='V1'
        draft.update(clips=[c],captions=[],trackSwitches={},timelineMarkers=[])
    draft['media']=[m for m in draft['media']if m.get('key')in entry['refs']]
    # Never pass instructions, chat history or task records into the renderer.
    draft={k:v for k,v in draft.items()if k in ('project','title','format','media','clips','captions','canvasRatio','trackSwitches','videoTracks','audioTracks','canvasPixels','fps')}
    draft['exportEnd']='timeline'
    editor=Path(__file__).resolve().parents[4]/'程序'
    node=editor/'runtime/node.exe'
    if not node.is_file()or not (editor/'creator-timeline.mjs').is_file():
        raise ValueError('请从联合工作台打开此功能。')
    # If a portable project stores some originals in its own folder, stage only its used media.
    if any(p.parent!=cache for p in entry['refs'].values()):
        cache=directory/'素材';cache.mkdir()
        for key,path in entry['refs'].items():
            try:os.link(path,cache/key)
            except OSError:shutil.copyfile(path,cache/key)
    (directory/'scene.json').write_text(json.dumps(draft,ensure_ascii=False),'utf8')
    flags=getattr(subprocess,'CREATE_NO_WINDOW',0)
    for helper,args in [('creator-timeline.mjs',[directory]),('track-render.cjs',[directory,cache])]:
        result=subprocess.run([str(node),str(editor/helper),*map(str,args)],cwd=editor,stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,creationflags=flags)
        if result.returncode:
            msg=result.stderr.decode('utf8','replace')
            detail=next((line.split('Error: ',1)[1].strip()for line in msg.splitlines() if 'Error: ' in line),'')
            # Return helpful validation messages only, never paths or raw stacks.
            if re.fullmatch(r'[\u4e00-\u9fff0-9，。 、]{2,94}',detail):raise ValueError(detail)
            raise ValueError('无法读取剪辑画面，请检查素材是否完整，或改选工程原素材。')
    return directory/'film.mp4'

def _original(entry):
    row=entry['row']
    if row['type']!='video' or len(entry['refs'])!=1:return None
    source=next(iter(entry['refs'].values()))
    if source.suffix.lower()!='.mp4':return None
    scene=files.config(entry['src'])
    if scene.get('canvasRatio')not in ('auto',None,''):return None
    if entry['clip']is None and (scene.get('captions')or scene.get('trackSwitches')):return None
    media=next((m for m in scene.get('media',[])if m.get('key')==next(iter(entry['refs']))),None)
    if not media or not num(media.get('duration')):return None
    clips=scene.get('clips',[])
    if entry['clip'] is not None:clips=[clips[entry['clip']]]
    t=0
    for c in clips:
        if c.get('lane')!='V1' or c.get('gain')!=1 or c.get('visual')or c.get('captions')or any(c.get(k)for k in ('transition','transitionIn','transitionOut','noAudio','hideVideo')):return None
        if abs(c['in']-t)>.00001 or (entry['clip']is None and abs(c['at']-t)>.00001):return None
        t=c['out']
    return source if abs(t-media['duration'])<.00001 else None

def prepare(uid):
    if not isinstance(uid,str):raise ValueError('请选择工程内容。')
    with _access:entry=_tokens.get(uid)
    if not entry:return files.lookup(uid)[1]
    verify(entry)
    if entry.get('path') is not None:return entry['row']
    with _render:
        verify(entry)
        row=entry['row']
        source=_original(entry)
        watch=entry['watches']
        if not source:
            suite=Path(os.environ['LANGYE_SUITE_DATA'])
            parent=suite/'工作缓存'/'剪辑直取'
            if not files.regular(parent.parent)or not files.regular(parent):raise ValueError('请检查剪辑缓存文件夹。')
            parent.mkdir(parents=True,exist_ok=True)
            ext='.wav'if row['type']=='audio'else'.mp4'
            digest=hashlib.sha256(json.dumps(['editor-read-2',str(entry['src']),entry['clip'],[(str(p),s)for p,s in watch]],ensure_ascii=False).encode()).hexdigest()
            source=parent/(digest+ext)
            if not files.regular(source):raise ValueError('请检查剪辑缓存。')
            if not stamp(source):
                for old in files.entries(parent):
                    if re.fullmatch('[a-f0-9]{64}\\.(mp4|wav)',old.name) and files.regular(old):
                        try:
                            if time.time()-old.stat().st_mtime>86400:old.unlink()
                        except OSError:pass
                with tempfile.TemporaryDirectory(dir=parent,prefix='取用-')as temp:
                    output=render(entry,Path(temp),suite.parent/'本地素材缓存')
                    verify(entry)
                    if not stamp(output):raise ValueError('没有取得剪辑画面，请刷新工程。')
                    os.replace(output,source)
            watch+=((source,stamp(source)),)
        verify(entry)
        identity=token('ready',uid,str(source),stamp(source))
        info={**row,'id':identity,'name':row['name']+source.suffix,'size':stamp(source)[0],'direct':True}
        remember(identity,{**entry,'path':source,'watches':watch,'row':info})
        return info
