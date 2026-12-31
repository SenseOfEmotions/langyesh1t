"""Style choices, reusable profile recipes and renderable traits shared by the two editors."""
import math
import re

TEXT_USES=('主标题','副标题','片头文字','正文文字','解说字幕','片尾文字')
TECHNIQUES={
 '片头':{'push':'推进开场','pan':'横移揭示','frame':'画框入场','signal':'信号标线'},
 '正文动效':{'push':'缓慢推近','pan':'横向移镜','contact':'分镜画框','steps':'步骤标线'},
 '片尾':{'fade':'淡出收束','credits':'署名画框','pan':'横移退场'},
 '转场':{'dissolve':'叠化','blade':'斜切','gate':'中线打开','slide':'横向推移','page':'向上翻揭'},
 '文字':{'type':'逐字显现','scan':'扫入显字','ink':'双色合字','gold':'金色衬线'},
 '叠层':{'grain':'细颗粒','vignette':'边缘暗角'},
}
STYLE_FIELDS=('mix','techniques','textStyles','textTechniques','motionMix')
def unique(values):
    return list(dict.fromkeys(values))

def collect(layers):
    recipe={k:{} for k in STYLE_FIELDS[:-1]}
    recipe['motionMix']='combine'
    for part in layers:
        for role,key in part.get('refs',{}).items():
            if key:recipe['mix'][role]=[key]
        for field in STYLE_FIELDS[:-1]:
            for role,ids in part.get(field,{}).items():
                recipe[field][role]=unique(ids)
        if 'motionMix' in part:recipe['motionMix']=part['motionMix']
        if 'openingTypes' in part:recipe['openingTypes']=unique(part['openingTypes'])
        if 'sfxVolume' in part:recipe['sfxVolume']=part['sfxVolume']
    return recipe

def validate(part,media,roles):
    if 'sfxVolume' in part:
        value=part['sfxVolume']
        if type(value) not in (int,float) or not math.isfinite(value) or not 0<=value<=100:raise ValueError('音效音量需在 0 到 100% 之间。')
    groups=part.get('openingTypes',[])
    if not isinstance(groups,list) or not all(isinstance(g,str) for g in groups):raise ValueError('片头类型无效。')
    for field in STYLE_FIELDS[:-1]:
        mapping=part.get(field,{})
        if not isinstance(mapping,dict):raise ValueError('风格设置格式有误。')
        for role,ids in mapping.items():
            text=field in ('textStyles','textTechniques')
            if role not in (TEXT_USES if text else roles) or not isinstance(ids,list) or not all(isinstance(x,str) for x in ids):
                raise ValueError('参考类型或选择格式有误。')
            category='文字' if text else role
            if field in ('mix','textStyles'):
                for key in ids:
                    if key=='off' and category in ('正文动效','转场','叠层','文字','音效') and len(ids)==1:continue
                    m=media.get(key,{})
                    if m.get('kind')!='参考' or m.get('role')!=category:raise ValueError('所选参考已失效，请重新选择。')
            elif any(k not in TECHNIQUES.get(category,{}) for k in ids):
                raise ValueError('所选技法不可用。')
    if part.get('motionMix','combine') not in ('combine','sequence'):raise ValueError('动效组合方式无效。')
    for use,words in part.get('textCopy',{}).items():
        if use not in TEXT_USES or not isinstance(words,str):raise ValueError('文字用途无效。')

def prune(part,valid):
    for field in ('mix','textStyles'):
        for r,ids in list(part.get(field,{}).items()):
            if not isinstance(ids,list):continue
            part[field][r]=[k for k in ids if isinstance(k,str) and (k=='off' or valid(k))]

def members(ref):
    return ref.get('members') or ([ref] if ref.get('path') else [])

def stats(refs):
    values=[m['stats'] for m in refs if m.get('stats')]
    if not values:return None
    def mean(key,default):return sum(float(s.get(key,default)) for s in values)/len(values)
    return dict(rgb=[round(sum(s['rgb'][i] for s in values)/len(values)) for i in range(3)],
                saturation=mean('saturation',.4),contrast=mean('contrast',.65),light=mean('light',.4),
                motion=mean('motion',.08),detail=mean('detail',.15),drift=mean('drift',0),zoom=mean('zoom',0))

def group(refs):
    if len(refs)==1:return refs[0]
    base=next((m for m in refs if m.get('preset')),refs[0])
    return dict(base,members=refs,name=' ＋ '.join(m['name'] for m in refs),stats=stats(refs))

def motion_traits(images):
    """Estimate camera displacement between related frames, rejecting cuts and weak matches."""
    if len(images)<2:return {}
    import cv2,numpy as np
    shifts=[];zooms=[];previous=None
    for im in images:
        gray=np.asarray(im.convert('L').resize((192,108)))
        if previous is not None:
            points=cv2.goodFeaturesToTrack(previous,60,.015,5)
            if points is not None and len(points)>=8:
                nxt,status,_=cv2.calcOpticalFlowPyrLK(previous,gray,points,None)
                if nxt is not None:
                    ok=status.reshape(-1).astype(bool)
                    if sum(ok)>=8:
                        mat,mask=cv2.estimateAffinePartial2D(points[ok],nxt[ok],method=cv2.RANSAC,ransacReprojThreshold=2)
                        if mat is not None and mask is not None and mask.sum()>=7 and mask.mean()>.58:
                            scale=math.hypot(mat[0,0],mat[1,0])
                            if .8<scale<1.25:
                                shifts.append(float(np.median((nxt[ok]-points[ok])[:,0,0])/192))
                                zooms.append(scale-1)
        previous=gray
    return {'drift':float(np.clip(np.median(shifts),-.2,.2)) if shifts else 0.,
            'zoom':float(np.clip(np.median(zooms),-.15,.15)) if zooms else 0.}

def local_mode(ref):
    mode=ref['mode']
    if mode not in ('source',''):return mode
    s=ref.get('stats') or {};r=ref.get('role')
    if r in ('正文动效','片头','片尾'):
        if abs(s.get('drift',0))>.012:return 'pan'
        if abs(s.get('zoom',0))>.012 or s.get('motion',0)>.09:return 'push'
    if r=='文字':
        if s.get('motion',0)>.13:return 'scan'
        if s.get('detail',0)>.19:return 'type'
    return 'source'

def transition_motion(images,seconds):
    """Measure which parts of the frame reach the second shot first."""
    import numpy as np
    frames=np.asarray([np.asarray(im.convert('RGB').resize((48,28)),dtype='float32') for im in images])
    diff=np.abs(frames[-1]-frames[0]).mean(2)
    active=diff>22
    if active.mean()<.17:return None
    a=np.abs(frames-frames[0]).mean(3);b=np.abs(frames-frames[-1]).mean(3)
    arrival=(a>=b).argmax(0)/max(1,len(frames)-1)
    y,x=np.mgrid[:28,:48];x=x/47;y=y/27
    def delta(first,second):
        left=arrival[active&first];right=arrival[active&second]
        return abs(float(left.mean()-right.mean())) if len(left)>8 and len(right)>8 else 0
    dx=delta(x<.25,x>.75);dy=delta(y<.25,y>.75)
    opening=delta(abs(x-.5)<.17,abs(x-.5)>.36)
    if max(dx,dy)>.15 and min(dx,dy)>.11:mode='blade'
    elif opening>max(.16,dx,dy):mode='gate'
    elif dx>max(.14,dy):mode='slide'
    elif dy>.14:mode='page'
    else:
        middle=((a/(a+b+.001)>.15)&(a/(a+b+.001)<.85))[:,active].mean(1)
        mode='dissolve' if middle.max()>.45 else 'none'
    spread=float(np.percentile(arrival[active],85)-np.percentile(arrival[active],15))
    return mode,max(.12,min(.65,seconds*max(1/(len(frames)-1),spread)))

SECTION_TYPES=('片头','正文动效','片尾')
SECTION_LABELS={'片头':'片头','正文动效':'正文','片尾':'片尾'}
SECTION_TEXT={'片头文字':'片头','正文文字':'正文动效','片尾文字':'片尾'}


def selected_sections(req):
    if 'selectedSections' not in req:
        scope=req.get('outputScope','full')
        if scope=='body':return ['正文动效']
        if scope!='full':raise ValueError('请选择有效的制作章节。')
        return None
    raw=req['selectedSections']
    if not isinstance(raw,list) or not raw or any(k not in SECTION_TYPES for k in raw):
        raise ValueError('请至少勾选一个有效章节：片头、正文或片尾。')
    return [k for k in SECTION_TYPES if k in raw]


def section_label(picks):
    return '＋'.join(SECTION_LABELS[k] for k in picks)


def reference_allowed(m,picks):
    return ((m.get('role') not in SECTION_TYPES or m['role'] in picks) and
            (m.get('textUse') not in SECTION_TEXT or SECTION_TEXT[m['textUse']] in picks))


def section_settings(part,picks):
    out=dict(part)
    if '片头' not in picks:
        out.pop('openingAudio',None);out.pop('openingTypes',None)
    if '正文动效' not in picks:
        for field in ('bodyMap','bodyShots'):out.pop(field,None)
        if not (part.get('creative') or {}).get('enabled'):
            for field in ('bodyReferenceCuts','bodyReferences','bodyReference'):out.pop(field,None)
        out.pop('bodyAudio',None);out.pop('bodyFollowAudio',None)
        if not (part.get('creative') or {}).get('enabled'):out.pop('bodyDirection',None)
    for key in ('refs','mix','techniques'):
        if key in out:out[key]={r:v for r,v in out[key].items() if r not in SECTION_TYPES or r in picks}
    for key in ('textStyles','textTechniques','textCopy'):
        if key in out:out[key]={u:v for u,v in out[key].items() if u not in SECTION_TEXT or SECTION_TEXT[u] in picks}
    return out


def section_script(text,chapters,picks,keep_headings=True):
    names={**{k:k for k in SECTION_TYPES},'开头':'片头','正文':'正文动效','结尾':'片尾'}
    names.update({c['name']:c['type'] for c in chapters if c.get('name') and c.get('type') in SECTION_TYPES})
    kept=[c for c in chapters if c.get('type') in picks];keep=True;lines=[]
    for line in (text or '').splitlines():
        tag=re.fullmatch(r'\s*(?:\[([^\]]+)\]|【([^】]+)】)\s*',line)
        name=(tag[1] or tag[2]).strip() if tag else ''
        if name in names:
            keep=names[name] in picks
            if keep and keep_headings and len(kept)>1:
                match=next((c['name'] for c in kept if c.get('name')==name),None)
                match=match or next((c.get('name') for c in kept if c['type']==names[name]),name)
                lines.append('['+match+']')
        elif keep:lines.append(line)
    return '\n'.join(lines).strip()


def scoped(req):
    picks=selected_sections(req)
    if picks is None:return req
    if req.get('workspace','studio')!='studio' or req.get('operation'):raise ValueError('制作章节只适用于创作台。')
    source=req.get('chapters',[]);chapters=[]
    for ch in source:
        if ch.get('type') not in picks:continue
        part=section_settings(ch,picks)
        if 'segments' in part:part['segments']=[section_settings(seg,picks) for seg in part['segments']]
        for node in [part,*part.get('segments',[])]:
            if node.get('script'):node['script']=section_script(node['script'],source,picks,False)
        chapters.append(part)
    for k in picks:
        if any(c['type']==k for c in chapters):continue
        at=next((i for i,c in enumerate(chapters) if SECTION_TYPES.index(c['type'])>SECTION_TYPES.index(k)),len(chapters))
        chapters.insert(at,dict(type=k,name=SECTION_LABELS[k],weight=4 if k=='正文动效' else 1,refs={}))
    out=section_settings(req,picks)
    if [c.get('type') for c in source]!=[c['type'] for c in chapters]:out.pop('arrangement',None)
    out.update(outputScope='body' if picks==['正文动效'] else 'full' if len(picks)==3 else 'sections',
               chapters=chapters,script=section_script(req.get('script',''),source or chapters,picks))
    if 'selectedSections' in req:out['selectedSections']=picks
    out.setdefault('generateCover',False)
    return out


def match_duration(req,media):
    if '_matchedDuration' in req:req={k:v for k,v in req.items() if k!='_matchedDuration'}
    mode=req.get('durationSource')
    if mode is None:
        # Saved recipes without a length policy retain their original target.
        mode='media' if 'selectedSections' in req else 'voice' if req.get('outputScope')=='body' and req.get('bodyFollowAudio') else 'manual'
    if mode not in ('media','voice','manual'):raise ValueError('目标片长依据无效。')
    if mode=='manual':return req
    picks=selected_sections(req)
    track_key=None
    if picks and len(picks)==1:
        chapter=next((c for c in req.get('chapters',[]) if c.get('type')==picks[0]),{})
        track_key=(req.get('bodyAudio') if picks[0]=='正文动效' else None) or chapter.get('audioId') or (chapter.get('openingAudio') or req.get('openingAudio') if picks[0]=='片头' else None)
    if mode=='media':
        keys=list(dict.fromkeys(req.get('media',[])))
        value=sum(float(media[k]['seconds']) for k in keys if k in media and media[k].get('kind')=='素材' and media[k].get('seconds',0)>0)
        if value:n=max(1,math.floor(value*24+.5))/24
        elif track_key in media:mode='voice'
        else:return req
    if mode=='voice':
        if not track_key or track_key in ('auto','reference') or str(track_key).startswith('example:'):return req
        track=media.get(track_key,{})
        if track.get('kind') not in ('章节音轨','片头音轨'):raise ValueError('请重新选择章节音频。')
        n=max(1,math.ceil(float(track['seconds'])*24-1e-6))/24
    return dict(req,seconds=n,_matchedDuration=True)


def automatic(req,media=None):
    req=scoped(req)
    if media is not None:req=match_duration(req,media)
    if req.get('editMode')!='auto' or req.get('workspace','studio')!='studio' or req.get('operation'):return req
    picks=selected_sections(req);explicit=picks is not None
    if picks is None:
        plan=collect([req]);n=float(req['seconds']);roles={k for k,v in plan['mix'].items() if v and v!=['off']}
        roles.update(k for k,v in plan['techniques'].items() if v)
        if '片头' in roles and not roles.intersection(('正文动效','片尾')) and n<=18:picks=['片头']
        elif n<6 and not ('片头' in roles or '片尾' in roles):picks=['正文动效']
        else:picks=list(SECTION_TYPES)
    ai=req.get('engine','ai')=='ai' and len(picks)>1
    original=req.get('chapters',[]);chapters=[]
    for k in picks:
        source=[c for c in original if c.get('type')==k]
        ch=dict(type=k,name=SECTION_LABELS[k],weight=4 if k=='正文动效' else 1,refs={},durationMode='ai' if ai else 'auto')
        if explicit:
            # Respect chapter-local choices while letting auto mode allocate time and shots.
            if source:
                for field in ('refs','mix','techniques','textStyles','textTechniques','textCopy','motionMix','sfxVolume','audioId','openingAudio','openingTypes','brief'):
                    if field not in source[0]:continue
                    value=source[0][field]
                    if isinstance(value,dict):
                        locked=set(req.get(field,{}))
                        if field in ('refs','mix'):locked.update(req.get('refs',{}));locked.update(req.get('mix',{}))
                        ch[field]={r:v for r,v in value.items() if r not in locked}
                    elif field not in req or field in ('audioId','brief','openingAudio'):ch[field]=value
            own='\n'.join(c.get('script') or '\n'.join(s.get('script','') for s in c.get('segments',[])) for c in source).strip()
            if own:ch['script']=own
        chapters.append(ch)
    script=req.get('script','')
    if explicit:
        # Remap custom chapter headings onto the automatic timeline's standard names.
        names={c.get('name'):SECTION_LABELS[c['type']] for c in original if c.get('type') in picks}
        script='\n'.join('['+names[t.strip()[1:-1]]+']' if t.strip().startswith('[') and t.strip().endswith(']') and t.strip()[1:-1] in names else t for t in script.splitlines())
    return dict(req,script=script,chapters=chapters,arrangement={},_automatic=True)


def text_bucket(use):return '文字:'+use
