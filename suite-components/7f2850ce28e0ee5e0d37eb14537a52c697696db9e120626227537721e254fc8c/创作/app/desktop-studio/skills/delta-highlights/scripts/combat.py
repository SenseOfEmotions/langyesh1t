"""Local, deterministic finishing rules for the opt-in Delta workspace.
All timings originate in the selected clips. No external footage or templates.
"""
import math
import re


def enabled(task):
    return task.get('style') == 'delta-combat-v2'


class ResultWindows:
    """Look for a persistent label + icon, never classify a player or invent a kill.

    A short burst of spatially stable gold strokes, white glyphs and a separate
    icon is only a timing hint. Read the surrounding frames before using it.
    """
    def __init__(self):
        self.samples=[]

    def observe(self,image,time):
        import cv2 as cv
        h,w=image.shape[:2]
        if w<h or h<300:
            return
        # Scale with HUD height, not crop width. Keep all measurements local.
        r=round(128*h/720)
        region=image[round(448*h/720):round(592*h/720),w//2-r:w//2+r]
        chip=cv.resize(region,(256,144),interpolation=cv.INTER_AREA)
        self.sample(chip,time,h/w)

    def sample(self,chip,time,aspect):
        import numpy as np
        import cv2 as cv
        b,g,r=cv.split(chip)
        high=cv.morphologyEx(r,cv.MORPH_TOPHAT,np.ones((5,5),'u1'))
        rg=cv.subtract(r,g)
        gold=(rg>12)&(rg<93)&(cv.subtract(g,b)>26)&(r>146)&(g>95)
        lo=np.minimum(np.minimum(b,g),r)
        white=(lo>177)&((np.maximum(np.maximum(b,g),r)-lo)<44)
        text=gold[64:80,66:190]&(high[64:80,66:190]>20)
        icon=(white|gold)[35:59,96:160]&(high[35:59,96:160]>25)
        letters=white[64:80,53:141]&(high[64:80,53:141]>23)
        match=None
        if text.sum()>=18 and icon.sum()>=32 and letters.sum()>=20:
            ys,xs=np.where(text)
            left=np.percentile(np.where(letters)[1],8)+53
            right=np.percentile(xs,92)+66
            match=(text,.5+((left+right)/2-128)*aspect/720,(512+np.median(ys))/720)
        self.samples.append((time,match))

    def candidates(self):
        import numpy as np
        if len(self.samples)<5:
            return []
        def stable(i,j):
            a,b=self.samples[i][1],self.samples[j][1]
            return a is not None and b is not None and (a[0]&b[0]).sum()>.34*min(a[0].sum(),b[0].sum())
        n=len(self.samples)
        ok=[(i+2<n and stable(i,i+2)) or (i>=2 and stable(i,i-2)) for i in range(n)]
        on=np.convolve(np.asarray(ok,dtype='i'),np.ones(5,'i'),'same')>=3
        first=np.where(np.diff(on.astype('i'),prepend=0)==1)[0]
        last=np.where(np.diff(on.astype('i'),append=0)==-1)[0]
        events=[]
        for a,b in zip(first,last):
            samples=[v for _,v in self.samples[a:b+1] if v is not None]
            start,end=self.samples[a][0],self.samples[b][0]
            if len(samples)<4 or end-start<.14:
                continue
            x,y=np.median([v[1:] for v in samples[:10]],axis=0)
            events.append([round(float(z),4) for z in (start,end,x,y)])
        return events


def keep_rate(task):
    return bool(re.search(r'原帧率|原始帧率|同源帧率|跟随原片|保留高帧', task.get('brief', '')))


def cue(brief):
    # Accept only an unambiguous music cue tied to the closing action.
    # A duration, a clip time or a timecode in a file name is not a cue.
    found = []
    for part in re.split(r'[。；\n]', brief):
        if not re.search(r'结尾|收尾|最后一[拍刀击]|尾刀|落版', part):
            continue
        if not re.search(r'音乐|配乐|重拍|高潮|鼓点|副歌|卡点|BGM', part, re.I):
            continue
        if re.search(r'不(?:用|要|想|必)?卡|取消|原片|源片|录像', part):
            continue
        for match in re.finditer(r'(?<![0-9:：])(\d{1,3})(?:[:：]|分)\s*([0-5]?\d(?:\.\d+)?)秒?(?![\d:：])', part):
            found.append(60*int(match[1])+float(match[2]))
    return found[0] if len(found) == 1 else None


def coalesce(shots, fps, speed):
    """Rejoin consecutive portions of the same take without restoring discarded footage."""
    result = []
    for shot in shots:
        prev = result[-1] if result else None
        if (prev and prev['file'] == shot['file'] and shot.get('in', 'cut') in ('same','cut')
                and not prev.get('pose') and not shot.get('pose') and not shot.get('roundStart')
                and all(prev.get(k) == shot.get(k) for k in ('speed','audioGain','mute','crop','gamePeak',
                          'precut','hitFx','grade','sharpen','bars','accentSound','blur'))
                and abs(prev['src']+prev['n']*prev.get('speed',speed)/fps-shot['src']) < .25/fps):
            prev.setdefault('hits', []).extend([[h[0]+prev['n'], *h[1:]] for h in shot.get('hits', [])])
            prev['n'] += shot['n']
            if 'exitPoint' in shot:
                prev['exitPoint'] = shot['exitPoint']
        else:
            result.append(shot)
    return result


def arrange(task, plan):
    """Apply repeatable defaults only to new projects. Explicit user constraints win."""
    if not enabled(task):
        return
    brief = task.get('brief', '')
    fps = plan.get('fps', 60)
    if not isinstance(fps, (float,int)) or not math.isfinite(fps) or fps <= 0:
        raise ValueError('请设置有效帧率。')
    plan['useAE'] = task.get('useAE') is True
    plan['style'] = 'delta-combat-v2'
    neutral = bool(re.search(r'(只|纯|仅)(做|要|用|需)?(卡点|拼接|粗剪|直切)|无特效|原片直出|(?:不|别)(?:要|用|加|做|需要|加任何|要任何|要加|做任何)?(?:特效|动效|效果)', brief))
    precut = bool(re.search(r'(?:已有|保留|做好|剪好|已剪|不改|不动|沿用|按原)(?:的)?(?:粗剪|剪点|节奏|成片|初剪)|已(?:经)?(?:做过|加过|有)(?:特效|调色)', brief))
    dry = bool(re.search(r'不(?:要|用|加|需要|要加)?音效|禁用音效|只[留要用](?:游戏|现场)?原?声|只保留原声|全片静音|无音效',brief))
    plain = bool(re.search(r'不(?:要|用|加|做|需要|要做|要加)?转场|硬切|直切|无转场',brief))
    clean = bool(re.search(r'不(?:要|用|做|需要|要做)?调色|保留原色|原色|不改色',brief))
    no_bars = bool(re.search(r'不(?:要|用|加|需要|要加)?(?:黑边|遮幅|黑条)|全屏|满屏|去掉黑边|无黑边',brief))
    no_open = bool(re.search(r'不(?:要|用|做|需要|要做)?(?:片头|开场|开头特效)|直接开打|无片头',brief))
    keep_order = precut or neutral or re.search(r'保持剪点|按顺序|卡每一拍|逐拍切|碎剪|闪切',brief)
    if not keep_order and not task.get('editOptions'):
        plan['shots'] = coalesce(plan['shots'],fps,plan.get('speed',1))
    shots = plan['shots']
    active = not neutral and not precut
    total = sum(s['n'] for s in shots)
    plan['masterAudio'] = active and not re.search(r'不改音量|不调音量|保持音量|保持响度|不混音',brief)
    starts, options = [], []
    cursor = 0
    for i, shot in enumerate(shots):
        starts.append(cursor)
        hits = shot.get('hits', [])
        effect = active and not shot.get('precut')
        if effect:
            shot['combat'] = True
            shot['grade'] = not clean and shot.get('grade', True)
            shot['hitFx'] = bool(hits) and shot.get('hitFx', True)
            shot['bars'] = bool(hits) and not no_bars and shot.get('bars',True)
            shot['accentSound'] = not dry and shot.get('accentSound',True)
            if not i and not no_open:
                # Keep the first result readable even on a short opening.
                room = min([shot['n']]+[h[0] for h in hits])/fps
                shot['opening'] = min(shot.get('opening',1.5),max(0,room-.08))
            if i:
                prev = shots[i-1]
                boundary = shot['file'] != prev['file'] or shot.get('roundStart')
                # Preserve gunfire, confirmations and the last pose across the seam.
                free = all(prev['n']-h[0]>.26*fps for h in prev.get('hits',[])) and all(h[0]>.25*fps for h in hits)
                candidate = shot.get('in','cut') not in ('cut','same') or shot.get('roundStart')
                if (candidate and boundary and not plain and free and not prev.get('precut')
                        and cursor >= 1.6*fps and min(prev['n'],shot['n'])>=.65*fps):
                    rank = (3 if shot.get('roundStart') else 0)+(1 if prev.get('pose') else 0)
                    options.append((-rank,-min(prev['n'],shot['n']),i))
                shot['in'] = 'cut'
        if neutral:
            shot.update(grade=False, hitFx=False, poseFx=False, sharpen=False, blur=0, bars=False, accentSound=False)
        if plain or neutral:
            if i:
                shot['in'] = 'cut'
        if neutral or no_open:
            shot.pop('opening',None)
        if dry:
            shot['accentSound'] = False
        if no_bars:
            shot['bars'] = False
        if clean:
            shot['grade'] = False
        cursor += shot['n']
    chosen = []
    for _,__,i in sorted(options):
        if len(chosen) >= max(1,round(total/fps/20)):
            break
        if all(abs(starts[j]-starts[i])>=8*fps for j in chosen):
            chosen.append(i)
            shots[i]['in'] = 'zoom'
    if plan.get('music') and task.get('music') and len(task.get('soundtracks',[]))<=1:
        target = cue(brief)
        if target is not None:
            last = shots[-1]
            anchor = starts[-1]+last['pose']['at'] if last.get('pose') else total-1
            start = target-anchor/fps
            if start < -.001 or start+total/fps > task['music']['seconds']+.01:
                raise ValueError('指定的结尾重拍无法容纳这版时长，请缩短剪辑或更换音乐入点。')
            plan.update(musicStart=max(0,start), musicCue={'seconds':target,'frame':anchor})


def pulse(dt):
    """60p reference frames. One-frame attack with a 25-frame exponential decay."""
    if dt < 0 or dt >= 26:
        return 0.
    return dt if dt <= 1 else (math.exp(-.174*(dt-1))-math.exp(-.174*25))/(1-math.exp(-.174*25))


def opening(x, progress, blur):
    import cv2 as cv
    import numpy as np
    h, w = x.shape[:2]
    v=(1-progress)**2*(1+progress)
    sy=1+.90*v
    m=np.float32([[1,0,0],[0,sy,h*.5*(1-sy)]])
    img=cv.warpAffine(x,m,(w,h),flags=cv.INTER_LINEAR,borderMode=cv.BORDER_REFLECT_101)
    img=blur(img,45*h/1080*v)
    return cv.addWeighted(img,1-.05*v,img,0,18*v)


def grade_map(x):
    import cv2 as cv
    import numpy as np
    # One exposure per shot, measured before any flash. Never pump with the HUD.
    small=cv.resize(x,(96,54),interpolation=cv.INTER_AREA)
    lum=cv.cvtColor(small,cv.COLOR_BGR2GRAY)
    mid,high=np.percentile(lum,[50,94])
    ev=float(np.clip((109-mid)/165,-.14,.46))
    if high>220:
        ev=min(.05,ev)
    z=np.arange(256,dtype=np.float32)/255
    tone=1-(1-z)**(2**ev) if ev>=0 else z*2**ev
    tone+=.085*(tone-.42)*4*tone*(1-tone)
    lut=np.rint(tone*255).clip(0,255).astype('uint8')
    sat=1.16 if mid<92 else 1.20
    matrix=(np.identity(3)*sat+(1-sat)*np.array([.0722,.7152,.2126])).astype('f')
    return matrix,lut


def strike(x,shot,index,move,shine):
    import cv2 as cv
    h,w=x.shape[:2]
    fps=shot.get('_fps',60)
    active=[]
    for index_hit,(frame,tag,px,py,*_) in enumerate(shot.get('hits',[])):
        heavy='impactIndices' not in shot or index_hit in shot['impactIndices']
        if not heavy and not shot.get('multiShake'):
            continue
        dt=(index-frame)*60/fps
        power=pulse(dt)
        if shot.get('multiShake'):
            power=max(power,.72*pulse(dt-6),.48*pulse(dt-12))
        if power:
            strong=heavy and tag in ('灭队','头部击倒','头部击败')
            active.append((power*(4.34 if strong else 2.16 if heavy else 1.42),power,dt,px,py,strong,heavy))
    if not active:
        return x
    # Closely spaced results share one camera movement, never stack exposure.
    amp,p,dt,px,py,strong,heavy=max(active)
    dx=.0052*amp*math.sin(1.79*dt+.5)
    dy=-.0043*amp*math.cos(1.57*dt+.35)
    x=move(x,(.5,.5),1+.015*amp,dx,dy,.18*amp*math.sin(1.37*dt))
    if not heavy:
        return x
    if dt<7 and shot.get('motionBlur',True):
        size=max(1,round(w*.0019*amp))
        trail=cv.blur(x,(size*2+1,1))
        x=cv.addWeighted(x,1-.42*p,trail,.42*p,0)
        # Edge replication avoids importing the opposite edge of the picture.
        if size < w:
            x[:,size:,0]=x[:,:-size,0].copy()
            x[:,:-size,2]=x[:,size:,2].copy()
    bright=cv.mean(cv.resize(x,(32,18)))[1]
    amount=(48 if strong else 68)*p*min(1.,max(.3,(216-bright)/100))
    x=cv.addWeighted(x,1-amount/255,x,0,amount)
    # Follow the result label through the camera transform.
    for _,level,_,u,v,big,is_fx in active:
        if not is_fx:
            continue
        shine(x,(.5+(u-.5)*(1+.015*amp)+dx,min(.98,.5+(v-.5)*(1+.015*amp)+dy+.014)),
              'ffbc74' if big else 'a6eaff',level*.79,.87)
    return x


def sweep(x,prev,entry,dt,move,blend):
    import numpy as np
    if not -10 <= dt <= 10:
        return x
    point=(prev.get('exitPoint') or prev.get('pose',{}).get('point') or [.50,.57]) if dt<0 else entry.get('entryPoint',[.50,.57])
    v=max(0,1-abs(dt)/10)
    v=v*v*(3-2*v)
    dy=float(np.interp(dt,[-10,-3,0,3,6,10],[0,.048,350/1080,-120/1080,80/1080,0]))
    z=1/(1-.65*v)
    result=move(x,point,z,0,dy)
    if v>.03:
        for radius in (.012,.026,.052,.104):
            result=blend(result,move(result,point,1+radius*v,0,-dy*.045),.5)
    return result
