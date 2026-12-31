"""All video presets describe decisions and review criteria. No preset gets its own production pipeline."""
from pathlib import Path
import hashlib
import os
import re

import cloud_presets as cloud
import library as lib
import stylemix

HOME=Path(__file__).resolve().parent
PACKAGING='langye-video-packaging'
REPLAY=cloud.BUILTIN_ID


def local_cards():
    return [
        dict(id=PACKAGING,name='朗夜帧视频包装',poster='/previews/body-skill.jpg',
             preview='/previews/body-skill.mp4',tags=['口播动效','地图演示','保留原声'],source='builtin'),
        dict(id=REPLAY,name='赛事复盘 · 3D 沙盘',poster='/previews/cinematic-match-replay.jpg',
             preview='/previews/cinematic-match-replay.mp4',tags=['路线演示','真实地图','字幕保护'],source='builtin')
    ]


def cards():
    entries={c['id']:c for c in local_cards()}
    # The offline library is usable immediately. Valid shared updates replace their own cards only.
    if os.getenv('LANGYE_CREATOR_DATA') and os.environ.get('LANGYE_OFFLINE_PRESETS')!='1':
        for entry in cloud.cards(entries[REPLAY]):
            entries[entry['id']]=entry
    return list(entries.values())


def available(key):
    if not isinstance(key,str) or not key:raise ValueError('请选择视频预设。')
    found=next((r for r in cards() if r['id']==key),None)
    if not found:raise ValueError('预设暂不可用。请刷新片库，或重新选择本机预设。')
    return found


def body_text():
    return (HOME/'skills'/PACKAGING/'SKILL.md').read_text('utf-8-sig')


def parse_guide(name,content):
    chunks=re.split(r'(?m)^##\s+',content)
    rules={part.partition('\n')[0].strip():part.partition('\n')[2].strip() for part in chunks[1:]}
    direct=rules.get('镜头取舍') or content
    review=rules.get('成片复核') or '核对参考的关键设计和本片的实际语义，复看成片确认一致性。'
    return dict(name=name,revision=hashlib.sha256(content.encode('utf8')).hexdigest()[:12],
                direction=direct[:3200],review=review[:1700])


def resolve(key):
    card=available(key)
    if card.get('source')=='cloud':
        try:
            entry=cloud.catalogue()[key]
            video=cloud.media(entry['preview']['name'])
            name,doc=cloud.guide(key)
            return dict(id=key,preview=str(video),**parse_guide(name,doc))
        except (OSError,KeyError,TypeError,ValueError):
            if key!=REPLAY:raise ValueError('通用预设资源没有下载完整，请重新载入。')
            card=next(c for c in local_cards() if c['id']==key)
    video=HOME/'dist'/card['preview'].lstrip('/')
    if not video.is_file():raise ValueError('预设缺少示范视频，请检查安装包。')
    doc=body_text() if key==PACKAGING else (HOME/'赛事复盘·3D沙盘.md').read_text('utf-8-sig')
    return dict(id=key,preview=str(video),**parse_guide(card['name'],doc))


def keys(req):
    style=req.get('creative') or {}
    return list(dict.fromkeys(filter(None,[req.get('packagingSkill'),style.get('example'),*style.get('examples',[])])))


def scope_times(request,seconds):
    """Use the existing chapter allocator for both editing surfaces, including manual locks."""
    import timeline
    result={'全片':[0,seconds]}
    parts=request.get('chapters',[])
    if not parts or seconds*24<len(parts):return result
    frames=timeline.allocate(parts,timeline.frame_count(seconds),choices=timeline.choice_map(request))
    cursor=0
    for i,(c,count) in enumerate(zip(parts,frames)):
        label='c'+str(i)
        result[label]=[cursor/24,min(seconds,(cursor+count)/24)]
        subs=c.get('segments',[])
        if subs:
            position=cursor
            for j,sub in enumerate(timeline.allocate(subs,count,prefix=label+'s',
                                                       choices=timeline.choice_map(request),segment=True)):
                result[label+'s'+str(j)]=[position/24,min(seconds,(position+sub)/24)]
                position+=sub
        cursor+=count
    return result


def snapshot(task):
    req=task['request']
    guides=[]
    for key in keys(req):
        item=task.get('packagingSkill')
        guide=item if item and item.get('id')==key and 'direction' in item else resolve(key)
        guides.append({k:guide[k] for k in ('id','name','revision','direction','review')})
    clauses=[]
    media=task['media']
    for row in task['videoReferences']:
        clauses.append(dict(scope=row['role'],kind=row['source'],id=row['id'],name=row['name'],
                            note=row['note'],start=row['start'],end=row['end'],
                            locked=req.get('presetPolicy')=='strict' and not row.get('automatic')))
    active=[]
    def collect(part,scope):
        for group in ('techniques','textTechniques'):
            for role,values in (part.get(group) or {}).items():
                mapping=stylemix.TECHNIQUES.get('文字' if group=='textTechniques' else role,{})
                for value in values:
                    if value in mapping:
                        active.append(dict(scope=scope,role=role,key=value,name=mapping[value]))
        for group in ('mix','textStyles'):
            for role,values in (part.get(group) or {}).items():
                for key in values:
                    if key=='off':
                        active.append(dict(scope=scope,role=role,key='off',name='关闭'+role))
                    elif media.get(key):
                        item=media[key]
                        active.append(dict(scope=scope,role=role,key=key,name=item['name'],mode=item.get('mode','')))
        if part.get('effectPick'):
            effect=part['effectPick']
            for role,mode in effect.get('operations',{}).items():
                active.append(dict(scope=scope,role=role,key=mode,name=role+' / '+mode))
        for label,text in (part.get('textCopy') or {}).items():
            if isinstance(text,str) and text.strip():
                active.append(dict(scope=scope,role='文字',key='copy',name=label,text=text))
    collect(req,'全片')
    for i,c in enumerate(req.get('chapters',[])):
        collect(c,'c'+str(i))
        for j,s in enumerate(c.get('segments',[])):collect(s,f'c{i}s{j}')
    for k,group in (task.get('highlightEffects') or {}).get('byReference',{}).items():
        for cue in group.get('effects',[]):
            active.append(dict(scope='全片',role=cue['kind'],key=cue['mode'],name=cue['name'],
                               reference=k,begin=cue['begin'],end=cue['end']))
    name=(req.get('creative') or {}).get('name') or ''
    style=''
    if req.get('profileId') and req.get('personal',True):
        style=next((p['name'] for p in lib.profiles() if p['id']==req['profileId']),'')
    periods=scope_times(req,task['originalFilm']['target']['seconds'])
    return dict(version=1,guides=guides,references=clauses,effects=active,styleProfile=style,videoPreset=name,
                periods=periods,selected=req.get('motionMix','combine'),soundLevel=req.get('sfxVolume'),
                sections=task['originalFilm']['sections'],protectedBy='manual-first',
                required=(['读原素材','核对手动保留项','归档工程'] if req.get('aiRecipient')=='opencode'
                          else ['读原素材','独立审片','核对手动保留项','按预算返修','归档工程']))
