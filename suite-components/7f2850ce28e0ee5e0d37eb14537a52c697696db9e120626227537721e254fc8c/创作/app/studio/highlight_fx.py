"""Browse the installed effect library and apply its original renderers to highlight footage."""
from functools import lru_cache
from pathlib import Path
import highlight_standard
import json
import io
import math
import os
import re
import subprocess
import sys

import av
import cv2
import numpy as np
from PIL import Image

import stylemix


KINDS = ('转场', '通用效果', '调色', '文字', '排版')
SHARED = ('转场', '叠层', '文字', '音效')
REF_NAMES = {'flash':'亮闪', 'dip':'暗闪', 'push':'推进', 'pan':'横移', 'none':'直接切换',
             'dissolve':'叠化', 'gate':'中线打开', 'blade':'斜切', 'slide':'横向推移', 'page':'向上揭开'}


def catalog():
    return {}


def public_catalog():
    return []


@lru_cache(maxsize=40)
def measured(path, stamp, length):
    """Find reproducible changes in this clip; each suggestion carries its actual source range."""
    count = max(3,min(120,math.ceil(length*10)))
    times,frames = [],[]
    with av.open(path) as film:
        track=film.streams.video[0]
        # Short references decode sequentially; long references seek to a bounded sample.
        if length>24:
            for i in range(count):
                target=i*length/count
                film.seek(int(target*1e6))
                fr=next((x for x in film.decode(track) if x.time is not None and x.time>=target),None)
                if fr is not None:
                    times.append(fr.time);frames.append(fr.reformat(width=144,height=80,format='rgb24').to_ndarray())
        else:
            for fr in film.decode(track):
                if fr.time is None or fr.time+1e-5<len(frames)*length/count:
                    continue
                times.append(fr.time);frames.append(fr.reformat(width=144,height=80,format='rgb24').to_ndarray())
    if len(frames)<3:
        return []
    images=np.asarray(frames,dtype=np.float32)
    luma=images.mean(axis=(1,2,3));delta=np.abs(np.diff(images,axis=0)).mean(axis=(1,2,3))
    found={}
    def add(mode,kind,first,last,score):
        if mode not in found or found[mode][0]<score:
            start=round(max(0,times[max(0,first)]),3)
            end=round(min(length,times[min(last,len(times)-1)]+length/count),3)
            found[mode]=(float(score),dict(id='ref-'+mode,name=REF_NAMES[mode],mode=mode,kind=kind,
                        begin=start,end=end,source='reference'))
    for i in range(1,len(frames)-1):
        for j in range(i+1,min(i+5,len(frames))):
            if times[j]-times[i-1]>.48:break
            peak=min(luma[i]-luma[i-1],luma[i]-luma[j])
            dip=min(luma[i-1]-luma[i],luma[j]-luma[i])
            if peak>28:add('flash','通用效果',i-1,j,peak)
            if dip>28:add('dip','通用效果',i-1,j,dip)
    # Compare both sides of the strongest changes, including soft scene changes.
    blocked=set()
    for k in np.argsort(delta)[::-1][:12]:
        i=int(k)
        if i in blocked or delta[i]<10:continue
        a=max(0,i-3);b=min(len(frames)-1,i+4)
        if np.abs(images[a]-images[b]).mean()<26:continue
        mode=stylemix.transition_motion([Image.fromarray(f) for f in frames[a:b+1]],times[b]-times[a])
        key='none' if delta[i]>max(24,float(np.median(delta[a:b]))*3) else (mode or ('none',0))[0]
        add(key,'转场',a,b,delta[i]);blocked.update(range(i-3,i+4))
        if len(blocked)>=14:break
    for i in range(0,len(frames)-3,3):
        if max(delta[i:i+3])>27:continue
        traits=stylemix.motion_traits([Image.fromarray(f) for f in frames[i:i+4]])
        zoom=traits.get('zoom',0);drift=abs(traits.get('drift',0))
        if zoom>.016:add('push','通用效果',i,i+3,zoom)
        if drift>.026:add('pan','通用效果',i,i+3,drift)
    return sorted((v[1] for v in found.values()),key=lambda x:x['begin'])


def reference_effects(ref):
    path=Path(ref['path'])
    return measured(str(path),path.stat().st_mtime_ns,float(ref['seconds']))


@lru_cache(maxsize=96)
def cue_poster(path,stamp,mode,begin,end):
    from taste_library import grab
    with av.open(path) as film:
        st=film.streams.video[0]
        frames=[grab(st,film,begin+(end-begin)*f) for f in (.2,.5,.8)]
    if mode in ('flash','dip'):
        frame=(max if mode=='flash' else min)(frames,key=lambda im:im.convert('L').resize((1,1)).getpixel((0,0)))
    else:frame=frames[1]
    frame.thumbnail((480,270));buf=io.BytesIO();frame.save(buf,'JPEG',quality=83)
    return buf.getvalue()


def checked_ids(value, pool, label):
    if not isinstance(value,list) or any(not isinstance(k,str) or k not in pool for k in value):
        raise ValueError('请重新选择'+label+'，部分条目已不可用。')
    return list(dict.fromkeys(value))


def snapshot(req,media):
    """Resolve browser-supplied IDs against local files before handing the task to the chat."""
    if req.get('workspace')!='highlights':
        return None
    bank=catalog()
    chosen=checked_ids(req.get('highlightPresets',[]),bank,'击杀秀预设')
    film=checked_ids(req.get('highlightFilmPresets',[]),bank,'成片效果')
    chosen=list(dict.fromkeys(chosen+film))
    auto=req.get('highlightAuto',False)
    if not isinstance(auto,bool):raise ValueError('AI 补选设置无效。')
    key=(req.get('refs') or {}).get('击杀秀')
    ref=media.get(key) if key else None
    if key and (not ref or ref.get('role')!='击杀秀'):raise ValueError('请重新选择击杀秀参考。')
    ids=req.get('referenceEffects',[])
    cues={x['id']:x for x in reference_effects(ref)} if ref and (ids=='auto' or ids) else {}
    keep=list(cues) if ids=='auto' else checked_ids(ids,cues,'参考片效果')
    options={k:v for k,v in bank.items() if k in chosen or (auto and v['kind'] in ('转场','通用效果','调色'))}
    return dict(chosen=chosen,bank=options,auto=auto,filmVersion=1,productionStandard=highlight_standard.text(),reference=[cues[i] for i in keep],
                referenceId=key or '',referenceName=ref['name'] if ref else '')


def choices(context,row):
    if not context:return []
    bank=context['bank']
    ids=context['chosen'][:]
    if context['auto']:
        additional=[k for k in row.get('suggestedEffects',[]) if k in bank and k not in ids]
        ids.extend(dict.fromkeys(additional[:2]))
    return [dict(bank[k],source='library' if k in context['chosen'] else 'ai-library') for k in ids]+context['reference']


def segment(src,start,n,dest,fps,ff):
    ff(['-ss',start/fps,'-i',src,'-map','0:v','-an','-vf',f'fps={fps},setpts=PTS-STARTPTS',
        '-frames:v',n,'-threads','2','-c:v','libx264','-preset','ultrafast','-crf','13',dest])


def render_accent(item,clip,output,n,fps,title,ff):
    if item['source']=='reference':
        phase=f'sin(PI*n/{max(1,n-1)})'
        if item['mode'] in ('flash','dip'):
            peak=.46 if item['mode']=='flash' else -.52
            vf=f"eq=brightness='{peak}*{phase}':eval=frame"
        else:
            z=f"1+0.10*abs(sin(PI*on/{max(1,n-1)}))" if item['mode']=='push' else '1.08'
            x='iw/2-iw/zoom/2' if item['mode']=='push' else f"(iw-iw/zoom)*on/{max(1,n-1)}"
            vf=f"zoompan=z='{z}':x='{x}':y='ih/2-ih/zoom/2':d=1:s=960x540:fps={fps}"
        ff(['-i',clip,'-vf',vf,'-an','-frames:v',n,'-threads','2','-c:v','libx264',output]);return
    raise ValueError('请选用已导入参考片中的效果。')


def overlay_patches(src,patches,dest,fps,ff):
    """Replace only the event frames. All other frames and the original audio keep their timing."""
    args=['-filter_complex_threads','2','-i',src]
    chain=['[0:v]setpts=PTS-STARTPTS[base0]']
    for i,(start,n,path) in enumerate(patches,1):
        args+=['-i',path]
        chain.append(f'[{i}:v]fps={fps},scale=960:540,setsar=1,tpad=stop_mode=clone:stop_duration={n/fps},trim=end_frame={n},setpts=PTS-STARTPTS+{start}/{fps}/TB[p{i}]')
        chain.append(f"[base{i-1}][p{i}]overlay=eof_action=pass:repeatlast=0:enable='gte(n,{start})*lt(n,{start+n})'[base{i}]")
    ff([*args,'-filter_complex',';'.join(chain),'-map',f'[base{len(patches)}]','-map','0:a?','-c:a','copy',
        '-c:v','libx264','-threads','3','-preset','veryfast','-crf','17',dest])


def apply(src,summary,groups,work,fps,progress,ff):
    events=[];report=[];offset=0
    for chapter,items in zip(summary,groups):
        end=round(chapter['seconds']*fps)
        starts=sorted({0,*[round(e['start']*fps) for e in chapter['shotEffects']]})
        limits=starts+[end]
        bank={v['id']:v for v in items}
        for cut in chapter['transitions']:
            if cut['id'].startswith('ref-'):
                cue=bank.get(cut['id'])
                if cue:report.append(dict(cue,at=(offset+round(cut['at']*fps))/fps))
        grades=[v for v in items if v['kind']=='调色']
        accents=[v for v in items if v['kind'] not in ('调色','转场')]
        title=chapter.get('effectTitle') or ''.join(chapter.get('captions',[])) or '精彩时刻'
        for i,item in enumerate(grades):
            a=round(end*i/len(grades));b=round(end*(i+1)/len(grades))
            if b>a:events.append((0,offset+a,b-a,item,title))
        cues={cue['id']:cue for cue in chapter.get('effectCues',[])}
        for i,item in enumerate(accents):
            duration=max(3,round(fps*({'flash':.32,'dip':.32,'push':.85,'pan':.85}.get(item.get('mode'),1.7))))
            if item['id'] in cues:
                cue=cues[item['id']];at=cue['atFrame']
                stop=next(boundary for boundary in limits if boundary>at)
                n=min(stop-at,cue['frames'])
                item=dict(item,cueAligned=True)
            else:
                pos=min(len(starts)-1,int((i+.5)*len(starts)/len(accents)))
                a,b=limits[pos:pos+2]
                n=min(b-a,duration)
                center=round(end*(i+.5)/len(accents))
                at=max(a,min(b-n,center-n//2))
            if n:events.append((1,offset+at,n,item,title))
        offset+=end
    current=src;serial=0
    def event_info(item,start,n):
        return dict(id=item['id'],name=item['name'],kind=item['kind'],source=item['source'],at=round(start/fps,3),
                    seconds=round(n/fps,3),**{k:item[k] for k in ('begin','end') if k in item})
    def merge(patches):
        nonlocal current,serial
        if not patches:return
        serial+=1;dest=work/f'fx-pass-{serial}.mp4'
        overlay_patches(current,patches,dest,fps,ff);current=dest
    for layer in (0,1):
        patches=[]
        for which,start,n,item,title in events:
            if which!=layer:continue
            if len(patches)>=12 or any(start<p+length and p<start+n for p,length,_ in patches):
                merge(patches);patches=[]
            idx=len(report);clip=work/f'fx-in-{idx}.mp4';out=work/f'fx-out-{idx}.mp4'
            progress('套用'+item['name'])
            segment(current,start,n,clip,fps,ff)
            try:render_accent(item,clip,out,n,fps,title,ff)
            except Exception as exc:raise ValueError('预设「'+item['name']+'」未能套用：'+str(exc)) from exc
            patches.append((start,n,out));report.append(event_info(item,start,n))
        merge(patches)
    return current,sorted(report,key=lambda v:v['at'])
