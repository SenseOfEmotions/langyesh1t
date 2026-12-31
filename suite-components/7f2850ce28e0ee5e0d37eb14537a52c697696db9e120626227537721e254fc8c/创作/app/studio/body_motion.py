"""Original, time-coded motion graphics for untemplated body sections."""
import math
import re
import unicodedata
from pathlib import Path


KINDS = ('emphasis', 'compare', 'focus', 'composition', 'cast')
POSITIONS = ('left', 'right', 'upper', 'lower')
PALETTES = {'amber': '52D8FF', 'ice': 'E9E478', 'coral': '7896FF'}
LAYER = {k: {'type':'number'} for k in ('x','y','toX','toY','w','h','delay','duration')}
LAYER.update(shape={'type':'string','enum':['text','rect','ellipse','chevron']},
             entry={'type':'string','enum':['fade','grow','pop']},color={'type':'string'},text={'type':'string'})
FIELDS = {
    'kind': {'type': 'string', 'enum': list(KINDS)},
    'start': {'type': 'number'}, 'end': {'type': 'number'},
    'label': {'type': 'string'}, 'first': {'type': 'string'}, 'last': {'type': 'string'},
    'position': {'type': 'string', 'enum': list(POSITIONS)},
    'palette': {'type': 'string', 'enum': list(PALETTES)},
    'layers': {'type':'array','items':{'type':'object','properties':LAYER,
                                      'required':list(LAYER),'additionalProperties':False}},
}
SCHEMA = {'type': 'array', 'items': {'type': 'object', 'properties': FIELDS,
          'required': list(FIELDS), 'additionalProperties': False}}


def policy(ch, group, settings):
    if ch['type'] != '正文动效' or group['正文动效']['id'] != 'empty-正文动效' or settings['techniques'].get('正文动效'):
        return None
    # A dedicated text treatment already owns that channel, including explicit off.
    text_owned = any(settings[k].get(use) for k in ('textStyles', 'textTechniques')
                     for use in ('正文文字', '解说字幕', '主标题', '副标题'))
    return 'visual' if (text_owned or settings['mix'].get('文字') or settings['techniques'].get('文字')) else 'graphics'


def local_cues(seconds, lines, policy):
    if not policy:
        return []
    label = next((s.strip('。，！？、 ') for s in lines if s.strip('。，！？、 ')), '')
    return [dict(kind='emphasis' if label and policy == 'graphics' else 'focus',
                 start=min(.16,seconds*.06), end=min(seconds, max(.65,seconds*.8),3.2),
                 label='', first=label[:12], last='', position='left', palette='amber', layers=[])]


def validate(cues, duration, policy, cast=None):
    if not policy:
        if cues:
            raise ValueError('已有正文动效或已选择原画直出，本段的 motionCues 应为空。')
        return []
    if not cues:return []
    checked = []
    for c in sorted(cues, key=lambda row: row['start']):
        a,b = c['start'], c['end']
        if not (0 <= a < b <= duration+.021) or (checked and a < checked[-1]['end']-.001):
            raise ValueError('正文动效时间须在本段内，按先后编排并避开重叠。')
        if c['kind']=='cast' and c['first'] not in (cast or {}):
            raise ValueError('人物动效须使用本任务候选中的本地抠图编号。')
        if c['kind'] not in ('focus','composition','cast') and (policy == 'visual' or not c['first'].strip()):
            raise ValueError('请遵循文字设置；纯画面动画使用 focus。')
        if c['kind'] == 'compare' and not c['last'].strip():
            raise ValueError('对比动画需要前后两项。')
        if any(len(c[k]) > n for k,n in [('label',22),('first',16),('last',16)]):
            raise ValueError('动效标注太长，请提炼关键词。')
        layers=c.get('layers',[])
        if c['kind']=='composition':
            if not isinstance(layers,list) or not layers:raise ValueError('原创图形组合至少需要一个图层。')
            for layer in layers:
                if (not all(0<=layer[k]<=1 for k in ('x','y','toX','toY')) or
                    not all(0<layer[k]<=1 for k in ('w','h')) or layer['delay']<0 or
                    not 0<layer['duration'] or layer['delay']+layer['duration']>b-a+.021):
                    raise ValueError('图层坐标应归一化，时间应在当前动效范围内。')
                if not re.fullmatch(r'#[0-9a-fA-F]{6}',layer['color']):raise ValueError('图层颜色需要六位 HEX。')
                if layer['shape']=='text' and (policy=='visual' or not layer['text'].strip()):
                    raise ValueError('请核对文字图层内容和本段文字设置。')
        elif layers:raise ValueError('自定义图层仅用于 composition。')
        checked.append(dict(c,end=min(b,duration)))
    return checked


def stamp(t):
    ticks=round(t*100)
    return f'{ticks//360000}:{ticks//6000%60:02}:{ticks//100%60:02}.{ticks%100:02}'


def literal(value):
    return re.sub(r'[\x00-\x1f\\{}]', '', value)


def units(text):
    return sum(1 if unicodedata.east_asian_width(ch) in 'WFA' else .58 for ch in text)


def write_ass(path, cues, width, height, *, font_choices=None,title_font=None):
    """Lay out in the actual delivery aspect. All coordinates are title-safe."""
    h=1080; w=round(h*width/height)
    from stage_assets import family,font_path
    headline=family(font_path('展示标题',font_choices,title_font))
    number=family(font_path('数字',font_choices))
    lines=['[Script Info]','ScriptType: v4.00+',f'PlayResX: {w}',f'PlayResY: {h}',
           'ScaledBorderAndShadow: yes','[V4+ Styles]',
           'Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding',
           f'Style: Graphic,{headline},54,&H00F5F6F6,&H00000000,&H00231F1B,&H00000000,-1,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1',
           '[Events]','Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text']
    for c in cues:
        if c['kind']=='cast':continue
        a,b=c['start'],c['end']; ms=max(1,round((b-a)*1000))
        enter=min(300,max(1,ms//4));out=min(160,ms//5);color=PALETTES[c['palette']]
        if c.get('rgb'):
            rgb=c['rgb'];peak=max(1,max(rgb))
            color=''.join(f'{min(255,round(70+185*v/peak)):02X}' for v in reversed(rgb))
        bw=min(600,round(w*.84)); bh=158
        pos=c['position']
        x=round(w*.075) if pos=='left' else round(w*.925)-bw if pos=='right' else (w-bw)//2
        y={'left':650,'right':650,'upper':182,'lower':745}[pos]
        def event(layer, tags, payload, delay=0, end=None):
            if re.fullmatch(r'[0-9][0-9 .,:%+\-/]*',payload):tags=rf'\fn{number}'+tags
            start=a+delay/1000
            if start >= (end or b):return
            lines.append(f'Dialogue: {layer},{stamp(start)},{stamp(end or b)},Graphic,,0,0,0,,{{{tags}}}{payload}')
        def shape(layer, ox, oy, points, ink, alpha='00', animate=True):
            motion=(rf'\fscx4\t(0,{enter},0.62,\fscx100)' if animate else '')
            event(layer,rf'\an7\pos({ox},{oy})\bord0\shad0\1c&H{ink}&\1a&H{alpha}&'
                        +rf'\fad({min(90,enter)},{out})'+motion+r'\p1',points)
        def text(value,xx,yy,size,ink,delay=0,room=None):
            value=literal(value)
            if not value:return
            size=min(size,int((room or bw-52)/max(units(value),1)))
            event(3,rf'\an7\move({xx+18},{yy},{xx},{yy},0,{enter})\fs{size}\1c&H{ink}&'
                    +rf'\fad({min(130,enter)},{out})\blur2\t(0,{enter},\blur0)',value,delay)
        if c['kind']=='composition':
            for i,layer in enumerate(c['layers']):
                dx=max(1,round(layer['w']*w));dy=max(1,round(layer['h']*h))
                x0,x1=[round(layer[k]*w) for k in ('x','toX')]
                y0,y1=[round(layer[k]*h) for k in ('y','toY')]
                r,g,blue=(layer['color'][j:j+2] for j in (1,3,5))
                dur=round(layer['duration']*1000);ease=min(350,max(1,dur//4))
                tags=rf'\an7\move({x0},{y0},{x1},{y1},0,{ease})\1c&H{blue}{g}{r}&\fad({min(ease,110)},{min(140,dur//5)})'
                if layer['entry']=='grow':tags+=rf'\fscx2\t(0,{ease},0.72,\fscx100)'
                if layer['entry']=='pop':tags+=rf'\fscx85\fscy85\t(0,{ease},0.55,\fscx100\fscy100)'
                shape_type=layer['shape']
                if shape_type=='text':
                    payload=literal(layer['text'])
                    tags+=rf'\fs{max(1,min(dy,int(dx/max(units(payload),1))))}'
                else:
                    tags+=r'\p1'
                    if shape_type=='chevron':
                        payload=f'm 0 0 l {dx//2} 0 {dx} {dy//2} {dx//2} {dy} 0 {dy} {dx//2} {dy//2}'
                    elif shape_type=='ellipse':
                        pts=[(round(dx*(1+math.cos(k*math.pi/18))/2),round(dy*(1+math.sin(k*math.pi/18))/2)) for k in range(36)]
                        payload='m %d %d l '%pts[0]+' '.join('%d %d'%p for p in pts[1:])
                    else:payload=f'm 0 0 l {dx} 0 {dx} {dy} 0 {dy}'
                delay=round(layer['delay']*1000)
                event(i,tags,payload,delay,min(b,a+(delay+dur)/1000))
            continue
        if c['kind']=='route':
            x1,y1=c['x']*w,c['y']*h;x2,y2=c['toX']*w,c['toY']*h
            dx,dy=x2-x1,y2-y1;distance=math.hypot(dx,dy)
            if distance<2:continue
            ux,uy=dx/distance,dy/distance;nx,ny=-uy,ux
            # Draw a single tapered sweep in ground space. A moving core leads the eye,
            # then the trace clears while the destination remains visible.
            bend=min(32,distance*.08)
            def pt(f):
                return (x1+dx*f+nx*bend*4*f*(1-f),y1+dy*f+ny*bend*4*f*(1-f))
            steps=max(9,min(52,math.ceil(distance/13)))
            sweep=min(round(ms*.59),720)
            def paint(z,points,delay,end,ink,opacity,blur):
                path='m '+' l '.join(' '.join(str(round(v)) for v in q) for q in points[:2])+' '+' '.join(' '.join(str(round(v)) for v in q) for q in points[2:])
                event(z,rf'\an7\pos(0,0)\bord0\shad0\blur{blur}\1c&H{ink}&\1a&H{opacity}&\fad(26,{max(20,min(125,end-delay-1))})\p1',path,delay,a+end/1000)
            for j in range(steps):
                f0,f1=j/steps,(j+1)/steps;xa,ya=pt(f0);xb,yb=pt(f1)
                length=max(.01,math.hypot(xb-xa,yb-ya));rx,ry=-(yb-ya)/length,(xb-xa)/length
                taper=.45+.92*math.sin(math.pi*(f0+f1)/2)**.65
                delay=round(sweep*(f0*f0*(3-2*f0)))
                until=min(ms,max(delay+45,round(ms*.53+sweep*f0*.54)))
                for z,wide,opacity,blur,ink in [(1,4.8,'85',2.3,color),(2,1.65,'08',.55,color)]:
                    r=wide*taper
                    corners=[(xa-rx*r,ya-ry*r),(xb-rx*r,yb-ry*r),(xb+rx*r,yb+ry*r),(xa+rx*r,ya+ry*r)]
                    paint(z,corners,delay,until,ink,opacity,blur)
                head=min(ms,delay+max(48,round(sweep*.12)))
                paint(3,[(xa-rx,ya-ry),(xb-rx,yb-ry),(xb+rx,yb+ry),(xa+rx,ya+ry)],delay,head,'EFFFFF','04',.65)
            pulse=min(ms-1,sweep)
            event(3,rf'\an5\pos({round(x2)},{round(y2)})\bord0\shad0\blur1.4\1c&H{color}&\fad(22,{min(170,max(1,ms-pulse-1))})\p1','m -5 0 l 0 -3 5 0 0 3',pulse,min(b,a+(pulse+270)/1000))
            continue
        if c['kind']=='focus':
            # Four open brackets leave the point of interest visible.
            px={'left':.32,'right':.68,'upper':.50,'lower':.50}[pos]
            py={'upper':.31,'lower':.65}.get(pos,.51)
            cx,cy=round(w*c.get('x',px)),round(h*c.get('y',py))
            span=max(12,min(150,w//6,cx-5,w-cx-5))
            sy=max(12,min(span if 'x' in c else 78,cy-5,h-cy-5))
            for sx,dy in ((-1,-1),(1,-1),(-1,1),(1,1)):
                x0,y0=cx+sx*span,cy+dy*sy
                pts=f'm 0 0 l {-sx*38} 0 {-sx*38} {-dy*4} {-sx*4} {-dy*4} {-sx*4} {-dy*28} 0 {-dy*28}'
                event(2,rf'\an7\move({x0+sx*22},{y0+dy*12},{x0},{y0},0,{enter})\1c&H{color}&\fad(80,{out})\p1',pts)
            continue
        compare=c['kind']=='compare'
        # Compact the backing to the wording so short phrases leave more footage clear.
        if not compare:
            narrow=min(bw,max(230,math.ceil(max(units(c['first'])*68,units(c['label'])*30))+62))
            if pos=='right':x+=bw-narrow
            elif pos in ('upper','lower'):x+=(bw-narrow)//2
            bw=narrow
        shape(0,x,y,f'm 0 0 l {bw} 0 {bw} {bh-18} {bw-18} {bh} 0 {bh}','221B18','20')
        shape(1,x,y,f'm 0 0 l {bw//3} 0 {bw//3-8} 4 0 4',color)
        if c['label']:text(c['label'],x+24,y+16,28,color,enter//4)
        baseline=y+(55 if c['label'] else 37)
        if compare:
            half=(bw-100)//2;old=literal(c['first']);new=literal(c['last'])
            text(old,x+25,baseline,66,'C8C4BE',enter//2,half)
            shape(2,x+half+29,baseline+42,'m 0 0 l 30 0 20 -9 25 -9 40 2 25 13 20 13 30 4 0 4',color)
            reveal=round(c['revealAfter']*1000) if 'revealAfter' in c else min(ms//3,360)
            text(new,x+half+86,baseline-4,74,'FFFFFF',reveal,half)
        else:
            text(c['first'],x+24,baseline,66,'FFFFFF',enter//3)
        shape(1,x+24,y+bh-12,f'm 0 0 l {max(28,bw//6)} 0 {max(28,bw//6)} 3 0 3',color)
    Path(path).write_text('\n'.join(lines)+'\n',encoding='utf-8-sig')
