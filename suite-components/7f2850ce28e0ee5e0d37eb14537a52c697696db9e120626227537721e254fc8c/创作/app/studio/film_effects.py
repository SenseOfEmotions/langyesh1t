"""Resolve style picks once, then evaluate them at the actual time of each output frame."""
from functools import lru_cache
import cv2
import numpy as np

from film_layers import unit,ease,smooth,transit,line,active_lock,accent

TRANSITIONS=('dissolve','blade','gate','slide','page','flash','dip','push','pan','pulse','light','black')
TEXT_TYPES=('type','scan','ink','gold')
ROLES=('片头','正文动效','片尾')


def compile_picks(task,edit):
    contract=task.get('presetRules') or {}
    ranges=contract.get('periods',{})
    chapters=task['request'].get('chapters',[])
    seconds=edit['seconds']
    effect_points=[]
    def appropriate(scope,role):
        if scope!='全片':return [scope]
        if role=='片头文字':role='片头'
        if role in ('正文文字','解说字幕'):role='正文动效'
        if role=='片尾文字':role='片尾'
        found=[f'c{i}' for i,c in enumerate(chapters) if c['type']==role]
        return found if role in ROLES and found else ['全片']
    for rule in contract.get('effects',[]):
        for scope in appropriate(rule['scope'],rule['role'] if rule['key']!='copy' else rule['name']):
            a,b=ranges.get(scope,(0,seconds))
            if scope=='全片':b=seconds
            if a>=seconds:continue
            b=min(b,seconds)
            key=rule['key']
            mode=rule.get('mode')
            if mode in TRANSITIONS and key not in TRANSITIONS:key=mode
            effect_points.append(dict(rule,key=key,start=a,end=b))
    edit['appliedEffects']=effect_points
    for rule in effect_points:
        if rule['key']!='copy':continue
        msg=rule['text']
        if any(msg.strip()==l['text'].strip() for l in edit['plan']['layers']):continue
        a=rule['start'];b=rule['end']
        title='标题' in rule['name'] or '片头' in rule['name']
        end=min(a+max(1.5,min(4,len(msg)*.21)),b)
        edit['plan']['layers'].append(dict(start=a,end=end,kind='title' if title else 'subtitle',
             position='top' if title else 'bottom',text=msg,sub='',art='',color=edit['plan']['accent'],x=.5,y=.5))
    return effect_points


@lru_cache(maxsize=2)
def vignette(width,height):
    y,x=np.ogrid[-1:1:complex(height),-1:1:complex(width)]
    return (1-.24*np.clip(x*x+y*y-.55,0,1)).astype('float32')[:,:,None]


class StylePass:
    def __init__(self,task,edit):
        self.rules=edit.get('appliedEffects') or []
        self.duration=edit['seconds']
        self.accent=accent(edit['plan']['accent'])
        self.step=edit['seconds']/edit['frames']
        self.gates=[]
        self.locks=task['director']['locks']
        self.cache={}
        self.relay=(task.get('presetRules') or {}).get('selected')=='sequence'
        self.current=[]
        shots=[s['at'] for s in edit['shots'] if s['at']>.05]
        layers=[s['start'] for s in edit['plan']['layers'] if .45<s['start']<self.duration-.28 and s['kind']!='subtitle']
        for rule in self.rules:
            if rule['role'] not in ('转场','通用效果') or rule['key'] not in TRANSITIONS:continue
            start,end=rule['start'],rule['end']
            choices=sorted(set(t for t in shots if start<=t<end)) or sorted(set(t for t in layers if start<=t<end))
            if not choices:choices=[start] if start>0 else []
            if not choices:
                rule['skipped']='这段没有自然切点'
                continue
            used={round(t,3) for t,_ in self.gates}
            at=next((k for k in choices if round(k,3) not in used),None)
            if at is None:
                rule['skipped']='可用切点少于手选转场'
                continue
            self.gates.append((at,rule['key']));rule['at']=at

    def prepare(self,frame,t):
        self.current=[r for r in self.rules if r['start']<=t<r['end']]
        if active_lock(self.locks,t):
            self.current=[]
            return
        enabled=set()
        for r in self.current:
            key=r['key'];role=r['role']
            if key=='off':enabled.add(role)
        self.current=[r for r in self.current if r['key']=='off' or r['role'] not in enabled]
        h,w=frame.shape[:2]
        for at,key in self.gates:
            if 0<at-t<=self.step+.0001:self.cache[at]=frame.copy()
            if not 0<=t-at<.26:continue
            p=ease((t-at)/.26)
            previous=self.cache.get(at)
            if key in ('flash','light','dip','black','push','pulse','pan'):
                transit(frame,{'flash':'light','dip':'black','push':'pulse','pan':'left'}.get(key,key),t-at)
            elif previous is not None:
                if key=='dissolve':
                    cv2.addWeighted(previous,1-p,frame,p,0,dst=frame)
                elif key=='gate':
                    mid=round(w*(1-p)/2)
                    if mid:
                        frame[:,:mid]=previous[:,w//2-mid:w//2]
                        frame[:,w-mid:]=previous[:,w//2:w//2+mid]
                elif key=='blade':
                    pts=np.int32([[round(w*(1.14*p-.14)),0],[w,0],[w,h],[round(w*1.14*p),h]])
                    mask=np.zeros((h,w),np.uint8)
                    cv2.fillConvexPoly(mask,pts,255)
                    cv2.copyTo(previous,mask,frame)
                elif key=='slide':
                    pos=round(w*p)
                    if pos<w:
                        frame[:,w-pos:]=frame[:,:pos].copy()
                        frame[:,:w-pos]=previous[:,pos:]
                elif key=='page':
                    pos=round(h*p)
                    if pos<h:
                        frame[h-pos:]=frame[:pos].copy()
                        frame[:h-pos]=previous[pos:]
        for k in list(self.cache):
            if t-k>.28:self.cache.pop(k)
        group=[x for x in self.current if x['role'] in ROLES and x['key']!='off']
        if self.relay and len(group)>1:
            i=int(unit((t-group[0]['start'])/max(.01,group[0]['end']-group[0]['start']))*len(group))
            group=[group[min(len(group)-1,i)]]
        for r in group:
            phase=unit((t-r['start'])/max(self.step,r['end']-r['start']))
            key=r['key']
            if key in ('push','pan'):
                z=1+.047*(smooth(phase) if key=='push' else 1)
                m=cv2.getRotationMatrix2D((w*.5,h*.5),0,z)
                if key=='pan':m[0,2]+=w*.04*(smooth(phase)-.5)
                frame[:]=cv2.warpAffine(frame,m,(w,h),borderMode=cv2.BORDER_REFLECT)
            elif key in ('frame','contact','credits'):
                q=ease(min(phase,1-phase)*7)
                pad=round(min(w,h)*(.022+.04*(1-q)))
                width=int((w-2*pad)*q)
                for y in (pad,h-pad):
                    line(frame,(pad,y),(pad+width,y),self.accent,max(1,h*.0025))
                if key!='credits':
                    for x in (pad,w-pad):
                        line(frame,(x,pad),(x,pad+(h-2*pad)*q),self.accent,max(1,h*.0025))
            elif key in ('steps','signal'):
                line(frame,(.05*w,.94*h),((.05+.9*phase)*w,.94*h),self.accent,h*.005)
            elif key=='fade' and r['end']-t<.45:
                frame[:]=cv2.convertScaleAbs(frame,alpha=smooth((r['end']-t)/.45))
        if any(r['key']=='vignette' for r in self.current):
            frame[:]=frame*vignette(w,h)
        if any(r['key']=='grain' for r in self.current):
            rng=np.random.default_rng(round(t*500))
            grain=rng.normal(0,3,(h,w)).astype('int16')
            frame[:]=np.clip(frame.astype('int16')+grain[:,:,None],0,255).astype('uint8')
    def allow(self,kind):
        deny={r['role'] for r in self.current if r['key']=='off'}
        if kind in ('pulse','flash') and '转场' in deny:return False
        if kind in ('title','tag','subtitle','type','poster','compare') and '文字' in deny:return False
        if kind=='subtitle' and '解说字幕' in deny:return False
        if kind in ('focus','photo','route') and '叠层' in deny:return False
        if '正文动效' in deny and kind!='subtitle':return False
        return True
    def lettering(self,kind):
        category='解说字幕' if kind=='subtitle' else '主标题'
        return {r['key'] for r in self.current if r['key'] in TEXT_TYPES and r['role'] in
                ('文字','通用文字',category,'正文文字','片头文字','片尾文字','副标题')}
