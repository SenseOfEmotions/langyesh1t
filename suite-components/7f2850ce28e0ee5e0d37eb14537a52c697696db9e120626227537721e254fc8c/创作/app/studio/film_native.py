"""Boundary between an artist-authored workspace and the independent publication checks."""
from pathlib import Path
import base64
from contextlib import ExitStack
import shutil
import subprocess
import render_device
from fractions import Fraction

import av
import cv2
import numpy as np

from creator_review import read,save,sha,cover_delivery,probe,metadata,inspect_video,reject_reference_copy,compare,author_delivery,author_opinion
from film_renderer import ff,FF,HIDE,timeline,soundtrack,video_frames,Encoder,write_ae,number,at_source
from film_effects import StylePass
from film_layers import Graphics,active_lock,artwork,paste


def spotlight_frames(edit,locks):
    spot=edit['plan'].get('spotlight')
    if not spot or spot['start']==spot['end']==0:return None
    fps=float(Fraction(edit['fps']))
    first=round(number(spot['start'],0,edit['seconds'],'试镜开始')*fps)
    until=min(edit['frames'],round(number(spot['end'],0,edit['seconds']+.08,'试镜结束')*fps))
    if until<=first:raise ValueError('请在成片中指定有效的试镜区间。')
    if all(active_lock(locks,i/fps) for i in range(first,until)):return None
    return dict(first=first,until=until)


def trial_ranges(edit,locks):
    plan=edit['plan']
    extra=plan.get('trials',[])
    if not isinstance(extra,list):raise ValueError('试镜需为有效区间列表。')
    spans=[]
    for item in [plan.get('spotlight'),*extra]:
        if not item:continue
        if not isinstance(item,dict) or not {'start','end'}<=item.keys():raise ValueError('试镜区间缺少起止时间。')
        span=spotlight_frames(dict(edit,plan={'spotlight':item}),locks)
        if not span:continue
        if any(span['first']<other['until'] and span['until']>other['first'] for other in spans):
            raise ValueError('不同试镜时间不能重叠。')
        spans.append(span)
    return spans


def trial_name(stem,i,suffix):
    return stem+('-'+str(i) if i else '')+suffix


def reuse_paint(work,edit):
    """Splice the measured lossless PNG packets. Do not re-run author code outside the selected ranges."""
    import re
    match=re.fullmatch('制作([1-6])',work.name)
    if not match:return False
    prior=work.parent/('制作'+str(int(match.group(1))-1))
    if prior.is_symlink() or not (prior/'自绘时间线.json').is_file():return False
    old=read(prior/'自绘时间线.json')
    if old.get('selectedPainting')!='A' or any(old.get(k)!=edit.get(k) for k in ('target','fps','frames','shots','plan')):return False
    count=edit['frames']
    spans=edit['trials']
    if [(v['first'],v['until']) for v in old.get('trials',[])]!=[(v['first'],v['until']) for v in spans]:return False
    files=[prior/'自绘动画.mov',*(prior/trial_name('另一种画法',i,'.mov') for i in edit['selected'])]
    if any(f.is_symlink() or not f.is_file() for f in files):return False
    # Check output digests from the render that produced the A/B review.
    receipts=old.get('paintDigests',{})
    if any(f.name not in receipts or receipts[f.name]!=sha(f) for f in files):return False
    dest=work/'试镜重组.mov'
    if dest.exists():return False
    replacements={spans[k]['first']:k for k in edit['selected']}
    rate=Fraction(edit['fps'])
    def packets(film):
        stream=film.streams.video[0]
        if (stream.codec_context.name!='png' or stream.width!=edit['target']['width'] or
            stream.height!=edit['target']['height']):raise ValueError('备选图层尺寸不符。')
        for i,packet in enumerate(p for p in film.demux(stream) if p.size):
            if packet.pts is None or abs(packet.pts*stream.time_base*rate-i)>.03:
                raise ValueError('试镜帧时间不连续。')
            yield packet
    try:
        with ExitStack() as stack:
            base=stack.enter_context(av.open(str(files[0])))
            alts={k:packets(stack.enter_context(av.open(str(f)))) for k,f in zip(edit['selected'],files[1:])}
            master=packets(base);variant=None
            with av.open(str(dest),'w',format='mov') as output:
                channel=output.add_stream_from_template(base.streams.video[0])
                for i in range(count):
                    original=next(master)
                    if i in replacements:variant=replacements[i]
                    packet=original
                    if variant is not None:
                        packet=next(alts[variant])
                        packet.pts=original.pts;packet.dts=original.dts
                        packet.time_base=original.time_base;packet.duration=original.duration
                        if i+1==spans[variant]['until']:variant=None
                    packet.stream=channel;output.mux(packet)
                if next(master,None) or any(next(v,None) for v in alts.values()):raise ValueError('备选帧数不符。')
        with av.open(str(dest)) as video:
            if video.streams.video[0].frames!=count:return False
        dest.replace(work/'自绘动画.mov')
        report=read(prior/'动效执行.json') if (prior/'动效执行.json').exists() else {}
        report.update(reused=True,replacedFrames=sum(spans[k]['until']-spans[k]['first'] for k in edit['selected']))
        save(work/'动效执行.json',report)
        return True
    except (StopIteration,ValueError,IndexError,AttributeError,OSError,av.FFmpegError):return False
    finally:dest.unlink(missing_ok=True)


def layout(task,work,version='A'):
    plan=read(work/'导演方案.json')
    edit=timeline(task,plan)
    spans=[] if direct_task(task) else trial_ranges(edit,task['director']['locks'])
    selected=[]
    if version=='B':
        chosen=work/'选用备选.json'
        selected=read(chosen) if chosen.is_file() else list(range(len(spans)))
        if not isinstance(selected,list) or not selected or any(type(k)!=int or k not in range(len(spans)) for k in selected):
            raise ValueError('无法匹配所选试镜和剪辑时间。')
    edit.update(spotlight=spans[0] if spans else None,trials=spans,selected=selected,selectedPainting=version)
    reused=version=='B' and reuse_paint(work,edit)
    save(work/'自绘时间线.json',edit)
    return dict(reused=reused,w=edit['target']['width'],h=edit['target']['height'],fps=edit['fps'],
                frames=edit['frames'],seconds=edit['seconds'],spotlight=edit['spotlight'],trials=spans,selected=selected)


def combine(image,overlay):
    a=overlay[:,:,3]
    x,y,w,h=cv2.boundingRect(np.ascontiguousarray(a))
    if w<=0 or h<=0:return 0
    view=image[y:y+h,x:x+w]
    part=overlay[y:y+h,x:x+w]
    alpha=part[:,:,3]
    if cv2.countNonZero(alpha)==0:return 0
    if np.min(alpha)==255:view[:]=part[:,:,:3]
    else:
        front=cv2.cvtColor(part,cv2.COLOR_BGRA2BGR)
        mask=cv2.cvtColor(alpha,cv2.COLOR_GRAY2BGR)
        cv2.add(cv2.multiply(front,mask,scale=1/255),cv2.multiply(view,255-mask,scale=1/255),dst=view)
    # Measure how much of the original is hidden, including translucent pixels.
    return cv2.sumElems(alpha)[0]/(255*image.shape[0]*image.shape[1])


@render_device.retry_cpu
def compose(task,work,ix):
    edit=read(work/'自绘时间线.json')
    audio,tracks=soundtrack(task,edit,work)
    edit['audioLayers']=tracks
    rate=edit['fps'];fps=float(Fraction(rate))
    w=edit['target']['width'];h=edit['target']['height']
    movie=Path.cwd()/f'候选{ix+1}.mp4'
    engine=Graphics(task,edit['plan'])
    style=StylePass(task,edit);engine.style=style
    images=[a for a in task['director']['assets'].values() if a['kind']=='图片' and a.get('required')]
    sources={row['id']:row for row in task['sourceVideos']}
    from film_layers import transit
    count=0;visible=0;probes=[];ok=False
    spans=edit.get('trials',[]) if edit.get('selectedPainting')!='B' else []
    starts={s['first']:(i,s) for i,s in enumerate(spans)}
    spare=spot=alt=None
    master=Encoder(movie,edit,work,audio)
    try:
        with ExitStack() as stack:
            clip=stack.enter_context(av.open(str(work/'自绘动画.mov')))
            clip.streams.video[0].thread_count=2
            stream=clip.decode(video=0)
            for shot in edit['shots']:
                if shot['source']=='canvas':
                    frames=(np.full((h,w,3),(26,19,11),np.uint8) for _ in range(shot['frames']))
                else:frames=video_frames(sources[shot['source']],shot,rate,w,h,work)
                for frame in frames:
                    t=count/fps
                    if count%90==0:
                        save(Path('原创进度.json'),dict(id=task['id'],stage='compositing',frame=count,frames=edit['frames']))
                    layer=next(stream,None)
                    if layer is None:raise ValueError('绘制过程提前结束，请核对动画时长。')
                    b=None
                    if count in starts:
                        k,spot=starts[count]
                        other=stack.enter_context(av.open(str(work/trial_name('另一种画法',k,'.mov'))))
                        other.streams.video[0].thread_count=2
                        alt=other.decode(video=0)
                        spare=Encoder(work/trial_name('备选局部',k,'.mp4'),edit,work)
                        spot.update(best=count,difference=0)
                    if spot:
                        b=next(alt,None)
                        if b is None:raise ValueError('备用画面在指定范围内提前结束。')
                    extra=None
                    if not active_lock(engine.lock,t):
                        if images and shot['source']=='canvas':
                            index=min(len(images)-1,int(count*len(images)/edit['frames']))
                            paste(frame,artwork(images[index]['path'],w,h),w*.5,h*.5)
                        transit(frame,shot['transition'],t-shot['at'])
                        style.prepare(frame,t)
                        if b is not None:extra=frame.copy()
                        if style.allow('photo'):
                            painted=combine(frame,layer.to_ndarray(format='bgra'))
                            if b is not None:combine(extra,b.to_ndarray(format='bgra'))
                            if painted>.001:visible+=1
                            if count%max(1,round(fps*.25))==0:probes.append(round(painted,4))
                        engine.frame(frame,t)
                        if extra is not None:engine.frame(extra,t)
                    master.add(frame)
                    if b is not None:
                        if extra is None:extra=frame
                        spare.add(extra)
                        d=float(cv2.absdiff(cv2.resize(frame,(256,144)),cv2.resize(extra,(256,144))).mean())
                        if d>spot['difference']:spot.update(best=count,difference=d)
                        if count+1==spot['until']:
                            spot['difference']=round(spot['difference'],4)
                            encoder,spare=spare,None
                            encoder.close()
                            spot=alt=None
                    count+=1
            if count!=edit['frames']:raise ValueError('绘制帧数与计划不一致。')
            if not sources and not images and not visible:raise ValueError('纯口播成片没有画面，请实际绘制主画面。')
            ok=True
    finally:
        try:master.close(not ok)
        finally:
            if spare:spare.close(not ok)
    if spans:
        edit['spotlight']=spans[0]
        if task['director'].get('rounds',0):
            items=['自绘动画.mov',*(trial_name('另一种画法',k,'.mov') for k in range(len(spans)))]
            edit['paintDigests']={name:sha(work/name) for name in items}
    for cue in engine.lock.get('shots',[]):
        if not cue['raw'] and not cue['start']<edit['seconds']:
            raise ValueError('指定分镜超出实际成片时长。')
    edit['animation']=dict(visibleFrames=visible,coverage=probes)
    save(work/'自绘时间线.json',edit)
    return movie


def safe_movie(ix):
    path=Path.cwd()/f'候选{ix+1}.mp4'
    if path.is_symlink() or not path.is_file() or path.resolve().parent!=Path.cwd().resolve() or path.stat().st_size<1024:
        raise ValueError(f'请在本轮工作目录直接导出可播放的 {path.name}，不要只交文字。')
    return path


def direct_task(task):
    return (task.get('request',{}).get('productionStyle')=='direct' and
            task['director'].get('delivery')=='direct' and task['director'].get('version')==4)


def audio_digest(file):
    got=subprocess.run([FF,'-v','error','-i',str(file),'-map','0:a:0','-c:a','copy','-f','hash','-hash','sha256','-'],
                       creationflags=HIDE,capture_output=True,check=True)
    return got.stdout.decode('ascii').strip()


def protect_audio(task,movie,folder):
    d=task['director']
    if not d['locks']['audio']:return movie,None
    tracks=d['voices'] or task['sourceVideos']
    if len(tracks)!=1 or task['originalFilm'].get('sampleWindow'):
        rendered=folder/'混音.m4a'
        if not rendered.is_file() or audio_digest(rendered)!=audio_digest(movie):
            raise ValueError('多段原声与合成轨不一致，请检查时间线。')
        return movie,'所选区间按原速顺序拼接，未调音量。合成音轨与导出音轨已逐字节核对。'
    src=Path(tracks[0]['path'])
    with av.open(str(src)) as f:
        stream=f.streams.audio[0]
        codec=stream.codec_context.name
    dest=folder/'原声锁定.mp4'
    ff(['-i',movie,'-i',src,'-map','0:v:0','-map','1:a:0','-c:v','copy','-c:a','copy' if codec in ('aac','mp3','alac') else 'alac',
        '-movflags','+faststart',dest])
    if codec in ('aac','mp3','alac'):
        if audio_digest(src)!=audio_digest(dest):raise ValueError('原声音轨比对失败。')
        return dest,'完整音轨已逐字节核对'
    return dest,'已从原始音源无损合并'


def locked_pictures(task,movie,edit):
    from creator_review import comparison_frames
    results=[]
    sources={r['id']:r for r in task['sourceVideos']}
    duration=metadata(movie)['seconds']
    for shot in task['director']['locks']['shots']:
        if not shot.get('raw'):continue
        for portion in (.12,.33,.51,.72,.93):
            at=shot['start']+portion*(shot['end']-shot['start'])
            source,local=at_source(edit,at)
            src=sources.get(source)
            if not src:raise ValueError('锁定区间未对应到正片。')
            before=np.asarray(list(comparison_frames(Path(src['path']),local,src['end']))[1][0])
            after=np.asarray(list(comparison_frames(movie,at,duration))[1][0])
            diff=float(np.mean(cv2.absdiff(before,after)))
            if diff>13:
                raise ValueError(f'用户锁定的 {at:.3f} 秒原画已变化，请还原原始帧及顺序。')
            results.append(dict(at=round(at,3),meanDifference=round(diff,3)))
    return results


def check(task,movie,work):
    from film_studio import scaled_images
    timeline_data=read(work/'自绘时间线.json')
    doc=work/('审片'+timeline_data.get('selectedPainting','A'));doc.mkdir(exist_ok=True)
    movie,audio=protect_audio(task,movie,work)
    target=timeline_data['target']
    info=inspect_video(movie,target,target['needsAudio'])
    ff(['-xerror','-threads','3','-i',movie,'-map','0:v:0','-map','0:a?','-f','null','-'])
    digest=sha(movie)
    reject_reference_copy(task,movie,digest)
    for item in task['sourceVideos']:
        original=Path(item['path'])
        if original.stat().st_size==movie.stat().st_size and sha(original)==digest:
            raise ValueError('导出文件与上传的正片完全相同，请根据本次内容真正完成作品。')
    checks=locked_pictures(task,movie,timeline_data)
    direct=direct_task(task)
    art={'files':[]} if direct else probe(movie,0,info['seconds'],doc)
    answer=dict(sha256=digest,seconds=info['seconds'],rate=info['rate'],frames=info['frames'],
                audio=art.get('audio'),pictures=scaled_images(art['files'],doc),audioLock=audio,protected=checks,
                cuts=[round(s['at'],3) for s in timeline_data['shots']])
    fps=float(Fraction(timeline_data['fps']))
    pairs=[]
    for k,spot in enumerate(timeline_data.get('trials',[])):
        if spot.get('difference',0)<=.32:continue
        at=spot['best']/fps
        target=doc/trial_name('同秒试镜',k,'.jpg')
        try:
            comparison=compare(movie,info['seconds'],work/trial_name('备选局部',k,'.mp4'),at,
                               (spot['best']-spot['first'])/fps,doc,window=(spot['first']/fps,(spot['until']-1)/fps))
            shutil.copyfile(doc/'剪法对照.jpg',target)
            pairs.append(dict(index=k,start=spot['first']/fps,end=spot['until']/fps,
                              pair=str(target.resolve()),comparison=comparison))
        except ValueError as exc:
            if '画面几乎相同' not in str(exc):raise
    if pairs:
        shutil.copyfile(pairs[0]['pair'],doc/'剪法对照.jpg')
        answer.update(comparison=pairs[0]['comparison'],pair=str((doc/'剪法对照.jpg').resolve()),trials=pairs)
    if (work/'动效执行.json').is_file():answer['rendering']=read(work/'动效执行.json')
    # Give the reviewer measured ranges, never the author's explanation.
    if task['sourceVideos']:
        values=timeline_data['animation']['coverage']
        answer['overlay']=dict(peak=max(values,default=0),overHalfAt=[round(i*max(1,round(fps*.25))/fps,3) for i,v in enumerate(values) if v>.5][:36])
    if direct:answer.update(verification='technical')
    save(doc/'审片资料.json',answer)
    return answer


def deliver(task,movie,work,ix):
    edit=read(work/'自绘时间线.json')
    doc=work/('审片'+edit.get('selectedPainting','A'))
    if task['director']['locks']['audio'] and (work/'原声锁定.mp4').is_file():movie=work/'原声锁定.mp4'
    if movie.is_symlink() or not movie.resolve().is_relative_to(Path.cwd().resolve()):raise ValueError('工作文件无效。')
    summary=read(Path('本次执行.json'))
    details=read(doc/'审片资料.json')
    direct=direct_task(task) and details.get('verification')=='technical'
    author=not direct and author_delivery(task,summary)
    verdict=(dict(verdict='技术检查',picture='已检查尺寸、帧率、时长与视频解码。',sound='已验证所需音轨与整片解码。',
                  summary='本机音画检查通过，未调用独立审片。',issues=[],moments=[])
             if direct else author_opinion(summary) if author else read(doc/'审片结论.json'))
    digest=sha(movie)
    if digest!=details['sha256'] or digest!=summary['chosenDigest']:raise ValueError('文件在复核后又发生变化。')
    info=inspect_video(movie,edit['target'],edit['target']['needsAudio'])
    approved=verdict['verdict']=='通过' and not any(i['severity']=='必须改' for i in verdict['issues'])
    plan=edit['plan']
    summary.update(openCreation=True,mode=task['director']['mode'],concepts=plan['concepts'],winner=plan['winner'],opinion=verdict,
                   poster=plan.get('poster'),layerCount=len(plan['layers']),shots=len(edit['shots']),
                   topic=plan['topic'],genre=plan['genre'],takeaway=plan['takeaway'],reason=plan['reason'],
                   subtitleNote=plan.get('subtitleNote'),subtitleCount=sum(r['kind']=='subtitle' for r in plan['layers']),
                   selectedPainting=edit.get('selectedPainting','A'),spotlight=edit.get('spotlight'),overlay=details.get('overlay'),
                   trials=edit.get('trials',[]),selectedTrials=edit.get('selected',[]),rendering=details.get('rendering'),
                   audioChecks=edit.get('audioChecks',[]),renderedFrames=edit.get('animation',{}).get('visibleFrames'),
                   effects=edit.get('appliedEffects',[]),program=plan['composition'],
                   protection=details['protected'],audioLock=details.get('audioLock'),variant=movie.name,
                   subtitleMode=task['director']['subtitles'],presetMode=task['director']['borrow'],chosenTake=ix+1,
                   inspirations=[x['name'] for x in task.get('videoReferences',[])])
    review=dict(picture=verdict['picture'],sound=verdict['sound'],accepted=approved,changes=verdict['summary'],
                moments=verdict['moments'],references=[r for r in plan.get('observations',[]) if any(
                    ref['id']==r['id'] and ref['start']<=r['at']<ref['end'] for ref in task['videoReferences'])])
    drawn=set((details.get('rendering') or {}).get('drawn',[]))
    summary['visualNotes']=[{k:r[k] for k in ('id','name','state')} for r in task['director'].get('visualNotes',[])]
    summary['visualGuideId']=(task['director'].get('visualGuide') or {}).get('id')
    summary['supplies']=[dict(name=row['name'],status=row['status'],used=row.get('id') in drawn)
                         for row in task['director'].get('supply',{}).get('items',[])]
    proof=dict(id=task['id'],sha256=digest,review=review,director=summary,technical=info)
    if direct:
        if summary.get('chosenReview') or summary.get('passes'):raise ValueError('直出和独立复看记录不能混用。')
        summary['verification']=proof['verification']='technical'
        review.update(accepted=False,method='technical')
    elif author:
        summary['verification']=proof['verification']='opencode-technical'
        review.update(accepted=False,method='technical')
    if details.get('comparison'):
        jpg=doc/'剪法对照.jpg'
        if sha(jpg)!=details['comparison']['imageSha256']:raise ValueError('候选对照与本版不一致。')
        proof.update(comparison=details['comparison'],comparisonImage=base64.b64encode(jpg.read_bytes()).decode('ascii'))
    if task['request'].get('generateCover') and (author or approved or (direct and task['request'].get('coverReferences'))):
        pending=cover_delivery(task,movie,doc,summary,proof)
        if pending:return dict(coverTask=pending)
    edit.update(sha256=digest,openCreation=True,master=movie.name,review=verdict)
    save(Path('可编辑时间线.json'),edit)
    write_ae(edit,task,work,'A')
    (work/'本片动画.js').write_text('// paint(ctx,t,W,H,images,duration,alternate,motion,THREE)\n'+plan['paint'],'utf8')
    def stamp(t):
        h,v=divmod(round(t*1000),3600000);m,v=divmod(v,60000);s,ms=divmod(v,1000)
        return f'{h:02}:{m:02}:{s:02},{ms:03}'
    lines=[f"{i}\n{stamp(r['start'])} --> {stamp(r['end'])}\n{r['text']}\n" for i,r in enumerate(
        (x for x in plan['layers'] if x['kind']=='subtitle'),1)]
    if lines:(work/'补充字幕.srt').write_text('\n'.join(lines),'utf-8-sig')
    save(Path('原创审核.json'),proof)
    master=Path('结果.mp4')
    if master.is_symlink() or (master.exists() and master.stat().st_nlink>1):
        raise ValueError('请将本片交付为本地常规视频文件。')
    if not master.exists() or sha(master)!=digest:shutil.copyfile(movie,master)
    save(Path('创作记录.json'),summary)
    return dict(ok=True,digest=digest,approved=approved,technicalOnly=direct or author,seconds=info['seconds'])


def run(task,command,ix,work,version='A'):
    if task['director']['version']!=4:raise ValueError('创作任务版本不匹配。')
    if command=='layout-open':return layout(task,work,version)
    movie=compose(task,work,ix) if command=='inspect-open' else safe_movie(ix)
    if command=='inspect-open':return check(task,movie,work)
    return deliver(task,movie,work,ix)
