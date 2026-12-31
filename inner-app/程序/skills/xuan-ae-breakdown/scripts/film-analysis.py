"""Read source samples only in memory. Report stable text and sparse motion guides."""
import base64
import bisect
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fit_curve import fit

cv2.setNumThreads(2)
cv2.ocl.setUseOpenCL(False)


def hidden(args, **opts):
    return subprocess.Popen(args, creationflags=subprocess.CREATE_NO_WINDOW, **opts)


def translation(before, now):
    pts=cv2.goodFeaturesToTrack(before, 140, .015, 9)
    if pts is None or len(pts)<10:
        return None
    dest, mask, err=cv2.calcOpticalFlowPyrLK(before,now,pts,None,winSize=(21,21),maxLevel=3)
    keep=(mask.flatten()==1)&(err.flatten()<19)
    if int(keep.sum())<max(10,len(pts)*.42):
        return None
    vectors=(dest-pts).reshape(-1,2)[keep]
    median=np.median(vectors,axis=0)
    accepted=np.linalg.norm(vectors-median,axis=1)<1.75
    roi=pts.reshape(-1,2)[keep][accepted]
    if accepted.mean()<.69 or np.any(np.ptp(roi,axis=0)<np.array(before.shape[::-1])*.32):
        return None
    if np.any(np.abs(median)>np.array(before.shape[::-1])*.22):
        return None
    return np.where(np.abs(median)<.18,0,median)


def trajectory(points,accepted):
    if len(points)<4 or accepted<.72*(len(points)-1):
        return None
    if max(math.hypot(x,y) for _,x,y in points)<3:
        return None
    for tolerance in (1.5,3,6,12):
        try:
            axes=[fit([[v[0],v[axis]] for v in points],tolerance,limit=8)["keys"] for axis in (1,2)]
            return axes
        except ValueError:
            continue
    return None


def read_text(engine,frame):
    ok,image=cv2.imencode(".jpg",frame,[cv2.IMWRITE_JPEG_QUALITY,95])
    if not ok:
        raise RuntimeError("sample error")
    engine.stdin.write(base64.b64encode(image)+b"\n")
    engine.stdin.flush()
    answer=engine.stdout.readline()
    if not answer:
        raise RuntimeError("OCR unavailable")
    return json.loads(answer.decode("utf-8-sig"))


def text_boxes(rows,picture):
    h,w=picture.shape[:2]
    for row in rows:
        x,y,bw,bh=map(lambda k:int(row[k]),("x","y","w","h"))
        text=re.sub(r'(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])','',row['text']).strip()
        text=re.sub(r"\s+([，。！？、；：）】》])",r"\1",text)
        text=re.sub(r"([（【《])\s+",r"\1",text)
        if not 2<=len(text)<=100 or not re.search(r"[\u3400-\u9fffA-Za-z0-9]{2}",text):
            continue
        if bw<max(32,w*.055) or bh<max(12,h*.022) or bh>h*.4 or bw<bh*1.1 or x<0 or y<0:
            continue
        region=picture[y:y+bh,x:x+bw]
        if not region.size:
            continue
        pad=max(3,round(bh*.12))
        xa,xb,ya,yb=max(0,x-pad),min(w,x+bw+pad),max(0,y-pad),min(h,y+bh+pad)
        area=picture[ya:yb,xa:xb]
        border=np.concatenate([area[:2].reshape(-1,3),area[-2:].reshape(-1,3),area[:,:2].reshape(-1,3),area[:,-2:].reshape(-1,3)])
        bg=np.median(border,axis=0)
        pixels=region.reshape(-1,3).astype(float)
        gap=np.linalg.norm(pixels-bg,axis=1)
        fg=np.median(pixels[gap>=np.percentile(gap,93)],axis=0)
        if np.linalg.norm(bg-fg)<65:
            continue
        yield dict(text=text,x=(x+bw/2)/w,y=(y+bh/2)/h,w=bw/w,h=bh/h,
                   bg=(bg[::-1]/255).tolist(),fg=(fg[::-1]/255).tolist(),flat=bool(np.max(border.std(axis=0))<8))


def analyze(cfg):
    seconds=cfg["duration"]
    w,h=cfg["width"],cfg["height"]
    aspect=w/h
    width=max(80,round(960*min(1,aspect)))
    height=max(80,round(960*min(1,1/aspect)))
    fps=cfg["fps"]
    rate=min(6,fps,4800/seconds)
    interval=max(1,round(rate/2),math.ceil(seconds*rate/600))
    starts=[0]+cfg["cuts"]
    stops=starts[1:]+[round(seconds*fps)]
    tracks=[[] for _ in starts]
    good=[0]*len(starts)
    phrases=[[] for _ in starts]
    engine=None
    status="not-needed"
    if cfg.get("ocr"):
        ps=Path(os.environ.get("SystemRoot","C:/Windows"))/"System32/WindowsPowerShell/v1.0/powershell.exe"
        ps_body=Path(__file__).with_name("film-text.ps1").read_text("utf8")
        try:
            engine=hidden([str(ps),"-NoLogo","-NonInteractive","-NoProfile","-Command",ps_body],
                          stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
            status="available"
        except OSError:
            status="unavailable"
    args=[cfg["ffmpeg"],"-nostdin","-v","error","-threads","2","-filter_threads","2","-protocol_whitelist","file,pipe",
          "-i",cfg["file"],"-map","0:v:0","-an","-vf",f"fps={rate},scale={width}:{height}:flags=area",
          "-f","rawvideo","-pix_fmt","bgr24","-"]
    decoder=hidden(args,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
    i=0
    prev=last_probe=None
    last_shot=-1
    next_update=5
    scale=min(cfg['outputWidth']/w,cfg['outputHeight']/h)
    try:
        while True:
            sample=decoder.stdout.read(width*height*3)
            if not sample:
                break
            if len(sample)!=width*height*3:
                raise RuntimeError("short sample")
            sec=(i+.5)/rate
            if sec>=next_update:
                print("progress",int(min(seconds,sec)),file=sys.stderr,flush=True)
                next_update=sec+max(5,seconds/60)
            frame=max(0,min(stops[-1]-1,round(sec*fps)))
            shot=bisect.bisect_right(starts,frame)-1
            img=np.frombuffer(sample,dtype=np.uint8).reshape(height,width,3)
            gray=cv2.cvtColor(img,cv2.COLOR_BGR2GRAY)
            thumb=cv2.resize(gray,(max(36,width//2),max(36,height//2)),interpolation=cv2.INTER_AREA)
            if shot!=last_shot:
                offset=np.zeros(2)
                last_probe=None
            else:
                v=translation(prev,thumb)
                if v is not None:
                    good[shot]+=1
                    offset+=v*np.array([w/thumb.shape[1],h/thumb.shape[0]])*scale
            tracks[shot].append([frame,float(offset[0]),float(offset[1])])
            if engine and (shot!=last_shot or i%interval==0):
                # Unchanged samples share one OCR result. Require repeated support
                # at a consistent location and never replace baked text by default.
                try:
                    if last_probe is None or np.count_nonzero(cv2.absdiff(thumb,last_probe)>14)>thumb.size*.002:
                        raw=read_text(engine,img)
                        last_probe=thumb
                    for box in text_boxes(raw,img):
                        matches=[a for a in phrases[shot] if a["text"]==box["text"] and abs(a["x"]-box["x"])<.02 and abs(a["y"]-box["y"])<.02 and sec-a["last"]<=interval/rate*1.55]
                        if matches:
                            item=matches[-1]
                            item["last"]=sec
                            item["hits"]+=1
                        elif len(phrases[shot])<96:
                            phrases[shot].append(dict(box,first=sec,last=sec,hits=1))
                except (ValueError,RuntimeError,OSError):
                    status="unavailable"
                    engine.terminate()
                    engine.wait(3)
                    engine=None
            i+=1
            prev=thumb
            last_shot=shot
        if decoder.wait(10)!=0:
            raise RuntimeError("decoder failed")
    finally:
        if decoder.poll() is None:
            decoder.terminate()
            decoder.wait(5)
        if engine:
            engine.stdin.close()
            try:
                engine.wait(5)
            except subprocess.TimeoutExpired:
                engine.kill()
                engine.wait(3)
    cues=[]
    for n,rows in enumerate(phrases):
        for a in rows:
            if a.pop('hits')<2:
                continue
            start=max(starts[n]/fps,a.pop("first")-interval/rate/2)
            end=min(stops[n]/fps,a.pop("last")+interval/rate/2)
            if end-start>=.18:
                cues.append(dict(a,start=start,end=end,shot=n))
    return dict(ocr=status,cues=cues,tracks=[trajectory(t,n) for t,n in zip(tracks,good)])


if __name__=="__main__":
    print(json.dumps(analyze(json.loads(sys.stdin.buffer.read().decode("utf8"))),allow_nan=False))
