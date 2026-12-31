"""Immutable local editing notes and bundles shared by Creator and editor pages."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import tempfile
from threading import Lock

import library

LIMIT = 512 * 1024 * 1024
HEADER = 512 * 1024
_lock = Lock()


def component(value):
    if not isinstance(value, str) or not value or len(value)>180 or value.endswith((' ','.')):
        raise ValueError('文件名为空、过长或包含不支持的字符。')
    if re.search(r'[\x00-\x1f/\\:*?"<>|]',value) or re.match(r'^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)',value,re.I):
        raise ValueError('请检查文件夹内的文件名。')
    return value


def record(folder):
    if not re.fullmatch('[0-9a-f]{32}', folder.name) or folder.is_symlink():
        raise ValueError('经验编号无效。')
    meta=json.loads((folder/'信息.json').read_text('utf8'))
    return dict(id=folder.name,name=meta['name'],text=meta['text'],count=meta['count'],
                path=str(folder/'使用说明.md'),files=meta['files'])


def catalogue(root):
    items=[]
    for p in root.iterdir():
        if not re.fullmatch('[0-9a-f]{32}',p.name) or (p/'已移出').exists():continue
        try:items.append((p.stat().st_mtime_ns,record(p)))
        except (OSError,KeyError,ValueError):continue
    rows=[v for _,v in sorted(items,key=lambda pair:pair[0],reverse=True)]
    with library.db() as conn:
        for r in conn.execute('SELECT media.info FROM likes JOIN media ON likes.id=media.id ORDER BY likes.rowid DESC'):
            m=json.loads(r[0])
            notes=m.get('preferenceSummary')
            if not notes or m.get('shelved'):continue
            rows.append(dict(id='video-'+m['id'],name=m['name'],text='\n'.join(notes),video=True,
                             count=0,files=[],path=m.get('path','')))
    return rows


def handle(stream,length):
    # One bounded metadata line, then the original file bytes in selection order.
    if not 0<length<=LIMIT+HEADER:raise ValueError('一次最多收录 512 MB。')
    line=stream.readline(min(length,HEADER))
    if not line.endswith(b'\n'):raise ValueError('经验清单不完整或过长。')
    meta=json.loads(line.decode('utf8'))
    if meta.get('action')=='material-folders':
        if meta.get('files') or length!=len(line):raise ValueError('请单独发送目录指令，不需要上传附件。')
        import local_folders, director_index
        return local_folders.manage(library,meta,director_index.ASSETS)
    root=library.DATA/'剪辑经验'
    root.mkdir(parents=True,exist_ok=True)
    if meta['action']=='list':return dict(items=catalogue(root))
    if meta['action']=='remove':
        key=meta.get('id','')
        if not re.fullmatch('[0-9a-f]{32}',key):raise ValueError('请从原偏好卡片管理该视频。')
        src=root/key
        info=record(src)
        # Retain files already referenced by previous prompts.
        with _lock:(src/'已移出').touch()
        return dict(removed=info['id'])
    if meta['action']!='save':raise ValueError('未知经验操作。')
    name=meta.get('name','').strip()
    text=meta.get('text','').strip()
    files=meta.get('files',[])
    if not name or len(name)>80 or '\n' in name or len(text)>60000:raise ValueError('请填写经验名，正文最多 60000 字。')
    if not isinstance(files,list) or len(files)>1000 or (not files and not text):raise ValueError('请填写经验或选择文件，每次最多 1000 个文件。')
    pending=length-len(line)
    if pending>LIMIT:raise ValueError('文件合计超过 512 MB。')
    digest=hashlib.sha256(json.dumps([name,text],ensure_ascii=False).encode('utf8'))
    names=[]
    temp=Path(tempfile.mkdtemp(dir=root,prefix='.writing-'))
    try:
        for f in files:
            size=f['size']
            parts=[component(v) for v in f['name'].split('/')]
            if type(size)!=int or not 0<=size<=pending or len(parts)>32:raise ValueError('经验文件大小或目录层级无效。')
            digest.update(json.dumps([parts,size],ensure_ascii=False).encode('utf8'))
            dest=temp/'附件'/Path(*parts)
            dest.parent.mkdir(parents=True,exist_ok=True)
            with dest.open('xb') as out:
                while size:
                    chunk=stream.read(min(size,1024*1024))
                    if not chunk:raise ValueError('文件传输中断，请重试。')
                    size-=len(chunk);pending-=len(chunk)
                    digest.update(chunk);out.write(chunk)
            names.append('/'.join(parts))
        if pending:raise ValueError('文件长度不匹配。')
        doc='# '+name+'\n\n'+text+'\n'
        if names:doc+='\n## 本地参考附件\n\n'+'\n'.join('- 附件/'+n for n in names)+'\n'
        (temp/'使用说明.md').write_text(doc,encoding='utf8')
        (temp/'信息.json').write_text(json.dumps(dict(name=name,text=text,count=len(names),files=names),ensure_ascii=False),encoding='utf8')
        key=digest.hexdigest()[:32]
        with _lock:
            if (root/key).exists():
                existing=record(root/key)
                if not (root/key/'已移出').exists():return dict(item=existing,duplicate=True)
                (root/key/'已移出').unlink()
            else:os.rename(temp,root/key)
    finally:
        if temp.exists():shutil.rmtree(temp)
    return dict(item=record(root/key))
