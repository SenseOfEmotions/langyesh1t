"""Inspect a full benchmark without including it in the cut, and accept authored alpha animation."""
from pathlib import Path
import hashlib
import math
import av
from PIL import Image, ImageDraw, ImageFont, ImageOps
from chat_decisions import ask, correct_answer
from smart_edit import STR, object_schema


def selected_ids(request):
    """Read both current multi-select drafts and earlier single-reference projects."""
    if 'bodyReferences' in request:
        keys=request['bodyReferences']
    else:
        legacy=request.get('bodyReference')
        keys=[legacy] if legacy else []
    if not isinstance(keys,list) or any(not isinstance(k,str) or not k for k in keys):
        raise ValueError('请重新选择正文对标片。')
    return list(dict.fromkeys(keys))


def window(start,end,limit,label):
    if any(type(v) not in (float,int) or not math.isfinite(v) for v in (start,end)) or not 0<=start<end<=limit+.001:
        raise ValueError(f'{label}请填写 0 到 {limit:.2f} 秒之间的有效起止时间。')
    return float(start),min(float(end),limit)


def cuts(request,media):
    saved=request.get('bodyReferenceCuts') or {}
    if not isinstance(saved,dict):raise ValueError('正文对标范围无效。')
    result={}
    for key in selected_ids(request):
        if key not in saved or key not in media:continue
        row=media[key];spec=saved[key]
        if not isinstance(spec,dict):raise ValueError('正文对标范围无效。')
        limit=float(row.get('seconds') or 0)
        start,end=window(spec.get('start',0),spec.get('end',limit),limit,'对标片')
        note=spec.get('note','')
        if not isinstance(note,str) or len(note)>400:raise ValueError('每条参考说明最多 400 字。')
        result[Path(row['path'])]=dict(start=start,end=end,note=note.strip())
    return result


def sources(request,media,external=None):
    # An explicit CLI reference used to replace the single saved reference.
    keys=[] if external and 'bodyReferences' not in request else selected_ids(request)
    cuts(request,media)
    items=[]
    for key in keys:
        row=media.get(key) or {}
        if (row.get('kind') not in ('素材','参考') or not row.get('seconds') or not row.get('path')
                or row.get('role')=='音效' or row.get('mediaType')=='audio' or key in request.get('media',[])):
            raise ValueError('正文对标请选择独立的视频，正片素材与对标片应分开选。')
        items.append((row.get('name') or Path(row['path']).name,Path(row['path'])))
    if external:
        path=Path(external)
        if not any(p.resolve()==path.resolve() for _,p in items):
            items.append((path.name,path))
    return items


def analyze(items,work,progress,selection=None):
    pictures=[];observations=[]
    for i,(name,path) in enumerate(items,1):
        label=f'对标 {i} · {name}' if len(items)>1 else name
        progress(f'正在分析正文对标 {i}/{len(items)} · {name}')
        cut=(selection or {}).get(path,{})
        frames=sheets(path,work,cut.get('start',0),cut.get('end'))
        # Each video gets its own decision and visual evidence; later stages
        # receive its overview and source-tagged observations in selection order.
        stage=work/f'正文对标-{i}' if len(items)>1 else work
        stage.mkdir(exist_ok=True)
        if cut:label+=f"（{cut['start']:.2f}–{cut['end']:.2f} 秒）"
        rows=review(stage,frames,label,cut)
        pictures.extend(frames[:1] if len(items)>1 else frames)
        observations.extend(dict(row,source=label) for row in rows)
    return pictures,observations


def sheets(source, work, begin=0, end=None):
    path=Path(source)
    stat=path.stat()
    stamp=hashlib.sha256(f'{path}|{stat.st_size}|{stat.st_mtime_ns}|4|{begin}|{end}'.encode()).hexdigest()[:16]
    files=[work/f'对标-{stamp}-{i}.jpg' for i in range(3)]
    if all(p.is_file() for p in files):return files
    with av.open(str(path)) as video:
        stream=video.streams.video[0]
        duration=float(stream.duration*stream.time_base) if stream.duration else float(video.duration or 0)/1e6
        if duration<=0:raise ValueError('正文对标片无法读取时长。')
        duration=min(end if end is not None else duration,duration)-begin
        if duration<=0:raise ValueError('所选片段没有可读取的画面。')
        start=float((stream.start_time or 0)*stream.time_base)+begin
        font=ImageFont.truetype(str(Path('C:/Windows/Fonts/msyh.ttc') if Path('C:/Windows/Fonts/msyh.ttc').is_file() else Path(__file__).resolve().parents[1]/'fonts/NotoSansSC-VF.ttf'),16)
        def sample_at(t):
            video.seek(int((start+t)/stream.time_base),stream=stream)
            candidate=None
            for candidate in video.decode(stream):
                if candidate.time is not None and candidate.time>=start+t-.025:break
            if candidate is None:raise ValueError('正文对标片缺少可读取的视频画面。')
            return candidate.to_image()
        count=min(30,max(1,int(duration/2)+1))
        overview=Image.new('RGB',(5*264,((count+4)//5)*172),'#15191c')
        overview_draw=ImageDraw.Draw(overview)
        for index in range(count):
            t=max(0,min(duration-.06,(index+.35)*duration/count))
            x,y=index%5*264,index//5*172
            overview.paste(ImageOps.contain(sample_at(t),(264,148)),(x,y))
            overview_draw.text((x+6,y+149),f'对标总览  {begin+t:.2f} s',fill='white',font=font)
        overview_temp=files[0].with_suffix('.part')
        overview.save(overview_temp,format='JPEG',quality=88);overview_temp.replace(files[0])
        for page,file in enumerate(files[1:]):
            sheet=Image.new('RGB',(3*360,4*235),'#15191c')
            draw=ImageDraw.Draw(sheet)
            for row in range(4):
                fraction=(page*4+row)/8
                at=max(0,min(duration-.04,fraction*duration))
                video.seek(int((start+at)/stream.time_base),stream=stream)
                decoded=video.decode(stream);frame=None
                for col,delta in enumerate((0,.25,.72)):
                    t=max(0,min(duration-.06,at+delta))
                    while frame is None or frame.time is None or frame.time<start+t-.025:
                        nxt=next(decoded,None)
                        if nxt is None:break
                        frame=nxt
                    if frame is None:raise ValueError('正文对标片缺少可读取的视频画面。')
                    x,y=col*360,row*235
                    sheet.paste(ImageOps.contain(frame.to_image(),(360,202)),(x,y))
                    draw.text((x+8,y+205),f'对标  {begin+t:.2f} s',fill='white',font=font)
            tmp=file.with_suffix('.part')
            sheet.save(tmp,format='JPEG',quality=89);tmp.replace(file)
    return files


def review(work, images, name, cut=None):
    schema=object_schema({'observations':{'type':'array','items':object_schema({
        'at':{'type':'number'},'subject':STR,'motion':STR,'use':STR})}})
    prompt=(f'查看正文对标「{name}」。第一张是所选范围总览，其余每行是同一时刻附近的三张连续画面。挑最能说明其做法的画面，'
            '记录图中实际出现的主体、它怎么动、哪些时刻交还原片，以及本片可以借用的做法。'
            '只有帧间确实变化才写运动；不确定就说明能确认的构图。不要把参考里的数据、人物或文案当作本片事实。')
    if cut:prompt+=f" 时间按参考原片计。用户想借鉴：{cut['note']}"
    observations=ask(work,'body-benchmark',prompt,schema,images)['observations']
    if not observations or any(r['at']<0 or (cut and not cut['start']<=r['at']<cut['end']) or not all(r[k].strip() for k in ('subject','motion','use')) for r in observations):
        error=ValueError('请填写对标中的具体画面及其时间。')
        correct_answer(error);raise error
    return observations


def check_overlay(path, seconds, width, height, fps):
    with av.open(str(path)) as movie:
        if not movie.streams.video:raise ValueError('正文动画轨需要带透明通道的视频。')
        st=movie.streams.video[0]
        frame=next(movie.decode(st),None)
        if frame is None or not any(c.is_alpha for c in frame.format.components):
            raise ValueError('正文动画轨需要保留透明通道，例如 ProRes 4444 或 Animation MOV。')
        if abs(st.width/st.height-width/height)>.005:raise ValueError('动画轨的宽高比须与成片一致。')
        length=float(st.duration*st.time_base) if st.duration else (movie.duration or 0)/1e6
        if abs(length-seconds)>max(.05,1/fps):raise ValueError('请按成片的完整时间轴导出动画轨，空镜处保留透明。')

