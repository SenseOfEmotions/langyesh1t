"""Snapshot the user choices shared by automatic and manual editing."""
from pathlib import Path
import math
import os
import shutil
import subprocess

import av
import imageio_ffmpeg
import library as lib
import director_index as index
import stage_assets
from PIL import Image,ImageOps,ImageDraw


def preset_style(row):
    if not isinstance(row,dict):raise ValueError('请重新选择预设偏好。')
    settings={}
    for key,choices in [('presetPolicy',('inspiration','strict')),('subtitleMode',('auto','keep')),
                        ('filmType',index.CATEGORIES),('allowMusic',(True,False)),('allowFx',(True,False))]:
        if key not in row:continue
        if type(row[key]) is not type(choices[0]) or row[key] not in choices:raise ValueError('请核对作品类型、字幕和配乐设置。')
        settings[key]=row[key]
    return settings


def studio_request(raw, media, mode):
    if mode not in ('opencode','dedicated','current') or (raw.get('engine')=='local' and raw.get('workspace')!='highlights'):
        return raw
    result=dict(raw,directorVersion=3 if raw.get('productionStyle')=='quick' else 4,
                creative=dict(raw.get('creative') or {},enabled=True))
    if raw.get('editMode','auto') not in ('auto','manual'):
        raise ValueError('创作方式无效。')
    policy=result.get('referencePolicy','smart')
    if policy not in ('none','smart','manual','favorites','explore'):
        raise ValueError('请核对参考设置。')
    preset_style(result)
    if raw.get('productionStyle','direct') not in ('direct','open','quick'):raise ValueError('请选择制作方式。')
    if 'productionStyle' not in result:
        result['productionStyle']='open'
    index.category(result)
    limit=raw.get('reviewBudget',1)
    if type(limit) is not int or limit not in (-1,0,1,2):
        raise ValueError('请选择自主精修或只审片。')
    if result['productionStyle']=='direct':result['reviewBudget']=0
    else:result.setdefault('reviewBudget',-1)
    for flag in ('keepSource','keepAudio','allowMusic','allowFx'):
        if flag in raw and not isinstance(raw[flag],bool):
            raise ValueError('请检查手动保留项。')
    if policy=='none':
        result.update(bodyReferences=[],bodyReferenceCuts={},referenceChoices={},personal=False)
        result.pop('packagingSkill',None)
        result['creative']=dict(result.get('creative',{}),example='',examples=[])
    matches=index.discover(result,media)
    selected=[c['key'] for c in matches]
    result['suggestedFilms']=selected
    result.pop('suggestedUses',None)
    if selected:
        result['bodyReferences']=selected
        result['bodyReferenceCuts']={row['key']:cut for row in matches
            if (cut:=index.guided_window(row,float(media[row['key']]['seconds']))) is not None}
        result['suggestedUses']={row['key']:row['intent'] for row in matches}
    return result

def asset_board(assets,folder):
    rows=[item for item in assets.values() if item['kind'] in ('人物','地图','图片')][:16]
    if not rows:return
    count=min(4,len(rows))
    board=Image.new('RGB',(count*260,math.ceil(len(rows)/count)*212),'#182130')
    pen=ImageDraw.Draw(board)
    for i,row in enumerate(rows):
        with Image.open(row['path']) as src:
            im=ImageOps.exif_transpose(src).convert('RGBA')
            im.thumbnail((250,184),Image.Resampling.LANCZOS)
            x=(i%count)*260;y=(i//count)*212
            board.paste(im,(x+(260-im.width)//2,y+(184-im.height)//2),im)
            pen.text((x+11,y+190),row['id'],fill='#FFFFFF')
    dest=folder/'可用图片.jpg'
    board.save(dest,quality=87)
    return str(dest)


def narrate(script,folder):
    text=script.strip()
    if not text or len(text)>3000:raise ValueError('请将要朗读的文字控制在 1 到 3000 字之间。')
    path=folder/'自动口播.wav'
    cmd=Path(os.environ.get('SystemRoot','C:/Windows'))/'System32/WindowsPowerShell/v1.0/powershell.exe'
    (folder/'script.txt').write_text(text,'utf8')
    voice=Path(__file__).with_name('director-voice.ps1')
    res=subprocess.run([str(cmd),'-NoLogo','-NonInteractive','-NoProfile','-ExecutionPolicy','RemoteSigned',
                        '-File',str(voice),'-TaskDir',str(folder)],timeout=180,capture_output=True,
                       creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    if res.returncode or not (folder/'voice.wav').is_file():
        raise ValueError('本机中文朗读暂时不可用，请选择一段录音，或安装 Windows 中文语音。')
    os.replace(folder/'voice.wav',path)
    built=describe_audio(path,folder,'配音')
    return dict(mediaId='narrated',chapter='口播',name='本机中文配音',path=str(path),**built)


def describe_audio(path,folder,stem,limit=120):
    dest=folder/(stem+'.mp3')
    with av.open(str(path)) as media:
        if not media.streams.audio:raise ValueError('所选音频没有可听音轨。')
        audio=media.streams.audio[0]
        seconds=float(audio.duration*audio.time_base) if audio.duration else (media.duration or 0)/1e6
    if not dest.exists():
        lib.ff(['-i',path,'-t',str(min(limit,seconds)),'-vn','-ac','1','-ar','24000','-b:a','64k',dest])
    return dict(seconds=round(seconds,3),file=str(dest),accents=index.rhythm(dest))


def local_assets(task,folder,screen='',honor_context=False):
    req,media=task['request'],task['media']
    assets={};tracked=set()
    def add(role,p,name='',required=False):
        if not p:return
        path=Path(p)
        if not path.is_file() or path in tracked:return
        tracked.add(path)
        key='A'+str(len(assets)+1)
        row=dict(id=key,kind=role,name=(name or path.stem)[:85],path=str(path.resolve()),required=required)
        if role in ('配乐','音效'):
            try:
                row.update(describe_audio(path,folder,key,35 if required else 9))
            except (OSError,ValueError,IndexError):
                if required:raise
                return
        assets[key]=row
    for k in req.get('media',[]):
        if not media[k].get('seconds'):add('图片',media[k]['path'],media[k]['name'],True)
    if req.get('highlightMusic'):
        song=media[req['highlightMusic']]
        add('配乐',song['path'],song['name'],True)
    for part in [req,*req.get('chapters',[]),*(s for c in req.get('chapters',[]) for s in c.get('segments',[]))]:
        for k in [*((part.get('mix') or {}).get('音效') or []),(part.get('refs') or {}).get('音效')]:
            if k in media:add('音效',media[k]['path'],media[k]['name'],True)
    if req.get('bodyMap'):
        for name,p in task.get('motionAssets',{}).get('terrain',{}).items():add('地图',p,name,True)
    for role,paths in task.get('heroCutouts',{}).items():
        for p in paths[:2]:add('人物',p,role+' '+Path(p).stem)
    directories={} if req.get('referencePolicy')=='none' else index.resource_choices(task,screen)
    for role,paths in directories.items():
        if role in ('人物','地图') and (req.get('workspace')=='highlights' or req.get('filmType') in ('电竞宣传','创意动效')):continue
        if role=='配乐' and (req.get('keepAudio') or not req.get('allowMusic',True) or req.get('highlightMusic')):continue
        if role=='音效' and (req.get('keepAudio') or not req.get('allowFx',True)):continue
        for p in paths:add(role,p)
    if req.get('referencePolicy')!='none' and not any(a['kind']=='地图' for a in assets.values()):
        from film_supply import _terms
        local_text=_terms(task)+' '+screen
        for name,p in task.get('motionAssets',{}).get('terrain',{}).items():
            if name in local_text or (name=='峡谷地形' and honor_context):add('地图',p,name)
    return assets


def tools():
    info=dict(ffmpeg=imageio_ffmpeg.get_ffmpeg_exe(),ae='',blender='')
    if os.environ.get('LANGYE_BUILTIN_ONLY')=='1':return info
    try:
        from ae_polish import tools as find_ae
        program,_=find_ae()
        if program:info['ae']=str(program)
    except (OSError,ValueError,ImportError,AttributeError):pass
    try:
        choices=[os.environ.get('LANGYE_BLENDER_PATH'),shutil.which('blender')]
        for root in (Path('D:/Blender'),Path(os.environ.get('ProgramFiles','C:/Program Files'))/'Blender Foundation'):
            choices.extend(sorted(root.glob('*/blender.exe'),reverse=True))
        info['blender']=next((str(p) for v in choices if v and (p:=Path(v)).is_absolute() and
                              p.name.lower() in ('blender','blender.exe') and p.is_file()),'')
    except (OSError,ValueError):pass
    return info


def optional_tools(found):
    # Installation paths do not prove a license or that a host has been launched.
    plugins=0
    if found['ae']:
        try:
            from ae_polish import inventory
            plugins=len(inventory(Path(found['ae'])))
        except (ImportError,OSError,ValueError,AttributeError,TypeError):pass
    return dict(ae=bool(found['ae']),blender=bool(found['blender']),knownAEEffects=plugins)


def chapter_audio(req,media,folder):
    rows=[]
    owner_keys=[('口播',req.get('bodyAudio')),('片头',req.get('openingAudio'))]
    for c in req.get('chapters',[]):
        owner_keys.append((str(c.get('name') or c.get('type')),c.get('audioId') or c.get('openingAudio')))
    for label,k in owner_keys:
        if not k or k not in media or any(row['mediaId']==k for row in rows):continue
        src=media[k]
        info=describe_audio(src['path'],folder,'voice'+str(len(rows)+1))
        rows.append(dict(mediaId=k,chapter=label,name=src['name'],path=src['path'],**info))
    return rows


def lock_sheet(req,target):
    chapters=[]
    for c in req.get('chapters',[]):
        def kept(n):
            return {k:n[k] for k in ('name','type','script','brief','audioId','durationMode','durationSeconds','weight',
                                       'mix','techniques','refs','textCopy','effectPick','effectMode','textStyles') if n.get(k)}
        chapters.append(dict(kept(c),segments=[kept(seg) for seg in c.get('segments',[])]))
    shots=[]
    for row in req.get('bodyShots') or []:
        note=row['note'].strip()
        shots.append(dict(start=row['start'],end=row['end'],note=note,
                          raw=any(term in note for term in ['只保留原画','保留原画','禁止叠加','不要加任何','不加任何','不做动效','保持原画','原画不动','不加字','保留实机原画'])))
    return dict(chapters=chapters,shots=shots,order=bool(req.get('keepSource') or shots),
                audio=bool(req.get('keepAudio')),fixed=req.get('durationSource')=='manual' and req.get('highlightLength')!='highlights',
                effects={k:req[k] for k in ('mix','techniques','textCopy','refs','fontChoices','bodyMap') if req.get(k)},
                aspect=target['aspect'],resolution=target['resolution'])


def attach(task):
    req=task['request']
    if req.get('directorVersion') not in (3,4) or req.get('aiRecipient','opencode')!='opencode':return
    original=task['originalFilm']
    target=original['target']
    folder=lib.DATA/'jobs'/task['id']/'导演依据'
    folder.mkdir(parents=True,exist_ok=True)
    voices=chapter_audio(req,task['media'],folder)
    if not voices and not task['sourceVideos'] and req.get('script','').strip():
        voices=[narrate(req['script'],folder)]
        target['needsAudio']=True
    high=task['workspace']=='highlights'
    manual=req.get('editMode')=='manual'
    locks=lock_sheet(req,target)
    if locks['audio'] and not (voices or any(r['hasAudio'] for r in task['sourceVideos'])):
        raise ValueError('已选保留原声，但没有找到声音。请添加音轨或取消锁定原声。')
    if locks['audio'] and (req.get('highlightMusic') or (req.get('mix') or {}).get('音效')):
        raise ValueError('已锁定原声，请先移除额外配乐或关闭原声锁定。')
    if locks['audio']:locks['order']=True
    media_seconds=sum(x['end'] for x in task['sourceVideos'])
    if voices and not media_seconds and req.get('durationSource','media')!='manual':
        target['seconds']=sum(x['seconds'] for x in voices)
    if voices and req.get('durationSource')=='manual' and target['seconds']+.1<sum(x['seconds'] for x in voices):
        raise ValueError('指定时长会截断口播，请增加时长或选择跟随口播。')
    if req.get('durationSource')=='media' and media_seconds and not req.get('sampleWindow'):
        target['seconds']=round(media_seconds,5)
    if locks['order'] and not locks['fixed'] and not req.get('sampleWindow') and media_seconds:
        target['seconds']=round(media_seconds,5)
        target.pop('durationPolicy',None);target.pop('maxSeconds',None)
    if locks['audio'] and abs(target['seconds']-(sum(a['seconds'] for a in voices) if voices else media_seconds))>.09 and not req.get('sampleWindow'):
        raise ValueError('锁定完整原声需要匹配时长，请选跟随所选视频或跟随口播。')
    from film_supply import prepare,source_roots,extra_catalog
    try:
        supply=(dict(items=[],notice='只用本次素材。') if req.get('referencePolicy')=='none'
                else prepare(task,folder,*source_roots(Path(__file__).resolve().parent,lib.DATA),
                             include_screen=True,extra=extra_catalog(lib)))
    except (OSError,ValueError,TypeError,KeyError,subprocess.SubprocessError):
        supply=dict(items=[],notice='本机素材库暂不可用，保留用户指定素材。')
    screen=supply.pop('screen','')
    import motion_notes
    visual_notes=motion_notes.select(task,screen)
    if not task.get('motionAssets'):
        task['motionAssets']=stage_assets.project_catalog()
    honor_context=supply.pop('honorContext',False)
    assets=local_assets(task,folder,screen,honor_context)
    for row in supply['items']:
        if not row.get('file'):continue
        if any(a.get('path')==row['file'] for a in assets.values()):continue
        key='A'+str(len(assets)+1)
        row['id']=key
        assets[key]=dict(id=key,kind=row['role'],path=row['file'],name=row['name'],required=False,
                         purpose=row['kind'],hint=row['hint'],sha256=row['sha256'],cues=row.get('cues',[]))
    notes=index.records(task['media'])
    for v in task['videoReferences']:
        v['stamp']=index.token(v['path'])
        v['automatic']=v.get('mediaId') in req.get('suggestedFilms',[])
        if v['automatic']:
            v['source']='片库推荐'
            v['purpose']=(req.get('suggestedUses') or {}).get(v.get('mediaId'),'')
        v['learned']=notes.get(v.get('mediaId'),{}).get('method')
    for v in task['sourceVideos']+task['videoReferences']:
        v['beats']=index.rhythm(v['evidence'].get('audio'),v['start'])
        v['motionCues']=index.motion_cues(v['evidence'],v['start'],v['end'])
    for src in task['sourceVideos']:
        src['subtitleHints']=index.subtitle_hints(src['evidence'])
    if not high and not manual and not locks['order'] and not locks['fixed'] and not voices and not req.get('sampleWindow') and media_seconds:
        original['flexibleType']=True
    # Only the height file paired with the chosen map is eligible. Never infer relief from a photo.
    catalog=task.get('motionAssets') or {}
    terrain=catalog.get('terrain') or {}
    depths=catalog.get('height') or {}
    for entry in assets.values():
        if entry['kind']!='地图':continue
        match=next((k for k,path in terrain.items() if Path(path).resolve()==Path(entry['path']).resolve()),None)
        if not match:continue
        key=('height-'+match[4:] if match.startswith('map-') else
             '峡谷高度图' if match=='峡谷地形' else match+'高度图')
        if depths.get(key) and Path(depths[key]).is_file():
            entry['heightPath']=str(Path(depths[key]).resolve())
    if req.get('fontChoices'):
        chosen=task['motionAssets'].setdefault('fonts',{})
        for role in ('展示标题','正文','数字'):
            chosen[role]=str(stage_assets.font_path(role,req['fontChoices']))
    version=3 if req.get('productionStyle')=='quick' else 4
    captions='keep' if req.get('subtitleMode')=='keep' else 'auto'
    borrow='strict' if req.get('presetPolicy')=='strict' else 'inspiration'
    original['version']=version
    found=tools()
    recent=[] if visual_notes else [dict(idea=row['idea'],movement=row['movement']) for row in index.recent_works(req)
            if row['idea'] or row['movement']][:4]
    examples=task['videoReferences']
    state='本次使用 '+str(len(examples))+' 条参考。' if examples else (
        '按选择只看本片素材。' if req.get('referencePolicy')=='none' else
        '没有手选参考。' if req.get('referencePolicy')=='manual' else
        '收藏中没有适用视频，不扩大搜索范围。' if req.get('referencePolicy')=='favorites' else
        '片库未匹配到合适的动态参考，按本片内容构思。')
    task['director']=dict(version=version,mode='手动' if manual else '自动',kind=index.category(req),locks=locks,
        subtitles=captions,borrow=borrow,recentWorks=recent,referenceStatus=state,optionalTools=optional_tools(found),
        assets=assets,voices=voices,artBoard=asset_board(assets,folder),tools=found,rounds=req.get('reviewBudget',1),
        allowFx=req.get('allowFx',True) and not locks['audio'],
        allowMusic=req.get('allowMusic',True) and not locks['audio'],
        supply=supply,visualNotes=visual_notes,visualGuide=motion_notes.illustration(
            visual_notes,folder,include_examples=honor_context),
        delivery='direct' if req.get('productionStyle')=='direct' else 'review',
        independentlyReviewed=req.get('productionStyle')!='direct')
