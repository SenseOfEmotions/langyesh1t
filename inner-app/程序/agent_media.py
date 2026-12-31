"""Read-only media probes for the editor. Requests are created by the host, never by a model."""
from pathlib import Path
from io import BytesIO
import base64
import shutil
import cv2, numpy as np, av, json, sys, math, os, subprocess, wave
from PIL import Image,ImageDraw,ImageFont
from scipy.signal import find_peaks

cv2.setNumThreads(2)
def spans(mask,times,stop,minimum):
    result=[]
    for a,b in np.flatnonzero(np.diff(np.r_[0,mask,0])).reshape(-1,2):
        start=times[a]
        end=times[b] if b<len(times) else stop
        if end-start>=minimum:result.append([round(float(start),3),round(float(end),3)])
    return result

def sound(req,source,start,duration,dest):
    rate=16000
    part=dest/'sound.s16'
    args=[req['ffmpeg'],'-nostdin','-v','error','-y','-protocol_whitelist','file,pipe','-ss',str(start),'-i',str(source),'-t',str(duration),'-map','0:a:0','-ac','1','-ar',str(rate),'-f','s16le',str(part)]
    p=subprocess.run(args,capture_output=True,creationflags=subprocess.CREATE_NO_WINDOW,timeout=1800)
    if p.returncode:raise ValueError('无法解码音轨，请检查源素材。')
    if part.stat().st_size<640:
        part.unlink()
        return {'present':True,'seconds':0,'rmsDb':-100,'peakDb':-100,'onsets':[],'silence':[]}
    samples=np.memmap(part,dtype='<i2',mode='r')
    seconds=len(samples)/rate;frames=len(samples)//320
    # Short-time energy, low frequency attacks, spectral flux and silent regions.
    loud=[];flux=[];peak=0;previous=None;clipped=0
    for i in range(0,frames,4000):
        print('audio',i,flush=True)
        x=samples[i*320:min(i+4000,frames)*320].astype(np.float32).reshape(-1,320)/32768.
        peak=max(peak,float(abs(x).max()));clipped+=int((abs(x)>.998).sum())
        loud.append((x*x).mean(axis=1))
        spec=np.log1p(20*abs(np.fft.rfft(x*np.hanning(320),axis=1)))
        diff=np.diff(spec,axis=0,prepend=spec[:1] if previous is None else previous)
        previous=spec[-1:]
        flux.append(np.maximum(0,diff[:,:100]).mean(axis=1)+np.maximum(0,diff[:,1:6]).mean(axis=1)*.7)
    curve=np.concatenate(loud);a=np.concatenate(flux);times=np.arange(len(a))*.02+start
    db=10*np.log10(np.maximum(curve,1e-10))
    points=find_peaks(a,distance=9,prominence=max(.04,float(a.std()*.85)))[0]
    points=[int(i) for i in points if db[i]>-45]
    ranked=sorted(points,key=lambda i:-a[i])[:min(96,int(seconds*3)+4)]
    info={'present':True,'seconds':round(seconds,3),'rmsDb':round(float(10*np.log10(max(float(curve.mean()),1e-10))),2),
          'peakDb':round(20*math.log10(max(peak,1e-5)),2),'clippedFraction':round(clipped/len(samples),6),
          'onsets':[round(float(times[i]),3) for i in sorted(ranked)],
          'accents':[round(float(times[i]),3) for i in ranked[:10]],
          'silence':spans(db < -47,times,start+seconds,.28)[:100]}
    if len(points)>=5:
        dif=np.diff(times[points]);dif=dif[(dif>.25)&(dif<1.05)]
        if len(dif)>=4:
            hist,edges=np.histogram(dif,bins=np.arange(.25,1.09,.04))
            k=int(hist.argmax())
            if hist[k]/len(dif)>.28:info['pulseBpmEstimate']=round(60/(edges[k]+.02))
    weights=None
    if req.get('speech') and info['rmsDb']>-55:
        binary=Path(req['whisper'])
        if binary.is_file():
            weights=next((binary.parent/name for name in ['ggml-large-v3-turbo-q5_0.bin','ggml-small-q5_1.bin','ggml-base-q5_1.bin'] if (binary.parent/name).is_file()),None)
        if weights is None:
            info['transcriptIssue']='本机缺少语音转写组件，已保留音轨和节拍分析。'
    if weights:
        # Chunked, timestamped recognition. No caller-supplied command lines.
        transcript=[]
        local=dest/'speech-model.bin'
        info['speechModel']=weights.stem
        try:os.link(weights,local)
        except OSError:shutil.copyfile(weights,local)
        for n in range(0,len(samples),rate*450):
            print('speech',n,flush=True)
            with wave.open(str(dest/'speech.wav'),'wb') as w:
                w.setnchannels(1);w.setsampwidth(2);w.setframerate(rate);w.writeframes(samples[n:n+rate*450].tobytes())
            cmd=[str(binary),'-m','speech-model.bin','-f','speech.wav','-l','zh','-t','6','-ng','-sns','-ml','22','-oj','-of','speech']
            proc=subprocess.run(cmd,cwd=dest,capture_output=True,creationflags=subprocess.CREATE_NO_WINDOW,timeout=900)
            if proc.returncode or not (dest/'speech.json').exists():
                info['transcriptIssue']='语音转写组件未能完成。';break
            # Whisper can split a multibyte character at the segment length boundary.
            try:
                rows=json.loads((dest/'speech.json').read_text('utf8'))['transcription']
            except (UnicodeError,ValueError,KeyError):
                (dest/'speech.json').unlink(missing_ok=True)
                pos=cmd.index('-ml')
                retry=subprocess.run(cmd[:pos]+cmd[pos+2:],cwd=dest,capture_output=True,creationflags=subprocess.CREATE_NO_WINDOW,timeout=900)
                try:
                    rows=json.loads((dest/'speech.json').read_text('utf8'))['transcription']
                except (OSError,UnicodeError,ValueError,KeyError):
                    info['transcriptIssue']='本段转写格式异常，已保留音轨和节拍分析。'
                    break
            for row in rows:
                t=row['text'].strip()
                if t and not t.startswith(('(','[','（','【')):
                    transcript.append({'start':round(start+n/rate+row['offsets']['from']/1000,3),
                        'end':round(min(start+seconds,start+n/rate+row['offsets']['to']/1000),3),'text':t})
            (dest/'speech.json').unlink()
        local.unlink(missing_ok=True)
        (dest/'speech.wav').unlink(missing_ok=True)
        info['speech']=transcript
    del samples
    part.unlink()
    return info

def thumbnail(frame,width=480,height=550):
    fit=min(width/frame.width,height/frame.height)
    return frame.reformat(width=max(2,round(frame.width*fit)),height=max(2,round(frame.height*fit)),format='rgb24').to_ndarray()

class LocalAction:
    """One example of a local change. Never infer the subject or a defect from a pixel delta."""
    def __init__(self,anchors):
        self.anchors=anchors
        self.last=None
        self.triplet=None
        self.best=0
        self.pending=None

    def feed(self,t,frame,diff,fraction):
        # Keep only the preceding decoder frame and a few small RGB thumbnails.
        # A cut/flash is not evidence that an object moved through the cut.
        prior=self.last
        self.last=(t,frame)
        if not prior or t<=prior[0] or t-prior[0]>.36 or fraction>.50:
            self.pending=None
            return
        if self.pending and t>self.pending[1][0]:
            self.triplet=[*self.pending,(t,thumbnail(frame,384,300))]
            self.pending=None
        if fraction<.002 or fraction>.32:
            return
        score=float(np.mean(diff))*(1.0-fraction)
        if self.anchors and min(abs(t-a) for a in self.anchors)<.28:
            score*=2
        if score>max(.18,self.best*1.10):
            self.best=score
            self.pending=[(prior[0],thumbnail(prior[1],384,300)),(t,thumbnail(frame,384,300))]

def contact_cell(im):
    w,h=480,300
    pic=Image.fromarray(im)
    # Reveal small title cards inside letterboxed mobile captures.
    if pic.height>pic.width:
        rows=np.where(im.max(axis=(1,2))>20)[0]
        if len(rows) and pic.height*.12<rows[-1]-rows[0]<pic.height*.66:
            pic=pic.crop((0,max(0,int(rows[0])-5),pic.width,min(pic.height,int(rows[-1])+6)))
    pic.thumbnail((w-4,h),Image.Resampling.LANCZOS)
    cell=Image.new('RGB',(w,h),(15,19,25))
    cell.paste(pic,((w-pic.width)//2,(h-pic.height)//2))
    return cell

def previous_pair(previous,view,shape):
    """Only compare equal source timestamps from two encoded passes of this task."""
    if not previous or previous.get('shape')!=shape:return None
    seconds=previous['seconds']
    cols=3 if len(seconds)>4 else min(len(seconds),2)
    if not 1<=len(seconds)<=12:return None
    current={round(t,3):pic for t,pic in view}
    stamp=next((t for t in previous['targets'] if t in seconds and t in current),None)
    if stamp is None:return None
    with Image.open(BytesIO(base64.b64decode(previous['jpeg'],validate=True))) as old:
        if old.width<cols*480 or old.height<math.ceil(len(seconds)/cols)*326:return None
        idx=seconds.index(stamp)
        x=idx%cols*480;y=idx//cols*326
        return [(stamp,old.crop((x,y,x+480,y+300))),(stamp,contact_cell(current[stamp]))]

def contact(frames,dest,page=0,strip=None,paired=False):
    columns=3 if len(frames)>4 else min(len(frames),2)
    w,h=480,300
    base=(h+26)*math.ceil(len(frames)/columns)
    sheet=Image.new('RGB',(w*columns,base+(254 if strip else 0)),(15,19,25))
    draw=ImageDraw.Draw(sheet)
    try: font=ImageFont.truetype('consola.ttf',17)
    except: font=ImageFont.load_default()
    for i,(t,im) in enumerate(frames):
        x=i%columns*w;y=i//columns*(h+26)
        sheet.paste(contact_cell(im),(x,y))
        draw.text((x+9,y+h+1),f'{i+1:02d}   {t:.3f} s',font=font,fill=(159,236,219))
    if strip:
        cell=sheet.width//len(strip)
        draw.line((0,base,sheet.width,base),fill=(90,115,133),width=2)
        for i,(t,im) in enumerate(strip):
            pic=im if paired else Image.fromarray(im)
            pic.thumbnail((cell-4,220),Image.Resampling.LANCZOS)
            sheet.paste(pic,(cell*i+(cell-pic.width)//2,base+4+(220-pic.height)//2))
            role=('A PREVIOUS','B CURRENT')[i] if paired else ('-','*','+')[i]
            draw.text((cell*i+8,base+226),f'{role}  {t:.3f} s',font=font,fill=(255,216,131))
    sheet.save(dest/('frames.jpg' if not page else f'frames-{page}.jpg'),quality=91,subsampling=0)
    return [round(t,3) for t,_ in frames]

def video(req,container,v,start,end,dest):
    v.thread_type='AUTO';v.thread_count=5
    rate=float(v.average_rate or v.guessed_rate or 30)
    origin=float((v.start_time or 0)*v.time_base)
    quick=req.get('focusOnly') and req.get('focus') and not req.get('review') and not req.get('sampleTimes')
    seek=start
    if quick:
        seek=max(start,min(req['focus'])-max(.5,2/rate))
    if seek>.05:
        try:container.seek(int((seek+origin)/float(v.time_base)),stream=v,backward=True)
        except Exception:pass
    duration=end-start
    interval=0 if req.get('review') or req.get('focus') or duration<=65 else min(1.,max(.09,duration/6000))
    next_t=start;prev=None;times=[];gray=[];delta=[];motion=[];flat=[];colors=[];black=[]
    anchor=None;anchor_time=start;idle=[]
    idx=0;last=-1;regress=0;view=[];seen=0
    sample_times=req.get('sampleTimes') or []
    action=LocalAction(req.get('anchors',[])) if req.get('localAction') and not (req.get('focus') or req.get('review') or sample_times) else None
    previous=req.get('previous') if req.get('review') and not sample_times else None
    compare_at=previous['targets'][0] if previous else None
    match=[]
    selections=sorted(set(round(float(t),4) for t in req.get('focus',[]) if start<=t<end))
    if not selections:
        count=min(120,12*math.ceil(duration/30),max(1,math.ceil(duration*1.5)))
        selections=[start+duration*(i+.5)/count for i in range(count)]
        if duration>30:
            selections[0]=start+.1;selections[-1]=max(start,end-.15)
    # Prioritize time marks without making an almost empty second contact sheet.
    anchors=sorted(set(round(x,4) for anchor in req.get('anchors',[]) if start<=anchor<end
                       for x in (anchor-.16,anchor,anchor+.16) if start<=x<end))
    if anchors:
        budget=max(12*math.ceil(len(selections)/12),len(anchors))
        keep=list(anchors)
        if selections:
            for t in (selections[0],selections[-1]):
                if t not in keep and len(keep)<budget:keep.append(t)
        rest=set(selections)-set(keep)
        while rest and len(keep)<budget:
            point=max(rest,key=lambda t:min(abs(t-x) for x in keep))
            rest.remove(point);keep.append(point)
        selections=sorted(keep)
    else:selections=sorted(set(selections))
    # Add exact motion frames without displacing the overview or decoding
    # the finished video a second time. Never substitute draft timestamps.
    if req.get('review') and not sample_times:
        selections=sorted(set(selections).union(t for t in req.get('actionTimes',[]) if start<=t<end))
    for frame in container.decode(v):
        t=float(frame.time)-origin if frame.time is not None else idx/rate
        idx+=1
        if idx%120==1:print('video',idx,flush=True)
        if t+1e-5<start:continue
        if t>=end-1e-6:break
        if last>t+1e-6:regress+=1
        seen+=1;last=t
        if t+1e-5<next_t:continue
        next_t=t+interval
        if (selections and t+0.5/rate>=selections[0]) or (idx==1 and not view and not v.frames):
            picture=thumbnail(frame)
            if selections and t+0.5/rate>=selections[0]:
                while selections and t+0.5/rate>=selections[0]:selections.pop(0)
            # Synthetic samples are encoded back to back. Index the actual
            # decoded frame even if a contact sheet is split or subsampled.
            stamp=float(sample_times[seen-1]) if seen<=len(sample_times) else t
            view.append((stamp,picture))
        # The new proposal can request different action frames. Take exactly
        # the old instant during this decode, without shifting the new overview.
        if compare_at is not None and not match and round(t,3)==compare_at:
            match=[(t,view[-1][1] if view and view[-1][0]==t else thumbnail(frame))]
        rgb=frame.reformat(width=96,height=54,format='rgb24').to_ndarray()
        g=cv2.cvtColor(rgb,cv2.COLOR_RGB2GRAY)
        times.append(t);gray.append(float(g.mean()));flat.append(float(g.std()))
        black.append(int((g<15).mean()>.982))
        colors.append(rgb.mean(axis=(0,1)).astype(int).tolist())
        diff=cv2.absdiff(prev,g) if prev is not None else np.zeros_like(g)
        delta.append(float((diff>36).mean()));motion.append(float(diff.mean()))
        if action:action.feed(t,frame,diff,delta[-1])
        # Slow gauge needles, digits and hand movements can occupy only a
        # few cells of a full-frame thumbnail. Compare with an older frame
        # as well as the adjacent one. Keep cut/beat measurements unchanged.
        if anchor is None:anchor=g
        drift=cv2.absdiff(g,anchor)
        local=(cv2.countNonZero((drift>10).astype(np.uint8))>=5 or
               cv2.countNonZero((drift>24).astype(np.uint8))>=2)
        idle.append(motion[-1]<.4 and not local)
        if t-anchor_time>=.22:
            anchor=g;anchor_time=t
        prev=g
        if quick and not selections:break
    if not times:raise ValueError('没有解码到画面。')
    if not view:view=[(t,rgb)]
    triplet=action.triplet if action else None
    pair=None
    if previous:
        try:pair=previous_pair(previous,match,[v.width,v.height,rate,seen])
        except (ValueError,OSError,KeyError,TypeError):pass
    pages=[contact(view[j:j+12],dest,j//12,(pair or triplet) if j==0 else None,bool(pair)) for j in range(0,len(view),12)]
    positions=[x for page in pages for x in page];t=np.array(times);d=np.array(delta)
    cuts=[];lastcut=-1
    for j in np.where((d>.57)&(np.array(motion)>38))[0]:
        if t[j]-lastcut>.17:cuts.append(round(float(t[j]),3));lastcut=t[j]
    peaks=find_peaks(motion,distance=max(1,int(.4/max(interval,1/rate))))[0]
    active=[round(times[j],3) for j in sorted(peaks,key=lambda j:-motion[j]) if motion[j]>2][:12]
    return {'width':v.width,'height':v.height,'fps':rate,'decoded':seen,'measured':len(times),'ptsErrors':regress,
       **({'actionStrip':[round(stamp,3) for stamp,_ in triplet]} if triplet else {}),
       **({'pairedAt':pair[0][0]} if pair else {}),
       'start':round(times[0],4),'end':round(last+1/rate,4),'sampleSeconds':positions,'pages':len(pages),
       'sceneCuts':cuts[:160],'motionPeaks':active,'meanLuma':round(float(np.mean(gray)),1),
       'black':spans(black,t,min(end,last+1/rate),.17)[:100],
       'still':spans(np.array(idle),t,min(end,last+1/rate),.75)[:100],
       'swatches':[{'t':round(times[j],3),'rgb':colors[j]} for j in [int(np.argmin(abs(t-s))) for s in positions]]}

def main(req):
    source=Path(req['file']);dest=Path(req['dir']);dest.mkdir(parents=True,exist_ok=True)
    start=float(req.get('start',0));stop=float(req['end'])
    if not math.isfinite(start+stop) or stop<=start or start<0:raise ValueError('素材的时间范围不正确。')
    with av.open(str(source),options={'protocol_whitelist':'file,pipe'}) as container:
        visual=next((v for v in container.streams.video if not (int(v.disposition)&1024)),None)
        has_audio=bool(container.streams.audio)
        data={'range':[start,stop],'audio':{'present':False},'video':None}
        if visual:
            data['video']=video(req,container,visual,start,stop,dest)
        if has_audio and not req.get('focus'):
            data['audio']=sound(req,source,start,stop-start,dest)
    (dest/'measure.json').write_text(json.dumps(data,ensure_ascii=False,allow_nan=False,indent=1),'utf8')
if __name__=='__main__':
    main(json.loads(sys.stdin.buffer.read().decode('utf-8-sig')))
