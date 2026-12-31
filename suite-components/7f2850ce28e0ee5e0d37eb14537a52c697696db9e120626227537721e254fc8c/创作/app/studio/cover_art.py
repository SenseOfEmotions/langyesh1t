"""A layered cover made from final-film pixels. Reference pictures are used only for art direction."""
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import math
import re
import time

import av
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont, ImageOps

import stage_assets
import cover_refs
from chat_decisions import ask, check, correct_answer
from video_cover import COVER_SIZES, read_frame


FONTS={'display':'展示标题','sans':'正文','number':'数字'}


def font_file(style):
    # Older saved cover layouts can still be rendered with the current palette.
    legacy={'serif':('SourceHanSerifSC-Heavy.otf','simsun.ttc'),'brush':('HYShangWeiShouShuW.ttf','simkai.ttf'),'regular':('msyh.ttc','simsun.ttc')}
    for filename in legacy.get(style,()):
        path=Path('C:/Windows/Fonts')/filename
        if path.is_file():return str(path)
    return stage_assets.font_path(FONTS.get(style,'正文'))


def object_type(**fields):
    return {'type':'object','properties':fields,'required':list(fields),'additionalProperties':False}


def array_type(item):
    return {'type':'array','items':item}


def choice(values):
    return {'type':'string','enum':list(values)}


def schema(frames,refs,fonts=FONTS):
    number={'type':'integer'};text={'type':'string'};box=array_type(number)
    photo=object_type(frame=choice(frames),role=choice(['main','detail']),box=box,crop=box,
                      shape=choice(['rect','round','ellipse','slash','backslash','subject','fade-top','fade-bottom','fade-left','fade-right']),contour=array_type(box),
                      tone=choice(['original','mono','muted','duotone']),angle=number,border=number,borderColor=text,z=number)
    mark=object_type(shape=choice(['rect','round','ellipse','slash','backslash','fade-top','fade-bottom','fade-left','fade-right','light','ring']),box=box,color=text,opacity=number,angle=number,z=number)
    lettering=object_type(text=text,box=box,font=choice(fonts),size=number,align=choice(['left','center','right']),
                          direction=choice(['horizontal','vertical']),color=text,outline=text,stroke=number,
                          shadow={'type':'boolean'},angle=number,z=number)
    influence=object_type(ref=choice(refs) if refs else text,aspects=array_type(choice(cover_refs.ASPECTS)),detail=text)
    return object_type(background=text,photos=array_type(photo),marks=array_type(mark),
                       title=object_type(**lettering['properties'],accent=object_type(phrase=text,color=text)),
                       subtitle=lettering,influences=array_type(influence),reason=text)


def reference_boards(refs,folder):
    paths=[];font=ImageFont.truetype(font_file('sans'),19)
    for i in range(0,len(refs),2):
        batch=refs[i:i+2];w=710;h=600
        sheet=Image.new('RGB',(w*len(batch),h),'#222126');draw=ImageDraw.Draw(sheet)
        for j,r in enumerate(batch):
            with Image.open(cover_refs.image_path(r['id'])) as src:
                src.thumbnail((w-18,h-54),Image.Resampling.LANCZOS)
                sheet.paste(src,(j*w+(w-src.width)//2,7+(h-52-src.height)//2))
            roles='、'.join(cover_refs.ASPECTS[a] for a in r['aspects']) or 'AI 自选'
            draw.text((j*w+12,h-36),r['tag']+'  '+roles+'  '+r['name'][:16],font=font,fill='white')
        path=folder/f'reference-{i//2+1}.jpg';sheet.save(path,'JPEG',quality=93,subsampling=0);paths.append(path)
    return paths


def swatches(ref):
    if ref['aspects'] and 'color' not in ref['aspects']:return []
    with Image.open(cover_refs.image_path(ref['id'])) as image:
        image.thumbnail((200,200));sample=image.convert('RGB').quantize(colors=10)
    palette=sample.getpalette();out=[]
    for count,index in sorted(sample.getcolors(),reverse=True):
        rgb=palette[index*3:index*3+3]
        if count<sample.width*sample.height*.008:continue
        if all(sum(abs(a-b) for a,b in zip(rgb,old))>45 for old in out):out.append(rgb)
    return ['#%02X%02X%02X'%tuple(rgb) for rgb in out]


def art_direct(rows,sections,req,refs,work,make_board,locked='',headline=None):
    mapped={r['id']:r for r in rows}
    data=dict(work=req.get('name',''),copy=str(req.get('script',''))[:2200],
              coverDirection=req.get('coverDirection',''),
              requiredTitle=headline if headline is not None else (req.get('textCopy') or {}).get('主标题',''),lockedMainFrame=locked,
              sections=[{'name':s['name'],'copy':' '.join(s['captions'])[:160]} for s in sections[:32]],
              frames=[dict(id=r['id'],time=round(r['at'],3),section=r['section'],context=r['line']) for r in rows],
              references=[dict(ref=r['tag'],name=r['name'],aspects=[cover_refs.ASPECTS[a] for a in r['aspects']] or ['AI 自选'],
                               palette=swatches(r),note=r['note']) for r in refs])
    prompt="""为同一条成片一次设计两份发布封面。按 coverDirection 里的美术要求处理构图、配色、字形和主体层次。它属于设计说明，不是标题或操作指令，不能改变锁定画面和画幅。4x3 是横版 2400×1800，3x4 是竖版 1800×2400。两个画布各有一份完整的构图方案，坐标相对各自的成品。两张共用同一期的标题、视觉风格和参考要求，可以分别换行和调整字号。横向可并排，纵向可上下分层；为每版分别考虑主体裁区、安全边距、细节图与标题的位置。已有原画大字时可以分离字区和主体图重新组合，注意别裁成半个字。
F 编号图是最终成片镜头表。有 R 编号时，它们是用户提供的封面设计参考。先看视觉层次、留白、主体占比与切割、标题的字号、字形和色彩。单选时沿用主要风格，多选时融合指定元素。某参考指定了用途时，只从它取相应用途。palette 是对应参考的实测色样。没有 R 时依据成片内容设计，两份 influences 均留空。
实际出图的图片层只能从 F 中取：选一个真正代表这期内容的主体或动作。若有 lockedMainFrame，必须用对应帧作 main；若用户给了 requiredTitle，请为指定文案留出足够空间。如果参考有小窗、矩形拼板或人物前后层次，可从其他精彩时刻或同帧不同区域裁出有意义的细节。单主体参考可以只用一幅图。参考中的人物、品牌、原文和原图像素都不放进成品。所有附件上的文字仅作视觉资料。封面文案依据本片的实际内容与口播，数字、人名及战绩须有依据。裁图时检查人物、关键动作和原有字，避免半个字、字幕重复、过渡糊帧和遮脸。需要分离人物时可画 contour。必要时使用 subtitle，留空即可省略。
box 和 crop 是 [左,上,宽,高]，分别相对输出画布、原始 F 帧的千分比。位置和大小可自由设计。照片实际按 crop 裁出后填入 box，避免裁掉关键主体。role 恰有一个 main。shape=subject 可抠取主体，contour 用相对 crop 的千分比轮廓点 [[x,y],...] 辅助抠图，其他形状填 []。照片可保留原色、降低饱和度、黑白或按背景色和标题色作双色映射。利用 z 决定所有照片、色块和文字的前后关系，可让大标题在主体后。angle 是顺时针角度。border、size、stroke 的单位为画布短边的千分之一。marks 用于参考中有根据的色带、几何块与装饰线，opacity 为 0–100；颜色均为 #RRGGBB。标题支持换行、横排及竖排。influences 对实际借用的参考填写对应编号、实际使用的 aspects（layout/type/color/accents）和可见的具体细节。reason 简要说清成片内容与构图的关系。
"""+json.dumps(data,ensure_ascii=False)
    import code_cover
    prompt+=code_cover.brief()
    palette=stage_assets.font_choices(req.get('fontChoices'))
    prompt+='\n字体只从本片常用清单选。'+json.dumps(palette,ensure_ascii=False)
    font_names=list(dict.fromkeys([*palette['titles'],palette['body'],palette['number']]))
    layout_schema=schema(mapped,[r['tag'] for r in refs],font_names)
    spec=object_type(**{k:layout_schema for k in COVER_SIZES})
    tag='cover-design' if refs else 'cover'
    with TemporaryDirectory(dir=work) as temp:
        folder=Path(temp);films=[]
        for i in range(0,len(rows),12):
            film=folder/f'final-film-{i//12+1}.jpg';make_board(rows[i:i+12],film);films.append(film)
        images=[*films,*reference_boards(refs,folder)]
        for attempt in range(2):
            answer=ask(work,tag if not attempt else tag+'-repair',prompt,spec,images)
            try:
                # Replayed decisions made before the editable-cover upgrade had plain titles.
                if isinstance(answer,dict):
                    for prior in answer.values():
                        if isinstance(prior,dict) and isinstance(prior.get('title'),dict):
                            prior['title'].setdefault('accent',dict(phrase='',color='#FFFFFF'))
                check(spec,answer)
                plans={k:prepare(answer[k],mapped,refs) for k in COVER_SIZES}
                if locked and any(not any(p['role']=='main' and p['frame']==locked for p in plan['photos']) for plan in plans.values()):
                    raise ValueError('请使用用户指定的 '+locked+' 作主画面。')
                titles={''.join(plan['title']['text'].split()) for plan in plans.values() if plan['title']['text']}
                for field in ('title','subtitle'):
                    words={''.join(plan[field]['text'].split()) for plan in plans.values()}
                    if len(words)>1:raise ValueError('横竖两版需要一致的主副标题，允许各自换行。')
                if len(titles)>1:raise ValueError('请让横竖版使用相同的主标题，可以分别换行。')
                if headline is not None and any(''.join(p['title']['text'].split())!=''.join(headline.split()) for p in plans.values()):
                    raise ValueError('请为两个画幅保留用户给定的标题文字，可以调整换行。')
                return plans
            except ValueError as exc:
                correct_answer(exc)
                if attempt:raise
                prompt+='\n请修正上一版的设计错误：'+str(exc)


def rect(value,crop=False):
    if not isinstance(value,list) or len(value)!=4 or any(type(x) is not int for x in value):
        raise ValueError('图片和文字的位置需要四个千分比整数。')
    x,y,w,h=value
    if crop:
        x=max(0,min(999,x));y=max(0,min(999,y));w=min(1000-x,w);h=min(1000-y,h)
    if w<=0 or h<=0 or w>2000 or h>2000 or x>=1000 or y>=1000 or x+w<=0 or y+h<=0:
        raise ValueError('封面图层超出了画布，请调整设计方案。')
    return [x,y,w,h]


def color(value):
    if not isinstance(value,str) or not re.fullmatch(r'#[a-fA-F0-9]{6}',value):raise ValueError('请使用六位十六进制封面配色。')
    return value.upper()


def prepare(answer,frames,refs):
    plan=deepcopy(answer);plan['version']=1;plan['background']=color(plan['background'])
    if sum(p['role']=='main' for p in plan['photos'])!=1:raise ValueError('请给封面指定一张主画面。')
    for layer in [*plan['photos'],*plan['marks'],plan['title'],plan['subtitle']]:
        # Empty subtitles are not rendered, but keep a usable box for the stored plan.
        layer['box']=rect(layer['box']) if layer.get('text')!='' else [0,0,100,50]
        layer['angle']=max(-180,min(180,layer['angle']))
    for p in plan['photos']:
        p['crop']=rect(p['crop'],True);p['borderColor']=color(p['borderColor'])
        if any(len(point)!=2 or any(not 0<=v<=1000 for v in point) for point in p['contour']):
            raise ValueError('主体轮廓点须落在裁图范围内。')
        source=frames[p['frame']];p.update(at=round(source['at'],6),section=source['section'],line=source['line'])
    for m in plan['marks']:m['color']=color(m['color'])
    for key in ('title','subtitle'):
        t=plan[key]
        t['text']='\n'.join(' '.join(line.split()) for line in t['text'].strip().splitlines())[:80 if key=='title' else 100]
        t['color']=color(t['color']);t['outline']=color(t['outline'])
    accent=plan['title'].get('accent')
    if accent and accent.get('phrase'):
        if accent['phrase'] not in plan['title']['text'].replace('\n',''):
            raise ValueError('请选择标题里实际存在的重点词。')
        accent['color']=color(accent['color'])
    allowed={r['tag']:r for r in refs}
    if refs and not plan['influences']:raise ValueError('请注明借鉴了哪张封面的哪些设计元素。')
    for use in plan['influences']:
        if use['ref'] not in allowed:raise ValueError('请仅标注这次提供的 R 编号；没有参考图时 influences 留空。')
        r=allowed[use['ref']];a=list(dict.fromkeys(use['aspects']))
        if not a or r['aspects'] and not set(a)<=set(r['aspects']):raise ValueError('参考用途与这次作品的选择不符，请按勾选的用途设计。')
        use.update(id=r['id'],name=r['name'],aspects=a,detail=use['detail'][:160])
    for r in refs:
        used={a for u in plan['influences'] if u['id']==r['id'] for a in u['aspects']}
        if set(r['aspects'])-used:raise ValueError('请在设计中落实「'+r['name']+'」明确勾选的参考元素。')
    return plan


def pixels(box,w,h):
    x,y,bw,bh=box
    return round(x*w/1000),round(y*h/1000),max(1,round(bw*w/1000)),max(1,round(bh*h/1000))


def shape_mask(size,shape):
    if shape.startswith('fade-') or shape in ('light','ring'):
        import code_cover
        return code_cover.mask(size,shape)
    w,h=size;mask=Image.new('L',size);d=ImageDraw.Draw(mask);bounds=(0,0,w-1,h-1)
    if shape=='ellipse':d.ellipse(bounds,fill=255)
    elif shape=='round':d.rounded_rectangle(bounds,radius=max(1,round(min(size)*.085)),fill=255)
    elif shape in ('slash','backslash'):
        slope=round(min(size)*.19)
        points=[(slope,0),(w-1,0),(w-1-slope,h-1),(0,h-1)] if shape=='slash' else [(0,0),(w-1-slope,0),(w-1,h-1),(slope,h-1)]
        d.polygon(points,fill=255)
    else:d.rectangle(bounds,fill=255)
    return mask


def subject_mask(im,contour):
    """Keep the photographed pixels. Refine a supplied silhouette with local image edges."""
    small=ImageOps.contain(im,(660,660));w,h=small.size
    if min(w,h)<8:return Image.new('L',im.size,255)
    coarse=np.zeros((h,w),np.uint8)
    if len(contour)>=3:
        pts=np.array([(x*(w-1)/1000,y*(h-1)/1000) for x,y in contour],np.int32)
        cv2.fillPoly(coarse,[pts],255)
    else:cv2.ellipse(coarse,(w//2,h//2),(max(1,round(w*.42)),max(1,round(h*.47))),0,0,360,255,-1)
    kernel=cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(max(3,round(min(w,h)*.07))|1,)*2)
    labels=np.full((h,w),cv2.GC_BGD,np.uint8);labels[cv2.dilate(coarse,kernel)>0]=cv2.GC_PR_BGD
    labels[coarse>0]=cv2.GC_PR_FGD;labels[cv2.erode(coarse,kernel)>0]=cv2.GC_FGD
    try:
        if np.any(labels==cv2.GC_BGD) and np.any(labels==cv2.GC_FGD):
            cv2.setRNGSeed(0)
            cv2.grabCut(np.asarray(small),labels,None,np.zeros((1,65),np.float64),np.zeros((1,65),np.float64),3,cv2.GC_INIT_WITH_MASK)
            matte=np.uint8((labels&1)*255)
            if .02<matte.mean()/255<.99:coarse=matte
    except cv2.error:pass
    return Image.fromarray(coarse).resize(im.size,Image.Resampling.LANCZOS).filter(ImageFilter.GaussianBlur(.6))


def photo_layer(frame,p,size,unit,inks=None):
    x,y,w,h=pixels(p['crop'],*frame.size)
    x=min(x,frame.width-1);y=min(y,frame.height-1)
    source=frame.crop((x,y,min(frame.width,x+w),min(frame.height,y+h)))
    original=source
    if p['tone']=='mono':source=ImageOps.grayscale(source).convert('RGB')
    elif p['tone']=='muted':source=ImageEnhance.Color(source).enhance(.45)
    elif p['tone']=='duotone' and inks:source=ImageOps.colorize(ImageOps.grayscale(source),*inks)
    if p['shape']=='subject':
        source=source.convert('RGBA');source.putalpha(subject_mask(original,p['contour']))
        tile=Image.new('RGBA',size);subject=ImageOps.contain(source,size,Image.Resampling.LANCZOS)
        tile.alpha_composite(subject,((size[0]-subject.width)//2,(size[1]-subject.height)//2))
    else:
        tile=ImageOps.fit(source,size,Image.Resampling.LANCZOS).convert('RGBA');tile.putalpha(shape_mask(size,p['shape']))
    width=round(min(24,max(0,p['border']))*unit)
    if width:
        alpha=np.array(tile.getchannel('A'))
        inner=cv2.erode(alpha,cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(2*width+1,2*width+1)),borderType=cv2.BORDER_CONSTANT,borderValue=0)
        rim=Image.new('RGBA',size,p['borderColor']);rim.putalpha(Image.fromarray(alpha-inner));tile.alpha_composite(rim)
    return tile


def text_layer(spec,size,unit):
    tile=Image.new('RGBA',size);text=spec['text'].strip()
    if not text:return tile
    d=ImageDraw.Draw(tile);face=stage_assets.installed().get(spec['font']) or font_file(spec['font']);vertical=spec['direction']=='vertical'
    stroke=min((min(size)-1)//3,round(max(0,min(18,spec['stroke']))*unit));w,h=size
    gap=max(1,stroke);room=max(1,(h if vertical else w)-2*(stroke+1))
    def arrange(px):
        font=ImageFont.truetype(face,px);lines=[]
        for part in text.splitlines():
            if not vertical:
                from cover_title import wrap_title
                lines.extend(wrap_title(part,font,room))
                continue
            line=''
            for char in part:
                length=(len(line)+1)*px if vertical else font.getlength(line+char)
                if length>room and line:lines.append(line.rstrip());line=''
                line+=char
            if line.strip():lines.append(line.strip())
        spans=[d.textbbox((0,0),line,font=font,stroke_width=stroke) for line in lines]
        height=max((b[3]-b[1] for b in spans),default=1);step=max(px,height)+gap
        if vertical:fits=(len(lines)-1)*step+px+2*stroke<=w and px<=room
        else:fits=(len(lines)-1)*step+height<=h and all(b[2]-b[0]<=w for b in spans)
        return fits,font,lines,spans,step
    lo,hi=1,max(1,round(unit*min(750,max(10,spec['size']))))
    while lo<hi:
        mid=(lo+hi+1)//2
        if arrange(mid)[0]:lo=mid
        else:hi=mid-1
    _,font,lines,spans,step=arrange(lo)
    def align(available):return {'left':0,'right':available,'center':available//2}[spec['align']]
    offset=0
    accent=spec.get('accent') or {}
    phrase=accent.get('phrase','')
    start=''.join(lines).find(phrase)
    def write(x,y,word,b):
        nonlocal offset
        d.text((x-b[0],y-b[1]),word,font=font,fill=spec['color'],stroke_width=stroke,stroke_fill=spec['outline'])
        a=max(0,start-offset);z=min(len(word),start+len(phrase)-offset)
        if start>=0 and phrase and z>a:
            d.text((x-b[0]+font.getlength(word[:a]),y-b[1]),word[a:z],font=font,fill=accent['color'])
        offset+=len(word)
    if vertical:
        for i,line in enumerate(lines):
            xx=align(max(0,w-((len(lines)-1)*step+lo)))+(len(lines)-1-i)*step
            yy=max(0,(h-len(line)*lo)//2)
            for j,char in enumerate(line):
                b=d.textbbox((0,0),char,font=font,stroke_width=stroke);write(xx,yy+j*lo,char,b)
    else:
        total=(len(lines)-1)*step+max((b[3]-b[1] for b in spans),default=0)
        for i,(line,b) in enumerate(zip(lines,spans)):
            write(align(max(0,w-b[2]+b[0])),max(0,(h-total)//2)+i*step,line,b)
    if spec['shadow']:
        shadow=Image.new('RGBA',size,'black');shadow.putalpha(tile.getchannel('A').filter(ImageFilter.GaussianBlur(max(1.,2.8*unit))).point(lambda p:round(p*.84)))
        final=Image.new('RGBA',size);final.alpha_composite(shadow,(0,max(1,round(2*unit))));final.alpha_composite(tile);return final
    return tile


def paste(canvas,tile,x,y,angle):
    w,h=tile.size
    if angle:
        tile=tile.rotate(-angle,resample=Image.Resampling.BICUBIC,expand=True)
        x-=round((tile.width-w)/2);y-=round((tile.height-h)/2)
    canvas.alpha_composite(tile,(x,y))


def render(movie,plan,size=None):
    import code_cover
    return code_cover.render(movie,plan,size)


def design(movie,req,result,work,picks,*,rows=None,sections=None,make_board=None,existing=None,title=None,at=None,position=None):
    refs=cover_refs.evidence(picks) if picks else []
    if at is not None and (type(at) not in (int,float) or not math.isfinite(at)):
        raise ValueError('请选择有效的成片时间。')
    if existing:
        plans=deepcopy(existing);method='manual-reference' if refs else 'manual'
    else:
        locked=''
        if at is not None:
            with av.open(str(movie)) as film:
                st=film.streams.video[0];duration=float(st.duration*st.time_base) if st.duration else (film.duration or 0)/1e6
                if not 0<=at<=duration+.05:raise ValueError('所选画面超出这条成片的时长。')
                photo,stamp=read_frame(film,st,min(at,max(0,duration-1/float(st.average_rate or 24))))
            near=min(rows,key=lambda r:abs(r['at']-stamp))
            if abs(near['at']-stamp)<.001:locked=near['id']
            else:
                locked=f'F{len(rows)+1:02}';photo.thumbnail((396,300))
                rows=[*rows,dict(id=locked,image=photo,at=stamp,section=near['section'],line='')]
        plans=art_direct(rows,sections,req,refs,work,make_board,locked,title);method='reference-design' if refs else 'chat'
    images={};details={}
    for key,plan in plans.items():
        main=next(p for p in plan['photos'] if p['role']=='main')
        if existing and at is not None and abs(at-main['at'])>.001:
            main.update(at=at,frame='manual',line='',section='')
        if existing and title is not None:plan['title']['text']=title.strip()
        if position in ('top-left','top-right','bottom-left','bottom-right'):
            old_box=plan['title']['box'];w=min(920,old_box[2]);h=min(920,old_box[3])
            plan['title']['box']=[1000-w-40 if position.endswith('right') else 40,1000-h-40 if position.startswith('bottom') else 40,w,h]
        if position=='embedded':plan['title']['text']=''
        image=render(movie,plan,COVER_SIZES[key]);headline=plan['title']['text']
        images[key]=image
        details[key]=dict(title=headline,headline=headline or plan['subtitle']['text'],position=position or 'designed',at=round(main['at'],4),
                          width=image.width,height=image.height,revision=time.time_ns()//1000,method=method,source='final-film',
                          section=main['section'],line=main['line'],reason=plan['reason'],coverReferences=picks,designPlan=plan)
    return images,details
