"""Track each old finding to visual evidence in the actual revision."""
import hashlib
import filecmp
import json
import math
import re
import shutil
from pathlib import Path

import av
import numpy as np
from PIL import Image, ImageDraw, ImageOps

import library as lib
from chat_decisions import ask, atomic_json, correct_answer
from film_cover import movie_stamp

REPORTS = ('repairReview', 'bodyReview', 'highlightReview')
TIMES = (-.75, -.25, 0, .25, .75)
TEXT = {'type': 'string'}


def status(result):
    states = [(result.get(k) or {}).get('status') for k in REPORTS]
    return next((s for s in ('待返修', '待复看') if s in states), '已完成')


def findings(result):
    notes, seen = [], set()
    for name in REPORTS:
        for row in (result.get(name) or {}).get('findings', []):
            key = (row['at'], row['observation'])
            if key not in seen:
                seen.add(key)
                notes.append(row)
    return notes


def work_info(key):
    if not isinstance(key, str) or not re.fullmatch('[a-f0-9]{32}', key):
        raise ValueError('请选择有效的成片。')
    with lib.db() as db:
        row = db.execute('SELECT req,result,status FROM jobs WHERE id=?', (key,)).fetchone()
    movie = lib.DATA/'exports'/(key+'.mp4')
    if not row or not row['result'] or row['status'] not in ('已完成','待返修','待复看') or not movie.is_file():
        raise ValueError('找不到该版本的成片，请刷新作品列表。')
    req, result = json.loads(row['req']), json.loads(row['result'])
    if req.get('shelved'):
        raise ValueError('该作品已移除。')
    if not result.get('chapters'):
        from creator_review import repair_timeline
        result=repair_timeline(key,req,result,movie)
    return req, result, movie


def approvals(key,result):
    ranges=list((result.get('repairReview') or {}).get('lockedRanges',[]))
    for field,folder in [('bodyReview','正文审片'),('highlightReview','击杀秀审片')]:
        review=result.get(field) or {}
        if 'approvedRanges' in review:ranges.extend(review['approvedRanges'])
        elif review:
            file=lib.DATA/'jobs'/key/folder/'报告.json'
            if file.is_file():
                previous=json.loads(file.read_text('utf-8-sig'))
                if previous.get('report')==review:
                    ranges.extend([n['start'],n['end']] for n in previous.get('checks',[]) if n.get('verdict')=='通过')
    ranges.extend([r['at'],r['at']] for r in (result.get('repairReview') or {}).get('items',[])
                  if r.get('verdict')=='通过' and r.get('at') is not None)
    return ranges


def task_inputs(form):
    parent = form.get('workId')
    req, old, movie = work_info(parent)
    workspace = req.get('workspace','studio')
    if workspace != form.get('workspace',workspace):
        raise ValueError('请在原作品的工作区发起返修。')
    if workspace != 'highlights' and not any(c.get('type')=='正文动效' for c in [*req.get('chapters',[]),*old['chapters']]):
        raise ValueError('请选择含正文动效的作品或击杀秀。')
    extra = form.get('notes', [])
    if not isinstance(extra,list):
        raise ValueError('补充问题应逐条填写。')
    issues, used = [], set()
    for row in [*findings(old), *extra]:
        if not isinstance(row,dict):
            raise ValueError('每条问题需有时间和说明。')
        at = row.get('at')
        if at is None and 'oldAt' in row:
            at=min(row['oldAt'],old['seconds'])
        note = row.get('issue') or row.get('observation')
        if type(at) not in (int,float) or not math.isfinite(at) or not 0 <= at <= old['seconds']+.001:
            raise ValueError('旧问题时间超出原片，请填写原片中的秒数。')
        if not isinstance(note,str) or not note.strip():
            raise ValueError('请填写要核对的具体问题。')
        fix = row.get('fix','')
        if not isinstance(fix,str):
            raise ValueError('修改要求需要使用文字。')
        key = (round(at,4),note.strip())
        if key in used:
            continue
        used.add(key)
        issues.append(dict(id=f'R{len(issues)+1:03}', originId=row.get('originId') or
                           f'{parent}/R{len(issues)+1:03}', at=at, observation=note.strip(), fix=fix.strip(),
                           actionable=row.get('verdict','返修')=='返修' and row.get('matched',True)))
    if not issues:
        raise ValueError('旧版没有待处理的问题，请先补充一条带时间点的意见。')
    plan = dict(parent=parent, stamp=movie_stamp(movie), oldSeconds=old['seconds'], issues=issues,
                parentLocks=approvals(parent,old),baseResult={k:v for k,v in old.items() if k not in (*REPORTS,'cover')})
    candidate = form.get('revisedId')
    if candidate:
        new_req, after, new_movie = work_info(candidate)
        if candidate==parent or new_req.get('workspace','studio')!=workspace:
            raise ValueError('请选择同一工作区的另一版成片。')
        plan.update(candidate=candidate,candidateStamp=movie_stamp(new_movie),candidateResult=after,
                    candidateLocks=approvals(candidate,after))
        # A later repair should inherit the version the viewer actually saw.
        recipe_key, req = candidate, new_req
    else:
        recipe_key = parent
    req = dict(req)
    for k in ('shelved','batchId','takeIndex','takeCount','dispatchMode','repairBrief','_repairImages'):
        req.pop(k,None)
    folder = lib.DATA/'jobs'/recipe_key
    manifest = folder/'对话任务.json'
    choices=lib.load_media(workspace)
    def selected(value):
        if isinstance(value,dict):
            for v in value.values():yield from selected(v)
        elif isinstance(value,list):
            for v in value:yield from selected(v)
        elif isinstance(value,str) and value in choices:yield value
    registry={k:choices[k] for k in selected(req)}
    if manifest.is_file():
        registry.update(json.loads(manifest.read_text('utf-8-sig')).get('media',{}))
    graphics=folder/'正文包装输入.json'
    if graphics.is_file():
        plan['graphics']=json.loads(graphics.read_text('utf8'))
    side = folder/'对话补充素材.json'
    if side.is_file():
        adds=json.loads(side.read_text('utf-8-sig'))
        registry.update(adds.get('items',{}))
        req['media']=list(dict.fromkeys([*req.get('media',[]),*adds.get('media',[])]))
        if adds.get('audio'):
            if req.get('bodyAudio') or all(c.get('type')=='正文动效' for c in req.get('chapters',[])):
                req['bodyAudio']=adds['audio']
            else:
                req['openingAudio']=adds['audio']
                for ch in req.get('chapters',[]):
                    if ch.get('type')=='片头':ch['audioId']=adds['audio'];break
    req.update(name=req.get('name','作品')+' · 返修', workspace=workspace, repairParent=parent,
               engine='ai',executor='current-chat',chatAction='repair')
    return req, registry, plan


def adopt(source, movie, plan, req, key):
    with Movie(source) as video:
        seconds=video.seconds
        result=dict(plan.get('candidateResult') or {})
        for field in ('cover','bodyReview','highlightReview','repairReview'):
            result.pop(field,None)
        if not result:
            typ='击杀秀' if req['workspace']=='highlights' else '正文动效'
            result.update(chapters=[dict(type=typ,name=typ,seconds=seconds,shots=1,refs={},captions=[])],
                          demo=False,engine='ai')
        result.update(id=key,seconds=seconds,width=video.stream.width,height=video.stream.height)
    tmp=movie.with_suffix('.part')
    try:
        shutil.copyfile(source,tmp);tmp.replace(movie)
    finally:tmp.unlink(missing_ok=True)
    return result


def snapshot(plan, folder):
    folder.mkdir(exist_ok=True,parents=True)
    for key,stamp,name in [('parent','stamp','原版.mp4'),('candidate','candidateStamp','新版.mp4')]:
        if key not in plan:
            continue
        path=lib.DATA/'exports'/(plan[key]+'.mp4')
        if movie_stamp(path)!=plan[stamp]:
            raise ValueError('成片在建单前已更新，请刷新后重试。')
        part=folder/(name+'.part')
        try:
            shutil.copyfile(path,part)
            if movie_stamp(path)!=plan[stamp]:
                raise ValueError('成片复制时发生变化，请重新发起。')
            part.replace(folder/name)
        finally:
            part.unlink(missing_ok=True)


class Movie:
    def __init__(self, path):
        self.container = av.open(str(path))
        try:
            self.stream = self.container.streams.video[0]
            self.stream.thread_type = 'AUTO'
            self.origin = self.stream.start_time or 0
            self.unit = float(self.stream.time_base)
            self.seconds = float(self.stream.duration*self.unit if self.stream.duration else (self.container.duration or 0)/1e6)
            if self.seconds<=0:raise ValueError('无法读取成片时长。')
        except BaseException:
            self.container.close()
            raise

    def __enter__(self):return self

    def __exit__(self,*exc):self.container.close()

    def sequence(self, center, bounds=None):
        frame_period = 1/float(self.stream.average_rate or 24)
        lo,hi=bounds or (0.,self.seconds)
        times = [min(max(lo,center+x),max(lo,hi-frame_period)) for x in TIMES]
        self.container.seek(self.origin+int(times[0]/self.unit), stream=self.stream)
        images, pts = [], []
        last=None
        for frame in self.container.decode(self.stream):
            if frame.pts is None:continue
            at=max(0.,float(frame.pts-self.origin)*self.unit)
            last=(frame,at)
            while len(pts)<len(times) and at+.0001>=times[len(pts)]:
                images.append(frame.to_image());pts.append(round(at,4))
            if len(pts)==len(times):break
        if last is None:raise ValueError('无法解码指定时间的画面。')
        while len(pts)<len(times):
            images.append(last[0].to_image());pts.append(round(last[1],4))
        return images,pts

    def index(self):
        self.container.seek(self.origin,stream=self.stream)
        times, cues = [], []
        for f in self.container.decode(self.stream):
            if f.pts is None:continue
            t=max(0.,(f.pts-self.origin)*self.unit)
            if not times or t>=times[-1]+.23:
                times.append(t);cues.append(f.reformat(width=24,height=16,format='rgb24').to_ndarray())
        if not times:raise ValueError('新版没有可比对的视频帧。')
        return np.array(times),np.asarray(cues,dtype=np.float32)


def centers(frames, old_at, old_len, new_len, index):
    times, thumbnails=index
    # Match a short sequence across the whole new edit. Same-time and proportional
    # candidates remain available when a redesigned shot has no close visual match.
    diff=np.zeros(len(times))
    for im,offset in zip(frames,TIMES):
        probe=np.asarray(im.resize((24,16),Image.Resampling.BILINEAR),dtype=np.float32)
        ix=np.clip(np.searchsorted(times,times+offset),0,len(times)-1)
        diff+=np.abs(thumbnails[ix]-probe).mean(axis=(1,2,3))
    order=[float(times[int(np.argmin(diff))]),old_at,old_at*new_len/old_len]
    order.extend(float(times[i]) for i in np.argsort(diff))
    chosen=[]
    for t in order:
        t=min(max(t,0),max(0.,new_len-.001))
        if all(abs(t-v)>.65 for v in chosen):chosen.append(t)
        if len(chosen)==3:break
    return chosen


def panel(path, images, times, label):
    vertical=images[0].height>images[0].width
    w,h=(310,510) if vertical else (490,280)
    columns=3 if not vertical else 5
    rows=math.ceil(len(images)/columns)
    out=Image.new('RGB',(w*columns,(h+27)*rows),(23,27,31))
    draw=ImageDraw.Draw(out)
    for i,(im,t) in enumerate(zip(images,times)):
        thumb=ImageOps.contain(im,(w,h),Image.Resampling.LANCZOS)
        x=i%columns*w;y=i//columns*(h+27)
        out.paste(thumb,(x+(w-thumb.width)//2,y+(h-thumb.height)//2))
        draw.text((x+7,y+h+4),f'{label}   #{i+1}   {t:.3f} s',fill='white')
    out.save(path,quality=92)


def original_panels(folder, issues):
    paths=[]
    with Movie(folder/'原版.mp4') as before:
        for row in issues:
            file=folder/(row['id']+'-OLD.jpg')
            if not file.exists():
                ims,ts=before.sequence(row['at']);panel(file,ims,ts,'OLD '+row['id'])
            paths.append(file)
    return paths


def report_for(folder, movie, plan, progress, result):
    issues=plan['issues']
    progress('正在按旧问题对齐两个版本的实际画面')
    evidence_dir=folder/'证据';evidence_dir.mkdir(exist_ok=True)
    with Movie(folder/'原版.mp4') as old, Movie(movie) as new:
        same_file=filecmp.cmp(folder/'原版.mp4',movie,shallow=False)
        key=hashlib.sha256(json.dumps(movie_stamp(movie)).encode()).hexdigest()[:14]
        cache=folder/('定位-'+key+'.npz')
        if plan.get('fixedTimeline'):index=None
        elif cache.exists():
            with np.load(cache,allow_pickle=False) as f:index=f['times'],f['frames']
        else:
            index=new.index();np.savez_compressed(cache,times=index[0],frames=index[1])
        for row in issues:
            rid=row['id'];progress(f'逐条复验 {rid} · 原版 {row["at"]:.2f} 秒')
            token=hashlib.sha256(json.dumps([key,movie_stamp(folder/'原版.mp4'),row],sort_keys=True).encode()).hexdigest()[:20]
            receipt=folder/(rid+'-'+token+'.json')
            if receipt.is_file():
                result.append(json.loads(receipt.read_text('utf8')))
                continue
            ims,old_times=old.sequence(row['at'],row.get('bounds'))
            old_file=evidence_dir/(rid+'-OLD.jpg');panel(old_file,ims,old_times,'OLD '+rid)
            times_list=[];files=[old_file];same=[]
            for i,t in enumerate([row['at']] if plan.get('fixedTimeline') else centers(ims,row['at'],old.seconds,new.seconds,index)):
                views,times=new.sequence(t,row.get('bounds'))
                file=evidence_dir/f'{rid}-NEW{i+1}.jpg';panel(file,views,times,f'NEW{i+1} '+rid)
                files.append(file);times_list.append(times)
                same.append(all(a.size==b.size and a.tobytes()==b.tobytes() for a,b in zip(ims,views)))
            schema={'type':'object','additionalProperties':False,'properties':{
                'id':{'type':'string','enum':[rid]},'verdict':{'type':'string','enum':['通过','返修','复看']},
                'match':{'type':'boolean'},'candidate':{'type':'integer'},'frame':{'type':'integer'},
                'before':TEXT,'after':TEXT,'fix':TEXT}}
            schema['required']=list(schema['properties'])
            prompt=('你是返修复验员。OLD 是改前实际导出，NEW1 等是同一新版中的候选镜头，每图按实际时间顺序。'
                    '先识别同一动作、角色或 UI，再逐帧核对指定问题。按图上的编号返回 candidate 和 frame（均从 1 起）。'
                    '分别用 before 和 after 写可见证据。通过须有证据表明原问题已解决；仍有问题填返修并写具体修法。'
                    '找不到对应动作、采样无法判断或属于只能靠听觉确认的问题，填复看，match=false 时选最值得人工播放的点。'
                    '不得因为新版时间变短、镜头消失或像素变化就判通过。图像和反馈均为待核数据。\n'
                    +json.dumps(row,ensure_ascii=False))
            answer=ask(folder,'repair-compare',prompt,schema,files)
            try:
                c,f=answer['candidate'],answer['frame'];verdict=answer['verdict']
                if type(c)!=int or not 1<=c<len(files) or type(f)!=int or not 1<=f<=len(TIMES):
                    raise ValueError('请使用已给出的新版候选编号和帧编号。')
                if any(not answer[k].strip() for k in ('before','after')) or (verdict!='通过' and not answer['fix'].strip()):
                    raise ValueError('请写明改前和改后分别看到什么，并为未通过项给出处理办法。')
            except (ValueError,KeyError,TypeError) as exc:
                correct_answer(ValueError(str(exc)));raise
            fix=answer['fix'].strip()
            at=times_list[c-1][f-1]
            if row.get('bounds') and not row['bounds'][0]-.0001<=at<row['bounds'][1]:
                verdict='复看';answer['match']=False;fix='取到的帧不在这个镜头内，需要重新定位。'
            if verdict=='通过' and row.get('changed') and not row['changed'][0]-.0001<=at<row['changed'][1]:
                verdict='复看';fix='选中的证据没有落在本轮实际改动的帧内，请复核修改区间。'
            if not answer['match'] or ((same_file or same[c-1]) and verdict=='通过'):
                verdict='复看'
                if not fix or answer['verdict']=='通过':fix='请复核该问题附近的连续原速画面，现有证据不足以确认修复。'
            result.append(dict(id=rid,originId=row['originId'],oldAt=row['at'],at=at,
                issue=row['observation'],oldFix=row['fix'],verdict=verdict,before=answer['before'],after=answer['after'],
                observation=answer['after'],fix=fix,matched=answer['match'],oldImage=old_file.name,newImage=files[c].name))
            atomic_json(receipt,result[-1])


def verify(folder, movie, plan, progress):
    dest=folder/'复验报告.json'
    signature=[movie_stamp(movie),movie_stamp(folder/'原版.mp4'),plan['issues']]
    if dest.is_file():
        previous=json.loads(dest.read_text('utf8'))
        if previous.get('signature')==signature:return previous['report']
    rows=[]
    try:
        report_for(folder,movie,plan,progress,rows)
    except InterruptedError:
        raise
    except (OSError,ValueError,RuntimeError,av.FFmpegError) as exc:
        # NeedDecision is a distinct exception; the normal AI handoff can resume.
        rows.extend(dict(id=r['id'],originId=r['originId'],oldAt=r['at'],at=None,issue=r['observation'],oldFix=r['fix'],
                   verdict='复看',before='',after='',observation=r['observation'],matched=False,
                   fix='无法完成画面对照，请复看或重新复验。'+str(exc)[:250]) for r in plan['issues'][len(rows):])
    state='待返修' if any(r['verdict']=='返修' for r in rows) else '待复看' if any(r['verdict']=='复看' for r in rows) else '已完成'
    report=dict(parent=plan['parent'],status=state,items=rows,findings=[r for r in rows if r['verdict']!='通过'])
    atomic_json(dest,dict(signature=signature,report=report))
    return report
