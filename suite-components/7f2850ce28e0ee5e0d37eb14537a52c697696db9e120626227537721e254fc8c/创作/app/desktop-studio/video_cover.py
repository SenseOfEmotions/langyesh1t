"""Make a full-resolution cover from a real frame of the finished edit."""
from pathlib import Path
from functools import lru_cache
import io
import math
import os
import tempfile
import time

import av
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps


COVER_SIZES={'4x3':(2400,1800),'3x4':(1800,2400)}
COVER_NAMES={'4x3':'横版 4:3','3x4':'竖版 3:4'}


def cover_path(movie,variant):
    if variant not in COVER_SIZES:raise ValueError('封面画幅需为 4:3 或 3:4。')
    return movie.with_name(movie.stem+'-cover-'+variant+'.jpg')


def read_frame(movie,stream,seconds):
    origin=float((stream.start_time or 0)*stream.time_base)
    movie.seek(max(0,round((origin+seconds)/stream.time_base)),stream=stream,backward=True)
    frame=None
    for f in movie.decode(stream):
        frame=f
        if f.time is not None and f.time-origin>=seconds-.001:break
    if frame is None:raise ValueError('无法读取这个时间点的画面。')
    im=frame.to_image().convert('RGB')
    rotation=getattr(frame,'rotation',0)
    if rotation:im=im.rotate(rotation,expand=True)
    return im,max(0.,(frame.time or origin)-origin)


def quality(im):
    gray=cv2.cvtColor(np.asarray(im.resize((176,100))),cv2.COLOR_RGB2GRAY)
    lit=np.mean((gray>20)&(gray<240))
    return math.log1p(cv2.Laplacian(gray,cv2.CV_32F).var())+2.6*lit+min(1.,gray.std()/48)


def title_on(im,text,position='bottom-left'):
    if not text:return im
    w,h=im.size;pad=round(min(w,h)*.068)
    from stage_assets import font_path
    face=font_path('展示标题')
    width=round((w-2*pad)*(.82 if w>h else 1));size=max(20,round(min(w,h)*(.116 if w>=h else .11)))
    while size>=14:
        font=ImageFont.truetype(str(face),size)
        lines=[]
        from cover_title import wrap_title
        for paragraph in text.splitlines():
            lines.extend(wrap_title(paragraph,font,width))
        if len(lines)<=3:break
        size-=3
    step=round(size*1.17);top_edge=position.startswith('top');right=position.endswith('right')
    text_height=len(lines)*step
    top=pad if top_edge else h-pad-text_height
    # The graduated shadow is confined to the title area, leaving the action above it clear.
    extent=max(1,pad+text_height+round(size*.9))
    dist=np.arange(h) if top_edge else np.arange(h)[::-1]
    ramp=np.clip(1-dist/extent,0,1)**.62
    mask=Image.fromarray(np.uint8(ramp*201)[:,None]).resize((w,h))
    output=Image.composite(Image.new('RGB',(w,h),(12,11,16)),im,mask)
    draw=ImageDraw.Draw(output)
    for i,value in enumerate(lines):
        draw.text((w-pad if right else pad,top+i*step),value,font=font,anchor='rt' if right else 'lt',fill=(253,252,250),
                  stroke_width=max(1,size//55),stroke_fill=(28,26,31))
    return output


def source_frame(movie_path,at=None):
    if movie_path.suffix.lower() in ('.png','.webp','.jpg','.jpeg','.bmp'):
        with Image.open(movie_path) as img:chosen=ImageOps.exif_transpose(img).convert('RGB')
        sec=0.
    else:
        with av.open(str(movie_path)) as movie:
            st=movie.streams.video[0]
            duration=float(st.duration*st.time_base) if st.duration else (movie.duration or 0)/1e6
            last=max(0.,duration-1/float(st.average_rate or 24))
            if at is None:
                best=-float('inf')
                for frac in (.22,.35,.47,.57,.67,.76,.85):
                    frame,actual=read_frame(movie,st,last*frac);score=quality(frame)
                    if score>best:best=score;chosen,sec=frame,actual
            else:
                if type(at) not in (float,int) or not math.isfinite(at) or not 0<=at<=duration+.05:
                    raise ValueError('封面时间点须在成片范围内。')
                chosen,sec=read_frame(movie,st,min(at,last))
    return chosen,sec


def compose_cover(movie_path,title,at=None,size=None):
    if not isinstance(title,str) or len(title)>80:raise ValueError('封面标题最多 80 个字。')
    title=' '.join(title.split())
    chosen,sec=source_frame(movie_path,at)
    if size:chosen=ImageOps.fit(chosen,size,Image.Resampling.LANCZOS)
    cover=title_on(chosen,title)
    return cover,dict(title=title,at=round(sec,4),width=cover.width,height=cover.height,revision=time.time_ns()//1000)


def frame_layout(frame,text,variant,position=None):
    """Compose a sharp source image and a freshly typeset title on each publishing canvas."""
    w,h=COVER_SIZES[variant];landscape=w>h
    position=position or ('bottom-left' if landscape else 'top-left')
    source_ratio=frame.width/frame.height
    if abs(math.log(source_ratio/(w/h)))<.14:
        image=ImageOps.fit(frame,(w,h),Image.Resampling.LANCZOS)
        return title_on(image,text,position)
    # Keep the complete subject in mismatched formats; the soft background inherits the shot's colors.
    soft=ImageOps.fit(frame,(max(2,w//7),max(2,h//7)),Image.Resampling.LANCZOS)
    soft=soft.filter(ImageFilter.GaussianBlur(12)).resize((w,h),Image.Resampling.BICUBIC)
    canvas=Image.blend(soft,Image.new('RGB',(w,h),(12,12,17)),.70)
    if not text:
        photo=ImageOps.contain(frame,(w,h),Image.Resampling.LANCZOS)
        canvas.paste(photo,((w-photo.width)//2,(h-photo.height)//2));return canvas
    right=position.endswith('right');top=position.startswith('top')
    if landscape and source_ratio<1:
        space=round(w*.52);photo_box=(w-space,h)
        photo=ImageOps.contain(frame,photo_box,Image.Resampling.LANCZOS)
        left=0 if right else space
        canvas.paste(photo,(left+(photo_box[0]-photo.width)//2,(h-photo.height)//2))
        tx=w-space if right else 0;region=(tx,0,tx+space,h)
    else:
        space=round(h*(.28 if landscape else .34));photo_box=(w,h-space)
        if not landscape and source_ratio>1.35:
            space=max(space,h-round(w/source_ratio))
            photo_box=(w,h-space)
        photo=ImageOps.contain(frame,photo_box,Image.Resampling.LANCZOS)
        py=space if top else 0
        canvas.paste(photo,((w-photo.width)//2,py+(photo_box[1]-photo.height)//2))
        ty=0 if top else h-space;region=(0,ty,w,ty+space)
    # Size from the whole cover, rather than from the short side of a narrow title strip.
    title_area=canvas.crop(region)
    tw,th=title_area.size;pad=round(min(w,h)*.052);available=(max(1,tw-2*pad),max(1,th-round(pad*.75)))
    from cover_art import text_layer
    ink=dict(text=text,font='display',size=120 if landscape else 150,align='right' if right else 'left',
             direction='horizontal',color='#FAF9F7',outline='#151419',stroke=1,shadow=True)
    layer=text_layer(ink,available,min(w,h)/1000)
    title_area.paste(layer,(pad,(th-available[1])//2),layer);canvas.paste(title_area,region[:2])
    return canvas


def material_pair(path,title,at=None):
    if not isinstance(title,str) or len(title)>80:raise ValueError('封面标题最多 80 个字。')
    frame,sec=source_frame(path,at)
    import code_cover
    return {k:code_cover.still(frame,title,k,sec)[0] for k in COVER_SIZES},sec


def save_jpeg(cover,dest):
    with tempfile.NamedTemporaryFile(dir=dest.parent,suffix='.jpg',delete=False) as tmp:
        name=Path(tmp.name)
    try:
        cover.save(name,'JPEG',quality=95,optimize=True,subsampling=0)
        os.replace(name,dest)
    finally:name.unlink(missing_ok=True)


def generate(movie_path,title,at=None):
    cover,info=compose_cover(movie_path,title,at)
    save_jpeg(cover,movie_path.with_name(movie_path.stem+'-cover.jpg'))
    return info


@lru_cache(maxsize=80)
def thumbnail(path,stamp):
    image,_=compose_cover(path,'')
    image.thumbnail((480,360));buf=io.BytesIO();image.save(buf,'JPEG',quality=82)
    return buf.getvalue()
