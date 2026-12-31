"""Import only a selected finished editor movie; keep its cover and edits in creator storage."""
import hashlib
import json
import math
from pathlib import Path
import re
import shutil
import tempfile
import threading
import time

import av
import editor_media
import library
import film_cover

_lock=threading.Lock()


def check(cond,message):
    if not cond:raise ValueError(message)


def direction(text):
    check(isinstance(text,str) and len(text)<=1500,'请将封面要求控制在 1500 字以内。')
    return text.strip()


def frame_time(movie,seconds,step=0):
    """Index from source timestamps so the displayed frame also works for variable frame rate video."""
    check(type(seconds) in (int,float) and math.isfinite(seconds) and seconds>=0,'请先选择一张有效画面。')
    check(type(step) is int and step in (-1,0,1),'请选择上一帧或下一帧。')
    with av.open(str(movie)) as film:
        stream=film.streams.video[0]
        origin=float((stream.start_time or 0)*stream.time_base)
        duration=float(stream.duration*stream.time_base) if stream.duration else (film.duration or 0)/1e6
        check(seconds<=duration+.05,'选中的时间超出成片范围。')
        seek=max(seconds-(1 if step<0 else 0),0)
        film.seek(max(0,int((seek+origin)/float(stream.time_base))),stream=stream,backward=True)
        earlier=here=None
        for frame in film.decode(stream):
            if frame.time is None:continue
            stamp=max(0,float(frame.time)-origin)
            if stamp>seconds+.0001:
                if step>0 or here is None:return round(stamp,6)
                break
            earlier,here=here,stamp
        check(here is not None,'无法定位所选画面，请换一个位置。')
        return round(earlier if step<0 and earlier is not None else here,6)


def identity(path):
    stat=path.stat()
    raw=f'cover-editor-v1\0{path.resolve()}\0{stat.st_size}\0{stat.st_mtime_ns}'
    return hashlib.sha256(raw.encode('utf8')).hexdigest()[:32]


def card(key,request,result,created):
    return dict(id=key,name=request['name'],created=created,result=result,coverWorkspace='剪辑台',
                workspace='studio',status='已完成')


def list_sources():
    data=library.DATA
    known={}
    with library.db() as conn:
        for row in conn.execute("""SELECT id,req,result,created FROM jobs
            WHERE json_extract(req,'$.coverOrigin')='editor' AND status='已完成'
            AND coalesce(json_extract(req,'$.shelved'),0)=0 ORDER BY created DESC"""):
            key=row['id']
            if re.fullmatch('[a-f0-9]{32}',key) and (data/'exports'/(key+'.mp4')).is_file():
                known[key]=card(key,json.loads(row['req']),json.loads(row['result']),row['created'])
    for uid,(file,row) in editor_media.catalogue().items():
        if row['category']!='film' or row['type']!='video':continue
        try:key=identity(file)
        except OSError:continue
        if key not in known:
            known[key]=dict(id=key,editorId=uid,name=Path(row['name']).stem,group=row.get('group',''),
                bytes=row['size'],coverWorkspace='剪辑台',created=row['modified']/1000)
    return list(known.values())


def import_source(uid, *, from_project=False):
    path,row=editor_media.lookup(uid)
    check(row['type']=='video' and (row['category']=='film' or from_project and row['category'] in ('timeline','clip','source','shelf')),'请选择可用的剪辑台视频。')
    key=identity(path)
    out=library.DATA/'exports'
    dest=out/(key+'.mp4')
    with _lock:
        with library.db() as conn:
            prior=conn.execute('SELECT * FROM jobs WHERE id=?',(key,)).fetchone()
        if prior:
            request=json.loads(prior['req'])
            check(request.get('coverOrigin')=='editor' and not request.get('shelved') and dest.is_file(),
                  '封面源已变化，请重新选择剪辑台成片。')
            return card(key,request,json.loads(prior['result']),prior['created'])
        check(not dest.exists(),'同名作品已存在，原文件保留。')
        out.mkdir(exist_ok=True,parents=True)
        check(shutil.disk_usage(out).free>row['size']+10*1024*1024,'创作台空间不足，无法导入这条成片。')
        with tempfile.TemporaryDirectory(dir=out) as temp:
            snap=Path(temp)/'source.mp4'
            with av.open(str(path)) as source:
                check(len(source.streams.video)>0,'成片没有视频轨道。')
                copy=path.suffix.lower()=='.mp4' and source.streams.video[0].codec_context.name=='h264'
            if copy:
                shutil.copyfile(path,snap)
                check(snap.stat().st_size==row['size'],'成片拷贝不完整，请重新选择。')
            else:
                library.ff(['-i',path,'-map','0:v:0','-map','0:a:0?','-vf','pad=ceil(iw/2)*2:ceil(ih/2)*2',
                            '-c:v','libx264','-crf','16','-preset','veryfast','-pix_fmt','yuv420p',
                            '-c:a','aac','-movflags','+faststart',snap])
            check(identity(path)==key,'成片已变动，请重新选择。')
            with av.open(str(snap)) as film:
                check(len(film.streams.video)>0,'成片没有视频轨道。')
                track=film.streams.video[0]
                duration=float(track.duration*track.time_base) if track.duration else (film.duration or 0)/1e6
                check(duration>0 and next(film.decode(track),None) is not None,'无法读取成片，请重新导出。')
            created=time.time()
            # Source records do not appear as newly rendered works or duplicate AE sources.
            request=dict(name=Path(row['name']).stem,workspace='studio',coverOrigin='editor',
                         chatAction='cover',seconds=duration,media=[],chapters=[],script='')
            result=dict(seconds=duration,chapters=[])
            (library.DATA/'jobs'/key).mkdir(parents=True,exist_ok=True)
            snap.rename(dest)
            try:
                with library.db() as conn:
                    conn.execute('INSERT INTO jobs VALUES(?,?,?,?,?,?)',(key,created,json.dumps(request,ensure_ascii=False),
                                 '已完成','已从剪辑台导入封面源',json.dumps(result,ensure_ascii=False)))
            except Exception:
                dest.unlink(missing_ok=True);raise
        return card(key,request,result,created)


def handle(form):
    action=form.get('action')
    if action=='list':return list_sources()
    if action=='project-source':return import_source(form.get('editorId'),from_project=True)
    if action=='import':return import_source(form.get('editorId'))
    if action=='project':
        import code_cover
        return code_cover.project(form)
    if action=='reveal-project':
        import code_cover
        return code_cover.reveal(form.get('workId'),form.get('version'),form.get('exports') is True)
    if action=='step':
        _,_,movie=film_cover.finished(form.get('workId'))
        return dict(at=frame_time(movie,form.get('at'),form.get('step')))
    raise ValueError('未知封面操作。')
