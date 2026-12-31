"""Timed graphics for the editor. Model output is data, never executable code."""
from functools import lru_cache
from pathlib import Path
import math
import re

import cv2
import numpy as np
from PIL import Image,ImageDraw,ImageFont,ImageOps

cv2.setNumThreads(2)


def unit(value):
    return min(1.,max(0.,value))


def ease(t):
    return 1-(1-unit(t))**4


def smooth(t):
    t=unit(t)
    return t*t*(3-2*t)


def bgr(value, fallback='F9CD5B'):
    h=value.strip('#') if isinstance(value,str) else ''
    if not re.fullmatch('[0-9A-Fa-f]{6}',h):h=fallback
    return tuple(int(h[i:i+2],16) for i in (4,2,0))


def accent(value):
    color=bgr(value)
    return color if .3*color[2]+.55*color[1]+.15*color[0]>90 else (95,210,252)


def paste(frame,src,x,y,alpha=1,scale=1,anchor='mid'):
    if src is None or alpha<.008 or scale<=0:return
    h,w=frame.shape[:2]
    if abs(scale-1)>.001:src=cv2.resize(src,None,fx=scale,fy=scale,interpolation=cv2.INTER_LINEAR)
    sh,sw=src.shape[:2]
    x=round(x if anchor=='left' else x-sw if anchor=='right' else x-sw/2)
    y=round(y-sh/2)
    u,v=max(x,0),max(y,0)
    r,b=min(x+sw,w),min(y+sh,h)
    if u>=r or v>=b:return
    cut=src[v-y:b-y,u-x:r-x]
    mask=np.multiply(cut[:,:,3:],min(alpha,1.)/255,dtype=np.float32)
    view=frame[v:b,u:r]
    view[:]=(view+(cut[:,:,:3].astype(np.float32)-view)*mask).clip(0,255)


def line(frame,start,stop,color,width):
    cv2.line(frame,tuple(round(x) for x in start),tuple(round(x) for x in stop),color,max(1,round(width)),cv2.LINE_AA)


def fit_font(face,words,width,height,stroke):
    lo,hi=5,max(6,round(height*1.36))
    while lo<hi:
        mid=(lo+hi+1)//2
        f=load_font(face,mid)
        bbox=f.getbbox(words,stroke_width=stroke)
        if bbox[2]-bbox[0]<=width and bbox[3]-bbox[1]<=height:lo=mid
        else:hi=mid-1
    return load_font(face,lo)


@lru_cache(maxsize=96)
def load_font(path,size):
    return ImageFont.truetype(str(path),size)


@lru_cache(maxsize=90)
def lettering(face,words,width,height,color,edge=True):
    words=words.strip()
    if not words:return None
    stroke=max(1,round(height*(.057 if edge=='caption' else .032))) if edge else 0
    font=fit_font(face,words,width,height,stroke)
    x0,y0,x1,y1=font.getbbox(words,stroke_width=stroke)
    pad=4+stroke
    im=Image.new('RGBA',(x1-x0+2*pad,y1-y0+2*pad))
    pen=ImageDraw.Draw(im)
    if edge:
        pen.text((pad-x0,pad-y0+max(1,stroke)),words,font=font,fill=(6,11,18,175),stroke_width=stroke,stroke_fill=(6,11,18,190))
    pen.text((pad-x0,pad-y0),words,font=font,fill=color[::-1]+(255,),stroke_width=stroke,stroke_fill=(10,13,20,217))
    return cv2.cvtColor(np.asarray(im),cv2.COLOR_RGBA2BGRA)


@lru_cache(maxsize=12)
def artwork(file,width,height,soft_bottom=False):
    if not file:return None
    with Image.open(file) as image:
        image=ImageOps.exif_transpose(image).convert('RGBA')
        image=image.crop(image.getbbox()) if image.getbbox() else image
        image.thumbnail((width,height),Image.Resampling.LANCZOS)
        pixels=cv2.cvtColor(np.asarray(image),cv2.COLOR_RGBA2BGRA)
        if soft_bottom and np.mean(pixels[-1,:,3]>96)>.13:
            span=max(2,round(pixels.shape[0]*.19))
            ramp=np.linspace(1,0,span,dtype=np.float32)
            pixels[-span:,:,3]=(pixels[-span:,:,3]*((3-2*ramp)*ramp*ramp)[:,None]).astype('uint8')
        return pixels


def contrast_plate(frame,x,y,wide,tall,strength):
    h,w=frame.shape[:2]
    u,v=max(0,int(x-wide)),max(0,int(y-tall))
    end,bottom=min(w,int(x+wide)),min(h,int(y+tall))
    if end>u and bottom>v:
        cols=np.arange(u,end,dtype=np.float32)[None,:]
        rows=np.arange(v,bottom,dtype=np.float32)[:,None]
        m=np.clip((1-((cols-x)/wide)**2-((rows-y)/tall)**2)*1.38,0,1)[:,:,None]
        part=frame[v:bottom,u:end]
        part[:]=part*(1-m*strength)


def transit(frame,mode,elapsed):
    """Keep the centre clear. Accents resolve before the current action."""
    if mode=='cut' or elapsed<0:return
    h,w=frame.shape[:2]
    u=unit(elapsed/.19)
    if mode=='pulse' and elapsed<.32:
        z=1+.046*(1-ease(elapsed/.32))
        frame[:]=cv2.warpAffine(frame,cv2.getRotationMatrix2D((w/2,h/2),0,z),(w,h))
    if u>=1:return
    fade=1-ease(u)
    if mode=='black':frame[:]=cv2.convertScaleAbs(frame,alpha=1-.94*fade)
    elif mode=='light':frame[:]=cv2.convertScaleAbs(frame,alpha=1-.62*fade,beta=157*fade)
    elif mode in ('left','right'):
        sign=1 if mode=='left' else -1
        frame[:]=cv2.warpAffine(frame,np.float32([[1,0,sign*w*.12*fade],[0,1,0]]),(w,h),borderMode=cv2.BORDER_REFLECT)
        dx=int(fade*w*.03)
        if dx>2:frame[:]=cv2.blur(frame,(dx,1))


def type_canvas(w,h,t,variant,color):
    """An original, perspective-projected ribbon turning around the text."""
    bg=np.empty((h,w,3),np.uint8)
    light=variant%3==1
    bg[:]=(232,240,246) if light else (23,15,14)
    rgb=tuple(int(c*(.75 if light else .70)) for c in color)
    small=min(w,h)
    u=np.linspace(-math.pi,math.pi,60,endpoint=True)
    pieces=[]
    for band in range(11):
        v=(band-5)*.065
        theta=t*.66+variant*.71+v
        r=1+v*np.cos(2*u+theta)
        x=r*np.cos(u);y=.63*r*np.sin(u)+v*np.sin(2*u+theta)
        z=.38*np.cos(2*u+theta)+v
        x,z=x*np.cos(theta)-z*np.sin(theta),x*np.sin(theta)+z*np.cos(theta)
        p=small*(.56 if w>=h else .50)/(1+.38*z)
        X=x*p+(.79 if w>=h else .53)*w
        Y=y*p+(.46 if w>=h else .23)*h
        for i in range(len(u)-1):
            c=unit(.6-z[i]*.35+math.cos(i/10+theta)*.19)
            shade=tuple(round(a*(1-c)+b*c) for a,b in zip(bg[0,0],rgb))
            pieces.append((z[i],X[i],Y[i],X[i+1],Y[i+1],shade))
    for _,x,y,x1,y1,shade in sorted(pieces,reverse=True):
        line(bg,(x,y),(x1,y1),shade,small*.004)
    return bg


def active_lock(locks,t):
    return any(row.get('raw') and row['start']<=t<row['end'] for row in locks.get('shots',[]))


class Graphics:
    def __init__(self,task,plan):
        params=task['originalFilm']['target']
        self.w,self.h=params['width'],params['height']
        self.s=min(self.w,self.h)
        self.req=task['request']
        self.lock=task['director']['locks']
        self.files=task['director']['assets']
        base=Path(__file__).resolve().parents[1]/'fonts/NotoSansSC-VF.ttf'
        fonts=task.get('motionAssets',{}).get('fonts',{})
        self.head=fonts.get('展示标题',str(base))
        self.body=fonts.get('正文',str(base))
        self.num=fonts.get('数字',self.head)
        self.faces=task.get('titleFonts',{})
        self.plan=plan
        self.color=accent(plan.get('accent'))
        self.layers=plan['layers']
        self.vertical=self.h>self.w
        self.alt=plan.get('alternative')
        self.animated=not task['sourceVideos'] and not any(x.get('kind')=='图片' for x in self.files.values())
        self.white=(249,251,252)

    def image(self,key,width,height):
        asset=self.files.get(key)
        if asset and asset['kind'] in ('人物','地图','图片'):
            return artwork(asset['path'],round(width),round(height),asset['kind']=='人物')

    def frame(self,frame,t,alternate=False):
        if active_lock(self.lock,t):return frame
        alt=self.alt
        use_alt=alternate and alt and alt['start']<=t<alt['end']
        for row in self.layers:
            if not row['start']<=t<row['end']:continue
            if hasattr(self,'style') and not self.style.allow(row['kind']):continue
            if use_alt and row['kind']!='subtitle':continue
            self.draw(frame,row,t)
        if use_alt:self.draw(frame,alt,t)
        return frame

    def draw(self,frame,row,t):
        w,h,u=self.w,self.h,self.s
        begin,end=row['start'],row['end']
        dt=t-begin;span=end-begin
        progress=unit(dt/span);kind=row['kind']
        enter=ease(dt/min(.34,span*.25))
        leave=smooth((end-t)/min(.19,span*.22))
        if end>=self.plan.get('duration',float('inf'))-.08:leave=1.
        opacity=min(enter*1.55,1.)*leave
        if opacity<=.001 and kind!='subtitle':return
        bias=1-enter
        pos=row.get('position','left')
        x=unit(float(row.get('x',.5)))*w
        y=unit(float(row.get('y',.5)))*h
        x=min(w*.91,max(w*.09,x));y=min(h*.86,max(h*.14,y))
        color=accent(row['color']) if row.get('color') else self.color
        light=self.animated and bool(row.get('light'))
        if light and sum(color)>515:color=(136,64,31)
        text=row.get('text','').strip()
        sub=row.get('sub','').strip()
        if not text and kind not in ('flash','focus','photo','route','pulse'):return
        def words(msg,maxw,maxh,c=None,face=None,outline=True):
            tech=self.style.lettering(kind) if hasattr(self,'style') else set()
            color=(103,193,247) if 'gold' in tech else c or self.white
            tile=lettering(face or self.head,msg,round(maxw),round(maxh),color,'caption' if kind=='subtitle' else outline)
            if tile is None:return
            if 'scan' in tech or 'type' in tech:
                tile=tile.copy()
                fraction=ease(dt/min(.58,span*.38))
                if 'type' in tech and msg:fraction=math.ceil(fraction*len(msg))/len(msg)
                tile[:,int(tile.shape[1]*fraction):,3]=0
            if 'ink' in tech:
                tile=tile.copy()
                tile[tile.shape[0]//2:,:,:3]=(108,178,222)
            return tile
        if kind=='subtitle':
            label=words(text,w*.82,u*.057,self.white,self.body)
            # Keep a full line readable from the first syllable to the last, including cuts.
            paste(frame,label,w*.5,h*self.plan.get('captionY',.88),1.)
            return
        if kind in ('flash','pulse'):
            if dt<.35:transit(frame,'light' if kind=='flash' else 'pulse',dt)
            return
        if kind in ('focus','route'):
            radius=u*(.061+.031*bias)
            if kind=='route':
                stop=(round(unit(row.get('endX',.6))*w),round(unit(row.get('endY',.4))*h))
                start=np.array([x,y])
                control=(start+stop)*.5+np.array([0,-u*.088])
                a=np.linspace(0,ease(progress*1.65),36)[:,None]
                path=(1-a)**2*start+2*(1-a)*a*control+a*a*stop
                pts=np.rint(path).astype(np.int32).reshape((-1,1,2))
                cv2.polylines(frame,[pts],False,(21,21,17),max(3,round(.009*u)),cv2.LINE_AA)
                cv2.polylines(frame,[pts],False,color,max(2,round(.005*u)),cv2.LINE_AA)
                x,y=path[-1];radius=.023*u
            for start in range(0,360,90):
                cv2.ellipse(frame,(round(x),round(y)),(round(radius),round(radius)),0,start+10,start+66,
                             color,max(1,round(u*.003)),cv2.LINE_AA)
            if text:
                right=x<w*.60
                tw=min(w*.30,(w-x if right else x)-radius-u*.04)
                if tw>50:
                    tx=x+(radius+u*.018)*(1 if right else -1)
                    label=words(text,tw,u*.047,color,self.body)
                    paste(frame,label,tx,y-u*.023*bias,opacity,anchor='left' if right else 'right')
            return
        if kind=='photo':
            pic=self.image(row.get('art'),w*.75,h*.70)
            if pic is not None:paste(frame,pic,x+u*bias*.12,y,opacity,.93+.07*enter)
            if text:paste(frame,words(text,w*.78,u*.088),w*.5,h*.78+u*.06*bias,opacity)
            return
        if kind=='compare':
            mid=progress>.47
            val=sub if mid and sub else text
            strong=mid and bool(sub)
            p=ease((progress-.47)*12) if strong else enter
            y0=h*(.38 if self.vertical else .49)
            center=w*(.5 if self.vertical else .32 if pos=='left' else .68 if pos=='right' else .5)
            contrast_plate(frame,center,y0,w*.44,u*.33,.68*opacity)
            label=words(val,w*(.77 if self.vertical else .46),u*.182,color if strong else self.white,
                        self.num if re.fullmatch(r'[\d. %+\-]+',val) else self.head)
            paste(frame,label,center,y0+(1-p)*u*.056,opacity,.85+.15*p)
            if strong:
                old=words(text,w*.20,u*.047,self.white,self.body)
                paste(frame,old,center,y0-u*.14,opacity*p)
            length=(label.shape[1]*.46 if label is not None else u*.15)*enter*leave
            line(frame,(center-length,y0+u*.121),(center+length,y0+u*.121),color,u*.006)
            return
        if kind in ('poster','type'):
            slide=h*.14*(1-enter)
            large=kind=='type'
            if not self.animated:
                limit=round(h*.78) if self.plan.get('genre') in ('游戏教学','击杀秀') else h
                frame[:limit]=cv2.convertScaleAbs(frame[:limit],alpha=1-opacity*(.36 if large else .56))
            left=pos=='left';right=pos=='right'
            tx=w*(.065 if left else .935 if right else .50)
            ty=h*(.5 if not self.vertical else .52)
            align='left' if left else 'right' if right else 'mid'
            art=self.image(row.get('art'),w*.55,h*.87)
            if art is not None:
                px=w*(.25 if right else .75)
                paste(frame,art,px+(.18*w*bias)*(-1 if right else 1),h*.5,opacity,.96+.055*enter)
            width=w*(.90 if not left and not right else .61 if art is not None else .81)
            ht=u*(.195 if large else .146)
            paint=words(text,width,ht,(31,25,17) if light else self.white,outline=not self.animated)
            initials=words(sub,width,u*.064,color,self.body,outline=not self.animated)
            if large:
                scale=1-.087*bias+.015*progress
                for offset in (2,1):
                    if bias>.02:paste(frame,paint,tx+offset*bias*w*.036,ty-slide-offset*bias*u*.02,.18*opacity,scale,align)
                paste(frame,paint,tx,ty-slide,opacity,scale,align)
            else:paste(frame,paint,tx+(.11*w*bias)*(-1 if right else 1),ty-slide*.24,opacity,1,align)
            sy=ty+ht*.79+u*.022
            if sub:paste(frame,initials,tx,sy+(1-ease((dt-.1)/.3))*u*.048,opacity*ease((dt-.1)/.25),1,align)
            return
        # Short explanations use the safe edge. Keep the centre and any game subtitles readable.
        tx=w*(.066 if pos=='left' else .934 if pos=='right' else .5)
        ty=h*(.20 if pos=='top' else .72 if pos=='bottom' else .50 if pos=='center' else .64)
        if pos in ('left','right') and self.vertical:
            ty=h*.60
        aw=w*(.62 if self.vertical else .39) if pos in ('left','right') else w*.80
        direction=-1 if pos=='right' else 1
        align=pos if pos in ('left','right') else 'mid'
        lc=tx+.3*aw*direction if align!='mid' else tx
        contrast_plate(frame,lc,ty,aw*.84,u*.155,.52*opacity)
        px=tx+direction*u*.081*bias
        if kind=='tag':
            label=words(text,aw,u*.067,color,self.body)
        else:label=words(text,aw,u*.084,self.white,self.head)
        paste(frame,label,px,ty-u*.015,opacity,1,align)
        if align!='mid':
            line(frame,(tx-direction*u*.015,ty-u*.05),(tx-direction*u*.015,ty+u*.041*enter*leave),color,.005*u)
        if sub:
            paste(frame,words(sub,aw,u*.040,color,self.body),tx,ty+u*(.062+.024*bias),opacity*ease((dt-.04)/.2),1,align)
