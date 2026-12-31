"""Render a fixed-timeline edit and verify every frame outside its permitted intervals."""
from contextlib import ExitStack
from fractions import Fraction
import hashlib
from itertools import zip_longest
from pathlib import Path

import av
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps

import library as lib


class FrameReader:
    def __init__(self, movie, stack):
        self.container=stack.enter_context(av.open(str(movie)))
        self.v=self.container.streams.video[0]
        self.origin=self.v.start_time or 0
        self.frames=None
        self.frame=None
        self.last=-1

    def image(self, at):
        t=self.origin+round(at/float(self.v.time_base))
        if self.frames is None or at<self.last or at-self.last>1:
            self.container.seek(t,stream=self.v)
            self.frames=self.container.decode(self.v)
            self.frame=None
        while self.frame is None or self.frame.pts<t:
            f=next(self.frames,None)
            if f is None:
                if self.frame is None or (t-self.frame.pts)*float(self.v.time_base)>.07:
                    raise ValueError('原素材在选定区间内缺帧。')
                break
            if f.pts is not None:self.frame=f
        self.last=at
        return self.frame.to_image()


def label(im,box,text):
    x,y,r,b=box;w,h=r-x,b-y
    font_path=next((p for p in (Path('C:/Windows/Fonts/msyhbd.ttc'),
                    Path(__file__).resolve().parents[1]/'fonts/NotoSansSC-VF.ttf') if p.is_file()),'DejaVuSans.ttf')
    draw=ImageDraw.Draw(im)
    size=max(10,int(h*.70))
    font=ImageFont.truetype(str(font_path),size)
    bounds=draw.textbbox((0,0),text,font=font)
    size=int(size*min(1,(w-6)/max(1,bounds[2]-bounds[0]),(h-4)/max(1,bounds[3]-bounds[1])))
    if size<10:raise ValueError('文字框不足以显示需要的标签。')
    font=ImageFont.truetype(str(font_path),size)
    draw.rounded_rectangle(box,radius=min(10,h//7),fill=(20,24,29))
    draw.text(((x+r)//2,(y+b)//2),text,fill='white',font=font,anchor='mm')


def render(source,dest,edits,progress):
    video=dest.with_name('画面.part.mp4')
    tmp=dest.with_suffix('.part.mp4')
    try:
        with ExitStack() as stack:
            inp=stack.enter_context(av.open(str(source)))
            v=inp.streams.video[0];ctx=v.codec_context
            if len(inp.streams.video)!=1 or ctx.format.name not in ('yuv420p','yuv422p','yuv444p'):
                raise ValueError('该视频格式尚不能验证无损局部修改，保留当前版本。')
            out=stack.enter_context(av.open(str(video),'w'))
            enc=out.add_stream('libx264',rate=v.average_rate or 24)
            enc.width,enc.height,enc.pix_fmt=v.width,v.height,ctx.format.name
            enc.codec_context.time_base=v.time_base;enc.time_base=v.time_base
            if v.sample_aspect_ratio:enc.codec_context.sample_aspect_ratio=v.sample_aspect_ratio
            for prop in ('color_primaries','colorspace','color_range','color_trc'):
                setattr(enc.codec_context,prop,getattr(ctx,prop))
            enc.options={'qp':'0','preset':'veryfast','bf':'0','threads':'4'}
            readers={};holds={};origin=v.start_time or 0
            for n,frame in enumerate(inp.decode(v)):
                if frame.pts is None:raise ValueError('画面缺少时间戳。')
                at=float((frame.pts-origin)*v.time_base)
                if n%240==0:progress(f'局部渲染 · {at:.1f} 秒')
                selected=[e for e in edits if e['start']<=at<e['end']]
                if selected:
                    im=frame.to_image()
                    for e in selected:
                        x,y,r,b=e['box']
                        box=(round(x*v.width),round(y*v.height),round(r*v.width),round(b*v.height))
                        if box[2]<=box[0] or box[3]<=box[1]:raise ValueError('局部区域小于一像素。')
                        if e['op']=='重排文字':
                            label(im,box,e['text'])
                        else:
                            path=e.get('file',str(source))
                            if path not in readers:readers[path]=FrameReader(path,stack)
                            if e['op']=='局部定格':
                                hkey=(path,e['sourceAt'])
                                if hkey not in holds:holds[hkey]=readers[path].image(e['sourceAt'])
                                donor=holds[hkey]
                            else:donor=readers[path].image(e['sourceAt']+at-e['start'])
                            im.paste(ImageOps.fit(donor,im.size).crop(box),box[:2])
                    updated=av.VideoFrame.from_image(im).reformat(format=ctx.format.name)
                    updated.pts=frame.pts;updated.time_base=v.time_base
                else:updated=frame
                updated.pict_type=0
                for packet in enc.encode(updated):out.mux(packet)
            for packet in enc.encode():out.mux(packet)
        lib.ff(['-copyts','-i',str(video),'-i',str(source),'-map','0:v:0','-map','1:a?','-map','1:s?','-map','1:d?',
                '-map_metadata','1','-c','copy','-avoid_negative_ts','disabled','-movflags','+faststart',str(tmp)])
        check=verify_media(source,tmp,edits,progress)
        tmp.replace(dest)
        return check
    finally:
        video.unlink(missing_ok=True);tmp.unlink(missing_ok=True)


def audio_signature(path):
    with av.open(str(path)) as c:
        streams=list(c.streams.audio)
        results={s.index:hashlib.sha256() for s in streams}
        for pkt in c.demux(streams) if streams else ():
            if not pkt.size:continue
            h=results[pkt.stream.index]
            timing=[str(t*pkt.time_base) if t is not None else '' for t in (pkt.pts,pkt.dts,pkt.duration)]
            h.update(('|'.join(timing)+f'|{pkt.size}|').encode());h.update(bytes(pkt))
        return [(s.codec_context.name,s.codec_context.sample_rate,s.codec_context.layout.name,
                 s.codec_context.extradata,results[s.index].digest()) for s in streams]


def verify_media(source,output,edits,progress):
    """Reject any change of timestamps, displayed protected pixels or original audio packets."""
    protected=changed=0
    with av.open(str(source)) as a,av.open(str(output)) as b:
        v,w=a.streams.video[0],b.streams.video[0]
        def signature(s):
            ctx=s.codec_context
            return (s.width,s.height,ctx.format.name,s.sample_aspect_ratio or Fraction(1),
                    ctx.color_primaries,ctx.color_trc,ctx.colorspace,ctx.color_range)
        if signature(v)!=signature(w):raise ValueError('画幅或色彩标记发生变化。')
        if v.duration and w.duration and abs(v.duration*v.time_base-w.duration*w.time_base)>max(v.time_base,w.time_base):
            raise ValueError('导出时长发生变化。')
        for i,(f,g) in enumerate(zip_longest(a.decode(v),b.decode(w))):
            if f is None or g is None or f.pts*f.time_base!=g.pts*g.time_base or f.rotation!=g.rotation:
                raise ValueError('帧数、方向或时间轴发生变化。')
            t=float((f.pts-(v.start_time or 0))*f.time_base)
            if i%240==0:progress(f'逐帧核对保护区 · {t:.1f} 秒')
            same=np.array_equal(f.to_ndarray(),g.to_ndarray())
            if any(e['start']<=t<e['end'] for e in edits):
                changed+=int(not same)
            else:
                if not same:raise ValueError(f'保护区 {t:.3f} 秒的画面发生变化。')
                protected+=1
    if audio_signature(source)!=audio_signature(output):raise ValueError('原音轨的数据或时间轴发生变化。')
    return dict(protectedFrames=protected,changedFrames=changed,audioUnchanged=True)
