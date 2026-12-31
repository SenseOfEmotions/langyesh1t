import json
import sys
from pathlib import Path

import av
import cv2
import numpy as np


def track(req):
    points=np.asarray(req['points'],np.float32)
    if points.ndim!=2 or points.shape[1]!=2 or not 1<=len(points)<=12 or not np.isfinite(points).all():
        return {'error':'跟踪点请使用原视频像素坐标。'}
    source=Path(req['file'])
    if not source.is_absolute() or not source.is_file() or source.suffix.lower() not in ('.mov','.mp4','.m4v','.webm','.mkv'):
        return {'error':'只支持本机视频。'}
    start,end=req['start'],req['end']
    samples=[];prev=None;next_time=start;refresh=start
    with av.open(str(source),options={'protocol_whitelist':'file,pipe'}) as container:
        video=container.streams.video[0]
        epoch=float((video.start_time or 0)*video.time_base)
        if start>.1:
            container.seek(int((start+epoch)/float(video.time_base)),stream=video,backward=True)
        width,height=video.width,video.height
        if (points<0).any() or (points>=[width,height]).any():
            return {'error':'跟踪点在画面外。','size':[width,height]}
        scale=min(1,1080/max(width,height))
        origin=np.eye(3)
        projection=np.eye(3)
        matrices=[]
        dense=bool(req.get('project'))
        scale_matrix=np.diag([scale,scale,1.])
        inverse=np.diag([1./scale,1./scale,1.])
        for frame in container.decode(video):
            if frame.pts is None:continue
            t=float(frame.time)-epoch
            if t<start-.0001:continue
            if t>=end:break
            im=frame.reformat(width=round(width*scale),height=round(height*scale),format='gray').to_ndarray()
            if prev is None:
                area=None
                if req.get('region') is not None:
                    x,y,w,h=[round(n*scale) for n in req['region']]
                    if min(x,y)<0 or min(w,h)<12:return {'error':'跟踪区域无效。'}
                    area=np.zeros_like(im);area[y:y+h,x:x+w]=255
                seed=cv2.goodFeaturesToTrack(im,450,.006,6,mask=area,blockSize=5)
                if seed is None or len(seed)<10:return {'error':'纹理不足，请另选区域。'}
                active=seed.copy()
                mapped=points
                score=1.
            else:
                current,status,err=cv2.calcOpticalFlowPyrLK(prev,im,active,None,winSize=(25,25),maxLevel=3)
                valid=(status[:,0]==1)&(err[:,0]<24)
                active=current[valid];seed=seed[valid]
                if len(active)<10:break
                matrix,mask=cv2.findHomography(seed,active,cv2.RANSAC,2.5)
                if matrix is None or mask.sum()<9 or mask.mean()<.33:break
                projection=matrix@origin
                mapped=cv2.perspectiveTransform((points*scale)[None],matrix)[0]/scale
                if not np.isfinite(mapped).all():break
                score=float(mask.mean())
                # Re-anchor on newly visible texture during a long camera move.
                # Carry the measured points forward, never extrapolate across a cut.
                if t-refresh>=.55 or len(active)<36:
                    next_area=cv2.warpPerspective(area,matrix,(im.shape[1],im.shape[0])) if area is not None else None
                    new=cv2.goodFeaturesToTrack(im,450,.006,6,mask=next_area,blockSize=5)
                    if new is not None and len(new)>=16:
                        origin=projection
                        seed=new;active=new.copy();points=mapped;area=next_area;refresh=t
            if dense:
                h=inverse@projection@scale_matrix
                if not np.isfinite(h).all() or abs(h[2,2])<1e-10:break
                matrices.append([round(t-start,6),*np.round((h/h[2,2]).flatten()[:8],10).tolist()])
            prev=im
            last={'t':round(t-req['origin'],3),'xy':np.rint(mapped).astype(int).tolist(),'inliers':round(score,2)}
            if t>=next_time-.0001:
                samples.append(last);next_time=t+max(.12,(end-start)/42)
    if dense:return {'matrices':matrices,'size':[width,height]}
    if not samples:return {'error':'没有可追踪的画面。'}
    if samples[-1]!=last:samples.append(last)
    return {'size':[width,height],'samples':samples,'lost':last['t']<end-req['origin']-.11,
            'method':'平面运动估计。丢失后不外推，换镜后需重新取点。'}


if __name__=='__main__':
    cv2.setNumThreads(2)
    try:
        print(json.dumps(track(json.loads(Path(sys.argv[1]).read_text('utf8'))),ensure_ascii=False))
    except Exception:
        print(json.dumps({'error':'无法读取该选段或跟踪点，请检查坐标和素材。'},ensure_ascii=False))
