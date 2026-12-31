"""Compile the user's panel choices into the actual cut, not just a model prompt.

All times here are source seconds unless explicitly labelled as output seconds.
No input paths, executable names or effects are supplied by the model.
"""
import copy
import math


class ReferencePace:
    """Measure visual changes while the existing scanner decodes a reference.
    Return aggregate hints only. The edit must use the timing of the real footage."""
    def __init__(self):
        self.prev=None
        self.before=None
        self.stamp=None
        self.cuts=[]
        self.flashes=0
        self.still=0
        self.fast=0
        self.samples=0

    def observe(self,frame,at):
        import cv2 as cv
        image=cv.resize(frame,(64,36),interpolation=cv.INTER_AREA)
        if self.before is not None:
            def change(a,b):
                return sum(cv.mean(cv.absdiff(a,b))[:3])/3.
            jump=change(self.before,self.prev)
            settled=change(self.prev,image)
            diff=change(self.before,image)
            self.samples+=1
            if jump<3:
                self.still+=1
            elif jump>15:
                self.fast+=1
            if min(jump,settled)>35 and diff<min(jump,settled)*.55:
                self.flashes+=1
            elif jump>32 and jump>2.3*settled and diff>jump*.68:
                if not self.cuts or self.stamp-self.cuts[-1]>.25:
                    self.cuts.append(self.stamp)
        self.before,self.prev,self.stamp=self.prev,image,at

    def summary(self):
        from statistics import median
        gaps=[b-a for a,b in zip(self.cuts,self.cuts[1:])]
        return dict(possibleCuts=len(self.cuts),typicalSeconds=round(median(gaps),2) if gaps else None,
                    flashCandidates=self.flashes,quietFraction=round(self.still/max(1,self.samples),2),
                    fastFraction=round(self.fast/max(1,self.samples),2))


def finite(n):
    return type(n) in (int,float) and math.isfinite(n)


def limit(value,seconds,step):
    return max(1,min(5,round(seconds/step))) if value==-1 else value


def marks(shot):
    result=[]
    for hit in shot.get('hits',[]):
        if not isinstance(hit,list) or len(hit)!=4 or not finite(hit[0]) or not shot['start']<=hit[0]<=shot['end']:
            raise ValueError('请核对战果所在的录像与时刻。')
        result.append(hit[0])
    return result


def fit(shots,minimum,maximum,sources,selection):
    """Prefer intact action over filler. Expand only within the selected recording.
    Trim quiet handles first. Do not repeat footage to reach a lower bound."""
    def length(s):
        return (s['end']-s['start'])/s['speed']
    def anchors(s):
        times=marks(s)
        if s.get('pose'):
            times.append(s['pose']['time'])
        if selection and selection['file']==s['file'] and s['start']<=selection['time']<s['end']:
            times.append(selection['time'])
        return times
    total=sum(map(length,shots))
    if total<minimum:
        deficit=minimum-total
        # Use the available handles on both sides. A short last shot must not
        # prevent an earlier shot with usable context from filling the range.
        for balanced in (True,False):
            for i,s in enumerate(shots):
                if deficit<=.00001:
                    return
                if s.get('precut'):
                    continue
                others=[t for t in shots if t is not s and t['file']==s['file']]
                if any(t['start']<s['end'] and t['end']>s['start'] for t in others):
                    continue
                prev=max([0]+[t['end'] for t in others if t['end']<=s['start']])
                end=min([sources[s['file']]]+[t['start'] for t in others if t['start']>=s['end']])
                gap=deficit*s['speed']/(len(shots)-i if balanced else 1)
                # Keep handles close to the action. Do not pad with long waiting screens.
                head=min(2.5,s['start']-prev,gap*.6)
                tail=min(2.,max(0,end-s['end']),gap-head)
                head=min(2.5,s['start']-prev,gap-tail)
                s['start']-=head
                s['end']+=tail
                deficit-=(head+tail)/s['speed']
        return
    if total<=maximum:
        return
    for s in sorted(shots,key=length,reverse=True):
        points=anchors(s)
        rate=s['speed']
        head=max(0,min(points)-s['start']-.60) if points else 0
        tail=max(0,s['end']-max(points)-.48) if points else max(0,s['end']-s['start']-1.1)
        trim=min(total-maximum,(head+tail)/rate)
        if trim>0:
            cut=min(head,trim*rate)
            s['start']+=cut
            s['end']-=max(0,trim*rate-cut)
            total-=trim
        if total<=maximum+.00001:
            return
    # Drop the least informative whole shot first if all the action cannot fit.
    while len(shots)>1 and total>maximum+.00001:
        candidates=[(bool(anchors(s)),i==len(shots)-1,len(marks(s)),length(s),i)
                    for i,s in enumerate(shots)
                    if not (selection and s['file']==selection['file'] and s['start']<=selection['time']<s['end'])]
        if not candidates:
            break
        idx=min(candidates)[-1]
        if total-length(shots[idx])<minimum:
            break
        total-=length(shots.pop(idx))
    if total<=maximum+.00001:
        return
    for s in sorted(shots,key=length,reverse=True):
        seconds=min(total-maximum,max(0,length(s)-.85))
        if seconds<=.00001:
            continue
        span=(length(s)-seconds)*s['speed']
        points=anchors(s)
        focus=max(points) if points else s['end']-.45
        if selection and s['file']==selection['file'] and s['start']<=selection['time']<s['end']:
            focus=selection['time']
        start=max(s['start'],min(s['end']-span,focus-span*.7))
        s.update(start=start,end=start+span)
        s['hits']=[h for h in s.get('hits',[]) if start<=h[0]<start+span]
        if s.get('pose') and not start<s['pose']['time']<start+span:
            s.pop('pose')
        total-=seconds
    if total>maximum+.01:
        raise ValueError('选定时长放不下这些镜头和确认动作，请减少镜头或放宽时长。')


def prepare(task,raw,grant):
    """Discard untrusted rendering controls. Keep the model's source selections."""
    opt=task['editOptions']
    raw=copy.deepcopy(raw)
    shots=raw.get('shots') if isinstance(raw,dict) else None
    if not isinstance(shots,list) or not shots or len(shots)>2048:
        raise ValueError('请提供本次录像的有效剪辑方案。')
    sources={m['id']:m['seconds'] for m in task['recordings']}
    motion=grant.get('motion')
    speed=1.12 if opt['speed'] and motion!='original' else 1.
    raw['speed']=speed
    raw.pop('opening',None)
    for s in shots:
        if (not isinstance(s,dict) or not isinstance(s.get('file'),str) or s['file'] not in sources
                or not finite(s.get('start')) or not finite(s.get('end'))
                or not 0<=s['start']<s['end']<=sources[s['file']]+.001):
            raise ValueError('镜头必须落在正片录像内，参考只用于学习剪法。')
        s['speed']=1. if s.get('precut') else speed
        if not isinstance(s.get('hits',[]),list):
            raise ValueError('请核对录像的战果标记。')
        marks(s)
        s['hits']=sorted(s.get('hits',[]),key=lambda h:h[0])
        if 'precut' in s and type(s['precut']) is not bool:
            raise ValueError('请重新确认是否为已剪片段。')
        p=s.get('pose')
        if p is not None and (not isinstance(p,dict) or not finite(p.get('time')) or not s['start']<=p['time']<=s['end']):
            raise ValueError('请核对慢动作的时间。')
        for k in ('ramps','panelRamps','blur','hitFx','poseFx','bars','grade','sharpen','accentSound'):
            s.pop(k,None)
        if motion in ('original','transition') or (opt['slow']==0 and motion!='slow'):
            s.pop('pose',None)
        elif p:
            p.pop('lead',None)
    duration=sum((s['end']-s['start'])/s['speed'] for s in shots)
    quota=limit(opt['slow'],duration,17) if task['knifePolicy']=='delegate' else 0
    upper=math.inf
    if opt['duration']!='auto':
        low,upper=map(int,opt['duration'].split('-'))
        fit(shots,low,upper,sources,grant.get('mark'))
    if task['knifePolicy']!='delegate':
        return raw
    # A named action takes precedence. Otherwise choose the recovery right after
    # the last confirmed result. Never synthesize a result to fill a quota.
    candidates=[]
    hok=task['highlightGame']=='hok'
    focus=opt.get('slowFocus','auto') if hok else 'auto'
    for i,s in enumerate(shots):
        p=s.pop('pose',None)
        if not quota or s.get('precut'):
            continue
        events=sorted(marks(s))
        anchors=[]
        if p and focus!='wave' and not (focus=='skill' and events and p['time']<events[-1]):
            anchors.append((0,p['time']))
        if events:
            if hok:
                # A combo may have several confirmed results. Never interrupt it
                # at an early kill. A skill tail can follow the final hit.
                at=events[-1]
                if focus=='skill':
                    at+=min(.16,(s['end']-at)/2)
                anchors.append((1,at))
            else:
                for t in reversed(events):
                    anchors.append((1 if t==events[-1] else 2,t+min(.24,(s['end']-t)/2)))
        for priority,at in anchors:
            # Keep enough source handles for a real ramp, not an extended freeze.
            half=min(.19,(at-s['start'])/s['speed']*.85,(s['end']-at)/s['speed']*.85)
            if half>=.07:
                candidates.append((priority,-int(i==len(shots)-1),-i,-at,half))
    space=upper-sum((s['end']-s['start'])/s['speed'] for s in shots)
    if candidates and space<.45*quota:
        # Borrow quiet handles where possible. Keep all chosen action anchors.
        for i,s in enumerate(shots):
            if space>=.45*quota:
                break
            if s.get('precut'):
                continue
            event=marks(s)+[-t for _,__,j,t,_ in candidates if -j==i]
            spare=(min(event)-s['start'] if event else s['end']-s['start'])/s['speed']-.85
            trim=max(0,min(spare,.45*quota-space))
            s['start']+=trim*s['speed']
            space+=trim
    chosen=0
    for priority,_,idx,neg,half in sorted(candidates):
        if chosen>=quota or space<.14:
            break
        s=shots[-idx]
        at=-neg
        ramps=s.setdefault('panelRamps',[])
        if (task['highlightGame']=='hok' and ramps) or any(abs(r[0]-at)<1.35 for r in ramps):
            continue
        extra=min(.54,2.9*half,space)
        ramps.append([at,half,extra])
        ramps.sort()
        space-=extra
        chosen+=1
    return raw


def curve(shot,fps,np):
    """Invert a smooth, increasing local time map, preserving both clip boundaries."""
    speed=shot['speed']
    start=shot['src']
    duration=shot['panelEnd']-start
    base=np.linspace(0,duration/speed,max(16,shot['n']*4+1))
    output=base.copy()
    for center,half,extra in shot['ramps']:
        u=np.clip((base-(center-start)/speed+half)/(2*half),0.,1.)
        output+=extra*u*u*(3.-2.*u)
    return start+np.interp(np.arange(shot['n'])/fps,output,base)*speed


def sequence(records,seconds):
    """Distribute the soundtrack over the timeline with short, real crossfades."""
    overlap=min(.24,seconds/(len(records)*6),min(m['seconds'] for m in records)*.15)
    remaining=seconds+overlap*(len(records)-1)
    lengths=[0.]*len(records)
    for i in sorted(range(len(records)),key=lambda i:records[i]['seconds']):
        size=min(records[i]['seconds'],remaining/lengths.count(0.))
        lengths[i]=size
        remaining-=size
    cursor=0.
    rows=[]
    for i,(item,length) in enumerate(zip(records,lengths)):
        rows.append(dict(file=item['file'],at=cursor,length=length,join=overlap if i else 0.))
        cursor+=length-overlap
    return rows


def finish(task,plan):
    opt=task['editOptions']
    shots=plan['shots']
    fps=plan.get('fps',60)
    total=sum(s['n'] for s in shots)/fps
    active=[s for s in shots if s.get('combat') and not s.get('precut')]
    valid=[]
    for i,s in enumerate(active):
        hits=s.get('hits',[])
        for j,h in enumerate(hits):
            end=j==len(hits)-1
            if task['highlightGame']=='hok' and not end:
                continue
            valid.append((not end,h[1] not in ('灭队','头部击倒','头部击败'),-i,-j))
    count=limit(opt['heavy'],total,21)
    chosen=set()
    for _,__,i,j in sorted(valid):
        if len(chosen)>=count:
            break
        hits=active[-i]['hits']
        if any(a==-i and abs(hits[b][0]-hits[-j][0])<fps*.35 for a,b in chosen):
            continue
        chosen.add((-i,-j))
    for i,s in enumerate(active):
        ids=[j for j,h in enumerate(s.get('hits',[])) if (i,j) in chosen]
        s.update(impactIndices=ids,multiShake=opt['shake'],motionBlur=opt['blur'],
                 hitFx=bool(ids) or (opt['shake'] and bool(s.get('hits'))),
                 blur=1. if opt['blur'] else 0.,bars=bool(ids) and s.get('bars',False))
        if opt['style']=='clean':
            s.update(grade=False,sharpen=False)
        if not count or opt['style']=='clean' or task['highlightGame']!='delta':
            s.pop('opening',None)
            if 'in' in s and (not count or opt['style']=='clean'):
                s['in']='cut'
        if not opt['blur'] and s.get('in')=='zoom':
            s['in']='cut'
    songs=task.get('soundtracks',[])
    if len(songs)>1 or (songs and songs[0]['seconds']<total-.01):
        plan.update(musicStart=0.,musicSequence=sequence(songs,total))
    elif songs and 'musicCue' not in plan:
        plan['musicStart']=min(max(0.,songs[0]['seconds']-total),plan.get('musicStart',0))
    requested=opt['duration']
    short=requested!='auto' and total+.01<int(requested.split('-')[0])
    plan['panelResult']=dict(style=opt['style'],duration=round(total,3),short=short,requested=requested,
        slow=sum(len(s.get('ramps',[]))+int(bool(s.get('pose'))) for s in shots),
        heavy=len(chosen),songs=len(songs),speed=opt['speed'],blur=opt['blur'],shake=opt['shake'])
