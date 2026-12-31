"""Coordinate source-rate body rendering and the reference / sample review decisions."""
import hashlib
import json
from pathlib import Path

import av
from PIL import Image,ImageDraw
import body_reference
import body_stage
import native_body
import packaging_skill
import original_animation
import stage_assets
from chat_decisions import ask,atomic_json,correct_answer
from smart_edit import object_schema,STR

NUMBER={'type':'number'}
ARRAY=lambda item:{'type':'array','items':item}
SCENE=object_schema(dict(start=NUMBER,end=NUMBER,kind={'type':'string','enum':['map','hero','card','timer','edge']},
    title=STR,detail=STR,kicker=STR,value=STR,asset=STR,back=STR,pip={'type':'boolean'},route=ARRAY(ARRAY(NUMBER)),
    layout=object_schema(dict(subject=ARRAY(NUMBER),text=ARRAY(NUMBER),inset=ARRAY(NUMBER)))))
PLAN=object_schema(dict(previewStart=NUMBER,scenes=ARRAY(SCENE),protected=ARRAY(ARRAY(NUMBER))))
APPRAISAL=object_schema(dict(accepted={'type':'boolean'},note=STR,playbackCheck=STR))

def eligible(req,media):
    chapters=req.get('chapters',[])
    if (req.get('workspace','studio')!='studio' or req.get('engine')!='ai' or req.get('aspect','16:9')!='16:9'
            or len(req.get('media',[]))!=1 or not chapters or any(c.get('type')!='正文动效' for c in chapters)
            or not (body_reference.selected_ids(req) or packaging_skill.selected(req))):return False
    # Preserve explicit audio, authored segmentation, text, effects and layout choices.
    if any(part.get(field) for part in [req,*chapters] for field in
           ('bodyAudio','audioId','refs','mix','techniques','textTechniques','textStyles','textCopy','segments','effectPick')):
        return False
    row=media.get(req['media'][0],{})
    if not row.get('seconds') or abs(row['seconds']-req.get('seconds',0))>.06:return False
    try:body_stage.browser()
    except ValueError:return False
    return True

def assets_for(req,media,work,transcript):
    cfg=stage_assets.project_catalog(req.get('bodyMap'))
    available={k:Path(p) for group in ('terrain','height','roles','equipment') for k,p in cfg.get(group,{}).items()}
    ctx=dict(req,script=req.get('script','')+'\n'+''.join(x['text'] for x in transcript))
    cast=original_animation.cast_candidates(ctx,work,media)
    for hero in cast.values():available[hero['name']]=Path(hero['image'])
    for key,entry in media.items():
        path=Path(entry.get('path',''))
        if entry.get('kind')=='素材' and path.suffix.lower() in ('.png','.jpg','.jpeg','.webp') and path.is_file():
            available[key]=path
    fonts={role:Path(cfg.get('fonts',{}).get(n,'')) for role,n in [('Stage Head','展示标题'),('Stage Body','正文'),('Stage Number','数字')]}
    available.update({k:p for k,p in fonts.items() if p.is_file() and p.suffix.lower() in ('.ttf','.otf','.woff2')})
    return cfg,available

def used_assets(plan,available):
    used={plan.get('terrain'),plan.get('heightMap'),'Stage Head','Stage Body','Stage Number'}
    for scene in plan['scenes']:used.update([scene.get('asset'),scene.get('back')])
    return {key:path for key,path in available.items() if key in used}

def sample_frames(movie,dest):
    with av.open(str(movie)) as f:
        st=f.streams.video[0];duration=float(st.duration*st.time_base)
        sheet=Image.new('RGB',(4*320,3*202),'#171a1b');d=ImageDraw.Draw(sheet)
        for i in range(12):
            t=duration*(i+.42)/12
            f.seek(int(t/st.time_base),stream=st)
            frame=next((v for v in f.decode(st) if v.time is not None and v.time>=t-.022),None)
            if frame is None:continue
            x=i%4*320;y=i//4*202;sheet.paste(frame.reformat(width=320,height=180).to_image(),(x,y));d.text((x+6,y+180),f'{t:.2f} s',fill='white')
        sheet.save(dest,quality=90)

def render(req,key,media,dest,work,progress,reference=None):
    import director
    track=media[req['media'][0]];source=Path(track['path'])
    refs=body_reference.sources(req,media,reference);meta=native_body.metadata(source);length=meta['seconds']
    signature=[2,stage_assets.font_choices(req.get('fontChoices')),req,[(str(p),p.stat().st_size,p.stat().st_mtime_ns) for p in [source,*[p for _,p in refs]]],stage_assets.project_catalog(req.get('bodyMap'))]
    digest=hashlib.sha256(json.dumps(signature,sort_keys=True,ensure_ascii=False).encode()).hexdigest()[:18]
    root=work/'原帧率舞台'/digest;root.mkdir(parents=True,exist_ok=True)
    read=lambda p:json.loads(p.read_text('utf-8-sig'))
    transcript=director.body_narration(track,length,root) if meta['hasAudio'] else []
    text=req.get('script') or ''.join(row['text'] for row in transcript)
    cfg,assets=assets_for(req,media,root,transcript)
    scan=root/'界面避让候选-v2.json'
    if not scan.exists():
        progress('正在预扫商店和战绩界面')
        atomic_json(scan,body_stage.scan_panels(source) if any(k in text+track.get('name','') for k in ('王者','打野','野区','中路','红区','兵线','峡谷','王者荣耀')) else [])
    protected=read(scan)
    ref_images,notes=body_reference.analyze(refs,root,progress,body_reference.cuts(req,media))
    sample_range=req.get('sampleWindow')
    source_images=body_reference.sheets(source,root,sample_range['start'],sample_range['end']) if sample_range else body_reference.sheets(source,root)
    _,_,width,height=director.output_dimensions(req);size=(width,height)
    choices={'正文制作要求':req.get('bodyDirection',''),'稿件':req.get('script',''),
             '章节要求':[c['brief'] for c in req.get('chapters',[]) if c.get('brief')],
             '原声逐句':[{k:r[k] for k in ('start','end','text')} for r in transcript],'对标观察':notes,'片长':length,
             '可用素材':[k for k in assets if not k.startswith('Stage ')],'检测到需避让的候选区间':protected}
    if req.get('bodyShots'):choices['指定镜头（原片秒数）']=req['bodyShots']
    if sample_range:
        choices['仅制作以下范围']=sample_range
        choices['原声逐句']=[r for r in choices['原声逐句'] if r['start']<sample_range['end'] and r['end']>sample_range['start']]
    palette=stage_assets.font_choices(req.get('fontChoices'))
    plan_schema=object_schema({**PLAN['properties'],'titleFont':{'type':'string','enum':palette['titles']}})
    plan_prompt=('titleFont 从本片常用标题字体中选择。按创作要求在原始时间轴上编排少量真正解释信息的节点。前3张是正片总览和连续帧；如有对标图则排在正片之后。'
      '保留用户原声、文案和事实。普通实机留白。重讲路线用 map，地形是真实纹理高度网格；route 为归一化地面坐标，无法确认位置时换做实机或其他表现。'
      'hero 用 asset 选择与本稿一致、可独占半屏的立绘。card 是有厚度的金属翻牌，back 可以是另一张已有图片。timer 的 value 是本稿明确给出的核心值。'
      'edge 用无框羽化暗场，route 可沿画面上真实目标运动；定位不准就留空。pip=true 可在重讲段保留同步实机缩窗。'
      'layout 按素材构图：subject=[主体中心x,中心y,宽]，text=[文字左缘,主标题中心y,最大宽]，inset=[小窗左上x,y,宽]。'
      '均为画幅比例；用不到填 []。按本句给主体留足空间，也可只留实机。字体由本机按标题、正文和数字分配。'
      '文字层级为 kicker（可空）、title、detail（可空），不要把每句话做成同一张说明卡。未使用的字符串填空，route 填 []。'
      'scenes 按 start/end 秒数递增且互不重叠，时长应足够读完。protected 可补充需要退场的区间。previewStart 选最能检验用户要求或最难讲清的连续18秒起点。'
      +json.dumps(choices,ensure_ascii=False))
    feedback=''
    for iteration in range(3):
        folder=root/f'方案{iteration+1}';folder.mkdir(exist_ok=True);plan_file=folder/'舞台方案.json'
        if plan_file.exists():plan=read(plan_file)
        else:
            progress('正在设计原帧率正文舞台')
            plan=ask(folder,'body-stage-plan',plan_prompt+feedback,plan_schema,[*source_images,*ref_images])
            plan['terrain'],plan['heightMap']=stage_assets.map_pair(req.get('bodyMap'),cfg)
            try:body_stage.validate(plan,assets,length)
            except (ValueError,TypeError,KeyError) as exc:correct_answer(ValueError(str(exc)));raise
            atomic_json(plan_file,plan)
        available=used_assets(plan,assets)
        for label,role in [('Stage Head','展示标题'),('Stage Body','正文'),('Stage Number','数字')]:
            available[label]=Path(stage_assets.font_path(role,palette,plan.get('titleFont')))
        sample=folder/'代表段有声小样.mp4';proof=folder/'小样抽帧.jpg';verdict_file=folder/'小样审看.json'
        span=min(18.,length);start=max(0.,min(float(plan['previewStart']),length-span))
        if sample_range:start=sample_range['start'];span=sample_range['end']-start
        if not sample.is_file():
            progress('正在输出原速代表段小样')
            body_stage.render(source,sample,plan,available,size,protected,start=start,length=span,progress=progress)
        atomic_json(work/'舞台小样.json',dict(file=str(sample.relative_to(work)),start=start,seconds=span,round=iteration+1))
        if not proof.is_file():sample_frames(sample,proof)
        if verdict_file.is_file():verdict=read(verdict_file)
        else:
            progress('正在复核代表段的主体与动作，标出需原速确认的时刻')
            verdict=ask(folder,'body-sample','对照用户要求，说出这一镜的主体、先后变化和观看后能回答的问题。写出样片秒数和可见依据。'
                '能播放文件时按原速带声核对关键词和动作；仅能看抽帧时，把需要原速播放确认的时间和问题写到 playbackCheck，已确认可留空。'
                '给出具体秒数和依据。画面问题需返修时 accepted=false。仅凭帧图不能确认音质，说明能确认的范围。'
                +json.dumps(dict(正文制作要求=req.get('bodyDirection',''),指定镜头=req.get('bodyShots',[]),sample=str(sample),sourceStart=start,seconds=span,hasAudio=native_body.metadata(sample)['hasAudio'],
                                 lines=[{k:x[k] for k in ('start','end','text')} for x in transcript if x['start']<start+span and x['end']>start]),ensure_ascii=False),
                APPRAISAL,[proof,*ref_images])
            atomic_json(verdict_file,verdict)
        if verdict['accepted']:break
        feedback='\n上次小样未通过，请修订：'+verdict['note']+'\n原方案：'+json.dumps(plan,ensure_ascii=False)
    else:raise ValueError('代表段三轮审看仍需调整，详见任务中的小样和复核意见。')
    if sample_range:
        sample_req=dict(req,seconds=span,bodyShots=[],chapters=[dict(type='正文动效',name='分镜小样',weight=1)])
        result=native_body.accept(sample,dest,key,sample_req,media)
        result.update(sampleOnly=True,sampleSourceStart=start)
    else:
        body_stage.render(source,dest,plan,available,size,protected,progress=progress)
        result=native_body.accept(dest,dest,key,req,media)
    result.update(engine='native-stage',titleFont=plan.get('titleFont',palette['titles'][0]),sampleReview=dict(verdict,start=0 if sample_range else start,seconds=span,sourceStart=start),stagePlan=str(plan_file),sample=str(sample),protectedIntervals=[*protected,*plan.get('protected',[])])
    if refs:result['bodyBenchmark']={'name':'、'.join(n for n,_ in refs),'sources':[n for n,_ in refs],'observations':notes}
    return result

