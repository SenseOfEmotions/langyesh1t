"""Stream consecutive frames for the current approved source range, never paths or audio."""
import base64,json,math,sys
from pathlib import Path
import av,cv2
import numpy as np

def send(row):
    sys.stdout.write(json.dumps(row,separators=(',',':'))+'\n')
    sys.stdout.flush()

def scan(req):
    start=float(req.get('start',0))
    end=float(req['end']) if req.get('end') is not None else math.inf
    if not math.isfinite(start) or start<0 or math.isnan(end) or end<=start:raise ValueError('Invalid interval')
    source=Path(req['file'])
    with av.open(str(source),options={'protocol_whitelist':'file,pipe'}) as movie:
        v=next((s for s in movie.streams.video if not int(s.disposition)&1024),None)
        if not v:raise ValueError('No video')
        v.thread_type='AUTO'
        origin=float((v.start_time or 0)*v.time_base)
        fps=float(v.average_rate or v.guessed_rate or 30)
        if start and v.time_base:
            try:movie.seek(int((start+origin)/float(v.time_base)),stream=v,backward=True)
            except av.error.FFmpegError:pass
        portrait=v.height>v.width
        cols,rows,w,h=(7,4,174,310) if portrait else (5,6,320,180)
        total=0;last=-1;first=None;page=[];sheet=None
        def emit():
            occupied=math.ceil(len(page)/cols)
            for quality in (86,76,64,52):
                ok,b=cv2.imencode('.jpg',sheet[:occupied*(h+24)],[cv2.IMWRITE_JPEG_QUALITY,quality])
                if ok and b.nbytes<1100000:break
            if not ok or b.nbytes>=1100000:raise ValueError('Encoding failed')
            send(dict(offset=total-len(page),times=page,jpeg=base64.b64encode(b).decode('ascii')))
        for idx,frame in enumerate(movie.decode(v)):
            t=float(frame.time)-origin if frame.time is not None else idx/fps
            if t+1e-6<start:continue
            if t>=end-1e-6:break
            if not math.isfinite(t) or t<last-1e-5:raise ValueError('Broken frame clock')
            if getattr(frame,'is_corrupt',False):raise ValueError('Corrupt frame')
            if first is None:first=t
            last=t
            if not page:sheet=np.full((rows*(h+24),cols*w,3),17,dtype=np.uint8)
            x=(len(page)%cols)*w;y=(len(page)//cols)*(h+24)
            scale=min(w/frame.width,h/frame.height)
            a=max(2,round(frame.width*scale));b=max(2,round(frame.height*scale))
            image=frame.reformat(width=a,height=b,format='bgr24').to_ndarray()
            left=x+(w-a)//2;top=y+(h-b)//2
            sheet[top:top+b,left:left+a]=image
            cv2.putText(sheet,f'{total+1}  {t:.3f}s',(x+3,y+h+17),cv2.FONT_HERSHEY_SIMPLEX,.43,(214,239,177),1,cv2.LINE_AA)
            total+=1;page.append(round(t,6))
            if len(page)==cols*rows:emit();page=[]
        if page:emit()
        if not total:raise ValueError('No frames in interval')
        if start==0 and not math.isfinite(end) and v.frames and total<v.frames:raise ValueError('Incomplete decode')
        if v.duration and v.time_base and start==0 and end>=float(v.duration*v.time_base) and v.frames and total<v.frames:
            raise ValueError('Incomplete interval')
        send(dict(done=True,frames=total,start=first,last=last,fps=fps))
if __name__=='__main__':
    scan(json.loads(sys.stdin.buffer.read().decode('utf-8-sig')))
