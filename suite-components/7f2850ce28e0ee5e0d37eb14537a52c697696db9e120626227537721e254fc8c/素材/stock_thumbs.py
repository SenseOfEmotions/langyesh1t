"""Bounded thumbnails for the local catalogue. Original files stay read-only."""
from pathlib import Path
import os,sys,json,math
from PIL import Image, ImageOps, ImageDraw, ImageFont

def photo():
    with Image.open(src) as im:
        im.draft('RGB',(512,384))
        im.thumbnail((520,400),Image.Resampling.LANCZOS,reducing_gap=2.0)
        return ImageOps.exif_transpose(im).convert('RGBA')
def video():
    import av
    with av.open(src) as source:
        v=source.streams.video[0];d=float(v.duration*v.time_base) if v.duration else (source.duration or 0)/1e6
        if d>1:
            try:source.seek(int(min(1.5,d*.2)*1e6),backward=True)
            except Exception:pass
        fr=next(source.decode(v))
        out=fr.to_image()
        out.thumbnail((520,400),Image.Resampling.LANCZOS)
        return out
def audio():
    import av
    import numpy as np
    parts=[];length=0
    with av.open(src) as s:
        for frame in s.decode(audio=0):
            x=frame.to_ndarray().astype('float32').ravel()[::16]
            parts.append(x);length+=frame.samples
            if length>frame.sample_rate*32:break
    x=np.abs(np.concatenate(parts));den=max(1.e-6,float(np.percentile(x,99.8)))
    im=Image.new('RGB',(480,270),'#1B2D40');pen=ImageDraw.Draw(im)
    for i,chunk in enumerate(np.array_split(x,96)):
        height=max(2,min(82,int(float(chunk.max(initial=0))*83/den)))
        pen.rounded_rectangle([i*5,135-height,i*5+2,135+height],1,fill='#93D6C2')
    return im
def font():
    im=Image.new('RGB',(480,270),'#EBEAE6');pen=ImageDraw.Draw(im)
    face=ImageFont.truetype(src,108);pen.text((240,134),'Aa  设计',font=face,fill='#18253A',anchor='mm')
    return im
for payload in sys.stdin.buffer:
    try:
        src,dst,kind=json.loads(payload.decode('utf8'))
        im={'image':photo,'video':video,'audio':audio,'font':font}[kind]()
        tmp=Path(dst).with_suffix('.%d.tmp'%os.getpid())
        try:
            im.save(tmp,'WEBP',quality=86,method=3);os.replace(tmp,dst)
        finally:
            tmp.unlink(missing_ok=True)
            im.close()
        print('ok',flush=True)
    except Exception:
        print('unavailable',flush=True)
