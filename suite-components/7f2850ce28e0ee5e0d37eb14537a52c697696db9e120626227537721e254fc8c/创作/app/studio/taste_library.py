from pathlib import Path
import av
import cv2
import numpy as np
from PIL import Image


def duration(p):
    with av.open(str(p)) as c:
        s=c.streams.video[0]
        val=float(s.duration*s.time_base) if s.duration else (c.duration or 0)/1e6
        if val<=0:raise ValueError('文件没有可读的视频时长：'+Path(p).name)
        return val


def grab(stream,container,t):
    origin=float((stream.start_time or 0)*stream.time_base)
    container.seek(max(0,round((t+origin)/stream.time_base)),stream=stream,backward=True)
    frame=None
    for candidate in container.decode(stream):
        frame=candidate
        if frame.time is None or frame.time-origin>=t-.025:break
    if frame is None:raise ValueError('无法读取参考画面。')
    im=frame.to_image().convert('RGB');rotation=getattr(frame,'rotation',0)
    return im.rotate(rotation,expand=True) if rotation else im


def samples(path,start,end,n):
    with av.open(str(path)) as c:
        st=c.streams.video[0]
        return [grab(st,c,start+(end-start)*(j+.43)/n) for j in range(n)]


def describe(images):
    sigs=[];colors=[];sats=[];brights=[];details=[]
    for im in images:
        rgb=np.asarray(im.resize((132,76),Image.Resampling.BILINEAR))
        hsv=cv2.cvtColor(rgb,cv2.COLOR_RGB2HSV);gray=cv2.cvtColor(rgb,cv2.COLOR_RGB2GRAY)
        sigs.append(cv2.resize(rgb,(22,14)).astype('f')/255)
        visible=hsv[:,:,2]>28;mask=(hsv[:,:,1]>56)&visible
        colors.append(np.median(rgb[mask],axis=0) if mask.sum()>36 else np.median(rgb[visible],axis=0) if visible.any() else np.array([60,60,60]))
        sats.append(float(hsv[:,:,1][visible].mean()/255) if visible.any() else 0.)
        brights.append(float(np.mean(gray)/255))
        # Fine, high-contrast strokes away from frame borders are candidate title/detail regions.
        edges=cv2.Canny(gray,60,155);details.append(float((edges[8:-8,8:-8]>0).mean()))
    contrast=float(np.mean([np.percentile(v.mean(2),95)-np.percentile(v.mean(2),5) for v in sigs]))
    deltas=[float(np.abs(x-y).mean()) for x,y in zip(sigs,sigs[1:])]
    return dict(rgb=[int(x) for x in np.median(colors,axis=0)],saturation=round(float(np.mean(sats)),3),
                light=round(float(np.mean(brights)),3),motion=round(float(np.mean(deltas)) if deltas else 0,3),
                detail=round(float(np.mean(details)),3),contrast=round(contrast,3)),deltas,details,brights
