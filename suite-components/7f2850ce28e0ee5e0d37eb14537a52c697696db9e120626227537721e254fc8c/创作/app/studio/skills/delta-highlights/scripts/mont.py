# -*- coding: utf-8 -*-
"""朗夜帧 · 游戏剪辑。只处理显式指定的本地文件。"""
from pathlib import Path
from contextlib import ExitStack
import tempfile
import os, json, math, csv, wave, argparse, subprocess as sp, shutil, hashlib
import sys
# The source tree shares this helper with the original-film renderer.
if Path(__file__).resolve().parents[2].name=='unified-studio':
    sys.path.insert(0,str(Path(__file__).resolve().parents[2]))
import render_device
import combat
from motion_device import Motion
import numpy as np
import cv2 as cv
cv.setNumThreads(min(4, os.cpu_count() or 2))
F, SR = 60, 48000  # Legacy frame-indexed plans without fps use the 60p clock.
VEXT = {'.mp4','.mov','.m4v','.mkv','.avi','.webm','.ts'}
def require(ok,s):
    if not ok: raise ValueError(s)
def ffmpeg():
    if os.getenv('MONTAGE_FFMPEG'): return os.environ['MONTAGE_FFMPEG']
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except (ImportError,RuntimeError):
        path=shutil.which('ffmpeg')
        require(path,'需要 FFmpeg 或 imageio-ffmpeg')
        return path
def cmd(*a):
    return [str(k) for k in (ffmpeg(),'-hide_banner','-loglevel','error','-nostdin','-n',*a)]
def call(*a):
    return sp.run(cmd(*a),check=True,stdout=sp.PIPE).stdout
def readjson(f):return json.loads(Path(f).read_text(encoding='utf-8-sig'))
def dump(f,data):
    with Path(f).open('x',encoding='utf8') as z:json.dump(data,z,ensure_ascii=False,indent=2)
def directory(p):
    d=Path(p).resolve()
    d.mkdir(exist_ok=False,parents=True)
    return d
def local(root,s):
    x=Path(s)
    require(not x.is_absolute() and '..' not in x.parts,'使用素材目录内的相对路径 '+s)
    file=(root/x).resolve()
    require(file.is_file() and file.is_relative_to(root),'素材离线或越界 '+s)
    return file
def info(file):
    c=cv.VideoCapture(str(file))
    w,h,f,n=[c.get(k) for k in (3,4,5,7)]
    c.release()
    require(min(w,h,f,n)>0,'无法读取视频 '+file.name)
    return int(w),int(h),float(f),int(n)
def jpg(p,a):
    ok,b=cv.imencode('.jpg',a,[cv.IMWRITE_JPEG_QUALITY,95])
    require(ok,'导出图片失败')
    with p.open('xb') as f:f.write(b.tobytes())
def sam(file,start,duration,rate=SR,ch=2,optional=False):
    require(start>=0 and (duration is None and not optional or duration is not None and duration>0),'音频范围错误')
    p=sp.run(cmd('-ss',start,'-i',file,*(['-t',duration] if duration is not None else []),'-map','0:a:0','-vn',
                 '-ar',rate,'-ac',ch,'-f','f32le','-'),stdout=sp.PIPE,stderr=sp.PIPE)
    if p.returncode or not p.stdout:
        if not optional:raise ValueError(file.name+' 音频缺失或时间越界 '+p.stderr.decode(errors='replace')[:220])
        print('注意，片段静音',file.name,start)
        return np.zeros((round(duration*rate),ch),'f')
    return np.frombuffer(p.stdout,'<f4').reshape(-1,ch).copy()
def music_peaks(m,start,length,out):
    # 10 毫秒步长，低频能量上升沿和全频瞬态。分数只供试听选点。
    z=sam(m,start,length,12000,1).ravel()
    require(len(z)>2048,'选更长的乐句')
    frames=np.lib.stride_tricks.sliding_window_view(z,1024)[::120]
    feats=[]
    for i in range(0,len(frames),500):
        b=np.abs(np.fft.rfft(frames[i:i+500]*np.hanning(1024),axis=1))
        feats.append(np.stack([b[:,3:15].mean(1),b[:,15:130].mean(1),b[:,130:].mean(1)],1))
    e=np.concatenate(feats)
    u=np.maximum(0,np.diff(np.log1p(3*e),axis=0,prepend=e[:1]))
    v=(u/(np.quantile(u,.98,axis=0)+1e-6))@np.array([.51,.32,.17])
    chosen=[]
    for k in np.argsort(-v):
        if v[k]<.13 or len(chosen)>=len(z)//3000:break
        if all(abs(k-p)>14 for p in chosen):chosen.append(int(k))
    with (out/'节奏候选.csv').open('x',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f);w.writerow(['原曲秒','原曲60帧位置','瞬态分数','低频幅值'])
        for k in sorted(chosen):
            s=start+(120*k+512)/12000
            w.writerow([round(s,4),round(s*F),round(v[k],3),round(e[k,0],3)])
    print('候选瞬态',len(chosen),'需要试听乐句，确认拍点')
def scan(root,out,music,start,end,step,observer=None,game='delta',label=None):
    isone=root.is_file()
    files=[root] if isone else sorted(p for p in root.rglob('*') if p.is_file()
              and p.suffix.lower() in VEXT and (not music or p.resolve()!=music)
              and p.resolve().is_relative_to(root) and not p.is_relative_to(out))
    require(files,'没找到视频')
    book=[]
    for idx,file in enumerate(files,1):
        w,h,r,n=info(file)
        name=file.name if isone else file.relative_to(root).as_posix()
        book.append(dict(id=idx,file=name,w=w,h=h,fps=r,frames=n,duration=round(n/r,5)))
        print(idx,name,w,h,'fps',round(r,4),'frames',n,flush=True)
        tw=576 if isone else 384
        th=round(tw*h/w)
        pages=[];page=0;cols=2 if isone else 3
        def flush():
            nonlocal page
            if not pages:return
            while len(pages)%cols:pages.append(np.zeros_like(pages[0]))
            jpg(out/('V%03d_%04d.jpg'%(idx,page)),
                np.vstack([np.hstack(pages[j:j+cols]) for j in range(0,len(pages),cols)]))
            pages.clear();page+=1
        cap=cv.VideoCapture(str(file))
        lo=round(start*r);hi=min(n,round(end*r)) if end is not None else n
        require(lo<hi,'区间为空 '+name)
        stride=max(1,round(step*r))
        measure=max(1,round(r/20))
        cap.set(cv.CAP_PROP_POS_FRAMES,lo)
        for i in range(lo,hi):
            if not cap.grab():break
            inspect=observer is not None and not (i-lo)%measure
            if (i-lo)%stride and not inspect:continue
            ok,x=cap.retrieve()
            if not ok:continue
            if inspect:observer(x,i/r)
            if (i-lo)%stride:continue
            small=cv.resize(x,(tw,th),interpolation=cv.INTER_AREA)
            hud=None
            if game=='hok':
                hud=x[:round(h*.15),round(w*.62):]
            elif game=='delta':
                hud=x[round(h*.62):round(h*.85),round(w*.28):round(w*.72)]
            bar=np.full((30,tw,3),20,'uint8')
            cv.putText(bar,'%s   f%d    %.4fs'%(label or 'V%03d'%idx,i,i/r),(9,21),0,.54,(205,232,255),1,cv.LINE_AA)
            tile=[bar,small]
            if hud is not None and hud.size and w>=h:
                tile.append(cv.resize(hud,(tw,max(1,round(tw*hud.shape[0]/hud.shape[1])))))
            pages.append(np.vstack(tile))
            if len(pages)==cols*3:flush()
        cap.release();flush()
        require(page>0,'该段未解码出画面 '+name)
    dump(out/'素材.json',book)
    if music:music_peaks(music,0,None,out)
def ease(x):
    x=np.clip(x,0,1)
    return x*x*(3-2*x)
def env(t,keys):
    xs,ys=zip(*keys)
    return np.interp(t,xs,ys)
def valid_speed(value):
    require(type(value) in (float,int) and math.isfinite(value) and value>0,'播放倍率必须为正数')
    return value

def plan_rate(plan):
    rate=plan.get('fps',F)
    require(type(rate) in (int,float) and math.isfinite(rate) and rate>0,'成片帧率必须为正数')
    return rate

def sample(frame,fps):
    return round(frame*SR/fps)

def check_frames(n,fps=F):
    # The time map uses float64 and the mixer writes five stereo 16-bit stems.
    require(type(n) is int and 0<n<=np.iinfo(np.intp).max//(max(1,math.ceil(SR/fps))*8),'播放时长超出本机可寻址范围')
    if n>fps*60 and sample(n,fps)*4>shutil.disk_usage(Path.cwd()).free:
        raise ValueError('本次混音输出需要更多磁盘空间，请更换工作目录或腾出空间')

def check_canvas(w,h):
    require(all(type(v) is int and v>0 for v in (w,h)) and w*h*4 <= np.iinfo(np.int32).max,
            '画面尺寸无法写入本机图像缓冲区')

def closest(times,t):
    i=int(np.searchsorted(times,t))
    if i==0:return 0
    if i==len(times) or t-times[i-1]<=times[i]-t:return i-1
    return i

def path60(q,speed,fps=F):
    speed=valid_speed(q.get('speed',speed))
    check_frames(q['n'],fps)
    if q.get('ramps'):
        import panel
        return panel.curve(q,fps,np)
    n=q['n'];a=np.arange(n,dtype='f8');p=q.get('pose')
    if not p:return q['src']+a*speed/fps
    at=p['at'];lead=p.get('lead',45);lo=at-lead
    require(type(at) is int and type(lead) is int and 0<=lo<at<n,'动作前余量不足，需保证 0 < lead ≤ at < n')
    # 速度曲线积分，再平移整段，让指定姿态在指定成片帧准确出现。
    u=np.arange(0,((at if p.get('hold',True) else n)-lo)*32+1)/32
    def curve(z,l,h):
        k=np.linspace(0,1,1001)
        return np.interp(z,3*k*(1-k)**2*l+3*k*k*(1-k)*(1-h)+k**3,ease(k))
    # Scale the complete acceleration/deceleration to the confirmed lead.
    # A fixed 65-frame ramp used to stop halfway through on short 120p shots.
    ramp=p.get('ramp') is True
    ticks=u*65/lead if ramp else u
    rate=1+.1*curve(ticks/14,.2208,1.)-(1.10-p.get('tail',.01 if ramp else .001))*curve((ticks-14)/51,.3024,.9522)
    d=np.r_[0,np.cumsum((rate[1:]+rate[:-1])*.5/32)]/fps
    t=p['src']+np.interp(a-lo,u,d)-d[lead*32]+np.minimum(a-lo,0)*speed/fps
    if p.get('hold',True):t[at:]=p['src']
    return t
def valplan(root,plan):
    fps=plan_rate(plan)
    speed=plan.get('speed',1); pos=0
    valid_speed(speed)
    rows=[];events=[];metadata={}
    for i,q in enumerate(plan['shots']):
        file=local(root,q['file'])
        if file not in metadata:metadata[file]=info(file)
        w,h,r,n=metadata[file]
        q=dict(q,_fps=fps)
        check_frames(q['n'],fps)
        times=path60(q,speed,fps)
        require(times[0]>=-1e-6 and times[-1]<n/r and np.all(np.diff(times)>=-1e-8),
                f'第 {i+1} 段源时间越界 {times[0]:.4f}–{times[-1]:.4f}s / {n/r:.4f}s')
        # Slow motion can place several output frames inside the last original frame.
        np.clip(times,0,(n-1)/r,out=times)
        if i:
            require(q.get('in','cut') in ['cut','same','zoom','dark','light','pan'],'第 %d 段转场无效'%(i+1))
            events.append([pos,'转场 '+q.get('in','cut'),q['file'],round(times[0],6)])
        for hit in q.get('hits',[]):
            k,tag,x,y=hit[:4]
            require(isinstance(k,int) and 0<=k<len(times) and 0<=x<=1 and 0<=y<=1,'播报位置或帧错误')
            require(not any(b in tag for b in ['协助','助攻','哈夫克士兵','人机','未确认']),'剔除人机、助攻和未确认播报')
            events.append([pos+k,tag,q['file'],round(times[k],6)])
        for center,_,__ in q.get('ramps',[]):
            events.append([pos+closest(times,center),'曲线慢放',q['file'],round(center,6)])
        p=q.get('pose')
        if p:
            require(all(h[0]<p['at'] for h in q.get('hits',[])),'动作前仍有结果未保留')
            if q.get('poseFx'):require(len(p.get('mask',[]))>=3,'请先勾近景轮廓，至少 3 点')
            events.append([pos+p['at'],'主动作' if p.get('big') else '轻慢放',q['file'],p['src']])
        rows.append((pos,q,file,r,times))
        pos+=len(times)
    require(pos>0,'空时间线')
    if 'tail' in plan:require(isinstance(plan['tail'],int) and 0<=plan['tail']<pos,'尾段帧数越界')
    if plan.get('music'):local(root,plan['music'])
    if not plan.get('music'):print('提示，未设置配乐，本次输出不含音乐。')
    return pos,rows,sorted(events)


def blocks(n,step=SR*4):
    for i in range(0,n,step):
        yield slice(i,min(i+step,n))

def peak(x):
    return max((float(np.max(np.abs(x[b]),initial=0.)) for b in blocks(len(x))),default=0.)+1e-9

def scale_audio(x,cap):
    scale=min(16.,cap/peak(x))
    for b in blocks(len(x)):x[b]*=scale
    return x

def scratch_track(stack,out,n):
    if stack is None or n<=SR*30:
        return np.zeros((n,2),'f')
    tmp=stack.enter_context(tempfile.TemporaryFile(dir=out))
    tmp.truncate(n*8)
    track=np.memmap(tmp,dtype='<f4',mode='r+',shape=(n,2))
    stack.callback(track._mmap.close)
    return track

def read_audio(file,start,length,target):
    # Decode sequentially into bounded blocks. No full-track stdout copy.
    args=cmd('-ss',start,'-i',file,'-t',length,'-map','0:a:0','-vn',
             '-ar',SR,'-ac',2,'-f','f32le','-')
    written=0
    with sp.Popen(args,stdout=sp.PIPE,stderr=sp.DEVNULL,creationflags=render_device.HIDE) as proc:
        try:
            for b in blocks(len(target)):
                data=proc.stdout.read((b.stop-b.start)*8)
                if not data:break
                part=np.frombuffer(data,'<f4').reshape(-1,2)
                target[b.start:b.start+len(part)]=part
                written+=len(part)
            while proc.stdout.read(SR*8):pass
        finally:
            proc.stdout.close()
        require(proc.wait()==0,'配乐解码失败，请检查所选文件')
    return written

def verify_audio(file,seconds):
    args=cmd('-i',file,'-map','0:a:0','-vn','-ar',SR,'-ac',2,'-f','f32le','-')
    count=0;level=0.;edge=9600;first=None;last=np.empty((0,2),'f')
    with sp.Popen(args,stdout=sp.PIPE,stderr=sp.DEVNULL,creationflags=render_device.HIDE) as proc:
        while True:
            data=proc.stdout.read(SR*8*4)
            if not data:break
            a=np.frombuffer(data,'<f4').reshape(-1,2)
            count+=len(a);level=max(level,peak(a))
            if first is None:first=a[:edge].copy()
            last=np.concatenate((last,a[-edge:]))[-edge:]
        require(proc.wait()==0 and count>0 and abs(count-round(seconds*SR))<=2048,'音画长度不符')
    return level,[round(float(np.mean(a*a)**.5),5) for a in (first,last)]
def norm(x,cap):return x*min(16.,cap/peak(x))
def fade(x,fi=.012,fo=.034):
    for y,t in [(x,fi),(x[::-1],fo)]:
        n=min(len(y)//2,int(t*SR))
        if n:y[:n]*=ease(np.arange(n)/n)[:,None]
    return x
def put(dst,offset,y):
    i=max(0,-offset);j=min(len(y),len(dst)-offset)
    if j>i:dst[offset+i:offset+j]+=y[i:j]
def wav(f,x,scale=1.):
    # Standard WAV is limited to 32-bit chunk sizes. FFmpeg writes RF64 when necessary.
    def chunks():
        for b in blocks(len(x)):yield (np.clip(x[b]*scale,-1,1)*32767).astype('<i2').tobytes()
    if len(x)*4+44 >= 2**32:
        with sp.Popen(cmd('-f','s16le','-ac',2,'-ar',SR,'-i','-','-c:a','copy','-rf64','always',f),
                      stdin=sp.PIPE,creationflags=render_device.HIDE) as w:
            for buf in chunks():w.stdin.write(buf)
            w.stdin.close()
            require(w.wait()==0,'长音轨写入失败')
        return
    with wave.open(str(f),'wb') as w:
        w.setparams((2,2,SR,len(x),'NONE',''))
        for buf in chunks():w.writeframesraw(buf)

def playlist(root,parts,song,out,stack):
    """Mix only chosen tracks. Fade to game sound if music ends first."""
    for i,p in enumerate(parts):
        offset=round(p['at']*SR)
        n=min(round(p['length']*SR),len(song)-offset)
        if n<=0:continue
        with ExitStack() as temp:
            audio=scratch_track(temp if stack else None,out,n)
            written=read_audio(local(root,p['file']),0.,n/SR+.08,audio)
            require(written>=max(1,n-1024),'配乐解码不完整，请检查选择的曲目。')
            scale_audio(audio,.55)
            overlap=min(n,round(p['join']*SR))
            fadeout=parts[i+1]['join'] if i+1<len(parts) else .16
            tail=min(n//2,round(fadeout*SR))
            if overlap:
                audio[:overlap]*=np.sin(np.linspace(0,math.pi/2,overlap,dtype='f'))[:,None]
            if tail:
                audio[-tail:]*=np.cos(np.linspace(0,math.pi/2,tail,dtype='f'))[:,None]
            for b in blocks(n):
                song[offset+b.start:offset+b.stop]+=audio[b]


def mix(root,plan,rows,N,out,save,rough,stack=None):
    fps=plan_rate(plan)
    def at(f):return sample(f,fps)
    # Large tracks are temporary disk maps, with bounded interpolation and mixing buffers.
    tracks=[scratch_track(stack,out,at(N)) for _ in range(5)]
    game,sw,trans,impact,song=tracks
    tail=plan.get('tail',N);rise=plan.get('rise',1.2)
    if plan.get('music'):
        m=local(root,plan['music']);start=float(plan.get('musicStart',0))
        if plan.get('musicSequence'):
            playlist(root,plan['musicSequence'],song,out,stack)
        else:
            written=read_audio(m,start,N/fps+.12,song)
            require(written>=at(N)-1024,'音乐太短，请先重选乐句和入点')
        if plan.get('introRepair') and N>=240:
            # 仅用于有极弱前奏的 HERO 版本，保留 3.46 秒以后的原曲落点
            d=round(1.22*SR);t=np.arange(d)/SR
            u=ease((t-.20)/1.02)[:,None]
            song[:d]=np.sqrt(u)*song[:d]+np.sqrt(1-u)*song[round(.84*SR):round(.84*SR)+d]
            g=[(0,24),(.75,23.8),(1.23,23.5),(1.77,21.7),(2.33,19.6),(2.58,18),(2.85,16.4),
               (3.15,14.6),(3.36,11.4),(3.436,3.5),(3.46,0)]
            song[:4*SR]*=(10**(env(np.arange(4*SR)/SR,g)/20))[:,None]
        scale_audio(song,plan.get('musicPeak',.31))
        if tail<N:
            h=song[at(tail):];t=np.arange(len(h))/SR
            wet=plan.get('wet',0)
            if wet>0 and not rough:
                # 只对落拍后的音乐做独立短混响，两侧不同，多次早期反射逐渐变稀。
                dry=h.copy();rng=np.random.default_rng(3420)
                for c in [0,1]:
                    z=np.zeros(len(t),'f')
                    for dt in rng.uniform(.019,.51,72):
                        i=int(dt*SR)
                        if 0<i<len(z):z[i:]+=dry[:-i,c]*rng.choice([-1,1])*math.exp(-dt*7.4)
                    h[:,c]+=wet*norm(z,peak(dry))*ease(t/.26)
            h*=10**((rise*ease(t/2.75))[:,None]/20)
        fade(song,.012,.01)
    rng=np.random.default_rng(757)
    def sound(kind,f,dst,cap):
        s=plan.get(kind)
        if s is False:return
        if s:
            a=sam(local(root,s),0,8.)
            idx=int(np.argmax(np.abs(a).max(axis=1)))
            if kind+'Peak' in plan:idx=round(SR*plan[kind+'Peak'])
            require(0<=idx<len(a),'音效峰值超出声源')
        else:
            # 没有音效素材时，用带限噪声和短低频做轻量的替代声。
            zoom=kind=='page'
            combat_mix=plan.get('style')=='delta-combat-v2'
            idx=round(SR*((.4 if combat_mix else .23) if zoom else (.015 if combat_mix else .14)))
            t=(np.arange(round(SR*(.77 if zoom else 1.35)))-idx)/SR
            dur=.092 if zoom else .093 if combat_mix else .24
            attack=(.107 if zoom else .004) if combat_mix else .045
            e=np.exp(-np.abs(t)/np.where(t<0,attack,dur))
            noise=np.convolve(rng.standard_normal(len(t)),np.hanning(22 if zoom else 48),'same')
            low=np.cos(2*np.pi*((78 if zoom else 52)*t+.7*(1-np.exp(-np.maximum(t,0)*43))))
            v=e*((.075 if zoom else .017)*noise+(.27 if zoom else .81)*low)
            a=np.stack([v,v*.98],1).astype('f')
            idx=int(np.argmax(np.abs(a).max(axis=1)))
        a=norm(fade(a),cap)
        put(dst,at(f)-idx,a)
    for pos,q,file,r,tt in rows:
        if q.get('accentSound') and q.get('in')=='zoom' and not rough:sound('page',pos,trans,.37 if q.get('combat') else .61)
        if q.get('combat') and q.get('hitFx') and q.get('accentSound') and not rough:
            previous=-fps
            selected=q.get('impactIndices')
            for k,tag,*_ in sorted(h for i,h in enumerate(q.get('hits',[])) if selected is None or i in selected):
                if k-previous>=fps*.16:
                    sound('impact',pos+k,impact,.29 if tag in ('灭队','头部击倒','头部击败') else .20)
                    previous=k
        p=q.get('pose')
        if q.get('accentSound') and p and p.get('big') and not rough:sound('impact',pos+p['at'],impact,.51)
        if q.get('mute'):continue
        aa=max(0,float(tt[0])-.06)
        st,en=p['sound'] if p and p.get('sound') else (float(tt[-1])+2,0)
        stop=min(len(tt),int(np.searchsorted(tt,st)))
        if stop:
            # Keep the same sample clock across block boundaries, even at fractional rates.
            dst=game[at(pos):at(pos+stop)]
            speed=q.get('speed',plan.get('speed',1))
            for b in blocks(len(dst)):
                indices=np.arange(b.start,b.stop)
                phase=np.maximum(0,(indices+at(pos))*(fps/SR)-pos)
                i=np.minimum(phase.astype(np.intp),len(tt)-1)
                after=tt[np.minimum(i+1,len(tt)-1)]
                after[i==len(tt)-1]=tt[-1]+speed/fps
                ticks=(tt[i]+(after-tt[i])*(phase-i))*SR
                # Bound source windows separately when the source runs faster than the output.
                step=max(1,8*SR)
                j=0
                while j<len(ticks):
                    left=max(0,math.floor(ticks[j])-8)
                    k=int(np.searchsorted(ticks,left+step,side='right'))
                    end=max(left+1,math.ceil(ticks[k-1])+8)
                    u=sam(file,left/SR,(end-left)/SR,optional=True)
                    axis=np.arange(len(u))
                    for c in range(2):
                        dst[b.start+j:b.start+k,c]=np.interp(ticks[j:k]-left,axis,u[:,c],right=0)
                    j=k
            if 'audioGain' in q:
                gain=q['audioGain']
                require(type(gain) in (int,float) and math.isfinite(gain) and gain>=0,'原声音量倍数无效')
                for b in blocks(len(dst)):dst[b]*=gain
                fade(dst)
            else:
                fade(scale_audio(dst,q.get('gamePeak',plan.get('gamePeak',.20))))
        if en>st:
            require(aa<=st<en and stop<len(tt),'核对原声入出点')
            y=sam(file,st,en-st,optional=True)
            require(len(y)>=(en-st-.025)*SR,'核对原声入出点')
            y=y[:at(pos+len(tt))-at(pos+stop)]
            put(sw,at(pos+stop),fade(y*q['audioGain'] if 'audioGain' in q else norm(y,p.get('soundPeak',.39)),.009,.062))
        elif p and p.get('hold',True):
            game[at(pos+p['at']):at(pos+len(tt))]=0
            fade(game[at(pos):at(pos+p['at'])],.002,.05)
    n=min(at(N),round(SR*plan.get('fade',0)))
    if n:
        for b in blocks(n):
            ramp=ease(1-np.arange(b.start,b.stop)/max(n-1,1))[:,None]
            for track in tracks:track[len(track)-n+b.start:len(track)-n+b.stop]*=ramp
    x=scratch_track(stack,out,at(N))
    for b in blocks(len(x)):x[b]=sum(track[b] for track in tracks)
    ratio=min(1.,.89/peak(x))
    if save:
        for label,track in zip(['game','switch','page','impact','music'],tracks):
            wav(out/(label+'.wav'),track,ratio)
    print('音轨峰值', [round(peak(a),3) for a in tracks], '总线增益', round(ratio,3))
    if plan.get('music') and peak(song[:SR//4])<.002:print('注意，音乐开头很弱，请回听')
    for b in blocks(len(x)):x[b]*=ratio
    return x


def fetch(cap,j):
    cap.set(cv.CAP_PROP_POS_FRAMES,int(j));ok,x=cap.read()
    require(ok,'读取源帧失败 '+str(j))
    return x
def framefit(x,q,W,H):
    h,w=x.shape[:2];s=min(w/W,h/H)
    cw,ch=round(W*s),round(H*s)
    x0,y0=[round(ex*v) for ex,v in zip((w-cw,h-ch),q.get('crop',[.5,.5]))]
    require(0<=x0<=w-cw and 0<=y0<=h-ch,'构图偏移越界')
    x=x[y0:y0+ch,x0:x0+cw]
    return cv.resize(x,(W,H),interpolation=cv.INTER_AREA if s>=1 else cv.INTER_CUBIC)
def grey(x,w):
    a=cv.resize(x,(w,round(w*x.shape[0]/x.shape[1])),interpolation=cv.INTER_AREA)
    return cv.cvtColor(a,cv.COLOR_BGR2GRAY)
def baseframes(cap,q,r,t,W,H,flow,rough,motion):
    # 输入先按源帧率寻帧，常速与慢放分别处理。每个剪口都重置历史。
    a=np.round(t*r,5);h,w=(H,W);p=q.get('pose')
    initial=int(a[0]);cap.set(cv.CAP_PROP_POS_FRAMES,initial)
    last=initial-1;cache={};prev=None;prev_id=-1
    dis=cv.DISOpticalFlow_create(cv.DISOPTICAL_FLOW_PRESET_ULTRAFAST)
    def get(j):
        nonlocal last
        if j in cache:return cache[j]
        while last<j:
            last+=1
            require(cap.grab(),'源帧提前结束 '+str(last))
        ok,raw=cap.retrieve()
        require(ok,'无法解码源帧 '+str(j))
        cache[j]=framefit(raw,q,W,H)
        for k in list(cache):
            if k<j-1:del cache[k]
        return cache[j]
    for k,z in enumerate(a):
        slow=bool(p and k>=p['at']-p.get('lead',45)) or any(
            abs(t[k]-center)<half*q['speed'] for center,half,_ in q.get('ramps',[]))
        i=int(z);u=z-i
        if slow and flow and .018<u<.982:
            x,y=get(i),get(i+1)
            if prev_id!=i:
                g=grey(x,min(W,640));h2=grey(y,min(W,640))
                ab=dis.calc(g,h2,None);ba=dis.calc(h2,g,None);prev_id=i
            cur=motion.apply(x,ab,u,(y,ba))
        else:
            cur=get(round(z))
        if not rough and not slow and flow and q.get('blur',0)>0:
            g=grey(cur,min(320,W))
            if prev is not None and 2<k<len(t)-2:
                d=dis.calc(g,prev,None)
                m=np.minimum(1,11/(cv.magnitude(d[...,0],d[...,1])+.001))
                d*=m[...,None]
                for event in q.get('hits',[]):
                    fr,_,px,py=event[:4]
                    if -1<=k-fr<47:
                        cv.ellipse(d,(round(px*d.shape[1]),round(py*d.shape[0])),
                                  (round(.091*d.shape[1]),round(.057*d.shape[0])),0,0,360,(0,0),-1)
                amt=.27*q.get('blur',0)
                cur=motion.apply(cur,d,amt)
            prev=g
        else:prev=None
        yield cur
def tint(x,sat=1.,gain=(1.,1.,1.),add=0):
    mat=(np.identity(3)*sat+(1-sat)*np.array([.0722,.7152,.2126]))*np.asarray(gain)[:,None]
    return cv.transform(x,np.c_[mat,np.full(3,add)].astype('f'))
def adjust(x,ev):
    if abs(ev)<.0001:return x
    z=np.arange(256,dtype='f')/255
    if ev>0:z=1-(1-z)**(2**ev)
    else:z*=2**ev
    return cv.LUT(x,np.rint(z*255).clip(0,255).astype('uint8'))
def hazy(x,r):
    if r<.28:return x
    h,w=x.shape[:2];s=max(1,round(r/2.1))
    y=cv.resize(x,(max(1,w//s),max(1,h//s)),interpolation=cv.INTER_AREA) if s>1 else x
    y=cv.GaussianBlur(y,(0,0),r/s)
    return cv.resize(y,(w,h)) if s>1 else y
def blend(a,b,t):
    t=float(np.clip(t,0,1))
    return cv.addWeighted(a,1-t,b,t,0)
def hexcol(col):return np.array(list(bytes.fromhex(col.lstrip('#')))[::-1],dtype='f')/255
def shine(x,pt,rgb,s,k=1.,angle=0,star=False):
    # 分开光芯、窄横芒、局部光晕。按屏幕位置裁剪计算区域，避免边缘突变。
    if s<.002:return
    h,w=x.shape[:2];scale=max(.25,h/1440)*k
    cx,cy=w*pt[0],h*pt[1]
    radius=round(396*scale)
    l=max(0,int(cx)-radius);r=min(w,int(cx)+radius+1)
    top=max(0,int(cy)-radius);b=min(h,int(cy)+radius+1)
    if r<=l or b<=top:return
    y,x1=np.ogrid[top:b,l:r]
    a=np.deg2rad(angle);co,si=np.cos(a),np.sin(a)
    xx=(x1.astype('f')-cx)/scale;yy=(y.astype('f')-cy)/scale
    u=np.abs(co*xx+si*yy).astype('f');v=np.abs(si*xx-co*yy).astype('f')
    halo=np.exp(-u/62-v/22)*.61+np.exp(-u/108-v/3)*.94
    if star:halo+=np.exp(-u/2.3-v/24)*.89
    core=np.exp(-(u*u+v*v)/109)
    light=(halo[...,None]*hexcol(rgb)+core[...,None]*.84)*(s*255)
    roi=x[top:b,l:r];roi[:]=np.minimum(255,roi.astype('f')+light).astype('uint8')
def move(x,center,zoom,dx=0,dy=0,deg=0):
    h,w=x.shape[:2]
    m=cv.getRotationMatrix2D((center[0]*w,center[1]*h),deg,zoom)
    m[:,2]+=dx*w,dy*h
    return cv.warpAffine(x,m,(w,h),flags=cv.INTER_LINEAR,borderMode=cv.BORDER_REFLECT_101)
def punch(x,q,j):
    h,w=x.shape[:2]
    for event in q.get('hits',[]):
        fr,tag,px,py=event[:4]
        rgb=event[4] if len(event)>4 else '8adfff'
        dt=(j-fr)*F/q.get('_fps',F)
        if dt<0 or dt>42:continue
        d=dt-(event[5] if len(event)>5 else 9)
        if -4<d<23:shine(x,(px,py),rgb,env(d,[(-4,0),(1,1.1),(6,.71),(23,0)]),1.04)
        if dt>23:continue
        k=1.19 if ('灭队' in tag or '头部' in tag) else 1.
        power=env(dt,[(0,1),(3,.62),(8,.25),(14,.07),(22,0)])*k
        x=move(x,(.5,.5),1+.041*power,.012*power*math.sin(dt*2.2+fr),
               -.010*power*math.cos(dt*1.5),.42*power*math.cos(dt*1.8))
        if dt<5:
            pix=round(w*.004*power)
            x[:,:,0]=np.roll(x[:,:,0],pix,axis=1);x[:,:,2]=np.roll(x[:,:,2],-pix,axis=1)
        x=adjust(x,k*env(dt,[(0,.76),(1,1.03),(5,.46),(10,.12),(20,0)]))
    return x
def maskmap(p,W,H,t):
    points=p['mask']
    keys=p.get('shapeKeys')
    if keys:
        j=int(np.searchsorted([k[0] for k in keys],t))
        if j==0:points=keys[0][1]
        elif j==len(keys):points=keys[-1][1]
        else:
            a,b=keys[j-1],keys[j]
            points=np.asarray(a[1])+(np.asarray(b[1])-a[1])*(t-a[0])/(b[0]-a[0])
    m=np.zeros((H,W),'uint8')
    cv.fillPoly(m,[np.round(np.asarray(points)*[W,H]).astype('i')],255)
    return hazy(m,max(1.3,H*.0035)).astype('f')/255
def strata(p,W,H):
    # 在较小的网格上计算光照权重，根据近景轮廓分离远景。保留 HUD 局部。
    y,x=np.mgrid[0:1:180j,0:1:240j].astype('f')
    def oval(px,py,sx,sy):return np.exp(-(((x-px)/sx)**2+((y-py)/sy)**2))
    pt=p['point'];bg=p.get('scene','plain');big=p.get('big',False)
    t=oval(*pt,.45,.38)
    z=(x-.5)**2+(y-.5)**2
    lum=1-(.22 if big else .15)*ease((z-.11)/.4)+.028*t
    adds=np.zeros((*z.shape,3),'f')
    if bg=='blue':
        lum*=.86+.17*oval(*pt,.49,.33)-.072*oval(.32,.37,.13,.20)
        adds+=oval(.62,.40,.27,.18)[...,None]*np.array([24,11,2])
        adds+=oval(.32,.40,.12,.14)[...,None]*np.array([3,10,21])
    if bg=='gold':
        adds+=oval(.28,.25,.30,.185)[...,None]*np.array([3,21,38])
        adds+=oval(.33,.41,.39,.102)[...,None]*np.array([0,5,12])
    return cv.resize(lum,(W,H)),cv.resize(adds,(W,H))
def art(x,p,t,m,lights):
    H,W=x.shape[:2];big=p.get('big',False)
    point=p['point'];scene=p.get('scene','plain')
    color=p.get('color','9be3ff')
    strength=ease((t+(23 if big else 15))/(9 if big else 29))
    y=hazy(x,H*p.get('depth',.00142))
    fg=m.copy()
    if not big:fg=.16+.84*fg
    if p.get('hud'):
        xx,yy=p['hud']
        cv.ellipse(fg,(int(W*xx),int(H*yy)),(int(W*.084),int(H*.042)),0,0,360,.82,-1)
        fg=hazy(fg,H*.0021)
    # 让极近地面、取景界面和远景形成渐变，减少整幅涂抹感。
    fg=np.maximum(fg,(.81*ease((np.arange(H,dtype='f')/H-.68)/.32))[:,None]).astype('f')
    y=cv.blendLinear(x,y,fg,1-fg)
    lum,add=lights
    y=cv.multiply(y,cv.cvtColor((lum+.081*m).astype('f'),cv.COLOR_GRAY2BGR),dtype=cv.CV_8U)
    y=cv.add(y,add,dtype=cv.CV_8U)
    if big:
        # 两层微尘、带遮挡的细光轨和亮度缓变的主光
        arc=np.zeros_like(y);u=max(0,t)/F;col=hexcol(color)
        px,py=point
        theta=math.radians(p.get('angle',-18))
        for j in range(70):
            xx=.5+.47*math.sin(j*1.87+u*.075)
            yy=.53+.42*math.sin(j*2.46-u*.19)
            amount=(.55+.43*math.cos(j+u*3.05))*(1. if j%4 else .54)
            cv.circle(arc,(round(W*xx),round(H*yy)),max(1,round(H*(.00112 if j%4 else .00197))),
                      tuple(float(v) for v in (col*amount*232)),-1,cv.LINE_AA)
        for rail in (0,1):
            for k in range(65):
                a=u*1.79-k*.0205+rail*.079
                X=.40*math.cos(a);Y=-.131*math.sin(a)+rail*.015
                pos=(round(W*(px+X*math.cos(theta)-Y*math.sin(theta))),
                     round(H*py+W*(X*math.sin(theta)+Y*math.cos(theta))))
                tone=col*(1-k/65)**1.4*(251 if not rail else 130)
                if not k:
                    head=pos
                    cv.circle(arc,pos,max(1,round(H/500)),tuple(float(v) for v in tone),-1,cv.LINE_AA)
                else:
                    cv.line(arc,last,pos,tuple(float(v) for v in tone),
                            max(1,round(H/(647 if not rail else 1450))),cv.LINE_AA)
                last=pos
            if not rail:shine(arc,(head[0]/W,head[1]/H),color,.46,.52,p.get('angle',-18))
        arc=cv.addWeighted(arc,1.03,hazy(arc,H*.0038),1.64,0)
        arc=cv.addWeighted(arc,1.,hazy(arc,H*.012),.86,0)
        arc=cv.multiply(arc,cv.cvtColor(1-m*.948,cv.COLOR_GRAY2BGR),dtype=cv.CV_8U)
        y=cv.add(y,arc)
        shine(y,point,color,.88+.25*math.cos(u*3.4),.95,p.get('angle',-18),True)
        edge=p.get('edge')
        if edge:
            f=(1-math.cos(u*2.95))*.5
            shine(y,((1-f)*edge[0]+f*edge[2],(1-f)*edge[1]+f*edge[3]),color,.45,.58,p.get('angle',-18))
    gains={'blue':(1.085,1.022,.982),'purple':(1.04,1.,1.019),'gold':(.979,1.005,1.018),
           'mist':(1.042,1.013,.994),'plain':(1.003,1.007,1.008)}
    y=tint(y,1.085 if big else 1.04,gains[scene],1)
    # 从已审片的蓝银、暖光和三个小动作提炼的六点曲线，可用 tone 在新片减量。
    luts={
      'blue':[[13,70,118,176,215,250],[3,51,99,155,199,249],[2,47,93,157,201,246]],
      'gold':[[2,46,94,147,197,245],[1,48,95,150,197,245],[1,53,101,155,202,246]],
      'purple':[[4,59,115,162,205,251],[0,47,101,155,204,251],[0,39,92,144,195,249]],
      'mist':[[2,57,109,159,207,251],[1,47,100,150,199,248],[0,43,93,145,192,243]],
      'plain':[[0,42,86,132,181,234],[0,46,95,140,193,240],[0,49,101,152,205,247]]}
    table=np.stack([np.interp(np.arange(256),np.linspace(0,255,6),channel)
                    for channel in luts[scene]],axis=1).astype('uint8')
    y=blend(y,cv.LUT(y,table.reshape(1,256,3)),p.get('tone',.8))
    return blend(x,y,strength)


def restore(cap,q,p,W,H):
    # 可选，使用同段录屏的相邻帧修复遮住装饰的提示。坐标单位为源像素。
    spec=p.get('repair')
    if not spec:return None
    l,a,r,b=spec['box'];yy,xx=np.mgrid[a:b,l:r]
    grid=np.c_[xx.ravel(),yy.ravel()]
    def kfun(u,v):
        d=((u[:,None]-v[None])**2).sum(2)
        return .5*d*np.log(np.maximum(d,1.))
    def align(frame,pts):
        raw=fetch(cap,frame);src=np.array(pts,dtype=float);ref=src[:,:2]
        aff=np.c_[np.ones(len(ref)),ref]
        M=np.block([[kfun(ref,ref)+np.eye(len(ref))*12,aff],[aff.T,np.zeros((3,3))]])
        weights=np.linalg.solve(M,np.vstack([src[:,2:],np.zeros((3,2))]))
        pos=(np.c_[kfun(grid,ref),np.ones(len(grid)),grid]@weights).reshape(*xx.shape,2).astype('f')
        return cv.remap(raw,pos,None,cv.INTER_CUBIC),pos,raw.shape[:2]
    bottom,_,shape=align(*spec['base']);top,uv,_=align(*spec['top'])
    left,down=spec['bound']
    m=(ease((down-uv[...,1])/6)*ease((uv[...,0]-left)/6))[...,None]
    patch=np.zeros((*shape,4),'uint8')
    patch[a:b,l:r,:3]=m*top+(1-m)*bottom
    patch[a:b,l:r,3]=255*ease((xx-l)/7)*ease((r-xx)/6)*ease((yy-a)/10)*ease((b-yy)/6)
    v=framefit(patch,q,W,H);y,x=np.where(v[:,:,3]>0)
    require(len(y),'修补区域已出画')
    sl=np.s_[y.min():y.max()+1,x.min():x.max()+1]
    return sl,v[sl][:,:,:3].copy(),v[sl][:,:,3:4].astype('f')/255
def decorate(q,frames,W,H,rough,patch):
    p=q.get('pose');m=None;lights=None;prev=None;grade=None
    for j,base in enumerate(frames):
        if rough:
            yield base.copy();continue
        x=base.copy()
        if p:
            dt=(j-p['at'])*F/q.get('_fps',F);big=p.get('big',False)
            if patch is not None and dt>=-5:
                sl,img,alpha=patch;amt=alpha*ease((dt+5)/5)
                x[sl]=img*amt+x[sl]*(1-amt)
        if q.get('sharpen'):
            x=cv.addWeighted(x,1.16,cv.GaussianBlur(x,(3,3),.95),-.16,0)
        if q.get('combat') and q.get('grade'):
            if grade is None:grade=combat.grade_map(x)
            x=cv.transform(cv.LUT(x,grade[1]),grade[0])
        elif q.get('grade') or 'gain' in q:
            x=tint(x,1.145,tuple([q.get('gain',1.042)]*3),-1)
        if q.get('gamma'):
            x=cv.LUT(x,(255*(np.arange(256)/255.)**(1/q['gamma'])).round().astype('uint8'))
        if q.get('hitFx') and not q.get('_aePlate'):
            x=combat.strike(x,q,j,move,shine) if q.get('combat') else punch(x,q,j)
        if p and q.get('poseFx') and dt>=-45:
            if dt>=(-23 if big else -15):
                if lights is None:lights=strata(p,W,H)
                if m is None or p.get('shapeKeys'):m=maskmap(p,W,H,dt)
                x=art(x,p,dt,m,lights)
            v=env(dt,[(-36,0),(-24,.18),(-14,1),(-5,.52),(6,.19),(20,0)])
            if v>0:
                x=adjust(hazy(x,v*H*.0032),v*(1.40 if big else 1.11))
                if prev is not None:x=blend(x,prev,.18*v)
            if big:
                pre=env(dt,[(-45,0),(-41,.49),(-38,0),(-28,0),(-23,.32),(-17,1),(-9,.17),(0,0)])
                if pre>0:x=adjust(x,.65*pre)
                if dt>=-43:
                    amp=pre*.011+(.00083 if dt>-15 else 0)
                    x=move(x,p['point'],1+amp*3,amp*math.sin(dt*1.1),amp*math.cos(dt*.82))
        prev=x
        yield x
def transition(x,before,after,q,entry,dt,H):
    style=entry['in'];v=ease(1-abs(dt+.5)/(11 if style=='same' else 14))
    if entry.get('combat') and style=='zoom':
        return combat.sweep(x,q,entry,dt,move,blend)
    if style=='dark':
        op=env(dt,[(-16,0),(-8,.24),(-2,.95),(-1,1),(1,1),(7,.45),(18,0)])
        return cv.convertScaleAbs(x,alpha=1-op)
    if v<=0:return x
    if style=='same':
        y=blend(x,blend(before,after,.5),.58*v)
        return adjust(hazy(y,H*.009*v),v*.31)
    if style=='light':
        y=hazy(x,5*v*H/1440)
        z=adjust(y,.97*v)
        shine(z,(.49+.029*dt,.47),'ffcd89',1.85*v,6.,-24)
        return blend(z,np.full_like(x,(237,249,255)),v**3*.91)
    if style in ('pan','zoom') and -3<=dt<3:
        x=blend(x,blend(before,after,.5),.78*ease(1-abs(dt+.5)/3))
    if style=='pan':
        x=move(x,(.5,.5),1+.30*v,(-1 if dt<0 else 1)*v*.13,0)
        w=max(1,round(x.shape[1]*.158*v**2))
        return adjust(cv.blur(x,(w,1)),.21*v)
    point=q.get('exitPoint',[.63,.62]) if dt<0 else entry.get('entryPoint',[.63,.62])
    z=1+v**3*1.32;y=move(x,point,z,0,.019*v*math.sin(dt*.62))
    # 在几何级数的位移上反复平均，避免少量大跨度采样形成多重轮廓。
    for j in range(6):
        y=blend(y,move(y,point,1+.0058*(2**j)*v*v),.5)
    return adjust(hazy(y,H*.004*v**2),.39*v)
def whole(rows,N,W,H,flow,rough,start):
    motion=Motion(W,H) if flow else None
    for pos,q,file,r,t in rows:
        if pos+len(t)<=start:continue
        cap=cv.VideoCapture(str(file))
        try:
            fix=restore(cap,q,q.get('pose',{}),W,H) if not rough else None
            source=baseframes(cap,q,r,t,W,H,flow,rough,motion)
            for j,x in enumerate(decorate(q,source,W,H,rough,fix)):yield pos+j,q,j,x
        finally:cap.release()
def finalframes(rows,N,W,H,flow,rough,fade,lo=0,fps=F):
    raw=iter(whole(rows,N,W,H,flow,rough,max(0,lo-2)))
    first=next(raw);buffer=[first,first,first]
    for _ in range(2):buffer.append(next(raw,buffer[-1]))
    cuts=[(k,q) for k,q,_,_,_ in rows[1:] if q.get('in','cut')!='cut' and not q.get('_aePlate')]
    opening=round(rows[0][1].get('opening',0)*fps)
    stretch=rows[0][1].get('combat')
    if rows[0][1].get('_aePlate'):opening=0
    beats=[k+h[0] for k,q,_,_,_ in rows if q.get('bars') for i,h in enumerate(q.get('hits',[]))
           if 'impactIndices' not in q or i in q['impactIndices']]
    for f in range(first[0],N):
        frame,q,j,x=buffer[2]
        require(f==frame,'内部时序错误')
        x=x.copy()
        for at,enter in cuts:
            d=(f-at)*F/fps
            if -16<=d<=18:
                if rough:x=hazy(x,2.5*ease(1-abs(d+.5)/5))
                else:x=transition(x,buffer[0][3],buffer[4][3],q,enter,d,H)
        if not rough:
            if f<opening and stretch:
                x=combat.opening(x,f/opening,hazy if q.get('motionBlur',True) else lambda img,_:img)
            elif f<opening:
                a=1-ease(f/opening)
                x=adjust(hazy(tint(x,1-.62*a),H*.008*a),-2.1*a)
            bars=max([.0]+[env((f-b)*F/fps,[(-44,0),(-15,.73),(-3,1),(8,1),(36,0)]) for b in beats])
            p=q.get('pose')
            extra=.027*ease(((j-p['at'])*F/fps+26)/28) if q.get('bars') and p and p.get('big') else 0
            reveal=.5*(1-ease(f/max(1,round(opening*64/93)))) if opening and not stretch else 0
            k=round(H*max(reveal,(.054 if q.get('combat') else .101)*bars,extra))
            if k>0:x[:k]=0;x[-k:]=0
        if fade>0 and N-f<=fade*fps:x=cv.convertScaleAbs(x,alpha=ease((N-1-f)/(fade*fps)))
        if f>=lo:yield x
        buffer.pop(0);buffer.append(next(raw,buffer[-1]))
def master_filter(file):
    # Measure the mixed track, not the individual stems. Preserve true silence,
    # short stings and the 48 kHz sample clock, including fractional timelines.
    spec='loudnorm=I=-14:LRA=11:TP=-2.2'
    args=cmd('-loglevel','info','-i',file,'-af',spec+':print_format=json','-f','null','-')
    proc=sp.run(args,stdout=sp.DEVNULL,stderr=sp.PIPE,creationflags=render_device.HIDE)
    require(not proc.returncode,'音频响度测量失败，请检查工作台内置的 FFmpeg。')
    log=proc.stderr.decode('utf8','replace')
    try:
        data=json.loads(log[log.rindex('{'):log.rindex('}')+1])
        i,lra,tp,thresh,offset=[float(data[k]) for k in ('input_i','input_lra','input_tp','input_thresh','target_offset')]
    except (KeyError,ValueError):
        raise ValueError('无法读取响度检测结果。') from None
    if not all(math.isfinite(n) for n in (i,lra,tp,thresh,offset)) or i < -55:
        return []
    spec+=f':measured_I={i}:measured_TP={tp}:measured_LRA={lra}:measured_thresh={thresh}:offset={offset}:linear=true'
    return ['-af',spec+',aresample=48000','-ar',SR]

def render(root,source,out,o):
    plan=readjson(source)
    fps=plan_rate(plan)
    def at(f):return sample(f,fps)
    N,rows,events=valplan(root,plan)
    if getattr(o,'ae_plate',False) and not o.rough:
        for _,shot,_,_,_ in rows:shot['_aePlate']=True
    w,h=plan.get('size',[1920,1080]);H=o.height or h;W=round(w/h*H/2)*2
    check_canvas(W,H)
    require(W>=320 and H>=240 and H%2==0,'使用偶数高度，宽高至少 320×240')
    lo,hi=o.frames or (0,N)
    require(0<=lo<hi<=N,'检查导出区间')
    directory(out);dump(out/'plan.json',plan)
    with (out/'标记.csv').open('x',encoding='utf-8-sig',newline='') as z:
        wt=csv.writer(z);wt.writerow(['成片帧','秒','事项','素材','源秒'])
        wt.writerows([[f,round(f/fps,5),tag,name,src] for f,tag,name,src in events])
    print('时间线',N,'帧，区间',lo,hi,'尺寸',W,H,flush=True)
    with ExitStack() as stack:
        if at(N)>SR*30:
            required=at(N)*(6*8+(6 if o.stems else 1)*4)
            require(shutil.disk_usage(out).free>required,'工作盘空间不足以分块混音并保存音轨')
        audio=mix(root,plan,rows,N,out,o.stems,o.rough,stack)
        wav(out/'mix.wav',audio[at(lo):at(hi)]);del audio
    v=out/'movie.mp4';q=19 if o.rough else 15
    audio_flags=master_filter(out/'mix.wav') if plan.get('masterAudio') and not o.rough else []
    saved={int(i) for f,_,_,_ in events for i in (f-1,f,f+1,f+11,f+54)}
    @render_device.retry_cpu
    def encode():
        codec=render_device.encoder(ffmpeg(),W,H,q,'veryfast' if o.rough else 'fast',6)
        flags=cmd('-f','rawvideo','-pixel_format','bgr24','-s',f'{W}x{H}','-r',fps,'-i','-',
                  '-i',out/'mix.wav','-map','0:v:0','-map','1:a:0','-filter_threads',3,
                  '-vf','scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p',
                  *codec,'-g',120,'-color_primaries','bt709','-color_trc','bt709','-colorspace','bt709',
                  *audio_flags,'-c:a','aac','-b:a','288k','-movflags','+faststart',v)
        enc=sp.Popen(flags,stdin=sp.PIPE,creationflags=render_device.HIDE)
        pipe_failed=False
        try:
            for i,frame in enumerate(finalframes(rows,N,W,H,not o.nearest,o.rough,plan.get('fade',0),lo,fps),start=lo):
                if i>=hi:break
                if i<lo:continue
                proof=out/f'F{i:05d}.jpg'
                if o.proofs and i in saved and not proof.exists():
                    jpg(proof,cv.resize(frame,(768,round(H*768/W))))
                try:enc.stdin.write(memoryview(np.ascontiguousarray(frame)))
                except OSError:
                    # Windows can report EINVAL instead of EPIPE after an encoder exits.
                    pipe_failed=True
                    break
                if (i-lo)%240==0:print(i,flush=True)
        finally:
            try:enc.stdin.close()
            except OSError:pipe_failed=True
            status=enc.wait()
        if status or pipe_failed:
            v.unlink(missing_ok=True)
            render_device.encoding_error(codec,'编码失败')
    encode()
    a,b,r,n=info(v)
    require((a,b,n)==(W,H,hi-lo) and abs(r-fps)<.005,'尺寸、帧数或帧率不符')
    call('-xerror','-i',v,'-map','0:v:0','-map','0:a:0','-f','null','-')
    level,rms=verify_audio(v,(hi-lo)/fps)
    if o.stems and lo==0 and hi==N:bridge(root,rows,events,plan,out,N)
    print('解码通过',v,n,'帧，AAC 峰值',round(level,4),'，开头与结尾 0.2 秒均方根',rms)

def bridge(root,rows,events,plan,out,N):
    # 含原片相对路径、逐帧时间重映射、分轨和标记。只在空 AE 工程中主动运行。
    def link(src):
        try:return Path(os.path.relpath(src,out)).as_posix()
        except ValueError:return src.as_posix()
    scene=[dict(f=link(file),a=i,crop=q.get('crop',[.5,.5]),sec=[round(float(t),8) for t in ts])
           for i,q,file,r,ts in rows]
    data=dict(fps=plan_rate(plan),size=plan.get('size',[1920,1080]),n=N,clips=scene,marks=[item[:2]for item in events])
    jsx=r'''(function(){
var data=__DATA__,home=File($.fileName).parent,project=app.project;
if(project&&(project.file||project.numItems))throw Error("请用空项目运行。已有工程未操作。");
var target=File(home.fsName+"/Montage_Base.aep");
if(target.exists)throw Error("Montage_Base.aep 已存在，请保留旧版。");
if(!project)project=app.newProject();
var W=data.size[0],H=data.size[1],N=data.n,D=N/data.fps;
var srcFolder=project.items.addFolder("01  原录屏"),soundFolder=project.items.addFolder("02  声音");
var pool={};
function importOne(n,folder){
 if(pool[n])return pool[n];
 var a=File((/^([a-z]:\/|\/)/i.test(n)?"":home.fsName+"/")+n);
 if(!a.exists)throw Error("离线 "+n);
 var f=project.importFile(new ImportOptions(a));if(folder)f.parentFolder=folder;pool[n]=f;return f;
}
function comp(s){return project.items.addComp(s,W,H,1,D,data.fps);}
var shots=comp("01  底剪与源片时间重映射"),main=comp("00  主时间线  ·  待精修");
for(var j=0;j<data.clips.length;j++){
 var q=data.clips[j],s=importOne(q.f,srcFolder),v=shots.layers.add(s),t=q.a/data.fps;
 v.name=("0"+(j+1)).slice(-2)+"  "+s.name;v.startTime=t;v.inPoint=t;
 if(v.hasAudio)v.audioEnabled=false;
 v.timeRemapEnabled=true;v.outPoint=(q.a+q.sec.length)/data.fps;
 var tr=v.property("ADBE Time Remapping");while(tr.numKeys>1)tr.removeKey(tr.numKeys);
 var times=[];for(var k=0;k<q.sec.length;k++)times.push((k+q.a)/data.fps);
 tr.setValuesAtTimes(times,q.sec);
 var z=Math.max(W/s.width,H/s.height);
 var tg=v.property("ADBE Transform Group");
 tg.property("ADBE Scale").setValue([100*z,100*z]);
 tg.property("ADBE Position").setValue([W/2+(.5-q.crop[0])*(z*s.width-W),H/2+(.5-q.crop[1])*(z*s.height-H)]);
 if(Math.abs(tr.valueAtTime(t,false)-q.sec[0])>.001)throw Error("源时间不符 "+v.name);
}
var base=main.layers.add(shots);if(base.hasAudio)base.audioEnabled=false;base.name="源片底剪   /   在这里加效果";
var arr=["music","game","switch","page","impact"];
for(var i=0;i<arr.length;i++){
 var a=main.layers.add(importOne(arr[i]+".wav",soundFolder));a.name="音频   /   "+arr[i];a.audioEnabled=true;
}
var ref=main.layers.add(importOne("movie.mp4"));ref.name="代码输出对照   /   默认关闭";
ref.enabled=false;ref.audioEnabled=false;ref.guideLayer=true;
ref.property("ADBE Transform Group").property("ADBE Scale").setValue([100*W/ref.source.width,100*H/ref.source.height]);
for(i=0;i<data.marks.length;i++){
 var m=data.marks[i],mr=new MarkerValue(m[1]);main.markerProperty.setValueAtTime(m[0]/data.fps,mr);
}
main.comment="剪点与声轨可编辑。代码光效已烘焙在对照视频中，AE 原生精修需另建图层。";
main.openInViewer();main.time=0;project.save(target);
})();'''
    with (out/'Montage_Base.jsx').open('x',encoding='utf-8-sig') as f:
        f.write(jsx.replace('__DATA__',json.dumps(data,ensure_ascii=True,separators=(',',':'))))


def hero(root,out):
    # 只用于原文件的可复验样例。文件改名或换盘无妨，重新转码需要重新对帧。
    want=[
        (27316465,'89f2579b1e72c921'), # 6月6日 (1).mp4
        (12210401,'de6b68437d8ad430'), # 6月29日(1).mp4
        (60279993,'a31e373effc33ecd'), # 6月29日.mp4
        (140129765,'2327d2646f8ad433'), # 12月2日-1.mp4
        (224121486,'6539a8181adb96e6'), # AW1-1.mp4
        (34884248,'fefd9508c895f1a1'), # 7月3日.mp4
        (230046641,'11a2cc16dac906a6'), # 12月6日 (3)(1)-1.mp4
        (424445383,'7493b51db3c1408e'), # Desktop 2026.07.28 - 12.55.06.03.DVR.mp4
        (58697597,'279097876cc96bfb'), # 7月19日.mp4
        (59193678,'b9bbcfe64035e5c9'), # hero.mp4
    ]
    got={};sizes={a for a,b in want}
    for f in root.rglob('*'):
        if f.suffix.lower() not in VEXT or not f.is_file() or not f.resolve().is_relative_to(root):continue
        size=f.stat().st_size
        if size in sizes:
            h=hashlib.sha256()
            with f.open('rb') as z:
                for data in iter(lambda:z.read(1<<20),b''):h.update(data)
            got[(size,h.hexdigest()[:16])]=f.relative_to(root).as_posix()
    require(all(k in got for k in want),'原案例文件缺少或已转码。请按新片流程建表，缺少序号 '+str([j+1 for j,k in enumerate(want) if k not in got]))
    files=[got[k] for k in want]
    poses={
        'E':(448,512/60,45,'mist',[8.165,8.85],(331,151),[(249,91),(287,99),(328,118),(344,114),(428,123),(428,165),(355,142),(428,202),(428,230),(333,170),(280,126)]),
        'B':(1744,4956/120,48,'gold',[40.395,41.63],(254,203),[(0,308),(157,247),(288,198),(428,138),(428,164),(294,222),(55,321),(0,321)]),
        'F':(2176,716/60,44,'purple',[11.548,12.33],(329,168),[(275,235),(278,202),(299,169),(341,124),(382,98),(384,108),(360,145),(365,161),(350,163),(321,202),(289,231)]),
        'C':(2776,6786/60,44,'plain',[112.79,113.34],(260,182),[(250,102),(249,134),(258,149),(265,141),(262,164),(295,187),(304,154),(319,146),(325,202),(428,218),(428,321),(345,305),(300,236),(255,239),(256,216),(279,207),(250,191),(246,169),(238,154),(241,125)]),
        'A':(3280,1202/60,45,'blue',[19.665,20.36],(280.442,197.06),[(158,235),(196,215),(250,201),(261,186),(257,177),(293,175),(396,148),(422,158),(411,177),(331,200),(370,226),(428,282),(428,321),(284,321),(271,273),(272,248),(251,239),(260,226),(300,231),(276,208),(242,217),(195,232)])
    }
    plan=dict(size=[1920,1440],music=files[9],speed=1.15,tail=3280,introRepair=True,wet=.12,fade=1.,shots=[])
    ends=[0,544,688,817,1072,1408,1552,1888,2256,2458,2512,2667,2848,3100,3624]
    entries=['','zoom','pan','same','dark','light','same','zoom','light','same','pan','same','zoom','same']
    centers={544:((1364,592),(1350,1080)),1888:((1169,904),(993,730)),2848:((1195,645),(1250,983))}
    groups=[0,1,1,1,2,3,3,4,5,5,6,6,7,7]
    def shot(i,start,hits,act=''):
        j=len(plan['shots']);g=groups[j];lo=ends[j]
        x=852/1920 if g==0 else .5;y=[1153,1153,1060,1060,1152,1060,1060,1152][g]/1440
        rgb=['b875ff','ffba44','ff9656','ff852e','8edaff','ff7696','ff6297','a084ff'][g]
        q={'file':files[i],'n':ends[j+1]-lo,'in':entries[j],'src':start,'gamma':[1.075,1.05,1.15,1.035,1.07,1.04,1.055,1.13][g],
           'hits':[[fr-lo,txt,x,y,rgb,13 if g==6 else 9] for fr,txt in hits]}
        # The bundled demonstration requests its own look explicitly.
        q.update(blur=1,grade=True,sharpen=True,hitFx=True,poseFx=True,bars=True,accentSound=True)
        if not j:q['opening']=93/F
        if g==0:q['crop']=[428/640,.5]
        if lo in centers:
            a,b=centers[lo]
            plan['shots'][-1]['exitPoint']=[a[0]/1920,a[1]/1440]
            q['entryPoint']=[b[0]/1920,b[1]/1440]
        if act:
            at,s,lead,scene,sound,point,poly=poses[act]
            p=dict(at=at-lo,src=s,lead=lead,scene=scene,sound=sound,big=act in 'AB',
                   hold=act!='B',tail=.0068 if act=='B' else .001,point=[point[0]/428,point[1]/321],
                   mask=[[round(v/428,5),round(w/321,5)] for v,w in poly],hud=[x,y-.03])
            if act=='A':
                p.update(color='69caff',angle=-16.8,edge=[.668,.596,.884,.523],repair={"box":[1203,842,1361,900],"base":[1198,[[1199,900,1395,807],[1244,839,1447,789],[1283,930,1375,846],[1293,894,1418,832],[1314,862,1445,821],[1312,843,1461,814],[1316,929,1391,859],[1272,830,1468,795],[1320,903,1415,848],[1345,839,1484,828],[1359,843,1471,839],[1359,862,1449,851],[1359,874,1448,860],[1353,895,1423,857],[1315,895,1423,837],[1246,900,1404,823],[1210,854,1431,788],[1196,871,1410,796],[1339,868,1446,848],[1322,874,1436,843],[1330,872,1440,845],[1347,866,1447,849],[1346,892,1437,853],[1358,881,1443,856],[1336,894,1436,847],[1305,897,1417,835],[1315,901,1417,838],[1351,887,1441,855]]],"top":[1200,[[1200,900,1246,840],[1244,839,1306,799],[1306,855,1346,830],[1312,843,1359,819],[1272,830,1340,799],[1359,843,1392,832],[1359,862,1392,851],[1353,894,1374,872],[1258,885,1297,840],[1210,853,1280,802],[1196,871,1259,821],[1283,930,1288,885],[1293,894,1331,850],[1320,903,1348,865]]],"bound":[1244,852]})
            if act=='B':p.update(color='ffc475',angle=-21.5,edge=[.31,.81,.85,.506])
            q['pose']=p
            del q['src']
        plan['shots'].append(q)
    end='击败 · 灭队';down='击倒'
    shot(0,0,[(134,'命中头部击倒'),(258,down),(403,end)],'E')
    shot(1,160/60-96*1.15/60,[(640,'53 米击倒')])
    shot(2,4.20,[(784,'79 米击倒')])
    shot(2,16.8025,[(976,end)])
    shot(3,11.61,[(1192,'远距击倒'),(1296,down),(1369,end)])
    shot(4,13.34,[(1504,'远距击倒')])
    shot(4,0,[(1590,end)],'B')
    shot(5,0,[(1920,down),(2092,end)],'F')
    shot(6,38.26-160*1.15/60,[(2325,down),(2416,'命中头部击败')])
    shot(6,40.445,[])
    shot(7,107.16,[(2572,down)])
    shot(7,0,[(2695,end)],'C')
    shot(8,6.12,[(2992,down),(3070,'再击倒')])
    shot(8,0,[(3208,end)],'A')
    valplan(root,plan);dump(out,plan)
    print('已匹配 9 条原片和 HERO 原曲。请执行 render。')
def main():
    a=argparse.ArgumentParser()
    sub=a.add_subparsers(dest='mode',required=True)
    def putargs(name,*args):
        b=sub.add_parser(name)
        for key in args:b.add_argument(key,type=Path)
        return b
    s=putargs('scan','source','out');s.add_argument('--music',type=Path)
    s.add_argument('--start',type=float,default=0);s.add_argument('--end',type=float)
    s.add_argument('--step',type=float,default=.50)
    b=putargs('beats','source','out');b.add_argument('--start',type=float,default=0)
    b.add_argument('--length',type=float,default=180)
    putargs('hero','source','out')
    v=putargs('render','source','plan','out')
    v.add_argument('--height',type=int);v.add_argument('--frames',type=int,nargs=2)
    for option in ['stems','nearest','proofs','rough']:v.add_argument('--'+option,action='store_true')
    o=a.parse_args();root=o.source.resolve()
    require(root.exists(),'输入不存在')
    if o.mode=='scan':
        require(o.step>0 and o.start>=0,'扫描区间或步长错误')
        scan(root,directory(o.out),o.music.resolve() if o.music else None,o.start,o.end,o.step)
    elif o.mode=='beats':music_peaks(root,o.start,o.length,directory(o.out))
    elif o.mode=='hero':hero(root,o.out)
    else:render(root,o.plan,o.out.resolve(),o)
if __name__=='__main__':main()
