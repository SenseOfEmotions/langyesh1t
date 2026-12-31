"""Short sound effects: collect the selected audio excerpt and mix one-shots onto the finished edit."""
import math
import mmap

import av
import numpy as np
import stylemix

ROLE='音效'
RATE=48000
DEFAULT_VOLUME=45

def import_clip(source,dest,cover,begin,end,ff):
    with av.open(str(source)) as movie:
        if not movie.streams.audio:raise ValueError('文件没有音轨，请选择音频或带声视频。')
        stream=movie.streams.audio[0]
        duration=float(stream.duration*stream.time_base) if stream.duration else (movie.duration or 0)/1e6
    start=float(begin or 0);stop=float(end) if end not in (None,'') else duration
    if not (math.isfinite(start) and math.isfinite(stop) and 0<=start<duration and start<stop<=duration+.025):
        raise ValueError('音效的结束时间必须晚于开始时间，且在音轨范围内。')
    ff(['-ss',start,'-i',source,'-t',min(stop,duration)-start,'-map','0:a:0','-vn',
        '-ar',RATE,'-ac','2','-c:a','flac','-compression_level','1',dest])
    with av.open(str(dest)) as clip:
        audio=clip.streams.audio[0]
        seconds=float(audio.duration*audio.time_base) if audio.duration else (clip.duration or 0)/1e6
        if seconds<=0:raise ValueError('这段音效没有可播放的声音采样。')
    ff(['-i',dest,'-filter_complex',
        'aformat=channel_layouts=mono,aresample=8000,apad=whole_len=1440,showwavespic=s=720x240:colors=0xaf9bdd:scale=sqrt,pad=768:432:24:96:black',
        '-frames:v','1','-pix_fmt','yuvj420p','-threads','1',cover])
    return seconds

def explicit(part):
    return (ROLE in part.get('mix',{}) or ROLE in part.get('refs',{}) or 'sfxVolume' in part
            or ROLE in (part.get('effectPick') or {}).get('refs',{}))

def schedule(req,parents,leaves,lens,refs,summaries,fps):
    """Each selection plays once in its scope; chapter audio can run across multiple body segments."""
    buckets={};offset=0;starts=[];sub_indices={}
    for i,(leaf,n,group,summary) in enumerate(zip(leaves,lens,refs,summaries)):
        starts.append(offset);begin=offset;offset+=n
        parent_i=leaf.get('_parent',i);parent=parents[parent_i]
        owner=('project',)
        volume=req.get('sfxVolume',DEFAULT_VOLUME)
        if explicit(parent):owner=('chapter',parent_i)
        volume=parent.get('sfxVolume',volume)
        if leaf.get('_segment'):
            sub_i=sub_indices.get(parent_i,0);sub_indices[parent_i]=sub_i+1
            segment=parent['segments'][sub_i]
            if explicit(segment) or segment.get('effectMode')=='ai' and ROLE in group and not explicit(parent) and not explicit(req):
                owner=('segment',parent_i,sub_i)
            volume=segment.get('sfxVolume',volume)
        selected=stylemix.members(group.get(ROLE,{}))
        if not selected or volume<=0:continue
        key=(owner,tuple(m['id'] for m in selected),volume)
        regions,beats,_=buckets.setdefault(key,([],[],selected))
        if regions and regions[-1][1]==begin:regions[-1]=(regions[-1][0],offset)
        else:regions.append((begin,offset))
        beats.append(begin)
        cues=[x['start'] for x in summary.get('shotEffects',[])]
        cues.extend(x.get('cue',0) for x in summary.get('assembly',{}).get('shots',[]))
        cues.extend(x['at'] for x in summary.get('transitions',[]))
        beats.extend(begin+round(v*fps) for v in cues if 0<=round(v*fps)<n)
    events=[]
    for (_,_,volume),(regions,beats,selected) in buckets.items():
        beats=sorted(set(beats));num=len(selected);available=sum(b-a for a,b in regions)
        for i,m in enumerate(selected):
            if len(beats)>=num:
                start=beats[round(i*(len(beats)-1)/max(1,num-1))]
            else:
                step=i*available//num
                for a,b in regions:
                    if step<b-a:
                        start=a+step;break
                    step-=b-a
            stop=next(b for a,b in regions if a<=start<b)
            start_sample=round(start*RATE/fps)
            length=min(round(m['seconds']*RATE),round(stop*RATE/fps)-start_sample)
            if length<=0:continue
            events.append((start_sample,length,m['path'],volume/100))
            leaf_i=next(j for j,a in reversed(list(enumerate(starts))) if a<=start)
            summaries[leaf_i].setdefault('soundEffects',[]).append(
                dict(id=m['id'],name=m['name'],at=round((start-starts[leaf_i])/fps,4),
                     timelineAt=round(start/fps,4),seconds=round(length/RATE,4),volume=volume))
    return events

def mix_output(inputs,dest,events,temp,ff):
    """Keep the video stream; add bounded PCM one-shots to the existing stereo soundtrack."""
    if not events:
        ff([*inputs,'-map','0:v:0','-map','0:a:0','-c:v','copy','-c:a','aac','-b:a','160k','-movflags','+faststart',dest],temp)
        return
    frames=max(start+length for start,length,_,_ in events)
    raw=temp/'sound-effects.f32'
    with raw.open('w+b') as file:
        file.truncate(frames*2*4)
        with mmap.mmap(file.fileno(),0) as buffer:
            bed=np.ndarray((frames,2),dtype='<f4',buffer=buffer)
            for start,length,path,gain in events:
                written=0
                with av.open(str(path)) as source:
                    convert=av.AudioResampler(format='fltp',layout='stereo',rate=RATE)
                    for original in source.decode(audio=0):
                        for sample in convert.resample(original):
                            take=min(length-written,sample.samples)
                            if take<=0:break
                            sound=sample.to_ndarray()[:,:take].T*gain
                            # A short release also prevents a clipped tail from clicking at a chapter boundary.
                            release=min(length,240)
                            last=written+take-(length-release)
                            if last>0:
                                n=min(take,last)
                                sound[-n:]*=(np.arange(length-written-take+n,length-written-take,-1,dtype='float32')/release)[:,None]
                            bed[start+written:start+written+take]+=sound
                            written+=take
                        if written>=length:break
            del bed
    ff([*inputs,'-f','f32le','-ar',RATE,'-ac','2','-i',raw,
        '-filter_complex','[0:a:0]aresample=48000,aformat=channel_layouts=stereo[dry];'
        '[dry][1:a:0]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.97:level=0:latency=1[mixed]',
        '-map','0:v:0','-map','[mixed]','-c:v','copy','-c:a','aac','-b:a','192k','-movflags','+faststart',dest],temp)
