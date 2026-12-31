"""Render a typed edit. Paths always resolve through the creator service's snapshot."""
from fractions import Fraction
from pathlib import Path
import copy
import json
import math
import subprocess
import render_device
import time

import av
import cv2
import imageio_ffmpeg
import numpy as np
from PIL import Image

from film_layers import Graphics,active_lock,transit,type_canvas,accent,artwork,paste
from creator_review import save
from film_effects import compile_picks,StylePass

FF=imageio_ffmpeg.get_ffmpeg_exe()
HIDE=getattr(subprocess,'CREATE_NO_WINDOW',0)


def number(v,lo,hi,label):
    if type(v) not in (int,float) or not math.isfinite(v) or v<lo-.001 or v>hi+.001:
        raise ValueError(f'{label} 超出 {lo:g} 到 {hi:g} 范围。')
    return max(lo,min(v,hi))


def ff(args):
    result=subprocess.run([FF,'-nostdin','-v','error','-y',*map(str,args)],capture_output=True,creationflags=HIDE)
    if result.returncode:
        raise ValueError('媒体处理失败。'+result.stderr.decode('utf8','replace')[-800:])


def normalize_layer(row,length):
    layer=copy.deepcopy(row)
    if layer['kind'] not in ('title','tag','subtitle','type','poster','compare','focus','route','photo','pulse','flash'):
        raise ValueError('未知的动效图层。')
    if layer['position'] not in ('left','center','right','top','bottom'):raise ValueError('图层位置无效。')
    for k in ('text','sub','art','color'):
        if not isinstance(layer[k],str):raise ValueError('图层内容应为文字。')
    for k in ('x','y','endX','endY'):layer[k]=number(layer[k],0,1,k)
    layer['start']=number(layer['start'],0,length,'图层起点')
    layer['end']=min(length,number(layer['end'],0,length+.16,'图层终点'))
    if layer['end']<=layer['start']:raise ValueError('时间段必须由早到晚。')
    return layer


def caption_height(task,genre):
    """Pick one quiet line across the footage. A stable baseline avoids a jumping subtitle."""
    if genre not in ('游戏教学','击杀秀'):return .88
    target=task['originalFilm']['target']
    if target['height']>target['width']:return .79
    rows=np.array([.696,.717,.74,.764,.788,.813,.837])
    scores=[]
    for src in task.get('sourceVideos',[]):
        info=src.get('evidence') or {}
        for page in info.get('files',[]):
            if not page or not Path(page).is_file():continue
            with Image.open(page) as img:
                gray=np.asarray(img.convert('L'))
            for y in range(0,gray.shape[0],196):
                for x in range(0,gray.shape[1],300):
                    sample=gray[y:y+168,x+62:x+238]
                    if sample.shape!=(168,176):continue
                    # High-contrast glyphs, status bars and button outlines should stay visible.
                    edge=cv2.morphologyEx(sample,cv2.MORPH_GRADIENT,np.ones((3,3),'uint8'))
                    busy=((edge>92)*1.+(sample>190)*.6).mean(axis=1)
                    scores.append([np.mean(busy[i-6:i+7]) for i in np.rint(rows*168).astype(int)])
    if not scores:return .74 if genre=='游戏教学' else .79
    cost=np.mean(scores,axis=0)+.35*np.quantile(scores,.80,axis=0)
    cost+=np.abs(rows-(.728 if genre=='游戏教学' else .79))*.55
    return float(rows[np.argmin(cost)])


def available_caption_ranges(start,end,locks):
    intervals=[(start,end)]
    for cue in locks.get('shots',[]):
        if not cue.get('raw'):continue
        a,b=cue['start'],cue['end']
        next_ranges=[]
        for left,right in intervals:
            if b<=left or a>=right:next_ranges.append((left,right));continue
            if left<a:next_ranges.append((left,a))
            if b<right:next_ranges.append((b,right))
        intervals=next_ranges
    return [(left,right) for left,right in intervals if right>left]


def timeline(task,plan):
    director=task['director'];locks=director['locks']
    target=task['originalFilm']['target'].copy()
    free=director.get('version')==4
    ideas=plan.get('concepts')
    if not isinstance(ideas,list) or not ideas or type(plan.get('winner')) not in (int,float) or plan['winner'] not in range(1,len(ideas)+1):
        raise ValueError('请提供本片构思，并用从 1 开始的序号选中其中一套。')
    if director['kind']!='自动识别' and plan['genre']!=director['kind']:
        raise ValueError('作品类型已指定为'+director['kind']+'，请按用户指定的类型制作。')
    sources={s['id']:s for s in task.get('sourceVideos',[])}
    rate=Fraction(target['sourceRate']) if target.get('sourceRate') else Fraction(60)
    fps=float(rate)
    if not (math.isfinite(fps) and fps>0):raise ValueError('请检查素材帧率。')
    if task['originalFilm'].get('flexibleType') and plan['genre']=='击杀秀':
        target.update(durationPolicy='bestMoments',maxSeconds=target['seconds'],minSeconds=0)
    flexible=target.get('durationPolicy')=='bestMoments'
    max_duration=float(target.get('maxSeconds',target['seconds']))
    pick=plan['shots']
    if not isinstance(pick,list):raise ValueError('镜头列表格式有误。')
    if locks['order'] or task['originalFilm'].get('sampleWindow'):pick=[]
    shots=[]
    if not pick and sources:
        rest=max_duration
        for source in sources.values():
            a=(task['originalFilm'].get('sampleWindow') or {}).get('start',0)
            seconds=min(rest,source['end']-a)
            if seconds>0:shots.append(dict(source=source['id'],start=a,seconds=seconds,transition='cut'))
            rest-=seconds
            if rest<.5/fps:break
    elif pick:
        for k in pick:
            src=sources.get(k['source'])
            if not src:raise ValueError('正片只能使用 S 编号。')
            begin=number(k['from'],0,src['end'],'镜头起点')
            end=number(k['to'],0,src['end']+.06,'镜头终点')
            end=min(src['end'],end)
            if end-begin<1/fps:raise ValueError('镜头短于一帧。')
            shots.append(dict(source=k['source'],start=begin,seconds=end-begin,transition=k['transition']))
    else:shots=[dict(source='canvas',start=0,seconds=max_duration,transition='cut')]
    length=sum(s['seconds'] for s in shots)
    if flexible:
        floor=min(target.get('minSeconds',3),max_duration)
        if length>max_duration+.08 and len({(s['source'],s['start'],s['seconds']) for s in shots})<len(shots):
            raise ValueError('包含重复镜头的剪辑超出用户选定片长，请调整入出点。')
        if length>max_duration+.08 or length<floor-.07 or length<=0:
            raise ValueError(f'高光精选应在 {floor:.2f} 至 {max_duration:.2f} 秒，当前 {length:.2f} 秒。')
    elif abs(length-max_duration)>.11:
        raise ValueError(f'本次锁定 {max_duration:.3f} 秒，但镜头合计 {length:.3f} 秒。按原顺序用完素材时 shots 留空。')
    else:
        shots[-1]['seconds']+=max_duration-length
        length=max_duration
    elapsed=0;frame=0
    for shot in shots:
        elapsed+=shot['seconds']
        until=round(elapsed*fps)
        if until<=frame:raise ValueError('有镜头不足一帧。')
        shot.update(at=frame/fps,frames=until-frame,seconds=(until-frame)/fps)
        frame=until
    length=frame/fps
    revised=copy.deepcopy(plan)
    revised['duration']=length
    if free:
        revised['accent']=revised.get('color') or '#f3c258'
        revised['layers']=[]
        revised['references']=revised.get('observations',[])
        revised['alternative']=None
        if director.get('subtitles')!='keep':
            for row in sorted(revised.get('subtitles',[]),key=lambda r:r['start']):
                a=max(0,row['start']);b=min(length,row['end'])
                if b<=a or not row['text'].strip():continue
                for begin,end in available_caption_ranges(a,b,locks):
                    revised['layers'].append(dict(start=begin,end=end,kind='subtitle',position='bottom',
                        text=row['text'].strip(),sub='',art='',color=revised['accent'],x=.5,y=.5,endX=.5,endY=.5))
    guides=(task.get('presetRules') or {}).get('guides',[])
    uses=revised.get('presetUses',[])
    catalog={g['id']:g for g in guides}
    for row in uses:
        if row.get('id') not in catalog or not (0<=row['at']<length and row['use'].strip()):
            raise ValueError('请核对实际借鉴的通用预设编号和成片时间。')
        guide=catalog[row['id']]
        row['name']=guide['name']
        row['revision']=guide['revision']
    revised['layers']=[normalize_layer(row,length) for row in revised['layers']]
    if not free:revised['alternative']=normalize_layer(plan['alternative'],length)
    if not free and len(revised['references'])!=len(task['videoReferences']):raise ValueError('每条参考需要自己的具体取舍。')
    for actual,ref in zip([] if free else revised['references'],task['videoReferences']):
        if actual['id']!=ref['id'] or not ref['start']<=actual['at']<ref['end']:
            raise ValueError('参考编号或原片观察时间不在选段内。')
    assets=director['assets']
    for row in revised['layers']+([] if free else [revised['alternative']]):
        if row['art'] and assets.get(row['art'],{}).get('kind') not in ('人物','地图','图片'):
            raise ValueError('图层 art 必须为已提供的图片编号或空串。')
    for s in ([] if free else locks['shots']):
        if s['raw']:continue
        if not any(min(s['end'],r['end'])>max(s['start'],r['start']) for r in revised['layers']):
            raise ValueError('分镜要求未体现，请核对 '+s['note'][:110])
    if not free and not sources and not revised['layers'] and not any(r['kind']=='图片' for r in assets.values()):
        raise ValueError('口播独立成片需要设计有内容的画面。')
    if not director['allowFx']:revised['sfx']=[]
    if not director['allowMusic']:revised['music']=''
    if not revised['music'] and not any(x['hasAudio'] for x in sources.values()) and not director['voices'] and director['allowMusic']:
        revised['music']=next((key for key,item in assets.items() if item['kind']=='配乐'),'')
        revised['musicFrom']=0
        revised['musicDb']=-6
    for key,item in assets.items():
        if not item.get('required'):continue
        if item['kind']=='配乐':revised['music']=key
        if item['kind']=='音效' and not any(k['asset']==key for k in revised['sfx']):
            raise ValueError('请给用户指定的音效 '+key+' 安排时间。')
    edit=dict(shots=shots,seconds=length,frames=frame,fps=str(rate),target=target,plan=revised)
    compile_picks(task,edit)
    if any(r['kind']=='subtitle' for r in revised['layers']):
        revised['captionY']=caption_height(task,plan['genre'])
    return edit


def repair_audio(samples,rows,sources,folder):
    """Apply sample-accurate edits before mixing music. Keep unrelated samples untouched."""
    checks=[]
    for i,r in enumerate(rows):
        start=number(r['at'],0,len(samples)/48000,'原声修订起点')
        stop=number(r['end'],0,len(samples)/48000+.04,'原声修订终点')
        a=round(start*48000);b=min(len(samples),round(stop*48000))
        if b-a<2:raise ValueError('原声修订的结束时间需晚于起点。')
        edge=min((b-a)//2,round(48000*number(r['edge'],0,.5,'交叉淡化长度')))
        gain=10**(number(r['db'],-80,6,'原声增益')/20)
        mode=r['mode']
        original=samples[a:b].copy()
        weight=np.ones((b-a,1),np.float32)
        if edge:
            weight[:edge,0]=np.linspace(0,1,edge,dtype=np.float32)
            weight[-edge:,0]=weight[:edge,0][::-1]
        if mode=='ambience':
            src=sources.get(r['source'])
            if not src or not src['hasAudio']:raise ValueError('补音必须取自一段有原声的正片。')
            t=number(r['from'],0,src['end'],'补音原片时间')
            if t+(b-a)/48000>src['end']+.02:raise ValueError('补音段不够长，请另选一段环境声。')
            patch=folder/f'局部原声-{i}.pcm'
            ff(['-ss',t,'-t',(b-a)/48000,'-i',src['path'],'-vn','-ac','2','-ar','48000','-f','f32le',patch])
            ref=np.fromfile(patch,dtype='<f4').reshape(-1,2)
            patch.unlink(missing_ok=True)
            if len(ref)<(b-a)*.9:raise ValueError('补音片段不完整。')
            if len(ref)<b-a:ref=np.pad(ref,((0,b-a-len(ref)),(0,0)),mode='edge')
            target=ref[:b-a]*gain
        elif mode in ('fadeIn','fadeOut'):
            ramp=np.linspace(gain,1,b-a,dtype=np.float32)
            target=original*(ramp if mode=='fadeIn' else ramp[::-1])[:,None]
            weight[:]=1
        elif mode=='duck':
            target=original*gain
        else:raise ValueError('未知的原声处理方式。')
        samples[a:b]=np.clip(original+(target-original)*weight,-1,1)
        diff=float(np.sqrt(np.mean((original-samples[a:b])**2)))
        checks.append(dict(mode=mode,at=start,end=stop,delta=round(diff,7)))
    return checks


def _ending_fade(rows,length):
    """Only a short, explicit fade on the end of the mix can be a music-only outro."""
    if len(rows)!=1:return False
    row=rows[0]
    if row.get('source') or row.get('mode')!='fadeOut':return False
    start=number(row.get('at'),0,length,'片尾渐弱起点')
    end=number(row.get('end'),0,length+.04,'片尾渐弱终点')
    return abs(end-length)<=.04 and .01<=end-start<=1.5 and number(row.get('db'),-80,6,'片尾音量')<=0


def _verify_music_tail(pcmfile,rows,edit,dest):
    """Use the actual aligned track, including cuts. If speech cannot be ruled out, keep it intact."""
    import tempfile
    import wave
    start=rows[0]['at']
    if any(c.get('end',0)>start-.35 for c in edit['plan'].get('subtitles',[])):
        raise ValueError('片尾仍有解说字幕，保留完整口播。')
    frame_count=pcmfile.stat().st_size//8
    begin=max(0,frame_count-12*48000)
    tail=np.fromfile(pcmfile,dtype='<f4',offset=begin*8).reshape(-1,2)
    offset=begin/48000
    try:
        import audio_plan
        with tempfile.TemporaryDirectory(dir=dest) as tmp:
            wav=Path(tmp)/'outro.wav'
            mono=np.asarray(tail).mean(axis=1).reshape(-1)
            pcm=mono[:len(mono)//3*3].reshape(-1,3).mean(axis=1)
            with wave.open(str(wav),'wb') as out:
                out.setparams((1,2,16000,0,'NONE','not compressed'))
                out.writeframes((np.clip(pcm,-1,1)*32767).astype('<i2').tobytes())
            segments,method=audio_plan.captions(wav,wav,len(pcm)/16000)
    except (ImportError,OSError,ValueError,RuntimeError,subprocess.SubprocessError) as exc:
        raise ValueError('无法核实片尾是否有旁白，保留完整口播。') from exc
    if method!='本机 Whisper Small' or any(offset+word['end']>start-.35 for word in segments):
        raise ValueError('片尾仍有语音，保留完整口播。')
    # Some plans express a complete fade with 0 as the target amplitude. A literal
    # 0 dB gain would be a no-op. This only applies to this explicitly requested fade.
    edit['outroCheck']=dict(method=method,fromSeconds=offset,fadeStart=start)
    return [dict(rows[0],db=-80 if rows[0]['db']==0 else rows[0]['db'])]


def audio_span(seconds):
    # Each input is converted to 48 kHz. Bound both padding and trimming so an
    # exhausted input cannot keep producing silence after the last edit sample.
    samples=max(1,round(seconds*48000))
    return f',apad=whole_len={samples},atrim=end_sample={samples}[out]'


def soundtrack(task,edit,dest):
    spec=task['director'];assets=spec['assets'];plan=edit['plan'];length=edit['seconds']
    sources={s['id']:s for s in task['sourceVideos']}
    args=[];nodes=[];tracks=[];inputs=0;applied=[]
    def add(path,start,seconds,at,db,fade=.03,duck=False):
        nonlocal inputs
        if seconds<.002:return
        channel=f't{inputs}'
        args.extend(['-ss',max(0,start),'-t',seconds,'-i',path])
        layer=f'[{inputs}:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS'
        if fade:
            layer+=f',afade=t=in:d={min(fade,seconds*.1):.5f},afade=t=out:st={max(0,seconds-fade):.6f}:d={min(fade,seconds):.6f}'
        layer+=f',volume={db:.3f}dB,adelay={round(at*48000)}S:all=1[{channel}]'
        inputs+=1;nodes.append(layer);tracks.append('['+channel+']')
        applied.append(dict(path=str(path),start=start,seconds=seconds,at=at,db=db))
    at=0
    for voice in spec['voices']:
        n=min(voice['seconds'],length-at)
        add(voice['path'],0,n,at,0,0);at+=n
    if not spec['voices']:
        for shot in edit['shots']:
            src=sources.get(shot['source'])
            if src and src['hasAudio']:
                add(src['path'],shot['start'],shot['seconds'],shot['at'],0 if not plan['music'] else -1.6,
                    .016 if len(edit['shots'])>1 and not spec['locks']['audio'] else 0)
    edits=plan.get('audioEdits') or []
    if edits and spec['locks']['audio']:raise ValueError('原声已锁定，请移除所有 audioEdits。')
    song=plan['music']
    # Never duck the narrator when the director has named the music track.
    def for_music(row):
        return bool(song and (row.get('source')==song or
                    (not tracks and not row.get('source') and row.get('mode') in ('fadeIn','fadeOut','duck'))))
    music_edits=[r for r in edits if for_music(r)]
    edits=[r for r in edits if not for_music(r)]
    if any(r.get('source','').startswith('A') for r in edits):
        raise ValueError('请核对配乐修订使用的 A 编号。')
    protected=plan['genre'] in ('游戏教学','创意动效','口播讲解')
    if edits and (spec['voices'] or (protected and not _ending_fade(edits,length))):
        raise ValueError('保留完整口播，请删除 audioEdits。用画面标出准确表述，不能靠删掉声音来修正文案。')
    if edits:
        if not tracks:raise ValueError('原声修订需要可用的原声音轨。')
        dry=dest/'原声工作轨.pcm'
        mix=''.join(tracks)+(f'amix=inputs={len(tracks)}:duration=longest:normalize=0' if len(tracks)>1 else 'anull')
        nodes.append(mix+audio_span(length))
        ff(['-filter_complex_threads','2',*args,'-filter_complex',';'.join(nodes),'-map','[out]','-ar','48000','-ac','2','-f','f32le',dry])
        if protected:
            try:edits=_verify_music_tail(dry,edits,edit,dest)
            except Exception:
                dry.unlink(missing_ok=True)
                raise
        samples=np.memmap(dry,dtype='<f4',mode='r+').reshape(-1,2)
        try:
            edit['audioChecks']=repair_audio(samples,edits,sources,dest)
            samples.flush()
        finally:del samples
        repaired=dest/'局部修订原声.flac'
        ff(['-ar','48000','-ac','2','-f','f32le','-i',dry,'-c:a','flac',repaired])
        dry.unlink(missing_ok=True)
        args=[];tracks=[];nodes=[];inputs=0;applied=[]
        add(repaired,0,length,0,0,0)
    if song:
        item=assets.get(song)
        if not item or item['kind']!='配乐':raise ValueError('配乐编号不在本次可用曲目里。')
        begin=number(plan['musicFrom'],0,item['seconds'],'音乐入点')
        n=min(item['seconds']-begin,length)
        if n<.002:raise ValueError('音乐入点已到曲尾，请选择更早的时间。')
        source=item['path']
        if music_edits:
            if any(row['mode']=='ambience' for row in music_edits):raise ValueError('配乐支持淡入、淡出和局部降音。')
            pcm=dest/'配乐工作轨.pcm'
            ff(['-ss',begin,'-t',n,'-i',source,'-vn','-ac','2','-ar','48000','-f','f32le',pcm])
            samples=np.memmap(pcm,dtype='<f4',mode='r+').reshape(-1,2)
            try:
                checks=repair_audio(samples,music_edits,{},dest)
                edit.setdefault('audioChecks',[]).extend(dict(r,track=song) for r in checks)
                samples.flush()
            finally:del samples
            source=dest/'局部修订配乐.flac'
            ff(['-ar','48000','-ac','2','-f','f32le','-i',pcm,'-c:a','flac',source])
            pcm.unlink(missing_ok=True)
            begin=0
        gain=plan['musicDb']
        if type(gain) not in (float,int) or not math.isfinite(gain):
            raise ValueError('请提供有效的配乐分贝值。')
        add(source,begin,n,0,gain,min(.35,n/5))
    for cue in plan['sfx']:
        item=assets.get(cue['asset'])
        if not item or item['kind']!='音效':raise ValueError('音效编号不在本次可用素材里。')
        pos=number(cue['at'],0,length,'音效秒数')
        add(item['path'],0,min(item['seconds'],length-pos),pos,number(cue['db'],-40,0,'音效增益'),.016)
    if not tracks:
        if edit['target']['needsAudio']:raise ValueError('没有可用的原声，请检查选段。')
        return None,[]
    if (spec['locks']['audio'] and not spec['voices'] and len(sources)==1 and len(applied)==1 and
            not applied[0]['start'] and not task['originalFilm'].get('sampleWindow')):
        src=applied[0]['path']
        with av.open(str(src)) as movie:
            codec=movie.streams.audio[0].codec_context.name
        if codec=='aac':
            out=dest/'锁定原声.m4a'
            ff(['-i',src,'-map','0:a:0','-vn','-c:a','copy',out])
            return out,applied
    if len(tracks)>1:
        mix=''.join(tracks)+f'amix=inputs={len(tracks)}:duration=longest:normalize=0:dropout_transition=0'
        if not spec['locks']['audio']:mix+=',alimiter=limit=0.96:level=false:latency=1'
    else:mix=tracks[0]+'anull'
    nodes.append(mix+audio_span(length))
    out=dest/'混音.m4a'
    ff(['-filter_complex_threads','2',*args,'-filter_complex',';'.join(nodes),'-map','[out]','-vn','-c:a','aac','-b:a','224k',out])
    return out,applied


def video_frames(src,shot,rate,width,height,work):
    """Read consecutive frames, never seek to each output image."""
    vf=f'fps={rate},scale={width}:{height}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos'
    vf+=f',setsar=1,pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=0x0B1016,tpad=stop_mode=clone:stop_duration=0.15'
    args=[FF,'-nostdin','-v','error','-threads','3','-ss',str(shot['start']),'-i',src['path'],
          '-filter_threads','3','-vf',vf,'-an','-frames:v',str(shot['frames']),'-threads','1','-pix_fmt','bgr24','-f','rawvideo','pipe:1']
    with (work/'解码日志.txt').open('wb') as log:
        process=subprocess.Popen(args,stdout=subprocess.PIPE,stderr=log,creationflags=HIDE,bufsize=1024*1024)
        try:
            for _ in range(shot['frames']):
                image=np.empty((height,width,3),dtype=np.uint8)
                if process.stdout.readinto(image)!=image.nbytes:raise ValueError('正片读取中断，请核对选段尾帧。')
                yield image
        finally:
            process.stdout.close()
            if process.poll() is None:process.terminate()
            process.wait()


def canvas(edit,task):
    w,h=edit['target']['width'],edit['target']['height']
    layers=edit['plan']['layers']
    pics=[a for a in task['director']['assets'].values() if a['kind']=='图片' and a.get('required')]
    last=-1;bg=None
    for i in range(edit['frames']):
        t=i/float(Fraction(edit['fps']))
        active=next((j for j,k in enumerate(layers) if k['start']<=t<k['end'] and k['kind']!='subtitle'),last)
        for k in layers:
            if k['start']<=t<k['end']:k['light']=active%3==1
        edit['plan']['alternative']['light']=active%3==1
        if i%2==0 or bg is None or active!=last:
            last=active
            bg=type_canvas(w//2,h//2,t,last,accent(edit['plan']['accent']))
            bg=cv2.resize(bg,(w,h),interpolation=cv2.INTER_CUBIC)
            if pics:
                pic=pics[min(len(pics)-1,int(i*len(pics)/edit['frames']))]
                tile=artwork(pic['path'],w,h)
                paste(bg,tile,w*.5,h*.5,1,1+.045*(i/edit['frames']))
        yield bg.copy()


class Encoder:
    def __init__(self,dest,edit,work,track=None):
        self.file=dest
        self.log=(work/(dest.stem+'.log')).open('wb')
        w,h=edit['target']['width'],edit['target']['height']
        args=[FF,'-v','error','-y','-f','rawvideo','-pix_fmt','bgr24','-s',f'{w}x{h}','-framerate',edit['fps'],'-i','pipe:0']
        if track:
            args+=['-i',str(track),'-map','0:v:0','-map','1:a:0','-c:a','copy']
        self.codec=render_device.encoder(FF,w,h,17)
        args+=['-filter_threads','2','-pix_fmt','yuv420p',*self.codec,
               '-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-movflags','+faststart',str(dest)]
        self.proc=subprocess.Popen(args,stdin=subprocess.PIPE,stderr=self.log,creationflags=HIDE,bufsize=1024*1024)
    def add(self,frame):
        try:self.proc.stdin.write(frame)
        except OSError:render_device.encoding_error(self.codec,'视频编码中断，详见 '+self.file.stem+'.log')
    def close(self,failed=False):
        try:
            pipe_failed=False
            try:self.proc.stdin.close()
            except OSError:pipe_failed=True
            if failed and self.proc.poll() is None:self.proc.terminate()
            code=self.proc.wait()
        finally:self.log.close()
        if (code or pipe_failed) and not failed:render_device.encoding_error(self.codec,'视频编码中断，详见 '+self.file.stem+'.log')


@render_device.retry_cpu
def render(task,edit,dest,track,variant='A'):
    spec=task['director']
    w,h=edit['target']['width'],edit['target']['height']
    rate=edit['fps'];fps=float(Fraction(rate))
    engine=Graphics(task,edit['plan'])
    style=StylePass(task,edit)
    engine.style=style
    sources={row['id']:row for row in task['sourceVideos']}
    alt=edit['plan']['alternative']
    first=max(0,math.floor((alt['start']-.2)*fps))
    last=min(edit['frames']-1,math.ceil((alt['end']+.2)*fps))
    main=Encoder(dest/('版本'+variant+'.mp4'),edit,dest,track)
    spare=Encoder(dest/'备选局部.mp4',edit,dest) if variant=='A' else None
    peak=0;best=first;idx=0;last_update=0;success=False
    try:
        for shot in edit['shots']:
            if shot['source']=='canvas':frames=canvas(edit,task)
            else:frames=video_frames(sources[shot['source']],shot,rate,w,h,dest)
            for frame in frames:
                t=idx/fps
                if idx%30==0 and time.monotonic()-last_update>2:
                    save(dest.parent/'原创进度.json',dict(id=task['id'],stage='rendering',frame=idx,frames=edit['frames']))
                    last_update=time.monotonic()
                if not active_lock(spec['locks'],t):
                    transit(frame,shot['transition'],t-shot['at'])
                    style.prepare(frame,t)
                other=engine.frame(frame.copy(),t,True) if spare and first<=idx<=last else None
                selected=engine.frame(frame,t,variant=='B')
                main.add(selected)
                if other is not None:
                    spare.add(other)
                    a=cv2.resize(selected,(256,144))
                    b=cv2.resize(other,(256,144))
                    diff=float(cv2.absdiff(a,b).mean())
                    if diff>peak:peak,best=diff,idx
                idx+=1
        success=True
    finally:
        try:main.close(not success)
        finally:
            if spare:spare.close(not success)
    if idx!=edit['frames']:raise ValueError('实际写入帧数和时间线不一致。')
    return dict(at=best/fps,otherAt=(best-first)/fps,first=first/fps,last=last/fps,difference=peak)


def at_source(edit,t):
    for row in reversed(edit['shots']):
        if row['at']<=t+.00001:
            return row['source'],max(0,round(row['start']+t-row['at'],4))
    raise ValueError('未找到对应镜头。')


def write_ae(edit,task,dest,variant):
    """Leave an editable timing and text layout next to the frame-accurate master."""
    sources={x['id']:x['path'] for x in task.get('sourceVideos',[])}
    m=edit['target']
    data=dict(sources=sources,shots=edit['shots'],w=m['width'],h=m['height'],duration=edit['seconds'],
              rate=float(Fraction(edit['fps'])),layers=edit['plan']['layers'],sound=edit.get('audioLayers',[]))
    if (dest/'自绘动画.mov').is_file():data['artwork']=str((dest/'自绘动画.mov').resolve())
    if variant=='B':data['variation']=edit['plan']['alternative']
    jsx='(function(){var d='+json.dumps(data,ensure_ascii=True,separators=(',',':'))+r""";
app.beginUndoGroup("Langye Studio");
try{
  if (!app.project)app.newProject();
  var root=app.project.items.addFolder("Langye edit");
  var comp=app.project.items.addComp("Langye - editable cut",d.w,d.h,1,d.duration,Math.min(99,d.rate));comp.parentFolder=root;
  var clips={};
  function footage(file){
    if(clips[file])return clips[file];
    var ref=new File(file);if(!ref.exists)return null;
    var f=app.project.importFile(new ImportOptions(ref));f.parentFolder=root;clips[file]=f;return f
  }
  for(var i=0;i<d.shots.length;i++){
    var s=d.shots[i];if(s.source==="canvas")continue;
    var f=footage(d.sources[s.source]);if(!f)continue;
    var layer=comp.layers.add(f);layer.startTime=s.at-s.start;layer.inPoint=s.at;layer.outPoint=s.at+s.seconds;
    if(layer.hasAudio)layer.audioEnabled=false;
    var scale=100*Math.min(d.w/f.width,d.h/f.height);
    layer.property("ADBE Transform Group").property("ADBE Scale").setValue([scale,scale]);
  }
  for(var j=0;j<d.sound.length;j++){
    var a=d.sound[j],track=footage(a.path);if(!track)continue;
    var l=comp.layers.add(track);l.enabled=false;l.audioEnabled=true;l.startTime=a.at-a.start;l.inPoint=a.at;l.outPoint=a.at+a.seconds;
    l.property("ADBE Audio Group").property("ADBE Audio Levels").setValue([a.db,a.db]);
  }
  if(d.artwork){
    var art=footage(d.artwork);
    if(art){var paint=comp.layers.add(art);paint.name="Original animation";paint.startTime=0}
  }
  if(d.variation)d.layers.push(d.variation);
  for(var k=0;k<d.layers.length;k++){
    var row=d.layers[k];if(!row.text)continue;
    var text=comp.layers.addText(row.text+(row.sub?"\r"+row.sub:""));
    text.inPoint=row.start;text.outPoint=row.end;text.name=row.text;
    var source=text.property("ADBE Text Properties").property("ADBE Text Document"),t=source.value;
    t.fontSize=Math.min(d.w,d.h)*(row.kind==="subtitle"? .05:.085);t.applyFill=true;t.fillColor=[1,1,1];t.justification=ParagraphJustification.CENTER_JUSTIFY;source.setValue(t);
    var transform=text.property("ADBE Transform Group"),pos=transform.property("ADBE Position");
    var x=(row.position==="left"? .26:row.position==="right"? .74:.5)*d.w;
    var y=(row.kind==="subtitle"? .9:row.position==="top"? .21:row.position==="bottom"? .78:.54)*d.h;
    pos.setValueAtTime(row.start,[x,y+.04*d.h]);pos.setValueAtTime(Math.min(row.end,row.start+.2),[x,y]);
    transform.property("ADBE Opacity").setValueAtTime(row.start,0);
    transform.property("ADBE Opacity").setValueAtTime(Math.min(row.end,row.start+.14),100);
  }
  comp.openInViewer();
}finally{app.endUndoGroup()}
})();"""
    (dest/'导入AE_剪点和文字.jsx').write_text(jsx,'utf-8-sig')
